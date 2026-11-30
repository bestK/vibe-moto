import * as THREE from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';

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
  bark: PbrTextureSet;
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
  maxAniso: number
): THREE.Texture {
  const tex = loader.load(resolvePublicUrl(relPath));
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

  const makeSet = (prefix: string): PbrTextureSet => ({
    map: loadPbrTex(loader, `textures/${prefix}_diff.jpg`, true, maxAniso),
    normalMap: loadPbrTex(loader, `textures/${prefix}_nor.jpg`, false, maxAniso),
    roughnessMap: loadPbrTex(loader, `textures/${prefix}_rough.jpg`, false, maxAniso),
  });

  _cachedBank = {
    asphalt: makeSet('asphalt'),
    grass: makeSet('grass'),
    cliff: makeSet('cliff'),
    concrete: makeSet('concrete'),
    wood: makeSet('wood'),
    brick: makeSet('brick'),
    stone: makeSet('stone'),
    bark: makeSet('bark'),
  };
  return _cachedBank;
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
          resolve(_cachedHdriEnv);
        } catch {
          hdrTex.dispose();
          resolve(null);
        }
      },
      undefined,
      () => {
        resolve(null);
      }
    );
  });

  return _hdriPromise;
}
