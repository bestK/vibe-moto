import { BLOCK_SPECS, BLOCK_SPEC_BY_ID, type BlockType, getBlockSwatchUrl } from '../../game/VoxelWorld';
import { type ItemType, WEAPONS, type WeaponType } from '../../game/types';
import { getLang, itemName, t, weaponName } from '../../i18n';
import { ABILITY_GLYPHS, ABILITY_SPECS } from '../../vfx/abilities/AbilitySpecs';
import type { AbilityId } from '../../vfx/types';
import { getPixelIconSvg, ITEM_ICON_MAP, type PixelIconId, WEAPON_ICON_MAP } from '../PixelIcons';
import type {
  RadialWheelAim,
  RadialWheelCloseInfo,
  RadialWheelHoverMeta,
  RadialWheelItem,
  RadialWheelLayer,
  RadialWheelOverlay,
  RadialWheelSelection,
} from '../RadialWheelOverlay';
import {
  ABILITY_SHORT_EN,
  ABILITY_SHORT_ZH,
  BLOCK_SHORT_EN,
  BLOCK_SHORT_ZH,
  MATERIAL_WHEEL_STORAGE_KEY,
  SKILL_WHEEL_STORAGE_KEY,
  type HudCallbacks,
  type ToastAccent,
} from './types';

const GYRO_DEADZONE_DEG = 4.0;
const GYRO_MAX_TILT_DEG = 25.0;
const GYRO_SENSOR_TIMEOUT_MS = 900;
const TAP_FLASH_MS = 160;

export interface TouchControlsHost {
  isOnFoot(): boolean;
  canUseRideItem(): boolean;
  getUnlockedWeapons(): readonly WeaponType[];
  getNextUnlockedWeapon(): WeaponType;
  getSelectedBlock(): BlockType;
  getInventoryState(): {
    readonly counts: Partial<Record<BlockType, number>>;
    readonly hasCounts: boolean;
  };
  onSelectWeaponFromWheel(weapon: WeaponType): void;
  onSelectBlockFromWheel(block: BlockType): void;
  onGyroActiveChanged(active: boolean): void;
  showToast(text: string, accent: ToastAccent, icon?: PixelIconId): void;
}

export class TouchControls {
  readonly layerEl: HTMLDivElement;
  readonly tapFlashLeftEl: HTMLDivElement;
  readonly tapFlashRightEl: HTMLDivElement;

  private readonly rootEl: HTMLDivElement;
  private readonly callbacks: HudCallbacks;
  private readonly host: TouchControlsHost;

  private joySprintBadgeEl: HTMLSpanElement | null = null;
  private joyNitro = false;
  private joyBrake = false;
  private btnNitro = false;
  private btnBrake = false;
  private pubgRideAttackBtnEl: HTMLButtonElement | null = null;
  private pubgRideItemBtnEl: HTMLButtonElement | null = null;
  private pubgRideItemIconEl: HTMLSpanElement | null = null;
  private pubgRideItemBadgeEl: HTMLSpanElement | null = null;
  private pubgRideDismountBtnEl: HTMLButtonElement | null = null;
  private pubgFootClusterEl: HTMLDivElement | null = null;
  private pubgFootBreakBtnEl: HTMLButtonElement | null = null;
  private pubgFootBreakIconEl: HTMLSpanElement | null = null;
  private pubgFootJumpBtnEl: HTMLButtonElement | null = null;
  private footJumpWheelBound = false;
  private resetLeftStickFn: (() => void) | null = null;
  private pubgFootPlaceBtnEl: HTMLButtonElement | null = null;
  private pubgFootPlaceSwatchEl: HTMLImageElement | null = null;
  private pubgFootPlaceCountEl: HTMLSpanElement | null = null;
  private pubgFootModeSwapBtnEl: HTMLButtonElement | null = null;
  private pubgFootWeaponBtnEl: HTMLButtonElement | null = null;
  private pubgFootWeaponIconEl: HTMLSpanElement | null = null;
  private pubgFootInteractBtnEl: HTMLButtonElement | null = null;
  private pubgFootInteractIconEl: HTMLSpanElement | null = null;
  private pubgFootMountBtnEl: HTMLButtonElement | null = null;
  private footSkillMode = true;

  private radialWheelCtor:
    | (typeof import('../RadialWheelOverlay'))['RadialWheelOverlay']
    | null = null;
  private radialWheelsLoading: Promise<void> | null = null;
  private radialWheelStubCleanup: Array<() => void> = [];
  private extraWeaponTriggers: readonly (HTMLButtonElement | null)[] = [];
  private materialWheel: RadialWheelOverlay | null = null;
  private skillWheel: RadialWheelOverlay | null = null;
  private weaponWheel: RadialWheelOverlay | null = null;

  private lastPlaceSwatchBlock: BlockType | null = null;
  private lastPlaceCountText = '';
  private lastPlaceCountZero = false;
  private lastPlaceCountVisible = false;
  private lastTouchItemType: ItemType | null | undefined = undefined;
  private lastTouchItemCount = -1;

  // Tap-screen attack edge flash timers
  private tapFlashLeftTimer: number | null = null;
  private tapFlashRightTimer: number | null = null;

  // Gyroscope steering state
  private gyroEnabled = false;
  private gyroHasData = false;
  private gyroBaseline: number | null = null;
  private gyroSmoothed = 0;
  private gyroSensorTimer: number | null = null;

  private readonly onDeviceOrientation = (e: DeviceOrientationEvent): void => {
    if (!this.gyroEnabled) return;

    const screenAngle =
      typeof screen !== 'undefined' &&
      screen.orientation &&
      typeof screen.orientation.angle === 'number'
        ? screen.orientation.angle
        : typeof (window as unknown as { orientation?: number }).orientation === 'number'
          ? (window as unknown as { orientation?: number }).orientation!
          : 0;
    const normAngle = ((Math.round(screenAngle) % 360) + 360) % 360;

    let raw: number | null;
    if (normAngle === 90) {
      raw = e.beta;
    } else if (normAngle === 270) {
      raw = e.beta !== null ? -e.beta : null;
    } else if (normAngle === 180) {
      raw = e.gamma !== null ? -e.gamma : null;
    } else {
      raw = e.gamma;
    }

    if (raw === null || !Number.isFinite(raw)) return;

    if (!this.gyroHasData) {
      this.gyroHasData = true;
      if (this.gyroSensorTimer !== null) {
        window.clearTimeout(this.gyroSensorTimer);
        this.gyroSensorTimer = null;
      }
      this.gyroBaseline = raw;
      this.gyroSmoothed = 0;
      this.host.showToast(t('gyroOn'), 'cyan', 'gyro');
      this.callbacks.onGyroSteer(0);
      return;
    }

    if (this.gyroBaseline === null) {
      this.gyroBaseline = raw;
      return;
    }

    let delta = raw - this.gyroBaseline;
    if (delta > 180) delta -= 360;
    else if (delta < -180) delta += 360;

    let target = 0;
    const absDelta = Math.abs(delta);
    if (absDelta > GYRO_DEADZONE_DEG) {
      const sign = delta > 0 ? 1 : -1;
      target =
        sign *
        Math.min(1, (absDelta - GYRO_DEADZONE_DEG) / (GYRO_MAX_TILT_DEG - GYRO_DEADZONE_DEG));
    }

    this.gyroSmoothed += (target - this.gyroSmoothed) * 0.35;
    if (target === 0 && Math.abs(this.gyroSmoothed) < 0.01) {
      this.gyroSmoothed = 0;
    }
    this.callbacks.onGyroSteer(this.gyroSmoothed);
  };

  constructor(rootEl: HTMLDivElement, callbacks: HudCallbacks, host: TouchControlsHost) {
    this.rootEl = rootEl;
    this.callbacks = callbacks;
    this.host = host;

    this.layerEl = this.buildTouchControls();
    this.syncFootSkillMode(true, true);

    this.tapFlashLeftEl = document.createElement('div');
    this.tapFlashLeftEl.className = 'vm-tap-flash vm-tap-flash-left';

    this.tapFlashRightEl = document.createElement('div');
    this.tapFlashRightEl.className = 'vm-tap-flash vm-tap-flash-right';
  }

  getFootJumpButton(): HTMLButtonElement | null {
    return this.pubgFootJumpBtnEl;
  }

  markFootJumpWheelBound(bound = true): void {
    this.footJumpWheelBound = bound;
  }

  resetVirtualJoystick(): void {
    this.resetLeftStickFn?.();
  }

  flashTapAttack(side: 'left' | 'right'): void {
    const isLeft = side === 'left';
    const el = isLeft ? this.tapFlashLeftEl : this.tapFlashRightEl;
    const prevTimer = isLeft ? this.tapFlashLeftTimer : this.tapFlashRightTimer;
    if (prevTimer !== null) {
      window.clearTimeout(prevTimer);
    }

    el.classList.add('is-flashing');
    const timer = window.setTimeout(() => {
      el.classList.remove('is-flashing');
      if (isLeft) this.tapFlashLeftTimer = null;
      else this.tapFlashRightTimer = null;
    }, TAP_FLASH_MS);

    if (isLeft) this.tapFlashLeftTimer = timer;
    else this.tapFlashRightTimer = timer;
  }

  syncMode(onFoot: boolean, dismountText: string): void {
    if (this.pubgFootMountBtnEl) {
      this.pubgFootMountBtnEl.title = dismountText;
      this.pubgFootMountBtnEl.setAttribute('aria-label', dismountText);
    }
    if (this.joySprintBadgeEl) {
      this.joySprintBadgeEl.innerHTML = getPixelIconSvg(
        onFoot ? 'ctl_sprint' : 'ctl_nitro',
        'vm-icon-xs'
      );
    }
  }

  syncFootSkillMode(skillMode: boolean, force = false): void {
    if (!force && skillMode === this.footSkillMode) return;
    this.footSkillMode = skillMode;
    const isBuildMode = !skillMode;
    const isZh = getLang() === 'zh';

    if (this.pubgFootClusterEl) {
      this.pubgFootClusterEl.classList.toggle('is-build-mode', isBuildMode);
      this.pubgFootClusterEl.dataset.footMode = isBuildMode ? 'build' : 'attack';
    }

    if (this.pubgFootBreakBtnEl) {
      this.pubgFootBreakBtnEl.classList.toggle('vm-pubg-btn--primary', !isBuildMode);
      const breakLabel = isBuildMode
        ? isZh
          ? '拆方块 · 长按放技能'
          : 'Break Block · Hold for Skills'
        : isZh
          ? '攻击 · 长按放技能'
          : 'Attack · Hold for Skills';
      this.pubgFootBreakBtnEl.title = breakLabel;
      this.pubgFootBreakBtnEl.setAttribute('aria-label', breakLabel);
    }

    if (this.pubgFootBreakIconEl) {
      this.pubgFootBreakIconEl.innerHTML = getPixelIconSvg(
        isBuildMode ? 'ctl_break' : 'ctl_attack',
        'vm-pubg-icon'
      );
    }

    if (this.pubgFootPlaceBtnEl) {
      this.pubgFootPlaceBtnEl.classList.toggle('vm-pubg-btn--primary', isBuildMode);
      this.lastPlaceSwatchBlock = null;
      this.syncPlaceButtonMaterial();
    }

    if (this.pubgFootModeSwapBtnEl) {
      this.pubgFootModeSwapBtnEl.classList.toggle('is-build-mode', isBuildMode);
      this.pubgFootModeSwapBtnEl.setAttribute('aria-pressed', isBuildMode ? 'true' : 'false');
      const swapLabel = isBuildMode
        ? isZh
          ? '交换位置切回攻击模式'
          : 'Swap to Attack Mode'
        : isZh
          ? '交换位置切至建造模式'
          : 'Swap to Build Mode';
      this.pubgFootModeSwapBtnEl.title = swapLabel;
      this.pubgFootModeSwapBtnEl.setAttribute('aria-label', swapLabel);
    }
  }

  private isPointInsideButton(
    btn: HTMLButtonElement | null,
    point?: { clientX: number; clientY: number },
    padPx = 14
  ): boolean {
    if (!btn || !point) return false;
    const rect = btn.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    return (
      point.clientX >= rect.left - padPx &&
      point.clientX <= rect.right + padPx &&
      point.clientY >= rect.top - padPx &&
      point.clientY <= rect.bottom + padPx
    );
  }

  private handleFootBreakTap(releasePoint?: { clientX: number; clientY: number }): void {
    if (this.isPointInsideButton(this.pubgFootPlaceBtnEl, releasePoint)) {
      this.callbacks.onToggleSkillMode?.();
      return;
    }
    this.callbacks.onBreakBlock?.();
  }

  private handleFootPlaceTap(releasePoint?: { clientX: number; clientY: number }): void {
    if (this.isPointInsideButton(this.pubgFootBreakBtnEl, releasePoint)) {
      this.callbacks.onToggleSkillMode?.();
      return;
    }
    if (this.footSkillMode) {
      this.callbacks.onToggleSkillMode?.();
      return;
    }
    this.callbacks.onPlaceBlock?.();
  }

  syncPlaceButtonMaterial(): void {
    const btn = this.pubgFootPlaceBtnEl;
    const swatch = this.pubgFootPlaceSwatchEl;
    const countEl = this.pubgFootPlaceCountEl;
    if (!btn || !swatch || !countEl) return;

    const blockId = this.host.getSelectedBlock();
    const spec = BLOCK_SPEC_BY_ID[blockId];
    if (spec && blockId !== this.lastPlaceSwatchBlock) {
      this.lastPlaceSwatchBlock = blockId;
      swatch.src = getBlockSwatchUrl(blockId);
      const isZh = getLang() === 'zh';
      const label = isZh ? spec.zhName : spec.enName;
      swatch.alt = label;
      btn.dataset.blockId = String(blockId);
      const actionLabel = this.footSkillMode
        ? isZh
          ? `切至建造 · ${label}`
          : `Build · ${label}`
        : isZh
          ? `放置 ${label}`
          : `Place ${label}`;
      btn.title = actionLabel;
      btn.setAttribute('aria-label', actionLabel);
    }

    const inv = this.host.getInventoryState();
    const rawQty = inv.counts[blockId];
    const hasCount = inv.hasCounts && typeof rawQty === 'number' && Number.isFinite(rawQty);
    if (!hasCount) {
      if (this.lastPlaceCountVisible) {
        this.lastPlaceCountVisible = false;
        this.lastPlaceCountText = '';
        this.lastPlaceCountZero = false;
        countEl.classList.add('is-hidden');
        countEl.classList.remove('is-zero');
      }
      return;
    }

    const qty = Math.max(0, Math.floor(rawQty));
    const text = qty > 99 ? '99+' : String(qty);
    const isZero = qty <= 0;
    if (!this.lastPlaceCountVisible) {
      this.lastPlaceCountVisible = true;
      countEl.classList.remove('is-hidden');
    }
    if (text !== this.lastPlaceCountText) {
      this.lastPlaceCountText = text;
      countEl.textContent = text;
    }
    if (isZero !== this.lastPlaceCountZero) {
      this.lastPlaceCountZero = isZero;
      countEl.classList.toggle('is-zero', isZero);
    }
  }

  refreshMaterialWheel(): void {
    this.materialWheel?.refresh();
  }

  syncInteractPrompt(cleanLabel: string | null, icon?: PixelIconId): void {
    if (!cleanLabel) {
      this.pubgFootInteractBtnEl?.classList.add('is-hidden');
      return;
    }
    if (this.pubgFootInteractBtnEl && this.pubgFootInteractIconEl) {
      const resolvedIcon: PixelIconId = icon ?? 'ctl_interact';
      this.pubgFootInteractIconEl.innerHTML = getPixelIconSvg(resolvedIcon, 'vm-pubg-icon');
      this.pubgFootInteractBtnEl.title = cleanLabel;
      this.pubgFootInteractBtnEl.setAttribute('aria-label', cleanLabel);
      this.pubgFootInteractBtnEl.classList.remove('is-hidden');
    }
  }

  syncRideItem(firstType: ItemType | null, count: number): void {
    if (!this.pubgRideItemBtnEl || !this.pubgRideItemIconEl || !this.pubgRideItemBadgeEl) return;

    if (firstType !== this.lastTouchItemType) {
      this.lastTouchItemType = firstType;
      if (!firstType) {
        this.pubgRideItemBtnEl.classList.add('is-empty');
        this.pubgRideItemBtnEl.classList.remove('is-ready');
        this.pubgRideItemBtnEl.title = 'Use Item';
        this.pubgRideItemBtnEl.setAttribute('aria-label', 'Use Item');
        this.pubgRideItemIconEl.innerHTML = getPixelIconSvg('ctl_item_use', 'vm-pubg-icon');
      } else {
        const label = itemName(firstType);
        this.pubgRideItemBtnEl.classList.remove('is-empty');
        this.pubgRideItemBtnEl.classList.add('is-ready');
        this.pubgRideItemBtnEl.title = label;
        this.pubgRideItemBtnEl.setAttribute('aria-label', label);
        this.pubgRideItemIconEl.innerHTML = getPixelIconSvg(ITEM_ICON_MAP[firstType], 'vm-pubg-icon');
      }
    }
    if (count !== this.lastTouchItemCount) {
      this.lastTouchItemCount = count;
      if (count > 1) {
        this.pubgRideItemBadgeEl.classList.remove('is-hidden');
        this.pubgRideItemBadgeEl.textContent = `x${count}`;
      } else {
        this.pubgRideItemBadgeEl.classList.add('is-hidden');
      }
    }
  }

  syncWeaponHighlight(weapon: WeaponType, swinging: boolean, weaponChanged: boolean): void {
    if (weaponChanged && this.pubgFootWeaponBtnEl && this.pubgFootWeaponIconEl) {
      const labelText = weaponName(weapon);
      this.pubgFootWeaponIconEl.innerHTML = getPixelIconSvg(WEAPON_ICON_MAP[weapon], 'vm-pubg-icon');
      this.pubgFootWeaponBtnEl.title = labelText;
      this.pubgFootWeaponBtnEl.setAttribute('aria-label', labelText);
    }
    this.pubgFootWeaponBtnEl?.classList.toggle('is-swinging', swinging);
  }

  initRadialWheels(extraWeaponTriggers: readonly (HTMLButtonElement | null)[]): void {
    this.extraWeaponTriggers = extraWeaponTriggers;

    const bindLazyTrigger = (
      btn: HTMLButtonElement | null,
      onTap: (releasePoint?: { clientX: number; clientY: number }) => void,
      isKeyboardCycle = false
    ): void => {
      if (!btn) return;
      if (isKeyboardCycle) {
        btn.addEventListener('click', (event: MouseEvent) => {
          event.stopPropagation();
          if (event.detail === 0) onTap();
        });
      }
      let activePid: number | null = null;
      let lastX = 0;
      let lastY = 0;
      let lastType = 'touch';
      const cleanupActive = (): void => {
        activePid = null;
        btn.classList.remove('is-pressed');
        window.removeEventListener('pointerup', onUp, true);
        window.removeEventListener('pointercancel', onCancel, true);
      };
      const onUp = (ev: PointerEvent): void => {
        if (ev.pointerId !== activePid) return;
        ev.preventDefault();
        ev.stopPropagation();
        cleanupActive();
        onTap({ clientX: ev.clientX, clientY: ev.clientY });
      };
      const onCancel = (ev: PointerEvent): void => {
        if (ev.pointerId !== activePid) return;
        cleanupActive();
      };
      const onDown = (e: PointerEvent): void => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        if (this.radialWheelCtor) return;
        e.preventDefault();
        e.stopPropagation();
        activePid = e.pointerId;
        lastX = e.clientX;
        lastY = e.clientY;
        lastType = e.pointerType;
        btn.classList.add('is-pressed');
        window.addEventListener('pointerup', onUp, { capture: true, passive: false });
        window.addEventListener('pointercancel', onCancel, { capture: true, passive: false });
        void this.ensureRadialWheelsLoaded().then(() => {
          if (activePid === e.pointerId && this.radialWheelCtor) {
            cleanupActive();
            try {
              btn.dispatchEvent(
                new PointerEvent('pointerdown', {
                  pointerId: e.pointerId,
                  pointerType: lastType,
                  clientX: lastX,
                  clientY: lastY,
                  button: 0,
                  bubbles: false,
                  cancelable: true,
                })
              );
            } catch {
              // Ignore synthetic dispatch failure in restricted environments
            }
          }
        });
      };
      const onCtx = (e: Event): void => {
        e.preventDefault();
      };
      btn.addEventListener('pointerdown', onDown, { passive: false });
      btn.addEventListener('contextmenu', onCtx);
      this.radialWheelStubCleanup.push(() => {
        cleanupActive();
        btn.removeEventListener('pointerdown', onDown);
        btn.removeEventListener('contextmenu', onCtx);
      });
    };

    const allWeaponTriggers: Array<HTMLButtonElement | null> = [
      ...extraWeaponTriggers,
      this.pubgFootWeaponBtnEl,
    ];
    for (const btn of allWeaponTriggers) {
      if (!btn) continue;
      bindLazyTrigger(
        btn,
        () => {
          const next = this.host.getNextUnlockedWeapon();
          this.host.onSelectWeaponFromWheel(next);
          btn.blur();
        },
        true
      );
    }

    bindLazyTrigger(this.pubgFootPlaceBtnEl, (releasePoint) => {
      this.handleFootPlaceTap(releasePoint);
    });
    bindLazyTrigger(this.pubgRideAttackBtnEl, () => {
      this.callbacks.onTouchInput?.({ attackAuto: true });
    });
    bindLazyTrigger(this.pubgFootBreakBtnEl, (releasePoint) => {
      this.handleFootBreakTap(releasePoint);
    });
  }

  private ensureRadialWheelsLoaded(): Promise<void> {
    if (this.radialWheelCtor) return Promise.resolve();
    if (!this.radialWheelsLoading) {
      this.radialWheelsLoading = import('../RadialWheelOverlay')
        .then(({ RadialWheelOverlay: Ctor }) => {
          this.radialWheelCtor = Ctor;
          for (const dispose of this.radialWheelStubCleanup) dispose();
          this.radialWheelStubCleanup.length = 0;

          this.weaponWheel = new Ctor({
            storageKey: 'vm-weapon-wheel-v1',
            kind: 'weapon',
            container: this.rootEl,
            getLayers: () => [
              {
                label: 'WEAPON',
                items: this.host.getUnlockedWeapons().map((id) => ({
                  id: String(id),
                  label: weaponName(id),
                  iconSvg: getPixelIconSvg(WEAPON_ICON_MAP[id], 'vm-icon-sm'),
                })),
              },
            ],
            onOpen: () => this.callbacks.onWheelOpen?.(),
            onHoverChange: (sel, meta) => {
              if (sel) this.callbacks.onWheelTick?.(sel.layer, Boolean(meta?.isLayerSwitch));
            },
            onClose: (info) => this.callbacks.onWheelClose?.(Boolean(info?.cancelled)),
            onSelect: (sel) => {
              const weapon = Number(sel.item.id) as WeaponType;
              if (!this.host.getUnlockedWeapons().includes(weapon)) return;
              this.callbacks.onWheelConfirm?.();
              this.host.onSelectWeaponFromWheel(weapon);
            },
          });

          const allWeaponTriggers: Array<HTMLButtonElement | null> = [
            ...this.extraWeaponTriggers,
            this.pubgFootWeaponBtnEl,
          ];
          for (const btn of allWeaponTriggers) {
            if (!btn) continue;
            const cycle = (): void => {
              const next = this.host.getNextUnlockedWeapon();
              this.host.onSelectWeaponFromWheel(next);
              btn.blur();
            };
            this.weaponWheel.bindTrigger(btn, {
              canOpenWheel: () => !Ctor.isAnyWheelOpen(),
              onTap: cycle,
            });
          }

          this.materialWheel = new Ctor({
            storageKey: MATERIAL_WHEEL_STORAGE_KEY,
            kind: 'material',
            container: this.rootEl,
            longPressMs: 220,
            defaultLayer: 0,
            defaultSlots: [2, 0],
            allowSelectDisabled: true,
            getLayers: () => this.buildMaterialWheelLayers(),
            onOpen: () => {
              this.callbacks.onWheelOpen?.();
            },
            onHoverChange: (sel: RadialWheelSelection | null, meta?: RadialWheelHoverMeta) => {
              if (!sel) return;
              this.callbacks.onWheelTick?.(sel.layer, Boolean(meta?.isLayerSwitch));
            },
            onClose: (info?: RadialWheelCloseInfo) => {
              this.callbacks.onWheelClose?.(Boolean(info?.cancelled));
            },
            onSelect: (sel: RadialWheelSelection) => {
              this.callbacks.onWheelConfirm?.();
              const parsed = Number(sel.item.id);
              if (!Number.isInteger(parsed) || parsed < 1 || parsed > 10) return;
              const blockId = parsed as BlockType;
              this.host.onSelectBlockFromWheel(blockId);
              if (this.footSkillMode) {
                this.callbacks.onToggleSkillMode?.();
              }
            },
          });

          if (this.pubgFootPlaceBtnEl) {
            this.materialWheel.bindTrigger(this.pubgFootPlaceBtnEl, {
              onTap: (_heldMs, releasePoint) => {
                this.handleFootPlaceTap(releasePoint);
              },
              canOpenWheel: () => this.host.isOnFoot() && !this.isWeaponWheelOpen(),
            });
          }

          this.skillWheel = new Ctor({
            storageKey: SKILL_WHEEL_STORAGE_KEY,
            kind: 'skill',
            container: this.rootEl,
            longPressMs: 220,
            defaultLayer: 0,
            defaultSlots: [0, 0],
            allowSelectDisabled: true,
            enableDirectionalAim: true,
            getLayers: () => this.buildSkillWheelLayers(),
            onOpen: () => {
              this.callbacks.onWheelOpen?.();
            },
            onHoverChange: (sel: RadialWheelSelection | null, meta?: RadialWheelHoverMeta) => {
              if (!sel) return;
              this.callbacks.onWheelTick?.(
                sel.layer,
                Boolean(meta?.isLayerSwitch || meta?.enteringAim)
              );
            },
            onActivate: () => {
              this.callbacks.onWheelLock?.();
            },
            onAimChange: (sel: RadialWheelSelection, aim: RadialWheelAim | null) => {
              const abilityId = sel.item.id as AbilityId;
              this.callbacks.onSkillWheelAimChange?.(abilityId, aim);
            },
            onClose: (info?: RadialWheelCloseInfo) => {
              this.callbacks.onWheelClose?.(Boolean(info?.cancelled));
            },
            onSelect: (sel: RadialWheelSelection, aim?: RadialWheelAim | null) => {
              this.callbacks.onWheelConfirm?.();
              const abilityId = sel.item.id as AbilityId;
              this.callbacks.onCastAbility?.(abilityId, aim ?? null);
            },
          });

          if (this.pubgRideAttackBtnEl) {
            this.skillWheel.bindTrigger(this.pubgRideAttackBtnEl, {
              onTap: () => {
                this.callbacks.onTouchInput?.({ attackAuto: true });
              },
              canOpenWheel: () => !this.host.isOnFoot() && !this.isWeaponWheelOpen(),
            });
          }

          if (this.pubgFootBreakBtnEl) {
            this.skillWheel.bindTrigger(this.pubgFootBreakBtnEl, {
              onTap: (_heldMs, releasePoint) => {
                this.handleFootBreakTap(releasePoint);
              },
              canOpenWheel: () => this.host.isOnFoot() && !this.isWeaponWheelOpen(),
            });
          }
        })
        .catch(() => {
          this.radialWheelsLoading = null;
        });
    }
    return this.radialWheelsLoading;
  }

  getSavedMaterialBlock(): BlockType | null {
    if (this.materialWheel) {
      const sel = this.materialWheel.getSavedSelection();
      if (!sel) return null;
      const id = Number(sel.item.id);
      if (Number.isInteger(id) && id >= 1 && id <= 10) {
        return id as BlockType;
      }
      return null;
    }
    try {
      const raw = window.localStorage.getItem(MATERIAL_WHEEL_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as { layer?: number; slots?: number[] };
      const layers = this.buildMaterialWheelLayers();
      const layerIdx = Math.max(0, Math.min(layers.length - 1, Math.floor(parsed.layer ?? 0)));
      const items = layers[layerIdx]?.items ?? [];
      if (items.length === 0) return null;
      const rawSlot = Array.isArray(parsed.slots) ? parsed.slots[layerIdx] : 0;
      const slotIdx = Math.max(0, Math.min(items.length - 1, Math.floor(rawSlot ?? 0)));
      const id = Number(items[slotIdx]?.id);
      return Number.isInteger(id) && id >= 1 && id <= 10 ? (id as BlockType) : null;
    } catch {
      return null;
    }
  }

  hasStoredMaterialWheelSelection(): boolean {
    try {
      return window.localStorage.getItem(MATERIAL_WHEEL_STORAGE_KEY) !== null;
    } catch {
      return false;
    }
  }

  cancelRadialWheels(): void {
    this.materialWheel?.cancel();
    this.skillWheel?.cancel();
    this.weaponWheel?.cancel();
  }

  isWeaponWheelOpen(): boolean {
    return this.weaponWheel?.isOpen() ?? false;
  }

  isRadialWheelOpen(): boolean {
    return this.radialWheelCtor?.isAnyWheelOpen() ?? false;
  }

  isRadialWheelPointer(pointerId: number): boolean {
    return this.radialWheelCtor?.isAnyPointerOwned(pointerId) ?? false;
  }

  toggleGyro(): void {
    if (this.gyroEnabled) {
      this.disableGyro(true);
      return;
    }

    if (typeof window === 'undefined' || typeof DeviceOrientationEvent === 'undefined') {
      this.host.showToast(t('noGyro'), 'red', 'warning');
      return;
    }

    const doe = DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };

    if (typeof doe.requestPermission === 'function') {
      doe
        .requestPermission()
        .then((res) => {
          if (res === 'granted') {
            this.enableGyroListener();
          } else {
            this.host.showToast(t('noGyro'), 'red', 'warning');
          }
        })
        .catch(() => {
          this.host.showToast(t('noGyro'), 'red', 'warning');
        });
      return;
    }

    this.enableGyroListener();
  }

  onOrientationChange(): void {
    if (this.gyroEnabled) {
      this.gyroBaseline = null;
    }
  }

  applyLocale(activeWeapon: WeaponType, dismountText: string): void {
    const activeWeaponName = weaponName(activeWeapon);
    if (this.pubgFootWeaponBtnEl) {
      this.pubgFootWeaponBtnEl.title = activeWeaponName;
      this.pubgFootWeaponBtnEl.setAttribute('aria-label', activeWeaponName);
    }
    if (this.pubgRideDismountBtnEl) {
      this.pubgRideDismountBtnEl.title = t('dismountBtn');
      this.pubgRideDismountBtnEl.setAttribute('aria-label', t('dismountBtn'));
    }
    if (this.pubgFootMountBtnEl) {
      this.pubgFootMountBtnEl.title = dismountText;
      this.pubgFootMountBtnEl.setAttribute('aria-label', dismountText);
    }
    this.lastPlaceSwatchBlock = null;
    this.syncFootSkillMode(this.footSkillMode, true);
    this.materialWheel?.refresh();
    this.skillWheel?.refresh();
  }

  private enableGyroListener(): void {
    if (this.gyroEnabled) return;
    this.gyroEnabled = true;
    this.gyroHasData = false;
    this.gyroBaseline = null;
    this.gyroSmoothed = 0;

    this.host.onGyroActiveChanged(true);
    this.rootEl.classList.add('vm-gyro-on');

    window.addEventListener('deviceorientation', this.onDeviceOrientation, { passive: true });

    if (this.gyroSensorTimer !== null) {
      window.clearTimeout(this.gyroSensorTimer);
    }
    this.gyroSensorTimer = window.setTimeout(() => {
      this.gyroSensorTimer = null;
      if (this.gyroEnabled && !this.gyroHasData) {
        this.disableGyro(false);
        this.host.showToast(t('noGyro'), 'red', 'warning');
      }
    }, GYRO_SENSOR_TIMEOUT_MS);
  }

  private disableGyro(showOffToast: boolean): void {
    if (this.gyroSensorTimer !== null) {
      window.clearTimeout(this.gyroSensorTimer);
      this.gyroSensorTimer = null;
    }
    if (this.gyroEnabled) {
      window.removeEventListener('deviceorientation', this.onDeviceOrientation);
    }

    this.gyroEnabled = false;
    this.gyroHasData = false;
    this.gyroBaseline = null;
    this.gyroSmoothed = 0;

    this.host.onGyroActiveChanged(false);
    this.rootEl.classList.remove('vm-gyro-on');
    this.callbacks.onGyroSteer(null);

    if (showOffToast) {
      this.host.showToast(t('gyroOff'), 'gold', 'gyro');
    }
  }

  private buildMaterialWheelLayers(): readonly RadialWheelLayer[] {
    const isZh = getLang() === 'zh';
    const inv = this.host.getInventoryState();
    const makeItem = (spec: (typeof BLOCK_SPECS)[number]): RadialWheelItem => {
      const hexColor = `#${spec.particleHex.toString(16).padStart(6, '0')}`;
      const rawQty = inv.counts[spec.id];
      const hasQty = inv.hasCounts && typeof rawQty === 'number' && Number.isFinite(rawQty);
      const qty = hasQty ? Math.max(0, Math.floor(rawQty)) : null;
      return {
        id: String(spec.id),
        label: isZh ? spec.zhName : spec.enName,
        shortLabel: isZh ? BLOCK_SHORT_ZH[spec.id] : BLOCK_SHORT_EN[spec.id],
        accentColor: hexColor,
        swatchUrl: getBlockSwatchUrl(spec.id),
        swatchColor: hexColor,
        badgeText: qty !== null ? (qty > 99 ? '99+' : String(qty)) : undefined,
        isDisabled: qty !== null && qty <= 0,
      };
    };

    return [
      {
        label: 'L1',
        items: BLOCK_SPECS.slice(0, 5).map(makeItem),
      },
      {
        label: 'L2',
        items: BLOCK_SPECS.slice(5, 10).map(makeItem),
      },
    ];
  }

  private buildSkillWheelLayers(): readonly RadialWheelLayer[] {
    const isZh = getLang() === 'zh';
    const makeItem = (spec: (typeof ABILITY_SPECS)[number]): RadialWheelItem => {
      const cd = this.callbacks.getAbilityCooldown?.(spec.id) ?? null;
      const rem = cd ? Math.max(0, cd.remaining) : 0;
      const cooling = rem > 0.05;
      const badgeText = cooling
        ? rem >= 10
          ? `${Math.ceil(rem)}s`
          : `${rem.toFixed(1)}s`
        : undefined;
      return {
        id: spec.id,
        label: isZh ? spec.zhName : spec.enName,
        shortLabel: isZh ? ABILITY_SHORT_ZH[spec.id] : ABILITY_SHORT_EN[spec.id],
        accentColor: spec.color,
        iconSvg: ABILITY_GLYPHS[spec.id],
        badgeText,
        isDisabled: cooling,
      };
    };

    return [
      {
        label: 'L1',
        items: ABILITY_SPECS.slice(0, 5).map(makeItem),
      },
      {
        label: 'L2',
        items: ABILITY_SPECS.slice(5, 10).map(makeItem),
      },
    ];
  }

  private buildTouchControls(): HTMLDivElement {
    const layer = document.createElement('div');
    layer.className = 'vm-touch-layer';

    // -----------------------------------------------------------------------
    // A. PUBG MOBILE LEFT-THUMB FLOATING ANALOG VIRTUAL JOYSTICK
    // -----------------------------------------------------------------------
    const joyZone = document.createElement('div');
    joyZone.className = 'vm-joy-zone';
    joyZone.dataset.hudPanel = 'joy-left';

    const leftStick = document.createElement('div');
    leftStick.className = 'vm-joy vm-joy-left';
    leftStick.setAttribute('aria-label', 'Move joystick');

    const sprintBadge = document.createElement('span');
    sprintBadge.className = 'vm-joy-sprint-badge';
    sprintBadge.setAttribute('aria-hidden', 'true');
    sprintBadge.innerHTML = getPixelIconSvg(
      this.host.isOnFoot() ? 'ctl_sprint' : 'ctl_nitro',
      'vm-icon-xs'
    );
    this.joySprintBadgeEl = sprintBadge;

    const ticks = document.createElement('span');
    ticks.className = 'vm-joy-ticks';
    ticks.setAttribute('aria-hidden', 'true');

    const leftKnob = document.createElement('span');
    leftKnob.className = 'vm-joy-knob vm-joy-knob-left';

    leftStick.append(sprintBadge, ticks, leftKnob);
    joyZone.appendChild(leftStick);

    let leftPid: number | null = null;
    let leftEngaged = false;
    let leftMouseHadButtons = false;
    let leftCx = 0;
    let leftCy = 0;
    let leftMaxR = 38;
    let lastSprintLock = false;

    const updateLeftStick = (clientX: number, clientY: number): void => {
      const rawDx = clientX - leftCx;
      const rawDy = clientY - leftCy;
      const dist = Math.hypot(rawDx, rawDy);
      const scale = dist > leftMaxR && dist > 0 ? leftMaxR / dist : 1;
      const dx = rawDx * scale;
      const dy = rawDy * scale;

      leftKnob.style.transform = `translate3d(${Math.round(dx)}px, ${Math.round(dy)}px, 0)`;

      const nx = leftMaxR > 0 ? dx / leftMaxR : 0;
      const ny = leftMaxR > 0 ? dy / leftMaxR : 0;
      const distRatio = Math.min(1, Math.hypot(nx, ny));

      const sprintLock = ny < -0.78;
      if (sprintLock !== lastSprintLock) {
        lastSprintLock = sprintLock;
        leftStick.classList.toggle('is-sprint-lock', sprintLock);
      }

      if (this.host.isOnFoot()) {
        let fwd = 0;
        let strafe = 0;
        if (distRatio > 0.12) {
          const mag = Math.min(1, (distRatio - 0.12) / 0.88);
          fwd = (-ny / distRatio) * mag;
          strafe = (nx / distRatio) * mag;
        }
        this.callbacks.onFootTouchInput?.({
          forward: fwd,
          strafe,
          sprint: distRatio > 0.82 && ny < -0.35,
        });
        return;
      }

      const absX = Math.abs(nx);
      let steer = 0;
      if (absX > 0.12) {
        steer = Math.sign(nx) * Math.min(1, (absX - 0.12) / 0.88);
        steer = Math.round(steer * 1000) / 1000;
      }

      this.joyNitro = ny < -0.82;
      this.joyBrake = ny > 0.78;
      this.callbacks.onTouchInput?.({
        analogSteer: steer,
        nitro: this.joyNitro || this.btnNitro,
        brake: this.joyBrake || this.btnBrake,
      });
    };

    const resetLeftStick = (): void => {
      const prevPid = leftPid;
      const wasEngaged =
        leftEngaged ||
        prevPid !== null ||
        this.joyNitro ||
        this.joyBrake ||
        leftStick.classList.contains('is-active');

      leftPid = null;
      leftEngaged = false;
      leftMouseHadButtons = false;
      lastSprintLock = false;
      this.joyNitro = false;
      this.joyBrake = false;
      leftStick.classList.remove('is-active', 'is-sprint-lock', 'is-sprinting');
      leftStick.style.transform = '';
      leftKnob.style.transform = 'translate3d(0, 0, 0)';

      if (prevPid !== null) {
        try {
          if (joyZone.hasPointerCapture(prevPid)) {
            joyZone.releasePointerCapture(prevPid);
          }
        } catch {
          // Ignore synthetic or already-released pointer captures
        }
      }

      if (wasEngaged) {
        this.callbacks.onFootTouchInput?.({ forward: 0, strafe: 0, sprint: false });
        this.callbacks.onTouchInput?.({
          analogSteer: null,
          left: false,
          right: false,
          nitro: this.btnNitro,
          brake: this.btnBrake,
        });
      }
    };
    this.resetLeftStickFn = resetLeftStick;

    joyZone.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      if (this.isRadialWheelPointer(e.pointerId)) return;
      // Recover automatically from any stale/missed-release pointer instead of deadlocking
      if (leftPid !== null) {
        resetLeftStick();
      }
      leftPid = e.pointerId;
      leftEngaged = true;
      leftMouseHadButtons = e.pointerType === 'mouse' && (e.buttons & 1) !== 0;
      try {
        joyZone.setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic events
      }

      // Measure resting stick position before floating it near the touch point
      leftStick.style.transform = '';
      const zoneRect = joyZone.getBoundingClientRect();
      const stickRect = leftStick.getBoundingClientRect();
      const stickW = Math.max(88, stickRect.width || 116);
      const stickH = Math.max(88, stickRect.height || 116);
      const restCx = stickRect.left + stickW * 0.5;
      const restCy = stickRect.top + stickH * 0.5;

      const minCx = zoneRect.left + stickW * 0.5;
      const maxCx = Math.max(minCx, zoneRect.right - stickW * 0.5);
      const minCy = zoneRect.top + stickH * 0.5;
      const maxCy = Math.max(minCy, zoneRect.bottom - stickH * 0.5);

      const targetCx = Math.max(minCx, Math.min(maxCx, e.clientX));
      const targetCy = Math.max(minCy, Math.min(maxCy, e.clientY));
      const ox = Math.round(targetCx - restCx);
      const oy = Math.round(targetCy - restCy);

      leftStick.style.transform = `translate3d(${ox}px, ${oy}px, 0)`;
      leftCx = targetCx;
      leftCy = targetCy;
      leftMaxR = Math.max(24, stickW * 0.36);
      leftStick.classList.add('is-active');
      updateLeftStick(e.clientX, e.clientY);
    });

    joyZone.addEventListener('pointermove', (e: PointerEvent) => {
      if (e.pointerId !== leftPid) return;
      if (
        e.pointerType === 'mouse' &&
        (e.buttons & 1) === 0 &&
        (e.isTrusted || leftMouseHadButtons)
      ) {
        resetLeftStick();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      updateLeftStick(e.clientX, e.clientY);
    });

    const onLeftRelease = (e: PointerEvent): void => {
      if (e.pointerId !== leftPid) return;
      e.preventDefault();
      e.stopPropagation();
      resetLeftStick();
    };
    joyZone.addEventListener('pointerup', onLeftRelease);
    joyZone.addEventListener('pointercancel', onLeftRelease);
    joyZone.addEventListener('lostpointercapture', onLeftRelease);
    joyZone.addEventListener('contextmenu', (e: Event) => {
      e.preventDefault();
      if (leftPid !== null || leftEngaged) {
        resetLeftStick();
      }
    });

    // Global anti-stuck safety nets for missed releases, off-screen drags, OS gestures, & tab switches
    window.addEventListener('pointermove', (e: PointerEvent) => {
      if (leftPid === null || e.pointerId !== leftPid) return;
      if (
        e.pointerType === 'mouse' &&
        (e.buttons & 1) === 0 &&
        (e.isTrusted || leftMouseHadButtons)
      ) {
        resetLeftStick();
        return;
      }
      updateLeftStick(e.clientX, e.clientY);
    });
    const onWindowPointerRelease = (e: PointerEvent): void => {
      if (leftPid === null || e.pointerId !== leftPid) return;
      resetLeftStick();
    };
    window.addEventListener('pointerup', onWindowPointerRelease, true);
    window.addEventListener('pointercancel', onWindowPointerRelease, true);
    window.addEventListener('blur', () => {
      if (leftPid !== null || leftEngaged) {
        resetLeftStick();
      }
    });
    window.addEventListener('contextmenu', () => {
      if (leftPid !== null || leftEngaged) {
        resetLeftStick();
      }
    });
    const onWindowTouchEnd = (e: TouchEvent): void => {
      if (leftPid !== null && e.touches.length === 0) {
        resetLeftStick();
      }
    };
    window.addEventListener('touchend', onWindowTouchEnd, { passive: true, capture: true });
    window.addEventListener('touchcancel', onWindowTouchEnd, { passive: true, capture: true });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && (leftPid !== null || leftEngaged)) {
        resetLeftStick();
      }
    });

    // Helper for circular PUBG Mobile action buttons (zero text labels)
    const makePubgBtn = (
      className: string,
      action: string,
      iconId: PixelIconId,
      ariaLabel: string
    ): { btn: HTMLButtonElement; iconWrap: HTMLSpanElement } => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = className;
      btn.dataset.hudAction = action;
      btn.setAttribute('aria-label', ariaLabel);
      btn.title = ariaLabel;
      const iconWrap = document.createElement('span');
      iconWrap.className = 'vm-pubg-icon-wrap';
      iconWrap.innerHTML = getPixelIconSvg(iconId, 'vm-pubg-icon');
      btn.appendChild(iconWrap);
      return { btn, iconWrap };
    };

    const bindTapBtn = (btn: HTMLButtonElement, onTap: () => void): void => {
      let activePid: number | null = null;
      btn.addEventListener('pointerdown', (e: PointerEvent) => {
        e.preventDefault();
        e.stopPropagation();
        if (activePid !== null || this.isRadialWheelPointer(e.pointerId)) return;
        activePid = e.pointerId;
        try {
          btn.setPointerCapture(e.pointerId);
        } catch {
          // Ignore synthetic events
        }
        btn.classList.add('is-pressed');
        onTap();
      });
      const clearPress = (e: PointerEvent): void => {
        if (e.pointerId !== activePid) return;
        e.preventDefault();
        e.stopPropagation();
        activePid = null;
        btn.classList.remove('is-pressed');
      };
      btn.addEventListener('pointerup', clearPress);
      btn.addEventListener('pointercancel', clearPress);
      btn.addEventListener('lostpointercapture', clearPress);
    };

    const bindHoldBtn = (
      btn: HTMLButtonElement,
      onChange: (pressed: boolean) => void,
      canHandle?: () => boolean
    ): void => {
      let activePid: number | null = null;
      btn.addEventListener('pointerdown', (e: PointerEvent) => {
        if (canHandle && !canHandle()) return;
        e.preventDefault();
        e.stopPropagation();
        if (activePid !== null || this.isRadialWheelPointer(e.pointerId)) return;
        activePid = e.pointerId;
        try {
          btn.setPointerCapture(e.pointerId);
        } catch {
          // Ignore synthetic events
        }
        btn.classList.add('is-pressed');
        onChange(true);
      });
      const release = (e: PointerEvent): void => {
        if (e.pointerId !== activePid) return;
        e.preventDefault();
        e.stopPropagation();
        activePid = null;
        btn.classList.remove('is-pressed');
        onChange(false);
      };
      btn.addEventListener('pointerup', release);
      btn.addEventListener('pointercancel', release);
      btn.addEventListener('lostpointercapture', release);
    };

    // -----------------------------------------------------------------------
    // B1. RIGHT-THUMB RADIAL CLUSTER — RIDING MODE
    // -----------------------------------------------------------------------
    const rideCluster = document.createElement('div');
    rideCluster.className = 'vm-pubg-cluster vm-pubg-cluster--ride';
    rideCluster.dataset.hudPanel = 'pubg-ride';

    const rideAttack = makePubgBtn(
      'vm-pubg-btn vm-pubg-btn--primary vm-pubg-ride-attack',
      'pubg-ride-attack',
      'ctl_attack',
      'Attack / Hold for Skills'
    );
    this.pubgRideAttackBtnEl = rideAttack.btn;

    const rideNitro = makePubgBtn(
      'vm-pubg-btn vm-pubg-ride-nitro',
      'pubg-ride-nitro',
      'ctl_nitro',
      'Nitro Boost'
    );
    bindHoldBtn(rideNitro.btn, (pressed) => {
      this.btnNitro = pressed;
      this.callbacks.onTouchInput?.({ nitro: this.joyNitro || this.btnNitro });
    });

    const rideBrake = makePubgBtn(
      'vm-pubg-btn vm-pubg-ride-brake',
      'pubg-ride-brake',
      'ctl_brake',
      'Brake'
    );
    bindHoldBtn(rideBrake.btn, (pressed) => {
      this.btnBrake = pressed;
      this.callbacks.onTouchInput?.({ brake: this.joyBrake || this.btnBrake });
    });

    const rideWheelie = makePubgBtn(
      'vm-pubg-btn vm-pubg-ride-wheelie',
      'pubg-ride-wheelie',
      'ctl_wheelie',
      'Wheelie'
    );
    bindHoldBtn(rideWheelie.btn, (pressed) => {
      this.callbacks.onTouchInput?.({ wheelie: pressed });
    });

    const rideItem = makePubgBtn(
      'vm-pubg-btn vm-pubg-ride-item is-empty',
      'pubg-ride-item',
      'ctl_item_use',
      'Use Item'
    );
    const rideItemBadge = document.createElement('span');
    rideItemBadge.className = 'vm-pubg-badge is-hidden';
    rideItem.btn.appendChild(rideItemBadge);
    this.pubgRideItemBtnEl = rideItem.btn;
    this.pubgRideItemIconEl = rideItem.iconWrap;
    this.pubgRideItemBadgeEl = rideItemBadge;
    bindTapBtn(rideItem.btn, () => {
      if (this.host.canUseRideItem()) {
        this.callbacks.onUseItem(0);
      }
    });

    const rideDismount = makePubgBtn(
      'vm-pubg-btn vm-pubg-btn--sm vm-pubg-ride-dismount',
      'pubg-ride-dismount',
      'ctl_dismount',
      t('dismountBtn')
    );
    this.pubgRideDismountBtnEl = rideDismount.btn;
    bindTapBtn(rideDismount.btn, () => {
      this.callbacks.onToggleDismount?.();
    });

    rideCluster.append(
      rideAttack.btn,
      rideNitro.btn,
      rideBrake.btn,
      rideWheelie.btn,
      rideItem.btn,
      rideDismount.btn
    );

    // -----------------------------------------------------------------------
    // B2. RIGHT-THUMB RADIAL CLUSTER — ON-FOOT MODE
    // -----------------------------------------------------------------------
    const footCluster = document.createElement('div');
    footCluster.className = 'vm-pubg-cluster vm-pubg-cluster--foot';
    footCluster.dataset.hudPanel = 'pubg-foot';
    footCluster.dataset.footMode = 'attack';
    this.pubgFootClusterEl = footCluster;

    const footBreak = makePubgBtn(
      'vm-pubg-btn vm-pubg-btn--primary vm-pubg-foot-break',
      'pubg-foot-break',
      'ctl_attack',
      'Attack · Hold for Skills'
    );
    this.pubgFootBreakBtnEl = footBreak.btn;
    this.pubgFootBreakIconEl = footBreak.iconWrap;

    const footJump = makePubgBtn(
      'vm-pubg-btn vm-pubg-foot-jump',
      'pubg-foot-jump',
      'ctl_jump',
      'Jump · Hold for Actions'
    );
    this.pubgFootJumpBtnEl = footJump.btn;
    bindHoldBtn(
      footJump.btn,
      (pressed) => {
        this.callbacks.onFootTouchInput?.({ jump: pressed });
      },
      () => !this.footJumpWheelBound
    );

    const footPlace = makePubgBtn(
      'vm-pubg-btn vm-pubg-foot-place',
      'pubg-foot-place',
      'ctl_place',
      'Place Block · Hold for Materials'
    );
    const placeSwatch = document.createElement('img');
    placeSwatch.className = 'vm-pubg-place-swatch';
    placeSwatch.draggable = false;
    placeSwatch.alt = '';
    const placeCount = document.createElement('span');
    placeCount.className = 'vm-pubg-place-count is-hidden';
    footPlace.btn.append(placeSwatch, placeCount);
    this.pubgFootPlaceBtnEl = footPlace.btn;
    this.pubgFootPlaceSwatchEl = placeSwatch;
    this.pubgFootPlaceCountEl = placeCount;

    const footWeapon = makePubgBtn(
      'vm-pubg-btn vm-pubg-btn--sm vm-pubg-foot-weapon',
      'pubg-foot-weapon',
      WEAPON_ICON_MAP[WEAPONS[0].id],
      weaponName(WEAPONS[0].id)
    );
    this.pubgFootWeaponBtnEl = footWeapon.btn;
    this.pubgFootWeaponIconEl = footWeapon.iconWrap;

    const footInteract = makePubgBtn(
      'vm-pubg-btn vm-pubg-foot-interact is-hidden',
      'pubg-foot-interact',
      'ctl_interact',
      t('interactBtn')
    );
    this.pubgFootInteractBtnEl = footInteract.btn;
    this.pubgFootInteractIconEl = footInteract.iconWrap;
    bindTapBtn(footInteract.btn, () => {
      this.callbacks.onInteract?.();
    });

    const footMount = makePubgBtn(
      'vm-pubg-btn vm-pubg-btn--sm vm-pubg-foot-mount',
      'pubg-foot-mount',
      'ctl_mount',
      t('mountBtn')
    );
    this.pubgFootMountBtnEl = footMount.btn;
    bindTapBtn(footMount.btn, () => {
      this.callbacks.onToggleDismount?.();
    });

    const footModeSwap = makePubgBtn(
      'vm-pubg-btn vm-pubg-btn--xs vm-pubg-foot-mode-swap',
      'pubg-foot-mode-swap',
      'ctl_mode_swap',
      'Swap Attack / Build Mode'
    );
    this.pubgFootModeSwapBtnEl = footModeSwap.btn;
    bindTapBtn(footModeSwap.btn, () => {
      this.callbacks.onToggleSkillMode?.();
    });
    footModeSwap.btn.addEventListener('click', (event: MouseEvent) => {
      event.stopPropagation();
      if (event.detail === 0) {
        this.callbacks.onToggleSkillMode?.();
      }
    });

    footCluster.append(
      footBreak.btn,
      footJump.btn,
      footPlace.btn,
      footModeSwap.btn,
      footWeapon.btn,
      footInteract.btn,
      footMount.btn
    );

    layer.append(joyZone, rideCluster, footCluster);
    return layer;
  }
}
