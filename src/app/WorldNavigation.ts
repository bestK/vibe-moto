import { roadX, signedTrackDelta, wrapTrackS } from '../game/RoadMath';
import { BIKE_PALETTES, RiderRenderState } from '../game/types';
import { deliveryName, getLang, t } from '../i18n';
import type {
  WorldMapBuildingCenter,
  WorldMapRemotePlayer,
  WorldMapSnapshot,
} from '../ui/WorldMapModal';
import type { GameContext } from './GameContext';

export function registerWorldNavigation(ctx: GameContext): void {
  let cachedBuildingCentersKey = '';
  let cachedBuildingCenters: WorldMapBuildingCenter[] = [];

  function clearArcadeCityVoxels(): void {
    const toRemove: Array<{ gx: number; gy: number; gz: number }> = [];
    for (const entry of ctx.voxels.values()) {
      const bx = entry.gx + 0.5;
      const bs = entry.gz + 0.5;
      const dCenter = Math.hypot(
        bx - ctx.arcadeCityLoc.worldX,
        signedTrackDelta(bs, ctx.arcadeCityLoc.worldS)
      );
      const dEntrance = Math.hypot(
        bx - ctx.arcadeCityLoc.entranceX,
        signedTrackDelta(bs, ctx.arcadeCityLoc.entranceS)
      );
      if (dCenter <= 19 || dEntrance <= 16) {
        toRemove.push({ gx: entry.gx, gy: entry.gy, gz: entry.gz });
      }
    }
    for (let i = 0; i < toRemove.length; i++) {
      const b = toRemove[i];
      ctx.voxels.removeBlock(b.gx, b.gy, b.gz, false);
    }
  }

  function returnToTrack(): void {
    ctx.audio.unlock();
    ctx.actions.resetStreetPursuit();
    ctx.actions.resetCombatFlow();
    if (ctx.onFoot.state.active) {
      ctx.actions.exitPointerLockSafe();
      ctx.onFoot.mountBike();
    }
    ctx.player.returnToTrack();
    ctx.audio.playSpawnChime();
    ctx.hud.showToast(t('backToTrackToast'), 'cyan', 'road');
    ctx.actions.saveCurrentSessionState();
  }

  function syncIntruderVisuals(): void {
    const st = ctx.state;
    ctx.hud.setIntruderBadge(st.intruderRecords.length);
    st.intruderSitesBuf = st.intruderRecords.slice(0, 16).map((r) => ({
      id: r.id,
      gx: r.gx,
      gy: r.gy,
      gz: r.gz,
      intruderName: r.intruderName,
      buildingName: r.buildingName,
      liveWx: r.liveWx,
      liveWs: r.liveWs,
      online: r.online,
      createdAt: r.createdAt,
    }));
  }

  function syncNamedBuildingVisuals(): void {
    const st = ctx.state;
    st.namedBuildingsBuf = st.namedBuildings.slice(0, 24).map((b) => ({
      id: b.id,
      name: b.name,
      ownerName: b.ownerName,
      gx: b.gx,
      gy: b.gy,
      gz: b.gz,
    }));
  }

  function computeMyBuildingCenters(): WorldMapBuildingCenter[] {
    const st = ctx.state;
    const acc = ctx.serverClient.getAccount();
    const ownerId = acc?.id;
    const cacheKey = `${ctx.voxels.getVersion()}|${ownerId ?? ''}|${st.namedBuildings.length}|${st.namedBuildings[0]?.name ?? ''}`;
    if (cacheKey === cachedBuildingCentersKey) {
      return cachedBuildingCenters;
    }
    const cells = new Map<string, { sumX: number; sumS: number; count: number }>();
    for (const entry of ctx.voxels.values()) {
      if (ownerId && entry.ownerId && entry.ownerId !== ownerId) continue;
      if (ownerId && !entry.ownerId) continue;
      const cx = Math.floor(entry.gx / 20);
      const cz = Math.floor(entry.gz / 20);
      const k = `${cx},${cz}`;
      let cell = cells.get(k);
      if (!cell) {
        cell = { sumX: 0, sumS: 0, count: 0 };
        cells.set(k, cell);
      }
      cell.sumX += entry.gx + 0.5;
      cell.sumS += entry.gz + 0.5;
      cell.count += 1;
    }
    const out: WorldMapBuildingCenter[] = [];
    for (const c of cells.values()) {
      const cx = c.sumX / c.count;
      const cs = c.sumS / c.count;
      const matched = st.namedBuildings.find(
        (b) => Math.hypot(b.gx + 0.5 - cx, signedTrackDelta(b.gz + 0.5, cs)) <= 18
      );
      out.push({
        wx: cx,
        ws: cs,
        count: c.count,
        label: matched?.name,
      });
    }
    cachedBuildingCentersKey = cacheKey;
    cachedBuildingCenters = out;
    return out;
  }

  function buildWorldMapSnapshot(remoteRiders: readonly RiderRenderState[]): WorldMapSnapshot {
    const st = ctx.state;
    const pose = ctx.onFoot.state.active
      ? {
          wx: ctx.onFoot.state.wx,
          wy: ctx.onFoot.state.wy,
          ws: ctx.onFoot.state.ws,
          yaw: ctx.onFoot.state.yaw,
        }
      : ctx.player.getWorldPose();

    const playerMap = new Map<string, WorldMapRemotePlayer>();
    for (let i = 0; i < remoteRiders.length; i++) {
      const r = remoteRiders[i];
      if (r.isBot || r.isLocal) continue;
      const isFoot = Boolean(r.onFoot);
      const rWs =
        isFoot && r.footWs !== undefined
          ? r.footWs
          : r.freeRoam && r.worldS !== undefined
            ? r.worldS
            : r.s;
      const rWx =
        isFoot && r.footWx !== undefined
          ? r.footWx
          : r.freeRoam && r.worldX !== undefined
            ? r.worldX
            : roadX(rWs) + r.x;
      const rWy = isFoot && r.footWy !== undefined ? r.footWy : (r.worldY ?? r.y);
      const distM = Math.round(Math.hypot(rWx - pose.wx, signedTrackDelta(rWs, pose.ws)));
      playerMap.set(r.id, {
        id: r.id,
        name: r.name,
        wx: rWx,
        wy: rWy,
        ws: rWs,
        onFoot: isFoot,
        avatarIdx: r.avatarIdx,
        speedKmh: Math.round(Math.abs(r.speed) * 3.6),
        kos: r.kos,
        distM,
        isBot: false,
        color: BIKE_PALETTES[Math.abs(r.colorIdx) % BIKE_PALETTES.length]?.primary,
      });
    }
    for (let i = 0; i < st.mapOnlinePlayers.length; i++) {
      const p = st.mapOnlinePlayers[i];
      if (p.id === ctx.mqtt.clientId) continue;
      if (!playerMap.has(p.id)) {
        const distM = Math.round(Math.hypot(p.wx - pose.wx, signedTrackDelta(p.ws, pose.ws)));
        playerMap.set(p.id, {
          id: p.id,
          accountId: p.accountId,
          name: p.name,
          wx: p.wx,
          wy: p.wy,
          ws: p.ws,
          onFoot: p.onFoot,
          distM,
          isBot: false,
        });
      }
    }

    const trackBots: WorldMapRemotePlayer[] = [];
    for (let i = 0; i < st.currentBots.length; i++) {
      const b = st.currentBots[i];
      const isFoot = Boolean(b.onFoot);
      const bWs = wrapTrackS(
        isFoot && b.footWs !== undefined
          ? b.footWs
          : b.freeRoam && b.worldS !== undefined
            ? b.worldS
            : b.s
      );
      const bWx =
        isFoot && b.footWx !== undefined
          ? b.footWx
          : b.freeRoam && b.worldX !== undefined
            ? b.worldX
            : roadX(bWs) + b.x;
      const bWy = isFoot && b.footWy !== undefined ? b.footWy : (b.worldY ?? b.y);
      const distM = Math.round(Math.hypot(bWx - pose.wx, signedTrackDelta(bWs, pose.ws)));
      const label = b.deliveryRole ? deliveryName(b.deliveryRole) : b.name;
      const color =
        b.deliveryRole === 'meituan'
          ? '#ffc300'
          : b.deliveryRole === 'eleme'
            ? '#00a8ff'
            : b.personality === 'builder'
              ? '#ffb703'
              : b.personality === 'violent'
                ? '#ff5d73'
                : b.personality === 'kind'
                  ? '#52e065'
                  : b.personality === 'timid'
                    ? '#8ecae6'
                    : '#c4b5fd';
      trackBots.push({
        id: b.id,
        name: label,
        wx: bWx,
        wy: bWy,
        ws: bWs,
        onFoot: isFoot,
        avatarIdx: b.avatarIdx,
        speedKmh: Math.round(Math.abs(b.speed) * 3.6),
        kos: b.kos,
        distM,
        isBot: true,
        deliveryRole: b.deliveryRole ?? null,
        botPersonality: b.personality,
        color,
      });
    }
    trackBots.sort((a, b) => (a.distM ?? 0) - (b.distM ?? 0));

    let activeRelic: WorldMapSnapshot['activeRelic'] = null;
    if (ctx.relicManager && ctx.relicManager.isActive()) {
      const snap = ctx.relicManager.getSnapshot();
      const absPos = ctx.world.vfxLocalToWorldAbs(snap.relicPosition);
      activeRelic = {
        runId: snap.coopRunId || 'local',
        hostName: snap.coopHostName || ctx.player.state.name,
        wx: absPos.wx,
        ws: absPos.ws,
        wave: snap.wave,
        relicHp: snap.relicHp,
        relicMaxHp: snap.relicMaxHp,
        coopCount: snap.coopPlayerCount,
        isLocalJoined: true,
      };
    } else if (
      st.pendingCoopInvite &&
      performance.now() - st.pendingCoopInvite.seenAtMs < 10_000
    ) {
      activeRelic = {
        runId: st.pendingCoopInvite.runId,
        hostName: st.pendingCoopInvite.hostName,
        wx: st.pendingCoopInvite.wx,
        ws: st.pendingCoopInvite.ws,
        wave: st.pendingCoopInvite.wave,
        relicHp: st.pendingCoopInvite.relicHp,
        relicMaxHp: st.pendingCoopInvite.relicMaxHp,
        coopCount: st.pendingCoopInvite.coopCount,
        isLocalJoined: false,
      };
    }

    const localSpeedMps = ctx.onFoot.state.active
      ? ctx.onFoot.state.moveSpeed
      : Math.abs(ctx.player.state.speed);

    return {
      playerWx: pose.wx,
      playerWy: pose.wy,
      playerWs: pose.ws,
      playerYaw: pose.yaw,
      localId: ctx.mqtt.clientId,
      localName: ctx.player.state.name,
      localAvatarIdx: ctx.player.state.avatarIdx,
      localSpeedKmh: Math.round(localSpeedMps * 3.6),
      localOnFoot: ctx.onFoot.state.active,
      roomCode: ctx.mqtt.displayRoom,
      roomTitle: ctx.mqtt.roomTitle,
      connStatus: ctx.mqtt.getStatus(),
      remotePlayers: Array.from(playerMap.values()),
      trackBots,
      markers: st.mapMarkers,
      intruders: st.intruderRecords,
      resourceNodes: ctx.resourceNodes.getActiveNodes().map((n) => ({
        id: n.id,
        kind: n.kind,
        name: getLang() === 'zh' ? n.zhName : n.enName,
        wx: n.wx,
        ws: n.ws,
        ready: n.cooldown <= 0,
        color: `#${n.colorHex.toString(16).padStart(6, '0')}`,
      })),
      myBuildingCenters: computeMyBuildingCenters(),
      namedBuildings: st.namedBuildings,
      navTarget: st.navTarget,
      teleportCards: st.economyState.teleportCards ?? 0,
      activeRelic,
      arcadeCity: {
        wx: ctx.arcadeCityLoc.worldX,
        ws: ctx.arcadeCityLoc.worldS,
        entranceWx: ctx.arcadeCityLoc.entranceX,
        entranceWs: ctx.arcadeCityLoc.entranceS,
        labelZh: '维多利亚娱乐城',
        labelEn: 'VICTORIA ARCADE',
      },
    };
  }

  function startNavigation(wx: number, ws: number, label: string): void {
    const cleanName = label.trim() || `(${Math.round(wx)}, ${Math.round(wrapTrackS(ws))})`;
    ctx.state.navTarget = { name: cleanName, wx, ws: wrapTrackS(ws) };
    ctx.events.emit('navigation:changed', { active: true, label: cleanName });
    ctx.audio.playUiClick();
    ctx.hud.showToast(t('navStartedToast', { label: cleanName }), 'cyan', 'map');
    if (ctx.worldMapModal?.isOpen() || ctx.playersModal?.isOpen()) {
      const snap = buildWorldMapSnapshot(ctx.mqtt.getRemoteRiders());
      if (ctx.worldMapModal?.isOpen()) ctx.worldMapModal.updateData(snap);
      if (ctx.playersModal?.isOpen()) ctx.playersModal.updateData(snap);
    }
  }

  function cancelNavigation(silent = false): void {
    if (!ctx.state.navTarget) return;
    ctx.state.navTarget = null;
    ctx.events.emit('navigation:changed', { active: false, label: null });
    ctx.hud.setNavigationHud(null);
    if (!silent) {
      ctx.audio.playUiClick();
      ctx.hud.showToast(t('navCancelledToast'), 'gold', 'map');
    }
    if (ctx.worldMapModal?.isOpen() || ctx.playersModal?.isOpen()) {
      const snap = buildWorldMapSnapshot(ctx.mqtt.getRemoteRiders());
      if (ctx.worldMapModal?.isOpen()) ctx.worldMapModal.updateData(snap);
      if (ctx.playersModal?.isOpen()) ctx.playersModal.updateData(snap);
    }
  }

  async function refreshMapAndIntruders(): Promise<void> {
    const [markers, intruders, players, blds] = await Promise.all([
      ctx.serverClient.getMapMarkers(),
      ctx.serverClient.getIntruderRecords(ctx.mqtt.displayRoom),
      ctx.serverClient.getMapPlayers(ctx.mqtt.displayRoom),
      ctx.serverClient.getNamedBuildings(ctx.mqtt.displayRoom),
    ]);
    ctx.state.mapMarkers = markers;
    ctx.state.intruderRecords = intruders;
    ctx.state.mapOnlinePlayers = players;
    ctx.state.namedBuildings = blds;
    syncIntruderVisuals();
    syncNamedBuildingVisuals();
    if (ctx.worldMapModal?.isOpen() || ctx.playersModal?.isOpen()) {
      const snap = buildWorldMapSnapshot(ctx.mqtt.getRemoteRiders());
      if (ctx.worldMapModal?.isOpen()) ctx.worldMapModal.updateData(snap);
      if (ctx.playersModal?.isOpen()) ctx.playersModal.updateData(snap);
    }
  }

  async function teleportPlayerTo(
    wx: number,
    ws: number,
    label: string,
    useCard: boolean,
    headingRad?: number
  ): Promise<void> {
    if (useCard) {
      const res = await ctx.serverClient.useTeleportCard();
      if (!res.ok) {
        ctx.hud.showToast(res.error || t('teleportNoCard'), 'red', 'teleport');
        ctx.worldMapModal.close();
        ctx.playersModal?.close();
        ctx.economyModal.open('shop');
        return;
      }
      if (res.state) ctx.actions.syncEconomyUi(res.state);
    }
    ctx.actions.resetStreetPursuit();
    ctx.actions.resetCombatFlow();
    if (ctx.onFoot.state.active) {
      ctx.onFoot.teleportTo(wx, ws, ctx.voxels);
      if (typeof headingRad === 'number' && Number.isFinite(headingRad)) {
        ctx.onFoot.state.yaw = headingRad;
        ctx.onFoot.state.facingYaw = headingRad;
      }
      ctx.actions.syncLocalOnFootToPlayerState();
    } else {
      ctx.player.teleportToWorld(wx, ws, ctx.voxels, headingRad);
    }
    ctx.worldMapModal.close();
    ctx.playersModal?.close();
    ctx.audio.playTeleport();
    const s = ctx.onFoot.state.active ? ctx.onFoot.state.ws : ctx.player.state.s;
    const lat = wx - roadX(s);
    ctx.world.spawnParticles(s, lat, 1.0, 22, 0x38e2d4, 7.5, 0.18, 0.5, 6, 0);
    ctx.hud.showToast(t('teleportSuccess', { name: label }), 'cyan', 'teleport');
    ctx.actions.saveCurrentSessionState();
  }

  function teleportToArcadeEntrance(): Promise<void> {
    // Arrive slightly back from the red-carpet plaza facing directly at the glowing 3D facade & marquee
    const arrWx = ctx.arcadeCityLoc.entranceX - 5.5;
    const arrWs = ctx.arcadeCityLoc.entranceS - 1.3;
    const faceYaw = Math.atan2(
      -(ctx.arcadeCityLoc.worldX - arrWx),
      signedTrackDelta(ctx.arcadeCityLoc.worldS, arrWs)
    );
    return teleportPlayerTo(arrWx, arrWs, t('arcadeLandmarkLabel'), false, faceYaw);
  }

  ctx.actions.clearArcadeCityVoxels = clearArcadeCityVoxels;
  ctx.actions.returnToTrack = returnToTrack;
  ctx.actions.syncIntruderVisuals = syncIntruderVisuals;
  ctx.actions.syncNamedBuildingVisuals = syncNamedBuildingVisuals;
  ctx.actions.startNavigation = startNavigation;
  ctx.actions.cancelNavigation = cancelNavigation;
  ctx.actions.computeMyBuildingCenters = computeMyBuildingCenters;
  ctx.actions.buildWorldMapSnapshot = buildWorldMapSnapshot;
  ctx.actions.refreshMapAndIntruders = refreshMapAndIntruders;
  ctx.actions.teleportPlayerTo = teleportPlayerTo;
  ctx.actions.teleportToArcadeEntrance = teleportToArcadeEntrance;
}
