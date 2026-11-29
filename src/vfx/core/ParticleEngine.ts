import * as THREE from 'three';
import {
  GpuParticleSystem,
  type GpuParticleSystemOptions,
} from './GpuParticleSystem';
import {
  ParticleShape,
  type IParticleEngine,
  type ParticleChannel,
  type ParticleEmitParams,
} from './VfxContext';

const _cA = new THREE.Color();
const _cB = new THREE.Color();
const _cMix = new THREE.Color();

/**
 * Multi-channel GPU particle engine implementing `IParticleEngine`.
 * Owns 6 pooled zero-texture instanced GPU particle channels:
 * - 'soft':   glowing embers, energy motes, orbs (additive, curl turbulence)
 * - 'smoke':  daylight-readable billowing clouds (normal blend, lit, curl turbulence)
 * - 'spark':  velocity-stretched electric & impact sparks (additive, stretched)
 * - 'debris': angular rock/ice/metal fragments (normal blend, lit, heavy gravity)
 * - 'ring':   expanding shockwave halos (additive)
 * - 'leaf':   floating leaves/petals/feathers (normal blend, lit, buoyant curl)
 */
export class ParticleEngine implements IParticleEngine {
  private readonly scene: THREE.Scene;
  private readonly channels: Record<ParticleChannel, GpuParticleSystem>;
  private readonly allSystems: GpuParticleSystem[] = [];
  private readonly customSystems = new Map<string, GpuParticleSystem>();

  private densityScale = 1.0;
  private elapsed = 0;
  private cachedLiveCount = 0;
  private liveCountTimer = 0;

  constructor(scene: THREE.Scene) {
    this.scene = scene;

    this.channels = {
      soft: this.register(
        new GpuParticleSystem({
          name: 'soft',
          capacity: 3200,
          shape: ParticleShape.SOFT,
          additive: true,
          curl: true,
          defaultGravity: -1.4,
          drag: 1.15,
          turbulence: 0.55,
          turbFrequency: 0.45,
          endSize: 0.22,
          sizeIn: 0.06,
          fadeIn: 0.07,
          fadeOut: 0.45,
          glow: 1.65,
          coreHot: 0.55,
          renderOrder: 12,
        })
      ),
      smoke: this.register(
        new GpuParticleSystem({
          name: 'smoke',
          capacity: 1800,
          shape: ParticleShape.SMOKE,
          additive: false,
          curl: true,
          lit: true,
          defaultGravity: 1.25,
          drag: 1.55,
          turbulence: 0.75,
          turbFrequency: 0.32,
          endSize: 2.35,
          sizeIn: 0.12,
          fadeIn: 0.12,
          fadeOut: 0.45,
          opacity: 0.72,
          glow: 0.96,
          coreHot: 0.0,
          renderOrder: 10,
        })
      ),
      spark: this.register(
        new GpuParticleSystem({
          name: 'spark',
          capacity: 3200,
          shape: ParticleShape.STREAK,
          additive: true,
          stretch: true,
          defaultGravity: -9.5,
          drag: 0.75,
          turbulence: 0.15,
          endSize: 0.24,
          sizeIn: 0.02,
          fadeIn: 0.02,
          fadeOut: 0.42,
          glow: 2.05,
          coreHot: 0.68,
          stretchFactor: 0.16,
          renderOrder: 13,
        })
      ),
      debris: this.register(
        new GpuParticleSystem({
          name: 'debris',
          capacity: 1200,
          shape: ParticleShape.CHIP,
          additive: false,
          lit: true,
          defaultGravity: -14.5,
          drag: 0.35,
          turbulence: 0.08,
          endSize: 0.6,
          sizeIn: 0.03,
          fadeIn: 0.02,
          fadeOut: 0.72,
          opacity: 0.95,
          glow: 1.0,
          coreHot: 0.0,
          renderOrder: 11,
        })
      ),
      ring: this.register(
        new GpuParticleSystem({
          name: 'ring',
          capacity: 480,
          shape: ParticleShape.RING,
          additive: true,
          defaultGravity: 0.0,
          drag: 0.45,
          turbulence: 0.0,
          endSize: 3.6,
          sizeIn: 0.04,
          fadeIn: 0.04,
          fadeOut: 0.35,
          glow: 1.75,
          coreHot: 0.4,
          renderOrder: 13,
        })
      ),
      leaf: this.register(
        new GpuParticleSystem({
          name: 'leaf',
          capacity: 1200,
          shape: ParticleShape.LEAF,
          additive: false,
          curl: true,
          lit: true,
          defaultGravity: -1.1,
          drag: 1.75,
          turbulence: 1.25,
          turbFrequency: 0.38,
          endSize: 0.75,
          sizeIn: 0.08,
          fadeIn: 0.08,
          fadeOut: 0.65,
          opacity: 0.92,
          glow: 1.08,
          coreHot: 0.0,
          renderOrder: 11,
        })
      ),
    };
  }

  getChannel(channel: ParticleChannel): GpuParticleSystem {
    return this.channels[channel];
  }

  getCustom(name: string, options: Omit<GpuParticleSystemOptions, 'name'>): GpuParticleSystem {
    let sys = this.customSystems.get(name);
    if (!sys) {
      sys = this.register(new GpuParticleSystem({ name, ...options }));
      this.customSystems.set(name, sys);
    }
    return sys;
  }

  setDensityScale(scale: number): void {
    this.densityScale = THREE.MathUtils.clamp(scale, 0.15, 2.0);
  }

  getDensityScale(): number {
    return this.densityScale;
  }

  emit(params: ParticleEmitParams): void {
    const sys = this.channels[params.channel];
    if (!sys) return;
    if (this.densityScale < 0.999 && Math.random() > this.densityScale) {
      return;
    }
    sys.emitOne({
      position: params.position,
      velocity: params.velocity,
      origin: params.origin,
      color: params.color,
      life: params.life,
      size: params.size,
      spin: params.spin,
      time: this.elapsed,
    });
  }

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
  ): void {
    const sys = this.channels[channel];
    if (!sys || count <= 0) return;

    const scaledCount = Math.min(
      sys.capacity,
      Math.max(1, Math.round(count * this.densityScale))
    );

    if (typeof opts.color === 'number') {
      _cA.setHex(opts.color);
    } else {
      _cA.copy(opts.color);
    }

    const hasAlt = opts.colorAlt !== undefined;
    if (hasAlt) {
      if (typeof opts.colorAlt === 'number') {
        _cB.setHex(opts.colorAlt);
      } else {
        _cB.copy(opts.colorAlt!);
      }
    }

    const spread = opts.spread ?? 0.35;
    const upBias = opts.upBias ?? 0.35;
    const speedSpan = Math.max(0, opts.speedMax - opts.speedMin);
    const lifeSpan = Math.max(0, opts.lifeMax - opts.lifeMin);
    const sizeSpan = Math.max(0, opts.sizeMax - opts.sizeMin);
    const gravity = opts.gravity ?? sys.defaultGravity;
    const cx = center.x;
    const cy = center.y;
    const cz = center.z;
    const now = this.elapsed;

    for (let i = 0; i < scaledCount; i++) {
      // Uniform-ish spherical direction with upward bias
      const theta = Math.random() * Math.PI * 2;
      const u = Math.random() * 2 - 1;
      const s = Math.sqrt(Math.max(0, 1 - u * u));
      let dx = s * Math.cos(theta);
      let dy = u + upBias;
      let dz = s * Math.sin(theta);
      const invLen = 1 / Math.max(1e-4, Math.hypot(dx, dy, dz));
      dx *= invLen;
      dy *= invLen;
      dz *= invLen;

      const speed = opts.speedMin + Math.random() * speedSpan;
      const ox = spread > 0 ? (Math.random() - 0.5) * 2 * spread : 0;
      const oy = spread > 0 ? (Math.random() - 0.5) * 2 * spread : 0;
      const oz = spread > 0 ? (Math.random() - 0.5) * 2 * spread : 0;

      let r = _cA.r;
      let g = _cA.g;
      let b = _cA.b;
      if (hasAlt) {
        _cMix.copy(_cA).lerp(_cB, Math.random());
        r = _cMix.r;
        g = _cMix.g;
        b = _cMix.b;
      }

      const life = opts.lifeMin + Math.random() * lifeSpan;
      const size = opts.sizeMin + Math.random() * sizeSpan;
      const spin = (Math.random() - 0.5) * 5.0;

      sys.emitRaw(
        cx + ox,
        cy + oy,
        cz + oz,
        dx * speed,
        dy * speed,
        dz * speed,
        r,
        g,
        b,
        life,
        size,
        spin,
        gravity,
        now
      );
    }
  }

  getLiveCount(): number {
    return this.cachedLiveCount;
  }

  update(elapsed: number, dt: number): void {
    this.elapsed = elapsed;
    for (let i = 0; i < this.allSystems.length; i++) {
      this.allSystems[i].flush(elapsed);
    }

    // Recompute live count at ~5 Hz for HUD without scanning buffers every frame
    this.liveCountTimer += Math.max(0, dt);
    if (this.liveCountTimer >= 0.2) {
      this.liveCountTimer = 0;
      let live = 0;
      for (let i = 0; i < this.allSystems.length; i++) {
        live += this.allSystems[i].countLive(elapsed);
      }
      this.cachedLiveCount = live;
    }
  }

  reset(): void {
    for (let i = 0; i < this.allSystems.length; i++) {
      this.allSystems[i].reset();
    }
    this.cachedLiveCount = 0;
  }

  dispose(): void {
    for (let i = 0; i < this.allSystems.length; i++) {
      this.allSystems[i].dispose();
    }
    this.allSystems.length = 0;
    this.customSystems.clear();
  }

  private register(sys: GpuParticleSystem): GpuParticleSystem {
    this.scene.add(sys.object3D);
    this.allSystems.push(sys);
    return sys;
  }
}
