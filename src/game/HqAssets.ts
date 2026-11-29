import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import {
  convertMaterialToZeldaToon,
  convertSceneMaterialsToZeldaToon,
  createZeldaToonMaterial,
} from './ZeldaToon';

export type HqAnimalKind = 'cow' | 'sheep' | 'dog' | 'boar' | 'goose';

export interface HqInstancedMeshSpec {
  geometry: THREE.BufferGeometry;
  material: THREE.MeshToonMaterial;
}

export interface HqAssetBank {
  superbikeScene: THREE.Group;
  deliveryMeituanScene: THREE.Group | null;
  deliveryElemeScene: THREE.Group | null;
  weaponFistScene: THREE.Group | null;
  weaponBatScene: THREE.Group | null;
  weaponChainScene: THREE.Group | null;
  pine: HqInstancedMeshSpec;
  palm: HqInstancedMeshSpec;
  boulder: HqInstancedMeshSpec;
  sedan: HqInstancedMeshSpec;
  raceCar: HqInstancedMeshSpec;
  truck: HqInstancedMeshSpec;
  police: HqInstancedMeshSpec;
  crate: HqInstancedMeshSpec;
  crystal: HqInstancedMeshSpec;
  // 5 Distinct Zelda Cel-Shaded Sculpted Animals
  animals: Record<HqAnimalKind, HqInstancedMeshSpec>;
  // 9 Unique Sculpted Rigged 3D Avatars (avatar_0.glb .. avatar_8.glb) + Fallback Human & Delivery Pod
  avatarScenes: THREE.Group[];
  characterHumanScene: THREE.Group;
  deliveryBoxScene: THREE.Group;
  // Real CC0 + Blender AO-Baked Landmark Buildings (Zelda Toon Shaded)
  gasStationScene: THREE.Group;
  dinerScene: THREE.Group;
  lapArchScene: THREE.Group;
  // Player-Built Architectural Modules (CC0 + AO-Baked, Zelda Toon Shaded)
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
  jacket: THREE.MeshToonMaterial;
  accent: THREE.MeshToonMaterial;
  trim: THREE.MeshToonMaterial;
  hair: THREE.MeshToonMaterial;
  skin: THREE.MeshToonMaterial;
  pants: THREE.MeshToonMaterial;
  boots: THREE.MeshToonMaterial;
  all: THREE.MeshToonMaterial[];
  preserveModelColors?: boolean;
}

export interface HqWeaponSlots {
  leftFist: THREE.Object3D | null;
  rightFist: THREE.Object3D | null;
  leftBat: THREE.Object3D | null;
  rightBat: THREE.Object3D | null;
  leftChain: THREE.Object3D | null;
  rightChain: THREE.Object3D | null;
}

export interface HqHumanRig {
  root: THREE.Group;
  model: THREE.Group;
  mats: HqCharacterMatSet;
  bones: Record<string, THREE.Bone>;
  restQuats: Record<string, THREE.Quaternion>;
  restHipsY: number;
  avatarIdx: number;
  preserveModelColors: boolean;
  weapons: HqWeaponSlots;
  gripMorphMeshes: THREE.Mesh[];
}

interface InstancedToonProfile {
  rimColor?: number;
  rimStrength?: number;
  rimPower?: number;
  shadowTint?: number;
  shadowTintStrength?: number;
  emissiveHex?: number;
  emissiveIntensity?: number;
  emissiveBakeBoost?: number;
  transparent?: boolean;
  opacity?: number;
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

function loadOptionalGlbScene(loader: GLTFLoader, filename: string): Promise<THREE.Group | null> {
  return loadGlbScene(loader, filename).catch(() => null);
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

function createFallbackAnimalSpec(colorHex: number, w: number, h: number, d: number): HqInstancedMeshSpec {
  const geo = new THREE.BoxGeometry(w, h, d);
  geo.translate(0, h * 0.5, 0);
  const posAttr = geo.getAttribute('position');
  const colors = new Float32Array(posAttr.count * 3);
  const c = new THREE.Color(colorHex);
  for (let i = 0; i < posAttr.count; i++) {
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return {
    geometry: geo,
    material: createZeldaToonMaterial({
      color: 0xffffff,
      vertexColors: true,
      rimColor: 0xfff4cc,
      rimStrength: 0.4,
      rimPower: 2.4,
      shadowTint: 0x7b9ce0,
    }),
  };
}

/**
 * Flattens an AO-baked CC0 GLB scene into a single vertex-colored BufferGeometry + shared
 * Zelda: Breath of the Wild MeshToonMaterial so InstancedMesh renders in 1 draw call while
 * PRESERVING Blender's BVH-raytraced hemisphere Ambient Occlusion baked in COLOR_0!
 */
function extractInstancedSpec(
  root: THREE.Group,
  profile: InstancedToonProfile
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

  const material = createZeldaToonMaterial({
    color: 0xffffff,
    vertexColors: true,
    transparent: profile.transparent ?? false,
    opacity: profile.opacity ?? 1.0,
    emissive: profile.emissiveHex !== undefined ? profile.emissiveHex : 0x000000,
    emissiveIntensity: profile.emissiveIntensity ?? 0,
    rimColor: profile.rimColor ?? 0xfff4d2,
    rimStrength: profile.rimStrength ?? 0.34,
    rimPower: profile.rimPower ?? 2.6,
    shadowTint: profile.shadowTint ?? 0x7a9ee6,
    shadowTintStrength: profile.shadowTintStrength ?? 0.46,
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

    const convertBikeMat = (m: THREE.Material): THREE.Material => {
      if (!m) return m;
      const std = m as THREE.MeshStandardMaterial;
      const name = m.name || '';
      const hasVC = Boolean(mesh.geometry?.getAttribute('color')) && name === '';
      let rimColor = 0xfff5d4;
      let rimStrength = 0.36;
      let rimPower = 2.5;
      let emissive = std.emissive ? std.emissive.clone() : new THREE.Color(0x000000);
      let emissiveIntensity = std.emissiveIntensity ?? 0;

      if (name === 'bike_chrome') {
        rimColor = 0xffffff;
        rimStrength = 0.62;
        rimPower = 1.9;
      } else if (name === 'bike_tire') {
        rimColor = 0xdbe8ff;
        rimStrength = 0.16;
        rimPower = 3.2;
      } else if (name === 'bike_carbon') {
        rimColor = 0xffeec2;
        rimStrength = 0.28;
        rimPower = 2.8;
      } else if (name === 'bike_headlight') {
        emissive = new THREE.Color(0xfff4c2);
        emissiveIntensity = Math.max(0.85, emissiveIntensity);
        rimStrength = 0.15;
      } else if (name === 'bike_taillight') {
        emissive = new THREE.Color(0xff3355);
        emissiveIntensity = Math.max(0.75, emissiveIntensity);
        rimStrength = 0.15;
      }

      const toon = createZeldaToonMaterial({
        name: name || undefined,
        color: hasVC ? 0xffffff : std.color ? std.color.clone() : 0xffffff,
        map: std.map ?? null,
        vertexColors: hasVC,
        transparent: m.transparent,
        opacity: m.opacity,
        side: m.side,
        emissive,
        emissiveIntensity,
        rimColor,
        rimStrength,
        rimPower,
        shadowTint: 0x7596dc,
      });
      toon.userData.hqShared = true;
      m.dispose();
      return toon;
    };

    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map(convertBikeMat);
    } else if (mesh.material) {
      mesh.material = convertBikeMat(mesh.material);
    }
  });
  return scene;
}

function prepareAoBuildingMaster(
  scene: THREE.Group,
  rimStrength = 0.28,
  rimColor = 0xfff5d6
): THREE.Group {
  scene.updateMatrixWorld(true);
  const oldMats = new Set<THREE.Material>();
  scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      if (m) oldMats.add(m);
    }
  });

  convertSceneMaterialsToZeldaToon(scene, {
    rimColor,
    rimStrength,
    rimPower: 2.8,
    shadowTint: 0x799be0,
    preserveVertexColors: true,
    markShared: true,
  });

  for (const m of oldMats) m.dispose();
  return scene;
}

function prepareRiggedAvatarMaster(scene: THREE.Group): THREE.Group {
  scene.updateMatrixWorld(true);
  scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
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
 * Asynchronously loads all CC0 + Blender BVH-AO Zelda cel-shaded GLB models once,
 * including all 9 unique sculpted rigged avatars (avatar_0..8.glb), 5 sculpted animals,
 * and sleek race car with graceful fallbacks.
 */
export function loadHqAssetBank(): Promise<HqAssetBank> {
  if (_cachedBank) return Promise.resolve(_cachedBank);
  if (_loadPromise) return _loadPromise;

  const loader = new GLTFLoader();

  const corePromise = Promise.all([
    loadGlbScene(loader, 'superbike.glb'),
    loadGlbScene(loader, 'pine_tree.glb'),
    loadGlbScene(loader, 'palm_tree.glb'),
    loadGlbScene(loader, 'boulder.glb'),
    loadGlbScene(loader, 'sedan.glb'),
    loadGlbScene(loader, 'truck.glb'),
    loadGlbScene(loader, 'police.glb'),
    loadGlbScene(loader, 'crate.glb'),
    loadGlbScene(loader, 'crystal.glb'),
    loadOptionalGlbScene(loader, 'character_human.glb'),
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
  ]);

  const avatarPromises = Promise.all(
    Array.from({ length: 9 }, (_, i) => loadOptionalGlbScene(loader, `avatar_${i}.glb`))
  );

  const extraPromise = Promise.all([
    loadOptionalGlbScene(loader, 'race_car.glb'),
    loadOptionalGlbScene(loader, 'animal_cow.glb'),
    loadOptionalGlbScene(loader, 'animal_sheep.glb'),
    loadOptionalGlbScene(loader, 'animal_dog.glb'),
    loadOptionalGlbScene(loader, 'animal_boar.glb'),
    loadOptionalGlbScene(loader, 'animal_goose.glb'),
    loadOptionalGlbScene(loader, 'delivery_meituan.glb'),
    loadOptionalGlbScene(loader, 'delivery_eleme.glb'),
    loadOptionalGlbScene(loader, 'weapon_fist.glb'),
    loadOptionalGlbScene(loader, 'weapon_bat.glb'),
    loadOptionalGlbScene(loader, 'weapon_chain.glb'),
  ]);

  _loadPromise = Promise.all([corePromise, avatarPromises, extraPromise])
    .then(
      ([
        [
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
        ],
        avatarRaws,
        [
          raceCarRaw,
          cowRaw,
          sheepRaw,
          dogRaw,
          boarRaw,
          gooseRaw,
          deliveryMeituanRaw,
          deliveryElemeRaw,
          weaponFistRaw,
          weaponBatRaw,
          weaponChainRaw,
        ],
      ]) => {
        const sedanSpec = extractInstancedSpec(sedanRaw, {
          rimColor: 0xfff7df,
          rimStrength: 0.36,
          rimPower: 2.5,
          shadowTint: 0x7694d8,
          emissiveBakeBoost: 0.2,
        });

        const raceCarSpec = raceCarRaw
          ? extractInstancedSpec(raceCarRaw, {
              rimColor: 0xfff7e2,
              rimStrength: 0.42,
              rimPower: 2.35,
              shadowTint: 0x7092de,
              emissiveBakeBoost: 0.24,
            })
          : sedanSpec;

        const animalProfile: InstancedToonProfile = {
          rimColor: 0xfff4cc,
          rimStrength: 0.42,
          rimPower: 2.35,
          shadowTint: 0x7d9de0,
          emissiveBakeBoost: 0.05,
        };

        const animals: Record<HqAnimalKind, HqInstancedMeshSpec> = {
          cow: cowRaw
            ? extractInstancedSpec(cowRaw, animalProfile)
            : createFallbackAnimalSpec(0xf4f1ea, 1.9, 1.25, 0.85),
          sheep: sheepRaw
            ? extractInstancedSpec(sheepRaw, animalProfile)
            : createFallbackAnimalSpec(0xf7f2e4, 1.2, 0.95, 0.65),
          dog: dogRaw
            ? extractInstancedSpec(dogRaw, animalProfile)
            : createFallbackAnimalSpec(0xe08e45, 1.05, 0.72, 0.48),
          boar: boarRaw
            ? extractInstancedSpec(boarRaw, animalProfile)
            : createFallbackAnimalSpec(0x5c4338, 1.38, 0.88, 0.68),
          goose: gooseRaw
            ? extractInstancedSpec(gooseRaw, animalProfile)
            : createFallbackAnimalSpec(0xffffff, 0.88, 0.82, 0.42),
        };

        const preparedFallbackChar = characterHumanRaw
          ? prepareRiggedAvatarMaster(characterHumanRaw)
          : avatarRaws.find((a): a is THREE.Group => a !== null)
            ? prepareRiggedAvatarMaster(avatarRaws.find((a): a is THREE.Group => a !== null)!)
            : new THREE.Group();

        const avatarScenes: THREE.Group[] = avatarRaws.map((raw) =>
          raw ? prepareRiggedAvatarMaster(raw) : preparedFallbackChar
        );
        const characterHumanScene = characterHumanRaw ? preparedFallbackChar : avatarScenes[2];

        const archGlassSpec = extractInstancedSpec(archGlassRaw, {
          rimColor: 0xe6fbff,
          rimStrength: 0.44,
          rimPower: 2.1,
          shadowTint: 0x7ab4e8,
          emissiveBakeBoost: 0.1,
          transparent: true,
          opacity: 0.78,
        });

        const bank: HqAssetBank = {
          superbikeScene: prepareSuperbikeMaster(superbikeRaw),
          deliveryMeituanScene: deliveryMeituanRaw ? prepareSuperbikeMaster(deliveryMeituanRaw) : null,
          deliveryElemeScene: deliveryElemeRaw ? prepareSuperbikeMaster(deliveryElemeRaw) : null,
          weaponFistScene: weaponFistRaw ? prepareSuperbikeMaster(weaponFistRaw) : null,
          weaponBatScene: weaponBatRaw ? prepareSuperbikeMaster(weaponBatRaw) : null,
          weaponChainScene: weaponChainRaw ? prepareSuperbikeMaster(weaponChainRaw) : null,
          pine: extractInstancedSpec(pineRaw, {
            rimColor: 0xfff3b8,
            rimStrength: 0.34,
            rimPower: 2.6,
            shadowTint: 0x6c96d8,
            emissiveBakeBoost: 0,
          }),
          palm: extractInstancedSpec(palmRaw, {
            rimColor: 0xfff4bd,
            rimStrength: 0.36,
            rimPower: 2.5,
            shadowTint: 0x6ea0db,
            emissiveBakeBoost: 0,
          }),
          boulder: extractInstancedSpec(boulderRaw, {
            rimColor: 0xfff6dc,
            rimStrength: 0.24,
            rimPower: 3.0,
            shadowTint: 0x7a9ad6,
            emissiveBakeBoost: 0,
          }),
          sedan: sedanSpec,
          raceCar: raceCarSpec,
          truck: extractInstancedSpec(truckRaw, {
            rimColor: 0xfff5d8,
            rimStrength: 0.32,
            rimPower: 2.7,
            shadowTint: 0x7896d6,
            emissiveBakeBoost: 0.16,
          }),
          police: extractInstancedSpec(policeRaw, {
            rimColor: 0xe8f4ff,
            rimStrength: 0.4,
            rimPower: 2.4,
            shadowTint: 0x6e8fd8,
            emissiveBakeBoost: 0.32,
          }),
          crate: extractInstancedSpec(crateRaw, {
            rimColor: 0x8ef9ff,
            rimStrength: 0.46,
            rimPower: 2.2,
            shadowTint: 0x6b90d6,
            emissiveHex: 0x2a1f0a,
            emissiveIntensity: 0.28,
            emissiveBakeBoost: 0.28,
          }),
          crystal: extractInstancedSpec(crystalRaw, {
            rimColor: 0x9cf7ff,
            rimStrength: 0.54,
            rimPower: 2.0,
            shadowTint: 0x62a0e0,
            emissiveHex: 0x163848,
            emissiveIntensity: 0.38,
            emissiveBakeBoost: 0.24,
          }),
          animals,
          avatarScenes,
          characterHumanScene,
          deliveryBoxScene: prepareAoBuildingMaster(deliveryBoxRaw, 0.32, 0xfff5d4),
          gasStationScene: prepareAoBuildingMaster(gasStationRaw, 0.26, 0xfff5d6),
          dinerScene: prepareAoBuildingMaster(dinerRaw, 0.28, 0xfff2cc),
          lapArchScene: prepareAoBuildingMaster(lapArchRaw, 0.32, 0xe8f8ff),
          archBlockGeo: extractUvGeometry(archBlockRaw),
          archPillar: extractInstancedSpec(archPillarRaw, {
            rimColor: 0xfff6dc,
            rimStrength: 0.24,
            rimPower: 3.0,
            shadowTint: 0x7998d6,
            emissiveBakeBoost: 0,
          }),
          archFoliage: extractInstancedSpec(archFoliageRaw, {
            rimColor: 0xfff5bd,
            rimStrength: 0.36,
            rimPower: 2.5,
            shadowTint: 0x6b98d8,
            emissiveBakeBoost: 0,
          }),
          archGlass: archGlassSpec,
          archNeon: extractInstancedSpec(archNeonRaw, {
            rimColor: 0xffe9a3,
            rimStrength: 0.44,
            rimPower: 2.2,
            shadowTint: 0x7292d6,
            emissiveHex: 0x523c14,
            emissiveIntensity: 0.55,
            emissiveBakeBoost: 0.38,
          }),
          archComputer: extractInstancedSpec(archComputerRaw, {
            rimColor: 0x7cf8ec,
            rimStrength: 0.42,
            rimPower: 2.2,
            shadowTint: 0x6890d8,
            emissiveHex: 0x0c3834,
            emissiveIntensity: 0.36,
            emissiveBakeBoost: 0.34,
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
 * Tunes colors into vibrant, luminous Zelda: Breath of the Wild cel-shaded hues
 * (vivid saturation with a gentle luminance ceiling so crisp cel highlights still pop!).
 */
function zeldaToneHex(hex: number, satScale = 1.04, lumClampMax = 0.84): THREE.Color {
  const c = new THREE.Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  c.setHSL(
    hsl.h,
    Math.min(0.92, hsl.s * satScale),
    Math.max(0.14, Math.min(lumClampMax, hsl.l * 0.98))
  );
  return c;
}

/**
 * Clones Kenney's sculpted motorcycle sharing GPU BufferGeometries while creating per-bike
 * vibrant Zelda cel-shaded primary/accent materials and exposing front fork + wheel nodes for animation.
 */
export function cloneHqSuperbike(
  bank: HqAssetBank,
  primaryHex: number,
  accentHex: number,
  deliveryRole: 'meituan' | 'eleme' | null = null
): THREE.Group {
  const dedicatedScene =
    deliveryRole === 'meituan'
      ? bank.deliveryMeituanScene
      : deliveryRole === 'eleme'
        ? bank.deliveryElemeScene
        : null;
  const isDedicatedDelivery = dedicatedScene !== null;
  const clone = (dedicatedScene ?? bank.superbikeScene).clone(true);

  const primaryMat = isDedicatedDelivery
    ? null
    : createZeldaToonMaterial({
        name: 'bike_primary',
        color: zeldaToneHex(primaryHex, 1.06, 0.82),
        rimColor: 0xfff6d8,
        rimStrength: 0.46,
        rimPower: 2.3,
        shadowTint: 0x7294dc,
      });
  if (primaryMat) primaryMat.userData.hqOwned = true;

  const accentMat = isDedicatedDelivery
    ? null
    : createZeldaToonMaterial({
        name: 'bike_accent',
        color: zeldaToneHex(accentHex, 1.04, 0.84),
        rimColor: 0xfff8e2,
        rimStrength: 0.4,
        rimPower: 2.4,
        shadowTint: 0x7596dc,
      });
  if (accentMat) accentMat.userData.hqOwned = true;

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
    if (primaryMat && accentMat) {
      const mat = mesh.material;
      if (Array.isArray(mat)) {
        mesh.material = mat.map((m) =>
          m.name === 'bike_primary' ? primaryMat : m.name === 'bike_accent' ? accentMat : m
        );
      } else if (mat) {
        if (mat.name === 'bike_primary') mesh.material = primaryMat;
        else if (mat.name === 'bike_accent') mesh.material = accentMat;
      }
    }
  });

  if (primaryMat) clone.userData.primaryMat = primaryMat;
  if (accentMat) clone.userData.accentMat = accentMat;
  clone.userData.isDedicatedDeliveryScooter = isDedicatedDelivery;
  clone.userData.forkNode = forkNode;
  clone.userData.frontWheelNode = frontWheelNode;
  clone.userData.rearWheelNode = rearWheelNode;

  return clone;
}

export function createHqCharacterMaterials(
  p: HqCharacterPalette,
  preserveModelColors = false
): HqCharacterMatSet {
  const charRim = {
    rimColor: 0xfff4d2,
    rimStrength: 0.44,
    rimPower: 2.35,
    shadowTint: 0x7b9ce0,
  };
  const jacket = createZeldaToonMaterial({
    name: 'char_jacket',
    color: zeldaToneHex(p.jacket, 1.04, 0.80),
    ...charRim,
  });
  const accent = createZeldaToonMaterial({
    name: 'char_accent',
    color: 0xfaf6ec,
    ...charRim,
  });
  const trim = createZeldaToonMaterial({
    name: 'char_trim',
    color: 0x222634,
    ...charRim,
    rimStrength: 0.26,
  });
  const hair = createZeldaToonMaterial({
    name: 'char_hair',
    color: 0x3b2a20,
    ...charRim,
    rimStrength: 0.36,
  });
  const skin = createZeldaToonMaterial({
    name: 'char_skin',
    color: 0xf4c7a3,
    ...charRim,
    rimStrength: 0.38,
    shadowTint: 0x9aa4e0,
  });
  const pants = createZeldaToonMaterial({
    name: 'char_pants',
    color: zeldaToneHex(p.pants, 0.96, 0.62),
    ...charRim,
    rimStrength: 0.32,
  });
  const boots = createZeldaToonMaterial({
    name: 'char_boots',
    color: zeldaToneHex(p.boots, 0.9, 0.44),
    ...charRim,
    rimStrength: 0.28,
  });
  const all = [jacket, accent, trim, hair, skin, pants, boots];
  for (const m of all) m.userData.hqOwned = true;
  return { jacket, accent, trim, hair, skin, pants, boots, all, preserveModelColors };
}

export function updateHqCharacterMaterials(
  mats: HqCharacterMatSet,
  p: HqCharacterPalette,
  forceApply = false
): void {
  if (mats.preserveModelColors && !forceApply) return;
  mats.jacket.color.copy(zeldaToneHex(p.jacket, 1.04, 0.80));
  mats.pants.color.copy(zeldaToneHex(p.pants, 0.96, 0.62));
  mats.boots.color.copy(zeldaToneHex(p.boots, 0.9, 0.44));
}

/**
 * Clones a sculpted rigged Zelda cel-shaded 3D avatar (`avatar_0..8.glb`, or fallback `character_human.glb`)
 * with an independent Skeleton, BOTW Fresnel rim-lit toon materials, and saved rest-pose quaternions!
 *
 * When `preserveModelColors` is true (default for built-in avatars `0..8` when `!isCustomSkin`),
 * each avatar preserves its authentic handcrafted Blender head/ear/scarf/hat/beak/backpack colors.
 * When `isCustomSkin` is true or `preserveModelColors` is false (e.g. Custom AI Skin or delivery uniform),
 * `char_jacket`, `char_pants`, and `char_boots` are tinted from `palette`.
 */
export function cloneHqHumanCharacter(
  bank: HqAssetBank,
  palette: HqCharacterPalette,
  avatarIdx?: number,
  isCustomSkin = false,
  preserveModelColors?: boolean
): HqHumanRig {
  const clampedAvatar =
    avatarIdx !== undefined ? Math.max(0, Math.min(8, Math.floor(avatarIdx))) : 2;
  const shouldPreserve =
    preserveModelColors !== undefined
      ? preserveModelColors
      : !isCustomSkin && avatarIdx !== undefined;

  const sourceScene =
    avatarIdx !== undefined && bank.avatarScenes[clampedAvatar]
      ? bank.avatarScenes[clampedAvatar]
      : bank.characterHumanScene;

  const root = new THREE.Group();
  const model = cloneSkinned(sourceScene) as THREE.Group;
  // Quaternius avatars face +Z in local space -> rotate Y by PI so they face -Z (FORWARD!)
  model.rotation.y = Math.PI;
  root.add(model);

  const mats = createHqCharacterMaterials(palette, shouldPreserve);
  const bones: Record<string, THREE.Bone> = {};
  const restQuats: Record<string, THREE.Quaternion> = {};
  const convertedCache = new Map<string, THREE.MeshToonMaterial>();

  const convertPreservedMat = (m: THREE.Material, hasVC: boolean): THREE.MeshToonMaterial => {
    const key = `${m.uuid}|${hasVC ? 1 : 0}`;
    const existing = convertedCache.get(key);
    if (existing) return existing;
    const toon = convertMaterialToZeldaToon(m, hasVC, {
      rimColor: 0xfff4d2,
      rimStrength: 0.44,
      rimPower: 2.35,
      shadowTint: 0x7b9ce0,
      preserveVertexColors: true,
    });
    toon.userData.hqOwned = true;
    convertedCache.set(key, toon);
    mats.all.push(toon);
    return toon;
  };

  const mapMat = (m: THREE.Material, hasVC: boolean): THREE.Material => {
    if (!shouldPreserve) {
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
          return convertPreservedMat(m, hasVC);
      }
    }
    return convertPreservedMat(m, hasVC);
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
    const hasVC = Boolean(mesh.geometry?.getAttribute('color'));
    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map((m) => mapMat(m, hasVC));
    } else if (mesh.material) {
      mesh.material = mapMat(mesh.material, hasVC);
    }
  });

  // Mount high-poly Blender sculpted riding combat weapons (Knuckles / Spiked Bat / Iron Chain)
  // directly onto the real Hand.L / Hand.R bones (inverse-scaled against ~95.86x CharacterArmature)!
  root.updateMatrixWorld(true);
  const attachHandWeapon = (
    bone: THREE.Bone | undefined,
    src: THREE.Group | null,
    sideSign: 1 | -1,
    kind: 'fist' | 'bat' | 'chain'
  ): THREE.Object3D | null => {
    if (!bone || !src) return null;
    const wScale = new THREE.Vector3();
    bone.getWorldScale(wScale);
    const invS = 1 / Math.max(0.01, wScale.x);
    const holder = new THREE.Group();
    const wMesh = src.clone(true);
    holder.scale.setScalar(invS);
    if (kind === 'fist') {
      holder.position.set(sideSign * 0.095 * invS, 0.028 * invS, 0.0);
      holder.rotation.set(0, Math.PI * 0.5, -sideSign * Math.PI * 0.5);
    } else {
      // Exact hollow center G of the 240°-curled fist: shaft (+Y in glTF) exits straight out the thumb side (-Z)!
      holder.position.set(sideSign * 0.090 * invS, 0.044 * invS, 0.0);
      holder.rotation.set(-Math.PI * 0.5, 0, 0);
    }
    holder.add(wMesh);
    holder.visible = false;
    bone.add(holder);
    return holder;
  };

  const weapons: HqWeaponSlots = {
    leftFist: attachHandWeapon(bones['handl'], bank.weaponFistScene, 1, 'fist'),
    rightFist: attachHandWeapon(bones['handr'], bank.weaponFistScene, -1, 'fist'),
    leftBat: attachHandWeapon(bones['handl'], bank.weaponBatScene, 1, 'bat'),
    rightBat: attachHandWeapon(bones['handr'], bank.weaponBatScene, -1, 'bat'),
    leftChain: attachHandWeapon(bones['handl'], bank.weaponChainScene, 1, 'chain'),
    rightChain: attachHandWeapon(bones['handr'], bank.weaponChainScene, -1, 'chain'),
  };

  const gripMorphMeshes: THREE.Mesh[] = [];
  model.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (
      m.isMesh &&
      m.morphTargetDictionary &&
      m.morphTargetInfluences &&
      ('Grip.L' in m.morphTargetDictionary || 'Grip.R' in m.morphTargetDictionary)
    ) {
      gripMorphMeshes.push(m);
    }
  });

  const restHipsY = bones['hips'] ? bones['hips'].position.y : 0;
  const rig: HqHumanRig = {
    root,
    model,
    mats,
    bones,
    restQuats,
    restHipsY,
    avatarIdx: clampedAvatar,
    preserveModelColors: shouldPreserve,
    weapons,
    gripMorphMeshes,
  };
  // Apply relaxed natural standing pose immediately so character never T-poses!
  poseHqHumanWalking(rig, 0, 0, 0);
  return rig;
}

export function setHqHumanGrip(rig: HqHumanRig, leftGrip: number, rightGrip: number): void {
  const gl = Math.max(0, Math.min(1, leftGrip));
  const gr = Math.max(0, Math.min(1, rightGrip));
  for (const m of rig.gripMorphMeshes) {
    const dict = m.morphTargetDictionary;
    const inf = m.morphTargetInfluences;
    if (!dict || !inf) continue;
    if ('Grip.L' in dict) inf[dict['Grip.L']] = gl;
    if ('Grip.R' in dict) inf[dict['Grip.R']] = gr;
  }
}

export function setHqHumanWeaponVisual(
  rig: HqHumanRig,
  weapon: number,
  attackSide: 0 | 1 | 2,
  visible = true
): void {
  // While mounted on bike/scooter, clench BOTH hands 100% into true 240°-curled grip fists!
  setHqHumanGrip(rig, visible ? 1.0 : 0.25, visible ? 1.0 : 0.25);
  const w = rig.weapons;
  const isFist = visible && weapon === 0;
  const isBat = visible && weapon === 1;
  const isChain = visible && weapon === 2;
  if (w.leftFist) w.leftFist.visible = isFist && (attackSide === 1 || attackSide === 0);
  if (w.rightFist) w.rightFist.visible = isFist && (attackSide === 2 || attackSide === 0);
  if (w.leftBat) w.leftBat.visible = isBat && attackSide === 1;
  if (w.rightBat) w.rightBat.visible = isBat && attackSide !== 1;
  if (w.leftChain) w.leftChain.visible = isChain && attackSide === 1;
  if (w.rightChain) w.rightChain.visible = isChain && attackSide !== 1;
}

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
 * Poses the sculpted rigged character naturally onto the motorcycle saddle:
 * athletic forward torso tuck + subtle corner lean, bent knees straddling saddle onto pegs,
 * BOTH hands squarely gripping the handlebars (`UpperArm.L/R` both `rz: 0.72`!),
 * plus lively punch, bat, chain, and side-kick animations on real shoulder/elbow/hip bones!
 */
export function poseHqHumanRiding(
  rig: HqHumanRig,
  speedTuck: number,
  weapon: number,
  attackSide: 0 | 1 | 2,
  attackPhase: number,
  lean = 0
): void {
  const tuck = Math.max(0, Math.min(1, speedTuck));
  const clampedLean = Math.max(-1, Math.min(1, lean));

  let legSwingL = 0;
  let legSwingR = 0;
  let armAttackL = 0;
  let armAttackR = 0;
  let torsoTwistY = 0;

  if (attackSide !== 0 && attackPhase > 0) {
    // Expressive windup -> snap strike -> smooth follow-through arc
    const sw =
      attackPhase < 0.22
        ? -(attackPhase / 0.22) * 0.58
        : attackPhase < 0.62
          ? -0.58 + ((attackPhase - 0.22) / 0.4) * 2.18
          : 1.6 * (1 - (attackPhase - 0.62) / 0.38);

    const weaponAmp = weapon === 2 ? 1.18 : weapon === 1 ? 1.1 : 1.0;
    if (attackSide === 1) {
      armAttackL = sw * weaponAmp;
      torsoTwistY = sw * 0.22;
      if (weapon === 0) legSwingL = Math.max(0, sw);
    } else if (attackSide === 2) {
      armAttackR = sw * weaponAmp;
      torsoTwistY = -sw * 0.22;
      if (weapon === 0) legSwingR = Math.max(0, sw);
    }
  }

  // Torso leans forward into speed tuck & subtly into turns; head stays level scanning the road ahead
  applyBoneEulerDelta(
    rig,
    'Torso',
    0.34 + tuck * 0.25,
    torsoTwistY * 0.6,
    -clampedLean * 0.16
  );
  applyBoneEulerDelta(
    rig,
    'Chest',
    0.16 + tuck * 0.15,
    torsoTwistY * 0.45,
    -clampedLean * 0.1
  );
  applyBoneEulerDelta(
    rig,
    'Head',
    -(0.38 + tuck * 0.28),
    -torsoTwistY * 0.4 + clampedLean * 0.18,
    clampedLean * 0.14
  );

  // Legs straddling the tank symmetrically with knees gripping sides and boots resting down on footpegs.
  // Note: UpperLeg.L/R have mirrored local Z (+X vs -X), so +rz swings L forward and -rz swings R forward;
  // local X is +Z on L and -Z on R, so negative rx splays BOTH knees outward symmetrically!
  applyBoneEulerDelta(rig, 'UpperLeg.L', -0.34 - legSwingL * 0.65, 0, 0.76 - legSwingL * 0.22);
  applyBoneEulerDelta(rig, 'LowerLeg.L', 1.18 - legSwingL * 0.85, 0, 0);
  applyBoneEulerDelta(rig, 'UpperLeg.R', -0.34 - legSwingR * 0.65, 0, -0.76 + legSwingR * 0.22);
  applyBoneEulerDelta(rig, 'LowerLeg.R', 1.18 - legSwingR * 0.85, 0, 0);

  // BOTH hands symmetrically gripping the handlebars (-rz swings L forward, +rz swings R forward)
  const weaponPitchLift = weapon === 2 ? 0.28 : weapon === 1 ? 0.18 : 0.0;
  const strikeL = Math.max(0, armAttackL);
  const strikeR = Math.max(0, armAttackR);
  applyBoneEulerDelta(
    rig,
    'UpperArm.L',
    -0.96 + strikeL * (0.72 + weaponPitchLift),
    -0.14 + clampedLean * 0.08 - armAttackL * 0.18,
    -0.78 + armAttackL * 0.35
  );
  applyBoneEulerDelta(
    rig,
    'LowerArm.L',
    0,
    0,
    -0.28 + strikeL * 0.22
  );

  applyBoneEulerDelta(
    rig,
    'UpperArm.R',
    -0.96 + strikeR * (0.72 + weaponPitchLift),
    0.14 + clampedLean * 0.08 + armAttackR * 0.18,
    0.78 - armAttackR * 0.35
  );
  applyBoneEulerDelta(
    rig,
    'LowerArm.R',
    0,
    0,
    0.28 - strikeR * 0.22
  );

  // Keep hips settled cleanly on the saddle (apply meter-scale offset on model, NOT hips bone which inherits ~95x armature scale!)
  const hips = rig.bones['hips'];
  if (hips) {
    hips.position.y = rig.restHipsY;
  }
  rig.model.position.y = -tuck * 0.02;
}

/**
 * Poses & animates the sculpted rigged character standing / walking / sprinting / building on foot.
 * Smooth counter-swinging arms, anatomically forward-bending elbows, natural knee bend,
 * grounded stride dip, and forward right-hand build punch!
 */
export function poseHqHumanWalking(
  rig: HqHumanRig,
  walkPhase: number,
  moveSpeed: number,
  swingTimer: number
): void {
  const moveBlend = Math.min(1, moveSpeed / 4.2);
  const stride = Math.sin(walkPhase) * 0.62 * moveBlend;
  const kneeL = Math.max(0, -Math.cos(walkPhase)) * 0.72 * moveBlend;
  const kneeR = Math.max(0, Math.cos(walkPhase)) * 0.72 * moveBlend;
  const punch = swingTimer > 0 ? Math.sin((Math.min(0.24, swingTimer) / 0.24) * Math.PI) : 0;

  // Lively forward lean, natural shoulder counter-twist (follows swinging arm), and subtle side sway
  const sway = Math.cos(walkPhase) * 0.04 * moveBlend;
  applyBoneEulerDelta(rig, 'Torso', 0.04 + moveBlend * 0.08, -stride * 0.14 + punch * 0.16, sway);
  applyBoneEulerDelta(rig, 'Chest', 0.02 + moveBlend * 0.04, -stride * 0.1 + punch * 0.12, -sway * 0.5);
  applyBoneEulerDelta(rig, 'Head', -0.04 - moveBlend * 0.04, stride * 0.18 - punch * 0.12, -sway * 0.4);

  // Relaxed arms hanging from T-pose + counter-swing + anatomically forward elbow bend + forward punch
  // Note: when hanging down (rx ~ -1.28), UpperArm.L/LowerArm.L local +Z points Left (-X), so rz < 0 swings/bends FORWARD (-Z);
  // UpperArm.R/LowerArm.R local +Z points Right (+X), so rz > 0 swings/bends FORWARD (-Z).
  applyBoneEulerDelta(rig, 'UpperArm.L', -1.28, 0, -stride * 0.72 + punch * 0.16);
  applyBoneEulerDelta(rig, 'LowerArm.L', 0, 0, -0.18 - Math.max(0, stride) * 0.45);

  applyBoneEulerDelta(
    rig,
    'UpperArm.R',
    -1.26 + punch * 0.28,
    punch * 0.14,
    -stride * 0.72 + 0.12 + punch * 1.15
  );
  applyBoneEulerDelta(rig, 'LowerArm.R', 0, 0, 0.22 + Math.max(0, -stride) * 0.45 + punch * 0.42);

  // Natural striding thighs + backward-bending knees on forward swing pass
  applyBoneEulerDelta(rig, 'UpperLeg.L', 0, 0, -stride);
  applyBoneEulerDelta(rig, 'LowerLeg.L', kneeL, 0, 0);

  applyBoneEulerDelta(rig, 'UpperLeg.R', 0, 0, -stride);
  applyBoneEulerDelta(rig, 'LowerLeg.R', kneeR, 0, 0);

  // Subtle meter-scale stride dip on model (NOT hips.position.y, which is under ~95x CharacterArmature scale!)
  const hips = rig.bones['hips'];
  if (hips) {
    hips.position.y = rig.restHipsY;
  }
  rig.model.position.y = -Math.abs(Math.sin(walkPhase)) * 0.06 * moveBlend;
}

export function cloneHqDeliveryBox(
  bank: HqAssetBank,
  bodyHex: number,
  accentHex: number
): { group: THREE.Group; bodyMat: THREE.MeshStandardMaterial; accentMat: THREE.MeshStandardMaterial } {
  const group = bank.deliveryBoxScene.clone(true);
  const bodyMat = new THREE.MeshStandardMaterial({
    name: 'deliv_body',
    color: zeldaToneHex(bodyHex, 1.02, 0.82),
    metalness: 0.04,
    roughness: 0.68,
    envMapIntensity: 0.55,
  });
  bodyMat.userData.hqOwned = true;
  const accentMat = new THREE.MeshStandardMaterial({
    name: 'deliv_accent',
    color: zeldaToneHex(accentHex, 1.0, 0.86),
    metalness: 0.04,
    roughness: 0.62,
    envMapIntensity: 0.55,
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
