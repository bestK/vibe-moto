import './style.css';
import './ui/vfxCombatStyles.css';
import './ui/onboardingGuide.css';
import './ui/emoteWheel.css';
import * as THREE from 'three';
import { RetroAudio } from './audio/RetroAudio';
import { AiRivals } from './game/AiRivals';
import { AnimalSystem } from './game/AnimalSystem';
import { getArcadeCityLocation, isNearArcadeCity } from './game/ArcadeCityLandmark';
import { BlueprintManager } from './game/BlueprintSystem';
import { CombatFeel } from './game/CombatFeel';
import { FixedStepClock, FIXED_STEP_SEC } from './game/FixedStepClock';
import { loadGarageState } from './game/GarageSystem';
import { ItemSystem } from './game/ItemSystem';
import { OnFootController } from './game/OnFootController';
import { RenderInterpolation } from './game/RenderInterpolation';
import { ResourceNodeManager } from './game/ResourceNodes';
import { getLapNumber, roadX, signedTrackDelta, wrapTrackS } from './game/RoadMath';
import { TrafficHazardTarget, TrafficSystem } from './game/TrafficSystem';
import { VoxelWorld } from './game/VoxelWorld';
import { WeatherSystem } from './game/WeatherSystem';
import { StaticObstacle, collectNearbyStaticObstacles } from './game/WorldObstacles';
import { WorldRenderer } from './game/WorldRenderer';
import { RiderRenderState, WEAPONS } from './game/types';
import { StreetPursuit } from './gameplay/StreetPursuit';
import { getLang, t } from './i18n';
import { createDefaultEconomyState, getShieldRemainingSeconds } from './net/ServerClient';
import { getBootLoader } from './ui/BootLoader';
import { LayoutManager } from './ui/LayoutManager';
import type { MinimapRivalDot } from './ui/MinimapHud';
import { ABILITY_BY_ID, ABILITY_SPECS } from './vfx/abilities/AbilitySpecs';

import { registerBuildCoordinator } from './app/BuildCoordinator';
import { registerCombatCoordinator } from './app/CombatCoordinator';
import { initDebugHooks } from './app/DebugHooks';
import {
  GAS_STATION_STOPS,
  NEARBY_REAL_RANGE_M,
  WEAPON_WHEEL_TIME_SCALE,
  type AppActions,
  type GameContext,
} from './app/GameContext';
import { initInputCoordinator } from './app/InputCoordinator';
import { initHudAndCoreModals, initSecondaryModals } from './app/ModalWiring';
import { initMqttAndPlayer, initServerClient, initSessionAndAuth } from './app/NetworkCoordinator';
import {
  loadOrCreatePlayerName,
  loadSavedAvatarIdx,
  loadSavedColorIdx,
  loadSavedCustomAvatar,
} from './app/StorageHelpers';
import { initVfxRelicCoordinator } from './app/VfxRelicCoordinator';
import { registerWorldNavigation } from './app/WorldNavigation';

// =========================================================================
// 1. Bootstrap DOM Roots, Core Singletons & Shared GameContext
// =========================================================================

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
const hudContainer = document.getElementById('hud') as HTMLElement | null;
if (!canvas || !hudContainer) {
  throw new Error('Missing #game-canvas or #hud root elements');
}

const audio = new RetroAudio();
audio.prepareSamples();

const nowInitMs = performance.now();

const ctx: GameContext = {
  canvas,
  hudContainer,
  bootLoader: getBootLoader(),
  arcadeCityLoc: getArcadeCityLocation(),
  initialName: loadOrCreatePlayerName(),
  savedColor: loadSavedColorIdx(),
  savedAvatar: loadSavedAvatarIdx(),
  colorIdx: 0,
  initialAvatar: 0,
  initialCustomAvatar: loadSavedCustomAvatar(),

  world: new WorldRenderer(canvas),
  audio,
  combatFeel: new CombatFeel(),
  simulationClock: new FixedStepClock(),
  motionInterpolation: new RenderInterpolation(),
  traffic: new TrafficSystem('global'),
  ai: new AiRivals(),
  items: new ItemSystem(),
  streetPursuit: new StreetPursuit(),
  animals: new AnimalSystem('global'),
  weather: new WeatherSystem('global'),
  voxels: new VoxelWorld('global'),
  onFoot: new OnFootController(),
  resourceNodes: new ResourceNodeManager(),
  blueprints: new BlueprintManager(),
  layoutManager: new LayoutManager(),

  // Late-bound singletons initialized by domain coordinators below
  mqtt: undefined as unknown as GameContext['mqtt'],
  weatherCallbacks: undefined as unknown as GameContext['weatherCallbacks'],
  player: undefined as unknown as GameContext['player'],
  hud: undefined as unknown as GameContext['hud'],
  itemCallbacks: undefined as unknown as GameContext['itemCallbacks'],
  playerCallbacks: undefined as unknown as GameContext['playerCallbacks'],
  aiOpenWorldCtx: undefined as unknown as GameContext['aiOpenWorldCtx'],
  animalCallbacks: undefined as unknown as GameContext['animalCallbacks'],
  serverClient: undefined as unknown as GameContext['serverClient'],
  webSshModal: undefined as unknown as GameContext['webSshModal'],
  aiBuilderModal: undefined as unknown as GameContext['aiBuilderModal'],
  economyModal: undefined as unknown as GameContext['economyModal'],
  worldMapModal: undefined as unknown as GameContext['worldMapModal'],
  playersModal: undefined as unknown as GameContext['playersModal'],
  arcadeCityModal: undefined as unknown as GameContext['arcadeCityModal'],
  onboardingGuide: undefined as unknown as GameContext['onboardingGuide'],
  emoteWheel: undefined as unknown as GameContext['emoteWheel'],
  avatarStudioModal: undefined as unknown as GameContext['avatarStudioModal'],
  minimapHud: undefined as unknown as GameContext['minimapHud'],
  damageNumbers: undefined as unknown as GameContext['damageNumbers'],
  abilitySystem: undefined as unknown as GameContext['abilitySystem'],
  relicManager: undefined as unknown as GameContext['relicManager'],
  vfxHud: undefined as unknown as GameContext['vfxHud'],

  state: {
    economyState: createDefaultEconomyState(),
    garageState: loadGarageState(),
    savedBlueprints: [],
    mapMarkers: [],
    intruderRecords: [],
    namedBuildings: [],
    mapOnlinePlayers: [],
    savedCustomAvatars: [],
    activeCustomAvatarId: '',

    offTrackElapsedSec: 0,
    trackInfoHidden: false,
    mapUiRefreshAccum: 0,
    mapNetRefreshAccum: 0,
    intruderSitesBuf: [],
    namedBuildingsBuf: [],
    navTarget: null,
    shieldHudTickAccum: 0,
    buildingIncomeTickAccum: 0,
    buildingIncomeClaiming: false,
    lastBlockSlowToastMs: 0,
    lastInteractKind: 'none',
    lastInteractNodeId: null,
    pendingBuildQueue: [],
    buildQueueSfxCounter: 0,

    footTouchState: {
      forward: 0,
      strafe: 0,
      jump: false,
      sprint: false,
    },
    mobileJumpHoldSec: 0,
    mobileJumpPressedPulse: false,
    pendingLookYaw: 0,
    pendingLookPitch: 0,
    pendingFootJump: false,
    pendingRideWheelie: false,
    dragLookPointerId: null,
    dragLookLastX: 0,
    dragLookLastY: 0,
    dragLookMoved: 0,
    dragLookDownMs: 0,
    dragLookButton: -1,
    footInputBuf: {
      forward: 0,
      strafe: 0,
      jump: false,
      sprint: false,
      lookYawDelta: 0,
      lookPitchDelta: 0,
    },

    gasRefillCooldown: 0,
    pressedKeys: new Set<string>(),
    touchState: {
      left: false,
      right: false,
      brake: false,
      nitro: false,
      wheelie: false,
      attackLeft: false,
      attackRight: false,
      attackAuto: false,
      analogSteer: null,
    },
    touchModeActive:
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches,
    inputState: {
      throttle: false,
      brake: false,
      left: false,
      right: false,
      analogSteer: 0,
      nitro: false,
      wheelie: false,
      attackLeft: false,
      attackRight: false,
      attackAuto: false,
    },
    gyroSteer: null,
    lastLap: 1,

    combatTargets: [],
    allRiders: [],

    lastOnlineCount: 1,
    lastConnStatus: 'connecting',
    localEmoteSeq: 0,

    onboardingAutoStarted: false,
    onboardingBootDoneAtMs: null,
    guideMeleeCount: 0,
    guideJumpWheelieCount: 0,
    guideSkillCastCount: 0,
    guideNitroOrItemCount: 0,
    guideBlockPlacedCount: 0,
    guideWorldMapOpenCount: 0,
    guideShopOpenCount: 0,
    prevGuideAttackActive: false,
    prevGuideJumpWheelieActive: false,
    prevGuideNitroActive: false,
    prevGuideWorldMapOpen: false,
    prevGuideShopOpen: false,

    handleIncomingSkillEventRef: null,
    handleIncomingRelicEventRef: null,
    handleIncomingWeatherEventRef: null,

    restoredSessionOnBoot: false,
    sessionPersistenceReady: false,
    lastSessionAutosaveMs: 0,
    vfxCombatModalState: 'none',

    onFootMeleeCooldown: 0,
    footMeleeBuffer: 0,
    footMeleeContact: 0,
    footMeleeWeapon: 0,
    footMeleePoint: new THREE.Vector3(),
    lastVehicleVoxelSfxMs: 0,
    lastBotBlockSfxMs: 0,
    lastBotQuipMs: 0,

    skillModeEnabled: false,
    mouseNdcX: Number.NaN,
    mouseNdcY: Number.NaN,
    aimRevealTimer: 0,
    radialSkillAimState: null,
    radialAimRevealTimer: 0,
    lastRelicHudSyncSec: 0,
    lastVfxStatsSyncSec: 0,
    localDamageCueCount: 0,
    trafficHornCount: 0,
    lastTrafficHornSfxMs: 0,
    lastSkillTrafficSfxMs: 0,
    lastSkillPullSparkMs: 0,
    lastSkillWheelMs: 0,
    pendingCoopInvite: null,
    dismissedCoopRunId: '',

    currentTraffic: [],
    currentBots: [],
    currentAnimals: [],
    perfSnapshot: {
      drawCalls: 0,
      triangles: 0,
      geometries: 0,
      textures: 0,
      fps: 60,
      qualityTier: 2,
      effectiveDpr: 1,
      cssW: 0,
      cssH: 0,
      bufW: 0,
      bufH: 0,
      camAspect: 1,
      aspectDiff: 0,
    },
    prevPerfMs: nowInitMs,
    perfWindowStartMs: nowInitMs,
    perfFrameCount: 0,
    initialSpawnS: 0,
    isPageHidden: document.hidden,
  },

  actions: {} as AppActions,
};

// =========================================================================
// 2. Wire Domain Coordinators in Deterministic Dependency Order
// =========================================================================

registerWorldNavigation(ctx);
ctx.actions.clearArcadeCityVoxels();

registerBuildCoordinator(ctx);
registerCombatCoordinator(ctx);
initMqttAndPlayer(ctx);
initHudAndCoreModals(ctx);
initServerClient(ctx);
initSecondaryModals(ctx);
initSessionAndAuth(ctx);
initVfxRelicCoordinator(ctx);
initInputCoordinator(ctx);

// Connect online immediately & boot render loop with zero blocking UI
ctx.mqtt.connect();

initDebugHooks(ctx);

const st = ctx.state;
st.initialSpawnS = ctx.player.state.s;
st.currentTraffic = ctx.traffic.update(ctx.player.state.s, Date.now() / 1000, 0);

// =========================================================================
// 3. Hot-Path Reusable Frame Buffers (Zero Per-Frame Allocations)
// =========================================================================

const trafficHazardsBuf: TrafficHazardTarget[] = [];
const nearbyRideObsBuf: StaticObstacle[] = [];
const nearbyFootObsBuf: StaticObstacle[] = [];
const renderRiders: RiderRenderState[] = [];
const minimapRivalDotsBuf: MinimapRivalDot[] = [];
const _vfxOriginTmp = new THREE.Vector3();
const _vfxTargetTmp = new THREE.Vector3();
const _vfxFwdTmp = new THREE.Vector3();
const _vfxCamTmp = new THREE.Vector3();

let rafId: number | null = null;
let bgHeartbeatId: number | null = null;
let avatarsPrepared = false;
let abilitiesWarmed = false;
let warmupTurn = 0;

function stopBackgroundHeartbeat(): void {
  if (bgHeartbeatId !== null) {
    window.clearInterval(bgHeartbeatId);
    bgHeartbeatId = null;
  }
}

function startBackgroundHeartbeat(): void {
  if (bgHeartbeatId !== null) return;
  bgHeartbeatId = window.setInterval(() => {
    ctx.mqtt.tick(ctx.player.state, performance.now(), 0.05);
  }, 1000);
}

function scheduleNextFrame(): void {
  if (!st.isPageHidden && rafId === null) {
    rafId = window.requestAnimationFrame(frame);
  }
}

document.addEventListener('visibilitychange', () => {
  st.isPageHidden = document.hidden;
  if (st.isPageHidden || document.visibilityState === 'hidden') {
    ctx.actions.saveCurrentSessionState();
  }
  if (st.isPageHidden) {
    ctx.actions.clearHeldInputs();
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    ctx.audio.setBackgroundPaused(true);
    startBackgroundHeartbeat();
  } else {
    stopBackgroundHeartbeat();
    ctx.audio.setBackgroundPaused(false);
    st.prevPerfMs = performance.now();
    st.perfWindowStartMs = st.prevPerfMs;
    st.perfFrameCount = 0;
    ctx.simulationClock.reset();
    ctx.motionInterpolation.reset();
    scheduleNextFrame();
  }
});

function syncRiderLists(remoteRiders: readonly RiderRenderState[]): void {
  st.combatTargets.length = 0;
  for (let i = 0; i < remoteRiders.length; i++) st.combatTargets.push(remoteRiders[i]);
  for (let i = 0; i < st.currentBots.length; i++) st.combatTargets.push(st.currentBots[i]);
  st.allRiders.length = 0;
  st.allRiders.push(ctx.player.state);
  for (let i = 0; i < st.combatTargets.length; i++) st.allRiders.push(st.combatTargets[i]);
}

function stepBootWarmup(): void {
  if (!ctx.bootLoader.isLoading()) return;
  if (!abilitiesWarmed && (avatarsPrepared || warmupTurn++ % 2 === 0)) {
    abilitiesWarmed = ctx.abilitySystem.warmupFrame(ctx.world.precompileVfx);
  } else if (!avatarsPrepared) {
    avatarsPrepared = ctx.world.warmupFrame(ctx.player.state.avatarIdx);
  }
  if (avatarsPrepared && abilitiesWarmed) ctx.bootLoader.reportSceneWarmed();
}

// =========================================================================
// 4. Fixed-Timestep Simulation Step (60 Hz)
// =========================================================================

function stepSimulation(
  nowUtcSec: number,
  timeSec: number,
  remoteRiders: readonly RiderRenderState[],
  nearbyRealCount: number,
  solo: boolean
): void {
  const dt = FIXED_STEP_SEC;
  ctx.actions.syncLocalOnFootToPlayerState();
  ctx.motionInterpolation.capture(
    ctx.player.state,
    ctx.onFoot.state,
    st.currentBots,
    st.currentTraffic
  );
  if (ctx.combatFeel.consumeHitstop(solo)) return;

  const hpBefore = ctx.player.state.hp;
  const cuesBefore = st.localDamageCueCount;
  ctx.actions.syncInputState();
  const simOriginS = ctx.onFoot.state.active ? ctx.onFoot.state.ws : ctx.player.state.s;

  // Collect pedestrian & slow-rider hazards for highway car horns & caution braking
  trafficHazardsBuf.length = 0;
  if (ctx.onFoot.state.active) {
    trafficHazardsBuf.push({
      wx: ctx.onFoot.state.wx,
      ws: ctx.onFoot.state.ws,
      isLocal: true,
      speed: ctx.onFoot.state.moveSpeed,
    });
  } else if (!ctx.player.state.crashed && Math.abs(ctx.player.state.speed) < 6.0) {
    const pPose = ctx.player.getWorldPose();
    trafficHazardsBuf.push({
      wx: pPose.wx,
      ws: pPose.ws,
      isLocal: true,
      speed: Math.abs(ctx.player.state.speed),
    });
  }
  for (let i = 0; i < st.currentBots.length; i++) {
    const b = st.currentBots[i];
    if (b.onFoot && b.footWx !== undefined && b.footWs !== undefined) {
      trafficHazardsBuf.push({
        wx: b.footWx,
        ws: b.footWs,
        isLocal: false,
        speed: 0,
      });
    }
  }
  for (let i = 0; i < remoteRiders.length; i++) {
    const r = remoteRiders[i];
    if (r.onFoot && r.footWx !== undefined && r.footWs !== undefined) {
      trafficHazardsBuf.push({
        wx: r.footWx,
        ws: r.footWs,
        isLocal: false,
        speed: 0,
      });
    }
  }

  st.currentTraffic = ctx.traffic.update(
    simOriginS,
    nowUtcSec,
    dt,
    ctx.voxels,
    ctx.actions.handleVehicleVoxelImpact,
    trafficHazardsBuf,
    ctx.actions.handleTrafficCarHorn
  );
  st.currentBots = ctx.ai.update(
    dt,
    ctx.player.state,
    st.currentTraffic,
    nearbyRealCount,
    ctx.actions.handleBotHitPlayer,
    ctx.items.visuals.crates,
    ctx.voxels,
    ctx.actions.handleVehicleVoxelImpact,
    ctx.aiOpenWorldCtx,
    solo
  );

  syncRiderLists(remoteRiders);

  if (!ctx.onFoot.state.active && ctx.player.state.freeRoam) {
    const bikePose = ctx.player.getWorldPose();
    collectNearbyStaticObstacles(bikePose.wx, bikePose.ws, 24, nearbyRideObsBuf);
  } else {
    nearbyRideObsBuf.length = 0;
  }

  ctx.player.update(
    dt,
    st.combatTargets,
    st.currentTraffic,
    ctx.playerCallbacks,
    ctx.traffic.getFallenCargo(),
    ctx.weather.physics,
    ctx.voxels,
    nearbyRideObsBuf,
    solo
  );

  // Step On-Foot movement, voxel raycasting & melee when dismounted
  if (ctx.onFoot.state.active) {
    const blocked = ctx.actions.isUiBlockingGameplay();
    const keyFwd =
      (st.pressedKeys.has('KeyW') ? 1 : 0) - (st.pressedKeys.has('KeyS') ? 1 : 0);
    const keyStrafe =
      (st.pressedKeys.has('KeyD') ? 1 : 0) - (st.pressedKeys.has('KeyA') ? 1 : 0);
    const keyTurnYaw =
      ((st.pressedKeys.has('ArrowLeft') ? 1 : 0) - (st.pressedKeys.has('ArrowRight') ? 1 : 0)) *
      2.15 *
      dt;
    const keyTurnPitch =
      ((st.pressedKeys.has('ArrowUp') ? 1 : 0) - (st.pressedKeys.has('ArrowDown') ? 1 : 0)) *
      1.65 *
      dt;

    st.footInputBuf.forward = blocked
      ? 0
      : keyFwd !== 0
        ? keyFwd
        : st.footTouchState.forward;
    st.footInputBuf.strafe = blocked
      ? 0
      : keyStrafe !== 0
        ? keyStrafe
        : st.footTouchState.strafe;
    st.footInputBuf.jump =
      !blocked &&
      (st.pressedKeys.has('Space') || st.footTouchState.jump || st.mobileJumpHoldSec > 0);
    st.footInputBuf.jumpPressed =
      !blocked && (st.pendingFootJump || st.mobileJumpPressedPulse);
    st.pendingFootJump = false;
    st.mobileJumpPressedPulse = false;
    st.mobileJumpHoldSec = Math.max(0, st.mobileJumpHoldSec - dt);
    st.footInputBuf.sprint =
      !blocked &&
      (st.pressedKeys.has('ShiftLeft') ||
        st.pressedKeys.has('ShiftRight') ||
        st.footTouchState.sprint);
    st.footInputBuf.lookYawDelta = blocked ? 0 : st.pendingLookYaw + keyTurnYaw;
    st.footInputBuf.lookPitchDelta = blocked ? 0 : st.pendingLookPitch + keyTurnPitch;
    st.pendingLookYaw = 0;
    st.pendingLookPitch = 0;

    collectNearbyStaticObstacles(ctx.onFoot.state.wx, ctx.onFoot.state.ws, 18, nearbyFootObsBuf);
    ctx.onFoot.update(
      dt,
      st.footInputBuf,
      ctx.voxels,
      {
        onFootstep: (sprinting, surface) => ctx.audio.playFootstep(sprinting, surface),
        onJump: (sprinting) => ctx.audio.playJump(sprinting),
        onLand: (impactSpeed, surface) =>
          ctx.audio.playLand(impactSpeed, surface, ctx.actions.getLocalVoiceAvatarIdx()),
      },
      {
        trafficCars: ctx.traffic.getCars(),
        otherRiders: st.combatTargets,
        staticObstacles: nearbyFootObsBuf,
        onHitByCar: ctx.actions.handleLocalFootHitByCar,
      }
    );
    ctx.actions.stepFootMelee(dt, blocked);
  } else {
    st.pendingLookYaw = 0;
    st.pendingLookPitch = 0;
    st.pendingFootJump = false;
    st.footMeleeBuffer = 0;
    st.footMeleeContact = 0;
    st.onFootMeleeCooldown = 0;
  }
  ctx.actions.syncLocalOnFootToPlayerState();

  // Crossing village animals
  st.currentAnimals = ctx.animals.update(
    dt,
    ctx.player.state.s,
    ctx.player.state.x,
    ctx.player.state.y,
    ctx.player.state.speed,
    ctx.player.state.crashed || Boolean(ctx.player.state.freeRoam) || ctx.onFoot.state.active,
    ctx.player.state.invulnTimer > 0,
    ctx.player.state.turboShieldTimer > 0,
    ctx.animalCallbacks,
    nowUtcSec
  );

  // Gas Station drive-by right-shoulder nitro bonus (+25% N2O, 12s cooldown)
  if (st.gasRefillCooldown > 0) {
    st.gasRefillCooldown = Math.max(0, st.gasRefillCooldown - dt);
  } else if (!ctx.player.state.crashed && ctx.player.state.x > 5.2) {
    for (let i = 0; i < GAS_STATION_STOPS.length; i++) {
      if (Math.abs(signedTrackDelta(GAS_STATION_STOPS[i], ctx.player.state.s)) < 12.0) {
        st.gasRefillCooldown = 12.0;
        ctx.player.state.nitro = Math.min(100, ctx.player.state.nitro + 25);
        ctx.audio.playFuelChime();
        ctx.actions.playPickupChain();
        ctx.actions.spawnParticlePreset(
          'nitro',
          ctx.player.state.s,
          ctx.player.state.x,
          0.7,
          ctx.player.state.speed * 0.4
        );
        ctx.hud.showToast(t('fuelToast'), 'cyan', 'fuel');
        ctx.hud.pushBroadcast(t('fuelFeed', { name: ctx.player.state.name }), 'cyan', 'fuel');
        break;
      }
    }
  }

  // Detect lap completion across 2400m cyclic circuit
  const curLap = getLapNumber(ctx.player.state.s);
  if (curLap > st.lastLap) {
    st.lastLap = curLap;
    ctx.audio.playLapComplete();
    const lapLabel = t('lapToast', { lap: curLap });
    ctx.hud.showToast(`${lapLabel} +200 金币`, 'gold', 'flag');
    ctx.hud.pushBroadcast(`${ctx.player.state.name} ${lapLabel}`, 'gold', 'flag');
    ctx.actions.awardRaceCoins('lap', 200);
  }

  ctx.items.update(
    dt,
    ctx.player.state,
    st.combatTargets,
    st.allRiders,
    ctx.itemCallbacks,
    st.currentTraffic
  );
  const outcome = ctx.streetPursuit.update(dt, ctx.player.state);
  if (ctx.streetPursuit.dragDirection) {
    ctx.player.applyPoliceDrag(dt * 0.48, ctx.streetPursuit.dragDirection * 4.5);
  }
  if (outcome === 'escaped') {
    ctx.audio.playLapComplete();
    ctx.hud.showToast(t('pursuitEscaped'), 'cyan', 'item_police');
  } else if (outcome) {
    if (outcome === 'busted') ctx.player.state.speed = Math.min(ctx.player.state.speed, 11);
    ctx.items.clearPoliceCounterTargets();
    ctx.hud.showToast(
      t(outcome === 'busted' ? 'pursuitBusted' : 'pursuitCrash'),
      'red',
      'item_police'
    );
  }

  const vfxPose = ctx.actions.getLocalPoseForVfx();
  if (
    !ctx.relicManager.isActive() &&
    ctx.world.getVfxAnchorDistance(vfxPose.wx, vfxPose.ws) > 450
  ) {
    ctx.world.recenterVfxAnchor(vfxPose.wx, vfxPose.wy, vfxPose.ws);
    ctx.damageNumbers.clear();
  }
  ctx.abilitySystem.update(dt, timeSec);
  const playerVfxPos = ctx.world.worldAbsToVfxLocal(
    vfxPose.wx,
    vfxPose.wy,
    vfxPose.ws,
    _vfxOriginTmp
  );
  _vfxCamTmp.copy(ctx.world.getVfxCamera().position).sub(ctx.world.vfxWorldRoot.position);
  ctx.relicManager.update(
    dt,
    timeSec,
    playerVfxPos,
    !ctx.player.state.crashed && ctx.player.state.hp > 0,
    (vx, vz) => ctx.world.getVfxGroundY(vx, vz),
    _vfxCamTmp
  );

  ctx.resourceNodes.update(dt, vfxPose.wx, vfxPose.ws);
  if (solo && hpBefore > 0 && ctx.player.state.hp <= 0) ctx.relicManager.recordSoloPlayerKo();
  if (ctx.player.state.hp < hpBefore && cuesBefore === st.localDamageCueCount) {
    ctx.actions.showLocalDamageDirection(-vfxPose.fwdX, vfxPose.fwdZ, ctx.player.state.crashed);
  }
}

// =========================================================================
// 5. Main Render & Presentation Loop (requestAnimationFrame)
// =========================================================================

function frame(nowPerfMs: number): void {
  rafId = null;
  if (st.isPageHidden) return;
  scheduleNextFrame();

  const rawDt = (nowPerfMs - st.prevPerfMs) / 1000;
  st.prevPerfMs = nowPerfMs;
  const dt = rawDt > 0.05 ? 0.05 : rawDt < 0.0001 ? 0.0001 : rawDt;
  const timeSec = nowPerfMs / 1000;
  stepBootWarmup();

  // 1. Advance remote rider snapshot interpolation before local combat/AI queries
  ctx.mqtt.stepRemote(nowPerfMs, dt);
  const remoteRiders = ctx.mqtt.getRemoteRiders();

  const onlineCount = ctx.mqtt.getOnlineCount();
  const status = ctx.mqtt.getStatus();
  if (onlineCount !== st.lastOnlineCount || status !== st.lastConnStatus) {
    st.lastOnlineCount = onlineCount;
    st.lastConnStatus = status;
    ctx.hud.setConnectionStatus(status, onlineCount);
  }

  let nearbyRealCount = 0;
  for (let i = 0; i < remoteRiders.length; i++) {
    if (Math.abs(signedTrackDelta(remoteRiders[i].s, ctx.player.state.s)) < NEARBY_REAL_RANGE_M) {
      nearbyRealCount++;
    }
  }

  const nowUtcMs = Date.now();
  ctx.weather.update(dt, ctx.weatherCallbacks, nowUtcMs);
  ctx.combatFeel.update(Math.max(0, rawDt));

  const solo = ctx.actions.canUseSoloCombatFeel();
  ctx.simulationClock.advance(
    rawDt,
    solo && ctx.hud.isWeaponWheelOpen() ? WEAPON_WHEEL_TIME_SCALE : 1
  );
  while (ctx.simulationClock.takeStep()) {
    const remaining = ctx.simulationClock.pendingSeconds;
    stepSimulation(
      nowUtcMs * 0.001 - remaining,
      timeSec - remaining,
      remoteRiders,
      nearbyRealCount,
      solo
    );
  }
  ctx.actions.syncLocalOnFootToPlayerState();
  syncRiderLists(remoteRiders);
  ctx.mqtt.publishLocal(ctx.player.state, nowPerfMs);
  if (st.sessionPersistenceReady && nowPerfMs - st.lastSessionAutosaveMs >= 1500) {
    ctx.actions.saveCurrentSessionState();
  }

  ctx.actions.stepOnboardingGuide(nowPerfMs);
  ctx.actions.stepPendingBuildQueue();

  const curPose = ctx.onFoot.state.active
    ? {
        wx: ctx.onFoot.state.wx,
        wy: ctx.onFoot.state.wy,
        ws: ctx.onFoot.state.ws,
        yaw: ctx.onFoot.state.yaw,
      }
    : ctx.player.getWorldPose();
  ctx.serverClient.sendPlayerPosition(curPose.wx, curPose.wy, curPose.ws, ctx.onFoot.state.active);

  // Active Navigation Waypoint distance, relative compass angle & arrival detection
  if (st.navTarget) {
    const dx = st.navTarget.wx - curPose.wx;
    const ds = signedTrackDelta(st.navTarget.ws, curPose.ws);
    const dist = Math.hypot(dx, ds);
    if (dist < 8.5) {
      const arrivedName = st.navTarget.name;
      st.navTarget = null;
      ctx.hud.setNavigationHud(null);
      ctx.audio.playFuelChime();
      ctx.hud.showToast(t('navArrivedToast', { label: arrivedName }), 'gold', 'flag');
    } else {
      const fwdX = -Math.sin(curPose.yaw);
      const fwdS = Math.cos(curPose.yaw);
      const rightX = Math.cos(curPose.yaw);
      const rightS = Math.sin(curPose.yaw);
      const dotFwd = dx * fwdX + ds * fwdS;
      const dotRight = dx * rightX + ds * rightS;
      ctx.hud.setNavigationHud({
        name: st.navTarget.name,
        distanceM: dist,
        relativeAngleRad: Math.atan2(dotRight, dotFwd),
      });
    }
  }

  // Hide race/track HUD automatically after leaving the highway for 10 continuous seconds
  const isOffTrackNow = Boolean(ctx.player.state.freeRoam || ctx.onFoot.state.active);
  if (isOffTrackNow) {
    st.offTrackElapsedSec += dt;
    if (st.offTrackElapsedSec >= 10.0 && !st.trackInfoHidden) {
      st.trackInfoHidden = true;
      ctx.hud.setTrackInfoHidden(true);
      ctx.hud.showToast(t('offTrackQuietToast'), 'cyan', 'map');
    }
  } else {
    st.offTrackElapsedSec = 0;
    if (st.trackInfoHidden) {
      st.trackInfoHidden = false;
      ctx.hud.setTrackInfoHidden(false);
    }
  }

  // Live WorldMapModal, PlayersModal & HUD Minimap refresh
  if (ctx.worldMapModal.isOpen() || ctx.playersModal.isOpen()) {
    st.mapUiRefreshAccum += dt;
    if (st.mapUiRefreshAccum >= 0.16) {
      st.mapUiRefreshAccum = 0;
      const snap = ctx.actions.buildWorldMapSnapshot(remoteRiders);
      if (ctx.worldMapModal.isOpen()) ctx.worldMapModal.updateData(snap);
      if (ctx.playersModal.isOpen()) ctx.playersModal.updateData(snap);
    }
    st.mapNetRefreshAccum += dt;
    if (st.mapNetRefreshAccum >= 4.0) {
      st.mapNetRefreshAccum = 0;
      void ctx.actions.refreshMapAndIntruders();
    }
  } else {
    st.mapUiRefreshAccum += dt;
    if (st.mapUiRefreshAccum >= 0.066) {
      st.mapUiRefreshAccum = 0;
      minimapRivalDotsBuf.length = 0;
      let nearestGap: number | null = null;
      let nearestAbs = Infinity;
      for (let i = 0; i < st.currentBots.length; i++) {
        const b = st.currentBots[i];
        const bWs = wrapTrackS(b.s);
        const bWx = roadX(bWs) + b.x;
        const color =
          b.deliveryRole === 'meituan'
            ? '#ffc300'
            : b.deliveryRole === 'eleme'
              ? '#00a8ff'
              : '#ff6b6b';
        minimapRivalDotsBuf.push({
          wx: bWx,
          ws: bWs,
          color,
          isDelivery: Boolean(b.deliveryRole),
        });
        if (!ctx.player.state.freeRoam && !ctx.onFoot.state.active) {
          const gap = signedTrackDelta(b.s, ctx.player.state.s);
          if (Math.abs(gap) < nearestAbs) {
            nearestAbs = Math.abs(gap);
            nearestGap = gap;
          }
        }
      }
      if (!ctx.player.state.freeRoam && !ctx.onFoot.state.active) {
        for (let i = 0; i < remoteRiders.length; i++) {
          const gap = signedTrackDelta(remoteRiders[i].s, ctx.player.state.s);
          if (Math.abs(gap) < nearestAbs) {
            nearestAbs = Math.abs(gap);
            nearestGap = gap;
          }
        }
      }
      ctx.minimapHud.update(
        ctx.actions.buildWorldMapSnapshot(remoteRiders),
        nowPerfMs,
        minimapRivalDotsBuf,
        nearestAbs <= 180 ? nearestGap : null
      );
    }
  }

  // Live blueprint hologram origin when previewing
  const activeBp = ctx.blueprints.getActivePreview();
  if (activeBp) {
    const bpOrigin = ctx.actions.getBuildOriginForPlayer();
    ctx.blueprints.setPreviewOrigin(bpOrigin.gx, bpOrigin.gy, bpOrigin.gz);
  }

  // Context interact prompt (blueprint stamp > WebSSH terminal > Arcade entrance > resource node)
  if (activeBp) {
    if (st.lastInteractKind !== 'blueprint' || st.lastInteractNodeId !== activeBp.id) {
      st.lastInteractKind = 'blueprint';
      st.lastInteractNodeId = activeBp.id;
      ctx.hud.setInteractPrompt(
        getLang() === 'zh' ? `重建「${activeBp.name}」 [E]` : `REBUILD "${activeBp.name}" [E]`,
        'blueprint'
      );
    }
  } else if (
    ctx.onFoot.state.active &&
    ctx.onFoot.state.aimHit?.hitType === 'block' &&
    ctx.onFoot.state.aimHit.blockType === 10
  ) {
    if (st.lastInteractKind !== 'computer') {
      st.lastInteractKind = 'computer';
      st.lastInteractNodeId = null;
      ctx.hud.setInteractPrompt(t('computerPrompt'), 'terminal');
    }
  } else if (isNearArcadeCity(curPose.wx, curPose.ws)) {
    if (st.lastInteractKind !== 'arcade') {
      st.lastInteractKind = 'arcade';
      st.lastInteractNodeId = null;
      ctx.hud.setInteractPrompt(t('arcadePrompt'), 'arcade');
    }
  } else {
    const nearNode = ctx.resourceNodes.getNearbyNode(curPose.wx, curPose.ws, 5.2);
    if (nearNode && nearNode.cooldown <= 0) {
      if (st.lastInteractKind !== 'resource' || st.lastInteractNodeId !== nearNode.id) {
        st.lastInteractKind = 'resource';
        st.lastInteractNodeId = nearNode.id;
        const nName = getLang() === 'zh' ? nearNode.zhName : nearNode.enName;
        ctx.hud.setInteractPrompt(t('harvestPrompt', { name: nName }), 'harvest');
      }
    } else if (st.lastInteractKind !== 'none') {
      st.lastInteractKind = 'none';
      st.lastInteractNodeId = null;
      ctx.hud.setInteractPrompt(null);
    }
  }

  // Tick shield countdown pill once per second
  st.shieldHudTickAccum += dt;
  if (st.shieldHudTickAccum >= 1.0) {
    st.shieldHudTickAccum = 0;
    const remShield = getShieldRemainingSeconds(st.economyState.shieldUntil);
    if (remShield > 0) {
      ctx.hud.setEconomyHud(
        st.economyState.coins,
        remShield,
        st.economyState.bagCapacity,
        st.economyState.savedItems.length
      );
    }
  }

  // Periodic roadside building passive income auto-payout
  st.buildingIncomeTickAccum += dt;
  if (st.buildingIncomeTickAccum >= 5.0) {
    st.buildingIncomeTickAccum = 0;
    const inc = ctx.actions.getBuildingIncomeSummary();
    if (inc.ratePerMin > 0 && inc.nextClaimInSec <= 0 && inc.pendingCoins > 0) {
      void ctx.actions.handleClaimBuildingIncome(true);
    }
  }

  ctx.hud.setStreetPursuit(
    ctx.streetPursuit.stars,
    ctx.actions.getStreetPursuitCounterSide(WEAPONS[ctx.player.state.weapon].reach),
    ctx.streetPursuit.nearestM,
    ctx.streetPursuit.escapeProgress,
    ctx.streetPursuit.catchProgress
  );

  // VFX skill ground aim preview
  const vfxPose = ctx.actions.getLocalPoseForVfx();
  const playerVfxPos = ctx.world.worldAbsToVfxLocal(
    vfxPose.wx,
    vfxPose.wy,
    vfxPose.ws,
    _vfxOriginTmp
  );
  const armedAbilityId = ctx.abilitySystem.getArmedAbility();
  const uiBlocking = ctx.actions.isUiBlockingGameplay();
  if (st.radialSkillAimState && !uiBlocking) {
    st.radialAimRevealTimer += dt;
    const spec = ABILITY_BY_ID[st.radialSkillAimState.abilityId];
    const mods = ctx.relicManager.getModifiers();
    const { origin: aimOrigin, target: aimTarget } = ctx.actions.getRadialAimTargetVfx(
      st.radialSkillAimState.abilityId,
      st.radialSkillAimState.aim
    );
    ctx.world.updateAimPreview(
      spec.aimMode,
      aimOrigin,
      aimTarget,
      spec.radius * mods.radiusMul,
      spec.range,
      spec.accentHex,
      timeSec,
      Math.min(1, st.radialAimRevealTimer / 0.16),
      !ctx.combatFeel.overheated && ctx.abilitySystem.canCast(st.radialSkillAimState.abilityId)
    );
  } else if (armedAbilityId && !uiBlocking) {
    st.aimRevealTimer += dt;
    const spec = ABILITY_BY_ID[armedAbilityId];
    const mods = ctx.relicManager.getModifiers();
    _vfxFwdTmp.set(vfxPose.fwdX, 0, vfxPose.fwdZ);
    const pointerLocked = document.pointerLockElement === ctx.canvas;
    const aimTarget = ctx.world.raycastVfxGround(
      pointerLocked ? 0 : st.mouseNdcX,
      pointerLocked ? 0 : st.mouseNdcY,
      playerVfxPos,
      _vfxFwdTmp,
      spec.range,
      _vfxTargetTmp
    );
    ctx.world.updateAimPreview(
      spec.aimMode,
      playerVfxPos,
      aimTarget,
      spec.radius * mods.radiusMul,
      spec.range,
      spec.accentHex,
      timeSec,
      Math.min(1, st.aimRevealTimer / 0.18),
      !ctx.combatFeel.overheated && ctx.abilitySystem.canCast(armedAbilityId)
    );
  } else {
    ctx.world.hideAimPreview();
  }

  // Audio, 3D scene render & combat feedback
  ctx.audio.updateEngine(
    ctx.onFoot.state.active ? 0 : Math.abs(ctx.player.state.speed),
    !ctx.onFoot.state.active &&
      (ctx.player.state.nitroActive || ctx.player.state.turboShieldTimer > 0),
    ctx.player.state.crashed || ctx.onFoot.state.active,
    dt
  );
  ctx.audio.updateWeatherAmbience(
    ctx.weather.render.ambienceMode,
    ctx.weather.render.ambienceLevel,
    dt
  );
  const hpRatio = ctx.player.state.hp / ctx.player.getMaxHp();
  const combatVisible = !ctx.arcadeCityModal.isHallOpen();
  ctx.audio.updateCombatMusic(
    ctx.combatFeel.hitChain,
    combatVisible ? hpRatio : 1,
    dt,
    combatVisible && (ctx.relicManager.getPhase() === 'fighting' || ctx.combatFeel.hitChain > 0)
  );
  ctx.world.setLowHealth(hpRatio > 0 ? Math.max(0, 1 - hpRatio / 0.3) : 0);
  ctx.vfxHud.setCombatFeedback(
    ctx.combatFeel.hitChain,
    ctx.combatFeel.heat,
    ctx.combatFeel.overheated
  );

  if (!ctx.arcadeCityModal.isHallOpen()) {
    const hideVoxelGuide =
      st.skillModeEnabled ||
      armedAbilityId !== null ||
      st.radialSkillAimState !== null ||
      ctx.abilitySystem.hasLocalActiveAbility();
    const motion = ctx.motionInterpolation.sample(
      ctx.player.state,
      ctx.onFoot.state,
      st.currentBots,
      st.currentTraffic,
      solo && ctx.combatFeel.inHitstop ? 1 : ctx.simulationClock.alpha
    );
    renderRiders.length = 0;
    renderRiders.push(motion.local);
    for (let i = 0; i < remoteRiders.length; i++) renderRiders.push(remoteRiders[i]);
    for (let i = 0; i < motion.bots.length; i++) renderRiders.push(motion.bots[i]);
    ctx.world.renderFrame(
      motion.local,
      renderRiders,
      motion.traffic,
      dt,
      timeSec,
      ctx.items.visuals,
      ctx.traffic.getFallenCargo(),
      st.currentAnimals,
      ctx.weather.render,
      ctx.voxels,
      motion.foot,
      ctx.resourceNodes.getActiveNodes(),
      ctx.blueprints,
      st.intruderSitesBuf,
      st.namedBuildingsBuf,
      st.navTarget,
      hideVoxelGuide,
      ctx.streetPursuit.patrols,
      !ctx.bootLoader.isLoading()
    );
  }

  ctx.damageNumbers.update(dt);

  // Sync 10-skill bar cooldowns, dock elevation, Relic HUD & perf pill
  ctx.vfxHud.setBuildDockOffset(ctx.onFoot.state.active);
  ctx.hud.setBuildHotbarSkillFocus(ctx.onFoot.state.active && st.skillModeEnabled);
  ctx.vfxHud.setSelectedAbility(ctx.abilitySystem.getSelectedAbility());
  ctx.vfxHud.setArmed(armedAbilityId !== null);
  for (let i = 0; i < ABILITY_SPECS.length; i++) {
    const spec = ABILITY_SPECS[i];
    const rem = ctx.abilitySystem.getCooldownRemaining(spec.id);
    const ratio = ctx.abilitySystem.getCooldownRatio(spec.id);
    const total = ratio > 0.001 ? rem / ratio : spec.cooldown;
    ctx.vfxHud.setAbilityCooldown(spec.id, rem, total);
  }
  if (ctx.relicManager.isActive() && timeSec - st.lastRelicHudSyncSec >= 0.066) {
    st.lastRelicHudSyncSec = timeSec;
    ctx.vfxHud.syncRelicState(ctx.relicManager.getSnapshot());
  }
  if (st.pendingCoopInvite && nowPerfMs - st.pendingCoopInvite.seenAtMs > 10_000) {
    st.pendingCoopInvite = null;
    ctx.vfxHud.hideCoopInvite();
  }
  if (timeSec - st.lastVfxStatsSyncSec >= 0.35) {
    st.lastVfxStatsSyncSec = timeSec;
    ctx.vfxHud.updatePerfStats(ctx.world.getVfxStats(ctx.abilitySystem.getActiveCount()));
  }

  ctx.hud.setWeather(ctx.weather.render.current, ctx.weather.render.lightningFlash);
  ctx.hud.setEnragedWarning(ctx.ai.isAnyDeliveryEnraged());
  ctx.hud.setSniperState(ctx.items.getSniperHudState(), ctx.items.getSniperCandidates());
  ctx.hud.setOpenWorldMode(
    Boolean(ctx.player.state.freeRoam || ctx.onFoot.state.active),
    ctx.onFoot.state.active,
    ctx.onFoot.state.selectedBlock,
    ctx.onFoot.state.distToBike,
    Boolean(ctx.onFoot.state.aimHit)
  );
  ctx.actions.syncHudState();

  const showEmoteWheel =
    ctx.onFoot.state.active && !uiBlocking && !ctx.arcadeCityModal.isHallOpen();
  ctx.emoteWheel.setVisible(showEmoteWheel);
  if (showEmoteWheel) {
    ctx.emoteWheel.setActiveEmote(ctx.world.getLocalActiveEmote());
    ctx.emoteWheel.setStanceState(
      ctx.onFoot.state.stance,
      ctx.onFoot.state.slideTimer > 0,
      ctx.onFoot.state.rollTimer > 0
    );
  }
  ctx.hud.update(ctx.player.state, st.allRiders, st.pressedKeys, dt);

  // Lightweight 1Hz read-only perf snapshot for diagnostics
  st.perfFrameCount++;
  const perfElapsed = nowPerfMs - st.perfWindowStartMs;
  if (perfElapsed >= 1000) {
    const info = ctx.world.renderer.info;
    const renderStats = ctx.world.getLastRenderStats();
    st.perfSnapshot.drawCalls = renderStats.drawCalls;
    st.perfSnapshot.triangles = renderStats.triangles;
    st.perfSnapshot.geometries = info.memory.geometries;
    st.perfSnapshot.textures = info.memory.textures;
    st.perfSnapshot.fps = Math.round((st.perfFrameCount * 1000) / perfElapsed);
    ctx.actions.syncPerfViewportMetrics();
    st.perfFrameCount = 0;
    st.perfWindowStartMs = nowPerfMs;
  }
}

if (st.isPageHidden) {
  ctx.audio.setBackgroundPaused(true);
  startBackgroundHeartbeat();
} else {
  scheduleNextFrame();
}
