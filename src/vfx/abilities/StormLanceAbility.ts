import * as THREE from 'three';
import { AbilityBase } from './AbilityBase';
import { ABILITY_BY_ID } from './AbilitySpecs';
import type { AbilityCastParams } from '../types';
import type { PooledLightHandle, VfxCoreContext } from '../core/VfxContext';
import { noiseGLSL } from '../shaders/glslLib';
import { clamp, createRibbonGeometry, easeOutCubic, lerp, saturate, smoothstep } from './ProceduralGeom';

const STRAND_COUNT = 14;
const RIBBON_NODES = 72;

const _pos = new THREE.Vector3();
const _vel = new THREE.Vector3();
const _originPt = new THREE.Vector3();
const _targetPt = new THREE.Vector3();
const _side = new THREE.Vector3();

const BOLT_VERTEX = /* glsl */ `
  #define PI  3.141592653589793
  #define TAU 6.283185307179586

  uniform float uTime;
  uniform vec3 uOrigin;
  uniform vec3 uTarget;
  uniform vec3 uSide;
  uniform float uSeed;
  uniform float uStrands;
  uniform float uSpread;
  uniform float uJitter;
  uniform float uWidth;
  uniform float uWidthScale;
  uniform float uFade;
  uniform float uRestrike;

  attribute float aStrand;

  varying float vT;
  varying float vSide;
  varying float vStrand;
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
    float freq = 0.88 * span;
    float scroll = uTime * 3.4;
    for (int i = 0; i < 4; i++) {
      o.x += amp * vnoise(t * freq + scroll, seed + 13.0 * float(i));
      o.y += amp * vnoise(t * freq + scroll * 1.17, seed + 71.3 + 13.0 * float(i));
      amp *= 0.55;
      freq *= 2.0;
      scroll *= 1.63;
    }
    return o;
  }

  vec3 boltPoint(float t, float seed, float radial, vec3 n1, vec3 n2, float span) {
    vec3 axis = mix(uOrigin, uTarget, t);
    axis.y += 0.35 * sin(t * PI);

    float ends = smoothstep(0.0, 0.14, t) * mix(1.0, smoothstep(0.0, 0.14, 1.0 - t), 0.82);
    vec2 offset = kink(t, seed, span) * uJitter * ends;

    float angle = seed * TAU + (t * 0.5 + uTime * 0.85) * TAU;
    float reach = mix(0.06, uSpread, pow(clamp(t, 0.0, 1.0), 1.45));
    offset += vec2(cos(angle), sin(angle)) * reach * radial;

    return axis + n1 * offset.x + n2 * offset.y;
  }

  void main() {
    float t = position.x;
    float side = position.y;
    vT = t;
    vSide = side;

    vec3 delta = uTarget - uOrigin;
    float span = max(length(delta), 0.01);
    vec3 dir = delta / span;
    vec3 n1 = uSide - dir * dot(uSide, dir);
    n1 = length(n1) > 1e-4 ? normalize(n1) : normalize(cross(dir, vec3(0.0, 1.0, 0.0)));
    vec3 n2 = normalize(cross(dir, n1));

    float strike = floor(uTime * max(uRestrike, 1.0));
    float seed = hash11(aStrand * 7.13 + uSeed + strike * 3.77) * 97.0;
    float radial = uStrands <= 1.0 ? 0.0 : aStrand / (uStrands - 1.0);
    vStrand = radial;

    vec3 hereLocal = boltPoint(t, seed, radial, n1, n2, span);
    float stepT = 0.02;
    float ahead = t + stepT;
    float flip = 1.0;
    if (ahead > 1.0) { ahead = t - stepT; flip = -1.0; }
    vec3 nextPt = boltPoint(ahead, seed, radial, n1, n2, span);
    vec3 tangent = (nextPt - hereLocal) * flip;
    tangent = length(tangent) > 1e-5 ? normalize(tangent) : dir;

    vec3 here = (modelMatrix * vec4(hereLocal, 1.0)).xyz;
    vec3 toCamera = normalize(cameraPosition - here);
    vec3 binormal = cross(tangent, toCamera);
    float bl = length(binormal);
    binormal = bl > 1e-4 ? binormal / bl : n1;

    float flash = mix(1.0, hash11(floor(uTime * 34.0) + aStrand * 3.7 + uSeed), 0.52);
    vFlash = flash;

    float halfWidth = uWidth * uWidthScale;
    halfWidth *= mix(1.0, 0.52, clamp(t, 0.0, 1.0));
    halfWidth *= mix(2.1, 0.85, radial);
    halfWidth *= flash * uFade;

    vec4 mv = viewMatrix * vec4(here + binormal * side * halfWidth, 1.0);
    gl_Position = projectionMatrix * mv;
  }
`;

const BOLT_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uSeed;
  uniform float uProgress;
  uniform float uFade;
  uniform float uPassOpacity;
  uniform vec3 uColorCore;
  uniform vec3 uColorInner;
  uniform vec3 uColorOuter;
  uniform vec3 uColorHalo;

  varying float vT;
  varying float vSide;
  varying float vStrand;
  varying float vFlash;

  ${noiseGLSL}

  void main() {
    float tip = 0.085;
    float drawn = smoothstep(uProgress, uProgress - tip, vT);
    if (drawn <= 0.002) discard;

    float v = clamp(abs(vSide), 0.0, 1.0);

    #ifdef BOLT_GLOW
      float profile = pow(1.0 - v, 2.3);
      vec3 color = mix(uColorHalo, uColorOuter, profile);
      float alpha = profile;
    #else
      float profile = pow(1.0 - v, 3.2);
      vec3 color = mix(uColorOuter, uColorInner, smoothstep(0.0, 0.5, profile));
      color = mix(color, uColorCore, smoothstep(0.45, 1.0, profile));
      float alpha = profile;
    #endif

    // Ionized breakdown leading tip
    color += uColorCore * smoothstep(uProgress - tip * 2.0, uProgress, vT) * 2.0;

    float flicker = 1.0 - 0.32 * hash11(floor(uTime * 36.0) + uSeed);
    alpha *= drawn * flicker * vFlash * uFade * uPassOpacity;
    alpha *= mix(1.0, 0.65, vStrand);
    if (alpha < 0.004) discard;

    gl_FragColor = vec4(color * 1.9, alpha);
  }
`;

const SHELL_VERTEX = /* glsl */ `
  uniform float uTime;
  uniform float uSeed;

  varying vec3 vNormalW;
  varying vec3 vView;
  varying vec3 vLocal;

  ${noiseGLSL}

  void main() {
    vLocal = position;
    float n = snoise(normal * 3.5 + vec3(uTime * 6.0, uSeed, 0.0));
    vec3 displaced = position + normal * (n * 0.14);
    vec4 worldPos = modelMatrix * vec4(displaced, 1.0);
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vView = cameraPosition - worldPos.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const SHELL_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uSeed;
  uniform float uFade;
  uniform vec3 uColorInner;
  uniform vec3 uColorOuter;

  varying vec3 vNormalW;
  varying vec3 vView;
  varying vec3 vLocal;

  ${noiseGLSL}

  void main() {
    vec3 N = normalize(vNormalW);
    vec3 V = normalize(vView);
    float facing = abs(dot(N, V));
    float rim = pow(1.0 - facing, 2.2);

    float arcs = smoothstep(0.66, 0.96, ridged(vLocal * 3.2 + vec3(0.0, uTime * 5.0, uSeed)));
    vec3 col = mix(uColorOuter, uColorInner, clamp(rim * 0.7 + arcs, 0.0, 1.0));
    col += vec3(1.0) * arcs * 1.6;
    float alpha = (rim * 0.9 + arcs * 0.85) * uFade;
    if (alpha < 0.005) discard;
    gl_FragColor = vec4(col * 1.6, alpha);
  }
`;

function createBoltMaterial(isGlow: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    defines: isGlow ? { BOLT_GLOW: '' } : {},
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uOrigin: { value: new THREE.Vector3() },
      uTarget: { value: new THREE.Vector3(0, 0, -1) },
      uSide: { value: new THREE.Vector3(1, 0, 0) },
      uSeed: { value: 0 },
      uStrands: { value: STRAND_COUNT },
      uSpread: { value: 0.9 },
      uJitter: { value: 0.42 },
      uWidth: { value: 0.095 },
      uWidthScale: { value: isGlow ? 7.2 : 1.0 },
      uFade: { value: 1 },
      uRestrike: { value: 24 },
      uProgress: { value: 0 },
      uPassOpacity: { value: isGlow ? 0.34 : 1.0 },
      uColorCore: { value: new THREE.Color('#ffffff') },
      uColorInner: { value: new THREE.Color('#c9ecff') },
      uColorOuter: { value: new THREE.Color('#3aa0ff') },
      uColorHalo: { value: new THREE.Color('#0b3fc8') },
    },
    vertexShader: BOLT_VERTEX,
    fragmentShader: BOLT_FRAGMENT,
  });
}

export class StormLanceAbility extends AbilityBase {
  private readonly glowMat: THREE.ShaderMaterial;
  private readonly coreMat: THREE.ShaderMaterial;
  private readonly glowMesh: THREE.Mesh;
  private readonly coreMesh: THREE.Mesh;

  private readonly shellMat: THREE.ShaderMaterial;
  private readonly shellMesh: THREE.Mesh;

  private lightHandle: PooledLightHandle | null = null;
  private travelDuration = 0.14;
  private impactDone = false;
  private dotCount = 0;
  private sparkAccum = 0;
  private lastBurnDist = -10;

  constructor(ctx: VfxCoreContext) {
    super('storm_lance', ctx);
    this.duration = 1.42;

    const ribbonGeom = createRibbonGeometry(RIBBON_NODES, STRAND_COUNT);
    this.glowMat = createBoltMaterial(true);
    this.coreMat = createBoltMaterial(false);

    this.glowMesh = new THREE.Mesh(ribbonGeom, this.glowMat);
    this.glowMesh.frustumCulled = false;
    this.glowMesh.matrixAutoUpdate = false;
    this.glowMesh.renderOrder = 11;
    this.group.add(this.glowMesh);

    this.coreMesh = new THREE.Mesh(ribbonGeom, this.coreMat);
    this.coreMesh.frustumCulled = false;
    this.coreMesh.matrixAutoUpdate = false;
    this.coreMesh.renderOrder = 13;
    this.group.add(this.coreMesh);

    const shellGeom = new THREE.IcosahedronGeometry(1, 3);
    this.shellMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uSeed: { value: 0 },
        uFade: { value: 0 },
        uColorInner: { value: new THREE.Color('#e0f4ff') },
        uColorOuter: { value: new THREE.Color('#3aa0ff') },
      },
      vertexShader: SHELL_VERTEX,
      fragmentShader: SHELL_FRAGMENT,
    });
    this.shellMesh = new THREE.Mesh(shellGeom, this.shellMat);
    this.shellMesh.frustumCulled = false;
    this.shellMesh.visible = false;
    this.shellMesh.renderOrder = 12;
    this.group.add(this.shellMesh);
  }

  protected onCast(_params: AbilityCastParams): void {
    this.travelDuration = clamp(this.distance / 150, 0.08, 0.16);
    this.duration = 1.38;
    this.impactDone = false;
    this.dotCount = 0;
    this.sparkAccum = 0;
    this.lastBurnDist = -4;

    const originGy = this.ctx.getGroundY(this.origin.x, this.origin.z);
    const targetGy = this.ctx.getGroundY(this.target.x, this.target.z);

    _originPt.set(this.origin.x, Math.max(this.origin.y + 0.9, originGy + 1.2), this.origin.z);
    _targetPt.set(this.target.x, targetGy + 0.45, this.target.z);
    _side.set(-this.dir.z, 0, this.dir.x);

    const spread = 0.85 * this.radiusScale;
    const jitter = 0.44 * Math.sqrt(this.radiusScale);

    for (const mat of [this.glowMat, this.coreMat]) {
      mat.uniforms.uOrigin.value.copy(_originPt);
      mat.uniforms.uTarget.value.copy(_targetPt);
      mat.uniforms.uSide.value.copy(_side);
      mat.uniforms.uSeed.value = this.seed;
      mat.uniforms.uSpread.value = spread;
      mat.uniforms.uJitter.value = jitter;
      mat.uniforms.uProgress.value = 0;
      mat.uniforms.uFade.value = 1;
    }

    this.shellMat.uniforms.uSeed.value = this.seed;
    this.shellMat.uniforms.uFade.value = 0;
    this.shellMesh.position.copy(_targetPt);
    this.shellMesh.scale.setScalar(0.1);
    this.shellMesh.visible = false;

    this.lightHandle = this.ctx.lights.acquire();
    this.ctx.feedback.onFlash(0xc9ecff, 0.14);
    this.ctx.feedback.onSfx?.('storm_cast');

    // Cast muzzle spark burst
    this.ctx.particles.emitBurst('spark', _originPt, 14, {
      color: 0xffffff,
      colorAlt: 0x3aa0ff,
      speedMin: 6.0,
      speedMax: 15.0,
      upBias: 0.2,
      spread: 0.8,
      lifeMin: 0.16,
      lifeMax: 0.36,
      sizeMin: 0.14,
      sizeMax: 0.32,
    });
  }

  protected onUpdate(dt: number, globalTime: number): void {
    const spec = ABILITY_BY_ID.storm_lance;
    const t = this.elapsed;
    const progress = saturate(t / this.travelDuration);
    const fadeStart = 0.92;
    const fade = 1 - smoothstep(fadeStart, this.duration, t);

    for (const mat of [this.glowMat, this.coreMat]) {
      mat.uniforms.uTime.value = globalTime;
      mat.uniforms.uProgress.value = progress;
      mat.uniforms.uFade.value = fade;
    }

    // Scorch ground under the racing bolt
    const frontDist = progress * this.distance;
    if (frontDist - this.lastBurnDist >= 4.2 && progress < 0.98) {
      this.lastBurnDist = frontDist;
      const bx = this.origin.x + this.dir.x * frontDist;
      const bz = this.origin.z + this.dir.z * frontDist;
      const by = this.ctx.getGroundY(bx, bz);
      _pos.set(bx, by, bz);
      this.ctx.decals.spawnScorch(_pos, 1.5 * this.radiusScale, 0x3aa0ff, 3.6, 'scorch');
    }

    // Impact detonation
    if (!this.impactDone && progress >= 1.0) {
      this.impactDone = true;
      const ty = this.ctx.getGroundY(this.target.x, this.target.z);
      _pos.set(this.target.x, ty, this.target.z);

      this.ctx.decals.spawnScorch(_pos, spec.radius * 1.45 * this.radiusScale, 0x60a5fa, 4.8, 'scorch');
      this.ctx.particles.emitBurst('spark', _pos, 32, {
        color: 0xffffff,
        colorAlt: 0x3aa0ff,
        speedMin: 8.0,
        speedMax: 22.0,
        upBias: 0.65,
        spread: 1.0,
        lifeMin: 0.2,
        lifeMax: 0.55,
        sizeMin: 0.16,
        sizeMax: 0.38,
      });
      this.ctx.particles.emitBurst('soft', _pos, 14, {
        color: 0xc9ecff,
        colorAlt: 0x3aa0ff,
        speedMin: 2.0,
        speedMax: 6.5,
        upBias: 0.5,
        spread: 0.9,
        lifeMin: 0.35,
        lifeMax: 0.75,
        sizeMin: 0.35,
        sizeMax: 0.85,
      });
      this.ctx.particles.emitBurst('smoke', _pos, 10, {
        color: 0x3d546e,
        colorAlt: 0x1c2938,
        speedMin: 1.5,
        speedMax: 4.5,
        upBias: 0.6,
        spread: 0.9,
        lifeMin: 0.6,
        lifeMax: 1.15,
        sizeMin: 1.0,
        sizeMax: 2.1,
      });

      this.ctx.feedback.onShake(0.55, 0.28);
      this.ctx.feedback.onFlash(0xc9ecff, 0.3);
      this.ctx.feedback.onChromaticPulse(0.32);
      this.ctx.feedback.onSfx?.('storm_impact');

      const originGy = this.ctx.getGroundY(this.origin.x, this.origin.z);
      this.ctx.emitHitZone({
        abilityId: 'storm_lance',
        casterId: this.casterId,
        casterName: this.casterName,
        isLocal: this.isLocal,
        shape: 'line',
        center: new THREE.Vector3(this.origin.x, originGy + 0.7, this.origin.z),
        end: new THREE.Vector3(this.target.x, ty + 0.7, this.target.z),
        radius: spec.radius * this.radiusScale,
        damage: spec.baseDamage * this.powerScale,
        isDot: false,
        color: spec.color,
      });
      this.ctx.emitHitZone({
        abilityId: 'storm_lance',
        casterId: this.casterId,
        casterName: this.casterName,
        isLocal: this.isLocal,
        shape: 'sphere',
        center: new THREE.Vector3(this.target.x, ty + 0.7, this.target.z),
        radius: spec.radius * 1.25 * this.radiusScale,
        damage: spec.baseDamage * 0.45 * this.powerScale,
        isDot: false,
        color: spec.color,
        knockback: 6.0,
      });
    }

    // Residual arc DoT pulses while bolt crackles
    const dotDmg = (spec.dotDamage ?? 10) * this.powerScale;
    if (this.impactDone && this.dotCount < 2 && t >= 0.48 + this.dotCount * 0.34) {
      this.dotCount++;
      const ty = this.ctx.getGroundY(this.target.x, this.target.z);
      this.ctx.emitHitZone({
        abilityId: 'storm_lance',
        casterId: this.casterId,
        casterName: this.casterName,
        isLocal: this.isLocal,
        shape: 'sphere',
        center: new THREE.Vector3(this.target.x, ty + 0.7, this.target.z),
        radius: spec.radius * 1.15 * this.radiusScale,
        damage: dotDmg,
        isDot: true,
        color: spec.color,
      });
    }

    // Ionized impact sphere shell
    if (this.impactDone) {
      const shellAge = t - this.travelDuration;
      const shellLife = 0.78;
      if (shellAge >= 0 && shellAge < shellLife) {
        const u = shellAge / shellLife;
        const r = lerp(0.55, spec.radius * 0.95 * this.radiusScale, easeOutCubic(u));
        this.shellMesh.visible = true;
        this.shellMesh.scale.setScalar(r);
        this.shellMat.uniforms.uTime.value = globalTime;
        this.shellMat.uniforms.uFade.value = (1 - u) * (1 - u * 0.4);
      } else {
        this.shellMesh.visible = false;
      }
    }

    // Continuous velocity-stretched sparks along the crackling bolt
    if (fade > 0.15) {
      this.sparkAccum += dt * 42 * fade;
      while (this.sparkAccum >= 1) {
        this.sparkAccum -= 1;
        const u = Math.random() * progress;
        _pos.lerpVectors(this.coreMat.uniforms.uOrigin.value, this.coreMat.uniforms.uTarget.value, u);
        _pos.x += (Math.random() - 0.5) * 0.7;
        _pos.y += (Math.random() - 0.5) * 0.5 + 0.2;
        _pos.z += (Math.random() - 0.5) * 0.7;
        _vel.set(
          (Math.random() - 0.5) * 10,
          2.5 + Math.random() * 6.5,
          (Math.random() - 0.5) * 10
        );
        this.ctx.particles.emit({
          channel: 'spark',
          position: _pos,
          velocity: _vel,
          color: Math.random() < 0.45 ? 0xffffff : 0x60a5fa,
          life: 0.18 + Math.random() * 0.25,
          size: 0.14 + Math.random() * 0.18,
        });
      }
    }

    // Dynamic electric-blue pooled light with stutter flicker
    if (this.lightHandle) {
      const lx = lerp(this.origin.x, this.target.x, progress);
      const lz = lerp(this.origin.z, this.target.z, progress);
      const ly = this.ctx.getGroundY(lx, lz) + 2.0;
      _pos.set(lx, ly, lz);
      const stutter = 0.75 + 0.25 * Math.sin(globalTime * 75 + this.seed);
      const peak = this.impactDone ? 1 + Math.exp(-(t - this.travelDuration) * 8.0) * 1.4 : 1.0;
      this.ctx.lights.set(this.lightHandle, _pos, 0x60a5fa, 11.0 * peak * stutter * fade, 20, dt);
    }
  }

  protected onStop(): void {
    this.shellMesh.visible = false;
    this.ctx.lights.release(this.lightHandle);
    this.lightHandle = null;
  }
}
