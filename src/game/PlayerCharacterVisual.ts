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
  cloneCustomWeaponMesh,
  cloneHqHumanCharacter,
  ensureHqAvatarLoaded,
  poseHqHumanWalking,
  setHqHumanWeaponVisual,
  updateHqCharacterMaterials,
  type CustomWeaponKind,
  type HqAssetBank,
  type HqCharacterPalette,
  type HqHumanRig,
  type HqJumpAnimState,
} from './HqAssets';
import { getHqAtlas } from './HqTextures';
import { AVATAR_COUNT, getAvatarVersion } from './PixelAvatars';
import { drawNameplateCanvas } from './PixelTextures';
import type { WeaponType } from './types';
import { BLOCK_SPEC_BY_ID, BlockType } from './VoxelWorld';
import { createZeldaToonMaterial } from './ZeldaToon';

const _tmpHandScale = new THREE.Vector3();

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

  constructor() {
    const vMat = getSharedVertexColorMat();
    const bMat = getSharedBasicVertexMat();
    const geos = getSharedCharGeos();

    this.shadowMesh = new THREE.Mesh(geos.shadow, _sharedCharShadowMat);
    this.shadowMesh.position.y = 0.04;
    this.root.add(this.shadowMesh);

    this.root.add(this.bodyPivot);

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

    const customDefs: readonly { id: WeaponType; kind: CustomWeaponKind }[] = [
      { id: 3, kind: 'stool' },
      { id: 4, kind: 'pan' },
      { id: 5, kind: 'scallion' },
      { id: 6, kind: 'deliverybox' },
    ];
    for (const def of customDefs) {
      const m3p = cloneCustomWeaponMesh(def.kind);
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

    // First-person held block viewmodel (bottom-right of camera)
    this.fpArmMat = new THREE.MeshLambertMaterial({ color: 0x232838, flatShading: true });
    this.fpArmMesh = new THREE.Mesh(geos.fpArm, this.fpArmMat);
    this.fpArmMesh.position.set(0.42, -0.38, -0.52);
    this.fpArmMesh.rotation.set(0.18, -0.25, 0.1);
    this.fpHandGroup.add(this.fpArmMesh);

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

    const fpCustomDefs: readonly { id: WeaponType; kind: CustomWeaponKind; scale: number }[] = [
      { id: 3, kind: 'stool', scale: 0.72 },
      { id: 4, kind: 'pan', scale: 0.78 },
      { id: 5, kind: 'scallion', scale: 0.74 },
      { id: 6, kind: 'deliverybox', scale: 0.68 },
    ];
    for (const def of fpCustomDefs) {
      const grp = new THREE.Group();
      const mesh = cloneCustomWeaponMesh(def.kind);
      mesh.scale.setScalar(def.scale);
      grp.add(mesh);
      grp.position.set(0.42, -0.44, -0.64);
      grp.rotation.set(-0.32, 0.25, 0.16);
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

  private syncWeaponVisibility(): void {
    const activeHq = this.hqEnabled && this.hqBank !== null;
    const w = this.currentWeapon;
    const showBlock = w === 0;
    const showBat = w === 1;
    const showChain = w === 2;

    if (this.hqHumanRig) {
      setHqHumanWeaponVisual(this.hqHumanRig, w, 0, activeHq);
      // In fist mode on foot, keep the right hand holding the build block while left hand wears the gauntlet
      if (w === 0 && this.hqHumanRig.weapons.rightFist) {
        this.hqHumanRig.weapons.rightFist.visible = false;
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

    for (const k of [3, 4, 5, 6] as const) {
      const pm = this.pixelCustomMeshes[k];
      if (pm) pm.visible = !activeHq && w === k;
      const fg = this.fpCustomGroups[k];
      if (fg) fg.visible = w === k;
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
    groundClearance = 0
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

    // Detect takeoff & touchdown transitions for crisp elastic launch and velocity-scaled landing cushion
    if (this.wasGrounded && !grounded) {
      if (moveSpeed > 0.8) {
        this.leadSide = Math.sin(walkPhase) >= 0 ? -1 : 1;
      } else {
        this.leadSide = this.leadSide === 1 ? -1 : 1;
      }
      this.takeoffBurst = vy > 2.2 ? 1.0 : 0.35;
      this.airTime = 0;
      this.peakFallSpeed = 0;
      this.smoothVy = vy;
      // Clear lingering landing squash immediately on buffered bunny-hop launch
      this.landCompress *= 0.25;
      this.landSpringVel = Math.min(0, this.landSpringVel);
    } else if (!this.wasGrounded && grounded) {
      const impactSpeed = Math.max(this.peakFallSpeed, -this.smoothVy, -vy);
      if (impactSpeed > 1.0 || this.airTime > 0.1) {
        const impact = Math.max(0.45, Math.min(1.18, (impactSpeed - 1.0) / 9.8 + 0.25));
        // Instant initial knee-yield + juicy spring velocity so peak compression hits ~0.88..1.15 cleanly!
        this.landCompress = Math.max(this.landCompress, impact * 0.24);
        this.landSpringVel = Math.max(this.landSpringVel, impact * 21.5);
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
      const airRate = vy > 1.5 ? 24.0 : 14.0;
      this.airBlend += (1 - this.airBlend) * (1 - Math.exp(-airRate * dt));
      this.smoothVy += (vy - this.smoothVy) * (1 - Math.exp(-20.0 * dt));
      this.takeoffBurst *= Math.exp(-7.2 * dt);
    } else {
      this.airBlend += (0 - this.airBlend) * (1 - Math.exp(-18.0 * dt));
      this.smoothVy += (0 - this.smoothVy) * (1 - Math.exp(-20.0 * dt));
      this.takeoffBurst *= Math.exp(-16.0 * dt);
    }

    // Weighty elastic landing cushion spring (deep visible squat over ~0.30s + smooth rebound)
    this.landSpringVel += (-86.0 * this.landCompress - 15.2 * this.landSpringVel) * dt;
    this.landCompress = Math.max(0, Math.min(1.2, this.landCompress + this.landSpringVel * dt));
    if (this.landCompress < 0.002 && Math.abs(this.landSpringVel) < 0.01) {
      this.landCompress = 0;
      this.landSpringVel = 0;
    }

    const air = this.airBlend;
    const gWeight = 1 - air;
    const land = this.landCompress;
    const rise = Math.max(0, Math.min(1, this.smoothVy / 9.0));
    const apex = Math.exp(-((this.smoothVy / 3.4) * (this.smoothVy / 3.4)));
    const fall = Math.max(0, Math.min(1.3, -this.smoothVy / 10.5));
    const flutter = Math.sin(this.airTime * 11.2);

    const moveBlend = Math.min(1, moveSpeed / 4.5);
    const targetSprint = Math.max(0, Math.min(1, (moveSpeed - 6.75) / 2.35));
    const sprintSmooth = targetSprint * targetSprint * (3 - 2 * targetSprint);
    this.smoothSprint += (sprintSmooth - this.smoothSprint) * (1 - Math.exp(-11.0 * dt));
    const sprint = this.smoothSprint;
    const gMove = moveBlend * gWeight;
    const swingAmp = 0.65 + sprint * 0.42;
    const swing = Math.sin(walkPhase) * swingAmp * gMove;
    const bob = Math.abs(Math.cos(walkPhase)) * (0.055 + sprint * 0.055) * gMove;
    const actionPunch = swingTimer > 0 ? Math.sin((Math.min(0.24, swingTimer) / 0.24) * Math.PI) : 0;

    // Keep contact shadow anchored on the ground/voxel surface beneath the jumping character!
    const clearance = grounded ? 0 : Math.max(0, Math.min(14, groundClearance));
    const hqActive = this.hqEnabled && this.hqBank !== null;
    const baseShadowScale = hqActive ? 1.35 : 1.0;
    this.shadowMesh.position.y = 0.04 - clearance;
    this.shadowMesh.scale.setScalar(baseShadowScale / (1 + clearance * 0.34));

    // Classic voxel character 5-phase jump pose & distinct walk vs sprint lean/bounce
    const vLead = this.leadSide;
    const leadLegAir = -(rise * 0.75 + apex * 0.62 + fall * 0.22);
    const trailLegAir = rise * 0.48 - apex * 0.32 - fall * 0.08;
    const legAirL = vLead > 0 ? leadLegAir : trailLegAir;
    const legAirR = vLead > 0 ? trailLegAir : leadLegAir;
    const legGroundL = swing - land * 0.42;
    const legGroundR = -swing - land * 0.42;

    this.bodyPivot.position.y = bob - sprint * 0.045 * gMove - land * 0.15 + apex * 0.05 * air;
    this.bodyPivot.rotation.x =
      (0.05 + sprint * 0.24) * gMove +
      land * 0.24 +
      air * (0.14 * apex + 0.08 * moveBlend - 0.10 * fall);
    const vStretchY = Math.max(0.87, Math.min(1.09, 1 + this.takeoffBurst * 0.08 * air - land * 0.1));
    const vScaleXZ = 1 / Math.sqrt(vStretchY);
    this.bodyPivot.scale.set(vScaleXZ, vStretchY, vScaleXZ);

    this.leftLegPivot.rotation.x = legGroundL * gWeight + legAirL * air;
    this.rightLegPivot.rotation.x = legGroundR * gWeight + legAirR * air;

    const armRaiseAir = rise * 0.95 + apex * 0.85 + fall * 1.35;
    this.leftArmPivot.rotation.x =
      (-swing * (0.85 + sprint * 0.28) + land * 0.38) * gWeight +
      (-armRaiseAir * 0.55 + flutter * 0.14 * fall) * air;
    this.leftArmPivot.rotation.z = -(0.06 * gMove + sprint * 0.12 * gMove + air * (0.48 + 0.38 * fall) + land * 0.22);

    const rightArmBaseX =
      (swing * (0.65 + sprint * 0.25) + 0.45 + land * 0.32) * gWeight +
      (-armRaiseAir * 0.48 - flutter * 0.14 * fall) * air;
    this.rightArmPivot.rotation.x = rightArmBaseX + actionPunch * 1.15;
    this.rightArmPivot.rotation.z =
      (0.06 * gMove + sprint * 0.12 * gMove + air * (0.42 + 0.34 * fall)) * (1 - actionPunch * 0.7) +
      land * 0.18 -
      actionPunch * 0.22;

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
      poseHqHumanWalking(
        this.hqHumanRig,
        walkPhase,
        moveSpeed,
        swingTimer,
        this.jumpAnimState,
        this.currentWeapon
      );
    }

    // First-person hand bob, jump vertical inertia, landing dip & punch/weapon swing
    this.fpHandGroup.visible = firstPerson;
    if (firstPerson) {
      const fpBobX = Math.cos(walkPhase) * 0.025 * gMove;
      const fpBobY = Math.abs(Math.sin(walkPhase)) * 0.03 * gMove;
      const fpAirY = Math.max(-0.08, Math.min(0.07, -this.smoothVy * 0.0075)) * air - land * 0.065;
      this.fpBlockMesh.position.set(
        0.36 + fpBobX - actionPunch * 0.1,
        -0.26 - fpBobY + fpAirY + actionPunch * 0.06,
        -0.68 - actionPunch * 0.14
      );
      this.fpBlockMesh.rotation.set(
        0.22 + actionPunch * 0.75 - fpAirY * 1.4,
        0.55 - actionPunch * 0.45,
        0.08
      );
      this.fpArmMesh.position.set(
        0.42 + fpBobX - actionPunch * 0.06,
        -0.38 - fpBobY + fpAirY * 0.85,
        -0.52 - actionPunch * 0.1
      );
      if (this.fpBatGroup.visible) {
        this.fpBatGroup.position.set(
          0.42 + fpBobX - actionPunch * 0.24,
          -0.44 - fpBobY + fpAirY - actionPunch * 0.06,
          -0.62 - actionPunch * 0.18
        );
        this.fpBatGroup.rotation.set(
          -0.32 - actionPunch * 1.15 - fpAirY * 1.2,
          0.25 + actionPunch * 0.72,
          0.16 + actionPunch * 0.85
        );
      }
      if (this.fpChainGroup.visible) {
        this.fpChainGroup.position.set(
          0.42 + fpBobX - actionPunch * 0.28,
          -0.44 - fpBobY + fpAirY - actionPunch * 0.05,
          -0.62 - actionPunch * 0.22
        );
        this.fpChainGroup.rotation.set(
          -0.34 - actionPunch * 1.25 - fpAirY * 1.2,
          0.22 + actionPunch * 0.85,
          0.18 + actionPunch * 0.95
        );
      }
    }
  }

  dispose(): void {
    this.armMat.dispose();
    this.legMat.dispose();
    this.bootMat.dispose();
    this.heldBlockMat.dispose();
    this.hqHeldBlockMat.dispose();
    this.fpArmMat.dispose();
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
