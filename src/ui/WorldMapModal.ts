import { TRACK_LENGTH, roadX, wrapTrackS } from '../game/RoadMath';
import { getLang } from '../i18n';
import {
  getBlockCatalogEntry,
  type IntruderRecord,
  type MapMarker,
  type NamedBuilding,
} from '../net/ServerClient';
import { getPixelIconSvg, type PixelIconId } from './PixelIcons';

function setIconLabel(
  el: HTMLElement,
  iconId: PixelIconId,
  label: string,
  iconClass = 'vm-icon-xs'
): void {
  el.innerHTML = getPixelIconSvg(iconId, iconClass);
  const textSpan = document.createElement('span');
  textSpan.textContent = label;
  el.appendChild(textSpan);
}

function setIconOnly(
  el: HTMLElement,
  iconId: PixelIconId,
  iconClass = 'vm-icon-xs'
): void {
  el.innerHTML = getPixelIconSvg(iconId, iconClass);
}

export type WorldMapTab = 'markers' | 'buildings' | 'bots' | 'intruders' | 'players';

type ActiveMapTab = 'markers' | 'buildings' | 'bots' | 'intruders';

export interface WorldMapRemotePlayer {
  id: string;
  accountId?: string;
  name: string;
  wx: number;
  wy?: number;
  ws: number;
  onFoot?: boolean;
  color?: string;
  avatarIdx?: number;
  speedKmh?: number;
  kos?: number;
  distM?: number;
  isBot?: boolean;
  deliveryRole?: 'meituan' | 'eleme' | null;
  botPersonality?: 'kind' | 'violent' | 'timid' | 'builder';
}

export interface WorldMapResourceNode {
  id?: string;
  kind?: string;
  name?: string;
  wx: number;
  ws: number;
  ready?: boolean;
  color?: string;
}

export interface WorldMapBuildingCenter {
  wx: number;
  ws: number;
  count?: number;
  label?: string;
}

export interface WorldMapNavTarget {
  name: string;
  wx: number;
  ws: number;
}

export interface WorldMapActiveRelic {
  runId: string;
  hostName: string;
  wx: number;
  ws: number;
  wave: number;
  relicHp: number;
  relicMaxHp: number;
  coopCount: number;
  isLocalJoined: boolean;
}

export interface WorldMapArcadeCity {
  wx: number;
  ws: number;
  entranceWx: number;
  entranceWs: number;
  labelZh: string;
  labelEn: string;
}

export interface WorldMapSnapshot {
  playerWx: number;
  playerWy?: number;
  playerWs: number;
  playerYaw: number;
  localId?: string;
  localName?: string;
  localAvatarIdx?: number;
  localSpeedKmh?: number;
  localOnFoot?: boolean;
  roomCode?: string;
  roomTitle?: string;
  connStatus?: 'connecting' | 'online' | 'offline';
  remotePlayers: readonly WorldMapRemotePlayer[];
  trackBots?: readonly WorldMapRemotePlayer[];
  markers: readonly MapMarker[];
  intruders: readonly IntruderRecord[];
  resourceNodes: readonly WorldMapResourceNode[];
  myBuildingCenters: readonly WorldMapBuildingCenter[];
  namedBuildings?: readonly NamedBuilding[];
  teleportCards: number;
  navTarget?: WorldMapNavTarget | null;
  activeRelic?: WorldMapActiveRelic | null;
  arcadeCity?: WorldMapArcadeCity | null;
}

export interface WorldMapModalCallbacks {
  onToggle?(open: boolean): void;
  onToast?(msg: string, accent?: 'gold' | 'cyan' | 'red'): void;
  onTeleportTo(
    wx: number,
    ws: number,
    label: string,
    useCard: boolean,
    intruderId?: string,
    exact?: boolean
  ): void | Promise<void>;
  onNavigateTo?(wx: number, ws: number, label: string): void;
  onCancelNavigation?(): void;
  onJoinCoopRelic?(): void;
  onOpenArcadeCity?(): void;
  onCopyRoomLink?(): void;
  onOpenRoomLobby?(): void;
  onNameChange?(name: string): void;
  onAddMarker(
    name: string,
    wx: number,
    wy: number,
    ws: number,
    color: string
  ): void | Promise<void>;
  onDeleteMarker(id: string): void | Promise<void>;
  onNameBuilding?(name: string, gx: number, gy: number, gz: number): void | Promise<void>;
  onDeleteNamedBuilding?(id: string): void | Promise<void>;
  onDismissIntruder(id: string): void | Promise<void>;
  onOpenShop?(): void;
}

interface MapLabelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface PendingMapLabel {
  text: string;
  x: number;
  y: number;
  textColor: string;
  borderColor?: string;
  priority: number;
  force?: boolean;
}

const MAP_LABEL_FONT = 'bold 12px "Microsoft YaHei", "PingFang SC", system-ui, sans-serif';
const MAP_BIOME_FONT = 'bold 11px "Microsoft YaHei", "PingFang SC", system-ui, sans-serif';

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function rectsOverlap(a: MapLabelRect, b: MapLabelRect, gap = 2): boolean {
  return !(
    a.x + a.w + gap <= b.x ||
    b.x + b.w + gap <= a.x ||
    a.y + a.h + gap <= b.y ||
    b.y + b.h + gap <= a.y
  );
}

const MARKER_PRESET_COLORS = [
  '#ff9a3d',
  '#38e2ff',
  '#5fe3a0',
  '#ff6b6b',
  '#c084fc',
] as const;

const BIOME_LABELS = [
  { s: 300, zh: '海岸日落', en: 'COAST', bg: 'rgba(255, 138, 42, 0.08)' },
  { s: 900, zh: '松林高地', en: 'PINES', bg: 'rgba(95, 227, 160, 0.07)' },
  { s: 1500, zh: '红岩峡谷', en: 'CANYON', bg: 'rgba(255, 107, 107, 0.08)' },
  { s: 2100, zh: '霓虹夜色', en: 'NEON', bg: 'rgba(56, 226, 255, 0.07)' },
] as const;

const MIN_METERS_PER_PX = 0.55;
const MAX_METERS_PER_PX = 6.5;
const DEFAULT_METERS_PER_PX = 2.2;
const MAP_PAN_MIN_WX = -550;
const MAP_PAN_MAX_WX = 550;
const MAP_EDGE_MARGIN_M = 80;

function formatTimeAgo(unixSec: number): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const diff = Math.max(0, nowSec - Math.floor(unixSec));
  if (diff < 60) return `${diff}秒前`;
  if (diff < 3600) return `${Math.floor(diff / 60)}分钟前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}小时前`;
  return `${Math.floor(diff / 86400)}天前`;
}

function defaultSnapshot(): WorldMapSnapshot {
  return {
    playerWx: 0,
    playerWy: 0,
    playerWs: 0,
    playerYaw: 0,
    remotePlayers: [],
    markers: [],
    intruders: [],
    resourceNodes: [],
    myBuildingCenters: [],
    teleportCards: 1,
  };
}

function normalizeTab(tab?: WorldMapTab): ActiveMapTab {
  if (tab === 'buildings' || tab === 'bots' || tab === 'intruders') return tab;
  return 'markers';
}

export class WorldMapModal {
  private readonly cb: WorldMapModalCallbacks;
  private readonly overlayEl: HTMLDivElement;
  private readonly cancelNavBtn: HTMLButtonElement;
  private readonly tpPillEl: HTMLSpanElement;
  private readonly coordBadgeEl: HTMLSpanElement;
  private readonly coordBarEl: HTMLDivElement;
  private readonly coordToggleBtn: HTMLButtonElement;
  private readonly coordXInput: HTMLInputElement;
  private readonly coordZInput: HTMLInputElement;
  private readonly selBarEl: HTMLDivElement;
  private readonly selCoordEl: HTMLSpanElement;
  private readonly canvasEl: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly tabBarEl: HTMLDivElement;
  private readonly tabBtns: Record<ActiveMapTab, HTMLButtonElement>;
  private readonly panelBodyEl: HTMLDivElement;
  private readonly layoutEl: HTMLDivElement;
  private readonly mobileMapTabBtn: HTMLButtonElement;
  private readonly mobilePanelTabBtn: HTMLButtonElement;
  private readonly quickMarkBtn: HTMLButtonElement;

  private modalOpen = false;
  private activeTab: ActiveMapTab = 'markers';
  private mobileView: 'map' | 'panel' = 'map';
  private coordBarOpen = false;
  private snapshot: WorldMapSnapshot = defaultSnapshot();
  private rafId: number | null = null;
  private panelSig = '';
  private panelPointerActive = false;
  private panelRenderDeferred = false;
  private readonly intruderPosEls = new Map<string, HTMLDivElement>();
  private readonly botMetaEls = new Map<string, HTMLDivElement>();
  private relicMetaEl: HTMLDivElement | null = null;

  // Collapsible inline creation form states
  private markerFormOpen = false;
  private markerFormTarget: 'current' | 'selected' = 'current';
  private markerNameDraft = '';
  private markerColorDraft: string = MARKER_PRESET_COLORS[0];

  private buildingFormOpen = false;
  private buildingFormTarget: 'current' | 'selected' = 'current';
  private buildingNameDraft = '';
  private namingClusterKey: string | null = null;
  private clusterNameDraft = '';

  // Map viewport & camera state (CSS pixel coordinates)
  private viewCssW = 440;
  private viewCssH = 400;
  private viewCenterWx = 0;
  private viewCenterWs = 0;
  private metersPerPx = DEFAULT_METERS_PER_PX;
  private selectedWx: number | null = null;
  private selectedWs: number | null = null;
  private selectedEntityId: string | null = null;
  private selectedEntityKind: 'bot' | 'player' | null = null;
  private selectedEntityName = '';

  // Pointer pan/click tracking
  private dragging = false;
  private dragMoved = false;
  private dragStartX = 0;
  private dragStartY = 0;
  private dragOriginWx = 0;
  private dragOriginWs = 0;

  private readonly onWindowKeyDown = (e: KeyboardEvent): void => {
    if (!this.modalOpen) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (this.markerFormOpen || this.buildingFormOpen || this.namingClusterKey !== null) {
        this.markerFormOpen = false;
        this.buildingFormOpen = false;
        this.namingClusterKey = null;
        this.renderPanel(true);
        return;
      }
      if (this.coordBarOpen) {
        this.setCoordBarOpen(false);
        return;
      }
      this.close();
    }
  };

  private readonly onPanelPointerEnd = (): void => {
    if (!this.panelPointerActive) return;
    this.panelPointerActive = false;
    this.flushDeferredPanelRender();
  };

  constructor(container: HTMLElement, callbacks: WorldMapModalCallbacks) {
    this.cb = callbacks;

    this.overlayEl = document.createElement('div');
    this.overlayEl.className = 'vm-home-overlay vm-modal-wide';
    this.overlayEl.setAttribute('role', 'dialog');
    this.overlayEl.setAttribute('aria-modal', 'true');
    this.overlayEl.setAttribute('aria-label', 'World Map');

    const stopKey = (e: KeyboardEvent): void => {
      if (!this.modalOpen) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (this.markerFormOpen || this.buildingFormOpen || this.namingClusterKey !== null) {
          this.markerFormOpen = false;
          this.buildingFormOpen = false;
          this.namingClusterKey = null;
          this.renderPanel(true);
          return;
        }
        if (this.coordBarOpen) {
          this.setCoordBarOpen(false);
          return;
        }
        this.close();
        return;
      }
      e.stopPropagation();
    };
    this.overlayEl.addEventListener('keydown', stopKey);
    this.overlayEl.addEventListener('keyup', (e: KeyboardEvent) => {
      if (this.modalOpen) e.stopPropagation();
    });
    this.overlayEl.addEventListener('keypress', (e: KeyboardEvent) => {
      if (this.modalOpen) e.stopPropagation();
    });
    this.overlayEl.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.target === this.overlayEl) this.close();
    });

    const card = document.createElement('div');
    card.className = 'vm-slab vm-home-card vm-modal-card--lg vm-map-modal-card';
    card.addEventListener('pointerdown', (e: PointerEvent) => e.stopPropagation());

    // Header: clean title + minimal pills + close
    const head = document.createElement('div');
    head.className = 'vm-home-head vm-map-head';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'vm-home-title vm-map-title';
    const titleIcon = document.createElement('span');
    titleIcon.className = 'vm-btn-icon';
    titleIcon.innerHTML = getPixelIconSvg('map');
    const titleText = document.createElement('span');
    titleText.textContent = getLang() === 'zh' ? '世界地图' : 'WORLD MAP';
    titleWrap.append(titleIcon, titleText);

    const statusWrap = document.createElement('div');
    statusWrap.className = 'vm-home-status vm-map-head-right';

    this.cancelNavBtn = document.createElement('button');
    this.cancelNavBtn.type = 'button';
    this.cancelNavBtn.className = 'vm-home-room-pill vm-map-nav-cancel';
    this.cancelNavBtn.style.display = 'none';
    setIconLabel(this.cancelNavBtn, 'compass', '取消');
    this.cancelNavBtn.addEventListener('click', () => {
      this.cb.onCancelNavigation?.();
    });

    this.tpPillEl = document.createElement('span');
    this.tpPillEl.className = 'vm-home-room-pill vm-map-tp-pill';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'vm-home-btn vm-home-btn-resume vm-map-close-btn';
    closeBtn.dataset.hudAction = 'close-modal';
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', () => this.close());

    statusWrap.append(this.cancelNavBtn, this.tpPillEl, closeBtn);
    head.append(titleWrap, statusWrap);

    // Mobile top 2-button pill switcher: Map | Places
    const mobileSwitch = document.createElement('div');
    mobileSwitch.className = 'vm-map-mobile-switch';
    mobileSwitch.setAttribute('role', 'tablist');

    this.mobileMapTabBtn = document.createElement('button');
    this.mobileMapTabBtn.type = 'button';
    this.mobileMapTabBtn.className = 'vm-map-mobile-switch-btn';
    this.mobileMapTabBtn.dataset.view = 'map';
    setIconLabel(this.mobileMapTabBtn, 'map', '地图');
    this.mobileMapTabBtn.addEventListener('click', () => this.setMobileView('map'));

    this.mobilePanelTabBtn = document.createElement('button');
    this.mobilePanelTabBtn.type = 'button';
    this.mobilePanelTabBtn.className = 'vm-map-mobile-switch-btn';
    this.mobilePanelTabBtn.dataset.view = 'panel';
    setIconLabel(this.mobilePanelTabBtn, 'pin', '地点');
    this.mobilePanelTabBtn.addEventListener('click', () => this.setMobileView('panel'));

    mobileSwitch.append(this.mobileMapTabBtn, this.mobilePanelTabBtn);

    // Main split layout: Canvas left + Places panel right
    const layout = document.createElement('div');
    layout.className = 'vm-map-layout';
    layout.dataset.mobileView = this.mobileView;
    this.layoutEl = layout;

    // Left: Minimal toolbar + Canvas + Collapsible selection/coord bars + 3-button quick bar
    const mapCol = document.createElement('div');
    mapCol.className = 'vm-map-canvas-wrap';

    const mapToolbar = document.createElement('div');
    mapToolbar.className = 'vm-map-toolbar';

    this.coordBadgeEl = document.createElement('span');
    this.coordBadgeEl.className = 'vm-map-coords';
    this.coordBadgeEl.textContent = 'X:0 Z:0';

    const zoomBar = document.createElement('div');
    zoomBar.className = 'vm-map-controls';

    const makeZoomBtn = (label: string, title: string, onClick: () => void): HTMLButtonElement => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'vm-home-recent-chip vm-map-zoom-btn';
      b.textContent = label;
      b.title = title;
      b.setAttribute('aria-label', title);
      b.addEventListener('pointerdown', (e: PointerEvent) => e.stopPropagation());
      b.addEventListener('click', (e: MouseEvent) => {
        e.stopPropagation();
        onClick();
      });
      return b;
    };

    zoomBar.append(
      makeZoomBtn('+', '放大', () => this.adjustZoom(0.72)),
      makeZoomBtn('−', '缩小', () => this.adjustZoom(1.38))
    );

    mapToolbar.append(this.coordBadgeEl, zoomBar);

    const canvasWrap = document.createElement('div');
    canvasWrap.className = 'vm-map-canvas-box';

    this.canvasEl = document.createElement('canvas');
    this.canvasEl.className = 'vm-map-canvas';
    this.canvasEl.style.imageRendering = 'auto';
    this.canvasEl.width = 440;
    this.canvasEl.height = 400;
    this.ctx = this.canvasEl.getContext('2d')!;

    this.bindCanvasEvents();
    canvasWrap.append(this.canvasEl);

    // Floating single-row selection bar (shown only when user taps a point on the map)
    this.selBarEl = document.createElement('div');
    this.selBarEl.className = 'vm-map-sel-bar';

    this.selCoordEl = document.createElement('span');
    this.selCoordEl.className = 'vm-map-sel-coord';
    this.selCoordEl.style.display = 'inline-flex';
    this.selCoordEl.style.alignItems = 'center';
    this.selCoordEl.style.gap = '4px';

    const selTpBtn = document.createElement('button');
    selTpBtn.type = 'button';
    selTpBtn.className = 'vm-home-btn vm-home-btn-primary vm-map-sel-btn';
    setIconLabel(selTpBtn, 'teleport', '传送');
    selTpBtn.addEventListener('click', () => {
      const target = this.resolveSelectedTarget();
      if (!target) return;
      void this.cb.onTeleportTo(target.wx, target.ws, target.label, false, undefined, target.exact);
      this.close();
    });

    const selNavBtn = document.createElement('button');
    selNavBtn.type = 'button';
    selNavBtn.className = 'vm-home-btn vm-home-btn-public vm-map-sel-btn';
    setIconLabel(selNavBtn, 'compass', '导航');
    selNavBtn.addEventListener('click', () => {
      const target = this.resolveSelectedTarget();
      if (!target) return;
      this.cb.onNavigateTo?.(target.wx, target.ws, target.label);
      this.close();
    });

    const selClearBtn = document.createElement('button');
    selClearBtn.type = 'button';
    selClearBtn.className = 'vm-home-btn vm-home-btn-resume vm-map-icon-btn';
    selClearBtn.textContent = '✕';
    selClearBtn.setAttribute('aria-label', '取消选点');
    selClearBtn.title = '取消选点';
    selClearBtn.addEventListener('click', () => {
      this.clearSelection();
    });

    this.selBarEl.append(this.selCoordEl, selTpBtn, selNavBtn, selClearBtn);

    // Collapsible coordinate jump bar (collapsed by default)
    this.coordBarEl = document.createElement('div');
    this.coordBarEl.className = 'vm-map-coord-bar';

    this.coordXInput = document.createElement('input');
    this.coordXInput.type = 'number';
    this.coordXInput.step = '1';
    this.coordXInput.inputMode = 'numeric';
    this.coordXInput.className = 'vm-home-input vm-map-coord-input';
    this.coordXInput.placeholder = 'X';
    this.coordXInput.setAttribute('aria-label', 'X 坐标');

    this.coordZInput = document.createElement('input');
    this.coordZInput.type = 'number';
    this.coordZInput.step = '1';
    this.coordZInput.inputMode = 'numeric';
    this.coordZInput.className = 'vm-home-input vm-map-coord-input';
    this.coordZInput.placeholder = 'Z';
    this.coordZInput.setAttribute('aria-label', 'Z 坐标');

    const handleCoordEnter = (e: KeyboardEvent): void => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const pt = this.parseCoordInputs();
        if (pt) this.focusPoint(pt.wx, pt.ws, true);
      }
    };
    this.coordXInput.addEventListener('keydown', handleCoordEnter);
    this.coordZInput.addEventListener('keydown', handleCoordEnter);

    const coordLocBtn = document.createElement('button');
    coordLocBtn.type = 'button';
    coordLocBtn.className = 'vm-home-recent-chip vm-map-coord-btn';
    setIconLabel(coordLocBtn, 'target', '定位');
    coordLocBtn.addEventListener('click', () => {
      const pt = this.parseCoordInputs();
      if (!pt) return;
      this.focusPoint(pt.wx, pt.ws, true);
    });

    const coordNavBtn = document.createElement('button');
    coordNavBtn.type = 'button';
    coordNavBtn.className = 'vm-home-btn vm-home-btn-public vm-map-coord-btn';
    setIconLabel(coordNavBtn, 'compass', '导航');
    coordNavBtn.addEventListener('click', () => {
      const pt = this.parseCoordInputs();
      if (!pt) return;
      const label = `坐标 (${Math.round(pt.wx)}, ${Math.round(pt.ws)})`;
      this.cb.onNavigateTo?.(pt.wx, pt.ws, label);
      this.close();
    });

    const coordTpBtn = document.createElement('button');
    coordTpBtn.type = 'button';
    coordTpBtn.className = 'vm-home-btn vm-home-btn-primary vm-map-coord-btn';
    setIconLabel(coordTpBtn, 'teleport', '传送');
    coordTpBtn.addEventListener('click', () => {
      const pt = this.parseCoordInputs();
      if (!pt) return;
      const label = `坐标 (${Math.round(pt.wx)}, ${Math.round(pt.ws)})`;
      void this.cb.onTeleportTo(pt.wx, pt.ws, label, false);
      this.close();
    });

    const coordInputsWrap = document.createElement('div');
    coordInputsWrap.className = 'vm-map-coord-inputs';
    coordInputsWrap.append(this.coordXInput, this.coordZInput);

    const coordActionsWrap = document.createElement('div');
    coordActionsWrap.className = 'vm-map-coord-actions';
    coordActionsWrap.append(coordLocBtn, coordNavBtn, coordTpBtn);

    this.coordBarEl.append(coordInputsWrap, coordActionsWrap);

    // Compact 3-button quick bar under map: 回自己 / 标记选点 / 坐标
    const quickBar = document.createElement('div');
    quickBar.className = 'vm-map-quickbar';

    const quickCenterBtn = document.createElement('button');
    quickCenterBtn.type = 'button';
    quickCenterBtn.className = 'vm-home-btn vm-map-quick-btn';
    setIconLabel(quickCenterBtn, 'target', '回自己');
    quickCenterBtn.addEventListener('click', () => {
      this.metersPerPx = DEFAULT_METERS_PER_PX;
      this.centerOnPlayer();
    });

    this.quickMarkBtn = document.createElement('button');
    this.quickMarkBtn.type = 'button';
    this.quickMarkBtn.className = 'vm-home-btn vm-home-btn-public vm-map-quick-btn';
    setIconLabel(this.quickMarkBtn, 'pushpin', '标记选点');
    this.quickMarkBtn.addEventListener('click', () => {
      const hasSel = this.selectedWx !== null && this.selectedWs !== null;
      const wx = hasSel ? this.selectedWx! : this.snapshot.playerWx;
      const ws = hasSel ? this.selectedWs! : wrapTrackS(this.snapshot.playerWs);
      const wy = this.snapshot.playerWy ?? 0;
      const name = hasSel
        ? `点位 (${Math.round(wx)}, ${Math.round(ws)})`
        : `我的位置 (${Math.round(wx)}, ${Math.round(ws)})`;
      void this.cb.onAddMarker(name, wx, wy, ws, this.markerColorDraft);
    });

    this.coordToggleBtn = document.createElement('button');
    this.coordToggleBtn.type = 'button';
    this.coordToggleBtn.className = 'vm-home-btn vm-map-quick-btn';
    setIconLabel(this.coordToggleBtn, 'compass', '坐标');
    this.coordToggleBtn.addEventListener('click', () => {
      this.setCoordBarOpen(!this.coordBarOpen);
    });

    quickBar.append(quickCenterBtn, this.quickMarkBtn, this.coordToggleBtn);

    // Slim desktop-only legend strip
    const legend = document.createElement('div');
    legend.className = 'vm-map-legend';
    legend.innerHTML =
      '<span style="color:#ff9a3d">▲ 我</span>' +
      '<span style="display:inline-flex;align-items:center;gap:4px;color:#38e2ff"><i style="display:inline-block;width:7px;height:7px;border-radius:50%;background:#38e2ff;border:1px solid #f0f5fc"></i><span>玩家</span></span>' +
      '<span style="display:inline-flex;align-items:center;gap:4px;color:#ffd166"><i style="display:inline-block;width:7px;height:7px;border-radius:2px;background:#ffd166;border:1px solid #0c1322"></i><span>机器人</span></span>' +
      '<span style="color:#5fe3a0">◆ 资源</span>' +
      '<span style="color:#78b4f8">■ 建筑</span>' +
      `<span style="color:#ff6b6b;display:inline-flex;align-items:center;gap:3px">${getPixelIconSvg('warning', 'vm-icon-xs')}<span>入侵</span></span>`;

    mapCol.append(mapToolbar, canvasWrap, this.selBarEl, this.coordBarEl, quickBar, legend);

    // Right: Single compact segmented tab bar + scrollable list
    const panel = document.createElement('div');
    panel.className = 'vm-map-panel';

    this.tabBarEl = document.createElement('div');
    this.tabBarEl.className = 'vm-map-tabs';
    this.tabBarEl.setAttribute('role', 'tablist');

    const makeTab = (id: ActiveMapTab, label: string): HTMLButtonElement => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'vm-map-tab-btn';
      btn.dataset.tab = id;
      btn.textContent = label;
      btn.addEventListener('click', () => this.switchTab(id));
      this.tabBarEl.appendChild(btn);
      return btn;
    };

    this.tabBtns = {
      markers: makeTab('markers', '标记'),
      buildings: makeTab('buildings', '建筑'),
      bots: makeTab('bots', '机器人'),
      intruders: makeTab('intruders', '入侵'),
    };
    this.tabBtns.intruders.classList.add('is-intruder');
    this.tabBtns.intruders.style.display = 'none';

    this.panelBodyEl = document.createElement('div');
    this.panelBodyEl.className = 'vm-map-list';
    this.panelBodyEl.addEventListener('pointerdown', () => {
      this.panelPointerActive = true;
    });
    this.panelBodyEl.addEventListener('focusout', () => {
      window.setTimeout(() => {
        if (!this.isPanelInputFocused()) {
          this.flushDeferredPanelRender();
        }
      }, 0);
    });

    panel.append(this.tabBarEl, this.panelBodyEl);
    layout.append(mapCol, panel);

    card.append(head, mobileSwitch, layout);
    this.overlayEl.appendChild(card);
    container.appendChild(this.overlayEl);

    window.addEventListener('keydown', this.onWindowKeyDown, true);
    window.addEventListener('pointerup', this.onPanelPointerEnd, true);
    window.addEventListener('pointercancel', this.onPanelPointerEnd, true);
  }

  open(initialTab?: WorldMapTab): void {
    const prevOpen = this.modalOpen;
    if (initialTab) {
      this.activeTab = normalizeTab(initialTab);
    } else if (!this.modalOpen && this.snapshot.intruders.length > 0) {
      this.activeTab = 'intruders';
    }
    this.markerFormOpen = false;
    this.buildingFormOpen = false;
    this.namingClusterKey = null;
    const defaultView: 'map' | 'panel' = this.activeTab === 'intruders' ? 'panel' : 'map';
    if (!prevOpen || initialTab) {
      this.setMobileView(defaultView);
    }
    if (!this.modalOpen) {
      this.modalOpen = true;
      this.overlayEl.classList.add('is-open');
      this.centerOnPlayer();
      this.cb.onToggle?.(true);
      this.startLoop();
    }
    this.updatePillsAndTabs();
    this.renderPanel(true);
    this.drawMap(performance.now());
  }

  close(): void {
    if (!this.modalOpen) return;
    this.modalOpen = false;
    this.panelPointerActive = false;
    this.panelRenderDeferred = false;
    this.markerFormOpen = false;
    this.buildingFormOpen = false;
    this.namingClusterKey = null;
    this.setCoordBarOpen(false);
    this.overlayEl.classList.remove('is-open');
    this.stopLoop();
    this.cb.onToggle?.(false);
  }

  isOpen(): boolean {
    return this.modalOpen;
  }

  updateData(data: WorldMapSnapshot): void {
    this.snapshot = data;
    if (!this.modalOpen) return;
    if (this.activeTab === 'intruders' && data.intruders.length === 0) {
      this.activeTab = 'markers';
    }
    this.updatePillsAndTabs();
    this.renderPanel(false);
    this.updatePanelLiveText();
  }

  focusOn(wx: number, ws: number): void {
    this.focusPoint(wx, ws, true);
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onWindowKeyDown, true);
    window.removeEventListener('pointerup', this.onPanelPointerEnd, true);
    window.removeEventListener('pointercancel', this.onPanelPointerEnd, true);
    this.stopLoop();
    this.overlayEl.remove();
  }

  private isPanelInputFocused(): boolean {
    const el = document.activeElement;
    return Boolean(el && this.panelBodyEl.contains(el) && el.tagName === 'INPUT');
  }

  private flushDeferredPanelRender(): void {
    if (!this.panelRenderDeferred || !this.modalOpen) return;
    if (this.panelPointerActive || this.isPanelInputFocused()) return;
    this.panelRenderDeferred = false;
    window.setTimeout(() => {
      if (this.modalOpen && !this.panelPointerActive && !this.isPanelInputFocused()) {
        this.renderPanel(false);
        this.updatePanelLiveText();
      }
    }, 0);
  }

  private setCoordBarOpen(open: boolean): void {
    this.coordBarOpen = open;
    this.coordBarEl.classList.toggle('is-open', open);
    this.coordToggleBtn.classList.toggle('is-active', open);
    if (open) {
      const wx = this.selectedWx ?? this.snapshot.playerWx;
      const ws = this.selectedWs ?? wrapTrackS(this.snapshot.playerWs);
      if (!this.coordXInput.value && !this.coordZInput.value) {
        this.syncCoordInputs(wx, ws);
      }
      window.requestAnimationFrame(() => {
        if (this.modalOpen && this.coordBarOpen) {
          this.coordXInput.focus();
          this.coordXInput.select();
        }
      });
    }
  }

  private resolveSelectedTarget(): {
    wx: number;
    ws: number;
    label: string;
    exact: boolean;
    entityName: string;
  } | null {
    if (this.selectedEntityId && this.selectedEntityKind) {
      const list =
        this.selectedEntityKind === 'bot'
          ? (this.snapshot.trackBots ?? [])
          : this.snapshot.remotePlayers;
      const found = list.find((item) => item.id === this.selectedEntityId);
      if (found) {
        const ws = wrapTrackS(found.ws);
        this.selectedWx = found.wx;
        this.selectedWs = ws;
        this.selectedEntityName = found.name;
        return {
          wx: found.wx,
          ws,
          label: found.name,
          exact: true,
          entityName: found.name,
        };
      }
    }
    if (this.selectedWx === null || this.selectedWs === null) return null;
    const ws = wrapTrackS(this.selectedWs);
    return {
      wx: this.selectedWx,
      ws,
      label: this.selectedEntityName || `(${Math.round(this.selectedWx)}, ${Math.round(ws)})`,
      exact: Boolean(this.selectedEntityName),
      entityName: this.selectedEntityName,
    };
  }

  private clearSelection(): void {
    this.selectedWx = null;
    this.selectedWs = null;
    this.selectedEntityId = null;
    this.selectedEntityKind = null;
    this.selectedEntityName = '';
    this.updateCoordBadge();
    if (this.modalOpen) this.renderPanel(false);
  }

  private setMobileView(view: 'map' | 'panel'): void {
    this.mobileView = view;
    this.layoutEl.dataset.mobileView = view;
    this.mobileMapTabBtn.classList.toggle('is-active', view === 'map');
    this.mobilePanelTabBtn.classList.toggle('is-active', view === 'panel');
    this.mobileMapTabBtn.setAttribute('aria-selected', String(view === 'map'));
    this.mobilePanelTabBtn.setAttribute('aria-selected', String(view === 'panel'));
    if (view === 'map' && this.modalOpen) {
      window.requestAnimationFrame(() => {
        if (this.modalOpen) this.drawMap(performance.now());
      });
    }
  }

  private switchTab(tab: WorldMapTab): void {
    const next = normalizeTab(tab);
    if (next === 'intruders' && this.snapshot.intruders.length === 0) {
      this.activeTab = 'markers';
    } else {
      this.activeTab = next;
    }
    this.markerFormOpen = false;
    this.buildingFormOpen = false;
    this.namingClusterKey = null;
    this.updatePillsAndTabs();
    this.renderPanel(true);
  }

  private clampViewCenter(): void {
    this.viewCenterWx = Math.max(MAP_PAN_MIN_WX, Math.min(MAP_PAN_MAX_WX, this.viewCenterWx));
    const halfSpanS = this.viewCssH * 0.5 * this.metersPerPx;
    if (halfSpanS >= TRACK_LENGTH * 0.5) {
      this.viewCenterWs = TRACK_LENGTH * 0.5;
    } else {
      const minS = Math.max(0, halfSpanS - MAP_EDGE_MARGIN_M);
      const maxS = Math.min(TRACK_LENGTH, TRACK_LENGTH - halfSpanS + MAP_EDGE_MARGIN_M);
      this.viewCenterWs = Math.max(minS, Math.min(maxS, this.viewCenterWs));
    }
  }

  private centerOnPlayer(): void {
    this.viewCenterWx = this.snapshot.playerWx;
    this.viewCenterWs = wrapTrackS(this.snapshot.playerWs);
    this.clampViewCenter();
  }

  private focusPoint(wx: number, ws: number, select = true): void {
    const wrappedWs = wrapTrackS(ws);
    this.viewCenterWx = wx;
    this.viewCenterWs = wrappedWs;
    this.clampViewCenter();
    if (select) {
      this.selectedEntityId = null;
      this.selectedEntityKind = null;
      this.selectedEntityName = '';
      this.selectedWx = wx;
      this.selectedWs = wrappedWs;
      this.syncCoordInputs(wx, wrappedWs);
      this.updateCoordBadge();
    }
    this.setMobileView('map');
  }

  private focusEntity(entity: WorldMapRemotePlayer, kind: 'bot' | 'player'): void {
    const wrappedWs = wrapTrackS(entity.ws);
    this.viewCenterWx = entity.wx;
    this.viewCenterWs = wrappedWs;
    this.clampViewCenter();
    this.selectedEntityId = entity.id;
    this.selectedEntityKind = kind;
    this.selectedEntityName = entity.name;
    this.selectedWx = entity.wx;
    this.selectedWs = wrappedWs;
    this.syncCoordInputs(entity.wx, wrappedWs);
    this.updateCoordBadge();
    this.setMobileView('map');
  }

  private syncCoordInputs(wx: number, ws: number): void {
    this.coordXInput.value = String(Math.round(wx));
    this.coordZInput.value = String(Math.round(wrapTrackS(ws)));
  }

  private parseCoordInputs(): { wx: number; ws: number } | null {
    const rawX = this.coordXInput.value.trim();
    const rawZ = this.coordZInput.value.trim();
    if (!rawX || !rawZ) {
      this.cb.onToast?.('请先输入有效的数字坐标', 'gold');
      (!rawX ? this.coordXInput : this.coordZInput).focus();
      return null;
    }
    const x = Number(rawX);
    const z = Number(rawZ);
    if (!Number.isFinite(x) || !Number.isFinite(z)) {
      this.cb.onToast?.('坐标必须是有效数字', 'gold');
      (!Number.isFinite(x) ? this.coordXInput : this.coordZInput).focus();
      return null;
    }
    return { wx: x, ws: wrapTrackS(z) };
  }

  private adjustZoom(factor: number): void {
    this.metersPerPx = Math.max(
      MIN_METERS_PER_PX,
      Math.min(MAX_METERS_PER_PX, this.metersPerPx * factor)
    );
    this.clampViewCenter();
  }

  private updatePillsAndTabs(): void {
    const isZh = getLang() === 'zh';
    const tp = Math.max(0, Math.floor(this.snapshot.teleportCards ?? 0));
    const intruderCount = this.snapshot.intruders.length;

    if (tp > 0 || intruderCount > 0) {
      this.tpPillEl.style.display = 'inline-flex';
      setIconLabel(this.tpPillEl, 'ticket', String(tp));
      this.tpPillEl.title = isZh ? `传送卡 ${tp} 张` : `Teleport cards: ${tp}`;
    } else {
      this.tpPillEl.style.display = 'none';
    }

    const nav = this.snapshot.navTarget;
    if (nav) {
      this.cancelNavBtn.style.display = 'inline-flex';
      this.cancelNavBtn.title = isZh ? `取消导航：${nav.name}` : `Cancel nav: ${nav.name}`;
      setIconLabel(this.cancelNavBtn, 'compass', isZh ? '取消导航' : 'STOP NAV');
    } else {
      this.cancelNavBtn.style.display = 'none';
    }

    const markerCount = this.snapshot.markers.length;
    const namedCount = this.snapshot.namedBuildings?.length ?? 0;
    const unnamedCount = this.snapshot.myBuildingCenters.filter((c) => !c.label).length;
    const bldCount = namedCount + unnamedCount;
    const botCount = this.snapshot.trackBots?.length ?? 0;

    this.tabBtns.markers.textContent =
      markerCount > 0 ? (isZh ? `标记 (${markerCount})` : `Pins (${markerCount})`) : isZh ? '标记' : 'Pins';
    this.tabBtns.buildings.textContent =
      bldCount > 0 ? (isZh ? `建筑 (${bldCount})` : `Builds (${bldCount})`) : isZh ? '建筑' : 'Builds';
    this.tabBtns.bots.textContent =
      botCount > 0 ? (isZh ? `机器人 (${botCount})` : `Bots (${botCount})`) : isZh ? '机器人' : 'Bots';

    const showIntruderTab = intruderCount > 0 || this.activeTab === 'intruders';
    this.tabBtns.intruders.style.display = showIntruderTab ? 'inline-flex' : 'none';
    this.tabBarEl.classList.toggle('has-intruders', showIntruderTab);
    if (showIntruderTab) {
      this.tabBtns.intruders.textContent = '';
      const labelSpan = document.createElement('span');
      labelSpan.textContent = isZh ? '入侵' : 'Alert';
      this.tabBtns.intruders.appendChild(labelSpan);
      if (intruderCount > 0) {
        const badge = document.createElement('span');
        badge.className = 'vm-map-tab-badge';
        badge.textContent = String(intruderCount);
        this.tabBtns.intruders.appendChild(badge);
      }
    }

    // Crisp 2-button mobile switcher: Map | Places
    setIconLabel(this.mobileMapTabBtn, 'map', isZh ? '地图' : 'MAP');
    setIconLabel(this.mobilePanelTabBtn, 'pin', isZh ? '地点' : 'PLACES');
    if (intruderCount > 0) {
      const alertDot = document.createElement('span');
      alertDot.className = 'vm-map-tab-badge';
      alertDot.textContent = String(intruderCount);
      this.mobilePanelTabBtn.appendChild(alertDot);
    }

    const keys: ActiveMapTab[] = ['markers', 'buildings', 'bots', 'intruders'];
    for (const k of keys) {
      const btn = this.tabBtns[k];
      const active = k === this.activeTab;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    }
    this.updateCoordBadge();
  }

  private updateCoordBadge(): void {
    const isZh = getLang() === 'zh';
    const resolved = this.resolveSelectedTarget();
    if (resolved) {
      const rx = Math.round(resolved.wx);
      const rz = Math.round(resolved.ws);
      this.coordBadgeEl.textContent = resolved.entityName
        ? `${resolved.entityName} (${rx}, ${rz})`
        : isZh
          ? `选点 X:${rx} Z:${rz}`
          : `PIN X:${rx} Z:${rz}`;
      this.coordBadgeEl.classList.add('is-selected');
      setIconLabel(
        this.selCoordEl,
        resolved.entityName ? 'target' : 'pin',
        resolved.entityName ? `${resolved.entityName} (${rx}, ${rz})` : `(${rx}, ${rz})`
      );
      this.selBarEl.classList.add('is-open');
      setIconLabel(this.quickMarkBtn, 'pushpin', isZh ? '标记选点' : 'PIN POINT');
    } else {
      const px = Math.round(this.snapshot.playerWx);
      const pz = Math.round(wrapTrackS(this.snapshot.playerWs));
      this.coordBadgeEl.textContent = `X:${px} Z:${pz}`;
      this.coordBadgeEl.classList.remove('is-selected');
      this.selBarEl.classList.remove('is-open');
      setIconLabel(this.quickMarkBtn, 'pushpin', isZh ? '标记选点' : 'PIN HERE');
    }
  }

  private bindCanvasEvents(): void {
    const toCanvasPx = (e: PointerEvent): { cx: number; cy: number } => {
      const rect = this.canvasEl.getBoundingClientRect();
      const scaleX = rect.width > 0 ? this.viewCssW / rect.width : 1;
      const scaleY = rect.height > 0 ? this.viewCssH / rect.height : 1;
      return {
        cx: (e.clientX - rect.left) * scaleX,
        cy: (e.clientY - rect.top) * scaleY,
      };
    };

    this.canvasEl.addEventListener('pointerdown', (e: PointerEvent) => {
      e.stopPropagation();
      const { cx, cy } = toCanvasPx(e);
      this.dragging = true;
      this.dragMoved = false;
      this.dragStartX = cx;
      this.dragStartY = cy;
      this.dragOriginWx = this.viewCenterWx;
      this.dragOriginWs = this.viewCenterWs;
      try {
        this.canvasEl.setPointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
    });

    this.canvasEl.addEventListener('pointermove', (e: PointerEvent) => {
      if (!this.dragging) return;
      const { cx, cy } = toCanvasPx(e);
      const dx = cx - this.dragStartX;
      const dy = cy - this.dragStartY;
      if (Math.hypot(dx, dy) > 5) {
        this.dragMoved = true;
      }
      if (this.dragMoved) {
        this.viewCenterWx = this.dragOriginWx - dx * this.metersPerPx;
        this.viewCenterWs = this.dragOriginWs + dy * this.metersPerPx;
        this.clampViewCenter();
      }
    });

    const endDrag = (e: PointerEvent): void => {
      if (!this.dragging) return;
      const { cx, cy } = toCanvasPx(e);
      this.dragging = false;
      try {
        this.canvasEl.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
      if (!this.dragMoved) {
        // Snap tap/click to nearby live bot or remote player (within 18px) for 1-tap tracking & teleport
        let bestDist = 18;
        let hitEntity: WorldMapRemotePlayer | null = null;
        let hitKind: 'bot' | 'player' | null = null;
        for (const rp of this.snapshot.remotePlayers) {
          const sp = this.worldToScreen(rp.wx, rp.ws);
          const d = Math.hypot(sp.sx - cx, sp.sy - cy);
          if (d < bestDist) {
            bestDist = d;
            hitEntity = rp;
            hitKind = 'player';
          }
        }
        for (const bot of this.snapshot.trackBots ?? []) {
          const sp = this.worldToScreen(bot.wx, bot.ws);
          const d = Math.hypot(sp.sx - cx, sp.sy - cy);
          if (d < bestDist) {
            bestDist = d;
            hitEntity = bot;
            hitKind = 'bot';
          }
        }
        if (hitEntity && hitKind) {
          const wrappedWs = wrapTrackS(hitEntity.ws);
          this.selectedEntityId = hitEntity.id;
          this.selectedEntityKind = hitKind;
          this.selectedEntityName = hitEntity.name;
          this.selectedWx = hitEntity.wx;
          this.selectedWs = wrappedWs;
          this.syncCoordInputs(hitEntity.wx, wrappedWs);
          this.updateCoordBadge();
          this.renderPanel(false);
        } else {
          const { wx, ws } = this.screenToWorld(cx, cy);
          const wrappedWs = wrapTrackS(ws);
          this.selectedEntityId = null;
          this.selectedEntityKind = null;
          this.selectedEntityName = '';
          this.selectedWx = wx;
          this.selectedWs = wrappedWs;
          this.syncCoordInputs(wx, wrappedWs);
          this.updateCoordBadge();
          this.renderPanel(false);
        }
      }
    };

    this.canvasEl.addEventListener('pointerup', endDrag);
    this.canvasEl.addEventListener('pointercancel', endDrag);

    this.canvasEl.addEventListener(
      'wheel',
      (e: WheelEvent) => {
        e.preventDefault();
        e.stopPropagation();
        this.adjustZoom(e.deltaY > 0 ? 1.18 : 0.84);
      },
      { passive: false }
    );
  }

  private syncCanvasSize(): { w: number; h: number; dpr: number } {
    const cssW = Math.round(this.canvasEl.clientWidth) || 440;
    const cssH = Math.round(this.canvasEl.clientHeight) || 400;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const backingW = Math.max(1, Math.round(cssW * dpr));
    const backingH = Math.max(1, Math.round(cssH * dpr));
    if (this.canvasEl.width !== backingW || this.canvasEl.height !== backingH) {
      this.canvasEl.width = backingW;
      this.canvasEl.height = backingH;
    }
    this.viewCssW = cssW;
    this.viewCssH = cssH;
    return { w: cssW, h: cssH, dpr };
  }

  private trackSToScreenY(s: number): number {
    return this.viewCssH * 0.5 - (s - this.viewCenterWs) / this.metersPerPx;
  }

  private worldToScreen(wx: number, ws: number): { sx: number; sy: number } {
    const w = this.viewCssW;
    const sx = w * 0.5 + (wx - this.viewCenterWx) / this.metersPerPx;
    const sy = this.trackSToScreenY(wrapTrackS(ws));
    return { sx, sy };
  }

  private screenToWorld(sx: number, sy: number): { wx: number; ws: number } {
    const w = this.viewCssW;
    const h = this.viewCssH;
    const wx = this.viewCenterWx + (sx - w * 0.5) * this.metersPerPx;
    const rawWs = this.viewCenterWs - (sy - h * 0.5) * this.metersPerPx;
    const ws = Math.max(0, Math.min(TRACK_LENGTH - 1, rawWs));
    return { wx, ws };
  }

  private drawMapLabel(
    ctx: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    textColor: string,
    borderColor?: string,
    placedRects?: MapLabelRect[],
    boundsW?: number,
    boundsH?: number,
    force = false
  ): boolean {
    if (!text) return false;
    ctx.save();
    ctx.font = MAP_LABEL_FONT;
    const padX = 6;
    const pillH = 20;
    const textW = Math.ceil(ctx.measureText(text).width);
    const pillW = textW + padX * 2;
    const maxW = boundsW ?? this.viewCssW;
    const maxH = boundsH ?? this.viewCssH;

    let rx = Math.round(x);
    if (rx + pillW > maxW - 4) {
      rx = Math.round(x - 18 - pillW);
    }
    rx = Math.max(4, Math.min(maxW - pillW - 4, rx));

    const baseY = Math.max(4, Math.min(maxH - pillH - 4, Math.round(y - pillH * 0.5)));
    let chosenY = baseY;

    if (placedRects) {
      const step = pillH + 3;
      const offsets = [0, -step, step, -step * 2, step * 2];
      let found = false;
      for (const dy of offsets) {
        const cy = Math.max(4, Math.min(maxH - pillH - 4, baseY + dy));
        const cand: MapLabelRect = { x: rx, y: cy, w: pillW, h: pillH };
        if (!placedRects.some((r) => rectsOverlap(r, cand, 2))) {
          chosenY = cy;
          found = true;
          break;
        }
      }
      if (!found && !force) {
        ctx.restore();
        return false;
      }
      placedRects.push({ x: rx, y: chosenY, w: pillW, h: pillH });
    }

    drawRoundedRectPath(ctx, rx + 0.5, chosenY + 0.5, pillW - 1, pillH - 1, 5);
    ctx.fillStyle = 'rgba(13, 21, 36, 0.92)';
    ctx.fill();
    ctx.strokeStyle = borderColor || 'rgba(110, 140, 190, 0.65)';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = textColor;
    ctx.fillText(text, rx + padX, chosenY + pillH * 0.5 + 0.5);
    ctx.restore();
    return true;
  }

  private startLoop(): void {
    this.stopLoop();
    const tick = (nowMs: number): void => {
      if (!this.modalOpen) return;
      this.drawMap(nowMs);
      this.rafId = window.requestAnimationFrame(tick);
    };
    this.rafId = window.requestAnimationFrame(tick);
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private drawMap(nowMs: number): void {
    const ctx = this.ctx;
    const { w, h, dpr } = this.syncCanvasSize();
    this.clampViewCenter();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const halfH = h * 0.5;
    const mpp = this.metersPerPx;
    const pendingLabels: PendingMapLabel[] = [];
    const placedRects: MapLabelRect[] = [];

    // 1. Dusk slate-navy map backdrop
    ctx.fillStyle = '#0b1220';
    ctx.fillRect(0, 0, w, h);

    const trackTopY = this.trackSToScreenY(TRACK_LENGTH);
    const trackBotY = this.trackSToScreenY(0);
    const clampedTopY = Math.max(0, trackTopY);
    const clampedBotY = Math.min(h, trackBotY);
    if (clampedBotY > clampedTopY) {
      ctx.fillStyle = '#101a2b';
      ctx.fillRect(0, clampedTopY, w, clampedBotY - clampedTopY);
    }

    // 2. Biome vertical bands strictly inside [0, TRACK_LENGTH] (no wrap/repeat)
    const sSpan = halfH * mpp;
    for (const b of BIOME_LABELS) {
      const yTop = this.trackSToScreenY(b.s + 300);
      const yBot = this.trackSToScreenY(b.s - 300);
      const yMin = Math.min(yTop, yBot);
      const bandH = Math.abs(yBot - yTop);
      if (yMin + bandH > -20 && yMin < h + 20) {
        ctx.fillStyle = b.bg;
        ctx.fillRect(0, yMin, w, bandH);
      }
    }

    // 3. Coordinate grid lines strictly inside [0, TRACK_LENGTH]
    const gridStep = mpp > 3.5 ? 200 : mpp > 1.4 ? 100 : 50;
    ctx.strokeStyle = 'rgba(130, 165, 215, 0.14)';
    ctx.lineWidth = 1;
    ctx.beginPath();

    const minWx = this.viewCenterWx - (w * 0.5) * mpp;
    const maxWx = this.viewCenterWx + (w * 0.5) * mpp;
    const startGx = Math.floor(minWx / gridStep) * gridStep;
    if (clampedBotY > clampedTopY) {
      for (let gx = startGx; gx <= maxWx; gx += gridStep) {
        const x = Math.round(w * 0.5 + (gx - this.viewCenterWx) / mpp) + 0.5;
        ctx.moveTo(x, clampedTopY);
        ctx.lineTo(x, clampedBotY);
      }
    }

    const visMinS = Math.max(0, Math.floor((this.viewCenterWs - sSpan) / gridStep) * gridStep);
    const visMaxS = Math.min(TRACK_LENGTH, this.viewCenterWs + sSpan + gridStep);
    for (let sVal = visMinS; sVal <= visMaxS; sVal += gridStep) {
      if (sVal < 0 || sVal > TRACK_LENGTH) continue;
      const y = Math.round(this.trackSToScreenY(sVal)) + 0.5;
      if (y >= 0 && y <= h) {
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
      }
    }
    ctx.stroke();

    // Top (2400m) & Bottom (0m) single-world boundary markers
    ctx.save();
    ctx.strokeStyle = 'rgba(130, 165, 215, 0.38)';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([5, 5]);
    ctx.font = 'bold 10px "Microsoft YaHei", "PingFang SC", system-ui, sans-serif';
    ctx.fillStyle = 'rgba(165, 192, 232, 0.72)';
    ctx.textAlign = 'left';
    if (trackTopY >= -2 && trackTopY <= h + 2) {
      const y = Math.round(trackTopY) + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
      ctx.textBaseline = 'bottom';
      ctx.fillText(getLang() === 'zh' ? `北界 · ${TRACK_LENGTH}m` : `NORTH · ${TRACK_LENGTH}m`, 8, Math.max(13, y - 3));
    }
    if (trackBotY >= -2 && trackBotY <= h + 2) {
      const y = Math.round(trackBotY) + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
      ctx.textBaseline = 'top';
      ctx.fillText(getLang() === 'zh' ? '南界 · 0m' : 'SOUTH · 0m', 8, Math.min(h - 13, y + 3));
    }
    ctx.restore();

    // 4. Highway Curve strictly within [0, TRACK_LENGTH] (single pass, no repeat)
    const sampleStep = Math.max(8, Math.min(20, mpp * 6));
    const roadStartS = Math.max(0, this.viewCenterWs - sSpan - 40);
    const roadEndS = Math.min(TRACK_LENGTH, this.viewCenterWs + sSpan + 40);
    const roadPts: Array<{ x: number; y: number }> = [];
    for (let s = roadStartS; s <= roadEndS; s += sampleStep) {
      const rx = roadX(s);
      const sx = w * 0.5 + (rx - this.viewCenterWx) / mpp;
      const sy = this.trackSToScreenY(s);
      roadPts.push({ x: sx, y: sy });
    }
    if (roadEndS >= roadStartS && (roadPts.length === 0 || roadEndS - (roadStartS + (roadPts.length - 1) * sampleStep) > 0.5)) {
      const rx = roadX(roadEndS);
      roadPts.push({
        x: w * 0.5 + (rx - this.viewCenterWx) / mpp,
        y: this.trackSToScreenY(roadEndS),
      });
    }

    if (roadPts.length > 1) {
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(56, 226, 255, 0.06)';
      ctx.lineWidth = Math.max(12, 84 / mpp);
      ctx.beginPath();
      roadPts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.stroke();

      ctx.strokeStyle = '#33425c';
      ctx.lineWidth = Math.max(5, 16 / mpp);
      ctx.beginPath();
      roadPts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.stroke();

      ctx.strokeStyle = 'rgba(255, 154, 61, 0.8)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      roadPts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.stroke();
      ctx.restore();
    }

    // Biome labels along road
    ctx.save();
    ctx.font = MAP_BIOME_FONT;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(10, 16, 28, 0.9)';
    ctx.lineWidth = 3;
    ctx.fillStyle = 'rgba(205, 220, 245, 0.85)';
    for (const b of BIOME_LABELS) {
      const p = this.worldToScreen(roadX(b.s) + 28, b.s);
      if (p.sx > -40 && p.sx < w + 40 && p.sy > 12 && p.sy < h - 12) {
        const text = getLang() === 'zh' ? b.zh : b.en;
        ctx.strokeText(text, p.sx, p.sy);
        ctx.fillText(text, p.sx, p.sy);
      }
    }
    ctx.restore();

    // 5. Resource nodes
    for (const node of this.snapshot.resourceNodes) {
      const p = this.worldToScreen(node.wx, node.ws);
      if (p.sx < -12 || p.sx > w + 12 || p.sy < -12 || p.sy > h + 12) continue;
      const color = node.color || (node.ready === false ? '#5a6b85' : '#5fe3a0');
      ctx.save();
      ctx.translate(p.sx, p.sy);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = color;
      ctx.fillRect(-3.5, -3.5, 7, 7);
      ctx.strokeStyle = '#0c1322';
      ctx.lineWidth = 1;
      ctx.strokeRect(-3.5, -3.5, 7, 7);
      ctx.restore();
    }

    // 6. Player's Building Centers & Named Buildings
    for (const b of this.snapshot.myBuildingCenters) {
      const p = this.worldToScreen(b.wx, b.ws);
      if (p.sx < -16 || p.sx > w + 16 || p.sy < -16 || p.sy > h + 16) continue;
      ctx.fillStyle = b.label ? '#ffb444' : '#78b4f8';
      ctx.fillRect(p.sx - 5, p.sy - 5, 10, 10);
      ctx.strokeStyle = '#f0f5fc';
      ctx.lineWidth = 1.4;
      ctx.strokeRect(p.sx - 5, p.sy - 5, 10, 10);
      if (b.label || b.count) {
        pendingLabels.push({
          text: b.label || `建筑(${b.count})`,
          x: p.sx + 9,
          y: p.sy,
          textColor: b.label ? '#ffd699' : '#c8e2ff',
          borderColor: b.label ? '#ffb444' : '#78b4f8',
          priority: b.label ? 65 : 30,
        });
      }
    }
    if (this.snapshot.namedBuildings) {
      for (const nb of this.snapshot.namedBuildings) {
        const p = this.worldToScreen(nb.gx + 0.5, wrapTrackS(nb.gz + 0.5));
        if (p.sx < -24 || p.sx > w + 24 || p.sy < -24 || p.sy > h + 24) continue;
        ctx.fillStyle = '#ffb444';
        ctx.fillRect(p.sx - 5, p.sy - 5, 10, 10);
        ctx.strokeStyle = '#0c1322';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(p.sx - 5, p.sy - 5, 10, 10);
        pendingLabels.push({
          text: nb.name,
          x: p.sx + 9,
          y: p.sy,
          textColor: '#ffe4b5',
          borderColor: '#ffb444',
          priority: 70,
        });
      }
    }

    // 7. Custom Map Markers
    for (const mk of this.snapshot.markers) {
      const p = this.worldToScreen(mk.wx, mk.ws);
      if (p.sx < -20 || p.sx > w + 20 || p.sy < -20 || p.sy > h + 20) continue;
      const color = mk.color || '#ff9a3d';
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(p.sx, p.sy - 4, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(p.sx - 3.5, p.sy - 1);
      ctx.lineTo(p.sx + 3.5, p.sy - 1);
      ctx.lineTo(p.sx, p.sy + 5);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#0c1322';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      pendingLabels.push({
        text: mk.name,
        x: p.sx + 9,
        y: p.sy - 2,
        textColor: '#f0f5fc',
        borderColor: color,
        priority: 60,
      });
    }

    // 8. Remote Players (always rendered live on the 2D map canvas!)
    for (const rp of this.snapshot.remotePlayers) {
      const p = this.worldToScreen(rp.wx, rp.ws);
      if (p.sx < -16 || p.sx > w + 16 || p.sy < -16 || p.sy > h + 16) continue;
      const color = '#38e2ff';
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(p.sx, p.sy, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#f0f5fc';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      pendingLabels.push({
        text: rp.name,
        x: p.sx + 9,
        y: p.sy,
        textColor: '#b5f3ff',
        borderColor: color,
        priority: 50,
      });
    }

    // 8b. AI Track & Open-World Bots (rendered live with rounded-square badges & tap-to-teleport support)
    for (const bot of this.snapshot.trackBots ?? []) {
      const p = this.worldToScreen(bot.wx, bot.ws);
      if (p.sx < -16 || p.sx > w + 16 || p.sy < -16 || p.sy > h + 16) continue;
      const color = bot.color || '#ffd166';
      const isSelectedBot =
        this.selectedEntityKind === 'bot' && this.selectedEntityId === bot.id;
      const half = isSelectedBot ? 5.5 : 4.5;
      drawRoundedRectPath(ctx, p.sx - half, p.sy - half, half * 2, half * 2, 2.5);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = isSelectedBot ? '#ffffff' : '#0c1322';
      ctx.lineWidth = isSelectedBot ? 2.0 : 1.5;
      ctx.stroke();

      pendingLabels.push({
        text: bot.name,
        x: p.sx + 9,
        y: p.sy,
        textColor: '#fff4cf',
        borderColor: color,
        priority: isSelectedBot ? 88 : 42,
        force: isSelectedBot,
      });
    }

    // 9. Intruders: Flashing crimson site icon + animated dashed vector to live position
    const pulse = 0.5 + 0.5 * Math.sin(nowMs * 0.009);
    const dashOff = -((nowMs * 0.04) % 16);
    for (const rec of this.snapshot.intruders) {
      const siteWx = rec.gx + 0.5;
      const siteWs = wrapTrackS(rec.gz + 0.5);
      const sp = this.worldToScreen(siteWx, siteWs);

      const hasLive =
        typeof rec.liveWx === 'number' &&
        Number.isFinite(rec.liveWx) &&
        typeof rec.liveWs === 'number' &&
        Number.isFinite(rec.liveWs);
      const lp = hasLive ? this.worldToScreen(rec.liveWx!, rec.liveWs!) : null;

      if (lp) {
        ctx.save();
        ctx.strokeStyle = `rgba(255, 107, 107, ${0.55 + pulse * 0.45})`;
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.lineDashOffset = dashOff;
        ctx.beginPath();
        ctx.moveTo(sp.sx, sp.sy);
        ctx.lineTo(lp.sx, lp.sy);
        ctx.stroke();
        ctx.restore();
      }

      if (sp.sx > -20 && sp.sx < w + 20 && sp.sy > -20 && sp.sy < h + 20) {
        ctx.save();
        ctx.fillStyle = `rgba(242, 92, 102, ${0.65 + pulse * 0.35})`;
        ctx.beginPath();
        ctx.moveTo(sp.sx, sp.sy - 8);
        ctx.lineTo(sp.sx + 7, sp.sy + 5);
        ctx.lineTo(sp.sx - 7, sp.sy + 5);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#f0f5fc';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.fillStyle = '#0c1322';
        ctx.font = 'bold 10px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('!', sp.sx, sp.sy + 0.5);
        ctx.restore();
      }

      if (lp && lp.sx > -24 && lp.sx < w + 24 && lp.sy > -24 && lp.sy < h + 24) {
        ctx.save();
        const r = 7 + pulse * 4;
        ctx.strokeStyle = rec.online ? '#ff6b6b' : '#ff9a3d';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(lp.sx, lp.sy, r, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = rec.online ? '#ff6b6b' : '#ff9a3d';
        ctx.beginPath();
        ctx.arc(lp.sx, lp.sy, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        pendingLabels.push({
          text: `! ${rec.intruderName}${rec.online ? '' : '(离线)'}`,
          x: lp.sx + 10,
          y: lp.sy - 2,
          textColor: '#ffb8be',
          borderColor: rec.online ? '#ff6b6b' : '#ff9a3d',
          priority: 90,
          force: true,
        });
      }
    }

    // 10. Active Navigation Route & Target Beacon
    const me = this.worldToScreen(this.snapshot.playerWx, this.snapshot.playerWs);
    const navTarget = this.snapshot.navTarget;
    if (navTarget) {
      const nt = this.worldToScreen(navTarget.wx, navTarget.ws);
      const navDashOff = -((nowMs * 0.055) % 16);

      ctx.save();
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(56, 226, 255, 0.22)';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(me.sx, me.sy);
      ctx.lineTo(nt.sx, nt.sy);
      ctx.stroke();

      const grad = ctx.createLinearGradient(me.sx, me.sy, nt.sx, nt.sy);
      grad.addColorStop(0, '#38e2ff');
      grad.addColorStop(1, '#ff9a3d');
      ctx.strokeStyle = grad;
      ctx.lineWidth = 2.4;
      ctx.setLineDash([9, 7]);
      ctx.lineDashOffset = navDashOff;
      ctx.beginPath();
      ctx.moveTo(me.sx, me.sy);
      ctx.lineTo(nt.sx, nt.sy);
      ctx.stroke();
      ctx.restore();

      if (nt.sx > -36 && nt.sx < w + 36 && nt.sy > -36 && nt.sy < h + 36) {
        ctx.save();
        const outerR = 9 + pulse * 6;
        ctx.strokeStyle = `rgba(255, 154, 61, ${0.45 + pulse * 0.45})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(nt.sx, nt.sy, outerR, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = '#38e2ff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(nt.sx, nt.sy, 5.5, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = '#ff9a3d';
        ctx.beginPath();
        ctx.arc(nt.sx, nt.sy, 2.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        pendingLabels.push({
          text: `${getLang() === 'zh' ? '导航' : 'NAV'}: ${navTarget.name}`,
          x: nt.sx + 12,
          y: nt.sy,
          textColor: '#ffe0b2',
          borderColor: '#38e2ff',
          priority: 100,
          force: true,
        });
      }
    }

    // 10b. Ongoing Multiplayer Co-op Relic Crystal Beacon
    const activeRelic = this.snapshot.activeRelic;
    if (activeRelic) {
      const rp = this.worldToScreen(activeRelic.wx, activeRelic.ws);
      const relicPulse = (nowMs * 0.0016) % 1;
      const hpPct =
        activeRelic.relicMaxHp > 0
          ? Math.max(0, Math.min(100, Math.round((activeRelic.relicHp / activeRelic.relicMaxHp) * 100)))
          : 100;

      ctx.save();
      ctx.strokeStyle = `rgba(56, 226, 255, ${(1 - relicPulse) * 0.72})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(rp.sx, rp.sy, 8 + relicPulse * 22, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = 'rgba(56, 226, 255, 0.16)';
      ctx.beginPath();
      ctx.arc(rp.sx, rp.sy, 14, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#38e2ff';
      ctx.strokeStyle = '#f0f5fc';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(rp.sx, rp.sy - 9);
      ctx.lineTo(rp.sx + 7, rp.sy);
      ctx.lineTo(rp.sx, rp.sy + 9);
      ctx.lineTo(rp.sx - 7, rp.sy);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      pendingLabels.push({
        text: `联机遗迹 W${activeRelic.wave} · ${activeRelic.coopCount}人 (${hpPct}%)`,
        x: rp.sx + 13,
        y: rp.sy - 2,
        textColor: '#b5f3ff',
        borderColor: '#38e2ff',
        priority: 105,
        force: true,
      });
    }

    // 10c. Permanent 3D Victoria Arcade (维多利亚娱乐城) Landmark Beacon
    const arcade = this.snapshot.arcadeCity;
    if (arcade) {
      const ap = this.worldToScreen(arcade.wx, arcade.ws);
      if (ap.sx > -40 && ap.sx < w + 40 && ap.sy > -40 && ap.sy < h + 40) {
        const arcPulse = (nowMs * 0.0014) % 1;
        ctx.save();
        ctx.strokeStyle = `rgba(255, 154, 61, ${(1 - arcPulse) * 0.65})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(ap.sx, ap.sy, 8 + arcPulse * 18, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = 'rgba(255, 154, 61, 0.2)';
        ctx.beginPath();
        ctx.arc(ap.sx, ap.sy, 12, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#ff9a3d';
        ctx.strokeStyle = '#38e2ff';
        ctx.lineWidth = 1.8;
        ctx.fillRect(ap.sx - 6, ap.sy - 6, 12, 12);
        ctx.strokeRect(ap.sx - 6, ap.sy - 6, 12, 12);
        ctx.fillStyle = '#f0f5fc';
        ctx.fillRect(ap.sx - 2, ap.sy - 2, 4, 4);
        ctx.restore();

        const isZh = getLang() === 'zh';
        pendingLabels.push({
          text: isZh ? arcade.labelZh || '维多利亚娱乐城' : arcade.labelEn || 'Victoria Arcade',
          x: ap.sx + 12,
          y: ap.sy,
          textColor: '#ffe0b2',
          borderColor: '#ff9a3d',
          priority: 98,
          force: true,
        });
      }
    }

    // 11. Selected Target Crosshair (tracks live bot/player movement when snapped to an entity!)
    const selTarget = this.resolveSelectedTarget();
    if (selTarget) {
      const sel = this.worldToScreen(selTarget.wx, selTarget.ws);
      ctx.save();
      ctx.strokeStyle = selTarget.entityName ? '#ffd166' : '#ff9a3d';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(sel.sx, sel.sy, selTarget.entityName ? 10 : 8, 0, Math.PI * 2);
      ctx.moveTo(sel.sx - 14, sel.sy);
      ctx.lineTo(sel.sx + 14, sel.sy);
      ctx.moveTo(sel.sx, sel.sy - 14);
      ctx.lineTo(sel.sx, sel.sy + 14);
      ctx.stroke();
      ctx.restore();
    }

    // 12. Local Player Heading Arrow
    ctx.save();
    ctx.translate(me.sx, me.sy);
    ctx.rotate(-this.snapshot.playerYaw);
    ctx.fillStyle = '#ff9a3d';
    ctx.beginPath();
    ctx.moveTo(0, -10);
    ctx.lineTo(7, 8);
    ctx.lineTo(0, 4);
    ctx.lineTo(-7, 8);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#f0f5fc';
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.restore();

    // 13. Decluttered High-Contrast Pill Labels
    pendingLabels.sort((a, b) => b.priority - a.priority);
    for (const item of pendingLabels) {
      this.drawMapLabel(
        ctx,
        item.text,
        item.x,
        item.y,
        item.textColor,
        item.borderColor,
        placedRects,
        w,
        h,
        item.force
      );
    }
  }

  private computePanelSignature(): string {
    const selSig =
      this.selectedWx !== null && this.selectedWs !== null
        ? `${Math.round(this.selectedWx)},${Math.round(this.selectedWs)}`
        : 'none';
    const r = this.snapshot.activeRelic;
    const relicSig = r
      ? `${r.runId}:${r.wave}:${r.coopCount}:${r.isLocalJoined ? 1 : 0}`
      : 'none';
    const arc = this.snapshot.arcadeCity;
    const arcSig = arc ? `${Math.round(arc.wx)},${Math.round(arc.ws)}:${getLang()}` : 'none';

    if (this.activeTab === 'markers') {
      return (
        `m|${getLang()}|${this.markerFormOpen ? 1 : 0}:${this.markerFormTarget}|${selSig}|${relicSig}|${arcSig}|` +
        this.snapshot.markers
          .map((m) => `${m.id}:${m.name}:${m.color}:${Math.round(m.wx)},${Math.round(m.ws)}`)
          .join(';')
      );
    }
    if (this.activeTab === 'buildings') {
      const nbSig = (this.snapshot.namedBuildings ?? [])
        .map((b) => `${b.id}:${b.name}:${b.gx},${b.gz}`)
        .join(';');
      const cSig = this.snapshot.myBuildingCenters
        .map((c) => `${Math.round(c.wx)},${Math.round(c.ws)}:${c.count ?? 0}:${c.label ?? ''}`)
        .join(';');
      return `b|${getLang()}|${this.buildingFormOpen ? 1 : 0}:${this.buildingFormTarget}|${this.namingClusterKey ?? ''}|${selSig}|${nbSig}||${cSig}`;
    }
    if (this.activeTab === 'bots') {
      const botsSig = [...(this.snapshot.trackBots ?? [])]
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((b) => `${b.id}:${b.name}:${b.deliveryRole ?? ''}:${b.botPersonality ?? ''}`)
        .join(';');
      return `bots|${getLang()}|${this.selectedEntityId ?? ''}|${botsSig}`;
    }
    return (
      `i|${getLang()}|${this.snapshot.teleportCards}|` +
      this.snapshot.intruders
        .map((rec) => {
          const hasLive =
            typeof rec.liveWx === 'number' &&
            Number.isFinite(rec.liveWx) &&
            typeof rec.liveWs === 'number' &&
            Number.isFinite(rec.liveWs);
          return `${rec.id}:${rec.buildingName ?? ''}:${rec.online ? 1 : 0}:${hasLive ? 1 : 0}`;
        })
        .join(';')
    );
  }

  private renderPanel(force: boolean): void {
    const sig = this.computePanelSignature();
    if (!force && sig === this.panelSig) return;
    if (!force && (this.panelPointerActive || this.isPanelInputFocused())) {
      this.panelRenderDeferred = true;
      return;
    }
    this.panelRenderDeferred = false;
    this.panelSig = sig;
    const prevScroll = this.panelBodyEl.scrollTop;
    this.intruderPosEls.clear();
    this.botMetaEls.clear();
    this.relicMetaEl = null;
    this.panelBodyEl.textContent = '';

    if (this.activeTab === 'markers') {
      this.renderMarkersTab();
    } else if (this.activeTab === 'buildings') {
      this.renderBuildingsTab();
    } else if (this.activeTab === 'bots') {
      this.renderBotsTab();
    } else {
      this.renderIntrudersTab();
    }
    if (!force) {
      this.panelBodyEl.scrollTop = prevScroll;
    }
  }

  private formatBotMetaText(bot: WorldMapRemotePlayer, isZh: boolean): string {
    const rx = Math.round(bot.wx);
    const rz = Math.round(wrapTrackS(bot.ws));
    const dist = bot.distM !== undefined ? `${bot.distM}m` : '';
    const modeTag = bot.onFoot
      ? isZh
        ? '步行建造'
        : 'On foot'
      : `${Math.round(bot.speedKmh ?? 0)} km/h`;
    return [modeTag, dist, `(${rx}, ${rz})`].filter(Boolean).join(' · ');
  }

  private getBotRoleTag(bot: WorldMapRemotePlayer, isZh: boolean): string {
    if (bot.deliveryRole === 'meituan') return isZh ? '外卖' : 'DELIVERY';
    if (bot.deliveryRole === 'eleme') return isZh ? '外卖' : 'DELIVERY';
    if (bot.botPersonality === 'builder') return isZh ? '基建' : 'BUILDER';
    if (bot.botPersonality === 'violent') return isZh ? '狂野' : 'WILD';
    if (bot.botPersonality === 'kind') return isZh ? '善良' : 'KIND';
    if (bot.botPersonality === 'timid') return isZh ? '胆小' : 'SHY';
    return 'AI';
  }

  private renderBotsTab(): void {
    const isZh = getLang() === 'zh';
    const bots = [...(this.snapshot.trackBots ?? [])].sort((a, b) => a.id.localeCompare(b.id));
    if (bots.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'vm-map-empty';
      empty.textContent = isZh
        ? '当前暂无可追踪的机器人。'
        : 'No AI bots currently active.';
      this.panelBodyEl.appendChild(empty);
      return;
    }

    const hint = document.createElement('div');
    hint.className = 'vm-map-section-title';
    hint.textContent = isZh
      ? `在线机器人 (${bots.length}) · 点击地图图标或下方按钮即可传送`
      : `AI Bots (${bots.length}) · Tap map icon or TP below`;
    this.panelBodyEl.appendChild(hint);

    for (const bot of bots) {
      const row = document.createElement('div');
      row.className = 'vm-map-item';
      row.dataset.botId = bot.id;
      if (this.selectedEntityKind === 'bot' && this.selectedEntityId === bot.id) {
        row.classList.add('is-selected');
      }

      const top = document.createElement('div');
      top.className = 'vm-map-item-top';

      const nameWrap = document.createElement('div');
      nameWrap.className = 'vm-map-item-name';
      nameWrap.style.display = 'inline-flex';
      nameWrap.style.alignItems = 'center';
      nameWrap.style.gap = '6px';

      const dot = document.createElement('span');
      dot.style.cssText = `display:inline-block;width:9px;height:9px;border-radius:2.5px;background:${bot.color || '#ffd166'};border:1px solid rgba(12,19,34,0.85);flex-shrink:0;`;

      const nameText = document.createElement('span');
      nameText.textContent = bot.name;

      const badge = document.createElement('span');
      badge.className = 'vm-map-item-tag';
      badge.style.cssText = `font-size:10px;padding:2px 6px;border-radius:6px;background:rgba(255,255,255,0.08);color:${bot.color || '#ffd166'};font-weight:700;`;
      badge.textContent = this.getBotRoleTag(bot, isZh);

      nameWrap.append(dot, nameText, badge);
      top.appendChild(nameWrap);

      const meta = document.createElement('div');
      meta.className = 'vm-map-item-meta';
      meta.textContent = this.formatBotMetaText(bot, isZh);
      this.botMetaEls.set(bot.id, meta);

      const actions = document.createElement('div');
      actions.className = 'vm-map-item-actions';

      const locBtn = document.createElement('button');
      locBtn.type = 'button';
      locBtn.className = 'vm-home-btn vm-home-btn-resume vm-map-item-btn';
      setIconLabel(locBtn, 'target', isZh ? '定位' : 'Locate');
      locBtn.addEventListener('click', () => {
        const live = (this.snapshot.trackBots ?? []).find((item) => item.id === bot.id) ?? bot;
        this.focusEntity(live, 'bot');
      });

      const navBtn = document.createElement('button');
      navBtn.type = 'button';
      navBtn.className = 'vm-home-btn vm-home-btn-public vm-map-item-btn';
      setIconLabel(navBtn, 'compass', isZh ? '导航' : 'Nav');
      navBtn.addEventListener('click', () => {
        const live = (this.snapshot.trackBots ?? []).find((item) => item.id === bot.id) ?? bot;
        this.cb.onNavigateTo?.(live.wx, wrapTrackS(live.ws), live.name);
        this.close();
      });

      const tpBtn = document.createElement('button');
      tpBtn.type = 'button';
      tpBtn.className = 'vm-home-btn vm-home-btn-primary vm-map-item-btn';
      tpBtn.dataset.mapAction = 'teleport-bot';
      setIconLabel(tpBtn, 'teleport', isZh ? '传送' : 'TP');
      tpBtn.addEventListener('click', () => {
        const live = (this.snapshot.trackBots ?? []).find((item) => item.id === bot.id) ?? bot;
        void this.cb.onTeleportTo(live.wx, wrapTrackS(live.ws), live.name, false, undefined, true);
        this.close();
      });

      actions.append(locBtn, navBtn, tpBtn);
      row.append(top, meta, actions);
      this.panelBodyEl.appendChild(row);
    }
  }

  private updatePanelLiveText(): void {
    const isZh = getLang() === 'zh';
    if (this.activeTab === 'bots') {
      for (const bot of this.snapshot.trackBots ?? []) {
        const el = this.botMetaEls.get(bot.id);
        if (!el) continue;
        el.textContent = this.formatBotMetaText(bot, isZh);
      }
      return;
    }

    if (this.activeTab === 'intruders') {
      for (const rec of this.snapshot.intruders) {
        const el = this.intruderPosEls.get(rec.id);
        if (!el) continue;
        const hasLive =
          typeof rec.liveWx === 'number' &&
          Number.isFinite(rec.liveWx) &&
          typeof rec.liveWs === 'number' &&
          Number.isFinite(rec.liveWs);
        const targetWx = hasLive ? rec.liveWx! : rec.gx + 0.5;
        const targetWs = hasLive ? wrapTrackS(rec.liveWs!) : wrapTrackS(rec.gz + 0.5);
        el.textContent = hasLive
          ? `实时位置 (${Math.round(targetWx)}, ${Math.round(targetWs)})`
          : `现场位置 (${Math.round(targetWx)}, ${Math.round(targetWs)})`;
      }
      return;
    }

    if (this.activeTab === 'markers' && this.relicMetaEl && this.snapshot.activeRelic) {
      const r = this.snapshot.activeRelic;
      const hpPct =
        r.relicMaxHp > 0
          ? Math.max(0, Math.min(100, Math.round((r.relicHp / r.relicMaxHp) * 100)))
          : 100;
      this.relicMetaEl.textContent = `${r.coopCount}人协防 · 血量 ${hpPct}% · (${Math.round(r.wx)}, ${Math.round(r.ws)})`;
    }
  }

  private resolveIntruderTarget(
    recId: string,
    fallbackWx: number,
    fallbackWs: number
  ): { wx: number; ws: number } {
    const rec = this.snapshot.intruders.find((r) => r.id === recId);
    if (!rec) return { wx: fallbackWx, ws: fallbackWs };
    const hasLive =
      typeof rec.liveWx === 'number' &&
      Number.isFinite(rec.liveWx) &&
      typeof rec.liveWs === 'number' &&
      Number.isFinite(rec.liveWs);
    return {
      wx: hasLive ? rec.liveWx! : rec.gx + 0.5,
      ws: hasLive ? wrapTrackS(rec.liveWs!) : wrapTrackS(rec.gz + 0.5),
    };
  }

  private createPlaceItemCard(opts: {
    title: string;
    icon?: PixelIconId;
    coords: string;
    dotColor?: string;
    titleAccent?: 'gold' | 'default';
    onTeleport: () => void;
    onNavigate: () => void;
    onLocate: () => void;
    onDelete: () => void;
  }): HTMLDivElement {
    const isZh = getLang() === 'zh';
    const card = document.createElement('div');
    card.className = 'vm-map-item';

    const head = document.createElement('div');
    head.className = 'vm-map-item-head';

    const left = document.createElement('div');
    left.className = 'vm-map-item-left';

    if (opts.dotColor) {
      const dot = document.createElement('span');
      dot.className = 'vm-map-item-dot';
      dot.style.background = opts.dotColor;
      left.appendChild(dot);
    }

    const title = document.createElement('span');
    title.className =
      opts.titleAccent === 'gold' ? 'vm-map-item-title is-gold' : 'vm-map-item-title';
    if (opts.icon) {
      setIconLabel(title, opts.icon, opts.title);
    } else {
      title.textContent = opts.title;
    }
    left.appendChild(title);

    const coord = document.createElement('span');
    coord.className = 'vm-map-item-coord';
    coord.textContent = opts.coords;

    head.append(left, coord);

    const actions = document.createElement('div');
    actions.className = 'vm-map-item-actions';

    const tpBtn = document.createElement('button');
    tpBtn.type = 'button';
    tpBtn.className = 'vm-home-btn vm-home-btn-primary vm-map-act-primary';
    setIconLabel(tpBtn, 'teleport', isZh ? '传送' : 'TP');
    tpBtn.addEventListener('click', opts.onTeleport);

    const navBtn = document.createElement('button');
    navBtn.type = 'button';
    navBtn.className = 'vm-home-btn vm-home-btn-public vm-map-act-secondary';
    setIconLabel(navBtn, 'compass', isZh ? '导航' : 'NAV');
    navBtn.addEventListener('click', opts.onNavigate);

    const locBtn = document.createElement('button');
    locBtn.type = 'button';
    locBtn.className = 'vm-home-btn vm-home-btn-resume vm-map-icon-btn';
    setIconOnly(locBtn, 'pin');
    locBtn.title = isZh ? '在地图定位' : 'Locate on map';
    locBtn.setAttribute('aria-label', locBtn.title);
    locBtn.addEventListener('click', opts.onLocate);

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'vm-home-btn vm-home-btn-resume vm-map-icon-btn is-danger';
    delBtn.textContent = '✕';
    delBtn.title = isZh ? '删除' : 'Delete';
    delBtn.setAttribute('aria-label', delBtn.title);
    delBtn.addEventListener('click', opts.onDelete);

    actions.append(tpBtn, navBtn, locBtn, delBtn);
    card.append(head, actions);
    return card;
  }

  private renderMarkersTab(): void {
    const isZh = getLang() === 'zh';

    // 1. Active Co-op Relic Compact Shortcut (only when live)
    const activeRelic = this.snapshot.activeRelic;
    if (activeRelic) {
      const hpPct =
        activeRelic.relicMaxHp > 0
          ? Math.max(0, Math.min(100, Math.round((activeRelic.relicHp / activeRelic.relicMaxHp) * 100)))
          : 100;
      const card = document.createElement('div');
      card.className = 'vm-map-shortcut is-relic';

      const info = document.createElement('div');
      info.className = 'vm-map-shortcut-info';

      const title = document.createElement('div');
      title.className = 'vm-map-shortcut-title';
      setIconLabel(title, 'temple', `联机遗迹 W${activeRelic.wave}`);

      const meta = document.createElement('div');
      meta.className = 'vm-map-shortcut-meta';
      meta.textContent = `${activeRelic.coopCount}人协防 · 血量 ${hpPct}% · (${Math.round(activeRelic.wx)}, ${Math.round(activeRelic.ws)})`;
      this.relicMetaEl = meta;

      info.append(title, meta);

      const actions = document.createElement('div');
      actions.className = 'vm-map-shortcut-actions';

      if (!activeRelic.isLocalJoined && this.cb.onJoinCoopRelic) {
        const joinBtn = document.createElement('button');
        joinBtn.type = 'button';
        joinBtn.className = 'vm-home-btn vm-home-btn-primary vm-map-shortcut-btn';
        setIconLabel(joinBtn, 'flag', isZh ? '协防' : 'JOIN');
        joinBtn.addEventListener('click', () => {
          this.cb.onJoinCoopRelic?.();
        });
        actions.appendChild(joinBtn);
      } else {
        const navBtn = document.createElement('button');
        navBtn.type = 'button';
        navBtn.className = 'vm-home-btn vm-home-btn-public vm-map-shortcut-btn';
        setIconLabel(navBtn, 'compass', isZh ? '导航' : 'NAV');
        navBtn.addEventListener('click', () => {
          this.cb.onNavigateTo?.(activeRelic.wx, activeRelic.ws, `联机遗迹 W${activeRelic.wave}`);
        });
        actions.appendChild(navBtn);
      }

      const locBtn = document.createElement('button');
      locBtn.type = 'button';
      locBtn.className = 'vm-home-btn vm-home-btn-resume vm-map-icon-btn';
      setIconOnly(locBtn, 'pin');
      locBtn.title = isZh ? '定位' : 'Locate';
      locBtn.setAttribute('aria-label', locBtn.title);
      locBtn.addEventListener('click', () => {
        this.focusPoint(activeRelic.wx, activeRelic.ws, true);
      });
      actions.appendChild(locBtn);

      card.append(info, actions);
      this.panelBodyEl.appendChild(card);
    }

    // 2. Victoria Arcade Compact 1-Row Landmark Shortcut (2 buttons max: 传送 & 进入)
    const arcade = this.snapshot.arcadeCity;
    if (arcade) {
      const arcadeLabel = isZh
        ? arcade.labelZh || '维多利亚娱乐城'
        : arcade.labelEn || 'Victoria Arcade';
      const card = document.createElement('div');
      card.className = 'vm-map-shortcut is-arcade';
      card.dataset.mapLandmark = 'arcade-city';

      const title = document.createElement('div');
      title.className = 'vm-map-shortcut-title';
      setIconLabel(title, 'arcade', arcadeLabel);

      const actions = document.createElement('div');
      actions.className = 'vm-map-shortcut-actions';

      const tpBtn = document.createElement('button');
      tpBtn.type = 'button';
      tpBtn.className = 'vm-home-btn vm-home-btn-primary vm-map-shortcut-btn';
      tpBtn.dataset.mapAction = 'teleport-arcade';
      setIconLabel(tpBtn, 'teleport', isZh ? '传送' : 'TP');
      tpBtn.addEventListener('click', () => {
        void this.cb.onTeleportTo(arcade.entranceWx, arcade.entranceWs, arcadeLabel, false);
        this.close();
      });
      actions.appendChild(tpBtn);

      if (this.cb.onOpenArcadeCity) {
        const enterBtn = document.createElement('button');
        enterBtn.type = 'button';
        enterBtn.className = 'vm-home-btn vm-home-btn-public vm-map-shortcut-btn';
        enterBtn.dataset.mapAction = 'enter-arcade';
        setIconLabel(enterBtn, 'arcade', isZh ? '进入' : 'ENTER');
        enterBtn.addEventListener('click', () => {
          this.close();
          this.cb.onOpenArcadeCity?.();
        });
        actions.appendChild(enterBtn);
      }

      card.append(title, actions);
      this.panelBodyEl.appendChild(card);
    }

    // 3. Collapsed "+ 标记当前位置" trigger OR compact expandable form
    const hasSelected = this.selectedWx !== null && this.selectedWs !== null;
    if (!this.markerFormOpen) {
      const addRow = document.createElement('div');
      addRow.className = 'vm-map-add-row';

      const addCurTrigger = document.createElement('button');
      addCurTrigger.type = 'button';
      addCurTrigger.className = 'vm-home-btn vm-map-add-trigger';
      setIconLabel(addCurTrigger, 'pushpin', isZh ? '标记当前位置' : 'Pin Current Location');
      addCurTrigger.addEventListener('click', () => {
        this.markerFormTarget = 'current';
        this.markerFormOpen = true;
        this.renderPanel(true);
      });
      addRow.appendChild(addCurTrigger);

      if (hasSelected) {
        const addSelTrigger = document.createElement('button');
        addSelTrigger.type = 'button';
        addSelTrigger.className = 'vm-home-btn vm-home-btn-public vm-map-add-sel-trigger';
        addSelTrigger.textContent = isZh ? '+ 选点' : '+ Pin';
        addSelTrigger.title = isZh
          ? `标记地图选点 (${Math.round(this.selectedWx!)}, ${Math.round(this.selectedWs!)})`
          : 'Pin selected map point';
        addSelTrigger.addEventListener('click', () => {
          this.markerFormTarget = 'selected';
          this.markerFormOpen = true;
          this.renderPanel(true);
        });
        addRow.appendChild(addSelTrigger);
      }

      this.panelBodyEl.appendChild(addRow);
    } else {
      const useSelected = this.markerFormTarget === 'selected' && hasSelected;
      const form = document.createElement('div');
      form.className = 'vm-map-add-form';

      const inputRow = document.createElement('div');
      inputRow.className = 'vm-map-add-input-row';

      const nameInput = document.createElement('input');
      nameInput.type = 'text';
      nameInput.className = 'vm-home-input vm-map-add-input';
      nameInput.maxLength = 24;
      nameInput.placeholder = isZh ? '名称（可留空自动命名）' : 'Label (optional)';
      nameInput.value = this.markerNameDraft;
      nameInput.addEventListener('input', () => {
        this.markerNameDraft = nameInput.value;
      });

      const commitMarker = (): void => {
        const wx = useSelected ? this.selectedWx! : this.snapshot.playerWx;
        const ws = useSelected ? this.selectedWs! : wrapTrackS(this.snapshot.playerWs);
        const wy = this.snapshot.playerWy ?? 0;
        const fallback = useSelected
          ? `点位 (${Math.round(wx)}, ${Math.round(ws)})`
          : `据点 (${Math.round(wx)}, ${Math.round(ws)})`;
        const name = this.markerNameDraft.trim() || fallback;
        this.markerNameDraft = '';
        this.markerFormOpen = false;
        void this.cb.onAddMarker(name, wx, wy, ws, this.markerColorDraft);
        this.renderPanel(true);
      };

      nameInput.addEventListener('keydown', (e: KeyboardEvent) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          commitMarker();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          this.markerFormOpen = false;
          this.renderPanel(true);
        }
      });

      inputRow.appendChild(nameInput);

      if (hasSelected) {
        const targetChip = document.createElement('button');
        targetChip.type = 'button';
        targetChip.className = 'vm-home-recent-chip vm-map-target-chip';
        targetChip.textContent = useSelected ? '选点' : '当前';
        targetChip.title = isZh ? '点击切换 当前位置 / 地图选点' : 'Toggle current / selected point';
        targetChip.addEventListener('click', () => {
          this.markerFormTarget = useSelected ? 'current' : 'selected';
          this.renderPanel(true);
        });
        inputRow.appendChild(targetChip);
      }

      const footerRow = document.createElement('div');
      footerRow.className = 'vm-map-add-footer';

      const colorDots = document.createElement('div');
      colorDots.className = 'vm-map-swatches';
      const dotEls: HTMLButtonElement[] = [];

      for (const hex of MARKER_PRESET_COLORS) {
        const sw = document.createElement('button');
        sw.type = 'button';
        sw.className = 'vm-map-swatch';
        sw.style.background = hex;
        sw.setAttribute('aria-label', hex);
        if (this.markerColorDraft === hex) sw.classList.add('is-selected');
        sw.addEventListener('click', () => {
          this.markerColorDraft = hex;
          for (const d of dotEls) {
            d.classList.toggle('is-selected', d === sw);
          }
        });
        dotEls.push(sw);
        colorDots.appendChild(sw);
      }

      const btnGroup = document.createElement('div');
      btnGroup.className = 'vm-map-add-btns';

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'vm-home-btn vm-home-btn-resume vm-map-form-btn';
      cancelBtn.textContent = isZh ? '取消' : 'Cancel';
      cancelBtn.addEventListener('click', () => {
        this.markerFormOpen = false;
        this.renderPanel(true);
      });

      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'vm-home-btn vm-home-btn-primary vm-map-form-btn';
      saveBtn.textContent = isZh ? '保存' : 'Save';
      saveBtn.addEventListener('click', commitMarker);

      btnGroup.append(cancelBtn, saveBtn);
      footerRow.append(colorDots, btnGroup);
      form.append(inputRow, footerRow);
      this.panelBodyEl.appendChild(form);

      window.requestAnimationFrame(() => {
        if (this.modalOpen && this.markerFormOpen) nameInput.focus();
      });
    }

    // 4. Saved markers list
    if (this.snapshot.markers.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'vm-home-lobby-empty vm-map-empty';
      empty.textContent = isZh
        ? '暂无标记，点上方「+ 标记当前位置」即可收藏常用坐标'
        : 'No saved pins yet. Tap "+ Pin Current Location" above.';
      this.panelBodyEl.appendChild(empty);
      return;
    }

    for (const mk of this.snapshot.markers) {
      const card = this.createPlaceItemCard({
        title: mk.name,
        coords: `(${Math.round(mk.wx)}, ${Math.round(wrapTrackS(mk.ws))})`,
        dotColor: mk.color || '#ff9a3d',
        onTeleport: () => {
          void this.cb.onTeleportTo(mk.wx, wrapTrackS(mk.ws), mk.name, false);
          this.close();
        },
        onNavigate: () => {
          this.cb.onNavigateTo?.(mk.wx, wrapTrackS(mk.ws), mk.name);
          this.close();
        },
        onLocate: () => this.focusPoint(mk.wx, mk.ws, true),
        onDelete: () => {
          void this.cb.onDeleteMarker(mk.id);
        },
      });
      this.panelBodyEl.appendChild(card);
    }
  }

  private renderBuildingsTab(): void {
    const isZh = getLang() === 'zh';
    const hasSelected = this.selectedWx !== null && this.selectedWs !== null;

    // 1. Collapsed "+ 命名当前建筑" button OR compact inline form
    if (!this.buildingFormOpen) {
      const addRow = document.createElement('div');
      addRow.className = 'vm-map-add-row';

      const trigger = document.createElement('button');
      trigger.type = 'button';
      trigger.className = 'vm-home-btn vm-map-add-trigger';
      trigger.textContent = isZh ? '+ 命名当前建筑' : '+ Name Current Building';
      trigger.addEventListener('click', () => {
        this.buildingFormTarget = 'current';
        this.buildingFormOpen = true;
        this.namingClusterKey = null;
        this.renderPanel(true);
      });
      addRow.appendChild(trigger);

      if (hasSelected) {
        const selTrigger = document.createElement('button');
        selTrigger.type = 'button';
        selTrigger.className = 'vm-home-btn vm-home-btn-public vm-map-add-sel-trigger';
        selTrigger.textContent = isZh ? '+ 选点' : '+ Point';
        selTrigger.addEventListener('click', () => {
          this.buildingFormTarget = 'selected';
          this.buildingFormOpen = true;
          this.namingClusterKey = null;
          this.renderPanel(true);
        });
        addRow.appendChild(selTrigger);
      }

      this.panelBodyEl.appendChild(addRow);
    } else {
      const useSelected = this.buildingFormTarget === 'selected' && hasSelected;
      const form = document.createElement('div');
      form.className = 'vm-map-add-form';

      const inputRow = document.createElement('div');
      inputRow.className = 'vm-map-add-input-row';

      const nameInput = document.createElement('input');
      nameInput.type = 'text';
      nameInput.className = 'vm-home-input vm-map-add-input';
      nameInput.maxLength = 20;
      nameInput.placeholder = isZh ? '建筑名称（如：海景车库）' : 'Building name';
      nameInput.value = this.buildingNameDraft;
      nameInput.addEventListener('input', () => {
        this.buildingNameDraft = nameInput.value;
      });

      const commitBuilding = (): void => {
        const clean = this.buildingNameDraft.trim();
        if (!clean) {
          this.cb.onToast?.('请先输入建筑名称', 'gold');
          nameInput.focus();
          return;
        }
        const wx = useSelected ? this.selectedWx! : this.snapshot.playerWx;
        const ws = useSelected ? this.selectedWs! : wrapTrackS(this.snapshot.playerWs);
        this.buildingNameDraft = '';
        this.buildingFormOpen = false;
        void this.cb.onNameBuilding?.(
          clean,
          Math.floor(wx),
          Math.floor(this.snapshot.playerWy ?? 0),
          Math.floor(wrapTrackS(ws))
        );
        this.renderPanel(true);
      };

      nameInput.addEventListener('keydown', (e: KeyboardEvent) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          commitBuilding();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          this.buildingFormOpen = false;
          this.renderPanel(true);
        }
      });

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'vm-home-btn vm-home-btn-resume vm-map-form-btn';
      cancelBtn.textContent = isZh ? '取消' : 'Cancel';
      cancelBtn.addEventListener('click', () => {
        this.buildingFormOpen = false;
        this.renderPanel(true);
      });

      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'vm-home-btn vm-home-btn-primary vm-map-form-btn';
      saveBtn.textContent = isZh ? '保存' : 'Save';
      saveBtn.addEventListener('click', commitBuilding);

      inputRow.append(nameInput, cancelBtn, saveBtn);
      form.appendChild(inputRow);
      this.panelBodyEl.appendChild(form);

      window.requestAnimationFrame(() => {
        if (this.modalOpen && this.buildingFormOpen) nameInput.focus();
      });
    }

    // 2. Named buildings
    const named = this.snapshot.namedBuildings ?? [];
    for (const nb of named) {
      const card = this.createPlaceItemCard({
        icon: 'home',
        title: nb.name,
        coords: `(${nb.gx}, ${nb.gz})`,
        titleAccent: 'gold',
        onTeleport: () => {
          void this.cb.onTeleportTo(nb.gx + 0.5, wrapTrackS(nb.gz + 0.5), nb.name, false);
          this.close();
        },
        onNavigate: () => {
          this.cb.onNavigateTo?.(nb.gx + 0.5, wrapTrackS(nb.gz + 0.5), nb.name);
          this.close();
        },
        onLocate: () => this.focusPoint(nb.gx + 0.5, nb.gz + 0.5, true),
        onDelete: () => {
          void this.cb.onDeleteNamedBuilding?.(nb.id);
        },
      });
      this.panelBodyEl.appendChild(card);
    }

    // 3. Unnamed detected building clusters (collapsed inline rename — no permanent input wall!)
    const unnamedClusters = this.snapshot.myBuildingCenters.filter((c) => !c.label);
    for (const c of unnamedClusters) {
      const key = `${Math.floor(c.wx)},${Math.floor(wrapTrackS(c.ws))}`;
      const isNaming = this.namingClusterKey === key;

      const card = document.createElement('div');
      card.className = 'vm-map-item is-unnamed';

      const head = document.createElement('div');
      head.className = 'vm-map-item-head';

      const title = document.createElement('span');
      title.className = 'vm-map-item-title';
      title.textContent = isZh
        ? `未命名建筑 · ${c.count ?? 1}块`
        : `Building · ${c.count ?? 1} blk`;

      const coord = document.createElement('span');
      coord.className = 'vm-map-item-coord';
      coord.textContent = `(${Math.round(c.wx)}, ${Math.round(wrapTrackS(c.ws))})`;

      head.append(title, coord);
      card.appendChild(head);

      if (isNaming) {
        const row = document.createElement('div');
        row.className = 'vm-map-add-input-row';

        const quickInput = document.createElement('input');
        quickInput.type = 'text';
        quickInput.className = 'vm-home-input vm-map-add-input';
        quickInput.maxLength = 20;
        quickInput.placeholder = isZh ? '输入名称...' : 'Name...';
        quickInput.value = this.clusterNameDraft;
        quickInput.addEventListener('input', () => {
          this.clusterNameDraft = quickInput.value;
        });

        const commitCluster = (): void => {
          const nm = this.clusterNameDraft.trim();
          if (!nm) {
            quickInput.focus();
            return;
          }
          this.clusterNameDraft = '';
          this.namingClusterKey = null;
          void this.cb.onNameBuilding?.(
            nm,
            Math.floor(c.wx),
            Math.floor(this.snapshot.playerWy ?? 0),
            Math.floor(wrapTrackS(c.ws))
          );
          this.renderPanel(true);
        };

        quickInput.addEventListener('keydown', (e: KeyboardEvent) => {
          e.stopPropagation();
          if (e.key === 'Enter') {
            e.preventDefault();
            commitCluster();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            this.namingClusterKey = null;
            this.renderPanel(true);
          }
        });

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'vm-home-btn vm-home-btn-resume vm-map-form-btn';
        cancelBtn.textContent = isZh ? '取消' : 'Cancel';
        cancelBtn.addEventListener('click', () => {
          this.namingClusterKey = null;
          this.renderPanel(true);
        });

        const saveBtn = document.createElement('button');
        saveBtn.type = 'button';
        saveBtn.className = 'vm-home-btn vm-home-btn-primary vm-map-form-btn';
        saveBtn.textContent = isZh ? '保存' : 'Save';
        saveBtn.addEventListener('click', commitCluster);

        row.append(quickInput, cancelBtn, saveBtn);
        card.appendChild(row);

        window.requestAnimationFrame(() => {
          if (this.modalOpen && this.namingClusterKey === key) quickInput.focus();
        });
      } else {
        const actions = document.createElement('div');
        actions.className = 'vm-map-item-actions';

        const tpBtn = document.createElement('button');
        tpBtn.type = 'button';
        tpBtn.className = 'vm-home-btn vm-home-btn-primary vm-map-act-primary';
        setIconLabel(tpBtn, 'teleport', isZh ? '传送' : 'TP');
        tpBtn.addEventListener('click', () => {
          void this.cb.onTeleportTo(c.wx, wrapTrackS(c.ws), `建筑 (${Math.round(c.wx)}, ${Math.round(c.ws)})`, false);
          this.close();
        });

        const nameBtn = document.createElement('button');
        nameBtn.type = 'button';
        nameBtn.className = 'vm-home-btn vm-home-btn-public vm-map-act-secondary';
        setIconLabel(nameBtn, 'edit', isZh ? '命名' : 'Name');
        nameBtn.addEventListener('click', () => {
          this.buildingFormOpen = false;
          this.namingClusterKey = key;
          this.clusterNameDraft = '';
          this.renderPanel(true);
        });

        const locBtn = document.createElement('button');
        locBtn.type = 'button';
        locBtn.className = 'vm-home-btn vm-home-btn-resume vm-map-icon-btn';
        setIconOnly(locBtn, 'pin');
        locBtn.title = isZh ? '在地图定位' : 'Locate on map';
        locBtn.setAttribute('aria-label', locBtn.title);
        locBtn.addEventListener('click', () => this.focusPoint(c.wx, c.ws, true));

        actions.append(tpBtn, nameBtn, locBtn);
        card.appendChild(actions);
      }

      this.panelBodyEl.appendChild(card);
    }

    if (named.length === 0 && unnamedClusters.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'vm-home-lobby-empty vm-map-empty';
      empty.textContent = isZh
        ? '暂无建筑，建造后即可在这里命名并快速传送'
        : 'No buildings yet. Build structures to name and teleport to them.';
      this.panelBodyEl.appendChild(empty);
    }
  }

  private renderIntrudersTab(): void {
    const isZh = getLang() === 'zh';
    const cards = Math.max(0, Math.floor(this.snapshot.teleportCards ?? 0));

    // Compact teleport card status strip
    const bar = document.createElement('div');
    bar.className = 'vm-map-shortcut is-tpbar';

    const countEl = document.createElement('span');
    countEl.className = 'vm-map-shortcut-title';
    countEl.style.color = cards > 0 ? 'var(--vm-cyan)' : 'var(--vm-crimson)';
    setIconLabel(countEl, 'ticket', isZh ? `传送卡: ${cards}` : `Cards: ${cards}`);
    bar.appendChild(countEl);

    if (this.cb.onOpenShop) {
      const shopBtn = document.createElement('button');
      shopBtn.type = 'button';
      shopBtn.className =
        cards === 0
          ? 'vm-home-btn vm-home-btn-primary vm-map-shortcut-btn'
          : 'vm-home-btn vm-home-btn-resume vm-map-shortcut-btn';
      setIconLabel(shopBtn, 'shop', cards === 0 ? (isZh ? '去商店' : 'Shop') : isZh ? '补充' : 'Buy');
      shopBtn.addEventListener('click', () => {
        this.close();
        this.cb.onOpenShop?.();
      });
      bar.appendChild(shopBtn);
    }
    this.panelBodyEl.appendChild(bar);

    if (this.snapshot.intruders.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'vm-home-lobby-empty vm-map-empty';
      empty.textContent = isZh ? '建筑安全，暂无入侵记录' : 'All clear — no intruders.';
      this.panelBodyEl.appendChild(empty);
      return;
    }

    for (const rec of this.snapshot.intruders) {
      const card = document.createElement('div');
      card.className = 'vm-intruder-card vm-map-item';

      const blk = getBlockCatalogEntry(rec.blockType);
      const siteWx = rec.gx + 0.5;
      const siteWs = wrapTrackS(rec.gz + 0.5);
      const hasLive =
        typeof rec.liveWx === 'number' &&
        Number.isFinite(rec.liveWx) &&
        typeof rec.liveWs === 'number' &&
        Number.isFinite(rec.liveWs);
      const targetWx = hasLive ? rec.liveWx! : siteWx;
      const targetWs = hasLive ? wrapTrackS(rec.liveWs!) : siteWs;

      const top = document.createElement('div');
      top.className = 'vm-map-item-head';

      const nameEl = document.createElement('span');
      nameEl.className = 'vm-map-item-title';
      nameEl.style.color = 'var(--vm-crimson)';
      setIconLabel(nameEl, 'warning', rec.intruderName);

      const statusTag = document.createElement('span');
      statusTag.className = 'vm-map-badge';
      statusTag.style.background = rec.online
        ? 'rgba(242, 92, 102, 0.16)'
        : 'rgba(130, 145, 175, 0.14)';
      statusTag.style.borderColor = rec.online ? 'var(--vm-crimson)' : 'var(--vm-steel)';
      statusTag.style.color = rec.online ? 'var(--vm-crimson)' : 'var(--vm-dim)';
      statusTag.textContent = rec.online ? (isZh ? '在线' : 'LIVE') : isZh ? '离线' : 'OFFLINE';

      top.append(nameEl, statusTag);

      const detail1 = document.createElement('div');
      detail1.className = 'vm-map-card-meta';
      const actionLabel = rec.action === 'overwrite' ? '覆盖' : '破坏';
      const bldPrefix = rec.buildingName ? `「${rec.buildingName}」` : '';
      detail1.textContent = `${bldPrefix}${actionLabel} ${blk.zhName} · ${formatTimeAgo(rec.createdAt)}`;

      const detail2 = document.createElement('div');
      detail2.className = 'vm-map-card-meta';
      detail2.style.color = hasLive ? 'var(--vm-cyan)' : 'var(--vm-dim)';
      detail2.textContent = hasLive
        ? `实时位置 (${Math.round(targetWx)}, ${Math.round(targetWs)})`
        : `现场位置 (${Math.round(siteWx)}, ${Math.round(siteWs)})`;
      this.intruderPosEls.set(rec.id, detail2);

      const actions = document.createElement('div');
      actions.className = 'vm-map-item-actions';

      const chaseBtn = document.createElement('button');
      chaseBtn.type = 'button';
      chaseBtn.className = 'vm-home-btn vm-home-btn-primary vm-map-act-primary';
      chaseBtn.style.borderColor = 'var(--vm-crimson)';
      setIconLabel(
        chaseBtn,
        'teleport',
        cards > 0 ? (isZh ? '追击 (-1卡)' : 'Chase (-1)') : isZh ? '无传送卡' : 'No Card'
      );
      chaseBtn.disabled = cards <= 0;
      chaseBtn.addEventListener('click', () => {
        if (cards <= 0) {
          this.cb.onToast?.('传送卡不足，请先在世界商店购买！', 'red');
          return;
        }
        const live = this.resolveIntruderTarget(rec.id, targetWx, targetWs);
        void this.cb.onTeleportTo(
          live.wx,
          live.ws,
          `追击 ${rec.intruderName}`,
          true,
          rec.id,
          true
        );
        this.close();
      });

      const navBtn = document.createElement('button');
      navBtn.type = 'button';
      navBtn.className = 'vm-home-btn vm-home-btn-public vm-map-act-secondary';
      setIconLabel(navBtn, 'compass', isZh ? '导航' : 'NAV');
      navBtn.addEventListener('click', () => {
        const live = this.resolveIntruderTarget(rec.id, targetWx, targetWs);
        this.cb.onNavigateTo?.(live.wx, live.ws, `追踪 ${rec.intruderName}`);
        this.close();
      });

      const locBtn = document.createElement('button');
      locBtn.type = 'button';
      locBtn.className = 'vm-home-btn vm-home-btn-resume vm-map-icon-btn';
      setIconOnly(locBtn, 'pin');
      locBtn.title = isZh ? '定位' : 'Locate';
      locBtn.setAttribute('aria-label', locBtn.title);
      locBtn.addEventListener('click', () => {
        const live = this.resolveIntruderTarget(rec.id, targetWx, targetWs);
        this.focusPoint(live.wx, live.ws, true);
      });

      const dismissBtn = document.createElement('button');
      dismissBtn.type = 'button';
      dismissBtn.className = 'vm-home-btn vm-home-btn-resume vm-map-icon-btn is-danger';
      dismissBtn.textContent = '✕';
      dismissBtn.title = isZh ? '清除' : 'Dismiss';
      dismissBtn.setAttribute('aria-label', dismissBtn.title);
      dismissBtn.addEventListener('click', () => {
        void this.cb.onDismissIntruder(rec.id);
      });

      actions.append(chaseBtn, navBtn, locBtn, dismissBtn);
      card.append(top, detail1, detail2, actions);
      this.panelBodyEl.appendChild(card);
    }
  }
}
