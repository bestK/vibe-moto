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
import {
  createAttackMotionPose,
  evaluateAttackMotion,
  evaluateAttackMotionFromTimer,
} from './CombatMotionSystem';
import { ON_FOOT_SWING_SEC } from './OnFootController';
import type { HumanoidAnimPlayer, TacticalStance } from './HumanoidAnimLibrary';

const _hqAttackPose = createAttackMotionPose();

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
  weaponWandScene: THREE.Group | null;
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
  custom: Partial<Record<CustomWeaponId, { left: THREE.Object3D | null; right: THREE.Object3D | null }>>;
}

export const CUSTOM_WEAPON_VISUALS = [
  { id: 3, kind: 'stool', scale: 1, viewScale: 0.72 },
  { id: 4, kind: 'pan', scale: 1, viewScale: 0.78 },
  { id: 5, kind: 'scallion', scale: 1, viewScale: 0.74 },
  { id: 6, kind: 'deliverybox', scale: 1, viewScale: 0.68 },
  { id: 7, kind: 'wand', scale: 1.08, viewScale: 0.86 },
  { id: 8, kind: 'feather_duster', scale: 0.86, viewScale: 0.68 },
  { id: 9, kind: 'soup_ladle', scale: 0.90, viewScale: 0.76 },
  { id: 10, kind: 'palm_fan', scale: 0.86, viewScale: 0.62 },
] as const;

type CustomWeaponId = (typeof CUSTOM_WEAPON_VISUALS)[number]['id'];
type CustomWeaponKind = (typeof CUSTOM_WEAPON_VISUALS)[number]['kind'];
const HOUSEHOLD_WEAPON_FILES = {
  feather_duster: 'weapon_feather_duster.glb',
  soup_ladle: 'weapon_soup_ladle.glb',
  palm_fan: 'weapon_palm_fan.glb',
} as const;
type HouseholdWeaponKind = keyof typeof HOUSEHOLD_WEAPON_FILES;
const pendingHouseholdWeapons = new WeakMap<THREE.Object3D, HouseholdWeaponKind>();
const householdWeaponLoads = new Map<HouseholdWeaponKind, Promise<THREE.Group | null>>();

let _customWeaponMasters: Record<CustomWeaponKind, THREE.Group> | null = null;
let _wandGlbMaster: THREE.Group | null = null;
let _wandGlbPromise: Promise<THREE.Group | null> | null = null;
const _wandGlbWrappers = new Set<THREE.Group>();

function makeWeaponToonMat(color: number, specular = 0.28): THREE.MeshStandardMaterial {
  return createZeldaToonMaterial({
    color,
    surfaceKind: specular >= 0.45 ? 'metal' : specular >= 0.28 ? 'paint' : 'wood',
    specularStrength: specular,
    specularPower: 28,
  });
}

function makeHouseholdFallback(kind: HouseholdWeaponKind): THREE.Group {
  const group = new THREE.Group();
  const isLadle = kind === 'soup_ladle';
  const isDuster = kind === 'feather_duster';
  const grip = new THREE.Mesh(
    new THREE.CylinderGeometry(0.022, 0.025, isDuster ? 0.60 : 0.34, 10),
    makeWeaponToonMat(isLadle ? 0x39756e : 0xac6738, 0.15)
  );
  grip.position.y = isDuster ? 0.15 : 0.03;
  group.add(grip);
  const headGeo = new THREE.SphereGeometry(1, 12, 8);
  if (isDuster) {
    const colors = [0xa45131, 0x77402e, 0xbd8251];
    for (let i = 0; i < 3; i++) {
      const feather = new THREE.Mesh(headGeo, makeWeaponToonMat(colors[i], 0.10));
      feather.scale.set(0.066, i === 1 ? 0.256 : 0.218, 0.046);
      feather.position.set((i - 1) * 0.088, i === 1 ? 0.68 : 0.64, 0);
      feather.rotation.z = (1 - i) * 0.44;
      group.add(feather);
    }
  } else if (isLadle) {
    const steel = makeWeaponToonMat(0xc1ccd1, 0.58);
    const shank = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.017, 0.30, 8), steel);
    shank.position.y = 0.265;
    const cup = new THREE.Mesh(headGeo, steel);
    cup.scale.set(0.175, 0.195, 0.080);
    cup.position.y = 0.56;
    group.add(shank, cup);
  } else {
    const rim = new THREE.Mesh(headGeo, makeWeaponToonMat(0x993f31, 0.13));
    rim.scale.set(0.298, 0.301, 0.024);
    rim.position.y = 0.455;
    const leaf = new THREE.Mesh(headGeo, makeWeaponToonMat(0xd6af63, 0.10));
    leaf.scale.set(0.282, 0.286, 0.026);
    leaf.position.y = 0.455;
    group.add(rim, leaf);
  }
  return group;
}

/** Procedural weapons and fallbacks share the same palm origin and +Y blade axis. */
function getCustomWeaponMaster(kind: CustomWeaponKind): THREE.Group {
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

    // 5. Electric Wand Massager (AV棒 — 樱花粉人体工学手柄 + 发光青色迷你LCD屏 + 银色电源键 + 条纹滑块 + 褶皱软颈 + 硅胶圆头)
    // Matched to weapon_wand.glb coordinates: grip at origin (0,0,0), Y = -0.22..+0.56, front panel on +Z, wandHead pivoted at neck top.
    const wand = new THREE.Group();
    const wandBodyMat = createZeldaToonMaterial({
      color: 0xf7b7c6,
      surfaceKind: 'paint',
      roughness: 0.28,
      metalness: 0.04,
      clearcoat: 0.35,
      clearcoatRoughness: 0.22,
      microDetailStrength: 0,
    });
    const wandNeckMat = createZeldaToonMaterial({
      color: 0xe88ea5,
      surfaceKind: 'matte',
      roughness: 0.56,
      metalness: 0.0,
      microDetailStrength: 0,
    });
    const wandDomeMat = createZeldaToonMaterial({
      color: 0xf5a9bc,
      surfaceKind: 'paint',
      roughness: 0.44,
      metalness: 0.0,
      clearcoat: 0.12,
      clearcoatRoughness: 0.38,
      microDetailStrength: 0,
    });
    const wandGrooveMat = createZeldaToonMaterial({
      color: 0xdc7f98,
      surfaceKind: 'matte',
      roughness: 0.58,
      metalness: 0.0,
      microDetailStrength: 0,
    });
    const wandBezelMat = createZeldaToonMaterial({
      color: 0xeef3f8,
      surfaceKind: 'metal',
      roughness: 0.22,
      metalness: 0.55,
      microDetailStrength: 0,
    });
    const wandChromeMat = createZeldaToonMaterial({
      color: 0xdce4ee,
      surfaceKind: 'metal',
      roughness: 0.16,
      metalness: 0.88,
      microDetailStrength: 0,
    });
    const wandDarkMat = createZeldaToonMaterial({
      color: 0x1b2432,
      surfaceKind: 'paint',
      roughness: 0.35,
      metalness: 0.1,
      microDetailStrength: 0,
    });
    const wandLcdMat = createZeldaToonMaterial({
      color: 0x62e0ff,
      emissive: 0x38d9ff,
      emissiveIntensity: 0.95,
      surfaceKind: 'glass',
      roughness: 0.12,
      metalness: 0.05,
      microDetailStrength: 0,
    });
    const wandLcdInkMat = createZeldaToonMaterial({
      color: 0x0e4f6e,
      surfaceKind: 'matte',
      roughness: 0.4,
      microDetailStrength: 0,
    });
    const wandSliderMat = createZeldaToonMaterial({
      color: 0xef93aa,
      surfaceKind: 'paint',
      roughness: 0.36,
      microDetailStrength: 0,
    });

    // Tapered ergonomic handle (y = -0.22 .. +0.25)
    const handlePts = [
      new THREE.Vector2(0.001, -0.22),
      new THREE.Vector2(0.019, -0.214),
      new THREE.Vector2(0.031, -0.196),
      new THREE.Vector2(0.039, -0.145),
      new THREE.Vector2(0.045, -0.05),
      new THREE.Vector2(0.049, 0.04),
      new THREE.Vector2(0.052, 0.13),
      new THREE.Vector2(0.051, 0.19),
      new THREE.Vector2(0.043, 0.228),
      new THREE.Vector2(0.026, 0.252),
    ];
    const wandHandle = new THREE.Mesh(new THREE.LatheGeometry(handlePts, 20), wandBodyMat);
    wandHandle.name = 'wandHandle';
    wand.add(wandHandle);

    // Subtle upper handle seam ring
    const seamRing = new THREE.Mesh(new THREE.TorusGeometry(0.049, 0.0022, 6, 20), wandBezelMat);
    seamRing.rotation.x = Math.PI / 2;
    seamRing.position.set(0, 0.205, 0);
    wand.add(seamRing);

    // Glowing cyan mini LCD screen on +Z face (y = 0.145)
    const lcdBezel = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.072, 0.012), wandBezelMat);
    lcdBezel.position.set(0, 0.148, 0.049);
    const lcdGlass = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.06, 0.014), wandLcdMat);
    lcdGlass.name = 'wandLcd';
    lcdGlass.position.set(0, 0.148, 0.051);
    const lcdBar1 = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.008, 0.004), wandLcdInkMat);
    lcdBar1.position.set(0, 0.163, 0.0585);
    const lcdBar2 = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.006, 0.004), wandLcdInkMat);
    lcdBar2.position.set(-0.004, 0.149, 0.0585);
    const lcdBar3 = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.006, 0.004), wandLcdInkMat);
    lcdBar3.position.set(0, 0.135, 0.0585);
    wand.add(lcdBezel, lcdGlass, lcdBar1, lcdBar2, lcdBar3);

    // Chrome circular power button below LCD (y = 0.084)
    const pwrRing = new THREE.Mesh(new THREE.CylinderGeometry(0.0125, 0.0125, 0.009, 14), wandChromeMat);
    pwrRing.name = 'wandPowerBtn';
    pwrRing.rotation.x = Math.PI / 2;
    pwrRing.position.set(0, 0.084, 0.051);
    const pwrCore = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.011, 12), wandDarkMat);
    pwrCore.rotation.x = Math.PI / 2;
    pwrCore.position.set(0, 0.084, 0.0515);
    wand.add(pwrRing, pwrCore);

    // Ribbed pink slider switch below power button (y = 0.012)
    const sliderSlot = new THREE.Mesh(new THREE.BoxGeometry(0.019, 0.072, 0.009), wandGrooveMat);
    sliderSlot.position.set(0, 0.012, 0.047);
    const sliderThumb = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.046, 0.013), wandSliderMat);
    sliderThumb.name = 'wandSlider';
    sliderThumb.position.set(0, 0.015, 0.0505);
    wand.add(sliderSlot, sliderThumb);
    for (let r = -2; r <= 2; r++) {
      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.017, 0.0032, 0.004), wandGrooveMat);
      rib.position.set(0, 0.015 + r * 0.0085, 0.0565);
      wand.add(rib);
    }

    // Accordion-ribbed flexible neck (y = 0.25 .. 0.34)
    const neckCore = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.024, 0.095, 12), wandNeckMat);
    neckCore.name = 'wandNeck';
    neckCore.position.set(0, 0.295, 0);
    wand.add(neckCore);
    for (let i = 0; i < 6; i++) {
      const rib = new THREE.Mesh(new THREE.TorusGeometry(0.0265, 0.0054, 8, 16), wandNeckMat);
      rib.rotation.x = Math.PI / 2;
      rib.position.set(0, 0.258 + i * 0.015, 0);
      wand.add(rib);
    }

    // Large rounded soft-silicone dome head pivoted at neck top (y = 0.34) for high-frequency vibration!
    const wandHead = new THREE.Group();
    wandHead.name = 'wandHead';
    wandHead.position.set(0, 0.34, 0);

    // Tapered collar funnel base (local y = 0 .. 0.052)
    const collarPts = [
      new THREE.Vector2(0.026, 0.0),
      new THREE.Vector2(0.036, 0.018),
      new THREE.Vector2(0.052, 0.042),
      new THREE.Vector2(0.062, 0.054),
    ];
    const wandCollar = new THREE.Mesh(new THREE.LatheGeometry(collarPts, 20), wandBodyMat);
    wandHead.add(wandCollar);

    // Overhanging soft-silicone dome sleeve + plump rounded tip (local y = 0.044 .. 0.222 -> total y = 0.562)
    const domePts = [
      new THREE.Vector2(0.058, 0.044),
      new THREE.Vector2(0.078, 0.048),
      new THREE.Vector2(0.083, 0.062),
      new THREE.Vector2(0.084, 0.115),
      new THREE.Vector2(0.081, 0.152),
      new THREE.Vector2(0.071, 0.184),
      new THREE.Vector2(0.052, 0.207),
      new THREE.Vector2(0.026, 0.219),
      new THREE.Vector2(0.001, 0.222),
    ];
    const domeMesh = new THREE.Mesh(new THREE.LatheGeometry(domePts, 24), wandDomeMat);
    wandHead.add(domeMesh);

    // 4 signature horizontal grip grooves around dome body
    for (let g = 0; g < 4; g++) {
      const groove = new THREE.Mesh(new THREE.TorusGeometry(0.0825, 0.0036, 8, 24), wandGrooveMat);
      groove.rotation.x = Math.PI / 2;
      groove.position.set(0, 0.074 + g * 0.021, 0);
      wandHead.add(groove);
    }

    wand.add(wandHead);
    wand.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (m.isMesh) {
        m.castShadow = true;
        m.receiveShadow = true;
      }
    });

    _customWeaponMasters = {
      stool, pan, scallion, deliverybox, wand,
      feather_duster: makeHouseholdFallback('feather_duster'),
      soup_ladle: makeHouseholdFallback('soup_ladle'),
      palm_fan: makeHouseholdFallback('palm_fan'),
    };
  }
  return _customWeaponMasters[kind];
}

interface WandRestTuple {
  x: number;
  y: number;
  z: number;
}

function isFiniteRestTuple(v: unknown): v is WandRestTuple {
  if (!v || typeof v !== 'object') return false;
  const t = v as Record<string, unknown>;
  return (
    typeof t.x === 'number' &&
    Number.isFinite(t.x) &&
    typeof t.y === 'number' &&
    Number.isFinite(t.y) &&
    typeof t.z === 'number' &&
    Number.isFinite(t.z)
  );
}

function getWandRestPos(head: THREE.Object3D): WandRestTuple {
  const existing = head.userData.wandRestPos;
  if (isFiniteRestTuple(existing)) return existing;
  const fresh: WandRestTuple = {
    x: Number.isFinite(head.position.x) ? head.position.x : 0,
    y: Number.isFinite(head.position.y) ? head.position.y : 0.34,
    z: Number.isFinite(head.position.z) ? head.position.z : 0,
  };
  head.userData.wandRestPos = fresh;
  return fresh;
}

function getWandRestRot(head: THREE.Object3D): WandRestTuple {
  const existing = head.userData.wandRestRot;
  if (isFiniteRestTuple(existing)) return existing;
  const fresh: WandRestTuple = {
    x: Number.isFinite(head.rotation.x) ? head.rotation.x : 0,
    y: Number.isFinite(head.rotation.y) ? head.rotation.y : 0,
    z: Number.isFinite(head.rotation.z) ? head.rotation.z : 0,
  };
  head.userData.wandRestRot = fresh;
  return fresh;
}

function bindWandHeadRef(wrapper: THREE.Object3D): THREE.Object3D | null {
  const head = wrapper.getObjectByName('wandHead') ?? null;
  if (head) {
    getWandRestPos(head);
    getWandRestRot(head);
    wrapper.userData.vibratorHead = head;
  } else {
    wrapper.userData.vibratorHead = undefined;
  }
  return head;
}

function populateWandWrapper(wrapper: THREE.Group, master: THREE.Group): void {
  wrapper.clear();
  const inst = master.clone(true);
  wrapper.add(inst);
  bindWandHeadRef(wrapper);
}

function prepareWandGlbMaster(scene: THREE.Group): THREE.Group {
  scene.updateMatrixWorld(true);
  scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;

    const tuneWandMat = (m: THREE.Material): THREE.Material => {
      if (!m) return m;
      const std = m as THREE.MeshStandardMaterial;
      const lname = (m.name || '').toLowerCase();
      const isLcdGlow =
        Boolean(std.emissiveMap) || lname.includes('cyan') || lname.includes('glow');
      const isChrome =
        !isLcdGlow &&
        (lname.includes('chrome') ||
          lname.includes('bezel') ||
          lname.includes('rim') ||
          (typeof std.metalness === 'number' && std.metalness > 0.5));
      const isSilicone = lname.includes('silicone') || lname.includes('neck') || lname.includes('groove');

      if (std.map) {
        std.map.anisotropy = 8;
      }
      if (std.emissiveMap) {
        std.emissiveMap.anisotropy = 8;
      }
      if (typeof std.envMapIntensity === 'number') {
        std.envMapIntensity = isChrome ? 1.5 : isLcdGlow ? 0.85 : isSilicone ? 0.65 : 0.95;
      }
      if (isLcdGlow && typeof std.emissiveIntensity === 'number') {
        // Keep cyan backlight luminous while preserving crisp "7.5" digits without bloom blowout
        std.emissiveIntensity = Math.min(0.95, Math.max(0.75, std.emissiveIntensity));
      }
      m.userData.hqShared = true;
      return m;
    };

    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map(tuneWandMat);
    } else if (mesh.material) {
      mesh.material = tuneWandMat(mesh.material);
    }
  });
  return scene;
}

export function ensureWandGlbLoaded(loader?: GLTFLoader): Promise<THREE.Group | null> {
  if (_wandGlbMaster) return Promise.resolve(_wandGlbMaster);
  if (_wandGlbPromise) return _wandGlbPromise;

  const gltfLoader = loader ?? _sharedAvatarLoader ?? (_sharedAvatarLoader = new GLTFLoader());
  _wandGlbPromise = loadOptionalGlbScene(gltfLoader, 'weapon_wand.glb').then((raw) => {
    if (!raw) return null;
    const prepared = prepareWandGlbMaster(raw);
    _wandGlbMaster = prepared;
    if (_cachedBank) {
      _cachedBank.weaponWandScene = prepared;
    }
    for (const wrapper of _wandGlbWrappers) {
      populateWandWrapper(wrapper, prepared);
    }
    _wandGlbWrappers.clear();
    return prepared;
  });
  return _wandGlbPromise;
}

export function cloneCustomWeaponMesh(kind: CustomWeaponKind): THREE.Group {
  if (kind === 'wand') {
    const wrapper = new THREE.Group();
    wrapper.name = 'custom_weapon_wand';
    if (_wandGlbMaster) {
      populateWandWrapper(wrapper, _wandGlbMaster);
    } else {
      populateWandWrapper(wrapper, getCustomWeaponMaster('wand'));
      _wandGlbWrappers.add(wrapper);
      void ensureWandGlbLoaded();
    }
    return wrapper;
  }
  if (kind === 'feather_duster' || kind === 'soup_ladle' || kind === 'palm_fan') {
    const wrapper = new THREE.Group();
    wrapper.name = `custom_weapon_${kind}`;
    pendingHouseholdWeapons.set(wrapper, kind);
    return wrapper;
  }
  return getCustomWeaponMaster(kind).clone(true);
}

export function setCustomWeaponVisible(slot: THREE.Object3D | null | undefined, visible: boolean): void {
  if (!slot || slot.visible === visible) return;
  slot.visible = visible;
  if (!visible) return;

  // Pixel rigs use the model group directly; viewmodels and bone rigs wrap it once.
  const wrapper = pendingHouseholdWeapons.has(slot) ? slot : slot.children[0];
  const kind = wrapper && pendingHouseholdWeapons.get(wrapper);
  if (!kind) return;
  pendingHouseholdWeapons.delete(wrapper);
  wrapper.add(getCustomWeaponMaster(kind).clone(true));
  let load = householdWeaponLoads.get(kind);
  if (!load) {
    const loader = _sharedAvatarLoader ?? (_sharedAvatarLoader = new GLTFLoader());
    load = loadOptionalGlbScene(loader, HOUSEHOLD_WEAPON_FILES[kind]).then((scene) =>
      scene ? prepareWeaponMaster(scene) : null
    );
    householdWeaponLoads.set(kind, load);
  }
  void load.then((master) => {
    if (master) wrapper.clear().add(master.clone(true));
  });
}

/**
 * Applies a comical high-frequency vibration/buzz shake to the wand's dome head (`wandHead`)
 * around its authored rest pivot at the top of the flexible accordion neck.
 */
export function animateWandVibration(
  weaponObj: THREE.Object3D | null | undefined,
  active: boolean,
  timeSec: number,
  intensity = 1
): void {
  if (!weaponObj) return;
  let head = weaponObj.userData.vibratorHead as THREE.Object3D | undefined;
  if (!head || head.name !== 'wandHead' || !head.parent) {
    head = bindWandHeadRef(weaponObj) ?? undefined;
    if (!head) return;
  }
  const restPos = getWandRestPos(head);
  const restRot = getWandRestRot(head);

  if (!active || intensity <= 0.001) {
    head.position.set(restPos.x, restPos.y, restPos.z);
    head.rotation.set(restRot.x, restRot.y, restRot.z);
    return;
  }
  const amp = Math.min(1.4, intensity);
  const f1 = Math.sin(timeSec * 165.0);
  const f2 = Math.cos(timeSec * 213.0);
  const f3 = Math.sin(timeSec * 127.0 + 1.1);
  head.position.set(
    restPos.x + (f1 * 0.01 + f3 * 0.004) * amp,
    restPos.y + f2 * 0.003 * amp,
    restPos.z + (f2 * 0.01 - f3 * 0.004) * amp
  );
  head.rotation.set(
    restRot.x + (f2 * 0.16 + f3 * 0.05) * amp,
    restRot.y + f3 * 0.04 * amp,
    restRot.z + (f1 * 0.18 - f3 * 0.05) * amp
  );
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
  /** Optional PUBG tactical stance ('stand' | 'crouch' | 'prone') */
  stance?: TacticalStance;
  /** Optional tactical sprint-slide flag */
  sliding?: boolean;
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

export async function prepareHqAvatar(bank: HqAssetBank, avatarIdx: number): Promise<void> {
  if (ensureHqAvatarLoaded(bank, avatarIdx)) return;
  await _avatarLoadPromises.get(avatarIdx);
}

/**
 * Asynchronously loads all core CC0 + Blender BVH-AO GLB models once.
 * Sculpted avatars share the same deduplicated cache for title warmup and model switches.
 */
export function loadHqAssetBank(): Promise<HqAssetBank> {
  if (_cachedBank) return Promise.resolve(_cachedBank);
  if (_loadPromise) return _loadPromise;

  const loader = new GLTFLoader();
  const boot = getBootLoader();
  const totalGlbs = 32;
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
    track(ensureWandGlbLoaded(loader)),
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
          weaponWandPrepared,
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
          weaponWandScene: weaponWandPrepared,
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
    sideSign: 1 | -1,
    kind: 'fist' | 'bat' | 'chain' | CustomWeaponKind,
    src?: THREE.Group | null
  ): THREE.Object3D | null => {
    if (!bone) return null;
    const wMesh = kind === 'fist' || kind === 'bat' || kind === 'chain'
      ? src?.clone(true)
      : cloneCustomWeaponMesh(kind);
    if (!wMesh) return null;
    const wScale = new THREE.Vector3();
    bone.getWorldScale(wScale);
    const invS = 1 / Math.max(0.01, wScale.x);
    const holder = new THREE.Group();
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
      // Shaft weapons (bat / chain / pan / scallion / wand): weapon +Y runs straight through the 240°-curled fist hollow cylinder
      // centered at G = (0, 0.090, -0.044) in Hand.L/R bone space and exits cleanly out the thumb side (sideSign * X)!
      const scaleMul = kind === 'wand' ? 1.22 : kind === 'scallion' ? 0.96 : 0.86;
      holder.scale.setScalar(scaleMul * invS);
      holder.position.set(0, 0.09 * invS, -0.044 * invS);
      holder.rotation.set(0, 0, -sideSign * Math.PI * 0.5);
      if (kind === 'pan') wMesh.position.y = -0.07;
      else if (kind === 'scallion') wMesh.position.y = -0.08;
      else if (kind === 'wand') {
        wMesh.position.y = 0.08;
        wMesh.rotation.y = sideSign * 0.45;
      }
    }
    holder.add(wMesh);
    holder.visible = false;
    bone.add(holder);
    return holder;
  };

  const leftHand = bones['handl'];
  const rightHand = bones['handr'];
  const weapons: HqWeaponSlots = {
    leftFist: attachHandWeapon(leftHand, 1, 'fist', bank.weaponFistScene),
    rightFist: attachHandWeapon(rightHand, -1, 'fist', bank.weaponFistScene),
    leftBat: attachHandWeapon(leftHand, 1, 'bat', bank.weaponBatScene),
    rightBat: attachHandWeapon(rightHand, -1, 'bat', bank.weaponBatScene),
    leftChain: attachHandWeapon(leftHand, 1, 'chain', bank.weaponChainScene),
    rightChain: attachHandWeapon(rightHand, -1, 'chain', bank.weaponChainScene),
    custom: {},
  };
  for (const { id, kind } of CUSTOM_WEAPON_VISUALS) {
    weapons.custom[id] = {
      left: attachHandWeapon(leftHand, 1, kind),
      right: attachHandWeapon(rightHand, -1, kind),
    };
  }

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
  if (w.leftFist) w.leftFist.visible = isFist && (attackSide === 1 || attackSide === 0);
  if (w.rightFist) w.rightFist.visible = isFist && (attackSide === 2 || attackSide === 0);
  if (w.leftBat) w.leftBat.visible = isBat && attackSide === 1;
  if (w.rightBat) w.rightBat.visible = isBat && attackSide !== 1;
  if (w.leftChain) w.leftChain.visible = isChain && attackSide === 1;
  if (w.rightChain) w.rightChain.visible = isChain && attackSide !== 1;
  for (const { id } of CUSTOM_WEAPON_VISUALS) {
    const slots = w.custom[id];
    const show = visible && weapon === id;
    setCustomWeaponVisible(slots?.left, show && attackSide === 1);
    setCustomWeaponVisible(slots?.right, show && attackSide !== 1);
  }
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
  lean = 0,
  wand?: WandStatusAnimState,
  hitFlinch = 0
): void {
  const tuck = Math.max(0, Math.min(1, speedTuck));
  const clampedLean = Math.max(-1, Math.min(1, lean));

  const pose = evaluateAttackMotion(attackSide !== 0 ? attackPhase : 0, weapon, _hqAttackPose);

  let legSwingL = 0;
  let legSwingR = 0;
  let armAttackL = 0;
  let armAttackR = 0;
  let elbowAttackL = 0;
  let elbowAttackR = 0;
  let wristAttackL = 0;
  let wristAttackR = 0;
  let torsoTwistY = 0;

  if (attackSide === 1 && pose.active > 0) {
    armAttackL = pose.rideSwing;
    legSwingL = pose.rideKick;
    elbowAttackL = pose.elbowDelta;
    wristAttackL = pose.wristSnap;
    torsoTwistY = pose.torsoYaw * 0.65;
  } else if (attackSide === 2 && pose.active > 0) {
    armAttackR = pose.rideSwing;
    legSwingR = pose.rideKick;
    elbowAttackR = pose.elbowDelta;
    wristAttackR = pose.wristSnap;
    torsoTwistY = -pose.torsoYaw * 0.65;
  }

  // Torso leans forward into speed tuck & subtly into turns; head stays level scanning the road ahead
  applyBoneEulerDelta(rig, 'Abdomen', 0, 0, 0);
  applyBoneEulerDelta(
    rig,
    'Torso',
    0.34 + tuck * 0.25 + pose.torsoPitch * 0.35,
    torsoTwistY * 0.6,
    -clampedLean * 0.16
  );
  applyBoneEulerDelta(
    rig,
    'Chest',
    0.16 + tuck * 0.15 + pose.torsoPitch * 0.25,
    torsoTwistY * 0.45,
    -clampedLean * 0.1
  );
  applyBoneEulerDelta(rig, 'Neck', 0, 0, 0);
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
  applyBoneEulerDelta(rig, 'Foot.L', 0, 0, 0);
  applyBoneEulerDelta(rig, 'UpperLeg.R', -0.34 - legSwingR * 0.65, 0, -0.76 + legSwingR * 0.22);
  applyBoneEulerDelta(rig, 'LowerLeg.R', 1.18 - legSwingR * 0.85, 0, 0);
  applyBoneEulerDelta(rig, 'Foot.R', 0, 0, 0);

  // BOTH hands symmetrically gripping the handlebars (-rz swings L forward, +rz swings R forward)
  const weaponPitchLift = pose.rideWeaponLift;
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
    attackSide === 1 ? -pose.forearmTwist * 0.55 : 0,
    Math.min(-0.04, -0.28 - elbowAttackL * 0.36 + strikeL * 0.14)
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
    attackSide === 2 ? pose.forearmTwist * 0.55 : 0,
    Math.max(0.04, 0.28 + elbowAttackR * 0.36 - strikeR * 0.14)
  );
  // Keep right-hand melee weapon angled cleanly upright-outward beside the bike when idle,
  // and whip wrist organically into the strike arc on attack!
  const rideIdleWeaponR = weapon >= 1 && attackSide !== 1 ? Math.max(0, 1 - strikeR) : 0;
  applyBoneEulerDelta(
    rig,
    'Hand.R',
    0,
    rideIdleWeaponR * 0.68,
    -rideIdleWeaponR * 0.14 + wristAttackR * 0.68
  );
  applyBoneEulerDelta(rig, 'Hand.L', 0, 0, -wristAttackL * 0.68);

  // Keep hips settled cleanly on the saddle (apply meter-scale offset on model, NOT hips bone which inherits ~95x armature scale!)
  const hips = rig.bones['hips'];
  if (hips) {
    hips.position.y = rig.restHipsY;
    applyBoneEulerDelta(rig, 'Hips', 0, 0, 0);
  }
  rig.model.position.set(0, -tuck * 0.02, 0);
  rig.model.rotation.set(0, Math.PI, 0);
  rig.model.scale.set(1, 1, 1);

  if (hitFlinch > 0.001) {
    const flinch = Math.sin(Math.min(1, hitFlinch) * Math.PI);
    applyBoneEulerAdditive(rig, 'Torso', -0.22 * flinch, 0.12 * flinch, -0.08 * flinch);
    applyBoneEulerAdditive(rig, 'Chest', -0.18 * flinch, 0.10 * flinch, -0.06 * flinch);
    applyBoneEulerAdditive(rig, 'Neck', -0.14 * flinch, -0.06 * flinch, 0);
    applyBoneEulerAdditive(rig, 'Head', -0.18 * flinch, -0.10 * flinch, 0.12 * flinch);
  }

  if (wand && (wand.wandCollapse > 0 || wand.wandSlow > 0)) {
    applyHqHumanWandStatus(rig, wand, true);
  }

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
  weapon = 0,
  wand?: WandStatusAnimState,
  comboStep: 0 | 1 = 0,
  animPlayer?: HumanoidAnimPlayer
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

  // Fast path: shared retargeted CC0 HumanoidAnimLibrary once loaded (smooth 0.18s ready blend; zero per-frame allocs)
  const animReady = Boolean(animPlayer && animPlayer.isReady());
  const animBlend = animReady && animPlayer ? animPlayer.getReadyBlend() : 0;
  const runProcedural = animBlend < 0.999;

  if (runProcedural) {
  const runFactor = Math.min(1.2, moveSpeed / 7.5);
  // Unified 4-phase biomechanical attack pose shared across every character rig & weapon archetype
  const atk = evaluateAttackMotionFromTimer(
    swingTimer,
    ON_FOOT_SWING_SEC,
    weapon,
    _hqAttackPose,
    comboStep
  );
  const punch = Math.min(1, atk.strike + atk.follow * 0.35);
  const swingActive = atk.active;
  const torsoSwingYaw = atk.torsoYaw;
  const torsoSwingPitch = atk.torsoPitch;
  const torsoSwingRoll = atk.torsoRoll;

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
  const hipsPitchGround = 0.01 * gMove + 0.03 * gSprint + land * 0.14 + atk.stanceDip * 0.08 * groundedWeight;
  const hipsYawGround = strideBase * lerpNum(0.08, 0.13, sprint) + atk.hipsYaw;
  const hipsRollGround = Math.cos(walkPhase) * lerpNum(0.03, 0.042, sprint) * gMove + idleShift;
  const hipsPitchAir =
    0.04 * runFactor + 0.04 * apex - 0.08 * takeoff * (1 - runFactor * 0.4) - 0.09 * fall;
  const hipsYawAir = lead * (0.12 * (0.35 + 0.65 * runFactor) * (rise * 0.85 + apex * 0.65) - 0.05 * fall) + atk.hipsYaw * 0.6;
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
    lerpNum(abdRxGround, abdRxAir, air) + torsoSwingPitch * 0.35,
    lerpNum(-counterTwist * 0.30 + torsoSwingYaw * 0.32, -lead * 0.06 * rise + torsoSwingYaw * 0.32, air),
    lerpNum(-sway * 0.45 - idleShift * 0.45, -lead * 0.025 * rise, air)
  );

  const torsoRxWalk = 0.015 + gMove * 0.025 + gSprint * 0.075 + breath * 0.5 + land * 0.18 + torsoSwingPitch * 0.45;
  const torsoRxAir = 0.03 + runFactor * 0.10 - takeoff * 0.10 + apex * 0.06 - fall * 0.10 + torsoSwingPitch * 0.45;
  const torsoRyWalk = -counterTwist * 0.42 + torsoSwingYaw * 0.48;
  const torsoRyAir = -lead * (0.14 * rise + 0.10 * apex) + torsoSwingYaw * 0.48;
  const torsoRzAir = -lead * 0.05 * (rise + apex * 0.5) - flutterB * 0.035 * fall;
  applyBoneEulerDelta(
    rig,
    'Torso',
    lerpNum(torsoRxWalk, torsoRxAir, air),
    lerpNum(torsoRyWalk, torsoRyAir, air),
    lerpNum(-sway * 0.40, torsoRzAir, air) + torsoSwingRoll * 0.55
  );

  const chestRxWalk = 0.01 + gMove * 0.015 + gSprint * 0.055 + breath * 0.8 + land * 0.12 + torsoSwingPitch * 0.25;
  const chestRxAir = -0.10 * rise + 0.03 * apex - 0.08 * fall + torsoSwingPitch * 0.25;
  applyBoneEulerDelta(
    rig,
    'Chest',
    lerpNum(chestRxWalk, chestRxAir, air),
    lerpNum(-counterTwist * 0.28 + torsoSwingYaw * 0.42, -lead * 0.09 * rise + torsoSwingYaw * 0.42, air),
    lerpNum(-sway * 0.15, -torsoRzAir * 0.45, air) + torsoSwingRoll * 0.45
  );

  // Neck + Head cancel spine forward pitch and net chest yaw so gaze stays rock-steady on the horizon
  const neckRxGround = -0.01 - gMove * 0.018 - gSprint * 0.07 - land * 0.12;
  const neckRxAir = -0.06 * rise - 0.04 * apex + 0.05 * fall;
  applyBoneEulerDelta(
    rig,
    'Neck',
    lerpNum(neckRxGround, neckRxAir, air),
    lerpNum(-netChestYawGround * 0.42 + atk.headCounterYaw * 0.42, lead * 0.04 * rise + atk.headCounterYaw * 0.42, air),
    0
  );

  const headRxWalk = -0.015 - gMove * 0.03 - gSprint * 0.125 - breath * 0.7 - land * 0.24;
  const headRxAir = -0.15 * rise - 0.10 * apex + 0.12 * fall;
  applyBoneEulerDelta(
    rig,
    'Head',
    lerpNum(headRxWalk, headRxAir, air),
    lerpNum(-netChestYawGround * 0.58 + atk.headCounterYaw * 0.58, lead * 0.10 * rise + atk.headCounterYaw * 0.58, air),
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
  const atkKneeDip = atk.stanceDip * 0.16 * groundedWeight;
  const kneeGroundL = baseKnee + swingKneeL + stanceKneeL + land * 1.05 + atkKneeDip;

  const swingKneeR = Math.pow(Math.max(0, Math.cos(pR + 0.30)), 1.45) * swingKneeAmp * gMove;
  const stanceKneeR = Math.pow(Math.max(0, Math.sin(pR - 0.55)), 1.6) * stanceKneeAmp * gMove;
  const kneeGroundR = baseKnee + swingKneeR + stanceKneeR + land * 1.05 + atkKneeDip;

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
    0.04 + gMove * 0.03 + gSprint * 0.08 + Math.abs(strideBase) * lerpNum(0.02, 0.05, sprint) + land * 0.38 + breath * 1.1 + atk.offArmLift;
  const armLiftGroundR =
    0.04 + gMove * 0.03 + gSprint * 0.08 + Math.abs(strideBase) * lerpNum(0.02, 0.05, sprint) + land * 0.38 + breath * 1.1;

  const armFwdGroundL =
    strideBase * armSwingAmp + gSprint * 0.07 - land * 0.42 + atk.offArmFwd;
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
  const readyLift = hasMeleeWeapon ? 0.22 + gSprint * 0.06 : 0;
  const readyFwd = hasMeleeWeapon ? 0.24 - gSprint * 0.08 : 0;

  // Unified 3P attack kinematics from CombatMotionSystem:
  // windup cocks arm & bends elbow -> strike extends arm forward/across -> follow-through & curved return
  const baseArmFwdR = hasMeleeWeapon
    ? finalArmFwdR * lerpNum(0.55, 0.38, sprint) * (1 - swingActive * 0.75) + readyFwd
    : finalArmFwdR * (1 - swingActive * 0.75);
  const weaponArmFwdR = baseArmFwdR + atk.shoulderFwd;

  const baseArmLiftR = finalArmLiftR * (1 - swingActive * 0.55) + readyLift;
  const weaponArmLiftR = baseArmLiftR + atk.shoulderLift;

  const baseElbowR = hasMeleeWeapon
    ? lerpNum(finalElbowR * 0.55 + 0.42, 0.88 + Math.max(0, -strideBase) * 0.22, gSprint)
    : finalElbowR;
  const weaponElbowR = Math.max(0.08, baseElbowR + atk.elbowDelta);

  applyBoneEulerDelta(
    rig,
    'UpperArm.R',
    -1.28 + weaponArmLiftR,
    (hasMeleeWeapon ? 0.03 * gSprint : armCrossR) + atk.shoulderCross,
    weaponArmFwdR
  );
  applyBoneEulerDelta(
    rig,
    'LowerArm.R',
    hasMeleeWeapon ? 0 : -(0.02 * gMove + 0.05 * gSprint),
    hasMeleeWeapon ? (0.50 + gSprint * 0.16) * (1 - atk.strike * 0.30) + atk.forearmTwist : atk.forearmTwist * 0.45,
    weaponElbowR
  );
  applyBoneEulerDelta(
    rig,
    'Hand.R',
    0,
    hasMeleeWeapon ? (0.28 + gSprint * 0.10) * (1 - atk.strike * 0.40) : 0,
    hasMeleeWeapon
      ? -0.18 - gSprint * 0.06 + atk.wristSnap
      : -strideBase * lerpNum(0.06, 0.12, sprint) * groundedWeight + atk.wristSnap * 0.55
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
  const atkStanceDrop = -atk.stanceDip * 0.038 * groundedWeight;
  const apexFloat = apex * 0.06 * air;
  rig.model.position.set(0, walkBob + sprintBounce + landDip + atkStanceDrop + apexFloat, 0);
  rig.model.rotation.set(0, Math.PI, 0);

  // Keep grounded walk/sprint strictly rigid (no rubber-balloon squash/stretch on every step!)
  // Reserve subtle volume-preserving stretch solely for jump takeoff & landing cushion.
  const stretchY = 1 + takeoff * 0.055 * air - land * 0.075;
  const clampedSY = Math.max(0.90, Math.min(1.06, stretchY));
  const scaleXZ = 1 / Math.sqrt(clampedSY);
  rig.model.scale.set(scaleXZ, clampedSY, scaleXZ);
  }

  const stance: TacticalStance = jump?.stance ?? animPlayer?.getStance() ?? 'stand';
  const sliding = Boolean(jump?.sliding ?? animPlayer?.isSlidingActive());

  if (animReady && animPlayer && animBlend > 0.001) {
    animPlayer.samplePoseToHqRig(rig, animBlend);
    const activeEmote = animPlayer.getActiveEmote();
    const hasMeleeWeapon = weapon >= 1;
    if (activeEmote === 'phone') {
      setHqHumanGrip(rig, 0.16, 0.72);
    } else if (animPlayer.isFullBodyEmoteActive()) {
      setHqHumanGrip(rig, 0.16, 0.16);
    } else {
      const sprintFistL = lerpNum(0.16, 0.72, gSprint);
      const swinging = swingTimer > 0;
      setHqHumanGrip(
        rig,
        weapon === 0
          ? Math.max(sprintFistL, swinging ? 0.85 : 0.48 + takeoff * 0.22)
          : Math.min(1, sprintFistL + takeoff * 0.32 + land * 0.28),
        hasMeleeWeapon
          ? 1.0
          : Math.max(sprintFistL, swinging ? 0.88 : 0.48 + takeoff * 0.15)
      );
    }
    if (!animPlayer.hasFullBodyOverride() && !sliding && stance === 'stand' && (air > 0.02 || land > 0.02)) {
      const stretchY = 1 + takeoff * 0.055 * air - land * 0.075;
      const clampedSY = Math.max(0.90, Math.min(1.06, stretchY));
      const scaleXZ = 1 / Math.sqrt(clampedSY);
      rig.model.scale.set(scaleXZ, clampedSY, scaleXZ);
    }
  }

  let shoeShadowAir = air;
  if (animReady && animPlayer) {
    const baseId = animPlayer.getBaseClipId();
    const hipsDeltaY = animPlayer.getFinalHipsDeltaY();
    if (
      baseId === 'roll' ||
      baseId === 'hit_knockback' ||
      baseId === 'get_up' ||
      baseId === 'prone_idle' ||
      baseId === 'prone_crawl' ||
      baseId === 'slide' ||
      stance === 'prone' ||
      sliding ||
      hipsDeltaY < -0.45
    ) {
      shoeShadowAir = 1;
    }
  } else if (stance === 'prone' || sliding) {
    shoeShadowAir = 1;
  }
  if (wand && (wand.wandCollapse > 0 || wand.wandSlow > 0)) {
    const env = applyHqHumanWandStatus(rig, wand, false);
    if (env.collapseW > 0.01) {
      shoeShadowAir = Math.max(shoeShadowAir, Math.min(1, env.pelvisW * 1.4));
    }
  }

  // Soft grounded per-shoe contact shadows tracking the planted feet (hidden while prone, sliding, rolling, or collapsed)
  updateHqShoeShadows(rig, shoeShadowAir < 0.55, shoeShadowAir);
}

// ---------------------------------------------------------------------------
// AV棒 (Magic Wand) 1s Slow-Shiver & 3-Phase Natural Limp-Collapse Pose Solver
// Shared across ALL character models (Rigged GLB avatars, Pixel Voxel, Custom)
// ---------------------------------------------------------------------------

export interface WandStatusAnimState {
  /** 0..1 remaining slow intensity during the 1.0s slow debuff (0 when normal) */
  wandSlow: number;
  /** 0..1 collapse active flag/remaining ratio (>0 while collapsed for 3.0s) */
  wandCollapse: number;
  /** 0..3.0 seconds elapsed into the 3.0s collapse */
  wandCollapseElapsed: number;
  /** World time in seconds for breathing, micro-shiver & dizzy ring wave motion */
  timeSec: number;
}

export interface WandCollapseEnvelope {
  /** True when either slow or collapse animation is active */
  active: boolean;
  /** 0..1 smooth 1s slow shiver intensity (zeroed while collapsed) */
  slowEnv: number;
  /** 0..1 master collapse weight */
  collapseW: number;
  /** 0..1 staggered knee-buckling weight (leads Phase 1, trails Phase 3) */
  kneeW: number;
  /** 0..1 staggered pelvis/hip drop & side-roll weight */
  pelvisW: number;
  /** 0..1 staggered spine/torso slump weight */
  torsoW: number;
  /** 0..1 staggered limp arm splay weight */
  armsW: number;
  /** 0..1 staggered head droop weight (secondary inertia: drops last, lifts last) */
  headW: number;
  /** 0..1 weight while lying limp on the ground (Phase 2: 0.48..2.45s) */
  limpGroundW: number;
  /** 0..1 Phase 3 arm-brace push-up bell curve peaking ~2.62s */
  bracePush: number;
  /** Subtle cushioned settle impulse right as hips meet the ground (~0.40..0.54s) */
  settleBounce: number;
  /** Organic ~1.6 Hz heavy breathing wave while limp on ground */
  breath: number;
  /** High-frequency (~19-22 Hz) tingle micro-shiver X/Y/Z components */
  shiverX: number;
  shiverY: number;
  shiverZ: number;
  /** Low-frequency head wobble for weakened slow state */
  headWobble: number;
  /** 0..1 motorcycle side-tilt weight (~22 deg) while collapsed in riding mode */
  bikeTiltW: number;
  /** 0..1 smooth sideways off-saddle slide arc for riding collapse */
  slideOutT: number;
  /** 0..1 opacity/visibility envelope for pinkish-white dizzy/tingle wave rings */
  dizzyAlpha: number;
}

export function createWandCollapseEnvelope(): WandCollapseEnvelope {
  return {
    active: false,
    slowEnv: 0,
    collapseW: 0,
    kneeW: 0,
    pelvisW: 0,
    torsoW: 0,
    armsW: 0,
    headW: 0,
    limpGroundW: 0,
    bracePush: 0,
    settleBounce: 0,
    breath: 0,
    shiverX: 0,
    shiverY: 0,
    shiverZ: 0,
    headWobble: 0,
    bikeTiltW: 0,
    slideOutT: 0,
    dizzyAlpha: 0,
  };
}

function cubicInOut01(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / Math.max(0.0001, edge1 - edge0));
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) * 0.5;
}

const _sharedWandEnv = createWandCollapseEnvelope();

/**
 * Evaluates staggered anatomical weights for the 3-phase limp-collapse (0..3.0s)
 * and 1s slow-shiver state. Zero allocations when `out` is provided.
 *
 * Phase 1 (0.00s - 0.48s): Knees buckle first -> pelvis sinks & rolls -> torso curls -> arms splay -> head droops last.
 * Phase 2 (0.48s - 2.45s): Limp on ground with ~1.6 Hz heavy breathing + decaying residual micro-shiver + dizzy rings.
 * Phase 3 (2.45s - 3.00s): Arms brace & push off ground -> pelvis/torso rise -> knees unbend -> head raises last -> 0 at 3.00s.
 */
export function evaluateWandCollapseEnvelope(
  wandSlow: number,
  wandCollapse: number,
  wandCollapseElapsed: number | undefined,
  timeSec: number,
  out: WandCollapseEnvelope = _sharedWandEnv
): WandCollapseEnvelope {
  const collapseActive = wandCollapse > 0.0001;
  const rawSlow = !collapseActive && wandSlow > 0.0001 ? clamp01(wandSlow) : 0;
  // Crisp punchy onset for 1s slow with smooth tail fade
  const slowEnv = rawSlow > 0 ? Math.pow(rawSlow, 0.58) : 0;

  if (!collapseActive && slowEnv <= 0) {
    out.active = false;
    out.slowEnv = 0;
    out.collapseW = 0;
    out.kneeW = 0;
    out.pelvisW = 0;
    out.torsoW = 0;
    out.armsW = 0;
    out.headW = 0;
    out.limpGroundW = 0;
    out.bracePush = 0;
    out.settleBounce = 0;
    out.breath = 0;
    out.shiverX = 0;
    out.shiverY = 0;
    out.shiverZ = 0;
    out.headWobble = 0;
    out.bikeTiltW = 0;
    out.slideOutT = 0;
    out.dizzyAlpha = 0;
    return out;
  }

  out.active = true;
  out.slowEnv = slowEnv;

  // Derive elapsed cleanly even if a remote sync packet only supplied remaining ratio `wandCollapse`
  const e = collapseActive
    ? Math.max(
        0,
        Math.min(
          3.0,
          wandCollapseElapsed !== undefined && Number.isFinite(wandCollapseElapsed)
            ? wandCollapseElapsed
            : (1 - clamp01(wandCollapse)) * 3.0
        )
      )
    : 0;

  if (collapseActive) {
    // Staggered anatomical chain for Phase 1 fall (0..0.48s) and Phase 3 push-up recovery (2.45..3.00s)
    const kneeDown = cubicInOut01(0.0, 0.24, e);
    const pelvisDown = cubicInOut01(0.06, 0.42, e);
    const torsoDown = cubicInOut01(0.10, 0.46, e);
    const armsDown = cubicInOut01(0.12, 0.48, e);
    const headDown = cubicInOut01(0.15, 0.52, e);

    const armsUp = 1 - cubicInOut01(2.45, 2.86, e);
    const pelvisUp = 1 - cubicInOut01(2.50, 2.94, e);
    const torsoUp = 1 - cubicInOut01(2.54, 2.96, e);
    const kneeUp = 1 - cubicInOut01(2.56, 2.98, e);
    const headUp = 1 - cubicInOut01(2.62, 3.0, e);

    out.kneeW = Math.min(kneeDown, kneeUp);
    out.pelvisW = Math.min(pelvisDown, pelvisUp);
    out.torsoW = Math.min(torsoDown, torsoUp);
    out.armsW = Math.min(armsDown, armsUp);
    out.headW = Math.min(headDown, headUp);
    out.collapseW = Math.max(out.kneeW, out.pelvisW, out.torsoW, out.armsW, out.headW);

    // Limp-on-ground plateau (0.44..2.48s)
    const limpIn = smoothstep01(0.38, 0.56, e);
    const limpOut = 1 - smoothstep01(2.38, 2.58, e);
    out.limpGroundW = limpIn * limpOut;

    // Subtle soft-tissue cushioned settle right when hips/shoulder touch asphalt (~0.38..0.54s)
    if (e > 0.38 && e < 0.54) {
      const st = (e - 0.38) / 0.16;
      out.settleBounce = Math.sin(st * Math.PI) * 0.055;
    } else {
      out.settleBounce = 0;
    }

    // Phase 3 arm-brace push-up bell curve (2.45..2.80s, peaks ~2.62s)
    if (e > 2.45 && e < 2.82) {
      const bt = (e - 2.45) / 0.37;
      out.bracePush = Math.sin(bt * Math.PI);
    } else {
      out.bracePush = 0;
    }

    // Natural ~1.6 Hz heavy breathing (asymmetric inhale/exhale) while slumped on ground
    const bOmega = timeSec * (Math.PI * 2 * 1.6);
    out.breath = (0.72 * Math.sin(bOmega) + 0.24 * Math.sin(bOmega * 2 - 0.55)) * out.limpGroundW;

    // Residual post-vibration micro-shiver (~19-21 Hz) gently subsiding during Phase 2
    const residualDecay = 1 - 0.52 * clamp01((e - 0.48) / 1.97);
    const episodic = 0.55 + 0.45 * Math.sin(timeSec * 3.4);
    const resAmp = out.limpGroundW * residualDecay * episodic * 0.52 + (1 - out.limpGroundW) * out.collapseW * 0.22;
    out.shiverX = Math.sin(timeSec * 124.0) * resAmp;
    out.shiverY = Math.sin(timeSec * 116.0 + 1.3) * resAmp;
    out.shiverZ = Math.cos(timeSec * 136.0 + 0.8) * resAmp;
    out.headWobble = Math.sin(timeSec * 2.4) * out.limpGroundW;

    // Riding-mode bike lean (~22 deg) & smooth off-saddle sideways slide arc
    const slideIn = cubicInOut01(0.03, 0.44, e);
    const slideOut = 1 - cubicInOut01(2.48, 2.96, e);
    out.slideOutT = Math.min(slideIn, slideOut);
    const tiltIn = cubicInOut01(0.05, 0.48, e);
    const tiltOut = 1 - cubicInOut01(2.46, 2.98, e);
    out.bikeTiltW = Math.min(tiltIn, tiltOut);

    // Dizzy wave rings smoothly fade in during Phase 1 and fade out cleanly during Phase 3
    const dizzyIn = smoothstep01(0.18, 0.52, e);
    const dizzyOut = 1 - smoothstep01(2.42, 2.88, e);
    out.dizzyAlpha = dizzyIn * dizzyOut;
  } else {
    // 1s Slow Shiver state (hits 1..4)
    out.collapseW = 0;
    out.kneeW = 0;
    out.pelvisW = 0;
    out.torsoW = 0;
    out.armsW = 0;
    out.headW = 0;
    out.limpGroundW = 0;
    out.bracePush = 0;
    out.settleBounce = 0;
    out.breath = 0;
    out.bikeTiltW = 0;
    out.slideOutT = 0;
    // High-frequency ~19-22 Hz tingle shiver
    out.shiverX = Math.sin(timeSec * 126.0) * slowEnv;
    out.shiverY = Math.sin(timeSec * 118.0 + 1.6) * slowEnv;
    out.shiverZ = Math.cos(timeSec * 138.0 + 0.9) * slowEnv;
    out.headWobble = Math.sin(timeSec * 14.5) * slowEnv;
    out.dizzyAlpha = slowEnv * 0.52;
  }

  return out;
}

const _tmpWandTargetQ = new THREE.Quaternion();
const _tmpWandEuler = new THREE.Euler();
const _tmpWandGroundPt = new THREE.Vector3();

function slerpBoneEulerTarget(
  rig: HqHumanRig,
  name: string,
  rx: number,
  ry: number,
  rz: number,
  weight: number
): void {
  if (weight <= 0.0001) return;
  const key = name.replace(/[^a-z0-9]/gi, '').toLowerCase();
  const b = rig.bones[key];
  const rq = rig.restQuats[key];
  if (!b || !rq) return;
  _tmpWandEuler.set(rx, ry, rz, 'XYZ');
  _tmpWandTargetQ.setFromEuler(_tmpWandEuler);
  _tmpWandTargetQ.premultiply(rq);
  if (weight >= 0.999) {
    b.quaternion.copy(_tmpWandTargetQ);
  } else {
    b.quaternion.slerp(_tmpWandTargetQ, weight);
  }
}

function applyBoneEulerAdditive(
  rig: HqHumanRig,
  name: string,
  rx: number,
  ry: number,
  rz: number
): void {
  const key = name.replace(/[^a-z0-9]/gi, '').toLowerCase();
  const b = rig.bones[key];
  if (!b) return;
  _tmpWandEuler.set(rx, ry, rz, 'XYZ');
  _tmpWandTargetQ.setFromEuler(_tmpWandEuler);
  b.quaternion.multiply(_tmpWandTargetQ);
}

const _GROUND_CONTACT_BONES: readonly { key: string; radius: number }[] = [
  { key: 'hips', radius: 0.145 },
  { key: 'torso', radius: 0.145 },
  { key: 'chest', radius: 0.155 },
  { key: 'head', radius: 0.175 },
  { key: 'upperlegr', radius: 0.10 },
  { key: 'upperlegl', radius: 0.10 },
  { key: 'lowerlegr', radius: 0.085 },
  { key: 'lowerlegl', radius: 0.085 },
  { key: 'footr', radius: 0.065 },
  { key: 'footl', radius: 0.065 },
  { key: 'lowerarmr', radius: 0.06 },
  { key: 'handr', radius: 0.055 },
];

/**
 * Computes the Head bone's current position in `rig.root` local space so floating
 * dizzy/tingle wave rings track directly above the character's head even while slumped on ground.
 */
export function getHqHumanHeadLocalPos(rig: HqHumanRig, out: THREE.Vector3): boolean {
  const head = rig.bones['head'] ?? rig.bones['neck'] ?? rig.bones['chest'];
  if (!head) return false;
  rig.root.updateMatrixWorld(true);
  head.getWorldPosition(out);
  rig.root.worldToLocal(out);
  return true;
}

/**
 * Applies physically-grounded 1s Slow-Shiver OR 3-Phase Organic Limp-Collapse
 * directly onto any rigged GLB `HqHumanRig` (`avatar_0..11.glb` & `character_human.glb`),
 * with bone-sampled ground clamping so the character rests cleanly ON the asphalt (zero clipping, zero floating).
 */
export function applyHqHumanWandStatus(
  rig: HqHumanRig,
  wand: WandStatusAnimState | undefined,
  isRiding: boolean,
  envOut: WandCollapseEnvelope = _sharedWandEnv
): WandCollapseEnvelope {
  const env = evaluateWandCollapseEnvelope(
    wand?.wandSlow ?? 0,
    wand?.wandCollapse ?? 0,
    wand?.wandCollapseElapsed,
    wand?.timeSec ?? 0,
    envOut
  );
  if (!env.active) return env;

  // --- A. 1-SECOND SLOW SHIVER STATE (hits 1..4) ---
  if (env.collapseW <= 0.0001 && env.slowEnv > 0.0001) {
    const s = env.slowEnv;
    const sx = env.shiverX;
    const sy = env.shiverY;
    const sz = env.shiverZ;
    const wob = env.headWobble;

    // Subtle knee-weakened crouch & torso hunch + 19-22 Hz tingle micro-tremor
    applyBoneEulerAdditive(rig, 'Hips', 0.08 * s, sy * 0.025, sz * 0.032);
    applyBoneEulerAdditive(rig, 'Abdomen', 0.07 * s + sx * 0.02, sy * 0.022, sz * 0.028);
    applyBoneEulerAdditive(rig, 'Torso', 0.11 * s + sx * 0.032, sy * 0.028, sz * 0.042);
    applyBoneEulerAdditive(rig, 'Chest', 0.08 * s + sx * 0.036, -sy * 0.025, sz * 0.038);
    applyBoneEulerAdditive(rig, 'Neck', 0.09 * s + sx * 0.03, wob * 0.06, wob * 0.07 + sz * 0.04);
    applyBoneEulerAdditive(rig, 'Head', 0.15 * s + sx * 0.055, wob * 0.14, wob * 0.15 + sz * 0.065);

    if (!isRiding) {
      // Weakened knees soften & dip gently on foot
      applyBoneEulerAdditive(rig, 'UpperLeg.L', -0.04 * s, 0, 0.18 * s + sx * 0.022);
      applyBoneEulerAdditive(rig, 'LowerLeg.L', 0.34 * s, 0, 0);
      applyBoneEulerAdditive(rig, 'UpperLeg.R', -0.04 * s, 0, -0.18 * s - sx * 0.022);
      applyBoneEulerAdditive(rig, 'LowerLeg.R', 0.34 * s, 0, 0);
      rig.model.position.y -= 0.075 * s;
    }

    // Arms tremble & draw slightly weak
    applyBoneEulerAdditive(rig, 'UpperArm.L', 0.12 * s + sx * 0.055, -0.08 * s, -0.14 * s + sz * 0.05);
    applyBoneEulerAdditive(rig, 'LowerArm.L', 0, 0, -0.22 * s + sz * 0.065);
    applyBoneEulerAdditive(rig, 'Hand.L', sx * 0.09, 0, sz * 0.09);

    applyBoneEulerAdditive(rig, 'UpperArm.R', 0.12 * s - sx * 0.055, 0.08 * s, 0.14 * s - sz * 0.05);
    applyBoneEulerAdditive(rig, 'LowerArm.R', 0, 0, 0.22 * s - sz * 0.065);
    applyBoneEulerAdditive(rig, 'Hand.R', -sx * 0.09, 0, -sz * 0.09);

    // Micro lateral shiver jitter in root-local X
    rig.model.position.x += sx * 0.014;
    return env;
  }

  // --- B. 3-PHASE NATURAL LIMP COLLAPSE (0.00s - 3.00s) ---
  const kw = env.kneeW;
  const pw = env.pelvisW;
  const tw = env.torsoW;
  const aw = env.armsW;
  const hw = env.headW;
  const brace = env.bracePush;
  const breath = env.breath;
  const sx = env.shiverX;
  const sz = env.shiverZ;
  const limp = env.limpGroundW;
  const settle = env.settleBounce;

  // 1. Pelvis / Hips: knees buckle vertically FIRST, then hips settle & roll naturally (~76 deg) onto right hip/side
  //    in a relaxed 3/4 side-front slump (NEVER a rigid wooden plank!)
  const hipPitch = 0.38 - brace * 0.18 + settle * 0.5;
  const hipYaw = -0.22;
  const hipRoll = 1.32 - brace * 0.26 + settle * 0.4;
  slerpBoneEulerTarget(rig, 'Hips', hipPitch, hipYaw, hipRoll, pw);

  // 2. Spine chain: organic forward curl & side sag + 1.6 Hz heavy breathing chest expansion + Phase 3 push-up arch
  slerpBoneEulerTarget(
    rig,
    'Abdomen',
    0.24 - brace * 0.12 + breath * 0.032,
    0.10,
    0.08 + sz * 0.015,
    tw
  );
  slerpBoneEulerTarget(
    rig,
    'Torso',
    0.34 - brace * 0.22 + breath * 0.055 + sx * 0.018,
    0.16,
    0.12 + sz * 0.022,
    tw
  );
  slerpBoneEulerTarget(
    rig,
    'Chest',
    0.22 - brace * 0.16 + breath * 0.072 + sx * 0.022,
    0.12,
    0.06 + sz * 0.022,
    tw
  );

  // 3. Neck & Head: secondary inertia droop (drops last, raises last) + subtle drowsy breathing & residual micro-shiver
  slerpBoneEulerTarget(
    rig,
    'Neck',
    0.22 - brace * 0.14 - breath * 0.022 + sx * 0.032,
    -0.16,
    0.22 + sz * 0.035,
    hw
  );
  slerpBoneEulerTarget(
    rig,
    'Head',
    0.30 - brace * 0.20 - breath * 0.036 + sx * 0.06,
    -0.30 + env.headWobble * 0.055,
    0.34 + sz * 0.065,
    hw
  );

  // 4. Legs: buckle FIRST with cubic ease-in-out, then rest asymmetrically bent & relaxed on the asphalt
  //    Right leg (bottom leg on ground): ~48 deg forward thigh, ~86 deg relaxed knee bend
  //    Left leg (top leg): slightly more curled forward (~58 deg thigh, ~102 deg knee bend) -> zero leg clipping!
  const earlyKneelR = (1 - pw) * 0.25;
  slerpBoneEulerTarget(
    rig,
    'UpperLeg.R',
    -0.22 - earlyKneelR * 0.2,
    0.14 * pw,
    -(0.72 + 0.12 * pw - brace * 0.12),
    kw
  );
  slerpBoneEulerTarget(rig, 'LowerLeg.R', 1.48 + earlyKneelR * 0.45 - brace * 0.18, 0, 0, kw);
  slerpBoneEulerTarget(rig, 'Foot.R', 0.44 * pw + 0.15 * (1 - pw), 0, 0, kw);

  slerpBoneEulerTarget(
    rig,
    'UpperLeg.L',
    -0.34 - earlyKneelR * 0.22,
    -0.18 * pw,
    0.96 - brace * 0.16,
    kw
  );
  slerpBoneEulerTarget(rig, 'LowerLeg.L', 1.74 + earlyKneelR * 0.35 - brace * 0.22, 0, 0, kw);
  slerpBoneEulerTarget(rig, 'Foot.L', 0.48 * pw + 0.15 * (1 - pw), 0, 0, kw);

  // 5. Arms: drop limply outward to break the slump & rest on the ground; pull under chest to brace/push up in Phase 3!
  //    Right arm (bottom/ground-side arm): extends forward-outward along asphalt, elbow gently bent
  const armR_rx = lerpNum(-0.46, -0.78, brace) + breath * 0.025;
  const armR_ry = lerpNum(-0.18, 0.14, brace);
  const armR_rz = lerpNum(0.84, 1.06, brace);
  slerpBoneEulerTarget(rig, 'UpperArm.R', armR_rx, armR_ry, armR_rz, aw);
  slerpBoneEulerTarget(rig, 'LowerArm.R', 0, 0.24 * (1 - brace), 0.58 + brace * 0.42 + sz * 0.04, aw);
  slerpBoneEulerTarget(rig, 'Hand.R', sx * 0.11, 0, -0.18 * limp + sz * 0.12, aw);

  //    Left arm (top arm): draped limply forward-down toward asphalt ahead of chest, gently heaving with breath
  const armL_rx = lerpNum(-0.76, -0.58, brace) + breath * 0.065;
  const armL_ry = lerpNum(0.24, -0.18, brace);
  const armL_rz = lerpNum(-0.72, -1.04, brace);
  slerpBoneEulerTarget(rig, 'UpperArm.L', armL_rx, armL_ry, armL_rz, aw);
  slerpBoneEulerTarget(rig, 'LowerArm.L', 0, -0.22 * (1 - brace), -0.56 - brace * 0.48 - sz * 0.04, aw);
  slerpBoneEulerTarget(rig, 'Hand.L', -sx * 0.11, 0, 0.18 * limp - sz * 0.12, aw);

  // Relax fingers slightly limp while collapsed on ground
  if (limp > 0.05) {
    const gripRelax = lerpNum(0.55, 0.12, limp);
    setHqHumanGrip(rig, gripRelax, isRiding ? 0.35 : gripRelax);
  }

  // 6. Exact Ground-Contact Vertical Solver (zero asphalt clipping, zero floating across ALL GLB avatars!)
  //    First apply smooth expected drop during knee buckling & hip roll, then measure actual lowest bone
  //    in `rig.root` local space and pin the lowest anatomical surface cleanly at y = 0.015m!
  const origModelY = rig.model.position.y;
  const buckleDrop = -0.24 * kw * (1 - pw) - 0.66 * pw - settle * 0.25 + brace * 0.14;
  rig.model.position.y = lerpNum(origModelY, buckleDrop, Math.max(kw, pw));
  rig.model.position.x = sx * 0.008 * limp;
  rig.model.scale.set(1, 1, 1);

  // Ground lock ramps cleanly to 1.0 as soon as knees buckle (on-foot) or as rider lands beside bike (riding)
  const groundLockW = isRiding ? smoothstep01(0.18, 0.82, pw) : clamp01(Math.max(kw, pw));
  if (groundLockW > 0.01) {
    rig.root.updateMatrixWorld(true);
    let minSurfaceY = Infinity;
    for (let i = 0; i < _GROUND_CONTACT_BONES.length; i++) {
      const entry = _GROUND_CONTACT_BONES[i];
      const b = rig.bones[entry.key];
      if (!b) continue;
      b.getWorldPosition(_tmpWandGroundPt);
      rig.root.worldToLocal(_tmpWandGroundPt);
      const surfaceY = _tmpWandGroundPt.y - entry.radius;
      if (surfaceY < minSurfaceY) {
        minSurfaceY = surfaceY;
      }
    }
    if (Number.isFinite(minSurfaceY)) {
      const targetGroundY = 0.015;
      const correction = (targetGroundY - minSurfaceY) * groundLockW;
      rig.model.position.y += correction;
    }
  }

  return env;
}

// ---------------------------------------------------------------------------
// Pinkish-White Dizzy / Tingle Wave Rings Effect (shared by Riding & On-Foot)
// ---------------------------------------------------------------------------

let _wandRingGeoOuter: THREE.TorusGeometry | null = null;
let _wandRingGeoMid: THREE.TorusGeometry | null = null;
let _wandRingGeoInner: THREE.TorusGeometry | null = null;
let _wandSparkGeo: THREE.OctahedronGeometry | null = null;

function getWandDizzyGeos() {
  if (!_wandRingGeoOuter) {
    _wandRingGeoOuter = new THREE.TorusGeometry(0.31, 0.014, 8, 28);
    _wandRingGeoOuter.rotateX(Math.PI / 2);
    _wandRingGeoMid = new THREE.TorusGeometry(0.23, 0.012, 8, 24);
    _wandRingGeoMid.rotateX(Math.PI / 2);
    _wandRingGeoInner = new THREE.TorusGeometry(0.15, 0.010, 8, 20);
    _wandRingGeoInner.rotateX(Math.PI / 2);
    _wandSparkGeo = new THREE.OctahedronGeometry(0.032, 0);
  }
  return {
    outer: _wandRingGeoOuter,
    mid: _wandRingGeoMid!,
    inner: _wandRingGeoInner!,
    spark: _wandSparkGeo!,
  };
}

/**
 * Delicate floating pinkish-white dizzy / tingle wave rings + orbiting pastel sparkles
 * that hover gently above the character's head during 1s slow-shiver and 3s limp collapse.
 */
export class WandDizzyEffect {
  readonly group = new THREE.Group();
  private readonly rings: THREE.Mesh[];
  private readonly ringMats: THREE.MeshBasicMaterial[];
  private readonly sparks: THREE.Mesh[];
  private readonly sparkMat: THREE.MeshBasicMaterial;

  constructor() {
    const geos = getWandDizzyGeos();
    const ringSpecs = [
      { geo: geos.inner, color: 0xfff3f8 },
      { geo: geos.mid, color: 0xffb8d4 },
      { geo: geos.outer, color: 0xffd9ea },
    ] as const;

    this.rings = [];
    this.ringMats = [];
    for (let i = 0; i < ringSpecs.length; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: ringSpecs[i].color,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        fog: false,
        blending: THREE.AdditiveBlending,
      });
      const mesh = new THREE.Mesh(ringSpecs[i].geo, mat);
      mesh.renderOrder = 10;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.rings.push(mesh);
      this.ringMats.push(mat);
    }

    this.sparkMat = new THREE.MeshBasicMaterial({
      color: 0xffe6f2,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: false,
      blending: THREE.AdditiveBlending,
    });
    this.sparks = [];
    for (let i = 0; i < 3; i++) {
      const sp = new THREE.Mesh(geos.spark, this.sparkMat);
      sp.renderOrder = 11;
      sp.frustumCulled = false;
      this.group.add(sp);
      this.sparks.push(sp);
    }

    this.group.visible = false;
  }

  update(env: WandCollapseEnvelope, headX: number, headY: number, headZ: number, timeSec: number): void {
    const alpha = env.dizzyAlpha;
    if (!env.active || alpha <= 0.01) {
      this.group.visible = false;
      return;
    }

    this.group.visible = true;
    const isCollapse = env.collapseW > 0.01;
    // Hover cleanly above the character's head (slightly lower & tighter during slow-shiver, airy floating wave rings during collapse)
    const hoverY = isCollapse ? 0.30 : 0.24;
    this.group.position.set(headX, headY + hoverY, headZ);

    for (let i = 0; i < this.rings.length; i++) {
      const ring = this.rings[i];
      const mat = this.ringMats[i];
      // Continuous soft upward-rippling tingle wave phase per ring
      const speed = isCollapse ? 1.35 : 2.8;
      const cycle = (timeSec * speed + i / this.rings.length) % 1;
      const fadeWave = Math.sin(cycle * Math.PI);
      const scale = isCollapse ? 0.65 + cycle * 0.72 : 0.72 + cycle * 0.42;
      ring.scale.set(scale, 1, scale);
      ring.position.set(
        Math.sin(timeSec * 3.4 + i * 2.1) * (isCollapse ? 0.045 : 0.025),
        (cycle - 0.35) * (isCollapse ? 0.34 : 0.22),
        Math.cos(timeSec * 3.1 + i * 1.9) * (isCollapse ? 0.045 : 0.025)
      );
      ring.rotation.set(
        Math.sin(timeSec * 2.6 + i * 1.4) * 0.16,
        timeSec * (1.8 + i * 0.45),
        Math.cos(timeSec * 2.3 + i * 1.7) * 0.16
      );
      mat.opacity = alpha * fadeWave * (isCollapse ? 0.78 : 0.56);
    }

    this.sparkMat.opacity = alpha * (isCollapse ? 0.88 : 0.65);
    for (let i = 0; i < this.sparks.length; i++) {
      const sp = this.sparks[i];
      const ang = timeSec * (isCollapse ? 3.2 : 5.6) + (i * Math.PI * 2) / this.sparks.length;
      const rad = (isCollapse ? 0.30 : 0.25) + Math.sin(timeSec * 4.2 + i) * 0.04;
      sp.position.set(
        Math.cos(ang) * rad,
        0.04 + Math.sin(timeSec * 5.0 + i * 2.1) * 0.075,
        Math.sin(ang) * rad
      );
      const s = 0.75 + 0.35 * Math.sin(timeSec * 9.0 + i * 1.9);
      sp.scale.setScalar(s);
      sp.rotation.set(timeSec * 3.5, ang, timeSec * 2.2);
    }
  }

  dispose(): void {
    for (const m of this.ringMats) m.dispose();
    this.sparkMat.dispose();
  }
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
