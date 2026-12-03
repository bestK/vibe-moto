import { t } from '../../i18n';
import type { LobbyRoomSummary } from '../../net/MqttSync';
import { getPixelIconSvg } from '../PixelIcons';
import type { HudCallbacks } from './types';

const RECENT_ROOMS_KEY = 'vibemoto_recent_rooms';
const MAX_RECENT_ROOMS = 4;

export interface RoomLobbyModalHost {
  onBeforeOpen(): void;
  onOpenChanged(open: boolean): void;
}

export class RoomLobbyModal {
  readonly overlayEl: HTMLDivElement;

  private readonly callbacks: HudCallbacks;
  private readonly host: RoomLobbyModalHost;

  private readonly homeTitleTextEl: HTMLSpanElement;
  private readonly homeRoomIconEl: HTMLSpanElement;
  private readonly homeRoomTextEl: HTMLSpanElement;
  private readonly homeHostBadgeEl: HTMLSpanElement;
  private readonly homeRoomPillEl: HTMLDivElement;
  private readonly homeRenameBtnEl: HTMLButtonElement;
  private readonly homeCopyBtnEl: HTMLButtonElement;
  private readonly homeRenameRowEl: HTMLDivElement;
  private readonly homeRenameInputEl: HTMLInputElement;
  private readonly homeRenameSaveBtnEl: HTMLButtonElement;
  private readonly homeRenameCancelBtnEl: HTMLButtonElement;
  private readonly homeLobbyWrapEl: HTMLDivElement;
  private readonly homeLobbyLabelEl: HTMLSpanElement;
  private readonly homeLobbyCountEl: HTMLSpanElement;
  private readonly homeLobbyRefreshBtnEl: HTMLButtonElement;
  private readonly homeLobbyListEl: HTMLDivElement;
  private readonly homeRoomInputEl: HTMLInputElement;
  private readonly homeTitleInputEl: HTMLInputElement;
  private readonly homePassInputEl: HTMLInputElement;
  private readonly homeDiceBtnEl: HTMLButtonElement;
  private readonly homeErrorEl: HTMLDivElement;
  private readonly homeErrorTextEl: HTMLSpanElement;
  private readonly homeJoinBtnEl: HTMLButtonElement;
  private readonly homeJoinTextEl: HTMLSpanElement;
  private readonly homePublicBtnEl: HTMLButtonElement;
  private readonly homePublicTextEl: HTMLSpanElement;
  private readonly homeResumeBtnEl: HTMLButtonElement;
  private readonly homeCloseBtnEl: HTMLButtonElement;
  private readonly homeRecentWrapEl: HTMLDivElement;
  private readonly homeRecentLabelEl: HTMLSpanElement;
  private readonly homeRecentChipsEl: HTMLDivElement;

  private modalOpen = false;
  private busy = false;
  private authLocked = false;
  private renameOpen = false;
  private currentRoom = 'global';
  private currentRoomTitle = 'global';
  private currentRoomLocked = false;
  private currentRoomIsHost = false;
  private lobbyRooms: LobbyRoomSummary[] = [];
  private recentRooms: string[] = [];

  constructor(callbacks: HudCallbacks, host: RoomLobbyModalHost) {
    this.callbacks = callbacks;
    this.host = host;
    this.recentRooms = this.loadRecentRooms();

    this.overlayEl = document.createElement('div');
    this.overlayEl.className = 'vm-home-overlay';
    this.overlayEl.setAttribute('role', 'dialog');
    this.overlayEl.setAttribute('aria-modal', 'true');
    this.overlayEl.setAttribute('aria-label', 'Room Lobby');
    this.overlayEl.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.target === this.overlayEl && !this.busy) {
        this.close();
      }
    });

    const homeCard = document.createElement('div');
    homeCard.className = 'vm-slab vm-home-card vm-modal-card--sm';
    homeCard.addEventListener('pointerdown', (e: PointerEvent) => e.stopPropagation());

    const homeHead = document.createElement('div');
    homeHead.className = 'vm-home-head';

    const homeTitleWrap = document.createElement('div');
    homeTitleWrap.className = 'vm-home-title';
    const homeTitleIcon = document.createElement('span');
    homeTitleIcon.className = 'vm-btn-icon';
    homeTitleIcon.innerHTML = getPixelIconSvg('home');
    this.homeTitleTextEl = document.createElement('span');
    this.homeTitleTextEl.textContent = t('homeTitle');
    homeTitleWrap.append(homeTitleIcon, this.homeTitleTextEl);

    const homeStatusWrap = document.createElement('div');
    homeStatusWrap.className = 'vm-home-status';

    this.homeRoomPillEl = document.createElement('div');
    this.homeRoomPillEl.className = 'vm-home-room-pill';
    this.homeRoomIconEl = document.createElement('span');
    this.homeRoomIconEl.className = 'vm-btn-icon';
    this.homeRoomIconEl.innerHTML = getPixelIconSvg('unlock', 'vm-icon-sm');
    this.homeRoomTextEl = document.createElement('span');
    this.homeRoomTextEl.className = 'vm-home-room-name';
    this.homeRoomTextEl.textContent = t('publicHall');
    this.homeHostBadgeEl = document.createElement('span');
    this.homeHostBadgeEl.className = 'vm-home-host-badge is-hidden';
    this.homeHostBadgeEl.textContent = t('hostBadge');
    this.homeRoomPillEl.append(this.homeRoomIconEl, this.homeRoomTextEl, this.homeHostBadgeEl);

    this.homeRenameBtnEl = document.createElement('button');
    this.homeRenameBtnEl.type = 'button';
    this.homeRenameBtnEl.className = 'vm-home-icon-btn is-hidden';
    this.homeRenameBtnEl.title = t('renameRoom');
    this.homeRenameBtnEl.setAttribute('aria-label', 'Rename room');
    this.homeRenameBtnEl.innerHTML = getPixelIconSvg('edit', 'vm-icon-sm');
    this.homeRenameBtnEl.addEventListener('click', () => {
      if (this.busy || !this.currentRoomIsHost) return;
      this.toggleRenameRow(!this.renameOpen);
      this.homeRenameBtnEl.blur();
    });

    this.homeCopyBtnEl = document.createElement('button');
    this.homeCopyBtnEl.type = 'button';
    this.homeCopyBtnEl.className = 'vm-home-icon-btn';
    this.homeCopyBtnEl.title = t('copyLink');
    this.homeCopyBtnEl.setAttribute('aria-label', 'Copy room invite link');
    this.homeCopyBtnEl.innerHTML = getPixelIconSvg('copy', 'vm-icon-sm');
    this.homeCopyBtnEl.addEventListener('click', () => {
      this.callbacks.onCopyRoomLink?.();
      this.homeCopyBtnEl.blur();
    });

    this.homeCloseBtnEl = document.createElement('button');
    this.homeCloseBtnEl.type = 'button';
    this.homeCloseBtnEl.className = 'vm-home-btn vm-home-btn-resume vm-modal-close-btn';
    this.homeCloseBtnEl.dataset.hudAction = 'close-modal';
    this.homeCloseBtnEl.setAttribute('aria-label', 'Close');
    this.homeCloseBtnEl.textContent = '✕';
    this.homeCloseBtnEl.addEventListener('click', () => {
      if (!this.authLocked) this.close();
    });

    homeStatusWrap.append(
      this.homeRoomPillEl,
      this.homeRenameBtnEl,
      this.homeCopyBtnEl,
      this.homeCloseBtnEl
    );
    homeHead.append(homeTitleWrap, homeStatusWrap);

    this.homeRenameRowEl = document.createElement('div');
    this.homeRenameRowEl.className = 'vm-home-rename-row is-hidden';
    this.homeRenameInputEl = document.createElement('input');
    this.homeRenameInputEl.type = 'text';
    this.homeRenameInputEl.maxLength = 20;
    this.homeRenameInputEl.spellcheck = false;
    this.homeRenameInputEl.autocomplete = 'off';
    this.homeRenameInputEl.className = 'vm-home-input vm-home-rename-input';
    this.homeRenameInputEl.placeholder = t('roomTitlePlaceholder');
    this.homeRenameInputEl.setAttribute('aria-label', 'Room title');
    this.homeRenameInputEl.addEventListener('keydown', (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        this.submitRenameRoom();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.toggleRenameRow(false);
      }
    });
    this.homeRenameInputEl.addEventListener('keyup', (e: KeyboardEvent) => e.stopPropagation());

    this.homeRenameSaveBtnEl = document.createElement('button');
    this.homeRenameSaveBtnEl.type = 'button';
    this.homeRenameSaveBtnEl.className = 'vm-home-btn vm-home-btn-primary vm-home-rename-btn';
    this.homeRenameSaveBtnEl.textContent = t('save');
    this.homeRenameSaveBtnEl.addEventListener('click', () => this.submitRenameRoom());

    this.homeRenameCancelBtnEl = document.createElement('button');
    this.homeRenameCancelBtnEl.type = 'button';
    this.homeRenameCancelBtnEl.className = 'vm-home-btn vm-home-btn-resume vm-home-rename-btn';
    this.homeRenameCancelBtnEl.textContent = t('cancel');
    this.homeRenameCancelBtnEl.addEventListener('click', () => this.toggleRenameRow(false));

    this.homeRenameRowEl.append(
      this.homeRenameInputEl,
      this.homeRenameSaveBtnEl,
      this.homeRenameCancelBtnEl
    );

    this.homeLobbyWrapEl = document.createElement('div');
    this.homeLobbyWrapEl.className = 'vm-home-lobby';
    const lobbyHead = document.createElement('div');
    lobbyHead.className = 'vm-home-lobby-head';
    const lobbyTitleGroup = document.createElement('div');
    lobbyTitleGroup.className = 'vm-home-lobby-title';
    this.homeLobbyLabelEl = document.createElement('span');
    this.homeLobbyLabelEl.textContent = t('onlineRooms');
    this.homeLobbyCountEl = document.createElement('span');
    this.homeLobbyCountEl.className = 'vm-home-lobby-count';
    this.homeLobbyCountEl.textContent = '0';
    lobbyTitleGroup.append(this.homeLobbyLabelEl, this.homeLobbyCountEl);

    this.homeLobbyRefreshBtnEl = document.createElement('button');
    this.homeLobbyRefreshBtnEl.type = 'button';
    this.homeLobbyRefreshBtnEl.className = 'vm-home-icon-btn vm-home-refresh-btn';
    this.homeLobbyRefreshBtnEl.title = t('refreshRooms');
    this.homeLobbyRefreshBtnEl.setAttribute('aria-label', 'Refresh room list');
    this.homeLobbyRefreshBtnEl.innerHTML = getPixelIconSvg('reset', 'vm-icon-sm');
    this.homeLobbyRefreshBtnEl.addEventListener('click', () => {
      if (this.busy) return;
      this.callbacks.onRefreshLobbyRooms?.();
      this.homeLobbyRefreshBtnEl.blur();
    });
    lobbyHead.append(lobbyTitleGroup, this.homeLobbyRefreshBtnEl);

    this.homeLobbyListEl = document.createElement('div');
    this.homeLobbyListEl.className = 'vm-home-lobby-list';
    this.homeLobbyWrapEl.append(lobbyHead, this.homeLobbyListEl);

    const homeForm = document.createElement('form');
    homeForm.className = 'vm-home-form';
    homeForm.addEventListener('submit', (e: SubmitEvent) => {
      e.preventDefault();
      this.submitHomeForm();
    });

    const homeInputs = document.createElement('div');
    homeInputs.className = 'vm-home-inputs';

    const roomFieldWrap = document.createElement('div');
    roomFieldWrap.className = 'vm-home-room-row';

    this.homeRoomInputEl = document.createElement('input');
    this.homeRoomInputEl.type = 'text';
    this.homeRoomInputEl.maxLength = 20;
    this.homeRoomInputEl.spellcheck = false;
    this.homeRoomInputEl.autocomplete = 'off';
    this.homeRoomInputEl.className = 'vm-home-input';
    this.homeRoomInputEl.placeholder = t('roomCodePlaceholder');
    this.homeRoomInputEl.setAttribute('aria-label', 'Room code');

    this.homeDiceBtnEl = document.createElement('button');
    this.homeDiceBtnEl.type = 'button';
    this.homeDiceBtnEl.className = 'vm-home-icon-btn vm-home-dice-btn';
    this.homeDiceBtnEl.title = 'Random';
    this.homeDiceBtnEl.setAttribute('aria-label', 'Generate random room code');
    this.homeDiceBtnEl.innerHTML = getPixelIconSvg('dice');
    this.homeDiceBtnEl.addEventListener('click', () => {
      const code = `moto-${Math.floor(100 + Math.random() * 900)}`;
      this.homeRoomInputEl.value = code;
      this.setError(null);
      this.homeRoomInputEl.focus();
      this.homeRoomInputEl.select();
    });

    roomFieldWrap.append(this.homeRoomInputEl, this.homeDiceBtnEl);

    this.homeTitleInputEl = document.createElement('input');
    this.homeTitleInputEl.type = 'text';
    this.homeTitleInputEl.maxLength = 20;
    this.homeTitleInputEl.spellcheck = false;
    this.homeTitleInputEl.autocomplete = 'off';
    this.homeTitleInputEl.className = 'vm-home-input';
    this.homeTitleInputEl.placeholder = t('roomNameOptionalPlaceholder');
    this.homeTitleInputEl.setAttribute('aria-label', 'Room title');

    this.homePassInputEl = document.createElement('input');
    this.homePassInputEl.type = 'password';
    this.homePassInputEl.maxLength = 24;
    this.homePassInputEl.autocomplete = 'off';
    this.homePassInputEl.className = 'vm-home-input';
    this.homePassInputEl.placeholder = t('roomPassPlaceholder');
    this.homePassInputEl.setAttribute('aria-label', 'Room password');

    const stopInputKeys = (e: KeyboardEvent): void => {
      e.stopPropagation();
      if (e.key === 'Escape' && !this.busy) {
        e.preventDefault();
        this.close();
      }
    };
    this.homeRoomInputEl.addEventListener('keydown', stopInputKeys);
    this.homeRoomInputEl.addEventListener('keyup', (e: KeyboardEvent) => e.stopPropagation());
    this.homeTitleInputEl.addEventListener('keydown', stopInputKeys);
    this.homeTitleInputEl.addEventListener('keyup', (e: KeyboardEvent) => e.stopPropagation());
    this.homePassInputEl.addEventListener('keydown', stopInputKeys);
    this.homePassInputEl.addEventListener('keyup', (e: KeyboardEvent) => e.stopPropagation());

    homeInputs.append(roomFieldWrap, this.homeTitleInputEl, this.homePassInputEl);

    this.homeErrorEl = document.createElement('div');
    this.homeErrorEl.className = 'vm-home-error is-hidden';
    const errIcon = document.createElement('span');
    errIcon.className = 'vm-btn-icon';
    errIcon.innerHTML = getPixelIconSvg('warning', 'vm-icon-sm');
    this.homeErrorTextEl = document.createElement('span');
    this.homeErrorEl.append(errIcon, this.homeErrorTextEl);

    const homeActions = document.createElement('div');
    homeActions.className = 'vm-home-actions';

    this.homeJoinBtnEl = document.createElement('button');
    this.homeJoinBtnEl.type = 'submit';
    this.homeJoinBtnEl.className = 'vm-home-btn vm-home-btn-primary';
    const joinIcon = document.createElement('span');
    joinIcon.className = 'vm-btn-icon';
    joinIcon.innerHTML = getPixelIconSvg('door', 'vm-icon-sm');
    this.homeJoinTextEl = document.createElement('span');
    this.homeJoinTextEl.textContent = t('createOrJoin');
    this.homeJoinBtnEl.append(joinIcon, this.homeJoinTextEl);

    this.homePublicBtnEl = document.createElement('button');
    this.homePublicBtnEl.type = 'button';
    this.homePublicBtnEl.className = 'vm-home-btn vm-home-btn-public is-hidden';
    const pubIcon = document.createElement('span');
    pubIcon.className = 'vm-btn-icon';
    pubIcon.innerHTML = getPixelIconSvg('globe', 'vm-icon-sm');
    this.homePublicTextEl = document.createElement('span');
    this.homePublicTextEl.textContent = t('enterPublic');
    this.homePublicBtnEl.append(pubIcon, this.homePublicTextEl);
    this.homePublicBtnEl.addEventListener('click', () => {
      if (this.busy) return;
      void this.callbacks.onJoinRoom?.('global', '');
    });

    this.homeResumeBtnEl = document.createElement('button');
    this.homeResumeBtnEl.type = 'button';
    this.homeResumeBtnEl.className = 'vm-home-btn vm-home-btn-resume';
    this.homeResumeBtnEl.dataset.hudAction = 'close-modal';
    this.homeResumeBtnEl.innerHTML = `<span class="vm-btn-icon">${getPixelIconSvg('bike', 'vm-icon-sm')}</span><span>${t('resumeRide')}</span>`;
    this.homeResumeBtnEl.addEventListener('click', () => {
      if (!this.busy) this.close();
    });

    homeActions.append(this.homeJoinBtnEl, this.homePublicBtnEl, this.homeResumeBtnEl);

    this.homeRecentWrapEl = document.createElement('div');
    this.homeRecentWrapEl.className = 'vm-home-recent is-hidden';
    this.homeRecentLabelEl = document.createElement('span');
    this.homeRecentLabelEl.className = 'vm-home-recent-label';
    this.homeRecentLabelEl.textContent = t('recentRooms');
    this.homeRecentChipsEl = document.createElement('div');
    this.homeRecentChipsEl.className = 'vm-home-recent-chips';
    this.homeRecentWrapEl.append(this.homeRecentLabelEl, this.homeRecentChipsEl);
    this.renderRecentRooms();

    homeForm.append(homeInputs, this.homeErrorEl, homeActions, this.homeRecentWrapEl);
    homeCard.append(homeHead, this.homeRenameRowEl, this.homeLobbyWrapEl, homeForm);
    this.overlayEl.appendChild(homeCard);
  }

  isOpen(): boolean {
    return this.modalOpen;
  }

  isAuthLocked(): boolean {
    return this.authLocked;
  }

  open(prefillRoom?: string, errorMsg?: string, requireAuth = false): void {
    this.host.onBeforeOpen();

    this.authLocked = requireAuth;
    this.homeResumeBtnEl.classList.toggle('is-hidden', requireAuth);
    this.homeCloseBtnEl.classList.toggle('is-hidden', requireAuth);

    if (typeof prefillRoom === 'string') {
      this.homeRoomInputEl.value = prefillRoom;
      this.homeTitleInputEl.value = '';
      this.homePassInputEl.value = '';
    } else if (!this.homeRoomInputEl.value && this.currentRoom !== 'global') {
      this.homeRoomInputEl.value = this.currentRoom;
    }

    if (typeof errorMsg === 'string') {
      this.setError(errorMsg);
    } else {
      this.setError(null);
    }

    this.renderRecentRooms();
    this.syncRoomPill();

    if (!this.modalOpen) {
      this.modalOpen = true;
      this.overlayEl.classList.add('is-open');
      this.host.onOpenChanged(true);
      this.callbacks.onRoomModalToggle?.(true);
    }

    window.requestAnimationFrame(() => {
      if (prefillRoom && errorMsg) {
        this.homePassInputEl.focus();
      } else {
        this.homeRoomInputEl.focus();
      }
    });
  }

  close(force = false): void {
    if (!this.modalOpen) return;
    if (!force && this.authLocked) return;
    this.authLocked = false;
    this.toggleRenameRow(false);
    this.homeResumeBtnEl.classList.remove('is-hidden');
    this.homeCloseBtnEl.classList.remove('is-hidden');
    this.modalOpen = false;
    this.overlayEl.classList.remove('is-open');
    this.setError(null);
    this.homeRoomInputEl.blur();
    this.homeTitleInputEl.blur();
    this.homePassInputEl.blur();
    if (
      document.activeElement instanceof HTMLElement &&
      this.overlayEl.contains(document.activeElement)
    ) {
      document.activeElement.blur();
    }
    if (force) {
      this.homeTitleInputEl.value = '';
      this.homePassInputEl.value = '';
    }
    this.host.onOpenChanged(false);
    this.callbacks.onRoomModalToggle?.(false);
  }

  setRoomInfo(room: string, locked: boolean, title?: string, isHost?: boolean): void {
    const slug = (room || 'global').trim() || 'global';
    const nextTitle =
      slug === 'global'
        ? 'global'
        : typeof title === 'string' && title.trim()
          ? title.trim().slice(0, 20)
          : slug;
    this.currentRoom = slug;
    this.currentRoomTitle = nextTitle;
    this.currentRoomLocked = Boolean(locked) && slug !== 'global';
    this.currentRoomIsHost = Boolean(isHost) && slug !== 'global';
    if (!this.currentRoomIsHost && this.renameOpen) {
      this.toggleRenameRow(false);
    }
    if (slug !== 'global') {
      this.rememberRecentRoom(slug);
    }
    this.syncRoomPill();
  }

  setLobbyRooms(rooms: LobbyRoomSummary[]): void {
    this.lobbyRooms = rooms;
    this.renderLobbyRooms();
  }

  setError(msg: string | null): void {
    if (!msg) {
      this.homeErrorEl.classList.add('is-hidden');
      this.homeErrorTextEl.textContent = '';
      return;
    }
    this.homeErrorTextEl.textContent = msg;
    this.homeErrorEl.classList.remove('is-hidden');
  }

  setBusy(busy: boolean): void {
    this.busy = busy;
    this.homeRoomInputEl.disabled = busy;
    this.homeTitleInputEl.disabled = busy;
    this.homePassInputEl.disabled = busy;
    this.homeDiceBtnEl.disabled = busy;
    this.homeJoinBtnEl.disabled = busy;
    this.homePublicBtnEl.disabled = busy;
    this.homeResumeBtnEl.disabled = busy;
    this.homeCloseBtnEl.disabled = busy;
    this.homeRenameBtnEl.disabled = busy;
    this.homeRenameInputEl.disabled = busy;
    this.homeRenameSaveBtnEl.disabled = busy;
    this.homeRenameCancelBtnEl.disabled = busy;
    this.homeLobbyRefreshBtnEl.disabled = busy;
    this.homeJoinTextEl.textContent = busy ? t('checkingRoom') : t('createOrJoin');
  }

  applyLocale(): void {
    this.homeTitleTextEl.textContent = t('homeTitle');
    this.homeHostBadgeEl.textContent = t('hostBadge');
    this.homeRenameBtnEl.title = t('renameRoom');
    this.homeRenameInputEl.placeholder = t('roomTitlePlaceholder');
    this.homeRenameSaveBtnEl.textContent = t('save');
    this.homeRenameCancelBtnEl.textContent = t('cancel');
    this.homeLobbyLabelEl.textContent = t('onlineRooms');
    this.homeLobbyRefreshBtnEl.title = t('refreshRooms');
    this.homeCopyBtnEl.title = t('copyLink');
    this.homeRoomInputEl.placeholder = t('roomCodePlaceholder');
    this.homeTitleInputEl.placeholder = t('roomNameOptionalPlaceholder');
    this.homePassInputEl.placeholder = t('roomPassPlaceholder');
    this.homeJoinTextEl.textContent = this.busy ? t('checkingRoom') : t('createOrJoin');
    this.homePublicTextEl.textContent = t('enterPublic');
    this.homeResumeBtnEl.innerHTML = `<span class="vm-btn-icon">${getPixelIconSvg('bike', 'vm-icon-sm')}</span><span>${t('resumeRide')}</span>`;
    this.homeRecentLabelEl.textContent = t('recentRooms');
    this.syncRoomPill();
    this.renderLobbyRooms();
  }

  private submitHomeForm(): void {
    if (this.busy) return;
    let room = this.homeRoomInputEl.value.trim();
    const title = this.homeTitleInputEl.value.trim();
    const password = this.homePassInputEl.value;
    if (!room && title) {
      room = `moto-${Math.floor(100 + Math.random() * 900)}`;
      this.homeRoomInputEl.value = room;
    }
    if (!room) {
      this.setError(t('invalidRoom'));
      this.homeRoomInputEl.focus();
      return;
    }
    this.setError(null);
    void this.callbacks.onJoinRoom?.(room, password, title);
  }

  private syncRoomPill(): void {
    const isGlobal = this.currentRoom === 'global';
    const label = isGlobal ? t('publicHall') : this.currentRoomTitle || this.currentRoom;
    this.homeRoomTextEl.textContent = label;
    this.homeRoomPillEl.title = isGlobal ? t('publicHall') : `${label} (#${this.currentRoom})`;
    this.homeRoomIconEl.innerHTML = getPixelIconSvg(
      this.currentRoomLocked ? 'lock' : isGlobal ? 'globe' : 'unlock',
      'vm-icon-sm'
    );
    this.homeRoomPillEl.classList.toggle('is-locked', this.currentRoomLocked);
    this.homeHostBadgeEl.classList.toggle('is-hidden', !this.currentRoomIsHost);
    this.homeRenameBtnEl.classList.toggle('is-hidden', !this.currentRoomIsHost);
    this.homePublicBtnEl.classList.toggle('is-hidden', isGlobal);
  }

  private toggleRenameRow(open: boolean): void {
    const next = open && this.currentRoomIsHost && this.currentRoom !== 'global';
    this.renameOpen = next;
    this.homeRenameRowEl.classList.toggle('is-hidden', !next);
    if (next) {
      this.homeRenameInputEl.value = this.currentRoomTitle || this.currentRoom;
      window.requestAnimationFrame(() => {
        this.homeRenameInputEl.focus();
        this.homeRenameInputEl.select();
      });
    } else {
      this.homeRenameInputEl.blur();
    }
  }

  private submitRenameRoom(): void {
    if (this.busy || !this.currentRoomIsHost) return;
    const nextTitle = this.homeRenameInputEl.value.trim();
    this.callbacks.onRenameRoom?.(nextTitle);
    this.toggleRenameRow(false);
  }

  private renderLobbyRooms(): void {
    this.homeLobbyCountEl.textContent = String(this.lobbyRooms.length);
    this.homeLobbyListEl.textContent = '';

    if (this.lobbyRooms.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'vm-home-lobby-empty';
      empty.textContent = t('noOtherRooms');
      this.homeLobbyListEl.appendChild(empty);
      return;
    }

    for (let i = 0; i < this.lobbyRooms.length; i++) {
      const room = this.lobbyRooms[i];
      const isGlobal = room.slug === 'global';
      const displayTitle = isGlobal ? t('publicHall') : room.title || room.slug;
      const showCodeSub = !isGlobal && displayTitle !== room.slug;

      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'vm-home-lobby-item';
      if (room.isCurrent) row.classList.add('is-current');
      if (room.locked) row.classList.add('is-locked');

      const left = document.createElement('div');
      left.className = 'vm-home-lobby-left';

      const icon = document.createElement('span');
      icon.className = 'vm-btn-icon vm-home-lobby-icon';
      icon.innerHTML = getPixelIconSvg(
        room.locked ? 'lock' : isGlobal ? 'globe' : 'unlock',
        'vm-icon-sm'
      );

      const names = document.createElement('div');
      names.className = 'vm-home-lobby-names';

      const titleEl = document.createElement('span');
      titleEl.className = 'vm-home-lobby-name';
      titleEl.textContent = displayTitle;
      names.appendChild(titleEl);

      if (showCodeSub) {
        const codeEl = document.createElement('span');
        codeEl.className = 'vm-home-lobby-code';
        codeEl.textContent = `#${room.slug}`;
        names.appendChild(codeEl);
      }

      left.append(icon, names);

      const right = document.createElement('div');
      right.className = 'vm-home-lobby-right';

      if (room.isCurrent) {
        const curBadge = document.createElement('span');
        curBadge.className = 'vm-home-lobby-tag is-current';
        curBadge.textContent = t('currentBadge');
        right.appendChild(curBadge);
      }

      const lockTag = document.createElement('span');
      lockTag.className = `vm-home-lobby-tag ${room.locked ? 'is-locked' : 'is-open'}`;
      lockTag.textContent = room.locked ? t('lockedRoom') : t('openRoom');

      const countTag = document.createElement('span');
      countTag.className = 'vm-home-lobby-players';
      const dot = document.createElement('span');
      dot.className = 'vm-home-lobby-dot';
      const num = document.createElement('span');
      num.textContent = t('playersCount', { count: room.count });
      countTag.append(dot, num);

      right.append(lockTag, countTag);
      row.append(left, right);

      row.addEventListener('click', () => {
        if (this.busy || room.isCurrent) return;
        if (room.locked) {
          this.homeRoomInputEl.value = room.slug;
          this.homeTitleInputEl.value = '';
          this.homePassInputEl.value = '';
          this.setError(t('enterPassForRoom', { room: displayTitle }));
          this.homePassInputEl.focus();
          return;
        }
        this.setError(null);
        void this.callbacks.onJoinRoom?.(room.slug, '');
      });

      this.homeLobbyListEl.appendChild(row);
    }
  }

  private loadRecentRooms(): string[] {
    try {
      const raw = localStorage.getItem(RECENT_ROOMS_KEY);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return [];
      const out: string[] = [];
      for (let i = 0; i < arr.length && out.length < MAX_RECENT_ROOMS; i++) {
        const v = typeof arr[i] === 'string' ? arr[i].trim().slice(0, 20) : '';
        if (v && v !== 'global' && !out.includes(v)) out.push(v);
      }
      return out;
    } catch {
      return [];
    }
  }

  private rememberRecentRoom(slug: string): void {
    const clean = slug.trim().slice(0, 20);
    if (!clean || clean === 'global') return;
    this.recentRooms = [clean, ...this.recentRooms.filter((r) => r !== clean)].slice(
      0,
      MAX_RECENT_ROOMS
    );
    try {
      localStorage.setItem(RECENT_ROOMS_KEY, JSON.stringify(this.recentRooms));
    } catch {
      // Ignore storage quota errors
    }
    this.renderRecentRooms();
  }

  private renderRecentRooms(): void {
    if (this.recentRooms.length === 0) {
      this.homeRecentWrapEl.classList.add('is-hidden');
      this.homeRecentChipsEl.textContent = '';
      return;
    }
    this.homeRecentWrapEl.classList.remove('is-hidden');
    this.homeRecentChipsEl.textContent = '';
    for (let i = 0; i < this.recentRooms.length; i++) {
      const slug = this.recentRooms[i];
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'vm-home-recent-chip';
      chip.textContent = slug;
      chip.addEventListener('click', () => {
        if (this.busy) return;
        this.homeRoomInputEl.value = slug;
        this.homeTitleInputEl.value = '';
        this.setError(null);
        this.homePassInputEl.focus();
      });
      this.homeRecentChipsEl.appendChild(chip);
    }
  }
}
