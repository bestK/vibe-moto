import { TRACK_LENGTH, roadX, wrapTrackS } from '../game/RoadMath';
import { getAvatarDataUrl, getRiderAvatarDataUrl } from '../game/PixelAvatars';
import { getLang } from '../i18n';
import {
  getBlockCatalogEntry,
  type IntruderRecord,
  type MapMarker,
  type NamedBuilding,
} from '../net/ServerClient';
import { getPixelIconSvg } from './PixelIcons';

export type WorldMapTab = 'markers' | 'buildings' | 'intruders' | 'players';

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
  '#a4512f',
  '#2f6e6c',
  '#4b6b32',
  '#a63a35',
  '#3c5f87',
  '#b87a24',
] as const;

const BIOME_LABELS = [
  { s: 300, zh: '海岸日落', en: 'COAST', bg: 'rgba(217, 164, 65, 0.14)' },
  { s: 900, zh: '松林高地', en: 'PINES', bg: 'rgba(142, 154, 91, 0.17)' },
  { s: 1500, zh: '红岩峡谷', en: 'CANYON', bg: 'rgba(185, 96, 63, 0.14)' },
  { s: 2100, zh: '霓虹夜色', en: 'NEON', bg: 'rgba(95, 134, 180, 0.15)' },
] as const;

const MIN_METERS_PER_PX = 0.55;
const MAX_METERS_PER_PX = 8.5;
const DEFAULT_METERS_PER_PX = 2.2;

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

export class WorldMapModal {
  private readonly cb: WorldMapModalCallbacks;
  private readonly overlayEl: HTMLDivElement;
  private readonly cancelNavBtn: HTMLButtonElement;
  private readonly tpPillEl: HTMLSpanElement;
  private readonly coordBadgeEl: HTMLSpanElement;
  private readonly coordXInput: HTMLInputElement;
  private readonly coordZInput: HTMLInputElement;
  private readonly canvasEl: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly tabBtns: Record<WorldMapTab, HTMLButtonElement>;
  private readonly panelBodyEl: HTMLDivElement;
  private readonly layoutEl: HTMLDivElement;
  private readonly mobileMapTabBtn: HTMLButtonElement;
  private readonly mobilePanelTabBtn: HTMLButtonElement;
  private readonly quickSelMarkBtn: HTMLButtonElement;
  private readonly quickSelNavBtn: HTMLButtonElement;
  private readonly quickSelTpBtn: HTMLButtonElement;

  private modalOpen = false;
  private activeTab: WorldMapTab = 'markers';
  private mobileView: 'map' | 'panel' = 'map';
  private snapshot: WorldMapSnapshot = defaultSnapshot();
  private rafId: number | null = null;
  private panelSig = '';
  private panelPointerActive = false;
  private panelRenderDeferred = false;
  private editingLocalName = false;
  private localNameDraft = '';
  private playersLocalMetaEl: HTMLDivElement | null = null;
  private readonly playerMetaEls = new Map<string, HTMLDivElement>();
  private readonly intruderPosEls = new Map<string, HTMLDivElement>();
  private relicMetaEl: HTMLDivElement | null = null;

  // Map viewport & camera state (CSS pixel coordinates)
  private viewCssW = 440;
  private viewCssH = 400;
  private viewCenterWx = 0;
  private viewCenterWs = 0;
  private metersPerPx = DEFAULT_METERS_PER_PX;
  private selectedWx: number | null = null;
  private selectedWs: number | null = null;

  // Pointer pan/click tracking
  private dragging = false;
  private dragMoved = false;
  private dragStartX = 0;
  private dragStartY = 0;
  private dragOriginWx = 0;
  private dragOriginWs = 0;

  // Marker form draft
  private markerNameDraft = '';
  private markerColorDraft: string = MARKER_PRESET_COLORS[0];

  private readonly onWindowKeyDown = (e: KeyboardEvent): void => {
    if (!this.modalOpen) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.close();
    }
  };

  private readonly onPanelPointerEnd = (): void => {
    if (!this.panelPointerActive) return;
    this.panelPointerActive = false;
    if (this.panelRenderDeferred && this.modalOpen) {
      this.panelRenderDeferred = false;
      window.setTimeout(() => {
        if (this.modalOpen && !this.panelPointerActive) {
          this.renderPanel(false);
          this.updatePanelLiveText();
        }
      }, 0);
    }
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

    // Header
    const head = document.createElement('div');
    head.className = 'vm-home-head';
    head.style.flexWrap = 'wrap';
    head.style.gap = '6px';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'vm-home-title';
    const titleIcon = document.createElement('span');
    titleIcon.className = 'vm-btn-icon';
    titleIcon.innerHTML = getPixelIconSvg('map');
    const titleText = document.createElement('span');
    titleText.textContent = getLang() === 'zh' ? '世界地图' : 'WORLD MAP';
    titleWrap.append(titleIcon, titleText);

    const statusWrap = document.createElement('div');
    statusWrap.className = 'vm-home-status';
    statusWrap.style.flexWrap = 'wrap';

    this.cancelNavBtn = document.createElement('button');
    this.cancelNavBtn.type = 'button';
    this.cancelNavBtn.className = 'vm-home-room-pill';
    this.cancelNavBtn.style.cursor = 'pointer';
    this.cancelNavBtn.style.borderColor = 'var(--vm-gold)';
    this.cancelNavBtn.style.color = 'var(--vm-gold)';
    this.cancelNavBtn.style.background = 'rgba(255, 190, 59, 0.14)';
    this.cancelNavBtn.style.display = 'none';
    this.cancelNavBtn.textContent = '🧭 取消导航';
    this.cancelNavBtn.addEventListener('click', () => {
      this.cb.onCancelNavigation?.();
    });

    this.tpPillEl = document.createElement('span');
    this.tpPillEl.className = 'vm-home-room-pill';
    this.tpPillEl.style.borderColor = 'var(--vm-sky)';
    this.tpPillEl.style.color = 'var(--vm-sky)';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'vm-home-btn vm-home-btn-resume';
    closeBtn.dataset.hudAction = 'close-modal';
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.style.minWidth = '36px';
    closeBtn.style.minHeight = '36px';
    closeBtn.style.height = '36px';
    closeBtn.style.padding = '0 10px';
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', () => this.close());

    statusWrap.append(this.cancelNavBtn, this.tpPillEl, closeBtn);
    head.append(titleWrap, statusWrap);

    // Mobile / small-screen segmented switcher: full-height Map view vs full-height Panel view
    const mobileSwitch = document.createElement('div');
    mobileSwitch.className = 'vm-map-mobile-switch';
    mobileSwitch.setAttribute('role', 'tablist');

    this.mobileMapTabBtn = document.createElement('button');
    this.mobileMapTabBtn.type = 'button';
    this.mobileMapTabBtn.className = 'vm-home-btn vm-map-mobile-switch-btn';
    this.mobileMapTabBtn.dataset.view = 'map';
    this.mobileMapTabBtn.textContent = '🗺️ 交互地图';
    this.mobileMapTabBtn.addEventListener('click', () => this.setMobileView('map'));

    this.mobilePanelTabBtn = document.createElement('button');
    this.mobilePanelTabBtn.type = 'button';
    this.mobilePanelTabBtn.className = 'vm-home-btn vm-map-mobile-switch-btn';
    this.mobilePanelTabBtn.dataset.view = 'panel';
    this.mobilePanelTabBtn.textContent = '👥 操作面板';
    this.mobilePanelTabBtn.addEventListener('click', () => this.setMobileView('panel'));

    mobileSwitch.append(this.mobileMapTabBtn, this.mobilePanelTabBtn);

    // Main split layout: Canvas left + Tabbed panel right (responsive CSS in style.css)
    const layout = document.createElement('div');
    layout.className = 'vm-map-layout';
    layout.dataset.mobileView = this.mobileView;
    layout.style.minWidth = '0';
    this.layoutEl = layout;

    // Left: Dedicated Toolbar (zero canvas label overlap) + Canvas + Controls
    const mapCol = document.createElement('div');
    mapCol.className = 'vm-map-canvas-wrap';

    const mapToolbar = document.createElement('div');
    mapToolbar.className = 'vm-map-toolbar';

    this.coordBadgeEl = document.createElement('span');
    this.coordBadgeEl.className = 'vm-map-coords';
    this.coordBadgeEl.style.flex = '1 1 130px';
    this.coordBadgeEl.style.minWidth = '0';
    this.coordBadgeEl.style.overflow = 'hidden';
    this.coordBadgeEl.style.textOverflow = 'ellipsis';
    this.coordBadgeEl.style.whiteSpace = 'nowrap';
    this.coordBadgeEl.style.padding = '4px 7px';
    this.coordBadgeEl.style.background = 'var(--vm-page-hi)';
    this.coordBadgeEl.style.border = '1px solid var(--vm-steel)';
    this.coordBadgeEl.textContent = '点击地图选点 · 拖动平移';

    const zoomBar = document.createElement('div');
    zoomBar.className = 'vm-map-controls';

    const makeZoomBtn = (label: string, title: string, onClick: () => void): HTMLButtonElement => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'vm-home-recent-chip';
      b.style.minWidth = '32px';
      b.style.minHeight = '32px';
      b.style.height = '32px';
      b.style.padding = '0 8px';
      b.textContent = label;
      b.title = title;
      b.addEventListener('pointerdown', (e: PointerEvent) => e.stopPropagation());
      b.addEventListener('click', (e: MouseEvent) => {
        e.stopPropagation();
        onClick();
      });
      return b;
    };

    zoomBar.append(
      makeZoomBtn('+', '放大', () => this.adjustZoom(0.72)),
      makeZoomBtn('-', '缩小', () => this.adjustZoom(1.38)),
      makeZoomBtn('定位', '回到我的位置', () => this.centerOnPlayer()),
      makeZoomBtn('重置', '重置视野', () => {
        this.metersPerPx = DEFAULT_METERS_PER_PX;
        this.centerOnPlayer();
      })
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

    // Coordinate input bar right below map canvas
    const coordBar = document.createElement('div');
    coordBar.className = 'vm-map-coord-bar';

    this.coordXInput = document.createElement('input');
    this.coordXInput.type = 'number';
    this.coordXInput.step = '1';
    this.coordXInput.inputMode = 'numeric';
    this.coordXInput.className = 'vm-home-input vm-map-coord-input';
    this.coordXInput.placeholder = 'X 坐标';
    this.coordXInput.setAttribute('aria-label', 'X 坐标');

    this.coordZInput = document.createElement('input');
    this.coordZInput.type = 'number';
    this.coordZInput.step = '1';
    this.coordZInput.inputMode = 'numeric';
    this.coordZInput.className = 'vm-home-input vm-map-coord-input';
    this.coordZInput.placeholder = 'Z 坐标';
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
    coordLocBtn.textContent = '定位';
    coordLocBtn.addEventListener('click', () => {
      const pt = this.parseCoordInputs();
      if (!pt) return;
      this.focusPoint(pt.wx, pt.ws, true);
    });

    const coordNavBtn = document.createElement('button');
    coordNavBtn.type = 'button';
    coordNavBtn.className = 'vm-home-btn vm-home-btn-public vm-map-coord-btn';
    coordNavBtn.textContent = '导航';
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
    coordTpBtn.textContent = '传送';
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

    coordBar.append(coordInputsWrap, coordActionsWrap);

    // Quick buttons under map
    const quickBar = document.createElement('div');
    quickBar.style.display = 'grid';
    quickBar.style.gridTemplateColumns = 'repeat(auto-fit, minmax(112px, 1fr))';
    quickBar.style.gap = '6px';

    this.quickSelMarkBtn = document.createElement('button');
    this.quickSelMarkBtn.type = 'button';
    this.quickSelMarkBtn.className = 'vm-home-btn vm-home-btn-public';
    this.quickSelMarkBtn.style.minHeight = '32px';
    this.quickSelMarkBtn.style.fontSize = '11px';
    this.quickSelMarkBtn.style.padding = '0 6px';
    this.quickSelMarkBtn.style.whiteSpace = 'nowrap';
    this.quickSelMarkBtn.textContent = '标记选点';
    this.quickSelMarkBtn.addEventListener('click', () => {
      const wx = this.selectedWx ?? this.snapshot.playerWx;
      const ws = this.selectedWs ?? wrapTrackS(this.snapshot.playerWs);
      const wy = this.snapshot.playerWy ?? 0;
      const name = this.markerNameDraft.trim() || `点位 (${Math.round(wx)}, ${Math.round(ws)})`;
      this.markerNameDraft = '';
      void this.cb.onAddMarker(name, wx, wy, ws, this.markerColorDraft);
    });

    const quickHereBtn = document.createElement('button');
    quickHereBtn.type = 'button';
    quickHereBtn.className = 'vm-home-btn';
    quickHereBtn.style.minHeight = '32px';
    quickHereBtn.style.fontSize = '11px';
    quickHereBtn.style.padding = '0 6px';
    quickHereBtn.style.whiteSpace = 'nowrap';
    quickHereBtn.textContent = '标记当前';
    quickHereBtn.addEventListener('click', () => {
      const wx = this.snapshot.playerWx;
      const wy = this.snapshot.playerWy ?? 0;
      const ws = wrapTrackS(this.snapshot.playerWs);
      const name = this.markerNameDraft.trim() || `我的位置 (${Math.round(wx)}, ${Math.round(ws)})`;
      this.markerNameDraft = '';
      void this.cb.onAddMarker(name, wx, wy, ws, this.markerColorDraft);
    });

    this.quickSelNavBtn = document.createElement('button');
    this.quickSelNavBtn.type = 'button';
    this.quickSelNavBtn.className = 'vm-home-btn vm-home-btn-public';
    this.quickSelNavBtn.style.minHeight = '32px';
    this.quickSelNavBtn.style.fontSize = '11px';
    this.quickSelNavBtn.style.padding = '0 6px';
    this.quickSelNavBtn.style.whiteSpace = 'nowrap';
    this.quickSelNavBtn.textContent = '导航到选点';
    this.quickSelNavBtn.addEventListener('click', () => {
      if (this.selectedWx === null || this.selectedWs === null) {
        this.cb.onToast?.('请先点击地图选择一个坐标点', 'gold');
        return;
      }
      const label = `(${Math.round(this.selectedWx)}, ${Math.round(this.selectedWs)})`;
      this.cb.onNavigateTo?.(this.selectedWx, this.selectedWs, label);
      this.close();
    });

    this.quickSelTpBtn = document.createElement('button');
    this.quickSelTpBtn.type = 'button';
    this.quickSelTpBtn.className = 'vm-home-btn vm-home-btn-primary';
    this.quickSelTpBtn.style.minHeight = '32px';
    this.quickSelTpBtn.style.fontSize = '11px';
    this.quickSelTpBtn.style.padding = '0 6px';
    this.quickSelTpBtn.style.whiteSpace = 'nowrap';
    this.quickSelTpBtn.textContent = '传送到选点';
    this.quickSelTpBtn.addEventListener('click', () => {
      if (this.selectedWx === null || this.selectedWs === null) {
        this.cb.onToast?.('请先点击地图选择一个坐标点', 'gold');
        return;
      }
      const label = `(${Math.round(this.selectedWx)}, ${Math.round(this.selectedWs)})`;
      void this.cb.onTeleportTo(this.selectedWx, this.selectedWs, label, false);
      this.close();
    });

    quickBar.append(this.quickSelMarkBtn, quickHereBtn, this.quickSelNavBtn, this.quickSelTpBtn);

    // Legend strip
    const legend = document.createElement('div');
    legend.style.display = 'flex';
    legend.style.flexWrap = 'wrap';
    legend.style.gap = '8px';
    legend.style.fontSize = '10px';
    legend.style.color = 'var(--vm-dim)';
    legend.innerHTML =
      '<span style="color:#a4512f;font-weight:700">▲ 我</span>' +
      '<span style="color:#2f6e6c;font-weight:700">● 玩家</span>' +
      '<span style="color:#4b6b32;font-weight:700">◆ 资源点</span>' +
      '<span style="color:#3c5f87;font-weight:700">■ 建筑</span>' +
      '<span style="color:#a63a35;font-weight:700">⚠ 入侵追踪</span>';

    mapCol.append(mapToolbar, canvasWrap, coordBar, quickBar, legend);

    // Right: Tabs + List panel (styled by .vm-map-panel & .vm-map-list in style.css)
    const panel = document.createElement('div');
    panel.className = 'vm-map-panel';

    const tabBar = document.createElement('div');
    tabBar.className = 'vm-eco-tabs vm-map-tabs';

    const makeTab = (id: WorldMapTab, label: string): HTMLButtonElement => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'vm-home-btn vm-map-tab-btn';
      btn.textContent = label;
      btn.addEventListener('click', () => this.switchTab(id));
      tabBar.appendChild(btn);
      return btn;
    };

    this.tabBtns = {
      markers: makeTab('markers', '标记'),
      buildings: makeTab('buildings', '建筑'),
      intruders: makeTab('intruders', '入侵'),
      players: makeTab('players', '玩家'),
    };

    this.panelBodyEl = document.createElement('div');
    this.panelBodyEl.className = 'vm-map-list';
    this.panelBodyEl.addEventListener('pointerdown', () => {
      this.panelPointerActive = true;
    });

    panel.append(tabBar, this.panelBodyEl);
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
      this.activeTab = initialTab;
    } else if (!this.modalOpen && this.snapshot.intruders.length > 0) {
      this.activeTab = 'intruders';
    }
    this.editingLocalName = false;
    const defaultView: 'map' | 'panel' =
      this.activeTab === 'players' || this.activeTab === 'intruders' ? 'panel' : 'map';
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
    this.editingLocalName = false;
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
    this.updatePillsAndTabs();
    this.renderPanel(false);
    this.updatePanelLiveText();
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onWindowKeyDown, true);
    window.removeEventListener('pointerup', this.onPanelPointerEnd, true);
    window.removeEventListener('pointercancel', this.onPanelPointerEnd, true);
    this.stopLoop();
    this.overlayEl.remove();
  }

  private setMobileView(view: 'map' | 'panel'): void {
    this.mobileView = view;
    this.layoutEl.dataset.mobileView = view;
    this.mobileMapTabBtn.classList.toggle('vm-home-btn-primary', view === 'map');
    this.mobileMapTabBtn.classList.toggle('is-active', view === 'map');
    this.mobilePanelTabBtn.classList.toggle('vm-home-btn-primary', view === 'panel');
    this.mobilePanelTabBtn.classList.toggle('is-active', view === 'panel');
    if (view === 'map' && this.modalOpen) {
      window.requestAnimationFrame(() => {
        if (this.modalOpen) this.drawMap(performance.now());
      });
    }
  }

  private switchTab(tab: WorldMapTab): void {
    this.activeTab = tab;
    this.editingLocalName = false;
    this.updatePillsAndTabs();
    this.renderPanel(true);
  }

  private centerOnPlayer(): void {
    this.viewCenterWx = this.snapshot.playerWx;
    this.viewCenterWs = wrapTrackS(this.snapshot.playerWs);
  }

  private focusPoint(wx: number, ws: number, select = true): void {
    const wrappedWs = wrapTrackS(ws);
    this.viewCenterWx = wx;
    this.viewCenterWs = wrappedWs;
    if (select) {
      this.selectedWx = wx;
      this.selectedWs = wrappedWs;
      this.syncCoordInputs(wx, wrappedWs);
      this.updateCoordBadge();
    }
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
  }

  private updatePillsAndTabs(): void {
    const tp = Math.max(0, Math.floor(this.snapshot.teleportCards ?? 0));
    this.tpPillEl.textContent = `🎫 传送卡: ${tp}`;

    const nav = this.snapshot.navTarget;
    if (nav) {
      this.cancelNavBtn.style.display = 'inline-flex';
      this.cancelNavBtn.title = `导航目标：${nav.name}`;
      this.cancelNavBtn.textContent = '🧭 取消导航';
    } else {
      this.cancelNavBtn.style.display = 'none';
    }

    const intruderCount = this.snapshot.intruders.length;
    const playerCount = this.snapshot.remotePlayers.length + 1;
    const bldCount = (this.snapshot.namedBuildings?.length ?? 0) || this.snapshot.myBuildingCenters.length;

    this.tabBtns.markers.textContent = `标记 (${this.snapshot.markers.length})`;
    this.tabBtns.buildings.textContent = bldCount > 0 ? `建筑 (${bldCount})` : '建筑';
    this.tabBtns.intruders.textContent = intruderCount > 0 ? `入侵 (${intruderCount})` : '入侵';
    this.tabBtns.players.textContent = `玩家 (${playerCount})`;

    const isZh = getLang() === 'zh';
    this.mobileMapTabBtn.textContent = isZh ? '🗺️ 交互地图' : '🗺️ MAP';
    if (this.activeTab === 'players') {
      this.mobilePanelTabBtn.textContent = isZh ? `👥 玩家 (${playerCount})` : `👥 PLAYERS (${playerCount})`;
    } else if (this.activeTab === 'intruders') {
      this.mobilePanelTabBtn.textContent =
        intruderCount > 0
          ? isZh
            ? `⚠ 入侵 (${intruderCount})`
            : `⚠ ALERTS (${intruderCount})`
          : isZh
            ? '⚠ 入侵追踪'
            : '⚠ ALERTS';
    } else if (this.activeTab === 'buildings') {
      this.mobilePanelTabBtn.textContent =
        bldCount > 0 ? (isZh ? `🏠 建筑 (${bldCount})` : `🏠 BUILDS (${bldCount})`) : isZh ? '🏠 建筑' : '🏠 BUILDS';
    } else {
      this.mobilePanelTabBtn.textContent = isZh
        ? `📋 列表 · 玩家 (${playerCount})`
        : `📋 LIST · PLAYERS (${playerCount})`;
    }

    const keys: WorldMapTab[] = ['markers', 'buildings', 'intruders', 'players'];
    for (const k of keys) {
      const btn = this.tabBtns[k];
      if (k === this.activeTab) {
        btn.classList.add('vm-home-btn-primary', 'is-active');
      } else {
        btn.classList.remove('vm-home-btn-primary', 'is-active');
      }
    }
    this.updateCoordBadge();
  }

  private updateCoordBadge(): void {
    if (this.selectedWx !== null && this.selectedWs !== null) {
      this.coordBadgeEl.textContent = `选中 X:${Math.round(this.selectedWx)} Z:${Math.round(this.selectedWs)}`;
      this.quickSelNavBtn.disabled = false;
      this.quickSelTpBtn.disabled = false;
    } else {
      this.coordBadgeEl.textContent = `当前 X:${Math.round(this.snapshot.playerWx)} Z:${Math.round(wrapTrackS(this.snapshot.playerWs))} · 点击选点`;
      this.quickSelNavBtn.disabled = true;
      this.quickSelTpBtn.disabled = true;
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
        this.viewCenterWs = wrapTrackS(this.dragOriginWs + dy * this.metersPerPx);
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
        const { wx, ws } = this.screenToWorld(cx, cy);
        const wrappedWs = wrapTrackS(ws);
        this.selectedWx = wx;
        this.selectedWs = wrappedWs;
        this.syncCoordInputs(wx, wrappedWs);
        this.updateCoordBadge();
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

  private worldToScreen(wx: number, ws: number): { sx: number; sy: number } {
    const w = this.viewCssW;
    const h = this.viewCssH;
    let ds = (wrapTrackS(ws) - wrapTrackS(this.viewCenterWs)) % TRACK_LENGTH;
    if (ds >= TRACK_LENGTH * 0.5) ds -= TRACK_LENGTH;
    else if (ds < -TRACK_LENGTH * 0.5) ds += TRACK_LENGTH;

    const sx = w * 0.5 + (wx - this.viewCenterWx) / this.metersPerPx;
    const sy = h * 0.5 - ds / this.metersPerPx;
    return { sx, sy };
  }

  private screenToWorld(sx: number, sy: number): { wx: number; ws: number } {
    const w = this.viewCssW;
    const h = this.viewCssH;
    const wx = this.viewCenterWx + (sx - w * 0.5) * this.metersPerPx;
    const ws = wrapTrackS(this.viewCenterWs - (sy - h * 0.5) * this.metersPerPx);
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

    drawRoundedRectPath(ctx, rx + 0.5, chosenY + 0.5, pillW - 1, pillH - 1, 4);
    ctx.fillStyle = 'rgba(244, 234, 214, 0.95)';
    ctx.fill();
    ctx.strokeStyle = borderColor || 'rgba(125, 90, 64, 0.78)';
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
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const halfH = h * 0.5;
    const mpp = this.metersPerPx;
    const pendingLabels: PendingMapLabel[] = [];
    const placedRects: MapLabelRect[] = [];

    // 1. Warm printed parchment cardstock map backdrop
    ctx.fillStyle = '#efe0c2';
    ctx.fillRect(0, 0, w, h);

    // 2. Biome vertical bands along cyclic S
    const sSpan = halfH * mpp;
    const centerS = wrapTrackS(this.viewCenterWs);
    for (const b of BIOME_LABELS) {
      const pTop = this.worldToScreen(this.viewCenterWx, b.s + 300);
      const pBot = this.worldToScreen(this.viewCenterWx, b.s - 300);
      const yMin = Math.min(pTop.sy, pBot.sy);
      const bandH = Math.abs(pBot.sy - pTop.sy);
      if (bandH < h * 1.8 && yMin + bandH > -20 && yMin < h + 20) {
        ctx.fillStyle = b.bg;
        ctx.fillRect(0, yMin, w, bandH);
      }
    }

    // 3. Hand-inked coordinate grid lines
    const gridStep = mpp > 3.5 ? 200 : mpp > 1.4 ? 100 : 50;
    ctx.strokeStyle = 'rgba(90, 58, 40, 0.16)';
    ctx.lineWidth = 1;
    ctx.beginPath();

    const minWx = this.viewCenterWx - (w * 0.5) * mpp;
    const maxWx = this.viewCenterWx + (w * 0.5) * mpp;
    const startGx = Math.floor(minWx / gridStep) * gridStep;
    for (let gx = startGx; gx <= maxWx; gx += gridStep) {
      const x = Math.round(w * 0.5 + (gx - this.viewCenterWx) / mpp) + 0.5;
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
    }

    const startDs = Math.floor(-sSpan / gridStep) * gridStep;
    for (let ds = startDs; ds <= sSpan + gridStep; ds += gridStep) {
      const sVal = Math.floor((centerS + ds) / gridStep) * gridStep;
      const p = this.worldToScreen(this.viewCenterWx, sVal);
      const y = Math.round(p.sy) + 0.5;
      if (y >= 0 && y <= h) {
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
      }
    }
    ctx.stroke();

    // 4. Cyclic Highway Curve (`roadX(s)`)
    const sampleStep = Math.max(8, Math.min(20, mpp * 6));
    const roadPts: Array<{ x: number; y: number }> = [];
    for (let ds = -sSpan - 40; ds <= sSpan + 40; ds += sampleStep) {
      const s = centerS + ds;
      const rx = roadX(s);
      const sx = w * 0.5 + (rx - this.viewCenterWx) / mpp;
      const sy = h * 0.5 - ds / mpp;
      roadPts.push({ x: sx, y: sy });
    }

    if (roadPts.length > 1) {
      // Soft kraft buildable meadow shoulder tint
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(90, 58, 40, 0.08)';
      ctx.lineWidth = Math.max(12, 84 / mpp);
      ctx.beginPath();
      roadPts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.stroke();

      // Printed warm slate-umber road ribbon
      ctx.strokeStyle = '#7e654e';
      ctx.lineWidth = Math.max(5, 16 / mpp);
      ctx.beginPath();
      roadPts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.stroke();

      // Cream paper dashed center divider
      ctx.strokeStyle = '#fbf6ea';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      roadPts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.stroke();
      ctx.restore();
    }

    // Biome labels along road (umber ink with cream paper halo)
    ctx.save();
    ctx.font = MAP_BIOME_FONT;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(244, 234, 214, 0.92)';
    ctx.lineWidth = 3;
    ctx.fillStyle = '#5a3a28';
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
      const color = node.color || (node.ready === false ? '#9a8268' : '#4b6b32');
      ctx.save();
      ctx.translate(p.sx, p.sy);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = color;
      ctx.fillRect(-3.5, -3.5, 7, 7);
      ctx.strokeStyle = '#5a3a28';
      ctx.lineWidth = 1;
      ctx.strokeRect(-3.5, -3.5, 7, 7);
      ctx.restore();
    }

    // 6. Player's Building Centers & Named Buildings
    for (const b of this.snapshot.myBuildingCenters) {
      const p = this.worldToScreen(b.wx, b.ws);
      if (p.sx < -16 || p.sx > w + 16 || p.sy < -16 || p.sy > h + 16) continue;
      ctx.fillStyle = b.label ? '#c98821' : '#3c5f87';
      ctx.fillRect(p.sx - 5, p.sy - 5, 10, 10);
      ctx.strokeStyle = '#fbf6ea';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(p.sx - 5, p.sy - 5, 10, 10);
      if (b.label || b.count) {
        pendingLabels.push({
          text: b.label || `建筑(${b.count})`,
          x: p.sx + 9,
          y: p.sy,
          textColor: b.label ? '#8a5812' : '#2d4b6e',
          borderColor: b.label ? '#c98821' : '#3c5f87',
          priority: b.label ? 65 : 30,
        });
      }
    }
    if (this.snapshot.namedBuildings) {
      for (const nb of this.snapshot.namedBuildings) {
        const p = this.worldToScreen(nb.gx + 0.5, wrapTrackS(nb.gz + 0.5));
        if (p.sx < -24 || p.sx > w + 24 || p.sy < -24 || p.sy > h + 24) continue;
        ctx.fillStyle = '#c98821';
        ctx.fillRect(p.sx - 5, p.sy - 5, 10, 10);
        ctx.strokeStyle = '#5a3a28';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(p.sx - 5, p.sy - 5, 10, 10);
        pendingLabels.push({
          text: `🏠 ${nb.name}`,
          x: p.sx + 9,
          y: p.sy,
          textColor: '#5a3a28',
          borderColor: '#c98821',
          priority: 70,
        });
      }
    }

    // 7. Custom Map Markers
    for (const mk of this.snapshot.markers) {
      const p = this.worldToScreen(mk.wx, mk.ws);
      if (p.sx < -20 || p.sx > w + 20 || p.sy < -20 || p.sy > h + 20) continue;
      const color = mk.color || '#a4512f';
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
      ctx.strokeStyle = '#5a3a28';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      pendingLabels.push({
        text: mk.name,
        x: p.sx + 9,
        y: p.sy - 2,
        textColor: '#4a2e1f',
        borderColor: color,
        priority: 60,
      });
    }

    // 8. Remote Players
    for (const rp of this.snapshot.remotePlayers) {
      const p = this.worldToScreen(rp.wx, rp.ws);
      if (p.sx < -16 || p.sx > w + 16 || p.sy < -16 || p.sy > h + 16) continue;
      const color = '#2f6e6c';
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(p.sx, p.sy, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#fbf6ea';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      pendingLabels.push({
        text: rp.name,
        x: p.sx + 9,
        y: p.sy,
        textColor: '#245856',
        borderColor: color,
        priority: 50,
      });
    }

    // 9. Intruders: Flashing vermilion site icon + animated dashed vector to live position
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

      // Dashed vermilion tracking vector
      if (lp) {
        ctx.save();
        ctx.strokeStyle = `rgba(166, 58, 53, ${0.55 + pulse * 0.45})`;
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.lineDashOffset = dashOff;
        ctx.beginPath();
        ctx.moveTo(sp.sx, sp.sy);
        ctx.lineTo(lp.sx, lp.sy);
        ctx.stroke();
        ctx.restore();
      }

      // Destroyed site flashing triangle
      if (sp.sx > -20 && sp.sx < w + 20 && sp.sy > -20 && sp.sy < h + 20) {
        ctx.save();
        ctx.fillStyle = `rgba(166, 58, 53, ${0.65 + pulse * 0.35})`;
        ctx.beginPath();
        ctx.moveTo(sp.sx, sp.sy - 8);
        ctx.lineTo(sp.sx + 7, sp.sy + 5);
        ctx.lineTo(sp.sx - 7, sp.sy + 5);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#fbf6ea';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.fillStyle = '#fbf6ea';
        ctx.font = 'bold 10px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('!', sp.sx, sp.sy + 0.5);
        ctx.restore();
      }

      // Live intruder position pulsing crosshair
      if (lp && lp.sx > -24 && lp.sx < w + 24 && lp.sy > -24 && lp.sy < h + 24) {
        ctx.save();
        const r = 7 + pulse * 4;
        ctx.strokeStyle = rec.online ? '#a63a35' : '#b86526';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(lp.sx, lp.sy, r, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = rec.online ? '#a63a35' : '#b86526';
        ctx.beginPath();
        ctx.arc(lp.sx, lp.sy, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        pendingLabels.push({
          text: `⚠ ${rec.intruderName}${rec.online ? '' : '(离线)'}`,
          x: lp.sx + 10,
          y: lp.sy - 2,
          textColor: '#8f2924',
          borderColor: rec.online ? '#a63a35' : '#b86526',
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
      // Soft teal wash under route
      ctx.strokeStyle = 'rgba(47, 110, 108, 0.22)';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(me.sx, me.sy);
      ctx.lineTo(nt.sx, nt.sy);
      ctx.stroke();

      // Animated dashed teal-to-terracotta route line
      const grad = ctx.createLinearGradient(me.sx, me.sy, nt.sx, nt.sy);
      grad.addColorStop(0, '#2f6e6c');
      grad.addColorStop(1, '#a4512f');
      ctx.strokeStyle = grad;
      ctx.lineWidth = 2.4;
      ctx.setLineDash([9, 7]);
      ctx.lineDashOffset = navDashOff;
      ctx.beginPath();
      ctx.moveTo(me.sx, me.sy);
      ctx.lineTo(nt.sx, nt.sy);
      ctx.stroke();
      ctx.restore();

      // Pulsing destination ring
      if (nt.sx > -36 && nt.sx < w + 36 && nt.sy > -36 && nt.sy < h + 36) {
        ctx.save();
        const outerR = 9 + pulse * 6;
        ctx.strokeStyle = `rgba(164, 81, 47, ${0.45 + pulse * 0.45})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(nt.sx, nt.sy, outerR, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = '#2f6e6c';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(nt.sx, nt.sy, 5.5, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = '#a4512f';
        ctx.beginPath();
        ctx.arc(nt.sx, nt.sy, 2.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        pendingLabels.push({
          text: `🧭 ${navTarget.name}`,
          x: nt.sx + 12,
          y: nt.sy,
          textColor: '#4a2e1f',
          borderColor: '#2f6e6c',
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
      ctx.strokeStyle = `rgba(47, 110, 108, ${(1 - relicPulse) * 0.72})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(rp.sx, rp.sy, 8 + relicPulse * 22, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = 'rgba(47, 110, 108, 0.16)';
      ctx.beginPath();
      ctx.arc(rp.sx, rp.sy, 14, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#2f6e6c';
      ctx.strokeStyle = '#fbf6ea';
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
        text: `🏛️ 联机遗迹 W${activeRelic.wave} · ${activeRelic.coopCount}人 (${hpPct}%)`,
        x: rp.sx + 13,
        y: rp.sy - 2,
        textColor: '#245856',
        borderColor: '#2f6e6c',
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
        ctx.strokeStyle = `rgba(184, 101, 38, ${(1 - arcPulse) * 0.65})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(ap.sx, ap.sy, 8 + arcPulse * 18, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = 'rgba(217, 164, 65, 0.24)';
        ctx.beginPath();
        ctx.arc(ap.sx, ap.sy, 12, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#d9a441';
        ctx.strokeStyle = '#5a3a28';
        ctx.lineWidth = 1.8;
        ctx.fillRect(ap.sx - 6, ap.sy - 6, 12, 12);
        ctx.strokeRect(ap.sx - 6, ap.sy - 6, 12, 12);
        ctx.fillStyle = '#fbf6ea';
        ctx.fillRect(ap.sx - 2, ap.sy - 2, 4, 4);
        ctx.restore();

        const isZh = getLang() === 'zh';
        pendingLabels.push({
          text: isZh ? arcade.labelZh || '维多利亚娱乐城' : arcade.labelEn || 'Victoria Arcade',
          x: ap.sx + 12,
          y: ap.sy,
          textColor: '#5a3a28',
          borderColor: '#c98821',
          priority: 98,
          force: true,
        });
      }
    }

    // 11. Selected Target Crosshair (hand-inked terracotta crosshair)
    if (this.selectedWx !== null && this.selectedWs !== null) {
      const sel = this.worldToScreen(this.selectedWx, this.selectedWs);
      ctx.save();
      ctx.strokeStyle = '#a4512f';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(sel.sx, sel.sy, 8, 0, Math.PI * 2);
      ctx.moveTo(sel.sx - 12, sel.sy);
      ctx.lineTo(sel.sx + 12, sel.sy);
      ctx.moveTo(sel.sx, sel.sy - 12);
      ctx.lineTo(sel.sx, sel.sy + 12);
      ctx.stroke();
      ctx.restore();
    }

    // 12. Local Player Heading Arrow (Terracotta pin with cream core outline)
    ctx.save();
    ctx.translate(me.sx, me.sy);
    ctx.rotate(-this.snapshot.playerYaw);
    ctx.fillStyle = '#a4512f';
    ctx.beginPath();
    ctx.moveTo(0, -10);
    ctx.lineTo(7, 8);
    ctx.lineTo(0, 4);
    ctx.lineTo(-7, 8);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#fbf6ea';
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.restore();

    // 13. Decluttered High-Contrast Pill Labels (drawn last so icons/routes never obscure text)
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

  private buildingNameDraft = '';

  private computePanelSignature(): string {
    const r = this.snapshot.activeRelic;
    const relicSig = r
      ? `${r.runId}:${r.wave}:${r.coopCount}:${r.isLocalJoined ? 1 : 0}`
      : 'none';
    const arc = this.snapshot.arcadeCity;
    const arcSig = arc ? `${Math.round(arc.wx)},${Math.round(arc.ws)}:${getLang()}` : 'none';
    if (this.activeTab === 'markers') {
      return (
        `m|${relicSig}|${arcSig}|` +
        this.snapshot.markers.map((m) => `${m.id}:${m.name}:${Math.round(m.wx)},${Math.round(m.ws)}`).join(';')
      );
    }
    if (this.activeTab === 'buildings') {
      const nbSig = (this.snapshot.namedBuildings ?? [])
        .map((b) => `${b.id}:${b.name}:${b.gx},${b.gz}`)
        .join(';');
      const cSig = this.snapshot.myBuildingCenters
        .map((c) => `${Math.round(c.wx)},${Math.round(c.ws)}:${c.count ?? 0}:${c.label ?? ''}`)
        .join(';');
      return `b|${nbSig}||${cSig}`;
    }
    if (this.activeTab === 'intruders') {
      return (
        `i|${this.snapshot.teleportCards}|` +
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
    return (
      `p|${getLang()}|${this.snapshot.roomCode ?? 'global'}|${this.snapshot.roomTitle ?? ''}|${this.snapshot.connStatus ?? ''}|` +
      `${this.snapshot.localName ?? ''}:${this.snapshot.localOnFoot ? 1 : 0}:${this.snapshot.localAvatarIdx ?? 0}:${this.editingLocalName ? 1 : 0}|` +
      this.snapshot.remotePlayers
        .map((p) => `${p.id}:${p.name}:${p.onFoot ? 1 : 0}:${p.avatarIdx ?? 0}:${p.color ?? ''}`)
        .join(';')
    );
  }

  private renderPanel(force: boolean): void {
    const sig = this.computePanelSignature();
    if (!force && sig === this.panelSig) return;
    if (!force && (this.panelPointerActive || this.editingLocalName)) {
      this.panelRenderDeferred = true;
      return;
    }
    this.panelRenderDeferred = false;
    this.panelSig = sig;
    const prevScroll = this.panelBodyEl.scrollTop;
    this.playersLocalMetaEl = null;
    this.playerMetaEls.clear();
    this.intruderPosEls.clear();
    this.relicMetaEl = null;
    this.panelBodyEl.textContent = '';

    if (this.activeTab === 'markers') {
      this.renderMarkersTab();
    } else if (this.activeTab === 'buildings') {
      this.renderBuildingsTab();
    } else if (this.activeTab === 'intruders') {
      this.renderIntrudersTab();
    } else {
      this.renderPlayersTab();
    }
    if (!force) {
      this.panelBodyEl.scrollTop = prevScroll;
    }
  }

  private formatPlayerMeta(p: WorldMapRemotePlayer): string {
    const spdPart = typeof p.speedKmh === 'number' ? `${Math.max(0, Math.round(p.speedKmh))} km/h · ` : '';
    const distPart = typeof p.distM === 'number' ? `${Math.round(p.distM)}m · ` : '';
    return `${spdPart}${distPart}(${Math.round(p.wx)}, ${Math.round(wrapTrackS(p.ws))})`;
  }

  private updatePanelLiveText(): void {
    if (this.activeTab === 'players') {
      if (this.playersLocalMetaEl) {
        const mySpd = Math.max(0, Math.round(this.snapshot.localSpeedKmh ?? 0));
        this.playersLocalMetaEl.textContent = `${mySpd} km/h · X:${Math.round(this.snapshot.playerWx)} Z:${Math.round(wrapTrackS(this.snapshot.playerWs))}`;
      }
      for (const p of this.snapshot.remotePlayers) {
        const el = this.playerMetaEls.get(`live:${p.id}`);
        if (el) el.textContent = this.formatPlayerMeta(p);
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
          ? `当前实时位置：X ${Math.round(targetWx)}, Z ${Math.round(targetWs)}`
          : `最后记录位置：建筑现场 (${Math.round(targetWx)}, ${Math.round(targetWs)})`;
      }
      return;
    }

    if (this.activeTab === 'markers' && this.relicMetaEl && this.snapshot.activeRelic) {
      const r = this.snapshot.activeRelic;
      const hpPct =
        r.relicMaxHp > 0
          ? Math.max(0, Math.min(100, Math.round((r.relicHp / r.relicMaxHp) * 100)))
          : 100;
      this.relicMetaEl.textContent = `房主: ${r.hostName} · 水晶血量 ${hpPct}% · (${Math.round(r.wx)}, ${Math.round(r.ws)})`;
    }
  }

  private resolveLivePlayer(
    id: string,
    fallback: WorldMapRemotePlayer
  ): WorldMapRemotePlayer {
    return this.snapshot.remotePlayers.find((item) => item.id === id) ?? fallback;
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

  private renderBuildingsTab(): void {
    const form = document.createElement('div');
    form.className = 'vm-home-lobby';
    form.style.gap = '6px';

    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.className = 'vm-home-input';
    nameInput.maxLength = 20;
    nameInput.placeholder = '输入建筑名称（如：海景车库）';
    nameInput.value = this.buildingNameDraft;
    nameInput.addEventListener('input', () => {
      this.buildingNameDraft = nameInput.value;
    });

    const btnRow = document.createElement('div');
    btnRow.style.display = 'grid';
    btnRow.style.gridTemplateColumns = '1fr 1fr';
    btnRow.style.gap = '5px';

    const nameHereBtn = document.createElement('button');
    nameHereBtn.type = 'button';
    nameHereBtn.className = 'vm-home-btn vm-home-btn-primary';
    nameHereBtn.style.height = '26px';
    nameHereBtn.style.fontSize = '10px';
    nameHereBtn.textContent = '命名当前建筑';
    nameHereBtn.addEventListener('click', () => {
      const clean = this.buildingNameDraft.trim();
      if (!clean) {
        this.cb.onToast?.('请先输入建筑名称', 'gold');
        nameInput.focus();
        return;
      }
      this.buildingNameDraft = '';
      void this.cb.onNameBuilding?.(
        clean,
        Math.floor(this.snapshot.playerWx),
        Math.floor(this.snapshot.playerWy ?? 0),
        Math.floor(wrapTrackS(this.snapshot.playerWs))
      );
    });

    const nameSelBtn = document.createElement('button');
    nameSelBtn.type = 'button';
    nameSelBtn.className = 'vm-home-btn vm-home-btn-public';
    nameSelBtn.style.height = '26px';
    nameSelBtn.style.fontSize = '10px';
    nameSelBtn.textContent = '命名地图选点';
    nameSelBtn.addEventListener('click', () => {
      const clean = this.buildingNameDraft.trim();
      if (!clean) {
        this.cb.onToast?.('请先输入建筑名称', 'gold');
        nameInput.focus();
        return;
      }
      const wx = this.selectedWx ?? this.snapshot.playerWx;
      const ws = this.selectedWs ?? wrapTrackS(this.snapshot.playerWs);
      this.buildingNameDraft = '';
      void this.cb.onNameBuilding?.(
        clean,
        Math.floor(wx),
        Math.floor(this.snapshot.playerWy ?? 0),
        Math.floor(wrapTrackS(ws))
      );
    });

    btnRow.append(nameHereBtn, nameSelBtn);
    form.append(nameInput, btnRow);
    this.panelBodyEl.appendChild(form);

    const named = this.snapshot.namedBuildings ?? [];
    for (const nb of named) {
      const card = document.createElement('div');
      card.className = 'vm-eco-card vm-home-lobby';
      card.style.gap = '5px';

      const top = document.createElement('div');
      top.style.display = 'flex';
      top.style.alignItems = 'center';
      top.style.justifyContent = 'space-between';
      top.style.gap = '6px';

      const title = document.createElement('span');
      title.style.fontSize = '11px';
      title.style.fontWeight = '700';
      title.style.color = 'var(--vm-gold)';
      title.textContent = `🏠 ${nb.name}`;

      const coord = document.createElement('span');
      coord.style.fontSize = '10px';
      coord.style.color = 'var(--vm-dim)';
      coord.textContent = `(${nb.gx}, ${nb.gz})`;

      top.append(title, coord);

      const actions = document.createElement('div');
      actions.style.display = 'flex';
      actions.style.gap = '5px';

      const focusBtn = document.createElement('button');
      focusBtn.type = 'button';
      focusBtn.className = 'vm-home-recent-chip';
      focusBtn.textContent = '定位';
      focusBtn.addEventListener('click', () => this.focusPoint(nb.gx + 0.5, nb.gz + 0.5, true));

      const navBtn = document.createElement('button');
      navBtn.type = 'button';
      navBtn.className = 'vm-home-btn vm-home-btn-public';
      navBtn.style.height = '24px';
      navBtn.style.fontSize = '10px';
      navBtn.style.padding = '0 8px';
      navBtn.textContent = '导航';
      navBtn.addEventListener('click', () => {
        this.cb.onNavigateTo?.(nb.gx + 0.5, wrapTrackS(nb.gz + 0.5), nb.name);
        this.close();
      });

      const tpBtn = document.createElement('button');
      tpBtn.type = 'button';
      tpBtn.className = 'vm-home-btn vm-home-btn-primary';
      tpBtn.style.height = '24px';
      tpBtn.style.fontSize = '10px';
      tpBtn.style.flex = '1';
      tpBtn.textContent = '传送';
      tpBtn.addEventListener('click', () => {
        void this.cb.onTeleportTo(nb.gx + 0.5, wrapTrackS(nb.gz + 0.5), nb.name, false);
        this.close();
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'vm-home-btn vm-home-btn-resume';
      delBtn.style.height = '24px';
      delBtn.style.fontSize = '10px';
      delBtn.style.padding = '0 8px';
      delBtn.textContent = '删除';
      delBtn.addEventListener('click', () => {
        void this.cb.onDeleteNamedBuilding?.(nb.id);
      });

      actions.append(focusBtn, navBtn, tpBtn, delBtn);
      card.append(top, actions);
      this.panelBodyEl.appendChild(card);
    }

    // Unnamed detected building clusters for 1-click naming
    const unnamedClusters = this.snapshot.myBuildingCenters.filter((c) => !c.label);
    for (const c of unnamedClusters) {
      const card = document.createElement('div');
      card.className = 'vm-eco-card vm-home-lobby';
      card.style.gap = '5px';

      const top = document.createElement('div');
      top.style.display = 'flex';
      top.style.justifyContent = 'space-between';
      top.style.fontSize = '10px';
      top.innerHTML = `<span style="color:var(--vm-sky);font-weight:700">未命名建筑 (${c.count ?? 1}块)</span><span style="color:var(--vm-dim)">(${Math.round(c.wx)}, ${Math.round(c.ws)})</span>`;

      const row = document.createElement('div');
      row.style.display = 'flex';
      row.style.gap = '5px';

      const quickInput = document.createElement('input');
      quickInput.type = 'text';
      quickInput.className = 'vm-home-input';
      quickInput.style.height = '24px';
      quickInput.style.fontSize = '10px';
      quickInput.maxLength = 20;
      quickInput.placeholder = '输入名称...';

      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'vm-home-btn vm-home-btn-public';
      saveBtn.style.height = '24px';
      saveBtn.style.fontSize = '10px';
      saveBtn.style.padding = '0 10px';
      saveBtn.style.whiteSpace = 'nowrap';
      saveBtn.style.flexShrink = '0';
      saveBtn.textContent = '命名';
      saveBtn.addEventListener('click', () => {
        const nm = quickInput.value.trim();
        if (!nm) {
          quickInput.focus();
          return;
        }
        void this.cb.onNameBuilding?.(
          nm,
          Math.floor(c.wx),
          Math.floor(this.snapshot.playerWy ?? 0),
          Math.floor(wrapTrackS(c.ws))
        );
      });

      row.append(quickInput, saveBtn);
      card.append(top, row);
      this.panelBodyEl.appendChild(card);
    }

    if (named.length === 0 && unnamedClusters.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'vm-home-lobby-empty';
      empty.textContent = '暂无建筑，建造后即可在这里命名并在世界3D挂牌显示';
      this.panelBodyEl.appendChild(empty);
    }
  }

  private renderMarkersTab(): void {
    // Active Multiplayer Co-op Relic Banner Card (pinned at top when a Relic battle is live!)
    const activeRelic = this.snapshot.activeRelic;
    if (activeRelic) {
      const hpPct =
        activeRelic.relicMaxHp > 0
          ? Math.max(0, Math.min(100, Math.round((activeRelic.relicHp / activeRelic.relicMaxHp) * 100)))
          : 100;
      const card = document.createElement('div');
      card.className = 'vm-eco-card vm-home-lobby vm-map-card';
      card.style.borderColor = 'var(--vm-cyan)';
      card.style.background = 'var(--vm-paper), #e8efe9';
      card.style.marginBottom = '4px';

      const title = document.createElement('div');
      title.style.cssText = 'font-size:12px;font-weight:800;color:var(--vm-cyan);display:flex;justify-content:space-between;align-items:center;gap:6px;';
      title.textContent = `🏛️ 联机遗迹 · WAVE ${activeRelic.wave}`;
      const badge = document.createElement('span');
      badge.className = 'vm-map-badge';
      badge.style.cssText = 'background:rgba(75,107,50,0.16);color:var(--vm-green);border-color:var(--vm-green);';
      badge.textContent = `${activeRelic.coopCount}人协防`;
      title.appendChild(badge);

      const meta = document.createElement('div');
      meta.className = 'vm-map-card-meta';
      meta.textContent = `房主: ${activeRelic.hostName} · 水晶血量 ${hpPct}% · (${Math.round(activeRelic.wx)}, ${Math.round(activeRelic.ws)})`;
      this.relicMetaEl = meta;

      const actions = document.createElement('div');
      actions.className = 'vm-map-card-actions';

      const locBtn = document.createElement('button');
      locBtn.type = 'button';
      locBtn.className = 'vm-home-recent-chip vm-map-btn';
      locBtn.style.flex = '1';
      locBtn.textContent = '定位';
      locBtn.addEventListener('click', () => {
        this.focusPoint(activeRelic.wx, activeRelic.ws, true);
      });

      const navBtn = document.createElement('button');
      navBtn.type = 'button';
      navBtn.className = 'vm-home-btn vm-home-btn-public vm-map-btn';
      navBtn.style.flex = '1';
      navBtn.textContent = '🧭 导航';
      navBtn.addEventListener('click', () => {
        this.cb.onNavigateTo?.(activeRelic.wx, activeRelic.ws, `联机遗迹 W${activeRelic.wave}`);
      });

      actions.append(locBtn, navBtn);

      if (!activeRelic.isLocalJoined && this.cb.onJoinCoopRelic) {
        const joinBtn = document.createElement('button');
        joinBtn.type = 'button';
        joinBtn.className = 'vm-home-btn vm-home-btn-primary vm-map-btn';
        joinBtn.style.flex = '1.4';
        joinBtn.textContent = '⚡ 免费传送协防';
        joinBtn.addEventListener('click', () => {
          this.cb.onJoinCoopRelic?.();
        });
        actions.appendChild(joinBtn);
      }

      card.append(title, meta, actions);
      this.panelBodyEl.appendChild(card);
    }

    // Permanent 3D Victoria Arcade (维多利亚娱乐城) Landmark Card with Free Teleport & Direct Entry
    const arcade = this.snapshot.arcadeCity;
    if (arcade) {
      const isZh = getLang() === 'zh';
      const arcadeLabel = isZh
        ? arcade.labelZh || '维多利亚娱乐城'
        : arcade.labelEn || 'Victoria Arcade';
      const card = document.createElement('div');
      card.className = 'vm-eco-card vm-home-lobby vm-map-card';
      card.dataset.mapLandmark = 'arcade-city';
      card.style.borderColor = 'var(--vm-ochre)';
      card.style.background = 'var(--vm-paper), var(--vm-page-hi)';
      card.style.marginBottom = '4px';

      const title = document.createElement('div');
      title.style.cssText =
        'font-size:12px;font-weight:800;color:var(--vm-accent);display:flex;justify-content:space-between;align-items:center;gap:6px;';
      title.textContent = arcadeLabel;
      const badge = document.createElement('span');
      badge.className = 'vm-map-badge';
      badge.style.cssText =
        'background:rgba(47,110,108,0.14);color:var(--vm-cyan);border-color:var(--vm-cyan);';
      badge.textContent = isZh ? '6大房间' : '6 ROOMS';
      title.appendChild(badge);

      const meta = document.createElement('div');
      meta.className = 'vm-map-card-meta';
      meta.textContent = isZh
        ? `雪球吞噬大作战(3房) · CS 1.6(3房) · (${Math.round(arcade.wx)}, ${Math.round(arcade.ws)})`
        : `Snowball Arena(3) · CS 1.6(3) · (${Math.round(arcade.wx)}, ${Math.round(arcade.ws)})`;

      const actions = document.createElement('div');
      actions.className = 'vm-map-card-actions';

      const locBtn = document.createElement('button');
      locBtn.type = 'button';
      locBtn.className = 'vm-home-recent-chip vm-map-btn';
      locBtn.style.flex = '0.8';
      locBtn.textContent = isZh ? '定位' : 'LOCATE';
      locBtn.addEventListener('click', () => {
        this.focusPoint(arcade.wx, arcade.ws, true);
      });

      const navBtn = document.createElement('button');
      navBtn.type = 'button';
      navBtn.className = 'vm-home-btn vm-home-btn-public vm-map-btn';
      navBtn.style.flex = '1';
      navBtn.textContent = isZh ? '导航' : 'NAV';
      navBtn.addEventListener('click', () => {
        this.cb.onNavigateTo?.(
          arcade.entranceWx,
          arcade.entranceWs,
          arcadeLabel
        );
      });

      const tpBtn = document.createElement('button');
      tpBtn.type = 'button';
      tpBtn.className = 'vm-home-btn vm-home-btn-primary vm-map-btn';
      tpBtn.dataset.mapAction = 'teleport-arcade';
      tpBtn.style.flex = '1.25';
      tpBtn.textContent = isZh ? '免费传送门口' : 'FREE TELEPORT';
      tpBtn.addEventListener('click', () => {
        void this.cb.onTeleportTo(
          arcade.entranceWx,
          arcade.entranceWs,
          arcadeLabel,
          false
        );
      });

      actions.append(locBtn, navBtn, tpBtn);

      if (this.cb.onOpenArcadeCity) {
        const enterBtn = document.createElement('button');
        enterBtn.type = 'button';
        enterBtn.className = 'vm-home-btn vm-home-btn-public vm-map-btn';
        enterBtn.dataset.mapAction = 'enter-arcade';
        enterBtn.style.flex = '1 1 100%';
        enterBtn.style.borderColor = 'var(--vm-gold)';
        enterBtn.style.color = 'var(--vm-gold)';
        enterBtn.textContent = isZh ? '直接进入维多利亚娱乐城大厅' : 'ENTER VICTORIA ARCADE LOBBY';
        enterBtn.addEventListener('click', () => {
          this.close();
          this.cb.onOpenArcadeCity?.();
        });
        actions.appendChild(enterBtn);
      }

      card.append(title, meta, actions);
      this.panelBodyEl.appendChild(card);
    }

    // Add marker form
    const form = document.createElement('div');
    form.className = 'vm-home-lobby';
    form.style.gap = '6px';

    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.className = 'vm-home-input';
    nameInput.maxLength = 24;
    nameInput.placeholder = '标记名称（如：海边车库、秘密基地）';
    nameInput.value = this.markerNameDraft;
    nameInput.addEventListener('input', () => {
      this.markerNameDraft = nameInput.value;
    });

    const colorRow = document.createElement('div');
    colorRow.style.display = 'flex';
    colorRow.style.alignItems = 'center';
    colorRow.style.gap = '5px';
    colorRow.style.flexWrap = 'wrap';

    for (const hex of MARKER_PRESET_COLORS) {
      const sw = document.createElement('button');
      sw.type = 'button';
      sw.style.width = '20px';
      sw.style.height = '20px';
      sw.style.padding = '0';
      sw.style.cursor = 'pointer';
      sw.style.background = hex;
      sw.style.border =
        this.markerColorDraft === hex ? '2px solid #ffffff' : '2px solid var(--vm-steel)';
      sw.addEventListener('click', () => {
        this.markerColorDraft = hex;
        this.renderPanel(true);
      });
      colorRow.appendChild(sw);
    }

    const customPicker = document.createElement('input');
    customPicker.type = 'color';
    customPicker.value = this.markerColorDraft;
    customPicker.style.width = '24px';
    customPicker.style.height = '20px';
    customPicker.style.padding = '0';
    customPicker.style.border = '1px solid var(--vm-steel)';
    customPicker.style.background = 'transparent';
    customPicker.addEventListener('input', () => {
      this.markerColorDraft = customPicker.value;
    });
    colorRow.appendChild(customPicker);

    const btnRow = document.createElement('div');
    btnRow.style.display = 'grid';
    btnRow.style.gridTemplateColumns = '1fr 1fr';
    btnRow.style.gap = '5px';

    const addCurBtn = document.createElement('button');
    addCurBtn.type = 'button';
    addCurBtn.className = 'vm-home-btn vm-home-btn-primary';
    addCurBtn.style.height = '26px';
    addCurBtn.style.fontSize = '10px';
    addCurBtn.textContent = '标记当前位置';
    addCurBtn.addEventListener('click', () => {
      const wx = this.snapshot.playerWx;
      const wy = this.snapshot.playerWy ?? 0;
      const ws = wrapTrackS(this.snapshot.playerWs);
      const name = this.markerNameDraft.trim() || `据点 (${Math.round(wx)}, ${Math.round(ws)})`;
      this.markerNameDraft = '';
      void this.cb.onAddMarker(name, wx, wy, ws, this.markerColorDraft);
    });

    const addSelBtn = document.createElement('button');
    addSelBtn.type = 'button';
    addSelBtn.className = 'vm-home-btn vm-home-btn-public';
    addSelBtn.style.height = '26px';
    addSelBtn.style.fontSize = '10px';
    addSelBtn.textContent = '标记地图选点';
    addSelBtn.addEventListener('click', () => {
      const wx = this.selectedWx ?? this.snapshot.playerWx;
      const wy = this.snapshot.playerWy ?? 0;
      const ws = this.selectedWs ?? wrapTrackS(this.snapshot.playerWs);
      const name = this.markerNameDraft.trim() || `点位 (${Math.round(wx)}, ${Math.round(ws)})`;
      this.markerNameDraft = '';
      void this.cb.onAddMarker(name, wx, wy, ws, this.markerColorDraft);
    });

    btnRow.append(addCurBtn, addSelBtn);
    form.append(nameInput, colorRow, btnRow);
    this.panelBodyEl.appendChild(form);

    // Saved markers list
    if (this.snapshot.markers.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'vm-home-lobby-empty';
      empty.textContent = '暂无地图标记，点击地图或“标记当前位置”即可快速收藏坐标！';
      this.panelBodyEl.appendChild(empty);
      return;
    }

    for (const mk of this.snapshot.markers) {
      const card = document.createElement('div');
      card.className = 'vm-eco-card vm-home-lobby';
      card.style.gap = '5px';

      const top = document.createElement('div');
      top.style.display = 'flex';
      top.style.alignItems = 'center';
      top.style.justifyContent = 'space-between';
      top.style.gap = '6px';

      const left = document.createElement('div');
      left.style.display = 'flex';
      left.style.alignItems = 'center';
      left.style.gap = '6px';
      left.style.minWidth = '0';

      const dot = document.createElement('span');
      dot.style.width = '10px';
      dot.style.height = '10px';
      dot.style.flexShrink = '0';
      dot.style.background = mk.color || '#ffbe3b';
      dot.style.border = '1px solid #fff';

      const title = document.createElement('span');
      title.style.fontSize = '11px';
      title.style.fontWeight = '700';
      title.style.overflow = 'hidden';
      title.style.textOverflow = 'ellipsis';
      title.style.whiteSpace = 'nowrap';
      title.textContent = mk.name;

      left.append(dot, title);

      const coord = document.createElement('span');
      coord.style.fontSize = '10px';
      coord.style.color = 'var(--vm-dim)';
      coord.style.flexShrink = '0';
      coord.textContent = `(${Math.round(mk.wx)}, ${Math.round(wrapTrackS(mk.ws))})`;

      top.append(left, coord);

      const actions = document.createElement('div');
      actions.style.display = 'flex';
      actions.style.gap = '5px';

      const focusBtn = document.createElement('button');
      focusBtn.type = 'button';
      focusBtn.className = 'vm-home-recent-chip';
      focusBtn.textContent = '定位';
      focusBtn.addEventListener('click', () => this.focusPoint(mk.wx, mk.ws, true));

      const navBtn = document.createElement('button');
      navBtn.type = 'button';
      navBtn.className = 'vm-home-btn vm-home-btn-public';
      navBtn.style.height = '24px';
      navBtn.style.fontSize = '10px';
      navBtn.style.padding = '0 8px';
      navBtn.textContent = '导航';
      navBtn.addEventListener('click', () => {
        this.cb.onNavigateTo?.(mk.wx, wrapTrackS(mk.ws), mk.name);
        this.close();
      });

      const tpBtn = document.createElement('button');
      tpBtn.type = 'button';
      tpBtn.className = 'vm-home-btn vm-home-btn-primary';
      tpBtn.style.height = '24px';
      tpBtn.style.fontSize = '10px';
      tpBtn.style.flex = '1';
      tpBtn.textContent = '传送';
      tpBtn.addEventListener('click', () => {
        void this.cb.onTeleportTo(mk.wx, wrapTrackS(mk.ws), mk.name, false);
        this.close();
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'vm-home-btn vm-home-btn-resume';
      delBtn.style.height = '24px';
      delBtn.style.fontSize = '10px';
      delBtn.style.padding = '0 8px';
      delBtn.textContent = '删除';
      delBtn.addEventListener('click', () => {
        void this.cb.onDeleteMarker(mk.id);
      });

      actions.append(focusBtn, navBtn, tpBtn, delBtn);
      card.append(top, actions);
      this.panelBodyEl.appendChild(card);
    }
  }

  private renderIntrudersTab(): void {
    const cards = Math.max(0, Math.floor(this.snapshot.teleportCards ?? 0));

    // Teleport Card status header
    const bar = document.createElement('div');
    bar.className = 'vm-home-lobby';
    bar.style.flexDirection = 'row';
    bar.style.alignItems = 'center';
    bar.style.justifyContent = 'space-between';
    bar.style.gap = '6px';

    const countEl = document.createElement('span');
    countEl.style.fontSize = '11px';
    countEl.style.fontWeight = '700';
    countEl.style.color = cards > 0 ? 'var(--vm-sky)' : 'var(--vm-crimson)';
    countEl.textContent = `🎫 传送卡: ${cards} 张`;

    bar.appendChild(countEl);

    if (this.cb.onOpenShop) {
      const shopBtn = document.createElement('button');
      shopBtn.type = 'button';
      shopBtn.className = cards === 0 ? 'vm-home-btn vm-home-btn-primary' : 'vm-home-recent-chip';
      shopBtn.style.height = '24px';
      shopBtn.style.fontSize = '10px';
      shopBtn.textContent = cards === 0 ? '去商店购买传送卡' : '商店补充';
      shopBtn.addEventListener('click', () => {
        this.close();
        this.cb.onOpenShop?.();
      });
      bar.appendChild(shopBtn);
    }
    this.panelBodyEl.appendChild(bar);

    if (this.snapshot.intruders.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'vm-home-lobby-empty';
      empty.textContent = '你的建筑目前很安全，暂无入侵破坏记录！';
      this.panelBodyEl.appendChild(empty);
      return;
    }

    for (const rec of this.snapshot.intruders) {
      const card = document.createElement('div');
      card.className = 'vm-intruder-card vm-eco-card vm-home-lobby';
      card.style.borderColor = 'var(--vm-crimson)';
      card.style.gap = '5px';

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
      top.style.display = 'flex';
      top.style.alignItems = 'center';
      top.style.justifyContent = 'space-between';
      top.style.gap = '6px';

      const nameEl = document.createElement('span');
      nameEl.style.fontSize = '12px';
      nameEl.style.fontWeight = '700';
      nameEl.style.color = 'var(--vm-crimson)';
      nameEl.textContent = `⚠ ${rec.intruderName}`;

      const statusTag = document.createElement('span');
      statusTag.className = 'vm-map-badge';
      statusTag.style.background = rec.online ? 'rgba(166, 58, 53, 0.16)' : 'rgba(122, 89, 66, 0.14)';
      statusTag.style.borderColor = rec.online ? 'var(--vm-crimson)' : 'var(--vm-steel)';
      statusTag.style.color = rec.online ? 'var(--vm-crimson)' : 'var(--vm-dim)';
      statusTag.textContent = rec.online ? '在线追踪中' : '离线';

      top.append(nameEl, statusTag);

      const detail1 = document.createElement('div');
      detail1.style.fontSize = '10px';
      detail1.style.color = 'var(--vm-text)';
      const actionLabel = rec.action === 'overwrite' ? '覆盖了' : '破坏了';
      const bldPrefix = rec.buildingName ? `「${rec.buildingName}」` : '';
      detail1.textContent = `${bldPrefix}${actionLabel} ${blk.zhName} · (${rec.gx}, ${rec.gy}, ${rec.gz}) · ${formatTimeAgo(rec.createdAt)}`;

      const detail2 = document.createElement('div');
      detail2.style.fontSize = '10px';
      detail2.style.color = hasLive ? 'var(--vm-cyan)' : 'var(--vm-dim)';
      detail2.textContent = hasLive
        ? `当前实时位置：X ${Math.round(targetWx)}, Z ${Math.round(targetWs)}`
        : `最后记录位置：建筑现场 (${Math.round(siteWx)}, ${Math.round(siteWs)})`;
      this.intruderPosEls.set(rec.id, detail2);

      const actions = document.createElement('div');
      actions.style.display = 'flex';
      actions.style.flexWrap = 'wrap';
      actions.style.gap = '5px';

      const chaseBtn = document.createElement('button');
      chaseBtn.type = 'button';
      chaseBtn.className = 'vm-home-btn vm-home-btn-primary';
      chaseBtn.style.height = '26px';
      chaseBtn.style.fontSize = '10px';
      chaseBtn.style.flex = '1 1 130px';
      chaseBtn.style.borderColor = 'var(--vm-crimson)';
      chaseBtn.textContent = cards > 0 ? '用传送卡追击传送 (-1卡)' : '传送卡不足';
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
      navBtn.className = 'vm-home-btn vm-home-btn-public';
      navBtn.style.height = '26px';
      navBtn.style.fontSize = '10px';
      navBtn.style.padding = '0 8px';
      navBtn.textContent = '导航';
      navBtn.addEventListener('click', () => {
        const live = this.resolveIntruderTarget(rec.id, targetWx, targetWs);
        this.cb.onNavigateTo?.(live.wx, live.ws, `追踪 ${rec.intruderName}`);
        this.close();
      });

      const locBtn = document.createElement('button');
      locBtn.type = 'button';
      locBtn.className = 'vm-home-recent-chip';
      locBtn.textContent = '定位';
      locBtn.addEventListener('click', () => {
        const live = this.resolveIntruderTarget(rec.id, targetWx, targetWs);
        this.focusPoint(live.wx, live.ws, true);
      });

      const dismissBtn = document.createElement('button');
      dismissBtn.type = 'button';
      dismissBtn.className = 'vm-home-btn vm-home-btn-resume';
      dismissBtn.style.height = '26px';
      dismissBtn.style.fontSize = '10px';
      dismissBtn.style.padding = '0 7px';
      dismissBtn.textContent = '清除';
      dismissBtn.addEventListener('click', () => {
        void this.cb.onDismissIntruder(rec.id);
      });

      actions.append(chaseBtn, navBtn, locBtn, dismissBtn);
      card.append(top, detail1, detail2, actions);
      this.panelBodyEl.appendChild(card);
    }
  }

  private commitLocalNameEdit(): void {
    const clean = this.localNameDraft.trim().slice(0, 14);
    this.editingLocalName = false;
    if (clean.length > 0 && clean !== (this.snapshot.localName ?? '')) {
      this.snapshot = { ...this.snapshot, localName: clean };
      this.cb.onNameChange?.(clean);
    }
    this.renderPanel(true);
  }

  private renderPlayersTab(): void {
    const isZh = getLang() === 'zh';
    const roomLabel = this.snapshot.roomTitle || this.snapshot.roomCode || 'global';
    const conn = this.snapshot.connStatus ?? 'connecting';
    const onlineHumans = this.snapshot.remotePlayers.length + 1;

    // 1. Room & Live Multiplayer Status Header
    const roomBar = document.createElement('div');
    roomBar.className = 'vm-home-lobby vm-map-room-bar';
    roomBar.dataset.mapSection = 'players-room-header';
    roomBar.style.borderColor = conn === 'online' ? 'var(--vm-green)' : 'var(--vm-ochre)';

    const roomTop = document.createElement('div');
    roomTop.className = 'vm-map-card-top';

    const roomTitleEl = document.createElement('div');
    roomTitleEl.className = 'vm-map-room-title';
    roomTitleEl.textContent = isZh ? `🌐 房间: ${roomLabel}` : `🌐 ROOM: ${roomLabel}`;

    const connBadge = document.createElement('span');
    connBadge.className = 'vm-map-badge';
    connBadge.style.borderColor = conn === 'online' ? 'var(--vm-green)' : conn === 'offline' ? 'var(--vm-crimson)' : 'var(--vm-gold)';
    connBadge.style.color = conn === 'online' ? 'var(--vm-green)' : conn === 'offline' ? 'var(--vm-crimson)' : 'var(--vm-gold)';
    connBadge.style.background =
      conn === 'online'
        ? 'rgba(75, 107, 50, 0.16)'
        : conn === 'offline'
          ? 'rgba(166, 58, 53, 0.15)'
          : 'rgba(217, 164, 65, 0.18)';
    connBadge.textContent =
      conn === 'online'
        ? isZh
          ? `● 在线 ${onlineHumans}人`
          : `● ONLINE ${onlineHumans}`
        : conn === 'offline'
          ? isZh
            ? '● 离线'
            : '● OFFLINE'
          : isZh
            ? '● 连接中...'
            : '● CONNECTING...';

    roomTop.append(roomTitleEl, connBadge);

    const roomActions = document.createElement('div');
    roomActions.className = 'vm-map-card-actions';

    if (this.cb.onCopyRoomLink) {
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'vm-home-btn vm-home-btn-public vm-map-btn';
      copyBtn.dataset.mapAction = 'copy-room-link';
      copyBtn.style.flex = '1';
      copyBtn.textContent = isZh ? '📋 复制邀请链接' : '📋 INVITE LINK';
      copyBtn.addEventListener('click', () => {
        this.cb.onCopyRoomLink?.();
      });
      roomActions.appendChild(copyBtn);
    }

    if (this.cb.onOpenRoomLobby) {
      const lobbyBtn = document.createElement('button');
      lobbyBtn.type = 'button';
      lobbyBtn.className = 'vm-home-recent-chip vm-map-btn';
      lobbyBtn.dataset.mapAction = 'open-room-lobby';
      lobbyBtn.textContent = isZh ? '🏠 切换房间' : '🏠 ROOMS';
      lobbyBtn.addEventListener('click', () => {
        this.close();
        this.cb.onOpenRoomLobby?.();
      });
      roomActions.appendChild(lobbyBtn);
    }

    roomBar.append(roomTop);
    if (roomActions.childElementCount > 0) {
      roomBar.append(roomActions);
    }
    this.panelBodyEl.appendChild(roomBar);

    const makeAvatarImg = (id: string | undefined, avatarIdx: number | undefined, borderColor: string): HTMLImageElement => {
      const img = document.createElement('img');
      img.className = 'vm-map-avatar';
      img.width = 34;
      img.height = 34;
      img.alt = '';
      img.draggable = false;
      img.style.borderColor = borderColor;
      const safeIdx = typeof avatarIdx === 'number' && Number.isFinite(avatarIdx) ? avatarIdx : 0;
      img.src = id ? getRiderAvatarDataUrl(id, safeIdx, 1) : getAvatarDataUrl(safeIdx, 1);
      return img;
    };

    // 2. Local player card (with inline rename support!)
    const meCard = document.createElement('div');
    meCard.className = 'vm-eco-card vm-home-lobby vm-map-card is-local';
    meCard.dataset.playerCard = 'local';

    const meTop = document.createElement('div');
    meTop.className = 'vm-map-card-top';

    const meLeft = document.createElement('div');
    meLeft.className = 'vm-map-card-left';

    const meAvatar = makeAvatarImg(this.snapshot.localId, this.snapshot.localAvatarIdx, '#ffbe3b');
    const meInfo = document.createElement('div');
    meInfo.className = 'vm-map-card-info';

    const meTitle = document.createElement('div');
    meTitle.className = 'vm-map-card-title is-local';
    const myName = this.snapshot.localName || (isZh ? '我' : 'ME');
    const myMode = this.snapshot.localOnFoot
      ? isZh
        ? '步行'
        : 'ON FOOT'
      : isZh
        ? '骑行'
        : 'RIDING';
    meTitle.textContent = `★ ${myName} (${isZh ? '我' : 'YOU'} · ${myMode})`;

    const meCoord = document.createElement('div');
    meCoord.className = 'vm-map-card-meta';
    const mySpd = Math.max(0, Math.round(this.snapshot.localSpeedKmh ?? 0));
    meCoord.textContent = `${mySpd} km/h · X:${Math.round(this.snapshot.playerWx)} Z:${Math.round(wrapTrackS(this.snapshot.playerWs))}`;
    this.playersLocalMetaEl = meCoord;

    meInfo.append(meTitle, meCoord);
    meLeft.append(meAvatar, meInfo);
    meTop.append(meLeft);
    meCard.appendChild(meTop);

    if (this.editingLocalName && this.cb.onNameChange) {
      const renameRow = document.createElement('div');
      renameRow.className = 'vm-map-rename-row';

      const nameInput = document.createElement('input');
      nameInput.type = 'text';
      nameInput.maxLength = 14;
      nameInput.className = 'vm-home-input vm-map-rename-input';
      nameInput.placeholder = isZh ? '输入新昵称 (最多14字)' : 'New nickname (max 14)';
      nameInput.value = this.localNameDraft;
      nameInput.spellcheck = false;
      nameInput.autocomplete = 'off';
      nameInput.addEventListener('input', () => {
        this.localNameDraft = nameInput.value;
      });
      nameInput.addEventListener('keydown', (e: KeyboardEvent) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          this.commitLocalNameEdit();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          this.editingLocalName = false;
          this.renderPanel(true);
        }
      });

      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'vm-home-btn vm-home-btn-primary vm-map-btn';
      saveBtn.dataset.mapAction = 'save-name';
      saveBtn.textContent = isZh ? '保存' : 'SAVE';
      saveBtn.addEventListener('click', () => this.commitLocalNameEdit());

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'vm-home-btn vm-home-btn-resume vm-map-btn';
      cancelBtn.textContent = isZh ? '取消' : 'CANCEL';
      cancelBtn.addEventListener('click', () => {
        this.editingLocalName = false;
        this.renderPanel(true);
      });

      renameRow.append(nameInput, saveBtn, cancelBtn);
      meCard.appendChild(renameRow);

      window.requestAnimationFrame(() => {
        nameInput.focus();
        nameInput.select();
      });
    } else {
      const meActions = document.createElement('div');
      meActions.className = 'vm-map-card-actions';

      if (this.cb.onNameChange) {
        const renameBtn = document.createElement('button');
        renameBtn.type = 'button';
        renameBtn.className = 'vm-home-btn vm-home-btn-public vm-map-btn';
        renameBtn.dataset.mapAction = 'edit-name';
        renameBtn.style.flex = '1';
        renameBtn.textContent = isZh ? '✏️ 修改名字' : '✏️ RENAME';
        renameBtn.addEventListener('click', () => {
          this.localNameDraft = this.snapshot.localName || '';
          this.editingLocalName = true;
          this.renderPanel(true);
        });
        meActions.appendChild(renameBtn);
      }

      const meBtn = document.createElement('button');
      meBtn.type = 'button';
      meBtn.className = 'vm-home-recent-chip vm-map-btn';
      meBtn.textContent = isZh ? '🎯 定位自己' : '🎯 CENTER';
      meBtn.addEventListener('click', () => {
        this.centerOnPlayer();
        this.setMobileView('map');
      });
      meActions.appendChild(meBtn);

      meCard.appendChild(meActions);
    }

    this.panelBodyEl.appendChild(meCard);

    // 3. Live Online Real Players Section (human players only — no AI clutter)
    const humanHeading = document.createElement('div');
    humanHeading.className = 'vm-map-section-title';
    humanHeading.textContent = isZh
      ? `👥 在线玩家 (${this.snapshot.remotePlayers.length})`
      : `👥 ONLINE PLAYERS (${this.snapshot.remotePlayers.length})`;
    this.panelBodyEl.appendChild(humanHeading);

    if (this.snapshot.remotePlayers.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'vm-home-lobby-empty vm-map-empty';
      empty.textContent = isZh
        ? '当前房间暂无其他玩家，复制上方邀请链接发给好友即可联机汇合！'
        : 'No other live players in this room yet — share the invite link above to ride together!';
      this.panelBodyEl.appendChild(empty);
    } else {
      for (const p of this.snapshot.remotePlayers) {
        this.panelBodyEl.appendChild(this.buildPlayerRosterCard(p, makeAvatarImg, isZh));
      }
    }
  }

  private buildPlayerRosterCard(
    p: WorldMapRemotePlayer,
    makeAvatarImg: (id: string | undefined, avatarIdx: number | undefined, borderColor: string) => HTMLImageElement,
    isZh: boolean
  ): HTMLDivElement {
    const card = document.createElement('div');
    card.className = 'vm-eco-card vm-home-lobby vm-map-card is-live';
    card.dataset.playerCard = 'live';

    const top = document.createElement('div');
    top.className = 'vm-map-card-top';

    const left = document.createElement('div');
    left.className = 'vm-map-card-left';

    const borderCol = p.color || '#38e2d4';
    const avatar = makeAvatarImg(p.id, p.avatarIdx, borderCol);

    const info = document.createElement('div');
    info.className = 'vm-map-card-info';

    const nameRow = document.createElement('div');
    nameRow.className = 'vm-map-card-name-row';

    const nameEl = document.createElement('span');
    nameEl.className = 'vm-map-card-title';
    nameEl.textContent = p.name;

    const tag = document.createElement('span');
    tag.className = 'vm-map-tag';
    tag.textContent = p.onFoot ? (isZh ? '步行' : 'FOOT') : isZh ? '在线' : 'LIVE';

    nameRow.append(nameEl, tag);

    const meta = document.createElement('div');
    meta.className = 'vm-map-card-meta';
    meta.textContent = this.formatPlayerMeta(p);
    this.playerMetaEls.set(`live:${p.id}`, meta);

    info.append(nameRow, meta);
    left.append(avatar, info);
    top.append(left);

    const btns = document.createElement('div');
    btns.className = 'vm-map-card-actions';

    const locBtn = document.createElement('button');
    locBtn.type = 'button';
    locBtn.className = 'vm-home-recent-chip vm-map-btn';
    locBtn.textContent = isZh ? '定位' : 'LOCATE';
    locBtn.addEventListener('click', () => {
      const cur = this.resolveLivePlayer(p.id, p);
      this.focusPoint(cur.wx, cur.ws, true);
    });

    const navBtn = document.createElement('button');
    navBtn.type = 'button';
    navBtn.className = 'vm-home-btn vm-home-btn-public vm-map-btn';
    navBtn.textContent = isZh ? '导航' : 'NAV';
    navBtn.addEventListener('click', () => {
      const cur = this.resolveLivePlayer(p.id, p);
      this.cb.onNavigateTo?.(cur.wx, wrapTrackS(cur.ws), cur.name);
      this.close();
    });

    const tpBtn = document.createElement('button');
    tpBtn.type = 'button';
    tpBtn.className = 'vm-home-btn vm-home-btn-primary vm-map-btn vm-map-btn-tp';
    tpBtn.dataset.mapAction = 'teleport-player';
    tpBtn.textContent = isZh ? '⚡ 传送汇合' : '⚡ TELEPORT';
    tpBtn.addEventListener('click', () => {
      const cur = this.resolveLivePlayer(p.id, p);
      void this.cb.onTeleportTo(cur.wx, wrapTrackS(cur.ws), cur.name, false, undefined, true);
      this.close();
    });

    btns.append(locBtn, navBtn, tpBtn);
    card.append(top, btns);
    return card;
  }
}
