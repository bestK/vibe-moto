import { getLang, t } from '../../i18n';
import { formatFingerprintShort } from '../../net/BrowserFingerprint';
import type {
  GameAccount,
  GuestMigrationPreview,
  ServerConnStatus,
  ServerHealthInfo,
} from '../../net/ServerClient';
import { getPixelIconSvg } from '../PixelIcons';
import type { HudCallbacks } from './types';

export interface ServerAccountModalHost {
  onBeforeOpen(): void;
  onOpenChanged(open: boolean): void;
  onServerStatusChanged(status: ServerConnStatus): void;
  onAccountLabelChanged(label: string): void;
}

export class ServerAccountModal {
  readonly overlayEl: HTMLDivElement;

  private readonly callbacks: HudCallbacks;
  private readonly host: ServerAccountModalHost;

  private readonly serverModalTitleEl: HTMLSpanElement;
  private readonly serverUrlLabelEl: HTMLDivElement;
  private readonly serverUrlInputEl: HTMLInputElement;
  private readonly serverSaveBtnEl: HTMLButtonElement;
  private readonly serverResetBtnEl: HTMLButtonElement;
  private readonly serverStatusEl: HTMLDivElement;
  private readonly accountTitleEl: HTMLDivElement;
  private readonly accountTabsEl: HTMLDivElement;
  private readonly accountLoginTabEl: HTMLButtonElement;
  private readonly accountRegTabEl: HTMLButtonElement;
  private readonly accountFormEl: HTMLFormElement;
  private readonly accountUserInputEl: HTMLInputElement;
  private readonly accountPassInputEl: HTMLInputElement;
  private readonly accountNickInputEl: HTMLInputElement;
  private readonly accountSubmitBtnEl: HTMLButtonElement;
  private readonly accountErrorEl: HTMLDivElement;
  private readonly accountProfileCardEl: HTMLDivElement;
  private readonly accountProfileNameEl: HTMLDivElement;
  private readonly accountProfileSubEl: HTMLDivElement;
  private readonly accountStatsEl: HTMLDivElement;
  private readonly accountLogoutBtnEl: HTMLButtonElement;
  private readonly accountFpBarEl: HTMLDivElement;
  private readonly accountMigrateBoxEl: HTMLDivElement;
  private readonly accountMigrateTitleEl: HTMLDivElement;
  private readonly accountMigrateDetailEl: HTMLDivElement;
  private readonly accountMigrateBtnEl: HTMLButtonElement;
  private readonly accountMigrateMsgEl: HTMLDivElement;

  private modalOpen = false;
  private accountMode: 'login' | 'register' = 'register';
  private serverConnStatus: ServerConnStatus = 'disconnected';
  private currentAccount: GameAccount | null = null;
  private currentServerUrl = '';
  private currentFingerprint = '';
  private currentMigrationPreview: GuestMigrationPreview | null = null;

  constructor(callbacks: HudCallbacks, host: ServerAccountModalHost) {
    this.callbacks = callbacks;
    this.host = host;

    this.overlayEl = document.createElement('div');
    this.overlayEl.className = 'vm-home-overlay vm-srv-overlay';
    this.overlayEl.setAttribute('role', 'dialog');
    this.overlayEl.setAttribute('aria-modal', 'true');
    this.overlayEl.setAttribute('aria-label', 'Server and Account');
    this.overlayEl.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.target === this.overlayEl) {
        this.close();
      }
    });

    const srvCard = document.createElement('div');
    srvCard.className = 'vm-slab vm-home-card vm-srv-card vm-modal-card--md';
    srvCard.addEventListener('pointerdown', (e: PointerEvent) => e.stopPropagation());

    const srvHead = document.createElement('div');
    srvHead.className = 'vm-home-head';
    const srvTitleWrap = document.createElement('div');
    srvTitleWrap.className = 'vm-home-title';
    const srvTitleIcon = document.createElement('span');
    srvTitleIcon.className = 'vm-btn-icon';
    srvTitleIcon.innerHTML = getPixelIconSvg('server');
    this.serverModalTitleEl = document.createElement('span');
    this.serverModalTitleEl.textContent = t('serverModalTitle');
    srvTitleWrap.append(srvTitleIcon, this.serverModalTitleEl);

    const srvCloseBtn = document.createElement('button');
    srvCloseBtn.type = 'button';
    srvCloseBtn.className = 'vm-home-btn vm-home-btn-resume vm-modal-close-btn';
    srvCloseBtn.dataset.hudAction = 'close-modal';
    srvCloseBtn.setAttribute('aria-label', 'Close');
    srvCloseBtn.textContent = '✕';
    srvCloseBtn.addEventListener('click', () => this.close());
    srvHead.append(srvTitleWrap, srvCloseBtn);

    const stopSrvInputKeys = (e: KeyboardEvent): void => {
      e.stopPropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        this.close();
      }
    };

    // Section 1: Server Address Config
    const srvSection = document.createElement('div');
    srvSection.className = 'vm-srv-section';
    this.serverUrlLabelEl = document.createElement('div');
    this.serverUrlLabelEl.className = 'vm-srv-label';
    this.serverUrlLabelEl.textContent = t('serverUrlLabel');

    const srvUrlRow = document.createElement('div');
    srvUrlRow.className = 'vm-srv-row';
    this.serverUrlInputEl = document.createElement('input');
    this.serverUrlInputEl.type = 'text';
    this.serverUrlInputEl.className = 'vm-home-input';
    this.serverUrlInputEl.spellcheck = false;
    this.serverUrlInputEl.placeholder = t('serverUrlPlaceholder');
    this.serverUrlInputEl.addEventListener('keydown', stopSrvInputKeys);
    this.serverUrlInputEl.addEventListener('keyup', (e: KeyboardEvent) => e.stopPropagation());

    this.serverSaveBtnEl = document.createElement('button');
    this.serverSaveBtnEl.type = 'button';
    this.serverSaveBtnEl.className = 'vm-home-btn vm-home-btn-public vm-srv-btn-sm';
    this.serverSaveBtnEl.textContent = t('serverSaveConnect');
    this.serverSaveBtnEl.addEventListener('click', () => {
      void this.handleSaveServer();
    });

    this.serverResetBtnEl = document.createElement('button');
    this.serverResetBtnEl.type = 'button';
    this.serverResetBtnEl.className = 'vm-home-btn vm-home-btn-resume vm-srv-btn-sm';
    this.serverResetBtnEl.textContent = t('serverResetDefault');
    this.serverResetBtnEl.addEventListener('click', () => {
      void this.handleResetServer();
    });

    srvUrlRow.append(this.serverUrlInputEl, this.serverSaveBtnEl, this.serverResetBtnEl);

    this.serverStatusEl = document.createElement('div');
    this.serverStatusEl.className = 'vm-srv-status';
    this.serverStatusEl.textContent = t('serverChecking');

    srvSection.append(this.serverUrlLabelEl, srvUrlRow, this.serverStatusEl);

    // Section 2: Game Account (Register / Login / Profile)
    const accSection = document.createElement('div');
    accSection.className = 'vm-srv-section';

    this.accountTitleEl = document.createElement('div');
    this.accountTitleEl.className = 'vm-srv-label';
    this.accountTitleEl.textContent = t('accountSectionTitle');

    this.accountTabsEl = document.createElement('div');
    this.accountTabsEl.className = 'vm-srv-tabs';

    this.accountRegTabEl = document.createElement('button');
    this.accountRegTabEl.type = 'button';
    this.accountRegTabEl.className = 'vm-srv-tab is-active';
    this.accountRegTabEl.textContent = t('accountTabRegister');
    this.accountRegTabEl.addEventListener('click', () => this.setAccountMode('register'));

    this.accountLoginTabEl = document.createElement('button');
    this.accountLoginTabEl.type = 'button';
    this.accountLoginTabEl.className = 'vm-srv-tab';
    this.accountLoginTabEl.textContent = t('accountTabLogin');
    this.accountLoginTabEl.addEventListener('click', () => this.setAccountMode('login'));

    this.accountTabsEl.append(this.accountRegTabEl, this.accountLoginTabEl);

    this.accountFormEl = document.createElement('form');
    this.accountFormEl.className = 'vm-srv-form';
    this.accountFormEl.addEventListener('submit', (e: SubmitEvent) => {
      e.preventDefault();
      void this.handleAccountSubmit();
    });

    this.accountUserInputEl = document.createElement('input');
    this.accountUserInputEl.type = 'text';
    this.accountUserInputEl.maxLength = 20;
    this.accountUserInputEl.autocomplete = 'username';
    this.accountUserInputEl.className = 'vm-home-input';
    this.accountUserInputEl.placeholder = t('accountUserPlaceholder');
    this.accountUserInputEl.addEventListener('keydown', stopSrvInputKeys);
    this.accountUserInputEl.addEventListener('keyup', (e: KeyboardEvent) => e.stopPropagation());

    this.accountPassInputEl = document.createElement('input');
    this.accountPassInputEl.type = 'password';
    this.accountPassInputEl.maxLength = 64;
    this.accountPassInputEl.autocomplete = 'current-password';
    this.accountPassInputEl.className = 'vm-home-input';
    this.accountPassInputEl.placeholder = t('accountPassPlaceholder');
    this.accountPassInputEl.addEventListener('keydown', stopSrvInputKeys);
    this.accountPassInputEl.addEventListener('keyup', (e: KeyboardEvent) => e.stopPropagation());

    this.accountNickInputEl = document.createElement('input');
    this.accountNickInputEl.type = 'text';
    this.accountNickInputEl.maxLength = 14;
    this.accountNickInputEl.className = 'vm-home-input';
    this.accountNickInputEl.placeholder = t('accountNickPlaceholder');
    this.accountNickInputEl.addEventListener('keydown', stopSrvInputKeys);
    this.accountNickInputEl.addEventListener('keyup', (e: KeyboardEvent) => e.stopPropagation());

    this.accountErrorEl = document.createElement('div');
    this.accountErrorEl.className = 'vm-home-error is-hidden';

    this.accountSubmitBtnEl = document.createElement('button');
    this.accountSubmitBtnEl.type = 'submit';
    this.accountSubmitBtnEl.className = 'vm-home-btn vm-home-btn-primary';
    this.accountSubmitBtnEl.textContent = t('accountRegisterBtn');

    this.accountFormEl.append(
      this.accountUserInputEl,
      this.accountPassInputEl,
      this.accountNickInputEl,
      this.accountErrorEl,
      this.accountSubmitBtnEl
    );

    // Logged-in Profile Card
    this.accountProfileCardEl = document.createElement('div');
    this.accountProfileCardEl.className = 'vm-srv-profile is-hidden';

    const profInfo = document.createElement('div');
    profInfo.className = 'vm-srv-profile-info';
    this.accountProfileNameEl = document.createElement('div');
    this.accountProfileNameEl.className = 'vm-srv-profile-name';
    this.accountProfileSubEl = document.createElement('div');
    this.accountProfileSubEl.className = 'vm-srv-profile-sub';
    this.accountStatsEl = document.createElement('div');
    this.accountStatsEl.className = 'vm-srv-profile-stats';
    profInfo.append(this.accountProfileNameEl, this.accountProfileSubEl, this.accountStatsEl);

    this.accountLogoutBtnEl = document.createElement('button');
    this.accountLogoutBtnEl.type = 'button';
    this.accountLogoutBtnEl.className = 'vm-home-btn vm-home-btn-resume';
    this.accountLogoutBtnEl.textContent = t('accountLogoutBtn');
    this.accountLogoutBtnEl.addEventListener('click', () => {
      this.callbacks.onAccountLogout?.();
    });

    this.accountProfileCardEl.append(profInfo, this.accountLogoutBtnEl);

    // Browser Fingerprint Association Badge
    this.accountFpBarEl = document.createElement('div');
    this.accountFpBarEl.className = 'vm-srv-fp-bar';

    // Post-Login Guest Data Migration Card
    this.accountMigrateBoxEl = document.createElement('div');
    this.accountMigrateBoxEl.className = 'vm-srv-migrate-box is-hidden';
    this.accountMigrateTitleEl = document.createElement('div');
    this.accountMigrateTitleEl.className = 'vm-srv-migrate-title';
    this.accountMigrateTitleEl.textContent = t('migrateBoxTitle');
    this.accountMigrateDetailEl = document.createElement('div');
    this.accountMigrateDetailEl.className = 'vm-srv-migrate-detail';
    this.accountMigrateMsgEl = document.createElement('div');
    this.accountMigrateMsgEl.className = 'vm-srv-migrate-msg is-hidden';
    this.accountMigrateBtnEl = document.createElement('button');
    this.accountMigrateBtnEl.type = 'button';
    this.accountMigrateBtnEl.className = 'vm-home-btn vm-home-btn-primary';
    this.accountMigrateBtnEl.textContent = t('migrateBtn');
    this.accountMigrateBtnEl.addEventListener('click', () => {
      void this.handleMigrateGuestData();
    });
    this.accountMigrateBoxEl.append(
      this.accountMigrateTitleEl,
      this.accountMigrateDetailEl,
      this.accountMigrateMsgEl,
      this.accountMigrateBtnEl
    );

    accSection.append(
      this.accountTitleEl,
      this.accountFpBarEl,
      this.accountTabsEl,
      this.accountFormEl,
      this.accountProfileCardEl,
      this.accountMigrateBoxEl
    );

    srvCard.append(srvHead, srvSection, accSection);
    this.overlayEl.appendChild(srvCard);
  }

  isOpen(): boolean {
    return this.modalOpen;
  }

  open(): void {
    if (this.modalOpen) return;
    this.host.onBeforeOpen();
    this.modalOpen = true;
    this.overlayEl.classList.add('is-open');
    this.serverUrlInputEl.value = this.currentServerUrl;
    this.accountErrorEl.classList.add('is-hidden');
    this.host.onOpenChanged(true);
    this.callbacks.onServerModalToggle?.(true);
    void this.refreshServerPing();
  }

  close(): void {
    if (!this.modalOpen) return;
    this.modalOpen = false;
    this.overlayEl.classList.remove('is-open');
    if (
      document.activeElement instanceof HTMLElement &&
      this.overlayEl.contains(document.activeElement)
    ) {
      document.activeElement.blur();
    }
    this.host.onOpenChanged(false);
    this.callbacks.onServerModalToggle?.(false);
  }

  setServerState(status: ServerConnStatus, url: string): void {
    this.serverConnStatus = status;
    this.currentServerUrl = url;
    this.host.onServerStatusChanged(status);
    if (!this.modalOpen) {
      this.serverUrlInputEl.value = url;
    }
  }

  setAccountState(account: GameAccount | null): void {
    this.currentAccount = account;
    if (account) {
      const displayLabel = account.displayName || account.username;
      this.host.onAccountLabelChanged(displayLabel);
      this.accountTabsEl.classList.add('is-hidden');
      this.accountFormEl.classList.add('is-hidden');
      this.accountProfileCardEl.classList.remove('is-hidden');
      this.accountProfileNameEl.textContent = displayLabel;
      this.accountProfileSubEl.textContent = `@${account.username}`;
      this.accountStatsEl.textContent = t('accountStatsText', {
        placed: account.blocksPlaced,
        broken: account.blocksBroken,
      });
    } else {
      this.host.onAccountLabelChanged(t('serverAccountBtn'));
      this.accountTabsEl.classList.remove('is-hidden');
      this.accountFormEl.classList.remove('is-hidden');
      this.accountProfileCardEl.classList.add('is-hidden');
      this.currentMigrationPreview = null;
    }
    this.renderFingerprintAndMigrationUi();
  }

  setFingerprintState(fp: string, preview: GuestMigrationPreview | null): void {
    if (fp) this.currentFingerprint = fp;
    this.currentMigrationPreview = preview;
    this.renderFingerprintAndMigrationUi();
  }

  getServerConnStatus(): ServerConnStatus {
    return this.serverConnStatus;
  }

  applyLocale(): void {
    this.serverModalTitleEl.textContent = t('serverModalTitle');
    this.serverUrlLabelEl.textContent = t('serverUrlLabel');
    this.serverUrlInputEl.placeholder = t('serverUrlPlaceholder');
    this.serverSaveBtnEl.textContent = t('serverSaveConnect');
    this.serverResetBtnEl.textContent = t('serverResetDefault');
    this.accountTitleEl.textContent = t('accountSectionTitle');
    this.accountRegTabEl.textContent = t('accountTabRegister');
    this.accountLoginTabEl.textContent = t('accountTabLogin');
    this.accountUserInputEl.placeholder = t('accountUserPlaceholder');
    this.accountPassInputEl.placeholder = t('accountPassPlaceholder');
    this.accountNickInputEl.placeholder = t('accountNickPlaceholder');
    this.accountLogoutBtnEl.textContent = t('accountLogoutBtn');
    this.setAccountMode(this.accountMode);
    this.setAccountState(this.currentAccount);
  }

  private renderFingerprintAndMigrationUi(): void {
    const fpShort = formatFingerprintShort(this.currentFingerprint);
    this.accountFpBarEl.textContent = this.currentAccount
      ? t('fpAccountBadge', { fp: fpShort })
      : t('fpGuestBadge', { fp: fpShort });
    this.accountFpBarEl.title = this.currentFingerprint || '';

    const p = this.currentMigrationPreview;
    if (!this.currentAccount || !p || !p.hasData) {
      this.accountMigrateBoxEl.classList.add('is-hidden');
      return;
    }

    const zh = getLang() === 'zh';
    const items: string[] = [];
    if (p.extraCoins > 0) items.push(zh ? `+${p.extraCoins} 金币` : `+${p.extraCoins} Coins`);
    if (p.garageUpgrades > 0) items.push(zh ? `+${p.garageUpgrades} 项车库改装` : `+${p.garageUpgrades} Garage Mods`);
    if (p.newWeapons > 0) items.push(zh ? `+${p.newWeapons} 把武器` : `+${p.newWeapons} Weapons`);
    if (p.extraBlocks > 0) items.push(zh ? `+${p.extraBlocks} 材料方块` : `+${p.extraBlocks} Materials`);
    if (p.blueprints > 0) items.push(zh ? `+${p.blueprints} 份蓝图` : `+${p.blueprints} Blueprints`);
    if (p.mapMarkers > 0) items.push(zh ? `+${p.mapMarkers} 个标记` : `+${p.mapMarkers} Markers`);
    if (p.customAvatars > 0) items.push(zh ? `+${p.customAvatars} 个形象` : `+${p.customAvatars} Avatars`);
    if (p.extraBagSlots > 0) items.push(zh ? `+${p.extraBagSlots} 道具袋格` : `+${p.extraBagSlots} Bag Slots`);
    if (p.extraTeleportCards > 0) items.push(zh ? `+${p.extraTeleportCards} 张传送卡` : `+${p.extraTeleportCards} TP Cards`);
    if (p.ownedWorldBlocks > 0) items.push(zh ? `${p.ownedWorldBlocks} 块世界建筑归属` : `${p.ownedWorldBlocks} World Blocks`);
    if (p.ownedNamedBuildings > 0) items.push(zh ? `${p.ownedNamedBuildings} 座命名建筑` : `${p.ownedNamedBuildings} Buildings`);

    this.accountMigrateTitleEl.textContent = t('migrateBoxTitle');
    this.accountMigrateDetailEl.textContent =
      items.length > 0
        ? items.join(' · ')
        : zh
          ? '包含当前浏览器的游客游戏进度'
          : 'Includes browser guest progress';
    this.accountMigrateMsgEl.classList.add('is-hidden');
    this.accountMigrateBtnEl.disabled = false;
    this.accountMigrateBtnEl.textContent = t('migrateBtn');
    this.accountMigrateBoxEl.classList.remove('is-hidden');
  }

  private async handleMigrateGuestData(): Promise<void> {
    const fn = this.callbacks.onMigrateGuestData;
    if (!fn) return;
    this.accountMigrateBtnEl.disabled = true;
    this.accountMigrateBtnEl.textContent = t('migrateBusyBtn');
    this.accountMigrateMsgEl.classList.add('is-hidden');
    try {
      const res = await fn();
      if (!res.ok) {
        this.accountMigrateMsgEl.textContent = res.error || '迁移失败';
        this.accountMigrateMsgEl.classList.remove('is-hidden');
        this.accountMigrateBtnEl.disabled = false;
        this.accountMigrateBtnEl.textContent = t('migrateBtn');
        return;
      }
      this.currentMigrationPreview = null;
      this.accountMigrateBoxEl.classList.add('is-hidden');
    } catch {
      this.accountMigrateBtnEl.disabled = false;
      this.accountMigrateBtnEl.textContent = t('migrateBtn');
    }
  }

  private setAccountMode(mode: 'login' | 'register'): void {
    this.accountMode = mode;
    this.accountRegTabEl.classList.toggle('is-active', mode === 'register');
    this.accountLoginTabEl.classList.toggle('is-active', mode === 'login');
    this.accountNickInputEl.classList.toggle('is-hidden', mode !== 'register');
    this.accountSubmitBtnEl.textContent =
      mode === 'register' ? t('accountRegisterBtn') : t('accountLoginBtn');
    this.accountErrorEl.classList.add('is-hidden');
  }

  private renderHealthStatus(info: ServerHealthInfo): void {
    if (info.ok) {
      this.serverStatusEl.classList.remove('is-offline');
      this.serverStatusEl.classList.add('is-online');
      this.serverStatusEl.textContent = t('serverOnlineMeta', {
        ms: info.latencyMs,
        online: info.online,
        blocks: info.totalBlocks,
        port: info.mcPort,
      });
    } else {
      this.serverStatusEl.classList.remove('is-online');
      this.serverStatusEl.classList.add('is-offline');
      this.serverStatusEl.textContent = t('serverOfflineMeta');
    }
  }

  private async refreshServerPing(): Promise<void> {
    this.serverStatusEl.classList.remove('is-online', 'is-offline');
    this.serverStatusEl.textContent = t('serverChecking');
    const fn = this.callbacks.onPingServer;
    if (!fn) return;
    const info = await fn();
    this.renderHealthStatus(info);
  }

  private async handleSaveServer(): Promise<void> {
    const fn = this.callbacks.onSaveServerUrl;
    if (!fn) return;
    this.serverSaveBtnEl.disabled = true;
    this.serverStatusEl.textContent = t('serverChecking');
    try {
      const info = await fn(this.serverUrlInputEl.value);
      this.renderHealthStatus(info);
    } finally {
      this.serverSaveBtnEl.disabled = false;
    }
  }

  private async handleResetServer(): Promise<void> {
    const fn = this.callbacks.onResetServerUrl;
    if (!fn) return;
    this.serverResetBtnEl.disabled = true;
    this.serverStatusEl.textContent = t('serverChecking');
    try {
      const info = await fn();
      this.serverUrlInputEl.value = this.currentServerUrl;
      this.renderHealthStatus(info);
    } finally {
      this.serverResetBtnEl.disabled = false;
    }
  }

  private async handleAccountSubmit(): Promise<void> {
    const username = this.accountUserInputEl.value.trim();
    const password = this.accountPassInputEl.value;
    const displayName = this.accountNickInputEl.value.trim();

    this.accountErrorEl.classList.add('is-hidden');
    this.accountSubmitBtnEl.disabled = true;
    try {
      const res =
        this.accountMode === 'register'
          ? await this.callbacks.onAccountRegister?.(username, password, displayName)
          : await this.callbacks.onAccountLogin?.(username, password);
      if (!res || !res.ok) {
        this.accountErrorEl.textContent = res?.error || '操作失败';
        this.accountErrorEl.classList.remove('is-hidden');
        return;
      }
      this.accountPassInputEl.value = '';
    } finally {
      this.accountSubmitBtnEl.disabled = false;
    }
  }
}
