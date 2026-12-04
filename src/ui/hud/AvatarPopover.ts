import {
  AVATAR_COUNT,
  PIXEL_AVATARS,
  getAvatarDataUrl,
  getAvatarVersion,
  getCustomAvatarDataUrl,
  getRiderAvatarDataUrl,
} from '../../game/PixelAvatars';
import type { RiderRenderState } from '../../game/types';
import { getLang, t } from '../../i18n';
import { getPixelIconSvg } from '../PixelIcons';
import { getRiderColor, normalizeAvatarIdx, type HudCallbacks } from './types';

export interface AvatarPopoverHost {
  onBeforeOpen(): void;
  onOpenChanged(open: boolean): void;
}

export class AvatarPopover {
  readonly riderPillEl: HTMLDivElement;

  private readonly callbacks: HudCallbacks;
  private readonly host: AvatarPopoverHost;
  private readonly avatarBtnEl: HTMLButtonElement;
  private readonly avatarImgEl: HTMLImageElement;
  private readonly ringHpArcEl: SVGPathElement;
  private readonly ringNitroArcEl: SVGPathElement;
  private readonly avatarPopoverEl: HTMLDivElement;
  private readonly avatarOptEls: HTMLButtonElement[] = [];
  private avatarUploadLabelEl: HTMLSpanElement | null = null;
  private avatarResetBtnEl: HTMLButtonElement | null = null;
  private avatarNameInputEl: HTMLInputElement | null = null;
  private readonly nameplateEl: HTMLDivElement;
  private readonly nameTextEl: HTMLSpanElement;
  private readonly nameInputEl: HTMLInputElement;

  private currentName: string;
  private currentColorIdx: number;
  private currentAvatarIdx: number;
  private localRiderId = '';
  private lastLocalAvatarVer = -1;
  private lastRingHpPct = -1;
  private lastRingHpTier = '';
  private lastRingNitroPct = -1;
  private lastRingNitroActive = false;
  private editingName = false;
  private open = false;
  private built = false;

  constructor(
    initialName: string,
    colorIdx: number,
    initialAvatar: number,
    callbacks: HudCallbacks,
    host: AvatarPopoverHost
  ) {
    this.callbacks = callbacks;
    this.host = host;
    this.currentName = initialName.trim().slice(0, 14) || 'RIDER';
    this.currentColorIdx = colorIdx;
    this.currentAvatarIdx = normalizeAvatarIdx(initialAvatar);

    this.riderPillEl = document.createElement('div');
    this.riderPillEl.className = 'vm-rider-pill';

    this.avatarBtnEl = document.createElement('button');
    this.avatarBtnEl.type = 'button';
    this.avatarBtnEl.className = 'vm-avatar-btn';
    this.avatarBtnEl.dataset.hudAction = 'avatar-picker';
    this.avatarBtnEl.title = 'Avatar';
    this.avatarBtnEl.setAttribute('aria-label', 'Select avatar');
    this.avatarBtnEl.setAttribute('aria-expanded', 'false');
    this.avatarBtnEl.style.borderColor = getRiderColor(colorIdx, false);

    this.avatarImgEl = document.createElement('img');
    this.avatarImgEl.className = 'hud-avatar-img';
    this.avatarImgEl.width = 28;
    this.avatarImgEl.height = 28;
    this.avatarImgEl.alt = '';
    this.avatarImgEl.draggable = false;
    this.avatarImgEl.src = getAvatarDataUrl(this.currentAvatarIdx, 1);

    // Mobile circular dual-arc ring border: Left half = HP (red), Right half = Nitro (cyan-blue)
    const SVG_NS = 'http://www.w3.org/2000/svg';
    const ringSvg = document.createElementNS(SVG_NS, 'svg');
    ringSvg.setAttribute('class', 'vm-avatar-ring');
    ringSvg.setAttribute('viewBox', '0 0 44 44');
    ringSvg.setAttribute('aria-hidden', 'true');

    const hpPathD = 'M 17.95 41.07 A 19.5 19.5 0 0 1 17.95 2.93';
    const nitroPathD = 'M 26.05 41.07 A 19.5 19.5 0 0 0 26.05 2.93';

    const makeArc = (cls: string, d: string, pathLen?: string): SVGPathElement => {
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('class', cls);
      p.setAttribute('d', d);
      if (pathLen) p.setAttribute('pathLength', pathLen);
      return p;
    };

    const hpTrack = makeArc('vm-avatar-ring-track vm-avatar-ring-track--hp', hpPathD);
    const nitroTrack = makeArc('vm-avatar-ring-track vm-avatar-ring-track--nitro', nitroPathD);
    this.ringHpArcEl = makeArc('vm-avatar-ring-fill vm-avatar-ring-fill--hp', hpPathD, '100');
    this.ringHpArcEl.style.strokeDasharray = '100';
    this.ringHpArcEl.style.strokeDashoffset = '0';
    this.ringNitroArcEl = makeArc(
      'vm-avatar-ring-fill vm-avatar-ring-fill--nitro',
      nitroPathD,
      '100'
    );
    this.ringNitroArcEl.style.strokeDasharray = '100';
    this.ringNitroArcEl.style.strokeDashoffset = '0';

    ringSvg.append(hpTrack, nitroTrack, this.ringHpArcEl, this.ringNitroArcEl);
    this.avatarBtnEl.append(this.avatarImgEl, ringSvg);

    this.avatarBtnEl.addEventListener('click', (e: MouseEvent) => {
      e.stopPropagation();
      if (this.editingName) {
        this.finishEditingName(true);
      }
      this.setOpen(!this.open);
      this.avatarBtnEl.blur();
    });

    // Empty container populated lazily on first open
    this.avatarPopoverEl = document.createElement('div');
    this.avatarPopoverEl.className = 'vm-slab vm-avatar-popover';
    this.avatarPopoverEl.setAttribute('role', 'listbox');
    this.avatarPopoverEl.setAttribute('aria-label', 'Avatars');

    // Inline editable nameplate
    this.nameplateEl = document.createElement('div');
    this.nameplateEl.className = 'vm-slab vm-nameplate';
    this.nameplateEl.title = 'Rename';

    this.nameTextEl = document.createElement('span');
    this.nameTextEl.className = 'vm-name-text';
    this.nameTextEl.textContent = this.currentName;

    this.nameInputEl = document.createElement('input');
    this.nameInputEl.className = 'vm-name-input';
    this.nameInputEl.type = 'text';
    this.nameInputEl.maxLength = 14;
    this.nameInputEl.spellcheck = false;
    this.nameInputEl.autocomplete = 'off';
    this.nameInputEl.setAttribute('aria-label', 'Rider name');

    const pencilWrap = document.createElement('span');
    pencilWrap.className = 'vm-pencil';
    pencilWrap.innerHTML = getPixelIconSvg('edit', 'vm-icon-sm');

    this.nameplateEl.append(this.nameTextEl, this.nameInputEl, pencilWrap);
    this.bindNameplateEvents();

    this.riderPillEl.append(this.avatarBtnEl, this.nameplateEl, this.avatarPopoverEl);
  }

  isOpen(): boolean {
    return this.open;
  }

  containsNode(node: Node): boolean {
    return this.riderPillEl.contains(node);
  }

  isEditingName(): boolean {
    return (
      this.editingName ||
      (this.avatarNameInputEl !== null && document.activeElement === this.avatarNameInputEl)
    );
  }

  applyExternalName(name: string): void {
    this.currentName = name;
    this.nameTextEl.textContent = name;
    this.nameInputEl.value = name;
    if (this.avatarNameInputEl && document.activeElement !== this.avatarNameInputEl) {
      this.avatarNameInputEl.value = name;
    }
  }

  refreshLocalAvatar(): void {
    this.lastLocalAvatarVer = this.localRiderId ? getAvatarVersion(this.localRiderId) : -1;
    this.avatarImgEl.src = this.localRiderId
      ? getRiderAvatarDataUrl(this.localRiderId, this.currentAvatarIdx, 1)
      : getAvatarDataUrl(this.currentAvatarIdx, 1);
    this.syncCustomResetBtn();
  }

  syncVitalsRing(
    hpRatio: number,
    hpTier: 'ok' | 'mid' | 'low',
    nitroRatio: number,
    nitroActive: boolean
  ): void {
    const hpPct = Math.round(Math.max(0, Math.min(1, hpRatio)) * 100);
    if (hpPct !== this.lastRingHpPct) {
      this.lastRingHpPct = hpPct;
      this.ringHpArcEl.style.strokeDashoffset = String(100 - hpPct);
      this.ringHpArcEl.classList.toggle('is-empty', hpPct <= 0);
    }
    if (hpTier !== this.lastRingHpTier) {
      this.lastRingHpTier = hpTier;
      this.ringHpArcEl.dataset.tier = hpTier;
      this.avatarBtnEl.classList.toggle('is-hp-low', hpTier === 'low');
    }

    const nitroPct = Math.round(Math.max(0, Math.min(1, nitroRatio)) * 100);
    if (nitroPct !== this.lastRingNitroPct) {
      this.lastRingNitroPct = nitroPct;
      this.ringNitroArcEl.style.strokeDashoffset = String(100 - nitroPct);
      this.ringNitroArcEl.classList.toggle('is-empty', nitroPct <= 0);
    }
    if (nitroActive !== this.lastRingNitroActive) {
      this.lastRingNitroActive = nitroActive;
      this.ringNitroArcEl.classList.toggle('is-nitro-active', nitroActive);
    }
  }

  syncFromLocalState(local: RiderRenderState): void {
    if (local.id && local.id !== this.localRiderId) {
      this.localRiderId = local.id;
      this.lastLocalAvatarVer = -1;
    }

    if (!this.editingName && local.name && local.name !== this.currentName) {
      this.currentName = local.name.slice(0, 14);
      this.nameTextEl.textContent = this.currentName;
    }
    if (local.colorIdx !== this.currentColorIdx) {
      this.currentColorIdx = local.colorIdx;
      this.avatarBtnEl.style.borderColor = getRiderColor(local.colorIdx, false);
    }

    const localAvatarIdx = normalizeAvatarIdx(local.avatarIdx);
    const localAvatarVer = local.id ? getAvatarVersion(local.id) : 0;
    if (localAvatarIdx !== this.currentAvatarIdx || localAvatarVer !== this.lastLocalAvatarVer) {
      this.lastLocalAvatarVer = localAvatarVer;
      this.selectAvatar(localAvatarIdx, false);
      this.syncCustomResetBtn();
    }
  }

  setOpen(open: boolean): void {
    if (this.open === open) return;
    if (open) {
      this.ensureBuilt();
      if (this.avatarNameInputEl) {
        this.avatarNameInputEl.value = this.currentName;
      }
      this.syncCustomResetBtn();
      this.host.onBeforeOpen();
    }
    this.open = open;
    this.avatarPopoverEl.classList.toggle('is-open', open);
    this.avatarBtnEl.classList.toggle('is-open', open);
    this.avatarBtnEl.setAttribute('aria-expanded', String(open));
    this.host.onOpenChanged(open);
  }

  finishEditingName(commit: boolean): void {
    if (!this.editingName) return;
    this.editingName = false;
    this.nameplateEl.classList.remove('is-editing');

    if (commit) {
      const trimmed = this.nameInputEl.value.trim().slice(0, 14);
      const nextName = trimmed.length > 0 ? trimmed : this.currentName;
      this.currentName = nextName;
      this.nameTextEl.textContent = nextName;
      this.callbacks.onNameChange(nextName);
    } else {
      this.nameInputEl.value = this.currentName;
    }

    this.callbacks.onEditingName(false);
    this.nameInputEl.blur();
  }

  applyLocale(): void {
    if (this.avatarUploadLabelEl) {
      this.avatarUploadLabelEl.textContent = t('uploadAvatar');
    }
    if (this.avatarResetBtnEl) {
      this.avatarResetBtnEl.title = t('clearAvatarTitle');
    }
  }

  private ensureBuilt(): void {
    if (this.built) return;
    this.built = true;

    // Inline nickname edit row (essential on mobile where top-bar nameplate is hidden!)
    const nameRow = document.createElement('div');
    nameRow.className = 'vm-avatar-name-row';

    const popNameInput = document.createElement('input');
    popNameInput.type = 'text';
    popNameInput.maxLength = 14;
    popNameInput.className = 'vm-avatar-name-input';
    popNameInput.spellcheck = false;
    popNameInput.autocomplete = 'off';
    popNameInput.placeholder = getLang() === 'zh' ? '输入昵称...' : 'Nickname...';
    popNameInput.setAttribute('aria-label', 'Rider nickname');
    popNameInput.value = this.currentName;
    this.avatarNameInputEl = popNameInput;

    const commitPopoverName = (): void => {
      const trimmed = popNameInput.value.trim().slice(0, 14);
      const nextName = trimmed.length > 0 ? trimmed : this.currentName;
      this.currentName = nextName;
      this.nameTextEl.textContent = nextName;
      this.nameInputEl.value = nextName;
      popNameInput.value = nextName;
      this.callbacks.onNameChange(nextName);
      popNameInput.blur();
      this.setOpen(false);
    };

    popNameInput.addEventListener('pointerdown', (e: PointerEvent) => e.stopPropagation());
    popNameInput.addEventListener('click', (e: MouseEvent) => e.stopPropagation());
    popNameInput.addEventListener('focus', () => {
      this.callbacks.onEditingName(true);
    });
    popNameInput.addEventListener('blur', () => {
      this.callbacks.onEditingName(false);
    });
    popNameInput.addEventListener('keydown', (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        commitPopoverName();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        popNameInput.value = this.currentName;
        popNameInput.blur();
        this.setOpen(false);
      }
    });
    popNameInput.addEventListener('keyup', (e: KeyboardEvent) => e.stopPropagation());
    popNameInput.addEventListener('keypress', (e: KeyboardEvent) => e.stopPropagation());

    const popSaveBtn = document.createElement('button');
    popSaveBtn.type = 'button';
    popSaveBtn.className = 'vm-avatar-name-save';
    popSaveBtn.textContent = getLang() === 'zh' ? '改名' : 'SAVE';
    popSaveBtn.addEventListener('click', (e: MouseEvent) => {
      e.stopPropagation();
      commitPopoverName();
    });

    nameRow.append(popNameInput, popSaveBtn);

    const grid = document.createElement('div');
    grid.className = 'vm-avatar-grid';

    for (let i = 0; i < AVATAR_COUNT; i++) {
      const meta = PIXEL_AVATARS[i];
      const opt = document.createElement('button');
      opt.type = 'button';
      opt.className = i === this.currentAvatarIdx ? 'vm-avatar-opt is-active' : 'vm-avatar-opt';
      opt.setAttribute('role', 'option');
      opt.setAttribute('aria-selected', String(i === this.currentAvatarIdx));
      opt.setAttribute('aria-label', meta ? meta.name : `Avatar ${i + 1}`);
      if (meta) opt.title = getLang() === 'zh' ? `${meta.zhName} (${meta.name})` : meta.name;

      const img = document.createElement('img');
      img.className = 'hud-avatar-img vm-avatar-opt-img';
      img.width = 38;
      img.height = 38;
      img.alt = '';
      img.draggable = false;
      img.src = getAvatarDataUrl(i, 1);

      opt.appendChild(img);
      opt.addEventListener('click', (e: MouseEvent) => {
        e.stopPropagation();
        this.selectAvatar(i, true);
        this.setOpen(false);
        opt.blur();
      });

      this.avatarOptEls.push(opt);
      grid.appendChild(opt);
    }

    // Compact upload & reset action row (pixel SVGs, zero emoji)
    const uploadRow = document.createElement('div');
    uploadRow.className = 'vm-avatar-upload-row';

    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/*';
    fileInput.className = 'vm-hidden-file';
    fileInput.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      fileInput.value = '';
      if (file) {
        this.callbacks.onCustomAvatarUpload(file);
        this.setOpen(false);
      }
    });

    const uploadBtn = document.createElement('button');
    uploadBtn.type = 'button';
    uploadBtn.className = 'vm-avatar-upload-btn';

    const uploadIcon = document.createElement('span');
    uploadIcon.className = 'vm-btn-icon';
    uploadIcon.innerHTML = getPixelIconSvg('upload', 'vm-icon-sm');

    const uploadLabel = document.createElement('span');
    uploadLabel.textContent = t('uploadAvatar');
    this.avatarUploadLabelEl = uploadLabel;

    uploadBtn.append(uploadIcon, uploadLabel);
    uploadBtn.addEventListener('click', (e: MouseEvent) => {
      e.stopPropagation();
      fileInput.click();
      uploadBtn.blur();
    });

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'vm-avatar-reset-btn is-hidden';
    resetBtn.innerHTML = getPixelIconSvg('reset', 'vm-icon-sm');
    resetBtn.title = t('clearAvatarTitle');
    resetBtn.setAttribute('aria-label', 'Reset custom avatar');
    resetBtn.addEventListener('click', (e: MouseEvent) => {
      e.stopPropagation();
      this.callbacks.onClearCustomAvatar();
      this.refreshLocalAvatar();
      this.setOpen(false);
      resetBtn.blur();
    });
    this.avatarResetBtnEl = resetBtn;

    uploadRow.append(uploadBtn, resetBtn, fileInput);
    this.avatarPopoverEl.append(nameRow, grid, uploadRow);
    this.syncCustomResetBtn();
  }

  private syncCustomResetBtn(): void {
    if (!this.avatarResetBtnEl) return;
    const hasCustom = Boolean(this.localRiderId && getCustomAvatarDataUrl(this.localRiderId));
    this.avatarResetBtnEl.classList.toggle('is-hidden', !hasCustom);
  }

  private selectAvatar(avatarIdx: number, notify: boolean): void {
    const nextIdx = normalizeAvatarIdx(avatarIdx);
    this.currentAvatarIdx = nextIdx;

    if (this.built) {
      for (let i = 0; i < this.avatarOptEls.length; i++) {
        const active = i === nextIdx;
        this.avatarOptEls[i].classList.toggle('is-active', active);
        this.avatarOptEls[i].setAttribute('aria-selected', String(active));
      }
    }

    if (notify) {
      this.callbacks.onAvatarChange(nextIdx);
    }

    this.avatarImgEl.src = this.localRiderId
      ? getRiderAvatarDataUrl(this.localRiderId, nextIdx, 1)
      : getAvatarDataUrl(nextIdx, 1);
    this.syncCustomResetBtn();
  }

  private bindNameplateEvents(): void {
    this.nameplateEl.addEventListener('click', () => {
      if (this.open) {
        this.setOpen(false);
      }
      if (!this.editingName) {
        this.startEditingName();
      }
    });

    this.nameInputEl.addEventListener('keydown', (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        this.finishEditingName(true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.finishEditingName(false);
      }
    });

    this.nameInputEl.addEventListener('keyup', (e: KeyboardEvent) => {
      e.stopPropagation();
    });

    this.nameInputEl.addEventListener('blur', () => {
      if (this.editingName) {
        this.finishEditingName(true);
      }
    });
  }

  private startEditingName(): void {
    this.editingName = true;
    this.nameplateEl.classList.add('is-editing');
    this.nameInputEl.value = this.currentName;
    this.callbacks.onEditingName(true);
    this.nameInputEl.focus();
    this.nameInputEl.select();
  }
}
