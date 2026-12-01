import * as THREE from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { getBootLoader } from '../ui/BootLoader';

export interface PbrTextureSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
}

export interface RealPbrBank {
  asphalt: PbrTextureSet;
  grass: PbrTextureSet;
  cliff: PbrTextureSet;
  concrete: PbrTextureSet;
  wood: PbrTextureSet;
  brick: PbrTextureSet;
  stone: PbrTextureSet;
}

let _cachedBank: RealPbrBank | null = null;
let _cachedHdriEnv: THREE.Texture | null = null;
let _hdriPromise: Promise<THREE.Texture | null> | null = null;

function resolvePublicUrl(relPath: string): string {
  const rawBase = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL;
  const base =
    rawBase && rawBase.length > 0 ? (rawBase.endsWith('/') ? rawBase : `${rawBase}/`) : './';
  const rel = `${base}${relPath.replace(/^\/+/, '')}`;
  try {
    return new URL(rel, document.baseURI || window.location.href).href;
  } catch {
    return rel;
  }
}

function loadPbrTex(
  loader: THREE.TextureLoader,
  relPath: string,
  srgb: boolean,
  maxAniso: number,
  onSettled?: () => void
): THREE.Texture {
  const tex = loader.load(resolvePublicUrl(relPath), onSettled, undefined, onSettled);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = Math.min(16, Math.max(4, maxAniso));
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  return tex;
}

/**
 * Returns the singleton bank of real CC0 photo-scanned 1K PBR textures (Poly Haven):
 * - asphalt_04 (smooth highway tarmac diffuse/normal/roughness)
 * - aerial_grass_rock (large-scale open-world coastal grass & pebble ground)
 * - cliff_side (stratified coastal sandstone/limestone cliff rock)
 * - brushed_concrete (weathered architectural concrete for curbs & structures)
 *
 * Textures stream in asynchronously via TextureLoader with mipmaps & 16x anisotropic filtering.
 */
export function getRealPbrBank(renderer?: THREE.WebGLRenderer): RealPbrBank {
  if (_cachedBank) return _cachedBank;

  const loader = new THREE.TextureLoader();
  const maxAniso = renderer ? renderer.capabilities.getMaxAnisotropy() : 8;
  const boot = getBootLoader();
  const totalTextures = 7 * 3;
  let loadedTextures = 0;
  const onTexSettled = () => {
    loadedTextures++;
    boot.reportPbrTextureProgress(loadedTextures, totalTextures);
  };

  const makeSet = (prefix: string): PbrTextureSet => ({
    map: loadPbrTex(loader, `textures/${prefix}_diff.webp`, true, maxAniso, onTexSettled),
    normalMap: loadPbrTex(loader, `textures/${prefix}_nor.webp`, false, maxAniso, onTexSettled),
    roughnessMap: loadPbrTex(loader, `textures/${prefix}_rough.webp`, false, maxAniso, onTexSettled),
  });

  _cachedBank = {
    asphalt: makeSet('asphalt'),
    grass: makeSet('grass'),
    cliff: makeSet('cliff'),
    concrete: makeSet('concrete'),
    wood: makeSet('wood'),
    brick: makeSet('brick'),
    stone: makeSet('stone'),
  };
  return _cachedBank;
}

// ---------------------------------------------------------------------------
// World PBR surface overlays (road / curb / terrain)
// ---------------------------------------------------------------------------
// Self-contained shader extensions chained AFTER any existing onBeforeCompile hook (e.g. ZeldaToon's
// world shaders). They only INSERT code before stock three.js include anchors and use their own
// `wpbr`-prefixed varyings / uniforms, so they stay compatible with upstream material shader edits.

export type WorldPbrOverlayKind = 'road' | 'curb' | 'terrain';

/** Shared uniforms driving every world PBR overlay (updated once per frame by WorldRenderer). */
export const WORLD_PBR_UNIFORMS = {
  /** Absolute floating-origin offset: (originX, originY, originS). */
  uWpbrOrigin: { value: new THREE.Vector3() },
  /** 0 = dry, 1 = soaked (rain/storm): darkens albedo & polishes asphalt into a wet specular sheen. */
  uWpbrWetness: { value: 0 },
};

export function updateWorldPbrUniforms(
  originX: number,
  originY: number,
  originS: number,
  wetness: number
): void {
  WORLD_PBR_UNIFORMS.uWpbrOrigin.value.set(originX, originY, originS);
  const w = WORLD_PBR_UNIFORMS.uWpbrWetness;
  w.value = Math.max(0, Math.min(1, wetness));
}

const WPBR_VERT_PARS = /* glsl */ `
varying vec3 vWpbrWorld;
varying vec3 vWpbrWNormal;
varying vec2 vWpbrUv;
`;

const WPBR_VERT_MAIN = /* glsl */ `
{
	vec4 wpbrW = vec4( transformed, 1.0 );
	vec3 wpbrN = objectNormal;
	#ifdef USE_INSTANCING
		wpbrW = instanceMatrix * wpbrW;
		wpbrN = mat3( instanceMatrix ) * wpbrN;
	#endif
	wpbrW = modelMatrix * wpbrW;
	vWpbrWorld = wpbrW.xyz;
	vWpbrWNormal = normalize( mat3( modelMatrix ) * wpbrN );
	vWpbrUv = uv;
}
`;

const WPBR_FRAG_PARS = /* glsl */ `
varying vec3 vWpbrWorld;
varying vec3 vWpbrWNormal;
varying vec2 vWpbrUv;
uniform vec3 uWpbrOrigin;
uniform float uWpbrWetness;
float wpbrHash( vec2 p ) {
	p = fract( p * vec2( 233.34, 851.73 ) );
	p += dot( p, p + 23.45 );
	return fract( p.x * p.y );
}
float wpbrNoise( vec2 p ) {
	vec2 i = floor( p );
	vec2 f = fract( p );
	vec2 u = f * f * ( 3.0 - 2.0 * f );
	return mix(
		mix( wpbrHash( i ), wpbrHash( i + vec2( 1.0, 0.0 ) ), u.x ),
		mix( wpbrHash( i + vec2( 0.0, 1.0 ) ), wpbrHash( i + vec2( 1.0, 1.0 ) ), u.x ),
		u.y
	);
}
// Lattice-periodic value noise (period in lattice cells) so UV-snapped ribbons never pop.
float wpbrTileNoise( vec2 p, vec2 period ) {
	vec2 i = floor( p );
	vec2 f = fract( p );
	vec2 u = f * f * ( 3.0 - 2.0 * f );
	vec2 i0 = mod( i, period );
	vec2 i1 = mod( i + 1.0, period );
	return mix(
		mix( wpbrHash( i0 ), wpbrHash( vec2( i1.x, i0.y ) ), u.x ),
		mix( wpbrHash( vec2( i0.x, i1.y ) ), wpbrHash( i1 ), u.x ),
		u.y
	);
}
`;

// ---------------------------- ROAD ----------------------------------------
// roughnessMap packs: R = thermoplastic paint integrity (1 intact, 0 chipped), G = authored roughness
// (tire tracks 0.42-0.50 / aggregate 0.76 / shoulders 0.80), B = cavity (1 clean, <1 cracks & tar seams).
const WPBR_ROAD_COLOR = /* glsl */ `
vec4 wpbrRoadTex = vec4( 1.0, 0.78, 1.0, 1.0 );
float wpbrPaint = 0.0;
float wpbrTrack = 0.0;
{
	#ifdef USE_ROUGHNESSMAP
		wpbrRoadTex = texture2D( roughnessMap, vRoughnessMapUv );
	#endif
	float u = vWpbrUv.x;
	// Analytic rubber-polished wheel paths (2 per lane, 4 lanes)
	float tw = 0.0;
	for ( int i = 0; i < 4; i++ ) {
		float lc = 0.125 + float( i ) * 0.25;
		float dL = ( u - ( lc - 0.044 ) ) / 0.030;
		float dR = ( u - ( lc + 0.044 ) ) / 0.030;
		tw += exp( -dL * dL ) + exp( -dR * dR );
	}
	wpbrTrack = clamp( tw, 0.0, 1.0 );

	// Painted thermoplastic detected by brightness (robust to upstream marking layout changes)
	float wpbrLuma = dot( diffuseColor.rgb, vec3( 0.299, 0.587, 0.114 ) );
	wpbrPaint = smoothstep( 0.15, 0.32, wpbrLuma );

	// Crisp vibrant markings: re-grade to clean highway yellow (#f7b924) & bright white (#f4f6fa)
	float chromaRatio = ( diffuseColor.r - diffuseColor.b ) / max( wpbrLuma, 0.04 );
	float isYellow = smoothstep( 0.45, 0.95, chromaRatio );
	float paintDetail = clamp( wpbrLuma / 0.52, 0.82, 1.08 ) * ( 0.94 + 0.06 * wpbrRoadTex.b );
	vec3 paintCol = mix( vec3( 0.86, 0.88, 0.91 ), vec3( 0.90, 0.47, 0.02 ), isYellow ) * paintDetail;
	diffuseColor.rgb = mix( diffuseColor.rgb, paintCol, wpbrPaint * 0.92 );
	// Subtle wear only: small chips let the aggregate peek through the thermoplastic edges
	float chip = ( 1.0 - wpbrRoadTex.r ) * wpbrPaint;
	diffuseColor.rgb *= mix( 1.0, 0.22, chip * 0.75 );

	// Deep sun-baked blue-charcoal aggregate grade (#323a48 family) so lines, curbs & sky-blue sheen pop
	vec3 blueCharcoal = vec3( 0.39, 0.45, 0.58 );
	diffuseColor.rgb *= mix( blueCharcoal, vec3( 1.0 ), wpbrPaint );
	// Tar-sealed cracks / paving seams & subtle rubber darkening in wheel paths
	diffuseColor.rgb *= mix( 0.52, 1.0, wpbrRoadTex.b );
	diffuseColor.rgb *= 1.0 - wpbrTrack * ( 1.0 - wpbrPaint ) * 0.08;
	// Wet road darkening
	diffuseColor.rgb *= 1.0 - uWpbrWetness * 0.32;
}
`;

const WPBR_ROAD_ROUGHNESS = /* glsl */ `
{
	float rAuth = wpbrRoadTex.g;
	// Smooth glossy painted thermoplastic (unless chipped back to raw aggregate)
	rAuth = mix( rAuth, 0.55, wpbrPaint * wpbrRoadTex.r );
	// Wet sheen: polish everything, puddle-gloss the wheel paths & tar seams
	float wetGloss = uWpbrWetness * ( 0.55 + 0.30 * wpbrTrack + 0.15 * ( 1.0 - wpbrRoadTex.b ) );
	rAuth = mix( rAuth, rAuth * 0.32, clamp( wetGloss, 0.0, 1.0 ) );
	roughnessFactor = clamp( rAuth, 0.08, 1.0 );
}
`;

// ---------------------------- CURB ----------------------------------------
const WPBR_CURB_COLOR = /* glsl */ `
float wpbrCurbChip = 0.0;
{
	float u = vWpbrUv.x;
	float v = vWpbrUv.y;
	// 4 m per V unit; noise is lattice-periodic in V so 4 m UV re-basing never pops
	float nA = wpbrTileNoise( vec2( u * 6.0, v * 16.0 ), vec2( 6.0, 16.0 ) );
	float nB = wpbrTileNoise( vec2( u * 22.0, v * 64.0 ), vec2( 22.0, 64.0 ) );
	float nC = wpbrTileNoise( vec2( u * 3.0, v * 4.0 ), vec2( 3.0, 4.0 ) );
	#ifdef USE_MAP
		vec3 concrete = texture2D( map, vMapUv ).rgb;
	#else
		vec3 concrete = vec3( 0.42, 0.41, 0.39 );
	#endif
	float concreteLuma = dot( concrete, vec3( 0.299, 0.587, 0.114 ) );
	// Clean vivid racing blocks: red (#e63946) / white (#f4f6fa), 2 m each
	float blkFull = fract( v );
	float isRed = step( 0.5, blkFull );
	vec3 paint = mix( vec3( 0.86, 0.88, 0.91 ), vec3( 0.78, 0.045, 0.055 ), isRed );
	paint *= clamp( 0.82 + concreteLuma * 0.45, 0.85, 1.06 ) * ( 0.94 + 0.08 * nC );
	// Light chipping on the raised chamfer edges reveals the concrete underneath
	float edge = 1.0 - smoothstep( 0.0, 0.16, min( u, 1.0 - u ) );
	wpbrCurbChip = smoothstep( 0.74, 0.86, nA * 0.62 + nB * 0.38 + edge * 0.18 );
	vec3 curbCol = mix( paint, concrete * vec3( 0.95, 0.95, 0.93 ), wpbrCurbChip * 0.8 );
	// Ambient-occluded chamfer roots & recessed block joints (beveled concrete depth)
	float blk = fract( v * 2.0 );
	float joint = 1.0 - smoothstep( 0.0, 0.018, min( blk, 1.0 - blk ) );
	curbCol *= ( 1.0 - edge * 0.16 ) * ( 1.0 - joint * 0.45 );
	diffuseColor.rgb = curbCol * ( 1.0 - uWpbrWetness * 0.25 );
}
`;

const WPBR_CURB_ROUGHNESS = /* glsl */ `
roughnessFactor = clamp( mix( 0.62, 0.90, wpbrCurbChip ) * ( 1.0 - uWpbrWetness * 0.55 ), 0.1, 1.0 );
`;

const WPBR_CURB_NORMAL = /* glsl */ `
#if defined( USE_NORMALMAP_TANGENTSPACE )
{
	// Chamfered / rounded concrete profile across the curb + recessed expansion joints along it
	float u = vWpbrUv.x;
	float v = vWpbrUv.y;
	float dhdu = 0.0;
	dhdu += ( 1.0 - smoothstep( 0.0, 0.14, u ) ) * 2.6;
	dhdu -= ( 1.0 - smoothstep( 0.0, 0.14, 1.0 - u ) ) * 2.6;
	dhdu += ( 0.5 - u ) * 0.35;
	float blk = fract( v * 2.0 );
	float dhdv = 0.0;
	dhdv -= ( 1.0 - smoothstep( 0.0, 0.02, blk ) ) * 1.6;
	dhdv += ( 1.0 - smoothstep( 0.0, 0.02, 1.0 - blk ) ) * 1.6;
	vec3 wT = normalize( tbn[0] );
	vec3 wB = normalize( tbn[1] );
	normal = normalize( normal - wT * dhdu * 0.42 - wB * dhdv * 0.30 );
}
#endif
`;

// ---------------------------- TERRAIN -------------------------------------
const WPBR_TERRAIN_COLOR = /* glsl */ `
float wpbrRock = 0.0;
float wpbrLedge = 0.0;
vec2 wpbrXS = vec2( 0.0 );
{
	vec3 wp = vec3( vWpbrWorld.x + uWpbrOrigin.x, vWpbrWorld.y + uWpbrOrigin.y, uWpbrOrigin.z - vWpbrWorld.z );
	wpbrXS = wp.xz;
	vec3 wN = normalize( vWpbrWNormal );
	float slope = 1.0 - wN.y;
	float n1 = wpbrNoise( wpbrXS * 0.085 );
	float n2 = wpbrNoise( wpbrXS * 0.021 + vec2( 7.1, -3.7 ) );
	float nF = wpbrNoise( wpbrXS * 0.62 + vec2( -1.3, 9.2 ) );
	float tintLuma = max( dot( diffuse, vec3( 0.299, 0.587, 0.114 ) ), 0.05 );
	vec3 tintChroma = diffuse / tintLuma;

	// 1. Rich vibrant sunlit emerald-lime meadow (#58be38 -> #78d446 after ACES Filmic daylight)
	// Calibrated in linear space under sunIntensity ~3.35 + hillside vertex boost so sunlit slopes stay lush emerald!
	vec3 base = diffuseColor.rgb;
	float baseLuma = dot( base, vec3( 0.299, 0.587, 0.114 ) );
	float detail = clamp( baseLuma / max( tintLuma * 0.24, 0.02 ), 0.78, 1.20 );
	float limeMix = smoothstep( 0.24, 0.78, n2 * 0.68 + n1 * 0.32 );
	vec3 meadow = mix( vec3( 0.046, 0.235, 0.020 ), vec3( 0.092, 0.345, 0.030 ), limeMix );
	meadow *= ( 0.92 + nF * 0.15 ) * detail;
	// Biome / weather tint keeps canyon, alpine & twilight moods (neutral tint = pure emerald-lime)
	meadow *= mix( vec3( 1.0 ), tintChroma, 0.62 ) * ( tintLuma / 0.72 );
	vec3 meadowCol = mix( base, meadow, 0.92 );

	// 2. Lush wildflower carpet (vibrant golden-yellow #ffd633 & crisp daisy white #fffdf0)
	// Bridges seamlessly from 3D wildflower clusters across the rolling mid-distance hills like style-reference.jpg
	vec2 fc = wpbrXS * 0.85;
	vec2 fcell = floor( fc );
	vec2 ff = fract( fc ) - 0.5;
	vec2 fo = vec2( wpbrHash( fcell + 3.1 ), wpbrHash( fcell + 9.4 ) ) - 0.5;
	float fr = length( ff - fo * 0.52 );
	float cluster = smoothstep( 0.26, 0.74, wpbrNoise( wpbrXS * 0.055 + vec2( 3.3, 1.7 ) ) );
	float prob = 0.14 + 0.64 * cluster;
	float present = step( 1.0 - prob, wpbrHash( fcell + 13.7 ) );
	float fw = max( fwidth( fc.x ), fwidth( fc.y ) );
	float rad = 0.24;
	float dotMask = ( 1.0 - smoothstep( rad - fw, rad + fw, fr ) ) * present;
	// Secondary offset bloom inside dense clusters for organic bouquet feel
	vec2 fo2 = vec2( wpbrHash( fcell + 31.7 ), wpbrHash( fcell + 47.2 ) ) - 0.5;
	float fr2 = length( ff - fo2 * 0.65 );
	float dotMask2 = ( 1.0 - smoothstep( 0.17 - fw, 0.17 + fw, fr2 ) ) * present * step( 0.35, cluster );
	float combinedDot = clamp( dotMask + dotMask2, 0.0, 1.0 );
	float farT = smoothstep( 0.24, 0.60, fw );
	float cov = mix( combinedDot, min( 0.48, 3.14159 * rad * rad * prob * 3.4 ), farT );
	vec3 yellowF = vec3( 0.96, 0.56, 0.025 );
	vec3 creamF = vec3( 0.96, 0.93, 0.78 );
	vec3 flowerCol = mix( yellowF, creamF, step( 0.60, wpbrHash( fcell + 21.9 ) ) );
	flowerCol = mix( flowerCol, mix( yellowF, creamF, 0.34 ), farT ) * 0.96;
	flowerCol *= mix( vec3( 1.0 ), tintChroma, 0.42 ) * ( tintLuma / 0.72 );
	float nearFade = smoothstep( 8.0, 18.0, length( vViewPosition ) );
	float flatZone = 1.0 - smoothstep( 0.12, 0.30, slope );

	// 3. Clean sunlit light-grey rock outcrops (#9aa3ad family) with soft strata on steeper cliff faces
	wpbrRock = smoothstep( 0.18, 0.36, slope + ( n1 - 0.5 ) * 0.12 );
	float strataCoord = wp.y * 0.42 + n2 * 2.2 + nF * 0.2;
	float strata = fract( strataCoord );
	float layerHash = fract( sin( floor( strataCoord ) * 91.73 ) * 43758.5 );
	vec3 rockCol = mix( vec3( 0.28, 0.31, 0.35 ), vec3( 0.44, 0.47, 0.52 ), layerHash );
	wpbrLedge = 1.0 - smoothstep( 0.0, 0.10, strata );
	float cap = smoothstep( 0.80, 0.97, strata );
	rockCol *= ( 0.84 + 0.26 * nF ) * ( 1.0 - wpbrLedge * 0.28 ) * ( 1.0 + cap * 0.10 );
	rockCol *= mix( vec3( 1.0 ), tintChroma, 0.5 ) * ( tintLuma / 0.72 );
	vec3 rockMix = mix( base, rockCol, 0.68 );

	vec3 col = mix( meadowCol, flowerCol, cov * nearFade * flatZone * ( 1.0 - wpbrRock ) * 0.95 );
	diffuseColor.rgb = mix( col, rockMix, wpbrRock );
	diffuseColor.rgb *= 1.0 - uWpbrWetness * 0.22;
}
`;

const WPBR_TERRAIN_ROUGHNESS = /* glsl */ `
roughnessFactor = clamp( mix( roughnessFactor, 0.86, wpbrRock * 0.7 ) * ( 1.0 - uWpbrWetness * 0.12 ), 0.62, 1.0 );
`;

const WPBR_TERRAIN_NORMAL = /* glsl */ `
if ( wpbrRock > 0.01 ) {
	// Micro rock relief + soft horizontal strata ledges catching the sun
	float e = 0.35;
	float h0 = wpbrNoise( wpbrXS * 0.62 );
	float hx = wpbrNoise( ( wpbrXS + vec2( e, 0.0 ) ) * 0.62 );
	float hz = wpbrNoise( ( wpbrXS + vec2( 0.0, e ) ) * 0.62 );
	vec3 wPerturb = vec3( -( hx - h0 ), 0.0, ( hz - h0 ) ) * 2.4;
	wPerturb.y += ( wpbrLedge - 0.35 ) * 0.40;
	vec3 vPerturb = ( viewMatrix * vec4( wPerturb * wpbrRock, 0.0 ) ).xyz;
	normal = normalize( normal + vPerturb );
}
`;

function insertBefore(src: string, anchor: string, code: string): string {
  const i = src.indexOf(anchor);
  if (i < 0) return src;
  return src.slice(0, i) + code + '\n' + src.slice(i);
}

/**
 * Chains a world PBR surface overlay onto an existing MeshStandardMaterial (keeps any prior
 * onBeforeCompile hook, e.g. ZeldaToon's road/terrain shader, running first).
 */
export function applyWorldPbrOverlay(
  mat: THREE.MeshStandardMaterial,
  kind: WorldPbrOverlayKind
): void {
  const prevCompile = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey;
  mat.onBeforeCompile = function (shader, renderer) {
    prevCompile.call(this, shader, renderer);
    shader.uniforms.uWpbrOrigin = WORLD_PBR_UNIFORMS.uWpbrOrigin;
    shader.uniforms.uWpbrWetness = WORLD_PBR_UNIFORMS.uWpbrWetness;

    let vs = shader.vertexShader;
    vs = insertBefore(vs, 'void main() {', WPBR_VERT_PARS);
    vs = insertBefore(vs, '#include <fog_vertex>', WPBR_VERT_MAIN);
    shader.vertexShader = vs;

    let fs = shader.fragmentShader;
    fs = insertBefore(fs, 'void main() {', WPBR_FRAG_PARS);
    if (kind === 'road') {
      fs = insertBefore(fs, '#include <alphamap_fragment>', WPBR_ROAD_COLOR);
      fs = insertBefore(fs, '#include <metalnessmap_fragment>', WPBR_ROAD_ROUGHNESS);
    } else if (kind === 'curb') {
      fs = insertBefore(fs, '#include <alphamap_fragment>', WPBR_CURB_COLOR);
      fs = insertBefore(fs, '#include <metalnessmap_fragment>', WPBR_CURB_ROUGHNESS);
      fs = insertBefore(fs, '#include <clearcoat_normal_fragment_begin>', WPBR_CURB_NORMAL);
    } else {
      fs = insertBefore(fs, '#include <alphamap_fragment>', WPBR_TERRAIN_COLOR);
      fs = insertBefore(fs, '#include <metalnessmap_fragment>', WPBR_TERRAIN_ROUGHNESS);
      fs = insertBefore(fs, '#include <clearcoat_normal_fragment_begin>', WPBR_TERRAIN_NORMAL);
    }
    shader.fragmentShader = fs;
  };
  mat.customProgramCacheKey = function () {
    return `${prevKey.call(this)}|wpbr-${kind}-v1`;
  };
  mat.needsUpdate = true;
}

/**
 * Loads an independent instance of a bank PBR set (own repeat/offset transforms, shares the browser
 * image cache) so callers can tile it differently without mutating the shared singleton textures.
 */
export function loadPbrTextureSetInstance(
  prefix: 'asphalt' | 'grass' | 'cliff' | 'concrete' | 'wood' | 'brick' | 'stone',
  maxAniso = 8
): PbrTextureSet {
  const loader = new THREE.TextureLoader();
  return {
    map: loadPbrTex(loader, `textures/${prefix}_diff.webp`, true, maxAniso),
    normalMap: loadPbrTex(loader, `textures/${prefix}_nor.webp`, false, maxAniso),
    roughnessMap: loadPbrTex(loader, `textures/${prefix}_rough.webp`, false, maxAniso),
  };
}

/**
 * Loads the real 32-bit CC0 HDRI (`public/env/sky_day_1k.hdr`, Kloofendal Partly Cloudy PureSky)
 * via RGBELoader and prefills a GPU PMREM cubemap for authentic automotive & metallic IBL reflections.
 */
export function loadRealHdriEnvironment(
  renderer: THREE.WebGLRenderer
): Promise<THREE.Texture | null> {
  if (_cachedHdriEnv) return Promise.resolve(_cachedHdriEnv);
  if (_hdriPromise) return _hdriPromise;

  const url = resolvePublicUrl('env/sky_day_1k.hdr');
  _hdriPromise = new Promise<THREE.Texture | null>((resolve) => {
    const loader = new RGBELoader();
    loader.load(
      url,
      (hdrTex) => {
        try {
          hdrTex.mapping = THREE.EquirectangularReflectionMapping;
          const pmrem = new THREE.PMREMGenerator(renderer);
          pmrem.compileEquirectangularShader();
          const rt = pmrem.fromEquirectangular(hdrTex);
          hdrTex.dispose();
          pmrem.dispose();
          _cachedHdriEnv = rt.texture;
          getBootLoader().reportHdriDone();
          resolve(_cachedHdriEnv);
        } catch {
          hdrTex.dispose();
          getBootLoader().reportHdriDone();
          resolve(null);
        }
      },
      undefined,
      () => {
        getBootLoader().reportHdriDone();
        resolve(null);
      }
    );
  });

  return _hdriPromise;
}
