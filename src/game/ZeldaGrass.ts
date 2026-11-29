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

const GRASS_CELL = 2.6;
const MAX_GRASS_INSTANCES = 3200;
const MAX_FLOWER_INSTANCES = 480;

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
    radiusM: 38,
    innerDenseM: 20,
    maxGrass: 920,
    maxFlowers: 130,
    fadeStart: 24,
    fadeEnd: 38,
  },
  // Tier 1: Balanced
  {
    radiusM: 50,
    innerDenseM: 28,
    maxGrass: 1950,
    maxFlowers: 280,
    fadeStart: 34,
    fadeEnd: 50,
  },
  // Tier 2: Crisp HD
  {
    radiusM: 62,
    innerDenseM: 35,
    maxGrass: 3200,
    maxFlowers: 460,
    fadeStart: 44,
    fadeEnd: 62,
  },
];

// Curated Hyrule Field wildflower palette (golden buttercup, warm daisy cream, Silent Princess sky-cyan, Hyrule poppy-coral)
const FLOWER_PALETTE_DAY = [
  new THREE.Color('#ffe45c'), // Buttercup gold
  new THREE.Color('#fff9e2'), // Sunlit meadow daisy
  new THREE.Color('#8ee6ff'), // Silent Princess pale cyan
  new THREE.Color('#ffbd6b'), // Warm apricot blossom
  new THREE.Color('#ffe97a'), // Bright dandelion
] as const;

/**
 * Builds a sculptural 4-blade arched BOTW grass tuft BufferGeometry (12 triangles per tuft).
 * Each blade has 2 vertical segments (base -> curved mid -> pointed tip) for silky wind-gust bending
 * and subtle horizontal offset so each instance reads as a lush painterly cluster from every angle.
 */
function createGrassTuftGeometry(): THREE.BufferGeometry {
  const blades = [
    { angle: 0.15, ox: -0.14, oz: -0.06, w: 0.19, h: 0.72, lean: 0.20 },
    { angle: 1.72, ox: 0.12, oz: -0.11, w: 0.18, h: 0.64, lean: 0.18 },
    { angle: 3.30, ox: 0.13, oz: 0.13, w: 0.17, h: 0.68, lean: 0.22 },
    { angle: 4.88, ox: -0.11, oz: 0.12, w: 0.16, h: 0.54, lean: 0.15 },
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
    // Blade width vector (side) and outward arch vector (fwd)
    const sx = cosA;
    const sz = sinA;
    const fx = -sinA;
    const fz = cosA;

    const hw0 = spec.w * 0.5;
    const hw1 = spec.w * 0.34;
    const h1 = spec.h * 0.54;
    const h2 = spec.h;
    const l1 = spec.lean * 0.38;
    const l2 = spec.lean;

    const baseV = b * vertsPerBlade;

    // 5 vertices: 0=baseL, 1=baseR, 2=midL, 3=midR, 4=tip
    const pts: Array<[number, number, number, number, number]> = [
      [spec.ox - sx * hw0, 0.0, spec.oz - sz * hw0, 0.0, 0.0],
      [spec.ox + sx * hw0, 0.0, spec.oz + sz * hw0, 1.0, 0.0],
      [spec.ox - sx * hw1 + fx * l1, h1, spec.oz - sz * hw1 + fz * l1, 0.12, 0.54],
      [spec.ox + sx * hw1 + fx * l1, h1, spec.oz + sz * hw1 + fz * l1, 0.88, 0.54],
      [spec.ox + fx * l2, h2, spec.oz + fz * l2, 0.5, 1.0],
    ];

    // Upward-biased dome normal so grass blends smoothly with terrain lighting without dark backfaces
    const nx = fx * 0.26;
    const ny = 0.93;
    const nz = fz * 0.26;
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

    // Lower quad (2 tris) + upper tip tri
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
 * Builds a stylized BOTW wildflower cluster geometry (2 slender stems + 2 5-petal cupped blossoms).
 * `uv.y < 0.65` encodes stem vertices; `uv.y >= 0.7` encodes petal vertices (`uv.x = 0` center, `1` outer petal).
 */
function createWildflowerGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const flowers = [
    { ox: -0.12, oz: -0.06, h: 0.66, r: 0.175, tiltX: 0.14, tiltZ: -0.08 },
    { ox: 0.14, oz: 0.09, h: 0.52, r: 0.145, tiltX: -0.11, tiltZ: 0.13 },
  ];

  for (const f of flowers) {
    // 1. Slender tapered stem (1 triangle)
    const stemBase = positions.length / 3;
    const sw = 0.026;
    positions.push(
      f.ox - sw, 0.0, f.oz,
      f.ox + sw, 0.0, f.oz,
      f.ox + f.tiltX * 0.4, f.h, f.oz + f.tiltZ * 0.4
    );
    uvs.push(0.5, 0.0, 0.5, 0.0, 0.5, 0.58);
    indices.push(stemBase, stemBase + 1, stemBase + 2);

    // 2. Cupped 5-petal star blossom at top of stem
    const cx = f.ox + f.tiltX * 0.4;
    const cy = f.h + 0.01;
    const cz = f.oz + f.tiltZ * 0.4;
    const centerIdx = positions.length / 3;
    positions.push(cx, cy - 0.015, cz);
    uvs.push(0.0, 0.92);

    const petals = 5;
    const ringStart = positions.length / 3;
    for (let p = 0; p < petals * 2; p++) {
      const ang = (p / (petals * 2)) * Math.PI * 2;
      const isTip = p % 2 === 0;
      const rad = isTip ? f.r : f.r * 0.44;
      const lift = isTip ? 0.036 : 0.008;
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
uniform vec2 uWindDir;
uniform float uWindStrength;
uniform float uFadeStart;
uniform float uFadeEnd;

varying vec2 vUv;
varying float vGust;
varying float vFogDepth;
varying vec2 vWorldXS;
varying vec3 vInstanceTint;
varying vec3 vWorldNormal;
varying vec3 vWorldViewDir;

void main() {
	vUv = uv;
	#ifdef USE_INSTANCING_COLOR
		vInstanceTint = instanceColor;
	#else
		vInstanceTint = vec3( 1.0 );
	#endif

	// Base anchor of this tuft in scene space (floating origin)
	vec4 instOriginScene = modelMatrix * instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 );
	vec2 worldXS = vec2( instOriginScene.x + uZeldaWorldOrigin.x, uZeldaWorldOrigin.z - instOriginScene.z );
	vWorldXS = worldXS;

	// Smooth distance shrink-out so distant grass melts gently into rolling hills with zero popping
	vec4 camViewAnchor = viewMatrix * instOriginScene;
	float anchorDist = length( camViewAnchor.xyz );
	float distScale = 1.0 - smoothstep( uFadeStart, uFadeEnd, anchorDist );

	// World-space sweeping BOTW wind gust wave + rapid local blade flutter
	float gustCoord = dot( worldXS, uWindDir ) * 0.088 - uTime * 2.25;
	float crossRipple = sin( worldXS.x * 0.055 - worldXS.y * 0.042 + uTime * 0.85 ) * 1.45;
	float primaryGust = sin( gustCoord + crossRipple ) * 0.5 + 0.5;
	float gustCrest = smoothstep( 0.22, 0.94, primaryGust );
	float flutter = sin( uTime * 4.4 + worldXS.x * 0.65 + worldXS.y * 0.52 ) * 0.16;
	vGust = gustCrest;

	vec3 localPos = position * vec3( 1.0, max( 0.0, distScale ), 1.0 );
	float hMask = uv.y * uv.y; // Quadratic root-locked bend!

	// Transform local tuft vertex into scene space before applying world-aligned wind displacement
	vec4 scenePos = modelMatrix * instanceMatrix * vec4( localPos, 1.0 );
	float bendAmt = ( 0.16 + gustCrest * 0.54 + flutter ) * uWindStrength * hMask * distScale;
	scenePos.x += uWindDir.x * bendAmt;
	scenePos.z -= uWindDir.y * bendAmt; // +worldS is -sceneZ
	scenePos.y -= abs( bendAmt ) * 0.24; // Preserve blade arc length when bending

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
uniform float uTime;
uniform float uZeldaCloudShadowStrength;
uniform vec2 uZeldaCloudWind;
uniform float uDaylight;

varying vec2 vUv;
varying float vGust;
varying float vFogDepth;
varying vec2 vWorldXS;
varying vec3 vInstanceTint;
varying vec3 vWorldNormal;
varying vec3 vWorldViewDir;

${ZELDA_CLOUD_SHADOW_GLSL}

void main() {
	float h = clamp( vUv.y, 0.0, 1.0 );

	// Ground-color matched root (with subtle root AO matching terrainMap linear luminance) -> emerald mid -> chartreuse tip!
	vec3 rootCol = uGroundColor * 0.56;
	vec3 tipCol = mix( uTipColor, uGustTipColor, vGust * 0.90 );
	vec3 col = mix( rootCol, uMidColor, smoothstep( 0.0, 0.46, h ) );
	col = mix( col, tipCol, smoothstep( 0.34, 1.0, h ) );
	col *= vInstanceTint;

	// Subtle center-vein blade variation for painterly stroke crispness
	float vein = 1.0 - abs( vUv.x - 0.5 ) * 0.16;
	col *= vein;

	// World-space drifting cloud shadows synced identically with terrain & highway!
	float cloudLight = zeldaSampleCloudLight( vWorldXS, uTime, uZeldaCloudWind, uZeldaCloudShadowStrength );

	// Soft BOTW sunlit + cool sky ambient shading + warm backlit blade translucency (1/PI calibrated to MeshToonMaterial!)
	vec3 N = normalize( vWorldNormal );
	float ndotl = clamp( dot( N, uSunDir ) * 0.5 + 0.5, 0.0, 1.0 );
	float celSun = mix( 0.58, 1.04, smoothstep( 0.30, 0.70, ndotl ) ) * cloudLight;

	vec3 viewDir = normalize( vWorldViewDir );
	float backLight = pow( clamp( dot( -viewDir, uSunDir ), 0.0, 1.0 ), 3.0 ) * h * cloudLight * uDaylight;
	vec3 directTerm = col * uSunColor * celSun;
	vec3 skyTerm = col * mix( vec3( 0.42, 0.60, 0.88 ), uHemiSkyColor, 0.55 ) * ( 0.34 + 0.14 * ( 1.0 - cloudLight ) );
	vec3 lit = directTerm + skyTerm + uGustTipColor * ( backLight * 0.24 + vGust * h * cloudLight * uDaylight * 0.09 );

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
uniform vec2 uWindDir;
uniform float uWindStrength;
uniform float uFadeStart;
uniform float uFadeEnd;

varying vec2 vUv;
varying float vGust;
varying float vFogDepth;
varying vec2 vWorldXS;
varying vec3 vFlowerColor;

void main() {
	vUv = uv;
	#ifdef USE_INSTANCING_COLOR
		vFlowerColor = instanceColor;
	#else
		vFlowerColor = vec3( 1.0, 0.92, 0.42 );
	#endif

	vec4 instOriginScene = modelMatrix * instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 );
	vec2 worldXS = vec2( instOriginScene.x + uZeldaWorldOrigin.x, uZeldaWorldOrigin.z - instOriginScene.z );
	vWorldXS = worldXS;

	vec4 camViewAnchor = viewMatrix * instOriginScene;
	float anchorDist = length( camViewAnchor.xyz );
	float distScale = 1.0 - smoothstep( uFadeStart, uFadeEnd, anchorDist );

	float gustCoord = dot( worldXS, uWindDir ) * 0.088 - uTime * 2.25;
	float crossRipple = sin( worldXS.x * 0.055 - worldXS.y * 0.042 + uTime * 0.85 ) * 1.45;
	float primaryGust = sin( gustCoord + crossRipple ) * 0.5 + 0.5;
	float gustCrest = smoothstep( 0.22, 0.94, primaryGust );
	float flutter = sin( uTime * 4.8 + worldXS.x * 0.72 + worldXS.y * 0.58 ) * 0.14;
	vGust = gustCrest;

	vec3 localPos = position * vec3( 1.0, max( 0.0, distScale ), 1.0 );
	float hMask = clamp( position.y / 0.65, 0.0, 1.0 );
	hMask *= hMask;

	vec4 scenePos = modelMatrix * instanceMatrix * vec4( localPos, 1.0 );
	float bendAmt = ( 0.15 + gustCrest * 0.48 + flutter ) * uWindStrength * hMask * distScale;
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
uniform float uTime;
uniform float uZeldaCloudShadowStrength;
uniform vec2 uZeldaCloudWind;
uniform float uDaylight;

varying vec2 vUv;
varying float vGust;
varying float vFogDepth;
varying vec2 vWorldXS;
varying vec3 vFlowerColor;

${ZELDA_CLOUD_SHADOW_GLSL}

void main() {
	float isPetal = step( 0.65, vUv.y );
	float cloudLight = zeldaSampleCloudLight( vWorldXS, uTime, uZeldaCloudWind, uZeldaCloudShadowStrength );

	// Golden-warm flower heart blending out into crisp sunlit petal hue
	vec3 petalCol = mix( vec3( 1.0, 0.78, 0.22 ), vFlowerColor, smoothstep( 0.05, 0.55, vUv.x ) );
	vec3 baseCol = mix( uStemColor, petalCol, isPetal );

	// Brighten blossoms gently in sunlit gusts; in night/twilight Silent Princess petals stay faintly luminous
	float nightGlow = ( 1.0 - uDaylight ) * isPetal * 0.35;
	vec3 lit = baseCol * ( uSunColor * ( 0.72 * cloudLight + 0.22 ) + vec3( 0.22, 0.28, 0.38 ) ) + petalCol * ( nightGlow + vGust * isPetal * 0.08 * cloudLight );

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
 * Wind-Swept Hyrule Grass & Wildflower Meadow System (2 draw calls total, 0 CPU between 2.6m grid snaps!).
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
        uFadeStart: { value: 44.0 },
        uFadeEnd: { value: 62.0 },
        uGroundColor: { value: new THREE.Color('#4f943c') },
        uMidColor: { value: new THREE.Color('#64b542') },
        uTipColor: { value: new THREE.Color('#a8d94e') },
        uGustTipColor: { value: new THREE.Color('#e4f26b') },
        uSunColor: { value: new THREE.Color('#fff2cc') },
        uSunDir: { value: new THREE.Vector3(-0.68, 0.56, 0.46).normalize() },
        uHemiSkyColor: { value: new THREE.Color('#82ccff') },
        uFogColor: { value: new THREE.Color('#a4daf7') },
        uFogNear: { value: 120.0 },
        uFogFar: { value: 345.0 },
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
        uFadeStart: { value: 34.0 },
        uFadeEnd: { value: 52.0 },
        uStemColor: { value: new THREE.Color('#4a8c3c') },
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
    this.grassInst.count = 0;
    this._tint.setHex(0xffffff);
    this.grassInst.setColorAt(0, this._tint);
    this.grassInst.instanceColor!.setUsage(THREE.DynamicDrawUsage);

    this.flowerInst = new THREE.InstancedMesh(this.flowerGeo, this.flowerMat, MAX_FLOWER_INSTANCES);
    this.flowerInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.flowerInst.frustumCulled = false;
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
    this.flowerMat.uniforms.uFadeStart.value = cfg.fadeStart * 0.82;
    this.flowerMat.uniforms.uFadeEnd.value = cfg.fadeEnd * 0.88;

    // Ground root matches terrain tint smoothly; mid/tip colors express lush Hyrule biome identity
    (gu.uGroundColor.value as THREE.Color).copy(terrainTint);
    if (biome === 2) {
      // Gerudo / Eldin sunlit golden savanna steppe grass
      this._midCol.set('#a89b44').lerp(terrainTint, 0.35);
      this._tipCol.set('#d9c15e');
      this._gustTipCol.set('#f5e590');
    } else if (biome === 3) {
      // Lanayru twilight moonlit emerald-teal meadow
      this._midCol.set('#376e72').lerp(terrainTint, 0.3);
      this._tipCol.set('#5ea89a');
      this._gustTipCol.set('#96e2cf');
    } else if (biome === 1) {
      // Korok / Faron deep lush spruce-emerald highland meadow
      this._midCol.set('#459a4a').lerp(terrainTint, 0.25);
      this._tipCol.set('#80c954');
      this._gustTipCol.set('#c4eb6e');
    } else {
      // Iconic Breath of the Wild Hyrule Field sage-emerald -> luminous chartreuse-gold tips!
      this._midCol.set('#56ab3f').lerp(terrainTint, 0.25);
      this._tipCol.set('#9bd649');
      this._gustTipCol.set('#e2f268');
    }

    (gu.uMidColor.value as THREE.Color).copy(this._midCol);
    (gu.uTipColor.value as THREE.Color).copy(this._tipCol);
    (gu.uGustTipColor.value as THREE.Color).copy(this._gustTipCol);
    (this.flowerMat.uniforms.uStemColor.value as THREE.Color).copy(terrainTint).multiplyScalar(0.88);

    this._sunDir
      .copy(sunLight.position)
      .sub(sunLight.target.position)
      .normalize();
    (gu.uSunDir.value as THREE.Vector3).copy(this._sunDir);
    (gu.uSunColor.value as THREE.Color)
      .copy(sunLight.color)
      .multiplyScalar(THREE.MathUtils.clamp(sunLight.intensity * 0.36, 0.42, 1.05));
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

    // 2. Bias grid anchor ~14m forward along camera look direction so grass fills the vista ahead!
    camera.getWorldDirection(this._sunDir);
    const focusOffsetX = THREE.MathUtils.clamp(this._sunDir.x * 14.0, -14, 14);
    const focusOffsetS = THREE.MathUtils.clamp(-this._sunDir.z * 14.0, -14, 14);
    const focusX = originX + focusOffsetX;
    const focusS = originS + focusOffsetS;

    const snapX = Math.floor(focusX / GRASS_CELL) * GRASS_CELL;
    const snapS = Math.floor(focusS / GRASS_CELL) * GRASS_CELL;

    // Zero CPU matrix work between 2.6m cell crossings — pure floating-origin translation!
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
    const roadClearMin = ROAD_HALF_WIDTH + CURB_WIDTH + 0.62;
    const vergeBandEnd = roadClearMin + 3.4;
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

        // Fast skip right over highway asphalt & curb
        if (absApproxLat < roadClearMin - 1.4) continue;

        const seed = Math.imul(cellX, 73856093) ^ Math.imul(wrappedCellS, 19349663);
        const h0 = hash1(seed);

        // Organic meadow clustering: leaves tiny natural clearings while keeping fields lush
        const isInner = distSq <= innerSq;
        const tuftCount = isInner ? (h0 < 0.72 ? 2 : 1) : h0 < 0.78 ? 1 : 0;
        if (tuftCount === 0) continue;

        for (let k = 0; k < tuftCount && grassC < cfg.maxGrass; k++) {
          const sK = seed + k * 911;
          const hx = hash1(sK + 17);
          const hz = hash1(sK + 53);
          const hScale = hash1(sK + 97);
          const hRot = hash1(sK + 131);
          const hCol = hash1(sK + 193);

          const offX = (hx - 0.5) * GRASS_CELL * 0.92;
          const offS = (hz - 0.5) * GRASS_CELL * 0.92;
          const wx = cellCenterWx + offX;
          const ws = rowWs + offS;

          // Exact road & shoulder exclusion check
          const exactRoadX = Math.abs(offS) > 0.7 ? roadX(ws) : rowRoadX;
          const lat = wx - exactRoadX;
          const absLat = Math.abs(lat);
          if (absLat < roadClearMin) continue;

          // Skip gas station / diner concrete aprons
          if (absLat < 30.0 && isInsideLandmarkApron(ws, lat)) continue;

          const wy = openWorldGroundY(wx, ws);

          // Skip sheer limestone cliff faces beyond the flat roadside band
          if (absLat > 41.0) {
            const slopeX = Math.abs(openWorldGroundY(wx + 2.4, ws) - wy);
            const slopeS = Math.abs(openWorldGroundY(wx, ws + 2.4) - wy);
            if (slopeX > 1.25 || slopeS > 1.25) continue;
          }

          // Shorter verge tufts right next to highway curb, lusher taller clumps across rolling hills
          const vergeScale = absLat < vergeBandEnd
            ? 0.62 + ((absLat - roadClearMin) / (vergeBandEnd - roadClearMin)) * 0.38
            : 1.0;
          const farScale = isInner ? 1.0 : 1.18;
          const scXZ = (0.88 + hScale * 0.68) * farScale * (0.84 + vergeScale * 0.16);
          const scY = (0.78 + hScale * 0.66) * vergeScale;

          d.position.set(dx * GRASS_CELL + 0.5 * GRASS_CELL + offX, wy - 0.05, localZBase - 0.5 * GRASS_CELL - offS);
          d.rotation.set(0, hRot * Math.PI * 2, 0);
          d.scale.set(scXZ, scY, scXZ);
          d.updateMatrix();
          this.grassInst.setMatrixAt(grassC, d.matrix);

          // Subtle painterly per-clump sunlit/emerald variation
          const shade = 0.88 + hCol * 0.24;
          const warm = 0.94 + hash1(sK + 241) * 0.14;
          tint.setRGB(shade * warm, shade * 1.02, shade * 0.92);
          this.grassInst.setColorAt(grassC, tint);
          grassC++;

          // Scatter delicate Hyrule wildflowers (~21% of inner meadow tufts!)
          if (
            k === 0 &&
            isInner &&
            flowerC < cfg.maxFlowers &&
            absLat > roadClearMin + 0.8 &&
            h0 > 0.15 &&
            h0 < 0.36
          ) {
            const fScale = 0.82 + hScale * 0.55;
            d.position.set(
              dx * GRASS_CELL + 0.5 * GRASS_CELL + offX + 0.24,
              wy - 0.03,
              localZBase - 0.5 * GRASS_CELL - offS - 0.18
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
