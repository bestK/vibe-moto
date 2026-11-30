import * as THREE from 'three';

export type PbrSurfaceKind =
  | 'auto'
  | 'matte'
  | 'foliage'
  | 'rock'
  | 'wood'
  | 'fabric'
  | 'paint'
  | 'metal'
  | 'glass'
  | 'asphalt'
  | 'terrain'
  | 'crystal';

export interface ZeldaToonMaterialParams {
  color?: THREE.ColorRepresentation;
  map?: THREE.Texture | null;
  normalMap?: THREE.Texture | null;
  normalScale?: THREE.Vector2;
  roughnessMap?: THREE.Texture | null;
  bumpMap?: THREE.Texture | null;
  bumpScale?: number;
  roughness?: number;
  metalness?: number;
  envMapIntensity?: number;
  flatShading?: boolean;
  vertexColors?: boolean;
  transparent?: boolean;
  opacity?: number;
  side?: THREE.Side;
  emissive?: THREE.ColorRepresentation;
  emissiveIntensity?: number;
  // Legacy toon tuning hints mapped to PBR parameters where helpful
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
  polygonOffset?: boolean;
  polygonOffsetFactor?: number;
  polygonOffsetUnits?: number;
  name?: string;
  surfaceKind?: PbrSurfaceKind;
  /** Enables subtle world-space drifting cloud shadows (synced across terrain, road & grass). */
  worldCloudShadows?: boolean;
  /** Enables crisp analytical highway lane markings, tire tracks & dusty shoulders over real photographic asphalt PBR maps. */
  highwayMarkings?: boolean;
  /** Enables realistic multi-scale coastal grass + real photo-scanned cliff rock PBR blending on steep slopes. */
  terrainCliffBlend?: boolean;
  /** Real photo-scanned cliff PBR textures blended onto steep terrain slopes. */
  cliffMap?: THREE.Texture | null;
  cliffNormalMap?: THREE.Texture | null;
  cliffRoughnessMap?: THREE.Texture | null;
  /** Real photo-scanned concrete PBR curb markings (red/white weathered paint over concrete). */
  curbMarkings?: boolean;
  /**
   * Enables per-vertex automotive PBR part shading (`aVehicleMask`: x=paint, y=glass, z=emissive).
   * Tints ONLY painted bodywork with `instanceColor`, gives bodywork glossy metallic clearcoat
   * reflections, renders windows as dark mirror-tinted automotive glass, keeps rubber tires matte,
   * and gives alloy rims realistic metallic sheen.
   */
  vehicleShading?: boolean;
  /**
   * Enables lightweight world/object-space procedural micro-grain & bump perturbation for
   * untextured vertex-colored meshes (boulders, trees, buildings, animals, crates).
   */
  microDetailStrength?: number;
}

export interface ZeldaToonUniforms {
  uZeldaSpecStrength: { value: number };
  uZeldaSpecPower: { value: number };
  uMicroDetailStrength: { value: number };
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
  roughness?: number;
  metalness?: number;
  envMapIntensity?: number;
  surfaceKind?: PbrSurfaceKind;
  microDetailStrength?: number;
  preserveVertexColors?: boolean;
  forceVertexColors?: boolean;
  markShared?: boolean;
  skipNames?: ReadonlySet<string>;
}

/**
 * Shared world-space uniforms updated once per frame in WorldRenderer so terrain,
 * highway asphalt, and coastal grass share identical drifting cloud shadows & cliff palettes.
 */
export const ZELDA_WORLD_UNIFORMS = {
  uZeldaWorldOrigin: { value: new THREE.Vector3(0, 0, 0) }, // (originX, originY, originS)
  uZeldaTime: { value: 0 },
  uZeldaCloudShadowStrength: { value: 0.16 },
  uZeldaCloudWind: { value: new THREE.Vector2(4.2, 2.6) },
  uZeldaCliffLight: { value: new THREE.Color('#9c9180') }, // Weathered coastal limestone / sandstone
  uZeldaCliffDark: { value: new THREE.Color('#4a4641') },  // Deep coastal granite crevices
  uZeldaMacroSun: { value: new THREE.Color('#9eae54') },   // Natural sunlit Mediterranean coastal olive grass
  uZeldaMacroCool: { value: new THREE.Color('#3d5e37') },  // Deep shaded coastal turf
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
  ZELDA_WORLD_UNIFORMS.uZeldaCloudShadowStrength.value = Math.max(0, Math.min(0.45, cloudShadowStrength));
  ZELDA_WORLD_UNIFORMS.uZeldaCloudWind.value.set(windX, windS);
}

/**
 * Shared GLSL snippet computing soft organic drifting cloud shadows in absolute world (wx, ws) space.
 * Returns 1.0 in full sunlight and (1.0 - strength) under drifting clouds.
 */
export const ZELDA_CLOUD_SHADOW_GLSL = /* glsl */ `
float zeldaSampleCloudLight( vec2 worldXS, float timeSec, vec2 cloudWind, float strength ) {
	if ( strength <= 0.002 ) return 1.0;
	vec2 p = worldXS * 0.020 - cloudWind * ( timeSec * 0.020 );
	float w1 = sin( p.x * 0.92 + p.y * 0.54 ) * cos( p.x * 0.41 - p.y * 0.88 + 1.1 );
	float w2 = sin( p.x * 1.75 - p.y * 1.25 + 2.3 ) * 0.5 + 0.5;
	float cloud = ( w1 * 0.5 + 0.5 ) * 0.72 + w2 * 0.28;
	float shadow = smoothstep( 0.56, 0.84, cloud );
	return 1.0 - shadow * strength;
}
`;

// Cached procedural HDR-like PMREM outdoor environment map (sun + clouds + azure sky + coastal ground)
let _cachedPbrEnv: THREE.Texture | null = null;

function envHash2(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function envNoise2(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = envHash2(ix, iy);
  const b = envHash2(ix + 1, iy);
  const c = envHash2(ix, iy + 1);
  const d = envHash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function envFbm(x: number, y: number): number {
  return (
    envNoise2(x, y) * 0.55 +
    envNoise2(x * 2.1 + 7.3, y * 2.1 - 4.1) * 0.30 +
    envNoise2(x * 4.3 - 2.9, y * 4.3 + 5.7) * 0.15
  );
}

/**
 * Generates a realistic HDR Float32 outdoor coastal sky + cumulus clouds + sun hotspot + asphalt/ground
 * equirectangular reflection environment and prefilters it via PMREMGenerator once at startup (<15ms).
 * Gives metallic car paint, tinted automotive glass, chrome exhausts & alloy rims authentic sky/sun reflections!
 */
export function createOutdoorPbrEnvironment(
  renderer: THREE.WebGLRenderer,
  sunDir = new THREE.Vector3(-0.55, 0.54, -0.64).normalize()
): THREE.Texture {
  if (_cachedPbrEnv) return _cachedPbrEnv;

  const W = 256;
  const H = 128;
  const data = new Float32Array(W * H * 4);
  const sDir = sunDir.clone().normalize();

  for (let y = 0; y < H; y++) {
    // v = 0 at bottom (-Y), 1 at top (+Y) in DataTexture (flipY = false)
    const v = (y + 0.5) / H;
    const phi = (1.0 - v) * Math.PI; // 0 at +Y zenith, PI at -Y nadir
    const sinPhi = Math.sin(phi);
    const dirY = Math.cos(phi);

    for (let x = 0; x < W; x++) {
      const u = (x + 0.5) / W;
      const theta = u * Math.PI * 2.0;
      const dirX = -Math.cos(theta) * sinPhi;
      const dirZ = -Math.sin(theta) * sinPhi;

      let r = 0;
      let g = 0;
      let b = 0;

      if (dirY >= 0) {
        // Crisp sunlit azure sky gradient (linear HDR values)
        const tSky = Math.pow(Math.min(1, dirY), 0.58);
        const horR = 0.88;
        const horG = 0.94;
        const horB = 1.05;
        const zenR = 0.11;
        const zenG = 0.36;
        const zenB = 0.88;
        r = horR + (zenR - horR) * tSky;
        g = horG + (zenG - horG) * tSky;
        b = horB + (zenB - horB) * tSky;

        // Crisp bright cumulus cloud bands in upper-mid sky for realistic car window/hood reflections
        if (dirY > 0.04) {
          const cx = (dirX / (dirY + 0.28)) * 1.45;
          const cz = (dirZ / (dirY + 0.28)) * 1.45;
          const n = envFbm(cx + 3.1, cz + 1.7);
          const cloudMask = Math.max(0, Math.min(1, (n - 0.50) / 0.26));
          const altFade = Math.min(1, (dirY - 0.04) / 0.14) * (1 - Math.max(0, (dirY - 0.72) / 0.28));
          const cAmt = cloudMask * cloudMask * altFade;
          // Sunlit warm-white HDR clouds (1.65 linear luminance creates crisp crisp sky reflections on glass!)
          r = r * (1 - cAmt) + 1.72 * cAmt;
          g = g * (1 - cAmt) + 1.70 * cAmt;
          b = b * (1 - cAmt) + 1.66 * cAmt;
        }

        // Sharp horizon bright atmospheric scattering ribbon (critical for automotive metallic body reflection line!)
        const horLine = Math.exp(-dirY * 14.0);
        r += horLine * 0.42;
        g += horLine * 0.44;
        b += horLine * 0.40;
      } else {
        // Ground hemisphere: dark coastal road/hill reflection with sharp horizon transition
        const tDown = Math.min(1, -dirY * 4.0);
        // Dark coastal terrain / asphalt bounce (low luminance creates high-contrast automotive reflection horizon!)
        const horR = 0.42;
        const horG = 0.46;
        const horB = 0.42;
        const gndR = 0.09;
        const gndG = 0.10;
        const gndB = 0.11;
        r = horR + (gndR - horR) * tDown;
        g = horG + (gndG - horG) * tDown;
        b = horB + (gndB - horB) * tDown;
      }

      // Radiant HDR sun disk + tight Mie halo so glossy paint & chrome catch authentic specular highlights
      const sunDot = Math.max(0, dirX * sDir.x + dirY * sDir.y + dirZ * sDir.z);
      const sunHalo = Math.pow(sunDot, 16.0) * 0.85;
      const sunCore = Math.pow(sunDot, 220.0) * 7.5;
      r += sunHalo * 1.15 + sunCore * 1.05;
      g += sunHalo * 1.02 + sunCore * 0.98;
      b += sunHalo * 0.78 + sunCore * 0.84;

      const idx = (y * W + x) * 4;
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = 1.0;
    }
  }

  const equirect = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.FloatType);
  equirect.mapping = THREE.EquirectangularReflectionMapping;
  equirect.magFilter = THREE.LinearFilter;
  equirect.minFilter = THREE.LinearFilter;
  equirect.colorSpace = THREE.LinearSRGBColorSpace;
  equirect.needsUpdate = true;

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envRT = pmrem.fromEquirectangular(equirect);
  equirect.dispose();
  pmrem.dispose();

  _cachedPbrEnv = envRT.texture;
  return _cachedPbrEnv;
}

interface PbrProfile {
  roughness: number;
  metalness: number;
  envMapIntensity: number;
  microDetail: number;
}

const MATTE_ORGANIC_RE =
  /(terrain|grass|stone|rock|boulder|road|curb|wood|bark|plank|leaf|foliage|pine|palm|tire|rubber|dirt|soil|cloth|fabric|skin|pants|boots|fur|bone|club|seat)/i;

function inferPbrProfile(
  name?: string,
  kind: PbrSurfaceKind = 'auto',
  specHint?: number
): PbrProfile {
  if (kind === 'terrain') return { roughness: 0.94, metalness: 0.0, envMapIntensity: 0.28, microDetail: 0 };
  if (kind === 'asphalt') return { roughness: 0.90, metalness: 0.02, envMapIntensity: 0.48, microDetail: 0 };
  if (kind === 'rock') return { roughness: 0.90, metalness: 0.02, envMapIntensity: 0.30, microDetail: 0.35 };
  if (kind === 'foliage') return { roughness: 0.84, metalness: 0.0, envMapIntensity: 0.32, microDetail: 0.22 };
  if (kind === 'wood') return { roughness: 0.86, metalness: 0.0, envMapIntensity: 0.28, microDetail: 0.26 };
  if (kind === 'fabric') return { roughness: 0.88, metalness: 0.0, envMapIntensity: 0.28, microDetail: 0.16 };
  if (kind === 'matte') return { roughness: 0.88, metalness: 0.02, envMapIntensity: 0.32, microDetail: 0.18 };
  if (kind === 'paint') return { roughness: 0.22, metalness: 0.38, envMapIntensity: 1.38, microDetail: 0 };
  if (kind === 'metal') return { roughness: 0.20, metalness: 0.88, envMapIntensity: 1.65, microDetail: 0 };
  if (kind === 'glass') return { roughness: 0.06, metalness: 0.18, envMapIntensity: 2.0, microDetail: 0 };
  if (kind === 'crystal') return { roughness: 0.14, metalness: 0.25, envMapIntensity: 1.6, microDetail: 0 };

  const n = (name || '').toLowerCase();
  if (n.includes('chrome') || n.includes('exhaust_tip') || n.includes('steel') || n.includes('metal') || n.includes('titanium') || n.includes('iron')) {
    return { roughness: 0.20, metalness: 0.90, envMapIntensity: 1.7, microDetail: 0 };
  }
  if (n.includes('gold') || n.includes('brass') || n.includes('crown')) {
    return { roughness: 0.24, metalness: 0.86, envMapIntensity: 1.6, microDetail: 0 };
  }
  if (n.includes('glass') || n.includes('windscreen') || n.includes('visor') || n.includes('shades')) {
    return { roughness: 0.06, metalness: 0.18, envMapIntensity: 2.1, microDetail: 0 };
  }
  if (n.includes('crystal')) {
    return { roughness: 0.14, metalness: 0.25, envMapIntensity: 1.65, microDetail: 0 };
  }
  if (n === 'bike_primary' || n === 'bike_accent' || n.includes('fairing') || n.includes('lacquer') || n.includes('helmet')) {
    return { roughness: 0.22, metalness: 0.36, envMapIntensity: 1.4, microDetail: 0 };
  }
  if (n === 'bike_carbon') {
    return { roughness: 0.42, metalness: 0.24, envMapIntensity: 0.85, microDetail: 0.14 };
  }
  if (n === 'bike_tire' || n.includes('tire') || n.includes('rubber')) {
    return { roughness: 0.92, metalness: 0.02, envMapIntensity: 0.28, microDetail: 0.22 };
  }
  if (n === 'bike_seat' || n.includes('leather')) {
    return { roughness: 0.72, metalness: 0.02, envMapIntensity: 0.4, microDetail: 0.16 };
  }
  if (MATTE_ORGANIC_RE.test(n)) {
    return { roughness: 0.88, metalness: 0.0, envMapIntensity: 0.30, microDetail: 0.2 };
  }
  if (specHint !== undefined && specHint > 0.32) {
    return {
      roughness: Math.max(0.18, 0.52 - specHint * 0.55),
      metalness: Math.min(0.82, specHint * 1.1),
      envMapIntensity: 1.25,
      microDetail: 0,
    };
  }
  if (specHint !== undefined && specHint > 0.12) {
    return { roughness: 0.42, metalness: 0.18, envMapIntensity: 0.85, microDetail: 0.08 };
  }
  return { roughness: 0.82, metalness: 0.04, envMapIntensity: 0.42, microDetail: 0.14 };
}

/**
 * Updates PBR specular / glossiness on an existing HQ material (backwards-compatible helper).
 */
export function setZeldaToonSpecular(
  mat: THREE.Material | THREE.Material[] | null | undefined,
  strength: number,
  _power = 32,
  _colorHex?: number
): void {
  if (!mat) return;
  if (Array.isArray(mat)) {
    for (const m of mat) setZeldaToonSpecular(m, strength, _power, _colorHex);
    return;
  }
  const std = mat as THREE.MeshStandardMaterial;
  if (!std.isMeshStandardMaterial) return;
  if (strength <= 0.01) {
    std.roughness = Math.max(std.roughness, 0.84);
    std.metalness = Math.min(std.metalness, 0.04);
    std.envMapIntensity = Math.min(std.envMapIntensity, 0.36);
  } else {
    std.roughness = Math.max(0.16, 0.48 - strength * 0.65);
    std.metalness = Math.min(0.55, 0.15 + strength * 0.75);
    std.envMapIntensity = Math.max(std.envMapIntensity, 1.1 + strength * 0.8);
  }
}

/**
 * Legacy stub retained for any callers importing getZeldaGradientMap.
 */
export function getZeldaGradientMap(): THREE.DataTexture | null {
  return null;
}

const VERT_COMMON_ANCHOR = '#include <common>';
const VERT_COLOR_ANCHOR = '#include <color_vertex>';
const VERT_WORLDPOS_ANCHOR = '#include <worldpos_vertex>';
const FRAG_COMMON_ANCHOR = '#include <common>';
const FRAG_COLOR_ANCHOR = '#include <color_fragment>';
const FRAG_ROUGHNESS_ANCHOR = '#include <roughnessmap_fragment>';
const FRAG_METALNESS_ANCHOR = '#include <metalnessmap_fragment>';
const FRAG_NORMAL_MAPS_ANCHOR = '#include <normal_fragment_maps>';
const FRAG_EMISSIVE_ANCHOR = '#include <emissivemap_fragment>';
const FRAG_LIGHTS_END_ANCHOR = '#include <lights_fragment_end>';

// ---------------------------------------------------------------------------
// 1. AUTOMOTIVE PBR VEHICLE SHADER (Instanced sedans, race cars, police, trucks)
// ---------------------------------------------------------------------------
const PBR_VERT_VEHICLE_PARS = /* glsl */ `
#include <common>
attribute vec3 aVehicleMask;
varying vec3 vVehicleMask;
varying vec3 vVehLocalPos;
`;

const PBR_VERT_VEHICLE_COLOR = /* glsl */ `
vVehicleMask = aVehicleMask;
vVehLocalPos = position;
#if defined( USE_COLOR_ALPHA )
	vColor = vec4( 1.0 );
#elif defined( USE_COLOR ) || defined( USE_INSTANCING_COLOR ) || defined( USE_BATCHING_COLOR )
	vColor = vec3( 1.0 );
#endif
#ifdef USE_COLOR
	vColor *= color;
#endif
#ifdef USE_INSTANCING_COLOR
	// Apply per-car lacquer color ONLY to painted body panels (aVehicleMask.x),
	// leaving smoked glass windows, alloy rims, rubber tires & taillights un-tinted!
	vColor.xyz *= mix( vec3( 1.0 ), instanceColor.xyz, clamp( aVehicleMask.x, 0.0, 1.0 ) );
#endif
#ifdef USE_BATCHING_COLOR
	vec3 batchingColor = getBatchingColor( getIndirectIndex( gl_DrawID ) );
	vColor.xyz *= mix( vec3( 1.0 ), batchingColor.xyz, clamp( aVehicleMask.x, 0.0, 1.0 ) );
#endif
`;

const PBR_FRAG_VEHICLE_PARS = /* glsl */ `
varying vec3 vVehicleMask;
varying vec3 vVehLocalPos;
`;

const PBR_FRAG_VEHICLE_COLOR = /* glsl */ `
#include <color_fragment>
{
	float zVehPaint = clamp( vVehicleMask.x, 0.0, 1.0 );
	float zVehGlass = clamp( vVehicleMask.y, 0.0, 1.0 );
	float zVehEmit  = clamp( vVehicleMask.z, 0.0, 1.0 );
	// Darken smoked automotive glass albedo so real PMREM sky/cloud reflections pop sharply (zero clay look!)
	vec3 zObsidianGlass = vec3( 0.018, 0.026, 0.038 );
	diffuseColor.rgb = mix( diffuseColor.rgb, zObsidianGlass, zVehGlass );
	// Deepen dark tire rubber slightly and add subtle metallic flake clarity to painted panels
	float zLuma = dot( diffuseColor.rgb, vec3( 0.299, 0.587, 0.114 ) );
	float zIsTire = ( 1.0 - zVehPaint ) * ( 1.0 - zVehGlass ) * ( 1.0 - zVehEmit ) * ( 1.0 - smoothstep( 0.05, 0.19, zLuma ) );
	diffuseColor.rgb *= mix( 1.0, 0.72, zIsTire );
	// Deepen metallic automotive paint, ground undercarriage AO near tarmac & sharpen taillight crimson emissive tone
	float zGroundAo = mix( 0.68, 1.0, smoothstep( 0.08, 0.56, vVehLocalPos.y ) );
	diffuseColor.rgb *= mix( 1.0, zGroundAo, 1.0 - zVehEmit );
	diffuseColor.rgb = mix( diffuseColor.rgb, pow( max( diffuseColor.rgb, vec3( 0.001 ) ), vec3( 1.08 ) ) * 0.94, zVehPaint );
	float zIsRedLight = zVehEmit * step( diffuseColor.g * 1.6, diffuseColor.r );
	diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.98, 0.09, 0.06 ), zIsRedLight );
}
`;

const PBR_FRAG_VEHICLE_ROUGHNESS = /* glsl */ `
#include <roughnessmap_fragment>
{
	float zVehPaint = clamp( vVehicleMask.x, 0.0, 1.0 );
	float zVehGlass = clamp( vVehicleMask.y, 0.0, 1.0 );
	float zVehEmit  = clamp( vVehicleMask.z, 0.0, 1.0 );
	float zLuma = dot( diffuseColor.rgb, vec3( 0.299, 0.587, 0.114 ) );
	float zIsAlloy = smoothstep( 0.18, 0.42, zLuma ) * ( 1.0 - zVehPaint ) * ( 1.0 - zVehGlass ) * ( 1.0 - zVehEmit );
	// Default: matte vulcanized rubber tires & black trim (0.92); alloy rims (0.22); glossy clearcoat paint (0.15); mirror glass (0.04)
	float rTarget = mix( 0.92, 0.22, zIsAlloy );
	rTarget = mix( rTarget, 0.15, zVehPaint );
	rTarget = mix( rTarget, 0.04, zVehGlass );
	rTarget = mix( rTarget, 0.14, zVehEmit );
	roughnessFactor = rTarget;
}
`;

const PBR_FRAG_VEHICLE_METALNESS = /* glsl */ `
#include <metalnessmap_fragment>
{
	float zVehPaint = clamp( vVehicleMask.x, 0.0, 1.0 );
	float zVehGlass = clamp( vVehicleMask.y, 0.0, 1.0 );
	float zVehEmit  = clamp( vVehicleMask.z, 0.0, 1.0 );
	float zLuma = dot( diffuseColor.rgb, vec3( 0.299, 0.587, 0.114 ) );
	float zIsAlloy = smoothstep( 0.18, 0.42, zLuma ) * ( 1.0 - zVehPaint ) * ( 1.0 - zVehGlass ) * ( 1.0 - zVehEmit );
	// Metallic lacquer paint (0.50), dark reflective automotive glass (0.88 for crisp sky reflections), alloy rims (0.86), rubber (0.02)
	float mTarget = mix( 0.02, 0.86, zIsAlloy );
	mTarget = mix( mTarget, 0.50, zVehPaint );
	mTarget = mix( mTarget, 0.88, zVehGlass );
	mTarget = mix( mTarget, 0.10, zVehEmit );
	metalnessFactor = mTarget;
}
`;

const PBR_FRAG_VEHICLE_EMISSIVE = /* glsl */ `
#include <emissivemap_fragment>
{
	float zVehEmit = clamp( vVehicleMask.z, 0.0, 1.0 );
	if ( zVehEmit > 0.01 ) {
		totalEmissiveRadiance += diffuseColor.rgb * ( zVehEmit * 1.95 );
	}
}
`;

// ---------------------------------------------------------------------------
// 2. WORLD-SPACE TERRAIN & ROAD PBR SHADER (Micro-grain, Rock Strata, Cloud Shadows)
// ---------------------------------------------------------------------------
const PBR_VERT_WORLD_PARS = /* glsl */ `
#include <common>
varying vec3 vZeldaWorldPos;
varying vec3 vZeldaWorldNormal;
varying vec2 vRawRoadUv;
`;

const PBR_VERT_WORLD_POS = /* glsl */ `
#include <worldpos_vertex>
vRawRoadUv = uv;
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

const PBR_FRAG_WORLD_UNIFORMS = /* glsl */ `
varying vec3 vZeldaWorldPos;
varying vec3 vZeldaWorldNormal;
varying vec2 vRawRoadUv;
uniform vec3 uZeldaWorldOrigin;
uniform float uZeldaTime;
uniform float uZeldaCloudShadowStrength;
uniform vec2 uZeldaCloudWind;
uniform vec3 uZeldaCliffLight;
uniform vec3 uZeldaCliffDark;
uniform vec3 uZeldaMacroSun;
uniform vec3 uZeldaMacroCool;
${ZELDA_CLOUD_SHADOW_GLSL}
float pbrHash21( vec2 p ) {
	p = fract( p * vec2( 123.34, 456.21 ) );
	p += dot( p, p + 45.32 );
	return fract( p.x * p.y );
}
float pbrNoise2( vec2 p ) {
	vec2 i = floor( p );
	vec2 f = fract( p );
	vec2 u = f * f * ( 3.0 - 2.0 * f );
	return mix(
		mix( pbrHash21( i ), pbrHash21( i + vec2( 1.0, 0.0 ) ), u.x ),
		mix( pbrHash21( i + vec2( 0.0, 1.0 ) ), pbrHash21( i + vec2( 1.0, 1.0 ) ), u.x ),
		u.y
	);
}
`;

const PBR_FRAG_CLIFF_UNIFORMS = /* glsl */ `
uniform sampler2D uCliffMap;
uniform sampler2D uCliffNormalMap;
uniform sampler2D uCliffRoughnessMap;
`;

const PBR_TERRAIN_COLOR_INJECT = /* glsl */ `
#include <color_fragment>
float pbrTerrainCliffMask = 0.0;
vec2 pbrCliffUv = vec2( 0.0 );
{
	vec2 zWorldXS = vec2( vZeldaWorldPos.x + uZeldaWorldOrigin.x, uZeldaWorldOrigin.z - vZeldaWorldPos.z );
	float zWorldY = vZeldaWorldPos.y + uZeldaWorldOrigin.y;
	vec3 zWN = normalize( vZeldaWorldNormal );

	// 1. Natural multi-scale macro coastal meadow modulation over real photo-scanned grass PBR albedo
	// (eliminates any visible tiling on distant hillsides while preserving crisp real photo grass detail up close!)
	float zMacroA = pbrNoise2( zWorldXS * 0.014 );
	float zMacroB = pbrNoise2( zWorldXS * 0.048 + vec2( 17.3, -11.9 ) );
	float zMacroMix = clamp( zMacroA * 0.62 + zMacroB * 0.38, 0.0, 1.0 );

	vec3 zMeadowMod = mix( vec3( 0.72, 0.80, 0.68 ), vec3( 1.18, 1.16, 0.94 ), smoothstep( 0.20, 0.82, zMacroMix ) );
	diffuseColor.rgb *= zMeadowMod;

	// 2. Seamless blend into real photo-scanned stratified coastal cliff rock on steep slopes
	float zSlopeNoise = ( zMacroB - 0.5 ) * 0.075;
	float zCliffMask = smoothstep( 0.915 + zSlopeNoise, 0.755 + zSlopeNoise * 0.5, zWN.y );
	pbrTerrainCliffMask = zCliffMask * zCliffMask * ( 3.0 - 2.0 * zCliffMask );

	if ( pbrTerrainCliffMask > 0.004 ) {
		// Box-projected world UV along slope azimuth & elevation so cliff strata wrap cleanly without stretching
		float horizCoord = abs( zWN.x ) > abs( zWN.z ) ? zWorldXS.y : zWorldXS.x;
		pbrCliffUv = vec2( horizCoord * 0.085, zWorldY * 0.095 );
		vec3 zCliffAlbedo = texture2D( uCliffMap, pbrCliffUv ).rgb;
		// Gentle macro rock weathering variation
		zCliffAlbedo *= 0.82 + zMacroA * 0.32;
		diffuseColor.rgb = mix( diffuseColor.rgb, zCliffAlbedo, pbrTerrainCliffMask * 0.96 );
	}
}
`;

const PBR_TERRAIN_NORMAL_INJECT = /* glsl */ `
#include <normal_fragment_maps>
if ( pbrTerrainCliffMask > 0.01 ) {
	vec3 cliffNorTex = texture2D( uCliffNormalMap, pbrCliffUv ).xyz * 2.0 - 1.0;
	vec3 cliffWorldPerturb = vec3( cliffNorTex.x, cliffNorTex.y * 0.45, cliffNorTex.x * 0.5 ) * ( pbrTerrainCliffMask * 0.65 );
	vec3 cliffViewPerturb = ( viewMatrix * vec4( cliffWorldPerturb, 0.0 ) ).xyz;
	normal = normalize( normal + cliffViewPerturb );
}
`;

const PBR_TERRAIN_ROUGHNESS_INJECT = /* glsl */ `
#include <roughnessmap_fragment>
if ( pbrTerrainCliffMask > 0.01 ) {
	float cliffRough = texture2D( uCliffRoughnessMap, pbrCliffUv ).g;
	roughnessFactor = mix( roughnessFactor, clamp( cliffRough * 0.96, 0.72, 0.98 ), pbrTerrainCliffMask );
}
`;

const PBR_ROAD_COLOR_INJECT = /* glsl */ `
#include <color_fragment>
float pbrRoadTireWear = 0.0;
float pbrRoadPaintMask = 0.0;
float pbrRoadDustMask = 0.0;
{
	vec2 zWXS = vec2( vZeldaWorldPos.x + uZeldaWorldOrigin.x, uZeldaWorldOrigin.z - vZeldaWorldPos.z );
	float u = vRawRoadUv.x;
	float v = vRawRoadUv.y;

	// 1. Darken raw photographic asphalt_04 into rich sun-baked charcoal highway tarmac + subtle macro patching
	float zMacroPatch = pbrNoise2( zWXS * 0.038 );
	float asphaltLuma = dot( diffuseColor.rgb, vec3( 0.299, 0.587, 0.114 ) );
	diffuseColor.rgb *= vec3( 0.43, 0.44, 0.46 ) * ( 0.88 + zMacroPatch * 0.22 );

	// 2. Smooth rubber-polished tire tracks in all 4 lanes (0.125, 0.375, 0.625, 0.875)
	float tw = 0.0;
	for ( int i = 0; i < 4; i++ ) {
		float lc = 0.125 + float( i ) * 0.25;
		float dL = ( u - ( lc - 0.044 ) ) / 0.032;
		float dR = ( u - ( lc + 0.044 ) ) / 0.032;
		tw += exp( -dL * dL ) + exp( -dR * dR );
	}
	pbrRoadTireWear = clamp( tw, 0.0, 1.0 );
	diffuseColor.rgb *= 1.0 - pbrRoadTireWear * 0.16;

	// 3. Subtle sunlit coastal dust/grit shoulder verge outside outer white lines
	float edgeDist = min( u, 1.0 - u );
	float dustNoise = pbrNoise2( zWXS * 0.35 );
	pbrRoadDustMask = smoothstep( 0.075, 0.0, edgeDist ) * ( 0.45 + dustNoise * 0.55 );
	diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.36, 0.33, 0.27 ), pbrRoadDustMask * 0.48 );

	// 4. Razor-sharp fwidth-antialiased highway thermoplastic markings with real asphalt grain peeking through!
	float du = max( fwidth( u ), 0.0012 );
	float dv = max( fwidth( v ), 0.002 );

	// Outer solid white shoulder lines
	float outerL = 1.0 - smoothstep( 0.006 - du, 0.006 + du, abs( u - 0.036 ) );
	float outerR = 1.0 - smoothstep( 0.006 - du, 0.006 + du, abs( u - 0.964 ) );

	// Dashed white lane dividers at u = 0.25 and u = 0.75 (2 dashes per 12m UV cycle)
	float dashPhase = fract( v * 1.5 );
	float dashOn = smoothstep( 0.0, dv * 2.0, dashPhase ) * ( 1.0 - smoothstep( 0.42 - dv * 2.0, 0.42 + dv * 2.0, dashPhase ) );
	float laneL = ( 1.0 - smoothstep( 0.0055 - du, 0.0055 + du, abs( u - 0.25 ) ) ) * dashOn;
	float laneR = ( 1.0 - smoothstep( 0.0055 - du, 0.0055 + du, abs( u - 0.75 ) ) ) * dashOn;

	// Double amber-yellow highway centerline
	float centerL = 1.0 - smoothstep( 0.0062 - du, 0.0062 + du, abs( u - 0.487 ) );
	float centerR = 1.0 - smoothstep( 0.0062 - du, 0.0062 + du, abs( u - 0.513 ) );

	float whiteLine = clamp( outerL + outerR + laneL + laneR, 0.0, 1.0 );
	float yellowLine = clamp( centerL + centerR, 0.0, 1.0 );

	// Let real photographic asphalt pores break up painted markings organically
	float paintWear = clamp( 0.76 + asphaltLuma * 0.42 - ( 1.0 - zMacroPatch ) * 0.10, 0.62, 0.94 );
	vec3 whitePaint = vec3( 0.80, 0.79, 0.75 ) * ( 0.82 + asphaltLuma * 0.34 );
	vec3 yellowPaint = vec3( 0.86, 0.58, 0.08 ) * ( 0.82 + asphaltLuma * 0.34 );

	diffuseColor.rgb = mix( diffuseColor.rgb, whitePaint, whiteLine * paintWear );
	diffuseColor.rgb = mix( diffuseColor.rgb, yellowPaint, yellowLine * paintWear );
	pbrRoadPaintMask = clamp( whiteLine + yellowLine, 0.0, 1.0 );
}
`;

const PBR_ROAD_ROUGHNESS_INJECT = /* glsl */ `
#include <roughnessmap_fragment>
// Real photographic asphalt roughness modulated by polished rubber tire tracks & matte painted lines
roughnessFactor = clamp( roughnessFactor * 0.96, 0.58, 0.97 );
roughnessFactor = mix( roughnessFactor, 0.56, pbrRoadTireWear * 0.62 );
roughnessFactor = mix( roughnessFactor, 0.78, pbrRoadPaintMask * 0.75 );
roughnessFactor = mix( roughnessFactor, 0.96, pbrRoadDustMask * 0.65 );
`;

const PBR_CURB_COLOR_INJECT = /* glsl */ `
#include <color_fragment>
{
	// Weathered sun-faded racing red & concrete off-white curb blocks painted over real photo brushed concrete!
	float vBlock = fract( vRawRoadUv.y );
	float isRed = step( 0.5, vBlock );
	float jointDist = min( min( abs( vBlock ), abs( vBlock - 0.5 ) ), abs( vBlock - 1.0 ) );
	float jointShade = smoothstep( 0.0, 0.032, jointDist );
	float concreteLuma = dot( diffuseColor.rgb, vec3( 0.299, 0.587, 0.114 ) );
	// Natural muted racetrack red & weathered warm concrete (zero neon toy paint!)
	vec3 redPaint = vec3( 0.58, 0.14, 0.14 ) * ( 0.68 + concreteLuma * 0.72 );
	vec3 whitePaint = vec3( 0.76, 0.74, 0.69 ) * ( 0.72 + concreteLuma * 0.62 );
	vec3 curbCol = mix( whitePaint, redPaint, isRed );
	// Subtle darkening at block joints & inner road grime seam
	float edgeGrime = smoothstep( 0.0, 0.22, vRawRoadUv.x );
	curbCol *= ( 0.62 + 0.38 * jointShade ) * ( 0.84 + 0.16 * edgeGrime );
	diffuseColor.rgb = curbCol;
}
`;

const PBR_CLOUD_SHADOW_LIGHTS_END = /* glsl */ `
#include <lights_fragment_end>
{
	vec2 zCloudXS = vec2( vZeldaWorldPos.x + uZeldaWorldOrigin.x, uZeldaWorldOrigin.z - vZeldaWorldPos.z );
	float zCloudLight = zeldaSampleCloudLight( zCloudXS, uZeldaTime, uZeldaCloudWind, uZeldaCloudShadowStrength );
	reflectedLight.directDiffuse *= zCloudLight;
	reflectedLight.directSpecular *= zCloudLight;
}
`;

// ---------------------------------------------------------------------------
// 3. OBJECT-SPACE PROCEDURAL MICRO-DETAIL (breaks flat clay look on untextured GLBs)
// ---------------------------------------------------------------------------
const PBR_VERT_MICRO_PARS = /* glsl */ `
#include <common>
varying vec3 vMicroPos;
`;

const PBR_VERT_MICRO_POS = /* glsl */ `
#include <worldpos_vertex>
vMicroPos = transformed;
`;

const PBR_FRAG_MICRO_PARS = /* glsl */ `
#include <common>
varying vec3 vMicroPos;
uniform float uMicroDetailStrength;
float pbrMicroHash( vec3 p ) {
	p = fract( p * vec3( 0.1031, 0.1030, 0.0973 ) );
	p += dot( p, p.yxz + 33.33 );
	return fract( ( p.x + p.y ) * p.z );
}
float pbrMicroNoise( vec3 p ) {
	vec3 i = floor( p );
	vec3 f = fract( p );
	vec3 u = f * f * ( 3.0 - 2.0 * f );
	float n000 = pbrMicroHash( i + vec3( 0.0, 0.0, 0.0 ) );
	float n100 = pbrMicroHash( i + vec3( 1.0, 0.0, 0.0 ) );
	float n010 = pbrMicroHash( i + vec3( 0.0, 1.0, 0.0 ) );
	float n110 = pbrMicroHash( i + vec3( 1.0, 1.0, 0.0 ) );
	float n001 = pbrMicroHash( i + vec3( 0.0, 0.0, 1.0 ) );
	float n101 = pbrMicroHash( i + vec3( 1.0, 0.0, 1.0 ) );
	float n011 = pbrMicroHash( i + vec3( 0.0, 1.0, 1.0 ) );
	float n111 = pbrMicroHash( i + vec3( 1.0, 1.0, 1.0 ) );
	float nx00 = mix( n000, n100, u.x );
	float nx10 = mix( n010, n110, u.x );
	float nx01 = mix( n001, n101, u.x );
	float nx11 = mix( n011, n111, u.x );
	return mix( mix( nx00, nx10, u.y ), mix( nx01, nx11, u.y ), u.z );
}
`;

const PBR_FRAG_MICRO_COLOR = /* glsl */ `
#include <color_fragment>
if ( uMicroDetailStrength > 0.005 ) {
	float mCoarse = pbrMicroNoise( vMicroPos * 3.4 );
	float mFine = pbrMicroNoise( vMicroPos * 14.0 );
	float mVal = ( mCoarse * 0.55 + mFine * 0.45 ) - 0.5;
	diffuseColor.rgb *= 1.0 + mVal * ( uMicroDetailStrength * 0.52 );
}
`;

const PBR_FRAG_MICRO_ROUGHNESS = /* glsl */ `
#include <roughnessmap_fragment>
if ( uMicroDetailStrength > 0.005 ) {
	float mR = pbrMicroNoise( vMicroPos * 7.5 ) - 0.5;
	roughnessFactor = clamp( roughnessFactor + mR * ( uMicroDetailStrength * 0.24 ), 0.05, 0.99 );
}
`;

/**
 * Creates a physically-based MeshStandardMaterial tailored for Vibe Moto's realistic PBR HQ pipeline:
 * - Authentic metallic/roughness material differentiation (matte asphalt/earth/rubber vs glossy lacquer/chrome/glass)
 * - Real PMREM sky + sun + cloud reflections via scene.environment
 * - Optional automotive per-part PBR shader (paint/glass/alloy/tire/lights in 1 instanced draw call)
 * - Optional world-space coastal grass & rocky cliff normal/roughness shader + drifting cloud shadows
 * - Optional 3D procedural micro-grain for untextured vertex-colored props (zero Play-Doh plastic smoothness!)
 */
export function createZeldaToonMaterial(
  params: ZeldaToonMaterialParams = {}
): THREE.MeshStandardMaterial {
  const inferred = inferPbrProfile(params.name, params.surfaceKind ?? 'auto', params.specularStrength);
  const roughness = params.roughness ?? inferred.roughness;
  const metalness = params.metalness ?? inferred.metalness;
  const envMapIntensity = params.envMapIntensity ?? inferred.envMapIntensity;

  const withCloudShadows = Boolean(params.worldCloudShadows);
  const withHighwayMarkings = Boolean(params.highwayMarkings);
  const withCurbMarkings = Boolean(params.curbMarkings);
  const withTerrainCliff = Boolean(params.terrainCliffBlend);
  const withVehicleShading = Boolean(params.vehicleShading);
  const needsWorldHook = withCloudShadows || withTerrainCliff || withHighwayMarkings || withCurbMarkings;

  const hasMap = Boolean(params.map);
  const microStrength =
    params.microDetailStrength !== undefined
      ? params.microDetailStrength
      : !hasMap && !needsWorldHook && !withVehicleShading && !params.transparent
        ? inferred.microDetail
        : 0;
  const withMicroDetail = microStrength > 0.005 && !needsWorldHook && !withVehicleShading;

  const matParams: THREE.MeshStandardMaterialParameters = {
    color: params.color !== undefined ? params.color : 0xffffff,
    roughness,
    metalness,
    envMapIntensity,
    flatShading: params.flatShading ?? false,
    vertexColors: params.vertexColors ?? false,
    transparent: params.transparent ?? false,
    opacity: params.opacity ?? 1.0,
    side: params.side ?? THREE.FrontSide,
    emissive: params.emissive !== undefined ? params.emissive : 0x000000,
    emissiveIntensity: params.emissiveIntensity ?? 1.0,
  };

  if (params.map !== undefined) matParams.map = params.map;
  if (params.normalMap !== undefined) matParams.normalMap = params.normalMap;
  if (params.normalScale !== undefined) matParams.normalScale = params.normalScale;
  if (params.roughnessMap !== undefined) matParams.roughnessMap = params.roughnessMap;
  if (params.bumpMap !== undefined) matParams.bumpMap = params.bumpMap;
  if (params.bumpScale !== undefined) matParams.bumpScale = params.bumpScale;
  if (params.depthWrite !== undefined) matParams.depthWrite = params.depthWrite;
  if (params.alphaTest !== undefined) matParams.alphaTest = params.alphaTest;
  if (params.polygonOffset !== undefined) matParams.polygonOffset = params.polygonOffset;
  if (params.polygonOffsetFactor !== undefined) matParams.polygonOffsetFactor = params.polygonOffsetFactor;
  if (params.polygonOffsetUnits !== undefined) matParams.polygonOffsetUnits = params.polygonOffsetUnits;
  if (params.name !== undefined) matParams.name = params.name;

  const mat = new THREE.MeshStandardMaterial(matParams);

  const uniforms: ZeldaToonUniforms = {
    uZeldaSpecStrength: { value: params.specularStrength ?? 0 },
    uZeldaSpecPower: { value: params.specularPower ?? 32 },
    uMicroDetailStrength: { value: microStrength },
  };
  mat.userData.zeldaUniforms = uniforms;

  if (needsWorldHook || withVehicleShading || withMicroDetail) {
    const cacheKey = withTerrainCliff
      ? 'pbr-terrain-photo-v2'
      : withHighwayMarkings
        ? 'pbr-road-photo-v2'
        : withCurbMarkings
          ? 'pbr-curb-photo-v2'
          : withCloudShadows
            ? 'pbr-world-cloud-v1'
            : withVehicleShading
              ? 'pbr-vehicle-v1'
              : 'pbr-micro-v1';

    mat.customProgramCacheKey = () => cacheKey;
    mat.onBeforeCompile = (shader) => {
      if (needsWorldHook) {
        shader.uniforms.uZeldaWorldOrigin = ZELDA_WORLD_UNIFORMS.uZeldaWorldOrigin;
        shader.uniforms.uZeldaTime = ZELDA_WORLD_UNIFORMS.uZeldaTime;
        shader.uniforms.uZeldaCloudShadowStrength = ZELDA_WORLD_UNIFORMS.uZeldaCloudShadowStrength;
        shader.uniforms.uZeldaCloudWind = ZELDA_WORLD_UNIFORMS.uZeldaCloudWind;
        shader.uniforms.uZeldaCliffLight = ZELDA_WORLD_UNIFORMS.uZeldaCliffLight;
        shader.uniforms.uZeldaCliffDark = ZELDA_WORLD_UNIFORMS.uZeldaCliffDark;
        shader.uniforms.uZeldaMacroSun = ZELDA_WORLD_UNIFORMS.uZeldaMacroSun;
        shader.uniforms.uZeldaMacroCool = ZELDA_WORLD_UNIFORMS.uZeldaMacroCool;
        if (withTerrainCliff) {
          shader.uniforms.uCliffMap = { value: params.cliffMap ?? null };
          shader.uniforms.uCliffNormalMap = { value: params.cliffNormalMap ?? null };
          shader.uniforms.uCliffRoughnessMap = { value: params.cliffRoughnessMap ?? null };
        }

        if (shader.vertexShader.includes(VERT_COMMON_ANCHOR)) {
          shader.vertexShader = shader.vertexShader.replace(VERT_COMMON_ANCHOR, PBR_VERT_WORLD_PARS);
        }
        if (shader.vertexShader.includes(VERT_WORLDPOS_ANCHOR)) {
          shader.vertexShader = shader.vertexShader.replace(VERT_WORLDPOS_ANCHOR, PBR_VERT_WORLD_POS);
        }
        if (shader.fragmentShader.includes(FRAG_COMMON_ANCHOR)) {
          shader.fragmentShader = shader.fragmentShader.replace(
            FRAG_COMMON_ANCHOR,
            FRAG_COMMON_ANCHOR +
              '\n' +
              PBR_FRAG_WORLD_UNIFORMS +
              (withTerrainCliff ? '\n' + PBR_FRAG_CLIFF_UNIFORMS : '')
          );
        }
        if (withTerrainCliff) {
          if (shader.fragmentShader.includes(FRAG_COLOR_ANCHOR)) {
            shader.fragmentShader = shader.fragmentShader.replace(FRAG_COLOR_ANCHOR, PBR_TERRAIN_COLOR_INJECT);
          }
          if (shader.fragmentShader.includes(FRAG_ROUGHNESS_ANCHOR)) {
            shader.fragmentShader = shader.fragmentShader.replace(FRAG_ROUGHNESS_ANCHOR, PBR_TERRAIN_ROUGHNESS_INJECT);
          }
          if (shader.fragmentShader.includes(FRAG_NORMAL_MAPS_ANCHOR)) {
            shader.fragmentShader = shader.fragmentShader.replace(FRAG_NORMAL_MAPS_ANCHOR, PBR_TERRAIN_NORMAL_INJECT);
          }
        } else if (withHighwayMarkings) {
          if (shader.fragmentShader.includes(FRAG_COLOR_ANCHOR)) {
            shader.fragmentShader = shader.fragmentShader.replace(FRAG_COLOR_ANCHOR, PBR_ROAD_COLOR_INJECT);
          }
          if (shader.fragmentShader.includes(FRAG_ROUGHNESS_ANCHOR)) {
            shader.fragmentShader = shader.fragmentShader.replace(FRAG_ROUGHNESS_ANCHOR, PBR_ROAD_ROUGHNESS_INJECT);
          }
        } else if (withCurbMarkings) {
          if (shader.fragmentShader.includes(FRAG_COLOR_ANCHOR)) {
            shader.fragmentShader = shader.fragmentShader.replace(FRAG_COLOR_ANCHOR, PBR_CURB_COLOR_INJECT);
          }
        }
        if (withCloudShadows && shader.fragmentShader.includes(FRAG_LIGHTS_END_ANCHOR)) {
          shader.fragmentShader = shader.fragmentShader.replace(
            FRAG_LIGHTS_END_ANCHOR,
            PBR_CLOUD_SHADOW_LIGHTS_END
          );
        }
      } else if (withVehicleShading) {
        if (shader.vertexShader.includes(VERT_COMMON_ANCHOR)) {
          shader.vertexShader = shader.vertexShader.replace(VERT_COMMON_ANCHOR, PBR_VERT_VEHICLE_PARS);
        }
        if (shader.vertexShader.includes(VERT_COLOR_ANCHOR)) {
          shader.vertexShader = shader.vertexShader.replace(VERT_COLOR_ANCHOR, PBR_VERT_VEHICLE_COLOR);
        }
        if (shader.fragmentShader.includes(FRAG_COMMON_ANCHOR)) {
          shader.fragmentShader = shader.fragmentShader.replace(
            FRAG_COMMON_ANCHOR,
            FRAG_COMMON_ANCHOR + '\n' + PBR_FRAG_VEHICLE_PARS
          );
        }
        if (shader.fragmentShader.includes(FRAG_COLOR_ANCHOR)) {
          shader.fragmentShader = shader.fragmentShader.replace(FRAG_COLOR_ANCHOR, PBR_FRAG_VEHICLE_COLOR);
        }
        if (shader.fragmentShader.includes(FRAG_ROUGHNESS_ANCHOR)) {
          shader.fragmentShader = shader.fragmentShader.replace(FRAG_ROUGHNESS_ANCHOR, PBR_FRAG_VEHICLE_ROUGHNESS);
        }
        if (shader.fragmentShader.includes(FRAG_METALNESS_ANCHOR)) {
          shader.fragmentShader = shader.fragmentShader.replace(FRAG_METALNESS_ANCHOR, PBR_FRAG_VEHICLE_METALNESS);
        }
        if (shader.fragmentShader.includes(FRAG_EMISSIVE_ANCHOR)) {
          shader.fragmentShader = shader.fragmentShader.replace(FRAG_EMISSIVE_ANCHOR, PBR_FRAG_VEHICLE_EMISSIVE);
        }
      } else if (withMicroDetail) {
        shader.uniforms.uMicroDetailStrength = uniforms.uMicroDetailStrength;
        if (shader.vertexShader.includes(VERT_COMMON_ANCHOR)) {
          shader.vertexShader = shader.vertexShader.replace(VERT_COMMON_ANCHOR, PBR_VERT_MICRO_PARS);
        }
        if (shader.vertexShader.includes(VERT_WORLDPOS_ANCHOR)) {
          shader.vertexShader = shader.vertexShader.replace(VERT_WORLDPOS_ANCHOR, PBR_VERT_MICRO_POS);
        }
        if (shader.fragmentShader.includes(FRAG_COMMON_ANCHOR)) {
          shader.fragmentShader = shader.fragmentShader.replace(FRAG_COMMON_ANCHOR, PBR_FRAG_MICRO_PARS);
        }
        if (shader.fragmentShader.includes(FRAG_COLOR_ANCHOR)) {
          shader.fragmentShader = shader.fragmentShader.replace(FRAG_COLOR_ANCHOR, PBR_FRAG_MICRO_COLOR);
        }
        if (shader.fragmentShader.includes(FRAG_ROUGHNESS_ANCHOR)) {
          shader.fragmentShader = shader.fragmentShader.replace(FRAG_ROUGHNESS_ANCHOR, PBR_FRAG_MICRO_ROUGHNESS);
        }
      }
    };
  }

  return mat;
}

/**
 * Converts a Three.js material from an imported GLB into a calibrated PBR MeshStandardMaterial,
 * preserving its original color, textures, normalMap, roughness/metalness, emissive glow & vertex AO.
 */
export function convertMaterialToZeldaToon(
  src: THREE.Material,
  hasVertexColors: boolean,
  opts: ConvertZeldaToonOptions = {}
): THREE.MeshStandardMaterial {
  const std = src as THREE.MeshStandardMaterial;
  const useVC =
    opts.forceVertexColors === true ||
    (opts.preserveVertexColors !== false && hasVertexColors);

  const inferred = inferPbrProfile(src.name || undefined, opts.surfaceKind ?? 'auto', opts.specularStrength);

  // Respect authored GLB PBR roughness/metalness when present, preventing overly shiny plastic defaults
  let roughness = opts.roughness;
  let metalness = opts.metalness;
  if (roughness === undefined) {
    if (typeof std.roughness === 'number' && !MATTE_ORGANIC_RE.test(src.name || '')) {
      // Blender default Principled BSDF roughness is often 0.5 (plastic-looking): nudge non-metal matte surfaces rougher
      const srcMetal = typeof std.metalness === 'number' ? std.metalness : 0;
      roughness = srcMetal > 0.35 || std.roughness < 0.32 ? std.roughness : Math.max(std.roughness, 0.72);
    } else {
      roughness = inferred.roughness;
    }
  }
  if (metalness === undefined) {
    metalness = typeof std.metalness === 'number' && std.metalness > 0.05 ? std.metalness : inferred.metalness;
  }

  const mat = createZeldaToonMaterial({
    name: src.name || undefined,
    color: useVC ? 0xffffff : std.color ? std.color.clone() : 0xffffff,
    map: std.map ?? null,
    normalMap: std.normalMap ?? null,
    normalScale: std.normalScale ? std.normalScale.clone() : undefined,
    roughnessMap: std.roughnessMap ?? null,
    roughness,
    metalness,
    envMapIntensity: opts.envMapIntensity ?? (metalness > 0.4 || roughness < 0.3 ? 1.35 : inferred.envMapIntensity),
    vertexColors: useVC,
    transparent: src.transparent,
    opacity: src.opacity,
    side: src.side,
    depthWrite: src.depthWrite,
    alphaTest: src.alphaTest,
    emissive: std.emissive ? std.emissive.clone() : 0x000000,
    emissiveIntensity: std.emissiveIntensity ?? 0,
    surfaceKind: opts.surfaceKind,
    microDetailStrength: opts.microDetailStrength,
  });

  if (opts.markShared) {
    mat.userData.hqShared = true;
  }
  return mat;
}

/**
 * Traverses an Object3D/GLB scene and converts all mesh materials in-place into shared
 * calibrated PBR MeshStandardMaterials.
 */
export function convertSceneMaterialsToZeldaToon(
  scene: THREE.Object3D,
  opts: ConvertZeldaToonOptions = {}
): THREE.MeshStandardMaterial[] {
  const cache = new Map<string, THREE.MeshStandardMaterial>();
  const created: THREE.MeshStandardMaterial[] = [];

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

      const pbr = convertMaterialToZeldaToon(m, hasVC, opts);
      cache.set(cacheKey, pbr);
      created.push(pbr);
      return pbr;
    };

    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map(convertOne);
    } else if (mesh.material) {
      mesh.material = convertOne(mesh.material);
    }
  });

  return created;
}
