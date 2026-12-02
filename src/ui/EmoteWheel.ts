import {
  EMOTE_CATALOG,
  type EmoteCatalogEntry,
  type EmoteId,
} from '../game/HumanoidAnimLibrary';
import { getLang, onLangChange } from '../i18n';
import { getPixelIconSvg } from './PixelIcons';

export interface EmoteWheelCallbacks {
  onSelectEmote: (emote: EmoteId | null) => void;
  onOpenChange?: (open: boolean) => void;
}

export class EmoteWheel {
  private readonly root: HTMLDivElement;
  private readonly backdrop: HTMLDivElement;
  private readonly fabBtn: HTMLButtonElement;
  private readonly panel: HTMLDivElement;
  private readonly titleEl: HTMLSpanElement;
  private readonly hintEl: HTMLSpanElement;
  private readonly stopBtn: HTMLButtonElement;
  private readonly stopLabelEl: HTMLSpanElement;
  private readonly closeBtn: HTMLButtonElement;
  private readonly cards = new Map<EmoteId, HTMLButtonElement>();
  private readonly cardLabels = new Map<EmoteId, HTMLSpanElement>();
  private readonly callbacks: EmoteWheelCallbacks;
  private readonly unsubLang: () => void;

  private visible = false;
  private openState = false;
  private activeEmote: EmoteId | null = null;

  constructor(container: HTMLElement, callbacks: EmoteWheelCallbacks) {
    this.callbacks = callbacks;

    this.root = document.createElement('div');
    this.root.className = 'vm-emote-root is-hidden';
    this.root.dataset.emoteWheel = 'closed';

    // Click-outside dismissal scrim
    this.backdrop = document.createElement('div');
    this.backdrop.className = 'vm-emote-backdrop';
    this.backdrop.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.close();
    });
    this.root.appendChild(this.backdrop);

    // Floating compact circular action button
    this.fabBtn = document.createElement('button');
    this.fabBtn.type = 'button';
    this.fabBtn.className = 'vm-emote-fab';
    this.fabBtn.setAttribute('aria-haspopup', 'dialog');
    this.fabBtn.setAttribute('aria-expanded', 'false');
    this.fabBtn.innerHTML =
      getPixelIconSvg('emote_wheel', 'vm-emote-fab-svg') +
      '<span class="vm-emote-fab-key" aria-hidden="true">B</span>' +
      '<span class="vm-emote-fab-dot" aria-hidden="true"></span>';

    this.stopCanvasPropagation(this.fabBtn);
    this.fabBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.toggle();
    });
    this.root.appendChild(this.fabBtn);

    // Frosted-glass 2x4 Emote Panel
    this.panel = document.createElement('div');
    this.panel.className = 'vm-emote-panel';
    this.panel.setAttribute('role', 'dialog');
    this.panel.setAttribute('aria-modal', 'false');
    this.stopCanvasPropagation(this.panel);

    const head = document.createElement('div');
    head.className = 'vm-emote-head';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'vm-emote-title-wrap';
    const titleIcon = document.createElement('span');
    titleIcon.className = 'vm-emote-title-icon';
    titleIcon.innerHTML = getPixelIconSvg('emote_wheel', 'vm-emote-title-svg');
    this.titleEl = document.createElement('span');
    this.titleEl.className = 'vm-emote-title';
    titleWrap.append(titleIcon, this.titleEl);

    const headActions = document.createElement('div');
    headActions.className = 'vm-emote-head-actions';

    this.hintEl = document.createElement('span');
    this.hintEl.className = 'vm-emote-hint';

    this.stopBtn = document.createElement('button');
    this.stopBtn.type = 'button';
    this.stopBtn.className = 'vm-emote-stop-btn is-hidden';
    const stopIcon = document.createElement('span');
    stopIcon.innerHTML = getPixelIconSvg('emote_no', 'vm-emote-stop-svg');
    this.stopLabelEl = document.createElement('span');
    this.stopBtn.append(stopIcon, this.stopLabelEl);
    this.stopBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.callbacks.onSelectEmote(null);
      this.close();
    });

    this.closeBtn = document.createElement('button');
    this.closeBtn.type = 'button';
    this.closeBtn.className = 'vm-emote-close-btn';
    this.closeBtn.innerHTML = getPixelIconSvg('emote_no', 'vm-emote-close-svg');
    this.closeBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.close();
    });

    headActions.append(this.hintEl, this.stopBtn, this.closeBtn);
    head.append(titleWrap, headActions);
    this.panel.appendChild(head);

    // 2x4 Emote Grid
    const grid = document.createElement('div');
    grid.className = 'vm-emote-grid';

    EMOTE_CATALOG.forEach((entry, index) => {
      const card = this.createEmoteCard(entry, index);
      grid.appendChild(card);
    });

    this.panel.appendChild(grid);
    this.root.appendChild(this.panel);
    container.appendChild(this.root);

    this.refreshLabels();
    this.unsubLang = onLangChange(() => {
      this.refreshLabels();
    });
  }

  private createEmoteCard(entry: EmoteCatalogEntry, index: number): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'vm-emote-card';
    btn.dataset.emote = entry.id;
    btn.dataset.emoteIndex = String(index);

    const num = document.createElement('span');
    num.className = 'vm-emote-num';
    num.setAttribute('aria-hidden', 'true');
    num.textContent = String(index + 1);

    const activeDot = document.createElement('span');
    activeDot.className = 'vm-emote-active-dot';
    activeDot.setAttribute('aria-hidden', 'true');

    const iconWell = document.createElement('span');
    iconWell.className = 'vm-emote-icon-well';
    iconWell.innerHTML = getPixelIconSvg(entry.iconId, 'vm-emote-svg');

    const label = document.createElement('span');
    label.className = 'vm-emote-label';

    btn.append(num, activeDot, iconWell, label);

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.triggerEntry(entry);
    });

    this.cards.set(entry.id, btn);
    this.cardLabels.set(entry.id, label);
    return btn;
  }

  private stopCanvasPropagation(el: HTMLElement): void {
    const halt = (e: Event) => {
      e.stopPropagation();
    };
    el.addEventListener('pointerdown', halt);
    el.addEventListener('mousedown', halt);
    el.addEventListener('touchstart', halt, { passive: true });
  }

  private triggerEntry(entry: EmoteCatalogEntry): void {
    if (entry.loop && this.activeEmote === entry.id) {
      this.callbacks.onSelectEmote(null);
    } else {
      this.callbacks.onSelectEmote(entry.id);
    }
    this.close();
  }

  private refreshLabels(): void {
    const zh = getLang() === 'zh';
    this.titleEl.textContent = zh ? '动作表情' : 'EMOTES';
    this.hintEl.textContent = zh ? '1-8 快捷 / X 翻滚' : '1-8 Pick / X Roll';
    this.stopLabelEl.textContent = zh ? '停止' : 'Stop';
    this.fabBtn.title = zh ? '动作表情 [B]' : 'Emotes [B]';
    this.fabBtn.setAttribute('aria-label', zh ? '动作表情' : 'Emotes');
    this.closeBtn.title = zh ? '关闭 [ESC]' : 'Close [ESC]';
    this.closeBtn.setAttribute('aria-label', zh ? '关闭' : 'Close');
    this.panel.setAttribute('aria-label', zh ? '动作表情面板' : 'Emote Panel');

    for (const entry of EMOTE_CATALOG) {
      const labelEl = this.cardLabels.get(entry.id);
      const cardEl = this.cards.get(entry.id);
      const text = zh ? entry.labelZh : entry.labelEn;
      if (labelEl) {
        labelEl.textContent = text;
      }
      if (cardEl) {
        cardEl.setAttribute('aria-label', text);
        cardEl.title = text;
      }
    }
  }

  public setVisible(visible: boolean): void {
    if (this.visible === visible) return;
    this.visible = visible;
    this.root.classList.toggle('is-hidden', !visible);
    if (!visible && this.openState) {
      this.close();
    }
  }

  public setActiveEmote(active: EmoteId | null): void {
    if (this.activeEmote === active) return;
    this.activeEmote = active;
    this.fabBtn.classList.toggle('has-active-emote', active !== null);
    this.stopBtn.classList.toggle('is-hidden', active === null);
    for (const [id, card] of this.cards) {
      const isAct = id === active;
      card.classList.toggle('is-active', isAct);
      card.setAttribute('aria-pressed', isAct ? 'true' : 'false');
    }
  }

  public isOpen(): boolean {
    return this.openState;
  }

  public open(): void {
    if (!this.visible || this.openState) return;
    this.openState = true;
    this.root.classList.add('is-open');
    this.root.dataset.emoteWheel = 'open';
    this.fabBtn.setAttribute('aria-expanded', 'true');
    this.callbacks.onOpenChange?.(true);
  }

  public close(): void {
    if (!this.openState) return;
    this.openState = false;
    this.root.classList.remove('is-open');
    this.root.dataset.emoteWheel = 'closed';
    this.fabBtn.setAttribute('aria-expanded', 'false');
    this.callbacks.onOpenChange?.(false);
  }

  public toggle(): void {
    if (this.openState) {
      this.close();
    } else {
      this.open();
    }
  }

  /** Trigger emote by 0-based slot index (0..7 for keys 1..8) while open. */
  public selectByIndex(index: number): boolean {
    if (!this.openState) return false;
    const entry = EMOTE_CATALOG[index];
    if (!entry) return false;
    this.triggerEntry(entry);
    return true;
  }

  public dispose(): void {
    this.unsubLang();
    this.root.remove();
  }
}
