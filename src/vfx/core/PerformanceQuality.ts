import type { QualityLevel } from '../types';

export interface QualityProfileConfig {
  readonly particleDensity: number;
  readonly dustDensity: number;
  readonly bloomResolutionScale: number;
  readonly enableComposer: boolean;
  readonly enableGrain: boolean;
  readonly maxPixelRatio: number;
}

export const QUALITY_PROFILES: Readonly<Record<QualityLevel, QualityProfileConfig>> = Object.freeze({
  high: Object.freeze({
    particleDensity: 1.0,
    dustDensity: 1.0,
    bloomResolutionScale: 0.5,
    enableComposer: true,
    enableGrain: true,
    maxPixelRatio: 1.25,
  }),
  medium: Object.freeze({
    particleDensity: 0.65,
    dustDensity: 0.65,
    bloomResolutionScale: 0.35,
    enableComposer: true,
    enableGrain: false,
    maxPixelRatio: 1.1,
  }),
  low: Object.freeze({
    particleDensity: 0.4,
    dustDensity: 0.4,
    bloomResolutionScale: 0.35,
    enableComposer: false,
    enableGrain: false,
    maxPixelRatio: 0.95,
  }),
});

export interface PerformanceQualityOptions {
  initialQuality?: QualityLevel;
  maxAutoQuality?: QualityLevel;
  autoQuality?: boolean;
  lowFpsThreshold?: number;
  lowFpsDuration?: number;
  changeCooldown?: number;
  onChange?: (quality: QualityLevel, fps: number) => void;
}

const QUALITY_RANK: Readonly<Record<QualityLevel, 0 | 1 | 2>> = {
  low: 0,
  medium: 1,
  high: 2,
};

export function qualityLevelToTier(quality: QualityLevel): 0 | 1 | 2 {
  return QUALITY_RANK[quality];
}

export function tierToQualityLevel(tier: 0 | 1 | 2): QualityLevel {
  return tier === 2 ? 'high' : tier === 1 ? 'medium' : 'low';
}

const NEXT_QUALITY: Readonly<Record<QualityLevel, QualityLevel>> = {
  high: 'medium',
  medium: 'low',
  low: 'low',
};

const PREV_QUALITY: Readonly<Record<QualityLevel, QualityLevel>> = {
  high: 'high',
  medium: 'high',
  low: 'medium',
};

/**
 * Tracks rolling frame rate and automatically steps quality down
 * (high -> medium -> low) if sustained FPS drops below threshold,
 * and smoothly recovers back up when sustained FPS returns near 60.
 */
export class PerformanceQualityController {
  private quality: QualityLevel;
  private readonly maxAutoQuality: QualityLevel;
  private autoQuality: boolean;
  private readonly lowFpsThreshold: number;
  private readonly lowFpsDuration: number;
  private readonly changeCooldown: number;
  private readonly onChange?: (quality: QualityLevel, fps: number) => void;

  private frames = 0;
  private windowTime = 0;
  private lowTime = 0;
  private highTime = 0;
  private cooldown = 0;
  private fps = 60;
  private smoothFps = 60;

  constructor(options: PerformanceQualityOptions = {}) {
    this.quality = options.initialQuality ?? 'high';
    this.maxAutoQuality = options.maxAutoQuality ?? 'high';
    this.autoQuality = options.autoQuality ?? true;
    this.lowFpsThreshold = options.lowFpsThreshold ?? 38;
    this.lowFpsDuration = options.lowFpsDuration ?? 3.5;
    this.changeCooldown = options.changeCooldown ?? 7.5;
    this.onChange = options.onChange;
  }

  getQuality(): QualityLevel {
    return this.quality;
  }

  getProfile(): QualityProfileConfig {
    return QUALITY_PROFILES[this.quality];
  }

  getFps(): number {
    return Math.round(this.smoothFps);
  }

  isAutoQuality(): boolean {
    return this.autoQuality;
  }

  setAutoQuality(enabled: boolean): void {
    this.autoQuality = enabled;
    if (!enabled) this.resetWindow();
  }

  /**
   * Manually override quality level. By default disables auto step-down so
   * explicit user choices stick.
   */
  setQuality(quality: QualityLevel, lockManual = true): void {
    const changed = this.quality !== quality;
    this.quality = quality;
    if (lockManual) {
      this.autoQuality = false;
    }
    this.resetWindow();
    this.cooldown = this.changeCooldown;
    if (changed) {
      this.onChange?.(this.quality, this.fps);
    }
  }

  update(dt: number, active = true): void {
    if (dt <= 0 || dt > 0.5) return;

    const instFps = 1 / dt;
    this.smoothFps += (instFps - this.smoothFps) * Math.min(1, dt * 4);
    this.cooldown = Math.max(0, this.cooldown - dt);

    if (!active) {
      this.resetWindow();
      return;
    }

    this.frames++;
    this.windowTime += dt;
    if (this.windowTime < 1.0) return;

    this.fps = this.frames / this.windowTime;
    if (this.autoQuality) {
      if (this.fps < this.lowFpsThreshold) {
        this.lowTime += this.windowTime;
        this.highTime = 0;
      } else {
        this.lowTime = Math.max(0, this.lowTime - this.windowTime * 1.5);
        if (this.fps >= 55 && QUALITY_RANK[this.quality] < QUALITY_RANK[this.maxAutoQuality]) {
          this.highTime += this.windowTime;
        } else {
          this.highTime = Math.max(0, this.highTime - this.windowTime);
        }
      }
    } else {
      this.lowTime = 0;
      this.highTime = 0;
    }

    this.frames = 0;
    this.windowTime = 0;

    if (!this.autoQuality || this.cooldown > 0) {
      return;
    }

    if (this.lowTime >= this.lowFpsDuration) {
      const next = NEXT_QUALITY[this.quality];
      this.lowTime = 0;
      this.highTime = 0;
      this.cooldown = this.changeCooldown;
      if (next === this.quality) return;
      this.quality = next;
      this.onChange?.(next, this.fps);
    } else if (this.highTime >= 6.0) {
      const prev = PREV_QUALITY[this.quality];
      this.highTime = 0;
      this.lowTime = 0;
      this.cooldown = this.changeCooldown * 1.25;
      if (prev === this.quality) return;
      this.quality = prev;
      this.onChange?.(prev, this.fps);
    }
  }

  resetWindow(): void {
    this.frames = 0;
    this.windowTime = 0;
    this.lowTime = 0;
    this.highTime = 0;
  }
}
