import {
  LANE_CENTERS,
  MAX_LATERAL,
  ROAD_HALF_WIDTH,
  TRACK_LENGTH,
  hash1,
  roadX,
  roadY,
  signedTrackDelta,
  wrapTrackS,
} from './RoadMath';
import { FallenCargo, TrafficCar } from './types';
import {
  BLOCK_SPEC_BY_ID,
  VoxelVehicleImpact,
  VoxelWorld,
  wrapGridZ,
} from './VoxelWorld';
import { hashRoomSeed } from './WeatherSystem';

interface TrafficSlot {
  car: TrafficCar;
  seenStamp: number;
  sLag: number;
  prevS: number;
  hasPrevS: boolean;
  avoidOffset: number;
  voxelHitCooldown: number;
  blockedByVoxel: boolean;
  forcedLaneOffsetTimer: number;
  skillPullTimer: number;
}

export interface TrafficHazardTarget {
  wx: number;
  ws: number;
  isLocal?: boolean;
  speed?: number;
}

export interface TrafficSkillEffect {
  kind: 'launch' | 'pull' | 'freeze' | 'lift';
  force: number;
  lift?: number;
  duration?: number;
  dt?: number;
}

interface CarBodySpec {
  halfW: number;
  halfL: number;
  height: number;
  mass: number;
}

function getCarBodySpec(type: TrafficCar['type']): CarBodySpec {
  switch (type) {
    case 4: // Overloaded cargo truck
      return { halfW: 1.28, halfL: 3.65, height: 2.65, mass: 3.45 };
    case 3: // Police cruiser
      return { halfW: 1.02, halfL: 2.15, height: 1.65, mass: 2.25 };
    case 2: // Pickup
      return { halfW: 1.05, halfL: 2.25, height: 1.75, mass: 2.15 };
    case 1: // Muscle car
      return { halfW: 1.02, halfL: 2.15, height: 1.55, mass: 1.80 };
    default: // Sedan
      return { halfW: 0.98, halfL: 2.05, height: 1.60, mass: 1.70 };
  }
}

export type CarItemEffectKind = 'blast' | 'banana' | 'trap' | 'sniper' | 'police' | 'magnet';

export type TruckBroadcastKey =
  | 'truckBlast'
  | 'truckBanana'
  | 'truckTrap'
  | 'truckPolice'
  | 'truckMagnet';

export interface CarItemEffectResult {
  hit: boolean;
  isTruck: boolean;
  broadcastKey: TruckBroadcastKey | null;
}

// 4 forward lanes (+s) with exact integer divisors of TRACK_LENGTH (2400m):
// Outer lanes (x = ±5.6) are slower heavy freight lanes (18.0 & 21.5 m/s) hosting Chinese overloaded cargo trucks!
// Inner lanes (x = ±1.9) are fast overtaking lanes (30.5 & 26.0 m/s).
const LANE_SPEEDS = [21.5, 30.5, 26.0, 18.0] as const;
const LANE_SLOT_COUNT = [24, 30, 30, 25] as const; // 24*100, 30*80, 30*80, 25*96 = 2400m
const LANE_SPAWN_CHANCE = [0.64, 0.66, 0.68, 0.66] as const;
const POOL_CAPACITY = 44;
const MAX_FALLEN_CARGO = 20;
const VIEW_BEHIND = 44.0;
const VIEW_AHEAD = 315.0;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export class TrafficSystem {
  private readonly freeList: TrafficSlot[] = [];
  private readonly activeSlots: TrafficSlot[] = [];
  private readonly byId = new Map<number, TrafficSlot>();
  private readonly activeCars: TrafficCar[] = [];
  private readonly fallenCargo: FallenCargo[] = [];
  private readonly laneShifts = new Float64Array(4);
  private roomSeed = hashRoomSeed('global');
  private stamp = 0;
  private lastNowSec = 0;
  private lastOnCarHorn?: (car: TrafficCar, distM: number, isLocalHazard: boolean) => void;

  constructor(initialRoom = 'global') {
    this.roomSeed = hashRoomSeed(initialRoom);
    for (let i = 0; i < POOL_CAPACITY; i++) {
      this.freeList.push({
        seenStamp: 0,
        sLag: 0,
        prevS: 0,
        hasPrevS: false,
        avoidOffset: 0,
        voxelHitCooldown: 0,
        blockedByVoxel: false,
        forcedLaneOffsetTimer: 0,
        skillPullTimer: 0,
        car: {
          id: 0,
          lane: 0,
          s: 0,
          x: 0,
          speed: 20,
          type: 0,
          colorIdx: 0,
          bumpOffset: 0,
          bumpVel: 0,
          honked: false,
          nearMissed: false,
          cargoStyle: 0,
          spinTimer: 0,
          slowTimer: 0,
          hitTilt: 0,
          cargoDropped: false,
          y: 0,
          vx: 0,
          vy: 0,
          vs: 0,
          pitch: 0,
          roll: 0,
          yawOffset: 0,
          spinPitch: 0,
          spinRoll: 0,
          spinYaw: 0,
          wreckedTimer: 0,
          frozenTimer: 0,
          hornCooldown: 0,
          hornFlashTimer: 0,
          baseSpeed: 20,
        },
      });
    }
    for (let i = 0; i < MAX_FALLEN_CARGO; i++) {
      this.fallenCargo.push({
        active: false,
        s: 0,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        vs: 0,
        life: 0,
        colorIdx: 0,
      });
    }
  }

  setRoom(room: string): void {
    const nextSeed = hashRoomSeed(room);
    if (nextSeed === this.roomSeed) return;
    this.roomSeed = nextSeed;
    this.reset();
  }

  getRoomSeed(): number {
    return this.roomSeed;
  }

  reset(): void {
    for (let i = this.activeSlots.length - 1; i >= 0; i--) {
      const slot = this.activeSlots[i];
      this.byId.delete(slot.car.id);
      slot.sLag = 0;
      slot.hasPrevS = false;
      slot.avoidOffset = 0;
      slot.voxelHitCooldown = 0;
      slot.blockedByVoxel = false;
      slot.forcedLaneOffsetTimer = 0;
      slot.skillPullTimer = 0;
      this.resetCarPhysicsFields(slot.car, LANE_SPEEDS[slot.car.lane] ?? 20);
      this.freeList.push(slot);
    }
    this.activeSlots.length = 0;
    this.activeCars.length = 0;
    for (let i = 0; i < this.fallenCargo.length; i++) {
      this.fallenCargo[i].active = false;
    }
  }

  getCars(): readonly TrafficCar[] {
    return this.activeCars;
  }

  getFallenCargo(): readonly FallenCargo[] {
    return this.fallenCargo;
  }

  private resetCarPhysicsFields(c: TrafficCar, baseSpeed: number): void {
    c.bumpOffset = 0;
    c.bumpVel = 0;
    c.honked = false;
    c.nearMissed = false;
    c.spinTimer = 0;
    c.slowTimer = 0;
    c.hitTilt = 0;
    c.cargoDropped = false;
    c.y = 0;
    c.vx = 0;
    c.vy = 0;
    c.vs = 0;
    c.pitch = 0;
    c.roll = 0;
    c.yawOffset = 0;
    c.spinPitch = 0;
    c.spinRoll = 0;
    c.spinYaw = 0;
    c.wreckedTimer = 0;
    c.frozenTimer = 0;
    c.hornCooldown = 0;
    c.hornFlashTimer = 0;
    c.baseSpeed = baseSpeed;
  }

  /**
   * Deterministic test/debug helper: positions an active highway car behind `(targetWx, targetWs)`
   * driving straight toward that lane position so pedestrian horn & collision can be reliably exercised.
   */
  spawnHazardCarToward(
    targetWx: number,
    targetWs: number,
    distBehindM = 20,
    speed = 22
  ): TrafficCar | null {
    const wrappedTargetS = wrapTrackS(targetWs);
    const targetLat = targetWx - roadX(wrappedTargetS);
    const desiredLat = clamp(targetLat, -ROAD_HALF_WIDTH + 1.15, ROAD_HALF_WIDTH - 1.15);

    // Pick closest lane to desiredLat
    let lane = 0;
    let bestLaneDist = Infinity;
    for (let l = 0; l < LANE_CENTERS.length; l++) {
      const d = Math.abs(LANE_CENTERS[l] - desiredLat);
      if (d < bestLaneDist) {
        bestLaneDist = d;
        lane = l;
      }
    }

    const laneX = LANE_CENTERS[lane];
    const baseSpeed = LANE_SPEEDS[lane];
    const slotCount = LANE_SLOT_COUNT[lane];
    const nowSec = this.lastNowSec > 0 ? this.lastNowSec : Date.now() * 0.001;
    const cycleSec = TRACK_LENGTH / baseSpeed;
    const phaseSec = ((nowSec % cycleSec) + cycleSec) % cycleSec;
    const shiftS = wrapTrackS(phaseSec * baseSpeed);
    const spawnS = wrapTrackS(wrappedTargetS - clamp(distBehindM, 6, 36));
    const safeSpeed = clamp(speed, 10, 34);

    // Reuse an existing active slot in this lane, or find any spawned slot k in this lane
    let chosenSlot: TrafficSlot | undefined;
    let chosenBaseS = spawnS;
    for (let i = 0; i < this.activeSlots.length; i++) {
      const s = this.activeSlots[i];
      if (s.car.lane === lane) {
        chosenSlot = s;
        const k = Math.floor(s.car.id / 4);
        chosenBaseS = this.getSlotBaseS(lane, k, shiftS);
        break;
      }
    }

    if (!chosenSlot) {
      let chosenK = -1;
      for (let k = 0; k < slotCount; k++) {
        if (this.isSlotSpawned(lane, k)) {
          chosenK = k;
          break;
        }
      }
      if (chosenK < 0) return null;
      const carId = chosenK * 4 + lane;
      chosenBaseS = this.getSlotBaseS(lane, chosenK, shiftS);
      chosenSlot = this.byId.get(carId);
      if (!chosenSlot) {
        chosenSlot = this.acquireSlot(wrappedTargetS);
        if (!chosenSlot) return null;
        chosenSlot.car.id = carId;
        chosenSlot.car.lane = lane;
        chosenSlot.car.type = 0;
        chosenSlot.car.colorIdx = 1;
        chosenSlot.car.cargoStyle = 0;
        this.byId.set(carId, chosenSlot);
        this.activeSlots.push(chosenSlot);
      }
    }

    const c = chosenSlot.car;
    this.resetCarPhysicsFields(c, safeSpeed);
    c.type = c.type === 4 ? 0 : c.type;
    c.s = spawnS;
    c.x = desiredLat;
    c.speed = safeSpeed;
    c.baseSpeed = safeSpeed;

    chosenSlot.sLag = signedTrackDelta(spawnS, chosenBaseS);
    chosenSlot.prevS = spawnS;
    chosenSlot.hasPrevS = true;
    chosenSlot.avoidOffset = desiredLat - laneX;
    chosenSlot.forcedLaneOffsetTimer = 3.0;
    chosenSlot.skillPullTimer = 0;
    chosenSlot.voxelHitCooldown = 0;
    chosenSlot.blockedByVoxel = false;
    chosenSlot.seenStamp = this.stamp;

    if (!this.activeCars.includes(c)) {
      this.activeCars.push(c);
    }
    return c;
  }

  private getSlotBaseS(lane: number, k: number, shiftS: number): number {
    const slotCount = LANE_SLOT_COUNT[lane];
    const slotLen = TRACK_LENGTH / slotCount;
    const hJitter = hash1(Math.imul(k, 3571) ^ Math.imul(lane + 3, 4099) ^ this.roomSeed);
    const jitter = 12.0 + hJitter * (slotLen - 24.0);
    return wrapTrackS(k * slotLen + jitter + shiftS);
  }

  private isSlotSpawned(lane: number, k: number): boolean {
    const hSpawn = hash1(
      Math.imul(k, 7919) ^ Math.imul(lane + 1, 104729) ^ this.roomSeed ^ 0x51f
    );
    return hSpawn < LANE_SPAWN_CHANCE[lane];
  }

  update(
    originS: number,
    nowSec = Date.now() * 0.001,
    dt = 0,
    voxels?: VoxelWorld,
    onVoxelImpact?: (ev: VoxelVehicleImpact) => void,
    pedestrians?: readonly TrafficHazardTarget[],
    onCarHorn?: (car: TrafficCar, distM: number, isLocalHazard: boolean) => void
  ): TrafficCar[] {
    const step = dt > 0.05 ? 0.05 : dt < 0 ? 0 : dt;
    this.stamp++;
    this.activeCars.length = 0;

    const wrappedOrigin = wrapTrackS(originS);
    this.lastNowSec = nowSec;
    this.lastOnCarHorn = onCarHorn;
    const hasVoxels = Boolean(voxels && voxels.getBlockCount() > 0);
    const hasPedestrians = Boolean(pedestrians && pedestrians.length > 0);

    // Precompute precision-safe cyclic lane shifts from shared UTC clock
    for (let lane = 0; lane < 4; lane++) {
      const baseSpeed = LANE_SPEEDS[lane];
      const cycleSec = TRACK_LENGTH / baseSpeed;
      const phaseSec = ((nowSec % cycleSec) + cycleSec) % cycleSec;
      this.laneShifts[lane] = wrapTrackS(phaseSec * baseSpeed);
    }

    for (let lane = 0; lane < 4; lane++) {
      const baseSpeed = LANE_SPEEDS[lane];
      const slotCount = LANE_SLOT_COUNT[lane];
      const laneX = LANE_CENTERS[lane];
      const shiftS = this.laneShifts[lane];

      for (let k = 0; k < slotCount; k++) {
        if (!this.isSlotSpawned(lane, k)) continue;

        const baseCarS = this.getSlotBaseS(lane, k, shiftS);

        const carId = k * 4 + lane;
        let slot = this.byId.get(carId);
        const effectiveS = slot ? wrapTrackS(baseCarS + slot.sLag) : baseCarS;

        const ds = signedTrackDelta(effectiveS, wrappedOrigin);
        if (ds < -VIEW_BEHIND || ds > VIEW_AHEAD) continue;

        // Purely deterministic anti-wall safeguard on outer lane (independent of originS & local reactions!)
        if (!slot && lane === 3 && this.wouldFormFourLaneWallDeterministic(baseCarS)) {
          continue;
        }

        if (!slot) {
          slot = this.acquireSlot(wrappedOrigin);
          if (!slot) continue;

          const hType = hash1(Math.imul(k, 1301) ^ Math.imul(lane + 5, 6133) ^ this.roomSeed);
          let carType: 0 | 1 | 2 | 3 | 4 = 0;
          const isOuterLane = lane === 0 || lane === 3;
          if (isOuterLane && hType < 0.34) {
            // Classic Chinese overloaded cargo truck (~1 in 4-5 overall traffic vehicles!)
            carType = 4;
          } else if (!isOuterLane && hType < 0.13) {
            carType = 3; // police cruiser
          } else if (hType < 0.48) {
            carType = 1; // muscle
          } else if (hType < 0.74) {
            carType = 2; // pickup
          }

          const colorIdx = Math.floor(
            hash1(Math.imul(k, 2029) ^ Math.imul(lane + 7, 997) ^ this.roomSeed) * 8
          );
          const cargoStyle = Math.floor(
            hash1(Math.imul(k, 4999) ^ Math.imul(lane + 11, 353) ^ this.roomSeed) * 3
          );

          slot.sLag = 0;
          slot.prevS = baseCarS;
          slot.hasPrevS = false;
          slot.avoidOffset = 0;
          slot.voxelHitCooldown = 0;
          slot.blockedByVoxel = false;
          slot.forcedLaneOffsetTimer = 0;
          slot.skillPullTimer = 0;
          const c = slot.car;
          c.id = carId;
          c.lane = lane;
          c.s = baseCarS;
          c.x = laneX;
          c.speed = baseSpeed;
          c.type = carType;
          c.colorIdx = colorIdx;
          c.cargoStyle = cargoStyle;
          this.resetCarPhysicsFields(c, baseSpeed);

          // Never spawn a car already intersecting a solid placed barricade
          if (hasVoxels && voxels) {
            const body = getCarBodySpec(carType);
            const blockS = this.findFirstBlockingVoxelS(voxels, baseCarS, laneX, body);
            if (blockS !== null) {
              const clampedS = wrapTrackS(blockS - body.halfL - 0.18);
              slot.sLag = signedTrackDelta(clampedS, baseCarS);
              c.s = clampedS;
              slot.prevS = clampedS;
              slot.blockedByVoxel = true;
              c.speed = 0;
            }
          }

          this.byId.set(carId, slot);
          this.activeSlots.push(slot);
        }

        const c = slot.car;
        const body = getCarBodySpec(c.type);
        const prevS = slot.hasPrevS ? slot.prevS : c.s;
        const cruiseSpeed = c.baseSpeed ?? baseSpeed;
        if (c.baseSpeed === undefined) c.baseSpeed = baseSpeed;

        if (slot.voxelHitCooldown > 0) {
          slot.voxelHitCooldown = Math.max(0, slot.voxelHitCooldown - step);
        }
        if (slot.forcedLaneOffsetTimer > 0) {
          slot.forcedLaneOffsetTimer = Math.max(0, slot.forcedLaneOffsetTimer - step);
        }
        if (slot.skillPullTimer > 0) {
          slot.skillPullTimer = Math.max(0, slot.skillPullTimer - step);
        }
        if ((c.hornCooldown ?? 0) > 0) {
          c.hornCooldown = Math.max(0, (c.hornCooldown ?? 0) - step);
        }
        if ((c.hornFlashTimer ?? 0) > 0) {
          c.hornFlashTimer = Math.max(0, (c.hornFlashTimer ?? 0) - step);
        }

        // Branch 1: 3D Wreck / Launch Tumble Simulation
        if ((c.wreckedTimer ?? 0) > 0) {
          c.wreckedTimer = Math.max(0, (c.wreckedTimer ?? 0) - step);
          c.vy = (c.vy ?? 0) - 26.0 * step;
          c.y = (c.y ?? 0) + c.vy * step;
          c.x = clamp(c.x + (c.vx ?? 0) * step, -MAX_LATERAL - 18.0, MAX_LATERAL + 18.0);
          c.s = wrapTrackS(c.s + (c.vs ?? 0) * step);
          slot.sLag = signedTrackDelta(c.s, baseCarS);

          if ((c.y ?? 0) <= 0) {
            c.y = 0;
            if ((c.vy ?? 0) < -2.2) {
              c.vy = Math.abs(c.vy ?? 0) * 0.38;
              c.vx = (c.vx ?? 0) * 0.72;
              c.vs = (c.vs ?? 0) * 0.72;
              c.spinPitch = (c.spinPitch ?? 0) * 0.65;
              c.spinRoll = (c.spinRoll ?? 0) * 0.65;
              c.spinYaw = (c.spinYaw ?? 0) * 0.65;
            } else {
              c.vy = 0;
              const groundFric = Math.exp(-4.2 * step);
              c.vx = (c.vx ?? 0) * groundFric;
              c.vs = (c.vs ?? 0) * groundFric;
              const spinDamp = Math.exp(-5.0 * step);
              c.spinPitch = (c.spinPitch ?? 0) * spinDamp;
              c.spinRoll = (c.spinRoll ?? 0) * spinDamp;
              c.spinYaw = (c.spinYaw ?? 0) * spinDamp;
            }
          }

          c.pitch = (c.pitch ?? 0) + (c.spinPitch ?? 0) * step;
          c.roll = (c.roll ?? 0) + (c.spinRoll ?? 0) * step;
          c.yawOffset = (c.yawOffset ?? 0) + (c.spinYaw ?? 0) * step;
          c.speed = Math.hypot(c.vx ?? 0, c.vs ?? 0);

          // Cleanly recycle wrecked car far ahead on the highway once timer expires
          if ((c.wreckedTimer ?? 0) <= 0) {
            const respawnS = wrapTrackS(wrappedOrigin + 265 + (c.id % 5) * 8);
            this.resetCarPhysicsFields(c, baseSpeed);
            c.x = laneX;
            c.s = respawnS;
            c.speed = baseSpeed;
            slot.sLag = signedTrackDelta(respawnS, baseCarS);
            slot.prevS = respawnS;
            slot.avoidOffset = 0;
            slot.blockedByVoxel = false;
            slot.forcedLaneOffsetTimer = 0;
            slot.skillPullTimer = 0;
          }

          slot.prevS = c.s;
          slot.hasPrevS = true;
          slot.seenStamp = this.stamp;
          this.activeCars.push(c);
          continue;
        }

        // Branch 2: Frozen / Electric Snared State
        if ((c.frozenTimer ?? 0) > 0) {
          c.frozenTimer = Math.max(0, (c.frozenTimer ?? 0) - step);
          c.speed = Math.max(0, c.speed - 48.0 * step);
          c.s = wrapTrackS(prevS + c.speed * step);
          slot.sLag = signedTrackDelta(c.s, baseCarS);

          if ((c.y ?? 0) > 0 || (c.vy ?? 0) !== 0) {
            c.vy = (c.vy ?? 0) - 26.0 * step;
            c.y = (c.y ?? 0) + c.vy * step;
            if (c.y <= 0) {
              c.y = 0;
              c.vy = 0;
            }
          }

          const angleDecay = Math.exp(-5.0 * step);
          if (c.pitch) c.pitch *= angleDecay;
          if (c.roll) c.roll *= angleDecay;
          if (c.yawOffset) c.yawOffset *= angleDecay;

          slot.prevS = c.s;
          slot.hasPrevS = true;
          slot.seenStamp = this.stamp;
          this.activeCars.push(c);
          continue;
        }

        // Branch 3: Active Gravity Pull (Gravity Singularity hover & inward drift)
        if (slot.skillPullTimer > 0) {
          const pullDamp = Math.exp(-2.8 * step);
          c.vx = (c.vx ?? 0) * pullDamp;
          c.vs = (c.vs ?? 0) * pullDamp;
          c.x = clamp(c.x + (c.vx ?? 0) * step, -MAX_LATERAL - 14.0, MAX_LATERAL + 14.0);
          c.s = wrapTrackS(c.s + (c.vs ?? 0) * step);
          slot.sLag = signedTrackDelta(c.s, baseCarS);
          c.vy = (c.vy ?? 0) - 8.5 * step;
          c.y = Math.max(0, (c.y ?? 0) + c.vy * step);
          if (c.y === 0 && (c.vy ?? 0) < 0) c.vy = 0;
          c.speed = Math.hypot(c.vx ?? 0, c.vs ?? 0);

          slot.prevS = c.s;
          slot.hasPrevS = true;
          slot.seenStamp = this.stamp;
          this.activeCars.push(c);
          continue;
        }

        // Branch 4: Normal Driving + Natural Lift Recovery + Pedestrian Caution AI
        // Tick item reaction timers (spinout, tire blowout slowdown, tilt)
        if (c.spinTimer && c.spinTimer > 0) {
          c.spinTimer = Math.max(0, c.spinTimer - step);
        }
        if (c.slowTimer && c.slowTimer > 0) {
          c.slowTimer = Math.max(0, c.slowTimer - step);
        }

        // Vertical lift / bounce settling (e.g. after Worldroot Bloom lift or Singularity release)
        const isAirborneLift = (c.y ?? 0) > 0.002 || (c.vy ?? 0) > 0.01;
        if (isAirborneLift) {
          c.vy = (c.vy ?? 0) - 26.0 * step;
          c.y = (c.y ?? 0) + c.vy * step;
          if ((c.vx ?? 0) !== 0) {
            c.x = clamp(c.x + (c.vx ?? 0) * step, -MAX_LATERAL - 10.0, MAX_LATERAL + 10.0);
            c.vx = (c.vx ?? 0) * Math.exp(-2.2 * step);
          }
          if ((c.y ?? 0) <= 0) {
            c.y = 0;
            if ((c.vy ?? 0) < -2.5) {
              c.vy = Math.abs(c.vy ?? 0) * 0.28;
            } else {
              c.vy = 0;
            }
          }
        } else {
          c.y = 0;
          c.vy = 0;
          if ((c.vx ?? 0) !== 0) {
            c.vx = (c.vx ?? 0) * Math.exp(-6.0 * step);
            if (Math.abs(c.vx) < 0.02) c.vx = 0;
          }
        }

        // Smoothly right tumble angles back to 0 when upright driving
        const uprightDecay = Math.exp(-4.5 * step);
        if (c.pitch) {
          c.pitch *= uprightDecay;
          if (Math.abs(c.pitch) < 0.002) c.pitch = 0;
        }
        if (c.roll) {
          c.roll *= uprightDecay;
          if (Math.abs(c.roll) < 0.002) c.roll = 0;
        }
        if (c.yawOffset) {
          c.yawOffset *= uprightDecay;
          if (Math.abs(c.yawOffset) < 0.002) c.yawOffset = 0;
        }

        // Pedestrian & slow-rider horn + realistic caution braking AI
        let cautionTargetSpeed = cruiseSpeed;
        if (hasPedestrians && pedestrians && !slot.blockedByVoxel && c.speed > 2.5) {
          const curCarLat = c.x + c.bumpOffset;
          const hornLatLimit = Math.max(2.6, body.halfW + 1.35);
          for (let pIdx = 0; pIdx < pedestrians.length; pIdx++) {
            const p = pedestrians[pIdx];
            const aheadDs = signedTrackDelta(p.ws, c.s);
            if (aheadDs < body.halfL * 0.3 || aheadDs > 26.0) continue;
            // Ignore riders cruising faster than this car
            if (p.speed !== undefined && p.speed > c.speed + 2.0) continue;
            const pLat = p.wx - roadX(p.ws);
            const latDiff = Math.abs(pLat - curCarLat);
            if (latDiff >= hornLatLimit) continue;

            const distM = Math.hypot(pLat - curCarLat, aheadDs);
            if ((c.hornCooldown ?? 0) <= 0) {
              c.hornCooldown = 2.4;
              c.hornFlashTimer = 0.45;
              c.honked = true;
              onCarHorn?.(c, distM, Boolean(p.isLocal));
            }

            // Realistic reaction braking: slows somewhat as it closes in,
            // while remaining fast enough (>= ~54% cruiseSpeed) to hit if pedestrian doesn't dodge
            if (aheadDs < 18.0) {
              const brakeT = clamp((18.0 - aheadDs) / 14.0, 0, 1);
              const slowed = Math.max(cruiseSpeed * 0.54, cruiseSpeed * (1.0 - brakeT * 0.42));
              if (slowed < cautionTargetSpeed) {
                cautionTargetSpeed = slowed;
              }
            }
          }
        }

        let targetSpeed = cautionTargetSpeed;
        if (slot.blockedByVoxel) {
          targetSpeed = 0;
        } else if (c.slowTimer && c.slowTimer > 0) {
          targetSpeed = Math.min(targetSpeed, cruiseSpeed * 0.52);
        }

        if (slot.blockedByVoxel) {
          slot.sLag -= baseSpeed * step;
          c.speed = 0;
        } else {
          if (c.speed > targetSpeed) {
            c.speed = Math.max(targetSpeed, c.speed - 24.0 * step);
          } else if (c.speed < targetSpeed) {
            c.speed = Math.min(targetSpeed, c.speed + 12.5 * step);
          }
          slot.sLag += (c.speed - baseSpeed) * step;
          // Gently close small negative lag only when cruising unobstructed at baseSpeed
          if (
            c.speed >= baseSpeed - 0.1 &&
            cautionTargetSpeed >= baseSpeed - 0.1 &&
            slot.forcedLaneOffsetTimer <= 0 &&
            slot.sLag < 0 &&
            slot.sLag > -18.0
          ) {
            slot.sLag = Math.min(0, slot.sLag + 2.5 * step);
          }
        }

        if (c.hitTilt && Math.abs(c.hitTilt) > 0.001) {
          c.hitTilt *= Math.exp(-2.8 * step);
          if (Math.abs(c.hitTilt) < 0.002) c.hitTilt = 0;
        }

        // Update spring-damper bump sway
        if (c.bumpOffset !== 0 || c.bumpVel !== 0) {
          const springAcc = -24.0 * c.bumpOffset - 7.0 * c.bumpVel;
          c.bumpVel += springAcc * step;
          c.bumpOffset = clamp(c.bumpOffset + c.bumpVel * step, -1.5, 1.5);
          if (Math.abs(c.bumpOffset) < 0.002 && Math.abs(c.bumpVel) < 0.01) {
            c.bumpOffset = 0;
            c.bumpVel = 0;
          }
        }

        // Proactive lateral swerve around tough single-lane voxel roadblocks ahead
        let targetAvoid = slot.forcedLaneOffsetTimer > 0 ? slot.avoidOffset : 0;
        if (slot.forcedLaneOffsetTimer <= 0 && hasVoxels && voxels) {
          const curSForLook = wrapTrackS(baseCarS + slot.sLag);
          const curLat = laneX + slot.avoidOffset;
          if (this.hasToughBlockAhead(voxels, curSForLook, curLat, body, baseSpeed)) {
            targetAvoid = this.chooseAvoidOffset(voxels, curSForLook, lane, laneX, body, baseSpeed);
          }
        }
        if (slot.forcedLaneOffsetTimer <= 0) {
          const avoidMaxStep = 5.8 * step;
          const avoidDiff = targetAvoid - slot.avoidOffset;
          if (Math.abs(avoidDiff) <= avoidMaxStep) {
            slot.avoidOffset = targetAvoid;
          } else {
            slot.avoidOffset += Math.sign(avoidDiff) * avoidMaxStep;
          }
        }

        const candS = wrapTrackS(baseCarS + slot.sLag);
        const maxLat = ROAD_HALF_WIDTH - body.halfW - 0.25;
        if (!isAirborneLift) {
          const desiredX = clamp(laneX + slot.avoidOffset, -maxLat, maxLat);
          // Smoothly steer back toward lane if previously displaced laterally by lift/pull
          const latDelta = desiredX - c.x;
          const maxLatStep = 7.5 * step;
          if (Math.abs(latDelta) <= maxLatStep) {
            c.x = desiredX;
          } else {
            c.x += Math.sign(latDelta) * maxLatStep;
          }
        }
        c.s = candS;

        // Swept voxel collision + material-based destruction (ZERO clipping!)
        if (hasVoxels && voxels && (c.y ?? 0) < 2.2) {
          this.resolveCarVoxels(
            slot,
            prevS,
            baseCarS,
            baseSpeed,
            body,
            step,
            voxels,
            onVoxelImpact
          );
        } else {
          slot.blockedByVoxel = false;
        }

        slot.prevS = c.s;
        slot.hasPrevS = true;
        slot.seenStamp = this.stamp;
        this.activeCars.push(c);
      }
    }

    // Prevent trailing cars from ghosting through stopped, frozen, or wrecked cars ahead (with natural braking & horns!)
    this.resolveStoppedTrafficQueue(step, onCarHorn);

    // Recycle cars outside the active window back to the free pool (zero allocations)
    for (let i = this.activeSlots.length - 1; i >= 0; i--) {
      const slot = this.activeSlots[i];
      if (slot.seenStamp !== this.stamp) {
        this.byId.delete(slot.car.id);
        this.freeList.push(slot);
        const last = this.activeSlots.pop()!;
        if (i < this.activeSlots.length) {
          this.activeSlots[i] = last;
        }
      }
    }

    // Update tumbling fallen cargo debris crates
    for (let i = 0; i < this.fallenCargo.length; i++) {
      const f = this.fallenCargo[i];
      if (!f.active) continue;
      f.life -= step;
      if (f.life <= 0 || signedTrackDelta(f.s, wrappedOrigin) < -45) {
        f.active = false;
        continue;
      }
      f.s = wrapTrackS(f.s + f.vs * step);
      f.x = clamp(f.x + f.vx * step, -MAX_LATERAL + 0.6, MAX_LATERAL - 0.6);
      f.y += f.vy * step;
      f.vy -= 18.0 * step;
      if (f.y < 0.34) {
        f.y = 0.34;
        f.vy = Math.abs(f.vy) > 2.2 ? -f.vy * 0.42 : 0;
        f.vx *= Math.exp(-3.5 * step);
        f.vs *= Math.exp(-2.6 * step);
      }
    }

    return this.activeCars;
  }

  /**
   * Applies a physical skill effect (`launch`, `pull`, `freeze`, `lift`) to all active highway cars
   * within `radius` meters of world Euclidean position `(cx, cs)`. Returns number of cars affected.
   */
  applySkillToCarsInRadius(
    cx: number,
    cs: number,
    radius: number,
    effect: TrafficSkillEffect
  ): number {
    if (!Number.isFinite(cx) || !Number.isFinite(cs) || radius <= 0) return 0;
    let affected = 0;
    for (let i = 0; i < this.activeSlots.length; i++) {
      const slot = this.activeSlots[i];
      const c = slot.car;
      const body = getCarBodySpec(c.type);
      const carWx = roadX(c.s) + c.x + c.bumpOffset;
      const dx = carWx - cx;
      const ds = signedTrackDelta(c.s, cs);
      const effectiveR = radius + Math.max(body.halfW, body.halfL * 0.65);
      const distSq = dx * dx + ds * ds;
      if (distSq > effectiveR * effectiveR) continue;
      const dist = Math.sqrt(distSq);
      this.applySkillEffectToSlot(slot, dx, ds, dist, effectiveR, effect);
      affected++;
    }
    return affected;
  }

  /**
   * Applies a physical skill effect (`launch`, `pull`, `freeze`, `lift`) to all active highway cars
   * intersecting a world-space beam from `(ox, os)` along `(dirX, dirS)` with `length` and `halfWidth`.
   * Returns number of cars affected.
   */
  applySkillToCarsAlongBeam(
    ox: number,
    os: number,
    dirX: number,
    dirS: number,
    length: number,
    halfWidth: number,
    effect: TrafficSkillEffect
  ): number {
    if (!Number.isFinite(ox) || !Number.isFinite(os) || length <= 0 || halfWidth <= 0) return 0;
    const dLen = Math.hypot(dirX, dirS);
    if (dLen < 1e-5) return 0;
    const ndx = dirX / dLen;
    const nds = dirS / dLen;
    // Perpendicular right unit vector to beam direction
    const px = -nds;
    const ps = ndx;

    let affected = 0;
    for (let i = 0; i < this.activeSlots.length; i++) {
      const slot = this.activeSlots[i];
      const c = slot.car;
      const body = getCarBodySpec(c.type);
      const carWx = roadX(c.s) + c.x + c.bumpOffset;
      const relX = carWx - ox;
      const relS = signedTrackDelta(c.s, os);
      const proj = relX * ndx + relS * nds;
      if (proj < -body.halfL || proj > length + body.halfL) continue;
      const signedPerp = relX * px + relS * ps;
      const absPerp = Math.abs(signedPerp);
      const effHalfW = halfWidth + body.halfW;
      if (absPerp > effHalfW) continue;

      // Push outward laterally from beam axis + slightly forward along beam
      const sideSign = signedPerp >= 0 ? 1 : -1;
      const pushX = px * sideSign * 0.78 + ndx * 0.62;
      const pushS = ps * sideSign * 0.78 + nds * 0.62;
      this.applySkillEffectToSlot(slot, pushX, pushS, absPerp, effHalfW, effect);
      affected++;
    }
    return affected;
  }

  private applySkillEffectToSlot(
    slot: TrafficSlot,
    dx: number,
    ds: number,
    dist: number,
    maxDist: number,
    effect: TrafficSkillEffect
  ): void {
    const c = slot.car;
    const massScale = c.type === 4 ? 0.62 : 1.0;
    const falloff = clamp(1.0 - dist / (maxDist + 1e-4), 0.38, 1.0);
    const len = Math.hypot(dx, ds);
    const ux = len > 0.05 ? dx / len : c.x >= 0 ? 1 : -1;
    const us = len > 0.05 ? ds / len : 0.35;

    switch (effect.kind) {
      case 'launch': {
        const force = Math.max(7.0, effect.force) * falloff * massScale;
        const lift = Math.max(6.5, effect.lift ?? effect.force * 0.55) * (0.65 + 0.35 * falloff) * massScale;
        c.vx = clamp((c.vx ?? 0) + ux * force, -34, 34);
        c.vs = clamp((c.vs ?? c.speed * 0.35) + us * force, -34, 38);
        c.vy = Math.max(c.vy ?? 0, clamp(lift, 6.2, 22.0));
        c.y = Math.max(c.y ?? 0, 0.14);

        const spinSign = ux >= 0 ? 1 : -1;
        c.spinPitch = clamp((c.spinPitch ?? 0) + (2.6 + (c.id % 3) * 0.9) * massScale * (us >= 0 ? -1 : 1), -10, 10);
        c.spinRoll = clamp((c.spinRoll ?? 0) + spinSign * (3.2 + (c.id % 4) * 0.85) * massScale, -12, 12);
        c.spinYaw = clamp((c.spinYaw ?? 0) + spinSign * (2.0 + (c.id % 3) * 0.7) * massScale, -10, 10);

        c.wreckedTimer = Math.max(c.wreckedTimer ?? 0, effect.duration ?? 3.5);
        c.frozenTimer = 0;
        slot.skillPullTimer = 0;
        slot.blockedByVoxel = false;
        slot.forcedLaneOffsetTimer = 0;

        if (c.type === 4 && !c.cargoDropped) {
          c.cargoDropped = true;
          this.scatterCargo(c.s, c.x + c.bumpOffset, Math.max(c.speed, 12), c.cargoStyle ?? 0);
        }

        if ((c.hornCooldown ?? 0) <= 0.4) {
          c.hornCooldown = 2.0;
          c.hornFlashTimer = 0.55;
          c.honked = true;
          this.lastOnCarHorn?.(c, dist, false);
        }
        break;
      }

      case 'pull': {
        const dtStep = clamp(effect.dt ?? 0.016, 0.004, 0.05);
        const pullForce = Math.max(6.0, effect.force) * massScale;
        // Pull smoothly inward toward center while orbiting slightly so cars swirl into singularity
        if (dist > 1.6) {
          const inX = -ux;
          const inS = -us;
          const swirlX = -inS * 0.25;
          const swirlS = inX * 0.25;
          c.vx = clamp((c.vx ?? 0) + (inX + swirlX) * pullForce * dtStep * 2.4, -22, 22);
          c.vs = clamp((c.vs ?? 0) + (inS + swirlS) * pullForce * dtStep * 2.4, -22, 22);
        } else {
          c.vx = (c.vx ?? 0) * 0.82;
          c.vs = (c.vs ?? 0) * 0.82;
        }
        const targetHover = clamp((effect.lift ?? 2.4) * massScale * (0.4 + 0.6 * falloff), 0.45, 4.5);
        c.vy = clamp((targetHover - (c.y ?? 0)) * 5.2, -4.0, 10.5);
        c.y = Math.max(c.y ?? 0, 0.08);
        c.pitch = clamp((c.pitch ?? 0) + (us * 0.55 - (c.pitch ?? 0)) * dtStep * 4.0, -0.7, 0.7);
        c.roll = clamp((c.roll ?? 0) + (-ux * 0.65 - (c.roll ?? 0)) * dtStep * 4.0, -0.7, 0.7);
        c.yawOffset = (c.yawOffset ?? 0) + 1.8 * massScale * dtStep;
        slot.skillPullTimer = Math.max(slot.skillPullTimer, 0.24);
        slot.blockedByVoxel = false;
        c.frozenTimer = 0;

        if ((c.hornCooldown ?? 0) <= 0) {
          c.hornCooldown = 2.4;
          c.hornFlashTimer = 0.45;
          c.honked = true;
          this.lastOnCarHorn?.(c, dist, false);
        }
        break;
      }

      case 'freeze': {
        const freezeDur = effect.duration ?? 3.0;
        c.frozenTimer = Math.max(c.frozenTimer ?? 0, freezeDur);
        c.speed *= 0.25;
        c.vx = (c.vx ?? 0) * 0.2;
        c.vs = (c.vs ?? 0) * 0.2;
        slot.skillPullTimer = 0;
        if ((c.hornCooldown ?? 0) <= 0) {
          c.hornCooldown = 2.4;
          c.hornFlashTimer = 0.45;
          c.honked = true;
          this.lastOnCarHorn?.(c, dist, false);
        }
        break;
      }

      case 'lift': {
        const liftVy = clamp((effect.lift ?? effect.force ?? 11.0) * massScale * (0.7 + 0.3 * falloff), 5.5, 16.5);
        c.vy = Math.max(c.vy ?? 0, liftVy);
        c.y = Math.max(c.y ?? 0, 0.14);
        c.vx = clamp((c.vx ?? 0) + ux * Math.max(3.0, effect.force * 0.28) * massScale, -12, 12);
        c.pitch = clamp((c.pitch ?? 0) + 0.26 * massScale, -0.6, 0.6);
        c.roll = clamp((c.roll ?? 0) + (ux >= 0 ? -0.24 : 0.24) * massScale, -0.6, 0.6);
        c.slowTimer = Math.max(c.slowTimer ?? 0, effect.duration ?? 1.8);
        slot.blockedByVoxel = false;
        if ((c.hornCooldown ?? 0) <= 0) {
          c.hornCooldown = 2.4;
          c.hornFlashTimer = 0.45;
          c.honked = true;
          this.lastOnCarHorn?.(c, dist, false);
        }
        break;
      }
    }
  }

  bumpCar(carId: number, dirX: number): void {
    const slot = this.byId.get(carId);
    if (!slot) return;
    const sign = dirX === 0 ? 1 : dirX > 0 ? 1 : -1;
    slot.car.bumpVel = clamp(slot.car.bumpVel + sign * 4.5, -9.0, 9.0);
  }

  applyItemEffectToCar(
    carId: number,
    kind: CarItemEffectKind,
    dirX: number
  ): CarItemEffectResult {
    const slot = this.byId.get(carId);
    if (!slot) {
      return { hit: false, isTruck: false, broadcastKey: null };
    }

    const c = slot.car;
    const isTruck = c.type === 4;
    const sign = dirX === 0 ? (c.x >= 0 ? -1 : 1) : dirX > 0 ? 1 : -1;

    switch (kind) {
      case 'blast':
        c.hitTilt = sign * 0.46;
        c.slowTimer = Math.max(c.slowTimer ?? 0, 4.0);
        c.bumpVel = clamp(c.bumpVel + sign * 7.0, -10, 10);
        if (isTruck) {
          c.cargoDropped = true;
          this.scatterCargo(c.s, c.x + c.bumpOffset, c.speed, c.cargoStyle ?? 0);
          return {
            hit: true,
            isTruck: true,
            broadcastKey: 'truckBlast',
          };
        }
        return { hit: true, isTruck: false, broadcastKey: null };

      case 'banana':
        c.spinTimer = Math.max(c.spinTimer ?? 0, 2.4);
        c.slowTimer = Math.max(c.slowTimer ?? 0, 3.0);
        c.bumpVel = clamp(c.bumpVel + sign * 5.5, -10, 10);
        return {
          hit: true,
          isTruck,
          broadcastKey: isTruck ? 'truckBanana' : null,
        };

      case 'trap':
      case 'sniper':
        c.slowTimer = Math.max(c.slowTimer ?? 0, 4.5);
        c.hitTilt = sign * 0.28;
        c.bumpVel = clamp(c.bumpVel + sign * 5.0, -9, 9);
        return {
          hit: true,
          isTruck,
          broadcastKey: isTruck ? 'truckTrap' : null,
        };

      case 'police':
        c.slowTimer = Math.max(c.slowTimer ?? 0, 3.5);
        c.bumpVel = clamp(c.bumpVel + sign * 2.5, -8, 8);
        return {
          hit: true,
          isTruck,
          broadcastKey: isTruck ? 'truckPolice' : null,
        };

      case 'magnet':
        c.bumpVel = clamp(c.bumpVel + sign * 4.8, -8, 8);
        return { hit: true, isTruck, broadcastKey: null };
    }
  }

  private scatterCargo(s: number, x: number, carSpeed: number, cargoStyle: number): void {
    let spawned = 0;
    for (let i = 0; i < this.fallenCargo.length && spawned < 6; i++) {
      const f = this.fallenCargo[i];
      if (!f.active) {
        this.initFallenCargo(f, s, x, carSpeed, cargoStyle, spawned);
        spawned++;
      }
    }
    // Overwrite oldest if pool full
    for (let i = 0; spawned < 6 && i < this.fallenCargo.length; i++, spawned++) {
      this.initFallenCargo(this.fallenCargo[i], s, x, carSpeed, cargoStyle, spawned);
    }
  }

  private initFallenCargo(
    f: FallenCargo,
    s: number,
    x: number,
    carSpeed: number,
    cargoStyle: number,
    idx: number
  ): void {
    const spreadSide = idx % 2 === 0 ? -1 : 1;
    f.active = true;
    f.s = wrapTrackS(s - 1.5 - idx * 1.15);
    f.x = clamp(x + spreadSide * (0.6 + (idx % 3) * 0.45), -MAX_LATERAL + 1, MAX_LATERAL - 1);
    f.y = 2.0 + (idx % 3) * 0.4;
    f.vx = spreadSide * (2.6 + (idx % 3) * 1.6);
    f.vy = 4.5 + (idx % 3) * 1.8;
    f.vs = Math.max(4, carSpeed * 0.55 - idx * 1.4);
    f.life = 7.0;
    f.colorIdx = (cargoStyle * 2 + idx) % 6;
  }

  private wouldFormFourLaneWallDeterministic(carS: number): boolean {
    let lanesBlocked = 0;
    for (let lane = 0; lane < 3; lane++) {
      const slotCount = LANE_SLOT_COUNT[lane];
      const slotLen = TRACK_LENGTH / slotCount;
      const shiftS = this.laneShifts[lane];
      const localPos = wrapTrackS(carS - shiftS);
      const centerK = Math.floor(localPos / slotLen) % slotCount;
      for (let d = -1; d <= 1; d++) {
        const k = (centerK + d + slotCount) % slotCount;
        if (!this.isSlotSpawned(lane, k)) continue;
        const otherS = this.getSlotBaseS(lane, k, shiftS);
        if (Math.abs(signedTrackDelta(otherS, carS)) < 10.0) {
          lanesBlocked |= 1 << lane;
          break;
        }
      }
    }
    return (lanesBlocked & 0b0111) === 0b0111;
  }

  private acquireSlot(wrappedOrigin: number): TrafficSlot | undefined {
    const free = this.freeList.pop();
    if (free) return free;

    let worstIdx = -1;
    let worstDist = -1;
    for (let i = 0; i < this.activeSlots.length; i++) {
      const slot = this.activeSlots[i];
      if (slot.seenStamp === this.stamp) continue;
      const d = Math.abs(signedTrackDelta(slot.car.s, wrappedOrigin));
      if (d > worstDist) {
        worstDist = d;
        worstIdx = i;
      }
    }
    if (worstIdx >= 0) {
      const slot = this.activeSlots[worstIdx];
      this.byId.delete(slot.car.id);
      const last = this.activeSlots.pop()!;
      if (worstIdx < this.activeSlots.length) {
        this.activeSlots[worstIdx] = last;
      }
      return slot;
    }
    return undefined;
  }

  private findFirstBlockingVoxelS(
    voxels: VoxelWorld,
    carS: number,
    carLat: number,
    body: CarBodySpec
  ): number | null {
    if (!voxels.hasBlocksInTrackRange(carS - body.halfL - 1, carS + body.halfL + 1)) {
      return null;
    }
    const ws = wrapTrackS(carS);
    const wx = roadX(ws) + carLat;
    const roadBase = roadY(ws);
    const minX = Math.floor(wx - body.halfW + 0.02);
    const maxX = Math.floor(wx + body.halfW - 0.02);
    const minS = Math.floor(ws - body.halfL + 0.02);
    const maxS = Math.floor(ws + body.halfL - 0.02);
    const minY = Math.floor(roadBase + 0.08);
    const maxY = Math.floor(roadBase + body.height);

    let earliestDelta = Infinity;
    let earliestS: number | null = null;
    for (let gx = minX; gx <= maxX; gx++) {
      for (let gs = minS; gs <= maxS; gs++) {
        const wgz = wrapGridZ(gs);
        for (let gy = minY; gy <= maxY; gy++) {
          const bt = voxels.getBlock(gx, gy, wgz);
          if (bt === null || BLOCK_SPEC_BY_ID[bt].isRamp) continue;
          if (gy + 1 <= roadBase + 0.14) continue;
          const delta = signedTrackDelta(wgz, ws);
          if (delta < earliestDelta) {
            earliestDelta = delta;
            earliestS = wgz;
          }
        }
      }
    }
    return earliestS;
  }

  private hasToughBlockAhead(
    voxels: VoxelWorld,
    carS: number,
    carLat: number,
    body: CarBodySpec,
    baseSpeed: number
  ): boolean {
    if (!voxels.hasBlocksInTrackRange(carS + body.halfL, carS + body.halfL + 18)) {
      return false;
    }
    // Only proactively swerve around tough structural materials (brick, stone, log, wood);
    // fragile glass / leaves / neon get smashed straight through!
    const smashThreshold = body.mass * baseSpeed * 0.65;
    for (let dist = body.halfL + 1.2; dist <= body.halfL + 16.5; dist += 1.6) {
      const probeS = wrapTrackS(carS + dist);
      const wx = roadX(probeS) + carLat;
      const roadBase = roadY(probeS);
      const minX = Math.floor(wx - body.halfW);
      const maxX = Math.floor(wx + body.halfW);
      const wgz = wrapGridZ(Math.floor(probeS));
      const minY = Math.floor(roadBase + 0.12);
      const maxY = Math.floor(roadBase + body.height);
      for (let gx = minX; gx <= maxX; gx++) {
        for (let gy = minY; gy <= maxY; gy++) {
          const bt = voxels.getBlock(gx, gy, wgz);
          if (bt === null) continue;
          const spec = BLOCK_SPEC_BY_ID[bt];
          if (spec.isRamp || spec.brittle) continue;
          if (spec.maxHp > smashThreshold) return true;
        }
      }
    }
    return false;
  }

  private chooseAvoidOffset(
    voxels: VoxelWorld,
    carS: number,
    lane: number,
    laneX: number,
    body: CarBodySpec,
    baseSpeed: number
  ): number {
    const candidates = lane === 0 ? [1, 2] : lane === 3 ? [2, 1] : [lane - 1, lane + 1];
    for (let i = 0; i < candidates.length; i++) {
      const altLane = candidates[i];
      if (altLane < 0 || altLane >= LANE_CENTERS.length) continue;
      const altX = LANE_CENTERS[altLane];
      if (
        !this.hasToughBlockAhead(voxels, carS, altX, body, baseSpeed) &&
        this.findFirstBlockingVoxelS(voxels, carS, altX, body) === null
      ) {
        return altX - laneX;
      }
    }
    return 0;
  }

  private resolveCarVoxels(
    slot: TrafficSlot,
    prevS: number,
    baseCarS: number,
    baseSpeed: number,
    body: CarBodySpec,
    step: number,
    voxels: VoxelWorld,
    onVoxelImpact?: (ev: VoxelVehicleImpact) => void
  ): void {
    const c = slot.car;
    const carLat = c.x + c.bumpOffset;

    // If previously halted by a solid wall, check whether the wall ahead is still standing
    if (slot.blockedByVoxel) {
      const probeS = wrapTrackS(prevS + Math.max(0.35, baseSpeed * step));
      const stillBlockedS = this.findFirstBlockingVoxelS(voxels, probeS, carLat, body);
      if (stillBlockedS !== null) {
        // Stay cleanly clamped in front of the wall without creeping through
        const clampedS = wrapTrackS(stillBlockedS - body.halfL - 0.14);
        const backDelta = signedTrackDelta(clampedS, prevS);
        c.s = backDelta < 0 ? clampedS : prevS;
        slot.sLag = signedTrackDelta(c.s, baseCarS);
        c.speed = 0;
        return;
      }
      // Wall ahead was cleared or car swerved around it — resume driving!
      slot.blockedByVoxel = false;
      c.slowTimer = Math.max(c.slowTimer ?? 0, 0.8);
      c.speed = baseSpeed * 0.55;
      c.s = wrapTrackS(prevS + c.speed * step);
      slot.sLag = signedTrackDelta(c.s, baseCarS);
    }

    const totalDs = signedTrackDelta(c.s, prevS);
    if (totalDs <= 0.001) {
      // Static overlap guard (e.g. player placed a block right in front of / onto a car)
      const overlapS = this.findFirstBlockingVoxelS(voxels, c.s, carLat, body);
      if (overlapS !== null) {
        c.s = wrapTrackS(overlapS - body.halfL - 0.14);
        slot.sLag = signedTrackDelta(c.s, baseCarS);
        c.speed = 0;
        slot.blockedByVoxel = true;
      }
      return;
    }

    if (!voxels.hasBlocksInTrackRange(prevS - body.halfL - 1, prevS + totalDs + body.halfL + 1)) {
      return;
    }

    const subSteps = Math.max(1, Math.min(12, Math.ceil(totalDs / 0.62)));
    const impactSpeed = Math.max(c.speed, totalDs / Math.max(step, 0.016));
    const impactForce = body.mass * impactSpeed;

    let stepPrevS = prevS;
    for (let sub = 1; sub <= subSteps; sub++) {
      const curS = wrapTrackS(prevS + (totalDs * sub) / subSteps);
      const wx = roadX(curS) + carLat;
      const roadBase = roadY(curS);

      const minX = Math.floor(wx - body.halfW + 0.02);
      const maxX = Math.floor(wx + body.halfW - 0.02);
      const minS = Math.floor(curS - body.halfL + 0.02);
      const maxS = Math.floor(curS + body.halfL - 0.02);
      const minY = Math.floor(roadBase + 0.08);
      const maxY = Math.floor(roadBase + body.height);

      let hitAny = false;
      let survivedAny = false;
      let destroyedAny = false;
      let minSurvivingS = Infinity;
      let minSurvivingWgz = 0;
      let minRetention = 1.0;
      let toughestBrokenHp = 0;

      for (let gx = minX; gx <= maxX; gx++) {
        for (let gs = minS; gs <= maxS; gs++) {
          const wgz = wrapGridZ(gs);
          for (let gy = minY; gy <= maxY; gy++) {
            const bt = voxels.getBlock(gx, gy, wgz);
            if (bt === null) continue;
            const spec = BLOCK_SPEC_BY_ID[bt];
            if (spec.isRamp) continue;
            if (gy + 1 <= roadBase + 0.14) continue;

            hitAny = true;
            if (slot.voxelHitCooldown <= 0) {
              const res = voxels.damageBlock(gx, gy, wgz, impactForce);
              onVoxelImpact?.({
                gx,
                gy,
                gz: wgz,
                type: bt,
                destroyed: res.destroyed,
                remainingHp: res.remainingHp,
                maxHp: res.maxHp,
                impactForce,
                source: 'traffic',
                vehicleSpeed: impactSpeed,
              });
              if (res.destroyed) {
                destroyedAny = true;
                if (spec.breakSpeedRetention < minRetention) {
                  minRetention = spec.breakSpeedRetention;
                }
                if (spec.maxHp > toughestBrokenHp) {
                  toughestBrokenHp = spec.maxHp;
                }
              } else {
                survivedAny = true;
                const dS = signedTrackDelta(wgz, curS);
                if (dS < minSurvivingS) {
                  minSurvivingS = dS;
                  minSurvivingWgz = wgz;
                }
              }
            } else {
              survivedAny = true;
              const dS = signedTrackDelta(wgz, curS);
              if (dS < minSurvivingS) {
                minSurvivingS = dS;
                minSurvivingWgz = wgz;
              }
            }
          }
        }
      }

      if (!hitAny) {
        stepPrevS = curS;
        continue;
      }

      if (destroyedAny) {
        const loss = 1.0 - minRetention;
        const sign = (c.id & 1) === 0 ? 1 : -1;
        if (loss > 0.12) {
          c.slowTimer = Math.max(c.slowTimer ?? 0, 0.35 + loss * 2.2);
          c.hitTilt = sign * Math.min(0.32, loss * 0.45);
          c.bumpVel = clamp(c.bumpVel + sign * (1.8 + loss * 5.2), -8.5, 8.5);
          slot.sLag = Math.max(-24, slot.sLag - loss * 2.4);
          // Heavy cargo truck smashing tough masonry drops loose cargo crates!
          if (c.type === 4 && toughestBrokenHp >= 110 && !c.cargoDropped) {
            c.cargoDropped = true;
            this.scatterCargo(curS, carLat, impactSpeed, c.cargoStyle ?? 0);
          }
        } else {
          // Brittle glass / leaves shatter with crisp micro-jolt
          c.hitTilt = sign * 0.05;
        }
      }

      if (survivedAny) {
        // Hard zero-clipping clamp cleanly before the surviving block's front face!
        const targetS = wrapTrackS(minSurvivingWgz - body.halfL - 0.14);
        const clampedS = signedTrackDelta(targetS, stepPrevS) < 0 ? targetS : stepPrevS;
        c.s = clampedS;
        slot.sLag = signedTrackDelta(clampedS, baseCarS);
        c.speed = 0;
        slot.blockedByVoxel = true;
        slot.voxelHitCooldown = 0.65;
        const sign = c.x >= 0 ? -1 : 1;
        c.hitTilt = sign * 0.22;
        c.bumpVel = clamp(c.bumpVel + sign * 3.4, -7.5, 7.5);
        c.slowTimer = Math.max(c.slowTimer ?? 0, 1.4);
        return;
      }

      stepPrevS = curS;
    }
  }

  private resolveStoppedTrafficQueue(
    step: number,
    onCarHorn?: (car: TrafficCar, distM: number, isLocalHazard: boolean) => void
  ): void {
    // Two-pass queue spacing so multiple cars behind a stopped, frozen, or wrecked vehicle
    // brake smoothly, honk naturally, and stop cleanly without clipping
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < this.activeSlots.length; i++) {
        const leadSlot = this.activeSlots[i];
        const lead = leadSlot.car;
        // Skip cars flying high overhead
        if ((lead.y ?? 0) > 2.0) continue;
        const leadHazard =
          leadSlot.blockedByVoxel ||
          (lead.frozenTimer ?? 0) > 0 ||
          (lead.wreckedTimer ?? 0) > 0 ||
          lead.speed <= 4.5;
        if (!leadHazard) continue;
        const leadBody = getCarBodySpec(lead.type);
        const leadX = lead.x + lead.bumpOffset;

        for (let j = 0; j < this.activeSlots.length; j++) {
          if (i === j) continue;
          const trailSlot = this.activeSlots[j];
          const trail = trailSlot.car;
          if ((trail.wreckedTimer ?? 0) > 0 || (trail.frozenTimer ?? 0) > 0 || trailSlot.skillPullTimer > 0) {
            continue;
          }
          if ((trail.y ?? 0) > 2.0) continue;

          const trailX = trail.x + trail.bumpOffset;
          const trailBody = getCarBodySpec(trail.type);
          if (Math.abs(leadX - trailX) >= leadBody.halfW + trailBody.halfW + 0.28) continue;

          const minGap = leadBody.halfL + trailBody.halfL + 1.6;
          const gap = signedTrackDelta(lead.s, trail.s);
          if (gap > -1.0 && gap < minGap) {
            const clampedS = wrapTrackS(lead.s - minGap);
            const deltaBack = signedTrackDelta(clampedS, trail.s);
            trail.s = clampedS;
            trailSlot.sLag += deltaBack;
            trailSlot.prevS = clampedS;
            trail.speed = 0;
            trail.slowTimer = Math.max(trail.slowTimer ?? 0, 1.0);
            if ((trail.hornCooldown ?? 0) <= 0) {
              trail.hornCooldown = 2.4;
              trail.hornFlashTimer = 0.45;
              trail.honked = true;
              onCarHorn?.(trail, Math.max(1, gap), false);
            }
          } else if (pass === 0 && gap >= minGap && gap < minGap + 22.0) {
            // Smooth caution braking & honking as trailing car approaches frozen/wrecked car ahead
            const distToStop = gap - minGap;
            const trailBase = trail.baseSpeed ?? LANE_SPEEDS[trail.lane];
            const desiredSpd = clamp((distToStop / 22.0) * trailBase, 0, trailBase);
            if (trail.speed > desiredSpd) {
              const prevSpd = trail.speed;
              trail.speed = Math.max(desiredSpd, trail.speed - 28.0 * step);
              const lostDist = (prevSpd - trail.speed) * step;
              trailSlot.sLag -= lostDist;
              trail.s = wrapTrackS(trail.s - lostDist);
              trailSlot.prevS = trail.s;
            }
            if (distToStop < 16.0 && (trail.hornCooldown ?? 0) <= 0) {
              trail.hornCooldown = 2.4;
              trail.hornFlashTimer = 0.45;
              trail.honked = true;
              onCarHorn?.(trail, gap, false);
            }
          }
        }
      }
    }
  }
}
