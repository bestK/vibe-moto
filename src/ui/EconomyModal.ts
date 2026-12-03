import { ITEM_BY_ID, WEAPONS, type HeldItemSlot, type ItemType, type WeaponType } from '../game/types';
import {
  BIKE_MOD_SPECS,
  MAX_BIKE_MOD_LEVEL,
  UNLOCKABLE_WEAPONS,
  createDefaultGarageState,
  getNextModPrice,
  isWeaponUnlocked,
  type BikeModId,
  type BuildingIncomeSummary,
  type GarageState,
} from '../game/GarageSystem';
import { getBlockSwatchUrl, type BlockType } from '../game/VoxelWorld';
import { getLang, itemName, t, weaponName } from '../i18n';
import {
  BLOCK_CATALOG,
  createDefaultEconomyState,
  getBlockCatalogEntry,
  getShieldRemainingSeconds,
  type EconomyState,
  type MarketListing,
  type ServerBlueprint,
  type ServerClient,
} from '../net/ServerClient';
import { ITEM_ICON_MAP, WEAPON_ICON_MAP, getPixelIconSvg, type PixelIconId } from './PixelIcons';

export type EconomyTab = 'shop' | 'garage' | 'market' | 'bag' | 'blueprints';
type VisibleEconomyTab = 'shop' | 'market' | 'bag' | 'blueprints';
type ShopCategory = 'all' | 'weapons' | 'mods' | 'gear' | 'blocks';

interface ShopTileEntry {
  key: string;
  name: string;
  tag?: string;
  desc: string;
  statsHtml?: string;
  accent?: string;
  iconHtml?: string;
  imgSrc?: string;
  isBlock?: boolean;
  ctaLabel: string;
  ctaCoin?: boolean;
  ctaEquip?: boolean;
  ctaDisabled: boolean;
  onAction: () => void;
}

export interface BlueprintSelectionInfo {
  pos1: { gx: number; gy: number; gz: number } | null;
  pos2: { gx: number; gy: number; gz: number } | null;
  sizeX?: number;
  sizeY?: number;
  sizeZ?: number;
  blockCount?: number;
}

export interface EconomyModalCallbacks {
  onToggle?(open: boolean): void;
  onToast?(msg: string, accent?: 'gold' | 'cyan' | 'red'): void;
  onEconomyUpdated?(state: EconomyState): void;
  onBuyShopItem?(itemId: string, qty: number): Promise<void> | void;
  onShopPurchased?(kind: 'block' | 'bag' | 'shield' | 'teleport'): void;
  onUpgradeBikeMod?(modId: BikeModId): Promise<void> | void;
  onBuyOrEquipWeapon?(weaponId: WeaponType): Promise<void> | void;
  onClaimBuildingIncome?(): Promise<void> | void;
  onStashHeldItem?(heldIndex: number, item: ItemType): Promise<void> | void;
  onUseBagItem?(bagIndex: number, item: ItemType): Promise<boolean | void> | boolean | void;
  onSetBlueprintCornerA?(): void;
  onSetBlueprintCornerB?(): void;
  onClearBlueprintSelection?(): void;
  onSaveBlueprint?(name: string): Promise<void> | void;
  onRebuildBlueprint?(bp: ServerBlueprint): Promise<void> | void;
  onPreviewBlueprint?(bp: ServerBlueprint | null): void;
  onDeleteBlueprint?(id: string): Promise<void> | void;
}

function formatCountdown(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  const pad = (n: number): string => (n < 10 ? `0${n}` : `${n}`);
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(rem)}` : `${pad(mins)}:${pad(rem)}`;
}

export class EconomyModal {
  private readonly serverClient: ServerClient;
  private readonly cb: EconomyModalCallbacks;

  private readonly overlayEl: HTMLDivElement;
  private readonly titleIconEl: HTMLSpanElement;
  private readonly titleTextEl: HTMLSpanElement;
  private readonly coinPillEl: HTMLSpanElement;
  private readonly shieldPillEl: HTMLSpanElement;
  private readonly errorEl: HTMLDivElement;
  private readonly bodyEl: HTMLDivElement;

  private modalOpen = false;
  private activeTab: VisibleEconomyTab = 'shop';
  private shopCategory: ShopCategory = 'all';
  private busy = false;
  private state: EconomyState = createDefaultEconomyState();
  private garageState: GarageState = createDefaultGarageState();
  private equippedWeapon: WeaponType = 0;
  private buildingIncome: BuildingIncomeSummary | null = null;
  private heldItems: HeldItemSlot[] = [];
  private blueprints: ServerBlueprint[] = [];
  private selInfo: BlueprintSelectionInfo | null = null;
  private marketListings: MarketListing[] = [];
  private marketLoading = false;
  private countdownTimer: number | null = null;

  // Persistent form values across refreshes
  private sellBlockType = 3;
  private sellQty = 10;
  private sellPrice = 40;
  private bpNameDraft = '';

  private readonly onWindowKeyDown = (e: KeyboardEvent): void => {
    if (!this.modalOpen) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.close();
    }
  };

  constructor(
    container: HTMLElement,
    serverClient: ServerClient,
    callbacks: EconomyModalCallbacks = {}
  ) {
    this.serverClient = serverClient;
    this.cb = callbacks;

    this.overlayEl = document.createElement('div');
    this.overlayEl.className = 'vm-home-overlay vm-modal-wide';
    this.overlayEl.setAttribute('role', 'dialog');
    this.overlayEl.setAttribute('aria-modal', 'true');
    this.overlayEl.setAttribute('aria-label', 'World Shop, Market, Bag and Blueprints');

    const stopKey = (e: KeyboardEvent): void => {
      if (!this.modalOpen) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.close();
        return;
      }
      e.stopPropagation();
    };
    this.overlayEl.addEventListener('keydown', stopKey);
    this.overlayEl.addEventListener('keyup', (e: KeyboardEvent) => {
      if (this.modalOpen) e.stopPropagation();
    });
    this.overlayEl.addEventListener('keypress', (e: KeyboardEvent) => {
      if (this.modalOpen) e.stopPropagation();
    });
    this.overlayEl.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.target === this.overlayEl) this.close();
    });

    const card = document.createElement('div');
    card.className = 'vm-slab vm-home-card vm-modal-card--md vm-eco-modal-card';
    card.style.maxHeight = 'var(--vm-modal-max-h, calc(100dvh - 20px))';
    card.style.overflowY = 'auto';
    card.style.overflowX = 'hidden';
    card.addEventListener('pointerdown', (e: PointerEvent) => e.stopPropagation());

    // Header
    const head = document.createElement('div');
    head.className = 'vm-home-head';
    head.style.flexWrap = 'wrap';
    head.style.gap = '6px';
    head.style.flexShrink = '0';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'vm-home-title';
    this.titleIconEl = document.createElement('span');
    this.titleIconEl.className = 'vm-btn-icon';
    this.titleIconEl.innerHTML = getPixelIconSvg('shop');
    this.titleTextEl = document.createElement('span');
    this.titleTextEl.textContent = getLang() === 'zh' ? '商店' : 'SHOP';
    titleWrap.append(this.titleIconEl, this.titleTextEl);

    const statusWrap = document.createElement('div');
    statusWrap.className = 'vm-home-status';
    statusWrap.style.flexWrap = 'wrap';

    this.coinPillEl = document.createElement('span');
    this.coinPillEl.className = 'vm-coin-pill vm-home-room-pill vm-eco-pill';
    this.coinPillEl.style.color = 'var(--vm-gold)';

    this.shieldPillEl = document.createElement('span');
    this.shieldPillEl.className = 'vm-shield-pill vm-home-room-pill vm-eco-pill';
    this.shieldPillEl.style.color = 'var(--vm-cyan)';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'vm-home-btn vm-home-btn-resume vm-eco-close-btn';
    closeBtn.dataset.hudAction = 'close-modal';
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.style.minWidth = '36px';
    closeBtn.style.minHeight = '36px';
    closeBtn.style.height = '36px';
    closeBtn.style.padding = '0 10px';
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', () => this.close());

    statusWrap.append(this.coinPillEl, this.shieldPillEl, closeBtn);
    head.append(titleWrap, statusWrap);

    this.errorEl = document.createElement('div');
    this.errorEl.className = 'vm-home-error is-hidden';

    this.bodyEl = document.createElement('div');
    this.bodyEl.style.display = 'flex';
    this.bodyEl.style.flexDirection = 'column';
    this.bodyEl.style.gap = '10px';
    this.bodyEl.style.flex = '1 1 auto';
    this.bodyEl.style.minHeight = '0';
    this.bodyEl.style.minWidth = '0';

    card.append(head, this.errorEl, this.bodyEl);
    this.overlayEl.appendChild(card);
    container.appendChild(this.overlayEl);

    window.addEventListener('keydown', this.onWindowKeyDown, true);
  }

  open(initialTab: EconomyTab = 'shop'): void {
    if (initialTab === 'garage') {
      this.activeTab = 'shop';
      this.shopCategory = 'mods';
    } else {
      this.activeTab = initialTab;
    }
    if (!this.modalOpen) {
      this.modalOpen = true;
      this.overlayEl.classList.add('is-open');
      this.cb.onToggle?.(true);
      this.startCountdownTimer();
    }
    this.setError(null);
    this.updateHeaderPills();
    this.updateTabHighlight();
    this.renderActiveTab();

    if (this.activeTab === 'market') {
      void this.loadMarketListings();
    }
  }

  close(): void {
    if (!this.modalOpen) return;
    this.modalOpen = false;
    this.overlayEl.classList.remove('is-open');
    if (document.activeElement instanceof HTMLElement && this.overlayEl.contains(document.activeElement)) {
      document.activeElement.blur();
    }
    this.stopCountdownTimer();
    this.cb.onToggle?.(false);
  }

  isOpen(): boolean {
    return this.modalOpen;
  }

  refreshState(
    state: EconomyState,
    heldItems?: HeldItemSlot[],
    blueprints?: ServerBlueprint[],
    selInfo?: BlueprintSelectionInfo | null,
    garageState?: GarageState,
    equippedWeapon?: WeaponType,
    buildingIncome?: BuildingIncomeSummary | null
  ): void {
    this.state = state;
    if (heldItems !== undefined) this.heldItems = heldItems;
    if (blueprints !== undefined) this.blueprints = blueprints;
    if (selInfo !== undefined) this.selInfo = selInfo;
    if (garageState !== undefined) this.garageState = garageState;
    if (equippedWeapon !== undefined) this.equippedWeapon = equippedWeapon;
    if (buildingIncome !== undefined) this.buildingIncome = buildingIncome;
    this.updateHeaderPills();
    if (this.modalOpen) {
      this.renderActiveTab();
    }
  }

  setMarketListings(listings: MarketListing[]): void {
    this.marketListings = listings;
    if (this.modalOpen && this.activeTab === 'market') {
      this.renderActiveTab();
    }
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onWindowKeyDown, true);
    this.stopCountdownTimer();
    this.overlayEl.remove();
  }

  private switchTab(tab: VisibleEconomyTab): void {
    this.activeTab = tab;
    this.setError(null);
    this.updateTabHighlight();
    this.renderActiveTab();
    if (tab === 'market') {
      void this.loadMarketListings();
    }
  }

  private updateTabHighlight(): void {
    const zh = getLang() === 'zh';
    if (this.activeTab === 'shop') {
      this.titleIconEl.innerHTML = getPixelIconSvg('shop');
      this.titleTextEl.textContent = zh ? '商店' : 'SHOP';
    } else if (this.activeTab === 'market') {
      this.titleIconEl.innerHTML = getPixelIconSvg('coin');
      this.titleTextEl.textContent = zh ? '交易行' : 'MARKET';
    } else if (this.activeTab === 'bag') {
      this.titleIconEl.innerHTML = getPixelIconSvg('bag');
      this.titleTextEl.textContent = zh ? '道具袋' : 'ITEM BAG';
    } else {
      this.titleIconEl.innerHTML = getPixelIconSvg('blueprint');
      this.titleTextEl.textContent = zh ? '建筑蓝图' : 'BLUEPRINTS';
    }
  }

  private startCountdownTimer(): void {
    this.stopCountdownTimer();
    this.countdownTimer = window.setInterval(() => {
      this.updateHeaderPills();
    }, 1000);
  }

  private stopCountdownTimer(): void {
    if (this.countdownTimer !== null) {
      window.clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }
  }

  private setIconText(
    el: HTMLElement,
    iconId: PixelIconId,
    text: string,
    iconClass = 'vm-icon-sm',
    iconAfter = false
  ): void {
    el.textContent = '';
    const iconSpan = document.createElement('span');
    iconSpan.className = 'vm-btn-icon';
    iconSpan.innerHTML = getPixelIconSvg(iconId, iconClass);
    const txtSpan = document.createElement('span');
    txtSpan.textContent = text;
    if (iconAfter) {
      el.append(txtSpan, iconSpan);
    } else {
      el.append(iconSpan, txtSpan);
    }
  }

  private updateHeaderPills(): void {
    this.setIconText(this.coinPillEl, 'coin', String(this.state.coins), 'vm-icon-sm', false);
    const shieldRem = getShieldRemainingSeconds(this.state.shieldUntil);
    this.shieldPillEl.style.display = 'inline-flex';
    this.setIconText(
      this.shieldPillEl,
      'shield',
      shieldRem > 0 ? `剩余 ${formatCountdown(shieldRem)}` : '未防护',
      'vm-icon-sm',
      false
    );
  }

  private setError(msg: string | null): void {
    if (!msg) {
      this.errorEl.textContent = '';
      this.errorEl.classList.add('is-hidden');
      return;
    }
    this.errorEl.textContent = msg;
    this.errorEl.classList.remove('is-hidden');
  }

  private renderActiveTab(): void {
    this.bodyEl.textContent = '';
    if (this.activeTab === 'shop') {
      this.renderShopTab();
    } else if (this.activeTab === 'market') {
      this.renderMarketTab();
    } else if (this.activeTab === 'bag') {
      this.renderBagTab();
    } else {
      this.renderBlueprintsTab();
    }
  }

  // -------------------------------------------------------------------------
  // TAB 1: WORLD SHOP (Classic Compact Icon + Price Grid with Hover/Tap Detail Bar)
  // -------------------------------------------------------------------------
  private shopBuyQty: 1 | 5 = 1;
  private inspectedShopKey: string | null = null;
  private shopTileEls = new Map<string, HTMLButtonElement>();
  private shopEntryMap = new Map<string, ShopTileEntry>();
  private shopDetailEl: HTMLDivElement | null = null;

  private bindShopSlotInteractions(slot: HTMLButtonElement, entry: ShopTileEntry): void {
    this.shopEntryMap.set(entry.key, entry);
    this.shopTileEls.set(entry.key, slot);
    if (this.inspectedShopKey === entry.key) {
      slot.classList.add('is-selected');
    }
    slot.addEventListener('pointerenter', (e: PointerEvent) => {
      if (e.pointerType === 'mouse') {
        this.inspectShopItem(entry.key);
      }
    });
    slot.addEventListener('click', () => {
      this.inspectShopItem(entry.key);
    });
  }

  private inspectShopItem(key: string | null): void {
    this.inspectedShopKey = key;
    for (const [k, el] of this.shopTileEls) {
      el.classList.toggle('is-selected', key !== null && k === key);
    }
    this.renderShopDetailBar();
  }

  private renderShopDetailBar(): void {
    const bar = this.shopDetailEl;
    if (!bar) return;
    const entry = this.inspectedShopKey ? this.shopEntryMap.get(this.inspectedShopKey) : undefined;
    if (!entry) {
      bar.classList.add('is-hidden');
      bar.textContent = '';
      return;
    }

    const zh = getLang() === 'zh';
    bar.classList.remove('is-hidden');
    bar.textContent = '';

    const main = document.createElement('div');
    main.className = 'vm-shop-detail-main';

    const iconBox = document.createElement('div');
    iconBox.className = 'vm-shop-detail-icon';
    if (entry.accent) {
      iconBox.style.setProperty('--mod-accent', entry.accent);
    }
    if (entry.imgSrc) {
      const img = document.createElement('img');
      img.src = entry.imgSrc;
      img.alt = entry.name;
      iconBox.appendChild(img);
    } else if (entry.iconHtml) {
      iconBox.innerHTML = entry.iconHtml;
    }

    const info = document.createElement('div');
    info.className = 'vm-shop-detail-info';

    const head = document.createElement('div');
    head.className = 'vm-shop-detail-head';
    const nameEl = document.createElement('span');
    nameEl.className = 'vm-shop-detail-name';
    nameEl.textContent = entry.name;
    head.appendChild(nameEl);

    if (entry.tag) {
      const tagEl = document.createElement('span');
      tagEl.className = 'vm-shop-detail-tag';
      tagEl.textContent = entry.tag;
      head.appendChild(tagEl);
    }

    const descEl = document.createElement('div');
    descEl.className = 'vm-shop-detail-desc';
    descEl.textContent = entry.desc;

    info.append(head, descEl);

    if (entry.statsHtml) {
      const statsEl = document.createElement('div');
      statsEl.className = 'vm-shop-detail-stats';
      statsEl.innerHTML = entry.statsHtml;
      info.appendChild(statsEl);
    }

    main.append(iconBox, info);

    const actions = document.createElement('div');
    actions.className = 'vm-shop-detail-actions';

    if (entry.isBlock) {
      const qtyToggle = document.createElement('div');
      qtyToggle.className = 'vm-shop-qty-toggle';
      for (const q of [1, 5] as const) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = this.shopBuyQty === q ? 'vm-shop-qty-btn is-active' : 'vm-shop-qty-btn';
        b.textContent = `×${q}`;
        b.addEventListener('click', () => {
          this.shopBuyQty = q;
          this.renderActiveTab();
        });
        qtyToggle.appendChild(b);
      }
      actions.appendChild(qtyToggle);
    }

    const ctaBtn = document.createElement('button');
    ctaBtn.type = 'button';
    ctaBtn.className = `vm-shop-detail-cta${entry.ctaEquip ? ' is-equip' : ''}`;
    ctaBtn.disabled = entry.ctaDisabled;
    if (entry.ctaCoin) {
      this.setIconText(ctaBtn, 'coin', entry.ctaLabel, 'vm-icon-xs', false);
    } else {
      ctaBtn.textContent = entry.ctaLabel;
    }
    ctaBtn.addEventListener('click', () => {
      entry.onAction();
    });

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'vm-shop-detail-close';
    closeBtn.setAttribute('aria-label', zh ? '收起介绍' : 'Hide details');
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', () => {
      this.inspectShopItem(null);
    });

    actions.append(ctaBtn, closeBtn);
    bar.append(main, actions);
  }

  private renderShopTab(): void {
    const zh = getLang() === 'zh';
    this.shopTileEls.clear();
    this.shopEntryMap.clear();

    // Single-level category segmented bar: All | Weapons | Mods | Gear | Materials
    const catBar = document.createElement('div');
    catBar.className = 'vm-eco-tabs';
    catBar.style.display = 'grid';
    catBar.style.gridTemplateColumns = 'repeat(5, minmax(0, 1fr))';
    catBar.style.gap = '4px';
    catBar.style.width = '100%';
    catBar.style.flexShrink = '0';

    const categories: readonly { id: ShopCategory; zh: string; en: string }[] = [
      { id: 'all', zh: '全部', en: 'ALL' },
      { id: 'weapons', zh: '武器', en: 'WEAPONS' },
      { id: 'mods', zh: '改装', en: 'MODS' },
      { id: 'gear', zh: '装备', en: 'GEAR' },
      { id: 'blocks', zh: '材料', en: 'BLOCKS' },
    ];
    for (const cat of categories) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = this.shopCategory === cat.id ? 'is-active' : '';
      btn.dataset.shopCategory = cat.id;
      btn.style.minHeight = '32px';
      btn.style.padding = '0 6px';
      btn.textContent = zh ? cat.zh : cat.en;
      btn.addEventListener('click', () => {
        if (this.shopCategory === cat.id) return;
        this.shopCategory = cat.id;
        this.renderActiveTab();
      });
      catBar.appendChild(btn);
    }
    this.bodyEl.appendChild(catBar);

    const showAll = this.shopCategory === 'all';
    if (showAll || this.shopCategory === 'weapons') {
      this.renderWeaponsSection(zh);
    }
    if (showAll || this.shopCategory === 'mods') {
      this.renderModsSection(zh);
    }
    if (showAll || this.shopCategory === 'gear') {
      this.renderGearSection(zh);
    }
    if (showAll || this.shopCategory === 'blocks') {
      this.renderBlocksSection(zh);
    }

    if (this.inspectedShopKey && !this.shopEntryMap.has(this.inspectedShopKey)) {
      this.inspectedShopKey = null;
    }

    // Sticky detail inspector bar (appears on hover or tap)
    this.shopDetailEl = document.createElement('div');
    this.shopDetailEl.className = 'vm-shop-detail-bar is-hidden';
    this.bodyEl.appendChild(this.shopDetailEl);
    this.renderShopDetailBar();
  }

  private renderWeaponsSection(zh: boolean): void {
    const wepTitle = document.createElement('div');
    wepTitle.className = 'vm-shop-sec-title is-gold';
    wepTitle.textContent = zh ? '武器' : 'WEAPONS';
    this.bodyEl.appendChild(wepTitle);

    const wepGrid = document.createElement('div');
    wepGrid.className = 'vm-shop-slot-grid';

    for (const meta of UNLOCKABLE_WEAPONS) {
      const spec = WEAPONS[meta.id];
      const unlocked = isWeaponUnlocked(this.garageState, meta.id);
      const equipped = this.equippedWeapon === meta.id;
      const cantAfford = !unlocked && this.state.coins < meta.price;
      const name = weaponName(meta.id);
      const iconHtml = getPixelIconSvg(WEAPON_ICON_MAP[meta.id], 'vm-icon-md');

      const slot = document.createElement('button');
      slot.type = 'button';
      slot.className = `vm-shop-slot is-weapon${equipped ? ' is-equipped' : unlocked ? ' is-unlocked' : cantAfford ? ' is-locked' : ''}`;
      slot.style.setProperty('--mod-accent', meta.accent);
      slot.dataset.garageWeapon = String(meta.id);

      if (equipped || unlocked) {
        const badge = document.createElement('span');
        badge.className = 'vm-shop-slot-badge';
        badge.textContent = equipped ? (zh ? '已装备' : 'ON') : zh ? '已拥有' : 'OWNED';
        slot.appendChild(badge);
      }

      const iconBox = document.createElement('div');
      iconBox.className = 'vm-shop-slot-icon';
      iconBox.innerHTML = iconHtml;

      const nameEl = document.createElement('div');
      nameEl.className = 'vm-shop-slot-name';
      nameEl.textContent = name;

      const priceEl = document.createElement('div');
      priceEl.className = 'vm-shop-slot-price';
      if (equipped) {
        priceEl.textContent = zh ? '已装备' : 'ON';
      } else if (unlocked) {
        priceEl.textContent = zh ? '装备' : 'EQUIP';
      } else {
        this.setIconText(priceEl, 'coin', String(meta.price), 'vm-icon-xs', false);
      }

      slot.append(iconBox, nameEl, priceEl);

      this.bindShopSlotInteractions(slot, {
        key: `weapon:${meta.id}`,
        name,
        tag: zh ? meta.zhTag : meta.enTag,
        desc: zh ? meta.zhDesc : meta.enDesc,
        statsHtml:
          `<span>${zh ? '伤' : 'DMG'} <b>${spec.damage}</b></span>` +
          `<span>${zh ? '距' : 'RNG'} <b>${spec.reach.toFixed(1)}m</b></span>` +
          `<span>${zh ? '退' : 'KB'} <b>${spec.knockback}</b></span>` +
          `<span>${zh ? '冷' : 'CD'} <b>${spec.cooldown.toFixed(2)}s</b></span>`,
        accent: meta.accent,
        iconHtml,
        ctaLabel: equipped
          ? zh
            ? '已装备'
            : 'EQUIPPED'
          : unlocked
            ? zh
              ? '立即装备'
              : 'EQUIP NOW'
            : `${zh ? '解锁' : 'UNLOCK'} · ${meta.price}`,
        ctaCoin: !unlocked,
        ctaEquip: unlocked && !equipped,
        ctaDisabled: this.busy || equipped || cantAfford,
        onAction: () => {
          void this.cb.onBuyOrEquipWeapon?.(meta.id);
        },
      });

      wepGrid.appendChild(slot);
    }
    this.bodyEl.appendChild(wepGrid);
  }

  private renderModsSection(zh: boolean): void {
    const modTitle = document.createElement('div');
    modTitle.className = 'vm-shop-sec-title is-cyan';
    modTitle.textContent = zh ? '改装' : 'MODS';
    this.bodyEl.appendChild(modTitle);

    const modGrid = document.createElement('div');
    modGrid.className = 'vm-shop-slot-grid';

    for (const spec of BIKE_MOD_SPECS) {
      const lv = this.garageState.mods[spec.id] ?? 0;
      const nextPrice = getNextModPrice(this.garageState, spec.id);
      const maxed = nextPrice === null;
      const cantAfford = !maxed && this.state.coins < nextPrice;
      const name = zh ? spec.zhName : spec.enName;
      const iconHtml = getPixelIconSvg(spec.icon, 'vm-icon-md');

      const slot = document.createElement('button');
      slot.type = 'button';
      slot.className = `vm-shop-slot is-mod${maxed ? ' is-maxed' : cantAfford ? ' is-locked' : ''}`;
      slot.style.setProperty('--mod-accent', spec.accent);
      slot.dataset.garageMod = spec.id;

      const badge = document.createElement('span');
      badge.className = 'vm-shop-slot-badge';
      badge.textContent = maxed ? 'MAX' : `LV.${lv}/${MAX_BIKE_MOD_LEVEL}`;

      const iconBox = document.createElement('div');
      iconBox.className = 'vm-shop-slot-icon';
      iconBox.innerHTML = iconHtml;

      const nameEl = document.createElement('div');
      nameEl.className = 'vm-shop-slot-name';
      nameEl.textContent = name;

      const priceEl = document.createElement('div');
      priceEl.className = 'vm-shop-slot-price';
      if (maxed) {
        priceEl.textContent = zh ? '已满' : 'MAX';
      } else {
        this.setIconText(priceEl, 'coin', String(nextPrice), 'vm-icon-xs', false);
      }

      slot.append(badge, iconBox, nameEl, priceEl);

      this.bindShopSlotInteractions(slot, {
        key: `mod:${spec.id}`,
        name,
        tag: `LV.${lv}/${MAX_BIKE_MOD_LEVEL}`,
        desc: zh ? `${spec.zhDesc}（永久生效）` : `${spec.enDesc} (Permanent)`,
        accent: spec.accent,
        iconHtml,
        ctaLabel: maxed ? (zh ? '已满级' : 'MAXED') : `${zh ? '升级' : 'UPGRADE'} · ${nextPrice}`,
        ctaCoin: !maxed,
        ctaDisabled: this.busy || maxed || cantAfford,
        onAction: () => {
          void this.cb.onUpgradeBikeMod?.(spec.id);
        },
      });

      modGrid.appendChild(slot);
    }
    this.bodyEl.appendChild(modGrid);
  }

  private renderGearSection(zh: boolean): void {
    const gearItems = this.state.shop.filter(
      (i) => i.kind === 'bag' || i.kind === 'shield' || i.kind === 'teleport'
    );
    if (gearItems.length === 0) return;

    const secTitle = document.createElement('div');
    secTitle.className = 'vm-shop-sec-title is-cyan';
    secTitle.textContent = zh ? '装备' : 'GEAR';
    this.bodyEl.appendChild(secTitle);

    const gearGrid = document.createElement('div');
    gearGrid.className = 'vm-shop-slot-grid is-gear';

    for (const item of gearItems) {
      const bagMaxed = item.kind === 'bag' && this.state.bagCapacity >= 12;
      const tpMaxed = item.kind === 'teleport' && (this.state.teleportCards ?? 0) >= 50;
      const maxed = bagMaxed || tpMaxed;
      const cantAfford = this.state.coins < item.price;

      const slot = document.createElement('button');
      slot.type = 'button';
      slot.className = `vm-shop-slot is-${item.kind}${maxed ? ' is-maxed' : cantAfford ? ' is-locked' : ''}`;

      let badgeText = '';
      let iconHtml = '';
      let shortTitle = item.zhName;
      let desc = '';
      if (item.kind === 'bag') {
        badgeText = `${this.state.bagCapacity}/12`;
        iconHtml = getPixelIconSvg('bag');
        shortTitle = zh ? '道具袋 +3' : 'Bag +3';
        desc = zh ? '扩充 3 格道具袋容量，永久保存赛道拾取的道具' : 'Add +3 permanent item bag slots';
      } else if (item.kind === 'teleport') {
        badgeText = zh ? `拥有 ${this.state.teleportCards ?? 0}` : `Owned ${this.state.teleportCards ?? 0}`;
        iconHtml = getPixelIconSvg('teleport');
        shortTitle = (item.qty ?? 1) > 1 ? `传送卡 ×${item.qty}` : '传送卡';
        desc = zh ? '在大地图直接传送至入侵者实时位置' : 'Teleport directly to an intruder on the world map';
      } else {
        const mins = Math.round((item.durationSec ?? 600) / 60);
        badgeText = `+${mins}分`;
        iconHtml = getPixelIconSvg('shield');
        shortTitle = zh ? '防护盾' : 'Shield';
        desc = zh
          ? `为建筑开启 ${mins} 分钟防护盾，防止被他人破坏，时长可叠加`
          : `Protect your buildings for +${mins} min (stackable)`;
      }

      const badge = document.createElement('span');
      badge.className = 'vm-shop-slot-badge';
      badge.textContent = badgeText;

      const iconBox = document.createElement('div');
      iconBox.className = 'vm-shop-slot-icon';
      iconBox.innerHTML = iconHtml;

      const nameEl = document.createElement('div');
      nameEl.className = 'vm-shop-slot-name';
      nameEl.textContent = shortTitle;

      const priceEl = document.createElement('div');
      priceEl.className = 'vm-shop-slot-price';
      if (maxed) {
        priceEl.textContent = zh ? '已满' : 'MAX';
      } else {
        this.setIconText(priceEl, 'coin', String(item.price), 'vm-icon-xs', false);
      }

      slot.append(badge, iconBox, nameEl, priceEl);

      this.bindShopSlotInteractions(slot, {
        key: `gear:${item.id}`,
        name: shortTitle,
        tag: badgeText,
        desc,
        iconHtml,
        ctaLabel: maxed ? (zh ? '已满' : 'MAX') : `${zh ? '购买' : 'BUY'} · ${item.price}`,
        ctaCoin: !maxed,
        ctaDisabled: this.busy || maxed || cantAfford,
        onAction: () => {
          void this.handleBuyShop(item.id, 1, item.kind);
        },
      });

      gearGrid.appendChild(slot);
    }
    this.bodyEl.appendChild(gearGrid);
  }

  private renderBlocksSection(zh: boolean): void {
    const headerRow = document.createElement('div');
    headerRow.style.display = 'flex';
    headerRow.style.alignItems = 'center';
    headerRow.style.justifyContent = 'space-between';
    headerRow.style.gap = '8px';

    const matTitle = document.createElement('div');
    matTitle.className = 'vm-shop-sec-title is-gold';
    matTitle.style.margin = '0';
    matTitle.textContent = zh ? '材料' : 'MATERIALS';

    const qtyToggle = document.createElement('div');
    qtyToggle.className = 'vm-shop-qty-toggle';
    for (const q of [1, 5] as const) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = this.shopBuyQty === q ? 'vm-shop-qty-btn is-active' : 'vm-shop-qty-btn';
      b.textContent = `×${q}`;
      b.addEventListener('click', () => {
        this.shopBuyQty = q;
        this.renderActiveTab();
      });
      qtyToggle.appendChild(b);
    }

    headerRow.append(matTitle, qtyToggle);
    this.bodyEl.appendChild(headerRow);

    const blockGrid = document.createElement('div');
    blockGrid.className = 'vm-shop-slot-grid';

    const blockShop = this.state.shop.filter((i) => i.kind === 'block');
    for (const item of blockShop) {
      const bId = (item.blockType ?? 1) as BlockType;
      const catalog = getBlockCatalogEntry(bId);
      const cur = this.state.inventory[bId] ?? 0;
      const cap = this.state.caps[bId] ?? 99;
      const remSpace = Math.max(0, cap - cur);
      const full = remSpace <= 0;
      const buyQty = full ? 1 : Math.min(this.shopBuyQty, remSpace);
      const totalCost = item.price * buyQty;
      const cantAfford = this.state.coins < totalCost;
      const swatchUrl = getBlockSwatchUrl(bId);

      const slot = document.createElement('button');
      slot.type = 'button';
      slot.className = `vm-shop-slot is-block${full ? ' is-maxed' : cantAfford ? ' is-locked' : ''}`;

      const badge = document.createElement('span');
      badge.className = 'vm-shop-slot-badge';
      badge.textContent = `${cur}/${cap}`;

      const iconBox = document.createElement('div');
      iconBox.className = 'vm-shop-slot-icon';
      const img = document.createElement('img');
      img.className = 'vm-shop-block-img';
      img.src = swatchUrl;
      img.alt = catalog.zhName;
      iconBox.appendChild(img);

      const nameEl = document.createElement('div');
      nameEl.className = 'vm-shop-slot-name';
      nameEl.textContent = catalog.zhName;

      const priceEl = document.createElement('div');
      priceEl.className = 'vm-shop-slot-price';
      if (full) {
        priceEl.textContent = zh ? '已满' : 'MAX';
      } else {
        this.setIconText(
          priceEl,
          'coin',
          buyQty > 1 ? `×${buyQty} · ${totalCost}` : String(totalCost),
          'vm-icon-xs',
          false
        );
      }

      slot.append(badge, iconBox, nameEl, priceEl);

      this.bindShopSlotInteractions(slot, {
        key: `block:${item.id}`,
        name: catalog.zhName,
        tag: `${cur}/${cap}`,
        desc: zh
          ? `建筑方块 #${bId} · 单价 ${item.price} 金币（下车建造使用）`
          : `Building block #${bId} · ${item.price} coins each`,
        imgSrc: swatchUrl,
        isBlock: true,
        ctaLabel: full
          ? zh
            ? '库存已满'
            : 'FULL'
          : buyQty > 1
            ? `${zh ? '购买' : 'BUY'} ×${buyQty} · ${totalCost}`
            : `${zh ? '购买' : 'BUY'} · ${totalCost}`,
        ctaCoin: !full,
        ctaDisabled: this.busy || full || cantAfford,
        onAction: () => {
          void this.handleBuyShop(item.id, buyQty, 'block');
        },
      });

      blockGrid.appendChild(slot);
    }

    this.bodyEl.appendChild(blockGrid);
  }

  // -------------------------------------------------------------------------
  // TAB 2: PLAYER MARKETPLACE
  // -------------------------------------------------------------------------
  private renderMarketTab(): void {
    const authed = this.serverClient.isAuthenticated();
    const myAccountId = this.serverClient.getAccount()?.id ?? '';

    // Sell form
    const sellBox = document.createElement('div');
    sellBox.className = 'vm-home-lobby';

    const sellHead = document.createElement('div');
    sellHead.className = 'vm-home-lobby-head';
    const sellTitle = document.createElement('span');
    sellTitle.style.fontSize = '12px';
    sellTitle.style.fontWeight = '700';
    sellTitle.style.color = 'var(--vm-gold)';
    sellTitle.textContent = '挂售我的材料';

    const refreshBtn = document.createElement('button');
    refreshBtn.type = 'button';
    refreshBtn.className = 'vm-home-recent-chip';
    refreshBtn.textContent = this.marketLoading ? '刷新中...' : '刷新挂单';
    refreshBtn.disabled = this.marketLoading;
    refreshBtn.addEventListener('click', () => {
      void this.loadMarketListings();
    });
    sellHead.append(sellTitle, refreshBtn);

    const formRow = document.createElement('div');
    formRow.style.display = 'flex';
    formRow.style.flexWrap = 'wrap';
    formRow.style.gap = '6px';
    formRow.style.minWidth = '0';

    const matSelect = document.createElement('select');
    matSelect.className = 'vm-home-input';
    matSelect.style.flex = '2 1 150px';
    matSelect.style.minWidth = '0';
    for (const blk of BLOCK_CATALOG) {
      const opt = document.createElement('option');
      opt.value = String(blk.id);
      const stock = this.state.inventory[blk.id] ?? 0;
      opt.textContent = `#${blk.id} ${blk.zhName} (库存 ${stock})`;
      if (blk.id === this.sellBlockType) opt.selected = true;
      matSelect.appendChild(opt);
    }
    matSelect.addEventListener('change', () => {
      this.sellBlockType = Number(matSelect.value) || 1;
    });

    const qtyInput = document.createElement('input');
    qtyInput.type = 'number';
    qtyInput.className = 'vm-home-input';
    qtyInput.style.flex = '1 1 68px';
    qtyInput.style.minWidth = '60px';
    qtyInput.min = '1';
    qtyInput.max = '99';
    qtyInput.value = String(this.sellQty);
    qtyInput.placeholder = '数量';
    qtyInput.addEventListener('input', () => {
      this.sellQty = Math.max(1, Math.floor(Number(qtyInput.value) || 1));
    });

    const priceInput = document.createElement('input');
    priceInput.type = 'number';
    priceInput.className = 'vm-home-input';
    priceInput.style.flex = '1 1 76px';
    priceInput.style.minWidth = '68px';
    priceInput.min = '1';
    priceInput.max = '99999';
    priceInput.value = String(this.sellPrice);
    priceInput.placeholder = '总价 (金币)';
    priceInput.addEventListener('input', () => {
      this.sellPrice = Math.max(1, Math.floor(Number(priceInput.value) || 1));
    });

    const listBtn = document.createElement('button');
    listBtn.type = 'button';
    listBtn.className = 'vm-home-btn vm-home-btn-primary';
    listBtn.style.flex = '1 0 auto';
    listBtn.textContent = '上架挂售';
    listBtn.disabled = this.busy || !authed;
    listBtn.addEventListener('click', () => {
      void this.handleCreateListing(this.sellBlockType, this.sellQty, this.sellPrice);
    });

    formRow.append(matSelect, qtyInput, priceInput, listBtn);
    sellBox.append(sellHead, formRow);

    if (!authed) {
      const hint = document.createElement('div');
      hint.style.fontSize = '10px';
      hint.style.color = 'var(--vm-dim)';
      hint.textContent = '提示：游客可浏览交易行；登录游戏账号后即可上架挂售或购买其他玩家的材料。';
      sellBox.appendChild(hint);
    }
    this.bodyEl.appendChild(sellBox);

    // Listings list
    const listWrap = document.createElement('div');
    listWrap.style.display = 'flex';
    listWrap.style.flexDirection = 'column';
    listWrap.style.gap = '6px';

    if (this.marketListings.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'vm-home-lobby-empty';
      empty.textContent = this.marketLoading
        ? '正在加载玩家交易行...'
        : '当前暂无玩家挂单，快成为第一个卖家吧！';
      listWrap.appendChild(empty);
    } else {
      for (const item of this.marketListings) {
        const blk = getBlockCatalogEntry(item.blockType);
        const isMine = Boolean(myAccountId && item.sellerId === myAccountId);

        const row = document.createElement('div');
        row.className = 'vm-eco-card vm-home-lobby';
        row.style.flexDirection = 'row';
        row.style.flexWrap = 'wrap';
        row.style.alignItems = 'center';
        row.style.justifyContent = 'space-between';
        row.style.gap = '8px';

        const left = document.createElement('div');
        left.style.display = 'flex';
        left.style.alignItems = 'center';
        left.style.gap = '8px';

        const swatch = document.createElement('span');
        swatch.style.width = '16px';
        swatch.style.height = '16px';
        swatch.style.display = 'inline-block';
        swatch.style.background = blk.colorHex;
        swatch.style.border = '2px solid rgba(255,255,255,0.4)';

        const info = document.createElement('div');
        const mainLine = document.createElement('div');
        mainLine.style.fontSize = '12px';
        mainLine.style.fontWeight = '700';
        mainLine.textContent = `${blk.zhName} × ${item.qty}`;

        const subLine = document.createElement('div');
        subLine.style.fontSize = '10px';
        subLine.style.color = 'var(--vm-dim)';
        subLine.textContent = `卖家：${item.sellerName}${isMine ? ' (我的挂单)' : ''}`;

        info.append(mainLine, subLine);
        left.append(swatch, info);

        const right = document.createElement('div');
        right.style.display = 'flex';
        right.style.alignItems = 'center';
        right.style.gap = '8px';

        const priceTag = document.createElement('span');
        priceTag.className = 'vm-eco-price-tag';
        priceTag.style.fontSize = '12px';
        priceTag.style.fontWeight = '700';
        priceTag.style.color = 'var(--vm-gold)';
        this.setIconText(priceTag, 'coin', String(item.priceCoins), 'vm-icon-sm', false);

        const actionBtn = document.createElement('button');
        actionBtn.type = 'button';
        actionBtn.className = isMine
          ? 'vm-home-btn vm-home-btn-resume'
          : 'vm-home-btn vm-home-btn-public';
        actionBtn.style.height = '28px';
        actionBtn.disabled = this.busy || !authed || (!isMine && this.state.coins < item.priceCoins);
        actionBtn.textContent = isMine ? '取消下架' : '购买';
        actionBtn.addEventListener('click', () => {
          if (isMine) {
            void this.handleCancelListing(item.id);
          } else {
            void this.handleBuyListing(item.id);
          }
        });

        right.append(priceTag, actionBtn);
        row.append(left, right);
        listWrap.appendChild(row);
      }
    }

    this.bodyEl.appendChild(listWrap);
  }

  // -------------------------------------------------------------------------
  // TAB 3: PERMANENT ITEM ROAD BAG
  // -------------------------------------------------------------------------
  private renderBagTab(): void {
    const cap = this.state.bagCapacity;
    const used = this.state.savedItems.length;

    const headBox = document.createElement('div');
    headBox.className = 'vm-home-lobby';
    headBox.style.flexDirection = 'row';
    headBox.style.justifyContent = 'space-between';
    headBox.style.alignItems = 'center';
    headBox.style.flexWrap = 'wrap';

    const capText = document.createElement('div');
    capText.style.fontSize = '12px';
    capText.style.fontWeight = '700';
    capText.style.color = 'var(--vm-cyan)';
    capText.textContent = `容量：${used}/${cap} 格（永久保存赛道道具）`;

    const upgradeBtn = document.createElement('button');
    upgradeBtn.type = 'button';
    upgradeBtn.className = 'vm-home-btn vm-home-btn-primary';
    upgradeBtn.style.height = '28px';
    upgradeBtn.textContent = cap >= 12 ? '已满级' : '去商店扩容 (+3格)';
    upgradeBtn.disabled = cap >= 12;
    upgradeBtn.addEventListener('click', () => this.switchTab('shop'));

    headBox.append(capText, upgradeBtn);
    this.bodyEl.appendChild(headBox);

    // Currently held highway items -> Stash into permanent bag
    const heldBox = document.createElement('div');
    heldBox.className = 'vm-home-lobby';

    const heldTitle = document.createElement('div');
    heldTitle.style.fontSize = '11px';
    heldTitle.style.fontWeight = '700';
    heldTitle.style.color = 'var(--vm-gold)';
    heldTitle.textContent = '当前手持赛道道具（可存入道具袋永久保留）';
    heldBox.appendChild(heldTitle);

    if (this.heldItems.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'vm-home-lobby-empty';
      empty.textContent = '当前未持有赛道道具（在公路拾取道具箱后可按 T 或在此存入）';
      heldBox.appendChild(empty);
    } else {
      const rowWrap = document.createElement('div');
      rowWrap.style.display = 'flex';
      rowWrap.style.flexWrap = 'wrap';
      rowWrap.style.gap = '6px';

      this.heldItems.forEach((slot, idx) => {
        const spec = ITEM_BY_ID[slot.type];
        const card = document.createElement('div');
        card.className = 'vm-eco-card';
        card.style.display = 'inline-flex';
        card.style.alignItems = 'center';
        card.style.gap = '8px';
        card.style.padding = '6px 8px';
        card.style.background = 'var(--vm-bg-deep)';
        card.style.border = `2px solid ${spec.color}`;

        const iconEl = document.createElement('span');
        iconEl.className = 'vm-btn-icon';
        iconEl.innerHTML = getPixelIconSvg(ITEM_ICON_MAP[slot.type]);

        const label = document.createElement('span');
        label.style.fontSize = '11px';
        label.style.fontWeight = '700';
        label.textContent = itemName(slot.type);

        const stashBtn = document.createElement('button');
        stashBtn.type = 'button';
        stashBtn.className = 'vm-home-btn vm-home-btn-public';
        stashBtn.style.height = '24px';
        stashBtn.style.padding = '0 8px';
        stashBtn.disabled = this.busy || cap <= 0 || used >= cap;
        stashBtn.textContent = cap <= 0 ? '需先买袋' : used >= cap ? '已满' : '存入袋中';
        stashBtn.addEventListener('click', () => {
          void this.handleStashHeldItem(idx, slot.type);
        });

        card.append(iconEl, label, stashBtn);
        rowWrap.appendChild(card);
      });
      heldBox.appendChild(rowWrap);
    }
    this.bodyEl.appendChild(heldBox);

    // Permanently saved items in bag
    const savedTitle = document.createElement('div');
    savedTitle.style.fontSize = '11px';
    savedTitle.style.fontWeight = '700';
    savedTitle.style.color = 'var(--vm-green)';
    savedTitle.textContent =
      '已永久保存的道具（取出到主画面道具栏按 R 释放，或在游戏内按 I 悬浮直放）';
    this.bodyEl.appendChild(savedTitle);

    if (this.state.savedItems.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'vm-home-lobby-empty';
      empty.textContent =
        cap <= 0
          ? '你还未解锁道具袋，前往「世界商店」购买即可永久存储赛道道具！'
          : '道具袋为空，拾取赛道道具后即可存入';
      this.bodyEl.appendChild(empty);
    } else {
      const heldFull = this.heldItems.length >= 3;
      const grid = document.createElement('div');
      grid.className = 'vm-eco-grid';
      grid.style.display = 'grid';
      grid.style.gridTemplateColumns = 'repeat(auto-fill, minmax(175px, 1fr))';
      grid.style.gap = '8px';

      this.state.savedItems.forEach((itemType, idx) => {
        const spec = ITEM_BY_ID[itemType];
        const card = document.createElement('div');
        card.className = 'vm-eco-card vm-home-lobby';
        card.style.borderColor = spec.color;

        const top = document.createElement('div');
        top.style.display = 'flex';
        top.style.alignItems = 'center';
        top.style.gap = '6px';

        const iconEl = document.createElement('span');
        iconEl.className = 'vm-btn-icon';
        iconEl.innerHTML = getPixelIconSvg(ITEM_ICON_MAP[itemType]);

        const nameEl = document.createElement('span');
        nameEl.style.fontSize = '12px';
        nameEl.style.fontWeight = '700';
        nameEl.textContent = itemName(itemType);

        top.append(iconEl, nameEl);

        const useBtn = document.createElement('button');
        useBtn.type = 'button';
        useBtn.className = 'vm-home-btn vm-home-btn-primary';
        useBtn.style.height = '28px';
        useBtn.disabled = this.busy || heldFull;
        useBtn.textContent = heldFull ? t('bagHeldFullBtn') : t('bagUseNow');
        useBtn.addEventListener('click', () => {
          void this.handleUseBagItem(idx, itemType);
        });

        card.append(top, useBtn);
        grid.appendChild(card);
      });
      this.bodyEl.appendChild(grid);
    }
  }

  // -------------------------------------------------------------------------
  // TAB 4: BUILDING BLUEPRINTS
  // -------------------------------------------------------------------------
  private renderBlueprintsTab(): void {
    // Selection box & save form
    const selBox = document.createElement('div');
    selBox.className = 'vm-home-lobby';

    const btnRow = document.createElement('div');
    btnRow.className = 'vm-home-actions';

    const btnA = document.createElement('button');
    btnA.type = 'button';
    btnA.className = 'vm-home-btn vm-home-btn-public';
    btnA.textContent = '设角点 A';
    btnA.addEventListener('click', () => {
      this.cb.onSetBlueprintCornerA?.();
    });

    const btnB = document.createElement('button');
    btnB.type = 'button';
    btnB.className = 'vm-home-btn vm-home-btn-public';
    btnB.textContent = '设角点 B';
    btnB.addEventListener('click', () => {
      this.cb.onSetBlueprintCornerB?.();
    });

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'vm-home-btn vm-home-btn-resume';
    clearBtn.textContent = '清除选区';
    clearBtn.addEventListener('click', () => {
      this.cb.onClearBlueprintSelection?.();
    });

    btnRow.append(btnA, btnB, clearBtn);

    const selStatus = document.createElement('div');
    selStatus.style.fontSize = '11px';
    selStatus.style.color = 'var(--vm-dim)';
    const p1 = this.selInfo?.pos1;
    const p2 = this.selInfo?.pos2;
    const fmtPos = (p: { gx: number; gy: number; gz: number } | null | undefined): string =>
      p ? `(${p.gx}, ${p.gy}, ${p.gz})` : '未设置';
    let dimStr = '';
    if (p1 && p2) {
      const sx = this.selInfo?.sizeX ?? Math.abs(p2.gx - p1.gx) + 1;
      const sy = this.selInfo?.sizeY ?? Math.abs(p2.gy - p1.gy) + 1;
      const sz = this.selInfo?.sizeZ ?? Math.abs(p2.gz - p1.gz) + 1;
      const cnt = this.selInfo?.blockCount !== undefined ? ` · ${this.selInfo.blockCount} 块` : '';
      dimStr = ` · 尺寸 ${sx}×${sy}×${sz}${cnt}`;
    }
    selStatus.textContent = `角点 A: ${fmtPos(p1)}  |  角点 B: ${fmtPos(p2)}${dimStr}`;

    const saveRow = document.createElement('div');
    saveRow.style.display = 'flex';
    saveRow.style.flexWrap = 'wrap';
    saveRow.style.gap = '6px';

    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.className = 'vm-home-input';
    nameInput.style.flex = '1 1 140px';
    nameInput.style.minWidth = '0';
    nameInput.maxLength = 28;
    nameInput.placeholder = '输入蓝图名称（如：海景车库）';
    nameInput.value = this.bpNameDraft;
    nameInput.addEventListener('input', () => {
      this.bpNameDraft = nameInput.value;
    });

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'vm-home-btn vm-home-btn-primary';
    saveBtn.style.flex = '0 0 auto';
    saveBtn.disabled = this.busy || !p1 || !p2;
    saveBtn.textContent = '保存设计图';
    saveBtn.addEventListener('click', () => {
      const name = nameInput.value.trim() || '我的设计图';
      this.bpNameDraft = '';
      void this.handleSaveBlueprint(name);
    });

    saveRow.append(nameInput, saveBtn);
    selBox.append(btnRow, selStatus, saveRow);
    this.bodyEl.appendChild(selBox);

    // Saved Blueprints List
    const listTitle = document.createElement('div');
    listTitle.style.fontSize = '11px';
    listTitle.style.fontWeight = '700';
    listTitle.style.color = 'var(--vm-gold)';
    listTitle.textContent = `已保存的建筑蓝图 (${this.blueprints.length})`;
    this.bodyEl.appendChild(listTitle);

    if (this.blueprints.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'vm-home-lobby-empty';
      empty.textContent = '暂无设计图：先用“设角点 A / B”框选你的建筑，即可保存为蓝图随时重建！';
      this.bodyEl.appendChild(empty);
      return;
    }

    const bpList = document.createElement('div');
    bpList.style.display = 'flex';
    bpList.style.flexDirection = 'column';
    bpList.style.gap = '8px';

    for (const bp of this.blueprints) {
      const card = document.createElement('div');
      card.className = 'vm-bp-card vm-home-lobby';

      const top = document.createElement('div');
      top.style.display = 'flex';
      top.style.alignItems = 'center';
      top.style.justifyContent = 'space-between';
      top.style.gap = '8px';
      top.style.flexWrap = 'wrap';

      const title = document.createElement('div');
      title.style.fontSize = '12px';
      title.style.fontWeight = '700';
      title.style.color = 'var(--vm-text)';
      title.textContent = `${bp.name} (${bp.sizeX}×${bp.sizeY}×${bp.sizeZ} · ${bp.blocks.length} 块)`;

      const btns = document.createElement('div');
      btns.style.display = 'flex';
      btns.style.gap = '6px';

      if (this.cb.onPreviewBlueprint) {
        const previewBtn = document.createElement('button');
        previewBtn.type = 'button';
        previewBtn.className = 'vm-home-btn';
        previewBtn.style.height = '26px';
        previewBtn.style.padding = '0 8px';
        previewBtn.textContent = '预览';
        previewBtn.addEventListener('click', () => {
          this.cb.onPreviewBlueprint?.(bp);
          this.close();
        });
        btns.appendChild(previewBtn);
      }

      const rebuildBtn = document.createElement('button');
      rebuildBtn.type = 'button';
      rebuildBtn.className = 'vm-home-btn vm-home-btn-primary';
      rebuildBtn.style.height = '26px';
      rebuildBtn.style.padding = '0 10px';
      rebuildBtn.disabled = this.busy;
      rebuildBtn.textContent = '重建';
      rebuildBtn.addEventListener('click', () => {
        void this.handleRebuildBlueprint(bp);
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'vm-home-btn vm-home-btn-resume';
      delBtn.style.height = '26px';
      delBtn.style.padding = '0 8px';
      delBtn.disabled = this.busy;
      delBtn.textContent = '删除';
      delBtn.addEventListener('click', () => {
        void this.handleDeleteBlueprint(bp.id);
      });

      btns.append(rebuildBtn, delBtn);
      top.append(title, btns);

      // Material cost chips
      const costRow = document.createElement('div');
      costRow.style.display = 'flex';
      costRow.style.flexWrap = 'wrap';
      costRow.style.gap = '5px';

      const counts = new Map<number, number>();
      for (const blk of bp.blocks) {
        counts.set(blk.b, (counts.get(blk.b) ?? 0) + 1);
      }
      for (const [bId, need] of counts.entries()) {
        const spec = getBlockCatalogEntry(bId);
        const have = this.state.inventory[bId] ?? 0;
        const ok = have >= need;
        const tag = document.createElement('span');
        tag.style.fontSize = '10px';
        tag.style.padding = '2px 5px';
        tag.style.background = 'var(--vm-bg-deep)';
        tag.style.border = `1px solid ${ok ? 'var(--vm-green)' : 'var(--vm-crimson)'}`;
        tag.style.color = ok ? 'var(--vm-text)' : '#ffd0d8';
        tag.textContent = `${spec.zhName} ${have}/${need}`;
        costRow.appendChild(tag);
      }

      card.append(top, costRow);
      bpList.appendChild(card);
    }

    this.bodyEl.appendChild(bpList);
  }

  // -------------------------------------------------------------------------
  // ASYNC ACTION HANDLERS
  // -------------------------------------------------------------------------

  private async handleBuyShop(
    itemId: string,
    qty: number,
    kind?: 'block' | 'bag' | 'shield' | 'teleport'
  ): Promise<void> {
    if (this.busy) return;
    this.setError(null);
    this.busy = true;
    this.renderActiveTab();
    try {
      if (this.cb.onBuyShopItem) {
        await this.cb.onBuyShopItem(itemId, qty);
      } else {
        const res = await this.serverClient.buyShopItem(itemId, qty);
        if (!res.ok) {
          this.setError(res.error || '购买失败');
        } else {
          this.state = res.state;
          this.cb.onEconomyUpdated?.(res.state);
          this.cb.onShopPurchased?.(kind ?? 'block');
          this.cb.onToast?.('购买成功！', 'gold');
        }
      }
    } finally {
      this.busy = false;
      this.updateHeaderPills();
      if (this.modalOpen) this.renderActiveTab();
    }
  }

  private async loadMarketListings(): Promise<void> {
    this.marketLoading = true;
    if (this.modalOpen && this.activeTab === 'market') this.renderActiveTab();
    const res = await this.serverClient.getMarketListings();
    this.marketLoading = false;
    if (res.ok) {
      this.marketListings = res.listings;
    } else if (res.error) {
      this.setError(res.error);
    }
    if (this.modalOpen && this.activeTab === 'market') this.renderActiveTab();
  }

  private async handleCreateListing(blockType: number, qty: number, priceCoins: number): Promise<void> {
    if (this.busy) return;
    const stock = this.state.inventory[blockType] ?? 0;
    if (qty <= 0 || qty > stock) {
      this.setError(`材料库存不足（当前仅剩 ${stock}）`);
      return;
    }
    this.setError(null);
    this.busy = true;
    this.renderActiveTab();
    try {
      const res = await this.serverClient.createMarketListing(blockType, qty, priceCoins);
      if (!res.ok) {
        this.setError(res.error || '上架失败');
      } else {
        if (res.state) {
          this.state = res.state;
          this.cb.onEconomyUpdated?.(res.state);
        } else {
          const fresh = await this.serverClient.getEconomyState();
          this.state = fresh;
          this.cb.onEconomyUpdated?.(fresh);
        }
        this.cb.onToast?.('材料已上架至玩家交易行！', 'cyan');
        await this.loadMarketListings();
      }
    } finally {
      this.busy = false;
      this.updateHeaderPills();
      if (this.modalOpen) this.renderActiveTab();
    }
  }

  private async handleBuyListing(listingId: string): Promise<void> {
    if (this.busy) return;
    this.setError(null);
    this.busy = true;
    this.renderActiveTab();
    try {
      const res = await this.serverClient.buyMarketListing(listingId);
      if (!res.ok) {
        this.setError(res.error || '购买挂单失败');
      } else {
        const fresh = res.state ?? (await this.serverClient.getEconomyState());
        this.state = fresh;
        this.cb.onEconomyUpdated?.(fresh);
        this.cb.onToast?.('交易行购买成功！', 'gold');
        await this.loadMarketListings();
      }
    } finally {
      this.busy = false;
      this.updateHeaderPills();
      if (this.modalOpen) this.renderActiveTab();
    }
  }

  private async handleCancelListing(listingId: string): Promise<void> {
    if (this.busy) return;
    this.setError(null);
    this.busy = true;
    this.renderActiveTab();
    try {
      const res = await this.serverClient.cancelMarketListing(listingId);
      if (!res.ok) {
        this.setError(res.error || '取消挂单失败');
      } else {
        const fresh = res.state ?? (await this.serverClient.getEconomyState());
        this.state = fresh;
        this.cb.onEconomyUpdated?.(fresh);
        this.cb.onToast?.('已撤回挂单并退还材料', 'cyan');
        await this.loadMarketListings();
      }
    } finally {
      this.busy = false;
      this.updateHeaderPills();
      if (this.modalOpen) this.renderActiveTab();
    }
  }

  private async handleStashHeldItem(heldIndex: number, item: ItemType): Promise<void> {
    if (this.busy) return;
    this.setError(null);
    this.busy = true;
    this.renderActiveTab();
    try {
      if (this.cb.onStashHeldItem) {
        await this.cb.onStashHeldItem(heldIndex, item);
      } else {
        const res = await this.serverClient.stashBagItem(item);
        if (!res.ok) {
          this.setError(res.error || '存入道具袋失败');
        } else {
          this.state = res.state;
          this.cb.onEconomyUpdated?.(res.state);
          this.cb.onToast?.(`已将 ${itemName(item)} 存入道具袋`, 'cyan');
        }
      }
    } finally {
      this.busy = false;
      this.updateHeaderPills();
      if (this.modalOpen) this.renderActiveTab();
    }
  }

  private async handleUseBagItem(bagIndex: number, item: ItemType): Promise<void> {
    if (this.busy) return;
    this.setError(null);
    this.busy = true;
    try {
      if (this.cb.onUseBagItem) {
        const ok = await this.cb.onUseBagItem(bagIndex, item);
        if (ok !== false) this.close();
      } else {
        const res = await this.serverClient.useBagItem(bagIndex);
        if (!res.ok) {
          this.setError(res.error || '使用道具失败');
        } else {
          this.state = res.state;
          this.cb.onEconomyUpdated?.(res.state);
          this.close();
        }
      }
    } finally {
      this.busy = false;
      this.updateHeaderPills();
      if (this.modalOpen) this.renderActiveTab();
    }
  }

  private async handleSaveBlueprint(name: string): Promise<void> {
    if (this.busy) return;
    this.setError(null);
    this.busy = true;
    this.renderActiveTab();
    try {
      await this.cb.onSaveBlueprint?.(name);
    } finally {
      this.busy = false;
      if (this.modalOpen) this.renderActiveTab();
    }
  }

  private async handleRebuildBlueprint(bp: ServerBlueprint): Promise<void> {
    if (this.busy) return;
    this.setError(null);
    this.busy = true;
    try {
      await this.cb.onRebuildBlueprint?.(bp);
      this.close();
    } finally {
      this.busy = false;
    }
  }

  private async handleDeleteBlueprint(id: string): Promise<void> {
    if (this.busy) return;
    this.setError(null);
    this.busy = true;
    this.renderActiveTab();
    try {
      if (this.cb.onDeleteBlueprint) {
        await this.cb.onDeleteBlueprint(id);
      } else {
        const res = await this.serverClient.deleteBlueprint(id);
        if (!res.ok) {
          this.setError(res.error || '删除蓝图失败');
        } else {
          this.blueprints = this.blueprints.filter((b) => b.id !== id);
        }
      }
    } finally {
      this.busy = false;
      if (this.modalOpen) this.renderActiveTab();
    }
  }
}
