import * as THREE from 'three';
import { AbilityBase } from './AbilityBase';
import { ABILITY_BY_ID } from './AbilitySpecs';
import type { AbilityCastParams } from '../types';
import type { PooledLightHandle, VfxCoreContext } from '../core/VfxContext';
import { noiseGLSL } from '../shaders/glslLib';
import {
  clamp,
  createCrystalGeometry,
  createRingDiscGeometry,
  easeOutBack,
  easeOutCubic,
  hash11,
  lerp,
  saturate,
  smoothstep,
} from './ProceduralGeom';

const CRYSTAL_COUNT = 96;
const LINE_COUNT = 64;
const TAU = Math.PI * 2;

const _pos = new THREE.Vector3();
const _side = new THREE.Vector3();
const _leanDir = new THREE.Vector3();
const _axis = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _dummy = new THREE.Object3D();
const _spin = new THREE.Quaternion();
const _tilt = new THREE.Quaternion();
const _vel = new THREE.Vector3();

const ICE_VERTEX = /* glsl */ `
  attribute float aSeed;
  attribute float aBirth;
  attribute float aDissolve;

  varying vec3 vLocal;
  varying vec3 vWorld;
  varying vec3 vNormalW;
  varying vec3 vView;
  varying float vSeed;
  varying float vBirth;
  varying float vDissolve;

  void main() {
    vLocal = position;
    vSeed = aSeed;
    vBirth = aBirth;
    vDissolve = aDissolve;

    vec3 objNormal = normal;
    vec4 worldPos;

    #ifdef USE_INSTANCING
      mat3 im = mat3(instanceMatrix);
      vec3 invScale = max(vec3(dot(im[0], im[0]), dot(im[1], im[1]), dot(im[2], im[2])), vec3(1e-5));
      objNormal = im * (objNormal / invScale);
      worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
    #else
      worldPos = modelMatrix * vec4(position, 1.0);
    #endif

    vWorld = worldPos.xyz;
    vNormalW = normalize(mat3(modelMatrix) * objNormal);
    vView = cameraPosition - worldPos.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const ICE_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform vec3 uColorDeep;
  uniform vec3 uColorIce;
  uniform vec3 uColorRim;
  uniform vec3 uColorCore;

  varying vec3 vLocal;
  varying vec3 vWorld;
  varying vec3 vNormalW;
  varying vec3 vView;
  varying float vSeed;
  varying float vBirth;
  varying float vDissolve;

  ${noiseGLSL}

  void main() {
    float disNoise = snoise01(vLocal * 4.5 + vSeed * 9.0) * 0.65 + (1.0 - clamp(vLocal.y, 0.0, 1.0)) * 0.35;
    if (vDissolve > 0.001 && disNoise < vDissolve) discard;
    float disEdge = vDissolve > 0.001 ? smoothstep(vDissolve + 0.14, vDissolve, disNoise) : 0.0;

    vec3 N = normalize(vNormalW);
    vec3 V = normalize(vView);
    if (dot(N, V) < 0.0) N = -N;

    float ndv = clamp(dot(N, V), 0.0, 1.0);
    vec3 sunDir = normalize(vec3(0.45, 0.82, 0.35));
    float ndl = max(dot(N, sunDir), 0.0);
    float hemi = N.y * 0.5 + 0.5;
    vec3 H = normalize(sunDir + V);
    float spec = pow(max(dot(N, H), 0.0), 64.0);

    float thickness = clamp(ndv * 1.18, 0.0, 1.0);
    float fres = pow(1.0 - ndv, 2.35);

    // World-space internal fracture planes
    float cracks = smoothstep(0.56, 0.97, ridged(vWorld * 2.4 + vSeed * 17.0));
    // Local-space milky veining & basal rime
    float veins = smoothstep(0.44, 0.92, fbm3(vLocal * 8.5 + vSeed * 11.0) * 0.5 + 0.5);
    float rime = smoothstep(0.52, 0.0, vLocal.y) * (0.5 + 0.5 * fbm3(vLocal * 9.0 + vSeed * 5.0));

    vec3 body = mix(uColorIce, uColorDeep, thickness);
    body = mix(body, uColorRim, veins * 0.32);
    body = mix(body, uColorRim, cracks * 0.35);
    body = mix(body, uColorRim, clamp(rime, 0.0, 1.0) * 0.48);

    // Crisp faceted shading + subsurface wrap
    float lighting = 0.42 + 0.38 * hemi + 0.55 * ndl;
    vec3 color = body * lighting * (0.72 + 0.52 * ndv);

    // Subsurface cyan-white internal glow + grazing Fresnel + pinpoint glints
    float glint = pow(clamp(snoise(vWorld * 14.0 + vec3(0.0, uTime * 0.75, 0.0) + vSeed * 23.0), 0.0, 1.0), 12.0);
    vec3 glow = uColorRim * fres * 1.65;
    glow += uColorCore * (cracks * 0.85 + veins * 0.35 + (1.0 - ndv) * 0.35) * 1.15;
    glow += uColorRim * (glint * (0.35 + fres) * 1.8 + spec * 1.1);
    glow += uColorCore * vBirth * 2.4;
    glow += uColorRim * disEdge * 2.6;
    glow /= (1.0 + glow * 0.24);

    color += glow;
    float alpha = clamp(0.72 + 0.35 * fres + cracks * 0.14 + disEdge * 0.4, 0.0, 0.98);
    alpha *= (1.0 - smoothstep(0.86, 1.0, vDissolve));
    if (alpha < 0.01) discard;

    gl_FragColor = vec4(color, alpha);
  }
`;

const RING_VERTEX = /* glsl */ `
  #define TAU 6.283185307179586

  uniform vec3 uCenter;
  uniform float uInnerRadius;
  uniform float uOuterRadius;

  varying float vBand;
  varying float vAngle;

  void main() {
    float band = position.x;
    float a = position.y;
    float ang = a * TAU;
    float r = mix(uInnerRadius, uOuterRadius, band);
    vec3 world = uCenter + vec3(cos(ang) * r, 0.08 + band * 0.08, sin(ang) * r);
    vBand = band;
    vAngle = a;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(world, 1.0);
  }
`;

const RING_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uFade;
  uniform vec3 uColorA;
  uniform vec3 uColorB;

  varying float vBand;
  varying float vAngle;

  ${noiseGLSL}

  void main() {
    float bandProfile = 1.0 - abs(vBand * 2.0 - 1.0);
    float crest = pow(clamp(bandProfile, 0.0, 1.0), 1.8);
    float n = snoise01(vec3(cos(vAngle * 6.283185) * 3.0, sin(vAngle * 6.283185) * 3.0, uTime * 2.5));
    vec3 col = mix(uColorA, uColorB, crest) * (1.2 + 0.5 * n);
    float alpha = crest * (0.65 + 0.35 * n) * uFade;
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(col, alpha);
  }
`;

interface SpikeRecord {
  impact: boolean;
  along: number;
  lateral: number;
  angle: number;
  radial: number;
  heightScale: number;
  radiusScale: number;
  yaw: number;
  lean: number;
  stagger: number;
  x: number;
  y: number;
  z: number;
  eruptTime: number;
  dissolveDelay: number;
}

export class IceLanceAbility extends AbilityBase {
  private readonly crystalMesh: THREE.InstancedMesh;
  private readonly crystalMat: THREE.ShaderMaterial;
  private readonly seedAttr: THREE.InstancedBufferAttribute;
  private readonly birthAttr: THREE.InstancedBufferAttribute;
  private readonly dissolveAttr: THREE.InstancedBufferAttribute;

  private readonly ringMesh: THREE.Mesh;
  private readonly ringMat: THREE.ShaderMaterial;

  private readonly records: SpikeRecord[] = [];
  private lightHandle: PooledLightHandle | null = null;
  private travelDuration = 0.42;
  private lineHitDone = false;
  private impactDone = false;
  private lastDecalDist = -10;
  private mistAccum = 0;

  constructor(ctx: VfxCoreContext) {
    super('frost_lance', ctx);
    this.duration = 2.85;

    const geom = createCrystalGeometry({
      seed: 11.7,
      sides: 6,
      taper: 0.12,
      roughness: 0.32,
      bend: 0.24,
    });

    this.seedAttr = new THREE.InstancedBufferAttribute(new Float32Array(CRYSTAL_COUNT), 1);
    this.birthAttr = new THREE.InstancedBufferAttribute(new Float32Array(CRYSTAL_COUNT), 1);
    this.dissolveAttr = new THREE.InstancedBufferAttribute(new Float32Array(CRYSTAL_COUNT), 1);
    geom.setAttribute('aSeed', this.seedAttr);
    geom.setAttribute('aBirth', this.birthAttr);
    geom.setAttribute('aDissolve', this.dissolveAttr);

    this.crystalMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: true,
      depthTest: true,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uColorDeep: { value: new THREE.Color('#275c70') },
        uColorIce: { value: new THREE.Color('#7cd8ff') },
        uColorRim: { value: new THREE.Color('#f2feff') },
        uColorCore: { value: new THREE.Color('#5ce1ff') },
      },
      vertexShader: ICE_VERTEX,
      fragmentShader: ICE_FRAGMENT,
    });

    this.crystalMesh = new THREE.InstancedMesh(geom, this.crystalMat, CRYSTAL_COUNT);
    this.crystalMesh.frustumCulled = false;
    this.crystalMesh.count = 0;
    this.crystalMesh.renderOrder = 4;
    this.group.add(this.crystalMesh);

    const ringGeom = createRingDiscGeometry(1, 44);
    this.ringMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uCenter: { value: new THREE.Vector3() },
        uInnerRadius: { value: 0.2 },
        uOuterRadius: { value: 1.0 },
        uFade: { value: 0 },
        uColorA: { value: new THREE.Color('#5fd0ff') },
        uColorB: { value: new THREE.Color('#f2feff') },
      },
      vertexShader: RING_VERTEX,
      fragmentShader: RING_FRAGMENT,
    });

    this.ringMesh = new THREE.Mesh(ringGeom, this.ringMat);
    this.ringMesh.frustumCulled = false;
    this.ringMesh.visible = false;
    this.ringMesh.renderOrder = 9;
    this.group.add(this.ringMesh);

    for (let i = 0; i < CRYSTAL_COUNT; i++) {
      this.records.push({
        impact: i >= LINE_COUNT,
        along: 0,
        lateral: 0,
        angle: 0,
        radial: 0,
        heightScale: 1,
        radiusScale: 1,
        yaw: 0,
        lean: 0.25,
        stagger: 0,
        x: 0,
        y: 0,
        z: 0,
        eruptTime: -1,
        dissolveDelay: 0,
      });
    }
  }

  protected onCast(_params: AbilityCastParams): void {
    const spec = ABILITY_BY_ID.frost_lance;
    const widthHalf = spec.radius * 0.62 * this.radiusScale;
    const impactRadius = spec.radius * 1.15 * this.radiusScale;

    this.travelDuration = clamp(this.distance / 42, 0.26, 0.52);
    this.duration = 2.65 + this.travelDuration;
    this.lineHitDone = false;
    this.impactDone = false;
    this.lastDecalDist = -4;
    this.mistAccum = 0;

    _side.set(-this.dir.z, 0, this.dir.x);

    const seedArr = this.seedAttr.array as Float32Array;
    const birthArr = this.birthAttr.array as Float32Array;
    const disArr = this.dissolveAttr.array as Float32Array;

    for (let i = 0; i < CRYSTAL_COUNT; i++) {
      const r = this.records[i];
      const s = this.seed + i * 13.71;
      seedArr[i] = hash11(s * 1.13) * 10;
      birthArr[i] = 0;
      disArr[i] = 0;
      r.eruptTime = -1;
      r.yaw = hash11(s + 3.1) * TAU;
      r.stagger = hash11(s + 7.7) * 0.09;
      r.dissolveDelay = hash11(s + 11.3) * 0.35;

      if (!r.impact) {
        const u = (i + 0.3 + hash11(s + 1.7) * 0.6) / LINE_COUNT;
        r.along = clamp(u, 0.03, 0.99);
        const signedLat = (hash11(s + 2.9) * 2 - 1) * (0.28 + 0.72 * Math.pow(r.along, 0.75));
        r.lateral = signedLat;
        const spread = widthHalf * (0.45 + 0.85 * r.along);
        r.x = this.origin.x + this.dir.x * (r.along * this.distance) + _side.x * signedLat * spread;
        r.z = this.origin.z + this.dir.z * (r.along * this.distance) + _side.z * signedLat * spread;
        r.y = this.ctx.getGroundY(r.x, r.z) - 0.14;

        // Small near caster -> tall crystal wall near far end
        const growthCurve = Math.pow(r.along, 0.85);
        const isRubble = hash11(s + 5.1) < 0.28;
        r.heightScale = isRubble
          ? lerp(0.55, 1.35, growthCurve) * (0.75 + hash11(s + 6.3) * 0.5)
          : lerp(0.95, 4.35, growthCurve) * (0.72 + hash11(s + 6.3) * 0.52);
        r.radiusScale = isRubble
          ? lerp(0.32, 0.62, growthCurve) * (0.7 + hash11(s + 8.1) * 0.55)
          : lerp(0.34, 0.92, growthCurve) * (0.75 + hash11(s + 8.1) * 0.45);
        r.lean = lerp(0.22, 0.46, hash11(s + 9.4));
      } else {
        const idx = i - LINE_COUNT;
        const clusterCount = CRYSTAL_COUNT - LINE_COUNT;
        r.angle = (idx / clusterCount) * TAU + (hash11(s + 2.1) - 0.5) * 0.35;
        r.radial = 0.25 + 0.75 * Math.sqrt(hash11(s + 4.3));
        const dist = r.radial * impactRadius;
        r.x = this.target.x + Math.cos(r.angle) * dist;
        r.z = this.target.z + Math.sin(r.angle) * dist;
        r.y = this.ctx.getGroundY(r.x, r.z) - 0.16;

        const outerBoost = 1.0 - r.radial * 0.28;
        r.heightScale = lerp(2.2, 4.9, hash11(s + 6.7)) * outerBoost * Math.sqrt(this.radiusScale);
        r.radiusScale = lerp(0.55, 1.05, hash11(s + 8.3)) * Math.sqrt(this.radiusScale);
        r.lean = lerp(0.28, 0.68, r.radial);
      }
    }

    this.seedAttr.needsUpdate = true;
    this.birthAttr.needsUpdate = true;
    this.dissolveAttr.needsUpdate = true;
    this.crystalMesh.count = CRYSTAL_COUNT;

    const targetGy = this.ctx.getGroundY(this.target.x, this.target.z);
    this.ringMat.uniforms.uCenter.value.set(this.target.x, targetGy, this.target.z);
    this.ringMesh.visible = false;

    this.lightHandle = this.ctx.lights.acquire();
    this.ctx.feedback.onSfx?.('ice_cast');

    // Cast muzzle frost puff
    _pos.set(this.origin.x, this.ctx.getGroundY(this.origin.x, this.origin.z) + 0.6, this.origin.z);
    this.ctx.particles.emitBurst('smoke', _pos, 8, {
      color: 0xdcf6ff,
      colorAlt: 0x7dd3fc,
      speedMin: 1.5,
      speedMax: 4.0,
      upBias: 0.4,
      spread: 0.7,
      lifeMin: 0.45,
      lifeMax: 0.9,
      sizeMin: 0.9,
      sizeMax: 1.8,
    });
  }

  protected onUpdate(dt: number, globalTime: number): void {
    const spec = ABILITY_BY_ID.frost_lance;
    const t = this.elapsed;
    const frontProgress = saturate(t / this.travelDuration);
    const dissolveStart = this.duration - 0.95;

    this.crystalMat.uniforms.uTime.value = globalTime;
    this.ringMat.uniforms.uTime.value = globalTime;

    _side.set(-this.dir.z, 0, this.dir.x);

    // Stamp frost decals along the advancing cast line
    const frontDist = frontProgress * this.distance;
    if (frontDist - this.lastDecalDist >= 3.4 && frontProgress < 0.96) {
      this.lastDecalDist = frontDist;
      const dx = this.origin.x + this.dir.x * frontDist;
      const dz = this.origin.z + this.dir.z * frontDist;
      const dy = this.ctx.getGroundY(dx, dz);
      _pos.set(dx, dy, dz);
      this.ctx.decals.spawnScorch(
        _pos,
        lerp(1.4, 2.8, frontProgress) * this.radiusScale,
        0x7dd3fc,
        4.2,
        'frost'
      );
      this.ctx.particles.emitBurst('debris', _pos, 4, {
        color: 0xe0f8ff,
        colorAlt: 0x38bdf8,
        speedMin: 3.0,
        speedMax: 7.5,
        upBias: 0.85,
        spread: 0.65,
        lifeMin: 0.35,
        lifeMax: 0.75,
        sizeMin: 0.16,
        sizeMax: 0.34,
      });
    }

    // Mid-sweep line HitZone
    if (!this.lineHitDone && frontProgress >= 0.55) {
      this.lineHitDone = true;
      const originGy = this.ctx.getGroundY(this.origin.x, this.origin.z);
      const targetGy = this.ctx.getGroundY(this.target.x, this.target.z);
      this.ctx.emitHitZone({
        abilityId: 'frost_lance',
        casterId: this.casterId,
        casterName: this.casterName,
        isLocal: this.isLocal,
        shape: 'line',
        center: new THREE.Vector3(this.origin.x, originGy + 0.6, this.origin.z),
        end: new THREE.Vector3(this.target.x, targetGy + 0.6, this.target.z),
        radius: spec.radius * 0.95 * this.radiusScale,
        damage: spec.baseDamage * 0.75 * this.powerScale,
        isDot: false,
        color: spec.color,
        slowFactor: spec.slowFactor,
        slowDuration: spec.slowDuration,
      });
    }

    // Far-end impact eruption
    if (!this.impactDone && frontProgress >= 1.0) {
      this.impactDone = true;
      const ty = this.ctx.getGroundY(this.target.x, this.target.z);
      _pos.set(this.target.x, ty, this.target.z);

      this.ctx.decals.spawnScorch(_pos, spec.radius * 1.45 * this.radiusScale, 0x38bdf8, 5.2, 'frost');
      this.ctx.particles.emitBurst('debris', _pos, 18, {
        color: 0xf2feff,
        colorAlt: 0x38bdf8,
        speedMin: 5.5,
        speedMax: 12.0,
        upBias: 0.9,
        spread: 0.85,
        lifeMin: 0.45,
        lifeMax: 1.0,
        sizeMin: 0.18,
        sizeMax: 0.42,
      });
      this.ctx.particles.emitBurst('smoke', _pos, 14, {
        color: 0xe0f7ff,
        colorAlt: 0x7dd3fc,
        speedMin: 2.0,
        speedMax: 5.5,
        upBias: 0.35,
        spread: 1.0,
        lifeMin: 0.7,
        lifeMax: 1.4,
        sizeMin: 1.3,
        sizeMax: 2.6,
      });
      this.ctx.particles.emitBurst('soft', _pos, 16, {
        color: 0xffffff,
        colorAlt: 0x38bdf8,
        speedMin: 2.5,
        speedMax: 8.0,
        upBias: 0.75,
        spread: 0.95,
        lifeMin: 0.5,
        lifeMax: 1.15,
        sizeMin: 0.22,
        sizeMax: 0.52,
      });

      this.ctx.feedback.onShake(0.38, 0.24);
      this.ctx.feedback.onFlash(0xa9e4ff, 0.2);
      this.ctx.feedback.onSfx?.('ice_impact');

      this.ctx.emitHitZone({
        abilityId: 'frost_lance',
        casterId: this.casterId,
        casterName: this.casterName,
        isLocal: this.isLocal,
        shape: 'sphere',
        center: new THREE.Vector3(this.target.x, ty + 0.8, this.target.z),
        radius: spec.radius * 1.2 * this.radiusScale,
        damage: spec.baseDamage * this.powerScale,
        isDot: false,
        color: spec.color,
        slowFactor: spec.slowFactor,
        slowDuration: spec.slowDuration,
        knockback: 4.5,
      });
    }

    // Update impact shockwave ring
    if (this.impactDone) {
      const ringAge = t - this.travelDuration;
      const ringLife = 0.52;
      if (ringAge >= 0 && ringAge < ringLife) {
        const u = easeOutCubic(ringAge / ringLife);
        const maxR = spec.radius * 1.7 * this.radiusScale;
        this.ringMat.uniforms.uOuterRadius.value = lerp(0.5, maxR, u);
        this.ringMat.uniforms.uInnerRadius.value = lerp(0.1, maxR * 0.72, u);
        this.ringMat.uniforms.uFade.value = (1 - u) * 0.95;
        this.ringMesh.visible = true;
      } else {
        this.ringMesh.visible = false;
      }
    }

    // Update all 96 instanced crystals
    const birthArr = this.birthAttr.array as Float32Array;
    const disArr = this.dissolveAttr.array as Float32Array;

    for (let i = 0; i < CRYSTAL_COUNT; i++) {
      const r = this.records[i];
      if (r.eruptTime < 0) {
        const shouldTrigger = r.impact
          ? frontProgress >= 1.0 && t >= this.travelDuration + r.stagger
          : frontProgress >= r.along && t >= r.along * this.travelDuration + r.stagger * 0.5;
        if (shouldTrigger) {
          r.eruptTime = t;
        }
      }

      if (r.eruptTime < 0) {
        _dummy.position.set(r.x, r.y - 5, r.z);
        _dummy.scale.set(0.0001, 0.0001, 0.0001);
        _dummy.updateMatrix();
        this.crystalMesh.setMatrixAt(i, _dummy.matrix);
        birthArr[i] = 0;
        disArr[i] = 0;
        continue;
      }

      const age = t - r.eruptTime;
      const riseT = saturate(age / 0.16);
      const rise = easeOutBack(riseT, 1.25);
      birthArr[i] = Math.pow(1 - saturate(age / 0.34), 2);

      const disT = saturate((t - (dissolveStart + r.dissolveDelay)) / 0.55);
      disArr[i] = disT;
      const sink = disT * disT * 0.45;

      // Lean direction: line crystals lean forward & outward; impact cluster leans radially outward
      if (!r.impact) {
        _leanDir
          .copy(this.dir)
          .multiplyScalar(0.85)
          .addScaledVector(_side, r.lateral * 0.65)
          .normalize();
      } else {
        _leanDir.set(Math.cos(r.angle), 0, Math.sin(r.angle));
      }

      _axis.crossVectors(_up, _leanDir);
      if (_axis.lengthSq() < 1e-6) _axis.set(1, 0, 0);
      else _axis.normalize();

      _tilt.setFromAxisAngle(_axis, r.lean);
      _spin.setFromAxisAngle(_up, r.yaw);
      _dummy.quaternion.copy(_tilt).multiply(_spin);

      const scaleY = Math.max(0.001, r.heightScale * rise * (1 - disT * 0.25));
      const scaleXZ = Math.max(0.001, r.radiusScale * (0.4 + 0.6 * saturate(rise)));
      _dummy.position.set(r.x, r.y - sink, r.z);
      _dummy.scale.set(scaleXZ, scaleY, scaleXZ);
      _dummy.updateMatrix();
      this.crystalMesh.setMatrixAt(i, _dummy.matrix);
    }

    this.crystalMesh.instanceMatrix.needsUpdate = true;
    this.birthAttr.needsUpdate = true;
    this.dissolveAttr.needsUpdate = true;

    // Continuous cold frost mist drifting off crystals
    if (t < dissolveStart + 0.2) {
      this.mistAccum += dt * 16;
      while (this.mistAccum >= 1) {
        this.mistAccum -= 1;
        const u = Math.random() * Math.max(0.1, frontProgress);
        const lat = (Math.random() - 0.5) * spec.radius * 1.1 * this.radiusScale;
        const mx = this.origin.x + this.dir.x * (u * this.distance) + _side.x * lat;
        const mz = this.origin.z + this.dir.z * (u * this.distance) + _side.z * lat;
        const my = this.ctx.getGroundY(mx, mz) + 0.35 + Math.random() * 0.8;
        _pos.set(mx, my, mz);
        _vel.set((Math.random() - 0.5) * 1.2, 0.7 + Math.random() * 1.1, (Math.random() - 0.5) * 1.2);
        this.ctx.particles.emit({
          channel: 'smoke',
          position: _pos,
          velocity: _vel,
          color: 0xcdefff,
          life: 0.75 + Math.random() * 0.5,
          size: 1.0 + Math.random() * 1.1,
        });
      }
    }

    // Pooled cyan light follows front then illuminates impact crystal wall
    if (this.lightHandle) {
      const lx = lerp(this.origin.x, this.target.x, frontProgress);
      const lz = lerp(this.origin.z, this.target.z, frontProgress);
      const ly = this.ctx.getGroundY(lx, lz) + 2.2;
      _pos.set(lx, ly, lz);
      const fadeOut = 1 - smoothstep(dissolveStart, this.duration, t);
      const burstBoost = this.impactDone ? 1 + Math.exp(-(t - this.travelDuration) * 5.0) * 1.2 : 1.0;
      this.ctx.lights.set(this.lightHandle, _pos, 0x38bdf8, 8.5 * burstBoost * fadeOut, 16, dt);
    }
  }

  protected onStop(): void {
    this.crystalMesh.count = 0;
    this.ringMesh.visible = false;
    this.ctx.lights.release(this.lightHandle);
    this.lightHandle = null;
  }
}
