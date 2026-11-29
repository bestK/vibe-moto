import * as THREE from 'three';
import { AbilityBase } from './AbilityBase';
import { ABILITY_BY_ID } from './AbilitySpecs';
import type { AbilityCastParams } from '../types';
import type { PooledLightHandle, VfxCoreContext } from '../core/VfxContext';
import { commonGLSL, noiseGLSL } from '../shaders/glslLib';

const MAX_SHARDS = 44;

const DUMMY = new THREE.Object3D();
const SCRATCH_POS = new THREE.Vector3();
const SCRATCH_VEL = new THREE.Vector3();
const SCRATCH_SIDE = new THREE.Vector3();
const SCRATCH_MID = new THREE.Vector3();
const SCRATCH_END = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

interface ShardRecord {
  along: number;
  side: number;
  height: number;
  spin: number;
  sizeMul: number;
}

const COLOR_CORE = new THREE.Color(0x04010c);
const COLOR_INNER = new THREE.Color(0xb772ff);
const COLOR_EDGE = new THREE.Color(0x55efff);
const COLOR_SHARD = new THREE.Color(0xd8b8ff);
const COLOR_MIST = new THREE.Color(0x321451);
const COLOR_LIGHT = new THREE.Color(0x9b5cff);

function createRiftSeamMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
    toneMapped: false,
    uniforms: {
      uTime: { value: 0 },
      uAge: { value: 0 },
      uProgress: { value: 0 },
      uOpacity: { value: 1 },
      uZip: { value: 0 },
      uSeed: { value: 1 },
      uColorCore: { value: COLOR_CORE.clone() },
      uColorInner: { value: COLOR_INNER.clone() },
      uColorEdge: { value: COLOR_EDGE.clone() },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uProgress;
      varying vec2 vUv;
      varying vec3 vLocal;

      void main() {
        vUv = uv;
        vec3 pos = position;
        float sway = sin(pos.x * 7.5 + uTime * 3.1) * 0.18 * (0.25 + uv.y * 0.75);
        pos.z += sway * uProgress;
        vLocal = pos;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uAge;
      uniform float uProgress;
      uniform float uOpacity;
      uniform float uZip;
      uniform float uSeed;
      uniform vec3 uColorCore;
      uniform vec3 uColorInner;
      uniform vec3 uColorEdge;
      varying vec2 vUv;
      varying vec3 vLocal;
      ${noiseGLSL}
      ${commonGLSL}

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float warp = fbm3(vec3(vUv.x * 4.5, vUv.y * 2.2, uTime * 0.65 + uSeed)) * 0.22;
        float tearDist = abs(p.y + warp);

        // Taper seam sharply toward both tips + zip shut from ends toward center
        float endTaper = smoothstep(0.0, 0.14, vUv.x) * smoothstep(0.0, 0.14, 1.0 - vUv.x);
        float zipSpan = max(0.02, 1.0 - uZip * 0.96);
        float zipMask = 1.0 - smoothstep(zipSpan - 0.12, zipSpan, abs(p.x));

        float halfWidth = (0.58 * uProgress + 0.04) * (0.45 + 0.55 * endTaper) * (1.0 - uZip * 0.55);
        float coreMask = smoothstep(halfWidth, halfWidth * 0.22, tearDist);
        float rimBand = exp(-18.0 * abs(tearDist - halfWidth * 0.68));
        float outerGlow = exp(-6.5 * max(0.0, tearDist - halfWidth * 0.52));

        float veins = ridged(vec3(vUv.x * 9.0, vUv.y * 5.0 - uTime * 1.4, uSeed));
        float starSpeck = step(0.86, snoise01(vec3(vUv * vec2(26.0, 12.0), uTime * 0.5 + uSeed)));

        // Pitch-black void center framed by electric violet and cyan FBM rim
        vec3 voidInterior = mix(uColorCore, uColorInner * 0.35, pow(veins, 3.0) * 0.55);
        voidInterior += uColorEdge * starSpeck * 1.35 * coreMask;
        vec3 rimColor = mix(uColorInner, uColorEdge, smoothstep(0.25, 0.85, veins));
        vec3 col = mix(rimColor * outerGlow * 1.45, voidInterior, coreMask);
        col += rimColor * rimBand * (2.6 + uZip * 2.2);

        float alpha = max(coreMask * 0.96, max(rimBand * 0.95, outerGlow * 0.65));
        alpha *= endTaper * zipMask * uOpacity;
        if (alpha < 0.008) discard;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
      }
    `,
  });
}

function createFaultGroundMaterial(): THREE.ShaderMaterial {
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
      uColorEdge: { value: COLOR_EDGE.clone() },
      uColorInner: { value: COLOR_INNER.clone() },
      uColorCore: { value: COLOR_CORE.clone() },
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
      uniform vec3 uColorEdge;
      uniform vec3 uColorInner;
      uniform vec3 uColorCore;
      varying vec2 vUv;
      ${noiseGLSL}

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float jag = fbm3(vec3(vUv.y * 8.0, uSeed, uTime * 0.45)) * 0.24;
        float dist = abs(p.x + jag);
        float crack = exp(-16.0 * dist);
        float glow = exp(-4.8 * dist);
        float branchNoise = ridged(vec3(p.x * 5.0, vUv.y * 10.0 - uTime * 1.8, uSeed));
        float endFade = smoothstep(0.0, 0.12, vUv.y) * smoothstep(0.0, 0.12, 1.0 - vUv.y);
        float pulse = 0.78 + 0.22 * sin(uAge * 9.0 - vUv.y * 12.0);

        vec3 col = mix(uColorInner, uColorEdge, crack * 0.8 + branchNoise * 0.35);
        col *= (crack * 2.1 + glow * branchNoise * 0.85) * pulse;
        float alpha = (crack * 0.9 + glow * 0.45 * branchNoise) * endFade * uOpacity;
        if (alpha < 0.008) discard;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
      }
    `,
  });
}

function createBurstShellMaterial(): THREE.ShaderMaterial {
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
      uColorA: { value: COLOR_EDGE.clone() },
      uColorB: { value: COLOR_INNER.clone() },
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
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      varying vec3 vLocal;
      ${noiseGLSL}
      ${commonGLSL}

      void main() {
        float rim = fresnelTerm(vViewDir, vNormalW, 2.2, 1.35);
        float n = ridged(vLocal * 3.2 + vec3(0.0, uTime * 2.4, 0.0));
        vec3 col = mix(uColorB, uColorA, rim * 0.75 + n * 0.35) * (1.2 + rim * 1.4);
        float alpha = clamp((rim * 0.85 + n * 0.25) * uOpacity, 0.0, 1.0);
        if (alpha < 0.008) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

export class RiftSeverAbility extends AbilityBase {
  private readonly riftMat: THREE.ShaderMaterial;
  private readonly riftMesh: THREE.Mesh;
  private readonly groundMat: THREE.ShaderMaterial;
  private readonly groundMesh: THREE.Mesh;
  private readonly bladeGroup: THREE.Group;
  private readonly bladeCoreMat: THREE.MeshBasicMaterial;
  private readonly bladeArcMat: THREE.MeshBasicMaterial;
  private readonly burstMat: THREE.ShaderMaterial;
  private readonly burstMesh: THREE.Mesh;
  private readonly shardMat: THREE.MeshBasicMaterial;
  private readonly shards: THREE.InstancedMesh;
  private readonly records: ShardRecord[];

  private lightHandle: PooledLightHandle | null = null;
  private slashHitFired = false;
  private zipBurstFired = false;
  private dotTimer = 0;
  private particleAcc = 0;
  private mistAcc = 0;
  private openTime = 0.34;
  private holdEnd = 1.68;
  private zipStart = 1.68;
  private zipTime = 0.22;
  private startGroundY = 0;
  private endGroundY = 0;
  private midGroundY = 0;

  constructor(ctx: VfxCoreContext) {
    super('rift_sever', ctx);
    this.duration = 2.35;

    this.records = Array.from({ length: MAX_SHARDS }, () => ({
      along: 0,
      side: 0,
      height: 0,
      spin: 0,
      sizeMul: 1,
    }));

    this.riftMat = createRiftSeamMaterial();
    this.riftMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, 48, 12), this.riftMat);
    this.riftMesh.renderOrder = 11;
    this.riftMesh.frustumCulled = false;

    this.groundMat = createFaultGroundMaterial();
    const groundGeo = new THREE.PlaneGeometry(1, 1, 8, 28);
    groundGeo.rotateX(-Math.PI / 2);
    this.groundMesh = new THREE.Mesh(groundGeo, this.groundMat);
    this.groundMesh.renderOrder = 7;
    this.groundMesh.frustumCulled = false;

    this.bladeGroup = new THREE.Group();
    this.bladeCoreMat = new THREE.MeshBasicMaterial({
      color: 0xe9d5ff,
      transparent: true,
      opacity: 1,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const bladeCore = new THREE.Mesh(new THREE.OctahedronGeometry(0.65, 1), this.bladeCoreMat);
    bladeCore.scale.set(0.32, 2.2, 0.85);
    bladeCore.renderOrder = 14;

    this.bladeArcMat = new THREE.MeshBasicMaterial({
      color: 0x55efff,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    const bladeArc = new THREE.Mesh(
      new THREE.RingGeometry(0.9, 2.1, 24, 1, -Math.PI * 0.42, Math.PI * 0.84),
      this.bladeArcMat
    );
    bladeArc.rotation.y = Math.PI * 0.5;
    bladeArc.renderOrder = 13;
    this.bladeGroup.add(bladeCore, bladeArc);

    this.burstMat = createBurstShellMaterial();
    this.burstMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), this.burstMat);
    this.burstMesh.renderOrder = 12;
    this.burstMesh.visible = false;

    this.shardMat = new THREE.MeshBasicMaterial({
      color: COLOR_SHARD.clone(),
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.shards = new THREE.InstancedMesh(new THREE.TetrahedronGeometry(0.22, 0), this.shardMat, MAX_SHARDS);
    this.shards.frustumCulled = false;
    this.shards.renderOrder = 12;
    this.shards.count = 0;

    this.group.add(this.groundMesh, this.riftMesh, this.bladeGroup, this.shards, this.burstMesh);
  }

  protected onCast(_params: AbilityCastParams): void {
    this.duration = 2.35;
    this.openTime = 0.34;
    this.holdEnd = 1.68;
    this.zipStart = 1.68;
    this.zipTime = 0.24;
    this.slashHitFired = false;
    this.zipBurstFired = false;
    this.dotTimer = 0.24;
    this.particleAcc = 0;
    this.mistAcc = 0;

    this.startGroundY = this.ctx.getGroundY(this.origin.x, this.origin.z);
    this.endGroundY = this.ctx.getGroundY(this.target.x, this.target.z);
    SCRATCH_MID.copy(this.origin).addScaledVector(this.dir, this.distance * 0.5);
    this.midGroundY = this.ctx.getGroundY(SCRATCH_MID.x, SCRATCH_MID.z);

    let s = this.seed * 13.7 + 1.3;
    const rand = (): number => {
      s = Math.sin(s * 91.3458) * 47453.5453;
      return s - Math.floor(s);
    };
    for (let i = 0; i < MAX_SHARDS; i++) {
      const r = this.records[i];
      r.along = rand();
      r.side = (rand() - 0.5) * 2;
      r.height = rand();
      r.spin = rand() * Math.PI * 2;
      r.sizeMul = 0.5 + rand() * 0.95;
    }

    this.riftMat.uniforms.uSeed.value = this.seed % 100;
    this.groundMat.uniforms.uSeed.value = (this.seed * 1.7) % 100;

    this.riftMesh.visible = true;
    this.groundMesh.visible = true;
    this.bladeGroup.visible = true;
    this.burstMesh.visible = false;
    this.shards.count = MAX_SHARDS;

    if (this.lightHandle) this.ctx.lights.release(this.lightHandle);
    this.lightHandle = this.ctx.lights.acquire();

    // Ground void crack decal near midpoint and far impact
    const decalMid = SCRATCH_MID.clone();
    decalMid.y = this.midGroundY;
    this.ctx.decals.spawnScorch(decalMid, Math.max(3.4, this.distance * 0.28) * this.radiusScale, 0x7c3aed, 3.8, 'void');

    this.ctx.feedback.onShake(0.28, 0.22);
    this.ctx.feedback.onChromaticPulse(0.32);
    this.ctx.feedback.onSfx?.('rift_sever');

    this.syncVisuals(0, 0);
  }

  protected onUpdate(dt: number, globalTime: number): void {
    const t = this.elapsed;
    const spec = ABILITY_BY_ID.rift_sever;
    const effRadius = spec.radius * this.radiusScale;

    this.syncVisuals(dt, globalTime);

    // Phase 1: Initial slash damage once blade sweeps past halfway
    if (!this.slashHitFired && t >= this.openTime * 0.55) {
      this.slashHitFired = true;
      SCRATCH_END.copy(this.target);
      SCRATCH_END.y = this.endGroundY + 1.0;
      SCRATCH_POS.copy(this.origin);
      SCRATCH_POS.y = this.startGroundY + 1.0;
      this.ctx.emitHitZone({
        abilityId: 'rift_sever',
        casterId: this.casterId,
        casterName: this.casterName,
        isLocal: this.isLocal,
        shape: 'line',
        center: SCRATCH_POS.clone(),
        end: SCRATCH_END.clone(),
        radius: effRadius,
        damage: Math.round(spec.baseDamage * 0.45 * this.powerScale),
        isDot: false,
        color: spec.color,
        pullStrength: (spec.pullStrength ?? 10) * this.radiusScale,
      });
    }

    // Phase 2: Periodic inward-pull void ticks while seam stays open
    if (t >= this.openTime && t < this.zipStart) {
      this.dotTimer -= dt;
      if (this.dotTimer <= 0) {
        this.dotTimer = 0.28;
        SCRATCH_POS.copy(this.origin);
        SCRATCH_POS.y = this.startGroundY + 1.0;
        SCRATCH_END.copy(this.target);
        SCRATCH_END.y = this.endGroundY + 1.0;
        this.ctx.emitHitZone({
          abilityId: 'rift_sever',
          casterId: this.casterId,
          casterName: this.casterName,
          isLocal: this.isLocal,
          shape: 'line',
          center: SCRATCH_POS.clone(),
          end: SCRATCH_END.clone(),
          radius: effRadius * 1.15,
          damage: Math.round((spec.dotDamage ?? 14) * this.powerScale),
          isDot: true,
          color: spec.color,
          pullStrength: (spec.pullStrength ?? 10) * 1.25,
        });
      }
    }

    // Phase 3: Seam zips shut -> burst damage + shockwave + chromatic pulse
    if (!this.zipBurstFired && t >= this.zipStart + this.zipTime * 0.65) {
      this.zipBurstFired = true;
      SCRATCH_MID.copy(this.origin).addScaledVector(this.dir, this.distance * 0.5);
      SCRATCH_MID.y = this.midGroundY + 1.6;

      this.burstMesh.visible = true;
      this.burstMesh.position.copy(SCRATCH_MID);

      this.ctx.particles.emitBurst('spark', SCRATCH_MID, 38, {
        color: 0x55efff,
        colorAlt: 0xb772ff,
        speedMin: 6,
        speedMax: 16,
        upBias: 0.35,
        spread: 1,
        lifeMin: 0.35,
        lifeMax: 0.85,
        sizeMin: 0.12,
        sizeMax: 0.26,
      });
      this.ctx.particles.emitBurst('ring', SCRATCH_MID, 3, {
        color: 0x55efff,
        colorAlt: 0xa855f7,
        speedMin: 0.4,
        speedMax: 1.2,
        upBias: 0.1,
        spread: 0.2,
        lifeMin: 0.45,
        lifeMax: 0.65,
        sizeMin: 3.5 * this.radiusScale,
        sizeMax: 6.2 * this.radiusScale,
      });

      this.ctx.feedback.onShake(0.58, 0.38);
      this.ctx.feedback.onFlash(0xa855f7, 0.34);
      this.ctx.feedback.onChromaticPulse(0.7);
      this.ctx.feedback.onSfx?.('rift_burst');

      SCRATCH_POS.copy(this.origin);
      SCRATCH_POS.y = this.startGroundY + 1.0;
      SCRATCH_END.copy(this.target);
      SCRATCH_END.y = this.endGroundY + 1.0;
      this.ctx.emitHitZone({
        abilityId: 'rift_sever',
        casterId: this.casterId,
        casterName: this.casterName,
        isLocal: this.isLocal,
        shape: 'line',
        center: SCRATCH_POS.clone(),
        end: SCRATCH_END.clone(),
        radius: effRadius * 1.2,
        damage: Math.round(spec.baseDamage * 0.85 * this.powerScale),
        isDot: false,
        color: '#55efff',
        pullStrength: (spec.pullStrength ?? 10) * 0.8,
        knockback: 5,
      });
    }

    this.emitAmbientParticles(dt);
  }

  private syncVisuals(dt: number, globalTime: number): void {
    const t = this.elapsed;
    const slashProgress = Math.min(1, t / this.openTime);
    const zipProgress = t <= this.zipStart ? 0 : Math.min(1, (t - this.zipStart) / this.zipTime);
    const fadeStart = this.zipStart + this.zipTime * 0.5;
    const fade = t <= fadeStart ? 1 : Math.max(0, 1 - (t - fadeStart) / Math.max(0.05, this.duration - fadeStart));

    const open = slashProgress * (1 - zipProgress * 0.72);
    const length = Math.max(0.5, this.distance * slashProgress);
    const height = 4.2 * this.radiusScale * Math.max(0.08, open);

    const heading = Math.atan2(this.dir.x, this.dir.z);
    const slope = Math.atan2(this.endGroundY - this.startGroundY, Math.max(0.5, this.distance));
    SCRATCH_SIDE.crossVectors(UP, this.dir).normalize();

    // Vertical void seam plane along the cast line
    SCRATCH_MID.copy(this.origin).addScaledVector(this.dir, length * 0.5);
    const midBaseY = THREE.MathUtils.lerp(this.startGroundY, this.endGroundY, slashProgress * 0.5);
    this.riftMesh.position.set(SCRATCH_MID.x, midBaseY + height * 0.5 + 0.1, SCRATCH_MID.z);
    this.riftMesh.rotation.set(0, heading - Math.PI * 0.5, slope);
    this.riftMesh.scale.set(length, height, 1);

    const ru = this.riftMat.uniforms;
    ru.uTime.value = globalTime;
    ru.uAge.value = t;
    ru.uProgress.value = open;
    ru.uZip.value = zipProgress;
    ru.uOpacity.value = fade;

    // Ground void fault crack along terrain
    this.groundMesh.position.set(SCRATCH_MID.x, midBaseY + 0.08, SCRATCH_MID.z);
    this.groundMesh.rotation.order = 'YXZ';
    this.groundMesh.rotation.set(-slope, heading, 0);
    this.groundMesh.scale.set(2.4 * this.radiusScale, 1, length * 1.04);

    const gu = this.groundMat.uniforms;
    gu.uTime.value = globalTime;
    gu.uAge.value = t;
    gu.uOpacity.value = fade * 0.92;

    // Sweeping space-blade arc during open phase
    const bladeActive = t < this.openTime * 1.08;
    this.bladeGroup.visible = bladeActive;
    if (bladeActive) {
      const bt = Math.min(1, t / this.openTime);
      SCRATCH_POS.copy(this.origin).addScaledVector(this.dir, this.distance * bt);
      const bladeGroundY = this.ctx.getGroundY(SCRATCH_POS.x, SCRATCH_POS.z);
      this.bladeGroup.position.set(SCRATCH_POS.x, bladeGroundY + 1.85 * this.radiusScale, SCRATCH_POS.z);
      this.bladeGroup.rotation.set(0.18, heading, Math.sin(bt * Math.PI) * 0.65);
      const bladeScale = (0.75 + Math.sin(bt * Math.PI) * 0.65) * this.radiusScale;
      this.bladeGroup.scale.setScalar(bladeScale);
      const bladeFade = 1 - Math.max(0, (t - this.openTime * 0.85) / (this.openTime * 0.25));
      this.bladeCoreMat.opacity = bladeFade;
      this.bladeArcMat.opacity = bladeFade * 0.92;
    }

    // Implosion shockwave sphere after zip-shut
    if (this.zipBurstFired) {
      const bt = Math.min(1, (t - (this.zipStart + this.zipTime * 0.65)) / 0.45);
      this.burstMesh.visible = bt < 1;
      const bScale = (0.4 + Math.pow(bt, 0.55) * 4.8) * this.radiusScale;
      this.burstMesh.scale.set(bScale, bScale * 0.62, bScale);
      this.burstMat.uniforms.uTime.value = globalTime;
      this.burstMat.uniforms.uOpacity.value = Math.max(0, (1 - bt) * 0.85);
    }

    // Orbiting / inward-pulled glowing void debris shards
    this.shardMat.opacity = fade * 0.9;
    const pullFactor = 1.0 - Math.min(0.88, open * 0.65 + zipProgress * 0.35);
    for (let i = 0; i < MAX_SHARDS; i++) {
      const r = this.records[i];
      if (r.along > slashProgress) {
        DUMMY.scale.setScalar(0.0001);
        DUMMY.updateMatrix();
        this.shards.setMatrixAt(i, DUMMY.matrix);
        continue;
      }
      SCRATCH_POS.copy(this.origin)
        .addScaledVector(this.dir, r.along * this.distance)
        .addScaledVector(SCRATCH_SIDE, r.side * 2.1 * this.radiusScale * pullFactor);
      const baseY = THREE.MathUtils.lerp(this.startGroundY, this.endGroundY, r.along);
      SCRATCH_POS.y = baseY + 0.28 + r.height * 3.8 * this.radiusScale * Math.max(0.2, open);

      DUMMY.position.copy(SCRATCH_POS);
      DUMMY.rotation.set(r.spin + t * 4.8, r.spin * 1.7 + t * 2.4, t * 3.6);
      const sz = r.sizeMul * fade * (0.65 + 0.35 * open);
      DUMMY.scale.set(sz * 0.42, sz * 1.9, sz * 0.65);
      DUMMY.updateMatrix();
      this.shards.setMatrixAt(i, DUMMY.matrix);
    }
    this.shards.instanceMatrix.needsUpdate = true;

    // Pooled dynamic violet light
    if (this.lightHandle) {
      const burstBoost = this.zipBurstFired ? Math.max(0, 1 - (t - (this.zipStart + this.zipTime * 0.65)) / 0.4) * 10 : 0;
      SCRATCH_MID.copy(this.origin).addScaledVector(this.dir, length * 0.5);
      SCRATCH_MID.y = this.midGroundY + 2.2;
      this.ctx.lights.set(
        this.lightHandle,
        SCRATCH_MID,
        COLOR_LIGHT,
        (9.5 * fade + burstBoost) * this.radiusScale,
        14 * this.radiusScale,
        Math.max(dt, 0.016)
      );
    }
  }

  private emitAmbientParticles(dt: number): void {
    const t = this.elapsed;
    const fade = t <= this.zipStart ? 1 : Math.max(0, 1 - (t - this.zipStart) / Math.max(0.05, this.duration - this.zipStart));
    if (fade <= 0.05) return;

    SCRATCH_SIDE.crossVectors(UP, this.dir).normalize();

    // Inward-pulled glowing void motes (sparks streaking toward the seam)
    this.particleAcc += dt * 52 * fade;
    const moteCount = Math.floor(this.particleAcc);
    this.particleAcc -= moteCount;
    for (let i = 0; i < moteCount; i++) {
      const along = Math.random() * Math.min(1, t / this.openTime);
      const sideSign = Math.random() < 0.5 ? -1 : 1;
      const sideDist = (1.6 + Math.random() * 2.6) * this.radiusScale;
      const baseY = THREE.MathUtils.lerp(this.startGroundY, this.endGroundY, along);
      const targetH = baseY + 0.5 + Math.random() * 3.2 * this.radiusScale;

      SCRATCH_POS.copy(this.origin)
        .addScaledVector(this.dir, along * this.distance)
        .addScaledVector(SCRATCH_SIDE, sideSign * sideDist);
      SCRATCH_POS.y = targetH + (Math.random() - 0.5) * 1.4;

      SCRATCH_VEL.copy(SCRATCH_SIDE).multiplyScalar(-sideSign * (3.8 + Math.random() * 4.2));
      SCRATCH_VEL.y = (targetH - SCRATCH_POS.y) * 1.4;

      this.ctx.particles.emit({
        channel: 'spark',
        position: SCRATCH_POS,
        velocity: SCRATCH_VEL,
        color: Math.random() < 0.45 ? 0x55efff : 0xb772ff,
        life: 0.35 + Math.random() * 0.35,
        size: 0.09 + Math.random() * 0.09,
      });
    }

    // Ground void mist
    this.mistAcc += dt * 18 * fade;
    const mistCount = Math.floor(this.mistAcc);
    this.mistAcc -= mistCount;
    for (let i = 0; i < mistCount; i++) {
      const along = Math.random();
      const baseY = THREE.MathUtils.lerp(this.startGroundY, this.endGroundY, along);
      SCRATCH_POS.copy(this.origin)
        .addScaledVector(this.dir, along * this.distance)
        .addScaledVector(SCRATCH_SIDE, (Math.random() - 0.5) * 1.6 * this.radiusScale);
      SCRATCH_POS.y = baseY + 0.25;
      SCRATCH_VEL.set((Math.random() - 0.5) * 0.8, 0.7 + Math.random() * 0.8, (Math.random() - 0.5) * 0.8);
      this.ctx.particles.emit({
        channel: 'smoke',
        position: SCRATCH_POS,
        velocity: SCRATCH_VEL,
        color: COLOR_MIST,
        life: 0.75 + Math.random() * 0.55,
        size: 0.55 + Math.random() * 0.45,
        spin: (Math.random() - 0.5) * 1.5,
      });
    }
  }

  protected onStop(): void {
    this.riftMesh.visible = false;
    this.groundMesh.visible = false;
    this.bladeGroup.visible = false;
    this.burstMesh.visible = false;
    this.shards.count = 0;
    this.ctx.lights.release(this.lightHandle);
    this.lightHandle = null;
  }
}
