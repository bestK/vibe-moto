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
}

export interface ConvertZeldaToonOptions {
  rimColor?: number;
  rimStrength?: number;
  rimPower?: number;
  shadowTint?: number;
  shadowTintStrength?: number;
  preserveVertexColors?: boolean;
  forceVertexColors?: boolean;
  markShared?: boolean;
  skipNames?: ReadonlySet<string>;
}

const DEFAULT_RIM_COLOR = 0xfff4d2; // Warm sunlit Hyrule cream-gold Fresnel rim
const DEFAULT_RIM_STRENGTH = 0.34;
const DEFAULT_RIM_POWER = 2.6;
const DEFAULT_SHADOW_TINT = 0x7a9ee6; // Cool Hyrule sky-blue / periwinkle shadow hue shift
const DEFAULT_SHADOW_TINT_STRENGTH = 0.46;

let _zeldaGradientMap: THREE.DataTexture | null = null;

/**
 * Returns the singleton crisp 4-band Breath of the Wild cel-shading DataTexture.
 * Uses 16 RGBA texels with NearestFilter and zero mipmaps to place the 4 discrete anime
 * bands at tuned BOTW N·L thresholds:
 *   - Band 0 (0..5/16):  deep cool shadow base
 *   - Band 1 (6..8/16):  soft mid-tone bounce step
 *   - Band 2 (9..13/16): bright sunlit cel fill
 *   - Band 3 (14..15/16): crisp specular highlight lip
 */
export function getZeldaGradientMap(): THREE.DataTexture {
  if (_zeldaGradientMap) return _zeldaGradientMap;

  const width = 16;
  const data = new Uint8Array(width * 4);
  for (let i = 0; i < width; i++) {
    let level: number;
    if (i < 6) {
      level = 86; // Deep shadow band
    } else if (i < 9) {
      level = 158; // Soft mid-tone terminator band
    } else if (i < 14) {
      level = 228; // Bright sunlit main cel band
    } else {
      level = 255; // Crisp highlight lip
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
`;

const ZELDA_FRAG_LIGHTING = /* glsl */ `
	// Zelda: Breath of the Wild warm-light / cool-shadow hue shift + crisp Fresnel rim light
	float zeldaDirectLum = dot( reflectedLight.directDiffuse, vec3( 0.299, 0.587, 0.114 ) );
	float zeldaLitFactor = smoothstep( 0.04, 0.42, zeldaDirectLum );
	float zeldaTintMax = max( 0.001, max( uZeldaShadowTint.r, max( uZeldaShadowTint.g, uZeldaShadowTint.b ) ) );
	vec3 zeldaCoolHue = mix( vec3( 0.72, 0.80, 1.0 ), uZeldaShadowTint / zeldaTintMax, 0.75 );
	vec3 zeldaCoolShadow = reflectedLight.indirectDiffuse * mix( vec3( 1.0 ), zeldaCoolHue, ( 1.0 - zeldaLitFactor ) * uZeldaShadowTintStrength );
	vec3 zeldaWarmDirect = reflectedLight.directDiffuse * mix( vec3( 1.0 ), vec3( 1.04, 1.02, 0.96 ), zeldaLitFactor );

	float zeldaNdotV = clamp( dot( normalize( geometryNormal ), normalize( geometryViewDir ) ), 0.0, 1.0 );
	float zeldaRimRaw = pow( 1.0 - zeldaNdotV, uZeldaRimPower );
	float zeldaSkyBias = clamp( geometryNormal.y * 0.45 + 0.65, 0.25, 1.0 );
	float zeldaRimStep = smoothstep( 0.28, 0.62, zeldaRimRaw ) * zeldaSkyBias * ( 0.35 + 0.65 * zeldaLitFactor );
	vec3 zeldaRimContrib = uZeldaRimColor * ( zeldaRimStep * uZeldaRimStrength );

	vec3 outgoingLight = zeldaWarmDirect + zeldaCoolShadow + zeldaRimContrib + totalEmissiveRadiance;
`;

/**
 * Creates a true Zelda: Breath of the Wild cel-shaded MeshToonMaterial with:
 * - Singleton 4-band anime gradientMap (NearestFilter, zero mipmaps)
 * - BOTW Fresnel Rim Light along view-grazing sunlit silhouettes
 * - Warm-Light / Cool-Shadow Hyrule sky-blue/indigo shadow hue shift
 * - Deterministic customProgramCacheKey so Three.js compiles only 2 shared shader programs total
 */
export function createZeldaToonMaterial(
  params: ZeldaToonMaterialParams = {}
): THREE.MeshToonMaterial {
  const rimStrength = params.rimStrength ?? DEFAULT_RIM_STRENGTH;
  const shadowTintStrength = params.shadowTintStrength ?? DEFAULT_SHADOW_TINT_STRENGTH;
  const enableShaderEnhancement = rimStrength > 0.001 || shadowTintStrength > 0.001;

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
    };

    mat.userData.zeldaUniforms = uniforms;
    mat.customProgramCacheKey = () => 'zelda-toon-v1';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uZeldaRimColor = uniforms.uZeldaRimColor;
      shader.uniforms.uZeldaRimStrength = uniforms.uZeldaRimStrength;
      shader.uniforms.uZeldaRimPower = uniforms.uZeldaRimPower;
      shader.uniforms.uZeldaShadowTint = uniforms.uZeldaShadowTint;
      shader.uniforms.uZeldaShadowTintStrength = uniforms.uZeldaShadowTintStrength;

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
