import { t } from '../i18n';
import {
  ROAD_HALF_WIDTH,
  SHOULDER_HALF_WIDTH,
  TRACK_LENGTH,
  hash1,
  signedTrackDelta,
  wrapTrackS,
} from './RoadMath';
import { hashRoomSeed } from './WeatherSystem';

export type AnimalSpecies = 'cow' | 'sheep' | 'dog' | 'boar' | 'goose';

export interface CrossingAnimal {
  id: number;
  species: AnimalSpecies;
  s: number;
  x: number;
  dir: -1 | 1;
  speedX: number;
  phase: number;
  size: number;
  hitTimer: number;
  active: boolean;
}

export interface AnimalCallbacks {
  onWarn(text: string, species: AnimalSpecies): void;
  onPlayerHit(species: AnimalSpecies, x: number): void;
  onAnimalDodged?(species: AnimalSpecies): void;
}

export const MAX_ANIMALS = 16;

type AnimalWarnKey =
  | 'animalWarn_cow'
  | 'animalWarn_sheep'
  | 'animalWarn_dog'
  | 'animalWarn_boar'
  | 'animalWarn_goose';

interface EncounterSpec {
  species: AnimalSpecies;
  warnKey: AnimalWarnKey;
  minCount: number;
  maxCount: number;
  minSpeed: number;
  maxSpeed: number;
  minSize: number;
  maxSize: number;
}

const ENCOUNTERS: readonly EncounterSpec[] = [
  {
    species: 'cow',
    warnKey: 'animalWarn_cow',
    minCount: 3,
    maxCount: 4,
    minSpeed: 2.0,
    maxSpeed: 2.7,
    minSize: 1.24,
    maxSize: 1.38,
  },
  {
    species: 'sheep',
    warnKey: 'animalWarn_sheep',
    minCount: 4,
    maxCount: 5,
    minSpeed: 2.6,
    maxSpeed: 3.4,
    minSize: 0.86,
    maxSize: 0.98,
  },
  {
    species: 'dog',
    warnKey: 'animalWarn_dog',
    minCount: 1,
    maxCount: 1,
    minSpeed: 4.6,
    maxSpeed: 6.2,
    minSize: 0.78,
    maxSize: 0.86,
  },
  {
    species: 'boar',
    warnKey: 'animalWarn_boar',
    minCount: 1,
    maxCount: 1,
    minSpeed: 4.2,
    maxSpeed: 5.6,
    minSize: 0.98,
    maxSize: 1.08,
  },
  {
    species: 'goose',
    warnKey: 'animalWarn_goose',
    minCount: 1,
    maxCount: 1,
    minSpeed: 4.2,
    maxSpeed: 5.4,
    minSize: 0.72,
    maxSize: 0.8,
  },
] as const;

const ZONE_COUNT = 16; // 16 * 150m = 2400m exact cyclic divisor
const ZONE_LEN = TRACK_LENGTH / ZONE_COUNT;
const VIEW_BEHIND = 40.0;
const VIEW_AHEAD = 285.0;
const EXIT_BOUND = SHOULDER_HALF_WIDTH + 4.0;
const ENTRY_VISIBLE_BOUND = SHOULDER_HALF_WIDTH + 16.0;
const START_SAFE_DURATION_SEC = 5.5;
const START_SAFE_DIST_M = 145.0;

interface LocalAnimalReaction {
  cycleIdx: number;
  hitTimer: number;
  lastObservedHitTimer: number;
  hitDir: -1 | 1;
  offsetX: number;
  extraPhase: number;
  dodged: boolean;
}

/**
 * Zero-GC deterministic cyclic road-crossing animal herd & solo critter manager.
 * Seeded by (zoneIndex, memberIndex, roomSeed) and driven by shared UTC clock so
 * all players in the same room see identical crossing herds at the exact same positions,
 * while supporting local knockback/flee reactions that smoothly recover to deterministic flow.
 */
export class AnimalSystem {
  private readonly pool: CrossingAnimal[] = [];
  private readonly slotCycleIdx = new Int32Array(MAX_ANIMALS);
  private readonly reactions = new Map<number, LocalAnimalReaction>();
  private readonly warnedZones = new Map<number, number>(); // zoneIdx -> last warned cycleIdx
  private roomSeed = hashRoomSeed('global');
  private elapsedSec = 0;
  private spawnSafeS = 20;

  constructor(initialRoom = 'global') {
    this.roomSeed = hashRoomSeed(initialRoom);
    for (let i = 0; i < MAX_ANIMALS; i++) {
      this.pool.push({
        id: i,
        species: 'cow',
        s: 0,
        x: 0,
        dir: 1,
        speedX: 2.5,
        phase: 0,
        size: 1.0,
        hitTimer: 0,
        active: false,
      });
      this.slotCycleIdx[i] = -1;
    }
  }

  public setRoom(room: string): void {
    const nextSeed = hashRoomSeed(room);
    if (nextSeed === this.roomSeed) return;
    this.roomSeed = nextSeed;
    this.reset();
  }

  public getRoomSeed(): number {
    return this.roomSeed;
  }

  public getAnimals(): readonly CrossingAnimal[] {
    return this.pool;
  }

  public setSpawnSafeOrigin(s: number): void {
    this.spawnSafeS = wrapTrackS(s);
    this.elapsedSec = 0;
  }

  public reset(): void {
    for (let i = 0; i < MAX_ANIMALS; i++) {
      this.pool[i].active = false;
      this.pool[i].hitTimer = 0;
      this.slotCycleIdx[i] = -1;
    }
    this.reactions.clear();
    this.warnedZones.clear();
    this.elapsedSec = 0;
  }

  private pickSpeciesIdx(zoneIdx: number, cycleIdx: number): number {
    const h = hash1(
      Math.imul(zoneIdx + 1, 7919) ^
        Math.imul(cycleIdx, 104729) ^
        this.roomSeed ^
        0x2b7
    );
    if (zoneIdx % 2 === 0) {
      // Even zones host crossing herds (cows/sheep) for lively sustained highway encounters
      return h < 0.5 ? 0 : 1;
    }
    const raw = Math.floor(h * ENCOUNTERS.length) % ENCOUNTERS.length;
    const prevH = hash1(
      Math.imul(zoneIdx + 1, 7919) ^
        Math.imul(cycleIdx - 1, 104729) ^
        this.roomSeed ^
        0x2b7
    );
    const prevRaw = Math.floor(prevH * ENCOUNTERS.length) % ENCOUNTERS.length;
    return raw === prevRaw ? (raw + 1) % ENCOUNTERS.length : raw;
  }

  private getOrCreateReaction(
    entityId: number,
    cycleIdx: number,
    defaultDir: -1 | 1
  ): LocalAnimalReaction {
    let r = this.reactions.get(entityId);
    if (!r || r.cycleIdx !== cycleIdx) {
      r = {
        cycleIdx,
        hitTimer: 0,
        lastObservedHitTimer: 0,
        hitDir: defaultDir,
        offsetX: 0,
        extraPhase: 0,
        dodged: false,
      };
      this.reactions.set(entityId, r);
    }
    return r;
  }

  private captureExternalMutations(): void {
    for (let i = 0; i < MAX_ANIMALS; i++) {
      const a = this.pool[i];
      if (!a.active) continue;
      const cycleIdx = this.slotCycleIdx[i];
      if (cycleIdx < 0) continue;
      const existing = this.reactions.get(a.id);
      const prevTimer = existing && existing.cycleIdx === cycleIdx ? existing.lastObservedHitTimer : 0;
      if (a.hitTimer > prevTimer + 0.001) {
        const r = this.getOrCreateReaction(a.id, cycleIdx, a.dir);
        r.hitTimer = a.hitTimer;
        r.lastObservedHitTimer = a.hitTimer;
        r.hitDir = a.dir;
      }
    }
  }

  public update(
    dt: number,
    localS: number,
    localX: number,
    localY: number,
    localSpeed: number,
    localCrashed: boolean,
    localInvuln: boolean,
    turboShield: boolean,
    cb: AnimalCallbacks,
    nowSec = Date.now() * 0.001
  ): readonly CrossingAnimal[] {
    const step = Math.min(Math.max(dt, 0), 0.1);
    if (step > 0) {
      this.elapsedSec += step;
    }
    const wrappedLocalS = wrapTrackS(localS);
    const inStartSafeTime = this.elapsedSec < START_SAFE_DURATION_SEC;
    const inOpeningStretch = localS >= 0 && localS < this.spawnSafeS + 260.0;

    // Preserve any external hits applied to active animals (e.g. GLSL skill bursts in main.ts)
    this.captureExternalMutations();

    // Advance and prune local knockback/recovery offsets
    for (const [entityId, r] of this.reactions) {
      if (r.hitTimer > 0) {
        r.hitTimer = Math.max(0, r.hitTimer - step);
        r.lastObservedHitTimer = r.hitTimer;
        r.offsetX += r.hitDir * 14.0 * step;
        r.extraPhase += step * 14.0;
      } else if (Math.abs(r.offsetX) > 0.005) {
        r.offsetX *= Math.exp(-2.2 * step);
        if (Math.abs(r.offsetX) < 0.005) r.offsetX = 0;
      } else if (!r.dodged) {
        this.reactions.delete(entityId);
      }
    }

    let writeIdx = 0;

    for (let zoneIdx = 0; zoneIdx < ZONE_COUNT && writeIdx < MAX_ANIMALS; zoneIdx++) {
      const zSeed = Math.imul(zoneIdx + 1, 2713) ^ this.roomSeed;
      const cycleDur = 18.0 + hash1(zSeed ^ 0x31a) * 6.0; // 18..24s deterministic period
      const phaseOffset = hash1(Math.imul(zoneIdx + 1, 6199) ^ this.roomSeed ^ 0x7e3) * cycleDur;
      const cycleTime = nowSec + phaseOffset;
      const cycleIdx = Math.floor(cycleTime / cycleDur);
      const cycleT = cycleTime - cycleIdx * cycleDur;

      const cSeed = Math.imul(zoneIdx + 1, 4099) ^ Math.imul(cycleIdx, 1301) ^ this.roomSeed;
      const leadS = wrapTrackS(zoneIdx * ZONE_LEN + 22.0 + hash1(cSeed ^ 0x91f) * (ZONE_LEN - 44.0));

      // Fast coarse zone cull relative to player view window
      const zoneRelS = signedTrackDelta(leadS, wrappedLocalS);
      if (zoneRelS < -(VIEW_BEHIND + 20.0) || zoneRelS > VIEW_AHEAD + 20.0) {
        continue;
      }

      const specIdx = this.pickSpeciesIdx(zoneIdx, cycleIdx);
      const spec = ENCOUNTERS[specIdx];
      const count =
        spec.minCount === spec.maxCount
          ? spec.minCount
          : spec.minCount +
            Math.floor(hash1(cSeed ^ 0x44d) * (spec.maxCount - spec.minCount + 1));
      const dir: -1 | 1 = hash1(cSeed ^ 0x55a) < 0.5 ? 1 : -1;
      const isHerd = count > 1;
      let zoneHasWarningCandidate = false;

      for (let k = 0; k < count && writeIdx < MAX_ANIMALS; k++) {
        const mSeed = cSeed ^ Math.imul(k + 1, 9173);
        const speedX = spec.minSpeed + hash1(mSeed ^ 0x123) * (spec.maxSpeed - spec.minSpeed);
        const size = spec.minSize + hash1(mSeed ^ 0x456) * (spec.maxSize - spec.minSize);
        const phase0 = hash1(mSeed ^ 0x789) * Math.PI * 2;

        let startX: number;
        let animalS: number;
        if (isHerd) {
          const lateralStagger =
            k * (spec.species === 'cow' ? 2.45 : 1.75) + hash1(mSeed ^ 0xabc) * 0.85;
          startX = -dir * (ROAD_HALF_WIDTH + 0.8 + lateralStagger);
          animalS = wrapTrackS(leadS + k * 2.1 + (hash1(mSeed ^ 0xdef) - 0.5) * 2.0);
        } else {
          startX = -dir * (SHOULDER_HALF_WIDTH + 2.4);
          animalS = leadS;
        }

        const detX = startX + dir * speedX * cycleT;
        const alongDir = detX * dir;
        if (alongDir > EXIT_BOUND || alongDir < -ENTRY_VISIBLE_BOUND) {
          continue;
        }

        const relS = signedTrackDelta(animalS, wrappedLocalS);
        if (relS < -VIEW_BEHIND || relS > VIEW_AHEAD) {
          continue;
        }

        // Opening safe launch corridor: no crossing animals within 140m+ ahead of spawn on opening stretch
        if (inOpeningStretch) {
          const fromSpawnS = signedTrackDelta(animalS, this.spawnSafeS);
          if (fromSpawnS >= -12.0 && fromSpawnS <= START_SAFE_DIST_M) {
            continue;
          }
        }

        const entityId = zoneIdx * 8 + k;
        const existingReaction = this.reactions.get(entityId);
        const reaction =
          existingReaction && existingReaction.cycleIdx === cycleIdx
            ? existingReaction
            : undefined;

        const finalX = detX + (reaction ? reaction.offsetX : 0);
        if (finalX * dir > EXIT_BOUND + 6.0) {
          continue;
        }

        // First 5+ seconds safety buffer: prevent animals from spawning in or stepping into active road lanes ahead
        if (
          inStartSafeTime &&
          relS >= -15.0 &&
          relS <= START_SAFE_DIST_M &&
          Math.abs(finalX) <= ROAD_HALF_WIDTH + 3.0
        ) {
          continue;
        }

        const a = this.pool[writeIdx];
        a.id = entityId;
        a.species = spec.species;
        a.s = animalS;
        a.x = finalX;
        a.dir = reaction && reaction.hitTimer > 0 ? reaction.hitDir : dir;
        a.speedX = speedX;
        a.phase = phase0 + cycleT * speedX * 2.8 + (reaction ? reaction.extraPhase : 0);
        a.size = size;
        a.hitTimer = reaction ? reaction.hitTimer : 0;
        a.active = true;
        this.slotCycleIdx[writeIdx] = cycleIdx;
        writeIdx++;

        if (
          !zoneHasWarningCandidate &&
          relS >= 25.0 &&
          relS <= 185.0 &&
          Math.abs(finalX) <= SHOULDER_HALF_WIDTH + 3.0
        ) {
          zoneHasWarningCandidate = true;
        }

        // Check collision against local rider
        if (!localCrashed && a.hitTimer <= 0) {
          const absDs = Math.abs(relS);
          const absDx = Math.abs(finalX - localX);
          if (absDs < 1.35 * size && absDx < 0.95 * size) {
            if (localY > 0.55) {
              const r = this.getOrCreateReaction(entityId, cycleIdx, dir);
              if (!r.dodged) {
                r.dodged = true;
                cb.onAnimalDodged?.(spec.species);
              }
            } else if (turboShield || localInvuln || inStartSafeTime) {
              const r = this.getOrCreateReaction(entityId, cycleIdx, dir);
              r.hitTimer = 1.0;
              r.lastObservedHitTimer = 1.0;
              r.hitDir = finalX >= localX ? 1 : -1;
              a.hitTimer = 1.0;
              a.dir = r.hitDir;
            } else {
              const r = this.getOrCreateReaction(entityId, cycleIdx, dir);
              r.hitTimer = 1.0;
              r.lastObservedHitTimer = 1.0;
              r.hitDir = finalX >= localX ? 1 : -1;
              a.hitTimer = 1.0;
              a.dir = r.hitDir;
              cb.onPlayerHit(spec.species, finalX);
            }
          }
        }
      }

      if (zoneHasWarningCandidate && localSpeed > 8 && !localCrashed) {
        if (this.warnedZones.get(zoneIdx) !== cycleIdx) {
          this.warnedZones.set(zoneIdx, cycleIdx);
          cb.onWarn(t(spec.warnKey), spec.species);
        }
      }
    }

    // Clear unused tail slots in the pool
    for (let i = writeIdx; i < MAX_ANIMALS; i++) {
      this.pool[i].active = false;
      this.pool[i].hitTimer = 0;
      this.slotCycleIdx[i] = -1;
    }

    return this.pool;
  }
}
