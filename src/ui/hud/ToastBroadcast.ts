import { getAvatarVersion, getRiderAvatarDataUrl } from '../../game/PixelAvatars';
import type { SniperHudState } from '../../game/types';
import { getLang, t } from '../../i18n';
import { getPixelIconSvg, type PixelIconId } from '../PixelIcons';
import {
  formatDeltaMeters,
  normalizeAvatarIdx,
  type BroadcastAccent,
  type HudCallbacks,
  type NavHudTarget,
  type SniperCandidate,
  type ToastAccent,
} from './types';

const FEED_SLOTS = 3;
const FEED_DURATION_MS = 4500;
const SNIPER_SLOTS = 5;
const KEYCAP_FADE_SEC = 7.0;
const TOAST_DURATION_MS = 1800;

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

export class ToastBroadcast {
  readonly feedEl: HTMLDivElement;
  readonly topCenterStackEl: HTMLDivElement;
  readonly scopeLayerEl: HTMLDivElement;
  readonly keycapsEl: HTMLDivElement;

  private readonly callbacks: HudCallbacks;

  private readonly feedLines: FeedLineRefs[] = [];
  private readonly feedEntries: FeedEntry[] = [];
  private nextFeedId = 1;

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
  private lastIncomingLockName: string | null = null;
  private lastEnragedHunter: string | null = null;

  private readonly sniperPickerEl: HTMLDivElement;
  private readonly sniperEscBtnEl: HTMLButtonElement;
  private readonly sniperCards: SniperCardRefs[] = [];
  private readonly scopeBracketsEl: HTMLDivElement;
  private readonly scopeTargetTextEl: HTMLSpanElement;
  private readonly scopeFillEl: HTMLDivElement;
  private readonly scopeResultEl: HTMLDivElement;
  private lastSniperPhase = '';
  private lastScopeProgressPct = -1;
  private lastScopeHot = false;
  private lastScopeTarget = '';
  private lastScopeResult = '';

  private readonly keyBindings: Array<{ el: HTMLElement; bit: number }> = [];
  private keycapsPinned = false;
  private keycapsFaded = false;
  private ridingElapsed = 0;
  private lastKeyMask = -1;

  constructor(callbacks: HudCallbacks) {
    this.callbacks = callbacks;

    // 3-line pooled broadcast ticker feed
    this.feedEl = document.createElement('div');
    this.feedEl.className = 'vm-feed';
    this.feedEl.dataset.hudPanel = 'feed';
    this.feedEl.setAttribute('aria-live', 'polite');
    for (let i = 0; i < FEED_SLOTS; i++) {
      const line = document.createElement('div');
      line.className = 'vm-feed-line is-hidden';

      const iconEl = document.createElement('span');
      iconEl.className = 'vm-feed-icon is-hidden';

      const textEl = document.createElement('span');
      textEl.className = 'vm-feed-text';

      line.append(iconEl, textEl);
      this.feedLines.push({ root: line, iconEl, textEl });
      this.feedEl.appendChild(line);
    }

    // Top-center unified stack (Nav, Alerts, Sniper Picker, Toast)
    this.topCenterStackEl = document.createElement('div');
    this.topCenterStackEl.className = 'vm-top-center-stack';
    this.topCenterStackEl.dataset.hudPanel = 'top-center-stack';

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

    // Alert stack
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
      pursuitIcon,
      this.streetPursuitStarsEl,
      this.streetPursuitStatsEl,
      this.streetPursuitCounterEl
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

    this.topCenterStackEl.append(
      this.navPillEl,
      alertStack,
      this.sniperPickerEl,
      this.toastEl
    );

    this.keycapsEl = this.buildKeycaps();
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

  updateIncomingLock(lockName: string | null): void {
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
    stars: number,
    counterHint: 0 | 1 | 2 | 'foot',
    nearestM: number | null,
    escapeProgress: number,
    catchProgress: number
  ): void {
    const panel = this.streetPursuitEl;
    if (!stars && !counterHint) {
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
    const key = `${getLang()}:${touch}:${stars}:${counterHint}:${distance}:${escapePct}:${catchPct}`;
    if (key === this.streetPursuitKey) return;
    this.streetPursuitKey = key;

    panel.dataset.stars = String(stars);
    panel.dataset.counterSide = String(counterHint);
    panel.dataset.pressure = catchPct ? 'catch' : escapePct ? 'escape' : 'none';
    this.streetPursuitStarsEl.setAttribute('aria-label', t('pursuitWanted', { stars }));
    const progress = catchPct
      ? t('pursuitCatch', { progress: catchPct })
      : escapePct
        ? t('pursuitEscape', { progress: escapePct })
        : '';
    const range = distance === null ? t('pursuitIncoming') : t('pursuitNearest', { distance });
    this.streetPursuitStatsEl.textContent = stars
      ? progress
        ? `${range} · ${progress}`
        : range
      : t('pursuitIntercept');
    this.streetPursuitCounterEl.textContent =
      counterHint === 'foot'
        ? t(touch ? 'pursuitCounterFootTouch' : 'pursuitCounterFoot')
        : counterHint === 1
          ? t(touch ? 'pursuitCounterLeftTouch' : 'pursuitCounterLeft')
          : counterHint === 2
            ? t(touch ? 'pursuitCounterRightTouch' : 'pursuitCounterRight')
            : '';
    panel.classList.remove('is-hidden');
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

  toggleKeycapsVisibility(): boolean {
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
    return this.keycapsPinned;
  }

  updateKeycaps(pressed: Set<string>, speed: number, dt: number): void {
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

  applyLocale(): void {
    this.sniperEscBtnEl.textContent = t('escCancel');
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
    this.navCloseBtnEl.title = t('cancel');
    this.navCloseBtnEl.setAttribute('aria-label', t('cancel'));
    if (this.navVisible && this.lastNavTargetName) {
      this.navTextEl.textContent = `${t('navLabel')} · ${this.lastNavTargetName}`;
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
}
