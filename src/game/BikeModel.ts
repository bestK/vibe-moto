import * as THREE from 'three';
import { getLang, type Lang } from '../i18n';
import {
  BoxSpec,
  getAvatarCharacterModel,
  getSharedBasicVertexMat,
  getSharedVertexColorMat,
  mergeColoredBoxes,
} from './AvatarModels';
import { getChinaAtlas } from './ChinaTextures';
import {
  buildCustomAvatarCharacterModel,
  CustomAvatarSkin,
  getCustomSkinKey,
  getCustomSkinVersion,
  getPeerCustomSkin,
} from './CustomAvatarSystem';
import { AVATAR_COUNT, getAvatarVersion } from './PixelAvatars';
import { drawNameplateCanvas, getPixelAtlas } from './PixelTextures';
import {
  cloneCustomWeaponMesh,
  cloneHqDeliveryBox,
  cloneHqHumanCharacter,
  cloneHqSuperbike,
  ensureHqAvatarLoaded,
  poseHqHumanRiding,
  setHqHumanWeaponVisual,
  updateHqCharacterMaterials,
  type CustomWeaponKind,
  type HqAssetBank,
  type HqCharacterPalette,
  type HqHumanRig,
} from './HqAssets';
import { getHqAtlas } from './HqTextures';
import { BIKE_PALETTES, BOT_PALETTE, BikePalette, RiderRenderState, WeaponType } from './types';

const MEITUAN_PALETTE: BikePalette = {
  name: 'MEITUAN',
  primary: '#ffc300',
  secondary: '#181920',
  jacket: '#ffc300',
  helmet: '#ffc300',
  visor: '#00f5d4',
  accent: '#181920',
};

const ELEME_PALETTE: BikePalette = {
  name: 'ELEME',
  primary: '#0091ff',
  secondary: '#edf2f4',
  jacket: '#0091ff',
  helmet: '#0091ff',
  visor: '#ffd166',
  accent: '#ffffff',
};

function parseHexColor(cssHex: string): number {
  return Number.parseInt(cssHex.startsWith('#') ? cssHex.slice(1) : cssHex, 16) || 0xffffff;
}

/**
 * Merges left + right dual outer/inner exhaust flame cones into a single 1-draw-call BufferGeometry.
 */
function buildDualFlameGeometry(outerHex: number, innerHex: number): THREE.BufferGeometry {
  const specs: readonly { x: number; radius: number; height: number; zOff: number; color: number }[] = [
    { x: -0.26, radius: 0.14, height: 0.95, zOff: 0.45, color: outerHex },
    { x: -0.26, radius: 0.08, height: 0.56, zOff: 0.27, color: innerHex },
    { x: 0.26, radius: 0.14, height: 0.95, zOff: 0.45, color: outerHex },
    { x: 0.26, radius: 0.08, height: 0.56, zOff: 0.27, color: innerHex },
  ];

  const geos: THREE.BufferGeometry[] = [];
  let totalVerts = 0;
  let totalIndices = 0;

  for (let i = 0; i < specs.length; i++) {
    const s = specs[i];
    const g = new THREE.ConeGeometry(s.radius, s.height, 5);
    g.rotateX(Math.PI / 2);
    g.translate(s.x, 0, s.zOff);
    geos.push(g);
    totalVerts += g.attributes.position.count;
    totalIndices += g.index!.count;
  }

  const positions = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 3);
  const indices = new Uint16Array(totalIndices);
  const tmpColor = new THREE.Color();

  let vOff = 0;
  let iOff = 0;
  for (let i = 0; i < geos.length; i++) {
    const g = geos[i];
    const posArr = g.attributes.position.array as Float32Array;
    const idxArr = g.index!.array;
    const vCount = g.attributes.position.count;

    positions.set(posArr, vOff * 3);
    tmpColor.setHex(specs[i].color);
    for (let v = 0; v < vCount; v++) {
      const ci = (vOff + v) * 3;
      colors[ci] = tmpColor.r;
      colors[ci + 1] = tmpColor.g;
      colors[ci + 2] = tmpColor.b;
    }

    for (let k = 0; k < idxArr.length; k++) {
      indices[iOff + k] = idxArr[k] + vOff;
    }

    vOff += vCount;
    iOff += idxArr.length;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  return merged;
}

function buildDeliveryUpper(role: 'meituan' | 'eleme', includeArms: boolean): THREE.BufferGeometry {
  const isMeituan = role === 'meituan';
  const jacketHex = isMeituan ? 0xffc300 : 0x0091ff;
  const stripeHex = isMeituan ? 0x181920 : 0xffffff;
  const parts: BoxSpec[] = [
    { w: 0.48, h: 0.58, d: 0.32, x: 0, y: 0.28, z: -0.05, rx: -0.42, color: jacketHex },
    { w: 0.16, h: 0.5, d: 0.05, x: 0, y: 0.28, z: 0.11, rx: -0.42, color: stripeHex },
    { w: 0.36, h: 0.36, d: 0.38, x: 0, y: 0.7, z: -0.22, color: jacketHex },
  ];
  if (isMeituan) {
    parts.push(
      { w: 0.08, h: 0.24, d: 0.08, x: -0.12, y: 1.0, z: -0.2, rz: 0.24, color: 0xffc300 },
      { w: 0.08, h: 0.24, d: 0.08, x: 0.12, y: 1.0, z: -0.2, rz: -0.24, color: 0xffc300 }
    );
  } else {
    parts.push(
      { w: 0.24, h: 0.12, d: 0.07, x: -0.24, y: 0.82, z: -0.18, rz: 0.32, color: 0xffffff },
      { w: 0.24, h: 0.12, d: 0.07, x: 0.24, y: 0.82, z: -0.18, rz: -0.32, color: 0xffffff }
    );
  }
  if (includeArms) {
    parts.push(
      { w: 0.15, h: 0.46, d: 0.15, x: -0.29, y: 0.3, z: -0.26, rx: 0.92, color: jacketHex },
      { w: 0.15, h: 0.46, d: 0.15, x: 0.29, y: 0.3, z: -0.26, rx: 0.92, color: jacketHex }
    );
  }
  return mergeColoredBoxes(parts);
}

// Shared static geometries (allocated once, reused by all players & bots)
let _sharedGeos: {
  wheel: THREE.CylinderGeometry;
  frontFork: THREE.BufferGeometry;
  light: THREE.BoxGeometry;
  dualFlamesNormal: THREE.BufferGeometry;
  dualFlamesRage: THREE.BufferGeometry;
  arm: THREE.BoxGeometry;
  leg: THREE.BoxGeometry;
  bat: THREE.BufferGeometry;
  chain: THREE.BufferGeometry;
  visor: THREE.BoxGeometry;
  deliveryBox: THREE.BoxGeometry;
  meituanUpperWithArms: THREE.BufferGeometry;
  meituanUpperNoArms: THREE.BufferGeometry;
  elemeUpperWithArms: THREE.BufferGeometry;
  elemeUpperNoArms: THREE.BufferGeometry;
  auraRing: THREE.RingGeometry;
  shadow: THREE.PlaneGeometry;
} | null = null;

function getSharedGeos() {
  if (_sharedGeos) return _sharedGeos;

  const wheel = new THREE.CylinderGeometry(0.35, 0.35, 0.24, 12);
  wheel.rotateZ(Math.PI / 2);

  const frontFork = mergeColoredBoxes([
    { w: 0.08, h: 0.66, d: 0.1, x: -0.18, y: 0.34, z: 0.06, rx: 0.28, color: 0x8f9bb3 },
    { w: 0.08, h: 0.66, d: 0.1, x: 0.18, y: 0.34, z: 0.06, rx: 0.28, color: 0x8f9bb3 },
    { w: 0.76, h: 0.08, d: 0.08, x: 0, y: 0.68, z: 0.16, color: 0x1a1c26 },
  ]);

  const bat = mergeColoredBoxes([
    { w: 0.07, h: 0.36, d: 0.07, x: 0, y: -0.15, z: 0, color: 0x1a1c26 },
    { w: 0.13, h: 0.54, d: 0.13, x: 0, y: -0.58, z: 0, color: 0xd4a373 },
    { w: 0.18, h: 0.08, d: 0.18, x: 0, y: -0.74, z: 0, color: 0x8f9bb3 },
  ]);

  const chainParts: BoxSpec[] = [];
  for (let i = 0; i < 7; i++) {
    chainParts.push({
      w: 0.1,
      h: 0.14,
      d: 0.1,
      x: 0,
      y: -0.14 * (i + 1),
      z: 0,
      ry: (i % 2) * (Math.PI / 2),
      color: 0xd8e2ec,
    });
  }
  chainParts.push({ w: 0.18, h: 0.18, d: 0.18, x: 0, y: -1.1, z: 0, color: 0x8f9bb3 });
  const chain = mergeColoredBoxes(chainParts);

  const shadow = new THREE.PlaneGeometry(1.15, 2.35);
  shadow.rotateX(-Math.PI / 2);

  const auraRing = new THREE.RingGeometry(0.95, 1.35, 16);
  auraRing.rotateX(-Math.PI / 2);

  _sharedGeos = {
    wheel,
    frontFork,
    light: new THREE.BoxGeometry(0.28, 0.12, 0.08),
    dualFlamesNormal: buildDualFlameGeometry(0x00e5ff, 0xffbe0b),
    dualFlamesRage: buildDualFlameGeometry(0xff2a54, 0xffbe0b),
    arm: new THREE.BoxGeometry(0.15, 0.46, 0.15),
    leg: new THREE.BoxGeometry(0.18, 0.52, 0.2),
    bat,
    chain,
    visor: new THREE.BoxGeometry(0.34, 0.14, 0.12),
    deliveryBox: new THREE.BoxGeometry(0.56, 0.56, 0.56),
    meituanUpperWithArms: buildDeliveryUpper('meituan', true),
    meituanUpperNoArms: buildDeliveryUpper('meituan', false),
    elemeUpperWithArms: buildDeliveryUpper('eleme', true),
    elemeUpperNoArms: buildDeliveryUpper('eleme', false),
    auraRing,
    shadow,
  };
  return _sharedGeos;
}

// Cached merged bike bodies (11 static parts including idle taillight -> 1 single draw call!)
const _bikeBodyGeoCache = new Map<string, THREE.BufferGeometry>();
function getMergedBikeBodyGeo(
  primaryHex: number,
  secondaryHex: number,
  accentHex: number,
  visorHex: number
): THREE.BufferGeometry {
  const key = `${primaryHex}|${secondaryHex}|${accentHex}|${visorHex}`;
  const cached = _bikeBodyGeoCache.get(key);
  if (cached) return cached;

  const geo = mergeColoredBoxes([
    { w: 0.46, h: 0.42, d: 1.38, x: 0, y: 0.56, z: 0.04, color: secondaryHex }, // chassis
    { w: 0.48, h: 0.26, d: 0.62, x: 0, y: 0.84, z: -0.18, color: primaryHex }, // tank
    { w: 0.44, h: 0.36, d: 0.52, x: 0, y: 0.8, z: -0.68, rx: 0.16, color: primaryHex }, // nose
    { w: 0.14, h: 0.38, d: 0.54, x: 0, y: 0.81, z: -0.68, rx: 0.16, color: accentHex }, // racing stripe
    { w: 0.38, h: 0.24, d: 0.18, x: 0, y: 1.04, z: -0.66, rx: -0.55, color: visorHex }, // windshield
    { w: 0.38, h: 0.14, d: 0.62, x: 0, y: 0.78, z: 0.34, color: 0x1a1c26 }, // seat
    { w: 0.36, h: 0.22, d: 0.48, x: 0, y: 0.82, z: 0.78, rx: -0.18, color: primaryHex }, // tail
    { w: 0.12, h: 0.12, d: 0.72, x: -0.26, y: 0.44, z: 0.76, rx: 0.14, color: 0x8f9bb3 }, // left exhaust
    { w: 0.12, h: 0.12, d: 0.72, x: 0.26, y: 0.44, z: 0.76, rx: 0.14, color: 0x8f9bb3 }, // right exhaust
    { w: 0.28, h: 0.12, d: 0.08, x: 0, y: 0.82, z: -0.94, color: 0xfff8c5 }, // headlight
    { w: 0.28, h: 0.12, d: 0.08, x: 0, y: 0.84, z: 1.02, color: 0xc22038 }, // idle taillight
  ]);
  _bikeBodyGeoCache.set(key, geo);
  return geo;
}

// Cached merged idle legs (2 leg meshes -> 1 draw call when not kicking!)
const _idleLegsGeoCache = new Map<string, THREE.BufferGeometry>();
function getMergedIdleLegsGeo(pantsHex: number, bootsHex?: number): THREE.BufferGeometry {
  const key = `${pantsHex}|${bootsHex ?? -1}`;
  const cached = _idleLegsGeoCache.get(key);
  if (cached) return cached;
  const parts: BoxSpec[] =
    bootsHex !== undefined
      ? [
          { w: 0.18, h: 0.36, d: 0.2, x: -0.26, y: -0.11, z: -0.09, rx: 0.45, color: pantsHex },
          { w: 0.18, h: 0.36, d: 0.2, x: 0.26, y: -0.11, z: -0.09, rx: 0.45, color: pantsHex },
          { w: 0.2, h: 0.18, d: 0.24, x: -0.26, y: -0.34, z: 0.02, rx: 0.45, color: bootsHex },
          { w: 0.2, h: 0.18, d: 0.24, x: 0.26, y: -0.34, z: 0.02, rx: 0.45, color: bootsHex },
        ]
      : [
          { w: 0.18, h: 0.52, d: 0.2, x: -0.26, y: -0.18, z: -0.06, rx: 0.45, color: pantsHex },
          { w: 0.18, h: 0.52, d: 0.2, x: 0.26, y: -0.18, z: -0.06, rx: 0.45, color: pantsHex },
        ];
  const geo = mergeColoredBoxes(parts);
  _idleLegsGeoCache.set(key, geo);
  return geo;
}

// Shared pooled Lambert materials for articulated arms/legs during combat swings (0 per-bike material allocation!)
const _lambertMatCache = new Map<number, THREE.MeshLambertMaterial>();
function getCachedLambertMat(hex: number): THREE.MeshLambertMaterial {
  let mat = _lambertMatCache.get(hex);
  if (!mat) {
    mat = new THREE.MeshLambertMaterial({ color: hex, flatShading: true });
    _lambertMatCache.set(hex, mat);
  }
  return mat;
}

let _sharedWheelMat: THREE.MeshLambertMaterial | null = null;
function getSharedWheelMat(): THREE.MeshLambertMaterial {
  if (!_sharedWheelMat) {
    _sharedWheelMat = new THREE.MeshLambertMaterial({
      map: getPixelAtlas().wheel,
      flatShading: true,
    });
  }
  return _sharedWheelMat;
}

let _meituanBoxMat: THREE.MeshLambertMaterial | null = null;
let _elemeBoxMat: THREE.MeshLambertMaterial | null = null;
function getDeliveryBoxMat(role: 'meituan' | 'eleme'): THREE.MeshLambertMaterial {
  const atlas = getChinaAtlas();
  if (role === 'meituan') {
    if (!_meituanBoxMat) {
      _meituanBoxMat = new THREE.MeshLambertMaterial({ map: atlas.meituanBox, flatShading: true });
    }
    return _meituanBoxMat;
  }
  if (!_elemeBoxMat) {
    _elemeBoxMat = new THREE.MeshLambertMaterial({ map: atlas.elemeBox, flatShading: true });
  }
  return _elemeBoxMat;
}

const _shadowMat = new THREE.MeshBasicMaterial({
  color: 0x090b14,
  transparent: true,
  opacity: 0.48,
  depthWrite: false,
});
let _hqShadowMat: THREE.MeshBasicMaterial | null = null;
function getHqBikeShadowMat(): THREE.MeshBasicMaterial {
  if (!_hqShadowMat) {
    _hqShadowMat = new THREE.MeshBasicMaterial({
      map: getHqAtlas().radialShadowMap,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
  }
  return _hqShadowMat;
}
const _brakeOnMat = new THREE.MeshBasicMaterial({ color: 0xff4d6d });
const _flameMat = new THREE.MeshBasicMaterial({
  vertexColors: true,
  transparent: true,
  opacity: 0.9,
});
const _meituanVisorMat = new THREE.MeshBasicMaterial({ color: MEITUAN_PALETTE.visor });
const _elemeVisorMat = new THREE.MeshBasicMaterial({ color: ELEME_PALETTE.visor });
const _rageVisorMatA = new THREE.MeshBasicMaterial({ color: 0xff1e42 });
const _rageVisorMatB = new THREE.MeshBasicMaterial({ color: 0xff9f1c });

export class BikeVisual {
  readonly root = new THREE.Group();
  private readonly bikePivot = new THREE.Group();
  private readonly frontForkGroup = new THREE.Group();
  private readonly frontWheel: THREE.Mesh;
  private readonly rearWheel: THREE.Mesh;
  private readonly bikeBodyMesh: THREE.Mesh;
  private readonly brakeGlowMesh: THREE.Mesh;
  private readonly nitroFlameMesh: THREE.Mesh;
  private readonly shadowMesh: THREE.Mesh;
  private readonly auraMesh: THREE.Mesh;
  private readonly auraMat: THREE.MeshBasicMaterial;
  private readonly deliveryBoxMesh: THREE.Mesh;

  // Articulated rider (single-draw-call upper body + single-draw-call idle legs when cruising!)
  private readonly riderGroup = new THREE.Group();
  private readonly torsoGroup = new THREE.Group();
  private readonly upperBodyMesh: THREE.Mesh;
  private upperWithArmsGeo: THREE.BufferGeometry;
  private upperNoArmsGeo: THREE.BufferGeometry;
  private readonly charFloatMesh: THREE.Mesh;
  private readonly deliveryVisorMesh: THREE.Mesh;
  private readonly idleLegsMesh: THREE.Mesh;
  private readonly leftArmPivot = new THREE.Group();
  private readonly rightArmPivot = new THREE.Group();
  private readonly leftLegPivot = new THREE.Group();
  private readonly rightLegPivot = new THREE.Group();
  private readonly armLMesh: THREE.Mesh;
  private readonly armRMesh: THREE.Mesh;
  private readonly legLMesh: THREE.Mesh;
  private readonly legRMesh: THREE.Mesh;
  private readonly leftBat: THREE.Mesh;
  private readonly rightBat: THREE.Mesh;
  private readonly leftChain: THREE.Mesh;
  private readonly rightChain: THREE.Mesh;
  private readonly leftCustomWeapons: Partial<Record<WeaponType, THREE.Group>> = {};
  private readonly rightCustomWeapons: Partial<Record<WeaponType, THREE.Group>> = {};
  private readonly crashBarGroup = new THREE.Group();
  private readonly crashBarMat: THREE.MeshLambertMaterial;
  private lastCrashBarLevel = 0;

  // Nameplate sprite (allocated only when showNameplate is true)
  private readonly plateCanvas: HTMLCanvasElement | null = null;
  private readonly plateTex: THREE.CanvasTexture | null = null;
  private readonly plateSprite: THREE.Sprite | null = null;
  private lastPlateName = '';
  private lastPlateHp = -1;
  private lastPlateAvatar = -1;
  private lastPlateAvatarVer = -1;
  private lastPlateSkinVer = -1;
  private lastPlateEnraged = false;
  private lastPlateLang: Lang | '' = '';
  private lastColorIdx = -1;
  private lastAvatarIdx = -1;
  private lastCustomSkinKey = '';
  private lastPeerId = '';
  private lastSkinVer = -1;
  private cachedPeerSkin: CustomAvatarSkin | null = null;
  private isBot = false;
  private deliveryRole: 'meituan' | 'eleme' | null = null;
  private hasCharFloat = false;
  private hasFloatingMarks = false;
  private activeAccentColor = '#ffbe3b';
  private shadowEnabled = true;

  // High-Quality CC0 Kenney motorcycle + real rigged per-avatar 3D rider (Zelda cel-shaded)
  private hqEnabled = false;
  private hqBank: HqAssetBank | null = null;
  private hqBikeGroup: THREE.Group | null = null;
  private hqForkNode: THREE.Object3D | null = null;
  private hqFrontWheelNode: THREE.Object3D | null = null;
  private hqRearWheelNode: THREE.Object3D | null = null;
  private hqPrimaryMats: (THREE.MeshToonMaterial | THREE.MeshStandardMaterial)[] = [];
  private hqAccentMats: (THREE.MeshToonMaterial | THREE.MeshStandardMaterial)[] = [];
  private readonly hqOwnedMats = new Set<THREE.Material>();
  private hqHumanRig: HqHumanRig | null = null;
  private hqAvatarKey = '';
  private hqPendingAvatarIdx: number | null = null;
  private hqBikeKey = '';
  private hqDeliveryPod: {
    group: THREE.Group;
    bodyMat: THREE.MeshStandardMaterial;
    accentMat: THREE.MeshStandardMaterial;
  } | null = null;
  private currentPrimaryHex: number;
  private currentAccentHex: number;
  private currentCharPalette: HqCharacterPalette;

  constructor(palette: BikePalette, showNameplate: boolean) {
    this.currentPrimaryHex = parseHexColor(palette.primary);
    this.currentAccentHex = parseHexColor(palette.accent);
    this.currentCharPalette = {
      jacket: parseHexColor(palette.jacket),
      accent: parseHexColor(palette.accent),
      trim: 0x1a1e2a,
      helmet: parseHexColor(palette.helmet),
      visor: parseHexColor(palette.visor),
      pants: 0x1d2333,
      boots: 0x121620,
    };
    const geos = getSharedGeos();
    const vertexMat = getSharedVertexColorMat();
    const basicVertexMat = getSharedBasicVertexMat();
    const wheelMat = getSharedWheelMat();

    // Ground contact shadow
    this.shadowMesh = new THREE.Mesh(geos.shadow, _shadowMat);
    this.shadowMesh.position.y = 0.04;
    this.root.add(this.shadowMesh);

    // Powerup aura ring (magnet cyan / turbo shield gold / rage crimson)
    this.auraMat = new THREE.MeshBasicMaterial({
      color: 0x00f5d4,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.auraMesh = new THREE.Mesh(geos.auraRing, this.auraMat);
    this.auraMesh.position.y = 0.12;
    this.auraMesh.visible = false;
    this.root.add(this.auraMesh);

    this.root.add(this.bikePivot);

    // Rear wheel
    this.rearWheel = new THREE.Mesh(geos.wheel, wheelMat);
    this.rearWheel.position.set(0, 0.35, 0.78);
    this.bikePivot.add(this.rearWheel);

    // Front steering assembly (wheel + merged fork/handlebar = 2 draw calls)
    this.frontForkGroup.position.set(0, 0.35, -0.78);
    this.bikePivot.add(this.frontForkGroup);

    this.frontWheel = new THREE.Mesh(geos.wheel, wheelMat);
    this.frontForkGroup.add(this.frontWheel);

    const frontForkMesh = new THREE.Mesh(geos.frontFork, vertexMat);
    this.frontForkGroup.add(frontForkMesh);

    // Merged static bike body (11 parts including idle taillight = 1 draw call!)
    const initBodyGeo = getMergedBikeBodyGeo(
      parseHexColor(palette.primary),
      parseHexColor(palette.secondary),
      parseHexColor(palette.accent),
      parseHexColor(palette.visor)
    );
    this.bikeBodyMesh = new THREE.Mesh(initBodyGeo, vertexMat);
    this.bikePivot.add(this.bikeBodyMesh);

    // Bright brake light overlay (0 draw calls unless actively braking!)
    this.brakeGlowMesh = new THREE.Mesh(geos.light, _brakeOnMat);
    this.brakeGlowMesh.position.set(0, 0.84, 1.03);
    this.brakeGlowMesh.visible = false;
    this.bikePivot.add(this.brakeGlowMesh);

    // Rear insulated delivery box (shown only for Meituan / Ele.me delivery riders)
    this.deliveryBoxMesh = new THREE.Mesh(geos.deliveryBox, getCachedLambertMat(0x1a1c26));
    this.deliveryBoxMesh.position.set(0, 1.18, 0.86);
    this.deliveryBoxMesh.visible = false;
    this.bikePivot.add(this.deliveryBoxMesh);

    // Merged dual nitro exhaust flames (4 cones -> 1 draw call!)
    this.nitroFlameMesh = new THREE.Mesh(geos.dualFlamesNormal, _flameMat);
    this.nitroFlameMesh.position.set(0, 0.48, 1.12);
    this.nitroFlameMesh.visible = false;
    this.bikePivot.add(this.nitroFlameMesh);

    // Articulated Rider
    this.riderGroup.position.set(0, 0.84, 0.26);
    this.bikePivot.add(this.riderGroup);

    this.torsoGroup.position.set(0, 0.1, 0);
    this.riderGroup.add(this.torsoGroup);

    // Single-draw-call merged rider upper body (torso + stripe + avatar head + backpack/hood/tail + idle arms!)
    const initChar = getAvatarCharacterModel(0);
    this.upperWithArmsGeo = initChar.upperWithArmsGeo;
    this.upperNoArmsGeo = initChar.upperNoArmsGeo;
    this.upperBodyMesh = new THREE.Mesh(this.upperWithArmsGeo, vertexMat);
    this.torsoGroup.add(this.upperBodyMesh);

    // Optional unlit floating badges (avatar 5 '???' & avatar 7 glowing alien antenna orbs)
    this.charFloatMesh = new THREE.Mesh(initChar.floatGeo ?? this.upperWithArmsGeo, basicVertexMat);
    this.charFloatMesh.position.set(0, 0.7, -0.22);
    this.hasCharFloat = initChar.floatGeo !== null;
    this.charFloatMesh.visible = this.hasCharFloat;
    this.torsoGroup.add(this.charFloatMesh);

    // Delivery rider glowing visor (shown only for Meituan / Ele.me delivery riders)
    this.deliveryVisorMesh = new THREE.Mesh(geos.visor, _meituanVisorMat);
    this.deliveryVisorMesh.position.set(0, 0.72, -0.39);
    this.deliveryVisorMesh.visible = false;
    this.torsoGroup.add(this.deliveryVisorMesh);

    // Articulated arm pivots (arms hidden unless swinging, while weapons stay attached to pivots!)
    const initArmMat = getCachedLambertMat(parseHexColor(palette.jacket));
    this.leftArmPivot.position.set(-0.29, 0.48, -0.14);
    this.torsoGroup.add(this.leftArmPivot);
    this.armLMesh = new THREE.Mesh(geos.arm, initArmMat);
    this.armLMesh.position.set(0, -0.18, -0.12);
    this.armLMesh.rotation.x = 0.92;
    this.armLMesh.visible = false;
    this.leftArmPivot.add(this.armLMesh);

    this.rightArmPivot.position.set(0.29, 0.48, -0.14);
    this.torsoGroup.add(this.rightArmPivot);
    this.armRMesh = new THREE.Mesh(geos.arm, initArmMat);
    this.armRMesh.position.set(0, -0.18, -0.12);
    this.armRMesh.rotation.x = 0.92;
    this.armRMesh.visible = false;
    this.rightArmPivot.add(this.armRMesh);

    this.leftBat = new THREE.Mesh(geos.bat, vertexMat);
    this.leftBat.position.set(-0.04, -0.32, -0.32);
    this.leftBat.rotation.x = -Math.PI * 0.42;
    this.leftBat.visible = false;
    this.leftArmPivot.add(this.leftBat);

    this.rightBat = new THREE.Mesh(geos.bat, vertexMat);
    this.rightBat.position.set(0.04, -0.32, -0.32);
    this.rightBat.rotation.x = -Math.PI * 0.42;
    this.rightBat.visible = false;
    this.rightArmPivot.add(this.rightBat);

    this.leftChain = new THREE.Mesh(geos.chain, vertexMat);
    this.leftChain.position.set(-0.04, -0.32, -0.32);
    this.leftChain.rotation.x = -Math.PI * 0.45;
    this.leftChain.visible = false;
    this.leftArmPivot.add(this.leftChain);

    this.rightChain = new THREE.Mesh(geos.chain, vertexMat);
    this.rightChain.position.set(0.04, -0.32, -0.32);
    this.rightChain.rotation.x = -Math.PI * 0.45;
    this.rightChain.visible = false;
    this.rightArmPivot.add(this.rightChain);

    // Procedural custom comedy weapons for pixel mode (3: stool, 4: pan, 5: scallion, 6: deliverybox)
    const customDefs: readonly { id: WeaponType; kind: CustomWeaponKind }[] = [
      { id: 3, kind: 'stool' },
      { id: 4, kind: 'pan' },
      { id: 5, kind: 'scallion' },
      { id: 6, kind: 'deliverybox' },
    ];
    for (const def of customDefs) {
      const wL = cloneCustomWeaponMesh(def.kind);
      wL.position.set(-0.04, -0.32, -0.32);
      wL.rotation.x = Math.PI * 0.58;
      wL.visible = false;
      this.leftArmPivot.add(wL);
      this.leftCustomWeapons[def.id] = wL;

      const wR = cloneCustomWeaponMesh(def.kind);
      wR.position.set(0.04, -0.32, -0.32);
      wR.rotation.x = Math.PI * 0.58;
      wR.visible = false;
      this.rightArmPivot.add(wR);
      this.rightCustomWeapons[def.id] = wR;
    }

    // Garage mod visual: Reinforced side crash guard bars (visible when crashBarLevel > 0)
    this.crashBarMat = new THREE.MeshLambertMaterial({ color: 0xd8e2ec, flatShading: true });
    const barRailGeo = new THREE.CylinderGeometry(0.028, 0.028, 0.88, 8);
    barRailGeo.rotateX(Math.PI / 2);
    const barStrutGeo = new THREE.CylinderGeometry(0.024, 0.024, 0.24, 8);
    barStrutGeo.rotateZ(Math.PI / 2);
    for (const sx of [-1, 1]) {
      const rail = new THREE.Mesh(barRailGeo, this.crashBarMat);
      rail.position.set(sx * 0.42, 0.56, -0.06);
      const frontStrut = new THREE.Mesh(barStrutGeo, this.crashBarMat);
      frontStrut.position.set(sx * 0.3, 0.56, -0.44);
      const rearStrut = new THREE.Mesh(barStrutGeo, this.crashBarMat);
      rearStrut.position.set(sx * 0.3, 0.56, 0.32);
      this.crashBarGroup.add(rail, frontStrut, rearStrut);
    }
    this.crashBarGroup.visible = false;
    this.bikePivot.add(this.crashBarGroup);

    // Single-draw-call merged idle legs + articulated kick legs (only shown during fist/kick attack!)
    const initLegMat = getCachedLambertMat(0x1a1c26);
    this.idleLegsMesh = new THREE.Mesh(getMergedIdleLegsGeo(0x1a1c26), vertexMat);
    this.riderGroup.add(this.idleLegsMesh);

    this.leftLegPivot.position.set(-0.22, 0.04, 0.02);
    this.riderGroup.add(this.leftLegPivot);
    this.legLMesh = new THREE.Mesh(geos.leg, initLegMat);
    this.legLMesh.position.set(-0.04, -0.22, -0.08);
    this.legLMesh.rotation.x = 0.45;
    this.legLMesh.visible = false;
    this.leftLegPivot.add(this.legLMesh);

    this.rightLegPivot.position.set(0.22, 0.04, 0.02);
    this.riderGroup.add(this.rightLegPivot);
    this.legRMesh = new THREE.Mesh(geos.leg, initLegMat);
    this.legRMesh.position.set(0.04, -0.22, -0.08);
    this.legRMesh.rotation.x = 0.45;
    this.legRMesh.visible = false;
    this.rightLegPivot.add(this.legRMesh);

    // Floating crisp pixel nameplate sprite (192x48; skipped for local player)
    if (showNameplate) {
      this.plateCanvas = document.createElement('canvas');
      this.plateCanvas.width = 192;
      this.plateCanvas.height = 48;
      this.plateTex = new THREE.CanvasTexture(this.plateCanvas);
      this.plateTex.magFilter = THREE.NearestFilter;
      this.plateTex.minFilter = THREE.NearestFilter;
      this.plateTex.generateMipmaps = false;
      this.plateTex.colorSpace = THREE.SRGBColorSpace;

      const plateMat = new THREE.SpriteMaterial({
        map: this.plateTex,
        transparent: true,
        depthTest: true,
        depthWrite: false,
      });
      this.plateSprite = new THREE.Sprite(plateMat);
      this.plateSprite.position.set(0, 2.48, 0.1);
      this.plateSprite.scale.set(2.8, 0.7, 1);
      this.root.add(this.plateSprite);
    }
  }

  setDistanceLod(absDs: number): void {
    const showShadow = absDs < 92;
    if (showShadow !== this.shadowEnabled) {
      this.shadowEnabled = showShadow;
      this.shadowMesh.visible = showShadow;
    }
  }

  private isHqActive(): boolean {
    return this.hqEnabled && this.hqBank !== null;
  }

  private ensureHqHumanRig(): void {
    if (!this.isHqActive() || !this.hqBank) return;

    const isDelivery = this.deliveryRole === 'meituan' || this.deliveryRole === 'eleme';
    const isCustomSkin = !this.isBot && !isDelivery && this.lastCustomSkinKey !== '';
    const rawAvatar = this.lastAvatarIdx >= 0 ? this.lastAvatarIdx : 0;
    const normAvatar = ((Math.floor(rawAvatar) % AVATAR_COUNT) + AVATAR_COUNT) % AVATAR_COUNT;
    const targetAvatarIdx = isDelivery
      ? this.deliveryRole === 'meituan'
        ? 3
        : 2
      : isCustomSkin
        ? undefined
        : normAvatar;
    const loadedAvatar =
      targetAvatarIdx !== undefined ? ensureHqAvatarLoaded(this.hqBank, targetAvatarIdx) : null;
    const avatarReady = targetAvatarIdx === undefined || loadedAvatar !== null ? 1 : 0;
    this.hqPendingAvatarIdx =
      avatarReady === 0 && targetAvatarIdx !== undefined ? targetAvatarIdx : null;
    const desiredKey = `${normAvatar}|${isCustomSkin ? 1 : 0}|${this.deliveryRole ?? ''}|${avatarReady}`;

    if (this.hqHumanRig && this.hqAvatarKey === desiredKey) {
      this.hqHumanRig.root.visible = true;
      return;
    }

    if (this.hqHumanRig) {
      this.riderGroup.remove(this.hqHumanRig.root);
      for (const m of this.hqHumanRig.mats.all) {
        this.hqOwnedMats.delete(m);
        m.dispose();
      }
      this.hqHumanRig = null;
    }

    const preserveModelColors = !isDelivery && !isCustomSkin;

    this.hqHumanRig = cloneHqHumanCharacter(
      this.hqBank,
      this.currentCharPalette,
      targetAvatarIdx,
      isCustomSkin,
      preserveModelColors
    );
    for (const m of this.hqHumanRig.mats.all) {
      this.hqOwnedMats.add(m);
    }
    // Seated cleanly forward on saddle so sculpted hands reach right onto the handlebar grips!
    this.hqHumanRig.root.scale.setScalar(0.88);
    this.hqHumanRig.root.position.set(0, -0.78, -0.05);
    this.hqHumanRig.root.visible = true;
    this.riderGroup.add(this.hqHumanRig.root);
    this.hqAvatarKey = desiredKey;
  }

  private ensureHqBikeMesh(): void {
    if (!this.hqBank) return;
    const desiredBikeKey =
      this.deliveryRole === 'meituan'
        ? 'meituan'
        : this.deliveryRole === 'eleme'
          ? 'eleme'
          : 'superbike';
    if (this.hqBikeGroup && this.hqBikeKey === desiredBikeKey) return;

    if (this.hqBikeGroup) {
      this.bikePivot.remove(this.hqBikeGroup);
      for (const m of this.hqPrimaryMats) {
        if (this.hqOwnedMats.delete(m)) m.dispose();
      }
      for (const m of this.hqAccentMats) {
        if (this.hqOwnedMats.delete(m)) m.dispose();
      }
      this.hqBikeGroup = null;
      this.hqForkNode = null;
      this.hqFrontWheelNode = null;
      this.hqRearWheelNode = null;
      this.hqPrimaryMats = [];
      this.hqAccentMats = [];
    }

    const masterScene =
      desiredBikeKey === 'meituan' && this.hqBank.deliveryMeituanScene
        ? this.hqBank.deliveryMeituanScene
        : desiredBikeKey === 'eleme' && this.hqBank.deliveryElemeScene
          ? this.hqBank.deliveryElemeScene
          : this.hqBank.superbikeScene;

    const sharedMats = new Set<THREE.Material>();
    masterScene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const m = (obj as THREE.Mesh).material;
        if (Array.isArray(m)) {
          for (const sm of m) sharedMats.add(sm);
        } else if (m) {
          sharedMats.add(m);
        }
      }
    });

    this.hqBikeGroup = cloneHqSuperbike(
      this.hqBank,
      this.currentPrimaryHex,
      this.currentAccentHex,
      this.deliveryRole
    );
    this.hqForkNode = (this.hqBikeGroup.userData.forkNode as THREE.Object3D | null) ?? null;
    this.hqFrontWheelNode = (this.hqBikeGroup.userData.frontWheelNode as THREE.Object3D | null) ?? null;
    this.hqRearWheelNode = (this.hqBikeGroup.userData.rearWheelNode as THREE.Object3D | null) ?? null;
    this.hqPrimaryMats = [];
    this.hqAccentMats = [];
    const seenPrimary = new Set<THREE.Material>();
    const seenAccent = new Set<THREE.Material>();

    const isDedicated = Boolean(this.hqBikeGroup.userData.isDedicatedDeliveryScooter);
    if (!isDedicated) {
      const udPrimary = this.hqBikeGroup.userData.primaryMat as
        | THREE.MeshToonMaterial
        | THREE.MeshStandardMaterial
        | undefined;
      if (udPrimary) {
        seenPrimary.add(udPrimary);
        this.hqPrimaryMats.push(udPrimary);
        this.hqOwnedMats.add(udPrimary);
      }
      const udAccent = this.hqBikeGroup.userData.accentMat as
        | THREE.MeshToonMaterial
        | THREE.MeshStandardMaterial
        | undefined;
      if (udAccent) {
        seenAccent.add(udAccent);
        this.hqAccentMats.push(udAccent);
        this.hqOwnedMats.add(udAccent);
      }

      this.hqBikeGroup.traverse((obj) => {
        if (!(obj as THREE.Mesh).isMesh) return;
        const mesh = obj as THREE.Mesh;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const mat of mats) {
          if (!mat) continue;
          if (!sharedMats.has(mat)) {
            this.hqOwnedMats.add(mat);
          }
          const isTintable =
            (mat as THREE.MeshToonMaterial).isMeshToonMaterial ||
            (mat as THREE.MeshStandardMaterial).isMeshStandardMaterial;
          if (isTintable) {
            const tintMat = mat as THREE.MeshToonMaterial | THREE.MeshStandardMaterial;
            const lower = (tintMat.name || '').toLowerCase();
            if (lower.includes('primary') && !seenPrimary.has(tintMat)) {
              seenPrimary.add(tintMat);
              this.hqPrimaryMats.push(tintMat);
            } else if (lower.includes('accent') && !seenAccent.has(tintMat)) {
              seenAccent.add(tintMat);
              this.hqAccentMats.push(tintMat);
            }
          }
        }
      });
    }

    this.bikePivot.add(this.hqBikeGroup);
    this.hqBikeKey = desiredBikeKey;
  }

  setHqMode(enabled: boolean, bank?: HqAssetBank | null): void {
    if (bank !== undefined) {
      this.hqBank = bank;
    }
    this.hqEnabled = enabled;
    const active = this.hqEnabled && this.hqBank !== null;

    if (active && this.hqBank) {
      this.ensureHqBikeMesh();
    }

    // Lazily mount or swap real rigged per-avatar 3D human rider & fallback thermal delivery pod
    if (active && this.hqBank) {
      this.ensureHqHumanRig();
      if (!this.hqDeliveryPod) {
        this.hqDeliveryPod = cloneHqDeliveryBox(
          this.hqBank,
          this.currentPrimaryHex,
          this.currentAccentHex
        );
        this.hqDeliveryPod.group.position.set(0, 1.12, 0.86);
        this.hqDeliveryPod.group.visible = false;
        this.hqOwnedMats.add(this.hqDeliveryPod.bodyMat);
        this.hqOwnedMats.add(this.hqDeliveryPod.accentMat);
        this.bikePivot.add(this.hqDeliveryPod.group);
      }
    }

    if (this.hqBikeGroup) {
      this.hqBikeGroup.visible = active;
      if (active) {
        this.syncHqBikeColors();
      }
    }
    if (this.hqHumanRig) {
      this.hqHumanRig.root.visible = active;
    }

    // Soft radial contact shadow in HQ mode (kills ugly dark grey rectangle!)
    this.shadowMesh.material = active ? getHqBikeShadowMat() : _shadowMat;

    const isDelivery = this.deliveryRole === 'meituan' || this.deliveryRole === 'eleme';
    const hasDedicatedScooter = Boolean(this.hqBikeGroup?.userData.isDedicatedDeliveryScooter);
    if (this.hqDeliveryPod) {
      this.hqDeliveryPod.group.visible = active && isDelivery && !hasDedicatedScooter;
    }

    // Hide classic blocky bike & voxel rider meshes when Zelda Cel-Shaded HQ mode is active
    this.bikeBodyMesh.visible = !active;
    this.frontForkGroup.visible = !active;
    this.rearWheel.visible = !active;
    this.deliveryBoxMesh.visible = !active && isDelivery;
    this.upperBodyMesh.visible = !active;
    this.charFloatMesh.visible = !active && this.hasCharFloat;
    this.deliveryVisorMesh.visible = !active && isDelivery;
    this.idleLegsMesh.visible = !active;
    if (active) {
      this.armLMesh.visible = false;
      this.armRMesh.visible = false;
      this.legLMesh.visible = false;
      this.legRMesh.visible = false;
    }

    if (active) {
      this.nitroFlameMesh.position.set(0, 0.46, 1.05);
      if (hasDedicatedScooter) {
        this.brakeGlowMesh.position.set(0, 0.65, 0.945);
      } else {
        this.brakeGlowMesh.position.set(0, 0.912, 1.058);
      }
    } else {
      this.nitroFlameMesh.position.set(0, 0.48, 1.12);
      this.brakeGlowMesh.position.set(0, 0.84, 1.03);
    }
  }

  private syncHqBikeColors(): void {
    const tmp = new THREE.Color();
    const hsl = { h: 0, s: 0, l: 0 };
    const zeldaTone = (hex: number, satScale: number, maxL: number) => {
      tmp.setHex(hex).getHSL(hsl);
      tmp.setHSL(hsl.h, Math.min(0.92, hsl.s * satScale), Math.max(0.14, Math.min(maxL, hsl.l * 0.98)));
      return tmp;
    };
    const pCol = zeldaTone(this.currentPrimaryHex, 1.06, 0.82).clone();
    const aCol = zeldaTone(this.currentAccentHex, 1.04, 0.84).clone();
    for (let i = 0; i < this.hqPrimaryMats.length; i++) {
      this.hqPrimaryMats[i].color.copy(pCol);
    }
    for (let i = 0; i < this.hqAccentMats.length; i++) {
      this.hqAccentMats[i].color.copy(aCol);
    }
    if (this.hqHumanRig) {
      updateHqCharacterMaterials(this.hqHumanRig.mats, this.currentCharPalette);
    }
    if (this.hqDeliveryPod) {
      this.hqDeliveryPod.bodyMat.color.copy(pCol);
      this.hqDeliveryPod.accentMat.color.copy(aCol);
    }
  }

  setPalette(
    colorIdx: number,
    isBot: boolean,
    deliveryRole: 'meituan' | 'eleme' | null = null,
    avatarIdx = 0,
    customSkin: CustomAvatarSkin | null = null
  ): void {
    const activeCustomSkin = !isBot && !deliveryRole && customSkin ? customSkin : null;
    const skinKey = activeCustomSkin ? getCustomSkinKey(activeCustomSkin) : '';
    if (
      this.lastColorIdx === colorIdx &&
      this.isBot === isBot &&
      this.deliveryRole === deliveryRole &&
      this.lastAvatarIdx === avatarIdx &&
      this.lastCustomSkinKey === skinKey
    ) {
      return;
    }
    this.lastColorIdx = colorIdx;
    this.isBot = isBot;
    this.deliveryRole = deliveryRole;
    this.lastAvatarIdx = avatarIdx;
    this.lastCustomSkinKey = skinKey;

    const geos = getSharedGeos();

    if (deliveryRole === 'meituan' || deliveryRole === 'eleme') {
      const p = deliveryRole === 'meituan' ? MEITUAN_PALETTE : ELEME_PALETTE;
      const primaryHex = parseHexColor(p.primary);
      const secondaryHex = parseHexColor(p.secondary);
      const accentHex = parseHexColor(p.accent);
      const visorHex = parseHexColor(p.visor);
      const jacketHex = parseHexColor(p.jacket);

      this.bikeBodyMesh.geometry = getMergedBikeBodyGeo(primaryHex, secondaryHex, accentHex, visorHex);
      this.upperWithArmsGeo =
        deliveryRole === 'meituan' ? geos.meituanUpperWithArms : geos.elemeUpperWithArms;
      this.upperNoArmsGeo =
        deliveryRole === 'meituan' ? geos.meituanUpperNoArms : geos.elemeUpperNoArms;
      this.upperBodyMesh.geometry = this.upperWithArmsGeo;

      const armMat = getCachedLambertMat(jacketHex);
      this.armLMesh.material = armMat;
      this.armRMesh.material = armMat;

      this.idleLegsMesh.geometry = getMergedIdleLegsGeo(0x1a1c26);
      const legMat = getCachedLambertMat(0x1a1c26);
      this.legLMesh.material = legMat;
      this.legRMesh.material = legMat;

      this.hasCharFloat = false;
      this.charFloatMesh.visible = false;
      this.hasFloatingMarks = false;

      this.deliveryVisorMesh.material = deliveryRole === 'meituan' ? _meituanVisorMat : _elemeVisorMat;
      this.deliveryVisorMesh.visible = !this.isHqActive();
      this.deliveryBoxMesh.material = getDeliveryBoxMat(deliveryRole);
      this.deliveryBoxMesh.visible = !this.isHqActive();
      if (this.hqDeliveryPod) this.hqDeliveryPod.group.visible = this.isHqActive();
      this.activeAccentColor = p.primary;
      this.currentPrimaryHex = primaryHex;
      this.currentAccentHex = accentHex;
      this.currentCharPalette = {
        jacket: jacketHex,
        accent: deliveryRole === 'meituan' ? 0xffe066 : 0x38bdf8,
        trim: 0x161922,
        helmet: primaryHex,
        visor: visorHex,
        pants: 0x1a1e2c,
        boots: 0x10131c,
      };
    } else {
      // Custom 3D AI/User Skin or built-in avatar-matched 3D character appearance!
      const charModel = activeCustomSkin
        ? buildCustomAvatarCharacterModel(activeCustomSkin)
        : getAvatarCharacterModel(avatarIdx);
      const outfit = charModel.outfit;
      const fallbackPal = isBot
        ? BOT_PALETTE
        : BIKE_PALETTES[Math.abs(colorIdx) % BIKE_PALETTES.length];

      const primaryHex = parseHexColor(outfit.bikePrimary);
      const secondaryHex = parseHexColor(fallbackPal.secondary);
      const accentHex = parseHexColor(outfit.bikeAccent);
      const visorHex = parseHexColor(outfit.visor);
      const jacketHex = parseHexColor(outfit.jacket);
      const pantsHex = parseHexColor(outfit.pants);
      const bootsHex = activeCustomSkin ? parseHexColor(activeCustomSkin.boots) : 0x111520;
      const helmetHex = activeCustomSkin ? parseHexColor(activeCustomSkin.head) : primaryHex;

      this.bikeBodyMesh.geometry = getMergedBikeBodyGeo(primaryHex, secondaryHex, accentHex, visorHex);
      this.upperWithArmsGeo = charModel.upperWithArmsGeo;
      this.upperNoArmsGeo = charModel.upperNoArmsGeo;
      this.upperBodyMesh.geometry = this.upperWithArmsGeo;

      const armMat = getCachedLambertMat(jacketHex);
      this.armLMesh.material = armMat;
      this.armRMesh.material = armMat;

      this.idleLegsMesh.geometry = getMergedIdleLegsGeo(pantsHex, activeCustomSkin ? bootsHex : undefined);
      const legMat = getCachedLambertMat(pantsHex);
      this.legLMesh.material = legMat;
      this.legRMesh.material = legMat;

      if (charModel.floatGeo) {
        this.charFloatMesh.geometry = charModel.floatGeo;
        this.hasCharFloat = true;
        this.charFloatMesh.visible = !this.isHqActive();
        this.charFloatMesh.position.y = 0.7;
      } else {
        this.hasCharFloat = false;
        this.charFloatMesh.visible = false;
      }
      this.hasFloatingMarks = Boolean(outfit.hasFloatingMarks);

      this.deliveryVisorMesh.visible = false;
      this.deliveryBoxMesh.visible = false;
      if (this.hqDeliveryPod) this.hqDeliveryPod.group.visible = false;
      this.activeAccentColor = outfit.bikePrimary;
      this.currentPrimaryHex = primaryHex;
      this.currentAccentHex = accentHex;
      this.currentCharPalette = {
        jacket: jacketHex,
        accent: accentHex,
        trim: 0x181c28,
        helmet: helmetHex,
        visor: visorHex,
        pants: pantsHex,
        boots: bootsHex,
      };
    }

    if (this.isHqActive()) {
      this.ensureHqBikeMesh();
      this.ensureHqHumanRig();
      if (this.hqBikeGroup) {
        this.hqBikeGroup.visible = true;
      }
      const isDeliveryNow = this.deliveryRole === 'meituan' || this.deliveryRole === 'eleme';
      const hasDedicated = Boolean(this.hqBikeGroup?.userData.isDedicatedDeliveryScooter);
      if (this.hqDeliveryPod) {
        this.hqDeliveryPod.group.visible = isDeliveryNow && !hasDedicated;
      }
      if (hasDedicated) {
        this.brakeGlowMesh.position.set(0, 0.65, 0.945);
      } else {
        this.brakeGlowMesh.position.set(0, 0.912, 1.058);
      }
    }
    this.syncHqBikeColors();

    // Force nameplate refresh
    this.lastPlateHp = -1;
  }

  updateVisuals(state: RiderRenderState, timeSec: number): void {
    const role = state.deliveryRole ?? null;
    const skinVer = getCustomSkinVersion();
    if (skinVer !== this.lastSkinVer || state.id !== this.lastPeerId) {
      this.lastSkinVer = skinVer;
      this.lastPeerId = state.id;
      this.cachedPeerSkin = !state.isBot && !role ? getPeerCustomSkin(state.id) : null;
    }
    this.setPalette(state.colorIdx, state.isBot, role, state.avatarIdx, this.cachedPeerSkin);
    if (
      this.hqPendingAvatarIdx !== null &&
      this.hqBank &&
      this.hqBank.avatarScenes[this.hqPendingAvatarIdx] !== null
    ) {
      this.ensureHqHumanRig();
    }
    const enraged = Boolean(state.enraged);

    // Enraged glowing red/amber visor flash for delivery riders
    if (this.deliveryVisorMesh.visible) {
      if (enraged) {
        this.deliveryVisorMesh.material =
          Math.floor(timeSec * 12) % 2 === 0 ? _rageVisorMatA : _rageVisorMatB;
      } else {
        this.deliveryVisorMesh.material = role === 'meituan' ? _meituanVisorMat : _elemeVisorMat;
      }
    }

    // Subtle floating bob for avatar 5 ('WHAT?' pixel question marks)
    if (this.hasFloatingMarks && this.charFloatMesh.visible) {
      this.charFloatMesh.position.y = 0.7 + Math.sin(timeSec * 5.2) * 0.055;
    }

    // Invulnerability blink after crash recovery
    if (state.invulnTimer > 0) {
      this.bikePivot.visible = Math.floor(timeSec * 16) % 2 === 0;
    } else {
      this.bikePivot.visible = true;
    }

    // Shadow flattens & shrinks with air height
    if (this.shadowEnabled) {
      const airY = state.freeRoam ? 0 : state.y;
      const airScale = Math.max(0.45, 1.0 - airY * 0.12);
      this.shadowMesh.scale.set(airScale, 1, airScale);
      this.shadowMesh.position.y = Math.max(0.03, 0.04 - airY);
    }

    // Wheels spin forward (both Pixel & Kenney HQ wheels!)
    this.frontWheel.rotation.x = -state.wheelAngle;
    this.rearWheel.rotation.x = -state.wheelAngle;
    if (this.hqFrontWheelNode) this.hqFrontWheelNode.rotation.x = -state.wheelAngle;
    if (this.hqRearWheelNode) this.hqRearWheelNode.rotation.x = -state.wheelAngle;

    // Front steering matches lean gently
    const steerY = state.onFoot ? 0.34 : -state.lean * 0.35;
    this.frontForkGroup.rotation.y = steerY;
    if (this.hqForkNode) this.hqForkNode.rotation.y = steerY * 0.65;

    // Brake light glow mesh only draws when actively braking
    this.brakeGlowMesh.visible = !state.onFoot && state.braking;

    // Powerup & enraged aura ring (rage crimson > turbo gold > magnet cyan)
    if (!state.onFoot && !state.crashed && (enraged || state.turboShieldTimer > 0 || state.magnetTimer > 0)) {
      this.auraMesh.visible = true;
      const isTurbo = state.turboShieldTimer > 0;
      this.auraMat.color.setHex(enraged ? 0xff2a54 : isTurbo ? 0xffd166 : 0x00f5d4);
      const pulse = 1.0 + 0.16 * Math.sin(timeSec * (enraged ? 28 : isTurbo ? 24 : 16));
      this.auraMesh.scale.set(pulse, 1, pulse);
      this.auraMesh.rotation.y = timeSec * (enraged ? 10 : isTurbo ? 8 : 5);
      this.auraMesh.position.y = 0.12 + (state.freeRoam ? 0 : state.y);
    } else {
      this.auraMesh.visible = false;
    }

    // Garage visual: crash guard bars (Lv1 chrome, Lv2 titanium gold, Lv3 cyber cyan-gold)
    const crashLv = state.crashBarLevel ?? 0;
    if (crashLv !== this.lastCrashBarLevel) {
      this.lastCrashBarLevel = crashLv;
      this.crashBarGroup.visible = crashLv > 0;
      if (crashLv === 1) this.crashBarMat.color.setHex(0xd8e2ec);
      else if (crashLv === 2) this.crashBarMat.color.setHex(0xffbe3b);
      else if (crashLv >= 3) this.crashBarMat.color.setHex(0x38e2d4);
    }

    // Dual nitro / enraged exhaust flames (single merged mesh!)
    const showFlames = !state.onFoot && (enraged || state.nitroActive || state.turboShieldTimer > 0) && !state.crashed;
    this.nitroFlameMesh.visible = showFlames;
    if (showFlames) {
      const geos = getSharedGeos();
      const targetGeo = enraged ? geos.dualFlamesRage : geos.dualFlamesNormal;
      if (this.nitroFlameMesh.geometry !== targetGeo) {
        this.nitroFlameMesh.geometry = targetGeo;
      }
      const modScale = 1 + (state.engineLevel ?? 0) * 0.14 + (state.nitroLevel ?? 0) * 0.12;
      const flicker =
        ((enraged || state.turboShieldTimer > 0 ? 1.38 : 0.85) + 0.45 * Math.sin(timeSec * 48)) * modScale;
      const widthScale = 1 + (state.engineLevel ?? 0) * 0.08;
      this.nitroFlameMesh.scale.set(widthScale, widthScale, flicker);
    }

    const hqOn = this.isHqActive();
    if (state.onFoot) {
      // Parked empty motorcycle resting gently on kickstand — hide seated rider & weapons!
      this.riderGroup.visible = false;
      this.upperBodyMesh.visible = false;
      this.idleLegsMesh.visible = false;
      this.charFloatMesh.visible = false;
      this.armLMesh.visible = false;
      this.armRMesh.visible = false;
      this.legLMesh.visible = false;
      this.legRMesh.visible = false;
      this.leftBat.visible = false;
      this.rightBat.visible = false;
      this.leftChain.visible = false;
      this.rightChain.visible = false;
      for (const k of [3, 4, 5, 6] as const) {
        const wl = this.leftCustomWeapons[k];
        const wr = this.rightCustomWeapons[k];
        if (wl) wl.visible = false;
        if (wr) wr.visible = false;
      }
      this.bikePivot.position.set(0, 0, 0);
      this.bikePivot.rotation.set(0, 0, -0.18);
    } else if (state.crashed) {
      this.riderGroup.visible = true;
      this.upperBodyMesh.visible = !hqOn;
      this.idleLegsMesh.visible = !hqOn;
      this.charFloatMesh.visible = !hqOn && this.hasCharFloat;
      const t = Math.min(1, state.crashTimer / 1.5);
      this.bikePivot.position.y = Math.max(0, Math.sin(t * Math.PI * 2.2) * (1 - t) * 1.1);
      this.bikePivot.rotation.z =
        Math.PI * 0.46 * (state.vx >= 0 ? -1 : 1) + Math.sin(t * 14) * 0.35 * (1 - t);
      this.bikePivot.rotation.y = t * Math.PI * 1.6 * (state.vx >= 0 ? 1 : -1);
      this.bikePivot.rotation.x = Math.sin(t * 9) * 0.25;
      this.riderGroup.position.set(
        (state.vx >= 0 ? 0.6 : -0.6) * t,
        0.55 + Math.sin(t * Math.PI) * 0.8,
        0.26 + t * 0.7
      );
      this.riderGroup.rotation.set(-t * 1.8, 0, t * 2.4);
    } else {
      this.riderGroup.visible = true;
      this.upperBodyMesh.visible = !hqOn;
      this.charFloatMesh.visible = !hqOn && this.hasCharFloat;
      this.bikePivot.position.set(0, state.freeRoam ? 0 : state.y, 0);
      this.bikePivot.rotation.y =
        state.spinOutTimer > 0 ? state.spinOutTimer * Math.PI * 3.8 : 0;
      this.bikePivot.rotation.z = -state.lean;
      const wheeliePitch = Math.max(state.wheelie * 0.42, state.wheelieCharge * 0.92);
      this.bikePivot.rotation.x = wheeliePitch;

      const speedTuck = Math.min(1, Math.abs(state.speed) / 58);
      this.riderGroup.position.set(state.lean * 0.24, 0.84 - speedTuck * 0.06, 0.26);
      this.riderGroup.rotation.set(0, 0, -state.lean * 0.25);
      this.torsoGroup.rotation.x = -speedTuck * 0.22;

      if (hqOn && this.hqHumanRig) {
        poseHqHumanRiding(
          this.hqHumanRig,
          speedTuck,
          state.weapon,
          state.attackSide,
          state.attackPhase,
          state.lean
        );
      }

      this.updateCombatLimbs(state.weapon, state.attackSide, state.attackPhase);
    }

    // Update nameplate sprite only when mounted (hidden while onFoot since nameplate moves to walking character!)
    if (this.plateSprite && this.plateCanvas && this.plateTex) {
      if (state.onFoot) {
        this.plateSprite.visible = false;
      } else {
        this.plateSprite.visible = true;
        const hpBucket = Math.round(state.hp / 4) * 4;
        const avatarVer = getAvatarVersion(state.id);
        const lang = getLang();
        if (
          state.name !== this.lastPlateName ||
          hpBucket !== this.lastPlateHp ||
          state.avatarIdx !== this.lastPlateAvatar ||
          avatarVer !== this.lastPlateAvatarVer ||
          skinVer !== this.lastPlateSkinVer ||
          enraged !== this.lastPlateEnraged ||
          lang !== this.lastPlateLang
        ) {
          this.lastPlateName = state.name;
          this.lastPlateHp = hpBucket;
          this.lastPlateAvatar = state.avatarIdx;
          this.lastPlateAvatarVer = avatarVer;
          this.lastPlateSkinVer = skinVer;
          this.lastPlateEnraged = enraged;
          this.lastPlateLang = lang;
          drawNameplateCanvas(
            this.plateCanvas,
            state.name,
            state.hp,
            this.activeAccentColor,
            state.isBot,
            state.avatarIdx,
            state.id,
            enraged
          );
          this.plateTex.needsUpdate = true;
        }
        this.plateSprite.position.y = 2.48 + (state.freeRoam ? 0 : state.y);
      }
    }
  }

  private updateCombatLimbs(weapon: WeaponType, attackSide: 0 | 1 | 2, phase: number): void {
    this.leftArmPivot.rotation.set(0, 0, 0);
    this.rightArmPivot.rotation.set(0, 0, 0);
    this.leftLegPivot.rotation.set(0, 0, 0);
    this.rightLegPivot.rotation.set(0, 0, 0);

    const hqOn = this.isHqActive();
    const showBat = !hqOn && weapon === 1;
    const showChain = !hqOn && weapon === 2;
    this.leftBat.visible = showBat && attackSide === 1;
    this.rightBat.visible = showBat && attackSide !== 1;
    this.leftChain.visible = showChain && attackSide === 1;
    this.rightChain.visible = showChain && attackSide !== 1;
    for (const k of [3, 4, 5, 6] as const) {
      const showCustom = !hqOn && weapon === k;
      const wl = this.leftCustomWeapons[k];
      const wr = this.rightCustomWeapons[k];
      if (wl) wl.visible = showCustom && attackSide === 1;
      if (wr) wr.visible = showCustom && attackSide !== 1;
    }

    if (hqOn && this.hqHumanRig) {
      setHqHumanWeaponVisual(this.hqHumanRig, weapon, attackSide, true);
    }

    const isSwinging = attackSide !== 0 && phase > 0;
    const isKicking = isSwinging && weapon === 0;

    // Fast path: 1 draw call for entire upper body (with baked idle arms) + 1 draw call for merged idle legs!
    if (!hqOn) {
      const targetUpper = isSwinging ? this.upperNoArmsGeo : this.upperWithArmsGeo;
      if (this.upperBodyMesh.geometry !== targetUpper) {
        this.upperBodyMesh.geometry = targetUpper;
      }
      this.armLMesh.visible = isSwinging;
      this.armRMesh.visible = isSwinging;

      this.idleLegsMesh.visible = !isKicking;
      this.legLMesh.visible = isKicking;
      this.legRMesh.visible = isKicking;
    } else {
      this.armLMesh.visible = false;
      this.armRMesh.visible = false;
      this.idleLegsMesh.visible = false;
      this.legLMesh.visible = false;
      this.legRMesh.visible = false;
    }

    if (!isSwinging) return;

    const swing =
      phase < 0.25
        ? -phase * 4.0 * 0.6
        : phase < 0.65
          ? -0.6 + ((phase - 0.25) / 0.4) * 2.2
          : 1.6 * (1 - (phase - 0.65) / 0.35);

    if (attackSide === 1) {
      if (weapon === 0) {
        this.leftLegPivot.rotation.z = -Math.max(0, swing) * 0.85;
        this.leftArmPivot.rotation.z = -swing * 1.15;
        this.leftArmPivot.rotation.y = swing * 0.55;
      } else {
        this.leftArmPivot.rotation.z = -1.25 - swing * 0.55;
        this.leftArmPivot.rotation.x = -0.35 + swing * 0.9;
        this.leftArmPivot.rotation.y = swing * 0.7;
      }
    } else if (attackSide === 2) {
      if (weapon === 0) {
        this.rightLegPivot.rotation.z = Math.max(0, swing) * 0.85;
        this.rightArmPivot.rotation.z = swing * 1.15;
        this.rightArmPivot.rotation.y = -swing * 0.55;
      } else {
        this.rightArmPivot.rotation.z = 1.25 + swing * 0.55;
        this.rightArmPivot.rotation.x = -0.35 + swing * 0.9;
        this.rightArmPivot.rotation.y = -swing * 0.7;
      }
    }
  }

  dispose(): void {
    // Only dispose per-instance resources — shared cached geometries & materials (including HqAssetBank) stay alive!
    this.auraMat.dispose();
    for (const mat of this.hqOwnedMats) {
      mat.dispose();
    }
    this.hqOwnedMats.clear();
    this.hqHumanRig = null;
    this.hqAvatarKey = '';
    this.hqPrimaryMats = [];
    this.hqAccentMats = [];
    if (this.plateTex) {
      this.plateTex.dispose();
    }
    if (this.plateSprite) {
      (this.plateSprite.material as THREE.SpriteMaterial).dispose();
    }
  }
}
