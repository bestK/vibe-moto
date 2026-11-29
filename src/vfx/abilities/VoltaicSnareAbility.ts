import * as THREE from 'three';
import { AbilityBase } from './AbilityBase';
import { ABILITY_BY_ID } from './AbilitySpecs';
import type { AbilityCastParams } from '../types';
import type { PooledLightHandle, VfxCoreContext } from '../core/VfxContext';
import { noiseGLSL } from '../shaders/glslLib';
import { clamp, createRibbonGeometry, easeOutBack, easeOutCubic, lerp, saturate, smoothstep } from './ProceduralGeom';

const COUNT_LEASH = 4;
const COUNT_COLUMN = 10;
const COUNT_TENDRIL = 16;
const COUNT_RIM = 12;
const MAX_FILAMENTS = COUNT_LEASH + COUNT_COLUMN + COUNT_TENDRIL + COUNT_RIM;
const NODES = 64;

const _pos = new THREE.Vector3();
const _vel = new THREE.Vector3();
const _hand = new THREE.Vector3();
const _front = new THREE.Vector3();

const CAGE_VERTEX = /* glsl */ `
  #define PI  3.141592653589793
  #define TAU 6.283185307179586

  uniform float uTime;
  uniform vec3 uCentre;
  uniform vec3 uHand;
  uniform vec3 uFront;
  uniform float uRadius;
  uniform float uHeight;
  uniform float uSeed;
  uniform float uFade;
  uniform float uWidthScale;
  uniform float uCountLeash;
  uniform float uCountColumn;
  uniform float uCountTendril;
  uniform float uCountRim;

  attribute float aStrand;

  varying float vT;
  varying float vSide;
  varying float vDim;
  varying float vFlash;

  ${noiseGLSL}

  float vnoise(float x, float seed) {
    float i = floor(x);
    float f = x - i;
    return mix(hash11(i + seed), hash11(i + 1.0 + seed), f) * 2.0 - 1.0;
  }

  vec2 kink(float t, float seed, float span) {
    vec2 o = vec2(0.0);
    float amp = 1.0;
    float freq = 0.85 * span;
    float scroll = uTime * 3.1;
    for (int i = 0; i < 4; i++) {
      o.x += amp * vnoise(t * freq + scroll, seed + 13.0 * float(i));
      o.y += amp * vnoise(t * freq + scroll * 1.17, seed + 71.3 + 13.0 * float(i));
      amp *= 0.54;
      freq *= 2.0;
      scroll *= 1.63;
    }
    return o;
  }

  vec3 pathAt(float role, float f, float seed, float t) {
    if (role < 0.5) {
      // Leash whipping from caster to target
      vec3 p = mix(uHand, uFront, t);
      p.y += -0.32 * sin(t * PI);
      float floorMin = min(uHand.y, uFront.y) - 0.1;
      p.y = max(p.y, floorMin);
      return p;
    }
    if (role < 1.5) {
      // Central twisting violet plasma column rooted at uCentre.y
      float a = f * TAU + (t * 0.55 + uTime * 0.42) * TAU;
      float r = uRadius * (mix(0.07, 0.2, pow(t, 1.3)) + 0.14 * smoothstep(0.7, 1.0, t));
      vec3 p = uCentre + vec3(cos(a) * r, pow(t, 0.85) * uHeight, sin(a) * r);
      return p;
    }
    if (role < 2.5) {
      // Ground tendrils meandering outward from center to rim
      float veer = (hash11(seed + 5.0) - 0.5) * 1.8;
      float a = f * TAU + uTime * 0.06 * TAU + hash11(seed) * 0.4 + veer * pow(t, 1.35);
      float r = uRadius * mix(0.06, 1.0, pow(t, 0.82));
      return uCentre + vec3(cos(a) * r, 0.1 + 0.28 * sin(t * PI), sin(a) * r);
    }
    // Rim lightning arcs hopping around the perimeter
    float a = (f + uTime * 0.22) * TAU + hash11(seed) * 0.3 + t * 0.22 * TAU;
    float r = uRadius * (1.0 + 0.07 * sin(t * 6.0 + seed));
    return uCentre + vec3(cos(a) * r, 0.12 + 0.85 * sin(t * PI), sin(a) * r);
  }

  void main() {
    float t = position.x;
    float side = position.y;
    vT = t;
    vSide = side;

    float b1 = uCountLeash;
    float b2 = b1 + uCountColumn;
    float b3 = b2 + uCountTendril;

    float role = 0.0;
    float local = aStrand;
    float count = max(uCountLeash, 1.0);
    if (aStrand >= b3) {
      role = 3.0; local = aStrand - b3; count = max(uCountRim, 1.0);
    } else if (aStrand >= b2) {
      role = 2.0; local = aStrand - b2; count = max(uCountTendril, 1.0);
    } else if (aStrand >= b1) {
      role = 1.0; local = aStrand - b1; count = max(uCountColumn, 1.0);
    }

    float f = local / count;
    float strike = floor(uTime * 21.0);
    float seed = hash11(aStrand * 7.13 + uSeed + strike * 3.77) * 97.0;

    float amp = 0.32;
    float widthMul = 1.05;
    float span = max(length(uFront - uHand), 0.01);
    float dim = 1.0;
    if (role > 2.5) {
      amp = 0.22; widthMul = 0.9; dim = 0.88;
      span = max(uRadius * 0.22 * TAU, 0.01);
    } else if (role > 1.5) {
      amp = 0.18; widthMul = 0.82; dim = 0.82;
      span = max(uRadius, 0.01);
    } else if (role > 0.5) {
      amp = 0.26; widthMul = 1.55; dim = 1.0;
      span = max(uHeight, 0.01);
    }
    vDim = dim;

    float stepT = 0.02;
    vec3 here = pathAt(role, f, seed, t);
    vec3 behind = pathAt(role, f, seed, max(t - stepT, 0.0));
    vec3 ahead = pathAt(role, f, seed, min(t + stepT, 1.0));
    vec3 tangent = ahead - behind;
    tangent = length(tangent) > 1e-5 ? normalize(tangent) : vec3(0.0, 1.0, 0.0);

    vec3 upRef = abs(tangent.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
    vec3 n1 = normalize(cross(tangent, upRef));
    vec3 n2 = normalize(cross(tangent, n1));

    float ends = smoothstep(0.0, 0.12, t) * smoothstep(0.0, 0.12, 1.0 - t);
    vec2 k = kink(t, seed, span) * amp * 1.15 * ends;
    if (role < 0.5) {
      float fan = (f - 0.5) * 0.45;
      k += vec2(cos(seed), sin(seed)) * fan * ends;
    }

    vec3 offset = n1 * k.x + n2 * k.y;
    if (role > 1.5) offset.y *= 0.3;

    vec3 world = (modelMatrix * vec4(here + offset, 1.0)).xyz;
    vec3 nextWorld = (modelMatrix * vec4(ahead + offset, 1.0)).xyz;
    if (role > 1.5) {
      float floorY = (modelMatrix * vec4(uCentre, 1.0)).y + 0.06;
      world.y = max(world.y, floorY);
      nextWorld.y = max(nextWorld.y, floorY);
    }

    vec3 tan2 = nextWorld - world;
    tan2 = length(tan2) > 1e-5 ? normalize(tan2) : tangent;
    vec3 binormal = cross(tan2, normalize(cameraPosition - world));
    float bl = length(binormal);
    binormal = bl > 1e-4 ? binormal / bl : n1;

    float flash = mix(1.0, hash11(floor(uTime * 32.0) + aStrand * 3.7 + uSeed), 0.48);
    vFlash = flash;

    float halfWidth = 0.075 * uWidthScale * widthMul;
    halfWidth *= mix(1.0, pow(sin(clamp(t, 0.0, 1.0) * PI), 0.35), 0.85);
    if (role > 0.5 && role < 1.5) halfWidth *= mix(1.0, 0.55, t);
    halfWidth *= flash * uFade;

    gl_Position = projectionMatrix * viewMatrix * vec4(world + binormal * side * halfWidth, 1.0);
  }
`;

const CAGE_FRAGMENT = /* glsl */ `
  #define PI 3.141592653589793

  uniform float uTime;
  uniform float uSeed;
  uniform float uFade;
  uniform float uPassOpacity;
  uniform vec3 uColorCore;
  uniform vec3 uColorInner;
  uniform vec3 uColorOuter;
  uniform vec3 uColorHalo;

  varying float vT;
  varying float vSide;
  varying float vDim;
  varying float vFlash;

  ${noiseGLSL}

  void main() {
    float v = clamp(abs(vSide), 0.0, 1.0);
    #ifdef CAGE_GLOW
      float profile = pow(1.0 - v, 2.3);
      vec3 color = mix(uColorHalo, uColorOuter, profile);
      float alpha = profile;
    #else
      float profile = pow(1.0 - v, 3.2);
      vec3 color = mix(uColorOuter, uColorInner, smoothstep(0.0, 0.5, profile));
      color = mix(color, uColorCore, smoothstep(0.45, 1.0, profile));
      float alpha = profile;
    #endif

    float flicker = 1.0 - 0.28 * hash11(floor(uTime * 32.0) + uSeed);
    alpha *= pow(sin(clamp(vT, 0.0, 1.0) * PI), 0.35);
    alpha *= flicker * vFlash * vDim * uFade * uPassOpacity;
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(color * 1.9, alpha);
  }
`;

const FIELD_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FIELD_FRAGMENT = /* glsl */ `
  #define TAU 6.283185307179586

  uniform float uTime;
  uniform float uQuadSize;
  uniform float uRadius;
  uniform float uSeed;
  uniform float uFade;
  uniform vec3 uColorField;
  uniform vec3 uColorCyan;
  uniform vec3 uColorEdge;

  varying vec2 vUv;

  ${noiseGLSL}

  void main() {
    vec2 p = vec2(vUv.x - 0.5, 0.5 - vUv.y) * uQuadSize;
    float d = length(p);

    float boundary = 0.42;
    float outer = uRadius + boundary * 0.4;
    float inner = max(0.01, uRadius - boundary * 0.6);
    float aa = 0.08;
    if (d > outer + aa * 3.0) discard;

    float band = smoothstep(outer + aa, outer - aa, d) * smoothstep(inner - aa, inner + aa, d);
    float interior = smoothstep(inner + aa, inner - aa, d);
    float radial = clamp(d / inner, 0.0, 1.0);

    float warp = fbm3(vec3(p * 0.48, uTime * 0.24 + uSeed)) * 0.6;
    float fil = ridged(vec3(p * 1.45 + warp, uSeed * 11.0 + uTime * 0.55));
    float veins = smoothstep(0.72, 0.97, fil) * interior;

    float ring = pow(0.5 + 0.5 * cos((radial * 2.4 - uTime * 0.85) * TAU), 8.0) * interior;
    float ang = atan(p.y, p.x) / TAU + 0.5;
    float spokePhase = fract(ang * 20.0 + uTime * 0.9);
    float spoke = (1.0 - smoothstep(0.2, 0.3, spokePhase))
      * smoothstep(inner - 0.55, inner, d) * smoothstep(outer, inner, d);

    float core = smoothstep(0.24 * uRadius, 0.0, d) * 1.35;
    float breathe = 1.0 + 0.25 * sin(uTime * 3.4 * TAU);

    float wash = interior * pow(radial, 1.7) * 0.32;
    float body = (wash + veins * 0.95) * breathe;
    float lines = (band * 2.2 + spoke + core + ring * 0.4) * breathe;

    float alpha = clamp(body + lines, 0.0, 1.0) * uFade;
    if (alpha < 0.004) discard;

    vec3 fieldTint = mix(uColorField, uColorCyan, veins * 0.45 + ring * 0.3);
    vec3 color = fieldTint * body + uColorEdge * lines;
    gl_FragColor = vec4(color * 1.35, alpha);
  }
`;

function createCageMaterial(isGlow: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    defines: isGlow ? { CAGE_GLOW: '' } : {},
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uCentre: { value: new THREE.Vector3() },
      uHand: { value: new THREE.Vector3() },
      uFront: { value: new THREE.Vector3() },
      uRadius: { value: 5.0 },
      uHeight: { value: 6.5 },
      uSeed: { value: 0 },
      uFade: { value: 1 },
      uWidthScale: { value: isGlow ? 6.5 : 1.0 },
      uPassOpacity: { value: isGlow ? 0.32 : 1.0 },
      uCountLeash: { value: COUNT_LEASH },
      uCountColumn: { value: 0 },
      uCountTendril: { value: 0 },
      uCountRim: { value: 0 },
      uColorCore: { value: new THREE.Color('#ffffff') },
      uColorInner: { value: new THREE.Color('#dcd0ff') },
      uColorOuter: { value: new THREE.Color('#9c6bff') },
      uColorHalo: { value: new THREE.Color('#2a0e8c') },
    },
    vertexShader: CAGE_VERTEX,
    fragmentShader: CAGE_FRAGMENT,
  });
}

export class VoltaicSnareAbility extends AbilityBase {
  private readonly ribbonGeom: THREE.InstancedBufferGeometry;
  private readonly glowMat: THREE.ShaderMaterial;
  private readonly coreMat: THREE.ShaderMaterial;
  private readonly glowMesh: THREE.Mesh;
  private readonly coreMesh: THREE.Mesh;

  private readonly fieldMat: THREE.ShaderMaterial;
  private readonly fieldMesh: THREE.Mesh;

  private readonly centerPos = new THREE.Vector3();
  private lightHandle: PooledLightHandle | null = null;

  private travelDuration = 0.28;
  private snapDuration = 0.3;
  private holdEnd = 2.65;
  private zoneRadius = 5.8;

  private snapped = false;
  private nextDotTime = 0;
  private particleAccum = 0;
  private lastBurnDist = -10;

  constructor(ctx: VfxCoreContext) {
    super('voltaic_snare', ctx);
    this.duration = 3.15;

    this.ribbonGeom = createRibbonGeometry(NODES, MAX_FILAMENTS);
    this.glowMat = createCageMaterial(true);
    this.coreMat = createCageMaterial(false);

    this.glowMesh = new THREE.Mesh(this.ribbonGeom, this.glowMat);
    this.glowMesh.frustumCulled = false;
    this.glowMesh.matrixAutoUpdate = false;
    this.glowMesh.renderOrder = 11;
    this.group.add(this.glowMesh);

    this.coreMesh = new THREE.Mesh(this.ribbonGeom, this.coreMat);
    this.coreMesh.frustumCulled = false;
    this.coreMesh.matrixAutoUpdate = false;
    this.coreMesh.renderOrder = 13;
    this.group.add(this.coreMesh);

    const fieldGeom = new THREE.PlaneGeometry(1, 1, 1, 1).rotateX(-Math.PI / 2);
    this.fieldMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uQuadSize: { value: 14 },
        uRadius: { value: 5.8 },
        uSeed: { value: 0 },
        uFade: { value: 0 },
        uColorField: { value: new THREE.Color('#8f6bff') },
        uColorCyan: { value: new THREE.Color('#38bdf8') },
        uColorEdge: { value: new THREE.Color('#ffffff') },
      },
      vertexShader: FIELD_VERTEX,
      fragmentShader: FIELD_FRAGMENT,
    });

    this.fieldMesh = new THREE.Mesh(fieldGeom, this.fieldMat);
    this.fieldMesh.frustumCulled = false;
    this.fieldMesh.visible = false;
    this.fieldMesh.renderOrder = 8;
    this.group.add(this.fieldMesh);
  }

  protected onCast(_params: AbilityCastParams): void {
    const spec = ABILITY_BY_ID.voltaic_snare;
    this.zoneRadius = spec.radius * this.radiusScale;
    this.travelDuration = clamp(this.distance / 65, 0.16, 0.34);
    this.snapDuration = 0.28;
    this.holdEnd = this.travelDuration + 2.35;
    this.duration = this.holdEnd + 0.5;
    this.snapped = false;
    this.nextDotTime = 0;
    this.particleAccum = 0;
    this.lastBurnDist = -4;

    const originGy = this.ctx.getGroundY(this.origin.x, this.origin.z);
    const targetGy = this.ctx.getGroundY(this.target.x, this.target.z);

    _hand.set(this.origin.x, Math.max(this.origin.y + 0.85, originGy + 1.15), this.origin.z);
    this.centerPos.set(this.target.x, targetGy, this.target.z);

    for (const mat of [this.glowMat, this.coreMat]) {
      mat.uniforms.uHand.value.copy(_hand);
      mat.uniforms.uFront.value.copy(_hand);
      mat.uniforms.uCentre.value.copy(this.centerPos);
      mat.uniforms.uSeed.value = this.seed;
      mat.uniforms.uFade.value = 1;
      mat.uniforms.uRadius.value = 0.2;
      mat.uniforms.uHeight.value = 0.2;
      mat.uniforms.uCountLeash.value = COUNT_LEASH;
      mat.uniforms.uCountColumn.value = 0;
      mat.uniforms.uCountTendril.value = 0;
      mat.uniforms.uCountRim.value = 0;
    }
    this.ribbonGeom.instanceCount = COUNT_LEASH;

    const quadSize = this.zoneRadius * 2.55;
    this.fieldMesh.position.set(this.centerPos.x, this.centerPos.y + 0.08, this.centerPos.z);
    this.fieldMesh.scale.set(quadSize, 1, quadSize);
    this.fieldMesh.visible = false;
    this.fieldMat.uniforms.uQuadSize.value = quadSize;
    this.fieldMat.uniforms.uRadius.value = this.zoneRadius;
    this.fieldMat.uniforms.uSeed.value = this.seed;
    this.fieldMat.uniforms.uFade.value = 0;

    this.lightHandle = this.ctx.lights.acquire();
    this.ctx.feedback.onSfx?.('snare_cast');
  }

  protected onUpdate(dt: number, globalTime: number): void {
    const spec = ABILITY_BY_ID.voltaic_snare;
    const t = this.elapsed;

    this.glowMat.uniforms.uTime.value = globalTime;
    this.coreMat.uniforms.uTime.value = globalTime;
    this.fieldMat.uniforms.uTime.value = globalTime;

    if (t < this.travelDuration) {
      // Phase 1: Lightning leash whips across ground to target
      const u = saturate(t / this.travelDuration);
      const fx = lerp(this.origin.x, this.centerPos.x, u);
      const fz = lerp(this.origin.z, this.centerPos.z, u);
      const fy = this.ctx.getGroundY(fx, fz) + 0.22;
      _front.set(fx, fy, fz);

      for (const mat of [this.glowMat, this.coreMat]) {
        mat.uniforms.uFront.value.copy(_front);
      }

      const dist = u * this.distance;
      if (dist - this.lastBurnDist >= 3.8) {
        this.lastBurnDist = dist;
        _pos.set(fx, fy - 0.22, fz);
        this.ctx.decals.spawnScorch(_pos, 1.35 * this.radiusScale, 0x9c6bff, 3.2, 'scorch');
      }

      if (this.lightHandle) {
        this.ctx.lights.set(this.lightHandle, _front, 0xc084fc, 8.5, 16, dt);
      }
      return;
    }

    // Phase 2..4: Snap open & hold cage
    if (!this.snapped) {
      this.snapped = true;
      this.nextDotTime = t + 0.45;
      this.ribbonGeom.instanceCount = COUNT_COLUMN + COUNT_TENDRIL + COUNT_RIM;
      for (const mat of [this.glowMat, this.coreMat]) {
        mat.uniforms.uCountLeash.value = 0;
        mat.uniforms.uCountColumn.value = COUNT_COLUMN;
        mat.uniforms.uCountTendril.value = COUNT_TENDRIL;
        mat.uniforms.uCountRim.value = COUNT_RIM;
      }
      this.fieldMesh.visible = true;

      this.ctx.decals.spawnScorch(
        this.centerPos,
        this.zoneRadius * 1.15,
        0xc084fc,
        5.5,
        'rune'
      );

      this.ctx.particles.emitBurst('spark', this.centerPos, 28, {
        color: 0xffffff,
        colorAlt: 0xc084fc,
        speedMin: 6.0,
        speedMax: 16.0,
        upBias: 0.85,
        spread: 1.0,
        lifeMin: 0.25,
        lifeMax: 0.6,
        sizeMin: 0.16,
        sizeMax: 0.36,
      });

      this.ctx.feedback.onShake(0.48, 0.26);
      this.ctx.feedback.onFlash(0xc3b0ff, 0.26);
      this.ctx.feedback.onChromaticPulse(0.28);
      this.ctx.feedback.onSfx?.('snare_snap');

      this.ctx.emitHitZone({
        abilityId: 'voltaic_snare',
        casterId: this.casterId,
        casterName: this.casterName,
        isLocal: this.isLocal,
        shape: 'sphere',
        center: new THREE.Vector3(this.centerPos.x, this.centerPos.y + 1.0, this.centerPos.z),
        radius: this.zoneRadius,
        damage: spec.baseDamage * this.powerScale,
        isDot: false,
        color: spec.color,
        slowFactor: spec.slowFactor,
        slowDuration: spec.slowDuration,
      });
    }

    const openAge = t - this.travelDuration;
    const snapU = saturate(openAge / this.snapDuration);
    // Snaps open past radius (overshoot) and settles onto zoneRadius
    const liveRadius = this.zoneRadius * Math.max(0.15, easeOutBack(snapU, 2.2));
    const liveHeight = 6.8 * Math.sqrt(this.radiusScale) * easeOutCubic(snapU);
    const fade = 1 - smoothstep(this.holdEnd, this.duration, t);

    for (const mat of [this.glowMat, this.coreMat]) {
      mat.uniforms.uRadius.value = liveRadius;
      mat.uniforms.uHeight.value = liveHeight * (0.35 + 0.65 * fade);
      mat.uniforms.uFade.value = fade;
    }

    const quadSize = Math.max(liveRadius, this.zoneRadius) * 2.55;
    this.fieldMesh.scale.set(quadSize, 1, quadSize);
    this.fieldMat.uniforms.uQuadSize.value = quadSize;
    this.fieldMat.uniforms.uRadius.value = liveRadius;
    this.fieldMat.uniforms.uFade.value = fade * saturate(openAge / 0.14);

    // Periodic AoE DoT + heavy slow ticks while cage holds
    if (t < this.holdEnd && t >= this.nextDotTime) {
      this.nextDotTime = t + 0.45;
      this.ctx.emitHitZone({
        abilityId: 'voltaic_snare',
        casterId: this.casterId,
        casterName: this.casterName,
        isLocal: this.isLocal,
        shape: 'sphere',
        center: new THREE.Vector3(this.centerPos.x, this.centerPos.y + 1.0, this.centerPos.z),
        radius: this.zoneRadius,
        damage: (spec.dotDamage ?? 20) * 0.55 * this.powerScale,
        isDot: true,
        color: spec.color,
        slowFactor: spec.slowFactor,
        slowDuration: spec.slowDuration,
      });
    }

    // Updraft motes pulled inward & skyward + crackling rim sparks
    if (fade > 0.12) {
      this.particleAccum += dt * 36 * fade;
      while (this.particleAccum >= 1) {
        this.particleAccum -= 1;
        const ang = Math.random() * Math.PI * 2;
        if (Math.random() < 0.55) {
          const rad = (0.25 + Math.random() * 0.75) * liveRadius;
          const px = this.centerPos.x + Math.cos(ang) * rad;
          const pz = this.centerPos.z + Math.sin(ang) * rad;
          _pos.set(px, this.ctx.getGroundY(px, pz) + 0.25, pz);
          _vel.set(-Math.cos(ang) * 3.4, 5.2 + Math.random() * 4.0, -Math.sin(ang) * 3.4);
          this.ctx.particles.emit({
            channel: 'soft',
            position: _pos,
            velocity: _vel,
            color: Math.random() < 0.5 ? 0xc084fc : 0x67e8f9,
            life: 0.45 + Math.random() * 0.35,
            size: 0.24 + Math.random() * 0.32,
          });
        } else {
          const px = this.centerPos.x + Math.cos(ang) * liveRadius;
          const pz = this.centerPos.z + Math.sin(ang) * liveRadius;
          _pos.set(px, this.ctx.getGroundY(px, pz) + 0.3 + Math.random() * 0.8, pz);
          _vel.set((Math.random() - 0.5) * 6, 3.0 + Math.random() * 5.0, (Math.random() - 0.5) * 6);
          this.ctx.particles.emit({
            channel: 'spark',
            position: _pos,
            velocity: _vel,
            color: Math.random() < 0.45 ? 0xffffff : 0xc084fc,
            life: 0.18 + Math.random() * 0.24,
            size: 0.14 + Math.random() * 0.18,
          });
        }
      }
    }

    if (this.lightHandle) {
      _pos.set(this.centerPos.x, this.centerPos.y + 3.0, this.centerPos.z);
      const flicker = 0.82 + 0.18 * Math.sin(globalTime * 55 + this.seed);
      this.ctx.lights.set(this.lightHandle, _pos, 0xc084fc, 13.0 * flicker * fade, 22, dt);
    }
  }

  protected onStop(): void {
    this.fieldMesh.visible = false;
    this.ribbonGeom.instanceCount = 0;
    this.ctx.lights.release(this.lightHandle);
    this.lightHandle = null;
  }
}
