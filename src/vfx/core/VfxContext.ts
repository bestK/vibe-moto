import type * as THREE from 'three';
import type { AbilityHitZone, VfxCameraFeedback } from '../types';

export const ParticleShape = {
  SOFT: 0,
  SMOKE: 1,
  STREAK: 2,
  LEAF: 3,
  CHIP: 4,
  RING: 5,
} as const;

export type ParticleShapeValue = (typeof ParticleShape)[keyof typeof ParticleShape];

export type ParticleChannel = 'soft' | 'smoke' | 'spark' | 'debris' | 'ring' | 'leaf';

export interface ParticleEmitParams {
  channel: ParticleChannel;
  position: THREE.Vector3;
  velocity?: THREE.Vector3;
  color: THREE.Color | number;
  life: number;
  size: number;
  spin?: number;
  origin?: THREE.Vector3;
}

export interface PooledLightHandle {
  readonly light: THREE.PointLight;
  inUse: boolean;
  target: number;
}

export interface ILightPool {
  acquire(): PooledLightHandle | null;
  set(
    handle: PooledLightHandle | null,
    position: THREE.Vector3,
    color: THREE.Color | number,
    intensity: number,
    distance: number,
    dt: number
  ): void;
  release(handle: PooledLightHandle | null): void;
  update(dt: number): void;
}

export interface IParticleEngine {
  emit(params: ParticleEmitParams): void;
  emitBurst(
    channel: ParticleChannel,
    center: THREE.Vector3,
    count: number,
    opts: {
      color: number | THREE.Color;
      colorAlt?: number | THREE.Color;
      speedMin: number;
      speedMax: number;
      upBias?: number;
      spread?: number;
      lifeMin: number;
      lifeMax: number;
      sizeMin: number;
      sizeMax: number;
      gravity?: number;
    }
  ): void;
  getLiveCount(): number;
  update(elapsed: number, dt: number): void;
}

export interface IGroundDecals {
  spawnScorch(pos: THREE.Vector3, radius: number, colorHex: number, duration?: number, style?: 'scorch' | 'frost' | 'cracks' | 'rune' | 'void'): void;
  update(dt: number, elapsed: number): void;
}

export interface VfxCoreContext {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly particles: IParticleEngine;
  readonly lights: ILightPool;
  readonly decals: IGroundDecals;
  readonly feedback: VfxCameraFeedback;
  emitHitZone(zone: AbilityHitZone): void;
  getGroundY(worldX: number, worldZ: number): number;
}
