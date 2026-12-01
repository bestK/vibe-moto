export type LayoutTier =
  | 'wide'
  | 'desktop'
  | 'compact'
  | 'tablet'
  | 'mobile-landscape'
  | 'mobile-portrait';

export type PointerMode = 'fine' | 'coarse';
export type HudMode = 'riding' | 'free-roam' | 'on-foot';
export type HudCombatState = 'idle' | 'armed' | 'relic';
export type HudDrawerState = 'closed' | 'open';
export type HudSkillTrayState = 'collapsed' | 'expanded';
export type HudModalId =
  | 'none'
  | 'home'
  | 'server'
  | 'map'
  | 'players'
  | 'economy'
  | 'avatar'
  | 'ai'
  | 'ssh'
  | 'upgrade'
  | 'gameover'
  | 'arcade';

export interface LayoutState {
  tier: LayoutTier;
  pointer: PointerMode;
  width: number;
  height: number;
}

export type LayoutListener = (state: LayoutState) => void;

/**
 * Evaluates the viewport density tier in strict priority order (Spec §2):
 * 1. h < 500 && w > h                      -> mobile-landscape
 * 2. w < 600 && h >= w                     -> mobile-portrait
 * 3. coarse && Math.min(w, h) >= 600       -> tablet
 * 4. coarse && w > h                       -> mobile-landscape
 * 5. coarse                                -> mobile-portrait
 * 6. w >= 1600 && h >= 760                 -> wide
 * 7. w >= 1200 && h >= 640                 -> desktop
 * 8. else                                  -> compact
 */
export function classifyLayoutTier(
  w: number,
  h: number,
  coarse: boolean
): LayoutTier {
  if (h < 500 && w > h) return 'mobile-landscape';
  if (w < 600 && h >= w) return 'mobile-portrait';
  if (coarse && Math.min(w, h) >= 600) return 'tablet';
  if (coarse && w > h) return 'mobile-landscape';
  if (coarse) return 'mobile-portrait';
  if (w >= 1600 && h >= 760) return 'wide';
  if (w >= 1200 && h >= 640) return 'desktop';
  return 'compact';
}

function readViewportSize(): { width: number; height: number } {
  const vv = typeof window !== 'undefined' ? window.visualViewport : null;
  const w = Math.max(
    1,
    Math.round(
      (typeof window !== 'undefined' ? window.innerWidth : 1280) ||
        (vv ? vv.width : 1280)
    )
  );
  const h = Math.max(
    1,
    Math.round(
      (typeof window !== 'undefined' ? window.innerHeight : 800) ||
        (vv ? vv.height : 800)
    )
  );
  return { width: w, height: h };
}

function detectCoarsePointer(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(pointer: coarse)').matches;
}

/**
 * Single Source of Truth for viewport density tier & pointer classification.
 * Observes window.resize, visualViewport.resize, orientationchange, and
 * matchMedia('(pointer: coarse)'), mirroring attributes onto both
 * document.documentElement and .vm-hud-root.
 */
export class LayoutManager {
  private hudRoot: HTMLElement | null = null;
  private state: LayoutState;
  private readonly listeners = new Set<LayoutListener>();
  private readonly coarseMql: MediaQueryList | null;
  private readonly cachedAttrs: Record<string, string> = {};

  private readonly handleChange = (): void => {
    this.refresh();
  };

  constructor(hudRoot?: HTMLElement | null) {
    this.hudRoot = hudRoot ?? null;
    this.coarseMql =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(pointer: coarse)')
        : null;

    const { width, height } = readViewportSize();
    const coarse = detectCoarsePointer();
    this.state = {
      tier: classifyLayoutTier(width, height, coarse),
      pointer: coarse ? 'coarse' : 'fine',
      width,
      height,
    };

    this.applyLayoutAttrs(true);

    if (typeof window !== 'undefined') {
      window.addEventListener('resize', this.handleChange, { passive: true });
      window.addEventListener('orientationchange', this.handleChange, {
        passive: true,
      });
      window.visualViewport?.addEventListener('resize', this.handleChange, {
        passive: true,
      });
    }
    if (this.coarseMql) {
      if (typeof this.coarseMql.addEventListener === 'function') {
        this.coarseMql.addEventListener('change', this.handleChange);
      } else if (typeof this.coarseMql.addListener === 'function') {
        this.coarseMql.addListener(this.handleChange);
      }
    }
  }

  attachHudRoot(hudRoot: HTMLElement | null): void {
    this.hudRoot = hudRoot;
    if (!hudRoot) return;
    hudRoot.dataset.layoutTier = this.state.tier;
    hudRoot.dataset.pointer = this.state.pointer;
    for (const [k, v] of Object.entries(this.cachedAttrs)) {
      hudRoot.dataset[k] = v;
    }
  }

  getState(): LayoutState {
    return { ...this.state };
  }

  subscribe(listener: LayoutListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  refresh(): LayoutState {
    const { width, height } = readViewportSize();
    const coarse = detectCoarsePointer();
    const tier = classifyLayoutTier(width, height, coarse);
    const pointer: PointerMode = coarse ? 'coarse' : 'fine';

    const changed =
      tier !== this.state.tier ||
      pointer !== this.state.pointer ||
      width !== this.state.width ||
      height !== this.state.height;

    this.state = { tier, pointer, width, height };
    this.applyLayoutAttrs(false);

    if (changed) {
      const snapshot = this.getState();
      this.listeners.forEach((fn) => {
        try {
          fn(snapshot);
        } catch {
          // Keep layout updates resilient
        }
      });
    }
    return this.getState();
  }

  /**
   * Dirty-checked attribute mirror onto document.documentElement and .vm-hud-root.
   */
  syncStateAttr(
    key: 'mode' | 'combat' | 'drawer' | 'skillTray' | 'modal' | 'hasItems',
    value: string
  ): void {
    if (this.cachedAttrs[key] === value) return;
    this.cachedAttrs[key] = value;
    if (typeof document !== 'undefined') {
      document.documentElement.dataset[key] = value;
    }
    if (this.hudRoot) {
      this.hudRoot.dataset[key] = value;
    }
  }

  private applyLayoutAttrs(force: boolean): void {
    if (typeof document === 'undefined') return;
    const docEl = document.documentElement;
    if (force || docEl.dataset.layoutTier !== this.state.tier) {
      docEl.dataset.layoutTier = this.state.tier;
    }
    if (force || docEl.dataset.pointer !== this.state.pointer) {
      docEl.dataset.pointer = this.state.pointer;
    }
    if (this.hudRoot) {
      if (force || this.hudRoot.dataset.layoutTier !== this.state.tier) {
        this.hudRoot.dataset.layoutTier = this.state.tier;
      }
      if (force || this.hudRoot.dataset.pointer !== this.state.pointer) {
        this.hudRoot.dataset.pointer = this.state.pointer;
      }
    }
  }

  dispose(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', this.handleChange);
      window.removeEventListener('orientationchange', this.handleChange);
      window.visualViewport?.removeEventListener('resize', this.handleChange);
    }
    if (this.coarseMql) {
      if (typeof this.coarseMql.removeEventListener === 'function') {
        this.coarseMql.removeEventListener('change', this.handleChange);
      } else if (typeof this.coarseMql.removeListener === 'function') {
        this.coarseMql.removeListener(this.handleChange);
      }
    }
    this.listeners.clear();
  }
}
