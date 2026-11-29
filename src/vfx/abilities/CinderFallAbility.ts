import * as THREE from 'three';
import { AbilityBase } from './AbilityBase';
import { ABILITY_BY_ID } from './AbilitySpecs';
import type { AbilityCastParams } from '../types';
import type { PooledLightHandle, VfxCoreContext } from '../core/VfxContext';
import { noiseGLSL } from '../shaders/glslLib';
import {
  clamp,
  createBeamTubeGeometry,
  createMeteorGeometry,
  createRingDiscGeometry,
  easeOutCubic,
  hash11,
  lerp,
  saturate,
  smoothstep,
} from './ProceduralGeom';

const CHUNK_COUNT = 24;
const ROCK_SLOTS = 1 + CHUNK_COUNT;
const TAU = Math.PI * 2;
const GRAVITY = 28;

const _pos = new THREE.Vector3();
const _vel = new THREE.Vector3();
const _ahead = new THREE.Vector3();
const _heading = new THREE.Vector3();
const _dummy = new THREE.Object3D();
const _quat = new THREE.Quaternion();

const METEOR_VERTEX = /* glsl */ `
  attribute float aSeed;
  attribute float aHeat;

  varying vec3 vLocal;
  varying vec3 vNormalW;
  varying vec3 vView;
  varying float vSeed;
  varying float vHeat;

  void main() {
    vLocal = position;
    vSeed = aSeed;
    vHeat = aHeat;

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

    vNormalW = normalize(mat3(modelMatrix) * objNormal);
    vView = cameraPosition - worldPos.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const METEOR_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uCharge;
  uniform vec3 uHeading;
  uniform vec3 uColorRock;
  uniform vec3 uColorChar;
  uniform vec3 uColorCrack;
  uniform vec3 uColorHot;

  varying vec3 vLocal;
  varying vec3 vNormalW;
  varying vec3 vView;
  varying float vSeed;
  varying float vHeat;

  ${noiseGLSL}

  void main() {
    vec3 N = normalize(vNormalW);
    vec3 V = normalize(vView);
    float ndv = clamp(dot(N, V), 0.0, 1.0);
    float rim = pow(1.0 - ndv, 2.2);

    // Local-space zero-crossing magma seams welded to the tumbling rock
    vec3 p = vLocal * 2.5 + vSeed * 19.0;
    float f1 = fbm3(p);
    float f2 = fbm3(p * 2.7 + 11.3);

    float width = 0.11 * (1.0 + uCharge * 0.85);
    float dist = min(abs(f1), abs(f2) / 0.65);

    float fissure = 1.0 - smoothstep(width * 0.32, width, dist);
    float lip = 1.0 - smoothstep(width, width * 2.1, dist);
    float core = 1.0 - smoothstep(0.0, width * 0.45, dist);

    float pulse = snoise(vLocal * 4.0 + vec3(0.0, uTime * 1.2, 0.0) + vSeed * 7.0);
    float flow = 0.55 + 0.65 * (pulse * 0.5 + 0.5);

    // Basalt rock body + cavity darkening + soot lip around cracks
    float mottle = fbm3(vLocal * 3.4 + vSeed * 31.0) * 0.5 + 0.5;
    vec3 rock = mix(uColorRock, uColorChar, smoothstep(0.3, 0.85, mottle));
    float cavity = smoothstep(0.55, 1.0, length(vLocal));
    rock *= mix(0.55, 1.0, cavity);
    rock = mix(rock, uColorChar, lip * 0.85);
    rock *= 1.0 - fissure * 0.92;

    vec3 sunDir = normalize(vec3(0.45, 0.82, 0.35));
    float ndl = max(dot(N, sunDir), 0.0);
    vec3 color = rock * (0.28 + 0.72 * ndl) * mix(0.6, 1.15, ndv);

    // Glowing magma inside cracks + leading-face atmospheric compression heat
    float heat = fissure * flow * vHeat;
    vec3 glow = mix(uColorCrack, uColorHot, core * core) * heat * 3.8;
    float charge2 = uCharge * uCharge;
    glow += uColorCrack * rim * 1.2 * vHeat * charge2;
    float lead = pow(clamp(dot(N, uHeading), 0.0, 1.0), 2.5);
    glow += uColorHot * lead * 1.9 * vHeat * charge2;
    glow /= (1.0 + glow * 0.2);

    color += glow;
    gl_FragColor = vec4(color, 1.0);
  }
`;

const WAKE_VERTEX = /* glsl */ `
  #define TAU 6.283185307179586

  uniform float uTime;
  uniform vec3 uHead;
  uniform vec3 uTail;
  uniform float uRadius;
  uniform float uSeed;

  varying float vT;
  varying float vA;
  varying float vFacing;

  ${noiseGLSL}

  void main() {
    float t = position.x; // 0 = head (meteor), 1 = tail
    float a = position.y;
    float angle = a * TAU;

    vec3 axisVec = uTail - uHead;
    float span = max(length(axisVec), 0.01);
    vec3 dir = axisVec / span;
    vec3 upRef = abs(dir.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
    vec3 n1 = normalize(cross(dir, upRef));
    vec3 n2 = normalize(cross(dir, n1));

    vec3 nrm = n1 * cos(angle) + n2 * sin(angle);
    float coneProfile = mix(1.05, 0.16, pow(t, 0.85)) * (1.0 + 0.25 * sin(t * 3.14159265));
    float turb = snoise(vec3(cos(angle) * 2.2, sin(angle) * 2.2, t * 4.5 - uTime * 7.5 + uSeed));
    float r = uRadius * coneProfile * (1.0 + 0.3 * turb * t);

    vec3 center = mix(uHead, uTail, t);
    vec3 world = (modelMatrix * vec4(center + nrm * r, 1.0)).xyz;

    vT = t;
    vA = a;
    vFacing = abs(dot(normalize(cameraPosition - world), nrm));
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  }
`;

const WAKE_FRAGMENT = /* glsl */ `
  #define TAU 6.283185307179586

  uniform float uTime;
  uniform float uSeed;
  uniform float uFade;
  uniform vec3 uColorHot;
  uniform vec3 uColorMid;
  uniform vec3 uColorEdge;

  varying float vT;
  varying float vA;
  varying float vFacing;

  ${noiseGLSL}

  void main() {
    float angle = vA * TAU;
    float flames = ridged(vec3(cos(angle) * 2.0, sin(angle) * 2.0, vT * 5.0 - uTime * 8.5 + uSeed));
    float body = smoothstep(1.0, 0.08, vT) * pow(clamp(vFacing, 0.0, 1.0), 0.7);
    float heat = clamp((1.0 - vT) * 0.85 + flames * 0.55 - 0.18, 0.0, 1.0);

    vec3 col = mix(uColorEdge, uColorMid, smoothstep(0.15, 0.6, heat));
    col = mix(col, uColorHot, smoothstep(0.55, 0.95, heat));

    float alpha = body * smoothstep(0.28, 0.88, flames + (1.0 - vT) * 0.55) * uFade;
    if (alpha < 0.005) discard;
    gl_FragColor = vec4(col * 1.9, alpha);
  }
`;

const FIRE_RING_VERTEX = /* glsl */ `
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
    vec3 world = uCenter + vec3(cos(ang) * r, 0.12 + (1.0 - band) * 0.22, sin(ang) * r);
    vBand = band;
    vAngle = a;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(world, 1.0);
  }
`;

const FIRE_RING_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uFade;
  uniform vec3 uColorHot;
  uniform vec3 uColorEdge;

  varying float vBand;
  varying float vAngle;

  ${noiseGLSL}

  void main() {
    float profile = pow(clamp(1.0 - abs(vBand * 2.0 - 1.0), 0.0, 1.0), 1.6);
    float n = ridged(vec3(cos(vAngle * 6.283185) * 3.5, sin(vAngle * 6.283185) * 3.5, uTime * 4.5));
    vec3 col = mix(uColorEdge, uColorHot, clamp(profile * 0.75 + n * 0.35, 0.0, 1.0));
    float alpha = profile * (0.55 + 0.45 * n) * uFade;
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(col * 2.2, alpha);
  }
`;

interface ChunkRecord {
  vx: number;
  vy: number;
  vz: number;
  size: number;
  spinRate: number;
  spinAxis: THREE.Vector3;
  px: number;
  py: number;
  pz: number;
  bounced: boolean;
}

export class CinderFallAbility extends AbilityBase {
  private readonly rockMesh: THREE.InstancedMesh;
  private readonly rockMat: THREE.ShaderMaterial;
  private readonly seedAttr: THREE.InstancedBufferAttribute;
  private readonly heatAttr: THREE.InstancedBufferAttribute;

  private readonly wakeMesh: THREE.Mesh;
  private readonly wakeMat: THREE.ShaderMaterial;

  private readonly ringMesh: THREE.Mesh;
  private readonly ringMat: THREE.ShaderMaterial;

  private readonly chunks: ChunkRecord[] = [];
  private readonly startPos = new THREE.Vector3();
  private readonly impactPos = new THREE.Vector3();
  private readonly meteorSpinAxis = new THREE.Vector3(0.4, 0.8, 0.3).normalize();

  private lightHandle: PooledLightHandle | null = null;
  private flightDuration = 0.62;
  private arcHeight = 8.0;
  private meteorRadius = 1.25;
  private impacted = false;
  private dotCount = 0;
  private trailAccum = 0;

  constructor(ctx: VfxCoreContext) {
    super('cinder_fall', ctx);
    this.duration = 3.0;

    const rockGeom = createMeteorGeometry({
      seed: 3.7,
      detail: 2,
      lumpiness: 0.26,
      roughness: 0.16,
      cuts: 7,
      craters: 5,
    });
    this.seedAttr = new THREE.InstancedBufferAttribute(new Float32Array(ROCK_SLOTS), 1);
    this.heatAttr = new THREE.InstancedBufferAttribute(new Float32Array(ROCK_SLOTS), 1);
    rockGeom.setAttribute('aSeed', this.seedAttr);
    rockGeom.setAttribute('aHeat', this.heatAttr);

    this.rockMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uCharge: { value: 0 },
        uHeading: { value: new THREE.Vector3(0, -1, 0) },
        uColorRock: { value: new THREE.Color('#6e675f') },
        uColorChar: { value: new THREE.Color('#17130f') },
        uColorCrack: { value: new THREE.Color('#ff6a12') },
        uColorHot: { value: new THREE.Color('#fff3d0') },
      },
      vertexShader: METEOR_VERTEX,
      fragmentShader: METEOR_FRAGMENT,
    });

    this.rockMesh = new THREE.InstancedMesh(rockGeom, this.rockMat, ROCK_SLOTS);
    this.rockMesh.frustumCulled = false;
    this.rockMesh.count = 0;
    this.rockMesh.renderOrder = 4;
    this.group.add(this.rockMesh);

    const wakeGeom = createBeamTubeGeometry(38, 18);
    this.wakeMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uHead: { value: new THREE.Vector3() },
        uTail: { value: new THREE.Vector3() },
        uRadius: { value: 1.5 },
        uSeed: { value: 0 },
        uFade: { value: 1 },
        uColorHot: { value: new THREE.Color('#fff3d0') },
        uColorMid: { value: new THREE.Color('#ffb02e') },
        uColorEdge: { value: new THREE.Color('#ff3d10') },
      },
      vertexShader: WAKE_VERTEX,
      fragmentShader: WAKE_FRAGMENT,
    });
    this.wakeMesh = new THREE.Mesh(wakeGeom, this.wakeMat);
    this.wakeMesh.frustumCulled = false;
    this.wakeMesh.matrixAutoUpdate = false;
    this.wakeMesh.renderOrder = 11;
    this.group.add(this.wakeMesh);

    const ringGeom = createRingDiscGeometry(1, 48);
    this.ringMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uCenter: { value: new THREE.Vector3() },
        uInnerRadius: { value: 0.4 },
        uOuterRadius: { value: 1.5 },
        uFade: { value: 0 },
        uColorHot: { value: new THREE.Color('#fff3d0') },
        uColorEdge: { value: new THREE.Color('#ff4d12') },
      },
      vertexShader: FIRE_RING_VERTEX,
      fragmentShader: FIRE_RING_FRAGMENT,
    });
    this.ringMesh = new THREE.Mesh(ringGeom, this.ringMat);
    this.ringMesh.frustumCulled = false;
    this.ringMesh.visible = false;
    this.ringMesh.renderOrder = 10;
    this.group.add(this.ringMesh);

    for (let i = 0; i < CHUNK_COUNT; i++) {
      this.chunks.push({
        vx: 0,
        vy: 0,
        vz: 0,
        size: 0.3,
        spinRate: 5,
        spinAxis: new THREE.Vector3(0, 1, 0),
        px: 0,
        py: 0,
        pz: 0,
        bounced: false,
      });
    }
  }

  private sampleArc(u: number, out: THREE.Vector3): THREE.Vector3 {
    const t = saturate(u);
    out.lerpVectors(this.startPos, this.impactPos, t);
    out.y += Math.sin(t * Math.PI) * this.arcHeight;
    return out;
  }

  protected onCast(_params: AbilityCastParams): void {
    const originGy = this.ctx.getGroundY(this.origin.x, this.origin.z);
    const targetGy = this.ctx.getGroundY(this.target.x, this.target.z);

    this.startPos.set(
      this.origin.x,
      Math.max(this.origin.y + 8.0, originGy + 9.0),
      this.origin.z
    );
    this.impactPos.set(this.target.x, targetGy, this.target.z);

    this.flightDuration = clamp(0.46 + this.distance * 0.012, 0.48, 0.72);
    this.arcHeight = 5.5 + this.distance * 0.18;
    this.meteorRadius = 1.15 * Math.sqrt(this.radiusScale);
    this.duration = this.flightDuration + 2.35;
    this.impacted = false;
    this.dotCount = 0;
    this.trailAccum = 0;

    this.meteorSpinAxis
      .set(hash11(this.seed + 1.1) - 0.5, hash11(this.seed + 2.3) - 0.5, hash11(this.seed + 3.7) - 0.5)
      .normalize();

    const seedArr = this.seedAttr.array as Float32Array;
    const heatArr = this.heatAttr.array as Float32Array;
    seedArr[0] = hash11(this.seed * 1.9) * 10;
    heatArr[0] = 1;

    for (let i = 0; i < CHUNK_COUNT; i++) {
      const s = this.seed + (i + 1) * 19.3;
      const ang = (i / CHUNK_COUNT) * TAU + (hash11(s + 1.2) - 0.5) * 0.4;
      const spd = lerp(6.5, 16.5, hash11(s + 2.4)) * Math.sqrt(this.radiusScale);
      const upSpd = lerp(6.0, 15.0, hash11(s + 3.6));
      const c = this.chunks[i];
      c.vx = Math.cos(ang) * spd;
      c.vy = upSpd;
      c.vz = Math.sin(ang) * spd;
      c.size = lerp(0.22, 0.56, hash11(s + 4.8)) * Math.sqrt(this.radiusScale);
      c.spinRate = lerp(4, 12, hash11(s + 5.9)) * (hash11(s + 6.1) > 0.5 ? 1 : -1);
      c.spinAxis
        .set(hash11(s + 7.2) - 0.5, hash11(s + 8.4) - 0.5, hash11(s + 9.6) - 0.5)
        .normalize();
      c.px = this.impactPos.x;
      c.py = this.impactPos.y + 0.5;
      c.pz = this.impactPos.z;
      c.bounced = false;

      seedArr[i + 1] = hash11(s + 10.5) * 10;
      heatArr[i + 1] = 1;
    }

    this.seedAttr.needsUpdate = true;
    this.heatAttr.needsUpdate = true;
    this.rockMesh.count = 1;
    this.wakeMesh.visible = true;
    this.wakeMat.uniforms.uSeed.value = this.seed;
    this.wakeMat.uniforms.uRadius.value = this.meteorRadius * 1.45;
    this.ringMesh.visible = false;
    this.ringMat.uniforms.uCenter.value.copy(this.impactPos);

    this.lightHandle = this.ctx.lights.acquire();
    this.ctx.feedback.onFlash(0xff9a2e, 0.12);
    this.ctx.feedback.onSfx?.('meteor_cast');
  }

  protected onUpdate(dt: number, globalTime: number): void {
    const spec = ABILITY_BY_ID.cinder_fall;
    const t = this.elapsed;

    this.rockMat.uniforms.uTime.value = globalTime;
    this.wakeMat.uniforms.uTime.value = globalTime;
    this.ringMat.uniforms.uTime.value = globalTime;

    const heatArr = this.heatAttr.array as Float32Array;

    if (!this.impacted) {
      const linearU = saturate(t / this.flightDuration);
      const u = lerp(linearU, linearU * linearU, 0.32);

      this.sampleArc(u, _pos);
      this.sampleArc(Math.min(1, u + 0.03), _ahead);
      _heading.subVectors(_ahead, _pos);
      if (_heading.lengthSq() > 1e-6) _heading.normalize();
      else _heading.set(0, -1, 0);

      // Update main meteor instance (slot 0)
      _quat.setFromAxisAngle(this.meteorSpinAxis, t * 5.2);
      _dummy.position.copy(_pos);
      _dummy.quaternion.copy(_quat);
      const scaleIn = smoothstep(0.0, 0.14, linearU);
      _dummy.scale.setScalar(Math.max(0.01, this.meteorRadius * scaleIn));
      _dummy.updateMatrix();
      this.rockMesh.setMatrixAt(0, _dummy.matrix);
      this.rockMesh.count = 1;
      this.rockMesh.instanceMatrix.needsUpdate = true;

      this.rockMat.uniforms.uCharge.value = lerp(0.15, 1.0, linearU);
      this.rockMat.uniforms.uHeading.value.copy(_heading);
      heatArr[0] = 1;
      this.heatAttr.needsUpdate = true;

      // Volumetric fire wake cone trailing behind meteor
      const tailLen = lerp(2.2, 8.5, linearU) * Math.sqrt(this.radiusScale);
      this.wakeMat.uniforms.uHead.value.copy(_pos).addScaledVector(_heading, this.meteorRadius * 0.45);
      this.wakeMat.uniforms.uTail.value.copy(_pos).addScaledVector(_heading, -tailLen);
      this.wakeMat.uniforms.uFade.value = scaleIn;
      this.wakeMesh.visible = true;

      // Trail fire & smoke particles
      this.trailAccum += dt * 45;
      while (this.trailAccum >= 1) {
        this.trailAccum -= 1;
        _vel.copy(_heading).multiplyScalar(-4 - Math.random() * 4);
        _vel.x += (Math.random() - 0.5) * 4;
        _vel.y += 1.0 + Math.random() * 2.5;
        _vel.z += (Math.random() - 0.5) * 4;
        this.ctx.particles.emit({
          channel: Math.random() < 0.45 ? 'spark' : 'soft',
          position: _pos,
          velocity: _vel,
          color: Math.random() < 0.5 ? 0xff9a2e : 0xfff3d0,
          life: 0.28 + Math.random() * 0.3,
          size: 0.25 + Math.random() * 0.4,
        });
        if (Math.random() < 0.35) {
          this.ctx.particles.emit({
            channel: 'smoke',
            position: _pos,
            velocity: _vel,
            color: 0x3b2c25,
            life: 0.55 + Math.random() * 0.45,
            size: 1.1 + Math.random() * 0.9,
          });
        }
      }

      if (this.lightHandle) {
        this.ctx.lights.set(this.lightHandle, _pos, 0xff7b29, lerp(6, 15, linearU), 20, dt);
      }

      if (linearU >= 1.0) {
        this.triggerImpact();
      }
      return;
    }

    // Post-impact phase
    const impactAge = t - this.flightDuration;
    this.wakeMesh.visible = false;
    this.rockMat.uniforms.uCharge.value = Math.max(0, 1 - impactAge * 0.8);

    // Hide main meteor (slot 0)
    _dummy.position.set(this.impactPos.x, this.impactPos.y - 10, this.impactPos.z);
    _dummy.scale.set(0.0001, 0.0001, 0.0001);
    _dummy.updateMatrix();
    this.rockMesh.setMatrixAt(0, _dummy.matrix);
    heatArr[0] = 0;

    // Update 24 shattered glowing rock chunks with terrain bounce & cooling
    const fadeChunk = 1 - smoothstep(this.duration - this.flightDuration - 0.55, this.duration - this.flightDuration, impactAge);
    const cool = Math.max(0, 1 - impactAge / 1.85);

    for (let i = 0; i < CHUNK_COUNT; i++) {
      const c = this.chunks[i];
      c.vy -= GRAVITY * dt;
      c.px += c.vx * dt;
      c.py += c.vy * dt;
      c.pz += c.vz * dt;

      const gy = this.ctx.getGroundY(c.px, c.pz) + c.size * 0.42;
      if (c.py <= gy) {
        c.py = gy;
        if (!c.bounced && Math.abs(c.vy) > 2.5) {
          c.bounced = true;
          c.vy = -c.vy * 0.34;
          c.vx *= 0.55;
          c.vz *= 0.55;
        } else {
          c.vy = 0;
          c.vx *= Math.max(0, 1 - dt * 6);
          c.vz *= Math.max(0, 1 - dt * 6);
        }
      }

      _quat.setFromAxisAngle(c.spinAxis, impactAge * c.spinRate * (c.bounced ? 0.35 : 1.0));
      _dummy.position.set(c.px, c.py, c.pz);
      _dummy.quaternion.copy(_quat);
      _dummy.scale.setScalar(Math.max(0.001, c.size * fadeChunk));
      _dummy.updateMatrix();
      this.rockMesh.setMatrixAt(i + 1, _dummy.matrix);
      heatArr[i + 1] = cool * cool;
    }

    this.rockMesh.count = ROCK_SLOTS;
    this.rockMesh.instanceMatrix.needsUpdate = true;
    this.heatAttr.needsUpdate = true;

    // Expanding fire shockwave ring
    const ringLife = 0.56;
    if (impactAge < ringLife) {
      const u = easeOutCubic(impactAge / ringLife);
      const maxR = spec.radius * 1.45 * this.radiusScale;
      this.ringMat.uniforms.uOuterRadius.value = lerp(0.8, maxR, u);
      this.ringMat.uniforms.uInnerRadius.value = lerp(0.15, maxR * 0.68, u);
      this.ringMat.uniforms.uFade.value = (1 - u) * 1.0;
      this.ringMesh.visible = true;
    } else {
      this.ringMesh.visible = false;
    }

    // Periodic burning DoT pulses
    const dotDmg = (spec.dotDamage ?? 14) * this.powerScale;
    if (this.dotCount < 3 && impactAge >= 0.55 + this.dotCount * 0.58) {
      this.dotCount++;
      this.ctx.emitHitZone({
        abilityId: 'cinder_fall',
        casterId: this.casterId,
        casterName: this.casterName,
        isLocal: this.isLocal,
        shape: 'sphere',
        center: new THREE.Vector3(this.impactPos.x, this.impactPos.y + 0.8, this.impactPos.z),
        radius: spec.radius * 0.92 * this.radiusScale,
        damage: dotDmg,
        isDot: true,
        color: spec.color,
      });
      // Rising embers on each burn pulse
      this.ctx.particles.emitBurst('soft', this.impactPos, 8, {
        color: 0xff9a2e,
        colorAlt: 0xff3d10,
        speedMin: 1.5,
        speedMax: 4.5,
        upBias: 1.0,
        spread: 0.9,
        lifeMin: 0.5,
        lifeMax: 1.0,
        sizeMin: 0.25,
        sizeMax: 0.55,
      });
    }

    // Intense orange impact light cooling down
    if (this.lightHandle) {
      _pos.set(this.impactPos.x, this.impactPos.y + 2.4, this.impactPos.z);
      const blast = Math.exp(-impactAge * 3.2) * 22 + Math.max(0, 1 - impactAge / 2.2) * 5;
      this.ctx.lights.set(this.lightHandle, _pos, 0xff6a12, blast, 26, dt);
    }
  }

  private triggerImpact(): void {
    const spec = ABILITY_BY_ID.cinder_fall;
    this.impacted = true;

    this.ctx.decals.spawnScorch(
      this.impactPos,
      spec.radius * 1.25 * this.radiusScale,
      0xff6a12,
      6.5,
      'cracks'
    );

    this.ctx.particles.emitBurst('spark', this.impactPos, 36, {
      color: 0xfff3d0,
      colorAlt: 0xff6a12,
      speedMin: 8.0,
      speedMax: 22.0,
      upBias: 0.85,
      spread: 1.0,
      lifeMin: 0.35,
      lifeMax: 0.85,
      sizeMin: 0.18,
      sizeMax: 0.42,
    });
    this.ctx.particles.emitBurst('soft', this.impactPos, 24, {
      color: 0xffb02e,
      colorAlt: 0xff3d10,
      speedMin: 3.5,
      speedMax: 11.0,
      upBias: 0.65,
      spread: 1.0,
      lifeMin: 0.45,
      lifeMax: 0.95,
      sizeMin: 0.65,
      sizeMax: 1.65,
    });
    this.ctx.particles.emitBurst('smoke', this.impactPos, 18, {
      color: 0x4a3428,
      colorAlt: 0x181412,
      speedMin: 2.5,
      speedMax: 7.5,
      upBias: 0.75,
      spread: 1.0,
      lifeMin: 0.9,
      lifeMax: 1.8,
      sizeMin: 1.6,
      sizeMax: 3.4,
    });
    this.ctx.particles.emitBurst('debris', this.impactPos, 16, {
      color: 0x3a322c,
      colorAlt: 0xff6a12,
      speedMin: 6.0,
      speedMax: 14.0,
      upBias: 0.9,
      spread: 0.9,
      lifeMin: 0.55,
      lifeMax: 1.1,
      sizeMin: 0.2,
      sizeMax: 0.45,
    });

    this.ctx.feedback.onShake(0.85, 0.42);
    this.ctx.feedback.onFlash(0xff9a2e, 0.36);
    this.ctx.feedback.onChromaticPulse(0.45);
    this.ctx.feedback.onSfx?.('meteor_impact');

    this.ctx.emitHitZone({
      abilityId: 'cinder_fall',
      casterId: this.casterId,
      casterName: this.casterName,
      isLocal: this.isLocal,
      shape: 'sphere',
      center: new THREE.Vector3(this.impactPos.x, this.impactPos.y + 0.9, this.impactPos.z),
      radius: spec.radius * this.radiusScale,
      damage: spec.baseDamage * this.powerScale,
      isDot: false,
      color: spec.color,
      knockback: 12.0,
    });
  }

  protected onStop(): void {
    this.rockMesh.count = 0;
    this.wakeMesh.visible = false;
    this.ringMesh.visible = false;
    this.ctx.lights.release(this.lightHandle);
    this.lightHandle = null;
  }
}
