import * as THREE from 'three';
import { AbilityBase } from './AbilityBase';
import { ABILITY_BY_ID } from './AbilitySpecs';
import type { AbilityCastParams } from '../types';
import type { PooledLightHandle, VfxCoreContext } from '../core/VfxContext';
import { commonGLSL, noiseGLSL } from '../shaders/glslLib';

const SCRATCH_POS = new THREE.Vector3();
const SCRATCH_VEL = new THREE.Vector3();
const SCRATCH_SIDE = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

const COLOR_CORE = new THREE.Color(0xfffbe8);
const COLOR_WING = new THREE.Color(0xffbe31);
const COLOR_EDGE = new THREE.Color(0xff4b16);
const COLOR_TAIL = new THREE.Color(0xb90d09);
const COLOR_SMOKE = new THREE.Color(0x42120b);
const COLOR_LIGHT = new THREE.Color(0xffa726);

function createWingGeometry(side: number): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  const points: [number, number, number][] = [
    [0, 0, 0.36],
    [0.22 * side, 0.04, 0.56],
    [0.64 * side, 0.06, 0.28],
    [1.05 * side, 0.02, -0.06],
    [0.82 * side, -0.02, -0.44],
    [0.44 * side, -0.03, -0.62],
    [0.14 * side, -0.01, -0.42],
    [0.0, 0, -0.22],
  ];
  const positions: number[] = [];
  const uvs: number[] = [];
  for (const [x, y, z] of points) {
    positions.push(x, y, z);
    uvs.push(Math.min(1, Math.abs(x)), (z + 0.64) / 1.22);
  }
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex([
    0, 1, 2,
    0, 2, 6,
    0, 6, 7,
    2, 3, 4,
    2, 4, 5,
    2, 5, 6,
  ]);
  geometry.computeVertexNormals();
  return geometry;
}

function createFirebirdMaterial(isTail: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    uniforms: {
      uTime: { value: 0 },
      uAge: { value: 0 },
      uOpacity: { value: 1 },
      uIntensity: { value: 1.3 },
      uFlap: { value: 0.55 },
      uSeed: { value: 1 },
      uIsTail: { value: isTail ? 1.0 : 0.0 },
      uColorA: { value: COLOR_CORE.clone() },
      uColorB: { value: (isTail ? COLOR_EDGE : COLOR_WING).clone() },
      uColorC: { value: (isTail ? COLOR_TAIL : COLOR_EDGE).clone() },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uAge;
      uniform float uFlap;
      uniform float uIsTail;
      varying vec2 vUv;
      varying vec3 vLocal;
      varying vec3 vNormalW;
      varying vec3 vViewDir;

      void main() {
        vUv = uv;
        vec3 pos = position;
        if (uIsTail < 0.5) {
          float wingFactor = smoothstep(0.12, 1.0, abs(pos.x));
          pos.y += sin(uAge * 10.5 - abs(pos.x) * 2.2) * uFlap * 0.42 * wingFactor;
          pos.z += cos(uAge * 10.5 - abs(pos.x) * 1.8) * 0.08 * wingFactor;
        } else {
          float along = clamp(-pos.y, 0.0, 1.0);
          pos.x += sin(uAge * 11.0 - along * 5.2) * 0.24 * along;
          pos.z += cos(uAge * 9.0 - along * 4.5) * 0.16 * along;
        }
        vLocal = pos;
        vec4 world = modelMatrix * vec4(pos, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewDir = cameraPosition - world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOpacity;
      uniform float uIntensity;
      uniform float uSeed;
      uniform float uIsTail;
      uniform vec3 uColorA;
      uniform vec3 uColorB;
      uniform vec3 uColorC;
      varying vec2 vUv;
      varying vec3 vLocal;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      ${noiseGLSL}
      ${commonGLSL}

      void main() {
        float n = ridged(vLocal * vec3(1.5, 2.2, 1.8) + vec3(0.0, -uTime * 3.4, uSeed));
        float rim = fresnelTerm(vViewDir, vNormalW, 2.0, 1.0);
        vec3 col = mix(uColorC, uColorB, smoothstep(0.12, 0.85, n));
        col = mix(col, uColorA, pow(clamp(n, 0.0, 1.0), 2.6) + rim * 0.55);

        float alpha = smoothstep(-0.1, 0.35, n) * (0.72 + rim * 0.28);
        if (uIsTail > 0.5) {
          float edgeX = smoothstep(0.0, 0.24, vUv.x) * smoothstep(0.0, 0.24, 1.0 - vUv.x);
          float tailFade = smoothstep(0.0, 0.28, vUv.y) * smoothstep(0.0, 0.16, 1.0 - vUv.y);
          alpha *= edgeX * tailFade;
        }
        alpha *= uOpacity;
        if (alpha < 0.008) discard;
        gl_FragColor = vec4(col * uIntensity, clamp(alpha, 0.0, 1.0));
      }
    `,
  });
}

function createSunWheelMaterial(): THREE.ShaderMaterial {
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
      uOpacity: { value: 0 },
      uSeed: { value: 1 },
      uColorCore: { value: COLOR_CORE.clone() },
      uColorWing: { value: COLOR_WING.clone() },
      uColorEdge: { value: COLOR_EDGE.clone() },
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
      uniform vec3 uColorCore;
      uniform vec3 uColorWing;
      uniform vec3 uColorEdge;
      varying vec2 vUv;
      ${noiseGLSL}

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        if (r > 1.0) discard;
        float a = atan(p.y, p.x);

        float rays = pow(0.5 + 0.5 * sin(a * 12.0 - uTime * 2.8 + fbm3(vec3(p * 3.5, uSeed)) * 2.2), 4.0);
        float outerRing = exp(-26.0 * abs(r - 0.84));
        float innerRing = exp(-22.0 * abs(r - 0.42));
        float shockRing = exp(-18.0 * abs(r - fract(uAge * 1.15)));
        float coreFire = exp(-3.5 * r) * (0.65 + 0.35 * ridged(vec3(p * 4.0, uTime * 1.8 + uSeed)));

        vec3 col = uColorEdge * (rays * 0.9 + coreFire * 0.8);
        col += uColorWing * (outerRing * 1.4 + innerRing * 1.1 + shockRing * 0.9);
        col += uColorCore * (coreFire * 0.9 + outerRing * 0.65);

        float radialFade = smoothstep(1.0, 0.72, r);
        float alpha = (coreFire * 0.75 + rays * 0.45 * (1.0 - r * 0.4) + outerRing + innerRing * 0.75 + shockRing * 0.6) * radialFade * uOpacity;
        if (alpha < 0.008) discard;
        gl_FragColor = vec4(col * 1.25, clamp(alpha, 0.0, 1.0));
      }
    `,
  });
}

function createPressureBurstMaterial(): THREE.ShaderMaterial {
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
      uColorA: { value: COLOR_CORE.clone() },
      uColorB: { value: COLOR_WING.clone() },
      uColorC: { value: COLOR_EDGE.clone() },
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
        float rim = fresnelTerm(vViewDir, vNormalW, 2.0, 1.3);
        float flames = ridged(vLocal * 2.8 + vec3(0.0, -uTime * 3.5, 0.0));
        vec3 col = mix(uColorC, uColorB, flames);
        col = mix(col, uColorA, rim * 0.7 + pow(flames, 3.0) * 0.5);
        float alpha = (rim * 0.8 + flames * 0.45) * uOpacity;
        if (alpha < 0.008) discard;
        gl_FragColor = vec4(col * 1.4, clamp(alpha, 0.0, 1.0));
      }
    `,
  });
}

export class SolarPhoenixAbility extends AbilityBase {
  private readonly birdGroup: THREE.Group;
  private readonly birdMat: THREE.ShaderMaterial;
  private readonly tailMat: THREE.ShaderMaterial;
  private readonly leftWing: THREE.Mesh;
  private readonly rightWing: THREE.Mesh;
  private readonly bodyMesh: THREE.Mesh;
  private readonly headMesh: THREE.Mesh;
  private readonly coreGlowMat: THREE.MeshBasicMaterial;
  private readonly coreGlowMesh: THREE.Mesh;
  private readonly tailRibbons: THREE.Mesh[] = [];

  private readonly chargeMat: THREE.MeshBasicMaterial;
  private readonly chargeMesh: THREE.Mesh;

  private readonly sunWheelMat: THREE.ShaderMaterial;
  private readonly sunWheelMesh: THREE.Mesh;
  private readonly burstMat: THREE.ShaderMaterial;
  private readonly burstMesh: THREE.Mesh;
  private readonly pressureRingMat: THREE.MeshBasicMaterial;
  private readonly pressureRingMesh: THREE.Mesh;

  private lightHandle: PooledLightHandle | null = null;
  private chargeTime = 0.22;
  private travelTime = 0.75;
  private impactTime = 0.97;
  private released = false;
  private impacted = false;
  private sweepHitTimer = 0;
  private dotTicksLeft = 0;
  private dotTimer = 0;
  private emberAcc = 0;
  private featherAcc = 0;
  private smokeAcc = 0;
  private impactGroundY = 0;
  private birdWorldPos = new THREE.Vector3();

  constructor(ctx: VfxCoreContext) {
    super('solar_phoenix', ctx);
    this.duration = 2.6;

    this.birdGroup = new THREE.Group();
    this.birdMat = createFirebirdMaterial(false);
    this.tailMat = createFirebirdMaterial(true);

    this.leftWing = new THREE.Mesh(createWingGeometry(1), this.birdMat);
    this.rightWing = new THREE.Mesh(createWingGeometry(-1), this.birdMat);

    const bodyGeo = new THREE.ConeGeometry(0.42, 2.2, 12, 4);
    bodyGeo.rotateX(Math.PI * 0.5);
    this.bodyMesh = new THREE.Mesh(bodyGeo, this.birdMat);
    this.headMesh = new THREE.Mesh(new THREE.SphereGeometry(0.36, 14, 10), this.birdMat);

    this.coreGlowMat = new THREE.MeshBasicMaterial({
      color: 0xfff8d6,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.coreGlowMesh = new THREE.Mesh(new THREE.SphereGeometry(0.48, 12, 10), this.coreGlowMat);
    this.coreGlowMesh.scale.set(0.75, 0.65, 1.55);

    for (let i = 0; i < 5; i++) {
      const geo = new THREE.PlaneGeometry(1, 1, 2, 14);
      geo.translate(0, -0.5, 0);
      const ribbon = new THREE.Mesh(geo, this.tailMat);
      ribbon.renderOrder = 12;
      this.tailRibbons.push(ribbon);
      this.birdGroup.add(ribbon);
    }

    for (const m of [this.leftWing, this.rightWing, this.bodyMesh, this.headMesh, this.coreGlowMesh]) {
      m.renderOrder = 13;
      this.birdGroup.add(m);
    }

    this.chargeMat = new THREE.MeshBasicMaterial({
      color: 0xffdd71,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.chargeMesh = new THREE.Mesh(new THREE.SphereGeometry(0.8, 16, 12), this.chargeMat);
    this.chargeMesh.renderOrder = 14;

    this.sunWheelMat = createSunWheelMaterial();
    const wheelGeo = new THREE.PlaneGeometry(2, 2, 1, 1);
    wheelGeo.rotateX(-Math.PI / 2);
    this.sunWheelMesh = new THREE.Mesh(wheelGeo, this.sunWheelMat);
    this.sunWheelMesh.renderOrder = 8;
    this.sunWheelMesh.visible = false;

    this.burstMat = createPressureBurstMaterial();
    this.burstMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), this.burstMat);
    this.burstMesh.renderOrder = 13;
    this.burstMesh.visible = false;

    this.pressureRingMat = new THREE.MeshBasicMaterial({
      color: 0xffc84a,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    const ringGeo = new THREE.RingGeometry(0.72, 1.0, 40);
    ringGeo.rotateX(-Math.PI / 2);
    this.pressureRingMesh = new THREE.Mesh(ringGeo, this.pressureRingMat);
    this.pressureRingMesh.renderOrder = 11;
    this.pressureRingMesh.visible = false;

    this.group.add(
      this.birdGroup,
      this.chargeMesh,
      this.sunWheelMesh,
      this.burstMesh,
      this.pressureRingMesh
    );
  }

  protected onCast(_params: AbilityCastParams): void {
    this.chargeTime = 0.22;
    const speed = 26;
    this.travelTime = THREE.MathUtils.clamp(this.distance / speed, 0.35, 1.25);
    this.impactTime = this.chargeTime + this.travelTime;
    this.duration = this.impactTime + 1.65;

    this.released = false;
    this.impacted = false;
    this.sweepHitTimer = 0.08;
    this.dotTicksLeft = 3;
    this.dotTimer = 0.42;
    this.emberAcc = 0;
    this.featherAcc = 0;
    this.smokeAcc = 0;

    this.impactGroundY = this.ctx.getGroundY(this.target.x, this.target.z);

    this.birdMat.uniforms.uSeed.value = this.seed % 100;
    this.tailMat.uniforms.uSeed.value = (this.seed * 1.9) % 100;
    this.sunWheelMat.uniforms.uSeed.value = (this.seed * 2.3) % 100;

    this.chargeMesh.visible = true;
    this.birdGroup.visible = false;
    this.sunWheelMesh.visible = false;
    this.burstMesh.visible = false;
    this.pressureRingMesh.visible = false;

    if (this.lightHandle) this.ctx.lights.release(this.lightHandle);
    this.lightHandle = this.ctx.lights.acquire();

    const startGround = this.ctx.getGroundY(this.origin.x, this.origin.z);
    this.birdWorldPos.set(this.origin.x, startGround + 2.0, this.origin.z);
    this.ctx.feedback.onSfx?.('phoenix_cast');
  }

  protected onUpdate(dt: number, globalTime: number): void {
    const t = this.elapsed;
    const spec = ABILITY_BY_ID.solar_phoenix;
    const impactRadius = spec.radius * this.radiusScale;
    const heading = Math.atan2(this.dir.x, this.dir.z);
    SCRATCH_SIDE.crossVectors(UP, this.dir).normalize();

    if (t < this.chargeTime) {
      // Phase 1: Blazing solar charge orb
      const u = t / this.chargeTime;
      const startG = this.ctx.getGroundY(this.origin.x, this.origin.z);
      this.birdWorldPos.copy(this.origin).addScaledVector(this.dir, 0.7);
      this.birdWorldPos.y = startG + 2.1;

      this.chargeMesh.visible = true;
      this.chargeMesh.position.copy(this.birdWorldPos);
      this.chargeMesh.scale.setScalar((0.25 + u * 0.72) * this.radiusScale);
      this.chargeMat.opacity = 0.45 + u * 0.55;

      this.emitFlightParticles(dt, 0.55, false);

      if (this.lightHandle) {
        this.ctx.lights.set(this.lightHandle, this.birdWorldPos, COLOR_LIGHT, 8 + u * 8, 12, dt);
      }
      return;
    }

    if (!this.released) {
      this.released = true;
      this.chargeMesh.visible = false;
      this.birdGroup.visible = true;
      this.ctx.feedback.onFlash(0xffd266, 0.16);
      this.ctx.particles.emitBurst('spark', this.birdWorldPos, 24, {
        color: 0xfff3b0,
        colorAlt: 0xff6b1a,
        speedMin: 3,
        speedMax: 9,
        upBias: 0.4,
        spread: 0.9,
        lifeMin: 0.4,
        lifeMax: 0.95,
        sizeMin: 0.1,
        sizeMax: 0.22,
      });
    }

    if (t < this.impactTime) {
      // Phase 2: Fast flaming phoenix swoop + dive toward target
      const u = THREE.MathUtils.clamp((t - this.chargeTime) / this.travelTime, 0, 1);
      SCRATCH_POS.copy(this.origin).addScaledVector(this.dir, this.distance * u);
      const localGround = this.ctx.getGroundY(SCRATCH_POS.x, SCRATCH_POS.z);

      // High swoop crest then steep dive into target
      const swoopHeight = Math.sin(u * Math.PI) * 3.1 + (1 - u) * 1.9 + 0.35;
      const prevY = this.birdWorldPos.y;
      this.birdWorldPos.set(SCRATCH_POS.x, localGround + swoopHeight, SCRATCH_POS.z);
      const pitch = THREE.MathUtils.clamp(-(this.birdWorldPos.y - prevY) / Math.max(0.05, dt * 24), -0.65, 0.72);

      this.syncPhoenixPose(t, globalTime, heading, pitch, 1.0, 0.0);
      this.emitFlightParticles(dt, 1.0, false);

      // Periodic swoop trail hit along flight path
      this.sweepHitTimer -= dt;
      if (this.sweepHitTimer <= 0 && u > 0.12 && u < 0.88) {
        this.sweepHitTimer = 0.16;
        this.ctx.emitHitZone({
          abilityId: 'solar_phoenix',
          casterId: this.casterId,
          casterName: this.casterName,
          isLocal: this.isLocal,
          shape: 'sphere',
          center: this.birdWorldPos.clone(),
          radius: 2.4 * this.radiusScale,
          damage: Math.round(spec.baseDamage * 0.32 * this.powerScale),
          isDot: true,
          color: spec.color,
        });
      }

      if (this.lightHandle) {
        this.ctx.lights.set(this.lightHandle, this.birdWorldPos, COLOR_LIGHT, 16 * this.radiusScale, 15, dt);
      }
      return;
    }

    // Phase 3: Dive impact & blazing sun-wheel eruption
    if (!this.impacted) {
      this.impacted = true;
      this.birdWorldPos.set(this.target.x, this.impactGroundY + 0.45, this.target.z);

      this.sunWheelMesh.visible = true;
      this.sunWheelMesh.position.set(this.target.x, this.impactGroundY + 0.1, this.target.z);

      this.burstMesh.visible = true;
      this.burstMesh.position.set(this.target.x, this.impactGroundY + 0.65, this.target.z);

      this.pressureRingMesh.visible = true;
      this.pressureRingMesh.position.set(this.target.x, this.impactGroundY + 0.22, this.target.z);

      // Persistent scorch decal
      this.ctx.decals.spawnScorch(
        new THREE.Vector3(this.target.x, this.impactGroundY, this.target.z),
        impactRadius * 0.92,
        0xff5514,
        5.0,
        'scorch'
      );

      // Impact particle bursts
      this.ctx.particles.emitBurst('spark', this.birdWorldPos, 54, {
        color: 0xfff8c5,
        colorAlt: 0xff5a14,
        speedMin: 5,
        speedMax: 16,
        upBias: 0.65,
        spread: 1.0,
        lifeMin: 0.45,
        lifeMax: 1.15,
        sizeMin: 0.1,
        sizeMax: 0.24,
      });
      this.ctx.particles.emitBurst('leaf', this.birdWorldPos, 26, {
        color: 0xffb326,
        colorAlt: 0xff4b16,
        speedMin: 3,
        speedMax: 10,
        upBias: 0.85,
        spread: 1.0,
        lifeMin: 0.85,
        lifeMax: 1.65,
        sizeMin: 0.22,
        sizeMax: 0.42,
      });
      this.ctx.particles.emitBurst('smoke', this.birdWorldPos, 18, {
        color: COLOR_SMOKE,
        colorAlt: 0x7c2010,
        speedMin: 1.5,
        speedMax: 5.5,
        upBias: 0.75,
        spread: 0.9,
        lifeMin: 0.8,
        lifeMax: 1.45,
        sizeMin: 0.65,
        sizeMax: 1.25,
      });
      this.ctx.particles.emitBurst('ring', this.birdWorldPos, 2, {
        color: 0xffd25a,
        colorAlt: 0xff5a14,
        speedMin: 0.2,
        speedMax: 0.6,
        upBias: 0.05,
        spread: 0.1,
        lifeMin: 0.5,
        lifeMax: 0.72,
        sizeMin: impactRadius * 0.9,
        sizeMax: impactRadius * 1.45,
      });

      this.ctx.feedback.onShake(0.76, 0.46);
      this.ctx.feedback.onFlash(0xffb12e, 0.44);
      this.ctx.feedback.onChromaticPulse(0.45);
      this.ctx.feedback.onSfx?.('phoenix_impact');

      // Primary heavy fire AoE hit
      this.ctx.emitHitZone({
        abilityId: 'solar_phoenix',
        casterId: this.casterId,
        casterName: this.casterName,
        isLocal: this.isLocal,
        shape: 'sphere',
        center: new THREE.Vector3(this.target.x, this.impactGroundY + 0.8, this.target.z),
        radius: impactRadius,
        damage: Math.round(spec.baseDamage * this.powerScale),
        isDot: false,
        color: spec.color,
        knockback: 8.5,
      });
    }

    const post = t - this.impactTime;
    const postDur = Math.max(0.1, this.duration - this.impactTime);
    const postNorm = THREE.MathUtils.clamp(post / postDur, 0, 1);

    // Phoenix rises briefly out of flames and dissolves
    const birdFade = Math.max(0, 1 - post / 0.55);
    this.birdGroup.visible = birdFade > 0.01;
    if (this.birdGroup.visible) {
      this.birdWorldPos.set(
        this.target.x + this.dir.x * post * 3.2,
        this.impactGroundY + 0.6 + post * 4.8,
        this.target.z + this.dir.z * post * 3.2
      );
      this.syncPhoenixPose(t, globalTime, heading, -0.55, birdFade, 1.0 - postNorm);
    }

    // Blazing sun-wheel ground decal mesh
    const wheelGrow = Math.min(1, post / 0.22);
    const wheelFade = Math.max(0, 1 - Math.max(0, post - 0.35) / (postDur - 0.35));
    this.sunWheelMesh.scale.setScalar(impactRadius * (0.45 + wheelGrow * 0.62));
    this.sunWheelMesh.rotation.y = post * 0.65;
    this.sunWheelMat.uniforms.uTime.value = globalTime;
    this.sunWheelMat.uniforms.uAge.value = post;
    this.sunWheelMat.uniforms.uOpacity.value = wheelFade;

    // Expanding fire burst shell
    const burstNorm = Math.min(1, post / 0.72);
    this.burstMesh.visible = burstNorm < 1;
    if (this.burstMesh.visible) {
      const bRad = impactRadius * (0.18 + Math.pow(burstNorm, 0.52) * 1.02);
      this.burstMesh.scale.set(bRad, bRad * 0.58, bRad);
      this.burstMat.uniforms.uTime.value = globalTime;
      this.burstMat.uniforms.uOpacity.value = Math.max(0, 1 - burstNorm) * 0.88;
    }

    // Expanding pressure ring
    const ringNorm = Math.min(1, post / 0.65);
    this.pressureRingMesh.visible = ringNorm < 1;
    if (this.pressureRingMesh.visible) {
      const rScale = impactRadius * (0.25 + Math.pow(ringNorm, 0.6) * 1.35);
      this.pressureRingMesh.scale.setScalar(rScale);
      this.pressureRingMat.opacity = Math.max(0, 1 - ringNorm) * 0.88;
    }

    // Burn DoT ticks
    if (this.dotTicksLeft > 0) {
      this.dotTimer -= dt;
      if (this.dotTimer <= 0) {
        this.dotTimer = 0.42;
        this.dotTicksLeft--;
        this.ctx.emitHitZone({
          abilityId: 'solar_phoenix',
          casterId: this.casterId,
          casterName: this.casterName,
          isLocal: this.isLocal,
          shape: 'sphere',
          center: new THREE.Vector3(this.target.x, this.impactGroundY + 0.6, this.target.z),
          radius: impactRadius * 0.95,
          damage: Math.round((spec.dotDamage ?? 16) * this.powerScale),
          isDot: true,
          color: '#ff942e',
        });
      }
    }

    // Lingering smoldering embers & feathers
    this.birdWorldPos.set(this.target.x, this.impactGroundY + 0.45, this.target.z);
    this.emitFlightParticles(dt, wheelFade * 0.95, true);

    if (this.lightHandle) {
      const intensity = (24 * Math.exp(-post * 3.0) + 7 * wheelFade) * this.radiusScale;
      this.ctx.lights.set(this.lightHandle, this.birdWorldPos, COLOR_LIGHT, intensity, 18 * this.radiusScale, dt);
    }
  }

  private syncPhoenixPose(
    t: number,
    globalTime: number,
    heading: number,
    pitch: number,
    fade: number,
    impactBoost: number
  ): void {
    const s = this.radiusScale;
    this.birdGroup.position.copy(this.birdWorldPos);
    this.birdGroup.rotation.order = 'YXZ';
    this.birdGroup.rotation.set(pitch, heading, 0);

    const flap = Math.sin((t - this.chargeTime) * 10.5) * 0.56;
    this.bodyMesh.position.set(0, 0, 0);
    this.bodyMesh.scale.set(0.46 * s, 0.42 * s, 1.05 * s);

    this.headMesh.position.set(0, 0.1 * s, 1.32 * s);
    this.headMesh.scale.setScalar(0.38 * s);

    this.coreGlowMesh.position.set(0, 0.04 * s, 0.25 * s);
    this.coreGlowMesh.scale.set(0.55 * s, 0.48 * s, 1.35 * s);
    this.coreGlowMat.opacity = fade * 0.85;

    this.leftWing.position.set(0, 0.08 * s, 0.14 * s);
    this.rightWing.position.copy(this.leftWing.position);
    this.leftWing.rotation.set(-0.08, 0.1, flap);
    this.rightWing.rotation.set(-0.08, -0.1, -flap);
    this.leftWing.scale.set(3.1 * s, s, 1.65 * s);
    this.rightWing.scale.copy(this.leftWing.scale);

    for (let i = 0; i < this.tailRibbons.length; i++) {
      const tail = this.tailRibbons[i];
      const offset = i - 2;
      tail.position.set(offset * 0.26 * s, -0.06 * s, -1.15 * s);
      tail.rotation.set(Math.PI * 0.44, 0, offset * 0.1 + Math.sin(t * 7.5 + i) * 0.08);
      const len = (4.4 - Math.abs(offset) * 0.48) * s;
      const wid = (0.34 - Math.abs(offset) * 0.03) * s;
      tail.scale.set(wid, len, 1);
    }

    const bu = this.birdMat.uniforms;
    bu.uTime.value = globalTime;
    bu.uAge.value = t;
    bu.uOpacity.value = fade;
    bu.uIntensity.value = 1.25 + impactBoost * 0.75;

    const tu = this.tailMat.uniforms;
    tu.uTime.value = globalTime;
    tu.uAge.value = t;
    tu.uOpacity.value = fade * 0.85;
    tu.uIntensity.value = 1.2 + impactBoost * 0.7;
  }

  private emitFlightParticles(dt: number, scale: number, isImpact: boolean): void {
    if (scale <= 0.04) return;
    const spreadRad = (isImpact ? 3.2 : 1.4) * this.radiusScale;

    this.emberAcc += dt * (isImpact ? 56 : 75) * scale;
    const embers = Math.floor(this.emberAcc);
    this.emberAcc -= embers;
    for (let i = 0; i < embers; i++) {
      SCRATCH_POS.copy(this.birdWorldPos);
      SCRATCH_POS.x += (Math.random() - 0.5) * spreadRad * 2;
      SCRATCH_POS.y += (Math.random() - 0.3) * 0.9;
      SCRATCH_POS.z += (Math.random() - 0.5) * spreadRad * 2;

      SCRATCH_VEL.copy(this.dir).multiplyScalar(isImpact ? (Math.random() - 0.5) * 4 : -(2.5 + Math.random() * 4.0));
      SCRATCH_VEL.x += (Math.random() - 0.5) * (isImpact ? 5.5 : 2.8);
      SCRATCH_VEL.y += (isImpact ? 2.8 : 0.8) + Math.random() * 2.5;
      SCRATCH_VEL.z += (Math.random() - 0.5) * (isImpact ? 5.5 : 2.8);

      this.ctx.particles.emit({
        channel: 'spark',
        position: SCRATCH_POS,
        velocity: SCRATCH_VEL,
        color: Math.random() < 0.4 ? 0xfff3b0 : 0xff6b1a,
        life: 0.4 + Math.random() * 0.55,
        size: 0.08 + Math.random() * 0.09,
      });
    }

    // Flaming feathers (using leaf shape with fiery orange-gold hue)
    this.featherAcc += dt * (isImpact ? 14 : 24) * scale;
    const feathers = Math.floor(this.featherAcc);
    this.featherAcc -= feathers;
    for (let i = 0; i < feathers; i++) {
      SCRATCH_POS.copy(this.birdWorldPos);
      SCRATCH_POS.x += (Math.random() - 0.5) * spreadRad * 2.2;
      SCRATCH_POS.y += (Math.random() - 0.4) * 0.8;
      SCRATCH_POS.z += (Math.random() - 0.5) * spreadRad * 2.2;

      SCRATCH_VEL.set(
        (Math.random() - 0.5) * 3.4,
        (isImpact ? 2.4 : -0.4) + Math.random() * 1.6,
        (Math.random() - 0.5) * 3.4
      );
      this.ctx.particles.emit({
        channel: 'leaf',
        position: SCRATCH_POS,
        velocity: SCRATCH_VEL,
        color: Math.random() < 0.5 ? 0xffbe31 : 0xff4b16,
        life: 0.75 + Math.random() * 0.85,
        size: 0.22 + Math.random() * 0.16,
        spin: (Math.random() - 0.5) * 6,
      });
    }

    this.smokeAcc += dt * 16 * scale;
    const smokes = Math.floor(this.smokeAcc);
    this.smokeAcc -= smokes;
    for (let i = 0; i < smokes; i++) {
      SCRATCH_POS.copy(this.birdWorldPos);
      SCRATCH_POS.x += (Math.random() - 0.5) * spreadRad;
      SCRATCH_POS.z += (Math.random() - 0.5) * spreadRad;
      SCRATCH_VEL.set((Math.random() - 0.5) * 1.2, 1.2 + Math.random() * 1.2, (Math.random() - 0.5) * 1.2);
      this.ctx.particles.emit({
        channel: 'smoke',
        position: SCRATCH_POS,
        velocity: SCRATCH_VEL,
        color: COLOR_SMOKE,
        life: 0.7 + Math.random() * 0.55,
        size: 0.55 + Math.random() * 0.45,
      });
    }
  }

  protected onStop(): void {
    this.birdGroup.visible = false;
    this.chargeMesh.visible = false;
    this.sunWheelMesh.visible = false;
    this.burstMesh.visible = false;
    this.pressureRingMesh.visible = false;
    this.ctx.lights.release(this.lightHandle);
    this.lightHandle = null;
  }
}
