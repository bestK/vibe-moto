import * as THREE from 'three';
import { AbilityBase } from './AbilityBase';
import { ABILITY_BY_ID } from './AbilitySpecs';
import type { AbilityCastParams } from '../types';
import type { PooledLightHandle, VfxCoreContext } from '../core/VfxContext';
import { commonGLSL, noiseGLSL } from '../shaders/glslLib';

const MAX_ROOTS = 18;
const ROOT_STEPS = 5;
const MAX_ROOT_SEGMENTS = MAX_ROOTS * ROOT_STEPS;
const MAX_BRANCHES = 48;
const MAX_LEAVES = 180;

const DUMMY = new THREE.Object3D();
const START = new THREE.Vector3();
const END = new THREE.Vector3();
const MID = new THREE.Vector3();
const SEG_DIR = new THREE.Vector3();
const QUAT = new THREE.Quaternion();
const SCRATCH_POS = new THREE.Vector3();
const SCRATCH_VEL = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

interface RootRecord {
  angle: number;
  bend: number;
  reach: number;
}

interface BranchRecord {
  height: number;
  angle: number;
  length: number;
  lift: number;
  twist: number;
}

interface LeafRecord {
  branch: number;
  along: number;
  angle: number;
  size: number;
  lift: number;
}

const COLOR_BARK = new THREE.Color(0x164428);
const COLOR_SAP = new THREE.Color(0x6ee7b7);
const COLOR_LEAF = new THREE.Color(0x22c55e);
const COLOR_GOLD = new THREE.Color(0xfde047);
const COLOR_BLOOM = new THREE.Color(0xf0fdf4);
const COLOR_LIGHT = new THREE.Color(0x4ade80);

function setSegmentMatrix(obj: THREE.Object3D, start: THREE.Vector3, end: THREE.Vector3, radius: number): THREE.Matrix4 {
  SEG_DIR.subVectors(end, start);
  const len = Math.max(0.002, SEG_DIR.length());
  MID.addVectors(start, end).multiplyScalar(0.5);
  SEG_DIR.multiplyScalar(1 / len);
  if (Math.abs(SEG_DIR.y) > 0.999) {
    QUAT.set(SEG_DIR.y > 0 ? 0 : 1, 0, 0, SEG_DIR.y > 0 ? 1 : 0);
  } else {
    QUAT.setFromUnitVectors(UP, SEG_DIR);
  }
  obj.position.copy(MID);
  obj.quaternion.copy(QUAT);
  obj.scale.set(radius, len, radius);
  obj.updateMatrix();
  return obj.matrix;
}

function easeOutQuint(x: number): number {
  const inv = 1 - Math.min(1, Math.max(0, x));
  return 1 - inv * inv * inv * inv * inv;
}

function createSapWoodMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: true,
    depthTest: true,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
    toneMapped: false,
    uniforms: {
      uTime: { value: 0 },
      uAge: { value: 0 },
      uOpacity: { value: 1 },
      uSeed: { value: 1 },
      uColorBark: { value: COLOR_BARK.clone() },
      uColorSap: { value: COLOR_SAP.clone() },
      uColorGold: { value: COLOR_GOLD.clone() },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewDir;

      void main() {
        vUv = uv;
        vec4 localPosition = vec4(position, 1.0);
        vec3 objectNormal = normal;
        #ifdef USE_INSTANCING
          localPosition = instanceMatrix * localPosition;
          mat3 im = mat3(instanceMatrix);
          vec3 invScale = vec3(dot(im[0], im[0]), dot(im[1], im[1]), dot(im[2], im[2]));
          objectNormal = im * (objectNormal / max(invScale, vec3(1e-5)));
        #endif
        vec4 world = modelMatrix * localPosition;
        vNormalW = normalize(mat3(modelMatrix) * objectNormal);
        vViewDir = cameraPosition - world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uAge;
      uniform float uOpacity;
      uniform float uSeed;
      uniform vec3 uColorBark;
      uniform vec3 uColorSap;
      uniform vec3 uColorGold;
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      ${noiseGLSL}
      ${commonGLSL}

      void main() {
        float bark = ridged(vec3(vUv.x * 5.0, vUv.y * 10.0 - uTime * 0.2, uSeed));
        float sapWave = exp(-20.0 * abs(fract(vUv.y * 1.8 - uAge * 1.45 + bark * 0.22) - 0.5));
        float veinLine = smoothstep(0.66, 0.94, bark);
        float rim = fresnelTerm(vViewDir, vNormalW, 2.5, 0.9);

        vec3 col = mix(uColorBark, uColorSap * 0.65, bark * 0.45);
        col += mix(uColorSap, uColorGold, sapWave) * (sapWave * 1.35 + veinLine * 0.75 + rim * 0.65);

        float alpha = clamp(0.95 * uOpacity, 0.0, 1.0);
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

function createCanopyLeafMaterial(): THREE.ShaderMaterial {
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
      uSeed: { value: 1 },
      uColorBloom: { value: COLOR_BLOOM.clone() },
      uColorGold: { value: COLOR_GOLD.clone() },
      uColorLeaf: { value: COLOR_LEAF.clone() },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vLocal;
      varying vec3 vNormalW;
      varying vec3 vViewDir;

      void main() {
        vec3 pos = position;
        vec4 localPosition = vec4(pos, 1.0);
        vec3 objectNormal = normal;
        #ifdef USE_INSTANCING
          localPosition = instanceMatrix * localPosition;
          mat3 im = mat3(instanceMatrix);
          vec3 invScale = vec3(dot(im[0], im[0]), dot(im[1], im[1]), dot(im[2], im[2]));
          objectNormal = im * (objectNormal / max(invScale, vec3(1e-5)));
        #endif
        // Gentle Zelda-wind canopy rustle
        localPosition.x += sin(uTime * 2.8 + localPosition.y * 1.7 + localPosition.z) * 0.06;
        localPosition.z += cos(uTime * 2.3 + localPosition.x * 1.5) * 0.06;
        vLocal = localPosition.xyz;
        vec4 world = modelMatrix * localPosition;
        vNormalW = normalize(mat3(modelMatrix) * objectNormal);
        vViewDir = cameraPosition - world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOpacity;
      uniform float uSeed;
      uniform vec3 uColorBloom;
      uniform vec3 uColorGold;
      uniform vec3 uColorLeaf;
      varying vec3 vLocal;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      ${noiseGLSL}
      ${commonGLSL}

      void main() {
        float shimmer = ridged(vLocal * 0.9 + vec3(0.0, -uTime * 1.1, uSeed));
        float rim = fresnelTerm(vViewDir, vNormalW, 1.9, 1.1);
        vec3 col = mix(uColorLeaf, uColorGold, smoothstep(0.32, 0.92, shimmer) * 0.72);
        col = mix(col, uColorBloom, rim * 0.55 + pow(clamp(shimmer, 0.0, 1.0), 3.0) * 0.45);
        float alpha = (0.58 + rim * 0.35) * uOpacity;
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(col * 1.15, clamp(alpha, 0.0, 1.0));
      }
    `,
  });
}

function createRootGroundMaterial(): THREE.ShaderMaterial {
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
      uColorGold: { value: COLOR_GOLD.clone() },
      uColorSap: { value: COLOR_SAP.clone() },
      uColorBark: { value: COLOR_BARK.clone() },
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
      uniform vec3 uColorGold;
      uniform vec3 uColorSap;
      uniform vec3 uColorBark;
      varying vec2 vUv;
      ${noiseGLSL}

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        if (r > 1.0) discard;
        float a = atan(p.y, p.x);

        float rootWeb = pow(max(0.0, sin(a * 18.0 + fbm3(vec3(p * 3.8, uSeed)) * 3.8)), 7.0);
        float sapPulse = exp(-16.0 * abs(r - fract(uAge * 0.85)));
        float sanctuaryRing = exp(-26.0 * abs(r - 0.86));
        float innerRing = exp(-22.0 * abs(r - 0.38));

        vec3 col = mix(uColorBark, uColorSap, rootWeb * 0.9) + uColorGold * (sapPulse * 1.1 + sanctuaryRing * 1.3 + innerRing * 0.7);
        float alpha = smoothstep(1.0, 0.14, r) * (rootWeb * 0.7 + sapPulse * 0.75 + sanctuaryRing * 0.8 + innerRing * 0.4) * uOpacity;
        if (alpha < 0.008) discard;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
      }
    `,
  });
}

export class WorldrootBloomAbility extends AbilityBase {
  private readonly woodMat: THREE.ShaderMaterial;
  private readonly rootMat: THREE.ShaderMaterial;
  private readonly leafMat: THREE.ShaderMaterial;
  private readonly groundMat: THREE.ShaderMaterial;
  private readonly seedMat: THREE.MeshBasicMaterial;
  private readonly bloomRingMat: THREE.MeshBasicMaterial;

  private readonly branches: THREE.InstancedMesh;
  private readonly roots: THREE.InstancedMesh;
  private readonly leaves: THREE.InstancedMesh;
  private readonly groundMesh: THREE.Mesh;
  private readonly seedMesh: THREE.Mesh;
  private readonly bloomRingMesh: THREE.Mesh;

  private readonly rootRecords: RootRecord[];
  private readonly branchRecords: BranchRecord[];
  private readonly leafRecords: LeafRecord[];

  private lightHandle: PooledLightHandle | null = null;
  private travelTime = 0.45;
  private growTime = 1.05;
  private holdTime = 1.75;
  private fadeTime = 1.05;
  private landed = false;
  private fullBloomed = false;
  private tickTimer = 0;
  private pollenAcc = 0;
  private leafPartAcc = 0;
  private targetGroundY = 0;

  constructor(ctx: VfxCoreContext) {
    super('worldroot_bloom', ctx);
    this.duration = 4.3;

    this.rootRecords = Array.from({ length: MAX_ROOTS }, () => ({ angle: 0, bend: 0, reach: 1 }));
    this.branchRecords = Array.from({ length: MAX_BRANCHES }, () => ({
      height: 0.4,
      angle: 0,
      length: 0.7,
      lift: 0.4,
      twist: 0,
    }));
    this.leafRecords = Array.from({ length: MAX_LEAVES }, () => ({
      branch: 0,
      along: 0.7,
      angle: 0,
      size: 0.8,
      lift: 0,
    }));

    this.woodMat = createSapWoodMaterial();
    this.rootMat = createSapWoodMaterial();
    const cylGeo = new THREE.CylinderGeometry(0.85, 1.05, 1, 7, 1, false);
    this.branches = new THREE.InstancedMesh(cylGeo, this.woodMat, MAX_BRANCHES + 1);
    this.branches.frustumCulled = false;
    this.branches.renderOrder = 9;
    this.branches.count = 0;

    this.roots = new THREE.InstancedMesh(cylGeo.clone(), this.rootMat, MAX_ROOT_SEGMENTS);
    this.roots.frustumCulled = false;
    this.roots.renderOrder = 8;
    this.roots.count = 0;

    this.leafMat = createCanopyLeafMaterial();
    this.leaves = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.42, 0), this.leafMat, MAX_LEAVES);
    this.leaves.frustumCulled = false;
    this.leaves.renderOrder = 12;
    this.leaves.count = 0;

    this.groundMat = createRootGroundMaterial();
    const groundGeo = new THREE.PlaneGeometry(2, 2, 1, 1);
    groundGeo.rotateX(-Math.PI / 2);
    this.groundMesh = new THREE.Mesh(groundGeo, this.groundMat);
    this.groundMesh.renderOrder = 7;
    this.groundMesh.visible = false;

    this.seedMat = new THREE.MeshBasicMaterial({
      color: 0xd9ff9b,
      transparent: true,
      opacity: 1,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.seedMesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.32, 1), this.seedMat);
    this.seedMesh.renderOrder = 14;

    this.bloomRingMat = new THREE.MeshBasicMaterial({
      color: 0x86efac,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    const ringGeo = new THREE.RingGeometry(0.76, 1.0, 44);
    ringGeo.rotateX(-Math.PI / 2);
    this.bloomRingMesh = new THREE.Mesh(ringGeo, this.bloomRingMat);
    this.bloomRingMesh.renderOrder = 11;
    this.bloomRingMesh.visible = false;

    this.group.add(
      this.groundMesh,
      this.roots,
      this.branches,
      this.leaves,
      this.seedMesh,
      this.bloomRingMesh
    );
  }

  protected onCast(_params: AbilityCastParams): void {
    const speed = 28;
    this.travelTime = THREE.MathUtils.clamp(this.distance / speed, 0.22, 0.85);
    this.growTime = 1.05;
    this.holdTime = 1.75;
    this.fadeTime = 1.05;
    this.duration = this.travelTime + this.growTime + this.holdTime + this.fadeTime;

    this.landed = false;
    this.fullBloomed = false;
    this.tickTimer = 0.55;
    this.pollenAcc = 0;
    this.leafPartAcc = 0;

    this.targetGroundY = this.ctx.getGroundY(this.target.x, this.target.z);

    let s = this.seed * 23.1 + 4.1;
    const rand = (): number => {
      s = Math.sin(s * 91.3458) * 47453.5453;
      return s - Math.floor(s);
    };
    for (let i = 0; i < MAX_ROOTS; i++) {
      const r = this.rootRecords[i];
      r.angle = (i / MAX_ROOTS) * Math.PI * 2 + (rand() - 0.5) * 0.34;
      r.bend = (rand() - 0.5) * 1.8;
      r.reach = 0.7 + rand() * 0.36;
    }
    for (let i = 0; i < MAX_BRANCHES; i++) {
      const b = this.branchRecords[i];
      b.height = 0.28 + rand() * 0.66;
      b.angle = i * 2.39996 + (rand() - 0.5) * 0.28;
      b.length = 0.45 + rand() * 0.55;
      b.lift = 0.24 + rand() * 0.52;
      b.twist = (rand() - 0.5) * 1.8;
    }
    for (let i = 0; i < MAX_LEAVES; i++) {
      const l = this.leafRecords[i];
      l.branch = i % MAX_BRANCHES;
      l.along = 0.52 + rand() * 0.5;
      l.angle = rand() * Math.PI * 2;
      l.size = 0.65 + rand() * 0.95;
      l.lift = (rand() - 0.5) * 0.55;
    }

    const seedMod = this.seed % 100;
    this.woodMat.uniforms.uSeed.value = seedMod;
    this.rootMat.uniforms.uSeed.value = (seedMod + 13) % 100;
    this.leafMat.uniforms.uSeed.value = (seedMod + 29) % 100;
    this.groundMat.uniforms.uSeed.value = (seedMod + 47) % 100;

    this.seedMesh.visible = true;
    this.groundMesh.visible = false;
    this.bloomRingMesh.visible = false;
    this.roots.count = 0;
    this.branches.count = 0;
    this.leaves.count = 0;

    if (this.lightHandle) this.ctx.lights.release(this.lightHandle);
    this.lightHandle = this.ctx.lights.acquire();
    this.ctx.feedback.onSfx?.('worldroot_cast');
  }

  protected onUpdate(dt: number, globalTime: number): void {
    const t = this.elapsed;
    const spec = ABILITY_BY_ID.worldroot_bloom;
    const zoneRadius = spec.radius * this.radiusScale;
    const treeHeight = 6.8 * this.radiusScale;
    const branchSpread = zoneRadius * 0.68;

    if (t < this.travelTime) {
      // Phase 1: Luminous emerald-gold seed arcs to target
      const u = THREE.MathUtils.clamp(t / this.travelTime, 0, 1);
      SCRATCH_POS.copy(this.origin).addScaledVector(this.dir, this.distance * u);
      const localG = this.ctx.getGroundY(SCRATCH_POS.x, SCRATCH_POS.z);
      SCRATCH_POS.y = localG + 0.9 + Math.sin(u * Math.PI) * 2.2;

      this.seedMesh.visible = true;
      this.seedMesh.position.copy(SCRATCH_POS);
      this.seedMesh.rotation.set(t * 4.2, t * 6.0, t * 2.5);
      this.seedMesh.scale.set(0.85, 1.35, 0.85).multiplyScalar(0.8 + u * 0.4);

      this.pollenAcc += dt * 32;
      const trail = Math.floor(this.pollenAcc);
      this.pollenAcc -= trail;
      for (let i = 0; i < trail; i++) {
        SCRATCH_VEL.set((Math.random() - 0.5) * 1.2, 0.6 + Math.random() * 0.8, (Math.random() - 0.5) * 1.2);
        this.ctx.particles.emit({
          channel: 'soft',
          position: SCRATCH_POS,
          velocity: SCRATCH_VEL,
          color: Math.random() < 0.5 ? 0xfde047 : 0x6ee7b7,
          life: 0.45,
          size: 0.16,
        });
      }

      if (this.lightHandle) {
        this.ctx.lights.set(this.lightHandle, SCRATCH_POS, COLOR_LIGHT, 7 * this.radiusScale, 10, dt);
      }
      return;
    }

    const treeAge = t - this.travelTime;
    const dissolveStart = this.growTime + this.holdTime;
    const growth = THREE.MathUtils.clamp(treeAge / this.growTime, 0, 1);
    const dissolve =
      treeAge <= dissolveStart ? 0 : THREE.MathUtils.clamp((treeAge - dissolveStart) / this.fadeTime, 0, 1);
    const fade = 1 - dissolve;

    if (!this.landed) {
      this.landed = true;
      this.seedMesh.visible = false;
      this.groundMesh.visible = true;

      this.ctx.decals.spawnScorch(
        new THREE.Vector3(this.target.x, this.targetGroundY, this.target.z),
        zoneRadius * 0.95,
        0x22c55e,
        5.0,
        'rune'
      );

      this.ctx.particles.emitBurst('soft', new THREE.Vector3(this.target.x, this.targetGroundY + 0.6, this.target.z), 30, {
        color: 0xfde047,
        colorAlt: 0x4ade80,
        speedMin: 2.5,
        speedMax: 7.5,
        upBias: 0.75,
        spread: 1.0,
        lifeMin: 0.6,
        lifeMax: 1.3,
        sizeMin: 0.18,
        sizeMax: 0.36,
      });

      this.ctx.feedback.onShake(0.36, 0.32);
      this.ctx.feedback.onFlash(0x86efac, 0.24);
      this.ctx.feedback.onSfx?.('worldroot_bloom');

      // Initial bloom burst: damages enemies AND heals player/Relic
      this.ctx.emitHitZone({
        abilityId: 'worldroot_bloom',
        casterId: this.casterId,
        casterName: this.casterName,
        isLocal: this.isLocal,
        shape: 'sphere',
        center: new THREE.Vector3(this.target.x, this.targetGroundY + 1.0, this.target.z),
        radius: zoneRadius,
        damage: Math.round(spec.baseDamage * this.powerScale),
        isDot: false,
        color: spec.color,
        knockback: 4.5,
        healAmount: Math.round((spec.healAmount ?? 28) * this.powerScale),
      });
    }

    if (!this.fullBloomed && growth >= 0.82) {
      this.fullBloomed = true;
      this.bloomRingMesh.visible = true;
      this.bloomRingMesh.position.set(this.target.x, this.targetGroundY + 0.24, this.target.z);

      this.ctx.particles.emitBurst(
        'leaf',
        new THREE.Vector3(this.target.x, this.targetGroundY + treeHeight * 0.72, this.target.z),
        32,
        {
          color: 0x4ade80,
          colorAlt: 0xfde047,
          speedMin: 2.0,
          speedMax: 6.5,
          upBias: 0.5,
          spread: 1.0,
          lifeMin: 1.1,
          lifeMax: 2.0,
          sizeMin: 0.24,
          sizeMax: 0.44,
        }
      );
      this.ctx.feedback.onFlash(0xd9f99d, 0.16);
    }

    // Dissolve gracefully from crown -> wood -> roots
    const rootGrowth = THREE.MathUtils.clamp(growth * 1.65, 0, 1);
    const trunkGrowth = easeOutQuint(THREE.MathUtils.clamp((growth - 0.1) / 0.56, 0, 1));
    const crownGrowth = easeOutQuint(THREE.MathUtils.clamp((growth - 0.36) / 0.64, 0, 1));

    const crownFade = 1 - THREE.MathUtils.clamp(dissolve / 0.6, 0, 1);
    const woodFade = 1 - THREE.MathUtils.clamp((dissolve - 0.26) / 0.66, 0, 1);
    const rootFade = 1 - THREE.MathUtils.clamp((dissolve - 0.48) / 0.52, 0, 1);

    // Ground root-rune circle
    this.groundMesh.position.set(this.target.x, this.targetGroundY + 0.08, this.target.z);
    this.groundMesh.scale.setScalar(zoneRadius * rootGrowth);
    this.groundMat.uniforms.uTime.value = globalTime;
    this.groundMat.uniforms.uAge.value = treeAge;
    this.groundMat.uniforms.uOpacity.value = rootFade * 0.85;

    // Expanding full-bloom sanctuary ring
    if (this.fullBloomed) {
      const ringAge = treeAge - this.growTime * 0.82;
      const ringNorm = THREE.MathUtils.clamp(ringAge / 0.85, 0, 1);
      this.bloomRingMesh.visible = ringNorm < 1;
      if (this.bloomRingMesh.visible) {
        this.bloomRingMesh.scale.setScalar(zoneRadius * (0.3 + Math.pow(ringNorm, 0.6) * 1.05));
        this.bloomRingMat.opacity = Math.max(0, 1 - ringNorm) * 0.85;
      }
    }

    // 1. Fractal glowing roots hugging terrain height ctx.getGroundY(x, z)
    let rootIdx = 0;
    const rootScale = rootGrowth * rootFade;
    if (rootScale > 0.005) {
      for (let i = 0; i < MAX_ROOTS; i++) {
        const r = this.rootRecords[i];
        const maxReach = zoneRadius * 1.02 * r.reach;
        const curve = r.bend * 0.65;
        for (let step = 0; step < ROOT_STEPS; step++) {
          const a0 = (step / ROOT_STEPS) * rootGrowth;
          const a1 = ((step + 1) / ROOT_STEPS) * rootGrowth;
          const ang0 = r.angle + curve * a0 * a0;
          const ang1 = r.angle + curve * a1 * a1;
          const x0 = this.target.x + Math.cos(ang0) * maxReach * a0;
          const z0 = this.target.z + Math.sin(ang0) * maxReach * a0;
          const x1 = this.target.x + Math.cos(ang1) * maxReach * a1;
          const z1 = this.target.z + Math.sin(ang1) * maxReach * a1;
          const y0 = this.ctx.getGroundY(x0, z0) + 0.09 - a0 * 0.04;
          const y1 = this.ctx.getGroundY(x1, z1) + 0.09 - a1 * 0.04;
          START.set(x0, y0, z0);
          END.set(x1, y1, z1);
          const rad = 0.17 * this.radiusScale * (1 - a0 * 0.7) * rootFade;
          this.roots.setMatrixAt(rootIdx++, setSegmentMatrix(DUMMY, START, END, Math.max(0.01, rad)));
        }
      }
    }
    this.roots.count = rootIdx;
    this.roots.instanceMatrix.needsUpdate = true;

    // 2. Worldtree trunk + twisting branches
    let branchIdx = 0;
    if (trunkGrowth > 0.005 && woodFade > 0.005) {
      const trunkRadius = 0.62 * this.radiusScale * (0.35 + trunkGrowth * 0.65) * woodFade;
      START.set(this.target.x, this.targetGroundY - 0.2, this.target.z);
      END.set(this.target.x, this.targetGroundY + treeHeight * trunkGrowth, this.target.z);
      this.branches.setMatrixAt(branchIdx++, setSegmentMatrix(DUMMY, START, END, Math.max(0.02, trunkRadius)));

      for (let i = 0; i < MAX_BRANCHES; i++) {
        const b = this.branchRecords[i];
        const localGrow = THREE.MathUtils.clamp(crownGrowth * 1.35 - (i / MAX_BRANCHES) * 0.3, 0, 1);
        if (localGrow <= 0.01) continue;
        START.set(this.target.x, this.targetGroundY + treeHeight * b.height * trunkGrowth, this.target.z);
        this.computeBranchPoint(b, localGrow, treeHeight, branchSpread, END);
        const rad = 0.52 * this.radiusScale * (0.14 + 0.26 * (1 - b.height)) * woodFade;
        this.branches.setMatrixAt(branchIdx++, setSegmentMatrix(DUMMY, START, END, Math.max(0.01, rad)));
      }
    }
    this.branches.count = branchIdx;
    this.branches.instanceMatrix.needsUpdate = true;

    // 3. Translucent glowing emerald-gold canopy leaves
    if (crownGrowth > 0.01 && crownFade > 0.01) {
      this.leaves.count = MAX_LEAVES;
      for (let i = 0; i < MAX_LEAVES; i++) {
        const l = this.leafRecords[i];
        const b = this.branchRecords[l.branch];
        this.computeBranchPoint(b, l.along * crownGrowth, treeHeight, branchSpread, SCRATCH_POS);
        SCRATCH_POS.x += Math.cos(l.angle) * branchSpread * 0.22;
        SCRATCH_POS.z += Math.sin(l.angle) * branchSpread * 0.22;
        SCRATCH_POS.y += l.lift * this.radiusScale + dissolve * 1.4;
        DUMMY.position.copy(SCRATCH_POS);
        DUMMY.rotation.set(l.angle, l.angle * 0.7 + t * 0.4, l.angle * 1.3);
        const sz = 0.78 * this.radiusScale * l.size * crownGrowth * crownFade;
        DUMMY.scale.set(sz * 0.65, sz * 1.1, sz * 0.35);
        DUMMY.updateMatrix();
        this.leaves.setMatrixAt(i, DUMMY.matrix);
      }
      this.leaves.instanceMatrix.needsUpdate = true;
    } else {
      this.leaves.count = 0;
    }

    // Update shader uniforms
    this.woodMat.uniforms.uTime.value = globalTime;
    this.woodMat.uniforms.uAge.value = treeAge;
    this.woodMat.uniforms.uOpacity.value = woodFade;

    this.rootMat.uniforms.uTime.value = globalTime;
    this.rootMat.uniforms.uAge.value = treeAge;
    this.rootMat.uniforms.uOpacity.value = rootFade;

    this.leafMat.uniforms.uTime.value = globalTime;
    this.leafMat.uniforms.uOpacity.value = crownFade * 0.92;

    // Sanctuary periodic nature damage + healing ticks while tree stands
    if (dissolve < 0.25) {
      this.tickTimer -= dt;
      if (this.tickTimer <= 0) {
        this.tickTimer = 0.55;
        this.ctx.emitHitZone({
          abilityId: 'worldroot_bloom',
          casterId: this.casterId,
          casterName: this.casterName,
          isLocal: this.isLocal,
          shape: 'sphere',
          center: new THREE.Vector3(this.target.x, this.targetGroundY + 1.0, this.target.z),
          radius: zoneRadius,
          damage: Math.round((spec.dotDamage ?? 12) * this.powerScale),
          isDot: true,
          color: '#4ade80',
          healAmount: Math.round((spec.healAmount ?? 28) * 0.35 * this.powerScale),
        });
      }
    }

    // Floating luminous leaves & golden pollen/seeds
    this.emitCanopyParticles(dt, treeHeight, branchSpread, fade * (0.35 + growth), dissolve);

    if (this.lightHandle) {
      SCRATCH_POS.set(this.target.x, this.targetGroundY + treeHeight * 0.52, this.target.z);
      this.ctx.lights.set(
        this.lightHandle,
        SCRATCH_POS,
        COLOR_LIGHT,
        (13.5 * (0.4 + growth * 0.6) * fade) * this.radiusScale,
        18 * this.radiusScale,
        dt
      );
    }
  }

  private computeBranchPoint(
    b: BranchRecord,
    along: number,
    treeHeight: number,
    branchSpread: number,
    out: THREE.Vector3
  ): THREE.Vector3 {
    const baseY = this.targetGroundY + treeHeight * b.height;
    const rad = branchSpread * b.length * along;
    const ang = b.angle + b.twist * 0.45 * along;
    return out.set(
      this.target.x + Math.cos(ang) * rad,
      baseY + treeHeight * b.lift * along * (1 - along * 0.32),
      this.target.z + Math.sin(ang) * rad
    );
  }

  private emitCanopyParticles(
    dt: number,
    treeHeight: number,
    branchSpread: number,
    scale: number,
    dissolve: number
  ): void {
    if (scale <= 0.04) return;

    this.pollenAcc += dt * (42 + dissolve * 38) * scale;
    const pollen = Math.floor(this.pollenAcc);
    this.pollenAcc -= pollen;
    for (let i = 0; i < pollen; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * branchSpread * 1.05;
      SCRATCH_POS.set(
        this.target.x + Math.cos(a) * r,
        this.targetGroundY + treeHeight * (0.4 + Math.random() * 0.55),
        this.target.z + Math.sin(a) * r
      );
      SCRATCH_VEL.set(
        (Math.random() - 0.5) * 1.4,
        0.55 + dissolve * 1.8 + Math.random() * 0.9,
        (Math.random() - 0.5) * 1.4
      );
      this.ctx.particles.emit({
        channel: 'soft',
        position: SCRATCH_POS,
        velocity: SCRATCH_VEL,
        color: Math.random() < 0.45 ? 0xfde047 : 0x6ee7b7,
        life: 0.9 + Math.random() * 0.9,
        size: 0.14 + Math.random() * 0.14,
      });
    }

    this.leafPartAcc += dt * (22 + dissolve * 46) * scale;
    const leafCount = Math.floor(this.leafPartAcc);
    this.leafPartAcc -= leafCount;
    for (let i = 0; i < leafCount; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * branchSpread * 0.98;
      SCRATCH_POS.set(
        this.target.x + Math.cos(a) * r,
        this.targetGroundY + treeHeight * (0.5 + Math.random() * 0.45),
        this.target.z + Math.sin(a) * r
      );
      SCRATCH_VEL.set(
        (Math.random() - 0.5) * 2.2,
        dissolve > 0.1 ? 0.9 + Math.random() * 1.4 : -0.35 + Math.random() * 0.7,
        (Math.random() - 0.5) * 2.2
      );
      this.ctx.particles.emit({
        channel: 'leaf',
        position: SCRATCH_POS,
        velocity: SCRATCH_VEL,
        color: Math.random() < 0.35 ? 0xfde047 : 0x22c55e,
        life: 1.1 + Math.random() * 1.1,
        size: 0.22 + Math.random() * 0.18,
        spin: (Math.random() - 0.5) * 4.5,
      });
    }
  }

  protected onStop(): void {
    this.seedMesh.visible = false;
    this.groundMesh.visible = false;
    this.bloomRingMesh.visible = false;
    this.roots.count = 0;
    this.branches.count = 0;
    this.leaves.count = 0;
    this.ctx.lights.release(this.lightHandle);
    this.lightHandle = null;
  }
}
