import { TRACK_LENGTH, getBiomeAt, roadX, signedTrackDelta, wrapTrackS } from '../game/RoadMath';
import type { WorldMapSnapshot } from './WorldMapModal';

const STORAGE_COLLAPSED_KEY = 'vibemoto_minimap_collapsed_v1';
const VIEW_RADIUS_M = 175; // ±175m around player (350m diameter live radar)
// Slate-navy radar base tints (subtle per-biome hue shift)
const BIOME_BG = ['#101a2b', '#0f1f2c', '#161b2e', '#101d28'] as const;
// Route / accent colours (safety orange route, cyan accents, white hairlines)
const GOLD = '#ff8a2a';
const GOLD_SOFT = 'rgba(255, 138, 42, 0.62)';
const CYAN = '#38e2ff';
const HAIRLINE = 'rgba(255, 255, 255, 0.92)';

export interface MinimapRivalDot {
  wx: number;
  ws: number;
  color: string;
  isDelivery?: boolean;
  gapMeters?: number;
}

export interface MinimapHudCallbacks {
  onOpenWorldMap(): void;
}

/**
 * Unified real-time Highway + Open-World HUD Minimap.
 * Replaces the old narrow vertical highway radar: displays the curved highway,
 * racing rivals & delivery riders (with nearest gap badge), biome tint,
 * resource nodes, buildings, markers, online players, intruder tracking,
 * active navigation route + edge chevron, and local player heading arrow.
 */
export class MinimapHud {
  private readonly rootEl: HTMLDivElement;
  private readonly bodyEl: HTMLDivElement;
  private readonly canvasEl: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly coordEl: HTMLDivElement;
  private readonly gapBadgeEl: HTMLSpanElement;
  private readonly toggleBtn: HTMLButtonElement;
  private readonly alertDotEl: HTMLSpanElement;
  private readonly cb: MinimapHudCallbacks;

  private collapsed = false;
  private autoCollapsed = false;
  private lastDrawMs = 0;
  private cssW = 0;
  private cssH = 0;
  private observedW = 0;
  private observedH = 0;
  private lastDpr = 0;
  private lastCoordText = '';
  private lastGapText = '';
  private lastIntruderCount = -1;
  private resizeObserver: ResizeObserver | null = null;

  constructor(container: HTMLElement, callbacks: MinimapHudCallbacks) {
    this.cb = callbacks;
    this.collapsed = this.loadCollapsed();

    this.rootEl = document.createElement('div');
    this.rootEl.className = 'vm-minimap';
    this.rootEl.dataset.hudPanel = 'minimap';
    if (this.collapsed) {
      this.rootEl.classList.add('is-collapsed');
    }

    // Compact header bar (North badge + alert indicator + collapse toggle)
    const head = document.createElement('div');
    head.className = 'vm-minimap-head';

    const labelWrap = document.createElement('button');
    labelWrap.type = 'button';
    labelWrap.className = 'vm-minimap-title';
    labelWrap.title = '打开世界地图 (N)';
    labelWrap.textContent = 'N · 地图';
    labelWrap.addEventListener('click', (e) => {
      e.stopPropagation();
      this.cb.onOpenWorldMap();
    });

    this.alertDotEl = document.createElement('span');
    this.alertDotEl.className = 'vm-minimap-alert is-hidden';
    this.alertDotEl.textContent = '!';

    this.gapBadgeEl = document.createElement('span');
    this.gapBadgeEl.className = 'vm-minimap-gap is-hidden';

    this.toggleBtn = document.createElement('button');
    this.toggleBtn.type = 'button';
    this.toggleBtn.className = 'vm-minimap-toggle';
    this.toggleBtn.title = '折叠 / 展开小地图';
    this.toggleBtn.textContent = this.collapsed ? '+' : '−';
    this.toggleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setCollapsed(!this.collapsed);
    });

    head.append(labelWrap, this.gapBadgeEl, this.alertDotEl, this.toggleBtn);

    // Canvas body (click anywhere to open full World Map)
    this.bodyEl = document.createElement('div');
    this.bodyEl.className = 'vm-minimap-body';
    this.bodyEl.title = '点击打开世界地图';
    this.bodyEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.cb.onOpenWorldMap();
    });

    this.canvasEl = document.createElement('canvas');
    this.canvasEl.className = 'vm-minimap-canvas';
    const ctx = this.canvasEl.getContext('2d');
    if (!ctx) {
      throw new Error('Failed to create 2D context for MinimapHud');
    }
    this.ctx = ctx;

    this.coordEl = document.createElement('div');
    this.coordEl.className = 'vm-minimap-coords';
    this.coordEl.textContent = '0, 0';

    this.bodyEl.append(this.canvasEl, this.coordEl);
    this.rootEl.append(head, this.bodyEl);

    // Mount directly inside .vm-top-right (unified slot replacing the old vertical highway radar!)
    const mountParent =
      container.querySelector('.vm-top-right') ??
      container.querySelector('.vm-hud-root') ??
      container;
    mountParent.appendChild(this.rootEl);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry) return;
        const cr = entry.contentRect;
        if (cr.width >= 2 && cr.height >= 2) {
          this.observedW = Math.round(cr.width);
          this.observedH = Math.round(cr.height);
        }
      });
      this.resizeObserver.observe(this.canvasEl);
    }
  }

  private loadCollapsed(): boolean {
    try {
      return window.localStorage.getItem(STORAGE_COLLAPSED_KEY) === '1';
    } catch {
      return false;
    }
  }

  setCollapsed(collapsed: boolean): void {
    this.collapsed = collapsed;
    this.syncCollapsedUi();
    try {
      window.localStorage.setItem(STORAGE_COLLAPSED_KEY, collapsed ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  }

  /**
   * Contextually collapses minimap to a compact header pill (e.g. mobile Relic combat)
   * without overwriting the user's saved collapsed preference.
   */
  setAutoCollapsed(autoCollapsed: boolean): void {
    if (this.autoCollapsed === autoCollapsed) return;
    this.autoCollapsed = autoCollapsed;
    this.syncCollapsedUi();
  }

  private syncCollapsedUi(): void {
    const effective = this.collapsed || this.autoCollapsed;
    this.rootEl.classList.toggle('is-collapsed', effective);
    this.rootEl.classList.toggle('is-auto-collapsed', this.autoCollapsed && !this.collapsed);
    this.toggleBtn.textContent = effective ? '+' : '−';
  }

  isCollapsed(): boolean {
    return this.collapsed || this.autoCollapsed;
  }

  /**
   * Updates the unified highway + open-world minimap at ~20Hz max.
   */
  update(
    snapshot: WorldMapSnapshot,
    nowMs: number,
    rivals?: readonly MinimapRivalDot[],
    nearestGapMeters?: number | null,
    force = false
  ): void {
    const intruderCount = snapshot.intruders.length;
    if (intruderCount !== this.lastIntruderCount) {
      this.lastIntruderCount = intruderCount;
      this.alertDotEl.classList.toggle('is-hidden', intruderCount === 0);
      this.rootEl.classList.toggle('has-alert', intruderCount > 0);
    }

    const gapText =
      typeof nearestGapMeters === 'number' && Number.isFinite(nearestGapMeters)
        ? `${nearestGapMeters >= 0 ? '+' : ''}${Math.round(nearestGapMeters)}m`
        : '';
    if (gapText !== this.lastGapText) {
      this.lastGapText = gapText;
      this.gapBadgeEl.textContent = gapText;
      this.gapBadgeEl.classList.toggle('is-hidden', gapText === '');
      this.gapBadgeEl.classList.toggle('is-behind', typeof nearestGapMeters === 'number' && nearestGapMeters < 0);
    }

    if (this.collapsed || this.autoCollapsed) return;
    if (!force && nowMs - this.lastDrawMs < 50) return;
    let measuredW = this.observedW;
    let measuredH = this.observedH;
    if (measuredW < 2 || measuredH < 2) {
      const rect = this.canvasEl.getBoundingClientRect();
      measuredW = Math.round(rect.width);
      measuredH = Math.round(rect.height);
      if (measuredW < 2 || measuredH < 2) return;
      this.observedW = measuredW;
      this.observedH = measuredH;
    }
    this.lastDrawMs = nowMs;

    const coordText = `${Math.round(snapshot.playerWx)}, ${Math.round(wrapTrackS(snapshot.playerWs))}`;
    if (coordText !== this.lastCoordText) {
      this.lastCoordText = coordText;
      this.coordEl.textContent = coordText;
    }

    const w = Math.max(64, measuredW || 124);
    const h = Math.max(64, measuredH || 124);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (w !== this.cssW || h !== this.cssH || dpr !== this.lastDpr) {
      this.cssW = w;
      this.cssH = h;
      this.lastDpr = dpr;
      this.canvasEl.width = Math.round(w * dpr);
      this.canvasEl.height = Math.round(h * dpr);
    }

    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const cx = w * 0.5;
    const cy = h * 0.5;
    const pxPerMeter = Math.min(w, h) / (VIEW_RADIUS_M * 2);
    const pWx = snapshot.playerWx;
    const pWs = wrapTrackS(snapshot.playerWs);

    const toScreen = (wx: number, ws: number): { sx: number; sy: number } => {
      const dx = wx - pWx;
      const ds = signedTrackDelta(ws, pWs);
      return {
        sx: cx + dx * pxPerMeter,
        sy: cy - ds * pxPerMeter,
      };
    };

    // 1. Dark obsidian radar base with soft radial falloff
    const biome = getBiomeAt(pWs);
    ctx.fillStyle = BIOME_BG[biome] ?? '#101a2b';
    ctx.fillRect(0, 0, w, h);
    const radarGlow = ctx.createRadialGradient(cx, cy, 2, cx, cy, Math.max(w, h) * 0.62);
    radarGlow.addColorStop(0, 'rgba(56, 226, 255, 0.10)');
    radarGlow.addColorStop(0.55, 'rgba(60, 100, 170, 0.06)');
    radarGlow.addColorStop(1, 'rgba(0, 0, 0, 0.38)');
    ctx.fillStyle = radarGlow;
    ctx.fillRect(0, 0, w, h);

    // 2. Faint 50m radar grid lines
    const gridStep = 50;
    const startX = Math.floor((pWx - VIEW_RADIUS_M) / gridStep) * gridStep;
    const endX = pWx + VIEW_RADIUS_M;
    const startS = Math.floor((pWs - VIEW_RADIUS_M) / gridStep) * gridStep;
    const endS = pWs + VIEW_RADIUS_M;
    ctx.strokeStyle = 'rgba(170, 205, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let gx = startX; gx <= endX; gx += gridStep) {
      const sx = cx + (gx - pWx) * pxPerMeter;
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, h);
    }
    for (let gs = startS; gs <= endS; gs += gridStep) {
      const sy = cy - (gs - pWs) * pxPerMeter;
      ctx.moveTo(0, sy);
      ctx.lineTo(w, sy);
    }
    ctx.stroke();

    // 3. Cyclic highway ribbon around player
    const sStep = 10;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const roadW = Math.max(5, 11 * pxPerMeter);
    ctx.beginPath();
    let started = false;
    for (let ds = -VIEW_RADIUS_M - 20; ds <= VIEW_RADIUS_M + 20; ds += sStep) {
      const s = wrapTrackS(pWs + ds);
      const sx = cx + (roadX(s) - pWx) * pxPerMeter;
      const sy = cy - ds * pxPerMeter;
      if (!started) {
        ctx.moveTo(sx, sy);
        started = true;
      } else {
        ctx.lineTo(sx, sy);
      }
    }
    // Soft cyan outer glow, slate asphalt body, then glowing safety-orange route core line
    ctx.strokeStyle = 'rgba(56, 226, 255, 0.16)';
    ctx.lineWidth = roadW + 4;
    ctx.stroke();
    ctx.strokeStyle = '#33415a';
    ctx.lineWidth = roadW;
    ctx.stroke();
    ctx.shadowColor = 'rgba(255, 122, 24, 0.9)';
    ctx.shadowBlur = 6;
    ctx.strokeStyle = GOLD;
    ctx.lineWidth = 1.3;
    ctx.setLineDash([5, 4]);
    ctx.stroke();
    ctx.restore();

    // 4. Resource nodes (small sage diamonds)
    for (let i = 0; i < snapshot.resourceNodes.length; i++) {
      const n = snapshot.resourceNodes[i];
      const p = toScreen(n.wx, n.ws);
      if (p.sx < -4 || p.sx > w + 4 || p.sy < -4 || p.sy > h + 4) continue;
      ctx.fillStyle = n.ready === false ? '#5b6272' : n.color || '#7fe3a0';
      ctx.save();
      ctx.translate(p.sx, p.sy);
      ctx.rotate(Math.PI / 4);
      ctx.fillRect(-2.2, -2.2, 4.4, 4.4);
      ctx.restore();
    }

    // 5. Building clusters & named buildings
    for (let i = 0; i < snapshot.myBuildingCenters.length; i++) {
      const b = snapshot.myBuildingCenters[i];
      const p = toScreen(b.wx, b.ws);
      if (p.sx < -5 || p.sx > w + 5 || p.sy < -5 || p.sy > h + 5) continue;
      ctx.fillStyle = b.label ? '#ffb347' : '#6fa8ff';
      ctx.fillRect(p.sx - 3, p.sy - 3, 6, 6);
      ctx.strokeStyle = 'rgba(6, 12, 24, 0.85)';
      ctx.lineWidth = 1;
      ctx.strokeRect(p.sx - 3, p.sy - 3, 6, 6);
    }
    if (snapshot.namedBuildings) {
      for (let i = 0; i < snapshot.namedBuildings.length; i++) {
        const nb = snapshot.namedBuildings[i];
        const p = toScreen(nb.gx + 0.5, wrapTrackS(nb.gz + 0.5));
        if (p.sx < -5 || p.sx > w + 5 || p.sy < -5 || p.sy > h + 5) continue;
        ctx.fillStyle = '#ffb347';
        ctx.fillRect(p.sx - 3.2, p.sy - 3.2, 6.4, 6.4);
        ctx.strokeStyle = HAIRLINE;
        ctx.lineWidth = 1;
        ctx.strokeRect(p.sx - 3.2, p.sy - 3.2, 6.4, 6.4);
      }
    }

    // 6. Custom map markers
    for (let i = 0; i < snapshot.markers.length; i++) {
      const mk = snapshot.markers[i];
      const p = toScreen(mk.wx, mk.ws);
      if (p.sx < -6 || p.sx > w + 6 || p.sy < -6 || p.sy > h + 6) continue;
      ctx.fillStyle = mk.color || '#ff8a5c';
      ctx.beginPath();
      ctx.arc(p.sx, p.sy, 3.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(6, 12, 24, 0.85)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // 6b. Racing highway rivals & delivery bots
    if (rivals && rivals.length > 0) {
      for (let i = 0; i < rivals.length; i++) {
        const rv = rivals[i];
        const p = toScreen(rv.wx, rv.ws);
        if (p.sx < -6 || p.sx > w + 6 || p.sy < -6 || p.sy > h + 6) continue;
        const rr = rv.isDelivery ? 3.2 : 2.8;
        ctx.save();
        ctx.shadowColor = rv.color;
        ctx.shadowBlur = 5;
        ctx.fillStyle = rv.color;
        ctx.beginPath();
        ctx.arc(p.sx, p.sy, rr, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }

    // 7. Online remote players (teal with bright rim)
    for (let i = 0; i < snapshot.remotePlayers.length; i++) {
      const rp = snapshot.remotePlayers[i];
      const p = toScreen(rp.wx, rp.ws);
      if (p.sx < -6 || p.sx > w + 6 || p.sy < -6 || p.sy > h + 6) continue;
      ctx.fillStyle = '#2fd6c6';
      ctx.beginPath();
      ctx.arc(p.sx, p.sy, 3.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = HAIRLINE;
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    // 8. Intruders (flashing vermilion dot + dashed vector to live position)
    const pulse = 0.5 + 0.5 * Math.sin(nowMs * 0.01);
    for (let i = 0; i < snapshot.intruders.length; i++) {
      const rec = snapshot.intruders[i];
      const sp = toScreen(rec.gx + 0.5, wrapTrackS(rec.gz + 0.5));
      const hasLive =
        typeof rec.liveWx === 'number' &&
        Number.isFinite(rec.liveWx) &&
        typeof rec.liveWs === 'number' &&
        Number.isFinite(rec.liveWs);
      const lp = hasLive ? toScreen(rec.liveWx!, rec.liveWs!) : null;

      if (lp) {
        ctx.save();
        ctx.strokeStyle = `rgba(255, 92, 92, ${0.55 + pulse * 0.45})`;
        ctx.lineWidth = 1.4;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(sp.sx, sp.sy);
        ctx.lineTo(lp.sx, lp.sy);
        ctx.stroke();
        ctx.restore();
      }

      const drawDot = (pt: { sx: number; sy: number }, r: number): void => {
        if (pt.sx < -8 || pt.sx > w + 8 || pt.sy < -8 || pt.sy > h + 8) return;
        ctx.fillStyle = `rgba(255, 84, 84, ${0.75 + pulse * 0.25})`;
        ctx.beginPath();
        ctx.arc(pt.sx, pt.sy, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = HAIRLINE;
        ctx.lineWidth = 1;
        ctx.stroke();
      };
      drawDot(sp, 3.2);
      if (lp) drawDot(lp, 3.8 + pulse * 1.4);
    }

    // 9. Active Navigation Waypoint
    const nav = snapshot.navTarget;
    if (nav) {
      const np = toScreen(nav.wx, nav.ws);
      ctx.save();
      ctx.strokeStyle = GOLD_SOFT;
      ctx.shadowColor = 'rgba(255, 122, 24, 0.85)';
      ctx.shadowBlur = 5;
      ctx.lineWidth = 1.8;
      ctx.setLineDash([5, 4]);
      ctx.lineDashOffset = -((nowMs * 0.03) % 18);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(np.sx, np.sy);
      ctx.stroke();
      ctx.restore();

      const margin = 8;
      const inBounds =
        np.sx >= margin && np.sx <= w - margin && np.sy >= margin && np.sy <= h - margin;
      if (inBounds) {
        ctx.save();
        ctx.strokeStyle = GOLD;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(np.sx, np.sy, 4.5 + pulse * 2.5, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = GOLD;
        ctx.beginPath();
        ctx.arc(np.sx, np.sy, 2.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else {
        const ang = Math.atan2(np.sy - cy, np.sx - cx);
        const maxR = Math.min(cx, cy) - 7;
        const ex = cx + Math.cos(ang) * maxR;
        const ey = cy + Math.sin(ang) * maxR;
        ctx.save();
        ctx.translate(ex, ey);
        ctx.rotate(ang);
        ctx.fillStyle = GOLD;
        ctx.beginPath();
        ctx.moveTo(5, 0);
        ctx.lineTo(-4, -4);
        ctx.lineTo(-2, 0);
        ctx.lineTo(-4, 4);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = 'rgba(6, 12, 24, 0.85)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();
      }
    }

    // 9b. Active Multiplayer Co-op Relic Crystal Beacon
    const activeRelic = snapshot.activeRelic;
    if (activeRelic) {
      const rp = toScreen(activeRelic.wx, activeRelic.ws);
      const margin = 8;
      const inBounds =
        rp.sx >= margin && rp.sx <= w - margin && rp.sy >= margin && rp.sy <= h - margin;
      if (inBounds) {
        ctx.save();
        ctx.strokeStyle = `rgba(95, 232, 255, ${0.45 + pulse * 0.5})`;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(rp.sx, rp.sy, 5 + pulse * 3.5, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = CYAN;
        ctx.strokeStyle = HAIRLINE;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(rp.sx, rp.sy - 4.8);
        ctx.lineTo(rp.sx + 3.8, rp.sy);
        ctx.lineTo(rp.sx, rp.sy + 4.8);
        ctx.lineTo(rp.sx - 3.8, rp.sy);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      } else {
        const ang = Math.atan2(rp.sy - cy, rp.sx - cx);
        const maxR = Math.min(cx, cy) - 7;
        const ex = cx + Math.cos(ang) * maxR;
        const ey = cy + Math.sin(ang) * maxR;
        ctx.save();
        ctx.translate(ex, ey);
        ctx.rotate(ang);
        ctx.fillStyle = CYAN;
        ctx.beginPath();
        ctx.moveTo(5.5, 0);
        ctx.lineTo(-3.8, -4);
        ctx.lineTo(-1.8, 0);
        ctx.lineTo(-3.8, 4);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = 'rgba(6, 12, 24, 0.85)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();
      }
    }

    // 9c. Permanent 3D Arcade City Landmark marker
    const arcade = snapshot.arcadeCity;
    if (arcade) {
      const ap = toScreen(arcade.wx, arcade.ws);
      const margin = 6;
      if (ap.sx >= margin && ap.sx <= w - margin && ap.sy >= margin && ap.sy <= h - margin) {
        ctx.save();
        ctx.strokeStyle = `rgba(255, 170, 70, ${0.45 + pulse * 0.45})`;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(ap.sx, ap.sy, 4.5 + pulse * 2.5, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = '#ffc45a';
        ctx.strokeStyle = 'rgba(6, 12, 24, 0.85)';
        ctx.lineWidth = 1.2;
        ctx.fillRect(ap.sx - 3.2, ap.sy - 3.2, 6.4, 6.4);
        ctx.strokeRect(ap.sx - 3.2, ap.sy - 3.2, 6.4, 6.4);
        ctx.restore();
      }
    }

    // 10. Local Player Heading Arrow (glowing amber chevron with bright hairline)
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-snapshot.playerYaw);
    ctx.shadowColor = 'rgba(255, 122, 24, 0.95)';
    ctx.shadowBlur = 8;
    const arrowFill = ctx.createLinearGradient(0, -6.5, 0, 5.2);
    arrowFill.addColorStop(0, '#ffffff');
    arrowFill.addColorStop(1, '#ff8a2a');
    ctx.fillStyle = arrowFill;
    ctx.beginPath();
    ctx.moveTo(0, -6.8);
    ctx.lineTo(4.8, 5.2);
    ctx.lineTo(0, 2.6);
    ctx.lineTo(-4.8, 5.2);
    ctx.closePath();
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(8, 10, 16, 0.9)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.restore();

    // 11. Radar chrome: range rings, edge vignette, N-compass badge
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.10)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, Math.min(cx, cy) * 0.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, Math.min(cx, cy) * 0.98, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    const bx = 12;
    const by = 12;
    ctx.save();
    ctx.fillStyle = 'rgba(10, 17, 30, 0.78)';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.5)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(bx, by, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = GOLD;
    ctx.beginPath();
    ctx.moveTo(bx, by - 8.2);
    ctx.lineTo(bx - 2.2, by - 5);
    ctx.lineTo(bx + 2.2, by - 5);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 8px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', bx, by + 1.6);
    ctx.restore();

    // Subtle track loop wrap indicator when near wrap seam (0 / 2400)
    if (pWs < 40 || pWs > TRACK_LENGTH - 40) {
      ctx.save();
      ctx.fillStyle = 'rgba(255, 138, 42, 0.95)';
      ctx.font = '700 8px system-ui, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText('START', w - 34, 11);
      ctx.restore();
    }
  }

  dispose(): void {
    this.rootEl.remove();
  }
}
