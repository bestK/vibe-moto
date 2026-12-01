import * as THREE from 'three';
import type { AbilityCastParams, AbilityId } from '../types';
import type { VfxCoreContext } from '../core/VfxContext';

export abstract class AbilityBase {
  readonly id: AbilityId;
  readonly group = new THREE.Group();
  active = false;
  elapsed = 0;
  duration = 2.0;

  protected readonly ctx: VfxCoreContext;
  protected origin = new THREE.Vector3();
  protected target = new THREE.Vector3();
  protected dir = new THREE.Vector3(0, 0, -1);
  protected distance = 12;
  protected groundY = 0;
  protected powerScale = 1;
  protected radiusScale = 1;
  protected casterId = 'local';
  protected casterName = 'Player';
  protected isLocal = true;
  protected seed = 1;

  get isLocalCast(): boolean {
    return this.isLocal;
  }

  constructor(id: AbilityId, ctx: VfxCoreContext) {
    this.id = id;
    this.ctx = ctx;
    this.group.visible = false;
    this.group.name = `Ability_${id}`;
    ctx.scene.add(this.group);
  }

  cast(params: AbilityCastParams): void {
    this.active = true;
    this.elapsed = 0;
    this.origin.copy(params.origin);
    this.target.copy(params.target);
    this.groundY = params.groundY;
    this.powerScale = params.powerScale ?? 1;
    this.radiusScale = params.radiusScale ?? 1;
    this.casterId = params.casterId;
    this.casterName = params.casterName;
    this.isLocal = params.isLocal;
    this.seed = params.seed ?? Math.random() * 1000;

    this.dir.subVectors(this.target, this.origin);
    this.dir.y = 0;
    this.distance = this.dir.length();
    if (this.distance < 0.01) {
      this.dir.set(0, 0, -1);
      this.distance = 10;
      this.target.copy(this.origin).addScaledVector(this.dir, this.distance);
    } else {
      this.dir.divideScalar(this.distance);
    }

    this.group.visible = true;
    this.onCast(params);
  }

  update(dt: number, globalTime: number): boolean {
    if (!this.active) return false;
    this.elapsed += dt;
    this.onUpdate(dt, globalTime);
    if (this.elapsed >= this.duration) {
      this.stop();
      return false;
    }
    return true;
  }

  stop(): void {
    if (!this.active) return;
    this.active = false;
    this.group.visible = false;
    this.onStop();
  }

  dispose(): void {
    this.stop();
    this.group.parent?.remove(this.group);
    this.group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.geometry?.dispose();
        const mat = mesh.material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else mat?.dispose();
      }
    });
  }

  protected abstract onCast(params: AbilityCastParams): void;
  protected abstract onUpdate(dt: number, globalTime: number): void;
  protected onStop(): void {}
}
