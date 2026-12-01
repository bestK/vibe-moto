import * as THREE from 'three';
import { commonGLSL, noiseGLSL } from '../shaders/glslLib';
import type { IGroundDecals } from './VfxContext';

export type DecalStyle = 'scorch' | 'frost' | 'cracks' | 'rune' | 'void';

const STYLE_ID: Readonly<Record<DecalStyle, number>> = {
  scorch: 0,
  frost: 1,
  cracks: 2,
  rune: 3,
  void: 4,
};

const MAX_ACTIVE_DECALS = 44;

interface DecalInstance {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.ShaderMaterial;
  readonly style: DecalStyle;
  age: number;
  duration: number;
  radius: number;
}

const DECAL_VERTEX = /* glsl */ `
  uniform vec3 uLightDir;
  varying vec2 vUv;
  varying vec3 vLight;

  void main() {
    vUv = uv;
    vec3 ax = normalize(modelMatrix[0].xyz);
    vec3 ay = normalize(modelMatrix[1].xyz);
    vec3 az = normalize(modelMatrix[2].xyz);
    vLight = normalize(vec3(dot(uLightDir, ax), dot(uLightDir, ay), -dot(uLightDir, az)));
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const DECAL_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uAge;
  uniform float uSeed;
  uniform float uRadius;
  uniform vec3  uColorA;
  uniform vec3  uColorB;

  varying vec2 vUv;
  varying vec3 vLight;

  ${noiseGLSL}
  ${commonGLSL}

  #define TAU 6.28318530718

  float snowDepth(vec2 q, float seed) {
    float drift = fbm3(vec3(q * 0.85, seed)) * 0.5 + 0.5;
    vec2 cell = voronoi2(q * 1.9 + seed * 7.0);
    float slabs = smoothstep(0.0, 0.55, cell.x) * 0.32 + cell.y * 0.14;
    float grain = snoise01(vec3(q * 9.0, seed * 3.0)) * 0.14;
    return drift * 0.58 + slabs + grain;
  }

  void main() {
    vec2 c = (vUv - 0.5) * 2.0;
    float d = length(c);
    if (d > 1.0) discard;

    float fadeIn = smoothstep(0.0, 0.08, uAge);
    float fadeOut = 1.0 - smoothstep(0.58, 1.0, uAge);
    float lifeFade = fadeIn * fadeOut;

    float alpha = 0.0;
    vec3 color = uColorA;

    #if DECAL_STYLE == 0                             /* SCORCH */
      // Crisp charred blast scar: dense soot core, sharp fbm-torn rim, radial soot splatter rays,
      // fine ash grain and briefly glowing embers that cool to charcoal.
      float n = fbm3(vec3(c * 2.4, uSeed * 13.0));
      float nFine = snoise01(vec3(c * 11.0, uSeed * 5.0));
      float ang = atan(c.y, c.x);
      float rays = pow(max(0.0, snoise(vec3(cos(ang) * 2.2, sin(ang) * 2.2, uSeed * 7.0))), 1.6);
      float reach = d + n * 0.36 - rays * 0.22 * smoothstep(0.35, 0.9, d);
      float burn = 1.0 - smoothstep(0.62, 0.78, reach);
      float coreSoot = 1.0 - smoothstep(0.0, 0.5, d + n * 0.2);
      float rim = smoothstep(0.5, 0.7, reach) * burn;
      float emberField = max(0.0, snoise(vec3(c * 5.8, uSeed * 9.0 + uTime * 0.35)));
      float embers = pow(emberField, 3.6) * (1.0 - smoothstep(0.15, 0.8, d));
      float cool = 1.0 - smoothstep(0.0, 0.65, uAge);
      alpha = clamp(burn * (0.78 + coreSoot * 0.2) * (0.86 + nFine * 0.14), 0.0, 0.97) * lifeFade;
      vec3 soot = mix(vec3(0.018, 0.016, 0.017), vec3(0.06, 0.045, 0.035), rim * 0.8 + nFine * 0.15);
      color = mix(soot, uColorB, embers * cool);
      color += uColorB * embers * 2.4 * cool;

    #elif DECAL_STYLE == 1                           /* FROST */
      float seed = uSeed * 37.0;
      vec2 q = c * max(0.5, uRadius);
      vec2 warp = vec2(fbm3(vec3(q * 0.55, seed)), fbm3(vec3(q * 0.55, seed + 5.7))) * 0.4;
      float lobes = fbm3(vec3(q * 0.8 + warp, seed + 13.0));
      float grow = pow(clamp(uAge * 2.8, 0.0, 1.0), 0.35);
      float reach = d * (1.0 - lobes * 0.38);
      float cover = smoothstep(grow, grow - 0.36, reach);
      if (cover < 0.004) discard;

      float e = 0.16;
      float h  = snowDepth(q, seed);
      float hx = snowDepth(q + vec2(e, 0.0), seed);
      float hy = snowDepth(q + vec2(0.0, e), seed);
      vec3 nrm = normalize(vec3((h - hx) / e * 0.32, 1.0, (h - hy) / e * 0.32));
      float lambert = clamp(dot(nrm, normalize(vLight)), 0.0, 1.0);
      float shade = 0.42 + 0.58 * pow(lambert, 0.8);

      float lie = smoothstep(0.10, 0.52, cover * (0.36 + 0.76 * h));
      alpha = lie * fadeOut * 0.92;
      color = mix(uColorA * 0.65, mix(uColorB, vec3(1.0), 0.55), shade);

      float glint = smoothstep(0.88, 1.0, snoise01(vec3(q * 8.5, floor(uTime * 6.0) * 0.37 + seed)));
      color += glint * pow(lambert, 2.0) * 1.45 * (1.0 - smoothstep(0.0, 0.72, uAge));

      float lip = smoothstep(0.10, 0.0, abs(reach - grow)) * (1.0 - smoothstep(0.0, 0.45, uAge));
      color = mix(color, mix(uColorB, vec3(1.0), 0.65), lip * 0.6);
      alpha = clamp(alpha + lip * cover * 0.25 * fadeOut, 0.0, 1.0);

    #elif DECAL_STYLE == 2                           /* CRACKS */
      vec2 warp = vec2(fbm3(vec3(c * 2.2, uSeed * 4.0)), fbm3(vec3(c * 2.2 + 5.1, uSeed * 8.0))) * 0.24;
      float branch = ridged(vec3((c + warp) * 3.1, uSeed * 6.0));
      float spread = smoothstep(0.0, 0.28, uAge);
      float radial = smoothstep(spread, spread * 0.25, d);
      float crater = smoothstep(0.88, 0.18, d + warp.x * 0.35) * 0.48;
      float crack = smoothstep(0.62, 0.88, branch) * radial;
      float hot = crack * (1.0 - smoothstep(0.08, 0.78, uAge));

      alpha = clamp((crater + crack * 0.98) * fadeOut, 0.0, 1.0);
      color = mix(vec3(0.03, 0.025, 0.024), uColorB, clamp(hot * 1.2, 0.0, 1.0));
      color += uColorB * hot * 2.3;

    #elif DECAL_STYLE == 3                           /* RUNE */
      float ang = atan(c.y, c.x);
      float spin = uTime * 0.55;
      float outerRing = smoothstep(0.055, 0.0, abs(d - 0.88));
      float innerRing = smoothstep(0.04, 0.0, abs(d - 0.62));
      float coreRing  = smoothstep(0.035, 0.0, abs(d - 0.26));

      // Rotating arcane ticks & 6-point star sigil
      float tickPhase = fract((ang / TAU + 0.5) * 18.0 + spin * 0.4);
      float ticks = (1.0 - smoothstep(0.18, 0.26, tickPhase)) *
                    smoothstep(0.64, 0.70, d) * smoothstep(0.87, 0.81, d);
      float hex = smoothstep(0.04, 0.0, abs(cos((ang + spin) * 3.0) * 0.58 - d)) *
                  smoothstep(0.86, 0.22, d);
      float wash = smoothstep(0.92, 0.15, d) * 0.22 * (0.7 + 0.3 * sin(uTime * 4.0 - d * 9.0));

      float pattern = clamp(outerRing + innerRing * 0.9 + coreRing + ticks * 0.8 + hex * 0.75 + wash, 0.0, 1.0);
      float pulse = 0.82 + 0.28 * sin(uTime * 5.0 + uSeed * 12.0);
      alpha = pattern * lifeFade * 0.92;
      color = mix(uColorA, uColorB, clamp(outerRing + coreRing + hex, 0.0, 1.0)) * (1.45 * pulse);

    #else                                            /* VOID */
      float ang = atan(c.y, c.x);
      float swirl = ang + 3.2 * (1.0 - d) - uTime * 1.4;
      vec2 sp = vec2(cos(swirl), sin(swirl)) * d;
      float rift = fbm3(vec3(sp * 3.4, uSeed * 11.0 + uTime * 0.35));
      float well = smoothstep(0.95, 0.22, d + rift * 0.22);
      float horizon = smoothstep(0.14, 0.0, abs(d - 0.66 + rift * 0.12));
      vec2 cell = voronoi2(sp * 4.8 + uSeed * 19.0);
      float veins = smoothstep(0.18, 0.0, cell.x) * smoothstep(0.95, 0.25, d);

      alpha = clamp((well * 0.9 + horizon * 0.85) * lifeFade, 0.0, 1.0);
      vec3 darkCore = vec3(0.03, 0.015, 0.06);
      color = mix(darkCore, uColorA, veins * 0.75);
      color += uColorB * (horizon * 2.1 + veins * 0.95);
    #endif

    if (alpha < 0.004) discard;
    gl_FragColor = vec4(color, clamp(alpha, 0.0, 1.0));
  }
`;

// ---------------------------------------------------------------------------
// Tire drift skidmarks: pooled world-anchored rubber streak segments (1 instanced draw call)
// ---------------------------------------------------------------------------
const SKID_MAX_SEGMENTS = 512;
const SKID_LIFETIME = 10.0;

const SKID_VERTEX = /* glsl */ `
  attribute vec2 aSkid; // x = spawn time, y = intensity
  uniform float uTime;
  varying vec2 vUv;
  varying float vAlpha;
  varying vec3 vWorld;
  void main() {
    vUv = uv;
    float age = uTime - aSkid.x;
    float life = 1.0 - smoothstep(${(SKID_LIFETIME * 0.55).toFixed(2)}, ${SKID_LIFETIME.toFixed(2)}, age);
    vAlpha = aSkid.y * life * step(0.0, age);
    vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const SKID_FRAGMENT = /* glsl */ `
  varying vec2 vUv;
  varying float vAlpha;
  varying vec3 vWorld;
  float skidHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  void main() {
    if (vAlpha < 0.004) discard;
    float x = vUv.x * 2.0 - 1.0;
    // Crisp rubber edges with slightly feathered border
    float edge = 1.0 - smoothstep(0.72, 1.0, abs(x));
    // Longitudinal tread-rib streaks + world-space grain so the mark reads as smeared rubber
    float ribs = 0.72 + 0.28 * sin(vUv.x * 31.4159);
    float grain = 0.8 + 0.2 * skidHash(floor(vWorld.xz * 18.0));
    float a = clamp(vAlpha * edge * ribs * grain, 0.0, 0.92);
    gl_FragColor = vec4(vec3(0.014, 0.014, 0.016), a);
  }
`;

export class TireSkidmarks {
  readonly mesh: THREE.InstancedMesh;
  private readonly skidAttr: THREE.InstancedBufferAttribute;
  private readonly material: THREE.ShaderMaterial;
  private cursor = 0;
  private used = 0;
  private readonly tmpM = new THREE.Matrix4();
  private readonly tmpQ = new THREE.Quaternion();
  private readonly tmpP = new THREE.Vector3();
  private readonly tmpS = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);

  constructor(parent: THREE.Object3D) {
    const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const skid = new Float32Array(SKID_MAX_SEGMENTS * 2);
    for (let i = 0; i < SKID_MAX_SEGMENTS; i++) skid[i * 2] = -1e6;
    this.skidAttr = new THREE.InstancedBufferAttribute(skid, 2);
    this.skidAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aSkid', this.skidAttr);
    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -3,
      toneMapped: false,
      uniforms: { uTime: { value: 0 } },
      vertexShader: SKID_VERTEX,
      fragmentShader: SKID_FRAGMENT,
    });
    this.mesh = new THREE.InstancedMesh(geo, this.material, SKID_MAX_SEGMENTS);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.mesh.name = 'VfxTireSkidmarks';
    parent.add(this.mesh);
  }

  setTime(t: number): void {
    this.material.uniforms.uTime.value = t;
  }

  /** Adds one rubber streak segment between two points given in the parent's local space. */
  addSegment(a: THREE.Vector3, b: THREE.Vector3, width: number, intensity: number, now: number): void {
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.sqrt(dx * dx + dz * dz);
    if (len < 0.02 || len > 6) return;
    const i = this.cursor;
    this.tmpP.set((a.x + b.x) * 0.5, (a.y + b.y) * 0.5 + 0.03, (a.z + b.z) * 0.5);
    this.tmpQ.setFromAxisAngle(this.up, Math.atan2(dx, dz));
    this.tmpS.set(width, 1, len + width * 0.35);
    this.tmpM.compose(this.tmpP, this.tmpQ, this.tmpS);
    this.mesh.setMatrixAt(i, this.tmpM);
    this.skidAttr.setXY(i, now, Math.max(0, Math.min(1, intensity)));
    this.cursor = (this.cursor + 1) % SKID_MAX_SEGMENTS;
    this.used = Math.min(SKID_MAX_SEGMENTS, this.used + 1);
    this.mesh.count = this.used;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.skidAttr.needsUpdate = true;
  }

  clear(): void {
    this.cursor = 0;
    this.used = 0;
    this.mesh.count = 0;
  }

  dispose(): void {
    this.mesh.parent?.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}

let _activeGroundDecals: GroundDecals | null = null;

/**
 * Pooled procedural GLSL ground decals implementing `IGroundDecals`.
 * Supports 'scorch', 'frost', 'cracks', 'rune', and 'void' with polygonOffset
 * so decals render cleanly over roads and terrain with zero z-fighting.
 */
export class GroundDecals implements IGroundDecals {
  readonly group: THREE.Group;
  private readonly geometry: THREE.PlaneGeometry;
  private readonly pools = new Map<DecalStyle, DecalInstance[]>();
  private readonly active: DecalInstance[] = [];

  readonly skidmarks: TireSkidmarks;
  private lastElapsed = 0;
  private readonly tmpA = new THREE.Vector3();
  private readonly tmpB = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.group = new THREE.Group();
    this.group.name = 'VfxGroundDecals';
    scene.add(this.group);

    this.geometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.skidmarks = new TireSkidmarks(this.group);
    _activeGroundDecals = this;
  }

  /** The most recently constructed live decal system (lets vehicle visuals lay world-anchored skidmarks). */
  static getActive(): GroundDecals | null {
    return _activeGroundDecals;
  }

  /**
   * Lays a crisp dark rubber skidmark segment between two WORLD-space points (e.g. consecutive rear-tire
   * contact positions). Converted into the floating-origin-stable decal space so marks stay put on the asphalt.
   */
  spawnSkidSegmentWorld(from: THREE.Vector3, to: THREE.Vector3, width = 0.16, intensity = 0.85): void {
    this.group.updateWorldMatrix(true, false);
    this.tmpA.copy(from);
    this.tmpB.copy(to);
    this.group.worldToLocal(this.tmpA);
    this.group.worldToLocal(this.tmpB);
    this.skidmarks.addSegment(this.tmpA, this.tmpB, width, intensity, this.lastElapsed);
  }

  spawnScorch(
    pos: THREE.Vector3,
    radius: number,
    colorHex: number,
    duration = 3.2,
    style: DecalStyle = 'scorch'
  ): void {
    // Enforce active cap by recycling oldest decal
    if (this.active.length >= MAX_ACTIVE_DECALS) {
      const oldest = this.active.shift();
      if (oldest) this.release(oldest);
    }

    const decal = this.acquire(style);
    const u = decal.material.uniforms;

    decal.age = 0;
    decal.duration = Math.max(0.15, duration);
    decal.radius = Math.max(0.4, radius);

    u.uAge.value = 0;
    u.uSeed.value = Math.random();
    u.uRadius.value = decal.radius;

    const accent = new THREE.Color(colorHex);
    if (style === 'scorch') {
      (u.uColorA.value as THREE.Color).setRGB(0.02, 0.018, 0.018);
      (u.uColorB.value as THREE.Color).copy(accent);
    } else if (style === 'frost') {
      (u.uColorA.value as THREE.Color).copy(accent).lerp(new THREE.Color(0x6fb8e8), 0.35);
      (u.uColorB.value as THREE.Color).copy(accent).lerp(new THREE.Color(0xeef9ff), 0.6);
    } else if (style === 'cracks') {
      (u.uColorA.value as THREE.Color).setRGB(0.08, 0.06, 0.055);
      (u.uColorB.value as THREE.Color).copy(accent);
    } else if (style === 'rune') {
      (u.uColorA.value as THREE.Color).copy(accent);
      (u.uColorB.value as THREE.Color).copy(accent).lerp(new THREE.Color(0xffffff), 0.5);
    } else {
      (u.uColorA.value as THREE.Color).copy(accent).multiplyScalar(0.55);
      (u.uColorB.value as THREE.Color).copy(accent).lerp(new THREE.Color(0xe8c5ff), 0.35);
    }

    decal.mesh.position.set(pos.x, pos.y + 0.04, pos.z);
    decal.mesh.rotation.set(0, Math.random() * Math.PI * 2, 0);
    decal.mesh.scale.set(decal.radius * 2, 1, decal.radius * 2);
    decal.mesh.visible = true;

    this.group.add(decal.mesh);
    this.active.push(decal);
  }

  update(dt: number, elapsed: number): void {
    this.lastElapsed = elapsed;
    this.skidmarks.setTime(elapsed);
    for (let i = this.active.length - 1; i >= 0; i--) {
      const decal = this.active[i];
      decal.age += dt;
      const t = decal.age / decal.duration;
      const u = decal.material.uniforms;
      u.uTime.value = elapsed;
      u.uAge.value = Math.min(1, t);

      if (t >= 1) {
        this.active.splice(i, 1);
        this.release(decal);
      }
    }
  }

  getActiveCount(): number {
    return this.active.length;
  }

  clear(): void {
    for (let i = 0; i < this.active.length; i++) {
      this.release(this.active[i]);
    }
    this.active.length = 0;
    this.skidmarks.clear();
  }

  dispose(): void {
    this.clear();
    for (const pool of this.pools.values()) {
      for (let i = 0; i < pool.length; i++) {
        pool[i].material.dispose();
      }
      pool.length = 0;
    }
    this.pools.clear();
    this.geometry.dispose();
    this.skidmarks.dispose();
    if (_activeGroundDecals === this) _activeGroundDecals = null;
    this.group.parent?.remove(this.group);
  }

  private acquire(style: DecalStyle): DecalInstance {
    let pool = this.pools.get(style);
    if (!pool) {
      pool = [];
      this.pools.set(style, pool);
    }
    const recycled = pool.pop();
    if (recycled) return recycled;
    return this.createInstance(style);
  }

  private release(decal: DecalInstance): void {
    decal.mesh.visible = false;
    this.group.remove(decal.mesh);
    let pool = this.pools.get(decal.style);
    if (!pool) {
      pool = [];
      this.pools.set(decal.style, pool);
    }
    pool.push(decal);
  }

  private createInstance(style: DecalStyle): DecalInstance {
    const additive = style === 'rune';
    const material = new THREE.ShaderMaterial({
      defines: { DECAL_STYLE: STYLE_ID[style] },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -4,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uAge: { value: 0 },
        uSeed: { value: Math.random() },
        uRadius: { value: 2.0 },
        uLightDir: { value: new THREE.Vector3(0.45, 0.82, 0.35).normalize() },
        uColorA: { value: new THREE.Color(0x141010) },
        uColorB: { value: new THREE.Color(0xff6b24) },
      },
      vertexShader: DECAL_VERTEX,
      fragmentShader: DECAL_FRAGMENT,
    });

    const mesh = new THREE.Mesh(this.geometry, material);
    mesh.renderOrder = additive ? 8 : 6;
    mesh.frustumCulled = false;
    mesh.visible = false;
    mesh.name = `GroundDecal_${style}`;

    return { mesh, material, style, age: 0, duration: 2, radius: 2 };
  }
}
