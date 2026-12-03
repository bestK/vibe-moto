import { combatImpactTier } from '../game/CombatFeel';
import {
  SavedCustomAvatar,
  setPeerCustomSkin,
} from '../game/CustomAvatarSystem';
import { isWeaponUnlocked } from '../game/GarageSystem';
import { getRiderWorldPos } from '../game/ItemSystem';
import { AVATAR_COUNT, setCustomAvatar } from '../game/PixelAvatars';
import { PlayerPhysics } from '../game/PlayerPhysics';
import { getLapNumber, openWorldGroundY, roadX, signedTrackDelta } from '../game/RoadMath';
import {
  loadSessionState,
  saveSessionState,
  type SavedCameraMode,
  type SavedSessionState,
} from '../game/SessionStateStore';
import type { BlockType } from '../game/VoxelWorld';
import type { WeatherCallbacks, WeatherId } from '../game/WeatherSystem';
import type { CameraMode } from '../game/WorldRenderer';
import {
  CombatHitEvent,
  ItemNetEvent,
  VoxelNetEvent,
  isWeaponType,
} from '../game/types';
import { getLang, t, weatherName } from '../i18n';
import {
  ConnectionStatus,
  LobbyRoomSummary,
  MqttSync,
  PackSpawnTarget,
  RoomInfoSnapshot,
  RoomJoinResult,
  WeatherNetEvent,
} from '../net/MqttSync';
import { GameAccount, GuestMigrationResult, ServerClient } from '../net/ServerClient';
import { WEATHER_ICON_MAP } from '../ui/PixelIcons';
import type { RelicNetEvent, SkillNetEvent } from '../vfx/types';
import type { GameContext } from './GameContext';
import {
  STORAGE_AVATAR_KEY,
  STORAGE_COLOR_KEY,
  STORAGE_NAME_KEY,
  STORAGE_VISUAL_STYLE_KEY,
  copyTextToClipboard,
  hashIdToColorIdx,
  loadSavedCustomAvatar,
  normalizeAngleRad,
  readStorage,
  updateRoomUrlParam,
  writeStorage,
} from './StorageHelpers';

export function initMqttAndPlayer(ctx: GameContext): void {
  const st = ctx.state;

  function getLocalVoiceAvatarIdx(): number | undefined {
    return st.activeCustomAvatarId ? undefined : ctx.player.state.avatarIdx;
  }

  function syncLocalOnFootToPlayerState(): void {
    if (ctx.onFoot.state.active) {
      ctx.player.state.onFoot = true;
      ctx.player.state.footWx = ctx.onFoot.state.wx;
      ctx.player.state.footWy = ctx.onFoot.state.wy;
      ctx.player.state.footWs = ctx.onFoot.state.ws;
      ctx.player.state.footVx = ctx.onFoot.state.vx;
      ctx.player.state.footVy = ctx.onFoot.state.vy;
      ctx.player.state.footVs = ctx.onFoot.state.vs;
      ctx.player.state.footGrounded = ctx.onFoot.state.grounded;
      // Publish true character facing yaw (matches local 3rd-person body orientation & 1st-person aim)
      ctx.player.state.footYaw = ctx.onFoot.state.facingYaw;
      ctx.player.state.footWalkPhase = ctx.onFoot.state.walkPhase;
      ctx.player.state.footBlock = ctx.onFoot.state.selectedBlock;
      ctx.player.state.footSwing = ctx.onFoot.state.swingTimer;
      ctx.player.state.footFanSwing =
        ctx.onFoot.state.swingUsesPalmFan && ctx.onFoot.state.swingTimer > 0;
      ctx.player.state.stance = ctx.onFoot.state.stance;
      ctx.player.state.sliding = ctx.onFoot.state.slideTimer > 0;
      ctx.player.state.rolling = ctx.onFoot.state.rollTimer > 0;
      ctx.player.state.emote = ctx.world.getLocalActiveEmote();
      ctx.player.state.emoteSeq = st.localEmoteSeq;
      ctx.player.state.wandSlow = ctx.onFoot.state.wandSlow;
      ctx.player.state.wandCollapse = ctx.onFoot.state.wandCollapse;
      ctx.player.state.wandCollapseElapsed = ctx.onFoot.state.wandCollapseElapsed;
      ctx.player.state.wandHitStacks = ctx.onFoot.state.wandHitStacks;
    } else if (ctx.player.state.onFoot) {
      ctx.player.state.onFoot = false;
      ctx.player.state.footVx = 0;
      ctx.player.state.footVy = 0;
      ctx.player.state.footVs = 0;
      ctx.player.state.footGrounded = true;
      ctx.player.state.footFanSwing = false;
      ctx.player.state.stance = 'stand';
      ctx.player.state.sliding = false;
      ctx.player.state.rolling = false;
      ctx.player.state.emote = null;
    }
  }

  function applyActiveCustomAvatar(av: SavedCustomAvatar | null, broadcast = true): void {
    st.activeCustomAvatarId = av?.id ?? '';
    setPeerCustomSkin(ctx.mqtt.clientId, av ? av.skin : null);
    if (av && !av.portraitDataUrl) {
      if (broadcast) {
        ctx.mqtt.setCustomSkin(av.skin);
      }
      void import('../game/CustomAvatarStudio').then(({ renderSkinPortraitDataUrl }) => {
        if (st.activeCustomAvatarId !== av.id) return;
        const portrait = renderSkinPortraitDataUrl(av.skin);
        setCustomAvatar(ctx.mqtt.clientId, portrait);
        if (broadcast) {
          ctx.mqtt.setCustomAvatar(portrait);
        }
        ctx.hud.refreshLocalAvatar();
      });
      return;
    }
    const portrait = av ? av.portraitDataUrl ?? null : loadSavedCustomAvatar();
    setCustomAvatar(ctx.mqtt.clientId, portrait);
    if (broadcast) {
      ctx.mqtt.setCustomSkin(av ? av.skin : null);
      ctx.mqtt.setCustomAvatar(portrait);
    }
    ctx.hud.refreshLocalAvatar();
  }

  async function refreshEconomyAndBlueprints(): Promise<void> {
    const [bpsRes, markers, intruders, avatarRes, blds] = await Promise.all([
      ctx.serverClient.getBlueprints(),
      ctx.serverClient.getMapMarkers(),
      ctx.serverClient.getIntruderRecords(ctx.mqtt.displayRoom),
      ctx.serverClient.getCustomAvatars(),
      ctx.serverClient.getNamedBuildings(ctx.mqtt.displayRoom),
      ctx.serverClient.getEconomyState(),
    ]);
    st.savedBlueprints = bpsRes.blueprints;
    st.mapMarkers = markers;
    st.intruderRecords = intruders;
    st.savedCustomAvatars = avatarRes.avatars;
    st.activeCustomAvatarId = avatarRes.activeId;
    st.namedBuildings = blds;
    ctx.actions.syncEconomyUi(ctx.serverClient.getCachedEconomyState());
    ctx.actions.syncIntruderVisuals();
    ctx.actions.syncNamedBuildingVisuals();

    const activeAv =
      st.savedCustomAvatars.find((a) => a.id === st.activeCustomAvatarId) ?? null;
    if (activeAv) {
      applyActiveCustomAvatar(activeAv, true);
    }
    if (ctx.avatarStudioModal?.isOpen()) {
      ctx.avatarStudioModal.refreshSaved(st.savedCustomAvatars, st.activeCustomAvatarId);
    }
  }

  function awardRaceCoins(kind: 'lap' | 'ko' | 'nearmiss' | 'race', amount: number): void {
    void ctx.serverClient.claimReward(kind, amount).then((res) => {
      if (res.ok && res.state) {
        ctx.actions.syncEconomyUi(res.state);
      }
    });
  }

  const weatherCallbacks: WeatherCallbacks = {
    onWeatherChange(next: WeatherId, manual: boolean) {
      ctx.hud.setWeather(next);
      ctx.events.emit('weather:changed', { weather: next, manual });
      const accent = next === 'storm' || next === 'fog' || next === 'snow' ? 'cyan' : 'gold';
      const icon = WEATHER_ICON_MAP[next];
      const label = weatherName(next);
      ctx.hud.showToast(label, accent, icon);
      if (!manual) {
        ctx.hud.pushBroadcast(label, accent, icon);
      }
    },
    onThunder(intensity: number) {
      ctx.audio.playThunder(intensity);
      ctx.world.triggerShake(0.14 * intensity, 0.16);
    },
  };
  ctx.weatherCallbacks = weatherCallbacks;

  function triggerLocalWeatherChange(explicit?: WeatherId): WeatherId {
    const nowMs = Date.now();
    const holdMs = ctx.weather.getManualHoldMs();
    let next: WeatherId;
    if (explicit) {
      ctx.weather.setWeather(explicit, true, weatherCallbacks, holdMs, nowMs);
      next = ctx.weather.getWeather();
    } else {
      next = ctx.weather.cycleWeather(weatherCallbacks, nowMs);
    }
    ctx.mqtt.publishWeatherEvent(next, holdMs);
    return next;
  }

  st.handleIncomingWeatherEventRef = (ev: WeatherNetEvent) => {
    ctx.weather.applyRemoteWeatherSync(
      ev.weather,
      ev.durationMs,
      ev.ts,
      weatherCallbacks,
      Date.now()
    );
  };

  function syncDeterministicRoomSystems(roomSlug: string): void {
    const w = ctx.weather.setRoom(roomSlug, Date.now());
    ctx.hud?.setWeather(w);
    ctx.traffic.setRoom(roomSlug);
    ctx.animals.setRoom(roomSlug);
  }

  async function joinGameRoom(
    room: string,
    password = '',
    title = '',
    showToast = true
  ): Promise<RoomJoinResult> {
    const res = await ctx.mqtt.joinRoom(room, password, title);
    if (!res.ok) return res;
    updateRoomUrlParam(res.room);
    const roomInfo = ctx.mqtt.getRoomInfo();
    ctx.hud.setRoomInfo(roomInfo.room, roomInfo.locked, roomInfo.title, roomInfo.isHost);
    ctx.hud.closeHomeModal(true);
    ctx.actions.resetStreetPursuit();
    ctx.actions.resetCombatFlow();
    ctx.items.resetActiveEffects();
    ctx.player.state.incomingLockName = null;
    st.pendingCoopInvite = null;
    ctx.vfxHud?.hideCoopInvite();
    syncDeterministicRoomSystems(res.room);
    ctx.voxels.loadRoom(res.room);
    ctx.serverClient?.connectRoom(res.room);
    ctx.audio.playSpawnChime();
    if (showToast) {
      const displayLabel = res.room === 'global' ? t('publicHall') : roomInfo.title || res.room;
      ctx.hud.showToast(
        t(res.created ? 'roomCreated' : 'roomJoined', { room: displayLabel }),
        'cyan',
        res.locked ? 'lock' : 'door'
      );
    }
    return res;
  }

  function applyLocalPlayerName(rawName: string, showToast = false): void {
    const clean = rawName.trim().slice(0, 14);
    if (!clean) return;
    writeStorage(STORAGE_NAME_KEY, clean);
    ctx.player.state.name = clean;
    ctx.hud?.applyExternalName(clean);
    ctx.mqtt.setName(clean);
    ctx.serverClient?.setPlayerName(clean);
    if (ctx.serverClient?.getAccount()) {
      void ctx.serverClient.syncProfile({ displayName: clean });
    } else {
      ctx.serverClient?.setGuestProfileMeta({
        displayName: clean,
        colorIdx: ctx.colorIdx,
        avatarIdx: ctx.player.state.avatarIdx,
      });
      void ctx.serverClient?.pushGuestProfileToCloud();
    }
    if (ctx.worldMapModal?.isOpen() || ctx.playersModal?.isOpen()) {
      const snap = ctx.actions.buildWorldMapSnapshot(ctx.mqtt.getRemoteRiders());
      if (ctx.worldMapModal?.isOpen()) ctx.worldMapModal.updateData(snap);
      if (ctx.playersModal?.isOpen()) ctx.playersModal.updateData(snap);
    }
    if (showToast) {
      ctx.hud?.showToast(
        getLang() === 'zh' ? `昵称已改为「${clean}」` : `Renamed to "${clean}"`,
        'gold',
        'edit'
      );
    }
  }

  function formatMigrationSummary(res?: GuestMigrationResult): string {
    const zh = getLang() === 'zh';
    if (!res) return zh ? '已完成同步' : 'Synced';
    const parts: string[] = [];
    if (res.extraCoins > 0) parts.push(zh ? `+${res.extraCoins}金币` : `+${res.extraCoins} coins`);
    if (res.garageUpgrades > 0)
      parts.push(zh ? `+${res.garageUpgrades}改装` : `+${res.garageUpgrades} mods`);
    if (res.newWeapons > 0)
      parts.push(zh ? `+${res.newWeapons}武器` : `+${res.newWeapons} weapons`);
    if (res.extraBlocks > 0)
      parts.push(zh ? `+${res.extraBlocks}材料` : `+${res.extraBlocks} blocks`);
    if (res.blueprints > 0)
      parts.push(zh ? `+${res.blueprints}蓝图` : `+${res.blueprints} blueprints`);
    if (res.mapMarkers > 0)
      parts.push(zh ? `+${res.mapMarkers}标记` : `+${res.mapMarkers} markers`);
    if (res.customAvatars > 0)
      parts.push(zh ? `+${res.customAvatars}形象` : `+${res.customAvatars} avatars`);
    if (res.ownedWorldBlocks > 0)
      parts.push(
        zh ? `${res.ownedWorldBlocks}建筑方块归属` : `${res.ownedWorldBlocks} owned blocks`
      );
    if (res.ownedNamedBuildings > 0)
      parts.push(
        zh ? `${res.ownedNamedBuildings}座建筑` : `${res.ownedNamedBuildings} buildings`
      );
    return parts.length > 0 ? parts.join(' · ') : zh ? '已完成同步' : 'Synced';
  }

  async function refreshGuestMigrationPreview(toastIfAvailable: boolean): Promise<void> {
    const fp = ctx.serverClient.getBrowserFingerprint();
    if (!ctx.serverClient.isAuthenticated()) {
      ctx.hud.setFingerprintState(fp, null);
      return;
    }
    const preview = await ctx.serverClient.previewGuestMigration();
    ctx.hud.setFingerprintState(fp, preview);
    if (toastIfAvailable && preview?.hasData) {
      ctx.hud.showToast(t('migrateDetectedToast'), 'gold', 'user');
    }
  }

  function applyLoggedInAccount(acc: GameAccount): void {
    const dn = (acc.displayName || acc.username).slice(0, 14);
    writeStorage(STORAGE_NAME_KEY, dn);
    ctx.player.state.name = dn;
    ctx.mqtt.setName(dn);
    ctx.hud.applyExternalName(dn);
    if (Number.isFinite(acc.avatarIdx)) {
      const safeAv = ((Math.trunc(acc.avatarIdx) % AVATAR_COUNT) + AVATAR_COUNT) % AVATAR_COUNT;
      ctx.player.state.avatarIdx = safeAv;
      ctx.mqtt.setAvatar(safeAv);
      writeStorage(STORAGE_AVATAR_KEY, String(safeAv));
      ctx.hud.refreshLocalAvatar();
    }
    void refreshEconomyAndBlueprints();
  }

  function copyCurrentRoomInviteLink(): void {
    const roomSlug = ctx.mqtt.displayRoom;
    const baseUrl = `${window.location.origin}${window.location.pathname}`;
    let shareUrl = baseUrl;
    if (roomSlug !== 'global') {
      const params = new URLSearchParams();
      params.set('room', roomSlug);
      if (ctx.mqtt.isRoomLocked && ctx.mqtt.roomPassword) {
        params.set('pwd', ctx.mqtt.roomPassword);
      }
      shareUrl = `${baseUrl}?${params.toString()}`;
    }
    copyTextToClipboard(shareUrl);
    ctx.hud.showToast(t('linkCopied'), 'gold', 'copy');
  }

  function buildCurrentSessionState(): SavedSessionState | null {
    if (!st.sessionPersistenceReady || !ctx.player || !ctx.onFoot || !ctx.world) return null;
    if (ctx.player.isWandCollapsed() || ctx.onFoot.isWandCollapsed()) return null;

    const ps = ctx.player.state;
    const bikePose = ctx.player.getWorldPose();
    const camMode: SavedCameraMode =
      ctx.world.cameraMode === 0 || ctx.world.cameraMode === 1 || ctx.world.cameraMode === 2
        ? ctx.world.cameraMode
        : 0;
    const lap = Math.max(1, st.lastLap, getLapNumber(ps.s));
    const mode = ctx.onFoot.state.active ? 'onFoot' : 'riding';
    const freeRoam = Boolean(ps.freeRoam);
    const bikeHeading = normalizeAngleRad(
      typeof ps.heading === 'number' && Number.isFinite(ps.heading) ? ps.heading : bikePose.yaw
    );
    const freeHeading = normalizeAngleRad(bikePose.yaw);

    const bike = {
      s: ps.s,
      x: ps.x,
      y: ps.y,
      speed: ps.speed,
      lap,
      heading: bikeHeading,
      freeWx: bikePose.wx,
      freeWy: bikePose.wy,
      freeWs: bikePose.ws,
      freeHeading,
      weapon: ps.weapon,
      nitro: Math.max(0, Math.min(100, ps.nitro)),
      hp: Math.max(0, ps.hp),
      cameraMode: camMode,
    };

    const room = ctx.mqtt?.displayRoom || ctx.mqtt.getRoomInfo().room;

    if (mode === 'onFoot') {
      const f = ctx.onFoot.state;
      const pb = f.parkedBike;
      const pbS = Number.isFinite(pb.ws) ? pb.ws : ps.s;
      const pbX = Number.isFinite(pb.wx) ? pb.wx - roadX(pbS) : ps.x;
      const pbY = Number.isFinite(pb.wy)
        ? Math.max(0, pb.wy - openWorldGroundY(pb.wx, pbS))
        : ps.y;
      return {
        version: 1,
        savedAt: Date.now(),
        room,
        mode: 'onFoot',
        freeRoam,
        bike,
        onFoot: {
          wx: f.wx,
          wy: f.wy,
          ws: f.ws,
          yaw: normalizeAngleRad(f.yaw),
          pitch: Math.max(-1.45, Math.min(1.45, f.pitch)),
          stance: f.stance,
          cameraMode: f.cameraMode,
          selectedBlock: f.selectedBlock,
          parkedBikeS: pbS,
          parkedBikeX: pbX,
          parkedBikeY: pbY,
          parkedBikeWx: pb.wx,
          parkedBikeWy: pb.wy,
          parkedBikeWs: pb.ws,
          parkedBikeHeading: normalizeAngleRad(pb.yaw),
          parkedBikeFreeRoam: freeRoam,
        },
      };
    }

    return {
      version: 1,
      savedAt: Date.now(),
      room,
      mode: 'riding',
      freeRoam,
      bike,
    };
  }

  function saveCurrentSessionState(): void {
    const snap = buildCurrentSessionState();
    if (!snap) return;
    saveSessionState(snap);
    st.lastSessionAutosaveMs = performance.now();
    ctx.events.emit('session:save', { reason: 'manual' });
  }

  function restoreSavedSessionOnBoot(): boolean {
    const saved = loadSessionState();
    if (!saved) return false;
    const initialRoom = ctx.mqtt.getRoomInfo().room;
    if (saved.room && saved.room !== initialRoom) return false;

    const maxHp = ctx.player.getMaxHp();
    const restoredHp = saved.bike.hp > 0 ? Math.min(maxHp, saved.bike.hp) : maxHp;
    const restoredNitro = Math.max(0, Math.min(100, saved.bike.nitro));
    const restoredWeapon =
      isWeaponType(saved.bike.weapon) && isWeaponUnlocked(st.garageState, saved.bike.weapon)
        ? saved.bike.weapon
        : null;

    if (saved.bike.cameraMode !== undefined) {
      ctx.world.cameraMode = saved.bike.cameraMode as CameraMode;
      ctx.hud.setCameraMode(ctx.world.cameraMode);
    }

    if (saved.mode === 'onFoot' && saved.onFoot) {
      const f = saved.onFoot;
      const pbWx = f.parkedBikeWx;
      const pbWs = f.parkedBikeWs;
      const pbGroundY = openWorldGroundY(pbWx, pbWs);
      let pbWy = Math.max(
        pbGroundY,
        ctx.voxels.getSupportHeight(
          pbWx,
          pbWs,
          0.45,
          0.85,
          Math.max(f.parkedBikeWy + 1.2, pbGroundY + 64)
        )
      );
      if (f.parkedBikeWy > pbWy && f.parkedBikeWy - pbWy < 12) {
        pbWy = f.parkedBikeWy;
      }

      ctx.player.remountAt(pbWx, pbWy, pbWs, f.parkedBikeHeading);
      ctx.player.parkForDismount();
      ctx.player.state.hp = restoredHp;
      ctx.player.state.nitro = restoredNitro;
      if (restoredWeapon !== null) {
        ctx.player.cycleWeapon(restoredWeapon);
      }

      ctx.onFoot.dismountFromBike(pbWx, pbWy, pbWs, f.parkedBikeHeading, ctx.voxels);

      const footGroundY = openWorldGroundY(f.wx, f.ws);
      let safeFootWy = Math.max(
        footGroundY,
        ctx.voxels.getSupportHeight(
          f.wx,
          f.ws,
          0.34,
          0.34,
          Math.max(f.wy + 1.2, footGroundY + 64)
        )
      );
      if (f.wy > safeFootWy && f.wy - safeFootWy < 12) {
        safeFootWy = f.wy;
      }
      let guard = 0;
      while (
        guard < 16 &&
        ctx.voxels.overlapsBox(f.wx, safeFootWy + 0.05, f.ws, 0.34, 1.67, 0.34)
      ) {
        safeFootWy += 1.0;
        guard++;
      }

      ctx.onFoot.state.wx = f.wx;
      ctx.onFoot.state.wy = safeFootWy;
      ctx.onFoot.state.ws = f.ws;
      ctx.onFoot.state.vx = 0;
      ctx.onFoot.state.vy = 0;
      ctx.onFoot.state.vs = 0;
      ctx.onFoot.state.yaw = f.yaw;
      ctx.onFoot.state.facingYaw = f.yaw;
      ctx.onFoot.state.pitch = Math.max(-1.45, Math.min(1.45, f.pitch));
      ctx.onFoot.state.grounded = true;
      ctx.onFoot.state.supportY = safeFootWy;
      ctx.onFoot.state.stance = f.stance;
      ctx.onFoot.state.slideTimer = 0;
      ctx.onFoot.state.rollTimer = 0;
      ctx.onFoot.state.eyeHeightOffset =
        f.stance === 'prone' ? -1.06 : f.stance === 'crouch' ? -0.46 : 0;
      ctx.onFoot.setCameraMode(f.cameraMode);
      ctx.onFoot.selectBlock(f.selectedBlock as BlockType);
      ctx.onFoot.state.distToBike = Math.hypot(
        ctx.onFoot.state.wx - pbWx,
        ctx.onFoot.state.wy - pbWy,
        signedTrackDelta(ctx.onFoot.state.ws, pbWs)
      );
      ctx.onFoot.refreshAim(ctx.voxels);

      syncLocalOnFootToPlayerState();
      st.lastLap = Math.max(1, saved.bike.lap, getLapNumber(ctx.player.state.s));
      ctx.animals.setSpawnSafeOrigin(ctx.onFoot.state.ws);
      ctx.hud.setOnFootCameraMode(ctx.onFoot.state.cameraMode);
      ctx.hud.setOpenWorldMode(
        true,
        true,
        ctx.onFoot.state.selectedBlock,
        ctx.onFoot.state.distToBike,
        Boolean(ctx.onFoot.state.aimHit)
      );
      ctx.actions.syncHudState();
      return true;
    }

    if (saved.freeRoam) {
      const fx = saved.bike.freeWx;
      const fs = saved.bike.freeWs;
      const groundY = openWorldGroundY(fx, fs);
      let safeWy = Math.max(
        groundY,
        ctx.voxels.getSupportHeight(
          fx,
          fs,
          0.45,
          0.85,
          Math.max(saved.bike.freeWy + 1.2, groundY + 64)
        )
      );
      if (saved.bike.freeWy > safeWy && saved.bike.freeWy - safeWy < 12) {
        safeWy = saved.bike.freeWy;
      }
      let guard = 0;
      while (guard < 16 && ctx.voxels.overlapsBox(fx, safeWy + 0.08, fs, 0.45, 1.4, 0.45)) {
        safeWy += 1.0;
        guard++;
      }
      ctx.player.remountAt(fx, safeWy, fs, saved.bike.freeHeading);
    } else {
      const safeS = Math.max(0, saved.bike.s);
      const safeX = Math.max(-10.2, Math.min(10.2, saved.bike.x));
      ctx.player.spawnAt(safeS, safeX, 0);
      ctx.player.state.x = safeX;
      ctx.player.state.y = Math.max(0, Math.min(12, saved.bike.y));
    }

    ctx.player.state.hp = restoredHp;
    ctx.player.state.nitro = restoredNitro;
    if (restoredWeapon !== null) {
      ctx.player.cycleWeapon(restoredWeapon);
    }
    st.lastLap = Math.max(1, saved.bike.lap, getLapNumber(ctx.player.state.s));
    ctx.animals.setSpawnSafeOrigin(ctx.player.state.s);
    ctx.hud.setOpenWorldMode(
      Boolean(ctx.player.state.freeRoam),
      false,
      ctx.onFoot.state.selectedBlock,
      0,
      false
    );
    ctx.actions.syncHudState();
    return true;
  }

  // Instantiate MqttSync
  const mqtt = new MqttSync(
    ctx.initialName,
    ctx.savedColor ?? 0,
    ctx.savedAvatar ?? 0,
    {
      onStatus(status: ConnectionStatus) {
        st.lastConnStatus = status;
        st.lastOnlineCount = ctx.mqtt.getOnlineCount();
        ctx.hud.setConnectionStatus(status, st.lastOnlineCount);
      },
      onInitialPackSpawn(target: PackSpawnTarget) {
        if (st.restoredSessionOnBoot) return;
        ctx.actions.spawnPackWarpFx(target);
      },
      onIncomingHit(ev: CombatHitEvent) {
        if (ev.to !== ctx.mqtt.clientId) return;
        if (ev.weapon === 7) {
          ctx.actions.applyLocalWandHit(ev.knockX);
          return;
        }
        if (!ctx.player.canTakeCombatHit()) return;
        const isKo = ctx.player.applyExternalHit(ev.dmg, ev.knockX, ev.ko);
        const attacker = ctx.mqtt.getRemoteRiders().find((r) => r.id === ev.from);
        if (attacker) {
          const source = getRiderWorldPos(attacker);
          ctx.actions.showLocalDamageFrom(source.wx, source.ws, isKo || ev.dmg >= 38);
        } else {
          ctx.actions.showLocalDamageDirection(ev.knockX, 0, isKo);
        }
        if (ctx.onFoot.state.active) {
          ctx.onFoot.applyKnockback(ev.knockX * 0.65, 0, isKo ? 6.4 : 4.2);
          ctx.world.triggerLocalHitReaction(isKo || ev.dmg >= 25);
        }

        const impactTier = combatImpactTier(ev.dmg, isKo);
        ctx.audio.playCombatImpact(ev.weapon, impactTier);
        ctx.events.emit('combat:hit', {
          weapon: ev.weapon,
          tier: impactTier,
          victimId: ctx.player.state.id,
          hitCount: 1,
        });
        ctx.audio.playHurtVoice(isKo, false, getLocalVoiceAvatarIdx());
        if (isKo) {
          ctx.audio.playCrash();
        }
        ctx.world.triggerShake(isKo ? 0.65 : 0.36, isKo ? 0.38 : 0.22);
        ctx.world.spawnParticles(
          ctx.player.state.s,
          ctx.player.state.x,
          0.95,
          isKo ? 20 : 12,
          isKo ? 0xff2a54 : 0xffd166,
          9.0,
          0.18,
          0.48,
          14,
          ctx.player.state.speed * 0.35
        );
        ctx.world.spawnHitPopup(
          isKo ? 'KO' : ev.weapon === 1 ? 'BONK' : ev.weapon === 2 ? 'SMACK' : 'POW',
          ctx.player.state.s,
          ctx.player.state.x,
          1.75
        );
        ctx.hud.showToast(
          isKo ? t('koBy', { name: ev.fromName }) : t('hitBy', { name: ev.fromName }),
          'red',
          isKo ? 'skull' : 'blast'
        );
      },
      onItemEvent(ev: ItemNetEvent) {
        ctx.items.handleNetEvent(ev, ctx.player.state, ctx.itemCallbacks);
      },
      onSkillEvent(ev: SkillNetEvent) {
        st.handleIncomingSkillEventRef?.(ev);
      },
      onRelicEvent(ev: RelicNetEvent) {
        st.handleIncomingRelicEventRef?.(ev);
      },
      onVoxelEvent(ev: VoxelNetEvent) {
        if (ev.op === 'set' && ev.b && ev.b >= 1 && ev.b <= 10) {
          ctx.voxels.setBlock(
            ev.gx,
            ev.gy,
            ev.gz,
            ev.b as BlockType,
            true,
            ev.ownerId,
            ev.ownerName
          );
        } else if (ev.op === 'del') {
          ctx.voxels.removeBlock(ev.gx, ev.gy, ev.gz);
        }
      },
      onWeatherEvent(ev: WeatherNetEvent) {
        st.handleIncomingWeatherEventRef?.(ev);
      },
      onRemoteCustomAvatar(peerId: string, dataUrl: string | null) {
        setCustomAvatar(peerId, dataUrl);
      },
      onRemoteCustomSkin(peerId: string, skin) {
        setPeerCustomSkin(peerId, skin);
      },
      onPeerEvent(msg: string) {
        ctx.hud.showToast(msg, 'cyan', 'globe');
      },
      onRoomPasswordRequired(roomSlug: string, reason?: 'password_required' | 'wrong_password') {
        ctx.actions.clearHeldInputs();
        ctx.hud.setRoomInfo(roomSlug, true);
        ctx.hud.openHomeModal(
          roomSlug,
          t(reason === 'wrong_password' ? 'wrongPassword' : 'passwordRequired'),
          true
        );
      },
      onRoomInfoChange(info: RoomInfoSnapshot) {
        ctx.hud.setRoomInfo(info.room, info.locked, info.title, info.isHost);
        if (ctx.weather.getRoom() !== info.room) {
          syncDeterministicRoomSystems(info.room);
        }
        if (ctx.hud.isHomeAuthLocked()) {
          ctx.hud.closeHomeModal(true);
        }
      },
      onLobbyRoomsChange(rooms: LobbyRoomSummary[]) {
        ctx.hud.setLobbyRooms(rooms);
      },
    },
    ctx.initialCustomAvatar
  );
  ctx.mqtt = mqtt;

  const colorIdx = ctx.savedColor ?? hashIdToColorIdx(mqtt.clientId);
  ctx.colorIdx = colorIdx;
  if (ctx.savedColor === null) {
    writeStorage(STORAGE_COLOR_KEY, String(colorIdx));
    mqtt.setColor(colorIdx);
  }

  const initialAvatar = ctx.savedAvatar ?? colorIdx % AVATAR_COUNT;
  ctx.initialAvatar = initialAvatar;
  if (ctx.savedAvatar === null) {
    writeStorage(STORAGE_AVATAR_KEY, String(initialAvatar));
    mqtt.setAvatar(initialAvatar);
  }

  if (ctx.initialCustomAvatar) {
    setCustomAvatar(mqtt.clientId, ctx.initialCustomAvatar);
  }

  ctx.player = new PlayerPhysics(
    mqtt.clientId,
    ctx.initialName,
    colorIdx,
    initialAvatar,
    (reach) => ctx.actions.getStreetPursuitCounterSide(reach)
  );

  ctx.actions.getLocalVoiceAvatarIdx = getLocalVoiceAvatarIdx;
  ctx.actions.syncLocalOnFootToPlayerState = syncLocalOnFootToPlayerState;
  ctx.actions.applyActiveCustomAvatar = applyActiveCustomAvatar;
  ctx.actions.refreshEconomyAndBlueprints = refreshEconomyAndBlueprints;
  ctx.actions.awardRaceCoins = awardRaceCoins;
  ctx.actions.triggerLocalWeatherChange = triggerLocalWeatherChange;
  ctx.actions.syncDeterministicRoomSystems = syncDeterministicRoomSystems;
  ctx.actions.joinGameRoom = joinGameRoom;
  ctx.actions.applyLocalPlayerName = applyLocalPlayerName;
  ctx.actions.formatMigrationSummary = formatMigrationSummary;
  ctx.actions.refreshGuestMigrationPreview = refreshGuestMigrationPreview;
  ctx.actions.applyLoggedInAccount = applyLoggedInAccount;
  ctx.actions.copyCurrentRoomInviteLink = copyCurrentRoomInviteLink;
  ctx.actions.saveCurrentSessionState = saveCurrentSessionState;
  ctx.actions.restoreSavedSessionOnBoot = restoreSavedSessionOnBoot;
}

export function initServerClient(ctx: GameContext): void {
  const initialRoomInfo = ctx.mqtt.getRoomInfo();
  ctx.actions.syncDeterministicRoomSystems(initialRoomInfo.room);
  ctx.voxels.loadRoom(initialRoomInfo.room);
  ctx.actions.clearArcadeCityVoxels();

  ctx.serverClient = new ServerClient(ctx.mqtt.clientId, ctx.initialName, {
    onStatusChange(status, url) {
      ctx.hud.setServerState(status, url);
    },
    onAccountChange(account) {
      ctx.hud.setAccountState(account);
    },
    onWorldSnapshot(_room, blocks) {
      ctx.voxels.replaceFromServer(blocks);
      ctx.actions.clearArcadeCityVoxels();
    },
    onVoxelUpdate(ev) {
      if (ev.op === 'set' && ev.b && ev.b >= 1 && ev.b <= 10) {
        ctx.voxels.setBlock(
          ev.gx ?? 0,
          ev.gy ?? 0,
          ev.gz ?? 0,
          ev.b as BlockType,
          true,
          ev.ownerId,
          ev.ownerName
        );
      } else if (ev.op === 'del') {
        ctx.voxels.removeBlock(ev.gx ?? 0, ev.gy ?? 0, ev.gz ?? 0);
      } else if (ev.op === 'clear') {
        ctx.voxels.clearAll();
      }
    },
    onVoxelRejected(_reason, ownerName, remainingSec) {
      ctx.hud.showToast(
        t('shieldBlockedToast', {
          owner: ownerName || '其他玩家',
          sec: Math.max(1, remainingSec),
        }),
        'red',
        'shield'
      );
      ctx.serverClient.connectRoom(ctx.mqtt.displayRoom);
      void ctx.actions.refreshEconomyAndBlueprints();
    },
    onIntruderAlert(record) {
      ctx.state.intruderRecords = [
        record,
        ...ctx.state.intruderRecords.filter((r) => r.id !== record.id),
      ].slice(0, 100);
      ctx.actions.syncIntruderVisuals();
      ctx.audio.playIntruderAlert();
      const msg = t('intruderAlertToast', { name: record.intruderName });
      ctx.hud.showToast(msg, 'red', 'intruder');
      ctx.hud.pushBroadcast(msg, 'red', 'intruder');
      if (ctx.worldMapModal?.isOpen()) {
        ctx.worldMapModal.updateData(
          ctx.actions.buildWorldMapSnapshot(ctx.mqtt.getRemoteRiders())
        );
      }
    },
  });
}

export function initSessionAndAuth(ctx: GameContext): void {
  const initialRoomInfo = ctx.mqtt.getRoomInfo();

  ctx.hud.setServerState(ctx.serverClient.getStatus(), ctx.serverClient.getServerUrl());
  ctx.hud.setAccountState(ctx.serverClient.getAccount());
  ctx.hud.setFingerprintState(ctx.serverClient.getBrowserFingerprint(), null);
  ctx.serverClient.setGuestProfileMeta({
    displayName: ctx.player.state.name,
    colorIdx: ctx.player.state.colorIdx,
    avatarIdx: ctx.player.state.avatarIdx,
    kos: ctx.player.state.kos,
  });

  const savedStyle = readStorage(STORAGE_VISUAL_STYLE_KEY);
  if (savedStyle === 'pixel') {
    ctx.world.setPixelScale(2);
    ctx.hud.setPixelScale(2);
  } else {
    ctx.world.setVisualStyle('hq');
    ctx.hud.setPixelScale(1);
  }
  ctx.actions.syncEconomyUi(ctx.serverClient.getCachedEconomyState());
  ctx.actions.syncGarageToControllers(true);

  ctx.state.restoredSessionOnBoot = ctx.actions.restoreSavedSessionOnBoot();
  ctx.state.sessionPersistenceReady = true;
  ctx.state.lastSessionAutosaveMs = performance.now();
  window.addEventListener('beforeunload', () => ctx.actions.saveCurrentSessionState());
  window.addEventListener('pagehide', () => ctx.actions.saveCurrentSessionState());

  ctx.serverClient.connectRoom(initialRoomInfo.room);
  void ctx.serverClient.verifySession().then(async (acc) => {
    if (acc) {
      ctx.hud.setAccountState(acc);
      await ctx.actions.refreshEconomyAndBlueprints();
      void ctx.actions.refreshGuestMigrationPreview(false);
    } else {
      const hydrated = await ctx.serverClient.hydrateGuestFromFingerprint();
      if (hydrated.restored && hydrated.profile) {
        if (
          hydrated.profile.displayName &&
          (/^RIDER_[0-9A-Z]{4}$/i.test(ctx.player.state.name) || !readStorage(STORAGE_NAME_KEY))
        ) {
          const dn = hydrated.profile.displayName.slice(0, 14);
          writeStorage(STORAGE_NAME_KEY, dn);
          ctx.player.state.name = dn;
          ctx.mqtt.setName(dn);
          ctx.hud.applyExternalName(dn);
        }
        if (Number.isFinite(hydrated.profile.avatarIdx)) {
          const safeAv =
            ((Math.trunc(hydrated.profile.avatarIdx) % AVATAR_COUNT) + AVATAR_COUNT) %
            AVATAR_COUNT;
          ctx.player.state.avatarIdx = safeAv;
          ctx.mqtt.setAvatar(safeAv);
          writeStorage(STORAGE_AVATAR_KEY, String(safeAv));
          ctx.hud.refreshLocalAvatar();
        }
        ctx.hud.showToast(t('fpRestoredToast'), 'cyan', 'server');
      }
      await ctx.actions.refreshEconomyAndBlueprints();
    }
  });

  ctx.hud.setRoomInfo(
    initialRoomInfo.room,
    initialRoomInfo.locked,
    initialRoomInfo.title,
    initialRoomInfo.isHost
  );
}
