import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { getLang, type Lang } from '../i18n';
import {
  BoxSpec,
  getAvatarCharacterModel,
  getSharedBasicVertexMat,
  getSharedVertexColorMat,
  mergeColoredBoxes,
} from './AvatarModels';
import { GroundDecals } from '../vfx/core/GroundDecals';
import { getChinaAtlas } from './ChinaTextures';
import { createAttackMotionPose, evaluateAttackMotion } from './CombatMotionSystem';
import {
  buildCustomAvatarCharacterModel,
  CustomAvatarSkin,
  getCustomSkinKey,
  getCustomSkinVersion,
  getPeerCustomSkin,
} from './CustomAvatarSystem';
import { AVATAR_COUNT, getAvatarVersion } from './PixelAvatars';

const _bikeAttackPose = createAttackMotionPose();
import { drawNameplateCanvas, getPixelAtlas } from './PixelTextures';
import {
  animateWandVibration,
  cloneCustomWeaponMesh,
  cloneHqDeliveryBox,
  cloneHqHumanCharacter,
  cloneHqSuperbike,
  createWandCollapseEnvelope,
  CUSTOM_WEAPON_VISUALS,
  ensureHqAvatarLoaded,
  evaluateWandCollapseEnvelope,
  getHqContactShadowTexture,
  getHqRadialGlowTexture,
  poseHqHumanRiding,
  setCustomWeaponVisible,
  setHqHumanWeaponVisual,
  updateHqCharacterMaterials,
  WandDizzyEffect,
  type HqAssetBank,
  type HqCharacterPalette,
  type HqHumanRig,
  type RideHandlebarTargets,
  type WandCollapseEnvelope,
  type WandStatusAnimState,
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
 * Builds sculpted, tapered dual exhaust plasma plumes (outer electric-cyan sheath + inner
 * safety-orange/gold core for both left & right tailpipes) into a single 1-draw-call BufferGeometry
 * with `aFlame = vec3(tAlong, angle, layerId)` for the animated Mach-diamond GLSL jet shader.
 */
function buildDualFlameGeometry(): THREE.BufferGeometry {
  const pipes = [-0.26, 0.26] as const;
  const layers = [
    { len: 0.74, maxR: 0.098, zStart: -0.02, layerId: 0.0 }, // outer electric-cyan plasma sheath
    { len: 0.50, maxR: 0.056, zStart: -0.02, layerId: 1.0 }, // inner safety-orange/gold core
  ] as const;
  const radSegs = 12;
  const lenSegs = 6;
  const vertsPerPlume = (radSegs + 1) * (lenSegs + 1);
  const idxPerPlume = radSegs * lenSegs * 6;
  const totalPlumes = pipes.length * layers.length;

  const positions = new Float32Array(totalPlumes * vertsPerPlume * 3);
  const normals = new Float32Array(totalPlumes * vertsPerPlume * 3);
  const flameAttr = new Float32Array(totalPlumes * vertsPerPlume * 3);
  const indices = new Uint16Array(totalPlumes * idxPerPlume);

  const plumeRadius = (t: number, maxR: number): number => {
    if (t < 0.16) {
      return maxR * (0.56 + 0.44 * Math.sin((t / 0.16) * Math.PI * 0.5));
    }
    return maxR * Math.max(0.012, Math.pow(1 - (t - 0.16) / 0.84, 1.32));
  };

  let vOff = 0;
  let iOff = 0;
  for (const pipeX of pipes) {
    for (const layer of layers) {
      const baseV = vOff;
      for (let r = 0; r <= lenSegs; r++) {
        const t = r / lenSegs;
        const rad = plumeRadius(t, layer.maxR);
        const z = layer.zStart + t * layer.len;
        const eps = 0.02;
        const drdt =
          (plumeRadius(Math.min(1, t + eps), layer.maxR) - plumeRadius(Math.max(0, t - eps), layer.maxR)) /
          (2 * eps * layer.len);
        for (let s = 0; s <= radSegs; s++) {
          const ang = (s / radSegs) * Math.PI * 2;
          const ca = Math.cos(ang);
          const sa = Math.sin(ang);
          const vi = vOff * 3;
          positions[vi] = pipeX + ca * rad;
          positions[vi + 1] = sa * rad;
          positions[vi + 2] = z;

          // Smooth outward normal accounting for plume taper slope
          const nz = -drdt;
          const invLen = 1 / Math.sqrt(1 + nz * nz);
          normals[vi] = ca * invLen;
          normals[vi + 1] = sa * invLen;
          normals[vi + 2] = nz * invLen;

          flameAttr[vi] = t;
          flameAttr[vi + 1] = ang;
          flameAttr[vi + 2] = layer.layerId;
          vOff++;
        }
      }
      const stride = radSegs + 1;
      for (let r = 0; r < lenSegs; r++) {
        for (let s = 0; s < radSegs; s++) {
          const a = baseV + r * stride + s;
          const b = a + 1;
          const c = a + stride;
          const d = c + 1;
          indices[iOff++] = a;
          indices[iOff++] = c;
          indices[iOff++] = b;
          indices[iOff++] = b;
          indices[iOff++] = c;
          indices[iOff++] = d;
        }
      }
    }
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('aFlame', new THREE.BufferAttribute(flameAttr, 3));
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  return merged;
}

/** Soft, tight radial nozzle heat-glow cards tucked inside both tailpipe openings (1 draw call). */
function buildExhaustGlowGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const x of [-0.26, 0.26]) {
    const v = new THREE.PlaneGeometry(0.22, 0.22);
    v.translate(x, 0, 0.01);
    parts.push(v);
    const h = new THREE.PlaneGeometry(0.18, 0.42);
    h.rotateX(-Math.PI / 2);
    h.translate(x, 0, 0.16);
    parts.push(h);
  }
  const merged = mergeGeometries(parts, false) ?? new THREE.PlaneGeometry(0.22, 0.22);
  for (const p of parts) p.dispose();
  return merged;
}

/** Two soft tire contact patches (front + rear) merged into a single ground-plane geometry. */
function buildTireContactGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const z of [-0.8, 0.8]) {
    const g = new THREE.PlaneGeometry(0.44, 0.78);
    g.rotateX(-Math.PI / 2);
    g.translate(0, 0, z);
    parts.push(g);
  }
  const merged = mergeGeometries(parts, false) ?? new THREE.PlaneGeometry(0.4, 0.8);
  for (const p of parts) p.dispose();
  return merged;
}

const NITRO_SPARK_COUNT = 30;
const _skidTmpA = new THREE.Vector3();
const _skidTmpB = new THREE.Vector3();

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
  dualFlames: THREE.BufferGeometry;
  tailGlow: THREE.PlaneGeometry;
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
  exhaustGlow: THREE.BufferGeometry;
  tireContact: THREE.BufferGeometry;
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
    dualFlames: buildDualFlameGeometry(),
    tailGlow: new THREE.PlaneGeometry(0.32, 0.12),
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
    exhaustGlow: buildExhaustGlowGeometry(),
    tireContact: buildTireContactGeometry(),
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
      opacity: 0.8,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
  }
  return _hqShadowMat;
}
// HDR (>1.0) unlit colors so brake LEDs & nitro plasma clear the selective bloom threshold cleanly
const _brakeOnMat = new THREE.MeshBasicMaterial({
  color: new THREE.Color(0xff1e3e).multiplyScalar(3.0),
});
let _tailGlowMat: THREE.MeshBasicMaterial | null = null;
function getTailGlowMat(): THREE.MeshBasicMaterial {
  if (!_tailGlowMat) {
    _tailGlowMat = new THREE.MeshBasicMaterial({
      map: getHqRadialGlowTexture(),
      color: new THREE.Color(0xff183c).multiplyScalar(1.85),
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
  }
  return _tailGlowMat;
}

const _flameTimeUniform = { value: 0 };
const FLAME_VERT = /* glsl */ `
  attribute vec3 aFlame; // x=tAlong (0..1), y=angle, z=layerId (0=outer cyan, 1=inner orange/gold)
  uniform float uTime;
  varying float vAlong;
  varying float vAngle;
  varying float vLayer;
  varying vec3 vViewNrm;
  varying vec3 vViewDir;
  void main() {
    float t = aFlame.x;
    float ang = aFlame.y;
    float pipeX = position.x < 0.0 ? -0.26 : 0.26;
    vec3 rel = vec3(position.x - pipeX, position.y, position.z);
    // High-frequency aerodynamic jet flutter & Mach-diamond radial breathing
    float breath = 1.0 + 0.09 * sin(uTime * 54.0 - t * 13.0 + ang * 2.0) * (0.35 + 0.65 * t);
    rel.xy *= breath;
    rel.x += sin(uTime * 42.0 - t * 9.0 + pipeX * 16.0) * 0.015 * t * t;
    rel.y += cos(uTime * 38.0 - t * 8.0 + pipeX * 11.0) * 0.012 * t * t;
    vec3 finalPos = vec3(pipeX + rel.x, rel.y, rel.z);
    vec4 mvPos = modelViewMatrix * vec4(finalPos, 1.0);
    vAlong = t;
    vAngle = ang;
    vLayer = aFlame.z;
    vViewNrm = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`;
const FLAME_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uRage;
  varying float vAlong;
  varying float vAngle;
  varying float vLayer;
  varying vec3 vViewNrm;
  varying vec3 vViewDir;
  void main() {
    float t = clamp(vAlong, 0.0, 1.0);
    // Soft Fresnel volume edge fade eliminates rigid geometric cone edges
    float ndotv = abs(dot(normalize(vViewNrm), normalize(vViewDir)));
    float fresnel = pow(clamp(ndotv, 0.0, 1.0), 0.48);
    // Supersonic Mach shock-diamonds + streaming plasma filaments
    float mach = pow(0.5 + 0.5 * sin(t * 22.0 - uTime * 58.0), 2.4);
    float streak = 0.80 + 0.20 * sin(vAngle * 5.0 + t * 6.0 - uTime * 28.0);
    float nozzle = smoothstep(0.0, 0.08, t);
    float tip = pow(1.0 - t, vLayer > 0.5 ? 1.4 : 1.3);

    // Saturated non-clipping plasma palette: pure electric cyan (#2ce6ff) sheath + fiery orange/gold (#ffae33) core
    // Keeping opposite channels low prevents additive blending from clipping to flat solid white!
    vec3 outerNorm = mix(vec3(0.06, 0.86, 1.0), vec3(0.02, 0.42, 1.0), smoothstep(0.12, 0.86, t));
    vec3 outerRage = mix(vec3(1.0, 0.12, 0.30), vec3(1.0, 0.34, 0.04), smoothstep(0.14, 0.85, t));
    vec3 coreNorm = mix(vec3(1.0, 0.58, 0.08), vec3(1.0, 0.28, 0.02), smoothstep(0.18, 0.84, t));
    vec3 coreRage = mix(vec3(1.0, 0.78, 0.14), vec3(1.0, 0.38, 0.04), smoothstep(0.18, 0.84, t));

    vec3 outerCol = mix(outerNorm, outerRage, uRage) + mix(vec3(0.06, 0.26, 0.34), vec3(0.28, 0.12, 0.04), uRage) * mach;
    vec3 coreCol = mix(coreNorm, coreRage, uRage) + vec3(0.25, 0.22, 0.04) * mach;

    vec3 col = vLayer > 0.5 ? coreCol * 1.55 : outerCol * 1.45;
    float layerAlpha = vLayer > 0.5 ? 0.96 : 0.90;
    float alpha = nozzle * tip * fresnel * streak * (0.76 + 0.24 * mach) * layerAlpha;
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.96));
  }
`;
let _flameMatNormal: THREE.ShaderMaterial | null = null;
let _flameMatRage: THREE.ShaderMaterial | null = null;
function getNitroFlameMat(rage: boolean): THREE.ShaderMaterial {
  const make = (r: number) =>
    new THREE.ShaderMaterial({
      uniforms: {
        uTime: _flameTimeUniform,
        uRage: { value: r },
      },
      vertexShader: FLAME_VERT,
      fragmentShader: FLAME_FRAG,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
      toneMapped: false,
    });
  if (rage) {
    if (!_flameMatRage) _flameMatRage = make(1.0);
    return _flameMatRage;
  }
  if (!_flameMatNormal) _flameMatNormal = make(0.0);
  return _flameMatNormal;
}
let _hqTireContactMat: THREE.MeshBasicMaterial | null = null;
function getHqTireContactMat(): THREE.MeshBasicMaterial {
  if (!_hqTireContactMat) {
    _hqTireContactMat = new THREE.MeshBasicMaterial({
      map: getHqContactShadowTexture(),
      transparent: true,
      opacity: 0.86,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      toneMapped: false,
    });
  }
  return _hqTireContactMat;
}
let _exhaustGlowNormalMat: THREE.MeshBasicMaterial | null = null;
let _exhaustGlowRageMat: THREE.MeshBasicMaterial | null = null;
function getExhaustGlowMat(rage: boolean): THREE.MeshBasicMaterial {
  const make = (hex: number) =>
    new THREE.MeshBasicMaterial({
      map: getHqRadialGlowTexture(),
      color: new THREE.Color(hex).multiplyScalar(1.05),
      transparent: true,
      opacity: 0.62,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
  if (rage) {
    if (!_exhaustGlowRageMat) _exhaustGlowRageMat = make(0xff3d24);
    return _exhaustGlowRageMat;
  }
  if (!_exhaustGlowNormalMat) _exhaustGlowNormalMat = make(0xff9620);
  return _exhaustGlowNormalMat;
}
let _sparkMat: THREE.PointsMaterial | null = null;
function getSparkMat(): THREE.PointsMaterial {
  if (!_sparkMat) {
    _sparkMat = new THREE.PointsMaterial({
      map: getHqRadialGlowTexture(),
      color: new THREE.Color(0xff9d1c).multiplyScalar(2.4),
      size: 0.095,
      sizeAttenuation: true,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
  }
  return _sparkMat;
}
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
  private readonly tailGlowMesh: THREE.Mesh;
  private readonly nitroFlameMesh: THREE.Mesh;
  private readonly exhaustGlowMesh: THREE.Mesh;
  private nitroSparks: THREE.Points | null = null;
  private nitroSparkData: Float32Array | null = null; // per spark: vx, vy, vz, age, life
  private lastFxTime = -1;
  // World-space previous tire contact points for crisp drift/brake skidmarks (local rider only)
  private readonly skidPrevRear = new THREE.Vector3();
  private readonly skidPrevFront = new THREE.Vector3();
  private skidHasPrev = false;
  private readonly tireContactMesh: THREE.Mesh;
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
  private readonly wandDizzy = new WandDizzyEffect();
  private readonly wandAnimState: WandStatusAnimState = {
    wandSlow: 0,
    wandCollapse: 0,
    wandCollapseElapsed: 0,
    timeSec: 0,
  };
  private readonly wandEnv = createWandCollapseEnvelope();
  private readonly tmpHeadWorld = new THREE.Vector3();
  private readonly rideGripTargets: RideHandlebarTargets = {
    left: new THREE.Vector3(),
    right: new THREE.Vector3(),
  };
  private prevRiderHp = -1;
  private rideHitFlinch = 0;
  private lastRideAnimTime = -1;
  private isFirstPersonCockpit = false;
  private lastSpeedTuck = 0;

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

    // Dense soft tire contact patches (HQ only) so tires sit firmly on the asphalt
    this.tireContactMesh = new THREE.Mesh(geos.tireContact, getHqTireContactMat());
    this.tireContactMesh.position.y = 0.045;
    this.tireContactMesh.renderOrder = 1;
    this.tireContactMesh.visible = false;
    this.root.add(this.tireContactMesh);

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
    this.root.add(this.wandDizzy.group);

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

    // Persistent tight ruby-red LED taillight halo in HQ mode for sharp chase-view pop (flares on brake)
    this.tailGlowMesh = new THREE.Mesh(geos.tailGlow, getTailGlowMat());
    this.tailGlowMesh.position.set(0, 0.912, 1.066);
    this.tailGlowMesh.renderOrder = 8;
    this.tailGlowMesh.visible = false;
    this.bikePivot.add(this.tailGlowMesh);

    // Rear insulated delivery box (shown only for Meituan / Ele.me delivery riders)
    this.deliveryBoxMesh = new THREE.Mesh(geos.deliveryBox, getCachedLambertMat(0x1a1c26));
    this.deliveryBoxMesh.position.set(0, 1.18, 0.86);
    this.deliveryBoxMesh.visible = false;
    this.bikePivot.add(this.deliveryBoxMesh);

    // Merged dual nitro plasma jet plumes (outer cyan sheath + inner orange-gold core = 1 draw call!)
    this.nitroFlameMesh = new THREE.Mesh(geos.dualFlames, getNitroFlameMat(false));
    this.nitroFlameMesh.position.set(0, 0.48, 1.12);
    this.nitroFlameMesh.visible = false;
    this.nitroFlameMesh.renderOrder = 9;
    this.bikePivot.add(this.nitroFlameMesh);

    // Tailpipe heat-bloom glow cards (child of flame so visibility/position follow automatically)
    this.exhaustGlowMesh = new THREE.Mesh(geos.exhaustGlow, getExhaustGlowMat(false));
    this.exhaustGlowMesh.renderOrder = 9;
    this.nitroFlameMesh.add(this.exhaustGlowMesh);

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

    // Handheld models for the lightweight rider rig.
    for (const def of CUSTOM_WEAPON_VISUALS) {
      const wL = cloneCustomWeaponMesh(def.kind);
      wL.scale.setScalar(def.scale);
      wL.position.set(-0.04, -0.32, -0.32);
      wL.rotation.x = Math.PI * 0.58;
      wL.visible = false;
      this.leftArmPivot.add(wL);
      this.leftCustomWeapons[def.id] = wL;

      const wR = cloneCustomWeaponMesh(def.kind);
      wR.scale.setScalar(def.scale);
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

  setFirstPersonCockpit(enabled: boolean): void {
    this.isFirstPersonCockpit = enabled;
  }

  /**
   * Computes exact first-person rider-eye world position & forward look target directly
   * from `bikePivot`, framing both hands gripping the handlebars + Ducati dash/mirrors.
   */
  getFirstPersonEyeWorld(outPos: THREE.Vector3, outLook: THREE.Vector3): boolean {
    if (!this.root.visible) return false;
    this.root.updateMatrixWorld(true);
    let eyeY = 1.29;
    if (this.hqBikeGroup?.userData.isDedicatedDeliveryScooter) {
      eyeY = this.deliveryRole === 'eleme' ? 1.37 : 1.28;
    }
    const eyeX = this.riderGroup.position.x * 0.42;
    outPos.set(eyeX, eyeY - this.lastSpeedTuck * 0.055, 0.14);
    outLook.set(eyeX * 0.5, 0.68, -16.0);
    outPos.applyMatrix4(this.bikePivot.matrixWorld);
    outLook.applyMatrix4(this.bikePivot.matrixWorld);
    return true;
  }

  setDistanceLod(absDs: number): void {
    const showShadow = absDs < 92;
    if (showShadow !== this.shadowEnabled) {
      this.shadowEnabled = showShadow;
      this.shadowMesh.visible = showShadow;
      this.tireContactMesh.visible = showShadow && this.isHqActive();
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
    this.tireContactMesh.visible = active && this.shadowEnabled;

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
        this.tailGlowMesh.position.set(0, 0.65, 0.955);
      } else {
        this.brakeGlowMesh.position.set(0, 0.912, 1.058);
        this.tailGlowMesh.position.set(0, 0.912, 1.07);
      }
      this.tailGlowMesh.visible = true;
    } else {
      this.nitroFlameMesh.position.set(0, 0.48, 1.12);
      this.brakeGlowMesh.position.set(0, 0.84, 1.03);
      this.tailGlowMesh.visible = false;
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
    // High-saturation glossy lacquer tones (match cloneHqSuperbike clearcoat paint)
    const pCol = zeldaTone(this.currentPrimaryHex, 1.14, 0.8).clone();
    const aCol = zeldaTone(this.currentAccentHex, 1.12, 0.82).clone();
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
        this.tailGlowMesh.position.set(0, 0.65, 0.955);
      } else {
        this.brakeGlowMesh.position.set(0, 0.912, 1.058);
        this.tailGlowMesh.position.set(0, 0.912, 1.07);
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
      if (this.tireContactMesh.visible) {
        // Contact patches tighten & vanish as the bike leaves the ground (jumps / wheelies / crashes)
        const contact = state.crashed ? 0 : Math.max(0, 1 - airY * 1.6);
        const c = Math.max(0.001, contact);
        this.tireContactMesh.scale.set(0.6 + 0.4 * c, 1, c);
        this.tireContactMesh.position.y = Math.max(0.035, 0.045 - airY);
      }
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

    // Brake light glow mesh only draws when actively braking; persistent HQ taillight halo pops from chase view
    this.brakeGlowMesh.visible = !state.onFoot && state.braking;
    const showTailHalo = this.isHqActive() && !state.onFoot && !state.crashed;
    this.tailGlowMesh.visible = showTailHalo;
    if (showTailHalo) {
      if (state.braking) {
        this.tailGlowMesh.scale.set(1.55, 1.45, 1);
      } else {
        this.tailGlowMesh.scale.set(1.0, 1.0, 1);
      }
    }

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

    // Dual nitro / enraged GLSL plasma jet flames (single merged mesh!)
    const showFlames = !state.onFoot && (enraged || state.nitroActive || state.turboShieldTimer > 0) && !state.crashed;
    this.nitroFlameMesh.visible = showFlames;
    if (showFlames) {
      _flameTimeUniform.value = timeSec;
      const targetMat = getNitroFlameMat(enraged);
      if (this.nitroFlameMesh.material !== targetMat) {
        this.nitroFlameMesh.material = targetMat;
      }
      const modScale = 1 + (state.engineLevel ?? 0) * 0.08 + (state.nitroLevel ?? 0) * 0.08;
      const baseLen = enraged || state.turboShieldTimer > 0 ? 1.15 : 0.94;
      const flicker =
        (baseLen + 0.16 * Math.sin(timeSec * 52.0) + 0.06 * Math.cos(timeSec * 89.0)) * modScale;
      const widthScale = 1 + (state.engineLevel ?? 0) * 0.05;
      this.nitroFlameMesh.scale.set(widthScale, widthScale, flicker);
      const glowMat = getExhaustGlowMat(enraged);
      if (this.exhaustGlowMesh.material !== glowMat) this.exhaustGlowMesh.material = glowMat;
      // Subtle warm nozzle heat glow tucked inside tailpipe opening
      const pulse = 0.88 + 0.16 * Math.sin(timeSec * 41.0) + 0.08 * Math.sin(timeSec * 83.0);
      this.exhaustGlowMesh.scale.set(pulse, pulse, pulse / Math.max(0.4, flicker));
    }
    this.updateNitroSparks(showFlames, enraged, timeSec);
    this.updateSkidmarks(state);

    const hqOn = this.isHqActive();
    const wEnv = evaluateWandCollapseEnvelope(
      state.wandSlow ?? 0,
      state.wandCollapse ?? 0,
      state.wandCollapseElapsed,
      timeSec,
      this.wandEnv
    );
    if (state.onFoot) {
      // Parked empty motorcycle resting gently on kickstand — hide seated rider & weapons!
      this.riderGroup.visible = false;
      this.wandDizzy.group.visible = false;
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
      for (const { id } of CUSTOM_WEAPON_VISUALS) {
        setCustomWeaponVisible(this.leftCustomWeapons[id], false);
        setCustomWeaponVisible(this.rightCustomWeapons[id], false);
      }
      this.bikePivot.position.set(0, 0, 0);
      this.bikePivot.rotation.set(0, 0, -0.18);
      this.torsoGroup.rotation.set(0, 0, 0);
      this.torsoGroup.scale.set(1, 1, 1);
      if (this.hqHumanRig) {
        this.hqHumanRig.root.position.set(0, -0.78, -0.05);
      }
    } else if (state.crashed) {
      this.riderGroup.visible = true;
      this.wandDizzy.group.visible = false;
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
      this.torsoGroup.rotation.set(0, 0, 0);
      this.torsoGroup.scale.set(1, 1, 1);
      if (this.hqHumanRig) {
        this.hqHumanRig.root.position.set(0, -0.78, -0.05);
      }
    } else {
      this.riderGroup.visible = true;
      this.upperBodyMesh.visible = !hqOn;
      this.charFloatMesh.visible = !hqOn && this.hasCharFloat;
      const baseAirY = state.freeRoam ? 0 : state.y;
      this.bikePivot.position.set(0, baseAirY, 0);
      this.bikePivot.rotation.y =
        state.spinOutTimer > 0 ? state.spinOutTimer * Math.PI * 3.8 : 0;

      const wheeliePitch = Math.max(state.wheelie * 0.42, state.wheelieCharge * 0.92);
      const speedTuck = Math.min(1, Math.abs(state.speed) / 58);
      this.lastSpeedTuck = speedTuck;

      if (wEnv.collapseW > 0.001) {
        // 3-Phase Riding Collapse:
        // Motorcycle leans gently (~22 deg to the left, away from slumping rider) while rider slides
        // smoothly sideways off the saddle down onto the road (y = 0) beside the bike!
        const bikeTiltZ = 0.38 * wEnv.bikeTiltW; // +0.38 rad ≈ +21.8°
        const bikeZ = -state.lean * (1 - wEnv.bikeTiltW) + bikeTiltZ;
        this.bikePivot.rotation.z = bikeZ;
        this.bikePivot.rotation.x = wheeliePitch * (1 - wEnv.bikeTiltW);

        const slideT = wEnv.slideOutT;
        const outCurve = Math.sin(slideT * Math.PI * 0.5);
        const startX = state.lean * 0.24;
        const startY = 0.84 - speedTuck * 0.06;
        const startZ = 0.26;
        // Target ground anchor in root space beside bike (+X = right side of motorcycle)
        const targetX = hqOn ? 0.96 : 0.98;
        const targetY = hqOn ? 0.0 : 0.20 - wEnv.settleBounce * 0.03 + wEnv.bracePush * 0.14;
        const targetZ = hqOn ? 0.18 : 0.22;

        // Smooth arc off saddle: clears saddle lip slightly on exit then gravity-settles cleanly onto road
        const dropBlend = Math.pow(slideT, 1.38);
        const arcLift = Math.sin(slideT * Math.PI) * 0.07;
        const wx = startX + (targetX - startX) * outCurve;
        const wy = startY + (targetY - startY) * dropBlend + arcLift;
        const wz = startZ + (targetZ - startZ) * slideT;

        // Counter-rotate riderGroup inside bikePivot so slumped rider lies flat on the horizontal road (y = 0)!
        const cosZ = Math.cos(-bikeZ);
        const sinZ = Math.sin(-bikeZ);
        this.riderGroup.position.set(wx * cosZ - wy * sinZ, wx * sinZ + wy * cosZ, wz);
        this.riderGroup.rotation.set(0, 0, -state.lean * 0.25 * (1 - slideT) - bikeZ * slideT);

        // Pixel / custom rider torso rolls limply onto right side on the asphalt with 1.6 Hz heavy breathing
        const pw = wEnv.pelvisW;
        const tw = wEnv.torsoW;
        const brace = wEnv.bracePush;
        this.torsoGroup.rotation.set(
          -speedTuck * 0.22 * (1 - tw) + (0.28 - brace * 0.16) * tw + wEnv.shiverX * 0.03,
          -0.22 * pw,
          (-1.36 + brace * 0.26) * pw + wEnv.shiverZ * 0.03
        );
        const breathScale = 1 + wEnv.breath * 0.028;
        this.torsoGroup.scale.set(breathScale, 1, breathScale);

        if (this.hqHumanRig) {
          // Smoothly lift rig root from seated saddle offset (-0.78) to exact road-plane (0.0) as rider slides off
          this.hqHumanRig.root.position.set(
            0,
            -0.78 * (1 - slideT),
            -0.05 * (1 - slideT)
          );
        }
      } else {
        const s = wEnv.slowEnv;
        this.bikePivot.rotation.z = -state.lean + (s > 0 ? wEnv.shiverZ * 0.026 : 0);
        this.bikePivot.rotation.x = wheeliePitch;
        this.riderGroup.position.set(
          state.lean * 0.24 + (s > 0 ? wEnv.shiverX * 0.015 : 0),
          0.84 - speedTuck * 0.06 - s * 0.035,
          0.26
        );
        this.riderGroup.rotation.set(0, 0, -state.lean * 0.25);
        this.torsoGroup.rotation.set(
          -speedTuck * 0.22 - s * 0.14 + (s > 0 ? wEnv.shiverX * 0.04 : 0),
          s > 0 ? wEnv.shiverY * 0.035 : 0,
          s > 0 ? wEnv.shiverZ * 0.065 + wEnv.headWobble * 0.06 : 0
        );
        this.torsoGroup.scale.set(1, 1, 1);
        if (this.hqHumanRig) {
          this.hqHumanRig.root.position.set(0, -0.78, -0.05);
        }
      }

      // Sync weapons & pixel limbs before HQ rig posing so limp finger relaxation isn't overwritten
      this.updateCombatLimbs(state.weapon, state.attackSide, state.attackPhase, timeSec, wEnv);

      // Subtle upper-body hit-flinch when mounted rider takes damage (keeps handlebar grip intact)
      const flinchDt =
        this.lastRideAnimTime >= 0 ? Math.max(0.001, Math.min(0.05, timeSec - this.lastRideAnimTime)) : 1 / 60;
      this.lastRideAnimTime = timeSec;
      if (this.prevRiderHp >= 0 && state.hp < this.prevRiderHp - 0.5 && !state.crashed) {
        this.rideHitFlinch = 1.0;
      }
      this.prevRiderHp = state.hp;
      if (this.rideHitFlinch > 0) {
        this.rideHitFlinch = Math.max(0, this.rideHitFlinch - flinchDt / 0.28);
      }

      if (hqOn && this.hqHumanRig) {
        this.wandAnimState.wandSlow = state.wandSlow ?? 0;
        this.wandAnimState.wandCollapse = state.wandCollapse ?? 0;
        this.wandAnimState.wandCollapseElapsed = state.wandCollapseElapsed ?? 0;
        this.wandAnimState.timeSec = timeSec;

        // Compute live fork-steered handlebar grip positions in hqHumanRig.root local space
        let gx = 0.325;
        let gy = 1.005;
        let gz = -0.392;
        let forkZ = -0.5;
        if (this.hqBikeGroup?.userData.isDedicatedDeliveryScooter) {
          if (this.deliveryRole === 'eleme') {
            gx = 0.38;
            gy = 1.14;
            gz = -0.47;
          } else {
            gx = 0.37;
            gy = 0.98;
            gz = -0.42;
          }
        }
        if (this.hqForkNode) {
          forkZ = this.hqForkNode.position.z;
        }
        const forkYaw = this.hqForkNode ? this.hqForkNode.rotation.y : 0;
        const cosFy = Math.cos(forkYaw);
        const sinFy = Math.sin(forkYaw);
        const dz = gz - forkZ;

        const rPos = this.riderGroup.position;
        const cosRz = Math.cos(-this.riderGroup.rotation.z);
        const sinRz = Math.sin(-this.riderGroup.rotation.z);
        const hPos = this.hqHumanRig.root.position;
        const invScale = 1 / (this.hqHumanRig.root.scale.x || 1);

        for (let sIdx = 0; sIdx < 2; sIdx++) {
          const sx = sIdx === 0 ? -gx : gx;
          // Rotate grip around fork steering axis Y
          const bx = sx * cosFy + dz * sinFy;
          const by = gy;
          const bz = forkZ - sx * sinFy + dz * cosFy;
          // bikePivot -> riderGroup local
          const rx = bx - rPos.x;
          const ry = by - rPos.y;
          const rz = bz - rPos.z;
          const ux = rx * cosRz - ry * sinRz;
          const uy = rx * sinRz + ry * cosRz;
          // riderGroup -> hqHumanRig.root local
          const out = sIdx === 0 ? this.rideGripTargets.left : this.rideGripTargets.right;
          out.set((ux - hPos.x) * invScale, (uy - hPos.y) * invScale, (rz - hPos.z) * invScale);
        }

        poseHqHumanRiding(
          this.hqHumanRig,
          speedTuck,
          state.weapon,
          state.attackSide,
          state.attackPhase,
          state.lean,
          wEnv.active ? this.wandAnimState : undefined,
          this.rideHitFlinch,
          this.rideGripTargets
        );

        // In 1st-person cockpit view, collapse head/neck bones so hair/hats never clip into the lens
        // while keeping both shoulders, forearms, hands, and weapons fully visible gripping the handlebars!
        const hideHead = this.isFirstPersonCockpit && !state.crashed;
        const headScale = hideHead ? 0.0001 : 1;
        const headBone = this.hqHumanRig.bones['head'];
        const neckBone = this.hqHumanRig.bones['neck'];
        if (headBone) headBone.scale.setScalar(headScale);
        if (neckBone) neckBone.scale.setScalar(headScale);
      } else if (!hqOn) {
        const hidePixelHead = this.isFirstPersonCockpit && !state.crashed;
        this.upperBodyMesh.visible = !hidePixelHead;
        if (this.hasCharFloat) this.charFloatMesh.visible = !hidePixelHead;
      }

      // Delicate pinkish-white dizzy / tingle wave rings hovering cleanly above the rider's head
      if (wEnv.active && wEnv.dizzyAlpha > 0.01) {
        this.root.updateMatrixWorld(true);
        const headBone = hqOn && this.hqHumanRig
          ? (this.hqHumanRig.bones['head'] ?? this.hqHumanRig.bones['neck'] ?? this.hqHumanRig.bones['chest'])
          : null;
        if (headBone) {
          headBone.getWorldPosition(this.tmpHeadWorld);
          this.root.worldToLocal(this.tmpHeadWorld);
        } else {
          this.tmpHeadWorld.set(0, 0.78, -0.20);
          this.torsoGroup.localToWorld(this.tmpHeadWorld);
          this.root.worldToLocal(this.tmpHeadWorld);
        }
        this.wandDizzy.update(
          wEnv,
          this.tmpHeadWorld.x,
          this.tmpHeadWorld.y,
          this.tmpHeadWorld.z,
          timeSec
        );
      } else {
        this.wandDizzy.group.visible = false;
      }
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
        this.plateSprite.position.y = 2.48 + (state.freeRoam ? 0 : state.y) - 0.72 * wEnv.pelvisW;
      }
    }
  }

  /** Lays world-anchored dark rubber skidmarks under the local rider's tires while drifting / hard braking. */
  private updateSkidmarks(state: RiderRenderState): void {
    if (!state.isLocal) return;
    const decals = GroundDecals.getActive();
    const speed = Math.abs(state.speed);
    const airY = state.freeRoam ? 0 : state.y;
    const grounded = airY < 0.06 && !state.onFoot && !state.crashed && state.wheelie < 0.2;
    const leanAbs = Math.abs(state.lean);
    // Only near-max lean (full steer + lateral slide, |lean| caps at 0.56) at speed reads as a drift
    const drift = speed > 18 ? Math.max(0, (leanAbs - 0.49) * 9) : 0;
    const brake = state.braking && speed > 11 ? 0.8 : 0;
    const spin = state.spinOutTimer > 0 ? 1 : 0;
    const intensity = Math.min(1, Math.max(drift, brake, spin));
    if (!decals || !grounded || speed < 7 || intensity < 0.08) {
      this.skidHasPrev = false;
      return;
    }
    const lateral = state.lean * 0.05;
    const rear = _skidTmpA.set(lateral, 0, 0.8);
    const front = _skidTmpB.set(lateral, 0, -0.8);
    this.root.updateWorldMatrix(true, false);
    this.root.localToWorld(rear);
    this.root.localToWorld(front);
    if (!this.skidHasPrev) {
      this.skidPrevRear.copy(rear);
      this.skidPrevFront.copy(front);
      this.skidHasPrev = true;
      return;
    }
    const segLen = Math.max(0.5, speed * 0.03);
    const moved = rear.distanceTo(this.skidPrevRear);
    if (moved > 4.0) {
      this.skidPrevRear.copy(rear);
      this.skidPrevFront.copy(front);
      return;
    }
    if (moved < segLen) return;
    decals.spawnSkidSegmentWorld(this.skidPrevRear, rear, 0.17, 0.35 + intensity * 0.55);
    if (brake > 0 || spin > 0) {
      decals.spawnSkidSegmentWorld(this.skidPrevFront, front, 0.13, 0.25 + intensity * 0.4);
    }
    this.skidPrevRear.copy(rear);
    this.skidPrevFront.copy(front);
  }

  /** Lightweight pooled ember sparks spitting from the tailpipes while nitro / rage flames burn. */
  private updateNitroSparks(active: boolean, enraged: boolean, timeSec: number): void {
    const dt = this.lastFxTime < 0 ? 0 : Math.max(0, Math.min(0.05, timeSec - this.lastFxTime));
    this.lastFxTime = timeSec;
    if (!active && (!this.nitroSparks || !this.nitroSparks.visible)) return;
    if (!this.nitroSparks) {
      const geo = new THREE.BufferGeometry();
      const pos = new Float32Array(NITRO_SPARK_COUNT * 3);
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
      geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.5, 1.6), 3);
      this.nitroSparks = new THREE.Points(geo, getSparkMat());
      this.nitroSparks.renderOrder = 9;
      this.nitroSparks.frustumCulled = false;
      this.nitroSparkData = new Float32Array(NITRO_SPARK_COUNT * 5);
      for (let i = 0; i < NITRO_SPARK_COUNT; i++) {
        this.nitroSparkData[i * 5 + 3] = 1;
        this.nitroSparkData[i * 5 + 4] = 1; // expired
        pos[i * 3 + 1] = -100;
      }
      this.bikePivot.add(this.nitroSparks);
    }
    const sparks = this.nitroSparks;
    const data = this.nitroSparkData!;
    const posAttr = sparks.geometry.getAttribute('position') as THREE.BufferAttribute;
    const pos = posAttr.array as Float32Array;
    const base = this.nitroFlameMesh.position;
    let anyAlive = false;
    for (let i = 0; i < NITRO_SPARK_COUNT; i++) {
      const d = i * 5;
      data[d + 3] += dt;
      if (data[d + 3] >= data[d + 4]) {
        if (active && Math.random() < 0.76) {
          const side = i & 1 ? 0.26 : -0.26;
          pos[i * 3] = base.x + side + (Math.random() - 0.5) * 0.06;
          pos[i * 3 + 1] = base.y + (Math.random() - 0.5) * 0.05;
          pos[i * 3 + 2] = base.z + 0.06 + Math.random() * 0.16;
          data[d] = side * 1.8 + (Math.random() - 0.5) * 2.6;
          data[d + 1] = 0.8 + Math.random() * 2.0;
          data[d + 2] = 5.2 + Math.random() * 6.0;
          data[d + 3] = 0;
          data[d + 4] = 0.2 + Math.random() * 0.34;
        } else {
          pos[i * 3 + 1] = -100;
          continue;
        }
      }
      data[d + 1] -= 10.5 * dt;
      pos[i * 3] += data[d] * dt;
      pos[i * 3 + 1] += data[d + 1] * dt;
      if (pos[i * 3 + 1] < 0.04) {
        pos[i * 3 + 1] = 0.04;
        data[d + 1] = Math.abs(data[d + 1]) * 0.45; // lively asphalt spark bounce!
      }
      pos[i * 3 + 2] += data[d + 2] * dt;
      anyAlive = true;
    }
    posAttr.needsUpdate = true;
    sparks.visible = anyAlive;
    const mat = sparks.material as THREE.PointsMaterial;
    const targetHex = enraged ? 0xff4c24 : 0xff9d1c;
    if (mat.userData.hex !== targetHex) {
      mat.userData.hex = targetHex;
      mat.color.setHex(targetHex).multiplyScalar(2.4);
    }
  }

  private updateCombatLimbs(
    weapon: WeaponType,
    attackSide: 0 | 1 | 2,
    phase: number,
    timeSec: number,
    wEnv?: WandCollapseEnvelope
  ): void {
    this.leftArmPivot.rotation.set(0, 0, 0);
    this.rightArmPivot.rotation.set(0, 0, 0);
    this.leftLegPivot.rotation.set(0, 0, 0);
    this.rightLegPivot.rotation.set(0, 0, 0);

    const hqOn = this.isHqActive();
    const isCollapsed = Boolean(wEnv && wEnv.collapseW > 0.001);
    const showBat = !hqOn && weapon === 1;
    const showChain = !hqOn && weapon === 2;
    this.leftBat.visible = showBat && attackSide === 1;
    this.rightBat.visible = showBat && attackSide !== 1;
    this.leftChain.visible = showChain && attackSide === 1;
    this.rightChain.visible = showChain && attackSide !== 1;
    for (const { id } of CUSTOM_WEAPON_VISUALS) {
      const showCustom = !hqOn && weapon === id;
      setCustomWeaponVisible(this.leftCustomWeapons[id], showCustom && attackSide === 1);
      setCustomWeaponVisible(this.rightCustomWeapons[id], showCustom && attackSide !== 1);
    }

    if (hqOn && this.hqHumanRig) {
      setHqHumanWeaponVisual(this.hqHumanRig, weapon, attackSide, true);
    }

    const isSwinging = !isCollapsed && attackSide !== 0 && phase > 0;
    const isKicking = isSwinging && weapon === 0;
    const atk = evaluateAttackMotion(isSwinging ? phase : 0, weapon, _bikeAttackPose);

    // Comical high-frequency vibration/buzz shake on AV棒 dome head while attacking!
    const wandBuzzing = weapon === 7 && isSwinging;
    const buzzIntensity = wandBuzzing ? atk.buzzEnvelope : 0;
    if (this.hqHumanRig) {
      animateWandVibration(
        this.hqHumanRig.weapons.custom[7]?.left,
        wandBuzzing && attackSide === 1,
        timeSec,
        buzzIntensity
      );
      animateWandVibration(
        this.hqHumanRig.weapons.custom[7]?.right,
        wandBuzzing && attackSide !== 1,
        timeSec,
        buzzIntensity
      );
    }
    animateWandVibration(
      this.leftCustomWeapons[7],
      !hqOn && wandBuzzing && attackSide === 1,
      timeSec,
      buzzIntensity
    );
    animateWandVibration(
      this.rightCustomWeapons[7],
      !hqOn && wandBuzzing && attackSide !== 1,
      timeSec,
      buzzIntensity
    );

    // Fast path: 1 draw call for entire upper body (with baked idle arms) + 1 draw call for merged idle legs!
    // During riding collapse on pixel/custom riders, switch to articulated arms & legs so all 4 limbs slump naturally!
    if (!hqOn) {
      const useArticulatedArms = isSwinging || isCollapsed;
      const targetUpper = useArticulatedArms ? this.upperNoArmsGeo : this.upperWithArmsGeo;
      if (this.upperBodyMesh.geometry !== targetUpper) {
        this.upperBodyMesh.geometry = targetUpper;
      }
      this.armLMesh.visible = useArticulatedArms;
      this.armRMesh.visible = useArticulatedArms;

      const useArticulatedLegs = isKicking || isCollapsed;
      this.idleLegsMesh.visible = !useArticulatedLegs;
      this.legLMesh.visible = useArticulatedLegs;
      this.legRMesh.visible = useArticulatedLegs;
    } else {
      this.armLMesh.visible = false;
      this.armRMesh.visible = false;
      this.idleLegsMesh.visible = false;
      this.legLMesh.visible = false;
      this.legRMesh.visible = false;
    }

    if (isCollapsed && wEnv) {
      const aw = wEnv.armsW;
      const kw = wEnv.kneeW;
      const brace = wEnv.bracePush;
      const sx = wEnv.shiverX;
      const sz = wEnv.shiverZ;
      // Splayed limp arms resting on road -> pulling in to brace in Phase 3
      this.leftArmPivot.rotation.set(
        (0.32 + brace * 0.45 + wEnv.breath * 0.06) * aw + sx * 0.06,
        0.18 * aw,
        (-0.88 + brace * 0.52) * aw - sz * 0.05
      );
      this.rightArmPivot.rotation.set(
        (0.48 + brace * 0.42) * aw - sx * 0.06,
        -0.22 * aw,
        (0.96 - brace * 0.54) * aw + sz * 0.05
      );
      // Asymmetrically relaxed knees lying beside the bike
      this.leftLegPivot.rotation.set(0.68 * kw, -0.18 * kw, -0.78 * kw);
      this.rightLegPivot.rotation.set(0.42 * kw, 0.14 * kw, -1.12 * kw);
      return;
    }

    if (!isSwinging) return;

    const swing = atk.rideSwing;
    const kick = atk.rideKick;
    const wrist = atk.wristSnap * 0.24;

    if (attackSide === 1) {
      if (weapon === 0) {
        this.leftLegPivot.rotation.z = -kick * 0.85;
        this.leftArmPivot.rotation.z = -swing * 1.15;
        this.leftArmPivot.rotation.y = swing * 0.55;
      } else {
        this.leftArmPivot.rotation.z = -1.25 - swing * 0.55 - wrist;
        this.leftArmPivot.rotation.x = -0.35 + swing * 0.88 + atk.rideWeaponLift * 0.5;
        this.leftArmPivot.rotation.y = swing * 0.68;
      }
    } else if (attackSide === 2) {
      if (weapon === 0) {
        this.rightLegPivot.rotation.z = kick * 0.85;
        this.rightArmPivot.rotation.z = swing * 1.15;
        this.rightArmPivot.rotation.y = -swing * 0.55;
      } else {
        this.rightArmPivot.rotation.z = 1.25 + swing * 0.55 + wrist;
        this.rightArmPivot.rotation.x = -0.35 + swing * 0.88 + atk.rideWeaponLift * 0.5;
        this.rightArmPivot.rotation.y = -swing * 0.68;
      }
    }
  }

  dispose(): void {
    // Only dispose per-instance resources — shared cached geometries & materials (including HqAssetBank) stay alive!
    this.wandDizzy.dispose();
    this.auraMat.dispose();
    if (this.nitroSparks) {
      this.nitroSparks.geometry.dispose();
      this.nitroSparks = null;
    }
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
