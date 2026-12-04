import { getAvatarVersion, getRiderAvatarDataUrl } from '../game/PixelAvatars';
import { getLapNumber, signedTrackDelta } from '../game/RoadMath';
import type { BlockType } from '../game/VoxelWorld';
import {
  ITEM_BY_ID,
  type HeldItemSlot,
  type ItemType,
  MAX_HELD_ITEMS,
  MULTI_ITEM_TTL,
  type RiderRenderState,
  type SniperHudState,
  WEAPONS,
  type WeaponType,
} from '../game/types';
import type { WeatherId } from '../game/WeatherSystem';
import { deliveryName, getLang, itemName, onLangChange, t, weaponName } from '../i18n';
import type { LobbyRoomSummary } from '../net/MqttSync';
import type { GameAccount, GuestMigrationPreview, ServerConnStatus } from '../net/ServerClient';
import { getPixelIconSvg, ITEM_ICON_MAP, type PixelIconId, WEAPON_ICON_MAP } from './PixelIcons';
import { AvatarPopover } from './hud/AvatarPopover';
import { BuildDock } from './hud/BuildDock';
import type { RoomLobbyModal } from './hud/RoomLobbyModal';
import type { ServerAccountModal } from './hud/ServerAccountModal';
import { ToastBroadcast } from './hud/ToastBroadcast';
import { TouchControls } from './hud/TouchControls';
import { UtilityDrawer } from './hud/UtilityDrawer';
import {
  formatDeltaMeters,
  formatShieldClock,
  getRiderColor,
  normalizeAvatarIdx,
  type BroadcastAccent,
  type ConnectionStatus,
  type HudCallbacks,
  type NavHudTarget,
  type SniperCandidate,
  type ToastAccent,
  type TouchInputPatch,
} from './hud/types';

export type {
  BroadcastAccent,
  ConnectionStatus,
  HudCallbacks,
  NavHudTarget,
  SniperCandidate,
  ToastAccent,
  TouchInputPatch,
};

const STANDINGS_SLOTS = 5;
const BAR_SEGMENTS = 12;
const RADAR_POOL = 16;
const RADAR_RANGE_M = 40;
const FAST_UPDATE_INTERVAL = 1 / 15; // ~15Hz for speed/nitro/HP/weapons/item/wheelie/KO
const SLOW_UPDATE_INTERVAL = 0.11; // ~9Hz for standings & radar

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

function compareByDistanceDesc(a: RiderRenderState, b: RiderRenderState): number {
  return b.s - a.s;
}

export class Hud {
  private readonly callbacks: HudCallbacks;
  private readonly root: HTMLDivElement;

  // Modular sub-controllers
  private readonly avatarPopover: AvatarPopover;
  private readonly utilityDrawer: UtilityDrawer;
  private readonly toastBroadcast: ToastBroadcast;
  private readonly buildDock: BuildDock;
  private readonly touchControls: TouchControls;
  private roomModal: RoomLobbyModal | null = null;
  private roomModalLoading: Promise<RoomLobbyModal | null> | null = null;
  private pendingRoomInfo: { room: string; locked: boolean; title?: string; isHost?: boolean } | null = null;
  private pendingLobbyRooms: LobbyRoomSummary[] | null = null;
  private pendingRoomError: string | null = null;
  private pendingRoomBusy: boolean | null = null;

  private serverModal: ServerAccountModal | null = null;
  private serverModalLoading: Promise<ServerAccountModal | null> | null = null;
  private pendingServerState: { status: ServerConnStatus; url: string } | null = null;
  private pendingAccountState: { set: boolean; account: GameAccount | null } = { set: false, account: null };
  private pendingFingerprintState: { fp: string; preview: GuestMigrationPreview | null } | null = null;

  // Top-left core bar elements
  private readonly netBadgeEl: HTMLButtonElement;
  private readonly netLabelEl: HTMLSpanElement;
  private readonly netCountEl: HTMLSpanElement;
  private readonly coinPillEl: HTMLButtonElement;
  private readonly coinValEl: HTMLSpanElement;
  private readonly shieldPillEl: HTMLButtonElement;
  private readonly shieldValEl: HTMLSpanElement;
  private readonly dismountBtnEl: HTMLButtonElement;
  private readonly dismountIconEl: HTMLSpanElement;
  private readonly returnTrackBtnEl: HTMLButtonElement;
  private readonly pxBtnEl: HTMLButtonElement;
  private readonly camBtnEl: HTMLButtonElement;
  private readonly camPips: HTMLSpanElement[] = [];
  private readonly weatherFxEl: HTMLDivElement;

  // Top-right standings & vertical highway radar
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
  private readonly bagStashBtnEl: HTMLButtonElement;
  private readonly quickBagWrapEl: HTMLDivElement;
  private readonly quickBagToggleEl: HTMLButtonElement;
  private readonly quickBagCountEl: HTMLSpanElement;
  private readonly quickBagTrayEl: HTMLDivElement;
  private readonly quickBagHintEl: HTMLSpanElement;
  private readonly quickBagGridEl: HTMLDivElement;
  private readonly weaponTabBtnEl: HTMLButtonElement;
  private readonly weaponChips: HTMLButtonElement[] = [];
  private readonly weaponCycleBtnEl: HTMLButtonElement;
  private readonly weaponCycleIconEl: HTMLSpanElement;

  // Internal state & dirty-check caches
  private unlockedWeapons: WeaponType[] = [0, 1, 2];
  private pixelScale = 1;
  private cameraMode = 0;
  private onFootCamMode: 0 | 1 | 2 = 1;
  private currentWeather: WeatherId = 'clear';
  private lastWeatherFlash = false;
  private connStatus: ConnectionStatus = 'connecting';
  private onlineCount = 1;
  private isOnFoot = false;
  private isFreeRoam = false;
  private trackInfoHidden = false;
  private lastBikeFar = false;

  private lastCoins = -1;
  private lastShieldSec = -1;
  private bagCapacity = 0;
  private savedItemCount = 0;
  private savedItems: ItemType[] = [];
  private lastSavedItemsKey = '';
  private quickBagOpen = false;
  private lastHeldItemCount = 0;
  private lastStashBtnVisible = false;

  private fastAccum = FAST_UPDATE_INTERVAL;
  private slowAccum = SLOW_UPDATE_INTERVAL;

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
  private lastWheeliePct = -1;
  private lastWheelieTier = 0; // 0 hidden, 1 normal, 2 slam, 3 danger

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
    if (this.avatarPopover.isOpen() && !this.avatarPopover.containsNode(target)) {
      this.avatarPopover.setOpen(false);
    }
    if (this.utilityDrawer.isOpen() && !this.utilityDrawer.containsNode(target)) {
      this.utilityDrawer.setOpen(false);
    }
  };

  private readonly onDocKeyDown = (e: KeyboardEvent): void => {
    if (this.serverModal?.isOpen() && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.closeServerModal();
      return;
    }
    if (this.roomModal?.isOpen() && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.closeHomeModal();
      return;
    }
    if (this.utilityDrawer.isOpen() && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.setDrawerOpen(false);
      return;
    }
    if (!this.avatarPopover.isOpen()) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.avatarPopover.setOpen(false);
    }
  };

  private readonly onWindowResize = (): void => {
    this.radarDimsDirty = true;
    this.syncPixelScaleButton();
  };

  private readonly onOrientationChange = (): void => {
    this.radarDimsDirty = true;
    this.touchControls.onOrientationChange();
  };

  constructor(
    container: HTMLElement,
    initialName: string,
    colorIdx: number,
    initialAvatar: number,
    callbacks: HudCallbacks
  ) {
    this.callbacks = callbacks;

    this.root = document.createElement('div');
    this.root.className = 'vm-hud-root';
    this.root.dataset.drawer = 'closed';
    this.root.dataset.hasItems = 'false';
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.hasItems = 'false';
    }

    // -----------------------------------------------------------------------
    // 1. MODULAR SUB-CONTROLLERS
    // -----------------------------------------------------------------------
    this.toastBroadcast = new ToastBroadcast(callbacks);

    this.avatarPopover = new AvatarPopover(initialName, colorIdx, initialAvatar, callbacks, {
      onBeforeOpen: () => {
        this.resetVirtualJoystick();
        if (this.utilityDrawer.isOpen()) {
          this.utilityDrawer.setOpen(false);
        }
      },
      onOpenChanged: () => this.syncDocListeners(),
    });

    this.buildDock = new BuildDock(callbacks, {
      showToast: (text, accent, icon) => this.showToast(text, accent, icon),
    });

    this.utilityDrawer = new UtilityDrawer(this.root, callbacks, {
      onBeforeToggleClick: () => {
        this.avatarPopover.finishEditingName(true);
        if (this.avatarPopover.isOpen()) this.avatarPopover.setOpen(false);
      },
      onOpenChanged: (open) => {
        if (open) this.resetVirtualJoystick();
        this.syncDocListeners();
      },
      onHomeClick: () => {
        if (this.roomModal?.isOpen()) this.closeHomeModal();
        else this.openHomeModal();
      },
      onServerClick: () => this.openServerModal(),
      onToggleGyro: () => this.touchControls.toggleGyro(),
      onToggleKeycaps: () => this.toastBroadcast.toggleKeycapsVisibility(),
      onCrosshairChanged: (enabled) => {
        this.buildDock.syncCrosshairVisibility(this.isOnFoot, enabled);
      },
      onApplyPixelScale: (scale) => this.applyPixelScale(scale),
      onCycleCameraFromDrawer: () => this.handleCycleCamera(),
      showToast: (text, accent, icon) => this.showToast(text, accent, icon),
    });

    this.buildDock.syncCrosshairVisibility(this.isOnFoot, this.utilityDrawer.isCrosshairEnabled());

    // -----------------------------------------------------------------------
    // 2. TOP-LEFT SINGLE-ROW CORE BAR + UTILITY DRAWER + FEED
    // -----------------------------------------------------------------------
    const topLeftCol = document.createElement('div');
    topLeftCol.className = 'vm-top-left-col';

    const topLeft = document.createElement('div');
    topLeft.className = 'vm-top-left';
    topLeft.dataset.hudPanel = 'top-bar';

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
      this.avatarPopover.finishEditingName(true);
      if (this.avatarPopover.isOpen()) this.avatarPopover.setOpen(false);
      this.setDrawerOpen(false);
      this.callbacks.onOpenPlayers?.();
      this.netBadgeEl.blur();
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

    this.pxBtnEl = document.createElement('button');
    this.pxBtnEl.type = 'button';
    this.pxBtnEl.className = 'vm-btn vm-btn-px';
    this.pxBtnEl.dataset.hudAction = 'toggle-pixel';
    this.pxBtnEl.addEventListener('click', () => {
      const nextScale = this.callbacks.onTogglePixelScale();
      this.applyPixelScale(nextScale);
      this.pxBtnEl.blur();
    });
    this.syncPixelScaleButton();

    const quickPair = document.createElement('div');
    quickPair.className = 'vm-quick-pair';
    quickPair.append(this.pxBtnEl);

    const actions = document.createElement('div');
    actions.className = 'vm-actions';
    actions.append(
      this.dismountBtnEl,
      this.returnTrackBtnEl,
      quickPair,
      this.utilityDrawer.toggleBtnEl
    );

    const statusGroup = document.createElement('div');
    statusGroup.className = 'vm-status-group';
    statusGroup.append(this.netBadgeEl, this.coinPillEl, this.shieldPillEl);

    topLeft.append(this.avatarPopover.riderPillEl, statusGroup, actions);
    topLeftCol.append(topLeft, this.utilityDrawer.drawerEl, this.toastBroadcast.feedEl);

    // -----------------------------------------------------------------------
    // 3. TOP-RIGHT PACK STANDINGS + VERTICAL HIGHWAY RADAR + CAMERA BUTTON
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
    this.camBtnEl.addEventListener('pointerdown', (e: PointerEvent) => e.stopPropagation());
    this.camBtnEl.addEventListener('click', (e: MouseEvent) => {
      e.stopPropagation();
      this.handleCycleCamera();
      this.camBtnEl.blur();
    });

    topRight.append(standingsEl, radarWrap, this.camBtnEl);

    // -----------------------------------------------------------------------
    // 4. BOTTOM-RIGHT WHEELIE CHARGE, SPEED, BARS, ITEM TRAY & WEAPONS
    // -----------------------------------------------------------------------
    const bottomRight = document.createElement('div');
    bottomRight.className = 'vm-bottom-right';

    const telemetryCluster = document.createElement('div');
    telemetryCluster.className = 'vm-telemetry-cluster';
    telemetryCluster.dataset.hudPanel = 'telemetry';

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

    this.itemTrayEl = document.createElement('div');
    this.itemTrayEl.className = 'vm-item-tray is-empty-tray';
    this.itemTrayEl.dataset.hudPanel = 'item-tray';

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
      this.itemTrayEl.appendChild(btn);
    }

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
    this.bagStashBtnEl.addEventListener('pointerdown', (e: PointerEvent) => e.stopPropagation());
    this.bagStashBtnEl.addEventListener('click', (e: MouseEvent) => {
      e.stopPropagation();
      this.callbacks.onStashItem?.();
      this.bagStashBtnEl.blur();
    });
    this.itemTrayEl.appendChild(this.bagStashBtnEl);

    const weaponsEl = document.createElement('div');
    weaponsEl.className = 'vm-weapons';
    weaponsEl.dataset.hudPanel = 'weapons';

    this.weaponTabBtnEl = document.createElement('button');
    this.weaponTabBtnEl.type = 'button';
    this.weaponTabBtnEl.className = 'vm-weapons-tab-btn';
    this.weaponTabBtnEl.title = '按 Tab 循环切换近战武器';
    this.weaponTabBtnEl.setAttribute('aria-label', 'Switch melee weapon (Tab)');
    const weaponTabIcon = document.createElement('span');
    weaponTabIcon.className = 'vm-btn-icon';
    weaponTabIcon.innerHTML = getPixelIconSvg('ctl_weapon_swap', 'vm-icon-sm');
    const tabKey = document.createElement('kbd');
    tabKey.className = 'vm-weapons-tab-key';
    tabKey.textContent = 'TAB';
    this.weaponTabBtnEl.append(weaponTabIcon, tabKey);
    weaponsEl.appendChild(this.weaponTabBtnEl);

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
    bottomDock.append(this.itemTrayEl, weaponsEl);
    bottomRight.append(telemetryCluster, bottomDock);

    // -----------------------------------------------------------------------
    // 5. TOUCH CONTROLS, RADIAL WHEELS & WEATHER OVERLAY
    // -----------------------------------------------------------------------
    this.touchControls = new TouchControls(this.root, callbacks, {
      isOnFoot: () => this.isOnFoot,
      canUseRideItem: () => !this.itemSlots[0].btn.disabled,
      getUnlockedWeapons: () => this.unlockedWeapons,
      getNextUnlockedWeapon: () => this.getNextUnlockedWeapon(),
      getSelectedBlock: () => this.buildDock.getSelectedBlock(),
      getInventoryState: () => this.buildDock.getInventoryState(),
      onSelectWeaponFromWheel: (weapon) => {
        this.callbacks.onSelectWeapon(weapon);
        this.applyWeaponHighlight(weapon, false);
      },
      onSelectBlockFromWheel: (blockId) => {
        this.applySelectedBlockUi(blockId);
        this.callbacks.onSelectBlock?.(blockId);
      },
      onGyroActiveChanged: (active) => this.utilityDrawer.setGyroActive(active),
      showToast: (text, accent, icon) => this.showToast(text, accent, icon),
    });

    this.weatherFxEl = document.createElement('div');
    this.weatherFxEl.className = 'vm-weather-fx';
    this.weatherFxEl.dataset.weather = this.currentWeather;

    // -----------------------------------------------------------------------
    // 5b. UNOBSTRUCTED LIVE HUD QUICK-BAG BAR (fire/equip while watching 3D view)
    // -----------------------------------------------------------------------
    this.quickBagWrapEl = document.createElement('div');
    this.quickBagWrapEl.className = 'vm-quick-bag-wrap is-hidden';
    this.quickBagWrapEl.dataset.hudPanel = 'quick-bag';

    this.quickBagTrayEl = document.createElement('div');
    this.quickBagTrayEl.className = 'vm-quick-bag-tray is-hidden';

    const quickBagHead = document.createElement('div');
    quickBagHead.className = 'vm-quick-bag-head';
    this.quickBagHintEl = document.createElement('span');
    this.quickBagHintEl.className = 'vm-quick-bag-hint';
    const quickBagClose = document.createElement('button');
    quickBagClose.type = 'button';
    quickBagClose.className = 'vm-quick-bag-close';
    quickBagClose.setAttribute('aria-label', 'Close quick bag');
    quickBagClose.innerHTML = getPixelIconSvg('close', 'vm-icon-xs');
    quickBagClose.addEventListener('click', (e: MouseEvent) => {
      e.stopPropagation();
      this.closeQuickBag();
    });
    quickBagHead.append(this.quickBagHintEl, quickBagClose);

    this.quickBagGridEl = document.createElement('div');
    this.quickBagGridEl.className = 'vm-quick-bag-grid';
    this.quickBagTrayEl.append(quickBagHead, this.quickBagGridEl);

    this.quickBagToggleEl = document.createElement('button');
    this.quickBagToggleEl.type = 'button';
    this.quickBagToggleEl.className = 'vm-quick-bag-toggle';
    this.quickBagToggleEl.dataset.hudAction = 'toggle-quick-bag';
    this.quickBagToggleEl.title = t('bagQuickBtnTitle');
    this.quickBagToggleEl.setAttribute('aria-label', 'Toggle live HUD item bag (I)');
    const qbIcon = document.createElement('span');
    qbIcon.className = 'vm-btn-icon';
    qbIcon.innerHTML = getPixelIconSvg('bag', 'vm-icon-sm');
    this.quickBagCountEl = document.createElement('span');
    this.quickBagCountEl.className = 'vm-quick-bag-count';
    this.quickBagCountEl.textContent = '0';
    const qbKey = document.createElement('span');
    qbKey.className = 'vm-btn-key-tag';
    qbKey.textContent = 'I';
    this.quickBagToggleEl.append(qbIcon, this.quickBagCountEl, qbKey);
    this.quickBagToggleEl.addEventListener('pointerdown', (e: PointerEvent) => e.stopPropagation());
    this.quickBagToggleEl.addEventListener('click', (e: MouseEvent) => {
      e.stopPropagation();
      this.toggleQuickBag();
      this.quickBagToggleEl.blur();
    });
    this.quickBagTrayEl.addEventListener('pointerdown', (e: PointerEvent) => e.stopPropagation());
    this.quickBagWrapEl.append(this.quickBagTrayEl, this.quickBagToggleEl);

    document.addEventListener('pointerdown', (e: PointerEvent) => {
      if (!this.quickBagOpen) return;
      const target = e.target as Node | null;
      if (target && !this.quickBagWrapEl.contains(target)) {
        this.closeQuickBag();
      }
    });

    this.root.append(
      this.weatherFxEl,
      this.touchControls.tapFlashLeftEl,
      this.touchControls.tapFlashRightEl,
      topLeftCol,
      this.toastBroadcast.topCenterStackEl,
      this.toastBroadcast.scopeLayerEl,
      topRight,
      bottomRight,
      this.quickBagWrapEl,
      this.toastBroadcast.keycapsEl,
      this.touchControls.layerEl,
      this.buildDock.crosshairEl,
      this.buildDock.interactPillEl,
      this.buildDock.buildDockEl
    );

    container.textContent = '';
    container.appendChild(this.root);

    this.touchControls.initRadialWheels([
      this.weaponTabBtnEl,
      this.weaponCycleBtnEl,
      ...this.buildDock.getWeaponTriggerButtons(),
    ]);

    // Restore persisted material preview swatch immediately on startup
    const savedBlock = this.touchControls.getSavedMaterialBlock();
    this.applySelectedBlockUi(savedBlock ?? this.buildDock.getSelectedBlock());

    window.addEventListener('resize', this.onWindowResize, { passive: true });
    window.addEventListener('orientationchange', this.onOrientationChange, { passive: true });
    onLangChange(() => this.applyLocale());
  }

  // -------------------------------------------------------------------------
  // PUBLIC API (100% backwards-compatible facade)
  // -------------------------------------------------------------------------

  getRootEl(): HTMLDivElement {
    return this.root;
  }

  isDrawerOpen(): boolean {
    return this.utilityDrawer.isOpen();
  }

  closeDrawer(): void {
    this.setDrawerOpen(false);
  }

  setDrawerOpen(open: boolean): void {
    this.utilityDrawer.setOpen(open);
  }

  setPerfToggleActive(active: boolean): void {
    this.utilityDrawer.setPerfToggleActive(active);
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
      this.utilityDrawer.setConnectionCount(safeCount);
    }
    this.utilityDrawer.setRegroupEnabled(status === 'online' && safeCount > 1);
  }

  refreshLocalAvatar(): void {
    this.avatarPopover.refreshLocalAvatar();
  }

  pushBroadcast(text: string, accent: BroadcastAccent = 'gold', icon?: PixelIconId): void {
    this.toastBroadcast.pushBroadcast(text, accent, icon);
  }

  setSniperState(
    state: SniperHudState | null,
    candidates: Array<SniperCandidate>
  ): void {
    this.toastBroadcast.setSniperState(state, candidates);
  }

  update(
    local: RiderRenderState,
    allRiders: RiderRenderState[],
    pressedKeys: Set<string>,
    dt: number
  ): void {
    // 1. Keycaps: zero-allocation bitmask check (0 DOM ops when steady)
    this.toastBroadcast.updateKeycaps(pressedKeys, local.speed, dt);

    // 2. Fast cadence (~15Hz): speed, nitro, HP, weapons, item, wheelie, incoming lock, avatar sync
    this.fastAccum += dt;
    if (this.fastAccum >= FAST_UPDATE_INTERVAL) {
      this.fastAccum = 0;

      this.avatarPopover.syncFromLocalState(local);
      this.updateSpeedAndBars(local);
      this.updateItemTray(local.heldItems, local.heldItem);
      this.updateWheelieBar(local.wheelieCharge);
      this.toastBroadcast.updateIncomingLock(local.incomingLockName);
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
      this.utilityDrawer.setRegroupEnabled(hasRemotePeer);

      this.updateStandings(local, allRiders);
      this.updateRadar(local, allRiders);
    }
  }

  showToast(text: string, accent: ToastAccent = 'gold', icon?: PixelIconId): void {
    this.toastBroadcast.showToast(text, accent, icon);
  }

  setMuted(muted: boolean): void {
    this.utilityDrawer.setMuted(muted);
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
      this.utilityDrawer.setWeather(weather);
      this.weatherFxEl.dataset.weather = weather;
    }
    const flashing = lightningFlash > 0.16;
    if (flashing !== this.lastWeatherFlash) {
      this.lastWeatherFlash = flashing;
      this.weatherFxEl.classList.toggle('is-flash', flashing);
    }
  }

  isEditingName(): boolean {
    return this.avatarPopover.isEditingName();
  }

  private ensureRoomModalLoaded(): Promise<RoomLobbyModal | null> {
    if (this.roomModal) return Promise.resolve(this.roomModal);
    if (!this.roomModalLoading) {
      this.roomModalLoading = import('./hud/RoomLobbyModal')
        .then(({ RoomLobbyModal: Ctor }) => {
          const modal = new Ctor(this.callbacks, {
            onBeforeOpen: () => {
              this.resetVirtualJoystick();
              if (this.utilityDrawer.isOpen()) this.utilityDrawer.setOpen(false);
              this.avatarPopover.finishEditingName(true);
              if (this.avatarPopover.isOpen()) this.avatarPopover.setOpen(false);
            },
            onOpenChanged: (open) => {
              this.utilityDrawer.setHomeActive(open);
              this.syncDocListeners();
            },
          });
          this.root.appendChild(modal.overlayEl);
          this.roomModal = modal;
          if (this.pendingRoomInfo) {
            modal.setRoomInfo(
              this.pendingRoomInfo.room,
              this.pendingRoomInfo.locked,
              this.pendingRoomInfo.title,
              this.pendingRoomInfo.isHost
            );
          }
          if (this.pendingLobbyRooms) modal.setLobbyRooms(this.pendingLobbyRooms);
          if (this.pendingRoomError !== null) modal.setError(this.pendingRoomError);
          if (this.pendingRoomBusy !== null) modal.setBusy(this.pendingRoomBusy);
          return modal;
        })
        .catch(() => {
          this.roomModalLoading = null;
          return null;
        });
    }
    return this.roomModalLoading;
  }

  private ensureServerModalLoaded(): Promise<ServerAccountModal | null> {
    if (this.serverModal) return Promise.resolve(this.serverModal);
    if (!this.serverModalLoading) {
      this.serverModalLoading = import('./hud/ServerAccountModal')
        .then(({ ServerAccountModal: Ctor }) => {
          const modal = new Ctor(this.callbacks, {
            onBeforeOpen: () => {
              this.resetVirtualJoystick();
              if (this.utilityDrawer.isOpen()) this.utilityDrawer.setOpen(false);
              if (this.avatarPopover.isOpen()) this.avatarPopover.setOpen(false);
              if (this.roomModal?.isOpen()) this.roomModal.close();
            },
            onOpenChanged: () => this.syncDocListeners(),
            onServerStatusChanged: (status) => this.utilityDrawer.setServerStatus(status),
            onAccountLabelChanged: (label) => this.utilityDrawer.setAccountLabel(label),
          });
          this.root.appendChild(modal.overlayEl);
          this.serverModal = modal;
          if (this.pendingServerState) {
            modal.setServerState(this.pendingServerState.status, this.pendingServerState.url);
          }
          if (this.pendingAccountState.set) {
            modal.setAccountState(this.pendingAccountState.account);
          }
          if (this.pendingFingerprintState) {
            modal.setFingerprintState(
              this.pendingFingerprintState.fp,
              this.pendingFingerprintState.preview
            );
          }
          return modal;
        })
        .catch(() => {
          this.serverModalLoading = null;
          return null;
        });
    }
    return this.serverModalLoading;
  }

  openHomeModal(prefillRoom?: string, errorMsg?: string, requireAuth = false): void {
    if (this.roomModal) {
      this.roomModal.open(prefillRoom, errorMsg, requireAuth);
    } else {
      void this.ensureRoomModalLoaded().then((m) => m?.open(prefillRoom, errorMsg, requireAuth));
    }
  }

  closeHomeModal(force = false): void {
    this.roomModal?.close(force);
  }

  isHomeModalOpen(): boolean {
    return this.roomModal?.isOpen() ?? false;
  }

  isHomeAuthLocked(): boolean {
    return this.roomModal?.isAuthLocked() ?? false;
  }

  setRoomInfo(room: string, locked: boolean, title?: string, isHost?: boolean): void {
    this.pendingRoomInfo = { room, locked, title, isHost };
    this.roomModal?.setRoomInfo(room, locked, title, isHost);
  }

  setLobbyRooms(rooms: LobbyRoomSummary[]): void {
    this.pendingLobbyRooms = rooms;
    this.roomModal?.setLobbyRooms(rooms);
  }

  setHomeError(msg: string | null): void {
    this.pendingRoomError = msg;
    this.roomModal?.setError(msg);
  }

  setHomeBusy(busy: boolean): void {
    this.pendingRoomBusy = busy;
    this.roomModal?.setBusy(busy);
  }

  setEnragedWarning(hunterName: string | null): void {
    this.toastBroadcast.setEnragedWarning(hunterName);
  }

  setStreetPursuit(
    stars: number,
    counterHint: 0 | 1 | 2 | 'foot',
    nearestM: number | null,
    escapeProgress: number,
    catchProgress: number
  ): void {
    this.toastBroadcast.setStreetPursuit(stars, counterHint, nearestM, escapeProgress, catchProgress);
  }

  flashTapAttack(side: 'left' | 'right'): void {
    this.touchControls.flashTapAttack(side);
  }

  setBuildHotbarSkillFocus(skillFocus: boolean): void {
    this.buildDock.setSkillFocus(skillFocus);
    if (this.isOnFoot) {
      this.touchControls.syncFootSkillMode(skillFocus);
    }
  }

  getFootJumpButton(): HTMLButtonElement | null {
    return this.touchControls.getFootJumpButton();
  }

  markFootJumpWheelBound(bound = true): void {
    this.touchControls.markFootJumpWheelBound(bound);
  }

  resetVirtualJoystick(): void {
    this.touchControls.resetVirtualJoystick();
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
      this.buildDock.setOnFootVisible(onFoot, this.utilityDrawer.isCrosshairEnabled());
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
      this.touchControls.syncMode(onFoot, dismountText);
      this.syncCameraIndicator();
    }

    if (freeRoam !== this.isFreeRoam) {
      this.isFreeRoam = freeRoam;
      this.returnTrackBtnEl.classList.toggle('is-hidden', !freeRoam);
    }

    if (selectedBlock !== this.buildDock.getSelectedBlock()) {
      this.applySelectedBlockUi(selectedBlock);
    }

    this.buildDock.setHasAimTarget(hasAimTarget);
  }

  getSavedMaterialBlock(): BlockType | null {
    return this.touchControls.getSavedMaterialBlock();
  }

  hasStoredMaterialWheelSelection(): boolean {
    return this.touchControls.hasStoredMaterialWheelSelection();
  }

  cancelRadialWheels(): void {
    this.touchControls.cancelRadialWheels();
  }

  isWeaponWheelOpen(): boolean {
    return this.touchControls.isWeaponWheelOpen();
  }

  isRadialWheelOpen(): boolean {
    return this.touchControls.isRadialWheelOpen();
  }

  isRadialWheelPointer(pointerId: number): boolean {
    return this.touchControls.isRadialWheelPointer(pointerId);
  }

  setEconomyHud(
    coins: number,
    shieldRemainingSec: number,
    bagCapacity: number,
    savedItemCount: number,
    savedItems?: readonly ItemType[]
  ): void {
    const safeCoins = Math.max(0, Math.floor(Number.isFinite(coins) ? coins : 0));
    if (safeCoins !== this.lastCoins) {
      this.lastCoins = safeCoins;
      this.coinValEl.textContent = String(safeCoins);
    }

    const safeShield = Math.max(
      0,
      Math.ceil(Number.isFinite(shieldRemainingSec) ? shieldRemainingSec : 0)
    );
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
      this.utilityDrawer.setBagBadge(safeSaved, safeCap);
      this.syncBagStashBtn();
    }

    if (savedItems !== undefined) {
      const key = `${getLang()}:${savedItems.join(',')}`;
      if (key !== this.lastSavedItemsKey) {
        this.lastSavedItemsKey = key;
        this.savedItems = [...savedItems];
        this.renderQuickBag();
      }
    }
  }

  isQuickBagOpen(): boolean {
    return this.quickBagOpen;
  }

  closeQuickBag(): void {
    if (!this.quickBagOpen) return;
    this.quickBagOpen = false;
    this.quickBagTrayEl.classList.add('is-hidden');
    this.quickBagToggleEl.classList.remove('is-open');
  }

  toggleQuickBag(): boolean {
    if (this.savedItems.length === 0) {
      this.closeQuickBag();
      return false;
    }
    this.quickBagOpen = !this.quickBagOpen;
    this.quickBagTrayEl.classList.toggle('is-hidden', !this.quickBagOpen);
    this.quickBagToggleEl.classList.toggle('is-open', this.quickBagOpen);
    if (this.quickBagOpen) {
      this.renderQuickBag();
    }
    return this.quickBagOpen;
  }

  private renderQuickBag(): void {
    const count = this.savedItems.length;
    this.quickBagCountEl.textContent = String(count);
    this.quickBagToggleEl.title = t('bagQuickBtnTitle');
    this.quickBagWrapEl.classList.toggle('is-hidden', count === 0);
    if (count === 0) {
      this.closeQuickBag();
      this.quickBagGridEl.textContent = '';
      return;
    }

    const isTouch = document.documentElement.dataset.pointer === 'coarse';
    this.quickBagHintEl.textContent = t(isTouch ? 'bagQuickHintTouch' : 'bagQuickHint');
    this.quickBagGridEl.textContent = '';
    for (let i = 0; i < count; i++) {
      const itemType = this.savedItems[i];
      const spec = ITEM_BY_ID[itemType];
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'vm-quick-bag-chip';
      chip.style.borderColor = spec.color;
      const label = itemName(itemType);
      chip.title = isTouch ? label : `${label} (${t('bagQuickHint')})`;

      const iconEl = document.createElement('span');
      iconEl.className = 'vm-btn-icon';
      iconEl.innerHTML = getPixelIconSvg(ITEM_ICON_MAP[itemType], 'vm-icon-sm');

      const nameEl = document.createElement('span');
      nameEl.className = 'vm-quick-bag-name';
      nameEl.textContent = label;

      chip.append(iconEl, nameEl);
      const bagIndex = i;
      chip.addEventListener('click', (e: MouseEvent) => {
        e.stopPropagation();
        this.closeQuickBag();
        this.callbacks.onFireBagItem?.(bagIndex);
      });
      chip.addEventListener('contextmenu', (e: MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        this.closeQuickBag();
        this.callbacks.onEquipBagItem?.(bagIndex);
      });
      this.quickBagGridEl.appendChild(chip);
    }
  }

  setInventoryCounts(counts: Record<number, number>): void {
    this.buildDock.setInventoryCounts(counts);
    this.touchControls.syncPlaceButtonMaterial();
    this.touchControls.refreshMaterialWheel();
  }

  setInteractPrompt(label: string | null, icon?: PixelIconId): void {
    const changed = this.buildDock.setInteractPrompt(label, icon);
    if (changed) {
      const clean = label ? label.trim() : null;
      this.touchControls.syncInteractPrompt(clean, icon);
    }
  }

  setIntruderBadge(count: number): void {
    this.utilityDrawer.setIntruderBadge(count);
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

  setNavigationHud(target: NavHudTarget | null): void {
    this.toastBroadcast.setNavigationHud(target);
  }

  isServerModalOpen(): boolean {
    return this.serverModal?.isOpen() ?? false;
  }

  openServerModal(): void {
    if (this.serverModal) {
      this.serverModal.open();
    } else {
      void this.ensureServerModalLoaded().then((m) => m?.open());
    }
  }

  closeServerModal(): void {
    this.serverModal?.close();
  }

  setServerState(status: ServerConnStatus, url: string): void {
    this.pendingServerState = { status, url };
    if (this.serverModal) {
      this.serverModal.setServerState(status, url);
    } else {
      this.utilityDrawer.setServerStatus(status);
    }
  }

  setAccountState(account: GameAccount | null): void {
    this.pendingAccountState = { set: true, account };
    if (this.serverModal) {
      this.serverModal.setAccountState(account);
    } else {
      this.utilityDrawer.setAccountLabel(
        account ? account.displayName || account.username : t('serverAccountBtn')
      );
    }
  }

  setFingerprintState(fp: string, preview: GuestMigrationPreview | null): void {
    this.pendingFingerprintState = { fp, preview };
    this.serverModal?.setFingerprintState(fp, preview);
  }

  applyExternalName(name: string): void {
    this.avatarPopover.applyExternalName(name);
  }

  setUnlockedWeapons(weapons: readonly WeaponType[]): void {
    const valid = weapons.filter((w) => w >= 0 && w < WEAPONS.length);
    this.unlockedWeapons = valid.length > 0 ? [...valid] : [0, 1, 2];
    this.syncVisibleWeaponChips(this.lastWeapon);
  }

  applyLocale(): void {
    this.utilityDrawer.applyLocale();
    this.roomModal?.applyLocale();
    this.serverModal?.applyLocale();
    if (!this.serverModal && !this.pendingAccountState.account) {
      this.utilityDrawer.setAccountLabel(t('serverAccountBtn'));
    }
    this.toastBroadcast.applyLocale();
    this.avatarPopover.applyLocale();
    this.buildDock.applyLocale(this.lastWeapon);
    this.lastSavedItemsKey = '';
    this.renderQuickBag();

    for (let i = 0; i < WEAPONS.length; i++) {
      const wName = weaponName(WEAPONS[i].id);
      this.weaponChips[i].title = `${wName} (TAB)`;
      this.weaponChips[i].setAttribute('aria-label', wName);
    }
    const activeWeaponName = weaponName(this.lastWeapon);
    this.weaponCycleBtnEl.title = `${activeWeaponName} (TAB)`;
    this.weaponCycleBtnEl.setAttribute('aria-label', activeWeaponName);

    for (let i = 0; i < this.itemSlots.length; i++) {
      const ref = this.itemSlots[i];
      if (ref.lastType) {
        const label = itemName(ref.lastType);
        ref.btn.title = label;
        ref.btn.setAttribute('aria-label', label);
      }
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

    // Force standings rows to re-sync localized delivery rider names on next tick
    for (let i = 0; i < this.standingRows.length; i++) {
      this.standingRows[i].lastName = '';
    }

    const dismountText = this.isOnFoot
      ? this.lastBikeFar
        ? t('summonBikeBtn')
        : t('mountBtn')
      : t('dismountBtn');
    this.dismountBtnEl.title = `${dismountText} (F)`;
    this.dismountBtnEl.setAttribute('aria-label', dismountText);
    this.touchControls.applyLocale(this.lastWeapon, dismountText);

    this.returnTrackBtnEl.title = `${t('backToTrackBtn')} (H)`;
    this.returnTrackBtnEl.setAttribute('aria-label', t('backToTrackBtn'));
    this.coinPillEl.title = t('shopBtnTitle');
    this.shieldPillEl.title = t('shieldTitle');
    this.netBadgeEl.title = t('onlinePlayersTitle', { count: this.onlineCount });
    this.netLabelEl.textContent = getLang() === 'zh' ? '玩家' : 'PLAYERS';
    this.bagStashBtnEl.title = t('stashItemTitle');
    this.bagStashBtnEl.setAttribute('aria-label', t('stashItemTitle'));
    this.syncCameraIndicator();
    this.syncPixelScaleButton();
  }

  // -------------------------------------------------------------------------
  // PRIVATE COORDINATION & DIRTY-CHECKED TELEMETRY UPDATERS
  // -------------------------------------------------------------------------

  private syncDocListeners(): void {
    const anyPopover = this.avatarPopover.isOpen() || this.utilityDrawer.isOpen();
    const anyOverlay =
      anyPopover || (this.roomModal?.isOpen() ?? false) || (this.serverModal?.isOpen() ?? false);
    if (anyPopover) {
      document.addEventListener('pointerdown', this.onDocPointerDown);
    } else {
      document.removeEventListener('pointerdown', this.onDocPointerDown);
    }
    if (anyOverlay) {
      document.addEventListener('keydown', this.onDocKeyDown, true);
    } else {
      document.removeEventListener('keydown', this.onDocKeyDown, true);
    }
  }

  private applySelectedBlockUi(selectedBlock: BlockType): void {
    this.buildDock.applySelectedBlock(selectedBlock);
    this.touchControls.syncPlaceButtonMaterial();
  }

  private handleCycleCamera(): void {
    const nextMode = this.callbacks.onCycleCamera();
    if (this.isOnFoot) {
      this.setOnFootCameraMode((((Math.floor(nextMode) % 3) + 3) % 3) as 0 | 1 | 2);
    } else {
      this.applyCameraMode(nextMode);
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
      this.utilityDrawer.syncCameraUi(shortLabel, footTitle);
      for (let i = 0; i < this.camPips.length; i++) {
        this.camPips[i].classList.toggle('is-on', i === this.onFootCamMode);
      }
    } else {
      this.camBtnEl.dataset.camMode = String(this.cameraMode);
      this.camBtnEl.title = 'Camera (V)';
      this.camBtnEl.setAttribute('aria-label', 'Switch camera (V)');
      this.camBtnEl.classList.remove('is-on-foot-cam');
      const rideLabel =
        getLang() === 'zh' ? `视角 ${this.cameraMode + 1}` : `CAM ${this.cameraMode + 1}`;
      this.utilityDrawer.syncCameraUi(rideLabel, 'Camera (V)');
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
    this.utilityDrawer.syncPixelScaleUi(label, title, isRetro);
  }

  private applyCameraMode(mode: number): void {
    this.cameraMode = ((mode % 3) + 3) % 3;
    this.syncCameraIndicator();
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
    this.buildDock.syncFootItem(firstItemType);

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

    this.touchControls.syncRideItem(firstItemType, count);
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
    const hpLit = hpClamped <= 0 ? 0 : Math.min(BAR_SEGMENTS, Math.ceil(hpRatio * BAR_SEGMENTS));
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
      this.hpValEl.textContent = hpText;
    } else if (this.hpValEl.textContent !== hpText) {
      this.hpValEl.textContent = hpText;
    }

    this.avatarPopover.syncVitalsRing(hpRatio, hpTier, nitroClamped / 100, local.nitroActive);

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
    }
    this.weaponCycleBtnEl.classList.toggle('is-swinging', swinging);
    this.buildDock.syncWeaponHighlight(weapon, swinging, weaponChanged);
    this.touchControls.syncWeaponHighlight(weapon, swinging, weaponChanged);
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
