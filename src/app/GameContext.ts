import * as THREE from 'three';
import type { EngineEventBus } from '../engine/EventBus';
import type { SystemRegistry } from '../engine/SystemRegistry';
import type { RetroAudio } from '../audio/RetroAudio';
import type { AiOpenWorldContext, AiRivals } from '../game/AiRivals';
import type { AnimalCallbacks, AnimalSystem, CrossingAnimal } from '../game/AnimalSystem';
import type { BlueprintManager } from '../game/BlueprintSystem';
import type { CombatFeel, CombatImpactTier } from '../game/CombatFeel';
import type { SavedCustomAvatar } from '../game/CustomAvatarSystem';
import type { FixedStepClock } from '../game/FixedStepClock';
import type { BikeModId, BuildingIncomeSummary, GarageState } from '../game/GarageSystem';
import type { ItemCallbacks, ItemSystem } from '../game/ItemSystem';
import type { OnFootController, OnFootInput } from '../game/OnFootController';
import type { InputState, ParticleKind, PlayerCallbacks, PlayerPhysics } from '../game/PlayerPhysics';
import type { RenderInterpolation } from '../game/RenderInterpolation';
import type { ResourceNodeManager } from '../game/ResourceNodes';
import type { TrafficSystem } from '../game/TrafficSystem';
import type { BlockType, VoxelVehicleImpact, VoxelWorld } from '../game/VoxelWorld';
import type { WeatherCallbacks, WeatherId, WeatherSystem } from '../game/WeatherSystem';
import type { WorldRenderer } from '../game/WorldRenderer';
import type { getArcadeCityLocation } from '../game/ArcadeCityLandmark';
import type {
  IntruderSiteVisual,
  NamedBuildingVisual,
  NavTargetVisual,
  RiderRenderState,
  TrafficCar,
  WeaponType,
} from '../game/types';
import type {
  CounterSide,
  FootCounterAim,
  PatrolVisual,
  PursuitOffenseKind,
  StreetPursuit,
} from '../gameplay/StreetPursuit';
import type { RelicLastStandManager } from '../gameplay/relic/RelicLastStandManager';
import type {
  ConnectionStatus,
  MqttSync,
  PackSpawnTarget,
  RoomJoinResult,
  WeatherNetEvent,
} from '../net/MqttSync';
import type {
  EconomyState,
  GameAccount,
  GuestMigrationResult,
  IntruderRecord,
  MapMarker,
  MapOnlinePlayer,
  NamedBuilding,
  ServerBlueprint,
  ServerClient,
} from '../net/ServerClient';
import type { AiBuilderModal } from '../ui/AiBuilderModal';
import type { ArcadeCityModal } from '../ui/ArcadeCityModal';
import type { AvatarStudioModal } from '../ui/AvatarStudioModal';
import type { getBootLoader } from '../ui/BootLoader';
import type { DamageNumbers } from '../ui/DamageNumbers';
import type { BlueprintSelectionInfo, EconomyModal } from '../ui/EconomyModal';
import type { EmoteWheel } from '../ui/EmoteWheel';
import type { Hud } from '../ui/Hud';
import type {
  HudCombatState,
  HudDrawerState,
  HudModalId,
  HudMode,
  HudSkillTrayState,
  LayoutManager,
} from '../ui/LayoutManager';
import type { MinimapHud } from '../ui/MinimapHud';
import type { OnboardingGuide } from '../ui/OnboardingGuide';
import type { PlayersModal } from '../ui/PlayersModal';
import type { RadialWheelAim } from '../ui/RadialWheelOverlay';
import type { VfxCombatHud } from '../ui/VfxCombatHud';
import type { WebSshModal } from '../ui/WebSshModal';
import type { WorldMapBuildingCenter, WorldMapModal, WorldMapSnapshot } from '../ui/WorldMapModal';
import type { AbilitySystem } from '../vfx/abilities/AbilitySystem';
import type {
  AbilityId,
  AbilityUpgradeModifiers,
  RelicNetEvent,
  SkillNetEvent,
} from '../vfx/types';

export const ONBOARDING_REWARD_COINS = 150;
export const HIGHWAY_SKILL_NITRO_COST = 28;
export const WEAPON_WHEEL_TIME_SCALE = 0.38;
export const NEARBY_REAL_RANGE_M = 180;
export const GAS_STATION_STOPS = [420, 1620] as const;

export interface PendingCoopRelicInvite {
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

export interface PerfSnapshot {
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

export interface HudStateSnapshot {
  mode: HudMode;
  combat: HudCombatState;
  drawer: HudDrawerState;
  skillTray: HudSkillTrayState;
  modal: HudModalId;
}

export interface FootTouchState {
  forward: number;
  strafe: number;
  jump: boolean;
  sprint: boolean;
}

export interface RideTouchState {
  left: boolean;
  right: boolean;
  brake: boolean;
  nitro: boolean;
  wheelie: boolean;
  attackLeft: boolean;
  attackRight: boolean;
  attackAuto: boolean;
  analogSteer: number | null;
}

export interface AppRuntimeState {
  economyState: EconomyState;
  garageState: GarageState;
  savedBlueprints: ServerBlueprint[];
  mapMarkers: MapMarker[];
  intruderRecords: IntruderRecord[];
  namedBuildings: NamedBuilding[];
  mapOnlinePlayers: MapOnlinePlayer[];
  savedCustomAvatars: SavedCustomAvatar[];
  activeCustomAvatarId: string;

  offTrackElapsedSec: number;
  trackInfoHidden: boolean;
  mapUiRefreshAccum: number;
  mapNetRefreshAccum: number;
  intruderSitesBuf: IntruderSiteVisual[];
  namedBuildingsBuf: NamedBuildingVisual[];
  navTarget: NavTargetVisual | null;
  shieldHudTickAccum: number;
  buildingIncomeTickAccum: number;
  buildingIncomeClaiming: boolean;
  lastBlockSlowToastMs: number;
  lastInteractKind: 'none' | 'computer' | 'resource' | 'blueprint' | 'arcade';
  lastInteractNodeId: string | null;
  pendingBuildQueue: { gx: number; gy: number; gz: number; b: BlockType }[];
  buildQueueSfxCounter: number;

  footTouchState: FootTouchState;
  mobileJumpHoldSec: number;
  mobileJumpPressedPulse: boolean;
  pendingLookYaw: number;
  pendingLookPitch: number;
  pendingFootJump: boolean;
  pendingRideWheelie: boolean;
  dragLookPointerId: number | null;
  dragLookLastX: number;
  dragLookLastY: number;
  dragLookMoved: number;
  dragLookDownMs: number;
  dragLookButton: number;
  readonly footInputBuf: OnFootInput;

  gasRefillCooldown: number;
  readonly pressedKeys: Set<string>;
  touchState: RideTouchState;
  touchModeActive: boolean;
  readonly inputState: InputState;
  gyroSteer: number | null;
  lastLap: number;

  // Reusable frame arrays (zero per-frame allocations)
  readonly combatTargets: RiderRenderState[];
  readonly allRiders: RiderRenderState[];

  lastOnlineCount: number;
  lastConnStatus: ConnectionStatus;
  localEmoteSeq: number;

  onboardingAutoStarted: boolean;
  onboardingBootDoneAtMs: number | null;
  guideMeleeCount: number;
  guideJumpWheelieCount: number;
  guideSkillCastCount: number;
  guideNitroOrItemCount: number;
  guideBlockPlacedCount: number;
  guideWorldMapOpenCount: number;
  guideShopOpenCount: number;
  prevGuideAttackActive: boolean;
  prevGuideJumpWheelieActive: boolean;
  prevGuideNitroActive: boolean;
  prevGuideWorldMapOpen: boolean;
  prevGuideShopOpen: boolean;

  handleIncomingSkillEventRef: ((ev: SkillNetEvent) => void) | null;
  handleIncomingRelicEventRef: ((ev: RelicNetEvent) => void) | null;
  handleIncomingWeatherEventRef: ((ev: WeatherNetEvent) => void) | null;

  restoredSessionOnBoot: boolean;
  sessionPersistenceReady: boolean;
  lastSessionAutosaveMs: number;
  vfxCombatModalState: 'none' | 'upgrade' | 'gameover';

  onFootMeleeCooldown: number;
  footMeleeBuffer: number;
  footMeleeContact: number;
  footMeleeWeapon: WeaponType;
  readonly footMeleePoint: THREE.Vector3;
  lastVehicleVoxelSfxMs: number;
  lastBotBlockSfxMs: number;
  lastBotQuipMs: number;

  skillModeEnabled: boolean;
  mouseNdcX: number;
  mouseNdcY: number;
  aimRevealTimer: number;
  radialSkillAimState: { abilityId: AbilityId; aim: RadialWheelAim } | null;
  radialAimRevealTimer: number;
  lastRelicHudSyncSec: number;
  lastVfxStatsSyncSec: number;
  localDamageCueCount: number;
  trafficHornCount: number;
  lastTrafficHornSfxMs: number;
  lastSkillTrafficSfxMs: number;
  lastSkillPullSparkMs: number;
  lastSkillWheelMs: number;
  pendingCoopInvite: PendingCoopRelicInvite | null;
  dismissedCoopRunId: string;

  currentTraffic: TrafficCar[];
  currentBots: RiderRenderState[];
  currentAnimals: readonly CrossingAnimal[];
  readonly perfSnapshot: PerfSnapshot;
  prevPerfMs: number;
  perfWindowStartMs: number;
  perfFrameCount: number;
  initialSpawnS: number;
  isPageHidden: boolean;
  lastHudMode: HudMode;
  lastHudModal: HudModalId;
}

export interface AppActions {
  // Core UI / HUD / Mode actions (ModalWiring)
  computeHudState: () => HudStateSnapshot;
  syncHudState: () => void;
  isUiBlockingGameplay: () => boolean;
  toggleMute: () => boolean;
  togglePixelScale: () => number;
  cycleCamera: () => number;
  exitPointerLockSafe: () => void;
  toggleDismount: () => void;
  syncEconomyUi: (next: EconomyState) => void;
  syncGarageToControllers: (healAddedHp?: boolean) => void;
  handleUpgradeBikeMod: (modId: BikeModId) => Promise<boolean>;
  handleBuyOrEquipWeapon: (weaponId: WeaponType) => Promise<boolean>;
  stepOnboardingGuide: (nowMs: number) => void;

  // Input actions (InputCoordinator)
  clearMobileJumpPulse: () => void;
  triggerMobileFootJumpPulse: (heldMs: number) => void;
  clearHeldInputs: () => void;
  syncInputState: () => void;
  unlockAudioOnce: () => void;

  // World & Navigation actions (WorldNavigation)
  clearArcadeCityVoxels: () => void;
  returnToTrack: () => void;
  syncIntruderVisuals: () => void;
  syncNamedBuildingVisuals: () => void;
  startNavigation: (wx: number, ws: number, label: string) => void;
  cancelNavigation: (silent?: boolean) => void;
  computeMyBuildingCenters: () => WorldMapBuildingCenter[];
  buildWorldMapSnapshot: (remoteRiders: readonly RiderRenderState[]) => WorldMapSnapshot;
  refreshMapAndIntruders: () => Promise<void>;
  teleportPlayerTo: (
    wx: number,
    ws: number,
    label: string,
    useCard: boolean,
    headingRad?: number
  ) => Promise<void>;
  teleportToArcadeEntrance: () => Promise<void>;

  // Build & Economy actions (BuildCoordinator)
  getBlueprintSelectionInfo: () => BlueprintSelectionInfo;
  countSelectedVoxels: (b: {
    minX: number;
    minY: number;
    minZ: number;
    maxX: number;
    maxY: number;
    maxZ: number;
  }) => number;
  getLocalOwnerIdForIncome: () => string;
  getBuildingIncomeSummary: () => BuildingIncomeSummary;
  handleClaimBuildingIncome: (isAuto?: boolean) => Promise<number>;
  getBuildOriginForPlayer: () => { gx: number; gy: number; gz: number };
  enqueueBlockBuildPlan: (
    name: string,
    blocks: readonly { dx: number; dy: number; dz: number; b: number }[],
    origin?: { gx: number; gy: number; gz: number }
  ) => void;
  stepPendingBuildQueue: () => void;
  handleContextInteract: () => boolean;
  breakAimedBlock: () => boolean;
  placeAimedBlock: () => boolean;
  pickAimedBlock: () => boolean;
  handleVehicleVoxelImpact: (ev: VoxelVehicleImpact) => void;

  // Combat & Items actions (CombatCoordinator)
  resetCombatFlow: () => void;
  resetStreetPursuit: () => void;
  spawnPackWarpFx: (target: PackSpawnTarget) => void;
  findStreetPursuitCounter: (reach: number, footAim?: FootCounterAim) => PatrolVisual | null;
  getStreetPursuitCounterSide: (reach: number) => CounterSide;
  getFootMeleeReach: (weapon: WeaponType) => number;
  getFootCounterAim: () => FootCounterAim;
  applyLocalPoliceDrag: (dt: number, shoveX: number) => boolean;
  reportPursuitOffense: (kind: PursuitOffenseKind, weight?: number) => void;
  applyLocalWandHit: (knockX?: number) => ReturnType<PlayerPhysics['applyWandHit']>;
  stashCurrentHeldItem: (heldIndex?: number) => void;
  equipBagItem: (bagIndex: number) => Promise<boolean>;
  fireBagItem: (bagIndex: number) => void;
  useLocalHeldItem: (slotIndex?: number) => boolean;
  findFootMeleeTarget: (weapon: WeaponType, includeProtected?: boolean) => RiderRenderState | null;
  getFootMeleePoint: (weapon: WeaponType) => THREE.Vector3;
  getRelicMeleeRadius: (weapon: WeaponType, extra: number) => number;
  playMeleeWindup: (weapon: WeaponType) => void;
  stepFootMelee: (dt: number, blocked: boolean) => void;
  spawnParticlePreset: (kind: ParticleKind, s: number, x: number, y: number, vs?: number) => void;
  handleBotHitPlayer: (dmg: number, knockX: number, bot: RiderRenderState) => void;
  getDistToLocalPlayer: (wx: number, ws: number) => number;
  canUseSoloCombatFeel: () => boolean;
  playLandedImpact: (
    weapon: WeaponType,
    tier: CombatImpactTier,
    pos: THREE.Vector3,
    victimId?: string,
    hitCount?: number
  ) => void;
  playRiderImpact: (
    weapon: WeaponType,
    tier: CombatImpactTier,
    target: RiderRenderState,
    wp?: { wx: number; wy: number; ws: number }
  ) => void;
  hitRelicWithMelee: (weapon: WeaponType, point: THREE.Vector3, radius: number) => number;
  playPickupChain: () => void;
  showLocalDamageDirection: (awayX: number, awayS: number, strong?: boolean) => void;
  showLocalDamageFrom: (wx: number, ws: number, strong: boolean) => void;

  // VFX Abilities & Relic Last Stand actions (VfxRelicCoordinator)
  getLocalPoseForVfx: () => {
    wx: number;
    wy: number;
    ws: number;
    yaw: number;
    fwdX: number;
    fwdZ: number;
  };
  handleTrafficCarHorn: (car: TrafficCar, distM: number, isLocalHazard: boolean) => void;
  handleLocalFootHitByCar: (
    car: TrafficCar,
    impactSpeed: number,
    dirX: number,
    dirS: number
  ) => void;
  awardRelicCoins: (amount: number) => void;
  syncUpgradeModifiersToControllers: (mods: AbilityUpgradeModifiers) => void;
  getRadialAimBaseYaw: () => number;
  getRadialAimTargetVfx: (
    id: AbilityId,
    aim: RadialWheelAim
  ) => {
    origin: THREE.Vector3;
    target: THREE.Vector3;
    aimYaw: number;
  };
  getAimTargetVfx: (
    id: AbilityId,
    forceAheadDist?: number
  ) => { origin: THREE.Vector3; target: THREE.Vector3 };
  cycleSelectedAbility: (delta: number) => void;
  castLocalAbility: (
    id: AbilityId,
    opts?: {
      forceAheadDist?: number;
      aim?: RadialWheelAim | null;
      resetCooldown?: boolean;
      ignoreNitroCost?: boolean;
    }
  ) => boolean;
  armAbilitySlot: (id: AbilityId) => void;
  joinPendingCoopRelic: () => boolean;
  startRelicMode: () => void;
  stopRelicMode: () => void;
  toggleRelicMode: () => void;

  // Network, Auth, Profile & Session actions (NetworkCoordinator)
  getLocalVoiceAvatarIdx: () => number | undefined;
  syncLocalOnFootToPlayerState: () => void;
  applyActiveCustomAvatar: (av: SavedCustomAvatar | null, broadcast?: boolean) => void;
  refreshEconomyAndBlueprints: () => Promise<void>;
  awardRaceCoins: (kind: 'lap' | 'ko' | 'nearmiss' | 'race', amount: number) => void;
  triggerLocalWeatherChange: (explicit?: WeatherId) => WeatherId;
  syncDeterministicRoomSystems: (roomSlug: string) => void;
  joinGameRoom: (
    room: string,
    password?: string,
    title?: string,
    showToast?: boolean
  ) => Promise<RoomJoinResult>;
  applyLocalPlayerName: (rawName: string, showToast?: boolean) => void;
  formatMigrationSummary: (res?: GuestMigrationResult) => string;
  refreshGuestMigrationPreview: (toastIfAvailable: boolean) => Promise<void>;
  applyLoggedInAccount: (acc: GameAccount) => void;
  copyCurrentRoomInviteLink: () => void;
  saveCurrentSessionState: () => void;
  restoreSavedSessionOnBoot: () => boolean;

  // Diagnostics / Perf (DebugHooks)
  syncPerfViewportMetrics: () => void;
}

export type WebSshModalHandle = Pick<WebSshModal, 'open' | 'close' | 'isOpen' | 'dispose'>;
export type AiBuilderModalHandle = Pick<
  AiBuilderModal,
  'open' | 'updateInventory' | 'close' | 'isOpen' | 'dispose'
>;
export type EconomyModalHandle = Pick<
  EconomyModal,
  'open' | 'close' | 'isOpen' | 'refreshState' | 'dispose'
>;
export type WorldMapModalHandle = Pick<
  WorldMapModal,
  'open' | 'close' | 'isOpen' | 'updateData' | 'focusOn' | 'dispose'
>;
export type PlayersModalHandle = Pick<
  PlayersModal,
  'open' | 'close' | 'isOpen' | 'updateData' | 'dispose'
>;
export type ArcadeCityModalHandle = Pick<
  ArcadeCityModal,
  'open' | 'openHall' | 'isHallOpen' | 'close' | 'isOpen' | 'destroy'
>;
export type AvatarStudioModalHandle = Pick<
  AvatarStudioModal,
  'open' | 'close' | 'isOpen' | 'refreshSaved' | 'dispose'
>;

export interface GameContext {
  readonly canvas: HTMLCanvasElement;
  readonly hudContainer: HTMLElement;
  readonly events: EngineEventBus;
  readonly systems: SystemRegistry;
  readonly bootLoader: ReturnType<typeof getBootLoader>;
  readonly arcadeCityLoc: ReturnType<typeof getArcadeCityLocation>;
  readonly initialName: string;
  readonly savedColor: number | null;
  readonly savedAvatar: number | null;
  colorIdx: number;
  initialAvatar: number;
  readonly initialCustomAvatar: string | null;

  readonly world: WorldRenderer;
  readonly audio: RetroAudio;
  readonly combatFeel: CombatFeel;
  readonly simulationClock: FixedStepClock;
  readonly motionInterpolation: RenderInterpolation;
  readonly traffic: TrafficSystem;
  readonly ai: AiRivals;
  readonly items: ItemSystem;
  readonly streetPursuit: StreetPursuit;
  readonly animals: AnimalSystem;
  readonly weather: WeatherSystem;
  readonly voxels: VoxelWorld;
  readonly onFoot: OnFootController;
  readonly resourceNodes: ResourceNodeManager;
  readonly blueprints: BlueprintManager;
  readonly layoutManager: LayoutManager;

  // Late-bound singletons initialized during bootstrap
  mqtt: MqttSync;
  weatherCallbacks: WeatherCallbacks;
  player: PlayerPhysics;
  hud: Hud;
  itemCallbacks: ItemCallbacks;
  playerCallbacks: PlayerCallbacks;
  aiOpenWorldCtx: AiOpenWorldContext;
  animalCallbacks: AnimalCallbacks;
  serverClient: ServerClient;
  webSshModal: WebSshModalHandle;
  aiBuilderModal: AiBuilderModalHandle;
  economyModal: EconomyModalHandle;
  worldMapModal: WorldMapModalHandle;
  playersModal: PlayersModalHandle;
  arcadeCityModal: ArcadeCityModalHandle;
  onboardingGuide: OnboardingGuide;
  emoteWheel: EmoteWheel;
  avatarStudioModal: AvatarStudioModalHandle;
  minimapHud: MinimapHud;
  damageNumbers: DamageNumbers;
  abilitySystem: AbilitySystem;
  relicManager: RelicLastStandManager;
  vfxHud: VfxCombatHud;

  readonly state: AppRuntimeState;
  readonly actions: AppActions;
}
