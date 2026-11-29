import * as THREE from 'three';
import { AbilityBase } from './AbilityBase';
import { ABILITY_BY_ID } from './AbilitySpecs';
import type { AbilityCastParams } from '../types';
import type { PooledLightHandle, VfxCoreContext } from '../core/VfxContext';
import { noiseGLSL } from '../shaders/glslLib';
import {
  clamp,
  createBeamTubeGeometry,
  createHelixRibbonGeometry,
  createRingDiscGeometry,
  easeOutCubic,
  lerp,
  saturate,
  smoothstep,
} from './ProceduralGeom';

const COIL_COUNT = 6;
const RING_COUNT = 8;

const BeamPass = {
  CORE: 0,
  SHELL: 1,
  HALO: 2,
  COIL: 3,
  RING: 4,
  ORB: 5,
} as const;

const _pos = new THREE.Vector3();
const _vel = new THREE.Vector3();
const _muzzle = new THREE.Vector3();
const _endpoint = new THREE.Vector3();
const _side = new THREE.Vector3();

const BEAM_COMMON_UNIFORMS = /* glsl */ `
  #define PI  3.141592653589793
  #define TAU 6.283185307179586

  uniform float uTime;
  uniform vec3 uOrigin;
  uniform vec3 uTarget;
  uniform vec3 uSide;
  uniform float uSeed;
  uniform float uProgress;
  uniform float uFade;
  uniform float uWidthFade;
  uniform float uCharge;
  uniform float uRadius;
  uniform float uRadiusScale;
  uniform float uPassOpacity;
  uniform vec3 uColorCore;
  uniform vec3 uColorInner;
  uniform vec3 uColorOuter;
  uniform vec3 uColorHalo;
  uniform vec3 uColorCoil;
  uniform vec3 uColorCoilEdge;
  uniform vec3 uColorRing;
`;

const BEAM_SHAPE = /* glsl */ `
  float beamRadius(float t) {
    float u = clamp(t, 0.0, 1.0);
    float r = mix(uRadius * 0.42, uRadius, pow(u, 0.48));
    r *= 1.0 + 0.08 * sin((u * 4.5 - uTime * 3.8) * TAU);
    r *= 1.0 + 0.55 * smoothstep(0.82, 1.0, u);
    return max(r * uRadiusScale * uWidthFade, 1e-4);
  }

  void beamFrame(out vec3 dir, out vec3 n1, out vec3 n2) {
    vec3 delta = uTarget - uOrigin;
    float span = max(length(delta), 0.01);
    dir = delta / span;
    vec3 lateral = uSide - dir * dot(uSide, dir);
    n1 = length(lateral) > 1e-4 ? normalize(lateral) : normalize(cross(dir, vec3(0.0, 1.0, 0.0)));
    n2 = normalize(cross(dir, n1));
  }

  vec3 beamAxis(float t, vec3 n1, vec3 n2) {
    vec3 p = mix(uOrigin, uTarget, t);
    float ends = sin(clamp(t, 0.0, 1.0) * PI);
    float dx = snoise(vec3(t * 1.4, uTime * 2.1, uSeed));
    float dy = snoise(vec3(t * 1.4 + 31.7, uTime * 2.1, uSeed + 7.3));
    return p + (n1 * dx + n2 * dy) * 0.12 * ends;
  }
`;

const BEAM_VERTEX = /* glsl */ `
  ${BEAM_COMMON_UNIFORMS}

  varying float vT;
  #if BEAM_PASS <= 2
    varying float vA;
    varying float vFacing;
  #elif BEAM_PASS == 3
    attribute float aStrand;
    attribute float aPhase;
    varying float vSide;
  #elif BEAM_PASS == 4
    attribute float aRing;
    varying float vBand;
    varying float vPhase;
  #else
    varying vec3 vNormalW;
    varying vec3 vViewDir;
    varying float vDisp;
  #endif

  ${noiseGLSL}
  ${BEAM_SHAPE}

  #if BEAM_PASS == 3
    vec3 coilPoint(float t, float phase, vec3 n1, vec3 n2) {
      float angle = (t * 2.8 - uTime * 1.65 + phase) * TAU;
      float r = beamRadius(t) * 1.45 * (1.0 + 0.4 * pow(clamp(t, 0.0, 1.0), 2.5));
      return beamAxis(t, n1, n2) + (n1 * cos(angle) + n2 * sin(angle)) * r;
    }
  #endif

  void main() {
    vec3 dir, n1, n2;
    #if BEAM_PASS != 5
      beamFrame(dir, n1, n2);
    #endif

    #if BEAM_PASS <= 2
      float t = position.x;
      float a = position.y;
      float angle = a * TAU;
      vec3 nrm = n1 * cos(angle) + n2 * sin(angle);
      float rip = snoise(vec3(cos(angle) * 2.0, sin(angle) * 2.0, t * 5.0 - uTime * 6.5 + uSeed));
      float r = beamRadius(t) * (1.0 + 0.14 * rip);
      vec3 here = (modelMatrix * vec4(beamAxis(t, n1, n2) + nrm * r, 1.0)).xyz;
      vT = t;
      vA = a;
      vFacing = abs(dot(normalize(cameraPosition - here), nrm));

    #elif BEAM_PASS == 3
      float t = position.x;
      vSide = position.y;
      vT = t;
      float phase = aPhase + hash11(aStrand * 5.31 + uSeed) * 0.08;
      vec3 hereLocal = coilPoint(t, phase, n1, n2);
      float stepT = 0.015;
      float ahead = t + stepT;
      float flip = 1.0;
      if (ahead > 1.0) { ahead = t - stepT; flip = -1.0; }
      vec3 tangent = (coilPoint(ahead, phase, n1, n2) - hereLocal) * flip;
      tangent = length(tangent) > 1e-5 ? normalize(tangent) : dir;
      vec3 here = (modelMatrix * vec4(hereLocal, 1.0)).xyz;
      vec3 binormal = cross(tangent, normalize(cameraPosition - here));
      float bl = length(binormal);
      binormal = bl > 1e-4 ? binormal / bl : n1;
      float halfWidth = 0.11 * mix(1.0, 1.45, clamp(t, 0.0, 1.0)) * smoothstep(0.0, 0.06, t) * uWidthFade * uFade;
      here += binormal * position.y * halfWidth;

    #elif BEAM_PASS == 4
      float phase = fract(aRing / ${RING_COUNT.toFixed(1)} + uTime * 1.45 + uSeed * 0.37);
      float t = phase;
      float angle = position.y * TAU;
      float r = beamRadius(t) * mix(1.05, 2.15, position.x) * (1.0 + 0.45 * phase);
      vec3 here = (modelMatrix * vec4(beamAxis(t, n1, n2) + (n1 * cos(angle) + n2 * sin(angle)) * r, 1.0)).xyz;
      vT = t;
      vBand = position.x;
      vPhase = phase;

    #else
      vec3 np = normal * 2.2 + vec3(uSeed * 3.1) - vec3(0.0, uTime * 2.4, 0.0);
      float n = fbm4(np) * 0.6 + ridged(np * 1.4) * 0.4;
      vDisp = n;
      vec4 world = modelMatrix * vec4(position + normal * n * 0.16, 1.0);
      vec3 here = world.xyz;
      vNormalW = normalize(mat3(modelMatrix) * normal);
      vViewDir = cameraPosition - here;
      vT = 0.0;
    #endif

    gl_Position = projectionMatrix * viewMatrix * vec4(here, 1.0);
  }
`;

const BEAM_FRAGMENT = /* glsl */ `
  ${BEAM_COMMON_UNIFORMS}

  varying float vT;
  #if BEAM_PASS <= 2
    varying float vA;
    varying float vFacing;
  #elif BEAM_PASS == 3
    varying float vSide;
  #elif BEAM_PASS == 4
    varying float vBand;
    varying float vPhase;
  #else
    varying vec3 vNormalW;
    varying vec3 vViewDir;
    varying float vDisp;
  #endif

  ${noiseGLSL}

  void main() {
    vec3 color = vec3(0.0);
    float alpha = 0.0;

    #if BEAM_PASS == 5
      float facing = abs(dot(normalize(vViewDir), normalize(vNormalW)));
      float rim = pow(1.0 - facing, 2.0);
      float heat = clamp(vDisp * 0.5 + 0.5, 0.0, 1.0);
      float fil = smoothstep(0.72, 0.98, ridged(vNormalW * 2.8 + vec3(0.0, uTime * 4.2, 0.0) + uSeed));
      color = mix(uColorOuter, uColorInner, heat);
      color = mix(color, uColorCore, clamp(fil * 0.75 + rim * 0.35, 0.0, 1.0));
      color += uColorCore * fil * 0.75;
      alpha = (0.24 + rim * 0.75 + fil * 0.55) * uCharge;

    #else
      float tip = 0.075;
      float drawn = smoothstep(uProgress, uProgress - tip, vT);
      if (drawn <= 0.002) discard;

      #if BEAM_PASS <= 2
        float angle = vA * TAU;
        float flow = ridged(vec3(vT * 4.2 - uTime * 7.5, cos(angle) * 2.2, sin(angle) * 2.2 + uSeed));
        float streak = smoothstep(0.62, 0.98, flow);
        float facing = clamp(vFacing, 0.0, 1.0);
        float axisward = pow(facing, 1.6);
        float rim = pow(1.0 - facing, 2.1);

        #if BEAM_PASS == 0
          color = mix(uColorInner, uColorCore, clamp(0.45 + streak, 0.0, 1.0));
          alpha = 0.95 * mix(0.32, 1.0, axisward) + streak * 0.35;
        #elif BEAM_PASS == 1
          color = mix(uColorOuter, uColorInner, clamp(rim * 0.55 + streak, 0.0, 1.0));
          color += uColorCore * streak * 1.25;
          alpha = rim * 0.95 + 0.35 * mix(0.15, 1.0, axisward) + streak * 0.38;
        #else
          float wide = pow(1.0 - facing, 1.5);
          color = mix(uColorHalo, uColorOuter, wide);
          alpha = wide;
        #endif

        float mouth = smoothstep(0.14, 0.0, vT);
        color += uColorCore * mouth * 0.65;
        alpha += mouth * 0.18;

        float lead = smoothstep(uProgress - tip * 2.0, uProgress, vT);
        color += uColorCore * lead * 0.85;
        alpha += lead * 0.16;

      #elif BEAM_PASS == 3
        float v = clamp(abs(vSide), 0.0, 1.0);
        float profile = pow(1.0 - v, 2.4);
        float pulse = 0.5 + 0.5 * sin((vT * 3.5 - uTime * 3.2) * TAU);
        color = mix(uColorCoilEdge, uColorCoil, profile);
        color += uColorCore * pulse * profile * 0.9;
        alpha = profile * mix(0.65, 1.0, pulse);

      #else
        float band = 1.0 - abs(vBand * 2.0 - 1.0);
        float profile = pow(clamp(band, 0.0, 1.0), 2.1);
        color = mix(uColorRing, uColorCore, profile);
        alpha = profile * mix(1.0, 0.2, vPhase);
      #endif

      alpha *= drawn;
    #endif

    alpha *= uFade * uPassOpacity;
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(color * 1.18, alpha);
  }
`;

function createBeamPassMaterial(pass: number): THREE.ShaderMaterial {
  const radiusScale =
    pass === BeamPass.CORE ? 0.44 : pass === BeamPass.SHELL ? 1.0 : pass === BeamPass.HALO ? 1.95 : 1.0;
  const passOpacity =
    pass === BeamPass.CORE
      ? 1.0
      : pass === BeamPass.SHELL
        ? 0.72
        : pass === BeamPass.HALO
          ? 0.28
          : pass === BeamPass.COIL
            ? 0.9
            : pass === BeamPass.RING
              ? 0.78
              : 1.0;

  return new THREE.ShaderMaterial({
    defines: { BEAM_PASS: pass },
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
      uProgress: { value: 0 },
      uFade: { value: 1 },
      uWidthFade: { value: 1 },
      uCharge: { value: 0 },
      uRadius: { value: 0.72 },
      uRadiusScale: { value: radiusScale },
      uPassOpacity: { value: passOpacity },
      uColorCore: { value: new THREE.Color('#ffffff') },
      uColorInner: { value: new THREE.Color('#d3f4ff') },
      uColorOuter: { value: new THREE.Color('#3ec6ff') },
      uColorHalo: { value: new THREE.Color('#0d3ce0') },
      uColorCoil: { value: new THREE.Color('#ffdc8c') },
      uColorCoilEdge: { value: new THREE.Color('#ff6a12') },
      uColorRing: { value: new THREE.Color('#9ceeff') },
    },
    vertexShader: BEAM_VERTEX,
    fragmentShader: BEAM_FRAGMENT,
  });
}

export class NovaBeamAbility extends AbilityBase {
  private readonly materials: THREE.ShaderMaterial[] = [];
  private readonly beamMeshes: THREE.Mesh[] = [];
  private readonly orbMesh: THREE.Mesh;

  private muzzleLight: PooledLightHandle | null = null;
  private impactLight: PooledLightHandle | null = null;

  private chargeDuration = 0.32;
  private travelDuration = 0.16;
  private holdEnd = 1.92;

  private fired = false;
  private landed = false;
  private nextTickTime = 0;
  private particleAccum = 0;
  private scorchAccum = 0;

  constructor(ctx: VfxCoreContext) {
    super('nova_beam', ctx);
    this.duration = 2.45;

    const tubeGeom = createBeamTubeGeometry(80, 24);
    const coilGeom = createHelixRibbonGeometry(108, COIL_COUNT);
    const ringGeom = createRingDiscGeometry(RING_COUNT, 40);
    const orbGeom = new THREE.IcosahedronGeometry(1, 3);

    const passConfigs: [number, THREE.BufferGeometry, number][] = [
      [BeamPass.HALO, tubeGeom, 11],
      [BeamPass.SHELL, tubeGeom, 12],
      [BeamPass.CORE, tubeGeom, 13],
      [BeamPass.COIL, coilGeom, 13],
      [BeamPass.RING, ringGeom, 13],
      [BeamPass.ORB, orbGeom, 14],
    ];

    let orbRef!: THREE.Mesh;
    for (const [pass, geom, order] of passConfigs) {
      const mat = createBeamPassMaterial(pass);
      const mesh = new THREE.Mesh(geom, mat);
      mesh.frustumCulled = false;
      mesh.renderOrder = order;
      if (pass === BeamPass.ORB) {
        orbRef = mesh;
      } else {
        mesh.matrixAutoUpdate = false;
        mesh.visible = false;
        this.beamMeshes.push(mesh);
      }
      this.group.add(mesh);
      this.materials.push(mat);
    }
    this.orbMesh = orbRef;
  }

  protected onCast(_params: AbilityCastParams): void {
    this.chargeDuration = 0.32;
    this.travelDuration = clamp(this.distance / 170, 0.1, 0.18);
    this.holdEnd = 1.92;
    this.duration = 2.45;
    this.fired = false;
    this.landed = false;
    this.nextTickTime = this.chargeDuration + this.travelDuration;
    this.particleAccum = 0;
    this.scorchAccum = 0;

    const originGy = this.ctx.getGroundY(this.origin.x, this.origin.z);
    const targetGy = this.ctx.getGroundY(this.target.x, this.target.z);

    _muzzle.set(
      this.origin.x + this.dir.x * 1.15,
      Math.max(this.origin.y + 0.95, originGy + 1.35),
      this.origin.z + this.dir.z * 1.15
    );
    _endpoint.set(this.target.x, targetGy + 0.55, this.target.z);
    _side.set(-this.dir.z, 0, this.dir.x);

    const beamRadius = 0.78 * Math.sqrt(this.radiusScale);

    for (const mat of this.materials) {
      mat.uniforms.uOrigin.value.copy(_muzzle);
      mat.uniforms.uTarget.value.copy(_endpoint);
      mat.uniforms.uSide.value.copy(_side);
      mat.uniforms.uSeed.value = this.seed;
      mat.uniforms.uRadius.value = beamRadius;
      mat.uniforms.uProgress.value = 0;
      mat.uniforms.uFade.value = 1;
      mat.uniforms.uWidthFade.value = 1;
      mat.uniforms.uCharge.value = 0;
    }

    for (const mesh of this.beamMeshes) mesh.visible = false;
    this.orbMesh.position.copy(_muzzle);
    this.orbMesh.scale.setScalar(0.05);
    this.orbMesh.visible = true;

    this.muzzleLight = this.ctx.lights.acquire();
    this.impactLight = this.ctx.lights.acquire();
    this.ctx.feedback.onSfx?.('beam_charge');
  }

  protected onUpdate(dt: number, globalTime: number): void {
    const spec = ABILITY_BY_ID.nova_beam;
    const t = this.elapsed;

    const originPt = this.materials[0].uniforms.uOrigin.value as THREE.Vector3;
    const targetPt = this.materials[0].uniforms.uTarget.value as THREE.Vector3;

    let charge = 0;
    let progress = 0;
    let fade = 1;
    let widthFade = 1;

    if (t < this.chargeDuration) {
      // Phase 1: Charge orb pulls motes inward
      const u = saturate(t / this.chargeDuration);
      charge = easeOutCubic(u);
      const orbScale = lerp(0.14, 0.56, charge) * Math.sqrt(this.radiusScale);
      this.orbMesh.scale.setScalar(orbScale);
      this.orbMesh.visible = true;

      this.particleAccum += dt * 48;
      while (this.particleAccum >= 1) {
        this.particleAccum -= 1;
        const a1 = Math.random() * Math.PI * 2;
        const a2 = (Math.random() - 0.5) * Math.PI;
        const dist = 2.0 + Math.random() * 2.8;
        _pos.set(
          originPt.x + Math.cos(a1) * Math.cos(a2) * dist,
          originPt.y + Math.sin(a2) * dist * 0.75,
          originPt.z + Math.sin(a1) * Math.cos(a2) * dist
        );
        _vel.subVectors(originPt, _pos).multiplyScalar(3.2);
        this.ctx.particles.emit({
          channel: 'soft',
          position: _pos,
          velocity: _vel,
          color: Math.random() < 0.35 ? 0xfde047 : 0x9ceeff,
          life: 0.24 + Math.random() * 0.14,
          size: 0.18 + Math.random() * 0.24,
        });
      }
    } else {
      // Phase 2..4: Fire -> Sustained Hold -> Collapse
      if (!this.fired) {
        this.fired = true;
        for (const mesh of this.beamMeshes) mesh.visible = true;
        this.ctx.feedback.onShake(0.45, 0.25);
        this.ctx.feedback.onFlash(0xd3f4ff, 0.28);
        this.ctx.feedback.onChromaticPulse(0.28);
        this.ctx.feedback.onSfx?.('beam_fire');
      }

      const fireAge = t - this.chargeDuration;
      progress = saturate(fireAge / this.travelDuration);

      if (t >= this.holdEnd) {
        const collapseU = saturate((t - this.holdEnd) / (this.duration - this.holdEnd));
        widthFade = 1 - Math.pow(collapseU, 1.45);
        fade = 1 - Math.pow(collapseU, 1.8);
        charge = fade;
      } else {
        charge = 1.0;
      }

      const orbPulse = 1 + 0.08 * Math.sin(globalTime * 28);
      this.orbMesh.scale.setScalar(Math.max(0.01, 0.85 * orbPulse * widthFade * Math.sqrt(this.radiusScale)));
      this.orbMesh.visible = fade > 0.02;

      // Landing burst
      if (!this.landed && progress >= 1.0) {
        this.landed = true;
        const ty = this.ctx.getGroundY(this.target.x, this.target.z);
        _pos.set(this.target.x, ty, this.target.z);
        this.ctx.decals.spawnScorch(_pos, spec.radius * 1.45 * this.radiusScale, 0x3ec6ff, 5.0, 'scorch');

        this.ctx.particles.emitBurst('spark', _pos, 26, {
          color: 0xffffff,
          colorAlt: 0xfde047,
          speedMin: 6.0,
          speedMax: 16.0,
          upBias: 0.7,
          spread: 1.0,
          lifeMin: 0.25,
          lifeMax: 0.6,
          sizeMin: 0.16,
          sizeMax: 0.36,
        });

        this.ctx.emitHitZone({
          abilityId: 'nova_beam',
          casterId: this.casterId,
          casterName: this.casterName,
          isLocal: this.isLocal,
          shape: 'line',
          center: originPt.clone(),
          end: targetPt.clone(),
          radius: spec.radius * this.radiusScale,
          damage: spec.baseDamage * this.powerScale,
          isDot: false,
          color: spec.color,
        });
        this.nextTickTime = t + 0.26;
      }

      // Sustained beam-line DoT ticks + scorch spray
      if (this.landed && t < this.holdEnd) {
        if (t >= this.nextTickTime) {
          this.nextTickTime = t + 0.26;
          this.ctx.emitHitZone({
            abilityId: 'nova_beam',
            casterId: this.casterId,
            casterName: this.casterName,
            isLocal: this.isLocal,
            shape: 'line',
            center: originPt.clone(),
            end: targetPt.clone(),
            radius: spec.radius * this.radiusScale,
            damage: (spec.dotDamage ?? 26) * 0.45 * this.powerScale,
            isDot: true,
            color: spec.color,
          });
          this.ctx.feedback.onShake(0.14, 0.14);
        }

        this.scorchAccum += dt;
        if (this.scorchAccum >= 0.42) {
          this.scorchAccum = 0;
          const u = 0.25 + Math.random() * 0.75;
          const sx = lerp(originPt.x, targetPt.x, u);
          const sz = lerp(originPt.z, targetPt.z, u);
          _pos.set(sx, this.ctx.getGroundY(sx, sz), sz);
          this.ctx.decals.spawnScorch(_pos, 1.55 * this.radiusScale, 0x3ec6ff, 3.2, 'scorch');
        }
      }

      // Continuous sparks & plasma spray along column and impact
      if (fade > 0.1) {
        this.particleAccum += dt * 44 * fade;
        while (this.particleAccum >= 1) {
          this.particleAccum -= 1;
          const atImpact = Math.random() < 0.55 && this.landed;
          if (atImpact) {
            _pos.copy(targetPt);
            _vel.set(
              (Math.random() - 0.5) * 14,
              3.0 + Math.random() * 8.0,
              (Math.random() - 0.5) * 14
            );
          } else {
            const u = Math.random() * progress;
            _pos.lerpVectors(originPt, targetPt, u);
            _vel.set(
              this.dir.x * 8 + (Math.random() - 0.5) * 7,
              (Math.random() - 0.3) * 5,
              this.dir.z * 8 + (Math.random() - 0.5) * 7
            );
          }
          this.ctx.particles.emit({
            channel: Math.random() < 0.65 ? 'spark' : 'soft',
            position: _pos,
            velocity: _vel,
            color: Math.random() < 0.35 ? 0xfde047 : 0x9ceeff,
            life: 0.22 + Math.random() * 0.28,
            size: 0.16 + Math.random() * 0.24,
          });
        }
      }
    }

    for (const mat of this.materials) {
      mat.uniforms.uTime.value = globalTime;
      mat.uniforms.uProgress.value = progress;
      mat.uniforms.uFade.value = fade;
      mat.uniforms.uWidthFade.value = widthFade;
      mat.uniforms.uCharge.value = charge;
    }

    // Pooled dynamic lights at muzzle & impact
    if (this.muzzleLight) {
      const mInt = (this.fired ? 10 : 7 * charge) * fade;
      this.ctx.lights.set(this.muzzleLight, originPt, 0x9ceeff, mInt, 16, dt);
    }
    if (this.impactLight) {
      const lx = lerp(originPt.x, targetPt.x, progress);
      const lz = lerp(originPt.z, targetPt.z, progress);
      const ly = this.ctx.getGroundY(lx, lz) + 1.8;
      _pos.set(lx, ly, lz);
      const iInt = this.fired ? 13 * progress * fade : 0;
      this.ctx.lights.set(this.impactLight, _pos, 0x3ec6ff, iInt, 22, dt);
    }
  }

  protected onStop(): void {
    for (const mesh of this.beamMeshes) mesh.visible = false;
    this.orbMesh.visible = false;
    this.ctx.lights.release(this.muzzleLight);
    this.ctx.lights.release(this.impactLight);
    this.muzzleLight = null;
    this.impactLight = null;
  }
}
