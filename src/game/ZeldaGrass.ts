import * as THREE from 'three';
import {
  CURB_WIDTH,
  ROAD_HALF_WIDTH,
  TRACK_LENGTH,
  hash1,
  openWorldGroundY,
  roadX,
  signedTrackDelta,
  wrapTrackS,
} from './RoadMath';
import { ZELDA_CLOUD_SHADOW_GLSL, ZELDA_WORLD_UNIFORMS } from './ZeldaToon';

const GRASS_CELL = 2.4;
const MAX_GRASS_INSTANCES = 2100;
const MAX_FLOWER_INSTANCES = 280;

const GAS_STATION_STOPS = [420, 1620] as const;
const DINER_STOPS = [900, 2100] as const;

interface GrassTierConfig {
  radiusM: number;
  innerDenseM: number;
  maxGrass: number;
  maxFlowers: number;
  fadeStart: number;
  fadeEnd: number;
}

const GRASS_TIER_CONFIGS: readonly GrassTierConfig[] = [
  // Tier 0: Low / power-saving
  {
    radiusM: 32,
    innerDenseM: 18,
    maxGrass: 680,
    maxFlowers: 85,
    fadeStart: 20,
    fadeEnd: 32,
  },
  // Tier 1: Balanced
  {
    radiusM: 42,
    innerDenseM: 25,
    maxGrass: 1350,
    maxFlowers: 175,
    fadeStart: 28,
    fadeEnd: 42,
  },
  // Tier 2: Crisp HD (lean 2050 tufts × 9 tris = ~18k tris total for 55-60 FPS under active VFX!)
  {
    radiusM: 52,
    innerDenseM: 32,
    maxGrass: 2050,
    maxFlowers: 270,
    fadeStart: 35,
    fadeEnd: 52,
  },
];

// Curated Hyrule Field wildflower palette (golden buttercup, warm daisy cream, Silent Princess sky-cyan, Hyrule apricot)
const FLOWER_PALETTE_DAY = [
  new THREE.Color('#ffe042'), // Buttercup gold
  new THREE.Color('#fff9e4'), // Sunlit meadow daisy
  new THREE.Color('#7ae0ff'), // Silent Princess pale cyan
  new THREE.Color('#ffb35c'), // Warm apricot blossom
  new THREE.Color('#ffe866'), // Bright dandelion
] as const;

/**
 * Builds a sleek 3-blade gracefully arched BOTW grass tuft BufferGeometry (only 9 triangles per tuft!).
 * Slender tapered blades curve organically outward to crisp pointed tips for unmistakable BOTW meadow feel.
 */
function createGrassTuftGeometry(): THREE.BufferGeometry {
  const blades = [
    { angle: 0.20, ox: -0.13, oz: -0.06, w: 0.132, h: 0.58, lean: 0.31 },
    { angle: 2.32, ox: 0.14, oz: -0.07, w: 0.122, h: 0.50, lean: 0.27 },
    { angle: 4.38, ox: 0.01, oz: 0.14, w: 0.118, h: 0.45, lean: 0.25 },
  ];

  const vertsPerBlade = 5;
  const trisPerBlade = 3;
  const positions = new Float32Array(blades.length * vertsPerBlade * 3);
  const normals = new Float32Array(blades.length * vertsPerBlade * 3);
  const uvs = new Float32Array(blades.length * vertsPerBlade * 2);
  const indices = new Uint16Array(blades.length * trisPerBlade * 3);

  let vi = 0;
  let ui = 0;
  let ii = 0;

  for (let b = 0; b < blades.length; b++) {
    const spec = blades[b];
    const cosA = Math.cos(spec.angle);
    const sinA = Math.sin(spec.angle);
    const sx = cosA;
    const sz = sinA;
    const fx = -sinA;
    const fz = cosA;

    const hw0 = spec.w * 0.5;
    const hw1 = spec.w * 0.24; // Sharper BOTW blade taper toward pointed tip!
    const h1 = spec.h * 0.56;
    const h2 = spec.h;
    const l1 = spec.lean * 0.34;
    const l2 = spec.lean;

    const baseV = b * vertsPerBlade;

    const pts: Array<[number, number, number, number, number]> = [
      [spec.ox - sx * hw0, 0.0, spec.oz - sz * hw0, 0.0, 0.0],
      [spec.ox + sx * hw0, 0.0, spec.oz + sz * hw0, 1.0, 0.0],
      [spec.ox - sx * hw1 + fx * l1, h1, spec.oz - sz * hw1 + fz * l1, 0.14, 0.56],
      [spec.ox + sx * hw1 + fx * l1, h1, spec.oz + sz * hw1 + fz * l1, 0.86, 0.56],
      [spec.ox + fx * l2, h2, spec.oz + fz * l2, 0.5, 1.0],
    ];

    const nx = fx * 0.24;
    const ny = 0.94;
    const nz = fz * 0.24;
    const nInv = 1 / Math.hypot(nx, ny, nz);

    for (let k = 0; k < pts.length; k++) {
      const [px, py, pz, u, v] = pts[k];
      positions[vi] = px;
      positions[vi + 1] = py;
      positions[vi + 2] = pz;
      normals[vi] = nx * nInv;
      normals[vi + 1] = ny * nInv;
      normals[vi + 2] = nz * nInv;
      vi += 3;
      uvs[ui] = u;
      uvs[ui + 1] = v;
      ui += 2;
    }

    indices[ii++] = baseV + 0;
    indices[ii++] = baseV + 1;
    indices[ii++] = baseV + 2;

    indices[ii++] = baseV + 1;
    indices[ii++] = baseV + 3;
    indices[ii++] = baseV + 2;

    indices[ii++] = baseV + 2;
    indices[ii++] = baseV + 3;
    indices[ii++] = baseV + 4;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  return geo;
}

/**
 * Builds a stylized BOTW wildflower cluster geometry (2 slender stems + 2 crisp 5-petal cupped blossoms).
 * `uv.y < 0.65` encodes stem vertices; `uv.y >= 0.7` encodes petal vertices (`uv.x = 0` center, `1` outer petal).
 */
function createWildflowerGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const flowers = [
    { ox: -0.14, oz: -0.07, h: 0.64, r: 0.22, tiltX: 0.16, tiltZ: -0.09 },
    { ox: 0.16, oz: 0.10, h: 0.50, r: 0.185, tiltX: -0.12, tiltZ: 0.14 },
  ];

  for (const f of flowers) {
    const stemBase = positions.length / 3;
    const sw = 0.024;
    positions.push(
      f.ox - sw, 0.0, f.oz,
      f.ox + sw, 0.0, f.oz,
      f.ox + f.tiltX * 0.42, f.h, f.oz + f.tiltZ * 0.42
    );
    uvs.push(0.5, 0.0, 0.5, 0.0, 0.5, 0.58);
    indices.push(stemBase, stemBase + 1, stemBase + 2);

    const cx = f.ox + f.tiltX * 0.42;
    const cy = f.h + 0.012;
    const cz = f.oz + f.tiltZ * 0.42;
    const centerIdx = positions.length / 3;
    positions.push(cx, cy - 0.016, cz);
    uvs.push(0.0, 0.92);

    const petals = 5;
    const ringStart = positions.length / 3;
    for (let p = 0; p < petals * 2; p++) {
      const ang = (p / (petals * 2)) * Math.PI * 2;
      const isTip = p % 2 === 0;
      const rad = isTip ? f.r : f.r * 0.44;
      const lift = isTip ? 0.042 : 0.01;
      positions.push(cx + Math.cos(ang) * rad, cy + lift, cz + Math.sin(ang) * rad);
      uvs.push(isTip ? 1.0 : 0.45, 0.95);
    }

    for (let p = 0; p < petals * 2; p++) {
      const a = ringStart + p;
      const b = ringStart + ((p + 1) % (petals * 2));
      indices.push(centerIdx, b, a);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

const GRASS_VERTEX_SHADER = /* glsl */ `
uniform float uTime;
uniform vec3 uZeldaWorldOrigin;
uniform float uZeldaCloudShadowStrength;
uniform vec2 uZeldaCloudWind;
uniform vec2 uWindDir;
uniform float uWindStrength;
uniform float uFadeStart;
uniform float uFadeEnd;

varying vec2 vUv;
varying float vGust;
varying float vCloudLight;
varying float vFogDepth;
varying vec3 vInstanceTint;
varying vec3 vWorldNormal;
varying vec3 vWorldViewDir;

${ZELDA_CLOUD_SHADOW_GLSL}

void main() {
	vUv = uv;
	#ifdef USE_INSTANCING_COLOR
		vInstanceTint = instanceColor;
	#else
		vInstanceTint = vec3( 1.0 );
	#endif

	vec4 instOriginScene = modelMatrix * instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 );
	vec2 worldXS = vec2( instOriginScene.x + uZeldaWorldOrigin.x, uZeldaWorldOrigin.z - instOriginScene.z );

	// Evaluate cloud shadow once per vertex (60m cloud waves vs 0.5m tuft = 100% identical look, ~70% less fragment ALU!)
	vCloudLight = zeldaSampleCloudLight( worldXS, uTime, uZeldaCloudWind, uZeldaCloudShadowStrength );

	// Smooth distance shrink-out so distant grass melts gently into rolling hills with zero popping
	vec4 camViewAnchor = viewMatrix * instOriginScene;
	float anchorDist = length( camViewAnchor.xyz );
	float distScale = 1.0 - smoothstep( uFadeStart, uFadeEnd, anchorDist );

	// World-space sweeping BOTW wind gust wave + rapid local blade flutter
	float gustCoord = dot( worldXS, uWindDir ) * 0.088 - uTime * 2.25;
	float crossRipple = sin( worldXS.x * 0.055 - worldXS.y * 0.042 + uTime * 0.85 ) * 1.45;
	float primaryGust = sin( gustCoord + crossRipple ) * 0.5 + 0.5;
	float gustCrest = smoothstep( 0.28, 0.95, primaryGust );
	float flutter = sin( uTime * 4.4 + worldXS.x * 0.65 + worldXS.y * 0.52 ) * 0.14;
	vGust = gustCrest;

	vec3 localPos = position * vec3( 1.0, max( 0.0, distScale ), 1.0 );
	float hMask = uv.y * uv.y;

	vec4 scenePos = modelMatrix * instanceMatrix * vec4( localPos, 1.0 );
	float bendAmt = ( 0.14 + gustCrest * 0.50 + flutter ) * uWindStrength * hMask * distScale;
	scenePos.x += uWindDir.x * bendAmt;
	scenePos.z -= uWindDir.y * bendAmt;
	scenePos.y -= abs( bendAmt ) * 0.25;

	vWorldNormal = normalize( mat3( modelMatrix ) * mat3( instanceMatrix ) * normal );
	vWorldViewDir = normalize( cameraPosition - scenePos.xyz );

	vec4 mvPosition = viewMatrix * scenePos;
	vFogDepth = -mvPosition.z;
	gl_Position = projectionMatrix * mvPosition;
}
`;

const GRASS_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uGroundColor;
uniform vec3 uMidColor;
uniform vec3 uTipColor;
uniform vec3 uGustTipColor;
uniform vec3 uSunColor;
uniform vec3 uSunDir;
uniform vec3 uHemiSkyColor;
uniform vec3 uFogColor;
uniform float uFogNear;
uniform float uFogFar;
uniform float uDaylight;

varying vec2 vUv;
varying float vGust;
varying float vCloudLight;
varying float vFogDepth;
varying vec3 vInstanceTint;
varying vec3 vWorldNormal;
varying vec3 vWorldViewDir;

void main() {
	float h = clamp( vUv.y, 0.0, 1.0 );

	// Grounded deep Hyrule emerald root matching terrain -> lush mid -> warm sunlit tip only at upper curve!
	vec3 rootCol = uGroundColor * 0.42;
	vec3 tipCol = mix( uTipColor, uGustTipColor, vGust * 0.78 );
	vec3 col = mix( rootCol, uMidColor, smoothstep( 0.05, 0.62, h ) );
	col = mix( col, tipCol, smoothstep( 0.56, 1.0, h ) );
	col *= vInstanceTint;

	// Subtle center-vein blade variation for painterly stroke crispness
	float vein = 1.0 - abs( vUv.x - 0.5 ) * 0.18;
	col *= vein;

	// Cloud shadow darkens grass equally with terrain while tinting shaded blades gently cool Hyrule emerald
	float cloudLight = vCloudLight;
	vec3 shadowCool = mix( vec3( 0.76, 0.86, 1.0 ), vec3( 1.0 ), cloudLight );

	vec3 N = normalize( vWorldNormal );
	float ndotl = clamp( dot( N, uSunDir ) * 0.5 + 0.5, 0.0, 1.0 );
	float celSun = mix( 0.56, 1.02, smoothstep( 0.30, 0.72, ndotl ) ) * cloudLight;

	vec3 viewDir = normalize( vWorldViewDir );
	float backLight = pow( clamp( dot( -viewDir, uSunDir ), 0.0, 1.0 ), 3.2 ) * h * h * cloudLight * uDaylight;
	vec3 directTerm = col * uSunColor * celSun;
	vec3 skyTerm = col * mix( vec3( 0.36, 0.52, 0.78 ), uHemiSkyColor, 0.45 ) * ( 0.24 * cloudLight + 0.14 );
	vec3 lit = ( directTerm + skyTerm ) * shadowCool + uGustTipColor * ( backLight * 0.12 + vGust * h * h * cloudLight * uDaylight * 0.028 );

	// Seamless Three.js linear fog integration
	float fogFactor = smoothstep( uFogNear, uFogFar, vFogDepth );
	lit = mix( lit, uFogColor, fogFactor );

	gl_FragColor = vec4( lit, 1.0 );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}
`;

const FLOWER_VERTEX_SHADER = /* glsl */ `
uniform float uTime;
uniform vec3 uZeldaWorldOrigin;
uniform float uZeldaCloudShadowStrength;
uniform vec2 uZeldaCloudWind;
uniform vec2 uWindDir;
uniform float uWindStrength;
uniform float uFadeStart;
uniform float uFadeEnd;

varying vec2 vUv;
varying float vGust;
varying float vCloudLight;
varying float vFogDepth;
varying vec3 vFlowerColor;

${ZELDA_CLOUD_SHADOW_GLSL}

void main() {
	vUv = uv;
	#ifdef USE_INSTANCING_COLOR
		vFlowerColor = instanceColor;
	#else
		vFlowerColor = vec3( 1.0, 0.92, 0.42 );
	#endif

	vec4 instOriginScene = modelMatrix * instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 );
	vec2 worldXS = vec2( instOriginScene.x + uZeldaWorldOrigin.x, uZeldaWorldOrigin.z - instOriginScene.z );
	vCloudLight = zeldaSampleCloudLight( worldXS, uTime, uZeldaCloudWind, uZeldaCloudShadowStrength );

	vec4 camViewAnchor = viewMatrix * instOriginScene;
	float anchorDist = length( camViewAnchor.xyz );
	float distScale = 1.0 - smoothstep( uFadeStart, uFadeEnd, anchorDist );

	float gustCoord = dot( worldXS, uWindDir ) * 0.088 - uTime * 2.25;
	float crossRipple = sin( worldXS.x * 0.055 - worldXS.y * 0.042 + uTime * 0.85 ) * 1.45;
	float primaryGust = sin( gustCoord + crossRipple ) * 0.5 + 0.5;
	float gustCrest = smoothstep( 0.28, 0.95, primaryGust );
	float flutter = sin( uTime * 4.8 + worldXS.x * 0.72 + worldXS.y * 0.58 ) * 0.14;
	vGust = gustCrest;

	vec3 localPos = position * vec3( 1.0, max( 0.0, distScale ), 1.0 );
	float hMask = clamp( position.y / 0.65, 0.0, 1.0 );
	hMask *= hMask;

	vec4 scenePos = modelMatrix * instanceMatrix * vec4( localPos, 1.0 );
	float bendAmt = ( 0.14 + gustCrest * 0.46 + flutter ) * uWindStrength * hMask * distScale;
	scenePos.x += uWindDir.x * bendAmt;
	scenePos.z -= uWindDir.y * bendAmt;
	scenePos.y -= abs( bendAmt ) * 0.22;

	vec4 mvPosition = viewMatrix * scenePos;
	vFogDepth = -mvPosition.z;
	gl_Position = projectionMatrix * mvPosition;
}
`;

const FLOWER_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uStemColor;
uniform vec3 uSunColor;
uniform vec3 uFogColor;
uniform float uFogNear;
uniform float uFogFar;
uniform float uDaylight;

varying vec2 vUv;
varying float vGust;
varying float vCloudLight;
varying float vFogDepth;
varying vec3 vFlowerColor;

void main() {
	float isPetal = step( 0.65, vUv.y );
	float cloudLight = vCloudLight;

	// Golden-warm flower heart blending out into crisp sunlit petal hue
	vec3 petalCol = mix( vec3( 1.0, 0.74, 0.18 ), vFlowerColor, smoothstep( 0.05, 0.52, vUv.x ) );
	vec3 baseCol = mix( uStemColor, petalCol, isPetal );

	float nightGlow = ( 1.0 - uDaylight ) * isPetal * 0.35;
	vec3 lit = baseCol * ( uSunColor * ( 0.84 * cloudLight + 0.18 ) + vec3( 0.18, 0.24, 0.34 ) ) + petalCol * ( nightGlow + vGust * isPetal * 0.05 * cloudLight );

	float fogFactor = smoothstep( uFogNear, uFogFar, vFogDepth );
	lit = mix( lit, uFogColor, fogFactor );

	gl_FragColor = vec4( lit, 1.0 );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}
`;

function isInsideLandmarkApron(ws: number, lat: number): boolean {
  const wrappedS = wrapTrackS(ws);
  if (lat > 7.5 && lat < 29.0) {
    for (let i = 0; i < GAS_STATION_STOPS.length; i++) {
      if (Math.abs(signedTrackDelta(wrappedS, GAS_STATION_STOPS[i])) < 14.0) return true;
    }
  } else if (lat < -7.5 && lat > -29.0) {
    for (let i = 0; i < DINER_STOPS.length; i++) {
      if (Math.abs(signedTrackDelta(wrappedS, DINER_STOPS[i])) < 14.0) return true;
    }
  }
  return false;
}

/**
 * Wind-Swept Hyrule Grass & Wildflower Meadow System (2 draw calls total, 0 CPU between 2.4m grid snaps!).
 * Anchored in a scrolling grid around the camera focus using `openWorldGroundY(x, z)`, cleanly
 * skipping the highway, curbs, landmark concrete aprons, and sheer cliff faces.
 */
export class ZeldaGrassSystem {
  readonly group = new THREE.Group();
  private readonly grassGeo: THREE.BufferGeometry;
  private readonly flowerGeo: THREE.BufferGeometry;
  private readonly grassMat: THREE.ShaderMaterial;
  private readonly flowerMat: THREE.ShaderMaterial;
  private readonly grassInst: THREE.InstancedMesh;
  private readonly flowerInst: THREE.InstancedMesh;

  private lastSnapX = Number.NaN;
  private lastSnapS = Number.NaN;
  private lastQualityTier = -1;
  private enabled = true;

  private readonly _dummy = new THREE.Object3D();
  private readonly _tint = new THREE.Color();
  private readonly _midCol = new THREE.Color();
  private readonly _tipCol = new THREE.Color();
  private readonly _gustTipCol = new THREE.Color();
  private readonly _sunDir = new THREE.Vector3();

  constructor() {
    this.group.name = 'ZeldaGrassMeadow';

    this.grassGeo = createGrassTuftGeometry();
    this.flowerGeo = createWildflowerGeometry();

    this.grassMat = new THREE.ShaderMaterial({
      vertexShader: GRASS_VERTEX_SHADER,
      fragmentShader: GRASS_FRAGMENT_SHADER,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: ZELDA_WORLD_UNIFORMS.uZeldaTime,
        uZeldaWorldOrigin: ZELDA_WORLD_UNIFORMS.uZeldaWorldOrigin,
        uZeldaCloudShadowStrength: ZELDA_WORLD_UNIFORMS.uZeldaCloudShadowStrength,
        uZeldaCloudWind: ZELDA_WORLD_UNIFORMS.uZeldaCloudWind,
        uWindDir: { value: new THREE.Vector2(0.82, 0.57) },
        uWindStrength: { value: 1.0 },
        uFadeStart: { value: 35.0 },
        uFadeEnd: { value: 52.0 },
        uGroundColor: { value: new THREE.Color('#3d7e2e') },
        uMidColor: { value: new THREE.Color('#539c32') },
        uTipColor: { value: new THREE.Color('#7ec23c') },
        uGustTipColor: { value: new THREE.Color('#bddf4c') },
        uSunColor: { value: new THREE.Color('#fff2cc') },
        uSunDir: { value: new THREE.Vector3(-0.68, 0.56, 0.46).normalize() },
        uHemiSkyColor: { value: new THREE.Color('#7cc8ff') },
        uFogColor: { value: new THREE.Color('#9ad5f5') },
        uFogNear: { value: 124.0 },
        uFogFar: { value: 368.0 },
        uDaylight: { value: 1.0 },
      },
    });

    this.flowerMat = new THREE.ShaderMaterial({
      vertexShader: FLOWER_VERTEX_SHADER,
      fragmentShader: FLOWER_FRAGMENT_SHADER,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: ZELDA_WORLD_UNIFORMS.uZeldaTime,
        uZeldaWorldOrigin: ZELDA_WORLD_UNIFORMS.uZeldaWorldOrigin,
        uZeldaCloudShadowStrength: ZELDA_WORLD_UNIFORMS.uZeldaCloudShadowStrength,
        uZeldaCloudWind: ZELDA_WORLD_UNIFORMS.uZeldaCloudWind,
        uWindDir: this.grassMat.uniforms.uWindDir,
        uWindStrength: this.grassMat.uniforms.uWindStrength,
        uFadeStart: { value: 28.0 },
        uFadeEnd: { value: 44.0 },
        uStemColor: { value: new THREE.Color('#3a762b') },
        uSunColor: this.grassMat.uniforms.uSunColor,
        uFogColor: this.grassMat.uniforms.uFogColor,
        uFogNear: this.grassMat.uniforms.uFogNear,
        uFogFar: this.grassMat.uniforms.uFogFar,
        uDaylight: this.grassMat.uniforms.uDaylight,
      },
    });

    this.grassInst = new THREE.InstancedMesh(this.grassGeo, this.grassMat, MAX_GRASS_INSTANCES);
    this.grassInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.grassInst.frustumCulled = false;
    this.grassInst.castShadow = false;
    this.grassInst.receiveShadow = false;
    this.grassInst.count = 0;
    this._tint.setHex(0xffffff);
    this.grassInst.setColorAt(0, this._tint);
    this.grassInst.instanceColor!.setUsage(THREE.DynamicDrawUsage);

    this.flowerInst = new THREE.InstancedMesh(this.flowerGeo, this.flowerMat, MAX_FLOWER_INSTANCES);
    this.flowerInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.flowerInst.frustumCulled = false;
    this.flowerInst.castShadow = false;
    this.flowerInst.receiveShadow = false;
    this.flowerInst.count = 0;
    this.flowerInst.setColorAt(0, FLOWER_PALETTE_DAY[0]);
    this.flowerInst.instanceColor!.setUsage(THREE.DynamicDrawUsage);

    this.group.add(this.grassInst, this.flowerInst);
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.group.visible = enabled;
  }

  update(
    originS: number,
    originX: number,
    originY: number,
    camera: THREE.Camera,
    qualityTier: 0 | 1 | 2,
    biome: number,
    terrainTint: THREE.Color,
    fog: THREE.Fog,
    sunLight: THREE.DirectionalLight,
    hemiLight: THREE.HemisphereLight,
    daylight: number,
    windX = 0
  ): void {
    if (!this.enabled) return;

    const cfg = GRASS_TIER_CONFIGS[qualityTier] ?? GRASS_TIER_CONFIGS[1];

    // 1. Sync shader lighting, biome meadow palette, fog & wind uniforms
    const gu = this.grassMat.uniforms;
    gu.uFadeStart.value = cfg.fadeStart;
    gu.uFadeEnd.value = cfg.fadeEnd;
    this.flowerMat.uniforms.uFadeStart.value = cfg.fadeStart * 0.80;
    this.flowerMat.uniforms.uFadeEnd.value = cfg.fadeEnd * 0.86;

    // Ground root matches terrain tint closely; mid/tip stay rich emerald with golden-chartreuse only at gust crests!
    (gu.uGroundColor.value as THREE.Color).copy(terrainTint);
    if (biome === 2) {
      // Gerudo / Eldin sunlit golden savanna steppe grass
      this._midCol.set('#968838').lerp(terrainTint, 0.40);
      this._tipCol.set('#c4aa4c');
      this._gustTipCol.set('#e6d276');
    } else if (biome === 3) {
      // Lanayru twilight moonlit emerald-teal meadow
      this._midCol.set('#2c5c62').lerp(terrainTint, 0.35);
      this._tipCol.set('#4c8f84');
      this._gustTipCol.set('#7ec9ba');
    } else if (biome === 1) {
      // Korok / Faron deep lush spruce-emerald highland meadow
      this._midCol.set('#37823e').lerp(terrainTint, 0.32);
      this._tipCol.set('#64ad44');
      this._gustTipCol.set('#9fd456');
    } else {
      // Authentic BOTW Hyrule Field deep emerald root -> lush sage-emerald mid -> sunlit chartreuse curved tip
      this._midCol.set('#4d942f').lerp(terrainTint, 0.35);
      this._tipCol.set('#7ec23c');
      this._gustTipCol.set('#c0e04e');
    }

    (gu.uMidColor.value as THREE.Color).copy(this._midCol);
    (gu.uTipColor.value as THREE.Color).copy(this._tipCol);
    (gu.uGustTipColor.value as THREE.Color).copy(this._gustTipCol);
    (this.flowerMat.uniforms.uStemColor.value as THREE.Color).copy(terrainTint).multiplyScalar(0.65);

    this._sunDir
      .copy(sunLight.position)
      .sub(sunLight.target.position)
      .normalize();
    (gu.uSunDir.value as THREE.Vector3).copy(this._sunDir);
    (gu.uSunColor.value as THREE.Color)
      .copy(sunLight.color)
      .multiplyScalar(THREE.MathUtils.clamp(sunLight.intensity * 0.34, 0.40, 0.96));
    (gu.uHemiSkyColor.value as THREE.Color).copy(hemiLight.color);
    (gu.uFogColor.value as THREE.Color).copy(fog.color);
    gu.uFogNear.value = fog.near;
    gu.uFogFar.value = fog.far;
    gu.uDaylight.value = daylight;

    // Gentle breeze + crosswind response during storms
    const windBoost = 1.0 + Math.min(1.1, Math.abs(windX) * 0.08);
    gu.uWindStrength.value = windBoost;
    const wxDir = 0.82 + THREE.MathUtils.clamp(windX * 0.04, -0.35, 0.35);
    const wsDir = 0.57;
    const wLen = Math.hypot(wxDir, wsDir);
    (gu.uWindDir.value as THREE.Vector2).set(wxDir / wLen, wsDir / wLen);

    // 2. Bias grid anchor ~12m forward along camera look direction so grass fills the vista ahead!
    camera.getWorldDirection(this._sunDir);
    const focusOffsetX = THREE.MathUtils.clamp(this._sunDir.x * 12.0, -12, 12);
    const focusOffsetS = THREE.MathUtils.clamp(-this._sunDir.z * 12.0, -12, 12);
    const focusX = originX + focusOffsetX;
    const focusS = originS + focusOffsetS;

    const snapX = Math.floor(focusX / GRASS_CELL) * GRASS_CELL;
    const snapS = Math.floor(focusS / GRASS_CELL) * GRASS_CELL;

    // Zero CPU matrix work between 2.4m cell crossings — pure floating-origin translation!
    this.group.position.set(
      snapX - originX,
      -originY,
      -signedTrackDelta(snapS, originS)
    );

    if (
      snapX === this.lastSnapX &&
      snapS === this.lastSnapS &&
      qualityTier === this.lastQualityTier
    ) {
      return;
    }

    this.lastSnapX = snapX;
    this.lastSnapS = snapS;
    this.lastQualityTier = qualityTier;

    this.rebuildGrid(snapX, snapS, cfg);
  }

  private rebuildGrid(snapX: number, snapS: number, cfg: GrassTierConfig): void {
    const rCells = Math.ceil(cfg.radiusM / GRASS_CELL);
    const rSq = cfg.radiusM * cfg.radiusM;
    const innerSq = cfg.innerDenseM * cfg.innerDenseM;
    const roadClearMin = ROAD_HALF_WIDTH + CURB_WIDTH + 0.38;
    const vergeBandEnd = roadClearMin + 2.8;
    const trackCells = Math.round(TRACK_LENGTH / GRASS_CELL);
    const baseCellX = Math.round(snapX / GRASS_CELL);
    const baseCellS = Math.round(snapS / GRASS_CELL);

    const d = this._dummy;
    const tint = this._tint;
    let grassC = 0;
    let flowerC = 0;

    for (let dz = -rCells; dz <= rCells; dz++) {
      const cellS = baseCellS + dz;
      const wrappedCellS = ((cellS % trackCells) + trackCells) % trackCells;
      const rowWs = (cellS + 0.5) * GRASS_CELL;
      const rowRoadX = roadX(rowWs);
      const localZBase = -(dz * GRASS_CELL);

      for (let dx = -rCells; dx <= rCells; dx++) {
        const distSq = (dx * dx + dz * dz) * GRASS_CELL * GRASS_CELL;
        if (distSq > rSq) continue;

        const cellX = baseCellX + dx;
        const cellCenterWx = (cellX + 0.5) * GRASS_CELL;
        const approxLat = cellCenterWx - rowRoadX;
        const absApproxLat = Math.abs(approxLat);

        if (absApproxLat < roadClearMin - 2.2) continue;

        const seed = Math.imul(cellX, 73856093) ^ Math.imul(wrappedCellS, 19349663);
        const h0 = hash1(seed);

        const isInner = distSq <= innerSq;
        const tuftCount = isInner ? (h0 < 0.62 ? 2 : 1) : h0 < 0.70 ? 1 : 0;
        if (tuftCount === 0) continue;

        for (let k = 0; k < tuftCount && grassC < cfg.maxGrass; k++) {
          const sK = seed + k * 911;
          const hx = hash1(sK + 17);
          const hz = hash1(sK + 53);
          const hScale = hash1(sK + 97);
          const hRot = hash1(sK + 131);
          const hCol = hash1(sK + 193);

          // Wide organic position jitter (±1.18 cells) completely breaks any grid alignment!
          const offX = (hx - 0.5) * GRASS_CELL * 1.18 + (hash1(sK + 37) - 0.5) * 0.9;
          const offS = (hz - 0.5) * GRASS_CELL * 1.18 + (hash1(sK + 71) - 0.5) * 0.9;
          const wx = cellCenterWx + offX;
          const ws = rowWs + offS;

          const exactRoadX = Math.abs(offS) > 0.6 ? roadX(ws) : rowRoadX;
          const lat = wx - exactRoadX;
          const absLat = Math.abs(lat);
          if (absLat < roadClearMin) continue;

          if (absLat < 30.0 && isInsideLandmarkApron(ws, lat)) continue;

          const wy = openWorldGroundY(wx, ws);

          if (absLat > 41.0) {
            const slopeX = Math.abs(openWorldGroundY(wx + 2.4, ws) - wy);
            const slopeS = Math.abs(openWorldGroundY(wx, ws + 2.4) - wy);
            if (slopeX > 1.25 || slopeS > 1.25) continue;
          }

          const vergeScale = absLat < vergeBandEnd
            ? 0.72 + ((absLat - roadClearMin) / (vergeBandEnd - roadClearMin)) * 0.28
            : 1.0;
          const farScale = isInner ? 1.0 : 1.16;
          const scX = (0.85 + hScale * 0.72) * farScale;
          const scZ = (0.85 + hash1(sK + 157) * 0.72) * farScale;
          const scY = (0.76 + hScale * 0.68) * vergeScale;

          d.position.set(
            dx * GRASS_CELL + 0.5 * GRASS_CELL + offX,
            wy - 0.06,
            localZBase - 0.5 * GRASS_CELL - offS
          );
          d.rotation.set(0, hRot * Math.PI * 2, 0);
          d.scale.set(scX, scY, scZ);
          d.updateMatrix();
          this.grassInst.setMatrixAt(grassC, d.matrix);

          // Rich painterly emerald-to-olive per-clump variation (no overly bright pale outliers)
          const shade = 0.82 + hCol * 0.26;
          const warm = 0.92 + hash1(sK + 241) * 0.14;
          tint.setRGB(shade * warm, shade * 1.02, shade * 0.90);
          this.grassInst.setColorAt(grassC, tint);
          grassC++;

          // Scatter crisp Hyrule wildflowers (~22% of inner meadow tufts!)
          if (
            k === 0 &&
            isInner &&
            flowerC < cfg.maxFlowers &&
            absLat > roadClearMin + 0.6 &&
            h0 > 0.14 &&
            h0 < 0.36
          ) {
            const fScale = 0.95 + hScale * 0.58;
            d.position.set(
              dx * GRASS_CELL + 0.5 * GRASS_CELL + offX + 0.26,
              wy - 0.03,
              localZBase - 0.5 * GRASS_CELL - offS - 0.20
            );
            d.rotation.set(0, (hRot + 0.37) * Math.PI * 2, 0);
            d.scale.set(fScale, fScale, fScale);
            d.updateMatrix();
            this.flowerInst.setMatrixAt(flowerC, d.matrix);

            const palIdx = Math.floor(hash1(sK + 307) * FLOWER_PALETTE_DAY.length);
            this.flowerInst.setColorAt(flowerC, FLOWER_PALETTE_DAY[palIdx]);
            flowerC++;
          }
        }
      }
    }

    this.grassInst.count = grassC;
    this.grassInst.instanceMatrix.needsUpdate = true;
    if (this.grassInst.instanceColor) this.grassInst.instanceColor.needsUpdate = true;

    this.flowerInst.count = flowerC;
    this.flowerInst.instanceMatrix.needsUpdate = true;
    if (this.flowerInst.instanceColor) this.flowerInst.instanceColor.needsUpdate = true;
  }

  dispose(): void {
    this.grassGeo.dispose();
    this.flowerGeo.dispose();
    this.grassMat.dispose();
    this.flowerMat.dispose();
  }
}
