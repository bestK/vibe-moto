import { signedTrackDelta } from './RoadMath';
import type { RiderRenderState, TrafficCar } from './types';
import type { OnFootState } from './OnFootController';

// A fixed tick cannot normally cover this distance. Larger moves are teleports,
// respawns or recycled entities and must not be drawn across the intervening world.
const JUMP_DISTANCE = 20;
const linear = (a: number, b: number, t: number) => a + (b - a) * t;
const track = (a: number, b: number, t: number) => a + signedTrackDelta(b, a) * t;
const angle = (a: number, b: number, t: number) => {
  const d = (b - a + Math.PI) % (2 * Math.PI);
  return a + ((d + 2 * Math.PI) % (2 * Math.PI) - Math.PI) * t;
};

function copy<T extends object>(out: T, current: T): T {
  for (const key in out) if (!(key in current)) delete out[key];
  return Object.assign(out, current);
}
function interpolate<T extends object>(out: T, prev: T, current: T, t: number, keys: readonly (keyof T)[], fn = linear): void {
  for (const key of keys) {
    const a = prev[key], b = current[key];
    if (typeof a === 'number' && typeof b === 'number') (out as Record<keyof T, unknown>)[key] = fn(a, b, t);
  }
}
const riderLinear = ['x', 'y', 'speed', 'vx', 'lean', 'wheelie', 'worldX', 'worldY', 'worldVx', 'worldVy', 'worldVs', 'footWx', 'footWy', 'footVx', 'footVy', 'footVs'] as const;
const riderTrack = ['s', 'worldS', 'footWs'] as const;
const riderAngle = ['heading', 'footYaw', 'footWalkPhase', 'wheelAngle'] as const;
const carLinear = ['x', 'speed', 'bumpOffset', 'bumpVel', 'y', 'vx', 'vy', 'vs', 'hitTilt'] as const;
const carTrack = ['s'] as const;
const carAngle = ['pitch', 'roll', 'yawOffset', 'spinPitch', 'spinRoll', 'spinYaw'] as const;
const footLinear = ['wx', 'wy', 'vx', 'vy', 'vs', 'pitch', 'supportY', 'moveSpeed', 'distToBike', 'eyeHeightOffset'] as const;
const footTrack = ['ws'] as const;
const footAngle = ['yaw', 'facingYaw', 'walkPhase'] as const;

export class RenderInterpolation {
  private local?: RiderRenderState;
  private foot?: OnFootState;
  private readonly bots = new Map<string, RiderRenderState>();
  private readonly cars = new Map<number, TrafficCar>();
  private outLocal?: RiderRenderState;
  private outFoot?: OnFootState;
  private readonly outBots = new Map<string, RiderRenderState>();
  private readonly outCars = new Map<number, TrafficCar>();
  private readonly botIds = new Set<string>();
  private readonly carIds = new Set<number>();
  private result?: { local: RiderRenderState; foot: OnFootState; bots: RiderRenderState[]; traffic: TrafficCar[] };

  capture(local: RiderRenderState, foot: OnFootState, bots: readonly RiderRenderState[], traffic: readonly TrafficCar[]): void {
    this.local = copy(this.local ?? { ...local }, local);
    this.foot = copy(this.foot ?? { ...foot }, foot);
    this.botIds.clear();
    for (const bot of bots) {
      this.botIds.add(bot.id);
      this.bots.set(bot.id, copy(this.bots.get(bot.id) ?? { ...bot }, bot));
    }
    for (const id of this.bots.keys()) if (!this.botIds.has(id)) this.bots.delete(id);
    this.carIds.clear();
    for (const car of traffic) {
      this.carIds.add(car.id);
      this.cars.set(car.id, copy(this.cars.get(car.id) ?? { ...car }, car));
    }
    for (const id of this.cars.keys()) if (!this.carIds.has(id)) this.cars.delete(id);
  }

  sample(local: RiderRenderState, foot: OnFootState, bots: readonly RiderRenderState[], traffic: readonly TrafficCar[], alpha: number): { local: RiderRenderState; foot: OnFootState; bots: RiderRenderState[]; traffic: TrafficCar[] } {
    const t = Number.isFinite(alpha) ? Math.max(0, Math.min(1, alpha)) : 1;
    this.outLocal = this.rider(this.outLocal ?? { ...local }, this.local, local, t);
    this.outFoot ??= { ...foot, parkedBike: { ...foot.parkedBike } };
    const parked = this.outFoot.parkedBike;
    copy(this.outFoot, foot);
    this.outFoot.parkedBike = copy(parked, foot.parkedBike);
    const p = this.foot;
    if (p && p.active === foot.active && p.cameraMode === foot.cameraMode && (p.wandCollapse > 0) === (foot.wandCollapse > 0) && Math.hypot(foot.wx - p.wx, foot.wy - p.wy, signedTrackDelta(foot.ws, p.ws)) <= JUMP_DISTANCE) {
      interpolate(this.outFoot, p, foot, t, footLinear);
      interpolate(this.outFoot, p, foot, t, footTrack, track);
      interpolate(this.outFoot, p, foot, t, footAngle, angle);
      if (p.swingTimer >= foot.swingTimer && foot.swingTimer > 0) {
        this.outFoot.swingTimer = linear(p.swingTimer, foot.swingTimer, t);
      }
    }
    this.result ??= { local: this.outLocal, foot: this.outFoot, bots: [], traffic: [] };
    this.result.local = this.outLocal;
    this.result.foot = this.outFoot;
    this.result.bots.length = 0;
    this.botIds.clear();
    for (const bot of bots) {
      this.botIds.add(bot.id);
      const out = this.rider(this.outBots.get(bot.id) ?? { ...bot }, this.bots.get(bot.id), bot, t);
      this.outBots.set(bot.id, out); this.result.bots.push(out);
    }
    for (const id of this.outBots.keys()) if (!this.botIds.has(id)) this.outBots.delete(id);
    this.result.traffic.length = 0;
    this.carIds.clear();
    for (const car of traffic) {
      this.carIds.add(car.id);
      const out = copy(this.outCars.get(car.id) ?? { ...car }, car);
      const prev = this.cars.get(car.id);
      if (prev && prev.type === car.type && Math.hypot(car.x - prev.x, (car.y ?? 0) - (prev.y ?? 0), signedTrackDelta(car.s, prev.s)) <= JUMP_DISTANCE && ((prev.wreckedTimer ?? 0) > 0) === ((car.wreckedTimer ?? 0) > 0)) {
        interpolate(out, prev, car, t, carLinear);
        interpolate(out, prev, car, t, carTrack, track);
        interpolate(out, prev, car, t, carAngle, angle);
      }
      this.outCars.set(car.id, out);
      this.result.traffic.push(out);
    }
    for (const id of this.outCars.keys()) if (!this.carIds.has(id)) this.outCars.delete(id);
    return this.result;
  }

  private rider(out: RiderRenderState, prev: RiderRenderState | undefined, current: RiderRenderState, t: number): RiderRenderState {
    copy(out, current);
    if (!prev || prev.id !== current.id || prev.freeRoam !== current.freeRoam || prev.onFoot !== current.onFoot || prev.crashed !== current.crashed) return out;
    const x0 = prev.freeRoam ? prev.worldX ?? prev.x : prev.x;
    const x1 = current.freeRoam ? current.worldX ?? current.x : current.x;
    const s0 = prev.freeRoam ? prev.worldS ?? prev.s : prev.s;
    const s1 = current.freeRoam ? current.worldS ?? current.s : current.s;
    if (Math.hypot(x1 - x0, current.y - prev.y, signedTrackDelta(s1, s0)) > JUMP_DISTANCE) return out;
    interpolate(out, prev, current, t, riderLinear);
    interpolate(out, prev, current, t, riderTrack, track);
    interpolate(out, prev, current, t, riderAngle, angle);
    if (current.attackSide !== 0 && current.attackSide === prev.attackSide && current.attackPhase >= prev.attackPhase) {
      out.attackPhase = linear(prev.attackPhase, current.attackPhase, t);
    }
    if (prev.footSwing !== undefined && current.footSwing && prev.footSwing >= current.footSwing) {
      out.footSwing = linear(prev.footSwing, current.footSwing, t);
    }
    return out;
  }

  reset(): void {
    this.local = undefined; this.foot = undefined; this.bots.clear(); this.cars.clear();
    this.outBots.clear(); this.outCars.clear();
  }
}
