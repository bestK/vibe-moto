import { BLOCK_SPECS, BLOCK_SPEC_BY_ID, type BlockType, getBlockSwatchUrl } from '../../game/VoxelWorld';
import { type ItemType, WEAPONS, type WeaponType } from '../../game/types';
import { getLang, itemName, t, weaponName } from '../../i18n';
import { getPixelIconSvg, ITEM_ICON_MAP, type PixelIconId, WEAPON_ICON_MAP } from '../PixelIcons';
import type { HudCallbacks, ToastAccent } from './types';

export interface BuildDockHost {
  showToast(text: string, accent: ToastAccent, icon?: PixelIconId): void;
}

export class BuildDock {
  readonly crosshairEl: HTMLDivElement;
  readonly interactPillEl: HTMLButtonElement;
  readonly buildDockEl: HTMLDivElement;

  private readonly callbacks: HudCallbacks;
  private readonly host: BuildDockHost;
  private readonly interactIconEl: HTMLSpanElement;
  private readonly buildSwitchBtnEl: HTMLButtonElement;
  private readonly buildSwitchIconEl: HTMLSpanElement;
  private readonly buildSwitchLabelEl: HTMLSpanElement;
  private readonly buildBlockLabelEl: HTMLDivElement;
  private readonly footWeaponBtnEl: HTMLButtonElement;
  private readonly footWeaponIconEl: HTMLSpanElement;
  private readonly footItemBtnEl: HTMLButtonElement;
  private readonly footItemKeyEl: HTMLSpanElement;
  private readonly footItemIconEl: HTMLSpanElement;
  private readonly hotbarWeaponBtnEl: HTMLButtonElement;
  private readonly hotbarWeaponIconEl: HTMLSpanElement;
  private readonly hotbarItemBtnEl: HTMLButtonElement;
  private readonly hotbarItemIconEl: HTMLSpanElement;
  private readonly hotbarClearBtnEl: HTMLButtonElement;
  private readonly hotbarSlotById = new Map<
    number,
    { btn: HTMLButtonElement; qtyEl: HTMLSpanElement; lastQty: number | null }
  >();

  private readonly blockInventoryCounts: Partial<Record<BlockType, number>> = {};
  private hasInventoryCounts = false;
  private lastSelectedBlock: BlockType = 3;
  private lastHasAimTarget = false;
  private lastFootItemType: ItemType | null | undefined = undefined;
  private lastInteractLabel: string | null = null;
  private lastInteractIcon: PixelIconId | undefined = undefined;
  private clearArmed = false;
  private clearArmTimer: number | null = null;

  constructor(callbacks: HudCallbacks, host: BuildDockHost) {
    this.callbacks = callbacks;
    this.host = host;

    this.crosshairEl = document.createElement('div');
    this.crosshairEl.className = 'vm-crosshair is-hidden';

    // Center-bottom clickable Context Interact Pill (resource nodes / computer terminal)
    this.interactPillEl = document.createElement('button');
    this.interactPillEl.type = 'button';
    this.interactPillEl.className = 'vm-slab vm-interact-pill is-hidden';
    this.interactPillEl.dataset.hudPanel = 'interact-pill';
    this.interactPillEl.setAttribute('aria-live', 'polite');
    this.interactPillEl.setAttribute('aria-label', t('interactBtn'));
    this.interactIconEl = document.createElement('span');
    this.interactIconEl.className = 'vm-btn-icon';
    this.interactIconEl.innerHTML = getPixelIconSvg('ctl_interact', 'vm-icon-sm');
    const interactKeyEl = document.createElement('span');
    interactKeyEl.className = 'vm-interact-key';
    interactKeyEl.textContent = 'F';
    this.interactPillEl.append(this.interactIconEl, interactKeyEl);
    this.interactPillEl.addEventListener('pointerdown', (e: PointerEvent) => e.stopPropagation());
    this.interactPillEl.addEventListener('click', (e: MouseEvent) => {
      e.stopPropagation();
      this.callbacks.onInteract?.();
      this.interactPillEl.blur();
    });

    this.buildDockEl = document.createElement('div');
    this.buildDockEl.className = 'vm-build-dock is-hidden';
    this.buildDockEl.dataset.hudPanel = 'build-dock';

    // Always-accessible on-foot Attack <-> Build mode toggle pill
    this.buildSwitchBtnEl = document.createElement('button');
    this.buildSwitchBtnEl.type = 'button';
    this.buildSwitchBtnEl.className = 'vm-slab vm-build-switch-pill';
    this.buildSwitchBtnEl.dataset.hudAction = 'switch-to-build';
    this.buildSwitchIconEl = document.createElement('span');
    this.buildSwitchIconEl.className = 'vm-btn-icon';
    this.buildSwitchLabelEl = document.createElement('span');
    this.buildSwitchLabelEl.className = 'vm-build-switch-label';
    const buildSwitchKey = document.createElement('span');
    buildSwitchKey.className = 'vm-btn-key-tag';
    buildSwitchKey.textContent = '`';
    this.buildSwitchBtnEl.append(this.buildSwitchIconEl, this.buildSwitchLabelEl, buildSwitchKey);
    this.syncModeSwitchButton(true);
    this.buildSwitchBtnEl.addEventListener('pointerdown', (e: PointerEvent) => e.stopPropagation());
    this.buildSwitchBtnEl.addEventListener('click', (e: MouseEvent) => {
      e.stopPropagation();
      this.callbacks.onToggleSkillMode?.();
      this.buildSwitchBtnEl.blur();
    });

    const buildHeader = document.createElement('div');
    buildHeader.className = 'vm-build-header';

    this.buildBlockLabelEl = document.createElement('div');
    this.buildBlockLabelEl.className = 'vm-build-block-label';
    this.buildBlockLabelEl.textContent =
      getLang() === 'zh' ? BLOCK_SPEC_BY_ID[3].zhName : BLOCK_SPEC_BY_ID[3].enName;

    // On-foot melee weapon switcher pill (icon + desktop TAB keycap)
    this.footWeaponBtnEl = document.createElement('button');
    this.footWeaponBtnEl.type = 'button';
    this.footWeaponBtnEl.className = 'vm-slab vm-foot-weapon-pill';
    this.footWeaponBtnEl.dataset.hudAction = 'foot-cycle-weapon';
    this.footWeaponBtnEl.title = `${weaponName(WEAPONS[0].id)} (TAB)`;
    this.footWeaponBtnEl.setAttribute('aria-label', 'Switch melee weapon on foot (TAB)');
    const fwKey = document.createElement('span');
    fwKey.className = 'vm-weapon-key';
    fwKey.textContent = 'TAB';
    this.footWeaponIconEl = document.createElement('span');
    this.footWeaponIconEl.className = 'vm-weapon-icon';
    this.footWeaponIconEl.innerHTML = getPixelIconSvg(WEAPON_ICON_MAP[WEAPONS[0].id], 'vm-icon-sm');
    this.footWeaponBtnEl.append(fwKey, this.footWeaponIconEl);

    // On-foot held highway item pill (hidden when empty; icon + desktop R keycap)
    this.footItemBtnEl = document.createElement('button');
    this.footItemBtnEl.type = 'button';
    this.footItemBtnEl.className = 'vm-slab vm-foot-item-pill is-hidden';
    this.footItemBtnEl.dataset.hudAction = 'foot-use-item';
    this.footItemBtnEl.title = '使用道具 (R)';
    this.footItemBtnEl.setAttribute('aria-label', 'Use held item on foot (R)');
    this.footItemKeyEl = document.createElement('span');
    this.footItemKeyEl.className = 'vm-weapon-key';
    this.footItemKeyEl.textContent = 'R';
    this.footItemIconEl = document.createElement('span');
    this.footItemIconEl.className = 'vm-weapon-icon';
    this.footItemBtnEl.append(this.footItemKeyEl, this.footItemIconEl);
    this.footItemBtnEl.addEventListener('pointerdown', (e: PointerEvent) => e.stopPropagation());
    this.footItemBtnEl.addEventListener('click', (e: MouseEvent) => {
      e.stopPropagation();
      this.callbacks.onUseItem(0);
      this.footItemBtnEl.blur();
    });

    buildHeader.append(
      this.buildSwitchBtnEl,
      this.buildBlockLabelEl,
      this.footWeaponBtnEl,
      this.footItemBtnEl
    );

    const hotbar = document.createElement('div');
    hotbar.className = 'vm-hotbar';

    // Compact inline weapon toggle inside hotbar for mobile tiers (icon-only)
    this.hotbarWeaponBtnEl = document.createElement('button');
    this.hotbarWeaponBtnEl.type = 'button';
    this.hotbarWeaponBtnEl.className = 'vm-hotbar-slot vm-hotbar-weapon';
    this.hotbarWeaponBtnEl.dataset.hudAction = 'hotbar-cycle-weapon';
    this.hotbarWeaponBtnEl.title = `${weaponName(WEAPONS[0].id)} (TAB)`;
    this.hotbarWeaponBtnEl.setAttribute('aria-label', 'Switch melee weapon');
    this.hotbarWeaponIconEl = document.createElement('span');
    this.hotbarWeaponIconEl.className = 'vm-weapon-icon';
    this.hotbarWeaponIconEl.innerHTML = getPixelIconSvg(WEAPON_ICON_MAP[WEAPONS[0].id], 'vm-icon-sm');
    this.hotbarWeaponBtnEl.append(this.hotbarWeaponIconEl);
    hotbar.appendChild(this.hotbarWeaponBtnEl);

    // Compact inline held-item trigger inside hotbar for mobile tiers (icon-only, hidden when empty)
    this.hotbarItemBtnEl = document.createElement('button');
    this.hotbarItemBtnEl.type = 'button';
    this.hotbarItemBtnEl.className = 'vm-hotbar-slot vm-hotbar-item is-hidden';
    this.hotbarItemBtnEl.dataset.hudAction = 'hotbar-use-item';
    this.hotbarItemBtnEl.title = '使用道具 (R)';
    this.hotbarItemBtnEl.setAttribute('aria-label', 'Use held item');
    this.hotbarItemIconEl = document.createElement('span');
    this.hotbarItemIconEl.className = 'vm-weapon-icon';
    this.hotbarItemBtnEl.append(this.hotbarItemIconEl);
    this.hotbarItemBtnEl.addEventListener('pointerdown', (e: PointerEvent) => e.stopPropagation());
    this.hotbarItemBtnEl.addEventListener('click', (e: MouseEvent) => {
      e.stopPropagation();
      this.callbacks.onUseItem(0);
      this.hotbarItemBtnEl.blur();
    });
    hotbar.appendChild(this.hotbarItemBtnEl);

    for (let i = 0; i < BLOCK_SPECS.length; i++) {
      const spec = BLOCK_SPECS[i];
      const slotBtn = document.createElement('button');
      slotBtn.type = 'button';
      slotBtn.className = spec.id === 3 ? 'vm-hotbar-slot is-active' : 'vm-hotbar-slot';
      const keyLabel = (spec.id as number) === 10 ? '0' : String(spec.id);
      slotBtn.title = `${keyLabel}: ${spec.zhName}`;
      slotBtn.dataset.blockId = String(spec.id);

      const keyTag = document.createElement('span');
      keyTag.className = 'vm-hotbar-key';
      keyTag.textContent = keyLabel;

      const swatch = document.createElement('img');
      swatch.className = 'vm-hotbar-swatch';
      swatch.src = getBlockSwatchUrl(spec.id);
      swatch.alt = spec.enName;
      swatch.draggable = false;

      const qtyEl = document.createElement('span');
      qtyEl.className = 'vm-hotbar-qty is-hidden';

      slotBtn.append(keyTag, swatch, qtyEl);
      slotBtn.addEventListener('pointerdown', (e: PointerEvent) => e.stopPropagation());
      slotBtn.addEventListener('click', (e: MouseEvent) => {
        e.stopPropagation();
        this.callbacks.onSelectBlock?.(spec.id);
        slotBtn.blur();
      });
      this.hotbarSlotById.set(spec.id, { btn: slotBtn, qtyEl, lastQty: null });
      hotbar.appendChild(slotBtn);
    }

    this.hotbarClearBtnEl = document.createElement('button');
    this.hotbarClearBtnEl.type = 'button';
    this.hotbarClearBtnEl.className = 'vm-hotbar-slot vm-hotbar-clear';
    this.hotbarClearBtnEl.innerHTML = getPixelIconSvg('ctl_clear', 'vm-icon-sm');
    this.hotbarClearBtnEl.title = t('clearBuildTitle');
    this.hotbarClearBtnEl.setAttribute('aria-label', t('clearBuildTitle'));
    this.hotbarClearBtnEl.addEventListener('pointerdown', (e: PointerEvent) => e.stopPropagation());
    this.hotbarClearBtnEl.addEventListener('click', (e: MouseEvent) => {
      e.stopPropagation();
      if (!this.clearArmed) {
        this.clearArmed = true;
        this.hotbarClearBtnEl.classList.add('is-armed');
        this.host.showToast(t('clearBuildTitle'), 'gold', 'warning');
        if (this.clearArmTimer !== null) window.clearTimeout(this.clearArmTimer);
        this.clearArmTimer = window.setTimeout(() => {
          this.clearArmed = false;
          this.clearArmTimer = null;
          this.hotbarClearBtnEl.classList.remove('is-armed');
        }, 3000);
      } else {
        this.clearArmed = false;
        if (this.clearArmTimer !== null) {
          window.clearTimeout(this.clearArmTimer);
          this.clearArmTimer = null;
        }
        this.hotbarClearBtnEl.classList.remove('is-armed');
        this.callbacks.onClearBlocks?.();
      }
      this.hotbarClearBtnEl.blur();
    });
    hotbar.appendChild(this.hotbarClearBtnEl);

    this.buildDockEl.append(buildHeader, hotbar);
  }

  getWeaponTriggerButtons(): readonly HTMLButtonElement[] {
    return [this.footWeaponBtnEl, this.hotbarWeaponBtnEl];
  }

  getSelectedBlock(): BlockType {
    return this.lastSelectedBlock;
  }

  getInventoryState(): {
    readonly counts: Partial<Record<BlockType, number>>;
    readonly hasCounts: boolean;
  } {
    return {
      counts: this.blockInventoryCounts,
      hasCounts: this.hasInventoryCounts,
    };
  }

  syncCrosshairVisibility(isOnFoot: boolean, crosshairEnabled: boolean): void {
    this.crosshairEl.classList.toggle('is-hidden', !isOnFoot || !crosshairEnabled);
  }

  setOnFootVisible(onFoot: boolean, crosshairEnabled: boolean): void {
    this.crosshairEl.classList.toggle('is-hidden', !onFoot || !crosshairEnabled);
    this.buildDockEl.classList.toggle('is-hidden', !onFoot);
  }

  setHasAimTarget(hasAimTarget: boolean): void {
    if (hasAimTarget === this.lastHasAimTarget) return;
    this.lastHasAimTarget = hasAimTarget;
    this.crosshairEl.classList.toggle('has-target', hasAimTarget);
  }

  private lastSkillFocus = true;

  private syncModeSwitchButton(skillFocus: boolean): void {
    const isZh = getLang() === 'zh';
    this.buildSwitchBtnEl.classList.toggle('is-to-combat', !skillFocus);
    this.buildSwitchIconEl.innerHTML = getPixelIconSvg(
      skillFocus ? 'ctl_build_mode' : 'ctl_skill_cast',
      'vm-icon-sm'
    );
    this.buildSwitchLabelEl.textContent = skillFocus
      ? isZh
        ? '建造'
        : 'BUILD'
      : isZh
        ? '攻击'
        : 'COMBAT';
    const tip = skillFocus
      ? isZh
        ? '切换到建造模式 (`)'
        : 'Switch to Build Mode (`)'
      : isZh
        ? '切换到攻击模式 (`)'
        : 'Switch to Combat Mode (`)';
    this.buildSwitchBtnEl.title = tip;
    this.buildSwitchBtnEl.setAttribute('aria-label', tip);
  }

  setSkillFocus(skillFocus: boolean): void {
    this.lastSkillFocus = skillFocus;
    this.buildDockEl.classList.toggle('is-skill-focus', skillFocus);
    this.syncModeSwitchButton(skillFocus);
  }

  applySelectedBlock(selectedBlock: BlockType): void {
    this.lastSelectedBlock = selectedBlock;
    this.hotbarSlotById.forEach((slot, blockId) => {
      slot.btn.classList.toggle('is-active', blockId === selectedBlock);
    });
    const spec = BLOCK_SPEC_BY_ID[selectedBlock];
    if (spec) {
      this.buildBlockLabelEl.textContent = getLang() === 'zh' ? spec.zhName : spec.enName;
    }
  }

  setInventoryCounts(counts: Record<number, number>): void {
    let anyCount = false;
    this.hotbarSlotById.forEach((slot, blockId) => {
      const raw = counts[blockId];
      if (typeof raw !== 'number' || !Number.isFinite(raw)) {
        delete this.blockInventoryCounts[blockId as BlockType];
        if (slot.lastQty !== null) {
          slot.lastQty = null;
          slot.qtyEl.classList.add('is-hidden');
          slot.btn.classList.remove('is-empty');
        }
        return;
      }
      anyCount = true;
      const qty = Math.max(0, Math.floor(raw));
      this.blockInventoryCounts[blockId as BlockType] = qty;
      if (qty !== slot.lastQty) {
        slot.lastQty = qty;
        slot.qtyEl.textContent = String(qty);
        slot.qtyEl.classList.remove('is-hidden');
        slot.btn.classList.toggle('is-empty', qty <= 0);
      }
    });
    this.hasInventoryCounts = anyCount;
  }

  setInteractPrompt(label: string | null, icon?: PixelIconId): boolean {
    const clean = label ? label.trim() : null;
    if (clean === this.lastInteractLabel && icon === this.lastInteractIcon) return false;
    this.lastInteractLabel = clean;
    this.lastInteractIcon = icon;
    this.interactPillEl.classList.toggle('is-arcade-entry', Boolean(clean) && icon === 'arcade');

    if (!clean) {
      this.interactPillEl.classList.add('is-hidden');
      return true;
    }

    const resolvedIcon: PixelIconId = icon ?? 'ctl_interact';
    this.interactIconEl.innerHTML = getPixelIconSvg(resolvedIcon, 'vm-icon-sm');
    this.interactPillEl.title = `${clean} (F)`;
    this.interactPillEl.setAttribute('aria-label', clean);
    this.interactPillEl.classList.remove('is-hidden');
    return true;
  }

  syncFootItem(firstItemType: ItemType | null): void {
    if (firstItemType === this.lastFootItemType) return;
    this.lastFootItemType = firstItemType;
    const hasItem = firstItemType !== null;
    this.footItemBtnEl.classList.toggle('is-hidden', !hasItem);
    this.hotbarItemBtnEl.classList.toggle('is-hidden', !hasItem);
    if (firstItemType) {
      const label = itemName(firstItemType);
      const iconHtml = getPixelIconSvg(ITEM_ICON_MAP[firstItemType], 'vm-icon-sm');
      this.footItemBtnEl.title = `${label} (R)`;
      this.footItemBtnEl.setAttribute('aria-label', label);
      this.footItemIconEl.innerHTML = iconHtml;
      this.hotbarItemBtnEl.title = `${label} (R)`;
      this.hotbarItemBtnEl.setAttribute('aria-label', label);
      this.hotbarItemIconEl.innerHTML = iconHtml;
    }
  }

  syncWeaponHighlight(weapon: WeaponType, swinging: boolean, weaponChanged: boolean): void {
    if (weaponChanged) {
      const iconHtml = getPixelIconSvg(WEAPON_ICON_MAP[weapon], 'vm-icon-sm');
      const labelText = weaponName(weapon);
      this.footWeaponIconEl.innerHTML = iconHtml;
      this.footWeaponBtnEl.title = `${labelText} (TAB)`;
      this.footWeaponBtnEl.setAttribute('aria-label', labelText);
      this.hotbarWeaponIconEl.innerHTML = iconHtml;
      this.hotbarWeaponBtnEl.title = `${labelText} (TAB)`;
      this.hotbarWeaponBtnEl.setAttribute('aria-label', labelText);
    }
    this.footWeaponBtnEl.classList.toggle('is-swinging', swinging);
    this.hotbarWeaponBtnEl.classList.toggle('is-swinging', swinging);
  }

  applyLocale(activeWeapon: WeaponType): void {
    this.syncModeSwitchButton(this.lastSkillFocus);

    const activeWeaponName = weaponName(activeWeapon);
    this.footWeaponBtnEl.title = `${activeWeaponName} (TAB)`;
    this.footWeaponBtnEl.setAttribute('aria-label', activeWeaponName);
    this.hotbarWeaponBtnEl.title = `${activeWeaponName} (TAB)`;
    this.hotbarWeaponBtnEl.setAttribute('aria-label', activeWeaponName);

    if (this.lastFootItemType) {
      const label = itemName(this.lastFootItemType);
      this.footItemBtnEl.title = `${label} (R)`;
      this.footItemBtnEl.setAttribute('aria-label', label);
      this.hotbarItemBtnEl.title = `${label} (R)`;
      this.hotbarItemBtnEl.setAttribute('aria-label', label);
    }

    this.hotbarClearBtnEl.title = t('clearBuildTitle');
    this.hotbarClearBtnEl.setAttribute('aria-label', t('clearBuildTitle'));

    const spec = BLOCK_SPEC_BY_ID[this.lastSelectedBlock];
    if (spec) {
      this.buildBlockLabelEl.textContent = getLang() === 'zh' ? spec.zhName : spec.enName;
    }
  }
}
