import * as THREE from 'three';
import { commonGLSL, noiseGLSL } from '../shaders/glslLib';
import type { PooledLightHandle, VfxCoreContext } from './VfxContext';

export interface ItemRocketTrailInput {
  position: THREE.Vector3;
  velocity?: THREE.Vector3;
}

export interface ItemBombWarningInput {
  position: THREE.Vector3;
  groundY: number;
  /** 0 = just dropped, 1 = about to detonate */
  fuseRatio: number;
  radius?: number;
}

export interface ItemTurboAuraInput {
  active: boolean;
  position: THREE.Vector3;
  /** Heading radians around +Y */
  heading: number;
  speed: number;
  intensity?: number;
}

export interface ItemMagnetAuraInput {
  active: boolean;
  position: THREE.Vector3;
  radius?: number;
}

export interface BikeRideTrailInput {
  position: THREE.Vector3;
  /** Forward heading radians around +Y (sin(heading), 0, cos(heading)) or custom forwardDir */
  heading: number;
  forwardDir?: THREE.Vector3;
  speed: number;
  nitro: boolean;
  drifting: boolean;
  grounded: boolean;
}

export interface ItemAuraTrailState {
  rockets?: ReadonlyArray<ItemRocketTrailInput>;
  bombs?: ReadonlyArray<ItemBombWarningInput>;
  turbo?: ItemTurboAuraInput;
  magnet?: ItemMagnetAuraInput;
  bikeTrail?: BikeRideTrailInput;
}

interface ActiveExplosion {
  readonly sphere: THREE.Mesh;
  readonly sphereMat: THREE.ShaderMaterial;
  readonly ring: THREE.Mesh;
  readonly ringMat: THREE.ShaderMaterial;
  light: PooledLightHandle | null;
  readonly pos: THREE.Vector3;
  readonly color: THREE.Color;
  age: number;
  duration: number;
  startRadius: number;
  endRadius: number;
  lightPeak: number;
}

interface ActiveSniperBeam {
  readonly group: THREE.Group;
  readonly coreMat: THREE.ShaderMaterial;
  readonly sheathMat: THREE.ShaderMaterial;
  readonly ringMuzzle: THREE.Mesh;
  readonly ringImpact: THREE.Mesh;
  readonly ringMat: THREE.ShaderMaterial;
  light: PooledLightHandle | null;
  readonly impactPos: THREE.Vector3;
  readonly color: THREE.Color;
  age: number;
  duration: number;
}

const EXPLOSION_SPHERE_VERTEX = /* glsl */ `
  uniform float uTime;
  uniform float uAge;
  uniform float uSeed;

  varying vec3  vNormalW;
  varying vec3  vViewDir;
  varying float vDisp;

  ${noiseGLSL}

  void main() {
    vec3 np = normal * (1.7 + uAge * 1.5) + vec3(uSeed * 13.0) - vec3(0.0, uTime * 0.85, 0.0);
    float n = fbm4(np) * 0.58 + ridged(np * 1.25) * 0.42;
    vDisp = n;

    float dispAmt = (0.28 + uAge * 0.52);
    vec3 pos = position + normal * n * dispAmt;

    vec4 world = modelMatrix * vec4(pos, 1.0);
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vViewDir = cameraPosition - world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const EXPLOSION_SPHERE_FRAGMENT = /* glsl */ `
  uniform float uAge;
  uniform vec3  uColorCore;
  uniform vec3  uColorMid;
  uniform vec3  uColorOuter;

  varying vec3  vNormalW;
  varying vec3  vViewDir;
  varying float vDisp;

  ${commonGLSL}

  void main() {
    float fres = fresnelTerm(vViewDir, vNormalW, 2.2, 1.15);
    float heat = clamp(vDisp * 0.5 + 0.5, 0.0, 1.0);

    vec2 dis = dissolveMask(heat, uAge * 1.12 - 0.14, 0.28);
    float alpha = (1.0 - smoothstep(0.18, 1.0, uAge)) * (0.48 + fres * 0.85) * dis.x;
    if (alpha < 0.004) discard;

    vec3 color = gradient4(uColorCore, uColorMid, uColorOuter, uColorOuter * 0.25, 1.0 - heat);
    color += dis.y * uColorCore * 2.8 + uColorCore * fres * 0.9;
    color *= mix(2.1, 0.9, uAge);

    gl_FragColor = vec4(color, clamp(alpha, 0.0, 1.0));
  }
`;

const SHOCK_RING_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SHOCK_RING_FRAGMENT = /* glsl */ `
  uniform float uAge;
  uniform vec3  uColor;

  varying vec2 vUv;

  void main() {
    vec2 c = (vUv - 0.5) * 2.0;
    float d = length(c);
    if (d > 1.0) discard;

    float radius = mix(0.12, 0.96, pow(uAge, 0.5));
    float ring = smoothstep(0.16, 0.0, abs(d - radius));
    float trail = smoothstep(radius, max(0.0, radius - 0.28), d) * step(d, radius) * 0.35;
    float alpha = (ring + trail) * (1.0 - smoothstep(0.25, 1.0, uAge));
    if (alpha < 0.004) discard;

    vec3 color = mix(uColor, vec3(1.0, 0.96, 0.86), ring * 0.65) * 2.1;
    gl_FragColor = vec4(color, clamp(alpha, 0.0, 1.0));
  }
`;

const BEAM_VERTEX = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vViewDir;

  void main() {
    vUv = uv;
    vec4 world = modelMatrix * vec4(position, 1.0);
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vViewDir = cameraPosition - world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const BEAM_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uAge;
  uniform float uIsCore;
  uniform vec3  uColorA;
  uniform vec3  uColorB;

  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vViewDir;

  ${noiseGLSL}
  ${commonGLSL}

  void main() {
    float ndv = abs(dot(normalize(vViewDir), normalize(vNormalW)));
    float flow = fbm3(vec3(vUv.x * 6.0, vUv.y * 16.0 - uTime * 18.0, uAge * 4.0)) * 0.5 + 0.5;
    float endFade = smoothstep(0.0, 0.04, vUv.y) * smoothstep(1.0, 0.96, vUv.y);
    float lifeFade = (1.0 - smoothstep(0.2, 1.0, uAge));

    float profile = uIsCore > 0.5
      ? pow(ndv, 0.75) * (0.85 + 0.3 * flow)
      : pow(1.0 - ndv * 0.65, 1.6) * (0.45 + 0.75 * flow);

    float alpha = profile * endFade * lifeFade * (uIsCore > 0.5 ? 0.96 : 0.75);
    if (alpha < 0.004) discard;

    vec3 col = mix(uColorA, uColorB, clamp(flow * 0.75 + uIsCore * 0.55, 0.0, 1.0));
    col *= uIsCore > 0.5 ? 2.6 : 1.75;
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
  }
`;

const BOMB_WARNING_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uFuse;

  varying vec2 vUv;

  #define TAU 6.28318530718

  void main() {
    vec2 c = (vUv - 0.5) * 2.0;
    float d = length(c);
    if (d > 1.0) discard;

    float freq = mix(5.0, 18.0, uFuse);
    float pulse = 0.62 + 0.38 * sin(uTime * freq);

    float outerDark = smoothstep(1.0, 0.84, d) * smoothstep(0.68, 0.80, d) * 0.72;
    float outerRing = smoothstep(0.075, 0.0, abs(d - 0.86));
    float fillDisc = smoothstep(max(0.05, uFuse * 0.86), 0.0, d) * (0.28 + 0.35 * uFuse);
    float crossHair = max(
      smoothstep(0.055, 0.0, abs(c.x)),
      smoothstep(0.055, 0.0, abs(c.y))
    ) * smoothstep(0.84, 0.12, d) * 0.65;

    float glowMask = clamp(outerRing * 1.2 + fillDisc + crossHair, 0.0, 1.0) * pulse;
    float alpha = clamp(max(outerDark, glowMask), 0.0, 0.95);
    if (alpha < 0.004) discard;

    vec3 redGold = mix(vec3(1.0, 0.22, 0.14), vec3(1.0, 0.78, 0.22), clamp(uFuse * 0.65 + outerRing * 0.4, 0.0, 1.0));
    vec3 dark = vec3(0.08, 0.02, 0.02);
    vec3 color = mix(dark, redGold * 1.85, clamp(glowMask * 1.3, 0.0, 1.0));

    gl_FragColor = vec4(color, alpha);
  }
`;

const TURBO_HELIX_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uIntensity;

  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vViewDir;

  ${commonGLSL}

  #define TAU 6.28318530718

  void main() {
    float fres = fresnelTerm(vViewDir, vNormalW, 1.8, 1.0);
    float helix1 = pow(0.5 + 0.5 * sin((vUv.x * 2.0 + vUv.y * 3.0 - uTime * 5.5) * TAU), 5.0);
    float helix2 = pow(0.5 + 0.5 * sin((vUv.x * 2.0 - vUv.y * 2.4 - uTime * 4.2) * TAU), 5.0);
    float streak = max(helix1, helix2 * 0.85);
    float endFade = smoothstep(0.0, 0.18, vUv.y) * smoothstep(1.0, 0.78, vUv.y);

    float alpha = (streak * 0.82 + fres * 0.28) * endFade * uIntensity;
    if (alpha < 0.004) discard;

    vec3 cyan = vec3(0.18, 0.92, 1.0);
    vec3 gold = vec3(1.0, 0.84, 0.28);
    vec3 col = mix(cyan, gold, helix2) * (1.65 + streak * 0.85);
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.92));
  }
`;

const MAGNET_AURA_FRAGMENT = /* glsl */ `
  uniform float uTime;

  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vViewDir;

  ${noiseGLSL}
  ${commonGLSL}

  void main() {
    float fres = fresnelTerm(vViewDir, vNormalW, 2.2, 1.2);
    float arcField = ridged(vNormalW * 4.5 + vec3(0.0, uTime * 2.6, uTime * 1.3));
    float arcs = smoothstep(0.76, 0.95, arcField);
    float bands = pow(0.5 + 0.5 * sin(vUv.y * 24.0 - uTime * 9.0), 4.0) * 0.35;

    float alpha = clamp(fres * 0.42 + arcs * 0.85 + bands * fres, 0.0, 0.9);
    if (alpha < 0.004) discard;

    vec3 violet = vec3(0.58, 0.24, 1.0);
    vec3 arcWhite = vec3(0.92, 0.75, 1.0);
    vec3 col = mix(violet, arcWhite, arcs) * (1.55 + arcs * 1.1);
    gl_FragColor = vec4(col, alpha);
  }
`;

const MAX_BOMB_WARNINGS = 16;
const _up = new THREE.Vector3(0, 1, 0);
const _tmpDir = new THREE.Vector3();
const _tmpMid = new THREE.Vector3();
const _tmpPos = new THREE.Vector3();
const _tmpVel = new THREE.Vector3();
const _tmpRight = new THREE.Vector3();
const _tmpColor = new THREE.Color();

/**
 * Procedural GLSL VFX upgrades for vibe-moto's existing items & bike riding FX:
 * - Explosions (billowing GLSL shock sphere + shock ring + lava cracks decal + GPU bursts + dynamic light + shake/flash)
 * - Sniper Nova Beam (volumetric cyan-gold GLSL beam + ring bursts + sparks + impact light)
 * - RPG rocket fiery wake, Airstrike pulsing red-gold warnings, Turbo helical speed aura,
 *   Magnet violet orbital arc field, and Bike drift/nitro GPU particle trails.
 */
export class ItemGlslVfx {
  readonly group: THREE.Group;
  private readonly ctx: VfxCoreContext;

  private readonly sphereGeo: THREE.IcosahedronGeometry;
  private readonly ringQuadGeo: THREE.PlaneGeometry;
  private readonly beamCoreGeo: THREE.CylinderGeometry;
  private readonly beamSheathGeo: THREE.CylinderGeometry;

  private readonly explosionPool: ActiveExplosion[] = [];
  private readonly activeExplosions: ActiveExplosion[] = [];

  private readonly beamPool: ActiveSniperBeam[] = [];
  private readonly activeBeams: ActiveSniperBeam[] = [];

  // Airstrike bomb warning rings
  private readonly bombWarningMeshes: THREE.Mesh[] = [];
  private readonly bombWarningMats: THREE.ShaderMaterial[] = [];

  // Turbo helical speed aura
  private readonly turboMesh: THREE.Mesh;
  private readonly turboMat: THREE.ShaderMaterial;

  // Magnet violet arc field
  private readonly magnetMesh: THREE.Mesh;
  private readonly magnetMat: THREE.ShaderMaterial;

  private trailAccum = 0;

  constructor(ctx: VfxCoreContext) {
    this.ctx = ctx;
    this.group = new THREE.Group();
    this.group.name = 'VfxItemGlsl';
    ctx.scene.add(this.group);

    this.sphereGeo = new THREE.IcosahedronGeometry(1, 3);
    this.ringQuadGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);

    // Unit height cylinders aligned along +Y centered at origin
    this.beamCoreGeo = new THREE.CylinderGeometry(0.14, 0.14, 1, 14, 1, true);
    this.beamSheathGeo = new THREE.CylinderGeometry(0.46, 0.46, 1, 16, 1, true);

    // Pre-create airstrike bomb warning quads (zero allocations at runtime)
    for (let i = 0; i < MAX_BOMB_WARNINGS; i++) {
      const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        depthTest: true,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -4,
        blending: THREE.NormalBlending,
        side: THREE.DoubleSide,
        toneMapped: false,
        uniforms: {
          uTime: { value: 0 },
          uFuse: { value: 0 },
        },
        vertexShader: SHOCK_RING_VERTEX,
        fragmentShader: BOMB_WARNING_FRAGMENT,
      });
      const mesh = new THREE.Mesh(this.ringQuadGeo, mat);
      mesh.visible = false;
      mesh.renderOrder = 7;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.bombWarningMeshes.push(mesh);
      this.bombWarningMats.push(mat);
    }

    // Turbo helical speed aura cylinder wrapping around the bike
    const turboGeo = new THREE.CylinderGeometry(1.15, 1.35, 3.6, 24, 1, true);
    turboGeo.rotateX(Math.PI / 2);
    this.turboMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uIntensity: { value: 0.9 },
      },
      vertexShader: BEAM_VERTEX,
      fragmentShader: TURBO_HELIX_FRAGMENT,
    });
    this.turboMesh = new THREE.Mesh(turboGeo, this.turboMat);
    this.turboMesh.visible = false;
    this.turboMesh.renderOrder = 13;
    this.turboMesh.frustumCulled = false;
    this.group.add(this.turboMesh);

    // Magnet violet arc aura sphere
    const magnetGeo = new THREE.IcosahedronGeometry(1.0, 2);
    this.magnetMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
      },
      vertexShader: BEAM_VERTEX,
      fragmentShader: MAGNET_AURA_FRAGMENT,
    });
    this.magnetMesh = new THREE.Mesh(magnetGeo, this.magnetMat);
    this.magnetMesh.visible = false;
    this.magnetMesh.renderOrder = 12;
    this.magnetMesh.frustumCulled = false;
    this.group.add(this.magnetMesh);
  }

  /**
   * Spawns a full procedural GLSL explosion: expanding displaced shock sphere,
   * horizontal shockwave ring, lava cracks ground decal, multi-channel GPU
   * particle bursts, pooled dynamic point light, and camera feedback.
   */
  spawnExplosionBurst(pos: THREE.Vector3, colorHex = 0xff6b24, scale = 1.0): void {
    const safeScale = THREE.MathUtils.clamp(scale, 0.35, 3.5);
    const exp = this.acquireExplosion();

    exp.pos.copy(pos);
    exp.color.setHex(colorHex);
    exp.age = 0;
    exp.duration = 0.68 + 0.14 * safeScale;
    exp.startRadius = 0.45 * safeScale;
    exp.endRadius = 3.8 * safeScale;
    exp.lightPeak = 18.0 * safeScale;

    const su = exp.sphereMat.uniforms;
    su.uAge.value = 0;
    su.uSeed.value = Math.random() * 10;
    (su.uColorCore.value as THREE.Color).setHex(0xfff4d6);
    (su.uColorMid.value as THREE.Color).setHex(colorHex);
    (su.uColorOuter.value as THREE.Color).setHex(colorHex).multiplyScalar(0.32);

    const ru = exp.ringMat.uniforms;
    ru.uAge.value = 0;
    (ru.uColor.value as THREE.Color).setHex(colorHex);

    const gy = this.ctx.getGroundY(pos.x, pos.z);
    exp.sphere.position.copy(pos);
    exp.sphere.scale.setScalar(exp.startRadius);
    exp.sphere.visible = true;

    exp.ring.position.set(pos.x, gy + 0.12, pos.z);
    exp.ring.scale.setScalar(exp.endRadius * 2.4);
    exp.ring.visible = true;

    exp.light = this.ctx.lights.acquire();
    if (exp.light) {
      this.ctx.lights.set(exp.light, pos, exp.color, exp.lightPeak, 18 * safeScale, 1 / 60);
    }

    this.activeExplosions.push(exp);

    // Ground decals: lava cracks + char scorch
    _tmpPos.set(pos.x, gy, pos.z);
    this.ctx.decals.spawnScorch(_tmpPos, 2.8 * safeScale, colorHex, 4.5, 'cracks');
    this.ctx.decals.spawnScorch(_tmpPos, 2.4 * safeScale, colorHex, 5.5, 'scorch');

    // Multi-channel GPU particle bursts
    this.ctx.particles.emitBurst('spark', pos, Math.round(36 * safeScale), {
      color: 0xffe49e,
      colorAlt: colorHex,
      speedMin: 8 * safeScale,
      speedMax: 24 * safeScale,
      upBias: 0.45,
      spread: 0.5 * safeScale,
      lifeMin: 0.3,
      lifeMax: 0.72,
      sizeMin: 0.16 * safeScale,
      sizeMax: 0.36 * safeScale,
      gravity: -14.0,
    });
    this.ctx.particles.emitBurst('soft', pos, Math.round(24 * safeScale), {
      color: 0xffd27d,
      colorAlt: colorHex,
      speedMin: 3 * safeScale,
      speedMax: 10 * safeScale,
      upBias: 0.55,
      spread: 0.8 * safeScale,
      lifeMin: 0.35,
      lifeMax: 0.8,
      sizeMin: 0.55 * safeScale,
      sizeMax: 1.35 * safeScale,
      gravity: 1.4,
    });
    this.ctx.particles.emitBurst('smoke', pos, Math.round(16 * safeScale), {
      color: 0x3b3532,
      colorAlt: 0x5c534c,
      speedMin: 2.0 * safeScale,
      speedMax: 6.5 * safeScale,
      upBias: 0.75,
      spread: 1.0 * safeScale,
      lifeMin: 0.75,
      lifeMax: 1.45,
      sizeMin: 0.9 * safeScale,
      sizeMax: 1.8 * safeScale,
      gravity: 1.8,
    });
    this.ctx.particles.emitBurst('debris', pos, Math.round(14 * safeScale), {
      color: 0x4a3d36,
      colorAlt: colorHex,
      speedMin: 6 * safeScale,
      speedMax: 16 * safeScale,
      upBias: 0.85,
      spread: 0.5 * safeScale,
      lifeMin: 0.5,
      lifeMax: 1.0,
      sizeMin: 0.18 * safeScale,
      sizeMax: 0.38 * safeScale,
      gravity: -18.0,
    });
    this.ctx.particles.emit({
      channel: 'ring',
      position: pos,
      color: colorHex,
      life: 0.42,
      size: 1.5 * safeScale,
    });

    // Camera impact feedback
    this.ctx.feedback.onShake(Math.min(1.0, 0.35 * safeScale), 0.28);
    this.ctx.feedback.onFlash(colorHex, Math.min(0.42, 0.2 * safeScale));
    this.ctx.feedback.onChromaticPulse(Math.min(0.85, 0.38 * safeScale));
  }

  /**
   * Spawns a brief intense cyan-gold volumetric GLSL sniper nova beam
   * with muzzle/impact shock rings, sparks along the beam path, and impact light.
   */
  spawnSniperNovaBeam(from: THREE.Vector3, to: THREE.Vector3, colorHex = 0x38f9ff): void {
    const beam = this.acquireBeam();
    beam.age = 0;
    beam.duration = 0.52;
    beam.impactPos.copy(to);
    beam.color.setHex(colorHex);

    _tmpDir.subVectors(to, from);
    const len = Math.max(0.5, _tmpDir.length());
    _tmpDir.divideScalar(len);
    _tmpMid.addVectors(from, to).multiplyScalar(0.5);

    beam.group.position.copy(_tmpMid);
    beam.group.quaternion.setFromUnitVectors(_up, _tmpDir);
    beam.group.scale.set(1, len, 1);
    beam.group.visible = true;

    beam.coreMat.uniforms.uAge.value = 0;
    (beam.coreMat.uniforms.uColorA.value as THREE.Color).setHex(colorHex);
    (beam.coreMat.uniforms.uColorB.value as THREE.Color).setHex(0xfff0a6);

    beam.sheathMat.uniforms.uAge.value = 0;
    (beam.sheathMat.uniforms.uColorA.value as THREE.Color).setHex(colorHex);
    (beam.sheathMat.uniforms.uColorB.value as THREE.Color).setHex(0xffd166);

    beam.ringMat.uniforms.uAge.value = 0;
    (beam.ringMat.uniforms.uColor.value as THREE.Color).setHex(colorHex);

    beam.ringMuzzle.position.copy(from);
    beam.ringMuzzle.quaternion.setFromUnitVectors(_up, _tmpDir);
    beam.ringMuzzle.scale.setScalar(2.6);
    beam.ringMuzzle.visible = true;

    beam.ringImpact.position.copy(to);
    beam.ringImpact.quaternion.setFromUnitVectors(_up, _tmpDir);
    beam.ringImpact.scale.setScalar(4.4);
    beam.ringImpact.visible = true;

    beam.light = this.ctx.lights.acquire();
    if (beam.light) {
      this.ctx.lights.set(beam.light, to, beam.color, 16, 16, 1 / 60);
    }

    this.activeBeams.push(beam);

    // Emit sparks along the beam line + impact rings
    const samples = Math.min(8, Math.max(3, Math.floor(len / 8)));
    for (let i = 0; i <= samples; i++) {
      const f = i / samples;
      _tmpPos.lerpVectors(from, to, f);
      this.ctx.particles.emitBurst('spark', _tmpPos, 4, {
        color: colorHex,
        colorAlt: 0xffe066,
        speedMin: 4,
        speedMax: 12,
        upBias: 0.2,
        spread: 0.35,
        lifeMin: 0.18,
        lifeMax: 0.42,
        sizeMin: 0.14,
        sizeMax: 0.28,
        gravity: -4.0,
      });
    }

    this.ctx.particles.emitBurst('soft', to, 18, {
      color: 0xffe066,
      colorAlt: colorHex,
      speedMin: 3,
      speedMax: 11,
      upBias: 0.4,
      spread: 0.5,
      lifeMin: 0.25,
      lifeMax: 0.55,
      sizeMin: 0.35,
      sizeMax: 0.85,
      gravity: 0.5,
    });
    this.ctx.particles.emit({
      channel: 'ring',
      position: to,
      color: 0xffe066,
      life: 0.36,
      size: 1.6,
    });

    const gy = this.ctx.getGroundY(to.x, to.z);
    _tmpPos.set(to.x, gy, to.z);
    this.ctx.decals.spawnScorch(_tmpPos, 2.2, colorHex, 3.2, 'scorch');

    this.ctx.feedback.onShake(0.28, 0.2);
    this.ctx.feedback.onFlash(colorHex, 0.2);
    this.ctx.feedback.onChromaticPulse(0.45);
  }

  /**
   * Updates continuous GLSL auras and GPU particle trails for active items
   * (RPG rockets, Airstrike bombs, Turbo aura, Magnet aura) and bike drift/nitro.
   */
  updateItemAuraAndTrails(dt: number, elapsed: number, state: ItemAuraTrailState): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.1);
    this.trailAccum += safeDt;
    const emitStep = this.trailAccum >= 1 / 45;
    if (emitStep) {
      this.trailAccum = 0;
    }

    // 1. RPG Rockets fiery exhaust wake
    if (emitStep && state.rockets && state.rockets.length > 0) {
      for (let i = 0; i < state.rockets.length; i++) {
        const r = state.rockets[i];
        _tmpVel.set(
          (Math.random() - 0.5) * 2.5,
          0.6 + Math.random() * 1.4,
          (Math.random() - 0.5) * 2.5
        );
        if (r.velocity) {
          _tmpVel.addScaledVector(r.velocity, -0.18);
        }
        this.ctx.particles.emit({
          channel: 'soft',
          position: r.position,
          velocity: _tmpVel,
          color: Math.random() > 0.4 ? 0xff7b29 : 0xffe066,
          life: 0.24 + Math.random() * 0.16,
          size: 0.55 + Math.random() * 0.35,
        });
        this.ctx.particles.emit({
          channel: 'smoke',
          position: r.position,
          velocity: _tmpVel,
          color: 0x4b4440,
          life: 0.55 + Math.random() * 0.3,
          size: 0.65 + Math.random() * 0.45,
        });
        if (Math.random() < 0.65) {
          this.ctx.particles.emit({
            channel: 'spark',
            position: r.position,
            velocity: _tmpVel.multiplyScalar(1.8),
            color: 0xffc857,
            life: 0.22 + Math.random() * 0.15,
            size: 0.14,
          });
        }
      }
    }

    // 2. Airstrike bombs red-gold pulsing ground warning rings & falling flare sparks
    const bombCount = state.bombs ? Math.min(state.bombs.length, MAX_BOMB_WARNINGS) : 0;
    for (let i = 0; i < MAX_BOMB_WARNINGS; i++) {
      const mesh = this.bombWarningMeshes[i];
      if (i < bombCount && state.bombs) {
        const b = state.bombs[i];
        const mat = this.bombWarningMats[i];
        const radius = b.radius ?? 4.2;
        mat.uniforms.uTime.value = elapsed;
        mat.uniforms.uFuse.value = THREE.MathUtils.clamp(b.fuseRatio, 0, 1);

        mesh.position.set(b.position.x, b.groundY + 0.08, b.position.z);
        mesh.scale.set(radius * 2, 1, radius * 2);
        mesh.visible = true;

        if (emitStep && Math.random() < 0.7) {
          _tmpVel.set((Math.random() - 0.5) * 2, 3.0 + Math.random() * 2, (Math.random() - 0.5) * 2);
          this.ctx.particles.emit({
            channel: 'spark',
            position: b.position,
            velocity: _tmpVel,
            color: 0xff5a2a,
            life: 0.22,
            size: 0.16,
          });
        }
      } else if (mesh.visible) {
        mesh.visible = false;
      }
    }

    // 3. Turbo helical speed aura
    if (state.turbo && state.turbo.active) {
      this.turboMat.uniforms.uTime.value = elapsed;
      this.turboMat.uniforms.uIntensity.value = state.turbo.intensity ?? 0.9;
      this.turboMesh.position.set(
        state.turbo.position.x,
        state.turbo.position.y + 0.85,
        state.turbo.position.z
      );
      this.turboMesh.rotation.set(0, state.turbo.heading, 0);
      this.turboMesh.visible = true;

      if (emitStep) {
        const ang = elapsed * 11.0 + Math.random() * 2.0;
        _tmpPos.set(
          state.turbo.position.x + Math.cos(ang) * 1.05,
          state.turbo.position.y + 0.5 + Math.random() * 0.9,
          state.turbo.position.z + Math.sin(ang) * 1.05
        );
        _tmpVel.set(
          -Math.sin(state.turbo.heading) * (8 + state.turbo.speed * 0.18),
          0.8,
          -Math.cos(state.turbo.heading) * (8 + state.turbo.speed * 0.18)
        );
        this.ctx.particles.emit({
          channel: 'spark',
          position: _tmpPos,
          velocity: _tmpVel,
          color: Math.random() > 0.4 ? 0x38f9ff : 0xffd166,
          life: 0.22 + Math.random() * 0.14,
          size: 0.16,
        });
      }
    } else if (this.turboMesh.visible) {
      this.turboMesh.visible = false;
    }

    // 4. Magnet violet orbital arc field
    if (state.magnet && state.magnet.active) {
      const r = state.magnet.radius ?? 2.3;
      this.magnetMat.uniforms.uTime.value = elapsed;
      this.magnetMesh.position.set(
        state.magnet.position.x,
        state.magnet.position.y + 1.0,
        state.magnet.position.z
      );
      this.magnetMesh.rotation.y = elapsed * 1.8;
      this.magnetMesh.rotation.z = Math.sin(elapsed * 2.2) * 0.25;
      this.magnetMesh.scale.setScalar(r);
      this.magnetMesh.visible = true;

      if (emitStep) {
        const theta = Math.random() * Math.PI * 2;
        const spawnR = r * (1.2 + Math.random() * 0.7);
        _tmpPos.set(
          state.magnet.position.x + Math.cos(theta) * spawnR,
          state.magnet.position.y + 0.3 + Math.random() * 1.5,
          state.magnet.position.z + Math.sin(theta) * spawnR
        );
        // Pull sparks inward toward bike center
        _tmpVel.set(
          (state.magnet.position.x - _tmpPos.x) * 3.8,
          (state.magnet.position.y + 0.9 - _tmpPos.y) * 3.8,
          (state.magnet.position.z - _tmpPos.z) * 3.8
        );
        this.ctx.particles.emit({
          channel: 'spark',
          position: _tmpPos,
          velocity: _tmpVel,
          color: Math.random() > 0.35 ? 0xc084fc : 0xe9d5ff,
          life: 0.24,
          size: 0.15,
        });
      }
    } else if (this.magnetMesh.visible) {
      this.magnetMesh.visible = false;
    }

    // 5. Bike nitro flame & drift tire sparks/smoke
    if (emitStep && state.bikeTrail) {
      const b = state.bikeTrail;
      if (b.forwardDir) {
        _tmpDir.copy(b.forwardDir).normalize();
      } else {
        _tmpDir.set(Math.sin(b.heading), 0, Math.cos(b.heading));
      }
      _tmpRight.set(_tmpDir.z, 0, -_tmpDir.x);

      // Nitro twin-exhaust plasma + streaks
      if (b.nitro) {
        for (let side = -1; side <= 1; side += 2) {
          _tmpPos
            .copy(b.position)
            .addScaledVector(_tmpDir, -1.25)
            .addScaledVector(_tmpRight, side * 0.24);
          _tmpPos.y += 0.42;

          _tmpVel
            .copy(_tmpDir)
            .multiplyScalar(-(9.0 + b.speed * 0.22))
            .addScaledVector(_tmpRight, (Math.random() - 0.5) * 1.6);
          _tmpVel.y = (Math.random() - 0.3) * 1.2;

          this.ctx.particles.emit({
            channel: 'soft',
            position: _tmpPos,
            velocity: _tmpVel,
            color: Math.random() > 0.3 ? 0x38bdf8 : 0xffe066,
            life: 0.16 + Math.random() * 0.1,
            size: 0.34 + Math.random() * 0.18,
          });
          if (Math.random() < 0.7) {
            this.ctx.particles.emit({
              channel: 'spark',
              position: _tmpPos,
              velocity: _tmpVel.multiplyScalar(1.35),
              color: 0x7dd3fc,
              life: 0.18,
              size: 0.12,
            });
          }
        }
      }

      // Drifting rear-wheel smoke + orange asphalt sparks
      if (b.drifting && b.grounded && b.speed > 12) {
        _tmpPos.copy(b.position).addScaledVector(_tmpDir, -0.95);
        _tmpPos.y += 0.14;

        _tmpVel
          .copy(_tmpDir)
          .multiplyScalar(-4.0)
          .addScaledVector(_tmpRight, (Math.random() - 0.5) * 3.5);
        _tmpVel.y = 1.2 + Math.random() * 1.6;

        this.ctx.particles.emit({
          channel: 'smoke',
          position: _tmpPos,
          velocity: _tmpVel,
          color: 0xd8dce2,
          life: 0.45 + Math.random() * 0.25,
          size: 0.42 + Math.random() * 0.28,
        });

        _tmpVel
          .copy(_tmpDir)
          .multiplyScalar(-(6.5 + b.speed * 0.15))
          .addScaledVector(_tmpRight, (Math.random() - 0.5) * 5.0);
        _tmpVel.y = 2.4 + Math.random() * 2.8;

        this.ctx.particles.emit({
          channel: 'spark',
          position: _tmpPos,
          velocity: _tmpVel,
          color: Math.random() > 0.35 ? 0xff9f1c : 0xfff3b0,
          life: 0.24 + Math.random() * 0.18,
          size: 0.13,
        });
      }
    }
  }

  /**
   * Advances active pooled explosions, shock rings, and sniper nova beams.
   */
  update(dt: number, elapsed: number): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.1);

    // Update explosions
    for (let i = this.activeExplosions.length - 1; i >= 0; i--) {
      const exp = this.activeExplosions[i];
      exp.age += safeDt;
      const t = Math.min(1, exp.age / exp.duration);
      const easeOut = 1 - Math.pow(1 - t, 4);

      const radius = exp.startRadius + (exp.endRadius - exp.startRadius) * easeOut;
      exp.sphere.scale.set(radius, radius * 0.92, radius);
      exp.sphereMat.uniforms.uTime.value = elapsed;
      exp.sphereMat.uniforms.uAge.value = t;

      exp.ringMat.uniforms.uAge.value = t;

      if (exp.light) {
        const intensity = exp.lightPeak * Math.pow(1 - t, 2.2);
        this.ctx.lights.set(exp.light, exp.pos, exp.color, intensity, exp.endRadius * 4.5, safeDt);
      }

      if (t >= 1) {
        this.activeExplosions.splice(i, 1);
        this.releaseExplosion(exp);
      }
    }

    // Update sniper nova beams
    for (let i = this.activeBeams.length - 1; i >= 0; i--) {
      const beam = this.activeBeams[i];
      beam.age += safeDt;
      const t = Math.min(1, beam.age / beam.duration);

      beam.coreMat.uniforms.uTime.value = elapsed;
      beam.coreMat.uniforms.uAge.value = t;
      beam.sheathMat.uniforms.uTime.value = elapsed;
      beam.sheathMat.uniforms.uAge.value = t;
      beam.ringMat.uniforms.uAge.value = t;

      const widthScale = Math.max(0.05, 1.0 - t * 0.82);
      beam.group.scale.x = widthScale;
      beam.group.scale.z = widthScale;

      if (beam.light) {
        this.ctx.lights.set(
          beam.light,
          beam.impactPos,
          beam.color,
          16.0 * (1 - t) * (1 - t),
          15,
          safeDt
        );
      }

      if (t >= 1) {
        this.activeBeams.splice(i, 1);
        this.releaseBeam(beam);
      }
    }
  }

  dispose(): void {
    for (let i = 0; i < this.activeExplosions.length; i++) {
      this.releaseExplosion(this.activeExplosions[i]);
    }
    this.activeExplosions.length = 0;
    for (let i = 0; i < this.explosionPool.length; i++) {
      const e = this.explosionPool[i];
      e.sphereMat.dispose();
      e.ringMat.dispose();
    }
    this.explosionPool.length = 0;

    for (let i = 0; i < this.activeBeams.length; i++) {
      this.releaseBeam(this.activeBeams[i]);
    }
    this.activeBeams.length = 0;
    for (let i = 0; i < this.beamPool.length; i++) {
      const b = this.beamPool[i];
      b.coreMat.dispose();
      b.sheathMat.dispose();
      b.ringMat.dispose();
    }
    this.beamPool.length = 0;

    for (let i = 0; i < this.bombWarningMats.length; i++) {
      this.bombWarningMats[i].dispose();
    }
    this.bombWarningMats.length = 0;
    this.bombWarningMeshes.length = 0;

    this.turboMesh.geometry.dispose();
    this.turboMat.dispose();
    this.magnetMesh.geometry.dispose();
    this.magnetMat.dispose();

    this.sphereGeo.dispose();
    this.ringQuadGeo.dispose();
    this.beamCoreGeo.dispose();
    this.beamSheathGeo.dispose();

    this.group.parent?.remove(this.group);
  }

  private acquireExplosion(): ActiveExplosion {
    const recycled = this.explosionPool.pop();
    if (recycled) {
      this.group.add(recycled.sphere, recycled.ring);
      return recycled;
    }

    const sphereMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uAge: { value: 0 },
        uSeed: { value: Math.random() * 10 },
        uColorCore: { value: new THREE.Color(0xfff4d6) },
        uColorMid: { value: new THREE.Color(0xff6b24) },
        uColorOuter: { value: new THREE.Color(0x551808) },
      },
      vertexShader: EXPLOSION_SPHERE_VERTEX,
      fragmentShader: EXPLOSION_SPHERE_FRAGMENT,
    });
    const sphere = new THREE.Mesh(this.sphereGeo, sphereMat);
    sphere.renderOrder = 14;
    sphere.frustumCulled = false;

    const ringMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -4,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
      uniforms: {
        uAge: { value: 0 },
        uColor: { value: new THREE.Color(0xff6b24) },
      },
      vertexShader: SHOCK_RING_VERTEX,
      fragmentShader: SHOCK_RING_FRAGMENT,
    });
    const ring = new THREE.Mesh(this.ringQuadGeo, ringMat);
    ring.renderOrder = 13;
    ring.frustumCulled = false;

    this.group.add(sphere, ring);
    return {
      sphere,
      sphereMat,
      ring,
      ringMat,
      light: null,
      pos: new THREE.Vector3(),
      color: _tmpColor.clone(),
      age: 0,
      duration: 0.7,
      startRadius: 0.5,
      endRadius: 3.5,
      lightPeak: 16,
    };
  }

  private releaseExplosion(exp: ActiveExplosion): void {
    if (exp.light) {
      this.ctx.lights.release(exp.light);
      exp.light = null;
    }
    exp.sphere.visible = false;
    exp.ring.visible = false;
    this.group.remove(exp.sphere, exp.ring);
    this.explosionPool.push(exp);
  }

  private acquireBeam(): ActiveSniperBeam {
    const recycled = this.beamPool.pop();
    if (recycled) {
      this.group.add(recycled.group, recycled.ringMuzzle, recycled.ringImpact);
      return recycled;
    }

    const coreMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uAge: { value: 0 },
        uIsCore: { value: 1.0 },
        uColorA: { value: new THREE.Color(0x38f9ff) },
        uColorB: { value: new THREE.Color(0xfff0a6) },
      },
      vertexShader: BEAM_VERTEX,
      fragmentShader: BEAM_FRAGMENT,
    });

    const sheathMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uAge: { value: 0 },
        uIsCore: { value: 0.0 },
        uColorA: { value: new THREE.Color(0x38f9ff) },
        uColorB: { value: new THREE.Color(0xffd166) },
      },
      vertexShader: BEAM_VERTEX,
      fragmentShader: BEAM_FRAGMENT,
    });

    const coreMesh = new THREE.Mesh(this.beamCoreGeo, coreMat);
    coreMesh.renderOrder = 15;
    coreMesh.frustumCulled = false;

    const sheathMesh = new THREE.Mesh(this.beamSheathGeo, sheathMat);
    sheathMesh.renderOrder = 14;
    sheathMesh.frustumCulled = false;

    const group = new THREE.Group();
    group.add(coreMesh, sheathMesh);

    const ringMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
      uniforms: {
        uAge: { value: 0 },
        uColor: { value: new THREE.Color(0x38f9ff) },
      },
      vertexShader: SHOCK_RING_VERTEX,
      fragmentShader: SHOCK_RING_FRAGMENT,
    });

    const ringMuzzle = new THREE.Mesh(this.ringQuadGeo, ringMat);
    ringMuzzle.renderOrder = 14;
    ringMuzzle.frustumCulled = false;

    const ringImpact = new THREE.Mesh(this.ringQuadGeo, ringMat);
    ringImpact.renderOrder = 14;
    ringImpact.frustumCulled = false;

    this.group.add(group, ringMuzzle, ringImpact);
    return {
      group,
      coreMat,
      sheathMat,
      ringMuzzle,
      ringImpact,
      ringMat,
      light: null,
      impactPos: new THREE.Vector3(),
      color: new THREE.Color(0x38f9ff),
      age: 0,
      duration: 0.5,
    };
  }

  private releaseBeam(beam: ActiveSniperBeam): void {
    if (beam.light) {
      this.ctx.lights.release(beam.light);
      beam.light = null;
    }
    beam.group.visible = false;
    beam.ringMuzzle.visible = false;
    beam.ringImpact.visible = false;
    this.group.remove(beam.group, beam.ringMuzzle, beam.ringImpact);
    this.beamPool.push(beam);
  }
}
