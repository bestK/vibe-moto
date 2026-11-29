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
  cloneHqHumanCharacter,
  poseHqHumanWalking,
  updateHqCharacterMaterials,
  type HqAssetBank,
  type HqCharacterPalette,
  type HqHumanRig,
} from './HqAssets';
import { getHqAtlas } from './HqTextures';
import { getAvatarVersion } from './PixelAvatars';
import { drawNameplateCanvas } from './PixelTextures';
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
  private readonly hqHeldBlockMat: THREE.MeshToonMaterial;
  private hqHeldBlockMesh: THREE.Mesh | null = null;

  // First-person held block & forearm attached to camera
  private readonly fpBlockMesh: THREE.Mesh;
  private readonly fpBlockMat: THREE.MeshLambertMaterial;
  private readonly hqFpBlockMat: THREE.MeshToonMaterial;
  private readonly fpArmMesh: THREE.Mesh;
  private readonly fpArmMat: THREE.MeshLambertMaterial;

  // High-Quality Zelda Cel-Shaded rigged per-avatar 3D human character
  private hqEnabled = false;
  private hqBank: HqAssetBank | null = null;
  private hqHumanRig: HqHumanRig | null = null;
  private hqAvatarKey = '';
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
      rimColor: 0xfff4d4,
      rimStrength: 0.34,
      rimPower: 2.6,
      shadowTint: 0x7b98d8,
    });
    this.heldBlockMesh = new THREE.Mesh(geos.heldBlock, this.heldBlockMat);
    this.heldBlockMesh.position.set(0.02, -0.48, -0.18);
    this.rightArmPivot.add(this.heldBlockMesh);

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
      rimColor: 0xfff4d4,
      rimStrength: 0.34,
      rimPower: 2.6,
      shadowTint: 0x7b98d8,
    });
    this.fpBlockMesh = new THREE.Mesh(geos.fpBlock, this.fpBlockMat);
    this.fpBlockMesh.position.set(0.36, -0.26, -0.68);
    this.fpBlockMesh.rotation.set(0.22, 0.55, 0.08);
    this.fpHandGroup.add(this.fpBlockMesh);
    this.fpHandGroup.visible = false;
  }

  private ensureHqHumanRig(): void {
    if (!this.hqEnabled || !this.hqBank) return;

    const rawIdx = this.lastAvatarIdx >= 0 ? this.lastAvatarIdx : 0;
    const normIdx = ((Math.floor(rawIdx) % 9) + 9) % 9;
    const isCustom = this.lastCustomSkinKey !== '';
    const desiredKey = `${normIdx}|${isCustom}`;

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

    const targetIdx = isCustom ? undefined : normIdx;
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
      this.fpBlockMesh.geometry = this.hqBank.archBlockGeo;
      this.fpBlockMesh.scale.setScalar(0.24);
      this.fpBlockMesh.material = this.hqFpBlockMat;
    } else {
      this.fpBlockMesh.geometry = geos.fpBlock;
      this.fpBlockMesh.scale.setScalar(1);
      this.fpBlockMesh.material = this.fpBlockMat;
    }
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

    const applyHqMat = (mat: THREE.MeshToonMaterial) => {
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
    firstPerson: boolean
  ): void {
    const moveBlend = Math.min(1, moveSpeed / 4.5);
    const swing = Math.sin(walkPhase) * 0.72 * moveBlend;
    const bob = Math.abs(Math.cos(walkPhase)) * 0.06 * moveBlend;

    this.bodyPivot.position.y = bob;
    this.leftLegPivot.rotation.x = swing;
    this.rightLegPivot.rotation.x = -swing;
    this.leftArmPivot.rotation.x = -swing * 0.85;

    const actionPunch = swingTimer > 0 ? Math.sin((Math.min(0.24, swingTimer) / 0.24) * Math.PI) : 0;
    this.rightArmPivot.rotation.x = swing * 0.65 + 0.45 + actionPunch * 1.15;
    this.rightArmPivot.rotation.z = -actionPunch * 0.22;

    if (this.hasFloatingMarks && this.floatMesh.visible) {
      this.floatMesh.position.y = 1.46 + Math.sin(timeSec * 5.2) * 0.055;
    }

    if (this.hqEnabled && this.hqHumanRig) {
      poseHqHumanWalking(this.hqHumanRig, walkPhase, moveSpeed, swingTimer);
    }

    // First-person hand bob & punch
    this.fpHandGroup.visible = firstPerson;
    if (firstPerson) {
      const fpBobX = Math.cos(walkPhase) * 0.025 * moveBlend;
      const fpBobY = Math.abs(Math.sin(walkPhase)) * 0.03 * moveBlend;
      this.fpBlockMesh.position.set(
        0.36 + fpBobX - actionPunch * 0.1,
        -0.26 - fpBobY + actionPunch * 0.06,
        -0.68 - actionPunch * 0.14
      );
      this.fpBlockMesh.rotation.set(
        0.22 + actionPunch * 0.75,
        0.55 - actionPunch * 0.45,
        0.08
      );
      this.fpArmMesh.position.set(
        0.42 + fpBobX - actionPunch * 0.06,
        -0.38 - fpBobY,
        -0.52 - actionPunch * 0.1
      );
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
