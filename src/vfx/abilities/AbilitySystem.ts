import * as THREE from 'three';
import {
  DEFAULT_UPGRADE_MODIFIERS,
  type AbilityCastParams,
  type AbilityId,
  type AbilityUpgradeModifiers,
} from '../types';
import type { VfxCoreContext } from '../core/VfxContext';
import { AbilityBase } from './AbilityBase';
import { ABILITY_BY_ID, ABILITY_SPECS } from './AbilitySpecs';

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

  private readonly ctx: VfxCoreContext;
  private readonly pools = new Map<AbilityId, AbilityBase[]>();
  private readonly activeList: AbilityBase[] = [];
  private readonly cooldownRemaining = new Map<AbilityId, number>();
  private readonly cooldownTotal = new Map<AbilityId, number>();
  private modifiers: AbilityUpgradeModifiers = { ...DEFAULT_UPGRADE_MODIFIERS };

  constructor(ctx: VfxCoreContext) {
    this.ctx = ctx;

    // Pre-allocate 1 pooled instance per ability for zero-hitch first casts;
    // pools can expand lazily up to MAX_POOL_PER_ABILITY (3) concurrent casts.
    for (const spec of ABILITY_SPECS) {
      const Ctor = ABILITY_REGISTRY[spec.id];
      const first = new Ctor(ctx);
      this.pools.set(spec.id, [first]);
      this.cooldownRemaining.set(spec.id, 0);
      this.cooldownTotal.set(spec.id, spec.cooldown);
    }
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
  }

  getActiveCount(): number {
    return this.activeList.length;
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
    this.armedAbility = null;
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
      const created = new Ctor(this.ctx);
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
