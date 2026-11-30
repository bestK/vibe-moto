import './arcadeCity.css';
import {
  CS16_ROOMS,
  SNOWBALL_ROOMS,
  type ArcadeGameId,
  type ArcadeGameSession,
  type ArcadeHudSnapshot,
  type ArcadeMatchResult,
  type ArcadeRoomSpec,
} from '../gameplay/arcade/arcadeTypes';
import { SnowballArenaGame } from '../gameplay/arcade/SnowballArenaGame';
import { Cs16ArenaGame } from '../gameplay/arcade/Cs16ArenaGame';
import { getLang, onLangChange, type Lang } from '../i18n';

export interface ArcadeCityModalCallbacks {
  onOpenChange?: (open: boolean) => void;
  onMatchReward?: (result: ArcadeMatchResult) => void;
  getPlayerName: () => string;
}

export interface ArcadeCityDebugState {
  open: boolean;
  view: 'lobby' | 'playing';
  activeGame: ArcadeGameId | null;
  activeRoomId: string | null;
  activeRoomCode: string | null;
  roomCounts: { snowball: number; cs16: number };
  hud: ArcadeHudSnapshot | null;
}

export interface ArcadeCityDebugHandle {
  open: (initialGame?: ArcadeGameId) => void;
  close: () => void;
  isOpen: () => boolean;
  joinRoom: (gameId: ArcadeGameId, roomNumber: 1 | 2 | 3) => void;
  leaveToLobby: () => void;
  getState: () => ArcadeCityDebugState;
}

declare global {
  interface Window {
    __VMOTO_ARCADE__?: ArcadeCityDebugHandle;
  }
}

type WingFilter = 'all' | ArcadeGameId;

interface TouchJoystickState {
  pointerId: number | null;
  centerX: number;
  centerY: number;
  radius: number;
}

interface TouchAimState {
  pointerId: number | null;
  lastX: number;
  lastY: number;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatTimer(sec: number): string {
  const clamped = Math.max(0, Math.ceil(sec));
  const mins = Math.floor(clamped / 60);
  const rem = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export class ArcadeCityModal {
  private readonly parent: HTMLElement;
  private readonly callbacks: ArcadeCityModalCallbacks;
  private readonly root: HTMLDivElement;
  private readonly shell: HTMLDivElement;

  // Lobby DOM refs
  private readonly lobbyEl: HTMLDivElement;
  private readonly livePillTextEl: HTMLSpanElement;
  private readonly titleEl: HTMLHeadingElement;
  private readonly subtitleEl: HTMLParagraphElement;
  private readonly tabAllBtn: HTMLButtonElement;
  private readonly tabSnowBtn: HTMLButtonElement;
  private readonly tabCsBtn: HTMLButtonElement;
  private readonly closeLobbyBtn: HTMLButtonElement;
  private readonly wingsEl: HTMLDivElement;
  private readonly snowWingEl: HTMLElement;
  private readonly csWingEl: HTMLElement;
  private readonly snowWingNameEl: HTMLHeadingElement;
  private readonly snowWingSubEl: HTMLParagraphElement;
  private readonly snowWingCountEl: HTMLSpanElement;
  private readonly snowRoomListEl: HTMLDivElement;
  private readonly csWingNameEl: HTMLHeadingElement;
  private readonly csWingSubEl: HTMLParagraphElement;
  private readonly csWingCountEl: HTMLSpanElement;
  private readonly csRoomListEl: HTMLDivElement;

  // Stage DOM refs
  private readonly stageEl: HTMLDivElement;
  private readonly stageBadgeEl: HTMLSpanElement;
  private readonly roomSwitchEl: HTMLDivElement;
  private readonly scoreBlueEl: HTMLSpanElement;
  private readonly scoreRedEl: HTMLSpanElement;
  private readonly scoreGoalEl: HTMLSpanElement;
  private readonly timerEl: HTMLSpanElement;
  private readonly miniStatEl: HTMLSpanElement;
  private readonly backLobbyBtn: HTMLButtonElement;
  private readonly exitArcadeBtn: HTMLButtonElement;
  private readonly viewportEl: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly controlsKeysEl: HTMLSpanElement;
  private readonly controlsStatusEl: HTMLSpanElement;

  // Touch overlay refs
  private readonly touchOverlayEl: HTMLDivElement;
  private readonly touchJoyEl: HTMLDivElement;
  private readonly touchKnobEl: HTMLDivElement;
  private readonly touchAimPadEl: HTMLDivElement;
  private readonly touchFireBtn: HTMLButtonElement;
  private readonly touchSpecialBtn: HTMLButtonElement;
  private readonly touchWeaponsEl: HTMLDivElement;
  private readonly weaponButtons: HTMLButtonElement[] = [];

  // Result overlay refs
  private readonly resultOverlayEl: HTMLDivElement;
  private readonly resultCardEl: HTMLDivElement;
  private readonly resultBannerEl: HTMLHeadingElement;
  private readonly resultSummaryEl: HTMLParagraphElement;
  private readonly resultScoreLabelEl: HTMLSpanElement;
  private readonly resultScoreValEl: HTMLSpanElement;
  private readonly resultKdLabelEl: HTMLSpanElement;
  private readonly resultKdValEl: HTMLSpanElement;
  private readonly resultModeLabelEl: HTMLSpanElement;
  private readonly resultModeValEl: HTMLSpanElement;
  private readonly resultCoinsEl: HTMLDivElement;
  private readonly playAgainBtn: HTMLButtonElement;
  private readonly resultLobbyBtn: HTMLButtonElement;

  // State
  private lang: Lang = getLang();
  private opened = false;
  private view: 'lobby' | 'playing' = 'lobby';
  private wingFilter: WingFilter = 'all';
  private highlightedWing: ArcadeGameId | null = null;
  private activeGame: ArcadeGameId | null = null;
  private activeRoom: ArcadeRoomSpec | null = null;
  private activeWeaponSlot = 1;
  private session: ArcadeGameSession | null = null;
  private latestHud: ArcadeHudSnapshot | null = null;
  private lastMatchResult: ArcadeMatchResult | null = null;
  private rewardGrantedForSession = false;
  private lastCanvasW = 0;
  private lastCanvasH = 0;
  private destroyed = false;

  private readonly joyState: TouchJoystickState = {
    pointerId: null,
    centerX: 0,
    centerY: 0,
    radius: 36,
  };
  private readonly aimState: TouchAimState = {
    pointerId: null,
    lastX: 0,
    lastY: 0,
  };
  private firePointerId: number | null = null;

  private resizeObserver: ResizeObserver | null = null;
  private unsubLang: (() => void) | null = null;
  private readonly handleWindowKeyDown: (e: KeyboardEvent) => void;
  private readonly handleWindowResize: () => void;
  private readonly handleTouchReveal: () => void;

  constructor(parent: HTMLElement, callbacks: ArcadeCityModalCallbacks) {
    this.parent = parent;
    this.callbacks = callbacks;

    this.root = document.createElement('div');
    this.root.className = 'vm-arcade-modal is-hidden';
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-modal', 'true');
    this.root.setAttribute('aria-hidden', 'true');
    this.root.dataset.arcadeModal = 'root';

    this.shell = document.createElement('div');
    this.shell.className = 'vm-ac-shell';
    this.root.appendChild(this.shell);

    // =========================================================================
    // 1. LOBBY VIEW
    // =========================================================================
    this.lobbyEl = document.createElement('div');
    this.lobbyEl.className = 'vm-ac-lobby';
    this.shell.appendChild(this.lobbyEl);

    const headerEl = document.createElement('header');
    headerEl.className = 'vm-ac-header';

    const brandEl = document.createElement('div');
    brandEl.className = 'vm-ac-brand';

    const brandTopEl = document.createElement('div');
    brandTopEl.className = 'vm-ac-brand-top';

    const livePill = document.createElement('span');
    livePill.className = 'vm-ac-live-pill';
    const liveDot = document.createElement('span');
    liveDot.className = 'vm-ac-live-dot';
    this.livePillTextEl = document.createElement('span');
    livePill.append(liveDot, this.livePillTextEl);

    this.titleEl = document.createElement('h2');
    this.titleEl.className = 'vm-ac-title';
    this.titleEl.textContent = 'VIBE 娱乐城 // ARCADE CITY';
    brandTopEl.append(livePill, this.titleEl);

    this.subtitleEl = document.createElement('p');
    this.subtitleEl.className = 'vm-ac-subtitle';
    brandEl.append(brandTopEl, this.subtitleEl);

    const headerActionsEl = document.createElement('div');
    headerActionsEl.className = 'vm-ac-header-actions';

    const tabsEl = document.createElement('div');
    tabsEl.className = 'vm-ac-tabs';
    tabsEl.setAttribute('role', 'tablist');

    this.tabAllBtn = document.createElement('button');
    this.tabAllBtn.type = 'button';
    this.tabAllBtn.className = 'vm-ac-tab is-active';
    this.tabAllBtn.dataset.wing = 'all';

    this.tabSnowBtn = document.createElement('button');
    this.tabSnowBtn.type = 'button';
    this.tabSnowBtn.className = 'vm-ac-tab';
    this.tabSnowBtn.dataset.wing = 'snowball';

    this.tabCsBtn = document.createElement('button');
    this.tabCsBtn.type = 'button';
    this.tabCsBtn.className = 'vm-ac-tab';
    this.tabCsBtn.dataset.wing = 'cs16';

    tabsEl.append(this.tabAllBtn, this.tabSnowBtn, this.tabCsBtn);

    this.closeLobbyBtn = document.createElement('button');
    this.closeLobbyBtn.type = 'button';
    this.closeLobbyBtn.className = 'vm-ac-btn vm-ac-btn--close';
    this.closeLobbyBtn.dataset.arcadeAction = 'close';

    headerActionsEl.append(tabsEl, this.closeLobbyBtn);
    headerEl.append(brandEl, headerActionsEl);
    this.lobbyEl.appendChild(headerEl);

    const lobbyBodyEl = document.createElement('div');
    lobbyBodyEl.className = 'vm-ac-lobby-body';

    this.wingsEl = document.createElement('div');
    this.wingsEl.className = 'vm-ac-wings';
    lobbyBodyEl.appendChild(this.wingsEl);
    this.lobbyEl.appendChild(lobbyBodyEl);

    // Snowball Wing
    const snowWing = this.createWingShell('snowball', '❄');
    this.snowWingEl = snowWing.wingEl;
    this.snowWingNameEl = snowWing.nameEl;
    this.snowWingSubEl = snowWing.subEl;
    this.snowWingCountEl = snowWing.countEl;
    this.snowRoomListEl = snowWing.listEl;

    // CS 1.6 Wing
    const csWing = this.createWingShell('cs16', '🎯');
    this.csWingEl = csWing.wingEl;
    this.csWingNameEl = csWing.nameEl;
    this.csWingSubEl = csWing.subEl;
    this.csWingCountEl = csWing.countEl;
    this.csRoomListEl = csWing.listEl;

    this.wingsEl.append(this.snowWingEl, this.csWingEl);

    // =========================================================================
    // 2. IN-GAME STAGE VIEW
    // =========================================================================
    this.stageEl = document.createElement('div');
    this.stageEl.className = 'vm-ac-stage is-hidden';
    this.shell.appendChild(this.stageEl);

    const stageBarEl = document.createElement('div');
    stageBarEl.className = 'vm-ac-stage-bar';

    const stageLeftEl = document.createElement('div');
    stageLeftEl.className = 'vm-ac-stage-left';

    this.stageBadgeEl = document.createElement('span');
    this.stageBadgeEl.className = 'vm-ac-stage-badge';

    this.roomSwitchEl = document.createElement('div');
    this.roomSwitchEl.className = 'vm-ac-room-switch';
    stageLeftEl.append(this.stageBadgeEl, this.roomSwitchEl);

    const stageHudEl = document.createElement('div');
    stageHudEl.className = 'vm-ac-stage-hud';

    const scorePillEl = document.createElement('span');
    scorePillEl.className = 'vm-ac-score-pill';
    this.scoreBlueEl = document.createElement('span');
    this.scoreBlueEl.className = 'vm-ac-score-blue';
    this.scoreBlueEl.textContent = '0';
    const scoreSep = document.createElement('span');
    scoreSep.className = 'vm-ac-score-sep';
    scoreSep.textContent = ':';
    this.scoreRedEl = document.createElement('span');
    this.scoreRedEl.className = 'vm-ac-score-red';
    this.scoreRedEl.textContent = '0';
    this.scoreGoalEl = document.createElement('span');
    this.scoreGoalEl.className = 'vm-ac-score-goal';
    this.scoreGoalEl.textContent = '/15';
    scorePillEl.append(this.scoreBlueEl, scoreSep, this.scoreRedEl, this.scoreGoalEl);

    this.timerEl = document.createElement('span');
    this.timerEl.className = 'vm-ac-timer-pill';
    this.timerEl.textContent = '01:30';

    this.miniStatEl = document.createElement('span');
    this.miniStatEl.className = 'vm-ac-mini-stat';
    this.miniStatEl.textContent = 'HP 100 · K/D 0/0';

    stageHudEl.append(scorePillEl, this.timerEl, this.miniStatEl);

    const stageRightEl = document.createElement('div');
    stageRightEl.className = 'vm-ac-stage-right';

    this.backLobbyBtn = document.createElement('button');
    this.backLobbyBtn.type = 'button';
    this.backLobbyBtn.className = 'vm-ac-btn';
    this.backLobbyBtn.dataset.arcadeAction = 'lobby';

    this.exitArcadeBtn = document.createElement('button');
    this.exitArcadeBtn.type = 'button';
    this.exitArcadeBtn.className = 'vm-ac-btn vm-ac-btn--close';
    this.exitArcadeBtn.dataset.arcadeAction = 'close';

    stageRightEl.append(this.backLobbyBtn, this.exitArcadeBtn);
    stageBarEl.append(stageLeftEl, stageHudEl, stageRightEl);

    this.viewportEl = document.createElement('div');
    this.viewportEl.className = 'vm-ac-stage-viewport';

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'vm-arcade-canvas';
    this.canvas.tabIndex = 0;
    this.viewportEl.appendChild(this.canvas);

    // Touch Overlay
    this.touchOverlayEl = document.createElement('div');
    this.touchOverlayEl.className = 'vm-ac-touch-overlay';

    this.touchJoyEl = document.createElement('div');
    this.touchJoyEl.className = 'vm-ac-touch-joy';
    this.touchKnobEl = document.createElement('div');
    this.touchKnobEl.className = 'vm-ac-touch-knob';
    this.touchJoyEl.appendChild(this.touchKnobEl);

    const touchRightEl = document.createElement('div');
    touchRightEl.className = 'vm-ac-touch-right';

    this.touchAimPadEl = document.createElement('div');
    this.touchAimPadEl.className = 'vm-ac-touch-aim-pad';

    const touchActionsEl = document.createElement('div');
    touchActionsEl.className = 'vm-ac-touch-actions';

    this.touchSpecialBtn = document.createElement('button');
    this.touchSpecialBtn.type = 'button';
    this.touchSpecialBtn.className = 'vm-ac-touch-btn';

    this.touchFireBtn = document.createElement('button');
    this.touchFireBtn.type = 'button';
    this.touchFireBtn.className = 'vm-ac-touch-btn vm-ac-touch-btn--fire';

    touchActionsEl.append(this.touchSpecialBtn, this.touchFireBtn);
    touchRightEl.append(this.touchAimPadEl, touchActionsEl);

    this.touchWeaponsEl = document.createElement('div');
    this.touchWeaponsEl.className = 'vm-ac-touch-weapons is-hidden';
    const weaponSpecs: ReadonlyArray<{ slot: number; label: string }> = [
      { slot: 1, label: '1 AK' },
      { slot: 2, label: '2 M4' },
      { slot: 3, label: '3 AWP' },
      { slot: 4, label: '4 DGL' },
    ];
    for (const ws of weaponSpecs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'vm-ac-weapon-tap';
      btn.textContent = ws.label;
      btn.dataset.slot = String(ws.slot);
      btn.addEventListener('pointerdown', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.activeWeaponSlot = ws.slot;
        this.syncWeaponButtons();
        this.session?.selectSlot?.(ws.slot);
      });
      this.weaponButtons.push(btn);
      this.touchWeaponsEl.appendChild(btn);
    }
    const reloadTapBtn = document.createElement('button');
    reloadTapBtn.type = 'button';
    reloadTapBtn.className = 'vm-ac-weapon-tap';
    reloadTapBtn.textContent = 'R';
    reloadTapBtn.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', code: 'KeyR', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keyup', { key: 'r', code: 'KeyR', bubbles: true }));
    });
    this.touchWeaponsEl.appendChild(reloadTapBtn);

    this.touchOverlayEl.append(this.touchJoyEl, this.touchWeaponsEl, touchRightEl);
    this.viewportEl.appendChild(this.touchOverlayEl);

    // Match Result Overlay
    this.resultOverlayEl = document.createElement('div');
    this.resultOverlayEl.className = 'vm-ac-result-overlay is-hidden';

    this.resultCardEl = document.createElement('div');
    this.resultCardEl.className = 'vm-ac-result-card';

    this.resultBannerEl = document.createElement('h3');
    this.resultBannerEl.className = 'vm-ac-result-banner';

    this.resultSummaryEl = document.createElement('p');
    this.resultSummaryEl.className = 'vm-ac-result-summary';

    const statsEl = document.createElement('div');
    statsEl.className = 'vm-ac-result-stats';

    const scoreStat = this.createResultStatBox();
    this.resultScoreLabelEl = scoreStat.labelEl;
    this.resultScoreValEl = scoreStat.valEl;

    const kdStat = this.createResultStatBox();
    this.resultKdLabelEl = kdStat.labelEl;
    this.resultKdValEl = kdStat.valEl;

    const modeStat = this.createResultStatBox();
    this.resultModeLabelEl = modeStat.labelEl;
    this.resultModeValEl = modeStat.valEl;

    statsEl.append(scoreStat.boxEl, kdStat.boxEl, modeStat.boxEl);

    this.resultCoinsEl = document.createElement('div');
    this.resultCoinsEl.className = 'vm-ac-result-coins';

    const resultActionsEl = document.createElement('div');
    resultActionsEl.className = 'vm-ac-result-actions';

    this.playAgainBtn = document.createElement('button');
    this.playAgainBtn.type = 'button';
    this.playAgainBtn.className = 'vm-ac-btn vm-ac-btn--primary';
    this.playAgainBtn.dataset.arcadeAction = 'restart';

    this.resultLobbyBtn = document.createElement('button');
    this.resultLobbyBtn.type = 'button';
    this.resultLobbyBtn.className = 'vm-ac-btn';
    this.resultLobbyBtn.dataset.arcadeAction = 'result-lobby';

    resultActionsEl.append(this.playAgainBtn, this.resultLobbyBtn);
    this.resultCardEl.append(
      this.resultBannerEl,
      this.resultSummaryEl,
      statsEl,
      this.resultCoinsEl,
      resultActionsEl
    );
    this.resultOverlayEl.appendChild(this.resultCardEl);
    this.viewportEl.appendChild(this.resultOverlayEl);

    // Bottom Controls Hint Bar
    const controlsBarEl = document.createElement('div');
    controlsBarEl.className = 'vm-ac-controls-bar';
    this.controlsKeysEl = document.createElement('span');
    this.controlsKeysEl.className = 'vm-ac-controls-keys';
    this.controlsStatusEl = document.createElement('span');
    this.controlsStatusEl.className = 'vm-ac-controls-status';
    controlsBarEl.append(this.controlsKeysEl, this.controlsStatusEl);

    this.stageEl.append(stageBarEl, this.viewportEl, controlsBarEl);

    // Mount into parent
    this.parent.appendChild(this.root);

    // Wire events
    this.tabAllBtn.addEventListener('click', () => this.setWingFilter('all'));
    this.tabSnowBtn.addEventListener('click', () => this.setWingFilter('snowball'));
    this.tabCsBtn.addEventListener('click', () => this.setWingFilter('cs16'));
    this.closeLobbyBtn.addEventListener('click', () => this.close());
    this.backLobbyBtn.addEventListener('click', () => this.leaveToLobby());
    this.exitArcadeBtn.addEventListener('click', () => this.close());
    this.playAgainBtn.addEventListener('click', () => this.restartCurrentMatch());
    this.resultLobbyBtn.addEventListener('click', () => this.leaveToLobby());

    // Clicking backdrop closes modal in lobby view only
    this.root.addEventListener('click', (ev) => {
      if (ev.target === this.root && this.view === 'lobby') {
        this.close();
      }
    });

    this.bindTouchControls();

    this.handleWindowKeyDown = (ev: KeyboardEvent) => {
      if (!this.opened) return;
      if (ev.key === 'Escape') {
        // If pointer lock is currently active (e.g. inside CS 1.6), let browser unlock pointer first.
        if (typeof document !== 'undefined' && document.pointerLockElement) {
          return;
        }
        ev.preventDefault();
        ev.stopPropagation();
        if (this.view === 'playing') {
          this.leaveToLobby();
        } else {
          this.close();
        }
      }
    };
    window.addEventListener('keydown', this.handleWindowKeyDown);

    this.handleWindowResize = () => {
      if (this.opened && this.view === 'playing') {
        this.syncCanvasSize();
      }
    };
    window.addEventListener('resize', this.handleWindowResize);

    this.handleTouchReveal = () => {
      this.touchOverlayEl.classList.add('is-forced-visible');
    };
    this.root.addEventListener('touchstart', this.handleTouchReveal, { passive: true, once: true });

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        if (this.opened && this.view === 'playing') {
          this.syncCanvasSize();
        }
      });
      this.resizeObserver.observe(this.viewportEl);
    }

    this.unsubLang = onLangChange((nextLang) => {
      this.lang = nextLang;
      this.renderLocalizedChrome();
      this.renderRoomCards();
      this.renderStageHeader();
      if (this.latestHud) {
        this.applyHudSnapshot(this.latestHud);
      }
      if (this.lastMatchResult && !this.resultOverlayEl.classList.contains('is-hidden')) {
        this.showMatchResult(this.lastMatchResult);
      }
    });

    // Initial render
    this.renderLocalizedChrome();
    this.renderRoomCards();
    this.applyWingFilter();

    // Register diagnostic global handle
    window.__VMOTO_ARCADE__ = {
      open: (initialGame?: ArcadeGameId) => this.open(initialGame),
      close: () => this.close(),
      isOpen: () => this.isOpen(),
      joinRoom: (gameId: ArcadeGameId, roomNumber: 1 | 2 | 3) => this.joinRoom(gameId, roomNumber),
      leaveToLobby: () => this.leaveToLobby(),
      getState: () => this.getDebugState(),
    };
  }

  public open(initialGame?: ArcadeGameId): void {
    if (this.destroyed) return;
    const wasOpen = this.opened;
    this.opened = true;
    this.root.classList.remove('is-hidden');
    this.root.setAttribute('aria-hidden', 'false');

    if (this.view === 'lobby') {
      this.highlightedWing = initialGame ?? null;
      // Keep both wings visible on desktop so all 6 rooms are immediately browsable,
      // while highlighting the requested game wing (or filtering if user explicitly picks a tab).
      this.wingFilter = 'all';
      this.applyWingFilter();
      this.renderRoomCards();
      if (initialGame) {
        const targetWing = initialGame === 'snowball' ? this.snowWingEl : this.csWingEl;
        requestAnimationFrame(() => {
          targetWing.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        });
      }
    } else {
      requestAnimationFrame(() => this.syncCanvasSize());
    }

    if (!wasOpen) {
      this.callbacks.onOpenChange?.(true);
    }
  }

  public close(): void {
    if (this.destroyed) return;
    const wasOpen = this.opened;
    this.exitPointerLockSafe();
    this.teardownSession();

    this.opened = false;
    this.view = 'lobby';
    this.activeGame = null;
    this.activeRoom = null;
    this.latestHud = null;
    this.lastMatchResult = null;
    this.rewardGrantedForSession = false;

    this.shell.classList.remove('is-playing');
    this.lobbyEl.classList.remove('is-hidden');
    this.stageEl.classList.add('is-hidden');
    this.resultOverlayEl.classList.add('is-hidden');
    this.root.classList.add('is-hidden');
    this.root.setAttribute('aria-hidden', 'true');

    if (wasOpen) {
      this.callbacks.onOpenChange?.(false);
    }
  }

  public isOpen(): boolean {
    return this.opened;
  }

  public joinRoom(gameId: ArcadeGameId, roomNumber: 1 | 2 | 3): void {
    if (this.destroyed) return;
    if (!this.opened) {
      this.open(gameId);
    }

    const rooms = gameId === 'snowball' ? SNOWBALL_ROOMS : CS16_ROOMS;
    const room = rooms.find((r) => r.roomNumber === roomNumber) ?? rooms[0];
    if (!room) return;

    this.exitPointerLockSafe();
    this.teardownSession();

    this.view = 'playing';
    this.activeGame = gameId;
    this.activeRoom = room;
    this.activeWeaponSlot = 1;
    this.latestHud = null;
    this.lastMatchResult = null;
    this.rewardGrantedForSession = false;
    this.lastCanvasW = 0;
    this.lastCanvasH = 0;

    this.shell.classList.add('is-playing');
    this.lobbyEl.classList.add('is-hidden');
    this.stageEl.classList.remove('is-hidden');
    this.stageEl.dataset.game = gameId;
    this.resultOverlayEl.classList.add('is-hidden');
    this.touchWeaponsEl.classList.toggle('is-hidden', gameId !== 'cs16');
    this.syncWeaponButtons();

    this.renderStageHeader();
    this.renderTouchLabels();

    const rawName = (this.callbacks.getPlayerName?.() || '').trim();
    const playerName = rawName || (this.lang === 'zh' ? '飞车侠' : 'RIDER');

    const sessionCallbacks = {
      onHudUpdate: (snap: ArcadeHudSnapshot) => {
        this.applyHudSnapshot(snap);
      },
      onMatchEnd: (result: ArcadeMatchResult) => {
        this.handleMatchFinished(result);
      },
    };

    this.session =
      gameId === 'snowball'
        ? new SnowballArenaGame(this.canvas, room, playerName, sessionCallbacks)
        : new Cs16ArenaGame(this.canvas, room, playerName, sessionCallbacks);

    this.syncCanvasSize();
    this.session.start();
    this.applyHudSnapshot(this.session.getHudSnapshot());

    requestAnimationFrame(() => {
      if (!this.destroyed && this.view === 'playing') {
        this.syncCanvasSize();
      }
    });
  }

  public leaveToLobby(): void {
    if (this.destroyed) return;
    this.exitPointerLockSafe();
    this.teardownSession();

    this.view = 'lobby';
    this.activeGame = null;
    this.activeRoom = null;
    this.latestHud = null;
    this.lastMatchResult = null;
    this.rewardGrantedForSession = false;

    this.shell.classList.remove('is-playing');
    this.stageEl.classList.add('is-hidden');
    this.resultOverlayEl.classList.add('is-hidden');
    this.lobbyEl.classList.remove('is-hidden');
    this.renderRoomCards();
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.close();
    this.destroyed = true;

    window.removeEventListener('keydown', this.handleWindowKeyDown);
    window.removeEventListener('resize', this.handleWindowResize);
    this.root.removeEventListener('touchstart', this.handleTouchReveal);

    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.unsubLang?.();
    this.unsubLang = null;

    if (window.__VMOTO_ARCADE__) {
      delete window.__VMOTO_ARCADE__;
    }

    this.root.remove();
  }

  private getDebugState(): ArcadeCityDebugState {
    return {
      open: this.opened,
      view: this.view,
      activeGame: this.activeGame,
      activeRoomId: this.activeRoom?.id ?? null,
      activeRoomCode: this.activeRoom?.code ?? null,
      roomCounts: {
        snowball: SNOWBALL_ROOMS.length,
        cs16: CS16_ROOMS.length,
      },
      hud: this.latestHud ? { ...this.latestHud, killFeed: [...this.latestHud.killFeed] } : null,
    };
  }

  private createWingShell(gameId: ArcadeGameId, icon: string): {
    wingEl: HTMLElement;
    nameEl: HTMLHeadingElement;
    subEl: HTMLParagraphElement;
    countEl: HTMLSpanElement;
    listEl: HTMLDivElement;
  } {
    const wingEl = document.createElement('section');
    wingEl.className = `vm-ac-wing vm-ac-wing--${gameId}`;
    wingEl.dataset.arcadeWing = gameId;

    const headEl = document.createElement('div');
    headEl.className = 'vm-ac-wing-head';

    const titleWrapEl = document.createElement('div');
    titleWrapEl.className = 'vm-ac-wing-title-wrap';

    const iconEl = document.createElement('span');
    iconEl.className = 'vm-ac-wing-icon';
    iconEl.textContent = icon;

    const textCol = document.createElement('div');
    const nameEl = document.createElement('h3');
    nameEl.className = 'vm-ac-wing-name';
    const subEl = document.createElement('p');
    subEl.className = 'vm-ac-wing-sub';
    textCol.append(nameEl, subEl);
    titleWrapEl.append(iconEl, textCol);

    const countEl = document.createElement('span');
    countEl.className = 'vm-ac-wing-count';

    headEl.append(titleWrapEl, countEl);

    const listEl = document.createElement('div');
    listEl.className = 'vm-ac-room-list';

    wingEl.append(headEl, listEl);
    return { wingEl, nameEl, subEl, countEl, listEl };
  }

  private createResultStatBox(): {
    boxEl: HTMLDivElement;
    labelEl: HTMLSpanElement;
    valEl: HTMLSpanElement;
  } {
    const boxEl = document.createElement('div');
    boxEl.className = 'vm-ac-result-stat';
    const labelEl = document.createElement('span');
    labelEl.className = 'vm-ac-result-stat-label';
    const valEl = document.createElement('span');
    valEl.className = 'vm-ac-result-stat-val';
    boxEl.append(labelEl, valEl);
    return { boxEl, labelEl, valEl };
  }

  private renderLocalizedChrome(): void {
    const zh = this.lang === 'zh';

    this.livePillTextEl.textContent = zh ? '6大房间开放 · LIVE' : '6 ROOMS LIVE';
    this.titleEl.textContent = 'VIBE 娱乐城 // ARCADE CITY';
    this.subtitleEl.textContent = zh
      ? '雪球大作战 × CS 1.6 · 自由选房即刻开打，赢取金币奖励！'
      : 'Snowball Fight × CS 1.6 · Pick any room, play instantly & earn coins!';

    this.tabAllBtn.textContent = zh ? '全部 (6)' : 'ALL (6)';
    this.tabSnowBtn.textContent = zh ? '❄ 雪球大作战 (3)' : '❄ SNOWBALL (3)';
    this.tabCsBtn.textContent = zh ? '🎯 CS 1.6 (3)' : '🎯 CS 1.6 (3)';

    this.closeLobbyBtn.innerHTML = zh
      ? `<span>✕ 关闭</span><span class="vm-ac-kbd">ESC</span>`
      : `<span>✕ CLOSE</span><span class="vm-ac-kbd">ESC</span>`;

    this.snowWingNameEl.textContent = zh ? '雪球大作战 · SNOWBALL FIGHT' : 'SNOWBALL FIGHT · 雪球大作战';
    this.snowWingSubEl.textContent = zh
      ? '蓄力巨型雪球 · 破墙据点 · 极光滑冰乱斗'
      : 'Charged Mega-Snowballs · Destructible Forts · Ice Rink Brawl';
    this.snowWingCountEl.textContent = zh ? `${SNOWBALL_ROOMS.length} 房间` : `${SNOWBALL_ROOMS.length} ROOMS`;

    this.csWingNameEl.textContent = zh ? 'CS 1.6 · 反恐精英' : 'CS 1.6 · COUNTER-STRIKE';
    this.csWingSubEl.textContent = zh
      ? '经典第一人称射击 · AK47 / M4A1 / AWP / 沙鹰'
      : 'Classic FPS Raycaster · AK-47 / M4A1 / AWP Scope / Deagle';
    this.csWingCountEl.textContent = zh ? `${CS16_ROOMS.length} 房间` : `${CS16_ROOMS.length} ROOMS`;

    this.backLobbyBtn.textContent = zh ? '← 返回大厅' : '← LOBBY';
    this.exitArcadeBtn.textContent = zh ? '✕ 退出娱乐城' : '✕ EXIT';

    this.playAgainBtn.textContent = zh ? '再来一局' : 'PLAY AGAIN';
    this.resultLobbyBtn.textContent = zh ? '返回大厅' : 'BACK TO LOBBY';

    this.resultScoreLabelEl.textContent = zh ? '最终比分' : 'SCORE';
    this.resultKdLabelEl.textContent = 'K / D';
    this.resultModeLabelEl.textContent = zh ? '房间号' : 'ROOM';

    this.renderTouchLabels();
  }

  private renderTouchLabels(): void {
    const zh = this.lang === 'zh';
    this.touchAimPadEl.textContent = zh ? '滑动瞄准' : 'DRAG AIM';
    if (this.activeGame === 'cs16') {
      this.touchFireBtn.textContent = zh ? '开火' : 'FIRE';
      this.touchSpecialBtn.textContent = zh ? '开镜' : 'SCOPE';
    } else {
      this.touchFireBtn.textContent = zh ? '蓄力掷球' : 'THROW';
      this.touchSpecialBtn.textContent = zh ? '翻滚' : 'DASH';
    }
  }

  private renderRoomCards(): void {
    this.populateWingRooms(this.snowRoomListEl, SNOWBALL_ROOMS);
    this.populateWingRooms(this.csRoomListEl, CS16_ROOMS);
  }

  private populateWingRooms(container: HTMLElement, rooms: readonly ArcadeRoomSpec[]): void {
    const zh = this.lang === 'zh';
    container.innerHTML = '';

    for (const room of rooms) {
      const card = document.createElement('article');
      card.className = 'vm-ac-room-card';
      card.style.setProperty('--room-accent', room.accentHex);
      card.dataset.arcadeCard = room.id;

      const roomNumBadge = zh ? `${room.roomNumber}号房` : `ROOM ${room.roomNumber}`;
      const roomName = zh ? room.nameZh : room.nameEn;
      const roomMode = zh ? room.modeZh : room.modeEn;
      const roomDesc = zh ? room.descZh : room.descEn;
      const occupancyText = zh
        ? `${room.baseOccupancy}/${room.maxPlayers} 在线`
        : `${room.baseOccupancy}/${room.maxPlayers} ONLINE`;
      const joinLabel = zh ? '进入房间 ▶' : 'JOIN ▶';

      card.innerHTML = `
        <div class="vm-ac-room-top">
          <div class="vm-ac-room-badges">
            <span class="vm-ac-room-num">${escapeHtml(roomNumBadge)}</span>
            <span class="vm-ac-room-code">${escapeHtml(room.code)}</span>
            <span class="vm-ac-room-mode">${escapeHtml(roomMode)}</span>
          </div>
          <span class="vm-ac-room-occ">
            <span class="vm-ac-room-occ-dot"></span>
            <span>${escapeHtml(occupancyText)}</span>
          </span>
        </div>
        <div class="vm-ac-room-mid">
          <div class="vm-ac-room-title-row">
            <span class="vm-ac-room-name">${escapeHtml(roomName)}</span>
            <span class="vm-ac-room-map">${escapeHtml(room.mapName)}</span>
          </div>
          <p class="vm-ac-room-desc">${escapeHtml(roomDesc)}</p>
        </div>
        <div class="vm-ac-room-foot">
          <span class="vm-ac-reward-pill">+${room.rewardCoins} 🪙</span>
          <button type="button" class="vm-ac-join-btn" data-arcade-room="${escapeHtml(room.id)}">${escapeHtml(joinLabel)}</button>
        </div>
      `;

      const joinBtn = card.querySelector<HTMLButtonElement>('[data-arcade-room]');
      const triggerJoin = (ev: Event) => {
        ev.stopPropagation();
        this.joinRoom(room.gameId, room.roomNumber);
      };
      joinBtn?.addEventListener('click', triggerJoin);
      card.addEventListener('click', triggerJoin);

      container.appendChild(card);
    }
  }

  private setWingFilter(filter: WingFilter): void {
    this.wingFilter = filter;
    this.highlightedWing = filter === 'all' ? null : filter;
    this.applyWingFilter();
  }

  private applyWingFilter(): void {
    this.tabAllBtn.classList.toggle('is-active', this.wingFilter === 'all');
    this.tabSnowBtn.classList.toggle('is-active', this.wingFilter === 'snowball');
    this.tabCsBtn.classList.toggle('is-active', this.wingFilter === 'cs16');

    const showSnow = this.wingFilter === 'all' || this.wingFilter === 'snowball';
    const showCs = this.wingFilter === 'all' || this.wingFilter === 'cs16';

    this.snowWingEl.classList.toggle('is-hidden', !showSnow);
    this.csWingEl.classList.toggle('is-hidden', !showCs);
    this.wingsEl.classList.toggle('is-single', this.wingFilter !== 'all');

    this.snowWingEl.classList.toggle('is-highlighted', this.highlightedWing === 'snowball');
    this.csWingEl.classList.toggle('is-highlighted', this.highlightedWing === 'cs16');
  }

  private renderStageHeader(): void {
    if (!this.activeGame || !this.activeRoom) return;
    const zh = this.lang === 'zh';
    const icon = this.activeGame === 'snowball' ? '❄' : '🎯';
    const gameLabel =
      this.activeGame === 'snowball'
        ? zh
          ? '雪球大作战'
          : 'SNOWBALL'
        : 'CS 1.6';

    this.stageBadgeEl.dataset.game = this.activeGame;
    this.stageBadgeEl.textContent = `${icon} ${gameLabel} · ${this.activeRoom.code} ${this.activeRoom.mapName}`;

    // Quick Room Switch pills (1号房 / 2号房 / 3号房)
    const rooms = this.activeGame === 'snowball' ? SNOWBALL_ROOMS : CS16_ROOMS;
    this.roomSwitchEl.innerHTML = '';
    for (const r of rooms) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'vm-ac-switch-pill';
      if (r.id === this.activeRoom.id) {
        btn.classList.add('is-active');
      }
      btn.dataset.arcadeSwitch = r.id;
      btn.textContent = zh ? `${r.roomNumber}号房` : `RM ${r.roomNumber}`;
      btn.title = zh ? `${r.nameZh} (${r.mapName})` : `${r.nameEn} (${r.mapName})`;
      btn.addEventListener('click', () => {
        if (this.activeRoom?.id !== r.id) {
          this.joinRoom(r.gameId, r.roomNumber);
        }
      });
      this.roomSwitchEl.appendChild(btn);
    }

    // Bottom controls hint
    if (this.activeGame === 'snowball') {
      this.controlsKeysEl.textContent = zh
        ? 'WASD 移动 · 鼠标瞄准 · 按住左键蓄力发射雪球 · 右键/Space 雪地翻滚冲刺'
        : 'WASD Move · Mouse Aim · Hold LMB Charge Snowball · RMB/Space Snow Dash';
    } else {
      this.controlsKeysEl.textContent = zh
        ? 'WASD 移动 · 点击画布锁视角(ESC解锁) / Q·E转向 · 左键开火 · 右键AWP开镜 · 1-4 切枪 · R 换弹'
        : 'WASD Move · Click Lock Mouse (ESC unlock) / Q·E Turn · LMB Fire · RMB AWP Scope · 1-4 Weapons · R Reload';
    }

    this.playAgainBtn.className =
      this.activeGame === 'cs16' ? 'vm-ac-btn vm-ac-btn--amber' : 'vm-ac-btn vm-ac-btn--primary';
  }

  private applyHudSnapshot(snap: ArcadeHudSnapshot): void {
    this.latestHud = snap;
    const zh = this.lang === 'zh';

    this.scoreBlueEl.textContent = String(snap.playerScore);
    this.scoreRedEl.textContent = String(snap.enemyScore);
    this.scoreGoalEl.textContent = `/${snap.targetScore}`;

    this.timerEl.textContent = formatTimer(snap.timeRemainingSec);
    this.timerEl.classList.toggle('is-urgent', snap.timeRemainingSec <= 15 && !snap.matchOver);

    const parts: string[] = [
      `HP ${Math.max(0, Math.round(snap.hp))}`,
      `K/D ${snap.kills}/${snap.deaths}`,
    ];
    if (snap.weaponLabel) {
      parts.push(snap.ammoLabel ? `${snap.weaponLabel} ${snap.ammoLabel}` : snap.weaponLabel);
      if (this.activeGame === 'cs16') {
        const upper = snap.weaponLabel.toUpperCase();
        const inferredSlot = upper.includes('AK')
          ? 1
          : upper.includes('M4')
            ? 2
            : upper.includes('AWP')
              ? 3
              : upper.includes('DEAGLE') || upper.includes('DGL')
                ? 4
                : this.activeWeaponSlot;
        if (inferredSlot !== this.activeWeaponSlot) {
          this.activeWeaponSlot = inferredSlot;
          this.syncWeaponButtons();
        }
      }
    } else if (typeof snap.chargeRatio === 'number' && snap.chargeRatio > 0.04) {
      parts.push(`${zh ? '蓄力' : 'CHG'} ${Math.round(snap.chargeRatio * 100)}%`);
    }
    this.miniStatEl.textContent = parts.join(' · ');

    const statusHint = zh ? snap.statusHintZh : snap.statusHintEn;
    this.controlsStatusEl.textContent = statusHint || '';

    if (snap.matchOver && snap.result) {
      this.handleMatchFinished(snap.result);
    }
  }

  private handleMatchFinished(result: ArcadeMatchResult): void {
    this.lastMatchResult = result;
    this.exitPointerLockSafe();
    this.showMatchResult(result);

    if (!this.rewardGrantedForSession) {
      this.rewardGrantedForSession = true;
      this.callbacks.onMatchReward?.(result);
    }
  }

  private showMatchResult(result: ArcadeMatchResult): void {
    const zh = this.lang === 'zh';
    this.resultCardEl.classList.toggle('is-defeat', !result.won);
    this.resultBannerEl.textContent = result.won
      ? zh
        ? '🏆 胜利 // VICTORY!'
        : '🏆 VICTORY!'
      : zh
        ? '💥 惜败 // DEFEAT'
        : '💥 DEFEAT';
    this.resultSummaryEl.textContent = zh ? result.summaryZh : result.summaryEn;
    this.resultScoreValEl.textContent = `${result.playerScore} - ${result.enemyScore}`;
    this.resultKdValEl.textContent = `${result.kills} / ${result.deaths}`;
    this.resultModeValEl.textContent = this.activeRoom?.code ?? result.roomId.toUpperCase();
    this.resultCoinsEl.textContent = zh
      ? `🪙 +${result.coinsEarned} 金币奖励`
      : `🪙 +${result.coinsEarned} COINS EARNED`;

    this.resultOverlayEl.classList.remove('is-hidden');
  }

  private restartCurrentMatch(): void {
    if (!this.session) return;
    this.rewardGrantedForSession = false;
    this.lastMatchResult = null;
    this.resultOverlayEl.classList.add('is-hidden');
    this.session.restart();
    this.applyHudSnapshot(this.session.getHudSnapshot());
  }

  private syncCanvasSize(): void {
    if (!this.session) return;
    const rect = this.viewportEl.getBoundingClientRect();
    const w = Math.max(320, Math.floor(rect.width || this.viewportEl.clientWidth || 960));
    const h = Math.max(200, Math.floor(rect.height || this.viewportEl.clientHeight || 540));
    if (w === this.lastCanvasW && h === this.lastCanvasH) return;
    this.lastCanvasW = w;
    this.lastCanvasH = h;
    this.session.resize(w, h);
  }

  private syncWeaponButtons(): void {
    for (const btn of this.weaponButtons) {
      const slot = Number(btn.dataset.slot);
      btn.classList.toggle('is-active', slot === this.activeWeaponSlot);
    }
  }

  private bindTouchControls(): void {
    // Left virtual joystick -> setTouchMove
    this.touchJoyEl.addEventListener('pointerdown', (ev) => {
      if (this.joyState.pointerId !== null) return;
      ev.preventDefault();
      ev.stopPropagation();
      const rect = this.touchJoyEl.getBoundingClientRect();
      this.joyState.pointerId = ev.pointerId;
      this.joyState.centerX = rect.left + rect.width * 0.5;
      this.joyState.centerY = rect.top + rect.height * 0.5;
      this.joyState.radius = Math.max(24, rect.width * 0.38);
      try {
        this.touchJoyEl.setPointerCapture(ev.pointerId);
      } catch {
        // Ignore capture failures on synthetic events
      }
      this.updateTouchJoystick(ev.clientX, ev.clientY);
    });

    this.touchJoyEl.addEventListener('pointermove', (ev) => {
      if (ev.pointerId !== this.joyState.pointerId) return;
      ev.preventDefault();
      this.updateTouchJoystick(ev.clientX, ev.clientY);
    });

    const releaseJoy = (ev: PointerEvent) => {
      if (ev.pointerId !== this.joyState.pointerId) return;
      this.joyState.pointerId = null;
      this.touchKnobEl.style.transform = 'translate3d(0, 0, 0)';
      this.session?.setTouchMove?.(0, 0);
    };
    this.touchJoyEl.addEventListener('pointerup', releaseJoy);
    this.touchJoyEl.addEventListener('pointercancel', releaseJoy);

    // Right aim drag pad -> setTouchAim (normalized [-1, 1] vector from touch anchor)
    this.touchAimPadEl.addEventListener('pointerdown', (ev) => {
      if (this.aimState.pointerId !== null) return;
      ev.preventDefault();
      ev.stopPropagation();
      this.aimState.pointerId = ev.pointerId;
      this.aimState.lastX = ev.clientX;
      this.aimState.lastY = ev.clientY;
      try {
        this.touchAimPadEl.setPointerCapture(ev.pointerId);
      } catch {
        // Ignore capture failures
      }
    });

    this.touchAimPadEl.addEventListener('pointermove', (ev) => {
      if (ev.pointerId !== this.aimState.pointerId) return;
      ev.preventDefault();
      const normX = Math.max(-1, Math.min(1, (ev.clientX - this.aimState.lastX) / 36));
      const normY = Math.max(-1, Math.min(1, (ev.clientY - this.aimState.lastY) / 36));
      this.session?.setTouchAim?.(normX, normY);
    });

    const releaseAim = (ev: PointerEvent) => {
      if (ev.pointerId !== this.aimState.pointerId) return;
      this.aimState.pointerId = null;
      this.session?.setTouchAim?.(0, 0);
    };
    this.touchAimPadEl.addEventListener('pointerup', releaseAim);
    this.touchAimPadEl.addEventListener('pointercancel', releaseAim);

    // Primary Fire / Charge Throw button
    this.touchFireBtn.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.firePointerId = ev.pointerId;
      this.touchFireBtn.classList.add('is-pressed');
      try {
        this.touchFireBtn.setPointerCapture(ev.pointerId);
      } catch {
        // Ignore capture failures
      }
      this.session?.triggerPrimaryAction?.(true);
    });

    const releaseFire = (ev: PointerEvent) => {
      if (this.firePointerId !== null && ev.pointerId !== this.firePointerId) return;
      this.firePointerId = null;
      this.touchFireBtn.classList.remove('is-pressed');
      this.session?.triggerPrimaryAction?.(false);
    };
    this.touchFireBtn.addEventListener('pointerup', releaseFire);
    this.touchFireBtn.addEventListener('pointercancel', releaseFire);

    // Secondary Dash / Scope button
    this.touchSpecialBtn.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.touchSpecialBtn.classList.add('is-pressed');
      this.session?.triggerSecondaryAction?.();
    });
    const releaseSpecial = () => {
      this.touchSpecialBtn.classList.remove('is-pressed');
    };
    this.touchSpecialBtn.addEventListener('pointerup', releaseSpecial);
    this.touchSpecialBtn.addEventListener('pointercancel', releaseSpecial);
  }

  private updateTouchJoystick(clientX: number, clientY: number): void {
    const rawDx = clientX - this.joyState.centerX;
    const rawDy = clientY - this.joyState.centerY;
    const dist = Math.hypot(rawDx, rawDy);
    const maxR = this.joyState.radius;
    const scale = dist > maxR && dist > 0 ? maxR / dist : 1;
    const clampedX = rawDx * scale;
    const clampedY = rawDy * scale;

    this.touchKnobEl.style.transform = `translate3d(${clampedX.toFixed(1)}px, ${clampedY.toFixed(1)}px, 0)`;
    this.session?.setTouchMove?.(clampedX / maxR, clampedY / maxR);
  }

  private teardownSession(): void {
    this.joyState.pointerId = null;
    this.aimState.pointerId = null;
    this.firePointerId = null;
    this.touchKnobEl.style.transform = 'translate3d(0, 0, 0)';
    this.touchFireBtn.classList.remove('is-pressed');
    this.touchSpecialBtn.classList.remove('is-pressed');

    if (this.session) {
      try {
        this.session.destroy();
      } finally {
        this.session = null;
      }
    }
  }

  private exitPointerLockSafe(): void {
    try {
      if (typeof document !== 'undefined' && document.pointerLockElement && document.exitPointerLock) {
        document.exitPointerLock();
      }
    } catch {
      // Ignore exitPointerLock restrictions
    }
  }
}
