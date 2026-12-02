import {
  AVATAR_COUNT,
  PIXEL_AVATARS,
  getAvatarDataUrl,
  getAvatarVersion,
  getCustomAvatarDataUrl,
  getRiderAvatarDataUrl,
} from '../game/PixelAvatars';
import { getLapNumber, signedTrackDelta } from '../game/RoadMath';
import { BLOCK_SPECS, BLOCK_SPEC_BY_ID, BlockType, getBlockSwatchUrl } from '../game/VoxelWorld';
import {
  BIKE_PALETTES,
  BOT_PALETTE,
  HeldItemSlot,
  ItemType,
  MAX_HELD_ITEMS,
  MULTI_ITEM_TTL,
  RiderRenderState,
  SniperHudState,
  WEAPONS,
  WeaponType,
} from '../game/types';
import {
  deliveryName,
  getLang,
  itemName,
  onLangChange,
  t,
  toggleLang,
  weaponName,
  weatherName,
} from '../i18n';
import {
  ITEM_ICON_MAP,
  PixelIconId,
  WEAPON_ICON_MAP,
  WEATHER_ICON_MAP,
  getPixelIconSvg,
} from './PixelIcons';
import {
  RadialWheelOverlay,
  type RadialWheelAim,
  type RadialWheelCloseInfo,
  type RadialWheelHoverMeta,
  type RadialWheelItem,
  type RadialWheelLayer,
  type RadialWheelSelection,
} from './RadialWheelOverlay';
import { ABILITY_GLYPHS, ABILITY_SPECS } from '../vfx/abilities/AbilitySpecs';
import type { AbilityId } from '../vfx/types';
import type { WeatherId } from '../game/WeatherSystem';
import type { LobbyRoomSummary } from '../net/MqttSync';
import { formatFingerprintShort } from '../net/BrowserFingerprint';
import type {
  GameAccount,
  GuestMigrationPreview,
  ServerConnStatus,
  ServerHealthInfo,
} from '../net/ServerClient';

export type ConnectionStatus = 'connecting' | 'online' | 'offline';
export type ToastAccent = 'gold' | 'cyan' | 'red';
export type BroadcastAccent = 'gold' | 'cyan' | 'red' | 'green';

export interface SniperCandidate {
  id: string;
  name: string;
  distM: number;
  avatarIdx: number;
}

export interface NavHudTarget {
  name: string;
  distanceM: number;
  /**
   * Relative bearing to target in radians:
   * 0 = straight ahead (arrow points UP),
   * positive = clockwise / right,
   * negative = counter-clockwise / left,
   * ±PI = directly behind (arrow points DOWN).
   */
  relativeAngleRad: number;
}

export type TouchInputPatch = Partial<{
  left: boolean;
  right: boolean;
  brake: boolean;
  nitro: boolean;
  wheelie: boolean;
  attackLeft: boolean;
  attackRight: boolean;
  attackAuto: boolean;
  analogSteer: number | null;
}>;

export interface HudCallbacks {
  onNameChange(name: string): void;
  onAvatarChange(avatarIdx: number): void;
  onCustomAvatarUpload(file: File): void;
  onClearCustomAvatar(): void;
  onUseItem(slotIndex?: number): void;
  onSelectSniperTarget(targetId: string): void;
  onCancelSniper(): void;
  onEditingName(editing: boolean): void;
  onToggleMute(): boolean;
  onTogglePixelScale(): number;
  onCycleCamera(): number;
  onCycleWeather?(): WeatherId;
  onSelectWeapon(w: WeaponType): void;
  onRegroupPack(): void;
  onGyroSteer(steer: number | null): void;
  onRoomModalToggle?(open: boolean): void;
  onJoinRoom?(room: string, password: string, title?: string): Promise<void>;
  onCopyRoomLink?(): void;
  onRenameRoom?(title: string): void;
  onRefreshLobbyRooms?(): void;
  onTouchInput?(patch: TouchInputPatch): void;
  onToggleDismount?(): void;
  onReturnToTrack?(): void;
  onSelectBlock?(block: BlockType): void;
  onBreakBlock?(): void;
  onPlaceBlock?(): void;
  onClearBlocks?(): void;
  onFootTouchInput?(patch: { forward?: number; strafe?: number; jump?: boolean; sprint?: boolean }): void;
  onServerModalToggle?(open: boolean): void;
  onSaveServerUrl?(url: string): Promise<ServerHealthInfo>;
  onResetServerUrl?(): Promise<ServerHealthInfo>;
  onPingServer?(url?: string): Promise<ServerHealthInfo>;
  onAccountLogin?(username: string, password: string): Promise<{ ok: boolean; error?: string }>;
  onAccountRegister?(
    username: string,
    password: string,
    displayName: string
  ): Promise<{ ok: boolean; error?: string }>;
  onAccountLogout?(): void;
  onMigrateGuestData?(): Promise<{ ok: boolean; summary?: string; error?: string }>;
  onOpenEconomy?(tab?: 'shop' | 'market' | 'bag' | 'blueprints'): void;
  onOpenAiBuilder?(): void;
  onOpenWorldMap?(): void;
  onOpenPlayers?(): void;
  onOpenAvatarStudio?(): void;
  onOpenArcadeCity?(): void;
  onInteract?(): void;
  onStashItem?(): void;
  onCancelNavigation?(): void;
  onDrawerToggle?(open: boolean): void;
  onTogglePerf?(): boolean;
  onToggleSkillMode?(): void;
  onCastAbility?(id: AbilityId, aim?: RadialWheelAim | null): void;
  onSkillWheelAimChange?(id: AbilityId, aim: RadialWheelAim | null): void;
  onWheelOpen?(): void;
  onWheelTick?(layer: number, isLayerSwitch: boolean): void;
  onWheelLock?(): void;
  onWheelConfirm?(): void;
  onWheelClose?(cancelled: boolean): void;
  getAbilityCooldown?(id: AbilityId): { remaining: number; total: number } | null;
  onReplayTutorial?(): void;
}

const STANDINGS_SLOTS = 5;
const BAR_SEGMENTS = 12;
const RADAR_POOL = 16;
const RADAR_RANGE_M = 40;
const FEED_SLOTS = 3;
const FEED_DURATION_MS = 4500;
const SNIPER_SLOTS = 5;
const FAST_UPDATE_INTERVAL = 1 / 15; // ~15Hz for speed/nitro/HP/weapons/item/wheelie/KO
const SLOW_UPDATE_INTERVAL = 0.11; // ~9Hz for standings & radar
const KEYCAP_FADE_SEC = 7.0;
const TOAST_DURATION_MS = 1800;
const GYRO_DEADZONE_DEG = 4.0;
const GYRO_MAX_TILT_DEG = 25.0;
const GYRO_SENSOR_TIMEOUT_MS = 900;
const TAP_FLASH_MS = 160;
const RECENT_ROOMS_KEY = 'vibemoto_recent_rooms';
const MAX_RECENT_ROOMS = 4;
const MATERIAL_WHEEL_STORAGE_KEY = 'vm-material-wheel-v1';
const SKILL_WHEEL_STORAGE_KEY = 'vm-skill-wheel-v1';
const CROSSHAIR_STORAGE_KEY = 'vibe_moto_crosshair';

const ABILITY_SHORT_ZH: Record<AbilityId, string> = {
  rift_sever: '裂隙',
  solar_phoenix: '凤凰',
  gravity_singularity: '奇点',
  worldroot_bloom: '世界树',
  frost_lance: '冰枪',
  storm_lance: '雷枪',
  cinder_fall: '陨石',
  nova_beam: '光束',
  voltaic_snare: '雷笼',
  glacial_crown: '冰冠',
};

const ABILITY_SHORT_EN: Record<AbilityId, string> = {
  rift_sever: 'Rift',
  solar_phoenix: 'Phnx',
  gravity_singularity: 'Hole',
  worldroot_bloom: 'Root',
  frost_lance: 'Frst',
  storm_lance: 'Strm',
  cinder_fall: 'Cind',
  nova_beam: 'Nova',
  voltaic_snare: 'Cage',
  glacial_crown: 'Crwn',
};

const BLOCK_SHORT_ZH: Record<BlockType, string> = {
  1: '草块',
  2: '圆石',
  3: '木板',
  4: '红砖',
  5: '原木',
  6: '树叶',
  7: '玻璃',
  8: '霓虹',
  9: '赛道',
  10: '电脑',
};

const BLOCK_SHORT_EN: Record<BlockType, string> = {
  1: 'Grs',
  2: 'Stn',
  3: 'Wod',
  4: 'Brk',
  5: 'Log',
  6: 'Lef',
  7: 'Gls',
  8: 'Neo',
  9: 'Rod',
  10: 'PC',
};

interface StandingRowRefs {
  root: HTMLDivElement;
  rank: HTMLSpanElement;
  avatar: HTMLImageElement;
  name: HTMLSpanElement;
  fire: HTMLSpanElement;
  dist: HTMLSpanElement;
  ko: HTMLSpanElement;
  koVal: HTMLSpanElement;
  visible: boolean;
  lastRank: number;
  lastOwnerId: string;
  lastName: string;
  lastLap: number;
  lastDistTenth: number;
  lastKos: number;
  lastBorderColor: string;
  lastAvatarIdx: number;
  lastAvatarVer: number;
  lastIsLocal: boolean;
  lastIsBot: boolean;
  lastEnraged: boolean;
}

interface RadarDotRefs {
  el: HTMLSpanElement;
  visible: boolean;
  xPx: number;
  yPx: number;
  color: string;
  clamped: boolean;
}

interface FeedLineRefs {
  root: HTMLDivElement;
  iconEl: HTMLSpanElement;
  textEl: HTMLSpanElement;
}

interface FeedEntry {
  id: number;
  text: string;
  accent: BroadcastAccent;
  icon?: PixelIconId;
  fading: boolean;
  fadeTimer: number;
  removeTimer: number;
}

interface SniperCardRefs {
  btn: HTMLButtonElement;
  avatar: HTMLImageElement;
  name: HTMLSpanElement;
  dist: HTMLSpanElement;
  targetId: string;
  visible: boolean;
  lastName: string;
  lastDistM: number;
  lastAvatarIdx: number;
  lastAvatarVer: number;
}

interface ItemSlotRefs {
  btn: HTMLButtonElement;
  keyEl: HTMLSpanElement | null;
  iconEl: HTMLSpanElement;
  ttlEl: HTMLSpanElement;
  barEl: HTMLSpanElement;
  visible: boolean;
  lastType: ItemType | null | undefined;
  lastShowTtl: boolean;
  lastSec: number;
  lastUrgency: number; // 0 ok, 1 warn, 2 crit
  lastBarPct: number;
}

function getRiderColor(colorIdx: number, isBot: boolean): string {
  if (isBot) return BOT_PALETTE.primary;
  const idx = ((colorIdx % BIKE_PALETTES.length) + BIKE_PALETTES.length) % BIKE_PALETTES.length;
  return BIKE_PALETTES[idx].primary;
}

function normalizeAvatarIdx(avatarIdx: number): number {
  if (!Number.isFinite(avatarIdx)) return 0;
  return ((Math.floor(avatarIdx) % AVATAR_COUNT) + AVATAR_COUNT) % AVATAR_COUNT;
}

function compareByDistanceDesc(a: RiderRenderState, b: RiderRenderState): number {
  return b.s - a.s;
}

function formatDeltaMeters(rounded: number): string {
  if (rounded === 0) return '0m';
  const sign = rounded > 0 ? '+' : '-';
  const abs = Math.abs(rounded);
  if (abs >= 1000) return `${sign}${(abs / 1000).toFixed(1)}km`;
  return `${sign}${abs}m`;
}

function formatShieldClock(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${rem < 10 ? '0' : ''}${rem}`;
}

function hasAnyKey(pressed: Set<string>, candidates: readonly string[]): boolean {
  for (let i = 0; i < candidates.length; i++) {
    if (pressed.has(candidates[i])) return true;
  }
  return false;
}

const KEY_W = ['KeyW', 'w', 'W', 'ArrowUp'] as const;
const KEY_A = ['KeyA', 'a', 'A', 'ArrowLeft'] as const;
const KEY_S = ['KeyS', 's', 'S', 'ArrowDown'] as const;
const KEY_D = ['KeyD', 'd', 'D', 'ArrowRight'] as const;
const KEY_J = ['KeyJ', 'j', 'J'] as const;
const KEY_K = ['KeyK', 'k', 'K'] as const;
const KEY_F = ['KeyF', 'f', 'F', 'KeyE', 'e', 'E'] as const;
const KEY_V = ['KeyV', 'v', 'V', 'KeyC', 'c', 'C'] as const;
const KEY_R = ['KeyR', 'r', 'R'] as const;
const KEY_SPC = ['Space', ' '] as const;
const KEY_SHF = ['ShiftLeft', 'ShiftRight', 'Shift'] as const;

export class Hud {
  private readonly callbacks: HudCallbacks;
  private readonly root: HTMLDivElement;

  // Top-left controls & broadcast feed
  private readonly riderPillEl: HTMLDivElement;
  private readonly avatarBtnEl: HTMLButtonElement;
  private readonly avatarImgEl: HTMLImageElement;
  private readonly avatarPopoverEl: HTMLDivElement;
  private readonly avatarOptEls: HTMLButtonElement[] = [];
  private avatarUploadLabelEl: HTMLSpanElement | null = null;
  private avatarResetBtnEl: HTMLButtonElement | null = null;
  private readonly nameplateEl: HTMLDivElement;
  private readonly nameTextEl: HTMLSpanElement;
  private readonly nameInputEl: HTMLInputElement;
  private readonly netBadgeEl: HTMLButtonElement;
  private readonly netLabelEl: HTMLSpanElement;
  private readonly netCountEl: HTMLSpanElement;
  private readonly playersBtnEl: HTMLButtonElement;
  private readonly playersLabelEl: HTMLSpanElement;
  private readonly playersBadgeEl: HTMLSpanElement;
  private readonly muteBtnEl: HTMLButtonElement;
  private readonly pxBtnEl: HTMLButtonElement;
  private readonly camBtnEl: HTMLButtonElement;
  private readonly camPips: HTMLSpanElement[] = [];
  private readonly weatherBtnEl: HTMLButtonElement;
  private readonly weatherIconEl: HTMLSpanElement;
  private readonly weatherLabelEl: HTMLSpanElement;
  private readonly weatherFxEl: HTMLDivElement;
  private readonly homeBtnEl: HTMLButtonElement;
  private readonly homeBtnLabelEl: HTMLSpanElement;
  private readonly mapBtnEl: HTMLButtonElement;
  private readonly mapLabelEl: HTMLSpanElement;
  private readonly mapBadgeEl: HTMLSpanElement;
  private readonly avatarStudioBtnEl: HTMLButtonElement;
  private readonly avatarStudioLabelEl: HTMLSpanElement;
  private readonly langBtnEl: HTMLButtonElement;
  private readonly gyroBtnEl: HTMLButtonElement;
  private readonly regroupBtnEl: HTMLButtonElement;
  private readonly dismountBtnEl: HTMLButtonElement;
  private readonly dismountIconEl: HTMLSpanElement;
  private readonly returnTrackBtnEl: HTMLButtonElement;
  private readonly serverBtnEl: HTMLButtonElement;
  private readonly serverDotEl: HTMLSpanElement;
  private readonly serverBtnLabelEl: HTMLSpanElement;
  private readonly coinPillEl: HTMLButtonElement;
  private readonly coinValEl: HTMLSpanElement;
  private readonly shieldPillEl: HTMLButtonElement;
  private readonly shieldValEl: HTMLSpanElement;
  private readonly shopBtnEl: HTMLButtonElement;
  private readonly shopLabelEl: HTMLSpanElement;
  private readonly shopBagBadgeEl: HTMLSpanElement;
  private readonly aiBuildBtnEl: HTMLButtonElement;
  private readonly aiBuildLabelEl: HTMLSpanElement;
  private readonly arcadeBtnEl: HTMLButtonElement;
  private readonly arcadeLabelEl: HTMLSpanElement;
  private readonly arcadeSubEl: HTMLSpanElement;
  // Collapsible Utility Drawer & Quick Controls
  private readonly drawerToggleBtnEl: HTMLButtonElement;
  private readonly drawerBadgeEl: HTMLSpanElement;
  private readonly utilityDrawerEl: HTMLDivElement;
  private readonly drawerLaunchTitleEl: HTMLDivElement;
  private readonly drawerSettingsTitleEl: HTMLDivElement;
  private readonly keycapsToggleBtnEl: HTMLButtonElement;
  private readonly crosshairToggleBtnEl: HTMLButtonElement;
  private readonly perfToggleBtnEl: HTMLButtonElement;
  private readonly tutorialBtnEl: HTMLButtonElement;
  private readonly tutorialLabelEl: HTMLSpanElement;
  private readonly drawerCamBtnEl: HTMLButtonElement;
  private readonly drawerCamLabelEl: HTMLSpanElement;
  private readonly drawerPxBtnEl: HTMLButtonElement;
  private drawerOpen = false;
  private keycapsPinned = false;
  private crosshairEnabled = false;
  private perfToggleActive = false;

  // Server & Game Account Modal
  private readonly serverOverlayEl: HTMLDivElement;
  private readonly serverModalTitleEl: HTMLSpanElement;
  private readonly serverUrlLabelEl: HTMLDivElement;
  private readonly serverUrlInputEl: HTMLInputElement;
  private readonly serverSaveBtnEl: HTMLButtonElement;
  private readonly serverResetBtnEl: HTMLButtonElement;
  private readonly serverStatusEl: HTMLDivElement;
  private readonly accountTitleEl: HTMLDivElement;
  private readonly accountTabsEl: HTMLDivElement;
  private readonly accountLoginTabEl: HTMLButtonElement;
  private readonly accountRegTabEl: HTMLButtonElement;
  private readonly accountFormEl: HTMLFormElement;
  private readonly accountUserInputEl: HTMLInputElement;
  private readonly accountPassInputEl: HTMLInputElement;
  private readonly accountNickInputEl: HTMLInputElement;
  private readonly accountSubmitBtnEl: HTMLButtonElement;
  private readonly accountErrorEl: HTMLDivElement;
  private readonly accountProfileCardEl: HTMLDivElement;
  private readonly accountProfileNameEl: HTMLDivElement;
  private readonly accountProfileSubEl: HTMLDivElement;
  private readonly accountStatsEl: HTMLDivElement;
  private readonly accountLogoutBtnEl: HTMLButtonElement;
  private readonly accountFpBarEl: HTMLDivElement;
  private readonly accountMigrateBoxEl: HTMLDivElement;
  private readonly accountMigrateTitleEl: HTMLDivElement;
  private readonly accountMigrateDetailEl: HTMLDivElement;
  private readonly accountMigrateBtnEl: HTMLButtonElement;
  private readonly accountMigrateMsgEl: HTMLDivElement;
  private serverModalOpen = false;
  private accountMode: 'login' | 'register' = 'register';
  private serverConnStatus: ServerConnStatus = 'disconnected';
  private currentAccount: GameAccount | null = null;
  private currentServerUrl = '';
  private currentFingerprint = '';
  private currentMigrationPreview: GuestMigrationPreview | null = null;

  // Open-world Minecraft-style building HUD
  private readonly crosshairEl: HTMLDivElement;
  private readonly buildDockEl: HTMLDivElement;
  private readonly buildSwitchBtnEl: HTMLButtonElement;
  private readonly buildBlockLabelEl: HTMLDivElement;
  private readonly footWeaponBtnEl: HTMLButtonElement;
  private readonly footWeaponIconEl: HTMLSpanElement;
  private readonly footItemBtnEl: HTMLButtonElement;
  private readonly footItemKeyEl: HTMLSpanElement;
  private readonly footItemIconEl: HTMLSpanElement;
  private readonly hotbarWeaponBtnEl: HTMLButtonElement;
  private readonly hotbarWeaponIconEl: HTMLSpanElement;
  private readonly hotbarItemBtnEl: HTMLButtonElement;
  private readonly hotbarItemIconEl: HTMLSpanElement;
  private lastFootItemType: ItemType | null | undefined = undefined;
  private readonly hotbarSlotEls: HTMLButtonElement[] = [];
  private readonly hotbarSlotById = new Map<
    number,
    { btn: HTMLButtonElement; qtyEl: HTMLSpanElement; lastQty: number | null }
  >();
  private readonly hotbarClearBtnEl: HTMLButtonElement;
  private readonly interactPillEl: HTMLButtonElement;
  private readonly interactIconEl: HTMLSpanElement;
  private readonly bagStashBtnEl: HTMLButtonElement;
  // PUBG Mobile touch control refs
  private joySprintBadgeEl: HTMLSpanElement | null = null;
  private joyNitro = false;
  private joyBrake = false;
  private btnNitro = false;
  private btnBrake = false;
  private pubgRideAttackBtnEl: HTMLButtonElement | null = null;
  private pubgRideItemBtnEl: HTMLButtonElement | null = null;
  private pubgRideItemIconEl: HTMLSpanElement | null = null;
  private pubgRideItemBadgeEl: HTMLSpanElement | null = null;
  private pubgRideDismountBtnEl: HTMLButtonElement | null = null;
  private pubgFootBreakBtnEl: HTMLButtonElement | null = null;
  private pubgFootJumpBtnEl: HTMLButtonElement | null = null;
  private footJumpWheelBound = false;
  private resetLeftStickFn: (() => void) | null = null;
  private pubgFootPlaceBtnEl: HTMLButtonElement | null = null;
  private pubgFootPlaceSwatchEl: HTMLImageElement | null = null;
  private pubgFootPlaceCountEl: HTMLSpanElement | null = null;
  private pubgFootWeaponBtnEl: HTMLButtonElement | null = null;
  private pubgFootWeaponIconEl: HTMLSpanElement | null = null;
  private pubgFootInteractBtnEl: HTMLButtonElement | null = null;
  private pubgFootInteractIconEl: HTMLSpanElement | null = null;
  private pubgFootMountBtnEl: HTMLButtonElement | null = null;
  private materialWheel: RadialWheelOverlay | null = null;
  private skillWheel: RadialWheelOverlay | null = null;
  private weaponWheel: RadialWheelOverlay | null = null;
  private weaponTabBtnEl: HTMLButtonElement | null = null;
  private readonly blockInventoryCounts: Partial<Record<BlockType, number>> = {};
  private hasInventoryCounts = false;
  private lastPlaceSwatchBlock: BlockType | null = null;
  private lastPlaceCountText = '';
  private lastPlaceCountZero = false;
  private lastPlaceCountVisible = false;
  private isOnFoot = false;
  private isFreeRoam = false;
  private trackInfoHidden = false;
  private onFootCamMode: 0 | 1 | 2 = 1;
  private intruderBadgeCount = 0;
  private lastSelectedBlock: BlockType = 3;
  private lastBikeFar = false;
  private lastHasAimTarget = false;
  private clearArmed = false;
  private clearArmTimer: number | null = null;
  private lastCoins = -1;
  private lastShieldSec = -1;
  private bagCapacity = 0;
  private savedItemCount = 0;
  private lastHeldItemCount = 0;
  private lastStashBtnVisible = false;
  private lastInteractLabel: string | null = null;
  private lastInteractIcon: PixelIconId | undefined = undefined;

  // Home / Room Lobby Modal
  private readonly homeOverlayEl: HTMLDivElement;
  private readonly homeTitleTextEl: HTMLSpanElement;
  private readonly homeRoomIconEl: HTMLSpanElement;
  private readonly homeRoomTextEl: HTMLSpanElement;
  private readonly homeHostBadgeEl: HTMLSpanElement;
  private readonly homeRoomPillEl: HTMLDivElement;
  private readonly homeRenameBtnEl: HTMLButtonElement;
  private readonly homeCopyBtnEl: HTMLButtonElement;
  private readonly homeRenameRowEl: HTMLDivElement;
  private readonly homeRenameInputEl: HTMLInputElement;
  private readonly homeRenameSaveBtnEl: HTMLButtonElement;
  private readonly homeRenameCancelBtnEl: HTMLButtonElement;
  private readonly homeLobbyWrapEl: HTMLDivElement;
  private readonly homeLobbyLabelEl: HTMLSpanElement;
  private readonly homeLobbyCountEl: HTMLSpanElement;
  private readonly homeLobbyRefreshBtnEl: HTMLButtonElement;
  private readonly homeLobbyListEl: HTMLDivElement;
  private readonly homeRoomInputEl: HTMLInputElement;
  private readonly homeTitleInputEl: HTMLInputElement;
  private readonly homePassInputEl: HTMLInputElement;
  private readonly homeDiceBtnEl: HTMLButtonElement;
  private readonly homeErrorEl: HTMLDivElement;
  private readonly homeErrorTextEl: HTMLSpanElement;
  private readonly homeJoinBtnEl: HTMLButtonElement;
  private readonly homeJoinTextEl: HTMLSpanElement;
  private readonly homePublicBtnEl: HTMLButtonElement;
  private readonly homePublicTextEl: HTMLSpanElement;
  private readonly homeResumeBtnEl: HTMLButtonElement;
  private readonly homeCloseBtnEl: HTMLButtonElement;
  private readonly homeRecentWrapEl: HTMLDivElement;
  private readonly homeRecentLabelEl: HTMLSpanElement;
  private readonly homeRecentChipsEl: HTMLDivElement;
  private readonly tapFlashLeftEl: HTMLDivElement;
  private readonly tapFlashRightEl: HTMLDivElement;
  private readonly feedLines: FeedLineRefs[] = [];
  private readonly feedEntries: FeedEntry[] = [];
  private nextFeedId = 1;

  // Top-center toast, navigation compass, alert warnings & sniper UI
  private readonly toastEl: HTMLDivElement;
  private readonly toastIconEl: HTMLSpanElement;
  private readonly toastTextEl: HTMLSpanElement;
  private toastRafId: number | null = null;
  private toastHideTimer: number | null = null;
  private toastClearTimer: number | null = null;
  private readonly navPillEl: HTMLDivElement;
  private readonly navArrowEl: HTMLSpanElement;
  private readonly navTextEl: HTMLSpanElement;
  private readonly navDistEl: HTMLSpanElement;
  private readonly navCloseBtnEl: HTMLButtonElement;
  private navVisible = false;
  private lastNavTargetName: string | null = null;
  private lastNavDistText = '';
  private lastNavAngleHalfDeg = Number.NaN;
  private readonly dangerLockEl: HTMLDivElement;
  private readonly dangerLockTextEl: HTMLSpanElement;
  private readonly enragedWarnEl: HTMLDivElement;
  private readonly enragedWarnTextEl: HTMLSpanElement;
  private readonly streetPursuitEl: HTMLDivElement;
  private readonly streetPursuitStarsEl: HTMLSpanElement;
  private readonly streetPursuitStatsEl: HTMLSpanElement;
  private readonly streetPursuitCounterEl: HTMLSpanElement;
  private streetPursuitKey = '';
  private readonly sniperPickerEl: HTMLDivElement;
  private readonly sniperEscBtnEl: HTMLButtonElement;
  private readonly sniperCards: SniperCardRefs[] = [];
  private readonly scopeLayerEl: HTMLDivElement;
  private readonly scopeBracketsEl: HTMLDivElement;
  private readonly scopeTargetTextEl: HTMLSpanElement;
  private readonly scopeFillEl: HTMLDivElement;
  private readonly scopeResultEl: HTMLDivElement;

  // Top-right standings & vertical radar
  private readonly standingRows: StandingRowRefs[] = [];
  private readonly standingsMiniEl: HTMLDivElement;
  private lastStandingsMiniText = '';
  private readonly radarTrackEl: HTMLDivElement;
  private readonly radarLocalEl: HTMLSpanElement;
  private readonly radarDots: RadarDotRefs[] = [];
  private readonly radarDeltaEl: HTMLSpanElement;

  // Bottom-right wheelie charge, telemetry, item tray & weapons
  private readonly wheelieWrapEl: HTMLDivElement;
  private readonly wheelieIconEl: HTMLSpanElement;
  private readonly wheelieTextEl: HTMLSpanElement;
  private readonly wheelieFillEl: HTMLDivElement;
  private readonly koPillEl: HTMLDivElement;
  private readonly koValEl: HTMLSpanElement;
  private readonly speedValEl: HTMLSpanElement;
  private readonly nitroTrackEl: HTMLDivElement;
  private readonly nitroSegs: HTMLSpanElement[] = [];
  private readonly hpRowEl: HTMLDivElement;
  private readonly hpTagEl: HTMLSpanElement;
  private readonly hpTrackEl: HTMLDivElement;
  private readonly hpValEl: HTMLSpanElement;
  private readonly hpSegs: HTMLSpanElement[] = [];
  private readonly itemTrayEl: HTMLDivElement;
  private readonly itemSlots: ItemSlotRefs[] = [];
  private readonly weaponChips: HTMLButtonElement[] = [];
  private unlockedWeapons: WeaponType[] = [0, 1, 2];
  private readonly weaponCycleBtnEl: HTMLButtonElement;
  private readonly weaponCycleIconEl: HTMLSpanElement;

  // Bottom-left PUBG PC keycaps strip
  private readonly keycapsEl: HTMLDivElement;
  private readonly keyBindings: Array<{ el: HTMLElement; bit: number }> = [];

  // Internal state & dirty-check caches
  private currentName: string;
  private currentColorIdx: number;
  private currentAvatarIdx: number;
  private localRiderId = '';
  private lastLocalAvatarVer = -1;
  private editingName = false;
  private avatarPopoverOpen = false;
  private avatarPopoverBuilt = false;
  private avatarNameInputEl: HTMLInputElement | null = null;
  private muted = false;
  private pixelScale = 1;
  private cameraMode = 0;
  private currentWeather: WeatherId = 'clear';
  private lastWeatherFlash = false;
  private connStatus: ConnectionStatus = 'connecting';
  private onlineCount = 1;
  private hasOnlinePeers = false;
  private homeModalOpen = false;
  private homeBusy = false;
  private homeAuthLocked = false;
  private homeRenameOpen = false;
  private currentRoom = 'global';
  private currentRoomTitle = 'global';
  private currentRoomLocked = false;
  private currentRoomIsHost = false;
  private lobbyRooms: LobbyRoomSummary[] = [];
  private recentRooms: string[] = [];

  // Gyroscope steering state
  private gyroEnabled = false;
  private gyroHasData = false;
  private gyroBaseline: number | null = null;
  private gyroSmoothed = 0;
  private gyroSensorTimer: number | null = null;

  // Tap-screen attack edge flash timers
  private tapFlashLeftTimer: number | null = null;
  private tapFlashRightTimer: number | null = null;

  private fastAccum = FAST_UPDATE_INTERVAL;
  private slowAccum = SLOW_UPDATE_INTERVAL;
  private ridingElapsed = 0;
  private keycapsFaded = false;
  private lastKeyMask = -1;

  private lastSpeedKmh = -1;
  private lastSpeedTier = '';
  private lastNitroLit = -1;
  private lastNitroActive = false;
  private lastHpLit = -1;
  private lastHpTier = '';
  private lastHpText = '';
  private lastHpBoosted = false;
  private lastWeapon: WeaponType = 0;
  private lastSwinging = false;
  private lastKos = -1;
  private lastTouchItemType: ItemType | null | undefined = undefined;
  private lastTouchItemCount = -1;
  private lastWheeliePct = -1;
  private lastWheelieTier = 0; // 0 hidden, 1 normal, 2 slam, 3 danger
  private lastIncomingLockName: string | null = null;
  private lastEnragedHunter: string | null = null;

  private lastSniperPhase = '';
  private lastScopeProgressPct = -1;
  private lastScopeHot = false;
  private lastScopeTarget = '';
  private lastScopeResult = '';

  private radarInnerW = 20;
  private radarInnerH = 160;
  private radarOuterH = 164;
  private radarDimsDirty = true;
  private lastLocalRadarX = -999;
  private lastLocalRadarY = -999;
  private lastDeltaMeters = 999999;
  private lastDeltaState = 0; // 0 hidden, 1 ahead, 2 even, 3 behind
  private lastDeltaY = -999;

  // Pre-allocated scratch buffer (ZERO per-frame array allocations)
  private readonly sortedBuf: RiderRenderState[] = [];

  private readonly onDocPointerDown = (e: PointerEvent): void => {
    const target = e.target as Node;
    if (this.avatarPopoverOpen && !this.riderPillEl.contains(target)) {
      this.setAvatarPopoverOpen(false);
    }
    if (
      this.drawerOpen &&
      !this.utilityDrawerEl.contains(target) &&
      !this.drawerToggleBtnEl.contains(target)
    ) {
      this.setDrawerOpen(false);
    }
  };

  private readonly onDocKeyDown = (e: KeyboardEvent): void => {
    if (this.serverModalOpen && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.closeServerModal();
      return;
    }
    if (this.homeModalOpen && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.closeHomeModal();
      return;
    }
    if (this.drawerOpen && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.setDrawerOpen(false);
      return;
    }
    if (!this.avatarPopoverOpen) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.setAvatarPopoverOpen(false);
    }
  };

  private readonly onWindowResize = (): void => {
    this.radarDimsDirty = true;
    this.syncPixelScaleButton();
  };

  private readonly onOrientationChange = (): void => {
    this.radarDimsDirty = true;
    if (this.gyroEnabled) {
      this.gyroBaseline = null;
    }
  };

  private readonly onDeviceOrientation = (e: DeviceOrientationEvent): void => {
    if (!this.gyroEnabled) return;

    const screenAngle =
      typeof screen !== 'undefined' &&
      screen.orientation &&
      typeof screen.orientation.angle === 'number'
        ? screen.orientation.angle
        : typeof (window as unknown as { orientation?: number }).orientation === 'number'
          ? (window as unknown as { orientation?: number }).orientation!
          : 0;
    const normAngle = ((Math.round(screenAngle) % 360) + 360) % 360;

    let raw: number | null;
    if (normAngle === 90) {
      raw = e.beta;
    } else if (normAngle === 270) {
      raw = e.beta !== null ? -e.beta : null;
    } else if (normAngle === 180) {
      raw = e.gamma !== null ? -e.gamma : null;
    } else {
      raw = e.gamma;
    }

    if (raw === null || !Number.isFinite(raw)) return;

    if (!this.gyroHasData) {
      this.gyroHasData = true;
      if (this.gyroSensorTimer !== null) {
        window.clearTimeout(this.gyroSensorTimer);
        this.gyroSensorTimer = null;
      }
      this.gyroBaseline = raw;
      this.gyroSmoothed = 0;
      this.showToast(t('gyroOn'), 'cyan', 'gyro');
      this.callbacks.onGyroSteer(0);
      return;
    }

    if (this.gyroBaseline === null) {
      this.gyroBaseline = raw;
      return;
    }

    let delta = raw - this.gyroBaseline;
    if (delta > 180) delta -= 360;
    else if (delta < -180) delta += 360;

    let target = 0;
    const absDelta = Math.abs(delta);
    if (absDelta > GYRO_DEADZONE_DEG) {
      const sign = delta > 0 ? 1 : -1;
      target =
        sign *
        Math.min(1, (absDelta - GYRO_DEADZONE_DEG) / (GYRO_MAX_TILT_DEG - GYRO_DEADZONE_DEG));
    }

    this.gyroSmoothed += (target - this.gyroSmoothed) * 0.35;
    if (target === 0 && Math.abs(this.gyroSmoothed) < 0.01) {
      this.gyroSmoothed = 0;
    }
    this.callbacks.onGyroSteer(this.gyroSmoothed);
  };

  constructor(
    container: HTMLElement,
    initialName: string,
    colorIdx: number,
    initialAvatar: number,
    callbacks: HudCallbacks
  ) {
    this.callbacks = callbacks;
    this.currentName = initialName.trim().slice(0, 14) || 'RIDER';
    this.currentColorIdx = colorIdx;
    this.currentAvatarIdx = normalizeAvatarIdx(initialAvatar);

    this.root = document.createElement('div');
    this.root.className = 'vm-hud-root';
    this.root.dataset.drawer = 'closed';
    this.root.dataset.hasItems = 'false';
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.hasItems = 'false';
    }

    // -----------------------------------------------------------------------
    // 1. TOP-LEFT SINGLE-ROW CORE BAR + COLLAPSIBLE UTILITY DRAWER + FEED
    // -----------------------------------------------------------------------
    const topLeftCol = document.createElement('div');
    topLeftCol.className = 'vm-top-left-col';

    const topLeft = document.createElement('div');
    topLeft.className = 'vm-top-left';
    topLeft.dataset.hudPanel = 'top-bar';

    this.riderPillEl = document.createElement('div');
    this.riderPillEl.className = 'vm-rider-pill';

    this.avatarBtnEl = document.createElement('button');
    this.avatarBtnEl.type = 'button';
    this.avatarBtnEl.className = 'vm-avatar-btn';
    this.avatarBtnEl.dataset.hudAction = 'avatar-picker';
    this.avatarBtnEl.title = 'Avatar';
    this.avatarBtnEl.setAttribute('aria-label', 'Select avatar');
    this.avatarBtnEl.setAttribute('aria-expanded', 'false');
    this.avatarBtnEl.style.borderColor = getRiderColor(colorIdx, false);

    this.avatarImgEl = document.createElement('img');
    this.avatarImgEl.className = 'hud-avatar-img';
    this.avatarImgEl.width = 28;
    this.avatarImgEl.height = 28;
    this.avatarImgEl.alt = '';
    this.avatarImgEl.draggable = false;
    this.avatarImgEl.src = getAvatarDataUrl(this.currentAvatarIdx, 1);
    this.avatarBtnEl.appendChild(this.avatarImgEl);

    this.avatarBtnEl.addEventListener('click', (e: MouseEvent) => {
      e.stopPropagation();
      if (this.editingName) {
        this.finishEditingName(true);
      }
      this.setAvatarPopoverOpen(!this.avatarPopoverOpen);
      this.avatarBtnEl.blur();
    });

    // Empty container populated lazily on first open
    this.avatarPopoverEl = document.createElement('div');
    this.avatarPopoverEl.className = 'vm-slab vm-avatar-popover';
    this.avatarPopoverEl.setAttribute('role', 'listbox');
    this.avatarPopoverEl.setAttribute('aria-label', 'Avatars');

    // Inline editable nameplate
    this.nameplateEl = document.createElement('div');
    this.nameplateEl.className = 'vm-slab vm-nameplate';
    this.nameplateEl.title = 'Rename';

    this.nameTextEl = document.createElement('span');
    this.nameTextEl.className = 'vm-name-text';
    this.nameTextEl.textContent = this.currentName;

    this.nameInputEl = document.createElement('input');
    this.nameInputEl.className = 'vm-name-input';
    this.nameInputEl.type = 'text';
    this.nameInputEl.maxLength = 14;
    this.nameInputEl.spellcheck = false;
    this.nameInputEl.autocomplete = 'off';
    this.nameInputEl.setAttribute('aria-label', 'Rider name');

    const pencilWrap = document.createElement('span');
    pencilWrap.className = 'vm-pencil';
    pencilWrap.innerHTML = getPixelIconSvg('edit', 'vm-icon-sm');

    this.nameplateEl.append(this.nameTextEl, this.nameInputEl, pencilWrap);
    this.bindNameplateEvents();

    this.riderPillEl.append(this.avatarBtnEl, this.nameplateEl, this.avatarPopoverEl);

    // Connection & count badge (clickable to open standalone Online Players modal)
    this.netBadgeEl = document.createElement('button');
    this.netBadgeEl.type = 'button';
    this.netBadgeEl.className = 'vm-slab vm-net-badge';
    this.netBadgeEl.dataset.status = 'connecting';
    this.netBadgeEl.dataset.hudAction = 'open-players';
    this.netBadgeEl.setAttribute('aria-label', 'Online players and room roster');
    this.netBadgeEl.title = t('onlinePlayersTitle', { count: 1 });

    const netDot = document.createElement('span');
    netDot.className = 'vm-net-dot';

    const netIcon = document.createElement('span');
    netIcon.className = 'vm-net-icon';
    netIcon.innerHTML = getPixelIconSvg('user', 'vm-icon-xs');

    this.netLabelEl = document.createElement('span');
    this.netLabelEl.className = 'vm-net-label';
    this.netLabelEl.textContent = getLang() === 'zh' ? '玩家' : 'PLAYERS';

    this.netCountEl = document.createElement('span');
    this.netCountEl.className = 'vm-net-count';
    this.netCountEl.textContent = '1';

    this.netBadgeEl.append(netDot, netIcon, this.netLabelEl, this.netCountEl);
    this.netBadgeEl.addEventListener('click', (e: MouseEvent) => {
      e.stopPropagation();
      if (this.editingName) {
        this.finishEditingName(true);
      }
      if (this.avatarPopoverOpen) {
        this.setAvatarPopoverOpen(false);
      }
      this.setDrawerOpen(false);
      this.callbacks.onOpenPlayers?.();
      this.netBadgeEl.blur();
    });

    // Dedicated Online Players button in Utility Drawer ("世界与功能")
    this.playersBtnEl = document.createElement('button');
    this.playersBtnEl.type = 'button';
    this.playersBtnEl.className = 'vm-btn vm-btn-players vm-drawer-item';
    this.playersBtnEl.dataset.hudAction = 'open-players-drawer';
    this.playersBtnEl.title = t('onlinePlayersTitle', { count: 1 });
    this.playersBtnEl.setAttribute('aria-label', 'Online players');
    const playersIcon = document.createElement('span');
    playersIcon.className = 'vm-btn-icon';
    playersIcon.innerHTML = getPixelIconSvg('user', 'vm-icon-sm');
    this.playersLabelEl = document.createElement('span');
    this.playersLabelEl.className = 'vm-drawer-label';
    this.playersLabelEl.textContent = getLang() === 'zh' ? '在线玩家' : 'PLAYERS';
    this.playersBadgeEl = document.createElement('span');
    this.playersBadgeEl.className = 'vm-drawer-badge vm-players-drawer-badge';
    this.playersBadgeEl.textContent = '1';
    this.playersBtnEl.append(playersIcon, this.playersLabelEl, this.playersBadgeEl);
    this.playersBtnEl.addEventListener('click', () => {
      this.setDrawerOpen(false);
      this.callbacks.onOpenPlayers?.();
      this.playersBtnEl.blur();
    });

    // Compact action buttons
    const actions = document.createElement('div');
    actions.className = 'vm-actions';

    this.homeBtnEl = document.createElement('button');
    this.homeBtnEl.type = 'button';
    this.homeBtnEl.className = 'vm-btn vm-btn-home vm-drawer-item';
    this.homeBtnEl.dataset.hudAction = 'open-home';
    this.homeBtnEl.title = t('homeTitle');
    this.homeBtnEl.setAttribute('aria-label', 'Room lobby');
    const homeIcon = document.createElement('span');
    homeIcon.className = 'vm-btn-icon';
    homeIcon.innerHTML = getPixelIconSvg('home', 'vm-icon-sm');
    this.homeBtnLabelEl = document.createElement('span');
    this.homeBtnLabelEl.className = 'vm-drawer-label';
    this.homeBtnLabelEl.textContent = t('homeTitle');
    this.homeBtnEl.append(homeIcon, this.homeBtnLabelEl);
    this.homeBtnEl.addEventListener('click', () => {
      this.setDrawerOpen(false);
      if (this.homeModalOpen) this.closeHomeModal();
      else this.openHomeModal();
      this.homeBtnEl.blur();
    });

    this.muteBtnEl = document.createElement('button');
    this.muteBtnEl.type = 'button';
    this.muteBtnEl.className = 'vm-btn vm-btn-mute';
    this.muteBtnEl.dataset.hudAction = 'toggle-mute';
    this.muteBtnEl.title = 'Audio';
    this.muteBtnEl.setAttribute('aria-label', 'Toggle audio');
    this.muteBtnEl.innerHTML = `<span class="vm-btn-icon">${getPixelIconSvg('soundOn', 'vm-icon-xs')}</span><span class="vm-btn-text">${getLang() === 'zh' ? '音效' : 'SFX'}</span>`;
    this.muteBtnEl.addEventListener('click', () => {
      const nowMuted = this.callbacks.onToggleMute();
      this.setMuted(nowMuted);
      this.muteBtnEl.blur();
    });

    this.pxBtnEl = document.createElement('button');
    this.pxBtnEl.type = 'button';
    this.pxBtnEl.className = 'vm-btn vm-btn-px';
    this.pxBtnEl.dataset.hudAction = 'toggle-pixel';
    this.pxBtnEl.addEventListener('click', () => {
      const nextScale = this.callbacks.onTogglePixelScale();
      this.applyPixelScale(nextScale);
      this.pxBtnEl.blur();
    });

    this.camBtnEl = document.createElement('button');
    this.camBtnEl.type = 'button';
    this.camBtnEl.className = 'vm-cam-minimap-btn';
    this.camBtnEl.dataset.hudAction = 'cycle-camera';
    this.camBtnEl.dataset.camMode = '0';
    this.camBtnEl.title = 'Camera (V)';
    this.camBtnEl.setAttribute('aria-label', 'Switch camera (V)');
    const camIcon = document.createElement('span');
    camIcon.className = 'vm-cam-minimap-icon';
    camIcon.innerHTML = getPixelIconSvg('ctl_cam_eye', 'vm-cam-minimap-svg');
    const camPipsWrap = document.createElement('span');
    camPipsWrap.className = 'vm-cam-pips';
    for (let i = 0; i < 3; i++) {
      const pip = document.createElement('span');
      pip.className = i === 0 ? 'vm-cam-pip is-on' : 'vm-cam-pip';
      this.camPips.push(pip);
      camPipsWrap.appendChild(pip);
    }
    const camKey = document.createElement('span');
    camKey.className = 'vm-btn-key-tag';
    camKey.textContent = 'V';
    this.camBtnEl.append(camIcon, camPipsWrap, camKey);
    this.camBtnEl.addEventListener('pointerdown', (e: PointerEvent) => {
      e.stopPropagation();
    });
    this.camBtnEl.addEventListener('click', (e: MouseEvent) => {
      e.stopPropagation();
      const nextMode = this.callbacks.onCycleCamera();
      if (this.isOnFoot) {
        this.setOnFootCameraMode((((Math.floor(nextMode) % 3) + 3) % 3) as 0 | 1 | 2);
      } else {
        this.applyCameraMode(nextMode);
      }
      this.camBtnEl.blur();
    });

    this.weatherBtnEl = document.createElement('button');
    this.weatherBtnEl.type = 'button';
    this.weatherBtnEl.className = 'vm-btn vm-btn-weather';
    this.weatherBtnEl.dataset.hudAction = 'cycle-weather';
    this.weatherBtnEl.dataset.weather = this.currentWeather;
    this.weatherBtnEl.setAttribute('aria-label', 'Cycle weather');
    this.weatherIconEl = document.createElement('span');
    this.weatherIconEl.className = 'vm-btn-icon';
    this.weatherIconEl.innerHTML = getPixelIconSvg(WEATHER_ICON_MAP[this.currentWeather]);
    this.weatherLabelEl = document.createElement('span');
    this.weatherLabelEl.className = 'vm-weather-label';
    this.weatherLabelEl.textContent = weatherName(this.currentWeather);
    this.weatherBtnEl.append(this.weatherIconEl, this.weatherLabelEl);
    this.weatherBtnEl.addEventListener('click', () => {
      const next = this.callbacks.onCycleWeather?.();
      if (next) {
        this.setWeather(next);
      }
      this.weatherBtnEl.blur();
    });

    this.langBtnEl = document.createElement('button');
    this.langBtnEl.type = 'button';
    this.langBtnEl.className = 'vm-btn vm-btn-lang';
    this.langBtnEl.dataset.hudAction = 'toggle-lang';
    this.langBtnEl.title = 'Language';
    this.langBtnEl.setAttribute('aria-label', 'Switch language');
    this.langBtnEl.innerHTML = `<span class="vm-btn-icon">${getPixelIconSvg('globe', 'vm-icon-xs')}</span><span class="vm-btn-text">${t('langBtn')}</span>`;
    this.langBtnEl.addEventListener('click', () => {
      toggleLang();
      this.langBtnEl.blur();
    });

    this.gyroBtnEl = document.createElement('button');
    this.gyroBtnEl.type = 'button';
    this.gyroBtnEl.className = 'vm-btn vm-btn-gyro';
    this.gyroBtnEl.dataset.hudAction = 'toggle-gyro';
    this.gyroBtnEl.title = 'Gyro';
    this.gyroBtnEl.setAttribute('aria-label', 'Toggle gyroscope steering');
    this.gyroBtnEl.setAttribute('aria-pressed', 'false');
    this.gyroBtnEl.innerHTML = `<span class="vm-btn-icon">${getPixelIconSvg('gyro', 'vm-icon-xs')}</span><span class="vm-btn-text">${getLang() === 'zh' ? '体感' : 'GYRO'}</span>`;
    this.gyroBtnEl.addEventListener('click', () => {
      this.toggleGyro();
      this.gyroBtnEl.blur();
    });

    this.regroupBtnEl = document.createElement('button');
    this.regroupBtnEl.type = 'button';
    this.regroupBtnEl.className = 'vm-btn vm-btn-regroup';
    this.regroupBtnEl.dataset.hudAction = 'regroup';
    this.regroupBtnEl.title = 'Regroup 5m';
    this.regroupBtnEl.setAttribute('aria-label', 'Regroup behind pack');
    this.regroupBtnEl.innerHTML = `<span class="vm-btn-icon">${getPixelIconSvg('regroup', 'vm-icon-xs')}</span><span class="vm-btn-text">${getLang() === 'zh' ? '归队' : 'PACK'}</span>`;
    this.regroupBtnEl.disabled = true;
    this.regroupBtnEl.addEventListener('click', () => {
      if (!this.regroupBtnEl.disabled) {
        this.setDrawerOpen(false);
        this.callbacks.onRegroupPack();
      }
      this.regroupBtnEl.blur();
    });

    this.dismountBtnEl = document.createElement('button');
    this.dismountBtnEl.type = 'button';
    this.dismountBtnEl.className = 'vm-btn vm-btn-dismount';
    this.dismountBtnEl.dataset.hudAction = 'dismount-toggle';
    this.dismountBtnEl.title = `${t('dismountBtn')} (F)`;
    this.dismountBtnEl.setAttribute('aria-label', t('dismountBtn'));
    this.dismountIconEl = document.createElement('span');
    this.dismountIconEl.className = 'vm-btn-icon';
    this.dismountIconEl.innerHTML = getPixelIconSvg('ctl_dismount', 'vm-icon-sm');
    const dismountKey = document.createElement('span');
    dismountKey.className = 'vm-btn-key-tag';
    dismountKey.textContent = 'F';
    this.dismountBtnEl.append(this.dismountIconEl, dismountKey);
    this.dismountBtnEl.addEventListener('click', () => {
      this.setDrawerOpen(false);
      this.callbacks.onToggleDismount?.();
      this.dismountBtnEl.blur();
    });

    this.returnTrackBtnEl = document.createElement('button');
    this.returnTrackBtnEl.type = 'button';
    this.returnTrackBtnEl.className = 'vm-btn vm-btn-track is-hidden';
    this.returnTrackBtnEl.dataset.hudAction = 'return-track';
    this.returnTrackBtnEl.title = `${t('backToTrackBtn')} (H)`;
    this.returnTrackBtnEl.setAttribute('aria-label', t('backToTrackBtn'));
    const trackIcon = document.createElement('span');
    trackIcon.className = 'vm-btn-icon';
    trackIcon.innerHTML = getPixelIconSvg('ctl_return_track', 'vm-icon-sm');
    const trackKey = document.createElement('span');
    trackKey.className = 'vm-btn-key-tag';
    trackKey.textContent = 'H';
    this.returnTrackBtnEl.append(trackIcon, trackKey);
    this.returnTrackBtnEl.addEventListener('click', () => {
      this.setDrawerOpen(false);
      this.callbacks.onReturnToTrack?.();
      this.returnTrackBtnEl.blur();
    });

    this.serverBtnEl = document.createElement('button');
    this.serverBtnEl.type = 'button';
    this.serverBtnEl.className = 'vm-btn vm-btn-server vm-drawer-item';
    this.serverBtnEl.dataset.hudAction = 'open-server';
    this.serverBtnEl.title = t('serverModalTitle');
    this.serverDotEl = document.createElement('span');
    this.serverDotEl.className = 'vm-srv-dot';
    this.serverDotEl.dataset.status = 'disconnected';
    const srvIcon = document.createElement('span');
    srvIcon.className = 'vm-btn-icon';
    srvIcon.innerHTML = getPixelIconSvg('server', 'vm-icon-sm');
    this.serverBtnLabelEl = document.createElement('span');
    this.serverBtnLabelEl.className = 'vm-server-btn-label';
    this.serverBtnLabelEl.textContent = t('serverAccountBtn');
    this.serverBtnEl.append(this.serverDotEl, srvIcon, this.serverBtnLabelEl);
    this.serverBtnEl.addEventListener('click', () => {
      this.setDrawerOpen(false);
      this.openServerModal();
      this.serverBtnEl.blur();
    });

    // Economy: Coins pill & Active Shield timer pill
    this.coinPillEl = document.createElement('button');
    this.coinPillEl.type = 'button';
    this.coinPillEl.className = 'vm-slab vm-coin-pill';
    this.coinPillEl.title = t('shopBtnTitle');
    this.coinPillEl.setAttribute('aria-label', 'Coins and shop');
    const coinIcon = document.createElement('span');
    coinIcon.className = 'vm-btn-icon';
    coinIcon.innerHTML = getPixelIconSvg('coin', 'vm-icon-sm');
    this.coinValEl = document.createElement('span');
    this.coinValEl.className = 'vm-coin-val';
    this.coinValEl.textContent = '0';
    this.coinPillEl.append(coinIcon, this.coinValEl);
    this.coinPillEl.addEventListener('click', () => {
      this.setDrawerOpen(false);
      this.callbacks.onOpenEconomy?.('shop');
      this.coinPillEl.blur();
    });

    this.shieldPillEl = document.createElement('button');
    this.shieldPillEl.type = 'button';
    this.shieldPillEl.className = 'vm-slab vm-shield-pill is-hidden';
    this.shieldPillEl.title = t('shieldTitle');
    this.shieldPillEl.setAttribute('aria-label', 'Protection shield');
    const shieldIcon = document.createElement('span');
    shieldIcon.className = 'vm-btn-icon';
    shieldIcon.innerHTML = getPixelIconSvg('shield', 'vm-icon-sm');
    this.shieldValEl = document.createElement('span');
    this.shieldValEl.className = 'vm-shield-val';
    this.shieldValEl.textContent = '0:00';
    this.shieldPillEl.append(shieldIcon, this.shieldValEl);
    this.shieldPillEl.addEventListener('click', () => {
      this.setDrawerOpen(false);
      this.callbacks.onOpenEconomy?.('shop');
      this.shieldPillEl.blur();
    });

    // World Shop / Bag (B) button
    this.shopBtnEl = document.createElement('button');
    this.shopBtnEl.type = 'button';
    this.shopBtnEl.className = 'vm-btn vm-btn-shop vm-drawer-item';
    this.shopBtnEl.dataset.hudAction = 'open-shop';
    this.shopBtnEl.title = t('shopBtnTitle');
    this.shopBtnEl.setAttribute('aria-label', 'World shop and bag');
    const shopIcon = document.createElement('span');
    shopIcon.className = 'vm-btn-icon';
    shopIcon.innerHTML = getPixelIconSvg('shop', 'vm-icon-sm');
    this.shopLabelEl = document.createElement('span');
    this.shopLabelEl.className = 'vm-shop-label';
    this.shopLabelEl.textContent = t('shopBtn');
    this.shopBagBadgeEl = document.createElement('span');
    this.shopBagBadgeEl.className = 'vm-shop-bag-badge is-hidden';
    const shopKey = document.createElement('span');
    shopKey.className = 'vm-btn-key-tag';
    shopKey.textContent = 'B';
    this.shopBtnEl.append(shopIcon, this.shopLabelEl, this.shopBagBadgeEl, shopKey);
    this.shopBtnEl.addEventListener('click', () => {
      this.setDrawerOpen(false);
      this.callbacks.onOpenEconomy?.('shop');
      this.shopBtnEl.blur();
    });

    // World Map button (N) with unread intruder alert badge
    this.mapBtnEl = document.createElement('button');
    this.mapBtnEl.type = 'button';
    this.mapBtnEl.className = 'vm-btn vm-btn-map vm-drawer-item';
    this.mapBtnEl.dataset.hudAction = 'open-map';
    this.mapBtnEl.title = t('worldMapBtnTitle');
    this.mapBtnEl.setAttribute('aria-label', 'World Map');
    const mapIcon = document.createElement('span');
    mapIcon.className = 'vm-btn-icon';
    mapIcon.innerHTML = getPixelIconSvg('map', 'vm-icon-sm');
    this.mapLabelEl = document.createElement('span');
    this.mapLabelEl.className = 'vm-map-label';
    this.mapLabelEl.textContent = t('worldMapBtn');
    this.mapBadgeEl = document.createElement('span');
    this.mapBadgeEl.className = 'vm-badge-count is-hidden';
    const mapKey = document.createElement('span');
    mapKey.className = 'vm-btn-key-tag';
    mapKey.textContent = 'N';
    this.mapBtnEl.append(mapIcon, this.mapLabelEl, this.mapBadgeEl, mapKey);
    this.mapBtnEl.addEventListener('click', () => {
      this.setDrawerOpen(false);
      this.callbacks.onOpenWorldMap?.();
      this.mapBtnEl.blur();
    });

    // Custom AI Avatar Studio button
    this.avatarStudioBtnEl = document.createElement('button');
    this.avatarStudioBtnEl.type = 'button';
    this.avatarStudioBtnEl.className = 'vm-btn vm-btn-avatar-studio vm-drawer-item';
    this.avatarStudioBtnEl.dataset.hudAction = 'open-avatar-studio';
    this.avatarStudioBtnEl.title = t('avatarStudioBtnTitle');
    this.avatarStudioBtnEl.setAttribute('aria-label', 'Custom Avatar Studio');
    const studioIcon = document.createElement('span');
    studioIcon.className = 'vm-btn-icon';
    studioIcon.innerHTML = getPixelIconSvg('avatarStudio', 'vm-icon-sm');
    this.avatarStudioLabelEl = document.createElement('span');
    this.avatarStudioLabelEl.className = 'vm-avatar-studio-label';
    this.avatarStudioLabelEl.textContent = t('avatarStudioBtn');
    this.avatarStudioBtnEl.append(studioIcon, this.avatarStudioLabelEl);
    this.avatarStudioBtnEl.addEventListener('click', () => {
      this.setDrawerOpen(false);
      this.callbacks.onOpenAvatarStudio?.();
      this.avatarStudioBtnEl.blur();
    });

    // AI Builder button
    this.aiBuildBtnEl = document.createElement('button');
    this.aiBuildBtnEl.type = 'button';
    this.aiBuildBtnEl.className = 'vm-btn vm-btn-ai vm-drawer-item';
    this.aiBuildBtnEl.dataset.hudAction = 'open-ai-builder';
    this.aiBuildBtnEl.title = t('aiBuildBtnTitle');
    this.aiBuildBtnEl.setAttribute('aria-label', 'AI Builder');
    const aiIcon = document.createElement('span');
    aiIcon.className = 'vm-btn-icon';
    aiIcon.innerHTML = getPixelIconSvg('sparkle', 'vm-icon-sm');
    this.aiBuildLabelEl = document.createElement('span');
    this.aiBuildLabelEl.className = 'vm-ai-label';
    this.aiBuildLabelEl.textContent = t('aiBuildBtn');
    this.aiBuildBtnEl.append(aiIcon, this.aiBuildLabelEl);
    this.aiBuildBtnEl.addEventListener('click', () => {
      this.setDrawerOpen(false);
      this.callbacks.onOpenAiBuilder?.();
      this.aiBuildBtnEl.blur();
    });

    // 3D Victoria Arcade (维多利亚娱乐城: Snowball Arena + CS 1.6) quick-entry button
    this.arcadeBtnEl = document.createElement('button');
    this.arcadeBtnEl.type = 'button';
    this.arcadeBtnEl.className = 'vm-btn vm-btn-arcade vm-drawer-item';
    this.arcadeBtnEl.dataset.hudAction = 'open-arcade';
    this.arcadeBtnEl.title = t('arcadeBtnTitle');
    this.arcadeBtnEl.setAttribute('aria-label', getLang() === 'zh' ? '维多利亚娱乐城' : 'Victoria Arcade');
    this.arcadeBtnEl.style.gridColumn = '1 / -1';
    this.arcadeBtnEl.style.borderColor = '#38e2d4';
    this.arcadeBtnEl.style.background =
      'linear-gradient(90deg, rgba(14, 38, 52, 0.96), rgba(44, 24, 14, 0.94))';
    const arcadeIcon = document.createElement('span');
    arcadeIcon.className = 'vm-btn-icon';
    arcadeIcon.innerHTML = getPixelIconSvg('bolt', 'vm-icon-sm');
    this.arcadeLabelEl = document.createElement('span');
    this.arcadeLabelEl.className = 'vm-drawer-label';
    this.arcadeLabelEl.textContent = t('arcadeBtn');
    this.arcadeSubEl = document.createElement('span');
    this.arcadeSubEl.className = 'vm-btn-key-tag';
    this.arcadeSubEl.textContent = t('arcadeSub');
    this.arcadeBtnEl.append(arcadeIcon, this.arcadeLabelEl, this.arcadeSubEl);
    this.arcadeBtnEl.addEventListener('click', () => {
      this.setDrawerOpen(false);
      this.callbacks.onOpenArcadeCity?.();
      this.arcadeBtnEl.blur();
    });

    // Utility Drawer Toggle Button [☰] (always visible in 1-row top bar)
    this.drawerToggleBtnEl = document.createElement('button');
    this.drawerToggleBtnEl.type = 'button';
    this.drawerToggleBtnEl.className = 'vm-btn vm-btn-drawer';
    this.drawerToggleBtnEl.dataset.hudAction = 'drawer-toggle';
    this.drawerToggleBtnEl.setAttribute('aria-label', 'Utility menu');
    this.drawerToggleBtnEl.setAttribute('aria-expanded', 'false');
    this.drawerToggleBtnEl.title = getLang() === 'zh' ? '菜单与工具' : 'Menu & Tools';
    const drawerIcon = document.createElement('span');
    drawerIcon.className = 'vm-drawer-burger';
    drawerIcon.textContent = '☰';
    this.drawerBadgeEl = document.createElement('span');
    this.drawerBadgeEl.className = 'vm-badge-count vm-drawer-badge is-hidden';
    this.drawerToggleBtnEl.append(drawerIcon, this.drawerBadgeEl);
    this.drawerToggleBtnEl.addEventListener('click', (e: MouseEvent) => {
      e.stopPropagation();
      if (this.editingName) {
        this.finishEditingName(true);
      }
      if (this.avatarPopoverOpen) {
        this.setAvatarPopoverOpen(false);
      }
      this.setDrawerOpen(!this.drawerOpen);
      this.drawerToggleBtnEl.blur();
    });

    // Quick Display Pair (pinned in Top-Left on wide/desktop fine-pointer only)
    const quickPair = document.createElement('div');
    quickPair.className = 'vm-quick-pair';
    quickPair.append(this.pxBtnEl);

    // Core 1-row Top-Left actions
    actions.append(
      this.dismountBtnEl,
      this.returnTrackBtnEl,
      quickPair,
      this.drawerToggleBtnEl
    );

    const statusGroup = document.createElement('div');
    statusGroup.className = 'vm-status-group';
    statusGroup.append(this.netBadgeEl, this.coinPillEl, this.shieldPillEl);

    topLeft.append(this.riderPillEl, statusGroup, actions);

    // Extra Utility Drawer Settings Buttons (Keycaps toggle, VFX Perf toggle, mirrored Cam/Px)
    this.keycapsToggleBtnEl = document.createElement('button');
    this.keycapsToggleBtnEl.type = 'button';
    this.keycapsToggleBtnEl.className = 'vm-btn vm-btn-keycaps-toggle';
    this.keycapsToggleBtnEl.dataset.hudAction = 'toggle-keycaps';
    this.keycapsToggleBtnEl.setAttribute('aria-pressed', 'false');
    this.keycapsToggleBtnEl.innerHTML = `<span class="vm-btn-icon">${getPixelIconSvg('gear', 'vm-icon-xs')}</span><span class="vm-btn-text">${getLang() === 'zh' ? '键位' : 'KEYS'}</span>`;
    this.keycapsToggleBtnEl.title = getLang() === 'zh' ? '显示/隐藏键位提示' : 'Toggle Keycaps';
    this.keycapsToggleBtnEl.addEventListener('click', () => {
      this.toggleKeycapsVisibility();
      this.keycapsToggleBtnEl.blur();
    });

    this.crosshairEnabled = this.loadCrosshairPreference();
    this.crosshairToggleBtnEl = document.createElement('button');
    this.crosshairToggleBtnEl.type = 'button';
    this.crosshairToggleBtnEl.className = 'vm-btn vm-btn-keycaps-toggle vm-btn-crosshair-toggle';
    this.crosshairToggleBtnEl.dataset.hudAction = 'toggle-crosshair';
    this.crosshairToggleBtnEl.addEventListener('click', () => {
      this.toggleCrosshairVisibility();
      this.crosshairToggleBtnEl.blur();
    });
    this.syncCrosshairToggleUi();

    this.perfToggleBtnEl = document.createElement('button');
    this.perfToggleBtnEl.type = 'button';
    this.perfToggleBtnEl.className = 'vm-btn vm-btn-perf-toggle';
    this.perfToggleBtnEl.dataset.hudAction = 'toggle-perf';
    this.perfToggleBtnEl.setAttribute('aria-pressed', 'false');
    this.perfToggleBtnEl.innerHTML = `<span class="vm-btn-icon">${getPixelIconSvg('bolt', 'vm-icon-xs')}</span><span class="vm-btn-text">${getLang() === 'zh' ? '性能' : 'PERF'}</span>`;
    this.perfToggleBtnEl.title = getLang() === 'zh' ? '显示/隐藏性能监控' : 'Toggle Perf Overlay';
    this.perfToggleBtnEl.addEventListener('click', () => {
      const next = this.callbacks.onTogglePerf?.();
      if (typeof next === 'boolean') {
        this.setPerfToggleActive(next);
      }
      this.perfToggleBtnEl.blur();
    });

    this.tutorialBtnEl = document.createElement('button');
    this.tutorialBtnEl.type = 'button';
    this.tutorialBtnEl.className = 'vm-btn vm-btn-tutorial';
    this.tutorialBtnEl.dataset.hudAction = 'replay-tutorial';
    this.tutorialBtnEl.setAttribute('aria-label', 'Replay Onboarding Tutorial');
    this.tutorialBtnEl.title = t('tutorialBtnTitle');
    const tutorialIcon = document.createElement('span');
    tutorialIcon.className = 'vm-btn-icon';
    tutorialIcon.innerHTML = getPixelIconSvg('flag', 'vm-icon-sm');
    this.tutorialLabelEl = document.createElement('span');
    this.tutorialLabelEl.className = 'vm-tutorial-label';
    this.tutorialLabelEl.textContent = t('tutorialBtn');
    this.tutorialBtnEl.append(tutorialIcon, this.tutorialLabelEl);
    this.tutorialBtnEl.addEventListener('click', () => {
      this.setDrawerOpen(false);
      this.callbacks.onReplayTutorial?.();
      this.tutorialBtnEl.blur();
    });

    this.drawerPxBtnEl = document.createElement('button');
    this.drawerPxBtnEl.type = 'button';
    this.drawerPxBtnEl.className = 'vm-btn vm-drawer-display-btn';
    this.drawerPxBtnEl.dataset.hudAction = 'toggle-pixel-drawer';
    this.drawerPxBtnEl.addEventListener('click', () => {
      const nextScale = this.callbacks.onTogglePixelScale();
      this.applyPixelScale(nextScale);
      this.drawerPxBtnEl.blur();
    });

    this.drawerCamBtnEl = document.createElement('button');
    this.drawerCamBtnEl.type = 'button';
    this.drawerCamBtnEl.className = 'vm-btn vm-drawer-display-btn';
    this.drawerCamBtnEl.dataset.hudAction = 'cycle-camera-drawer';
    const dCamIcon = document.createElement('span');
    dCamIcon.className = 'vm-btn-icon';
    dCamIcon.innerHTML = getPixelIconSvg('camera', 'vm-icon-sm');
    this.drawerCamLabelEl = document.createElement('span');
    this.drawerCamLabelEl.textContent = getLang() === 'zh' ? '视角' : 'CAM';
    this.drawerCamBtnEl.append(dCamIcon, this.drawerCamLabelEl);
    this.drawerCamBtnEl.addEventListener('click', () => {
      const nextMode = this.callbacks.onCycleCamera();
      if (this.isOnFoot) {
        this.setOnFootCameraMode((((Math.floor(nextMode) % 3) + 3) % 3) as 0 | 1 | 2);
      } else {
        this.applyCameraMode(nextMode);
      }
      this.drawerCamBtnEl.blur();
    });

    this.syncPixelScaleButton();

    // Collapsible Utility Drawer (Closed by Default: data-drawer="closed")
    this.utilityDrawerEl = document.createElement('div');
    this.utilityDrawerEl.className = 'vm-slab vm-utility-drawer';
    this.utilityDrawerEl.dataset.hudPanel = 'utility-drawer';
    this.utilityDrawerEl.setAttribute('role', 'menu');
    this.utilityDrawerEl.setAttribute('aria-label', 'Utility menu');
    this.utilityDrawerEl.addEventListener('pointerdown', (e: PointerEvent) => e.stopPropagation());

    const launchSection = document.createElement('div');
    launchSection.className = 'vm-drawer-section';
    this.drawerLaunchTitleEl = document.createElement('div');
    this.drawerLaunchTitleEl.className = 'vm-drawer-section-title';
    this.drawerLaunchTitleEl.textContent = getLang() === 'zh' ? '世界与功能' : 'WORLD & MODES';
    const launchGrid = document.createElement('div');
    launchGrid.className = 'vm-drawer-grid';
    const makeEconomyDrawerBtn = (
      tab: 'market' | 'bag' | 'blueprints',
      iconId: 'coin' | 'bag' | 'blueprint',
      zhLabel: string,
      enLabel: string
    ): HTMLButtonElement => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'vm-btn vm-btn-shop vm-drawer-item';
      btn.dataset.hudAction = `open-${tab}`;
      const ic = document.createElement('span');
      ic.className = 'vm-btn-icon';
      ic.innerHTML = getPixelIconSvg(iconId, 'vm-icon-sm');
      const lbl = document.createElement('span');
      lbl.textContent = getLang() === 'zh' ? zhLabel : enLabel;
      btn.append(ic, lbl);
      btn.addEventListener('click', () => {
        this.setDrawerOpen(false);
        this.callbacks.onOpenEconomy?.(tab);
        btn.blur();
      });
      return btn;
    };
    const marketBtnEl = makeEconomyDrawerBtn('market', 'coin', '交易行', 'Market');
    const bagBtnEl = makeEconomyDrawerBtn('bag', 'bag', '道具袋', 'Item Bag');
    const blueprintsBtnEl = makeEconomyDrawerBtn('blueprints', 'blueprint', '蓝图', 'Blueprints');

    launchGrid.append(
      this.arcadeBtnEl,
      this.playersBtnEl,
      this.homeBtnEl,
      this.mapBtnEl,
      this.shopBtnEl,
      marketBtnEl,
      bagBtnEl,
      blueprintsBtnEl,
      this.avatarStudioBtnEl,
      this.aiBuildBtnEl,
      this.serverBtnEl
    );
    launchSection.append(this.drawerLaunchTitleEl, launchGrid);

    const settingsSection = document.createElement('div');
    settingsSection.className = 'vm-drawer-section';
    this.drawerSettingsTitleEl = document.createElement('div');
    this.drawerSettingsTitleEl.className = 'vm-drawer-section-title';
    this.drawerSettingsTitleEl.textContent = getLang() === 'zh' ? '快捷设置' : 'QUICK SETTINGS';
    const settingsGrid = document.createElement('div');
    settingsGrid.className = 'vm-drawer-settings';
    settingsGrid.append(
      this.muteBtnEl,
      this.weatherBtnEl,
      this.langBtnEl,
      this.gyroBtnEl,
      this.regroupBtnEl,
      this.keycapsToggleBtnEl,
      this.crosshairToggleBtnEl,
      this.perfToggleBtnEl,
      this.tutorialBtnEl,
      this.drawerPxBtnEl,
      this.drawerCamBtnEl
    );
    settingsSection.append(this.drawerSettingsTitleEl, settingsGrid);

    this.utilityDrawerEl.append(launchSection, settingsSection);

    // 3-line pooled broadcast ticker feed (dedicated icon span + safe textContent span)
    const feedEl = document.createElement('div');
    feedEl.className = 'vm-feed';
    feedEl.dataset.hudPanel = 'feed';
    feedEl.setAttribute('aria-live', 'polite');
    for (let i = 0; i < FEED_SLOTS; i++) {
      const line = document.createElement('div');
      line.className = 'vm-feed-line is-hidden';

      const iconEl = document.createElement('span');
      iconEl.className = 'vm-feed-icon is-hidden';

      const textEl = document.createElement('span');
      textEl.className = 'vm-feed-text';

      line.append(iconEl, textEl);
      this.feedLines.push({ root: line, iconEl, textEl });
      feedEl.appendChild(line);
    }

    topLeftCol.append(topLeft, this.utilityDrawerEl, feedEl);

    // -----------------------------------------------------------------------
    // 2. TOP-CENTER UNIFIED STACK (NAV, ALERTS, SNIPER PICKER, TOAST)
    // -----------------------------------------------------------------------
    const topCenterStack = document.createElement('div');
    topCenterStack.className = 'vm-top-center-stack';
    topCenterStack.dataset.hudPanel = 'top-center-stack';

    this.toastEl = document.createElement('div');
    this.toastEl.className = 'vm-toast';
    this.toastEl.dataset.hudPanel = 'toast';
    this.toastEl.setAttribute('role', 'status');
    this.toastEl.setAttribute('aria-live', 'polite');

    this.toastIconEl = document.createElement('span');
    this.toastIconEl.className = 'vm-toast-icon is-hidden';

    this.toastTextEl = document.createElement('span');
    this.toastTextEl.className = 'vm-toast-text';

    this.toastEl.append(this.toastIconEl, this.toastTextEl);

    // Live Navigation Compass Pill
    this.navPillEl = document.createElement('div');
    this.navPillEl.className = 'vm-slab vm-nav-pill is-hidden';
    this.navPillEl.dataset.hudPanel = 'nav-pill';
    this.navPillEl.setAttribute('role', 'status');
    this.navPillEl.setAttribute('aria-live', 'off');
    this.navPillEl.setAttribute('aria-hidden', 'true');
    this.navPillEl.addEventListener('pointerdown', (e: PointerEvent) => e.stopPropagation());

    this.navArrowEl = document.createElement('span');
    this.navArrowEl.className = 'vm-nav-arrow';
    this.navArrowEl.setAttribute('aria-hidden', 'true');
    this.navArrowEl.innerHTML =
      '<svg viewBox="0 0 16 16" class="vm-nav-arrow-svg" aria-hidden="true">' +
      '<polygon points="8,1 14,14 8,10.5 2,14" fill="currentColor" stroke="#05070d" stroke-width="1.2" stroke-linejoin="miter"/>' +
      '</svg>';

    this.navTextEl = document.createElement('span');
    this.navTextEl.className = 'vm-nav-text';

    this.navDistEl = document.createElement('span');
    this.navDistEl.className = 'vm-nav-dist';

    this.navCloseBtnEl = document.createElement('button');
    this.navCloseBtnEl.type = 'button';
    this.navCloseBtnEl.className = 'vm-nav-close';
    this.navCloseBtnEl.textContent = '✕';
    this.navCloseBtnEl.title = t('cancel');
    this.navCloseBtnEl.setAttribute('aria-label', t('cancel'));
    this.navCloseBtnEl.addEventListener('pointerdown', (e: PointerEvent) => e.stopPropagation());
    this.navCloseBtnEl.addEventListener('click', (e: MouseEvent) => {
      e.stopPropagation();
      this.callbacks.onCancelNavigation?.();
      this.navCloseBtnEl.blur();
    });

    this.navPillEl.append(this.navArrowEl, this.navTextEl, this.navDistEl, this.navCloseBtnEl);

    const alertStack = document.createElement('div');
    alertStack.className = 'vm-alert-stack';
    alertStack.dataset.hudPanel = 'alert-stack';

    this.dangerLockEl = document.createElement('div');
    this.dangerLockEl.className = 'vm-danger-lock is-hidden';
    const dangerIcon = document.createElement('span');
    dangerIcon.className = 'vm-alert-icon';
    dangerIcon.innerHTML = getPixelIconSvg('item_sniper', 'vm-icon-sm');
    this.dangerLockTextEl = document.createElement('span');
    this.dangerLockEl.append(dangerIcon, this.dangerLockTextEl);

    this.enragedWarnEl = document.createElement('div');
    this.enragedWarnEl.className = 'vm-enraged-warn is-hidden';
    const enragedIcon = document.createElement('span');
    enragedIcon.className = 'vm-alert-icon';
    enragedIcon.innerHTML = getPixelIconSvg('flame', 'vm-icon-sm');
    this.enragedWarnTextEl = document.createElement('span');
    this.enragedWarnEl.append(enragedIcon, this.enragedWarnTextEl);

    this.streetPursuitEl = document.createElement('div');
    this.streetPursuitEl.className = 'vm-street-pursuit is-hidden';
    this.streetPursuitEl.dataset.hudPanel = 'street-pursuit';
    this.streetPursuitEl.dataset.stars = '0';
    this.streetPursuitEl.dataset.counterSide = '0';
    const pursuitIcon = document.createElement('span');
    pursuitIcon.className = 'vm-pursuit-icon';
    pursuitIcon.innerHTML = getPixelIconSvg('item_police', 'vm-icon-sm');
    this.streetPursuitStarsEl = document.createElement('span');
    this.streetPursuitStarsEl.className = 'vm-pursuit-stars';
    this.streetPursuitStarsEl.setAttribute('role', 'img');
    this.streetPursuitStarsEl.innerHTML = getPixelIconSvg('star', 'vm-icon-xs').repeat(3);
    this.streetPursuitStatsEl = document.createElement('span');
    this.streetPursuitStatsEl.className = 'vm-pursuit-stats';
    this.streetPursuitCounterEl = document.createElement('span');
    this.streetPursuitCounterEl.className = 'vm-pursuit-counter';
    this.streetPursuitEl.append(
      pursuitIcon, this.streetPursuitStarsEl, this.streetPursuitStatsEl, this.streetPursuitCounterEl
    );
    alertStack.append(this.dangerLockEl, this.enragedWarnEl, this.streetPursuitEl);

    // Sniper Target Selector Strip (5 pooled candidate cards + ESC)
    this.sniperPickerEl = document.createElement('div');
    this.sniperPickerEl.className = 'vm-slab vm-sniper-picker is-hidden';
    this.sniperPickerEl.dataset.hudPanel = 'sniper-picker';
    for (let i = 0; i < SNIPER_SLOTS; i++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'vm-sniper-card is-hidden';

      const keyBadge = document.createElement('span');
      keyBadge.className = 'vm-sniper-key';
      keyBadge.textContent = String(i + 1);

      const avatar = document.createElement('img');
      avatar.className = 'vm-sniper-avatar';
      avatar.width = 18;
      avatar.height = 18;
      avatar.alt = '';
      avatar.draggable = false;

      const name = document.createElement('span');
      name.className = 'vm-sniper-name';

      const dist = document.createElement('span');
      dist.className = 'vm-sniper-dist';

      btn.append(keyBadge, avatar, name, dist);

      const cardRef: SniperCardRefs = {
        btn,
        avatar,
        name,
        dist,
        targetId: '',
        visible: false,
        lastName: '',
        lastDistM: 999999,
        lastAvatarIdx: -1,
        lastAvatarVer: -1,
      };
      btn.addEventListener('click', () => {
        if (cardRef.targetId) {
          this.callbacks.onSelectSniperTarget(cardRef.targetId);
        }
        btn.blur();
      });

      this.sniperCards.push(cardRef);
      this.sniperPickerEl.appendChild(btn);
    }

    this.sniperEscBtnEl = document.createElement('button');
    this.sniperEscBtnEl.type = 'button';
    this.sniperEscBtnEl.className = 'vm-sniper-esc';
    this.sniperEscBtnEl.textContent = t('escCancel');
    this.sniperEscBtnEl.addEventListener('click', () => {
      this.callbacks.onCancelSniper();
      this.sniperEscBtnEl.blur();
    });
    this.sniperPickerEl.appendChild(this.sniperEscBtnEl);

    // Lightweight Pixel Sniper Crosshair Scope Overlay
    this.scopeLayerEl = document.createElement('div');
    this.scopeLayerEl.className = 'vm-scope-layer is-hidden';

    const reticle = document.createElement('div');
    reticle.className = 'vm-scope-reticle';

    const hline = document.createElement('span');
    hline.className = 'vm-scope-hline';
    const vline = document.createElement('span');
    vline.className = 'vm-scope-vline';

    this.scopeBracketsEl = document.createElement('div');
    this.scopeBracketsEl.className = 'vm-scope-brackets';
    const cTL = document.createElement('span');
    cTL.className = 'vm-scope-corner vm-sc-tl';
    const cTR = document.createElement('span');
    cTR.className = 'vm-scope-corner vm-sc-tr';
    const cBL = document.createElement('span');
    cBL.className = 'vm-scope-corner vm-sc-bl';
    const cBR = document.createElement('span');
    cBR.className = 'vm-scope-corner vm-sc-br';
    this.scopeBracketsEl.append(cTL, cTR, cBL, cBR);

    const centerDot = document.createElement('span');
    centerDot.className = 'vm-scope-dot';

    this.scopeResultEl = document.createElement('div');
    this.scopeResultEl.className = 'vm-scope-result is-hidden';

    reticle.append(hline, vline, this.scopeBracketsEl, centerDot, this.scopeResultEl);

    const scopeMeta = document.createElement('div');
    scopeMeta.className = 'vm-slab vm-scope-meta';

    const scopeTargetWrap = document.createElement('span');
    scopeTargetWrap.className = 'vm-scope-target';
    const scopeIcon = document.createElement('span');
    scopeIcon.className = 'vm-scope-icon';
    scopeIcon.innerHTML = getPixelIconSvg('item_sniper', 'vm-icon-sm');
    this.scopeTargetTextEl = document.createElement('span');
    scopeTargetWrap.append(scopeIcon, this.scopeTargetTextEl);

    const scopeBar = document.createElement('div');
    scopeBar.className = 'vm-scope-bar';
    this.scopeFillEl = document.createElement('div');
    this.scopeFillEl.className = 'vm-scope-fill';
    scopeBar.appendChild(this.scopeFillEl);

    scopeMeta.append(scopeTargetWrap, scopeBar);
    this.scopeLayerEl.append(reticle, scopeMeta);

    // -----------------------------------------------------------------------
    // 3. TOP-RIGHT PACK STANDINGS + VERTICAL HIGHWAY RADAR
    // -----------------------------------------------------------------------
    const topRight = document.createElement('div');
    topRight.className = 'vm-top-right';

    const standingsEl = document.createElement('div');
    standingsEl.className = 'vm-slab vm-standings';
    standingsEl.dataset.hudPanel = 'standings';
    standingsEl.dataset.hudAction = 'open-players';
    standingsEl.title = t('standingsClickTitle');
    standingsEl.addEventListener('pointerdown', (e: PointerEvent) => e.stopPropagation());
    standingsEl.addEventListener('click', (e: MouseEvent) => {
      e.stopPropagation();
      this.setDrawerOpen(false);
      this.callbacks.onOpenPlayers?.();
    });

    this.standingsMiniEl = document.createElement('div');
    this.standingsMiniEl.className = 'vm-standings-mini';
    this.standingsMiniEl.textContent = '#1/1 · L1';
    standingsEl.appendChild(this.standingsMiniEl);

    for (let i = 0; i < STANDINGS_SLOTS; i++) {
      const row = document.createElement('div');
      row.className = 'vm-row is-hidden';

      const rank = document.createElement('span');
      rank.className = 'vm-row-rank';

      const avatar = document.createElement('img');
      avatar.className = 'vm-row-avatar';
      avatar.width = 18;
      avatar.height = 18;
      avatar.alt = '';
      avatar.draggable = false;

      const nameCell = document.createElement('span');
      nameCell.className = 'vm-row-name-cell';

      const name = document.createElement('span');
      name.className = 'vm-row-name';

      const fire = document.createElement('span');
      fire.className = 'vm-row-fire is-hidden';
      fire.innerHTML = getPixelIconSvg('flame', 'vm-icon-xs');

      nameCell.append(name, fire);

      const dist = document.createElement('span');
      dist.className = 'vm-row-dist';

      const ko = document.createElement('span');
      ko.className = 'vm-row-ko is-hidden';
      ko.innerHTML = getPixelIconSvg('skull', 'vm-icon-xs');
      const koVal = document.createElement('span');
      ko.appendChild(koVal);

      row.append(rank, avatar, nameCell, dist, ko);
      standingsEl.appendChild(row);
      this.standingRows.push({
        root: row,
        rank,
        avatar,
        name,
        fire,
        dist,
        ko,
        koVal,
        visible: false,
        lastRank: -1,
        lastOwnerId: '',
        lastName: '',
        lastLap: -1,
        lastDistTenth: -1,
        lastKos: -1,
        lastBorderColor: '',
        lastAvatarIdx: -1,
        lastAvatarVer: -1,
        lastIsLocal: false,
        lastIsBot: false,
        lastEnraged: false,
      });
    }

    // Vertical Highway Radar Strip
    const radarWrap = document.createElement('div');
    radarWrap.className = 'vm-radar-wrap';

    const capTop = document.createElement('span');
    capTop.className = 'vm-radar-cap vm-radar-cap-top';
    capTop.textContent = '+40';

    const capBot = document.createElement('span');
    capBot.className = 'vm-radar-cap vm-radar-cap-bot';
    capBot.textContent = '-40';

    this.radarTrackEl = document.createElement('div');
    this.radarTrackEl.className = 'vm-radar';

    this.radarLocalEl = document.createElement('span');
    this.radarLocalEl.className = 'vm-radar-local';
    this.radarTrackEl.appendChild(this.radarLocalEl);

    for (let i = 0; i < RADAR_POOL; i++) {
      const dot = document.createElement('span');
      dot.className = 'vm-radar-dot is-hidden';
      this.radarTrackEl.appendChild(dot);
      this.radarDots.push({
        el: dot,
        visible: false,
        xPx: -999,
        yPx: -999,
        color: '',
        clamped: false,
      });
    }

    this.radarDeltaEl = document.createElement('span');
    this.radarDeltaEl.className = 'vm-radar-delta is-hidden';

    radarWrap.append(capTop, capBot, this.radarDeltaEl, this.radarTrackEl);
    topRight.append(standingsEl, radarWrap, this.camBtnEl);

    // -----------------------------------------------------------------------
    // 4. BOTTOM-RIGHT WHEELIE CHARGE, SPEED, BARS, ITEM TRAY & WEAPONS
    // -----------------------------------------------------------------------
    const bottomRight = document.createElement('div');
    bottomRight.className = 'vm-bottom-right';

    const telemetryCluster = document.createElement('div');
    telemetryCluster.className = 'vm-telemetry-cluster';
    telemetryCluster.dataset.hudPanel = 'telemetry';

    // Wheelie Charge & Over-Flip Danger Bar
    this.wheelieWrapEl = document.createElement('div');
    this.wheelieWrapEl.className = 'vm-slab vm-wheelie-wrap';

    const wheelieTag = document.createElement('span');
    wheelieTag.className = 'vm-wheelie-tag';
    this.wheelieIconEl = document.createElement('span');
    this.wheelieIconEl.className = 'vm-wheelie-icon is-hidden';
    this.wheelieTextEl = document.createElement('span');
    this.wheelieTextEl.textContent = t('wheelie');
    wheelieTag.append(this.wheelieIconEl, this.wheelieTextEl);

    const wheelieTrack = document.createElement('div');
    wheelieTrack.className = 'vm-wheelie-track';
    this.wheelieFillEl = document.createElement('div');
    this.wheelieFillEl.className = 'vm-wheelie-fill';
    const markSlam = document.createElement('span');
    markSlam.className = 'vm-wheelie-mark vm-wheelie-mark-slam';
    const markFlip = document.createElement('span');
    markFlip.className = 'vm-wheelie-mark vm-wheelie-mark-flip';
    wheelieTrack.append(this.wheelieFillEl, markSlam, markFlip);

    this.wheelieWrapEl.append(wheelieTag, wheelieTrack);

    const telemetryBar = document.createElement('div');
    telemetryBar.className = 'vm-telemetry-bar';

    const speedHeader = document.createElement('div');
    speedHeader.className = 'vm-speed-header';

    this.koPillEl = document.createElement('div');
    this.koPillEl.className = 'vm-ko-pill is-hidden';
    this.koPillEl.innerHTML = getPixelIconSvg('skull', 'vm-icon-xs');
    this.koValEl = document.createElement('span');
    this.koValEl.textContent = `${t('koLabel')} 0`;
    this.koPillEl.appendChild(this.koValEl);

    const speedReadout = document.createElement('div');
    speedReadout.className = 'vm-speed-readout';

    this.speedValEl = document.createElement('span');
    this.speedValEl.className = 'vm-speed-val';
    this.speedValEl.textContent = '0';

    const speedUnit = document.createElement('span');
    speedUnit.className = 'vm-speed-unit';
    speedUnit.textContent = 'KM/H';

    speedReadout.append(this.speedValEl, speedUnit);
    speedHeader.append(this.koPillEl, speedReadout);

    // Segmented Nitro & HP bars
    const gaugesEl = document.createElement('div');
    gaugesEl.className = 'vm-slab vm-gauges';

    const nitroRow = document.createElement('div');
    nitroRow.className = 'vm-gauge-row vm-gauge-row-nitro';
    const nitroTag = document.createElement('span');
    nitroTag.className = 'vm-gauge-tag vm-gauge-tag-nitro';
    nitroTag.textContent = 'NITRO';
    this.nitroTrackEl = document.createElement('div');
    this.nitroTrackEl.className = 'vm-seg-track';
    for (let i = 0; i < BAR_SEGMENTS; i++) {
      const seg = document.createElement('span');
      seg.className = 'vm-seg vm-seg-nitro';
      this.nitroSegs.push(seg);
      this.nitroTrackEl.appendChild(seg);
    }
    nitroRow.append(nitroTag, this.nitroTrackEl);

    this.hpRowEl = document.createElement('div');
    this.hpRowEl.className = 'vm-gauge-row vm-gauge-row-hp';
    this.hpTagEl = document.createElement('span');
    this.hpTagEl.className = 'vm-gauge-tag vm-gauge-tag-hp';
    this.hpTagEl.textContent = 'HP';
    this.hpTrackEl = document.createElement('div');
    this.hpTrackEl.className = 'vm-seg-track';
    this.hpTrackEl.setAttribute('role', 'progressbar');
    this.hpTrackEl.setAttribute('aria-valuemin', '0');
    this.hpTrackEl.setAttribute('aria-valuemax', '100');
    this.hpTrackEl.setAttribute('aria-valuenow', '100');
    for (let i = 0; i < BAR_SEGMENTS; i++) {
      const seg = document.createElement('span');
      seg.className = 'vm-seg vm-seg-hp is-lit';
      this.hpSegs.push(seg);
      this.hpTrackEl.appendChild(seg);
    }
    this.hpValEl = document.createElement('span');
    this.hpValEl.className = 'vm-hp-val is-hidden';
    this.hpRowEl.append(this.hpTagEl, this.hpTrackEl, this.hpValEl);

    gaugesEl.append(nitroRow, this.hpRowEl);
    telemetryBar.append(speedHeader, gaugesEl);
    telemetryCluster.append(this.wheelieWrapEl, telemetryBar);

    // Pooled 4-slot Multi-Item Powerup Tray (hidden when 0 items held!)
    this.itemTrayEl = document.createElement('div');
    this.itemTrayEl.className = 'vm-item-tray is-empty-tray';
    this.itemTrayEl.dataset.hudPanel = 'item-tray';
    const itemTray = this.itemTrayEl;

    for (let i = 0; i < MAX_HELD_ITEMS; i++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = i === 0 ? 'vm-item-slot' : 'vm-item-slot is-hidden';
      btn.disabled = true;
      btn.title = i === 0 ? 'Use Item (R)' : `Use Slot ${i + 1}`;
      btn.setAttribute('aria-label', i === 0 ? 'Use item (R)' : `Use item slot ${i + 1}`);

      let keyEl: HTMLSpanElement | null = null;
      if (i === 0) {
        keyEl = document.createElement('span');
        keyEl.className = 'vm-item-key';
        keyEl.textContent = 'R';
        btn.appendChild(keyEl);
      }

      const iconEl = document.createElement('span');
      iconEl.className = 'vm-item-icon';
      iconEl.innerHTML = getPixelIconSvg('ctl_item_use', 'vm-icon-sm');
      btn.appendChild(iconEl);

      const ttlEl = document.createElement('span');
      ttlEl.className = 'vm-item-ttl is-hidden';
      btn.appendChild(ttlEl);

      const barEl = document.createElement('span');
      barEl.className = 'vm-item-bar is-hidden';
      btn.appendChild(barEl);

      const slotIndex = i;
      btn.addEventListener('click', () => {
        if (!btn.disabled) {
          this.callbacks.onUseItem(slotIndex);
        }
        btn.blur();
      });

      this.itemSlots.push({
        btn,
        keyEl,
        iconEl,
        ttlEl,
        barEl,
        visible: i === 0,
        lastType: undefined,
        lastShowTtl: false,
        lastSec: -1,
        lastUrgency: -1,
        lastBarPct: -1,
      });
      itemTray.appendChild(btn);
    }

    // Compact Stash-to-Bag (T) button next to the highway item tray
    this.bagStashBtnEl = document.createElement('button');
    this.bagStashBtnEl.type = 'button';
    this.bagStashBtnEl.className = 'vm-bag-stash-btn is-hidden';
    this.bagStashBtnEl.title = t('stashItemTitle');
    this.bagStashBtnEl.setAttribute('aria-label', 'Stash item into bag (T)');
    const stashIcon = document.createElement('span');
    stashIcon.className = 'vm-btn-icon';
    stashIcon.innerHTML = getPixelIconSvg('ctl_stash', 'vm-icon-sm');
    const stashKey = document.createElement('span');
    stashKey.className = 'vm-btn-key-tag';
    stashKey.textContent = 'T';
    this.bagStashBtnEl.append(stashIcon, stashKey);
    this.bagStashBtnEl.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.bagStashBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onStashItem?.();
      this.bagStashBtnEl.blur();
    });
    itemTray.appendChild(this.bagStashBtnEl);

    const weaponsEl = document.createElement('div');
    weaponsEl.className = 'vm-weapons';
    weaponsEl.dataset.hudPanel = 'weapons';

    const weaponTabBtn = document.createElement('button');
    weaponTabBtn.type = 'button';
    weaponTabBtn.className = 'vm-weapons-tab-btn';
    weaponTabBtn.title = '按 Tab 循环切换近战武器';
    weaponTabBtn.setAttribute('aria-label', 'Switch melee weapon (Tab)');
    const weaponTabIcon = document.createElement('span');
    weaponTabIcon.className = 'vm-btn-icon';
    weaponTabIcon.innerHTML = getPixelIconSvg('ctl_weapon_swap', 'vm-icon-sm');
    const tabKey = document.createElement('kbd');
    tabKey.className = 'vm-weapons-tab-key';
    tabKey.textContent = 'TAB';
    weaponTabBtn.append(weaponTabIcon, tabKey);
    this.weaponTabBtnEl = weaponTabBtn;
    weaponsEl.appendChild(weaponTabBtn);

    for (let i = 0; i < WEAPONS.length; i++) {
      const spec = WEAPONS[i];
      const chip = document.createElement('button');
      chip.type = 'button';
      const unlocked = this.unlockedWeapons.includes(spec.id);
      chip.className =
        (i === 0 ? 'vm-weapon-chip is-active' : 'vm-weapon-chip') +
        (unlocked ? '' : ' is-hidden');
      chip.title = `${weaponName(spec.id)} · 按 Tab 切武器或点击选择`;
      chip.setAttribute('aria-label', weaponName(spec.id));

      const icon = document.createElement('span');
      icon.className = 'vm-weapon-icon';
      icon.innerHTML = getPixelIconSvg(WEAPON_ICON_MAP[spec.id], 'vm-icon-sm');

      chip.append(icon);
      chip.addEventListener('click', () => {
        this.callbacks.onSelectWeapon(spec.id);
        this.applyWeaponHighlight(spec.id, false);
        chip.blur();
      });

      this.weaponChips.push(chip);
      weaponsEl.appendChild(chip);
    }
    this.syncVisibleWeaponChips(0);

    // Compact single active-weapon cycle button for coarse/touch tiers (>=40px touch target)
    this.weaponCycleBtnEl = document.createElement('button');
    this.weaponCycleBtnEl.type = 'button';
    this.weaponCycleBtnEl.className = 'vm-weapon-cycle-btn';
    this.weaponCycleBtnEl.dataset.hudAction = 'cycle-weapon';
    this.weaponCycleBtnEl.setAttribute('aria-label', 'Switch melee weapon');
    this.weaponCycleBtnEl.title = `${weaponName(WEAPONS[0].id)} (TAB)`;
    this.weaponCycleIconEl = document.createElement('span');
    this.weaponCycleIconEl.className = 'vm-weapon-icon';
    this.weaponCycleIconEl.innerHTML = getPixelIconSvg(WEAPON_ICON_MAP[WEAPONS[0].id], 'vm-icon-sm');
    this.weaponCycleBtnEl.append(this.weaponCycleIconEl);
    weaponsEl.appendChild(this.weaponCycleBtnEl);

    const bottomDock = document.createElement('div');
    bottomDock.className = 'vm-bottom-dock';
    bottomDock.append(itemTray, weaponsEl);

    bottomRight.append(telemetryCluster, bottomDock);

    // -----------------------------------------------------------------------
    // 5. BOTTOM-LEFT KEYCAP HINTS, DUAL VIRTUAL JOYSTICKS & TAP EDGE FLASHES
    // -----------------------------------------------------------------------
    this.keycapsEl = this.buildKeycaps();
    const touchLayer = this.buildTouchControls();

    this.weatherFxEl = document.createElement('div');
    this.weatherFxEl.className = 'vm-weather-fx';
    this.weatherFxEl.dataset.weather = this.currentWeather;

    this.tapFlashLeftEl = document.createElement('div');
    this.tapFlashLeftEl.className = 'vm-tap-flash vm-tap-flash-left';

    this.tapFlashRightEl = document.createElement('div');
    this.tapFlashRightEl.className = 'vm-tap-flash vm-tap-flash-right';

    // -----------------------------------------------------------------------
    // 6. HOME / ROOM LOBBY MODAL (Optional Password-Protected Rooms)
    // -----------------------------------------------------------------------
    this.recentRooms = this.loadRecentRooms();

    this.homeOverlayEl = document.createElement('div');
    this.homeOverlayEl.className = 'vm-home-overlay';
    this.homeOverlayEl.setAttribute('role', 'dialog');
    this.homeOverlayEl.setAttribute('aria-modal', 'true');
    this.homeOverlayEl.setAttribute('aria-label', 'Room Lobby');
    this.homeOverlayEl.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.target === this.homeOverlayEl && !this.homeBusy) {
        this.closeHomeModal();
      }
    });

    const homeCard = document.createElement('div');
    homeCard.className = 'vm-slab vm-home-card vm-modal-card--sm';
    homeCard.addEventListener('pointerdown', (e: PointerEvent) => e.stopPropagation());

    const homeHead = document.createElement('div');
    homeHead.className = 'vm-home-head';

    const homeTitleWrap = document.createElement('div');
    homeTitleWrap.className = 'vm-home-title';
    const homeTitleIcon = document.createElement('span');
    homeTitleIcon.className = 'vm-btn-icon';
    homeTitleIcon.innerHTML = getPixelIconSvg('home');
    this.homeTitleTextEl = document.createElement('span');
    this.homeTitleTextEl.textContent = t('homeTitle');
    homeTitleWrap.append(homeTitleIcon, this.homeTitleTextEl);

    const homeStatusWrap = document.createElement('div');
    homeStatusWrap.className = 'vm-home-status';

    this.homeRoomPillEl = document.createElement('div');
    this.homeRoomPillEl.className = 'vm-home-room-pill';
    this.homeRoomIconEl = document.createElement('span');
    this.homeRoomIconEl.className = 'vm-btn-icon';
    this.homeRoomIconEl.innerHTML = getPixelIconSvg('unlock', 'vm-icon-sm');
    this.homeRoomTextEl = document.createElement('span');
    this.homeRoomTextEl.className = 'vm-home-room-name';
    this.homeRoomTextEl.textContent = t('publicHall');
    this.homeHostBadgeEl = document.createElement('span');
    this.homeHostBadgeEl.className = 'vm-home-host-badge is-hidden';
    this.homeHostBadgeEl.textContent = t('hostBadge');
    this.homeRoomPillEl.append(this.homeRoomIconEl, this.homeRoomTextEl, this.homeHostBadgeEl);

    this.homeRenameBtnEl = document.createElement('button');
    this.homeRenameBtnEl.type = 'button';
    this.homeRenameBtnEl.className = 'vm-home-icon-btn is-hidden';
    this.homeRenameBtnEl.title = t('renameRoom');
    this.homeRenameBtnEl.setAttribute('aria-label', 'Rename room');
    this.homeRenameBtnEl.innerHTML = getPixelIconSvg('edit', 'vm-icon-sm');
    this.homeRenameBtnEl.addEventListener('click', () => {
      if (this.homeBusy || !this.currentRoomIsHost) return;
      this.toggleRenameRow(!this.homeRenameOpen);
      this.homeRenameBtnEl.blur();
    });

    this.homeCopyBtnEl = document.createElement('button');
    this.homeCopyBtnEl.type = 'button';
    this.homeCopyBtnEl.className = 'vm-home-icon-btn';
    this.homeCopyBtnEl.title = t('copyLink');
    this.homeCopyBtnEl.setAttribute('aria-label', 'Copy room invite link');
    this.homeCopyBtnEl.innerHTML = getPixelIconSvg('copy', 'vm-icon-sm');
    this.homeCopyBtnEl.addEventListener('click', () => {
      this.callbacks.onCopyRoomLink?.();
      this.homeCopyBtnEl.blur();
    });

    this.homeCloseBtnEl = document.createElement('button');
    this.homeCloseBtnEl.type = 'button';
    this.homeCloseBtnEl.className = 'vm-home-btn vm-home-btn-resume vm-modal-close-btn';
    this.homeCloseBtnEl.dataset.hudAction = 'close-modal';
    this.homeCloseBtnEl.setAttribute('aria-label', 'Close');
    this.homeCloseBtnEl.textContent = '✕';
    this.homeCloseBtnEl.addEventListener('click', () => {
      if (!this.homeAuthLocked) this.closeHomeModal();
    });

    homeStatusWrap.append(
      this.homeRoomPillEl,
      this.homeRenameBtnEl,
      this.homeCopyBtnEl,
      this.homeCloseBtnEl
    );
    homeHead.append(homeTitleWrap, homeStatusWrap);

    this.homeRenameRowEl = document.createElement('div');
    this.homeRenameRowEl.className = 'vm-home-rename-row is-hidden';
    this.homeRenameInputEl = document.createElement('input');
    this.homeRenameInputEl.type = 'text';
    this.homeRenameInputEl.maxLength = 20;
    this.homeRenameInputEl.spellcheck = false;
    this.homeRenameInputEl.autocomplete = 'off';
    this.homeRenameInputEl.className = 'vm-home-input vm-home-rename-input';
    this.homeRenameInputEl.placeholder = t('roomTitlePlaceholder');
    this.homeRenameInputEl.setAttribute('aria-label', 'Room title');
    this.homeRenameInputEl.addEventListener('keydown', (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        this.submitRenameRoom();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.toggleRenameRow(false);
      }
    });
    this.homeRenameInputEl.addEventListener('keyup', (e: KeyboardEvent) => e.stopPropagation());

    this.homeRenameSaveBtnEl = document.createElement('button');
    this.homeRenameSaveBtnEl.type = 'button';
    this.homeRenameSaveBtnEl.className = 'vm-home-btn vm-home-btn-primary vm-home-rename-btn';
    this.homeRenameSaveBtnEl.textContent = t('save');
    this.homeRenameSaveBtnEl.addEventListener('click', () => this.submitRenameRoom());

    this.homeRenameCancelBtnEl = document.createElement('button');
    this.homeRenameCancelBtnEl.type = 'button';
    this.homeRenameCancelBtnEl.className = 'vm-home-btn vm-home-btn-resume vm-home-rename-btn';
    this.homeRenameCancelBtnEl.textContent = t('cancel');
    this.homeRenameCancelBtnEl.addEventListener('click', () => this.toggleRenameRow(false));

    this.homeRenameRowEl.append(
      this.homeRenameInputEl,
      this.homeRenameSaveBtnEl,
      this.homeRenameCancelBtnEl
    );

    this.homeLobbyWrapEl = document.createElement('div');
    this.homeLobbyWrapEl.className = 'vm-home-lobby';
    const lobbyHead = document.createElement('div');
    lobbyHead.className = 'vm-home-lobby-head';
    const lobbyTitleGroup = document.createElement('div');
    lobbyTitleGroup.className = 'vm-home-lobby-title';
    this.homeLobbyLabelEl = document.createElement('span');
    this.homeLobbyLabelEl.textContent = t('onlineRooms');
    this.homeLobbyCountEl = document.createElement('span');
    this.homeLobbyCountEl.className = 'vm-home-lobby-count';
    this.homeLobbyCountEl.textContent = '0';
    lobbyTitleGroup.append(this.homeLobbyLabelEl, this.homeLobbyCountEl);

    this.homeLobbyRefreshBtnEl = document.createElement('button');
    this.homeLobbyRefreshBtnEl.type = 'button';
    this.homeLobbyRefreshBtnEl.className = 'vm-home-icon-btn vm-home-refresh-btn';
    this.homeLobbyRefreshBtnEl.title = t('refreshRooms');
    this.homeLobbyRefreshBtnEl.setAttribute('aria-label', 'Refresh room list');
    this.homeLobbyRefreshBtnEl.innerHTML = getPixelIconSvg('reset', 'vm-icon-sm');
    this.homeLobbyRefreshBtnEl.addEventListener('click', () => {
      if (this.homeBusy) return;
      this.callbacks.onRefreshLobbyRooms?.();
      this.homeLobbyRefreshBtnEl.blur();
    });
    lobbyHead.append(lobbyTitleGroup, this.homeLobbyRefreshBtnEl);

    this.homeLobbyListEl = document.createElement('div');
    this.homeLobbyListEl.className = 'vm-home-lobby-list';
    this.homeLobbyWrapEl.append(lobbyHead, this.homeLobbyListEl);

    const homeForm = document.createElement('form');
    homeForm.className = 'vm-home-form';
    homeForm.addEventListener('submit', (e: SubmitEvent) => {
      e.preventDefault();
      this.submitHomeForm();
    });

    const homeInputs = document.createElement('div');
    homeInputs.className = 'vm-home-inputs';

    const roomFieldWrap = document.createElement('div');
    roomFieldWrap.className = 'vm-home-room-row';

    this.homeRoomInputEl = document.createElement('input');
    this.homeRoomInputEl.type = 'text';
    this.homeRoomInputEl.maxLength = 20;
    this.homeRoomInputEl.spellcheck = false;
    this.homeRoomInputEl.autocomplete = 'off';
    this.homeRoomInputEl.className = 'vm-home-input';
    this.homeRoomInputEl.placeholder = t('roomCodePlaceholder');
    this.homeRoomInputEl.setAttribute('aria-label', 'Room code');

    this.homeDiceBtnEl = document.createElement('button');
    this.homeDiceBtnEl.type = 'button';
    this.homeDiceBtnEl.className = 'vm-home-icon-btn vm-home-dice-btn';
    this.homeDiceBtnEl.title = 'Random';
    this.homeDiceBtnEl.setAttribute('aria-label', 'Generate random room code');
    this.homeDiceBtnEl.innerHTML = getPixelIconSvg('dice');
    this.homeDiceBtnEl.addEventListener('click', () => {
      const code = `moto-${Math.floor(100 + Math.random() * 900)}`;
      this.homeRoomInputEl.value = code;
      this.setHomeError(null);
      this.homeRoomInputEl.focus();
      this.homeRoomInputEl.select();
    });

    roomFieldWrap.append(this.homeRoomInputEl, this.homeDiceBtnEl);

    this.homeTitleInputEl = document.createElement('input');
    this.homeTitleInputEl.type = 'text';
    this.homeTitleInputEl.maxLength = 20;
    this.homeTitleInputEl.spellcheck = false;
    this.homeTitleInputEl.autocomplete = 'off';
    this.homeTitleInputEl.className = 'vm-home-input';
    this.homeTitleInputEl.placeholder = t('roomNameOptionalPlaceholder');
    this.homeTitleInputEl.setAttribute('aria-label', 'Room title');

    this.homePassInputEl = document.createElement('input');
    this.homePassInputEl.type = 'password';
    this.homePassInputEl.maxLength = 24;
    this.homePassInputEl.autocomplete = 'off';
    this.homePassInputEl.className = 'vm-home-input';
    this.homePassInputEl.placeholder = t('roomPassPlaceholder');
    this.homePassInputEl.setAttribute('aria-label', 'Room password');

    const stopInputKeys = (e: KeyboardEvent): void => {
      e.stopPropagation();
      if (e.key === 'Escape' && !this.homeBusy) {
        e.preventDefault();
        this.closeHomeModal();
      }
    };
    this.homeRoomInputEl.addEventListener('keydown', stopInputKeys);
    this.homeRoomInputEl.addEventListener('keyup', (e: KeyboardEvent) => e.stopPropagation());
    this.homeTitleInputEl.addEventListener('keydown', stopInputKeys);
    this.homeTitleInputEl.addEventListener('keyup', (e: KeyboardEvent) => e.stopPropagation());
    this.homePassInputEl.addEventListener('keydown', stopInputKeys);
    this.homePassInputEl.addEventListener('keyup', (e: KeyboardEvent) => e.stopPropagation());

    homeInputs.append(roomFieldWrap, this.homeTitleInputEl, this.homePassInputEl);

    this.homeErrorEl = document.createElement('div');
    this.homeErrorEl.className = 'vm-home-error is-hidden';
    const errIcon = document.createElement('span');
    errIcon.className = 'vm-btn-icon';
    errIcon.innerHTML = getPixelIconSvg('warning', 'vm-icon-sm');
    this.homeErrorTextEl = document.createElement('span');
    this.homeErrorEl.append(errIcon, this.homeErrorTextEl);

    const homeActions = document.createElement('div');
    homeActions.className = 'vm-home-actions';

    this.homeJoinBtnEl = document.createElement('button');
    this.homeJoinBtnEl.type = 'submit';
    this.homeJoinBtnEl.className = 'vm-home-btn vm-home-btn-primary';
    const joinIcon = document.createElement('span');
    joinIcon.className = 'vm-btn-icon';
    joinIcon.innerHTML = getPixelIconSvg('door', 'vm-icon-sm');
    this.homeJoinTextEl = document.createElement('span');
    this.homeJoinTextEl.textContent = t('createOrJoin');
    this.homeJoinBtnEl.append(joinIcon, this.homeJoinTextEl);

    this.homePublicBtnEl = document.createElement('button');
    this.homePublicBtnEl.type = 'button';
    this.homePublicBtnEl.className = 'vm-home-btn vm-home-btn-public is-hidden';
    const pubIcon = document.createElement('span');
    pubIcon.className = 'vm-btn-icon';
    pubIcon.innerHTML = getPixelIconSvg('globe', 'vm-icon-sm');
    this.homePublicTextEl = document.createElement('span');
    this.homePublicTextEl.textContent = t('enterPublic');
    this.homePublicBtnEl.append(pubIcon, this.homePublicTextEl);
    this.homePublicBtnEl.addEventListener('click', () => {
      if (this.homeBusy) return;
      void this.callbacks.onJoinRoom?.('global', '');
    });

    this.homeResumeBtnEl = document.createElement('button');
    this.homeResumeBtnEl.type = 'button';
    this.homeResumeBtnEl.className = 'vm-home-btn vm-home-btn-resume';
    this.homeResumeBtnEl.dataset.hudAction = 'close-modal';
    this.homeResumeBtnEl.innerHTML = `<span class="vm-btn-icon">${getPixelIconSvg('bike', 'vm-icon-sm')}</span><span>${t('resumeRide')}</span>`;
    this.homeResumeBtnEl.addEventListener('click', () => {
      if (!this.homeBusy) this.closeHomeModal();
    });

    homeActions.append(this.homeJoinBtnEl, this.homePublicBtnEl, this.homeResumeBtnEl);

    this.homeRecentWrapEl = document.createElement('div');
    this.homeRecentWrapEl.className = 'vm-home-recent is-hidden';
    this.homeRecentLabelEl = document.createElement('span');
    this.homeRecentLabelEl.className = 'vm-home-recent-label';
    this.homeRecentLabelEl.textContent = t('recentRooms');
    this.homeRecentChipsEl = document.createElement('div');
    this.homeRecentChipsEl.className = 'vm-home-recent-chips';
    this.homeRecentWrapEl.append(this.homeRecentLabelEl, this.homeRecentChipsEl);
    this.renderRecentRooms();

    homeForm.append(homeInputs, this.homeErrorEl, homeActions, this.homeRecentWrapEl);
    homeCard.append(homeHead, this.homeRenameRowEl, this.homeLobbyWrapEl, homeForm);
    this.homeOverlayEl.appendChild(homeCard);

    // -----------------------------------------------------------------------
    // 5b. OPEN-WORLD MINECRAFT CROSSHAIR, 10-SLOT BLOCK HOTBAR & TOUCH BUILD UI
    // -----------------------------------------------------------------------
    this.crosshairEl = document.createElement('div');
    this.crosshairEl.className = 'vm-crosshair is-hidden';
    this.syncCrosshairVisibility();

    // Center-bottom clickable Context Interact Pill (resource nodes / computer terminal)
    this.interactPillEl = document.createElement('button');
    this.interactPillEl.type = 'button';
    this.interactPillEl.className = 'vm-slab vm-interact-pill is-hidden';
    this.interactPillEl.dataset.hudPanel = 'interact-pill';
    this.interactPillEl.setAttribute('aria-live', 'polite');
    this.interactPillEl.setAttribute('aria-label', t('interactBtn'));
    this.interactIconEl = document.createElement('span');
    this.interactIconEl.className = 'vm-btn-icon';
    this.interactIconEl.innerHTML = getPixelIconSvg('ctl_interact', 'vm-icon-sm');
    const interactKeyEl = document.createElement('span');
    interactKeyEl.className = 'vm-interact-key';
    interactKeyEl.textContent = 'F';
    this.interactPillEl.append(this.interactIconEl, interactKeyEl);
    this.interactPillEl.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.interactPillEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onInteract?.();
      this.interactPillEl.blur();
    });

    this.buildDockEl = document.createElement('div');
    this.buildDockEl.className = 'vm-build-dock is-hidden';
    this.buildDockEl.dataset.hudPanel = 'build-dock';

    // Compact icon + [Z] pill shown ONLY when on-foot skill mode owns Bottom-Center (.is-skill-focus)
    this.buildSwitchBtnEl = document.createElement('button');
    this.buildSwitchBtnEl.type = 'button';
    this.buildSwitchBtnEl.className = 'vm-slab vm-build-switch-pill';
    this.buildSwitchBtnEl.dataset.hudAction = 'switch-to-build';
    this.buildSwitchBtnEl.title = getLang() === 'zh' ? '切回方块建造栏 (Z)' : 'Switch to Build Hotbar (Z)';
    this.buildSwitchBtnEl.setAttribute('aria-label', 'Switch to Build Hotbar (Z)');
    const buildSwitchIcon = document.createElement('span');
    buildSwitchIcon.className = 'vm-btn-icon';
    buildSwitchIcon.innerHTML = getPixelIconSvg('ctl_build_mode', 'vm-icon-sm');
    const buildSwitchKey = document.createElement('span');
    buildSwitchKey.className = 'vm-btn-key-tag';
    buildSwitchKey.textContent = 'Z';
    this.buildSwitchBtnEl.append(buildSwitchIcon, buildSwitchKey);
    this.buildSwitchBtnEl.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.buildSwitchBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onToggleSkillMode?.();
      this.buildSwitchBtnEl.blur();
    });

    const buildHeader = document.createElement('div');
    buildHeader.className = 'vm-build-header';

    this.buildBlockLabelEl = document.createElement('div');
    this.buildBlockLabelEl.className = 'vm-build-block-label';
    this.buildBlockLabelEl.textContent =
      getLang() === 'zh' ? BLOCK_SPEC_BY_ID[3].zhName : BLOCK_SPEC_BY_ID[3].enName;

    // On-foot melee weapon switcher pill (icon + desktop TAB keycap)
    this.footWeaponBtnEl = document.createElement('button');
    this.footWeaponBtnEl.type = 'button';
    this.footWeaponBtnEl.className = 'vm-slab vm-foot-weapon-pill';
    this.footWeaponBtnEl.dataset.hudAction = 'foot-cycle-weapon';
    this.footWeaponBtnEl.title = `${weaponName(WEAPONS[0].id)} (TAB)`;
    this.footWeaponBtnEl.setAttribute('aria-label', 'Switch melee weapon on foot (TAB)');
    const fwKey = document.createElement('span');
    fwKey.className = 'vm-weapon-key';
    fwKey.textContent = 'TAB';
    this.footWeaponIconEl = document.createElement('span');
    this.footWeaponIconEl.className = 'vm-weapon-icon';
    this.footWeaponIconEl.innerHTML = getPixelIconSvg(WEAPON_ICON_MAP[WEAPONS[0].id], 'vm-icon-sm');
    this.footWeaponBtnEl.append(fwKey, this.footWeaponIconEl);

    // On-foot held highway item pill (hidden when empty; icon + desktop R keycap)
    this.footItemBtnEl = document.createElement('button');
    this.footItemBtnEl.type = 'button';
    this.footItemBtnEl.className = 'vm-slab vm-foot-item-pill is-hidden';
    this.footItemBtnEl.dataset.hudAction = 'foot-use-item';
    this.footItemBtnEl.title = '使用道具 (R)';
    this.footItemBtnEl.setAttribute('aria-label', 'Use held item on foot (R)');
    this.footItemKeyEl = document.createElement('span');
    this.footItemKeyEl.className = 'vm-weapon-key';
    this.footItemKeyEl.textContent = 'R';
    this.footItemIconEl = document.createElement('span');
    this.footItemIconEl.className = 'vm-weapon-icon';
    this.footItemBtnEl.append(this.footItemKeyEl, this.footItemIconEl);
    this.footItemBtnEl.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.footItemBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onUseItem(0);
      this.footItemBtnEl.blur();
    });

    buildHeader.append(
      this.buildSwitchBtnEl,
      this.buildBlockLabelEl,
      this.footWeaponBtnEl,
      this.footItemBtnEl
    );

    const hotbar = document.createElement('div');
    hotbar.className = 'vm-hotbar';

    // Compact inline weapon toggle inside hotbar for mobile tiers (icon-only)
    this.hotbarWeaponBtnEl = document.createElement('button');
    this.hotbarWeaponBtnEl.type = 'button';
    this.hotbarWeaponBtnEl.className = 'vm-hotbar-slot vm-hotbar-weapon';
    this.hotbarWeaponBtnEl.dataset.hudAction = 'hotbar-cycle-weapon';
    this.hotbarWeaponBtnEl.title = `${weaponName(WEAPONS[0].id)} (TAB)`;
    this.hotbarWeaponBtnEl.setAttribute('aria-label', 'Switch melee weapon');
    this.hotbarWeaponIconEl = document.createElement('span');
    this.hotbarWeaponIconEl.className = 'vm-weapon-icon';
    this.hotbarWeaponIconEl.innerHTML = getPixelIconSvg(WEAPON_ICON_MAP[WEAPONS[0].id], 'vm-icon-sm');
    this.hotbarWeaponBtnEl.append(this.hotbarWeaponIconEl);
    hotbar.appendChild(this.hotbarWeaponBtnEl);

    // Compact inline held-item trigger inside hotbar for mobile tiers (icon-only, hidden when empty)
    this.hotbarItemBtnEl = document.createElement('button');
    this.hotbarItemBtnEl.type = 'button';
    this.hotbarItemBtnEl.className = 'vm-hotbar-slot vm-hotbar-item is-hidden';
    this.hotbarItemBtnEl.dataset.hudAction = 'hotbar-use-item';
    this.hotbarItemBtnEl.title = '使用道具 (R)';
    this.hotbarItemBtnEl.setAttribute('aria-label', 'Use held item');
    this.hotbarItemIconEl = document.createElement('span');
    this.hotbarItemIconEl.className = 'vm-weapon-icon';
    this.hotbarItemBtnEl.append(this.hotbarItemIconEl);
    this.hotbarItemBtnEl.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.hotbarItemBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onUseItem(0);
      this.hotbarItemBtnEl.blur();
    });
    hotbar.appendChild(this.hotbarItemBtnEl);
    for (let i = 0; i < BLOCK_SPECS.length; i++) {
      const spec = BLOCK_SPECS[i];
      const slotBtn = document.createElement('button');
      slotBtn.type = 'button';
      slotBtn.className = spec.id === 3 ? 'vm-hotbar-slot is-active' : 'vm-hotbar-slot';
      const keyLabel = (spec.id as number) === 10 ? '0' : String(spec.id);
      slotBtn.title = `${keyLabel}: ${spec.zhName}`;
      slotBtn.dataset.blockId = String(spec.id);

      const keyTag = document.createElement('span');
      keyTag.className = 'vm-hotbar-key';
      keyTag.textContent = keyLabel;

      const swatch = document.createElement('img');
      swatch.className = 'vm-hotbar-swatch';
      swatch.src = getBlockSwatchUrl(spec.id);
      swatch.alt = spec.enName;
      swatch.draggable = false;

      const qtyEl = document.createElement('span');
      qtyEl.className = 'vm-hotbar-qty is-hidden';

      slotBtn.append(keyTag, swatch, qtyEl);
      slotBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
      slotBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.callbacks.onSelectBlock?.(spec.id);
        slotBtn.blur();
      });
      this.hotbarSlotEls.push(slotBtn);
      this.hotbarSlotById.set(spec.id, { btn: slotBtn, qtyEl, lastQty: null });
      hotbar.appendChild(slotBtn);
    }

    this.hotbarClearBtnEl = document.createElement('button');
    this.hotbarClearBtnEl.type = 'button';
    this.hotbarClearBtnEl.className = 'vm-hotbar-slot vm-hotbar-clear';
    this.hotbarClearBtnEl.innerHTML = getPixelIconSvg('ctl_clear', 'vm-icon-sm');
    this.hotbarClearBtnEl.title = t('clearBuildTitle');
    this.hotbarClearBtnEl.setAttribute('aria-label', t('clearBuildTitle'));
    this.hotbarClearBtnEl.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.hotbarClearBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!this.clearArmed) {
        this.clearArmed = true;
        this.hotbarClearBtnEl.classList.add('is-armed');
        this.showToast(t('clearBuildTitle'), 'gold', 'warning');
        if (this.clearArmTimer !== null) window.clearTimeout(this.clearArmTimer);
        this.clearArmTimer = window.setTimeout(() => {
          this.clearArmed = false;
          this.clearArmTimer = null;
          this.hotbarClearBtnEl.classList.remove('is-armed');
        }, 3000);
      } else {
        this.clearArmed = false;
        if (this.clearArmTimer !== null) {
          window.clearTimeout(this.clearArmTimer);
          this.clearArmTimer = null;
        }
        this.hotbarClearBtnEl.classList.remove('is-armed');
        this.callbacks.onClearBlocks?.();
      }
      this.hotbarClearBtnEl.blur();
    });
    hotbar.appendChild(this.hotbarClearBtnEl);

    this.buildDockEl.append(
      buildHeader,
      hotbar
    );

    // -----------------------------------------------------------------------
    // 7. SERVER CONFIG & GAME ACCOUNT MODAL (Go + Minecraft Protocol Server)
    // -----------------------------------------------------------------------
    this.serverOverlayEl = document.createElement('div');
    this.serverOverlayEl.className = 'vm-home-overlay vm-srv-overlay';
    this.serverOverlayEl.setAttribute('role', 'dialog');
    this.serverOverlayEl.setAttribute('aria-modal', 'true');
    this.serverOverlayEl.setAttribute('aria-label', 'Server and Account');
    this.serverOverlayEl.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.target === this.serverOverlayEl) {
        this.closeServerModal();
      }
    });

    const srvCard = document.createElement('div');
    srvCard.className = 'vm-slab vm-home-card vm-srv-card vm-modal-card--md';
    srvCard.addEventListener('pointerdown', (e: PointerEvent) => e.stopPropagation());

    const srvHead = document.createElement('div');
    srvHead.className = 'vm-home-head';
    const srvTitleWrap = document.createElement('div');
    srvTitleWrap.className = 'vm-home-title';
    const srvTitleIcon = document.createElement('span');
    srvTitleIcon.className = 'vm-btn-icon';
    srvTitleIcon.innerHTML = getPixelIconSvg('server');
    this.serverModalTitleEl = document.createElement('span');
    this.serverModalTitleEl.textContent = t('serverModalTitle');
    srvTitleWrap.append(srvTitleIcon, this.serverModalTitleEl);

    const srvCloseBtn = document.createElement('button');
    srvCloseBtn.type = 'button';
    srvCloseBtn.className = 'vm-home-btn vm-home-btn-resume vm-modal-close-btn';
    srvCloseBtn.dataset.hudAction = 'close-modal';
    srvCloseBtn.setAttribute('aria-label', 'Close');
    srvCloseBtn.textContent = '✕';
    srvCloseBtn.addEventListener('click', () => this.closeServerModal());
    srvHead.append(srvTitleWrap, srvCloseBtn);

    const stopSrvInputKeys = (e: KeyboardEvent): void => {
      e.stopPropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        this.closeServerModal();
      }
    };

    // Section 1: Server Address Config
    const srvSection = document.createElement('div');
    srvSection.className = 'vm-srv-section';
    this.serverUrlLabelEl = document.createElement('div');
    this.serverUrlLabelEl.className = 'vm-srv-label';
    this.serverUrlLabelEl.textContent = t('serverUrlLabel');

    const srvUrlRow = document.createElement('div');
    srvUrlRow.className = 'vm-srv-row';
    this.serverUrlInputEl = document.createElement('input');
    this.serverUrlInputEl.type = 'text';
    this.serverUrlInputEl.className = 'vm-home-input';
    this.serverUrlInputEl.spellcheck = false;
    this.serverUrlInputEl.placeholder = t('serverUrlPlaceholder');
    this.serverUrlInputEl.addEventListener('keydown', stopSrvInputKeys);
    this.serverUrlInputEl.addEventListener('keyup', (e) => e.stopPropagation());

    this.serverSaveBtnEl = document.createElement('button');
    this.serverSaveBtnEl.type = 'button';
    this.serverSaveBtnEl.className = 'vm-home-btn vm-home-btn-public vm-srv-btn-sm';
    this.serverSaveBtnEl.textContent = t('serverSaveConnect');
    this.serverSaveBtnEl.addEventListener('click', () => {
      void this.handleSaveServer();
    });

    this.serverResetBtnEl = document.createElement('button');
    this.serverResetBtnEl.type = 'button';
    this.serverResetBtnEl.className = 'vm-home-btn vm-home-btn-resume vm-srv-btn-sm';
    this.serverResetBtnEl.textContent = t('serverResetDefault');
    this.serverResetBtnEl.addEventListener('click', () => {
      void this.handleResetServer();
    });

    srvUrlRow.append(this.serverUrlInputEl, this.serverSaveBtnEl, this.serverResetBtnEl);

    this.serverStatusEl = document.createElement('div');
    this.serverStatusEl.className = 'vm-srv-status';
    this.serverStatusEl.textContent = t('serverChecking');

    srvSection.append(this.serverUrlLabelEl, srvUrlRow, this.serverStatusEl);

    // Section 2: Game Account (Register / Login / Profile)
    const accSection = document.createElement('div');
    accSection.className = 'vm-srv-section';

    this.accountTitleEl = document.createElement('div');
    this.accountTitleEl.className = 'vm-srv-label';
    this.accountTitleEl.textContent = t('accountSectionTitle');

    this.accountTabsEl = document.createElement('div');
    this.accountTabsEl.className = 'vm-srv-tabs';

    this.accountRegTabEl = document.createElement('button');
    this.accountRegTabEl.type = 'button';
    this.accountRegTabEl.className = 'vm-srv-tab is-active';
    this.accountRegTabEl.textContent = t('accountTabRegister');
    this.accountRegTabEl.addEventListener('click', () => this.setAccountMode('register'));

    this.accountLoginTabEl = document.createElement('button');
    this.accountLoginTabEl.type = 'button';
    this.accountLoginTabEl.className = 'vm-srv-tab';
    this.accountLoginTabEl.textContent = t('accountTabLogin');
    this.accountLoginTabEl.addEventListener('click', () => this.setAccountMode('login'));

    this.accountTabsEl.append(this.accountRegTabEl, this.accountLoginTabEl);

    this.accountFormEl = document.createElement('form');
    this.accountFormEl.className = 'vm-srv-form';
    this.accountFormEl.addEventListener('submit', (e: SubmitEvent) => {
      e.preventDefault();
      void this.handleAccountSubmit();
    });

    this.accountUserInputEl = document.createElement('input');
    this.accountUserInputEl.type = 'text';
    this.accountUserInputEl.maxLength = 20;
    this.accountUserInputEl.autocomplete = 'username';
    this.accountUserInputEl.className = 'vm-home-input';
    this.accountUserInputEl.placeholder = t('accountUserPlaceholder');
    this.accountUserInputEl.addEventListener('keydown', stopSrvInputKeys);
    this.accountUserInputEl.addEventListener('keyup', (e) => e.stopPropagation());

    this.accountPassInputEl = document.createElement('input');
    this.accountPassInputEl.type = 'password';
    this.accountPassInputEl.maxLength = 64;
    this.accountPassInputEl.autocomplete = 'current-password';
    this.accountPassInputEl.className = 'vm-home-input';
    this.accountPassInputEl.placeholder = t('accountPassPlaceholder');
    this.accountPassInputEl.addEventListener('keydown', stopSrvInputKeys);
    this.accountPassInputEl.addEventListener('keyup', (e) => e.stopPropagation());

    this.accountNickInputEl = document.createElement('input');
    this.accountNickInputEl.type = 'text';
    this.accountNickInputEl.maxLength = 14;
    this.accountNickInputEl.className = 'vm-home-input';
    this.accountNickInputEl.placeholder = t('accountNickPlaceholder');
    this.accountNickInputEl.addEventListener('keydown', stopSrvInputKeys);
    this.accountNickInputEl.addEventListener('keyup', (e) => e.stopPropagation());

    this.accountErrorEl = document.createElement('div');
    this.accountErrorEl.className = 'vm-home-error is-hidden';

    this.accountSubmitBtnEl = document.createElement('button');
    this.accountSubmitBtnEl.type = 'submit';
    this.accountSubmitBtnEl.className = 'vm-home-btn vm-home-btn-primary';
    this.accountSubmitBtnEl.textContent = t('accountRegisterBtn');

    this.accountFormEl.append(
      this.accountUserInputEl,
      this.accountPassInputEl,
      this.accountNickInputEl,
      this.accountErrorEl,
      this.accountSubmitBtnEl
    );

    // Logged-in Profile Card
    this.accountProfileCardEl = document.createElement('div');
    this.accountProfileCardEl.className = 'vm-srv-profile is-hidden';

    const profInfo = document.createElement('div');
    profInfo.className = 'vm-srv-profile-info';
    this.accountProfileNameEl = document.createElement('div');
    this.accountProfileNameEl.className = 'vm-srv-profile-name';
    this.accountProfileSubEl = document.createElement('div');
    this.accountProfileSubEl.className = 'vm-srv-profile-sub';
    this.accountStatsEl = document.createElement('div');
    this.accountStatsEl.className = 'vm-srv-profile-stats';
    profInfo.append(this.accountProfileNameEl, this.accountProfileSubEl, this.accountStatsEl);

    this.accountLogoutBtnEl = document.createElement('button');
    this.accountLogoutBtnEl.type = 'button';
    this.accountLogoutBtnEl.className = 'vm-home-btn vm-home-btn-resume';
    this.accountLogoutBtnEl.textContent = t('accountLogoutBtn');
    this.accountLogoutBtnEl.addEventListener('click', () => {
      this.callbacks.onAccountLogout?.();
    });

    this.accountProfileCardEl.append(profInfo, this.accountLogoutBtnEl);

    // Browser Fingerprint Association Badge
    this.accountFpBarEl = document.createElement('div');
    this.accountFpBarEl.className = 'vm-srv-fp-bar';

    // Post-Login Guest Data Migration Card
    this.accountMigrateBoxEl = document.createElement('div');
    this.accountMigrateBoxEl.className = 'vm-srv-migrate-box is-hidden';
    this.accountMigrateTitleEl = document.createElement('div');
    this.accountMigrateTitleEl.className = 'vm-srv-migrate-title';
    this.accountMigrateTitleEl.textContent = t('migrateBoxTitle');
    this.accountMigrateDetailEl = document.createElement('div');
    this.accountMigrateDetailEl.className = 'vm-srv-migrate-detail';
    this.accountMigrateMsgEl = document.createElement('div');
    this.accountMigrateMsgEl.className = 'vm-srv-migrate-msg is-hidden';
    this.accountMigrateBtnEl = document.createElement('button');
    this.accountMigrateBtnEl.type = 'button';
    this.accountMigrateBtnEl.className = 'vm-home-btn vm-home-btn-primary';
    this.accountMigrateBtnEl.textContent = t('migrateBtn');
    this.accountMigrateBtnEl.addEventListener('click', () => {
      void this.handleMigrateGuestData();
    });
    this.accountMigrateBoxEl.append(
      this.accountMigrateTitleEl,
      this.accountMigrateDetailEl,
      this.accountMigrateMsgEl,
      this.accountMigrateBtnEl
    );

    accSection.append(
      this.accountTitleEl,
      this.accountFpBarEl,
      this.accountTabsEl,
      this.accountFormEl,
      this.accountProfileCardEl,
      this.accountMigrateBoxEl
    );

    srvCard.append(srvHead, srvSection, accSection);
    this.serverOverlayEl.appendChild(srvCard);

    topCenterStack.append(
      this.navPillEl,
      alertStack,
      this.sniperPickerEl,
      this.toastEl
    );

    this.root.append(
      this.weatherFxEl,
      this.tapFlashLeftEl,
      this.tapFlashRightEl,
      topLeftCol,
      topCenterStack,
      this.scopeLayerEl,
      topRight,
      bottomRight,
      this.keycapsEl,
      touchLayer,
      this.crosshairEl,
      this.interactPillEl,
      this.buildDockEl,
      this.homeOverlayEl,
      this.serverOverlayEl
    );

    container.textContent = '';
    container.appendChild(this.root);

    this.initRadialWheels();

    window.addEventListener('resize', this.onWindowResize, { passive: true });
    window.addEventListener('orientationchange', this.onOrientationChange, { passive: true });
    onLangChange(() => this.applyLocale());
  }

  // -------------------------------------------------------------------------
  // PUBLIC API
  // -------------------------------------------------------------------------

  getRootEl(): HTMLDivElement {
    return this.root;
  }

  isDrawerOpen(): boolean {
    return this.drawerOpen;
  }

  closeDrawer(): void {
    this.setDrawerOpen(false);
  }

  setDrawerOpen(open: boolean): void {
    if (this.drawerOpen === open) return;
    this.drawerOpen = open;
    const state = open ? 'open' : 'closed';
    this.root.dataset.drawer = state;
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.drawer = state;
    }
    this.utilityDrawerEl.classList.toggle('is-open', open);
    this.drawerToggleBtnEl.classList.toggle('is-active', open);
    this.drawerToggleBtnEl.setAttribute('aria-expanded', String(open));
    if (open) {
      this.resetVirtualJoystick();
      document.addEventListener('pointerdown', this.onDocPointerDown);
      document.addEventListener('keydown', this.onDocKeyDown, true);
    } else {
      if (!this.avatarPopoverOpen) {
        document.removeEventListener('pointerdown', this.onDocPointerDown);
      }
      if (!this.avatarPopoverOpen && !this.homeModalOpen && !this.serverModalOpen) {
        document.removeEventListener('keydown', this.onDocKeyDown, true);
      }
    }
    this.callbacks.onDrawerToggle?.(open);
  }

  setPerfToggleActive(active: boolean): void {
    this.perfToggleActive = Boolean(active);
    this.perfToggleBtnEl.classList.toggle('is-active', this.perfToggleActive);
    this.perfToggleBtnEl.setAttribute('aria-pressed', String(this.perfToggleActive));
  }

  private toggleKeycapsVisibility(): void {
    const currentlyHidden = this.keycapsFaded && !this.keycapsPinned;
    if (currentlyHidden) {
      this.keycapsPinned = true;
      this.keycapsFaded = false;
      this.ridingElapsed = 0;
      this.keycapsEl.classList.remove('is-faded');
      this.keycapsEl.classList.add('is-pinned');
    } else {
      this.keycapsPinned = false;
      this.keycapsFaded = true;
      this.keycapsEl.classList.remove('is-pinned');
      this.keycapsEl.classList.add('is-faded');
    }
    this.keycapsToggleBtnEl.classList.toggle('is-active', this.keycapsPinned);
    this.keycapsToggleBtnEl.setAttribute('aria-pressed', String(this.keycapsPinned));
  }

  private loadCrosshairPreference(): boolean {
    try {
      return window.localStorage.getItem(CROSSHAIR_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  }

  private saveCrosshairPreference(): void {
    try {
      window.localStorage.setItem(CROSSHAIR_STORAGE_KEY, this.crosshairEnabled ? '1' : '0');
    } catch {
      // Ignore storage errors (private browsing / restricted storage)
    }
  }

  private syncCrosshairVisibility(): void {
    this.crosshairEl.classList.toggle('is-hidden', !this.isOnFoot || !this.crosshairEnabled);
  }

  private syncCrosshairToggleUi(): void {
    const label = this.crosshairEnabled ? t('crosshairOnBtn') : t('crosshairOffBtn');
    const title = t('crosshairBtnTitle');
    this.crosshairToggleBtnEl.innerHTML = `<span class="vm-btn-icon">${getPixelIconSvg('ctl_aim', 'vm-icon-xs')}</span><span class="vm-btn-text">${label}</span>`;
    this.crosshairToggleBtnEl.title = title;
    this.crosshairToggleBtnEl.setAttribute('aria-label', `${title} (${label})`);
    this.crosshairToggleBtnEl.setAttribute('aria-pressed', String(this.crosshairEnabled));
    this.crosshairToggleBtnEl.classList.toggle('is-active', this.crosshairEnabled);
  }

  private toggleCrosshairVisibility(): void {
    this.crosshairEnabled = !this.crosshairEnabled;
    this.saveCrosshairPreference();
    this.syncCrosshairVisibility();
    this.syncCrosshairToggleUi();
    this.showToast(
      this.crosshairEnabled ? t('crosshairOnToast') : t('crosshairOffToast'),
      this.crosshairEnabled ? 'cyan' : 'gold',
      'ctl_aim'
    );
  }

  setConnectionStatus(status: ConnectionStatus, onlineCount: number): void {
    const safeCount = Math.max(1, Math.floor(onlineCount));
    if (this.connStatus !== status) {
      this.connStatus = status;
      this.netBadgeEl.dataset.status = status;
    }
    if (this.onlineCount !== safeCount) {
      this.onlineCount = safeCount;
      this.netCountEl.textContent = String(safeCount);
      this.netBadgeEl.title = t('onlinePlayersTitle', { count: safeCount });
      this.playersBadgeEl.textContent = String(safeCount);
      this.playersBtnEl.title = t('onlinePlayersTitle', { count: safeCount });
    }
    this.syncRegroupState(status === 'online' && safeCount > 1);
  }

  refreshLocalAvatar(): void {
    this.lastLocalAvatarVer = this.localRiderId ? getAvatarVersion(this.localRiderId) : -1;
    this.avatarImgEl.src = this.localRiderId
      ? getRiderAvatarDataUrl(this.localRiderId, this.currentAvatarIdx, 1)
      : getAvatarDataUrl(this.currentAvatarIdx, 1);
    this.syncCustomResetBtn();
  }

  pushBroadcast(text: string, accent: BroadcastAccent = 'gold', icon?: PixelIconId): void {
    if (!text) return;

    while (this.feedEntries.length >= FEED_SLOTS) {
      const oldest = this.feedEntries.shift()!;
      window.clearTimeout(oldest.fadeTimer);
      window.clearTimeout(oldest.removeTimer);
    }

    const id = this.nextFeedId++;
    const entry: FeedEntry = {
      id,
      text,
      accent,
      icon,
      fading: false,
      fadeTimer: window.setTimeout(() => {
        entry.fading = true;
        this.renderFeed();
      }, FEED_DURATION_MS - 300),
      removeTimer: window.setTimeout(() => {
        const idx = this.feedEntries.findIndex((e) => e.id === id);
        if (idx !== -1) {
          this.feedEntries.splice(idx, 1);
          this.renderFeed();
        }
      }, FEED_DURATION_MS),
    };

    this.feedEntries.push(entry);
    this.renderFeed();
  }

  setSniperState(
    state: SniperHudState | null,
    candidates: Array<SniperCandidate>
  ): void {
    const phase = state ? state.phase : '';

    if (phase !== this.lastSniperPhase) {
      this.lastSniperPhase = phase;
      this.sniperPickerEl.classList.toggle('is-hidden', phase !== 'selecting');
      const showScope = phase === 'aiming' || phase === 'fired';
      this.scopeLayerEl.classList.toggle('is-hidden', !showScope);
      if (!showScope) {
        this.lastScopeResult = '';
        this.scopeResultEl.classList.add('is-hidden');
      }
    }

    if (phase === 'selecting') {
      const count = Math.min(SNIPER_SLOTS, candidates.length);
      for (let i = 0; i < SNIPER_SLOTS; i++) {
        const ref = this.sniperCards[i];
        if (i >= count) {
          if (ref.visible) {
            ref.visible = false;
            ref.targetId = '';
            ref.btn.classList.add('is-hidden');
          }
          continue;
        }

        const c = candidates[i];
        const avatarIdx = normalizeAvatarIdx(c.avatarIdx);
        const avatarVer = getAvatarVersion(c.id);
        const distM = Math.round(c.distM);

        if (!ref.visible) {
          ref.visible = true;
          ref.btn.classList.remove('is-hidden');
        }
        if (ref.targetId !== c.id || ref.lastAvatarIdx !== avatarIdx || ref.lastAvatarVer !== avatarVer) {
          ref.targetId = c.id;
          ref.lastAvatarIdx = avatarIdx;
          ref.lastAvatarVer = avatarVer;
          ref.avatar.src = getRiderAvatarDataUrl(c.id, avatarIdx, 1);
        }
        if (ref.lastName !== c.name) {
          ref.lastName = c.name;
          ref.name.textContent = c.name;
        }
        if (ref.lastDistM !== distM) {
          ref.lastDistM = distM;
          ref.dist.textContent = formatDeltaMeters(distM);
        }
      }
      return;
    }

    if (state && (phase === 'aiming' || phase === 'fired')) {
      const p = Math.max(0, Math.min(1, state.progress));
      const pPct = Math.round(p * 100);
      if (pPct !== this.lastScopeProgressPct) {
        this.lastScopeProgressPct = pPct;
        const scale = 1.48 - p * 0.48;
        this.scopeBracketsEl.style.transform = `scale(${scale.toFixed(3)})`;
        this.scopeFillEl.style.transform = `scaleX(${p.toFixed(3)})`;
      }

      const hot = phase === 'fired' || p >= 0.78;
      if (hot !== this.lastScopeHot) {
        this.lastScopeHot = hot;
        this.scopeLayerEl.dataset.hot = hot ? '1' : '0';
      }

      if (state.targetName !== this.lastScopeTarget) {
        this.lastScopeTarget = state.targetName;
        this.scopeTargetTextEl.textContent = state.targetName;
      }

      const res = phase === 'fired' && state.result ? state.result : '';
      if (res !== this.lastScopeResult) {
        this.lastScopeResult = res;
        if (res) {
          this.scopeResultEl.classList.remove('is-hidden');
          this.scopeResultEl.dataset.res = res;
          this.scopeResultEl.textContent =
            res === 'HIT'
              ? t('sniperHit')
              : res === 'DODGED'
                ? t('sniperDodged')
                : t('sniperMiss');
        } else {
          this.scopeResultEl.classList.add('is-hidden');
        }
      }
    }
  }

  update(
    local: RiderRenderState,
    allRiders: RiderRenderState[],
    pressedKeys: Set<string>,
    dt: number
  ): void {
    // 1. Keycaps: zero-allocation bitmask check (0 DOM ops when steady)
    this.updateKeycaps(pressedKeys, local.speed, dt);

    // 2. Fast cadence (~15Hz): speed, nitro, HP, weapons, item, wheelie, incoming lock, avatar sync
    this.fastAccum += dt;
    if (this.fastAccum >= FAST_UPDATE_INTERVAL) {
      this.fastAccum = 0;

      if (local.id && local.id !== this.localRiderId) {
        this.localRiderId = local.id;
        this.lastLocalAvatarVer = -1;
      }

      if (!this.editingName && local.name && local.name !== this.currentName) {
        this.currentName = local.name.slice(0, 14);
        this.nameTextEl.textContent = this.currentName;
      }
      if (local.colorIdx !== this.currentColorIdx) {
        this.currentColorIdx = local.colorIdx;
        this.avatarBtnEl.style.borderColor = getRiderColor(local.colorIdx, false);
      }

      const localAvatarIdx = normalizeAvatarIdx(local.avatarIdx);
      const localAvatarVer = local.id ? getAvatarVersion(local.id) : 0;
      if (localAvatarIdx !== this.currentAvatarIdx || localAvatarVer !== this.lastLocalAvatarVer) {
        this.lastLocalAvatarVer = localAvatarVer;
        this.selectAvatar(localAvatarIdx, false);
        this.syncCustomResetBtn();
      }

      this.updateSpeedAndBars(local);
      this.updateItemTray(local.heldItems, local.heldItem);
      this.updateWheelieBar(local.wheelieCharge);
      this.updateIncomingLock(local.incomingLockName);
    }

    // 3. Slow cadence (~9Hz): standings, vertical highway radar & peer presence
    this.slowAccum += dt;
    if (this.slowAccum >= SLOW_UPDATE_INTERVAL) {
      this.slowAccum = 0;

      let hasRemotePeer = this.connStatus === 'online' && this.onlineCount > 1;
      if (!hasRemotePeer) {
        for (let i = 0; i < allRiders.length; i++) {
          const r = allRiders[i];
          if (!r.isLocal && !r.isBot) {
            hasRemotePeer = true;
            break;
          }
        }
      }
      this.syncRegroupState(hasRemotePeer);

      this.updateStandings(local, allRiders);
      this.updateRadar(local, allRiders);
    }
  }

  showToast(text: string, accent: ToastAccent = 'gold', icon?: PixelIconId): void {
    if (this.toastRafId !== null) {
      window.cancelAnimationFrame(this.toastRafId);
      this.toastRafId = null;
    }
    if (this.toastHideTimer !== null) {
      window.clearTimeout(this.toastHideTimer);
      this.toastHideTimer = null;
    }
    if (this.toastClearTimer !== null) {
      window.clearTimeout(this.toastClearTimer);
      this.toastClearTimer = null;
    }

    if (icon) {
      this.toastIconEl.innerHTML = getPixelIconSvg(icon);
      this.toastIconEl.classList.remove('is-hidden');
    } else {
      this.toastIconEl.textContent = '';
      this.toastIconEl.classList.add('is-hidden');
    }

    this.toastTextEl.textContent = text;
    this.toastEl.dataset.accent = accent;
    this.toastEl.classList.remove('is-visible', 'is-hiding');

    this.toastRafId = window.requestAnimationFrame(() => {
      this.toastRafId = null;
      this.toastEl.classList.add('is-visible');
    });

    this.toastHideTimer = window.setTimeout(() => {
      this.toastEl.classList.remove('is-visible');
      this.toastEl.classList.add('is-hiding');
      this.toastHideTimer = null;

      this.toastClearTimer = window.setTimeout(() => {
        this.toastEl.classList.remove('is-hiding');
        this.toastClearTimer = null;
      }, 240);
    }, TOAST_DURATION_MS);
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.muteBtnEl.classList.toggle('is-muted', muted);
    const label = getLang() === 'zh' ? (muted ? '静音' : '音效') : muted ? 'MUTE' : 'SFX';
    this.muteBtnEl.innerHTML = `<span class="vm-btn-icon">${getPixelIconSvg(muted ? 'soundOff' : 'soundOn', 'vm-icon-xs')}</span><span class="vm-btn-text">${label}</span>`;
    this.muteBtnEl.setAttribute('aria-pressed', String(muted));
  }

  setPixelScale(scale: 1 | 2 | number): void {
    this.applyPixelScale(scale);
  }

  setCameraMode(mode: number): void {
    this.applyCameraMode(mode);
  }

  setWeather(weather: WeatherId, lightningFlash = 0): void {
    if (weather !== this.currentWeather) {
      this.currentWeather = weather;
      this.weatherBtnEl.dataset.weather = weather;
      this.weatherIconEl.innerHTML = getPixelIconSvg(WEATHER_ICON_MAP[weather]);
      this.weatherLabelEl.textContent = weatherName(weather);
      this.weatherFxEl.dataset.weather = weather;
    }
    const flashing = lightningFlash > 0.16;
    if (flashing !== this.lastWeatherFlash) {
      this.lastWeatherFlash = flashing;
      this.weatherFxEl.classList.toggle('is-flash', flashing);
    }
  }

  isEditingName(): boolean {
    return (
      this.editingName ||
      (this.avatarNameInputEl !== null && document.activeElement === this.avatarNameInputEl)
    );
  }

  openHomeModal(prefillRoom?: string, errorMsg?: string, requireAuth = false): void {
    this.resetVirtualJoystick();
    if (this.drawerOpen) {
      this.setDrawerOpen(false);
    }
    if (this.editingName) {
      this.finishEditingName(true);
    }
    if (this.avatarPopoverOpen) {
      this.setAvatarPopoverOpen(false);
    }

    this.homeAuthLocked = requireAuth;
    this.homeResumeBtnEl.classList.toggle('is-hidden', requireAuth);
    this.homeCloseBtnEl.classList.toggle('is-hidden', requireAuth);

    if (typeof prefillRoom === 'string') {
      this.homeRoomInputEl.value = prefillRoom;
      this.homeTitleInputEl.value = '';
      this.homePassInputEl.value = '';
    } else if (!this.homeRoomInputEl.value && this.currentRoom !== 'global') {
      this.homeRoomInputEl.value = this.currentRoom;
    }

    if (typeof errorMsg === 'string') {
      this.setHomeError(errorMsg);
    } else {
      this.setHomeError(null);
    }

    this.renderRecentRooms();
    this.syncRoomPill();

    if (!this.homeModalOpen) {
      this.homeModalOpen = true;
      this.homeOverlayEl.classList.add('is-open');
      this.homeBtnEl.classList.add('is-active');
      document.addEventListener('keydown', this.onDocKeyDown, true);
      this.callbacks.onRoomModalToggle?.(true);
    }

    window.requestAnimationFrame(() => {
      if (prefillRoom && errorMsg) {
        this.homePassInputEl.focus();
      } else {
        this.homeRoomInputEl.focus();
      }
    });
  }

  closeHomeModal(force = false): void {
    if (!this.homeModalOpen) return;
    if (!force && this.homeAuthLocked) return;
    this.homeAuthLocked = false;
    this.toggleRenameRow(false);
    this.homeResumeBtnEl.classList.remove('is-hidden');
    this.homeCloseBtnEl.classList.remove('is-hidden');
    this.homeModalOpen = false;
    this.homeOverlayEl.classList.remove('is-open');
    this.homeBtnEl.classList.remove('is-active');
    this.setHomeError(null);
    this.homeRoomInputEl.blur();
    this.homeTitleInputEl.blur();
    this.homePassInputEl.blur();
    if (
      document.activeElement instanceof HTMLElement &&
      this.homeOverlayEl.contains(document.activeElement)
    ) {
      document.activeElement.blur();
    }
    if (force) {
      this.homeTitleInputEl.value = '';
      this.homePassInputEl.value = '';
    }
    if (!this.avatarPopoverOpen && !this.drawerOpen && !this.serverModalOpen) {
      document.removeEventListener('keydown', this.onDocKeyDown, true);
    }
    this.callbacks.onRoomModalToggle?.(false);
  }

  isHomeModalOpen(): boolean {
    return this.homeModalOpen;
  }

  isHomeAuthLocked(): boolean {
    return this.homeAuthLocked;
  }

  setRoomInfo(room: string, locked: boolean, title?: string, isHost?: boolean): void {
    const slug = (room || 'global').trim() || 'global';
    const nextTitle =
      slug === 'global'
        ? 'global'
        : (typeof title === 'string' && title.trim() ? title.trim().slice(0, 20) : slug);
    this.currentRoom = slug;
    this.currentRoomTitle = nextTitle;
    this.currentRoomLocked = Boolean(locked) && slug !== 'global';
    this.currentRoomIsHost = Boolean(isHost) && slug !== 'global';
    if (!this.currentRoomIsHost && this.homeRenameOpen) {
      this.toggleRenameRow(false);
    }
    if (slug !== 'global') {
      this.rememberRecentRoom(slug);
    }
    this.syncRoomPill();
  }

  setLobbyRooms(rooms: LobbyRoomSummary[]): void {
    this.lobbyRooms = rooms;
    this.renderLobbyRooms();
  }

  setHomeError(msg: string | null): void {
    if (!msg) {
      this.homeErrorEl.classList.add('is-hidden');
      this.homeErrorTextEl.textContent = '';
      return;
    }
    this.homeErrorTextEl.textContent = msg;
    this.homeErrorEl.classList.remove('is-hidden');
  }

  setHomeBusy(busy: boolean): void {
    this.homeBusy = busy;
    this.homeRoomInputEl.disabled = busy;
    this.homeTitleInputEl.disabled = busy;
    this.homePassInputEl.disabled = busy;
    this.homeDiceBtnEl.disabled = busy;
    this.homeJoinBtnEl.disabled = busy;
    this.homePublicBtnEl.disabled = busy;
    this.homeResumeBtnEl.disabled = busy;
    this.homeCloseBtnEl.disabled = busy;
    this.homeRenameBtnEl.disabled = busy;
    this.homeRenameInputEl.disabled = busy;
    this.homeRenameSaveBtnEl.disabled = busy;
    this.homeRenameCancelBtnEl.disabled = busy;
    this.homeLobbyRefreshBtnEl.disabled = busy;
    this.homeJoinTextEl.textContent = busy ? t('checkingRoom') : t('createOrJoin');
  }

  setEnragedWarning(hunterName: string | null): void {
    const next = hunterName ? hunterName.trim() : null;
    if (next === this.lastEnragedHunter) return;
    this.lastEnragedHunter = next;

    if (!next) {
      this.enragedWarnEl.classList.add('is-hidden');
      return;
    }
    this.enragedWarnTextEl.textContent = t('rageHunt', { name: next });
    this.enragedWarnEl.classList.remove('is-hidden');
  }

  setStreetPursuit(
    stars: number, counterSide: 0 | 1 | 2, nearestM: number | null, escapeProgress: number, catchProgress: number
  ): void {
    const panel = this.streetPursuitEl;
    if (!stars && !counterSide) {
      if (this.streetPursuitKey) {
        panel.classList.add('is-hidden');
        panel.dataset.stars = '0';
        panel.dataset.counterSide = '0';
        this.streetPursuitKey = '';
      }
      return;
    }

    const touch = document.documentElement.dataset.pointer === 'coarse';
    const distance = nearestM === null ? null : Math.round(nearestM / 2) * 2;
    const escapePct = Math.ceil(escapeProgress * 20) * 5;
    const catchPct = Math.ceil(catchProgress * 20) * 5;
    const key = `${getLang()}:${touch}:${stars}:${counterSide}:${distance}:${escapePct}:${catchPct}`;
    if (key === this.streetPursuitKey) return;
    this.streetPursuitKey = key;

    panel.dataset.stars = String(stars);
    panel.dataset.counterSide = String(counterSide);
    panel.dataset.pressure = catchPct ? 'catch' : escapePct ? 'escape' : 'none';
    this.streetPursuitStarsEl.setAttribute('aria-label', t('pursuitWanted', { stars }));
    const progress = catchPct
      ? t('pursuitCatch', { progress: catchPct })
      : escapePct ? t('pursuitEscape', { progress: escapePct }) : '';
    const range = distance === null ? t('pursuitIncoming') : t('pursuitNearest', { distance });
    this.streetPursuitStatsEl.textContent = stars ? (progress ? `${range} · ${progress}` : range) : t('pursuitIntercept');
    this.streetPursuitCounterEl.textContent = counterSide === 1
      ? t(touch ? 'pursuitCounterLeftTouch' : 'pursuitCounterLeft')
      : counterSide === 2 ? t(touch ? 'pursuitCounterRightTouch' : 'pursuitCounterRight') : '';
    panel.classList.remove('is-hidden');
  }

  flashTapAttack(side: 'left' | 'right'): void {
    const isLeft = side === 'left';
    const el = isLeft ? this.tapFlashLeftEl : this.tapFlashRightEl;
    const prevTimer = isLeft ? this.tapFlashLeftTimer : this.tapFlashRightTimer;
    if (prevTimer !== null) {
      window.clearTimeout(prevTimer);
    }

    el.classList.add('is-flashing');
    const timer = window.setTimeout(() => {
      el.classList.remove('is-flashing');
      if (isLeft) this.tapFlashLeftTimer = null;
      else this.tapFlashRightTimer = null;
    }, TAP_FLASH_MS);

    if (isLeft) this.tapFlashLeftTimer = timer;
    else this.tapFlashRightTimer = timer;
  }

  setBuildHotbarSkillFocus(skillFocus: boolean): void {
    this.buildDockEl.classList.toggle('is-skill-focus', skillFocus);
  }

  getFootJumpButton(): HTMLButtonElement | null {
    return this.pubgFootJumpBtnEl;
  }

  markFootJumpWheelBound(bound = true): void {
    this.footJumpWheelBound = bound;
  }

  resetVirtualJoystick(): void {
    this.resetLeftStickFn?.();
  }

  setOpenWorldMode(
    freeRoam: boolean,
    onFoot: boolean,
    selectedBlock: BlockType,
    distToBike: number,
    hasAimTarget: boolean
  ): void {
    const bikeFar = onFoot && distToBike > 6.0;
    const modeChanged = onFoot !== this.isOnFoot;

    if (modeChanged || bikeFar !== this.lastBikeFar) {
      if (modeChanged) {
        this.resetVirtualJoystick();
      }
      this.isOnFoot = onFoot;
      this.lastBikeFar = bikeFar;
      this.root.classList.toggle('is-on-foot', onFoot);
      this.crosshairEl.classList.toggle('is-hidden', !onFoot || !this.crosshairEnabled);
      this.buildDockEl.classList.toggle('is-hidden', !onFoot);
      this.dismountBtnEl.classList.toggle('is-active', onFoot);
      this.dismountIconEl.innerHTML = getPixelIconSvg(
        onFoot ? 'ctl_mount' : 'ctl_dismount',
        'vm-icon-sm'
      );
      const dismountText = onFoot
        ? bikeFar
          ? t('summonBikeBtn')
          : t('mountBtn')
        : t('dismountBtn');
      this.dismountBtnEl.title = `${dismountText} (F)`;
      this.dismountBtnEl.setAttribute('aria-label', dismountText);
      if (this.pubgFootMountBtnEl) {
        this.pubgFootMountBtnEl.title = dismountText;
        this.pubgFootMountBtnEl.setAttribute('aria-label', dismountText);
      }
      if (this.joySprintBadgeEl) {
        this.joySprintBadgeEl.innerHTML = getPixelIconSvg(
          onFoot ? 'ctl_sprint' : 'ctl_nitro',
          'vm-icon-xs'
        );
      }
      this.syncCameraIndicator();
    }

    if (freeRoam !== this.isFreeRoam) {
      this.isFreeRoam = freeRoam;
      this.returnTrackBtnEl.classList.toggle('is-hidden', !freeRoam);
    }

    if (selectedBlock !== this.lastSelectedBlock) {
      this.applySelectedBlockUi(selectedBlock);
    }

    if (hasAimTarget !== this.lastHasAimTarget) {
      this.lastHasAimTarget = hasAimTarget;
      this.crosshairEl.classList.toggle('has-target', hasAimTarget);
    }
  }

  private applySelectedBlockUi(selectedBlock: BlockType): void {
    this.lastSelectedBlock = selectedBlock;
    this.hotbarSlotById.forEach((slot, blockId) => {
      slot.btn.classList.toggle('is-active', blockId === selectedBlock);
    });
    const spec = BLOCK_SPEC_BY_ID[selectedBlock];
    if (spec) {
      this.buildBlockLabelEl.textContent = getLang() === 'zh' ? spec.zhName : spec.enName;
    }
    this.syncPlaceButtonMaterial();
  }

  private syncPlaceButtonMaterial(): void {
    const btn = this.pubgFootPlaceBtnEl;
    const swatch = this.pubgFootPlaceSwatchEl;
    const countEl = this.pubgFootPlaceCountEl;
    if (!btn || !swatch || !countEl) return;

    const blockId = this.lastSelectedBlock;
    const spec = BLOCK_SPEC_BY_ID[blockId];
    if (spec && blockId !== this.lastPlaceSwatchBlock) {
      this.lastPlaceSwatchBlock = blockId;
      swatch.src = getBlockSwatchUrl(blockId);
      const label = getLang() === 'zh' ? spec.zhName : spec.enName;
      swatch.alt = label;
      btn.dataset.blockId = String(blockId);
      btn.title = label;
      btn.setAttribute('aria-label', `${getLang() === 'zh' ? '放置' : 'Place'} ${label}`);
    }

    const rawQty = this.blockInventoryCounts[blockId];
    const hasCount = this.hasInventoryCounts && typeof rawQty === 'number' && Number.isFinite(rawQty);
    if (!hasCount) {
      if (this.lastPlaceCountVisible) {
        this.lastPlaceCountVisible = false;
        this.lastPlaceCountText = '';
        this.lastPlaceCountZero = false;
        countEl.classList.add('is-hidden');
        countEl.classList.remove('is-zero');
      }
      return;
    }

    const qty = Math.max(0, Math.floor(rawQty));
    const text = qty > 99 ? '99+' : String(qty);
    const isZero = qty <= 0;
    if (!this.lastPlaceCountVisible) {
      this.lastPlaceCountVisible = true;
      countEl.classList.remove('is-hidden');
    }
    if (text !== this.lastPlaceCountText) {
      this.lastPlaceCountText = text;
      countEl.textContent = text;
    }
    if (isZero !== this.lastPlaceCountZero) {
      this.lastPlaceCountZero = isZero;
      countEl.classList.toggle('is-zero', isZero);
    }
  }

  getSavedMaterialBlock(): BlockType | null {
    const sel = this.materialWheel?.getSavedSelection();
    if (!sel) return null;
    const id = Number(sel.item.id);
    if (Number.isInteger(id) && id >= 1 && id <= 10) {
      return id as BlockType;
    }
    return null;
  }

  hasStoredMaterialWheelSelection(): boolean {
    try {
      return window.localStorage.getItem(MATERIAL_WHEEL_STORAGE_KEY) !== null;
    } catch {
      return false;
    }
  }

  cancelRadialWheels(): void {
    this.materialWheel?.cancel();
    this.skillWheel?.cancel();
    this.weaponWheel?.cancel();
  }

  isWeaponWheelOpen(): boolean {
    return this.weaponWheel?.isOpen() ?? false;
  }

  isRadialWheelOpen(): boolean {
    return RadialWheelOverlay.isAnyWheelOpen();
  }

  isRadialWheelPointer(pointerId: number): boolean {
    return RadialWheelOverlay.isAnyPointerOwned(pointerId);
  }

  setEconomyHud(
    coins: number,
    shieldRemainingSec: number,
    bagCapacity: number,
    savedItemCount: number
  ): void {
    const safeCoins = Math.max(0, Math.floor(Number.isFinite(coins) ? coins : 0));
    if (safeCoins !== this.lastCoins) {
      this.lastCoins = safeCoins;
      this.coinValEl.textContent = String(safeCoins);
    }

    const safeShield = Math.max(0, Math.ceil(Number.isFinite(shieldRemainingSec) ? shieldRemainingSec : 0));
    if (safeShield !== this.lastShieldSec) {
      this.lastShieldSec = safeShield;
      if (safeShield > 0) {
        this.shieldPillEl.classList.remove('is-hidden');
        this.shieldValEl.textContent = formatShieldClock(safeShield);
      } else {
        this.shieldPillEl.classList.add('is-hidden');
      }
    }

    const safeCap = Math.max(0, Math.floor(Number.isFinite(bagCapacity) ? bagCapacity : 0));
    const safeSaved = Math.max(0, Math.floor(Number.isFinite(savedItemCount) ? savedItemCount : 0));
    if (safeCap !== this.bagCapacity || safeSaved !== this.savedItemCount) {
      this.bagCapacity = safeCap;
      this.savedItemCount = safeSaved;
      if (safeCap > 0) {
        this.shopBagBadgeEl.textContent = `${safeSaved}/${safeCap}`;
        this.shopBagBadgeEl.classList.remove('is-hidden');
      } else {
        this.shopBagBadgeEl.classList.add('is-hidden');
      }
      this.syncBagStashBtn();
    }
  }

  setInventoryCounts(counts: Record<number, number>): void {
    let anyCount = false;
    this.hotbarSlotById.forEach((slot, blockId) => {
      const raw = counts[blockId];
      if (typeof raw !== 'number' || !Number.isFinite(raw)) {
        delete this.blockInventoryCounts[blockId as BlockType];
        if (slot.lastQty !== null) {
          slot.lastQty = null;
          slot.qtyEl.classList.add('is-hidden');
          slot.btn.classList.remove('is-empty');
        }
        return;
      }
      anyCount = true;
      const qty = Math.max(0, Math.floor(raw));
      this.blockInventoryCounts[blockId as BlockType] = qty;
      if (qty !== slot.lastQty) {
        slot.lastQty = qty;
        slot.qtyEl.textContent = String(qty);
        slot.qtyEl.classList.remove('is-hidden');
        slot.btn.classList.toggle('is-empty', qty <= 0);
      }
    });
    this.hasInventoryCounts = anyCount;
    this.syncPlaceButtonMaterial();
    this.materialWheel?.refresh();
  }

  setInteractPrompt(label: string | null, icon?: PixelIconId): void {
    const clean = label ? label.trim() : null;
    if (clean === this.lastInteractLabel && icon === this.lastInteractIcon) return;
    this.lastInteractLabel = clean;
    this.lastInteractIcon = icon;
    this.interactPillEl.classList.toggle('is-arcade-entry', Boolean(clean) && icon === 'arcade');

    if (!clean) {
      this.interactPillEl.classList.add('is-hidden');
      this.pubgFootInteractBtnEl?.classList.add('is-hidden');
      return;
    }

    const resolvedIcon: PixelIconId = icon ?? 'ctl_interact';
    this.interactIconEl.innerHTML = getPixelIconSvg(resolvedIcon, 'vm-icon-sm');
    this.interactPillEl.title = `${clean} (F)`;
    this.interactPillEl.setAttribute('aria-label', clean);
    this.interactPillEl.classList.remove('is-hidden');

    if (this.pubgFootInteractBtnEl && this.pubgFootInteractIconEl) {
      this.pubgFootInteractIconEl.innerHTML = getPixelIconSvg(resolvedIcon, 'vm-pubg-icon');
      this.pubgFootInteractBtnEl.title = clean;
      this.pubgFootInteractBtnEl.setAttribute('aria-label', clean);
      this.pubgFootInteractBtnEl.classList.remove('is-hidden');
    }
  }

  setIntruderBadge(count: number): void {
    const safe = Math.max(0, Math.floor(Number.isFinite(count) ? count : 0));
    if (safe === this.intruderBadgeCount) return;
    this.intruderBadgeCount = safe;
    const text = safe > 99 ? '99+' : String(safe);
    if (safe > 0) {
      this.mapBadgeEl.textContent = text;
      this.mapBadgeEl.classList.remove('is-hidden');
      this.mapBtnEl.classList.add('has-alert');
      this.drawerBadgeEl.textContent = text;
      this.drawerBadgeEl.classList.remove('is-hidden');
      this.drawerToggleBtnEl.classList.add('has-alert');
    } else {
      this.mapBadgeEl.textContent = '';
      this.mapBadgeEl.classList.add('is-hidden');
      this.mapBtnEl.classList.remove('has-alert');
      this.drawerBadgeEl.textContent = '';
      this.drawerBadgeEl.classList.add('is-hidden');
      this.drawerToggleBtnEl.classList.remove('has-alert');
    }
  }

  setOnFootCameraMode(mode: 0 | 1 | 2): void {
    const normalized = (((Math.floor(mode) % 3) + 3) % 3) as 0 | 1 | 2;
    this.onFootCamMode = normalized;
    this.syncCameraIndicator();
  }

  setTrackInfoHidden(hidden: boolean): void {
    const next = Boolean(hidden);
    if (next === this.trackInfoHidden) return;
    this.trackInfoHidden = next;
    this.root.classList.toggle('is-offtrack-quiet', next);
  }

  /**
   * Updates the live top-center navigation compass pill.
   * Angle convention: `relativeAngleRad = 0` points UP (straight ahead);
   * positive values rotate clockwise (right); negative values rotate counter-clockwise (left).
   */
  setNavigationHud(target: NavHudTarget | null): void {
    if (!target) {
      if (this.navVisible) {
        this.navVisible = false;
        this.lastNavTargetName = null;
        this.lastNavDistText = '';
        this.lastNavAngleHalfDeg = Number.NaN;
        this.navPillEl.classList.add('is-hidden');
        this.navPillEl.setAttribute('aria-hidden', 'true');
      }
      return;
    }

    if (!this.navVisible) {
      this.navVisible = true;
      this.navPillEl.classList.remove('is-hidden');
      this.navPillEl.setAttribute('aria-hidden', 'false');
    }

    const cleanName = target.name.trim() || t('navLabel');
    if (cleanName !== this.lastNavTargetName) {
      this.lastNavTargetName = cleanName;
      this.navTextEl.textContent = `${t('navLabel')} · ${cleanName}`;
    }

    const safeDist = Number.isFinite(target.distanceM) ? Math.max(0, target.distanceM) : 0;
    const distText =
      safeDist >= 1000 ? `${(safeDist / 1000).toFixed(1)}km` : `${Math.round(safeDist)}m`;
    if (distText !== this.lastNavDistText) {
      this.lastNavDistText = distText;
      this.navDistEl.textContent = distText;
    }

    const safeAngle = Number.isFinite(target.relativeAngleRad) ? target.relativeAngleRad : 0;
    const deg = (safeAngle * 180) / Math.PI;
    const halfDeg = Math.round(deg * 2);
    if (halfDeg !== this.lastNavAngleHalfDeg) {
      this.lastNavAngleHalfDeg = halfDeg;
      this.navArrowEl.style.transform = `rotate(${(halfDeg * 0.5).toFixed(1)}deg)`;
    }
  }

  private getOnFootCamShortLabel(mode: 0 | 1 | 2): string {
    if (mode === 0) return '1P';
    if (mode === 1) return '3P';
    return getLang() === 'zh' ? '自拍' : 'SELF';
  }

  private syncCameraIndicator(): void {
    const shortLabel = this.getOnFootCamShortLabel(this.onFootCamMode);
    const footTitle =
      this.onFootCamMode === 0
        ? t('camFpOnFoot')
        : this.onFootCamMode === 1
          ? t('camTpRearOnFoot')
          : t('camTpFrontOnFoot');

    if (this.isOnFoot) {
      this.camBtnEl.dataset.camMode = String(this.onFootCamMode);
      this.camBtnEl.title = `${footTitle} (V)`;
      this.camBtnEl.setAttribute('aria-label', `${footTitle} (V)`);
      this.camBtnEl.classList.add('is-on-foot-cam');
      this.drawerCamLabelEl.textContent = shortLabel;
      this.drawerCamBtnEl.title = footTitle;
      for (let i = 0; i < this.camPips.length; i++) {
        this.camPips[i].classList.toggle('is-on', i === this.onFootCamMode);
      }
    } else {
      this.camBtnEl.dataset.camMode = String(this.cameraMode);
      this.camBtnEl.title = 'Camera (V)';
      this.camBtnEl.setAttribute('aria-label', 'Switch camera (V)');
      this.camBtnEl.classList.remove('is-on-foot-cam');
      this.drawerCamLabelEl.textContent = getLang() === 'zh' ? `视角 ${this.cameraMode + 1}` : `CAM ${this.cameraMode + 1}`;
      this.drawerCamBtnEl.title = 'Camera (V)';
      for (let i = 0; i < this.camPips.length; i++) {
        this.camPips[i].classList.toggle('is-on', i === this.cameraMode);
      }
    }
  }

  private syncBagStashBtn(): void {
    const show = this.bagCapacity > 0 && this.lastHeldItemCount > 0;
    if (show !== this.lastStashBtnVisible) {
      this.lastStashBtnVisible = show;
      this.bagStashBtnEl.classList.toggle('is-hidden', !show);
    }
  }

  isServerModalOpen(): boolean {
    return this.serverModalOpen;
  }

  openServerModal(): void {
    if (this.serverModalOpen) return;
    this.resetVirtualJoystick();
    if (this.drawerOpen) this.setDrawerOpen(false);
    if (this.avatarPopoverOpen) this.setAvatarPopoverOpen(false);
    if (this.homeModalOpen) this.closeHomeModal();
    this.serverModalOpen = true;
    this.serverOverlayEl.classList.add('is-open');
    this.serverUrlInputEl.value = this.currentServerUrl;
    this.accountErrorEl.classList.add('is-hidden');
    document.addEventListener('keydown', this.onDocKeyDown, true);
    this.callbacks.onServerModalToggle?.(true);
    void this.refreshServerPing();
  }

  closeServerModal(): void {
    if (!this.serverModalOpen) return;
    this.serverModalOpen = false;
    this.serverOverlayEl.classList.remove('is-open');
    if (
      document.activeElement instanceof HTMLElement &&
      this.serverOverlayEl.contains(document.activeElement)
    ) {
      document.activeElement.blur();
    }
    if (!this.avatarPopoverOpen && !this.homeModalOpen && !this.drawerOpen) {
      document.removeEventListener('keydown', this.onDocKeyDown, true);
    }
    this.callbacks.onServerModalToggle?.(false);
  }

  setServerState(status: ServerConnStatus, url: string): void {
    this.serverConnStatus = status;
    this.currentServerUrl = url;
    this.serverDotEl.dataset.status = status;
    if (!this.serverModalOpen) {
      this.serverUrlInputEl.value = url;
    }
  }

  setAccountState(account: GameAccount | null): void {
    this.currentAccount = account;
    if (account) {
      this.serverBtnLabelEl.textContent = account.displayName || account.username;
      this.accountTabsEl.classList.add('is-hidden');
      this.accountFormEl.classList.add('is-hidden');
      this.accountProfileCardEl.classList.remove('is-hidden');
      this.accountProfileNameEl.textContent = account.displayName || account.username;
      this.accountProfileSubEl.textContent = `@${account.username}`;
      this.accountStatsEl.textContent = t('accountStatsText', {
        placed: account.blocksPlaced,
        broken: account.blocksBroken,
      });
    } else {
      this.serverBtnLabelEl.textContent = t('serverAccountBtn');
      this.accountTabsEl.classList.remove('is-hidden');
      this.accountFormEl.classList.remove('is-hidden');
      this.accountProfileCardEl.classList.add('is-hidden');
      this.currentMigrationPreview = null;
    }
    this.renderFingerprintAndMigrationUi();
  }

  setFingerprintState(fp: string, preview: GuestMigrationPreview | null): void {
    if (fp) this.currentFingerprint = fp;
    this.currentMigrationPreview = preview;
    this.renderFingerprintAndMigrationUi();
  }

  private renderFingerprintAndMigrationUi(): void {
    const fpShort = formatFingerprintShort(this.currentFingerprint);
    this.accountFpBarEl.textContent = this.currentAccount
      ? t('fpAccountBadge', { fp: fpShort })
      : t('fpGuestBadge', { fp: fpShort });
    this.accountFpBarEl.title = this.currentFingerprint || '';

    const p = this.currentMigrationPreview;
    if (!this.currentAccount || !p || !p.hasData) {
      this.accountMigrateBoxEl.classList.add('is-hidden');
      return;
    }

    const zh = getLang() === 'zh';
    const items: string[] = [];
    if (p.extraCoins > 0) items.push(zh ? `+${p.extraCoins} 金币` : `+${p.extraCoins} Coins`);
    if (p.garageUpgrades > 0) items.push(zh ? `+${p.garageUpgrades} 项车库改装` : `+${p.garageUpgrades} Garage Mods`);
    if (p.newWeapons > 0) items.push(zh ? `+${p.newWeapons} 把武器` : `+${p.newWeapons} Weapons`);
    if (p.extraBlocks > 0) items.push(zh ? `+${p.extraBlocks} 材料方块` : `+${p.extraBlocks} Materials`);
    if (p.blueprints > 0) items.push(zh ? `+${p.blueprints} 份蓝图` : `+${p.blueprints} Blueprints`);
    if (p.mapMarkers > 0) items.push(zh ? `+${p.mapMarkers} 个标记` : `+${p.mapMarkers} Markers`);
    if (p.customAvatars > 0) items.push(zh ? `+${p.customAvatars} 个形象` : `+${p.customAvatars} Avatars`);
    if (p.extraBagSlots > 0) items.push(zh ? `+${p.extraBagSlots} 道具袋格` : `+${p.extraBagSlots} Bag Slots`);
    if (p.extraTeleportCards > 0) items.push(zh ? `+${p.extraTeleportCards} 张传送卡` : `+${p.extraTeleportCards} TP Cards`);
    if (p.ownedWorldBlocks > 0) items.push(zh ? `${p.ownedWorldBlocks} 块世界建筑归属` : `${p.ownedWorldBlocks} World Blocks`);
    if (p.ownedNamedBuildings > 0) items.push(zh ? `${p.ownedNamedBuildings} 座命名建筑` : `${p.ownedNamedBuildings} Buildings`);

    this.accountMigrateTitleEl.textContent = t('migrateBoxTitle');
    this.accountMigrateDetailEl.textContent =
      items.length > 0
        ? items.join(' · ')
        : zh
          ? '包含当前浏览器的游客游戏进度'
          : 'Includes browser guest progress';
    this.accountMigrateMsgEl.classList.add('is-hidden');
    this.accountMigrateBtnEl.disabled = false;
    this.accountMigrateBtnEl.textContent = t('migrateBtn');
    this.accountMigrateBoxEl.classList.remove('is-hidden');
  }

  private async handleMigrateGuestData(): Promise<void> {
    const fn = this.callbacks.onMigrateGuestData;
    if (!fn) return;
    this.accountMigrateBtnEl.disabled = true;
    this.accountMigrateBtnEl.textContent = t('migrateBusyBtn');
    this.accountMigrateMsgEl.classList.add('is-hidden');
    try {
      const res = await fn();
      if (!res.ok) {
        this.accountMigrateMsgEl.textContent = res.error || '迁移失败';
        this.accountMigrateMsgEl.classList.remove('is-hidden');
        this.accountMigrateBtnEl.disabled = false;
        this.accountMigrateBtnEl.textContent = t('migrateBtn');
        return;
      }
      this.currentMigrationPreview = null;
      this.accountMigrateBoxEl.classList.add('is-hidden');
    } catch {
      this.accountMigrateBtnEl.disabled = false;
      this.accountMigrateBtnEl.textContent = t('migrateBtn');
    }
  }

  applyExternalName(name: string): void {
    this.currentName = name;
    this.nameTextEl.textContent = name;
    this.nameInputEl.value = name;
    if (this.avatarNameInputEl && document.activeElement !== this.avatarNameInputEl) {
      this.avatarNameInputEl.value = name;
    }
  }

  private setAccountMode(mode: 'login' | 'register'): void {
    this.accountMode = mode;
    this.accountRegTabEl.classList.toggle('is-active', mode === 'register');
    this.accountLoginTabEl.classList.toggle('is-active', mode === 'login');
    this.accountNickInputEl.classList.toggle('is-hidden', mode !== 'register');
    this.accountSubmitBtnEl.textContent =
      mode === 'register' ? t('accountRegisterBtn') : t('accountLoginBtn');
    this.accountErrorEl.classList.add('is-hidden');
  }

  private renderHealthStatus(info: ServerHealthInfo): void {
    if (info.ok) {
      this.serverStatusEl.classList.remove('is-offline');
      this.serverStatusEl.classList.add('is-online');
      this.serverStatusEl.textContent = t('serverOnlineMeta', {
        ms: info.latencyMs,
        online: info.online,
        blocks: info.totalBlocks,
        port: info.mcPort,
      });
    } else {
      this.serverStatusEl.classList.remove('is-online');
      this.serverStatusEl.classList.add('is-offline');
      this.serverStatusEl.textContent = t('serverOfflineMeta');
    }
  }

  private async refreshServerPing(): Promise<void> {
    this.serverStatusEl.classList.remove('is-online', 'is-offline');
    this.serverStatusEl.textContent = t('serverChecking');
    const fn = this.callbacks.onPingServer;
    if (!fn) return;
    const info = await fn();
    this.renderHealthStatus(info);
  }

  private async handleSaveServer(): Promise<void> {
    const fn = this.callbacks.onSaveServerUrl;
    if (!fn) return;
    this.serverSaveBtnEl.disabled = true;
    this.serverStatusEl.textContent = t('serverChecking');
    try {
      const info = await fn(this.serverUrlInputEl.value);
      this.renderHealthStatus(info);
    } finally {
      this.serverSaveBtnEl.disabled = false;
    }
  }

  private async handleResetServer(): Promise<void> {
    const fn = this.callbacks.onResetServerUrl;
    if (!fn) return;
    this.serverResetBtnEl.disabled = true;
    this.serverStatusEl.textContent = t('serverChecking');
    try {
      const info = await fn();
      this.serverUrlInputEl.value = this.currentServerUrl;
      this.renderHealthStatus(info);
    } finally {
      this.serverResetBtnEl.disabled = false;
    }
  }

  private async handleAccountSubmit(): Promise<void> {
    const username = this.accountUserInputEl.value.trim();
    const password = this.accountPassInputEl.value;
    const displayName = this.accountNickInputEl.value.trim();

    this.accountErrorEl.classList.add('is-hidden');
    this.accountSubmitBtnEl.disabled = true;
    try {
      const res =
        this.accountMode === 'register'
          ? await this.callbacks.onAccountRegister?.(username, password, displayName)
          : await this.callbacks.onAccountLogin?.(username, password);
      if (!res || !res.ok) {
        this.accountErrorEl.textContent = res?.error || '操作失败';
        this.accountErrorEl.classList.remove('is-hidden');
        return;
      }
      this.accountPassInputEl.value = '';
    } finally {
      this.accountSubmitBtnEl.disabled = false;
    }
  }

  // -------------------------------------------------------------------------
  // PRIVATE LOCALE SYNC & GYRO CONTROLS
  // -------------------------------------------------------------------------

  private applyLocale(): void {
    this.langBtnEl.innerHTML = `<span class="vm-btn-icon">${getPixelIconSvg('globe', 'vm-icon-xs')}</span><span class="vm-btn-text">${t('langBtn')}</span>`;
    this.weatherLabelEl.textContent = weatherName(this.currentWeather);
    this.homeBtnEl.title = t('homeTitle');
    this.homeBtnLabelEl.textContent = t('homeTitle');
    this.homeTitleTextEl.textContent = t('homeTitle');
    this.drawerLaunchTitleEl.textContent = getLang() === 'zh' ? '世界与功能' : 'WORLD & MODES';
    this.drawerSettingsTitleEl.textContent = getLang() === 'zh' ? '快捷设置' : 'QUICK SETTINGS';
    this.drawerToggleBtnEl.title = getLang() === 'zh' ? '菜单与工具' : 'Menu & Tools';
    this.keycapsToggleBtnEl.innerHTML = `<span class="vm-btn-icon">${getPixelIconSvg('gear', 'vm-icon-xs')}</span><span class="vm-btn-text">${getLang() === 'zh' ? '键位' : 'KEYS'}</span>`;
    this.keycapsToggleBtnEl.title = getLang() === 'zh' ? '显示/隐藏键位提示' : 'Toggle Keycaps';
    this.perfToggleBtnEl.innerHTML = `<span class="vm-btn-icon">${getPixelIconSvg('bolt', 'vm-icon-xs')}</span><span class="vm-btn-text">${getLang() === 'zh' ? '性能' : 'PERF'}</span>`;
    this.perfToggleBtnEl.title = getLang() === 'zh' ? '显示/隐藏性能监控' : 'Toggle Perf Overlay';
    this.syncCrosshairToggleUi();
    this.tutorialLabelEl.textContent = t('tutorialBtn');
    this.tutorialBtnEl.title = t('tutorialBtnTitle');
    this.buildSwitchBtnEl.title = getLang() === 'zh' ? '切回方块建造栏 (Z)' : 'Switch to Build Hotbar (Z)';
    this.buildSwitchBtnEl.setAttribute('aria-label', this.buildSwitchBtnEl.title);
    this.homeHostBadgeEl.textContent = t('hostBadge');
    this.homeRenameBtnEl.title = t('renameRoom');
    this.homeRenameInputEl.placeholder = t('roomTitlePlaceholder');
    this.homeRenameSaveBtnEl.textContent = t('save');
    this.homeRenameCancelBtnEl.textContent = t('cancel');
    this.homeLobbyLabelEl.textContent = t('onlineRooms');
    this.homeLobbyRefreshBtnEl.title = t('refreshRooms');
    this.homeCopyBtnEl.title = t('copyLink');
    this.homeRoomInputEl.placeholder = t('roomCodePlaceholder');
    this.homeTitleInputEl.placeholder = t('roomNameOptionalPlaceholder');
    this.homePassInputEl.placeholder = t('roomPassPlaceholder');
    this.homeJoinTextEl.textContent = this.homeBusy ? t('checkingRoom') : t('createOrJoin');
    this.homePublicTextEl.textContent = t('enterPublic');
    this.setMuted(this.muted);
    this.gyroBtnEl.innerHTML = `<span class="vm-btn-icon">${getPixelIconSvg('gyro', 'vm-icon-xs')}</span><span class="vm-btn-text">${getLang() === 'zh' ? '体感' : 'GYRO'}</span>`;
    this.regroupBtnEl.innerHTML = `<span class="vm-btn-icon">${getPixelIconSvg('regroup', 'vm-icon-xs')}</span><span class="vm-btn-text">${getLang() === 'zh' ? '归队' : 'PACK'}</span>`;
    this.homeResumeBtnEl.innerHTML = `<span class="vm-btn-icon">${getPixelIconSvg('bike', 'vm-icon-sm')}</span><span>${t('resumeRide')}</span>`;
    this.homeRecentLabelEl.textContent = t('recentRooms');
    this.syncRoomPill();
    this.renderLobbyRooms();
    this.sniperEscBtnEl.textContent = t('escCancel');

    for (let i = 0; i < WEAPONS.length; i++) {
      const wName = weaponName(WEAPONS[i].id);
      this.weaponChips[i].title = `${wName} (TAB)`;
      this.weaponChips[i].setAttribute('aria-label', wName);
    }
    const activeWeaponName = weaponName(this.lastWeapon);
    this.weaponCycleBtnEl.title = `${activeWeaponName} (TAB)`;
    this.weaponCycleBtnEl.setAttribute('aria-label', activeWeaponName);
    this.footWeaponBtnEl.title = `${activeWeaponName} (TAB)`;
    this.footWeaponBtnEl.setAttribute('aria-label', activeWeaponName);
    this.hotbarWeaponBtnEl.title = `${activeWeaponName} (TAB)`;
    this.hotbarWeaponBtnEl.setAttribute('aria-label', activeWeaponName);
    if (this.pubgFootWeaponBtnEl) {
      this.pubgFootWeaponBtnEl.title = activeWeaponName;
      this.pubgFootWeaponBtnEl.setAttribute('aria-label', activeWeaponName);
    }
    this.lastPlaceSwatchBlock = null;
    this.syncPlaceButtonMaterial();
    this.materialWheel?.refresh();
    this.skillWheel?.refresh();
    if (this.lastFootItemType) {
      const label = itemName(this.lastFootItemType);
      this.footItemBtnEl.title = `${label} (R)`;
      this.footItemBtnEl.setAttribute('aria-label', label);
      this.hotbarItemBtnEl.title = `${label} (R)`;
      this.hotbarItemBtnEl.setAttribute('aria-label', label);
    }

    for (let i = 0; i < this.itemSlots.length; i++) {
      const ref = this.itemSlots[i];
      if (ref.lastType) {
        const label = itemName(ref.lastType);
        ref.btn.title = label;
        ref.btn.setAttribute('aria-label', label);
      }
    }

    if (this.avatarUploadLabelEl) {
      this.avatarUploadLabelEl.textContent = t('uploadAvatar');
    }
    if (this.avatarResetBtnEl) {
      this.avatarResetBtnEl.title = t('clearAvatarTitle');
    }

    if (this.lastKos > 0) {
      this.koValEl.textContent = `${t('koLabel')} ${this.lastKos}`;
    }

    if (this.lastWheelieTier === 3) {
      this.wheelieTextEl.textContent = t('flip');
    } else if (this.lastWheelieTier === 2) {
      this.wheelieTextEl.textContent = t('slam');
    } else {
      this.wheelieTextEl.textContent = t('wheelie');
    }

    if (this.lastIncomingLockName) {
      this.dangerLockTextEl.textContent = t('sniperDodge', { name: this.lastIncomingLockName });
    }
    if (this.lastEnragedHunter) {
      this.enragedWarnTextEl.textContent = t('rageHunt', { name: this.lastEnragedHunter });
    }
    if (this.lastScopeResult) {
      this.scopeResultEl.textContent =
        this.lastScopeResult === 'HIT'
          ? t('sniperHit')
          : this.lastScopeResult === 'DODGED'
            ? t('sniperDodged')
            : t('sniperMiss');
    }

    // Force standings rows to re-sync localized delivery rider names on next tick
    for (let i = 0; i < this.standingRows.length; i++) {
      this.standingRows[i].lastName = '';
    }

    // Open-world & build UI locale refresh
    const dismountText = this.isOnFoot
      ? this.lastBikeFar
        ? t('summonBikeBtn')
        : t('mountBtn')
      : t('dismountBtn');
    this.dismountBtnEl.title = `${dismountText} (F)`;
    this.dismountBtnEl.setAttribute('aria-label', dismountText);
    if (this.pubgRideDismountBtnEl) {
      this.pubgRideDismountBtnEl.title = t('dismountBtn');
      this.pubgRideDismountBtnEl.setAttribute('aria-label', t('dismountBtn'));
    }
    if (this.pubgFootMountBtnEl) {
      this.pubgFootMountBtnEl.title = dismountText;
      this.pubgFootMountBtnEl.setAttribute('aria-label', dismountText);
    }
    this.returnTrackBtnEl.title = `${t('backToTrackBtn')} (H)`;
    this.returnTrackBtnEl.setAttribute('aria-label', t('backToTrackBtn'));
    this.coinPillEl.title = t('shopBtnTitle');
    this.shieldPillEl.title = t('shieldTitle');
    this.shopBtnEl.title = t('shopBtnTitle');
    this.shopLabelEl.textContent = t('shopBtn');
    this.mapBtnEl.title = t('worldMapBtnTitle');
    this.mapLabelEl.textContent = t('worldMapBtn');
    this.avatarStudioBtnEl.title = t('avatarStudioBtnTitle');
    this.avatarStudioLabelEl.textContent = t('avatarStudioBtn');
    this.aiBuildBtnEl.title = t('aiBuildBtnTitle');
    this.aiBuildLabelEl.textContent = t('aiBuildBtn');
    this.arcadeBtnEl.title = t('arcadeBtnTitle');
    this.arcadeBtnEl.setAttribute('aria-label', getLang() === 'zh' ? '维多利亚娱乐城' : 'Victoria Arcade');
    this.arcadeLabelEl.textContent = t('arcadeBtn');
    this.arcadeSubEl.textContent = t('arcadeSub');
    this.netBadgeEl.title = t('onlinePlayersTitle', { count: this.onlineCount });
    this.netLabelEl.textContent = getLang() === 'zh' ? '玩家' : 'PLAYERS';
    this.playersLabelEl.textContent = getLang() === 'zh' ? '在线玩家' : 'PLAYERS';
    this.playersBtnEl.title = t('onlinePlayersTitle', { count: this.onlineCount });
    this.bagStashBtnEl.title = t('stashItemTitle');
    this.bagStashBtnEl.setAttribute('aria-label', t('stashItemTitle'));
    this.hotbarClearBtnEl.title = t('clearBuildTitle');
    this.hotbarClearBtnEl.setAttribute('aria-label', t('clearBuildTitle'));
    this.navCloseBtnEl.title = t('cancel');
    this.navCloseBtnEl.setAttribute('aria-label', t('cancel'));
    if (this.navVisible && this.lastNavTargetName) {
      this.navTextEl.textContent = `${t('navLabel')} · ${this.lastNavTargetName}`;
    }
    this.syncCameraIndicator();
    this.syncPixelScaleButton();
    const spec = BLOCK_SPEC_BY_ID[this.lastSelectedBlock];
    if (spec) {
      this.buildBlockLabelEl.textContent = getLang() === 'zh' ? spec.zhName : spec.enName;
    }

    // Server & Account modal locale refresh
    this.serverModalTitleEl.textContent = t('serverModalTitle');
    this.serverUrlLabelEl.textContent = t('serverUrlLabel');
    this.serverUrlInputEl.placeholder = t('serverUrlPlaceholder');
    this.serverSaveBtnEl.textContent = t('serverSaveConnect');
    this.serverResetBtnEl.textContent = t('serverResetDefault');
    this.accountTitleEl.textContent = t('accountSectionTitle');
    this.accountRegTabEl.textContent = t('accountTabRegister');
    this.accountLoginTabEl.textContent = t('accountTabLogin');
    this.accountUserInputEl.placeholder = t('accountUserPlaceholder');
    this.accountPassInputEl.placeholder = t('accountPassPlaceholder');
    this.accountNickInputEl.placeholder = t('accountNickPlaceholder');
    this.accountLogoutBtnEl.textContent = t('accountLogoutBtn');
    this.setAccountMode(this.accountMode);
    this.setAccountState(this.currentAccount);
  }

  private submitHomeForm(): void {
    if (this.homeBusy) return;
    let room = this.homeRoomInputEl.value.trim();
    const title = this.homeTitleInputEl.value.trim();
    const password = this.homePassInputEl.value;
    if (!room && title) {
      room = `moto-${Math.floor(100 + Math.random() * 900)}`;
      this.homeRoomInputEl.value = room;
    }
    if (!room) {
      this.setHomeError(t('invalidRoom'));
      this.homeRoomInputEl.focus();
      return;
    }
    this.setHomeError(null);
    void this.callbacks.onJoinRoom?.(room, password, title);
  }

  private syncRoomPill(): void {
    const isGlobal = this.currentRoom === 'global';
    const label = isGlobal ? t('publicHall') : this.currentRoomTitle || this.currentRoom;
    this.homeRoomTextEl.textContent = label;
    this.homeRoomPillEl.title = isGlobal ? t('publicHall') : `${label} (#${this.currentRoom})`;
    this.homeRoomIconEl.innerHTML = getPixelIconSvg(
      this.currentRoomLocked ? 'lock' : isGlobal ? 'globe' : 'unlock',
      'vm-icon-sm'
    );
    this.homeRoomPillEl.classList.toggle('is-locked', this.currentRoomLocked);
    this.homeHostBadgeEl.classList.toggle('is-hidden', !this.currentRoomIsHost);
    this.homeRenameBtnEl.classList.toggle('is-hidden', !this.currentRoomIsHost);
    this.homePublicBtnEl.classList.toggle('is-hidden', isGlobal);
  }

  private toggleRenameRow(open: boolean): void {
    const next = open && this.currentRoomIsHost && this.currentRoom !== 'global';
    this.homeRenameOpen = next;
    this.homeRenameRowEl.classList.toggle('is-hidden', !next);
    if (next) {
      this.homeRenameInputEl.value = this.currentRoomTitle || this.currentRoom;
      window.requestAnimationFrame(() => {
        this.homeRenameInputEl.focus();
        this.homeRenameInputEl.select();
      });
    } else {
      this.homeRenameInputEl.blur();
    }
  }

  private submitRenameRoom(): void {
    if (this.homeBusy || !this.currentRoomIsHost) return;
    const nextTitle = this.homeRenameInputEl.value.trim();
    this.callbacks.onRenameRoom?.(nextTitle);
    this.toggleRenameRow(false);
  }

  private renderLobbyRooms(): void {
    this.homeLobbyCountEl.textContent = String(this.lobbyRooms.length);
    this.homeLobbyListEl.textContent = '';

    if (this.lobbyRooms.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'vm-home-lobby-empty';
      empty.textContent = t('noOtherRooms');
      this.homeLobbyListEl.appendChild(empty);
      return;
    }

    for (let i = 0; i < this.lobbyRooms.length; i++) {
      const room = this.lobbyRooms[i];
      const isGlobal = room.slug === 'global';
      const displayTitle = isGlobal ? t('publicHall') : room.title || room.slug;
      const showCodeSub = !isGlobal && displayTitle !== room.slug;

      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'vm-home-lobby-item';
      if (room.isCurrent) row.classList.add('is-current');
      if (room.locked) row.classList.add('is-locked');

      const left = document.createElement('div');
      left.className = 'vm-home-lobby-left';

      const icon = document.createElement('span');
      icon.className = 'vm-btn-icon vm-home-lobby-icon';
      icon.innerHTML = getPixelIconSvg(
        room.locked ? 'lock' : isGlobal ? 'globe' : 'unlock',
        'vm-icon-sm'
      );

      const names = document.createElement('div');
      names.className = 'vm-home-lobby-names';

      const titleEl = document.createElement('span');
      titleEl.className = 'vm-home-lobby-name';
      titleEl.textContent = displayTitle;
      names.appendChild(titleEl);

      if (showCodeSub) {
        const codeEl = document.createElement('span');
        codeEl.className = 'vm-home-lobby-code';
        codeEl.textContent = `#${room.slug}`;
        names.appendChild(codeEl);
      }

      left.append(icon, names);

      const right = document.createElement('div');
      right.className = 'vm-home-lobby-right';

      if (room.isCurrent) {
        const curBadge = document.createElement('span');
        curBadge.className = 'vm-home-lobby-tag is-current';
        curBadge.textContent = t('currentBadge');
        right.appendChild(curBadge);
      }

      const lockTag = document.createElement('span');
      lockTag.className = `vm-home-lobby-tag ${room.locked ? 'is-locked' : 'is-open'}`;
      lockTag.textContent = room.locked ? t('lockedRoom') : t('openRoom');

      const countTag = document.createElement('span');
      countTag.className = 'vm-home-lobby-players';
      const dot = document.createElement('span');
      dot.className = 'vm-home-lobby-dot';
      const num = document.createElement('span');
      num.textContent = t('playersCount', { count: room.count });
      countTag.append(dot, num);

      right.append(lockTag, countTag);
      row.append(left, right);

      row.addEventListener('click', () => {
        if (this.homeBusy || room.isCurrent) return;
        if (room.locked) {
          this.homeRoomInputEl.value = room.slug;
          this.homeTitleInputEl.value = '';
          this.homePassInputEl.value = '';
          this.setHomeError(t('enterPassForRoom', { room: displayTitle }));
          this.homePassInputEl.focus();
          return;
        }
        this.setHomeError(null);
        void this.callbacks.onJoinRoom?.(room.slug, '');
      });

      this.homeLobbyListEl.appendChild(row);
    }
  }

  private loadRecentRooms(): string[] {
    try {
      const raw = localStorage.getItem(RECENT_ROOMS_KEY);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return [];
      const out: string[] = [];
      for (let i = 0; i < arr.length && out.length < MAX_RECENT_ROOMS; i++) {
        const v = typeof arr[i] === 'string' ? arr[i].trim().slice(0, 20) : '';
        if (v && v !== 'global' && !out.includes(v)) out.push(v);
      }
      return out;
    } catch {
      return [];
    }
  }

  private rememberRecentRoom(slug: string): void {
    const clean = slug.trim().slice(0, 20);
    if (!clean || clean === 'global') return;
    this.recentRooms = [clean, ...this.recentRooms.filter((r) => r !== clean)].slice(
      0,
      MAX_RECENT_ROOMS
    );
    try {
      localStorage.setItem(RECENT_ROOMS_KEY, JSON.stringify(this.recentRooms));
    } catch {
      // Ignore storage quota errors
    }
    this.renderRecentRooms();
  }

  private renderRecentRooms(): void {
    if (this.recentRooms.length === 0) {
      this.homeRecentWrapEl.classList.add('is-hidden');
      this.homeRecentChipsEl.textContent = '';
      return;
    }
    this.homeRecentWrapEl.classList.remove('is-hidden');
    this.homeRecentChipsEl.textContent = '';
    for (let i = 0; i < this.recentRooms.length; i++) {
      const slug = this.recentRooms[i];
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'vm-home-recent-chip';
      chip.textContent = slug;
      chip.addEventListener('click', () => {
        if (this.homeBusy) return;
        this.homeRoomInputEl.value = slug;
        this.homeTitleInputEl.value = '';
        this.setHomeError(null);
        this.homePassInputEl.focus();
      });
      this.homeRecentChipsEl.appendChild(chip);
    }
  }

  private toggleGyro(): void {
    if (this.gyroEnabled) {
      this.disableGyro(true);
      return;
    }

    if (typeof window === 'undefined' || typeof DeviceOrientationEvent === 'undefined') {
      this.showToast(t('noGyro'), 'red', 'warning');
      return;
    }

    const doe = DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };

    if (typeof doe.requestPermission === 'function') {
      doe
        .requestPermission()
        .then((res) => {
          if (res === 'granted') {
            this.enableGyroListener();
          } else {
            this.showToast(t('noGyro'), 'red', 'warning');
          }
        })
        .catch(() => {
          this.showToast(t('noGyro'), 'red', 'warning');
        });
      return;
    }

    this.enableGyroListener();
  }

  private enableGyroListener(): void {
    if (this.gyroEnabled) return;
    this.gyroEnabled = true;
    this.gyroHasData = false;
    this.gyroBaseline = null;
    this.gyroSmoothed = 0;

    this.gyroBtnEl.classList.add('is-active');
    this.gyroBtnEl.setAttribute('aria-pressed', 'true');
    this.root.classList.add('vm-gyro-on');

    window.addEventListener('deviceorientation', this.onDeviceOrientation, { passive: true });

    if (this.gyroSensorTimer !== null) {
      window.clearTimeout(this.gyroSensorTimer);
    }
    this.gyroSensorTimer = window.setTimeout(() => {
      this.gyroSensorTimer = null;
      if (this.gyroEnabled && !this.gyroHasData) {
        this.disableGyro(false);
        this.showToast(t('noGyro'), 'red', 'warning');
      }
    }, GYRO_SENSOR_TIMEOUT_MS);
  }

  private disableGyro(showOffToast: boolean): void {
    if (this.gyroSensorTimer !== null) {
      window.clearTimeout(this.gyroSensorTimer);
      this.gyroSensorTimer = null;
    }
    if (this.gyroEnabled) {
      window.removeEventListener('deviceorientation', this.onDeviceOrientation);
    }

    this.gyroEnabled = false;
    this.gyroHasData = false;
    this.gyroBaseline = null;
    this.gyroSmoothed = 0;

    this.gyroBtnEl.classList.remove('is-active');
    this.gyroBtnEl.setAttribute('aria-pressed', 'false');
    this.root.classList.remove('vm-gyro-on');
    this.callbacks.onGyroSteer(null);

    if (showOffToast) {
      this.showToast(t('gyroOff'), 'gold', 'gyro');
    }
  }

  // -------------------------------------------------------------------------
  // PRIVATE BUILDERS & EVENTS
  // -------------------------------------------------------------------------

  private ensureAvatarPopoverBuilt(): void {
    if (this.avatarPopoverBuilt) return;
    this.avatarPopoverBuilt = true;

    // Inline nickname edit row (essential on mobile where top-bar nameplate is hidden!)
    const nameRow = document.createElement('div');
    nameRow.className = 'vm-avatar-name-row';

    const popNameInput = document.createElement('input');
    popNameInput.type = 'text';
    popNameInput.maxLength = 14;
    popNameInput.className = 'vm-avatar-name-input';
    popNameInput.spellcheck = false;
    popNameInput.autocomplete = 'off';
    popNameInput.placeholder = getLang() === 'zh' ? '输入昵称...' : 'Nickname...';
    popNameInput.setAttribute('aria-label', 'Rider nickname');
    popNameInput.value = this.currentName;
    this.avatarNameInputEl = popNameInput;

    const commitPopoverName = (): void => {
      const trimmed = popNameInput.value.trim().slice(0, 14);
      const nextName = trimmed.length > 0 ? trimmed : this.currentName;
      this.currentName = nextName;
      this.nameTextEl.textContent = nextName;
      this.nameInputEl.value = nextName;
      popNameInput.value = nextName;
      this.callbacks.onNameChange(nextName);
      popNameInput.blur();
      this.setAvatarPopoverOpen(false);
    };

    popNameInput.addEventListener('pointerdown', (e: PointerEvent) => e.stopPropagation());
    popNameInput.addEventListener('click', (e: MouseEvent) => e.stopPropagation());
    popNameInput.addEventListener('focus', () => {
      this.callbacks.onEditingName(true);
    });
    popNameInput.addEventListener('blur', () => {
      this.callbacks.onEditingName(false);
    });
    popNameInput.addEventListener('keydown', (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        commitPopoverName();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        popNameInput.value = this.currentName;
        popNameInput.blur();
        this.setAvatarPopoverOpen(false);
      }
    });
    popNameInput.addEventListener('keyup', (e: KeyboardEvent) => e.stopPropagation());
    popNameInput.addEventListener('keypress', (e: KeyboardEvent) => e.stopPropagation());

    const popSaveBtn = document.createElement('button');
    popSaveBtn.type = 'button';
    popSaveBtn.className = 'vm-avatar-name-save';
    popSaveBtn.textContent = getLang() === 'zh' ? '改名' : 'SAVE';
    popSaveBtn.addEventListener('click', (e: MouseEvent) => {
      e.stopPropagation();
      commitPopoverName();
    });

    nameRow.append(popNameInput, popSaveBtn);

    const grid = document.createElement('div');
    grid.className = 'vm-avatar-grid';

    for (let i = 0; i < AVATAR_COUNT; i++) {
      const meta = PIXEL_AVATARS[i];
      const opt = document.createElement('button');
      opt.type = 'button';
      opt.className = i === this.currentAvatarIdx ? 'vm-avatar-opt is-active' : 'vm-avatar-opt';
      opt.setAttribute('role', 'option');
      opt.setAttribute('aria-selected', String(i === this.currentAvatarIdx));
      opt.setAttribute('aria-label', meta ? meta.name : `Avatar ${i + 1}`);
      if (meta) opt.title = getLang() === 'zh' ? `${meta.zhName} (${meta.name})` : meta.name;

      const img = document.createElement('img');
      img.className = 'hud-avatar-img vm-avatar-opt-img';
      img.width = 38;
      img.height = 38;
      img.alt = '';
      img.draggable = false;
      img.src = getAvatarDataUrl(i, 1);

      opt.appendChild(img);
      opt.addEventListener('click', (e: MouseEvent) => {
        e.stopPropagation();
        this.selectAvatar(i, true);
        this.setAvatarPopoverOpen(false);
        opt.blur();
      });

      this.avatarOptEls.push(opt);
      grid.appendChild(opt);
    }

    // Compact upload & reset action row (pixel SVGs, zero emoji)
    const uploadRow = document.createElement('div');
    uploadRow.className = 'vm-avatar-upload-row';

    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/*';
    fileInput.className = 'vm-hidden-file';
    fileInput.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      fileInput.value = '';
      if (file) {
        this.callbacks.onCustomAvatarUpload(file);
        this.setAvatarPopoverOpen(false);
      }
    });

    const uploadBtn = document.createElement('button');
    uploadBtn.type = 'button';
    uploadBtn.className = 'vm-avatar-upload-btn';

    const uploadIcon = document.createElement('span');
    uploadIcon.className = 'vm-btn-icon';
    uploadIcon.innerHTML = getPixelIconSvg('upload', 'vm-icon-sm');

    const uploadLabel = document.createElement('span');
    uploadLabel.textContent = t('uploadAvatar');
    this.avatarUploadLabelEl = uploadLabel;

    uploadBtn.append(uploadIcon, uploadLabel);
    uploadBtn.addEventListener('click', (e: MouseEvent) => {
      e.stopPropagation();
      fileInput.click();
      uploadBtn.blur();
    });

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'vm-avatar-reset-btn is-hidden';
    resetBtn.innerHTML = getPixelIconSvg('reset', 'vm-icon-sm');
    resetBtn.title = t('clearAvatarTitle');
    resetBtn.setAttribute('aria-label', 'Reset custom avatar');
    resetBtn.addEventListener('click', (e: MouseEvent) => {
      e.stopPropagation();
      this.callbacks.onClearCustomAvatar();
      this.refreshLocalAvatar();
      this.setAvatarPopoverOpen(false);
      resetBtn.blur();
    });
    this.avatarResetBtnEl = resetBtn;

    uploadRow.append(uploadBtn, resetBtn, fileInput);
    this.avatarPopoverEl.append(nameRow, grid, uploadRow);
    this.syncCustomResetBtn();
  }

  private syncCustomResetBtn(): void {
    if (!this.avatarResetBtnEl) return;
    const hasCustom = Boolean(this.localRiderId && getCustomAvatarDataUrl(this.localRiderId));
    this.avatarResetBtnEl.classList.toggle('is-hidden', !hasCustom);
  }

  private selectAvatar(avatarIdx: number, notify: boolean): void {
    const nextIdx = normalizeAvatarIdx(avatarIdx);
    this.currentAvatarIdx = nextIdx;

    if (this.avatarPopoverBuilt) {
      for (let i = 0; i < this.avatarOptEls.length; i++) {
        const active = i === nextIdx;
        this.avatarOptEls[i].classList.toggle('is-active', active);
        this.avatarOptEls[i].setAttribute('aria-selected', String(active));
      }
    }

    if (notify) {
      this.callbacks.onAvatarChange(nextIdx);
    }

    this.avatarImgEl.src = this.localRiderId
      ? getRiderAvatarDataUrl(this.localRiderId, nextIdx, 1)
      : getAvatarDataUrl(nextIdx, 1);
    this.syncCustomResetBtn();
  }

  private setAvatarPopoverOpen(open: boolean): void {
    if (this.avatarPopoverOpen === open) return;
    if (open) {
      this.ensureAvatarPopoverBuilt();
      if (this.avatarNameInputEl) {
        this.avatarNameInputEl.value = this.currentName;
      }
      this.syncCustomResetBtn();
    }
    this.avatarPopoverOpen = open;
    this.avatarPopoverEl.classList.toggle('is-open', open);
    this.avatarBtnEl.classList.toggle('is-open', open);
    this.avatarBtnEl.setAttribute('aria-expanded', String(open));

    if (open) {
      this.resetVirtualJoystick();
      if (this.drawerOpen) {
        this.setDrawerOpen(false);
      }
      document.addEventListener('pointerdown', this.onDocPointerDown);
      document.addEventListener('keydown', this.onDocKeyDown, true);
    } else {
      if (!this.drawerOpen) {
        document.removeEventListener('pointerdown', this.onDocPointerDown);
      }
      if (!this.homeModalOpen && !this.serverModalOpen && !this.drawerOpen) {
        document.removeEventListener('keydown', this.onDocKeyDown, true);
      }
    }
  }

  private renderFeed(): void {
    const count = this.feedEntries.length;
    for (let i = 0; i < FEED_SLOTS; i++) {
      const slot = this.feedLines[i];
      if (i >= count) {
        slot.root.className = 'vm-feed-line is-hidden';
        continue;
      }
      const entry = this.feedEntries[i];
      slot.root.dataset.accent = entry.accent;
      slot.root.className = entry.fading ? 'vm-feed-line is-fading' : 'vm-feed-line';
      if (entry.icon) {
        slot.iconEl.innerHTML = getPixelIconSvg(entry.icon, 'vm-icon-sm');
        slot.iconEl.classList.remove('is-hidden');
      } else {
        slot.iconEl.textContent = '';
        slot.iconEl.classList.add('is-hidden');
      }
      slot.textEl.textContent = entry.text;
    }
  }

  private bindNameplateEvents(): void {
    this.nameplateEl.addEventListener('click', () => {
      if (this.avatarPopoverOpen) {
        this.setAvatarPopoverOpen(false);
      }
      if (!this.editingName) {
        this.startEditingName();
      }
    });

    this.nameInputEl.addEventListener('keydown', (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        this.finishEditingName(true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.finishEditingName(false);
      }
    });

    this.nameInputEl.addEventListener('keyup', (e: KeyboardEvent) => {
      e.stopPropagation();
    });

    this.nameInputEl.addEventListener('blur', () => {
      if (this.editingName) {
        this.finishEditingName(true);
      }
    });
  }

  private startEditingName(): void {
    this.editingName = true;
    this.nameplateEl.classList.add('is-editing');
    this.nameInputEl.value = this.currentName;
    this.callbacks.onEditingName(true);
    this.nameInputEl.focus();
    this.nameInputEl.select();
  }

  private finishEditingName(commit: boolean): void {
    if (!this.editingName) return;
    this.editingName = false;
    this.nameplateEl.classList.remove('is-editing');

    if (commit) {
      const trimmed = this.nameInputEl.value.trim().slice(0, 14);
      const nextName = trimmed.length > 0 ? trimmed : this.currentName;
      this.currentName = nextName;
      this.nameTextEl.textContent = nextName;
      this.callbacks.onNameChange(nextName);
    } else {
      this.nameInputEl.value = this.currentName;
    }

    this.callbacks.onEditingName(false);
    this.nameInputEl.blur();
  }

  private applyPixelScale(scale: number): void {
    this.pixelScale = scale === 2 ? 2 : 1;
    this.syncPixelScaleButton();
  }

  private syncPixelScaleButton(): void {
    const isZh = getLang() === 'zh';
    const isRetro = this.pixelScale === 2;
    const compact = typeof window !== 'undefined' && window.innerWidth <= 640;
    const label = isRetro
      ? isZh
        ? '像素'
        : 'PX'
      : compact
        ? 'PBR'
        : isZh
          ? '高画质'
          : 'PBR';
    const title = isRetro ? t('pixelMode') : t('hdMode');
    this.pxBtnEl.textContent = label;
    this.pxBtnEl.title = title;
    this.pxBtnEl.setAttribute('aria-label', title);
    this.pxBtnEl.classList.toggle('is-retro', isRetro);
    if (this.drawerPxBtnEl) {
      this.drawerPxBtnEl.innerHTML = `<span class="vm-btn-icon">${getPixelIconSvg('sparkle', 'vm-icon-xs')}</span><span class="vm-btn-text">${label}</span>`;
      this.drawerPxBtnEl.title = title;
      this.drawerPxBtnEl.setAttribute('aria-label', title);
      this.drawerPxBtnEl.classList.toggle('is-retro', isRetro);
    }
  }

  private applyCameraMode(mode: number): void {
    this.cameraMode = ((mode % 3) + 3) % 3;
    this.syncCameraIndicator();
  }

  private syncRegroupState(enabled: boolean): void {
    if (this.hasOnlinePeers === enabled) return;
    this.hasOnlinePeers = enabled;
    this.regroupBtnEl.disabled = !enabled;
  }

  private buildKeycaps(): HTMLDivElement {
    const wrap = document.createElement('div');
    wrap.className = 'vm-keycaps';
    wrap.dataset.hudPanel = 'keycaps';

    const row = document.createElement('div');
    row.className = 'vm-keycaps-row';

    const makeKey = (label: string, bit: number, extraClass = '', accent = ''): HTMLSpanElement => {
      const el = document.createElement('span');
      el.className = extraClass ? `vm-key ${extraClass}` : 'vm-key';
      if (accent) el.dataset.accent = accent;
      el.textContent = label;
      if (bit !== 0) {
        this.keyBindings.push({ el, bit });
      }
      return el;
    };

    const makePcPill = (
      iconId: PixelIconId,
      keyLabel: string,
      bit: number,
      accent = '',
      wide = false
    ): HTMLSpanElement => {
      const pill = document.createElement('span');
      pill.className = 'vm-pc-pill';
      if (accent) pill.dataset.accent = accent;

      const iconWrap = document.createElement('span');
      iconWrap.className = 'vm-pc-pill-icon';
      iconWrap.innerHTML = getPixelIconSvg(iconId, 'vm-icon-xs');

      const keyEl = document.createElement('span');
      keyEl.className = wide ? 'vm-key vm-key-wide' : 'vm-key';
      if (accent) keyEl.dataset.accent = accent;
      keyEl.textContent = keyLabel;

      pill.append(iconWrap, keyEl);
      if (bit !== 0) {
        this.keyBindings.push({ el: pill, bit });
        this.keyBindings.push({ el: keyEl, bit });
      }
      return pill;
    };

    const wasd = document.createElement('div');
    wasd.className = 'vm-key-wasd';
    wasd.append(
      makeKey('W', 1, 'vm-key-w'),
      makeKey('A', 2, 'vm-key-a'),
      makeKey('S', 4, 'vm-key-s'),
      makeKey('D', 8, 'vm-key-d')
    );

    const rideGroup = document.createElement('div');
    rideGroup.className = 'vm-pc-group vm-pc-group--ride';
    rideGroup.append(
      makePcPill('ctl_nitro', 'SHF', 512, 'cyan', true),
      makePcPill('ctl_wheelie', 'SPC', 256, '', true),
      makePcPill('ctl_attack', 'LMB', 16, 'red', true),
      makePcPill('ctl_dismount', 'F', 64, 'gold'),
      makePcPill('ctl_cam_eye', 'V', 1024, 'cyan'),
      makePcPill('ctl_item_use', 'R', 128, 'gold')
    );

    const footGroup = document.createElement('div');
    footGroup.className = 'vm-pc-group vm-pc-group--foot';
    footGroup.append(
      makePcPill('ctl_sprint', 'SHF', 512, 'cyan', true),
      makePcPill('ctl_jump', 'SPC', 256, '', true),
      makePcPill('ctl_break', 'LMB', 16, 'red', true),
      makePcPill('ctl_place', 'RMB', 32, 'gold', true),
      makePcPill('ctl_interact', 'F', 64, 'gold'),
      makePcPill('ctl_cam_eye', 'V', 1024, 'cyan')
    );

    row.append(wasd, rideGroup, footGroup);
    wrap.append(row);
    return wrap;
  }

  private buildTouchControls(): HTMLDivElement {
    const layer = document.createElement('div');
    layer.className = 'vm-touch-layer';

    // -----------------------------------------------------------------------
    // A. PUBG MOBILE LEFT-THUMB FLOATING ANALOG VIRTUAL JOYSTICK
    // -----------------------------------------------------------------------
    const joyZone = document.createElement('div');
    joyZone.className = 'vm-joy-zone';
    joyZone.dataset.hudPanel = 'joy-left';

    const leftStick = document.createElement('div');
    leftStick.className = 'vm-joy vm-joy-left';
    leftStick.setAttribute('aria-label', 'Move joystick');

    const sprintBadge = document.createElement('span');
    sprintBadge.className = 'vm-joy-sprint-badge';
    sprintBadge.setAttribute('aria-hidden', 'true');
    sprintBadge.innerHTML = getPixelIconSvg(this.isOnFoot ? 'ctl_sprint' : 'ctl_nitro', 'vm-icon-xs');
    this.joySprintBadgeEl = sprintBadge;

    const ticks = document.createElement('span');
    ticks.className = 'vm-joy-ticks';
    ticks.setAttribute('aria-hidden', 'true');

    const leftKnob = document.createElement('span');
    leftKnob.className = 'vm-joy-knob vm-joy-knob-left';

    leftStick.append(sprintBadge, ticks, leftKnob);
    joyZone.appendChild(leftStick);

    let leftPid: number | null = null;
    let leftEngaged = false;
    let leftMouseHadButtons = false;
    let leftCx = 0;
    let leftCy = 0;
    let leftMaxR = 38;
    let lastSprintLock = false;

    const updateLeftStick = (clientX: number, clientY: number): void => {
      const rawDx = clientX - leftCx;
      const rawDy = clientY - leftCy;
      const dist = Math.hypot(rawDx, rawDy);
      const scale = dist > leftMaxR && dist > 0 ? leftMaxR / dist : 1;
      const dx = rawDx * scale;
      const dy = rawDy * scale;

      leftKnob.style.transform = `translate3d(${Math.round(dx)}px, ${Math.round(dy)}px, 0)`;

      const nx = leftMaxR > 0 ? dx / leftMaxR : 0;
      const ny = leftMaxR > 0 ? dy / leftMaxR : 0;
      const distRatio = Math.min(1, Math.hypot(nx, ny));

      const sprintLock = ny < -0.78;
      if (sprintLock !== lastSprintLock) {
        lastSprintLock = sprintLock;
        leftStick.classList.toggle('is-sprint-lock', sprintLock);
      }

      if (this.isOnFoot) {
        let fwd = 0;
        let strafe = 0;
        if (distRatio > 0.12) {
          const mag = Math.min(1, (distRatio - 0.12) / 0.88);
          fwd = (-ny / distRatio) * mag;
          strafe = (nx / distRatio) * mag;
        }
        this.callbacks.onFootTouchInput?.({
          forward: fwd,
          strafe,
          sprint: distRatio > 0.82 && ny < -0.35,
        });
        return;
      }

      const absX = Math.abs(nx);
      let steer = 0;
      if (absX > 0.12) {
        steer = Math.sign(nx) * Math.min(1, (absX - 0.12) / 0.88);
        steer = Math.round(steer * 1000) / 1000;
      }

      this.joyNitro = ny < -0.82;
      this.joyBrake = ny > 0.78;
      this.callbacks.onTouchInput?.({
        analogSteer: steer,
        nitro: this.joyNitro || this.btnNitro,
        brake: this.joyBrake || this.btnBrake,
      });
    };

    const resetLeftStick = (): void => {
      const prevPid = leftPid;
      const wasEngaged =
        leftEngaged ||
        prevPid !== null ||
        this.joyNitro ||
        this.joyBrake ||
        leftStick.classList.contains('is-active');

      leftPid = null;
      leftEngaged = false;
      leftMouseHadButtons = false;
      lastSprintLock = false;
      this.joyNitro = false;
      this.joyBrake = false;
      leftStick.classList.remove('is-active', 'is-sprint-lock', 'is-sprinting');
      leftStick.style.transform = '';
      leftKnob.style.transform = 'translate3d(0, 0, 0)';

      if (prevPid !== null) {
        try {
          if (joyZone.hasPointerCapture(prevPid)) {
            joyZone.releasePointerCapture(prevPid);
          }
        } catch {
          // Ignore synthetic or already-released pointer captures
        }
      }

      if (wasEngaged) {
        this.callbacks.onFootTouchInput?.({ forward: 0, strafe: 0, sprint: false });
        this.callbacks.onTouchInput?.({
          analogSteer: null,
          left: false,
          right: false,
          nitro: this.btnNitro,
          brake: this.btnBrake,
        });
      }
    };
    this.resetLeftStickFn = resetLeftStick;

    joyZone.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      if (RadialWheelOverlay.isAnyPointerOwned(e.pointerId)) return;
      // Recover automatically from any stale/missed-release pointer instead of deadlocking
      if (leftPid !== null) {
        resetLeftStick();
      }
      leftPid = e.pointerId;
      leftEngaged = true;
      leftMouseHadButtons = e.pointerType === 'mouse' && (e.buttons & 1) !== 0;
      try {
        joyZone.setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic events
      }

      // Measure resting stick position before floating it near the touch point
      leftStick.style.transform = '';
      const zoneRect = joyZone.getBoundingClientRect();
      const stickRect = leftStick.getBoundingClientRect();
      const stickW = Math.max(88, stickRect.width || 116);
      const stickH = Math.max(88, stickRect.height || 116);
      const restCx = stickRect.left + stickW * 0.5;
      const restCy = stickRect.top + stickH * 0.5;

      const minCx = zoneRect.left + stickW * 0.5;
      const maxCx = Math.max(minCx, zoneRect.right - stickW * 0.5);
      const minCy = zoneRect.top + stickH * 0.5;
      const maxCy = Math.max(minCy, zoneRect.bottom - stickH * 0.5);

      const targetCx = Math.max(minCx, Math.min(maxCx, e.clientX));
      const targetCy = Math.max(minCy, Math.min(maxCy, e.clientY));
      const ox = Math.round(targetCx - restCx);
      const oy = Math.round(targetCy - restCy);

      leftStick.style.transform = `translate3d(${ox}px, ${oy}px, 0)`;
      leftCx = targetCx;
      leftCy = targetCy;
      leftMaxR = Math.max(24, stickW * 0.36);
      leftStick.classList.add('is-active');
      updateLeftStick(e.clientX, e.clientY);
    });

    joyZone.addEventListener('pointermove', (e: PointerEvent) => {
      if (e.pointerId !== leftPid) return;
      if (
        e.pointerType === 'mouse' &&
        (e.buttons & 1) === 0 &&
        (e.isTrusted || leftMouseHadButtons)
      ) {
        resetLeftStick();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      updateLeftStick(e.clientX, e.clientY);
    });

    const onLeftRelease = (e: PointerEvent): void => {
      if (e.pointerId !== leftPid) return;
      e.preventDefault();
      e.stopPropagation();
      resetLeftStick();
    };
    joyZone.addEventListener('pointerup', onLeftRelease);
    joyZone.addEventListener('pointercancel', onLeftRelease);
    joyZone.addEventListener('lostpointercapture', onLeftRelease);
    joyZone.addEventListener('contextmenu', (e: Event) => {
      e.preventDefault();
      if (leftPid !== null || leftEngaged) {
        resetLeftStick();
      }
    });

    // Global anti-stuck safety nets for missed releases, off-screen drags, OS gestures, & tab switches
    window.addEventListener('pointermove', (e: PointerEvent) => {
      if (leftPid === null || e.pointerId !== leftPid) return;
      if (
        e.pointerType === 'mouse' &&
        (e.buttons & 1) === 0 &&
        (e.isTrusted || leftMouseHadButtons)
      ) {
        resetLeftStick();
        return;
      }
      updateLeftStick(e.clientX, e.clientY);
    });
    const onWindowPointerRelease = (e: PointerEvent): void => {
      if (leftPid === null || e.pointerId !== leftPid) return;
      resetLeftStick();
    };
    window.addEventListener('pointerup', onWindowPointerRelease, true);
    window.addEventListener('pointercancel', onWindowPointerRelease, true);
    window.addEventListener('blur', () => {
      if (leftPid !== null || leftEngaged) {
        resetLeftStick();
      }
    });
    window.addEventListener('contextmenu', () => {
      if (leftPid !== null || leftEngaged) {
        resetLeftStick();
      }
    });
    const onWindowTouchEnd = (e: TouchEvent): void => {
      if (leftPid !== null && e.touches.length === 0) {
        resetLeftStick();
      }
    };
    window.addEventListener('touchend', onWindowTouchEnd, { passive: true, capture: true });
    window.addEventListener('touchcancel', onWindowTouchEnd, { passive: true, capture: true });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && (leftPid !== null || leftEngaged)) {
        resetLeftStick();
      }
    });

    // Helper for circular PUBG Mobile action buttons (zero text labels)
    const makePubgBtn = (
      className: string,
      action: string,
      iconId: PixelIconId,
      ariaLabel: string
    ): { btn: HTMLButtonElement; iconWrap: HTMLSpanElement } => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = className;
      btn.dataset.hudAction = action;
      btn.setAttribute('aria-label', ariaLabel);
      btn.title = ariaLabel;
      const iconWrap = document.createElement('span');
      iconWrap.className = 'vm-pubg-icon-wrap';
      iconWrap.innerHTML = getPixelIconSvg(iconId, 'vm-pubg-icon');
      btn.appendChild(iconWrap);
      return { btn, iconWrap };
    };

    const bindTapBtn = (btn: HTMLButtonElement, onTap: () => void): void => {
      let activePid: number | null = null;
      btn.addEventListener('pointerdown', (e: PointerEvent) => {
        e.preventDefault();
        e.stopPropagation();
        if (activePid !== null || RadialWheelOverlay.isAnyPointerOwned(e.pointerId)) return;
        activePid = e.pointerId;
        try {
          btn.setPointerCapture(e.pointerId);
        } catch {
          // Ignore synthetic events
        }
        btn.classList.add('is-pressed');
        onTap();
      });
      const clearPress = (e: PointerEvent): void => {
        if (e.pointerId !== activePid) return;
        e.preventDefault();
        e.stopPropagation();
        activePid = null;
        btn.classList.remove('is-pressed');
      };
      btn.addEventListener('pointerup', clearPress);
      btn.addEventListener('pointercancel', clearPress);
      btn.addEventListener('lostpointercapture', clearPress);
    };

    const bindHoldBtn = (
      btn: HTMLButtonElement,
      onChange: (pressed: boolean) => void,
      canHandle?: () => boolean
    ): void => {
      let activePid: number | null = null;
      btn.addEventListener('pointerdown', (e: PointerEvent) => {
        if (canHandle && !canHandle()) return;
        e.preventDefault();
        e.stopPropagation();
        if (activePid !== null || RadialWheelOverlay.isAnyPointerOwned(e.pointerId)) return;
        activePid = e.pointerId;
        try {
          btn.setPointerCapture(e.pointerId);
        } catch {
          // Ignore synthetic events
        }
        btn.classList.add('is-pressed');
        onChange(true);
      });
      const release = (e: PointerEvent): void => {
        if (e.pointerId !== activePid) return;
        e.preventDefault();
        e.stopPropagation();
        activePid = null;
        btn.classList.remove('is-pressed');
        onChange(false);
      };
      btn.addEventListener('pointerup', release);
      btn.addEventListener('pointercancel', release);
      btn.addEventListener('lostpointercapture', release);
    };

    // -----------------------------------------------------------------------
    // B1. RIGHT-THUMB RADIAL CLUSTER — RIDING MODE
    // -----------------------------------------------------------------------
    const rideCluster = document.createElement('div');
    rideCluster.className = 'vm-pubg-cluster vm-pubg-cluster--ride';
    rideCluster.dataset.hudPanel = 'pubg-ride';

    const rideAttack = makePubgBtn(
      'vm-pubg-btn vm-pubg-btn--primary vm-pubg-ride-attack',
      'pubg-ride-attack',
      'ctl_attack',
      'Attack / Hold for Skills'
    );
    this.pubgRideAttackBtnEl = rideAttack.btn;

    const rideNitro = makePubgBtn(
      'vm-pubg-btn vm-pubg-ride-nitro',
      'pubg-ride-nitro',
      'ctl_nitro',
      'Nitro Boost'
    );
    bindHoldBtn(rideNitro.btn, (pressed) => {
      this.btnNitro = pressed;
      this.callbacks.onTouchInput?.({ nitro: this.joyNitro || this.btnNitro });
    });

    const rideBrake = makePubgBtn(
      'vm-pubg-btn vm-pubg-ride-brake',
      'pubg-ride-brake',
      'ctl_brake',
      'Brake'
    );
    bindHoldBtn(rideBrake.btn, (pressed) => {
      this.btnBrake = pressed;
      this.callbacks.onTouchInput?.({ brake: this.joyBrake || this.btnBrake });
    });

    const rideWheelie = makePubgBtn(
      'vm-pubg-btn vm-pubg-ride-wheelie',
      'pubg-ride-wheelie',
      'ctl_wheelie',
      'Wheelie'
    );
    bindHoldBtn(rideWheelie.btn, (pressed) => {
      this.callbacks.onTouchInput?.({ wheelie: pressed });
    });

    const rideItem = makePubgBtn(
      'vm-pubg-btn vm-pubg-ride-item is-empty',
      'pubg-ride-item',
      'ctl_item_use',
      'Use Item'
    );
    const rideItemBadge = document.createElement('span');
    rideItemBadge.className = 'vm-pubg-badge is-hidden';
    rideItem.btn.appendChild(rideItemBadge);
    this.pubgRideItemBtnEl = rideItem.btn;
    this.pubgRideItemIconEl = rideItem.iconWrap;
    this.pubgRideItemBadgeEl = rideItemBadge;
    bindTapBtn(rideItem.btn, () => {
      if (!this.itemSlots[0].btn.disabled) {
        this.callbacks.onUseItem(0);
      }
    });

    const rideDismount = makePubgBtn(
      'vm-pubg-btn vm-pubg-btn--sm vm-pubg-ride-dismount',
      'pubg-ride-dismount',
      'ctl_dismount',
      t('dismountBtn')
    );
    this.pubgRideDismountBtnEl = rideDismount.btn;
    bindTapBtn(rideDismount.btn, () => {
      this.callbacks.onToggleDismount?.();
    });

    rideCluster.append(
      rideAttack.btn,
      rideNitro.btn,
      rideBrake.btn,
      rideWheelie.btn,
      rideItem.btn,
      rideDismount.btn
    );

    // -----------------------------------------------------------------------
    // B2. RIGHT-THUMB RADIAL CLUSTER — ON-FOOT MODE
    // -----------------------------------------------------------------------
    const footCluster = document.createElement('div');
    footCluster.className = 'vm-pubg-cluster vm-pubg-cluster--foot';
    footCluster.dataset.hudPanel = 'pubg-foot';

    const footBreak = makePubgBtn(
      'vm-pubg-btn vm-pubg-btn--primary vm-pubg-foot-break',
      'pubg-foot-break',
      'ctl_break',
      'Break / Attack · Hold for Skills'
    );
    this.pubgFootBreakBtnEl = footBreak.btn;

    const footJump = makePubgBtn(
      'vm-pubg-btn vm-pubg-foot-jump',
      'pubg-foot-jump',
      'ctl_jump',
      'Jump · Hold for Actions'
    );
    this.pubgFootJumpBtnEl = footJump.btn;
    bindHoldBtn(
      footJump.btn,
      (pressed) => {
        this.callbacks.onFootTouchInput?.({ jump: pressed });
      },
      () => !this.footJumpWheelBound
    );

    const footPlace = makePubgBtn(
      'vm-pubg-btn vm-pubg-foot-place',
      'pubg-foot-place',
      'ctl_place',
      'Place Block · Hold for Materials'
    );
    const placeSwatch = document.createElement('img');
    placeSwatch.className = 'vm-pubg-place-swatch';
    placeSwatch.draggable = false;
    placeSwatch.alt = '';
    const placeCount = document.createElement('span');
    placeCount.className = 'vm-pubg-place-count is-hidden';
    footPlace.btn.append(placeSwatch, placeCount);
    this.pubgFootPlaceBtnEl = footPlace.btn;
    this.pubgFootPlaceSwatchEl = placeSwatch;
    this.pubgFootPlaceCountEl = placeCount;

    const footWeapon = makePubgBtn(
      'vm-pubg-btn vm-pubg-btn--sm vm-pubg-foot-weapon',
      'pubg-foot-weapon',
      WEAPON_ICON_MAP[WEAPONS[0].id],
      weaponName(WEAPONS[0].id)
    );
    this.pubgFootWeaponBtnEl = footWeapon.btn;
    this.pubgFootWeaponIconEl = footWeapon.iconWrap;

    const footInteract = makePubgBtn(
      'vm-pubg-btn vm-pubg-foot-interact is-hidden',
      'pubg-foot-interact',
      'ctl_interact',
      t('interactBtn')
    );
    this.pubgFootInteractBtnEl = footInteract.btn;
    this.pubgFootInteractIconEl = footInteract.iconWrap;
    bindTapBtn(footInteract.btn, () => {
      this.callbacks.onInteract?.();
    });

    const footMount = makePubgBtn(
      'vm-pubg-btn vm-pubg-btn--sm vm-pubg-foot-mount',
      'pubg-foot-mount',
      'ctl_mount',
      t('mountBtn')
    );
    this.pubgFootMountBtnEl = footMount.btn;
    bindTapBtn(footMount.btn, () => {
      this.callbacks.onToggleDismount?.();
    });

    footCluster.append(
      footBreak.btn,
      footJump.btn,
      footPlace.btn,
      footWeapon.btn,
      footInteract.btn,
      footMount.btn
    );

    layer.append(joyZone, rideCluster, footCluster);
    return layer;
  }

  private buildMaterialWheelLayers(): readonly RadialWheelLayer[] {
    const isZh = getLang() === 'zh';
    const makeItem = (spec: (typeof BLOCK_SPECS)[number]): RadialWheelItem => {
      const hexColor = `#${spec.particleHex.toString(16).padStart(6, '0')}`;
      const rawQty = this.blockInventoryCounts[spec.id];
      const hasQty = this.hasInventoryCounts && typeof rawQty === 'number' && Number.isFinite(rawQty);
      const qty = hasQty ? Math.max(0, Math.floor(rawQty)) : null;
      return {
        id: String(spec.id),
        label: isZh ? spec.zhName : spec.enName,
        shortLabel: isZh ? BLOCK_SHORT_ZH[spec.id] : BLOCK_SHORT_EN[spec.id],
        accentColor: hexColor,
        swatchUrl: getBlockSwatchUrl(spec.id),
        swatchColor: hexColor,
        badgeText: qty !== null ? (qty > 99 ? '99+' : String(qty)) : undefined,
        isDisabled: qty !== null && qty <= 0,
      };
    };

    return [
      {
        label: 'L1',
        items: BLOCK_SPECS.slice(0, 5).map(makeItem),
      },
      {
        label: 'L2',
        items: BLOCK_SPECS.slice(5, 10).map(makeItem),
      },
    ];
  }

  private buildSkillWheelLayers(): readonly RadialWheelLayer[] {
    const isZh = getLang() === 'zh';
    const makeItem = (spec: (typeof ABILITY_SPECS)[number]): RadialWheelItem => {
      const cd = this.callbacks.getAbilityCooldown?.(spec.id) ?? null;
      const rem = cd ? Math.max(0, cd.remaining) : 0;
      const cooling = rem > 0.05;
      const badgeText = cooling
        ? rem >= 10
          ? `${Math.ceil(rem)}s`
          : `${rem.toFixed(1)}s`
        : undefined;
      return {
        id: spec.id,
        label: isZh ? spec.zhName : spec.enName,
        shortLabel: isZh ? ABILITY_SHORT_ZH[spec.id] : ABILITY_SHORT_EN[spec.id],
        accentColor: spec.color,
        iconSvg: ABILITY_GLYPHS[spec.id],
        badgeText,
        isDisabled: cooling,
      };
    };

    return [
      {
        label: 'L1',
        items: ABILITY_SPECS.slice(0, 5).map(makeItem),
      },
      {
        label: 'L2',
        items: ABILITY_SPECS.slice(5, 10).map(makeItem),
      },
    ];
  }

  private initRadialWheels(): void {
    this.weaponWheel = new RadialWheelOverlay({
      storageKey: 'vm-weapon-wheel-v1',
      kind: 'weapon',
      container: this.root,
      getLayers: () => [{
        label: 'WEAPON',
        items: this.unlockedWeapons.map((id) => ({
          id: String(id),
          label: weaponName(id),
          iconSvg: getPixelIconSvg(WEAPON_ICON_MAP[id], 'vm-icon-sm'),
        })),
      }],
      onOpen: () => this.callbacks.onWheelOpen?.(),
      onHoverChange: (sel, meta) => {
        if (sel) this.callbacks.onWheelTick?.(sel.layer, Boolean(meta?.isLayerSwitch));
      },
      onClose: (info) => this.callbacks.onWheelClose?.(Boolean(info?.cancelled)),
      onSelect: (sel) => {
        const weapon = Number(sel.item.id) as WeaponType;
        if (!this.unlockedWeapons.includes(weapon)) return;
        this.callbacks.onWheelConfirm?.();
        this.callbacks.onSelectWeapon(weapon);
        this.applyWeaponHighlight(weapon, false);
      },
    });
    for (const btn of [this.weaponTabBtnEl, this.weaponCycleBtnEl, this.footWeaponBtnEl, this.hotbarWeaponBtnEl, this.pubgFootWeaponBtnEl]) {
      if (!btn) continue;
      const cycle = () => {
        const next = this.getNextUnlockedWeapon();
        this.callbacks.onSelectWeapon(next);
        this.applyWeaponHighlight(next, false);
        btn.blur();
      };
      this.weaponWheel.bindTrigger(btn, {
        canOpenWheel: () => !RadialWheelOverlay.isAnyWheelOpen(),
        onTap: cycle,
      });
      // Native keyboard activation has no pointer gesture.
      btn.addEventListener('click', (event) => {
        event.stopPropagation();
        if (event.detail === 0) cycle();
      });
    }

    this.materialWheel = new RadialWheelOverlay({
      storageKey: MATERIAL_WHEEL_STORAGE_KEY,
      kind: 'material',
      container: this.root,
      longPressMs: 220,
      defaultLayer: 0,
      defaultSlots: [2, 0], // Default block 3 (WOOD planks)
      allowSelectDisabled: true,
      getLayers: () => this.buildMaterialWheelLayers(),
      onOpen: () => {
        this.callbacks.onWheelOpen?.();
      },
      onHoverChange: (sel: RadialWheelSelection | null, meta?: RadialWheelHoverMeta) => {
        if (!sel) return;
        this.callbacks.onWheelTick?.(sel.layer, Boolean(meta?.isLayerSwitch));
      },
      onClose: (info?: RadialWheelCloseInfo) => {
        this.callbacks.onWheelClose?.(Boolean(info?.cancelled));
      },
      onSelect: (sel: RadialWheelSelection) => {
        this.callbacks.onWheelConfirm?.();
        const parsed = Number(sel.item.id);
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 10) return;
        const blockId = parsed as BlockType;
        this.applySelectedBlockUi(blockId);
        this.callbacks.onSelectBlock?.(blockId);
      },
    });

    if (this.pubgFootPlaceBtnEl) {
      this.materialWheel.bindTrigger(this.pubgFootPlaceBtnEl, {
        onTap: () => {
          this.callbacks.onPlaceBlock?.();
        },
        canOpenWheel: () => this.isOnFoot && !this.isWeaponWheelOpen(),
      });
    }

    // Restore persisted material preview swatch immediately on startup
    const savedBlock = this.getSavedMaterialBlock();
    this.applySelectedBlockUi(savedBlock ?? this.lastSelectedBlock);

    this.skillWheel = new RadialWheelOverlay({
      storageKey: SKILL_WHEEL_STORAGE_KEY,
      kind: 'skill',
      container: this.root,
      longPressMs: 220,
      defaultLayer: 0,
      defaultSlots: [0, 0],
      allowSelectDisabled: true,
      enableDirectionalAim: true,
      getLayers: () => this.buildSkillWheelLayers(),
      onOpen: () => {
        this.callbacks.onWheelOpen?.();
      },
      onHoverChange: (sel: RadialWheelSelection | null, meta?: RadialWheelHoverMeta) => {
        if (!sel) return;
        this.callbacks.onWheelTick?.(
          sel.layer,
          Boolean(meta?.isLayerSwitch || meta?.enteringAim)
        );
      },
      onActivate: () => {
        this.callbacks.onWheelLock?.();
      },
      onAimChange: (sel: RadialWheelSelection, aim: RadialWheelAim | null) => {
        const abilityId = sel.item.id as AbilityId;
        this.callbacks.onSkillWheelAimChange?.(abilityId, aim);
      },
      onClose: (info?: RadialWheelCloseInfo) => {
        this.callbacks.onWheelClose?.(Boolean(info?.cancelled));
      },
      onSelect: (sel: RadialWheelSelection, aim?: RadialWheelAim | null) => {
        this.callbacks.onWheelConfirm?.();
        const abilityId = sel.item.id as AbilityId;
        this.callbacks.onCastAbility?.(abilityId, aim ?? null);
      },
    });

    if (this.pubgRideAttackBtnEl) {
      this.skillWheel.bindTrigger(this.pubgRideAttackBtnEl, {
        onTap: () => {
          this.callbacks.onTouchInput?.({ attackAuto: true });
        },
        canOpenWheel: () => !this.isOnFoot && !this.isWeaponWheelOpen(),
      });
    }

    if (this.pubgFootBreakBtnEl) {
      this.skillWheel.bindTrigger(this.pubgFootBreakBtnEl, {
        onTap: () => {
          this.callbacks.onBreakBlock?.();
        },
        canOpenWheel: () => this.isOnFoot && !this.isWeaponWheelOpen(),
      });
    }
  }

  // -------------------------------------------------------------------------
  // PRIVATE THROTTLED & ZERO-ALLOCATION DIRTY-CHECKED UPDATERS
  // -------------------------------------------------------------------------

  private updateKeycaps(pressed: Set<string>, speed: number, dt: number): void {
    let mask = 0;
    if (hasAnyKey(pressed, KEY_W)) mask |= 1;
    if (hasAnyKey(pressed, KEY_A)) mask |= 2;
    if (hasAnyKey(pressed, KEY_S)) mask |= 4;
    if (hasAnyKey(pressed, KEY_D)) mask |= 8;
    if (hasAnyKey(pressed, KEY_J)) mask |= 16;
    if (hasAnyKey(pressed, KEY_K)) mask |= 32;
    if (hasAnyKey(pressed, KEY_F)) mask |= 64;
    if (hasAnyKey(pressed, KEY_R)) mask |= 128;
    if (hasAnyKey(pressed, KEY_SPC)) mask |= 256;
    if (hasAnyKey(pressed, KEY_SHF)) mask |= 512;
    if (hasAnyKey(pressed, KEY_V)) mask |= 1024;

    if (mask !== this.lastKeyMask) {
      for (let i = 0; i < this.keyBindings.length; i++) {
        const binding = this.keyBindings[i];
        const wasDown = (this.lastKeyMask & binding.bit) !== 0;
        const isDown = (mask & binding.bit) !== 0;
        if (this.lastKeyMask === -1 || wasDown !== isDown) {
          binding.el.classList.toggle('is-down', isDown);
        }
      }
      this.lastKeyMask = mask;
    }

    if (!this.keycapsPinned && !this.keycapsFaded && (speed > 4 || mask !== 0)) {
      this.ridingElapsed += dt;
      if (this.ridingElapsed >= KEYCAP_FADE_SEC) {
        this.keycapsFaded = true;
        this.keycapsEl.classList.add('is-faded');
      }
    }
  }

  private updateItemTray(
    heldItems: readonly HeldItemSlot[] | undefined,
    fallbackItem: ItemType | null
  ): void {
    const count = heldItems ? Math.min(MAX_HELD_ITEMS, heldItems.length) : fallbackItem ? 1 : 0;
    if (count !== this.lastHeldItemCount) {
      this.lastHeldItemCount = count;
      const hasItems = count > 0;
      this.itemTrayEl.classList.toggle('is-empty-tray', !hasItems);
      const hasItemsAttr = hasItems ? 'true' : 'false';
      this.root.dataset.hasItems = hasItemsAttr;
      if (typeof document !== 'undefined') {
        document.documentElement.dataset.hasItems = hasItemsAttr;
      }
      this.syncBagStashBtn();
    }
    const firstItemType: ItemType | null =
      heldItems && count > 0 ? (heldItems[0]?.type ?? null) : fallbackItem;
    if (firstItemType !== this.lastFootItemType) {
      this.lastFootItemType = firstItemType;
      const hasItem = firstItemType !== null;
      this.footItemBtnEl.classList.toggle('is-hidden', !hasItem);
      this.hotbarItemBtnEl.classList.toggle('is-hidden', !hasItem);
      if (firstItemType) {
        const label = itemName(firstItemType);
        const iconHtml = getPixelIconSvg(ITEM_ICON_MAP[firstItemType], 'vm-icon-sm');
        this.footItemBtnEl.title = `${label} (R)`;
        this.footItemBtnEl.setAttribute('aria-label', label);
        this.footItemIconEl.innerHTML = iconHtml;
        this.hotbarItemBtnEl.title = `${label} (R)`;
        this.hotbarItemBtnEl.setAttribute('aria-label', label);
        this.hotbarItemIconEl.innerHTML = iconHtml;
      }
    }

    const showTtl = count >= 2;

    for (let i = 0; i < MAX_HELD_ITEMS; i++) {
      const ref = this.itemSlots[i];
      const shouldShow = i === 0 || i < count;

      if (!shouldShow) {
        if (ref.visible) {
          ref.visible = false;
          ref.btn.classList.add('is-hidden');
          ref.btn.disabled = true;
          ref.lastType = undefined;
          ref.lastShowTtl = false;
          ref.lastSec = -1;
          ref.lastUrgency = -1;
          ref.lastBarPct = -1;
        }
        continue;
      }

      if (!ref.visible) {
        ref.visible = true;
        ref.btn.classList.remove('is-hidden');
      }

      const slot = heldItems && i < count ? heldItems[i] : null;
      const itemType: ItemType | null = slot ? slot.type : i === 0 ? fallbackItem : null;

      if (itemType !== ref.lastType) {
        ref.lastType = itemType;
        if (!itemType) {
          ref.btn.disabled = true;
          ref.btn.classList.remove('is-ready');
          ref.btn.title = 'Use Item (R)';
          ref.btn.setAttribute('aria-label', 'Use Item (R)');
          ref.iconEl.innerHTML = getPixelIconSvg('ctl_item_use', 'vm-icon-sm');
        } else {
          const label = itemName(itemType);
          ref.btn.disabled = false;
          ref.btn.classList.add('is-ready');
          ref.btn.title = label;
          ref.btn.setAttribute('aria-label', label);
          ref.iconEl.innerHTML = getPixelIconSvg(ITEM_ICON_MAP[itemType], 'vm-icon-sm');
        }
      }

      const activeTtl = showTtl && itemType !== null && slot !== null;
      if (activeTtl !== ref.lastShowTtl) {
        ref.lastShowTtl = activeTtl;
        ref.ttlEl.classList.toggle('is-hidden', !activeTtl);
        ref.barEl.classList.toggle('is-hidden', !activeTtl);
      }

      if (activeTtl && slot) {
        const clampedTtl = Math.max(0, Math.min(MULTI_ITEM_TTL, slot.ttl));
        const sec = Math.max(1, Math.ceil(clampedTtl));
        if (sec !== ref.lastSec) {
          ref.lastSec = sec;
          ref.ttlEl.textContent = `${sec}s`;
        }

        const urgency = clampedTtl < 5 ? 2 : clampedTtl < 10 ? 1 : 0;
        if (urgency !== ref.lastUrgency) {
          ref.lastUrgency = urgency;
          const uStr = urgency === 2 ? 'crit' : urgency === 1 ? 'warn' : 'ok';
          ref.ttlEl.dataset.urgency = uStr;
          ref.barEl.dataset.urgency = uStr;
        }

        const pct = Math.round((clampedTtl / MULTI_ITEM_TTL) * 100);
        if (pct !== ref.lastBarPct) {
          ref.lastBarPct = pct;
          ref.barEl.style.transform = `scaleX(${(pct / 100).toFixed(2)})`;
        }
      }
    }

    // PUBG Mobile radial item button: sync slot 0 SVG & numeric x2/x3/x4 badge (zero text)
    if (this.pubgRideItemBtnEl && this.pubgRideItemIconEl && this.pubgRideItemBadgeEl) {
      const firstType: ItemType | null =
        heldItems && count > 0 ? heldItems[0].type : fallbackItem;
      if (firstType !== this.lastTouchItemType) {
        this.lastTouchItemType = firstType;
        if (!firstType) {
          this.pubgRideItemBtnEl.classList.add('is-empty');
          this.pubgRideItemBtnEl.classList.remove('is-ready');
          this.pubgRideItemBtnEl.title = 'Use Item';
          this.pubgRideItemBtnEl.setAttribute('aria-label', 'Use Item');
          this.pubgRideItemIconEl.innerHTML = getPixelIconSvg('ctl_item_use', 'vm-pubg-icon');
        } else {
          const label = itemName(firstType);
          this.pubgRideItemBtnEl.classList.remove('is-empty');
          this.pubgRideItemBtnEl.classList.add('is-ready');
          this.pubgRideItemBtnEl.title = label;
          this.pubgRideItemBtnEl.setAttribute('aria-label', label);
          this.pubgRideItemIconEl.innerHTML = getPixelIconSvg(
            ITEM_ICON_MAP[firstType],
            'vm-pubg-icon'
          );
        }
      }
      if (count !== this.lastTouchItemCount) {
        this.lastTouchItemCount = count;
        if (count > 1) {
          this.pubgRideItemBadgeEl.classList.remove('is-hidden');
          this.pubgRideItemBadgeEl.textContent = `x${count}`;
        } else {
          this.pubgRideItemBadgeEl.classList.add('is-hidden');
        }
      }
    }
  }

  private updateWheelieBar(charge: number): void {
    const c = Math.max(0, Math.min(1, charge || 0));
    const tier = c <= 0.05 ? 0 : c >= 0.8 ? 3 : c >= 0.32 ? 2 : 1;

    if (tier !== this.lastWheelieTier) {
      this.lastWheelieTier = tier;
      if (tier === 0) {
        this.wheelieWrapEl.classList.remove('is-active');
        return;
      }
      this.wheelieWrapEl.classList.add('is-active');
      if (tier === 3) {
        this.wheelieWrapEl.dataset.tier = 'danger';
        this.wheelieIconEl.innerHTML = getPixelIconSvg('warning', 'vm-icon-xs');
        this.wheelieIconEl.classList.remove('is-hidden');
        this.wheelieTextEl.textContent = t('flip');
      } else if (tier === 2) {
        this.wheelieWrapEl.dataset.tier = 'slam';
        this.wheelieIconEl.innerHTML = getPixelIconSvg('bolt', 'vm-icon-xs');
        this.wheelieIconEl.classList.remove('is-hidden');
        this.wheelieTextEl.textContent = t('slam');
      } else {
        this.wheelieWrapEl.dataset.tier = 'ok';
        this.wheelieIconEl.textContent = '';
        this.wheelieIconEl.classList.add('is-hidden');
        this.wheelieTextEl.textContent = t('wheelie');
      }
    }

    if (tier === 0) return;

    const pct = Math.round(c * 100);
    if (pct !== this.lastWheeliePct) {
      this.lastWheeliePct = pct;
      this.wheelieFillEl.style.transform = `scaleX(${(pct / 100).toFixed(2)})`;
    }
  }

  private updateIncomingLock(lockName: string | null): void {
    const next = lockName || null;
    if (next === this.lastIncomingLockName) return;
    this.lastIncomingLockName = next;

    if (!next) {
      this.dangerLockEl.classList.add('is-hidden');
      return;
    }
    this.dangerLockTextEl.textContent = t('sniperDodge', { name: next });
    this.dangerLockEl.classList.remove('is-hidden');
  }

  private updateSpeedAndBars(local: RiderRenderState): void {
    const kmh = Math.max(0, Math.round(local.speed * 3.6));
    if (kmh !== this.lastSpeedKmh) {
      this.lastSpeedKmh = kmh;
      this.speedValEl.textContent = String(kmh);
    }

    const speedTier = local.crashed
      ? 'crash'
      : local.nitroActive
        ? 'nitro'
        : kmh >= 180
          ? 'fast'
          : 'normal';
    if (speedTier !== this.lastSpeedTier) {
      this.lastSpeedTier = speedTier;
      this.speedValEl.dataset.tier = speedTier;
    }

    const nitroClamped = Math.max(0, Math.min(100, local.nitro));
    const nitroLit =
      nitroClamped <= 0 ? 0 : Math.min(BAR_SEGMENTS, Math.ceil((nitroClamped / 100) * BAR_SEGMENTS));
    if (nitroLit !== this.lastNitroLit) {
      this.lastNitroLit = nitroLit;
      for (let i = 0; i < BAR_SEGMENTS; i++) {
        this.nitroSegs[i].classList.toggle('is-lit', i < nitroLit);
      }
    }
    if (local.nitroActive !== this.lastNitroActive) {
      this.lastNitroActive = local.nitroActive;
      this.nitroTrackEl.classList.toggle('is-nitro-active', local.nitroActive);
    }

    const rawMaxHp = (local as { maxHp?: number }).maxHp;
    const maxHp = Math.max(
      1,
      typeof rawMaxHp === 'number' && Number.isFinite(rawMaxHp) && rawMaxHp > 0
        ? rawMaxHp
        : Math.max(100, local.hp)
    );
    const hpClamped = Math.max(0, Math.min(maxHp, local.hp));
    const hpRatio = hpClamped / maxHp;
    const hpLit =
      hpClamped <= 0 ? 0 : Math.min(BAR_SEGMENTS, Math.ceil(hpRatio * BAR_SEGMENTS));
    if (hpLit !== this.lastHpLit) {
      this.lastHpLit = hpLit;
      for (let i = 0; i < BAR_SEGMENTS; i++) {
        this.hpSegs[i].classList.toggle('is-lit', i < hpLit);
      }
    }
    const hpTier = hpRatio <= 0.25 ? 'low' : hpRatio <= 0.55 ? 'mid' : 'ok';
    if (hpTier !== this.lastHpTier) {
      this.lastHpTier = hpTier;
      this.hpTrackEl.dataset.tier = hpTier;
      this.hpTagEl.dataset.tier = hpTier;
    }
    const hpBoosted = maxHp > 100.5;
    if (hpBoosted !== this.lastHpBoosted) {
      this.lastHpBoosted = hpBoosted;
      this.hpRowEl.classList.toggle('has-max-hp-bonus', hpBoosted);
      this.hpTrackEl.dataset.boosted = hpBoosted ? 'true' : 'false';
      this.hpTagEl.dataset.boosted = hpBoosted ? 'true' : 'false';
      this.hpTagEl.textContent = hpBoosted ? 'HP+' : 'HP';
      this.hpValEl.classList.toggle('is-hidden', !hpBoosted);
    }
    const hpRound = Math.round(hpClamped);
    const maxHpRound = Math.round(maxHp);
    const hpText = `${hpRound}/${maxHpRound}`;
    if (hpText !== this.lastHpText) {
      this.lastHpText = hpText;
      this.hpTrackEl.setAttribute('aria-valuenow', String(hpRound));
      this.hpTrackEl.setAttribute('aria-valuemax', String(maxHpRound));
      this.hpTrackEl.title = `HP ${hpRound} / ${maxHpRound}`;
      if (hpBoosted) {
        this.hpValEl.textContent = hpText;
      }
    } else if (hpBoosted && this.hpValEl.textContent !== hpText) {
      this.hpValEl.textContent = hpText;
    }

    const swinging = local.attackSide !== 0;
    if (local.weapon !== this.lastWeapon || swinging !== this.lastSwinging) {
      this.applyWeaponHighlight(local.weapon, swinging);
    }

    const kos = Math.max(0, Math.floor(local.kos));
    if (kos !== this.lastKos) {
      const increased = this.lastKos >= 0 && kos > this.lastKos;
      this.lastKos = kos;
      if (kos > 0) {
        this.koPillEl.classList.remove('is-hidden');
        this.koValEl.textContent = `${t('koLabel')} ${kos}`;
        if (increased) {
          this.koPillEl.classList.remove('is-pop');
          window.requestAnimationFrame(() => {
            this.koPillEl.classList.add('is-pop');
          });
        }
      } else {
        this.koPillEl.classList.add('is-hidden');
      }
    }
  }

  setUnlockedWeapons(weapons: readonly WeaponType[]): void {
    const valid = weapons.filter((w) => w >= 0 && w < WEAPONS.length);
    this.unlockedWeapons = valid.length > 0 ? [...valid] : [0, 1, 2];
    this.syncVisibleWeaponChips(this.lastWeapon);
  }

  private getNextUnlockedWeapon(): WeaponType {
    const pool = this.unlockedWeapons.length > 0 ? this.unlockedWeapons : ([0, 1, 2] as WeaponType[]);
    const idx = pool.indexOf(this.lastWeapon);
    return pool[(idx + 1) % pool.length];
  }

  private syncVisibleWeaponChips(activeWeapon: WeaponType): void {
    // Keep desktop dock compact (max 3 visible chips so .vm-bottom-dock never overlaps center .vfx-skill-dock)
    const pool = this.unlockedWeapons;
    const shown = new Set<WeaponType>();
    shown.add(activeWeapon);
    // Prioritize newly unlocked custom weapons (3..6) alongside core weapons up to 3 chips max
    for (let i = pool.length - 1; i >= 0 && shown.size < 3; i--) {
      shown.add(pool[i]);
    }
    for (let i = 0; i < this.weaponChips.length; i++) {
      const id = WEAPONS[i].id;
      const isShown = pool.includes(id) && shown.has(id);
      this.weaponChips[i].classList.toggle('is-hidden', !isShown);
    }
  }

  private applyWeaponHighlight(weapon: WeaponType, swinging: boolean): void {
    const weaponChanged = weapon !== this.lastWeapon;
    this.lastWeapon = weapon;
    this.lastSwinging = swinging;
    if (weaponChanged) {
      this.syncVisibleWeaponChips(weapon);
    }
    for (let i = 0; i < this.weaponChips.length; i++) {
      const active = i === weapon;
      this.weaponChips[i].classList.toggle('is-active', active);
      this.weaponChips[i].classList.toggle('is-swinging', active && swinging);
    }
    if (weaponChanged) {
      const iconHtml = getPixelIconSvg(WEAPON_ICON_MAP[weapon], 'vm-icon-sm');
      const labelText = weaponName(weapon);
      this.weaponCycleIconEl.innerHTML = iconHtml;
      this.weaponCycleBtnEl.title = `${labelText} (TAB)`;
      this.weaponCycleBtnEl.setAttribute('aria-label', labelText);
      this.footWeaponIconEl.innerHTML = iconHtml;
      this.footWeaponBtnEl.title = `${labelText} (TAB)`;
      this.footWeaponBtnEl.setAttribute('aria-label', labelText);
      this.hotbarWeaponIconEl.innerHTML = iconHtml;
      this.hotbarWeaponBtnEl.title = `${labelText} (TAB)`;
      this.hotbarWeaponBtnEl.setAttribute('aria-label', labelText);
      if (this.pubgFootWeaponBtnEl && this.pubgFootWeaponIconEl) {
        this.pubgFootWeaponIconEl.innerHTML = getPixelIconSvg(
          WEAPON_ICON_MAP[weapon],
          'vm-pubg-icon'
        );
        this.pubgFootWeaponBtnEl.title = labelText;
        this.pubgFootWeaponBtnEl.setAttribute('aria-label', labelText);
      }
    }
    this.weaponCycleBtnEl.classList.toggle('is-swinging', swinging);
    this.footWeaponBtnEl.classList.toggle('is-swinging', swinging);
    this.hotbarWeaponBtnEl.classList.toggle('is-swinging', swinging);
    this.pubgFootWeaponBtnEl?.classList.toggle('is-swinging', swinging);
  }

  private updateStandings(local: RiderRenderState, allRiders: RiderRenderState[]): void {
    const buf = this.sortedBuf;
    buf.length = 0;
    let hasLocal = false;
    for (let i = 0; i < allRiders.length; i++) {
      const r = allRiders[i];
      buf.push(r);
      if (r.isLocal || r.id === local.id) hasLocal = true;
    }
    if (!hasLocal) buf.push(local);

    buf.sort(compareByDistanceDesc);

    const total = buf.length;
    let localRankIdx = -1;
    for (let i = 0; i < total; i++) {
      if (buf[i].isLocal || buf[i].id === local.id) {
        localRankIdx = i;
        break;
      }
    }

    const localRankNum = localRankIdx >= 0 ? localRankIdx + 1 : 1;
    const localLapNum = getLapNumber(local.s);
    const miniText = `#${localRankNum}/${total} · L${localLapNum}`;
    if (miniText !== this.lastStandingsMiniText) {
      this.lastStandingsMiniText = miniText;
      this.standingsMiniEl.textContent = miniText;
    }

    const rowCount = Math.min(STANDINGS_SLOTS, total);
    for (let slot = 0; slot < STANDINGS_SLOTS; slot++) {
      const ref = this.standingRows[slot];
      if (slot >= rowCount) {
        if (ref.visible) {
          ref.visible = false;
          ref.root.classList.add('is-hidden');
        }
        continue;
      }

      const riderIdx =
        slot === STANDINGS_SLOTS - 1 && localRankIdx >= STANDINGS_SLOTS ? localRankIdx : slot;
      const rider = buf[riderIdx];
      const rankNum = riderIdx + 1;
      const isLocal = rider.isLocal || rider.id === local.id;
      const isBot = rider.isBot && !isLocal;
      const enraged = Boolean(rider.enraged);
      const role = rider.deliveryRole;
      const displayName =
        role === 'meituan' || role === 'eleme' ? deliveryName(role) : rider.name;
      const lap = getLapNumber(rider.s);
      const distTenth = Math.round(Math.max(0, rider.s) / 100);
      const borderColor =
        role === 'meituan'
          ? '#ffc300'
          : role === 'eleme'
            ? '#0091ff'
            : isLocal
              ? '#ffbe3b'
              : getRiderColor(rider.colorIdx, rider.isBot);
      const avatarIdx = normalizeAvatarIdx(rider.avatarIdx);
      const avatarVer = getAvatarVersion(rider.id);
      const kos = Math.max(0, Math.floor(rider.kos));

      if (!ref.visible) {
        ref.visible = true;
        ref.root.classList.remove('is-hidden');
      }
      if (ref.lastIsLocal !== isLocal) {
        ref.lastIsLocal = isLocal;
        ref.root.classList.toggle('is-local', isLocal);
      }
      if (ref.lastIsBot !== isBot) {
        ref.lastIsBot = isBot;
        ref.root.classList.toggle('is-bot', isBot);
      }
      if (ref.lastEnraged !== enraged) {
        ref.lastEnraged = enraged;
        ref.root.classList.toggle('is-enraged', enraged);
        ref.fire.classList.toggle('is-hidden', !enraged);
      }
      if (ref.lastRank !== rankNum) {
        ref.lastRank = rankNum;
        ref.root.dataset.rank = String(rankNum);
        ref.rank.textContent = `#${rankNum}`;
      }
      if (
        ref.lastOwnerId !== rider.id ||
        ref.lastAvatarIdx !== avatarIdx ||
        ref.lastAvatarVer !== avatarVer
      ) {
        ref.lastOwnerId = rider.id;
        ref.lastAvatarIdx = avatarIdx;
        ref.lastAvatarVer = avatarVer;
        ref.avatar.src = getRiderAvatarDataUrl(rider.id, avatarIdx, 1);
      }
      if (ref.lastBorderColor !== borderColor) {
        ref.lastBorderColor = borderColor;
        ref.avatar.style.borderColor = borderColor;
      }
      if (ref.lastName !== displayName) {
        ref.lastName = displayName;
        ref.name.textContent = displayName;
      }
      if (ref.lastLap !== lap || ref.lastDistTenth !== distTenth) {
        ref.lastLap = lap;
        ref.lastDistTenth = distTenth;
        ref.dist.textContent = `L${lap} ${(distTenth / 10).toFixed(1)}km`;
      }
      if (ref.lastKos !== kos) {
        const wasZero = ref.lastKos <= 0;
        ref.lastKos = kos;
        if (kos > 0) {
          if (wasZero) ref.ko.classList.remove('is-hidden');
          ref.koVal.textContent = String(kos);
        } else if (!wasZero) {
          ref.ko.classList.add('is-hidden');
        }
      }
    }
  }

  private updateRadar(local: RiderRenderState, allRiders: RiderRenderState[]): void {
    if (this.radarDimsDirty) {
      this.radarDimsDirty = false;
      const cw = this.radarTrackEl.clientWidth;
      const ch = this.radarTrackEl.clientHeight;
      if (cw > 0 && ch > 0) {
        this.radarInnerW = cw;
        this.radarInnerH = ch;
        this.radarOuterH = ch + 4;
      }
    }

    const w = this.radarInnerW;
    const h = this.radarInnerH;

    const localNormX = Math.max(-1, Math.min(1, local.x / 9));
    const localX = Math.round((0.5 + localNormX * 0.28) * w - 5);
    const localY = Math.round(h * 0.5 - 5);
    if (localX !== this.lastLocalRadarX || localY !== this.lastLocalRadarY) {
      this.lastLocalRadarX = localX;
      this.lastLocalRadarY = localY;
      this.radarLocalEl.style.transform = `translate3d(${localX}px, ${localY}px, 0)`;
    }

    let dotIdx = 0;
    let closestRival: RiderRenderState | null = null;
    let closestAbsDs = Infinity;
    let closestDs = 0;

    for (let i = 0; i < allRiders.length; i++) {
      const r = allRiders[i];
      if (r.isLocal || r.id === local.id) continue;

      const ds = signedTrackDelta(r.s, local.s);
      const absDs = Math.abs(ds);

      if (absDs < closestAbsDs) {
        closestAbsDs = absDs;
        closestRival = r;
        closestDs = ds;
      }

      if (dotIdx >= RADAR_POOL || absDs > 140) continue;

      const clamped = absDs > RADAR_RANGE_M;
      const dsClamped = Math.max(-RADAR_RANGE_M, Math.min(RADAR_RANGE_M, ds));
      const normY = 0.5 - (dsClamped / RADAR_RANGE_M) * 0.44;
      const normX = Math.max(-1, Math.min(1, r.x / 9));
      const halfW = clamped ? 3 : 4;
      const halfH = clamped ? 2 : 4;
      const xPx = Math.round((0.5 + normX * 0.28) * w - halfW);
      const yPx = Math.round(normY * h - halfH);
      const color = r.enraged
        ? '#ff3b1f'
        : r.deliveryRole === 'meituan'
          ? '#ffc300'
          : r.deliveryRole === 'eleme'
            ? '#0091ff'
            : getRiderColor(r.colorIdx, r.isBot);

      const d = this.radarDots[dotIdx++];
      if (!d.visible) {
        d.visible = true;
        d.el.classList.remove('is-hidden');
      }
      if (d.clamped !== clamped) {
        d.clamped = clamped;
        d.el.classList.toggle('is-clamped', clamped);
      }
      if (d.xPx !== xPx || d.yPx !== yPx) {
        d.xPx = xPx;
        d.yPx = yPx;
        d.el.style.transform = `translate3d(${xPx}px, ${yPx}px, 0)`;
      }
      if (d.color !== color) {
        d.color = color;
        d.el.style.backgroundColor = color;
      }
    }

    for (let i = dotIdx; i < RADAR_POOL; i++) {
      const d = this.radarDots[i];
      if (d.visible) {
        d.visible = false;
        d.el.classList.add('is-hidden');
      }
    }

    if (!closestRival) {
      if (this.lastDeltaState !== 0) {
        this.lastDeltaState = 0;
        this.radarDeltaEl.classList.add('is-hidden');
      }
      return;
    }

    const rounded = Math.round(closestDs);
    const deltaState = rounded === 0 ? 2 : rounded < 0 ? 3 : 1;
    if (this.lastDeltaState !== deltaState) {
      this.lastDeltaState = deltaState;
      this.radarDeltaEl.className =
        deltaState === 2
          ? 'vm-radar-delta is-even'
          : deltaState === 3
            ? 'vm-radar-delta is-behind'
            : 'vm-radar-delta';
    }
    if (this.lastDeltaMeters !== rounded) {
      this.lastDeltaMeters = rounded;
      this.radarDeltaEl.textContent = formatDeltaMeters(rounded);
    }

    const dsClamped = Math.max(-RADAR_RANGE_M, Math.min(RADAR_RANGE_M, closestDs));
    const deltaY = Math.round((0.5 - (dsClamped / RADAR_RANGE_M) * 0.42) * this.radarOuterH - 9);
    if (this.lastDeltaY !== deltaY) {
      this.lastDeltaY = deltaY;
      this.radarDeltaEl.style.transform = `translate3d(0, ${deltaY}px, 0)`;
    }
  }
}
