import * as THREE from 'three';
import {
  DEFAULT_UPGRADE_MODIFIERS,
  type AbilityCastParams,
  type AbilityHitZone,
  type AbilityId,
  type AbilityUpgradeModifiers,
} from '../types';
import type { VfxCoreContext } from '../core/VfxContext';
import { AbilityBase } from './AbilityBase';
import { ABILITY_BY_ID, ABILITY_SPECS } from './AbilitySpecs';

export type AbilityTrafficEffectKind = 'launch' | 'pull' | 'freeze' | 'lift';

export interface AbilityTrafficQuery {
  abilityId: AbilityId;
  shape: 'radius' | 'beam';
  /** Start/center position in VFX-local coordinates */
  center: THREE.Vector3;
  /** End position in VFX-local coordinates (present when shape === 'beam') */
  end?: THREE.Vector3;
  /** Impact radius (shape === 'radius') or beam half-width (shape === 'beam') */
  radius: number;
  kind: AbilityTrafficEffectKind;
  force: number;
  lift?: number;
  duration?: number;
  dt?: number;
  accentHex: number;
  isCollapseBurst?: boolean;
}

interface ActiveTrafficPullField {
  casterId: string;
  center: THREE.Vector3;
  radius: number;
  force: number;
  accentHex: number;
  ttl: number;
}

import { RiftSeverAbility } from './RiftSeverAbility';
import { SolarPhoenixAbility } from './SolarPhoenixAbility';
import { GravitySingularityAbility } from './GravitySingularityAbility';
import { WorldrootBloomAbility } from './WorldrootBloomAbility';
import { IceLanceAbility } from './IceLanceAbility';
import { StormLanceAbility } from './StormLanceAbility';
import { CinderFallAbility } from './CinderFallAbility';
import { NovaBeamAbility } from './NovaBeamAbility';
import { VoltaicSnareAbility } from './VoltaicSnareAbility';
import { GlacialCrownAbility } from './GlacialCrownAbility';

const MAX_POOL_PER_ABILITY = 3;

type AbilityCtor = new (ctx: VfxCoreContext) => AbilityBase;

const ABILITY_REGISTRY: Record<AbilityId, AbilityCtor> = {
  rift_sever: RiftSeverAbility,
  solar_phoenix: SolarPhoenixAbility,
  gravity_singularity: GravitySingularityAbility,
  worldroot_bloom: WorldrootBloomAbility,
  frost_lance: IceLanceAbility,
  storm_lance: StormLanceAbility,
  cinder_fall: CinderFallAbility,
  nova_beam: NovaBeamAbility,
  voltaic_snare: VoltaicSnareAbility,
  glacial_crown: GlacialCrownAbility,
};

const SCRATCH_DIFF = new THREE.Vector3();

export class AbilitySystem {
  public armedAbility: AbilityId | null = null;
  public selectedAbility: AbilityId = 'rift_sever';
  public onTrafficEffect?: (query: AbilityTrafficQuery) => number;

  private readonly ctx: VfxCoreContext;
  private readonly wrappedCtx: VfxCoreContext;
  private readonly pools = new Map<AbilityId, AbilityBase[]>();
  private readonly activeList: AbilityBase[] = [];
  private readonly activePullFields: ActiveTrafficPullField[] = [];
  private readonly cooldownRemaining = new Map<AbilityId, number>();
  private readonly cooldownTotal = new Map<AbilityId, number>();
  private modifiers: AbilityUpgradeModifiers = { ...DEFAULT_UPGRADE_MODIFIERS };
  private warmupIndex = 0;

  constructor(ctx: VfxCoreContext) {
    this.ctx = ctx;
    this.wrappedCtx = {
      ...ctx,
      emitHitZone: (zone: AbilityHitZone) => {
        ctx.emitHitZone(zone);
        this.dispatchTrafficFromHitZone(zone);
      },
    };

    // Pre-allocate 1 pooled instance per ability for zero-hitch first casts;
    // pools can expand lazily up to MAX_POOL_PER_ABILITY (3) concurrent casts.
    for (const spec of ABILITY_SPECS) {
      const Ctor = ABILITY_REGISTRY[spec.id];
      const first = new Ctor(this.wrappedCtx);
      this.pools.set(spec.id, [first]);
      this.cooldownRemaining.set(spec.id, 0);
      this.cooldownTotal.set(spec.id, spec.cooldown);
    }
  }

  /** Compile one existing pooled ability per title frame, without casting or emitting gameplay events. */
  warmupFrame(compile: (root: THREE.Object3D) => void): boolean {
    if (this.warmupIndex >= ABILITY_SPECS.length) return true;
    const ability = this.pools.get(ABILITY_SPECS[this.warmupIndex].id)![0];
    compile(ability.group);
    this.warmupIndex++;
    return this.warmupIndex >= ABILITY_SPECS.length;
  }

  setTrafficEffectHandler(fn: ((query: AbilityTrafficQuery) => number) | undefined): void {
    this.onTrafficEffect = fn;
  }

  selectAbility(id: AbilityId): void {
    if (!ABILITY_BY_ID[id]) return;
    this.selectedAbility = id;
  }

  armAbility(id: AbilityId): void {
    if (!ABILITY_BY_ID[id]) return;
    this.selectedAbility = id;
    if (this.canCast(id)) {
      this.armedAbility = id;
    }
  }

  disarm(): void {
    this.armedAbility = null;
  }

  getArmedAbility(): AbilityId | null {
    return this.armedAbility;
  }

  getSelectedAbility(): AbilityId {
    return this.selectedAbility;
  }

  canCast(id: AbilityId): boolean {
    return (this.cooldownRemaining.get(id) ?? 0) <= 0.0001;
  }

  getCooldownRemaining(id: AbilityId): number {
    return Math.max(0, this.cooldownRemaining.get(id) ?? 0);
  }

  getCooldownRatio(id: AbilityId): number {
    const rem = this.getCooldownRemaining(id);
    if (rem <= 0) return 0;
    const total = this.cooldownTotal.get(id) ?? ABILITY_BY_ID[id]?.cooldown ?? 1;
    return THREE.MathUtils.clamp(rem / Math.max(0.05, total), 0, 1);
  }

  setUpgradeModifiers(mods: AbilityUpgradeModifiers): void {
    this.modifiers = { ...mods };
  }

  castLocal(
    id: AbilityId,
    origin: THREE.Vector3,
    target: THREE.Vector3,
    casterId: string,
    casterName: string
  ): AbilityCastParams | null {
    const spec = ABILITY_BY_ID[id];
    if (!spec || !this.canCast(id)) return null;

    this.selectedAbility = id;
    if (this.armedAbility === id) {
      this.armedAbility = null;
    }

    // Clamp target within ability range
    const castOrigin = origin.clone();
    const castTarget = target.clone();
    SCRATCH_DIFF.subVectors(castTarget, castOrigin);
    SCRATCH_DIFF.y = 0;
    const dist = SCRATCH_DIFF.length();

    if (dist > spec.range) {
      SCRATCH_DIFF.multiplyScalar(spec.range / dist);
      castTarget.set(castOrigin.x + SCRATCH_DIFF.x, castTarget.y, castOrigin.z + SCRATCH_DIFF.z);
    } else if (spec.aimMode === 'line' && dist < 2.0) {
      if (dist < 0.01) {
        SCRATCH_DIFF.set(0, 0, -1);
      } else {
        SCRATCH_DIFF.divideScalar(dist);
      }
      castTarget.set(
        castOrigin.x + SCRATCH_DIFF.x * Math.min(8, spec.range),
        castTarget.y,
        castOrigin.z + SCRATCH_DIFF.z * Math.min(8, spec.range)
      );
    }

    const groundY = this.ctx.getGroundY(castTarget.x, castTarget.z);
    castTarget.y = groundY;

    const powerScale = Math.max(0.25, this.modifiers.damageMul);
    const radiusScale = Math.max(0.5, this.modifiers.radiusMul);
    const seed = Math.random() * 10000;

    const primaryParams: AbilityCastParams = {
      id,
      casterId,
      casterName,
      isLocal: true,
      origin: castOrigin,
      target: castTarget,
      groundY,
      powerScale,
      radiusScale,
      seed,
    };

    this.spawnInstance(primaryParams);

    // Extra fanned/offset casts from Roguelike Twin Echo / Multi-cast upgrades
    const extraCount = Math.min(
      Math.max(0, Math.floor(this.modifiers.extraProjectiles)),
      MAX_POOL_PER_ABILITY - 1
    );
    if (extraCount > 0) {
      this.spawnExtraProjectiles(primaryParams, extraCount);
    }

    // Start local cooldown
    const effCooldown = Math.max(0.45, spec.cooldown * Math.max(0.25, this.modifiers.cooldownMul));
    this.cooldownRemaining.set(id, effCooldown);
    this.cooldownTotal.set(id, effCooldown);

    return primaryParams;
  }

  castRemote(params: AbilityCastParams): void {
    if (!ABILITY_BY_ID[params.id]) return;

    const groundY = Number.isFinite(params.groundY)
      ? params.groundY
      : this.ctx.getGroundY(params.target.x, params.target.z);

    const remoteParams: AbilityCastParams = {
      id: params.id,
      casterId: params.casterId,
      casterName: params.casterName,
      isLocal: false,
      origin: params.origin.clone(),
      target: params.target.clone(),
      groundY,
      powerScale: params.powerScale ?? 1,
      radiusScale: params.radiusScale ?? 1,
      seed: params.seed ?? Math.random() * 10000,
    };

    this.spawnInstance(remoteParams);
  }

  update(dt: number, elapsed: number): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.1);

    for (const [id, rem] of this.cooldownRemaining) {
      if (rem > 0) {
        const next = Math.max(0, rem - safeDt);
        this.cooldownRemaining.set(id, next);
      }
    }

    for (let i = this.activeList.length - 1; i >= 0; i--) {
      const ability = this.activeList[i];
      const stillAlive = ability.update(safeDt, elapsed);
      if (!stillAlive) {
        this.activeList.splice(i, 1);
      }
    }

    // Continuous smooth pull updates for active Gravity Singularity fields
    if (this.activePullFields.length > 0) {
      for (let i = this.activePullFields.length - 1; i >= 0; i--) {
        const field = this.activePullFields[i];
        field.ttl -= safeDt;
        if (field.ttl <= 0) {
          this.activePullFields.splice(i, 1);
          continue;
        }
        this.onTrafficEffect?.({
          abilityId: 'gravity_singularity',
          shape: 'radius',
          center: field.center,
          radius: field.radius,
          kind: 'pull',
          force: field.force,
          lift: 2.6,
          dt: safeDt,
          accentHex: field.accentHex,
        });
      }
    }
  }

  getActiveCount(): number {
    return this.activeList.length;
  }

  hasLocalActiveAbility(): boolean {
    for (let i = 0; i < this.activeList.length; i++) {
      if (this.activeList[i].isLocalCast) return true;
    }
    return false;
  }

  resetCooldowns(): void {
    for (const spec of ABILITY_SPECS) {
      this.cooldownRemaining.set(spec.id, 0);
      this.cooldownTotal.set(spec.id, spec.cooldown);
    }
  }

  dispose(): void {
    for (const pool of this.pools.values()) {
      for (const ability of pool) {
        ability.dispose();
      }
    }
    this.pools.clear();
    this.activeList.length = 0;
    this.activePullFields.length = 0;
    this.armedAbility = null;
  }

  private dispatchTrafficFromHitZone(zone: AbilityHitZone): void {
    const handler = this.onTrafficEffect;
    if (!handler) return;

    const spec = ABILITY_BY_ID[zone.abilityId];
    const accentHex = spec?.accentHex ?? 0xffd166;
    const isLine = zone.shape === 'line' && Boolean(zone.end);

    switch (zone.abilityId) {
      case 'cinder_fall': {
        if (zone.isDot) return;
        handler({
          abilityId: zone.abilityId,
          shape: 'radius',
          center: zone.center,
          radius: Math.max(4.5, zone.radius),
          kind: 'launch',
          force: 22,
          lift: 14.5,
          duration: 2.8,
          accentHex,
        });
        return;
      }

      case 'solar_phoenix': {
        // Primary dive explosion launches widely; flight swoop ticks also scatter cars along path.
        // Skip lingering ground ember DoT (distinct color '#ff942e') so respawned cars are not re-flung.
        if (zone.isDot && zone.color !== spec?.color) return;
        handler({
          abilityId: zone.abilityId,
          shape: 'radius',
          center: zone.center,
          radius: Math.max(zone.isDot ? 3.2 : 4.8, zone.radius),
          kind: 'launch',
          force: zone.isDot ? 16 : 24,
          lift: zone.isDot ? 10.5 : 15.0,
          duration: zone.isDot ? 2.4 : 2.8,
          accentHex,
        });
        return;
      }

      case 'storm_lance': {
        if (zone.isDot) return;
        handler({
          abilityId: zone.abilityId,
          shape: isLine ? 'beam' : 'radius',
          center: zone.center,
          end: isLine ? zone.end : undefined,
          radius: Math.max(isLine ? 2.8 : 3.8, zone.radius),
          kind: 'launch',
          force: 20,
          lift: 13.0,
          duration: 2.6,
          accentHex,
        });
        return;
      }

      case 'rift_sever': {
        if (zone.isDot) return;
        handler({
          abilityId: zone.abilityId,
          shape: isLine ? 'beam' : 'radius',
          center: zone.center,
          end: isLine ? zone.end : undefined,
          radius: Math.max(3.2, zone.radius),
          kind: 'launch',
          force: zone.knockback ? 22 : 18,
          lift: zone.knockback ? 14.0 : 11.5,
          duration: 2.7,
          accentHex,
        });
        return;
      }

      case 'nova_beam': {
        // Sustained beam blasts any car caught along its line on both initial fire and sweep ticks
        handler({
          abilityId: zone.abilityId,
          shape: isLine ? 'beam' : 'radius',
          center: zone.center,
          end: isLine ? zone.end : undefined,
          radius: Math.max(2.8, zone.radius),
          kind: 'launch',
          force: zone.isDot ? 21 : 24,
          lift: zone.isDot ? 12.5 : 14.0,
          duration: 2.8,
          accentHex,
        });
        return;
      }

      case 'gravity_singularity': {
        if (zone.isDot && (zone.pullStrength ?? 0) > 0) {
          const pullRadius = Math.max(8.5, zone.radius * 1.35);
          const pullForce = Math.max(18, zone.pullStrength ?? 22);
          let matched = false;
          for (let i = 0; i < this.activePullFields.length; i++) {
            const f = this.activePullFields[i];
            if (
              f.casterId === zone.casterId &&
              f.center.distanceToSquared(zone.center) < 9.0
            ) {
              f.center.copy(zone.center);
              f.radius = pullRadius;
              f.force = pullForce;
              f.ttl = 0.36;
              matched = true;
              break;
            }
          }
          if (!matched) {
            const clonedCenter = zone.center.clone();
            this.activePullFields.push({
              casterId: zone.casterId,
              center: clonedCenter,
              radius: pullRadius,
              force: pullForce,
              accentHex,
              ttl: 0.36,
            });
            // Apply an immediate first pull impulse on activation
            handler({
              abilityId: zone.abilityId,
              shape: 'radius',
              center: clonedCenter,
              radius: pullRadius,
              kind: 'pull',
              force: pullForce,
              lift: 2.6,
              dt: 0.05,
              accentHex,
            });
          }
          return;
        }
        // Collapse burst: cancel matching pull field and fling pulled cars outward!
        for (let i = this.activePullFields.length - 1; i >= 0; i--) {
          const f = this.activePullFields[i];
          if (
            f.casterId === zone.casterId &&
            f.center.distanceToSquared(zone.center) < 16.0
          ) {
            this.activePullFields.splice(i, 1);
          }
        }
        handler({
          abilityId: zone.abilityId,
          shape: 'radius',
          center: zone.center,
          radius: Math.max(7.5, zone.radius * 1.25),
          kind: 'launch',
          force: 26,
          lift: 16.0,
          duration: 3.0,
          accentHex,
          isCollapseBurst: true,
        });
        return;
      }

      case 'frost_lance': {
        if (zone.isDot) return;
        handler({
          abilityId: zone.abilityId,
          shape: isLine ? 'beam' : 'radius',
          center: zone.center,
          end: isLine ? zone.end : undefined,
          radius: Math.max(isLine ? 3.0 : 3.8, zone.radius),
          kind: 'freeze',
          force: 0,
          duration: Math.max(3.0, zone.slowDuration ?? 3.0),
          accentHex,
        });
        return;
      }

      case 'glacial_crown': {
        handler({
          abilityId: zone.abilityId,
          shape: 'radius',
          center: zone.center,
          radius: Math.max(5.5, zone.radius),
          kind: 'freeze',
          force: 0,
          duration: Math.max(3.0, zone.slowDuration ?? 3.2),
          accentHex,
        });
        return;
      }

      case 'voltaic_snare': {
        handler({
          abilityId: zone.abilityId,
          shape: 'radius',
          center: zone.center,
          radius: Math.max(5.5, zone.radius),
          kind: 'freeze',
          force: 0,
          duration: Math.max(3.0, zone.slowDuration ?? 3.0),
          accentHex,
        });
        return;
      }

      case 'worldroot_bloom': {
        if (zone.isDot) return;
        handler({
          abilityId: zone.abilityId,
          shape: 'radius',
          center: zone.center,
          radius: Math.max(5.8, zone.radius),
          kind: 'lift',
          force: 10,
          lift: 11.5,
          duration: 2.2,
          accentHex,
        });
        return;
      }
    }
  }

  private spawnExtraProjectiles(primary: AbilityCastParams, extraCount: number): void {
    const spec = ABILITY_BY_ID[primary.id];
    SCRATCH_DIFF.subVectors(primary.target, primary.origin);
    SCRATCH_DIFF.y = 0;
    const baseDist = Math.max(2.5, SCRATCH_DIFF.length());
    const baseAngle = Math.atan2(SCRATCH_DIFF.x, SCRATCH_DIFF.z);

    for (let i = 0; i < extraCount; i++) {
      const sign = i % 2 === 0 ? 1 : -1;
      const tier = Math.floor(i / 2) + 1;
      const extraTarget = primary.target.clone();

      if (spec.aimMode === 'line') {
        const fanAngle = baseAngle + sign * tier * 0.22; // ~12.6 deg fan
        extraTarget.x = primary.origin.x + Math.sin(fanAngle) * baseDist;
        extraTarget.z = primary.origin.z + Math.cos(fanAngle) * baseDist;
      } else {
        const lateral = Math.max(3.2, spec.radius * 0.65 * (primary.radiusScale ?? 1)) * tier;
        extraTarget.x = primary.target.x + Math.cos(baseAngle) * sign * lateral;
        extraTarget.z = primary.target.z - Math.sin(baseAngle) * sign * lateral;
      }

      const extraGroundY = this.ctx.getGroundY(extraTarget.x, extraTarget.z);
      extraTarget.y = extraGroundY;

      this.spawnInstance({
        ...primary,
        origin: primary.origin.clone(),
        target: extraTarget,
        groundY: extraGroundY,
        powerScale: (primary.powerScale ?? 1) * 0.72,
        seed: (primary.seed ?? 1) + (i + 1) * 97.3,
      });
    }
  }

  private spawnInstance(params: AbilityCastParams): void {
    const inst = this.acquireFromPool(params.id);
    if (!inst) return;

    // Avoid duplicate entry in activeList if we recycled an active instance
    const existingIdx = this.activeList.indexOf(inst);
    if (existingIdx !== -1) {
      this.activeList.splice(existingIdx, 1);
    }

    inst.cast(params);
    this.activeList.push(inst);
  }

  private acquireFromPool(id: AbilityId): AbilityBase | null {
    const pool = this.pools.get(id);
    if (!pool) return null;

    // 1. Prefer an inactive pre-allocated instance
    for (let i = 0; i < pool.length; i++) {
      if (!pool[i].active) {
        return pool[i];
      }
    }

    // 2. Grow pool up to MAX_POOL_PER_ABILITY (3)
    if (pool.length < MAX_POOL_PER_ABILITY) {
      const Ctor = ABILITY_REGISTRY[id];
      const created = new Ctor(this.wrappedCtx);
      pool.push(created);
      return created;
    }

    // 3. Recycle the oldest active instance of this ability
    let oldest = pool[0];
    for (let i = 1; i < pool.length; i++) {
      if (pool[i].elapsed > oldest.elapsed) {
        oldest = pool[i];
      }
    }
    oldest.stop();
    return oldest;
  }
}
