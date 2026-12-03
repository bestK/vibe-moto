import './onboardingGuide.css';
import { getLang, onLangChange, type Lang } from '../i18n';
import { getPixelIconSvg, type PixelIconId } from './PixelIcons';

export type OnboardingStepId = 'ride' | 'combat' | 'skill' | 'explore' | 'world';

export interface OnboardingTelemetry {
  /** Current bike / character speed in m/s (ride step triggers at > 22 while steering/throttling, or > 26). */
  speed: number;
  /** Cumulative traveled distance in meters; baseline is captured automatically when step 1 begins. */
  traveledM: number;
  /** True while player holds throttle/steering input (W/A/D or touch joystick). */
  steeringOrThrottle?: boolean;
  /** Monotonic counter for melee swings/attacks. */
  meleeAttackCount?: number;
  /** Per-frame boolean pulse when a melee attack occurs. */
  meleeAttacked?: boolean;
  /** Monotonic counter for jump / hop / wheelie activations. */
  jumpOrWheelieCount?: number;
  /** Per-frame boolean pulse when jump / hop / wheelie occurs. */
  jumpedOrWheelied?: boolean;
  /** Monotonic counter for VFX skill casts. */
  skillCastCount?: number;
  /** Per-frame boolean pulse when a skill is cast. */
  skillCast?: boolean;
  /** Monotonic counter for nitro boost or item activations (R). */
  nitroOrItemCount?: number;
  /** Per-frame boolean pulse when nitro or an item is activated. */
  nitroOrItemUsed?: boolean;
  /** True when the player is currently dismounted / on foot. */
  onFoot: boolean;
  /** Monotonic counter for placed voxel blocks. */
  blockPlacedCount?: number;
  /** Per-frame boolean pulse when a voxel block is placed. */
  blockPlaced?: boolean;
  /** True while the World Map modal is open. */
  worldMapOpen?: boolean;
  /** Monotonic counter incremented when World Map is opened. */
  worldMapOpenCount?: number;
  /** True while the World Shop / Economy modal is open. */
  shopOpen?: boolean;
  /** Monotonic counter incremented when World Shop is opened. */
  shopOpenCount?: number;
  /** True when any blocking UI modal is currently open. */
  uiModalOpen?: boolean;
  /** True when Relic: Last Stand wave combat is active. */
  relicActive?: boolean;
  /** True when the rider is currently crashed / wiping out. */
  crashed?: boolean;
}

export interface OnboardingCallbacks {
  /** Fired each time a step is completed (by live gameplay or Next/Finish button). */
  onStepComplete?: (stepId: OnboardingStepId, stepIndex: number) => void;
  /** Fired when all 5 steps are completed (not fired on Skip). */
  onComplete?: () => void;
  /** Fired when the player clicks Skip. */
  onSkip?: (atStepId: OnboardingStepId, stepIndex: number) => void;
  /** Fired whenever the guide card visibility toggles. */
  onVisibilityChange?: (visible: boolean) => void;
}

export interface OnboardingStateSnapshot {
  active: boolean;
  completed: boolean;
  skipped: boolean;
  stepIndex: number;
  totalSteps: number;
  stepId: OnboardingStepId | null;
  completedSteps: OnboardingStepId[];
  progress: number;
  lang: Lang;
  isTouch: boolean;
}

export interface OnboardingGlobalHandle {
  start: (force?: boolean) => void;
  restart: () => void;
  skip: () => void;
  reset: () => void;
  getState: () => OnboardingStateSnapshot;
  completeCurrentStep: () => boolean;
}

declare global {
  interface Window {
    __VMOTO_GUIDE__?: OnboardingGlobalHandle;
  }
}

type StepAccent = 'gold' | 'crimson' | 'cyan' | 'green';

interface StepDefinition {
  id: OnboardingStepId;
  accent: StepAccent;
  icon: PixelIconId;
  spotlightSelector?: string;
  showMeter?: boolean;
  zh: {
    title: string;
    desktopHint: string;
    touchHint: string;
    waitingLabel: string;
  };
  en: {
    title: string;
    desktopHint: string;
    touchHint: string;
    waitingLabel: string;
  };
}

interface PersistedGuideState {
  version: 2;
  completed: boolean;
  skipped: boolean;
  completedSteps: OnboardingStepId[];
  updatedAt: number;
}

interface StepBaseline {
  initialized: boolean;
  lastTraveledM: number;
  activeRideDistM: number;
  meleeCount: number;
  jumpCount: number;
  skillCount: number;
  nitroItemCount: number;
  blockPlacedCount: number;
  worldMapCount: number;
  shopCount: number;
  startedOnFoot: boolean;
}

const STORAGE_KEY = 'vibemoto_onboarding_v2';
const RIDE_TARGET_DIST_M = 35;
const RIDE_TARGET_SPEED = 22;
const RIDE_AUTO_SPEED_THRESHOLD = 26;
const STEP_CELEBRATION_MS = 520;

const STEPS: readonly StepDefinition[] = [
  {
    id: 'ride',
    accent: 'gold',
    icon: 'bike',
    showMeter: true,
    zh: {
      title: '极速起步与转向',
      desktopHint: '按住 [[W]] 加速，[[A]]/[[D]] 转向提速至 35m',
      touchHint: '拖动 [[左摇杆]] 加速并左右转向',
      waitingLabel: '等待起步加速...',
    },
    en: {
      title: 'Launch & Steer',
      desktopHint: 'Hold [[W]] to accelerate, [[A]]/[[D]] to steer 35m',
      touchHint: 'Drag [[Left Stick]] to accelerate & steer',
      waitingLabel: 'Throttle up to begin...',
    },
  },
  {
    id: 'combat',
    accent: 'crimson',
    icon: 'weapon_bat',
    zh: {
      title: '近战挥击与跳跃',
      desktopHint: '[[左/右键]] 左右挥击，或按 [[SPACE]] 跳跃/翘头',
      touchHint: '滑动 [[右摇杆]] 挥击，或上推翘头跳跃',
      waitingLabel: '试着挥击或跳跃',
    },
    en: {
      title: 'Melee Swing & Hop',
      desktopHint: '[[L/R-Click]] to strike, or press [[SPACE]] to hop',
      touchHint: 'Swipe [[Right Stick]] to strike or push up to hop',
      waitingLabel: 'Try a melee swing or hop',
    },
  },
  {
    id: 'skill',
    accent: 'cyan',
    icon: 'bolt',
    spotlightSelector: '.vfx-skill-dock .vfx-pill-btn--tray',
    zh: {
      title: '释放技能或氮气',
      desktopHint: '按 [[F]] 释放技能，或按 [[R]] 激活氮气/道具',
      touchHint: '点击底部 [[icon:bolt 技能]] 栏，或右摇杆释放道具',
      waitingLabel: '释放任意技能或氮气',
    },
    en: {
      title: 'Unleash Skill or Nitro',
      desktopHint: 'Press [[F]] for a skill, or [[R]] for nitro/item',
      touchHint: 'Tap bottom [[icon:bolt Skills]] or Right Stick item',
      waitingLabel: 'Cast a skill or trigger nitro',
    },
  },
  {
    id: 'explore',
    accent: 'green',
    icon: 'cube',
    spotlightSelector: '[data-hud-action="dismount-toggle"]',
    zh: {
      title: '下车自由建造',
      desktopHint: '按 [[G]] 下车步行，尝试放置方块或再按 [[G]] 上车',
      touchHint: '点左上角 [[下车]] 自由建造方块或重新上车',
      waitingLabel: '按 G 体验下车建造',
    },
    en: {
      title: 'Dismount & Build',
      desktopHint: 'Press [[G]] to dismount on foot, place blocks or remount',
      touchHint: 'Tap top-left [[Dismount]] to build or remount',
      waitingLabel: 'Press G to dismount on foot',
    },
  },
  {
    id: 'world',
    accent: 'gold',
    icon: 'map',
    spotlightSelector: '[data-hud-action="drawer-toggle"]',
    zh: {
      title: '探索开放世界',
      desktopHint: '按 [[N]] 世界地图 / [[B]] 商店，或点「完成指引」',
      touchHint: '点 [[☰ 菜单]] 打开地图/商店，或点「完成指引」',
      waitingLabel: '打开地图/商店或直接完成',
    },
    en: {
      title: 'Explore the Open World',
      desktopHint: 'Open [[N]] World Map / [[B]] Shop, or click Finish',
      touchHint: 'Open [[☰ Menu]] for Map/Shop, or tap Finish',
      waitingLabel: 'Open Map/Shop or tap Finish',
    },
  },
];

function createEmptyBaseline(): StepBaseline {
  return {
    initialized: false,
    lastTraveledM: 0,
    activeRideDistM: 0,
    meleeCount: 0,
    jumpCount: 0,
    skillCount: 0,
    nitroItemCount: 0,
    blockPlacedCount: 0,
    worldMapCount: 0,
    shopCount: 0,
    startedOnFoot: false,
  };
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Converts `[[KEY]]` tokens into crisp arcade `<kbd class="vm-guide-kbd">` elements. */
function formatHintHtml(template: string): string {
  const escaped = escapeHtml(template);
  return escaped.replace(/\[\[([^\]]+)\]\]/g, (_match, raw: string) => {
    const iconMatch = /^icon:([a-zA-Z0-9_]+)\s+(.+)$/.exec(raw);
    if (iconMatch) {
      const iconSvg = getPixelIconSvg(iconMatch[1] as PixelIconId, 'vm-icon-xs');
      return `<kbd class="vm-guide-kbd" style="display:inline-flex;align-items:center;gap:3px;vertical-align:middle">${iconSvg}<span>${iconMatch[2]}</span></kbd>`;
    }
    return `<kbd class="vm-guide-kbd">${raw}</kbd>`;
  });
}

function detectTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof window.matchMedia === 'function') {
    if (window.matchMedia('(pointer: coarse)').matches) return true;
  }
  const ds = document.documentElement?.dataset;
  if (ds?.pointer === 'coarse') return true;
  if (ds?.layoutTier === 'mobile-portrait' || ds?.layoutTier === 'mobile-landscape') return true;
  return false;
}

export class OnboardingGuide {
  private readonly parent: HTMLElement;
  private readonly callbacks: OnboardingCallbacks;

  private readonly rootEl: HTMLDivElement;
  private readonly cardEl: HTMLDivElement;
  private readonly tagEl: HTMLSpanElement;
  private readonly counterEl: HTMLSpanElement;
  private readonly skipBtn: HTMLButtonElement;
  private readonly pipEls: HTMLDivElement[] = [];
  private readonly iconBoxEl: HTMLDivElement;
  private readonly iconSvgHostEl: HTMLSpanElement;
  private readonly checkBadgeEl: HTMLSpanElement;
  private readonly titleEl: HTMLHeadingElement;
  private readonly hintEl: HTMLParagraphElement;
  private readonly meterEl: HTMLDivElement;
  private readonly meterFillEl: HTMLDivElement;
  private readonly meterValEl: HTMLSpanElement;
  private readonly statusTextEl: HTMLSpanElement;
  private readonly nextBtn: HTMLButtonElement;

  private active = false;
  private completed = false;
  private skipped = false;
  private stepIndex = 0;
  private completedSteps = new Set<OnboardingStepId>();
  private progress = 0;
  private lastRenderedProgress = -1;
  private lastRenderedMeterText = '';

  private stepClearing = false;
  private pendingAdvanceAtMs = 0;
  private advanceTimeoutId: number | null = null;
  private baseline: StepBaseline = createEmptyBaseline();

  private isTouch: boolean;
  private lang: Lang;
  private spotlightEl: HTMLElement | null = null;
  private destroyed = false;

  private readonly unsubLang: () => void;
  private readonly coarseMql: MediaQueryList | null;
  private readonly handleMediaChange = (): void => {
    const nextTouch = detectTouchDevice();
    if (nextTouch !== this.isTouch) {
      this.isTouch = nextTouch;
      if (this.active) this.renderStep(false);
    }
  };
  private readonly handleResize = (): void => {
    this.handleMediaChange();
  };

  private readonly globalHandle: OnboardingGlobalHandle;

  constructor(parent: HTMLElement, callbacks: OnboardingCallbacks = {}) {
    this.parent = parent;
    this.callbacks = callbacks;
    this.lang = getLang();
    this.isTouch = detectTouchDevice();
    this.loadPersistedState();

    // Build compact game-native racing-HUD mission card DOM
    this.rootEl = document.createElement('div');
    this.rootEl.className = 'vm-guide-root is-hidden';
    this.rootEl.setAttribute('role', 'region');
    this.rootEl.setAttribute('aria-live', 'polite');
    this.rootEl.dataset.vmGuide = 'root';

    this.cardEl = document.createElement('div');
    this.cardEl.className = 'vm-guide-card';
    this.cardEl.dataset.accent = 'gold';

    // Prevent clicks/taps on the guide card from firing gameplay actions underneath
    const stopPropagation = (ev: Event): void => {
      ev.stopPropagation();
    };
    this.cardEl.addEventListener('pointerdown', stopPropagation);
    this.cardEl.addEventListener('mousedown', stopPropagation);
    this.cardEl.addEventListener('touchstart', stopPropagation, { passive: true });
    this.cardEl.addEventListener('click', stopPropagation);

    // Header
    const head = document.createElement('div');
    head.className = 'vm-guide-head';

    const headLeft = document.createElement('div');
    headLeft.className = 'vm-guide-head-left';

    this.tagEl = document.createElement('span');
    this.tagEl.className = 'vm-guide-tag';

    this.counterEl = document.createElement('span');
    this.counterEl.className = 'vm-guide-counter';

    headLeft.append(this.tagEl, this.counterEl);

    this.skipBtn = document.createElement('button');
    this.skipBtn.type = 'button';
    this.skipBtn.className = 'vm-guide-skip-btn';
    this.skipBtn.dataset.guideAction = 'skip';
    this.skipBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.skip();
    });

    head.append(headLeft, this.skipBtn);

    // Progress Pips
    const pipsWrap = document.createElement('div');
    pipsWrap.className = 'vm-guide-pips';
    for (let i = 0; i < STEPS.length; i++) {
      const pip = document.createElement('div');
      pip.className = 'vm-guide-pip';
      pipsWrap.appendChild(pip);
      this.pipEls.push(pip);
    }

    // Body
    const body = document.createElement('div');
    body.className = 'vm-guide-body';

    this.iconBoxEl = document.createElement('div');
    this.iconBoxEl.className = 'vm-guide-icon-box';

    this.iconSvgHostEl = document.createElement('span');
    this.iconSvgHostEl.className = 'vm-guide-icon-svg';

    this.checkBadgeEl = document.createElement('span');
    this.checkBadgeEl.className = 'vm-guide-check-badge';
    this.checkBadgeEl.setAttribute('aria-hidden', 'true');
    this.checkBadgeEl.textContent = '✓';

    this.iconBoxEl.append(this.iconSvgHostEl, this.checkBadgeEl);

    const copy = document.createElement('div');
    copy.className = 'vm-guide-copy';

    this.titleEl = document.createElement('h3');
    this.titleEl.className = 'vm-guide-title';

    this.hintEl = document.createElement('p');
    this.hintEl.className = 'vm-guide-hint';

    copy.append(this.titleEl, this.hintEl);
    body.append(this.iconBoxEl, copy);

    // Meter
    this.meterEl = document.createElement('div');
    this.meterEl.className = 'vm-guide-meter is-hidden';

    const meterTrack = document.createElement('div');
    meterTrack.className = 'vm-guide-meter-track';

    this.meterFillEl = document.createElement('div');
    this.meterFillEl.className = 'vm-guide-meter-fill';
    meterTrack.appendChild(this.meterFillEl);

    this.meterValEl = document.createElement('span');
    this.meterValEl.className = 'vm-guide-meter-val';

    this.meterEl.append(meterTrack, this.meterValEl);

    // Footer
    const foot = document.createElement('div');
    foot.className = 'vm-guide-foot';

    const statusWrap = document.createElement('div');
    statusWrap.className = 'vm-guide-status';

    const statusDot = document.createElement('span');
    statusDot.className = 'vm-guide-status-dot';
    statusDot.setAttribute('aria-hidden', 'true');

    this.statusTextEl = document.createElement('span');
    statusWrap.append(statusDot, this.statusTextEl);

    this.nextBtn = document.createElement('button');
    this.nextBtn.type = 'button';
    this.nextBtn.className = 'vm-guide-next-btn';
    this.nextBtn.dataset.guideAction = 'next';
    this.nextBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.completeCurrentStep();
    });

    foot.append(statusWrap, this.nextBtn);

    this.cardEl.append(head, pipsWrap, body, this.meterEl, foot);
    this.rootEl.appendChild(this.cardEl);
    this.parent.appendChild(this.rootEl);

    // Subscribe to language & viewport pointer changes
    this.unsubLang = onLangChange(() => {
      this.refreshLang();
    });

    this.coarseMql =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(pointer: coarse)')
        : null;
    if (this.coarseMql) {
      if (typeof this.coarseMql.addEventListener === 'function') {
        this.coarseMql.addEventListener('change', this.handleMediaChange);
      } else if (typeof this.coarseMql.addListener === 'function') {
        this.coarseMql.addListener(this.handleMediaChange);
      }
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', this.handleResize, { passive: true });
    }

    // Expose testable handle on window.__VMOTO_GUIDE__
    this.globalHandle = {
      start: (force?: boolean) => this.start(force),
      restart: () => this.restart(),
      skip: () => this.skip(),
      reset: () => this.reset(),
      getState: () => this.getState(),
      completeCurrentStep: () => this.completeCurrentStep(),
    };
    if (typeof window !== 'undefined') {
      window.__VMOTO_GUIDE__ = this.globalHandle;
    }

    this.renderStep(false);
  }

  /** Returns true when the interactive onboarding guide is currently active and visible. */
  isActive(): boolean {
    return this.active;
  }

  /** Returns true if the player has already completed or skipped the guide. */
  hasFinished(): boolean {
    return this.completed || this.skipped;
  }

  /** Returns a read-only state snapshot (also used by window.__VMOTO_GUIDE__.getState()). */
  getState(): OnboardingStateSnapshot {
    const currentStep = this.active && this.stepIndex < STEPS.length ? STEPS[this.stepIndex] : null;
    return {
      active: this.active,
      completed: this.completed,
      skipped: this.skipped,
      stepIndex: this.stepIndex,
      totalSteps: STEPS.length,
      stepId: currentStep ? currentStep.id : null,
      completedSteps: Array.from(this.completedSteps),
      progress: Number(this.progress.toFixed(3)),
      lang: this.lang,
      isTouch: this.isTouch,
    };
  }

  /**
   * Starts the onboarding guide.
   * - When `force` is false/omitted: auto-starts ONLY for first-time players (not completed & not skipped).
   * - When `force` is true: replays from step 1 immediately.
   */
  start(force = false): void {
    if (this.destroyed) return;
    if (!force && this.hasFinished()) {
      this.setDomVisible(false);
      return;
    }

    this.clearPendingAdvance();
    this.isTouch = detectTouchDevice();
    this.lang = getLang();
    this.active = true;
    this.stepClearing = false;
    this.stepIndex = 0;
    this.progress = 0;
    this.lastRenderedProgress = -1;
    this.lastRenderedMeterText = '';
    this.baseline = createEmptyBaseline();

    if (force) {
      this.completed = false;
      this.skipped = false;
      this.completedSteps.clear();
    }

    this.renderStep(false);
    this.setDomVisible(true);
    this.updateSpotlight();
    this.callbacks.onVisibilityChange?.(true);
  }

  /** Convenience alias for `start(true)` to replay the guide from step 1. */
  restart(): void {
    this.start(true);
  }

  /** Dismisses the onboarding guide and persists skipped status so returning players are not spammed. */
  skip(): void {
    if (this.destroyed) return;
    const wasActive = this.active;
    const currentStep = STEPS[Math.min(this.stepIndex, STEPS.length - 1)];
    const atIndex = this.stepIndex;

    this.clearPendingAdvance();
    this.active = false;
    this.stepClearing = false;
    this.skipped = true;
    this.clearSpotlight();
    this.setDomVisible(false);
    this.savePersistedState();

    if (wasActive) {
      this.callbacks.onSkip?.(currentStep.id, atIndex);
      this.callbacks.onVisibilityChange?.(false);
    }
  }

  /** Clears persisted onboarding progress and hides the guide (next `start()` or reload will show it fresh). */
  reset(): void {
    if (this.destroyed) return;
    const wasActive = this.active;
    this.clearPendingAdvance();
    this.active = false;
    this.completed = false;
    this.skipped = false;
    this.stepClearing = false;
    this.stepIndex = 0;
    this.progress = 0;
    this.completedSteps.clear();
    this.baseline = createEmptyBaseline();
    this.clearSpotlight();
    this.setDomVisible(false);
    this.removePersistedState();

    if (wasActive) {
      this.callbacks.onVisibilityChange?.(false);
    }
  }

  /** Immediately completes the current step and advances (or finishes on step 5). */
  completeCurrentStep(): boolean {
    if (this.destroyed || !this.active) return false;
    const step = STEPS[this.stepIndex];
    if (!step) return false;

    this.clearPendingAdvance();
    this.finalizeStepAdvance(step);
    return true;
  }

  /** Dynamically updates all copy and aria labels when the active language changes. */
  refreshLang(): void {
    if (this.destroyed) return;
    this.lang = getLang();
    this.isTouch = detectTouchDevice();
    this.renderStep(false);
  }

  /**
   * Called each frame from the main simulation loop to evaluate live player actions
   * and update progress feedback with zero unnecessary DOM writes.
   */
  update(telemetry: OnboardingTelemetry, nowMs: number): void {
    if (this.destroyed || !this.active) return;

    // Handle pending step celebration beat
    if (this.stepClearing) {
      if (nowMs >= this.pendingAdvanceAtMs) {
        const current = STEPS[this.stepIndex];
        this.clearPendingAdvance();
        if (current) {
          this.finalizeStepAdvance(current);
        }
      }
      return;
    }

    const step = STEPS[this.stepIndex];
    if (!step) return;

    // Capture baseline on first telemetry sample of this step
    if (!this.baseline.initialized) {
      this.baseline = {
        initialized: true,
        lastTraveledM: Number.isFinite(telemetry.traveledM) ? telemetry.traveledM : 0,
        activeRideDistM: 0,
        meleeCount: telemetry.meleeAttackCount ?? 0,
        jumpCount: telemetry.jumpOrWheelieCount ?? 0,
        skillCount: telemetry.skillCastCount ?? 0,
        nitroItemCount: telemetry.nitroOrItemCount ?? 0,
        blockPlacedCount: telemetry.blockPlacedCount ?? 0,
        worldMapCount: telemetry.worldMapOpenCount ?? 0,
        shopCount: telemetry.shopOpenCount ?? 0,
        startedOnFoot: Boolean(telemetry.onFoot),
      };
      return;
    }

    // Step 5 (world) listens for World Map / Shop opening even though opening them sets uiModalOpen=true
    if (step.id === 'world') {
      const openedMap =
        Boolean(telemetry.worldMapOpen) ||
        (telemetry.worldMapOpenCount !== undefined &&
          telemetry.worldMapOpenCount > this.baseline.worldMapCount);
      const openedShop =
        Boolean(telemetry.shopOpen) ||
        (telemetry.shopOpenCount !== undefined &&
          telemetry.shopOpenCount > this.baseline.shopCount);
      if (openedMap || openedShop) {
        this.triggerStepCelebration(nowMs);
      }
      return;
    }

    // Pause live action checks for steps 1..4 while blocking modal, relic combat, or crash wipeout is active
    if (telemetry.uiModalOpen || telemetry.relicActive || telemetry.crashed) {
      if (Number.isFinite(telemetry.traveledM)) {
        this.baseline.lastTraveledM = telemetry.traveledM;
      }
      return;
    }

    switch (step.id) {
      case 'ride': {
        const curTraveled = Number.isFinite(telemetry.traveledM) ? telemetry.traveledM : this.baseline.lastTraveledM;
        const deltaM = curTraveled - this.baseline.lastTraveledM;
        this.baseline.lastTraveledM = curTraveled;

        const touchLike = this.isTouch || detectTouchDevice();
        const speed = Number.isFinite(telemetry.speed) ? Math.max(0, telemetry.speed) : 0;
        const explicitInput = telemetry.steeringOrThrottle === true;
        // On touch/mobile devices, auto-throttle cruises above 26 m/s without user input,
        // so require explicit steering/throttle input before advancing or completing Step 1.
        const activelyDriving = touchLike
          ? explicitInput
          : explicitInput ||
            speed > RIDE_TARGET_SPEED ||
            (telemetry.steeringOrThrottle === undefined && speed > 18);

        // Guard against teleports / track wrap jumps (> 20m in a single frame)
        if (activelyDriving && deltaM > 0 && deltaM < 20) {
          this.baseline.activeRideDistM += deltaM;
        }

        const distRatio = Math.min(1, this.baseline.activeRideDistM / RIDE_TARGET_DIST_M);
        const speedRatio = touchLike
          ? explicitInput
            ? Math.min(1, speed / RIDE_TARGET_SPEED)
            : 0
          : explicitInput || speed > RIDE_TARGET_SPEED
            ? Math.min(1, speed / RIDE_TARGET_SPEED)
            : 0;
        this.progress = Math.max(distRatio, speedRatio);

        this.updateMeterDom(
          this.progress,
          `${Math.min(RIDE_TARGET_DIST_M, Math.round(this.baseline.activeRideDistM))}/${RIDE_TARGET_DIST_M}m`
        );

        const reachedSpeed = touchLike
          ? explicitInput && speed > RIDE_TARGET_SPEED
          : (explicitInput && speed > RIDE_TARGET_SPEED) || speed > RIDE_AUTO_SPEED_THRESHOLD;
        if (this.baseline.activeRideDistM >= RIDE_TARGET_DIST_M || reachedSpeed) {
          this.progress = 1;
          this.updateMeterDom(1, `${RIDE_TARGET_DIST_M}/${RIDE_TARGET_DIST_M}m`);
          this.triggerStepCelebration(nowMs);
        }
        break;
      }

      case 'combat': {
        const didMelee =
          Boolean(telemetry.meleeAttacked) ||
          (telemetry.meleeAttackCount !== undefined &&
            telemetry.meleeAttackCount > this.baseline.meleeCount);
        const didJump =
          Boolean(telemetry.jumpedOrWheelied) ||
          (telemetry.jumpOrWheelieCount !== undefined &&
            telemetry.jumpOrWheelieCount > this.baseline.jumpCount);
        if (didMelee || didJump) {
          this.progress = 1;
          this.triggerStepCelebration(nowMs);
        }
        break;
      }

      case 'skill': {
        const didSkill =
          Boolean(telemetry.skillCast) ||
          (telemetry.skillCastCount !== undefined &&
            telemetry.skillCastCount > this.baseline.skillCount);
        const didNitroOrItem =
          Boolean(telemetry.nitroOrItemUsed) ||
          (telemetry.nitroOrItemCount !== undefined &&
            telemetry.nitroOrItemCount > this.baseline.nitroItemCount);
        if (didSkill || didNitroOrItem) {
          this.progress = 1;
          this.triggerStepCelebration(nowMs);
        }
        break;
      }

      case 'explore': {
        const toggledFoot = Boolean(telemetry.onFoot) !== this.baseline.startedOnFoot;
        const didPlace =
          Boolean(telemetry.blockPlaced) ||
          (telemetry.blockPlacedCount !== undefined &&
            telemetry.blockPlacedCount > this.baseline.blockPlacedCount);
        if (toggledFoot || didPlace) {
          this.progress = 1;
          this.triggerStepCelebration(nowMs);
        }
        break;
      }
    }
  }

  /** Cleans up DOM nodes, listeners, timers, spotlights, and window debug handle. */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.clearPendingAdvance();
    this.clearSpotlight();
    this.unsubLang();

    if (this.coarseMql) {
      if (typeof this.coarseMql.removeEventListener === 'function') {
        this.coarseMql.removeEventListener('change', this.handleMediaChange);
      } else if (typeof this.coarseMql.removeListener === 'function') {
        this.coarseMql.removeListener(this.handleMediaChange);
      }
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', this.handleResize);
      if (window.__VMOTO_GUIDE__ === this.globalHandle) {
        delete window.__VMOTO_GUIDE__;
      }
    }

    this.rootEl.remove();
  }

  // ---------------------------------------------------------------------------
  // Internal State Transitions & DOM Rendering
  // ---------------------------------------------------------------------------

  private triggerStepCelebration(nowMs: number): void {
    if (this.stepClearing) return;
    this.stepClearing = true;
    this.pendingAdvanceAtMs = nowMs + STEP_CELEBRATION_MS;
    this.cardEl.classList.add('is-step-cleared');
    this.statusTextEl.textContent = this.lang === 'zh' ? '✓ 目标达成!' : '✓ OBJECTIVE CLEAR!';

    // Fallback timer in case update() is paused while a modal just opened on step 5
    if (typeof window !== 'undefined') {
      this.advanceTimeoutId = window.setTimeout(() => {
        if (!this.destroyed && this.active && this.stepClearing) {
          const current = STEPS[this.stepIndex];
          this.clearPendingAdvance();
          if (current) {
            this.finalizeStepAdvance(current);
          }
        }
      }, STEP_CELEBRATION_MS + 60);
    }
  }

  private clearPendingAdvance(): void {
    this.stepClearing = false;
    this.pendingAdvanceAtMs = 0;
    if (this.advanceTimeoutId !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.advanceTimeoutId);
      this.advanceTimeoutId = null;
    }
    this.cardEl.classList.remove('is-step-cleared');
  }

  private finalizeStepAdvance(completedStep: StepDefinition): void {
    const completedIdx = this.stepIndex;
    this.completedSteps.add(completedStep.id);
    this.callbacks.onStepComplete?.(completedStep.id, completedIdx);

    if (this.stepIndex + 1 >= STEPS.length) {
      // All 5 steps completed!
      this.active = false;
      this.completed = true;
      this.skipped = false;
      this.progress = 1;
      this.clearSpotlight();
      this.setDomVisible(false);
      this.savePersistedState();
      this.callbacks.onComplete?.();
      this.callbacks.onVisibilityChange?.(false);
      return;
    }

    this.stepIndex += 1;
    this.progress = 0;
    this.lastRenderedProgress = -1;
    this.lastRenderedMeterText = '';
    this.baseline = createEmptyBaseline();
    this.savePersistedState();
    this.renderStep(true);
    this.updateSpotlight();
  }

  private renderStep(animateTransition: boolean): void {
    const step = STEPS[Math.min(this.stepIndex, STEPS.length - 1)];
    if (!step) return;

    const isZh = this.lang === 'zh';
    const copy = isZh ? step.zh : step.en;
    const isFinal = this.stepIndex >= STEPS.length - 1;

    this.rootEl.dataset.stepId = step.id;
    this.rootEl.dataset.stepIndex = String(this.stepIndex);
    this.rootEl.setAttribute('aria-label', isZh ? '新手指引' : 'New Player Guide');

    this.cardEl.dataset.accent = step.accent;
    this.cardEl.classList.remove('is-step-cleared');

    if (animateTransition) {
      this.cardEl.classList.remove('is-stepping');
      // Force minimal reflow only on discrete step transitions (at most 4 times total)
      void this.cardEl.offsetWidth;
      this.cardEl.classList.add('is-stepping');
    }

    this.tagEl.textContent = isZh ? '新手指引' : 'RIDER GUIDE';
    this.counterEl.textContent = `${String(this.stepIndex + 1).padStart(2, '0')}/${String(STEPS.length).padStart(2, '0')}`;
    this.skipBtn.textContent = isZh ? '跳过 ✕' : 'SKIP ✕';
    this.skipBtn.setAttribute('aria-label', isZh ? '跳过新手指引' : 'Skip onboarding guide');

    for (let i = 0; i < this.pipEls.length; i++) {
      const pip = this.pipEls[i];
      const pipStep = STEPS[i];
      pip.classList.toggle('is-done', i < this.stepIndex || this.completedSteps.has(pipStep.id));
      pip.classList.toggle('is-current', i === this.stepIndex);
    }

    this.iconSvgHostEl.innerHTML = getPixelIconSvg(step.icon);
    this.titleEl.textContent = copy.title;
    this.hintEl.innerHTML = formatHintHtml(this.isTouch ? copy.touchHint : copy.desktopHint);

    const showMeter = Boolean(step.showMeter);
    this.meterEl.classList.toggle('is-hidden', !showMeter);
    if (showMeter) {
      this.updateMeterDom(
        this.progress,
        `${Math.min(RIDE_TARGET_DIST_M, Math.round(this.baseline.activeRideDistM))}/${RIDE_TARGET_DIST_M}m`
      );
    }

    this.statusTextEl.textContent = copy.waitingLabel;
    this.nextBtn.textContent = isFinal
      ? isZh
        ? '完成指引 ✓'
        : 'FINISH ✓'
      : isZh
        ? '下一步 ▸'
        : 'NEXT ▸';
  }

  private updateMeterDom(ratio: number, label: string): void {
    const clamped = Math.max(0, Math.min(1, ratio));
    const quantized = Math.round(clamped * 50) / 50;
    if (quantized !== this.lastRenderedProgress) {
      this.lastRenderedProgress = quantized;
      this.meterFillEl.style.transform = `scaleX(${quantized})`;
    }
    if (label !== this.lastRenderedMeterText) {
      this.lastRenderedMeterText = label;
      this.meterValEl.textContent = label;
    }
  }

  private setDomVisible(visible: boolean): void {
    this.rootEl.classList.toggle('is-hidden', !visible);
    if (visible) {
      this.rootEl.removeAttribute('aria-hidden');
    } else {
      this.rootEl.setAttribute('aria-hidden', 'true');
    }
  }

  private updateSpotlight(): void {
    this.clearSpotlight();
    if (!this.active || typeof document === 'undefined') return;
    const step = STEPS[this.stepIndex];
    if (!step?.spotlightSelector) return;
    const target = document.querySelector<HTMLElement>(step.spotlightSelector);
    if (target) {
      target.classList.add('vm-guide-spotlight');
      this.spotlightEl = target;
    }
  }

  private clearSpotlight(): void {
    if (this.spotlightEl) {
      this.spotlightEl.classList.remove('vm-guide-spotlight');
      this.spotlightEl = null;
    }
  }

  private loadPersistedState(): void {
    try {
      if (typeof localStorage === 'undefined') return;
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<PersistedGuideState>;
      if (parsed && parsed.version === 2) {
        this.completed = Boolean(parsed.completed);
        this.skipped = Boolean(parsed.skipped);
        if (Array.isArray(parsed.completedSteps)) {
          for (const id of parsed.completedSteps) {
            if (STEPS.some((s) => s.id === id)) {
              this.completedSteps.add(id as OnboardingStepId);
            }
          }
        }
      }
    } catch {
      // Ignore malformed or restricted storage
    }
  }

  private savePersistedState(): void {
    try {
      if (typeof localStorage === 'undefined') return;
      const payload: PersistedGuideState = {
        version: 2,
        completed: this.completed,
        skipped: this.skipped,
        completedSteps: Array.from(this.completedSteps),
        updatedAt: Date.now(),
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore restricted storage contexts
    }
  }

  private removePersistedState(): void {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore restricted storage contexts
    }
  }
}
