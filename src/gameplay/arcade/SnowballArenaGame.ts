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

// ============================================================================
// Constants & Tuning
// ============================================================================

const WORLD_SIZE = 2600;
const WORLD_HALF = WORLD_SIZE * 0.5;
const MATCH_DURATION_SEC = 120;
const TARGET_MASS = 1600;

const START_MASS = 32;
const SPLIT_MIN_MASS = 36;
const EJECT_MIN_MASS = 32;
const EJECT_COST_MASS = 12;
const EJECT_GIVE_MASS = 10;
const MAX_LOCAL_CELLS = 8;
const MAX_BOT_CELLS = 4;

const EAT_MASS_RATIO = 1.18;
const RESPAWN_DELAY_SEC = 2.4;
const EJECT_COOLDOWN_SEC = 0.13;
const NET_STATE_INTERVAL_SEC = 1 / 18; // ~18 Hz
const HUD_EMIT_INTERVAL_SEC = 0.1;

const PELLET_COUNT = 260;
const PELLET_RESPAWN_SEC = 6.5;

const SPIKE_BASE_MASS = 95;
const SPIKE_FEED_THRESHOLD = 5;
const SPIKE_RESPAWN_SEC = 10.5;

const GOLDEN_CORE_MASS = 45;
const MAX_PARTICLES = 220;

const PLAYER_PALETTE = [
  '#2ee6d6', // Frost Cyan
  '#45b6ff', // Glacier Blue
  '#ff6b8b', // Coral Frost
  '#ffb84d', // Solar Amber
  '#a78bfa', // Aurora Violet
  '#35e07b', // Signal Mint
  '#f472b6', // Rose Quartz
  '#38bdf8', // Sky Ice
  '#fb923c', // Tangerine
  '#4ade80', // Emerald
  '#e879f9', // Orchid
  '#facc15', // Polar Gold
];

const BOT_NAMES = [
  'FrostByte',
  'Polaris',
  'Glacier',
  'Mochi',
  'Skadi',
  'Icicle',
  'YetiKing',
  'Blizzard',
  'Avalanche',
  'SnowFox',
  'Nordic',
  'Cryo',
  'Boreal',
  'Tundra',
  'Permafrost',
  'Vortex',
];

const PELLET_COLORS = [
  '#38f2e6',
  '#60c5ff',
  '#7ef7d4',
  '#a5b4fc',
  '#f9a8d4',
  '#fcd34d',
  '#6ee7b7',
  '#93c5fd',
];

// ============================================================================
// Internal Types
// ============================================================================

interface SnowCell {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  boostVx: number;
  boostVy: number;
  mass: number;
  radius: number;
  mergeTimer: number;
  scaleX: number;
  scaleY: number;
  rollPhase: number;
}

interface BotPlayer {
  id: string;
  name: string;
  color: string;
  cells: SnowCell[];
  alive: boolean;
  respawnTimer: number;
  kills: number;
  aiDirX: number;
  aiDirY: number;
  aiDecisionTimer: number;
  aiSplitCooldown: number;
  aiWanderX: number;
  aiWanderY: number;
  nextCellId: number;
}

interface SnowCellSnap {
  x: number;
  y: number;
  vx: number;
  vy: number;
  mass: number;
  sampleMs: number;
  arrivalMs: number;
}

interface RemoteCellVisual {
  id: number;
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  vx: number;
  vy: number;
  mass: number;
  targetMass: number;
  radius: number;
  rollPhase: number;
  buf: SnapshotBuffer<SnowCellSnap>;
  errX: number;
  errY: number;
  wasExtrap: boolean;
}

interface RemotePeerVisual {
  id: string;
  name: string;
  color: string;
  alive: boolean;
  kills: number;
  totalMass: number;
  lastSeenLocalMs: number;
  lastSampleKey: number;
  clock: PeerClockEstimator;
  cells: Map<number, RemoteCellVisual>;
}

interface Pellet {
  id: number;
  x: number;
  y: number;
  mass: number;
  radius: number;
  color: string;
  shape: 0 | 1 | 2;
  active: boolean;
  respawnTimer: number;
  respawnCount: number;
  phase: number;
  popScale: number;
}

interface GoldenCore {
  id: number;
  x: number;
  y: number;
  mass: number;
  radius: number;
  active: boolean;
  respawnTimer: number;
  phase: number;
}

interface FrostSpike {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  mass: number;
  radius: number;
  active: boolean;
  respawnTimer: number;
  feedCount: number;
  lastFeedDirX: number;
  lastFeedDirY: number;
  rotAngle: number;
  pulse: number;
  isDynamic: boolean;
}

interface EjectedSnow {
  id: number;
  ownerId: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  mass: number;
  radius: number;
  color: string;
  age: number;
  maxAge: number;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: string;
  alpha: number;
  life: number;
  maxLife: number;
  kind: 'shard' | 'ring' | 'spark';
}

interface FloatingPopup {
  x: number;
  y: number;
  vy: number;
  text: string;
  color: string;
  scale: number;
  life: number;
  maxLife: number;
}

interface AmbientFlake {
  x: number;
  y: number;
  r: number;
  speedY: number;
  driftX: number;
  alpha: number;
  phase: number;
}

interface RenderableCell {
  ownerId: string;
  ownerName: string;
  color: string;
  kind: 'local' | 'human' | 'bot';
  x: number;
  y: number;
  radius: number;
  mass: number;
  scaleX: number;
  scaleY: number;
  rollPhase: number;
  isLeaderBiggest: boolean;
}

// ============================================================================
// Pure Math & PRNG Helpers
// ============================================================================

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function hashString(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function massToRadius(mass: number): number {
  return Math.sqrt(Math.max(8, mass)) * 4.2 + 8;
}

function massToSpeed(mass: number, isIceRoom: boolean): number {
  const base = 375 / Math.pow(Math.max(18, mass) / 28, 0.34);
  const clamped = clamp(base, 108, 425);
  return isIceRoom ? clamped * 1.14 : clamped;
}

function canCellEat(attackerMass: number, attackerR: number, victimMass: number, victimR: number, distSq: number): boolean {
  if (attackerMass < victimMass * EAT_MASS_RATIO) return false;
  const coverDist = Math.max(attackerR * 0.42, attackerR - victimR * 0.35);
  return distSq <= coverDist * coverDist;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const full = clean.length === 3
    ? clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2]
    : clean;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return `rgba(46, 230, 214, ${alpha})`;
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function mixWithWhite(hex: string, ratio: number): string {
  const clean = hex.replace('#', '');
  const full = clean.length === 3
    ? clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2]
    : clean;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return '#e6ffff';
  const r = Math.round(((num >> 16) & 255) + (255 - ((num >> 16) & 255)) * ratio);
  const g = Math.round(((num >> 8) & 255) + (255 - ((num >> 8) & 255)) * ratio);
  const b = Math.round((num & 255) + (255 - (num & 255)) * ratio);
  return `rgb(${r}, ${g}, ${b})`;
}

function darkenHex(hex: string, ratio: number): string {
  const clean = hex.replace('#', '');
  const full = clean.length === 3
    ? clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2]
    : clean;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return '#0b3a4a';
  const f = 1 - ratio;
  const r = Math.round(((num >> 16) & 255) * f);
  const g = Math.round(((num >> 8) & 255) * f);
  const b = Math.round((num & 255) * f);
  return `rgb(${r}, ${g}, ${b})`;
}

// ============================================================================
// SnowballArenaGame (Agar.io / Ball Battle Style + MQTT Multiplayer)
// ============================================================================

export class SnowballArenaGame implements ArcadeGameSession {
  public readonly gameId: ArcadeGameId = 'snowball';
  public readonly room: ArcadeRoomSpec;

  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly playerName: string;
  private readonly callbacks: ArcadeSessionCallbacks;
  private readonly net?: ArcadeNetBridge;
  private readonly localId: string;
  private readonly localColor: string;
  private readonly roomSeed: number;

  // Viewport & camera
  private viewW = 960;
  private viewH = 580;
  private dpr = 1;
  private camX = WORLD_HALF;
  private camY = WORLD_HALF;
  private camZoom = 0.85;
  private shakeTime = 0;
  private shakeStrength = 0;

  // Loop & match state
  private running = false;
  private destroyed = false;
  private rafId: number | null = null;
  private lastTimestamp = 0;
  private elapsedSec = 0;
  private timeRemainingSec = MATCH_DURATION_SEC;
  private matchOver = false;
  private matchResult: ArcadeMatchResult | undefined;
  private hudEmitAccum = 0;
  private netPubAccum = 0;

  // Local player state
  private localCells: SnowCell[] = [];
  private localAlive = true;
  private localRespawnTimer = 0;
  private localKills = 0;
  private localDeaths = 0;
  private localStreak = 0;
  private localPeakMass = START_MASS;
  private nextLocalCellId = 1;
  private ejectCooldown = 0;

  // World entities
  private pellets: Pellet[] = [];
  private goldenCores: GoldenCore[] = [];
  private spikes: FrostSpike[] = [];
  private ejected: EjectedSnow[] = [];
  private bots: BotPlayer[] = [];
  private remotePeers = new Map<string, RemotePeerVisual>();
  private recentEatenRemote = new Map<string, number>();

  private particles: Particle[] = [];
  private popups: FloatingPopup[] = [];
  private ambientFlakes: AmbientFlake[] = [];
  private killFeed: string[] = [];

  private nextEjectId = 1;
  private nextSpikeId = 1;
  private nextBotIndex = 0;

  // Room-specific mechanics (snow-2 blizzard gusts)
  private blizzardCooldown = 14;
  private blizzardActiveTimer = 0;
  private blizzardWindX = 0;
  private blizzardWindY = 0;
  private blizzardAngle = 0.35;

  // Leaderboard cache
  private cachedLeaderboard: ArcadeLeaderboardEntry[] = [];
  private cachedRank = 1;
  private cachedTotalCompetitors = 1;
  private leaderOwnerId = '';

  // Input state
  private inputMode: 'mouse' | 'keyboard' | 'touch' = 'mouse';
  private keys = new Set<string>();
  private mouseCanvasX = 480;
  private mouseCanvasY = 290;
  private hasMouseMoved = false;
  private touchMoveX = 0;
  private touchMoveY = 0;
  private lastAimDirX = 1;
  private lastAimDirY = 0;
  private primaryHeld = false;
  private ejectKeyHeld = false;

  // Subscriptions & DOM listeners
  private listenersAttached = false;
  private unsubNetEvents: (() => void) | null = null;
  private unsubNetPeers: (() => void) | null = null;

  private readonly onKeyDown: (e: KeyboardEvent) => void;
  private readonly onKeyUp: (e: KeyboardEvent) => void;
  private readonly onMouseMove: (e: MouseEvent) => void;
  private readonly onMouseDown: (e: MouseEvent) => void;
  private readonly onMouseUp: (e: MouseEvent) => void;
  private readonly onContextMenu: (e: MouseEvent) => void;
  private readonly onWindowBlur: () => void;

  // Reusable scratch array to minimize per-frame GC
  private readonly renderCellScratch: RenderableCell[] = [];

  constructor(
    canvas: HTMLCanvasElement,
    room: ArcadeRoomSpec,
    playerName: string,
    callbacks: ArcadeSessionCallbacks = {},
  ) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('SnowballArenaGame: failed to acquire 2D canvas context');
    }
    this.ctx = ctx;
    this.room = room;
    this.playerName = (playerName || 'Rider').trim().slice(0, 14) || 'Rider';
    this.callbacks = callbacks;
    this.net = callbacks.net;
    this.localId = this.net?.localId || `local-${hashString(this.playerName).toString(16)}`;
    this.localColor = PLAYER_PALETTE[hashString(this.localId) % PLAYER_PALETTE.length];
    this.roomSeed = this.net ? this.net.getRoomSeed(room.id) : hashString(`vmoto-snow-${room.id}`);

    this.onKeyDown = (e: KeyboardEvent) => this.handleKeyDown(e);
    this.onKeyUp = (e: KeyboardEvent) => this.handleKeyUp(e);
    this.onMouseMove = (e: MouseEvent) => this.handleMouseMove(e);
    this.onMouseDown = (e: MouseEvent) => this.handleMouseDown(e);
    this.onMouseUp = (e: MouseEvent) => this.handleMouseUp(e);
    this.onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };
    this.onWindowBlur = () => {
      this.keys.clear();
      this.primaryHeld = false;
      this.ejectKeyHeld = false;
    };

    this.initAmbientFlakes();
    this.resize(
      canvas.clientWidth || canvas.width || 960,
      canvas.clientHeight || canvas.height || 580,
    );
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
    this.lastTimestamp = performance.now();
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
    const safeW = Math.max(1, Math.floor(width));
    const safeH = Math.max(1, Math.floor(height));
    this.viewW = safeW;
    this.viewH = safeH;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.floor(safeW * this.dpr));
    this.canvas.height = Math.max(1, Math.floor(safeH * this.dpr));

    if (!this.hasMouseMoved) {
      this.mouseCanvasX = safeW * 0.65;
      this.mouseCanvasY = safeH * 0.5;
    }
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
    if (this.net) {
      this.net.publishState({
        roomId: this.room.id,
        gameId: 'snowball',
        snow: {
          alive: false,
          color: this.localColor,
          kills: this.localKills,
          totalMass: 0,
          cells: [],
        },
      });
    }
    if (this.unsubNetEvents) {
      this.unsubNetEvents();
      this.unsubNetEvents = null;
    }
    if (this.unsubNetPeers) {
      this.unsubNetPeers();
      this.unsubNetPeers = null;
    }
    this.keys.clear();
  }

  public getHudSnapshot(): ArcadeHudSnapshot {
    const localMass = Math.round(this.getLocalTotalMass());
    const topRivalMass = this.getTopRivalMass();
    const splitReady = this.isSplitReady();
    const ejectReady = this.isEjectReady();
    const cellCount = this.localCells.length;
    const onlineHumans = this.getOnlineHumansCount();
    const connectionStatus: ArcadeConnectionStatus = this.net ? this.net.getStatus() : 'offline';

    let statusHintZh = '鼠标或WASD控制滚动 · SPACE分裂冲刺 · W/E吐雪喂刺';
    let statusHintEn = 'Mouse/WASD Steer · SPACE Split Dash · W/E Eject Snow';

    if (this.matchOver && this.matchResult) {
      statusHintZh = this.matchResult.won
        ? '登顶冰原！雪球吞噬霸主诞生！'
        : `对局结束！最终排名 #${this.cachedRank}，再来一局冲刺榜首！`;
      statusHintEn = this.matchResult.won
        ? 'Arena Dominated! Snowball Champion!'
        : `Match finished at Rank #${this.cachedRank}. Ready for a rematch?`;
    } else if (!this.localAlive) {
      const sec = Math.max(0.1, this.localRespawnTimer).toFixed(1);
      statusHintZh = `雪球已被吞噬！${sec}s 后重新入场...`;
      statusHintEn = `Devoured! Respawning in ${sec}s...`;
    } else if (this.room.id === 'snow-2' && this.blizzardActiveTimer > 0) {
      statusHintZh = '暴风雪气流来袭！注意霜刺裂谷漂移与炸刺时机！';
      statusHintEn = 'Blizzard Gust active! Watch drift and Frost Spikes!';
    } else if (this.room.id === 'snow-3') {
      statusHintZh = '极光低摩擦冰面 · 抢夺金色极光冰核 (+45 Mass)！';
      statusHintEn = 'Low-friction Aurora Ice · Capture Golden Cores (+45 Mass)!';
    } else if (splitReady) {
      statusHintZh = '质量达标！按 SPACE 或左键分裂突袭吞噬小型雪球！';
      statusHintEn = 'Split ready! Press SPACE or Click to split-ambush smaller foes!';
    }

    const largestMass = this.getLargestLocalMass();
    const weaponLabel =
      this.room.id === 'snow-2' && this.blizzardActiveTimer > 0
        ? 'BLIZZARD GUST'
        : `CELLS ${cellCount}/${MAX_LOCAL_CELLS}`;
    const ammoLabel = splitReady
      ? 'SPLIT READY'
      : `GROW ${Math.min(SPLIT_MIN_MASS, Math.round(largestMass))}/${SPLIT_MIN_MASS}`;

    return {
      playerScore: localMass,
      enemyScore: topRivalMass,
      targetScore: TARGET_MASS,
      timeRemainingSec: Math.max(0, Math.ceil(this.timeRemainingSec)),
      hp: localMass,
      maxHp: TARGET_MASS,
      kills: this.localKills,
      deaths: this.localDeaths,
      streak: this.localStreak,
      weaponLabel,
      ammoLabel,
      chargeRatio: clamp(largestMass / SPLIT_MIN_MASS, 0, 1),
      statusHintZh,
      statusHintEn,
      killFeed: [...this.killFeed],
      matchOver: this.matchOver,
      result: this.matchResult,
      rank: this.cachedRank,
      totalCompetitors: this.cachedTotalCompetitors,
      mass: localMass,
      cellCount,
      splitReady,
      ejectReady,
      leaderboard: this.cachedLeaderboard.map((e) => ({ ...e })),
      onlineHumans,
      connectionStatus,
    };
  }

  public setTouchMove(dx: number, dy: number): void {
    const len = Math.hypot(dx, dy);
    if (len > 0.06) {
      const clampedLen = Math.min(1, len);
      this.touchMoveX = (dx / len) * clampedLen;
      this.touchMoveY = (dy / len) * clampedLen;
      this.lastAimDirX = dx / len;
      this.lastAimDirY = dy / len;
      this.inputMode = 'touch';
    } else {
      this.touchMoveX = 0;
      this.touchMoveY = 0;
    }
  }

  public setTouchAim(dx: number, dy: number): void {
    const len = Math.hypot(dx, dy);
    if (len > 0.08) {
      this.lastAimDirX = dx / len;
      this.lastAimDirY = dy / len;
    }
  }

  public triggerPrimaryAction(active: boolean): void {
    const prev = this.primaryHeld;
    this.primaryHeld = active;
    if (active && !prev && !this.matchOver && this.localAlive) {
      this.tryLocalSplit();
    }
  }

  public triggerSecondaryAction(): void {
    if (this.matchOver || !this.localAlive) return;
    this.tryLocalEject();
  }

  // ============================================================================
  // Network Bridge (MQTT Multiplayer)
  // ============================================================================

  private attachNetBridge(): void {
    if (!this.net) return;
    this.unsubNetEvents = this.net.onEvent((ev) => this.handleNetEvent(ev));
    this.unsubNetPeers = this.net.onPeersChange((peers) => this.syncRemotePeers(peers));
    this.syncRemotePeers(this.net.getRoomPeers(this.room.id));
  }

  private syncRemotePeers(peers: ArcadePeerStatePacket[]): void {
    const nowLocal = performance.now();
    const seenIds = new Set<string>();

    for (const pkt of peers) {
      if (pkt.roomId !== this.room.id || pkt.gameId !== 'snowball') continue;
      if (pkt.id === this.localId || !pkt.snow) continue;

      seenIds.add(pkt.id);
      const sampleKey = pkt.cts && pkt.cts > 0 ? pkt.cts : pkt.ts;
      let visual = this.remotePeers.get(pkt.id);
      let sampleMs = nowLocal;
      let isNewSample = true;
      if (!visual) {
        const clock = new PeerClockEstimator(33, 40, 140);
        sampleMs = clock.ingestMonotonic(pkt.cts, nowLocal);
        visual = {
          id: pkt.id,
          name: (pkt.name || 'Player').slice(0, 14),
          color: pkt.snow.color || PLAYER_PALETTE[hashString(pkt.id) % PLAYER_PALETTE.length],
          alive: pkt.snow.alive,
          kills: pkt.snow.kills,
          totalMass: pkt.snow.totalMass,
          lastSeenLocalMs: nowLocal,
          lastSampleKey: sampleKey,
          clock,
          cells: new Map(),
        };
        this.remotePeers.set(pkt.id, visual);
      } else {
        visual.name = (pkt.name || visual.name).slice(0, 14);
        if (pkt.snow.color) visual.color = pkt.snow.color;
        visual.alive = pkt.snow.alive;
        visual.kills = pkt.snow.kills;
        visual.totalMass = pkt.snow.totalMass;
        visual.lastSeenLocalMs = nowLocal;
        isNewSample = sampleKey !== visual.lastSampleKey;
        if (isNewSample) {
          visual.lastSampleKey = sampleKey;
          sampleMs = visual.clock.ingestMonotonic(pkt.cts, nowLocal);
        }
      }

      const incomingIds = new Set<number>();
      for (const rc of pkt.snow.cells) {
        const eatenKey = `${pkt.id}:${rc.id}`;
        if (this.recentEatenRemote.has(eatenKey)) continue;
        incomingIds.add(rc.id);
        const cx = clamp(rc.x, 12, WORLD_SIZE - 12);
        const cy = clamp(rc.y, 12, WORLD_SIZE - 12);
        const safeMass = Math.max(10, rc.mass);
        const existing = visual.cells.get(rc.id);
        if (existing) {
          existing.targetX = cx;
          existing.targetY = cy;
          existing.vx = rc.vx;
          existing.vy = rc.vy;
          existing.targetMass = safeMass;
          if (isNewSample) {
            existing.buf.push({
              x: cx,
              y: cy,
              vx: rc.vx,
              vy: rc.vy,
              mass: safeMass,
              sampleMs,
              arrivalMs: nowLocal,
            });
          }
        } else {
          const buf = new SnapshotBuffer<SnowCellSnap>(16);
          buf.push({
            x: cx,
            y: cy,
            vx: rc.vx,
            vy: rc.vy,
            mass: safeMass,
            sampleMs,
            arrivalMs: nowLocal,
          });
          visual.cells.set(rc.id, {
            id: rc.id,
            x: cx,
            y: cy,
            targetX: cx,
            targetY: cy,
            vx: rc.vx,
            vy: rc.vy,
            mass: safeMass,
            targetMass: safeMass,
            radius: massToRadius(safeMass),
            rollPhase: 0,
            buf,
            errX: 0,
            errY: 0,
            wasExtrap: false,
          });
        }
      }

      for (const existingId of visual.cells.keys()) {
        if (!incomingIds.has(existingId)) {
          visual.cells.delete(existingId);
        }
      }
    }

    for (const peerId of this.remotePeers.keys()) {
      if (!seenIds.has(peerId)) {
        this.remotePeers.delete(peerId);
      }
    }

    this.rebalanceBotCount();
  }

  private handleNetEvent(ev: ArcadeNetEvent): void {
    if (ev.roomId !== this.room.id) return;

    if (ev.t === 'snow_pellet') {
      if (ev.from === this.localId) return;
      const pellet = this.pellets[ev.pelletId - 1];
      if (pellet && pellet.id === ev.pelletId && pellet.active) {
        pellet.active = false;
        pellet.respawnTimer = PELLET_RESPAWN_SEC;
        this.spawnBurst(pellet.x, pellet.y, pellet.color, 3, 75);
      }
      return;
    }

    if (ev.t === 'snow_eject') {
      if (ev.from === this.localId) return;
      this.ejected.push({
        id: this.nextEjectId++,
        ownerId: ev.from,
        x: clamp(ev.x, 16, WORLD_SIZE - 16),
        y: clamp(ev.y, 16, WORLD_SIZE - 16),
        vx: ev.vx,
        vy: ev.vy,
        mass: clamp(ev.mass || EJECT_GIVE_MASS, 6, 16),
        radius: massToRadius(clamp(ev.mass || EJECT_GIVE_MASS, 6, 16)) * 0.65,
        color: ev.color || '#7ef7d4',
        age: 0,
        maxAge: 28,
      });
      return;
    }

    if (ev.t === 'snow_eat') {
      if (ev.from === this.localId) return;
      if (ev.victimId === this.localId) {
        if (!this.localAlive || this.localCells.length === 0) return;
        let idx = this.localCells.findIndex((c) => c.id === ev.victimCellId);
        if (idx === -1 && this.localCells.length === 1) {
          idx = 0;
        }
        if (idx !== -1) {
          const eaten = this.localCells[idx];
          this.localCells.splice(idx, 1);
          this.spawnBurst(eaten.x, eaten.y, this.localColor, 14, 240);
          this.spawnShockRing(eaten.x, eaten.y, eaten.radius * 1.4, '#ff6b8b');
          this.addShake(0.24, 7);
          this.addPopup(eaten.x, eaten.y - 12, `DEVOURED BY ${ev.fromName}`, '#ff6b8b', 1.15);

          if (this.localCells.length === 0) {
            this.localAlive = false;
            this.localRespawnTimer = RESPAWN_DELAY_SEC;
            this.localDeaths += 1;
            this.localStreak = 0;
            this.pushKillFeed(`${ev.fromName} >> ${this.playerName}`);
          }
          this.publishLocalNetState();
          this.emitHudSnapshot(true);
        }
      } else {
        // Peer-vs-peer eat: remove visual cell immediately and show feed
        const victimPeer = this.remotePeers.get(ev.victimId);
        if (victimPeer) {
          const vc = victimPeer.cells.get(ev.victimCellId);
          if (vc) {
            this.spawnBurst(vc.x, vc.y, victimPeer.color, 10, 190);
            victimPeer.cells.delete(ev.victimCellId);
          }
        }
        this.pushKillFeed(`${ev.fromName} >> ${ev.victimName}`);
      }
    }
  }

  private publishLocalNetState(): void {
    if (!this.net || this.destroyed) return;
    const totalMass = Math.round(this.getLocalTotalMass());
    this.net.publishState({
      roomId: this.room.id,
      gameId: 'snowball',
      snow: {
        alive: this.localAlive && this.localCells.length > 0,
        color: this.localColor,
        kills: this.localKills,
        totalMass,
        cells: this.localCells.map((c) => ({
          id: c.id,
          x: Math.round(c.x * 10) / 10,
          y: Math.round(c.y * 10) / 10,
          vx: Math.round(c.vx + c.boostVx),
          vy: Math.round(c.vy + c.boostVy),
          mass: Math.round(c.mass * 10) / 10,
        })),
      },
    });
  }

  private getOnlineHumansCount(): number {
    if (!this.net) return 1;
    const reported = this.net.getRoomHumanCount(this.room.id);
    return Math.max(1, reported, 1 + this.remotePeers.size);
  }

  // ============================================================================
  // DOM Event Handling
  // ============================================================================

  private attachListeners(): void {
    if (this.listenersAttached) return;
    this.listenersAttached = true;
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('blur', this.onWindowBlur);
    this.canvas.addEventListener('mousedown', this.onMouseDown);
    this.canvas.addEventListener('contextmenu', this.onContextMenu);
  }

  private detachListeners(): void {
    if (!this.listenersAttached) return;
    this.listenersAttached = false;
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('blur', this.onWindowBlur);
    this.canvas.removeEventListener('mousedown', this.onMouseDown);
    this.canvas.removeEventListener('contextmenu', this.onContextMenu);
  }

  private handleKeyDown(e: KeyboardEvent): void {
    const code = e.code;
    if (
      code === 'Space' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'KeyW' ||
      code === 'KeyA' ||
      code === 'KeyS' ||
      code === 'KeyD' ||
      code === 'KeyE'
    ) {
      e.preventDefault();
    }

    this.keys.add(code);

    if (this.matchOver) {
      if (code === 'KeyR') {
        this.restart();
      }
      return;
    }

    if (
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'KeyA' ||
      code === 'KeyS' ||
      code === 'KeyD'
    ) {
      this.inputMode = 'keyboard';
    }

    if (code === 'Space' && !e.repeat && this.localAlive) {
      this.tryLocalSplit();
    }

    if (code === 'KeyE') {
      this.ejectKeyHeld = true;
      if (!e.repeat && this.localAlive) {
        this.tryLocalEject();
      }
    }

    if (code === 'KeyW') {
      // Classic Agar.io W eject: always triggers eject on tap; in mouse mode holding W rapid-ejects
      if (!e.repeat && this.localAlive) {
        this.tryLocalEject();
      }
      if (this.inputMode === 'mouse') {
        this.ejectKeyHeld = true;
      }
    }
  }

  private handleKeyUp(e: KeyboardEvent): void {
    const code = e.code;
    this.keys.delete(code);
    if (code === 'KeyE' || code === 'KeyW') {
      if (!this.keys.has('KeyE') && !(this.inputMode === 'mouse' && this.keys.has('KeyW'))) {
        this.ejectKeyHeld = false;
      }
    }
  }

  private handleMouseMove(e: MouseEvent): void {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = ((e.clientX - rect.left) / rect.width) * this.viewW;
    const y = ((e.clientY - rect.top) / rect.height) * this.viewH;
    this.mouseCanvasX = x;
    this.mouseCanvasY = y;
    this.hasMouseMoved = true;
    this.inputMode = 'mouse';
  }

  private handleMouseDown(e: MouseEvent): void {
    this.handleMouseMove(e);
    if (this.matchOver || !this.localAlive) return;
    if (e.button === 0) {
      e.preventDefault();
      this.tryLocalSplit();
    } else if (e.button === 2) {
      e.preventDefault();
      this.tryLocalEject();
    }
  }

  private handleMouseUp(e: MouseEvent): void {
    if (e.button === 0) {
      this.primaryHeld = false;
    }
  }

  // ============================================================================
  // World Initialization & Reset
  // ============================================================================

  private initAmbientFlakes(): void {
    this.ambientFlakes = [];
    const count = this.room.id === 'snow-2' ? 90 : 58;
    for (let i = 0; i < count; i++) {
      this.ambientFlakes.push({
        x: Math.random() * 1400,
        y: Math.random() * 900,
        r: 1.1 + Math.random() * 2.2,
        speedY: 22 + Math.random() * 40,
        driftX: (Math.random() - 0.5) * 26,
        alpha: 0.2 + Math.random() * 0.45,
        phase: Math.random() * Math.PI * 2,
      });
    }
  }

  private resetMatchState(): void {
    this.elapsedSec = 0;
    this.timeRemainingSec = MATCH_DURATION_SEC;
    this.matchOver = false;
    this.matchResult = undefined;
    this.hudEmitAccum = 0;
    this.netPubAccum = 0;
    this.shakeTime = 0;
    this.shakeStrength = 0;

    this.localKills = 0;
    this.localDeaths = 0;
    this.localStreak = 0;
    this.localPeakMass = START_MASS;
    this.ejectCooldown = 0;
    this.nextLocalCellId = 1;

    this.ejected = [];
    this.particles = [];
    this.popups = [];
    this.killFeed = [];
    this.recentEatenRemote.clear();

    this.blizzardCooldown = 12;
    this.blizzardActiveTimer = 0;
    this.blizzardWindX = 0;
    this.blizzardWindY = 0;

    this.buildDeterministicPellets();
    this.buildDeterministicSpikes();
    this.buildGoldenCores();
    this.spawnLocalPlayer();

    this.bots = [];
    this.nextBotIndex = 0;
    this.rebalanceBotCount();
    this.updateLeaderboard();
  }

  private buildDeterministicPellets(): void {
    this.pellets = [];
    const rng = mulberry32(this.roomSeed ^ 0x9e3779b9);
    const margin = 70;
    for (let i = 1; i <= PELLET_COUNT; i++) {
      const mass = 2.4 + rng() * 2.4;
      this.pellets.push({
        id: i,
        x: margin + rng() * (WORLD_SIZE - margin * 2),
        y: margin + rng() * (WORLD_SIZE - margin * 2),
        mass,
        radius: 5.5 + mass * 0.9,
        color: PELLET_COLORS[Math.floor(rng() * PELLET_COLORS.length)],
        shape: (Math.floor(rng() * 3) as 0 | 1 | 2),
        active: true,
        respawnTimer: 0,
        respawnCount: 0,
        phase: rng() * Math.PI * 2,
        popScale: 1,
      });
    }
  }

  private buildDeterministicSpikes(): void {
    this.spikes = [];
    this.nextSpikeId = 1;
    const rng = mulberry32(this.roomSeed ^ 0x517cc1b7);
    const count = this.room.id === 'snow-2' ? 20 : this.room.id === 'snow-3' ? 8 : 11;
    const margin = 200;

    for (let i = 0; i < count; i++) {
      let sx = WORLD_HALF;
      let sy = WORLD_HALF;
      for (let attempt = 0; attempt < 25; attempt++) {
        const cx = margin + rng() * (WORLD_SIZE - margin * 2);
        const cy = margin + rng() * (WORLD_SIZE - margin * 2);
        // Avoid exact center shrine
        if (Math.hypot(cx - WORLD_HALF, cy - WORLD_HALF) < 160) continue;
        let tooClose = false;
        for (const existing of this.spikes) {
          if (Math.hypot(cx - existing.x, cy - existing.y) < 250) {
            tooClose = true;
            break;
          }
        }
        if (!tooClose) {
          sx = cx;
          sy = cy;
          break;
        }
      }
      this.spikes.push({
        id: this.nextSpikeId++,
        x: sx,
        y: sy,
        vx: 0,
        vy: 0,
        mass: SPIKE_BASE_MASS,
        radius: massToRadius(SPIKE_BASE_MASS),
        active: true,
        respawnTimer: 0,
        feedCount: 0,
        lastFeedDirX: 1,
        lastFeedDirY: 0,
        rotAngle: rng() * Math.PI * 2,
        pulse: 0,
        isDynamic: false,
      });
    }
  }

  private buildGoldenCores(): void {
    this.goldenCores = [];
    if (this.room.id === 'snow-3') {
      // Aurora Core room: 4 high-value golden aurora shrines!
      const offsets: Array<[number, number]> = [
        [WORLD_HALF, WORLD_HALF],
        [WORLD_HALF - 560, WORLD_HALF - 460],
        [WORLD_HALF + 560, WORLD_HALF - 460],
        [WORLD_HALF, WORLD_HALF + 560],
      ];
      offsets.forEach(([x, y], idx) => {
        this.goldenCores.push({
          id: idx + 1,
          x,
          y,
          mass: GOLDEN_CORE_MASS,
          radius: 17,
          active: true,
          respawnTimer: 0,
          phase: idx * 1.5,
        });
      });
    } else {
      // snow-1 & snow-2: single contested golden frost core in the center
      this.goldenCores.push({
        id: 1,
        x: WORLD_HALF,
        y: WORLD_HALF,
        mass: 36,
        radius: 15,
        active: true,
        respawnTimer: 0,
        phase: 0,
      });
    }
  }

  private findSafeSpawnPoint(desiredRadius = 35): { x: number; y: number } {
    const margin = 160;
    let bestX = WORLD_HALF;
    let bestY = WORLD_HALF;
    let bestScore = -1;

    for (let attempt = 0; attempt < 24; attempt++) {
      const x = margin + Math.random() * (WORLD_SIZE - margin * 2);
      const y = margin + Math.random() * (WORLD_SIZE - margin * 2);
      let nearestDanger = 9999;

      for (const spike of this.spikes) {
        if (!spike.active) continue;
        const d = Math.hypot(x - spike.x, y - spike.y) - spike.radius - desiredRadius;
        if (d < nearestDanger) nearestDanger = d;
      }
      for (const bot of this.bots) {
        if (!bot.alive) continue;
        for (const c of bot.cells) {
          const d = Math.hypot(x - c.x, y - c.y) - c.radius - desiredRadius;
          if (d < nearestDanger) nearestDanger = d;
        }
      }
      for (const peer of this.remotePeers.values()) {
        if (!peer.alive) continue;
        for (const c of peer.cells.values()) {
          const d = Math.hypot(x - c.x, y - c.y) - c.radius - desiredRadius;
          if (d < nearestDanger) nearestDanger = d;
        }
      }

      if (nearestDanger > bestScore) {
        bestScore = nearestDanger;
        bestX = x;
        bestY = y;
      }
      if (nearestDanger > 260) break;
    }

    return { x: bestX, y: bestY };
  }

  private spawnLocalPlayer(): void {
    const pos = this.findSafeSpawnPoint(massToRadius(START_MASS));
    const cell: SnowCell = {
      id: this.nextLocalCellId++,
      x: pos.x,
      y: pos.y,
      vx: 0,
      vy: 0,
      boostVx: 0,
      boostVy: 0,
      mass: START_MASS,
      radius: massToRadius(START_MASS),
      mergeTimer: 0,
      scaleX: 1.18,
      scaleY: 0.84,
      rollPhase: 0,
    };
    this.localCells = [cell];
    this.localAlive = true;
    this.localRespawnTimer = 0;
    this.camX = pos.x;
    this.camY = pos.y;
    this.spawnShockRing(pos.x, pos.y, cell.radius * 1.6, this.localColor);
  }

  private getTargetCompetitorCount(): number {
    if (this.room.id === 'snow-3') return 13;
    if (this.room.id === 'snow-2') return 12;
    return 11;
  }

  private rebalanceBotCount(): void {
    const targetTotal = this.getTargetCompetitorCount();
    const humans = 1 + this.remotePeers.size;
    const desiredBots = Math.max(0, targetTotal - humans);

    while (this.bots.length < desiredBots) {
      const idx = this.nextBotIndex++;
      const name = BOT_NAMES[idx % BOT_NAMES.length];
      const color = PLAYER_PALETTE[(idx * 5 + 3) % PLAYER_PALETTE.length];
      const startMass = 26 + Math.random() * 52;
      const pos = this.findSafeSpawnPoint(massToRadius(startMass));
      this.bots.push({
        id: `bot-${idx}`,
        name,
        color,
        alive: true,
        respawnTimer: 0,
        kills: 0,
        aiDirX: Math.cos(idx),
        aiDirY: Math.sin(idx),
        aiDecisionTimer: Math.random() * 0.2,
        aiSplitCooldown: 4 + Math.random() * 6,
        aiWanderX: WORLD_HALF + (Math.random() - 0.5) * 1600,
        aiWanderY: WORLD_HALF + (Math.random() - 0.5) * 1600,
        nextCellId: 2,
        cells: [
          {
            id: 1,
            x: pos.x,
            y: pos.y,
            vx: 0,
            vy: 0,
            boostVx: 0,
            boostVy: 0,
            mass: startMass,
            radius: massToRadius(startMass),
            mergeTimer: 0,
            scaleX: 1,
            scaleY: 1,
            rollPhase: Math.random() * Math.PI * 2,
          },
        ],
      });
    }

    while (this.bots.length > desiredBots) {
      // Remove smallest or dead bot first so removing a bot doesn't feel abrupt
      let removeIdx = this.bots.length - 1;
      let lowestMass = Infinity;
      for (let i = 0; i < this.bots.length; i++) {
        const m = this.getBotTotalMass(this.bots[i]);
        if (!this.bots[i].alive || m < lowestMass) {
          lowestMass = this.bots[i].alive ? m : -1;
          removeIdx = i;
        }
      }
      this.bots.splice(removeIdx, 1);
    }
  }

  // ============================================================================
  // Core Mechanics: Split & Eject
  // ============================================================================

  private getLocalTotalMass(): number {
    let total = 0;
    for (const c of this.localCells) total += c.mass;
    return total;
  }

  private getLargestLocalMass(): number {
    let maxM = 0;
    for (const c of this.localCells) {
      if (c.mass > maxM) maxM = c.mass;
    }
    return maxM;
  }

  private getLocalCentroid(): { x: number; y: number } {
    if (this.localCells.length === 0) return { x: this.camX, y: this.camY };
    let sumX = 0;
    let sumY = 0;
    let sumM = 0;
    for (const c of this.localCells) {
      sumX += c.x * c.mass;
      sumY += c.y * c.mass;
      sumM += c.mass;
    }
    if (sumM <= 0) return { x: this.localCells[0].x, y: this.localCells[0].y };
    return { x: sumX / sumM, y: sumY / sumM };
  }

  private isSplitReady(): boolean {
    if (!this.localAlive || this.localCells.length === 0 || this.localCells.length >= MAX_LOCAL_CELLS) {
      return false;
    }
    for (const c of this.localCells) {
      if (c.mass >= SPLIT_MIN_MASS) return true;
    }
    return false;
  }

  private isEjectReady(): boolean {
    if (!this.localAlive || this.localCells.length === 0 || this.ejectCooldown > 0.02) {
      return false;
    }
    for (const c of this.localCells) {
      if (c.mass >= EJECT_MIN_MASS) return true;
    }
    return false;
  }

  private getAimWorldTarget(): { x: number; y: number } {
    const centroid = this.getLocalCentroid();
    if (this.inputMode === 'mouse') {
      const worldX = this.camX + (this.mouseCanvasX - this.viewW * 0.5) / this.camZoom;
      const worldY = this.camY + (this.mouseCanvasY - this.viewH * 0.5) / this.camZoom;
      const dx = worldX - centroid.x;
      const dy = worldY - centroid.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 6) {
        this.lastAimDirX = dx / dist;
        this.lastAimDirY = dy / dist;
      }
      return { x: worldX, y: worldY };
    }

    if (this.inputMode === 'touch') {
      if (Math.hypot(this.touchMoveX, this.touchMoveY) > 0.05) {
        return {
          x: centroid.x + this.touchMoveX * 420,
          y: centroid.y + this.touchMoveY * 420,
        };
      }
      return { x: centroid.x, y: centroid.y };
    }

    // Keyboard mode
    let kx = 0;
    let ky = 0;
    if (this.keys.has('ArrowLeft') || this.keys.has('KeyA')) kx -= 1;
    if (this.keys.has('ArrowRight') || this.keys.has('KeyD')) kx += 1;
    if (this.keys.has('ArrowUp') || this.keys.has('KeyW')) ky -= 1;
    if (this.keys.has('ArrowDown') || this.keys.has('KeyS')) ky += 1;
    const len = Math.hypot(kx, ky);
    if (len > 0.01) {
      this.lastAimDirX = kx / len;
      this.lastAimDirY = ky / len;
      return {
        x: centroid.x + (kx / len) * 420,
        y: centroid.y + (ky / len) * 420,
      };
    }
    return { x: centroid.x, y: centroid.y };
  }

  private tryLocalSplit(): void {
    if (!this.localAlive || this.localCells.length === 0 || this.localCells.length >= MAX_LOCAL_CELLS) {
      return;
    }

    const aimTarget = this.getAimWorldTarget();
    const snapshot = [...this.localCells];
    // Split largest cells first for best gameplay feel
    snapshot.sort((a, b) => b.mass - a.mass);

    let splitCount = 0;
    for (const cell of snapshot) {
      if (this.localCells.length >= MAX_LOCAL_CELLS) break;
      if (cell.mass < SPLIT_MIN_MASS) continue;

      let dx = aimTarget.x - cell.x;
      let dy = aimTarget.y - cell.y;
      let dist = Math.hypot(dx, dy);
      if (dist < 4) {
        dx = this.lastAimDirX;
        dy = this.lastAimDirY;
        dist = Math.hypot(dx, dy) || 1;
      }
      const nx = dx / dist;
      const ny = dy / dist;

      const halfMass = cell.mass * 0.5;
      const newRadius = massToRadius(halfMass);
      const mergeSec = clamp(10 + halfMass * 0.024, 10, 22);

      cell.mass = halfMass;
      cell.radius = newRadius;
      cell.mergeTimer = mergeSec;
      cell.scaleX = 0.84;
      cell.scaleY = 1.18;

      const lungeSpeed = 660 + newRadius * 2.1;
      const child: SnowCell = {
        id: this.nextLocalCellId++,
        x: clamp(cell.x + nx * (newRadius * 0.7), newRadius, WORLD_SIZE - newRadius),
        y: clamp(cell.y + ny * (newRadius * 0.7), newRadius, WORLD_SIZE - newRadius),
        vx: cell.vx,
        vy: cell.vy,
        boostVx: nx * lungeSpeed,
        boostVy: ny * lungeSpeed,
        mass: halfMass,
        radius: newRadius,
        mergeTimer: mergeSec,
        scaleX: 1.26,
        scaleY: 0.78,
        rollPhase: cell.rollPhase,
      };
      this.localCells.push(child);
      this.spawnBurst(cell.x + nx * newRadius * 0.4, cell.y + ny * newRadius * 0.4, this.localColor, 7, 180);
      splitCount++;
    }

    if (splitCount > 0) {
      const c = this.getLocalCentroid();
      this.addPopup(c.x, c.y - 26, 'SPLIT DASH', '#2ee6d6', 0.95);
      this.addShake(0.11, 3.2);
      this.publishLocalNetState();
    }
  }

  private tryLocalEject(): void {
    if (!this.localAlive || this.localCells.length === 0 || this.ejectCooldown > 0) return;

    const aimTarget = this.getAimWorldTarget();
    let ejectedAny = false;

    for (const cell of this.localCells) {
      if (cell.mass < EJECT_MIN_MASS) continue;

      let dx = aimTarget.x - cell.x;
      let dy = aimTarget.y - cell.y;
      let dist = Math.hypot(dx, dy);
      if (dist < 4) {
        dx = this.lastAimDirX;
        dy = this.lastAimDirY;
        dist = Math.hypot(dx, dy) || 1;
      }
      const nx = dx / dist;
      const ny = dy / dist;

      cell.mass -= EJECT_COST_MASS;
      cell.radius = massToRadius(cell.mass);
      cell.scaleX = 0.9;
      cell.scaleY = 1.12;
      // Subtle recoil
      cell.boostVx -= nx * 42;
      cell.boostVy -= ny * 42;

      const spawnX = clamp(cell.x + nx * (cell.radius + 10), 18, WORLD_SIZE - 18);
      const spawnY = clamp(cell.y + ny * (cell.radius + 10), 18, WORLD_SIZE - 18);
      const speed = 640;
      const vx = nx * speed;
      const vy = ny * speed;

      this.ejected.push({
        id: this.nextEjectId++,
        ownerId: this.localId,
        x: spawnX,
        y: spawnY,
        vx,
        vy,
        mass: EJECT_GIVE_MASS,
        radius: massToRadius(EJECT_GIVE_MASS) * 0.65,
        color: this.localColor,
        age: 0,
        maxAge: 28,
      });

      this.spawnBurst(spawnX, spawnY, this.localColor, 4, 120);

      if (this.net) {
        this.net.publishEvent({
          t: 'snow_eject',
          roomId: this.room.id,
          from: this.localId,
          x: Math.round(spawnX * 10) / 10,
          y: Math.round(spawnY * 10) / 10,
          vx: Math.round(vx),
          vy: Math.round(vy),
          color: this.localColor,
          mass: EJECT_GIVE_MASS,
          ts: Date.now(),
        });
      }
      ejectedAny = true;
    }

    if (ejectedAny) {
      this.ejectCooldown = EJECT_COOLDOWN_SEC;
    }
  }

  private shatterCellOnSpike(
    cells: SnowCell[],
    cellIndex: number,
    maxCells: number,
    nextIdFn: () => number,
    color: string,
    spike: FrostSpike,
    isLocal: boolean,
  ): void {
    const cell = cells[cellIndex];
    const extraMass = 40;
    const totalMass = cell.mass + extraMass;

    if (cells.length >= maxCells) {
      // Already at max cells: absorb spike cleanly
      cell.mass = totalMass;
      cell.radius = massToRadius(cell.mass);
      cell.scaleX = 1.2;
      cell.scaleY = 0.84;
      this.spawnBurst(spike.x, spike.y, '#5ef2d6', 14, 240);
      if (isLocal) {
        this.addPopup(cell.x, cell.y - cell.radius - 10, '+40 SPIKE EATEN', '#5ef2d6', 1.05);
      }
      return;
    }

    const slotsAvailable = maxCells - cells.length;
    const piecesToSpawn = Math.min(slotsAvailable, 4);
    const totalPieces = piecesToSpawn + 1;
    const perMass = Math.max(16, totalMass / totalPieces);
    const pieceR = massToRadius(perMass);
    const mergeSec = clamp(11 + perMass * 0.025, 11, 22);

    cell.mass = perMass;
    cell.radius = pieceR;
    cell.mergeTimer = mergeSec;
    cell.scaleX = 0.78;
    cell.scaleY = 1.24;

    const baseAngle = Math.atan2(cell.y - spike.y, cell.x - spike.x);
    for (let i = 0; i < piecesToSpawn; i++) {
      const angle = baseAngle + ((i + 1) * Math.PI * 2) / totalPieces + (Math.random() - 0.5) * 0.2;
      const nx = Math.cos(angle);
      const ny = Math.sin(angle);
      const speed = 440 + Math.random() * 190;
      cells.push({
        id: nextIdFn(),
        x: clamp(cell.x + nx * pieceR * 0.65, pieceR, WORLD_SIZE - pieceR),
        y: clamp(cell.y + ny * pieceR * 0.65, pieceR, WORLD_SIZE - pieceR),
        vx: 0,
        vy: 0,
        boostVx: nx * speed,
        boostVy: ny * speed,
        mass: perMass,
        radius: pieceR,
        mergeTimer: mergeSec,
        scaleX: 1.24,
        scaleY: 0.78,
        rollPhase: Math.random() * Math.PI * 2,
      });
    }

    this.spawnBurst(spike.x, spike.y, '#5ef2d6', 22, 310);
    this.spawnBurst(cell.x, cell.y, color, 14, 260);
    this.spawnShockRing(spike.x, spike.y, spike.radius * 2.4, '#5ef2d6');

    if (isLocal) {
      this.addShake(0.32, 9.5);
      this.addPopup(cell.x, cell.y - 24, 'SPIKE SHATTER!', '#5ef2d6', 1.25);
    }
  }

  // ============================================================================
  // Main Simulation Tick
  // ============================================================================

  private readonly tick = (now: number): void => {
    if (!this.running || this.destroyed) return;
    const rawDt = (now - this.lastTimestamp) / 1000;
    this.lastTimestamp = now;
    const dt = Math.min(0.05, Math.max(0.001, rawDt));

    this.update(dt);
    this.render();

    this.rafId = requestAnimationFrame(this.tick);
  };

  private update(dt: number): void {
    this.elapsedSec += dt;

    // Expire recently-eaten remote cell guards
    if (this.recentEatenRemote.size > 0) {
      const now = Date.now();
      for (const [key, expiresAt] of this.recentEatenRemote.entries()) {
        if (now >= expiresAt) {
          this.recentEatenRemote.delete(key);
        }
      }
    }

    // Update ambient snowflakes & FX even if match over
    this.updateAmbientFlakes(dt);
    this.updateParticlesAndPopups(dt);

    if (this.shakeTime > 0) {
      this.shakeTime = Math.max(0, this.shakeTime - dt);
    }

    if (this.matchOver) {
      this.updateCamera(dt);
      return;
    }

    // Match timer
    this.timeRemainingSec = Math.max(0, this.timeRemainingSec - dt);
    if (this.ejectCooldown > 0) {
      this.ejectCooldown = Math.max(0, this.ejectCooldown - dt);
    }
    if (this.ejectKeyHeld && this.localAlive && this.ejectCooldown <= 0) {
      this.tryLocalEject();
    }

    // Room-specific blizzard gust (snow-2)
    this.updateBlizzard(dt);

    // Local respawn or simulation
    if (!this.localAlive) {
      this.localRespawnTimer -= dt;
      if (this.localRespawnTimer <= 0) {
        this.spawnLocalPlayer();
        this.publishLocalNetState();
      }
    } else {
      this.updateLocalCells(dt);
    }

    // Bots AI & physics
    this.updateBots(dt);

    // Remote MQTT peer smooth interpolation
    this.updateRemotePeers(dt);

    // Pellets, Golden Cores, Ejected snowballs, Frost Spikes
    this.updatePellets(dt);
    this.updateGoldenCores(dt);
    this.updateEjected(dt);
    this.updateSpikes(dt);

    // Resolve all eating & combat interactions
    this.resolveAllInteractions();

    // Track peak mass & leaderboard
    const localMass = this.getLocalTotalMass();
    if (localMass > this.localPeakMass) {
      this.localPeakMass = localMass;
    }
    this.updateLeaderboard();

    // Check match end conditions
    if (this.timeRemainingSec <= 0 || localMass >= TARGET_MASS) {
      this.finishMatch(localMass >= TARGET_MASS);
    }

    // Smooth dynamic camera
    this.updateCamera(dt);

    // Periodic MQTT state broadcast (~18Hz)
    this.netPubAccum += dt;
    if (this.netPubAccum >= NET_STATE_INTERVAL_SEC) {
      this.netPubAccum = 0;
      this.publishLocalNetState();
    }

    // Periodic HUD emit (~10Hz)
    this.hudEmitAccum += dt;
    if (this.hudEmitAccum >= HUD_EMIT_INTERVAL_SEC) {
      this.hudEmitAccum = 0;
      this.emitHudSnapshot(false);
    }
  }

  private updateBlizzard(dt: number): void {
    if (this.room.id !== 'snow-2') {
      this.blizzardWindX = 0;
      this.blizzardWindY = 0;
      return;
    }

    if (this.blizzardActiveTimer > 0) {
      this.blizzardActiveTimer = Math.max(0, this.blizzardActiveTimer - dt);
      const ramp = Math.min(1, this.blizzardActiveTimer / 0.8);
      const strength = 95 * ramp;
      this.blizzardWindX = Math.cos(this.blizzardAngle) * strength;
      this.blizzardWindY = Math.sin(this.blizzardAngle) * strength;
    } else {
      this.blizzardWindX = lerp(this.blizzardWindX, 0, Math.min(1, dt * 4));
      this.blizzardWindY = lerp(this.blizzardWindY, 0, Math.min(1, dt * 4));
      this.blizzardCooldown -= dt;
      if (this.blizzardCooldown <= 0) {
        this.blizzardActiveTimer = 5.5;
        this.blizzardCooldown = 16;
        this.blizzardAngle += 1.35 + (this.roomSeed % 7) * 0.12;
      }
    }
  }

  private updateLocalCells(dt: number): void {
    const isIce = this.room.id === 'snow-3';
    const steerLerp = isIce ? 4.4 : 11.5;
    const aimTarget = this.getAimWorldTarget();

    for (const cell of this.localCells) {
      // Gentle mass decay above 120
      if (cell.mass > 120) {
        cell.mass = Math.max(120, cell.mass - (cell.mass - 100) * 0.0018 * dt);
      }
      cell.radius = massToRadius(cell.mass);
      if (cell.mergeTimer > 0) {
        cell.mergeTimer = Math.max(0, cell.mergeTimer - dt);
      }

      // Steer toward aim target
      const dx = aimTarget.x - cell.x;
      const dy = aimTarget.y - cell.y;
      const dist = Math.hypot(dx, dy);
      const maxSpeed = massToSpeed(cell.mass, isIce);

      let desiredVx = 0;
      let desiredVy = 0;
      if (dist > 4) {
        const speedFactor = this.inputMode === 'mouse' ? clamp(dist / Math.max(55, cell.radius * 1.4), 0.12, 1) : 1;
        desiredVx = (dx / dist) * maxSpeed * speedFactor;
        desiredVy = (dy / dist) * maxSpeed * speedFactor;
      }

      const blend = 1 - Math.exp(-steerLerp * dt);
      cell.vx = lerp(cell.vx, desiredVx, blend);
      cell.vy = lerp(cell.vy, desiredVy, blend);

      // Exponential boost decay
      const boostDecay = Math.exp(-4.9 * dt);
      cell.boostVx *= boostDecay;
      cell.boostVy *= boostDecay;

      // Apply blizzard wind (snow-2)
      const totalVx = cell.vx + cell.boostVx + this.blizzardWindX * 0.55;
      const totalVy = cell.vy + cell.boostVy + this.blizzardWindY * 0.55;

      cell.x += totalVx * dt;
      cell.y += totalVy * dt;

      // Arena wall clamp
      const r = cell.radius;
      if (cell.x < r) {
        cell.x = r;
        cell.boostVx = Math.abs(cell.boostVx) * 0.3;
      } else if (cell.x > WORLD_SIZE - r) {
        cell.x = WORLD_SIZE - r;
        cell.boostVx = -Math.abs(cell.boostVx) * 0.3;
      }
      if (cell.y < r) {
        cell.y = r;
        cell.boostVy = Math.abs(cell.boostVy) * 0.3;
      } else if (cell.y > WORLD_SIZE - r) {
        cell.y = WORLD_SIZE - r;
        cell.boostVy = -Math.abs(cell.boostVy) * 0.3;
      }

      // Roll phase & elastic squash-stretch recovery
      const speedMag = Math.hypot(totalVx, totalVy);
      cell.rollPhase += (speedMag * dt) / Math.max(20, r);
      const spring = 1 - Math.exp(-12 * dt);
      cell.scaleX = lerp(cell.scaleX, 1, spring);
      cell.scaleY = lerp(cell.scaleY, 1, spring);
    }

    // Own-cell pairwise separation & merge
    this.resolveOwnCellPairwise(this.localCells, dt, true);
  }

  private resolveOwnCellPairwise(cells: SnowCell[], dt: number, isLocal: boolean): void {
    const count = cells.length;
    if (count < 2) return;

    for (let i = 0; i < cells.length; i++) {
      for (let j = i + 1; j < cells.length; j++) {
        const a = cells[i];
        const b = cells[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy) || 0.001;
        const minDist = a.radius + b.radius;

        const readyToMerge = a.mergeTimer <= 0 && b.mergeTimer <= 0;
        if (readyToMerge) {
          // Pull together smoothly
          const pull = 120 * dt;
          const nx = dx / dist;
          const ny = dy / dist;
          a.x += nx * pull;
          a.y += ny * pull;
          b.x -= nx * pull;
          b.y -= ny * pull;

          const mergeDist = Math.max(a.radius, b.radius) * 0.72;
          if (dist < mergeDist) {
            if (a.mass >= b.mass) {
              a.mass += b.mass;
              a.radius = massToRadius(a.mass);
              a.scaleX = 1.16;
              a.scaleY = 0.86;
              cells.splice(j, 1);
            } else {
              b.mass += a.mass;
              b.radius = massToRadius(b.mass);
              b.scaleX = 1.16;
              b.scaleY = 0.86;
              cells.splice(i, 1);
              i--;
              break;
            }
            if (isLocal) {
              this.spawnShockRing(a.x, a.y, a.radius * 1.1, this.localColor);
            }
            j--;
          }
        } else if (dist < minDist) {
          // Elastic non-overlap push
          const overlap = (minDist - dist) * 0.45;
          const nx = dx / dist;
          const ny = dy / dist;
          a.x = clamp(a.x - nx * overlap, a.radius, WORLD_SIZE - a.radius);
          a.y = clamp(a.y - ny * overlap, a.radius, WORLD_SIZE - a.radius);
          b.x = clamp(b.x + nx * overlap, b.radius, WORLD_SIZE - b.radius);
          b.y = clamp(b.y + ny * overlap, b.radius, WORLD_SIZE - b.radius);
        }
      }
    }
  }

  private updateBots(dt: number): void {
    const isIce = this.room.id === 'snow-3';
    const steerLerp = isIce ? 4.2 : 9.0;

    for (const bot of this.bots) {
      if (!bot.alive) {
        bot.respawnTimer -= dt;
        if (bot.respawnTimer <= 0) {
          const mass = 26 + Math.random() * 28;
          const pos = this.findSafeSpawnPoint(massToRadius(mass));
          bot.alive = true;
          bot.cells = [
            {
              id: bot.nextCellId++,
              x: pos.x,
              y: pos.y,
              vx: 0,
              vy: 0,
              boostVx: 0,
              boostVy: 0,
              mass,
              radius: massToRadius(mass),
              mergeTimer: 0,
              scaleX: 1,
              scaleY: 1,
              rollPhase: 0,
            },
          ];
        }
        continue;
      }

      if (bot.aiSplitCooldown > 0) {
        bot.aiSplitCooldown = Math.max(0, bot.aiSplitCooldown - dt);
      }

      bot.aiDecisionTimer -= dt;
      if (bot.aiDecisionTimer <= 0) {
        bot.aiDecisionTimer = 0.14 + Math.random() * 0.1;
        this.runBotDecision(bot);
      }

      for (const cell of bot.cells) {
        if (cell.mass > 125) {
          cell.mass = Math.max(125, cell.mass - (cell.mass - 100) * 0.0018 * dt);
        }
        cell.radius = massToRadius(cell.mass);
        if (cell.mergeTimer > 0) {
          cell.mergeTimer = Math.max(0, cell.mergeTimer - dt);
        }

        const speed = massToSpeed(cell.mass, isIce) * 0.94;
        const blend = 1 - Math.exp(-steerLerp * dt);
        cell.vx = lerp(cell.vx, bot.aiDirX * speed, blend);
        cell.vy = lerp(cell.vy, bot.aiDirY * speed, blend);

        const boostDecay = Math.exp(-4.9 * dt);
        cell.boostVx *= boostDecay;
        cell.boostVy *= boostDecay;

        const tvx = cell.vx + cell.boostVx + this.blizzardWindX * 0.5;
        const tvy = cell.vy + cell.boostVy + this.blizzardWindY * 0.5;

        cell.x = clamp(cell.x + tvx * dt, cell.radius, WORLD_SIZE - cell.radius);
        cell.y = clamp(cell.y + tvy * dt, cell.radius, WORLD_SIZE - cell.radius);

        cell.rollPhase += (Math.hypot(tvx, tvy) * dt) / Math.max(20, cell.radius);
        const spring = 1 - Math.exp(-12 * dt);
        cell.scaleX = lerp(cell.scaleX, 1, spring);
        cell.scaleY = lerp(cell.scaleY, 1, spring);
      }

      this.resolveOwnCellPairwise(bot.cells, dt, false);
    }
  }

  private runBotDecision(bot: BotPlayer): void {
    if (bot.cells.length === 0) return;
    // Use largest cell as tactical anchor
    let main = bot.cells[0];
    for (const c of bot.cells) {
      if (c.mass > main.mass) main = c;
    }

    let steerX = 0;
    let steerY = 0;
    let threatScore = 0;
    let bestPreyDist = 420;
    let bestPreyX = 0;
    let bestPreyY = 0;
    let bestPreyMass = 0;
    let hasPrey = false;

    const considerCell = (ox: number, oy: number, omass: number, orad: number) => {
      const dx = ox - main.x;
      const dy = oy - main.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 1 || dist > 560) return;

      if (omass >= main.mass * 1.16) {
        const dangerRange = orad + main.radius + 210;
        if (dist < dangerRange) {
          const weight = ((dangerRange - dist) / dangerRange) * 3.8;
          steerX -= (dx / dist) * weight;
          steerY -= (dy / dist) * weight;
          threatScore += weight;
        }
      } else if (main.mass >= omass * 1.24 && dist < bestPreyDist) {
        bestPreyDist = dist;
        bestPreyX = ox;
        bestPreyY = oy;
        bestPreyMass = omass;
        hasPrey = true;
      }
    };

    // Scan local player cells
    if (this.localAlive) {
      for (const lc of this.localCells) {
        considerCell(lc.x, lc.y, lc.mass, lc.radius);
      }
    }
    // Scan remote human peers
    for (const peer of this.remotePeers.values()) {
      if (!peer.alive) continue;
      for (const rc of peer.cells.values()) {
        considerCell(rc.x, rc.y, rc.mass, rc.radius);
      }
    }
    // Scan other bots
    for (const other of this.bots) {
      if (other.id === bot.id || !other.alive) continue;
      for (const oc of other.cells) {
        considerCell(oc.x, oc.y, oc.mass, oc.radius);
      }
    }

    // Avoid frost spikes when big
    if (main.mass >= SPIKE_BASE_MASS * 1.06) {
      for (const spike of this.spikes) {
        if (!spike.active) continue;
        const dx = spike.x - main.x;
        const dy = spike.y - main.y;
        const dist = Math.hypot(dx, dy);
        const safeDist = main.radius + spike.radius + 85;
        if (dist > 1 && dist < safeDist) {
          const w = ((safeDist - dist) / safeDist) * 4.5;
          steerX -= (dx / dist) * w;
          steerY -= (dy / dist) * w;
        }
      }
    }

    if (threatScore < 0.7) {
      if (hasPrey) {
        const dx = bestPreyX - main.x;
        const dy = bestPreyY - main.y;
        const d = Math.hypot(dx, dy) || 1;
        steerX += (dx / d) * 2.2;
        steerY += (dy / d) * 2.2;

        // Opportunistic bot split ambush
        if (
          bot.aiSplitCooldown <= 0 &&
          bot.cells.length < MAX_BOT_CELLS &&
          main.mass >= 58 &&
          main.mass * 0.5 >= bestPreyMass * 1.26 &&
          d > main.radius + 45 &&
          d < 235 &&
          Math.random() < 0.22
        ) {
          this.triggerBotSplit(bot, main, dx / d, dy / d);
          bot.aiSplitCooldown = 7 + Math.random() * 6;
        }
      } else {
        // Seek nearest golden core or ejected mass or pellet
        let targetX = bot.aiWanderX;
        let targetY = bot.aiWanderY;
        let bestValue = 0;

        for (const core of this.goldenCores) {
          if (!core.active) continue;
          const d = Math.hypot(core.x - main.x, core.y - main.y);
          if (d < 520) {
            const val = 180 / (d + 40);
            if (val > bestValue) {
              bestValue = val;
              targetX = core.x;
              targetY = core.y;
            }
          }
        }

        for (const ej of this.ejected) {
          const d = Math.hypot(ej.x - main.x, ej.y - main.y);
          if (d < 340) {
            const val = 60 / (d + 30);
            if (val > bestValue) {
              bestValue = val;
              targetX = ej.x;
              targetY = ej.y;
            }
          }
        }

        if (bestValue === 0) {
          let bestPelletDistSq = 360 * 360;
          for (let i = 0; i < this.pellets.length; i += 2) {
            const p = this.pellets[i];
            if (!p.active) continue;
            const dx = p.x - main.x;
            const dy = p.y - main.y;
            const dSq = dx * dx + dy * dy;
            if (dSq < bestPelletDistSq) {
              bestPelletDistSq = dSq;
              targetX = p.x;
              targetY = p.y;
            }
          }
          if (bestPelletDistSq >= 360 * 360) {
            if (Math.hypot(bot.aiWanderX - main.x, bot.aiWanderY - main.y) < 120) {
              bot.aiWanderX = 240 + Math.random() * (WORLD_SIZE - 480);
              bot.aiWanderY = 240 + Math.random() * (WORLD_SIZE - 480);
            }
          }
        }

        const dx = targetX - main.x;
        const dy = targetY - main.y;
        const d = Math.hypot(dx, dy) || 1;
        steerX += (dx / d) * 1.4;
        steerY += (dy / d) * 1.4;
      }
    }

    // Gentle border avoidance
    const borderMargin = 190;
    if (main.x < borderMargin) steerX += ((borderMargin - main.x) / borderMargin) * 2.2;
    if (main.x > WORLD_SIZE - borderMargin) steerX -= ((main.x - (WORLD_SIZE - borderMargin)) / borderMargin) * 2.2;
    if (main.y < borderMargin) steerY += ((borderMargin - main.y) / borderMargin) * 2.2;
    if (main.y > WORLD_SIZE - borderMargin) steerY -= ((main.y - (WORLD_SIZE - borderMargin)) / borderMargin) * 2.2;

    const len = Math.hypot(steerX, steerY);
    if (len > 0.01) {
      bot.aiDirX = steerX / len;
      bot.aiDirY = steerY / len;
    }
  }

  private triggerBotSplit(bot: BotPlayer, cell: SnowCell, nx: number, ny: number): void {
    const half = cell.mass * 0.5;
    const r = massToRadius(half);
    const mergeSec = clamp(10 + half * 0.025, 10, 20);
    cell.mass = half;
    cell.radius = r;
    cell.mergeTimer = mergeSec;

    bot.cells.push({
      id: bot.nextCellId++,
      x: clamp(cell.x + nx * r * 0.6, r, WORLD_SIZE - r),
      y: clamp(cell.y + ny * r * 0.6, r, WORLD_SIZE - r),
      vx: cell.vx,
      vy: cell.vy,
      boostVx: nx * (620 + r * 2),
      boostVy: ny * (620 + r * 2),
      mass: half,
      radius: r,
      mergeTimer: mergeSec,
      scaleX: 1.22,
      scaleY: 0.8,
      rollPhase: cell.rollPhase,
    });
  }

  private updateRemotePeers(dt: number): void {
    const nowLocal = performance.now();
    const errDecay = Math.exp(-18 * dt);
    const herm: HermiteEvalResult = { pos: 0, vel: 0 };
    const q: SnapshotQueryResult<SnowCellSnap> = {
      mode: 'hold',
      prev: { x: 0, y: 0, vx: 0, vy: 0, mass: 10, sampleMs: 0, arrivalMs: 0 },
      next: { x: 0, y: 0, vx: 0, vy: 0, mass: 10, sampleMs: 0, arrivalMs: 0 },
      u: 0,
      dtSec: 0,
      extrapSec: 0,
    };

    for (const [peerId, peer] of this.remotePeers.entries()) {
      if (nowLocal - peer.lastSeenLocalMs > 7500) {
        this.remotePeers.delete(peerId);
        continue;
      }
      const renderMs = peer.clock.getRenderTimeMs(nowLocal, dt);
      for (const cell of peer.cells.values()) {
        const prevX = cell.x;
        const prevY = cell.y;
        if (cell.buf.query(renderMs, q)) {
          let bx = q.next.x;
          let by = q.next.y;
          let bMass = q.next.mass;
          let isExtrap = false;

          if (q.mode === 'interp') {
            evalClampedHermite(q.prev.x, q.prev.vx, q.next.x, q.next.vx, q.dtSec, q.u, herm);
            bx = clamp(herm.pos, 12, WORLD_SIZE - 12);
            evalClampedHermite(q.prev.y, q.prev.vy, q.next.y, q.next.vy, q.dtSec, q.u, herm);
            by = clamp(herm.pos, 12, WORLD_SIZE - 12);
            bMass = lerp(q.prev.mass, q.next.mass, q.u);
          } else if (q.mode === 'extrap') {
            isExtrap = true;
            evalDampedExtrap(q.next.x, q.next.vx, q.extrapSec, 0.09, 7.5, herm);
            bx = clamp(herm.pos, 12, WORLD_SIZE - 12);
            evalDampedExtrap(q.next.y, q.next.vy, q.extrapSec, 0.09, 7.5, herm);
            by = clamp(herm.pos, 12, WORLD_SIZE - 12);
          } else {
            bx = q.prev.x;
            by = q.prev.y;
            bMass = q.prev.mass;
          }

          if (cell.wasExtrap && !isExtrap) {
            const ex = cell.x - bx;
            const ey = cell.y - by;
            if (Math.hypot(ex, ey) <= 180) {
              cell.errX = ex;
              cell.errY = ey;
            } else {
              cell.errX = 0;
              cell.errY = 0;
            }
          }
          cell.wasExtrap = isExtrap;
          if (Math.abs(cell.errX) > 0.05) cell.errX *= errDecay;
          else cell.errX = 0;
          if (Math.abs(cell.errY) > 0.05) cell.errY *= errDecay;
          else cell.errY = 0;

          cell.x = clamp(bx + cell.errX, 12, WORLD_SIZE - 12);
          cell.y = clamp(by + cell.errY, 12, WORLD_SIZE - 12);
          cell.mass = Math.max(10, bMass);
          cell.radius = massToRadius(cell.mass);
        }
        const moved = Math.hypot(cell.x - prevX, cell.y - prevY);
        cell.rollPhase += moved / Math.max(20, cell.radius);
      }
    }
  }

  private updatePellets(dt: number): void {
    for (const p of this.pellets) {
      if (p.active) {
        if (p.popScale < 1) {
          p.popScale = Math.min(1, p.popScale + dt * 5);
        }
      } else {
        p.respawnTimer -= dt;
        if (p.respawnTimer <= 0) {
          p.respawnCount += 1;
          // Deterministic shifted respawn position so synced clients stay close
          const rng = mulberry32(this.roomSeed ^ (p.id * 73856093) ^ (p.respawnCount * 19349663));
          const margin = 70;
          p.x = margin + rng() * (WORLD_SIZE - margin * 2);
          p.y = margin + rng() * (WORLD_SIZE - margin * 2);
          p.active = true;
          p.popScale = 0.1;
        }
      }
    }
  }

  private updateGoldenCores(dt: number): void {
    const respawnTime = this.room.id === 'snow-3' ? 14 : 26;
    for (const core of this.goldenCores) {
      core.phase += dt * 2.8;
      if (!core.active) {
        core.respawnTimer -= dt;
        if (core.respawnTimer <= 0) {
          core.active = true;
          core.respawnTimer = respawnTime;
          this.spawnShockRing(core.x, core.y, 44, '#facc15');
        }
      }
    }
  }

  private updateEjected(dt: number): void {
    const drag = Math.exp(-(this.room.id === 'snow-3' ? 2.8 : 4.6) * dt);
    for (let i = this.ejected.length - 1; i >= 0; i--) {
      const ej = this.ejected[i];
      ej.age += dt;
      if (ej.age >= ej.maxAge) {
        this.ejected.splice(i, 1);
        continue;
      }
      ej.vx *= drag;
      ej.vy *= drag;
      ej.x += (ej.vx + this.blizzardWindX * 0.7) * dt;
      ej.y += (ej.vy + this.blizzardWindY * 0.7) * dt;

      if (ej.x < ej.radius) {
        ej.x = ej.radius;
        ej.vx = Math.abs(ej.vx) * 0.5;
      } else if (ej.x > WORLD_SIZE - ej.radius) {
        ej.x = WORLD_SIZE - ej.radius;
        ej.vx = -Math.abs(ej.vx) * 0.5;
      }
      if (ej.y < ej.radius) {
        ej.y = ej.radius;
        ej.vy = Math.abs(ej.vy) * 0.5;
      } else if (ej.y > WORLD_SIZE - ej.radius) {
        ej.y = WORLD_SIZE - ej.radius;
        ej.vy = -Math.abs(ej.vy) * 0.5;
      }
    }
  }

  private updateSpikes(dt: number): void {
    const drag = Math.exp(-3.4 * dt);
    for (let i = this.spikes.length - 1; i >= 0; i--) {
      const s = this.spikes[i];
      if (!s.active) {
        if (s.isDynamic) {
          this.spikes.splice(i, 1);
          continue;
        }
        s.respawnTimer -= dt;
        if (s.respawnTimer <= 0) {
          const pos = this.findSafeSpawnPoint(s.radius + 40);
          s.x = pos.x;
          s.y = pos.y;
          s.vx = 0;
          s.vy = 0;
          s.feedCount = 0;
          s.mass = SPIKE_BASE_MASS;
          s.radius = massToRadius(SPIKE_BASE_MASS);
          s.active = true;
          this.spawnShockRing(s.x, s.y, s.radius * 1.4, '#5ef2d6');
        }
        continue;
      }

      s.rotAngle += dt * 0.48;
      if (s.pulse > 0) s.pulse = Math.max(0, s.pulse - dt * 2.5);

      if (Math.abs(s.vx) > 1 || Math.abs(s.vy) > 1) {
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.vx *= drag;
        s.vy *= drag;
        if (s.x < s.radius + 20 || s.x > WORLD_SIZE - s.radius - 20) {
          s.x = clamp(s.x, s.radius + 20, WORLD_SIZE - s.radius - 20);
          s.vx *= -0.5;
        }
        if (s.y < s.radius + 20 || s.y > WORLD_SIZE - s.radius - 20) {
          s.y = clamp(s.y, s.radius + 20, WORLD_SIZE - s.radius - 20);
          s.vy *= -0.5;
        }
      }
    }
  }

  // ============================================================================
  // Collision & Eating Resolution
  // ============================================================================

  private resolveAllInteractions(): void {
    // 1. Pellets eaten by local cells & bots
    for (const p of this.pellets) {
      if (!p.active) continue;
      let consumed = false;

      if (this.localAlive) {
        for (const c of this.localCells) {
          const dx = p.x - c.x;
          const dy = p.y - c.y;
          const eatR = c.radius + p.radius * 0.45;
          if (dx * dx + dy * dy <= eatR * eatR) {
            p.active = false;
            p.respawnTimer = PELLET_RESPAWN_SEC;
            c.mass += p.mass;
            c.radius = massToRadius(c.mass);
            c.scaleX = Math.min(1.12, c.scaleX + 0.045);
            c.scaleY = Math.max(0.88, c.scaleY - 0.045);
            this.spawnBurst(p.x, p.y, p.color, 3, 95);
            if (this.net) {
              this.net.publishEvent({
                t: 'snow_pellet',
                roomId: this.room.id,
                from: this.localId,
                pelletId: p.id,
                ts: Date.now(),
              });
            }
            consumed = true;
            break;
          }
        }
      }
      if (consumed) continue;

      for (const bot of this.bots) {
        if (!bot.alive) continue;
        for (const c of bot.cells) {
          const dx = p.x - c.x;
          const dy = p.y - c.y;
          const eatR = c.radius + p.radius * 0.4;
          if (dx * dx + dy * dy <= eatR * eatR) {
            p.active = false;
            p.respawnTimer = PELLET_RESPAWN_SEC;
            c.mass += p.mass;
            c.radius = massToRadius(c.mass);
            consumed = true;
            break;
          }
        }
        if (consumed) break;
      }
    }

    // 2. Golden Aurora Cores eaten by local cells & bots
    const coreRespawn = this.room.id === 'snow-3' ? 14 : 26;
    for (const core of this.goldenCores) {
      if (!core.active) continue;
      let eaten = false;

      if (this.localAlive) {
        for (const c of this.localCells) {
          const dx = core.x - c.x;
          const dy = core.y - c.y;
          const eatR = c.radius + core.radius * 0.55;
          if (dx * dx + dy * dy <= eatR * eatR) {
            core.active = false;
            core.respawnTimer = coreRespawn;
            c.mass += core.mass;
            c.radius = massToRadius(c.mass);
            c.scaleX = 1.24;
            c.scaleY = 0.78;
            this.spawnBurst(core.x, core.y, '#facc15', 18, 250);
            this.spawnShockRing(core.x, core.y, c.radius * 1.5, '#facc15');
            this.addShake(0.16, 4.5);
            this.addPopup(core.x, core.y - 16, `AURORA CORE +${core.mass}`, '#facc15', 1.18);
            eaten = true;
            break;
          }
        }
      }
      if (eaten) continue;

      for (const bot of this.bots) {
        if (!bot.alive) continue;
        for (const c of bot.cells) {
          const dx = core.x - c.x;
          const dy = core.y - c.y;
          const eatR = c.radius + core.radius * 0.5;
          if (dx * dx + dy * dy <= eatR * eatR) {
            core.active = false;
            core.respawnTimer = coreRespawn;
            c.mass += core.mass;
            c.radius = massToRadius(c.mass);
            this.spawnBurst(core.x, core.y, '#facc15', 12, 190);
            eaten = true;
            break;
          }
        }
        if (eaten) break;
      }
    }

    // 3. Ejected snowballs feeding Frost Spikes OR being eaten by cells
    for (let i = this.ejected.length - 1; i >= 0; i--) {
      const ej = this.ejected[i];
      let removed = false;

      // 3a. Feed Frost Spike
      for (const spike of this.spikes) {
        if (!spike.active) continue;
        const dx = ej.x - spike.x;
        const dy = ej.y - spike.y;
        const hitR = spike.radius + ej.radius * 0.5;
        if (dx * dx + dy * dy <= hitR * hitR) {
          spike.feedCount += 1;
          spike.pulse = 1;
          const vLen = Math.hypot(ej.vx, ej.vy);
          if (vLen > 12) {
            spike.lastFeedDirX = ej.vx / vLen;
            spike.lastFeedDirY = ej.vy / vLen;
          }
          spike.radius = massToRadius(SPIKE_BASE_MASS + spike.feedCount * 7);
          this.spawnBurst(ej.x, ej.y, '#5ef2d6', 6, 140);

          if (spike.feedCount >= SPIKE_FEED_THRESHOLD) {
            spike.feedCount = 0;
            spike.radius = massToRadius(SPIKE_BASE_MASS);
            if (this.spikes.length < 30) {
              const dirX = spike.lastFeedDirX;
              const dirY = spike.lastFeedDirY;
              this.spikes.push({
                id: this.nextSpikeId++,
                x: clamp(spike.x + dirX * (spike.radius * 1.1), 80, WORLD_SIZE - 80),
                y: clamp(spike.y + dirY * (spike.radius * 1.1), 80, WORLD_SIZE - 80),
                vx: dirX * 700,
                vy: dirY * 700,
                mass: SPIKE_BASE_MASS,
                radius: massToRadius(SPIKE_BASE_MASS),
                active: true,
                respawnTimer: 0,
                feedCount: 0,
                lastFeedDirX: dirX,
                lastFeedDirY: dirY,
                rotAngle: 0,
                pulse: 1,
                isDynamic: true,
              });
              this.spawnShockRing(spike.x, spike.y, spike.radius * 1.9, '#5ef2d6');
              this.addPopup(spike.x, spike.y - 22, 'SPIKE LAUNCHED!', '#5ef2d6', 1.05);
            }
          }

          this.ejected.splice(i, 1);
          removed = true;
          break;
        }
      }
      if (removed) continue;

      // 3b. Eaten by local cells (allow eating own ejected snow after 0.35s so feeding other split cells works!)
      if (this.localAlive) {
        for (const c of this.localCells) {
          if (ej.ownerId === this.localId && ej.age < 0.35) continue;
          const dx = ej.x - c.x;
          const dy = ej.y - c.y;
          const eatR = c.radius + ej.radius * 0.4;
          if (dx * dx + dy * dy <= eatR * eatR) {
            c.mass += ej.mass;
            c.radius = massToRadius(c.mass);
            c.scaleX = 1.1;
            c.scaleY = 0.91;
            this.ejected.splice(i, 1);
            removed = true;
            break;
          }
        }
      }
      if (removed) continue;

      // 3c. Eaten by bots
      for (const bot of this.bots) {
        if (!bot.alive) continue;
        for (const c of bot.cells) {
          if (ej.ownerId === bot.id && ej.age < 0.35) continue;
          const dx = ej.x - c.x;
          const dy = ej.y - c.y;
          const eatR = c.radius + ej.radius * 0.35;
          if (dx * dx + dy * dy <= eatR * eatR) {
            c.mass += ej.mass;
            c.radius = massToRadius(c.mass);
            this.ejected.splice(i, 1);
            removed = true;
            break;
          }
        }
        if (removed) break;
      }
    }

    // 4. Frost Spikes shattering big snowballs
    for (const spike of this.spikes) {
      if (!spike.active) continue;
      let popped = false;

      if (this.localAlive) {
        for (let ci = 0; ci < this.localCells.length; ci++) {
          const c = this.localCells[ci];
          if (c.mass < spike.mass * 1.12) continue;
          const dx = spike.x - c.x;
          const dy = spike.y - c.y;
          const triggerDist = Math.max(24, c.radius - spike.radius * 0.25);
          if (dx * dx + dy * dy <= triggerDist * triggerDist) {
            spike.active = false;
            spike.respawnTimer = SPIKE_RESPAWN_SEC;
            this.shatterCellOnSpike(
              this.localCells,
              ci,
              MAX_LOCAL_CELLS,
              () => this.nextLocalCellId++,
              this.localColor,
              spike,
              true,
            );
            this.publishLocalNetState();
            popped = true;
            break;
          }
        }
      }
      if (popped) continue;

      for (const bot of this.bots) {
        if (!bot.alive) continue;
        for (let ci = 0; ci < bot.cells.length; ci++) {
          const c = bot.cells[ci];
          if (c.mass < spike.mass * 1.12) continue;
          const dx = spike.x - c.x;
          const dy = spike.y - c.y;
          const triggerDist = Math.max(24, c.radius - spike.radius * 0.25);
          if (dx * dx + dy * dy <= triggerDist * triggerDist) {
            spike.active = false;
            spike.respawnTimer = SPIKE_RESPAWN_SEC;
            this.shatterCellOnSpike(
              bot.cells,
              ci,
              MAX_BOT_CELLS,
              () => bot.nextCellId++,
              bot.color,
              spike,
              false,
            );
            popped = true;
            break;
          }
        }
        if (popped) break;
      }
    }

    // 5. Local Player vs Remote Human Peers (MQTT Sync!)
    if (this.localAlive) {
      for (const peer of this.remotePeers.values()) {
        if (!peer.alive) continue;
        for (const rc of [...peer.cells.values()]) {
          const eatenKey = `${peer.id}:${rc.id}`;
          if (this.recentEatenRemote.has(eatenKey)) continue;

          for (const lc of this.localCells) {
            const dx = rc.x - lc.x;
            const dy = rc.y - lc.y;
            const distSq = dx * dx + dy * dy;
            if (canCellEat(lc.mass, lc.radius, rc.mass, rc.radius, distSq)) {
              const gained = rc.mass * 0.88;
              lc.mass += gained;
              lc.radius = massToRadius(lc.mass);
              lc.scaleX = 1.24;
              lc.scaleY = 0.78;

              peer.cells.delete(rc.id);
              this.recentEatenRemote.set(eatenKey, Date.now() + 1800);
              this.spawnBurst(rc.x, rc.y, peer.color, 16, 250);
              this.spawnShockRing(rc.x, rc.y, rc.radius * 1.5, this.localColor);
              this.addShake(0.18, 5.5);

              const fullElim = peer.cells.size === 0;
              if (fullElim) {
                this.localKills += 1;
                this.localStreak += 1;
                this.pushKillFeed(`${this.playerName} >> ${peer.name} [LIVE]`);
                this.addPopup(rc.x, rc.y - 16, `DEVOURED ${peer.name} +${Math.round(gained)}`, '#35e07b', 1.2);
              } else {
                this.addPopup(rc.x, rc.y - 12, `+${Math.round(gained)}`, '#2ee6d6', 1.0);
              }

              if (this.net) {
                this.net.publishEvent({
                  t: 'snow_eat',
                  roomId: this.room.id,
                  from: this.localId,
                  fromName: this.playerName,
                  victimId: peer.id,
                  victimName: peer.name,
                  victimCellId: rc.id,
                  gainedMass: Math.round(gained),
                  ts: Date.now(),
                });
              }
              this.publishLocalNetState();
              this.emitHudSnapshot(true);
              break;
            }
          }
        }
      }
    }

    // 6. Local Player vs Bots
    if (this.localAlive) {
      for (const bot of this.bots) {
        if (!bot.alive) continue;
        for (let bi = bot.cells.length - 1; bi >= 0; bi--) {
          const bc = bot.cells[bi];
          let botCellEaten = false;

          for (let li = this.localCells.length - 1; li >= 0; li--) {
            const lc = this.localCells[li];
            const dx = bc.x - lc.x;
            const dy = bc.y - lc.y;
            const distSq = dx * dx + dy * dy;

            if (canCellEat(lc.mass, lc.radius, bc.mass, bc.radius, distSq)) {
              const gained = bc.mass * 0.88;
              lc.mass += gained;
              lc.radius = massToRadius(lc.mass);
              lc.scaleX = 1.22;
              lc.scaleY = 0.8;

              bot.cells.splice(bi, 1);
              botCellEaten = true;
              this.spawnBurst(bc.x, bc.y, bot.color, 14, 230);
              this.spawnShockRing(bc.x, bc.y, bc.radius * 1.4, this.localColor);
              this.addShake(0.14, 4.2);

              if (bot.cells.length === 0) {
                bot.alive = false;
                bot.respawnTimer = 3.0;
                this.localKills += 1;
                this.localStreak += 1;
                this.pushKillFeed(`${this.playerName} >> ${bot.name} (+${Math.round(gained)})`);
                const label = this.localStreak >= 3
                  ? `${this.localStreak}x STREAK +${Math.round(gained)}`
                  : `+${Math.round(gained)} ELIMINATED`;
                this.addPopup(bc.x, bc.y - 16, label, '#2ee6d6', 1.15);
              } else {
                this.addPopup(bc.x, bc.y - 12, `+${Math.round(gained)}`, '#7ef7d4', 0.96);
              }
              break;
            }

            if (canCellEat(bc.mass, bc.radius, lc.mass, lc.radius, distSq)) {
              const gained = lc.mass * 0.88;
              bc.mass += gained;
              bc.radius = massToRadius(bc.mass);
              bc.scaleX = 1.2;
              bc.scaleY = 0.82;

              this.localCells.splice(li, 1);
              this.spawnBurst(lc.x, lc.y, this.localColor, 15, 240);
              this.spawnShockRing(lc.x, lc.y, lc.radius * 1.5, '#ff6b8b');
              this.addShake(0.24, 7.5);
              this.addPopup(lc.x, lc.y - 14, `EATEN BY ${bot.name}`, '#ff6b8b', 1.12);

              if (this.localCells.length === 0) {
                this.localAlive = false;
                this.localRespawnTimer = RESPAWN_DELAY_SEC;
                this.localDeaths += 1;
                this.localStreak = 0;
                bot.kills += 1;
                this.pushKillFeed(`${bot.name} >> ${this.playerName}`);
                this.publishLocalNetState();
                this.emitHudSnapshot(true);
              }
            }
          }

          if (botCellEaten) continue;
        }
      }
    }

    // 7. Bot vs Bot combat
    for (let i = 0; i < this.bots.length; i++) {
      const botA = this.bots[i];
      if (!botA.alive) continue;
      for (let j = i + 1; j < this.bots.length; j++) {
        const botB = this.bots[j];
        if (!botB.alive) continue;

        for (let ai = botA.cells.length - 1; ai >= 0; ai--) {
          const ca = botA.cells[ai];
          for (let bi = botB.cells.length - 1; bi >= 0; bi--) {
            const cb = botB.cells[bi];
            const dx = cb.x - ca.x;
            const dy = cb.y - ca.y;
            const distSq = dx * dx + dy * dy;

            if (canCellEat(ca.mass, ca.radius, cb.mass, cb.radius, distSq)) {
              ca.mass += cb.mass * 0.85;
              ca.radius = massToRadius(ca.mass);
              botB.cells.splice(bi, 1);
              this.spawnBurst(cb.x, cb.y, botB.color, 8, 160);
              if (botB.cells.length === 0) {
                botB.alive = false;
                botB.respawnTimer = 3.2;
                botA.kills += 1;
              }
            } else if (canCellEat(cb.mass, cb.radius, ca.mass, ca.radius, distSq)) {
              cb.mass += ca.mass * 0.85;
              cb.radius = massToRadius(cb.mass);
              botA.cells.splice(ai, 1);
              this.spawnBurst(ca.x, ca.y, botA.color, 8, 160);
              if (botA.cells.length === 0) {
                botA.alive = false;
                botA.respawnTimer = 3.2;
                botB.kills += 1;
              }
              break;
            }
          }
        }
      }
    }
  }

  // ============================================================================
  // Leaderboard, Match End & Camera
  // ============================================================================

  private getBotTotalMass(bot: BotPlayer): number {
    if (!bot.alive) return 0;
    let m = 0;
    for (const c of bot.cells) m += c.mass;
    return m;
  }

  private getPeerTotalMass(peer: RemotePeerVisual): number {
    if (!peer.alive) return 0;
    let m = 0;
    for (const c of peer.cells.values()) m += c.mass;
    return m > 0 ? m : peer.totalMass;
  }

  private updateLeaderboard(): void {
    const entries: ArcadeLeaderboardEntry[] = [];

    entries.push({
      id: this.localId,
      name: this.playerName,
      score: Math.round(this.getLocalTotalMass()),
      isLocal: true,
      isHuman: true,
      color: this.localColor,
    });

    for (const peer of this.remotePeers.values()) {
      entries.push({
        id: peer.id,
        name: peer.name,
        score: Math.round(this.getPeerTotalMass(peer)),
        isLocal: false,
        isHuman: true,
        color: peer.color,
      });
    }

    for (const bot of this.bots) {
      entries.push({
        id: bot.id,
        name: bot.name,
        score: Math.round(this.getBotTotalMass(bot)),
        isLocal: false,
        isHuman: false,
        color: bot.color,
      });
    }

    entries.sort((a, b) => b.score - a.score || (a.isLocal ? -1 : 1));
    this.cachedTotalCompetitors = entries.length;
    this.leaderOwnerId = entries[0]?.score > 0 ? entries[0].id : '';

    const localIdx = entries.findIndex((e) => e.isLocal);
    this.cachedRank = localIdx >= 0 ? localIdx + 1 : entries.length;
    this.cachedLeaderboard = entries.slice(0, 5);
  }

  private getTopRivalMass(): number {
    for (const e of this.cachedLeaderboard) {
      if (!e.isLocal) return e.score;
    }
    return 0;
  }

  private finishMatch(reachedTarget: boolean): void {
    if (this.matchOver) return;
    this.matchOver = true;
    this.updateLeaderboard();

    const finalMass = Math.round(this.getLocalTotalMass());
    const topRival = this.getTopRivalMass();
    const won = reachedTarget || this.cachedRank === 1;

    const baseCoins = won
      ? this.room.rewardCoins
      : this.cachedRank <= 3
        ? Math.round(this.room.rewardCoins * 0.65)
        : Math.round(this.room.rewardCoins * 0.35);
    const coinsEarned = Math.max(25, baseCoins + this.localKills * 14);

    const summaryZh = won
      ? `登顶第 #1 名！最终质量 ${finalMass}（峰值 ${Math.round(this.localPeakMass)}），吞噬淘汰 ${this.localKills} 名对手！`
      : `最终排名 #${this.cachedRank}/${this.cachedTotalCompetitors}，质量 ${finalMass}（峰值 ${Math.round(this.localPeakMass)}），吞噬 ${this.localKills} 次。`;
    const summaryEn = won
      ? `Finished Rank #1! Final Mass ${finalMass} (Peak ${Math.round(this.localPeakMass)}) with ${this.localKills} eliminations!`
      : `Finished Rank #${this.cachedRank}/${this.cachedTotalCompetitors} · Mass ${finalMass} (Peak ${Math.round(this.localPeakMass)}) · ${this.localKills} KOs.`;

    this.matchResult = {
      gameId: 'snowball',
      roomId: this.room.id,
      won,
      playerScore: finalMass,
      enemyScore: topRival,
      kills: this.localKills,
      deaths: this.localDeaths,
      coinsEarned,
      summaryZh,
      summaryEn,
    };

    this.emitHudSnapshot(true);
    this.callbacks.onMatchEnd?.(this.matchResult);
  }

  private updateCamera(dt: number): void {
    const centroid = this.getLocalCentroid();
    const follow = 1 - Math.exp(-7.5 * dt);
    this.camX = lerp(this.camX, centroid.x, follow);
    this.camY = lerp(this.camY, centroid.y, follow);

    // Dynamic zoom out as mass grows or split cells spread out
    const totalMass = Math.max(START_MASS, this.getLocalTotalMass());
    let spread = 0;
    for (const c of this.localCells) {
      const d = Math.hypot(c.x - centroid.x, c.y - centroid.y) + c.radius;
      if (d > spread) spread = d;
    }

    const viewportRef = Math.min(this.viewW, this.viewH);
    const baseFit = clamp(viewportRef / 660, 0.58, 1.15);
    const massFactor = 1 / Math.pow(totalMass / START_MASS, 0.23);
    const spreadFactor = spread > 120 ? clamp(240 / (spread + 120), 0.56, 1) : 1;
    const targetZoom = clamp(baseFit * massFactor * spreadFactor * 1.08, 0.36, 1.18);

    this.camZoom = lerp(this.camZoom, targetZoom, 1 - Math.exp(-3.8 * dt));
  }

  // ============================================================================
  // FX & Helpers
  // ============================================================================

  private updateAmbientFlakes(dt: number): void {
    const windX = this.room.id === 'snow-2' ? this.blizzardWindX * 2.4 : 0;
    const w = Math.max(this.viewW, 640);
    const h = Math.max(this.viewH, 400);
    for (const f of this.ambientFlakes) {
      f.phase += dt * 1.6;
      f.x += (f.driftX + Math.sin(f.phase) * 14 + windX) * dt;
      f.y += f.speedY * dt;
      if (f.y > h + 8) {
        f.y = -8;
        f.x = Math.random() * w;
      }
      if (f.x < -12) f.x = w + 12;
      if (f.x > w + 12) f.x = -12;
    }
  }

  private updateParticlesAndPopups(dt: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      if (p.kind === 'ring') {
        p.radius += p.vx * dt;
      } else {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        const drag = Math.exp(-4.2 * dt);
        p.vx *= drag;
        p.vy *= drag;
      }
    }

    for (let i = this.popups.length - 1; i >= 0; i--) {
      const pop = this.popups[i];
      pop.life -= dt;
      if (pop.life <= 0) {
        this.popups.splice(i, 1);
        continue;
      }
      pop.y += pop.vy * dt;
      pop.vy *= Math.exp(-2.2 * dt);
    }
  }

  private spawnBurst(x: number, y: number, color: string, count: number, speed: number): void {
    for (let i = 0; i < count; i++) {
      if (this.particles.length >= MAX_PARTICLES) {
        this.particles.shift();
      }
      const angle = Math.random() * Math.PI * 2;
      const spd = speed * (0.35 + Math.random() * 0.75);
      const maxLife = 0.28 + Math.random() * 0.34;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * spd,
        vy: Math.sin(angle) * spd,
        radius: 2.2 + Math.random() * 3.8,
        color: i % 3 === 0 ? '#ffffff' : color,
        alpha: 0.92,
        life: maxLife,
        maxLife,
        kind: i % 2 === 0 ? 'shard' : 'spark',
      });
    }
  }

  private spawnShockRing(x: number, y: number, startRadius: number, color: string): void {
    if (this.particles.length >= MAX_PARTICLES) {
      this.particles.shift();
    }
    this.particles.push({
      x,
      y,
      vx: 145, // expansion speed
      vy: 0,
      radius: Math.max(12, startRadius * 0.5),
      color,
      alpha: 0.85,
      life: 0.36,
      maxLife: 0.36,
      kind: 'ring',
    });
  }

  private addPopup(x: number, y: number, text: string, color: string, scale = 1): void {
    if (this.popups.length > 14) {
      this.popups.shift();
    }
    this.popups.push({
      x,
      y,
      vy: -56,
      text,
      color,
      scale,
      life: 1.05,
      maxLife: 1.05,
    });
  }

  private addShake(duration: number, strength: number): void {
    this.shakeTime = Math.max(this.shakeTime, duration);
    this.shakeStrength = Math.max(this.shakeStrength, strength);
  }

  private pushKillFeed(line: string): void {
    this.killFeed.unshift(line);
    if (this.killFeed.length > 4) {
      this.killFeed.length = 4;
    }
  }

  private emitHudSnapshot(force: boolean): void {
    if (!this.callbacks.onHudUpdate) return;
    if (force || !this.destroyed) {
      this.callbacks.onHudUpdate(this.getHudSnapshot());
    }
  }

  // ============================================================================
  // High-Craft 2D Canvas Rendering (Zero Emoji, Crisp Vector Art)
  // ============================================================================

  private render(): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // 1. Background fill per room theme
    this.renderBackgroundBase(ctx);

    // Camera transform with micro screen-shake
    let shakeX = 0;
    let shakeY = 0;
    if (this.shakeTime > 0) {
      const mag = this.shakeStrength * (this.shakeTime / 0.32);
      shakeX = (Math.random() - 0.5) * mag * 2;
      shakeY = (Math.random() - 0.5) * mag * 2;
    }

    ctx.save();
    ctx.translate(this.viewW * 0.5 + shakeX, this.viewH * 0.5 + shakeY);
    ctx.scale(this.camZoom, this.camZoom);
    ctx.translate(-this.camX, -this.camY);

    const halfViewW = (this.viewW * 0.5) / this.camZoom + 120;
    const halfViewH = (this.viewH * 0.5) / this.camZoom + 120;
    const minVisX = this.camX - halfViewW;
    const maxVisX = this.camX + halfViewW;
    const minVisY = this.camY - halfViewH;
    const maxVisY = this.camY + halfViewH;

    // 2. Arena floor grid & boundary
    this.renderArenaFloor(ctx, minVisX, maxVisX, minVisY, maxVisY);

    // 3. Pellets (culled)
    this.renderPellets(ctx, minVisX, maxVisX, minVisY, maxVisY);

    // 4. Golden Aurora Cores
    this.renderGoldenCores(ctx, minVisX, maxVisX, minVisY, maxVisY);

    // 5. Ejected Snowballs
    this.renderEjected(ctx, minVisX, maxVisX, minVisY, maxVisY);

    // 6. All Snowball Cells sorted small -> large so big predators visually loom over prey
    this.renderAllCells(ctx, minVisX, maxVisX, minVisY, maxVisY);

    // 7. Frost Spikes (drawn above small hiding cells, below huge cells or with crisp translucent ring)
    this.renderFrostSpikes(ctx, minVisX, maxVisX, minVisY, maxVisY);

    // 8. World Particles & Floating Popups
    this.renderParticles(ctx, minVisX, maxVisX, minVisY, maxVisY);
    this.renderPopups(ctx);

    ctx.restore();

    // 9. Screen-space Blizzard Streaks & Ambient Snowflakes
    this.renderScreenWeather(ctx);

    // 10. Crisp Tactical Minimap Radar (bottom-left)
    this.renderMinimap(ctx);

    // 11. Local Respawn Banner (only while respawning)
    if (!this.localAlive && !this.matchOver) {
      this.renderRespawnBanner(ctx);
    }

    ctx.restore();
  }

  private renderBackgroundBase(ctx: CanvasRenderingContext2D): void {
    if (this.room.id === 'snow-3') {
      ctx.fillStyle = '#081320';
      ctx.fillRect(0, 0, this.viewW, this.viewH);
      // Sweeping translucent aurora ribbons
      const t = this.elapsedSec * 0.35;
      const grad = ctx.createLinearGradient(0, 0, this.viewW, this.viewH);
      grad.addColorStop(0, 'rgba(46, 230, 214, 0.08)');
      grad.addColorStop(0.45 + Math.sin(t) * 0.12, 'rgba(86, 194, 255, 0.07)');
      grad.addColorStop(0.8, 'rgba(167, 139, 250, 0.09)');
      grad.addColorStop(1, 'rgba(8, 19, 32, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, this.viewW, this.viewH);
    } else if (this.room.id === 'snow-2') {
      ctx.fillStyle = '#0a1822';
      ctx.fillRect(0, 0, this.viewW, this.viewH);
    } else {
      ctx.fillStyle = '#0c1928';
      ctx.fillRect(0, 0, this.viewW, this.viewH);
    }
  }

  private renderArenaFloor(
    ctx: CanvasRenderingContext2D,
    minX: number,
    maxX: number,
    minY: number,
    maxY: number,
  ): void {
    // Subtle dark void outside arena bounds
    ctx.fillStyle = this.room.id === 'snow-3' ? '#0b1b2e' : this.room.id === 'snow-2' ? '#0e202c' : '#102235';
    ctx.fillRect(0, 0, WORLD_SIZE, WORLD_SIZE);

    // Fine tactical frost grid
    const gridSize = 100;
    const startX = Math.max(0, Math.floor(minX / gridSize) * gridSize);
    const endX = Math.min(WORLD_SIZE, Math.ceil(maxX / gridSize) * gridSize);
    const startY = Math.max(0, Math.floor(minY / gridSize) * gridSize);
    const endY = Math.min(WORLD_SIZE, Math.ceil(maxY / gridSize) * gridSize);

    ctx.strokeStyle =
      this.room.id === 'snow-3'
        ? 'rgba(126, 247, 212, 0.075)'
        : this.room.id === 'snow-2'
          ? 'rgba(94, 242, 214, 0.065)'
          : 'rgba(148, 210, 245, 0.075)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = startX; x <= endX; x += gridSize) {
      ctx.moveTo(x, startY);
      ctx.lineTo(x, endY);
    }
    for (let y = startY; y <= endY; y += gridSize) {
      ctx.moveTo(startX, y);
      ctx.lineTo(endX, y);
    }
    ctx.stroke();

    // Subtle sector rings around center
    ctx.strokeStyle = 'rgba(46, 230, 214, 0.1)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(WORLD_HALF, WORLD_HALF, 220, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(WORLD_HALF, WORLD_HALF, 620, 0, Math.PI * 2);
    ctx.stroke();

    // Arena crisp glowing boundary
    ctx.strokeStyle = this.room.accentHex || '#2ee6d6';
    ctx.lineWidth = 6;
    ctx.strokeRect(0, 0, WORLD_SIZE, WORLD_SIZE);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(8, 8, WORLD_SIZE - 16, WORLD_SIZE - 16);
  }

  private renderPellets(
    ctx: CanvasRenderingContext2D,
    minX: number,
    maxX: number,
    minY: number,
    maxY: number,
  ): void {
    const t = this.elapsedSec;
    for (const p of this.pellets) {
      if (!p.active) continue;
      if (p.x < minX || p.x > maxX || p.y < minY || p.y > maxY) continue;

      const pulse = 1 + Math.sin(t * 3 + p.phase) * 0.09;
      const r = p.radius * p.popScale * pulse;

      ctx.fillStyle = p.color;
      ctx.beginPath();
      if (p.shape === 0) {
        // Faceted ice diamond
        ctx.moveTo(p.x, p.y - r * 1.15);
        ctx.lineTo(p.x + r * 0.92, p.y);
        ctx.lineTo(p.x, p.y + r * 1.15);
        ctx.lineTo(p.x - r * 0.92, p.y);
        ctx.closePath();
      } else if (p.shape === 1) {
        // Hex snow crystal
        for (let k = 0; k < 6; k++) {
          const a = (k * Math.PI) / 3 + p.phase * 0.2;
          const px = p.x + Math.cos(a) * r;
          const py = p.y + Math.sin(a) * r;
          if (k === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
      } else {
        // Round frost orb
        ctx.arc(p.x, p.y, r * 0.9, 0, Math.PI * 2);
      }
      ctx.fill();

      // Tiny crisp specular dot
      ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.beginPath();
      ctx.arc(p.x - r * 0.24, p.y - r * 0.24, Math.max(1.2, r * 0.26), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private renderGoldenCores(
    ctx: CanvasRenderingContext2D,
    minX: number,
    maxX: number,
    minY: number,
    maxY: number,
  ): void {
    for (const core of this.goldenCores) {
      if (core.x < minX || core.x > maxX || core.y < minY || core.y > maxY) continue;

      // Subtle shrine ring even while respawning
      ctx.save();
      ctx.strokeStyle = core.active ? 'rgba(250, 204, 21, 0.45)' : 'rgba(250, 204, 21, 0.14)';
      ctx.lineWidth = 2;
      const ringR = core.radius * (1.7 + Math.sin(core.phase) * 0.22);
      ctx.beginPath();
      ctx.arc(core.x, core.y, ringR, 0, Math.PI * 2);
      ctx.stroke();

      if (core.active) {
        const g = ctx.createRadialGradient(core.x, core.y, 2, core.x, core.y, core.radius * 2.2);
        g.addColorStop(0, 'rgba(254, 240, 138, 0.55)');
        g.addColorStop(1, 'rgba(250, 204, 21, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(core.x, core.y, core.radius * 2.2, 0, Math.PI * 2);
        ctx.fill();

        // Rotating 8-point faceted golden core
        ctx.translate(core.x, core.y);
        ctx.rotate(core.phase * 0.55);
        ctx.fillStyle = '#facc15';
        ctx.strokeStyle = '#fef9c3';
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (let k = 0; k < 8; k++) {
          const a = (k * Math.PI) / 4;
          const rad = k % 2 === 0 ? core.radius * 1.18 : core.radius * 0.68;
          const px = Math.cos(a) * rad;
          const py = Math.sin(a) * rad;
          if (k === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Inner white crystal core
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(0, 0, core.radius * 0.35, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  private renderEjected(
    ctx: CanvasRenderingContext2D,
    minX: number,
    maxX: number,
    minY: number,
    maxY: number,
  ): void {
    for (const ej of this.ejected) {
      if (ej.x < minX || ej.x > maxX || ej.y < minY || ej.y > maxY) continue;
      ctx.save();
      ctx.fillStyle = ej.color;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(ej.x, ej.y, ej.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.beginPath();
      ctx.arc(ej.x - ej.radius * 0.28, ej.y - ej.radius * 0.28, ej.radius * 0.32, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  private renderAllCells(
    ctx: CanvasRenderingContext2D,
    minX: number,
    maxX: number,
    minY: number,
    maxY: number,
  ): void {
    const list = this.renderCellScratch;
    list.length = 0;

    // Identify leader's single biggest cell for the geometric crown
    const pushGroup = (
      ownerId: string,
      ownerName: string,
      color: string,
      kind: 'local' | 'human' | 'bot',
      cells: Array<{ x: number; y: number; radius: number; mass: number; scaleX: number; scaleY: number; rollPhase: number }>,
    ) => {
      let maxIdx = -1;
      let maxM = -1;
      if (ownerId === this.leaderOwnerId) {
        for (let i = 0; i < cells.length; i++) {
          if (cells[i].mass > maxM) {
            maxM = cells[i].mass;
            maxIdx = i;
          }
        }
      }
      for (let i = 0; i < cells.length; i++) {
        const c = cells[i];
        if (c.x + c.radius < minX || c.x - c.radius > maxX || c.y + c.radius < minY || c.y - c.radius > maxY) {
          continue;
        }
        list.push({
          ownerId,
          ownerName,
          color,
          kind,
          x: c.x,
          y: c.y,
          radius: c.radius,
          mass: c.mass,
          scaleX: c.scaleX,
          scaleY: c.scaleY,
          rollPhase: c.rollPhase,
          isLeaderBiggest: i === maxIdx,
        });
      }
    };

    if (this.localAlive) {
      pushGroup(this.localId, this.playerName, this.localColor, 'local', this.localCells);
    }

    for (const bot of this.bots) {
      if (!bot.alive) continue;
      pushGroup(bot.id, bot.name, bot.color, 'bot', bot.cells);
    }

    for (const peer of this.remotePeers.values()) {
      if (!peer.alive || peer.cells.size === 0) continue;
      const peerCells: Array<{ x: number; y: number; radius: number; mass: number; scaleX: number; scaleY: number; rollPhase: number }> = [];
      for (const rc of peer.cells.values()) {
        peerCells.push({
          x: rc.x,
          y: rc.y,
          radius: rc.radius,
          mass: rc.mass,
          scaleX: 1,
          scaleY: 1,
          rollPhase: rc.rollPhase,
        });
      }
      pushGroup(peer.id, peer.name, peer.color, 'human', peerCells);
    }

    list.sort((a, b) => a.mass - b.mass);

    for (const cell of list) {
      this.drawSnowballCell(ctx, cell);
    }
  }

  private drawSnowballCell(ctx: CanvasRenderingContext2D, cell: RenderableCell): void {
    const r = cell.radius;

    ctx.save();
    ctx.translate(cell.x, cell.y);

    // 1. Soft elliptical ground shadow
    ctx.fillStyle = 'rgba(2, 8, 18, 0.42)';
    ctx.beginPath();
    ctx.ellipse(r * 0.08, r * 0.16, r * 0.96, r * 0.88, 0, 0, Math.PI * 2);
    ctx.fill();

    // 2. Elastic squash & stretch body
    ctx.save();
    ctx.scale(cell.scaleX, cell.scaleY);

    // 3D frosted radial gradient
    const grad = ctx.createRadialGradient(-r * 0.3, -r * 0.32, r * 0.08, 0, 0, r);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.28, mixWithWhite(cell.color, 0.58));
    grad.addColorStop(0.75, cell.color);
    grad.addColorStop(1, darkenHex(cell.color, 0.36));

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();

    // Subtle rotating snow-grain swirl arcs
    ctx.save();
    ctx.rotate(cell.rollPhase * 0.45);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = Math.max(1.5, r * 0.045);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.62, 0.2, 1.35);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.42, 3.2, 4.4);
    ctx.stroke();
    ctx.restore();

    // Outer perimeter ring (distinguishes Local, Online Human LIVE, and AI Bot)
    if (cell.kind === 'local') {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(3, r * 0.075);
      ctx.beginPath();
      ctx.arc(0, 0, r - ctx.lineWidth * 0.4, 0, Math.PI * 2);
      ctx.stroke();

      // Subtle directional aim chevron around local snowball
      const aimAngle = Math.atan2(this.lastAimDirY, this.lastAimDirX);
      ctx.save();
      ctx.rotate(aimAngle);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
      const tip = r + 10;
      ctx.beginPath();
      ctx.moveTo(tip, 0);
      ctx.lineTo(tip - 7, -5);
      ctx.lineTo(tip - 7, 5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    } else if (cell.kind === 'human') {
      // High-visibility live player emerald/neon solid ring
      ctx.strokeStyle = '#35e07b';
      ctx.lineWidth = Math.max(3.5, r * 0.085);
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      ctx.strokeStyle = hexToRgba(darkenHex(cell.color, 0.45), 0.9);
      ctx.lineWidth = Math.max(2, r * 0.055);
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Crisp top-left ice highlight crescent
    ctx.fillStyle = 'rgba(255, 255, 255, 0.34)';
    ctx.beginPath();
    ctx.ellipse(-r * 0.32, -r * 0.35, r * 0.28, r * 0.14, -0.65, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore(); // end squash-stretch

    // 3. Geometric Crown for #1 Leader (pure Canvas polygon, zero emoji!)
    if (cell.isLeaderBiggest) {
      this.drawLeaderCrown(ctx, 0, -r - 12, clamp(r * 0.32, 12, 24));
    }

    // 4. [LIVE] pill tag for online human peers
    if (cell.kind === 'human' && r >= 22) {
      const badgeY = cell.isLeaderBiggest ? -r - 36 : -r - 16;
      ctx.font = '700 10px ui-monospace, SFMono-Regular, Menlo, monospace';
      const label = 'LIVE';
      const tw = ctx.measureText(label).width;
      const pw = tw + 10;
      const ph = 15;
      ctx.fillStyle = 'rgba(11, 22, 18, 0.88)';
      ctx.strokeStyle = '#35e07b';
      ctx.lineWidth = 1.2;
      ctx.fillRect(-pw * 0.5, badgeY - ph * 0.5, pw, ph);
      ctx.strokeRect(-pw * 0.5, badgeY - ph * 0.5, pw, ph);
      ctx.fillStyle = '#35e07b';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, 0, badgeY + 0.5);
    }

    // 5. Crisp centered Name + Mass Typography
    const massFontSize = clamp(Math.round(r * 0.42), 11, 30);
    const nameFontSize = clamp(Math.round(r * 0.3), 10, 20);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';

    if (r >= 24) {
      ctx.font = `700 ${nameFontSize}px system-ui, -apple-system, BlinkMacSystemFont, sans-serif`;
      ctx.lineWidth = Math.max(2.5, nameFontSize * 0.22);
      ctx.strokeStyle = 'rgba(7, 12, 22, 0.85)';
      ctx.fillStyle = '#f8fafc';
      ctx.strokeText(cell.ownerName, 0, -massFontSize * 0.46);
      ctx.fillText(cell.ownerName, 0, -massFontSize * 0.46);

      ctx.font = `800 ${massFontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      ctx.lineWidth = Math.max(2.5, massFontSize * 0.2);
      ctx.strokeStyle = 'rgba(7, 12, 22, 0.85)';
      ctx.fillStyle = '#ffffff';
      ctx.strokeText(String(Math.round(cell.mass)), 0, massFontSize * 0.42);
      ctx.fillText(String(Math.round(cell.mass)), 0, massFontSize * 0.42);
    } else {
      ctx.font = `800 ${massFontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = 'rgba(7, 12, 22, 0.85)';
      ctx.fillStyle = '#ffffff';
      ctx.strokeText(String(Math.round(cell.mass)), 0, 0);
      ctx.fillText(String(Math.round(cell.mass)), 0, 0);
    }

    ctx.restore();
  }

  private drawLeaderCrown(ctx: CanvasRenderingContext2D, x: number, y: number, size: number): void {
    const hover = Math.sin(this.elapsedSec * 4) * 2.5;
    ctx.save();
    ctx.translate(x, y + hover);
    const w = size * 1.45;
    const h = size * 0.92;

    ctx.fillStyle = '#facc15';
    ctx.strokeStyle = '#78350f';
    ctx.lineWidth = 1.8;
    ctx.lineJoin = 'round';

    ctx.beginPath();
    ctx.moveTo(-w * 0.5, h * 0.35);
    ctx.lineTo(-w * 0.58, -h * 0.32);
    ctx.lineTo(-w * 0.24, -h * 0.02);
    ctx.lineTo(0, -h * 0.58);
    ctx.lineTo(w * 0.24, -h * 0.02);
    ctx.lineTo(w * 0.58, -h * 0.32);
    ctx.lineTo(w * 0.5, h * 0.35);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Base band highlight
    ctx.fillStyle = '#fef08a';
    ctx.fillRect(-w * 0.42, h * 0.12, w * 0.84, h * 0.14);

    // Center ice-cyan gem
    ctx.fillStyle = '#2ee6d6';
    ctx.beginPath();
    ctx.arc(0, -h * 0.14, Math.max(2, size * 0.12), 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  private renderFrostSpikes(
    ctx: CanvasRenderingContext2D,
    minX: number,
    maxX: number,
    minY: number,
    maxY: number,
  ): void {
    for (const s of this.spikes) {
      if (!s.active) continue;
      if (s.x + s.radius < minX || s.x - s.radius > maxX || s.y + s.radius < minY || s.y - s.radius > maxY) {
        continue;
      }

      const r = s.radius * (1 + s.pulse * 0.12);
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.rotate(s.rotAngle);

      // Jagged 18-point frost spike star polygon
      const teeth = 18;
      const outerR = r * 1.07;
      const innerR = r * 0.87;

      const grad = ctx.createRadialGradient(0, 0, r * 0.1, 0, 0, outerR);
      grad.addColorStop(0, 'rgba(94, 242, 214, 0.36)');
      grad.addColorStop(0.75, 'rgba(34, 197, 175, 0.62)');
      grad.addColorStop(1, 'rgba(13, 148, 136, 0.88)');

      ctx.fillStyle = grad;
      ctx.strokeStyle = s.pulse > 0.1 ? '#ffffff' : '#6fffe9';
      ctx.lineWidth = 2.4;

      ctx.beginPath();
      for (let i = 0; i < teeth * 2; i++) {
        const a = (i * Math.PI) / teeth;
        const rad = i % 2 === 0 ? outerR : innerR;
        const px = Math.cos(a) * rad;
        const py = Math.sin(a) * rad;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Inner geometric crystalline snowflake spokes (pure vector lines)
      ctx.strokeStyle = 'rgba(224, 255, 250, 0.45)';
      ctx.lineWidth = 1.6;
      for (let k = 0; k < 6; k++) {
        const a = (k * Math.PI) / 3;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(a) * r * 0.62, Math.sin(a) * r * 0.62);
        ctx.stroke();
      }

      // Feed charge pips (0..5)
      if (s.feedCount > 0) {
        for (let f = 0; f < SPIKE_FEED_THRESHOLD; f++) {
          const a = (f * Math.PI * 2) / SPIKE_FEED_THRESHOLD - Math.PI * 0.5;
          const px = Math.cos(a) * (r * 0.44);
          const py = Math.sin(a) * (r * 0.44);
          ctx.fillStyle = f < s.feedCount ? '#ffffff' : 'rgba(255, 255, 255, 0.18)';
          ctx.beginPath();
          ctx.arc(px, py, 3.6, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      ctx.restore();
    }
  }

  private renderParticles(
    ctx: CanvasRenderingContext2D,
    minX: number,
    maxX: number,
    minY: number,
    maxY: number,
  ): void {
    for (const p of this.particles) {
      if (p.x < minX - 80 || p.x > maxX + 80 || p.y < minY - 80 || p.y > maxY + 80) continue;
      const ratio = clamp(p.life / p.maxLife, 0, 1);
      ctx.save();
      ctx.globalAlpha = p.alpha * ratio;
      if (p.kind === 'ring') {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 3 * ratio;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
        ctx.stroke();
      } else if (p.kind === 'shard') {
        ctx.fillStyle = p.color;
        const r = p.radius * ratio;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y - r * 1.2);
        ctx.lineTo(p.x + r, p.y);
        ctx.lineTo(p.x, p.y + r * 1.2);
        ctx.lineTo(p.x - r, p.y);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(1, p.radius * ratio), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  private renderPopups(ctx: CanvasRenderingContext2D): void {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const pop of this.popups) {
      const alpha = clamp(pop.life / (pop.maxLife * 0.45), 0, 1);
      const size = Math.round(16 * pop.scale);
      ctx.globalAlpha = alpha;
      ctx.font = `800 ${size}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = 'rgba(6, 10, 18, 0.9)';
      ctx.fillStyle = pop.color;
      ctx.strokeText(pop.text, pop.x, pop.y);
      ctx.fillText(pop.text, pop.x, pop.y);
    }
    ctx.restore();
  }

  private renderScreenWeather(ctx: CanvasRenderingContext2D): void {
    // Subtle ambient snow motes
    ctx.save();
    for (const f of this.ambientFlakes) {
      ctx.fillStyle = `rgba(220, 245, 255, ${f.alpha})`;
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Blizzard wind streaks in snow-2
    if (this.room.id === 'snow-2' && this.blizzardActiveTimer > 0) {
      const intensity = Math.min(1, this.blizzardActiveTimer / 1.0);
      ctx.strokeStyle = `rgba(186, 240, 255, ${0.24 * intensity})`;
      ctx.lineWidth = 1.6;
      const dx = Math.cos(this.blizzardAngle) * 76;
      const dy = Math.sin(this.blizzardAngle) * 76;
      ctx.beginPath();
      for (let i = 0; i < 24; i++) {
        const sx = ((i * 197 + this.elapsedSec * 520) % (this.viewW + 120)) - 60;
        const sy = ((i * 113 + this.elapsedSec * 240) % (this.viewH + 120)) - 60;
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + dx, sy + dy);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  private renderMinimap(ctx: CanvasRenderingContext2D): void {
    const compact = this.viewW < 640;
    const size = compact ? 92 : 124;
    const pad = compact ? 10 : 14;
    const x0 = pad;
    const y0 = this.viewH - size - pad;
    const scale = size / WORLD_SIZE;

    ctx.save();
    // Backdrop
    ctx.fillStyle = 'rgba(9, 14, 22, 0.78)';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = 1;
    ctx.fillRect(x0, y0, size, size);
    ctx.strokeRect(x0, y0, size, size);

    // Crosshair lines
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.07)';
    ctx.beginPath();
    ctx.moveTo(x0 + size * 0.5, y0);
    ctx.lineTo(x0 + size * 0.5, y0 + size);
    ctx.moveTo(x0, y0 + size * 0.5);
    ctx.lineTo(x0 + size, y0 + size * 0.5);
    ctx.stroke();

    // Frost spikes (subtle teal dots)
    ctx.fillStyle = 'rgba(94, 242, 214, 0.35)';
    for (const s of this.spikes) {
      if (!s.active) continue;
      ctx.fillRect(x0 + s.x * scale - 1, y0 + s.y * scale - 1, 2, 2);
    }

    // Golden Aurora Cores
    ctx.fillStyle = '#facc15';
    for (const core of this.goldenCores) {
      if (!core.active) continue;
      const cx = x0 + core.x * scale;
      const cy = y0 + core.y * scale;
      ctx.beginPath();
      ctx.moveTo(cx, cy - 3.5);
      ctx.lineTo(cx + 3.5, cy);
      ctx.lineTo(cx, cy + 3.5);
      ctx.lineTo(cx - 3.5, cy);
      ctx.closePath();
      ctx.fill();
    }

    // Bots (dim dots, gold ring for #1 leader)
    for (const bot of this.bots) {
      if (!bot.alive || bot.cells.length === 0) continue;
      const main = bot.cells[0];
      const bx = x0 + main.x * scale;
      const by = y0 + main.y * scale;
      const isLeader = bot.id === this.leaderOwnerId;
      ctx.fillStyle = isLeader ? '#facc15' : 'rgba(148, 163, 184, 0.55)';
      ctx.beginPath();
      ctx.arc(bx, by, isLeader ? 3.2 : 1.9, 0, Math.PI * 2);
      ctx.fill();
    }

    // Remote online human peers (vivid emerald dots)
    for (const peer of this.remotePeers.values()) {
      if (!peer.alive) continue;
      const isLeader = peer.id === this.leaderOwnerId;
      for (const rc of peer.cells.values()) {
        const px = x0 + rc.x * scale;
        const py = y0 + rc.y * scale;
        ctx.fillStyle = '#35e07b';
        ctx.beginPath();
        ctx.arc(px, py, isLeader ? 3.6 : 2.8, 0, Math.PI * 2);
        ctx.fill();
        if (isLeader) {
          ctx.strokeStyle = '#facc15';
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }
      }
    }

    // Local player cells (bright cyan)
    if (this.localAlive) {
      ctx.fillStyle = '#2ee6d6';
      for (const c of this.localCells) {
        const lx = x0 + c.x * scale;
        const ly = y0 + c.y * scale;
        ctx.beginPath();
        ctx.arc(lx, ly, clamp(c.radius * scale + 1.8, 2.5, 6), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Current viewport outline on minimap
    const vw = (this.viewW / this.camZoom) * scale;
    const vh = (this.viewH / this.camZoom) * scale;
    const vx = clamp(x0 + this.camX * scale - vw * 0.5, x0, x0 + size - 4);
    const vy = clamp(y0 + this.camY * scale - vh * 0.5, y0, y0 + size - 4);
    ctx.strokeStyle = 'rgba(46, 230, 214, 0.5)';
    ctx.lineWidth = 1;
    ctx.strokeRect(vx, vy, Math.min(vw, x0 + size - vx), Math.min(vh, y0 + size - vy));

    // Tiny header label
    ctx.font = '700 9px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = 'rgba(226, 232, 240, 0.72)';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('RADAR', x0 + 5, y0 + 4);

    ctx.restore();
  }

  private renderRespawnBanner(ctx: CanvasRenderingContext2D): void {
    const sec = Math.max(0.1, this.localRespawnTimer).toFixed(1);
    const bw = 248;
    const bh = 46;
    const bx = (this.viewW - bw) * 0.5;
    const by = this.viewH * 0.44 - bh * 0.5;

    ctx.save();
    ctx.fillStyle = 'rgba(11, 16, 24, 0.88)';
    ctx.strokeStyle = 'rgba(46, 230, 214, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeRect(bx, by, bw, bh);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 13px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = '#e2f8ff';
    ctx.fillText(`RESPAWNING IN ${sec}s`, this.viewW * 0.5, by + bh * 0.5);
    ctx.restore();
  }
}
