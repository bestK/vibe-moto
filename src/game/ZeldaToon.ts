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
  shadowTint?: number;
  shadowTintStrength?: number;
  specularColor?: number;
  specularStrength?: number;
  specularPower?: number;
  depthWrite?: boolean;
  alphaTest?: number;
  name?: string;
}

export interface ZeldaToonUniforms {
  uZeldaRimColor: { value: THREE.Color };
  uZeldaRimStrength: { value: number };
  uZeldaRimPower: { value: number };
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

const DEFAULT_RIM_COLOR = 0xfff4d2; // Warm sunlit Hyrule cream-gold Fresnel rim
const DEFAULT_RIM_STRENGTH = 0.34;
const DEFAULT_RIM_POWER = 2.6;
const DEFAULT_SHADOW_TINT = 0x7298e8; // Cool Hyrule sky-blue / indigo shadow hue shift
const DEFAULT_SHADOW_TINT_STRENGTH = 0.48;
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

/**
 * Returns the singleton crisp 4-band Breath of the Wild cel-shading DataTexture.
 * Uses 16 RGBA texels with NearestFilter and zero mipmaps to place the 4 discrete anime
 * bands at tuned BOTW N·L thresholds:
 *   - Band 0 (0..4/16):  clean deep cool shadow base
 *   - Band 1 (5..7/16):  vibrant mid-tone bounce step (never grey/muddy)
 *   - Band 2 (8..13/16): luminous warm sunlit cel fill
 *   - Band 3 (14..15/16): crisp sunlit highlight lip
 */
export function getZeldaGradientMap(): THREE.DataTexture {
  if (_zeldaGradientMap) return _zeldaGradientMap;

  const width = 16;
  const data = new Uint8Array(width * 4);
  for (let i = 0; i < width; i++) {
    let level: number;
    if (i < 5) {
      level = 84; // Clean deep shadow band (tinted cool Hyrule indigo in shader)
    } else if (i < 8) {
      level = 166; // Vibrant mid-tone terminator band
    } else if (i < 14) {
      level = 234; // Bright warm sunlit main cel band
    } else {
      level = 255; // Crisp sunlit highlight lip
    }
    const o = i * 4;
    data[o] = level;
    data[o + 1] = level;
    data[o + 2] = level;
    data[o + 3] = 255;
  }

  const tex = new THREE.DataTexture(data, width, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;

  _zeldaGradientMap = tex;
  return tex;
}

const FRAG_COMMON_ANCHOR = '#include <common>';
const FRAG_OUTGOING_ANCHOR =
  'vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;';

const ZELDA_FRAG_UNIFORMS = /* glsl */ `
#include <common>
uniform vec3 uZeldaRimColor;
uniform float uZeldaRimStrength;
uniform float uZeldaRimPower;
uniform vec3 uZeldaShadowTint;
uniform float uZeldaShadowTintStrength;
uniform vec3 uZeldaSpecColor;
uniform float uZeldaSpecStrength;
uniform float uZeldaSpecPower;
`;

const ZELDA_FRAG_LIGHTING = /* glsl */ `
	// Zelda: Breath of the Wild warm-light / vibrant-midtone / cool-indigo shadow bounce + Fresnel rim + stylized specular glint
	float zeldaDirectLum = dot( reflectedLight.directDiffuse, vec3( 0.299, 0.587, 0.114 ) );
	float zeldaLitFactor = smoothstep( 0.05, 0.44, zeldaDirectLum );
	float zeldaMidBand = smoothstep( 0.02, 0.22, zeldaDirectLum ) * ( 1.0 - smoothstep( 0.34, 0.64, zeldaDirectLum ) );

	float zeldaTintMax = max( 0.001, max( uZeldaShadowTint.r, max( uZeldaShadowTint.g, uZeldaShadowTint.b ) ) );
	vec3 zeldaCoolHue = mix( vec3( 0.66, 0.77, 1.0 ), uZeldaShadowTint / zeldaTintMax, 0.78 );
	float zeldaShadowMask = ( 1.0 - zeldaLitFactor ) * uZeldaShadowTintStrength;
	vec3 zeldaCoolShadow = reflectedLight.indirectDiffuse * mix( vec3( 1.0 ), zeldaCoolHue, zeldaShadowMask );
	zeldaCoolShadow += diffuseColor.rgb * zeldaCoolHue * ( zeldaShadowMask * 0.075 );

	vec3 zeldaWarmDirect = reflectedLight.directDiffuse * mix( vec3( 1.0 ), vec3( 1.055, 1.024, 0.952 ), zeldaLitFactor );
	float zeldaDirectLuma = dot( zeldaWarmDirect, vec3( 0.2126, 0.7152, 0.0722 ) );
	zeldaWarmDirect = mix( vec3( zeldaDirectLuma ), zeldaWarmDirect, 1.0 + zeldaMidBand * 0.14 );

	vec3 zeldaN = normalize( geometryNormal );
	vec3 zeldaV = normalize( geometryViewDir );
	float zeldaNdotV = clamp( dot( zeldaN, zeldaV ), 0.0, 1.0 );
	float zeldaRimRaw = pow( 1.0 - zeldaNdotV, uZeldaRimPower );
	float zeldaSkyBias = clamp( zeldaN.y * 0.45 + 0.65, 0.25, 1.0 );
	float zeldaRimStep = smoothstep( 0.26, 0.60, zeldaRimRaw ) * zeldaSkyBias * ( 0.36 + 0.64 * zeldaLitFactor );
	vec3 zeldaRimContrib = uZeldaRimColor * ( zeldaRimStep * uZeldaRimStrength );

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

/**
 * Creates a true Zelda: Breath of the Wild cel-shaded MeshToonMaterial with:
 * - Singleton 4-band anime gradientMap (NearestFilter, zero mipmaps)
 * - BOTW Fresnel Rim Light along view-grazing sunlit silhouettes
 * - Warm-Light / Vibrant-Midtone / Cool Hyrule blue-indigo shadow bounce
 * - Optional sun-aligned stylized specular glint for glossy fairings/metal/crystals
 * - Deterministic customProgramCacheKey so Three.js compiles only 2 shared shader programs total
 */
export function createZeldaToonMaterial(
  params: ZeldaToonMaterialParams = {}
): THREE.MeshToonMaterial {
  const rimStrength = params.rimStrength ?? DEFAULT_RIM_STRENGTH;
  const shadowTintStrength = params.shadowTintStrength ?? DEFAULT_SHADOW_TINT_STRENGTH;
  const autoSpec = inferAutoSpecular(params.name);
  const specStrength = params.specularStrength ?? autoSpec.strength;
  const specPower = params.specularPower ?? autoSpec.power;
  const enableShaderEnhancement =
    rimStrength > 0.001 || shadowTintStrength > 0.001 || specStrength > 0.001;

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
      uZeldaShadowTint: { value: new THREE.Color(params.shadowTint ?? DEFAULT_SHADOW_TINT) },
      uZeldaShadowTintStrength: { value: Math.max(0, Math.min(1, shadowTintStrength)) },
      uZeldaSpecColor: { value: new THREE.Color(params.specularColor ?? DEFAULT_SPEC_COLOR) },
      uZeldaSpecStrength: { value: Math.max(0, Math.min(1, specStrength)) },
      uZeldaSpecPower: { value: Math.max(4, specPower) },
    };

    mat.userData.zeldaUniforms = uniforms;
    mat.customProgramCacheKey = () => 'zelda-toon-v2';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uZeldaRimColor = uniforms.uZeldaRimColor;
      shader.uniforms.uZeldaRimStrength = uniforms.uZeldaRimStrength;
      shader.uniforms.uZeldaRimPower = uniforms.uZeldaRimPower;
      shader.uniforms.uZeldaShadowTint = uniforms.uZeldaShadowTint;
      shader.uniforms.uZeldaShadowTintStrength = uniforms.uZeldaShadowTintStrength;
      shader.uniforms.uZeldaSpecColor = uniforms.uZeldaSpecColor;
      shader.uniforms.uZeldaSpecStrength = uniforms.uZeldaSpecStrength;
      shader.uniforms.uZeldaSpecPower = uniforms.uZeldaSpecPower;

      if (shader.fragmentShader.includes(FRAG_COMMON_ANCHOR)) {
        shader.fragmentShader = shader.fragmentShader.replace(
          FRAG_COMMON_ANCHOR,
          ZELDA_FRAG_UNIFORMS
        );
      }
      if (shader.fragmentShader.includes(FRAG_OUTGOING_ANCHOR)) {
        shader.fragmentShader = shader.fragmentShader.replace(
          FRAG_OUTGOING_ANCHOR,
          ZELDA_FRAG_LIGHTING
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
