import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';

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
  police: HqInstancedMeshSpec;
  crate: HqInstancedMeshSpec;
  crystal: HqInstancedMeshSpec;
  // Real CC0 Rigged Stylized Human Character & Thermal Delivery Pod
  characterHumanScene: THREE.Group;
  deliveryBoxScene: THREE.Group;
  // Real CC0 + Blender AO-Baked Landmark Buildings
  gasStationScene: THREE.Group;
  dinerScene: THREE.Group;
  lapArchScene: THREE.Group;
  // Player-Built Architectural Modules (CC0 + AO-Baked)
  archBlockGeo: THREE.BufferGeometry;
  archPillar: HqInstancedMeshSpec;
  archFoliage: HqInstancedMeshSpec;
  archGlass: HqInstancedMeshSpec;
  archNeon: HqInstancedMeshSpec;
  archComputer: HqInstancedMeshSpec;
}

export interface HqCharacterPalette {
  jacket: number;
  accent: number;
  trim: number;
  helmet: number;
  visor: number;
  pants: number;
  boots: number;
}

export interface HqCharacterMatSet {
  jacket: THREE.MeshStandardMaterial;
  accent: THREE.MeshStandardMaterial;
  trim: THREE.MeshStandardMaterial;
  hair: THREE.MeshStandardMaterial;
  skin: THREE.MeshStandardMaterial;
  pants: THREE.MeshStandardMaterial;
  boots: THREE.MeshStandardMaterial;
  all: THREE.MeshStandardMaterial[];
}

export interface HqHumanRig {
  root: THREE.Group;
  model: THREE.Group;
  mats: HqCharacterMatSet;
  bones: Record<string, THREE.Bone>;
  restQuats: Record<string, THREE.Quaternion>;
  restHipsY: number;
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
    const boost = Math.min(1.4, std.emissiveIntensity * emissiveBakeBoost);
    out.r = Math.min(1.4, out.r + std.emissive.r * boost);
    out.g = Math.min(1.4, out.g + std.emissive.g * boost);
    out.b = Math.min(1.4, out.b + std.emissive.b * boost);
  }
}

/**
 * Flattens an AO-baked CC0 GLB scene into a single vertex-colored BufferGeometry + shared
 * MeshStandardMaterial so InstancedMesh renders in 1 draw call while PRESERVING Blender's
 * BVH-raytraced hemisphere Ambient Occlusion baked in COLOR_0!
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

    const clean = new THREE.BufferGeometry();
    clean.setAttribute('position', posAttr.clone());
    clean.setAttribute('normal', normAttr.clone());

    const vCount = posAttr.count;
    const colors = new Float32Array(vCount * 3);
    const existingColor = baked.getAttribute('color');

    if (existingColor && existingColor.count === vCount) {
      // Preserve Blender's BVH-raytraced Ambient Occlusion & material vertex colors!
      for (let i = 0; i < vCount; i++) {
        const ci = i * 3;
        colors[ci] = existingColor.getX(i);
        colors[ci + 1] = existingColor.getY(i);
        colors[ci + 2] = existingColor.getZ(i);
      }
    } else {
      readMaterialColor(mesh.material, emissiveBoost, tmpColor);
      for (let i = 0; i < vCount; i++) {
        const ci = i * 3;
        colors[ci] = tmpColor.r;
        colors[ci + 1] = tmpColor.g;
        colors[ci + 2] = tmpColor.b;
      }
    }
    clean.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    parts.push(clean);
    baked.dispose();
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
    emissive:
      profile.emissiveHex !== undefined
        ? new THREE.Color(profile.emissiveHex)
        : new THREE.Color(0x000000),
    emissiveIntensity: profile.emissiveIntensity ?? 0,
  });

  return { geometry: merged, material };
}

function extractUvGeometry(root: THREE.Group): THREE.BufferGeometry {
  root.updateMatrixWorld(true);
  let out: THREE.BufferGeometry | null = null;
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry || out) return;
    const baked = mesh.geometry.clone();
    baked.applyMatrix4(mesh.matrixWorld);
    if (!baked.getAttribute('normal')) baked.computeVertexNormals();
    baked.computeBoundingBox();
    baked.computeBoundingSphere();
    out = baked;
    mesh.geometry.dispose();
    if (Array.isArray(mesh.material)) {
      for (const m of mesh.material) m.dispose();
    } else if (mesh.material) {
      mesh.material.dispose();
    }
  });
  return out ?? new THREE.BoxGeometry(1, 1, 1);
}

function prepareSuperbikeMaster(scene: THREE.Group): THREE.Group {
  scene.updateMatrixWorld(true);
  scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      if (!m) continue;
      m.userData.hqShared = true;
      const std = m as THREE.MeshStandardMaterial;
      if (std.isMeshStandardMaterial) {
        if (std.name === 'bike_chrome') {
          std.metalness = 0.85;
          std.roughness = 0.24;
          std.envMapIntensity = 1.1;
        } else if (std.name === 'bike_tire') {
          std.metalness = 0.0;
          std.roughness = 0.88;
          std.envMapIntensity = 0.45;
        } else if (std.name === 'bike_carbon') {
          std.metalness = 0.16;
          std.roughness = 0.56;
          std.envMapIntensity = 0.7;
        } else {
          std.envMapIntensity = 0.9;
        }
      }
    }
  });
  return scene;
}

function prepareAoBuildingMaster(scene: THREE.Group, roughness = 0.74, metalness = 0.08): THREE.Group {
  scene.updateMatrixWorld(true);
  scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const hasVC = Boolean(mesh.geometry?.getAttribute('color'));
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      if (!m) continue;
      m.userData.hqShared = true;
      const std = m as THREE.MeshStandardMaterial;
      if (std.isMeshStandardMaterial) {
        if (hasVC) {
          std.vertexColors = true;
          std.color.setHex(0xffffff);
        }
        std.roughness = roughness;
        std.metalness = metalness;
        std.envMapIntensity = 0.72;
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
 * Asynchronously loads all 19 CC0 + Blender BVH-AO PBR GLB models once.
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
    loadGlbScene(loader, 'police.glb'),
    loadGlbScene(loader, 'crate.glb'),
    loadGlbScene(loader, 'crystal.glb'),
    loadGlbScene(loader, 'character_human.glb'),
    loadGlbScene(loader, 'delivery_box.glb'),
    loadGlbScene(loader, 'gas_station.glb'),
    loadGlbScene(loader, 'diner.glb'),
    loadGlbScene(loader, 'lap_arch.glb'),
    loadGlbScene(loader, 'arch_block.glb'),
    loadGlbScene(loader, 'arch_pillar.glb'),
    loadGlbScene(loader, 'arch_foliage.glb'),
    loadGlbScene(loader, 'arch_glass.glb'),
    loadGlbScene(loader, 'arch_neon.glb'),
    loadGlbScene(loader, 'arch_computer.glb'),
  ])
    .then(
      ([
        superbikeRaw,
        pineRaw,
        palmRaw,
        boulderRaw,
        sedanRaw,
        truckRaw,
        policeRaw,
        crateRaw,
        crystalRaw,
        characterHumanRaw,
        deliveryBoxRaw,
        gasStationRaw,
        dinerRaw,
        lapArchRaw,
        archBlockRaw,
        archPillarRaw,
        archFoliageRaw,
        archGlassRaw,
        archNeonRaw,
        archComputerRaw,
      ]) => {
        const archGlassSpec = extractInstancedSpec(archGlassRaw, {
          metalness: 0.25,
          roughness: 0.16,
          envMapIntensity: 1.15,
          emissiveBakeBoost: 0.08,
        });
        archGlassSpec.material.transparent = true;
        archGlassSpec.material.opacity = 0.82;

        // Ensure human character master has smooth shadow settings
        characterHumanRaw.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (!mesh.isMesh) return;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          mesh.frustumCulled = false;
        });

        const bank: HqAssetBank = {
          superbikeScene: prepareSuperbikeMaster(superbikeRaw),
          pine: extractInstancedSpec(pineRaw, {
            metalness: 0.0,
            roughness: 0.84,
            envMapIntensity: 0.42,
            emissiveBakeBoost: 0,
          }),
          palm: extractInstancedSpec(palmRaw, {
            metalness: 0.0,
            roughness: 0.80,
            envMapIntensity: 0.45,
            emissiveBakeBoost: 0,
          }),
          boulder: extractInstancedSpec(boulderRaw, {
            metalness: 0.0,
            roughness: 0.92,
            envMapIntensity: 0.35,
            emissiveBakeBoost: 0,
          }),
          sedan: extractInstancedSpec(sedanRaw, {
            metalness: 0.28,
            roughness: 0.38,
            envMapIntensity: 0.92,
            emissiveBakeBoost: 0.18,
          }),
          truck: extractInstancedSpec(truckRaw, {
            metalness: 0.16,
            roughness: 0.56,
            envMapIntensity: 0.72,
            emissiveBakeBoost: 0.15,
          }),
          police: extractInstancedSpec(policeRaw, {
            metalness: 0.28,
            roughness: 0.36,
            envMapIntensity: 0.95,
            emissiveBakeBoost: 0.28,
          }),
          crate: extractInstancedSpec(crateRaw, {
            metalness: 0.35,
            roughness: 0.42,
            envMapIntensity: 0.85,
            emissiveHex: 0x301e08,
            emissiveIntensity: 0.22,
            emissiveBakeBoost: 0.25,
          }),
          crystal: extractInstancedSpec(crystalRaw, {
            metalness: 0.12,
            roughness: 0.22,
            envMapIntensity: 1.05,
            emissiveHex: 0x162430,
            emissiveIntensity: 0.32,
            emissiveBakeBoost: 0.2,
          }),
          characterHumanScene: characterHumanRaw,
          deliveryBoxScene: prepareAoBuildingMaster(deliveryBoxRaw, 0.48, 0.12),
          gasStationScene: prepareAoBuildingMaster(gasStationRaw, 0.68, 0.12),
          dinerScene: prepareAoBuildingMaster(dinerRaw, 0.78, 0.04),
          lapArchScene: prepareAoBuildingMaster(lapArchRaw, 0.48, 0.36),
          archBlockGeo: extractUvGeometry(archBlockRaw),
          archPillar: extractInstancedSpec(archPillarRaw, {
            metalness: 0.04,
            roughness: 0.78,
            envMapIntensity: 0.55,
            emissiveBakeBoost: 0,
          }),
          archFoliage: extractInstancedSpec(archFoliageRaw, {
            metalness: 0.0,
            roughness: 0.82,
            envMapIntensity: 0.45,
            emissiveBakeBoost: 0,
          }),
          archGlass: archGlassSpec,
          archNeon: extractInstancedSpec(archNeonRaw, {
            metalness: 0.22,
            roughness: 0.32,
            envMapIntensity: 0.9,
            emissiveHex: 0x4a3512,
            emissiveIntensity: 0.45,
            emissiveBakeBoost: 0.35,
          }),
          archComputer: extractInstancedSpec(archComputerRaw, {
            metalness: 0.35,
            roughness: 0.40,
            envMapIntensity: 0.92,
            emissiveHex: 0x0a2b28,
            emissiveIntensity: 0.28,
            emissiveBakeBoost: 0.3,
          }),
        };

        _cachedBank = bank;
        return bank;
      }
    )
    .catch((err) => {
      _loadPromise = null;
      throw err;
    });

  return _loadPromise;
}

/**
 * Desaturates harsh arcade primary colors slightly in HQ Art-of-Rally mode so vehicles & outfits
 * sit naturally in warm golden-hour coastal cinema lighting instead of neon plastic.
 */
function filmicToneHex(hex: number, satScale = 0.76, lumClampMax = 0.78): THREE.Color {
  const c = new THREE.Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  c.setHSL(hsl.h, Math.min(0.72, hsl.s * satScale), Math.max(0.14, Math.min(lumClampMax, hsl.l * 0.94)));
  return c;
}

/**
 * Clones Kenney's sculpted motorcycle sharing GPU BufferGeometries while creating per-bike
 * satin-metallic automotive lacquer materials and exposing front fork + wheel nodes for animation.
 */
export function cloneHqSuperbike(
  bank: HqAssetBank,
  primaryHex: number,
  accentHex: number
): THREE.Group {
  const clone = bank.superbikeScene.clone(true);

  const primaryMat = new THREE.MeshStandardMaterial({
    name: 'bike_primary',
    color: filmicToneHex(primaryHex, 0.82, 0.74),
    metalness: 0.46,
    roughness: 0.30,
    envMapIntensity: 1.05,
  });
  primaryMat.userData.hqOwned = true;

  const accentMat = new THREE.MeshStandardMaterial({
    name: 'bike_accent',
    color: filmicToneHex(accentHex, 0.78, 0.72),
    metalness: 0.32,
    roughness: 0.36,
    envMapIntensity: 0.9,
  });
  accentMat.userData.hqOwned = true;

  let forkNode: THREE.Object3D | null = null;
  let frontWheelNode: THREE.Object3D | null = null;
  let rearWheelNode: THREE.Object3D | null = null;

  clone.traverse((obj) => {
    const nl = obj.name.toLowerCase();
    if (nl.includes('fork')) forkNode = obj;
    else if (nl.includes('wheel-front') || nl.includes('wheel_front')) frontWheelNode = obj;
    else if (nl.includes('wheel-back') || nl.includes('wheel_back')) rearWheelNode = obj;

    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const mat = mesh.material;
    if (Array.isArray(mat)) {
      mesh.material = mat.map((m) =>
        m.name === 'bike_primary' ? primaryMat : m.name === 'bike_accent' ? accentMat : m
      );
    } else if (mat) {
      if (mat.name === 'bike_primary') mesh.material = primaryMat;
      else if (mat.name === 'bike_accent') mesh.material = accentMat;
    }
  });

  clone.userData.primaryMat = primaryMat;
  clone.userData.accentMat = accentMat;
  clone.userData.forkNode = forkNode;
  clone.userData.frontWheelNode = frontWheelNode;
  clone.userData.rearWheelNode = rearWheelNode;

  return clone;
}

export function createHqCharacterMaterials(p: HqCharacterPalette): HqCharacterMatSet {
  const jacket = new THREE.MeshStandardMaterial({
    name: 'char_jacket',
    color: filmicToneHex(p.jacket, 0.76, 0.72),
    metalness: 0.04,
    roughness: 0.74,
    envMapIntensity: 0.55,
  });
  const accent = new THREE.MeshStandardMaterial({
    name: 'char_accent',
    color: new THREE.Color(0xf0ece4),
    metalness: 0.04,
    roughness: 0.68,
    envMapIntensity: 0.55,
  });
  const trim = new THREE.MeshStandardMaterial({
    name: 'char_trim',
    color: new THREE.Color(0x1e1c1a),
    metalness: 0.02,
    roughness: 0.62,
    envMapIntensity: 0.45,
  });
  const hair = new THREE.MeshStandardMaterial({
    name: 'char_hair',
    color: new THREE.Color(0x36271d),
    metalness: 0.02,
    roughness: 0.78,
    envMapIntensity: 0.42,
  });
  const skin = new THREE.MeshStandardMaterial({
    name: 'char_skin',
    color: new THREE.Color(0xe6ba98),
    metalness: 0.0,
    roughness: 0.76,
    envMapIntensity: 0.45,
  });
  const pants = new THREE.MeshStandardMaterial({
    name: 'char_pants',
    color: filmicToneHex(p.pants, 0.65, 0.52),
    metalness: 0.02,
    roughness: 0.82,
    envMapIntensity: 0.45,
  });
  const boots = new THREE.MeshStandardMaterial({
    name: 'char_boots',
    color: filmicToneHex(p.boots, 0.55, 0.35),
    metalness: 0.08,
    roughness: 0.62,
    envMapIntensity: 0.55,
  });
  const all = [jacket, accent, trim, hair, skin, pants, boots];
  for (const m of all) m.userData.hqOwned = true;
  return { jacket, accent, trim, hair, skin, pants, boots, all };
}

export function updateHqCharacterMaterials(mats: HqCharacterMatSet, p: HqCharacterPalette): void {
  mats.jacket.color.copy(filmicToneHex(p.jacket, 0.76, 0.72));
  mats.pants.color.copy(filmicToneHex(p.pants, 0.65, 0.52));
  mats.boots.color.copy(filmicToneHex(p.boots, 0.55, 0.35));
}

/**
 * Clones Quaternius's real rigged human character (`character_human.glb`) with independent Skeleton,
 * matte-satin filmic materials, and saved rest-pose quaternions for smooth riding & walking animation!
 */
export function cloneHqHumanCharacter(
  bank: HqAssetBank,
  palette: HqCharacterPalette
): HqHumanRig {
  const root = new THREE.Group();
  const model = cloneSkinned(bank.characterHumanScene) as THREE.Group;
  // Quaternius Casual faces +Z in its own local space -> rotate Y by PI so it faces -Z (FORWARD!)
  model.rotation.y = Math.PI;
  root.add(model);

  const mats = createHqCharacterMaterials(palette);
  const bones: Record<string, THREE.Bone> = {};
  const restQuats: Record<string, THREE.Quaternion> = {};

  const mapMat = (m: THREE.Material): THREE.Material => {
    switch (m.name) {
      case 'char_jacket':
        return mats.jacket;
      case 'char_pants':
        return mats.pants;
      case 'char_boots':
        return mats.boots;
      case 'char_accent':
        return mats.accent;
      case 'char_hair':
        return mats.hair;
      case 'char_skin':
        return mats.skin;
      case 'char_trim':
        return mats.trim;
      default:
        return m;
    }
  };

  model.traverse((obj) => {
    if ((obj as THREE.Bone).isBone) {
      const b = obj as THREE.Bone;
      const key = b.name.replace(/[^a-z0-9]/gi, '').toLowerCase();
      bones[key] = b;
      restQuats[key] = b.quaternion.clone();
    }
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map(mapMat);
    } else if (mesh.material) {
      mesh.material = mapMat(mesh.material);
    }
  });

  const restHipsY = bones['hips'] ? bones['hips'].position.y : 0;
  const rig: HqHumanRig = { root, model, mats, bones, restQuats, restHipsY };
  // Apply relaxed natural standing pose immediately so character never T-poses!
  poseHqHumanWalking(rig, 0, 0, 0);
  return rig;
}

const _tmpAxis = new THREE.Vector3();
const _tmpDeltaQ = new THREE.Quaternion();
const _tmpEuler = new THREE.Euler();

function applyBoneEulerDelta(
  rig: HqHumanRig,
  name: string,
  rx: number,
  ry: number,
  rz: number
): void {
  const key = name.replace(/[^a-z0-9]/gi, '').toLowerCase();
  const b = rig.bones[key];
  const rq = rig.restQuats[key];
  if (!b || !rq) return;
  _tmpEuler.set(rx, ry, rz, 'XYZ');
  _tmpDeltaQ.setFromEuler(_tmpEuler);
  b.quaternion.copy(rq).multiply(_tmpDeltaQ);
}

/**
 * Poses the real rigged stylized human naturally onto the Kenney motorcycle saddle:
 * athletic forward torso lean, bent knees gripping tank/pegs, arms reaching smoothly to handlebars,
 * plus natural melee swing / kick animations on real shoulder/elbow/hip bones!
 */
export function poseHqHumanRiding(
  rig: HqHumanRig,
  speedTuck: number,
  weapon: number,
  attackSide: 0 | 1 | 2,
  attackPhase: number
): void {
  const tuck = Math.max(0, Math.min(1, speedTuck));

  // Torso leans forward naturally over fuel tank, head tilts up slightly to watch the road
  applyBoneEulerDelta(rig, 'Torso', 0.34 + tuck * 0.24, 0, 0);
  applyBoneEulerDelta(rig, 'Chest', 0.16 + tuck * 0.14, 0, 0);
  applyBoneEulerDelta(rig, 'Head', -(0.38 + tuck * 0.26), 0, 0);

  // Legs seated straddling bike: thighs angled forward & slightly out, knees bent back onto pegs
  let legSwingL = 0;
  let legSwingR = 0;
  let armAttackL = 0;
  let armAttackR = 0;

  if (attackSide !== 0 && attackPhase > 0) {
    const sw =
      attackPhase < 0.25
        ? -attackPhase * 4.0 * 0.5
        : attackPhase < 0.65
          ? -0.5 + ((attackPhase - 0.25) / 0.4) * 1.9
          : 1.4 * (1 - (attackPhase - 0.65) / 0.35);
    if (attackSide === 1) {
      armAttackL = sw;
      if (weapon === 0) legSwingL = Math.max(0, sw);
    } else if (attackSide === 2) {
      armAttackR = sw;
      if (weapon === 0) legSwingR = Math.max(0, sw);
    }
  }

  // Left & Right legs straddling the saddle
  applyBoneEulerDelta(rig, 'UpperLeg.L', -0.28 - legSwingL * 0.55, 0, -0.78);
  applyBoneEulerDelta(rig, 'LowerLeg.L', 1.28 - legSwingL * 0.65, 0, 0);
  applyBoneEulerDelta(rig, 'UpperLeg.R', 0.28 + legSwingR * 0.55, 0, 0.78);
  applyBoneEulerDelta(rig, 'LowerLeg.R', 1.28 - legSwingR * 0.65, 0, 0);

  // Left & Right arms lowered cleanly from T-pose and reaching forward onto the handlebars!
  applyBoneEulerDelta(
    rig,
    'UpperArm.L',
    -0.98 - armAttackL * 0.28,
    0.16,
    0.72 - armAttackL * 0.75
  );
  applyBoneEulerDelta(rig, 'LowerArm.L', 0, 0, 0.26 - Math.abs(armAttackL) * 0.18);

  applyBoneEulerDelta(
    rig,
    'UpperArm.R',
    -0.98 - armAttackR * 0.28,
    -0.16,
    0.72 - armAttackR * 0.75
  );
  applyBoneEulerDelta(rig, 'LowerArm.R', 0, 0, 0.26 - Math.abs(armAttackR) * 0.18);
}

/**
 * Poses & animates the real rigged stylized human standing / walking / sprinting / building on foot.
 */
export function poseHqHumanWalking(
  rig: HqHumanRig,
  walkPhase: number,
  moveSpeed: number,
  swingTimer: number
): void {
  const moveBlend = Math.min(1, moveSpeed / 4.2);
  const stride = Math.sin(walkPhase) * 0.62 * moveBlend;
  const kneeL = Math.max(0, -Math.cos(walkPhase)) * 0.68 * moveBlend;
  const kneeR = Math.max(0, Math.cos(walkPhase)) * 0.68 * moveBlend;
  const punch = swingTimer > 0 ? Math.sin((Math.min(0.24, swingTimer) / 0.24) * Math.PI) : 0;

  // Subtle torso lean & natural counter-twist while walking
  applyBoneEulerDelta(rig, 'Torso', 0.04 + moveBlend * 0.08, stride * 0.14, 0);
  applyBoneEulerDelta(rig, 'Chest', 0.02, stride * 0.1, 0);
  applyBoneEulerDelta(rig, 'Head', -0.04, -stride * 0.12, 0);

  // Natural relaxed arms hanging down from T-pose + smooth walking swing + right-hand build punch
  applyBoneEulerDelta(rig, 'UpperArm.L', -1.28, 0, -stride * 0.65);
  applyBoneEulerDelta(rig, 'LowerArm.L', 0, 0, 0.18 + Math.max(0, -stride) * 0.45);

  applyBoneEulerDelta(
    rig,
    'UpperArm.R',
    -1.24 + punch * 0.65,
    0,
    -stride * 0.65 - 0.18 - punch * 0.95
  );
  applyBoneEulerDelta(rig, 'LowerArm.R', 0, 0, -0.24 - Math.max(0, stride) * 0.4 - punch * 0.45);

  // Natural striding thighs + bending knees
  applyBoneEulerDelta(rig, 'UpperLeg.L', 0, 0, -stride);
  applyBoneEulerDelta(rig, 'LowerLeg.L', kneeL, 0, 0);

  applyBoneEulerDelta(rig, 'UpperLeg.R', 0, 0, -stride);
  applyBoneEulerDelta(rig, 'LowerLeg.R', kneeR, 0, 0);

  // Subtle vertical hip bounce
  const hips = rig.bones['hips'];
  if (hips) {
    hips.position.y = rig.restHipsY + Math.abs(Math.sin(walkPhase)) * 0.045 * moveBlend;
  }
  void _tmpAxis;
}

export function cloneHqDeliveryBox(
  bank: HqAssetBank,
  bodyHex: number,
  accentHex: number
): { group: THREE.Group; bodyMat: THREE.MeshStandardMaterial; accentMat: THREE.MeshStandardMaterial } {
  const group = bank.deliveryBoxScene.clone(true);
  const bodyMat = new THREE.MeshStandardMaterial({
    name: 'deliv_body',
    color: filmicToneHex(bodyHex, 0.78, 0.72),
    metalness: 0.12,
    roughness: 0.44,
    envMapIntensity: 0.85,
  });
  bodyMat.userData.hqOwned = true;
  const accentMat = new THREE.MeshStandardMaterial({
    name: 'deliv_accent',
    color: filmicToneHex(accentHex, 0.7, 0.82),
    metalness: 0.1,
    roughness: 0.4,
    envMapIntensity: 0.8,
  });
  accentMat.userData.hqOwned = true;
  group.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const swap = (m: THREE.Material) =>
      m.name === 'deliv_body' ? bodyMat : m.name === 'deliv_accent' ? accentMat : m;
    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map(swap);
    } else if (mesh.material) {
      mesh.material = swap(mesh.material);
    }
  });
  return { group, bodyMat, accentMat };
}
