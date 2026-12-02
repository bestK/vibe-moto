import { wrapTrackS } from '../game/RoadMath';
import { getAvatarDataUrl, getRiderAvatarDataUrl } from '../game/PixelAvatars';
import { getLang } from '../i18n';
import { getPixelIconSvg, type PixelIconId } from './PixelIcons';
import type { WorldMapRemotePlayer, WorldMapSnapshot } from './WorldMapModal';

export interface PlayersModalCallbacks {
  onToggle?(open: boolean): void;
  onToast?(msg: string, accent?: 'gold' | 'cyan' | 'red'): void;
  onTeleportTo(wx: number, ws: number, label: string, exact?: boolean): void | Promise<void>;
  onNavigateTo(wx: number, ws: number, label: string): void;
  onLocateOnMap?(wx: number, ws: number): void;
  onCopyRoomLink(): void;
  onOpenRoomLobby(): void;
  onNameChange(name: string): void;
}

export class PlayersModal {
  private readonly overlayEl: HTMLDivElement;
  private readonly cardEl: HTMLDivElement;
  private readonly titleTextEl: HTMLSpanElement;
  private readonly statusPillEl: HTMLSpanElement;
  private readonly statusLabelEl: HTMLSpanElement;
  private readonly roomNameEl: HTMLSpanElement;
  private readonly copyLinkBtnEl: HTMLButtonElement;
  private readonly copyLinkLabelEl: HTMLSpanElement;
  private readonly switchRoomBtnEl: HTMLButtonElement;
  private readonly bodyEl: HTMLDivElement;

  private readonly cb: PlayersModalCallbacks;
  private modalOpen = false;
  private editingLocalName = false;
  private bodyPointerActive = false;
  private renderDeferred = false;
  private lastSig = '';

  private localMetaEl: HTMLDivElement | null = null;
  private readonly playerMetaEls = new Map<string, HTMLDivElement>();

  private snapshot: WorldMapSnapshot = {
    playerWx: 0,
    playerWs: 0,
    playerYaw: 0,
    remotePlayers: [],
    markers: [],
    intruders: [],
    resourceNodes: [],
    myBuildingCenters: [],
    teleportCards: 0,
  };

  private readonly onWindowKeyDown = (e: KeyboardEvent): void => {
    if (!this.modalOpen) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (this.editingLocalName) {
        this.editingLocalName = false;
        this.renderBody(true);
      } else {
        this.close();
      }
    }
  };

  private readonly onPointerEnd = (): void => {
    if (!this.bodyPointerActive) return;
    this.bodyPointerActive = false;
    if (this.renderDeferred && this.modalOpen && !this.editingLocalName) {
      this.renderDeferred = false;
      this.renderBody(false);
      this.updateLiveText();
    }
  };

  constructor(container: HTMLElement, callbacks: PlayersModalCallbacks) {
    this.cb = callbacks;

    this.overlayEl = document.createElement('div');
    this.overlayEl.className = 'vm-home-overlay vm-players-overlay';
    this.overlayEl.setAttribute('aria-hidden', 'true');
    this.overlayEl.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (e.target === this.overlayEl) {
        this.close();
      }
    });

    const stopKey = (e: KeyboardEvent): void => {
      if (this.modalOpen) e.stopPropagation();
    };
    this.overlayEl.addEventListener('keydown', stopKey);
    this.overlayEl.addEventListener('keyup', stopKey);
    this.overlayEl.addEventListener('keypress', stopKey);

    this.cardEl = document.createElement('div');
    this.cardEl.className = 'vm-slab vm-home-card vm-players-card';
    this.cardEl.setAttribute('role', 'dialog');
    this.cardEl.setAttribute('aria-modal', 'true');
    this.cardEl.setAttribute('aria-label', 'Online Players');
    this.cardEl.addEventListener('pointerdown', (e) => e.stopPropagation());

    // Header
    const head = document.createElement('div');
    head.className = 'vm-home-head vm-players-head';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'vm-players-title-wrap';

    const titleIcon = document.createElement('span');
    titleIcon.className = 'vm-players-title-icon';
    titleIcon.innerHTML = getPixelIconSvg('user', 'vm-icon-sm');

    this.titleTextEl = document.createElement('span');
    this.titleTextEl.className = 'vm-home-title vm-players-title';
    this.titleTextEl.textContent = '在线玩家 (1)';

    this.statusPillEl = document.createElement('span');
    this.statusPillEl.className = 'vm-players-conn-pill';
    this.statusPillEl.dataset.status = 'online';
    const statusDot = document.createElement('span');
    statusDot.className = 'vm-players-conn-dot';
    statusDot.setAttribute('aria-hidden', 'true');
    this.statusLabelEl = document.createElement('span');
    this.statusLabelEl.className = 'vm-players-conn-label';
    this.statusPillEl.append(statusDot, this.statusLabelEl);

    titleWrap.append(titleIcon, this.titleTextEl, this.statusPillEl);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'vm-home-close';
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', () => this.close());

    head.append(titleWrap, closeBtn);

    // Room quick bar
    const roomBar = document.createElement('div');
    roomBar.className = 'vm-players-roombar';

    const roomInfo = document.createElement('div');
    roomInfo.className = 'vm-players-room-info';
    const roomIcon = document.createElement('span');
    roomIcon.className = 'vm-players-room-icon';
    roomIcon.innerHTML = getPixelIconSvg('home', 'vm-icon-xs');
    this.roomNameEl = document.createElement('span');
    this.roomNameEl.className = 'vm-players-room-name';
    roomInfo.append(roomIcon, this.roomNameEl);

    const roomActions = document.createElement('div');
    roomActions.className = 'vm-players-room-actions';

    this.copyLinkBtnEl = document.createElement('button');
    this.copyLinkBtnEl.type = 'button';
    this.copyLinkBtnEl.className = 'vm-home-btn vm-home-btn-public vm-players-room-btn';
    this.copyLinkBtnEl.innerHTML = getPixelIconSvg('copy', 'vm-icon-xs');
    this.copyLinkLabelEl = document.createElement('span');
    this.copyLinkBtnEl.append(this.copyLinkLabelEl);
    this.copyLinkBtnEl.addEventListener('click', () => {
      this.cb.onCopyRoomLink();
    });

    this.switchRoomBtnEl = document.createElement('button');
    this.switchRoomBtnEl.type = 'button';
    this.switchRoomBtnEl.className = 'vm-home-recent-chip vm-players-room-btn';
    this.switchRoomBtnEl.addEventListener('click', () => {
      this.close();
      this.cb.onOpenRoomLobby();
    });

    roomActions.append(this.copyLinkBtnEl, this.switchRoomBtnEl);
    roomBar.append(roomInfo, roomActions);

    // Scrollable roster body
    this.bodyEl = document.createElement('div');
    this.bodyEl.className = 'vm-players-body';
    this.bodyEl.addEventListener('pointerdown', () => {
      this.bodyPointerActive = true;
    });

    this.cardEl.append(head, roomBar, this.bodyEl);
    this.overlayEl.append(this.cardEl);
    container.append(this.overlayEl);

    window.addEventListener('keydown', this.onWindowKeyDown, true);
    window.addEventListener('pointerup', this.onPointerEnd, true);
    window.addEventListener('pointercancel', this.onPointerEnd, true);
  }

  isOpen(): boolean {
    return this.modalOpen;
  }

  open(initialSnapshot?: WorldMapSnapshot): void {
    if (initialSnapshot) {
      this.snapshot = initialSnapshot;
    }
    const wasOpen = this.modalOpen;
    this.modalOpen = true;
    this.editingLocalName = false;
    this.bodyPointerActive = false;
    this.renderDeferred = false;
    this.overlayEl.classList.add('is-open');
    this.overlayEl.setAttribute('aria-hidden', 'false');
    this.syncHeaderAndRoomBar();
    this.renderBody(true);
    this.updateLiveText();
    if (!wasOpen) {
      this.cb.onToggle?.(true);
    }
  }

  close(): void {
    if (!this.modalOpen) return;
    this.modalOpen = false;
    this.editingLocalName = false;
    this.bodyPointerActive = false;
    this.renderDeferred = false;
    this.overlayEl.classList.remove('is-open');
    this.overlayEl.setAttribute('aria-hidden', 'true');
    this.cb.onToggle?.(false);
  }

  updateData(data: WorldMapSnapshot): void {
    this.snapshot = data;
    if (!this.modalOpen) return;
    this.syncHeaderAndRoomBar();
    this.renderBody(false);
    this.updateLiveText();
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onWindowKeyDown, true);
    window.removeEventListener('pointerup', this.onPointerEnd, true);
    window.removeEventListener('pointercancel', this.onPointerEnd, true);
    this.overlayEl.remove();
  }

  private setIconButton(btn: HTMLButtonElement, iconId: PixelIconId, label: string): void {
    btn.innerHTML = getPixelIconSvg(iconId, 'vm-icon-xs');
    const textEl = document.createElement('span');
    textEl.textContent = label;
    btn.append(textEl);
  }

  private syncHeaderAndRoomBar(): void {
    const isZh = getLang() === 'zh';
    const totalCount = this.snapshot.remotePlayers.length + 1;
    this.titleTextEl.textContent = isZh ? `在线玩家 (${totalCount})` : `PLAYERS (${totalCount})`;

    const conn = this.snapshot.connStatus ?? 'online';
    this.statusPillEl.dataset.status = conn;
    this.statusLabelEl.textContent =
      conn === 'online'
        ? isZh
          ? '在线'
          : 'LIVE'
        : conn === 'connecting'
          ? isZh
            ? '连接中'
            : 'SYNCING'
          : isZh
            ? '离线'
            : 'OFFLINE';

    const roomCode = this.snapshot.roomCode || 'global';
    const roomLabel =
      roomCode === 'global'
        ? isZh
          ? '公共大厅'
          : 'Public Hall'
        : this.snapshot.roomTitle || roomCode;
    this.roomNameEl.textContent = isZh ? `当前房间 · ${roomLabel}` : `Room · ${roomLabel}`;

    this.copyLinkLabelEl.textContent = isZh ? '复制邀请链接' : 'INVITE LINK';
    this.setIconButton(this.switchRoomBtnEl, 'door', isZh ? '切换房间' : 'ROOMS');
  }

  private computeSignature(): string {
    const isZh = getLang() === 'zh' ? 'zh' : 'en';
    return (
      `${isZh}|${this.snapshot.localName ?? ''}:${this.snapshot.localOnFoot ? 1 : 0}:${this.snapshot.localAvatarIdx ?? 0}:${this.editingLocalName ? 1 : 0}|` +
      this.snapshot.remotePlayers
        .map((p) => `${p.id}:${p.name}:${p.onFoot ? 1 : 0}:${p.avatarIdx ?? 0}:${p.color ?? ''}`)
        .join(';')
    );
  }

  private resolveLivePlayer(id: string, fallback: WorldMapRemotePlayer): WorldMapRemotePlayer {
    return this.snapshot.remotePlayers.find((item) => item.id === id) ?? fallback;
  }

  private formatPlayerMeta(p: WorldMapRemotePlayer): string {
    const isZh = getLang() === 'zh';
    const parts: string[] = [];
    if (typeof p.distM === 'number' && Number.isFinite(p.distM)) {
      const dist = Math.round(p.distM);
      parts.push(isZh ? `距你 ${dist}m` : `${dist}m away`);
    }
    if (typeof p.speedKmh === 'number' && Number.isFinite(p.speedKmh)) {
      parts.push(`${Math.max(0, Math.round(p.speedKmh))} km/h`);
    }
    parts.push(`(${Math.round(p.wx)}, ${Math.round(wrapTrackS(p.ws))})`);
    return parts.join(' · ');
  }

  private updateLiveText(): void {
    const isZh = getLang() === 'zh';
    if (this.localMetaEl) {
      const spd = Math.max(0, Math.round(this.snapshot.localSpeedKmh ?? 0));
      const x = Math.round(this.snapshot.playerWx);
      const z = Math.round(wrapTrackS(this.snapshot.playerWs));
      this.localMetaEl.textContent = isZh
        ? `${spd} km/h · 坐标 (${x}, ${z})`
        : `${spd} km/h · Pos (${x}, ${z})`;
    }
    for (const p of this.snapshot.remotePlayers) {
      const el = this.playerMetaEls.get(p.id);
      if (el) {
        el.textContent = this.formatPlayerMeta(p);
      }
    }
  }

  private renderBody(force: boolean): void {
    const sig = this.computeSignature();
    if (!force && sig === this.lastSig) return;
    if (!force && (this.bodyPointerActive || this.editingLocalName)) {
      this.renderDeferred = true;
      return;
    }
    this.renderDeferred = false;
    this.lastSig = sig;

    const prevScroll = this.bodyEl.scrollTop;
    this.localMetaEl = null;
    this.playerMetaEls.clear();
    this.bodyEl.textContent = '';

    const isZh = getLang() === 'zh';

    // 1. Local Player Card ("我的名片")
    const selfCard = document.createElement('div');
    selfCard.className = 'vm-players-card-item is-self';

    const selfTop = document.createElement('div');
    selfTop.className = 'vm-players-row';

    const selfAvatar = document.createElement('img');
    selfAvatar.className = 'vm-players-avatar';
    const localAvIdx = this.snapshot.localAvatarIdx ?? 0;
    selfAvatar.src = this.snapshot.localId
      ? getRiderAvatarDataUrl(this.snapshot.localId, localAvIdx, 1)
      : getAvatarDataUrl(localAvIdx, 1);
    selfAvatar.alt = '';

    const selfInfo = document.createElement('div');
    selfInfo.className = 'vm-players-info';

    const selfTitleRow = document.createElement('div');
    selfTitleRow.className = 'vm-players-name-row';

    const selfName = document.createElement('span');
    selfName.className = 'vm-players-name';
    selfName.textContent = this.snapshot.localName || (isZh ? '我' : 'You');

    const meTag = document.createElement('span');
    meTag.className = 'vm-players-tag is-self';
    meTag.textContent = isZh ? '我' : 'YOU';

    const modeTag = document.createElement('span');
    modeTag.className = 'vm-players-tag';
    modeTag.textContent = this.snapshot.localOnFoot
      ? isZh
        ? '步行'
        : 'ON FOOT'
      : isZh
        ? '骑行'
        : 'RIDING';

    selfTitleRow.append(selfName, meTag, modeTag);

    const selfMeta = document.createElement('div');
    selfMeta.className = 'vm-players-meta';
    this.localMetaEl = selfMeta;

    selfInfo.append(selfTitleRow, selfMeta);
    selfTop.append(selfAvatar, selfInfo);

    if (!this.editingLocalName) {
      const renameBtn = document.createElement('button');
      renameBtn.type = 'button';
      renameBtn.className = 'vm-home-recent-chip vm-players-rename-trigger';
      this.setIconButton(renameBtn, 'edit', isZh ? '改名' : 'RENAME');
      renameBtn.addEventListener('click', () => {
        this.editingLocalName = true;
        this.renderBody(true);
      });
      selfTop.append(renameBtn);
    }

    selfCard.append(selfTop);

    if (this.editingLocalName) {
      const form = document.createElement('div');
      form.className = 'vm-players-rename-form';

      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'vm-home-input vm-players-rename-input';
      input.maxLength = 14;
      input.value = this.snapshot.localName || '';
      input.placeholder = isZh ? '输入新昵称 (最多14字)' : 'New nickname (max 14)';
      input.setAttribute('aria-label', isZh ? '修改玩家昵称' : 'Edit nickname');

      const commit = (): void => {
        const clean = input.value.trim().slice(0, 14);
        if (!clean) {
          this.cb.onToast?.(isZh ? '昵称不能为空' : 'Nickname cannot be empty', 'gold');
          input.focus();
          return;
        }
        this.editingLocalName = false;
        this.snapshot = { ...this.snapshot, localName: clean };
        this.cb.onNameChange(clean);
        this.renderBody(true);
        this.updateLiveText();
      };

      const cancel = (): void => {
        this.editingLocalName = false;
        this.renderBody(true);
        this.updateLiveText();
      };

      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          cancel();
        }
      });

      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'vm-home-btn vm-home-btn-primary vm-players-rename-btn';
      saveBtn.textContent = isZh ? '保存' : 'SAVE';
      saveBtn.addEventListener('click', commit);

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'vm-home-recent-chip vm-players-rename-btn';
      cancelBtn.textContent = isZh ? '取消' : 'CANCEL';
      cancelBtn.addEventListener('click', cancel);

      form.append(input, saveBtn, cancelBtn);
      selfCard.append(form);

      window.requestAnimationFrame(() => {
        if (this.modalOpen && this.editingLocalName) {
          input.focus();
          input.select();
        }
      });
    }

    this.bodyEl.append(selfCard);

    // 2. Remote Real Players List (NO AI Bots)
    const sectionHead = document.createElement('div');
    sectionHead.className = 'vm-players-section-head';
    sectionHead.textContent = isZh
      ? `同房真实玩家 (${this.snapshot.remotePlayers.length})`
      : `ROOM PLAYERS (${this.snapshot.remotePlayers.length})`;
    this.bodyEl.append(sectionHead);

    if (this.snapshot.remotePlayers.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'vm-players-empty';

      const emptyMsg = document.createElement('div');
      emptyMsg.className = 'vm-players-empty-msg';
      emptyMsg.textContent = isZh
        ? '当前房间暂时只有你一人，分享邀请链接即可拉好友同房联机骑行。'
        : 'You are the only rider in this room right now. Share the invite link to ride together!';

      const emptyInviteBtn = document.createElement('button');
      emptyInviteBtn.type = 'button';
      emptyInviteBtn.className = 'vm-home-btn vm-home-btn-primary vm-players-empty-cta';
      this.setIconButton(emptyInviteBtn, 'copy', isZh ? '复制邀请链接拉好友' : 'COPY INVITE LINK');
      emptyInviteBtn.addEventListener('click', () => {
        this.cb.onCopyRoomLink();
      });

      empty.append(emptyMsg, emptyInviteBtn);
      this.bodyEl.append(empty);
    } else {
      for (const p of this.snapshot.remotePlayers) {
        const card = document.createElement('div');
        card.className = 'vm-players-card-item';

        const top = document.createElement('div');
        top.className = 'vm-players-row';

        const avatar = document.createElement('img');
        avatar.className = 'vm-players-avatar';
        const remoteAvIdx = p.avatarIdx ?? 0;
        avatar.src = p.id
          ? getRiderAvatarDataUrl(p.id, remoteAvIdx, 1)
          : getAvatarDataUrl(remoteAvIdx, 1);
        avatar.alt = '';
        if (p.color) {
          avatar.style.borderColor = p.color;
        }

        const info = document.createElement('div');
        info.className = 'vm-players-info';

        const nameRow = document.createElement('div');
        nameRow.className = 'vm-players-name-row';

        const nameEl = document.createElement('span');
        nameEl.className = 'vm-players-name';
        nameEl.textContent = p.name;

        const tagEl = document.createElement('span');
        tagEl.className = 'vm-players-tag';
        tagEl.textContent = p.onFoot
          ? isZh
            ? '步行'
            : 'ON FOOT'
          : isZh
            ? '骑行'
            : 'RIDING';

        nameRow.append(nameEl, tagEl);

        const metaEl = document.createElement('div');
        metaEl.className = 'vm-players-meta';
        metaEl.textContent = this.formatPlayerMeta(p);
        this.playerMetaEls.set(p.id, metaEl);

        info.append(nameRow, metaEl);
        top.append(avatar, info);

        const actions = document.createElement('div');
        actions.className = 'vm-players-actions';

        const tpBtn = document.createElement('button');
        tpBtn.type = 'button';
        tpBtn.className = 'vm-home-btn vm-home-btn-primary vm-players-act-btn';
        this.setIconButton(tpBtn, 'teleport', isZh ? '传送到TA' : 'TELEPORT');
        tpBtn.addEventListener('click', () => {
          const live = this.resolveLivePlayer(p.id, p);
          void this.cb.onTeleportTo(live.wx, live.ws, live.name, true);
          this.close();
        });

        const navBtn = document.createElement('button');
        navBtn.type = 'button';
        navBtn.className = 'vm-home-btn vm-home-btn-public vm-players-act-btn';
        this.setIconButton(navBtn, 'pin', isZh ? '导航' : 'NAV');
        navBtn.addEventListener('click', () => {
          const live = this.resolveLivePlayer(p.id, p);
          this.cb.onNavigateTo(live.wx, live.ws, live.name);
          this.close();
        });

        actions.append(tpBtn, navBtn);

        if (this.cb.onLocateOnMap) {
          const mapBtn = document.createElement('button');
          mapBtn.type = 'button';
          mapBtn.className = 'vm-home-recent-chip vm-players-act-btn vm-players-act-map';
          this.setIconButton(mapBtn, 'map', isZh ? '地图' : 'MAP');
          mapBtn.addEventListener('click', () => {
            const live = this.resolveLivePlayer(p.id, p);
            this.close();
            this.cb.onLocateOnMap?.(live.wx, live.ws);
          });
          actions.append(mapBtn);
        }

        card.append(top, actions);
        this.bodyEl.append(card);
      }
    }

    if (!force) {
      this.bodyEl.scrollTop = prevScroll;
    }
  }
}
