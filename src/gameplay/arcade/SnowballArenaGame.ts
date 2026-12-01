import * as THREE from 'three';
import {
  type ArcadeConnectionStatus,
  type ArcadeGameId,
  type ArcadeGameSession,
  type ArcadeHudSnapshot,
  type ArcadeLeaderboardEntry,
  type ArcadeMatchResult,
  type ArcadeNetBridge,
  type ArcadeNetEvent,
  type ArcadePeerStatePacket,
  type ArcadeRoomSpec,
  type ArcadeSessionCallbacks,
} from './arcadeTypes';
import {
  PeerClockEstimator,
  SnapshotBuffer,
  evalClampedHermite,
  evalDampedExtrap,
  type HermiteEvalResult,
  type SnapshotQueryResult,
} from '../../net/SyncInterpolator';
import {
  BOT_NAMES,
  FLARE_ACCEL_MULT,
  FLARE_DRAIN_PER_SEC,
  FLARE_RECOVER_THRESHOLD,
  FLARE_REGEN_PER_SEC,
  FLARE_SPEED_MULT,
  GOAL_MASS,
  PVP_BURST_AT,
  PVP_HOP,
  PVP_HOP_MAX,
  PVP_KNOCKBACK,
  PVP_LOCKOUT,
  PVP_RESTITUTION,
  RESPAWN_DELAY_SEC,
  SAFE_SPAWN_SEC,
  SNOWBALL_SCARF_COLORS,
  START_MASS,
  TOLL_HOP,
  TOLL_RADIUS,
  TOLL_REF_MASS,
  TOLL_SHOVE,
  WINTER_PALETTE,
  computeBonkLoss,
  computePvpDamage,
  computeRespawnMass,
  computeSmashDrag,
  computeSmashGain,
  formatKg,
  getRoomTuning,
  getTiersForMode,
  isInstantCrush,
  massToRadius,
  propRespawnSec,
  pvpApproachShare,
  radiusToAccel,
  radiusToMaxSpeed,
  type RoomGameplayTuning,
  type TierUnlockSpec,
} from './snowball/snowballConfig';
import {
  ICE_LOAD_LIMIT,
  SnowCoverGrid,
  buildSnowWorldLayout,
  gridKey,
  hashString32,
  mulberry32,
  type SnowWorldLayout,
  type WorldProp,
} from './snowball/snowballLayout';
import {
  PropVisualRegistry,
  createNightSkyDome,
  createSnowballVisual,
  createTerrainMesh,
  propColorForDebris,
  type NightSkyHandle,
  type SnowballMeshHandle,
} from './snowball/snowballModels';
import {
  SNOW_FACES,
  SNOW_HATS,
  SNOW_SKINS,
  decodeCosmeticsFromColor,
  encodeCosmeticsIntoColor,
  getSkinSpec,
  loadSavedSnowCosmetics,
  pickBotCosmetics,
  saveSnowCosmetics,
  type SnowCosmeticLoadout,
  type SnowFaceId,
  type SnowHatId,
  type SnowSkinId,
} from './snowball/snowballCosmetics';
import { SnowballAudioEngine } from './snowball/snowballAudio';

// ============================================================================
// Internal Entity Types
// ============================================================================

interface BallEntity {
  id: string;
  name: string;
  kind: 'local' | 'bot' | 'remote';
  color: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  mass: number;
  radius: number;
  quat: THREE.Quaternion;
  candle: number;
  candleDry: boolean;
  flaring: boolean;
  alive: boolean;
  respawnTimer: number;
  safeTimer: number;
  grounded: boolean;
  smashed: number;
  kills: number;
  deaths: number;
  bestMass: number;
  rank: number;
  iceStress: number;
  iceCreakCooldown: number;
  bonkCooldown: number;
  visual: SnowballMeshHandle;
  // Bot AI fields
  aiTargetPropId: number;
  aiRetargetTimer: number;
  aiWanderAngle: number;
}

interface RemoteSnap {
  x: number;
  y: number;
  vx: number;
  vy: number;
  mass: number;
  sampleMs: number;
  arrivalMs: number;
}

interface RemoteBallTracker {
  ball: BallEntity;
  clock: PeerClockEstimator;
  buf: SnapshotBuffer<RemoteSnap>;
  lastSeenMs: number;
  lastSampleKey: number;
}

interface DebrisChunk {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  vrx: number;
  vry: number;
  scale: number;
  color: THREE.Color;
  gain: number;
  age: number;
  ttl: number;
  pickupDelay: number;
  collected: boolean;
}

interface FallingStar {
  id: number;
  x: number;
  y: number;
  z: number;
  groundY: number;
  landed: boolean;
  claimed: boolean;
  mesh: THREE.Group;
  phase: number;
}

type OmenKind = 'stars' | 'avalanche' | 'aurora';

interface ActiveOmen {
  kind: OmenKind;
  remaining: number;
  duration: number;
  markId: string;
}

const FIXED_DT = 1 / 60;
const GRAVITY = 24;
const MAX_DEBRIS = 180;
const SNOWFALL_COUNT = 520;
const NET_PUBLISH_INTERVAL = 1 / 18;
const HUD_EMIT_INTERVAL = 0.1;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

// ============================================================================
// SnowballArenaGame — 1:1 Genex 3D Snowball (Roll. Smash. Grow. Ice Palace)
// ============================================================================

export class SnowballArenaGame implements ArcadeGameSession {
  public readonly gameId: ArcadeGameId = 'snowball';
  public readonly room: ArcadeRoomSpec;

  private readonly canvas: HTMLCanvasElement;
  private readonly playerName: string;
  private readonly callbacks: ArcadeSessionCallbacks;
  private readonly net?: ArcadeNetBridge;
  private readonly localId: string;
  private localColor: string;
  private localCosmetics: SnowCosmeticLoadout;
  private readonly roomSeed: number;
  private readonly tuning: RoomGameplayTuning;
  private readonly tiers: readonly TierUnlockSpec[];

  // Three.js core
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly sky: NightSkyHandle;
  private readonly terrain: { mesh: THREE.Mesh; dispose: () => void };
  private readonly propRegistry: PropVisualRegistry;
  private readonly propMeshes = new Map<number, THREE.Group>();
  private readonly playerWarmLight: THREE.PointLight;
  private readonly palaceLight: THREE.PointLight;

  // Instanced debris & ambient snowfall
  private readonly debrisMesh: THREE.InstancedMesh;
  private readonly debrisGeo: THREE.BufferGeometry;
  private readonly debrisMat: THREE.MeshStandardMaterial;
  private readonly snowfallPoints: THREE.Points;
  private readonly snowfallGeo: THREE.BufferGeometry;
  private readonly snowfallMat: THREE.PointsMaterial;

  // World & audio
  private readonly layout: SnowWorldLayout;
  private readonly snowCover: SnowCoverGrid;
  private readonly audio = new SnowballAudioEngine();

  // In-canvas Genex-style HUD overlay
  private overlayEl: HTMLDivElement | null = null;
  private massNumEl: HTMLSpanElement | null = null;
  private nextLabelEl: HTMLSpanElement | null = null;
  private nextBarFillEl: HTMLDivElement | null = null;
  private flareBarFillEl: HTMLDivElement | null = null;
  private flareStateEl: HTMLSpanElement | null = null;
  private shoutEl: HTMLDivElement | null = null;
  private bannerEl: HTMLDivElement | null = null;
  private iceWarnEl: HTMLDivElement | null = null;
  private radarCanvas: HTMLCanvasElement | null = null;
  private radarCtx: CanvasRenderingContext2D | null = null;
  private wardrobePanelEl: HTMLDivElement | null = null;
  private wardrobeBtnEl: HTMLButtonElement | null = null;
  private wardrobeOpen = false;
  private shoutTimer = 0;
  private bannerTimer = 0;
  private lastMassBumpVal = START_MASS;

  // Entities & game state
  private readonly balls = new Map<string, BallEntity>();
  private localBall!: BallEntity;
  private readonly remoteTrackers = new Map<string, RemoteBallTracker>();
  private readonly debris: DebrisChunk[] = [];
  private readonly stars: FallingStar[] = [];
  private readonly starMaterials: THREE.Material[] = [];
  private readonly starGeos: THREE.BufferGeometry[] = [];
  private readonly pvpLockout = new Map<string, number>();
  private readonly seenPropStamp: Int32Array;
  private stampSeq = 0;

  // Simulation clocks
  private running = false;
  private destroyed = false;
  private rafId: number | null = null;
  private lastRafMs = 0;
  private accumSec = 0;
  private simTime = 0;
  private timeRemainingSec = 270;
  private matchOver = false;
  private matchResult: ArcadeMatchResult | undefined;
  private hudEmitAccum = 0;
  private netPubAccum = 0;
  private radarTickAccum = 0;

  // Finale (Ice Palace / Ice Heart collapse sequence)
  private finaleActive = false;
  private finaleTimer = 0;
  private finaleWinnerId: string | null = null;
  private finaleDuration = 5.5;

  // Omen world events (Falling Stars / Avalanche / Aurora Bounty)
  private activeOmen: ActiveOmen | null = null;
  private nextOmenAt = 32;
  private omenIndex = 0;

  // Camera state
  private camYaw = 0;
  private camPitch = 0.34;
  private camZoom = 1.0;
  private camPos = new THREE.Vector3(0, 12, 24);
  private camLook = new THREE.Vector3(0, 2, 0);
  private camFov = 58;
  private shakeAmp = 0;
  private shakePhase = 0;

  // Input state
  private keys = new Set<string>();
  private pointerDragActive = false;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private leftMouseHeld = false;
  private touchMoveX = 0;
  private touchMoveY = 0;
  private touchFlareHeld = false;

  // Leaderboard & feed
  private cachedLeaderboard: ArcadeLeaderboardEntry[] = [];
  private cachedRank = 1;
  private cachedTotalCompetitors = 1;
  private leaderId = '';
  private killFeed: string[] = [];

  // Reusable math scratch
  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();
  private readonly tmpAxis = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpEuler = new THREE.Euler();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpNorm = { x: 0, y: 1, z: 0 };
  private readonly upVec = new THREE.Vector3(0, 1, 0);
  private readonly snapQueryScratch: SnapshotQueryResult<RemoteSnap> = {
    mode: 'hold',
    prev: { x: 0, y: 0, vx: 0, vy: 0, mass: START_MASS, sampleMs: 0, arrivalMs: 0 },
    next: { x: 0, y: 0, vx: 0, vy: 0, mass: START_MASS, sampleMs: 0, arrivalMs: 0 },
    u: 0,
    dtSec: 0,
    extrapSec: 0,
  };
  private readonly hermiteScratchX: HermiteEvalResult = { pos: 0, vel: 0 };
  private readonly hermiteScratchZ: HermiteEvalResult = { pos: 0, vel: 0 };

  // Listeners & network unsubs
  private listenersAttached = false;
  private unsubNetEvents: (() => void) | null = null;
  private unsubNetPeers: (() => void) | null = null;

  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onPointerDownBound: (e: PointerEvent) => void;
  private readonly onPointerMoveBound: (e: PointerEvent) => void;
  private readonly onPointerUpBound: (e: PointerEvent) => void;
  private readonly onWheelBound: (e: WheelEvent) => void;
  private readonly onContextMenuBound: (e: MouseEvent) => void;
  private readonly onBlurBound: () => void;

  constructor(
    canvas: HTMLCanvasElement,
    room: ArcadeRoomSpec,
    playerName: string,
    callbacks: ArcadeSessionCallbacks = {}
  ) {
    this.canvas = canvas;
    this.room = room;
    this.playerName = (playerName || 'Rider').trim().slice(0, 14) || 'Rider';
    this.callbacks = callbacks;
    this.net = callbacks.net;
    this.localId = this.net?.localId || `local-${hashString32(this.playerName).toString(16)}`;
    this.localCosmetics = loadSavedSnowCosmetics();
    this.localColor = getSkinSpec(this.localCosmetics.skin).accentHex;
    this.roomSeed = this.net ? this.net.getRoomSeed(room.id) : hashString32(`vmoto-snow3d-${room.id}`);
    this.tuning = getRoomTuning(room.id);
    this.tiers = getTiersForMode(this.tuning.mapMode);

    // 1. Build 3D World Layout
    this.layout = buildSnowWorldLayout(this.tuning.mapMode, this.roomSeed, this.tuning.worldRadius);
    this.snowCover = new SnowCoverGrid(this.tuning.worldRadius, this.tuning.snowHarvestMultiplier);
    this.seenPropStamp = new Int32Array(this.layout.objects.length);

    // 2. Setup Three.js Renderer & Night Scene
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.shadowMap.enabled = false;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(WINTER_PALETTE.night);
    this.scene.fog = new THREE.FogExp2(WINTER_PALETTE.fog, 0.0036);

    const w = Math.max(320, canvas.clientWidth || canvas.width || 960);
    const h = Math.max(200, canvas.clientHeight || canvas.height || 540);
    this.camera = new THREE.PerspectiveCamera(58, w / h, 0.2, 760);

    // Lighting: moonlit fairy-tale winter contrast (cool moon + warm lantern/flare glow)
    const hemi = new THREE.HemisphereLight(0xb2d5ff, 0x1a2b4a, 0.92);
    this.scene.add(hemi);

    const moonLight = new THREE.DirectionalLight(WINTER_PALETTE.moonLight, 1.38);
    moonLight.position.set(-140, 165, -180);
    this.scene.add(moonLight);

    const rimLight = new THREE.DirectionalLight(0x4de6c2, 0.42);
    rimLight.position.set(120, 90, 140);
    this.scene.add(rimLight);

    this.palaceLight = new THREE.PointLight(0x6be2ff, 4.5, 95, 1.3);
    const goalObj = this.layout.objects[this.layout.goalPropId];
    this.palaceLight.position.set(goalObj.x, goalObj.y + 16, goalObj.z);
    this.scene.add(this.palaceLight);

    this.playerWarmLight = new THREE.PointLight(WINTER_PALETTE.candleLight, 1.4, 24, 1.6);
    this.scene.add(this.playerWarmLight);

    // 3. Sky Dome, Moon, Mountains & Terrain
    this.sky = createNightSkyDome();
    this.scene.add(this.sky.group);

    this.terrain = createTerrainMesh(this.layout);
    this.scene.add(this.terrain.mesh);

    // 4. Build All 3D Village / Lake Props
    this.propRegistry = new PropVisualRegistry();
    for (const prop of this.layout.objects) {
      const mesh = this.propRegistry.buildPropMesh(prop, this.tuning.mapMode);
      this.propMeshes.set(prop.id, mesh);
      this.scene.add(mesh);
    }

    // 5. Instanced Debris Pool
    this.debrisGeo = new THREE.DodecahedronGeometry(0.45, 0);
    this.debrisMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.55,
      metalness: 0.1,
      flatShading: true,
    });
    this.debrisMesh = new THREE.InstancedMesh(this.debrisGeo, this.debrisMat, MAX_DEBRIS);
    this.debrisMesh.count = 0;
    this.debrisMesh.frustumCulled = false;
    this.scene.add(this.debrisMesh);

    // 6. Ambient Falling Snow Particles (tracks camera)
    const flakePositions = new Float32Array(SNOWFALL_COUNT * 3);
    for (let i = 0; i < SNOWFALL_COUNT; i++) {
      flakePositions[i * 3] = (Math.random() - 0.5) * 140;
      flakePositions[i * 3 + 1] = Math.random() * 55;
      flakePositions[i * 3 + 2] = (Math.random() - 0.5) * 140;
    }
    this.snowfallGeo = new THREE.BufferGeometry();
    this.snowfallGeo.setAttribute('position', new THREE.BufferAttribute(flakePositions, 3));
    this.snowfallMat = new THREE.PointsMaterial({
      color: 0xeef6ff,
      size: 0.55,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    this.snowfallPoints = new THREE.Points(this.snowfallGeo, this.snowfallMat);
    this.snowfallPoints.frustumCulled = false;
    this.scene.add(this.snowfallPoints);

    // Bind input handlers
    this.onKeyDownBound = (e) => this.handleKeyDown(e);
    this.onKeyUpBound = (e) => this.handleKeyUp(e);
    this.onPointerDownBound = (e) => this.handlePointerDown(e);
    this.onPointerMoveBound = (e) => this.handlePointerMove(e);
    this.onPointerUpBound = (e) => this.handlePointerUp(e);
    this.onWheelBound = (e) => this.handleWheel(e);
    this.onContextMenuBound = (e) => e.preventDefault();
    this.onBlurBound = () => {
      this.keys.clear();
      this.leftMouseHeld = false;
      this.pointerDragActive = false;
      this.touchFlareHeld = false;
    };

    this.mountInGameOverlay();
    this.resize(w, h);
    this.attachNetBridge();
    this.resetMatchState();
  }

  // ============================================================================
  // Public ArcadeGameSession Lifecycle
  // ============================================================================

  public start(): void {
    if (this.destroyed) return;
    this.attachListeners();
    if (this.running) return;
    this.running = true;
    this.lastRafMs = performance.now();
    this.publishLocalNetState();
    this.emitHudSnapshot(true);
    this.rafId = requestAnimationFrame(this.tick);
  }

  public restart(): void {
    if (this.destroyed) return;
    this.resetMatchState();
    this.publishLocalNetState();
    this.emitHudSnapshot(true);
    if (!this.running) {
      this.start();
    }
  }

  public resize(width: number, height: number): void {
    const safeW = Math.max(320, Math.floor(width));
    const safeH = Math.max(200, Math.floor(height));
    this.renderer.setSize(safeW, safeH, false);
    this.camera.aspect = safeW / safeH;
    this.camera.updateProjectionMatrix();
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.running = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.detachListeners();
    this.audio.dispose();

    if (this.net) {
      this.net.publishState({
        roomId: this.room.id,
        gameId: 'snowball',
        snow: {
          alive: false,
          color: this.localColor,
          kills: this.localBall?.kills ?? 0,
          totalMass: 0,
          cells: [],
        },
      });
    }
    this.unsubNetEvents?.();
    this.unsubNetEvents = null;
    this.unsubNetPeers?.();
    this.unsubNetPeers = null;

    this.overlayEl?.remove();
    this.overlayEl = null;

    this.clearFallingStars();
    for (const b of this.balls.values()) {
      this.scene.remove(b.visual.root);
      b.visual.dispose();
    }
    this.balls.clear();
    this.remoteTrackers.clear();

    this.sky.dispose();
    this.terrain.dispose();
    this.propRegistry.dispose();
    this.debrisGeo.dispose();
    this.debrisMat.dispose();
    this.snowfallGeo.dispose();
    this.snowfallMat.dispose();
    this.renderer.dispose();
    this.keys.clear();
  }

  public setTouchMove(dx: number, dy: number): void {
    const len = Math.hypot(dx, dy);
    if (len > 0.06) {
      const clamped = Math.min(1, len);
      this.touchMoveX = (dx / len) * clamped;
      this.touchMoveY = (dy / len) * clamped;
    } else {
      this.touchMoveX = 0;
      this.touchMoveY = 0;
    }
  }

  public setTouchAim(dx: number, dy: number): void {
    this.camYaw -= dx * 0.08;
    this.camPitch = clamp(this.camPitch + dy * 0.05, 0.08, 1.05);
  }

  public triggerPrimaryAction(active: boolean): void {
    this.audio.unlock();
    this.touchFlareHeld = active;
  }

  public triggerSecondaryAction(): void {
    // Re-center camera behind velocity direction (or toward Ice Palace when idle)
    if (!this.localBall?.alive) return;
    const speed = Math.hypot(this.localBall.vx, this.localBall.vz);
    if (speed > 0.8) {
      this.camYaw = Math.atan2(-this.localBall.vx, -this.localBall.vz);
    } else {
      const goal = this.layout.objects[this.layout.goalPropId];
      this.camYaw = Math.atan2(this.localBall.x - goal.x, this.localBall.z - goal.z);
    }
  }

  public getHudSnapshot(): ArcadeHudSnapshot {
    const localMass = Math.round(this.localBall?.mass ?? START_MASS);
    const nextTier = this.getNextTier(localMass);
    const topRivalMass = this.getTopRivalMass();
    const onlineHumans = this.getOnlineHumansCount();
    const connectionStatus: ArcadeConnectionStatus = this.net ? this.net.getStatus() : 'offline';
    const flareReady = Boolean(this.localBall && !this.localBall.candleDry && this.localBall.candle > 0.12);

    let statusHintZh = nextTier
      ? `WASD滚动 · SPACE/左键冲刺 · 下个目标 ${nextTier.labelZh} (${formatKg(nextTier.gate)}kg)`
      : `已达终局重量！直冲中央撞碎 ${this.tuning.goalNameZh}！`;
    let statusHintEn = nextTier
      ? `WASD Roll · SPACE/LMB Flare · Next: ${nextTier.labelEn} (${formatKg(nextTier.gate)} kg)`
      : `Max power! Roll to the center and topple ${this.tuning.goalNameEn}!`;

    if (this.matchOver && this.matchResult) {
      statusHintZh = this.matchResult.summaryZh;
      statusHintEn = this.matchResult.summaryEn;
    } else if (this.finaleActive) {
      statusHintZh = `${this.tuning.goalNameZh} 正在崩塌！`;
      statusHintEn = `${this.tuning.goalNameEn} is collapsing!`;
    } else if (!this.localBall?.alive) {
      const sec = Math.max(0.1, this.localBall?.respawnTimer ?? 1).toFixed(1);
      statusHintZh = `雪球碎裂！${sec}s 后在村口篝火重生...`;
      statusHintEn = `Burst! Respawning at the gate in ${sec}s...`;
    } else if (this.activeOmen) {
      if (this.activeOmen.kind === 'avalanche') {
        statusHintZh = `雪崩时刻 (${Math.ceil(this.activeOmen.remaining)}s) · 无视重量，万物皆可碾碎！`;
        statusHintEn = `Avalanche (${Math.ceil(this.activeOmen.remaining)}s) · Smash anything regardless of weight!`;
      } else if (this.activeOmen.kind === 'stars') {
        statusHintZh = `流星坠落！滚过金色流星光柱掠夺巨量质量！`;
        statusHintEn = `Falling Stars! Roll through golden stars for bonus mass!`;
      } else {
        statusHintZh = `极光赏金！领跑者头顶极光柱，撞击领跑者双倍掠夺！`;
        statusHintEn = `Aurora Bounty! Slam the glowing leader for double mass!`;
      }
    }

    return {
      playerScore: localMass,
      enemyScore: topRivalMass,
      targetScore: this.tuning.goalMass,
      timeRemainingSec: Math.max(0, Math.ceil(this.timeRemainingSec)),
      hp: localMass,
      maxHp: this.tuning.goalMass,
      kills: this.localBall?.kills ?? 0,
      deaths: this.localBall?.deaths ?? 0,
      streak: this.localBall?.smashed ?? 0,
      weaponLabel: nextTier ? `NEXT ${formatKg(nextTier.gate)}kg` : 'PALACE READY',
      ammoLabel: flareReady ? 'FLARE READY' : 'RECHARGING',
      chargeRatio: this.localBall?.candle ?? 1,
      statusHintZh,
      statusHintEn,
      killFeed: [...this.killFeed],
      matchOver: this.matchOver,
      result: this.matchResult,
      rank: this.cachedRank,
      totalCompetitors: this.cachedTotalCompetitors,
      mass: localMass,
      cellCount: 1,
      splitReady: flareReady,
      ejectReady: Boolean(this.localBall && this.localBall.mass >= this.tuning.goalMass * 0.98),
      leaderboard: this.cachedLeaderboard.map((e) => ({ ...e })),
      onlineHumans,
      connectionStatus,
    };
  }

  // ============================================================================
  // In-Canvas Genex-Style HUD Overlay (Mass, Next Unlock Bar, Flare Gauge, Radar)
  // ============================================================================

  private mountInGameOverlay(): void {
    const parent = this.canvas.parentElement;
    if (!parent) return;

    const el = document.createElement('div');
    el.className = 'vm-sb3d-hud';
    el.style.cssText =
      'position:absolute;inset:0;pointer-events:none;z-index:4;font-family:Inter,system-ui,-apple-system,sans-serif;color:#eef6ff;overflow:hidden;';

    el.innerHTML = `
      <div class="vm-sb3d-banner" style="position:absolute;top:16px;left:50%;transform:translateX(-50%) translateY(-12px);opacity:0;transition:opacity .28s,transform .28s;padding:8px 18px;border-radius:999px;background:rgba(10,20,42,0.82);border:1px solid rgba(126,232,255,0.48);box-shadow:0 8px 28px rgba(0,0,0,0.42);font-size:13px;font-weight:800;letter-spacing:.6px;text-transform:uppercase;white-space:nowrap;color:#d6f7ff;backdrop-filter:blur(6px);"></div>

      <div class="vm-sb3d-shout" style="position:absolute;top:24%;left:50%;transform:translate(-50%,-50%) scale(0.85);opacity:0;transition:opacity .2s,transform .2s;font-size:30px;font-style:italic;font-weight:900;letter-spacing:1.5px;text-shadow:0 4px 20px rgba(0,0,0,0.68),0 0 18px rgba(120,232,255,0.45);text-align:center;white-space:nowrap;"></div>

      <div class="vm-sb3d-icewarn" style="position:absolute;bottom:118px;left:50%;transform:translateX(-50%);opacity:0;transition:opacity .18s;padding:7px 16px;border-radius:8px;background:rgba(165,24,42,0.85);border:1px solid rgba(255,150,165,0.7);font-size:13px;font-weight:800;letter-spacing:.4px;color:#fff2f4;white-space:nowrap;"></div>

      <div style="position:absolute;left:18px;bottom:18px;display:flex;align-items:flex-end;gap:10px;">
        <div style="display:flex;flex-direction:column;gap:8px;min-width:228px;padding:12px 14px;border-radius:12px;background:linear-gradient(155deg,rgba(10,20,40,0.78),rgba(14,28,54,0.64));border:1px solid rgba(143,232,255,0.28);backdrop-filter:blur(6px);box-shadow:0 10px 26px rgba(0,0,0,0.35);">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <div style="display:flex;align-items:baseline;gap:6px;line-height:1;">
              <span class="vm-sb3d-mass" style="font-size:38px;font-weight:900;font-style:italic;letter-spacing:-1px;font-variant-numeric:tabular-nums;color:#ffffff;text-shadow:0 2px 12px rgba(96,216,255,0.4);transition:transform .14s;">12</span>
              <span style="font-size:14px;font-weight:800;color:#8fe8ff;letter-spacing:.8px;">KG</span>
            </div>
            <button type="button" class="vm-sb3d-wardrobe-btn" style="pointer-events:auto;cursor:pointer;display:inline-flex;align-items:center;gap:5px;padding:5px 10px;border-radius:8px;border:1px solid rgba(143,232,255,0.42);background:rgba(20,44,82,0.82);color:#e6f7ff;font-size:11px;font-weight:800;letter-spacing:.4px;transition:all .16s;">
              <span>外观</span>
              <kbd style="font-size:10px;padding:1px 4px;border-radius:4px;background:rgba(255,255,255,0.14);color:#ffd27a;font-family:monospace;">B</kbd>
            </button>
          </div>
          <div style="display:flex;flex-direction:column;gap:4px;">
            <span class="vm-sb3d-next" style="font-size:11px;font-weight:700;color:#b8d7f5;letter-spacing:.35px;">下一个目标: 木栅栏与路灯 · 30 kg</span>
            <div style="height:6px;width:100%;border-radius:99px;background:rgba(255,255,255,0.14);overflow:hidden;">
              <div class="vm-sb3d-nextfill" style="height:100%;width:40%;border-radius:99px;background:linear-gradient(90deg,#38d9ff,#49f2b0);transition:width .16s;"></div>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:8px;margin-top:2px;">
            <span class="vm-sb3d-flaretxt" style="font-size:10px;font-weight:800;letter-spacing:.6px;color:#ffd27a;min-width:58px;">FLARE</span>
            <div style="flex:1;height:5px;border-radius:99px;background:rgba(255,255,255,0.12);overflow:hidden;">
              <div class="vm-sb3d-flarefill" style="height:100%;width:100%;border-radius:99px;background:linear-gradient(90deg,#ffb04a,#ffe08a);box-shadow:0 0 8px rgba(255,190,90,0.6);"></div>
            </div>
          </div>
        </div>

        <div class="vm-sb3d-wardrobe-panel" style="display:none;pointer-events:auto;width:308px;padding:12px 13px;border-radius:12px;background:linear-gradient(160deg,rgba(10,19,38,0.92),rgba(16,30,58,0.88));border:1px solid rgba(143,232,255,0.38);backdrop-filter:blur(10px);box-shadow:0 14px 36px rgba(0,0,0,0.52);flex-direction:column;gap:10px;">
          <div style="display:flex;align-items:center;justify-content:space-between;">
            <span style="font-size:12px;font-weight:800;letter-spacing:.6px;color:#8fe8ff;">雪球外观衣橱 // STYLE</span>
            <button type="button" class="vm-sb3d-wardrobe-close" style="cursor:pointer;border:0;background:rgba(255,255,255,0.1);color:#cfe4ff;border-radius:6px;padding:2px 8px;font-size:11px;font-weight:700;">收起</button>
          </div>
          <div style="display:flex;flex-direction:column;gap:5px;">
            <span style="font-size:10px;font-weight:800;color:#9bbbe0;letter-spacing:.5px;">皮肤 SKINS (8)</span>
            <div class="vm-sb3d-skin-list" style="display:grid;grid-template-columns:repeat(4,1fr);gap:5px;"></div>
          </div>
          <div style="display:flex;flex-direction:column;gap:5px;">
            <span style="font-size:10px;font-weight:800;color:#9bbbe0;letter-spacing:.5px;">帽子 HATS (10)</span>
            <div class="vm-sb3d-hat-list" style="display:flex;flex-wrap:wrap;gap:5px;"></div>
          </div>
          <div style="display:flex;flex-direction:column;gap:5px;">
            <span style="font-size:10px;font-weight:800;color:#9bbbe0;letter-spacing:.5px;">表情 FACES (6)</span>
            <div class="vm-sb3d-face-list" style="display:flex;flex-wrap:wrap;gap:5px;"></div>
          </div>
        </div>
      </div>

      <div style="position:absolute;right:18px;bottom:18px;width:118px;height:118px;border-radius:50%;background:rgba(8,16,34,0.74);border:1px solid rgba(143,232,255,0.34);box-shadow:0 8px 24px rgba(0,0,0,0.4);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;">
        <canvas class="vm-sb3d-radar" width="112" height="112" style="width:112px;height:112px;border-radius:50%;"></canvas>
      </div>
    `;

    parent.appendChild(el);
    this.overlayEl = el;
    this.massNumEl = el.querySelector('.vm-sb3d-mass');
    this.nextLabelEl = el.querySelector('.vm-sb3d-next');
    this.nextBarFillEl = el.querySelector('.vm-sb3d-nextfill');
    this.flareBarFillEl = el.querySelector('.vm-sb3d-flarefill');
    this.flareStateEl = el.querySelector('.vm-sb3d-flaretxt');
    this.shoutEl = el.querySelector('.vm-sb3d-shout');
    this.bannerEl = el.querySelector('.vm-sb3d-banner');
    this.iceWarnEl = el.querySelector('.vm-sb3d-icewarn');
    this.radarCanvas = el.querySelector('.vm-sb3d-radar');
    this.radarCtx = this.radarCanvas?.getContext('2d') ?? null;
    this.wardrobePanelEl = el.querySelector('.vm-sb3d-wardrobe-panel');
    this.wardrobeBtnEl = el.querySelector('.vm-sb3d-wardrobe-btn');

    this.wardrobeBtnEl?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.toggleWardrobe();
    });
    el.querySelector('.vm-sb3d-wardrobe-close')?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.toggleWardrobe(false);
    });
    this.wardrobePanelEl?.addEventListener('pointerdown', (ev) => ev.stopPropagation());
    this.buildWardrobeButtons();
    this.syncWardrobeActiveStates();
  }

  private buildWardrobeButtons(): void {
    if (!this.wardrobePanelEl) return;
    const skinWrap = this.wardrobePanelEl.querySelector('.vm-sb3d-skin-list');
    const hatWrap = this.wardrobePanelEl.querySelector('.vm-sb3d-hat-list');
    const faceWrap = this.wardrobePanelEl.querySelector('.vm-sb3d-face-list');

    if (skinWrap) {
      skinWrap.innerHTML = '';
      for (const s of SNOW_SKINS) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.dataset.skinId = s.id;
        btn.style.cssText =
          'cursor:pointer;display:flex;align-items:center;gap:5px;padding:4px 6px;border-radius:7px;border:1px solid rgba(255,255,255,0.14);background:rgba(255,255,255,0.06);color:#e6f4ff;font-size:10.5px;font-weight:700;transition:all .14s;white-space:nowrap;';
        btn.innerHTML = `<span style="width:12px;height:12px;border-radius:50%;flex-shrink:0;background:${s.swatch};border:1px solid rgba(255,255,255,0.55);"></span><span>${s.nameZh}</span>`;
        btn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          this.setLocalCosmetics({ skin: s.id });
        });
        skinWrap.appendChild(btn);
      }
    }

    if (hatWrap) {
      hatWrap.innerHTML = '';
      for (const h of SNOW_HATS) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.dataset.hatId = h.id;
        btn.style.cssText =
          'cursor:pointer;display:inline-flex;align-items:center;gap:4px;padding:4px 8px;border-radius:999px;border:1px solid rgba(255,255,255,0.14);background:rgba(255,255,255,0.06);color:#e6f4ff;font-size:10.5px;font-weight:700;transition:all .14s;';
        btn.innerHTML = `<span style="width:8px;height:8px;border-radius:50%;background:${h.swatch};"></span><span>${h.nameZh}</span>`;
        btn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          this.setLocalCosmetics({ hat: h.id });
        });
        hatWrap.appendChild(btn);
      }
    }

    if (faceWrap) {
      faceWrap.innerHTML = '';
      for (const f of SNOW_FACES) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.dataset.faceId = f.id;
        btn.style.cssText =
          'cursor:pointer;padding:4px 8px;border-radius:999px;border:1px solid rgba(255,255,255,0.14);background:rgba(255,255,255,0.06);color:#e6f4ff;font-size:10.5px;font-weight:700;transition:all .14s;';
        btn.textContent = f.nameZh;
        btn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          this.setLocalCosmetics({ face: f.id });
        });
        faceWrap.appendChild(btn);
      }
    }
  }

  private syncWardrobeActiveStates(): void {
    if (!this.wardrobePanelEl) return;
    const styleBtn = (btn: HTMLButtonElement, active: boolean) => {
      btn.style.borderColor = active ? '#49f2b0' : 'rgba(255,255,255,0.14)';
      btn.style.background = active ? 'rgba(73,242,176,0.22)' : 'rgba(255,255,255,0.06)';
      btn.style.color = active ? '#ffffff' : '#cfe4ff';
    };
    this.wardrobePanelEl.querySelectorAll<HTMLButtonElement>('[data-skin-id]').forEach((b) => {
      styleBtn(b, b.dataset.skinId === this.localCosmetics.skin);
    });
    this.wardrobePanelEl.querySelectorAll<HTMLButtonElement>('[data-hat-id]').forEach((b) => {
      styleBtn(b, b.dataset.hatId === this.localCosmetics.hat);
    });
    this.wardrobePanelEl.querySelectorAll<HTMLButtonElement>('[data-face-id]').forEach((b) => {
      styleBtn(b, b.dataset.faceId === this.localCosmetics.face);
    });
  }

  public toggleWardrobe(force?: boolean): void {
    this.wardrobeOpen = force !== undefined ? force : !this.wardrobeOpen;
    if (this.wardrobePanelEl) {
      this.wardrobePanelEl.style.display = this.wardrobeOpen ? 'flex' : 'none';
    }
    if (this.wardrobeBtnEl) {
      this.wardrobeBtnEl.style.borderColor = this.wardrobeOpen
        ? '#49f2b0'
        : 'rgba(143,232,255,0.42)';
      this.wardrobeBtnEl.style.background = this.wardrobeOpen
        ? 'rgba(46,230,214,0.28)'
        : 'rgba(20,44,82,0.82)';
    }
  }

  public setLocalCosmetics(patch: {
    skin?: SnowSkinId;
    hat?: SnowHatId;
    face?: SnowFaceId;
  }): void {
    this.localCosmetics = { ...this.localCosmetics, ...patch };
    saveSnowCosmetics(this.localCosmetics);
    this.localColor = getSkinSpec(this.localCosmetics.skin).accentHex;
    if (this.localBall) {
      this.localBall.color = this.localColor;
      this.localBall.visual.applyCosmetics(this.localCosmetics, this.localColor);
    }
    this.syncWardrobeActiveStates();
    this.publishLocalNetState();
    this.audio.playPickup();
  }

  private showShout(text: string, color = '#fff2c2', duration = 1.15): void {
    if (!this.shoutEl) return;
    this.shoutEl.textContent = text;
    this.shoutEl.style.color = color;
    this.shoutEl.style.opacity = '1';
    this.shoutEl.style.transform = 'translate(-50%,-50%) scale(1.06)';
    this.shoutTimer = duration;
  }

  private showBanner(text: string, duration = 3.6): void {
    if (!this.bannerEl) return;
    this.bannerEl.textContent = text;
    this.bannerEl.style.opacity = '1';
    this.bannerEl.style.transform = 'translateX(-50%) translateY(0)';
    this.bannerTimer = duration;
  }

  private updateInGameOverlay(dt: number): void {
    if (!this.localBall) return;

    if (this.shoutTimer > 0) {
      this.shoutTimer -= dt;
      if (this.shoutTimer <= 0 && this.shoutEl) {
        this.shoutEl.style.opacity = '0';
        this.shoutEl.style.transform = 'translate(-50%,-50%) scale(0.85)';
      }
    }
    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0 && this.bannerEl) {
        this.bannerEl.style.opacity = '0';
        this.bannerEl.style.transform = 'translateX(-50%) translateY(-12px)';
      }
    }

    const mass = Math.round(this.localBall.mass);
    if (this.massNumEl) {
      this.massNumEl.textContent = formatKg(mass);
      if (mass > this.lastMassBumpVal + 2) {
        this.massNumEl.style.transform = 'scale(1.13)';
        setTimeout(() => {
          if (this.massNumEl) this.massNumEl.style.transform = 'scale(1)';
        }, 120);
      }
      this.lastMassBumpVal = mass;
    }

    const next = this.getNextTier(this.localBall.mass);
    const prevGate = this.getPrevTierGate(this.localBall.mass);
    if (this.nextLabelEl && this.nextBarFillEl) {
      if (next) {
        const progress = clamp((this.localBall.mass - prevGate) / Math.max(1, next.gate - prevGate), 0, 1);
        this.nextLabelEl.textContent = `下个目标: ${next.labelZh} · ${formatKg(next.gate)} kg`;
        this.nextBarFillEl.style.width = `${Math.round(progress * 100)}%`;
        this.nextBarFillEl.style.background =
          next.gate >= GOAL_MASS
            ? 'linear-gradient(90deg,#6be2ff,#ffd27a)'
            : 'linear-gradient(90deg,#38d9ff,#49f2b0)';
      } else {
        this.nextLabelEl.textContent = `👑 直冲中央 · 撞碎 ${this.tuning.goalNameZh}！`;
        this.nextBarFillEl.style.width = '100%';
        this.nextBarFillEl.style.background = 'linear-gradient(90deg,#ffd27a,#ff7c5c)';
      }
    }

    if (this.flareBarFillEl && this.flareStateEl) {
      const pct = Math.round(clamp(this.localBall.candle, 0, 1) * 100);
      this.flareBarFillEl.style.width = `${pct}%`;
      this.flareBarFillEl.style.opacity = this.localBall.candleDry ? '0.42' : '1';
      this.flareStateEl.textContent = this.localBall.flaring
        ? 'BOOST!'
        : this.localBall.candleDry
          ? 'COOLING'
          : 'FLARE';
      this.flareStateEl.style.color = this.localBall.flaring ? '#49f2b0' : '#ffd27a';
    }

    if (this.iceWarnEl) {
      if (this.tuning.hasIceLake && this.localBall.alive && this.localBall.iceStress > 0.08) {
        this.iceWarnEl.style.opacity = '1';
        this.iceWarnEl.textContent =
          this.localBall.iceStress > 0.55
            ? '⚠ 冰面即将碎裂 — 立刻冲回厚冰或岸边！'
            : '❄ 脚下冰面正在嘎吱作响，质量接近薄冰承重上限！';
      } else {
        this.iceWarnEl.style.opacity = '0';
      }
    }

    this.radarTickAccum += dt;
    if (this.radarTickAccum >= 0.08) {
      this.radarTickAccum = 0;
      this.drawMiniRadar();
    }
  }

  private drawMiniRadar(): void {
    const ctx = this.radarCtx;
    if (!ctx || !this.localBall) return;
    const size = 112;
    const cx = size / 2;
    const cy = size / 2;
    const rad = 50;
    const scale = rad / this.tuning.worldRadius;

    ctx.clearRect(0, 0, size, size);

    // Arena ring background
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.fillStyle = this.tuning.hasIceLake ? 'rgba(26, 72, 118, 0.52)' : 'rgba(18, 36, 66, 0.58)';
    ctx.fill();

    // Ring guides
    ctx.strokeStyle = 'rgba(143, 232, 255, 0.16)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, rad * 0.5, 0, Math.PI * 2);
    ctx.stroke();

    // Center Ice Palace / Ice Heart diamond marker
    const goal = this.layout.objects[this.layout.goalPropId];
    if (goal && goal.alive) {
      const gx = cx + goal.x * scale;
      const gy = cy + goal.z * scale;
      ctx.save();
      ctx.translate(gx, gy);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = this.localBall.mass >= GOAL_MASS * 0.98 ? '#ffd27a' : '#70e8ff';
      ctx.fillRect(-4.5, -4.5, 9, 9);
      ctx.restore();
    }

    // Falling stars golden pips
    for (const st of this.stars) {
      if (st.claimed) continue;
      ctx.fillStyle = '#ffe066';
      ctx.beginPath();
      ctx.arc(cx + st.x * scale, cy + st.z * scale, 2.4, 0, Math.PI * 2);
      ctx.fill();
    }

    // Rivals
    for (const b of this.balls.values()) {
      if (!b.alive || b.id === this.localId) continue;
      const bx = cx + b.x * scale;
      const by = cy + b.z * scale;
      const bigger = b.mass > this.localBall.mass * 1.15;
      ctx.fillStyle = b.kind === 'remote' ? '#49f2b0' : bigger ? '#ff6b8b' : '#89b4d8';
      ctx.beginPath();
      ctx.arc(bx, by, b.id === this.leaderId ? 3.5 : 2.3, 0, Math.PI * 2);
      ctx.fill();
    }

    // Local player arrow
    if (this.localBall.alive) {
      const px = cx + this.localBall.x * scale;
      const py = cy + this.localBall.z * scale;
      ctx.save();
      ctx.translate(px, py);
      // Forward vector from camYaw is (-sin(camYaw), -cos(camYaw))
      ctx.rotate(-this.camYaw);
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(0, -5.5);
      ctx.lineTo(3.8, 4.2);
      ctx.lineTo(0, 2.2);
      ctx.lineTo(-3.8, 4.2);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  // ============================================================================
  // Match Setup & Reset
  // ============================================================================

  private resetMatchState(): void {
    this.simTime = 0;
    this.timeRemainingSec = this.tuning.matchDurationSec;
    this.matchOver = false;
    this.matchResult = undefined;
    this.finaleActive = false;
    this.finaleTimer = 0;
    this.finaleWinnerId = null;
    this.activeOmen = null;
    this.nextOmenAt = Math.round(30 / this.tuning.omenFrequencyScale);
    this.omenIndex = 0;
    this.killFeed = [];
    this.debris.length = 0;
    this.debrisMesh.count = 0;
    this.debrisMesh.instanceMatrix.needsUpdate = true;
    this.pvpLockout.clear();
    this.snowCover.reset();
    this.clearFallingStars();

    // Revive all world props
    for (const obj of this.layout.objects) {
      obj.alive = true;
      obj.respawnAt = NaN;
      obj.reviveT = 1;
      obj.x = obj.homeX;
      obj.z = obj.homeZ;
      obj.y = this.layout.heightAt(obj.x, obj.z);
      const mesh = this.propMeshes.get(obj.id);
      if (mesh) {
        mesh.visible = true;
        mesh.position.set(obj.x, obj.y, obj.z);
        mesh.scale.setScalar(obj.scale);
      }
    }

    // Clear old local & bot balls (preserve live remote humans)
    for (const [id, ball] of this.balls) {
      if (ball.kind !== 'remote') {
        this.scene.remove(ball.visual.root);
        ball.visual.dispose();
        this.balls.delete(id);
      }
    }

    // Spawn Local Player with saved cosmetics
    this.localCosmetics = loadSavedSnowCosmetics();
    this.localColor = getSkinSpec(this.localCosmetics.skin).accentHex;
    this.localBall = this.createBall(
      this.localId,
      this.playerName,
      'local',
      this.localColor,
      this.localCosmetics
    );
    this.spawnBall(this.localBall, START_MASS, 0);
    this.snapCameraBehindSpawn(this.localBall);
    this.syncWardrobeActiveStates();

    // Spawn AI Bots with varied skins, hats, and faces
    const rng = mulberry32(this.roomSeed ^ 0x4207);
    for (let i = 0; i < this.tuning.botCount; i++) {
      const botId = `bot-${i}`;
      const botName = BOT_NAMES[i % BOT_NAMES.length];
      const botCosmetics = pickBotCosmetics(i + (this.roomSeed & 7));
      const botColor = SNOWBALL_SCARF_COLORS[(i + 2) % SNOWBALL_SCARF_COLORS.length];
      const bot = this.createBall(botId, botName, 'bot', botColor, botCosmetics);
      const startMass = START_MASS + (i % 4) * 4;
      this.spawnBall(bot, startMass, (i + 1) % this.layout.spawns.length);
      bot.aiWanderAngle = rng() * Math.PI * 2;
    }

    this.recomputeLeaderboard();
    this.showBanner(
      this.tuning.hasIceLake
        ? `极光冰湖 · 滚大雪球，击碎湖心 ${this.tuning.goalNameZh} (12,000 kg)！`
        : `童话雪夜 · 撞碎更小的物体长大，推倒山巅 ${this.tuning.goalNameZh} (12,000 kg)！`,
      4.5
    );
  }

  private createBall(
    id: string,
    name: string,
    kind: 'local' | 'bot' | 'remote',
    color: string,
    cosmetics: SnowCosmeticLoadout
  ): BallEntity {
    const visual = createSnowballVisual(color, kind === 'local', name, kind !== 'bot', cosmetics);
    this.scene.add(visual.root);
    const ball: BallEntity = {
      id,
      name,
      kind,
      color,
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      mass: START_MASS,
      radius: massToRadius(START_MASS),
      quat: new THREE.Quaternion(),
      candle: 1,
      candleDry: false,
      flaring: false,
      alive: true,
      respawnTimer: 0,
      safeTimer: SAFE_SPAWN_SEC,
      grounded: true,
      smashed: 0,
      kills: 0,
      deaths: 0,
      bestMass: START_MASS,
      rank: 1,
      iceStress: 0,
      iceCreakCooldown: 0,
      bonkCooldown: 0,
      visual,
      aiTargetPropId: -1,
      aiRetargetTimer: 0,
      aiWanderAngle: Math.random() * Math.PI * 2,
    };
    this.balls.set(id, ball);
    return ball;
  }

  private spawnBall(ball: BallEntity, mass: number, preferredSpawnIdx = -1): void {
    const spawns = this.layout.spawns;
    const baseIdx = preferredSpawnIdx >= 0 ? preferredSpawnIdx % spawns.length : Math.floor(Math.random() * spawns.length);
    let chosen = spawns[baseIdx];
    let bestClear = -Infinity;

    for (let i = 0; i < spawns.length; i++) {
      const sp = spawns[(baseIdx + i) % spawns.length];
      let minDist = Infinity;
      for (const other of this.balls.values()) {
        if (other === ball || !other.alive) continue;
        minDist = Math.min(minDist, Math.hypot(other.x - sp.x, other.z - sp.z) - other.radius);
      }
      if (minDist >= 14) {
        chosen = sp;
        break;
      }
      if (minDist > bestClear) {
        bestClear = minDist;
        chosen = sp;
      }
    }

    const safeMass = Math.max(START_MASS, mass);
    ball.mass = safeMass;
    ball.radius = massToRadius(safeMass);
    ball.bestMass = Math.max(ball.bestMass, safeMass);
    ball.x = chosen.x + (Math.random() - 0.5) * 3;
    ball.z = chosen.z + (Math.random() - 0.5) * 3;
    ball.y = this.layout.heightAt(ball.x, ball.z) + ball.radius;
    ball.vx = 0;
    ball.vy = 0;
    ball.vz = 0;
    ball.alive = true;
    ball.respawnTimer = 0;
    ball.safeTimer = SAFE_SPAWN_SEC;
    ball.candle = 1;
    ball.candleDry = false;
    ball.flaring = false;
    ball.iceStress = 0;
    ball.grounded = true;
    ball.visual.root.visible = true;
    this.syncBallVisual(ball, 0);
  }

  private snapCameraBehindSpawn(ball: BallEntity): void {
    // Face inward toward the Ice Palace at (0, -2)
    this.camYaw = Math.atan2(ball.x, ball.z);
    this.camPitch = 0.3;
    const dist = (3.8 + ball.radius * 4.4) * this.camZoom;
    this.camPos.set(
      ball.x + Math.sin(this.camYaw) * Math.cos(this.camPitch) * dist,
      ball.y + Math.sin(this.camPitch) * dist + ball.radius * 0.6,
      ball.z + Math.cos(this.camYaw) * Math.cos(this.camPitch) * dist
    );
    this.camLook.set(ball.x, ball.y + ball.radius * 0.6, ball.z);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
  }

  // ============================================================================
  // Main Loop (Fixed 60Hz Simulation + Smooth Render)
  // ============================================================================

  private readonly tick = (nowMs: number): void => {
    if (!this.running || this.destroyed) return;
    const rawDt = Math.min(0.1, Math.max(0.001, (nowMs - this.lastRafMs) / 1000));
    this.lastRafMs = nowMs;

    this.accumSec = Math.min(this.accumSec + rawDt, 0.15);
    while (this.accumSec >= FIXED_DT) {
      this.fixedStep(FIXED_DT);
      this.accumSec -= FIXED_DT;
    }

    this.updateRemoteVisuals(nowMs, rawDt);
    this.updateDebrisVisuals();
    this.updateSnowfall(rawDt);
    this.updateCamera(rawDt);

    const auroraBoost =
      (this.activeOmen?.kind === 'aurora' ? 0.85 : 0) + (this.finaleActive ? 1.4 : 0);
    this.sky.update(this.simTime, auroraBoost);

    // Pulse Ice Palace light
    const goal = this.layout.objects[this.layout.goalPropId];
    if (goal) {
      const pulse = 0.85 + 0.25 * Math.sin(this.simTime * 2.6);
      this.palaceLight.intensity = goal.alive ? 4.4 * pulse : Math.max(0, 10 - this.finaleTimer * 2.2);
      if (goal.alive && this.tuning.mapMode === 'lake') {
        const mesh = this.propMeshes.get(goal.id);
        if (mesh) mesh.rotation.y = this.simTime * 0.25;
      }
    }

    // Warm light follows local snowball
    if (this.localBall?.alive) {
      this.playerWarmLight.position.set(
        this.localBall.x,
        this.localBall.y + this.localBall.radius * 1.4,
        this.localBall.z
      );
      this.playerWarmLight.intensity = this.localBall.flaring ? 3.4 : 1.45;
      const spd = Math.hypot(this.localBall.vx, this.localBall.vz);
      const maxS = radiusToMaxSpeed(this.localBall.radius);
      this.audio.updateRoll(clamp(spd / Math.max(1, maxS), 0, 1.4), this.localBall.grounded, this.localBall.flaring);
    } else {
      this.audio.updateRoll(0, false, false);
    }

    this.renderer.render(this.scene, this.camera);
    this.updateInGameOverlay(rawDt);

    this.hudEmitAccum += rawDt;
    if (this.hudEmitAccum >= HUD_EMIT_INTERVAL) {
      this.hudEmitAccum = 0;
      this.emitHudSnapshot(false);
    }

    this.netPubAccum += rawDt;
    if (this.netPubAccum >= NET_PUBLISH_INTERVAL) {
      this.netPubAccum = 0;
      this.publishLocalNetState();
    }

    this.rafId = requestAnimationFrame(this.tick);
  };

  private fixedStep(dt: number): void {
    this.simTime += dt;

    if (this.matchOver) {
      this.stepDebris(dt);
      return;
    }

    if (this.finaleActive) {
      this.finaleTimer += dt;
      this.stepDebris(dt);
      if (this.finaleTimer >= this.finaleDuration) {
        this.finishMatch(true);
      }
      return;
    }

    // Countdown match timer
    this.timeRemainingSec = Math.max(0, this.timeRemainingSec - dt);
    if (this.timeRemainingSec <= 0) {
      this.finishMatch(false);
      return;
    }

    // Update mobile world creatures (gingerbread / penguins / snow sprites)
    this.stepMobileProps(dt);

    // Update Omen events (Stars / Avalanche / Aurora Bounty)
    this.stepOmens(dt);

    // Step local & bot balls
    for (const ball of this.balls.values()) {
      if (ball.kind === 'remote') continue;
      if (!ball.alive) {
        ball.respawnTimer -= dt;
        if (ball.respawnTimer <= 0) {
          this.spawnBall(ball, Math.max(START_MASS, ball.mass));
          if (ball.kind === 'local') {
            this.snapCameraBehindSpawn(ball);
          }
        }
        continue;
      }

      ball.safeTimer = Math.max(0, ball.safeTimer - dt);
      ball.bonkCooldown = Math.max(0, ball.bonkCooldown - dt);
      ball.iceCreakCooldown = Math.max(0, ball.iceCreakCooldown - dt);

      const input = ball.kind === 'local' ? this.sampleLocalInput(dt) : this.computeBotInput(ball, dt);
      this.stepBallPhysics(ball, input, dt);
      this.checkPropCollisions(ball, dt);
      this.checkIceStress(ball, dt);
      this.checkSnowHarvest(ball, dt);
      this.checkStarPickups(ball);
      this.syncBallVisual(ball, dt);
    }

    // PvP Snowball-vs-Snowball Clash & Burst
    this.stepPvpCollisions();

    // Debris physics & pickup
    this.stepDebris(dt);
    this.stepDebrisPickups();

    // Prop regrow
    this.stepPropRegrow(dt);

    // Recompute leaderboard & leader crown
    this.recomputeLeaderboard();
  }

  // ============================================================================
  // Input Sampling & Bot AI
  // ============================================================================

  private sampleLocalInput(dt: number): { dirX: number; dirZ: number; flare: boolean } {
    let right = 0;
    let forward = 0;

    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) forward += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) forward -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) right += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) right -= 1;

    if (Math.abs(this.touchMoveX) > 0.05 || Math.abs(this.touchMoveY) > 0.05) {
      right = this.touchMoveX;
      forward = -this.touchMoveY;
    }

    // Smooth auto-turn camera follow when steering left/right without mouse dragging
    if (!this.pointerDragActive && Math.abs(right) > 0.1) {
      const turnRate = forward >= -0.1 ? 1.15 : -0.75;
      this.camYaw -= right * turnRate * dt;
    }

    const fwdX = -Math.sin(this.camYaw);
    const fwdZ = -Math.cos(this.camYaw);
    const rightX = Math.cos(this.camYaw);
    const rightZ = -Math.sin(this.camYaw);

    let dirX = fwdX * forward + rightX * right;
    let dirZ = fwdZ * forward + rightZ * right;
    const len = Math.hypot(dirX, dirZ);
    if (len > 1) {
      dirX /= len;
      dirZ /= len;
    }

    const flare =
      this.keys.has('Space') ||
      this.keys.has('ShiftLeft') ||
      this.keys.has('ShiftRight') ||
      this.leftMouseHeld ||
      this.touchFlareHeld;

    // If holding flare with no direction keys, boost forward along camera heading!
    if (flare && len < 0.08) {
      dirX = fwdX;
      dirZ = fwdZ;
    }

    return { dirX, dirZ, flare };
  }

  private computeBotInput(bot: BallEntity, dt: number): { dirX: number; dirZ: number; flare: boolean } {
    bot.aiRetargetTimer -= dt;

    // If heavy enough for the Ice Palace / Ice Heart, rush the center!
    if (bot.mass >= GOAL_MASS * 0.98) {
      const goal = this.layout.objects[this.layout.goalPropId];
      if (goal && goal.alive) {
        const dx = goal.x - bot.x;
        const dz = goal.z - bot.z;
        const d = Math.hypot(dx, dz) || 1;
        return { dirX: dx / d, dirZ: dz / d, flare: bot.candle > 0.35 };
      }
    }

    // Look for nearby landed falling star first
    for (const st of this.stars) {
      if (st.landed && !st.claimed) {
        const dx = st.x - bot.x;
        const dz = st.z - bot.z;
        const d = Math.hypot(dx, dz);
        if (d < 48) {
          return { dirX: dx / (d || 1), dirZ: dz / (d || 1), flare: d > 14 && bot.candle > 0.5 };
        }
      }
    }

    // Avoid thin ice if overloaded on lake map
    if (this.tuning.hasIceLake && bot.iceStress > 0.25) {
      const d = Math.hypot(bot.x, bot.z) || 1;
      return { dirX: bot.x / d, dirZ: bot.z / d, flare: bot.candle > 0.25 };
    }

    let target = bot.aiTargetPropId >= 0 ? this.layout.objects[bot.aiTargetPropId] : undefined;
    const isTargetValid = target && target.alive && this.canBallBreak(bot, target);

    if (!isTargetValid || bot.aiRetargetTimer <= 0) {
      bot.aiRetargetTimer = 1.4 + Math.random() * 1.4;
      let bestId = -1;
      let bestScore = -Infinity;
      const sampleCount = 36;
      const total = this.layout.objects.length;
      for (let s = 0; s < sampleCount; s++) {
        const idx = Math.floor(Math.random() * total);
        const obj = this.layout.objects[idx];
        if (!obj.alive || !this.canBallBreak(bot, obj)) continue;
        if (obj.type === 'icePalace' && bot.mass < GOAL_MASS * 0.98) continue;
        const dist = Math.hypot(obj.x - bot.x, obj.z - bot.z);
        const gain = computeSmashGain(obj.spec, bot.mass, this.tuning.gainMultiplier);
        const score = gain / (dist + 12);
        if (score > bestScore) {
          bestScore = score;
          bestId = obj.id;
        }
      }
      bot.aiTargetPropId = bestId;
      target = bestId >= 0 ? this.layout.objects[bestId] : undefined;
    }

    if (target && target.alive) {
      const dx = target.x - bot.x;
      const dz = target.z - bot.z;
      const d = Math.hypot(dx, dz) || 1;
      return { dirX: dx / d, dirZ: dz / d, flare: d > 28 && bot.candle > 0.55 };
    }

    // Fallback gentle wander toward mid-arena
    bot.aiWanderAngle += (Math.random() - 0.5) * dt * 1.6;
    const tx = Math.cos(bot.aiWanderAngle) * 110 - bot.x;
    const tz = Math.sin(bot.aiWanderAngle) * 110 - bot.z;
    const d = Math.hypot(tx, tz) || 1;
    return { dirX: tx / d, dirZ: tz / d, flare: false };
  }

  // ============================================================================
  // 3D Ball Rolling Physics (Slope Gravity, Flare Boost, Slippery Lake Ice)
  // ============================================================================

  private stepBallPhysics(
    ball: BallEntity,
    input: { dirX: number; dirZ: number; flare: boolean },
    dt: number
  ): void {
    // 1. Flare energy management (exact Genex candle drain/regen)
    if (ball.candle <= 0.02) {
      ball.candleDry = true;
    } else if (ball.candleDry && ball.candle >= FLARE_RECOVER_THRESHOLD) {
      ball.candleDry = false;
    }
    const moveMag = Math.hypot(input.dirX, input.dirZ);
    ball.flaring = input.flare && !ball.candleDry && ball.candle > 0.02 && moveMag > 0.08;
    if (ball.flaring) {
      ball.candle = Math.max(0, ball.candle - FLARE_DRAIN_PER_SEC * dt);
    } else {
      ball.candle = Math.min(1, ball.candle + FLARE_REGEN_PER_SEC * dt);
    }

    const surface = this.layout.surfaceAt(ball.x, ball.z);
    const onSlipperyIce = this.tuning.hasIceLake && (surface === 'thickIce' || surface === 'thinIce');

    // 2. Acceleration toward desired heading (exact Genex speed & accel curves)
    const maxSpeed =
      radiusToMaxSpeed(ball.radius) *
      (ball.flaring ? FLARE_SPEED_MULT : 1) *
      (onSlipperyIce ? 1.15 : 1);
    const accel =
      radiusToAccel(ball.radius) *
      (ball.flaring ? FLARE_ACCEL_MULT : 1) *
      (ball.grounded ? 1 : 0.35) *
      (onSlipperyIce ? 0.62 : 1);

    if (moveMag > 0.04) {
      const nx = input.dirX / Math.max(1, moveMag);
      const nz = input.dirZ / Math.max(1, moveMag);
      const desiredSpd = maxSpeed * Math.min(1, moveMag);
      const along = ball.vx * nx + ball.vz * nz;
      let dvx = 0;
      let dvz = 0;
      if (along < desiredSpd) {
        const diff = desiredSpd - along;
        dvx += nx * diff;
        dvz += nz * diff;
      }
      // Lateral grip damping (less grip on frozen lake = fun ice drift!)
      const latX = ball.vx - nx * along;
      const latZ = ball.vz - nz * along;
      const lateralGrip = onSlipperyIce ? 0.24 : 0.62;
      dvx -= latX * lateralGrip;
      dvz -= latZ * lateralGrip;

      const maxDv = accel * dt;
      const dvLen = Math.hypot(dvx, dvz);
      if (dvLen > maxDv && dvLen > 1e-6) {
        dvx = (dvx / dvLen) * maxDv;
        dvz = (dvz / dvLen) * maxDv;
      }
      ball.vx += dvx;
      ball.vz += dvz;
    } else {
      // Natural coasting drag
      const drag = onSlipperyIce ? Math.exp(-0.55 * dt) : Math.exp(-2.1 * dt);
      ball.vx *= drag;
      ball.vz *= drag;
    }

    // 3. Terrain slope gravity (rolling downhill feels awesome!)
    this.layout.normalAt(ball.x, ball.z, this.tmpNorm);
    if (ball.grounded) {
      ball.vx += this.tmpNorm.x * GRAVITY * 0.55 * dt;
      ball.vz += this.tmpNorm.z * GRAVITY * 0.55 * dt;
    }

    // 4. Vertical motion & ground contact
    ball.vy -= GRAVITY * dt;
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;
    ball.z += ball.vz * dt;

    // 5. Outer mountain valley wall containment
    const maxR = this.tuning.worldRadius - ball.radius;
    const distCenter = Math.hypot(ball.x, ball.z);
    if (distCenter > maxR && distCenter > 1e-5) {
      const nx = ball.x / distCenter;
      const nz = ball.z / distCenter;
      ball.x = nx * maxR;
      ball.z = nz * maxR;
      const outward = ball.vx * nx + ball.vz * nz;
      if (outward > 0) {
        ball.vx -= nx * outward * 1.4;
        ball.vz -= nz * outward * 1.4;
        if (ball.kind === 'local' && outward > 6 && ball.bonkCooldown <= 0) {
          ball.bonkCooldown = 0.4;
          this.shakeAmp = Math.max(this.shakeAmp, Math.min(0.6, outward * 0.04));
          this.audio.playBonk(outward * 0.06);
        }
      }
    }

    // Ground height clamping
    const groundY = this.layout.heightAt(ball.x, ball.z);
    const minY = groundY + ball.radius;
    if (ball.y <= minY) {
      ball.y = minY;
      if (ball.vy < -3) {
        ball.vy = -ball.vy * 0.18;
      } else {
        ball.vy = 0;
      }
      ball.grounded = true;
    } else {
      ball.grounded = ball.y - minY < 0.28 + ball.radius * 0.05;
    }

    // 6. True rolling quaternion rotation from horizontal displacement
    const stepSpeed = Math.hypot(ball.vx, ball.vz);
    if (stepSpeed > 0.05) {
      this.tmpVecA.set(ball.vx, 0, ball.vz).normalize();
      this.tmpAxis.crossVectors(this.upVec, this.tmpVecA).normalize();
      const angle = (stepSpeed * dt) / Math.max(0.35, ball.radius);
      this.tmpQuat.setFromAxisAngle(this.tmpAxis, angle);
      ball.quat.premultiply(this.tmpQuat).normalize();
    }
  }

  // ============================================================================
  // Prop Collision, Smashing, Bonking & Finale Collapse
  // ============================================================================

  private canBallBreak(ball: BallEntity, prop: WorldProp): boolean {
    if (!prop.alive) return false;
    if (prop.type === 'icePalace') {
      return ball.mass >= GOAL_MASS * 0.98;
    }
    if (prop.type === 'frostGiant') {
      return ball.mass >= prop.spec.gate * 0.98;
    }
    if (this.activeOmen?.kind === 'avalanche') {
      return true;
    }
    return ball.mass >= prop.spec.gate * 0.98;
  }

  private checkPropCollisions(ball: BallEntity, dt: number): void {
    const cellSize = this.layout.gridCellSize;
    const cx = Math.floor(ball.x / cellSize);
    const cz = Math.floor(ball.z / cellSize);
    const span = Math.ceil((ball.radius + 8) / cellSize);
    const stamp = ++this.stampSeq;

    for (let dz = -span; dz <= span; dz++) {
      for (let dx = -span; dx <= span; dx++) {
        const bucket = this.layout.grid.get(gridKey(cx + dx, cz + dz));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const propId = bucket[i];
          if (this.seenPropStamp[propId] === stamp) continue;
          this.seenPropStamp[propId] = stamp;
          const prop = this.layout.objects[propId];
          if (!prop.alive) continue;
          this.resolveBallProp(ball, prop, dt);
        }
      }
    }

    // Check mobile props (gingerbread / penguins / snow sprites)
    for (let i = 0; i < this.layout.objects.length; i++) {
      const prop = this.layout.objects[i];
      if (!prop.mobile || !prop.alive) continue;
      const dist = Math.hypot(ball.x - prop.x, ball.z - prop.z);
      if (dist < ball.radius + prop.radius + 0.15) {
        this.smashProp(ball, prop);
      }
    }
  }

  private resolveBallProp(ball: BallEntity, prop: WorldProp, _dt: number): void {
    if (ball.y - ball.radius > prop.y + prop.height + 0.3) return;

    let hit = false;
    let pushNx = 0;
    let pushNz = 0;
    let overlap = 0;

    if (prop.isBox) {
      const cos = Math.cos(-prop.rot);
      const sin = Math.sin(-prop.rot);
      const dx = ball.x - prop.x;
      const dz = ball.z - prop.z;
      const lx = dx * cos - dz * sin;
      const lz = dx * sin + dz * cos;
      const clx = clamp(lx, -prop.hx, prop.hx);
      const clz = clamp(lz, -prop.hz, prop.hz);
      const dlx = lx - clx;
      const dlz = lz - clz;
      const d = Math.hypot(dlx, dlz);
      if (d < ball.radius + 0.04) {
        hit = true;
        if (d > 1e-4) {
          const lnx = dlx / d;
          const lnz = dlz / d;
          pushNx = lnx * cos + lnz * sin;
          pushNz = -lnx * sin + lnz * cos;
          overlap = ball.radius - d;
        } else {
          const dTotal = Math.hypot(dx, dz) || 1;
          pushNx = dx / dTotal;
          pushNz = dz / dTotal;
          overlap = ball.radius * 0.5;
        }
      }
    } else {
      const dx = ball.x - prop.x;
      const dz = ball.z - prop.z;
      const d = Math.hypot(dx, dz);
      const minD = ball.radius + prop.radius * 0.95;
      if (d < minD) {
        hit = true;
        if (d > 1e-4) {
          pushNx = dx / d;
          pushNz = dz / d;
        } else {
          pushNx = 1;
          pushNz = 0;
        }
        overlap = minD - d;
      }
    }

    if (!hit) return;

    if (this.canBallBreak(ball, prop)) {
      this.smashProp(ball, prop);
      return;
    }

    // Too light! Bounce off (Bonk)
    ball.x += pushNx * (overlap + 0.04);
    ball.z += pushNz * (overlap + 0.04);
    const intoSpeed = -(ball.vx * pushNx + ball.vz * pushNz);
    if (intoSpeed > 0) {
      ball.vx += pushNx * intoSpeed * 1.48;
      ball.vz += pushNz * intoSpeed * 1.48;
      if (intoSpeed > 2.5 && ball.bonkCooldown <= 0) {
        ball.bonkCooldown = 0.42;
        const loss = computeBonkLoss(ball.mass, intoSpeed, false);
        if (loss > 0.3) {
          this.addMass(ball, -loss);
        }
        if (ball.kind === 'local') {
          this.shakeAmp = Math.max(this.shakeAmp, Math.min(0.85, intoSpeed * 0.055));
          this.audio.playBonk(intoSpeed / 14);
          this.showShout(
            `需达到 ${formatKg(prop.spec.gate)} KG · ${prop.spec.labelZh}`,
            '#ff98a4',
            1.15
          );
        }
      }
    }
  }

  private smashProp(ball: BallEntity, prop: WorldProp, fromRemote = false): void {
    if (!prop.alive) return;
    prop.alive = false;
    const mesh = this.propMeshes.get(prop.id);
    if (mesh) mesh.visible = false;

    // Finale trigger: The Ice Palace / Ice Heart collapses!
    if (prop.type === 'icePalace') {
      this.triggerFinale(ball, prop);
      return;
    }

    const delay = propRespawnSec(prop.type, Math.random());
    prop.respawnAt = Number.isFinite(delay) ? this.simTime + delay : Infinity;

    const gain = computeSmashGain(prop.spec, ball.mass, this.tuning.gainMultiplier);
    const drag = computeSmashDrag(prop.spec, ball.mass);
    if (!fromRemote) {
      ball.smashed++;
      this.addMass(ball, gain);
      if (prop.type === 'sprite') {
        ball.candle = 1;
        ball.candleDry = false;
      }
      ball.vx *= 1 - drag;
      ball.vz *= 1 - drag;
    }

    // Spawn flying collectible debris chunks
    this.spawnPropDebris(prop, ball);

    // Bell Tower / Lighthouse shockwave (TOLL!)
    if (prop.type === 'bellTower') {
      this.triggerBellTowerShockwave(prop, ball);
    }

    // Local feedback (sound, camera shake, stylized shout)
    if (ball.kind === 'local') {
      const shake =
        prop.type === 'frostGiant'
          ? 1.6
          : prop.type === 'bellTower'
            ? 1.35
            : prop.type === 'cottage'
              ? 1.05
              : prop.type === 'fir' || prop.type === 'reindeer' || prop.type === 'nutcracker'
                ? 0.45
                : 0.14;
      this.shakeAmp = Math.max(this.shakeAmp, shake);
      this.audio.playSmash(prop.spec.breakStyle, Math.log10(Math.max(10, prop.spec.gate)));
      if (prop.spec.gate >= 30 || gain >= 8) {
        this.showShout(`${prop.spec.shout}  +${formatKg(gain)} kg`, '#fff0a8', 0.95);
      }
      if (prop.spec.gate >= 1500) {
        this.pushFeed(prop.spec.feedZh.replace('{who}', ball.name));
      }
      if (this.net && prop.spec.gate >= 300) {
        this.net.publishEvent({
          t: 'snow_pellet',
          roomId: this.room.id,
          from: this.localId,
          pelletId: prop.id,
          ts: Date.now(),
        });
      }
    } else if (prop.type === 'bellTower') {
      const d = Math.hypot(this.localBall.x - prop.x, this.localBall.z - prop.z);
      if (d < TOLL_RADIUS * 2.2) {
        this.shakeAmp = Math.max(this.shakeAmp, 1.1 * (1 - d / (TOLL_RADIUS * 2.2)));
      }
      this.pushFeed(prop.spec.feedZh.replace('{who}', ball.name));
    }
  }

  private triggerBellTowerShockwave(prop: WorldProp, attacker: BallEntity): void {
    for (const b of this.balls.values()) {
      if (b === attacker || !b.alive || b.kind === 'remote') continue;
      const dx = b.x - prop.x;
      const dz = b.z - prop.z;
      const d = Math.hypot(dx, dz);
      const maxD = TOLL_RADIUS + b.radius;
      if (d >= maxD) continue;
      const falloff = (1 - d / maxD) * clamp(Math.pow(TOLL_REF_MASS / Math.max(1, b.mass), 0.25), 0.5, 1.5);
      const nx = d > 0.01 ? dx / d : 1;
      const nz = d > 0.01 ? dz / d : 0;
      b.vx += nx * TOLL_SHOVE * falloff;
      b.vz += nz * TOLL_SHOVE * falloff;
      b.vy = Math.max(b.vy, TOLL_HOP * falloff);
      b.grounded = false;
    }
  }

  private triggerFinale(winner: BallEntity, palace: WorldProp): void {
    if (this.finaleActive) return;
    this.finaleActive = true;
    this.finaleTimer = 0;
    this.finaleWinnerId = winner.id;
    this.shakeAmp = 1.65;
    this.audio.playSmash('finale', 4);

    this.showShout(`${palace.spec.shout}`, '#78f2ff', 4.5);
    this.showBanner(`👑 ${winner.name} 推倒了 ${this.tuning.goalNameZh}！极光爆发！`, 5.5);
    this.pushFeed(`${winner.name} 推倒了 ${this.tuning.goalNameZh}！`);

    // Dramatic burst of giant crystalline palace shards!
    for (let i = 0; i < 42; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 8 + Math.random() * 22;
      this.pushDebris({
        x: palace.x + (Math.random() - 0.5) * 12,
        y: palace.y + 3 + Math.random() * 14,
        z: palace.z + (Math.random() - 0.5) * 12,
        vx: Math.cos(a) * spd,
        vy: 10 + Math.random() * 18,
        vz: Math.sin(a) * spd,
        rx: Math.random() * 6,
        ry: Math.random() * 6,
        rz: Math.random() * 6,
        vrx: (Math.random() - 0.5) * 9,
        vry: (Math.random() - 0.5) * 9,
        scale: 1.2 + Math.random() * 2.2,
        color: new THREE.Color(i % 3 === 0 ? 0xd8f8ff : 0x5fd6ff),
        gain: 0,
        age: 0,
        ttl: 8,
        pickupDelay: 99,
        collected: false,
      });
    }

    if (winner.kind === 'local' && this.net) {
      this.net.publishEvent({
        t: 'snow_pellet',
        roomId: this.room.id,
        from: this.localId,
        pelletId: palace.id,
        ts: Date.now(),
      });
    }
  }

  // ============================================================================
  // Frozen Lake Ice Stress & Plunge (Room 2 Signature Mechanic)
  // ============================================================================

  private checkIceStress(ball: BallEntity, dt: number): void {
    if (!this.tuning.hasIceLake || !ball.grounded) {
      ball.iceStress = Math.max(0, ball.iceStress - dt * 1.25);
      return;
    }
    const surf = this.layout.surfaceAt(ball.x, ball.z);
    const limit = ICE_LOAD_LIMIT[surf];
    if (!Number.isFinite(limit) || ball.mass < limit * 0.8) {
      ball.iceStress = Math.max(0, ball.iceStress - dt * 1.25);
      return;
    }

    if (ball.mass < limit) {
      // Warning zone: creaking sound
      ball.iceStress = Math.min(0.45, Math.max(ball.iceStress, (ball.mass / limit - 0.8) * 2.0));
      if (ball.kind === 'local' && ball.iceCreakCooldown <= 0) {
        ball.iceCreakCooldown = 0.55;
        this.audio.playIceCreak();
        this.shakeAmp = Math.max(this.shakeAmp, 0.12);
      }
      return;
    }

    // Overloaded! Stress climbs toward plunge
    const ratio = ball.mass / limit;
    const grace = 2.0 + 1.4 * Math.exp(-(ratio - 1) / 0.45);
    ball.iceStress = Math.min(1, ball.iceStress + dt / grace);

    if (ball.kind === 'local' && ball.iceCreakCooldown <= 0) {
      ball.iceCreakCooldown = 0.18 + (1 - ball.iceStress) * 0.3;
      this.audio.playIceCreak();
      this.shakeAmp = Math.max(this.shakeAmp, 0.14 + ball.iceStress * 0.28);
    }

    if (ball.iceStress >= 1) {
      this.plungeBallThroughIce(ball);
    }
  }

  private plungeBallThroughIce(ball: BallEntity): void {
    ball.alive = false;
    ball.deaths++;
    ball.respawnTimer = RESPAWN_DELAY_SEC;
    ball.visual.root.visible = false;
    const lost = Math.round(ball.mass - computeRespawnMass(ball.mass));
    ball.mass = computeRespawnMass(ball.mass);
    ball.radius = massToRadius(ball.mass);
    ball.iceStress = 0;

    // Ice splash chunks
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      this.pushDebris({
        x: ball.x + Math.cos(a) * ball.radius * 0.7,
        y: ball.y,
        z: ball.z + Math.sin(a) * ball.radius * 0.7,
        vx: Math.cos(a) * (4 + Math.random() * 6),
        vy: 5 + Math.random() * 7,
        vz: Math.sin(a) * (4 + Math.random() * 6),
        rx: Math.random() * 3,
        ry: Math.random() * 3,
        rz: Math.random() * 3,
        vrx: 5,
        vry: 4,
        scale: 0.45 + Math.random() * 0.55,
        color: new THREE.Color(0x9beaff),
        gain: 0,
        age: 0,
        ttl: 5,
        pickupDelay: 99,
        collected: false,
      });
    }

    if (ball.kind === 'local') {
      this.shakeAmp = 1.1;
      this.audio.playSmash('ice', 2);
      this.showShout(`冰面碎裂坠湖！ -${formatKg(lost)} kg`, '#80e5ff', 2.0);
    }
    this.pushFeed(`${ball.name} 太重压碎冰面坠入冰湖`);
  }

  // ============================================================================
  // Snow Cover Harvesting & Mass Unlock Progression
  // ============================================================================

  private checkSnowHarvest(ball: BallEntity, dt: number): void {
    if (!ball.grounded) return;
    const speed = Math.hypot(ball.vx, ball.vz);
    if (speed < 0.8) return;
    const surf = this.layout.surfaceAt(ball.x, ball.z);
    const gain = this.snowCover.harvest(ball.x, ball.z, ball.radius, dt, this.simTime, ball.mass, surf);
    if (gain > 0.001) {
      this.addMass(ball, gain, true);
    }
  }

  private addMass(ball: BallEntity, delta: number, quiet = false): void {
    if (!Number.isFinite(delta) || delta === 0) return;
    const prev = ball.mass;
    ball.mass = Math.max(START_MASS, ball.mass + delta);
    ball.radius = massToRadius(ball.mass);
    ball.bestMass = Math.max(ball.bestMass, ball.mass);

    // Keep ball resting cleanly above ground as it expands
    const minY = this.layout.heightAt(ball.x, ball.z) + ball.radius;
    if (ball.y < minY) ball.y = minY;

    if (delta > 0 && ball.kind === 'local' && !quiet) {
      for (const tier of this.tiers) {
        const threshold = tier.gate * 0.98;
        if (prev < threshold && ball.mass >= threshold) {
          this.audio.playUnlock();
          this.showBanner(`✨ 解锁新层级：可撞碎 ${tier.labelZh} (${formatKg(tier.gate)} kg)！`, 4.0);
          this.showShout(`UNLOCKED · ${tier.pluralEn}!`, '#49f2b0', 1.65);
          break;
        }
      }
    }
  }

  // ============================================================================
  // 3D PvP Snowball-vs-Snowball Clash & Burst
  // ============================================================================

  private stepPvpCollisions(): void {
    const active: BallEntity[] = [];
    for (const b of this.balls.values()) {
      if (b.alive) active.push(b);
    }

    for (let i = 0; i < active.length; i++) {
      for (let j = i + 1; j < active.length; j++) {
        const a = active[i];
        const b = active[j];
        if (a.kind === 'remote' && b.kind === 'remote') continue;

        const sumR = a.radius + b.radius;
        if (Math.abs(a.y - b.y) > sumR * 1.15) continue;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const dist = Math.hypot(dx, dz);
        if (dist >= sumR) continue;

        const nx = dist > 1e-4 ? dx / dist : 1;
        const nz = dist > 1e-4 ? dz / dist : 0;

        // Separate overlap proportionally by mass
        const overlap = sumR - dist;
        const totalM = a.mass + b.mass;
        if (a.kind !== 'remote') {
          a.x -= nx * overlap * (b.mass / totalM);
          a.z -= nz * overlap * (b.mass / totalM);
        }
        if (b.kind !== 'remote') {
          b.x += nx * overlap * (a.mass / totalM);
          b.z += nz * overlap * (a.mass / totalM);
        }

        const approachA = a.vx * nx + a.vz * nz;
        const approachB = -(b.vx * nx + b.vz * nz);
        const closing = approachA + approachB;
        const refSpeed = radiusToMaxSpeed(Math.max(a.radius, b.radius));
        const shareA = pvpApproachShare(approachA, approachB, refSpeed);

        // Elastic bounce + knockback + playful hop
        if (closing > 0) {
          const reducedM = (a.mass * b.mass) / totalM;
          const jImp = (1 + PVP_RESTITUTION) * reducedM * closing;
          const kbB = closing * PVP_KNOCKBACK * shareA * Math.sqrt(Math.min(2, a.mass / b.mass));
          const kbA = closing * PVP_KNOCKBACK * (1 - shareA) * Math.sqrt(Math.min(2, b.mass / a.mass));
          const hop = Math.min(PVP_HOP_MAX, closing * PVP_HOP);

          if (a.kind !== 'remote') {
            a.vx -= (jImp / a.mass + kbA) * nx;
            a.vz -= (jImp / a.mass + kbA) * nz;
            if (shareA < 0.5) a.vy = Math.max(a.vy, hop * (1 - shareA));
          }
          if (b.kind !== 'remote') {
            b.vx += (jImp / b.mass + kbB) * nx;
            b.vz += (jImp / b.mass + kbB) * nz;
            if (shareA > 0.5) b.vy = Math.max(b.vy, hop * shareA);
          }
        }

        const pairKey = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
        const prevLock = this.pvpLockout.get(pairKey) ?? -99;
        if (this.simTime - prevLock < PVP_LOCKOUT) continue;
        this.pvpLockout.set(pairKey, this.simTime);

        const closingPos = Math.max(0, closing);
        this.applyPvpSide(b, a, shareA, closingPos, refSpeed);
        this.applyPvpSide(a, b, 1 - shareA, closingPos, refSpeed);
      }
    }
  }

  private applyPvpSide(
    victim: BallEntity,
    attacker: BallEntity,
    attackerShare: number,
    closing: number,
    refSpeed: number
  ): void {
    if (!victim.alive || victim.safeTimer > 0 || victim.kind === 'remote') return;
    let dmg = computePvpDamage(victim.mass, attacker.mass, closing, refSpeed, attackerShare);
    if (this.activeOmen?.kind === 'aurora' && this.activeOmen.markId === victim.id) {
      dmg *= 1.6;
    }
    const crush = isInstantCrush(victim.mass, attacker.mass, closing) && attackerShare > 0.5;
    if (dmg < 1 && !crush) return;

    const isBurst = crush || dmg >= victim.mass * PVP_BURST_AT;
    if (isBurst) {
      const drop = Math.max(4, victim.mass - computeRespawnMass(victim.mass));
      victim.alive = false;
      victim.deaths++;
      victim.respawnTimer = RESPAWN_DELAY_SEC;
      victim.visual.root.visible = false;
      victim.mass = computeRespawnMass(victim.mass);
      victim.radius = massToRadius(victim.mass);

      if (attacker.kind !== 'remote' && attacker.alive) {
        attacker.kills++;
        this.addMass(attacker, drop * 0.72);
      }
      this.spawnBurstSnowChunks(victim, Math.min(10, Math.max(5, Math.round(victim.radius * 3))), drop * 0.25);

      if (attacker.kind === 'local') {
        this.audio.playClash(true);
        this.shakeAmp = Math.max(this.shakeAmp, 0.95);
        this.showShout(`BURST! 撞爆 ${victim.name} +${formatKg(drop * 0.72)} kg`, '#49f2b0', 1.5);
        if (this.net) {
          this.net.publishEvent({
            t: 'snow_eat',
            roomId: this.room.id,
            from: this.localId,
            fromName: this.playerName,
            victimId: victim.id,
            victimName: victim.name,
            victimCellId: 0,
            gainedMass: Math.round(drop * 0.72),
            ts: Date.now(),
          });
        }
      } else if (victim.kind === 'local') {
        this.audio.playClash(true);
        this.shakeAmp = Math.max(this.shakeAmp, 1.25);
        this.showShout(`被 ${attacker.name} 撞爆！`, '#ff7b8d', 1.8);
      }
      this.pushFeed(`${attacker.name} 撞爆了 ${victim.name}！`);
    } else {
      const before = victim.mass;
      this.addMass(victim, -dmg, true);
      const taken = Math.max(0, before - victim.mass);
      if (attacker.kind !== 'remote' && attacker.alive && taken > 0) {
        this.addMass(attacker, taken * 0.85);
      }
      if (attacker.kind === 'local' || victim.kind === 'local') {
        this.audio.playClash(false);
        this.shakeAmp = Math.max(this.shakeAmp, 0.48);
        if (attacker.kind === 'local' && taken >= 4) {
          this.showShout(`CLASH! +${formatKg(taken * 0.85)} kg`, '#ffd27a', 0.9);
        }
      }
    }
  }

  // ============================================================================
  // Debris Physics & Pickups + Mobile Props + Omen World Events
  // ============================================================================

  private spawnPropDebris(prop: WorldProp, hitter: BallEntity): void {
    const count = Math.min(prop.spec.chunks, 8);
    if (count <= 0) return;
    const baseColor = new THREE.Color(propColorForDebris(prop.type));
    const speed = Math.hypot(hitter.vx, hitter.vz);
    const dirX = speed > 0.2 ? hitter.vx / speed : 1;
    const dirZ = speed > 0.2 ? hitter.vz / speed : 0;

    for (let i = 0; i < count; i++) {
      const spread = (Math.random() - 0.5) * 2.2;
      const cos = Math.cos(spread);
      const sin = Math.sin(spread);
      const vx = (dirX * cos - dirZ * sin) * (4 + Math.random() * 8 + speed * 0.35);
      const vz = (dirX * sin + dirZ * cos) * (4 + Math.random() * 8 + speed * 0.35);
      this.pushDebris({
        x: prop.x + (Math.random() - 0.5) * prop.radius,
        y: prop.y + Math.min(prop.height * 0.6, 0.8 + Math.random() * 2.5),
        z: prop.z + (Math.random() - 0.5) * prop.radius,
        vx,
        vy: 4.5 + Math.random() * 6.5,
        vz,
        rx: Math.random() * 6,
        ry: Math.random() * 6,
        rz: Math.random() * 6,
        vrx: (Math.random() - 0.5) * 10,
        vry: (Math.random() - 0.5) * 10,
        scale: clamp(0.35 + Math.cbrt(prop.spec.gate) * 0.08, 0.35, 1.8),
        color: baseColor.clone().offsetHSL((Math.random() - 0.5) * 0.04, 0, (Math.random() - 0.5) * 0.1),
        gain: prop.spec.chunkGain * this.tuning.gainMultiplier,
        age: 0,
        ttl: 14,
        pickupDelay: 0.45,
        collected: false,
      });
    }
  }

  private spawnBurstSnowChunks(victim: BallEntity, count: number, totalGain: number): void {
    const each = count > 0 ? totalGain / count : 0;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + Math.random() * 0.4;
      const spd = 5 + Math.random() * 9;
      this.pushDebris({
        x: victim.x,
        y: victim.y,
        z: victim.z,
        vx: Math.cos(a) * spd,
        vy: 5 + Math.random() * 7,
        vz: Math.sin(a) * spd,
        rx: 0,
        ry: 0,
        rz: 0,
        vrx: 6,
        vry: 5,
        scale: clamp(victim.radius * 0.38, 0.4, 1.6),
        color: new THREE.Color(0xeef7ff),
        gain: each,
        age: 0,
        ttl: 16,
        pickupDelay: 0.4,
        collected: false,
      });
    }
  }

  private pushDebris(chunk: DebrisChunk): void {
    if (this.debris.length >= MAX_DEBRIS) {
      this.debris.shift();
    }
    this.debris.push(chunk);
  }

  private stepDebris(dt: number): void {
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i];
      d.age += dt;
      if (d.age >= d.ttl) {
        this.debris.splice(i, 1);
        continue;
      }
      d.vy -= GRAVITY * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.z += d.vz * dt;
      d.rx += d.vrx * dt;
      d.ry += d.vry * dt;

      const gy = this.layout.heightAt(d.x, d.z) + d.scale * 0.32;
      if (d.y < gy) {
        d.y = gy;
        d.vy = Math.abs(d.vy) > 2.2 ? -d.vy * 0.32 : 0;
        d.vx *= 0.82;
        d.vz *= 0.82;
        d.vrx *= 0.85;
        d.vry *= 0.85;
      }
    }
  }

  private stepDebrisPickups(): void {
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i];
      if (d.collected || d.gain <= 0 || d.age < d.pickupDelay) continue;
      for (const b of this.balls.values()) {
        if (!b.alive || b.kind === 'remote') continue;
        const reach = b.radius + d.scale * 0.55 + 0.35;
        const dx = b.x - d.x;
        const dz = b.z - d.z;
        if (dx * dx + dz * dz <= reach * reach) {
          d.collected = true;
          d.ttl = Math.min(d.ttl, d.age + 0.08);
          this.addMass(b, d.gain, true);
          if (b.kind === 'local') {
            this.audio.playPickup();
          }
          break;
        }
      }
    }
  }

  private updateDebrisVisuals(): void {
    const count = Math.min(this.debris.length, MAX_DEBRIS);
    for (let i = 0; i < count; i++) {
      const d = this.debris[i];
      const fade = d.ttl - d.age < 1.0 ? Math.max(0.01, d.ttl - d.age) : 1;
      const s = d.scale * fade;
      this.tmpVecA.set(d.x, d.y, d.z);
      this.tmpEuler.set(d.rx, d.ry, d.rz);
      this.tmpQuat.setFromEuler(this.tmpEuler);
      this.tmpScale.set(s, s * 0.8, s * 0.9);
      this.tmpMat.compose(this.tmpVecA, this.tmpQuat, this.tmpScale);
      this.debrisMesh.setMatrixAt(i, this.tmpMat);
      this.debrisMesh.setColorAt(i, d.color);
    }
    this.debrisMesh.count = count;
    this.debrisMesh.instanceMatrix.needsUpdate = true;
    if (this.debrisMesh.instanceColor) {
      this.debrisMesh.instanceColor.needsUpdate = true;
    }
  }

  private stepMobileProps(dt: number): void {
    for (const prop of this.layout.objects) {
      if (!prop.mobile || !prop.alive) continue;
      prop.orbitAngle += prop.orbitSpeed * dt;
      prop.x = prop.homeX + Math.cos(prop.orbitAngle) * prop.orbitR;
      prop.z = prop.homeZ + Math.sin(prop.orbitAngle) * prop.orbitR;
      prop.y = this.layout.heightAt(prop.x, prop.z);
      const mesh = this.propMeshes.get(prop.id);
      if (mesh) {
        const bob = prop.type === 'sprite' ? Math.sin(this.simTime * 3.5 + prop.bobPhase) * 0.45 : Math.abs(Math.sin(this.simTime * 7 + prop.bobPhase)) * 0.22;
        mesh.position.set(prop.x, prop.y + bob, prop.z);
        mesh.rotation.y = -prop.orbitAngle + (prop.orbitSpeed > 0 ? 0 : Math.PI);
      }
    }
  }

  private stepPropRegrow(dt: number): void {
    for (const prop of this.layout.objects) {
      if (prop.alive) {
        if (prop.reviveT < 1) {
          prop.reviveT = Math.min(1, prop.reviveT + dt * 2.5);
          const mesh = this.propMeshes.get(prop.id);
          if (mesh) {
            const ease = 1 - Math.pow(1 - prop.reviveT, 3);
            mesh.scale.setScalar(prop.scale * Math.max(0.05, ease));
          }
        }
        continue;
      }
      if (!Number.isFinite(prop.respawnAt) || this.simTime < prop.respawnAt) continue;

      // Don't pop back directly inside a snowball
      let blocked = false;
      for (const b of this.balls.values()) {
        if (b.alive && Math.hypot(b.x - prop.x, b.z - prop.z) < b.radius + prop.radius + 3.5) {
          blocked = true;
          break;
        }
      }
      if (blocked) {
        prop.respawnAt = this.simTime + 2.5;
        continue;
      }

      prop.alive = true;
      prop.respawnAt = NaN;
      prop.reviveT = 0.05;
      const mesh = this.propMeshes.get(prop.id);
      if (mesh) {
        mesh.visible = true;
        mesh.scale.setScalar(prop.scale * 0.05);
      }
    }
  }

  // ============================================================================
  // Omen World Events (Falling Stars, Avalanche, Aurora Bounty)
  // ============================================================================

  private stepOmens(dt: number): void {
    // Animate falling stars
    for (const st of this.stars) {
      if (st.claimed) continue;
      st.phase += dt * 3.5;
      if (!st.landed) {
        st.y -= 28 * dt;
        if (st.y <= st.groundY + 1.1) {
          st.y = st.groundY + 1.1;
          st.landed = true;
        }
      }
      st.mesh.position.set(st.x, st.y + (st.landed ? Math.sin(st.phase) * 0.35 : 0), st.z);
      st.mesh.rotation.y += dt * 2.2;
    }

    if (this.activeOmen) {
      this.activeOmen.remaining -= dt;
      if (this.activeOmen.kind === 'aurora') {
        this.activeOmen.markId = this.leaderId;
      }
      if (this.activeOmen.remaining <= 0) {
        if (this.activeOmen.kind === 'stars') {
          this.clearFallingStars();
        }
        this.activeOmen = null;
        this.nextOmenAt = this.simTime + Math.round(28 / this.tuning.omenFrequencyScale);
      }
      return;
    }

    if (this.simTime >= this.nextOmenAt && this.timeRemainingSec > 25) {
      const cycle: OmenKind[] = ['stars', 'avalanche', 'aurora'];
      const kind = cycle[this.omenIndex % cycle.length];
      this.omenIndex++;

      if (kind === 'stars') {
        this.activeOmen = { kind, remaining: 32, duration: 32, markId: '' };
        this.spawnFallingStars(10);
        this.showBanner('🌠 流星坠落！抢先滚过发光流星收割巨额质量！', 4.5);
        this.pushFeed('世界事件：流星雨降临雪夜！');
      } else if (kind === 'avalanche') {
        this.activeOmen = { kind, remaining: 18, duration: 18, markId: '' };
        this.shakeAmp = Math.max(this.shakeAmp, 0.9);
        this.showBanner('❄ 雪崩时刻 (18s)！无视重量门槛，推平一切建筑！', 4.5);
        this.pushFeed('世界事件：雪崩爆发，万物皆可碾碎！');
      } else {
        this.activeOmen = { kind, remaining: 28, duration: 28, markId: this.leaderId };
        const leaderName = this.balls.get(this.leaderId)?.name ?? '领跑者';
        this.showBanner(`✨ 极光赏金！极光锁定 ${leaderName}，撞击可掠夺双倍质量！`, 4.5);
        this.pushFeed(`世界事件：极光锁定领跑者 ${leaderName}！`);
      }
    }
  }

  private spawnFallingStars(count: number): void {
    this.clearFallingStars();
    const starGeo = new THREE.OctahedronGeometry(1.15, 0);
    const beamGeo = new THREE.CylinderGeometry(0.18, 0.85, 22, 8, 1, true);
    const starMat = new THREE.MeshBasicMaterial({ color: 0xffe67a });
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xffd24c,
      transparent: true,
      opacity: 0.34,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.starGeos.push(starGeo, beamGeo);
    this.starMaterials.push(starMat, beamMat);

    for (let i = 0; i < count; i++) {
      const dist = 48 + Math.random() * (this.tuning.worldRadius - 68);
      const a = (i / count) * Math.PI * 2 + Math.random() * 0.5;
      const sx = Math.sin(a) * dist;
      const sz = -Math.cos(a) * dist;
      const gy = this.layout.heightAt(sx, sz);

      const g = new THREE.Group();
      const core = new THREE.Mesh(starGeo, starMat);
      const beam = new THREE.Mesh(beamGeo, beamMat);
      beam.position.y = 11;
      g.add(core, beam);
      g.position.set(sx, gy + 36 + i * 4, sz);
      this.scene.add(g);

      this.stars.push({
        id: i,
        x: sx,
        y: gy + 36 + i * 4,
        z: sz,
        groundY: gy,
        landed: false,
        claimed: false,
        mesh: g,
        phase: Math.random() * 6.28,
      });
    }
  }

  private checkStarPickups(ball: BallEntity): void {
    for (const st of this.stars) {
      if (st.claimed || !st.landed) continue;
      const dist = Math.hypot(ball.x - st.x, ball.z - st.z);
      if (dist < ball.radius + 1.5) {
        st.claimed = true;
        st.mesh.visible = false;
        const bonus = Math.max(28, Math.round(ball.mass * 0.12));
        this.addMass(ball, bonus);
        ball.candle = 1;
        ball.candleDry = false;
        if (ball.kind === 'local') {
          this.audio.playUnlock();
          this.showShout(`★ STAR CATCH! +${formatKg(bonus)} kg`, '#ffe67a', 1.35);
          this.pushFeed(`${ball.name} 捕获了一颗坠落流星 (+${formatKg(bonus)}kg)`);
        }
      }
    }
  }

  private clearFallingStars(): void {
    for (const st of this.stars) {
      this.scene.remove(st.mesh);
    }
    this.stars.length = 0;
    for (const g of this.starGeos) g.dispose();
    for (const m of this.starMaterials) m.dispose();
    this.starGeos.length = 0;
    this.starMaterials.length = 0;
  }

  // ============================================================================
  // Visual Sync, Snowfall & Dynamic Chase Camera
  // ============================================================================

  private syncBallVisual(ball: BallEntity, dt: number): void {
    const v = ball.visual;
    v.root.visible = ball.alive;
    if (!ball.alive) return;

    v.root.position.set(ball.x, ball.y, ball.z);
    v.root.scale.setScalar(ball.radius);
    v.spinGroup.quaternion.copy(ball.quat);
    v.updateHatAnimation(this.simTime, ball.vx, ball.vz);

    // Flare ring pulse
    const flareMat = v.flareRing.material as THREE.MeshBasicMaterial;
    const targetOp = ball.flaring ? 0.72 + 0.18 * Math.sin(this.simTime * 18) : 0;
    flareMat.opacity += (targetOp - flareMat.opacity) * Math.min(1, dt * 12 + 0.2);
    v.flareRing.rotation.z += dt * 3.5;

    // Safe shield pulse
    const shieldMat = v.shieldRing.material as THREE.MeshBasicMaterial;
    shieldMat.opacity = ball.safeTimer > 0 ? 0.25 + 0.15 * Math.sin(this.simTime * 14) : 0;

    // Crown & Aurora Bounty beam
    v.crownGroup.visible = ball.id === this.leaderId && ball.mass > START_MASS + 5;
    if (v.crownGroup.visible) {
      v.crownGroup.rotation.y += dt * 1.8;
    }
    v.bountyBeam.visible =
      this.activeOmen?.kind === 'aurora' && this.activeOmen.markId === ball.id;

    // Update rival floating nametag when within sight
    if (v.nameSprite) {
      const distCam = this.camera.position.distanceTo(v.root.position);
      v.nameSprite.visible = distCam < 95 + ball.radius * 8;
      if (v.nameSprite.visible) {
        v.updateTag(ball.name, `${formatKg(ball.mass)} kg`, ball.color, ball.kind === 'remote');
      }
    }
  }

  private updateSnowfall(dt: number): void {
    const posAttr = this.snowfallGeo.attributes.position as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;
    const cx = this.camera.position.x;
    const cy = this.camera.position.y;
    const cz = this.camera.position.z;

    for (let i = 0; i < SNOWFALL_COUNT; i++) {
      let x = arr[i * 3];
      let y = arr[i * 3 + 1];
      let z = arr[i * 3 + 2];

      y -= (4.2 + (i % 5) * 0.7) * dt;
      x += Math.sin(this.simTime * 0.7 + i) * 1.1 * dt;
      z += Math.cos(this.simTime * 0.6 + i * 0.7) * 0.9 * dt;

      if (y < cy - 28 || y > cy + 44) y = cy + 36 + Math.random() * 8;
      if (x < cx - 70) x += 140;
      else if (x > cx + 70) x -= 140;
      if (z < cz - 70) z += 140;
      else if (z > cz + 70) z -= 140;

      arr[i * 3] = x;
      arr[i * 3 + 1] = y;
      arr[i * 3 + 2] = z;
    }
    posAttr.needsUpdate = true;
  }

  private updateCamera(dt: number): void {
    if (this.finaleActive) {
      // Sweeping dramatic orbit around collapsing Ice Palace!
      const goal = this.layout.objects[this.layout.goalPropId];
      const angle = this.finaleTimer * 0.45 + 0.6;
      const dist = 56 + this.finaleTimer * 6;
      const height = 22 + this.finaleTimer * 4;
      this.tmpVecA.set(goal.x + Math.sin(angle) * dist, goal.y + height, goal.z + Math.cos(angle) * dist);
      this.camPos.lerp(this.tmpVecA, 1 - Math.exp(-dt * 2.4));
      this.tmpVecB.set(goal.x, goal.y + 10, goal.z);
      this.camLook.lerp(this.tmpVecB, 1 - Math.exp(-dt * 3));
      this.camera.position.copy(this.camPos);
      this.applyCameraShake(dt);
      this.camera.lookAt(this.camLook);
      return;
    }

    const target = this.localBall;
    if (!target) return;

    const r = target.radius;
    // Exact Genex chase distance formula: scales smoothly from 12 kg tiny ball to 12,000 kg mountain roller!
    const dist = (3.8 + r * 4.35) * this.camZoom;
    const cosP = Math.cos(this.camPitch);
    const sinP = Math.sin(this.camPitch);

    const desiredX = target.x + Math.sin(this.camYaw) * cosP * dist;
    const desiredZ = target.z + Math.cos(this.camYaw) * cosP * dist;
    const desiredY = Math.max(
      this.layout.heightAt(desiredX, desiredZ) + 1.2 + r * 0.25,
      target.y + sinP * dist + r * 0.65
    );

    const smooth = 1 - Math.exp(-dt * 11);
    this.camPos.lerp(this.tmpVecA.set(desiredX, desiredY, desiredZ), smooth);
    this.camLook.lerp(
      this.tmpVecB.set(
        target.x + target.vx * 0.06,
        target.y + r * 0.65 + 0.6,
        target.z + target.vz * 0.06
      ),
      1 - Math.exp(-dt * 14)
    );

    this.camera.position.copy(this.camPos);
    this.applyCameraShake(dt);
    this.camera.lookAt(this.camLook);

    // Dynamic FOV Kick when rolling fast / flaring
    const spd = Math.hypot(target.vx, target.vz);
    const maxS = radiusToMaxSpeed(r);
    const norm = clamp((spd / Math.max(1, maxS) - 0.35) / 0.85, 0, 1);
    const targetFov = 58 + 13 * norm * norm * (3 - 2 * norm) + (target.flaring && spd > 2 ? 4.5 : 0);
    if (Math.abs(targetFov - this.camFov) > 0.05) {
      this.camFov += (targetFov - this.camFov) * (1 - Math.exp(-dt * 4.5));
      this.camera.fov = this.camFov;
      this.camera.updateProjectionMatrix();
    }
  }

  private applyCameraShake(dt: number): void {
    if (this.shakeAmp < 0.01) return;
    this.shakePhase += dt;
    this.camera.position.x += Math.sin(this.shakePhase * 57) * this.shakeAmp * 0.36;
    this.camera.position.y += Math.sin(this.shakePhase * 71 + 1.3) * this.shakeAmp * 0.3;
    this.camera.position.z += Math.sin(this.shakePhase * 63 + 2.1) * this.shakeAmp * 0.36;
    this.shakeAmp *= Math.exp(-dt * 5.2);
  }

  // ============================================================================
  // Leaderboard, Tier Helpers & Match End
  // ============================================================================

  private getNextTier(mass: number): TierUnlockSpec | null {
    for (const tier of this.tiers) {
      if (tier.gate * 0.98 > mass) return tier;
    }
    return null;
  }

  private getPrevTierGate(mass: number): number {
    let prev = START_MASS;
    for (const tier of this.tiers) {
      if (tier.gate * 0.98 <= mass) prev = tier.gate;
      else break;
    }
    return prev;
  }

  private recomputeLeaderboard(): void {
    const entries: ArcadeLeaderboardEntry[] = [];
    for (const b of this.balls.values()) {
      entries.push({
        id: b.id,
        name: b.name,
        score: Math.round(b.mass),
        isLocal: b.kind === 'local',
        isHuman: b.kind !== 'bot',
        color: b.color,
      });
    }
    entries.sort((a, b) => b.score - a.score);
    this.cachedLeaderboard = entries.slice(0, 8);
    this.cachedTotalCompetitors = Math.max(1, entries.length);
    this.leaderId = entries[0]?.id ?? '';

    const localIdx = entries.findIndex((e) => e.id === this.localId);
    this.cachedRank = localIdx >= 0 ? localIdx + 1 : entries.length;
    if (this.localBall) {
      this.localBall.rank = this.cachedRank;
    }
  }

  private getTopRivalMass(): number {
    let best = 0;
    for (const b of this.balls.values()) {
      if (b.id !== this.localId && b.mass > best) best = b.mass;
    }
    return Math.round(best);
  }

  private getOnlineHumansCount(): number {
    const netCount = this.net ? this.net.getRoomHumanCount(this.room.id) : 0;
    const remoteAlive = this.remoteTrackers.size;
    return Math.max(1, netCount, remoteAlive + 1);
  }

  private pushFeed(msg: string): void {
    this.killFeed.unshift(msg);
    if (this.killFeed.length > 5) this.killFeed.length = 5;
  }

  private finishMatch(fromPalaceFinale: boolean): void {
    if (this.matchOver) return;
    this.matchOver = true;
    this.recomputeLeaderboard();

    const localToppled = fromPalaceFinale && this.finaleWinnerId === this.localId;
    const won = localToppled || (!fromPalaceFinale && this.cachedRank === 1);
    const finalMass = Math.round(this.localBall.mass);
    const coinsBase = won ? this.room.rewardCoins : Math.round(this.room.rewardCoins * 0.45);
    const bonusCoins = localToppled ? 120 : Math.min(80, Math.round(finalMass / 150));

    this.matchResult = {
      gameId: 'snowball',
      roomId: this.room.id,
      won,
      playerScore: finalMass,
      enemyScore: this.getTopRivalMass(),
      kills: this.localBall.kills,
      deaths: this.localBall.deaths,
      coinsEarned: coinsBase + bonusCoins,
      summaryZh: localToppled
        ? `史诗胜利！你滚出了 ${formatKg(finalMass)} kg 巨型雪球并成功推倒了 ${this.tuning.goalNameZh}！`
        : won
          ? `雪夜称王！时间结束时你以 ${formatKg(finalMass)} kg 登顶榜首！`
          : fromPalaceFinale
            ? `${this.balls.get(this.finaleWinnerId ?? '')?.name ?? '对手'} 率先推倒了 ${this.tuning.goalNameZh}！你的最终重量 ${formatKg(finalMass)} kg（排名 #${this.cachedRank}）。`
            : `雪夜结束！你的最终重量 ${formatKg(finalMass)} kg，排名 #${this.cachedRank}。`,
      summaryEn: localToppled
        ? `Epic Victory! You rolled to ${formatKg(finalMass)} kg and toppled ${this.tuning.goalNameEn}!`
        : won
          ? `Night Champion! You finished #1 at ${formatKg(finalMass)} kg!`
          : `Night ended at Rank #${this.cachedRank} with ${formatKg(finalMass)} kg.`,
    };

    this.emitHudSnapshot(true);
    this.callbacks.onMatchEnd?.(this.matchResult);
  }

  private emitHudSnapshot(force: boolean): void {
    if (!force && this.destroyed) return;
    this.callbacks.onHudUpdate?.(this.getHudSnapshot());
  }

  // ============================================================================
  // Multiplayer Sync (Reuses Existing ArcadeNetBridge / Live Server Protocol)
  // ============================================================================

  private attachNetBridge(): void {
    if (!this.net) return;
    this.unsubNetEvents = this.net.onEvent((ev) => this.handleNetEvent(ev));
    this.unsubNetPeers = this.net.onPeersChange((peers) => this.syncRemotePeers(peers));
    this.syncRemotePeers(this.net.getRoomPeers(this.room.id));
  }

  private publishLocalNetState(): void {
    if (!this.net || !this.localBall) return;
    this.net.publishState({
      roomId: this.room.id,
      gameId: 'snowball',
      snow: {
        alive: this.localBall.alive,
        color: encodeCosmeticsIntoColor(this.localColor, this.localCosmetics),
        kills: this.localBall.kills,
        totalMass: Math.round(this.localBall.mass),
        cells: this.localBall.alive
          ? [
              {
                id: 0,
                x: Math.round(this.localBall.x * 100) / 100,
                y: Math.round(this.localBall.z * 100) / 100,
                vx: Math.round(this.localBall.vx * 100) / 100,
                vy: Math.round(this.localBall.vz * 100) / 100,
                mass: Math.round(this.localBall.mass * 10) / 10,
              },
            ]
          : [],
      },
    });
  }

  private syncRemotePeers(peers: ArcadePeerStatePacket[]): void {
    const nowLocal = performance.now();
    const seen = new Set<string>();

    for (const pkt of peers) {
      if (pkt.roomId !== this.room.id || pkt.gameId !== 'snowball') continue;
      if (pkt.id === this.localId || !pkt.snow) continue;
      seen.add(pkt.id);

      const cell = pkt.snow.cells[0];
      const rx = cell ? clamp(cell.x, -this.tuning.worldRadius, this.tuning.worldRadius) : 0;
      const rz = cell ? clamp(cell.y, -this.tuning.worldRadius, this.tuning.worldRadius) : 0;
      const rvx = cell ? cell.vx : 0;
      const rvz = cell ? cell.vy : 0;
      const mass = Math.max(START_MASS, cell ? cell.mass : pkt.snow.totalMass || START_MASS);

      let tracker = this.remoteTrackers.get(pkt.id);
      const sampleKey = pkt.cts && pkt.cts > 0 ? pkt.cts : pkt.ts;

      if (!tracker) {
        const decoded = decodeCosmeticsFromColor(pkt.snow.color, hashString32(pkt.id) % 12);
        const ball = this.createBall(pkt.id, pkt.name || 'Player', 'remote', decoded.accentHex, decoded.loadout);
        ball.x = rx;
        ball.z = rz;
        ball.mass = mass;
        ball.radius = massToRadius(mass);
        ball.y = this.layout.heightAt(rx, rz) + ball.radius;
        ball.alive = pkt.snow.alive;
        ball.kills = pkt.snow.kills;

        const clock = new PeerClockEstimator(33, 40, 140);
        const sampleMs = clock.ingestMonotonic(pkt.cts, nowLocal);
        const buf = new SnapshotBuffer<RemoteSnap>(16);
        buf.push({ x: rx, y: rz, vx: rvx, vy: rvz, mass, sampleMs, arrivalMs: nowLocal });
        tracker = { ball, clock, buf, lastSeenMs: nowLocal, lastSampleKey: sampleKey };
        this.remoteTrackers.set(pkt.id, tracker);
      } else {
        const decoded = decodeCosmeticsFromColor(pkt.snow.color, hashString32(pkt.id) % 12);
        tracker.ball.color = decoded.accentHex;
        tracker.ball.visual.applyCosmetics(decoded.loadout, decoded.accentHex);
        tracker.ball.name = (pkt.name || tracker.ball.name).slice(0, 14);
        tracker.ball.alive = pkt.snow.alive;
        tracker.ball.kills = pkt.snow.kills;
        tracker.lastSeenMs = nowLocal;
        if (sampleKey !== tracker.lastSampleKey) {
          tracker.lastSampleKey = sampleKey;
          const sampleMs = tracker.clock.ingestMonotonic(pkt.cts, nowLocal);
          tracker.buf.push({ x: rx, y: rz, vx: rvx, vy: rvz, mass, sampleMs, arrivalMs: nowLocal });
        }
      }
    }

    for (const [id, tracker] of this.remoteTrackers) {
      if (!seen.has(id) && nowLocal - tracker.lastSeenMs > 12_000) {
        this.scene.remove(tracker.ball.visual.root);
        tracker.ball.visual.dispose();
        this.balls.delete(id);
        this.remoteTrackers.delete(id);
      }
    }
  }

  private updateRemoteVisuals(nowMs: number, dt: number): void {
    for (const tracker of this.remoteTrackers.values()) {
      const b = tracker.ball;
      if (!b.alive) {
        b.visual.root.visible = false;
        continue;
      }
      const targetTime = nowMs - tracker.clock.delayMs;
      let nx = b.x;
      let nz = b.z;
      if (tracker.buf.query(targetTime, this.snapQueryScratch)) {
        const q = this.snapQueryScratch;
        if (q.mode === 'interp' && q.prev && q.next) {
          const ex = evalClampedHermite(
            q.prev.x,
            q.prev.vx,
            q.next.x,
            q.next.vx,
            q.dtSec,
            q.u,
            this.hermiteScratchX
          );
          const ez = evalClampedHermite(
            q.prev.y,
            q.prev.vy,
            q.next.y,
            q.next.vy,
            q.dtSec,
            q.u,
            this.hermiteScratchZ
          );
          nx = ex.pos;
          nz = ez.pos;
          b.vx = ex.vel;
          b.vz = ez.vel;
          b.mass = q.prev.mass + (q.next.mass - q.prev.mass) * q.u;
        } else if (q.next) {
          const ex = evalDampedExtrap(q.next.x, q.next.vx, q.extrapSec, 0.25, 4, this.hermiteScratchX);
          const ez = evalDampedExtrap(q.next.y, q.next.vy, q.extrapSec, 0.25, 4, this.hermiteScratchZ);
          nx = ex.pos;
          nz = ez.pos;
          b.vx = ex.vel;
          b.vz = ez.vel;
          b.mass = q.next.mass;
        }
      }
      const dx = nx - b.x;
      const dz = nz - b.z;
      b.x = nx;
      b.z = nz;
      b.radius = massToRadius(b.mass);
      b.y = this.layout.heightAt(b.x, b.z) + b.radius;

      const stepDist = Math.hypot(dx, dz);
      if (stepDist > 0.002) {
        this.tmpVecA.set(dx, 0, dz).normalize();
        this.tmpAxis.crossVectors(this.upVec, this.tmpVecA).normalize();
        this.tmpQuat.setFromAxisAngle(this.tmpAxis, stepDist / Math.max(0.35, b.radius));
        b.quat.premultiply(this.tmpQuat).normalize();
      }
      this.syncBallVisual(b, dt);
    }
  }

  private handleNetEvent(ev: ArcadeNetEvent): void {
    if (ev.roomId !== this.room.id) return;
    if (ev.t === 'snow_pellet' && ev.from !== this.localId) {
      const prop = this.layout.objects[ev.pelletId];
      const remote = this.balls.get(ev.from);
      if (prop && prop.alive && remote) {
        this.smashProp(remote, prop, true);
      }
    } else if (ev.t === 'snow_eat' && ev.victimId === this.localId && this.localBall.alive) {
      if (this.localBall.safeTimer <= 0) {
        this.localBall.alive = false;
        this.localBall.deaths++;
        this.localBall.respawnTimer = RESPAWN_DELAY_SEC;
        this.localBall.visual.root.visible = false;
        this.localBall.mass = computeRespawnMass(this.localBall.mass);
        this.localBall.radius = massToRadius(this.localBall.mass);
        this.audio.playClash(true);
        this.shakeAmp = 1.2;
        this.showShout(`被 ${ev.fromName} 撞爆！`, '#ff7b8d', 1.8);
      }
    }
  }

  // ============================================================================
  // DOM Input Listeners
  // ============================================================================

  private attachListeners(): void {
    if (this.listenersAttached) return;
    this.listenersAttached = true;
    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    window.addEventListener('blur', this.onBlurBound);
    this.canvas.addEventListener('pointerdown', this.onPointerDownBound);
    window.addEventListener('pointermove', this.onPointerMoveBound);
    window.addEventListener('pointerup', this.onPointerUpBound);
    this.canvas.addEventListener('wheel', this.onWheelBound, { passive: false });
    this.canvas.addEventListener('contextmenu', this.onContextMenuBound);
  }

  private detachListeners(): void {
    if (!this.listenersAttached) return;
    this.listenersAttached = false;
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    window.removeEventListener('blur', this.onBlurBound);
    this.canvas.removeEventListener('pointerdown', this.onPointerDownBound);
    window.removeEventListener('pointermove', this.onPointerMoveBound);
    window.removeEventListener('pointerup', this.onPointerUpBound);
    this.canvas.removeEventListener('wheel', this.onWheelBound);
    this.canvas.removeEventListener('contextmenu', this.onContextMenuBound);
  }

  private handleKeyDown(e: KeyboardEvent): void {
    this.audio.unlock();
    if (
      e.code === 'Space' ||
      e.code === 'ArrowUp' ||
      e.code === 'ArrowDown' ||
      e.code === 'ArrowLeft' ||
      e.code === 'ArrowRight'
    ) {
      e.preventDefault();
    }
    this.keys.add(e.code);
    if (e.code === 'KeyC') {
      this.triggerSecondaryAction();
    } else if (e.code === 'KeyB') {
      this.toggleWardrobe();
    }
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.keys.delete(e.code);
  }

  private handlePointerDown(e: PointerEvent): void {
    this.audio.unlock();
    if (e.button === 0) {
      this.leftMouseHeld = true;
      this.pointerDragActive = true;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
    } else if (e.button === 2) {
      this.pointerDragActive = true;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
    }
  }

  private handlePointerMove(e: PointerEvent): void {
    if (!this.pointerDragActive) return;
    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.camYaw -= dx * 0.0045;
    this.camPitch = clamp(this.camPitch + dy * 0.0032, 0.06, 1.08);
  }

  private handlePointerUp(e: PointerEvent): void {
    if (e.button === 0) this.leftMouseHeld = false;
    this.pointerDragActive = false;
  }

  private handleWheel(e: WheelEvent): void {
    e.preventDefault();
    this.camZoom = clamp(this.camZoom * Math.exp(e.deltaY * 0.001), 0.62, 2.0);
  }
}
