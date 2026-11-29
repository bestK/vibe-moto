import * as THREE from 'three';

export interface ZeldaToonMaterialParams {
  color?: THREE.ColorRepresentation;
  map?: THREE.Texture | null;
  vertexColors?: boolean;
  transparent?: boolean;
  opacity?: number;
  side?: THREE.Side;
  emissive?: THREE.ColorRepresentation;
  emissiveIntensity?: number;
  rimColor?: number;
  rimStrength?: number;
  rimPower?: number;
  coolRimColor?: number;
  coolRimStrength?: number;
  shadowTint?: number;
  shadowTintStrength?: number;
  specularColor?: number;
  specularStrength?: number;
  specularPower?: number;
  depthWrite?: boolean;
  alphaTest?: number;
  name?: string;
  /** Enables drifting world-space BOTW cloud shadow dapples (synced with terrain/road/grass). */
  worldCloudShadows?: boolean;
  /** Enables procedural Hyrule limestone cliff striations on steep slopes + macro painterly meadow variation. */
  terrainCliffBlend?: boolean;
}

export interface ZeldaToonUniforms {
  uZeldaRimColor: { value: THREE.Color };
  uZeldaRimStrength: { value: number };
  uZeldaRimPower: { value: number };
  uZeldaCoolRimColor: { value: THREE.Color };
  uZeldaCoolRimStrength: { value: number };
  uZeldaShadowTint: { value: THREE.Color };
  uZeldaShadowTintStrength: { value: number };
  uZeldaSpecColor: { value: THREE.Color };
  uZeldaSpecStrength: { value: number };
  uZeldaSpecPower: { value: number };
}

export interface ConvertZeldaToonOptions {
  rimColor?: number;
  rimStrength?: number;
  rimPower?: number;
  coolRimColor?: number;
  coolRimStrength?: number;
  shadowTint?: number;
  shadowTintStrength?: number;
  specularColor?: number;
  specularStrength?: number;
  specularPower?: number;
  preserveVertexColors?: boolean;
  forceVertexColors?: boolean;
  markShared?: boolean;
  skipNames?: ReadonlySet<string>;
}

/**
 * Shared world-space uniforms updated once per frame in WorldRenderer so terrain,
 * highway asphalt, and wind-swept grass share identical drifting cloud shadows & cliff palettes.
 */
export const ZELDA_WORLD_UNIFORMS = {
  uZeldaWorldOrigin: { value: new THREE.Vector3(0, 0, 0) }, // (originX, originY, originS)
  uZeldaTime: { value: 0 },
  uZeldaCloudShadowStrength: { value: 0.28 },
  uZeldaCloudWind: { value: new THREE.Vector2(4.2, 2.6) },
  uZeldaCliffLight: { value: new THREE.Color('#c8ba9b') }, // Warm sunlit Hyrule limestone
  uZeldaCliffDark: { value: new THREE.Color('#7c766c') },  // Stratified cliff crevice slate-ochre
  uZeldaMacroSun: { value: new THREE.Color('#d8f06a') },   // Luminous sunlit chartreuse meadow sweep
  uZeldaMacroCool: { value: new THREE.Color('#3f9654') },  // Deep shaded Hyrule emerald meadow sweep
};

export function updateZeldaWorldUniforms(
  originX: number,
  originY: number,
  originS: number,
  timeSec: number,
  cloudShadowStrength: number,
  windX = 4.2,
  windS = 2.6
): void {
  ZELDA_WORLD_UNIFORMS.uZeldaWorldOrigin.value.set(originX, originY, originS);
  ZELDA_WORLD_UNIFORMS.uZeldaTime.value = timeSec;
  ZELDA_WORLD_UNIFORMS.uZeldaCloudShadowStrength.value = Math.max(0, Math.min(0.65, cloudShadowStrength));
  ZELDA_WORLD_UNIFORMS.uZeldaCloudWind.value.set(windX, windS);
}

/**
 * Shared GLSL snippet computing organic drifting cloud shadows in absolute world (wx, ws) space.
 * Returns 1.0 in full sunlight and (1.0 - strength) under drifting cloud billows.
 */
export const ZELDA_CLOUD_SHADOW_GLSL = /* glsl */ `
float zeldaHash21( vec2 p ) {
	p = fract( p * vec2( 123.34, 456.21 ) );
	p += dot( p, p + 45.32 );
	return fract( p.x * p.y );
}

float zeldaNoise2D( vec2 p ) {
	vec2 i = floor( p );
	vec2 f = fract( p );
	vec2 u = f * f * ( 3.0 - 2.0 * f );
	float a = zeldaHash21( i );
	float b = zeldaHash21( i + vec2( 1.0, 0.0 ) );
	float c = zeldaHash21( i + vec2( 0.0, 1.0 ) );
	float d = zeldaHash21( i + vec2( 1.0, 1.0 ) );
	return mix( mix( a, b, u.x ), mix( c, d, u.x ), u.y );
}

float zeldaSampleCloudLight( vec2 worldXS, float timeSec, vec2 cloudWind, float strength ) {
	if ( strength <= 0.002 ) return 1.0;
	vec2 p = worldXS * 0.0085 - cloudWind * ( timeSec * 0.0085 );
	float n1 = zeldaNoise2D( p );
	float n2 = zeldaNoise2D( p * 2.15 + vec2( 7.3, -4.1 ) );
	float cloud = n1 * 0.68 + n2 * 0.32;
	// Soft sunlit breaks with gentle painterly cloud dapples
	float shadow = smoothstep( 0.50, 0.78, cloud );
	return 1.0 - shadow * strength;
}
`;

const DEFAULT_RIM_COLOR = 0xfff5d4; // Warm sunlit Hyrule cream-gold Fresnel rim
const DEFAULT_RIM_STRENGTH = 0.38;
const DEFAULT_RIM_POWER = 2.55;
const DEFAULT_COOL_RIM_COLOR = 0x86c8ff; // Crisp Hyrule sky-blue shadow-side wrap bounce rim
const DEFAULT_COOL_RIM_STRENGTH = 0.22;
const DEFAULT_SHADOW_TINT = 0x6f98ea; // Cool Hyrule sky-blue / periwinkle shadow hue shift
const DEFAULT_SHADOW_TINT_STRENGTH = 0.50;
const DEFAULT_SPEC_COLOR = 0xfff8e6; // Warm sunlit stylized specular glint
const DEFAULT_SPEC_POWER = 32.0;

const MATTE_NAME_RE =
  /(terrain|grass|stone|rock|boulder|road|curb|wood|bark|plank|leaf|foliage|pine|palm|tire|rubber|dirt|soil|cloth|fabric|skin|pants|boots|fur|bone|club)/i;

function inferAutoSpecular(name?: string): { strength: number; power: number } {
  if (!name || MATTE_NAME_RE.test(name)) {
    return { strength: 0, power: DEFAULT_SPEC_POWER };
  }
  const n = name.toLowerCase();
  if (n.includes('chrome') || n.includes('metal') || n.includes('steel') || n.includes('gold') || n.includes('crown')) {
    return { strength: 0.42, power: 40.0 };
  }
  if (n.includes('crystal') || n.includes('glass') || n.includes('visor')) {
    return { strength: 0.38, power: 44.0 };
  }
  if (n === 'bike_primary' || n === 'bike_accent' || n.includes('fairing') || n.includes('lacquer') || n.includes('helmet')) {
    return { strength: 0.28, power: 32.0 };
  }
  if (n === 'bike_carbon') {
    return { strength: 0.14, power: 26.0 };
  }
  return { strength: 0, power: DEFAULT_SPEC_POWER };
}

/**
 * Updates stylized sun-aligned specular sheen uniforms on an existing ZeldaToon material.
 */
export function setZeldaToonSpecular(
  mat: THREE.Material | null | undefined,
  strength: number,
  power = DEFAULT_SPEC_POWER,
  colorHex?: number
): void {
  const uniforms = mat?.userData?.zeldaUniforms as ZeldaToonUniforms | undefined;
  if (!uniforms) return;
  uniforms.uZeldaSpecStrength.value = Math.max(0, Math.min(1, strength));
  uniforms.uZeldaSpecPower.value = Math.max(4, power);
  if (colorHex !== undefined) {
    uniforms.uZeldaSpecColor.value.setHex(colorHex);
  }
}

let _zeldaGradientMap: THREE.DataTexture | null = null;

function smoothstep01(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Returns the singleton crisp 4-band Breath of the Wild cel-shading DataTexture
 * with soft anti-aliased cel terminator transitions (64 RGBA texels, LinearFilter, zero mipmaps).
 * Produces unmistakable flat anime cel bands with silky anti-aliased edges (zero stair-stepping!):
 *   - Band 0 (0.00..0.30): clean deep cool shadow base (tinted cool Hyrule blue in shader)
 *   - Band 1 (0.33..0.48): vibrant mid-tone bounce step (never grey/muddy)
 *   - Band 2 (0.51..0.85): luminous warm sunlit cel fill
 *   - Band 3 (0.88..1.00): crisp sunlit highlight lip
 */
export function getZeldaGradientMap(): THREE.DataTexture {
  if (_zeldaGradientMap) return _zeldaGradientMap;

  const width = 64;
  const data = new Uint8Array(width * 4);
  for (let i = 0; i < width; i++) {
    const u = i / (width - 1);
    const b0 = 88;
    const b1 = 168;
    const b2 = 236;
    const b3 = 255;

    let level = b0;
    level += (b1 - b0) * smoothstep01(0.285, 0.335, u);
    level += (b2 - b1) * smoothstep01(0.475, 0.525, u);
    level += (b3 - b2) * smoothstep01(0.845, 0.895, u);

    const byteVal = Math.max(0, Math.min(255, Math.round(level)));
    const o = i * 4;
    data[o] = byteVal;
    data[o + 1] = byteVal;
    data[o + 2] = byteVal;
    data[o + 3] = 255;
  }

  const tex = new THREE.DataTexture(data, width, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;

  _zeldaGradientMap = tex;
  return tex;
}

const VERT_COMMON_ANCHOR = '#include <common>';
const VERT_WORLDPOS_ANCHOR = '#include <worldpos_vertex>';
const FRAG_COMMON_ANCHOR = '#include <common>';
const FRAG_COLOR_ANCHOR = '#include <color_fragment>';
const FRAG_OUTGOING_ANCHOR =
  'vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;';

const ZELDA_VERT_WORLD_PARS = /* glsl */ `
#include <common>
varying vec3 vZeldaWorldPos;
varying vec3 vZeldaWorldNormal;
`;

const ZELDA_VERT_WORLD_POS = /* glsl */ `
#include <worldpos_vertex>
vec4 zeldaWorldPos4 = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
	zeldaWorldPos4 = instanceMatrix * zeldaWorldPos4;
#endif
zeldaWorldPos4 = modelMatrix * zeldaWorldPos4;
vZeldaWorldPos = zeldaWorldPos4.xyz;
vec3 zeldaObjNorm = objectNormal;
#ifdef USE_INSTANCING
	zeldaObjNorm = mat3( instanceMatrix ) * zeldaObjNorm;
#endif
vZeldaWorldNormal = normalize( mat3( modelMatrix ) * zeldaObjNorm );
`;

const ZELDA_FRAG_UNIFORMS_BASE = /* glsl */ `
#include <common>
uniform vec3 uZeldaRimColor;
uniform float uZeldaRimStrength;
uniform float uZeldaRimPower;
uniform vec3 uZeldaCoolRimColor;
uniform float uZeldaCoolRimStrength;
uniform vec3 uZeldaShadowTint;
uniform float uZeldaShadowTintStrength;
uniform vec3 uZeldaSpecColor;
uniform float uZeldaSpecStrength;
uniform float uZeldaSpecPower;
`;

const ZELDA_FRAG_WORLD_UNIFORMS = /* glsl */ `
varying vec3 vZeldaWorldPos;
varying vec3 vZeldaWorldNormal;
uniform vec3 uZeldaWorldOrigin;
uniform float uZeldaTime;
uniform float uZeldaCloudShadowStrength;
uniform vec2 uZeldaCloudWind;
uniform vec3 uZeldaCliffLight;
uniform vec3 uZeldaCliffDark;
uniform vec3 uZeldaMacroSun;
uniform vec3 uZeldaMacroCool;
${ZELDA_CLOUD_SHADOW_GLSL}
`;

const ZELDA_TERRAIN_COLOR_INJECT = /* glsl */ `
#include <color_fragment>
{
	// World-space macro painterly Hyrule meadow variation + slope-based limestone cliff striations
	vec2 zWorldXS = vec2( vZeldaWorldPos.x + uZeldaWorldOrigin.x, uZeldaWorldOrigin.z - vZeldaWorldPos.z );
	float zWorldY = vZeldaWorldPos.y + uZeldaWorldOrigin.y;
	vec3 zWN = normalize( vZeldaWorldNormal );

	// 1. Broad painterly sunlit chartreuse / emerald-jade wind sweeps across Hyrule hills (breaks texture tiling!)
	float zMacroA = zeldaNoise2D( zWorldXS * 0.015 + vec2( 2.4, -1.7 ) );
	float zMacroB = zeldaNoise2D( zWorldXS * 0.036 - vec2( 5.1, 3.8 ) );
	float zMacroMix = clamp( zMacroA * 0.64 + zMacroB * 0.36, 0.0, 1.0 );
	vec3 zMeadowTint = mix( uZeldaMacroCool, uZeldaMacroSun, smoothstep( 0.22, 0.78, zMacroMix ) );
	// Keep biome tint dominant while weaving rich painterly sunlit meadow color shifts
	diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * ( 0.62 + zMeadowTint * 0.68 ), 0.62 );

	// 2. Slope-based stylized Hyrule limestone cliff striations on steep hills & mountains
	float zCliffMask = smoothstep( 0.952, 0.825, zWN.y );
	if ( zCliffMask > 0.005 ) {
		float zStrataNoise = zeldaNoise2D( vec2( zWorldXS.x * 0.055 + zWorldXS.y * 0.055, zWorldY * 0.24 ) );
		float zBands = sin( zWorldY * 1.65 + zStrataNoise * 4.4 ) * 0.5 + 0.5;
		float zStepBand = smoothstep( 0.30, 0.70, zBands );
		float zGrain = zeldaNoise2D( zWorldXS * 0.16 + vec2( zWorldY * 0.35, -zWorldY * 0.2 ) );
		vec3 zRockCol = mix( uZeldaCliffDark, uZeldaCliffLight, clamp( zStepBand * 0.74 + zGrain * 0.26, 0.0, 1.0 ) );
		// Subtle cool mossy transition fringe right at the grass/cliff lip
		float zFringe = smoothstep( 0.02, 0.36, zCliffMask ) * ( 1.0 - smoothstep( 0.44, 0.84, zCliffMask ) );
		zRockCol = mix( zRockCol, zRockCol * vec3( 0.84, 0.94, 0.80 ), zFringe * 0.48 );
		diffuseColor.rgb = mix( diffuseColor.rgb, zRockCol, zCliffMask );
	}
}
`;

function buildZeldaFragLighting(withCloudShadows: boolean): string {
  const cloudShadowBlock = withCloudShadows
    ? /* glsl */ `
	// World-space drifting Hyrule cloud shadow dapples (darkens direct sunlight while preserving cool sky shadow!)
	vec2 zCloudXS = vec2( vZeldaWorldPos.x + uZeldaWorldOrigin.x, uZeldaWorldOrigin.z - vZeldaWorldPos.z );
	float zCloudLight = zeldaSampleCloudLight( zCloudXS, uZeldaTime, uZeldaCloudWind, uZeldaCloudShadowStrength );
	vec3 zDirectIn = reflectedLight.directDiffuse * zCloudLight;
`
    : /* glsl */ `
	vec3 zDirectIn = reflectedLight.directDiffuse;
`;

  return /* glsl */ `
	// Zelda: Breath of the Wild warm-light / vibrant-midtone / cool-indigo shadow bounce + dual-rim + stylized specular
${cloudShadowBlock}
	float zeldaDirectLum = dot( zDirectIn, vec3( 0.299, 0.587, 0.114 ) );
	float zeldaLitFactor = smoothstep( 0.05, 0.42, zeldaDirectLum );
	float zeldaMidBand = smoothstep( 0.02, 0.22, zeldaDirectLum ) * ( 1.0 - smoothstep( 0.34, 0.64, zeldaDirectLum ) );

	float zeldaTintMax = max( 0.001, max( uZeldaShadowTint.r, max( uZeldaShadowTint.g, uZeldaShadowTint.b ) ) );
	vec3 zeldaCoolHue = mix( vec3( 0.66, 0.78, 1.0 ), uZeldaShadowTint / zeldaTintMax, 0.80 );
	float zeldaShadowMask = ( 1.0 - zeldaLitFactor ) * uZeldaShadowTintStrength;
	vec3 zeldaCoolShadow = reflectedLight.indirectDiffuse * mix( vec3( 1.0 ), zeldaCoolHue, zeldaShadowMask );
	zeldaCoolShadow += diffuseColor.rgb * zeldaCoolHue * ( zeldaShadowMask * 0.082 );

	vec3 zeldaWarmDirect = zDirectIn * mix( vec3( 1.0 ), vec3( 1.06, 1.024, 0.948 ), zeldaLitFactor );
	float zeldaDirectLuma = dot( zeldaWarmDirect, vec3( 0.2126, 0.7152, 0.0722 ) );
	zeldaWarmDirect = mix( vec3( zeldaDirectLuma ), zeldaWarmDirect, 1.0 + zeldaMidBand * 0.16 );

	// Dual BOTW Fresnel rim: warm sunlit golden-cream rim on sun-facing edges + cool sky-blue wrap bounce on shadow silhouettes
	vec3 zeldaN = normalize( geometryNormal );
	vec3 zeldaV = normalize( geometryViewDir );
	float zeldaNdotV = clamp( dot( zeldaN, zeldaV ), 0.0, 1.0 );
	float zeldaRimRaw = pow( 1.0 - zeldaNdotV, uZeldaRimPower );
	float zeldaSkyBias = clamp( zeldaN.y * 0.42 + 0.66, 0.24, 1.0 );

	float zeldaSunAlign = zeldaLitFactor;
	#if NUM_DIR_LIGHTS > 0
	vec3 zeldaPrimarySunDir = normalize( directionalLights[ 0 ].direction );
	zeldaSunAlign = clamp( smoothstep( -0.18, 0.56, dot( zeldaN, zeldaPrimarySunDir ) ) * 0.65 + zeldaLitFactor * 0.35, 0.0, 1.0 );
	#endif

	float zeldaWarmRimStep = smoothstep( 0.24, 0.58, zeldaRimRaw ) * zeldaSkyBias * ( 0.28 + 0.72 * zeldaSunAlign );
	float zeldaCoolRimStep = smoothstep( 0.28, 0.66, zeldaRimRaw ) * zeldaSkyBias * ( 1.0 - zeldaSunAlign * 0.72 );
	vec3 zeldaRimContrib =
		uZeldaRimColor * ( zeldaWarmRimStep * uZeldaRimStrength ) +
		uZeldaCoolRimColor * ( zeldaCoolRimStep * uZeldaCoolRimStrength );

	vec3 zeldaSpecContrib = vec3( 0.0 );
	#if NUM_DIR_LIGHTS > 0
	if ( uZeldaSpecStrength > 0.001 ) {
		vec3 zeldaSunDir = normalize( directionalLights[ 0 ].direction );
		vec3 zeldaH = normalize( zeldaSunDir + zeldaV );
		float zeldaNdotH = max( dot( zeldaN, zeldaH ), 0.0 );
		float zeldaSunMask = smoothstep( 0.06, 0.34, dot( zeldaN, zeldaSunDir ) );
		float zeldaSpecRaw = pow( zeldaNdotH, uZeldaSpecPower );
		float zeldaSpecCore = smoothstep( 0.46, 0.64, zeldaSpecRaw );
		float zeldaSpecHalo = smoothstep( 0.14, 0.46, zeldaSpecRaw ) * 0.26;
		vec3 zeldaSunCol = min( directionalLights[ 0 ].color, vec3( 1.45 ) );
		zeldaSpecContrib = uZeldaSpecColor * zeldaSunCol * ( ( zeldaSpecCore + zeldaSpecHalo ) * zeldaSunMask * uZeldaSpecStrength );
	}
	#endif

	vec3 outgoingLight = zeldaWarmDirect + zeldaCoolShadow + zeldaRimContrib + zeldaSpecContrib + totalEmissiveRadiance;
`;
}

const ZELDA_FRAG_LIGHTING_STD = buildZeldaFragLighting(false);
const ZELDA_FRAG_LIGHTING_CLOUD = buildZeldaFragLighting(true);

/**
 * Creates a true Zelda: Breath of the Wild cel-shaded MeshToonMaterial with:
 * - Singleton 64-texel anti-aliased 4-band anime gradientMap (crisp bands, silky edges)
 * - BOTW Dual-Rim Fresnel Light (warm sunlit golden-cream rim + cool sky-blue shadow bounce rim)
 * - Warm-Light / Vibrant-Midtone / Cool Hyrule blue-indigo shadow bounce
 * - Optional sun-aligned stylized specular glint for glossy fairings/metal/crystals
 * - Optional world-space drifting cloud shadows & slope-based Hyrule limestone cliff striations
 * - Deterministic customProgramCacheKey so Three.js compiles minimal shared shader programs
 */
export function createZeldaToonMaterial(
  params: ZeldaToonMaterialParams = {}
): THREE.MeshToonMaterial {
  const rimStrength = params.rimStrength ?? DEFAULT_RIM_STRENGTH;
  const coolRimStrength =
    params.coolRimStrength ?? (rimStrength > 0.001 ? Math.min(DEFAULT_COOL_RIM_STRENGTH, rimStrength * 0.62) : 0);
  const shadowTintStrength = params.shadowTintStrength ?? DEFAULT_SHADOW_TINT_STRENGTH;
  const autoSpec = inferAutoSpecular(params.name);
  const specStrength = params.specularStrength ?? autoSpec.strength;
  const specPower = params.specularPower ?? autoSpec.power;
  const withCloudShadows = Boolean(params.worldCloudShadows);
  const withTerrainCliff = Boolean(params.terrainCliffBlend);
  const needsWorldHook = withCloudShadows || withTerrainCliff;
  const enableShaderEnhancement =
    rimStrength > 0.001 ||
    coolRimStrength > 0.001 ||
    shadowTintStrength > 0.001 ||
    specStrength > 0.001 ||
    needsWorldHook;

  const matParams: THREE.MeshToonMaterialParameters = {
    color: params.color !== undefined ? params.color : 0xffffff,
    gradientMap: getZeldaGradientMap(),
    vertexColors: params.vertexColors ?? false,
    transparent: params.transparent ?? false,
    opacity: params.opacity ?? 1.0,
    side: params.side ?? THREE.FrontSide,
    emissive: params.emissive !== undefined ? params.emissive : 0x000000,
    emissiveIntensity: params.emissiveIntensity ?? 1.0,
  };

  if (params.map !== undefined) {
    matParams.map = params.map;
  }
  if (params.depthWrite !== undefined) {
    matParams.depthWrite = params.depthWrite;
  }
  if (params.alphaTest !== undefined) {
    matParams.alphaTest = params.alphaTest;
  }
  if (params.name !== undefined) {
    matParams.name = params.name;
  }

  const mat = new THREE.MeshToonMaterial(matParams);

  if (enableShaderEnhancement) {
    const uniforms: ZeldaToonUniforms = {
      uZeldaRimColor: { value: new THREE.Color(params.rimColor ?? DEFAULT_RIM_COLOR) },
      uZeldaRimStrength: { value: rimStrength },
      uZeldaRimPower: { value: Math.max(0.5, params.rimPower ?? DEFAULT_RIM_POWER) },
      uZeldaCoolRimColor: { value: new THREE.Color(params.coolRimColor ?? DEFAULT_COOL_RIM_COLOR) },
      uZeldaCoolRimStrength: { value: Math.max(0, Math.min(1, coolRimStrength)) },
      uZeldaShadowTint: { value: new THREE.Color(params.shadowTint ?? DEFAULT_SHADOW_TINT) },
      uZeldaShadowTintStrength: { value: Math.max(0, Math.min(1, shadowTintStrength)) },
      uZeldaSpecColor: { value: new THREE.Color(params.specularColor ?? DEFAULT_SPEC_COLOR) },
      uZeldaSpecStrength: { value: Math.max(0, Math.min(1, specStrength)) },
      uZeldaSpecPower: { value: Math.max(4, specPower) },
    };

    const cacheKey = withTerrainCliff
      ? 'zelda-toon-terrain-v3'
      : withCloudShadows
        ? 'zelda-toon-cloud-v3'
        : 'zelda-toon-v3';

    mat.userData.zeldaUniforms = uniforms;
    mat.customProgramCacheKey = () => cacheKey;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uZeldaRimColor = uniforms.uZeldaRimColor;
      shader.uniforms.uZeldaRimStrength = uniforms.uZeldaRimStrength;
      shader.uniforms.uZeldaRimPower = uniforms.uZeldaRimPower;
      shader.uniforms.uZeldaCoolRimColor = uniforms.uZeldaCoolRimColor;
      shader.uniforms.uZeldaCoolRimStrength = uniforms.uZeldaCoolRimStrength;
      shader.uniforms.uZeldaShadowTint = uniforms.uZeldaShadowTint;
      shader.uniforms.uZeldaShadowTintStrength = uniforms.uZeldaShadowTintStrength;
      shader.uniforms.uZeldaSpecColor = uniforms.uZeldaSpecColor;
      shader.uniforms.uZeldaSpecStrength = uniforms.uZeldaSpecStrength;
      shader.uniforms.uZeldaSpecPower = uniforms.uZeldaSpecPower;

      if (needsWorldHook) {
        shader.uniforms.uZeldaWorldOrigin = ZELDA_WORLD_UNIFORMS.uZeldaWorldOrigin;
        shader.uniforms.uZeldaTime = ZELDA_WORLD_UNIFORMS.uZeldaTime;
        shader.uniforms.uZeldaCloudShadowStrength = ZELDA_WORLD_UNIFORMS.uZeldaCloudShadowStrength;
        shader.uniforms.uZeldaCloudWind = ZELDA_WORLD_UNIFORMS.uZeldaCloudWind;
        shader.uniforms.uZeldaCliffLight = ZELDA_WORLD_UNIFORMS.uZeldaCliffLight;
        shader.uniforms.uZeldaCliffDark = ZELDA_WORLD_UNIFORMS.uZeldaCliffDark;
        shader.uniforms.uZeldaMacroSun = ZELDA_WORLD_UNIFORMS.uZeldaMacroSun;
        shader.uniforms.uZeldaMacroCool = ZELDA_WORLD_UNIFORMS.uZeldaMacroCool;

        if (shader.vertexShader.includes(VERT_COMMON_ANCHOR)) {
          shader.vertexShader = shader.vertexShader.replace(VERT_COMMON_ANCHOR, ZELDA_VERT_WORLD_PARS);
        }
        if (shader.vertexShader.includes(VERT_WORLDPOS_ANCHOR)) {
          shader.vertexShader = shader.vertexShader.replace(VERT_WORLDPOS_ANCHOR, ZELDA_VERT_WORLD_POS);
        }
      }

      if (shader.fragmentShader.includes(FRAG_COMMON_ANCHOR)) {
        shader.fragmentShader = shader.fragmentShader.replace(
          FRAG_COMMON_ANCHOR,
          needsWorldHook
            ? ZELDA_FRAG_UNIFORMS_BASE + ZELDA_FRAG_WORLD_UNIFORMS
            : ZELDA_FRAG_UNIFORMS_BASE
        );
      }

      if (withTerrainCliff && shader.fragmentShader.includes(FRAG_COLOR_ANCHOR)) {
        shader.fragmentShader = shader.fragmentShader.replace(
          FRAG_COLOR_ANCHOR,
          ZELDA_TERRAIN_COLOR_INJECT
        );
      }

      if (shader.fragmentShader.includes(FRAG_OUTGOING_ANCHOR)) {
        shader.fragmentShader = shader.fragmentShader.replace(
          FRAG_OUTGOING_ANCHOR,
          withCloudShadows ? ZELDA_FRAG_LIGHTING_CLOUD : ZELDA_FRAG_LIGHTING_STD
        );
      }
    };
  } else {
    mat.customProgramCacheKey = () => 'zelda-toon-plain-v1';
  }

  return mat;
}

/**
 * Converts a single Three.js material (MeshStandardMaterial / MeshLambertMaterial / etc.)
 * into an equivalent Zelda: Breath of the Wild cel-shaded MeshToonMaterial while preserving
 * its handcrafted color, map, emissive glow, transparency, side, and name.
 */
export function convertMaterialToZeldaToon(
  src: THREE.Material,
  hasVertexColors: boolean,
  opts: ConvertZeldaToonOptions = {}
): THREE.MeshToonMaterial {
  const std = src as THREE.MeshStandardMaterial;
  const useVC =
    opts.forceVertexColors === true ||
    (opts.preserveVertexColors !== false && hasVertexColors);

  let inferredSpecStrength = opts.specularStrength;
  let inferredSpecPower = opts.specularPower;
  if (inferredSpecStrength === undefined && !MATTE_NAME_RE.test(src.name || '')) {
    const metal = typeof std.metalness === 'number' ? std.metalness : 0;
    const rough = typeof std.roughness === 'number' ? std.roughness : 0.8;
    if (metal >= 0.45 || rough <= 0.38) {
      const smoothness = Math.max(0, Math.min(1, 1 - rough));
      inferredSpecStrength = Math.min(0.42, 0.14 + metal * 0.22 + smoothness * 0.14);
      inferredSpecPower = 22 + smoothness * 26;
    }
  }

  const mat = createZeldaToonMaterial({
    name: src.name || undefined,
    color: useVC ? 0xffffff : std.color ? std.color.clone() : 0xffffff,
    map: std.map ?? null,
    vertexColors: useVC,
    transparent: src.transparent,
    opacity: src.opacity,
    side: src.side,
    depthWrite: src.depthWrite,
    alphaTest: src.alphaTest,
    emissive: std.emissive ? std.emissive.clone() : 0x000000,
    emissiveIntensity: std.emissiveIntensity ?? 0,
    rimColor: opts.rimColor,
    rimStrength: opts.rimStrength,
    rimPower: opts.rimPower,
    coolRimColor: opts.coolRimColor,
    coolRimStrength: opts.coolRimStrength,
    shadowTint: opts.shadowTint,
    shadowTintStrength: opts.shadowTintStrength,
    specularColor: opts.specularColor,
    specularStrength: inferredSpecStrength,
    specularPower: inferredSpecPower,
  });

  if (opts.markShared) {
    mat.userData.hqShared = true;
  }
  return mat;
}

/**
 * Traverses an Object3D/GLB scene and converts all mesh materials in-place into shared
 * Zelda Toon Materials (deduplicating repeated source materials across sub-meshes).
 */
export function convertSceneMaterialsToZeldaToon(
  scene: THREE.Object3D,
  opts: ConvertZeldaToonOptions = {}
): THREE.MeshToonMaterial[] {
  const cache = new Map<string, THREE.MeshToonMaterial>();
  const created: THREE.MeshToonMaterial[] = [];

  scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;

    const hasVC = Boolean(mesh.geometry?.getAttribute('color'));
    const convertOne = (m: THREE.Material): THREE.Material => {
      if (!m) return m;
      if (opts.skipNames && opts.skipNames.has(m.name)) return m;
      const cacheKey = `${m.uuid}|${hasVC ? 1 : 0}`;
      const existing = cache.get(cacheKey);
      if (existing) return existing;

      const toon = convertMaterialToZeldaToon(m, hasVC, opts);
      cache.set(cacheKey, toon);
      created.push(toon);
      return toon;
    };

    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map(convertOne);
    } else if (mesh.material) {
      mesh.material = convertOne(mesh.material);
    }
  });

  return created;
}
