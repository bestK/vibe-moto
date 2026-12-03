import * as THREE from 'three';
import type { BotSummary } from '../game/AiRivals';
import {
  type BikeModId,
  type BuildingIncomeSummary,
  type GarageState,
  computeGarageModifiers,
} from '../game/GarageSystem';
import { getRiderWorldPos } from '../game/ItemSystem';
import { AVATAR_COUNT, setCustomAvatar } from '../game/PixelAvatars';
import { openWorldGroundY, roadX, signedTrackDelta, wrapTrackS } from '../game/RoadMath';
import { type BlockType, groundPlaceGy } from '../game/VoxelWorld';
import type { WeatherId } from '../game/WeatherSystem';
import type { WorldRenderer } from '../game/WorldRenderer';
import type { RiderRenderState, TrafficCar, WeaponType } from '../game/types';
import type { RelicStateSnapshot } from '../gameplay/relic/RelicLastStandManager';
import type { RoomJoinResult } from '../net/MqttSync';
import type { EconomyState } from '../net/ServerClient';
import type { EconomyTab } from '../ui/EconomyModal';
import type {
  HudCombatState,
  HudDrawerState,
  HudModalId,
  HudMode,
  HudSkillTrayState,
  LayoutTier,
  PointerMode,
} from '../ui/LayoutManager';
import type { RadialWheelAim } from '../ui/RadialWheelOverlay';
import { ABILITY_BY_ID } from '../vfx/abilities/AbilitySpecs';
import type { AbilityId, QualityLevel } from '../vfx/types';
import type { GameContext, PerfSnapshot } from './GameContext';

const TRAFFIC_KIND_NAMES = ['sedan', 'muscle', 'pickup', 'police', 'truck'] as const;

export function initDebugHooks(ctx: GameContext): void {
  const st = ctx.state;
  const _originTmp = new THREE.Vector3();
  const _targetTmp = new THREE.Vector3();

  function syncPerfViewportMetrics(): void {
    const m = ctx.world.getViewportMetrics();
    const p = ctx.world.getPerfState();
    st.perfSnapshot.qualityTier = p.qualityTier;
    st.perfSnapshot.effectiveDpr = p.effectiveDpr;
    st.perfSnapshot.cssW = m.cssW;
    st.perfSnapshot.cssH = m.cssH;
    st.perfSnapshot.bufW = m.bufW;
    st.perfSnapshot.bufH = m.bufH;
    st.perfSnapshot.camAspect = m.camAspect;
    st.perfSnapshot.aspectDiff = m.aspectDiff;
  }

  ctx.actions.syncPerfViewportMetrics = syncPerfViewportMetrics;

  function buildSyncDiagnosticsSnapshot() {
    const originS = wrapTrackS(ctx.onFoot.state.active ? ctx.onFoot.state.ws : ctx.player.state.s);
    const nowUtcSec = Date.now() * 0.001;
    if (st.isPageHidden || st.currentTraffic.length === 0) {
      st.currentTraffic = ctx.traffic.update(originS, nowUtcSec, 0);
    }
    if (st.isPageHidden || st.currentAnimals.length === 0) {
      st.currentAnimals = ctx.animals.update(
        0,
        originS,
        ctx.player.state.x,
        ctx.player.state.y,
        0,
        true,
        true,
        false,
        ctx.animalCallbacks,
        nowUtcSec
      );
    }
    const remoteList = ctx.mqtt.getRemoteRiders();
    const remoteRiders = remoteList.map((r) => ({
      id: r.id,
      name: r.name,
      s: Math.round(r.s * 100) / 100,
      x: Math.round(r.x * 100) / 100,
      y: Math.round(r.y * 100) / 100,
      speed: Math.round(r.speed * 100) / 100,
      hp: r.hp,
      freeRoam: Boolean(r.freeRoam),
      onFoot: Boolean(r.onFoot),
      worldX: r.worldX !== undefined ? Math.round(r.worldX * 100) / 100 : undefined,
      worldY: r.worldY !== undefined ? Math.round(r.worldY * 100) / 100 : undefined,
      worldS: r.worldS !== undefined ? Math.round(r.worldS * 100) / 100 : undefined,
      heading: r.heading !== undefined ? Math.round(r.heading * 1000) / 1000 : undefined,
      footWx: r.footWx !== undefined ? Math.round(r.footWx * 100) / 100 : undefined,
      footWy: r.footWy !== undefined ? Math.round(r.footWy * 100) / 100 : undefined,
      footWs: r.footWs !== undefined ? Math.round(r.footWs * 100) / 100 : undefined,
      footYaw: r.footYaw !== undefined ? Math.round(r.footYaw * 1000) / 1000 : undefined,
    }));

    const sortedTraffic = st.currentTraffic
      .slice()
      .sort((a, b) => {
        const da = signedTrackDelta(a.s, originS);
        const db = signedTrackDelta(b.s, originS);
        const aAhead = da >= 0 ? 0 : 1;
        const bAhead = db >= 0 ? 0 : 1;
        if (aAhead !== bAhead) return aAhead - bAhead;
        return Math.abs(da) - Math.abs(db) || a.id - b.id;
      });
    const trafficSample = sortedTraffic.slice(0, 3).map((c) => ({
      id: c.id,
      s: Math.round(c.s * 100) / 100,
      x: Math.round(c.x * 100) / 100,
      kind: TRAFFIC_KIND_NAMES[c.type] ?? 'sedan',
    }));

    const activeAnimals = st.currentAnimals
      .filter((a) => a.active)
      .sort((a, b) => {
        const da = signedTrackDelta(a.s, originS);
        const db = signedTrackDelta(b.s, originS);
        const aAhead = da >= 0 ? 0 : 1;
        const bAhead = db >= 0 ? 0 : 1;
        if (aAhead !== bAhead) return aAhead - bAhead;
        return Math.abs(da) - Math.abs(db) || a.id - b.id;
      });
    const animalSample = activeAnimals.slice(0, 3).map((a) => ({
      id: a.id,
      s: Math.round(a.s * 100) / 100,
      x: Math.round(a.x * 100) / 100,
      species: a.species,
    }));

    const relicSnap = ctx.relicManager.getSnapshot();
    const relicState = {
      active: relicSnap.active,
      phase: relicSnap.phase,
      wave: relicSnap.wave,
      relicHp: relicSnap.relicHp,
      relicMaxHp: relicSnap.relicMaxHp,
      enemiesAlive: relicSnap.enemiesAlive,
      coopRole: relicSnap.coopRole,
      coopRunId: relicSnap.coopRunId,
      coopHostName: relicSnap.coopHostName,
      coopPlayerCount: relicSnap.coopPlayerCount,
      pendingInviteRunId: st.pendingCoopInvite?.runId ?? null,
    };

    const bikePose = ctx.player.getWorldPose();
    const localPose = {
      s: Math.round(ctx.player.state.s * 100) / 100,
      x: Math.round(ctx.player.state.x * 100) / 100,
      y: Math.round(ctx.player.state.y * 100) / 100,
      speed: Math.round(ctx.player.state.speed * 100) / 100,
      lean: Math.round(ctx.player.state.lean * 1000) / 1000,
      hp: Math.round(ctx.player.state.hp * 100) / 100,
      maxHp: ctx.player.getMaxHp(),
      nitro: Math.round(ctx.player.state.nitro * 100) / 100,
      attackSide: ctx.player.state.attackSide,
      attackPhase: Math.round(ctx.player.state.attackPhase * 1000) / 1000,
      speedMul: ctx.player.getSpeedMultiplier(),
      onFootSpeedMul: ctx.onFoot.getSpeedMultiplier(),
      crashed: Boolean(ctx.player.state.crashed),
      nitroActive: Boolean(ctx.player.state.nitroActive),
      cameraFov: Math.round(ctx.world.getCameraFov() * 100) / 100,
      freeRoam: Boolean(ctx.player.state.freeRoam),
      onFoot: ctx.onFoot.state.active,
      grounded: ctx.onFoot.state.active
        ? Boolean(ctx.onFoot.state.grounded)
        : ctx.player.state.y <= 0.16,
      vy: Math.round((ctx.onFoot.state.active ? ctx.onFoot.state.vy : 0) * 100) / 100,
      wx: Math.round((ctx.onFoot.state.active ? ctx.onFoot.state.wx : bikePose.wx) * 100) / 100,
      wy: Math.round((ctx.onFoot.state.active ? ctx.onFoot.state.wy : bikePose.wy) * 100) / 100,
      ws:
        Math.round(
          wrapTrackS(ctx.onFoot.state.active ? ctx.onFoot.state.ws : bikePose.ws) * 100
        ) / 100,
      yaw:
        Math.round((ctx.onFoot.state.active ? ctx.onFoot.state.yaw : bikePose.yaw) * 1000) / 1000,
      parkedBike: ctx.onFoot.state.active
        ? {
            wx: Math.round((ctx.player.state.worldX ?? ctx.onFoot.state.parkedBike.wx) * 100) / 100,
            wy: Math.round((ctx.player.state.worldY ?? ctx.onFoot.state.parkedBike.wy) * 100) / 100,
            ws:
              Math.round(
                wrapTrackS(ctx.player.state.worldS ?? ctx.onFoot.state.parkedBike.ws) * 100
              ) / 100,
            heading:
              Math.round((ctx.player.state.heading ?? ctx.onFoot.state.parkedBike.yaw) * 1000) /
              1000,
          }
        : null,
    };

    return {
      room: ctx.mqtt.displayRoom,
      clientId: ctx.mqtt.clientId,
      connectionStatus: ctx.mqtt.getStatus(),
      weather: ctx.weather.getWeather(),
      remoteRidersCount: remoteRiders.length,
      remoteRiders,
      trafficSample,
      animalSample,
      relicState,
      localPose,
    };
  }

  (window as unknown as { __VMOTO_PERF__?: PerfSnapshot }).__VMOTO_PERF__ = st.perfSnapshot;

  (
    window as unknown as {
      __VMOTO_WEATHER__?: {
        get: () => WeatherId;
        set: (w: WeatherId) => void;
        cycle: () => WeatherId;
      };
    }
  ).__VMOTO_WEATHER__ = {
    get: () => ctx.weather.getWeather(),
    set: (w: WeatherId) => {
      ctx.actions.triggerLocalWeatherChange(w);
    },
    cycle: () => ctx.actions.triggerLocalWeatherChange(),
  };

  (
    window as unknown as {
      __VMOTO_AVATAR__?: {
        get: () => number;
        set: (idx: number) => number;
      };
    }
  ).__VMOTO_AVATAR__ = {
    get: () => ctx.player.state.avatarIdx,
    set: (idx: number) => {
      const safe = ((Math.trunc(idx) % AVATAR_COUNT) + AVATAR_COUNT) % AVATAR_COUNT;
      ctx.player.state.avatarIdx = safe;
      setCustomAvatar(ctx.mqtt.clientId, null);
      ctx.mqtt.setAvatar(safe);
      ctx.hud.refreshLocalAvatar();
      return safe;
    },
  };

  (
    window as unknown as {
      __VMOTO_OPENWORLD__?: {
        dismount: () => void;
        returnToTrack: () => void;
        selectBlock: (b: BlockType) => void;
        placeBlock: () => boolean;
        breakBlock: () => boolean;
        getState: () => {
          freeRoam: boolean;
          onFoot: boolean;
          blockCount: number;
          selectedBlock: BlockType;
          x: number;
          s: number;
        };
        openShop: (tab?: EconomyTab) => void;
        openGarage: () => void;
        getGarage: () => {
          state: GarageState;
          mods: ReturnType<typeof computeGarageModifiers>;
          weapon: WeaponType;
        };
        upgradeBikeMod: (modId: BikeModId) => Promise<boolean>;
        buyOrEquipWeapon: (weaponId: WeaponType) => Promise<boolean>;
        getBuildingIncome: () => BuildingIncomeSummary;
        claimBuildingIncome: () => Promise<number>;
        openAi: () => void;
        openSsh: () => void;
        openMap: (tab?: 'markers' | 'buildings' | 'intruders' | 'players') => void;
        openAvatarStudio: () => void;
        openArcadeCity: () => void;
        teleportToArcade: () => Promise<void>;
        getArcadeLocation: () => typeof ctx.arcadeCityLoc;
        cycleOnFootCam: () => number;
        setOffTrackQuiet: (hidden: boolean) => void;
        navigateTo: (wx: number, ws: number, label: string) => void;
        getEconomy: () => EconomyState;
        placeRoadBlockAt: (
          s: number,
          lat: number,
          type: BlockType,
          heightLayers?: number
        ) => {
          gx: number;
          gy: number;
          gz: number;
        };
        getBlockAt: (gx: number, gy: number, gz: number) => BlockType | null;
        getBlockDamageAt: (gx: number, gy: number, gz: number) => number;
        removeBlockAt: (gx: number, gy: number, gz: number) => BlockType | null;
        getVehicles: () => {
          traffic: Array<{ id: number; s: number; x: number; speed: number; type: number }>;
          bots: Array<{ id: string; s: number; x: number; speed: number; crashed: boolean }>;
        };
        playSwing: (weapon?: WeaponType) => void;
        playHit: (weapon: WeaponType, ko?: boolean) => void;
      };
    }
  ).__VMOTO_OPENWORLD__ = {
    dismount: () => ctx.actions.toggleDismount(),
    returnToTrack: () => ctx.actions.returnToTrack(),
    selectBlock: (b: BlockType) => ctx.onFoot.selectBlock(b),
    placeBlock: () => ctx.actions.placeAimedBlock(),
    breakBlock: () => ctx.actions.breakAimedBlock(),
    getState: () => ({
      freeRoam: Boolean(ctx.player.state.freeRoam),
      onFoot: ctx.onFoot.state.active,
      blockCount: ctx.voxels.getBlockCount(),
      selectedBlock: ctx.onFoot.state.selectedBlock,
      x: ctx.player.state.x,
      s: ctx.player.state.s,
    }),
    openShop: (tab?: EconomyTab) => ctx.economyModal.open(tab ?? 'shop'),
    openGarage: () => ctx.economyModal.open('garage'),
    getGarage: () => ({
      state: st.garageState,
      mods: computeGarageModifiers(st.garageState),
      weapon: ctx.player.state.weapon,
    }),
    upgradeBikeMod: (modId: BikeModId) => ctx.actions.handleUpgradeBikeMod(modId),
    buyOrEquipWeapon: (weaponId: WeaponType) => ctx.actions.handleBuyOrEquipWeapon(weaponId),
    getBuildingIncome: () => ctx.actions.getBuildingIncomeSummary(),
    claimBuildingIncome: () => ctx.actions.handleClaimBuildingIncome(false),
    openAi: () => ctx.aiBuilderModal.open(st.economyState.inventory),
    openSsh: () => ctx.webSshModal.open(),
    openMap: (tab?: 'markers' | 'buildings' | 'intruders' | 'players') => {
      ctx.worldMapModal.open(tab ?? 'markers');
      ctx.worldMapModal.updateData(
        ctx.actions.buildWorldMapSnapshot(ctx.mqtt.getRemoteRiders())
      );
      void ctx.actions.refreshMapAndIntruders();
    },
    openAvatarStudio: () =>
      ctx.avatarStudioModal.open(
        st.savedCustomAvatars,
        st.activeCustomAvatarId,
        ctx.player.state.avatarIdx
      ),
    openArcadeCity: () => ctx.arcadeCityModal.open(),
    teleportToArcade: () => ctx.actions.teleportToArcadeEntrance(),
    getArcadeLocation: () => ({ ...ctx.arcadeCityLoc }),
    cycleOnFootCam: () => ctx.actions.cycleCamera(),
    setOffTrackQuiet: (hidden: boolean) => {
      st.trackInfoHidden = hidden;
      ctx.hud.setTrackInfoHidden(hidden);
    },
    navigateTo: (wx: number, ws: number, label: string) =>
      ctx.actions.startNavigation(wx, ws, label),
    getEconomy: () => st.economyState,
    placeRoadBlockAt: (s: number, lat: number, type: BlockType, heightLayers = 1) => {
      const ws = wrapTrackS(s);
      const gx = Math.floor(roadX(ws) + lat);
      const gz = Math.floor(ws);
      const gy = groundPlaceGy(gx + 0.5, gz + 0.5);
      const layers = Math.max(1, Math.min(4, Math.trunc(heightLayers)));
      for (let h = 0; h < layers; h++) {
        ctx.voxels.setBlock(gx, gy + h, gz, type, false);
      }
      return { gx, gy, gz };
    },
    getBlockAt: (gx: number, gy: number, gz: number) => ctx.voxels.getBlock(gx, gy, gz),
    getBlockDamageAt: (gx: number, gy: number, gz: number) =>
      ctx.voxels.getBlockDamageRatio(gx, gy, gz),
    removeBlockAt: (gx: number, gy: number, gz: number) =>
      ctx.voxels.removeBlock(gx, gy, gz, false),
    getVehicles: () => ({
      traffic: st.currentTraffic.map((c) => ({
        id: c.id,
        s: c.s,
        x: c.x + c.bumpOffset,
        speed: c.speed,
        type: c.type,
      })),
      bots: st.currentBots.map((b) => ({
        id: b.id,
        s: b.s,
        x: b.x,
        speed: b.speed,
        crashed: b.crashed,
      })),
    }),
    playSwing: (weapon?: WeaponType) => {
      ctx.audio.unlock();
      ctx.audio.playSwing(weapon);
    },
    playHit: (weapon: WeaponType, ko = false) => {
      ctx.audio.unlock();
      ctx.audio.playHit(weapon, ko);
    },
  };

  (
    window as unknown as {
      __vmDebug?: {
        triggerWandHitOnLocal: () => {
          applied: boolean;
          ignoredBecauseCollapsed: boolean;
          stacks: number;
          triggeredCollapse: boolean;
          hp: number;
          speed: number;
          onFoot: boolean;
          wandSlow: number;
          wandCollapse: number;
          wandCollapseElapsed: number;
          wandHitStacks: number;
        };
        triggerWandHitOnNearestBot: () => {
          botId: string;
          botName: string;
          hp: number;
          speed: number;
          crashed: boolean;
          wandSlow: number;
          wandCollapse: number;
          wandCollapseElapsed: number;
          wandHitStacks: number;
        } | null;
        getWandState: () => {
          local: {
            hp: number;
            maxHp: number;
            speed: number;
            onFoot: boolean;
            freeRoam: boolean;
            avatarIdx: number;
            weapon: WeaponType;
            crashed: boolean;
            wandSlow: number;
            wandCollapse: number;
            wandCollapseElapsed: number;
            wandHitStacks: number;
          };
          bots: Array<{
            id: string;
            name: string;
            hp: number;
            speed: number;
            crashed: boolean;
            wandSlow: number;
            wandCollapse: number;
            wandCollapseElapsed: number;
            wandHitStacks: number;
          }>;
        };
        clearWandEffects: () => void;
        equipWand: () => WeaponType;
        setAvatar: (idx: number) => number;
        setOnFoot: (active: boolean) => boolean;
        setCameraMode: (mode: 0 | 1 | 2) => number;
        positionBotNearLocal: (offsetS?: number, offsetX?: number) => string | null;
        playWandSlowVoice: (stack?: number) => void;
        playWandCollapseVoice: () => void;
        forceBotBuildNearPlayer: () => BotSummary[];
        getBotStates: () => BotSummary[];
        getVoxelCount: () => number;
        getCanvasResolutionInfo: () => {
          cssW: number;
          cssH: number;
          bufW: number;
          bufH: number;
          dpr: number;
          effectiveDpr: number;
          pixelScale: number;
        };
        spawnCarTowardPlayer: (
          distBehindM?: number,
          speed?: number
        ) => {
          id: number;
          lane: number;
          s: number;
          x: number;
          speed: number;
          targetWx: number;
          targetWs: number;
        } | null;
        getTrafficCarStates: () => Array<{
          id: number;
          lane: number;
          type: number;
          s: number;
          x: number;
          wx: number;
          y: number;
          speed: number;
          vx: number;
          vy: number;
          vs: number;
          pitch: number;
          roll: number;
          yawOffset: number;
          wreckedTimer: number;
          frozenTimer: number;
          hornCooldown: number;
          hornFlashTimer: number;
        }>;
        getHornCount: () => number;
        castAbilityNow: (
          id: AbilityId,
          aim?: RadialWheelAim | { wx: number; ws: number } | { aheadDist?: number } | null
        ) => {
          ok: boolean;
          id: AbilityId;
          origin?: { wx: number; wy: number; ws: number };
          target?: { wx: number; wy: number; ws: number };
        };
        getLocalPlayerState: () => {
          onFoot: boolean;
          freeRoam: boolean;
          hp: number;
          maxHp: number;
          wx: number;
          wy: number;
          ws: number;
          vx: number;
          vy: number;
          vs: number;
          speed: number;
          knockStunTimer: number;
        };
      };
    }
  ).__vmDebug = {
    triggerWandHitOnLocal() {
      ctx.audio.unlock();
      ctx.player.state.invulnTimer = 0;
      const res = ctx.actions.applyLocalWandHit(4.0);
      return {
        ...res,
        hp: ctx.player.state.hp,
        speed: ctx.onFoot.state.active ? ctx.onFoot.state.moveSpeed : ctx.player.state.speed,
        onFoot: ctx.onFoot.state.active,
        wandSlow: ctx.player.state.wandSlow ?? 0,
        wandCollapse: ctx.player.state.wandCollapse ?? 0,
        wandCollapseElapsed: ctx.player.state.wandCollapseElapsed ?? 0,
        wandHitStacks: ctx.player.state.wandHitStacks ?? 0,
      };
    },
    triggerWandHitOnNearestBot() {
      ctx.audio.unlock();
      let best: RiderRenderState | null = null;
      let bestDistSq = Infinity;
      const lp = getRiderWorldPos(ctx.player.state);
      for (let i = 0; i < st.currentBots.length; i++) {
        const b = st.currentBots[i];
        if (b.crashed) continue;
        const bp = getRiderWorldPos(b);
        const dx = bp.wx - lp.wx;
        const ds = signedTrackDelta(bp.ws, lp.ws);
        const d2 = dx * dx + ds * ds;
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          best = b;
        }
      }
      if (!best) return null;
      best.invulnTimer = 0;
      ctx.playerCallbacks.onHitLanded(best, 0, 2, 7, 4.5, false);
      return {
        botId: best.id,
        botName: best.name,
        hp: best.hp,
        speed: best.speed,
        crashed: best.crashed,
        wandSlow: best.wandSlow ?? 0,
        wandCollapse: best.wandCollapse ?? 0,
        wandCollapseElapsed: best.wandCollapseElapsed ?? 0,
        wandHitStacks: best.wandHitStacks ?? 0,
      };
    },
    getWandState() {
      return {
        local: {
          hp: ctx.player.state.hp,
          maxHp: ctx.player.getMaxHp(),
          speed: ctx.onFoot.state.active ? ctx.onFoot.state.moveSpeed : ctx.player.state.speed,
          onFoot: ctx.onFoot.state.active,
          freeRoam: Boolean(ctx.player.state.freeRoam),
          avatarIdx: ctx.player.state.avatarIdx,
          weapon: ctx.player.state.weapon,
          crashed: ctx.player.state.crashed,
          wandSlow: ctx.player.state.wandSlow ?? 0,
          wandCollapse: ctx.player.state.wandCollapse ?? 0,
          wandCollapseElapsed: ctx.player.state.wandCollapseElapsed ?? 0,
          wandHitStacks: ctx.player.state.wandHitStacks ?? 0,
        },
        bots: st.currentBots.map((b) => ({
          id: b.id,
          name: b.name,
          hp: b.hp,
          speed: b.speed,
          crashed: b.crashed,
          wandSlow: b.wandSlow ?? 0,
          wandCollapse: b.wandCollapse ?? 0,
          wandCollapseElapsed: b.wandCollapseElapsed ?? 0,
          wandHitStacks: b.wandHitStacks ?? 0,
        })),
      };
    },
    clearWandEffects() {
      ctx.player.clearWandEffects();
      ctx.onFoot.clearWandEffects();
      ctx.ai.clearAllWandEffects();
      ctx.actions.syncLocalOnFootToPlayerState();
    },
    equipWand() {
      const w = ctx.player.cycleWeapon(7);
      ctx.actions.syncHudState();
      return w;
    },
    setAvatar(idx: number) {
      const safe = ((Math.trunc(idx) % AVATAR_COUNT) + AVATAR_COUNT) % AVATAR_COUNT;
      ctx.player.state.avatarIdx = safe;
      setCustomAvatar(ctx.mqtt.clientId, null);
      ctx.mqtt.setAvatar(safe);
      ctx.hud.refreshLocalAvatar();
      return safe;
    },
    setOnFoot(active: boolean) {
      if (Boolean(active) !== ctx.onFoot.state.active) {
        ctx.player.clearWandEffects();
        ctx.onFoot.clearWandEffects();
        ctx.actions.toggleDismount();
      }
      return ctx.onFoot.state.active;
    },
    setCameraMode(mode: 0 | 1 | 2) {
      ctx.onFoot.setCameraMode(mode);
      ctx.hud.setOnFootCameraMode(ctx.onFoot.state.cameraMode);
      return ctx.onFoot.state.cameraMode;
    },
    positionBotNearLocal(offsetS = 3.5, offsetX = 2.0) {
      const bot = st.currentBots[0];
      if (!bot) return null;
      bot.s = wrapTrackS(ctx.player.state.s + offsetS);
      bot.x = Math.max(-5.5, Math.min(5.5, ctx.player.state.x + offsetX));
      bot.y = 0;
      bot.crashed = false;
      bot.crashTimer = 0;
      bot.invulnTimer = 0;
      return bot.id;
    },
    playWandSlowVoice(stack = 1) {
      ctx.audio.unlock();
      ctx.audio.playWandSlowVoice(stack);
    },
    playWandCollapseVoice() {
      ctx.audio.unlock();
      ctx.audio.playWandCollapseVoice();
    },
    forceBotBuildNearPlayer() {
      const pose = ctx.onFoot.state.active
        ? { wx: ctx.onFoot.state.wx, ws: ctx.onFoot.state.ws }
        : ctx.player.getWorldPose();
      return ctx.ai.forceBotBuildNearPlayer(pose.wx, pose.ws, ctx.voxels);
    },
    getBotStates() {
      return ctx.ai.getBotSummary();
    },
    getVoxelCount() {
      return ctx.voxels.getBlockCount();
    },
    getCanvasResolutionInfo() {
      const metrics = ctx.world.getViewportMetrics();
      const dpr = Number((window.devicePixelRatio || 1).toFixed(3));
      const effectiveDpr = Number((metrics.bufW / Math.max(1, metrics.cssW)).toFixed(3));
      return {
        cssW: metrics.cssW,
        cssH: metrics.cssH,
        bufW: metrics.bufW,
        bufH: metrics.bufH,
        dpr,
        effectiveDpr,
        pixelScale: ctx.world.pixelScale,
      };
    },
    spawnCarTowardPlayer(distBehindM = 20, speed = 22) {
      const pose = ctx.onFoot.state.active
        ? { wx: ctx.onFoot.state.wx, ws: ctx.onFoot.state.ws }
        : ctx.player.getWorldPose();
      const car = ctx.traffic.spawnHazardCarToward(pose.wx, pose.ws, distBehindM, speed);
      if (!car) return null;
      st.currentTraffic = ctx.traffic.getCars() as TrafficCar[];
      return {
        id: car.id,
        lane: car.lane,
        s: Number(car.s.toFixed(2)),
        x: Number(car.x.toFixed(2)),
        speed: Number(car.speed.toFixed(2)),
        targetWx: Number(pose.wx.toFixed(2)),
        targetWs: Number(pose.ws.toFixed(2)),
      };
    },
    getTrafficCarStates() {
      return ctx.traffic.getCars().map((c) => {
        const wx = roadX(c.s) + c.x + c.bumpOffset;
        return {
          id: c.id,
          lane: c.lane,
          type: c.type,
          s: Number(c.s.toFixed(2)),
          x: Number(c.x.toFixed(2)),
          wx: Number(wx.toFixed(2)),
          y: Number((c.y ?? 0).toFixed(3)),
          speed: Number(c.speed.toFixed(2)),
          vx: Number((c.vx ?? 0).toFixed(2)),
          vy: Number((c.vy ?? 0).toFixed(2)),
          vs: Number((c.vs ?? 0).toFixed(2)),
          pitch: Number((c.pitch ?? 0).toFixed(3)),
          roll: Number((c.roll ?? 0).toFixed(3)),
          yawOffset: Number((c.yawOffset ?? 0).toFixed(3)),
          wreckedTimer: Number((c.wreckedTimer ?? 0).toFixed(3)),
          frozenTimer: Number((c.frozenTimer ?? 0).toFixed(3)),
          hornCooldown: Number((c.hornCooldown ?? 0).toFixed(3)),
          hornFlashTimer: Number((c.hornFlashTimer ?? 0).toFixed(3)),
        };
      });
    },
    getHornCount() {
      return st.trafficHornCount;
    },
    castAbilityNow(id, aim) {
      const spec = ABILITY_BY_ID[id];
      if (!spec) return { ok: false, id };
      ctx.audio.unlock();
      ctx.abilitySystem.resetCooldowns();

      const pose = ctx.actions.getLocalPoseForVfx();
      if (aim && 'angleRad' in aim && typeof aim.angleRad === 'number') {
        const ok = ctx.actions.castLocalAbility(id, {
          aim,
          resetCooldown: true,
          ignoreNitroCost: true,
        });
        const resolved = ctx.actions.getRadialAimTargetVfx(id, aim);
        return {
          ok,
          id,
          origin: ctx.world.vfxLocalToWorldAbs(resolved.origin),
          target: ctx.world.vfxLocalToWorldAbs(resolved.target),
        };
      }

      if (aim && 'wx' in aim && 'ws' in aim) {
        const origin = ctx.world
          .worldAbsToVfxLocal(pose.wx, pose.wy, pose.ws, _originTmp)
          .clone();
        origin.y = ctx.world.getVfxGroundY(origin.x, origin.z) + 1.05;
        const targetWy = openWorldGroundY(aim.wx, aim.ws);
        const target = ctx.world
          .worldAbsToVfxLocal(aim.wx, targetWy, aim.ws, _targetTmp)
          .clone();
        target.y = ctx.world.getVfxGroundY(target.x, target.z);
        const castParams = ctx.abilitySystem.castLocal(
          id,
          origin,
          target,
          ctx.mqtt.clientId,
          ctx.player.state.name
        );
        if (!castParams) return { ok: false, id };
        return {
          ok: true,
          id,
          origin: ctx.world.vfxLocalToWorldAbs(castParams.origin),
          target: ctx.world.vfxLocalToWorldAbs(castParams.target),
        };
      }

      if (aim && 'aheadDist' in aim && typeof aim.aheadDist === 'number') {
        const ok = ctx.actions.castLocalAbility(id, {
          forceAheadDist: aim.aheadDist,
          resetCooldown: true,
          ignoreNitroCost: true,
        });
        const resolved = ctx.actions.getAimTargetVfx(id, aim.aheadDist);
        return {
          ok,
          id,
          origin: ctx.world.vfxLocalToWorldAbs(resolved.origin),
          target: ctx.world.vfxLocalToWorldAbs(resolved.target),
        };
      }

      let bestCar: TrafficCar | null = null;
      let bestDistSq = spec.range * spec.range;
      const cars = ctx.traffic.getCars();
      for (let i = 0; i < cars.length; i++) {
        const c = cars[i];
        if ((c.wreckedTimer ?? 0) > 0.2) continue;
        const carWx = roadX(c.s) + c.x + c.bumpOffset;
        const dx = carWx - pose.wx;
        const ds = signedTrackDelta(c.s, pose.ws);
        const d2 = dx * dx + ds * ds;
        if (d2 < bestDistSq && d2 > 1.0) {
          bestDistSq = d2;
          bestCar = c;
        }
      }

      if (bestCar) {
        const leadSec =
          spec.id === 'cinder_fall'
            ? 0.45
            : spec.id === 'solar_phoenix'
              ? 0.65
              : spec.id === 'gravity_singularity'
                ? 0.35
                : spec.id === 'voltaic_snare'
                  ? 0.35
                  : spec.aimMode === 'line'
                    ? 0.12
                    : 0.18;
        const carWs = wrapTrackS(bestCar.s + bestCar.speed * leadSec);
        const carWx = roadX(carWs) + bestCar.x + bestCar.bumpOffset;
        const carWy = openWorldGroundY(carWx, carWs);
        const origin = ctx.world
          .worldAbsToVfxLocal(pose.wx, pose.wy, pose.ws, _originTmp)
          .clone();
        origin.y = ctx.world.getVfxGroundY(origin.x, origin.z) + 1.05;
        const target = ctx.world.worldAbsToVfxLocal(carWx, carWy, carWs, _targetTmp).clone();
        target.y = ctx.world.getVfxGroundY(target.x, target.z);
        const castParams = ctx.abilitySystem.castLocal(
          id,
          origin,
          target,
          ctx.mqtt.clientId,
          ctx.player.state.name
        );
        if (!castParams) return { ok: false, id };
        return {
          ok: true,
          id,
          origin: ctx.world.vfxLocalToWorldAbs(castParams.origin),
          target: ctx.world.vfxLocalToWorldAbs(castParams.target),
        };
      }

      const fallbackDist =
        spec.aimMode === 'line' ? spec.range * 0.85 : Math.min(14, spec.range * 0.65);
      const ok = ctx.actions.castLocalAbility(id, {
        forceAheadDist: fallbackDist,
        resetCooldown: true,
        ignoreNitroCost: true,
      });
      const resolved = ctx.actions.getAimTargetVfx(id, fallbackDist);
      return {
        ok,
        id,
        origin: ctx.world.vfxLocalToWorldAbs(resolved.origin),
        target: ctx.world.vfxLocalToWorldAbs(resolved.target),
      };
    },
    getLocalPlayerState() {
      const pose = ctx.onFoot.state.active
        ? {
            wx: ctx.onFoot.state.wx,
            wy: ctx.onFoot.state.wy,
            ws: ctx.onFoot.state.ws,
            vx: ctx.onFoot.state.vx,
            vy: ctx.onFoot.state.vy,
            vs: ctx.onFoot.state.vs,
            speed: ctx.onFoot.state.moveSpeed,
          }
        : {
            ...ctx.player.getWorldPose(),
            vx: ctx.player.state.vx,
            vy: 0,
            vs: ctx.player.state.speed,
            speed: ctx.player.state.speed,
          };
      return {
        onFoot: ctx.onFoot.state.active,
        freeRoam: Boolean(ctx.player.state.freeRoam),
        hp: ctx.player.state.hp,
        maxHp: ctx.player.getMaxHp(),
        wx: Number(pose.wx.toFixed(3)),
        wy: Number(pose.wy.toFixed(3)),
        ws: Number(pose.ws.toFixed(3)),
        vx: Number(pose.vx.toFixed(3)),
        vy: Number(pose.vy.toFixed(3)),
        vs: Number(pose.vs.toFixed(3)),
        speed: Number(pose.speed.toFixed(3)),
        knockStunTimer: Number(ctx.onFoot.state.knockStunTimer.toFixed(3)),
      };
    },
  };

  (
    window as unknown as {
      __vibeVfx?: {
        castSkill: (
          id: AbilityId,
          opts?: { resetCooldown?: boolean; distance?: number; ignoreNitroCost?: boolean }
        ) => boolean;
        armSkill: (id: AbilityId) => boolean;
        disarm: () => void;
        startRelic: () => RelicStateSnapshot;
        stopRelic: () => void;
        triggerUpgradeModal: () => void;
        applyUpgrade: (id: string) => boolean;
        getRelicWorldPos: () => {
          wx: number;
          wy: number;
          ws: number;
          lateralFromRoad: number;
        } | null;
        setQuality: (q: QualityLevel) => void;
        setSkillMode: (enabled: boolean) => void;
        getState: () => {
          selectedAbility: AbilityId;
          armedAbility: AbilityId | null;
          skillModeEnabled: boolean;
          activeAbilities: number;
          quality: QualityLevel;
          modalOpen: boolean;
          subsystems: ReturnType<WorldRenderer['getVfxSubsystemStatus']>;
          vfxStats: ReturnType<WorldRenderer['getVfxStats']>;
          relic: RelicStateSnapshot;
        };
      };
    }
  ).__vibeVfx = {
    castSkill(
      id: AbilityId,
      opts?: { resetCooldown?: boolean; distance?: number; ignoreNitroCost?: boolean }
    ) {
      return ctx.actions.castLocalAbility(id, {
        resetCooldown: opts?.resetCooldown ?? true,
        forceAheadDist: opts?.distance ?? 14,
        ignoreNitroCost: opts?.ignoreNitroCost ?? true,
      });
    },
    armSkill(id: AbilityId) {
      ctx.abilitySystem.resetCooldowns();
      ctx.abilitySystem.armAbility(id);
      st.aimRevealTimer = 0.25;
      ctx.vfxHud.setSelectedAbility(id);
      ctx.vfxHud.setArmed(ctx.abilitySystem.getArmedAbility() === id);
      ctx.actions.syncHudState();
      return ctx.abilitySystem.getArmedAbility() === id;
    },
    disarm() {
      ctx.abilitySystem.disarm();
      ctx.world.hideAimPreview();
      ctx.vfxHud.setArmed(false);
      ctx.actions.syncHudState();
    },
    startRelic() {
      if (!ctx.relicManager.isActive()) {
        ctx.actions.startRelicMode();
      }
      return ctx.relicManager.getSnapshot();
    },
    stopRelic() {
      ctx.actions.stopRelicMode();
    },
    triggerUpgradeModal() {
      if (ctx.relicManager.isActive()) {
        ctx.relicManager.forceUpgradePhase();
      } else {
        const snap = ctx.relicManager.getSnapshot();
        const offers = ctx.relicManager.getUpgradeSystem().rollChoices(3, Math.max(1, snap.wave));
        ctx.vfxHud.showUpgradeModal(offers, snap.appliedUpgrades);
      }
    },
    applyUpgrade(id: string) {
      const res = ctx.relicManager.selectUpgrade(id);
      if (res) return true;
      const direct = ctx.relicManager.getUpgradeSystem().applyUpgrade(id);
      if (!direct) return false;
      ctx.actions.syncUpgradeModifiersToControllers(direct.modifiers);
      if (direct.instantPlayerHealFull) {
        ctx.player.state.hp = ctx.player.getMaxHp();
      }
      return true;
    },
    getRelicWorldPos() {
      if (!ctx.relicManager.isActive()) return null;
      const abs = ctx.world.vfxLocalToWorldAbs(ctx.relicManager.getRelicPosition());
      return {
        wx: Math.round(abs.wx * 100) / 100,
        wy: Math.round(abs.wy * 100) / 100,
        ws: Math.round(wrapTrackS(abs.ws) * 100) / 100,
        lateralFromRoad: Math.round((abs.wx - roadX(abs.ws)) * 100) / 100,
      };
    },
    setQuality(q: QualityLevel) {
      ctx.world.setVfxQuality(q);
      ctx.vfxHud.setQuality(q);
    },
    setSkillMode(enabled: boolean) {
      st.skillModeEnabled = enabled;
      ctx.vfxHud.setSkillModeEnabled(enabled);
      ctx.hud.setBuildHotbarSkillFocus(ctx.onFoot.state.active && enabled);
      ctx.actions.syncHudState();
    },
    getState() {
      return {
        selectedAbility: ctx.abilitySystem.getSelectedAbility(),
        armedAbility: ctx.abilitySystem.getArmedAbility(),
        skillModeEnabled: st.skillModeEnabled,
        activeAbilities: ctx.abilitySystem.getActiveCount(),
        quality: ctx.world.getVfxQuality(),
        modalOpen: ctx.vfxHud.isModalOpen(),
        subsystems: ctx.world.getVfxSubsystemStatus(),
        vfxStats: ctx.world.getVfxStats(ctx.abilitySystem.getActiveCount()),
        relic: ctx.relicManager.getSnapshot(),
      };
    },
  };

  (
    window as unknown as {
      __VIBE_MOTO_HUD__?: {
        getState: () => {
          tier: LayoutTier;
          pointer: PointerMode;
          mode: HudMode;
          combat: HudCombatState;
          drawer: HudDrawerState;
          skillTray: HudSkillTrayState;
          modal: HudModalId;
          viewport: { width: number; height: number };
        };
      };
    }
  ).__VIBE_MOTO_HUD__ = {
    getState: () => {
      const ls = ctx.layoutManager.refresh();
      ctx.actions.syncHudState();
      const hudSt = ctx.actions.computeHudState();
      return {
        tier: ls.tier,
        pointer: ls.pointer,
        mode: hudSt.mode,
        combat: hudSt.combat,
        drawer: hudSt.drawer,
        skillTray: hudSt.skillTray,
        modal: hudSt.modal,
        viewport: { width: ls.width, height: ls.height },
      };
    },
  };

  (window as unknown as { __vibeSync?: Record<string, unknown> }).__vibeSync = {
    get room() {
      return ctx.mqtt.displayRoom;
    },
    get clientId() {
      return ctx.mqtt.clientId;
    },
    get connectionStatus() {
      return ctx.mqtt.getStatus();
    },
    get weather() {
      return ctx.weather.getWeather();
    },
    get remoteRidersCount() {
      return ctx.mqtt.getRemoteRiders().length;
    },
    get remoteRiders() {
      return buildSyncDiagnosticsSnapshot().remoteRiders;
    },
    get trafficSample() {
      return buildSyncDiagnosticsSnapshot().trafficSample;
    },
    get animalSample() {
      return buildSyncDiagnosticsSnapshot().animalSample;
    },
    get relicState() {
      return buildSyncDiagnosticsSnapshot().relicState;
    },
    get localPose() {
      return buildSyncDiagnosticsSnapshot().localPose;
    },
    getState() {
      return buildSyncDiagnosticsSnapshot();
    },
    snapshot() {
      return buildSyncDiagnosticsSnapshot();
    },
    cycleWeather(): WeatherId {
      return ctx.actions.triggerLocalWeatherChange();
    },
    injectPeerWeatherSync(
      nextWeather: WeatherId,
      durationMs = ctx.weather.getManualHoldMs(),
      ts = Date.now(),
      fromName = 'PEER'
    ): WeatherId {
      st.handleIncomingWeatherEventRef?.({
        t: 'weather_sync',
        from: 'peer_injected',
        fromName,
        weather: nextWeather,
        durationMs,
        ts,
      });
      return ctx.weather.getWeather();
    },
    async joinRoom(slug: string, password = '', title = ''): Promise<RoomJoinResult> {
      return ctx.actions.joinGameRoom(slug, password, title, false);
    },
  };

  (
    window as unknown as {
      __VMOTO_ENGINE__?: {
        getSystems: () => ReturnType<GameContext['systems']['getSnapshot']>;
        getEventEmitCount: () => number;
        getEventListenerCount: () => number;
        setSystemEnabled: (name: string, enabled: boolean) => boolean;
      };
    }
  ).__VMOTO_ENGINE__ = {
    getSystems: () => ctx.systems.getSnapshot(),
    getEventEmitCount: () => ctx.events.getEmitCount(),
    getEventListenerCount: () => ctx.events.listenerCount(),
    setSystemEnabled: (name: string, enabled: boolean) => ctx.systems.setEnabled(name, enabled),
  };

  syncPerfViewportMetrics();
}
