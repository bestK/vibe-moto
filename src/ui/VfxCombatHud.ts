import { ABILITY_GLYPHS, ABILITY_SPECS } from '../vfx/abilities/AbilitySpecs';
import { getLang } from '../i18n';
import { getPixelIconSvg, type PixelIconId } from './PixelIcons';
import type {
  AbilityId,
  QualityLevel,
  VfxStatsSnapshot,
} from '../vfx/types';
import type {
  AnnouncementTone,
  CombatAnnouncement,
  RelicStateSnapshot,
} from '../gameplay/relic/RelicLastStandManager';
import type { RelicUpgradeCard } from '../gameplay/relic/RelicUpgradeSystem';

export type VfxCombatModalState = 'none' | 'upgrade' | 'gameover';

export interface VfxCombatHudCallbacks {
  onSelectAbility?: (id: AbilityId) => void;
  onCastAbility?: (id: AbilityId) => void;
  onToggleSkillMode?: () => void;
  onQuickCast?: () => void;
  onToggleRelicMode?: () => void;
  onExitRelicMode?: () => void;
  onJoinCoopRelic?: () => void;
  onDismissCoopInvite?: () => void;
  onPickUpgrade?: (id: string) => void;
  onRetryRelic?: () => void;
  onCycleQuality?: (nextQuality: QualityLevel) => void;
  onModalStateChange?: (modal: VfxCombatModalState) => void;
}

interface SlotDomRefs {
  button: HTMLButtonElement;
  cdText: HTMLElement;
  lastRatio: number;
  lastCooling: boolean;
  lastDisplay: string;
}

const QUALITY_ORDER: readonly QualityLevel[] = ['high', 'medium', 'low'];

function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds || 0));
  const mm = String(Math.floor(total / 60)).padStart(2, '0');
  const ss = String(total % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

function formatNum(value: number): string {
  return Math.round(value || 0).toLocaleString('en-US');
}

function blurActiveElement(): void {
  const active = document.activeElement;
  if (active instanceof HTMLElement) {
    active.blur();
  }
}

function rarityLabelZh(rarity: RelicUpgradeCard['rarity']): string {
  if (rarity === 'epic') return '史诗 EPIC';
  if (rarity === 'rare') return '稀有 RARE';
  return '普通 COMMON';
}

function defaultAnnouncementIcon(tone: AnnouncementTone): PixelIconId {
  switch (tone) {
    case 'elite':
      return 'crown';
    case 'clear':
      return 'trophy';
    case 'danger':
    case 'critical':
      return 'warning';
    case 'pvp':
      return 'skull';
    case 'combo':
      return 'ctl_skill_cast';
    default:
      return 'temple';
  }
}

function setIconLabel(
  el: HTMLElement,
  iconId: PixelIconId,
  label: string,
  sizeClass = 'vm-icon-sm'
): void {
  el.innerHTML = getPixelIconSvg(iconId, sizeClass);
  const span = document.createElement('span');
  span.textContent = label;
  el.appendChild(span);
}

/**
 * Contextual Glassmorphic Combat HUD Suite:
 * - Progressive-disclosure 10-Skill Dock: collapsed standby pill while cruising,
 *   auto-expanding on armed skill, Relic mode, or on-foot skill mode
 * - Mutually exclusive with on-foot Build Dock (zero crosshair/dock collisions)
 * - Relic: Last Stand toggle & Top-Center Live Wave HUD (publishes --vm-relic-hud-h)
 * - 3-Card Roguelike Upgrade Picker Modal (1/2/3 or click)
 * - Game Over / Summary Overlay (Retry / Return)
 * - Center-Top Punch Announcement Banner (Wave / Elite / PvP KO / Multi-kill)
 * - Opt-in VFX Perf Pill (hidden by default; toggled via Utility Drawer)
 */
export class VfxCombatHud {
  private readonly callbacks: VfxCombatHudCallbacks;
  private readonly root: HTMLDivElement;

  // Skill dock refs
  private readonly skillDock: HTMLDivElement;
  private readonly skillBar: HTMLDivElement;
  private readonly slots = new Map<AbilityId, SlotDomRefs>();
  private readonly cooldownState = new Map<AbilityId, { remaining: number; total: number }>();
  private readonly trayToggleBtn: HTMLButtonElement;
  private readonly relicToggleBtn: HTMLButtonElement;
  private readonly relicToggleFull: HTMLElement;
  private readonly relicToggleShort: HTMLElement;
  private readonly skillModeBtn: HTMLButtonElement;
  private readonly skillModeIcon: HTMLElement;
  private readonly quickCastBtn: HTMLButtonElement;
  private readonly perfBtn: HTMLButtonElement;
  private readonly perfText: HTMLElement;
  private readonly perfTier: HTMLElement;

  // Relic live HUD refs
  private readonly relicHud: HTMLElement;
  private readonly relicWaveEl: HTMLElement;
  private readonly relicAliveEl: HTMLElement;
  private readonly relicPendingEl: HTMLElement;
  private readonly relicScoreEl: HTMLElement;
  private readonly relicBestEl: HTMLElement;
  private readonly relicCoinsEl: HTMLElement;
  private readonly relicUpgradesEl: HTMLElement;
  private readonly relicHpTextEl: HTMLElement;
  private readonly relicHpFillEl: HTMLElement;
  private readonly relicExitBtn: HTMLButtonElement;
  private readonly relicCoopBadgeEl: HTMLElement;
  private relicResizeObserver: ResizeObserver | null = null;
  private relicMeasureRafId: number | null = null;

  // Co-op invite banner refs
  private readonly coopInviteEl: HTMLDivElement;
  private readonly coopInviteLabelEl: HTMLElement;
  private readonly coopInviteWaveEl: HTMLElement;
  private readonly coopInviteMetaEl: HTMLElement;
  private readonly coopJoinBtn: HTMLButtonElement;
  private readonly coopDismissBtn: HTMLButtonElement;

  // Announcement refs
  private readonly announceRoot: HTMLDivElement;
  private readonly announceIcon: HTMLElement;
  private readonly announceEyebrow: HTMLElement;
  private readonly announceMain: HTMLElement;
  private readonly announceZh: HTMLElement;
  private announceTimer = 0;
  private announcePriority = -1;
  private readonly announceCooldowns = new Map<string, number>();

  // Modals
  private readonly upgradeModal: HTMLDivElement;
  private readonly upgradeGrid: HTMLDivElement;
  private readonly damageDirection: HTMLElement;
  private readonly combatFeedback: HTMLElement;
  private readonly combatNotice: HTMLElement;
  private combatNoticeTimer = 0;
  private readonly comboText: HTMLElement;
  private readonly heatFill: HTMLElement;
  private readonly heatLabel: HTMLElement;
  private readonly gameoverModal: HTMLDivElement;
  private readonly gameoverCard: HTMLDivElement;
  private readonly goWaveEl: HTMLElement;
  private readonly goKillsEl: HTMLElement;
  private readonly goCoinsEl: HTMLElement;
  private readonly goScoreEl: HTMLElement;
  private readonly goTimeEl: HTMLElement;
  private readonly goBestEl: HTMLElement;
  private readonly goRetryBtn: HTMLButtonElement;
  private readonly goReturnBtn: HTMLButtonElement;

  private selectedAbility: AbilityId | null = null;
  private isArmed = false;
  private skillModeEnabled = true;
  private onFootElevated = false;
  private currentQuality: QualityLevel = 'high';
  private upgradeOffers: RelicUpgradeCard[] = [];
  private upgradeOpen = false;
  private gameoverOpen = false;
  private relicActive = false;
  private expanded = false;
  private userPinnedExpanded = false;
  private perfVisible = false;
  private lastEmittedModal: VfxCombatModalState = 'none';
  private lastComboShown = -1;
  private lastHeatShown = -1;
  private lastOverheated = false;
  private lastFeedbackLang = '';
  private damageAnimation: Animation | null = null;

  private readonly handleWindowResize = (): void => {
    this.syncOrientationAttr();
    this.syncRelicHudHeight();
  };

  private syncOrientationAttr(): void {
    this.root.dataset.orientation =
      window.innerHeight >= window.innerWidth ? 'portrait' : 'landscape';
  }

  constructor(
    callbacks: VfxCombatHudCallbacks = {},
    container: HTMLElement = document.body
  ) {
    this.callbacks = callbacks;

    this.root = document.createElement('div');
    this.root.className = 'vfx-combat-root';
    this.root.innerHTML = this.buildMarkup();
    container.appendChild(this.root);

    this.skillDock = this.q<HTMLDivElement>('[data-vfx-skill-dock]');
    this.skillBar = this.q<HTMLDivElement>('[data-vfx-skill-bar]');
    this.trayToggleBtn = this.q<HTMLButtonElement>('[data-vfx-tray-toggle]');
    this.relicToggleBtn = this.q<HTMLButtonElement>('[data-vfx-relic-toggle]');
    this.relicToggleFull = this.q<HTMLElement>('[data-vfx-relic-full]');
    this.relicToggleShort = this.q<HTMLElement>('[data-vfx-relic-short]');
    this.skillModeBtn = this.q<HTMLButtonElement>('[data-vfx-skill-mode]');
    this.skillModeIcon = this.q<HTMLElement>('[data-vfx-skill-mode-icon]');
    this.quickCastBtn = this.q<HTMLButtonElement>('[data-vfx-quick-cast]');
    this.perfBtn = this.q<HTMLButtonElement>('[data-vfx-perf-btn]');
    this.perfText = this.q<HTMLElement>('[data-vfx-perf-text]');
    this.perfTier = this.q<HTMLElement>('[data-vfx-perf-tier]');

    this.relicHud = this.q<HTMLElement>('[data-vfx-relic-hud]');
    this.relicWaveEl = this.q<HTMLElement>('[data-vfx-wave]');
    this.relicAliveEl = this.q<HTMLElement>('[data-vfx-alive]');
    this.relicPendingEl = this.q<HTMLElement>('[data-vfx-pending]');
    this.relicScoreEl = this.q<HTMLElement>('[data-vfx-score]');
    this.relicBestEl = this.q<HTMLElement>('[data-vfx-best]');
    this.relicCoinsEl = this.q<HTMLElement>('[data-vfx-coins]');
    this.relicUpgradesEl = this.q<HTMLElement>('[data-vfx-upgrades-count]');
    this.relicHpTextEl = this.q<HTMLElement>('[data-vfx-relic-hp-text]');
    this.relicHpFillEl = this.q<HTMLElement>('[data-vfx-relic-hp-fill]');
    this.relicExitBtn = this.q<HTMLButtonElement>('[data-vfx-relic-exit]');
    this.relicCoopBadgeEl = this.q<HTMLElement>('[data-vfx-coop-badge]');

    this.coopInviteEl = this.q<HTMLDivElement>('[data-vfx-coop-invite]');
    this.coopInviteLabelEl = this.q<HTMLElement>('[data-vfx-coop-invite-label]');
    this.coopInviteWaveEl = this.q<HTMLElement>('[data-vfx-coop-invite-wave]');
    this.coopInviteMetaEl = this.q<HTMLElement>('[data-vfx-coop-invite-meta]');
    this.coopJoinBtn = this.q<HTMLButtonElement>('[data-vfx-coop-join]');
    this.coopDismissBtn = this.q<HTMLButtonElement>('[data-vfx-coop-dismiss]');

    this.announceRoot = this.q<HTMLDivElement>('[data-vfx-announcement]');
    this.announceIcon = this.q<HTMLElement>('[data-vfx-ann-icon]');
    this.announceEyebrow = this.q<HTMLElement>('[data-vfx-ann-eyebrow]');
    this.announceMain = this.q<HTMLElement>('[data-vfx-ann-main]');
    this.announceZh = this.q<HTMLElement>('[data-vfx-ann-zh]');

    this.upgradeModal = this.q<HTMLDivElement>('[data-vfx-upgrade-modal]');
    this.upgradeGrid = this.q<HTMLDivElement>('[data-vfx-upgrade-grid]');
    this.damageDirection = this.q('[data-vfx-damage-direction]');
    this.combatFeedback = this.q('[data-vfx-combat-feedback]');
    this.combatNotice = this.q('[data-vfx-combat-notice]');
    this.comboText = this.q('[data-vfx-combo]');
    this.heatFill = this.q('[data-vfx-heat-fill]');
    this.heatLabel = this.q('[data-vfx-heat-label]');

    this.gameoverModal = this.q<HTMLDivElement>('[data-vfx-gameover-modal]');
    this.gameoverCard = this.q<HTMLDivElement>('[data-vfx-gameover-card]');
    this.goWaveEl = this.q<HTMLElement>('[data-go-wave]');
    this.goKillsEl = this.q<HTMLElement>('[data-go-kills]');
    this.goCoinsEl = this.q<HTMLElement>('[data-go-coins]');
    this.goScoreEl = this.q<HTMLElement>('[data-go-score]');
    this.goTimeEl = this.q<HTMLElement>('[data-go-time]');
    this.goBestEl = this.q<HTMLElement>('[data-go-best]');
    this.goRetryBtn = this.q<HTMLButtonElement>('[data-go-retry]');
    this.goReturnBtn = this.q<HTMLButtonElement>('[data-go-return]');

    this.bindEvents();

    // Initialize default progressive-disclosure state on boot
    this.syncOrientationAttr();
    this.syncPerfDom();
    this.syncTrayDom();
    this.syncRelicHudHeight();

    if (typeof ResizeObserver !== 'undefined') {
      this.relicResizeObserver = new ResizeObserver(() => {
        this.syncRelicHudHeight();
      });
      this.relicResizeObserver.observe(this.relicHud);
    }
    window.addEventListener('resize', this.handleWindowResize);
  }

  private q<T extends HTMLElement>(selector: string): T {
    const el = this.root.querySelector(selector);
    if (!el) {
      throw new Error(`VfxCombatHud missing required element: ${selector}`);
    }
    return el as T;
  }

  private buildMarkup(): string {
    const slotsHtml = ABILITY_SPECS.map((spec) => {
      const glyph = ABILITY_GLYPHS[spec.id] ?? '';
      return `
        <button
          type="button"
          class="vfx-skill-slot"
          data-ability-id="${spec.id}"
          style="--vfx-accent:${spec.color}"
          title="[${spec.keyLabel}] ${spec.zhName} (${spec.enName}) — ${spec.descriptionZh}"
        >
          <span class="vfx-skill-slot__key">${spec.keyLabel}</span>
          <span class="vfx-skill-slot__glyph">${glyph}</span>
          <span class="vfx-skill-slot__name">${spec.zhName}</span>
          <span class="vfx-skill-slot__sweep" aria-hidden="true"></span>
          <span class="vfx-skill-slot__cd-text" data-cd-text aria-hidden="true"></span>
        </button>
      `;
    }).join('');

    return `
      <div class="vfx-damage-direction" data-vfx-damage-direction aria-hidden="true"></div>
      <div class="vfx-combat-edge">
        <div class="vfx-combat-notice" data-vfx-combat-notice role="status"></div>
        <div class="vfx-combat-feedback" data-vfx-combat-feedback>
          <span class="vfx-combo" data-vfx-combo></span>
          <div class="vfx-heat"><span data-vfx-heat-label>技能热量 0%</span><div class="vfx-heat-track" role="meter" aria-label="技能热量" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><div class="vfx-heat-fill" data-vfx-heat-fill></div></div></div>
        </div>
      </div>
      <!-- Top-Center Relic: Last Stand Live Wave HUD -->
      <section class="vfx-relic-hud" data-vfx-relic-hud data-hud-panel="relic-hud" aria-live="polite">
        <div class="vfx-relic-hud__top">
          <div class="vfx-relic-wave-badge">
            ${getPixelIconSvg('temple', 'vm-icon-sm')} WAVE <span data-vfx-wave>1</span>
            <small>ELITE</small>
          </div>
          <div class="vfx-relic-metrics">
            <span>存活 <b data-vfx-alive>0</b></span>
            <span>待出击 <b data-vfx-pending>0</b></span>
            <span>分数 <b data-vfx-score>0</b></span>
          </div>
          <button type="button" class="vfx-relic-exit-btn" data-vfx-relic-exit>退出</button>
        </div>
        <div class="vfx-relic-bar-header">
          <span class="vfx-relic-core-title">古代遗迹核心 · RELIC CORE</span>
          <span data-vfx-relic-hp-text>1000 / 1000</span>
        </div>
        <div class="vfx-relic-bar-track">
          <div class="vfx-relic-bar-fill" data-vfx-relic-hp-fill></div>
        </div>
        <div class="vfx-relic-hud__sub">
          <span>金币 <b class="vfx-coin-val" data-vfx-coins>+0</b></span>
          <span>强化 <b data-vfx-upgrades-count>0</b></span>
          <span>最高波次 <b data-vfx-best>0</b></span>
          <span class="vfx-coop-pill" data-vfx-coop-badge>${getPixelIconSvg('handshake', 'vm-icon-xs')}<span>联机 · 1人</span></span>
        </div>
      </section>

      <!-- Co-op Relic Join Invite Banner -->
      <div class="vfx-coop-invite" data-vfx-coop-invite data-hud-panel="coop-invite" role="status">
        <span class="vfx-coop-invite__icon" aria-hidden="true">${getPixelIconSvg('temple', 'vm-icon-sm')}</span>
        <div class="vfx-coop-invite__body">
          <div class="vfx-coop-invite__head">
            <span class="vfx-coop-invite__label" data-vfx-coop-invite-label>队友发起遗迹守卫</span>
            <span class="vfx-coop-invite__badge" data-vfx-coop-invite-wave>W1</span>
          </div>
          <div class="vfx-coop-invite__meta" data-vfx-coop-invite-meta>1人协防 · 点击直接传送参战</div>
        </div>
        <button type="button" class="vfx-coop-invite__join" data-vfx-coop-join>${getPixelIconSvg('bolt', 'vm-icon-xs')}<span>传送协防</span></button>
        <button type="button" class="vfx-coop-invite__dismiss" data-vfx-coop-dismiss aria-label="关闭">${getPixelIconSvg('close', 'vm-icon-xs')}</button>
      </div>

      <!-- Center-Top Compact Glass Event Notification -->
      <div class="vfx-announcement" data-vfx-announcement aria-live="assertive" role="status">
        <span class="vfx-announcement__icon" data-vfx-ann-icon aria-hidden="true">${getPixelIconSvg('temple', 'vm-icon-sm')}</span>
        <div class="vfx-announcement__body">
          <div class="vfx-announcement__head">
            <span class="vfx-announcement__main" data-vfx-ann-main></span>
            <span class="vfx-announcement__eyebrow" data-vfx-ann-eyebrow></span>
          </div>
          <div class="vfx-announcement__zh" data-vfx-ann-zh></div>
        </div>
      </div>

      <button type="button" class="vfx-pill-btn vfx-mobile-relic-entry" data-vfx-mobile-relic-toggle data-hud-action="toggle-relic" aria-label="遗迹守卫">
        ${getPixelIconSvg('temple', 'vm-icon-sm')}<span>遗迹</span>
      </button>

      <!-- Bottom Contextual 10-Skill Dock (Standby Pill <-> Expanded 10-Skill Bar) -->
      <div class="vfx-skill-dock is-collapsed" data-vfx-skill-dock data-hud-panel="skill-dock" data-skill-tray="collapsed">
        <div class="vfx-utility-strip">
          <button
            type="button"
            class="vfx-pill-btn vfx-pill-btn--tray"
            data-vfx-tray-toggle
            data-hud-action="toggle-skill-tray"
            aria-expanded="false"
            aria-label="展开/收起技能栏"
            title="展开/收起 10 技能栏"
          >
            <span class="vfx-pill-icon" aria-hidden="true">${getPixelIconSvg('ctl_skill_cast', 'vm-icon-sm')}</span>
          </button>
          <button
            type="button"
            class="vfx-pill-btn vfx-pill-btn--relic"
            data-vfx-relic-toggle
            data-hud-action="toggle-relic"
            title="开启/退出 遗迹守卫肉鸽波次模式"
          >
            <span class="vfx-label-full" data-vfx-relic-full>${getPixelIconSvg('temple', 'vm-icon-sm')}<span>遗迹守卫</span></span>
            <span class="vfx-label-short" data-vfx-relic-short>${getPixelIconSvg('temple', 'vm-icon-sm')}<span>遗迹</span></span>
          </button>
          <button
            type="button"
            class="vfx-pill-btn vfx-pill-btn--mode"
            data-vfx-skill-mode
            data-hud-action="toggle-skill-mode"
            aria-label="切换攻击/建造模式 (\`)"
            title="徒步时按 \` 切换攻击模式或建造模式（骑车时 1-9/0 始终直接释放技能）"
          >
            <span class="vfx-pill-icon" data-vfx-skill-mode-icon aria-hidden="true">${getPixelIconSvg('ctl_skill_cast', 'vm-icon-sm')}</span>
            <kbd>\`</kbd>
          </button>
          <button
            type="button"
            class="vfx-pill-btn vfx-pill-btn--quick"
            data-vfx-quick-cast
            data-hud-action="quick-cast"
            aria-label="快捷施放当前技能 (G)"
            title="按 G 或鼠标中键朝准星/光标瞬间施放当前技能 · 滚轮可快速切换技能"
          >
            <span class="vfx-pill-icon" aria-hidden="true">${getPixelIconSvg('ctl_skill_cast', 'vm-icon-sm')}</span>
            <kbd>G</kbd>
          </button>
          <button
            type="button"
            class="vfx-pill-btn vfx-pill-btn--perf"
            data-vfx-perf-btn
            title="点击切换特效画质档位 (HIGH / MED / LOW)"
          >
            <span data-vfx-perf-text>60 FPS · 0P · 0DC</span>
            <span class="vfx-perf-tier" data-vfx-perf-tier data-quality="high">HIGH</span>
          </button>
        </div>
        <div class="vfx-skill-bar" data-vfx-skill-bar>
          ${slotsHtml}
        </div>
      </div>

      <!-- 3-Card Roguelike Upgrade Picker Panel -->
      <div class="vfx-upgrade-panel" data-vfx-upgrade-modal aria-label="选择强化卡牌">
        <div class="vfx-upgrade-header">
          <div class="vfx-upgrade-header__row">
            <span class="vfx-upgrade-kicker">波次清空</span>
            <h2>选择一项强化</h2>
          </div>
          <p>点击或按 Alt + 1 / 2 / 3 立即生效</p>
        </div>
        <div class="vfx-upgrade-grid" data-vfx-upgrade-grid></div>
      </div>

      <!-- Game Over / Summary Overlay -->
      <div class="vfx-modal-backdrop vfx-gameover-modal" data-vfx-gameover-modal role="dialog" aria-modal="true" aria-label="遗迹守卫结算">
        <div class="vfx-gameover-card" data-vfx-gameover-card>
          <div class="vfx-gameover-kicker">RELIC: LAST STAND</div>
          <h2>圣物失守</h2>
          <p class="vfx-gameover-sub">ANCIENT RELIC SHATTERED</p>
          <div class="vfx-record-badge">${getPixelIconSvg('trophy', 'vm-icon-sm')}<span>NEW RECORD · 刷新最高纪录！</span></div>
          <div class="vfx-gameover-stats">
            <div class="vfx-gameover-stat"><span>抵达波次</span><b data-go-wave>1</b></div>
            <div class="vfx-gameover-stat"><span>击杀魔物</span><b data-go-kills>0</b></div>
            <div class="vfx-gameover-stat"><span>获得金币</span><b class="is-gold" data-go-coins>+0</b></div>
            <div class="vfx-gameover-stat"><span>总得分</span><b data-go-score>0</b></div>
            <div class="vfx-gameover-stat"><span>坚守时长</span><b data-go-time>00:00</b></div>
            <div class="vfx-gameover-stat"><span>历史最高波</span><b data-go-best>1</b></div>
          </div>
          <div class="vfx-gameover-actions">
            <button type="button" class="vfx-action-btn vfx-action-btn--primary" data-go-retry>${getPixelIconSvg('bolt', 'vm-icon-sm')}<span>再战一次</span></button>
            <button type="button" class="vfx-action-btn vfx-action-btn--secondary" data-go-return>${getPixelIconSvg('bike', 'vm-icon-sm')}<span>返回开放世界</span></button>
          </div>
        </div>
      </div>
    `;
  }

  private bindEvents(): void {
    const slotNodes = this.skillBar.querySelectorAll<HTMLButtonElement>('[data-ability-id]');
    slotNodes.forEach((button) => {
      const id = button.dataset.abilityId as AbilityId;
      const cdText = button.querySelector<HTMLElement>('[data-cd-text]')!;
      this.slots.set(id, {
        button,
        cdText,
        lastRatio: -1,
        lastCooling: false,
        lastDisplay: '',
      });

      button.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
      });
      button.addEventListener('click', (e) => {
        e.stopPropagation();
        blurActiveElement();
        this.callbacks.onSelectAbility?.(id);
      });
    });

    this.trayToggleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      blurActiveElement();
      if (this.onFootElevated && this.callbacks.onToggleSkillMode) {
        this.callbacks.onToggleSkillMode();
      } else {
        this.setExpanded(!this.expanded);
      }
    });

    const toggleRelic = (e: MouseEvent) => {
      e.stopPropagation();
      blurActiveElement();
      this.callbacks.onToggleRelicMode?.();
    };
    this.relicToggleBtn.addEventListener('click', toggleRelic);
    this.q<HTMLButtonElement>('[data-vfx-mobile-relic-toggle]').addEventListener('click', toggleRelic);

    this.relicExitBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      blurActiveElement();
      this.callbacks.onExitRelicMode?.();
    });

    this.coopJoinBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      blurActiveElement();
      this.hideCoopInvite();
      this.callbacks.onJoinCoopRelic?.();
    });

    this.coopDismissBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      blurActiveElement();
      this.hideCoopInvite();
      this.callbacks.onDismissCoopInvite?.();
    });

    this.skillModeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      blurActiveElement();
      this.callbacks.onToggleSkillMode?.();
    });

    this.quickCastBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      blurActiveElement();
      this.callbacks.onQuickCast?.();
    });

    this.perfBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      blurActiveElement();
      const nextIdx = (QUALITY_ORDER.indexOf(this.currentQuality) + 1) % QUALITY_ORDER.length;
      this.setQuality(QUALITY_ORDER[nextIdx]);
      this.callbacks.onCycleQuality?.(this.currentQuality);
    });

    this.goRetryBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.closeModals();
      this.callbacks.onRetryRelic?.();
    });

    this.goReturnBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.closeModals();
      this.callbacks.onExitRelicMode?.();
    });

    window.addEventListener('keydown', this.handleModalKeyDown);
  }

  /**
   * Modal-only keyboard handler: strictly no-op when no modal is open so
   * gameplay keys are never blocked or swallowed.
   */
  private readonly handleModalKeyDown = (e: KeyboardEvent): void => {
    if (!this.upgradeOpen && !this.gameoverOpen) return;

    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable)
    ) {
      return;
    }

    if (this.gameoverOpen) {
      if (e.code === 'KeyR' || e.code === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        this.closeModals();
        this.callbacks.onRetryRelic?.();
      } else if (e.code === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.closeModals();
        this.callbacks.onExitRelicMode?.();
      }
    }
  };

  private emitModalState(): void {
    const next: VfxCombatModalState = this.gameoverOpen ? 'gameover' : 'none';
    if (next !== this.lastEmittedModal) {
      this.lastEmittedModal = next;
      this.callbacks.onModalStateChange?.(next);
    }
  }

  private syncTrayDom(): void {
    const trayState = this.expanded ? 'expanded' : 'collapsed';
    document.documentElement.dataset.skillTray = trayState;
    const hudRoot = document.querySelector<HTMLElement>('.vm-hud-root');
    if (hudRoot) {
      hudRoot.dataset.skillTray = trayState;
    }
    this.skillDock.dataset.skillTray = trayState;
    this.skillDock.classList.toggle('is-expanded', this.expanded);
    this.skillDock.classList.toggle('is-collapsed', !this.expanded);
    this.trayToggleBtn.setAttribute('aria-expanded', String(this.expanded));
    this.trayToggleBtn.classList.toggle('is-active', this.expanded);
    const trayHint = this.expanded ? '收起技能栏' : '展开技能栏';
    this.trayToggleBtn.title = trayHint;
    this.trayToggleBtn.setAttribute('aria-label', trayHint);
  }

  private syncPerfDom(): void {
    this.perfBtn.classList.toggle('is-perf-visible', this.perfVisible);
    this.skillDock.classList.toggle('has-perf-visible', this.perfVisible);
  }

  private syncRelicHudHeight(): void {
    const visible = this.relicHud.classList.contains('is-visible');
    if (!visible) {
      document.documentElement.style.setProperty('--vm-relic-hud-h', '0px');
      return;
    }
    const rect = this.relicHud.getBoundingClientRect();
    const h = rect.height > 0 ? Math.ceil(rect.height + 6) : 0;
    document.documentElement.style.setProperty('--vm-relic-hud-h', `${h}px`);
  }

  private scheduleRelicHudMeasure(): void {
    if (this.relicMeasureRafId !== null) {
      window.cancelAnimationFrame(this.relicMeasureRafId);
    }
    this.relicMeasureRafId = window.requestAnimationFrame(() => {
      this.relicMeasureRafId = null;
      this.syncRelicHudHeight();
    });
  }

  public setExpanded(expanded: boolean): void {
    this.userPinnedExpanded = expanded;
    this.expanded = expanded;
    this.syncTrayDom();
  }

  public isExpanded(): boolean {
    return this.expanded;
  }

  public setPerfVisible(visible: boolean): void {
    if (this.perfVisible === visible) return;
    this.perfVisible = visible;
    this.syncPerfDom();
  }

  public isPerfVisible(): boolean {
    return this.perfVisible;
  }

  public isModalOpen(): boolean {
    return this.gameoverOpen;
  }

  public isUpgradeOpen(): boolean {
    return this.upgradeOpen;
  }

  public handleUpgradeShortcut(e: KeyboardEvent): boolean {
    if (!this.upgradeOpen || this.gameoverOpen || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.repeat) return false;
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return false;
    const index = ['Digit1', 'Digit2', 'Digit3'].indexOf(e.code);
    const picked = this.upgradeOffers[index];
    if (!picked) return false;
    e.preventDefault();
    e.stopPropagation();
    this.hideUpgradeModal();
    this.callbacks.onPickUpgrade?.(picked.id);
    return true;
  }

  public showDamageDirection(angleRad: number, strong: boolean): void {
    if (!Number.isFinite(angleRad)) return;
    this.damageDirection.style.setProperty('--damage-angle', `${angleRad}rad`);
    this.damageAnimation?.cancel();
    this.damageAnimation = this.damageDirection.animate(
      [{ opacity: strong ? 0.8 : 0.58 }, { opacity: 0 }],
      { duration: strong ? 650 : 420, easing: 'ease-out' }
    );
  }

  public showCombatNotice(label: string, icon: PixelIconId): void {
    setIconLabel(this.combatNotice, icon, label, 'vm-icon-xs');
    window.clearTimeout(this.combatNoticeTimer);
    this.combatNoticeTimer = window.setTimeout(() => this.combatNotice.replaceChildren(), 2100);
  }

  public setCombatFeedback(combo: number, heat: number, overheated: boolean): void {
    const value = Math.round(100 * Math.max(0, Math.min(1, heat)));
    const lang = getLang();
    if (combo === this.lastComboShown && value === this.lastHeatShown && overheated === this.lastOverheated && lang === this.lastFeedbackLang) return;
    const zh = lang === 'zh';
    const status = overheated ? (zh ? '技能过热' : 'Overheated') : (zh ? '技能热量' : 'Skill heat');
    this.comboText.textContent = combo > 1 ? (zh ? `${combo} 连击` : `${combo} hits`) : '';
    this.heatLabel.textContent = `${status} ${value}%`;
    this.heatFill.style.width = `${value}%`;
    this.heatFill.parentElement?.setAttribute('aria-label', status);
    this.heatFill.parentElement?.setAttribute('aria-valuenow', String(value));
    this.combatFeedback.classList.toggle('is-overheated', overheated);
    this.combatFeedback.classList.toggle('is-visible', combo > 1 || value > 0 || overheated);
    this.lastComboShown = combo;
    this.lastHeatShown = value;
    this.lastOverheated = overheated;
    this.lastFeedbackLang = lang;
  }

  public setVisible(visible: boolean): void {
    this.skillDock.classList.toggle('is-hidden', !visible);
  }

  private lastSkillKeyBadgeKey = '';
  private lastPerfText = '';

  public setBuildDockOffset(elevated: boolean): void {
    if (this.onFootElevated === elevated) return;
    this.onFootElevated = elevated;
    this.skillDock.classList.toggle('is-on-foot', elevated);
    this.refreshSkillKeyBadgeState();
    if (elevated) {
      // On-foot build & skill docks are strictly mutually exclusive
      this.expanded = this.skillModeEnabled;
    } else {
      this.expanded = this.userPinnedExpanded || this.isArmed || this.relicActive;
    }
    this.syncTrayDom();
  }

  public setSelectedAbility(id: AbilityId | null): void {
    if (this.selectedAbility === id) return;
    this.selectedAbility = id;
    for (const [slotId, refs] of this.slots) {
      refs.button.classList.toggle('is-selected', slotId === id);
    }
  }

  public setArmed(armed: boolean): void {
    if (this.isArmed === armed) return;
    this.isArmed = armed;
    this.skillBar.classList.toggle('is-armed', armed);
    if (armed) {
      if (!this.onFootElevated || this.skillModeEnabled) {
        this.expanded = true;
        this.syncTrayDom();
      }
    } else if (
      !this.userPinnedExpanded &&
      !this.relicActive &&
      !(this.onFootElevated && this.skillModeEnabled)
    ) {
      this.expanded = false;
      this.syncTrayDom();
    }
  }

  public setSkillModeEnabled(enabled: boolean): void {
    if (this.skillModeEnabled === enabled) return;
    this.skillModeEnabled = enabled;
    this.refreshSkillKeyBadgeState();
    if (this.onFootElevated) {
      this.expanded = enabled;
      this.syncTrayDom();
    }
  }

  private refreshSkillKeyBadgeState(): void {
    // Riding: 1-9/0 are ALWAYS dedicated to the 10 GLSL skills (zero conflict!).
    // On-foot: Z cleanly switches 1-9/0 between Voxel Build Bar and 10-Skill Bar so the two rows never collide.
    const keysActive = !this.onFootElevated || this.skillModeEnabled;
    const badgeKey = `${this.onFootElevated ? 1 : 0}:${this.skillModeEnabled ? 1 : 0}`;
    if (this.lastSkillKeyBadgeKey === badgeKey) return;
    this.lastSkillKeyBadgeKey = badgeKey;
    this.skillBar.classList.toggle('is-keys-inactive', !keysActive);
    this.skillModeBtn.classList.toggle('is-on', keysActive);
    const modeLabel = !this.onFootElevated
      ? '1-0 技能就绪'
      : this.skillModeEnabled
        ? '当前: 攻击模式 · 按 ` 切换建造'
        : '当前: 建造模式 · 按 ` 切换攻击';
    this.skillModeIcon.innerHTML = getPixelIconSvg(
      keysActive ? 'ctl_skill_cast' : 'ctl_build_mode',
      'vm-icon-sm'
    );
    this.skillModeBtn.title = modeLabel;
    this.skillModeBtn.setAttribute('aria-label', modeLabel);
  }

  public setAbilityCooldown(
    id: AbilityId,
    remainingSec: number,
    totalSec: number
  ): void {
    const rem = Math.max(0, remainingSec);
    const safeTotal = Math.max(0.001, totalSec);
    this.cooldownState.set(id, { remaining: rem, total: safeTotal });

    const refs = this.slots.get(id);
    if (!refs) return;

    const ratio = Math.max(0, Math.min(1, rem / safeTotal));
    const cooling = rem > 0.02;
    const display = cooling
      ? rem >= 10
        ? String(Math.ceil(rem))
        : rem.toFixed(1)
      : '';

    if (
      Math.abs(ratio - refs.lastRatio) >= 0.008 ||
      cooling !== refs.lastCooling
    ) {
      refs.button.style.setProperty('--vfx-cd', ratio.toFixed(3));
      refs.button.classList.toggle('is-cooling', cooling);
      if (refs.lastCooling && !cooling) {
        refs.button.classList.remove('is-ready-flash');
        void refs.button.offsetWidth;
        refs.button.classList.add('is-ready-flash');
      }
      refs.lastRatio = ratio;
      refs.lastCooling = cooling;
    }

    if (display !== refs.lastDisplay) {
      refs.cdText.textContent = display;
      refs.lastDisplay = display;
    }
  }

  public getAbilityCooldown(id: AbilityId): { remaining: number; total: number } {
    return this.cooldownState.get(id) ?? { remaining: 0, total: 1 };
  }

  public castAbility(id: AbilityId): void {
    this.setSelectedAbility(id);
    if (this.callbacks.onCastAbility) {
      this.callbacks.onCastAbility(id);
    } else {
      this.callbacks.onSelectAbility?.(id);
    }
  }

  public setQuality(quality: QualityLevel): void {
    this.currentQuality = quality;
    this.perfTier.dataset.quality = quality;
    this.perfTier.textContent =
      quality === 'high' ? 'HIGH' : quality === 'medium' ? 'MED' : 'LOW';
  }

  public updatePerfStats(stats: VfxStatsSnapshot): void {
    if (!this.perfVisible) return;
    const fps = Math.max(0, Math.round(stats.fps));
    const pText =
      stats.particles >= 1000
        ? `${(stats.particles / 1000).toFixed(1)}kP`
        : `${Math.round(stats.particles)}P`;
    const nextText = `${fps} FPS · ${pText} · ${Math.round(stats.drawCalls)}DC`;
    if (nextText !== this.lastPerfText) {
      this.lastPerfText = nextText;
      this.perfText.textContent = nextText;
    }
    if (stats.quality !== this.currentQuality) {
      this.setQuality(stats.quality);
    }
  }

  public showCoopInvite(
    hostName: string,
    wave: number,
    playerCount: number,
    relicHpRatio?: number
  ): void {
    const zh = getLang() === 'zh';
    const hpPct =
      typeof relicHpRatio === 'number' && Number.isFinite(relicHpRatio)
        ? Math.max(0, Math.min(100, Math.round(relicHpRatio * 100)))
        : null;
    this.coopInviteLabelEl.textContent = zh
      ? `${hostName} 守卫遗迹`
      : `${hostName} Relic`;
    this.coopInviteWaveEl.textContent = zh ? `W${wave}` : `W${wave}`;
    this.coopInviteMetaEl.textContent = zh
      ? `${playerCount}人${hpPct !== null ? ` · 核心${hpPct}%` : ''} · 传送协防`
      : `${playerCount}P${hpPct !== null ? ` · ${hpPct}% HP` : ''} · Warp in`;
    setIconLabel(this.coopJoinBtn, 'bolt', zh ? '传送协防' : 'Join', 'vm-icon-xs');
    this.coopInviteEl.classList.add('is-visible');
  }

  public hideCoopInvite(): void {
    this.coopInviteEl.classList.remove('is-visible');
  }

  public syncRelicState(snapshot: RelicStateSnapshot): void {
    const prevRelicActive = this.relicActive;
    this.relicActive = snapshot.active;
    this.syncOrientationAttr();
    this.skillDock.classList.toggle('is-relic-active', snapshot.active);
    this.relicToggleBtn.classList.toggle('is-active', snapshot.active);
    if (snapshot.active) {
      if (snapshot.coopPlayerCount > 1) {
        setIconLabel(
          this.relicToggleFull,
          'handshake',
          `遗迹 W${snapshot.wave} (${snapshot.coopPlayerCount}人)`,
          'vm-icon-sm'
        );
      } else {
        setIconLabel(this.relicToggleFull, 'temple', `遗迹 W${snapshot.wave}`, 'vm-icon-sm');
      }
      setIconLabel(this.relicToggleShort, 'temple', `W${snapshot.wave}`, 'vm-icon-sm');
    } else {
      setIconLabel(this.relicToggleFull, 'temple', '遗迹守卫', 'vm-icon-sm');
      setIconLabel(this.relicToggleShort, 'temple', '遗迹', 'vm-icon-sm');
    }

    if (snapshot.active) {
      this.hideCoopInvite();
    }

    if (!prevRelicActive && snapshot.active) {
      this.expanded = true;
      this.syncTrayDom();
    } else if (prevRelicActive && !snapshot.active) {
      this.clearAnnouncements();
      if (
        !this.userPinnedExpanded &&
        !this.isArmed &&
        !(this.onFootElevated && this.skillModeEnabled)
      ) {
        this.expanded = false;
        this.syncTrayDom();
      }
    }

    const showTopHud = snapshot.active && snapshot.phase !== 'gameover';
    const wasTopHudVisible = this.relicHud.classList.contains('is-visible');
    this.relicHud.classList.toggle('is-visible', showTopHud);
    this.relicHud.classList.toggle('is-elite', snapshot.isEliteWave);
    this.relicHud.classList.toggle(
      'is-warn',
      snapshot.relicHpRatio <= 0.48 && snapshot.relicHpRatio > 0.22
    );
    this.relicHud.classList.toggle('is-critical', snapshot.relicHpRatio <= 0.22);

    if (snapshot.active) {
      this.relicWaveEl.textContent = String(snapshot.wave);
      this.relicAliveEl.textContent = String(snapshot.enemiesAlive);
      this.relicPendingEl.textContent = String(snapshot.enemiesPending);
      this.relicScoreEl.textContent = formatNum(snapshot.score);
      this.relicBestEl.textContent = String(snapshot.bestWave);
      this.relicCoinsEl.textContent = `+${formatNum(snapshot.coinsEarned)}`;
      const totalStacks = snapshot.appliedUpgrades.reduce(
        (acc, entry) => acc + entry.stacks,
        0
      );
      this.relicUpgradesEl.textContent = String(totalStacks);
      this.relicHpTextEl.textContent = `${snapshot.relicHp} / ${snapshot.relicMaxHp}`;
      this.relicHpFillEl.style.width = `${Math.max(0, Math.min(100, snapshot.relicHpRatio * 100)).toFixed(1)}%`;
      if (snapshot.coopRole === 'client') {
        setIconLabel(
          this.relicCoopBadgeEl,
          'handshake',
          `协防 ${snapshot.coopHostName} · ${snapshot.coopPlayerCount}人`,
          'vm-icon-xs'
        );
        this.relicCoopBadgeEl.classList.add('is-coop');
      } else if (snapshot.coopRole === 'host') {
        setIconLabel(
          this.relicCoopBadgeEl,
          'handshake',
          `联机房主 · ${snapshot.coopPlayerCount}人`,
          'vm-icon-xs'
        );
        this.relicCoopBadgeEl.classList.toggle('is-coop', snapshot.coopPlayerCount > 1);
      } else {
        this.relicCoopBadgeEl.textContent = '单人守卫';
        this.relicCoopBadgeEl.classList.remove('is-coop');
      }
    }

    if (showTopHud !== wasTopHudVisible) {
      this.syncRelicHudHeight();
      if (showTopHud) {
        this.scheduleRelicHudMeasure();
      }
    }

    if (snapshot.phase === 'upgrading' && snapshot.upgradeChoices.length > 0) {
      if (!this.upgradeOpen) {
        this.showUpgradeModal(snapshot.upgradeChoices, snapshot.appliedUpgrades);
      }
    } else if (this.upgradeOpen) {
      this.hideUpgradeModal();
    }

    if (snapshot.phase === 'gameover') {
      if (!this.gameoverOpen) {
        this.showGameOverModal(snapshot);
      }
    } else if (this.gameoverOpen) {
      this.hideGameOverModal();
    }
  }

  public showUpgradeModal(
    offers: readonly RelicUpgradeCard[],
    applied: RelicStateSnapshot['appliedUpgrades'] = []
  ): void {
    this.upgradeOffers = [...offers];
    const stackMap = new Map(applied.map((e) => [e.card.id, e.stacks]));
    this.upgradeGrid.replaceChildren();

    const zh = getLang() === 'zh';
    const kickerEl = this.upgradeModal.querySelector<HTMLElement>('.vfx-upgrade-kicker');
    const titleEl = this.upgradeModal.querySelector<HTMLElement>('.vfx-upgrade-header h2');
    const hintEl = this.upgradeModal.querySelector<HTMLElement>('.vfx-upgrade-header p');
    if (kickerEl) kickerEl.textContent = zh ? '波次清空' : 'WAVE CLEARED';
    if (titleEl) titleEl.textContent = zh ? '选择一项强化' : 'Choose an Upgrade';
    if (hintEl) hintEl.textContent = zh ? '点击或按 Alt + 1 / 2 / 3 立即生效' : 'Click or press Alt + 1 / 2 / 3';

    offers.forEach((card, index) => {
      const currentStacks = stackMap.get(card.id) ?? 0;
      const stackTag = currentStacks > 0 ? `<span class="vfx-upgrade-stack">Lv.${currentStacks + 1}</span>` : '';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'vfx-upgrade-card';
      btn.dataset.rarity = card.rarity;
      btn.style.setProperty('--card-accent', card.accent);
      btn.innerHTML = `
        <div class="vfx-upgrade-card__top">
          <span class="vfx-upgrade-key"><span class="vfx-desktop-key">Alt ${index + 1}</span><span class="vfx-mobile-key">${index + 1}</span></span>
          <span class="vfx-upgrade-rarity">${rarityLabelZh(card.rarity)}</span>
        </div>
        <div class="vfx-upgrade-icon">${getPixelIconSvg(card.icon, 'vm-icon-sm')}</div>
        <h3><span>${zh ? card.titleZh : card.titleEn}</span>${stackTag}</h3>
        <h4>${card.titleEn}</h4>
        <p>${zh ? card.descriptionZh : card.descriptionEn}</p>
        <small>${currentStacks > 0 ? `Lv.${currentStacks} → Lv.${currentStacks + 1}` : card.descriptionEn}</small>
      `;
      btn.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); });
      btn.addEventListener(
        'click',
        (e) => {
          e.stopPropagation();
          this.hideUpgradeModal();
          this.callbacks.onPickUpgrade?.(card.id);
        },
        { once: true }
      );
      this.upgradeGrid.appendChild(btn);
    });

    this.clearAnnouncements();
    this.upgradeOpen = true;
    this.upgradeModal.classList.add('is-visible');
    this.emitModalState();
  }

  public hideUpgradeModal(): void {
    if (!this.upgradeOpen && !this.upgradeModal.classList.contains('is-visible')) {
      return;
    }
    this.upgradeOpen = false;
    this.upgradeOffers = [];
    this.upgradeModal.classList.remove('is-visible');
    const active = document.activeElement;
    if (active instanceof HTMLElement && this.upgradeModal.contains(active)) active.blur();
    this.emitModalState();
  }

  public showGameOverModal(snapshot: RelicStateSnapshot): void {
    this.goWaveEl.textContent = String(snapshot.wave);
    this.goKillsEl.textContent = formatNum(snapshot.kills);
    this.goCoinsEl.textContent = `+${formatNum(snapshot.coinsEarned)}`;
    this.goScoreEl.textContent = formatNum(snapshot.score);
    this.goTimeEl.textContent = formatDuration(snapshot.elapsedTime);
    this.goBestEl.textContent = String(snapshot.bestWave);
    this.gameoverCard.classList.toggle('is-new-record', snapshot.newRecord);
    this.gameoverOpen = true;
    this.gameoverModal.classList.add('is-visible');
    this.emitModalState();
  }

  public hideGameOverModal(): void {
    if (!this.gameoverOpen && !this.gameoverModal.classList.contains('is-visible')) {
      return;
    }
    this.gameoverOpen = false;
    this.gameoverModal.classList.remove('is-visible');
    blurActiveElement();
    this.emitModalState();
  }

  public closeModals(): void {
    this.hideUpgradeModal();
    this.hideGameOverModal();
  }

  public announce(payload: CombatAnnouncement): boolean {
    const now = performance.now();
    const priority = payload.priority ?? 2;
    const duration = payload.duration ?? 2000;
    const tone: AnnouncementTone = payload.tone ?? 'wave';

    if ((this.announceCooldowns.get(payload.key) ?? 0) > now) {
      return false;
    }
    if (
      this.announceRoot.classList.contains('is-visible') &&
      priority < this.announcePriority
    ) {
      return false;
    }

    const iconId = payload.icon ?? defaultAnnouncementIcon(tone);
    this.announcePriority = priority;
    this.announceIcon.innerHTML = getPixelIconSvg(iconId, 'vm-icon-sm');
    this.announceEyebrow.textContent = payload.eyebrow ?? '';
    this.announceMain.textContent = payload.main;
    this.announceZh.textContent = payload.zh ?? '';
    this.announceRoot.dataset.tone = tone;

    this.announceRoot.classList.remove('is-visible');
    void this.announceRoot.offsetWidth;
    this.announceRoot.classList.add('is-visible');

    window.clearTimeout(this.announceTimer);
    this.announceTimer = window.setTimeout(() => {
      this.announceRoot.classList.remove('is-visible');
      this.announcePriority = -1;
    }, duration);

    this.announceCooldowns.set(payload.key, now + Math.min(duration, 900));
    return true;
  }

  public clearAnnouncements(): void {
    window.clearTimeout(this.announceTimer);
    this.announceRoot.classList.remove('is-visible');
    this.announcePriority = -1;
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.handleModalKeyDown);
    window.removeEventListener('resize', this.handleWindowResize);
    if (this.relicResizeObserver) {
      this.relicResizeObserver.disconnect();
      this.relicResizeObserver = null;
    }
    if (this.relicMeasureRafId !== null) {
      window.cancelAnimationFrame(this.relicMeasureRafId);
      this.relicMeasureRafId = null;
    }
    document.documentElement.style.setProperty('--vm-relic-hud-h', '0px');
    this.clearAnnouncements();
    window.clearTimeout(this.combatNoticeTimer);
    this.damageAnimation?.cancel();
    this.closeModals();
    this.slots.clear();
    this.cooldownState.clear();
    this.root.remove();
  }
}
