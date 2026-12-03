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

export interface PursuitChopperVisual {
  active: boolean;
  wx: number;
  wy: number;
  ws: number;
  yaw: number;
  spotlightWx: number;
  spotlightWs: number;
  locked: boolean;
}

export interface PursuitRoadblockCar {
  s: number;
  x: number;
  yaw: number;
}

export interface PursuitRoadblockVisual {
  active: boolean;
  s: number;
  gapX: number;
  gapHalfWidth: number;
  cars: [PursuitRoadblockCar, PursuitRoadblockCar];
  barriers: [PatrolPose, PatrolPose, PatrolPose];
}

export interface PursuitFlashbangVisual {
  active: boolean;
  s: number;
  x: number;
  y: number;
  fuse: number;
  maxFuse: number;
}

export interface PursuitSpikeVisual {
  active: boolean;
  s: number;
  x: number;
  life: number;
}

export interface PursuitFlashbangBurst {
  active: boolean;
  s: number;
  x: number;
  hitLocal: boolean;
}

export interface PursuitRenderSnapshot {
  patrols: readonly PatrolVisual[];
  chopper: PursuitChopperVisual;
  roadblock: PursuitRoadblockVisual;
  flashbangs: readonly PursuitFlashbangVisual[];
  spikes: readonly PursuitSpikeVisual[];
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
export const PURSUIT_ROADBLOCK_CAR_CAPACITY = 2;
export const PURSUIT_ROADBLOCK_BARRIER_CAPACITY = 3;
export const PURSUIT_FLASHBANG_CAPACITY = 4;
export const PURSUIT_SPIKE_CAPACITY = 6;
export const PURSUIT_ESCAPE_COINS = [0, 80, 180, 300] as const;
export const FOOT_POLICE_GAP = 2.6;
export const FOOT_POLICE_BOX_RADIUS = 3.8;

const ROADBLOCK_GAP_LANES = [-4.4, 0, 4.4] as const;
const ROADBLOCK_GAP_HALF_WIDTH = 2.1;
const ROADBLOCK_SPAWN_AHEAD_M = 115;
const ROADBLOCK_COOLDOWN_SEC = 11;
const CHOPPER_MAX_SPEED = 64;
const CHOPPER_ALTITUDE_M = 18.5;
const CHOPPER_FIRST_DROP_SEC = 2.4;
const CHOPPER_DROP_INTERVAL_SEC = 4.6;
const FLASHBANG_FUSE_SEC = 1.45;
const FLASHBANG_BLAST_RADIUS = 4.4;
const SPIKE_LIFE_SEC = 12;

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
  readonly chopper: PursuitChopperVisual = {
    active: false,
    wx: 0,
    wy: CHOPPER_ALTITUDE_M,
    ws: 0,
    yaw: 0,
    spotlightWx: 0,
    spotlightWs: 0,
    locked: false,
  };
  readonly roadblock: PursuitRoadblockVisual = {
    active: false,
    s: 0,
    gapX: 0,
    gapHalfWidth: ROADBLOCK_GAP_HALF_WIDTH,
    cars: [
      { s: 0, x: -4.8, yaw: 0.9 },
      { s: 0, x: 4.8, yaw: -0.9 },
    ],
    barriers: [
      { s: 0, x: -5.4 },
      { s: 0, x: -2.9 },
      { s: 0, x: 5.4 },
    ],
  };
  readonly flashbangs: readonly PursuitFlashbangVisual[] = Array.from(
    { length: PURSUIT_FLASHBANG_CAPACITY },
    () => ({ active: false, s: 0, x: 0, y: 0, fuse: 0, maxFuse: FLASHBANG_FUSE_SEC })
  );
  readonly spikes: readonly PursuitSpikeVisual[] = Array.from(
    { length: PURSUIT_SPIKE_CAPACITY },
    () => ({ active: false, s: 0, x: 0, life: 0 })
  );
  readonly visuals: PursuitRenderSnapshot = {
    patrols: this.cars,
    chopper: this.chopper,
    roadblock: this.roadblock,
    flashbangs: this.flashbangs,
    spikes: this.spikes,
  };
  stars = 0;
  lastEscapeReward = 0;
  roadblockHit = false;
  spikeHit = false;
  chopperDropKind: 'flashbang' | 'spike' | null = null;
  readonly flashbangBurst: PursuitFlashbangBurst = { active: false, s: 0, x: 0, hitLocal: false };
  nearestM: number | null = null;
  dragDirection: -1 | 0 | 1 = 0;
  private escapeTime = 0;
  private caughtTime = 0;
  private leadIndex = 0;
  private leadTime = 0;
  private offenseHeat = 0;
  private offenseDecayDelay = 0;
  private chopperPhase = 0;
  private chopperDropCooldown = CHOPPER_FIRST_DROP_SEC;
  private chopperDropSeq = 0;
  private roadblockCooldown = 0;
  private roadblockSeq = 0;
  private roadblockHitConsumed = false;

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
    } else if (oldStars === 2 && this.stars === 3) {
      this.launchChopper(rider);
      if (!rider.onFoot && !rider.freeRoam) {
        this.deployRoadblock(rider);
      } else {
        this.roadblockCooldown = 1.5;
      }
    }
  }

  private launchChopper(rider: RiderRenderState): void {
    const rp = getRiderAbs(rider);
    const yaw = rider.heading ?? roadForwardYaw(rp.ws);
    const sin = Math.sin(yaw);
    const cos = Math.cos(yaw);
    this.chopper.active = true;
    this.chopper.wx = rp.wx + sin * 24;
    this.chopper.ws = wrapTrackS(rp.ws - cos * 24);
    this.chopper.wy = openWorldGroundY(this.chopper.wx, this.chopper.ws) + CHOPPER_ALTITUDE_M + 6;
    this.chopper.yaw = yaw;
    this.chopper.spotlightWx = rp.wx;
    this.chopper.spotlightWs = rp.ws;
    this.chopper.locked = false;
    this.chopperPhase = 0;
    this.chopperDropCooldown = CHOPPER_FIRST_DROP_SEC;
  }

  private dropChopperOrdnance(rider: RiderRenderState, rp: { wx: number; wy: number; ws: number }): void {
    const dropFlashbang = this.chopperDropSeq % 2 === 0;
    this.chopperDropSeq++;

    if (dropFlashbang) {
      let slot = this.flashbangs[0];
      for (let i = 0; i < this.flashbangs.length; i++) {
        if (!this.flashbangs[i].active) {
          slot = this.flashbangs[i];
          break;
        }
      }
      const leadM = rider.onFoot ? 3.2 : Math.max(12, Math.min(44, rider.speed * 0.72));
      const yaw = rider.heading ?? roadForwardYaw(rp.ws);
      const dropWx = rider.onFoot || rider.freeRoam ? rp.wx - Math.sin(yaw) * leadM : roadX(wrapTrackS(rp.ws + leadM)) + rider.x;
      const dropWs = rider.onFoot || rider.freeRoam ? wrapTrackS(rp.ws + Math.cos(yaw) * leadM) : wrapTrackS(rp.ws + leadM);
      slot.active = true;
      slot.s = dropWs;
      slot.x = dropWx - roadX(dropWs);
      slot.y = CHOPPER_ALTITUDE_M;
      slot.fuse = FLASHBANG_FUSE_SEC;
      slot.maxFuse = FLASHBANG_FUSE_SEC;
      this.chopperDropKind = 'flashbang';
    } else {
      let slot = this.spikes[0];
      for (let i = 0; i < this.spikes.length; i++) {
        if (!this.spikes[i].active) {
          slot = this.spikes[i];
          break;
        }
      }
      const leadM = rider.onFoot ? 7.5 : Math.max(28, Math.min(54, rider.speed * 0.85));
      const yaw = rider.heading ?? roadForwardYaw(rp.ws);
      const dropWs = rider.onFoot || rider.freeRoam ? wrapTrackS(rp.ws + Math.cos(yaw) * leadM) : wrapTrackS(rp.ws + leadM);
      const dropWx = rider.onFoot || rider.freeRoam ? rp.wx - Math.sin(yaw) * leadM : roadX(dropWs) + Math.max(-ROAD_HALF_WIDTH + 1.4, Math.min(ROAD_HALF_WIDTH - 1.4, rider.x));
      slot.active = true;
      slot.s = dropWs;
      slot.x = dropWx - roadX(dropWs);
      slot.life = SPIKE_LIFE_SEC;
      this.chopperDropKind = 'spike';
    }
  }

  private deployRoadblock(rider: RiderRenderState): void {
    const rbS = wrapTrackS(rider.s + ROADBLOCK_SPAWN_AHEAD_M);
    const gapX = ROADBLOCK_GAP_LANES[this.roadblockSeq % ROADBLOCK_GAP_LANES.length];
    this.roadblockSeq++;
    const baseYaw = roadForwardYaw(rbS);
    this.roadblock.active = true;
    this.roadblock.s = rbS;
    this.roadblock.gapX = gapX;
    this.roadblock.gapHalfWidth = ROADBLOCK_GAP_HALF_WIDTH;
    this.roadblockHitConsumed = false;

    if (gapX < -1) {
      // Left lane open -> block center & right
      this.roadblock.cars[0].s = rbS;
      this.roadblock.cars[0].x = 0.8;
      this.roadblock.cars[0].yaw = baseYaw + 1.08;
      this.roadblock.cars[1].s = rbS;
      this.roadblock.cars[1].x = 5.1;
      this.roadblock.cars[1].yaw = baseYaw - 0.92;
      this.roadblock.barriers[0].s = wrapTrackS(rbS - 1.4);
      this.roadblock.barriers[0].x = -1.1;
      this.roadblock.barriers[1].s = wrapTrackS(rbS - 1.4);
      this.roadblock.barriers[1].x = 2.9;
      this.roadblock.barriers[2].s = wrapTrackS(rbS - 1.4);
      this.roadblock.barriers[2].x = 6.2;
    } else if (gapX > 1) {
      // Right lane open -> block left & center
      this.roadblock.cars[0].s = rbS;
      this.roadblock.cars[0].x = -5.1;
      this.roadblock.cars[0].yaw = baseYaw + 0.92;
      this.roadblock.cars[1].s = rbS;
      this.roadblock.cars[1].x = -0.8;
      this.roadblock.cars[1].yaw = baseYaw - 1.08;
      this.roadblock.barriers[0].s = wrapTrackS(rbS - 1.4);
      this.roadblock.barriers[0].x = -6.2;
      this.roadblock.barriers[1].s = wrapTrackS(rbS - 1.4);
      this.roadblock.barriers[1].x = -2.9;
      this.roadblock.barriers[2].s = wrapTrackS(rbS - 1.4);
      this.roadblock.barriers[2].x = 1.1;
    } else {
      // Center lane open -> block left & right
      this.roadblock.cars[0].s = rbS;
      this.roadblock.cars[0].x = -4.9;
      this.roadblock.cars[0].yaw = baseYaw + 0.95;
      this.roadblock.cars[1].s = rbS;
      this.roadblock.cars[1].x = 4.9;
      this.roadblock.cars[1].yaw = baseYaw - 0.95;
      this.roadblock.barriers[0].s = wrapTrackS(rbS - 1.4);
      this.roadblock.barriers[0].x = -5.8;
      this.roadblock.barriers[1].s = wrapTrackS(rbS - 1.4);
      this.roadblock.barriers[1].x = -3.1;
      this.roadblock.barriers[2].s = wrapTrackS(rbS - 1.4);
      this.roadblock.barriers[2].x = 4.8;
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
    this.roadblockHit = false;
    this.spikeHit = false;
    this.chopperDropKind = null;
    this.flashbangBurst.active = false;
    this.escapeTime = 0;
    this.caughtTime = 0;
    this.leadIndex = 0;
    this.leadTime = 0;
    this.offenseHeat = 0;
    this.offenseDecayDelay = 0;
    this.chopperPhase = 0;
    this.chopperDropCooldown = CHOPPER_FIRST_DROP_SEC;
    this.roadblockCooldown = 0;
    this.roadblockHitConsumed = false;
    this.nearestM = null;
    this.dragDirection = 0;
    this.chopper.active = false;
    this.chopper.locked = false;
    this.roadblock.active = false;
    for (const fb of this.flashbangs) fb.active = false;
    for (const sp of this.spikes) sp.active = false;
    for (const car of this.cars) {
      car.active = false;
      car.rejoinIn = 0;
      car.yaw = undefined;
    }
  }

  update(dt: number, rider: RiderRenderState): PursuitOutcome | null {
    this.roadblockHit = false;
    this.spikeHit = false;
    this.chopperDropKind = null;
    this.flashbangBurst.active = false;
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

    // 3-star escalation: Police Helicopter overhead + Highway Police Roadblocks
    if (this.stars >= 3) {
      if (!this.chopper.active) {
        this.launchChopper(rider);
      }
      this.chopperPhase += dt * 0.75;
      const orbitX = Math.sin(this.chopperPhase) * 7.5;
      const orbitS = (rider.onFoot ? 2.5 : 8.5) + Math.cos(this.chopperPhase * 1.3) * 4.5;
      const targetWx = rp.wx + orbitX;
      const targetWs = wrapTrackS(rp.ws + orbitS);
      const cdx = targetWx - this.chopper.wx;
      const cds = signedTrackDelta(targetWs, this.chopper.ws);
      const distToTarget = Math.hypot(cdx, cds);
      const maxStep = CHOPPER_MAX_SPEED * dt;
      const moveScale = distToTarget > 1e-4 ? Math.min(1, maxStep / distToTarget) : 0;
      const vx = cdx * moveScale;
      const vs = cds * moveScale;
      this.chopper.wx += vx;
      this.chopper.ws = wrapTrackS(this.chopper.ws + vs);
      const targetWy =
        openWorldGroundY(this.chopper.wx, this.chopper.ws) +
        CHOPPER_ALTITUDE_M +
        Math.sin(this.chopperPhase * 2.1) * 1.1;
      this.chopper.wy += (targetWy - this.chopper.wy) * Math.min(1, dt * 3.5);
      if (Math.hypot(vx, vs) > 0.02) {
        this.chopper.yaw = Math.atan2(-vx, vs);
      }
      const spotLerp = Math.min(1, dt * 5.2);
      this.chopper.spotlightWx += (rp.wx - this.chopper.spotlightWx) * spotLerp;
      this.chopper.spotlightWs = wrapTrackS(
        this.chopper.spotlightWs + signedTrackDelta(rp.ws, this.chopper.spotlightWs) * spotLerp
      );
      const spotDist = Math.hypot(
        this.chopper.spotlightWx - rp.wx,
        signedTrackDelta(this.chopper.spotlightWs, rp.ws)
      );
      const chopperGroundDist = Math.hypot(
        this.chopper.wx - rp.wx,
        signedTrackDelta(this.chopper.ws, rp.ws)
      );
      this.chopper.locked = spotDist < 4.5 && chopperGroundDist < 28;

      // Chopper periodically drops flashbang stun grenades or spike strips when close enough
      if (chopperGroundDist < 36) {
        this.chopperDropCooldown -= dt;
        if (this.chopperDropCooldown <= 0) {
          this.dropChopperOrdnance(rider, rp);
          this.chopperDropCooldown = CHOPPER_DROP_INTERVAL_SEC;
        }
      }

      if (!rider.onFoot && !rider.freeRoam) {
        if (!this.roadblock.active) {
          this.roadblockCooldown -= dt;
          if (this.roadblockCooldown <= 0) {
            this.deployRoadblock(rider);
          }
        } else {
          const rbDs = signedTrackDelta(this.roadblock.s, rider.s);
          if (
            !this.roadblockHitConsumed &&
            Math.abs(rbDs) < 1.85 &&
            rider.y < 1.35 &&
            rider.turboShieldTimer <= 0 &&
            Math.abs(rider.x - this.roadblock.gapX) > this.roadblock.gapHalfWidth
          ) {
            this.roadblockHit = true;
            this.roadblockHitConsumed = true;
          }
          if (rbDs < -18 || rbDs > 220) {
            this.roadblock.active = false;
            this.roadblockCooldown = ROADBLOCK_COOLDOWN_SEC;
          }
        }
      } else if (this.roadblock.active) {
        const rbDs = signedTrackDelta(this.roadblock.s, rp.ws);
        if (Math.abs(rbDs) > 180) {
          this.roadblock.active = false;
          this.roadblockCooldown = 4;
        }
      }
    } else {
      this.chopper.active = false;
      this.chopper.locked = false;
      this.roadblock.active = false;
    }

    // Step active chopper flashbangs & dropped spike strips
    for (let i = 0; i < this.flashbangs.length; i++) {
      const fb = this.flashbangs[i];
      if (!fb.active) continue;
      fb.fuse -= dt;
      const frac = Math.max(0, fb.fuse / fb.maxFuse);
      fb.y = CHOPPER_ALTITUDE_M * frac * frac;
      if (fb.fuse <= 0) {
        fb.active = false;
        const fbWx = roadX(fb.s) + fb.x;
        const dist = Math.hypot(fbWx - rp.wx, signedTrackDelta(fb.s, rp.ws));
        const hitLocal = dist <= FLASHBANG_BLAST_RADIUS && rider.turboShieldTimer <= 0;
        this.flashbangBurst.active = true;
        this.flashbangBurst.s = fb.s;
        this.flashbangBurst.x = fb.x;
        this.flashbangBurst.hitLocal = hitLocal;
      }
    }

    for (let i = 0; i < this.spikes.length; i++) {
      const sp = this.spikes[i];
      if (!sp.active) continue;
      sp.life -= dt;
      if (sp.life <= 0) {
        sp.active = false;
        continue;
      }
      const spWx = roadX(sp.s) + sp.x;
      const dx = spWx - rp.wx;
      const ds = signedTrackDelta(sp.s, rp.ws);
      const groundH = openWorldGroundY(spWx, sp.s);
      if (
        Math.abs(ds) < 1.5 &&
        Math.abs(dx) < 1.9 &&
        rp.wy - groundH < 0.85 &&
        rider.turboShieldTimer <= 0
      ) {
        sp.active = false;
        this.spikeHit = true;
      }
    }

    this.nearestM = Number.isFinite(nearestSq) ? Math.sqrt(nearestSq) : null;
    this.escapeTime =
      this.nearestM !== null && this.nearestM >= ESCAPE_DISTANCE && !this.chopper.locked
        ? this.escapeTime + dt
        : 0;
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
