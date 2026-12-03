import type { WeatherId } from '../../game/WeatherSystem';
import { getLang, t, toggleLang, weatherName } from '../../i18n';
import type { ServerConnStatus } from '../../net/ServerClient';
import { getPixelIconSvg, type PixelIconId, WEATHER_ICON_MAP } from '../PixelIcons';
import { CROSSHAIR_STORAGE_KEY, type HudCallbacks, type ToastAccent } from './types';

export interface UtilityDrawerHost {
  onBeforeToggleClick(): void;
  onOpenChanged(open: boolean): void;
  onHomeClick(): void;
  onServerClick(): void;
  onToggleGyro(): void;
  onToggleKeycaps(): boolean;
  onCrosshairChanged(enabled: boolean): void;
  onApplyPixelScale(scale: number): void;
  onCycleCameraFromDrawer(): void;
  showToast(text: string, accent: ToastAccent, icon?: PixelIconId): void;
}

export class UtilityDrawer {
  readonly toggleBtnEl: HTMLButtonElement;
  readonly drawerEl: HTMLDivElement;

  private readonly callbacks: HudCallbacks;
  private readonly host: UtilityDrawerHost;
  private readonly rootEl: HTMLDivElement;

  private readonly drawerBadgeEl: HTMLSpanElement;
  private readonly drawerLaunchTitleEl: HTMLDivElement;
  private readonly drawerSettingsTitleEl: HTMLDivElement;

  // Launch items
  private readonly arcadeBtnEl: HTMLButtonElement;
  private readonly arcadeLabelEl: HTMLSpanElement;
  private readonly arcadeSubEl: HTMLSpanElement;
  private readonly playersBtnEl: HTMLButtonElement;
  private readonly playersLabelEl: HTMLSpanElement;
  private readonly playersBadgeEl: HTMLSpanElement;
  private readonly homeBtnEl: HTMLButtonElement;
  private readonly homeBtnLabelEl: HTMLSpanElement;
  private readonly mapBtnEl: HTMLButtonElement;
  private readonly mapLabelEl: HTMLSpanElement;
  private readonly mapBadgeEl: HTMLSpanElement;
  private readonly shopBtnEl: HTMLButtonElement;
  private readonly shopLabelEl: HTMLSpanElement;
  private readonly shopBagBadgeEl: HTMLSpanElement;
  private readonly marketLabelEl: HTMLSpanElement;
  private readonly bagLabelEl: HTMLSpanElement;
  private readonly blueprintsLabelEl: HTMLSpanElement;
  private readonly avatarStudioBtnEl: HTMLButtonElement;
  private readonly avatarStudioLabelEl: HTMLSpanElement;
  private readonly aiBuildBtnEl: HTMLButtonElement;
  private readonly aiBuildLabelEl: HTMLSpanElement;
  private readonly serverBtnEl: HTMLButtonElement;
  private readonly serverDotEl: HTMLSpanElement;
  private readonly serverBtnLabelEl: HTMLSpanElement;

  // Quick settings items
  private readonly muteBtnEl: HTMLButtonElement;
  private readonly weatherBtnEl: HTMLButtonElement;
  private readonly weatherIconEl: HTMLSpanElement;
  private readonly weatherLabelEl: HTMLSpanElement;
  private readonly langBtnEl: HTMLButtonElement;
  private readonly gyroBtnEl: HTMLButtonElement;
  private readonly regroupBtnEl: HTMLButtonElement;
  private readonly keycapsToggleBtnEl: HTMLButtonElement;
  private readonly crosshairToggleBtnEl: HTMLButtonElement;
  private readonly perfToggleBtnEl: HTMLButtonElement;
  private readonly tutorialBtnEl: HTMLButtonElement;
  private readonly tutorialLabelEl: HTMLSpanElement;
  private readonly drawerPxBtnEl: HTMLButtonElement;
  private readonly drawerCamBtnEl: HTMLButtonElement;
  private readonly drawerCamLabelEl: HTMLSpanElement;

  private open = false;
  private muted = false;
  private currentWeather: WeatherId = 'clear';
  private hasOnlinePeers = false;
  private crosshairEnabled = false;
  private perfToggleActive = false;
  private intruderBadgeCount = 0;
  private onlineCount = 1;

  constructor(rootEl: HTMLDivElement, callbacks: HudCallbacks, host: UtilityDrawerHost) {
    this.rootEl = rootEl;
    this.callbacks = callbacks;
    this.host = host;

    // Dedicated Online Players button in Utility Drawer ("世界与功能")
    this.playersBtnEl = document.createElement('button');
    this.playersBtnEl.type = 'button';
    this.playersBtnEl.className = 'vm-btn vm-btn-players vm-drawer-item';
    this.playersBtnEl.dataset.hudAction = 'open-players-drawer';
    this.playersBtnEl.title = t('onlinePlayersTitle', { count: 1 });
    this.playersBtnEl.setAttribute('aria-label', 'Online players');
    const playersIcon = document.createElement('span');
    playersIcon.className = 'vm-btn-icon';
    playersIcon.innerHTML = getPixelIconSvg('user', 'vm-icon-sm');
    this.playersLabelEl = document.createElement('span');
    this.playersLabelEl.className = 'vm-drawer-label';
    this.playersLabelEl.textContent = getLang() === 'zh' ? '在线玩家' : 'PLAYERS';
    this.playersBadgeEl = document.createElement('span');
    this.playersBadgeEl.className = 'vm-drawer-badge vm-players-drawer-badge';
    this.playersBadgeEl.textContent = '1';
    this.playersBtnEl.append(playersIcon, this.playersLabelEl, this.playersBadgeEl);
    this.playersBtnEl.addEventListener('click', () => {
      this.setOpen(false);
      this.callbacks.onOpenPlayers?.();
      this.playersBtnEl.blur();
    });

    this.homeBtnEl = document.createElement('button');
    this.homeBtnEl.type = 'button';
    this.homeBtnEl.className = 'vm-btn vm-btn-home vm-drawer-item';
    this.homeBtnEl.dataset.hudAction = 'open-home';
    this.homeBtnEl.title = t('homeTitle');
    this.homeBtnEl.setAttribute('aria-label', 'Room lobby');
    const homeIcon = document.createElement('span');
    homeIcon.className = 'vm-btn-icon';
    homeIcon.innerHTML = getPixelIconSvg('home', 'vm-icon-sm');
    this.homeBtnLabelEl = document.createElement('span');
    this.homeBtnLabelEl.className = 'vm-drawer-label';
    this.homeBtnLabelEl.textContent = t('homeTitle');
    this.homeBtnEl.append(homeIcon, this.homeBtnLabelEl);
    this.homeBtnEl.addEventListener('click', () => {
      this.setOpen(false);
      this.host.onHomeClick();
      this.homeBtnEl.blur();
    });

    this.muteBtnEl = document.createElement('button');
    this.muteBtnEl.type = 'button';
    this.muteBtnEl.className = 'vm-btn vm-btn-mute';
    this.muteBtnEl.dataset.hudAction = 'toggle-mute';
    this.muteBtnEl.title = 'Audio';
    this.muteBtnEl.setAttribute('aria-label', 'Toggle audio');
    this.muteBtnEl.innerHTML = `<span class="vm-btn-icon">${getPixelIconSvg('soundOn', 'vm-icon-xs')}</span><span class="vm-btn-text">${getLang() === 'zh' ? '音效' : 'SFX'}</span>`;
    this.muteBtnEl.addEventListener('click', () => {
      const nowMuted = this.callbacks.onToggleMute();
      this.setMuted(nowMuted);
      this.muteBtnEl.blur();
    });

    this.weatherBtnEl = document.createElement('button');
    this.weatherBtnEl.type = 'button';
    this.weatherBtnEl.className = 'vm-btn vm-btn-weather';
    this.weatherBtnEl.dataset.hudAction = 'cycle-weather';
    this.weatherBtnEl.dataset.weather = this.currentWeather;
    this.weatherBtnEl.setAttribute('aria-label', 'Cycle weather');
    this.weatherIconEl = document.createElement('span');
    this.weatherIconEl.className = 'vm-btn-icon';
    this.weatherIconEl.innerHTML = getPixelIconSvg(WEATHER_ICON_MAP[this.currentWeather]);
    this.weatherLabelEl = document.createElement('span');
    this.weatherLabelEl.className = 'vm-weather-label';
    this.weatherLabelEl.textContent = weatherName(this.currentWeather);
    this.weatherBtnEl.append(this.weatherIconEl, this.weatherLabelEl);
    this.weatherBtnEl.addEventListener('click', () => {
      const next = this.callbacks.onCycleWeather?.();
      if (next) {
        this.setWeather(next);
      }
      this.weatherBtnEl.blur();
    });

    this.langBtnEl = document.createElement('button');
    this.langBtnEl.type = 'button';
    this.langBtnEl.className = 'vm-btn vm-btn-lang';
    this.langBtnEl.dataset.hudAction = 'toggle-lang';
    this.langBtnEl.title = 'Language';
    this.langBtnEl.setAttribute('aria-label', 'Switch language');
    this.langBtnEl.innerHTML = `<span class="vm-btn-icon">${getPixelIconSvg('globe', 'vm-icon-xs')}</span><span class="vm-btn-text">${t('langBtn')}</span>`;
    this.langBtnEl.addEventListener('click', () => {
      toggleLang();
      this.langBtnEl.blur();
    });

    this.gyroBtnEl = document.createElement('button');
    this.gyroBtnEl.type = 'button';
    this.gyroBtnEl.className = 'vm-btn vm-btn-gyro';
    this.gyroBtnEl.dataset.hudAction = 'toggle-gyro';
    this.gyroBtnEl.title = 'Gyro';
    this.gyroBtnEl.setAttribute('aria-label', 'Toggle gyroscope steering');
    this.gyroBtnEl.setAttribute('aria-pressed', 'false');
    this.gyroBtnEl.innerHTML = `<span class="vm-btn-icon">${getPixelIconSvg('gyro', 'vm-icon-xs')}</span><span class="vm-btn-text">${getLang() === 'zh' ? '体感' : 'GYRO'}</span>`;
    this.gyroBtnEl.addEventListener('click', () => {
      this.host.onToggleGyro();
      this.gyroBtnEl.blur();
    });

    this.regroupBtnEl = document.createElement('button');
    this.regroupBtnEl.type = 'button';
    this.regroupBtnEl.className = 'vm-btn vm-btn-regroup';
    this.regroupBtnEl.dataset.hudAction = 'regroup';
    this.regroupBtnEl.title = 'Regroup 5m';
    this.regroupBtnEl.setAttribute('aria-label', 'Regroup behind pack');
    this.regroupBtnEl.innerHTML = `<span class="vm-btn-icon">${getPixelIconSvg('regroup', 'vm-icon-xs')}</span><span class="vm-btn-text">${getLang() === 'zh' ? '归队' : 'PACK'}</span>`;
    this.regroupBtnEl.disabled = true;
    this.regroupBtnEl.addEventListener('click', () => {
      if (!this.regroupBtnEl.disabled) {
        this.setOpen(false);
        this.callbacks.onRegroupPack();
      }
      this.regroupBtnEl.blur();
    });

    this.serverBtnEl = document.createElement('button');
    this.serverBtnEl.type = 'button';
    this.serverBtnEl.className = 'vm-btn vm-btn-server vm-drawer-item';
    this.serverBtnEl.dataset.hudAction = 'open-server';
    this.serverBtnEl.title = t('serverModalTitle');
    this.serverDotEl = document.createElement('span');
    this.serverDotEl.className = 'vm-srv-dot';
    this.serverDotEl.dataset.status = 'disconnected';
    const srvIcon = document.createElement('span');
    srvIcon.className = 'vm-btn-icon';
    srvIcon.innerHTML = getPixelIconSvg('server', 'vm-icon-sm');
    this.serverBtnLabelEl = document.createElement('span');
    this.serverBtnLabelEl.className = 'vm-server-btn-label';
    this.serverBtnLabelEl.textContent = t('serverAccountBtn');
    this.serverBtnEl.append(this.serverDotEl, srvIcon, this.serverBtnLabelEl);
    this.serverBtnEl.addEventListener('click', () => {
      this.setOpen(false);
      this.host.onServerClick();
      this.serverBtnEl.blur();
    });

    // World Shop / Bag (B) button
    this.shopBtnEl = document.createElement('button');
    this.shopBtnEl.type = 'button';
    this.shopBtnEl.className = 'vm-btn vm-btn-shop vm-drawer-item';
    this.shopBtnEl.dataset.hudAction = 'open-shop';
    this.shopBtnEl.title = t('shopBtnTitle');
    this.shopBtnEl.setAttribute('aria-label', 'World shop and bag');
    const shopIcon = document.createElement('span');
    shopIcon.className = 'vm-btn-icon';
    shopIcon.innerHTML = getPixelIconSvg('shop', 'vm-icon-sm');
    this.shopLabelEl = document.createElement('span');
    this.shopLabelEl.className = 'vm-shop-label';
    this.shopLabelEl.textContent = t('shopBtn');
    this.shopBagBadgeEl = document.createElement('span');
    this.shopBagBadgeEl.className = 'vm-shop-bag-badge is-hidden';
    const shopKey = document.createElement('span');
    shopKey.className = 'vm-btn-key-tag';
    shopKey.textContent = 'B';
    this.shopBtnEl.append(shopIcon, this.shopLabelEl, this.shopBagBadgeEl, shopKey);
    this.shopBtnEl.addEventListener('click', () => {
      this.setOpen(false);
      this.callbacks.onOpenEconomy?.('shop');
      this.shopBtnEl.blur();
    });

    // World Map button (N) with unread intruder alert badge
    this.mapBtnEl = document.createElement('button');
    this.mapBtnEl.type = 'button';
    this.mapBtnEl.className = 'vm-btn vm-btn-map vm-drawer-item';
    this.mapBtnEl.dataset.hudAction = 'open-map';
    this.mapBtnEl.title = t('worldMapBtnTitle');
    this.mapBtnEl.setAttribute('aria-label', 'World Map');
    const mapIcon = document.createElement('span');
    mapIcon.className = 'vm-btn-icon';
    mapIcon.innerHTML = getPixelIconSvg('map', 'vm-icon-sm');
    this.mapLabelEl = document.createElement('span');
    this.mapLabelEl.className = 'vm-map-label';
    this.mapLabelEl.textContent = t('worldMapBtn');
    this.mapBadgeEl = document.createElement('span');
    this.mapBadgeEl.className = 'vm-badge-count is-hidden';
    const mapKey = document.createElement('span');
    mapKey.className = 'vm-btn-key-tag';
    mapKey.textContent = 'N';
    this.mapBtnEl.append(mapIcon, this.mapLabelEl, this.mapBadgeEl, mapKey);
    this.mapBtnEl.addEventListener('click', () => {
      this.setOpen(false);
      this.callbacks.onOpenWorldMap?.();
      this.mapBtnEl.blur();
    });

    // Custom AI Avatar Studio button
    this.avatarStudioBtnEl = document.createElement('button');
    this.avatarStudioBtnEl.type = 'button';
    this.avatarStudioBtnEl.className = 'vm-btn vm-btn-avatar-studio vm-drawer-item';
    this.avatarStudioBtnEl.dataset.hudAction = 'open-avatar-studio';
    this.avatarStudioBtnEl.title = t('avatarStudioBtnTitle');
    this.avatarStudioBtnEl.setAttribute('aria-label', 'Custom Avatar Studio');
    const studioIcon = document.createElement('span');
    studioIcon.className = 'vm-btn-icon';
    studioIcon.innerHTML = getPixelIconSvg('avatarStudio', 'vm-icon-sm');
    this.avatarStudioLabelEl = document.createElement('span');
    this.avatarStudioLabelEl.className = 'vm-avatar-studio-label';
    this.avatarStudioLabelEl.textContent = t('avatarStudioBtn');
    this.avatarStudioBtnEl.append(studioIcon, this.avatarStudioLabelEl);
    this.avatarStudioBtnEl.addEventListener('click', () => {
      this.setOpen(false);
      this.callbacks.onOpenAvatarStudio?.();
      this.avatarStudioBtnEl.blur();
    });

    // AI Builder button
    this.aiBuildBtnEl = document.createElement('button');
    this.aiBuildBtnEl.type = 'button';
    this.aiBuildBtnEl.className = 'vm-btn vm-btn-ai vm-drawer-item';
    this.aiBuildBtnEl.dataset.hudAction = 'open-ai-builder';
    this.aiBuildBtnEl.title = t('aiBuildBtnTitle');
    this.aiBuildBtnEl.setAttribute('aria-label', 'AI Builder');
    const aiIcon = document.createElement('span');
    aiIcon.className = 'vm-btn-icon';
    aiIcon.innerHTML = getPixelIconSvg('sparkle', 'vm-icon-sm');
    this.aiBuildLabelEl = document.createElement('span');
    this.aiBuildLabelEl.className = 'vm-ai-label';
    this.aiBuildLabelEl.textContent = t('aiBuildBtn');
    this.aiBuildBtnEl.append(aiIcon, this.aiBuildLabelEl);
    this.aiBuildBtnEl.addEventListener('click', () => {
      this.setOpen(false);
      this.callbacks.onOpenAiBuilder?.();
      this.aiBuildBtnEl.blur();
    });

    // 3D Victoria Arcade quick-entry button
    this.arcadeBtnEl = document.createElement('button');
    this.arcadeBtnEl.type = 'button';
    this.arcadeBtnEl.className = 'vm-btn vm-btn-arcade vm-drawer-item';
    this.arcadeBtnEl.dataset.hudAction = 'open-arcade';
    this.arcadeBtnEl.title = t('arcadeBtnTitle');
    this.arcadeBtnEl.setAttribute(
      'aria-label',
      getLang() === 'zh' ? '维多利亚娱乐城' : 'Victoria Arcade'
    );
    this.arcadeBtnEl.style.gridColumn = '1 / -1';
    this.arcadeBtnEl.style.borderColor = '#38e2d4';
    this.arcadeBtnEl.style.background =
      'linear-gradient(90deg, rgba(14, 38, 52, 0.96), rgba(44, 24, 14, 0.94))';
    const arcadeIcon = document.createElement('span');
    arcadeIcon.className = 'vm-btn-icon';
    arcadeIcon.innerHTML = getPixelIconSvg('bolt', 'vm-icon-sm');
    this.arcadeLabelEl = document.createElement('span');
    this.arcadeLabelEl.className = 'vm-drawer-label';
    this.arcadeLabelEl.textContent = t('arcadeBtn');
    this.arcadeSubEl = document.createElement('span');
    this.arcadeSubEl.className = 'vm-btn-key-tag';
    this.arcadeSubEl.textContent = t('arcadeSub');
    this.arcadeBtnEl.append(arcadeIcon, this.arcadeLabelEl, this.arcadeSubEl);
    this.arcadeBtnEl.addEventListener('click', () => {
      this.setOpen(false);
      this.callbacks.onOpenArcadeCity?.();
      this.arcadeBtnEl.blur();
    });

    // Utility Drawer Toggle Button [☰] (always visible in 1-row top bar)
    this.toggleBtnEl = document.createElement('button');
    this.toggleBtnEl.type = 'button';
    this.toggleBtnEl.className = 'vm-btn vm-btn-drawer';
    this.toggleBtnEl.dataset.hudAction = 'drawer-toggle';
    this.toggleBtnEl.setAttribute('aria-label', 'Utility menu');
    this.toggleBtnEl.setAttribute('aria-expanded', 'false');
    this.toggleBtnEl.title = getLang() === 'zh' ? '菜单与工具' : 'Menu & Tools';
    const drawerIcon = document.createElement('span');
    drawerIcon.className = 'vm-drawer-burger';
    drawerIcon.textContent = '☰';
    this.drawerBadgeEl = document.createElement('span');
    this.drawerBadgeEl.className = 'vm-badge-count vm-drawer-badge is-hidden';
    this.toggleBtnEl.append(drawerIcon, this.drawerBadgeEl);
    this.toggleBtnEl.addEventListener('click', (e: MouseEvent) => {
      e.stopPropagation();
      this.host.onBeforeToggleClick();
      this.setOpen(!this.open);
      this.toggleBtnEl.blur();
    });

    // Quick settings buttons
    this.keycapsToggleBtnEl = document.createElement('button');
    this.keycapsToggleBtnEl.type = 'button';
    this.keycapsToggleBtnEl.className = 'vm-btn vm-btn-keycaps-toggle';
    this.keycapsToggleBtnEl.dataset.hudAction = 'toggle-keycaps';
    this.keycapsToggleBtnEl.setAttribute('aria-pressed', 'false');
    this.keycapsToggleBtnEl.innerHTML = `<span class="vm-btn-icon">${getPixelIconSvg('gear', 'vm-icon-xs')}</span><span class="vm-btn-text">${getLang() === 'zh' ? '键位' : 'KEYS'}</span>`;
    this.keycapsToggleBtnEl.title = getLang() === 'zh' ? '显示/隐藏键位提示' : 'Toggle Keycaps';
    this.keycapsToggleBtnEl.addEventListener('click', () => {
      const pinned = this.host.onToggleKeycaps();
      this.keycapsToggleBtnEl.classList.toggle('is-active', pinned);
      this.keycapsToggleBtnEl.setAttribute('aria-pressed', String(pinned));
      this.keycapsToggleBtnEl.blur();
    });

    this.crosshairEnabled = this.loadCrosshairPreference();
    this.crosshairToggleBtnEl = document.createElement('button');
    this.crosshairToggleBtnEl.type = 'button';
    this.crosshairToggleBtnEl.className = 'vm-btn vm-btn-keycaps-toggle vm-btn-crosshair-toggle';
    this.crosshairToggleBtnEl.dataset.hudAction = 'toggle-crosshair';
    this.crosshairToggleBtnEl.addEventListener('click', () => {
      this.toggleCrosshairVisibility();
      this.crosshairToggleBtnEl.blur();
    });
    this.syncCrosshairToggleUi();

    this.perfToggleBtnEl = document.createElement('button');
    this.perfToggleBtnEl.type = 'button';
    this.perfToggleBtnEl.className = 'vm-btn vm-btn-perf-toggle';
    this.perfToggleBtnEl.dataset.hudAction = 'toggle-perf';
    this.perfToggleBtnEl.setAttribute('aria-pressed', 'false');
    this.perfToggleBtnEl.innerHTML = `<span class="vm-btn-icon">${getPixelIconSvg('bolt', 'vm-icon-xs')}</span><span class="vm-btn-text">${getLang() === 'zh' ? '性能' : 'PERF'}</span>`;
    this.perfToggleBtnEl.title = getLang() === 'zh' ? '显示/隐藏性能监控' : 'Toggle Perf Overlay';
    this.perfToggleBtnEl.addEventListener('click', () => {
      const next = this.callbacks.onTogglePerf?.();
      if (typeof next === 'boolean') {
        this.setPerfToggleActive(next);
      }
      this.perfToggleBtnEl.blur();
    });

    this.tutorialBtnEl = document.createElement('button');
    this.tutorialBtnEl.type = 'button';
    this.tutorialBtnEl.className = 'vm-btn vm-btn-tutorial';
    this.tutorialBtnEl.dataset.hudAction = 'replay-tutorial';
    this.tutorialBtnEl.setAttribute('aria-label', 'Replay Onboarding Tutorial');
    this.tutorialBtnEl.title = t('tutorialBtnTitle');
    const tutorialIcon = document.createElement('span');
    tutorialIcon.className = 'vm-btn-icon';
    tutorialIcon.innerHTML = getPixelIconSvg('flag', 'vm-icon-sm');
    this.tutorialLabelEl = document.createElement('span');
    this.tutorialLabelEl.className = 'vm-tutorial-label';
    this.tutorialLabelEl.textContent = t('tutorialBtn');
    this.tutorialBtnEl.append(tutorialIcon, this.tutorialLabelEl);
    this.tutorialBtnEl.addEventListener('click', () => {
      this.setOpen(false);
      this.callbacks.onReplayTutorial?.();
      this.tutorialBtnEl.blur();
    });

    this.drawerPxBtnEl = document.createElement('button');
    this.drawerPxBtnEl.type = 'button';
    this.drawerPxBtnEl.className = 'vm-btn vm-drawer-display-btn';
    this.drawerPxBtnEl.dataset.hudAction = 'toggle-pixel-drawer';
    this.drawerPxBtnEl.addEventListener('click', () => {
      const nextScale = this.callbacks.onTogglePixelScale();
      this.host.onApplyPixelScale(nextScale);
      this.drawerPxBtnEl.blur();
    });

    this.drawerCamBtnEl = document.createElement('button');
    this.drawerCamBtnEl.type = 'button';
    this.drawerCamBtnEl.className = 'vm-btn vm-drawer-display-btn';
    this.drawerCamBtnEl.dataset.hudAction = 'cycle-camera-drawer';
    const dCamIcon = document.createElement('span');
    dCamIcon.className = 'vm-btn-icon';
    dCamIcon.innerHTML = getPixelIconSvg('camera', 'vm-icon-sm');
    this.drawerCamLabelEl = document.createElement('span');
    this.drawerCamLabelEl.textContent = getLang() === 'zh' ? '视角' : 'CAM';
    this.drawerCamBtnEl.append(dCamIcon, this.drawerCamLabelEl);
    this.drawerCamBtnEl.addEventListener('click', () => {
      this.host.onCycleCameraFromDrawer();
      this.drawerCamBtnEl.blur();
    });

    // Collapsible Utility Drawer (Closed by Default: data-drawer="closed")
    this.drawerEl = document.createElement('div');
    this.drawerEl.className = 'vm-slab vm-utility-drawer';
    this.drawerEl.dataset.hudPanel = 'utility-drawer';
    this.drawerEl.setAttribute('role', 'menu');
    this.drawerEl.setAttribute('aria-label', 'Utility menu');
    this.drawerEl.addEventListener('pointerdown', (e: PointerEvent) => e.stopPropagation());

    const launchSection = document.createElement('div');
    launchSection.className = 'vm-drawer-section';
    this.drawerLaunchTitleEl = document.createElement('div');
    this.drawerLaunchTitleEl.className = 'vm-drawer-section-title';
    this.drawerLaunchTitleEl.textContent = getLang() === 'zh' ? '世界与功能' : 'WORLD & MODES';
    const launchGrid = document.createElement('div');
    launchGrid.className = 'vm-drawer-grid';

    const makeEconomyDrawerBtn = (
      tab: 'market' | 'bag' | 'blueprints',
      iconId: 'coin' | 'bag' | 'blueprint',
      zhLabel: string,
      enLabel: string
    ): { btn: HTMLButtonElement; labelEl: HTMLSpanElement } => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'vm-btn vm-btn-shop vm-drawer-item';
      btn.dataset.hudAction = `open-${tab}`;
      const ic = document.createElement('span');
      ic.className = 'vm-btn-icon';
      ic.innerHTML = getPixelIconSvg(iconId, 'vm-icon-sm');
      const lbl = document.createElement('span');
      lbl.textContent = getLang() === 'zh' ? zhLabel : enLabel;
      btn.append(ic, lbl);
      btn.addEventListener('click', () => {
        this.setOpen(false);
        this.callbacks.onOpenEconomy?.(tab);
        btn.blur();
      });
      return { btn, labelEl: lbl };
    };

    const marketBtn = makeEconomyDrawerBtn('market', 'coin', '交易行', 'Market');
    const bagBtn = makeEconomyDrawerBtn('bag', 'bag', '道具袋', 'Item Bag');
    const blueprintsBtn = makeEconomyDrawerBtn('blueprints', 'blueprint', '蓝图', 'Blueprints');
    this.marketLabelEl = marketBtn.labelEl;
    this.bagLabelEl = bagBtn.labelEl;
    this.blueprintsLabelEl = blueprintsBtn.labelEl;

    launchGrid.append(
      this.arcadeBtnEl,
      this.playersBtnEl,
      this.homeBtnEl,
      this.mapBtnEl,
      this.shopBtnEl,
      marketBtn.btn,
      bagBtn.btn,
      blueprintsBtn.btn,
      this.avatarStudioBtnEl,
      this.aiBuildBtnEl,
      this.serverBtnEl
    );
    launchSection.append(this.drawerLaunchTitleEl, launchGrid);

    const settingsSection = document.createElement('div');
    settingsSection.className = 'vm-drawer-section';
    this.drawerSettingsTitleEl = document.createElement('div');
    this.drawerSettingsTitleEl.className = 'vm-drawer-section-title';
    this.drawerSettingsTitleEl.textContent = getLang() === 'zh' ? '快捷设置' : 'QUICK SETTINGS';
    const settingsGrid = document.createElement('div');
    settingsGrid.className = 'vm-drawer-settings';
    settingsGrid.append(
      this.muteBtnEl,
      this.weatherBtnEl,
      this.langBtnEl,
      this.gyroBtnEl,
      this.regroupBtnEl,
      this.keycapsToggleBtnEl,
      this.crosshairToggleBtnEl,
      this.perfToggleBtnEl,
      this.tutorialBtnEl,
      this.drawerPxBtnEl,
      this.drawerCamBtnEl
    );
    settingsSection.append(this.drawerSettingsTitleEl, settingsGrid);

    this.drawerEl.append(launchSection, settingsSection);
  }

  isOpen(): boolean {
    return this.open;
  }

  containsNode(node: Node): boolean {
    return this.drawerEl.contains(node) || this.toggleBtnEl.contains(node);
  }

  isCrosshairEnabled(): boolean {
    return this.crosshairEnabled;
  }

  setOpen(open: boolean): void {
    if (this.open === open) return;
    this.open = open;
    const state = open ? 'open' : 'closed';
    this.rootEl.dataset.drawer = state;
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.drawer = state;
    }
    this.drawerEl.classList.toggle('is-open', open);
    this.toggleBtnEl.classList.toggle('is-active', open);
    this.toggleBtnEl.setAttribute('aria-expanded', String(open));
    this.host.onOpenChanged(open);
    this.callbacks.onDrawerToggle?.(open);
  }

  setPerfToggleActive(active: boolean): void {
    this.perfToggleActive = Boolean(active);
    this.perfToggleBtnEl.classList.toggle('is-active', this.perfToggleActive);
    this.perfToggleBtnEl.setAttribute('aria-pressed', String(this.perfToggleActive));
  }

  setGyroActive(active: boolean): void {
    this.gyroBtnEl.classList.toggle('is-active', active);
    this.gyroBtnEl.setAttribute('aria-pressed', String(active));
  }

  setHomeActive(active: boolean): void {
    this.homeBtnEl.classList.toggle('is-active', active);
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.muteBtnEl.classList.toggle('is-muted', muted);
    const label = getLang() === 'zh' ? (muted ? '静音' : '音效') : muted ? 'MUTE' : 'SFX';
    this.muteBtnEl.innerHTML = `<span class="vm-btn-icon">${getPixelIconSvg(muted ? 'soundOff' : 'soundOn', 'vm-icon-xs')}</span><span class="vm-btn-text">${label}</span>`;
    this.muteBtnEl.setAttribute('aria-pressed', String(muted));
  }

  setWeather(weather: WeatherId): void {
    if (weather === this.currentWeather) return;
    this.currentWeather = weather;
    this.weatherBtnEl.dataset.weather = weather;
    this.weatherIconEl.innerHTML = getPixelIconSvg(WEATHER_ICON_MAP[weather]);
    this.weatherLabelEl.textContent = weatherName(weather);
  }

  setRegroupEnabled(enabled: boolean): void {
    if (this.hasOnlinePeers === enabled) return;
    this.hasOnlinePeers = enabled;
    this.regroupBtnEl.disabled = !enabled;
  }

  setConnectionCount(safeCount: number): void {
    this.onlineCount = safeCount;
    this.playersBadgeEl.textContent = String(safeCount);
    this.playersBtnEl.title = t('onlinePlayersTitle', { count: safeCount });
  }

  setIntruderBadge(count: number): void {
    const safe = Math.max(0, Math.floor(Number.isFinite(count) ? count : 0));
    if (safe === this.intruderBadgeCount) return;
    this.intruderBadgeCount = safe;
    const text = safe > 99 ? '99+' : String(safe);
    if (safe > 0) {
      this.mapBadgeEl.textContent = text;
      this.mapBadgeEl.classList.remove('is-hidden');
      this.mapBtnEl.classList.add('has-alert');
      this.drawerBadgeEl.textContent = text;
      this.drawerBadgeEl.classList.remove('is-hidden');
      this.toggleBtnEl.classList.add('has-alert');
    } else {
      this.mapBadgeEl.textContent = '';
      this.mapBadgeEl.classList.add('is-hidden');
      this.mapBtnEl.classList.remove('has-alert');
      this.drawerBadgeEl.textContent = '';
      this.drawerBadgeEl.classList.add('is-hidden');
      this.toggleBtnEl.classList.remove('has-alert');
    }
  }

  setBagBadge(saved: number, cap: number): void {
    if (cap > 0) {
      this.shopBagBadgeEl.textContent = `${saved}/${cap}`;
      this.shopBagBadgeEl.classList.remove('is-hidden');
    } else {
      this.shopBagBadgeEl.classList.add('is-hidden');
    }
  }

  setServerStatus(status: ServerConnStatus): void {
    this.serverDotEl.dataset.status = status;
  }

  setAccountLabel(label: string): void {
    this.serverBtnLabelEl.textContent = label;
  }

  syncPixelScaleUi(label: string, title: string, isRetro: boolean): void {
    this.drawerPxBtnEl.innerHTML = `<span class="vm-btn-icon">${getPixelIconSvg('sparkle', 'vm-icon-xs')}</span><span class="vm-btn-text">${label}</span>`;
    this.drawerPxBtnEl.title = title;
    this.drawerPxBtnEl.setAttribute('aria-label', title);
    this.drawerPxBtnEl.classList.toggle('is-retro', isRetro);
  }

  syncCameraUi(label: string, title: string): void {
    this.drawerCamLabelEl.textContent = label;
    this.drawerCamBtnEl.title = title;
  }

  applyLocale(): void {
    const isZh = getLang() === 'zh';
    this.langBtnEl.innerHTML = `<span class="vm-btn-icon">${getPixelIconSvg('globe', 'vm-icon-xs')}</span><span class="vm-btn-text">${t('langBtn')}</span>`;
    this.weatherLabelEl.textContent = weatherName(this.currentWeather);
    this.homeBtnEl.title = t('homeTitle');
    this.homeBtnLabelEl.textContent = t('homeTitle');
    this.drawerLaunchTitleEl.textContent = isZh ? '世界与功能' : 'WORLD & MODES';
    this.drawerSettingsTitleEl.textContent = isZh ? '快捷设置' : 'QUICK SETTINGS';
    this.toggleBtnEl.title = isZh ? '菜单与工具' : 'Menu & Tools';
    this.keycapsToggleBtnEl.innerHTML = `<span class="vm-btn-icon">${getPixelIconSvg('gear', 'vm-icon-xs')}</span><span class="vm-btn-text">${isZh ? '键位' : 'KEYS'}</span>`;
    this.keycapsToggleBtnEl.title = isZh ? '显示/隐藏键位提示' : 'Toggle Keycaps';
    this.perfToggleBtnEl.innerHTML = `<span class="vm-btn-icon">${getPixelIconSvg('bolt', 'vm-icon-xs')}</span><span class="vm-btn-text">${isZh ? '性能' : 'PERF'}</span>`;
    this.perfToggleBtnEl.title = isZh ? '显示/隐藏性能监控' : 'Toggle Perf Overlay';
    this.syncCrosshairToggleUi();
    this.tutorialLabelEl.textContent = t('tutorialBtn');
    this.tutorialBtnEl.title = t('tutorialBtnTitle');
    this.setMuted(this.muted);
    this.gyroBtnEl.innerHTML = `<span class="vm-btn-icon">${getPixelIconSvg('gyro', 'vm-icon-xs')}</span><span class="vm-btn-text">${isZh ? '体感' : 'GYRO'}</span>`;
    this.regroupBtnEl.innerHTML = `<span class="vm-btn-icon">${getPixelIconSvg('regroup', 'vm-icon-xs')}</span><span class="vm-btn-text">${isZh ? '归队' : 'PACK'}</span>`;
    this.shopBtnEl.title = t('shopBtnTitle');
    this.shopLabelEl.textContent = t('shopBtn');
    this.marketLabelEl.textContent = isZh ? '交易行' : 'Market';
    this.bagLabelEl.textContent = isZh ? '道具袋' : 'Item Bag';
    this.blueprintsLabelEl.textContent = isZh ? '蓝图' : 'Blueprints';
    this.mapBtnEl.title = t('worldMapBtnTitle');
    this.mapLabelEl.textContent = t('worldMapBtn');
    this.avatarStudioBtnEl.title = t('avatarStudioBtnTitle');
    this.avatarStudioLabelEl.textContent = t('avatarStudioBtn');
    this.aiBuildBtnEl.title = t('aiBuildBtnTitle');
    this.aiBuildLabelEl.textContent = t('aiBuildBtn');
    this.arcadeBtnEl.title = t('arcadeBtnTitle');
    this.arcadeBtnEl.setAttribute('aria-label', isZh ? '维多利亚娱乐城' : 'Victoria Arcade');
    this.arcadeLabelEl.textContent = t('arcadeBtn');
    this.arcadeSubEl.textContent = t('arcadeSub');
    this.playersLabelEl.textContent = isZh ? '在线玩家' : 'PLAYERS';
    this.playersBtnEl.title = t('onlinePlayersTitle', { count: this.onlineCount });
    this.serverBtnEl.title = t('serverModalTitle');
  }

  private loadCrosshairPreference(): boolean {
    try {
      return window.localStorage.getItem(CROSSHAIR_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  }

  private saveCrosshairPreference(): void {
    try {
      window.localStorage.setItem(CROSSHAIR_STORAGE_KEY, this.crosshairEnabled ? '1' : '0');
    } catch {
      // Ignore storage errors (private browsing / restricted storage)
    }
  }

  private syncCrosshairToggleUi(): void {
    const label = this.crosshairEnabled ? t('crosshairOnBtn') : t('crosshairOffBtn');
    const title = t('crosshairBtnTitle');
    this.crosshairToggleBtnEl.innerHTML = `<span class="vm-btn-icon">${getPixelIconSvg('ctl_aim', 'vm-icon-xs')}</span><span class="vm-btn-text">${label}</span>`;
    this.crosshairToggleBtnEl.title = title;
    this.crosshairToggleBtnEl.setAttribute('aria-label', `${title} (${label})`);
    this.crosshairToggleBtnEl.setAttribute('aria-pressed', String(this.crosshairEnabled));
    this.crosshairToggleBtnEl.classList.toggle('is-active', this.crosshairEnabled);
  }

  private toggleCrosshairVisibility(): void {
    this.crosshairEnabled = !this.crosshairEnabled;
    this.saveCrosshairPreference();
    this.host.onCrosshairChanged(this.crosshairEnabled);
    this.syncCrosshairToggleUi();
    this.host.showToast(
      this.crosshairEnabled ? t('crosshairOnToast') : t('crosshairOffToast'),
      this.crosshairEnabled ? 'cyan' : 'gold',
      'ctl_aim'
    );
  }
}
