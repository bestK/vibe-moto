import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export interface HqInstancedMeshSpec {
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
}

export interface HqAssetBank {
  superbikeScene: THREE.Group;
  pine: HqInstancedMeshSpec;
  palm: HqInstancedMeshSpec;
  boulder: HqInstancedMeshSpec;
  sedan: HqInstancedMeshSpec;
  truck: HqInstancedMeshSpec;
  crate: HqInstancedMeshSpec;
  crystal: HqInstancedMeshSpec;
}

interface InstancedMaterialProfile {
  metalness: number;
  roughness: number;
  envMapIntensity: number;
  emissiveHex?: number;
  emissiveIntensity?: number;
  emissiveBakeBoost?: number;
}

let _cachedBank: HqAssetBank | null = null;
let _loadPromise: Promise<HqAssetBank> | null = null;

function resolveModelUrl(filename: string): string {
  const rawBase = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL;
  const base =
    rawBase && rawBase.length > 0 ? (rawBase.endsWith('/') ? rawBase : `${rawBase}/`) : './';
  const rel = `${base}models/${filename}`;
  try {
    return new URL(rel, document.baseURI || window.location.href).href;
  } catch {
    return rel;
  }
}

function loadGlbScene(loader: GLTFLoader, filename: string): Promise<THREE.Group> {
  const url = resolveModelUrl(filename);
  return new Promise((resolve, reject) => {
    loader.load(
      url,
      (gltf) => {
        gltf.scene.updateMatrixWorld(true);
        resolve(gltf.scene);
      },
      undefined,
      (err) => reject(err)
    );
  });
}

function readMaterialColor(
  mat: THREE.Material | THREE.Material[],
  emissiveBakeBoost: number,
  out: THREE.Color
): void {
  const m = Array.isArray(mat) ? mat[0] : mat;
  if (!m) {
    out.setRGB(1, 1, 1);
    return;
  }
  const std = m as THREE.MeshStandardMaterial;
  if (std.color) {
    out.copy(std.color);
  } else {
    out.setRGB(1, 1, 1);
  }
  if (std.emissive && std.emissiveIntensity > 0 && emissiveBakeBoost > 0) {
    const boost = Math.min(1.5, std.emissiveIntensity * emissiveBakeBoost);
    out.r = Math.min(1.6, out.r + std.emissive.r * boost);
    out.g = Math.min(1.6, out.g + std.emissive.g * boost);
    out.b = Math.min(1.6, out.b + std.emissive.b * boost);
  }
}

/**
 * Flattens an entire GLB scene into a single vertex-colored BufferGeometry + shared
 * MeshStandardMaterial so InstancedMesh renders every prop/vehicle/crate/crystal in 1 draw call
 * while preserving every Blender material's exact base color and PBR sheen.
 */
function extractInstancedSpec(
  root: THREE.Group,
  profile: InstancedMaterialProfile
): HqInstancedMeshSpec {
  root.updateMatrixWorld(true);
  const parts: THREE.BufferGeometry[] = [];
  const tmpColor = new THREE.Color();
  const emissiveBoost = profile.emissiveBakeBoost ?? 0.25;

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;

    const src = mesh.geometry;
    const baked = src.index ? src.toNonIndexed() : src.clone();
    baked.applyMatrix4(mesh.matrixWorld);

    if (!baked.getAttribute('normal')) {
      baked.computeVertexNormals();
    }

    const posAttr = baked.getAttribute('position');
    const normAttr = baked.getAttribute('normal');
    if (!posAttr || !normAttr) {
      baked.dispose();
      return;
    }

    // Build a clean normalized geometry with ONLY position, normal, color so mergeGeometries never fails
    const clean = new THREE.BufferGeometry();
    clean.setAttribute('position', posAttr.clone());
    clean.setAttribute('normal', normAttr.clone());

    readMaterialColor(mesh.material, emissiveBoost, tmpColor);
    const vCount = posAttr.count;
    const colors = new Float32Array(vCount * 3);
    for (let i = 0; i < vCount; i++) {
      const ci = i * 3;
      colors[ci] = tmpColor.r;
      colors[ci + 1] = tmpColor.g;
      colors[ci + 2] = tmpColor.b;
    }
    clean.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    parts.push(clean);
    baked.dispose();
    // Free original GLB mesh geometries/materials since we extracted a single merged instanced geo
    src.dispose();
    if (Array.isArray(mesh.material)) {
      for (const m of mesh.material) m.dispose();
    } else if (mesh.material) {
      mesh.material.dispose();
    }
  });

  const merged =
    parts.length > 0 ? mergeGeometries(parts, false) : new THREE.BoxGeometry(1, 1, 1);

  for (const p of parts) p.dispose();

  if (!merged) {
    throw new Error('Failed to merge GLB geometries for instanced mesh spec');
  }

  merged.computeBoundingBox();
  merged.computeBoundingSphere();

  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    metalness: profile.metalness,
    roughness: profile.roughness,
    envMapIntensity: profile.envMapIntensity,
    emissive: profile.emissiveHex !== undefined ? new THREE.Color(profile.emissiveHex) : new THREE.Color(0x000000),
    emissiveIntensity: profile.emissiveIntensity ?? 0,
  });

  return { geometry: merged, material };
}

/**
 * Prepares the master superbike GLB scene so shared non-customizable materials look crisp
 * under Studio Cinema PBR lighting and are tagged `hqShared: true` for safe disposal.
 */
function prepareSuperbikeMaster(scene: THREE.Group): THREE.Group {
  scene.updateMatrixWorld(true);
  scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      if (!m) continue;
      m.userData.hqShared = true;
      const std = m as THREE.MeshStandardMaterial;
      if (std.isMeshStandardMaterial) {
        if (std.name === 'bike_chrome') {
          std.metalness = 0.94;
          std.roughness = 0.14;
          std.envMapIntensity = 1.45;
        } else if (std.name === 'bike_glass') {
          std.metalness = 0.18;
          std.roughness = 0.08;
          std.envMapIntensity = 1.5;
        } else if (std.name === 'bike_carbon') {
          std.metalness = 0.28;
          std.roughness = 0.42;
          std.envMapIntensity = 1.05;
        } else if (std.name === 'bike_headlight') {
          std.emissiveIntensity = Math.max(std.emissiveIntensity, 2.6);
        } else if (std.name === 'bike_taillight') {
          std.emissiveIntensity = Math.max(std.emissiveIntensity, 2.2);
        } else {
          std.envMapIntensity = 1.15;
        }
      }
    }
  });
  return scene;
}

/**
 * Synchronously returns the loaded HQ asset bank, or null if still loading.
 */
export function getHqAssetBankSync(): HqAssetBank | null {
  return _cachedBank;
}

/**
 * Asynchronously loads all 8 Blender-sculpted PBR GLB assets once (singleton cached promise).
 */
export function loadHqAssetBank(): Promise<HqAssetBank> {
  if (_cachedBank) return Promise.resolve(_cachedBank);
  if (_loadPromise) return _loadPromise;

  const loader = new GLTFLoader();

  _loadPromise = Promise.all([
    loadGlbScene(loader, 'superbike.glb'),
    loadGlbScene(loader, 'pine_tree.glb'),
    loadGlbScene(loader, 'palm_tree.glb'),
    loadGlbScene(loader, 'boulder.glb'),
    loadGlbScene(loader, 'sedan.glb'),
    loadGlbScene(loader, 'truck.glb'),
    loadGlbScene(loader, 'crate.glb'),
    loadGlbScene(loader, 'crystal.glb'),
  ])
    .then(([superbikeRaw, pineRaw, palmRaw, boulderRaw, sedanRaw, truckRaw, crateRaw, crystalRaw]) => {
      const bank: HqAssetBank = {
        superbikeScene: prepareSuperbikeMaster(superbikeRaw),
        pine: extractInstancedSpec(pineRaw, {
          metalness: 0.0,
          roughness: 0.76,
          envMapIntensity: 0.65,
          emissiveBakeBoost: 0,
        }),
        palm: extractInstancedSpec(palmRaw, {
          metalness: 0.0,
          roughness: 0.72,
          envMapIntensity: 0.7,
          emissiveBakeBoost: 0,
        }),
        boulder: extractInstancedSpec(boulderRaw, {
          metalness: 0.0,
          roughness: 0.90,
          envMapIntensity: 0.55,
          emissiveBakeBoost: 0,
        }),
        sedan: extractInstancedSpec(sedanRaw, {
          metalness: 0.45,
          roughness: 0.28,
          envMapIntensity: 1.25,
          emissiveBakeBoost: 0.22,
        }),
        truck: extractInstancedSpec(truckRaw, {
          metalness: 0.34,
          roughness: 0.36,
          envMapIntensity: 1.1,
          emissiveBakeBoost: 0.22,
        }),
        crate: extractInstancedSpec(crateRaw, {
          metalness: 0.56,
          roughness: 0.26,
          envMapIntensity: 1.3,
          emissiveHex: 0x0a2e38,
          emissiveIntensity: 0.35,
          emissiveBakeBoost: 0.32,
        }),
        crystal: extractInstancedSpec(crystalRaw, {
          metalness: 0.16,
          roughness: 0.16,
          envMapIntensity: 1.35,
          emissiveHex: 0x162433,
          emissiveIntensity: 0.42,
          emissiveBakeBoost: 0.25,
        }),
      };

      _cachedBank = bank;
      return bank;
    })
    .catch((err) => {
      _loadPromise = null;
      throw err;
    });

  return _loadPromise;
}

/**
 * Clones the Blender superbike.glb sharing all GPU BufferGeometries and shared trim materials,
 * while swapping `bike_primary` and `bike_accent` to per-bike metallic clearcoat-sheen
 * MeshStandardMaterials (tagged `userData.hqOwned = true` and stored on `clone.userData`).
 */
export function cloneHqSuperbike(
  bank: HqAssetBank,
  primaryHex: number,
  accentHex: number
): THREE.Group {
  const clone = bank.superbikeScene.clone(true);

  const primaryMat = new THREE.MeshStandardMaterial({
    name: 'bike_primary',
    color: new THREE.Color(primaryHex),
    metalness: 0.72,
    roughness: 0.19,
    envMapIntensity: 1.45,
  });
  primaryMat.userData.hqOwned = true;

  const accentMat = new THREE.MeshStandardMaterial({
    name: 'bike_accent',
    color: new THREE.Color(accentHex),
    metalness: 0.48,
    roughness: 0.22,
    emissive: new THREE.Color(accentHex),
    emissiveIntensity: 0.38,
    envMapIntensity: 1.25,
  });
  accentMat.userData.hqOwned = true;

  clone.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mat = mesh.material;
    if (Array.isArray(mat)) {
      mesh.material = mat.map((m) => {
        if (m.name === 'bike_primary') return primaryMat;
        if (m.name === 'bike_accent') return accentMat;
        return m;
      });
    } else if (mat) {
      if (mat.name === 'bike_primary') {
        mesh.material = primaryMat;
      } else if (mat.name === 'bike_accent') {
        mesh.material = accentMat;
      }
    }
  });

  clone.userData.primaryMat = primaryMat;
  clone.userData.accentMat = accentMat;

  return clone;
}
