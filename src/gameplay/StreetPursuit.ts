import { ROAD_HALF_WIDTH, signedTrackDelta } from '../game/RoadMath';
import type { RiderRenderState } from '../game/types';

export type CounterSide = 0 | 1 | 2;
export type PursuitOutcome = 'escaped' | 'busted' | 'crashed';

export interface PatrolPose {
  s: number;
  x: number;
}

export interface PatrolVisual extends PatrolPose {
  active: boolean;
}

interface PatrolCar extends PatrolVisual {
  speed: number;
  rejoinIn: number;
}

export const PURSUIT_PATROL_CAPACITY = 2;
const MAX_STARS = 3;
const PATROL_SPEED = [0, 49, 54, 60];
const REINFORCEMENT_DELAY = 1.7;
const LEAD_TURN_SEC = 5.6;
const ESCAPE_DISTANCE = 34;
const ESCAPE_SEC = 2;
const BUST_SEC = 3.8;

export function canCounterOnHighway(rider: RiderRenderState): boolean {
  return !rider.crashed && !rider.onFoot && !rider.freeRoam && Math.abs(rider.x) <= ROAD_HALF_WIDTH;
}

// Match the existing highway melee strike bounds, including its cyclic longitude.
export function patrolMeleeDistanceSq(
  rider: RiderRenderState, car: PatrolPose, reach: number, side: CounterSide
): number {
  const ds = signedTrackDelta(car.s, rider.s);
  const dx = car.x - rider.x;
  const lateral = side === 1 ? -dx : side === 2 ? dx : Math.abs(dx);
  if (Math.abs(ds) >= 3.5 || lateral < 0.45 || lateral > reach || Math.abs(rider.y) > 1.5) {
    return Infinity;
  }
  return ds * ds + dx * dx;
}

/** One local arcade chase. Patrols never enter the normal traffic or item pools. */
export class StreetPursuit {
  private readonly cars: PatrolCar[] = Array.from({ length: PURSUIT_PATROL_CAPACITY }, () => ({
    active: false, s: 0, x: 0, speed: 0, rejoinIn: 0,
  }));
  readonly patrols: readonly PatrolVisual[] = this.cars;
  stars = 0;
  nearestM: number | null = null;
  dragDirection: -1 | 0 | 1 = 0;
  private escapeTime = 0;
  private caughtTime = 0;
  private leadIndex = 0;
  private leadTime = 0;

  get escapeProgress(): number { return this.escapeTime / ESCAPE_SEC; }
  get catchProgress(): number { return this.caughtTime / BUST_SEC; }

  private launch(index: number, rider: RiderRenderState, gap: number): void {
    const car = this.cars[index];
    const offset = rider.x >= 0 ? -1.95 : 1.95;
    car.s = rider.s - gap;
    car.x = Math.max(-6.2, Math.min(6.2, rider.x + (index === 0 ? offset : -offset)));
    car.speed = Math.min(PATROL_SPEED[this.stars], Math.max(28, rider.speed));
    car.active = true;
    car.rejoinIn = 0;
  }

  /** Call only after a car was actually countered. A missed swing has no effect. */
  registerCounter(rider: RiderRenderState): void {
    const oldStars = this.stars;
    this.stars = Math.min(MAX_STARS, this.stars + 1);
    this.escapeTime = 0;
    this.caughtTime = 0;
    if (oldStars === 0) {
      this.launch(0, rider, 16);
      this.nearestM = Math.hypot(16, this.cars[0].x - rider.x);
    } else if (oldStars === 1) {
      this.launch(1, rider, 23);
      this.leadIndex = 1;
      this.leadTime = 0;
    }
  }

  findCounter(rider: RiderRenderState, reach: number, side: CounterSide = 0): PatrolVisual | null {
    return this.findCar(rider, reach, side);
  }

  private findCar(rider: RiderRenderState, reach: number, side: CounterSide): PatrolCar | null {
    if (!this.stars || !canCounterOnHighway(rider)) return null;
    let best: PatrolCar | null = null;
    let bestDistance = Infinity;
    for (const car of this.cars) {
      if (!car.active) continue;
      const distance = patrolMeleeDistanceSq(rider, car, reach, side);
      if (distance < bestDistance) {
        best = car;
        bestDistance = distance;
      }
    }
    return best;
  }

  counterPatrol(rider: RiderRenderState, reach: number, side: 1 | 2): PatrolPose | null {
    const car = this.findCar(rider, reach, side);
    if (!car) return null;
    car.active = false;
    car.rejoinIn = REINFORCEMENT_DELAY;
    return car;
  }

  reset(): void {
    this.stars = 0;
    this.escapeTime = 0;
    this.caughtTime = 0;
    this.leadIndex = 0;
    this.leadTime = 0;
    this.nearestM = null;
    this.dragDirection = 0;
    for (const car of this.cars) {
      car.active = false;
      car.rejoinIn = 0;
    }
  }

  update(dt: number, rider: RiderRenderState): PursuitOutcome | null {
    if (!this.stars) return null;
    if (rider.onFoot || rider.crashed) {
      this.reset();
      return rider.crashed ? 'crashed' : null;
    }

    const count = this.stars === 1 ? 1 : PURSUIT_PATROL_CAPACITY;
    const maxSpeed = PATROL_SPEED[this.stars];
    for (let i = 0; i < count; i++) {
      const car = this.cars[i];
      if (car.rejoinIn > 0) {
        car.rejoinIn -= dt;
        if (car.rejoinIn <= 0) this.launch(i, rider, 24);
      }
    }

    if (count > 1 && this.cars[0].active && this.cars[1].active) {
      this.leadTime += dt;
      if (this.leadTime >= LEAD_TURN_SEC) {
        this.leadTime = 0;
        this.leadIndex = 1 - this.leadIndex;
      }
    }
    const lead = this.cars[this.leadIndex].active ? this.leadIndex : 1 - this.leadIndex;
    const onHighway = canCounterOnHighway(rider);
    let nearestSq = Infinity;
    this.dragDirection = 0;

    for (let i = 0; i < count; i++) {
      const car = this.cars[i];
      if (!car.active) continue;
      const leadCar = i === lead;
      const ds = signedTrackDelta(car.s, rider.s);
      // One presses alongside while the other hangs back; both have a fixed speed cap.
      const formationGap = leadCar ? 1.2 : -14;
      const targetSpeed = Math.max(0, Math.min(maxSpeed, rider.speed + (formationGap - ds) * 2.8));
      car.speed += Math.max(-45 * dt, Math.min(36 * dt, targetSpeed - car.speed));
      car.s += car.speed * dt;

      const side = car.x >= rider.x ? 1 : -1;
      const desiredX = Math.max(-6.2, Math.min(6.2, rider.x + side * (leadCar ? 1.95 : 2.8)));
      car.x += Math.max(-9 * dt, Math.min(9 * dt, (desiredX - car.x) * 5 * dt));

      const gap = signedTrackDelta(car.s, rider.s);
      const dx = car.x - rider.x;
      nearestSq = Math.min(nearestSq, gap * gap + dx * dx);
      if (leadCar && onHighway && rider.turboShieldTimer <= 0 && rider.y <= 1.5 &&
          Math.abs(gap) < 4.8 && Math.abs(dx) < 2.8) {
        this.dragDirection = dx >= 0 ? -1 : 1;
      }
    }

    this.nearestM = Number.isFinite(nearestSq) ? Math.sqrt(nearestSq) : null;
    this.escapeTime = this.nearestM !== null && this.nearestM >= ESCAPE_DISTANCE ? this.escapeTime + dt : 0;
    this.caughtTime = this.dragDirection ? this.caughtTime + dt : 0;
    const outcome = this.escapeTime >= ESCAPE_SEC ? 'escaped' : this.caughtTime >= BUST_SEC ? 'busted' : null;
    if (outcome) this.reset();
    return outcome;
  }
}
