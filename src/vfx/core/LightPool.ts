import * as THREE from 'three';
import type { ILightPool, PooledLightHandle } from './VfxContext';

const DEFAULT_POOL_SIZE = 6;
const DEFAULT_DISTANCE = 14;

function expDamp(current: number, target: number, lambda: number, dt: number): number {
  if (dt <= 0) return current;
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

/**
 * Fixed pool of pre-parked PointLights shared by all abilities and item VFX.
 * Lights are added to the scene once at boot at intensity 0 and never removed,
 * eliminating Three.js shader program recompilation hitches during combat.
 */
export class LightPool implements ILightPool {
  private readonly entries: PooledLightHandle[] = [];
  private intensityScale = 1.0;

  constructor(scene: THREE.Scene, poolSize = DEFAULT_POOL_SIZE) {
    for (let i = 0; i < poolSize; i++) {
      const light = new THREE.PointLight(0xffffff, 0, DEFAULT_DISTANCE, 2);
      light.castShadow = false;
      light.intensity = 0;
      light.visible = true;
      light.name = `VfxPooledLight_${i}`;
      scene.add(light);
      this.entries.push({ light, inUse: false, target: 0 });
    }
  }

  setIntensityScale(scale: number): void {
    this.intensityScale = Math.max(0, scale);
  }

  acquire(): PooledLightHandle | null {
    for (let i = 0; i < this.entries.length; i++) {
      const entry = this.entries[i];
      if (!entry.inUse) {
        entry.inUse = true;
        entry.target = 0;
        entry.light.intensity = 0;
        return entry;
      }
    }
    return null;
  }

  set(
    handle: PooledLightHandle | null,
    position: THREE.Vector3,
    color: THREE.Color | number,
    intensity: number,
    distance: number,
    dt: number
  ): void {
    if (!handle) return;
    handle.light.position.copy(position);
    if (typeof color === 'number') {
      handle.light.color.setHex(color);
    } else {
      handle.light.color.copy(color);
    }
    handle.target = Math.max(0, intensity) * this.intensityScale;
    handle.light.intensity = expDamp(handle.light.intensity, handle.target, 18.0, Math.max(dt, 1 / 120));
    handle.light.distance = Math.max(0.5, distance);
  }

  release(handle: PooledLightHandle | null): void {
    if (!handle) return;
    handle.inUse = false;
    handle.target = 0;
  }

  update(dt: number): void {
    for (let i = 0; i < this.entries.length; i++) {
      const entry = this.entries[i];
      if (!entry.inUse && entry.light.intensity > 0.001) {
        entry.light.intensity = expDamp(entry.light.intensity, 0, 11.0, dt);
        if (entry.light.intensity <= 0.002) {
          entry.light.intensity = 0;
        }
      }
    }
  }

  reset(): void {
    for (let i = 0; i < this.entries.length; i++) {
      const entry = this.entries[i];
      entry.inUse = false;
      entry.target = 0;
      entry.light.intensity = 0;
    }
  }

  dispose(): void {
    for (let i = 0; i < this.entries.length; i++) {
      const light = this.entries[i].light;
      light.parent?.remove(light);
      light.dispose();
    }
    this.entries.length = 0;
  }
}
