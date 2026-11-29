import * as THREE from 'three';
import { commonGLSL, noiseGLSL } from '../shaders/glslLib';
import { ParticleShape, type ParticleShapeValue } from './VfxContext';

export interface GpuParticleSystemOptions {
  name: string;
  capacity?: number;
  shape?: ParticleShapeValue;
  additive?: boolean;
  curl?: boolean;
  stretch?: boolean;
  swirl?: boolean;
  attract?: boolean;
  lit?: boolean;
  defaultGravity?: number;
  drag?: number;
  turbulence?: number;
  turbFrequency?: number;
  turbSpeed?: number;
  endSize?: number;
  sizeIn?: number;
  fadeIn?: number;
  fadeOut?: number;
  opacity?: number;
  glow?: number;
  stretchFactor?: number;
  coreHot?: number;
  renderOrder?: number;
}

export interface GpuParticleSlotParams {
  position: THREE.Vector3;
  velocity?: THREE.Vector3;
  origin?: THREE.Vector3;
  color: THREE.Color | number;
  life: number;
  size: number;
  spin?: number;
  gravity?: number;
  time: number;
}

type AttrKey =
  | 'start'
  | 'origin'
  | 'velocity'
  | 'color'
  | 'spawn'
  | 'life'
  | 'size'
  | 'seed'
  | 'spin'
  | 'gravity';

const FLOATS: Record<AttrKey, number> = {
  start: 3,
  origin: 3,
  velocity: 3,
  color: 3,
  spawn: 1,
  life: 1,
  size: 1,
  seed: 1,
  spin: 1,
  gravity: 1,
};

const ATTR_KEYS = Object.keys(FLOATS) as AttrKey[];

const _tmpColor = new THREE.Color();

const PARTICLE_VERTEX = /* glsl */ `
  uniform float uTime;
  uniform float uDrag;
  uniform float uTurbulence;
  uniform float uTurbFrequency;
  uniform float uTurbSpeed;
  uniform float uSwirl;
  uniform float uSwirlExpand;
  uniform float uAttraction;
  uniform float uSizeScale;
  uniform float uEndSize;
  uniform float uSizeIn;
  uniform float uStretch;

  attribute vec3  aStart;
  attribute vec3  aOrigin;
  attribute vec3  aVelocity;
  attribute vec3  aColor;
  attribute float aSpawn;
  attribute float aLife;
  attribute float aSize;
  attribute float aSeed;
  attribute float aSpin;
  attribute float aGravity;

  varying vec2  vUv;
  varying float vT;
  varying float vSeed;
  varying vec3  vTint;
  varying vec3  vNormalish;

  ${noiseGLSL}

  void main() {
    vUv = uv;
    vSeed = aSeed;
    vTint = aColor;

    float age = uTime - aSpawn;
    float t = age / max(aLife, 1e-4);
    vT = t;

    // Cull dead particles before rasterization
    if (age < 0.0 || t > 1.0 || aLife <= 0.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }

    vec3 vel = aVelocity;
    float k = max(uDrag, 1e-3);
    float travel = (1.0 - exp(-k * age)) / k;
    vec3 pos = aStart + vel * travel + vec3(0.0, 0.5 * aGravity * age * age, 0.0);

    #ifdef USE_SWIRL
      vec3 anchor = aOrigin + vel * travel;
      vec3 rel = aStart - aOrigin;
      float ang = uSwirl * age + aSeed * 6.2831853;
      float c = cos(ang);
      float s = sin(ang);
      vec3 rotated = vec3(rel.x * c - rel.z * s, rel.y, rel.x * s + rel.z * c);
      rotated *= 1.0 + uSwirlExpand * t;
      pos = anchor + rotated + vec3(0.0, 0.5 * aGravity * age * age, 0.0);
    #endif

    #ifdef USE_ATTRACT
      vec3 toAnchor = aOrigin - pos;
      float pull = min(length(toAnchor), uAttraction * age * age * 0.5);
      pos += normalize(toAnchor + vec3(1e-5)) * pull;
    #endif

    #ifdef USE_CURL
      if (uTurbulence > 0.001) {
        pos += curlNoise(aStart * uTurbFrequency + vec3(0.0, uTime * uTurbSpeed, 0.0) + aSeed * 4.0)
               * uTurbulence * age;
      }
    #else
      if (uTurbulence > 0.001) {
        vec3 wobble = vec3(
          sin(age * 3.1 + aSeed * 41.0),
          cos(age * 2.3 + aSeed * 17.0),
          sin(age * 2.7 + aSeed * 73.0)
        );
        pos += wobble * uTurbulence * age * 0.45;
      }
    #endif

    vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);

    float grow = smoothstep(0.0, max(uSizeIn, 1e-3), t);
    float size = aSize * uSizeScale * mix(1.0, uEndSize, t) * grow;

    vec2 corner = position.xy * size;

    #ifdef USE_STRETCH
      vec3 instVel = vel * exp(-k * age) + vec3(0.0, aGravity * age, 0.0);
      vec3 velView = (modelViewMatrix * vec4(instVel, 0.0)).xyz;
      float spd = length(instVel);
      vec2 dir = normalize(velView.xy + vec2(1e-5, 0.0));
      vec2 perp = vec2(-dir.y, dir.x);
      float stretchAmt = clamp(1.0 + uStretch * spd, 1.0, 6.5);
      corner = dir * (position.y * size * stretchAmt) + perp * (position.x * size);
      vNormalish = vec3(dir, 0.25);
    #else
      float rot = aSpin * age + aSeed * 6.2831853;
      corner = rot2(rot) * corner;
      vNormalish = normalize(vec3(position.xy, 0.75));
    #endif

    mvPosition.xy += corner;
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const PARTICLE_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uGlow;
  uniform float uCoreHot;
  uniform float uFadeIn;
  uniform float uFadeOut;
  uniform vec3  uLightDir;

  varying vec2  vUv;
  varying float vT;
  varying float vSeed;
  varying vec3  vTint;
  varying vec3  vNormalish;

  ${noiseGLSL}
  ${commonGLSL}

  float shapeMask(vec2 uv) {
    vec2 c = (uv - 0.5) * 2.0;
    float d = length(c);

    #if SHAPE == 0                       // SOFT
      float soft = smoothstep(1.0, 0.0, d);
      return soft * soft;

    #elif SHAPE == 1                     // SMOKE
      float n = fbm3(vec3(c * 1.55, vSeed * 21.0 + uTime * 0.22));
      return smoothstep(1.0, 0.08, d + n * 0.42) * 0.88;

    #elif SHAPE == 2                     // STREAK
      float core = smoothstep(1.0, 0.0, abs(c.x) * 3.1);
      float len = smoothstep(1.0, 0.0, abs(c.y));
      return core * len;

    #elif SHAPE == 3                     // LEAF
      float w = max(0.0, 1.0 - c.y * c.y);
      float body = smoothstep(w * 0.64, w * 0.28, abs(c.x));
      float vein = smoothstep(0.06, 0.0, abs(c.x)) * 0.35;
      return clamp(body - vein * 0.35, 0.0, 1.0);

    #elif SHAPE == 4                     // CHIP
      float ang = atan(c.y, c.x);
      float r = 0.64 + 0.22 * sin(ang * 5.0 + vSeed * 30.0) + 0.1 * sin(ang * 9.0 - vSeed * 11.0);
      return smoothstep(r, r - 0.14, d);

    #else                                // RING
      float ring = smoothstep(0.16, 0.0, abs(d - 0.80));
      float glow = smoothstep(0.32, 0.0, abs(d - 0.80)) * 0.35;
      return clamp(ring + glow, 0.0, 1.0);
    #endif
  }

  void main() {
    if (vT < 0.0 || vT > 1.0) discard;

    float mask = shapeMask(vUv);
    if (mask <= 0.004) discard;

    float fade = smoothstep(0.0, max(uFadeIn, 1e-3), vT) *
                 (1.0 - smoothstep(clamp(uFadeOut, 0.0, 0.999), 1.0, vT));

    float alpha = mask * fade * uOpacity;
    if (alpha < 0.004) discard;

    // Hotter center early in lifetime, rich saturated tint through middle, darker cool-down late
    float hotMask = (1.0 - smoothstep(0.0, 0.45, vT)) * mask * uCoreHot;
    vec3 color = mix(vTint, vec3(1.0, 0.98, 0.94), clamp(hotMask, 0.0, 0.72));
    color *= mix(1.12, 0.72, vT);

    #ifdef USE_LIT
      float ndl = dot(normalize(vNormalish), uLightDir) * 0.5 + 0.5;
      color *= mix(0.55, 1.25, ndl);
    #endif

    color *= uGlow;

    gl_FragColor = vec4(color, clamp(alpha, 0.0, 1.0));
  }
`;

/**
 * Zero-texture instanced GPU ring-buffer particle system.
 * All motion (velocity, exponential drag, per-particle gravity, curl turbulence,
 * stretch/spin, size curve, fade) runs entirely in GPU shaders. CPU only writes
 * spawned ring-buffer slots and uploads dirty sub-ranges on flush().
 */
export class GpuParticleSystem {
  readonly name: string;
  readonly capacity: number;
  readonly defaultGravity: number;
  readonly geometry: THREE.InstancedBufferGeometry;
  readonly material: THREE.ShaderMaterial;
  readonly mesh: THREE.Mesh;

  private cursor = 0;
  private readonly data: Record<AttrKey, Float32Array>;
  private readonly attributes: Record<AttrKey, THREE.InstancedBufferAttribute>;
  private readonly dirtyRanges: Array<[number, number]> = [];
  private dirty = false;
  private visibleUntil = -Infinity;

  constructor(options: GpuParticleSystemOptions) {
    this.name = options.name;
    this.capacity = Math.max(32, options.capacity ?? 1600);
    this.defaultGravity = options.defaultGravity ?? -4.5;

    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute(
      'position',
      new THREE.BufferAttribute(
        new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]),
        3
      )
    );
    geometry.setAttribute(
      'uv',
      new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2)
    );
    geometry.setIndex(new THREE.BufferAttribute(new Uint16Array([0, 1, 2, 0, 2, 3]), 1));

    const data = {} as Record<AttrKey, Float32Array>;
    const attributes = {} as Record<AttrKey, THREE.InstancedBufferAttribute>;
    for (const key of ATTR_KEYS) {
      const itemSize = FLOATS[key];
      const array = new Float32Array(this.capacity * itemSize);
      const attr = new THREE.InstancedBufferAttribute(array, itemSize);
      attr.setUsage(THREE.DynamicDrawUsage);
      data[key] = array;
      attributes[key] = attr;
      const attrName = `a${key[0].toUpperCase()}${key.slice(1)}`;
      geometry.setAttribute(attrName, attr);
    }

    data.life.fill(0);
    data.spawn.fill(-1e4);
    geometry.instanceCount = this.capacity;
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);

    this.data = data;
    this.attributes = attributes;
    this.geometry = geometry;

    const defines: Record<string, string | number> = {
      SHAPE: options.shape ?? ParticleShape.SOFT,
    };
    if (options.curl) defines.USE_CURL = '';
    if (options.stretch) defines.USE_STRETCH = '';
    if (options.swirl) defines.USE_SWIRL = '';
    if (options.attract) defines.USE_ATTRACT = '';
    if (options.lit) defines.USE_LIT = '';

    const additive = options.additive ?? true;
    this.material = new THREE.ShaderMaterial({
      defines,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uDrag: { value: options.drag ?? 0.9 },
        uTurbulence: { value: options.turbulence ?? 0.45 },
        uTurbFrequency: { value: options.turbFrequency ?? 0.45 },
        uTurbSpeed: { value: options.turbSpeed ?? 0.35 },
        uSwirl: { value: 0 },
        uSwirlExpand: { value: 0.4 },
        uAttraction: { value: 0 },
        uSizeScale: { value: 1.0 },
        uEndSize: { value: options.endSize ?? 0.35 },
        uSizeIn: { value: options.sizeIn ?? 0.08 },
        uFadeIn: { value: options.fadeIn ?? 0.08 },
        uFadeOut: { value: options.fadeOut ?? 0.55 },
        uOpacity: { value: options.opacity ?? 1.0 },
        uGlow: { value: options.glow ?? (additive ? 1.55 : 1.0) },
        uCoreHot: { value: options.coreHot ?? (additive ? 0.55 : 0.0) },
        uStretch: { value: options.stretchFactor ?? 0.14 },
        uLightDir: { value: new THREE.Vector3(0.45, 0.82, 0.35).normalize() },
      },
      vertexShader: PARTICLE_VERTEX,
      fragmentShader: PARTICLE_FRAGMENT,
    });

    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.renderOrder = options.renderOrder ?? (additive ? 12 : 10);
    this.mesh.name = `GpuParticles_${this.name}`;
    this.mesh.visible = false;
  }

  get object3D(): THREE.Mesh {
    return this.mesh;
  }

  get uniforms(): Record<string, THREE.IUniform> {
    return this.material.uniforms;
  }

  /**
   * Write a single particle directly into the GPU ring buffer.
   */
  emitOne(p: GpuParticleSlotParams): void {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.capacity;
    this.markDirty(i);

    const i3 = i * 3;
    const d = this.data;

    d.start[i3 + 0] = p.position.x;
    d.start[i3 + 1] = p.position.y;
    d.start[i3 + 2] = p.position.z;

    const orig = p.origin ?? p.position;
    d.origin[i3 + 0] = orig.x;
    d.origin[i3 + 1] = orig.y;
    d.origin[i3 + 2] = orig.z;

    if (p.velocity) {
      d.velocity[i3 + 0] = p.velocity.x;
      d.velocity[i3 + 1] = p.velocity.y;
      d.velocity[i3 + 2] = p.velocity.z;
    } else {
      d.velocity[i3 + 0] = 0;
      d.velocity[i3 + 1] = 0;
      d.velocity[i3 + 2] = 0;
    }

    if (typeof p.color === 'number') {
      _tmpColor.setHex(p.color);
    } else {
      _tmpColor.copy(p.color);
    }
    d.color[i3 + 0] = _tmpColor.r;
    d.color[i3 + 1] = _tmpColor.g;
    d.color[i3 + 2] = _tmpColor.b;

    const life = Math.max(0.04, p.life);
    d.spawn[i] = p.time;
    d.life[i] = life;
    d.size[i] = Math.max(0.01, p.size);
    d.seed[i] = Math.random();
    d.spin[i] = p.spin ?? (Math.random() - 0.5) * 4.0;
    d.gravity[i] = p.gravity ?? this.defaultGravity;

    this.mesh.visible = true;
    const deathTime = p.time + life;
    if (deathTime > this.visibleUntil) {
      this.visibleUntil = deathTime;
    }
  }

  /**
   * High-throughput zero-allocation burst emission directly into the ring buffer.
   */
  emitRaw(
    px: number,
    py: number,
    pz: number,
    vx: number,
    vy: number,
    vz: number,
    r: number,
    g: number,
    b: number,
    life: number,
    size: number,
    spin: number,
    gravity: number,
    time: number
  ): void {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.capacity;
    this.markDirty(i);

    const i3 = i * 3;
    const d = this.data;

    d.start[i3 + 0] = px;
    d.start[i3 + 1] = py;
    d.start[i3 + 2] = pz;

    d.origin[i3 + 0] = px;
    d.origin[i3 + 1] = py;
    d.origin[i3 + 2] = pz;

    d.velocity[i3 + 0] = vx;
    d.velocity[i3 + 1] = vy;
    d.velocity[i3 + 2] = vz;

    d.color[i3 + 0] = r;
    d.color[i3 + 1] = g;
    d.color[i3 + 2] = b;

    const safeLife = Math.max(0.04, life);
    d.spawn[i] = time;
    d.life[i] = safeLife;
    d.size[i] = Math.max(0.01, size);
    d.seed[i] = Math.random();
    d.spin[i] = spin;
    d.gravity[i] = gravity;

    this.mesh.visible = true;
    const deathTime = time + safeLife;
    if (deathTime > this.visibleUntil) {
      this.visibleUntil = deathTime;
    }
  }

  countLive(elapsed: number): number {
    if (!this.mesh.visible) return 0;
    const { spawn, life } = this.data;
    let live = 0;
    for (let i = 0; i < this.capacity; i++) {
      const age = elapsed - spawn[i];
      if (age >= 0 && age <= life[i]) live++;
    }
    return live;
  }

  /**
   * Update uniform time and upload only dirty ring-buffer sub-ranges to the GPU.
   */
  flush(elapsed: number): void {
    this.material.uniforms.uTime.value = elapsed;

    if (this.mesh.visible && elapsed > this.visibleUntil) {
      if (this.countLive(elapsed) === 0) {
        this.mesh.visible = false;
      } else {
        this.visibleUntil = elapsed + 0.25;
      }
    }

    if (!this.dirty) return;

    for (let k = 0; k < ATTR_KEYS.length; k++) {
      const key = ATTR_KEYS[k];
      const itemSize = FLOATS[key];
      const attr = this.attributes[key];
      attr.clearUpdateRanges();
      for (let r = 0; r < this.dirtyRanges.length; r++) {
        const [start, count] = this.dirtyRanges[r];
        attr.addUpdateRange(start * itemSize, count * itemSize);
      }
      attr.needsUpdate = true;
    }

    this.dirtyRanges.length = 0;
    this.dirty = false;
  }

  reset(): void {
    this.data.life.fill(0);
    this.data.spawn.fill(-1e4);
    for (let k = 0; k < ATTR_KEYS.length; k++) {
      const attr = this.attributes[ATTR_KEYS[k]];
      attr.clearUpdateRanges();
      attr.needsUpdate = true;
    }
    this.dirtyRanges.length = 0;
    this.dirty = false;
    this.cursor = 0;
    this.visibleUntil = -Infinity;
    this.mesh.visible = false;
  }

  dispose(): void {
    this.mesh.parent?.remove(this.mesh);
    this.geometry.dispose();
    this.material.dispose();
  }

  private markDirty(index: number): void {
    this.dirty = true;
    const last = this.dirtyRanges[this.dirtyRanges.length - 1];
    if (last && index === last[0] + last[1]) {
      last[1]++;
    } else {
      this.dirtyRanges.push([index, 1]);
    }
  }
}
