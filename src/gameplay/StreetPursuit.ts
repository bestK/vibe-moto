import { footMeleeDistanceSq } from '../game/CombatFeel';
import {
  ROAD_HALF_WIDTH,
  openWorldGroundY,
  roadForwardYaw,
  roadX,
  signedTrackDelta,
  wrapTrackS,
} from '../game/RoadMath';
import type { RiderRenderState } from '../game/types';

export type CounterSide = 0 | 1 | 2;
export type PursuitOutcome = 'escaped' | 'busted' | 'crashed' | 'downed';
export type PursuitOffenseKind = 'assault' | 'vandalism';

export interface OffenseReportResult {
  escalated: boolean;
  stars: number;
  prevStars: number;
  kind: PursuitOffenseKind;
}

export interface PatrolPose {
  s: number;
  x: number;
}

export interface PatrolVisual extends PatrolPose {
  active: boolean;
  yaw?: number;
}

export interface FootCounterAim {
  wx: number;
  wy: number;
  ws: number;
  yaw: number;
  clearPath?: (wx: number, wy: number, ws: number) => boolean;
}

interface PatrolCar extends PatrolVisual {
  speed: number;
  rejoinIn: number;
}

export const PURSUIT_PATROL_CAPACITY = 2;
export const PURSUIT_ESCAPE_COINS = [0, 80, 180, 300] as const;
export const FOOT_POLICE_GAP = 2.6;
export const FOOT_POLICE_BOX_RADIUS = 3.8;

export function pursuitEscapeReward(stars: number): number {
  const clamped = Math.max(0, Math.min(PURSUIT_ESCAPE_COINS.length - 1, Math.floor(stars)));
  return PURSUIT_ESCAPE_COINS[clamped];
}

const MAX_STARS = 3;
const PATROL_SPEED = [0, 49, 54, 60];
const OFFENSE_THRESHOLDS = [1.0, 2.2, 3.0] as const;
const OFFENSE_DECAY_DELAY_SEC = 6.0;
const OFFENSE_DECAY_PER_SEC = 0.35;
const REINFORCEMENT_DELAY = 1.7;
const LEAD_TURN_SEC = 5.6;
const ESCAPE_DISTANCE = 34;
const ESCAPE_SEC = 2;
const BUST_SEC = 3.8;

function getRiderAbs(rider: RiderRenderState): { wx: number; wy: number; ws: number } {
  if (rider.onFoot && rider.footWx !== undefined && rider.footWs !== undefined) {
    const wy = rider.footWy ?? openWorldGroundY(rider.footWx, rider.footWs);
    return { wx: rider.footWx, wy, ws: rider.footWs };
  }
  if (rider.freeRoam && rider.worldX !== undefined && rider.worldS !== undefined) {
    const wy = rider.worldY ?? openWorldGroundY(rider.worldX, rider.worldS);
    return { wx: rider.worldX, wy, ws: rider.worldS };
  }
  const wx = roadX(rider.s) + rider.x;
  return { wx, wy: openWorldGroundY(wx, rider.s) + rider.y, ws: rider.s };
}

export function canCounterPolice(rider: RiderRenderState): boolean {
  return !rider.crashed && rider.hp > 0;
}

export function canCounterOnHighway(rider: RiderRenderState): boolean {
  return (
    canCounterPolice(rider) &&
    !rider.onFoot &&
    !rider.freeRoam &&
    Math.abs(rider.x) <= ROAD_HALF_WIDTH
  );
}

export function footPatrolVelocity(
  target: RiderRenderState,
  copWx: number,
  copS: number,
  gap = FOOT_POLICE_GAP
): { vx: number; vs: number } {
  const tp = getRiderAbs(target);
  const dx = copWx - tp.wx;
  const ds = signedTrackDelta(copS, tp.ws);
  const dist = Math.hypot(dx, ds);
  const ux = dist > 1e-4 ? dx / dist : 1;
  const us = dist > 1e-4 ? ds / dist : 0;
  const desiredWx = tp.wx + ux * gap;
  const desiredWs = tp.ws + us * gap;
  return {
    vx: (desiredWx - copWx) * 4.5,
    vs: signedTrackDelta(desiredWs, copS) * 4.5,
  };
}

export function patrolCounterSide(rider: RiderRenderState, car: PatrolPose): CounterSide {
  if (!rider.freeRoam && !rider.onFoot) {
    return car.x < rider.x ? 1 : 2;
  }
  const rp = getRiderAbs(rider);
  const yaw = rider.heading ?? roadForwardYaw(rp.ws);
  const cwx = roadX(car.s) + car.x;
  const dx = cwx - rp.wx;
  const ds = signedTrackDelta(car.s, rp.ws);
  const dotRight = dx * Math.cos(yaw) + ds * Math.sin(yaw);
  return dotRight < 0 ? 1 : 2;
}

// Match melee strike bounds across highway, free-roam, and on-foot combat (including cyclic wrap).
export function patrolMeleeDistanceSq(
  rider: RiderRenderState,
  car: PatrolPose,
  reach: number,
  side: CounterSide,
  footAim?: FootCounterAim
): number {
  if (rider.onFoot) {
    const aim = footAim ?? {
      ...getRiderAbs(rider),
      yaw: rider.heading ?? roadForwardYaw(rider.s),
    };
    const cwx = roadX(car.s) + car.x;
    const cwy = openWorldGroundY(cwx, car.s);
    const dx = cwx - aim.wx;
    const dy = cwy - aim.wy;
    const ds = signedTrackDelta(car.s, aim.ws);
    const fx = -Math.sin(aim.yaw);
    const fs = Math.cos(aim.yaw);
    const distSq = footMeleeDistanceSq(dx, dy, ds, dx * fx + ds * fs, reach);
    if (!Number.isFinite(distSq)) return Infinity;
    if (aim.clearPath && !aim.clearPath(cwx, cwy + 0.9, car.s)) return Infinity;
    return distSq;
  }

  if (rider.freeRoam) {
    const rp = getRiderAbs(rider);
    const yaw = rider.heading ?? roadForwardYaw(rp.ws);
    const cwx = roadX(car.s) + car.x;
    const cwy = openWorldGroundY(cwx, car.s);
    if (Math.abs(rp.wy - cwy) > 1.8) return Infinity;
    const dx = cwx - rp.wx;
    const ds = signedTrackDelta(car.s, rp.ws);
    const sin = Math.sin(yaw);
    const cos = Math.cos(yaw);
    const fwd = -dx * sin + ds * cos;
    const right = dx * cos + ds * sin;
    const lateral = side === 1 ? -right : side === 2 ? right : Math.abs(right);
    if (Math.abs(fwd) >= 3.5 || lateral < 0.45 || lateral > reach) return Infinity;
    return dx * dx + ds * ds;
  }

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
    active: false,
    s: 0,
    x: 0,
    speed: 0,
    rejoinIn: 0,
  }));
  readonly patrols: readonly PatrolVisual[] = this.cars;
  stars = 0;
  lastEscapeReward = 0;
  nearestM: number | null = null;
  dragDirection: -1 | 0 | 1 = 0;
  private escapeTime = 0;
  private caughtTime = 0;
  private leadIndex = 0;
  private leadTime = 0;
  private offenseHeat = 0;
  private offenseDecayDelay = 0;

  get escapeProgress(): number {
    return this.escapeTime / ESCAPE_SEC;
  }
  get catchProgress(): number {
    return this.caughtTime / BUST_SEC;
  }

  private launch(index: number, rider: RiderRenderState, gap: number): void {
    const car = this.cars[index];
    if (rider.onFoot || rider.freeRoam) {
      const rp = getRiderAbs(rider);
      const yaw = rider.heading ?? roadForwardYaw(rp.ws);
      const spawnGap = rider.onFoot ? Math.min(gap, 14) : gap;
      const sideSign = index === 0 ? -1 : 1;
      const sin = Math.sin(yaw);
      const cos = Math.cos(yaw);
      const spawnWx = rp.wx + sin * spawnGap + cos * sideSign * 2.2;
      const spawnWs = wrapTrackS(rp.ws - cos * spawnGap + sin * sideSign * 2.2);
      car.s = spawnWs;
      car.x = spawnWx - roadX(spawnWs);
      car.yaw = yaw;
      car.speed = rider.onFoot
        ? 14
        : Math.min(PATROL_SPEED[this.stars], Math.max(24, rider.speed));
    } else {
      const offset = rider.x >= 0 ? -1.95 : 1.95;
      car.s = wrapTrackS(rider.s - gap);
      car.x = Math.max(-6.2, Math.min(6.2, rider.x + (index === 0 ? offset : -offset)));
      car.yaw = undefined;
      car.speed = Math.min(PATROL_SPEED[this.stars], Math.max(28, rider.speed));
    }
    car.active = true;
    car.rejoinIn = 0;
  }

  /** Call only after a car was actually countered. A missed swing has no effect. */
  registerCounter(rider: RiderRenderState): void {
    const oldStars = this.stars;
    this.stars = Math.min(MAX_STARS, this.stars + 1);
    this.escapeTime = 0;
    this.caughtTime = 0;
    this.offenseHeat = 0;
    if (oldStars === 0) {
      this.launch(0, rider, 16);
      const rp = getRiderAbs(rider);
      const cwx = roadX(this.cars[0].s) + this.cars[0].x;
      this.nearestM = Math.hypot(cwx - rp.wx, signedTrackDelta(this.cars[0].s, rp.ws));
    } else if (oldStars === 1) {
      this.launch(1, rider, 23);
      this.leadIndex = 1;
      this.leadTime = 0;
    }
  }

  /**
   * Accumulate crime heat from assaulting bots or vandalizing buildings.
   * Escalates wanted stars once the current tier threshold is reached.
   */
  registerOffense(
    rider: RiderRenderState,
    kind: PursuitOffenseKind,
    weight = 0.55
  ): OffenseReportResult {
    const prevStars = this.stars;
    if (!canCounterPolice(rider) || weight <= 0) {
      return { escalated: false, stars: prevStars, prevStars, kind };
    }
    this.offenseDecayDelay = OFFENSE_DECAY_DELAY_SEC;
    if (this.stars > 0) {
      this.escapeTime = 0;
    }
    if (this.stars >= MAX_STARS) {
      this.offenseHeat = 0;
      return { escalated: false, stars: this.stars, prevStars, kind };
    }
    this.offenseHeat += weight;
    const threshold = OFFENSE_THRESHOLDS[this.stars] ?? 3.0;
    if (this.offenseHeat >= threshold) {
      this.registerCounter(rider);
      return { escalated: true, stars: this.stars, prevStars, kind };
    }
    return { escalated: false, stars: this.stars, prevStars, kind };
  }

  findCounter(
    rider: RiderRenderState,
    reach: number,
    side: CounterSide = 0,
    footAim?: FootCounterAim
  ): PatrolVisual | null {
    return this.findCar(rider, reach, side, footAim);
  }

  private findCar(
    rider: RiderRenderState,
    reach: number,
    side: CounterSide,
    footAim?: FootCounterAim
  ): PatrolCar | null {
    if (!this.stars || !canCounterPolice(rider)) return null;
    let best: PatrolCar | null = null;
    let bestDistance = Infinity;
    for (const car of this.cars) {
      if (!car.active) continue;
      const distance = patrolMeleeDistanceSq(rider, car, reach, side, footAim);
      if (distance < bestDistance) {
        best = car;
        bestDistance = distance;
      }
    }
    return best;
  }

  counterPatrol(
    rider: RiderRenderState,
    reach: number,
    side: CounterSide,
    footAim?: FootCounterAim
  ): PatrolPose | null {
    const car = this.findCar(rider, reach, side, footAim);
    if (!car) return null;
    car.active = false;
    car.rejoinIn = REINFORCEMENT_DELAY;
    return car;
  }

  reset(): void {
    this.stars = 0;
    this.lastEscapeReward = 0;
    this.escapeTime = 0;
    this.caughtTime = 0;
    this.leadIndex = 0;
    this.leadTime = 0;
    this.offenseHeat = 0;
    this.offenseDecayDelay = 0;
    this.nearestM = null;
    this.dragDirection = 0;
    for (const car of this.cars) {
      car.active = false;
      car.rejoinIn = 0;
      car.yaw = undefined;
    }
  }

  update(dt: number, rider: RiderRenderState): PursuitOutcome | null {
    if (this.offenseDecayDelay > 0) {
      this.offenseDecayDelay = Math.max(0, this.offenseDecayDelay - dt);
    } else if (this.offenseHeat > 0) {
      this.offenseHeat = Math.max(0, this.offenseHeat - OFFENSE_DECAY_PER_SEC * dt);
    }
    if (!this.stars) return null;
    if (rider.crashed) {
      this.reset();
      return 'crashed';
    }
    if (rider.onFoot && rider.hp <= 0) {
      this.reset();
      return 'downed';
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
    const rp = getRiderAbs(rider);
    let nearestSq = Infinity;
    this.dragDirection = 0;

    for (let i = 0; i < count; i++) {
      const car = this.cars[i];
      if (!car.active) continue;
      const leadCar = i === lead;

      if (rider.onFoot) {
        const copWx = roadX(car.s) + car.x;
        const desiredGap = leadCar ? FOOT_POLICE_GAP : FOOT_POLICE_GAP + 5.5;
        const { vx, vs } = footPatrolVelocity(rider, copWx, car.s, desiredGap);
        const speedMag = Math.hypot(vx, vs) || 1;
        const scale = Math.min(1, 16 / speedMag);
        car.speed = vs * scale;
        car.s = wrapTrackS(car.s + car.speed * dt);
        car.x = copWx + vx * scale * dt - roadX(car.s);
        if (Math.abs(vx) + Math.abs(vs) > 0.1) car.yaw = Math.atan2(-vx, vs);

        const nextWx = roadX(car.s) + car.x;
        const dx = nextWx - rp.wx;
        const ds = signedTrackDelta(car.s, rp.ws);
        nearestSq = Math.min(nearestSq, dx * dx + ds * ds);
        if (
          leadCar &&
          rider.turboShieldTimer <= 0 &&
          dx * dx + ds * ds < FOOT_POLICE_BOX_RADIUS * FOOT_POLICE_BOX_RADIUS &&
          Math.abs(rp.wy - openWorldGroundY(nextWx, car.s)) <= 1.5
        ) {
          this.dragDirection = dx >= 0 ? -1 : 1;
        }
      } else if (rider.freeRoam) {
        const yaw = rider.heading ?? roadForwardYaw(rp.ws);
        const sin = Math.sin(yaw);
        const cos = Math.cos(yaw);
        const copWx = roadX(car.s) + car.x;
        const dx = copWx - rp.wx;
        const ds = signedTrackDelta(car.s, rp.ws);
        const sideOffset = (dx * cos + ds * sin >= 0 ? 1 : -1) * (leadCar ? 1.95 : 2.8);
        const formationGap = leadCar ? 1.0 : -12;
        const vx = -sin * rider.speed + (cos * sideOffset - sin * formationGap - dx) * 5;
        const vs = cos * rider.speed + (sin * sideOffset + cos * formationGap - ds) * 2.8;
        const speedMag = Math.hypot(vx, vs) || 1;
        const scale = Math.min(1, maxSpeed / speedMag);
        car.speed = vs * scale;
        car.s = wrapTrackS(car.s + car.speed * dt);
        car.x = copWx + vx * scale * dt - roadX(car.s);
        if (Math.abs(vx) + Math.abs(vs) > 0.1) car.yaw = Math.atan2(-vx, vs);

        const nextWx = roadX(car.s) + car.x;
        const ndx = nextWx - rp.wx;
        const nds = signedTrackDelta(car.s, rp.ws);
        nearestSq = Math.min(nearestSq, ndx * ndx + nds * nds);
        const fwd = -ndx * sin + nds * cos;
        const right = ndx * cos + nds * sin;
        if (
          leadCar &&
          rider.turboShieldTimer <= 0 &&
          Math.abs(rp.wy - openWorldGroundY(nextWx, car.s)) <= 1.5 &&
          Math.abs(fwd) < 4.8 &&
          Math.abs(right) < 2.8
        ) {
          this.dragDirection = right >= 0 ? -1 : 1;
        }
      } else {
        car.yaw = undefined;
        const ds = signedTrackDelta(car.s, rider.s);
        // One presses alongside while the other hangs back; both have a fixed speed cap.
        const formationGap = leadCar ? 1.2 : -14;
        const targetSpeed = Math.max(0, Math.min(maxSpeed, rider.speed + (formationGap - ds) * 2.8));
        car.speed += Math.max(-45 * dt, Math.min(36 * dt, targetSpeed - car.speed));
        car.s = wrapTrackS(car.s + car.speed * dt);

        const side = car.x >= rider.x ? 1 : -1;
        const desiredX = Math.max(-6.2, Math.min(6.2, rider.x + side * (leadCar ? 1.95 : 2.8)));
        car.x += Math.max(-9 * dt, Math.min(9 * dt, (desiredX - car.x) * 5 * dt));

        const gap = signedTrackDelta(car.s, rider.s);
        const dx = car.x - rider.x;
        nearestSq = Math.min(nearestSq, gap * gap + dx * dx);
        if (
          leadCar &&
          Math.abs(rider.x) <= ROAD_HALF_WIDTH &&
          rider.turboShieldTimer <= 0 &&
          rider.y <= 1.5 &&
          Math.abs(gap) < 4.8 &&
          Math.abs(dx) < 2.8
        ) {
          this.dragDirection = dx >= 0 ? -1 : 1;
        }
      }
    }

    this.nearestM = Number.isFinite(nearestSq) ? Math.sqrt(nearestSq) : null;
    this.escapeTime =
      this.nearestM !== null && this.nearestM >= ESCAPE_DISTANCE ? this.escapeTime + dt : 0;
    this.caughtTime = this.dragDirection ? this.caughtTime + dt : 0;
    const outcome =
      this.escapeTime >= ESCAPE_SEC
        ? 'escaped'
        : this.caughtTime >= BUST_SEC
          ? 'busted'
          : null;
    if (outcome) {
      const finishedStars = this.stars;
      this.reset();
      if (outcome === 'escaped') {
        this.lastEscapeReward = pursuitEscapeReward(finishedStars);
      }
    }
    return outcome;
  }
}
