import './style.css';
import './ui/vfxCombatStyles.css';
import './ui/onboardingGuide.css';
import './ui/emoteWheel.css';
import * as THREE from 'three';
import { RetroAudio } from './audio/RetroAudio';
import { AiRivals, type AiOpenWorldContext, type BotSummary } from './game/AiRivals';
import { AnimalCallbacks, AnimalSpecies, AnimalSystem, CrossingAnimal } from './game/AnimalSystem';
import { ItemCallbacks, ItemSystem, getRiderWorldPos } from './game/ItemSystem';
import {
  AVATAR_COUNT,
  PIXEL_AVATARS,
  compressCustomAvatarFile,
  isValidCustomAvatarDataUrl,
  setCustomAvatar,
} from './game/PixelAvatars';
import {
  SavedCustomAvatar,
  renderSkinPortraitDataUrl,
  setPeerCustomSkin,
} from './game/CustomAvatarSystem';
import { InputState, ParticleKind, PlayerCallbacks, PlayerPhysics } from './game/PlayerPhysics';
import {
  BIKE_MOD_BY_ID,
  MAX_BIKE_MOD_LEVEL,
  UNLOCKABLE_WEAPONS,
  computeBuildingIncomeSummary,
  computeGarageModifiers,
  getNextModPrice,
  isWeaponUnlocked,
  loadGarageState,
  saveGarageState,
  type BikeModId,
  type BuildingIncomeSummary,
  type GarageState,
} from './game/GarageSystem';
import { OnFootController, OnFootInput } from './game/OnFootController';
import { BlueprintManager, SavedBlueprint } from './game/BlueprintSystem';
import { ResourceNodeManager } from './game/ResourceNodes';
import {
  SHOULDER_HALF_WIDTH,
  getLapNumber,
  openWorldGroundY,
  roadToWorldAbs,
  roadX,
  roadY,
  signedTrackDelta,
  wrapTrackS,
} from './game/RoadMath';
import { StaticObstacle, collectNearbyStaticObstacles } from './game/WorldObstacles';
import { getArcadeCityLocation, isNearArcadeCity } from './game/ArcadeCityLandmark';
import {
  CarItemEffectKind,
  TrafficHazardTarget,
  TrafficSkillEffect,
  TrafficSystem,
} from './game/TrafficSystem';
import {
  BLOCK_SPEC_BY_ID,
  BlockType,
  VoxelVehicleImpact,
  VoxelWorld,
  groundPlaceGy,
} from './game/VoxelWorld';
import {
  BIKE_PALETTES,
  CombatHitEvent,
  IntruderSiteVisual,
  ItemNetEvent,
  ItemType,
  NamedBuildingVisual,
  NavTargetVisual,
  PALM_FAN_WEAPON_ID,
  RiderRenderState,
  TrafficCar,
  VoxelNetEvent,
  WEAPONS,
  WeaponType,
  isWeaponType,
} from './game/types';
import {
  loadSessionState,
  saveSessionState,
  type SavedCameraMode,
  type SavedSessionState,
} from './game/SessionStateStore';
import { CameraMode, WorldRenderer } from './game/WorldRenderer';
import { WeatherCallbacks, WeatherId, WeatherSystem } from './game/WeatherSystem';
import { deliveryName, getLang, itemName, t, weaponName, weatherName } from './i18n';
import {
  ConnectionStatus,
  LobbyRoomSummary,
  MqttSync,
  PackSpawnTarget,
  RoomInfoSnapshot,
  RoomJoinResult,
  WeatherNetEvent,
} from './net/MqttSync';
import {
  EconomyState,
  GameAccount,
  GuestMigrationResult,
  IntruderRecord,
  MapMarker,
  MapOnlinePlayer,
  NamedBuilding,
  ServerBlueprint,
  ServerClient,
  createDefaultEconomyState,
  getShieldRemainingSeconds,
} from './net/ServerClient';
import { AiBuildBlock, AiBuilderModal } from './ui/AiBuilderModal';
import { getBootLoader } from './ui/BootLoader';
import { ArcadeCityModal } from './ui/ArcadeCityModal';
import { AvatarStudioModal } from './ui/AvatarStudioModal';
import { BlueprintSelectionInfo, EconomyModal, EconomyTab } from './ui/EconomyModal';
import { type BroadcastAccent, Hud, TouchInputPatch } from './ui/Hud';
import {
  HudCombatState,
  HudDrawerState,
  HudModalId,
  HudMode,
  HudSkillTrayState,
  LayoutManager,
  LayoutTier,
  PointerMode,
} from './ui/LayoutManager';
import { MinimapHud, MinimapRivalDot } from './ui/MinimapHud';
import { PlayersModal } from './ui/PlayersModal';
import { ANIMAL_ICON_MAP, WEAPON_ICON_MAP, WEATHER_ICON_MAP, type PixelIconId } from './ui/PixelIcons';
import { WebSshModal } from './ui/WebSshModal';
import {
  WorldMapBuildingCenter,
  WorldMapModal,
  WorldMapRemotePlayer,
  WorldMapSnapshot,
} from './ui/WorldMapModal';
import { DamageNumbers } from './ui/DamageNumbers';
import { EmoteWheel } from './ui/EmoteWheel';
import { OnboardingGuide, type OnboardingTelemetry } from './ui/OnboardingGuide';
import type { RadialWheelAim } from './ui/RadialWheelOverlay';
import { VfxCombatHud } from './ui/VfxCombatHud';
import { AbilitySystem, type AbilityTrafficQuery } from './vfx/abilities/AbilitySystem';
import { ABILITY_BY_ID, ABILITY_SPECS } from './vfx/abilities/AbilitySpecs';
import type {
  AbilityHitZone,
  AbilityId,
  AbilityUpgradeModifiers,
  QualityLevel,
  RelicNetEvent,
  SkillNetEvent,
} from './vfx/types';
import {
  RelicLastStandManager,
  type RelicStateSnapshot,
} from './gameplay/relic/RelicLastStandManager';
import { StreetPursuit, type CounterSide } from './gameplay/StreetPursuit';
import { CombatFeel, combatImpactTier, MELEE_BUFFER_SEC, SOLO_MELEE_REACH_BONUS, type CombatImpactTier } from './game/CombatFeel';
import { FixedStepClock, FIXED_STEP_SEC } from './game/FixedStepClock';
import { RenderInterpolation } from './game/RenderInterpolation';

const STORAGE_NAME_KEY = 'vibemoto_name';
const STORAGE_COLOR_KEY = 'vibemoto_color';
const STORAGE_AVATAR_KEY = 'vibemoto_avatar';
const STORAGE_CUSTOM_AVATAR_KEY = 'vibemoto_custom_avatar';
const STORAGE_ONBOARDING_REWARD_KEY = 'vibemoto_onboarding_reward_v2';
const ONBOARDING_REWARD_COINS = 150;
const HIGHWAY_SKILL_NITRO_COST = 28;
const WEAPON_WHEEL_TIME_SCALE = 0.38;
const NEARBY_REAL_RANGE_M = 180;

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore restricted storage contexts
  }
}

function removeStorage(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore restricted storage contexts
  }
}

function hashIdToColorIdx(id: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h % BIKE_PALETTES.length;
}

function loadOrCreatePlayerName(): string {
  const saved = readStorage(STORAGE_NAME_KEY)?.trim().slice(0, 14);
  if (saved && saved.length > 0) return saved;
  const num = Math.floor(100 + Math.random() * 900);
  const generated = `RIDER_${num}`;
  writeStorage(STORAGE_NAME_KEY, generated);
  return generated;
}

function loadSavedColorIdx(): number | null {
  const raw = readStorage(STORAGE_COLOR_KEY);
  if (raw === null) return null;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return parsed % BIKE_PALETTES.length;
}

function loadSavedAvatarIdx(): number | null {
  const raw = readStorage(STORAGE_AVATAR_KEY);
  if (raw === null) return null;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return parsed % AVATAR_COUNT;
}

function loadSavedCustomAvatar(): string | null {
  const raw = readStorage(STORAGE_CUSTOM_AVATAR_KEY);
  if (raw && isValidCustomAvatarDataUrl(raw)) {
    return raw;
  }
  return null;
}

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
const hudContainer = document.getElementById('hud') as HTMLElement | null;
if (!canvas || !hudContainer) {
  throw new Error('Missing #game-canvas or #hud root elements');
}
const bootLoader = getBootLoader();

const initialName = loadOrCreatePlayerName();
const savedColor = loadSavedColorIdx();
const savedAvatar = loadSavedAvatarIdx();
const initialCustomAvatar = loadSavedCustomAvatar();

const world = new WorldRenderer(canvas);
const audio = new RetroAudio();
audio.prepareSamples();
const combatFeel = new CombatFeel();
const simulationClock = new FixedStepClock();
const motionInterpolation = new RenderInterpolation();
const traffic = new TrafficSystem('global');
const ai = new AiRivals();
const items = new ItemSystem();
const streetPursuit = new StreetPursuit();
const animals = new AnimalSystem('global');
const weather = new WeatherSystem('global');
const voxels = new VoxelWorld('global');
const onFoot = new OnFootController();
const resourceNodes = new ResourceNodeManager();
const blueprints = new BlueprintManager();

let economyState: EconomyState = createDefaultEconomyState();
let garageState: GarageState = loadGarageState();
let savedBlueprints: ServerBlueprint[] = [];
let mapMarkers: MapMarker[] = [];
let intruderRecords: IntruderRecord[] = [];
let namedBuildings: NamedBuilding[] = [];
let mapOnlinePlayers: MapOnlinePlayer[] = [];
let savedCustomAvatars: SavedCustomAvatar[] = [];
let activeCustomAvatarId = '';

function getLocalVoiceAvatarIdx(): number | undefined {
  return activeCustomAvatarId ? undefined : player.state.avatarIdx;
}
let offTrackElapsedSec = 0;
let trackInfoHidden = false;
let mapUiRefreshAccum = 0;
let mapNetRefreshAccum = 0;
let intruderSitesBuf: IntruderSiteVisual[] = [];
let namedBuildingsBuf: NamedBuildingVisual[] = [];
let navTarget: NavTargetVisual | null = null;
let shieldHudTickAccum = 0;
let buildingIncomeTickAccum = 0;
let buildingIncomeClaiming = false;
let lastBlockSlowToastMs = 0;
let lastInteractKind: 'none' | 'computer' | 'resource' | 'blueprint' | 'arcade' = 'none';
let lastInteractNodeId: string | null = null;
const pendingBuildQueue: { gx: number; gy: number; gz: number; b: BlockType }[] = [];
let buildQueueSfxCounter = 0;

const footTouchState = {
  forward: 0,
  strafe: 0,
  jump: false,
  sprint: false,
};
let mobileJumpHoldSec = 0;
let mobileJumpPressedPulse = false;

function clearMobileJumpPulse(): void {
  mobileJumpHoldSec = 0;
  mobileJumpPressedPulse = false;
  footTouchState.jump = false;
}

function triggerMobileFootJumpPulse(heldMs: number): void {
  if (!onFoot.state.active || isUiBlockingGameplay()) return;
  audio.unlock();
  // The shared button reserves a full long press for the action wheel.
  // Brief presses still distinguish a tap-hop from a committed high jump.
  mobileJumpHoldSec = heldMs >= 90 ? 0.17 : 0;
  mobileJumpPressedPulse = true;
}
let pendingLookYaw = 0;
let pendingLookPitch = 0;
let pendingFootJump = false;
let pendingRideWheelie = false;
let dragLookPointerId: number | null = null;
let dragLookLastX = 0;
let dragLookLastY = 0;
let dragLookMoved = 0;
let dragLookDownMs = 0;
let dragLookButton = -1;
const footInputBuf: OnFootInput = {
  forward: 0,
  strafe: 0,
  jump: false,
  sprint: false,
  lookYawDelta: 0,
  lookPitchDelta: 0,
};

const GAS_STATION_STOPS = [420, 1620] as const;
let gasRefillCooldown = 0;

const pressedKeys = new Set<string>();
const touchState: {
  left: boolean;
  right: boolean;
  brake: boolean;
  nitro: boolean;
  wheelie: boolean;
  attackLeft: boolean;
  attackRight: boolean;
  attackAuto: boolean;
  analogSteer: number | null;
} = {
  left: false,
  right: false,
  brake: false,
  nitro: false,
  wheelie: false,
  attackLeft: false,
  attackRight: false,
  attackAuto: false,
  analogSteer: null,
};
let touchModeActive =
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(pointer: coarse)').matches;

const inputState: InputState = {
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
};

let gyroSteer: number | null = null;
let lastLap = 1;

// Reusable frame arrays (zero per-frame allocations)
const combatTargets: RiderRenderState[] = [];
const allRiders: RiderRenderState[] = [];

let lastOnlineCount = 1;
let lastConnStatus: ConnectionStatus = 'connecting';

// Forward declarations wired cleanly before mqtt.connect()
let player!: PlayerPhysics;
let hud!: Hud;
let itemCallbacks!: ItemCallbacks;
let serverClient!: ServerClient;
let webSshModal!: WebSshModal;
let aiBuilderModal!: AiBuilderModal;
let economyModal!: EconomyModal;
let worldMapModal!: WorldMapModal;
let playersModal!: PlayersModal;
let arcadeCityModal!: ArcadeCityModal;
let onboardingGuide!: OnboardingGuide;
const ARCADE_CITY_LOC = getArcadeCityLocation();

function clearArcadeCityVoxels(): void {
  const toRemove: Array<{ gx: number; gy: number; gz: number }> = [];
  for (const entry of voxels.values()) {
    const bx = entry.gx + 0.5;
    const bs = entry.gz + 0.5;
    const dCenter = Math.hypot(
      bx - ARCADE_CITY_LOC.worldX,
      signedTrackDelta(bs, ARCADE_CITY_LOC.worldS)
    );
    const dEntrance = Math.hypot(
      bx - ARCADE_CITY_LOC.entranceX,
      signedTrackDelta(bs, ARCADE_CITY_LOC.entranceS)
    );
    if (dCenter <= 19 || dEntrance <= 16) {
      toRemove.push({ gx: entry.gx, gy: entry.gy, gz: entry.gz });
    }
  }
  for (let i = 0; i < toRemove.length; i++) {
    const b = toRemove[i];
    voxels.removeBlock(b.gx, b.gy, b.gz, false);
  }
}

clearArcadeCityVoxels();
let onboardingAutoStarted = false;
let onboardingBootDoneAtMs: number | null = null;
let guideMeleeCount = 0;
let guideJumpWheelieCount = 0;
let guideSkillCastCount = 0;
let guideNitroOrItemCount = 0;
let guideBlockPlacedCount = 0;
let guideWorldMapOpenCount = 0;
let guideShopOpenCount = 0;
let prevGuideAttackActive = false;
let prevGuideJumpWheelieActive = false;
let prevGuideNitroActive = false;
let prevGuideWorldMapOpen = false;
let prevGuideShopOpen = false;
let avatarStudioModal!: AvatarStudioModal;
let minimapHud!: MinimapHud;
let damageNumbers!: DamageNumbers;
let abilitySystem!: AbilitySystem;
let relicManager!: RelicLastStandManager;
let vfxHud!: VfxCombatHud;
let handleIncomingSkillEventRef: ((ev: SkillNetEvent) => void) | null = null;
let handleIncomingRelicEventRef: ((ev: RelicNetEvent) => void) | null = null;
let handleIncomingWeatherEventRef: ((ev: WeatherNetEvent) => void) | null = null;
let restoredSessionOnBoot = false;
let sessionPersistenceReady = false;
let lastSessionAutosaveMs = 0;

function resetCombatFlow(): void {
  combatFeel.reset();
  motionInterpolation.reset();
  player.clearAttackBuffer();
  onFootMeleeCooldown = footMeleeBuffer = footMeleeContact = 0;
  pendingFootJump = pendingRideWheelie = false;
  clearMobileJumpPulse();
}

function resetStreetPursuit(): void {
  streetPursuit.reset();
  items.clearPoliceCounterTargets();
  hud?.setStreetPursuit(0, 0, null, 0, 0);
}

function spawnPackWarpFx(target: PackSpawnTarget): void {
  resetStreetPursuit();
  resetCombatFlow();
  if (onFoot.state.active) {
    exitPointerLockSafe();
    onFoot.mountBike();
  }
  player.spawnAt(target.s, target.x, target.speed);
  animals.setSpawnSafeOrigin(target.s);
  lastLap = getLapNumber(player.state.s);
  audio.playSpawnChime();
  world.spawnParticles(
    target.s,
    target.x,
    0.85,
    24,
    0x00f5d4,
    8.0,
    0.18,
    0.55,
    6,
    target.speed * 0.45
  );
  hud.showToast(t('packSpawn', { name: target.targetName }), 'cyan', 'bolt');
}

const mqtt = new MqttSync(
  initialName,
  savedColor ?? 0,
  savedAvatar ?? 0,
  {
    onStatus(status: ConnectionStatus) {
      lastConnStatus = status;
      lastOnlineCount = mqtt.getOnlineCount();
      hud.setConnectionStatus(status, lastOnlineCount);
    },
    onInitialPackSpawn(target: PackSpawnTarget) {
      if (restoredSessionOnBoot) return;
      spawnPackWarpFx(target);
    },
    onIncomingHit(ev: CombatHitEvent) {
      if (ev.to !== mqtt.clientId) return;
      if (ev.weapon === 7) {
        applyLocalWandHit(ev.knockX);
        return;
      }
      if (!player.canTakeCombatHit()) return;
      const isKo = player.applyExternalHit(ev.dmg, ev.knockX, ev.ko);
      const attacker = mqtt.getRemoteRiders().find((r) => r.id === ev.from);
      if (attacker) {
        const source = getRiderWorldPos(attacker);
        showLocalDamageFrom(source.wx, source.ws, isKo || ev.dmg >= 38);
      } else {
        showLocalDamageDirection(ev.knockX, 0, isKo);
      }
      if (onFoot.state.active) {
        onFoot.applyKnockback(ev.knockX * 0.65, 0, isKo ? 6.4 : 4.2);
        world.triggerLocalHitReaction(isKo || ev.dmg >= 25);
      }

      audio.playCombatImpact(ev.weapon, combatImpactTier(ev.dmg, isKo));
      audio.playHurtVoice(isKo, false, getLocalVoiceAvatarIdx());
      if (isKo) {
        audio.playCrash();
      }
      world.triggerShake(isKo ? 0.65 : 0.36, isKo ? 0.38 : 0.22);
      world.spawnParticles(
        player.state.s,
        player.state.x,
        0.95,
        isKo ? 20 : 12,
        isKo ? 0xff2a54 : 0xffd166,
        9.0,
        0.18,
        0.48,
        14,
        player.state.speed * 0.35
      );
      world.spawnHitPopup(
        isKo ? 'KO' : ev.weapon === 1 ? 'BONK' : ev.weapon === 2 ? 'SMACK' : 'POW',
        player.state.s,
        player.state.x,
        1.75
      );
      hud.showToast(
        isKo ? t('koBy', { name: ev.fromName }) : t('hitBy', { name: ev.fromName }),
        'red',
        isKo ? 'skull' : 'blast'
      );
    },
    onItemEvent(ev: ItemNetEvent) {
      items.handleNetEvent(ev, player.state, itemCallbacks);
    },
    onSkillEvent(ev: SkillNetEvent) {
      handleIncomingSkillEventRef?.(ev);
    },
    onRelicEvent(ev: RelicNetEvent) {
      handleIncomingRelicEventRef?.(ev);
    },
    onVoxelEvent(ev: VoxelNetEvent) {
      if (ev.op === 'set' && ev.b && ev.b >= 1 && ev.b <= 10) {
        voxels.setBlock(ev.gx, ev.gy, ev.gz, ev.b as BlockType, true, ev.ownerId, ev.ownerName);
      } else if (ev.op === 'del') {
        voxels.removeBlock(ev.gx, ev.gy, ev.gz);
      }
    },
    onWeatherEvent(ev: WeatherNetEvent) {
      handleIncomingWeatherEventRef?.(ev);
    },
    onRemoteCustomAvatar(peerId: string, dataUrl: string | null) {
      setCustomAvatar(peerId, dataUrl);
    },
    onRemoteCustomSkin(peerId: string, skin) {
      setPeerCustomSkin(peerId, skin);
    },
    onPeerEvent(msg: string) {
      hud.showToast(msg, 'cyan', 'globe');
    },
    onRoomPasswordRequired(roomSlug: string, reason?: 'password_required' | 'wrong_password') {
      clearHeldInputs();
      hud.setRoomInfo(roomSlug, true);
      hud.openHomeModal(
        roomSlug,
        t(reason === 'wrong_password' ? 'wrongPassword' : 'passwordRequired'),
        true
      );
    },
    onRoomInfoChange(info: RoomInfoSnapshot) {
      hud.setRoomInfo(info.room, info.locked, info.title, info.isHost);
      if (weather.getRoom() !== info.room) {
        syncDeterministicRoomSystems(info.room);
      }
      if (hud.isHomeAuthLocked()) {
        hud.closeHomeModal(true);
      }
    },
    onLobbyRoomsChange(rooms: LobbyRoomSummary[]) {
      hud.setLobbyRooms(rooms);
    },
  },
  initialCustomAvatar
);

const colorIdx = savedColor ?? hashIdToColorIdx(mqtt.clientId);
if (savedColor === null) {
  writeStorage(STORAGE_COLOR_KEY, String(colorIdx));
  mqtt.setColor(colorIdx);
}

const initialAvatar = savedAvatar ?? colorIdx % AVATAR_COUNT;
if (savedAvatar === null) {
  writeStorage(STORAGE_AVATAR_KEY, String(initialAvatar));
  mqtt.setAvatar(initialAvatar);
}

if (initialCustomAvatar) {
  setCustomAvatar(mqtt.clientId, initialCustomAvatar);
}

player = new PlayerPhysics(mqtt.clientId, initialName, colorIdx, initialAvatar, getStreetPursuitCounterSide);

let vfxCombatModalState: 'none' | 'upgrade' | 'gameover' = 'none';
const layoutManager = new LayoutManager();

function computeHudState(): {
  mode: HudMode;
  combat: HudCombatState;
  drawer: HudDrawerState;
  skillTray: HudSkillTrayState;
  modal: HudModalId;
} {
  const mode: HudMode = onFoot?.state.active
    ? 'on-foot'
    : player?.state.freeRoam
      ? 'free-roam'
      : 'riding';
  const combat: HudCombatState = relicManager?.isActive()
    ? 'relic'
    : abilitySystem?.getArmedAbility() !== null && abilitySystem?.getArmedAbility() !== undefined
      ? 'armed'
      : 'idle';
  const drawer: HudDrawerState = hud?.isDrawerOpen() ? 'open' : 'closed';
  const skillTray: HudSkillTrayState =
    typeof vfxHud?.isExpanded === 'function'
      ? vfxHud.isExpanded()
        ? 'expanded'
        : 'collapsed'
      : document.documentElement.dataset.skillTray === 'expanded'
        ? 'expanded'
        : 'collapsed';

  let modal: HudModalId = 'none';
  if (vfxCombatModalState !== 'none') {
    modal = vfxCombatModalState;
  } else if (hud?.isHomeModalOpen()) {
    modal = 'home';
  } else if (hud?.isServerModalOpen()) {
    modal = 'server';
  } else if (worldMapModal?.isOpen()) {
    modal = 'map';
  } else if (playersModal?.isOpen()) {
    modal = 'players';
  } else if (economyModal?.isOpen()) {
    modal = 'economy';
  } else if (avatarStudioModal?.isOpen()) {
    modal = 'avatar';
  } else if (aiBuilderModal?.isOpen()) {
    modal = 'ai';
  } else if (webSshModal?.isOpen()) {
    modal = 'ssh';
  } else if (arcadeCityModal?.isOpen()) {
    modal = 'arcade';
  }

  return { mode, combat, drawer, skillTray, modal };
}

function syncHudState(): void {
  const st = computeHudState();
  layoutManager.syncStateAttr('mode', st.mode);
  layoutManager.syncStateAttr('combat', st.combat);
  layoutManager.syncStateAttr('drawer', st.drawer);
  layoutManager.syncStateAttr('skillTray', st.skillTray);
  layoutManager.syncStateAttr('modal', st.modal);

  if (minimapHud) {
    const tier = layoutManager.getState().tier;
    const isMobileTier = tier === 'mobile-portrait' || tier === 'mobile-landscape';
    minimapHud.setAutoCollapsed(isMobileTier && st.combat === 'relic');
  }
}

layoutManager.subscribe((state) => {
  touchModeActive = state.pointer === 'coarse';
  syncHudState();
});

function isUiBlockingGameplay(): boolean {
  return (
    hud.isEditingName() ||
    hud.isHomeModalOpen() ||
    hud.isServerModalOpen() ||
    Boolean(webSshModal?.isOpen()) ||
    Boolean(aiBuilderModal?.isOpen()) ||
    Boolean(economyModal?.isOpen()) ||
    Boolean(worldMapModal?.isOpen()) ||
    Boolean(playersModal?.isOpen()) ||
    Boolean(avatarStudioModal?.isOpen()) ||
    Boolean(arcadeCityModal?.isOpen()) ||
    Boolean(vfxHud?.isModalOpen())
  );
}

function getStreetPursuitCounterSide(reach: number): CounterSide {
  if (relicManager?.isActive() || isUiBlockingGameplay()) return 0;
  const rider = player.state;
  const car = items.findPoliceCounter(rider, reach) ?? streetPursuit.findCounter(rider, reach);
  return car ? (car.x < rider.x ? 1 : 2) : 0;
}

function updateRoomUrlParam(roomSlug: string): void {
  try {
    const url = new URL(window.location.href);
    if (roomSlug === 'global') {
      url.searchParams.delete('room');
    } else {
      url.searchParams.set('room', roomSlug);
    }
    url.searchParams.delete('pwd');
    url.searchParams.delete('password');
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  } catch {
    // Ignore restricted history contexts
  }
}

function copyTextToClipboard(text: string): void {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    navigator.clipboard.writeText(text).catch(() => {
      fallbackCopyText(text);
    });
    return;
  }
  fallbackCopyText(text);
}

function fallbackCopyText(text: string): void {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    ta.style.pointerEvents = 'none';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
  } catch {
    // Ignore restricted clipboard contexts
  }
}

function clearHeldInputs(): void {
  hud?.cancelRadialWheels();
  pressedKeys.clear();
  touchState.left = false;
  touchState.right = false;
  touchState.brake = false;
  touchState.nitro = false;
  touchState.wheelie = false;
  touchState.attackLeft = false;
  touchState.attackRight = false;
  touchState.attackAuto = false;
  touchState.analogSteer = null;
  footTouchState.forward = 0;
  footTouchState.strafe = 0;
  clearMobileJumpPulse();
  footTouchState.sprint = false;
  dragLookPointerId = null;
  pendingLookYaw = 0;
  pendingLookPitch = 0;
  pendingFootJump = pendingRideWheelie = false;
  footMeleeBuffer = footMeleeContact = 0;
  player.clearAttackBuffer();
  inputState.throttle = false;
  inputState.brake = false;
  inputState.left = false;
  inputState.right = false;
  inputState.analogSteer = 0;
  inputState.nitro = false;
  inputState.wheelie = false;
  inputState.attackLeft = false;
  inputState.attackRight = false;
  inputState.attackAuto = false;
  player.setInput(inputState);
}

function toggleMute(): boolean {
  const nextMuted = !audio.isMuted();
  audio.setMuted(nextMuted);
  hud.setMuted(nextMuted);
  return nextMuted;
}

const STORAGE_VISUAL_STYLE_KEY = 'vibemoto_visual_style_v1';

function togglePixelScale(): number {
  const nextScale = world.pixelScale === 1 ? 2 : 1;
  world.setPixelScale(nextScale);
  hud.setPixelScale(nextScale);
  writeStorage(STORAGE_VISUAL_STYLE_KEY, nextScale === 2 ? 'pixel' : 'hq');
  return nextScale;
}

function cycleCamera(): number {
  if (onFoot.state.active) {
    const mode = onFoot.cycleCameraMode();
    hud.setOnFootCameraMode(mode);
    const key = mode === 0 ? 'camFpOnFoot' : mode === 1 ? 'camTpRearOnFoot' : 'camTpFrontOnFoot';
    hud.showToast(t(key), 'cyan', 'camera');
    saveCurrentSessionState();
    return mode;
  }
  world.cameraMode = ((world.cameraMode + 1) % 3) as CameraMode;
  hud.setCameraMode(world.cameraMode);
  saveCurrentSessionState();
  return world.cameraMode;
}

function exitPointerLockSafe(): void {
  try {
    if (document.pointerLockElement) {
      document.exitPointerLock?.();
    }
  } catch {
    // Ignore restricted pointer lock contexts
  }
}

function toggleDismount(): void {
  audio.unlock();
  if (isUiBlockingGameplay()) return;
  if (onFoot.isWandCollapsed() || player.isWandCollapsed()) return;
  hud.cancelRadialWheels();
  motionInterpolation.reset();
  pendingFootJump = pendingRideWheelie = false;
  onFootMeleeCooldown = footMeleeBuffer = footMeleeContact = 0;
  if (!onFoot.state.active) {
    if (hud.hasStoredMaterialWheelSelection()) {
      const savedBlock = hud.getSavedMaterialBlock();
      if (savedBlock !== null) {
        onFoot.selectBlock(savedBlock);
      }
    }
    resetStreetPursuit();
    const bikePose = player.parkForDismount();
    onFoot.dismountFromBike(bikePose.wx, bikePose.wy, bikePose.ws, bikePose.yaw, voxels);
    hud.setOnFootCameraMode(onFoot.state.cameraMode);
    touchState.left = false;
    touchState.right = false;
    touchState.brake = false;
    touchState.nitro = false;
    touchState.wheelie = false;
    touchState.analogSteer = null;
    footTouchState.forward = 0;
    footTouchState.strafe = 0;
    clearMobileJumpPulse();
    footTouchState.sprint = false;
    dragLookPointerId = null;
    dragLookButton = -1;
    audio.playDismount(true);
    const isZh = getLang() === 'zh';
    const dismountMsg = touchModeActive
      ? isZh
        ? '已下车建造'
        : 'ON FOOT'
      : isZh
        ? '已下车建造 · F上车'
        : 'ON FOOT · LMB BREAK / RMB PLACE · F MOUNT';
    hud.showToast(dismountMsg, 'cyan', 'cube');
  } else {
    exitPointerLockSafe();
    const far = onFoot.state.distToBike > 6.0;
    const pose = far ? onFoot.summonBikeNearPlayer(voxels) : onFoot.mountBike();
    if (far) {
      onFoot.mountBike();
    }
    player.remountAt(pose.wx, pose.wy, pose.ws, pose.yaw);
    footTouchState.forward = 0;
    footTouchState.strafe = 0;
    clearMobileJumpPulse();
    footTouchState.sprint = false;
    dragLookPointerId = null;
    dragLookButton = -1;
    audio.playDismount(false);
    hud.showToast(far ? t('summonBikeToast') : t('mountToast'), 'gold', 'bike');
  }
  syncHudState();
  saveCurrentSessionState();
}

function returnToTrack(): void {
  audio.unlock();
  resetStreetPursuit();
  resetCombatFlow();
  if (onFoot.state.active) {
    exitPointerLockSafe();
    onFoot.mountBike();
  }
  player.returnToTrack();
  audio.playSpawnChime();
  hud.showToast(t('backToTrackToast'), 'cyan', 'road');
  saveCurrentSessionState();
}

function getBlueprintSelectionInfo(): BlueprintSelectionInfo {
  const b = blueprints.getSelectionBounds();
  return {
    pos1: blueprints.getPos1(),
    pos2: blueprints.getPos2(),
    sizeX: b?.sizeX,
    sizeY: b?.sizeY,
    sizeZ: b?.sizeZ,
    blockCount: b ? (voxels.getBlockCount() > 0 ? countSelectedVoxels(b) : 0) : undefined,
  };
}

function countSelectedVoxels(b: { minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number }): number {
  let c = 0;
  for (let x = b.minX; x <= b.maxX; x++) {
    for (let y = b.minY; y <= b.maxY; y++) {
      for (let z = b.minZ; z <= b.maxZ; z++) {
        if (voxels.hasBlock(x, y, z)) c++;
      }
    }
  }
  return c;
}

function getLocalOwnerIdForIncome(): string {
  return serverClient.getAccount()?.id || 'guest_local';
}

function getBuildingIncomeSummary(): BuildingIncomeSummary {
  const ownerId = getLocalOwnerIdForIncome();
  const ownedBlocks = voxels.countOwnedBlocks(ownerId);
  const namedCount = namedBuildings.filter((b) => b.ownerId === ownerId).length;
  const shieldActive = getShieldRemainingSeconds(economyState.shieldUntil) > 0;
  return computeBuildingIncomeSummary(
    ownedBlocks,
    namedCount,
    shieldActive,
    economyState.lastBuildingClaimAt ?? 0
  );
}

function syncEconomyUi(next: EconomyState): void {
  economyState = next;
  if (next.garage) {
    garageState = next.garage;
    saveGarageState(garageState);
    syncGarageToControllers(false);
  }
  const shieldSec = getShieldRemainingSeconds(next.shieldUntil);
  hud.setEconomyHud(next.coins, shieldSec, next.bagCapacity, next.savedItems.length);
  hud.setInventoryCounts(next.inventory);
  aiBuilderModal?.updateInventory(next.inventory);
  if (economyModal?.isOpen()) {
    economyModal.refreshState(
      next,
      player.state.heldItems,
      savedBlueprints,
      getBlueprintSelectionInfo(),
      garageState,
      player.state.weapon,
      getBuildingIncomeSummary()
    );
  }
}

function syncGarageToControllers(healAddedHp = false): void {
  const gMods = computeGarageModifiers(garageState);
  const relicMods = relicManager?.getModifiers();
  const prevMaxHp = player.getMaxHp();
  player.setGarageModifiers(gMods);
  player.setUnlockedWeapons(garageState.unlockedWeapons);
  const nextMaxHp = 100 + gMods.maxHpBonus + (relicMods?.maxHpBonus ?? 0);
  player.setMaxHp(nextMaxHp);
  if (healAddedHp && nextMaxHp > prevMaxHp && !player.state.crashed) {
    player.state.hp = Math.min(nextMaxHp, player.state.hp + (nextMaxHp - prevMaxHp));
  }
  hud?.setUnlockedWeapons(garageState.unlockedWeapons);
}

async function handleUpgradeBikeMod(modId: BikeModId): Promise<boolean> {
  const spec = BIKE_MOD_BY_ID[modId];
  const curLv = garageState.mods[modId] ?? 0;
  const price = getNextModPrice(garageState, modId);
  if (price === null || curLv >= MAX_BIKE_MOD_LEVEL) {
    hud.showToast(`${spec.zhName} 已达满级`, 'gold', 'shop');
    return false;
  }
  const res = await serverClient.upgradeGarageMod(modId, garageState);
  if (!res.ok) {
    hud.showToast(res.error || '金币不足', 'red', 'warning');
    return false;
  }
  garageState = res.garage;
  saveGarageState(garageState);
  syncGarageToControllers(true);
  syncEconomyUi(res.state);
  audio.playShopBuy();
  const newLv = res.level ?? garageState.mods[modId];
  hud.showToast(`${spec.zhName} 升级至 LV.${newLv}！`, 'gold', spec.icon);
  return true;
}

async function handleBuyOrEquipWeapon(weaponId: WeaponType): Promise<boolean> {
  if (isWeaponUnlocked(garageState, weaponId)) {
    player.cycleWeapon(weaponId);
    audio.playUiClick();
    hud.showToast(`已装备：${weaponName(weaponId)}`, 'cyan', WEAPON_ICON_MAP[weaponId]);
    if (economyModal?.isOpen()) {
      economyModal.refreshState(
        economyState,
        player.state.heldItems,
        savedBlueprints,
        getBlueprintSelectionInfo(),
        garageState,
        player.state.weapon,
        getBuildingIncomeSummary()
      );
    }
    return true;
  }
  const meta = UNLOCKABLE_WEAPONS.find((w) => w.id === weaponId);
  if (!meta) return false;
  const res = await serverClient.unlockGarageWeapon(weaponId, garageState);
  if (!res.ok) {
    hud.showToast(res.error || '金币不足', 'red', 'warning');
    return false;
  }
  garageState = res.garage;
  saveGarageState(garageState);
  syncGarageToControllers(false);
  player.cycleWeapon(weaponId);
  syncEconomyUi(res.state);
  audio.playShopBuy();
  hud.showToast(`已解锁并装备：${weaponName(weaponId)}！`, 'gold', WEAPON_ICON_MAP[weaponId]);
  return true;
}

async function handleClaimBuildingIncome(isAuto = false): Promise<number> {
  if (buildingIncomeClaiming) return 0;
  const summary = getBuildingIncomeSummary();
  if (summary.ratePerMin <= 0 || summary.nextClaimInSec > 0 || summary.pendingCoins <= 0) {
    if (!isAuto && summary.ratePerMin <= 0) {
      hud.showToast(
        touchModeActive
          ? '请先下车在路边放置 ≥4 块方块或命名建筑'
          : '请先按 F 下车在路边放置 ≥4 块方块或命名建筑',
        'cyan',
        'home'
      );
    }
    return 0;
  }
  buildingIncomeClaiming = true;
  try {
    const res = await serverClient.claimBuildingIncome(
      mqtt.getRoomInfo().room,
      summary.ownedBlocks,
      summary.namedCount
    );
    if (!res.ok || res.earnedCoins <= 0) {
      if (!isAuto && res.error) {
        hud.showToast(res.error, 'red', 'warning');
      }
      return 0;
    }
    syncEconomyUi(res.state);
    audio.playFuelChime();
    const shieldTag = summary.shieldActive ? ' · 护盾+25%' : '';
    hud.showToast(
      `路边建筑收益 +${res.earnedCoins} 金币${shieldTag}`,
      'gold',
      'coin'
    );
    return res.earnedCoins;
  } finally {
    buildingIncomeClaiming = false;
  }
}

function syncIntruderVisuals(): void {
  hud.setIntruderBadge(intruderRecords.length);
  intruderSitesBuf = intruderRecords.slice(0, 16).map((r) => ({
    id: r.id,
    gx: r.gx,
    gy: r.gy,
    gz: r.gz,
    intruderName: r.intruderName,
    buildingName: r.buildingName,
    liveWx: r.liveWx,
    liveWs: r.liveWs,
    online: r.online,
    createdAt: r.createdAt,
  }));
}

function syncNamedBuildingVisuals(): void {
  namedBuildingsBuf = namedBuildings.slice(0, 24).map((b) => ({
    id: b.id,
    name: b.name,
    ownerName: b.ownerName,
    gx: b.gx,
    gy: b.gy,
    gz: b.gz,
  }));
}

function startNavigation(wx: number, ws: number, label: string): void {
  const cleanName = label.trim() || `(${Math.round(wx)}, ${Math.round(wrapTrackS(ws))})`;
  navTarget = { name: cleanName, wx, ws: wrapTrackS(ws) };
  audio.playUiClick();
  hud.showToast(t('navStartedToast', { label: cleanName }), 'cyan', 'map');
  if (worldMapModal?.isOpen() || playersModal?.isOpen()) {
    const snap = buildWorldMapSnapshot(mqtt.getRemoteRiders());
    if (worldMapModal?.isOpen()) worldMapModal.updateData(snap);
    if (playersModal?.isOpen()) playersModal.updateData(snap);
  }
}

function cancelNavigation(silent = false): void {
  if (!navTarget) return;
  navTarget = null;
  hud.setNavigationHud(null);
  if (!silent) {
    audio.playUiClick();
    hud.showToast(t('navCancelledToast'), 'gold', 'map');
  }
  if (worldMapModal?.isOpen() || playersModal?.isOpen()) {
    const snap = buildWorldMapSnapshot(mqtt.getRemoteRiders());
    if (worldMapModal?.isOpen()) worldMapModal.updateData(snap);
    if (playersModal?.isOpen()) playersModal.updateData(snap);
  }
}

let localEmoteSeq = 0;

function syncLocalOnFootToPlayerState(): void {
  if (onFoot.state.active) {
    player.state.onFoot = true;
    player.state.footWx = onFoot.state.wx;
    player.state.footWy = onFoot.state.wy;
    player.state.footWs = onFoot.state.ws;
    player.state.footVx = onFoot.state.vx;
    player.state.footVy = onFoot.state.vy;
    player.state.footVs = onFoot.state.vs;
    player.state.footGrounded = onFoot.state.grounded;
    // Publish true character facing yaw (matches local 3rd-person body orientation & 1st-person aim)
    player.state.footYaw = onFoot.state.facingYaw;
    player.state.footWalkPhase = onFoot.state.walkPhase;
    player.state.footBlock = onFoot.state.selectedBlock;
    player.state.footSwing = onFoot.state.swingTimer;
    player.state.footFanSwing = onFoot.state.swingUsesPalmFan && onFoot.state.swingTimer > 0;
    player.state.stance = onFoot.state.stance;
    player.state.sliding = onFoot.state.slideTimer > 0;
    player.state.rolling = onFoot.state.rollTimer > 0;
    player.state.emote = world.getLocalActiveEmote();
    player.state.emoteSeq = localEmoteSeq;
    player.state.wandSlow = onFoot.state.wandSlow;
    player.state.wandCollapse = onFoot.state.wandCollapse;
    player.state.wandCollapseElapsed = onFoot.state.wandCollapseElapsed;
    player.state.wandHitStacks = onFoot.state.wandHitStacks;
  } else if (player.state.onFoot) {
    player.state.onFoot = false;
    player.state.footVx = 0;
    player.state.footVy = 0;
    player.state.footVs = 0;
    player.state.footGrounded = true;
    player.state.footFanSwing = false;
    player.state.stance = 'stand';
    player.state.sliding = false;
    player.state.rolling = false;
    player.state.emote = null;
  }
}

function applyLocalWandHit(knockX = 0) {
  const res = onFoot.state.active
    ? onFoot.applyWandHit(knockX * 0.4, 0)
    : player.applyWandHit(knockX);
  if (onFoot.state.active) {
    syncLocalOnFootToPlayerState();
  }
  audio.playHit(7, false);
  if (res.triggeredCollapse) {
    audio.playWandCollapseVoice();
    world.triggerShake(0.42, 0.32);
  } else if (res.applied) {
    audio.playWandSlowVoice(res.stacks);
    world.triggerShake(0.2, 0.16);
  }
  const px = onFoot.state.active ? onFoot.state.wx - roadX(onFoot.state.ws) : player.state.x;
  const ps = onFoot.state.active ? onFoot.state.ws : player.state.s;
  const py = onFoot.state.active
    ? Math.max(0.9, onFoot.state.wy - openWorldGroundY(onFoot.state.wx, onFoot.state.ws) + 0.9)
    : player.state.y + 0.95;
  world.spawnParticles(
    ps,
    px,
    py,
    res.triggeredCollapse ? 18 : 10,
    res.triggeredCollapse ? 0xff9ad5 : 0xffc6ec,
    res.triggeredCollapse ? 6.4 : 4.6,
    0.16,
    0.45,
    10,
    onFoot.state.active ? 0 : player.state.speed * 0.25
  );
  return res;
}

function applyActiveCustomAvatar(av: SavedCustomAvatar | null, broadcast = true): void {
  activeCustomAvatarId = av?.id ?? '';
  setPeerCustomSkin(mqtt.clientId, av ? av.skin : null);
  const portrait = av ? av.portraitDataUrl || renderSkinPortraitDataUrl(av.skin) : loadSavedCustomAvatar();
  setCustomAvatar(mqtt.clientId, portrait);
  if (broadcast) {
    mqtt.setCustomSkin(av ? av.skin : null);
    mqtt.setCustomAvatar(portrait);
  }
  hud.refreshLocalAvatar();
}

let cachedBuildingCentersKey = '';
let cachedBuildingCenters: WorldMapBuildingCenter[] = [];

function computeMyBuildingCenters(): WorldMapBuildingCenter[] {
  const acc = serverClient.getAccount();
  const ownerId = acc?.id;
  const cacheKey = `${voxels.getVersion()}|${ownerId ?? ''}|${namedBuildings.length}|${namedBuildings[0]?.name ?? ''}`;
  if (cacheKey === cachedBuildingCentersKey) {
    return cachedBuildingCenters;
  }
  const cells = new Map<string, { sumX: number; sumS: number; count: number }>();
  for (const entry of voxels.values()) {
    if (ownerId && entry.ownerId && entry.ownerId !== ownerId) continue;
    if (ownerId && !entry.ownerId) continue;
    const cx = Math.floor(entry.gx / 20);
    const cz = Math.floor(entry.gz / 20);
    const k = `${cx},${cz}`;
    let cell = cells.get(k);
    if (!cell) {
      cell = { sumX: 0, sumS: 0, count: 0 };
      cells.set(k, cell);
    }
    cell.sumX += entry.gx + 0.5;
    cell.sumS += entry.gz + 0.5;
    cell.count += 1;
  }
  const out: WorldMapBuildingCenter[] = [];
  for (const c of cells.values()) {
    const cx = c.sumX / c.count;
    const cs = c.sumS / c.count;
    const matched = namedBuildings.find(
      (b) => Math.hypot(b.gx + 0.5 - cx, signedTrackDelta(b.gz + 0.5, cs)) <= 18
    );
    out.push({
      wx: cx,
      ws: cs,
      count: c.count,
      label: matched?.name,
    });
  }
  cachedBuildingCentersKey = cacheKey;
  cachedBuildingCenters = out;
  return out;
}

function buildWorldMapSnapshot(remoteRiders: readonly RiderRenderState[]): WorldMapSnapshot {
  const pose = onFoot.state.active
    ? { wx: onFoot.state.wx, wy: onFoot.state.wy, ws: onFoot.state.ws, yaw: onFoot.state.yaw }
    : player.getWorldPose();

  const playerMap = new Map<string, WorldMapRemotePlayer>();
  for (let i = 0; i < remoteRiders.length; i++) {
    const r = remoteRiders[i];
    if (r.isBot || r.isLocal) continue;
    const isFoot = Boolean(r.onFoot);
    const rWs =
      isFoot && r.footWs !== undefined
        ? r.footWs
        : r.freeRoam && r.worldS !== undefined
          ? r.worldS
          : r.s;
    const rWx =
      isFoot && r.footWx !== undefined
        ? r.footWx
        : r.freeRoam && r.worldX !== undefined
          ? r.worldX
          : roadX(rWs) + r.x;
    const rWy = isFoot && r.footWy !== undefined ? r.footWy : (r.worldY ?? r.y);
    const distM = Math.round(Math.hypot(rWx - pose.wx, signedTrackDelta(rWs, pose.ws)));
    playerMap.set(r.id, {
      id: r.id,
      name: r.name,
      wx: rWx,
      wy: rWy,
      ws: rWs,
      onFoot: isFoot,
      avatarIdx: r.avatarIdx,
      speedKmh: Math.round(Math.abs(r.speed) * 3.6),
      kos: r.kos,
      distM,
      isBot: false,
      color: BIKE_PALETTES[Math.abs(r.colorIdx) % BIKE_PALETTES.length]?.primary,
    });
  }
  for (let i = 0; i < mapOnlinePlayers.length; i++) {
    const p = mapOnlinePlayers[i];
    if (p.id === mqtt.clientId) continue;
    if (!playerMap.has(p.id)) {
      const distM = Math.round(Math.hypot(p.wx - pose.wx, signedTrackDelta(p.ws, pose.ws)));
      playerMap.set(p.id, {
        id: p.id,
        accountId: p.accountId,
        name: p.name,
        wx: p.wx,
        wy: p.wy,
        ws: p.ws,
        onFoot: p.onFoot,
        distM,
        isBot: false,
      });
    }
  }

  const trackBots: WorldMapRemotePlayer[] = [];
  for (let i = 0; i < currentBots.length; i++) {
    const b = currentBots[i];
    const isFoot = Boolean(b.onFoot);
    const bWs = wrapTrackS(
      isFoot && b.footWs !== undefined
        ? b.footWs
        : b.freeRoam && b.worldS !== undefined
          ? b.worldS
          : b.s
    );
    const bWx =
      isFoot && b.footWx !== undefined
        ? b.footWx
        : b.freeRoam && b.worldX !== undefined
          ? b.worldX
          : roadX(bWs) + b.x;
    const bWy = isFoot && b.footWy !== undefined ? b.footWy : (b.worldY ?? b.y);
    const distM = Math.round(Math.hypot(bWx - pose.wx, signedTrackDelta(bWs, pose.ws)));
    const label = b.deliveryRole ? deliveryName(b.deliveryRole) : b.name;
    const color =
      b.deliveryRole === 'meituan'
        ? '#ffc300'
        : b.deliveryRole === 'eleme'
          ? '#00a8ff'
          : b.personality === 'builder'
            ? '#ffb703'
            : b.personality === 'violent'
              ? '#ff5d73'
              : b.personality === 'kind'
                ? '#52e065'
                : b.personality === 'timid'
                  ? '#8ecae6'
                  : '#c4b5fd';
    trackBots.push({
      id: b.id,
      name: label,
      wx: bWx,
      wy: bWy,
      ws: bWs,
      onFoot: isFoot,
      avatarIdx: b.avatarIdx,
      speedKmh: Math.round(Math.abs(b.speed) * 3.6),
      kos: b.kos,
      distM,
      isBot: true,
      deliveryRole: b.deliveryRole ?? null,
      botPersonality: b.personality,
      color,
    });
  }
  trackBots.sort((a, b) => (a.distM ?? 0) - (b.distM ?? 0));

  let activeRelic: WorldMapSnapshot['activeRelic'] = null;
  if (relicManager && relicManager.isActive()) {
    const snap = relicManager.getSnapshot();
    const absPos = world.vfxLocalToWorldAbs(snap.relicPosition);
    activeRelic = {
      runId: snap.coopRunId || 'local',
      hostName: snap.coopHostName || player.state.name,
      wx: absPos.wx,
      ws: absPos.ws,
      wave: snap.wave,
      relicHp: snap.relicHp,
      relicMaxHp: snap.relicMaxHp,
      coopCount: snap.coopPlayerCount,
      isLocalJoined: true,
    };
  } else if (pendingCoopInvite && performance.now() - pendingCoopInvite.seenAtMs < 10_000) {
    activeRelic = {
      runId: pendingCoopInvite.runId,
      hostName: pendingCoopInvite.hostName,
      wx: pendingCoopInvite.wx,
      ws: pendingCoopInvite.ws,
      wave: pendingCoopInvite.wave,
      relicHp: pendingCoopInvite.relicHp,
      relicMaxHp: pendingCoopInvite.relicMaxHp,
      coopCount: pendingCoopInvite.coopCount,
      isLocalJoined: false,
    };
  }

  const localSpeedMps = onFoot.state.active ? onFoot.state.moveSpeed : Math.abs(player.state.speed);

  return {
    playerWx: pose.wx,
    playerWy: pose.wy,
    playerWs: pose.ws,
    playerYaw: pose.yaw,
    localId: mqtt.clientId,
    localName: player.state.name,
    localAvatarIdx: player.state.avatarIdx,
    localSpeedKmh: Math.round(localSpeedMps * 3.6),
    localOnFoot: onFoot.state.active,
    roomCode: mqtt.displayRoom,
    roomTitle: mqtt.roomTitle,
    connStatus: mqtt.getStatus(),
    remotePlayers: Array.from(playerMap.values()),
    trackBots,
    markers: mapMarkers,
    intruders: intruderRecords,
    resourceNodes: resourceNodes.getActiveNodes().map((n) => ({
      id: n.id,
      kind: n.kind,
      name: getLang() === 'zh' ? n.zhName : n.enName,
      wx: n.wx,
      ws: n.ws,
      ready: n.cooldown <= 0,
      color: `#${n.colorHex.toString(16).padStart(6, '0')}`,
    })),
    myBuildingCenters: computeMyBuildingCenters(),
    namedBuildings,
    navTarget,
    teleportCards: economyState.teleportCards ?? 0,
    activeRelic,
    arcadeCity: {
      wx: ARCADE_CITY_LOC.worldX,
      ws: ARCADE_CITY_LOC.worldS,
      entranceWx: ARCADE_CITY_LOC.entranceX,
      entranceWs: ARCADE_CITY_LOC.entranceS,
      labelZh: '维多利亚娱乐城',
      labelEn: 'VICTORIA ARCADE',
    },
  };
}

async function refreshMapAndIntruders(): Promise<void> {
  const [markers, intruders, players, blds] = await Promise.all([
    serverClient.getMapMarkers(),
    serverClient.getIntruderRecords(mqtt.displayRoom),
    serverClient.getMapPlayers(mqtt.displayRoom),
    serverClient.getNamedBuildings(mqtt.displayRoom),
  ]);
  mapMarkers = markers;
  intruderRecords = intruders;
  mapOnlinePlayers = players;
  namedBuildings = blds;
  syncIntruderVisuals();
  syncNamedBuildingVisuals();
  if (worldMapModal?.isOpen() || playersModal?.isOpen()) {
    const snap = buildWorldMapSnapshot(mqtt.getRemoteRiders());
    if (worldMapModal?.isOpen()) worldMapModal.updateData(snap);
    if (playersModal?.isOpen()) playersModal.updateData(snap);
  }
}

async function teleportPlayerTo(
  wx: number,
  ws: number,
  label: string,
  useCard: boolean,
  headingRad?: number
): Promise<void> {
  if (useCard) {
    const res = await serverClient.useTeleportCard();
    if (!res.ok) {
      hud.showToast(res.error || t('teleportNoCard'), 'red', 'teleport');
      worldMapModal.close();
      playersModal?.close();
      economyModal.open('shop');
      return;
    }
    if (res.state) syncEconomyUi(res.state);
  }
  resetStreetPursuit();
  resetCombatFlow();
  if (onFoot.state.active) {
    onFoot.teleportTo(wx, ws, voxels);
    if (typeof headingRad === 'number' && Number.isFinite(headingRad)) {
      onFoot.state.yaw = headingRad;
      onFoot.state.facingYaw = headingRad;
    }
    syncLocalOnFootToPlayerState();
  } else {
    player.teleportToWorld(wx, ws, voxels, headingRad);
  }
  worldMapModal.close();
  playersModal?.close();
  audio.playTeleport();
  const s = onFoot.state.active ? onFoot.state.ws : player.state.s;
  const lat = wx - roadX(s);
  world.spawnParticles(s, lat, 1.0, 22, 0x38e2d4, 7.5, 0.18, 0.5, 6, 0);
  hud.showToast(t('teleportSuccess', { name: label }), 'cyan', 'teleport');
  saveCurrentSessionState();
}

function teleportToArcadeEntrance(): Promise<void> {
  // Arrive slightly back from the red-carpet plaza facing directly at the glowing 3D façade & marquee
  const arrWx = ARCADE_CITY_LOC.entranceX - 5.5;
  const arrWs = ARCADE_CITY_LOC.entranceS - 1.3;
  const faceYaw = Math.atan2(
    -(ARCADE_CITY_LOC.worldX - arrWx),
    signedTrackDelta(ARCADE_CITY_LOC.worldS, arrWs)
  );
  return teleportPlayerTo(arrWx, arrWs, t('arcadeLandmarkLabel'), false, faceYaw);
}

async function refreshEconomyAndBlueprints(): Promise<void> {
  const [bpsRes, markers, intruders, avatarRes, blds] = await Promise.all([
    serverClient.getBlueprints(),
    serverClient.getMapMarkers(),
    serverClient.getIntruderRecords(mqtt.displayRoom),
    serverClient.getCustomAvatars(),
    serverClient.getNamedBuildings(mqtt.displayRoom),
    serverClient.getEconomyState(),
  ]);
  savedBlueprints = bpsRes.blueprints;
  mapMarkers = markers;
  intruderRecords = intruders;
  savedCustomAvatars = avatarRes.avatars;
  activeCustomAvatarId = avatarRes.activeId;
  namedBuildings = blds;
  syncEconomyUi(serverClient.getCachedEconomyState());
  syncIntruderVisuals();
  syncNamedBuildingVisuals();

  const activeAv = savedCustomAvatars.find((a) => a.id === activeCustomAvatarId) ?? null;
  if (activeAv) {
    applyActiveCustomAvatar(activeAv, true);
  }
  if (avatarStudioModal?.isOpen()) {
    avatarStudioModal.refreshSaved(savedCustomAvatars, activeCustomAvatarId);
  }
}

function awardRaceCoins(kind: 'lap' | 'ko' | 'nearmiss' | 'race', amount: number): void {
  void serverClient.claimReward(kind, amount).then((res) => {
    if (res.ok && res.state) {
      syncEconomyUi(res.state);
    }
  });
}

function getBuildOriginForPlayer(): { gx: number; gy: number; gz: number } {
  if (onFoot.state.active && onFoot.state.aimHit) {
    return {
      gx: onFoot.state.aimHit.placeX,
      gy: onFoot.state.aimHit.placeY,
      gz: onFoot.state.aimHit.placeZ,
    };
  }
  const pose = onFoot.state.active
    ? { wx: onFoot.state.wx, wy: onFoot.state.wy, ws: onFoot.state.ws, yaw: onFoot.state.yaw }
    : player.getWorldPose();
  const fwdX = -Math.sin(pose.yaw);
  const fwdS = Math.cos(pose.yaw);
  const tx = pose.wx + fwdX * 4.0;
  const ts = pose.ws + fwdS * 4.0;
  const gx = Math.floor(tx);
  const gz = Math.floor(ts);
  return { gx, gy: groundPlaceGy(gx + 0.5, gz + 0.5), gz };
}

function enqueueBlockBuildPlan(
  name: string,
  blocks: readonly { dx: number; dy: number; dz: number; b: number }[],
  origin?: { gx: number; gy: number; gz: number }
): void {
  const base = origin ?? getBuildOriginForPlayer();
  const avail: Record<number, number> = { ...economyState.inventory };
  let queued = 0;
  let skipped = 0;

  for (let i = 0; i < blocks.length; i++) {
    const item = blocks[i];
    const bt = Math.min(10, Math.max(1, Math.trunc(item.b))) as BlockType;
    if ((avail[bt] ?? 0) <= 0) {
      skipped++;
      continue;
    }
    avail[bt] = (avail[bt] ?? 0) - 1;
    pendingBuildQueue.push({
      gx: base.gx + Math.trunc(item.dx),
      gy: base.gy + Math.trunc(item.dy),
      gz: base.gz + Math.trunc(item.dz),
      b: bt,
    });
    queued++;
  }

  if (queued === 0) {
    audio.playNoStock();
    hud.showToast(t('blockNoStock', { name }), 'red', 'warning');
    return;
  }
  const msg =
    skipped > 0
      ? `${name}: 正在建造 ${queued} 块 (缺 ${skipped} 块)`
      : `${name}: 正在自动建造 ${queued} 块!`;
  hud.showToast(msg, 'cyan', 'sparkle');
}

function stepPendingBuildQueue(): void {
  if (pendingBuildQueue.length === 0) return;
  const perFrame = 4;
  const acc = serverClient.getAccount();
  let placedAny = false;

  for (let n = 0; n < perFrame && pendingBuildQueue.length > 0; n++) {
    const item = pendingBuildQueue.shift()!;
    const stock = economyState.inventory[item.b] ?? 0;
    if (stock <= 0) continue;

    const ok = voxels.setBlock(
      item.gx,
      item.gy,
      item.gz,
      item.b,
      true,
      acc?.id || 'guest_local',
      acc?.displayName || player.state.name
    );
    if (!ok) continue;

    placedAny = true;
    const nextEco = serverClient.adjustLocalInventory(item.b, -1);
    economyState = nextEco;
    serverClient.sendVoxel('set', item.gx, item.gy, item.gz, item.b);
    mqtt.publishVoxelEvent({
      op: 'set',
      gx: item.gx,
      gy: item.gy,
      gz: item.gz,
      b: item.b,
      ownerId: acc?.id,
      ownerName: acc?.displayName || player.state.name,
    });

    buildQueueSfxCounter++;
    if (buildQueueSfxCounter % 3 === 1) {
      audio.playBlockPlace();
    }
    const spec = BLOCK_SPEC_BY_ID[item.b];
    const blockS = item.gz + 0.5;
    const blockLat = item.gx + 0.5 - roadX(blockS);
    const blockRelY = Math.max(0.2, item.gy + 0.5 - openWorldGroundY(item.gx + 0.5, blockS));
    world.spawnParticles(blockS, blockLat, blockRelY, 3, spec.particleHex, 2.5, 0.11, 0.22, 8, 0);
  }

  if (placedAny) {
    syncEconomyUi(economyState);
  }
}

function stashCurrentHeldItem(): void {
  audio.unlock();
  if (economyState.bagCapacity <= 0) {
    hud.showToast(t('bagFullToast'), 'gold', 'bag');
    economyModal.open('shop');
    return;
  }
  const list = player.state.heldItems;
  if (!list || list.length === 0) {
    hud.showToast(t('bagEmpty'), 'gold', 'bag');
    return;
  }
  const slot = list[0];
  void serverClient.stashBagItem(slot.type).then((res) => {
    if (!res.ok) {
      hud.showToast(res.error || t('bagFullToast'), 'red', 'warning');
      return;
    }
    list.shift();
    player.state.heldItem = list.length > 0 ? list[0].type : null;
    if (res.state) syncEconomyUi(res.state);
    audio.playPickup();
    hud.showToast(t('bagStashedToast', { item: itemName(slot.type) }), 'cyan', 'bag');
  });
}

function fireBagItem(bagIndex: number): void {
  void serverClient.useBagItem(bagIndex).then((res) => {
    if (!res.ok || !res.item) {
      hud.showToast(res.error || '使用失败', 'red', 'warning');
      return;
    }
    if (res.state) syncEconomyUi(res.state);
    economyModal.close();

    // Support using bagged items both on highway AND on foot at resource nodes!
    const shooter: RiderRenderState = onFoot.state.active
      ? {
          ...player.state,
          s: onFoot.state.ws,
          x: onFoot.state.wx - roadX(onFoot.state.ws),
          y: Math.max(0, onFoot.state.wy - openWorldGroundY(onFoot.state.wx, onFoot.state.ws)),
          speed: Math.max(24, onFoot.state.moveSpeed),
          heldItem: res.item,
          heldItems: [{ type: res.item, ttl: 30 }],
        }
      : player.state;

    if (!onFoot.state.active) {
      player.state.heldItems.unshift({ type: res.item, ttl: 30 });
      player.state.heldItem = res.item;
    }
    items.useHeldItem(shooter, combatTargets, itemCallbacks, 0);
    guideNitroOrItemCount++;
  });
}

function useLocalHeldItem(slotIndex = 0): boolean {
  if (onFoot.state.active) {
    syncLocalOnFootToPlayerState();
  }
  const used = items.useHeldItem(player.state, combatTargets, itemCallbacks, slotIndex);
  if (used) {
    guideNitroOrItemCount++;
  }
  if (used && onFoot.state.active && items.isSniperSelecting()) {
    exitPointerLockSafe();
  }
  return used;
}

function handleContextInteract(): boolean {
  audio.unlock();
  // 1. Blueprint stamp if active blueprint preview is armed
  const activeBp = blueprints.getActivePreview();
  if (activeBp) {
    const origin = getBuildOriginForPlayer();
    blueprints.setActivePreview(null);
    enqueueBlockBuildPlan(activeBp.name, activeBp.blocks, origin);
    return true;
  }

  // 2. Open WebSSH Computer Terminal if aiming at a placed Computer Block (type 10)
  if (onFoot.state.active && onFoot.state.aimHit?.hitType === 'block' && onFoot.state.aimHit.blockType === 10) {
    exitPointerLockSafe();
    webSshModal.open();
    return true;
  }

  // 2b. Enter 3D 维多利亚娱乐城 (Victoria Arcade) when near the entrance plaza
  const pose = onFoot.state.active
    ? { wx: onFoot.state.wx, ws: onFoot.state.ws }
    : player.getWorldPose();
  if (isNearArcadeCity(pose.wx, pose.ws)) {
    exitPointerLockSafe();
    audio.playUiClick();
    arcadeCityModal.openHall();
    return true;
  }

  // 3. Harvest nearby natural Resource Node
  const node = resourceNodes.getNearbyNode(pose.wx, pose.ws, 5.2);
  if (node && node.cooldown <= 0) {
    const res = resourceNodes.harvestNode(node.id);
    if (res) {
      audio.playHarvest();
      playPickupChain();
      const s = node.ws;
      const lat = node.wx - roadX(s);
      world.spawnParticles(s, lat, 1.0, 14, node.colorHex, 6.0, 0.16, 0.45, 10, 0);
      const summary = res.blockRewards
        .map((r) => `${BLOCK_SPEC_BY_ID[r.b].zhName}x${r.qty}`)
        .join(' + ');
      const nodeName = getLang() === 'zh' ? node.zhName : node.enName;
      hud.showToast(
        `${t('harvestSuccess', { name: nodeName, coins: res.coinReward })} (${summary})`,
        'cyan',
        'harvest'
      );
      void serverClient
        .claimReward('harvest', res.coinReward, res.blockRewards)
        .then((r) => {
          if (r.ok && r.state) syncEconomyUi(r.state);
        });
      return true;
    }
  }
  return false;
}

let onFootMeleeCooldown = 0;
let footMeleeBuffer = 0;
let footMeleeContact = 0;
let footMeleeWeapon: WeaponType = 0;
const footMeleePoint = new THREE.Vector3();

function findFootMeleeTarget(weapon: WeaponType, includeProtected = false): RiderRenderState | null {
  const st = onFoot.state;
  const reach = WEAPONS[weapon].reach + (weapon === 7 ? 0.5 : 1.1);
  const solo = canUseSoloCombatFeel();
  const fx = -Math.sin(st.yaw);
  const fs = Math.cos(st.yaw);
  let bestTarget: RiderRenderState | null = null;
  let bestDist = Infinity;
  for (let i = 0; i < combatTargets.length; i++) {
    const target = combatTargets[i];
    if (target.crashed || (!includeProtected && (target.invulnTimer > 0 || target.turboShieldTimer > 0))) continue;
    const tp = getRiderWorldPos(target);
    const dx = tp.wx - st.wx;
    const ds = signedTrackDelta(tp.ws, st.ws);
    const dist = Math.hypot(dx, ds);
    const bonus = solo && target.isBot ? SOLO_MELEE_REACH_BONUS : 0;
    if (dist > reach + bonus || dist > bestDist || Math.abs(tp.wy - st.wy) > 2.6) continue;
    if (dist > 1.7 && (dx * fx + ds * fs) / dist < 0.15) continue;
    bestDist = dist;
    bestTarget = target;
  }
  return bestTarget;
}

function getFootMeleePoint(weapon: WeaponType): THREE.Vector3 {
  const st = onFoot.state;
  const ahead = Math.min(2.6, WEAPONS[weapon].reach * 0.72);
  return world.worldAbsToVfxLocal(
    st.wx - Math.sin(st.yaw) * ahead,
    st.wy + 0.9,
    st.ws + Math.cos(st.yaw) * ahead,
    footMeleePoint
  );
}

function getRelicMeleeRadius(weapon: WeaponType, extra: number): number {
  return WEAPONS[weapon].reach + extra + (canUseSoloCombatFeel() ? SOLO_MELEE_REACH_BONUS : 0);
}

function playMeleeWindup(weapon: WeaponType): void {
  const heavy = combatImpactTier(WEAPONS[weapon].damage) === 'heavy';
  if (heavy) audio.cueHeavyWindup();
  audio.playSwing(weapon);
  if (weapon !== 7) audio.playAttackVoice(heavy, getLocalVoiceAvatarIdx());
}

function stepFootMelee(dt: number, blocked: boolean): void {
  onFootMeleeCooldown = Math.max(0, onFootMeleeCooldown - dt);
  if (blocked || !onFoot.state.active || onFoot.isWandCollapsed() || onFoot.state.knockStunTimer > 0 || player.state.hp <= 0) {
    footMeleeContact = footMeleeBuffer = 0;
    return;
  }
  if (footMeleeContact > 0) {
    footMeleeContact = Math.max(0, footMeleeContact - dt);
    if (footMeleeContact === 0 && footMeleeWeapon === player.state.weapon) {
      const spec = WEAPONS[footMeleeWeapon];
      const target = findFootMeleeTarget(footMeleeWeapon);
      if (target) {
        const tp = getRiderWorldPos(target);
        const side = tp.wx < onFoot.state.wx ? 1 : 2;
        playerCallbacks.onHitLanded(target, spec.damage, side, footMeleeWeapon, (side === 1 ? -1 : 1) * spec.knockback, spec.damage > 0 && target.hp <= spec.damage);
      }
      hitRelicWithMelee(footMeleeWeapon, getFootMeleePoint(footMeleeWeapon), getRelicMeleeRadius(footMeleeWeapon, 1.4));
    }
  }
  if (footMeleeBuffer > 0 && onFootMeleeCooldown === 0 && onFoot.state.rollTimer <= 0) {
    footMeleeBuffer = 0;
    footMeleeWeapon = player.state.weapon;
    const spec = WEAPONS[footMeleeWeapon];
    onFootMeleeCooldown = spec.cooldown;
    footMeleeContact = combatImpactTier(spec.damage) === 'heavy' ? 0.1 : 0.065;
    onFoot.triggerSwing(footMeleeWeapon === PALM_FAN_WEAPON_ID);
    guideMeleeCount++;
    playMeleeWindup(footMeleeWeapon);
  } else {
    footMeleeBuffer = Math.max(0, footMeleeBuffer - dt);
  }
}

function breakAimedBlock(): boolean {
  if (!onFoot.state.active || onFoot.isWandCollapsed()) return false;
  const weapon = player.state.weapon;
  const hit = onFoot.state.aimHit;
  if (hit?.hitType !== 'block' || (weapon !== 0 && (findFootMeleeTarget(weapon, true) ||
      relicManager?.hasWeaponTarget(getFootMeleePoint(weapon), getRelicMeleeRadius(weapon, 1.4))))) {
    // Queue melee, never an unintended block break when the weapon recovers.
    footMeleeBuffer = MELEE_BUFFER_SEC;
    return true;
  }
  onFoot.triggerSwing();
  if (player.state.weapon === 7) {
    audio.playSwing(player.state.weapon);
  }
  const removed = voxels.removeBlock(hit.gx, hit.gy, hit.gz);
  if (!removed) return false;

  audio.playBlockBreak();
  const nextEco = serverClient.adjustLocalInventory(removed, 1);
  syncEconomyUi(nextEco);

  const spec = BLOCK_SPEC_BY_ID[removed];
  const blockS = hit.gz + 0.5;
  const blockLat = hit.gx + 0.5 - roadX(blockS);
  const blockRelY = Math.max(0.2, hit.gy + 0.5 - openWorldGroundY(hit.gx + 0.5, blockS));
  world.spawnParticles(blockS, blockLat, blockRelY, 10, spec.particleHex, 5.2, 0.16, 0.38, 16, 0);
  mqtt.publishVoxelEvent({ op: 'del', gx: hit.gx, gy: hit.gy, gz: hit.gz });
  serverClient?.sendVoxel('del', hit.gx, hit.gy, hit.gz);
  onFoot.refreshAim(voxels);
  return true;
}

function placeAimedBlock(): boolean {
  if (!onFoot.state.active || onFoot.isWandCollapsed()) return false;
  onFoot.refreshAim(voxels);
  const hit = onFoot.state.aimHit;
  onFoot.triggerSwing();
  if (!hit) return false;
  if (!onFoot.canPlaceAt(hit.placeX, hit.placeY, hit.placeZ, voxels)) {
    return false;
  }
  const blockType = onFoot.state.selectedBlock;
  if ((economyState.inventory[blockType] ?? 0) <= 0) {
    const bSpec = BLOCK_SPEC_BY_ID[blockType];
    const bName = getLang() === 'zh' ? bSpec.zhName : bSpec.enName;
    audio.playNoStock();
    hud.showToast(t('blockNoStock', { name: bName }), 'red', 'shop');
    return false;
  }
  const acc = serverClient.getAccount();
  const ownerId = acc?.id || 'guest_local';
  const ownerName = acc?.displayName || player.state.name;
  const ok = voxels.setBlock(hit.placeX, hit.placeY, hit.placeZ, blockType, true, ownerId, ownerName);
  if (!ok) return false;
  guideBlockPlacedCount++;
  onFoot.tryLiftOntoPlacedBlock(hit.placeX, hit.placeY, hit.placeZ, voxels);
  onFoot.refreshAim(voxels);

  const nextEco = serverClient.adjustLocalInventory(blockType, -1);
  syncEconomyUi(nextEco);

  audio.playBlockPlace();
  const spec = BLOCK_SPEC_BY_ID[blockType];
  const blockS = hit.placeZ + 0.5;
  const blockLat = hit.placeX + 0.5 - roadX(blockS);
  const blockRelY = Math.max(0.2, hit.placeY + 0.5 - openWorldGroundY(hit.placeX + 0.5, blockS));
  world.spawnParticles(blockS, blockLat, blockRelY, 5, spec.particleHex, 3.0, 0.12, 0.25, 10, 0);
  mqtt.publishVoxelEvent({
    op: 'set',
    gx: hit.placeX,
    gy: hit.placeY,
    gz: hit.placeZ,
    b: blockType,
    ownerId,
    ownerName,
  });
  serverClient?.sendVoxel('set', hit.placeX, hit.placeY, hit.placeZ, blockType);
  return true;
}

let lastVehicleVoxelSfxMs = 0;

function handleVehicleVoxelImpact(ev: VoxelVehicleImpact): void {
  const spec = BLOCK_SPEC_BY_ID[ev.type];
  const blockS = ev.gz + 0.5;
  const blockLat = ev.gx + 0.5 - roadX(blockS);
  const blockRelY = Math.max(0.25, ev.gy + 0.5 - openWorldGroundY(ev.gx + 0.5, blockS));
  const viewerS = onFoot.state.active ? onFoot.state.ws : player.state.s;
  const distToViewer = Math.abs(signedTrackDelta(blockS, viewerS));

  if (ev.destroyed) {
    if (distToViewer <= 105) {
      const count = spec.brittle ? 14 : 16;
      const spread = spec.brittle ? 6.8 : 5.8;
      world.spawnParticles(
        blockS,
        blockLat,
        blockRelY,
        count,
        spec.particleHex,
        spread,
        spec.brittle ? 0.14 : 0.19,
        0.46,
        15,
        ev.vehicleSpeed * 0.35
      );
      if (spec.emissive || ev.type === 7) {
        // Extra glistening glass/neon/tech shatter sparks
        world.spawnParticles(
          blockS,
          blockLat,
          blockRelY + 0.15,
          8,
          0xffffff,
          7.5,
          0.1,
          0.32,
          12,
          ev.vehicleSpeed * 0.4
        );
      }
      const nowMs = performance.now();
      if (distToViewer <= 72 && nowMs - lastVehicleVoxelSfxMs > 70) {
        lastVehicleVoxelSfxMs = nowMs;
        audio.playBlockBreak();
        if (spec.maxHp >= 140 && ev.vehicleSpeed > 16) {
          audio.playCrash();
        }
      }
      if (distToViewer <= 28) {
        world.triggerShake(spec.brittle ? 0.12 : 0.28, 0.16);
      }
    }
    mqtt.publishVoxelEvent({ op: 'del', gx: ev.gx, gy: ev.gy, gz: ev.gz });
    serverClient?.sendVoxel('del', ev.gx, ev.gy, ev.gz);
    if (onFoot.state.active) {
      onFoot.refreshAim(voxels);
    }
  } else if (distToViewer <= 85) {
    // Damaged but still standing: material chips + impact sparks!
    world.spawnParticles(
      blockS,
      blockLat,
      blockRelY,
      5,
      spec.particleHex,
      4.2,
      0.13,
      0.32,
      14,
      ev.vehicleSpeed * 0.2
    );
    world.spawnParticles(
      blockS,
      blockLat,
      blockRelY + 0.1,
      4,
      0xffd166,
      5.5,
      0.1,
      0.24,
      12,
      ev.vehicleSpeed * 0.22
    );
    const nowMs = performance.now();
    if (distToViewer <= 60 && nowMs - lastVehicleVoxelSfxMs > 120) {
      lastVehicleVoxelSfxMs = nowMs;
      audio.playBlockPlace();
    }
  }
}

function pickAimedBlock(): boolean {
  if (!onFoot.state.active) return false;
  const hit = onFoot.state.aimHit;
  if (!hit || hit.hitType !== 'block' || !hit.blockType) return false;
  onFoot.selectBlock(hit.blockType);
  audio.playPickup();
  return true;
}

function spawnParticlePreset(kind: ParticleKind, s: number, x: number, y: number, vs = 0): void {
  switch (kind) {
    case 'spark':
      world.spawnParticles(s, x, y, 8, 0xffd166, 7.2, 0.14, 0.32, 14, vs);
      break;
    case 'smoke':
      world.spawnParticles(s, x, y, 4, 0xcbd5e1, 2.6, 0.24, 0.45, -2, vs);
      break;
    case 'dust':
      world.spawnParticles(s, x, y, 5, 0xd4a373, 3.6, 0.2, 0.4, 4, vs);
      break;
    case 'nitro':
      world.spawnParticles(s, x, y, 5, 0x38e2d4, 2.2, 0.18, 0.26, 0, vs);
      break;
    case 'water':
      world.spawnParticles(s, x, y, 4, 0xbfe4ff, 4.4, 0.14, 0.28, 12, vs);
      break;
    case 'snow':
      world.spawnParticles(s, x, y, 4, 0xf0f8ff, 3.8, 0.16, 0.34, 8, vs);
      break;
    case 'crash':
      world.spawnParticles(s, x, y, 16, 0xff5d22, 10.0, 0.22, 0.56, 15, vs);
      world.spawnParticles(s, x, y + 0.15, 10, 0xffbe3b, 9.0, 0.16, 0.42, 14, vs);
      break;
  }
}

const weatherCallbacks: WeatherCallbacks = {
  onWeatherChange(next: WeatherId, manual: boolean) {
    hud.setWeather(next);
    const accent = next === 'storm' || next === 'fog' || next === 'snow' ? 'cyan' : 'gold';
    const icon = WEATHER_ICON_MAP[next];
    const label = weatherName(next);
    hud.showToast(label, accent, icon);
    if (!manual) {
      hud.pushBroadcast(label, accent, icon);
    }
  },
  onThunder(intensity: number) {
    audio.playThunder(intensity);
    world.triggerShake(0.14 * intensity, 0.16);
  },
};

function triggerLocalWeatherChange(explicit?: WeatherId): WeatherId {
  const nowMs = Date.now();
  const holdMs = weather.getManualHoldMs();
  let next: WeatherId;
  if (explicit) {
    weather.setWeather(explicit, true, weatherCallbacks, holdMs, nowMs);
    next = weather.getWeather();
  } else {
    next = weather.cycleWeather(weatherCallbacks, nowMs);
  }
  mqtt.publishWeatherEvent(next, holdMs);
  return next;
}

handleIncomingWeatherEventRef = (ev: WeatherNetEvent) => {
  weather.applyRemoteWeatherSync(ev.weather, ev.durationMs, ev.ts, weatherCallbacks, Date.now());
};

function syncDeterministicRoomSystems(roomSlug: string): void {
  const w = weather.setRoom(roomSlug, Date.now());
  hud?.setWeather(w);
  traffic.setRoom(roomSlug);
  animals.setRoom(roomSlug);
}

async function joinGameRoom(
  room: string,
  password = '',
  title = '',
  showToast = true
): Promise<RoomJoinResult> {
  const res = await mqtt.joinRoom(room, password, title);
  if (!res.ok) return res;
  updateRoomUrlParam(res.room);
  const roomInfo = mqtt.getRoomInfo();
  hud.setRoomInfo(roomInfo.room, roomInfo.locked, roomInfo.title, roomInfo.isHost);
  hud.closeHomeModal(true);
  resetStreetPursuit();
  resetCombatFlow();
  items.resetActiveEffects();
  player.state.incomingLockName = null;
  pendingCoopInvite = null;
  vfxHud?.hideCoopInvite();
  syncDeterministicRoomSystems(res.room);
  voxels.loadRoom(res.room);
  serverClient?.connectRoom(res.room);
  audio.playSpawnChime();
  if (showToast) {
    const displayLabel = res.room === 'global' ? t('publicHall') : roomInfo.title || res.room;
    hud.showToast(
      t(res.created ? 'roomCreated' : 'roomJoined', { room: displayLabel }),
      'cyan',
      res.locked ? 'lock' : 'door'
    );
  }
  return res;
}

function applyLocalPlayerName(rawName: string, showToast = false): void {
  const clean = rawName.trim().slice(0, 14);
  if (!clean) return;
  writeStorage(STORAGE_NAME_KEY, clean);
  player.state.name = clean;
  hud?.applyExternalName(clean);
  mqtt.setName(clean);
  serverClient?.setPlayerName(clean);
  if (serverClient?.getAccount()) {
    void serverClient.syncProfile({ displayName: clean });
  } else {
    serverClient?.setGuestProfileMeta({
      displayName: clean,
      colorIdx,
      avatarIdx: player.state.avatarIdx,
    });
    void serverClient?.pushGuestProfileToCloud();
  }
  if (worldMapModal?.isOpen() || playersModal?.isOpen()) {
    const snap = buildWorldMapSnapshot(mqtt.getRemoteRiders());
    if (worldMapModal?.isOpen()) worldMapModal.updateData(snap);
    if (playersModal?.isOpen()) playersModal.updateData(snap);
  }
  if (showToast) {
    hud?.showToast(
      getLang() === 'zh' ? `昵称已改为「${clean}」` : `Renamed to "${clean}"`,
      'gold',
      'edit'
    );
  }
}

hud = new Hud(hudContainer, initialName, colorIdx, initialAvatar, {
  onNameChange(name: string) {
    applyLocalPlayerName(name, true);
  },
  onAvatarChange(avatarIdx: number) {
    const safeIdx = ((Math.trunc(avatarIdx) % AVATAR_COUNT) + AVATAR_COUNT) % AVATAR_COUNT;
    writeStorage(STORAGE_AVATAR_KEY, String(safeIdx));
    removeStorage(STORAGE_CUSTOM_AVATAR_KEY);
    if (activeCustomAvatarId) {
      void serverClient?.setActiveCustomAvatar('');
      applyActiveCustomAvatar(null, true);
      avatarStudioModal?.refreshSaved(savedCustomAvatars, '', safeIdx);
    } else {
      setCustomAvatar(mqtt.clientId, null);
      mqtt.setCustomAvatar(null);
      avatarStudioModal?.refreshSaved(savedCustomAvatars, activeCustomAvatarId, safeIdx);
    }
    player.state.avatarIdx = safeIdx;
    mqtt.setAvatar(safeIdx);
    void serverClient?.syncProfile({ avatarIdx: safeIdx });
    hud.refreshLocalAvatar();
    audio.unlock();
    audio.playSelectVoice(safeIdx);
    const meta = PIXEL_AVATARS[safeIdx];
    if (meta) {
      hud.showToast(getLang() === 'zh' ? meta.zhName : meta.name, 'gold');
    }
  },
  onCustomAvatarUpload(file: File) {
    audio.unlock();
    compressCustomAvatarFile(file)
      .then((dataUrl) => {
        writeStorage(STORAGE_CUSTOM_AVATAR_KEY, dataUrl);
        setCustomAvatar(mqtt.clientId, dataUrl);
        mqtt.setCustomAvatar(dataUrl);
        hud.refreshLocalAvatar();
        hud.showToast(t('avatarSynced'), 'cyan', 'upload');
      })
      .catch(() => {
        hud.showToast(t('avatarFailed'), 'red', 'warning');
      });
  },
  onClearCustomAvatar() {
    removeStorage(STORAGE_CUSTOM_AVATAR_KEY);
    setCustomAvatar(mqtt.clientId, null);
    mqtt.setCustomAvatar(null);
    hud.refreshLocalAvatar();
    hud.showToast(t('avatarReset'), 'gold', 'reset');
  },
  onUseItem(slotIndex = 0) {
    audio.unlock();
    useLocalHeldItem(slotIndex);
  },
  onSelectSniperTarget(targetId: string) {
    audio.unlock();
    items.selectSniperTarget(targetId, player.state, combatTargets, itemCallbacks);
  },
  onCancelSniper() {
    items.cancelSniper();
  },
  onEditingName(editing: boolean) {
    if (editing) {
      clearHeldInputs();
    }
  },
  onToggleMute() {
    audio.unlock();
    return toggleMute();
  },
  onTogglePixelScale() {
    return togglePixelScale();
  },
  onCycleCamera() {
    return cycleCamera();
  },
  onCycleWeather() {
    audio.unlock();
    return triggerLocalWeatherChange();
  },
  onSelectWeapon(w: WeaponType) {
    audio.unlock();
    player.cycleWeapon(w);
  },
  onRegroupPack() {
    audio.unlock();
    const target = mqtt.computeSpawnBehindLastPlayer();
    if (target) {
      spawnPackWarpFx(target);
    } else {
      hud.showToast(t('regroupNone'), 'gold', 'regroup');
    }
  },
  onGyroSteer(steer: number | null) {
    gyroSteer = steer;
  },
  onRoomModalToggle(open: boolean) {
    if (open) {
      clearHeldInputs();
    }
    mqtt.setLobbyBrowsing(open);
    syncHudState();
  },
  onRenameRoom(title: string) {
    if (mqtt.setRoomTitle(title)) {
      hud.showToast(t('roomRenamed', { title: mqtt.roomTitle }), 'gold', 'edit');
    }
  },
  onRefreshLobbyRooms() {
    mqtt.refreshLobbyRooms();
  },
  async onJoinRoom(room: string, password: string, title = '') {
    audio.unlock();
    hud.setHomeBusy(true);
    hud.setHomeError(null);
    try {
      const res = await joinGameRoom(room, password, title, true);
      hud.setHomeBusy(false);
      if (!res.ok) {
        const errKey =
          res.error === 'password_required'
            ? 'passwordRequired'
            : res.error === 'wrong_password'
              ? 'wrongPassword'
              : 'invalidRoom';
        hud.setHomeError(t(errKey));
        return;
      }
    } catch {
      hud.setHomeBusy(false);
      hud.setHomeError(t('invalidRoom'));
    }
  },
  onCopyRoomLink() {
    const roomSlug = mqtt.displayRoom;
    const baseUrl = `${window.location.origin}${window.location.pathname}`;
    let shareUrl = baseUrl;
    if (roomSlug !== 'global') {
      const params = new URLSearchParams();
      params.set('room', roomSlug);
      if (mqtt.isRoomLocked && mqtt.roomPassword) {
        params.set('pwd', mqtt.roomPassword);
      }
      shareUrl = `${baseUrl}?${params.toString()}`;
    }
    copyTextToClipboard(shareUrl);
    hud.showToast(t('linkCopied'), 'gold', 'copy');
  },
  onTouchInput(patch: TouchInputPatch) {
    audio.unlock();
    touchModeActive = true;
    if (patch.left !== undefined) touchState.left = patch.left;
    if (patch.right !== undefined) touchState.right = patch.right;
    if (patch.brake !== undefined) touchState.brake = patch.brake;
    if (patch.nitro !== undefined) touchState.nitro = patch.nitro;
    if (patch.wheelie !== undefined) {
      if (patch.wheelie && !touchState.wheelie && !onFoot.state.active && !isUiBlockingGameplay()) pendingRideWheelie = true;
      touchState.wheelie = patch.wheelie;
    }
    if ('analogSteer' in patch) {
      touchState.analogSteer = patch.analogSteer ?? null;
    }
    if (patch.attackLeft !== undefined) {
      if (patch.attackLeft && !touchState.attackLeft && !isUiBlockingGameplay()) {
        player.queueAttack(1);
        hud.flashTapAttack('left');
      }
      touchState.attackLeft = patch.attackLeft;
    }
    if (patch.attackRight !== undefined) {
      if (patch.attackRight && !touchState.attackRight && !isUiBlockingGameplay()) {
        player.queueAttack(2);
        hud.flashTapAttack('right');
      }
      touchState.attackRight = patch.attackRight;
    }
    if (patch.attackAuto !== undefined) {
      if (patch.attackAuto && !isUiBlockingGameplay()) {
        player.queueAttack(0);
        hud.flashTapAttack(player.state.attackSide === 1 ? 'left' : 'right');
      }
      // One-shot center tap strike; reset cleanly so it never repeats unintentionally
      touchState.attackAuto = false;
    }
  },
  onToggleDismount() {
    toggleDismount();
  },
  onReturnToTrack() {
    returnToTrack();
  },
  onSelectBlock(block: BlockType) {
    audio.unlock();
    onFoot.selectBlock(block);
  },
  onBreakBlock() {
    audio.unlock();
    if (isUiBlockingGameplay()) return;
    breakAimedBlock();
  },
  onPlaceBlock() {
    audio.unlock();
    if (isUiBlockingGameplay()) return;
    placeAimedBlock();
  },
  onClearBlocks() {
    audio.unlock();
    voxels.clearAll();
    serverClient?.sendVoxel('clear');
    audio.playBlockBreak();
    hud.showToast(t('buildCleared'), 'gold', 'cube');
  },
  onFootTouchInput(patch) {
    audio.unlock();
    touchModeActive = true;
    if (patch.forward !== undefined) footTouchState.forward = patch.forward;
    if (patch.strafe !== undefined) footTouchState.strafe = patch.strafe;
    if (patch.jump !== undefined) {
      if (patch.jump && !footTouchState.jump && onFoot.state.active && !isUiBlockingGameplay()) pendingFootJump = true;
      footTouchState.jump = patch.jump;
    }
    if (patch.sprint !== undefined) footTouchState.sprint = patch.sprint;
  },
  onServerModalToggle(open: boolean) {
    if (open) {
      exitPointerLockSafe();
      clearHeldInputs();
      if (serverClient.isAuthenticated()) {
        void refreshGuestMigrationPreview(false);
      } else {
        serverClient.setGuestProfileMeta({
          displayName: player.state.name,
          colorIdx: player.state.colorIdx,
          avatarIdx: player.state.avatarIdx,
          kos: player.state.kos,
        });
        void serverClient.pushGuestProfileToCloud();
      }
    }
    syncHudState();
  },
  async onSaveServerUrl(url: string) {
    const saved = serverClient.setServerUrl(url);
    hud.showToast(t('serverSavedToast', { url: saved }), 'cyan', 'server');
    return serverClient.pingServer(saved);
  },
  async onResetServerUrl() {
    const saved = serverClient.resetDefaultServerUrl();
    hud.showToast(t('serverSavedToast', { url: saved }), 'cyan', 'server');
    return serverClient.pingServer(saved);
  },
  async onPingServer(url?: string) {
    return serverClient.pingServer(url);
  },
  async onAccountLogin(username: string, password: string) {
    // Flush latest guest progress to fingerprint profile right before signing in
    serverClient.setGuestProfileMeta({
      displayName: player.state.name,
      colorIdx: player.state.colorIdx,
      avatarIdx: player.state.avatarIdx,
      kos: player.state.kos,
    });
    const res = await serverClient.login(username, password);
    if (res.ok && res.account) {
      applyLoggedInAccount(res.account);
      hud.showToast(
        t('accountLoggedInToast', { name: res.account.displayName || res.account.username }),
        'cyan',
        'user'
      );
      void refreshGuestMigrationPreview(true);
    }
    return { ok: res.ok, error: res.error };
  },
  async onAccountRegister(username: string, password: string, displayName: string) {
    serverClient.setGuestProfileMeta({
      displayName: player.state.name,
      colorIdx: player.state.colorIdx,
      avatarIdx: player.state.avatarIdx,
      kos: player.state.kos,
    });
    const res = await serverClient.register(
      username,
      password,
      displayName,
      player.state.colorIdx,
      player.state.avatarIdx
    );
    if (res.ok && res.account) {
      applyLoggedInAccount(res.account);
      hud.showToast(
        t('accountCreatedToast', { name: res.account.displayName || res.account.username }),
        'gold',
        'user'
      );
      void refreshGuestMigrationPreview(true);
    }
    return { ok: res.ok, error: res.error };
  },
  async onMigrateGuestData() {
    const res = await serverClient.migrateGuestToAccount();
    if (!res.ok) {
      return { ok: false, error: res.error };
    }
    if (res.account) {
      hud.setAccountState(res.account);
    }
    if (res.state) {
      syncEconomyUi(res.state);
    }
    hud.setFingerprintState(serverClient.getBrowserFingerprint(), null);
    if (res.result?.alreadyMigrated && !res.result.migrated) {
      hud.showToast(t('migrateAlreadyDone'), 'gold', 'user');
      return { ok: true, summary: t('migrateAlreadyDone') };
    }
    const summary = formatMigrationSummary(res.result);
    hud.showToast(t('migrateDoneToast', { summary }), 'gold', 'user');
    void refreshEconomyAndBlueprints();
    return { ok: true, summary };
  },
  onAccountLogout() {
    serverClient.logout();
    hud.setFingerprintState(serverClient.getBrowserFingerprint(), null);
    hud.showToast(t('accountLoggedOutToast'), 'gold', 'user');
    void serverClient.hydrateGuestFromFingerprint().then(() => refreshEconomyAndBlueprints());
  },
  onOpenEconomy(tab?: EconomyTab) {
    audio.unlock();
    audio.playUiClick();
    economyModal.open(tab ?? 'shop');
  },
  onOpenAiBuilder() {
    audio.unlock();
    audio.playUiClick();
    aiBuilderModal.open(economyState.inventory);
  },
  onInteract() {
    if (isUiBlockingGameplay()) return;
    handleContextInteract();
  },
  onStashItem() {
    stashCurrentHeldItem();
  },
  onOpenWorldMap() {
    audio.unlock();
    audio.playUiClick();
    playersModal?.close();
    worldMapModal.open(intruderRecords.length > 0 ? 'intruders' : 'markers');
    worldMapModal.updateData(buildWorldMapSnapshot(mqtt.getRemoteRiders()));
    void refreshMapAndIntruders();
  },
  onOpenPlayers() {
    audio.unlock();
    audio.playUiClick();
    worldMapModal?.close();
    playersModal.open(buildWorldMapSnapshot(mqtt.getRemoteRiders()));
    void refreshMapAndIntruders();
  },
  onOpenAvatarStudio() {
    audio.unlock();
    audio.playUiClick();
    avatarStudioModal.open(savedCustomAvatars, activeCustomAvatarId, player.state.avatarIdx);
  },
  onOpenArcadeCity() {
    audio.unlock();
    audio.playUiClick();
    arcadeCityModal.open();
  },
  onCancelNavigation() {
    cancelNavigation(false);
  },
  onDrawerToggle() {
    syncHudState();
  },
  onTogglePerf() {
    if (!vfxHud) return false;
    const next = !vfxHud.isPerfVisible();
    vfxHud.setPerfVisible(next);
    return next;
  },
  onToggleSkillMode() {
    if (!onFoot.state.active) return;
    skillModeEnabled = !skillModeEnabled;
    vfxHud.setSkillModeEnabled(skillModeEnabled);
    hud.setBuildHotbarSkillFocus(skillModeEnabled);
    hud.showToast(
      skillModeEnabled
        ? '徒步已切至技能栏 (1-9/0 直接释放 10 个技能)'
        : '徒步已切回建造栏 (1-9/0 选方块 · G 仍可快捷施法)',
      skillModeEnabled ? 'cyan' : 'gold',
      skillModeEnabled ? 'bolt' : 'brick'
    );
    syncHudState();
  },
  onCastAbility(id: AbilityId, aim?: RadialWheelAim | null) {
    audio.unlock();
    radialSkillAimState = null;
    if (isUiBlockingGameplay() || !abilitySystem || !vfxHud) return;
    abilitySystem.selectAbility(id);
    vfxHud.setSelectedAbility(id);
    castLocalAbility(id, aim ? { aim } : undefined);
  },
  onSkillWheelAimChange(id: AbilityId, aim: RadialWheelAim | null) {
    if (!aim || isUiBlockingGameplay()) {
      radialSkillAimState = null;
      return;
    }
    if (!radialSkillAimState || radialSkillAimState.abilityId !== id) {
      radialAimRevealTimer = 0;
    }
    radialSkillAimState = { abilityId: id, aim };
  },
  onWheelOpen() {
    audio.unlock();
    audio.playWheelOpen();
  },
  onWheelTick(layer: number, isLayerSwitch: boolean) {
    audio.unlock();
    audio.playWheelTick(layer, isLayerSwitch);
  },
  onWheelLock() {
    audio.unlock();
    audio.playWheelLock();
  },
  onWheelConfirm() {
    audio.unlock();
    audio.playWheelConfirm();
  },
  onWheelClose(cancelled: boolean) {
    audio.unlock();
    audio.playWheelClose(cancelled);
    if (cancelled) {
      radialSkillAimState = null;
    }
  },
  getAbilityCooldown(id: AbilityId) {
    if (!abilitySystem) return null;
    const rem = abilitySystem.getCooldownRemaining(id);
    const ratio = abilitySystem.getCooldownRatio(id);
    const total = ratio > 0.001 ? rem / ratio : ABILITY_BY_ID[id].cooldown;
    return { remaining: rem, total };
  },
  onReplayTutorial() {
    audio.unlock();
    audio.playUiClick();
    onboardingAutoStarted = true;
    onboardingGuide?.start(true);
  },
});

if (hud.hasStoredMaterialWheelSelection()) {
  const restoredBlock = hud.getSavedMaterialBlock();
  if (restoredBlock !== null) {
    onFoot.selectBlock(restoredBlock);
  }
}

layoutManager.attachHudRoot(hud.getRootEl());

onboardingGuide = new OnboardingGuide(hudContainer, {
  onStepComplete() {
    audio.playPickup();
  },
  onComplete() {
    const alreadyRewarded = readStorage(STORAGE_ONBOARDING_REWARD_KEY) === '1';
    if (!alreadyRewarded) {
      writeStorage(STORAGE_ONBOARDING_REWARD_KEY, '1');
      awardRaceCoins('race', ONBOARDING_REWARD_COINS);
      audio.playLapComplete();
      hud.showToast(
        t('onboardingCompleteToast', { coins: ONBOARDING_REWARD_COINS }),
        'gold',
        'flag'
      );
    } else {
      audio.playPickup();
      hud.showToast(t('onboardingCompleteReplayToast'), 'cyan', 'flag');
    }
  },
});
const emoteWheel = new EmoteWheel(hudContainer, {
  onSelectEmote(emote) {
    audio.unlock();
    audio.playUiClick();
    if (!onFoot.state.active) return;
    if (emote === 'roll') {
      if (onFoot.triggerRoll()) {
        localEmoteSeq++;
      }
    } else {
      if (emote !== null) {
        localEmoteSeq++;
      }
      world.playLocalEmote(emote);
    }
  },
  onOpenChange(open) {
    if (open) {
      exitPointerLockSafe();
      audio.unlock();
    }
  },
  onToggleCrouch() {
    audio.unlock();
    if (!onFoot.state.active || isUiBlockingGameplay()) return;
    if (onFoot.toggleCrouch()) {
      audio.playUiClick();
      saveCurrentSessionState();
    }
  },
  onToggleProne() {
    audio.unlock();
    if (!onFoot.state.active || isUiBlockingGameplay()) return;
    if (onFoot.toggleProne()) {
      audio.playUiClick();
      saveCurrentSessionState();
    }
  },
  onTriggerRoll() {
    audio.unlock();
    if (!onFoot.state.active || isUiBlockingGameplay()) return;
    if (onFoot.triggerRoll()) {
      localEmoteSeq++;
      audio.playUiClick();
    }
  },
});
const mobileFootJumpBtn = hud.getFootJumpButton();
if (mobileFootJumpBtn) {
  hud.markFootJumpWheelBound(true);
  emoteWheel.bindMobileJumpTrigger(mobileFootJumpBtn, triggerMobileFootJumpPulse);
}
syncHudState();

minimapHud = new MinimapHud(hudContainer, {
  onOpenWorldMap() {
    audio.unlock();
    audio.playUiClick();
    playersModal?.close();
    worldMapModal.open(intruderRecords.length > 0 ? 'intruders' : 'markers');
    worldMapModal.updateData(buildWorldMapSnapshot(mqtt.getRemoteRiders()));
    void refreshMapAndIntruders();
  },
});

function formatMigrationSummary(res?: GuestMigrationResult): string {
  const zh = getLang() === 'zh';
  if (!res) return zh ? '已完成同步' : 'Synced';
  const parts: string[] = [];
  if (res.extraCoins > 0) parts.push(zh ? `+${res.extraCoins}金币` : `+${res.extraCoins} coins`);
  if (res.garageUpgrades > 0) parts.push(zh ? `+${res.garageUpgrades}改装` : `+${res.garageUpgrades} mods`);
  if (res.newWeapons > 0) parts.push(zh ? `+${res.newWeapons}武器` : `+${res.newWeapons} weapons`);
  if (res.extraBlocks > 0) parts.push(zh ? `+${res.extraBlocks}材料` : `+${res.extraBlocks} blocks`);
  if (res.blueprints > 0) parts.push(zh ? `+${res.blueprints}蓝图` : `+${res.blueprints} blueprints`);
  if (res.mapMarkers > 0) parts.push(zh ? `+${res.mapMarkers}标记` : `+${res.mapMarkers} markers`);
  if (res.customAvatars > 0) parts.push(zh ? `+${res.customAvatars}形象` : `+${res.customAvatars} avatars`);
  if (res.ownedWorldBlocks > 0) parts.push(zh ? `${res.ownedWorldBlocks}建筑方块归属` : `${res.ownedWorldBlocks} owned blocks`);
  if (res.ownedNamedBuildings > 0) parts.push(zh ? `${res.ownedNamedBuildings}座建筑` : `${res.ownedNamedBuildings} buildings`);
  return parts.length > 0 ? parts.join(' · ') : zh ? '已完成同步' : 'Synced';
}

async function refreshGuestMigrationPreview(toastIfAvailable: boolean): Promise<void> {
  const fp = serverClient.getBrowserFingerprint();
  if (!serverClient.isAuthenticated()) {
    hud.setFingerprintState(fp, null);
    return;
  }
  const preview = await serverClient.previewGuestMigration();
  hud.setFingerprintState(fp, preview);
  if (toastIfAvailable && preview?.hasData) {
    hud.showToast(t('migrateDetectedToast'), 'gold', 'user');
  }
}

function applyLoggedInAccount(acc: GameAccount): void {
  const dn = (acc.displayName || acc.username).slice(0, 14);
  writeStorage(STORAGE_NAME_KEY, dn);
  player.state.name = dn;
  mqtt.setName(dn);
  hud.applyExternalName(dn);
  if (Number.isFinite(acc.avatarIdx)) {
    const safeAv = ((Math.trunc(acc.avatarIdx) % AVATAR_COUNT) + AVATAR_COUNT) % AVATAR_COUNT;
    player.state.avatarIdx = safeAv;
    mqtt.setAvatar(safeAv);
    writeStorage(STORAGE_AVATAR_KEY, String(safeAv));
    hud.refreshLocalAvatar();
  }
  void refreshEconomyAndBlueprints();
}

const initialRoomInfo = mqtt.getRoomInfo();
syncDeterministicRoomSystems(initialRoomInfo.room);
voxels.loadRoom(initialRoomInfo.room);
clearArcadeCityVoxels();

serverClient = new ServerClient(mqtt.clientId, initialName, {
  onStatusChange(status, url) {
    hud.setServerState(status, url);
  },
  onAccountChange(account) {
    hud.setAccountState(account);
  },
  onWorldSnapshot(_room, blocks) {
    voxels.replaceFromServer(blocks);
    clearArcadeCityVoxels();
  },
  onVoxelUpdate(ev) {
    if (ev.op === 'set' && ev.b && ev.b >= 1 && ev.b <= 10) {
      voxels.setBlock(
        ev.gx ?? 0,
        ev.gy ?? 0,
        ev.gz ?? 0,
        ev.b as BlockType,
        true,
        ev.ownerId,
        ev.ownerName
      );
    } else if (ev.op === 'del') {
      voxels.removeBlock(ev.gx ?? 0, ev.gy ?? 0, ev.gz ?? 0);
    } else if (ev.op === 'clear') {
      voxels.clearAll();
    }
  },
  onVoxelRejected(_reason, ownerName, remainingSec) {
    hud.showToast(
      t('shieldBlockedToast', { owner: ownerName || '其他玩家', sec: Math.max(1, remainingSec) }),
      'red',
      'shield'
    );
    // Re-sync world from server so any optimistic local edit reverts cleanly
    serverClient.connectRoom(mqtt.displayRoom);
    void refreshEconomyAndBlueprints();
  },
  onIntruderAlert(record) {
    intruderRecords = [record, ...intruderRecords.filter((r) => r.id !== record.id)].slice(0, 100);
    syncIntruderVisuals();
    audio.playIntruderAlert();
    const msg = t('intruderAlertToast', { name: record.intruderName });
    hud.showToast(msg, 'red', 'intruder');
    hud.pushBroadcast(msg, 'red', 'intruder');
    if (worldMapModal?.isOpen()) {
      worldMapModal.updateData(buildWorldMapSnapshot(mqtt.getRemoteRiders()));
    }
  },
});

worldMapModal = new WorldMapModal(hudContainer, {
  onToggle(open) {
    if (open) {
      hud.closeDrawer();
      exitPointerLockSafe();
      clearHeldInputs();
    }
    syncHudState();
  },
  onToast(msg, accent) {
    hud.showToast(msg, accent ?? 'cyan', 'map');
  },
  async onTeleportTo(wx, ws, label, useCard, _intruderId, exact) {
    if (!useCard && !exact && isNearArcadeCity(wx, ws)) {
      await teleportToArcadeEntrance();
      return;
    }
    await teleportPlayerTo(wx, ws, label, useCard);
  },
  onNavigateTo(wx, ws, label) {
    startNavigation(wx, ws, label);
    worldMapModal.close();
  },
  onCancelNavigation() {
    cancelNavigation(false);
  },
  onJoinCoopRelic() {
    worldMapModal.close();
    joinPendingCoopRelic();
  },
  async onAddMarker(name, wx, wy, ws, color) {
    const res = await serverClient.saveMapMarker({ name, wx, wy, ws, color });
    if (res.ok && res.marker) {
      audio.playUiClick();
      mapMarkers = [res.marker, ...mapMarkers.filter((m) => m.id !== res.marker!.id)];
      worldMapModal.updateData(buildWorldMapSnapshot(mqtt.getRemoteRiders()));
      hud.showToast(`已标记「${res.marker.name}」`, 'gold', 'pin');
    } else {
      hud.showToast(res.error || '标记失败', 'red', 'warning');
    }
  },
  async onDeleteMarker(id) {
    const res = await serverClient.deleteMapMarker(id);
    if (res.ok) {
      mapMarkers = mapMarkers.filter((m) => m.id !== id);
      worldMapModal.updateData(buildWorldMapSnapshot(mqtt.getRemoteRiders()));
    }
  },
  async onNameBuilding(name, gx, gy, gz) {
    const res = await serverClient.saveNamedBuilding(mqtt.displayRoom, name, gx, gy, gz);
    if (res.ok) {
      audio.playUiClick();
      if (res.buildings) {
        namedBuildings = res.buildings;
      } else if (res.building) {
        namedBuildings = [res.building, ...namedBuildings.filter((b) => b.id !== res.building!.id)];
      }
      syncNamedBuildingVisuals();
      worldMapModal.updateData(buildWorldMapSnapshot(mqtt.getRemoteRiders()));
      hud.showToast(`建筑已命名为「${name}」`, 'gold', 'blueprint');
    } else {
      hud.showToast(res.error || '命名失败', 'red', 'warning');
    }
  },
  async onDeleteNamedBuilding(id) {
    const res = await serverClient.deleteNamedBuilding(id, mqtt.displayRoom);
    if (res.ok) {
      namedBuildings = namedBuildings.filter((b) => b.id !== id);
      syncNamedBuildingVisuals();
      worldMapModal.updateData(buildWorldMapSnapshot(mqtt.getRemoteRiders()));
    }
  },
  async onDismissIntruder(id) {
    const res = await serverClient.dismissIntruderRecord(id);
    if (res.ok) {
      intruderRecords = intruderRecords.filter((r) => r.id !== id);
      syncIntruderVisuals();
      worldMapModal.updateData(buildWorldMapSnapshot(mqtt.getRemoteRiders()));
    }
  },
  onOpenShop() {
    worldMapModal.close();
    economyModal.open('shop');
  },
  onOpenArcadeCity() {
    audio.unlock();
    audio.playUiClick();
    worldMapModal.close();
    arcadeCityModal.open();
  },
  onCopyRoomLink() {
    copyCurrentRoomInviteLink();
  },
  onOpenRoomLobby() {
    audio.unlock();
    audio.playUiClick();
    hud.openHomeModal();
  },
  onNameChange(name: string) {
    applyLocalPlayerName(name, true);
  },
});

function copyCurrentRoomInviteLink(): void {
  const roomSlug = mqtt.displayRoom;
  const baseUrl = `${window.location.origin}${window.location.pathname}`;
  let shareUrl = baseUrl;
  if (roomSlug !== 'global') {
    const params = new URLSearchParams();
    params.set('room', roomSlug);
    if (mqtt.isRoomLocked && mqtt.roomPassword) {
      params.set('pwd', mqtt.roomPassword);
    }
    shareUrl = `${baseUrl}?${params.toString()}`;
  }
  copyTextToClipboard(shareUrl);
  hud.showToast(t('linkCopied'), 'gold', 'copy');
}

playersModal = new PlayersModal(hudContainer, {
  onToggle(open) {
    if (open) {
      hud.closeDrawer();
      exitPointerLockSafe();
      clearHeldInputs();
    }
    syncHudState();
  },
  onToast(msg, accent) {
    hud.showToast(msg, accent ?? 'cyan', 'user');
  },
  async onTeleportTo(wx, ws, label, exact) {
    if (!exact && isNearArcadeCity(wx, ws)) {
      await teleportToArcadeEntrance();
      return;
    }
    await teleportPlayerTo(wx, ws, label, false);
  },
  onNavigateTo(wx, ws, label) {
    startNavigation(wx, ws, label);
  },
  onLocateOnMap(wx, ws) {
    audio.unlock();
    audio.playUiClick();
    worldMapModal.open('markers');
    worldMapModal.updateData(buildWorldMapSnapshot(mqtt.getRemoteRiders()));
    worldMapModal.focusOn(wx, ws);
    void refreshMapAndIntruders();
  },
  onCopyRoomLink() {
    copyCurrentRoomInviteLink();
  },
  onOpenRoomLobby() {
    audio.unlock();
    audio.playUiClick();
    hud.openHomeModal();
  },
  onNameChange(name: string) {
    applyLocalPlayerName(name, true);
  },
});

const arcadeCityModalOptions = {
  onOpenChange(open: boolean) {
    if (open) {
      resetStreetPursuit();
      hud.closeDrawer();
      exitPointerLockSafe();
      clearHeldInputs();
    }
    syncHudState();
  },
  onMatchReward(result: { coinsEarned: number }) {
    if (result.coinsEarned > 0) {
      awardRaceCoins('race', result.coinsEarned);
      audio.playLapComplete();
      hud.showToast(t('arcadeRewardToast', { coins: result.coinsEarned }), 'gold', 'coin');
    }
  },
  getPlayerName: () => player.state.name,
  getPlayerId: () => mqtt.clientId,
};
arcadeCityModal = new ArcadeCityModal(hudContainer, arcadeCityModalOptions);

avatarStudioModal = new AvatarStudioModal(hudContainer, {
  onToggle(open) {
    if (open) {
      hud.closeDrawer();
      exitPointerLockSafe();
      clearHeldInputs();
    }
    syncHudState();
  },
  onToast(msg, accent) {
    hud.showToast(msg, accent ?? 'cyan', 'avatarStudio');
  },
  async onSaveAvatar(av) {
    const res = await serverClient.saveCustomAvatar(av);
    if (res.ok) {
      if (res.avatars) {
        savedCustomAvatars = res.avatars;
      } else if (res.avatar) {
        savedCustomAvatars = [res.avatar, ...savedCustomAvatars.filter((a) => a.id !== res.avatar!.id)];
      }
      if (res.avatar) {
        await serverClient.setActiveCustomAvatar(res.avatar.id);
        applyActiveCustomAvatar(res.avatar, true);
      }
      avatarStudioModal.refreshSaved(savedCustomAvatars, activeCustomAvatarId);
      hud.showToast(t('avatarSwitchedToast'), 'cyan', 'avatarStudio');
    } else {
      hud.showToast(res.error || '形象保存失败', 'red', 'warning');
    }
  },
  async onSelectAvatar(av) {
    await serverClient.setActiveCustomAvatar(av?.id ?? '');
    applyActiveCustomAvatar(av, true);
    avatarStudioModal.refreshSaved(savedCustomAvatars, activeCustomAvatarId, player.state.avatarIdx);
    hud.showToast(av ? t('avatarSwitchedToast') : t('avatarResetToast'), av ? 'cyan' : 'gold', 'avatarStudio');
  },
  async onSelectBuiltInAvatar(avatarIdx) {
    const safeIdx = ((Math.trunc(avatarIdx) % AVATAR_COUNT) + AVATAR_COUNT) % AVATAR_COUNT;
    writeStorage(STORAGE_AVATAR_KEY, String(safeIdx));
    removeStorage(STORAGE_CUSTOM_AVATAR_KEY);
    if (activeCustomAvatarId) {
      await serverClient.setActiveCustomAvatar('');
      applyActiveCustomAvatar(null, true);
    } else {
      setCustomAvatar(mqtt.clientId, null);
      mqtt.setCustomAvatar(null);
    }
    player.state.avatarIdx = safeIdx;
    mqtt.setAvatar(safeIdx);
    void serverClient.syncProfile({ avatarIdx: safeIdx });
    hud.refreshLocalAvatar();
    avatarStudioModal.refreshSaved(savedCustomAvatars, activeCustomAvatarId, safeIdx);
    audio.unlock();
    audio.playSelectVoice(safeIdx);
    const meta = PIXEL_AVATARS[safeIdx];
    if (meta) {
      hud.showToast(getLang() === 'zh' ? meta.zhName : meta.name, 'gold', 'avatarStudio');
    }
  },
  async onDeleteAvatar(id) {
    const res = await serverClient.deleteCustomAvatar(id);
    if (res.ok) {
      savedCustomAvatars = res.avatars ?? savedCustomAvatars.filter((a) => a.id !== id);
      if (activeCustomAvatarId === id) {
        applyActiveCustomAvatar(null, true);
      }
      avatarStudioModal.refreshSaved(savedCustomAvatars, activeCustomAvatarId);
    }
  },
});

webSshModal = new WebSshModal(hudContainer, serverClient, {
  onToggle(open) {
    if (open) {
      hud.closeDrawer();
      exitPointerLockSafe();
      clearHeldInputs();
    }
    syncHudState();
  },
  onToast(msg, accent) {
    hud.showToast(msg, accent ?? 'cyan', 'terminal');
  },
});

aiBuilderModal = new AiBuilderModal(hudContainer, {
  onToggle(open) {
    if (open) {
      hud.closeDrawer();
      exitPointerLockSafe();
      clearHeldInputs();
    }
    syncHudState();
  },
  onToast(msg, accent) {
    hud.showToast(msg, accent ?? 'cyan', 'sparkle');
  },
  onBuildBlocks(name: string, blocks: AiBuildBlock[]) {
    aiBuilderModal.close();
    enqueueBlockBuildPlan(name, blocks);
  },
});

economyModal = new EconomyModal(hudContainer, serverClient, {
  onToggle(open) {
    if (open) {
      hud.closeDrawer();
      exitPointerLockSafe();
      clearHeldInputs();
      economyModal.refreshState(
        economyState,
        player.state.heldItems,
        savedBlueprints,
        getBlueprintSelectionInfo(),
        garageState,
        player.state.weapon,
        getBuildingIncomeSummary()
      );
      void refreshEconomyAndBlueprints();
    }
    syncHudState();
  },
  onToast(msg, accent) {
    hud.showToast(msg, accent ?? 'gold', 'shop');
  },
  onEconomyUpdated(state) {
    syncEconomyUi(state);
  },
  onShopPurchased(kind) {
    if (kind === 'shield') {
      audio.playShieldActivate();
    } else {
      audio.playShopBuy();
    }
  },
  async onUpgradeBikeMod(modId) {
    await handleUpgradeBikeMod(modId);
  },
  async onBuyOrEquipWeapon(weaponId) {
    await handleBuyOrEquipWeapon(weaponId);
  },
  async onClaimBuildingIncome() {
    await handleClaimBuildingIncome(false);
  },
  onStashHeldItem(_heldIdx, _item) {
    stashCurrentHeldItem();
  },
  onUseBagItem(bagIndex) {
    fireBagItem(bagIndex);
  },
  onSetBlueprintCornerA() {
    const p = getBuildOriginForPlayer();
    blueprints.setPos1(p.gx, p.gy, p.gz);
    hud.showToast(`蓝图角点 A 已设 (${p.gx}, ${p.gy}, ${p.gz})`, 'gold', 'blueprint');
    economyModal.refreshState(economyState, player.state.heldItems, savedBlueprints, getBlueprintSelectionInfo());
  },
  onSetBlueprintCornerB() {
    const p = getBuildOriginForPlayer();
    blueprints.setPos2(p.gx, p.gy, p.gz);
    hud.showToast(`蓝图角点 B 已设 (${p.gx}, ${p.gy}, ${p.gz})`, 'gold', 'blueprint');
    economyModal.refreshState(economyState, player.state.heldItems, savedBlueprints, getBlueprintSelectionInfo());
  },
  onClearBlueprintSelection() {
    blueprints.clearSelection();
    blueprints.setActivePreview(null);
    economyModal.refreshState(economyState, player.state.heldItems, savedBlueprints, getBlueprintSelectionInfo());
  },
  async onSaveBlueprint(name: string) {
    const cap = blueprints.captureFromWorld(voxels, name);
    if (!cap.ok || !cap.blueprint) {
      hud.showToast(cap.error || '请先在地图中选择建筑角点 A 和 B', 'red', 'warning');
      return;
    }
    const res = await serverClient.saveBlueprint({
      name: cap.blueprint.name,
      sizeX: cap.blueprint.sizeX,
      sizeY: cap.blueprint.sizeY,
      sizeZ: cap.blueprint.sizeZ,
      blocks: cap.blueprint.blocks,
    });
    if (res.ok && res.blueprint) {
      savedBlueprints = [res.blueprint, ...savedBlueprints.filter((b) => b.id !== res.blueprint!.id)];
      blueprints.clearSelection();
      hud.showToast(t('bpSavedToast', { name: cap.blueprint.name }), 'cyan', 'blueprint');
      economyModal.refreshState(economyState, player.state.heldItems, savedBlueprints, getBlueprintSelectionInfo());
    } else {
      hud.showToast(res.error || '蓝图保存失败', 'red', 'warning');
    }
  },
  onPreviewBlueprint(bp) {
    if (!bp) {
      blueprints.setActivePreview(null);
      return;
    }
    const converted: SavedBlueprint = {
      id: bp.id,
      name: bp.name,
      sizeX: bp.sizeX,
      sizeY: bp.sizeY,
      sizeZ: bp.sizeZ,
      blocks: bp.blocks.map((b) => ({ dx: b.dx, dy: b.dy, dz: b.dz, b: Math.min(10, Math.max(1, b.b)) as BlockType })),
      createdAt: bp.createdAt,
    };
    blueprints.setActivePreview(converted);
    economyModal.close();
    hud.showToast(
      touchModeActive
        ? '蓝图预览已开启，走到目标位置点击交互重建'
        : '蓝图预览已开启，走到目标位置按 F 或点重建',
      'cyan',
      'blueprint'
    );
  },
  onRebuildBlueprint(bp) {
    economyModal.close();
    blueprints.setActivePreview(null);
    enqueueBlockBuildPlan(bp.name, bp.blocks);
  },
  async onDeleteBlueprint(id: string) {
    const res = await serverClient.deleteBlueprint(id);
    if (res.ok) {
      savedBlueprints = savedBlueprints.filter((b) => b.id !== id);
      economyModal.refreshState(economyState, player.state.heldItems, savedBlueprints, getBlueprintSelectionInfo());
    }
  },
});

hud.setServerState(serverClient.getStatus(), serverClient.getServerUrl());
hud.setAccountState(serverClient.getAccount());
hud.setFingerprintState(serverClient.getBrowserFingerprint(), null);
serverClient.setGuestProfileMeta({
  displayName: player.state.name,
  colorIdx: player.state.colorIdx,
  avatarIdx: player.state.avatarIdx,
  kos: player.state.kos,
});
const savedStyle = readStorage(STORAGE_VISUAL_STYLE_KEY);
if (savedStyle === 'pixel') {
  world.setPixelScale(2);
  hud.setPixelScale(2);
} else {
  world.setVisualStyle('hq');
  hud.setPixelScale(1);
}
syncEconomyUi(serverClient.getCachedEconomyState());
syncGarageToControllers(true);

function normalizeAngleRad(rad: number): number {
  if (!Number.isFinite(rad)) return 0;
  let a = rad % (Math.PI * 2);
  if (a > Math.PI) a -= Math.PI * 2;
  else if (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function buildCurrentSessionState(): SavedSessionState | null {
  if (!sessionPersistenceReady || !player || !onFoot || !world) return null;
  if (player.isWandCollapsed() || onFoot.isWandCollapsed()) return null;

  const st = player.state;
  const bikePose = player.getWorldPose();
  const camMode: SavedCameraMode =
    world.cameraMode === 0 || world.cameraMode === 1 || world.cameraMode === 2
      ? world.cameraMode
      : 0;
  const lap = Math.max(1, lastLap, getLapNumber(st.s));
  const mode = onFoot.state.active ? 'onFoot' : 'riding';
  const freeRoam = Boolean(st.freeRoam);
  const bikeHeading = normalizeAngleRad(
    typeof st.heading === 'number' && Number.isFinite(st.heading) ? st.heading : bikePose.yaw
  );
  const freeHeading = normalizeAngleRad(bikePose.yaw);

  const bike = {
    s: st.s,
    x: st.x,
    y: st.y,
    speed: st.speed,
    lap,
    heading: bikeHeading,
    freeWx: bikePose.wx,
    freeWy: bikePose.wy,
    freeWs: bikePose.ws,
    freeHeading,
    weapon: st.weapon,
    nitro: Math.max(0, Math.min(100, st.nitro)),
    hp: Math.max(0, st.hp),
    cameraMode: camMode,
  };

  const room = mqtt?.displayRoom || initialRoomInfo?.room;

  if (mode === 'onFoot') {
    const f = onFoot.state;
    const pb = f.parkedBike;
    const pbS = Number.isFinite(pb.ws) ? pb.ws : st.s;
    const pbX = Number.isFinite(pb.wx) ? pb.wx - roadX(pbS) : st.x;
    const pbY = Number.isFinite(pb.wy)
      ? Math.max(0, pb.wy - openWorldGroundY(pb.wx, pbS))
      : st.y;
    return {
      version: 1,
      savedAt: Date.now(),
      room,
      mode: 'onFoot',
      freeRoam,
      bike,
      onFoot: {
        wx: f.wx,
        wy: f.wy,
        ws: f.ws,
        yaw: normalizeAngleRad(f.yaw),
        pitch: Math.max(-1.45, Math.min(1.45, f.pitch)),
        stance: f.stance,
        cameraMode: f.cameraMode,
        selectedBlock: f.selectedBlock,
        parkedBikeS: pbS,
        parkedBikeX: pbX,
        parkedBikeY: pbY,
        parkedBikeWx: pb.wx,
        parkedBikeWy: pb.wy,
        parkedBikeWs: pb.ws,
        parkedBikeHeading: normalizeAngleRad(pb.yaw),
        parkedBikeFreeRoam: freeRoam,
      },
    };
  }

  return {
    version: 1,
    savedAt: Date.now(),
    room,
    mode: 'riding',
    freeRoam,
    bike,
  };
}

function saveCurrentSessionState(): void {
  const snap = buildCurrentSessionState();
  if (!snap) return;
  saveSessionState(snap);
  lastSessionAutosaveMs = performance.now();
}

function restoreSavedSessionOnBoot(): boolean {
  const saved = loadSessionState();
  if (!saved) return false;
  if (saved.room && saved.room !== initialRoomInfo.room) return false;

  const maxHp = player.getMaxHp();
  const restoredHp = saved.bike.hp > 0 ? Math.min(maxHp, saved.bike.hp) : maxHp;
  const restoredNitro = Math.max(0, Math.min(100, saved.bike.nitro));
  const restoredWeapon =
    isWeaponType(saved.bike.weapon) && isWeaponUnlocked(garageState, saved.bike.weapon)
      ? saved.bike.weapon
      : null;

  if (saved.bike.cameraMode !== undefined) {
    world.cameraMode = saved.bike.cameraMode as CameraMode;
    hud.setCameraMode(world.cameraMode);
  }

  if (saved.mode === 'onFoot' && saved.onFoot) {
    const f = saved.onFoot;
    const pbWx = f.parkedBikeWx;
    const pbWs = f.parkedBikeWs;
    const pbGroundY = openWorldGroundY(pbWx, pbWs);
    let pbWy = Math.max(
      pbGroundY,
      voxels.getSupportHeight(pbWx, pbWs, 0.45, 0.85, Math.max(f.parkedBikeWy + 1.2, pbGroundY + 64))
    );
    if (f.parkedBikeWy > pbWy && f.parkedBikeWy - pbWy < 12) {
      pbWy = f.parkedBikeWy;
    }

    player.remountAt(pbWx, pbWy, pbWs, f.parkedBikeHeading);
    player.parkForDismount();
    player.state.hp = restoredHp;
    player.state.nitro = restoredNitro;
    if (restoredWeapon !== null) {
      player.cycleWeapon(restoredWeapon);
    }

    onFoot.dismountFromBike(pbWx, pbWy, pbWs, f.parkedBikeHeading, voxels);

    const footGroundY = openWorldGroundY(f.wx, f.ws);
    let safeFootWy = Math.max(
      footGroundY,
      voxels.getSupportHeight(f.wx, f.ws, 0.34, 0.34, Math.max(f.wy + 1.2, footGroundY + 64))
    );
    if (f.wy > safeFootWy && f.wy - safeFootWy < 12) {
      safeFootWy = f.wy;
    }
    let guard = 0;
    while (guard < 16 && voxels.overlapsBox(f.wx, safeFootWy + 0.05, f.ws, 0.34, 1.67, 0.34)) {
      safeFootWy += 1.0;
      guard++;
    }

    onFoot.state.wx = f.wx;
    onFoot.state.wy = safeFootWy;
    onFoot.state.ws = f.ws;
    onFoot.state.vx = 0;
    onFoot.state.vy = 0;
    onFoot.state.vs = 0;
    onFoot.state.yaw = f.yaw;
    onFoot.state.facingYaw = f.yaw;
    onFoot.state.pitch = Math.max(-1.45, Math.min(1.45, f.pitch));
    onFoot.state.grounded = true;
    onFoot.state.supportY = safeFootWy;
    onFoot.state.stance = f.stance;
    onFoot.state.slideTimer = 0;
    onFoot.state.rollTimer = 0;
    onFoot.state.eyeHeightOffset =
      f.stance === 'prone' ? -1.06 : f.stance === 'crouch' ? -0.46 : 0;
    onFoot.setCameraMode(f.cameraMode);
    onFoot.selectBlock(f.selectedBlock as BlockType);
    onFoot.state.distToBike = Math.hypot(
      onFoot.state.wx - pbWx,
      onFoot.state.wy - pbWy,
      signedTrackDelta(onFoot.state.ws, pbWs)
    );
    onFoot.refreshAim(voxels);

    syncLocalOnFootToPlayerState();
    lastLap = Math.max(1, saved.bike.lap, getLapNumber(player.state.s));
    animals.setSpawnSafeOrigin(onFoot.state.ws);
    hud.setOnFootCameraMode(onFoot.state.cameraMode);
    hud.setOpenWorldMode(
      true,
      true,
      onFoot.state.selectedBlock,
      onFoot.state.distToBike,
      Boolean(onFoot.state.aimHit)
    );
    syncHudState();
    return true;
  }

  if (saved.freeRoam) {
    const fx = saved.bike.freeWx;
    const fs = saved.bike.freeWs;
    const groundY = openWorldGroundY(fx, fs);
    let safeWy = Math.max(
      groundY,
      voxels.getSupportHeight(fx, fs, 0.45, 0.85, Math.max(saved.bike.freeWy + 1.2, groundY + 64))
    );
    if (saved.bike.freeWy > safeWy && saved.bike.freeWy - safeWy < 12) {
      safeWy = saved.bike.freeWy;
    }
    let guard = 0;
    while (guard < 16 && voxels.overlapsBox(fx, safeWy + 0.08, fs, 0.45, 1.4, 0.45)) {
      safeWy += 1.0;
      guard++;
    }
    player.remountAt(fx, safeWy, fs, saved.bike.freeHeading);
  } else {
    const safeS = Math.max(0, saved.bike.s);
    const safeX = Math.max(-10.2, Math.min(10.2, saved.bike.x));
    player.spawnAt(safeS, safeX, 0);
    player.state.x = safeX;
    player.state.y = Math.max(0, Math.min(12, saved.bike.y));
  }

  player.state.hp = restoredHp;
  player.state.nitro = restoredNitro;
  if (restoredWeapon !== null) {
    player.cycleWeapon(restoredWeapon);
  }
  lastLap = Math.max(1, saved.bike.lap, getLapNumber(player.state.s));
  animals.setSpawnSafeOrigin(player.state.s);
  hud.setOpenWorldMode(
    Boolean(player.state.freeRoam),
    false,
    onFoot.state.selectedBlock,
    0,
    false
  );
  syncHudState();
  return true;
}

restoredSessionOnBoot = restoreSavedSessionOnBoot();
sessionPersistenceReady = true;
lastSessionAutosaveMs = performance.now();
window.addEventListener('beforeunload', saveCurrentSessionState);
window.addEventListener('pagehide', saveCurrentSessionState);
serverClient.connectRoom(initialRoomInfo.room);
void serverClient.verifySession().then(async (acc) => {
  if (acc) {
    hud.setAccountState(acc);
    await refreshEconomyAndBlueprints();
    void refreshGuestMigrationPreview(false);
  } else {
    const hydrated = await serverClient.hydrateGuestFromFingerprint();
    if (hydrated.restored && hydrated.profile) {
      if (
        hydrated.profile.displayName &&
        (/^RIDER_[0-9A-Z]{4}$/i.test(player.state.name) || !readStorage(STORAGE_NAME_KEY))
      ) {
        const dn = hydrated.profile.displayName.slice(0, 14);
        writeStorage(STORAGE_NAME_KEY, dn);
        player.state.name = dn;
        mqtt.setName(dn);
        hud.applyExternalName(dn);
      }
      if (Number.isFinite(hydrated.profile.avatarIdx)) {
        const safeAv =
          ((Math.trunc(hydrated.profile.avatarIdx) % AVATAR_COUNT) + AVATAR_COUNT) % AVATAR_COUNT;
        player.state.avatarIdx = safeAv;
        mqtt.setAvatar(safeAv);
        writeStorage(STORAGE_AVATAR_KEY, String(safeAv));
        hud.refreshLocalAvatar();
      }
      hud.showToast(t('fpRestoredToast'), 'cyan', 'server');
    }
    await refreshEconomyAndBlueprints();
  }
});
hud.setRoomInfo(
  initialRoomInfo.room,
  initialRoomInfo.locked,
  initialRoomInfo.title,
  initialRoomInfo.isHost
);

itemCallbacks = {
  onBroadcast(text, accent = 'gold', icon?: PixelIconId) {
    hud.pushBroadcast(text, accent, icon);
  },
  onToast(text, accent = 'gold', icon?: PixelIconId) {
    hud.showToast(text, accent, icon);
  },
  onPickup(label, icon) {
    playPickupChain();
    vfxHud.showCombatNotice(label, icon);
  },
  onPublishNetEvent(ev) {
    mqtt.publishItemEvent(ev);
  },
  onHitRival(target, _item: ItemType, dmg, knockX, ko, spinOut, fromBot = false) {
    if (target.invulnTimer > 0 || target.turboShieldTimer > 0) return;
    const impactPose = getRiderWorldPos(target);
    let confirmedKo = ko;
    if (target.isBot) {
      const botKo = spinOut
        ? ai.applySpinOut(target.id, 1.3, dmg)
        : ai.applyHit(target.id, dmg, knockX);
      confirmedKo = ko || botKo;
      if (confirmedKo && !fromBot) {
        player.state.kos += 1;
        player.state.nitro = Math.min(100, player.state.nitro + 32);
        awardRaceCoins('ko', 60);
      }
    } else if (ko && !fromBot) {
      player.state.kos += 1;
      player.state.nitro = Math.min(100, player.state.nitro + 32);
      awardRaceCoins('ko', 60);
    }
    if (!fromBot) playRiderImpact(1, combatImpactTier(dmg, confirmedKo), target, impactPose);
    if (damageNumbers) {
      const vfxPos = world.worldAbsToVfxLocal(impactPose.wx, impactPose.wy, impactPose.ws);
      damageNumbers.spawnDamage(vfxPos, dmg, {
        targetId: target.id,
        color: '#ffbe3b',
        isCrit: dmg >= 60,
        isKill: confirmedKo,
      });
    }
  },
  onPoliceDragRival(target, dt, shoveX) {
    if (target.isBot) {
      ai.applyPoliceDrag(target.id, dt, shoveX);
    }
  },
  onAffectTraffic(car: TrafficCar, kind: CarItemEffectKind, dirX: number) {
    const res = traffic.applyItemEffectToCar(car.id, kind, dirX);
    if (!res.hit) return;
    if (res.isTruck) {
      if (kind === 'banana') {
        audio.playBananaSlip();
      } else if (kind === 'blast' || kind === 'trap' || kind === 'sniper') {
        audio.playTruckCrash();
      }
      world.triggerShake(kind === 'blast' ? 0.45 : 0.25, 0.22);
    }
    if (res.broadcastKey) {
      const accent = kind === 'banana' ? 'gold' : 'red';
      const icon: PixelIconId =
        kind === 'banana'
          ? 'item_banana'
          : kind === 'trap' || kind === 'sniper'
            ? 'item_trap'
            : kind === 'police'
              ? 'item_police'
              : kind === 'magnet'
                ? 'item_magnet'
                : 'blast';
      const msg = t(res.broadcastKey);
      hud.pushBroadcast(msg, accent, icon);
      hud.showToast(msg, accent, icon);
    }
  },
  onLocalDamage(dmg, knockX, ko, sourceLabel, popup, icon, source) {
    if (!player.canTakeCombatHit()) return;
    const before = player.state.hp;
    const isKo = player.applyExternalHit(dmg, knockX, ko, Boolean(source?.isBot && canUseSoloCombatFeel()));
    const strong = isKo || dmg >= 38;
    if (source) showLocalDamageFrom(source.wx, source.ws, strong);
    else showLocalDamageDirection(knockX, 0, strong);
    if (onFoot.state.active) {
      onFoot.applyKnockback(knockX * 0.65, 0, isKo ? 6.5 : 4.4);
      world.triggerLocalHitReaction(isKo || dmg >= 25);
    }
    audio.playHurtVoice(isKo, false, getLocalVoiceAvatarIdx());
    if (isKo) {
      audio.playCrash();
    }
    world.triggerShake(isKo ? 0.68 : 0.36, isKo ? 0.38 : 0.22);
    if (damageNumbers) {
      const pPose = onFoot.state.active
        ? { wx: onFoot.state.wx, wy: onFoot.state.wy, ws: onFoot.state.ws }
        : player.getWorldPose();
      damageNumbers.spawnPlayerHit(
        world.worldAbsToVfxLocal(pPose.wx, pPose.wy, pPose.ws),
        before - player.state.hp
      );
    }
    const fxS = onFoot.state.active ? onFoot.state.ws : player.state.s;
    const fxX = onFoot.state.active ? onFoot.state.wx - roadX(fxS) : player.state.x;
    spawnParticlePreset('crash', fxS, fxX, 0.9, onFoot.state.active ? 0 : player.state.speed * 0.35);
    world.spawnHitPopup(popup, fxS, fxX, 1.75);
    hud.showToast(
      isKo ? t('koBy', { name: sourceLabel }) : t('hitBy', { name: sourceLabel }),
      'red',
      isKo ? 'skull' : (icon ?? 'blast')
    );
  },
  onLocalSpinOut(duration, dmg, sourceLabel, source) {
    if (!player.canTakeCombatHit()) return;
    const causedKo = player.applySpinOut(duration, dmg, Boolean(source?.isBot && canUseSoloCombatFeel()));
    if (source) showLocalDamageFrom(source.wx, source.ws, causedKo);
    else showLocalDamageDirection(0, 1, causedKo);
    if (onFoot.state.active) {
      onFoot.applyKnockback((Math.random() - 0.5) * 8, 0, 5.0);
      world.triggerLocalHitReaction(causedKo);
    }
    world.triggerShake(0.32, 0.24);
    const fxS = onFoot.state.active ? onFoot.state.ws : player.state.s;
    const fxX = onFoot.state.active ? onFoot.state.wx - roadX(fxS) : player.state.x;
    world.spawnHitPopup(causedKo ? 'KO' : 'SLIP', fxS, fxX, 1.7);
    hud.showToast(t('hitBy', { name: sourceLabel }), 'gold', 'item_banana');
    if (causedKo) {
      audio.playCrash();
    }
  },
  onLocalPoliceDrag(dt, shoveX) {
    return player.applyPoliceDrag(dt, shoveX);
  },
  onLocalActivateTurbo(duration) {
    player.activateTurboShield(duration);
  },
  onLocalActivateMagnet(duration) {
    player.activateMagnet(duration);
  },
  onSfx(kind) {
    switch (kind) {
      case 'pickup':
        audio.playPickup();
        break;
      case 'explosion':
        audio.playExplosion();
        break;
      case 'sniperLock':
        audio.playSniperLock();
        break;
      case 'sniperShot': {
        audio.playSniperShot();
        const l = items.visuals.sniperLaser;
        world.triggerSniperBeamGlsl(l.fromS, l.fromX, l.fromY, l.toS, l.toX, l.toY, 0x38f9ff);
        if (relicManager?.isActive()) {
          const absHit = roadToWorldAbs(l.toS, l.toX, l.toY, { wx: 0, wy: 0, ws: 0 });
          const vfxHit = world.worldAbsToVfxLocal(absHit.wx, absHit.wy, absHit.ws);
          relicManager.applyWeaponOrItemHit(vfxHit, 5.2, 85, '#38f9ff');
        }
        break;
      }
      case 'siren':
        audio.playSiren();
        break;
      case 'bananaSlip':
        audio.playBananaSlip();
        break;
      case 'jet':
        audio.playJetFlyby();
        break;
      case 'boost':
        audio.playBoost();
        break;
    }
  },
  onParticles(kind, s, x, y, vs = 0) {
    spawnParticlePreset(kind, s, x, y, vs);
    if (kind === 'crash') {
      world.triggerExplosionGlsl(s, x, y, 0xff6b24, 0.95);
      if (relicManager?.isActive()) {
        const absHit = roadToWorldAbs(s, x, y, { wx: 0, wy: 0, ws: 0 });
        const vfxHit = world.worldAbsToVfxLocal(absHit.wx, absHit.wy, absHit.ws);
        relicManager.applyWeaponOrItemHit(vfxHit, 6.2, 56, '#ff7b29');
      }
    }
  },
  onPopup(kind, s, x, y) {
    world.spawnHitPopup(kind, s, x, y);
  },
  onShake(intensity, duration = 0.24) {
    world.triggerShake(intensity, duration);
  },
};

const playerCallbacks: PlayerCallbacks = {
  onAttackSwing(_side: 1 | 2, weapon: WeaponType) {
    playMeleeWindup(weapon);
  },
  onMeleeContact(side, weapon) {
    if (relicManager.isActive()) {
      const pose = onFoot.state.active
        ? { wx: onFoot.state.wx, wy: onFoot.state.wy, ws: onFoot.state.ws, yaw: onFoot.state.yaw }
        : player.getWorldPose();
      const fwdX = -Math.sin(pose.yaw);
      const fwdS = Math.cos(pose.yaw);
      const rightX = Math.cos(pose.yaw);
      const rightS = Math.sin(pose.yaw);
      const sideSign = side === 1 ? -1 : 1;
      const hitVfx = world.worldAbsToVfxLocal(
        pose.wx + fwdX * 1.6 + rightX * sideSign * 1.5,
        pose.wy + 0.8,
        pose.ws + fwdS * 1.6 + rightS * sideSign * 1.5
      );
      const hits = hitRelicWithMelee(weapon, hitVfx, getRelicMeleeRadius(weapon, 1.5));
      if (hits > 0) player.state.nitro = Math.min(100, player.state.nitro + 8 * hits);
    }
  },
  onHighwayMeleeContact(side, weapon, reach) {
    if (relicManager?.isActive() || isUiBlockingGameplay()) return false;
    const rider = player.state;
    const car = items.counterPolice(rider, reach, side) ?? streetPursuit.counterPatrol(rider, reach, side);
    if (!car) return false;

    streetPursuit.registerCounter(rider);
    rider.nitro = Math.min(100, rider.nitro + 18);
    spawnParticlePreset('spark', car.s, car.x, 1.0, rider.speed * 0.4);
    spawnParticlePreset('smoke', car.s, car.x, 0.8, rider.speed * 0.3);
    const pose = roadToWorldAbs(car.s, car.x, 1.0, _vfxAbsTmp);
    playLandedImpact(weapon, combatImpactTier(WEAPONS[weapon].damage), world.worldAbsToVfxLocal(pose.wx, pose.wy, pose.ws, combatImpactPos));
    audio.playSiren();
    hud.showToast(t('pursuitCounterHit'), 'gold', 'item_police');
    return true;
  },
  onHitLanded(
    target: RiderRenderState,
    dmg: number,
    side: 1 | 2,
    weapon: WeaponType,
    knockX: number,
    ko: boolean
  ) {
    if (target.invulnTimer > 0 || target.turboShieldTimer > 0) return;
    const impactPose = getRiderWorldPos(target);
    if (weapon === 7) {
      const wandRes = target.isBot
        ? ai.applyWandHit(target.id, knockX)
        : mqtt.applyLocalWandHitToPeer(target.id);

      if (!target.isBot) {
        mqtt.publishHit({
          to: target.id,
          dmg: 0,
          side,
          weapon: 7,
          knockX,
          ko: false,
          s: target.s,
          x: target.x,
          ...(wandRes.applied
            ? {
                wandStacks: wandRes.stacks,
                wandCollapse: wandRes.triggeredCollapse,
              }
            : {}),
        });
      }

      if (!wandRes.applied) return;
      playRiderImpact(7, wandRes.triggeredCollapse ? 'heavy' : 'light', target, impactPose);
      if (wandRes.triggeredCollapse) {
        audio.playWandCollapseVoice();
        world.triggerShake(0.34, 0.24);
      } else if (wandRes.applied) {
        audio.playWandSlowVoice(wandRes.stacks);
        world.triggerShake(0.18, 0.14);
      }

      const tp = getRiderWorldPos(target);
      const ps = tp.ws;
      const px = tp.wx - roadX(ps);
      const py = Math.max(0.9, tp.wy - openWorldGroundY(tp.wx, ps) + 0.9);
      world.spawnParticles(
        ps,
        px,
        py,
        wandRes.triggeredCollapse ? 18 : 10,
        wandRes.triggeredCollapse ? 0xff9ad5 : 0xffc6ec,
        wandRes.triggeredCollapse ? 6.4 : 4.6,
        0.16,
        0.45,
        10,
        target.onFoot ? 0 : target.speed * 0.25
      );
      return;
    }

    let confirmedKo = ko;
    if (target.isBot) {
      if (target.onFoot) {
        const pose = getLocalPoseForVfx();
        const dx = impactPose.wx - pose.wx;
        const ds = signedTrackDelta(impactPose.ws, pose.ws);
        const scale = Math.abs(knockX) / (Math.hypot(dx, ds) || 1);
        confirmedKo = ai.applyHit(target.id, dmg, dx * scale, ds * scale);
      } else {
        confirmedKo = ai.applyHit(target.id, dmg, knockX);
      }
    } else {
      mqtt.publishHit({
        to: target.id,
        dmg,
        side,
        weapon,
        knockX,
        ko,
        s: target.s,
        x: target.x,
      });
    }

    playRiderImpact(weapon, combatImpactTier(dmg, confirmedKo), target, impactPose);
    audio.playHurtVoice(confirmedKo, true, target.avatarIdx);
    if (damageNumbers) {
      const wp = impactPose;
      damageNumbers.spawnDamage(
        world.worldAbsToVfxLocal(wp.wx, wp.wy, wp.ws),
        dmg,
        {
          targetId: target.id,
          color: '#fde047',
          isCrit: weapon === 1,
          isKill: confirmedKo,
        }
      );
    }

    const popupKind = confirmedKo
      ? 'KO'
      : weapon === 1
        ? 'BONK'
        : weapon === 2
          ? 'SMACK'
          : 'POW';
    world.spawnHitPopup(popupKind, target.s, target.x, target.y + 1.65);

    if (confirmedKo) {
      world.spawnParticles(
        target.s,
        target.x,
        0.9,
        20,
        0xff2a54,
        9.5,
        0.2,
        0.55,
        14,
        target.speed * 0.4
      );
      hud.showToast(t('koTarget', { name: target.name }), 'gold', 'skull');
      awardRaceCoins('ko', 60);
    }
  },
  onWheelieSlam(charge: number, hitsCount: number) {
    audio.playWheelieSlam();
    world.triggerShake(0.28 + charge * 0.32, 0.22);
    if (hitsCount > 0) {
      world.spawnHitPopup('SLAM', player.state.s + 1.0, player.state.x, 1.65);
    }
  },
  onWheelieSlamHit(target: RiderRenderState, dmg: number, knockX: number, ko: boolean) {
    const impactPose = getRiderWorldPos(target);
    let confirmedKo = ko;
    if (target.isBot) {
      const botKo = ai.applyHit(target.id, dmg, knockX);
      confirmedKo = ko || botKo;
    } else {
      mqtt.publishHit({
        to: target.id,
        dmg,
        side: knockX < 0 ? 1 : 2,
        weapon: 1,
        knockX,
        ko,
        s: target.s,
        x: target.x,
      });
    }
    playRiderImpact(1, confirmedKo ? 'finisher' : 'heavy', target, impactPose);
    audio.playHurtVoice(confirmedKo, true, target.avatarIdx);
    world.spawnHitPopup(confirmedKo ? 'KO' : 'SLAM', target.s, target.x, target.y + 1.75);
    hud.pushBroadcast(
      t('wheelieSlamFeed', { name: player.state.name, target: target.name }),
      confirmedKo ? 'red' : 'gold',
      'bike'
    );
    if (confirmedKo) {
      hud.showToast(t('koTarget', { name: target.name }), 'gold', 'skull');
      awardRaceCoins('ko', 60);
    }
  },
  onWheelieFlip() {
    world.spawnHitPopup('FLIP', player.state.s, player.state.x, 1.85);
    hud.showToast(t('wipeout'), 'red', 'blast');
    hud.pushBroadcast(t('wheelieFlipFeed', { name: player.state.name }), 'red', 'blast');
  },
  onBoostPad() {
    audio.playBoost();
    world.triggerShake(0.22, 0.22);
    world.spawnHitPopup('BOOST', player.state.s + 1.2, player.state.x, 1.55);
    hud.showToast(t('boostPad'), 'cyan', 'bolt');
    awardRaceCoins('race', 10);
  },
  onNearMiss() {
    audio.playHorn();
    world.spawnParticles(
      player.state.s,
      player.state.x,
      0.7,
      8,
      0x00f5d4,
      5.5,
      0.14,
      0.34,
      6,
      player.state.speed * 0.4
    );
    hud.showToast(t('nearMiss'), 'cyan', 'bolt');
    awardRaceCoins('nearmiss', 15);
  },
  onCarHorn(car: TrafficCar, distM: number) {
    handleTrafficCarHorn(car, distM, true);
  },
  onCrash() {
    audio.playCrash();
    world.triggerShake(0.66, 0.4);
    hud.showToast(t('wipeout'), 'red', 'warning');
  },
  onLeaveTrack() {
    const isZh = getLang() === 'zh';
    const msg = touchModeActive
      ? isZh
        ? '离开赛道 · 开放世界!'
        : 'OPEN WORLD!'
      : isZh
        ? '离开赛道 · 开放世界! 按 F 下车建造'
        : 'OPEN WORLD! PRESS F TO DISMOUNT & BUILD';
    hud.showToast(msg, 'cyan', 'cube');
  },
  onReturnTrack() {
    hud.showToast(t('backToTrackToast'), 'gold', 'road');
  },
  onBlockEffect(kind, _blockType) {
    const nowMs = performance.now();
    if (kind === 'crash') {
      audio.playCrash();
      world.triggerShake(0.58, 0.34);
      spawnParticlePreset('crash', player.state.s, player.state.x, 0.7, player.state.speed * 0.3);
      world.spawnHitPopup('BONK', player.state.s, player.state.x, 1.7);
      hud.showToast(t('blockEffectCrash'), 'red', 'warning');
      lastBlockSlowToastMs = nowMs;
    } else if (kind === 'block') {
      audio.playHit(0, false);
      world.triggerShake(0.32, 0.2);
      spawnParticlePreset('spark', player.state.s, player.state.x, 0.65, player.state.speed * 0.35);
      if (nowMs - lastBlockSlowToastMs > 1800) {
        hud.showToast(t('blockEffectBlock'), 'gold', 'cube');
        lastBlockSlowToastMs = nowMs;
      }
    } else if (kind === 'slow') {
      if (nowMs - lastBlockSlowToastMs > 2400) {
        spawnParticlePreset('dust', player.state.s, player.state.x, 0.35, player.state.speed * 0.25);
        hud.showToast(t('blockEffectSlow'), 'gold', 'cube');
        lastBlockSlowToastMs = nowMs;
      }
    } else if (kind === 'boost') {
      if (nowMs - lastBlockSlowToastMs > 2400) {
        audio.playBoost();
        spawnParticlePreset('nitro', player.state.s, player.state.x, 0.45, player.state.speed * 0.4);
        hud.showToast(t('blockEffectBoost'), 'cyan', 'bolt');
        lastBlockSlowToastMs = nowMs;
      }
    }
  },
  onVoxelImpact(ev) {
    handleVehicleVoxelImpact(ev);
  },
  onParticles(kind, s, x, y, vs = 0) {
    spawnParticlePreset(kind, s, x, y, vs);
    if (kind === 'crash') {
      world.triggerExplosionGlsl(s, x, y, 0xff6b24, 0.95);
      if (relicManager?.isActive()) {
        const absHit = roadToWorldAbs(s, x, y, { wx: 0, wy: 0, ws: 0 });
        const vfxHit = world.worldAbsToVfxLocal(absHit.wx, absHit.wy, absHit.ws);
        relicManager.applyWeaponOrItemHit(vfxHit, 6.2, 56, '#ff7b29');
      }
    }
  },
};

ai.setOnDeliveryEnrage((riderName, role) => {
  audio.playRageRoar();
  world.triggerShake(0.36, 0.26);
  const line =
    role === 'meituan'
      ? t('meituanRageFeed', { name: riderName })
      : t('elemeRageFeed', { name: riderName });
  hud.pushBroadcast(line, 'red', 'flame');
  hud.showToast(t('rageHunt', { name: riderName }), 'red', 'flame');
});

const BOT_BLOCK_EFFECT_RANGE_M = 35;
const BOT_BLOCK_SFX_COOLDOWN_MS = 120;
const BOT_QUIP_COOLDOWN_MS = 14_000;
let lastBotBlockSfxMs = 0;
let lastBotQuipMs = 0;

function getDistToLocalPlayer(wx: number, ws: number): number {
  const pose = onFoot.state.active
    ? { wx: onFoot.state.wx, ws: onFoot.state.ws }
    : player.getWorldPose();
  const dx = wx - pose.wx;
  const ds = signedTrackDelta(ws, pose.ws);
  return Math.hypot(dx, ds);
}

const aiOpenWorldCtx: AiOpenWorldContext = {
  voxels,
  onBotPlaceBlock(_botId, _botName, gx, gy, gz, block) {
    const blockWx = gx + 0.5;
    const blockS = wrapTrackS(gz + 0.5);
    if (getDistToLocalPlayer(blockWx, blockS) > BOT_BLOCK_EFFECT_RANGE_M) return;

    const spec = BLOCK_SPEC_BY_ID[block];
    const blockLat = blockWx - roadX(blockS);
    const blockRelY = Math.max(0.2, gy + 0.5 - openWorldGroundY(blockWx, blockS));
    world.spawnParticles(
      blockS,
      blockLat,
      blockRelY,
      4,
      spec?.particleHex ?? 0xc4b59d,
      2.5,
      0.11,
      0.25,
      10,
      0
    );
    const nowMs = performance.now();
    if (nowMs - lastBotBlockSfxMs >= BOT_BLOCK_SFX_COOLDOWN_MS) {
      lastBotBlockSfxMs = nowMs;
      audio.playBlockPlace();
    }
  },
  onBotBreakBlock(_botId, _botName, gx, gy, gz) {
    const blockWx = gx + 0.5;
    const blockS = wrapTrackS(gz + 0.5);
    if (getDistToLocalPlayer(blockWx, blockS) > BOT_BLOCK_EFFECT_RANGE_M) return;

    const blockLat = blockWx - roadX(blockS);
    const blockRelY = Math.max(0.2, gy + 0.5 - openWorldGroundY(blockWx, blockS));
    world.spawnParticles(blockS, blockLat, blockRelY, 7, 0xc4b59d, 3.8, 0.14, 0.34, 14, 0);
    const nowMs = performance.now();
    if (nowMs - lastBotBlockSfxMs >= BOT_BLOCK_SFX_COOLDOWN_MS) {
      lastBotBlockSfxMs = nowMs;
      audio.playBlockBreak();
    }
  },
  onBotActionQuip(_botId, _botName, personality, textZh, textEn) {
    const nowMs = performance.now();
    if (nowMs - lastBotQuipMs < BOT_QUIP_COOLDOWN_MS) return;
    lastBotQuipMs = nowMs;
    const accent: BroadcastAccent =
      personality === 'kind'
        ? 'green'
        : personality === 'violent'
          ? 'red'
          : personality === 'timid'
            ? 'cyan'
            : 'gold';
    const icon: PixelIconId = personality === 'violent' ? 'warning' : 'cube';
    hud.pushBroadcast(getLang() === 'zh' ? textZh : textEn, accent, icon);
  },
};

const animalCallbacks: AnimalCallbacks = {
  onWarn(text: string, species: AnimalSpecies) {
    audio.playAnimalSound(species);
    const icon = ANIMAL_ICON_MAP[species];
    hud.pushBroadcast(text, 'gold', icon);
    hud.showToast(text, 'gold', icon);
  },
  onPlayerHit(species: AnimalSpecies, x: number) {
    if (!player.canTakeCombatHit()) return;
    audio.playAnimalSound(species);
    const knockDir = player.state.x >= x ? 1 : -1;
    const causedKo = player.applyExternalHit(24, knockDir * 11, false, canUseSoloCombatFeel());
    showLocalDamageDirection(knockDir, 0, causedKo);
    audio.playHurtVoice(causedKo, false, getLocalVoiceAvatarIdx());
    if (causedKo) {
      audio.playCrash();
    }
    world.triggerShake(causedKo ? 0.62 : 0.42, 0.28);
    spawnParticlePreset('crash', player.state.s, player.state.x, 0.7, player.state.speed * 0.35);
    world.spawnHitPopup(causedKo ? 'KO' : 'BONK', player.state.s, player.state.x, 1.7);
    hud.showToast(t('animalHit'), 'red', ANIMAL_ICON_MAP[species]);
  },
  onAnimalDodged(species: AnimalSpecies) {
    player.state.nitro = Math.min(100, player.state.nitro + 12);
    audio.playAnimalSound(species);
    hud.showToast(t('animalDodge'), 'cyan', ANIMAL_ICON_MAP[species]);
  },
};

function handleBotHitPlayer(dmg: number, knockX: number, bot: RiderRenderState): void {
  if (!player.canTakeCombatHit()) return;
  const source = getRiderWorldPos(bot);
  const causedKo = player.applyExternalHit(dmg, knockX, false, canUseSoloCombatFeel());
  showLocalDamageFrom(source.wx, source.ws, causedKo || dmg >= 25);
  if (onFoot.state.active) {
    const dx = onFoot.state.wx - source.wx;
    const ds = signedTrackDelta(onFoot.state.ws, source.ws);
    const scale = 4 / (Math.hypot(dx, ds) || 1);
    onFoot.applyKnockback(dx * scale, ds * scale, causedKo ? 5.2 : 2.9);
    world.triggerLocalHitReaction(causedKo || dmg >= 25);
  }
  audio.playCombatImpact(0, combatImpactTier(dmg, causedKo));
  audio.playHurtVoice(causedKo, false, getLocalVoiceAvatarIdx());
  if (causedKo) {
    audio.playCrash();
  }
  world.triggerShake(causedKo ? 0.65 : 0.32, causedKo ? 0.38 : 0.2);
  world.spawnParticles(
    player.state.s,
    player.state.x,
    0.9,
    causedKo ? 18 : 10,
    causedKo ? 0xff2a54 : 0xffd166,
    8.5,
    0.18,
    0.45,
    14,
    player.state.speed * 0.35
  );
  world.spawnHitPopup(causedKo ? 'KO' : 'SMACK', player.state.s, player.state.x, 1.7);
  hud.showToast(
    causedKo ? t('koBy', { name: bot.name }) : t('hitBy', { name: bot.name }),
    'red',
    causedKo ? 'skull' : 'warning'
  );
}

// =========================================================================
// GLSL VFX Abilities, Open-World Relic: Last Stand, & Combat Feedback HUD
// =========================================================================

const SKILL_BY_KEYCODE = new Map<string, AbilityId>(
  ABILITY_SPECS.map((spec) => [spec.keyCode, spec.id])
);
const _vfxOriginTmp = new THREE.Vector3();
const _vfxTargetTmp = new THREE.Vector3();
const _vfxFwdTmp = new THREE.Vector3();
const _vfxEntityTmp = new THREE.Vector3();
const _vfxCamTmp = new THREE.Vector3();
const _vfxAbsTmp = { wx: 0, wy: 0, ws: 0 };

let skillModeEnabled = false;
let mouseNdcX = Number.NaN;
let mouseNdcY = Number.NaN;
let aimRevealTimer = 0;
let radialSkillAimState: { abilityId: AbilityId; aim: RadialWheelAim } | null = null;
let radialAimRevealTimer = 0;
const _aimCamFwdTmp = new THREE.Vector3();
let lastRelicHudSyncSec = 0;
let lastVfxStatsSyncSec = 0;

function getLocalPoseForVfx(): {
  wx: number;
  wy: number;
  ws: number;
  yaw: number;
  fwdX: number;
  fwdZ: number;
} {
  const pose = onFoot.state.active
    ? { wx: onFoot.state.wx, wy: onFoot.state.wy, ws: onFoot.state.ws, yaw: onFoot.state.yaw }
    : player.getWorldPose();
  // In RoadMath/PlayerPhysics: yaw=0 points along +ws (which is -Z in floating-origin/VFX space),
  // and +yaw turns left (-wx).
  const fwdX = -Math.sin(pose.yaw);
  const fwdZ = -Math.cos(pose.yaw);
  return { wx: pose.wx, wy: pose.wy, ws: pose.ws, yaw: pose.yaw, fwdX, fwdZ };
}

function canUseSoloCombatFeel(): boolean {
  return mqtt.getOnlineCount() <= 1 && (!relicManager?.isActive() || relicManager.canUseSoloAssist());
}

const combatImpactPos = new THREE.Vector3();
const combatImpactDir = new THREE.Vector3();

function playLandedImpact(
  weapon: WeaponType,
  tier: CombatImpactTier,
  pos: THREE.Vector3,
  victimId?: string,
  hitCount = 1
): void {
  const pose = getLocalPoseForVfx();
  const hit = world.vfxLocalToWorldAbs(pos);
  combatImpactDir.set(hit.wx - pose.wx, 0, -signedTrackDelta(hit.ws, pose.ws));
  if (combatImpactDir.lengthSq() < 0.001) combatImpactDir.set(pose.fwdX, 0, pose.fwdZ);
  const chain = combatFeel.addHits(hitCount);
  if (canUseSoloCombatFeel()) combatFeel.impact(tier);
  world.playCombatImpact(tier, pos, combatImpactDir, victimId, chain >= 8 ? 2 : chain >= 4 ? 1 : 0);
  audio.playCombatImpact(weapon, tier);
  audio.playComboStep(chain, 'hit');
}

function playRiderImpact(weapon: WeaponType, tier: CombatImpactTier, target: RiderRenderState, wp = getRiderWorldPos(target)): void {
  playLandedImpact(weapon, tier, world.worldAbsToVfxLocal(wp.wx, wp.wy + 0.85, wp.ws, combatImpactPos), target.id);
}

function hitRelicWithMelee(weapon: WeaponType, point: THREE.Vector3, radius: number): number {
  if (!relicManager.isActive()) return 0;
  const damage = WEAPONS[weapon].damage;
  const hit = relicManager.applyWeaponOrItemHit(point, radius, damage * 1.15, '#fde047');
  if (hit.hitCount > 0) {
    playLandedImpact(weapon, combatImpactTier(damage, hit.killCount > 0), point, undefined, hit.hitCount);
  }
  return hit.hitCount;
}

function playPickupChain(): void {
  audio.playComboStep(combatFeel.addPickup(), 'pickup');
}

let localDamageCueCount = 0;
function showLocalDamageDirection(awayX: number, awayS: number, strong = false): void {
  // Camera-space bearing, corrected for the rectangular screen's conic gradient.
  const camera = world.getVfxCamera();
  const m = camera.matrixWorld.elements;
  const right = -awayX * m[0] + awayS * m[2];
  const forward = awayX * m[8] - awayS * m[10];
  vfxHud.showDamageDirection(Math.atan2(right * camera.aspect, forward), strong);
  world.flashCombatRider(player.state.id);
  audio.cueDamageFocus();
  localDamageCueCount++;
}

function showLocalDamageFrom(wx: number, ws: number, strong: boolean): void {
  const p = getLocalPoseForVfx();
  showLocalDamageDirection(p.wx - wx, signedTrackDelta(p.ws, ws), strong);
}

function testPointInHitZone(pos: THREE.Vector3, zone: AbilityHitZone): boolean {
  const r = Math.max(0.4, zone.radius);
  if (zone.shape === 'line' && zone.end) {
    const ax = zone.center.x;
    const az = zone.center.z;
    const bx = zone.end.x;
    const bz = zone.end.z;
    const abx = bx - ax;
    const abz = bz - az;
    const lenSq = abx * abx + abz * abz;
    const tFrac =
      lenSq > 1e-6
        ? Math.max(0, Math.min(1, ((pos.x - ax) * abx + (pos.z - az) * abz) / lenSq))
        : 0;
    const cx = ax + abx * tFrac;
    const cz = az + abz * tFrac;
    const dx = pos.x - cx;
    const dz = pos.z - cz;
    return dx * dx + dz * dz <= r * r;
  }
  const dx = pos.x - zone.center.x;
  const dz = pos.z - zone.center.z;
  const d2 = dx * dx + dz * dz;
  if (zone.shape === 'ring') {
    const inner = Math.max(0, zone.innerRadius ?? 0);
    return d2 >= inner * inner && d2 <= r * r;
  }
  return d2 <= r * r;
}

let trafficHornCount = 0;
let lastTrafficHornSfxMs = 0;
let lastSkillTrafficSfxMs = 0;
let lastSkillPullSparkMs = 0;
const _trafficSkillAbsTmp = { wx: 0, wy: 0, ws: 0 };
const _trafficSkillVfxTmp = new THREE.Vector3();

function handleTrafficCarHorn(car: TrafficCar, distM: number, isLocalHazard: boolean): void {
  const carWx = roadX(car.s) + car.x + car.bumpOffset;
  const localDist = getDistToLocalPlayer(carWx, car.s);
  if (localDist > 34 && (!isLocalHazard || distM > 34)) return;
  trafficHornCount++;
  const nowMs = performance.now();
  if (nowMs - lastTrafficHornSfxMs >= 420) {
    lastTrafficHornSfxMs = nowMs;
    audio.playHorn();
  }
}

function handleLocalFootHitByCar(
  _car: TrafficCar,
  impactSpeed: number,
  dirX: number,
  dirS: number
): void {
  const nowMs = performance.now();
  audio.playCrash();
  audio.playHorn();
  trafficHornCount++;
  lastTrafficHornSfxMs = nowMs;

  const safeSpeed = Math.max(4.5, Number.isFinite(impactSpeed) ? impactSpeed : 12);
  world.triggerShake(Math.min(0.62, 0.29 + safeSpeed * 0.012), 0.28);
  showLocalDamageDirection(dirX, dirS, safeSpeed >= 14);

  const footS = onFoot.state.ws;
  const footLat = onFoot.state.wx - roadX(footS);
  spawnParticlePreset('crash', footS, footLat, 0.9, safeSpeed * 0.25);

  const playerVfx = world.worldAbsToVfxLocal(
    onFoot.state.wx,
    onFoot.state.wy + 0.9,
    footS,
    _vfxOriginTmp
  );
  world.getVfxContext().particles.emitBurst('spark', playerVfx, 20, {
    color: 0xffd166,
    colorAlt: 0xff4d4d,
    speedMin: 5,
    speedMax: 14,
    upBias: 0.55,
    spread: 0.65,
    lifeMin: 0.22,
    lifeMax: 0.55,
    sizeMin: 0.16,
    sizeMax: 0.36,
    gravity: -14,
  });

  const dmg = Math.round(Math.max(10, Math.min(32, safeSpeed * 0.9)));
  const nextHp = player.state.hp - dmg;
  const causedKo = nextHp <= 0;
  player.state.hp = causedKo ? Math.round(player.getMaxHp() * 0.5) : nextHp;
  world.triggerLocalHitReaction(true);
  audio.playHurtVoice(causedKo, false, getLocalVoiceAvatarIdx());
  damageNumbers.spawnPlayerHit(playerVfx, dmg);
  hud.showToast('被马路车辆撞飞了!', 'red', 'warning');
}

damageNumbers = new DamageNumbers(world.getVfxCamera());
damageNumbers.setWorldRoot(world.vfxWorldRoot);
abilitySystem = new AbilitySystem(world.getVfxContext());
abilitySystem.onTrafficEffect = (query: AbilityTrafficQuery): number => {
  const absCenter = world.vfxLocalToWorldAbs(query.center);
  const effect: TrafficSkillEffect = {
    kind: query.kind,
    force: query.force,
    lift: query.lift,
    duration: query.duration,
    dt: query.dt,
  };

  let affected = 0;
  if (query.shape === 'beam' && query.end) {
    const absEnd = world.vfxLocalToWorldAbs(query.end);
    const dirX = absEnd.wx - absCenter.wx;
    const dirS = signedTrackDelta(absEnd.ws, absCenter.ws);
    const length = Math.hypot(dirX, dirS);
    if (length > 0.2) {
      affected = traffic.applySkillToCarsAlongBeam(
        absCenter.wx,
        absCenter.ws,
        dirX,
        dirS,
        length,
        query.radius,
        effect
      );
    }
  } else {
    affected = traffic.applySkillToCarsInRadius(
      absCenter.wx,
      absCenter.ws,
      query.radius,
      effect
    );
  }

  if (affected <= 0) return 0;

  const nowMs = performance.now();
  const isPullTick = query.kind === 'pull';
  if (isPullTick && nowMs - lastSkillPullSparkMs < 140) {
    return affected;
  }
  if (isPullTick) {
    lastSkillPullSparkMs = nowMs;
  }

  const particles = world.getVfxContext().particles;
  const primaryColor =
    query.kind === 'freeze'
      ? query.abilityId === 'voltaic_snare'
        ? 0xc084fc
        : 0x67e8f9
      : query.kind === 'lift'
        ? 0x4ade80
        : query.kind === 'pull'
          ? 0x818cf8
          : 0xff8c24;
  const altColor =
    query.kind === 'freeze'
      ? 0xe0f2fe
      : query.kind === 'lift'
        ? 0xfde047
        : query.accentHex;

  // Emit localized sparks on affected traffic cars near the skill zone
  const cars = traffic.getCars();
  const maxSparkCars = isPullTick ? 3 : 6;
  let sparked = 0;
  for (let i = 0; i < cars.length && sparked < maxSparkCars; i++) {
    const car = cars[i];
    const isAffectedCar =
      query.kind === 'freeze'
        ? (car.frozenTimer ?? 0) > 0.1
        : query.kind === 'launch' || query.kind === 'lift'
          ? (car.wreckedTimer ?? 0) > 0.1 || (car.y ?? 0) > 0.08
          : true;
    if (!isAffectedCar) continue;
    roadToWorldAbs(car.s, car.x + car.bumpOffset, (car.y ?? 0) + 1.0, _trafficSkillAbsTmp);
    const dx = _trafficSkillAbsTmp.wx - absCenter.wx;
    const ds = signedTrackDelta(_trafficSkillAbsTmp.ws, absCenter.ws);
    const maxCheckR = query.shape === 'beam' ? 42 : query.radius + 8;
    if (dx * dx + ds * ds > maxCheckR * maxCheckR) continue;

    world.worldAbsToVfxLocal(
      _trafficSkillAbsTmp.wx,
      _trafficSkillAbsTmp.wy,
      _trafficSkillAbsTmp.ws,
      _trafficSkillVfxTmp
    );
    particles.emitBurst('spark', _trafficSkillVfxTmp, isPullTick ? 7 : 16, {
      color: primaryColor,
      colorAlt: altColor,
      speedMin: isPullTick ? 2.5 : 5.5,
      speedMax: isPullTick ? 7.5 : 15.5,
      upBias: query.kind === 'lift' ? 0.85 : 0.55,
      spread: 0.65,
      lifeMin: 0.22,
      lifeMax: isPullTick ? 0.42 : 0.6,
      sizeMin: 0.16,
      sizeMax: 0.36,
      gravity: query.kind === 'lift' ? -6 : -14,
    });
    sparked++;
  }

  if (query.kind === 'launch' && nowMs - lastSkillTrafficSfxMs >= 220) {
    lastSkillTrafficSfxMs = nowMs;
    audio.playExplosion();
    world.triggerShake(Math.min(0.65, 0.26 + affected * 0.08), 0.24);
  }
  return affected;
};

function awardRelicCoins(amount: number): void {
  if (amount <= 0) return;
  awardRaceCoins('race', amount);
}

function syncUpgradeModifiersToControllers(mods: AbilityUpgradeModifiers): void {
  abilitySystem.setUpgradeModifiers(mods);
  player.setSpeedMultiplier(mods.speedMul);
  onFoot.setSpeedMultiplier(mods.speedMul);
  const gMods = computeGarageModifiers(garageState);
  player.setMaxHp(100 + gMods.maxHpBonus + mods.maxHpBonus);
}

relicManager = new RelicLastStandManager(
  world.vfxWorldRoot as unknown as THREE.Scene,
  {
    onAwardCoins(amount: number) {
      awardRelicCoins(amount);
    },
    onPlayerDamaged(amount: number, enemyPos: THREE.Vector3) {
      if (!player.canTakeCombatHit()) return;
      const pose = getLocalPoseForVfx();
      const playerVfx = world.worldAbsToVfxLocal(pose.wx, pose.wy, pose.ws, _vfxOriginTmp);
      const dx = playerVfx.x - enemyPos.x;
      const ds = enemyPos.z - playerVfx.z;
      const impulse = 4.5 / (Math.hypot(dx, ds) || 1);
      const before = player.state.hp;
      const causedKo = player.applyExternalHit(amount, (dx < 0 ? -1 : 1) * 6.5, false, canUseSoloCombatFeel());
      showLocalDamageDirection(dx, ds, causedKo || amount >= 22);
      if (onFoot.state.active) {
        onFoot.applyKnockback(dx * impulse, ds * impulse, causedKo ? 5.6 : 3.2);
        world.triggerLocalHitReaction(causedKo || amount >= 22);
      }
      audio.playCombatImpact(0, combatImpactTier(amount, causedKo));
      audio.playHurtVoice(causedKo, false, getLocalVoiceAvatarIdx());
      world.triggerShake(causedKo ? 0.55 : 0.26, causedKo ? 0.3 : 0.18);
      damageNumbers.spawnPlayerHit(playerVfx, before - player.state.hp);
    },
    onPlayerHealed(amount: number, fullHeal?: boolean) {
      const mods = relicManager.getModifiers();
      const gMods = computeGarageModifiers(garageState);
      player.setMaxHp(100 + gMods.maxHpBonus + mods.maxHpBonus);
      const maxHp = player.getMaxHp();
      const before = player.state.hp;
      player.state.hp = fullHeal ? maxHp : Math.min(maxHp, player.state.hp + amount);
      const gained = Math.max(0, Math.round(player.state.hp - before));
      if (gained > 0) {
        const pose = getLocalPoseForVfx();
        const playerVfx = world.worldAbsToVfxLocal(pose.wx, pose.wy, pose.ws, _vfxOriginTmp);
        damageNumbers.spawnHeal(playerVfx, gained, fullHeal ? '圣物赐福' : '治疗');
      }
    },
    onModifiersChanged(mods) {
      syncUpgradeModifiersToControllers(mods);
    },
    onAnnouncement(payload) {
      if (!/^(wave-clear|coop-clear|upgrade)-/.test(payload.key)) vfxHud.announce(payload);
    },
    onWaveClear(wave, coins) {
      audio.playSkillSfx('relic_wave_clear');
      vfxHud.showCombatNotice(getLang() === 'zh' ? `第 ${wave} 波肃清 · +${coins} 金币` : `Wave ${wave} cleared · +${coins} coins`, 'trophy');
      world.getVfxContext().particles.emitBurst('spark', relicManager.getRelicPosition(), 22, {
        color: 0xffdc8a, colorAlt: 0xa7f3d0, speedMin: 3, speedMax: 9,
        upBias: 0.7, spread: 0.7, lifeMin: 0.32, lifeMax: 0.62, sizeMin: 0.13, sizeMax: 0.24,
      });
    },
    onUpgradeSelected({ card }) {
      if (!audio.playSkillSfx('relic_upgrade')) audio.playPickup();
      const pose = getLocalPoseForVfx();
      const at = world.worldAbsToVfxLocal(pose.wx, pose.wy + 0.35, pose.ws, combatImpactPos);
      world.getVfxContext().particles.emitBurst('spark', at, 16, {
        color: 0x9ef0ef, colorAlt: 0xffefb1, speedMin: 2.5, speedMax: 7,
        upBias: 0.85, spread: 0.52, lifeMin: 0.3, lifeMax: 0.55, sizeMin: 0.11, sizeMax: 0.21,
      });
      vfxHud.showCombatNotice(getLang() === 'zh' ? `已强化：${card.titleZh}` : `Upgrade: ${card.titleEn}`, card.icon);
    },
    onEnemyDeathVfx(pos, archetype, isVolatile) {
      if (isVolatile || archetype === 'elite') {
        world.triggerExplosionGlslAtVfx(
          pos,
          isVolatile ? 0xff6b24 : 0xa855f7,
          archetype === 'elite' ? 1.25 : 0.85
        );
        audio.playExplosion();
      } else {
        const ctx = world.getVfxContext();
        ctx.particles.emitBurst('spark', pos, 14, {
          color: 0xffd166,
          colorAlt: 0xff5d22,
          speedMin: 4,
          speedMax: 12,
          upBias: 0.55,
          spread: 0.4,
          lifeMin: 0.22,
          lifeMax: 0.5,
          sizeMin: 0.16,
          sizeMax: 0.34,
          gravity: -12,
        });
      }
    },
    onRelicDamagedVfx(pos, _amount, critical) {
      world.triggerShake(critical ? 0.35 : 0.16, 0.18);
      const ctx = world.getVfxContext();
      ctx.particles.emitBurst('spark', pos, 12, {
        color: 0x4cecff,
        colorAlt: 0xff4d6d,
        speedMin: 4,
        speedMax: 11,
        upBias: 0.5,
        spread: 0.5,
        lifeMin: 0.2,
        lifeMax: 0.45,
        sizeMin: 0.14,
        sizeMax: 0.3,
      });
    },
    onStateChange(snapshot: RelicStateSnapshot) {
      vfxHud.syncRelicState(snapshot);
    },
    onCoopEmit(ev) {
      mqtt.publishRelicEvent(ev);
    },
  },
  damageNumbers
);

function getRadialAimBaseYaw(): number {
  const pose = getLocalPoseForVfx();
  // On-foot selfie camera (mode 2) looks back toward the player; fall back to player facing yaw.
  if (onFoot.state.active && onFoot.state.cameraMode === 2) {
    return pose.yaw;
  }
  world.getVfxCamera().getWorldDirection(_aimCamFwdTmp);
  const horizLen = Math.hypot(_aimCamFwdTmp.x, _aimCamFwdTmp.z);
  if (horizLen > 0.05) {
    // In VFX space: fwd = (-sin(yaw), 0, -cos(yaw)) => yaw = atan2(-fwdX, -fwdZ)
    return Math.atan2(-_aimCamFwdTmp.x, -_aimCamFwdTmp.z);
  }
  return pose.yaw;
}

function getRadialAimTargetVfx(
  id: AbilityId,
  aim: RadialWheelAim
): {
  origin: THREE.Vector3;
  target: THREE.Vector3;
  aimYaw: number;
} {
  const spec = ABILITY_BY_ID[id];
  const pose = getLocalPoseForVfx();
  const origin = world.worldAbsToVfxLocal(pose.wx, pose.wy, pose.ws, _vfxOriginTmp).clone();
  origin.y = world.getVfxGroundY(origin.x, origin.z) + 1.05;

  // RadialWheelAim.angleRad: 0 = UP/forward, +PI/2 = RIGHT, -PI/2 = LEFT, +-PI = DOWN.
  // Three.js / RoadMath yaw: +yaw turns LEFT (-X), -yaw turns RIGHT (+X) => aimYaw = baseYaw - angleRad.
  const baseYaw = getRadialAimBaseYaw();
  const aimYaw = baseYaw - aim.angleRad;
  const dirX = -Math.sin(aimYaw);
  const dirZ = -Math.cos(aimYaw);

  const power = Math.max(0.15, Math.min(1, aim.power));
  const minDist = Math.min(spec.range * 0.3, 6.5);
  const maxDist = spec.aimMode === 'line' ? spec.range * 0.96 : spec.range * 0.92;
  const dist =
    spec.aimMode === 'line'
      ? Math.max(minDist, spec.range * (0.55 + 0.41 * power))
      : minDist + (maxDist - minDist) * power;

  const target = new THREE.Vector3(
    origin.x + dirX * dist,
    origin.y,
    origin.z + dirZ * dist
  );
  target.y = world.getVfxGroundY(target.x, target.z);
  return { origin, target, aimYaw };
}

function getAimTargetVfx(id: AbilityId, forceAheadDist?: number): {
  origin: THREE.Vector3;
  target: THREE.Vector3;
} {
  const spec = ABILITY_BY_ID[id];
  const pose = getLocalPoseForVfx();
  const origin = world.worldAbsToVfxLocal(pose.wx, pose.wy, pose.ws, _vfxOriginTmp).clone();
  origin.y = world.getVfxGroundY(origin.x, origin.z) + 1.05;
  _vfxFwdTmp.set(pose.fwdX, 0, pose.fwdZ);

  let target: THREE.Vector3;
  if (typeof forceAheadDist === 'number') {
    const dist = Math.max(4, Math.min(spec.range, forceAheadDist));
    target = new THREE.Vector3(
      origin.x + _vfxFwdTmp.x * dist,
      origin.y,
      origin.z + _vfxFwdTmp.z * dist
    );
    target.y = world.getVfxGroundY(target.x, target.z);
  } else {
    const aimCenter = document.pointerLockElement === canvas || touchModeActive;
    target = world.raycastVfxGround(
      aimCenter ? 0 : mouseNdcX,
      aimCenter ? 0 : mouseNdcY,
      origin,
      _vfxFwdTmp,
      spec.range,
      _vfxTargetTmp.clone()
    );
  }
  return { origin, target };
}

let lastSkillWheelMs = 0;
function cycleSelectedAbility(delta: number): void {
  const curId = abilitySystem.getSelectedAbility();
  const curIdx = ABILITY_SPECS.findIndex((s) => s.id === curId);
  const nextIdx = ((curIdx >= 0 ? curIdx : 0) + delta + ABILITY_SPECS.length) % ABILITY_SPECS.length;
  const nextSpec = ABILITY_SPECS[nextIdx];
  const wasArmed = abilitySystem.getArmedAbility() !== null;
  abilitySystem.selectAbility(nextSpec.id);
  vfxHud.setSelectedAbility(nextSpec.id);
  if (wasArmed) {
    abilitySystem.armAbility(nextSpec.id);
    const stillArmed = abilitySystem.getArmedAbility() === nextSpec.id;
    vfxHud.setArmed(stillArmed);
    if (!stillArmed) {
      world.hideAimPreview();
    } else {
      aimRevealTimer = 0.25;
    }
  }
  audio.playUiClick();
}

function castLocalAbility(
  id: AbilityId,
  opts?: {
    forceAheadDist?: number;
    aim?: RadialWheelAim | null;
    resetCooldown?: boolean;
    ignoreNitroCost?: boolean;
  }
): boolean {
  audio.unlock();
  if (opts?.resetCooldown) {
    abilitySystem.resetCooldowns();
  }
  if (!abilitySystem.canCast(id)) {
    const rem = abilitySystem.getCooldownRemaining(id);
    hud.showToast(`${ABILITY_BY_ID[id].zhName} 冷却中 (${rem.toFixed(1)}s)`, 'gold');
    return false;
  }

  if (!opts?.ignoreNitroCost && combatFeel.overheated) {
    vfxHud.showCombatNotice(getLang() === 'zh' ? '技能过热，冷却后再放' : 'Skills overheated — wait for cooling', 'warning');
    return false;
  }

  // Highway still spends nitro; off-road and Relic casts only build heat.
  const needsHighwayNitro =
    !relicManager.isActive() &&
    !onFoot.state.active &&
    !opts?.ignoreNitroCost &&
    player.state.turboShieldTimer <= 0;
  if (needsHighwayNitro && player.state.nitro < HIGHWAY_SKILL_NITRO_COST) {
    if (abilitySystem.getArmedAbility()) {
      abilitySystem.disarm();
      world.hideAimPreview();
      vfxHud.setArmed(false);
    }
    hud.showToast('氮气不足，近战/擦车/翘头蓄力可充能！', 'gold', 'bolt');
    return false;
  }

  const { origin, target } = opts?.aim
    ? getRadialAimTargetVfx(id, opts.aim)
    : getAimTargetVfx(id, opts?.forceAheadDist);
  const castParams = abilitySystem.castLocal(
    id,
    origin,
    target,
    mqtt.clientId,
    player.state.name
  );
  if (!castParams) return false;
  guideSkillCastCount++;
  if (!opts?.ignoreNitroCost) combatFeel.addHeat(ABILITY_BY_ID[id].baseDamage);

  if (needsHighwayNitro) {
    player.state.nitro = Math.max(0, player.state.nitro - HIGHWAY_SKILL_NITRO_COST);
  }

  world.hideAimPreview();
  vfxHud.setSelectedAbility(id);
  vfxHud.setArmed(false);
  audio.playAttackVoice(true, getLocalVoiceAvatarIdx());
  // Each ability triggers its own bespoke procedural cast & impact SFX via world.setVfxSfxHandler!

  const absOrigin = world.vfxLocalToWorldAbs(castParams.origin);
  const absTarget = world.vfxLocalToWorldAbs(castParams.target);
  mqtt.publishSkillEvent({
    t: 'skill_cast',
    ability: castParams.id,
    ox: absOrigin.wx,
    oy: absOrigin.wy,
    oz: absOrigin.ws,
    tx: absTarget.wx,
    ty: absTarget.wy,
    tz: absTarget.ws,
    seed: castParams.seed,
  });
  return true;
}

function armAbilitySlot(id: AbilityId): void {
  audio.unlock();
  if (abilitySystem.getArmedAbility() === id) {
    abilitySystem.disarm();
    world.hideAimPreview();
    vfxHud.setArmed(false);
    return;
  }
  abilitySystem.armAbility(id);
  vfxHud.setSelectedAbility(id);
  if (abilitySystem.getArmedAbility() === id) {
    aimRevealTimer = 0;
    vfxHud.setArmed(true);
    if (!audio.playSkillSfx('skill_arm')) {
      audio.playPickup();
    }
  } else {
    const rem = abilitySystem.getCooldownRemaining(id);
    vfxHud.setArmed(false);
    hud.showToast(`${ABILITY_BY_ID[id].zhName} 冷却中 (${rem.toFixed(1)}s)`, 'gold');
  }
}

interface PendingCoopRelicInvite {
  runId: string;
  hostId: string;
  hostName: string;
  wx: number;
  wy: number;
  ws: number;
  wave: number;
  relicHp: number;
  relicMaxHp: number;
  coopCount: number;
  seenAtMs: number;
}

let pendingCoopInvite: PendingCoopRelicInvite | null = null;
let dismissedCoopRunId = '';

function joinPendingCoopRelic(): boolean {
  if (!pendingCoopInvite) return false;
  resetStreetPursuit();
  audio.unlock();
  const inv = pendingCoopInvite;

  // Warp player smoothly right beside the shared Relic crystal (10m away facing it!)
  const spawnWx = inv.wx - 10;
  const spawnWs = wrapTrackS(inv.ws);
  const spawnWy = openWorldGroundY(spawnWx, spawnWs);
  if (onFoot.state.active) {
    onFoot.state.wx = spawnWx;
    onFoot.state.wy = spawnWy;
    onFoot.state.ws = spawnWs;
    onFoot.state.vy = 0;
    onFoot.state.yaw = -Math.PI * 0.5;
  } else {
    player.remountAt(spawnWx, spawnWy, spawnWs, -Math.PI * 0.5);
  }

  // Anchor VFX floating-origin right on the shared Relic absolute world position!
  world.recenterVfxAnchor(inv.wx, inv.wy, spawnWs);
  damageNumbers.clear();
  relicManager.joinCoop(
    inv.runId,
    inv.hostId,
    inv.hostName,
    0,
    0,
    (vx, vz) => world.getVfxGroundY(vx, vz),
    inv.wave,
    inv.relicHp,
    inv.relicMaxHp
  );
  if (onFoot.state.active && !skillModeEnabled) {
    skillModeEnabled = true;
    vfxHud.setSkillModeEnabled(true);
    hud.setBuildHotbarSkillFocus(true);
  }
  vfxHud.hideCoopInvite();
  if (!audio.playSkillSfx('relic_start')) {
    audio.playSpawnChime();
  }
  hud.showToast(`已传送至 ${inv.hostName} 的联机遗迹 (W${inv.wave}) · 按 1-0 协同作战！`, 'cyan', 'handshake');
  syncHudState();
  return true;
}

const _relicSiteObsBuf: StaticObstacle[] = [];

function isRelicSpotClearOfObstacles(wx: number, ws: number, clearance = 4.2): boolean {
  collectNearbyStaticObstacles(wx, ws, clearance + 6.0, _relicSiteObsBuf);
  for (let i = 0; i < _relicSiteObsBuf.length; i++) {
    const o = _relicSiteObsBuf[i];
    const dx = Math.abs(wx - o.wx);
    const ds = Math.abs(signedTrackDelta(ws, o.ws));
    if (dx < o.halfX + clearance && ds < o.halfZ + clearance) {
      return false;
    }
  }
  return true;
}

/**
 * Finds the nearest flat off-road grass meadow clearing (outside highway lanes & shoulders,
 * ~16.5..24.5m from road centerline, free of trees/rocks/buildings) for Relic crystal + player staging.
 */
function findOffRoadMeadowRelicSite(
  curWx: number,
  curWs: number
): {
  relicWx: number;
  relicWy: number;
  relicWs: number;
  playerWx: number;
  playerWy: number;
  playerWs: number;
  playerYaw: number;
  side: -1 | 1;
} {
  const curLat = curWx - roadX(curWs);
  const preferredSide: -1 | 1 = curLat < 0 ? -1 : 1;
  const sideOrder: readonly (-1 | 1)[] = [preferredSide, (preferredSide * -1) as -1 | 1];
  const latOffsets = [17.5, 21.5, 15.8, 25.5] as const;
  const wsShifts = [0, 8, -8, 16] as const;
  const minSafeLat = Math.max(15.2, SHOULDER_HALF_WIDTH + 4.0);

  let chosenSide: -1 | 1 = preferredSide;
  let relicWx = roadX(curWs + 14) + preferredSide * 17.5;
  let relicWs = curWs + 14;
  let playerWx = roadX(curWs) + preferredSide * 17.5;
  let playerWs = curWs;
  let found = false;

  for (let si = 0; si < sideOrder.length && !found; si++) {
    const side = sideOrder[si];
    for (let wi = 0; wi < wsShifts.length && !found; wi++) {
      const baseWs = curWs + wsShifts[wi];
      for (let li = 0; li < latOffsets.length && !found; li++) {
        const lat = side * latOffsets[li];
        const candRelicWs = baseWs + 14.0;
        const candRelicWx = roadX(candRelicWs) + lat;
        if (Math.abs(candRelicWx - roadX(candRelicWs)) < minSafeLat) continue;
        if (!isRelicSpotClearOfObstacles(candRelicWx, candRelicWs, 4.2)) continue;

        const candPlayerWs = baseWs;
        const candPlayerWx = roadX(candPlayerWs) + lat;
        if (Math.abs(candPlayerWx - roadX(candPlayerWs)) < minSafeLat) continue;
        if (!isRelicSpotClearOfObstacles(candPlayerWx, candPlayerWs, 2.4)) continue;

        chosenSide = side;
        relicWx = candRelicWx;
        relicWs = candRelicWs;
        playerWx = candPlayerWx;
        playerWs = candPlayerWs;
        found = true;
      }
    }
  }

  const dx = relicWx - playerWx;
  const ds = signedTrackDelta(relicWs, playerWs);
  const playerYaw = Math.atan2(-dx, ds);

  return {
    relicWx,
    relicWy: openWorldGroundY(relicWx, relicWs),
    relicWs,
    playerWx,
    playerWy: openWorldGroundY(playerWx, playerWs),
    playerWs,
    playerYaw,
    side: chosenSide,
  };
}

function startRelicMode(): void {
  audio.unlock();
  // If a room teammate already has an active Co-op Relic run, pressing Relic/L joins them directly!
  if (pendingCoopInvite && performance.now() - pendingCoopInvite.seenAtMs < 10_000) {
    joinPendingCoopRelic();
    return;
  }

  resetStreetPursuit();
  resetCombatFlow();
  const pose = getLocalPoseForVfx();
  const site = findOffRoadMeadowRelicSite(pose.wx, pose.ws);

  // Move/pull off onto the flat off-road grass meadow beside the highway facing the crystal!
  if (onFoot.state.active) {
    const curLat = Math.abs(onFoot.state.wx - roadX(onFoot.state.ws));
    if (curLat < SHOULDER_HALF_WIDTH + 2.5) {
      onFoot.teleportTo(site.playerWx, site.playerWs, voxels);
    }
    const dxToRelic = site.relicWx - onFoot.state.wx;
    const dsToRelic = signedTrackDelta(site.relicWs, onFoot.state.ws);
    onFoot.state.yaw = Math.atan2(-dxToRelic, dsToRelic);
  } else {
    player.remountAt(site.playerWx, site.playerWy, site.playerWs, site.playerYaw);
  }

  const activePose = getLocalPoseForVfx();
  world.recenterVfxAnchor(activePose.wx, activePose.wy, activePose.ws);
  damageNumbers.clear();

  const relicAbs = {
    wx: site.relicWx,
    wy: site.relicWy,
    ws: site.relicWs,
  };
  const relicVfx = world.worldAbsToVfxLocal(relicAbs.wx, relicAbs.wy, relicAbs.ws, new THREE.Vector3());

  relicManager.start(
    relicVfx.x,
    relicVfx.z,
    (vx, vz) => world.getVfxGroundY(vx, vz),
    {
      hostId: mqtt.clientId,
      hostName: player.state.name,
      absPos: relicAbs,
    }
  );
  if (onFoot.state.active && !skillModeEnabled) {
    skillModeEnabled = true;
    vfxHud.setSkillModeEnabled(true);
    hud.setBuildHotbarSkillFocus(true);
  }
  if (!audio.playSkillSfx('relic_start')) {
    audio.playSpawnChime();
  }
  const sideText = site.side > 0 ? '右侧草地空地' : '左侧草地空地';
  hud.showToast(`遗迹水晶已召唤至路外${sideText} · 队友可协防 · L 退出`, 'cyan', 'temple');
  syncHudState();
}

function stopRelicMode(): void {
  if (!relicManager.isActive()) return;
  relicManager.stop();
  vfxHud.closeModals();
  vfxHud.syncRelicState(relicManager.getSnapshot());
  hud.showToast('已退出遗迹守卫模式', 'gold');
  syncHudState();
}

function toggleRelicMode(): void {
  if (relicManager.isActive()) {
    stopRelicMode();
  } else {
    startRelicMode();
  }
}

vfxHud = new VfxCombatHud({
  onSelectAbility(id: AbilityId) {
    armAbilitySlot(id);
  },
  onCastAbility(id: AbilityId) {
    audio.unlock();
    if (isUiBlockingGameplay()) return;
    abilitySystem.selectAbility(id);
    vfxHud.setSelectedAbility(id);
    castLocalAbility(id);
  },
  onToggleSkillMode() {
    if (!onFoot.state.active) {
      hud.showToast('骑行中 1-9/0 已直接对应 10 个技能，按 G / 中键快捷施法', 'cyan', 'bike');
      return;
    }
    skillModeEnabled = !skillModeEnabled;
    vfxHud.setSkillModeEnabled(skillModeEnabled);
    hud.setBuildHotbarSkillFocus(skillModeEnabled);
    hud.showToast(
      skillModeEnabled
        ? '徒步已切至技能栏 (1-9/0 直接释放 10 个技能)'
        : '徒步已切回建造栏 (1-9/0 选方块 · G 仍可快捷施法)',
      skillModeEnabled ? 'cyan' : 'gold',
      skillModeEnabled ? 'bolt' : 'brick'
    );
  },
  onQuickCast() {
    castLocalAbility(abilitySystem.getSelectedAbility());
  },
  onToggleRelicMode() {
    toggleRelicMode();
  },
  onExitRelicMode() {
    stopRelicMode();
  },
  onJoinCoopRelic() {
    joinPendingCoopRelic();
  },
  onDismissCoopInvite() {
    if (pendingCoopInvite) {
      dismissedCoopRunId = pendingCoopInvite.runId;
    }
  },
  onPickUpgrade(id: string) {
    audio.unlock();
    relicManager.selectUpgrade(id);
  },
  onRetryRelic() {
    audio.unlock();
    resetCombatFlow();
    relicManager.retry();
    if (!audio.playSkillSfx('relic_start')) {
      audio.playSpawnChime();
    }
  },
  onCycleQuality(nextQuality: QualityLevel) {
    world.setVfxQuality(nextQuality);
    hud.showToast(`VFX 画质: ${nextQuality.toUpperCase()}`, 'cyan');
  },
  onModalStateChange(modal) {
    vfxCombatModalState = modal;
    if (modal !== 'none') {
      hud.closeDrawer();
      exitPointerLockSafe();
      clearHeldInputs();
    }
    syncHudState();
  },
}, hudContainer);
vfxHud.setSelectedAbility(abilitySystem.getSelectedAbility());
vfxHud.setQuality(world.getVfxQuality());
vfxHud.setSkillModeEnabled(skillModeEnabled);
hud.setPerfToggleActive(vfxHud.isPerfVisible());
syncHudState();

// Wire GLSL Ability Hit Zones -> Relic PvE + Healing + PvP/Bots + Traffic + Animals
world.setAbilityHitHandler((zone: AbilityHitZone) => {
  const spec = ABILITY_BY_ID[zone.abilityId];

  // Periodic damage keeps numbers and color feedback without farming the combo meter.
  const relicHits = relicManager.applyAbilityHitZone(zone);
  let comboHits = zone.isLocal && !zone.isDot ? relicHits.hitCount : 0;

  // 2. Healing abilities (e.g. Worldroot Bloom) heal local player & spawn floating green number
  if (zone.healAmount && zone.healAmount > 0 && zone.isLocal) {
    const pose = getLocalPoseForVfx();
    const playerVfx = world.worldAbsToVfxLocal(pose.wx, pose.wy, pose.ws, _vfxOriginTmp);
    const dx = playerVfx.x - zone.center.x;
    const dz = playerVfx.z - zone.center.z;
    const healRange = zone.radius + 4.5;
    if (dx * dx + dz * dz <= healRange * healRange) {
      const maxHp = player.getMaxHp();
      const before = player.state.hp;
      player.state.hp = Math.min(maxHp, player.state.hp + zone.healAmount);
      const healed = Math.max(1, Math.round(player.state.hp - before) || Math.round(zone.healAmount));
      damageNumbers.spawnHeal(playerVfx, healed, '灵脉治疗');
    }
  }

  // 3. PvP & AI Bots
  const absCenter = world.vfxLocalToWorldAbs(zone.center);
  for (let i = 0; i < combatTargets.length; i++) {
    const target = combatTargets[i];
    if (target.id === zone.casterId || target.crashed) continue;
    const wp = getRiderWorldPos(target);
    world.worldAbsToVfxLocal(wp.wx, wp.wy, wp.ws, _vfxEntityTmp);
    if (!testPointInHitZone(_vfxEntityTmp, zone)) continue;
    if (zone.isLocal && !zone.isDot && target.invulnTimer <= 0 && target.turboShieldTimer <= 0) comboHits++;

    const dmg = Math.max(4, Math.round(zone.damage * (zone.isDot ? 0.52 : 0.88)));
    const outward = _vfxEntityTmp.x >= zone.center.x ? 1 : -1;
    const knockMag = zone.pullStrength
      ? -Math.min(18, zone.pullStrength * 0.65)
      : Math.min(20, Math.max(8, zone.knockback ?? 11));
    const knockX = outward * knockMag;
    const spinOut = Boolean(zone.slowFactor && zone.slowFactor < 0.6 && !zone.isDot);

    let confirmedKo = false;
    if (target.isBot) {
      confirmedKo = spinOut
        ? ai.applySpinOut(target.id, Math.min(1.8, zone.slowDuration ?? 1.2), dmg)
        : ai.applyHit(target.id, dmg, knockX);
      if (confirmedKo && zone.isLocal) {
        player.state.kos += 1;
        player.state.nitro = Math.min(100, player.state.nitro + 15);
        awardRaceCoins('ko', 60);
        hud.showToast(`${spec?.zhName ?? '技能'} 击倒 ${target.name}!`, 'gold', 'skull');
        vfxHud.announce({
          key: `skill-ko-${target.id}`,
          eyebrow: spec?.enName.toUpperCase() ?? 'ABILITY KO',
          main: `KO · ${target.name}`,
          zh: `${spec?.zhName ?? '技能'} 瞬杀对手！`,
          tone: 'pvp',
          duration: 1250,
          priority: 4,
        });
      }
    } else if (zone.isLocal) {
      confirmedKo = target.hp - dmg <= 0;
      mqtt.publishSkillEvent({
        t: 'skill_hit',
        ability: zone.abilityId,
        ox: absCenter.wx,
        oy: absCenter.wy,
        oz: absCenter.ws,
        tx: wp.wx,
        ty: wp.wy,
        tz: wp.ws,
        to: target.id,
        dmg,
        knockX,
        ko: confirmedKo,
      });
      if (confirmedKo) {
        player.state.kos += 1;
        player.state.nitro = Math.min(100, player.state.nitro + 15);
        awardRaceCoins('ko', 60);
        vfxHud.announce({
          key: `pvp-ko-${target.id}`,
          eyebrow: 'PVP ELIMINATION',
          main: `KO · ${target.name}`,
          zh: `${spec?.zhName ?? '技能'} 击倒玩家 ${target.name}！`,
          tone: 'pvp',
          duration: 1500,
          priority: 5,
        });
      }
    }

    damageNumbers.spawnDamage(_vfxEntityTmp, dmg, {
      targetId: target.id,
      color: zone.color,
      isCrit: !zone.isDot && dmg >= 44,
      isKill: confirmedKo,
      isDot: zone.isDot,
    });
  }

  if (comboHits > 0) audio.playComboStep(combatFeel.addHits(comboHits), 'hit');

  // 4. Crossing Animals scatter on primary bursts (traffic cars handled by abilitySystem.onTrafficEffect)
  if (!zone.isDot) {
    for (let i = 0; i < currentAnimals.length; i++) {
      const animal = currentAnimals[i];
      if (!animal.active) continue;
      roadToWorldAbs(animal.s, animal.x, 0.6, _vfxAbsTmp);
      world.worldAbsToVfxLocal(_vfxAbsTmp.wx, _vfxAbsTmp.wy, _vfxAbsTmp.ws, _vfxEntityTmp);
      if (!testPointInHitZone(_vfxEntityTmp, zone)) continue;
      animal.hitTimer = 1.6;
      animal.dir = _vfxEntityTmp.x >= zone.center.x ? 1 : -1;
      animal.speedX = Math.max(animal.speedX, 11);
      world.spawnParticles(animal.s, animal.x, 0.7, 8, spec?.accentHex ?? 0xffd166, 7.5);
    }
  }
});

world.setVfxSfxHandler((kind: string) => {
  // First route all 10 GLSL abilities (20 cast/impact phases) & Relic cues to bespoke Web Audio procedural synth
  if (audio.playSkillSfx(kind)) {
    return;
  }
  switch (kind) {
    case 'explosion':
    case 'impact':
    case 'burst':
      audio.playExplosion();
      break;
    case 'beam':
    case 'sniper':
    case 'thunder':
      audio.playSniperShot();
      break;
    case 'heal':
    case 'bloom':
      audio.playFuelChime();
      break;
    case 'slash':
    case 'swing':
      audio.playSwing();
      break;
    default:
      audio.playBoost();
      break;
  }
});

// Wire Multiplayer Incoming Co-op Relic Events
handleIncomingRelicEventRef = (ev: RelicNetEvent) => {
  if (ev.t === 'relic_stop') {
    if (pendingCoopInvite && pendingCoopInvite.runId === ev.runId) {
      pendingCoopInvite = null;
      vfxHud.hideCoopInvite();
    }
    relicManager.handleIncomingCoopEvent(ev, (vx, vz) => world.getVfxGroundY(vx, vz));
    return;
  }

  // Track active room Co-op Relic sessions so idle teammates see the one-click Join Banner!
  if (
    (ev.t === 'relic_start' || ev.t === 'relic_state') &&
    typeof ev.wx === 'number' &&
    typeof ev.ws === 'number' &&
    ev.phase !== 'gameover' &&
    ev.phase !== 'idle'
  ) {
    const wrappedWs = wrapTrackS(ev.ws);
    pendingCoopInvite = {
      runId: ev.runId,
      hostId: ev.hostId ?? ev.from,
      hostName: ev.hostName ?? ev.fromName,
      wx: ev.wx,
      wy: ev.wy ?? openWorldGroundY(ev.wx, wrappedWs),
      ws: wrappedWs,
      wave: ev.wave ?? 1,
      relicHp: ev.relicHp ?? 1000,
      relicMaxHp: ev.relicMaxHp ?? 1000,
      coopCount: ev.coopCount ?? 1,
      seenAtMs: performance.now(),
    };
    if (!relicManager.isActive() && dismissedCoopRunId !== ev.runId) {
      vfxHud.showCoopInvite(
        pendingCoopInvite.hostName,
        pendingCoopInvite.wave,
        pendingCoopInvite.coopCount
      );
    }
  }

  relicManager.handleIncomingCoopEvent(ev, (vx, vz) => world.getVfxGroundY(vx, vz));
};

// Wire Multiplayer Incoming GLSL Skill Casts & PvP Hits
handleIncomingSkillEventRef = (ev: SkillNetEvent) => {
  const spec = ABILITY_BY_ID[ev.ability];
  if (!spec) return;

  if (ev.t === 'skill_cast') {
    const oz = wrapTrackS(ev.oz);
    const tz = wrapTrackS(ev.tz);
    const pose = getLocalPoseForVfx();
    const originDist = Math.hypot(ev.ox - pose.wx, signedTrackDelta(oz, pose.ws));
    const targetDist = Math.hypot(ev.tx - pose.wx, signedTrackDelta(tz, pose.ws));
    if (originDist > 165 && targetDist > 165) {
      return;
    }
    const originVfx = world.worldAbsToVfxLocal(ev.ox, ev.oy, oz, new THREE.Vector3());
    // Compute target relative to origin using signedTrackDelta so casts across the 2400m seam never stretch!
    const dsCast = signedTrackDelta(tz, oz);
    const targetVfx = new THREE.Vector3(
      originVfx.x + (ev.tx - ev.ox),
      originVfx.y + (ev.ty - ev.oy),
      originVfx.z - dsCast
    );
    abilitySystem.castRemote({
      id: ev.ability,
      casterId: ev.from,
      casterName: ev.fromName,
      isLocal: false,
      origin: originVfx,
      target: targetVfx,
      groundY: world.getVfxGroundY(targetVfx.x, targetVfx.z),
      seed: ev.seed,
    });
    return;
  }

  if (ev.t === 'skill_hit' && ev.to === mqtt.clientId && player.canTakeCombatHit()) {
    const dmg = Math.max(4, Math.round(ev.dmg ?? spec.baseDamage * 0.7));
    const knockX = ev.knockX ?? 10;
    const isKo = player.applyExternalHit(dmg, knockX, Boolean(ev.ko));
    showLocalDamageFrom(ev.ox, ev.oz, isKo || dmg >= 38);
    if (onFoot.state.active) {
      onFoot.applyKnockback(knockX * 0.65, 0, isKo ? 6.4 : 4.2);
      world.triggerLocalHitReaction(isKo || dmg >= 25);
    }
    audio.playCombatImpact(2, combatImpactTier(dmg, isKo));
    audio.playHurtVoice(isKo, false, getLocalVoiceAvatarIdx());
    if (isKo) audio.playCrash();
    world.triggerShake(isKo ? 0.58 : 0.28, isKo ? 0.3 : 0.18);
    const pose = getLocalPoseForVfx();
    const playerVfx = world.worldAbsToVfxLocal(pose.wx, pose.wy, pose.ws, _vfxOriginTmp);
    damageNumbers.spawnPlayerHit(playerVfx, dmg);
    hud.showToast(
      isKo
        ? `被 ${ev.fromName} 的「${spec.zhName}」击倒！`
        : `被 ${ev.fromName} 的「${spec.zhName}」命中 (-${dmg})`,
      'red',
      isKo ? 'skull' : 'blast'
    );
  }
};

// Unlock Web Audio safely on first user gesture
function unlockAudioOnce(): void {
  audio.unlock();
}
window.addEventListener('pointerdown', unlockAudioOnce, { passive: true });
window.addEventListener('keydown', unlockAudioOnce, { passive: true });

// Prevent browser scroll/focus jumps on arcade control keys
const PREVENT_DEFAULT_CODES = new Set([
  'Space',
  'Tab',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);

window.addEventListener('keydown', (e: KeyboardEvent) => {
  if (isUiBlockingGameplay()) return;
  if (vfxHud.handleUpgradeShortcut(e)) return;

  if (PREVENT_DEFAULT_CODES.has(e.code)) {
    e.preventDefault();
  }

  pressedKeys.add(e.code);
  if (e.repeat) return;
  if (e.code === 'Space') {
    if (onFoot.state.active) pendingFootJump = true;
    else pendingRideWheelie = true;
  }

  // Emote Wheel open: Esc / B closes cleanly, 1-8 quick-pick an emote
  if (emoteWheel.isOpen()) {
    if (e.code === 'Escape' || e.code === 'KeyB') {
      e.preventDefault();
      emoteWheel.close();
      return;
    }
    if (e.code >= 'Digit1' && e.code <= 'Digit8') {
      e.preventDefault();
      const idx = Number.parseInt(e.code.slice(5), 10) - 1;
      emoteWheel.selectByIndex(idx);
      return;
    }
  }

  // Cancel armed GLSL ability with Escape
  if (e.code === 'Escape' && abilitySystem.getArmedAbility()) {
    abilitySystem.disarm();
    world.hideAimPreview();
    vfxHud.setArmed(false);
    return;
  }

  // PUBG PC iconic Z: On-foot Prone / Crawl toggle (riding retains Z hint untouched)
  if (e.code === 'KeyZ') {
    if (onFoot.state.active) {
      audio.unlock();
      if (onFoot.toggleProne()) {
        audio.playUiClick();
        saveCurrentSessionState();
      }
      return;
    }
    hud.showToast('骑行中 1-9/0 已直接对应 10 个技能，按 G / 中键快捷施法', 'cyan', 'bike');
    return;
  }

  // Toggle On-Foot Skill vs Build Hotbar (Backquote `~`) — HUD switcher button remains intact
  if (e.code === 'Backquote') {
    if (!onFoot.state.active) {
      hud.showToast('骑行中 1-9/0 已直接对应 10 个技能，按 G / 中键快捷施法', 'cyan', 'bike');
      return;
    }
    skillModeEnabled = !skillModeEnabled;
    vfxHud.setSkillModeEnabled(skillModeEnabled);
    hud.setBuildHotbarSkillFocus(skillModeEnabled);
    hud.showToast(
      skillModeEnabled
        ? '徒步已切至技能栏 (1-9/0 直接释放 10 个技能)'
        : '徒步已切回建造栏 (1-9/0 选方块 · G 仍可快捷施法)',
      skillModeEnabled ? 'cyan' : 'gold',
      skillModeEnabled ? 'bolt' : 'brick'
    );
    return;
  }

  // Toggle Open-World Relic: Last Stand (KeyL)
  if (e.code === 'KeyL') {
    toggleRelicMode();
    return;
  }

  // Quick-cast currently selected GLSL skill (KeyG — moved from F so F is PUBG PC Interact / Mount-Dismount)
  if (e.code === 'KeyG') {
    castLocalAbility(abilitySystem.getSelectedAbility());
    return;
  }

  // Sniper target selection shortcuts (1..5 pick target, Escape cancels)
  if (items.isSniperSelecting()) {
    if (e.code === 'Escape') {
      items.cancelSniper();
      return;
    }
    if (e.code >= 'Digit1' && e.code <= 'Digit5') {
      const idx = Number.parseInt(e.code.slice(5), 10) - 1;
      items.selectSniperTargetByIndex(idx, player.state, combatTargets, itemCallbacks);
      return;
    }
  }

  // 1-9 / 0 directly arm & cast all 10 GLSL skills whenever riding, OR when on-foot Skill Bar is active!
  if (!onFoot.state.active || skillModeEnabled) {
    const mappedAbility = SKILL_BY_KEYCODE.get(e.code);
    if (mappedAbility) {
      e.preventDefault();
      if (abilitySystem.getArmedAbility() === mappedAbility) {
        castLocalAbility(mappedAbility);
      } else {
        armAbilitySlot(mappedAbility);
      }
      return;
    }
  }

  switch (e.code) {
    case 'KeyF': {
      // PUBG PC iconic F: Context Interact first, otherwise Enter / Exit Bike
      if (!handleContextInteract()) {
        toggleDismount();
      }
      return;
    }
    case 'KeyH':
      if (player.state.freeRoam || onFoot.state.active) {
        returnToTrack();
      }
      return;
    case 'KeyV': {
      // PUBG PC iconic V: FPP/TPP Camera Switch
      const mode = cycleCamera();
      if (!onFoot.state.active) {
        const labels = [t('camChase'), t('camLow'), t('camHood')];
        hud.showToast(labels[mode], 'gold');
      }
      return;
    }
    case 'KeyC': {
      if (onFoot.state.active) {
        // PUBG PC iconic C: On-foot Crouch / Sprint-Slide
        audio.unlock();
        if (onFoot.toggleCrouch()) {
          audio.playUiClick();
          saveCurrentSessionState();
        }
        return;
      }
      // Riding secondary camera alias
      const mode = cycleCamera();
      const labels = [t('camChase'), t('camLow'), t('camHood')];
      hud.showToast(labels[mode], 'gold');
      return;
    }
    case 'KeyM': {
      const muted = toggleMute();
      hud.showToast(muted ? 'OFF' : 'ON', 'gold', muted ? 'soundOff' : 'soundOn');
      return;
    }
    case 'KeyP': {
      const scale = togglePixelScale();
      hud.showToast(scale === 2 ? t('pixelMode') : t('hdMode'), 'gold');
      return;
    }
    case 'KeyU': {
      // Weather cycle (moved from V -> U so V is PUBG PC Camera Switch)
      audio.unlock();
      triggerLocalWeatherChange();
      return;
    }
    case 'KeyB': {
      if (onFoot.state.active) {
        audio.unlock();
        audio.playUiClick();
        emoteWheel.toggle();
        return;
      }
      exitPointerLockSafe();
      audio.unlock();
      economyModal.open('shop');
      return;
    }
    case 'KeyN': {
      exitPointerLockSafe();
      audio.unlock();
      worldMapModal.updateData(buildWorldMapSnapshot(mqtt.getRemoteRiders()));
      worldMapModal.open(intruderRecords.length > 0 ? 'intruders' : 'markers');
      void refreshMapAndIntruders();
      return;
    }
    case 'KeyT': {
      stashCurrentHeldItem();
      return;
    }
  }

  // On-Foot Minecraft building shortcuts (1-9,0 hotbar, J break, K place, E context interact/place, Q eyedropper)
  if (onFoot.state.active) {
    if (e.code >= 'Digit1' && e.code <= 'Digit9') {
      const blockId = Number.parseInt(e.code.slice(5), 10) as BlockType;
      onFoot.selectBlock(blockId);
      return;
    }
    if (e.code === 'Digit0') {
      onFoot.selectBlock(10);
      return;
    }
    if (e.code === 'KeyJ') {
      breakAimedBlock();
      return;
    }
    if (e.code === 'KeyK') {
      placeAimedBlock();
      return;
    }
    if (e.code === 'KeyE') {
      if (!handleContextInteract()) {
        placeAimedBlock();
      }
      return;
    }
    if (e.code === 'KeyQ') {
      pickAimedBlock();
      return;
    }
    if (e.code === 'KeyX') {
      audio.unlock();
      if (onFoot.triggerRoll()) {
        localEmoteSeq++;
      }
      return;
    }
    if (e.code === 'KeyR') {
      useLocalHeldItem(0);
      return;
    }
    if (e.code === 'Tab') {
      player.cycleWeapon();
      const w = player.state.weapon;
      hud.showToast(weaponName(w), 'gold', WEAPON_ICON_MAP[w]);
      return;
    }
    return;
  }

  switch (e.code) {
    case 'KeyJ':
      player.queueAttack(1);
      break;
    case 'KeyK':
      player.queueAttack(2);
      break;
    case 'KeyE':
      handleContextInteract();
      break;
    case 'KeyR':
    case 'KeyX':
      useLocalHeldItem(0);
      break;
    case 'Tab':
      player.cycleWeapon();
      break;
  }
});

window.addEventListener('keyup', (e: KeyboardEvent) => {
  pressedKeys.delete(e.code);
});

window.addEventListener('blur', () => {
  clearHeldInputs();
});

// Canvas melee combat: desktop mouse (L/R click melee, Middle-click GLSL quick-cast) + mobile tap-screen-to-attack
canvas.addEventListener('contextmenu', (e: MouseEvent) => {
  e.preventDefault();
});

canvas.addEventListener('mousedown', (e: MouseEvent) => {
  if (e.button === 1) {
    e.preventDefault();
  }
});

canvas.addEventListener('auxclick', (e: MouseEvent) => {
  if (e.button === 1) {
    e.preventDefault();
  }
});

canvas.addEventListener('pointerdown', (e: PointerEvent) => {
  if (
    e.target !== canvas ||
    isUiBlockingGameplay() ||
    hud.isRadialWheelPointer(e.pointerId) ||
    (e.target instanceof Element &&
      e.target.closest('.vm-pubg-cluster, .vm-touch-layer, .vm-radial-wheel-overlay, .vm-emote-root'))
  ) {
    return;
  }
  audio.unlock();

  if (e.pointerType !== 'touch') {
    if (e.button === 0) pressedKeys.add('Mouse0');
    else if (e.button === 2) pressedKeys.add('Mouse2');
  }

  // Track pointer NDC for ground targeting
  const rect = canvas.getBoundingClientRect();
  if (rect.width > 0 && rect.height > 0) {
    mouseNdcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    mouseNdcY = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  }

  // When a GLSL ability is armed: left/middle-click or tap casts it, right-click cancels aiming
  const armedId = abilitySystem.getArmedAbility();
  if (armedId) {
    if (e.button === 2) {
      abilitySystem.disarm();
      world.hideAimPreview();
      vfxHud.setArmed(false);
      return;
    }
    if (e.button === 0 || e.button === 1 || e.pointerType === 'touch') {
      if (e.button === 1) e.preventDefault();
      castLocalAbility(armedId);
      return;
    }
  }

  // On-Foot PUBG PC mouse-look / build / melee + PUBG Mobile right-canvas drag-look
  if (onFoot.state.active) {
    if (e.pointerType === 'touch') {
      touchModeActive = true;
      if (dragLookPointerId === null) {
        dragLookPointerId = e.pointerId;
        dragLookLastX = e.clientX;
        dragLookLastY = e.clientY;
        dragLookMoved = 0;
        dragLookDownMs = performance.now();
        dragLookButton = 0;
        try {
          canvas.setPointerCapture(e.pointerId);
        } catch {
          // Ignore synthetic events
        }
      }
      return;
    }

    if (document.pointerLockElement === canvas) {
      if (e.button === 0) {
        breakAimedBlock();
      } else if (e.button === 2) {
        if (skillModeEnabled) {
          castLocalAbility(abilitySystem.getSelectedAbility());
        } else {
          placeAimedBlock();
        }
      } else if (e.button === 1) {
        e.preventDefault();
        pickAimedBlock();
      }
      return;
    }

    // Unlocked desktop: right-click quick-casts in Skill Mode or places block in Build Mode; middle-click picks
    if (e.button === 2) {
      if (skillModeEnabled) {
        castLocalAbility(abilitySystem.getSelectedAbility());
      } else {
        placeAimedBlock();
      }
      return;
    }
    if (e.button === 1) {
      e.preventDefault();
      pickAimedBlock();
      return;
    }
    if (e.button === 0) {
      dragLookPointerId = e.pointerId;
      dragLookLastX = e.clientX;
      dragLookLastY = e.clientY;
      dragLookMoved = 0;
      dragLookDownMs = performance.now();
      dragLookButton = 0;
      try {
        const lockReq = canvas.requestPointerLock?.() as unknown as Promise<void> | undefined;
        if (lockReq && typeof lockReq.catch === 'function') {
          lockReq.catch(() => {
            // Fallback to drag-to-look
          });
        }
      } catch {
        // Fallback to drag-to-look
      }
    }
    return;
  }

  if (e.pointerType === 'touch') {
    touchModeActive = true;
    const fracX = e.clientX / Math.max(1, window.innerWidth);
    if (fracX < 0.42) {
      player.queueAttack(1);
      hud.flashTapAttack('left');
    } else if (fracX > 0.58) {
      player.queueAttack(2);
      hud.flashTapAttack('right');
    } else {
      player.queueAttack(0);
      hud.flashTapAttack(player.state.attackSide === 1 ? 'left' : 'right');
    }
    return;
  }

  // Desktop Riding: PUBG PC LMB = smart primary melee, RMB = right melee, MMB = quick-cast GLSL skill
  if (e.button === 0) {
    player.queueAttack(0);
    hud.flashTapAttack(player.state.attackSide === 1 ? 'left' : 'right');
  } else if (e.button === 2) {
    player.queueAttack(2);
    hud.flashTapAttack('right');
  } else if (e.button === 1) {
    // Middle-click while riding: instant quick-cast currently selected GLSL skill!
    e.preventDefault();
    castLocalAbility(abilitySystem.getSelectedAbility());
  }
});

window.addEventListener('mousemove', (e: MouseEvent) => {
  if (!onFoot.state.active || isUiBlockingGameplay()) return;
  if (document.pointerLockElement === canvas) {
    pendingLookYaw -= e.movementX * 0.0024;
    pendingLookPitch -= e.movementY * 0.0024;
  }
});

window.addEventListener('pointermove', (e: PointerEvent) => {
  if (hud.isRadialWheelPointer(e.pointerId)) return;
  const rect = canvas.getBoundingClientRect();
  if (rect.width > 0 && rect.height > 0) {
    mouseNdcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    mouseNdcY = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  }
  if (!onFoot.state.active || dragLookPointerId === null || e.pointerId !== dragLookPointerId) return;
  if (document.pointerLockElement === canvas) return;
  const dx = e.clientX - dragLookLastX;
  const dy = e.clientY - dragLookLastY;
  dragLookLastX = e.clientX;
  dragLookLastY = e.clientY;
  dragLookMoved += Math.hypot(dx, dy);
  const sens = e.pointerType === 'touch' ? 0.0052 : 0.0036;
  pendingLookYaw -= dx * sens;
  pendingLookPitch -= dy * sens;
});

function endDragLook(e: PointerEvent): void {
  if (hud.isRadialWheelPointer(e.pointerId)) return;
  if (e.pointerType !== 'touch') {
    if (e.button === 0) pressedKeys.delete('Mouse0');
    else if (e.button === 2) pressedKeys.delete('Mouse2');
    else if (e.type === 'pointercancel') {
      pressedKeys.delete('Mouse0');
      pressedKeys.delete('Mouse2');
    }
  }
  if (dragLookPointerId === null || e.pointerId !== dragLookPointerId) return;
  const wasQuickLeftTap =
    onFoot.state.active &&
    e.pointerType !== 'touch' &&
    dragLookButton === 0 &&
    dragLookMoved < 6 &&
    performance.now() - dragLookDownMs < 240 &&
    document.pointerLockElement !== canvas;
  dragLookPointerId = null;
  dragLookButton = -1;
  if (wasQuickLeftTap) {
    breakAimedBlock();
  }
}

window.addEventListener('pointerup', endDragLook);
window.addEventListener('pointercancel', endDragLook);
document.addEventListener('pointerlockchange', () => {
  dragLookPointerId = null;
  dragLookButton = -1;
});

window.addEventListener(
  'wheel',
  (e: WheelEvent) => {
    if (isUiBlockingGameplay()) return;
    if (Math.abs(e.deltaY) < 4) return;
    const dir = e.deltaY > 0 ? 1 : -1;
    // Riding OR On-Foot Skill Mode: scroll wheel cycles the 10 GLSL skills (debounced for trackpads!)
    if (!onFoot.state.active || skillModeEnabled) {
      const nowMs = performance.now();
      if (nowMs - lastSkillWheelMs < 75) return;
      lastSkillWheelMs = nowMs;
      cycleSelectedAbility(dir);
      return;
    }
    // On-Foot Build Mode: scroll wheel cycles the 10 voxel blocks
    onFoot.cycleBlock(dir);
  },
  { passive: true }
);

let orientResizeTimer: number | null = null;
function handleViewportResize(): void {
  world.resize();
  syncPerfViewportMetrics();
}

window.addEventListener('resize', handleViewportResize);
window.visualViewport?.addEventListener('resize', handleViewportResize);
window.addEventListener('orientationchange', () => {
  handleViewportResize();
  if (orientResizeTimer !== null) {
    window.clearTimeout(orientResizeTimer);
  }
  orientResizeTimer = window.setTimeout(() => {
    orientResizeTimer = null;
    handleViewportResize();
  }, 150);
});

if (typeof ResizeObserver !== 'undefined') {
  const ro = new ResizeObserver(() => {
    handleViewportResize();
  });
  ro.observe(canvas);
}

function syncInputState(): void {
  if (isUiBlockingGameplay()) {
    pendingRideWheelie = false;
    player.clearAttackBuffer();
    inputState.throttle = false;
    inputState.brake = false;
    inputState.left = false;
    inputState.right = false;
    inputState.analogSteer = 0;
    inputState.nitro = false;
    inputState.wheelie = false;
    inputState.attackLeft = false;
    inputState.attackRight = false;
    inputState.attackAuto = false;
    player.setInput(inputState);
    return;
  }

  const keyBrake = pressedKeys.has('KeyS') || pressedKeys.has('ArrowDown');
  const brake = keyBrake || touchState.brake;
  const keyThrottle = pressedKeys.has('KeyW') || pressedKeys.has('ArrowUp');

  // Auto-throttle on touch devices unless braking
  inputState.throttle = keyThrottle || (touchModeActive && !brake);
  inputState.brake = brake;
  inputState.left = pressedKeys.has('KeyA') || pressedKeys.has('ArrowLeft') || touchState.left;
  inputState.right = pressedKeys.has('KeyD') || pressedKeys.has('ArrowRight') || touchState.right;
  inputState.analogSteer = touchState.analogSteer !== null ? touchState.analogSteer : (gyroSteer ?? 0);
  inputState.nitro =
    pressedKeys.has('ShiftLeft') || pressedKeys.has('ShiftRight') || touchState.nitro;
  inputState.wheelie = pressedKeys.has('Space') || touchState.wheelie || pendingRideWheelie;
  pendingRideWheelie = false;
  inputState.attackLeft = pressedKeys.has('KeyJ') || touchState.attackLeft;
  inputState.attackRight = pressedKeys.has('KeyK') || touchState.attackRight;
  inputState.attackAuto = touchState.attackAuto;
  if (touchState.attackAuto) {
    touchState.attackAuto = false;
  }

  player.setInput(inputState);
}

// Connect online immediately & boot render loop with zero blocking UI
mqtt.connect();

interface PerfSnapshot {
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  fps: number;
  qualityTier: number;
  effectiveDpr: number;
  cssW: number;
  cssH: number;
  bufW: number;
  bufH: number;
  camAspect: number;
  aspectDiff: number;
}

const perfSnapshot: PerfSnapshot = {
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
};
(window as unknown as { __VMOTO_PERF__?: PerfSnapshot }).__VMOTO_PERF__ = perfSnapshot;
(
  window as unknown as {
    __VMOTO_WEATHER__?: {
      get: () => WeatherId;
      set: (w: WeatherId) => void;
      cycle: () => WeatherId;
    };
  }
).__VMOTO_WEATHER__ = {
  get: () => weather.getWeather(),
  set: (w: WeatherId) => {
    triggerLocalWeatherChange(w);
  },
  cycle: () => triggerLocalWeatherChange(),
};
(
  window as unknown as {
    __VMOTO_AVATAR__?: {
      get: () => number;
      set: (idx: number) => number;
    };
  }
).__VMOTO_AVATAR__ = {
  get: () => player.state.avatarIdx,
  set: (idx: number) => {
    const safe = ((Math.trunc(idx) % AVATAR_COUNT) + AVATAR_COUNT) % AVATAR_COUNT;
    player.state.avatarIdx = safe;
    setCustomAvatar(mqtt.clientId, null);
    mqtt.setAvatar(safe);
    hud.refreshLocalAvatar();
    return safe;
  },
};
(
  window as unknown as {
    __VMOTO_OPENWORLD__?: {
      dismount: () => void;
      returnToTrack: () => void;
      selectBlock: (b: BlockType) => void;
      placeBlock: () => boolean;
      breakBlock: () => boolean;
      getState: () => {
        freeRoam: boolean;
        onFoot: boolean;
        blockCount: number;
        selectedBlock: BlockType;
        x: number;
        s: number;
      };
      openShop: (tab?: EconomyTab) => void;
      openGarage: () => void;
      getGarage: () => {
        state: GarageState;
        mods: ReturnType<typeof computeGarageModifiers>;
        weapon: WeaponType;
      };
      upgradeBikeMod: (modId: BikeModId) => Promise<boolean>;
      buyOrEquipWeapon: (weaponId: WeaponType) => Promise<boolean>;
      getBuildingIncome: () => BuildingIncomeSummary;
      claimBuildingIncome: () => Promise<number>;
      openAi: () => void;
      openSsh: () => void;
      openMap: (tab?: 'markers' | 'buildings' | 'intruders' | 'players') => void;
      openAvatarStudio: () => void;
      openArcadeCity: () => void;
      teleportToArcade: () => Promise<void>;
      getArcadeLocation: () => typeof ARCADE_CITY_LOC;
      cycleOnFootCam: () => number;
      setOffTrackQuiet: (hidden: boolean) => void;
      navigateTo: (wx: number, ws: number, label: string) => void;
      getEconomy: () => EconomyState;
      placeRoadBlockAt: (s: number, lat: number, type: BlockType, heightLayers?: number) => {
        gx: number;
        gy: number;
        gz: number;
      };
      getBlockAt: (gx: number, gy: number, gz: number) => BlockType | null;
      getBlockDamageAt: (gx: number, gy: number, gz: number) => number;
      removeBlockAt: (gx: number, gy: number, gz: number) => BlockType | null;
      getVehicles: () => {
        traffic: Array<{ id: number; s: number; x: number; speed: number; type: number }>;
        bots: Array<{ id: string; s: number; x: number; speed: number; crashed: boolean }>;
      };
      playSwing: (weapon?: WeaponType) => void;
      playHit: (weapon: WeaponType, ko?: boolean) => void;
    };
  }
).__VMOTO_OPENWORLD__ = {
  dismount: () => toggleDismount(),
  returnToTrack: () => returnToTrack(),
  selectBlock: (b: BlockType) => onFoot.selectBlock(b),
  placeBlock: () => placeAimedBlock(),
  breakBlock: () => breakAimedBlock(),
  getState: () => ({
    freeRoam: Boolean(player.state.freeRoam),
    onFoot: onFoot.state.active,
    blockCount: voxels.getBlockCount(),
    selectedBlock: onFoot.state.selectedBlock,
    x: player.state.x,
    s: player.state.s,
  }),
  openShop: (tab?: EconomyTab) => economyModal.open(tab ?? 'shop'),
  openGarage: () => economyModal.open('garage'),
  getGarage: () => ({
    state: garageState,
    mods: computeGarageModifiers(garageState),
    weapon: player.state.weapon,
  }),
  upgradeBikeMod: (modId: BikeModId) => handleUpgradeBikeMod(modId),
  buyOrEquipWeapon: (weaponId: WeaponType) => handleBuyOrEquipWeapon(weaponId),
  getBuildingIncome: () => getBuildingIncomeSummary(),
  claimBuildingIncome: () => handleClaimBuildingIncome(false),
  openAi: () => aiBuilderModal.open(economyState.inventory),
  openSsh: () => webSshModal.open(),
  openMap: (tab?: 'markers' | 'buildings' | 'intruders' | 'players') => {
    worldMapModal.open(tab ?? 'markers');
    worldMapModal.updateData(buildWorldMapSnapshot(mqtt.getRemoteRiders()));
    void refreshMapAndIntruders();
  },
  openAvatarStudio: () => avatarStudioModal.open(savedCustomAvatars, activeCustomAvatarId, player.state.avatarIdx),
  openArcadeCity: () => arcadeCityModal.open(),
  teleportToArcade: () => teleportToArcadeEntrance(),
  getArcadeLocation: () => ({ ...ARCADE_CITY_LOC }),
  cycleOnFootCam: () => cycleCamera(),
  setOffTrackQuiet: (hidden: boolean) => {
    trackInfoHidden = hidden;
    hud.setTrackInfoHidden(hidden);
  },
  navigateTo: (wx: number, ws: number, label: string) => startNavigation(wx, ws, label),
  getEconomy: () => economyState,
  placeRoadBlockAt: (s: number, lat: number, type: BlockType, heightLayers = 1) => {
    const ws = wrapTrackS(s);
    const gx = Math.floor(roadX(ws) + lat);
    const gz = Math.floor(ws);
    const gy = groundPlaceGy(gx + 0.5, gz + 0.5);
    const layers = Math.max(1, Math.min(4, Math.trunc(heightLayers)));
    for (let h = 0; h < layers; h++) {
      voxels.setBlock(gx, gy + h, gz, type, false);
    }
    return { gx, gy, gz };
  },
  getBlockAt: (gx: number, gy: number, gz: number) => voxels.getBlock(gx, gy, gz),
  getBlockDamageAt: (gx: number, gy: number, gz: number) => voxels.getBlockDamageRatio(gx, gy, gz),
  removeBlockAt: (gx: number, gy: number, gz: number) => voxels.removeBlock(gx, gy, gz, false),
  getVehicles: () => ({
    traffic: currentTraffic.map((c) => ({
      id: c.id,
      s: c.s,
      x: c.x + c.bumpOffset,
      speed: c.speed,
      type: c.type,
    })),
    bots: currentBots.map((b) => ({
      id: b.id,
      s: b.s,
      x: b.x,
      speed: b.speed,
      crashed: b.crashed,
    })),
  }),
  playSwing: (weapon?: WeaponType) => {
    audio.unlock();
    audio.playSwing(weapon);
  },
  playHit: (weapon: WeaponType, ko = false) => {
    audio.unlock();
    audio.playHit(weapon, ko);
  },
};

// Dev & E2E verification helpers for AV wand crowd-control (slow / 5-hit collapse / 0-damage)
(
  window as unknown as {
    __vmDebug?: {
      triggerWandHitOnLocal: () => {
        applied: boolean;
        ignoredBecauseCollapsed: boolean;
        stacks: number;
        triggeredCollapse: boolean;
        hp: number;
        speed: number;
        onFoot: boolean;
        wandSlow: number;
        wandCollapse: number;
        wandCollapseElapsed: number;
        wandHitStacks: number;
      };
      triggerWandHitOnNearestBot: () => {
        botId: string;
        botName: string;
        hp: number;
        speed: number;
        crashed: boolean;
        wandSlow: number;
        wandCollapse: number;
        wandCollapseElapsed: number;
        wandHitStacks: number;
      } | null;
      getWandState: () => {
        local: {
          hp: number;
          maxHp: number;
          speed: number;
          onFoot: boolean;
          freeRoam: boolean;
          avatarIdx: number;
          weapon: WeaponType;
          crashed: boolean;
          wandSlow: number;
          wandCollapse: number;
          wandCollapseElapsed: number;
          wandHitStacks: number;
        };
        bots: Array<{
          id: string;
          name: string;
          hp: number;
          speed: number;
          crashed: boolean;
          wandSlow: number;
          wandCollapse: number;
          wandCollapseElapsed: number;
          wandHitStacks: number;
        }>;
      };
      clearWandEffects: () => void;
      equipWand: () => WeaponType;
      setAvatar: (idx: number) => number;
      setOnFoot: (active: boolean) => boolean;
      setCameraMode: (mode: 0 | 1 | 2) => number;
      positionBotNearLocal: (offsetS?: number, offsetX?: number) => string | null;
      playWandSlowVoice: (stack?: number) => void;
      playWandCollapseVoice: () => void;
      forceBotBuildNearPlayer: () => BotSummary[];
      getBotStates: () => BotSummary[];
      getVoxelCount: () => number;
      getCanvasResolutionInfo: () => {
        cssW: number;
        cssH: number;
        bufW: number;
        bufH: number;
        dpr: number;
        effectiveDpr: number;
        pixelScale: number;
      };
      spawnCarTowardPlayer: (
        distBehindM?: number,
        speed?: number
      ) => {
        id: number;
        lane: number;
        s: number;
        x: number;
        speed: number;
        targetWx: number;
        targetWs: number;
      } | null;
      getTrafficCarStates: () => Array<{
        id: number;
        lane: number;
        type: number;
        s: number;
        x: number;
        wx: number;
        y: number;
        speed: number;
        vx: number;
        vy: number;
        vs: number;
        pitch: number;
        roll: number;
        yawOffset: number;
        wreckedTimer: number;
        frozenTimer: number;
        hornCooldown: number;
        hornFlashTimer: number;
      }>;
      getHornCount: () => number;
      castAbilityNow: (
        id: AbilityId,
        aim?: RadialWheelAim | { wx: number; ws: number } | { aheadDist?: number } | null
      ) => {
        ok: boolean;
        id: AbilityId;
        origin?: { wx: number; wy: number; ws: number };
        target?: { wx: number; wy: number; ws: number };
      };
      getLocalPlayerState: () => {
        onFoot: boolean;
        freeRoam: boolean;
        hp: number;
        maxHp: number;
        wx: number;
        wy: number;
        ws: number;
        vx: number;
        vy: number;
        vs: number;
        speed: number;
        knockStunTimer: number;
      };
    };
  }
).__vmDebug = {
  triggerWandHitOnLocal() {
    audio.unlock();
    player.state.invulnTimer = 0;
    const res = applyLocalWandHit(4.0);
    return {
      ...res,
      hp: player.state.hp,
      speed: onFoot.state.active ? onFoot.state.moveSpeed : player.state.speed,
      onFoot: onFoot.state.active,
      wandSlow: player.state.wandSlow ?? 0,
      wandCollapse: player.state.wandCollapse ?? 0,
      wandCollapseElapsed: player.state.wandCollapseElapsed ?? 0,
      wandHitStacks: player.state.wandHitStacks ?? 0,
    };
  },
  triggerWandHitOnNearestBot() {
    audio.unlock();
    let best: RiderRenderState | null = null;
    let bestDistSq = Infinity;
    const lp = getRiderWorldPos(player.state);
    for (let i = 0; i < currentBots.length; i++) {
      const b = currentBots[i];
      if (b.crashed) continue;
      const bp = getRiderWorldPos(b);
      const dx = bp.wx - lp.wx;
      const ds = signedTrackDelta(bp.ws, lp.ws);
      const d2 = dx * dx + ds * ds;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        best = b;
      }
    }
    if (!best) return null;
    best.invulnTimer = 0;
    playerCallbacks.onHitLanded(best, 0, 2, 7, 4.5, false);
    return {
      botId: best.id,
      botName: best.name,
      hp: best.hp,
      speed: best.speed,
      crashed: best.crashed,
      wandSlow: best.wandSlow ?? 0,
      wandCollapse: best.wandCollapse ?? 0,
      wandCollapseElapsed: best.wandCollapseElapsed ?? 0,
      wandHitStacks: best.wandHitStacks ?? 0,
    };
  },
  getWandState() {
    return {
      local: {
        hp: player.state.hp,
        maxHp: player.getMaxHp(),
        speed: onFoot.state.active ? onFoot.state.moveSpeed : player.state.speed,
        onFoot: onFoot.state.active,
        freeRoam: Boolean(player.state.freeRoam),
        avatarIdx: player.state.avatarIdx,
        weapon: player.state.weapon,
        crashed: player.state.crashed,
        wandSlow: player.state.wandSlow ?? 0,
        wandCollapse: player.state.wandCollapse ?? 0,
        wandCollapseElapsed: player.state.wandCollapseElapsed ?? 0,
        wandHitStacks: player.state.wandHitStacks ?? 0,
      },
      bots: currentBots.map((b) => ({
        id: b.id,
        name: b.name,
        hp: b.hp,
        speed: b.speed,
        crashed: b.crashed,
        wandSlow: b.wandSlow ?? 0,
        wandCollapse: b.wandCollapse ?? 0,
        wandCollapseElapsed: b.wandCollapseElapsed ?? 0,
        wandHitStacks: b.wandHitStacks ?? 0,
      })),
    };
  },
  clearWandEffects() {
    player.clearWandEffects();
    onFoot.clearWandEffects();
    ai.clearAllWandEffects();
    syncLocalOnFootToPlayerState();
  },
  equipWand() {
    const w = player.cycleWeapon(7);
    syncHudState();
    return w;
  },
  setAvatar(idx: number) {
    const safe = ((Math.trunc(idx) % AVATAR_COUNT) + AVATAR_COUNT) % AVATAR_COUNT;
    player.state.avatarIdx = safe;
    setCustomAvatar(mqtt.clientId, null);
    mqtt.setAvatar(safe);
    hud.refreshLocalAvatar();
    return safe;
  },
  setOnFoot(active: boolean) {
    if (Boolean(active) !== onFoot.state.active) {
      player.clearWandEffects();
      onFoot.clearWandEffects();
      toggleDismount();
    }
    return onFoot.state.active;
  },
  setCameraMode(mode: 0 | 1 | 2) {
    onFoot.setCameraMode(mode);
    hud.setOnFootCameraMode(onFoot.state.cameraMode);
    return onFoot.state.cameraMode;
  },
  positionBotNearLocal(offsetS = 3.5, offsetX = 2.0) {
    const bot = currentBots[0];
    if (!bot) return null;
    bot.s = wrapTrackS(player.state.s + offsetS);
    bot.x = Math.max(-5.5, Math.min(5.5, player.state.x + offsetX));
    bot.y = 0;
    bot.crashed = false;
    bot.crashTimer = 0;
    bot.invulnTimer = 0;
    return bot.id;
  },
  playWandSlowVoice(stack = 1) {
    audio.unlock();
    audio.playWandSlowVoice(stack);
  },
  playWandCollapseVoice() {
    audio.unlock();
    audio.playWandCollapseVoice();
  },
  forceBotBuildNearPlayer() {
    const pose = onFoot.state.active
      ? { wx: onFoot.state.wx, ws: onFoot.state.ws }
      : player.getWorldPose();
    return ai.forceBotBuildNearPlayer(pose.wx, pose.ws, voxels);
  },
  getBotStates() {
    return ai.getBotSummary();
  },
  getVoxelCount() {
    return voxels.getBlockCount();
  },
  getCanvasResolutionInfo() {
    const metrics = world.getViewportMetrics();
    const dpr = Number((window.devicePixelRatio || 1).toFixed(3));
    const effectiveDpr = Number((metrics.bufW / Math.max(1, metrics.cssW)).toFixed(3));
    return {
      cssW: metrics.cssW,
      cssH: metrics.cssH,
      bufW: metrics.bufW,
      bufH: metrics.bufH,
      dpr,
      effectiveDpr,
      pixelScale: world.pixelScale,
    };
  },
  spawnCarTowardPlayer(distBehindM = 20, speed = 22) {
    const pose = onFoot.state.active
      ? { wx: onFoot.state.wx, ws: onFoot.state.ws }
      : player.getWorldPose();
    const car = traffic.spawnHazardCarToward(pose.wx, pose.ws, distBehindM, speed);
    if (!car) return null;
    currentTraffic = traffic.getCars() as TrafficCar[];
    return {
      id: car.id,
      lane: car.lane,
      s: Number(car.s.toFixed(2)),
      x: Number(car.x.toFixed(2)),
      speed: Number(car.speed.toFixed(2)),
      targetWx: Number(pose.wx.toFixed(2)),
      targetWs: Number(pose.ws.toFixed(2)),
    };
  },
  getTrafficCarStates() {
    return traffic.getCars().map((c) => {
      const wx = roadX(c.s) + c.x + c.bumpOffset;
      return {
        id: c.id,
        lane: c.lane,
        type: c.type,
        s: Number(c.s.toFixed(2)),
        x: Number(c.x.toFixed(2)),
        wx: Number(wx.toFixed(2)),
        y: Number((c.y ?? 0).toFixed(3)),
        speed: Number(c.speed.toFixed(2)),
        vx: Number((c.vx ?? 0).toFixed(2)),
        vy: Number((c.vy ?? 0).toFixed(2)),
        vs: Number((c.vs ?? 0).toFixed(2)),
        pitch: Number((c.pitch ?? 0).toFixed(3)),
        roll: Number((c.roll ?? 0).toFixed(3)),
        yawOffset: Number((c.yawOffset ?? 0).toFixed(3)),
        wreckedTimer: Number((c.wreckedTimer ?? 0).toFixed(3)),
        frozenTimer: Number((c.frozenTimer ?? 0).toFixed(3)),
        hornCooldown: Number((c.hornCooldown ?? 0).toFixed(3)),
        hornFlashTimer: Number((c.hornFlashTimer ?? 0).toFixed(3)),
      };
    });
  },
  getHornCount() {
    return trafficHornCount;
  },
  castAbilityNow(id, aim) {
    const spec = ABILITY_BY_ID[id];
    if (!spec) return { ok: false, id };
    audio.unlock();
    abilitySystem.resetCooldowns();

    const pose = getLocalPoseForVfx();
    // 1. Explicit RadialWheelAim
    if (aim && 'angleRad' in aim && typeof aim.angleRad === 'number') {
      const ok = castLocalAbility(id, {
        aim,
        resetCooldown: true,
        ignoreNitroCost: true,
      });
      const resolved = getRadialAimTargetVfx(id, aim);
      return {
        ok,
        id,
        origin: world.vfxLocalToWorldAbs(resolved.origin),
        target: world.vfxLocalToWorldAbs(resolved.target),
      };
    }

    // 2. Explicit world target { wx, ws }
    if (aim && 'wx' in aim && 'ws' in aim) {
      const origin = world.worldAbsToVfxLocal(pose.wx, pose.wy, pose.ws, _vfxOriginTmp).clone();
      origin.y = world.getVfxGroundY(origin.x, origin.z) + 1.05;
      const targetWy = openWorldGroundY(aim.wx, aim.ws);
      const target = world.worldAbsToVfxLocal(aim.wx, targetWy, aim.ws, _vfxTargetTmp).clone();
      target.y = world.getVfxGroundY(target.x, target.z);
      const castParams = abilitySystem.castLocal(
        id,
        origin,
        target,
        mqtt.clientId,
        player.state.name
      );
      if (!castParams) return { ok: false, id };
      return {
        ok: true,
        id,
        origin: world.vfxLocalToWorldAbs(castParams.origin),
        target: world.vfxLocalToWorldAbs(castParams.target),
      };
    }

    // 3. Explicit aheadDist
    if (aim && 'aheadDist' in aim && typeof aim.aheadDist === 'number') {
      const ok = castLocalAbility(id, {
        forceAheadDist: aim.aheadDist,
        resetCooldown: true,
        ignoreNitroCost: true,
      });
      const resolved = getAimTargetVfx(id, aim.aheadDist);
      return {
        ok,
        id,
        origin: world.vfxLocalToWorldAbs(resolved.origin),
        target: world.vfxLocalToWorldAbs(resolved.target),
      };
    }

    // 4. Default: aim directly at the nearest active traffic car within range (or straight ahead)
    let bestCar: TrafficCar | null = null;
    let bestDistSq = spec.range * spec.range;
    const cars = traffic.getCars();
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      if ((c.wreckedTimer ?? 0) > 0.2) continue;
      const carWx = roadX(c.s) + c.x + c.bumpOffset;
      const dx = carWx - pose.wx;
      const ds = signedTrackDelta(c.s, pose.ws);
      const d2 = dx * dx + ds * ds;
      if (d2 < bestDistSq && d2 > 1.0) {
        bestDistSq = d2;
        bestCar = c;
      }
    }

    if (bestCar) {
      const leadSec =
        spec.id === 'cinder_fall'
          ? 0.45
          : spec.id === 'solar_phoenix'
            ? 0.65
            : spec.id === 'gravity_singularity'
              ? 0.35
              : spec.id === 'voltaic_snare'
                ? 0.35
                : spec.aimMode === 'line'
                  ? 0.12
                  : 0.18;
      const carWs = wrapTrackS(bestCar.s + bestCar.speed * leadSec);
      const carWx = roadX(carWs) + bestCar.x + bestCar.bumpOffset;
      const carWy = openWorldGroundY(carWx, carWs);
      const origin = world.worldAbsToVfxLocal(pose.wx, pose.wy, pose.ws, _vfxOriginTmp).clone();
      origin.y = world.getVfxGroundY(origin.x, origin.z) + 1.05;
      const target = world.worldAbsToVfxLocal(carWx, carWy, carWs, _vfxTargetTmp).clone();
      target.y = world.getVfxGroundY(target.x, target.z);
      const castParams = abilitySystem.castLocal(
        id,
        origin,
        target,
        mqtt.clientId,
        player.state.name
      );
      if (!castParams) return { ok: false, id };
      return {
        ok: true,
        id,
        origin: world.vfxLocalToWorldAbs(castParams.origin),
        target: world.vfxLocalToWorldAbs(castParams.target),
      };
    }

    const fallbackDist = spec.aimMode === 'line' ? spec.range * 0.85 : Math.min(14, spec.range * 0.65);
    const ok = castLocalAbility(id, {
      forceAheadDist: fallbackDist,
      resetCooldown: true,
      ignoreNitroCost: true,
    });
    const resolved = getAimTargetVfx(id, fallbackDist);
    return {
      ok,
      id,
      origin: world.vfxLocalToWorldAbs(resolved.origin),
      target: world.vfxLocalToWorldAbs(resolved.target),
    };
  },
  getLocalPlayerState() {
    const pose = onFoot.state.active
      ? {
          wx: onFoot.state.wx,
          wy: onFoot.state.wy,
          ws: onFoot.state.ws,
          vx: onFoot.state.vx,
          vy: onFoot.state.vy,
          vs: onFoot.state.vs,
          speed: onFoot.state.moveSpeed,
        }
      : {
          ...player.getWorldPose(),
          vx: player.state.vx,
          vy: 0,
          vs: player.state.speed,
          speed: player.state.speed,
        };
    return {
      onFoot: onFoot.state.active,
      freeRoam: Boolean(player.state.freeRoam),
      hp: player.state.hp,
      maxHp: player.getMaxHp(),
      wx: Number(pose.wx.toFixed(3)),
      wy: Number(pose.wy.toFixed(3)),
      ws: Number(pose.ws.toFixed(3)),
      vx: Number(pose.vx.toFixed(3)),
      vy: Number(pose.vy.toFixed(3)),
      vs: Number(pose.vs.toFixed(3)),
      speed: Number(pose.speed.toFixed(3)),
      knockStunTimer: Number(onFoot.state.knockStunTimer.toFixed(3)),
    };
  },
};

// Deterministic E2E Verification & Diagnostic Handle for GLSL VFX + Relic: Last Stand
(
  window as unknown as {
    __vibeVfx?: {
      castSkill: (
        id: AbilityId,
        opts?: { resetCooldown?: boolean; distance?: number; ignoreNitroCost?: boolean }
      ) => boolean;
      armSkill: (id: AbilityId) => boolean;
      disarm: () => void;
      startRelic: () => RelicStateSnapshot;
      stopRelic: () => void;
      triggerUpgradeModal: () => void;
      applyUpgrade: (id: string) => boolean;
      getRelicWorldPos: () => { wx: number; wy: number; ws: number; lateralFromRoad: number } | null;
      setQuality: (q: QualityLevel) => void;
      setSkillMode: (enabled: boolean) => void;
      getState: () => {
        selectedAbility: AbilityId;
        armedAbility: AbilityId | null;
        skillModeEnabled: boolean;
        activeAbilities: number;
        quality: QualityLevel;
        modalOpen: boolean;
        subsystems: ReturnType<WorldRenderer['getVfxSubsystemStatus']>;
        vfxStats: ReturnType<WorldRenderer['getVfxStats']>;
        relic: RelicStateSnapshot;
      };
    };
  }
).__vibeVfx = {
  castSkill(
    id: AbilityId,
    opts?: { resetCooldown?: boolean; distance?: number; ignoreNitroCost?: boolean }
  ) {
    return castLocalAbility(id, {
      resetCooldown: opts?.resetCooldown ?? true,
      forceAheadDist: opts?.distance ?? 14,
      ignoreNitroCost: opts?.ignoreNitroCost ?? true,
    });
  },
  armSkill(id: AbilityId) {
    abilitySystem.resetCooldowns();
    abilitySystem.armAbility(id);
    aimRevealTimer = 0.25;
    vfxHud.setSelectedAbility(id);
    vfxHud.setArmed(abilitySystem.getArmedAbility() === id);
    syncHudState();
    return abilitySystem.getArmedAbility() === id;
  },
  disarm() {
    abilitySystem.disarm();
    world.hideAimPreview();
    vfxHud.setArmed(false);
    syncHudState();
  },
  startRelic() {
    if (!relicManager.isActive()) {
      startRelicMode();
    }
    return relicManager.getSnapshot();
  },
  stopRelic() {
    stopRelicMode();
  },
  triggerUpgradeModal() {
    if (relicManager.isActive()) {
      relicManager.forceUpgradePhase();
    } else {
      const snap = relicManager.getSnapshot();
      const offers = relicManager.getUpgradeSystem().rollChoices(3, Math.max(1, snap.wave));
      vfxHud.showUpgradeModal(offers, snap.appliedUpgrades);
    }
  },
  applyUpgrade(id: string) {
    const res = relicManager.selectUpgrade(id);
    if (res) return true;
    const direct = relicManager.getUpgradeSystem().applyUpgrade(id);
    if (!direct) return false;
    syncUpgradeModifiersToControllers(direct.modifiers);
    if (direct.instantPlayerHealFull) {
      player.state.hp = player.getMaxHp();
    }
    return true;
  },
  getRelicWorldPos() {
    if (!relicManager.isActive()) return null;
    const abs = world.vfxLocalToWorldAbs(relicManager.getRelicPosition());
    return {
      wx: Math.round(abs.wx * 100) / 100,
      wy: Math.round(abs.wy * 100) / 100,
      ws: Math.round(wrapTrackS(abs.ws) * 100) / 100,
      lateralFromRoad: Math.round((abs.wx - roadX(abs.ws)) * 100) / 100,
    };
  },
  setQuality(q: QualityLevel) {
    world.setVfxQuality(q);
    vfxHud.setQuality(q);
  },
  setSkillMode(enabled: boolean) {
    skillModeEnabled = enabled;
    vfxHud.setSkillModeEnabled(enabled);
    hud.setBuildHotbarSkillFocus(onFoot.state.active && enabled);
    syncHudState();
  },
  getState() {
    return {
      selectedAbility: abilitySystem.getSelectedAbility(),
      armedAbility: abilitySystem.getArmedAbility(),
      skillModeEnabled,
      activeAbilities: abilitySystem.getActiveCount(),
      quality: world.getVfxQuality(),
      modalOpen: vfxHud.isModalOpen(),
      subsystems: world.getVfxSubsystemStatus(),
      vfxStats: world.getVfxStats(abilitySystem.getActiveCount()),
      relic: relicManager.getSnapshot(),
    };
  },
};

// Read-only HUD Layout & Contextual State Inspection Hook (Spec §5)
(
  window as unknown as {
    __VIBE_MOTO_HUD__?: {
      getState: () => {
        tier: LayoutTier;
        pointer: PointerMode;
        mode: HudMode;
        combat: HudCombatState;
        drawer: HudDrawerState;
        skillTray: HudSkillTrayState;
        modal: HudModalId;
        viewport: { width: number; height: number };
      };
    };
  }
).__VIBE_MOTO_HUD__ = {
  getState: () => {
    const ls = layoutManager.refresh();
    syncHudState();
    const st = computeHudState();
    return {
      tier: ls.tier,
      pointer: ls.pointer,
      mode: st.mode,
      combat: st.combat,
      drawer: st.drawer,
      skillTray: st.skillTray,
      modal: st.modal,
      viewport: { width: ls.width, height: ls.height },
    };
  },
};

const TRAFFIC_KIND_NAMES = ['sedan', 'muscle', 'pickup', 'police', 'truck'] as const;

function buildSyncDiagnosticsSnapshot() {
  const originS = wrapTrackS(onFoot.state.active ? onFoot.state.ws : player.state.s);
  const nowUtcSec = Date.now() * 0.001;
  if (isPageHidden || currentTraffic.length === 0) {
    currentTraffic = traffic.update(originS, nowUtcSec, 0);
  }
  if (isPageHidden || currentAnimals.length === 0) {
    currentAnimals = animals.update(
      0,
      originS,
      player.state.x,
      player.state.y,
      0,
      true,
      true,
      false,
      animalCallbacks,
      nowUtcSec
    );
  }
  const remoteList = mqtt.getRemoteRiders();
  const remoteRiders = remoteList.map((r) => ({
    id: r.id,
    name: r.name,
    s: Math.round(r.s * 100) / 100,
    x: Math.round(r.x * 100) / 100,
    y: Math.round(r.y * 100) / 100,
    speed: Math.round(r.speed * 100) / 100,
    hp: r.hp,
    freeRoam: Boolean(r.freeRoam),
    onFoot: Boolean(r.onFoot),
    worldX: r.worldX !== undefined ? Math.round(r.worldX * 100) / 100 : undefined,
    worldY: r.worldY !== undefined ? Math.round(r.worldY * 100) / 100 : undefined,
    worldS: r.worldS !== undefined ? Math.round(r.worldS * 100) / 100 : undefined,
    heading: r.heading !== undefined ? Math.round(r.heading * 1000) / 1000 : undefined,
    footWx: r.footWx !== undefined ? Math.round(r.footWx * 100) / 100 : undefined,
    footWy: r.footWy !== undefined ? Math.round(r.footWy * 100) / 100 : undefined,
    footWs: r.footWs !== undefined ? Math.round(r.footWs * 100) / 100 : undefined,
    footYaw: r.footYaw !== undefined ? Math.round(r.footYaw * 1000) / 1000 : undefined,
  }));

  const sortedTraffic = currentTraffic
    .slice()
    .sort((a, b) => {
      const da = signedTrackDelta(a.s, originS);
      const db = signedTrackDelta(b.s, originS);
      const aAhead = da >= 0 ? 0 : 1;
      const bAhead = db >= 0 ? 0 : 1;
      if (aAhead !== bAhead) return aAhead - bAhead;
      return Math.abs(da) - Math.abs(db) || a.id - b.id;
    });
  const trafficSample = sortedTraffic.slice(0, 3).map((c) => ({
    id: c.id,
    s: Math.round(c.s * 100) / 100,
    x: Math.round(c.x * 100) / 100,
    kind: TRAFFIC_KIND_NAMES[c.type] ?? 'sedan',
  }));

  const activeAnimals = currentAnimals
    .filter((a) => a.active)
    .sort((a, b) => {
      const da = signedTrackDelta(a.s, originS);
      const db = signedTrackDelta(b.s, originS);
      const aAhead = da >= 0 ? 0 : 1;
      const bAhead = db >= 0 ? 0 : 1;
      if (aAhead !== bAhead) return aAhead - bAhead;
      return Math.abs(da) - Math.abs(db) || a.id - b.id;
    });
  const animalSample = activeAnimals.slice(0, 3).map((a) => ({
    id: a.id,
    s: Math.round(a.s * 100) / 100,
    x: Math.round(a.x * 100) / 100,
    species: a.species,
  }));

  const relicSnap = relicManager.getSnapshot();
  const relicState = {
    active: relicSnap.active,
    phase: relicSnap.phase,
    wave: relicSnap.wave,
    relicHp: relicSnap.relicHp,
    relicMaxHp: relicSnap.relicMaxHp,
    enemiesAlive: relicSnap.enemiesAlive,
    coopRole: relicSnap.coopRole,
    coopRunId: relicSnap.coopRunId,
    coopHostName: relicSnap.coopHostName,
    coopPlayerCount: relicSnap.coopPlayerCount,
    pendingInviteRunId: pendingCoopInvite?.runId ?? null,
  };

  const bikePose = player.getWorldPose();
  const localPose = {
    s: Math.round(player.state.s * 100) / 100,
    x: Math.round(player.state.x * 100) / 100,
    y: Math.round(player.state.y * 100) / 100,
    speed: Math.round(player.state.speed * 100) / 100,
    lean: Math.round(player.state.lean * 1000) / 1000,
    hp: Math.round(player.state.hp * 100) / 100,
    maxHp: player.getMaxHp(),
    nitro: Math.round(player.state.nitro * 100) / 100,
    attackSide: player.state.attackSide,
    attackPhase: Math.round(player.state.attackPhase * 1000) / 1000,
    speedMul: player.getSpeedMultiplier(),
    onFootSpeedMul: onFoot.getSpeedMultiplier(),
    crashed: Boolean(player.state.crashed),
    nitroActive: Boolean(player.state.nitroActive),
    cameraFov: Math.round(world.getCameraFov() * 100) / 100,
    freeRoam: Boolean(player.state.freeRoam),
    onFoot: onFoot.state.active,
    grounded: onFoot.state.active ? Boolean(onFoot.state.grounded) : player.state.y <= 0.16,
    vy: Math.round((onFoot.state.active ? onFoot.state.vy : 0) * 100) / 100,
    wx: Math.round((onFoot.state.active ? onFoot.state.wx : bikePose.wx) * 100) / 100,
    wy: Math.round((onFoot.state.active ? onFoot.state.wy : bikePose.wy) * 100) / 100,
    ws: Math.round(wrapTrackS(onFoot.state.active ? onFoot.state.ws : bikePose.ws) * 100) / 100,
    yaw: Math.round((onFoot.state.active ? onFoot.state.yaw : bikePose.yaw) * 1000) / 1000,
    parkedBike: onFoot.state.active
      ? {
          wx: Math.round((player.state.worldX ?? onFoot.state.parkedBike.wx) * 100) / 100,
          wy: Math.round((player.state.worldY ?? onFoot.state.parkedBike.wy) * 100) / 100,
          ws: Math.round(wrapTrackS(player.state.worldS ?? onFoot.state.parkedBike.ws) * 100) / 100,
          heading: Math.round((player.state.heading ?? onFoot.state.parkedBike.yaw) * 1000) / 1000,
        }
      : null,
  };

  return {
    room: mqtt.displayRoom,
    clientId: mqtt.clientId,
    connectionStatus: mqtt.getStatus(),
    weather: weather.getWeather(),
    remoteRidersCount: remoteRiders.length,
    remoteRiders,
    trafficSample,
    animalSample,
    relicState,
    localPose,
  };
}

// E2E Multi-Client Sync Inspection & Verification Handle
(window as unknown as { __vibeSync?: Record<string, unknown> }).__vibeSync = {
  get room() {
    return mqtt.displayRoom;
  },
  get clientId() {
    return mqtt.clientId;
  },
  get connectionStatus() {
    return mqtt.getStatus();
  },
  get weather() {
    return weather.getWeather();
  },
  get remoteRidersCount() {
    return mqtt.getRemoteRiders().length;
  },
  get remoteRiders() {
    return buildSyncDiagnosticsSnapshot().remoteRiders;
  },
  get trafficSample() {
    return buildSyncDiagnosticsSnapshot().trafficSample;
  },
  get animalSample() {
    return buildSyncDiagnosticsSnapshot().animalSample;
  },
  get relicState() {
    return buildSyncDiagnosticsSnapshot().relicState;
  },
  get localPose() {
    return buildSyncDiagnosticsSnapshot().localPose;
  },
  getState() {
    return buildSyncDiagnosticsSnapshot();
  },
  snapshot() {
    return buildSyncDiagnosticsSnapshot();
  },
  cycleWeather(): WeatherId {
    return triggerLocalWeatherChange();
  },
  injectPeerWeatherSync(
    nextWeather: WeatherId,
    durationMs = weather.getManualHoldMs(),
    ts = Date.now(),
    fromName = 'PEER'
  ): WeatherId {
    handleIncomingWeatherEventRef?.({
      t: 'weather_sync',
      from: 'peer_injected',
      fromName,
      weather: nextWeather,
      durationMs,
      ts,
    });
    return weather.getWeather();
  },
  async joinRoom(slug: string, password = '', title = ''): Promise<RoomJoinResult> {
    return joinGameRoom(slug, password, title, false);
  },
};

function syncPerfViewportMetrics(): void {
  const m = world.getViewportMetrics();
  const p = world.getPerfState();
  perfSnapshot.qualityTier = p.qualityTier;
  perfSnapshot.effectiveDpr = p.effectiveDpr;
  perfSnapshot.cssW = m.cssW;
  perfSnapshot.cssH = m.cssH;
  perfSnapshot.bufW = m.bufW;
  perfSnapshot.bufH = m.bufH;
  perfSnapshot.camAspect = m.camAspect;
  perfSnapshot.aspectDiff = m.aspectDiff;
}
syncPerfViewportMetrics();

let prevPerfMs = performance.now();
let perfWindowStartMs = prevPerfMs;
let perfFrameCount = 0;
const INITIAL_SPAWN_S = player.state.s;
const trafficHazardsBuf: TrafficHazardTarget[] = [];
const nearbyRideObsBuf: StaticObstacle[] = [];
const nearbyFootObsBuf: StaticObstacle[] = [];

const onboardingTelemetryBuf: OnboardingTelemetry = {
  speed: 0,
  traveledM: 0,
  steeringOrThrottle: false,
  meleeAttackCount: 0,
  jumpOrWheelieCount: 0,
  skillCastCount: 0,
  nitroOrItemCount: 0,
  onFoot: false,
  blockPlacedCount: 0,
  worldMapOpen: false,
  worldMapOpenCount: 0,
  shopOpen: false,
  shopOpenCount: 0,
  uiModalOpen: false,
  relicActive: false,
  crashed: false,
};

function stepOnboardingGuide(nowMs: number): void {
  if (!onboardingGuide) return;

  // Auto-start once for first-time players right after #vm-boot-loader is fully dismissed
  if (!onboardingAutoStarted) {
    const bootEl = document.getElementById('vm-boot-loader');
    const bootDone =
      bootEl === null &&
      (window.__VMOTO_BOOT__ === undefined || window.__VMOTO_BOOT__.done === true);
    if (bootDone) {
      if (onboardingBootDoneAtMs === null) {
        onboardingBootDoneAtMs = nowMs;
      }
      if (nowMs - onboardingBootDoneAtMs >= 220) {
        onboardingAutoStarted = true;
        if (!onboardingGuide.isActive()) {
          onboardingGuide.start(false);
        }
      }
    }
  }

  // Rising-edge detection across keyboard, mouse, and touch inputs
  const attackActive = player.state.attackSide !== 0;
  if (attackActive && !prevGuideAttackActive) {
    guideMeleeCount++;
  }
  prevGuideAttackActive = attackActive;

  const jumpWheelieActive =
    inputState.wheelie ||
    player.state.wheelie > 0.08 ||
    player.state.y > 0.18 ||
    (onFoot.state.active && (footInputBuf.jump || !onFoot.state.grounded));
  if (jumpWheelieActive && !prevGuideJumpWheelieActive) {
    guideJumpWheelieCount++;
  }
  prevGuideJumpWheelieActive = jumpWheelieActive;

  const nitroActive = Boolean(player.state.nitroActive || inputState.nitro);
  if (nitroActive && !prevGuideNitroActive) {
    guideNitroOrItemCount++;
  }
  prevGuideNitroActive = nitroActive;

  const mapOpen = Boolean(worldMapModal?.isOpen());
  if (mapOpen && !prevGuideWorldMapOpen) {
    guideWorldMapOpenCount++;
  }
  prevGuideWorldMapOpen = mapOpen;

  const shopOpen = Boolean(economyModal?.isOpen());
  if (shopOpen && !prevGuideShopOpen) {
    guideShopOpenCount++;
  }
  prevGuideShopOpen = shopOpen;

  if (!onboardingGuide.isActive()) return;

  const uiModalOpen = isUiBlockingGameplay();
  // Exclude touch auto-throttle (`inputState.throttle`) so Step 1 requires explicit player input on mobile
  const steeringOrThrottle =
    !uiModalOpen &&
    (inputState.left ||
      inputState.right ||
      Math.abs(inputState.analogSteer ?? 0) > 0.08 ||
      touchState.left ||
      touchState.right ||
      (touchState.analogSteer !== null && Math.abs(touchState.analogSteer) > 0.08) ||
      pressedKeys.has('KeyW') ||
      pressedKeys.has('ArrowUp') ||
      pressedKeys.has('KeyA') ||
      pressedKeys.has('ArrowLeft') ||
      pressedKeys.has('KeyD') ||
      pressedKeys.has('ArrowRight'));

  onboardingTelemetryBuf.speed = onFoot.state.active
    ? onFoot.state.moveSpeed
    : Math.abs(player.state.speed);
  onboardingTelemetryBuf.traveledM = Math.max(0, player.state.s - INITIAL_SPAWN_S);
  onboardingTelemetryBuf.steeringOrThrottle = steeringOrThrottle;
  onboardingTelemetryBuf.meleeAttackCount = guideMeleeCount;
  onboardingTelemetryBuf.jumpOrWheelieCount = guideJumpWheelieCount;
  onboardingTelemetryBuf.skillCastCount = guideSkillCastCount;
  onboardingTelemetryBuf.nitroOrItemCount = guideNitroOrItemCount;
  onboardingTelemetryBuf.onFoot = onFoot.state.active;
  onboardingTelemetryBuf.blockPlacedCount = guideBlockPlacedCount;
  onboardingTelemetryBuf.worldMapOpen = mapOpen;
  onboardingTelemetryBuf.worldMapOpenCount = guideWorldMapOpenCount;
  onboardingTelemetryBuf.shopOpen = shopOpen;
  onboardingTelemetryBuf.shopOpenCount = guideShopOpenCount;
  onboardingTelemetryBuf.uiModalOpen = uiModalOpen;
  onboardingTelemetryBuf.relicActive = relicManager.isActive();
  onboardingTelemetryBuf.crashed = player.state.crashed;

  onboardingGuide.update(onboardingTelemetryBuf, nowMs);
}
let currentTraffic = traffic.update(player.state.s, Date.now() / 1000, 0);
let currentBots: RiderRenderState[] = [];
let currentAnimals: readonly CrossingAnimal[] = [];
let rafId: number | null = null;
let bgHeartbeatId: number | null = null;
let isPageHidden = document.hidden;

function stopBackgroundHeartbeat(): void {
  if (bgHeartbeatId !== null) {
    window.clearInterval(bgHeartbeatId);
    bgHeartbeatId = null;
  }
}

function startBackgroundHeartbeat(): void {
  if (bgHeartbeatId !== null) return;
  bgHeartbeatId = window.setInterval(() => {
    mqtt.tick(player.state, performance.now(), 0.05);
  }, 1000);
}

function scheduleNextFrame(): void {
  if (!isPageHidden && rafId === null) {
    rafId = window.requestAnimationFrame(frame);
  }
}

document.addEventListener('visibilitychange', () => {
  isPageHidden = document.hidden;
  if (isPageHidden || document.visibilityState === 'hidden') {
    saveCurrentSessionState();
  }
  if (isPageHidden) {
    clearHeldInputs();
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    audio.setBackgroundPaused(true);
    startBackgroundHeartbeat();
  } else {
    stopBackgroundHeartbeat();
    audio.setBackgroundPaused(false);
    prevPerfMs = performance.now();
    perfWindowStartMs = prevPerfMs;
    perfFrameCount = 0;
    simulationClock.reset();
    motionInterpolation.reset();
    scheduleNextFrame();
  }
});

function syncRiderLists(remoteRiders: readonly RiderRenderState[]): void {
  combatTargets.length = 0;
  for (const rider of remoteRiders) combatTargets.push(rider);
  for (const bot of currentBots) combatTargets.push(bot);
  allRiders.length = 0;
  allRiders.push(player.state, ...combatTargets);
}

const renderRiders: RiderRenderState[] = [];
let avatarsPrepared = false;
let abilitiesWarmed = false;
let warmupTurn = 0;

function stepBootWarmup(): void {
  if (!bootLoader.isLoading()) return;
  if (!abilitiesWarmed && (avatarsPrepared || warmupTurn++ % 2 === 0)) {
    abilitiesWarmed = abilitySystem.warmupFrame(world.precompileVfx);
  } else if (!avatarsPrepared) {
    avatarsPrepared = world.warmupFrame(player.state.avatarIdx);
  }
  if (avatarsPrepared && abilitiesWarmed) bootLoader.reportSceneWarmed();
}

function stepSimulation(
  nowUtcSec: number,
  timeSec: number,
  remoteRiders: readonly RiderRenderState[],
  nearbyRealCount: number,
  solo: boolean
): void {
  const dt = FIXED_STEP_SEC;
  syncLocalOnFootToPlayerState();
  motionInterpolation.capture(player.state, onFoot.state, currentBots, currentTraffic);
  if (combatFeel.consumeHitstop(solo)) return;
  // Lane phases and crossing schedules use the same UTC clock on every client.
  const hpBefore = player.state.hp;
  const cuesBefore = localDamageCueCount;
  syncInputState();
  const simOriginS = onFoot.state.active ? onFoot.state.ws : player.state.s;

  // Collect pedestrian & slow-rider hazards for natural highway car horns & caution braking
  trafficHazardsBuf.length = 0;
  if (onFoot.state.active) {
    trafficHazardsBuf.push({
      wx: onFoot.state.wx,
      ws: onFoot.state.ws,
      isLocal: true,
      speed: onFoot.state.moveSpeed,
    });
  } else if (!player.state.crashed && Math.abs(player.state.speed) < 6.0) {
    const pPose = player.getWorldPose();
    trafficHazardsBuf.push({
      wx: pPose.wx,
      ws: pPose.ws,
      isLocal: true,
      speed: Math.abs(player.state.speed),
    });
  }
  for (let i = 0; i < currentBots.length; i++) {
    const b = currentBots[i];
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

  currentTraffic = traffic.update(
    simOriginS,
    nowUtcSec,
    dt,
    voxels,
    handleVehicleVoxelImpact,
    trafficHazardsBuf,
    handleTrafficCarHorn
  );
  currentBots = ai.update(
    dt,
    player.state,
    currentTraffic,
    nearbyRealCount,
    handleBotHitPlayer,
    items.visuals.crates,
    voxels,
    handleVehicleVoxelImpact,
    aiOpenWorldCtx,
    solo
  );

  syncRiderLists(remoteRiders);

  if (!onFoot.state.active && player.state.freeRoam) {
    const bikePose = player.getWorldPose();
    collectNearbyStaticObstacles(bikePose.wx, bikePose.ws, 24, nearbyRideObsBuf);
  } else {
    nearbyRideObsBuf.length = 0;
  }

  player.update(
    dt,
    combatTargets,
    currentTraffic,
    playerCallbacks,
    traffic.getFallenCargo(),
    weather.physics,
    voxels,
    nearbyRideObsBuf,
    solo
  );

  // Step Minecraft-style On-Foot movement & raycasting when dismounted
  if (onFoot.state.active) {
    const blocked = isUiBlockingGameplay();
    const keyFwd =
      (pressedKeys.has('KeyW') ? 1 : 0) - (pressedKeys.has('KeyS') ? 1 : 0);
    const keyStrafe =
      (pressedKeys.has('KeyD') ? 1 : 0) - (pressedKeys.has('KeyA') ? 1 : 0);
    const keyTurnYaw =
      ((pressedKeys.has('ArrowLeft') ? 1 : 0) - (pressedKeys.has('ArrowRight') ? 1 : 0)) *
      2.15 *
      dt;
    const keyTurnPitch =
      ((pressedKeys.has('ArrowUp') ? 1 : 0) - (pressedKeys.has('ArrowDown') ? 1 : 0)) *
      1.65 *
      dt;

    footInputBuf.forward = blocked
      ? 0
      : keyFwd !== 0
        ? keyFwd
        : footTouchState.forward;
    footInputBuf.strafe = blocked
      ? 0
      : keyStrafe !== 0
        ? keyStrafe
        : footTouchState.strafe;
    footInputBuf.jump = !blocked && (pressedKeys.has('Space') || footTouchState.jump || mobileJumpHoldSec > 0);
    footInputBuf.jumpPressed = !blocked && (pendingFootJump || mobileJumpPressedPulse);
    pendingFootJump = mobileJumpPressedPulse = false;
    mobileJumpHoldSec = Math.max(0, mobileJumpHoldSec - dt);
    footInputBuf.sprint =
      !blocked &&
      (pressedKeys.has('ShiftLeft') || pressedKeys.has('ShiftRight') || footTouchState.sprint);
    footInputBuf.lookYawDelta = blocked ? 0 : pendingLookYaw + keyTurnYaw;
    footInputBuf.lookPitchDelta = blocked ? 0 : pendingLookPitch + keyTurnPitch;
    pendingLookYaw = 0;
    pendingLookPitch = 0;

    collectNearbyStaticObstacles(onFoot.state.wx, onFoot.state.ws, 18, nearbyFootObsBuf);
    onFoot.update(
      dt,
      footInputBuf,
      voxels,
      {
        onFootstep: (sprinting, surface) => audio.playFootstep(sprinting, surface),
        onJump: (sprinting) => audio.playJump(sprinting),
        onLand: (impactSpeed, surface) =>
          audio.playLand(impactSpeed, surface, getLocalVoiceAvatarIdx()),
      },
      {
        trafficCars: traffic.getCars(),
        otherRiders: combatTargets,
        staticObstacles: nearbyFootObsBuf,
        onHitByCar: handleLocalFootHitByCar,
      }
    );
    stepFootMelee(dt, blocked);
  } else {
    pendingLookYaw = pendingLookPitch = 0;
    pendingFootJump = false;
    footMeleeBuffer = footMeleeContact = onFootMeleeCooldown = 0;
  }
  syncLocalOnFootToPlayerState();

  // Crossing village animals on the Chinese National Highway (only hit when riding on road)
  currentAnimals = animals.update(
    dt,
    player.state.s,
    player.state.x,
    player.state.y,
    player.state.speed,
    player.state.crashed || Boolean(player.state.freeRoam) || onFoot.state.active,
    player.state.invulnTimer > 0,
    player.state.turboShieldTimer > 0,
    animalCallbacks,
    nowUtcSec
  );

  // Chinese Gas Station ("中国加油") drive-by right-shoulder nitro bonus (+25% N2O, 12s cooldown)
  if (gasRefillCooldown > 0) {
    gasRefillCooldown = Math.max(0, gasRefillCooldown - dt);
  } else if (!player.state.crashed && player.state.x > 5.2) {
    for (let i = 0; i < GAS_STATION_STOPS.length; i++) {
      if (Math.abs(signedTrackDelta(GAS_STATION_STOPS[i], player.state.s)) < 12.0) {
        gasRefillCooldown = 12.0;
        player.state.nitro = Math.min(100, player.state.nitro + 25);
        audio.playFuelChime();
        playPickupChain();
        spawnParticlePreset('nitro', player.state.s, player.state.x, 0.7, player.state.speed * 0.4);
        hud.showToast(t('fuelToast'), 'cyan', 'fuel');
        hud.pushBroadcast(t('fuelFeed', { name: player.state.name }), 'cyan', 'fuel');
        break;
      }
    }
  }

  // Detect lap completion across 2400m cyclic circuit
  const curLap = getLapNumber(player.state.s);
  if (curLap > lastLap) {
    lastLap = curLap;
    audio.playLapComplete();
    const lapLabel = t('lapToast', { lap: curLap });
    hud.showToast(`${lapLabel} +200 金币`, 'gold', 'flag');
    hud.pushBroadcast(`${player.state.name} ${lapLabel}`, 'gold', 'flag');
    awardRaceCoins('lap', 200);
  }

  items.update(dt, player.state, combatTargets, allRiders, itemCallbacks, currentTraffic);
  const outcome = streetPursuit.update(dt, player.state);
  if (streetPursuit.dragDirection) {
    player.applyPoliceDrag(dt * 0.48, streetPursuit.dragDirection * 4.5);
  }
  if (outcome === 'escaped') {
    audio.playLapComplete();
    hud.showToast(t('pursuitEscaped'), 'cyan', 'item_police');
  } else if (outcome) {
    if (outcome === 'busted') player.state.speed = Math.min(player.state.speed, 11);
    items.clearPoliceCounterTargets();
    hud.showToast(t(outcome === 'busted' ? 'pursuitBusted' : 'pursuitCrash'), 'red', 'item_police');
  }

  const vfxPose = getLocalPoseForVfx();
  if (
    !relicManager.isActive() &&
    world.getVfxAnchorDistance(vfxPose.wx, vfxPose.ws) > 450
  ) {
    world.recenterVfxAnchor(vfxPose.wx, vfxPose.wy, vfxPose.ws);
    damageNumbers.clear();
  }
  abilitySystem.update(dt, timeSec);
  const playerVfxPos = world.worldAbsToVfxLocal(vfxPose.wx, vfxPose.wy, vfxPose.ws, _vfxOriginTmp);
  _vfxCamTmp.copy(world.getVfxCamera().position).sub(world.vfxWorldRoot.position);
  relicManager.update(
    dt,
    timeSec,
    playerVfxPos,
    !player.state.crashed && player.state.hp > 0,
    (vx, vz) => world.getVfxGroundY(vx, vz),
    _vfxCamTmp
  );

  resourceNodes.update(dt, vfxPose.wx, vfxPose.ws);
  if (solo && hpBefore > 0 && player.state.hp <= 0) relicManager.recordSoloPlayerKo();
  // Ambient collision damage written directly by driving physics has no attacker event.
  if (player.state.hp < hpBefore && cuesBefore === localDamageCueCount) {
    showLocalDamageDirection(-vfxPose.fwdX, vfxPose.fwdZ, player.state.crashed);
  }
}

function frame(nowPerfMs: number): void {
  rafId = null;
  if (isPageHidden) return;
  scheduleNextFrame();

  const rawDt = (nowPerfMs - prevPerfMs) / 1000;
  prevPerfMs = nowPerfMs;
  const dt = rawDt > 0.05 ? 0.05 : rawDt < 0.0001 ? 0.0001 : rawDt;
  const timeSec = nowPerfMs / 1000;
  stepBootWarmup();

  // 1. Advance smooth remote rider snapshot interpolation before local combat/AI queries
  mqtt.stepRemote(nowPerfMs, dt);
  const remoteRiders = mqtt.getRemoteRiders();

  const onlineCount = mqtt.getOnlineCount();
  const status = mqtt.getStatus();
  if (onlineCount !== lastOnlineCount || status !== lastConnStatus) {
    lastOnlineCount = onlineCount;
    lastConnStatus = status;
    hud.setConnectionStatus(status, onlineCount);
  }

  let nearbyRealCount = 0;
  for (let i = 0; i < remoteRiders.length; i++) {
    if (Math.abs(signedTrackDelta(remoteRiders[i].s, player.state.s)) < NEARBY_REAL_RANGE_M) {
      nearbyRealCount++;
    }
  }

  const nowUtcMs = Date.now();
  weather.update(dt, weatherCallbacks, nowUtcMs);
  combatFeel.update(Math.max(0, rawDt));

  const solo = canUseSoloCombatFeel();
  simulationClock.advance(rawDt, solo && hud.isWeaponWheelOpen() ? WEAPON_WHEEL_TIME_SCALE : 1);
  while (simulationClock.takeStep()) {
    const remaining = simulationClock.pendingSeconds;
    stepSimulation(nowUtcMs * 0.001 - remaining, timeSec - remaining, remoteRiders, nearbyRealCount, solo);
  }
  syncLocalOnFootToPlayerState();
  syncRiderLists(remoteRiders);
  mqtt.publishLocal(player.state, nowPerfMs);
  if (sessionPersistenceReady && nowPerfMs - lastSessionAutosaveMs >= 1500) saveCurrentSessionState();

  // Interactive New Player Onboarding Guide (auto-starts after boot loader dismissal)
  stepOnboardingGuide(nowPerfMs);

  // Blueprint placement stays batched per paint; the world objects tick at 60 Hz.
  stepPendingBuildQueue();
  const curPose = onFoot.state.active
    ? { wx: onFoot.state.wx, wy: onFoot.state.wy, ws: onFoot.state.ws, yaw: onFoot.state.yaw }
    : player.getWorldPose();
  serverClient.sendPlayerPosition(curPose.wx, curPose.wy, curPose.ws, onFoot.state.active);

  // Active Navigation Waypoint distance, relative compass angle & arrival detection
  if (navTarget) {
    const dx = navTarget.wx - curPose.wx;
    const ds = signedTrackDelta(navTarget.ws, curPose.ws);
    const dist = Math.hypot(dx, ds);
    if (dist < 8.5) {
      const arrivedName = navTarget.name;
      navTarget = null;
      hud.setNavigationHud(null);
      audio.playFuelChime();
      hud.showToast(t('navArrivedToast', { label: arrivedName }), 'gold', 'flag');
    } else {
      const fwdX = -Math.sin(curPose.yaw);
      const fwdS = Math.cos(curPose.yaw);
      const rightX = Math.cos(curPose.yaw);
      const rightS = Math.sin(curPose.yaw);
      const dotFwd = dx * fwdX + ds * fwdS;
      const dotRight = dx * rightX + ds * rightS;
      hud.setNavigationHud({
        name: navTarget.name,
        distanceM: dist,
        relativeAngleRad: Math.atan2(dotRight, dotFwd),
      });
    }
  }

  // Hide race/track HUD automatically after leaving the highway for 10 continuous seconds
  const isOffTrackNow = Boolean(player.state.freeRoam || onFoot.state.active);
  if (isOffTrackNow) {
    offTrackElapsedSec += dt;
    if (offTrackElapsedSec >= 10.0 && !trackInfoHidden) {
      trackInfoHidden = true;
      hud.setTrackInfoHidden(true);
      hud.showToast(t('offTrackQuietToast'), 'cyan', 'map');
    }
  } else {
    offTrackElapsedSec = 0;
    if (trackInfoHidden) {
      trackInfoHidden = false;
      hud.setTrackInfoHidden(false);
    }
  }

  // Live WorldMapModal, PlayersModal & HUD Minimap refresh
  if (worldMapModal.isOpen() || playersModal.isOpen()) {
    mapUiRefreshAccum += dt;
    if (mapUiRefreshAccum >= 0.16) {
      mapUiRefreshAccum = 0;
      const snap = buildWorldMapSnapshot(remoteRiders);
      if (worldMapModal.isOpen()) worldMapModal.updateData(snap);
      if (playersModal.isOpen()) playersModal.updateData(snap);
    }
    mapNetRefreshAccum += dt;
    if (mapNetRefreshAccum >= 4.0) {
      mapNetRefreshAccum = 0;
      void refreshMapAndIntruders();
    }
  } else {
    mapUiRefreshAccum += dt;
    if (mapUiRefreshAccum >= 0.066) {
      mapUiRefreshAccum = 0;
      const rivalDots: MinimapRivalDot[] = [];
      let nearestGap: number | null = null;
      let nearestAbs = Infinity;
      for (let i = 0; i < currentBots.length; i++) {
        const b = currentBots[i];
        const bWs = wrapTrackS(b.s);
        const bWx = roadX(bWs) + b.x;
        const color =
          b.deliveryRole === 'meituan'
            ? '#ffc300'
            : b.deliveryRole === 'eleme'
              ? '#00a8ff'
              : '#ff6b6b';
        rivalDots.push({ wx: bWx, ws: bWs, color, isDelivery: Boolean(b.deliveryRole) });
        if (!player.state.freeRoam && !onFoot.state.active) {
          const gap = signedTrackDelta(b.s, player.state.s);
          if (Math.abs(gap) < nearestAbs) {
            nearestAbs = Math.abs(gap);
            nearestGap = gap;
          }
        }
      }
      if (!player.state.freeRoam && !onFoot.state.active) {
        for (let i = 0; i < remoteRiders.length; i++) {
          const gap = signedTrackDelta(remoteRiders[i].s, player.state.s);
          if (Math.abs(gap) < nearestAbs) {
            nearestAbs = Math.abs(gap);
            nearestGap = gap;
          }
        }
      }
      minimapHud.update(
        buildWorldMapSnapshot(remoteRiders),
        nowPerfMs,
        rivalDots,
        nearestAbs <= 180 ? nearestGap : null
      );
    }
  }

  // Update live blueprint hologram origin when previewing
  const activeBp = blueprints.getActivePreview();
  if (activeBp) {
    const bpOrigin = getBuildOriginForPlayer();
    blueprints.setPreviewOrigin(bpOrigin.gx, bpOrigin.gy, bpOrigin.gz);
  }

  // Context interact prompt (blueprint stamp > WebSSH computer terminal > nearby resource node)
  if (activeBp) {
    if (lastInteractKind !== 'blueprint' || lastInteractNodeId !== activeBp.id) {
      lastInteractKind = 'blueprint';
      lastInteractNodeId = activeBp.id;
      hud.setInteractPrompt(
        getLang() === 'zh' ? `重建「${activeBp.name}」 [E]` : `REBUILD "${activeBp.name}" [E]`,
        'blueprint'
      );
    }
  } else if (
    onFoot.state.active &&
    onFoot.state.aimHit?.hitType === 'block' &&
    onFoot.state.aimHit.blockType === 10
  ) {
    if (lastInteractKind !== 'computer') {
      lastInteractKind = 'computer';
      lastInteractNodeId = null;
      hud.setInteractPrompt(t('computerPrompt'), 'terminal');
    }
  } else if (isNearArcadeCity(curPose.wx, curPose.ws)) {
    if (lastInteractKind !== 'arcade') {
      lastInteractKind = 'arcade';
      lastInteractNodeId = null;
      hud.setInteractPrompt(t('arcadePrompt'), 'arcade');
    }
  } else {
    const nearNode = resourceNodes.getNearbyNode(curPose.wx, curPose.ws, 5.2);
    if (nearNode && nearNode.cooldown <= 0) {
      if (lastInteractKind !== 'resource' || lastInteractNodeId !== nearNode.id) {
        lastInteractKind = 'resource';
        lastInteractNodeId = nearNode.id;
        const nName = getLang() === 'zh' ? nearNode.zhName : nearNode.enName;
        hud.setInteractPrompt(t('harvestPrompt', { name: nName }), 'harvest');
      }
    } else if (lastInteractKind !== 'none') {
      lastInteractKind = 'none';
      lastInteractNodeId = null;
      hud.setInteractPrompt(null);
    }
  }

  // Smoothly tick shield countdown pill in HUD once per second
  shieldHudTickAccum += dt;
  if (shieldHudTickAccum >= 1.0) {
    shieldHudTickAccum = 0;
    const remShield = getShieldRemainingSeconds(economyState.shieldUntil);
    if (remShield > 0) {
      hud.setEconomyHud(
        economyState.coins,
        remShield,
        economyState.bagCapacity,
        economyState.savedItems.length
      );
    }
  }

  // Periodic roadside building passive income check (auto-payout every 60s when player owns structures)
  buildingIncomeTickAccum += dt;
  if (buildingIncomeTickAccum >= 5.0) {
    buildingIncomeTickAccum = 0;
    const inc = getBuildingIncomeSummary();
    if (inc.ratePerMin > 0 && inc.nextClaimInSec <= 0 && inc.pendingCoins > 0) {
      void handleClaimBuildingIncome(true);
    }
  }

  hud.setStreetPursuit(
    streetPursuit.stars,
    getStreetPursuitCounterSide(WEAPONS[player.state.weapon].reach),
    streetPursuit.nearestM,
    streetPursuit.escapeProgress,
    streetPursuit.catchProgress
  );

  const vfxPose = getLocalPoseForVfx();
  const playerVfxPos = world.worldAbsToVfxLocal(vfxPose.wx, vfxPose.wy, vfxPose.ws, _vfxOriginTmp);
  const armedAbilityId = abilitySystem.getArmedAbility();
  if (radialSkillAimState && !isUiBlockingGameplay()) {
    radialAimRevealTimer += dt;
    const spec = ABILITY_BY_ID[radialSkillAimState.abilityId];
    const mods = relicManager.getModifiers();
    const { origin: aimOrigin, target: aimTarget } = getRadialAimTargetVfx(
      radialSkillAimState.abilityId,
      radialSkillAimState.aim
    );
    world.updateAimPreview(
      spec.aimMode,
      aimOrigin,
      aimTarget,
      spec.radius * mods.radiusMul,
      spec.range,
      spec.accentHex,
      timeSec,
      Math.min(1, radialAimRevealTimer / 0.16),
      !combatFeel.overheated && abilitySystem.canCast(radialSkillAimState.abilityId)
    );
  } else if (armedAbilityId && !isUiBlockingGameplay()) {
    aimRevealTimer += dt;
    const spec = ABILITY_BY_ID[armedAbilityId];
    const mods = relicManager.getModifiers();
    _vfxFwdTmp.set(vfxPose.fwdX, 0, vfxPose.fwdZ);
    const pointerLocked = document.pointerLockElement === canvas;
    const aimTarget = world.raycastVfxGround(
      pointerLocked ? 0 : mouseNdcX,
      pointerLocked ? 0 : mouseNdcY,
      playerVfxPos,
      _vfxFwdTmp,
      spec.range,
      _vfxTargetTmp
    );
    world.updateAimPreview(
      spec.aimMode,
      playerVfxPos,
      aimTarget,
      spec.radius * mods.radiusMul,
      spec.range,
      spec.accentHex,
      timeSec,
      Math.min(1, aimRevealTimer / 0.18),
      !combatFeel.overheated && abilitySystem.canCast(armedAbilityId)
    );
  } else {
    world.hideAimPreview();
  }

  // 5. Engine + weather audio, 3D HD-pixel frame, weather FX & throttled HUD refresh
  audio.updateEngine(
    onFoot.state.active ? 0 : Math.abs(player.state.speed),
    !onFoot.state.active && (player.state.nitroActive || player.state.turboShieldTimer > 0),
    player.state.crashed || onFoot.state.active,
    dt
  );
  audio.updateWeatherAmbience(weather.render.ambienceMode, weather.render.ambienceLevel, dt);
  const hpRatio = player.state.hp / player.getMaxHp();
  const combatVisible = !arcadeCityModal.isHallOpen();
  audio.updateCombatMusic(combatFeel.hitChain, combatVisible ? hpRatio : 1, dt,
    combatVisible && (relicManager.getPhase() === 'fighting' || combatFeel.hitChain > 0));
  world.setLowHealth(hpRatio > 0 ? Math.max(0, 1 - hpRatio / 0.3) : 0);
  vfxHud.setCombatFeedback(combatFeel.hitChain, combatFeel.heat, combatFeel.overheated);
  // The opaque indoor view has its own camera; only the outdoor simulation
  // (not its WebGL pass) needs to stay live while the hall is visible.
  if (!arcadeCityModal.isHallOpen()) {
    const hideVoxelGuide =
      skillModeEnabled ||
      armedAbilityId !== null ||
      radialSkillAimState !== null ||
      abilitySystem.hasLocalActiveAbility();
    const motion = motionInterpolation.sample(player.state, onFoot.state, currentBots, currentTraffic,
      solo && combatFeel.inHitstop ? 1 : simulationClock.alpha);
    renderRiders.length = 0;
    renderRiders.push(motion.local, ...remoteRiders, ...motion.bots);
    world.renderFrame(
      motion.local,
      renderRiders,
      motion.traffic,
      dt,
      timeSec,
      items.visuals,
      traffic.getFallenCargo(),
      currentAnimals,
      weather.render,
      voxels,
      motion.foot,
      resourceNodes.getActiveNodes(),
      blueprints,
      intruderSitesBuf,
      namedBuildingsBuf,
      navTarget,
      hideVoxelGuide,
      streetPursuit.patrols,
      !bootLoader.isLoading()
    );
  }

  // Keep damage numbers expiring even while the outdoor view is covered.
  damageNumbers.update(dt);

  // Sync 10-skill bar cooldowns, dock elevation (above on-foot voxel bar), Relic HUD & perf pill
  vfxHud.setBuildDockOffset(onFoot.state.active);
  hud.setBuildHotbarSkillFocus(onFoot.state.active && skillModeEnabled);
  vfxHud.setSelectedAbility(abilitySystem.getSelectedAbility());
  vfxHud.setArmed(armedAbilityId !== null);
  for (let i = 0; i < ABILITY_SPECS.length; i++) {
    const spec = ABILITY_SPECS[i];
    const rem = abilitySystem.getCooldownRemaining(spec.id);
    const ratio = abilitySystem.getCooldownRatio(spec.id);
    const total = ratio > 0.001 ? rem / ratio : spec.cooldown;
    vfxHud.setAbilityCooldown(spec.id, rem, total);
  }
  if (relicManager.isActive() && timeSec - lastRelicHudSyncSec >= 0.066) {
    lastRelicHudSyncSec = timeSec;
    vfxHud.syncRelicState(relicManager.getSnapshot());
  }
  if (pendingCoopInvite && nowPerfMs - pendingCoopInvite.seenAtMs > 10_000) {
    pendingCoopInvite = null;
    vfxHud.hideCoopInvite();
  }
  if (timeSec - lastVfxStatsSyncSec >= 0.35) {
    lastVfxStatsSyncSec = timeSec;
    vfxHud.updatePerfStats(world.getVfxStats(abilitySystem.getActiveCount()));
  }
  hud.setWeather(weather.render.current, weather.render.lightningFlash);
  hud.setEnragedWarning(ai.isAnyDeliveryEnraged());
  hud.setSniperState(items.getSniperHudState(), items.getSniperCandidates());
  hud.setOpenWorldMode(
    Boolean(player.state.freeRoam || onFoot.state.active),
    onFoot.state.active,
    onFoot.state.selectedBlock,
    onFoot.state.distToBike,
    Boolean(onFoot.state.aimHit)
  );
  syncHudState();
  const showEmoteWheel =
    onFoot.state.active && !isUiBlockingGameplay() && !arcadeCityModal.isHallOpen();
  emoteWheel.setVisible(showEmoteWheel);
  if (showEmoteWheel) {
    emoteWheel.setActiveEmote(world.getLocalActiveEmote());
    emoteWheel.setStanceState(
      onFoot.state.stance,
      onFoot.state.slideTimer > 0,
      onFoot.state.rollTimer > 0
    );
  }
  hud.update(player.state, allRiders, pressedKeys, dt);

  // 6. Lightweight 1Hz read-only perf snapshot for diagnostics
  perfFrameCount++;
  const perfElapsed = nowPerfMs - perfWindowStartMs;
  if (perfElapsed >= 1000) {
    const info = world.renderer.info;
    const renderStats = world.getLastRenderStats();
    perfSnapshot.drawCalls = renderStats.drawCalls;
    perfSnapshot.triangles = renderStats.triangles;
    perfSnapshot.geometries = info.memory.geometries;
    perfSnapshot.textures = info.memory.textures;
    perfSnapshot.fps = Math.round((perfFrameCount * 1000) / perfElapsed);
    syncPerfViewportMetrics();
    perfFrameCount = 0;
    perfWindowStartMs = nowPerfMs;
  }
}

if (isPageHidden) {
  audio.setBackgroundPaused(true);
  startBackgroundHeartbeat();
} else {
  scheduleNextFrame();
}
