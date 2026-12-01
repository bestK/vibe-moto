import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { AVATAR_COUNT } from './PixelAvatars';
import { getBootLoader } from '../ui/BootLoader';
import {
  convertMaterialToZeldaToon,
  convertSceneMaterialsToZeldaToon,
  createZeldaToonMaterial,
  type PbrSurfaceKind,
} from './ZeldaToon';

export type HqAnimalKind = 'cow' | 'sheep' | 'dog' | 'boar' | 'goose';

export interface HqInstancedMeshSpec {
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial | THREE.MeshStandardMaterial[];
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
  // 12 Unique Sculpted Rigged 3D Avatars (avatar_0.glb .. avatar_11.glb, lazy-loaded on demand) + Fallback Human & Delivery Pod
  avatarScenes: (THREE.Group | null)[];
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
  jacket: THREE.MeshStandardMaterial;
  accent: THREE.MeshStandardMaterial;
  trim: THREE.MeshStandardMaterial;
  hair: THREE.MeshStandardMaterial;
  skin: THREE.MeshStandardMaterial;
  pants: THREE.MeshStandardMaterial;
  boots: THREE.MeshStandardMaterial;
  all: THREE.MeshStandardMaterial[];
  preserveModelColors?: boolean;
}

export interface HqWeaponSlots {
  leftFist: THREE.Object3D | null;
  rightFist: THREE.Object3D | null;
  leftBat: THREE.Object3D | null;
  rightBat: THREE.Object3D | null;
  leftChain: THREE.Object3D | null;
  rightChain: THREE.Object3D | null;
  leftStool: THREE.Object3D | null;
  rightStool: THREE.Object3D | null;
  leftPan: THREE.Object3D | null;
  rightPan: THREE.Object3D | null;
  leftScallion: THREE.Object3D | null;
  rightScallion: THREE.Object3D | null;
  leftDeliveryBox: THREE.Object3D | null;
  rightDeliveryBox: THREE.Object3D | null;
}

export type CustomWeaponKind = 'stool' | 'pan' | 'scallion' | 'deliverybox';

let _customWeaponMasters: Record<CustomWeaponKind, THREE.Group> | null = null;

function makeWeaponToonMat(color: number, specular = 0.28): THREE.MeshStandardMaterial {
  return createZeldaToonMaterial({
    color,
    surfaceKind: specular >= 0.45 ? 'metal' : specular >= 0.28 ? 'paint' : 'wood',
    specularStrength: specular,
    specularPower: 28,
  });
}

/**
 * Procedural cel-shaded 3D models for unlockable Chinese highway comedy weapons
 * (handle anchored at origin, weapon body extending along +Y to match GLB bat/chain grip).
 */
export function getCustomWeaponMaster(kind: CustomWeaponKind): THREE.Group {
  if (!_customWeaponMasters) {
    // 1. Folding Stool (折凳 — 红色凳面 + 银色交叉金属折叠腿)
    const stool = new THREE.Group();
    const steelMat = makeWeaponToonMat(0xd5dee8, 0.55);
    const seatMat = makeWeaponToonMat(0xe53935, 0.35);
    const capMat = makeWeaponToonMat(0x1f2633, 0.15);
    const legGeo = new THREE.CylinderGeometry(0.022, 0.022, 0.58, 8);
    for (const sx of [-0.14, 0.14]) {
      const l1 = new THREE.Mesh(legGeo, steelMat);
      l1.position.set(sx, 0.34, 0);
      l1.rotation.x = 0.34;
      const l2 = new THREE.Mesh(legGeo, steelMat);
      l2.position.set(sx, 0.34, 0);
      l2.rotation.x = -0.34;
      stool.add(l1, l2);
    }
    const barGeo = new THREE.CylinderGeometry(0.018, 0.018, 0.32, 8);
    barGeo.rotateZ(Math.PI / 2);
    const gripBar = new THREE.Mesh(barGeo, capMat);
    gripBar.position.set(0, 0.06, 0);
    const midBar = new THREE.Mesh(barGeo, steelMat);
    midBar.position.set(0, 0.34, 0);
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.065, 0.3), seatMat);
    seat.position.set(0, 0.62, 0);
    const seatTrim = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.072, 0.12), capMat);
    seatTrim.position.set(0, 0.62, 0);
    stool.add(gripBar, midBar, seat, seatTrim);

    // 2. Cast-Iron Frying Pan (平底锅 — 木柄 + 铸铁深黑圆锅)
    const pan = new THREE.Group();
    const woodMat = makeWeaponToonMat(0x9c6230, 0.18);
    const ironMat = makeWeaponToonMat(0x262c38, 0.62);
    const rimMat = makeWeaponToonMat(0x4b5568, 0.68);
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.024, 0.38, 8), woodMat);
    handle.position.set(0, 0.16, 0);
    const neck = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.12, 0.032), rimMat);
    neck.position.set(0, 0.36, 0);
    const panBase = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.21, 0.065, 16), ironMat);
    panBase.rotation.x = Math.PI / 2;
    panBase.position.set(0, 0.58, 0);
    const panRim = new THREE.Mesh(new THREE.TorusGeometry(0.235, 0.024, 8, 18), rimMat);
    panRim.position.set(0, 0.58, 0.025);
    pan.add(handle, neck, panBase, panRim);

    // 3. Giant Shandong Scallion (山东大葱 — 洁白葱白 + 翠绿分叉长葱叶)
    const scallion = new THREE.Group();
    const whiteMat = makeWeaponToonMat(0xf4f7f2, 0.2);
    const lightGreenMat = makeWeaponToonMat(0x74d66d, 0.22);
    const deepGreenMat = makeWeaponToonMat(0x1f9d47, 0.26);
    const stalkWhite = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.056, 0.52, 10), whiteMat);
    stalkWhite.position.set(0, 0.24, 0);
    const stalkMid = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.048, 0.34, 10), lightGreenMat);
    stalkMid.position.set(0, 0.65, 0);
    const leafMain = new THREE.Mesh(new THREE.ConeGeometry(0.044, 0.54, 10), deepGreenMat);
    leafMain.position.set(0, 1.06, 0);
    const leafLeft = new THREE.Mesh(new THREE.ConeGeometry(0.034, 0.42, 8), deepGreenMat);
    leafLeft.position.set(-0.07, 0.96, 0.02);
    leafLeft.rotation.z = 0.28;
    const leafRight = new THREE.Mesh(new THREE.ConeGeometry(0.032, 0.38, 8), deepGreenMat);
    leafRight.position.set(0.065, 0.92, -0.02);
    leafRight.rotation.z = -0.25;
    scallion.add(stalkWhite, stalkMid, leafMain, leafLeft, leafRight);

    // 4. Insulated Delivery Box (外卖保温箱 — 明黄硬壳保温箱 + 反光白条 + 黑提手)
    const deliverybox = new THREE.Group();
    const yellowMat = makeWeaponToonMat(0xffc914, 0.34);
    const lidMat = makeWeaponToonMat(0xefa600, 0.32);
    const strapMat = makeWeaponToonMat(0x1b202b, 0.2);
    const stripeMat = makeWeaponToonMat(0xf8fafc, 0.48);
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.05, 0.05), strapMat);
    grip.position.set(0, 0.04, 0);
    const stemL = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.16, 0.04), strapMat);
    stemL.position.set(-0.08, 0.12, 0);
    const stemR = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.16, 0.04), strapMat);
    stemR.position.set(0.08, 0.12, 0);
    const boxBody = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.44, 0.38), yellowMat);
    boxBody.position.set(0, 0.4, 0);
    const boxLid = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.08, 0.41), lidMat);
    boxLid.position.set(0, 0.62, 0);
    const reflectBand = new THREE.Mesh(new THREE.BoxGeometry(0.435, 0.075, 0.395), stripeMat);
    reflectBand.position.set(0, 0.34, 0);
    const logoPlate = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.11, 0.4), strapMat);
    logoPlate.position.set(0, 0.49, 0);
    deliverybox.add(grip, stemL, stemR, boxBody, boxLid, reflectBand, logoPlate);

    _customWeaponMasters = { stool, pan, scallion, deliverybox };
  }
  return _customWeaponMasters[kind];
}

export function cloneCustomWeaponMesh(kind: CustomWeaponKind): THREE.Group {
  return getCustomWeaponMaster(kind).clone(true);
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
  /** Soft per-shoe ground contact shadows (root-local, tracked to Foot.L/R while walking; hidden while riding). */
  shoeShadows?: THREE.Mesh[];
}

let _hqShoeShadowMat: THREE.MeshBasicMaterial | null = null;
let _hqShoeShadowGeo: THREE.PlaneGeometry | null = null;
function createHqShoeShadows(root: THREE.Group): THREE.Mesh[] {
  if (!_hqShoeShadowMat) {
    _hqShoeShadowMat = new THREE.MeshBasicMaterial({
      name: 'hq_shoe_contact_shadow',
      map: getHqContactShadowTexture(),
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      toneMapped: false,
    });
  }
  if (!_hqShoeShadowGeo) {
    _hqShoeShadowGeo = new THREE.PlaneGeometry(0.2, 0.36);
    _hqShoeShadowGeo.rotateX(-Math.PI / 2);
  }
  const out: THREE.Mesh[] = [];
  for (let i = 0; i < 2; i++) {
    const m = new THREE.Mesh(_hqShoeShadowGeo, _hqShoeShadowMat);
    m.name = i === 0 ? 'hq_shoe_shadow_L' : 'hq_shoe_shadow_R';
    m.position.set(i === 0 ? 0.11 : -0.11, 0.018, 0);
    m.renderOrder = 2;
    m.castShadow = false;
    m.receiveShadow = false;
    m.frustumCulled = false;
    root.add(m);
    out.push(m);
  }
  return out;
}

const _shoeTmpA = new THREE.Vector3();
const _shoeTmpB = new THREE.Vector3();
/** Pins each soft shoe contact shadow under its foot (root-local), shrinking as the foot lifts. */
function updateHqShoeShadows(rig: HqHumanRig, visible: boolean, airBlend: number): void {
  const shadows = rig.shoeShadows;
  if (!shadows || shadows.length < 2) return;
  const show = visible && airBlend < 0.55;
  shadows[0].visible = show;
  shadows[1].visible = show;
  if (!show) return;
  rig.root.updateMatrixWorld(true);
  const sides: readonly ['footl' | 'footr', 'footlend' | 'footrend'][] = [
    ['footl', 'footlend'],
    ['footr', 'footrend'],
  ];
  for (let i = 0; i < 2; i++) {
    const foot = rig.bones[sides[i][0]];
    if (!foot) continue;
    const toe = rig.bones[sides[i][1]];
    foot.getWorldPosition(_shoeTmpA);
    if (toe) {
      toe.getWorldPosition(_shoeTmpB);
      _shoeTmpA.lerp(_shoeTmpB, 0.45);
    }
    rig.root.worldToLocal(_shoeTmpA);
    const lift = Math.max(0, _shoeTmpA.y - 0.06);
    const s = Math.max(0.35, 1 - lift * 2.6) * (1 - airBlend);
    const sh = shadows[i];
    sh.position.set(_shoeTmpA.x, 0.018, _shoeTmpA.z);
    sh.scale.set(s, 1, s);
  }
}

export interface HqJumpAnimState {
  /** Smooth 0..1 airborne blend (0 = grounded, 1 = mid-air) */
  airBlend: number;
  /** Smooth vertical velocity in m/s (+9.2 takeoff -> 0 apex -> -10..-24 falling) */
  vy: number;
  /** Fast decaying 0..1 launch impulse right at takeoff (~0.18s) */
  takeoffBurst: number;
  /** Critically-damped landing cushion compression (0..1.15; springs smoothly back to 0) */
  landCompress: number;
  /** Continuous time spent airborne in seconds (ramps wind-drag & flail on tall drops) */
  airTime: number;
  /** +1 = left leg leads athletic jump split, -1 = right leg leads */
  leadSide: 1 | -1;
  /** World time in seconds for organic idle breath & subtle mid-air momentum */
  timeSec: number;
  /** Optional smooth 0..1 grounded walk->sprint posture blend (auto-derived from moveSpeed if omitted) */
  sprintBlend?: number;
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
  surfaceKind?: PbrSurfaceKind;
  envMapIntensity?: number;
  microDetailStrength?: number;
  vehicleKind?: 'sedan' | 'raceCar' | 'police' | 'truck';
}

let _cachedBank: HqAssetBank | null = null;
let _loadPromise: Promise<HqAssetBank> | null = null;
let _sharedAvatarLoader: GLTFLoader | null = null;
const _avatarLoadPromises = new Map<number, Promise<THREE.Group | null>>();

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

    if (profile.vehicleKind) {
      const kind = profile.vehicleKind;
      const masks = new Float32Array(vCount * 3); // [paintMask, glassMask, emissiveMask]
      const allowInstancePaint = kind === 'sedan' || kind === 'raceCar';

      for (let i = 0; i < vCount; i++) {
        const ci = i * 3;
        const r = colors[ci];
        const g = colors[ci + 1];
        const b = colors[ci + 2];
        const py = posAttr.getY(i);
        const pz = posAttr.getZ(i);
        const maxC = Math.max(r, g, b);

        // 1. Identify dark blue-tinted windshield & side window glass vertices
        let isGlass = false;
        if (kind === 'sedan') {
          isGlass = b > r * 1.42 && b > 0.10 && r < 0.36 && py > 0.86;
        } else if (kind === 'raceCar') {
          isGlass = b > r * 1.42 && b > 0.06 && r < 0.30 && py > 0.54;
        } else if (kind === 'police') {
          isGlass = b > r * 1.42 && b > 0.10 && b < 0.68 && r < 0.30 && py > 0.92 && py < 1.56;
        } else if (kind === 'truck') {
          isGlass = b > r * 1.52 && b > 0.14 && r < 0.28 && py > 0.90;
        }

        // 2. Identify taillights, headlights & police siren lightbar
        const isRedTail = r > 0.52 && r > g * 2.2 && r > b * 2.0;
        const isPoliceBlueLight =
          kind === 'police' && b > 0.65 && g > 0.30 && r < 0.25 && py > 1.54;
        const isHeadlight =
          allowInstancePaint && r > 0.86 && g > 0.82 && b < 0.74 && pz < -1.65;
        const isEmissive = isRedTail || isPoliceBlueLight || isHeadlight;

        // 3. Identify painted body panels (neutral white/light-grey with baked AO) vs silver rims/tires
        const isPaint =
          allowInstancePaint &&
          !isGlass &&
          !isEmissive &&
          maxC > 0.22 &&
          Math.abs(r - g) < 0.045 &&
          b - r < 0.032;

        masks[ci] = isPaint ? 1.0 : 0.0;
        masks[ci + 1] = isGlass ? 1.0 : 0.0;
        masks[ci + 2] = isEmissive ? 1.0 : 0.0;

        // Crisp up painted-body AO slightly and keep dark tires/trim clean charcoal
        if (isPaint) {
          const luma = 0.299 * r + 0.587 * g + 0.114 * b;
          const sculpted = Math.min(1.0, 0.22 + 0.78 * Math.pow(Math.max(0, luma), 0.96));
          colors[ci] = sculpted;
          colors[ci + 1] = sculpted;
          colors[ci + 2] = sculpted;
        } else if (isGlass) {
          // Neutral deep smoked tint base (enhanced by reflective glass shader)
          colors[ci] = 0.08;
          colors[ci + 1] = 0.14;
          colors[ci + 2] = 0.22;
        }
      }
      clean.setAttribute('aVehicleMask', new THREE.BufferAttribute(masks, 3));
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
    surfaceKind: profile.surfaceKind ?? (profile.vehicleKind ? 'paint' : 'matte'),
    envMapIntensity: profile.envMapIntensity ?? (profile.vehicleKind ? 1.55 : undefined),
    microDetailStrength: profile.microDetailStrength,
    vehicleShading: Boolean(profile.vehicleKind),
  });

  if (profile.vehicleKind) {
    // Glossy masked automotive clearcoat + punchier HDR head/tail-lights for traffic
    const upgraded = upgradeVehicleMaterialToClearcoat(material);
    material.dispose();
    return { geometry: merged, material: upgraded };
  }

  return { geometry: merged, material };
}

/**
 * Extracts a real photo-textured PBR GLB (such as Poly Haven boulders or SpeedTree-style pine trees)
 * into a single InstancedMesh-compatible BufferGeometry preserving UVs, normalMaps, roughnessMaps,
 * and alpha-cutout multi-material groups (1 draw call per unique material across the whole forest!).
 */
function extractTexturedInstancedSpec(
  root: THREE.Group,
  opts: { envMapIntensity?: number; normalScale?: number; fallbackProfile?: InstancedToonProfile } = {}
): HqInstancedMeshSpec {
  root.updateMatrixWorld(true);
  const parts: THREE.BufferGeometry[] = [];
  const materials: THREE.MeshStandardMaterial[] = [];
  const envInt = opts.envMapIntensity ?? 0.35;
  const norScale = opts.normalScale ?? 1.0;

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;

    const srcMatRaw = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    const srcStd = srcMatRaw as THREE.MeshStandardMaterial | undefined;
    if (!srcStd) return;

    const src = mesh.geometry;
    const baked = src.index ? src.toNonIndexed() : src.clone();
    baked.applyMatrix4(mesh.matrixWorld);
    if (!baked.getAttribute('normal')) baked.computeVertexNormals();

    const posAttr = baked.getAttribute('position');
    const normAttr = baked.getAttribute('normal');
    if (!posAttr || !normAttr) {
      baked.dispose();
      return;
    }

    const clean = new THREE.BufferGeometry();
    clean.setAttribute('position', posAttr.clone());
    clean.setAttribute('normal', normAttr.clone());
    const uvAttr = baked.getAttribute('uv');
    if (uvAttr) {
      clean.setAttribute('uv', uvAttr.clone());
    } else {
      clean.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(posAttr.count * 2), 2));
    }

    const matName = srcStd.name || mesh.name || 'pbr_textured_prop';
    const isAlphaCutout =
      srcStd.alphaTest > 0.01 ||
      srcStd.transparent ||
      /needle|leaf|foliage|bough|twig|frond/i.test(matName);
    const isCrystal = /crystal|quartz/i.test(matName);
    const isMetal = /steel|metal|chrome|iron/i.test(matName) || (srcStd.metalness ?? 0) > 0.5;

    const tuneTex = (t: THREE.Texture | null | undefined) => {
      if (!t) return null;
      t.anisotropy = 8;
      return t;
    };

    const pbrMat = new THREE.MeshStandardMaterial({
      name: matName,
      color: srcStd.color ? srcStd.color.clone() : new THREE.Color(0xffffff),
      map: tuneTex(srcStd.map),
      normalMap: tuneTex(srcStd.normalMap),
      normalScale: new THREE.Vector2(norScale, norScale),
      roughnessMap: tuneTex(srcStd.roughnessMap),
      aoMap: tuneTex(srcStd.aoMap),
      emissive: srcStd.emissive ? srcStd.emissive.clone() : new THREE.Color(0x000000),
      emissiveIntensity: srcStd.emissiveIntensity ?? 0,
      roughness: srcStd.roughnessMap
        ? 1.0
        : isCrystal
          ? 0.14
          : isMetal
            ? Math.min(0.42, srcStd.roughness ?? 0.34)
            : Math.max(0.72, srcStd.roughness ?? 0.85),
      metalness: isCrystal
        ? 0.28
        : isMetal
          ? Math.max(0.75, srcStd.metalness ?? 0.82)
          : Math.min(0.05, srcStd.metalness ?? 0.0),
      envMapIntensity: isCrystal ? 1.75 : isMetal ? 1.45 : envInt,
      alphaTest: isAlphaCutout ? Math.max(0.42, srcStd.alphaTest || 0.42) : 0,
      transparent: false,
      side: isAlphaCutout ? THREE.DoubleSide : THREE.FrontSide,
    });

    parts.push(clean);
    materials.push(pbrMat);
    baked.dispose();
    src.dispose();
  });

  if (parts.length === 0) {
    return extractInstancedSpec(root, opts.fallbackProfile ?? { surfaceKind: 'rock' });
  }

  const useGroups = materials.length > 1;
  const merged = mergeGeometries(parts, useGroups);
  for (const p of parts) p.dispose();
  if (!merged) {
    throw new Error('Failed to merge textured GLB geometries for instanced mesh spec');
  }
  merged.computeBoundingBox();
  merged.computeBoundingSphere();

  return {
    geometry: merged,
    material: useGroups ? materials : materials[0],
  };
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

// ---------------------------------------------------------------------------
// AAA hero-vehicle material helpers (automotive clearcoat, metallic flake,
// treaded rubber, soft contact shadow & glow textures)
// ---------------------------------------------------------------------------

/** Generates a smooth power-of-two RGBA radial falloff texture (no DOM canvas needed). */
function buildRadialFalloffTexture(
  size: number,
  rgb: readonly [number, number, number],
  falloff: (d: number) => number
): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = ((x + 0.5) / size) * 2 - 1;
      const v = ((y + 0.5) / size) * 2 - 1;
      const d = Math.min(1, Math.sqrt(u * u + v * v));
      const a = Math.max(0, Math.min(1, falloff(d)));
      const i = (y * size + x) * 4;
      data[i] = rgb[0];
      data[i + 1] = rgb[1];
      data[i + 2] = rgb[2];
      data[i + 3] = Math.round(a * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

let _hqContactShadowTex: THREE.DataTexture | null = null;
/**
 * Soft dark contact-shadow blob (dense umbra core, long feathered penumbra) used to ground
 * tires, shoes and traffic undercarriages onto the asphalt.
 */
export function getHqContactShadowTexture(): THREE.Texture {
  if (!_hqContactShadowTex) {
    _hqContactShadowTex = buildRadialFalloffTexture(64, [6, 7, 10], (d) => {
      const umbra = 1 - THREE.MathUtils.smoothstep(d, 0.0, 0.55);
      const penumbra = Math.pow(1 - THREE.MathUtils.smoothstep(d, 0.12, 1.0), 1.6);
      return umbra * 0.55 + penumbra * 0.6;
    });
  }
  return _hqContactShadowTex;
}

let _hqRadialGlowTex: THREE.DataTexture | null = null;
/** Soft additive white radial glow (headlight pools, exhaust heat bloom, nitro sparks). */
export function getHqRadialGlowTexture(): THREE.Texture {
  if (!_hqRadialGlowTex) {
    _hqRadialGlowTex = buildRadialFalloffTexture(64, [255, 255, 255], (d) => {
      const core = Math.pow(1 - THREE.MathUtils.smoothstep(d, 0.0, 0.35), 2.0);
      const halo = Math.pow(1 - d, 2.4);
      return core * 0.6 + halo * 0.7;
    });
  }
  return _hqRadialGlowTex;
}

let _hqVehicleShadowTex: THREE.DataTexture | null = null;
let _hqVehicleShadowMat: THREE.MeshBasicMaterial | null = null;
const _hqVehicleShadowGeos = new Map<string, THREE.BufferGeometry>();

/**
 * Soft rounded-rectangle undercarriage contact shadow for instanced traffic.
 * Returns an InstancedMesh-ready spec (ground plane at y≈0.035, footprint sized to the vehicle)
 * that can share the exact same instance matrices as the vehicle body so cars never float.
 */
export function getHqVehicleContactShadowSpec(
  kind: 'sedan' | 'raceCar' | 'police' | 'truck'
): { geometry: THREE.BufferGeometry; material: THREE.MeshBasicMaterial } {
  if (!_hqVehicleShadowTex) {
    const size = 64;
    const data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = Math.abs(((x + 0.5) / size) * 2 - 1);
        const v = Math.abs(((y + 0.5) / size) * 2 - 1);
        // Signed distance to a rounded rectangle (normalized), feathered outward
        const qx = Math.max(u - 0.52, 0);
        const qy = Math.max(v - 0.62, 0);
        const dist = Math.sqrt(qx * qx + qy * qy) / 0.42;
        const a = Math.pow(1 - THREE.MathUtils.smoothstep(dist, 0.0, 1.0), 1.45);
        const i = (y * size + x) * 4;
        data[i] = 5;
        data[i + 1] = 6;
        data[i + 2] = 9;
        data[i + 3] = Math.round(Math.min(1, a) * 255);
      }
    }
    _hqVehicleShadowTex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    _hqVehicleShadowTex.magFilter = THREE.LinearFilter;
    _hqVehicleShadowTex.minFilter = THREE.LinearMipmapLinearFilter;
    _hqVehicleShadowTex.generateMipmaps = true;
    _hqVehicleShadowTex.needsUpdate = true;
  }
  if (!_hqVehicleShadowMat) {
    _hqVehicleShadowMat = new THREE.MeshBasicMaterial({
      name: 'hq_vehicle_contact_shadow',
      map: _hqVehicleShadowTex,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      toneMapped: false,
    });
  }
  let geo = _hqVehicleShadowGeos.get(kind);
  if (!geo) {
    const dims =
      kind === 'truck' ? [3.3, 8.6] : kind === 'police' ? [2.55, 5.3] : kind === 'raceCar' ? [2.5, 5.1] : [2.45, 5.0];
    geo = new THREE.PlaneGeometry(dims[0], dims[1]);
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, 0.035, 0);
    _hqVehicleShadowGeos.set(kind, geo);
  }
  return { geometry: geo, material: _hqVehicleShadowMat };
}

const HQ_FLAKE_VERT_PARS = /* glsl */ `
#include <common>
varying vec3 vHqFlakePos;
`;
const HQ_FLAKE_VERT_POS = /* glsl */ `
#include <begin_vertex>
vHqFlakePos = position;
`;
const HQ_FLAKE_FRAG_PARS = /* glsl */ `
#include <common>
varying vec3 vHqFlakePos;
uniform float uHqFlakeStrength;
uniform float uHqFlakeScale;
float hqFlakeHash( vec3 p ) {
	p = fract( p * 0.3183099 + vec3( 0.71, 0.113, 0.419 ) );
	p *= 17.0;
	return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) );
}
`;
// Metallic flake: per-micro-cell randomized base-layer normals (under the smooth clearcoat)
// sparkle in sun highlights; fades by screen-space footprint to avoid distant shimmer.
const HQ_FLAKE_FRAG_NORMAL = /* glsl */ `
#include <normal_fragment_maps>
{
	vec3 hqFp = vHqFlakePos * uHqFlakeScale;
	vec3 hqCell = floor( hqFp );
	vec3 hqFn = vec3( hqFlakeHash( hqCell ), hqFlakeHash( hqCell + 17.31 ), hqFlakeHash( hqCell + 41.73 ) ) * 2.0 - 1.0;
	float hqFade = 1.0 - smoothstep( 0.35, 1.15, length( fwidth( hqFp ) ) );
	normal = normalize( normal + normalize( hqFn + 1e-4 ) * uHqFlakeStrength * hqFade );
}
`;

interface HqClearcoatPaintParams {
  name: string;
  color: THREE.ColorRepresentation;
  metalness?: number;
  roughness?: number;
  clearcoat?: number;
  clearcoatRoughness?: number;
  envMapIntensity?: number;
  flakeStrength?: number;
  flakeScale?: number;
}

/**
 * Forza-style automotive clearcoat lacquer: metallic base coat with sparkling flake normals under a
 * mirror-smooth clearcoat (MeshPhysicalMaterial clearcoat 0.92 / clearcoatRoughness 0.09) that catches
 * crisp sunset PMREM reflections.
 */
function createHqClearcoatPaint(p: HqClearcoatPaintParams): THREE.MeshPhysicalMaterial {
  const mat = new THREE.MeshPhysicalMaterial({
    name: p.name,
    color: p.color,
    metalness: p.metalness ?? 0.58,
    roughness: p.roughness ?? 0.34,
    clearcoat: p.clearcoat ?? 0.92,
    clearcoatRoughness: p.clearcoatRoughness ?? 0.09,
    envMapIntensity: p.envMapIntensity ?? 1.75,
  });
  const flakeStrength = p.flakeStrength ?? 0.34;
  if (flakeStrength > 0.001) {
    const flakeUniforms = {
      uHqFlakeStrength: { value: flakeStrength },
      uHqFlakeScale: { value: p.flakeScale ?? 210 },
    };
    mat.userData.hqFlakeUniforms = flakeUniforms;
    mat.customProgramCacheKey = () => 'hq-clearcoat-flake-v1';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uHqFlakeStrength = flakeUniforms.uHqFlakeStrength;
      shader.uniforms.uHqFlakeScale = flakeUniforms.uHqFlakeScale;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', HQ_FLAKE_VERT_PARS)
        .replace('#include <begin_vertex>', HQ_FLAKE_VERT_POS);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', HQ_FLAKE_FRAG_PARS)
        .replace('#include <normal_fragment_maps>', HQ_FLAKE_FRAG_NORMAL);
    };
  }
  return mat;
}

const HQ_TREAD_VERT_PARS = /* glsl */ `
#include <common>
varying vec3 vHqTreadPos;
varying vec3 vHqTreadNrm;
`;
const HQ_TREAD_VERT_POS = /* glsl */ `
#include <begin_vertex>
vHqTreadPos = position;
vHqTreadNrm = normal;
`;
const HQ_TREAD_FRAG_PARS = /* glsl */ `
#include <common>
varying vec3 vHqTreadPos;
varying vec3 vHqTreadNrm;
float hqTreadGroove() {
	// Wheel spins about local X: chevron tread blocks wrap the contact face (radial normals only)
	vec3 n = normalize( vHqTreadNrm );
	float face = smoothstep( 0.55, 0.85, length( n.yz ) );
	float ang = atan( vHqTreadPos.z, vHqTreadPos.y ) * 0.1591549;
	float chevron = fract( ang * 26.0 + abs( vHqTreadPos.x ) * 2.6 );
	float groove = smoothstep( 0.0, 0.06, chevron ) * ( 1.0 - smoothstep( 0.2, 0.27, chevron ) );
	float centerRib = 1.0 - smoothstep( 0.012, 0.02, abs( vHqTreadPos.x ) );
	return clamp( max( groove, centerRib * 0.8 ), 0.0, 1.0 ) * face;
}
`;
const HQ_TREAD_FRAG_COLOR = /* glsl */ `
#include <color_fragment>
float hqTread = hqTreadGroove();
diffuseColor.rgb *= mix( 1.3, 0.4, hqTread );
`;
const HQ_TREAD_FRAG_ROUGH = /* glsl */ `
#include <roughnessmap_fragment>
// Worn rubber tread blocks catch a soft satin sheen; grooves stay fully matte
roughnessFactor = clamp( mix( roughnessFactor - 0.1, 0.98, hqTread ), 0.0, 1.0 );
`;

/** Matte vulcanized treaded rubber (roughness 0.86) with procedural chevron tread grooves. */
function applyHqTireTread(mat: THREE.MeshStandardMaterial): void {
  // Chain any existing shared-shader hook (fog / aerial perspective etc.) instead of replacing it
  const prevHook = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey();
  mat.customProgramCacheKey = () => `${prevKey}|hq-tire-tread-v1`;
  mat.onBeforeCompile = (shader, renderer) => {
    prevHook.call(mat, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', HQ_TREAD_VERT_PARS)
      .replace('#include <begin_vertex>', HQ_TREAD_VERT_POS);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', HQ_TREAD_FRAG_PARS)
      .replace('#include <color_fragment>', HQ_TREAD_FRAG_COLOR)
      .replace('#include <roughnessmap_fragment>', HQ_TREAD_FRAG_ROUGH);
  };
}

const HQ_VEHICLE_CC_INJECT = /* glsl */ `
#include <lights_physical_fragment>
#ifdef USE_CLEARCOAT
	// Clearcoat only on lacquered paint panels + windows (tires, trim & lights stay non-glossy)
	material.clearcoat *= clamp( vVehicleMask.x + vVehicleMask.y * 0.85, 0.0, 1.0 );
#endif
`;
const HQ_VEHICLE_EMISSIVE_BOOST = /* glsl */ `
#include <emissivemap_fragment>
totalEmissiveRadiance += diffuseColor.rgb * ( clamp( vVehicleMask.z, 0.0, 1.0 ) * 1.85 );
`;

/**
 * Upgrades an instanced automotive PBR material (per-vertex paint/glass/emissive masks) into a
 * MeshPhysicalMaterial with a masked automotive clearcoat and punchier HDR head/tail-lights,
 * while chaining the original shader hook so all existing per-part shading is preserved.
 */
function upgradeVehicleMaterialToClearcoat(base: THREE.MeshStandardMaterial): THREE.MeshPhysicalMaterial {
  const phys = new THREE.MeshPhysicalMaterial({
    name: base.name,
    color: base.color.clone(),
    vertexColors: base.vertexColors,
    roughness: base.roughness,
    metalness: base.metalness,
    envMapIntensity: Math.max(2.2, base.envMapIntensity * 1.35),
    emissive: base.emissive.clone(),
    emissiveIntensity: base.emissiveIntensity,
    transparent: base.transparent,
    opacity: base.opacity,
    side: base.side,
    flatShading: base.flatShading,
    clearcoat: 0.96,
    clearcoatRoughness: 0.075,
  });
  phys.userData = { ...base.userData };
  const baseHook = base.onBeforeCompile;
  const baseKey = base.customProgramCacheKey();
  phys.customProgramCacheKey = () => `${baseKey}|hq-vehicle-cc-v1`;
  phys.onBeforeCompile = (shader, renderer) => {
    baseHook.call(base, shader, renderer);
    if (shader.fragmentShader.includes('varying vec3 vVehicleMask')) {
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <lights_physical_fragment>', HQ_VEHICLE_CC_INJECT)
        .replace('#include <emissivemap_fragment>', HQ_VEHICLE_EMISSIVE_BOOST);
    }
  };
  return phys;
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
      const lower = name.toLowerCase();
      const hasVC = Boolean(mesh.geometry?.getAttribute('color')) && name === '';

      // Lacquered bodywork (delivery scooters keep master paint) & clear-coated carbon fiber
      if (name === 'bike_primary' || name === 'bike_accent' || name === 'bike_carbon') {
        const isCarbon = name === 'bike_carbon';
        const paint = createHqClearcoatPaint({
          name,
          color: std.color ? std.color.clone() : 0xffffff,
          metalness: isCarbon ? 0.24 : 0.44,
          roughness: isCarbon ? 0.42 : 0.27,
          clearcoat: isCarbon ? 0.88 : 0.96,
          clearcoatRoughness: isCarbon ? 0.11 : 0.08,
          envMapIntensity: isCarbon ? 1.4 : 2.05,
          flakeStrength: isCarbon ? 0.12 : 0.34,
          flakeScale: isCarbon ? 90 : 210,
        });
        paint.userData.hqShared = true;
        m.dispose();
        return paint;
      }
      let transparent = m.transparent;
      let opacity = m.opacity;
      let depthWrite = m.depthWrite;
      let emissive = std.emissive ? std.emissive.clone() : new THREE.Color(0x000000);
      let emissiveIntensity = std.emissiveIntensity ?? 0;

      // Explicit calibrated PBR targets per authored part (sun-catching chrome/alloy, matte treaded rubber,
      // satin leather, HDR LEDs that clear the ~0.92 bloom threshold)
      let roughness: number | undefined;
      let metalness: number | undefined;
      let envMapIntensity: number | undefined;
      let isTire = false;

      if (name === 'bike_chrome') {
        roughness = 0.11;
        metalness = 0.95;
        envMapIntensity = 2.25;
      } else if (name === 'bike_exhaust_tip') {
        // Heat-blued titanium tailpipe tips
        roughness = 0.13;
        metalness = 0.94;
        envMapIntensity = 2.2;
        emissive = new THREE.Color(0x1d3cff);
        emissiveIntensity = Math.max(0.14, emissiveIntensity);
      } else if (name === 'bike_gold') {
        roughness = 0.14;
        metalness = 0.92;
        envMapIntensity = 2.1;
      } else if (name === 'bike_windscreen') {
        roughness = 0.04;
        metalness = 0.12;
        envMapIntensity = 2.15;
        transparent = true;
        opacity = 0.52;
        depthWrite = false;
      } else if (name === 'bike_tire') {
        roughness = 0.86;
        metalness = 0.0;
        envMapIntensity = 0.32;
        isTire = true;
      } else if (name === 'bike_seat') {
        roughness = 0.64;
        metalness = 0.02;
        envMapIntensity = 0.55;
      } else if (name === 'bike_headlight') {
        emissive = new THREE.Color(0xfff4dc);
        emissiveIntensity = Math.max(2.8, emissiveIntensity);
        roughness = 0.08;
        metalness = 0.0;
        envMapIntensity = 1.25;
      } else if (name === 'bike_drl' || name === 'delivery_drl') {
        emissive = std.emissive && std.emissive.getHex() !== 0 ? std.emissive.clone() : new THREE.Color(0x7fe9ff);
        emissiveIntensity = Math.max(2.4, emissiveIntensity);
        roughness = 0.1;
        metalness = 0.0;
      } else if (name === 'bike_dash' || name === 'delivery_phone_scr') {
        emissive = std.emissive && std.emissive.getHex() !== 0 ? std.emissive.clone() : new THREE.Color(0x3cf0e4);
        emissiveIntensity = Math.max(1.6, emissiveIntensity);
        roughness = 0.1;
        metalness = 0.0;
      } else if (name === 'bike_taillight') {
        emissive = new THREE.Color(0xff1438);
        emissiveIntensity = Math.max(3.4, emissiveIntensity);
        roughness = 0.08;
        metalness = 0.0;
        envMapIntensity = 1.3;
      } else if (name === 'delivery_reflect') {
        emissive = new THREE.Color(0xdceaff);
        emissiveIntensity = Math.max(0.6, emissiveIntensity);
        roughness = 0.16;
        metalness = 0.75;
        envMapIntensity = 1.7;
      } else if (lower.includes('plate') || lower.includes('white') || lower.includes('logo') || lower.includes('cup')) {
        roughness = 0.3;
        metalness = 0.04;
        envMapIntensity = 1.0;
      } else if (lower.includes('bag')) {
        roughness = 0.78;
        metalness = 0.0;
        envMapIntensity = 0.45;
      }

      const toon = createZeldaToonMaterial({
        name: name || undefined,
        color: hasVC ? 0xffffff : std.color ? std.color.clone() : 0xffffff,
        map: std.map ?? null,
        vertexColors: hasVC,
        transparent,
        opacity,
        depthWrite,
        side: m.side,
        emissive,
        emissiveIntensity,
        roughness,
        metalness,
        envMapIntensity,
        microDetailStrength: isTire ? 0 : undefined,
      });
      if (isTire) applyHqTireTread(toon);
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

/**
 * Prepares hero melee weapon GLBs (`weapon_fist`, `weapon_bat`, `weapon_chain`, `weapon_wrench`),
 * preserving Blender's BVH-raytraced AO & procedural wood grain in `COLOR_0` while applying
 * crisp Zelda anime metallic specular glints, warm sunlit rims, and glowing Sheikah rune emissives!
 */
function prepareWeaponMaster(scene: THREE.Group): THREE.Group {
  scene.updateMatrixWorld(true);
  scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const hasVC = Boolean(mesh.geometry?.getAttribute('color'));

    const convertWeaponMat = (m: THREE.Material): THREE.Material => {
      if (!m) return m;
      const std = m as THREE.MeshStandardMaterial;
      const name = m.name || '';
      const lower = name.toLowerCase();

      let rimColor = 0xfff5d4;
      let rimStrength = 0.42;
      let rimPower = 2.3;
      let shadowTint = 0x6c90df;
      let shadowTintStrength = 0.48;
      let specularColor = 0xfff8e6;
      let specularStrength = 0;
      let specularPower = 32;
      let emissive = std.emissive ? std.emissive.clone() : new THREE.Color(0x000000);
      let emissiveIntensity = std.emissiveIntensity ?? 0;

      if (lower.includes('glow') || lower.includes('rune') || lower.includes('ember') || lower.includes('amber') || lower.includes('gauge')) {
        if (emissive.getHex() === 0 && std.color) {
          emissive.copy(std.color);
        }
        emissiveIntensity = Math.max(1.35, emissiveIntensity);
        rimStrength = 0.2;
        specularStrength = 0;
      } else if (lower.includes('gold') || lower.includes('brass')) {
        rimColor = 0xffea9e;
        rimStrength = 0.56;
        rimPower = 1.95;
        specularColor = 0xfff2b8;
        specularStrength = 0.56;
        specularPower = 38;
      } else if (
        lower.includes('metal') ||
        lower.includes('steel') ||
        lower.includes('chrome') ||
        lower.includes('titanium') ||
        lower.includes('iron')
      ) {
        rimColor = 0xeef6ff;
        rimStrength = 0.58;
        rimPower = 1.9;
        specularColor = 0xf4f9ff;
        specularStrength = lower.includes('dark') || lower.includes('iron') ? 0.42 : 0.58;
        specularPower = 42;
      } else if (lower.includes('lacquer')) {
        rimColor = 0xfff6dc;
        rimStrength = 0.48;
        rimPower = 2.2;
        specularStrength = 0.36;
        specularPower = 34;
      } else if (lower.includes('wood') || lower.includes('hickory')) {
        rimColor = 0xfff3cc;
        rimStrength = 0.4;
        rimPower = 2.4;
        specularStrength = 0.1;
        specularPower = 22;
      } else {
        // Leather wraps, grip sleeves & rubber
        rimColor = 0xffeec8;
        rimStrength = 0.3;
        rimPower = 2.6;
        specularStrength = 0;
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
        shadowTint,
        shadowTintStrength,
        specularColor,
        specularStrength,
        specularPower,
      });
      toon.userData.hqShared = true;
      m.dispose();
      return toon;
    };

    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map(convertWeaponMat);
    } else if (mesh.material) {
      mesh.material = convertWeaponMat(mesh.material);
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
 * Lazily fetches and caches a sculpted rigged avatar GLB (`avatar_0..11.glb`) on demand.
 * Returns the prepared master group immediately if cached, or kicks off a deduplicated
 * background download and returns null (callers fall back to `characterHumanScene` until ready).
 */
export function ensureHqAvatarLoaded(
  bank: HqAssetBank,
  avatarIdx: number
): THREE.Group | null {
  const idx = Math.max(0, Math.min(AVATAR_COUNT - 1, Math.floor(avatarIdx)));
  const cached = bank.avatarScenes[idx];
  if (cached) return cached;

  if (!_avatarLoadPromises.has(idx)) {
    const loader = _sharedAvatarLoader ?? (_sharedAvatarLoader = new GLTFLoader());
    const p = loadOptionalGlbScene(loader, `avatar_${idx}.glb`).then((raw) => {
      if (!raw) return null;
      const prepared = prepareRiggedAvatarMaster(raw);
      bank.avatarScenes[idx] = prepared;
      return prepared;
    });
    _avatarLoadPromises.set(idx, p);
  }
  return null;
}

/**
 * Asynchronously loads all core CC0 + Blender BVH-AO GLB models once.
 * Sculpted avatars (`avatar_0..11.glb`) are lazy-loaded on demand via `ensureHqAvatarLoaded`.
 */
export function loadHqAssetBank(): Promise<HqAssetBank> {
  if (_cachedBank) return Promise.resolve(_cachedBank);
  if (_loadPromise) return _loadPromise;

  const loader = new GLTFLoader();
  const boot = getBootLoader();
  const totalGlbs = 31;
  let settledGlbs = 0;
  const track = <T>(p: Promise<T>): Promise<T> =>
    p.finally(() => {
      settledGlbs++;
      boot.reportGlbProgress(settledGlbs, totalGlbs);
    });

  const corePromise = Promise.all([
    track(loadGlbScene(loader, 'superbike.glb')),
    track(loadGlbScene(loader, 'pine_tree.glb')),
    track(loadGlbScene(loader, 'palm_tree.glb')),
    track(loadGlbScene(loader, 'boulder.glb')),
    track(loadGlbScene(loader, 'sedan.glb')),
    track(loadGlbScene(loader, 'truck.glb')),
    track(loadGlbScene(loader, 'police.glb')),
    track(loadGlbScene(loader, 'crate.glb')),
    track(loadGlbScene(loader, 'crystal.glb')),
    track(loadOptionalGlbScene(loader, 'character_human.glb')),
    track(loadGlbScene(loader, 'delivery_box.glb')),
    track(loadGlbScene(loader, 'gas_station.glb')),
    track(loadGlbScene(loader, 'diner.glb')),
    track(loadGlbScene(loader, 'lap_arch.glb')),
    track(loadGlbScene(loader, 'arch_block.glb')),
    track(loadGlbScene(loader, 'arch_pillar.glb')),
    track(loadGlbScene(loader, 'arch_foliage.glb')),
    track(loadGlbScene(loader, 'arch_glass.glb')),
    track(loadGlbScene(loader, 'arch_neon.glb')),
    track(loadGlbScene(loader, 'arch_computer.glb')),
  ]);

  const extraPromise = Promise.all([
    track(loadOptionalGlbScene(loader, 'race_car.glb')),
    track(loadOptionalGlbScene(loader, 'animal_cow.glb')),
    track(loadOptionalGlbScene(loader, 'animal_sheep.glb')),
    track(loadOptionalGlbScene(loader, 'animal_dog.glb')),
    track(loadOptionalGlbScene(loader, 'animal_boar.glb')),
    track(loadOptionalGlbScene(loader, 'animal_goose.glb')),
    track(loadOptionalGlbScene(loader, 'delivery_meituan.glb')),
    track(loadOptionalGlbScene(loader, 'delivery_eleme.glb')),
    track(loadOptionalGlbScene(loader, 'weapon_fist.glb')),
    track(loadOptionalGlbScene(loader, 'weapon_bat.glb')),
    track(loadOptionalGlbScene(loader, 'weapon_chain.glb')),
  ]);

  _loadPromise = Promise.all([corePromise, extraPromise])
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
          vehicleKind: 'sedan',
        });

        const raceCarSpec = raceCarRaw
          ? extractInstancedSpec(raceCarRaw, {
              rimColor: 0xfff7e2,
              rimStrength: 0.42,
              rimPower: 2.35,
              shadowTint: 0x7092de,
              emissiveBakeBoost: 0.24,
              vehicleKind: 'raceCar',
            })
          : sedanSpec;

        const animalProfile: InstancedToonProfile = {
          surfaceKind: 'fabric',
          microDetailStrength: 0.34,
          emissiveBakeBoost: 0.0,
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

        const characterHumanScene = characterHumanRaw
          ? prepareRiggedAvatarMaster(characterHumanRaw)
          : new THREE.Group();
        const avatarScenes: (THREE.Group | null)[] = Array.from(
          { length: AVATAR_COUNT },
          () => null
        );

        const archGlassSpec = extractInstancedSpec(archGlassRaw, {
          surfaceKind: 'glass',
          envMapIntensity: 1.9,
          emissiveBakeBoost: 0.1,
          transparent: true,
          opacity: 0.72,
        });

        const bank: HqAssetBank = {
          superbikeScene: prepareSuperbikeMaster(superbikeRaw),
          deliveryMeituanScene: deliveryMeituanRaw ? prepareSuperbikeMaster(deliveryMeituanRaw) : null,
          deliveryElemeScene: deliveryElemeRaw ? prepareSuperbikeMaster(deliveryElemeRaw) : null,
          weaponFistScene: weaponFistRaw ? prepareWeaponMaster(weaponFistRaw) : null,
          weaponBatScene: weaponBatRaw ? prepareWeaponMaster(weaponBatRaw) : null,
          weaponChainScene: weaponChainRaw ? prepareWeaponMaster(weaponChainRaw) : null,
          pine: extractTexturedInstancedSpec(pineRaw, {
            envMapIntensity: 0.34,
            normalScale: 0.9,
            fallbackProfile: {
              surfaceKind: 'foliage',
              microDetailStrength: 0.30,
              emissiveBakeBoost: 0,
            },
          }),
          palm: extractTexturedInstancedSpec(palmRaw, {
            envMapIntensity: 0.34,
            normalScale: 0.95,
            fallbackProfile: {
              surfaceKind: 'foliage',
              microDetailStrength: 0.32,
              emissiveBakeBoost: 0,
            },
          }),
          boulder: extractTexturedInstancedSpec(boulderRaw, {
            envMapIntensity: 0.32,
            normalScale: 1.15,
            fallbackProfile: {
              surfaceKind: 'rock',
              microDetailStrength: 0.45,
              emissiveBakeBoost: 0,
            },
          }),
          sedan: sedanSpec,
          raceCar: raceCarSpec,
          truck: extractInstancedSpec(truckRaw, {
            emissiveBakeBoost: 0.16,
            vehicleKind: 'truck',
            envMapIntensity: 1.35,
          }),
          police: extractInstancedSpec(policeRaw, {
            emissiveBakeBoost: 0.32,
            vehicleKind: 'police',
            envMapIntensity: 1.55,
          }),
          crate: extractTexturedInstancedSpec(crateRaw, {
            envMapIntensity: 0.4,
            normalScale: 1.05,
            fallbackProfile: {
              surfaceKind: 'wood',
              microDetailStrength: 0.34,
              emissiveBakeBoost: 0,
            },
          }),
          crystal: extractTexturedInstancedSpec(crystalRaw, {
            envMapIntensity: 0.35,
            normalScale: 1.1,
            fallbackProfile: {
              surfaceKind: 'crystal',
              emissiveHex: 0x163848,
              emissiveIntensity: 0.38,
              emissiveBakeBoost: 0.24,
            },
          }),
          animals,
          avatarScenes,
          characterHumanScene,
          deliveryBoxScene: prepareAoBuildingMaster(deliveryBoxRaw, 0.32, 0xfff5d4),
          gasStationScene: prepareAoBuildingMaster(gasStationRaw, 0.26, 0xfff5d6),
          dinerScene: prepareAoBuildingMaster(dinerRaw, 0.28, 0xfff2cc),
          lapArchScene: prepareAoBuildingMaster(lapArchRaw, 0.32, 0xe8f8ff),
          archBlockGeo: extractUvGeometry(archBlockRaw),
          archPillar: extractTexturedInstancedSpec(archPillarRaw, {
            envMapIntensity: 0.35,
            normalScale: 0.95,
            fallbackProfile: {
              surfaceKind: 'rock',
              microDetailStrength: 0.28,
              emissiveBakeBoost: 0,
            },
          }),
          archFoliage: extractTexturedInstancedSpec(archFoliageRaw, {
            envMapIntensity: 0.34,
            normalScale: 0.85,
            fallbackProfile: {
              surfaceKind: 'foliage',
              microDetailStrength: 0.28,
              emissiveBakeBoost: 0,
            },
          }),
          archGlass: archGlassSpec,
          archNeon: extractInstancedSpec(archNeonRaw, {
            surfaceKind: 'paint',
            emissiveHex: 0x523c14,
            emissiveIntensity: 0.55,
            emissiveBakeBoost: 0.38,
          }),
          archComputer: extractInstancedSpec(archComputerRaw, {
            surfaceKind: 'metal',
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

  // Forza-style glossy automotive clearcoat lacquer (metallic flake base + mirror clearcoat) per bike
  const primaryMat = isDedicatedDelivery
    ? null
    : createHqClearcoatPaint({
        name: 'bike_primary',
        color: zeldaToneHex(primaryHex, 1.14, 0.8),
        metalness: 0.44,
        roughness: 0.27,
        clearcoat: 0.96,
        clearcoatRoughness: 0.08,
        envMapIntensity: 2.05,
        flakeStrength: 0.34,
      });
  if (primaryMat) primaryMat.userData.hqOwned = true;

  const accentMat = isDedicatedDelivery
    ? null
    : createHqClearcoatPaint({
        name: 'bike_accent',
        color: zeldaToneHex(accentHex, 1.12, 0.82),
        metalness: 0.38,
        roughness: 0.27,
        clearcoat: 0.96,
        clearcoatRoughness: 0.085,
        envMapIntensity: 1.95,
        flakeStrength: 0.26,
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
    avatarIdx !== undefined ? Math.max(0, Math.min(AVATAR_COUNT - 1, Math.floor(avatarIdx))) : 2;
  const shouldPreserve =
    preserveModelColors !== undefined
      ? preserveModelColors
      : !isCustomSkin && avatarIdx !== undefined;

  const loadedAvatar =
    avatarIdx !== undefined ? ensureHqAvatarLoaded(bank, clampedAvatar) : null;
  const sourceScene = loadedAvatar ?? bank.characterHumanScene;

  const root = new THREE.Group();
  const model = cloneSkinned(sourceScene) as THREE.Group;
  // Quaternius avatars face +Z in local space -> rotate Y by PI so they face -Z (FORWARD!)
  model.rotation.y = Math.PI;
  root.add(model);

  const mats = createHqCharacterMaterials(palette, shouldPreserve);
  const bones: Record<string, THREE.Bone> = {};
  const restQuats: Record<string, THREE.Quaternion> = {};
  const convertedCache = new Map<string, THREE.MeshStandardMaterial>();

  const convertPreservedMat = (m: THREE.Material, hasVC: boolean): THREE.MeshStandardMaterial => {
    const key = `${m.uuid}|${hasVC ? 1 : 0}`;
    const existing = convertedCache.get(key);
    if (existing) return existing;

    const lname = (m.name || '').toLowerCase();
    const isGlint = lname.includes('glint');
    const isEyeOrVisor =
      !isGlint &&
      (lname.includes('shades') ||
        lname.includes('visor') ||
        lname.includes('eye') ||
        lname.includes('mint') ||
        lname.includes('blk') ||
        lname.includes('dark'));
    const isMetal =
      lname.includes('gold') ||
      lname.includes('metal') ||
      lname.includes('chrome') ||
      lname.includes('steel') ||
      lname.includes('brass') ||
      lname.includes('bell');
    const isGlossyFinish =
      !isGlint &&
      !isMetal &&
      !isEyeOrVisor &&
      (lname.includes('polish') || lname.includes('pomade') || lname.includes('leather'));
    const isBodySkin = hasVC || lname.includes('skinmat') || lname.includes('hand_mat');
    const isNamedSkin = !hasVC && (lname.includes('skinmat') || lname.includes('hand_mat'));
    const isSclera = lname.includes('sclera');
    const isIrisOrPupil = lname.includes('iris') || lname.includes('pupil');
    const srcStd = m as THREE.MeshStandardMaterial;
    const hasRoughnessMap = Boolean(srcStd.roughnessMap);
    const hasDetailMaps = Boolean(srcStd.map || srcStd.normalMap || srcStd.roughnessMap);

    // Skin calibration (matte-satin 0.58-0.72, never waxy):
    //  - roughnessMap present (e.g. FanDebiao_Face_SkinMat): factor 1.0 so the authored map drives
    //    roughness unscaled (its G channel spans ~0.55-0.88, mean ~0.67) instead of a flat 0.88 multiply.
    //  - named untextured skin (body/hands): 0.66 satin.
    //  - vertex-colored stylized avatars keep their established matte 0.86 look.
    const skinRoughness = hasRoughnessMap ? 1.0 : isNamedSkin ? 0.66 : 0.86;

    const pbr = convertMaterialToZeldaToon(m, hasVC, {
      surfaceKind: isMetal
        ? 'metal'
        : isSclera
          ? 'matte'
          : isEyeOrVisor
            ? 'glass'
            : isGlossyFinish
              ? 'paint'
              : 'fabric',
      roughness: isGlint
        ? 0.2
        : isMetal
          ? 0.2
          : isSclera
            ? 0.62
            : isIrisOrPupil
              ? 0.05
              : isEyeOrVisor
                ? 0.1
                : isGlossyFinish
                  ? 0.28
                  : isBodySkin
                    ? skinRoughness
                    : hasRoughnessMap
                      ? 1.0
                      : 0.84,
      metalness: isMetal ? 0.9 : isSclera || isIrisOrPupil ? 0.0 : isEyeOrVisor ? 0.25 : isGlossyFinish ? 0.08 : 0.0,
      envMapIntensity: isMetal
        ? 1.65
        : isSclera
          ? 0.4
          : isIrisOrPupil
            ? 1.6
            : isEyeOrVisor
              ? 1.8
              : isGlossyFinish
                ? 0.85
                : isNamedSkin
                  ? 0.45
                  : 0.3,
      // Never overlay procedural micro-grain on authored texture/normal detail (keeps face sculpt clean)
      microDetailStrength:
        isMetal || isEyeOrVisor || isGlint || isGlossyFinish || isSclera || isIrisOrPupil || hasDetailMaps
          ? 0
          : 0.2,
      preserveVertexColors: true,
    });
    if (isIrisOrPupil) {
      // Wet, lively corneal glint on iris/pupil (clean specular, no metallic tint)
      pbr.envMapIntensity = 1.6;
    }
    if (srcStd.normalMap && !pbr.normalMap) {
      pbr.normalMap = srcStd.normalMap;
      if (srcStd.normalScale) pbr.normalScale.copy(srcStd.normalScale);
    }
    if (srcStd.roughnessMap && !pbr.roughnessMap) {
      pbr.roughnessMap = srcStd.roughnessMap;
    }
    if (srcStd.map && !pbr.map) {
      pbr.map = srcStd.map;
    }
    if (isGlint) {
      pbr.emissive.setHex(0xffffff);
      pbr.emissiveIntensity = Math.max(0.65, pbr.emissiveIntensity);
    }
    pbr.userData.hqOwned = true;
    convertedCache.set(key, pbr);
    mats.all.push(pbr);
    return pbr;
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
    kind: 'fist' | 'bat' | 'chain' | CustomWeaponKind
  ): THREE.Object3D | null => {
    if (!bone || !src) return null;
    const wScale = new THREE.Vector3();
    bone.getWorldScale(wScale);
    const invS = 1 / Math.max(0.01, wScale.x);
    const holder = new THREE.Group();
    const wMesh = src.clone(true);
    if (kind === 'fist') {
      // Brass knuckles: 4 finger rings align along bone X, spikes extend outward along +Y, back-of-hand armor sits on +Z
      holder.scale.setScalar(invS);
      holder.position.set(0, 0.096 * invS, -0.036 * invS);
      holder.rotation.set(0, 0, 0);
    } else if (kind === 'stool' || kind === 'deliverybox') {
      // Horizontal handle-bar weapons (grip bar runs along weapon X): align bar straight through clenched fist tunnel (bone X)
      const scaleMul = kind === 'deliverybox' ? 0.88 : 0.86;
      holder.scale.setScalar(scaleMul * invS);
      holder.position.set(0, 0.09 * invS, -0.044 * invS);
      holder.rotation.set(0.35, 0, 0);
      wMesh.position.y = kind === 'stool' ? -0.06 : -0.04;
    } else {
      // Shaft weapons (bat / chain / pan / scallion): weapon +Y runs straight through the 240°-curled fist hollow cylinder
      // centered at G = (0, 0.090, -0.044) in Hand.L/R bone space and exits cleanly out the thumb side (sideSign * X)!
      const scaleMul = kind === 'scallion' ? 0.96 : 0.86;
      holder.scale.setScalar(scaleMul * invS);
      holder.position.set(0, 0.09 * invS, -0.044 * invS);
      holder.rotation.set(0, 0, -sideSign * Math.PI * 0.5);
      if (kind === 'pan') wMesh.position.y = -0.07;
      else if (kind === 'scallion') wMesh.position.y = -0.08;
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
    leftStool: attachHandWeapon(bones['handl'], getCustomWeaponMaster('stool'), 1, 'stool'),
    rightStool: attachHandWeapon(bones['handr'], getCustomWeaponMaster('stool'), -1, 'stool'),
    leftPan: attachHandWeapon(bones['handl'], getCustomWeaponMaster('pan'), 1, 'pan'),
    rightPan: attachHandWeapon(bones['handr'], getCustomWeaponMaster('pan'), -1, 'pan'),
    leftScallion: attachHandWeapon(bones['handl'], getCustomWeaponMaster('scallion'), 1, 'scallion'),
    rightScallion: attachHandWeapon(bones['handr'], getCustomWeaponMaster('scallion'), -1, 'scallion'),
    leftDeliveryBox: attachHandWeapon(bones['handl'], getCustomWeaponMaster('deliverybox'), 1, 'deliverybox'),
    rightDeliveryBox: attachHandWeapon(bones['handr'], getCustomWeaponMaster('deliverybox'), -1, 'deliverybox'),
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
    shoeShadows: createHqShoeShadows(root),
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
  const isStool = visible && weapon === 3;
  const isPan = visible && weapon === 4;
  const isScallion = visible && weapon === 5;
  const isDeliveryBox = visible && weapon === 6;
  if (w.leftFist) w.leftFist.visible = isFist && (attackSide === 1 || attackSide === 0);
  if (w.rightFist) w.rightFist.visible = isFist && (attackSide === 2 || attackSide === 0);
  if (w.leftBat) w.leftBat.visible = isBat && attackSide === 1;
  if (w.rightBat) w.rightBat.visible = isBat && attackSide !== 1;
  if (w.leftChain) w.leftChain.visible = isChain && attackSide === 1;
  if (w.rightChain) w.rightChain.visible = isChain && attackSide !== 1;
  if (w.leftStool) w.leftStool.visible = isStool && attackSide === 1;
  if (w.rightStool) w.rightStool.visible = isStool && attackSide !== 1;
  if (w.leftPan) w.leftPan.visible = isPan && attackSide === 1;
  if (w.rightPan) w.rightPan.visible = isPan && attackSide !== 1;
  if (w.leftScallion) w.leftScallion.visible = isScallion && attackSide === 1;
  if (w.rightScallion) w.rightScallion.visible = isScallion && attackSide !== 1;
  if (w.leftDeliveryBox) w.leftDeliveryBox.visible = isDeliveryBox && attackSide === 1;
  if (w.rightDeliveryBox) w.rightDeliveryBox.visible = isDeliveryBox && attackSide !== 1;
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

    const weaponAmp = weapon === 2 || weapon === 5 ? 1.18 : weapon === 3 || weapon === 6 ? 1.24 : weapon >= 1 ? 1.12 : 1.0;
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
  const weaponPitchLift = weapon === 2 || weapon === 5 ? 0.28 : weapon >= 1 ? 0.2 : 0.0;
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
  // Keep right-hand melee weapon angled cleanly upright-outward beside the bike when idle,
  // and straighten wrist naturally into the strike arc on attack!
  const rideIdleWeaponR = weapon >= 1 && attackSide !== 1 ? Math.max(0, 1 - strikeR) : 0;
  applyBoneEulerDelta(rig, 'Hand.R', 0, rideIdleWeaponR * 0.68, -rideIdleWeaponR * 0.14);
  applyBoneEulerDelta(rig, 'Hand.L', 0, 0, 0);

  // Keep hips settled cleanly on the saddle (apply meter-scale offset on model, NOT hips bone which inherits ~95x armature scale!)
  const hips = rig.bones['hips'];
  if (hips) {
    hips.position.y = rig.restHipsY;
    applyBoneEulerDelta(rig, 'Hips', 0, 0, 0);
  }
  rig.model.position.y = -tuck * 0.02;
  rig.model.scale.set(1, 1, 1);
  // Seated on the bike: the bike's own tire contact shadows ground the rider
  updateHqShoeShadows(rig, false, 0);
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerpNum(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep01(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Poses & animates the sculpted rigged character standing / walking / sprinting / jumping / landing on foot.
 * Calibrated directly against the verified GLB armature local axes (model.rotation.y = Math.PI -> faces -Z):
 *  - Idle: relaxed upright poise, soft elbows & knees, gentle breathing (never frozen T-pose)
 *  - Walk: crisp upright stride with pelvis/torso counter-rotation (steady forward gaze), grounded foot contact,
 *          clean parallel leg tracking (zero bow-legged splay) and natural opposite arm swing
 *  - Sprint: heroic ~18° forward torso lean, crisp bent-arm runner pump clear of torso/chin, grounded foot plant
 *            with brief athletic flight phase and knee recovery (zero rubber-balloon scale distortion!)
 *  - Jump & Land: smooth 5-phase takeoff / apex / fall / cushion-squat / rebound arc
 */
export function poseHqHumanWalking(
  rig: HqHumanRig,
  walkPhase: number,
  moveSpeed: number,
  swingTimer: number,
  jump?: HqJumpAnimState,
  weapon = 0
): void {
  const air = jump ? clamp01(jump.airBlend) : 0;
  const groundedWeight = 1 - air;
  const vy = jump ? jump.vy : 0;
  const takeoff = jump ? clamp01(jump.takeoffBurst) : 0;
  const land = jump ? Math.max(0, Math.min(1.15, jump.landCompress)) : 0;
  const airTime = jump ? Math.max(0, jump.airTime) : 0;
  const lead: 1 | -1 = jump ? jump.leadSide : 1;
  const timeSec = jump ? jump.timeSec : 0;

  // Separate walk cadence blend (0 -> 4.6 m/s) from athletic sprint posture blend (6.6 -> 9.2 m/s)
  const moveBlend = smoothstep01(0.18, 4.6, moveSpeed);
  const sprint =
    jump?.sprintBlend !== undefined
      ? clamp01(jump.sprintBlend)
      : smoothstep01(6.6, 9.2, moveSpeed);
  const gMove = moveBlend * groundedWeight;
  const gSprint = sprint * gMove;
  const runFactor = Math.min(1.2, moveSpeed / 7.5);
  const punch = swingTimer > 0 ? Math.sin((Math.min(0.24, swingTimer) / 0.24) * Math.PI) : 0;

  // Gait phase per leg: sin(p) = +1 at forward heel-strike, cos(p) = +1 at mid-swing,
  // sin(p) = -1 at rear toe-off, cos(p) = -1 at mid-stance.
  // Keeping pL = walkPhase + PI preserves exact polarity with jump leadSide.
  const pL = walkPhase + Math.PI;
  const pR = walkPhase;
  const sL = Math.sin(pL);
  const cL = Math.cos(pL);
  const sR = Math.sin(pR);
  const cR = Math.cos(pR);
  const strideBase = Math.sin(walkPhase) * gMove; // +1 when R leg forward & L arm swings forward

  // Continuous 5-phase jump envelopes driven by vertical velocity & hang time
  const rise = clamp01(vy / 9.0);
  const apex = Math.exp(-((vy / 3.4) * (vy / 3.4)));
  const fall = Math.max(0, Math.min(1.25, -vy / 10.5));
  const longFall = clamp01((airTime - 0.38) / 0.55) * clamp01(fall);
  const flutterA = Math.sin(airTime * 10.0);
  const flutterB = Math.cos(airTime * 7.6);

  // Subtle living breath & idle weight shift so character never looks frozen
  const idleFactor = (1 - moveBlend) * groundedWeight * (1 - clamp01(land * 1.6));
  const breath = Math.sin(timeSec * 2.3) * 0.02 * idleFactor;
  const idleShift = Math.sin(timeSec * 1.15) * 0.014 * idleFactor;

  // --- 1. HIPS / PELVIS ---
  // Local Y is world +Y: +ry twists pelvis LEFT (advancing Right hip forward when Right leg leads, strideBase > 0).
  const hipsPitchGround = 0.01 * gMove + 0.03 * gSprint + land * 0.14;
  const hipsYawGround = strideBase * lerpNum(0.08, 0.13, sprint);
  const hipsRollGround = Math.cos(walkPhase) * lerpNum(0.03, 0.042, sprint) * gMove + idleShift;
  const hipsPitchAir =
    0.04 * runFactor + 0.04 * apex - 0.08 * takeoff * (1 - runFactor * 0.4) - 0.09 * fall;
  const hipsYawAir = lead * (0.12 * (0.35 + 0.65 * runFactor) * (rise * 0.85 + apex * 0.65) - 0.05 * fall);
  const hipsRollAir = lead * (0.07 * rise + 0.05 * apex) + flutterB * 0.03 * (apex + fall);
  applyBoneEulerDelta(
    rig,
    'Hips',
    lerpNum(hipsPitchGround, hipsPitchAir, air),
    lerpNum(hipsYawGround, hipsYawAir, air),
    lerpNum(hipsRollGround, hipsRollAir, air)
  );

  // --- 2. SPINE CHAIN (Abdomen -> Torso -> Chest -> Neck -> Head) ---
  // Spine COUNTER-rotates (-ry) against pelvis (+ry) so net chest yaw stays a crisp ±6°..±9° (never corkscrewing!).
  // Forward lean distributes smoothly (~6° upright walk -> ~18° athletic sprint) while head counters to stay level.
  const counterTwist = strideBase * lerpNum(0.18, 0.28, sprint);
  const netChestYawGround = hipsYawGround - counterTwist;
  const sway = Math.cos(walkPhase) * lerpNum(0.024, 0.034, sprint) * gMove;

  const abdRxGround = 0.01 + gMove * 0.015 + gSprint * 0.045 + breath * 0.35 + land * 0.12;
  const abdRxAir = 0.02 + runFactor * 0.04 - takeoff * 0.05 + apex * 0.03 - fall * 0.05;
  applyBoneEulerDelta(
    rig,
    'Abdomen',
    lerpNum(abdRxGround, abdRxAir, air),
    lerpNum(-counterTwist * 0.30 + punch * 0.08, -lead * 0.06 * rise + punch * 0.08, air),
    lerpNum(-sway * 0.45 - idleShift * 0.45, -lead * 0.025 * rise, air)
  );

  const torsoRxWalk = 0.015 + gMove * 0.025 + gSprint * 0.075 + breath * 0.5 + land * 0.18;
  const torsoRxAir = 0.03 + runFactor * 0.10 - takeoff * 0.10 + apex * 0.06 - fall * 0.10;
  const torsoRyWalk = -counterTwist * 0.42 + punch * 0.15;
  const torsoRyAir = -lead * (0.14 * rise + 0.10 * apex) + punch * 0.15;
  const torsoRzAir = -lead * 0.05 * (rise + apex * 0.5) - flutterB * 0.035 * fall;
  applyBoneEulerDelta(
    rig,
    'Torso',
    lerpNum(torsoRxWalk, torsoRxAir, air),
    lerpNum(torsoRyWalk, torsoRyAir, air),
    lerpNum(-sway * 0.40, torsoRzAir, air)
  );

  const chestRxWalk = 0.01 + gMove * 0.015 + gSprint * 0.055 + breath * 0.8 + land * 0.12;
  const chestRxAir = -0.10 * rise + 0.03 * apex - 0.08 * fall;
  applyBoneEulerDelta(
    rig,
    'Chest',
    lerpNum(chestRxWalk, chestRxAir, air),
    lerpNum(-counterTwist * 0.28 + punch * 0.12, -lead * 0.09 * rise + punch * 0.12, air),
    lerpNum(-sway * 0.15, -torsoRzAir * 0.45, air)
  );

  // Neck + Head cancel spine forward pitch and net chest yaw so gaze stays rock-steady on the horizon
  const neckRxGround = -0.01 - gMove * 0.018 - gSprint * 0.07 - land * 0.12;
  const neckRxAir = -0.06 * rise - 0.04 * apex + 0.05 * fall;
  applyBoneEulerDelta(
    rig,
    'Neck',
    lerpNum(neckRxGround, neckRxAir, air),
    lerpNum(-netChestYawGround * 0.42, lead * 0.04 * rise, air),
    0
  );

  const headRxWalk = -0.015 - gMove * 0.03 - gSprint * 0.125 - breath * 0.7 - land * 0.24;
  const headRxAir = -0.15 * rise - 0.10 * apex + 0.12 * fall;
  applyBoneEulerDelta(
    rig,
    'Head',
    lerpNum(headRxWalk, headRxAir, air),
    lerpNum(-netChestYawGround * 0.58 - punch * 0.1, lead * 0.10 * rise - punch * 0.1, air),
    lerpNum(sway * 0.45, -lead * 0.04 * apex, air)
  );

  // --- 3. LEGS, KNEES & ANKLES ---
  // Verified armature signs:
  //   UpperLeg.L: +rz swings FORWARD, -rz swings BACKWARD; rx < 0 splays outward
  //   UpperLeg.R: -rz swings FORWARD, +rz swings BACKWARD; rx < 0 splays outward
  //   LowerLeg.L/R: +rx bends knee ANATOMICALLY BACKWARD
  //   Foot.L/R: +rx plantarflexes (toes down / toe-off), -rx dorsiflexes (toes up / heel-strike)
  const strideAmp = lerpNum(0.45, 0.68, sprint);
  const strideBias = lerpNum(0.03, 0.06, sprint);
  const harmonicAmp = lerpNum(0.025, 0.04, sprint);

  const thighWalkL = (sL * strideAmp + strideBias + Math.sin(2 * pL) * harmonicAmp) * gMove;
  const thighWalkR = (sR * strideAmp + strideBias + Math.sin(2 * pR) * harmonicAmp) * gMove;

  // Natural double-peak knee flexion:
  //  1) Swing recovery tuck (peaks after toe-off; clear of ground without kicking above hips)
  //  2) Stance weight-acceptance cushion (soft bend after heel-strike, straightens cleanly at mid-stance)
  const swingKneeAmp = lerpNum(0.56, 1.02, sprint);
  const stanceKneeAmp = lerpNum(0.14, 0.22, sprint);
  const baseKnee = lerpNum(0.05, lerpNum(0.07, 0.11, sprint), gMove);

  const swingKneeL = Math.pow(Math.max(0, Math.cos(pL + 0.30)), 1.45) * swingKneeAmp * gMove;
  const stanceKneeL = Math.pow(Math.max(0, Math.sin(pL - 0.55)), 1.6) * stanceKneeAmp * gMove;
  const kneeGroundL = baseKnee + swingKneeL + stanceKneeL + land * 1.05;

  const swingKneeR = Math.pow(Math.max(0, Math.cos(pR + 0.30)), 1.45) * swingKneeAmp * gMove;
  const stanceKneeR = Math.pow(Math.max(0, Math.sin(pR - 0.55)), 1.6) * stanceKneeAmp * gMove;
  const kneeGroundR = baseKnee + swingKneeR + stanceKneeR + land * 1.05;

  // Ankle articulation: crisp toe-off push & subtle heel-strike dorsiflexion
  const toeOffAmp = lerpNum(0.26, 0.46, sprint);
  const heelStrikeAmp = lerpNum(0.18, 0.24, sprint);
  const footGroundL =
    (Math.pow(Math.max(0, -sL - 0.12), 1.25) * toeOffAmp -
      Math.max(0, sL) * heelStrikeAmp -
      Math.max(0, cL) * 0.08) *
      gMove -
    land * 0.26;
  const footGroundR =
    (Math.pow(Math.max(0, -sR - 0.12), 1.25) * toeOffAmp -
      Math.max(0, sR) * heelStrikeAmp -
      Math.max(0, cR) * 0.08) *
      gMove -
    land * 0.26;

  const leadThighFwdAir =
    rise * (0.78 + 0.22 * runFactor) +
    apex * 0.84 +
    fall * (0.28 + 0.08 * flutterA);
  const trailThighFwdAir =
    rise * (-0.42 - 0.18 * runFactor) +
    apex * (0.46 - 0.12 * runFactor) +
    fall * (0.10 - 0.08 * flutterA);
  const leadKneeAir =
    rise * (1.05 + 0.16 * takeoff) +
    apex * 1.22 +
    fall * (0.42 + 0.14 * longFall + 0.10 * flutterA);
  const trailKneeAir =
    rise * (0.30 + 0.20 * (1 - takeoff)) +
    apex * 0.96 +
    fall * (0.32 + 0.14 * longFall - 0.10 * flutterA);

  const thighFwdAirL = lead > 0 ? leadThighFwdAir : trailThighFwdAir;
  const thighFwdAirR = lead > 0 ? trailThighFwdAir : leadThighFwdAir;
  const kneeAirL = lead > 0 ? leadKneeAir : trailKneeAir;
  const kneeAirR = lead > 0 ? trailKneeAir : leadKneeAir;
  const footAirL = lead > 0 ? 0.18 * rise + 0.26 * apex : 0.36 * rise + 0.20 * apex;
  const footAirR = lead > 0 ? 0.36 * rise + 0.20 * apex : 0.18 * rise + 0.26 * apex;

  const thighFwdGroundL = thighWalkL + 0.02 + land * 0.62;
  const thighFwdGroundR = thighWalkR + 0.02 + land * 0.62;
  // Keep legs tracking straight & parallel during walk/sprint (kills bow-legged duck gait!)
  const splayLeg = -(0.012 + gMove * 0.008 + gSprint * 0.012 + land * 0.16 + air * (0.11 + 0.06 * apex));

  applyBoneEulerDelta(rig, 'UpperLeg.L', splayLeg, 0, lerpNum(thighFwdGroundL, thighFwdAirL, air));
  applyBoneEulerDelta(rig, 'LowerLeg.L', Math.max(0, lerpNum(kneeGroundL, kneeAirL, air)), 0, 0);
  applyBoneEulerDelta(rig, 'Foot.L', lerpNum(footGroundL, footAirL, air), 0, 0);

  applyBoneEulerDelta(rig, 'UpperLeg.R', splayLeg, 0, -lerpNum(thighFwdGroundR, thighFwdAirR, air));
  applyBoneEulerDelta(rig, 'LowerLeg.R', Math.max(0, lerpNum(kneeGroundR, kneeAirR, air)), 0, 0);
  applyBoneEulerDelta(rig, 'Foot.R', lerpNum(footGroundR, footAirR, air), 0, 0);

  // --- 4. ARMS, ELBOWS & WRISTS ---
  // Verified armature signs:
  //   UpperArm.L/R: rx = -1.28 hangs down; rx = 0 is horizontal T; rx > 0 lifts ABOVE shoulders
  //   UpperArm.L: rz < 0 swings FORWARD, rz > 0 swings BACKWARD; LowerArm.L rz < 0 bends elbow forward
  //   UpperArm.R: rz > 0 swings FORWARD, rz < 0 swings BACKWARD; LowerArm.R rz > 0 bends elbow forward
  const armLiftBase =
    rise * (1.12 + 0.32 * takeoff) +
    apex * 1.18 +
    fall * (1.38 + 0.28 * longFall);
  const armLiftAirL = Math.min(1.85, armLiftBase + (lead < 0 ? 0.22 * rise : -0.10 * rise) + flutterA * (0.10 + 0.12 * fall));
  const armLiftAirR = Math.min(1.85, armLiftBase + (lead > 0 ? 0.22 * rise : -0.10 * rise) - flutterA * (0.10 + 0.12 * fall));

  const armFwdAirL =
    rise * (lead < 0 ? 0.46 + 0.20 * runFactor : -0.36 - 0.14 * runFactor) +
    apex * (lead < 0 ? 0.18 : -0.14) +
    fall * (0.10 + 0.12 * flutterB);
  const armFwdAirR =
    rise * (lead > 0 ? 0.46 + 0.20 * runFactor : -0.36 - 0.14 * runFactor) +
    apex * (lead > 0 ? 0.18 : -0.14) +
    fall * (0.10 - 0.12 * flutterB);

  const elbowAirL = 0.62 * rise + 0.68 * apex + (0.46 + 0.12 * flutterB) * fall;
  const elbowAirR = 0.62 * rise + 0.68 * apex + (0.46 - 0.12 * flutterB) * fall;

  // Grounded arms: relaxed natural walk pendulum -> athletic bent-arm runner pump (hands stay strictly on own side!)
  const armSwingAmp = lerpNum(0.46, 0.78, sprint);
  const armLiftGroundL =
    0.04 + gMove * 0.03 + gSprint * 0.08 + Math.abs(strideBase) * lerpNum(0.02, 0.05, sprint) + land * 0.38 + breath * 1.1;
  const armLiftGroundR =
    0.04 + gMove * 0.03 + gSprint * 0.08 + Math.abs(strideBase) * lerpNum(0.02, 0.05, sprint) + land * 0.38 + breath * 1.1;

  const armFwdGroundL = strideBase * armSwingAmp + gSprint * 0.07 - land * 0.42 - punch * 0.14;
  const armFwdGroundR = -strideBase * armSwingAmp + 0.03 + gSprint * 0.07 - land * 0.42;

  // Restrained inward swing so forearms never cross centerline or clip chest/face
  const armCrossL = (Math.max(0, strideBase) * lerpNum(0.04, 0.10, sprint) + gSprint * 0.025) * groundedWeight;
  const armCrossR = (Math.max(0, -strideBase) * lerpNum(0.04, 0.10, sprint) + gSprint * 0.025) * groundedWeight;

  // Elbow flexion: soft 10° idle -> natural 14°..33° walk -> crisp 54°..74° sprinter drive
  const elbowIdle = 0.18;
  const elbowWalkL = 0.24 + Math.max(0, strideBase) * 0.34 + Math.max(0, -strideBase) * 0.08;
  const elbowSprintL = 0.94 + Math.max(0, strideBase) * 0.34 + Math.max(0, -strideBase) * 0.12;
  const elbowGroundL = lerpNum(elbowIdle, lerpNum(elbowWalkL, elbowSprintL, sprint), moveBlend) + land * 0.42;

  const elbowWalkR = 0.24 + Math.max(0, -strideBase) * 0.34 + Math.max(0, strideBase) * 0.08;
  const elbowSprintR = 0.94 + Math.max(0, -strideBase) * 0.34 + Math.max(0, strideBase) * 0.12;
  const elbowGroundR = lerpNum(elbowIdle, lerpNum(elbowWalkR, elbowSprintR, sprint), moveBlend) + land * 0.42;

  const finalArmLiftL = lerpNum(armLiftGroundL, armLiftAirL, air);
  const finalArmLiftR = lerpNum(armLiftGroundR, armLiftAirR, air);
  const finalArmFwdL = lerpNum(armFwdGroundL, armFwdAirL, air);
  const finalArmFwdR = lerpNum(armFwdGroundR, armFwdAirR, air);
  const finalElbowL = lerpNum(elbowGroundL, elbowAirL, air);
  const finalElbowR = lerpNum(elbowGroundR, elbowAirR, air);

  const forearmTuckL = -(0.02 * gMove + 0.05 * gSprint);
  applyBoneEulerDelta(rig, 'UpperArm.L', -1.28 + finalArmLiftL, -armCrossL, -finalArmFwdL);
  applyBoneEulerDelta(rig, 'LowerArm.L', forearmTuckL, 0, -finalElbowL);
  applyBoneEulerDelta(rig, 'Hand.L', 0, 0, strideBase * lerpNum(0.06, 0.12, sprint) * groundedWeight);

  const hasMeleeWeapon = weapon >= 1;
  const readyLift = hasMeleeWeapon ? 0.18 + gSprint * 0.06 : 0;
  const readyFwd = hasMeleeWeapon ? 0.22 - gSprint * 0.10 : 0;
  const swingBoost = hasMeleeWeapon ? 1.25 : 1.0;

  const weaponArmFwdR = hasMeleeWeapon
    ? finalArmFwdR * lerpNum(0.55, 0.38, sprint) * (1 - punch * 0.65) + readyFwd + punch * 1.12 * swingBoost
    : finalArmFwdR * (1 - punch * 0.65) + punch * 1.12;
  const weaponElbowR = hasMeleeWeapon
    ? lerpNum(finalElbowR * 0.55 + 0.38, 0.88 + Math.max(0, -strideBase) * 0.22, gSprint) + punch * 0.38
    : finalElbowR + punch * 0.38;

  applyBoneEulerDelta(
    rig,
    'UpperArm.R',
    -1.28 + finalArmLiftR * (1 - punch * 0.45) + readyLift + punch * 0.32 * swingBoost,
    (hasMeleeWeapon ? 0.03 * gSprint : armCrossR) + punch * (hasMeleeWeapon ? 0.28 : 0.12),
    weaponArmFwdR
  );
  applyBoneEulerDelta(
    rig,
    'LowerArm.R',
    hasMeleeWeapon ? 0 : -(0.02 * gMove + 0.05 * gSprint),
    hasMeleeWeapon ? (0.52 + gSprint * 0.18) * (1 - punch * 0.35) : 0,
    weaponElbowR
  );
  applyBoneEulerDelta(
    rig,
    'Hand.R',
    0,
    hasMeleeWeapon ? (0.30 + gSprint * 0.10) * (1 - punch * 0.4) : 0,
    hasMeleeWeapon
      ? -0.20 - gSprint * 0.08 + punch * 0.45
      : -strideBase * lerpNum(0.06, 0.12, sprint) * groundedWeight
  );

  // Expressive finger grip: relaxed hands walking -> athletic runner fists sprinting -> 100% locked on weapon
  const sprintFistL = lerpNum(0.16, 0.72, gSprint);
  setHqHumanGrip(
    rig,
    weapon === 0
      ? Math.max(sprintFistL, 0.50 + punch * 0.35 + takeoff * 0.22)
      : Math.min(1, sprintFistL + takeoff * 0.32 + land * 0.28),
    hasMeleeWeapon ? 1.0 : Math.max(sprintFistL, 0.50 + punch * 0.35 + takeoff * 0.15)
  );

  // --- 5. GROUNDED PELVIS VERTICAL ARC & SUBTLE JUMP/LAND ELASTICITY ---
  const hips = rig.bones['hips'];
  if (hips) {
    hips.position.y = rig.restHipsY;
  }
  // Inverted-pendulum vertical drop matched to leg-angle shortening so stance foot contacts y ≈ 0.01..0.03m
  const strideDip = Math.abs(Math.sin(walkPhase));
  const walkBob = (-0.010 - strideDip * 0.050) * gMove * (1 - sprint);
  const sprintBounce = (-0.026 - strideDip * 0.086) * gSprint;
  const landDip = -land * 0.145;
  const apexFloat = apex * 0.06 * air;
  rig.model.position.y = walkBob + sprintBounce + landDip + apexFloat;

  // Keep grounded walk/sprint strictly rigid (no rubber-balloon squash/stretch on every step!)
  // Reserve subtle volume-preserving stretch solely for jump takeoff & landing cushion.
  const stretchY = 1 + takeoff * 0.055 * air - land * 0.075;
  const clampedSY = Math.max(0.90, Math.min(1.06, stretchY));
  const scaleXZ = 1 / Math.sqrt(clampedSY);
  rig.model.scale.set(scaleXZ, clampedSY, scaleXZ);

  // Soft grounded per-shoe contact shadows tracking the planted feet
  updateHqShoeShadows(rig, true, air);
}

export function cloneHqDeliveryBox(
  bank: HqAssetBank,
  bodyHex: number,
  accentHex: number
): { group: THREE.Group; bodyMat: THREE.MeshStandardMaterial; accentMat: THREE.MeshStandardMaterial } {
  const group = bank.deliveryBoxScene.clone(true);
  const bodyMat = createZeldaToonMaterial({
    name: 'deliv_body',
    color: zeldaToneHex(bodyHex, 1.04, 0.82),
    rimColor: 0xfff6d8,
    rimStrength: 0.44,
    rimPower: 2.3,
    shadowTint: 0x6e92de,
    shadowTintStrength: 0.48,
    specularStrength: 0.24,
    specularPower: 28,
  });
  bodyMat.userData.hqOwned = true;
  const accentMat = createZeldaToonMaterial({
    name: 'deliv_accent',
    color: zeldaToneHex(accentHex, 1.02, 0.86),
    rimColor: 0xfff8e2,
    rimStrength: 0.4,
    rimPower: 2.35,
    shadowTint: 0x7094de,
    shadowTintStrength: 0.46,
    specularStrength: 0.2,
    specularPower: 26,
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
