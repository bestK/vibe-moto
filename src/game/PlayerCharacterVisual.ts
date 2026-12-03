import * as THREE from 'three';
import { getLang, type Lang } from '../i18n';
import { getAvatarCharacterModel, getSharedBasicVertexMat, getSharedVertexColorMat } from './AvatarModels';
import {
  buildCustomAvatarCharacterModel,
  CustomAvatarSkin,
  getCustomSkinKey,
  getCustomSkinVersion,
} from './CustomAvatarSystem';
import {
  animateWandVibration,
  cloneCustomWeaponMesh,
  cloneHqHumanCharacter,
  createWandCollapseEnvelope,
  CUSTOM_WEAPON_VISUALS,
  ensureHqAvatarLoaded,
  evaluateWandCollapseEnvelope,
  getHqHumanHeadLocalPos,
  setCustomWeaponVisible,
  setHqHumanWeaponVisual,
  updateHqCharacterMaterials,
  WandDizzyEffect,
  type HqAssetBank,
  type HqCharacterPalette,
  type HqHumanRig,
  type HqJumpAnimState,
  type WandStatusAnimState,
} from './HqAssets';
import { poseHqHumanWalking } from './HqHumanWalking';
import { getHqAtlas } from './HqTextures';
import {
  computeFirstPersonFrame,
  createAttackMotionPose,
  createFirstPersonFrame,
  evaluateAttackMotionFromTimer,
} from './CombatMotionSystem';
import {
  createVoxelRigPose,
  HumanoidAnimPlayer,
  loadHumanoidAnimLibrary,
  type EmoteId,
  type TacticalStance,
} from './HumanoidAnimLibrary';
import { ON_FOOT_SWING_SEC } from './OnFootController';
import { AVATAR_COUNT, getAvatarVersion } from './PixelAvatars';
import { drawNameplateCanvas } from './PixelTextures';
import type { WeaponType } from './types';
import { BLOCK_SPEC_BY_ID, BlockType } from './VoxelWorld';
import { createZeldaToonMaterial } from './ZeldaToon';

const _tmpHandScale = new THREE.Vector3();
const _DOWN_Y = new THREE.Vector3(0, -1, 0);
const _POS_Z = new THREE.Vector3(0, 0, 1);

let _sharedSlashGeo: THREE.BufferGeometry | null = null;
let _sharedSlashTex: THREE.CanvasTexture | null = null;

/**
 * Shared tapered Zelda-style crescent slash ribbon geometry & luminous trail texture.
 * Sweeps ~145° in the XZ plane around local Y with razor-tapered ends and hot leading edge.
 */
function getSharedSlashResources(): { geo: THREE.BufferGeometry; tex: THREE.CanvasTexture } {
  if (!_sharedSlashGeo) {
    const segs = 24;
    const innerBase = 0.62;
    const outerBase = 1.24;
    const startAngle = -Math.PI * 0.42;
    const endAngle = Math.PI * 0.42;
    const positions = new Float32Array((segs + 1) * 2 * 3);
    const uvs = new Float32Array((segs + 1) * 2 * 2);
    const indices: number[] = [];

    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const a = startAngle + (endAngle - startAngle) * u;
      // Taper crescent width smoothly to sharp tips at both ends, fullest toward the leading 72% edge
      const taper = Math.sin(u * Math.PI);
      const leadWeight = Math.pow(taper, 0.68) * (0.62 + 0.38 * u);
      const halfSpan = (outerBase - innerBase) * 0.56 * leadWeight;
      const midR = (innerBase + outerBase) * 0.5 + (1 - taper) * 0.08;
      const rIn = midR - halfSpan;
      const rOut = midR + halfSpan;
      const ca = Math.cos(a);
      const sa = Math.sin(a);

      const vIdx = i * 2;
      positions[vIdx * 3] = sa * rIn;
      positions[vIdx * 3 + 1] = 0;
      positions[vIdx * 3 + 2] = -ca * rIn;
      uvs[vIdx * 2] = u;
      uvs[vIdx * 2 + 1] = 0;

      positions[(vIdx + 1) * 3] = sa * rOut;
      positions[(vIdx + 1) * 3 + 1] = 0;
      positions[(vIdx + 1) * 3 + 2] = -ca * rOut;
      uvs[(vIdx + 1) * 2] = u;
      uvs[(vIdx + 1) * 2 + 1] = 1;

      if (i < segs) {
        const a0 = vIdx;
        const a1 = vIdx + 1;
        const b0 = vIdx + 2;
        const b1 = vIdx + 3;
        indices.push(a0, a1, b1, a0, b1, b0);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    _sharedSlashGeo = geo;
  }

  if (!_sharedSlashTex) {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, 256, 64);
      // Stylized BotW cel-shaded slash ribbon: crisp bright outer blade edge + rich colored trail body (pops in daylight!)
      for (let x = 0; x < 256; x++) {
        const u = x / 255;
        const headFade = u < 0.86 ? Math.pow(u / 0.86, 1.15) : Math.max(0, 1 - (u - 0.86) / 0.14);
        const grad = ctx.createLinearGradient(x, 64, x, 0);
        grad.addColorStop(0.0, `rgba(255,255,255,0)`);
        grad.addColorStop(0.24, `rgba(255,235,190,${(0.32 * headFade).toFixed(3)})`);
        grad.addColorStop(0.62, `rgba(255,248,225,${(0.78 * headFade).toFixed(3)})`);
        grad.addColorStop(0.86, `rgba(255,255,255,${(1.0 * headFade).toFixed(3)})`);
        grad.addColorStop(0.95, `rgba(255,255,255,${(0.92 * headFade).toFixed(3)})`);
        grad.addColorStop(1.0, `rgba(255,255,255,0)`);
        ctx.fillStyle = grad;
        ctx.fillRect(x, 0, 1, 64);
      }
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    _sharedSlashTex = tex;
  }

  return { geo: _sharedSlashGeo, tex: _sharedSlashTex };
}

function parseHex(hex: string): number {
  return Number.parseInt(hex.startsWith('#') ? hex.slice(1) : hex, 16) || 0xffffff;
}

function darkenHex(hex: number, factor = 0.62): number {
  const r = Math.max(0, Math.round(((hex >> 16) & 0xff) * factor));
  const g = Math.max(0, Math.round(((hex >> 8) & 0xff) * factor));
  const b = Math.max(0, Math.round((hex & 0xff) * factor));
  return (r << 16) | (g << 8) | b;
}

// Shared static geometries & shadow material pooled across local & remote walking players
let _sharedCharGeos: {
  shadow: THREE.PlaneGeometry;
  arm: THREE.BoxGeometry;
  leg: THREE.BoxGeometry;
  boot: THREE.BoxGeometry;
  heldBlock: THREE.BoxGeometry;
  fpArm: THREE.BoxGeometry;
  fpBlock: THREE.BoxGeometry;
  fpHqSleeve: THREE.CylinderGeometry;
  fpHqCuff: THREE.CylinderGeometry;
  fpHqWrist: THREE.CylinderGeometry;
  fpHqPalm: THREE.CapsuleGeometry;
  fpHqGloveWrap: THREE.BoxGeometry;
  fpHqFinger: THREE.CapsuleGeometry;
  fpHqThumb: THREE.CapsuleGeometry;
} | null = null;

const _sharedCharShadowMat = new THREE.MeshBasicMaterial({
  color: 0x090b14,
  transparent: true,
  opacity: 0.44,
  depthWrite: false,
});
let _sharedHqCharShadowMat: THREE.MeshBasicMaterial | null = null;
function getSharedHqCharShadowMat(): THREE.MeshBasicMaterial {
  if (!_sharedHqCharShadowMat) {
    _sharedHqCharShadowMat = new THREE.MeshBasicMaterial({
      map: getHqAtlas().radialShadowMap,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
  }
  return _sharedHqCharShadowMat;
}

function getSharedCharGeos() {
  if (_sharedCharGeos) return _sharedCharGeos;
  const shadow = new THREE.PlaneGeometry(0.82, 0.82);
  shadow.rotateX(-Math.PI / 2);
  const arm = new THREE.BoxGeometry(0.16, 0.56, 0.16);
  arm.translate(0, -0.24, 0);
  const leg = new THREE.BoxGeometry(0.2, 0.52, 0.2);
  leg.translate(0, -0.26, 0);
  const boot = new THREE.BoxGeometry(0.22, 0.18, 0.24);
  boot.translate(0, -0.59, -0.02);
  _sharedCharGeos = {
    shadow,
    arm,
    leg,
    boot,
    heldBlock: new THREE.BoxGeometry(0.28, 0.28, 0.28),
    fpArm: new THREE.BoxGeometry(0.16, 0.16, 0.48),
    fpBlock: new THREE.BoxGeometry(0.24, 0.24, 0.24),
    fpHqSleeve: new THREE.CylinderGeometry(0.056, 0.074, 0.44, 12),
    fpHqCuff: new THREE.CylinderGeometry(0.062, 0.062, 0.036, 12),
    fpHqWrist: new THREE.CylinderGeometry(0.044, 0.048, 0.065, 10),
    fpHqPalm: new THREE.CapsuleGeometry(0.042, 0.048, 6, 10),
    fpHqGloveWrap: new THREE.BoxGeometry(0.088, 0.064, 0.092),
    fpHqFinger: new THREE.CapsuleGeometry(0.014, 0.042, 4, 8),
    fpHqThumb: new THREE.CapsuleGeometry(0.016, 0.038, 4, 8),
  };
  return _sharedCharGeos;
}

/**
 * Articulated 3D voxel walking character for On-Foot Open World exploration & building.
 * Reuses the player's exact 3D avatar head/outfit from AvatarModels!
 */
export class PlayerCharacterVisual {
  readonly root = new THREE.Group();
  readonly fpHandGroup = new THREE.Group();

  private readonly shadowMesh: THREE.Mesh;
  private readonly bodyPivot = new THREE.Group();
  private readonly upperMesh: THREE.Mesh;
  private readonly floatMesh: THREE.Mesh;
  private readonly leftArmPivot = new THREE.Group();
  private readonly rightArmPivot = new THREE.Group();
  private readonly leftLegPivot = new THREE.Group();
  private readonly rightLegPivot = new THREE.Group();
  private readonly armL: THREE.Mesh;
  private readonly armR: THREE.Mesh;
  private readonly legL: THREE.Mesh;
  private readonly legR: THREE.Mesh;
  private readonly bootL: THREE.Mesh;
  private readonly bootR: THREE.Mesh;
  private readonly armMat: THREE.MeshLambertMaterial;
  private readonly legMat: THREE.MeshLambertMaterial;
  private readonly bootMat: THREE.MeshLambertMaterial;
  private readonly heldBlockMesh: THREE.Mesh;
  private readonly heldBlockMat: THREE.MeshLambertMaterial;
  private readonly hqHeldBlockMat: THREE.MeshStandardMaterial;
  private hqHeldBlockMesh: THREE.Mesh | null = null;

  // First-person held block & melee weapons attached to camera
  private readonly fpBlockMesh: THREE.Mesh;
  private readonly fpBlockMat: THREE.MeshLambertMaterial;
  private readonly hqFpBlockMat: THREE.MeshStandardMaterial;
  private readonly fpArmMesh: THREE.Mesh;
  private readonly fpArmMat: THREE.MeshLambertMaterial;
  private readonly fpHqArmGroup = new THREE.Group();
  private readonly fpHqForearmGroup = new THREE.Group();
  private readonly fpHqSleeveMat: THREE.MeshStandardMaterial;
  private readonly fpHqCuffMat: THREE.MeshStandardMaterial;
  private readonly fpHqSkinMat: THREE.MeshStandardMaterial;
  private readonly fpHqGloveMat: THREE.MeshStandardMaterial;
  private readonly slashMat3p: THREE.MeshBasicMaterial;
  private readonly slashMat1p: THREE.MeshBasicMaterial;
  private readonly slashMesh3p: THREE.Mesh;
  private readonly slashMesh1p: THREE.Mesh;
  private readonly fpBatGroup = new THREE.Group();
  private readonly fpChainGroup = new THREE.Group();
  private readonly fpCustomGroups: Partial<Record<WeaponType, THREE.Group>> = {};
  private fpHqWeaponsBuilt = false;
  private readonly pixelBatMesh: THREE.Mesh;
  private readonly pixelChainMesh: THREE.Mesh;
  private readonly pixelCustomMeshes: Partial<Record<WeaponType, THREE.Group>> = {};
  private readonly pixelWeaponMat: THREE.MeshLambertMaterial;
  private readonly pixelChainMat: THREE.MeshLambertMaterial;
  private currentWeapon: WeaponType = 0;

  // High-Quality Zelda Cel-Shaded rigged per-avatar 3D human character
  private hqEnabled = false;
  private hqBank: HqAssetBank | null = null;
  private hqHumanRig: HqHumanRig | null = null;
  private hqAvatarKey = '';
  private hqPendingAvatarIdx: number | null = null;
  private currentCharPalette: HqCharacterPalette = {
    jacket: 0x232838,
    accent: 0x38e2d4,
    trim: 0x181c28,
    helmet: 0x00a8ff,
    visor: 0x00f5d4,
    pants: 0x1a2030,
    boots: 0x111520,
  };

  // Optional floating nameplate sprite (lazily allocated for remote walking players)
  private plateCanvas: HTMLCanvasElement | null = null;
  private plateTex: THREE.CanvasTexture | null = null;
  private plateSprite: THREE.Sprite | null = null;
  private lastPlateName = '';
  private lastPlatePeerId = '';
  private lastPlateHp = -1;
  private lastPlateAvatar = -1;
  private lastPlateAvatarVer = -1;
  private lastPlateSkinVer = -1;
  private lastPlateAccent = '';
  private lastPlateLang: Lang | '' = '';

  private lastAvatarIdx = -1;
  private lastCustomSkinKey = '';
  private lastBlock: BlockType = 3;
  private hasFloatingMarks = false;
  private activeAccentColor = '#38e2d4';

  // Smooth frame-rate-independent jump & landing spring state (zero per-frame allocations)
  private animInit = false;
  private lastAnimTime = 0;
  private wasGrounded = true;
  private airBlend = 0;
  private smoothVy = 0;
  private takeoffBurst = 0;
  private airTime = 0;
  private peakFallSpeed = 0;
  private landCompress = 0;
  private landSpringVel = 0;
  private smoothSprint = 0;
  private leadSide: 1 | -1 = 1;
  private readonly jumpAnimState: HqJumpAnimState = {
    airBlend: 0,
    vy: 0,
    takeoffBurst: 0,
    landCompress: 0,
    airTime: 0,
    leadSide: 1,
    timeSec: 0,
    sprintBlend: 0,
  };
  private readonly wandDizzy = new WandDizzyEffect();
  private readonly wandAnimState: WandStatusAnimState = {
    wandSlow: 0,
    wandCollapse: 0,
    wandCollapseElapsed: 0,
    timeSec: 0,
  };
  private readonly wandEnv = createWandCollapseEnvelope();
  private readonly attackPose = createAttackMotionPose();
  private readonly fpFrame = createFirstPersonFrame();
  private readonly tmpHeadPos = new THREE.Vector3();
  private readonly tmpWristPos = new THREE.Vector3();
  private readonly tmpShoulderPos = new THREE.Vector3();
  private readonly tmpArmDir = new THREE.Vector3();
  private prevSwingTimer = 0;
  private comboStep: 0 | 1 | 2 = 0;
  private comboResetAt = 0;
  private readonly animPlayer = new HumanoidAnimPlayer();
  private readonly voxelPose = createVoxelRigPose();
  private tacticalStance: TacticalStance = 'stand';
  private tacticalSliding = false;
  private tacticalRolling = false;
  private smoothNameplateY = 2.34;
  private smoothProneShadow = 0;
  private smoothSlideShadow = 0;

  constructor() {
    void loadHumanoidAnimLibrary();
    const vMat = getSharedVertexColorMat();
    const bMat = getSharedBasicVertexMat();
    const geos = getSharedCharGeos();

    this.shadowMesh = new THREE.Mesh(geos.shadow, _sharedCharShadowMat);
    this.shadowMesh.position.y = 0.04;
    this.root.add(this.shadowMesh);

    this.root.add(this.bodyPivot);
    this.root.add(this.wandDizzy.group);

    const initChar = getAvatarCharacterModel(0);
    // Upright standing torso + avatar head (offset up from hip at y = 0.72)
    this.upperMesh = new THREE.Mesh(initChar.upperNoArmsGeo, vMat);
    this.upperMesh.position.set(0, 0.74, 0.14);
    this.upperMesh.rotation.x = 0.32; // counteract riding crouch so character stands upright!
    this.bodyPivot.add(this.upperMesh);

    this.floatMesh = new THREE.Mesh(initChar.floatGeo ?? initChar.upperNoArmsGeo, bMat);
    this.floatMesh.position.set(0, 1.46, 0.04);
    this.floatMesh.visible = initChar.floatGeo !== null;
    this.bodyPivot.add(this.floatMesh);

    this.armMat = new THREE.MeshLambertMaterial({ color: 0x232838, flatShading: true });
    this.legMat = new THREE.MeshLambertMaterial({ color: 0x1a2030, flatShading: true });
    this.bootMat = new THREE.MeshLambertMaterial({ color: 0x111520, flatShading: true });

    this.leftArmPivot.position.set(-0.32, 1.24, 0);
    this.armL = new THREE.Mesh(geos.arm, this.armMat);
    this.leftArmPivot.add(this.armL);
    this.bodyPivot.add(this.leftArmPivot);

    this.rightArmPivot.position.set(0.32, 1.24, 0);
    this.armR = new THREE.Mesh(geos.arm, this.armMat);
    this.rightArmPivot.add(this.armR);
    this.bodyPivot.add(this.rightArmPivot);

    this.heldBlockMat = new THREE.MeshLambertMaterial({ color: BLOCK_SPEC_BY_ID[3].particleHex });
    this.hqHeldBlockMat = createZeldaToonMaterial({
      color: 0xffffff,
      map: getHqAtlas().archBlockMaps.wood,
      rimColor: 0xfff6d8,
      rimStrength: 0.42,
      rimPower: 2.35,
      shadowTint: 0x6e92de,
      shadowTintStrength: 0.48,
    });
    this.heldBlockMesh = new THREE.Mesh(geos.heldBlock, this.heldBlockMat);
    this.heldBlockMesh.position.set(0.02, -0.48, -0.18);
    this.rightArmPivot.add(this.heldBlockMesh);

    this.pixelWeaponMat = new THREE.MeshLambertMaterial({ color: 0xc98b4b, flatShading: true });
    this.pixelChainMat = new THREE.MeshLambertMaterial({ color: 0x9aa4b2, flatShading: true });
    const batGeo = new THREE.BoxGeometry(0.11, 0.86, 0.11);
    batGeo.translate(0, 0.36, 0);
    this.pixelBatMesh = new THREE.Mesh(batGeo, this.pixelWeaponMat);
    this.pixelBatMesh.position.set(0.02, -0.5, -0.08);
    this.pixelBatMesh.rotation.set(-Math.PI * 0.42, 0, 0);
    this.pixelBatMesh.visible = false;
    this.rightArmPivot.add(this.pixelBatMesh);

    const chainGeo = new THREE.BoxGeometry(0.1, 0.92, 0.1);
    chainGeo.translate(0, 0.38, 0);
    this.pixelChainMesh = new THREE.Mesh(chainGeo, this.pixelChainMat);
    this.pixelChainMesh.position.set(0.02, -0.5, -0.08);
    this.pixelChainMesh.rotation.set(-Math.PI * 0.44, 0, 0);
    this.pixelChainMesh.visible = false;
    this.rightArmPivot.add(this.pixelChainMesh);

    for (const def of CUSTOM_WEAPON_VISUALS) {
      const m3p = cloneCustomWeaponMesh(def.kind);
      m3p.scale.setScalar(def.scale);
      m3p.position.set(0.02, -0.5, -0.08);
      m3p.rotation.set(-Math.PI * 0.42, 0, 0);
      m3p.visible = false;
      this.rightArmPivot.add(m3p);
      this.pixelCustomMeshes[def.id] = m3p;
    }

    this.leftLegPivot.position.set(-0.14, 0.68, 0);
    this.legL = new THREE.Mesh(geos.leg, this.legMat);
    this.leftLegPivot.add(this.legL);
    this.bootL = new THREE.Mesh(geos.boot, this.bootMat);
    this.leftLegPivot.add(this.bootL);
    this.bodyPivot.add(this.leftLegPivot);

    this.rightLegPivot.position.set(0.14, 0.68, 0);
    this.legR = new THREE.Mesh(geos.leg, this.legMat);
    this.rightLegPivot.add(this.legR);
    this.bootR = new THREE.Mesh(geos.boot, this.bootMat);
    this.rightLegPivot.add(this.bootR);
    this.bodyPivot.add(this.rightLegPivot);

    // First-person held block / weapon arm viewmodel (bottom-right of camera)
    this.fpArmMat = new THREE.MeshLambertMaterial({ color: 0x232838, flatShading: true });
    this.fpArmMesh = new THREE.Mesh(geos.fpArm, this.fpArmMat);
    this.fpArmMesh.position.set(0.42, -0.38, -0.52);
    this.fpArmMesh.rotation.set(0.18, -0.25, 0.1);
    this.fpHandGroup.add(this.fpArmMesh);

    // Sculpted HQ first-person character right arm (sleeve + accent cuff + wrist + gloved gripping hand)
    // Local origin (0, 0, 0) sits right at the held item's grip handle; forearm extends cleanly to bottom-right shoulder.
    this.fpHqSleeveMat = createZeldaToonMaterial({
      color: this.currentCharPalette.jacket,
      roughness: 0.68,
      metalness: 0.04,
      rimColor: 0xfff6e0,
      rimStrength: 0.34,
      rimPower: 2.4,
      shadowTint: 0x5c7ec8,
      shadowTintStrength: 0.42,
    });
    this.fpHqCuffMat = createZeldaToonMaterial({
      color: this.currentCharPalette.accent,
      roughness: 0.56,
      metalness: 0.08,
      rimColor: 0xfff6e0,
      rimStrength: 0.36,
      rimPower: 2.3,
    });
    this.fpHqSkinMat = createZeldaToonMaterial({
      color: 0xebba96,
      roughness: 0.72,
      metalness: 0.0,
      rimColor: 0xfff2df,
      rimStrength: 0.32,
      rimPower: 2.6,
      shadowTint: 0x8a6d9c,
      shadowTintStrength: 0.34,
    });
    this.fpHqGloveMat = createZeldaToonMaterial({
      color: 0x222736,
      roughness: 0.56,
      metalness: 0.12,
      rimColor: 0xdbeeff,
      rimStrength: 0.3,
      rimPower: 2.4,
    });

    // Sculpted HQ Forearm (wrist -> accent cuff -> sleeve) aligned along -Y from the wrist joint (0,0,0).
    // Driven every frame by shoulder-anchored IK so the sleeve stays naturally rooted at the bottom-right shoulder
    // while the gripping hand & weapon whip freely through diagonal slashes!
    const fpWristMesh = new THREE.Mesh(geos.fpHqWrist, this.fpHqSkinMat);
    fpWristMesh.position.set(0, -0.028, 0);
    this.fpHqForearmGroup.add(fpWristMesh);

    const fpCuffMesh = new THREE.Mesh(geos.fpHqCuff, this.fpHqCuffMat);
    fpCuffMesh.position.set(0, -0.074, 0);
    this.fpHqForearmGroup.add(fpCuffMesh);

    const fpSleeveMesh = new THREE.Mesh(geos.fpHqSleeve, this.fpHqSleeveMat);
    fpSleeveMesh.position.set(0, -0.295, 0);
    this.fpHqForearmGroup.add(fpSleeveMesh);

    this.fpHqForearmGroup.visible = false;
    this.fpHandGroup.add(this.fpHqForearmGroup);

    const fpPalmMesh = new THREE.Mesh(geos.fpHqPalm, this.fpHqSkinMat);
    fpPalmMesh.position.set(0.026, -0.005, 0.014);
    fpPalmMesh.rotation.set(0.16, -0.22, 0.18);
    this.fpHqArmGroup.add(fpPalmMesh);

    const fpGloveMesh = new THREE.Mesh(geos.fpHqGloveWrap, this.fpHqGloveMat);
    fpGloveMesh.position.set(0.03, -0.006, 0.018);
    fpGloveMesh.rotation.set(0.16, -0.22, 0.18);
    this.fpHqArmGroup.add(fpGloveMesh);

    // 4 curled fingers gripping cleanly around the front/left of the held handle
    const fingerYs = [-0.034, -0.011, 0.012, 0.034];
    for (let i = 0; i < fingerYs.length; i++) {
      const fMesh = new THREE.Mesh(geos.fpHqFinger, this.fpHqSkinMat);
      fMesh.position.set(-0.012, fingerYs[i], -0.024);
      fMesh.rotation.set(0.08, 0.28, Math.PI * 0.48);
      this.fpHqArmGroup.add(fMesh);
    }

    // Opposable thumb resting over the upper side of the grip
    const fpThumbMesh = new THREE.Mesh(geos.fpHqThumb, this.fpHqSkinMat);
    fpThumbMesh.position.set(-0.01, 0.046, 0.018);
    fpThumbMesh.rotation.set(0.45, -0.3, 0.72);
    this.fpHqArmGroup.add(fpThumbMesh);

    this.fpHqArmGroup.visible = false;
    this.fpHandGroup.add(this.fpHqArmGroup);

    // Stylized Zelda-style crescent slash ribbon VFX (shared geometry/texture, zero draw calls when idle)
    const slashRes = getSharedSlashResources();
    this.slashMat3p = new THREE.MeshBasicMaterial({
      map: slashRes.tex,
      color: 0xffd573,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.slashMesh3p = new THREE.Mesh(slashRes.geo, this.slashMat3p);
    this.slashMesh3p.visible = false;
    this.slashMesh3p.renderOrder = 6;
    this.root.add(this.slashMesh3p);

    this.slashMat1p = new THREE.MeshBasicMaterial({
      map: slashRes.tex,
      color: 0xffd573,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      depthTest: false,
      side: THREE.DoubleSide,
    });
    this.slashMesh1p = new THREE.Mesh(slashRes.geo, this.slashMat1p);
    this.slashMesh1p.visible = false;
    this.slashMesh1p.renderOrder = 12;
    this.fpHandGroup.add(this.slashMesh1p);

    this.fpBlockMat = new THREE.MeshLambertMaterial({ color: BLOCK_SPEC_BY_ID[3].particleHex });
    this.hqFpBlockMat = createZeldaToonMaterial({
      color: 0xffffff,
      map: getHqAtlas().archBlockMaps.wood,
      rimColor: 0xfff6d8,
      rimStrength: 0.42,
      rimPower: 2.35,
      shadowTint: 0x6e92de,
      shadowTintStrength: 0.48,
    });
    this.fpBlockMesh = new THREE.Mesh(geos.fpBlock, this.fpBlockMat);
    this.fpBlockMesh.position.set(0.36, -0.26, -0.68);
    this.fpBlockMesh.rotation.set(0.22, 0.55, 0.08);
    this.fpHandGroup.add(this.fpBlockMesh);

    const fpPixelBat = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, 0.72, 0.08),
      this.pixelWeaponMat
    );
    fpPixelBat.position.set(0, 0.3, 0);
    fpPixelBat.name = 'fp_pixel_weapon';
    this.fpBatGroup.add(fpPixelBat);
    this.fpBatGroup.position.set(0.42, -0.42, -0.62);
    this.fpBatGroup.rotation.set(-0.32, 0.25, 0.16);
    this.fpBatGroup.visible = false;
    this.fpHandGroup.add(this.fpBatGroup);

    const fpPixelChain = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, 0.76, 0.08),
      this.pixelChainMat
    );
    fpPixelChain.position.set(0, 0.32, 0);
    fpPixelChain.name = 'fp_pixel_weapon';
    this.fpChainGroup.add(fpPixelChain);
    this.fpChainGroup.position.set(0.42, -0.42, -0.62);
    this.fpChainGroup.rotation.set(-0.34, 0.22, 0.18);
    this.fpChainGroup.visible = false;
    this.fpHandGroup.add(this.fpChainGroup);

    for (const def of CUSTOM_WEAPON_VISUALS) {
      const grp = new THREE.Group();
      const mesh = cloneCustomWeaponMesh(def.kind);
      mesh.scale.setScalar(def.viewScale);
      grp.add(mesh);
      if (def.id === 7) {
        // Angle AV棒 naturally in right hand so player clearly sees glowing cyan LCD, chrome button, ribbed neck & dome head!
        grp.position.set(0.34, -0.44, -0.64);
        grp.rotation.set(-0.22, -0.46, 0.22);
      } else {
        grp.position.set(0.42, -0.44, -0.64);
        grp.rotation.set(-0.32, 0.25, 0.16);
      }
      grp.visible = false;
      this.fpHandGroup.add(grp);
      this.fpCustomGroups[def.id] = grp;
    }

    this.fpHandGroup.visible = false;
  }

  private ensureHqHumanRig(): void {
    if (!this.hqEnabled || !this.hqBank) return;

    const rawIdx = this.lastAvatarIdx >= 0 ? this.lastAvatarIdx : 0;
    const normIdx = ((Math.floor(rawIdx) % AVATAR_COUNT) + AVATAR_COUNT) % AVATAR_COUNT;
    const isCustom = this.lastCustomSkinKey !== '';
    const targetIdx = isCustom ? undefined : normIdx;
    const loadedAvatar =
      targetIdx !== undefined ? ensureHqAvatarLoaded(this.hqBank, targetIdx) : null;
    const avatarReady = targetIdx === undefined || loadedAvatar !== null ? 1 : 0;
    this.hqPendingAvatarIdx =
      avatarReady === 0 && targetIdx !== undefined ? targetIdx : null;
    const desiredKey = `${normIdx}|${isCustom}|${avatarReady}`;

    if (this.hqHumanRig && this.hqAvatarKey === desiredKey) {
      this.hqHumanRig.root.visible = true;
      return;
    }

    if (this.hqHumanRig) {
      if (this.hqHeldBlockMesh && this.hqHeldBlockMesh.parent) {
        this.hqHeldBlockMesh.parent.remove(this.hqHeldBlockMesh);
      }
      this.root.remove(this.hqHumanRig.root);
      for (const m of this.hqHumanRig.mats.all) m.dispose();
      this.hqHumanRig = null;
    }

    this.hqHumanRig = cloneHqHumanCharacter(
      this.hqBank,
      this.currentCharPalette,
      targetIdx,
      isCustom,
      !isCustom
    );
    this.hqHumanRig.root.visible = true;
    this.root.add(this.hqHumanRig.root);
    this.hqAvatarKey = desiredKey;
    this.attachHqHeldBlock();
    this.syncWeaponVisibility();
  }

  private ensureFpHqWeapons(): void {
    if (this.fpHqWeaponsBuilt || !this.hqBank) return;
    if (this.hqBank.weaponBatScene) {
      const bat = this.hqBank.weaponBatScene.clone(true);
      bat.scale.setScalar(0.88);
      bat.name = 'fp_hq_weapon';
      this.fpBatGroup.add(bat);
    }
    if (this.hqBank.weaponChainScene) {
      const chain = this.hqBank.weaponChainScene.clone(true);
      chain.scale.setScalar(0.88);
      chain.name = 'fp_hq_weapon';
      this.fpChainGroup.add(chain);
    }
    this.fpHqWeaponsBuilt = true;
  }

  private buildModeActive = false;

  setBuildMode(active: boolean): void {
    if (this.buildModeActive === active) return;
    this.buildModeActive = active;
    this.syncWeaponVisibility();
  }

  private syncWeaponVisibility(): void {
    const activeHq = this.hqEnabled && this.hqBank !== null;
    const w = this.currentWeapon;
    const showBlock = this.buildModeActive && w === 0;
    const showBat = w === 1;
    const showChain = w === 2;

    if (this.hqHumanRig) {
      setHqHumanWeaponVisual(this.hqHumanRig, w, 0, activeHq);
      // In Build mode with fists, free right hand for the held block; in Attack mode keep both gauntlets visible
      if (w === 0 && this.hqHumanRig.weapons.rightFist) {
        this.hqHumanRig.weapons.rightFist.visible = activeHq && !this.buildModeActive;
      }
    }
    if (this.hqHeldBlockMesh) {
      this.hqHeldBlockMesh.visible = activeHq && showBlock;
    }

    this.heldBlockMesh.visible = !activeHq && showBlock;
    this.pixelBatMesh.visible = !activeHq && showBat;
    this.pixelChainMesh.visible = !activeHq && showChain;

    this.fpBlockMesh.visible = showBlock;
    this.fpBatGroup.visible = showBat;
    this.fpChainGroup.visible = showChain;

    for (const { id } of CUSTOM_WEAPON_VISUALS) {
      setCustomWeaponVisible(this.pixelCustomMeshes[id], !activeHq && w === id);
      setCustomWeaponVisible(this.fpCustomGroups[id], w === id);
    }

    for (const child of this.fpBatGroup.children) {
      if (child.name === 'fp_pixel_weapon') child.visible = !activeHq;
      if (child.name === 'fp_hq_weapon') child.visible = activeHq;
    }
    for (const child of this.fpChainGroup.children) {
      if (child.name === 'fp_pixel_weapon') child.visible = !activeHq;
      if (child.name === 'fp_hq_weapon') child.visible = activeHq;
    }
  }

  setWeapon(weapon: WeaponType): void {
    if (weapon === this.currentWeapon) return;
    this.currentWeapon = weapon;
    this.syncWeaponVisibility();
  }

  /** Plays an emote (`dance`, `fold_arms`, `phone`, `sit`, `yes`, `no`, `roll`, `zombie`) or `null` to cancel. */
  playEmote(emote: EmoteId | null): void {
    this.animPlayer.playEmote(emote);
  }

  /** Returns the currently active emote ID, or `null` if none is playing. */
  getActiveEmote(): EmoteId | null {
    return this.animPlayer.getActiveEmote();
  }

  /** Triggers a combat/impact hit reaction (`heavy = false` upper-body flinch, `heavy = true` knockback + get-up). */
  triggerHitReaction(heavy = false): void {
    this.animPlayer.triggerHitReaction(heavy);
  }

  /** Triggers an acrobatic forward dodge roll animation. */
  triggerRoll(): void {
    this.animPlayer.triggerRoll();
  }

  /**
   * Syncs PUBG tactical stance (`stand` | `crouch` | `prone`), sprint-slide, and dodge-roll state.
   * Automatically triggers the dodge-roll clip on the `rolling: false -> true` rising edge.
   */
  setTacticalStance(stance: TacticalStance, sliding: boolean, rolling: boolean): void {
    const startedRoll = rolling && !this.tacticalRolling;
    this.tacticalStance = stance;
    this.tacticalSliding = sliding;
    this.tacticalRolling = rolling;
    if (startedRoll) {
      this.animPlayer.triggerRoll();
    }
  }

  private attachHqHeldBlock(): void {
    if (!this.hqHumanRig || !this.hqBank) return;
    if (this.hqHeldBlockMesh && this.hqHeldBlockMesh.parent) {
      this.hqHeldBlockMesh.parent.remove(this.hqHeldBlockMesh);
    }
    const handBone = this.hqHumanRig.bones['handr'] ?? this.hqHumanRig.bones['lowerarmr'];
    if (!handBone) return;

    if (!this.hqHeldBlockMesh) {
      this.hqHeldBlockMesh = new THREE.Mesh(this.hqBank.archBlockGeo, this.hqHeldBlockMat);
      this.hqHeldBlockMesh.castShadow = true;
      this.hqHeldBlockMesh.receiveShadow = true;
    } else {
      this.hqHeldBlockMesh.geometry = this.hqBank.archBlockGeo;
    }

    // Divide by actual armature world scale (~90..96x) so the held block is exact 0.28m in world space!
    this.hqHumanRig.root.updateMatrixWorld(true);
    handBone.getWorldScale(_tmpHandScale);
    const invScale = _tmpHandScale.x > 0.001 ? 1 / _tmpHandScale.x : 1;

    this.hqHeldBlockMesh.scale.setScalar(0.28 * invScale);
    this.hqHeldBlockMesh.position.set(-0.08 * invScale, 0.11 * invScale, -0.04 * invScale);
    this.hqHeldBlockMesh.rotation.set(0.18, 0.35, 0.12);
    this.hqHeldBlockMesh.visible = true;
    handBone.add(this.hqHeldBlockMesh);
  }

  setHqMode(enabled: boolean, bank?: HqAssetBank | null): void {
    if (bank !== undefined) {
      this.hqBank = bank;
    }
    this.hqEnabled = enabled;
    const active = this.hqEnabled && this.hqBank !== null;

    if (active && this.hqBank) {
      this.ensureHqHumanRig();
    }

    if (this.hqHumanRig) {
      this.hqHumanRig.root.visible = active;
      if (active) {
        updateHqCharacterMaterials(this.hqHumanRig.mats, this.currentCharPalette);
      }
    }

    // Soft radial contact shadow in HQ mode (kills dark grey square!)
    this.shadowMesh.material = active ? getSharedHqCharShadowMat() : _sharedCharShadowMat;
    this.shadowMesh.scale.setScalar(active ? 1.35 : 1.0);

    // Hide classic blocky voxel character meshes when real rigged CC0 human is active
    this.upperMesh.visible = !active;
    this.floatMesh.visible = !active && this.hasFloatingMarks;
    this.armL.visible = !active;
    this.armR.visible = !active;
    this.legL.visible = !active;
    this.legR.visible = !active;
    this.bootL.visible = !active;
    this.bootR.visible = !active;
    this.heldBlockMesh.visible = !active;
    this.fpArmMesh.visible = !active;
    this.fpHqArmGroup.visible = active;
    this.fpHqForearmGroup.visible = active;
    if (active) {
      this.fpHqSleeveMat.color.setHex(this.currentCharPalette.jacket);
      this.fpHqCuffMat.color.setHex(this.currentCharPalette.accent);
    }

    const geos = getSharedCharGeos();
    if (active && this.hqBank) {
      this.ensureFpHqWeapons();
      this.fpBlockMesh.geometry = this.hqBank.archBlockGeo;
      this.fpBlockMesh.scale.setScalar(0.24);
      this.fpBlockMesh.material = this.hqFpBlockMat;
    } else {
      this.fpBlockMesh.geometry = geos.fpBlock;
      this.fpBlockMesh.scale.setScalar(1);
      this.fpBlockMesh.material = this.fpBlockMat;
    }
    this.syncWeaponVisibility();
  }

  setAvatar(avatarIdx: number, customSkin?: CustomAvatarSkin | null): void {
    const skinKey = customSkin ? getCustomSkinKey(customSkin) : '';
    if (avatarIdx === this.lastAvatarIdx && skinKey === this.lastCustomSkinKey) return;
    this.lastAvatarIdx = avatarIdx;
    this.lastCustomSkinKey = skinKey;
    const model = customSkin
      ? buildCustomAvatarCharacterModel(customSkin)
      : getAvatarCharacterModel(avatarIdx);
    this.upperMesh.geometry = model.upperNoArmsGeo;
    const hqOn = this.hqEnabled && this.hqBank !== null;
    if (model.floatGeo) {
      this.floatMesh.geometry = model.floatGeo;
      this.floatMesh.visible = !hqOn;
      this.floatMesh.position.y = 1.46;
    } else {
      this.floatMesh.visible = false;
    }
    this.hasFloatingMarks = Boolean(model.outfit.hasFloatingMarks);
    this.activeAccentColor = model.outfit.bikePrimary || '#38e2d4';

    const jacketHex = parseHex(model.outfit.jacket);
    const pantsHex = parseHex(model.outfit.pants);
    const bootsHex = customSkin ? parseHex(customSkin.boots) : darkenHex(pantsHex);
    const accentHex = parseHex(model.outfit.bikeAccent || model.outfit.stripe);
    const helmetHex = customSkin ? parseHex(customSkin.head) : parseHex(model.outfit.bikePrimary);
    const visorHex = parseHex(model.outfit.visor);
    this.armMat.color.setHex(jacketHex);
    this.legMat.color.setHex(pantsHex);
    this.bootMat.color.setHex(bootsHex);
    this.fpArmMat.color.setHex(jacketHex);
    this.fpHqSleeveMat.color.setHex(jacketHex);
    this.fpHqCuffMat.color.setHex(accentHex);
    this.currentCharPalette = {
      jacket: jacketHex,
      accent: accentHex,
      trim: 0x181c28,
      helmet: helmetHex,
      visor: visorHex,
      pants: pantsHex,
      boots: bootsHex,
    };
    if (hqOn) {
      this.ensureHqHumanRig();
    }
    if (this.hqHumanRig) {
      updateHqCharacterMaterials(this.hqHumanRig.mats, this.currentCharPalette);
    }
  }

  setNameplate(
    name: string,
    isLocal: boolean,
    avatarIdx: number,
    peerId: string,
    hp = 100,
    accentHex?: string
  ): void {
    if (isLocal || !name) {
      if (this.plateSprite) {
        this.plateSprite.visible = false;
      }
      return;
    }

    if (!this.plateSprite || !this.plateCanvas || !this.plateTex) {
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
      this.plateSprite.position.set(0, 2.34, 0);
      this.plateSprite.scale.set(2.6, 0.65, 1);
      this.root.add(this.plateSprite);
    }

    this.plateSprite.visible = true;
    const hpBucket = Math.round(hp / 4) * 4;
    const avatarVer = getAvatarVersion(peerId);
    const skinVer = getCustomSkinVersion();
    const accent = accentHex || this.activeAccentColor;
    const lang = getLang();

    if (
      name !== this.lastPlateName ||
      peerId !== this.lastPlatePeerId ||
      hpBucket !== this.lastPlateHp ||
      avatarIdx !== this.lastPlateAvatar ||
      avatarVer !== this.lastPlateAvatarVer ||
      skinVer !== this.lastPlateSkinVer ||
      accent !== this.lastPlateAccent ||
      lang !== this.lastPlateLang
    ) {
      this.lastPlateName = name;
      this.lastPlatePeerId = peerId;
      this.lastPlateHp = hpBucket;
      this.lastPlateAvatar = avatarIdx;
      this.lastPlateAvatarVer = avatarVer;
      this.lastPlateSkinVer = skinVer;
      this.lastPlateAccent = accent;
      this.lastPlateLang = lang;
      drawNameplateCanvas(this.plateCanvas, name, hp, accent, false, avatarIdx, peerId, false);
      this.plateTex.needsUpdate = true;
    }
  }

  setHeldBlock(block: BlockType): void {
    const spec = BLOCK_SPEC_BY_ID[block] ?? BLOCK_SPEC_BY_ID[3];
    const resolved = spec.id;
    if (resolved === this.lastBlock) return;
    this.lastBlock = resolved;
    const hex = spec.particleHex;
    this.heldBlockMat.color.setHex(hex);
    this.fpBlockMat.color.setHex(hex);

    const maps = getHqAtlas().archBlockMaps;
    const texMap: THREE.Texture | null =
      resolved === 1
        ? maps.grass
        : resolved === 2
          ? maps.stone
          : resolved === 3
            ? maps.wood
            : resolved === 4
              ? maps.brick
              : resolved === 9
                ? maps.road
                : null;

    const applyHqMat = (mat: THREE.MeshStandardMaterial) => {
      const hadMap = mat.map !== null;
      const hasMap = texMap !== null;
      mat.map = texMap;
      mat.color.setHex(hasMap ? 0xffffff : hex);
      mat.transparent = Boolean(spec.transparent);
      mat.opacity = spec.transparent ? 0.78 : 1.0;
      if (hadMap !== hasMap) {
        mat.needsUpdate = true;
      }
    };
    applyHqMat(this.hqHeldBlockMat);
    applyHqMat(this.hqFpBlockMat);
  }

  updateAnimation(
    walkPhase: number,
    moveSpeed: number,
    swingTimer: number,
    timeSec: number,
    firstPerson: boolean,
    grounded = true,
    vy = 0,
    groundClearance = 0,
    wandSlow = 0,
    wandCollapse = 0,
    wandCollapseElapsed?: number
  ): void {
    if (
      this.hqPendingAvatarIdx !== null &&
      this.hqBank &&
      this.hqBank.avatarScenes[this.hqPendingAvatarIdx] !== null
    ) {
      this.ensureHqHumanRig();
    }
    const dt = this.animInit
      ? Math.max(0.001, Math.min(0.05, timeSec - this.lastAnimTime))
      : 1 / 60;
    this.animInit = true;
    this.lastAnimTime = timeSec;

    // Detect takeoff & touchdown transitions with anti-jitter thresholds (ignores tiny micro-bumps!)
    if (this.wasGrounded && !grounded) {
      if (moveSpeed > 0.8) {
        this.leadSide = Math.sin(walkPhase) >= 0 ? -1 : 1;
      } else {
        this.leadSide = this.leadSide === 1 ? -1 : 1;
      }
      this.takeoffBurst = vy > 2.2 ? 1.0 : 0.0;
      this.airTime = 0;
      this.peakFallSpeed = 0;
      this.smoothVy = vy;
      // Clear lingering landing squash immediately on buffered bunny-hop launch
      this.landCompress *= 0.25;
      this.landSpringVel = Math.min(0, this.landSpringVel);
    } else if (!this.wasGrounded && grounded) {
      const impactSpeed = Math.max(this.peakFallSpeed, -this.smoothVy, -vy);
      if (impactSpeed > 2.4 && this.airTime > 0.08) {
        const impact = Math.max(0.35, Math.min(1.1, (impactSpeed - 2.2) / 10.0 + 0.2));
        this.landCompress = Math.max(this.landCompress, impact * 0.22);
        this.landSpringVel = Math.max(this.landSpringVel, impact * 18.0);
      }
      this.airTime = 0;
      this.peakFallSpeed = 0;
      this.takeoffBurst = 0;
    }
    this.wasGrounded = grounded;

    if (!grounded) {
      this.airTime += dt;
      if (vy < 0) {
        this.peakFallSpeed = Math.max(this.peakFallSpeed, -vy);
      }
      const airRate = vy > 1.5 ? 22.0 : 14.0;
      this.airBlend += (1 - this.airBlend) * (1 - Math.exp(-airRate * dt));
      this.smoothVy += (vy - this.smoothVy) * (1 - Math.exp(-20.0 * dt));
      this.takeoffBurst *= Math.exp(-7.5 * dt);
    } else {
      this.airBlend += (0 - this.airBlend) * (1 - Math.exp(-20.0 * dt));
      this.smoothVy += (0 - this.smoothVy) * (1 - Math.exp(-22.0 * dt));
      this.takeoffBurst *= Math.exp(-18.0 * dt);
    }

    // Weighty elastic landing cushion spring (smooth squat & rebound without ringing)
    this.landSpringVel += (-92.0 * this.landCompress - 17.5 * this.landSpringVel) * dt;
    this.landCompress = Math.max(0, Math.min(1.15, this.landCompress + this.landSpringVel * dt));
    if (this.landCompress < 0.002 && Math.abs(this.landSpringVel) < 0.01) {
      this.landCompress = 0;
      this.landSpringVel = 0;
    }

    const air = this.airBlend;
    const gWeight = 1 - air;
    const land = this.landCompress;
    const rise = Math.max(0, Math.min(1, this.smoothVy / 9.0));
    const apex = Math.exp(-((this.smoothVy / 3.4) * (this.smoothVy / 3.4)));
    const fall = Math.max(0, Math.min(1.25, -this.smoothVy / 10.5));
    const flutter = Math.sin(this.airTime * 10.0);

    const moveBlend = Math.min(1, moveSpeed / 4.6);
    const targetSprint = Math.max(0, Math.min(1, (moveSpeed - 6.6) / 2.6));
    const sprintSmooth = targetSprint * targetSprint * (3 - 2 * targetSprint);
    this.smoothSprint += (sprintSmooth - this.smoothSprint) * (1 - Math.exp(-10.5 * dt));
    const sprint = this.smoothSprint;
    const gMove = moveBlend * gWeight;
    const swingAmp = 0.46 + sprint * 0.26;
    const swing = Math.sin(walkPhase) * swingAmp * gMove;
    const strideDip = Math.abs(Math.sin(walkPhase));
    const bob = -strideDip * (0.045 + sprint * 0.045) * gMove;

    // Auto-detect consecutive swings to cycle 3-hit combo (0 -> 1 -> 2 -> 0) for BOTH unarmed & melee weapons!
    let startedNewSwing = false;
    if (swingTimer > 0 && swingTimer > this.prevSwingTimer + 0.04) {
      startedNewSwing = true;
      if (timeSec <= this.comboResetAt) {
        this.comboStep = ((this.comboStep + 1) % 3) as 0 | 1 | 2;
      } else {
        this.comboStep = 0;
      }
      this.comboResetAt = timeSec + 1.35;
    } else if (swingTimer <= 0 && timeSec > this.comboResetAt) {
      this.comboStep = 0;
    }
    this.prevSwingTimer = swingTimer;

    if (startedNewSwing) {
      this.animPlayer.triggerAttack(this.currentWeapon, this.comboStep, ON_FOOT_SWING_SEC);
    }

    // Advance unified humanoid animation state machine (crossfades, locomotion, tactical stances, emotes, rolls, upper-body overlays)
    this.animPlayer.updateLocomotion(
      dt,
      moveSpeed,
      sprint,
      grounded,
      this.smoothVy,
      air,
      land,
      this.tacticalStance,
      this.tacticalSliding
    );

    // Keep 1P shoulder-IK forehand/backhand & crescent slash trail using 2-step alternation
    const fpComboStep: 0 | 1 = (this.comboStep % 2) as 0 | 1;
    const atk = evaluateAttackMotionFromTimer(
      swingTimer,
      ON_FOOT_SWING_SEC,
      this.currentWeapon,
      this.attackPose,
      fpComboStep
    );

    // Evaluate shared 3-phase collapse & 1s slow-shiver envelope
    const wEnv = evaluateWandCollapseEnvelope(
      wandSlow,
      wandCollapse,
      wandCollapseElapsed,
      timeSec,
      this.wandEnv
    );

    // Keep contact shadow anchored on the ground/voxel surface beneath the jumping, prone, sliding, or collapsed character!
    const clearance = grounded ? 0 : Math.max(0, Math.min(14, groundClearance));
    const hqActive = this.hqEnabled && this.hqBank !== null;
    const baseShadowScale = hqActive ? 1.35 : 1.0;
    const shadowS = baseShadowScale / (1 + clearance * 0.34);
    this.shadowMesh.position.y = 0.04 - clearance;

    const shRate = 1 - Math.exp(-10.0 * dt);
    const targetProneShadow = !this.tacticalSliding && this.tacticalStance === 'prone' && grounded ? 1 : 0;
    const targetSlideShadow = this.tacticalSliding && grounded ? 1 : 0;
    this.smoothProneShadow += (targetProneShadow - this.smoothProneShadow) * shRate;
    this.smoothSlideShadow += (targetSlideShadow - this.smoothSlideShadow) * shRate;

    if (wEnv.pelvisW > 0.001) {
      // Softly elongate shadow beneath sprawled body while collapsed on asphalt
      this.shadowMesh.scale.set(
        shadowS * (1 + 0.58 * wEnv.pelvisW),
        1,
        shadowS * (1 + 0.24 * wEnv.pelvisW)
      );
    } else if (this.smoothProneShadow > 0.005 || this.smoothSlideShadow > 0.005) {
      // Elongate & soften contact shadow cleanly along the body length while lying prone or sliding
      const proneS = this.smoothProneShadow;
      const slideS = this.smoothSlideShadow;
      this.shadowMesh.scale.set(
        shadowS * (1 - 0.08 * proneS + 0.08 * slideS),
        1,
        shadowS * (1 + 0.85 * proneS + 0.55 * slideS)
      );
    } else {
      this.shadowMesh.scale.setScalar(shadowS);
    }

    // Classic voxel character: -rx leans torso FORWARD (-Z), +rx swings downward limbs FORWARD (-Z)!
    const vLead = this.leadSide;
    const leadLegAir = rise * 0.58 + apex * 0.52 + fall * 0.16;
    const trailLegAir = -(rise * 0.44 + apex * 0.24 - fall * 0.08);
    const legAirL = vLead > 0 ? leadLegAir : trailLegAir;
    const legAirR = vLead > 0 ? trailLegAir : leadLegAir;
    const legGroundL = -swing + land * 0.26;
    const legGroundR = swing + land * 0.26;

    const standBodyY = bob - sprint * 0.025 * gMove - land * 0.13 - atk.stanceDip * 0.045 * gWeight + apex * 0.04 * air;
    const standBodyRx =
      -(0.04 + sprint * 0.16) * gMove -
      land * 0.16 -
      air * (0.08 * apex + 0.06 * moveBlend - 0.08 * fall);
    this.bodyPivot.position.set(0, standBodyY, 0);
    this.bodyPivot.rotation.set(
      standBodyRx - atk.torsoPitch * 0.72,
      (atk.hipsYaw + atk.torsoYaw * 0.78),
      atk.torsoRoll * 0.52
    );
    this.upperMesh.rotation.set(0.32, atk.headCounterYaw * 0.42, 0);
    const vStretchY = Math.max(0.91, Math.min(1.06, 1 + this.takeoffBurst * 0.055 * air - land * 0.065));
    const vScaleXZ = 1 / Math.sqrt(vStretchY);
    this.bodyPivot.scale.set(vScaleXZ, vStretchY, vScaleXZ);

    this.leftLegPivot.rotation.set((legGroundL + atk.stanceDip * 0.14) * gWeight + legAirL * air, 0, 0);
    this.rightLegPivot.rotation.set((legGroundR + atk.stanceDip * 0.14) * gWeight + legAirR * air, 0, 0);

    const armRaiseAir = rise * 0.72 + apex * 0.65 + fall * 1.05;
    this.leftArmPivot.rotation.set(
      (swing * (0.82 + sprint * 0.26) - land * 0.26 + atk.offArmFwd * 0.85) * gWeight +
        (armRaiseAir * 0.55 + flutter * 0.12 * fall) * air,
      0,
      -(0.04 * gMove + sprint * 0.08 * gMove + air * (0.36 + 0.28 * fall) + land * 0.16 + atk.offArmLift * 0.4)
    );

    const rightArmBaseX =
      (-swing * (0.68 + sprint * 0.22) + 0.34 - land * 0.24) * gWeight +
      (armRaiseAir * 0.48 - flutter * 0.12 * fall) * air;
    this.rightArmPivot.rotation.set(
      rightArmBaseX * (1 - atk.active * 0.72) + atk.shoulderFwd * 0.96 + atk.shoulderLift * 0.34,
      atk.shoulderCross * 0.52 + atk.forearmTwist * 0.28,
      (0.04 * gMove + sprint * 0.08 * gMove + air * (0.32 + 0.24 * fall)) * (1 - atk.active * 0.7) +
        land * 0.14 -
        atk.shoulderCross * 0.52 +
        atk.wristSnap * 0.2
    );

    // Drive Pixel / Custom voxel rig from shared HumanoidAnimLibrary during emotes, rolls, hit reactions & 3-hit combos!
    if (!hqActive && this.animPlayer.hasSpecialAction() && this.animPlayer.samplePoseToVoxelRig(this.voxelPose)) {
      const vp = this.voxelPose;
      const lw = vp.lowerBodyWeight;
      const uw = vp.upperBodyWeight;
      if (lw > 0.005) {
        const invL = 1 - lw;
        this.bodyPivot.position.set(
          this.bodyPivot.position.x * invL + vp.hipsX * lw,
          this.bodyPivot.position.y * invL + vp.hipsY * lw,
          this.bodyPivot.position.z * invL + vp.hipsZ * lw
        );
        this.bodyPivot.rotation.set(
          this.bodyPivot.rotation.x * invL + vp.bodyX * lw,
          this.bodyPivot.rotation.y * invL + vp.bodyY * lw,
          this.bodyPivot.rotation.z * invL + vp.bodyZ * lw
        );
        this.bodyPivot.scale.set(
          this.bodyPivot.scale.x * invL + lw,
          this.bodyPivot.scale.y * invL + lw,
          this.bodyPivot.scale.z * invL + lw
        );
        this.leftLegPivot.rotation.set(
          this.leftLegPivot.rotation.x * invL + vp.legLX * lw,
          this.leftLegPivot.rotation.y * invL + vp.legLY * lw,
          this.leftLegPivot.rotation.z * invL + vp.legLZ * lw
        );
        this.rightLegPivot.rotation.set(
          this.rightLegPivot.rotation.x * invL + vp.legRX * lw,
          this.rightLegPivot.rotation.y * invL + vp.legRY * lw,
          this.rightLegPivot.rotation.z * invL + vp.legRZ * lw
        );
      }
      if (uw > 0.005) {
        const invU = 1 - uw;
        this.upperMesh.rotation.set(
          this.upperMesh.rotation.x * invU + (0.32 + vp.headX) * uw,
          this.upperMesh.rotation.y * invU + vp.headY * uw,
          this.upperMesh.rotation.z * invU + vp.headZ * uw
        );
        this.leftArmPivot.rotation.set(
          this.leftArmPivot.rotation.x * invU + vp.armLX * uw,
          this.leftArmPivot.rotation.y * invU + vp.armLY * uw,
          this.leftArmPivot.rotation.z * invU + vp.armLZ * uw
        );
        this.rightArmPivot.rotation.set(
          this.rightArmPivot.rotation.x * invU + vp.armRX * uw,
          this.rightArmPivot.rotation.y * invU + vp.armRY * uw,
          this.rightArmPivot.rotation.z * invU + vp.armRZ * uw
        );
      }
    }

    // Apply 1s slow-shiver OR 3-phase organic limp-collapse onto Pixel Voxel / Custom Skin rig!
    if (wEnv.active) {
      if (wEnv.collapseW > 0.001) {
        const kw = wEnv.kneeW;
        const pw = wEnv.pelvisW;
        const tw = wEnv.torsoW;
        const aw = wEnv.armsW;
        const hw = wEnv.headW;
        const brace = wEnv.bracePush;
        const breath = wEnv.breath;
        const sx = wEnv.shiverX;
        const sz = wEnv.shiverZ;

        // Phase 1a: knees buckle down first -> Phase 1b: pelvis rolls ~80 deg onto right side cleanly on asphalt (y ≈ 0.02m)
        const collapseY =
          standBodyY * (1 - pw) +
          (0.09 - wEnv.settleBounce * 0.04 + brace * 0.14) * pw -
          0.16 * kw * (1 - pw);
        this.bodyPivot.position.set(
          -0.56 * pw + sx * 0.012 * wEnv.limpGroundW,
          collapseY,
          0.12 * pw
        );
        this.bodyPivot.rotation.set(
          standBodyRx * (1 - tw) + (-0.34 + brace * 0.16) * tw,
          0.22 * pw,
          (-1.40 + brace * 0.28) * pw + sz * 0.025 * wEnv.limpGroundW
        );
        // Subtle 1.6 Hz heavy breathing chest heave on voxel rig
        const breathScale = 1 + breath * 0.028;
        this.bodyPivot.scale.set(breathScale, 1, breathScale);

        // Secondary upper-body/head droop & residual micro-shiver
        this.upperMesh.rotation.set(
          0.32 - 0.20 * tw + breath * 0.045 + sx * 0.035,
          -0.18 * hw,
          -0.16 * hw + sz * 0.055
        );

        // Asymmetric relaxed bent legs on ground (zero leg overlap!)
        this.leftLegPivot.rotation.set(
          this.leftLegPivot.rotation.x * (1 - kw) + (1.16 - brace * 0.25) * kw,
          0,
          -0.22 * kw
        );
        this.rightLegPivot.rotation.set(
          this.rightLegPivot.rotation.x * (1 - kw) + (0.78 - brace * 0.2) * kw,
          0,
          0.16 * kw
        );

        // Limp splayed arms catching ground -> pulling under chest to brace in Phase 3
        this.leftArmPivot.rotation.set(
          this.leftArmPivot.rotation.x * (1 - aw) + (0.98 + brace * 0.35 + breath * 0.06) * aw + sx * 0.06,
          0,
          this.leftArmPivot.rotation.z * (1 - aw) + (-0.64 + brace * 0.45) * aw - sz * 0.05
        );
        this.rightArmPivot.rotation.set(
          this.rightArmPivot.rotation.x * (1 - aw) + (1.22 + brace * 0.32) * aw - sx * 0.06,
          0,
          this.rightArmPivot.rotation.z * (1 - aw) + (0.76 - brace * 0.5) * aw + sz * 0.05
        );
      } else if (wEnv.slowEnv > 0.001) {
        const s = wEnv.slowEnv;
        const sx = wEnv.shiverX;
        const sz = wEnv.shiverZ;
        const wob = wEnv.headWobble;
        this.bodyPivot.position.x = sx * 0.022;
        this.bodyPivot.position.y -= 0.08 * s;
        this.bodyPivot.rotation.x -= 0.14 * s;
        this.bodyPivot.rotation.z = sz * 0.055;
        this.upperMesh.rotation.x = 0.32 - 0.12 * s + sx * 0.035;
        this.upperMesh.rotation.z = wob * 0.12 + sz * 0.05;
        this.leftLegPivot.rotation.x += 0.26 * s;
        this.rightLegPivot.rotation.x += 0.26 * s;
        this.leftArmPivot.rotation.x += 0.14 * s + sx * 0.07;
        this.leftArmPivot.rotation.z -= 0.12 * s - sz * 0.06;
        this.rightArmPivot.rotation.x += 0.14 * s - sx * 0.07;
        this.rightArmPivot.rotation.z += 0.12 * s + sz * 0.06;
      }
    }

    if (this.hasFloatingMarks && this.floatMesh.visible) {
      this.floatMesh.position.y = 1.46 + Math.sin(timeSec * 5.2) * 0.055;
    }

    if (this.hqEnabled && this.hqHumanRig) {
      this.jumpAnimState.airBlend = air;
      this.jumpAnimState.vy = this.smoothVy;
      this.jumpAnimState.takeoffBurst = this.takeoffBurst;
      this.jumpAnimState.landCompress = land;
      this.jumpAnimState.airTime = this.airTime;
      this.jumpAnimState.leadSide = this.leadSide;
      this.jumpAnimState.timeSec = timeSec;
      this.jumpAnimState.sprintBlend = sprint;
      this.jumpAnimState.stance = this.tacticalStance;
      this.jumpAnimState.sliding = this.tacticalSliding;
      this.wandAnimState.wandSlow = wandSlow;
      this.wandAnimState.wandCollapse = wandCollapse;
      this.wandAnimState.wandCollapseElapsed = wandCollapseElapsed ?? 0;
      this.wandAnimState.timeSec = timeSec;
      poseHqHumanWalking(
        this.hqHumanRig,
        walkPhase,
        moveSpeed,
        swingTimer,
        this.jumpAnimState,
        this.currentWeapon,
        wEnv.active ? this.wandAnimState : undefined,
        fpComboStep,
        this.animPlayer
      );
    }

    // 3P stylized crescent slash arc VFX (sweeps cleanly across front chest plane on melee/punch strikes!)
    const showSlash3p = !firstPerson && atk.slashAlpha > 0.015;
    this.slashMesh3p.visible = showSlash3p;
    if (showSlash3p) {
      const sDir = atk.comboStep === 1 ? -1 : 1;
      const sweepYaw = (0.72 - atk.slashSweep * 1.48) * sDir;
      const slashStanceDrop = this.tacticalSliding
        ? 0.42
        : this.tacticalStance === 'prone'
          ? 0.62
          : this.tacticalStance === 'crouch'
            ? 0.30
            : 0;
      this.slashMesh3p.position.set(0, 1.02 - slashStanceDrop - atk.stanceDip * 0.05, -0.22);
      this.slashMesh3p.rotation.set(
        0.18 + atk.torsoPitch * 0.4,
        sweepYaw,
        atk.slashTilt
      );
      const sScale = atk.slashScale * (0.84 + 0.24 * atk.slashSweep);
      this.slashMesh3p.scale.set(sScale * sDir, sScale, sScale);
      this.slashMat3p.color.setHex(atk.slashColor);
      this.slashMat3p.opacity = atk.slashAlpha * 0.9;
    }

    // Update floating pinkish-white dizzy / tingle wave rings directly above the character's head
    // (hidden in 1st-person view so rings never obstruct the local player's eyes!)
    if (!firstPerson && wEnv.active && wEnv.dizzyAlpha > 0.01) {
      if (hqActive && this.hqHumanRig && getHqHumanHeadLocalPos(this.hqHumanRig, this.tmpHeadPos)) {
        this.wandDizzy.update(wEnv, this.tmpHeadPos.x, this.tmpHeadPos.y, this.tmpHeadPos.z, timeSec);
      } else {
        this.bodyPivot.updateMatrix();
        this.tmpHeadPos.set(0, 1.56, 0).applyMatrix4(this.bodyPivot.matrix);
        this.wandDizzy.update(wEnv, this.tmpHeadPos.x, this.tmpHeadPos.y, this.tmpHeadPos.z, timeSec);
      }
    } else {
      this.wandDizzy.group.visible = false;
    }

    if (this.plateSprite && this.plateSprite.visible) {
      let targetPlateY = 2.34;
      if (wEnv.pelvisW > 0.01) {
        targetPlateY = 2.34 - 1.15 * wEnv.pelvisW;
      } else if (this.tacticalSliding) {
        targetPlateY = 1.56;
      } else if (this.tacticalStance === 'prone') {
        targetPlateY = 1.16;
      } else if (this.tacticalStance === 'crouch') {
        targetPlateY = 1.84;
      }
      this.smoothNameplateY += (targetPlateY - this.smoothNameplateY) * (1 - Math.exp(-11.0 * dt));
      this.plateSprite.position.y = this.smoothNameplateY;
    }

    // First-person hand bob, jump vertical inertia, landing dip, punch/weapon swing & collapse slump (anti-clipping!)
    this.fpHandGroup.visible = firstPerson;
    if (firstPerson) {
      if (wEnv.collapseW > 0.001) {
        const aw = wEnv.armsW;
        // Lower & push held weapon/block away from camera near-plane so it NEVER clips into the 1P lens!
        this.fpHandGroup.position.set(
          0.07 * aw + wEnv.shiverX * 0.006,
          -0.34 * aw + wEnv.breath * 0.014,
          -0.12 * aw
        );
        this.fpHandGroup.rotation.set(
          -0.42 * aw + wEnv.shiverX * 0.02,
          0.14 * aw,
          -0.46 * aw + wEnv.shiverZ * 0.03
        );
      } else if (wEnv.slowEnv > 0.001) {
        this.fpHandGroup.position.set(
          wEnv.shiverX * 0.009,
          -0.035 * wEnv.slowEnv + wEnv.shiverY * 0.006,
          0
        );
        this.fpHandGroup.rotation.set(0, 0, wEnv.shiverZ * 0.04);
      } else {
        this.fpHandGroup.position.set(0, 0, 0);
        this.fpHandGroup.rotation.set(0, 0, 0);
      }
      const aspect =
        typeof window !== 'undefined' && window.innerHeight > 0
          ? window.innerWidth / window.innerHeight
          : 16 / 9;
      const frame = computeFirstPersonFrame(aspect, this.fpFrame);
      const fx = frame.xScale;
      const fy = frame.yOffset;
      const fz = frame.zOffset;
      const fs = frame.scale;
      const fYaw = frame.yawBias;
      const fRoll = frame.rollBias;
      const atkPosXScale = 0.50 + 0.50 * fx;

      const idleBreathY = Math.sin(timeSec * 2.15) * 0.0055 * (1 - gMove) * (1 - atk.active * 0.8);
      const idleBreathX = Math.cos(timeSec * 1.1) * 0.003 * (1 - gMove) * (1 - atk.active * 0.8);
      const fpBobX = (Math.cos(walkPhase) * 0.022 * gMove + idleBreathX) * (0.55 + 0.45 * fx);
      const fpBobY = Math.abs(Math.sin(walkPhase)) * 0.028 * gMove - idleBreathY;
      const fpAirY = Math.max(-0.08, Math.min(0.07, -this.smoothVy * 0.0075)) * air - land * 0.065;

      const fpSwingX = atk.fpPosX * atkPosXScale;
      const fpSwingY = atk.fpPosY;
      const fpSwingZ = atk.fpPosZ;

      this.fpBlockMesh.scale.setScalar((hqActive ? 0.215 : 0.92) * fs);
      this.fpBlockMesh.position.set(
        0.37 * fx + fpBobX + fpSwingX,
        -0.27 + fy - fpBobY + fpAirY + fpSwingY,
        -0.68 + fz + fpSwingZ
      );
      this.fpBlockMesh.rotation.set(
        0.22 + atk.fpRotX - fpAirY * 1.4,
        0.55 + fYaw + atk.fpRotY,
        0.08 + fRoll + atk.fpRotZ
      );

      let hqArmX = this.fpBlockMesh.position.x + 0.056 * fs;
      let hqArmY = this.fpBlockMesh.position.y - 0.088 * fs;
      let hqArmZ = this.fpBlockMesh.position.z + 0.088 * fs;
      let hqArmRx = 0.08 + atk.fpRotX * 0.72 + atk.fpArmLagX - fpAirY * 1.1;
      let hqArmRy = 0.22 + fYaw + atk.fpRotY * 0.78;
      let hqArmRz = 0.16 + fRoll + atk.fpRotZ * 0.75 + atk.fpArmLagZ;

      if (this.fpBatGroup.visible) {
        this.fpBatGroup.scale.setScalar(fs);
        this.fpBatGroup.position.set(
          0.42 * fx + fpBobX + fpSwingX,
          -0.35 + fy - fpBobY + fpAirY + fpSwingY,
          -0.68 + fz + fpSwingZ
        );
        this.fpBatGroup.rotation.set(
          -0.32 + atk.fpRotX - fpAirY * 1.2,
          0.25 + fYaw + atk.fpRotY,
          0.14 + fRoll + atk.fpRotZ
        );
        hqArmX = this.fpBatGroup.position.x;
        hqArmY = this.fpBatGroup.position.y - 0.01 * fs;
        hqArmZ = this.fpBatGroup.position.z;
        hqArmRx = this.fpBatGroup.rotation.x;
        hqArmRy = this.fpBatGroup.rotation.y;
        hqArmRz = this.fpBatGroup.rotation.z;
      }
      if (this.fpChainGroup.visible) {
        this.fpChainGroup.scale.setScalar(fs);
        this.fpChainGroup.position.set(
          0.42 * fx + fpBobX + fpSwingX,
          -0.35 + fy - fpBobY + fpAirY + fpSwingY,
          -0.68 + fz + fpSwingZ
        );
        this.fpChainGroup.rotation.set(
          -0.34 + atk.fpRotX - fpAirY * 1.2,
          0.22 + fYaw + atk.fpRotY,
          0.16 + fRoll + atk.fpRotZ
        );
        hqArmX = this.fpChainGroup.position.x;
        hqArmY = this.fpChainGroup.position.y - 0.01 * fs;
        hqArmZ = this.fpChainGroup.position.z;
        hqArmRx = this.fpChainGroup.rotation.x;
        hqArmRy = this.fpChainGroup.rotation.y;
        hqArmRz = this.fpChainGroup.rotation.z;
      }
      const grp = this.fpCustomGroups[this.currentWeapon];
      if (grp?.visible) {
        grp.scale.setScalar(fs);
        if (this.currentWeapon === 7) {
          const buzzJitter =
            swingTimer > 0 ? Math.sin(timeSec * 155.0) * 0.008 * atk.buzzEnvelope : 0;
          grp.position.set(
            0.35 * fx + fpBobX + fpSwingX + buzzJitter,
            -0.35 + fy - fpBobY + fpAirY + fpSwingY,
            -0.68 + fz + fpSwingZ
          );
          grp.rotation.set(
            -0.22 + atk.fpRotX - fpAirY * 1.15,
            -0.46 + fYaw * 0.7 + atk.fpRotY,
            0.2 + fRoll + atk.fpRotZ + buzzJitter * 3.0
          );
          hqArmX = grp.position.x + 0.01 * fs;
          hqArmY = grp.position.y - 0.01 * fs;
          hqArmZ = grp.position.z + 0.01 * fs;
          hqArmRx = -0.22 + atk.fpRotX * 0.92 - fpAirY * 1.1;
          hqArmRy = 0.06 + fYaw + atk.fpRotY * 0.85;
          hqArmRz = 0.18 + fRoll + atk.fpRotZ * 0.92 + buzzJitter * 2.2;
        } else {
          grp.position.set(
            0.42 * fx + fpBobX + fpSwingX,
            -0.35 + fy - fpBobY + fpAirY + fpSwingY,
            -0.68 + fz + fpSwingZ
          );
          grp.rotation.set(
            -0.32 + atk.fpRotX - fpAirY * 1.2,
            0.25 + fYaw + atk.fpRotY,
            0.14 + fRoll + atk.fpRotZ
          );
          hqArmX = grp.position.x;
          hqArmY = grp.position.y - 0.01 * fs;
          hqArmZ = grp.position.z;
          hqArmRx = grp.rotation.x;
          hqArmRy = grp.rotation.y;
          hqArmRz = grp.rotation.z;
        }
      }

      // Apply gripping hand transform (glued cleanly to weapon handle / held block)
      this.fpHqArmGroup.scale.setScalar(fs);
      this.fpHqArmGroup.position.set(hqArmX, hqArmY, hqArmZ);
      this.fpHqArmGroup.rotation.set(hqArmRx, hqArmRy, hqArmRz);

      // Shoulder-Anchored Forearm IK: compute wrist socket in fpHandGroup space and aim forearm sleeve
      // directly back toward the anatomical right-shoulder anchor! Kills the rigid horizontal-stick look!
      this.tmpWristPos
        .set(0.032 * fs, -0.008 * fs, 0.022 * fs)
        .applyQuaternion(this.fpHqArmGroup.quaternion)
        .add(this.fpHqArmGroup.position);
      // Slight dynamic shoulder follow during deep slashes so the arm feels connected to the torso
      this.tmpShoulderPos.set(
        frame.shoulderX + fpSwingX * 0.22,
        frame.shoulderY + fpSwingY * 0.16 - fpBobY * 0.35 + fpAirY * 0.45,
        frame.shoulderZ + fpSwingZ * 0.15
      );
      this.tmpArmDir.subVectors(this.tmpShoulderPos, this.tmpWristPos);
      const armDist = this.tmpArmDir.length();
      if (armDist > 0.001) {
        this.tmpArmDir.divideScalar(armDist);
      } else {
        this.tmpArmDir.set(0.4, -0.5, 0.76).normalize();
      }

      if (this.fpHqForearmGroup.visible) {
        this.fpHqForearmGroup.position.copy(this.tmpWristPos);
        this.fpHqForearmGroup.quaternion.setFromUnitVectors(_DOWN_Y, this.tmpArmDir);
        const stretchLen = Math.max(0.9, Math.min(1.55, armDist / (0.48 * fs)));
        this.fpHqForearmGroup.scale.set(fs, fs * stretchLen, fs);
      }

      if (this.fpArmMesh.visible) {
        // Pixel 1P arm shares the exact same shoulder-anchored IK alignment!
        this.fpArmMesh.position
          .copy(this.tmpWristPos)
          .addScaledVector(this.tmpArmDir, 0.21 * fs);
        this.fpArmMesh.quaternion.setFromUnitVectors(_POS_Z, this.tmpArmDir);
        this.fpArmMesh.scale.set(fs, fs, fs * Math.max(0.9, Math.min(1.4, armDist / (0.46 * fs))));
      }

      // 1P stylized crescent slash flash right across the strike path
      const showSlash1p = atk.slashAlpha > 0.015;
      this.slashMesh1p.visible = showSlash1p;
      if (showSlash1p) {
        const sDir = atk.comboStep === 1 ? -1 : 1;
        const sweepYaw = (0.55 - atk.slashSweep * 1.25) * sDir;
        const sScale = atk.slashScale * (0.36 + 0.14 * fx) * fs * (0.86 + 0.22 * atk.slashSweep);
        this.slashMesh1p.position.set(
          0.02 * fx * sDir,
          -0.06 + fy,
          -0.78 + fz
        );
        this.slashMesh1p.rotation.set(
          0.32,
          sweepYaw,
          atk.slashTilt * 1.05
        );
        this.slashMesh1p.scale.set(sScale * sDir, sScale, sScale);
        this.slashMat1p.color.setHex(atk.slashColor);
        this.slashMat1p.opacity = atk.slashAlpha * 0.72;
      }
    } else {
      this.slashMesh1p.visible = false;
    }

    // High-frequency buzzing dome-head vibration for AV棒 (weapon 7) in 1P and 3P while swinging!
    const wandBuzzing = this.currentWeapon === 7 && swingTimer > 0;
    const buzzIntensity = wandBuzzing ? atk.buzzEnvelope : 0;
    animateWandVibration(this.fpCustomGroups[7], firstPerson && wandBuzzing, timeSec, buzzIntensity);
    animateWandVibration(this.pixelCustomMeshes[7], !hqActive && wandBuzzing, timeSec, buzzIntensity);
    if (this.hqHumanRig) {
      const wand = this.hqHumanRig.weapons.custom[7];
      animateWandVibration(wand?.right, hqActive && wandBuzzing, timeSec, buzzIntensity);
      animateWandVibration(wand?.left, false, timeSec, 0);
    }
  }

  dispose(): void {
    this.wandDizzy.dispose();
    this.armMat.dispose();
    this.legMat.dispose();
    this.bootMat.dispose();
    this.heldBlockMat.dispose();
    this.hqHeldBlockMat.dispose();
    this.fpArmMat.dispose();
    this.fpHqSleeveMat.dispose();
    this.fpHqCuffMat.dispose();
    this.fpHqSkinMat.dispose();
    this.fpHqGloveMat.dispose();
    this.slashMat3p.dispose();
    this.slashMat1p.dispose();
    this.fpBlockMat.dispose();
    this.hqFpBlockMat.dispose();
    this.pixelWeaponMat.dispose();
    this.pixelChainMat.dispose();
    this.pixelBatMesh.geometry.dispose();
    this.pixelChainMesh.geometry.dispose();
    if (this.hqHeldBlockMesh) {
      if (this.hqHeldBlockMesh.parent) {
        this.hqHeldBlockMesh.parent.remove(this.hqHeldBlockMesh);
      }
      this.hqHeldBlockMesh = null;
    }
    if (this.hqHumanRig) {
      for (const m of this.hqHumanRig.mats.all) m.dispose();
      this.hqHumanRig = null;
    }
    this.hqAvatarKey = '';
    if (this.plateTex) {
      this.plateTex.dispose();
      this.plateTex = null;
    }
    if (this.plateSprite) {
      (this.plateSprite.material as THREE.SpriteMaterial).dispose();
      this.plateSprite = null;
    }
    this.plateCanvas = null;
  }
}
