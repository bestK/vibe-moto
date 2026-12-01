/**
 * Reusable, multi-touch-safe, multi-layer SVG radial fan wheel (`RadialWheelOverlay`).
 *
 * Supports:
 * - Long-press (default 220ms) on any trigger button (`bindTrigger`) to open a concentric
 *   multi-layer fan anchored at the trigger's exact viewport center, while quick taps (<220ms)
 *   fire `onTap()`.
 * - Strict per-pointer isolation (`setPointerCapture(e.pointerId)` + `activePointerId`) so
 *   a left-thumb joystick and right-thumb radial wheel work simultaneously with zero interference.
 * - Viewport-aware auto-fit fan geometry guaranteed to stay 100% visible on both
 *   390x844 mobile portrait and 844x390 mobile landscape.
 * - Radial layer switching with +/-7px hysteresis and layer-locked angular slot selection
 *   (prevents accidental slot jumps while crossing between concentric rings).
 * - Return-to-center cancellation (`r < cancelR` or outside angular fan) without casting or
 *   overwriting `localStorage` per-layer selection memory.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
const DEFAULT_LONG_PRESS_MS = 220;
const DEFAULT_CANCEL_RADIUS = 44;
const DEFAULT_LAYER_THICKNESS = 56;
const DEFAULT_LAYER_GAP = 4;
const DEFAULT_LAYER_HYSTERESIS = 7;
const DEFAULT_ANGLE_TOLERANCE_DEG = 8;
const DEFAULT_START_ANGLE_DEG = 180;
const DEFAULT_END_ANGLE_DEG = 295;
const DEFAULT_CANCEL_TEXT = '回中心取消';
const LIVE_REFRESH_INTERVAL_MS = 120;
const AIM_ENTER_MARGIN_PX = 14;
const AIM_EXIT_MARGIN_PX = 4;
const AIM_MAX_ARROW_EXTRA_PX = 95;
const AIM_POWER_RANGE_PX = 90;
const AIM_VIEWPORT_PAD_PX = 16;

export interface RadialWheelItem {
  /** Unique identifier (e.g. AbilityId or String(BlockType)) */
  id: string;
  /** Short 2-4 char label rendered inside the SVG sector (falls back to first 4 chars of label) */
  shortLabel?: string;
  /** Full display name shown in the floating status badge */
  label: string;
  /** Optional accent color CSS string (e.g. '#a855f7' or '#5ab552') */
  accentColor?: string;
  /** Optional inline SVG icon markup (e.g. 24x24 ability glyph using currentColor) */
  iconSvg?: string;
  /** Optional swatch image data URL (e.g. voxel block texture from getBlockSwatchUrl) */
  swatchUrl?: string;
  /** Optional solid swatch fill color fallback when swatchUrl is omitted */
  swatchColor?: string;
  /** Optional cooldown or count badge text (e.g. '3.2s', '24', '∞') */
  badgeText?: string;
  /** Visually dimmed (e.g. skill on cooldown or block count 0) while still readable */
  isDisabled?: boolean;
  /** Optional caller metadata */
  meta?: unknown;
}

export interface RadialWheelLayer {
  /** Optional layer display code (defaults to 'L1', 'L2', ...) */
  label?: string;
  /** Ordered items inside this concentric layer (typically 5 slots) */
  items: readonly RadialWheelItem[];
}

export interface RadialWheelSelection {
  layer: number;
  slot: number;
  slots: number[];
  item: RadialWheelItem;
}

export interface RadialWheelAim {
  /** Relative heading offset from straight UP/forward (radians): 0 = UP, + = right, - = left, +/-PI = backward */
  angleRad: number;
  /** Screen vector angle in degrees: 0 = right, -90 (270) = straight UP */
  screenAngleDeg: number;
  /** Normalized reach 0..1 based on drag distance past the fan rim: clamp((r - aimEnterR) / 90, 0.15, 1) */
  power: number;
  /** Horizontal pointer offset from trigger center (clientX - cx) */
  dx: number;
  /** Vertical pointer offset from trigger center (clientY - cy) */
  dy: number;
}

export interface RadialWheelHoverMeta {
  isLayerSwitch: boolean;
  enteringAim?: boolean;
}

export interface RadialWheelCloseInfo {
  cancelled: boolean;
  confirmed: boolean;
}

export interface RadialWheelBindOptions {
  /** Fired on quick tap (pointerup before longPressMs) */
  onTap?: () => void;
  /** Optional per-trigger override for selection callback */
  onSelect?: (selection: RadialWheelSelection, aim?: RadialWheelAim | null) => void;
  /** Optional per-trigger long-press threshold override (ms) */
  longPressMs?: number;
  /** Optional predicate to gate opening the wheel (tap still fires if false) */
  canOpenWheel?: () => boolean;
  /** Optional callback mirroring trigger pressed visual state */
  onPressChange?: (pressed: boolean) => void;
  /** Optional per-trigger preferred fan start angle (degrees) */
  startAngleDeg?: number;
  /** Optional per-trigger preferred fan end angle (degrees) */
  endAngleDeg?: number;
}

export interface RadialWheelConfig {
  /** localStorage key persisting `{ layer, slots }` (e.g. 'vm-skill-wheel-v1') */
  storageKey: string;
  /** Optional wheel kind class suffix (e.g. 'skill' | 'material') */
  kind?: string;
  /** Provider returning the concentric layers & live item states (cooldowns/counts) */
  getLayers: () => readonly RadialWheelLayer[];
  /** Long-press threshold in ms (default: 220) */
  longPressMs?: number;
  /** Inner cancel circle radius in px (default: 44) */
  cancelRadius?: number;
  /** Thickness of each concentric ring in px (default: 56) */
  layerThickness?: number;
  /** Radial gap between concentric rings in px (default: 4) */
  layerGap?: number;
  /** Radial hysteresis deadzone in px when switching layers (default: 7) */
  layerHysteresis?: number;
  /** Angular tolerance outside [startAngle, endAngle] in degrees (default: 8) */
  angleToleranceDeg?: number;
  /** Preferred fan start angle in degrees (default: 180) */
  startAngleDeg?: number;
  /** Preferred fan end angle in degrees (default: 295) */
  endAngleDeg?: number;
  /** Status label when pointer is in cancel zone (default: '回中心取消') */
  cancelText?: string;
  /** Enable outside-fan 360-degree directional aiming mode (default: false) */
  enableDirectionalAim?: boolean;
  /** Optional status label suffix while aiming (defaults to '拖动瞄准' in ZH or 'AIM' in EN) */
  aimText?: string;
  /** Overlay mount container (default: document.body) */
  container?: HTMLElement;
  /** Default layer index when no saved state exists (default: 0) */
  defaultLayer?: number;
  /** Default per-layer slot indices when no saved state exists */
  defaultSlots?: readonly number[];
  /** Whether releasing on a disabled item still commits selection (default: true) */
  allowSelectDisabled?: boolean;
  /** Called when user releases on a valid slot (after persisting memory); `aim` is set when released in aiming mode */
  onSelect?: (selection: RadialWheelSelection, aim?: RadialWheelAim | null) => void;
  /** Called live while aiming outside the fan, and called with `null` when exiting aiming mode */
  onAimChange?: (selection: RadialWheelSelection, aim: RadialWheelAim | null) => void;
  /** Called when wheel opens */
  onOpen?: (triggerBtn: HTMLElement) => void;
  /** Called when wheel closes */
  onClose?: (info?: RadialWheelCloseInfo) => void;
  /** Called when highlighted slot, layer, or aiming lock state changes while dragging */
  onHoverChange?: (sel: RadialWheelSelection | null, meta?: RadialWheelHoverMeta) => void;
}

export interface RadialWheelController {
  /** Bind a trigger button (quick tap -> onTap, long press -> open radial wheel). Returns unbind function. */
  bindTrigger(btn: HTMLElement, options?: RadialWheelBindOptions): () => void;
  /** Read persisted selection (clamped to current layers) */
  getSavedSelection(): RadialWheelSelection | null;
  /** Programmatically update and persist `{ layer, slot }` selection */
  setSavedSelection(layer: number, slot: number): void;
  /** Convenience helper to update saved memory by item id */
  selectByItemId(id: string): boolean;
  /** Whether this wheel overlay is currently open */
  isOpen(): boolean;
  /** Whether directional outside-fan aiming mode is currently active */
  isAiming(): boolean;
  /** Whether `pointerId` is currently owned by this wheel's active gesture */
  isPointerOwned(pointerId: number): boolean;
  /** Currently active pointerId on this wheel, or null */
  getActivePointerId(): number | null;
  /** Re-read `getLayers()` and update visuals if open (e.g. live cooldown/count updates) */
  refresh(): void;
  /** Force-close the wheel without committing or overwriting memory */
  cancel(): void;
  /** Unbind all triggers and remove overlay DOM */
  destroy(): void;
}

interface StoredWheelState {
  layer: number;
  slots: number[];
}

interface ComputedFanGeometry {
  cx: number;
  cy: number;
  vw: number;
  vh: number;
  cancelR: number;
  layerThickness: number;
  layerGap: number;
  outerR: number;
  startAngle: number;
  endAngle: number;
}

interface TriggerBinding {
  btn: HTMLElement;
  options: RadialWheelBindOptions;
  onPointerDown: (e: PointerEvent) => void;
  onLostPointerCapture: (e: PointerEvent) => void;
  onContextMenu: (e: Event) => void;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number): [number, number] {
  const rad = degToRad(angleDeg);
  return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
}

function describeAnnularSector(
  cx: number,
  cy: number,
  rInner: number,
  rOuter: number,
  startDeg: number,
  endDeg: number
): string {
  const [ox1, oy1] = polarToCartesian(cx, cy, rOuter, startDeg);
  const [ox2, oy2] = polarToCartesian(cx, cy, rOuter, endDeg);
  const [ix2, iy2] = polarToCartesian(cx, cy, rInner, endDeg);
  const [ix1, iy1] = polarToCartesian(cx, cy, rInner, startDeg);
  const largeArc = endDeg - startDeg > 180 ? 1 : 0;

  return [
    `M ${ox1.toFixed(2)} ${oy1.toFixed(2)}`,
    `A ${rOuter.toFixed(2)} ${rOuter.toFixed(2)} 0 ${largeArc} 1 ${ox2.toFixed(2)} ${oy2.toFixed(2)}`,
    `L ${ix2.toFixed(2)} ${iy2.toFixed(2)}`,
    `A ${rInner.toFixed(2)} ${rInner.toFixed(2)} 0 ${largeArc} 0 ${ix1.toFixed(2)} ${iy1.toFixed(2)}`,
    'Z',
  ].join(' ');
}

function describeArcStroke(
  cx: number,
  cy: number,
  r: number,
  startDeg: number,
  endDeg: number
): string {
  const [x1, y1] = polarToCartesian(cx, cy, r, startDeg);
  const [x2, y2] = polarToCartesian(cx, cy, r, endDeg);
  const largeArc = endDeg - startDeg > 180 ? 1 : 0;
  return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r.toFixed(2)} ${r.toFixed(2)} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs?: Record<string, string | number>
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, String(v));
    }
  }
  return el;
}

/**
 * Reusable concentric multi-layer SVG radial fan wheel overlay.
 */
export class RadialWheelOverlay implements RadialWheelController {
  private static readonly activePointerIds = new Set<number>();
  private static readonly openInstances = new Set<RadialWheelOverlay>();

  /** Returns true if any RadialWheelOverlay instance currently owns `pointerId`. */
  public static isAnyPointerOwned(pointerId: number): boolean {
    return RadialWheelOverlay.activePointerIds.has(pointerId);
  }

  /** Returns true if any RadialWheelOverlay instance is currently open. */
  public static isAnyWheelOpen(): boolean {
    return RadialWheelOverlay.openInstances.size > 0;
  }

  private readonly config: RadialWheelConfig;
  private readonly longPressMs: number;
  private readonly cancelRadius: number;
  private readonly layerThickness: number;
  private readonly layerGap: number;
  private readonly layerHysteresis: number;
  private readonly angleToleranceDeg: number;
  private readonly startAngleDeg: number;
  private readonly endAngleDeg: number;
  private readonly cancelText: string;
  private readonly enableDirectionalAim: boolean;
  private readonly allowSelectDisabled: boolean;

  private readonly overlayEl: HTMLDivElement;
  private readonly svgEl: SVGSVGElement;
  private readonly statusEl: HTMLDivElement;
  private readonly statusLayerEl: HTMLSpanElement;
  private readonly statusDotEl: HTMLSpanElement;
  private readonly statusNameEl: HTMLSpanElement;
  private readonly statusAimTagEl: HTMLSpanElement;
  private readonly statusBadgeEl: HTMLSpanElement;

  private readonly bindings = new Map<HTMLElement, TriggerBinding>();

  // Gesture / interaction state
  private activePointerId: number | null = null;
  private activeBinding: TriggerBinding | null = null;
  private longPressTimer: number | null = null;
  private liveRefreshTimer: number | null = null;
  private open = false;
  private valid = false;
  private aiming = false;
  private currentAim: RadialWheelAim | null = null;
  private pointerX = 0;
  private pointerY = 0;

  // Current wheel session state
  private layers: readonly RadialWheelLayer[] = [];
  private geom: ComputedFanGeometry | null = null;
  private layer = 0;
  private slots: number[] = [];
  private lastHoverKey = '';
  private lastHoverLayer: number | null = null;
  private lastLayersSignature = '';
  private destroyed = false;

  // Cached SVG dynamic nodes for flicker-free pointermove updates
  private backdropEl: SVGPathElement | null = null;
  private layersContainerEl: SVGGElement | null = null;
  private pointerRayEl: SVGLineElement | null = null;
  private pointerKnobEl: SVGCircleElement | null = null;
  private centerGroupEl: SVGGElement | null = null;
  private layerGroupEls: SVGGElement[] = [];
  private sectorGroupEls: SVGGElement[][] = [];

  // Cached SVG nodes for outside-fan 360-degree directional aiming arrow
  private aimGroupEl: SVGGElement | null = null;
  private aimRingInnerEl: SVGCircleElement | null = null;
  private aimRingOuterEl: SVGCircleElement | null = null;
  private aimArrowGroupEl: SVGGElement | null = null;
  private aimShaftGlowEl: SVGLineElement | null = null;
  private aimShaftEl: SVGLineElement | null = null;
  private aimChevronEls: SVGPathElement[] = [];
  private aimHeadEl: SVGPolygonElement | null = null;
  private aimReticleRingEl: SVGCircleElement | null = null;
  private aimReticleDotEl: SVGCircleElement | null = null;

  private readonly handleWindowPointerMove = (e: PointerEvent): void => {
    if (e.pointerId !== this.activePointerId) return;
    e.preventDefault();
    e.stopPropagation();
    this.pointerX = e.clientX;
    this.pointerY = e.clientY;
    if (this.open) {
      this.updateFromPointer(e.clientX, e.clientY);
    }
  };

  private readonly handleWindowPointerUp = (e: PointerEvent): void => {
    if (e.pointerId !== this.activePointerId) return;
    e.preventDefault();
    e.stopPropagation();

    const binding = this.activeBinding;
    const wasOpen = this.open;
    if (wasOpen) {
      this.pointerX = e.clientX;
      this.pointerY = e.clientY;
      this.updateFromPointer(e.clientX, e.clientY);
    }

    const shouldCommit = wasOpen && this.valid;
    const committedSelection = shouldCommit ? this.getCurrentSelection() : null;
    const committedAim =
      shouldCommit && this.aiming && this.currentAim ? { ...this.currentAim } : null;
    const wasAiming = this.aiming;
    const prevAimSelection = wasAiming ? this.getCurrentSelection() : null;
    const canCommit =
      committedSelection !== null &&
      (this.allowSelectDisabled || !committedSelection.item.isDisabled);

    this.releaseGesture(true);

    if (!wasOpen) {
      binding?.options.onTap?.();
      return;
    }

    if (canCommit && committedSelection) {
      this.persistState({
        layer: committedSelection.layer,
        slots: [...committedSelection.slots],
      });
      this.closeOverlay(true);
      const selectCb = binding?.options.onSelect ?? this.config.onSelect;
      selectCb?.(committedSelection, committedAim);
      if (wasAiming) {
        this.config.onAimChange?.(committedSelection, null);
      }
    } else {
      if (wasAiming && prevAimSelection) {
        this.config.onAimChange?.(prevAimSelection, null);
      }
      this.closeOverlay(false);
    }
  };

  private readonly handleWindowPointerCancel = (e: PointerEvent): void => {
    if (e.pointerId !== this.activePointerId) return;
    e.preventDefault();
    e.stopPropagation();
    this.cancel();
  };

  private readonly handleWindowBlur = (): void => {
    if (this.activePointerId !== null || this.open) {
      this.cancel();
    }
  };

  constructor(config: RadialWheelConfig) {
    this.config = config;
    this.longPressMs = config.longPressMs ?? DEFAULT_LONG_PRESS_MS;
    this.cancelRadius = config.cancelRadius ?? DEFAULT_CANCEL_RADIUS;
    this.layerThickness = config.layerThickness ?? DEFAULT_LAYER_THICKNESS;
    this.layerGap = config.layerGap ?? DEFAULT_LAYER_GAP;
    this.layerHysteresis = config.layerHysteresis ?? DEFAULT_LAYER_HYSTERESIS;
    this.angleToleranceDeg = config.angleToleranceDeg ?? DEFAULT_ANGLE_TOLERANCE_DEG;
    this.startAngleDeg = config.startAngleDeg ?? DEFAULT_START_ANGLE_DEG;
    this.endAngleDeg = config.endAngleDeg ?? DEFAULT_END_ANGLE_DEG;
    this.cancelText = config.cancelText ?? DEFAULT_CANCEL_TEXT;
    this.enableDirectionalAim = config.enableDirectionalAim ?? false;
    this.allowSelectDisabled = config.allowSelectDisabled ?? true;

    this.overlayEl = document.createElement('div');
    this.overlayEl.className = config.kind
      ? `vm-radial-wheel-overlay vm-radial-wheel-overlay--${config.kind}`
      : 'vm-radial-wheel-overlay';
    this.overlayEl.dataset.radialWheel = config.storageKey;
    if (config.kind) {
      this.overlayEl.dataset.radialKind = config.kind;
    }
    this.overlayEl.setAttribute('aria-hidden', 'true');
    this.overlayEl.hidden = true;
    // Essential non-blocking defaults so pointer capture on trigger buttons always works cleanly
    this.overlayEl.style.position = 'fixed';
    this.overlayEl.style.inset = '0';
    this.overlayEl.style.pointerEvents = 'none';
    this.overlayEl.style.touchAction = 'none';
    this.overlayEl.style.userSelect = 'none';

    this.svgEl = svgEl('svg', {
      class: 'vm-radial-wheel-svg',
      'aria-hidden': 'true',
    });
    this.svgEl.style.display = 'block';
    this.svgEl.style.width = '100%';
    this.svgEl.style.height = '100%';
    this.svgEl.style.pointerEvents = 'none';

    this.statusEl = document.createElement('div');
    this.statusEl.className = 'vm-radial-wheel-status';
    this.statusEl.dataset.radialStatus = '';

    this.statusLayerEl = document.createElement('span');
    this.statusLayerEl.className = 'vm-radial-wheel-status-layer';

    this.statusDotEl = document.createElement('span');
    this.statusDotEl.className = 'vm-radial-wheel-status-dot';

    this.statusNameEl = document.createElement('span');
    this.statusNameEl.className = 'vm-radial-wheel-status-name';

    this.statusAimTagEl = document.createElement('span');
    this.statusAimTagEl.className = 'vm-radial-wheel-aim-tag';
    this.statusAimTagEl.style.display = 'none';

    this.statusBadgeEl = document.createElement('span');
    this.statusBadgeEl.className = 'vm-radial-wheel-status-badge';

    this.statusEl.append(
      this.statusLayerEl,
      this.statusDotEl,
      this.statusNameEl,
      this.statusAimTagEl,
      this.statusBadgeEl
    );

    this.overlayEl.append(this.svgEl, this.statusEl);

    const mountTarget = config.container ?? document.body;
    mountTarget.appendChild(this.overlayEl);

    // Initialize internal state from persisted memory
    this.syncStateFromStorage(this.safeGetLayers());
  }

  public bindTrigger(btn: HTMLElement, options: RadialWheelBindOptions = {}): () => void {
    if (this.destroyed) {
      return () => undefined;
    }

    // Avoid duplicate bindings on the same element
    const existing = this.bindings.get(btn);
    if (existing) {
      this.unbindTrigger(btn);
    }

    const binding: TriggerBinding = {
      btn,
      options,
      onPointerDown: (e: PointerEvent) => {
        if (this.destroyed) return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();

        // Multi-touch safety: ignore secondary pointers while this wheel already owns one
        if (this.activePointerId !== null) return;

        this.activePointerId = e.pointerId;
        RadialWheelOverlay.activePointerIds.add(e.pointerId);
        this.activeBinding = binding;
        this.pointerX = e.clientX;
        this.pointerY = e.clientY;

        try {
          btn.setPointerCapture(e.pointerId);
        } catch {
          // Ignore synthetic PointerEvents without an active pointer
        }

        btn.classList.add('is-pressed');
        options.onPressChange?.(true);

        window.addEventListener('pointermove', this.handleWindowPointerMove, {
          capture: true,
          passive: false,
        });
        window.addEventListener('pointerup', this.handleWindowPointerUp, {
          capture: true,
          passive: false,
        });
        window.addEventListener('pointercancel', this.handleWindowPointerCancel, {
          capture: true,
          passive: false,
        });
        window.addEventListener('blur', this.handleWindowBlur);

        const delay = options.longPressMs ?? this.longPressMs;
        this.clearLongPressTimer();
        this.longPressTimer = window.setTimeout(() => {
          this.longPressTimer = null;
          if (this.activePointerId === null || this.activeBinding !== binding) return;
          if (options.canOpenWheel && !options.canOpenWheel()) return;
          this.openWheel(binding);
        }, delay);
      },
      onLostPointerCapture: (e: PointerEvent) => {
        if (e.pointerId !== this.activePointerId) return;
        this.cancel();
      },
      onContextMenu: (e: Event) => {
        e.preventDefault();
      },
    };

    btn.addEventListener('pointerdown', binding.onPointerDown, { passive: false });
    btn.addEventListener('lostpointercapture', binding.onLostPointerCapture);
    btn.addEventListener('contextmenu', binding.onContextMenu);
    this.bindings.set(btn, binding);

    return () => {
      this.unbindTrigger(btn);
    };
  }

  public getSavedSelection(): RadialWheelSelection | null {
    const layers = this.safeGetLayers();
    if (layers.length === 0) return null;
    const state = this.readNormalizedState(layers);
    const activeLayer = layers[state.layer];
    if (!activeLayer || activeLayer.items.length === 0) return null;
    const slot = state.slots[state.layer] ?? 0;
    const item = activeLayer.items[slot];
    if (!item) return null;
    return {
      layer: state.layer,
      slot,
      slots: [...state.slots],
      item,
    };
  }

  public setSavedSelection(layer: number, slot: number): void {
    const layers = this.safeGetLayers();
    if (layers.length === 0) return;

    const current = this.readNormalizedState(layers);
    const clampedLayer = clamp(Math.floor(layer), 0, layers.length - 1);
    const layerItems = layers[clampedLayer]?.items ?? [];
    if (layerItems.length === 0) return;

    const clampedSlot = clamp(Math.floor(slot), 0, layerItems.length - 1);
    const nextSlots = [...current.slots];
    nextSlots[clampedLayer] = clampedSlot;

    const nextState: StoredWheelState = {
      layer: clampedLayer,
      slots: nextSlots,
    };

    this.layer = nextState.layer;
    this.slots = [...nextState.slots];
    this.persistState(nextState);

    if (this.open) {
      this.renderFullSvg();
      this.updateActiveClassesAndStatus();
    }
  }

  public selectByItemId(id: string): boolean {
    const layers = this.safeGetLayers();
    for (let l = 0; l < layers.length; l++) {
      const items = layers[l].items;
      for (let s = 0; s < items.length; s++) {
        if (items[s].id === id) {
          this.setSavedSelection(l, s);
          return true;
        }
      }
    }
    return false;
  }

  public isOpen(): boolean {
    return this.open;
  }

  public isAiming(): boolean {
    return this.open && this.aiming;
  }

  public isPointerOwned(pointerId: number): boolean {
    return this.activePointerId !== null && this.activePointerId === pointerId;
  }

  public getActivePointerId(): number | null {
    return this.activePointerId;
  }

  public refresh(): void {
    if (!this.open || !this.geom) return;
    const nextLayers = this.safeGetLayers();
    if (nextLayers.length === 0) {
      this.cancel();
      return;
    }
    const sig = this.computeLayersSignature(nextLayers);
    if (sig === this.lastLayersSignature) return;

    this.layers = nextLayers;
    this.lastLayersSignature = sig;
    this.clampActiveIndices();
    this.renderFullSvg();
    const r = Math.hypot(this.pointerX - this.geom.cx, this.pointerY - this.geom.cy);
    this.updatePointerVisual(this.pointerX, this.pointerY, r);
    this.updateActiveClassesAndStatus();
  }

  public cancel(): void {
    const wasOpen = this.open;
    const wasAiming = this.aiming;
    const prevAimSelection = wasAiming ? this.getCurrentSelection() : null;
    this.releaseGesture(true);
    if (wasOpen) {
      if (wasAiming && prevAimSelection) {
        this.config.onAimChange?.(prevAimSelection, null);
      }
      this.closeOverlay(false);
    }
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.cancel();
    this.destroyed = true;
    for (const btn of Array.from(this.bindings.keys())) {
      this.unbindTrigger(btn);
    }
    this.bindings.clear();
    this.overlayEl.remove();
  }

  private unbindTrigger(btn: HTMLElement): void {
    const binding = this.bindings.get(btn);
    if (!binding) return;
    if (this.activeBinding === binding) {
      this.cancel();
    }
    btn.removeEventListener('pointerdown', binding.onPointerDown);
    btn.removeEventListener('lostpointercapture', binding.onLostPointerCapture);
    btn.removeEventListener('contextmenu', binding.onContextMenu);
    btn.classList.remove('is-pressed', 'is-wheel-open');
    this.bindings.delete(btn);
  }

  private safeGetLayers(): readonly RadialWheelLayer[] {
    try {
      const raw = this.config.getLayers();
      return Array.isArray(raw) ? raw.filter((l) => l && l.items && l.items.length > 0) : [];
    } catch {
      return [];
    }
  }

  private computeLayersSignature(layers: readonly RadialWheelLayer[]): string {
    return layers
      .map(
        (l) =>
          `${l.label ?? ''}:` +
          l.items
            .map(
              (it) =>
                `${it.id}|${it.shortLabel ?? ''}|${it.label}|${it.badgeText ?? ''}|${it.isDisabled ? 1 : 0}|${it.swatchUrl ? 1 : 0}|${it.accentColor ?? ''}`
            )
            .join(',')
      )
      .join(';');
  }

  private readNormalizedState(layers: readonly RadialWheelLayer[]): StoredWheelState {
    const defaultSlots = layers.map((layer, idx) => {
      const pref = this.config.defaultSlots?.[idx] ?? 0;
      return clamp(Math.floor(pref), 0, Math.max(0, layer.items.length - 1));
    });
    const fallback: StoredWheelState = {
      layer: clamp(Math.floor(this.config.defaultLayer ?? 0), 0, Math.max(0, layers.length - 1)),
      slots: defaultSlots,
    };

    try {
      const raw = window.localStorage.getItem(this.config.storageKey);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw) as Partial<StoredWheelState>;
      const layer =
        typeof parsed.layer === 'number' && Number.isFinite(parsed.layer)
          ? clamp(Math.floor(parsed.layer), 0, Math.max(0, layers.length - 1))
          : fallback.layer;
      const slots = layers.map((l, idx) => {
        const candidate = Array.isArray(parsed.slots) ? parsed.slots[idx] : undefined;
        if (typeof candidate === 'number' && Number.isFinite(candidate)) {
          return clamp(Math.floor(candidate), 0, Math.max(0, l.items.length - 1));
        }
        return defaultSlots[idx];
      });
      return { layer, slots };
    } catch {
      return fallback;
    }
  }

  private syncStateFromStorage(layers: readonly RadialWheelLayer[]): void {
    if (layers.length === 0) {
      this.layer = 0;
      this.slots = [];
      return;
    }
    const state = this.readNormalizedState(layers);
    this.layer = state.layer;
    this.slots = [...state.slots];
  }

  private persistState(state: StoredWheelState): void {
    try {
      window.localStorage.setItem(
        this.config.storageKey,
        JSON.stringify({
          layer: state.layer,
          slots: state.slots,
        })
      );
    } catch {
      // Ignore private mode / storage quota errors
    }
  }

  private clampActiveIndices(): void {
    if (this.layers.length === 0) {
      this.layer = 0;
      this.slots = [];
      return;
    }
    this.layer = clamp(this.layer, 0, this.layers.length - 1);
    const nextSlots: number[] = [];
    for (let i = 0; i < this.layers.length; i++) {
      const prev = this.slots[i] ?? 0;
      nextSlots.push(clamp(prev, 0, Math.max(0, this.layers[i].items.length - 1)));
    }
    this.slots = nextSlots;
  }

  private layerInner(layerIndex: number): number {
    if (!this.geom) return this.cancelRadius;
    return this.geom.cancelR + layerIndex * (this.geom.layerThickness + this.geom.layerGap);
  }

  private layerOuter(layerIndex: number): number {
    if (!this.geom) return this.cancelRadius + this.layerThickness;
    return this.layerInner(layerIndex) + this.geom.layerThickness;
  }

  private computeFanGeometry(
    btn: HTMLElement,
    layerCount: number,
    options: RadialWheelBindOptions
  ): ComputedFanGeometry {
    const rect = btn.getBoundingClientRect();
    const vw = Math.max(1, window.innerWidth);
    const vh = Math.max(1, window.innerHeight);
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;

    const edgePad = 10;
    const topPad = 44;

    let cancelR = this.cancelRadius;
    let dr = this.layerThickness;
    const gap = this.layerGap;
    let outerR = cancelR + layerCount * dr + Math.max(0, layerCount - 1) * gap;

    // Ensure the fan comfortably fits even on ultra-compact screens (e.g. 390x844 or 844x390)
    const maxUsableR = Math.max(118, Math.min(vw - edgePad * 2, vh - topPad - edgePad));
    if (outerR > maxUsableR) {
      const scale = maxUsableR / outerR;
      cancelR = Math.max(32, Math.round(cancelR * scale));
      dr = Math.max(42, Math.floor((maxUsableR - cancelR - Math.max(0, layerCount - 1) * gap) / layerCount));
      outerR = cancelR + layerCount * dr + Math.max(0, layerCount - 1) * gap;
    }

    const prefStart = options.startAngleDeg ?? this.startAngleDeg;
    const prefEnd = options.endAngleDeg ?? this.endAngleDeg;
    const desiredSpan = Math.max(60, prefEnd - prefStart);

    // Exact edge-safe angular limits for upper-left fan centered around bottom-right trigger
    const dRight = vw - edgePad - cx;
    const dBottom = vh - edgePad - cy;
    const dLeft = cx - edgePad;
    const dTop = cy - edgePad;

    const maxEndByRight =
      dRight >= outerR
        ? 360
        : dRight <= -outerR
          ? 180
          : 270 + radToDeg(Math.asin(clamp(dRight / outerR, -1, 1)));

    const minStartByBottom =
      dBottom >= outerR
        ? 90
        : dBottom <= -outerR
          ? 270
          : 180 - radToDeg(Math.asin(clamp(dBottom / outerR, -1, 1)));

    const minStartByLeft =
      dLeft >= outerR
        ? 90
        : 180 + radToDeg(Math.acos(clamp(dLeft / outerR, -1, 1)));

    const maxEndByTop =
      dTop >= outerR
        ? 360
        : 270 - radToDeg(Math.acos(clamp(dTop / outerR, -1, 1)));

    const hardMinStart = Math.max(minStartByBottom, minStartByLeft);
    const hardMaxEnd = Math.min(maxEndByRight, maxEndByTop);

    let startAngle = prefStart;
    let endAngle = prefEnd;

    // Shift fan counterclockwise if right/top edge would clip
    if (endAngle > hardMaxEnd) {
      const shift = endAngle - hardMaxEnd;
      endAngle -= shift;
      startAngle -= shift;
    }
    // Shift fan clockwise if bottom/left edge would clip
    if (startAngle < hardMinStart) {
      const shift = hardMinStart - startAngle;
      startAngle += shift;
      endAngle = Math.min(hardMaxEnd, endAngle + shift);
    }

    // Final safety clamp
    startAngle = clamp(startAngle, hardMinStart, Math.max(hardMinStart, hardMaxEnd - 60));
    endAngle = clamp(endAngle, startAngle + Math.min(desiredSpan, Math.max(60, hardMaxEnd - startAngle)), hardMaxEnd);

    return {
      cx,
      cy,
      vw,
      vh,
      cancelR,
      layerThickness: dr,
      layerGap: gap,
      outerR,
      startAngle,
      endAngle,
    };
  }

  private openWheel(binding: TriggerBinding): void {
    const layers = this.safeGetLayers();
    if (layers.length === 0) return;

    this.layers = layers;
    this.lastLayersSignature = this.computeLayersSignature(layers);
    this.syncStateFromStorage(layers);
    this.geom = this.computeFanGeometry(binding.btn, layers.length, binding.options);
    this.open = true;
    this.valid = false;
    this.aiming = false;
    this.currentAim = null;
    this.lastHoverKey = 'cancel';
    this.lastHoverLayer = null;

    RadialWheelOverlay.openInstances.add(this);
    binding.btn.classList.add('is-wheel-open');

    this.overlayEl.hidden = false;
    this.renderFullSvg();
    this.updateFromPointer(this.pointerX, this.pointerY);

    this.overlayEl.classList.add('is-open');
    this.overlayEl.setAttribute('aria-hidden', 'false');

    this.startLiveRefresh();
    this.config.onOpen?.(binding.btn);
  }

  private closeOverlay(committed: boolean): void {
    if (!this.open) return;
    this.open = false;
    this.valid = false;
    this.aiming = false;
    this.currentAim = null;
    this.geom = null;
    this.lastHoverKey = '';
    this.lastHoverLayer = null;
    this.lastLayersSignature = '';
    this.stopLiveRefresh();

    RadialWheelOverlay.openInstances.delete(this);
    this.overlayEl.classList.remove('is-open', 'is-cancel', 'is-aiming');
    this.statusEl.classList.remove('is-cancel', 'is-aiming');
    this.overlayEl.style.removeProperty('--vm-wheel-accent');
    this.overlayEl.setAttribute('aria-hidden', 'true');
    this.overlayEl.hidden = true;
    this.svgEl.innerHTML = '';
    this.backdropEl = null;
    this.layersContainerEl = null;
    this.pointerRayEl = null;
    this.pointerKnobEl = null;
    this.centerGroupEl = null;
    this.layerGroupEls = [];
    this.sectorGroupEls = [];
    this.aimGroupEl = null;
    this.aimRingInnerEl = null;
    this.aimRingOuterEl = null;
    this.aimArrowGroupEl = null;
    this.aimShaftGlowEl = null;
    this.aimShaftEl = null;
    this.aimChevronEls = [];
    this.aimHeadEl = null;
    this.aimReticleRingEl = null;
    this.aimReticleDotEl = null;

    this.config.onClose?.({
      cancelled: !committed,
      confirmed: committed,
    });
  }

  private clearLongPressTimer(): void {
    if (this.longPressTimer !== null) {
      window.clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
  }

  private startLiveRefresh(): void {
    this.stopLiveRefresh();
    this.liveRefreshTimer = window.setInterval(() => {
      if (this.open) {
        this.refresh();
      }
    }, LIVE_REFRESH_INTERVAL_MS);
  }

  private stopLiveRefresh(): void {
    if (this.liveRefreshTimer !== null) {
      window.clearInterval(this.liveRefreshTimer);
      this.liveRefreshTimer = null;
    }
  }

  private releaseGesture(releaseCapture: boolean): void {
    this.clearLongPressTimer();

    window.removeEventListener('pointermove', this.handleWindowPointerMove, { capture: true });
    window.removeEventListener('pointerup', this.handleWindowPointerUp, { capture: true });
    window.removeEventListener('pointercancel', this.handleWindowPointerCancel, { capture: true });
    window.removeEventListener('blur', this.handleWindowBlur);

    const pid = this.activePointerId;
    const binding = this.activeBinding;
    this.activePointerId = null;
    this.activeBinding = null;

    if (pid !== null) {
      RadialWheelOverlay.activePointerIds.delete(pid);
      if (releaseCapture && binding) {
        try {
          if (binding.btn.hasPointerCapture?.(pid)) {
            binding.btn.releasePointerCapture(pid);
          }
        } catch {
          // Ignore already-released pointer capture
        }
      }
    }

    if (binding) {
      binding.btn.classList.remove('is-pressed', 'is-wheel-open');
      binding.options.onPressChange?.(false);
    }
  }

  private getCurrentSelection(): RadialWheelSelection | null {
    const activeLayer = this.layers[this.layer];
    if (!activeLayer || activeLayer.items.length === 0) return null;
    const slot = clamp(this.slots[this.layer] ?? 0, 0, activeLayer.items.length - 1);
    const item = activeLayer.items[slot];
    if (!item) return null;
    return {
      layer: this.layer,
      slot,
      slots: [...this.slots],
      item,
    };
  }

  private resolveAimText(): string {
    if (this.config.aimText) return this.config.aimText;
    try {
      const stored = window.localStorage.getItem('vibemoto_lang');
      if (stored === 'en') return 'AIM';
      if (stored === 'zh') return '拖动瞄准';
    } catch {
      // Ignore storage access errors
    }
    const docLang = (document.documentElement.lang || '').toLowerCase();
    if (docLang.startsWith('en')) return 'AIM';
    return '拖动瞄准';
  }

  private buildAim(dx: number, dy: number, r: number, aimEnterR: number): RadialWheelAim {
    return {
      angleRad: Math.atan2(dx, -dy),
      screenAngleDeg: radToDeg(Math.atan2(dy, dx)),
      power: clamp((r - aimEnterR) / AIM_POWER_RANGE_PX, 0.15, 1),
      dx,
      dy,
    };
  }

  private updateLayerAndSlot(r: number, a: number, geom: ComputedFanGeometry): void {
    const maxLayer = this.layers.length - 1;
    const oldLayer = this.layer;

    while (this.layer < maxLayer && r > this.layerOuter(this.layer) + this.layerHysteresis) {
      this.layer++;
    }
    while (this.layer > 0 && r < this.layerInner(this.layer) - this.layerHysteresis) {
      this.layer--;
    }

    // Only update slot angle when staying in the same layer (prevents accidental jumps on layer switch)
    if (oldLayer === this.layer) {
      const layerItems = this.layers[this.layer]?.items ?? [];
      if (layerItems.length > 0) {
        const clampedA = clamp(a, geom.startAngle, geom.endAngle);
        const span = Math.max(1e-6, geom.endAngle - geom.startAngle);
        const norm = (clampedA - geom.startAngle) / span;
        const slot = clamp(Math.floor(norm * layerItems.length), 0, layerItems.length - 1);
        this.slots[this.layer] = slot;
      }
    }
  }

  /**
   * Exact reference polar + hysteresis layer switching + layer-locked arc slot selection,
   * plus optional outside-fan 360-degree directional aiming mode with 10px hysteresis.
   */
  private updateFromPointer(clientX: number, clientY: number): void {
    const geom = this.geom;
    if (!geom || this.layers.length === 0) return;

    const dx = clientX - geom.cx;
    const dy = clientY - geom.cy;
    const r = Math.hypot(dx, dy);
    const a = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;

    const inFanAngle =
      a >= geom.startAngle - this.angleToleranceDeg &&
      a <= geom.endAngle + this.angleToleranceDeg;

    const aimEnterR = geom.outerR + AIM_ENTER_MARGIN_PX;
    const aimExitR = geom.outerR + AIM_EXIT_MARGIN_PX;
    const wasAiming = this.aiming;
    const wasValid = this.valid;
    const prevSelectionBeforeMove = this.getCurrentSelection();

    let exitedAim = false;
    let enteredAim = false;

    if (this.enableDirectionalAim && wasAiming) {
      if (r < geom.cancelR) {
        // Dragged back to center: cancel cleanly
        this.aiming = false;
        this.currentAim = null;
        this.valid = false;
        exitedAim = true;
      } else if (r < aimExitR) {
        // Dragged back inside the fan (10px hysteresis): exit aiming mode and resume fan selection
        this.aiming = false;
        this.currentAim = null;
        exitedAim = true;
      } else {
        // Remain in 360-degree aiming mode with the locked skill
        this.valid = true;
        this.currentAim = this.buildAim(dx, dy, r, aimEnterR);
      }
    }

    if (!this.aiming) {
      const canEnterAim =
        this.enableDirectionalAim &&
        r > aimEnterR &&
        (wasValid || inFanAngle);

      if (canEnterAim) {
        // Handle a fast single-frame flick straight across the fan rim
        if (!wasValid && inFanAngle) {
          this.updateLayerAndSlot(r, a, geom);
        }
        const lockSel = this.getCurrentSelection();
        const lockAllowed =
          lockSel !== null && (this.allowSelectDisabled || !lockSel.item.isDisabled);
        if (lockAllowed && lockSel) {
          this.valid = true;
          this.aiming = true;
          this.currentAim = this.buildAim(dx, dy, r, aimEnterR);
          enteredAim = true;
        } else {
          this.valid = false;
          this.currentAim = null;
        }
      } else {
        const valid = r >= geom.cancelR && inFanAngle;
        this.valid = valid;
        this.currentAim = null;
        if (valid) {
          this.updateLayerAndSlot(r, a, geom);
        }
      }
    }

    this.updatePointerVisual(clientX, clientY, r);
    this.updateActiveClassesAndStatus();

    const hoverSelection = this.valid ? this.getCurrentSelection() : null;
    const hoverKey = hoverSelection
      ? `${hoverSelection.layer}:${hoverSelection.slot}:${hoverSelection.item.id}${this.aiming ? ':aim' : ''}`
      : 'cancel';

    if (hoverKey !== this.lastHoverKey) {
      const isLayerSwitch =
        hoverSelection !== null &&
        this.lastHoverLayer !== null &&
        hoverSelection.layer !== this.lastHoverLayer;
      this.lastHoverKey = hoverKey;
      this.lastHoverLayer = hoverSelection ? hoverSelection.layer : null;
      const meta: RadialWheelHoverMeta = enteredAim
        ? { isLayerSwitch: false, enteringAim: true }
        : { isLayerSwitch };
      this.config.onHoverChange?.(hoverSelection, meta);
    }

    if (exitedAim && prevSelectionBeforeMove) {
      this.config.onAimChange?.(prevSelectionBeforeMove, null);
    } else if (this.aiming && this.currentAim && hoverSelection) {
      this.config.onAimChange?.(hoverSelection, { ...this.currentAim });
    }
  }

  private renderFullSvg(): void {
    const geom = this.geom;
    if (!geom) return;

    this.svgEl.setAttribute('viewBox', `0 0 ${geom.vw} ${geom.vh}`);
    this.svgEl.setAttribute('width', String(geom.vw));
    this.svgEl.setAttribute('height', String(geom.vh));
    this.svgEl.innerHTML = '';

    this.layerGroupEls = [];
    this.sectorGroupEls = [];

    const safeKey = this.config.storageKey.replace(/[^a-zA-Z0-9_-]/g, '');
    const defs = svgEl('defs');
    const filter = svgEl('filter', {
      id: `vm-wheel-shadow-${safeKey}`,
      x: '-20%',
      y: '-20%',
      width: '140%',
      height: '140%',
    });
    filter.appendChild(
      svgEl('feDropShadow', {
        dx: 0,
        dy: 4,
        stdDeviation: 6,
        'flood-color': '#060a14',
        'flood-opacity': 0.45,
      })
    );
    defs.appendChild(filter);

    const aimGlowFilterId = `vm-wheel-aim-glow-${safeKey}`;
    if (this.enableDirectionalAim) {
      const aimGlow = svgEl('filter', {
        id: aimGlowFilterId,
        x: '-40%',
        y: '-40%',
        width: '180%',
        height: '180%',
      });
      aimGlow.appendChild(
        svgEl('feGaussianBlur', {
          in: 'SourceGraphic',
          stdDeviation: 3.6,
          result: 'blur',
        })
      );
      const merge = svgEl('feMerge');
      merge.appendChild(svgEl('feMergeNode', { in: 'blur' }));
      merge.appendChild(svgEl('feMergeNode', { in: 'SourceGraphic' }));
      aimGlow.appendChild(merge);
      defs.appendChild(aimGlow);
    }

    this.svgEl.appendChild(defs);

    // Subtle frosted halo behind the whole fan
    const backdropPath = svgEl('path', {
      class: 'vm-radial-wheel-backdrop',
      d: describeAnnularSector(
        geom.cx,
        geom.cy,
        Math.max(0, geom.cancelR - 4),
        geom.outerR + 5,
        geom.startAngle - 2.5,
        geom.endAngle + 2.5
      ),
      fill: 'rgba(10, 15, 26, 0.34)',
      stroke: 'rgba(255, 255, 255, 0.08)',
      'stroke-width': 1,
      filter: `url(#${filter.id})`,
    });
    this.backdropEl = backdropPath;
    this.svgEl.appendChild(backdropPath);

    const layersContainer = svgEl('g', { class: 'vm-radial-wheel-layers' });
    this.layersContainerEl = layersContainer;

    for (let layerIdx = 0; layerIdx < this.layers.length; layerIdx++) {
      const layerDef = this.layers[layerIdx];
      const items = layerDef.items;
      const rIn = this.layerInner(layerIdx);
      const rOut = this.layerOuter(layerIdx);

      const layerG = svgEl('g', {
        class: 'vm-radial-wheel-layer',
        'data-layer': layerIdx,
      });
      const sectorsInLayer: SVGGElement[] = [];

      const span = geom.endAngle - geom.startAngle;
      const step = items.length > 0 ? span / items.length : span;
      const padDeg = Math.min(1.1, step * 0.055);

      for (let slotIdx = 0; slotIdx < items.length; slotIdx++) {
        const item = items[slotIdx];
        const a0 = geom.startAngle + slotIdx * step + padDeg;
        const a1 = geom.startAngle + (slotIdx + 1) * step - padDeg;
        const aMid = (a0 + a1) * 0.5;

        const sectorG = svgEl('g', {
          class: 'vm-radial-wheel-sector',
          'data-layer': layerIdx,
          'data-slot': slotIdx,
          'data-item-id': item.id,
        });
        if (item.accentColor) {
          sectorG.style.setProperty('--vm-wheel-accent', item.accentColor);
        }
        if (item.isDisabled) {
          sectorG.classList.add('is-disabled');
        }

        const bgPath = svgEl('path', {
          class: 'vm-radial-wheel-sector-bg',
          d: describeAnnularSector(geom.cx, geom.cy, rIn, rOut, a0, a1),
          fill: 'rgba(16, 22, 34, 0.78)',
          stroke: 'rgba(255, 255, 255, 0.14)',
          'stroke-width': 1,
        });
        sectorG.appendChild(bgPath);

        const accentArc = svgEl('path', {
          class: 'vm-radial-wheel-sector-accent',
          d: describeArcStroke(geom.cx, geom.cy, rOut - 1.5, a0 + 0.6, a1 - 0.6),
          fill: 'none',
          stroke: item.accentColor ?? '#78b4f8',
          'stroke-width': 2.5,
          'stroke-linecap': 'round',
        });
        sectorG.appendChild(accentArc);

        // Visual icon or material swatch centered in inner-mid portion of the sector
        const iconR = rIn + (rOut - rIn) * 0.42;
        const [ix, iy] = polarToCartesian(geom.cx, geom.cy, iconR, aMid);
        const iconSize = layerIdx === 0 ? 15 : 18;
        const halfIcon = iconSize * 0.5;

        if (item.swatchUrl) {
          const swatchGroup = svgEl('g', { class: 'vm-radial-wheel-sector-icon' });
          const img = svgEl('image', {
            class: 'vm-radial-wheel-sector-swatch',
            href: item.swatchUrl,
            x: (ix - halfIcon).toFixed(2),
            y: (iy - halfIcon).toFixed(2),
            width: iconSize,
            height: iconSize,
            preserveAspectRatio: 'xMidYMid slice',
          });
          img.style.imageRendering = 'pixelated';
          const frame = svgEl('rect', {
            class: 'vm-radial-wheel-sector-swatch-frame',
            x: (ix - halfIcon).toFixed(2),
            y: (iy - halfIcon).toFixed(2),
            width: iconSize,
            height: iconSize,
            rx: 3,
            ry: 3,
            fill: 'none',
            stroke: 'rgba(255, 255, 255, 0.42)',
            'stroke-width': 1,
          });
          swatchGroup.append(img, frame);
          sectorG.appendChild(swatchGroup);
        } else if (item.iconSvg) {
          const iconGroup = svgEl('g', { class: 'vm-radial-wheel-sector-icon' });
          this.mountInlineSvgIcon(iconGroup, item.iconSvg, ix - halfIcon, iy - halfIcon, iconSize);
          sectorG.appendChild(iconGroup);
        } else if (item.swatchColor || item.accentColor) {
          const swatchGroup = svgEl('g', { class: 'vm-radial-wheel-sector-icon' });
          swatchGroup.appendChild(
            svgEl('rect', {
              class: 'vm-radial-wheel-sector-swatch-frame',
              x: (ix - halfIcon).toFixed(2),
              y: (iy - halfIcon).toFixed(2),
              width: iconSize,
              height: iconSize,
              rx: 3,
              ry: 3,
              fill: item.swatchColor ?? item.accentColor ?? '#78b4f8',
              stroke: 'rgba(255, 255, 255, 0.42)',
              'stroke-width': 1,
            })
          );
          sectorG.appendChild(swatchGroup);
        }

        // Crisp 2-4 char label positioned in the wider outer half of the sector
        const labelR = rIn + (rOut - rIn) * 0.8;
        const [lx, ly] = polarToCartesian(geom.cx, geom.cy, labelR, aMid);
        const labelEl = svgEl('text', {
          class: 'vm-radial-wheel-sector-label',
          x: lx.toFixed(2),
          y: ly.toFixed(2),
          'text-anchor': 'middle',
          'dominant-baseline': 'central',
          fill: 'rgba(240, 245, 252, 0.92)',
          'font-size': layerIdx === 0 ? 9 : 10,
          'font-weight': 600,
        });
        labelEl.textContent = item.shortLabel ?? item.label.slice(0, 4);
        sectorG.appendChild(labelEl);

        // Optional cooldown / count badge
        if (item.badgeText) {
          const badgeR = rIn + 8;
          const [bx, by] = polarToCartesian(geom.cx, geom.cy, badgeR, aMid);
          const badgeEl = svgEl('text', {
            class: 'vm-radial-wheel-sector-badge',
            x: bx.toFixed(2),
            y: by.toFixed(2),
            'text-anchor': 'middle',
            'dominant-baseline': 'central',
            fill: item.isDisabled ? 'rgba(255, 196, 120, 0.95)' : 'rgba(200, 224, 255, 0.9)',
            'font-size': 8,
            'font-weight': 700,
          });
          badgeEl.textContent = item.badgeText;
          sectorG.appendChild(badgeEl);
        }

        layerG.appendChild(sectorG);
        sectorsInLayer.push(sectorG);
      }

      layersContainer.appendChild(layerG);
      this.layerGroupEls.push(layerG);
      this.sectorGroupEls.push(sectorsInLayer);
    }

    this.svgEl.appendChild(layersContainer);

    // Center cancel ring + live pointer indicator
    const centerG = svgEl('g', { class: 'vm-radial-wheel-center' });

    const pointerRay = svgEl('line', {
      class: 'vm-radial-wheel-pointer-ray',
      x1: geom.cx.toFixed(2),
      y1: geom.cy.toFixed(2),
      x2: geom.cx.toFixed(2),
      y2: geom.cy.toFixed(2),
      stroke: 'rgba(255, 255, 255, 0.36)',
      'stroke-width': 1.5,
      'stroke-dasharray': '3 3',
      'stroke-linecap': 'round',
    });

    const centerRing = svgEl('circle', {
      class: 'vm-radial-wheel-center-ring',
      cx: geom.cx.toFixed(2),
      cy: geom.cy.toFixed(2),
      r: geom.cancelR.toFixed(2),
      fill: 'rgba(16, 22, 34, 0.56)',
      stroke: 'rgba(255, 255, 255, 0.24)',
      'stroke-width': 1.5,
    });

    const centerDot = svgEl('circle', {
      class: 'vm-radial-wheel-center-dot',
      cx: geom.cx.toFixed(2),
      cy: geom.cy.toFixed(2),
      r: 4,
      fill: 'rgba(240, 245, 252, 0.72)',
    });

    const pointerKnob = svgEl('circle', {
      class: 'vm-radial-wheel-pointer-knob',
      cx: geom.cx.toFixed(2),
      cy: geom.cy.toFixed(2),
      r: 5.5,
      fill: 'rgba(255, 255, 255, 0.88)',
      stroke: 'rgba(16, 22, 34, 0.8)',
      'stroke-width': 1.5,
    });

    centerG.append(pointerRay, centerRing, centerDot, pointerKnob);
    this.svgEl.appendChild(centerG);

    this.centerGroupEl = centerG;
    this.pointerRayEl = pointerRay;
    this.pointerKnobEl = pointerKnob;

    // Optional outside-fan 360-degree directional aiming arrow layer
    this.aimGroupEl = null;
    this.aimRingInnerEl = null;
    this.aimRingOuterEl = null;
    this.aimArrowGroupEl = null;
    this.aimShaftGlowEl = null;
    this.aimShaftEl = null;
    this.aimChevronEls = [];
    this.aimHeadEl = null;
    this.aimReticleRingEl = null;
    this.aimReticleDotEl = null;

    if (this.enableDirectionalAim) {
      const aimG = svgEl('g', {
        class: 'vm-radial-wheel-aim',
        'data-aiming': 'false',
        opacity: 0,
      });
      aimG.style.display = 'none';

      const aimRingOuter = svgEl('circle', {
        class: 'vm-radial-wheel-aim-ring-outer',
        cx: geom.cx.toFixed(2),
        cy: geom.cy.toFixed(2),
        r: (geom.outerR + AIM_ENTER_MARGIN_PX).toFixed(2),
        fill: 'none',
        stroke: 'rgba(255, 255, 255, 0.16)',
        'stroke-width': 1.25,
        'stroke-dasharray': '5 6',
      });

      const aimRingInner = svgEl('circle', {
        class: 'vm-radial-wheel-aim-ring',
        cx: geom.cx.toFixed(2),
        cy: geom.cy.toFixed(2),
        r: (geom.cancelR + 8).toFixed(2),
        fill: 'rgba(255, 255, 255, 0.06)',
        stroke: 'rgba(255, 255, 255, 0.62)',
        'stroke-width': 1.8,
      });

      const aimArrowG = svgEl('g', {
        class: 'vm-radial-wheel-aim-arrow',
        transform: `translate(${geom.cx.toFixed(2)} ${geom.cy.toFixed(2)}) rotate(-90)`,
      });

      const aimShaftGlow = svgEl('line', {
        class: 'vm-radial-wheel-aim-shaft-glow',
        x1: '24',
        y1: '0',
        x2: '120',
        y2: '0',
        stroke: '#78b4f8',
        'stroke-width': 9,
        'stroke-linecap': 'round',
        opacity: 0.28,
        filter: `url(#${aimGlowFilterId})`,
      });

      const aimShaft = svgEl('line', {
        class: 'vm-radial-wheel-aim-shaft',
        x1: '24',
        y1: '0',
        x2: '120',
        y2: '0',
        stroke: '#e8f4ff',
        'stroke-width': 3.4,
        'stroke-dasharray': '11 6',
        'stroke-linecap': 'round',
        filter: `url(#${aimGlowFilterId})`,
      });

      const chevronsG = svgEl('g', { class: 'vm-radial-wheel-aim-chevrons' });
      const chevrons: SVGPathElement[] = [];
      for (let i = 0; i < 3; i++) {
        const ch = svgEl('path', {
          class: 'vm-radial-wheel-aim-chevron',
          'data-chevron-index': i,
          d: 'M -4 -5 L 2 0 L -4 5',
          fill: 'none',
          stroke: '#ffffff',
          'stroke-width': 2,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          opacity: 0.72,
        });
        chevronsG.appendChild(ch);
        chevrons.push(ch);
      }

      const aimHead = svgEl('polygon', {
        class: 'vm-radial-wheel-aim-head',
        points: '140,0 120,-10 126,0 120,10',
        fill: '#ffffff',
        stroke: '#78b4f8',
        'stroke-width': 1.8,
        'stroke-linejoin': 'round',
        filter: `url(#${aimGlowFilterId})`,
      });

      const aimReticleRing = svgEl('circle', {
        class: 'vm-radial-wheel-aim-reticle-ring',
        cx: '140',
        cy: '0',
        r: '10',
        fill: 'none',
        stroke: '#78b4f8',
        'stroke-width': 1.8,
        opacity: 0.85,
        filter: `url(#${aimGlowFilterId})`,
      });

      const aimReticleDot = svgEl('circle', {
        class: 'vm-radial-wheel-aim-reticle-dot',
        cx: '140',
        cy: '0',
        r: '3.6',
        fill: '#ffffff',
        stroke: '#78b4f8',
        'stroke-width': 1.4,
      });

      aimArrowG.append(
        aimShaftGlow,
        aimShaft,
        chevronsG,
        aimHead,
        aimReticleRing,
        aimReticleDot
      );
      aimG.append(aimRingOuter, aimRingInner, aimArrowG);
      this.svgEl.appendChild(aimG);

      this.aimGroupEl = aimG;
      this.aimRingInnerEl = aimRingInner;
      this.aimRingOuterEl = aimRingOuter;
      this.aimArrowGroupEl = aimArrowG;
      this.aimShaftGlowEl = aimShaftGlow;
      this.aimShaftEl = aimShaft;
      this.aimChevronEls = chevrons;
      this.aimHeadEl = aimHead;
      this.aimReticleRingEl = aimReticleRing;
      this.aimReticleDotEl = aimReticleDot;
    }

    this.positionStatusBadge();
  }

  private mountInlineSvgIcon(
    parent: SVGGElement,
    markup: string,
    x: number,
    y: number,
    size: number
  ): void {
    const wrapper = svgEl('svg', {
      x: x.toFixed(2),
      y: y.toFixed(2),
      width: size,
      height: size,
      viewBox: '0 0 24 24',
      overflow: 'visible',
    });

    // Parse inline <svg> markup cleanly without injecting outer wrapper chrome
    const trimmed = markup.trim();
    const tmp = document.createElement('div');
    tmp.innerHTML = trimmed;
    const parsedSvg = tmp.querySelector('svg');
    if (parsedSvg) {
      const vb = parsedSvg.getAttribute('viewBox');
      if (vb) wrapper.setAttribute('viewBox', vb);
      const fill = parsedSvg.getAttribute('fill');
      if (fill) wrapper.setAttribute('fill', fill);
      const stroke = parsedSvg.getAttribute('stroke');
      if (stroke) wrapper.setAttribute('stroke', stroke);
      const sw = parsedSvg.getAttribute('stroke-width');
      if (sw) wrapper.setAttribute('stroke-width', sw);
      const slc = parsedSvg.getAttribute('stroke-linecap');
      if (slc) wrapper.setAttribute('stroke-linecap', slc);
      const slj = parsedSvg.getAttribute('stroke-linejoin');
      if (slj) wrapper.setAttribute('stroke-linejoin', slj);
      wrapper.innerHTML = parsedSvg.innerHTML;
    } else {
      wrapper.innerHTML = trimmed;
    }

    parent.appendChild(wrapper);
  }

  private positionStatusBadge(): void {
    const geom = this.geom;
    if (!geom) return;

    const midDeg = (geom.startAngle + geom.endAngle) * 0.5;
    const anchorX = geom.cx + geom.outerR * 0.42 * Math.cos(degToRad(midDeg));
    const clampedX = clamp(anchorX, 92, Math.max(92, geom.vw - 92));
    const topY = clamp(geom.cy - geom.outerR - 38, 10, Math.max(10, geom.vh - 46));

    this.statusEl.style.left = `${Math.round(clampedX)}px`;
    this.statusEl.style.top = `${Math.round(topY)}px`;
  }

  private updatePointerVisual(clientX: number, clientY: number, r: number): void {
    const geom = this.geom;
    if (!geom || !this.pointerRayEl || !this.pointerKnobEl) return;

    if (this.aiming && this.currentAim) {
      // Hide simple selector ray/knob while the 360-degree glowing aiming arrow is active
      this.pointerRayEl.setAttribute('opacity', '0');
      this.pointerKnobEl.setAttribute('opacity', '0');
      this.updateAimArrowVisual(r, this.currentAim);
      return;
    }

    const maxVisR = geom.outerR + 8;
    let vx = clientX;
    let vy = clientY;
    if (r > maxVisR && r > 0) {
      const scale = maxVisR / r;
      vx = geom.cx + (clientX - geom.cx) * scale;
      vy = geom.cy + (clientY - geom.cy) * scale;
    }

    this.pointerRayEl.setAttribute('x2', vx.toFixed(2));
    this.pointerRayEl.setAttribute('y2', vy.toFixed(2));
    this.pointerRayEl.setAttribute('opacity', this.valid ? '0.85' : '0.25');

    this.pointerKnobEl.setAttribute('cx', vx.toFixed(2));
    this.pointerKnobEl.setAttribute('cy', vy.toFixed(2));
    this.pointerKnobEl.setAttribute('opacity', '1');

    if (this.aimGroupEl) {
      this.aimGroupEl.classList.remove('is-active');
      this.aimGroupEl.setAttribute('data-aiming', 'false');
      this.aimGroupEl.setAttribute('opacity', '0');
      this.aimGroupEl.style.display = 'none';
    }
  }

  private updateAimArrowVisual(r: number, aim: RadialWheelAim): void {
    const geom = this.geom;
    if (
      !geom ||
      !this.aimGroupEl ||
      !this.aimArrowGroupEl ||
      !this.aimShaftGlowEl ||
      !this.aimShaftEl ||
      !this.aimHeadEl ||
      !this.aimReticleRingEl ||
      !this.aimReticleDotEl
    ) {
      return;
    }

    const selection = this.getCurrentSelection();
    const accent = selection?.item.accentColor ?? selection?.item.swatchColor ?? '#78b4f8';

    this.aimGroupEl.style.display = '';
    this.aimGroupEl.style.setProperty('--vm-wheel-accent', accent);
    this.aimGroupEl.classList.add('is-active');
    this.aimGroupEl.setAttribute('data-aiming', 'true');
    this.aimGroupEl.setAttribute('opacity', '1');

    if (this.aimRingInnerEl) {
      this.aimRingInnerEl.setAttribute('stroke', accent);
    }
    if (this.aimRingOuterEl) {
      this.aimRingOuterEl.setAttribute('stroke', accent);
      this.aimRingOuterEl.setAttribute('opacity', (0.2 + aim.power * 0.2).toFixed(2));
    }

    // Clamp arrow tip length to min(r, outerR + 95px) AND strictly inside viewport margins
    const desiredLen = Math.min(Math.max(r, geom.cancelR + 30), geom.outerR + AIM_MAX_ARROW_EXTRA_PX);
    const invR = r > 1e-4 ? 1 / r : 0;
    const ux = aim.dx * invR;
    const uy = aim.dy * invR;
    const pad = AIM_VIEWPORT_PAD_PX;

    let maxViewportLen = desiredLen;
    if (ux > 1e-4) {
      maxViewportLen = Math.min(maxViewportLen, (geom.vw - pad - geom.cx) / ux);
    } else if (ux < -1e-4) {
      maxViewportLen = Math.min(maxViewportLen, (geom.cx - pad) / -ux);
    }
    if (uy > 1e-4) {
      maxViewportLen = Math.min(maxViewportLen, (geom.vh - pad - geom.cy) / uy);
    } else if (uy < -1e-4) {
      maxViewportLen = Math.min(maxViewportLen, (geom.cy - pad) / -uy);
    }

    const tipLen = Math.min(desiredLen, Math.max(18, maxViewportLen));
    const startX = Math.min(geom.cancelR * 0.52, tipLen * 0.25);
    const headLen = clamp(15 + aim.power * 5, 14, 21);
    const headHalfW = clamp(8.5 + aim.power * 2.5, 8, 11.5);
    const shaftEndX = Math.max(startX + 4, tipLen - headLen * 0.72);

    this.aimArrowGroupEl.setAttribute(
      'transform',
      `translate(${geom.cx.toFixed(2)} ${geom.cy.toFixed(2)}) rotate(${aim.screenAngleDeg.toFixed(2)})`
    );

    this.aimShaftGlowEl.setAttribute('x1', startX.toFixed(2));
    this.aimShaftGlowEl.setAttribute('x2', shaftEndX.toFixed(2));
    this.aimShaftGlowEl.setAttribute('stroke', accent);
    this.aimShaftGlowEl.setAttribute('opacity', (0.24 + aim.power * 0.22).toFixed(2));

    this.aimShaftEl.setAttribute('x1', startX.toFixed(2));
    this.aimShaftEl.setAttribute('x2', shaftEndX.toFixed(2));
    this.aimShaftEl.setAttribute('stroke', accent);

    // Distance/power chevrons evenly distributed along the shaft
    const chevSpan = shaftEndX - startX;
    const chevCount = this.aimChevronEls.length;
    for (let i = 0; i < chevCount; i++) {
      const ch = this.aimChevronEls[i];
      if (chevSpan < 34) {
        ch.setAttribute('opacity', '0');
        continue;
      }
      const frac = (i + 1) / (chevCount + 1);
      const cxLocal = startX + chevSpan * frac;
      const halfH = 4.6 + aim.power * 1.4;
      const depth = 5.2 + aim.power * 1.2;
      ch.setAttribute(
        'd',
        `M ${(cxLocal - depth).toFixed(2)} ${(-halfH).toFixed(2)} L ${cxLocal.toFixed(2)} 0 L ${(cxLocal - depth).toFixed(2)} ${halfH.toFixed(2)}`
      );
      const threshold = i / chevCount;
      const lit = clamp((aim.power - threshold * 0.55) / 0.45, 0.26, 1);
      ch.setAttribute('opacity', lit.toFixed(2));
      ch.setAttribute('stroke', '#ffffff');
    }

    // Bold swept arrowhead
    const notchX = tipLen - headLen * 0.68;
    const wingX = tipLen - headLen;
    this.aimHeadEl.setAttribute(
      'points',
      `${tipLen.toFixed(2)},0 ${wingX.toFixed(2)},${(-headHalfW).toFixed(2)} ${notchX.toFixed(2)},0 ${wingX.toFixed(2)},${headHalfW.toFixed(2)}`
    );
    this.aimHeadEl.setAttribute('stroke', accent);

    // Glowing target reticle at tip
    this.aimReticleRingEl.setAttribute('cx', tipLen.toFixed(2));
    this.aimReticleRingEl.setAttribute('r', (8.5 + aim.power * 4).toFixed(2));
    this.aimReticleRingEl.setAttribute('stroke', accent);
    this.aimReticleRingEl.setAttribute('opacity', (0.68 + aim.power * 0.32).toFixed(2));

    this.aimReticleDotEl.setAttribute('cx', tipLen.toFixed(2));
    this.aimReticleDotEl.setAttribute('stroke', accent);
  }

  private updateActiveClassesAndStatus(): void {
    const isCancel = !this.valid;
    const isAiming = this.aiming && !isCancel;

    this.overlayEl.classList.toggle('is-cancel', isCancel);
    this.overlayEl.classList.toggle('is-aiming', isAiming);
    this.statusEl.classList.toggle('is-cancel', isCancel);
    this.statusEl.classList.toggle('is-aiming', isAiming);
    this.centerGroupEl?.classList.toggle('is-cancel', isCancel);
    this.centerGroupEl?.classList.toggle('is-aiming', isAiming);
    this.layersContainerEl?.classList.toggle('is-aiming', isAiming);
    this.backdropEl?.classList.toggle('is-aiming', isAiming);

    // Baseline soft dimming of fan sectors during aiming so 3D world visibility opens up
    if (this.layersContainerEl) {
      this.layersContainerEl.setAttribute('opacity', isAiming ? '0.26' : '1');
    }
    if (this.backdropEl) {
      this.backdropEl.setAttribute('opacity', isAiming ? '0.22' : '1');
    }

    for (let l = 0; l < this.layerGroupEls.length; l++) {
      const isLayerActive = !isCancel && l === this.layer;
      const isLayerMuted = isCancel || l !== this.layer;
      const layerG = this.layerGroupEls[l];
      layerG.classList.toggle('is-active', isLayerActive);
      layerG.classList.toggle('is-muted', isLayerMuted);

      const sectors = this.sectorGroupEls[l] ?? [];
      const rememberedSlot = this.slots[l] ?? 0;

      for (let s = 0; s < sectors.length; s++) {
        const sectorG = sectors[s];
        const isSelected = isLayerActive && s === rememberedSlot;
        const isRemembered = s === rememberedSlot;
        sectorG.classList.toggle('is-selected', isSelected);
        sectorG.classList.toggle('is-remembered', isRemembered);

        // Update presentation attributes as crisp baseline (CSS rules can freely override)
        const bg = sectorG.querySelector<SVGPathElement>('.vm-radial-wheel-sector-bg');
        const accent = sectorG.querySelector<SVGPathElement>('.vm-radial-wheel-sector-accent');
        const item = this.layers[l]?.items[s];
        if (bg) {
          if (isSelected) {
            bg.setAttribute('fill', 'rgba(235, 245, 255, 0.28)');
            bg.setAttribute('stroke', 'rgba(255, 255, 255, 0.72)');
            bg.setAttribute('stroke-width', '1.6');
          } else if (isLayerActive) {
            bg.setAttribute('fill', 'rgba(16, 22, 34, 0.78)');
            bg.setAttribute('stroke', 'rgba(255, 255, 255, 0.16)');
            bg.setAttribute('stroke-width', '1');
          } else {
            bg.setAttribute('fill', isRemembered ? 'rgba(22, 30, 46, 0.68)' : 'rgba(14, 19, 30, 0.56)');
            bg.setAttribute('stroke', 'rgba(255, 255, 255, 0.08)');
            bg.setAttribute('stroke-width', '0.9');
          }
        }
        if (accent) {
          accent.setAttribute('opacity', isSelected ? '1' : isRemembered && !isCancel ? '0.45' : '0');
        }
        if (item) {
          sectorG.style.color = isSelected
            ? '#ffffff'
            : item.isDisabled
              ? 'rgba(176, 192, 214, 0.48)'
              : isLayerActive
                ? 'rgba(236, 244, 255, 0.9)'
                : 'rgba(180, 196, 218, 0.52)';
        }
      }
    }

    if (isCancel) {
      this.statusLayerEl.textContent = '';
      this.statusLayerEl.style.display = 'none';
      this.statusDotEl.style.display = 'none';
      this.statusNameEl.textContent = this.cancelText;
      this.statusAimTagEl.textContent = '';
      this.statusAimTagEl.style.display = 'none';
      this.statusBadgeEl.textContent = '';
      this.statusBadgeEl.style.display = 'none';
      this.statusEl.style.removeProperty('--vm-wheel-accent');
      this.overlayEl.style.removeProperty('--vm-wheel-accent');
      return;
    }

    const selection = this.getCurrentSelection();
    if (!selection) return;

    const layerLabel = this.layers[selection.layer]?.label ?? `L${selection.layer + 1}`;
    this.statusLayerEl.textContent = layerLabel;
    this.statusLayerEl.style.display = '';

    const accent = selection.item.accentColor ?? selection.item.swatchColor ?? '#78b4f8';
    this.statusEl.style.setProperty('--vm-wheel-accent', accent);
    this.overlayEl.style.setProperty('--vm-wheel-accent', accent);
    this.statusDotEl.style.backgroundColor = accent;
    this.statusDotEl.style.display = '';

    this.statusNameEl.textContent = selection.item.label;

    if (isAiming) {
      this.statusAimTagEl.textContent = this.resolveAimText();
      this.statusAimTagEl.style.display = '';
    } else {
      this.statusAimTagEl.textContent = '';
      this.statusAimTagEl.style.display = 'none';
    }

    if (selection.item.badgeText) {
      this.statusBadgeEl.textContent = selection.item.badgeText;
      this.statusBadgeEl.style.display = '';
    } else {
      this.statusBadgeEl.textContent = '';
      this.statusBadgeEl.style.display = 'none';
    }
  }
}
