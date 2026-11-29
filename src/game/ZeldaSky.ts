import * as THREE from 'three';
import type { WeatherId, WeatherRenderSnapshot } from './WeatherSystem';

interface SkyPalette {
  zenith: THREE.Color;
  midSky: THREE.Color;
  horizon: THREE.Color;
  lower: THREE.Color;
  sunCore: THREE.Color;
  sunHalo: THREE.Color;
  sunIntensity: number;
  starIntensity: number;
  cirrusOpacity: number;
  cloudTop: THREE.Color;
  cloudMid: THREE.Color;
  cloudBot: THREE.Color;
  cloudRim: THREE.Color;
  cloudAlpha: number;
  mtnFarLit: THREE.Color;
  mtnFarShadow: THREE.Color;
  mtnNearLit: THREE.Color;
  mtnNearShadow: THREE.Color;
  mtnSnow: THREE.Color;
  mtnHazeStrength: number;
}

const SKY_PALETTES: Readonly<Record<WeatherId, SkyPalette>> = {
  clear: {
    zenith: new THREE.Color('#196fd8'),
    midSky: new THREE.Color('#4eb4f7'),
    horizon: new THREE.Color('#d2f0f5'),
    lower: new THREE.Color('#9ad4f2'),
    sunCore: new THREE.Color('#fffef2'),
    sunHalo: new THREE.Color('#ffe9a6'),
    sunIntensity: 1.0,
    starIntensity: 0.0,
    cirrusOpacity: 0.24,
    cloudTop: new THREE.Color('#fffdf5'),
    cloudMid: new THREE.Color('#e3f2ff'),
    cloudBot: new THREE.Color('#86a9de'),
    cloudRim: new THREE.Color('#fff5ce'),
    cloudAlpha: 0.96,
    mtnFarLit: new THREE.Color('#9ac5e6'),
    mtnFarShadow: new THREE.Color('#6f9bcc'),
    mtnNearLit: new THREE.Color('#70a8b8'),
    mtnNearShadow: new THREE.Color('#4f7fa6'),
    mtnSnow: new THREE.Color('#eef7ff'),
    mtnHazeStrength: 0.56,
  },
  sunset: {
    zenith: new THREE.Color('#1b2f72'),
    midSky: new THREE.Color('#7c4c96'),
    horizon: new THREE.Color('#ffad60'),
    lower: new THREE.Color('#d47f6e'),
    sunCore: new THREE.Color('#fffbe0'),
    sunHalo: new THREE.Color('#ff964f'),
    sunIntensity: 1.15,
    starIntensity: 0.45,
    cirrusOpacity: 0.30,
    cloudTop: new THREE.Color('#ffe8b6'),
    cloudMid: new THREE.Color('#f79b78'),
    cloudBot: new THREE.Color('#784c88'),
    cloudRim: new THREE.Color('#fff0bd'),
    cloudAlpha: 0.95,
    mtnFarLit: new THREE.Color('#cf8a88'),
    mtnFarShadow: new THREE.Color('#6a4f86'),
    mtnNearLit: new THREE.Color('#a46a7a'),
    mtnNearShadow: new THREE.Color('#493b6b'),
    mtnSnow: new THREE.Color('#ffdfc2'),
    mtnHazeStrength: 0.58,
  },
  storm: {
    zenith: new THREE.Color('#162640'),
    midSky: new THREE.Color('#2c4568'),
    horizon: new THREE.Color('#5a7899'),
    lower: new THREE.Color('#3b516d'),
    sunCore: new THREE.Color('#d4e6fa'),
    sunHalo: new THREE.Color('#84a6cc'),
    sunIntensity: 0.22,
    starIntensity: 0.0,
    cirrusOpacity: 0.35,
    cloudTop: new THREE.Color('#88a3c4'),
    cloudMid: new THREE.Color('#4c6486'),
    cloudBot: new THREE.Color('#243550'),
    cloudRim: new THREE.Color('#bad4ee'),
    cloudAlpha: 0.96,
    mtnFarLit: new THREE.Color('#546f8e'),
    mtnFarShadow: new THREE.Color('#324864'),
    mtnNearLit: new THREE.Color('#425a75'),
    mtnNearShadow: new THREE.Color('#253750'),
    mtnSnow: new THREE.Color('#9ab5ce'),
    mtnHazeStrength: 0.68,
  },
  fog: {
    zenith: new THREE.Color('#5b8eb6'),
    midSky: new THREE.Color('#8fc0dc'),
    horizon: new THREE.Color('#dfeff0'),
    lower: new THREE.Color('#c2dce4'),
    sunCore: new THREE.Color('#fffef5'),
    sunHalo: new THREE.Color('#e6f4f0'),
    sunIntensity: 0.52,
    starIntensity: 0.0,
    cirrusOpacity: 0.16,
    cloudTop: new THREE.Color('#f4faff'),
    cloudMid: new THREE.Color('#d6e8f2'),
    cloudBot: new THREE.Color('#9cb8ce'),
    cloudRim: new THREE.Color('#ffffff'),
    cloudAlpha: 0.78,
    mtnFarLit: new THREE.Color('#b4d2df'),
    mtnFarShadow: new THREE.Color('#90b2c6'),
    mtnNearLit: new THREE.Color('#94bbc6'),
    mtnNearShadow: new THREE.Color('#7299ad'),
    mtnSnow: new THREE.Color('#e8f4f7'),
    mtnHazeStrength: 0.80,
  },
  snow: {
    zenith: new THREE.Color('#1a5bb8'),
    midSky: new THREE.Color('#58a9f0'),
    horizon: new THREE.Color('#ddf2ff'),
    lower: new THREE.Color('#b4d7f0'),
    sunCore: new THREE.Color('#ffffff'),
    sunHalo: new THREE.Color('#d6f0ff'),
    sunIntensity: 0.82,
    starIntensity: 0.0,
    cirrusOpacity: 0.28,
    cloudTop: new THREE.Color('#ffffff'),
    cloudMid: new THREE.Color('#daf0ff'),
    cloudBot: new THREE.Color('#8cb2de'),
    cloudRim: new THREE.Color('#ffffff'),
    cloudAlpha: 0.94,
    mtnFarLit: new THREE.Color('#b4d6f0'),
    mtnFarShadow: new THREE.Color('#7ca6d2'),
    mtnNearLit: new THREE.Color('#8ebad8'),
    mtnNearShadow: new THREE.Color('#5e88b5'),
    mtnSnow: new THREE.Color('#f7fcff'),
    mtnHazeStrength: 0.52,
  },
};

const GERUDO_HORIZON_TINT = new THREE.Color('#f7dfb8');
const GERUDO_MTN_FAR_TINT = new THREE.Color('#cfa386');
const GERUDO_MTN_NEAR_TINT = new THREE.Color('#b68166');

const NIGHT_SKY_PALETTE: SkyPalette = {
  zenith: new THREE.Color('#0c1738'),
  midSky: new THREE.Color('#1c3368'),
  horizon: new THREE.Color('#3b5a94'),
  lower: new THREE.Color('#273968'),
  sunCore: new THREE.Color('#e6f4ff'),
  sunHalo: new THREE.Color('#6ca8f5'),
  sunIntensity: 0.55,
  starIntensity: 0.95,
  cirrusOpacity: 0.14,
  cloudTop: new THREE.Color('#6c8ec8'),
  cloudMid: new THREE.Color('#3c5790'),
  cloudBot: new THREE.Color('#1d2d56'),
  cloudRim: new THREE.Color('#a4d0ff'),
  cloudAlpha: 0.86,
  mtnFarLit: new THREE.Color('#3d5a90'),
  mtnFarShadow: new THREE.Color('#21325e'),
  mtnNearLit: new THREE.Color('#304a7c'),
  mtnNearShadow: new THREE.Color('#18264c'),
  mtnSnow: new THREE.Color('#8eb8e8'),
  mtnHazeStrength: 0.54,
};

const SKY_DOME_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
	vDir = normalize( position );
	gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}
`;

const SKY_DOME_FRAG = /* glsl */ `
uniform vec3 uZenithColor;
uniform vec3 uMidSkyColor;
uniform vec3 uHorizonColor;
uniform vec3 uLowerColor;
uniform vec3 uFogColor;
uniform vec3 uSunDir;
uniform vec3 uSunCoreColor;
uniform vec3 uSunHaloColor;
uniform float uSunIntensity;
uniform float uStarIntensity;
uniform float uCirrusOpacity;
uniform float uTime;
uniform float uFlash;

varying vec3 vDir;

float hash21( vec2 p ) {
	p = fract( p * vec2( 234.34, 435.345 ) );
	p += dot( p, p + 34.23 );
	return fract( p.x * p.y );
}

float noise2( vec2 p ) {
	vec2 i = floor( p );
	vec2 f = fract( p );
	vec2 u = f * f * ( 3.0 - 2.0 * f );
	return mix(
		mix( hash21( i ), hash21( i + vec2( 1.0, 0.0 ) ), u.x ),
		mix( hash21( i + vec2( 0.0, 1.0 ) ), hash21( i + vec2( 1.0, 1.0 ) ), u.x ),
		u.y
	);
}

float fbmCirrus( vec2 p ) {
	return noise2( p ) * 0.68 + noise2( p * 2.15 + vec2( 3.7, -2.3 ) ) * 0.32;
}

void main() {
	vec3 dir = normalize( vDir );
	float y = dir.y;

	// 1. Silky 4-stop Breath of the Wild Rayleigh sky gradient (crisp azure zenith -> turquoise -> sunlit horizon)
	vec3 skyCol;
	if ( y >= 0.0 ) {
		float tLow = pow( clamp( y / 0.34, 0.0, 1.0 ), 0.72 );
		float tHigh = pow( clamp( ( y - 0.22 ) / 0.78, 0.0, 1.0 ), 0.85 );
		skyCol = mix( uHorizonColor, uMidSkyColor, tLow );
		skyCol = mix( skyCol, uZenithColor, tHigh );
	} else {
		float tDown = smoothstep( 0.0, -0.26, y );
		skyCol = mix( uHorizonColor, uLowerColor, tDown );
	}

	// Blend exact horizon seam gently toward scene fog color so hills & mountain bases melt seamlessly
	float horizonMist = exp( -abs( y ) * 16.0 );
	skyCol = mix( skyCol, mix( uHorizonColor, uFogColor, 0.55 ), horizonMist * 0.45 );

	// 2. Painterly high-altitude drifting cirrus wisps (lean 2-octave shader for 60 FPS!)
	if ( y > 0.06 && uCirrusOpacity > 0.005 ) {
		vec2 skyUv = dir.xz / ( y + 0.32 );
		vec2 drift = vec2( uTime * 0.0045, -uTime * 0.0022 );
		float cirrus = smoothstep( 0.54, 0.84, fbmCirrus( skyUv * vec2( 1.35, 2.5 ) + drift ) );
		float altFade = smoothstep( 0.06, 0.24, y ) * ( 1.0 - smoothstep( 0.78, 0.98, y ) );
		vec3 cirrusCol = mix( uHorizonColor, vec3( 1.0, 0.99, 0.95 ), 0.65 );
		skyCol = mix( skyCol, cirrusCol, cirrus * altFade * uCirrusOpacity );
	}

	// 3. Radiant Sun Disk + Mie Atmospheric Scattering Halo
	float sunDot = max( dot( dir, normalize( uSunDir ) ), 0.0 );
	float mieWide = pow( sunDot, 4.0 ) * 0.24;
	float mieMid = pow( sunDot, 22.0 ) * 0.42;
	float sunDisk = smoothstep( 0.9968, 0.9986, sunDot );
	float sunRim = smoothstep( 0.991, 0.998, sunDot ) * 0.55;
	float aboveHorizon = smoothstep( -0.05, 0.08, y );

	skyCol += uSunHaloColor * ( ( mieWide + mieMid ) * uSunIntensity * aboveHorizon );
	skyCol += uSunCoreColor * ( ( sunDisk * 1.45 + sunRim * 0.65 ) * uSunIntensity * aboveHorizon );

	// 4. Twinkling Twilight & Night Stars in upper zenith
	if ( uStarIntensity > 0.01 && y > 0.12 ) {
		vec2 starGrid = floor( dir.xz / ( y + 0.45 ) * 115.0 );
		float starSeed = hash21( starGrid );
		if ( starSeed > 0.991 ) {
			float twinkle = 0.62 + 0.38 * sin( uTime * ( 2.5 + starSeed * 6.0 ) + starSeed * 40.0 );
			float starMask = smoothstep( 0.14, 0.48, y ) * twinkle * uStarIntensity;
			skyCol += vec3( 1.0, 0.97, 0.88 ) * starMask * 0.95;
		}
	}

	// 5. Storm lightning sky flash
	if ( uFlash > 0.005 ) {
		skyCol = mix( skyCol, vec3( 0.90, 0.96, 1.0 ), clamp( uFlash * 0.65, 0.0, 0.85 ) );
	}

	gl_FragColor = vec4( skyCol, 1.0 );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}
`;

const CLOUD_VERT = /* glsl */ `
varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying vec3 vLocalPos;

void main() {
	vLocalPos = position;
	vec4 wp = modelMatrix * instanceMatrix * vec4( position, 1.0 );
	vWorldPos = wp.xyz;
	vWorldNormal = normalize( mat3( modelMatrix ) * mat3( instanceMatrix ) * normal );
	gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const CLOUD_FRAG = /* glsl */ `
uniform vec3 uCloudTop;
uniform vec3 uCloudMid;
uniform vec3 uCloudBot;
uniform vec3 uCloudRim;
uniform float uCloudAlpha;
uniform vec3 uSunDir;
uniform vec3 uFogColor;

varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying vec3 vLocalPos;

void main() {
	vec3 N = normalize( vWorldNormal );
	vec3 sunDir = normalize( uSunDir );
	vec3 viewDir = normalize( cameraPosition - vWorldPos );

	// BOTW cel-layered cumulus shading: sunlit warm cream tops, crisp airy mid-billows, cool lavender undersides
	float sunDot = dot( N, sunDir ) * 0.5 + 0.5;
	float heightBias = smoothstep( -0.35, 0.55, N.y );
	float shade = clamp( sunDot * 0.58 + heightBias * 0.42, 0.0, 1.0 );

	float band1 = smoothstep( 0.36, 0.48, shade );
	float band2 = smoothstep( 0.66, 0.78, shade );
	vec3 col = mix( uCloudBot, uCloudMid, band1 );
	col = mix( col, uCloudTop, band2 );

	// Luminous backlit silver-gold rim halo on cloud edges near the sun
	float rim = pow( 1.0 - clamp( dot( N, viewDir ), 0.0, 1.0 ), 2.2 );
	float sunProximity = pow( max( dot( -viewDir, sunDir ), 0.0 ), 3.0 );
	col += uCloudRim * ( rim * ( 0.14 + sunProximity * 0.48 ) );

	// Gentle aerial perspective mist blend on far horizon clouds
	float dist = length( vWorldPos.xz - cameraPosition.xz );
	float aerialFade = clamp( smoothstep( 250.0, 430.0, dist ) * 0.56 + ( 1.0 - uCloudAlpha ) * 0.85, 0.0, 0.92 );
	col = mix( col, uFogColor, aerialFade );

	gl_FragColor = vec4( col, 1.0 );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}
`;

const MOUNTAIN_VERT = /* glsl */ `
varying vec3 vNormalW;
varying float vElev;
varying float vPeakNorm;
varying vec3 vWorldPos;

void main() {
	vNormalW = normalize( mat3( modelMatrix ) * normal );
	vElev = position.y;
	vPeakNorm = uv.y;
	vec4 wp = modelMatrix * vec4( position, 1.0 );
	vWorldPos = wp.xyz;
	gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const MOUNTAIN_FRAG = /* glsl */ `
uniform vec3 uLitColor;
uniform vec3 uShadowColor;
uniform vec3 uSnowColor;
uniform vec3 uFogColor;
uniform vec3 uSunDir;
uniform float uHazeStrength;
uniform float uSnowThreshold;

varying vec3 vNormalW;
varying float vElev;
varying float vPeakNorm;
varying vec3 vWorldPos;

void main() {
	vec3 N = normalize( vNormalW );
	vec3 sunDir = normalize( uSunDir );

	// Stylized cel-stepped ridge lighting so distant Hyrule mountain planes read with crisp anime sculpture
	float ndl = dot( N, sunDir );
	float litStep = smoothstep( -0.06, 0.24, ndl );
	vec3 col = mix( uShadowColor, uLitColor, litStep );

	// Subtle sunlit alpine snow / warm limestone crest on the highest peaks
	float snowMask = smoothstep( uSnowThreshold, uSnowThreshold + 0.18, vPeakNorm ) * smoothstep( 0.25, 0.72, N.y );
	col = mix( col, uSnowColor, snowMask * 0.62 );

	// Valley mist gradient rising organically from the horizon floor (eliminates any harsh bottom cutoff!)
	float valleyMist = 1.0 - smoothstep( 0.08, 0.62, vPeakNorm );
	float baseBlend = clamp( valleyMist * 0.76 + uHazeStrength * 0.34, 0.0, 0.92 );
	col = mix( col, uFogColor, baseBlend );

	// Subtle warm atmospheric rim where distant peaks catch the sun
	vec3 viewDir = normalize( cameraPosition - vWorldPos );
	float sunHaze = pow( max( dot( -viewDir, sunDir ), 0.0 ), 4.0 ) * 0.22;
	col = mix( col, uFogColor * 1.12, sunHaze );

	gl_FragColor = vec4( col, 1.0 );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}
`;

/**
 * Builds a billowy stylized Ghibli / BOTW multi-lobe cumulus cloud BufferGeometry.
 * Merges 8 overlapping subdivided puff lobes flattened gently on the underside and blends
 * vertex normals outward from the cloud's volume center for smooth, painterly cel bands.
 */
function createStylizedCloudGeometry(): THREE.BufferGeometry {
  const lobes = [
    { x: 0.0, y: 2.2, z: 0.0, rx: 6.2, ry: 4.5, rz: 4.8 },
    { x: -5.4, y: 1.0, z: 0.5, rx: 5.0, ry: 3.4, rz: 4.0 },
    { x: 5.6, y: 1.2, z: -0.4, rx: 5.2, ry: 3.6, rz: 4.2 },
    { x: -9.6, y: -0.1, z: -0.6, rx: 3.8, ry: 2.4, rz: 3.2 },
    { x: 9.8, y: 0.0, z: 0.7, rx: 4.0, ry: 2.5, rz: 3.3 },
    { x: -2.4, y: 3.6, z: -1.1, rx: 4.4, ry: 3.4, rz: 3.6 },
    { x: 3.0, y: 3.2, z: 1.3, rx: 4.1, ry: 3.1, rz: 3.5 },
    { x: 0.0, y: -0.6, z: 0.0, rx: 9.8, ry: 1.8, rz: 4.5 },
  ];

  // 1-subdivision smooth icosahedron lobes (80 tris/lobe = 640 tris/cloud vs 2560, saves ~70k tris/frame!)
  const baseSphere = new THREE.IcosahedronGeometry(1.0, 1);
  const nonIdx = baseSphere.index ? baseSphere.toNonIndexed() : baseSphere;
  const srcPos = nonIdx.attributes.position.array as Float32Array;
  const srcNorm = nonIdx.attributes.normal.array as Float32Array;
  const vertsPerLobe = srcPos.length / 3;

  const positions = new Float32Array(lobes.length * srcPos.length);
  const normals = new Float32Array(lobes.length * srcNorm.length);

  for (let l = 0; l < lobes.length; l++) {
    const lobe = lobes[l];
    const off = l * srcPos.length;
    for (let i = 0; i < vertsPerLobe; i++) {
      const i3 = i * 3;
      const sx = srcPos[i3];
      const sy = srcPos[i3 + 1];
      const sz = srcPos[i3 + 2];

      // Flatten undersides gently for classic flat-bottomed sunlit cumulus silhouette
      const flatY = sy < 0 ? sy * 0.42 : sy;
      const px = lobe.x + sx * lobe.rx;
      const py = lobe.y + flatY * lobe.ry;
      const pz = lobe.z + sz * lobe.rz;

      positions[off + i3] = px;
      positions[off + i3 + 1] = py;
      positions[off + i3 + 2] = pz;

      // Blend lobe sphere normal with overall cloud-dome normal for cohesive anime cel shading!
      const lx = srcNorm[i3];
      const ly = sy < 0 ? srcNorm[i3 + 1] * 1.15 - 0.18 : srcNorm[i3 + 1];
      const lz = srcNorm[i3 + 2];

      const gx = px * 0.09;
      const gy = (py + 0.8) * 0.24;
      const gz = pz * 0.14;

      const nx = lx * 0.62 + gx * 0.38;
      const ny = ly * 0.62 + gy * 0.38;
      const nz = lz * 0.62 + gz * 0.38;
      const inv = 1 / (Math.hypot(nx, ny, nz) || 1);

      normals[off + i3] = nx * inv;
      normals[off + i3 + 1] = ny * inv;
      normals[off + i3 + 2] = nz * inv;
    }
  }

  baseSphere.dispose();
  if (nonIdx !== baseSphere) nonIdx.dispose();

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  return merged;
}

/**
 * Builds a sculpted 360-degree distant Hyrule mountain ridge ring with iconic landmarks
 * (Dueling Peaks split summit, Death Mountain caldera, Hebra alpine ridge & rolling plateaus).
 */
function createHyruleMountainRingGeometry(
  radius: number,
  baseY: number,
  minPeakY: number,
  maxPeakY: number,
  radialSegments: number,
  heightRings: number,
  seedOffset: number,
  includeLandmarks: boolean
): THREE.BufferGeometry {
  const cols = radialSegments + 1;
  const rows = heightRings + 1;
  const vertCount = cols * rows;
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices = new Uint32Array(radialSegments * heightRings * 6);

  const sampleRidgeHeight = (theta: number): number => {
    // Multi-harmonic mountain ridge profile
    let h =
      0.34 +
      0.24 * Math.sin(theta * 3.0 + seedOffset) +
      0.18 * Math.sin(theta * 7.0 - seedOffset * 1.7 + 0.8) +
      0.13 * Math.cos(theta * 13.0 + seedOffset * 0.6) +
      0.08 * Math.sin(theta * 23.0 - 0.5) +
      0.045 * Math.cos(theta * 37.0 + seedOffset);
    h = Math.max(0.06, Math.min(1.0, h));
    // Sculpt sharper alpine peaks out of upper harmonics
    h = Math.pow(h, 1.18);

    if (includeLandmarks) {
      // Landmark 1: Iconic Dueling Peaks split summit near forward-right vista (theta ≈ -0.35 rad from -Z)
      const dDuel = Math.atan2(Math.sin(theta - 4.35), Math.cos(theta - 4.35));
      const duelEnv = Math.exp(-(dDuel * dDuel) / 0.055);
      const cleft = 1.0 - 0.52 * Math.exp(-(dDuel * dDuel) / 0.0022);
      h = Math.max(h, duelEnv * cleft * 0.96);

      // Landmark 2: Majestic Death Mountain broad volcanic peak near forward-left vista
      const dDeath = Math.atan2(Math.sin(theta - 5.25), Math.cos(theta - 5.25));
      const deathEnv = Math.exp(-(dDeath * dDeath) / 0.075);
      const caldera = 1.0 - 0.14 * Math.exp(-(dDeath * dDeath) / 0.004);
      h = Math.max(h, deathEnv * caldera * 0.92);

      // Landmark 3: Sweeping Hebra Alpine spire range to the west/east
      const dHebra = Math.atan2(Math.sin(theta - 2.4), Math.cos(theta - 2.4));
      const hebraEnv = Math.exp(-(dHebra * dHebra) / 0.14) * (0.78 + 0.22 * Math.sin(theta * 19.0));
      h = Math.max(h, hebraEnv * 0.86);
    }

    return minPeakY + (maxPeakY - minPeakY) * Math.min(1.0, h);
  };

  let vi = 0;
  let ui = 0;
  for (let r = 0; r <= heightRings; r++) {
    const v = r / heightRings; // 0 = valley floor, 1 = ridge summit
    for (let c = 0; c <= radialSegments; c++) {
      const u = c / radialSegments;
      const theta = u * Math.PI * 2;
      const ridgeY = sampleRidgeHeight(theta);

      // Taper inward slightly at summit & add sculptural crag facets along mid-slopes
      const facetOffset =
        Math.sin(theta * 17.0 + r * 1.3 + seedOffset) * 10.0 * v * (1.0 - v * 0.4) +
        Math.cos(theta * 29.0 - r * 0.9) * 5.0 * v;
      const rad = radius - v * 26.0 + facetOffset;
      const y = baseY + (ridgeY - baseY) * Math.pow(v, 0.92);

      positions[vi] = Math.cos(theta) * rad;
      positions[vi + 1] = y;
      positions[vi + 2] = Math.sin(theta) * rad;
      vi += 3;

      uvs[ui] = u;
      uvs[ui + 1] = v;
      ui += 2;
    }
  }

  let ii = 0;
  for (let r = 0; r < heightRings; r++) {
    for (let c = 0; c < radialSegments; c++) {
      const a = r * cols + c;
      const b = a + 1;
      const d = (r + 1) * cols + c;
      const e = d + 1;
      // Inward-facing winding (viewed from inside the ring!)
      indices[ii++] = a;
      indices[ii++] = d;
      indices[ii++] = b;
      indices[ii++] = b;
      indices[ii++] = d;
      indices[ii++] = e;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeVertexNormals();
  return geo;
}

interface CloudSlot {
  angle: number;
  radius: number;
  height: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
  rotY: number;
  driftSpeed: number;
  bobPhase: number;
}

const CLOUD_COUNT = 24;

/**
 * Painterly Breath of the Wild Sky System:
 * - Atmospheric Rayleigh/Mie shader sky dome with sun disk, Mie halo, cirrus wisps & twilight stars
 * - Two-layer sculpted distant Hyrule mountain silhouette rings with aerial perspective valley mist
 * - 34 drifting multi-lobe 3D cel-shaded billowy cumulus clouds
 * Total draw calls: 4 (sky dome + 2 mountain rings + 1 instanced cloud mesh).
 */
export class ZeldaSkySystem {
  readonly group = new THREE.Group();
  private readonly skyGeo: THREE.BufferGeometry;
  private readonly skyMat: THREE.ShaderMaterial;
  private readonly skyMesh: THREE.Mesh;

  private readonly farMtnGeo: THREE.BufferGeometry;
  private readonly farMtnMat: THREE.ShaderMaterial;
  private readonly farMtnMesh: THREE.Mesh;

  private readonly nearMtnGeo: THREE.BufferGeometry;
  private readonly nearMtnMat: THREE.ShaderMaterial;
  private readonly nearMtnMesh: THREE.Mesh;

  private readonly cloudGeo: THREE.BufferGeometry;
  private readonly cloudMat: THREE.ShaderMaterial;
  private readonly cloudInst: THREE.InstancedMesh;
  private readonly clouds: CloudSlot[] = [];

  private enabled = true;
  private readonly _dummy = new THREE.Object3D();
  private readonly _sunDir = new THREE.Vector3(-0.48, 0.34, -0.81).normalize();
  private readonly _target = {
    zenith: SKY_PALETTES.clear.zenith.clone(),
    midSky: SKY_PALETTES.clear.midSky.clone(),
    horizon: SKY_PALETTES.clear.horizon.clone(),
    lower: SKY_PALETTES.clear.lower.clone(),
    sunCore: SKY_PALETTES.clear.sunCore.clone(),
    sunHalo: SKY_PALETTES.clear.sunHalo.clone(),
    cloudTop: SKY_PALETTES.clear.cloudTop.clone(),
    cloudMid: SKY_PALETTES.clear.cloudMid.clone(),
    cloudBot: SKY_PALETTES.clear.cloudBot.clone(),
    cloudRim: SKY_PALETTES.clear.cloudRim.clone(),
    mtnFarLit: SKY_PALETTES.clear.mtnFarLit.clone(),
    mtnFarShadow: SKY_PALETTES.clear.mtnFarShadow.clone(),
    mtnNearLit: SKY_PALETTES.clear.mtnNearLit.clone(),
    mtnNearShadow: SKY_PALETTES.clear.mtnNearShadow.clone(),
    mtnSnow: SKY_PALETTES.clear.mtnSnow.clone(),
  };

  constructor() {
    this.group.name = 'ZeldaSkySystem';
    const clear = SKY_PALETTES.clear;

    // 1. Atmospheric Rayleigh/Mie Shader Sky Dome
    this.skyGeo = new THREE.SphereGeometry(560, 32, 24);
    this.skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_DOME_VERT,
      fragmentShader: SKY_DOME_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: true,
      fog: false,
      uniforms: {
        uZenithColor: { value: clear.zenith.clone() },
        uMidSkyColor: { value: clear.midSky.clone() },
        uHorizonColor: { value: clear.horizon.clone() },
        uLowerColor: { value: clear.lower.clone() },
        uFogColor: { value: new THREE.Color('#a0d8f5') },
        uSunDir: { value: this._sunDir.clone() },
        uSunCoreColor: { value: clear.sunCore.clone() },
        uSunHaloColor: { value: clear.sunHalo.clone() },
        uSunIntensity: { value: clear.sunIntensity },
        uStarIntensity: { value: clear.starIntensity },
        uCirrusOpacity: { value: clear.cirrusOpacity },
        uTime: { value: 0 },
        uFlash: { value: 0 },
      },
    });
    this.skyMesh = new THREE.Mesh(this.skyGeo, this.skyMat);
    this.skyMesh.frustumCulled = false;
    this.skyMesh.castShadow = false;
    this.skyMesh.receiveShadow = false;
    this.skyMesh.renderOrder = -10;
    this.group.add(this.skyMesh);

    // 2. Far Majestic Hyrule Mountain Silhouette Ring (Dueling Peaks, Death Mountain, Hebra Spires)
    this.farMtnGeo = createHyruleMountainRingGeometry(495, -52, 42, 128, 96, 3, 0.4, true);
    this.farMtnMat = new THREE.ShaderMaterial({
      vertexShader: MOUNTAIN_VERT,
      fragmentShader: MOUNTAIN_FRAG,
      depthWrite: false,
      depthTest: true,
      fog: false,
      uniforms: {
        uLitColor: { value: clear.mtnFarLit.clone() },
        uShadowColor: { value: clear.mtnFarShadow.clone() },
        uSnowColor: { value: clear.mtnSnow.clone() },
        uFogColor: this.skyMat.uniforms.uFogColor,
        uSunDir: this.skyMat.uniforms.uSunDir,
        uHazeStrength: { value: clear.mtnHazeStrength },
        uSnowThreshold: { value: 0.76 },
      },
    });
    this.farMtnMesh = new THREE.Mesh(this.farMtnGeo, this.farMtnMat);
    this.farMtnMesh.frustumCulled = false;
    this.farMtnMesh.castShadow = false;
    this.farMtnMesh.receiveShadow = false;
    this.farMtnMesh.renderOrder = -9;
    this.group.add(this.farMtnMesh);

    // 3. Mid-Far Rolling Hyrule Foothills Ring (layered depth & valley mist parallax)
    this.nearMtnGeo = createHyruleMountainRingGeometry(425, -48, 22, 66, 72, 2, 2.3, false);
    this.nearMtnMat = new THREE.ShaderMaterial({
      vertexShader: MOUNTAIN_VERT,
      fragmentShader: MOUNTAIN_FRAG,
      depthWrite: false,
      depthTest: true,
      fog: false,
      uniforms: {
        uLitColor: { value: clear.mtnNearLit.clone() },
        uShadowColor: { value: clear.mtnNearShadow.clone() },
        uSnowColor: { value: clear.mtnSnow.clone() },
        uFogColor: this.skyMat.uniforms.uFogColor,
        uSunDir: this.skyMat.uniforms.uSunDir,
        uHazeStrength: { value: clear.mtnHazeStrength * 0.72 },
        uSnowThreshold: { value: 0.94 },
      },
    });
    this.nearMtnMesh = new THREE.Mesh(this.nearMtnGeo, this.nearMtnMat);
    this.nearMtnMesh.frustumCulled = false;
    this.nearMtnMesh.castShadow = false;
    this.nearMtnMesh.receiveShadow = false;
    this.nearMtnMesh.renderOrder = -8;
    this.group.add(this.nearMtnMesh);

    // 4. Drifting 3D Multi-Lobe Cel-Shaded Cumulus Clouds (1 InstancedMesh draw call!)
    this.cloudGeo = createStylizedCloudGeometry();
    this.cloudMat = new THREE.ShaderMaterial({
      vertexShader: CLOUD_VERT,
      fragmentShader: CLOUD_FRAG,
      transparent: false,
      depthWrite: true,
      depthTest: true,
      fog: false,
      uniforms: {
        uCloudTop: { value: clear.cloudTop.clone() },
        uCloudMid: { value: clear.cloudMid.clone() },
        uCloudBot: { value: clear.cloudBot.clone() },
        uCloudRim: { value: clear.cloudRim.clone() },
        uCloudAlpha: { value: clear.cloudAlpha },
        uSunDir: this.skyMat.uniforms.uSunDir,
        uFogColor: this.skyMat.uniforms.uFogColor,
      },
    });
    this.cloudInst = new THREE.InstancedMesh(this.cloudGeo, this.cloudMat, CLOUD_COUNT);
    this.cloudInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.cloudInst.frustumCulled = false;
    this.cloudInst.castShadow = false;
    this.cloudInst.receiveShadow = false;
    this.cloudInst.renderOrder = -7;
    this.group.add(this.cloudInst);

    // Deterministic ring of sculpted cumulus clouds framing the sky vista cleanly
    for (let i = 0; i < CLOUD_COUNT; i++) {
      const frac = i / CLOUD_COUNT;
      const tier = i % 2;
      const jitter = Math.sin(i * 12.9898) * 43758.5453;
      const r01 = jitter - Math.floor(jitter);
      const jitter2 = Math.sin(i * 78.233 + 1.7) * 24634.6345;
      const r02 = jitter2 - Math.floor(jitter2);

      this.clouds.push({
        angle: frac * Math.PI * 2 + (r01 - 0.5) * 0.14,
        radius: tier === 0 ? 245 + r01 * 70 : 320 + r02 * 65,
        height: tier === 0 ? 78 + r02 * 44 : 106 + r01 * 52,
        scaleX: 1.55 + r01 * 1.45,
        scaleY: 1.15 + r02 * 0.95,
        scaleZ: 1.35 + r02 * 1.15,
        rotY: frac * Math.PI * 2 + Math.PI * 0.5 + (r01 - 0.5) * 0.5,
        driftSpeed: (0.0055 + r02 * 0.005) * (tier === 0 ? 1.15 : 0.8),
        bobPhase: r01 * Math.PI * 2,
      });
    }
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.group.visible = enabled;
  }

  update(
    cameraPos: THREE.Vector3,
    originX: number,
    originS: number,
    biome: number,
    weather: WeatherRenderSnapshot | undefined,
    fogColor: THREE.Color,
    dt: number,
    timeSec: number,
    qualityTier: 0 | 1 | 2
  ): void {
    if (!this.enabled) return;

    const rate = Math.min(1, Math.max(0.02, dt * 2.2));
    const prevId: WeatherId = weather?.prev ?? 'clear';
    const curId: WeatherId = weather?.current ?? 'clear';
    const trans = weather ? THREE.MathUtils.clamp(weather.transition, 0, 1) : 1.0;
    const prevPal = SKY_PALETTES[prevId] ?? SKY_PALETTES.clear;
    const curPal = SKY_PALETTES[curId] ?? SKY_PALETTES.clear;
    const nightMix = biome === 3 ? 0.84 : 0.0;

    // Interpolate active sky, cloud & distant mountain palettes smoothly
    const T = this._target;
    T.zenith.copy(prevPal.zenith).lerp(curPal.zenith, trans);
    T.midSky.copy(prevPal.midSky).lerp(curPal.midSky, trans);
    T.horizon.copy(prevPal.horizon).lerp(curPal.horizon, trans);
    T.lower.copy(prevPal.lower).lerp(curPal.lower, trans);
    T.sunCore.copy(prevPal.sunCore).lerp(curPal.sunCore, trans);
    T.sunHalo.copy(prevPal.sunHalo).lerp(curPal.sunHalo, trans);
    T.cloudTop.copy(prevPal.cloudTop).lerp(curPal.cloudTop, trans);
    T.cloudMid.copy(prevPal.cloudMid).lerp(curPal.cloudMid, trans);
    T.cloudBot.copy(prevPal.cloudBot).lerp(curPal.cloudBot, trans);
    T.cloudRim.copy(prevPal.cloudRim).lerp(curPal.cloudRim, trans);
    T.mtnFarLit.copy(prevPal.mtnFarLit).lerp(curPal.mtnFarLit, trans);
    T.mtnFarShadow.copy(prevPal.mtnFarShadow).lerp(curPal.mtnFarShadow, trans);
    T.mtnNearLit.copy(prevPal.mtnNearLit).lerp(curPal.mtnNearLit, trans);
    T.mtnNearShadow.copy(prevPal.mtnNearShadow).lerp(curPal.mtnNearShadow, trans);
    T.mtnSnow.copy(prevPal.mtnSnow).lerp(curPal.mtnSnow, trans);

    let targetSunInt = THREE.MathUtils.lerp(prevPal.sunIntensity, curPal.sunIntensity, trans);
    let targetStarInt = THREE.MathUtils.lerp(prevPal.starIntensity, curPal.starIntensity, trans);
    let targetCirrus = THREE.MathUtils.lerp(prevPal.cirrusOpacity, curPal.cirrusOpacity, trans);
    let targetCloudAlpha = THREE.MathUtils.lerp(prevPal.cloudAlpha, curPal.cloudAlpha, trans);
    let targetMtnHaze = THREE.MathUtils.lerp(prevPal.mtnHazeStrength, curPal.mtnHazeStrength, trans);

    // Subtle Gerudo/Eldin warm golden sky inflection in Biome 2 during clear weather
    if (biome === 2 && curId === 'clear') {
      T.horizon.lerp(GERUDO_HORIZON_TINT, 0.36);
      T.mtnFarLit.lerp(GERUDO_MTN_FAR_TINT, 0.42);
      T.mtnNearLit.lerp(GERUDO_MTN_NEAR_TINT, 0.42);
    }

    if (nightMix > 0.01) {
      T.zenith.lerp(NIGHT_SKY_PALETTE.zenith, nightMix);
      T.midSky.lerp(NIGHT_SKY_PALETTE.midSky, nightMix);
      T.horizon.lerp(NIGHT_SKY_PALETTE.horizon, nightMix);
      T.lower.lerp(NIGHT_SKY_PALETTE.lower, nightMix);
      T.sunCore.lerp(NIGHT_SKY_PALETTE.sunCore, nightMix);
      T.sunHalo.lerp(NIGHT_SKY_PALETTE.sunHalo, nightMix);
      T.cloudTop.lerp(NIGHT_SKY_PALETTE.cloudTop, nightMix);
      T.cloudMid.lerp(NIGHT_SKY_PALETTE.cloudMid, nightMix);
      T.cloudBot.lerp(NIGHT_SKY_PALETTE.cloudBot, nightMix);
      T.cloudRim.lerp(NIGHT_SKY_PALETTE.cloudRim, nightMix);
      T.mtnFarLit.lerp(NIGHT_SKY_PALETTE.mtnFarLit, nightMix);
      T.mtnFarShadow.lerp(NIGHT_SKY_PALETTE.mtnFarShadow, nightMix);
      T.mtnNearLit.lerp(NIGHT_SKY_PALETTE.mtnNearLit, nightMix);
      T.mtnNearShadow.lerp(NIGHT_SKY_PALETTE.mtnNearShadow, nightMix);
      T.mtnSnow.lerp(NIGHT_SKY_PALETTE.mtnSnow, nightMix);
      targetSunInt = THREE.MathUtils.lerp(targetSunInt, NIGHT_SKY_PALETTE.sunIntensity, nightMix);
      targetStarInt = THREE.MathUtils.lerp(targetStarInt, NIGHT_SKY_PALETTE.starIntensity, nightMix);
      targetCirrus = THREE.MathUtils.lerp(targetCirrus, NIGHT_SKY_PALETTE.cirrusOpacity, nightMix);
      targetCloudAlpha = THREE.MathUtils.lerp(targetCloudAlpha, NIGHT_SKY_PALETTE.cloudAlpha, nightMix);
      targetMtnHaze = THREE.MathUtils.lerp(targetMtnHaze, NIGHT_SKY_PALETTE.mtnHazeStrength, nightMix);
    }

    // Smoothly approach target uniforms
    const su = this.skyMat.uniforms;
    (su.uZenithColor.value as THREE.Color).lerp(T.zenith, rate);
    (su.uMidSkyColor.value as THREE.Color).lerp(T.midSky, rate);
    (su.uHorizonColor.value as THREE.Color).lerp(T.horizon, rate);
    (su.uLowerColor.value as THREE.Color).lerp(T.lower, rate);
    (su.uSunCoreColor.value as THREE.Color).lerp(T.sunCore, rate);
    (su.uSunHaloColor.value as THREE.Color).lerp(T.sunHalo, rate);
    (su.uFogColor.value as THREE.Color).copy(fogColor);
    su.uSunIntensity.value += (targetSunInt - su.uSunIntensity.value) * rate;
    su.uStarIntensity.value += (targetStarInt - su.uStarIntensity.value) * rate;
    su.uCirrusOpacity.value += (targetCirrus - su.uCirrusOpacity.value) * rate;
    su.uTime.value = timeSec;
    su.uFlash.value = weather?.lightningFlash ?? 0;

    // Lower sun gently at golden-hour sunset for iconic glowing horizon disk
    const isSunset = curId === 'sunset';
    const sunElev = isSunset ? 0.16 : 0.34;
    this._sunDir.set(-0.48, sunElev, -0.82).normalize();
    (su.uSunDir.value as THREE.Vector3).lerp(this._sunDir, rate).normalize();

    const cu = this.cloudMat.uniforms;
    (cu.uCloudTop.value as THREE.Color).lerp(T.cloudTop, rate);
    (cu.uCloudMid.value as THREE.Color).lerp(T.cloudMid, rate);
    (cu.uCloudBot.value as THREE.Color).lerp(T.cloudBot, rate);
    (cu.uCloudRim.value as THREE.Color).lerp(T.cloudRim, rate);
    cu.uCloudAlpha.value += (targetCloudAlpha - cu.uCloudAlpha.value) * rate;

    const fmu = this.farMtnMat.uniforms;
    (fmu.uLitColor.value as THREE.Color).lerp(T.mtnFarLit, rate);
    (fmu.uShadowColor.value as THREE.Color).lerp(T.mtnFarShadow, rate);
    (fmu.uSnowColor.value as THREE.Color).lerp(T.mtnSnow, rate);
    fmu.uHazeStrength.value += (targetMtnHaze - fmu.uHazeStrength.value) * rate;

    const nmu = this.nearMtnMat.uniforms;
    (nmu.uLitColor.value as THREE.Color).lerp(T.mtnNearLit, rate);
    (nmu.uShadowColor.value as THREE.Color).lerp(T.mtnNearShadow, rate);
    (nmu.uSnowColor.value as THREE.Color).lerp(T.mtnSnow, rate);
    nmu.uHazeStrength.value += (targetMtnHaze * 0.72 - nmu.uHazeStrength.value) * rate;

    // Keep sky dome & mountain rings centered on camera with subtle parallax rotation as you travel
    this.skyMesh.position.copy(cameraPos);
    const baseHorizonY = cameraPos.y - 16.0;
    this.farMtnMesh.position.set(cameraPos.x, baseHorizonY, cameraPos.z);
    this.farMtnMesh.rotation.y = originS * 0.00012 + originX * 0.00008;

    this.nearMtnMesh.position.set(cameraPos.x, baseHorizonY - 2.0, cameraPos.z);
    this.nearMtnMesh.rotation.y = originS * 0.00022 - originX * 0.00011;

    // Drift 3D cel-shaded clouds smoothly around the sky dome (scale count by qualityTier for 60 FPS)
    const activeClouds = qualityTier === 2 ? CLOUD_COUNT : qualityTier === 1 ? 18 : 12;
    const d = this._dummy;
    const windMul = 1.0 + Math.abs(weather?.windX ?? 0) * 0.14;
    for (let i = 0; i < activeClouds; i++) {
      const c = this.clouds[i];
      const ang = c.angle + timeSec * c.driftSpeed * windMul;
      const bob = Math.sin(timeSec * 0.35 + c.bobPhase) * 1.8;
      d.position.set(
        cameraPos.x + Math.cos(ang) * c.radius,
        cameraPos.y + c.height + bob,
        cameraPos.z + Math.sin(ang) * c.radius
      );
      d.rotation.set(0, -ang + Math.PI * 0.5 + (c.rotY - c.angle) * 0.25, 0);
      d.scale.set(c.scaleX, c.scaleY, c.scaleZ);
      d.updateMatrix();
      this.cloudInst.setMatrixAt(i, d.matrix);
    }
    this.cloudInst.count = activeClouds;
    this.cloudInst.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.skyGeo.dispose();
    this.skyMat.dispose();
    this.farMtnGeo.dispose();
    this.farMtnMat.dispose();
    this.nearMtnGeo.dispose();
    this.nearMtnMat.dispose();
    this.cloudGeo.dispose();
    this.cloudMat.dispose();
  }
}
