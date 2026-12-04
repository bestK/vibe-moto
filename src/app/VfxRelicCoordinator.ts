import * as THREE from 'three';
import { combatImpactTier } from '../game/CombatFeel';
import {
  RELIC_ARENA_PLAYER_SPAWN,
  clampToRelicArenaWalkable,
  sampleRelicArenaFloorY,
} from '../gameplay/relic/relicArenaHeightmap';
import { computeGarageModifiers } from '../game/GarageSystem';
import { getRiderWorldPos } from '../game/ItemSystem';
import {
  SHOULDER_HALF_WIDTH,
  openWorldGroundY,
  roadToWorldAbs,
  roadX,
  signedTrackDelta,
  wrapTrackS,
} from '../game/RoadMath';
import type { TrafficSkillEffect } from '../game/TrafficSystem';
import { StaticObstacle, collectNearbyStaticObstacles } from '../game/WorldObstacles';
import type { TrafficCar } from '../game/types';
import type {
  AbilityHitReport,
  RelicLastStandManager,
  RelicStateSnapshot,
} from '../gameplay/relic/RelicLastStandManager';
import { getLang } from '../i18n';
import { DamageNumbers } from '../ui/DamageNumbers';
import type { RadialWheelAim } from '../ui/RadialWheelOverlay';
import { VfxCombatHud } from '../ui/VfxCombatHud';
import { ABILITY_BY_ID, ABILITY_SPECS } from '../vfx/abilities/AbilitySpecs';
import type { AbilitySystem, AbilityTrafficQuery } from '../vfx/abilities/AbilitySystem';
import {
  DEFAULT_UPGRADE_MODIFIERS,
  type AbilityCastParams,
  type AbilityHitZone,
  type AbilityId,
  type AbilityUpgradeModifiers,
  type QualityLevel,
  type RelicNetEvent,
  type SkillNetEvent,
} from '../vfx/types';
import { HIGHWAY_SKILL_NITRO_COST, type GameContext } from './GameContext';

export function initVfxRelicCoordinator(ctx: GameContext): void {
  const _vfxOriginTmp = new THREE.Vector3();
  const _vfxTargetTmp = new THREE.Vector3();
  const _vfxFwdTmp = new THREE.Vector3();
  const _vfxEntityTmp = new THREE.Vector3();
  const _vfxAbsTmp = { wx: 0, wy: 0, ws: 0 };
  const _aimCamFwdTmp = new THREE.Vector3();
  const _impactTmp = new THREE.Vector3();
  const _trafficSkillAbsTmp = { wx: 0, wy: 0, ws: 0 };
  const _trafficSkillVfxTmp = new THREE.Vector3();
  const _relicSiteObsBuf: StaticObstacle[] = [];

  let abilityInstance: AbilitySystem | null = null;
  let abilityLoading: Promise<AbilitySystem | null> | null = null;
  let abilitySelected: AbilityId = 'rift_sever';
  let abilityArmed: AbilityId | null = null;
  let abilityModifiers: AbilityUpgradeModifiers = { ...DEFAULT_UPGRADE_MODIFIERS };
  let abilityPendingLocalCast: {
    id: AbilityId;
    opts?: {
      forceAheadDist?: number;
      aim?: RadialWheelAim | null;
      resetCooldown?: boolean;
      ignoreNitroCost?: boolean;
    };
  } | null = null;
  const abilityPendingRemoteCasts: AbilityCastParams[] = [];

  let relicInstance: RelicLastStandManager | null = null;
  let relicLoading: Promise<RelicLastStandManager | null> | null = null;
  let relicStartPending = false;
  let relicJoinPending = false;
  let relicDimensionActive = false;
  let savedPreRelicReturn: {
    wasOnFoot: boolean;
    prevCameraMode: 0 | 1 | 2;
    wx: number;
    wy: number;
    ws: number;
    yaw: number;
  } | null = null;

  function exitRelicArenaDimension(): void {
    if (!relicDimensionActive) return;
    relicDimensionActive = false;
    ctx.onFoot.setArenaFloorOverride(null);
    ctx.world.setRelicArenaGroundOverride(null);
    ctx.world.setRelicArenaSceneMode(false);

    const ret = savedPreRelicReturn;
    savedPreRelicReturn = null;
    if (ret) {
      if (ret.wasOnFoot) {
        if (!ctx.onFoot.state.active) {
          ctx.actions.toggleDismount();
        }
        ctx.onFoot.teleportTo(ret.wx, ret.ws, ctx.voxels);
        ctx.onFoot.state.yaw = ret.yaw;
        ctx.onFoot.setCameraMode(ret.prevCameraMode);
        ctx.hud.setOnFootCameraMode(ctx.onFoot.state.cameraMode);
      } else {
        if (ctx.onFoot.state.active) {
          ctx.actions.toggleDismount();
        }
        ctx.player.remountAt(ret.wx, ret.wy, ret.ws, ret.yaw);
      }
      ctx.world.recenterVfxAnchor(ret.wx, ret.wy, ret.ws);
    }
  }

  function enterRelicArenaDimension(
    relicWx: number,
    relicWy: number,
    relicWs: number,
    spawnOffsetDx: number = RELIC_ARENA_PLAYER_SPAWN.dx,
    spawnOffsetDz: number = RELIC_ARENA_PLAYER_SPAWN.dz
  ): void {
    if (!savedPreRelicReturn) {
      const prePose = getLocalPoseForVfx();
      savedPreRelicReturn = {
        wasOnFoot: ctx.onFoot.state.active,
        prevCameraMode: ctx.onFoot.state.cameraMode,
        wx: prePose.wx,
        wy: prePose.wy,
        ws: prePose.ws,
        yaw: prePose.yaw,
      };
    }

    // Switch to on-foot third-person guardian stance on the floating ancient temple
    if (!ctx.onFoot.state.active) {
      ctx.player.clearWandEffects();
      ctx.onFoot.clearWandEffects();
      ctx.actions.toggleDismount();
    }

    // Bind exact baked 96x96 stone heightmap + cliff guardrails for both player and VFX/enemies
    const clampTmp = { dx: 0, dz: 0 };
    ctx.onFoot.setArenaFloorOverride({
      sampleFloorY: (wx: number, ws: number) => {
        const dx = wx - relicWx;
        const dz = -signedTrackDelta(ws, relicWs);
        const localY = sampleRelicArenaFloorY(dx, dz);
        return relicWy + (localY ?? 0);
      },
      clampWalkable: (wx, ws, prevWx, prevWs, out) => {
        const dx = wx - relicWx;
        const dz = -signedTrackDelta(ws, relicWs);
        const prevDx = prevWx - relicWx;
        const prevDz = -signedTrackDelta(prevWs, relicWs);
        const hitEdge = clampToRelicArenaWalkable(dx, dz, prevDx, prevDz, clampTmp);
        out.wx = relicWx + clampTmp.dx;
        out.ws = wrapTrackS(relicWs - clampTmp.dz);
        return hitEdge;
      },
    });

    // Anchor VFX coordinate space right at the Ancient Relic Altar center (0, 0, 0)
    ctx.world.recenterVfxAnchor(relicWx, relicWy, relicWs);
    ctx.world.setRelicArenaGroundOverride((vx: number, vz: number) => {
      const localY = sampleRelicArenaFloorY(vx, vz);
      return localY ?? 0;
    });

    // Place player on the upper temple plaza facing the 3 incoming stone bridges (+Z -> yaw = Math.PI)
    const pWx = relicWx + spawnOffsetDx;
    const pWs = wrapTrackS(relicWs - spawnOffsetDz);
    ctx.onFoot.teleportTo(pWx, pWs, ctx.voxels);
    ctx.onFoot.state.yaw = Math.PI;
    ctx.onFoot.state.facingYaw = Math.PI;
    ctx.onFoot.state.pitch = -0.14;
    ctx.onFoot.setCameraMode(1);
    ctx.hud.setOnFootCameraMode(1);

    relicDimensionActive = true;
    ctx.world.setRelicArenaSceneMode(true, 0);
    ctx.world.triggerShake(0.24, 0.45);
  }

  const IDLE_RELIC_POS = new THREE.Vector3();
  const EMPTY_HIT_REPORT: AbilityHitReport = {
    hitCount: 0,
    killCount: 0,
    totalDamage: 0,
    critCount: 0,
    coinsAwarded: 0,
    relicHealed: 0,
  };

  function makeIdleRelicSnapshot(): RelicStateSnapshot {
    return {
      phase: 'idle',
      active: false,
      wave: 0,
      isEliteWave: false,
      relicHp: 1000,
      relicMaxHp: 1000,
      relicHpRatio: 1,
      relicPosition: IDLE_RELIC_POS,
      enemiesAlive: 0,
      enemiesPending: 0,
      enemiesTotalInWave: 0,
      kills: 0,
      score: 0,
      coinsEarned: 0,
      elapsedTime: 0,
      bestWave: 0,
      bestScore: 0,
      newRecord: false,
      countdownRemaining: 0,
      upgradeChoices: [],
      appliedUpgrades: [],
      modifiers: { ...DEFAULT_UPGRADE_MODIFIERS },
      coopRole: 'solo',
      coopRunId: '',
      coopHostName: '',
      coopPlayerCount: 1,
    };
  }

  function handleAbilityTrafficEffect(query: AbilityTrafficQuery): number {
    const absCenter = ctx.world.vfxLocalToWorldAbs(query.center);
    const effect: TrafficSkillEffect = {
      kind: query.kind,
      force: query.force,
      lift: query.lift,
      duration: query.duration,
      dt: query.dt,
    };

    let affected = 0;
    if (query.shape === 'beam' && query.end) {
      const absEnd = ctx.world.vfxLocalToWorldAbs(query.end);
      const dirX = absEnd.wx - absCenter.wx;
      const dirS = signedTrackDelta(absEnd.ws, absCenter.ws);
      const length = Math.hypot(dirX, dirS);
      if (length > 0.2) {
        affected = ctx.traffic.applySkillToCarsAlongBeam(
          absCenter.wx,
          absCenter.ws,
          dirX,
          dirS,
          length,
          query.radius,
          effect
        );
      }
    } else {
      affected = ctx.traffic.applySkillToCarsInRadius(
        absCenter.wx,
        absCenter.ws,
        query.radius,
        effect
      );
    }

    if (affected <= 0) return 0;

    const nowMs = performance.now();
    const isPullTick = query.kind === 'pull';
    if (isPullTick && nowMs - ctx.state.lastSkillPullSparkMs < 140) {
      return affected;
    }
    if (isPullTick) {
      ctx.state.lastSkillPullSparkMs = nowMs;
    }

    const particles = ctx.world.getVfxContext().particles;
    const primaryColor =
      query.kind === 'freeze'
        ? query.abilityId === 'voltaic_snare'
          ? 0xc084fc
          : 0x67e8f9
        : query.kind === 'lift'
          ? 0x4ade80
          : query.kind === 'pull'
            ? 0x818cf8
            : 0xff8c24;
    const altColor =
      query.kind === 'freeze'
        ? 0xe0f2fe
        : query.kind === 'lift'
          ? 0xfde047
          : query.accentHex;

    const cars = ctx.traffic.getCars();
    const maxSparkCars = isPullTick ? 3 : 6;
    let sparked = 0;
    for (let i = 0; i < cars.length && sparked < maxSparkCars; i++) {
      const car = cars[i];
      const isAffectedCar =
        query.kind === 'freeze'
          ? (car.frozenTimer ?? 0) > 0.1
          : query.kind === 'launch' || query.kind === 'lift'
            ? (car.wreckedTimer ?? 0) > 0.1 || (car.y ?? 0) > 0.08
            : true;
      if (!isAffectedCar) continue;
      roadToWorldAbs(car.s, car.x + car.bumpOffset, (car.y ?? 0) + 1.0, _trafficSkillAbsTmp);
      const dx = _trafficSkillAbsTmp.wx - absCenter.wx;
      const ds = signedTrackDelta(_trafficSkillAbsTmp.ws, absCenter.ws);
      const maxCheckR = query.shape === 'beam' ? 42 : query.radius + 8;
      if (dx * dx + ds * ds > maxCheckR * maxCheckR) continue;

      ctx.world.worldAbsToVfxLocal(
        _trafficSkillAbsTmp.wx,
        _trafficSkillAbsTmp.wy,
        _trafficSkillAbsTmp.ws,
        _trafficSkillVfxTmp
      );
      particles.emitBurst('spark', _trafficSkillVfxTmp, isPullTick ? 7 : 16, {
        color: primaryColor,
        colorAlt: altColor,
        speedMin: isPullTick ? 2.5 : 5.5,
        speedMax: isPullTick ? 7.5 : 15.5,
        upBias: query.kind === 'lift' ? 0.85 : 0.55,
        spread: 0.65,
        lifeMin: 0.22,
        lifeMax: isPullTick ? 0.42 : 0.6,
        sizeMin: 0.16,
        sizeMax: 0.36,
        gravity: query.kind === 'lift' ? -6 : -14,
      });
      sparked++;
    }

    if (query.kind === 'launch' && nowMs - ctx.state.lastSkillTrafficSfxMs >= 220) {
      ctx.state.lastSkillTrafficSfxMs = nowMs;
      ctx.audio.playExplosion();
      ctx.world.triggerShake(Math.min(0.65, 0.26 + affected * 0.08), 0.24);
    }
    return affected;
  }

  function ensureAbilitySystemLoaded(): Promise<AbilitySystem | null> {
    if (abilityInstance) return Promise.resolve(abilityInstance);
    if (!abilityLoading) {
      abilityLoading = import('../vfx/abilities/AbilitySystem')
        .then(({ AbilitySystem: Ctor }) => {
          const inst = new Ctor(ctx.world.getVfxContext());
          inst.onTrafficEffect = handleAbilityTrafficEffect;
          inst.setUpgradeModifiers(abilityModifiers);
          inst.selectAbility(abilitySelected);
          if (abilityArmed) {
            inst.armAbility(abilityArmed);
          }
          abilityInstance = inst;
          if (abilityPendingRemoteCasts.length > 0) {
            const queued = abilityPendingRemoteCasts.splice(0, abilityPendingRemoteCasts.length);
            for (const params of queued) {
              inst.castRemote(params);
            }
          }
          if (abilityPendingLocalCast) {
            const pending = abilityPendingLocalCast;
            abilityPendingLocalCast = null;
            castLocalAbility(pending.id, pending.opts);
          }
          return inst;
        })
        .catch(() => {
          abilityLoading = null;
          abilityPendingLocalCast = null;
          abilityPendingRemoteCasts.length = 0;
          ctx.hud.showToast(
            getLang() === 'zh' ? '技能模块加载失败，请重试' : 'Failed to load abilities',
            'red',
            'warning'
          );
          return null;
        });
    }
    return abilityLoading;
  }

  function ensureRelicManagerLoaded(): Promise<RelicLastStandManager | null> {
    if (relicInstance) return Promise.resolve(relicInstance);
    if (!relicLoading) {
      relicLoading = import('../gameplay/relic/RelicLastStandManager')
        .then(({ RelicLastStandManager: Ctor }) => {
          const inst = new Ctor(
            ctx.world.vfxWorldRoot as unknown as THREE.Scene,
            {
              onAwardCoins(amount: number) {
                awardRelicCoins(amount);
              },
              onPlayerDamaged(amount: number, enemyPos: THREE.Vector3) {
                if (!ctx.player.canTakeCombatHit()) return;
                const pose = getLocalPoseForVfx();
                const playerVfx = ctx.world.worldAbsToVfxLocal(
                  pose.wx,
                  pose.wy,
                  pose.ws,
                  _vfxOriginTmp
                );
                const dx = playerVfx.x - enemyPos.x;
                const ds = enemyPos.z - playerVfx.z;
                const impulse = 4.5 / (Math.hypot(dx, ds) || 1);
                const before = ctx.player.state.hp;
                const causedKo = ctx.player.applyExternalHit(
                  amount,
                  (dx < 0 ? -1 : 1) * 6.5,
                  false,
                  ctx.actions.canUseSoloCombatFeel()
                );
                ctx.actions.showLocalDamageDirection(dx, ds, causedKo || amount >= 22);
                if (ctx.onFoot.state.active) {
                  ctx.onFoot.applyKnockback(dx * impulse, ds * impulse, causedKo ? 5.6 : 3.2);
                  ctx.world.triggerLocalHitReaction(causedKo || amount >= 22);
                }
                ctx.audio.playCombatImpact(0, combatImpactTier(amount, causedKo));
                ctx.audio.playHurtVoice(causedKo, false, ctx.actions.getLocalVoiceAvatarIdx());
                ctx.world.triggerShake(causedKo ? 0.55 : 0.26, causedKo ? 0.3 : 0.18);
                ctx.damageNumbers.spawnPlayerHit(playerVfx, before - ctx.player.state.hp);
              },
              onPlayerHealed(amount: number, fullHeal?: boolean) {
                const mods = inst.getModifiers();
                const gMods = computeGarageModifiers(ctx.state.garageState);
                ctx.player.setMaxHp(100 + gMods.maxHpBonus + mods.maxHpBonus);
                const maxHp = ctx.player.getMaxHp();
                const before = ctx.player.state.hp;
                ctx.player.state.hp = fullHeal
                  ? maxHp
                  : Math.min(maxHp, ctx.player.state.hp + amount);
                const gained = Math.max(0, Math.round(ctx.player.state.hp - before));
                if (gained > 0) {
                  const pose = getLocalPoseForVfx();
                  const playerVfx = ctx.world.worldAbsToVfxLocal(
                    pose.wx,
                    pose.wy,
                    pose.ws,
                    _vfxOriginTmp
                  );
                  ctx.damageNumbers.spawnHeal(playerVfx, gained, fullHeal ? '圣物赐福' : '治疗');
                }
              },
              onModifiersChanged(mods) {
                syncUpgradeModifiersToControllers(mods);
              },
              onAnnouncement(payload) {
                if (/^multikill-/.test(payload.key)) {
                  const text = payload.zh ? `${payload.main} · ${payload.zh}` : payload.main;
                  ctx.vfxHud.showCombatNotice(text, payload.icon ?? 'ctl_skill_cast');
                  return;
                }
                if (!/^(wave-clear|coop-clear|upgrade)-/.test(payload.key)) {
                  ctx.vfxHud.announce(payload);
                }
              },
              onWaveClear(wave, coins) {
                ctx.audio.playSkillSfx('relic_wave_clear');
                ctx.vfxHud.showCombatNotice(
                  getLang() === 'zh'
                    ? `第 ${wave} 波已清空 · +${coins} 金币 · 可选强化`
                    : `Wave ${wave} cleared · +${coins}G · Pick upgrade`,
                  'trophy'
                );
                ctx.world
                  .getVfxContext()
                  .particles.emitBurst('spark', inst.getRelicPosition(), 22, {
                    color: 0xffdc8a,
                    colorAlt: 0xa7f3d0,
                    speedMin: 3,
                    speedMax: 9,
                    upBias: 0.7,
                    spread: 0.7,
                    lifeMin: 0.32,
                    lifeMax: 0.62,
                    sizeMin: 0.13,
                    sizeMax: 0.24,
                  });
              },
              onUpgradeSelected({ card }) {
                if (!ctx.audio.playSkillSfx('relic_upgrade')) ctx.audio.playPickup();
                const pose = getLocalPoseForVfx();
                const at = ctx.world.worldAbsToVfxLocal(
                  pose.wx,
                  pose.wy + 0.35,
                  pose.ws,
                  _impactTmp
                );
                ctx.world.getVfxContext().particles.emitBurst('spark', at, 16, {
                  color: 0x9ef0ef,
                  colorAlt: 0xffefb1,
                  speedMin: 2.5,
                  speedMax: 7,
                  upBias: 0.85,
                  spread: 0.52,
                  lifeMin: 0.3,
                  lifeMax: 0.55,
                  sizeMin: 0.11,
                  sizeMax: 0.21,
                });
                ctx.vfxHud.showCombatNotice(
                  getLang() === 'zh' ? `已强化：${card.titleZh}` : `Upgrade: ${card.titleEn}`,
                  card.icon
                );
              },
              onEnemyDeathVfx(pos, archetype, isVolatile) {
                if (isVolatile || archetype === 'elite') {
                  ctx.world.triggerExplosionGlslAtVfx(
                    pos,
                    isVolatile ? 0xff6b24 : 0xa855f7,
                    archetype === 'elite' ? 1.25 : 0.85
                  );
                  ctx.audio.playExplosion();
                } else {
                  ctx.world.getVfxContext().particles.emitBurst('spark', pos, 14, {
                    color: 0xffd166,
                    colorAlt: 0xff5d22,
                    speedMin: 4,
                    speedMax: 12,
                    upBias: 0.55,
                    spread: 0.4,
                    lifeMin: 0.22,
                    lifeMax: 0.5,
                    sizeMin: 0.16,
                    sizeMax: 0.34,
                    gravity: -12,
                  });
                }
              },
              onRelicDamagedVfx(pos, _amount, critical) {
                ctx.world.triggerShake(critical ? 0.35 : 0.16, 0.18);
                ctx.world.getVfxContext().particles.emitBurst('spark', pos, 12, {
                  color: 0x4cecff,
                  colorAlt: 0xff4d6d,
                  speedMin: 4,
                  speedMax: 11,
                  upBias: 0.5,
                  spread: 0.5,
                  lifeMin: 0.2,
                  lifeMax: 0.45,
                  sizeMin: 0.14,
                  sizeMax: 0.3,
                });
              },
              onStateChange(snapshot: RelicStateSnapshot) {
                ctx.vfxHud.syncRelicState(snapshot);
                if (snapshot.phase === 'idle' && relicDimensionActive) {
                  exitRelicArenaDimension();
                }
              },
              onCoopEmit(ev) {
                ctx.mqtt.publishRelicEvent(ev);
              },
            },
            ctx.damageNumbers
          );
          relicInstance = inst;
          return inst;
        })
        .catch(() => {
          relicLoading = null;
          relicStartPending = false;
          relicJoinPending = false;
          ctx.hud.showToast(
            getLang() === 'zh' ? '遗迹守卫模块加载失败，请重试' : 'Failed to load Relic mode',
            'red',
            'warning'
          );
          return null;
        });
    }
    return relicLoading;
  }

  function getLocalPoseForVfx(): {
    wx: number;
    wy: number;
    ws: number;
    yaw: number;
    fwdX: number;
    fwdZ: number;
  } {
    const pose = ctx.onFoot.state.active
      ? {
          wx: ctx.onFoot.state.wx,
          wy: ctx.onFoot.state.wy,
          ws: ctx.onFoot.state.ws,
          yaw: ctx.onFoot.state.yaw,
        }
      : ctx.player.getWorldPose();
    // In RoadMath/PlayerPhysics: yaw=0 points along +ws (which is -Z in floating-origin/VFX space),
    // and +yaw turns left (-wx).
    const fwdX = -Math.sin(pose.yaw);
    const fwdZ = -Math.cos(pose.yaw);
    return { wx: pose.wx, wy: pose.wy, ws: pose.ws, yaw: pose.yaw, fwdX, fwdZ };
  }

  function testPointInHitZone(pos: THREE.Vector3, zone: AbilityHitZone): boolean {
    const r = Math.max(0.4, zone.radius);
    if (zone.shape === 'line' && zone.end) {
      const ax = zone.center.x;
      const az = zone.center.z;
      const bx = zone.end.x;
      const bz = zone.end.z;
      const abx = bx - ax;
      const abz = bz - az;
      const lenSq = abx * abx + abz * abz;
      const tFrac =
        lenSq > 1e-6
          ? Math.max(0, Math.min(1, ((pos.x - ax) * abx + (pos.z - az) * abz) / lenSq))
          : 0;
      const cx = ax + abx * tFrac;
      const cz = az + abz * tFrac;
      const dx = pos.x - cx;
      const dz = pos.z - cz;
      return dx * dx + dz * dz <= r * r;
    }
    const dx = pos.x - zone.center.x;
    const dz = pos.z - zone.center.z;
    const d2 = dx * dx + dz * dz;
    if (zone.shape === 'ring') {
      const inner = Math.max(0, zone.innerRadius ?? 0);
      return d2 >= inner * inner && d2 <= r * r;
    }
    return d2 <= r * r;
  }

  function handleTrafficCarHorn(car: TrafficCar, distM: number, isLocalHazard: boolean): void {
    const carWx = roadX(car.s) + car.x + car.bumpOffset;
    const localDist = ctx.actions.getDistToLocalPlayer(carWx, car.s);
    if (localDist > 34 && (!isLocalHazard || distM > 34)) return;
    ctx.state.trafficHornCount++;
    const nowMs = performance.now();
    if (nowMs - ctx.state.lastTrafficHornSfxMs >= 420) {
      ctx.state.lastTrafficHornSfxMs = nowMs;
      ctx.audio.playHorn();
    }
  }

  function handleLocalFootHitByCar(
    _car: TrafficCar,
    impactSpeed: number,
    dirX: number,
    dirS: number
  ): void {
    const nowMs = performance.now();
    ctx.audio.playCrash();
    ctx.audio.playHorn();
    ctx.state.trafficHornCount++;
    ctx.state.lastTrafficHornSfxMs = nowMs;

    const safeSpeed = Math.max(4.5, Number.isFinite(impactSpeed) ? impactSpeed : 12);
    ctx.world.triggerShake(Math.min(0.62, 0.29 + safeSpeed * 0.012), 0.28);
    ctx.actions.showLocalDamageDirection(dirX, dirS, safeSpeed >= 14);

    const footS = ctx.onFoot.state.ws;
    const footLat = ctx.onFoot.state.wx - roadX(footS);
    ctx.actions.spawnParticlePreset('crash', footS, footLat, 0.9, safeSpeed * 0.25);

    const playerVfx = ctx.world.worldAbsToVfxLocal(
      ctx.onFoot.state.wx,
      ctx.onFoot.state.wy + 0.9,
      footS,
      _vfxOriginTmp
    );
    ctx.world.getVfxContext().particles.emitBurst('spark', playerVfx, 20, {
      color: 0xffd166,
      colorAlt: 0xff4d4d,
      speedMin: 5,
      speedMax: 14,
      upBias: 0.55,
      spread: 0.65,
      lifeMin: 0.22,
      lifeMax: 0.55,
      sizeMin: 0.16,
      sizeMax: 0.36,
      gravity: -14,
    });

    const dmg = Math.round(Math.max(10, Math.min(32, safeSpeed * 0.9)));
    const nextHp = ctx.player.state.hp - dmg;
    const causedKo = nextHp <= 0;
    ctx.player.state.hp = causedKo ? Math.round(ctx.player.getMaxHp() * 0.5) : nextHp;
    ctx.world.triggerLocalHitReaction(true);
    ctx.audio.playHurtVoice(causedKo, false, ctx.actions.getLocalVoiceAvatarIdx());
    ctx.damageNumbers.spawnPlayerHit(playerVfx, dmg);
    ctx.hud.showToast('被马路车辆撞飞了!', 'red', 'warning');
  }

  function awardRelicCoins(amount: number): void {
    if (amount <= 0) return;
    ctx.actions.awardRaceCoins('race', amount);
  }

  function syncUpgradeModifiersToControllers(mods: AbilityUpgradeModifiers): void {
    ctx.abilitySystem.setUpgradeModifiers(mods);
    ctx.player.setSpeedMultiplier(mods.speedMul);
    ctx.onFoot.setSpeedMultiplier(mods.speedMul);
    const gMods = computeGarageModifiers(ctx.state.garageState);
    ctx.player.setMaxHp(100 + gMods.maxHpBonus + mods.maxHpBonus);
  }

  function getRadialAimBaseYaw(): number {
    const pose = getLocalPoseForVfx();
    // On-foot selfie camera (mode 2) looks back toward the player; fall back to player facing yaw.
    if (ctx.onFoot.state.active && ctx.onFoot.state.cameraMode === 2) {
      return pose.yaw;
    }
    ctx.world.getVfxCamera().getWorldDirection(_aimCamFwdTmp);
    const horizLen = Math.hypot(_aimCamFwdTmp.x, _aimCamFwdTmp.z);
    if (horizLen > 0.05) {
      // In VFX space: fwd = (-sin(yaw), 0, -cos(yaw)) => yaw = atan2(-fwdX, -fwdZ)
      return Math.atan2(-_aimCamFwdTmp.x, -_aimCamFwdTmp.z);
    }
    return pose.yaw;
  }

  function getRadialAimTargetVfx(
    id: AbilityId,
    aim: RadialWheelAim
  ): {
    origin: THREE.Vector3;
    target: THREE.Vector3;
    aimYaw: number;
  } {
    const spec = ABILITY_BY_ID[id];
    const pose = getLocalPoseForVfx();
    const origin = ctx.world
      .worldAbsToVfxLocal(pose.wx, pose.wy, pose.ws, _vfxOriginTmp)
      .clone();
    origin.y = ctx.world.getVfxGroundY(origin.x, origin.z) + 1.05;

    // RadialWheelAim.angleRad: 0 = UP/forward, +PI/2 = RIGHT, -PI/2 = LEFT, +-PI = DOWN.
    // Three.js / RoadMath yaw: +yaw turns LEFT (-X), -yaw turns RIGHT (+X) => aimYaw = baseYaw - angleRad.
    const baseYaw = getRadialAimBaseYaw();
    const aimYaw = baseYaw - aim.angleRad;
    const dirX = -Math.sin(aimYaw);
    const dirZ = -Math.cos(aimYaw);

    const power = Math.max(0.15, Math.min(1, aim.power));
    const minDist = Math.min(spec.range * 0.3, 6.5);
    const maxDist = spec.aimMode === 'line' ? spec.range * 0.96 : spec.range * 0.92;
    const dist =
      spec.aimMode === 'line'
        ? Math.max(minDist, spec.range * (0.55 + 0.41 * power))
        : minDist + (maxDist - minDist) * power;

    const target = new THREE.Vector3(
      origin.x + dirX * dist,
      origin.y,
      origin.z + dirZ * dist
    );
    target.y = ctx.world.getVfxGroundY(target.x, target.z);
    return { origin, target, aimYaw };
  }

  function getAimTargetVfx(
    id: AbilityId,
    forceAheadDist?: number
  ): {
    origin: THREE.Vector3;
    target: THREE.Vector3;
  } {
    const spec = ABILITY_BY_ID[id];
    const pose = getLocalPoseForVfx();
    const origin = ctx.world
      .worldAbsToVfxLocal(pose.wx, pose.wy, pose.ws, _vfxOriginTmp)
      .clone();
    origin.y = ctx.world.getVfxGroundY(origin.x, origin.z) + 1.05;
    _vfxFwdTmp.set(pose.fwdX, 0, pose.fwdZ);

    let target: THREE.Vector3;
    if (typeof forceAheadDist === 'number') {
      const dist = Math.max(4, Math.min(spec.range, forceAheadDist));
      target = new THREE.Vector3(
        origin.x + _vfxFwdTmp.x * dist,
        origin.y,
        origin.z + _vfxFwdTmp.z * dist
      );
      target.y = ctx.world.getVfxGroundY(target.x, target.z);
    } else {
      const aimCenter = document.pointerLockElement === ctx.canvas || ctx.state.touchModeActive;
      target = ctx.world.raycastVfxGround(
        aimCenter ? 0 : ctx.state.mouseNdcX,
        aimCenter ? 0 : ctx.state.mouseNdcY,
        origin,
        _vfxFwdTmp,
        spec.range,
        _vfxTargetTmp.clone()
      );
    }
    return { origin, target };
  }

  function cycleSelectedAbility(delta: number): void {
    const curId = ctx.abilitySystem.getSelectedAbility();
    const curIdx = ABILITY_SPECS.findIndex((s) => s.id === curId);
    const nextIdx =
      ((curIdx >= 0 ? curIdx : 0) + delta + ABILITY_SPECS.length) % ABILITY_SPECS.length;
    const nextSpec = ABILITY_SPECS[nextIdx];
    const wasArmed = ctx.abilitySystem.getArmedAbility() !== null;
    ctx.abilitySystem.selectAbility(nextSpec.id);
    ctx.vfxHud.setSelectedAbility(nextSpec.id);
    if (wasArmed) {
      ctx.abilitySystem.armAbility(nextSpec.id);
      const stillArmed = ctx.abilitySystem.getArmedAbility() === nextSpec.id;
      ctx.vfxHud.setArmed(stillArmed);
      if (!stillArmed) {
        ctx.world.hideAimPreview();
      } else {
        ctx.state.aimRevealTimer = 0.25;
      }
    }
    ctx.audio.playUiClick();
  }

  function castLocalAbility(
    id: AbilityId,
    opts?: {
      forceAheadDist?: number;
      aim?: RadialWheelAim | null;
      resetCooldown?: boolean;
      ignoreNitroCost?: boolean;
    }
  ): boolean {
    ctx.audio.unlock();
    if (opts?.resetCooldown) {
      ctx.abilitySystem.resetCooldowns();
    }
    if (!ctx.abilitySystem.canCast(id)) {
      const rem = ctx.abilitySystem.getCooldownRemaining(id);
      ctx.hud.showToast(`${ABILITY_BY_ID[id].zhName} 冷却中 (${rem.toFixed(1)}s)`, 'gold');
      return false;
    }

    if (!opts?.ignoreNitroCost && ctx.combatFeel.overheated) {
      ctx.vfxHud.showCombatNotice(
        getLang() === 'zh' ? '技能过热，冷却后再放' : 'Skills overheated — wait for cooling',
        'warning'
      );
      return false;
    }

    // Highway still spends nitro; off-road and Relic casts only build heat.
    const needsHighwayNitro =
      !ctx.relicManager.isActive() &&
      !ctx.onFoot.state.active &&
      !opts?.ignoreNitroCost &&
      ctx.player.state.turboShieldTimer <= 0;
    if (needsHighwayNitro && ctx.player.state.nitro < HIGHWAY_SKILL_NITRO_COST) {
      if (ctx.abilitySystem.getArmedAbility()) {
        ctx.abilitySystem.disarm();
        ctx.world.hideAimPreview();
        ctx.vfxHud.setArmed(false);
      }
      ctx.hud.showToast('氮气不足，近战/擦车/翘头蓄力可充能！', 'gold', 'bolt');
      return false;
    }

    if (!abilityInstance) {
      abilityPendingLocalCast = { id, opts };
      void ensureAbilitySystemLoaded();
      return true;
    }

    const { origin, target } = opts?.aim
      ? getRadialAimTargetVfx(id, opts.aim)
      : getAimTargetVfx(id, opts?.forceAheadDist);
    const castParams = ctx.abilitySystem.castLocal(
      id,
      origin,
      target,
      ctx.mqtt.clientId,
      ctx.player.state.name
    );
    if (!castParams) return false;
    ctx.state.guideSkillCastCount++;
    if (!opts?.ignoreNitroCost) ctx.combatFeel.addHeat(ABILITY_BY_ID[id].baseDamage);

    if (needsHighwayNitro) {
      ctx.player.state.nitro = Math.max(0, ctx.player.state.nitro - HIGHWAY_SKILL_NITRO_COST);
    }

    ctx.world.hideAimPreview();
    ctx.vfxHud.setSelectedAbility(id);
    ctx.vfxHud.setArmed(false);
    ctx.audio.playAttackVoice(true, ctx.actions.getLocalVoiceAvatarIdx());

    const absOrigin = ctx.world.vfxLocalToWorldAbs(castParams.origin);
    const absTarget = ctx.world.vfxLocalToWorldAbs(castParams.target);
    ctx.mqtt.publishSkillEvent({
      t: 'skill_cast',
      ability: castParams.id,
      ox: absOrigin.wx,
      oy: absOrigin.wy,
      oz: absOrigin.ws,
      tx: absTarget.wx,
      ty: absTarget.wy,
      tz: absTarget.ws,
      seed: castParams.seed,
    });
    return true;
  }

  function armAbilitySlot(id: AbilityId): void {
    ctx.audio.unlock();
    if (ctx.abilitySystem.getArmedAbility() === id) {
      ctx.abilitySystem.disarm();
      ctx.world.hideAimPreview();
      ctx.vfxHud.setArmed(false);
      return;
    }
    ctx.abilitySystem.armAbility(id);
    ctx.vfxHud.setSelectedAbility(id);
    if (ctx.abilitySystem.getArmedAbility() === id) {
      ctx.state.aimRevealTimer = 0;
      ctx.vfxHud.setArmed(true);
      if (!ctx.audio.playSkillSfx('skill_arm')) {
        ctx.audio.playPickup();
      }
    } else {
      const rem = ctx.abilitySystem.getCooldownRemaining(id);
      ctx.vfxHud.setArmed(false);
      ctx.hud.showToast(`${ABILITY_BY_ID[id].zhName} 冷却中 (${rem.toFixed(1)}s)`, 'gold');
    }
  }

  function joinPendingCoopRelic(): boolean {
    const inv = ctx.state.pendingCoopInvite;
    if (!inv) return false;
    ctx.audio.unlock();
    if (!relicInstance) {
      if (!relicJoinPending) {
        relicJoinPending = true;
        void Promise.all([ensureRelicManagerLoaded(), ensureAbilitySystemLoaded()]).then(
          ([loadedRelic]) => {
            relicJoinPending = false;
            if (loadedRelic && ctx.state.pendingCoopInvite) {
              joinPendingCoopRelic();
            }
          }
        );
      }
      return true;
    }
    ctx.actions.resetStreetPursuit();
    ctx.actions.resetCombatFlow();

    const relicWx = inv.wx;
    const relicWs = wrapTrackS(inv.ws);
    const relicWy = inv.wy;

    // Enter dedicated Floating Ancient Relic Arena dimension beside the host on the altar plaza
    enterRelicArenaDimension(
      relicWx,
      relicWy,
      relicWs,
      RELIC_ARENA_PLAYER_SPAWN.dx + 2.4,
      RELIC_ARENA_PLAYER_SPAWN.dz
    );
    ctx.damageNumbers.clear();
    ctx.relicManager.joinCoop(
      inv.runId,
      inv.hostId,
      inv.hostName,
      0,
      0,
      (vx, vz) => ctx.world.getVfxGroundY(vx, vz),
      inv.wave,
      inv.relicHp,
      inv.relicMaxHp
    );
    if (ctx.onFoot.state.active && !ctx.state.skillModeEnabled) {
      ctx.state.skillModeEnabled = true;
      ctx.vfxHud.setSkillModeEnabled(true);
      ctx.hud.setBuildHotbarSkillFocus(true);
    }
    if (ctx.onFoot.state.active && !ctx.state.skillModeEnabled) {
      ctx.state.skillModeEnabled = true;
      ctx.vfxHud.setSkillModeEnabled(true);
      ctx.hud.setBuildHotbarSkillFocus(true);
    }
    ctx.vfxHud.hideCoopInvite();
    if (!ctx.audio.playSkillSfx('relic_start')) {
      ctx.audio.playSpawnChime();
    }
    ctx.hud.showToast(
      `已传送至 ${inv.hostName} 的联机遗迹 (W${inv.wave}) · 按 1-0 协同作战！`,
      'cyan',
      'handshake'
    );
    ctx.actions.syncHudState();
    return true;
  }

  function isRelicSpotClearOfObstacles(wx: number, ws: number, clearance = 4.2): boolean {
    collectNearbyStaticObstacles(wx, ws, clearance + 6.0, _relicSiteObsBuf);
    for (let i = 0; i < _relicSiteObsBuf.length; i++) {
      const o = _relicSiteObsBuf[i];
      const dx = Math.abs(wx - o.wx);
      const ds = Math.abs(signedTrackDelta(ws, o.ws));
      if (dx < o.halfX + clearance && ds < o.halfZ + clearance) {
        return false;
      }
    }
    return true;
  }

  function findOffRoadMeadowRelicSite(
    curWx: number,
    curWs: number
  ): {
    relicWx: number;
    relicWy: number;
    relicWs: number;
    playerWx: number;
    playerWy: number;
    playerWs: number;
    playerYaw: number;
    side: -1 | 1;
  } {
    const curLat = curWx - roadX(curWs);
    const preferredSide: -1 | 1 = curLat < 0 ? -1 : 1;
    const sideOrder: readonly (-1 | 1)[] = [preferredSide, (preferredSide * -1) as -1 | 1];
    const latOffsets = [17.5, 21.5, 15.8, 25.5] as const;
    const wsShifts = [0, 8, -8, 16] as const;
    const minSafeLat = Math.max(15.2, SHOULDER_HALF_WIDTH + 4.0);

    let chosenSide: -1 | 1 = preferredSide;
    let relicWx = roadX(curWs + 14) + preferredSide * 17.5;
    let relicWs = curWs + 14;
    let playerWx = roadX(curWs) + preferredSide * 17.5;
    let playerWs = curWs;
    let found = false;

    for (let si = 0; si < sideOrder.length && !found; si++) {
      const side = sideOrder[si];
      for (let wi = 0; wi < wsShifts.length && !found; wi++) {
        const baseWs = curWs + wsShifts[wi];
        for (let li = 0; li < latOffsets.length && !found; li++) {
          const lat = side * latOffsets[li];
          const candRelicWs = baseWs + 14.0;
          const candRelicWx = roadX(candRelicWs) + lat;
          if (Math.abs(candRelicWx - roadX(candRelicWs)) < minSafeLat) continue;
          if (!isRelicSpotClearOfObstacles(candRelicWx, candRelicWs, 4.2)) continue;

          const candPlayerWs = baseWs;
          const candPlayerWx = roadX(candPlayerWs) + lat;
          if (Math.abs(candPlayerWx - roadX(candPlayerWs)) < minSafeLat) continue;
          if (!isRelicSpotClearOfObstacles(candPlayerWx, candPlayerWs, 2.4)) continue;

          chosenSide = side;
          relicWx = candRelicWx;
          relicWs = candRelicWs;
          playerWx = candPlayerWx;
          playerWs = candPlayerWs;
          found = true;
        }
      }
    }

    const dx = relicWx - playerWx;
    const ds = signedTrackDelta(relicWs, playerWs);
    const playerYaw = Math.atan2(-dx, ds);

    return {
      relicWx,
      relicWy: openWorldGroundY(relicWx, relicWs),
      relicWs,
      playerWx,
      playerWy: openWorldGroundY(playerWx, playerWs),
      playerWs,
      playerYaw,
      side: chosenSide,
    };
  }

  function startRelicMode(): void {
    ctx.audio.unlock();
    if (
      ctx.state.pendingCoopInvite &&
      performance.now() - ctx.state.pendingCoopInvite.seenAtMs < 10_000
    ) {
      joinPendingCoopRelic();
      return;
    }

    if (!relicInstance) {
      if (!relicStartPending) {
        relicStartPending = true;
        void Promise.all([ensureRelicManagerLoaded(), ensureAbilitySystemLoaded()]).then(
          ([loadedRelic]) => {
            relicStartPending = false;
            if (loadedRelic && !loadedRelic.isActive()) {
              startRelicMode();
            }
          }
        );
      }
      return;
    }

    ctx.actions.resetStreetPursuit();
    ctx.actions.resetCombatFlow();
    const pose = getLocalPoseForVfx();
    const site = findOffRoadMeadowRelicSite(pose.wx, pose.ws);

    // Switch into the dedicated Floating Ancient Relic Arena dimension with LOL Fog-of-War reveal!
    enterRelicArenaDimension(site.relicWx, site.relicWy, site.relicWs);
    ctx.damageNumbers.clear();

    const relicAbs = {
      wx: site.relicWx,
      wy: site.relicWy,
      ws: site.relicWs,
    };

    ctx.relicManager.start(
      0,
      0,
      (vx, vz) => ctx.world.getVfxGroundY(vx, vz),
      {
        hostId: ctx.mqtt.clientId,
        hostName: ctx.player.state.name,
        absPos: relicAbs,
      }
    );
    if (ctx.onFoot.state.active && !ctx.state.skillModeEnabled) {
      ctx.state.skillModeEnabled = true;
      ctx.vfxHud.setSkillModeEnabled(true);
      ctx.hud.setBuildHotbarSkillFocus(true);
    }
    if (!ctx.audio.playSkillSfx('relic_start')) {
      ctx.audio.playSpawnChime();
    }
    ctx.hud.showToast('迷雾散开 · 已降临浮空古遗迹 · 守卫中央圣物 · L 退出', 'cyan', 'temple');
    ctx.actions.syncHudState();
  }

  function stopRelicMode(): void {
    if (!ctx.relicManager.isActive()) {
      exitRelicArenaDimension();
      return;
    }
    ctx.relicManager.stop();
    exitRelicArenaDimension();
    ctx.vfxHud.closeModals();
    ctx.vfxHud.syncRelicState(ctx.relicManager.getSnapshot());
    ctx.hud.showToast('已离开古遗迹，返回公路世界', 'gold');
    ctx.actions.syncHudState();
  }

  function toggleRelicMode(): void {
    if (ctx.relicManager.isActive()) {
      stopRelicMode();
    } else {
      startRelicMode();
    }
  }

  // Instantiate lightweight DamageNumbers + lazy proxies for AbilitySystem & RelicLastStandManager
  const damageNumbers = new DamageNumbers(ctx.world.getVfxCamera());
  damageNumbers.setWorldRoot(ctx.world.vfxWorldRoot);
  ctx.damageNumbers = damageNumbers;

  const abilitySystemProxy = {
    get armedAbility(): AbilityId | null {
      return abilityInstance ? abilityInstance.getArmedAbility() : abilityArmed;
    },
    set armedAbility(val: AbilityId | null) {
      abilityArmed = val;
      if (abilityInstance) abilityInstance.armedAbility = val;
    },
    get selectedAbility(): AbilityId {
      return abilityInstance ? abilityInstance.getSelectedAbility() : abilitySelected;
    },
    set selectedAbility(val: AbilityId) {
      abilitySelected = val;
      if (abilityInstance) abilityInstance.selectedAbility = val;
    },
    warmupFrame(compile: (root: THREE.Object3D) => void): boolean {
      return abilityInstance ? abilityInstance.warmupFrame(compile) : true;
    },
    setTrafficEffectHandler(fn: ((query: AbilityTrafficQuery) => number) | undefined): void {
      if (abilityInstance) abilityInstance.setTrafficEffectHandler(fn);
    },
    selectAbility(id: AbilityId): void {
      if (!ABILITY_BY_ID[id]) return;
      abilitySelected = id;
      abilityInstance?.selectAbility(id);
    },
    armAbility(id: AbilityId): void {
      if (!ABILITY_BY_ID[id]) return;
      abilitySelected = id;
      if (abilityInstance) {
        abilityInstance.armAbility(id);
        abilityArmed = abilityInstance.getArmedAbility();
      } else {
        abilityArmed = id;
        void ensureAbilitySystemLoaded();
      }
    },
    disarm(): void {
      abilityArmed = null;
      abilityInstance?.disarm();
    },
    getArmedAbility(): AbilityId | null {
      return abilityInstance ? abilityInstance.getArmedAbility() : abilityArmed;
    },
    getSelectedAbility(): AbilityId {
      return abilityInstance ? abilityInstance.getSelectedAbility() : abilitySelected;
    },
    canCast(id: AbilityId): boolean {
      return abilityInstance ? abilityInstance.canCast(id) : Boolean(ABILITY_BY_ID[id]);
    },
    getCooldownRemaining(id: AbilityId): number {
      return abilityInstance ? abilityInstance.getCooldownRemaining(id) : 0;
    },
    getCooldownRatio(id: AbilityId): number {
      return abilityInstance ? abilityInstance.getCooldownRatio(id) : 0;
    },
    setUpgradeModifiers(mods: AbilityUpgradeModifiers): void {
      abilityModifiers = { ...mods };
      abilityInstance?.setUpgradeModifiers(mods);
    },
    castLocal(
      id: AbilityId,
      origin: THREE.Vector3,
      target: THREE.Vector3,
      casterId: string,
      casterName: string
    ): AbilityCastParams | null {
      if (abilityInstance) {
        return abilityInstance.castLocal(id, origin, target, casterId, casterName);
      }
      const spec = ABILITY_BY_ID[id];
      if (!spec) return null;
      const originClone = origin.clone();
      const targetClone = target.clone();
      const seed = Math.floor(Math.random() * 1_000_000_000);
      void ensureAbilitySystemLoaded().then((inst) => {
        inst?.castLocal(id, originClone, targetClone, casterId, casterName);
      });
      return {
        id,
        casterId,
        casterName,
        isLocal: true,
        origin: originClone,
        target: targetClone,
        groundY: ctx.world.getVfxGroundY(targetClone.x, targetClone.z),
        seed,
      };
    },
    castRemote(params: AbilityCastParams): void {
      if (abilityInstance) {
        abilityInstance.castRemote(params);
        return;
      }
      if (abilityPendingRemoteCasts.length < 6) {
        abilityPendingRemoteCasts.push(params);
      }
      void ensureAbilitySystemLoaded();
    },
    update(dt: number, elapsed: number): void {
      abilityInstance?.update(dt, elapsed);
    },
    getActiveCount(): number {
      return abilityInstance ? abilityInstance.getActiveCount() : 0;
    },
    hasLocalActiveAbility(): boolean {
      return abilityInstance ? abilityInstance.hasLocalActiveAbility() : false;
    },
    resetCooldowns(): void {
      abilityInstance?.resetCooldowns();
    },
    dispose(): void {
      abilityInstance?.dispose();
    },
  } as unknown as AbilitySystem;
  ctx.abilitySystem = abilitySystemProxy;

  const relicManagerProxy = {
    setDamageNumbers(dn: DamageNumbers | null): void {
      relicInstance?.setDamageNumbers(dn);
    },
    getUpgradeSystem() {
      if (relicInstance) return relicInstance.getUpgradeSystem();
      return {
        rollChoices: () => {
          void ensureRelicManagerLoaded();
          return [];
        },
        applyUpgrade: () => {
          void ensureRelicManagerLoaded();
          return null;
        },
      };
    },
    getEnemySystem() {
      return relicInstance?.getEnemySystem();
    },
    getModifiers(): AbilityUpgradeModifiers {
      return relicInstance ? relicInstance.getModifiers() : { ...DEFAULT_UPGRADE_MODIFIERS };
    },
    isActive(): boolean {
      return relicInstance ? relicInstance.isActive() : false;
    },
    getPhase() {
      return relicInstance ? relicInstance.getPhase() : 'idle';
    },
    getRelicPosition(): THREE.Vector3 {
      return relicInstance ? relicInstance.getRelicPosition() : IDLE_RELIC_POS;
    },
    getFogRevealProgress(): number {
      return relicInstance ? relicInstance.getFogRevealProgress() : 1;
    },
    start(
      x: number,
      z: number,
      getGroundY: (vx: number, vz: number) => number,
      opts?: { hostId: string; hostName: string; absPos: { wx: number; wy: number; ws: number } }
    ): void {
      if (relicInstance) {
        relicInstance.start(x, z, getGroundY, opts);
      } else {
        void ensureRelicManagerLoaded().then((inst) => inst?.start(x, z, getGroundY, opts));
      }
    },
    joinCoop(
      runId: string,
      hostId: string,
      hostName: string,
      x: number,
      z: number,
      getGroundY: (vx: number, vz: number) => number,
      wave: number,
      relicHp: number,
      relicMaxHp: number
    ): void {
      if (relicInstance) {
        relicInstance.joinCoop(
          runId,
          hostId,
          hostName,
          x,
          z,
          getGroundY,
          wave,
          relicHp,
          relicMaxHp
        );
      } else {
        void ensureRelicManagerLoaded().then((inst) =>
          inst?.joinCoop(runId, hostId, hostName, x, z, getGroundY, wave, relicHp, relicMaxHp)
        );
      }
    },
    canUseSoloAssist(): boolean {
      return relicInstance ? relicInstance.canUseSoloAssist() : false;
    },
    recordSoloPlayerKo(): void {
      relicInstance?.recordSoloPlayerKo();
    },
    isCoopClient(): boolean {
      return relicInstance ? relicInstance.isCoopClient() : false;
    },
    isCoopHost(): boolean {
      return relicInstance ? relicInstance.isCoopHost() : false;
    },
    getCoopRunId(): string {
      return relicInstance ? relicInstance.getCoopRunId() : '';
    },
    handleIncomingCoopEvent(
      ev: RelicNetEvent,
      getGroundY: (vx: number, vz: number) => number
    ): void {
      if (relicInstance) {
        relicInstance.handleIncomingCoopEvent(ev, getGroundY);
      }
    },
    retry(): void {
      relicInstance?.retry();
    },
    stop(): void {
      relicInstance?.stop();
    },
    forceUpgradePhase() {
      return relicInstance ? relicInstance.forceUpgradePhase() : [];
    },
    selectUpgrade(id: string) {
      return relicInstance ? relicInstance.selectUpgrade(id) : null;
    },
    applyAbilityHitZone(zone: AbilityHitZone): AbilityHitReport {
      return relicInstance ? relicInstance.applyAbilityHitZone(zone) : EMPTY_HIT_REPORT;
    },
    hasWeaponTarget(pos: THREE.Vector3, radius: number): boolean {
      return relicInstance ? relicInstance.hasWeaponTarget(pos, radius) : false;
    },
    applyWeaponOrItemHit(
      pos: THREE.Vector3,
      radius: number,
      damage: number,
      color?: string
    ): AbilityHitReport {
      return relicInstance
        ? relicInstance.applyWeaponOrItemHit(pos, radius, damage, color)
        : EMPTY_HIT_REPORT;
    },
    update(
      dt: number,
      elapsed: number,
      playerPos: THREE.Vector3,
      playerAlive: boolean,
      getGroundY: (vx: number, vz: number) => number,
      cameraPos?: THREE.Vector3
    ): void {
      if (!relicInstance) return;
      relicInstance.update(dt, elapsed, playerPos, playerAlive, getGroundY, cameraPos);
    },
    getSnapshot(): RelicStateSnapshot {
      return relicInstance ? relicInstance.getSnapshot() : makeIdleRelicSnapshot();
    },
    healRelic(amount: number): number {
      return relicInstance ? relicInstance.healRelic(amount) : 0;
    },
    dispose(): void {
      relicInstance?.dispose();
    },
  } as unknown as RelicLastStandManager;
  ctx.relicManager = relicManagerProxy;

  const vfxHud = new VfxCombatHud(
    {
      onSelectAbility(id: AbilityId) {
        armAbilitySlot(id);
      },
      onCastAbility(id: AbilityId) {
        ctx.audio.unlock();
        if (ctx.actions.isUiBlockingGameplay()) return;
        ctx.abilitySystem.selectAbility(id);
        ctx.vfxHud.setSelectedAbility(id);
        castLocalAbility(id);
      },
      onToggleSkillMode() {
        if (!ctx.onFoot.state.active) {
          ctx.hud.showToast(
            '骑行中 1-9/0 已直接对应 10 个技能，按 G / 中键快捷施法',
            'cyan',
            'bike'
          );
          return;
        }
        ctx.state.skillModeEnabled = !ctx.state.skillModeEnabled;
        ctx.vfxHud.setSkillModeEnabled(ctx.state.skillModeEnabled);
        ctx.hud.setBuildHotbarSkillFocus(ctx.state.skillModeEnabled);
        ctx.hud.showToast(
          ctx.state.skillModeEnabled
            ? '已切至攻击模式 (左键攻击 / 1-0 技能 · 按 ` 切建造)'
            : '已切至建造模式 (左键拆方块 / 右键放方块 · 按 ` 切攻击)',
          ctx.state.skillModeEnabled ? 'cyan' : 'gold',
          ctx.state.skillModeEnabled ? 'bolt' : 'brick'
        );
      },
      onQuickCast() {
        castLocalAbility(ctx.abilitySystem.getSelectedAbility());
      },
      onToggleRelicMode() {
        toggleRelicMode();
      },
      onExitRelicMode() {
        stopRelicMode();
      },
      onJoinCoopRelic() {
        joinPendingCoopRelic();
      },
      onDismissCoopInvite() {
        if (ctx.state.pendingCoopInvite) {
          ctx.state.dismissedCoopRunId = ctx.state.pendingCoopInvite.runId;
        }
      },
      onPickUpgrade(id: string) {
        ctx.audio.unlock();
        ctx.relicManager.selectUpgrade(id);
      },
      onRetryRelic() {
        ctx.audio.unlock();
        ctx.actions.resetCombatFlow();
        ctx.relicManager.retry();
        if (!ctx.audio.playSkillSfx('relic_start')) {
          ctx.audio.playSpawnChime();
        }
      },
      onCycleQuality(nextQuality: QualityLevel) {
        ctx.world.setVfxQuality(nextQuality);
        ctx.hud.showToast(`VFX 画质: ${nextQuality.toUpperCase()}`, 'cyan');
      },
      onModalStateChange(modal) {
        ctx.state.vfxCombatModalState = modal;
        if (modal !== 'none') {
          ctx.hud.closeDrawer();
          ctx.actions.exitPointerLockSafe();
          ctx.actions.clearHeldInputs();
        }
        ctx.actions.syncHudState();
      },
    },
    ctx.hudContainer
  );
  ctx.vfxHud = vfxHud;
  vfxHud.setSelectedAbility(ctx.abilitySystem.getSelectedAbility());
  vfxHud.setQuality(ctx.world.getVfxQuality());
  vfxHud.setSkillModeEnabled(ctx.state.skillModeEnabled);
  ctx.hud.setPerfToggleActive(vfxHud.isPerfVisible());
  ctx.actions.syncHudState();

  // Wire GLSL Ability Hit Zones -> Relic PvE + Healing + PvP/Bots + Traffic + Animals
  ctx.world.setAbilityHitHandler((zone: AbilityHitZone) => {
    const spec = ABILITY_BY_ID[zone.abilityId];

    // Periodic damage keeps numbers and color feedback without farming the combo meter.
    const relicHits = ctx.relicManager.applyAbilityHitZone(zone);
    let comboHits = zone.isLocal && !zone.isDot ? relicHits.hitCount : 0;

    // Healing abilities (e.g. Worldroot Bloom) heal local player & spawn floating green number
    if (zone.healAmount && zone.healAmount > 0 && zone.isLocal) {
      const pose = getLocalPoseForVfx();
      const playerVfx = ctx.world.worldAbsToVfxLocal(pose.wx, pose.wy, pose.ws, _vfxOriginTmp);
      const dx = playerVfx.x - zone.center.x;
      const dz = playerVfx.z - zone.center.z;
      const healRange = zone.radius + 4.5;
      if (dx * dx + dz * dz <= healRange * healRange) {
        const maxHp = ctx.player.getMaxHp();
        const before = ctx.player.state.hp;
        ctx.player.state.hp = Math.min(maxHp, ctx.player.state.hp + zone.healAmount);
        const healed = Math.max(
          1,
          Math.round(ctx.player.state.hp - before) || Math.round(zone.healAmount)
        );
        ctx.damageNumbers.spawnHeal(playerVfx, healed, '灵脉治疗');
      }
    }

    // PvP & AI Bots
    const absCenter = ctx.world.vfxLocalToWorldAbs(zone.center);
    const targets = ctx.state.combatTargets;
    for (let i = 0; i < targets.length; i++) {
      const target = targets[i];
      if (target.id === zone.casterId || target.crashed) continue;
      const wp = getRiderWorldPos(target);
      ctx.world.worldAbsToVfxLocal(wp.wx, wp.wy, wp.ws, _vfxEntityTmp);
      if (!testPointInHitZone(_vfxEntityTmp, zone)) continue;
      if (
        zone.isLocal &&
        !zone.isDot &&
        target.invulnTimer <= 0 &&
        target.turboShieldTimer <= 0
      ) {
        comboHits++;
      }

      const dmg = Math.max(4, Math.round(zone.damage * (zone.isDot ? 0.52 : 0.88)));
      const outward = _vfxEntityTmp.x >= zone.center.x ? 1 : -1;
      const knockMag = zone.pullStrength
        ? -Math.min(18, zone.pullStrength * 0.65)
        : Math.min(20, Math.max(8, zone.knockback ?? 11));
      const knockX = outward * knockMag;
      const spinOut = Boolean(zone.slowFactor && zone.slowFactor < 0.6 && !zone.isDot);

      let confirmedKo = false;
      if (target.isBot) {
        confirmedKo = spinOut
          ? ctx.ai.applySpinOut(target.id, Math.min(1.8, zone.slowDuration ?? 1.2), dmg)
          : ctx.ai.applyHit(target.id, dmg, knockX);
        if (zone.isLocal) {
          ctx.actions.reportPursuitOffense('assault', confirmedKo ? 1.1 : 0.45);
        }
        if (confirmedKo && zone.isLocal) {
          ctx.player.state.kos += 1;
          ctx.player.state.nitro = Math.min(100, ctx.player.state.nitro + 15);
          ctx.actions.awardRaceCoins('ko', 60);
          ctx.hud.showToast(`${spec?.zhName ?? '技能'} 击倒 ${target.name}!`, 'gold', 'skull');
          const zh = getLang() === 'zh';
          ctx.vfxHud.announce({
            key: `skill-ko-${target.id}`,
            icon: 'skull',
            eyebrow: zh ? (spec?.zhName ?? '技能') : (spec?.enName ?? 'Skill'),
            main: zh ? `击倒 ${target.name}` : `KO · ${target.name}`,
            zh: zh ? '+60 金币 · 氮气 +15%' : '+60G · +15% Nitro',
            tone: 'pvp',
            duration: 1600,
            priority: 4,
          });
        }
      } else if (zone.isLocal) {
        confirmedKo = target.hp - dmg <= 0;
        ctx.mqtt.publishSkillEvent({
          t: 'skill_hit',
          ability: zone.abilityId,
          ox: absCenter.wx,
          oy: absCenter.wy,
          oz: absCenter.ws,
          tx: wp.wx,
          ty: wp.wy,
          tz: wp.ws,
          to: target.id,
          dmg,
          knockX,
          ko: confirmedKo,
        });
        if (confirmedKo) {
          ctx.player.state.kos += 1;
          ctx.player.state.nitro = Math.min(100, ctx.player.state.nitro + 15);
          ctx.actions.awardRaceCoins('ko', 60);
          const zh = getLang() === 'zh';
          ctx.vfxHud.announce({
            key: `pvp-ko-${target.id}`,
            icon: 'skull',
            eyebrow: zh ? `PvP · ${spec?.zhName ?? '技能'}` : `PvP · ${spec?.enName ?? 'Skill'}`,
            main: zh ? `击倒玩家 ${target.name}` : `KO · ${target.name}`,
            zh: zh ? '+60 金币 · 氮气 +15%' : '+60G · +15% Nitro',
            tone: 'pvp',
            duration: 1800,
            priority: 5,
          });
        }
      }

      ctx.damageNumbers.spawnDamage(_vfxEntityTmp, dmg, {
        targetId: target.id,
        color: zone.color,
        isCrit: !zone.isDot && dmg >= 44,
        isKill: confirmedKo,
        isDot: zone.isDot,
      });
    }

    if (comboHits > 0) ctx.audio.playComboStep(ctx.combatFeel.addHits(comboHits), 'hit');

    // Crossing Animals scatter on primary bursts
    if (!zone.isDot) {
      const animals = ctx.state.currentAnimals;
      for (let i = 0; i < animals.length; i++) {
        const animal = animals[i];
        if (!animal.active) continue;
        roadToWorldAbs(animal.s, animal.x, 0.6, _vfxAbsTmp);
        ctx.world.worldAbsToVfxLocal(
          _vfxAbsTmp.wx,
          _vfxAbsTmp.wy,
          _vfxAbsTmp.ws,
          _vfxEntityTmp
        );
        if (!testPointInHitZone(_vfxEntityTmp, zone)) continue;
        animal.hitTimer = 1.6;
        animal.dir = _vfxEntityTmp.x >= zone.center.x ? 1 : -1;
        animal.speedX = Math.max(animal.speedX, 11);
        ctx.world.spawnParticles(animal.s, animal.x, 0.7, 8, spec?.accentHex ?? 0xffd166, 7.5);
      }
    }
  });

  ctx.world.setVfxSfxHandler((kind: string) => {
    if (ctx.audio.playSkillSfx(kind)) {
      return;
    }
    switch (kind) {
      case 'explosion':
      case 'impact':
      case 'burst':
        ctx.audio.playExplosion();
        break;
      case 'beam':
      case 'sniper':
      case 'thunder':
        ctx.audio.playSniperShot();
        break;
      case 'heal':
      case 'bloom':
        ctx.audio.playFuelChime();
        break;
      case 'slash':
      case 'swing':
        ctx.audio.playSwing();
        break;
      default:
        ctx.audio.playBoost();
        break;
    }
  });

  // Wire Multiplayer Incoming Co-op Relic Events
  ctx.state.handleIncomingRelicEventRef = (ev: RelicNetEvent) => {
    if (ev.t === 'relic_stop') {
      if (ctx.state.pendingCoopInvite && ctx.state.pendingCoopInvite.runId === ev.runId) {
        ctx.state.pendingCoopInvite = null;
        ctx.vfxHud.hideCoopInvite();
      }
      ctx.relicManager.handleIncomingCoopEvent(ev, (vx, vz) => ctx.world.getVfxGroundY(vx, vz));
      return;
    }

    if (
      (ev.t === 'relic_start' || ev.t === 'relic_state') &&
      typeof ev.wx === 'number' &&
      typeof ev.ws === 'number' &&
      ev.phase !== 'gameover' &&
      ev.phase !== 'idle'
    ) {
      const wrappedWs = wrapTrackS(ev.ws);
      ctx.state.pendingCoopInvite = {
        runId: ev.runId,
        hostId: ev.hostId ?? ev.from,
        hostName: ev.hostName ?? ev.fromName,
        wx: ev.wx,
        wy: ev.wy ?? openWorldGroundY(ev.wx, wrappedWs),
        ws: wrappedWs,
        wave: ev.wave ?? 1,
        relicHp: ev.relicHp ?? 1000,
        relicMaxHp: ev.relicMaxHp ?? 1000,
        coopCount: ev.coopCount ?? 1,
        seenAtMs: performance.now(),
      };
      if (!ctx.relicManager.isActive() && ctx.state.dismissedCoopRunId !== ev.runId) {
        const inv = ctx.state.pendingCoopInvite;
        const hpRatio = inv.relicMaxHp > 0 ? inv.relicHp / inv.relicMaxHp : 1;
        ctx.vfxHud.showCoopInvite(inv.hostName, inv.wave, inv.coopCount, hpRatio);
      }
    }

    ctx.relicManager.handleIncomingCoopEvent(ev, (vx, vz) => ctx.world.getVfxGroundY(vx, vz));
  };

  // Wire Multiplayer Incoming GLSL Skill Casts & PvP Hits
  ctx.state.handleIncomingSkillEventRef = (ev: SkillNetEvent) => {
    const spec = ABILITY_BY_ID[ev.ability];
    if (!spec) return;

    if (ev.t === 'skill_cast') {
      const oz = wrapTrackS(ev.oz);
      const tz = wrapTrackS(ev.tz);
      const pose = getLocalPoseForVfx();
      const originDist = Math.hypot(ev.ox - pose.wx, signedTrackDelta(oz, pose.ws));
      const targetDist = Math.hypot(ev.tx - pose.wx, signedTrackDelta(tz, pose.ws));
      if (originDist > 165 && targetDist > 165) {
        return;
      }
      const originVfx = ctx.world.worldAbsToVfxLocal(ev.ox, ev.oy, oz, new THREE.Vector3());
      const dsCast = signedTrackDelta(tz, oz);
      const targetVfx = new THREE.Vector3(
        originVfx.x + (ev.tx - ev.ox),
        originVfx.y + (ev.ty - ev.oy),
        originVfx.z - dsCast
      );
      ctx.abilitySystem.castRemote({
        id: ev.ability,
        casterId: ev.from,
        casterName: ev.fromName,
        isLocal: false,
        origin: originVfx,
        target: targetVfx,
        groundY: ctx.world.getVfxGroundY(targetVfx.x, targetVfx.z),
        seed: ev.seed,
      });
      return;
    }

    if (ev.t === 'skill_hit' && ev.to === ctx.mqtt.clientId && ctx.player.canTakeCombatHit()) {
      const dmg = Math.max(4, Math.round(ev.dmg ?? spec.baseDamage * 0.7));
      const knockX = ev.knockX ?? 10;
      const isKo = ctx.player.applyExternalHit(dmg, knockX, Boolean(ev.ko));
      ctx.actions.showLocalDamageFrom(ev.ox, ev.oz, isKo || dmg >= 38);
      if (ctx.onFoot.state.active) {
        ctx.onFoot.applyKnockback(knockX * 0.65, 0, isKo ? 6.4 : 4.2);
        ctx.world.triggerLocalHitReaction(isKo || dmg >= 25);
      }
      ctx.audio.playCombatImpact(2, combatImpactTier(dmg, isKo));
      ctx.audio.playHurtVoice(isKo, false, ctx.actions.getLocalVoiceAvatarIdx());
      if (isKo) ctx.audio.playCrash();
      ctx.world.triggerShake(isKo ? 0.58 : 0.28, isKo ? 0.3 : 0.18);
      const pose = getLocalPoseForVfx();
      const playerVfx = ctx.world.worldAbsToVfxLocal(pose.wx, pose.wy, pose.ws, _vfxOriginTmp);
      ctx.damageNumbers.spawnPlayerHit(playerVfx, dmg);
      ctx.hud.showToast(
        isKo
          ? `被 ${ev.fromName} 的「${spec.zhName}」击倒！`
          : `被 ${ev.fromName} 的「${spec.zhName}」命中 (-${dmg})`,
        'red',
        isKo ? 'skull' : 'blast'
      );
    }
  };

  ctx.actions.getLocalPoseForVfx = getLocalPoseForVfx;
  ctx.actions.handleTrafficCarHorn = handleTrafficCarHorn;
  ctx.actions.handleLocalFootHitByCar = handleLocalFootHitByCar;
  ctx.actions.awardRelicCoins = awardRelicCoins;
  ctx.actions.syncUpgradeModifiersToControllers = syncUpgradeModifiersToControllers;
  ctx.actions.getRadialAimBaseYaw = getRadialAimBaseYaw;
  ctx.actions.getRadialAimTargetVfx = getRadialAimTargetVfx;
  ctx.actions.getAimTargetVfx = getAimTargetVfx;
  ctx.actions.cycleSelectedAbility = cycleSelectedAbility;
  ctx.actions.castLocalAbility = castLocalAbility;
  ctx.actions.armAbilitySlot = armAbilitySlot;
  ctx.actions.joinPendingCoopRelic = joinPendingCoopRelic;
  ctx.actions.startRelicMode = startRelicMode;
  ctx.actions.stopRelicMode = stopRelicMode;
  ctx.actions.toggleRelicMode = toggleRelicMode;
}
