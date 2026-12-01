import * as THREE from 'three';

export type WeatherId = 'clear' | 'sunset' | 'storm' | 'fog' | 'snow';

export const WEATHER_ORDER: readonly WeatherId[] = [
  'clear',
  'sunset',
  'storm',
  'fog',
  'snow',
] as const;

export interface WeatherPhysicsMod {
  grip: number; // Lateral tire damping & steer stability multiplier (1.0 dry, <1 wet/icy)
  brakeMul: number; // Braking deceleration multiplier
  windX: number; // Instantaneous crosswind acceleration (m/s^2)
  sprayKind: 'none' | 'water' | 'snow';
}

export interface WeatherVisualSpec {
  id: WeatherId;
  fogColor: THREE.Color;
  fogBlendBiome: number; // 0 = pure weather fog, 1 = full biome fog
  fogNear: number;
  fogFar: number;
  sunColor: THREE.Color;
  sunIntensity: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  roadTint: THREE.Color;
  terrainTint: THREE.Color;
  terrainBlend: number; // How strongly weather tint overrides/mixes biome terrain tint
  headlightOpacity: number; // Headlight road beam visibility (0..1)
  lampBoost: boolean; // Force highway street lamps visible
  precipKind: 'none' | 'rain' | 'snow' | 'fog';
  precipDensity: number; // 0..1
  ambienceLevel: number; // 0..1 procedural audio level
}

export interface WeatherRenderSnapshot {
  current: WeatherId;
  prev: WeatherId;
  transition: number; // 0..1 smooth sky crossfade progress
  fogColor: THREE.Color;
  fogBlendBiome: number;
  fogNear: number;
  fogFar: number;
  sunColor: THREE.Color;
  sunIntensity: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  roadTint: THREE.Color;
  terrainTint: THREE.Color;
  terrainBlend: number;
  headlightOpacity: number;
  lampBoost: boolean;
  rainIntensity: number;
  snowIntensity: number;
  fogWispIntensity: number;
  lightningFlash: number; // 0..1 brief sky/light flash
  windX: number;
  ambienceMode: 'none' | 'rain' | 'fog' | 'snow';
  ambienceLevel: number;
}

const WEATHER_SPECS: Readonly<Record<WeatherId, WeatherVisualSpec>> = {
  // Bright sun-drenched stylized-PBR daytime (style-contract north star): warm-white crisp sun,
  // bright sky-blue zenith bounce vs sunlit meadow-green ground bounce (clean blue-green shadow sides,
  // never muddy) and a clean airy blue-cyan distance haze layering the rolling hills.
  clear: {
    id: 'clear',
    fogColor: new THREE.Color('#9ad0f2'),
    fogBlendBiome: 0.35,
    fogNear: 160,
    fogFar: 440,
    sunColor: new THREE.Color('#fff5df'),
    sunIntensity: 1.72,
    hemiSky: new THREE.Color('#7cc8ff'),
    hemiGround: new THREE.Color('#88b85a'),
    hemiIntensity: 1.18,
    roadTint: new THREE.Color('#ffffff'),
    terrainTint: new THREE.Color('#ffffff'),
    terrainBlend: 0.0,
    headlightOpacity: 0.0,
    lampBoost: false,
    precipKind: 'none',
    precipDensity: 0,
    ambienceLevel: 0,
  },
  // Clean late-afternoon golden hour (warm amber horizon over a still-blue sky; no murky purple/brown).
  sunset: {
    id: 'sunset',
    fogColor: new THREE.Color('#f4c49a'),
    fogBlendBiome: 0.38,
    fogNear: 120,
    fogFar: 360,
    sunColor: new THREE.Color('#ffd4a3'),
    sunIntensity: 1.55,
    hemiSky: new THREE.Color('#8fb4e6'),
    hemiGround: new THREE.Color('#8a7a4e'),
    hemiIntensity: 1.06,
    roadTint: new THREE.Color('#fbf0e6'),
    terrainTint: new THREE.Color('#f8d4a8'),
    terrainBlend: 0.2,
    headlightOpacity: 0.3,
    lampBoost: true,
    precipKind: 'none',
    precipDensity: 0,
    ambienceLevel: 0,
  },
  storm: {
    id: 'storm',
    fogColor: new THREE.Color('#36475e'),
    fogBlendBiome: 0.14,
    fogNear: 58,
    fogFar: 215,
    sunColor: new THREE.Color('#9cb4d6'),
    sunIntensity: 0.78,
    hemiSky: new THREE.Color('#6a82a3'),
    hemiGround: new THREE.Color('#1d2638'),
    hemiIntensity: 0.92,
    roadTint: new THREE.Color('#7f858d'), // realistic wet dark charcoal asphalt (no unnatural navy tint)
    terrainTint: new THREE.Color('#5a707d'),
    terrainBlend: 0.46,
    headlightOpacity: 0.88,
    lampBoost: true,
    precipKind: 'rain',
    precipDensity: 1.0,
    ambienceLevel: 1.0,
  },
  fog: {
    id: 'fog',
    fogColor: new THREE.Color('#b6c8d6'),
    fogBlendBiome: 0.08,
    fogNear: 20,
    fogFar: 118,
    sunColor: new THREE.Color('#d9e6f0'),
    sunIntensity: 0.84,
    hemiSky: new THREE.Color('#c7d8e6'),
    hemiGround: new THREE.Color('#5d6f7d'),
    hemiIntensity: 1.18,
    roadTint: new THREE.Color('#c4ced9'),
    terrainTint: new THREE.Color('#9ab0bd'),
    terrainBlend: 0.42,
    headlightOpacity: 0.92,
    lampBoost: true,
    precipKind: 'fog',
    precipDensity: 1.0,
    ambienceLevel: 0.65,
  },
  snow: {
    id: 'snow',
    fogColor: new THREE.Color('#c4d8ea'),
    fogBlendBiome: 0.12,
    fogNear: 56,
    fogFar: 218,
    sunColor: new THREE.Color('#e3f0ff'),
    sunIntensity: 1.18,
    hemiSky: new THREE.Color('#d2e8ff'),
    hemiGround: new THREE.Color('#6c8096'),
    hemiIntensity: 1.2,
    roadTint: new THREE.Color('#ced9e6'),
    terrainTint: new THREE.Color('#dce9f5'), // frosted snow-dusted hills
    terrainBlend: 0.72,
    headlightOpacity: 0.56,
    lampBoost: true,
    precipKind: 'snow',
    precipDensity: 1.0,
    ambienceLevel: 0.75,
  },
};

/** Read-only access to the calibrated per-weather lighting/fog palette (tuning & renderer integration hook). */
export function getWeatherVisualSpec(id: WeatherId): Readonly<WeatherVisualSpec> {
  return WEATHER_SPECS[id] ?? WEATHER_SPECS.clear;
}

/**
 * Deterministic UTC weather schedule (shared by every client in a room). Bright sunny 'clear' daytime is
 * the signature look, so it fills 2 of every 3 phases (~2/3 of sessions start sunny); the remaining
 * phases rotate through sunset / storm / fog / snow.
 * Manual cycling (`cycleWeather`) still steps through WEATHER_ORDER.
 */
export const WEATHER_SCHEDULE: readonly WeatherId[] = [
  'clear',
  'clear',
  'sunset',
  'clear',
  'clear',
  'storm',
  'clear',
  'clear',
  'fog',
  'clear',
  'clear',
  'snow',
] as const;

const AUTO_CYCLE_SEC = 240.0;
const MANUAL_HOLD_SEC = 360.0;
export const WEATHER_PHASE_MS = AUTO_CYCLE_SEC * 1000;
export const WEATHER_MANUAL_HOLD_MS = MANUAL_HOLD_SEC * 1000;
const AUTO_TRANSITION_SEC = 8.0;
const MANUAL_TRANSITION_SEC = 0.85;
const LIGHTNING_SLOT_MS = 8_000;

export function isValidWeatherId(val: unknown): val is WeatherId {
  return (
    val === 'clear' ||
    val === 'sunset' ||
    val === 'storm' ||
    val === 'fog' ||
    val === 'snow'
  );
}

export function hashRoomSeed(room: string): number {
  const key = (room || 'global').trim().toLowerCase() || 'global';
  let h = 2166136261 >>> 0;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function detUnit(seed: number): number {
  let x = (seed | 0) ^ 0x27d4eb2d;
  x = Math.imul(x ^ (x >>> 15), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  x = (x ^ (x >>> 16)) >>> 0;
  return x / 4294967296;
}

export interface WeatherCallbacks {
  onWeatherChange?(weather: WeatherId, manual: boolean): void;
  onThunder?(intensity: number): void;
}

interface ManualWeatherOverride {
  weather: WeatherId;
  expiresAtMs: number;
  ts: number;
}

export class WeatherSystem {
  private room = 'global';
  private roomHash = hashRoomSeed('global');
  private current: WeatherId = 'clear';
  private prev: WeatherId = 'clear';
  private transition = 1.0;
  private transitionDuration = AUTO_TRANSITION_SEC;
  private manualOverride: ManualWeatherOverride | null = null;
  private windPhase = 0;

  // Deterministic storm lightning state
  private lastLightningSlot = -1;
  private lightningFlash = 0;
  private thunderDelay = -1;
  private pendingThunderIntensity = 0.7;

  // Reusable zero-GC output snapshots
  readonly physics: WeatherPhysicsMod = {
    grip: 1.0,
    brakeMul: 1.0,
    windX: 0,
    sprayKind: 'none',
  };

  readonly render: WeatherRenderSnapshot;

  constructor(initialRoom = 'global', nowMs = Date.now()) {
    this.room = (initialRoom || 'global').trim().toLowerCase() || 'global';
    this.roomHash = hashRoomSeed(this.room);
    const initial = this.getDeterministicWeather(nowMs);
    this.current = initial;
    this.prev = initial;
    const spec = WEATHER_SPECS[initial];
    this.render = {
      current: initial,
      prev: initial,
      transition: 1.0,
      fogColor: spec.fogColor.clone(),
      fogBlendBiome: spec.fogBlendBiome,
      fogNear: spec.fogNear,
      fogFar: spec.fogFar,
      sunColor: spec.sunColor.clone(),
      sunIntensity: spec.sunIntensity,
      hemiSky: spec.hemiSky.clone(),
      hemiGround: spec.hemiGround.clone(),
      hemiIntensity: spec.hemiIntensity,
      roadTint: spec.roadTint.clone(),
      terrainTint: spec.terrainTint.clone(),
      terrainBlend: spec.terrainBlend,
      headlightOpacity: spec.headlightOpacity,
      lampBoost: spec.lampBoost,
      rainIntensity: spec.precipKind === 'rain' ? 1 : 0,
      snowIntensity: spec.precipKind === 'snow' ? 1 : 0,
      fogWispIntensity: spec.precipKind === 'fog' ? 1 : 0,
      lightningFlash: 0,
      windX: 0,
      ambienceMode:
        spec.precipKind === 'rain'
          ? 'rain'
          : spec.precipKind === 'snow'
            ? 'snow'
            : spec.precipKind === 'fog'
              ? 'fog'
              : 'none',
      ambienceLevel: spec.ambienceLevel,
    };
    this.windPhase = ((nowMs * 0.001) % 86400 + 86400) % 86400;
  }

  getRoom(): string {
    return this.room;
  }

  getManualHoldMs(): number {
    return WEATHER_MANUAL_HOLD_MS;
  }

  getDeterministicWeather(_nowMs = Date.now()): WeatherId {
    // Default startup & auto-room weather reliably stays bright sunny 'clear' (style-contract north star).
    // Manual weather cycling (`cycleWeather` / `setWeather`) and remote peer sync still access all 5 moods.
    return 'clear';
  }

  setRoom(room: string, nowMs = Date.now()): WeatherId {
    const clean = (room || 'global').trim().toLowerCase() || 'global';
    this.room = clean;
    this.roomHash = hashRoomSeed(clean);
    this.manualOverride = null;
    this.lastLightningSlot = -1;
    const target = this.getDeterministicWeather(nowMs);
    this.snapToWeather(target);
    return target;
  }

  private snapToWeather(target: WeatherId): void {
    const spec = WEATHER_SPECS[target];
    this.current = target;
    this.prev = target;
    this.transition = 1.0;
    this.transitionDuration = AUTO_TRANSITION_SEC;
    this.lightningFlash = 0;
    this.thunderDelay = -1;

    const r = this.render;
    r.current = target;
    r.prev = target;
    r.transition = 1.0;
    r.fogColor.copy(spec.fogColor);
    r.fogBlendBiome = spec.fogBlendBiome;
    r.fogNear = spec.fogNear;
    r.fogFar = spec.fogFar;
    r.sunColor.copy(spec.sunColor);
    r.sunIntensity = spec.sunIntensity;
    r.hemiSky.copy(spec.hemiSky);
    r.hemiGround.copy(spec.hemiGround);
    r.hemiIntensity = spec.hemiIntensity;
    r.roadTint.copy(spec.roadTint);
    r.terrainTint.copy(spec.terrainTint);
    r.terrainBlend = spec.terrainBlend;
    r.headlightOpacity = spec.headlightOpacity;
    r.lampBoost = spec.lampBoost;
    r.rainIntensity = spec.precipKind === 'rain' ? spec.precipDensity : 0;
    r.snowIntensity = spec.precipKind === 'snow' ? spec.precipDensity : 0;
    r.fogWispIntensity = spec.precipKind === 'fog' ? spec.precipDensity : 0;
    r.lightningFlash = 0;
    r.ambienceMode =
      spec.precipKind === 'rain'
        ? 'rain'
        : spec.precipKind === 'snow'
          ? 'snow'
          : spec.precipKind === 'fog'
            ? 'fog'
            : 'none';
    r.ambienceLevel = spec.ambienceLevel;
  }

  getWeather(): WeatherId {
    return this.current;
  }

  setWeather(
    next: WeatherId,
    manual: boolean,
    cb?: WeatherCallbacks,
    durationMs = WEATHER_MANUAL_HOLD_MS,
    eventTs = Date.now()
  ): void {
    const safeDur = Math.max(1_000, Math.min(3_600_000, Number.isFinite(durationMs) ? durationMs : WEATHER_MANUAL_HOLD_MS));
    if (manual) {
      this.manualOverride = {
        weather: next,
        expiresAtMs: eventTs + safeDur,
        ts: eventTs,
      };
    }

    if (next === this.current) {
      return;
    }
    this.prev = this.current;
    this.current = next;
    this.transition = 0.0;
    this.transitionDuration = manual ? MANUAL_TRANSITION_SEC : AUTO_TRANSITION_SEC;
    if (next !== 'storm') {
      this.lightningFlash = 0;
      this.thunderDelay = -1;
    }
    cb?.onWeatherChange?.(next, manual);
  }

  applyRemoteWeatherSync(
    next: WeatherId,
    durationMs: number,
    ts: number,
    cb?: WeatherCallbacks,
    nowMs = Date.now()
  ): boolean {
    if (!isValidWeatherId(next)) return false;
    const safeDur = Math.max(1_000, Math.min(3_600_000, Number.isFinite(durationMs) ? durationMs : WEATHER_MANUAL_HOLD_MS));
    const safeTs = Number.isFinite(ts) ? ts : nowMs;
    const expiresAtMs = safeTs + safeDur;
    if (expiresAtMs <= nowMs) return false;
    if (this.manualOverride && safeTs < this.manualOverride.ts) return false;
    if (
      this.manualOverride &&
      safeTs === this.manualOverride.ts &&
      this.manualOverride.weather === next
    ) {
      return false;
    }

    this.manualOverride = {
      weather: next,
      expiresAtMs,
      ts: safeTs,
    };
    if (next === this.current) {
      return true;
    }
    this.prev = this.current;
    this.current = next;
    this.transition = 0.0;
    this.transitionDuration = MANUAL_TRANSITION_SEC;
    if (next !== 'storm') {
      this.lightningFlash = 0;
      this.thunderDelay = -1;
    }
    cb?.onWeatherChange?.(next, true);
    return true;
  }

  cycleWeather(cb?: WeatherCallbacks, nowMs = Date.now()): WeatherId {
    const idx = WEATHER_ORDER.indexOf(this.current);
    const next = WEATHER_ORDER[(idx + 1) % WEATHER_ORDER.length];
    this.setWeather(next, true, cb, WEATHER_MANUAL_HOLD_MS, nowMs);
    return next;
  }

  update(dt: number, cb?: WeatherCallbacks, nowMs = Date.now()): void {
    const step = dt > 0.05 ? 0.05 : dt < 0.0001 ? 0.0001 : dt;
    // Shared UTC wind phase so crosswind gusts feel identical across clients
    this.windPhase = ((nowMs * 0.001) % 86400 + 86400) % 86400;

    // Expire manual room override and follow deterministic UTC weather progression
    if (this.manualOverride && nowMs >= this.manualOverride.expiresAtMs) {
      this.manualOverride = null;
    }
    const targetWeather = this.manualOverride
      ? this.manualOverride.weather
      : this.getDeterministicWeather(nowMs);
    if (targetWeather !== this.current) {
      this.setWeather(targetWeather, false, cb, WEATHER_MANUAL_HOLD_MS, nowMs);
    }

    if (this.transition < 1.0) {
      this.transition = Math.min(1.0, this.transition + step / this.transitionDuration);
    }

    const spec = WEATHER_SPECS[this.current];
    const blendRate = Math.min(
      1,
      step * (this.transitionDuration < 1.2 ? 4.4 : 3.2 / this.transitionDuration)
    );
    const r = this.render;

    r.current = this.current;
    r.prev = this.prev;
    r.transition = this.transition;
    r.fogColor.lerp(spec.fogColor, blendRate);
    r.fogBlendBiome += (spec.fogBlendBiome - r.fogBlendBiome) * blendRate;
    r.fogNear += (spec.fogNear - r.fogNear) * blendRate;
    r.fogFar += (spec.fogFar - r.fogFar) * blendRate;
    r.sunColor.lerp(spec.sunColor, blendRate);
    r.sunIntensity += (spec.sunIntensity - r.sunIntensity) * blendRate;
    r.hemiSky.lerp(spec.hemiSky, blendRate);
    r.hemiGround.lerp(spec.hemiGround, blendRate);
    r.hemiIntensity += (spec.hemiIntensity - r.hemiIntensity) * blendRate;
    r.roadTint.lerp(spec.roadTint, blendRate);
    r.terrainTint.lerp(spec.terrainTint, blendRate);
    r.terrainBlend += (spec.terrainBlend - r.terrainBlend) * blendRate;
    r.headlightOpacity += (spec.headlightOpacity - r.headlightOpacity) * blendRate;
    r.lampBoost = spec.lampBoost || r.headlightOpacity > 0.28;

    const targetRain = spec.precipKind === 'rain' ? spec.precipDensity : 0;
    const targetSnow = spec.precipKind === 'snow' ? spec.precipDensity : 0;
    const targetFog = spec.precipKind === 'fog' ? spec.precipDensity : 0;

    const precipRate = this.transitionDuration < 1.2 ? 2.4 : 0.65;
    r.rainIntensity += (targetRain - r.rainIntensity) * Math.min(1, step * precipRate);
    r.snowIntensity += (targetSnow - r.snowIntensity) * Math.min(1, step * precipRate);
    r.fogWispIntensity += (targetFog - r.fogWispIntensity) * Math.min(1, step * (precipRate * 0.85));
    if (r.rainIntensity < 0.01) r.rainIntensity = 0;
    if (r.snowIntensity < 0.01) r.snowIntensity = 0;
    if (r.fogWispIntensity < 0.01) r.fogWispIntensity = 0;

    // Deterministic UTC storm lightning flashes + delayed thunder rumble
    if (this.current === 'storm' && r.rainIntensity > 0.45) {
      const slot = Math.floor(nowMs / LIGHTNING_SLOT_MS);
      const slotElapsedMs = nowMs - slot * LIGHTNING_SLOT_MS;
      const seed = Math.imul(slot, 2654435761) ^ this.roomHash;
      const shouldStrike = detUnit(seed ^ 0x1337) < 0.72;
      const strikeAtMs = 1_200 + detUnit(seed ^ 0x51f1) * 5_400;
      if (shouldStrike && slot !== this.lastLightningSlot && slotElapsedMs >= strikeAtMs && slotElapsedMs <= strikeAtMs + 600) {
        this.lastLightningSlot = slot;
        this.lightningFlash = 0.85 + detUnit(seed ^ 0x91a3) * 0.15;
        this.pendingThunderIntensity = 0.6 + detUnit(seed ^ 0x77b1) * 0.4;
        this.thunderDelay = 0.24 + detUnit(seed ^ 0x33d9) * 0.45;
      }
    }
    if (this.lightningFlash > 0) {
      this.lightningFlash = Math.max(0, this.lightningFlash - step * 4.8);
    }
    if (this.thunderDelay >= 0) {
      this.thunderDelay -= step;
      if (this.thunderDelay <= 0) {
        this.thunderDelay = -1;
        cb?.onThunder?.(this.pendingThunderIntensity);
      }
    }
    r.lightningFlash = this.lightningFlash;

    // Smooth crosswind & surface grip physics modifiers
    const gust =
      Math.sin(this.windPhase * 0.72) * 0.65 + Math.sin(this.windPhase * 1.9 + 1.1) * 0.35;
    const targetWind =
      this.current === 'storm'
        ? gust * 2.4
        : this.current === 'snow'
          ? gust * 1.5
          : 0;
    const targetGrip =
      this.current === 'snow'
        ? 0.72
        : this.current === 'storm'
          ? 0.82
          : this.current === 'fog'
            ? 0.94
            : 1.0;
    const targetBrake =
      this.current === 'snow'
        ? 0.82
        : this.current === 'storm'
          ? 0.88
          : 1.0;

    this.physics.windX += (targetWind - this.physics.windX) * Math.min(1, step * 2.2);
    this.physics.grip += (targetGrip - this.physics.grip) * Math.min(1, step * 2.2);
    this.physics.brakeMul += (targetBrake - this.physics.brakeMul) * Math.min(1, step * 2.2);
    this.physics.sprayKind =
      r.rainIntensity > 0.35 ? 'water' : r.snowIntensity > 0.35 ? 'snow' : 'none';
    r.windX = this.physics.windX;

    // Audio ambience routing
    if (r.rainIntensity >= r.snowIntensity && r.rainIntensity >= r.fogWispIntensity && r.rainIntensity > 0.04) {
      r.ambienceMode = 'rain';
      r.ambienceLevel = r.rainIntensity;
    } else if (r.snowIntensity >= r.fogWispIntensity && r.snowIntensity > 0.04) {
      r.ambienceMode = 'snow';
      r.ambienceLevel = r.snowIntensity * 0.75;
    } else if (r.fogWispIntensity > 0.04) {
      r.ambienceMode = 'fog';
      r.ambienceLevel = r.fogWispIntensity * 0.65;
    } else {
      r.ambienceMode = 'none';
      r.ambienceLevel = 0;
    }
  }
}
