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

const BLADE_COUNT = 72;
const RING_BLADES = 46;
const TAU = Math.PI * 2;

const _pos = new THREE.Vector3();
const _vel = new THREE.Vector3();
const _leanDir = new THREE.Vector3();
const _axis = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _dummy = new THREE.Object3D();
const _spin = new THREE.Quaternion();
const _tilt = new THREE.Quaternion();

function angleDelta(a: number, b: number): number {
  const d = a - b;
  return Math.atan2(Math.sin(d), Math.cos(d));
}

const GLACIER_VERTEX = /* glsl */ `
  attribute float aSeed;
  attribute float aBirth;
  attribute float aGrow;
  attribute float aShatter;

  varying vec3 vLocal;
  varying vec3 vWorld;
  varying vec3 vNormalW;
  varying vec3 vView;
  varying vec3 vAxis;
  varying float vSeed;
  varying float vBirth;
  varying float vGrow;
  varying float vShatter;

  void main() {
    vLocal = position;
    vSeed = aSeed;
    vBirth = aBirth;
    vGrow = aGrow;
    vShatter = aShatter;

    vec3 objNormal = normal;
    vec3 objAxis = vec3(0.0, 1.0, 0.0);
    vec4 worldPos;

    #ifdef USE_INSTANCING
      mat3 im = mat3(instanceMatrix);
      vec3 invScale = max(vec3(dot(im[0], im[0]), dot(im[1], im[1]), dot(im[2], im[2])), vec3(1e-5));
      objNormal = im * (objNormal / invScale);
      objAxis = im * (objAxis / invScale);
      worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
    #else
      worldPos = modelMatrix * vec4(position, 1.0);
    #endif

    vWorld = worldPos.xyz;
    vNormalW = normalize(mat3(modelMatrix) * objNormal);
    vAxis = normalize(mat3(modelMatrix) * objAxis);
    vView = cameraPosition - worldPos.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const GLACIER_FRAGMENT = /* glsl */ `
  #define TAU 6.283185307179586

  uniform float uTime;
  uniform vec3 uColorGlass;
  uniform vec3 uColorEdge;
  uniform vec3 uColorPrismA;
  uniform vec3 uColorPrismB;
  uniform vec3 uColorCore;
  uniform vec3 uColorTip;

  varying vec3 vLocal;
  varying vec3 vWorld;
  varying vec3 vNormalW;
  varying vec3 vView;
  varying vec3 vAxis;
  varying float vSeed;
  varying float vBirth;
  varying float vGrow;
  varying float vShatter;

  ${noiseGLSL}

  void main() {
    vec3 N = normalize(vNormalW);
    vec3 V = normalize(vView);
    if (dot(N, V) < 0.0) N = -N;

    float ndv = clamp(dot(N, V), 0.0, 1.0);
    float h = clamp(vLocal.y, 0.0, 1.0);

    // Freeze front: crystallizes upward out of the ground
    float ragged = snoise01(vLocal * 5.0 + vSeed * 7.0) * 0.34;
    float front = vGrow * 1.34 - ragged;
    if (h > front) discard;
    float freezing = smoothstep(front - 0.14, front, h) * (1.0 - smoothstep(0.98, 1.0, vGrow));

    // Shatter: plates & Voronoi chunks break away with bright fracture rims
    float breaking = 0.0;
    if (vShatter > 0.001) {
      vec2 cell = voronoi2(vLocal.xz * 7.0 + vLocal.y * 4.0 + vSeed * 13.0);
      float facet = hash13(floor(N * 6.0) + vSeed * 3.0);
      float chunk = 0.55 * cell.y + 0.45 * facet;
      if (chunk < vShatter) discard;
      breaking = smoothstep(vShatter + 0.09, vShatter, chunk);
    }

    // Dispersive prismatic Fresnel edge
    vec3 fres = pow(vec3(1.0 - ndv), vec3(1.35, 1.85, 2.45));
    vec3 prism = mix(uColorPrismA, uColorPrismB, hash13(floor(N * 7.0) + vSeed * 5.0));

    // Light piped up the long faces toward incandescent tip
    float along = 1.0 - abs(dot(N, normalize(vAxis)));
    float pipe = along * pow(h, 1.55);
    float band = 0.5 + 0.5 * sin((h * 1.5 - uTime * 0.7) * TAU + vSeed * 5.0);
    pipe *= mix(0.6, 1.0, band * band);
    float tip = smoothstep(0.62, 1.0, h);

    // Axial striations
    float stria = smoothstep(0.7, 0.97, ridged(vec3(vLocal.xz * 6.0, vLocal.y * 1.8 + vSeed * 9.0))) * along;

    // Analytical sky reflection + sun specular highlight
    vec3 refl = reflect(-V, N);
    vec3 skyRefl = mix(vec3(0.08, 0.22, 0.34), vec3(0.78, 0.95, 1.0), clamp(refl.y * 0.5 + 0.5, 0.0, 1.0));
    vec3 sunDir = normalize(vec3(0.45, 0.82, 0.35));
    float sun = pow(max(dot(refl, sunDir), 0.0), 72.0) * 2.1;

    vec3 color = uColorGlass * 1.15 * (0.28 + 0.72 * ndv);
    color += prism * fres * 1.35;
    color += uColorEdge * fres.g * fres.g * 0.75;
    color += uColorCore * pipe * 1.25;
    color += uColorEdge * stria * 0.75;
    color += uColorTip * tip * 1.45;
    color += skyRefl * (0.32 + 0.68 * fres.g) * 0.55 + uColorEdge * sun;
    color += uColorEdge * freezing * 2.4;
    color += uColorCore * breaking * 2.8;
    color += uColorCore * vBirth * 2.0;

    color /= (1.0 + color * 0.18);

    float alpha = clamp(0.46 + fres.g * 1.15 + pipe * 0.45 + stria * 0.3 + tip * 0.55 + freezing + breaking, 0.0, 0.98);
    if (alpha < 0.005) discard;
    gl_FragColor = vec4(color, alpha);
  }
`;

const FROST_FIELD_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FROST_FIELD_FRAGMENT = /* glsl */ `
  #define TAU 6.283185307179586

  uniform float uTime;
  uniform float uQuadSize;
  uniform float uRadius;
  uniform float uFreeze;
  uniform float uSeed;
  uniform float uFade;
  uniform vec3 uColorField;
  uniform vec3 uColorEdge;

  varying vec2 vUv;

  ${noiseGLSL}

  void main() {
    vec2 p = vec2(vUv.x - 0.5, 0.5 - vUv.y) * uQuadSize;
    float d = length(p);

    float boundary = 0.45;
    float outer = uRadius + boundary * 0.4;
    float inner = max(0.01, uRadius - boundary * 0.6);
    float aa = 0.08;
    if (d > outer + aa * 3.0) discard;

    vec2 bearing = d > 1e-4 ? p / d : vec2(1.0, 0.0);
    float fingers = 0.8 + 0.28 * snoise(vec3(bearing * 3.1, uSeed * 6.0));
    float reach = uFreeze * outer * fingers;
    float frozen = smoothstep(reach, reach - boundary * 1.5, d);
    if (frozen < 0.004) discard;

    float band = smoothstep(outer + aa, outer - aa, d) * smoothstep(inner - aa, inner + aa, d);
    float interior = smoothstep(inner + aa, inner - aa, d);
    float radial = clamp(d / inner, 0.0, 1.0);

    vec2 cell = voronoi2(p * 1.9 + uSeed * 20.0);
    float seams = smoothstep(0.28, 0.02, cell.x) * 0.85;
    float plate = mix(0.55, 1.0, cell.y);

    float warp = fbm3(vec3(p * 0.45, uTime * 0.14 + uSeed)) * 0.5;
    float frost = smoothstep(0.66, 0.95, ridged(vec3(p * 1.45 + warp, uSeed * 11.0 + uTime * 0.12))) * (0.35 + 0.65 * radial);

    float ring = pow(0.5 + 0.5 * cos((radial * 2.5 - uTime * 0.55) * TAU), 8.0) * interior;
    float core = smoothstep(0.22 * uRadius, 0.0, d) * 0.85;

    float wash = interior * pow(radial, 1.35) * 0.28 * plate;
    float body = wash + frost * 0.78;
    float lines = band * 2.1 + seams * interior * 0.85 + ring * 0.4 + core;

    float alpha = clamp(body + lines, 0.0, 1.0) * frozen * uFade;
    if (alpha < 0.004) discard;

    vec3 color = uColorField * body + uColorEdge * lines;
    color += uColorEdge * smoothstep(boundary * 1.2, 0.0, abs(d - reach)) * 0.9 * step(0.02, uFreeze) * step(uFreeze, 0.985);
    gl_FragColor = vec4(color * 1.25, alpha);
  }
`;

const VEIL_VERTEX = /* glsl */ `
  uniform float uTime;
  uniform float uSeed;

  varying vec2 vUv;
  varying float vFacing;

  ${noiseGLSL}

  void main() {
    vUv = uv;
    float h = clamp(position.y + 0.5, 0.0, 1.0);
    float ang = uv.x * 6.28318530718;
    float n = fbm3(vec3(cos(ang) * 2.2, sin(ang) * 2.2, h * 2.5 - uTime * 0.9 + uSeed));
    vec3 displaced = position;
    float flare = 1.0 + 0.28 * h + n * 0.14 * h;
    displaced.x *= flare;
    displaced.z *= flare;

    vec4 worldPos = modelMatrix * vec4(displaced, 1.0);
    vec3 worldN = normalize(mat3(modelMatrix) * normalize(vec3(position.x, 0.0, position.z)));
    vFacing = abs(dot(normalize(cameraPosition - worldPos.xyz), worldN));
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const VEIL_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uSeed;
  uniform float uFade;
  uniform vec3 uColorVeil;
  uniform vec3 uColorCrest;

  varying vec2 vUv;
  varying float vFacing;

  ${noiseGLSL}

  void main() {
    float h = vUv.y;
    float ang = vUv.x * 6.28318530718;
    float mist = fbm3(vec3(cos(ang) * 2.8, sin(ang) * 2.8, h * 3.0 - uTime * 1.35 + uSeed)) * 0.5 + 0.5;
    float verticalMask = smoothstep(0.0, 0.16, h) * smoothstep(1.0, 0.25, h);
    float rim = 0.35 + 0.65 * pow(1.0 - clamp(vFacing, 0.0, 1.0), 1.4);

    float alpha = verticalMask * smoothstep(0.32, 0.85, mist) * rim * 0.55 * uFade;
    if (alpha < 0.004) discard;
    vec3 col = mix(uColorVeil, uColorCrest, smoothstep(0.55, 0.92, mist));
    gl_FragColor = vec4(col * 1.2, alpha);
  }
`;

const CROWN_RING_VERTEX = /* glsl */ `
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
    vec3 world = uCenter + vec3(cos(ang) * r, 0.1 + band * 0.12, sin(ang) * r);
    vBand = band;
    vAngle = a;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(world, 1.0);
  }
`;

const CROWN_RING_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uFade;
  uniform vec3 uColorA;
  uniform vec3 uColorB;

  varying float vBand;
  varying float vAngle;

  ${noiseGLSL}

  void main() {
    float profile = pow(clamp(1.0 - abs(vBand * 2.0 - 1.0), 0.0, 1.0), 1.8);
    float n = snoise01(vec3(cos(vAngle * 6.283185) * 3.5, sin(vAngle * 6.283185) * 3.5, uTime * 2.8));
    vec3 col = mix(uColorA, uColorB, profile) * (1.25 + 0.45 * n);
    float alpha = profile * (0.65 + 0.35 * n) * uFade;
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(col, alpha);
  }
`;

interface BladeRecord {
  isSkirt: boolean;
  angle: number;
  radialFrac: number;
  height: number;
  radius: number;
  lean: number;
  yaw: number;
  sweepOrder: number;
  shatterDelay: number;
  x: number;
  y: number;
  z: number;
  eruptTime: number;
}

export class GlacialCrownAbility extends AbilityBase {
  private readonly bladeMesh: THREE.InstancedMesh;
  private readonly bladeMat: THREE.ShaderMaterial;
  private readonly seedAttr: THREE.InstancedBufferAttribute;
  private readonly birthAttr: THREE.InstancedBufferAttribute;
  private readonly growAttr: THREE.InstancedBufferAttribute;
  private readonly shatterAttr: THREE.InstancedBufferAttribute;

  private readonly fieldMesh: THREE.Mesh;
  private readonly fieldMat: THREE.ShaderMaterial;

  private readonly veilMesh: THREE.Mesh;
  private readonly veilMat: THREE.ShaderMaterial;

  private readonly ringMesh: THREE.Mesh;
  private readonly ringMat: THREE.ShaderMaterial;

  private readonly records: BladeRecord[] = [];
  private readonly centerPos = new THREE.Vector3();
  private lightHandle: PooledLightHandle | null = null;

  private travelDuration = 0.2;
  private bloomStart = 0.2;
  private collapseStart = 2.42;
  private zoneRadius = 5.6;

  private bloomed = false;
  private secondPulseDone = false;
  private snowAccum = 0;

  constructor(ctx: VfxCoreContext) {
    super('glacial_crown', ctx);
    this.duration = 3.25;

    const geom = createCrystalGeometry({
      seed: 29.3,
      sides: 6,
      taper: 0.07,
      roughness: 0.26,
      bend: 0.16,
    });
    this.seedAttr = new THREE.InstancedBufferAttribute(new Float32Array(BLADE_COUNT), 1);
    this.birthAttr = new THREE.InstancedBufferAttribute(new Float32Array(BLADE_COUNT), 1);
    this.growAttr = new THREE.InstancedBufferAttribute(new Float32Array(BLADE_COUNT), 1);
    this.shatterAttr = new THREE.InstancedBufferAttribute(new Float32Array(BLADE_COUNT), 1);
    geom.setAttribute('aSeed', this.seedAttr);
    geom.setAttribute('aBirth', this.birthAttr);
    geom.setAttribute('aGrow', this.growAttr);
    geom.setAttribute('aShatter', this.shatterAttr);

    this.bladeMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: true,
      depthTest: true,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uColorGlass: { value: new THREE.Color('#0e4a66') },
        uColorEdge: { value: new THREE.Color('#ffffff') },
        uColorPrismA: { value: new THREE.Color('#57f0ff') },
        uColorPrismB: { value: new THREE.Color('#8f9bff') },
        uColorCore: { value: new THREE.Color('#a8f4ff') },
        uColorTip: { value: new THREE.Color('#ffffff') },
      },
      vertexShader: GLACIER_VERTEX,
      fragmentShader: GLACIER_FRAGMENT,
    });

    this.bladeMesh = new THREE.InstancedMesh(geom, this.bladeMat, BLADE_COUNT);
    this.bladeMesh.frustumCulled = false;
    this.bladeMesh.count = 0;
    this.bladeMesh.renderOrder = 5;
    this.group.add(this.bladeMesh);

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
        uRadius: { value: 5.6 },
        uFreeze: { value: 0 },
        uSeed: { value: 0 },
        uFade: { value: 0 },
        uColorField: { value: new THREE.Color('#a7e6ff') },
        uColorEdge: { value: new THREE.Color('#ffffff') },
      },
      vertexShader: FROST_FIELD_VERTEX,
      fragmentShader: FROST_FIELD_FRAGMENT,
    });
    this.fieldMesh = new THREE.Mesh(fieldGeom, this.fieldMat);
    this.fieldMesh.frustumCulled = false;
    this.fieldMesh.visible = false;
    this.fieldMesh.renderOrder = 7;
    this.group.add(this.fieldMesh);

    const veilGeom = new THREE.CylinderGeometry(1, 1, 1, 56, 8, true);
    this.veilMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uSeed: { value: 0 },
        uFade: { value: 0 },
        uColorVeil: { value: new THREE.Color('#8cd2ff') },
        uColorCrest: { value: new THREE.Color('#ffffff') },
      },
      vertexShader: VEIL_VERTEX,
      fragmentShader: VEIL_FRAGMENT,
    });
    this.veilMesh = new THREE.Mesh(veilGeom, this.veilMat);
    this.veilMesh.frustumCulled = false;
    this.veilMesh.visible = false;
    this.veilMesh.renderOrder = 10;
    this.group.add(this.veilMesh);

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
        uColorA: { value: new THREE.Color('#67e8f9') },
        uColorB: { value: new THREE.Color('#ffffff') },
      },
      vertexShader: CROWN_RING_VERTEX,
      fragmentShader: CROWN_RING_FRAGMENT,
    });
    this.ringMesh = new THREE.Mesh(ringGeom, this.ringMat);
    this.ringMesh.frustumCulled = false;
    this.ringMesh.visible = false;
    this.ringMesh.renderOrder = 9;
    this.group.add(this.ringMesh);

    for (let i = 0; i < BLADE_COUNT; i++) {
      this.records.push({
        isSkirt: i >= RING_BLADES,
        angle: 0,
        radialFrac: 1,
        height: 3.5,
        radius: 0.8,
        lean: 0.42,
        yaw: 0,
        sweepOrder: 0,
        shatterDelay: 0,
        x: 0,
        y: 0,
        z: 0,
        eruptTime: -1,
      });
    }
  }

  protected onCast(_params: AbilityCastParams): void {
    const spec = ABILITY_BY_ID.glacial_crown;
    this.zoneRadius = spec.radius * this.radiusScale;
    this.travelDuration = clamp(this.distance / 85, 0.08, 0.24);
    this.bloomStart = this.travelDuration;
    this.collapseStart = this.bloomStart + 2.25;
    this.duration = this.collapseStart + 0.82;
    this.bloomed = false;
    this.secondPulseDone = false;
    this.snowAccum = 0;

    const targetGy = this.ctx.getGroundY(this.target.x, this.target.z);
    this.centerPos.set(this.target.x, targetGy, this.target.z);

    // Angle pointing from target back to caster — the blade closest to caster erupts first
    const nearAngle = Math.atan2(this.origin.z - this.target.z, this.origin.x - this.target.x);

    const seedArr = this.seedAttr.array as Float32Array;
    const birthArr = this.birthAttr.array as Float32Array;
    const growArr = this.growAttr.array as Float32Array;
    const shatterArr = this.shatterAttr.array as Float32Array;

    for (let i = 0; i < BLADE_COUNT; i++) {
      const r = this.records[i];
      const s = this.seed + i * 17.13;
      seedArr[i] = hash11(s * 1.3) * 10;
      birthArr[i] = 0;
      growArr[i] = 0;
      shatterArr[i] = 0;
      r.eruptTime = -1;
      r.yaw = hash11(s + 2.7) * TAU;

      if (!r.isSkirt) {
        r.angle = (i / RING_BLADES) * TAU + (hash11(s + 1.1) - 0.5) * (TAU / RING_BLADES) * 0.55;
        r.radialFrac = 0.88 + hash11(s + 3.3) * 0.22;
        const dist = this.zoneRadius * r.radialFrac;
        r.x = this.centerPos.x + Math.cos(r.angle) * dist;
        r.z = this.centerPos.z + Math.sin(r.angle) * dist;
        r.y = this.ctx.getGroundY(r.x, r.z) - 0.16;

        // Alternating tall crown spires and mid blades
        const crownPeak = i % 3 === 0 ? 1.28 : 0.86;
        r.height = lerp(3.2, 5.4, hash11(s + 4.5)) * crownPeak * Math.sqrt(this.radiusScale);
        r.radius = lerp(0.68, 1.15, hash11(s + 5.7)) * Math.sqrt(this.radiusScale);
        r.lean = lerp(0.32, 0.56, hash11(s + 6.9));
        r.sweepOrder = Math.abs(angleDelta(r.angle, nearAngle)) / Math.PI;
        r.shatterDelay = (1 - r.sweepOrder) * 0.25 + hash11(s + 8.1) * 0.18;
      } else {
        const idx = i - RING_BLADES;
        const skirtCount = BLADE_COUNT - RING_BLADES;
        r.angle = (idx / skirtCount) * TAU + (hash11(s + 1.5) - 0.5) * 0.35;
        // Banked against the inside and outside foot of the crown ring
        r.radialFrac = idx % 2 === 0 ? lerp(0.72, 0.88, hash11(s + 3.1)) : lerp(1.04, 1.24, hash11(s + 3.1));
        const dist = this.zoneRadius * r.radialFrac;
        r.x = this.centerPos.x + Math.cos(r.angle) * dist;
        r.z = this.centerPos.z + Math.sin(r.angle) * dist;
        r.y = this.ctx.getGroundY(r.x, r.z) - 0.14;

        r.height = lerp(1.15, 2.35, hash11(s + 4.9)) * Math.sqrt(this.radiusScale);
        r.radius = lerp(0.45, 0.88, hash11(s + 6.1)) * Math.sqrt(this.radiusScale);
        r.lean = lerp(0.48, 0.78, hash11(s + 7.3));
        r.sweepOrder = Math.abs(angleDelta(r.angle, nearAngle)) / Math.PI + 0.18;
        r.shatterDelay = hash11(s + 8.7) * 0.22;
      }
    }

    this.seedAttr.needsUpdate = true;
    this.birthAttr.needsUpdate = true;
    this.growAttr.needsUpdate = true;
    this.shatterAttr.needsUpdate = true;
    this.bladeMesh.count = BLADE_COUNT;

    const quadSize = this.zoneRadius * 2.65;
    this.fieldMesh.position.set(this.centerPos.x, this.centerPos.y + 0.07, this.centerPos.z);
    this.fieldMesh.scale.set(quadSize, 1, quadSize);
    this.fieldMesh.visible = false;
    this.fieldMat.uniforms.uQuadSize.value = quadSize;
    this.fieldMat.uniforms.uRadius.value = this.zoneRadius;
    this.fieldMat.uniforms.uSeed.value = this.seed;
    this.fieldMat.uniforms.uFreeze.value = 0;
    this.fieldMat.uniforms.uFade.value = 0;

    const veilHeight = 3.2 * Math.sqrt(this.radiusScale);
    this.veilMesh.position.set(this.centerPos.x, this.centerPos.y + veilHeight * 0.5, this.centerPos.z);
    this.veilMesh.scale.set(this.zoneRadius * 0.98, veilHeight, this.zoneRadius * 0.98);
    this.veilMesh.visible = false;
    this.veilMat.uniforms.uSeed.value = this.seed;
    this.veilMat.uniforms.uFade.value = 0;

    this.ringMat.uniforms.uCenter.value.copy(this.centerPos);
    this.ringMesh.visible = false;

    this.lightHandle = this.ctx.lights.acquire();
    this.ctx.feedback.onSfx?.('glacier_cast');
  }

  protected onUpdate(dt: number, globalTime: number): void {
    const spec = ABILITY_BY_ID.glacial_crown;
    const t = this.elapsed;

    this.bladeMat.uniforms.uTime.value = globalTime;
    this.fieldMat.uniforms.uTime.value = globalTime;
    this.veilMat.uniforms.uTime.value = globalTime;
    this.ringMat.uniforms.uTime.value = globalTime;

    if (t < this.bloomStart) {
      // Cold front rushing along the floor to target
      const u = saturate(t / this.bloomStart);
      const fx = lerp(this.origin.x, this.centerPos.x, u);
      const fz = lerp(this.origin.z, this.centerPos.z, u);
      const fy = this.ctx.getGroundY(fx, fz);
      _pos.set(fx, fy + 0.25, fz);
      if (Math.random() < 0.6) {
        this.ctx.particles.emit({
          channel: 'smoke',
          position: _pos,
          velocity: _vel.set((Math.random() - 0.5) * 1.5, 0.8, (Math.random() - 0.5) * 1.5),
          color: 0xcdefff,
          life: 0.45,
          size: 0.95,
        });
      }
      if (this.lightHandle) {
        this.ctx.lights.set(this.lightHandle, _pos, 0x67e8f9, 7.5, 14, dt);
      }
      return;
    }

    // Bloom eruption!
    if (!this.bloomed) {
      this.bloomed = true;
      this.fieldMesh.visible = true;
      this.veilMesh.visible = true;

      this.ctx.decals.spawnScorch(
        this.centerPos,
        this.zoneRadius * 1.28,
        0x67e8f9,
        6.0,
        'frost'
      );

      this.ctx.particles.emitBurst('debris', this.centerPos, 24, {
        color: 0xffffff,
        colorAlt: 0x67e8f9,
        speedMin: 6.0,
        speedMax: 15.0,
        upBias: 0.9,
        spread: 1.0,
        lifeMin: 0.45,
        lifeMax: 1.0,
        sizeMin: 0.18,
        sizeMax: 0.42,
      });
      this.ctx.particles.emitBurst('smoke', this.centerPos, 16, {
        color: 0xf0f9ff,
        colorAlt: 0x8ee8ff,
        speedMin: 2.5,
        speedMax: 7.0,
        upBias: 0.45,
        spread: 1.0,
        lifeMin: 0.8,
        lifeMax: 1.55,
        sizeMin: 1.5,
        sizeMax: 3.1,
      });

      this.ctx.feedback.onShake(0.58, 0.32);
      this.ctx.feedback.onFlash(0xcdefff, 0.28);
      this.ctx.feedback.onChromaticPulse(0.3);
      this.ctx.feedback.onSfx?.('glacier_bloom');

      this.ctx.emitHitZone({
        abilityId: 'glacial_crown',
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
        knockback: 11.0,
      });
    }

    const bloomAge = t - this.bloomStart;
    const collapseAge = Math.max(0, t - this.collapseStart);
    const collapseU = saturate(collapseAge / (this.duration - this.collapseStart));

    // Secondary chill pulse while crown stands
    if (!this.secondPulseDone && bloomAge >= 1.15) {
      this.secondPulseDone = true;
      this.ctx.emitHitZone({
        abilityId: 'glacial_crown',
        casterId: this.casterId,
        casterName: this.casterName,
        isLocal: this.isLocal,
        shape: 'ring',
        center: new THREE.Vector3(this.centerPos.x, this.centerPos.y + 1.0, this.centerPos.z),
        innerRadius: this.zoneRadius * 0.45,
        radius: this.zoneRadius * 1.12,
        damage: spec.baseDamage * 0.4 * this.powerScale,
        isDot: true,
        color: spec.color,
        slowFactor: spec.slowFactor,
        slowDuration: spec.slowDuration,
      });
    }

    // Expanding frost shockwave ring
    const ringLife = 0.62;
    if (bloomAge < ringLife) {
      const u = easeOutCubic(bloomAge / ringLife);
      const maxR = this.zoneRadius * 1.55;
      this.ringMat.uniforms.uOuterRadius.value = lerp(0.8, maxR, u);
      this.ringMat.uniforms.uInnerRadius.value = lerp(0.15, maxR * 0.72, u);
      this.ringMat.uniforms.uFade.value = (1 - u) * 0.95;
      this.ringMesh.visible = true;
    } else {
      this.ringMesh.visible = false;
    }

    // Frozen ground disc freezes outward, then thaws inward on collapse
    const freezeIn = easeOutCubic(saturate(bloomAge / 0.36));
    const thawOut = 1 - Math.pow(collapseU, 1.35);
    this.fieldMat.uniforms.uFreeze.value = freezeIn * thawOut;
    this.fieldMat.uniforms.uFade.value = saturate(bloomAge / 0.12) * (1 - collapseU * 0.6);

    // Cold mist curtain around the crown rim
    const veilIn = smoothstep(0.08, 0.45, bloomAge);
    const veilOut = 1 - smoothstep(0.0, 0.75, collapseU);
    this.veilMat.uniforms.uFade.value = veilIn * veilOut;
    this.veilMesh.visible = veilIn * veilOut > 0.01;

    // Update all 72 angled crystal blades
    const birthArr = this.birthAttr.array as Float32Array;
    const growArr = this.growAttr.array as Float32Array;
    const shatterArr = this.shatterAttr.array as Float32Array;

    for (let i = 0; i < BLADE_COUNT; i++) {
      const r = this.records[i];
      const triggerAt = this.bloomStart + r.sweepOrder * 0.28;
      if (r.eruptTime < 0 && t >= triggerAt) {
        r.eruptTime = t;
      }

      if (r.eruptTime < 0) {
        _dummy.position.set(r.x, r.y - 6, r.z);
        _dummy.scale.set(0.0001, 0.0001, 0.0001);
        _dummy.updateMatrix();
        this.bladeMesh.setMatrixAt(i, _dummy.matrix);
        birthArr[i] = 0;
        growArr[i] = 0;
        shatterArr[i] = 0;
        continue;
      }

      const age = t - r.eruptTime;
      const growT = saturate(age / 0.22);
      growArr[i] = easeOutCubic(growT);
      birthArr[i] = Math.pow(1 - saturate(age / 0.38), 2);

      const shatterT = saturate((t - (this.collapseStart + r.shatterDelay)) / 0.48);
      shatterArr[i] = shatterT;

      // Lean dramatically outward away from crown center
      _leanDir.set(Math.cos(r.angle), 0, Math.sin(r.angle));
      _axis.crossVectors(_up, _leanDir).normalize();
      _tilt.setFromAxisAngle(_axis, r.lean);
      _spin.setFromAxisAngle(_up, r.yaw);
      _dummy.quaternion.copy(_tilt).multiply(_spin);

      const scaleEase = easeOutBack(saturate(age / 0.2), 1.1);
      const sink = shatterT * shatterT * 0.5;
      _dummy.position.set(r.x, r.y - sink, r.z);
      _dummy.scale.set(
        r.radius * (0.55 + 0.45 * saturate(scaleEase)),
        r.height * Math.max(0.05, scaleEase),
        r.radius * (0.55 + 0.45 * saturate(scaleEase))
      );
      _dummy.updateMatrix();
      this.bladeMesh.setMatrixAt(i, _dummy.matrix);
    }

    this.bladeMesh.instanceMatrix.needsUpdate = true;
    this.birthAttr.needsUpdate = true;
    this.growAttr.needsUpdate = true;
    this.shatterAttr.needsUpdate = true;

    // Swirling snow mist & sparkling ice glitter inside the open crown
    if (collapseU < 0.75) {
      this.snowAccum += dt * 28 * (1 - collapseU);
      while (this.snowAccum >= 1) {
        this.snowAccum -= 1;
        const ang = Math.random() * TAU;
        const rad = Math.sqrt(Math.random()) * this.zoneRadius * 1.05;
        const sx = this.centerPos.x + Math.cos(ang) * rad;
        const sz = this.centerPos.z + Math.sin(ang) * rad;
        const sy = this.ctx.getGroundY(sx, sz) + 0.4 + Math.random() * 3.2;
        _pos.set(sx, sy, sz);
        // Gentle vortex swirl around the crown
        const swirl = 2.2;
        _vel.set(-Math.sin(ang) * swirl, (Math.random() - 0.35) * 1.4, Math.cos(ang) * swirl);
        const isGlitter = Math.random() < 0.55;
        this.ctx.particles.emit({
          channel: isGlitter ? 'soft' : 'smoke',
          position: _pos,
          velocity: _vel,
          color: isGlitter ? 0xffffff : 0xcdefff,
          life: isGlitter ? 0.65 + Math.random() * 0.5 : 0.9 + Math.random() * 0.6,
          size: isGlitter ? 0.16 + Math.random() * 0.24 : 1.1 + Math.random() * 1.2,
        });
      }
    }

    if (this.lightHandle) {
      _pos.set(this.centerPos.x, this.centerPos.y + 2.8, this.centerPos.z);
      const peak = 1 + Math.exp(-bloomAge * 4.5) * 1.3;
      const fadeOut = 1 - collapseU;
      this.ctx.lights.set(this.lightHandle, _pos, 0x67e8f9, 11.5 * peak * fadeOut, 22, dt);
    }
  }

  protected onStop(): void {
    this.bladeMesh.count = 0;
    this.fieldMesh.visible = false;
    this.veilMesh.visible = false;
    this.ringMesh.visible = false;
    this.ctx.lights.release(this.lightHandle);
    this.lightHandle = null;
  }
}
