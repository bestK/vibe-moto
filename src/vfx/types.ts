import type * as THREE from 'three';

export type AbilityId =
  | 'rift_sever'
  | 'solar_phoenix'
  | 'gravity_singularity'
  | 'worldroot_bloom'
  | 'frost_lance'
  | 'storm_lance'
  | 'cinder_fall'
  | 'nova_beam'
  | 'voltaic_snare'
  | 'glacial_crown';

export type AimMode = 'line' | 'area';

export type QualityLevel = 'high' | 'medium' | 'low';

export interface AbilitySpec {
  id: AbilityId;
  slotIndex: number; // 0..9
  keyLabel: string; // '1','2','3','4','Q','E','R','F','V','X'
  keyCode: string; // KeyboardEvent.code
  zhName: string;
  enName: string;
  aimMode: AimMode;
  color: string;
  accentHex: number;
  cooldown: number; // base seconds
  range: number; // max cast distance (meters)
  radius: number; // impact/area radius or beam half-width
  baseDamage: number;
  dotDamage?: number;
  slowFactor?: number; // 0..1 movement multiplier
  slowDuration?: number;
  pullStrength?: number; // positive = pull toward center, negative = knockback
  healAmount?: number; // e.g. Worldroot Bloom heals caster/relic
  descriptionZh: string;
}

export interface AbilityCastParams {
  id: AbilityId;
  casterId: string;
  casterName: string;
  isLocal: boolean;
  origin: THREE.Vector3;
  target: THREE.Vector3;
  groundY: number;
  powerScale?: number; // roguelike upgrade multiplier
  radiusScale?: number;
  seed?: number;
}

export interface AbilityHitZone {
  abilityId: AbilityId;
  casterId: string;
  casterName: string;
  isLocal: boolean;
  shape: 'sphere' | 'line' | 'ring';
  center: THREE.Vector3;
  end?: THREE.Vector3; // for 'line'
  radius: number;
  innerRadius?: number; // for 'ring'
  damage: number;
  isDot: boolean;
  color: string;
  slowFactor?: number;
  slowDuration?: number;
  pullStrength?: number;
  knockback?: number;
  healAmount?: number;
}

export interface SkillNetEvent {
  t: 'skill_cast' | 'skill_hit';
  from: string;
  fromName: string;
  ability: AbilityId;
  ox: number;
  oy: number;
  oz: number;
  tx: number;
  ty: number;
  tz: number;
  to?: string;
  dmg?: number;
  knockX?: number;
  ko?: boolean;
  seed?: number;
  ts: number;
}

/** Compact host->client enemy tuple: [slotId, archIdx(0=runner,1=tank,2=elite), relX, relZ, hp, maxHp, traitsMask] */
export type RelicEnemySyncTuple = [number, number, number, number, number, number, number];

export interface RelicNetEvent {
  t:
    | 'relic_start'
    | 'relic_state'
    | 'relic_join'
    | 'relic_dmg'
    | 'relic_heal'
    | 'relic_wave_clear'
    | 'relic_stop';
  from: string;
  fromName: string;
  runId: string;
  hostId?: string;
  hostName?: string;
  wx?: number;
  wy?: number;
  ws?: number;
  phase?: 'idle' | 'countdown' | 'fighting' | 'upgrading' | 'gameover';
  wave?: number;
  relicHp?: number;
  relicMaxHp?: number;
  score?: number;
  kills?: number;
  pending?: number;
  coopCount?: number;
  enemies?: RelicEnemySyncTuple[];
  enemyId?: number;
  dmg?: number;
  isCrit?: boolean;
  slowFactor?: number;
  slowDur?: number;
  pullX?: number;
  pullZ?: number;
  pullStrength?: number;
  knockback?: number;
  amount?: number;
  bonusCoins?: number;
  ts: number;
}

export interface VfxCameraFeedback {
  onShake(intensity: number, duration?: number): void;
  onFlash(colorHex: number, strength: number): void;
  onChromaticPulse(strength: number): void;
  onSfx?(kind: string): void;
}

export interface AbilityUpgradeModifiers {
  damageMul: number;
  radiusMul: number;
  cooldownMul: number;
  extraProjectiles: number;
  maxHpBonus: number;
  speedMul: number;
  coinMul: number;
  relicRegenPerSec: number;
}

export interface VfxStatsSnapshot {
  fps: number;
  particles: number;
  activeAbilities: number;
  drawCalls: number;
  quality: QualityLevel;
}

export const DEFAULT_UPGRADE_MODIFIERS: AbilityUpgradeModifiers = {
  damageMul: 1,
  radiusMul: 1,
  cooldownMul: 1,
  extraProjectiles: 0,
  maxHpBonus: 0,
  speedMul: 1,
  coinMul: 1,
  relicRegenPerSec: 0,
};
