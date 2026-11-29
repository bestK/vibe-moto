import * as THREE from 'three';
import { AbilityBase } from './AbilityBase';
import { ABILITY_BY_ID } from './AbilitySpecs';
import type { AbilityCastParams } from '../types';
import type { PooledLightHandle, VfxCoreContext } from '../core/VfxContext';
import { commonGLSL, noiseGLSL } from '../shaders/glslLib';

const MAX_ORBITS = 56;

const DUMMY = new THREE.Object3D();
const SCRATCH_POS = new THREE.Vector3();
const SCRATCH_VEL = new THREE.Vector3();

interface OrbitRecord {
  angle: number;
  radius: number;
  height: number;
  speed: number;
  tilt: number;
  size: number;
}

const COLOR_CORE = new THREE.Color(0x010008);
const COLOR_DISK_A = new THREE.Color(0xe0f7ff);
const COLOR_DISK_B = new THREE.Color(0x9c4fff);
const COLOR_DISK_C = new THREE.Color(0x351080);
const COLOR_LIGHT = new THREE.Color(0x8b5cf6);

function createEventHorizonMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: true,
    depthTest: true,
    side: THREE.FrontSide,
    blending: THREE.NormalBlending,
    toneMapped: false,
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 1 },
      uCollapse: { value: 0 },
      uSeed: { value: 1 },
      uColorCore: { value: COLOR_CORE.clone() },
      uColorRim: { value: COLOR_DISK_B.clone() },
      uColorHalo: { value: COLOR_DISK_A.clone() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vLocal;
      varying vec3 vNormalW;
      varying vec3 vViewDir;

      void main() {
        vLocal = position;
        vec4 world = modelMatrix * vec4(position, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewDir = cameraPosition - world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOpacity;
      uniform float uCollapse;
      uniform float uSeed;
      uniform vec3 uColorCore;
      uniform vec3 uColorRim;
      uniform vec3 uColorHalo;
      varying vec3 vLocal;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      ${noiseGLSL}
      ${commonGLSL}

      void main() {
        float rim = fresnelTerm(vViewDir, vNormalW, 3.2, 1.35);
        float halo = fresnelTerm(vViewDir, vNormalW, 6.0, 2.2);
        float swirl = ridged(vLocal * 4.5 + vec3(uTime * 1.4, -uTime * 0.8, uSeed));
        float speck = step(0.84, snoise01(vLocal * 8.0 + uSeed + uTime * 0.45));

        vec3 col = mix(uColorCore, uColorRim, smoothstep(0.18, 0.92, rim) * (0.75 + swirl * 0.4));
        col += uColorHalo * (halo * (1.6 + uCollapse * 2.5) + speck * rim * 1.2);
        float alpha = clamp((0.97 + rim * 0.03) * uOpacity, 0.0, 1.0);
        if (alpha < 0.008) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

function createAccretionDiskMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 1 },
      uIntensity: { value: 1.3 },
      uBands: { value: 10.0 },
      uSpinSpeed: { value: 3.2 },
      uInnerCut: { value: 0.28 },
      uSeed: { value: 1 },
      uColorA: { value: COLOR_DISK_A.clone() },
      uColorB: { value: COLOR_DISK_B.clone() },
      uColorC: { value: COLOR_DISK_C.clone() },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOpacity;
      uniform float uIntensity;
      uniform float uBands;
      uniform float uSpinSpeed;
      uniform float uInnerCut;
      uniform float uSeed;
      uniform vec3 uColorA;
      uniform vec3 uColorB;
      uniform vec3 uColorC;
      varying vec2 vUv;
      ${noiseGLSL}

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        if (r > 1.0 || r < uInnerCut * 0.7) discard;
        float a = atan(p.y, p.x);

        float spiral = 0.5 + 0.5 * sin(a * uBands - uTime * uSpinSpeed + r * 17.0);
        float turb = fbm3(vec3(p * 3.8, uTime * 0.8 + uSeed)) * 0.5 + 0.5;
        float plasma = clamp(spiral * 0.65 + turb * 0.45, 0.0, 1.0);

        float ring = smoothstep(1.0, 0.84, r) * smoothstep(uInnerCut, uInnerCut + 0.14, r);
        float innerPhoton = exp(-22.0 * abs(r - (uInnerCut + 0.08)));

        vec3 col = mix(uColorC, uColorB, plasma);
        col += uColorA * (pow(plasma, 5.0) * 1.65 + innerPhoton * 1.9);

        float alpha = (ring * (0.45 + plasma * 0.55) + innerPhoton * 0.75) * uOpacity;
        if (alpha < 0.008) discard;
        gl_FragColor = vec4(col * uIntensity, clamp(alpha, 0.0, 1.0));
      }
    `,
  });
}

function createGravityGroundMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    toneMapped: false,
    uniforms: {
      uTime: { value: 0 },
      uAge: { value: 0 },
      uOpacity: { value: 1 },
      uSeed: { value: 1 },
      uColorA: { value: COLOR_DISK_A.clone() },
      uColorB: { value: COLOR_DISK_B.clone() },
      uColorC: { value: COLOR_DISK_C.clone() },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uAge;
      uniform float uOpacity;
      uniform float uSeed;
      uniform vec3 uColorA;
      uniform vec3 uColorB;
      uniform vec3 uColorC;
      varying vec2 vUv;
      ${noiseGLSL}

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        if (r > 1.0) discard;
        float a = atan(p.y, p.x);

        float spokes = pow(max(0.0, sin(a * 12.0 + r * 7.0 - uTime * 2.2 + fbm3(vec3(p * 3.5, uSeed)) * 2.8)), 6.0);
        float inwardPulse = exp(-16.0 * abs(r - (1.0 - fract(uAge * 1.15))));
        float rimRing = exp(-26.0 * abs(r - 0.86));

        vec3 col = mix(uColorC, uColorB, spokes) + uColorA * (inwardPulse + rimRing) * 1.35;
        float alpha = smoothstep(1.0, 0.14, r) * (spokes * 0.6 + inwardPulse * 0.85 + rimRing * 0.7) * uOpacity;
        if (alpha < 0.008) discard;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
      }
    `,
  });
}

function createSupernovaShellMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uColorA: { value: COLOR_DISK_A.clone() },
      uColorB: { value: COLOR_DISK_B.clone() },
      uColorC: { value: new THREE.Color(0x38bdf8) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      varying vec3 vLocal;
      void main() {
        vLocal = position;
        vec4 world = modelMatrix * vec4(position, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewDir = cameraPosition - world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOpacity;
      uniform vec3 uColorA;
      uniform vec3 uColorB;
      uniform vec3 uColorC;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      varying vec3 vLocal;
      ${noiseGLSL}
      ${commonGLSL}

      void main() {
        float rim = fresnelTerm(vViewDir, vNormalW, 1.8, 1.45);
        float n = ridged(vLocal * 3.2 + vec3(uTime * 2.5, -uTime * 1.8, 0.0));
        vec3 col = mix(uColorB, uColorC, n * 0.7) + uColorA * (rim * 1.35 + pow(n, 3.0) * 0.7);
        float alpha = (rim * 0.88 + n * 0.35) * uOpacity;
        if (alpha < 0.008) discard;
        gl_FragColor = vec4(col * 1.65, clamp(alpha, 0.0, 1.0));
      }
    `,
  });
}

export class GravitySingularityAbility extends AbilityBase {
  private readonly projectileMat: THREE.ShaderMaterial;
  private readonly projectileMesh: THREE.Mesh;

  private readonly coreMat: THREE.ShaderMaterial;
  private readonly coreMesh: THREE.Mesh;
  private readonly diskAMat: THREE.ShaderMaterial;
  private readonly diskBMat: THREE.ShaderMaterial;
  private readonly diskA: THREE.Mesh;
  private readonly diskB: THREE.Mesh;
  private readonly groundMat: THREE.ShaderMaterial;
  private readonly groundMesh: THREE.Mesh;

  private readonly orbitMat: THREE.MeshBasicMaterial;
  private readonly orbits: THREE.InstancedMesh;
  private readonly records: OrbitRecord[];

  private readonly burstMat: THREE.ShaderMaterial;
  private readonly burstMesh: THREE.Mesh;
  private readonly shockRingMat: THREE.MeshBasicMaterial;
  private readonly shockRingMesh: THREE.Mesh;

  private lightHandle: PooledLightHandle | null = null;
  private travelTime = 0.55;
  private holdDuration = 2.15;
  private collapseDuration = 0.3;
  private postDuration = 0.75;
  private fieldStarted = false;
  private exploded = false;
  private pullTickTimer = 0;
  private moteAcc = 0;
  private smokeAcc = 0;
  private targetGroundY = 0;
  private coreCenter = new THREE.Vector3();

  constructor(ctx: VfxCoreContext) {
    super('gravity_singularity', ctx);
    this.duration = 3.75;

    this.records = Array.from({ length: MAX_ORBITS }, () => ({
      angle: 0,
      radius: 0,
      height: 0,
      speed: 1,
      tilt: 0,
      size: 1,
    }));

    this.projectileMat = createAccretionDiskMaterial();
    this.projectileMat.uniforms.uInnerCut.value = 0.05;
    this.projectileMesh = new THREE.Mesh(new THREE.SphereGeometry(0.55, 16, 12), this.projectileMat);
    this.projectileMesh.renderOrder = 14;

    this.coreMat = createEventHorizonMaterial();
    this.coreMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 18), this.coreMat);
    this.coreMesh.renderOrder = 10;

    this.diskAMat = createAccretionDiskMaterial();
    this.diskBMat = createAccretionDiskMaterial();
    this.diskAMat.uniforms.uBands.value = 11;
    this.diskBMat.uniforms.uBands.value = 7;
    this.diskBMat.uniforms.uSpinSpeed.value = -2.4;

    const diskGeoA = new THREE.PlaneGeometry(2, 2, 1, 1);
    const diskGeoB = new THREE.PlaneGeometry(2, 2, 1, 1);
    this.diskA = new THREE.Mesh(diskGeoA, this.diskAMat);
    this.diskB = new THREE.Mesh(diskGeoB, this.diskBMat);
    this.diskA.renderOrder = 12;
    this.diskB.renderOrder = 12;

    this.groundMat = createGravityGroundMaterial();
    const groundGeo = new THREE.PlaneGeometry(2, 2, 1, 1);
    groundGeo.rotateX(-Math.PI / 2);
    this.groundMesh = new THREE.Mesh(groundGeo, this.groundMat);
    this.groundMesh.renderOrder = 7;

    this.orbitMat = new THREE.MeshBasicMaterial({
      color: 0xc4b5fd,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.orbits = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.18, 0), this.orbitMat, MAX_ORBITS);
    this.orbits.frustumCulled = false;
    this.orbits.renderOrder = 11;
    this.orbits.count = 0;

    this.burstMat = createSupernovaShellMaterial();
    this.burstMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 26, 18), this.burstMat);
    this.burstMesh.renderOrder = 13;
    this.burstMesh.visible = false;

    this.shockRingMat = new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    const shockGeo = new THREE.RingGeometry(0.76, 1.0, 48);
    shockGeo.rotateX(-Math.PI / 2);
    this.shockRingMesh = new THREE.Mesh(shockGeo, this.shockRingMat);
    this.shockRingMesh.renderOrder = 12;
    this.shockRingMesh.visible = false;

    this.group.add(
      this.groundMesh,
      this.coreMesh,
      this.diskA,
      this.diskB,
      this.orbits,
      this.projectileMesh,
      this.burstMesh,
      this.shockRingMesh
    );
  }

  protected onCast(_params: AbilityCastParams): void {
    const speed = 28;
    this.travelTime = THREE.MathUtils.clamp(this.distance / speed, 0.24, 0.95);
    this.holdDuration = 2.15;
    this.collapseDuration = 0.28;
    this.postDuration = 0.72;
    this.duration = this.travelTime + this.holdDuration + this.collapseDuration + this.postDuration;

    this.fieldStarted = false;
    this.exploded = false;
    this.pullTickTimer = 0.05;
    this.moteAcc = 0;
    this.smokeAcc = 0;

    this.targetGroundY = this.ctx.getGroundY(this.target.x, this.target.z);
    this.coreCenter.set(this.target.x, this.targetGroundY + 2.1 * this.radiusScale, this.target.z);

    let s = this.seed * 19.3 + 2.7;
    const rand = (): number => {
      s = Math.sin(s * 91.3458) * 47453.5453;
      return s - Math.floor(s);
    };
    for (let i = 0; i < MAX_ORBITS; i++) {
      const r = this.records[i];
      r.angle = rand() * Math.PI * 2;
      r.radius = 0.28 + Math.pow(rand(), 0.65) * 0.74;
      r.height = (rand() - 0.5) * 1.1;
      r.speed = 0.75 + rand() * 1.65;
      r.tilt = (rand() - 0.5) * 0.9;
      r.size = 0.55 + rand() * 1.05;
    }

    const seedMod = this.seed % 100;
    this.coreMat.uniforms.uSeed.value = seedMod;
    this.diskAMat.uniforms.uSeed.value = seedMod;
    this.diskBMat.uniforms.uSeed.value = (seedMod + 17) % 100;
    this.groundMat.uniforms.uSeed.value = (seedMod + 31) % 100;

    this.projectileMesh.visible = true;
    this.coreMesh.visible = false;
    this.diskA.visible = false;
    this.diskB.visible = false;
    this.groundMesh.visible = false;
    this.burstMesh.visible = false;
    this.shockRingMesh.visible = false;
    this.orbits.count = 0;

    if (this.lightHandle) this.ctx.lights.release(this.lightHandle);
    this.lightHandle = this.ctx.lights.acquire();
    this.ctx.feedback.onSfx?.('singularity_cast');
  }

  protected onUpdate(dt: number, globalTime: number): void {
    const t = this.elapsed;
    const spec = ABILITY_BY_ID.gravity_singularity;
    const zoneRadius = spec.radius * this.radiusScale;

    if (t < this.travelTime) {
      // Phase 1: Compressed dark-violet orb arcs to target
      const u = THREE.MathUtils.clamp(t / this.travelTime, 0, 1);
      SCRATCH_POS.copy(this.origin).addScaledVector(this.dir, this.distance * u);
      const localG = this.ctx.getGroundY(SCRATCH_POS.x, SCRATCH_POS.z);
      SCRATCH_POS.y = localG + 1.3 + Math.sin(u * Math.PI) * 2.1;

      this.projectileMesh.visible = true;
      this.projectileMesh.position.copy(SCRATCH_POS);
      this.projectileMesh.scale.setScalar((0.55 + u * 0.45) * this.radiusScale);
      this.projectileMesh.rotation.set(t * 4, t * 6, t * 3);
      this.projectileMat.uniforms.uTime.value = globalTime;
      this.projectileMat.uniforms.uOpacity.value = 1;

      this.moteAcc += dt * 36;
      const trailCount = Math.floor(this.moteAcc);
      this.moteAcc -= trailCount;
      for (let i = 0; i < trailCount; i++) {
        SCRATCH_VEL.set((Math.random() - 0.5) * 1.5, (Math.random() - 0.5) * 1.5, (Math.random() - 0.5) * 1.5);
        this.ctx.particles.emit({
          channel: 'spark',
          position: SCRATCH_POS,
          velocity: SCRATCH_VEL,
          color: 0xa78bfa,
          life: 0.35,
          size: 0.1,
        });
      }

      if (this.lightHandle) {
        this.ctx.lights.set(this.lightHandle, SCRATCH_POS, COLOR_LIGHT, 8 * this.radiusScale, 11, dt);
      }
      return;
    }

    // Phase 2 & 3: Singularity expansion, pull hold, collapse, and supernova burst
    if (!this.fieldStarted) {
      this.fieldStarted = true;
      this.projectileMesh.visible = false;
      this.coreMesh.visible = true;
      this.diskA.visible = true;
      this.diskB.visible = true;
      this.groundMesh.visible = true;
      this.orbits.count = MAX_ORBITS;
      this.ctx.feedback.onShake(0.24, 0.25);
      this.ctx.feedback.onChromaticPulse(0.28);
    }

    const fieldAge = t - this.travelTime;
    const explodeTime = this.holdDuration + this.collapseDuration;
    const open = Math.sin(Math.min(1, fieldAge / 0.36) * Math.PI * 0.5);
    const collapse =
      fieldAge <= this.holdDuration
        ? 0
        : THREE.MathUtils.clamp((fieldAge - this.holdDuration) / this.collapseDuration, 0, 1);

    if (!this.exploded && fieldAge >= explodeTime) {
      this.exploded = true;
      this.triggerSupernova(zoneRadius);
    }

    const postAge = Math.max(0, fieldAge - explodeTime);
    const postNorm = THREE.MathUtils.clamp(postAge / this.postDuration, 0, 1);
    const fieldScale = this.exploded ? 0 : open * (1 - collapse * 0.88);
    const fieldFade = this.exploded ? 0 : 1;

    // Event horizon black hole core
    const showField = fieldScale > 0.01;
    this.coreMesh.visible = showField;
    this.diskA.visible = showField;
    this.diskB.visible = showField;
    this.groundMesh.visible = showField;

    if (showField) {
      const coreRadius = 1.05 * this.radiusScale * fieldScale;
      this.coreMesh.position.copy(this.coreCenter);
      this.coreMesh.scale.setScalar(coreRadius);
      this.coreMat.uniforms.uTime.value = globalTime;
      this.coreMat.uniforms.uOpacity.value = fieldFade;
      this.coreMat.uniforms.uCollapse.value = collapse;

      const diskRadius = zoneRadius * 0.78 * fieldScale;
      this.diskA.position.copy(this.coreCenter);
      this.diskA.rotation.set(Math.PI * 0.5 + 0.26, t * 0.22, 0.14);
      this.diskA.scale.setScalar(diskRadius);
      this.diskAMat.uniforms.uTime.value = globalTime;
      this.diskAMat.uniforms.uOpacity.value = 0.94 * fieldFade;
      this.diskAMat.uniforms.uIntensity.value = 1.3 + collapse * 1.4;

      this.diskB.position.copy(this.coreCenter);
      this.diskB.rotation.set(Math.PI * 0.5 - 0.38, -t * 0.3, -0.34);
      this.diskB.scale.setScalar(diskRadius * 0.82);
      this.diskBMat.uniforms.uTime.value = globalTime;
      this.diskBMat.uniforms.uOpacity.value = 0.72 * fieldFade;
      this.diskBMat.uniforms.uIntensity.value = 1.2 + collapse * 1.3;

      this.groundMesh.position.set(this.target.x, this.targetGroundY + 0.09, this.target.z);
      this.groundMesh.scale.setScalar(zoneRadius * fieldScale);
      this.groundMat.uniforms.uTime.value = globalTime;
      this.groundMat.uniforms.uAge.value = fieldAge;
      this.groundMat.uniforms.uOpacity.value = 0.82 * fieldFade;

      // Orbiting rock/star debris spiraling inward
      this.orbits.count = MAX_ORBITS;
      this.orbitMat.opacity = 0.88 * fieldFade;
      for (let i = 0; i < MAX_ORBITS; i++) {
        const r = this.records[i];
        const a = r.angle + fieldAge * (2.2 + collapse * 5.0) * r.speed;
        const rad = zoneRadius * 0.82 * r.radius * open * (1 - collapse * 0.86);
        DUMMY.position.set(
          this.coreCenter.x + Math.cos(a) * rad,
          this.coreCenter.y + Math.sin(a * 1.7 + r.tilt) * rad * 0.18 + r.height * (1 - collapse * 0.8),
          this.coreCenter.z + Math.sin(a) * rad
        );
        DUMMY.rotation.set(a * 1.4, a * 0.8, a * 2.1);
        const sz = r.size * fieldScale * this.radiusScale;
        DUMMY.scale.set(sz, sz * 0.55, sz * 1.65);
        DUMMY.updateMatrix();
        this.orbits.setMatrixAt(i, DUMMY.matrix);
      }
      this.orbits.instanceMatrix.needsUpdate = true;

      // Periodic gravity pull HitZones
      this.pullTickTimer -= dt;
      if (this.pullTickTimer <= 0) {
        this.pullTickTimer = 0.25;
        this.ctx.emitHitZone({
          abilityId: 'gravity_singularity',
          casterId: this.casterId,
          casterName: this.casterName,
          isLocal: this.isLocal,
          shape: 'sphere',
          center: this.coreCenter.clone(),
          radius: zoneRadius,
          damage: Math.round((spec.dotDamage ?? 18) * 0.55 * this.powerScale),
          isDot: true,
          color: spec.color,
          pullStrength: (spec.pullStrength ?? 22) * (1 + collapse * 0.8),
        });
      }

      // Inward-swirling motes and dark smoke
      this.emitSwirlParticles(dt, zoneRadius, open, collapse);

      if (this.lightHandle) {
        this.ctx.lights.set(
          this.lightHandle,
          this.coreCenter,
          COLOR_LIGHT,
          (14 + collapse * 10) * this.radiusScale,
          16 * this.radiusScale,
          dt
        );
      }
    } else {
      this.orbits.count = 0;
    }

    // Supernova burst expansion after collapse
    if (this.exploded) {
      this.burstMesh.visible = postNorm < 1;
      if (this.burstMesh.visible) {
        const bRad = zoneRadius * (0.2 + Math.pow(postNorm, 0.48) * 1.25);
        this.burstMesh.position.copy(this.coreCenter);
        this.burstMesh.scale.set(bRad, bRad * 0.65, bRad);
        this.burstMat.uniforms.uTime.value = globalTime;
        this.burstMat.uniforms.uOpacity.value = Math.max(0, 1 - postNorm) * 0.95;
      }

      this.shockRingMesh.visible = postNorm < 1;
      if (this.shockRingMesh.visible) {
        const rScale = zoneRadius * (0.3 + Math.pow(postNorm, 0.55) * 1.45);
        this.shockRingMesh.position.set(this.target.x, this.targetGroundY + 0.28, this.target.z);
        this.shockRingMesh.scale.setScalar(rScale);
        this.shockRingMat.opacity = Math.max(0, 1 - postNorm) * 0.92;
      }

      if (this.lightHandle) {
        const flashIntensity = 28 * Math.exp(-postAge * 4.8) * this.radiusScale;
        this.ctx.lights.set(this.lightHandle, this.coreCenter, 0x93c5fd, flashIntensity, 22 * this.radiusScale, dt);
      }
    }
  }

  private emitSwirlParticles(dt: number, zoneRadius: number, open: number, collapse: number): void {
    this.moteAcc += dt * (68 + collapse * 60) * open;
    const motes = Math.floor(this.moteAcc);
    this.moteAcc -= motes;
    for (let i = 0; i < motes; i++) {
      const a = Math.random() * Math.PI * 2;
      const rad = zoneRadius * (0.55 + Math.random() * 0.55) * (1 - collapse * 0.45);
      SCRATCH_POS.set(
        this.coreCenter.x + Math.cos(a) * rad,
        this.coreCenter.y + (Math.random() - 0.5) * 2.2,
        this.coreCenter.z + Math.sin(a) * rad
      );
      // Tangential swirl + strong inward pull toward event horizon
      const pull = 4.2 + collapse * 6.5;
      const tang = 3.2;
      SCRATCH_VEL.set(
        -Math.cos(a) * pull - Math.sin(a) * tang,
        (this.coreCenter.y - SCRATCH_POS.y) * 1.8,
        -Math.sin(a) * pull + Math.cos(a) * tang
      );
      this.ctx.particles.emit({
        channel: 'spark',
        position: SCRATCH_POS,
        velocity: SCRATCH_VEL,
        color: Math.random() < 0.35 ? 0x7dd3fc : 0xb772ff,
        life: 0.42 + Math.random() * 0.35,
        size: 0.08 + Math.random() * 0.08,
      });
    }

    this.smokeAcc += dt * 16 * open;
    const smokes = Math.floor(this.smokeAcc);
    this.smokeAcc -= smokes;
    for (let i = 0; i < smokes; i++) {
      const a = Math.random() * Math.PI * 2;
      const rad = zoneRadius * (0.6 + Math.random() * 0.4);
      SCRATCH_POS.set(
        this.target.x + Math.cos(a) * rad,
        this.targetGroundY + 0.25,
        this.target.z + Math.sin(a) * rad
      );
      SCRATCH_VEL.set(-Math.cos(a) * 2.0 - Math.sin(a) * 1.6, 0.8, -Math.sin(a) * 2.0 + Math.cos(a) * 1.6);
      this.ctx.particles.emit({
        channel: 'smoke',
        position: SCRATCH_POS,
        velocity: SCRATCH_VEL,
        color: COLOR_DISK_C,
        life: 0.8 + Math.random() * 0.5,
        size: 0.65 + Math.random() * 0.45,
      });
    }
  }

  private triggerSupernova(zoneRadius: number): void {
    const spec = ABILITY_BY_ID.gravity_singularity;

    this.ctx.decals.spawnScorch(
      new THREE.Vector3(this.target.x, this.targetGroundY, this.target.z),
      zoneRadius * 0.95,
      0x6366f1,
      4.5,
      'void'
    );

    this.ctx.particles.emitBurst('spark', this.coreCenter, 68, {
      color: 0xe0f7ff,
      colorAlt: 0x9c4fff,
      speedMin: 7,
      speedMax: 20,
      upBias: 0.2,
      spread: 1.0,
      lifeMin: 0.4,
      lifeMax: 1.05,
      sizeMin: 0.11,
      sizeMax: 0.26,
    });
    this.ctx.particles.emitBurst('soft', this.coreCenter, 24, {
      color: 0x7dd3fc,
      colorAlt: 0x8b5cf6,
      speedMin: 3,
      speedMax: 11,
      upBias: 0.25,
      spread: 1.0,
      lifeMin: 0.45,
      lifeMax: 0.95,
      sizeMin: 0.45,
      sizeMax: 0.95,
    });
    this.ctx.particles.emitBurst('ring', this.coreCenter, 3, {
      color: 0x7dd3fc,
      colorAlt: 0xa855f7,
      speedMin: 0.3,
      speedMax: 0.8,
      upBias: 0.05,
      spread: 0.1,
      lifeMin: 0.48,
      lifeMax: 0.72,
      sizeMin: zoneRadius * 0.95,
      sizeMax: zoneRadius * 1.5,
    });

    this.ctx.feedback.onShake(0.92, 0.55);
    this.ctx.feedback.onFlash(0xd8b4fe, 0.54);
    this.ctx.feedback.onChromaticPulse(0.85);
    this.ctx.feedback.onSfx?.('singularity_burst');

    // Massive reverse-supernova burst HitZone
    this.ctx.emitHitZone({
      abilityId: 'gravity_singularity',
      casterId: this.casterId,
      casterName: this.casterName,
      isLocal: this.isLocal,
      shape: 'sphere',
      center: this.coreCenter.clone(),
      radius: zoneRadius * 1.15,
      damage: Math.round(spec.baseDamage * 1.15 * this.powerScale),
      isDot: false,
      color: '#7dd3fc',
      knockback: 12,
      pullStrength: -14,
    });
  }

  protected onStop(): void {
    this.projectileMesh.visible = false;
    this.coreMesh.visible = false;
    this.diskA.visible = false;
    this.diskB.visible = false;
    this.groundMesh.visible = false;
    this.burstMesh.visible = false;
    this.shockRingMesh.visible = false;
    this.orbits.count = 0;
    this.ctx.lights.release(this.lightHandle);
    this.lightHandle = null;
  }
}
