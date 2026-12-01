import * as THREE from 'three';
import { ARCADE_CITY_CONFIG } from './ArcadeCityLandmark';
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

const GRASS_CELL = 1.75;
const MAX_GRASS_INSTANCES = 2250;
const MAX_FLOWER_INSTANCES = 1150;

const GAS_STATION_STOPS = [420, 1620] as const;
const DINER_STOPS = [900, 2100] as const;
const ARCADE_COS = Math.cos(ARCADE_CITY_CONFIG.rotationY);
const ARCADE_SIN = Math.sin(ARCADE_CITY_CONFIG.rotationY);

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
    radiusM: 26,
    innerDenseM: 15,
    maxGrass: 760,
    maxFlowers: 340,
    fadeStart: 17,
    fadeEnd: 26,
  },
  // Tier 1: Balanced
  {
    radiusM: 36,
    innerDenseM: 22,
    maxGrass: 1500,
    maxFlowers: 720,
    fadeStart: 24,
    fadeEnd: 36,
  },
  // Tier 2: Crisp HD (2200 volumetric tussocks + 1120 lush 4-blossom wildflower bouquets in 2 draw calls)
  {
    radiusM: 44,
    innerDenseM: 28,
    maxGrass: 2200,
    maxFlowers: 1120,
    fadeStart: 29,
    fadeEnd: 44,
  },
];

// Sunny meadow wildflower palette matching style-reference.jpg: bright buttercup yellow (#ffd633) & crisp daisy white (#fffdf0)
const FLOWER_PALETTE_DAY = [
  new THREE.Color('#ffd633'), // Vibrant buttercup yellow
  new THREE.Color('#fffdf0'), // Crisp sunlit daisy white
  new THREE.Color('#ffc41c'), // Warm golden marigold
  new THREE.Color('#fffdf0'), // Crisp sunlit daisy white (weighted)
  new THREE.Color('#ffe052'), // Sunshine meadow yellow
  new THREE.Color('#ffd633'), // Vibrant buttercup yellow (weighted)
] as const;

interface BladeSpec {
  angle: number;
  ox: number;
  oz: number;
  w: number;
  h: number;
  lean: number;
  twist: number;
  segments: 2 | 3;
}

/**
 * Builds a lush, volumetric 7-blade arched BOTW grass tussock (31 triangles total):
 * - 5 slender outer blades with 3 smooth parabolic segments, subtle 3D twist & cylindrical normals
 * - 2 shorter inner core shoots so the clump never reads as flat paper cards from any angle
 * - Root normals point straight up (0, 1, 0) to blend seamlessly into the ground terrain
 */
function createGrassTuftGeometry(): THREE.BufferGeometry {
  const blades: readonly BladeSpec[] = [
    // 5 lush outer gracefully arching blades (3 segments each = 25 tris)
    { angle: 0.18, ox: -0.08, oz: -0.05, w: 0.076, h: 0.46, lean: 0.27, twist: 0.24, segments: 3 },
    { angle: 1.44, ox: 0.09, oz: -0.06, w: 0.072, h: 0.42, lean: 0.25, twist: -0.22, segments: 3 },
    { angle: 2.68, ox: 0.10, oz: 0.07, w: 0.074, h: 0.44, lean: 0.26, twist: 0.20, segments: 3 },
    { angle: 3.94, ox: -0.07, oz: 0.10, w: 0.070, h: 0.39, lean: 0.23, twist: -0.24, segments: 3 },
    { angle: 5.20, ox: -0.11, oz: 0.03, w: 0.068, h: 0.36, lean: 0.21, twist: 0.18, segments: 3 },
    // 2 shorter inner upright shoots filling the tussock core (2 segments each = 6 tris)
    { angle: 0.85, ox: 0.01, oz: -0.02, w: 0.060, h: 0.30, lean: 0.12, twist: -0.16, segments: 2 },
    { angle: 3.40, ox: -0.03, oz: 0.03, w: 0.058, h: 0.27, lean: 0.11, twist: 0.16, segments: 2 },
  ];

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let b = 0; b < blades.length; b++) {
    const spec = blades[b];
    const baseV = positions.length / 3;
    const segs = spec.segments;
    const baseFwdX = -Math.sin(spec.angle);
    const baseFwdZ = Math.cos(spec.angle);

    // Build pair rings for t = 0 .. (segs - 1) / segs, plus crisp pointed tip at t = 1
    for (let s = 0; s < segs; s++) {
      const t = s / segs;
      // Smooth botanical taper (slightly fuller lower stem, slender pointed upper blade)
      const widthScale = Math.pow(1 - t, 0.85) * (1 - t * 0.22);
      const hw = spec.w * 0.5 * widthScale;
      const y = spec.h * (t + 0.06 * t * (1 - t));
      const arch = spec.lean * Math.pow(t, 1.85);

      // Gentle 3D longitudinal twist breaks flat-plane reflection
      const ang = spec.angle + spec.twist * t;
      const sx = Math.cos(ang);
      const sz = Math.sin(ang);
      const fx = -Math.sin(ang);
      const fz = Math.cos(ang);

      const cx = spec.ox + baseFwdX * arch;
      const cz = spec.oz + baseFwdZ * arch;

      // Subtle cup depth along blade edges so cross-section has 3D curvature
      const cup = hw * 0.24 * (1 - t * 0.5);

      // Cylindrical normals: pure terrain-up (0,1,0) at base, curved outward & sideways higher up
      const tilt = t * 0.42;
      const sideCurve = t * 0.46;

      // Left edge vertex
      positions.push(cx - sx * hw - fx * cup, y, cz - sz * hw - fz * cup);
      let lnx = fx * tilt - sx * sideCurve;
      let lny = 1.0 - t * 0.12;
      let lnz = fz * tilt - sz * sideCurve;
      const lInv = 1 / Math.hypot(lnx, lny, lnz);
      normals.push(lnx * lInv, lny * lInv, lnz * lInv);
      uvs.push(0.0, t);

      // Right edge vertex
      positions.push(cx + sx * hw - fx * cup, y, cz + sz * hw - fz * cup);
      let rnx = fx * tilt + sx * sideCurve;
      let rny = 1.0 - t * 0.12;
      let rnz = fz * tilt + sz * sideCurve;
      const rInv = 1 / Math.hypot(rnx, rny, rnz);
      normals.push(rnx * rInv, rny * rInv, rnz * rInv);
      uvs.push(1.0, t);
    }

    // Pointed tip vertex (t = 1)
    const tipAng = spec.angle + spec.twist;
    const tfx = -Math.sin(tipAng);
    const tfz = Math.cos(tipAng);
    positions.push(spec.ox + baseFwdX * spec.lean, spec.h, spec.oz + baseFwdZ * spec.lean);
    const tnx = tfx * 0.45;
    const tny = 0.89;
    const tnz = tfz * 0.45;
    const tInv = 1 / Math.hypot(tnx, tny, tnz);
    normals.push(tnx * tInv, tny * tInv, tnz * tInv);
    uvs.push(0.5, 1.0);

    // Connect quads between rings
    for (let s = 0; s < segs - 1; s++) {
      const r0 = baseV + s * 2;
      const r1 = r0 + 2;
      indices.push(r0, r0 + 1, r1);
      indices.push(r0 + 1, r1 + 1, r1);
    }
    // Top triangle to tip
    const lastRing = baseV + (segs - 1) * 2;
    const tipIdx = baseV + segs * 2;
    indices.push(lastRing, lastRing + 1, tipIdx);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * Builds a lush 4-blossom wildflower bouquet geometry (4 stems + 4 large 6-petal cupped blossoms)
 * matching style-reference.jpg's cheerful golden-yellow & white daisy clusters!
 * `uv.y < 0.65` encodes stem vertices; `uv.y >= 0.7` encodes petal vertices (`uv.x = 0` golden heart, `1` outer petal).
 */
function createWildflowerGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const flowers = [
    { ox: -0.20, oz: -0.11, h: 0.44, r: 0.20, tiltX: 0.16, tiltZ: -0.10, faceTiltX: -0.24, faceTiltZ: 0.14 },
    { ox: 0.22, oz: 0.13, h: 0.36, r: 0.18, tiltX: -0.14, tiltZ: 0.14, faceTiltX: 0.22, faceTiltZ: -0.16 },
    { ox: 0.13, oz: -0.22, h: 0.31, r: 0.16, tiltX: 0.10, tiltZ: 0.12, faceTiltX: 0.14, faceTiltZ: 0.24 },
    { ox: -0.15, oz: 0.20, h: 0.28, r: 0.145, tiltX: -0.12, tiltZ: -0.10, faceTiltX: -0.18, faceTiltZ: -0.22 },
  ];

  for (const f of flowers) {
    const stemBase = positions.length / 3;
    const sw = 0.028;
    const cx = f.ox + f.tiltX * 0.42;
    const cy = f.h + 0.014;
    const cz = f.oz + f.tiltZ * 0.42;

    positions.push(
      f.ox - sw, 0.0, f.oz,
      f.ox + sw, 0.0, f.oz,
      cx, f.h, cz
    );
    uvs.push(0.5, 0.0, 0.5, 0.0, 0.5, 0.58);
    indices.push(stemBase, stemBase + 1, stemBase + 2);

    const centerIdx = positions.length / 3;
    positions.push(cx, cy - 0.012, cz);
    uvs.push(0.0, 0.92);

    const petals = 6;
    const ringStart = positions.length / 3;
    for (let p = 0; p < petals * 2; p++) {
      const ang = (p / (petals * 2)) * Math.PI * 2;
      const isTip = p % 2 === 0;
      const rad = isTip ? f.r : f.r * 0.64;
      const px = Math.cos(ang) * rad;
      const pz = Math.sin(ang) * rad;
      // Gentle cupped upward lift + slight outward face tilt so blossoms read plump from low chase cam!
      const lift = (isTip ? 0.062 : 0.022) + px * f.faceTiltX + pz * f.faceTiltZ;
      positions.push(cx + px, cy + lift, cz + pz);
      uvs.push(isTip ? 1.0 : 0.42, 0.95);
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

	// World-space sweeping BOTW wind gust wave + per-blade independent micro-flutter
	float gustCoord = dot( worldXS, uWindDir ) * 0.088 - uTime * 2.25;
	float crossRipple = sin( worldXS.x * 0.055 - worldXS.y * 0.042 + uTime * 0.85 ) * 1.45;
	float primaryGust = sin( gustCoord + crossRipple ) * 0.5 + 0.5;
	float gustCrest = smoothstep( 0.28, 0.95, primaryGust );
	float bladePhase = position.x * 9.5 + position.z * 11.3;
	float flutter = sin( uTime * 4.3 + worldXS.x * 0.65 + worldXS.y * 0.52 + bladePhase ) * 0.13;
	vGust = gustCrest;

	vec3 localPos = position * vec3( 0.72 + 0.28 * distScale, max( 0.0, distScale ), 0.72 + 0.28 * distScale );
	float hMask = uv.y * uv.y;

	vec4 scenePos = modelMatrix * instanceMatrix * vec4( localPos, 1.0 );
	float bendAmt = ( 0.12 + gustCrest * 0.44 + flutter ) * uWindStrength * hMask * distScale;
	scenePos.x += uWindDir.x * bendAmt;
	scenePos.z -= uWindDir.y * bendAmt;
	scenePos.y -= abs( bendAmt ) * 0.22;

	vec3 worldNorm = normalize( mat3( modelMatrix ) * mat3( instanceMatrix ) * normal );
	vec3 toCam = normalize( cameraPosition - scenePos.xyz );

	// Subtle view-space anti-sliver thickening when a blade turns edge-on to camera (kills paper-card flicker)
	vec2 horizNorm = worldNorm.xz;
	float horizLen = length( horizNorm );
	if ( horizLen > 0.01 && uv.y > 0.01 && uv.y < 0.99 ) {
		vec2 horizView = normalize( toCam.xz + vec2( 1e-4 ) );
		float edgeOn = 1.0 - smoothstep( 0.05, 0.52, abs( dot( horizNorm / horizLen, horizView ) ) );
		vec3 camRight = vec3( viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0] );
		float edgeSign = ( uv.x - 0.5 ) * 2.0;
		float thicken = edgeOn * 0.022 * ( 1.0 - uv.y * 0.65 ) * distScale;
		scenePos.xyz += camRight * edgeSign * thicken;
	}

	vWorldNormal = worldNorm;
	vWorldViewDir = toCam;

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

	// Seamless ground-matched root -> vibrant sunlit emerald mid -> bright lime-gold tip (no dark spikes!)
	vec3 rootCol = uGroundColor * mix( 0.96, 1.0, smoothstep( 0.0, 0.28, h ) );
	vec3 midCol = mix( uGroundColor, uMidColor, 0.72 );
	vec3 tipCol = mix( uTipColor, uGustTipColor, vGust * 0.72 );
	vec3 col = mix( rootCol, midCol, smoothstep( 0.12, 0.58, h ) );
	col = mix( col, tipCol, smoothstep( 0.56, 1.0, h ) );
	col *= mix( vec3( 1.0 ), vInstanceTint, smoothstep( 0.10, 0.48, h ) );

	// Soft cylindrical rounding highlight across blade width (replaces flat card look with organic roundness)
	float roundProfile = 0.95 + 0.08 * sin( clamp( vUv.x, 0.0, 1.0 ) * 3.14159265 );
	col *= mix( 1.0, roundProfile, smoothstep( 0.12, 0.6, h ) );

	// Cloud shadow darkens grass equally with terrain while tinting shaded blades gently cool emerald
	float cloudLight = vCloudLight;
	vec3 shadowCool = mix( vec3( 0.84, 0.92, 1.0 ), vec3( 1.0 ), cloudLight );

	// Blend base normal with pure terrain-up (0,1,0) so root lighting matches ground 1:1 with zero seam!
	vec3 bladeN = normalize( vWorldNormal );
	if ( !gl_FrontFacing ) {
		bladeN.xz = -bladeN.xz;
	}
	vec3 N = normalize( mix( vec3( 0.0, 1.0, 0.0 ), bladeN, smoothstep( 0.22, 0.85, h ) * 0.55 ) );
	float ndotl = clamp( dot( N, uSunDir ) * 0.5 + 0.5, 0.0, 1.0 );
	// Soft wrapped sunlit shading calibrated to match PBR meadow ground brightness
	float softSun = mix( 0.86, 1.12, smoothstep( 0.10, 0.86, ndotl ) ) * cloudLight;

	vec3 viewDir = normalize( vWorldViewDir );
	// Translucent sunlit subsurface glow through slender upper tips (sun-tinted, strongest when backlit)
	float backLight = pow( clamp( dot( -viewDir, uSunDir ), 0.0, 1.0 ), 2.4 ) * h * h * cloudLight * uDaylight;
	float rimGlow = pow( 1.0 - abs( dot( N, viewDir ) ), 2.0 ) * h * h * 0.14 * cloudLight * uDaylight;
	vec3 sssCol = mix( uGustTipColor, uSunColor * vec3( 1.0, 0.97, 0.72 ), 0.36 );
	// Very subtle root grounding (never dark spikes!)
	float rootAo = mix( 0.93, 1.0, smoothstep( 0.0, 0.26, h ) );
	vec3 directTerm = col * uSunColor * softSun;
	vec3 skyTerm = col * mix( vec3( 0.45, 0.68, 0.88 ), uHemiSkyColor, 0.55 ) * ( 0.34 * cloudLight + 0.24 );
	vec3 lit = ( directTerm + skyTerm ) * shadowCool * rootAo
		+ sssCol * ( backLight * 0.38 + rimGlow )
		+ uGustTipColor * ( vGust * h * h * cloudLight * uDaylight * 0.05 );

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

	vec3 localPos = position * max( 0.0, distScale );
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

	// Warm golden daisy heart blending cleanly out into crisp bright sunlit yellow/white petals
	vec3 petalCol = mix( vec3( 1.0, 0.56, 0.04 ), vFlowerColor, smoothstep( 0.20, 0.48, vUv.x ) );
	vec3 baseCol = mix( uStemColor, petalCol, isPetal );

	float nightGlow = ( 1.0 - uDaylight ) * isPetal * 0.35;
	// Bright crisp sunlit blossoms matching style-reference.jpg (never muddy grey in shadow)
	vec3 petalLight = uSunColor * ( 0.82 * cloudLight + 0.32 ) + vec3( 0.26, 0.32, 0.40 );
	vec3 stemLight = uSunColor * ( 0.84 * cloudLight + 0.20 ) + vec3( 0.20, 0.28, 0.36 );
	vec3 lit = baseCol * mix( stemLight, petalLight, isPetal ) + petalCol * ( nightGlow + vGust * isPetal * 0.06 * cloudLight );

	float fogFactor = smoothstep( uFogNear, uFogFar, vFogDepth );
	lit = mix( lit, uFogColor, fogFactor );

	gl_FragColor = vec4( lit, 1.0 );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}
`;

function isInsideLandmarkApron(wx: number, ws: number, lat: number): boolean {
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
  // Exact rotated-OBB exclusion for Victoria Arcade City stone plaza, front welcome apron, steps & bollards
  const dS = signedTrackDelta(wrappedS, ARCADE_CITY_CONFIG.worldS);
  if (Math.abs(dS) < 26.0) {
    const dx = wx - ARCADE_CITY_CONFIG.worldX;
    if (Math.abs(dx) < 26.0) {
      const dz = -dS;
      const lx = dx * ARCADE_COS - dz * ARCADE_SIN;
      const lz = dx * ARCADE_SIN + dz * ARCADE_COS;
      if (Math.abs(lx) < 17.4 && lz > -11.5 && lz < 15.8) {
        return true;
      }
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
    this.flowerMat.uniforms.uFadeStart.value = cfg.fadeStart * 0.92;
    this.flowerMat.uniforms.uFadeEnd.value = cfg.fadeEnd;

    // Match grass root to actual photographic aerial_grass_rock average coastal turf albedo * biome tint!
    const rootTint = (gu.uGroundColor.value as THREE.Color).copy(terrainTint);
    rootTint.r *= 0.42;
    rootTint.g *= 0.48;
    rootTint.b *= 0.24;
    if (biome === 2) {
      // Sunlit golden dry canyon grass
      this._midCol.set('#7f7238').lerp(rootTint, 0.45);
      this._tipCol.set('#a8944c');
      this._gustTipCol.set('#cbb86e');
    } else if (biome === 3) {
      // Moonlit twilight coastal grass
      this._midCol.set('#28464c').lerp(rootTint, 0.40);
      this._tipCol.set('#3e6460');
      this._gustTipCol.set('#62928a');
    } else if (biome === 1) {
      // Deep alpine spruce-valley grass
      this._midCol.set('#385c30').lerp(rootTint, 0.40);
      this._tipCol.set('#587a3c');
      this._gustTipCol.set('#809a4e');
    } else {
      // Seamless ground-matched sunlit emerald-lime meadow (#58be38 -> #78d446 -> golden-lime tip)
      rootTint.set('#49a82b').multiply(this._tint.copy(terrainTint).multiplyScalar(1.0 / 0.72));
      this._midCol.set('#64c43a').lerp(rootTint, 0.25);
      this._tipCol.set('#90e24e');
      this._gustTipCol.set('#ccf472');
    }

    (gu.uMidColor.value as THREE.Color).copy(this._midCol);
    (gu.uTipColor.value as THREE.Color).copy(this._tipCol);
    (gu.uGustTipColor.value as THREE.Color).copy(this._gustTipCol);
    (this.flowerMat.uniforms.uStemColor.value as THREE.Color).copy(rootTint);

    this._sunDir
      .copy(sunLight.position)
      .sub(sunLight.target.position)
      .normalize();
    (gu.uSunDir.value as THREE.Vector3).copy(this._sunDir);
    (gu.uSunColor.value as THREE.Color)
      .copy(sunLight.color)
      .multiplyScalar(THREE.MathUtils.clamp(sunLight.intensity * 0.34, 0.42, 1.06));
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
        // Soft organic meadow drift patches so grass grows in natural lush clusters instead of uniform isolated dots
        const patchWave =
          Math.sin(cellCenterWx * 0.13 + rowWs * 0.09) *
          Math.cos(cellCenterWx * 0.07 - rowWs * 0.11);
        // Lush meadow: dense 3-tuft clumps in drift patches, fuller silhouettes everywhere else
        const tuftCount = isInner
          ? h0 < 0.26 + patchWave * 0.2
            ? 3
            : h0 < 0.66 + patchWave * 0.18
              ? 2
              : h0 < 0.94
                ? 1
                : 0
          : h0 < 0.72 + patchWave * 0.18
            ? 1
            : 0;
        if (tuftCount === 0) continue;

        for (let k = 0; k < tuftCount && grassC < cfg.maxGrass; k++) {
          const sK = seed + k * 911;
          const hx = hash1(sK + 17);
          const hz = hash1(sK + 53);
          const hScale = hash1(sK + 97);
          const hRot = hash1(sK + 131);
          const hCol = hash1(sK + 193);

          // Organic jitter breaks grid rows; second tuft nests slightly closer to form natural meadow clusters
          const jitterSpread = k === 0 ? 1.12 : 0.78;
          const offX = (hx - 0.5) * GRASS_CELL * jitterSpread + (hash1(sK + 37) - 0.5) * 0.65;
          const offS = (hz - 0.5) * GRASS_CELL * jitterSpread + (hash1(sK + 71) - 0.5) * 0.65;
          const wx = cellCenterWx + offX;
          const ws = rowWs + offS;

          const exactRoadX = Math.abs(offS) > 0.6 ? roadX(ws) : rowRoadX;
          const lat = wx - exactRoadX;
          const absLat = Math.abs(lat);
          if (absLat < roadClearMin) continue;

          if (absLat < 52.0 && isInsideLandmarkApron(wx, ws, lat)) continue;

          const wy = openWorldGroundY(wx, ws);

          if (absLat > 41.0) {
            const slopeX = Math.abs(openWorldGroundY(wx + 2.4, ws) - wy);
            const slopeS = Math.abs(openWorldGroundY(wx, ws + 2.4) - wy);
            if (slopeX > 1.25 || slopeS > 1.25) continue;
          }

          const vergeScale = absLat < vergeBandEnd
            ? 0.72 + ((absLat - roadClearMin) / (vergeBandEnd - roadClearMin)) * 0.28
            : 1.0;
          const farScale = isInner ? 1.0 : 1.08;
          // Slightly fuller arched meadow tufts so grass reads as soft lush lawn rather than isolated spikes
          const scX = (0.94 + hScale * 0.48) * farScale;
          const scZ = (0.94 + hash1(sK + 157) * 0.48) * farScale;
          const scY = (0.64 + hScale * 0.44) * vergeScale;

          d.position.set(
            dx * GRASS_CELL + 0.5 * GRASS_CELL + offX,
            wy - 0.05,
            localZBase - 0.5 * GRASS_CELL - offS
          );
          // Slight natural pitch/roll jitter (±0.08 rad) breaks vertical uniformity
          const tiltX = (hash1(sK + 211) - 0.5) * 0.16;
          const tiltZ = (hash1(sK + 223) - 0.5) * 0.16;
          d.rotation.set(tiltX, hRot * Math.PI * 2, tiltZ);
          d.scale.set(scX, scY, scZ);
          d.updateMatrix();
          this.grassInst.setMatrixAt(grassC, d.matrix);

          // Harmonious painterly meadow variation (gentle emerald-to-sunlit lime, zero dark cutout blotches)
          const shade = 0.94 + hCol * 0.14;
          const warm = 0.96 + hash1(sK + 241) * 0.09;
          tint.setRGB(shade * warm, shade * 1.02, shade * 0.95);
          this.grassInst.setColorAt(grassC, tint);
          grassC++;

          // Abundant joyful yellow & white wildflower clusters along roadsides & meadow drifts like style-reference.jpg
          const nearVerge = absLat < roadClearMin + 14.0;
          const flowerBand = patchWave > -0.25 || nearVerge;
          const flowerChance = isInner
            ? flowerBand && h0 > 0.02 && h0 < 0.76
            : h0 > 0.08 && h0 < 0.58;
          if (
            k <= 1 &&
            (k === 0 || (nearVerge && hScale > 0.35) || hScale > 0.52) &&
            flowerChance &&
            flowerC < cfg.maxFlowers &&
            absLat > roadClearMin + 0.45
          ) {
            const fScale = (nearVerge ? 0.96 : 0.88) + hScale * 0.38;
            d.position.set(
              dx * GRASS_CELL + 0.5 * GRASS_CELL + offX + (k === 0 ? 0.24 : -0.28),
              wy - 0.03,
              localZBase - 0.5 * GRASS_CELL - offS + (k === 0 ? -0.18 : 0.26)
            );
            d.rotation.set(0, (hRot + 0.37 + k * 1.1) * Math.PI * 2, 0);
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
