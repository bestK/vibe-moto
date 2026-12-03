export type CombatImpactTier = 'light' | 'heavy' | 'finisher';

export const MELEE_BUFFER_SEC = 0.14;
export const SOLO_MELEE_REACH_BONUS = 0.27;
export const HITSTOP_TICKS: Record<CombatImpactTier, number> = {
  light: 2,
  heavy: 6,
  finisher: 8,
};

export function combatImpactTier(damage: number, finishing = false): CombatImpactTier {
  return finishing ? 'finisher' : damage >= 38 ? 'heavy' : 'light';
}

export function footMeleeDistanceSq(
  dx: number,
  dy: number,
  ds: number,
  forwardDot: number,
  reach: number
): number {
  if (Math.abs(dy) > 2.6) return Infinity;
  const distSq = dx * dx + ds * ds;
  if (distSq > reach * reach) return Infinity;
  if (distSq > 1.7 * 1.7 && (forwardDot <= 0 || forwardDot * forwardDot < 0.0225 * distSq)) {
    return Infinity;
  }
  return distSq;
}

/** A last sliver of HP is harder to lose, with one lethal grace per recovery. */
export class SoloSurvival {
  private graceUsed = false;

  damage(hp: number, maxHp: number, incoming: number): number {
    if (incoming <= 0 || hp <= 0) return incoming;
    if (hp >= maxHp * 0.55) this.graceUsed = false;
    const lastHp = maxHp * 0.2;
    const aboveLastHp = Math.min(Math.max(0, hp - lastHp), incoming);
    const damage = Math.max(1, Math.round(aboveLastHp + (incoming - aboveLastHp) * 0.74));
    if (!this.graceUsed && hp > 1 && damage >= hp) {
      this.graceUsed = true;
      return hp - 1;
    }
    return damage;
  }
}

const HIT_CHAIN_SEC = 2.4;
const PICKUP_CHAIN_SEC = 3.4;
const HEAT_DELAY_SEC = 0.55;
const HEAT_DRAIN_PER_SEC = 0.38;
const HEAT_UNLOCK = 0.32;

export class CombatFeel {
  hitChain = 0;
  pickupChain = 0;
  heat = 0;
  overheated = false;
  private hitSec = 0;
  private pickupSec = 0;
  private heatDelay = 0;
  private stopTicks = 0;

  get inHitstop(): boolean {
    return this.stopTicks > 0;
  }

  impact(tier: CombatImpactTier): void {
    this.stopTicks = Math.max(this.stopTicks, HITSTOP_TICKS[tier]);
  }

  consumeHitstop(solo: boolean): boolean {
    if (!solo) this.stopTicks = 0;
    if (this.stopTicks <= 0) return false;
    this.stopTicks--;
    return true;
  }

  addHits(count = 1): number {
    this.hitSec = HIT_CHAIN_SEC;
    this.hitChain = Math.min(99, this.hitChain + Math.min(count, 4));
    return this.hitChain;
  }

  addPickup(): number {
    this.pickupSec = PICKUP_CHAIN_SEC;
    this.pickupChain = Math.min(99, this.pickupChain + 1);
    return this.pickupChain;
  }

  addHeat(baseDamage: number): void {
    this.heat = Math.min(1, this.heat + Math.min(0.42, 0.25 + baseDamage * 0.002));
    this.heatDelay = HEAT_DELAY_SEC;
    this.overheated = this.heat >= 1;
  }

  update(dt: number): void {
    const drainDt = Math.max(0, dt - this.heatDelay);
    this.hitSec = Math.max(0, this.hitSec - dt);
    this.pickupSec = Math.max(0, this.pickupSec - dt);
    this.heatDelay = Math.max(0, this.heatDelay - dt);
    if (this.hitSec === 0) this.hitChain = 0;
    if (this.pickupSec === 0) this.pickupChain = 0;
    this.heat = Math.max(0, this.heat - drainDt * HEAT_DRAIN_PER_SEC);
    if (this.heat <= HEAT_UNLOCK) this.overheated = false;
  }

  reset(): void {
    this.hitChain = this.pickupChain = this.heat = this.hitSec = this.pickupSec = this.heatDelay = this.stopTicks = 0;
    this.overheated = false;
  }
}
