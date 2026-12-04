import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { convertMaterialToZeldaToon, createZeldaToonMaterial } from '../../game/ZeldaToon';
import { SpatialHashGrid, type SpatialHashItem } from './SpatialHashGrid';
import {
  RELIC_ARENA_LANES,
  clampToRelicArenaWalkable,
  isRelicArenaWalkable,
} from './relicArenaHeightmap';

export type EnemyArchetype = 'runner' | 'tank' | 'elite';
export type EnemyTrait = 'haste' | 'armored' | 'volatile' | 'siphon';

export interface EnemyArchetypeConfig {
  id: EnemyArchetype;
  zhName: string;
  enName: string;
  baseHp: number;
  baseSpeed: number;
  baseDamage: number;
  attackRange: number;
  attackCooldown: number;
  aggroRange: number;
  hitRadius: number;
  hpBarHeight: number;
  scoreValue: number;
  coinReward: number;
  baseColor: number;
  rimColor: number;
  shadowTint: number;
}

export const ENEMY_ARCHETYPES: Record<EnemyArchetype, EnemyArchetypeConfig> = {
  runner: {
    id: 'runner',
    zhName: '疾风魔物',
    enName: 'Runner',
    baseHp: 68,
    baseSpeed: 7.4,
    baseDamage: 14,
    attackRange: 2.35,
    attackCooldown: 1.05,
    aggroRange: 16.5,
    hitRadius: 0.78,
    hpBarHeight: 1.65,
    scoreValue: 100,
    coinReward: 12,
    baseColor: 0xd9483b,
    rimColor: 0xffe4b5,
    shadowTint: 0x5c2d5c,
  },
  tank: {
    id: 'tank',
    zhName: '重甲岩魔',
    enName: 'Tank',
    baseHp: 215,
    baseSpeed: 3.9,
    baseDamage: 28,
    attackRange: 2.85,
    attackCooldown: 1.65,
    aggroRange: 13.5,
    hitRadius: 1.45,
    hpBarHeight: 3.35,
    scoreValue: 260,
    coinReward: 28,
    baseColor: 0x4b5568,
    rimColor: 0xffb36b,
    shadowTint: 0x26324d,
  },
  elite: {
    id: 'elite',
    zhName: '暗影统领',
    enName: 'Elite',
    baseHp: 460,
    baseSpeed: 5.1,
    baseDamage: 38,
    attackRange: 3.4,
    attackCooldown: 1.45,
    aggroRange: 21.0,
    hitRadius: 1.35,
    hpBarHeight: 4.15,
    scoreValue: 650,
    coinReward: 75,
    baseColor: 0x2f2547,
    rimColor: 0xd8b4fe,
    shadowTint: 0x1b1136,
  },
};

export interface DamageEnemyOptions {
  isCrit?: boolean;
  isDot?: boolean;
  sourceId?: string;
}

export interface EnemyDamageResult {
  applied: number;
  killed: boolean;
  isCrit: boolean;
  remainingHp: number;
}

export interface RelicEnemyCallbacks {
  onAttackPlayer?: (damage: number, enemy: RelicEnemy) => void;
  onAttackRelic?: (damage: number, enemy: RelicEnemy) => void;
  onEnemyDeath?: (enemy: RelicEnemy) => void;
  onVolatileExplode?: (enemy: RelicEnemy, radius: number, damage: number) => void;
}

interface SkinnedEnemyVisual {
  root: THREE.Object3D;
  materials: THREE.MeshStandardMaterial[];
  mixer: THREE.AnimationMixer;
  idleAction: THREE.AnimationAction | null;
  runAction: THREE.AnimationAction | null;
  attackAction: THREE.AnimationAction | null;
  currentState: 'idle' | 'run' | 'attack';
}

interface EnemyGlbTemplate {
  scene: THREE.Group;
  idleClip: THREE.AnimationClip | null;
  runClip: THREE.AnimationClip | null;
  attackClip: THREE.AnimationClip | null;
}

interface PooledVisualRig {
  runnerGroup: THREE.Group;
  runnerFallbackGroup: THREE.Group;
  runnerLeftArm: THREE.Object3D;
  runnerRightArm: THREE.Object3D;
  runnerLeftLeg: THREE.Object3D;
  runnerRightLeg: THREE.Object3D;
  runnerGlb: SkinnedEnemyVisual | null;
  tankGroup: THREE.Group;
  tankFallbackGroup: THREE.Group;
  tankLeftArm: THREE.Object3D;
  tankRightArm: THREE.Object3D;
  tankCore: THREE.Mesh;
  tankGlb: SkinnedEnemyVisual | null;
  eliteGroup: THREE.Group;
  eliteRuneOrbit: THREE.Group;
  eliteAuraRing: THREE.Mesh;
  traitRing: THREE.Mesh;
  hpBarGroup: THREE.Group;
  hpBarFill: THREE.Mesh;
  hpBarFillMat: THREE.MeshBasicMaterial;
}

export interface RelicEnemy extends SpatialHashItem {
  readonly id: number;
  archetype: EnemyArchetype;
  traits: EnemyTrait[];
  isAlive: boolean;
  isDying: boolean;
  deathTimer: number;
  hp: number;
  maxHp: number;
  moveSpeed: number;
  attackDamage: number;
  attackRange: number;
  attackCooldown: number;
  attackTimer: number;
  aggroRange: number;
  radius: number;
  scoreValue: number;
  coinReward: number;
  slowFactor: number;
  slowTimer: number;
  hitFlashTimer: number;
  lungeTimer: number;
  animPhase: number;
  position: THREE.Vector3;
  knockbackVel: THREE.Vector3;
  facingYaw: number;
  laneIndex: number;
  waypointIndex: number;
  root: THREE.Group;
  bodyMat: THREE.MeshStandardMaterial;
  baseColor: THREE.Color;
  rig: PooledVisualRig;
}

const POOL_CAPACITY = 48;
const DEATH_DURATION = 0.36;
const HIT_FLASH_DURATION = 0.14;
const VOLATILE_RADIUS = 5.4;

const COLOR_FROST = new THREE.Color(0x5ad8ff);
const COLOR_WHITE = new THREE.Color(0xffffff);
const COLOR_BLACK = new THREE.Color(0x000000);
const COLOR_VOLATILE = new THREE.Color(0xff4d2e);
const COLOR_HASTE = new THREE.Color(0xfacc15);
const COLOR_ARMORED = new THREE.Color(0x94a3b8);
const COLOR_SIPHON = new THREE.Color(0xc084fc);
const COLOR_HP_HIGH = new THREE.Color(0x4ade80);
const COLOR_HP_MID = new THREE.Color(0xfacc15);
const COLOR_HP_LOW = new THREE.Color(0xff3b5c);

const _tmpVec = new THREE.Vector3();
const _sepNeighbors: RelicEnemy[] = [];

const ENEMY_GLB_FILES: Record<'runner' | 'tank', string> = {
  runner: 'enemy_goblin.glb',
  tank: 'enemy_golem.glb',
};

const ENEMY_GLB_SCALES: Record<'runner' | 'tank', number> = {
  runner: 0.62,
  tank: 1.0,
};

const _enemyGlbCache: Partial<Record<'runner' | 'tank', EnemyGlbTemplate>> = {};
const _enemyGlbPromises: Partial<Record<'runner' | 'tank', Promise<EnemyGlbTemplate | null>>> = {};
let _enemyGltfLoader: GLTFLoader | null = null;

function resolveEnemyModelUrl(filename: string): string {
  const base = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
  return `${base.endsWith('/') ? base : `${base}/`}models/${filename}`;
}

function loadEnemyGlbTemplate(kind: 'runner' | 'tank'): Promise<EnemyGlbTemplate | null> {
  if (_enemyGlbCache[kind]) return Promise.resolve(_enemyGlbCache[kind]!);
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(null);
  }
  const existing = _enemyGlbPromises[kind];
  if (existing) return existing;

  const loader = _enemyGltfLoader ?? (_enemyGltfLoader = new GLTFLoader());
  const url = resolveEnemyModelUrl(ENEMY_GLB_FILES[kind]);
  const promise = loader
    .loadAsync(url)
    .then((gltf) => {
      const scene = gltf.scene;
      scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const mesh = obj as THREE.Mesh;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          mesh.frustumCulled = false;
        }
      });
      const findClip = (name: string): THREE.AnimationClip | null => {
        const lower = name.toLowerCase();
        return (
          gltf.animations.find((c) => c.name.toLowerCase() === lower) ??
          gltf.animations.find((c) => c.name.toLowerCase().startsWith(lower)) ??
          null
        );
      };
      const template: EnemyGlbTemplate = {
        scene,
        idleClip: findClip('Idle'),
        runClip: findClip('Run'),
        attackClip: findClip('Attack'),
      };
      _enemyGlbCache[kind] = template;
      return template;
    })
    .catch((err) => {
      console.warn(`[RelicEnemySystem] Optional GLB ${url} failed to load, keeping procedural fallback:`, err);
      delete _enemyGlbPromises[kind];
      return null;
    });

  _enemyGlbPromises[kind] = promise;
  return promise;
}

function instantiateEnemyGlbVisual(
  template: EnemyGlbTemplate,
  scale: number,
  disposables: Array<{ dispose(): void }>
): SkinnedEnemyVisual {
  const cloned = cloneSkinned(template.scene);
  if (scale !== 1) {
    cloned.scale.setScalar(scale);
  }
  const materials: THREE.MeshStandardMaterial[] = [];

  cloned.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const mesh = obj as THREE.Mesh;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;

    const convertOne = (src: THREE.Material): THREE.MeshStandardMaterial => {
      const srcStd = src as THREE.MeshStandardMaterial;
      const mat = convertMaterialToZeldaToon(src, false, {
        surfaceKind: 'fabric',
        roughness: srcStd.roughnessMap ? 1.0 : 0.78,
        metalness: srcStd.metalnessMap ? 1.0 : 0.12,
        envMapIntensity: 0.45,
        microDetailStrength: 0,
      });
      if (srcStd.map && !mat.map) mat.map = srcStd.map;
      if (srcStd.normalMap && !mat.normalMap) {
        mat.normalMap = srcStd.normalMap;
        if (srcStd.normalScale) mat.normalScale.copy(srcStd.normalScale);
      }
      if (srcStd.roughnessMap && !mat.roughnessMap) mat.roughnessMap = srcStd.roughnessMap;
      if (srcStd.metalnessMap && !mat.metalnessMap) mat.metalnessMap = srcStd.metalnessMap;
      mat.color.setHex(0xffffff);
      mat.emissive.setHex(0x000000);
      mat.emissiveIntensity = 0;
      disposables.push(mat);
      materials.push(mat);
      return mat;
    };

    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map(convertOne);
    } else if (mesh.material) {
      mesh.material = convertOne(mesh.material);
    }
  });

  const mixer = new THREE.AnimationMixer(cloned);
  const idleAction = template.idleClip ? mixer.clipAction(template.idleClip) : null;
  const runAction = template.runClip ? mixer.clipAction(template.runClip) : null;
  const attackAction = template.attackClip ? mixer.clipAction(template.attackClip) : null;
  if (attackAction) {
    attackAction.setLoop(THREE.LoopOnce, 1);
    attackAction.clampWhenFinished = false;
  }
  if (runAction) {
    runAction.play();
  } else if (idleAction) {
    idleAction.play();
  }

  return {
    root: cloned,
    materials,
    mixer,
    idleAction,
    runAction,
    attackAction,
    currentState: runAction ? 'run' : 'idle',
  };
}

function setSkinnedEnemyAnimState(
  visual: SkinnedEnemyVisual,
  nextState: 'idle' | 'run' | 'attack',
  timeScale = 1
): void {
  if (nextState === 'attack') {
    if (visual.attackAction) {
      if (visual.currentState !== 'attack') {
        visual.idleAction?.fadeOut(0.08);
        visual.runAction?.fadeOut(0.08);
        visual.attackAction.reset().setEffectiveTimeScale(timeScale).setEffectiveWeight(1).fadeIn(0.06).play();
        visual.currentState = 'attack';
      } else {
        visual.attackAction.setEffectiveTimeScale(timeScale);
      }
    }
    return;
  }

  if (nextState === 'run') {
    if (visual.runAction) {
      visual.runAction.setEffectiveTimeScale(timeScale);
      if (visual.currentState !== 'run') {
        visual.idleAction?.fadeOut(0.12);
        visual.attackAction?.fadeOut(0.12);
        visual.runAction.reset().setEffectiveWeight(1).fadeIn(0.12).play();
        visual.currentState = 'run';
      }
    }
    return;
  }

  if (visual.idleAction) {
    visual.idleAction.setEffectiveTimeScale(timeScale);
    if (visual.currentState !== 'idle') {
      visual.runAction?.fadeOut(0.14);
      visual.attackAction?.fadeOut(0.14);
      visual.idleAction.reset().setEffectiveWeight(1).fadeIn(0.14).play();
      visual.currentState = 'idle';
    }
  }
}

function syncSkinnedEnemyMaterialVisuals(
  visual: SkinnedEnemyVisual | null,
  isFrosted: boolean,
  emissiveColor: THREE.Color,
  emissiveIntensity: number
): void {
  if (!visual) return;
  for (let i = 0; i < visual.materials.length; i++) {
    const mat = visual.materials[i];
    if (isFrosted) {
      mat.color.setHex(0xffffff).lerp(COLOR_FROST, 0.54);
    } else {
      mat.color.setHex(0xffffff);
    }
    mat.emissive.copy(emissiveColor);
    mat.emissiveIntensity = emissiveIntensity;
  }
}

interface SharedAssets {
  // Geometries
  runnerTorsoGeo: THREE.CapsuleGeometry;
  runnerHeadGeo: THREE.SphereGeometry;
  runnerEarGeo: THREE.ConeGeometry;
  runnerHornGeo: THREE.ConeGeometry;
  runnerEyeGeo: THREE.SphereGeometry;
  runnerLimbGeo: THREE.CapsuleGeometry;
  runnerClubGeo: THREE.CylinderGeometry;
  tankTorsoGeo: THREE.DodecahedronGeometry;
  tankShoulderGeo: THREE.DodecahedronGeometry;
  tankHeadGeo: THREE.BoxGeometry;
  tankArmGeo: THREE.BoxGeometry;
  tankLegGeo: THREE.CylinderGeometry;
  tankCoreGeo: THREE.OctahedronGeometry;
  eliteCloakGeo: THREE.ConeGeometry;
  eliteTorsoGeo: THREE.CylinderGeometry;
  eliteHeadGeo: THREE.OctahedronGeometry;
  eliteCrownSpikeGeo: THREE.ConeGeometry;
  eliteRuneGeo: THREE.OctahedronGeometry;
  eliteAuraGeo: THREE.RingGeometry;
  traitRingGeo: THREE.RingGeometry;
  hpBgGeo: THREE.PlaneGeometry;
  hpFillGeo: THREE.PlaneGeometry;
  // Shared materials
  boneMat: THREE.MeshStandardMaterial;
  amberEyeMat: THREE.MeshBasicMaterial;
  magmaCoreMat: THREE.MeshBasicMaterial;
  darkArmorMat: THREE.MeshStandardMaterial;
  clubWoodMat: THREE.MeshStandardMaterial;
  violetEyeMat: THREE.MeshBasicMaterial;
  runeShardMat: THREE.MeshBasicMaterial;
  crownGoldMat: THREE.MeshStandardMaterial;
  hpBgMat: THREE.MeshBasicMaterial;
  disposables: Array<{ dispose(): void }>;
}

function createSharedAssets(): SharedAssets {
  const runnerTorsoGeo = new THREE.CapsuleGeometry(0.38, 0.56, 4, 8);
  const runnerHeadGeo = new THREE.SphereGeometry(0.36, 10, 8);
  const runnerEarGeo = new THREE.ConeGeometry(0.11, 0.44, 5);
  const runnerHornGeo = new THREE.ConeGeometry(0.09, 0.48, 6);
  const runnerEyeGeo = new THREE.SphereGeometry(0.075, 6, 6);
  const runnerLimbGeo = new THREE.CapsuleGeometry(0.11, 0.36, 3, 6);
  const runnerClubGeo = new THREE.CylinderGeometry(0.13, 0.06, 0.85, 6);

  const tankTorsoGeo = new THREE.DodecahedronGeometry(0.95, 0);
  const tankShoulderGeo = new THREE.DodecahedronGeometry(0.46, 0);
  const tankHeadGeo = new THREE.BoxGeometry(0.66, 0.52, 0.58);
  const tankArmGeo = new THREE.BoxGeometry(0.42, 1.05, 0.42);
  const tankLegGeo = new THREE.CylinderGeometry(0.28, 0.34, 0.85, 6);
  const tankCoreGeo = new THREE.OctahedronGeometry(0.36, 0);

  const eliteCloakGeo = new THREE.ConeGeometry(0.86, 2.05, 7);
  const eliteTorsoGeo = new THREE.CylinderGeometry(0.46, 0.62, 1.15, 7);
  const eliteHeadGeo = new THREE.OctahedronGeometry(0.4, 1);
  const eliteCrownSpikeGeo = new THREE.ConeGeometry(0.08, 0.42, 5);
  const eliteRuneGeo = new THREE.OctahedronGeometry(0.18, 0);
  const eliteAuraGeo = new THREE.RingGeometry(1.05, 1.48, 24);
  eliteAuraGeo.rotateX(-Math.PI / 2);

  const traitRingGeo = new THREE.RingGeometry(0.82, 1.08, 20);
  traitRingGeo.rotateX(-Math.PI / 2);

  const hpBgGeo = new THREE.PlaneGeometry(1.5, 0.18);
  const hpFillGeo = new THREE.PlaneGeometry(1.42, 0.11);

  const boneMat = createZeldaToonMaterial({
    color: 0xf1e6cc,
    rimColor: 0xfff8e1,
    rimStrength: 0.32,
  });
  const amberEyeMat = new THREE.MeshBasicMaterial({ color: 0xffc83d });
  const magmaCoreMat = new THREE.MeshBasicMaterial({ color: 0xff621a });
  const darkArmorMat = createZeldaToonMaterial({
    color: 0x222938,
    rimColor: 0x93c5fd,
    rimStrength: 0.4,
    shadowTint: 0x1e293b,
  });
  const clubWoodMat = createZeldaToonMaterial({
    color: 0x6b4423,
    rimColor: 0xfde68a,
    rimStrength: 0.25,
  });
  const violetEyeMat = new THREE.MeshBasicMaterial({ color: 0xf0abfc });
  const runeShardMat = new THREE.MeshBasicMaterial({ color: 0xc084fc });
  const crownGoldMat = createZeldaToonMaterial({
    color: 0xf5b942,
    emissive: 0x6b3e00,
    emissiveIntensity: 0.45,
    rimColor: 0xfff3b0,
    rimStrength: 0.5,
  });
  const hpBgMat = new THREE.MeshBasicMaterial({
    color: 0x070a12,
    transparent: true,
    opacity: 0.82,
    depthTest: true,
    side: THREE.DoubleSide,
  });

  const disposables = [
    runnerTorsoGeo,
    runnerHeadGeo,
    runnerEarGeo,
    runnerHornGeo,
    runnerEyeGeo,
    runnerLimbGeo,
    runnerClubGeo,
    tankTorsoGeo,
    tankShoulderGeo,
    tankHeadGeo,
    tankArmGeo,
    tankLegGeo,
    tankCoreGeo,
    eliteCloakGeo,
    eliteTorsoGeo,
    eliteHeadGeo,
    eliteCrownSpikeGeo,
    eliteRuneGeo,
    eliteAuraGeo,
    traitRingGeo,
    hpBgGeo,
    hpFillGeo,
    boneMat,
    amberEyeMat,
    magmaCoreMat,
    darkArmorMat,
    clubWoodMat,
    violetEyeMat,
    runeShardMat,
    crownGoldMat,
    hpBgMat,
  ];

  return {
    runnerTorsoGeo,
    runnerHeadGeo,
    runnerEarGeo,
    runnerHornGeo,
    runnerEyeGeo,
    runnerLimbGeo,
    runnerClubGeo,
    tankTorsoGeo,
    tankShoulderGeo,
    tankHeadGeo,
    tankArmGeo,
    tankLegGeo,
    tankCoreGeo,
    eliteCloakGeo,
    eliteTorsoGeo,
    eliteHeadGeo,
    eliteCrownSpikeGeo,
    eliteRuneGeo,
    eliteAuraGeo,
    traitRingGeo,
    hpBgGeo,
    hpFillGeo,
    boneMat,
    amberEyeMat,
    magmaCoreMat,
    darkArmorMat,
    clubWoodMat,
    violetEyeMat,
    runeShardMat,
    crownGoldMat,
    hpBgMat,
    disposables,
  };
}

/**
 * Pooled Zelda BOTW cel-shaded 3D monster system (48 pre-allocated slots,
 * zero runtime geometry/material allocation after boot).
 */
export class RelicEnemySystem {
  public readonly poolSize = POOL_CAPACITY;
  public readonly grid: SpatialHashGrid<RelicEnemy>;

  private readonly scene: THREE.Scene;
  private readonly callbacks: RelicEnemyCallbacks;
  private readonly shared: SharedAssets;
  private readonly pool: RelicEnemy[] = [];
  private readonly activeList: RelicEnemy[] = [];
  private readonly perSlotDisposables: Array<{ dispose(): void }> = [];
  private readonly rootContainer: THREE.Group;
  private disposed = false;

  constructor(scene: THREE.Scene, callbacks: RelicEnemyCallbacks = {}) {
    this.scene = scene;
    this.callbacks = callbacks;
    this.grid = new SpatialHashGrid<RelicEnemy>(4.0);
    this.shared = createSharedAssets();

    this.rootContainer = new THREE.Group();
    this.rootContainer.name = 'RelicEnemiesRoot';
    this.scene.add(this.rootContainer);

    for (let i = 0; i < POOL_CAPACITY; i++) {
      const enemy = this.createPooledEnemy(i + 1);
      this.pool.push(enemy);
      this.rootContainer.add(enemy.root);
    }

    // Asynchronously load rigged Goblin (runner) & Golem (tank) GLBs and hot-swap into pool slots
    this.loadAndAttachEnemyGlb('runner');
    this.loadAndAttachEnemyGlb('tank');
  }

  private loadAndAttachEnemyGlb(kind: 'runner' | 'tank'): void {
    void loadEnemyGlbTemplate(kind).then((template) => {
      if (!template || this.disposed) return;
      const modelScale = ENEMY_GLB_SCALES[kind];
      for (let i = 0; i < this.pool.length; i++) {
        const enemy = this.pool[i];
        if (kind === 'runner' && !enemy.rig.runnerGlb) {
          const visual = instantiateEnemyGlbVisual(template, modelScale, this.perSlotDisposables);
          enemy.rig.runnerGlb = visual;
          enemy.rig.runnerGroup.add(visual.root);
          enemy.rig.runnerFallbackGroup.visible = false;
        } else if (kind === 'tank' && !enemy.rig.tankGlb) {
          const visual = instantiateEnemyGlbVisual(template, modelScale, this.perSlotDisposables);
          enemy.rig.tankGlb = visual;
          enemy.rig.tankGroup.add(visual.root);
          enemy.rig.tankFallbackGroup.visible = false;
        }
      }
    });
  }

  private createPooledEnemy(id: number): RelicEnemy {
    const root = new THREE.Group();
    root.visible = false;

    const bodyMat = createZeldaToonMaterial({
      color: 0xd9483b,
      rimColor: 0xffe4b5,
      rimStrength: 0.42,
      shadowTint: 0x4c3a6e,
      shadowTintStrength: 0.48,
    });
    this.perSlotDisposables.push(bodyMat);

    // 1) Runner (Goblin GLB hot-swapped over procedural fallback)
    const runnerGroup = new THREE.Group();
    const runnerFallbackGroup = new THREE.Group();
    const rTorso = new THREE.Mesh(this.shared.runnerTorsoGeo, bodyMat);
    rTorso.position.set(0, 0.92, 0.08);
    rTorso.rotation.x = 0.28;
    runnerFallbackGroup.add(rTorso);

    const rHead = new THREE.Mesh(this.shared.runnerHeadGeo, bodyMat);
    rHead.position.set(0, 1.48, 0.26);
    runnerFallbackGroup.add(rHead);

    const rEarL = new THREE.Mesh(this.shared.runnerEarGeo, bodyMat);
    rEarL.position.set(-0.34, 1.56, 0.16);
    rEarL.rotation.set(-0.2, 0, 1.15);
    const rEarR = new THREE.Mesh(this.shared.runnerEarGeo, bodyMat);
    rEarR.position.set(0.34, 1.56, 0.16);
    rEarR.rotation.set(-0.2, 0, -1.15);
    runnerFallbackGroup.add(rEarL, rEarR);

    const rHorn = new THREE.Mesh(this.shared.runnerHornGeo, this.shared.boneMat);
    rHorn.position.set(0, 1.84, 0.34);
    rHorn.rotation.x = 0.35;
    runnerFallbackGroup.add(rHorn);

    const rEyeL = new THREE.Mesh(this.shared.runnerEyeGeo, this.shared.amberEyeMat);
    rEyeL.position.set(-0.14, 1.52, 0.56);
    const rEyeR = new THREE.Mesh(this.shared.runnerEyeGeo, this.shared.amberEyeMat);
    rEyeR.position.set(0.14, 1.52, 0.56);
    runnerFallbackGroup.add(rEyeL, rEyeR);

    const runnerLeftArm = new THREE.Group();
    runnerLeftArm.position.set(-0.44, 1.16, 0.12);
    const rArmLMesh = new THREE.Mesh(this.shared.runnerLimbGeo, bodyMat);
    rArmLMesh.position.set(0, -0.22, 0.14);
    rArmLMesh.rotation.x = -0.5;
    runnerLeftArm.add(rArmLMesh);

    const runnerRightArm = new THREE.Group();
    runnerRightArm.position.set(0.44, 1.16, 0.12);
    const rArmRMesh = new THREE.Mesh(this.shared.runnerLimbGeo, bodyMat);
    rArmRMesh.position.set(0, -0.22, 0.14);
    rArmRMesh.rotation.x = -0.5;
    const rClub = new THREE.Mesh(this.shared.runnerClubGeo, this.shared.clubWoodMat);
    rClub.position.set(0.05, -0.35, 0.5);
    rClub.rotation.x = Math.PI * 0.35;
    runnerRightArm.add(rArmRMesh, rClub);
    runnerFallbackGroup.add(runnerLeftArm, runnerRightArm);

    const runnerLeftLeg = new THREE.Group();
    runnerLeftLeg.position.set(-0.22, 0.52, 0);
    const rLegLMesh = new THREE.Mesh(this.shared.runnerLimbGeo, bodyMat);
    rLegLMesh.position.y = -0.24;
    runnerLeftLeg.add(rLegLMesh);

    const runnerRightLeg = new THREE.Group();
    runnerRightLeg.position.set(0.22, 0.52, 0);
    const rLegRMesh = new THREE.Mesh(this.shared.runnerLimbGeo, bodyMat);
    rLegRMesh.position.y = -0.24;
    runnerRightLeg.add(rLegRMesh);
    runnerFallbackGroup.add(runnerLeftLeg, runnerRightLeg);
    runnerGroup.add(runnerFallbackGroup);
    root.add(runnerGroup);

    // 2) Tank (Golem GLB hot-swapped over procedural fallback)
    const tankGroup = new THREE.Group();
    const tankFallbackGroup = new THREE.Group();
    const tTorso = new THREE.Mesh(this.shared.tankTorsoGeo, bodyMat);
    tTorso.position.set(0, 1.55, 0);
    tTorso.scale.set(1.12, 1.05, 0.92);
    tankFallbackGroup.add(tTorso);

    const tShoulderL = new THREE.Mesh(this.shared.tankShoulderGeo, this.shared.darkArmorMat);
    tShoulderL.position.set(-1.02, 2.08, 0);
    const tShoulderR = new THREE.Mesh(this.shared.tankShoulderGeo, this.shared.darkArmorMat);
    tShoulderR.position.set(1.02, 2.08, 0);
    tankFallbackGroup.add(tShoulderL, tShoulderR);

    const tHead = new THREE.Mesh(this.shared.tankHeadGeo, this.shared.darkArmorMat);
    tHead.position.set(0, 2.52, 0.25);
    tankFallbackGroup.add(tHead);

    const tEyeL = new THREE.Mesh(this.shared.runnerEyeGeo, this.shared.magmaCoreMat);
    tEyeL.position.set(-0.15, 2.54, 0.56);
    const tEyeR = new THREE.Mesh(this.shared.runnerEyeGeo, this.shared.magmaCoreMat);
    tEyeR.position.set(0.15, 2.54, 0.56);
    tankFallbackGroup.add(tEyeL, tEyeR);

    const tankCore = new THREE.Mesh(this.shared.tankCoreGeo, this.shared.magmaCoreMat);
    tankCore.position.set(0, 1.62, 0.8);
    tankFallbackGroup.add(tankCore);

    const tankLeftArm = new THREE.Group();
    tankLeftArm.position.set(-1.12, 1.75, 0.08);
    const tArmL = new THREE.Mesh(this.shared.tankArmGeo, bodyMat);
    tArmL.position.set(0, -0.52, 0.12);
    tankLeftArm.add(tArmL);

    const tankRightArm = new THREE.Group();
    tankRightArm.position.set(1.12, 1.75, 0.08);
    const tArmR = new THREE.Mesh(this.shared.tankArmGeo, bodyMat);
    tArmR.position.set(0, -0.52, 0.12);
    tankRightArm.add(tArmR);
    tankFallbackGroup.add(tankLeftArm, tankRightArm);

    const tLegL = new THREE.Mesh(this.shared.tankLegGeo, this.shared.darkArmorMat);
    tLegL.position.set(-0.46, 0.44, 0);
    const tLegR = new THREE.Mesh(this.shared.tankLegGeo, this.shared.darkArmorMat);
    tLegR.position.set(0.46, 0.44, 0);
    tankFallbackGroup.add(tLegL, tLegR);
    tankGroup.add(tankFallbackGroup);
    tankGroup.visible = false;
    root.add(tankGroup);

    // 3) Elite (Crowned dark-knight caster with orbiting glowing runes & purple aura)
    const eliteGroup = new THREE.Group();
    const eCloak = new THREE.Mesh(this.shared.eliteCloakGeo, bodyMat);
    eCloak.position.set(0, 1.28, 0);
    eliteGroup.add(eCloak);

    const eTorso = new THREE.Mesh(this.shared.eliteTorsoGeo, this.shared.darkArmorMat);
    eTorso.position.set(0, 2.08, 0);
    eliteGroup.add(eTorso);

    const eHead = new THREE.Mesh(this.shared.eliteHeadGeo, bodyMat);
    eHead.position.set(0, 2.95, 0.05);
    eliteGroup.add(eHead);

    const eEyeL = new THREE.Mesh(this.shared.runnerEyeGeo, this.shared.violetEyeMat);
    eEyeL.position.set(-0.14, 2.98, 0.36);
    const eEyeR = new THREE.Mesh(this.shared.runnerEyeGeo, this.shared.violetEyeMat);
    eEyeR.position.set(0.14, 2.98, 0.36);
    eliteGroup.add(eEyeL, eEyeR);

    for (let s = 0; s < 5; s++) {
      const ang = (s / 5) * Math.PI * 2;
      const spike = new THREE.Mesh(this.shared.eliteCrownSpikeGeo, this.shared.crownGoldMat);
      spike.position.set(Math.cos(ang) * 0.24, 3.42, Math.sin(ang) * 0.24 + 0.04);
      spike.rotation.z = -Math.cos(ang) * 0.22;
      spike.rotation.x = Math.sin(ang) * 0.22;
      eliteGroup.add(spike);
    }

    const eliteRuneOrbit = new THREE.Group();
    eliteRuneOrbit.position.set(0, 2.25, 0);
    for (let r = 0; r < 3; r++) {
      const ang = (r / 3) * Math.PI * 2;
      const shard = new THREE.Mesh(this.shared.eliteRuneGeo, this.shared.runeShardMat);
      shard.position.set(Math.cos(ang) * 1.18, Math.sin(r * 2) * 0.16, Math.sin(ang) * 1.18);
      eliteRuneOrbit.add(shard);
    }
    eliteGroup.add(eliteRuneOrbit);

    const eliteAuraMat = new THREE.MeshBasicMaterial({
      color: 0xa855f7,
      transparent: true,
      opacity: 0.52,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.perSlotDisposables.push(eliteAuraMat);
    const eliteAuraRing = new THREE.Mesh(this.shared.eliteAuraGeo, eliteAuraMat);
    eliteAuraRing.position.y = 0.08;
    eliteGroup.add(eliteAuraRing);
    eliteGroup.visible = false;
    root.add(eliteGroup);

    // Trait ground indicator ring
    const traitMat = new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.perSlotDisposables.push(traitMat);
    const traitRing = new THREE.Mesh(this.shared.traitRingGeo, traitMat);
    traitRing.position.y = 0.06;
    traitRing.visible = false;
    root.add(traitRing);

    // Floating 3D HP bar (only visible when damaged)
    const hpBarGroup = new THREE.Group();
    hpBarGroup.position.set(0, 2.4, 0);
    hpBarGroup.visible = false;

    const hpBg = new THREE.Mesh(this.shared.hpBgGeo, this.shared.hpBgMat);
    hpBarGroup.add(hpBg);

    const hpBarFillMat = new THREE.MeshBasicMaterial({
      color: 0x4ade80,
      side: THREE.DoubleSide,
    });
    this.perSlotDisposables.push(hpBarFillMat);
    const hpBarFill = new THREE.Mesh(this.shared.hpFillGeo, hpBarFillMat);
    hpBarFill.position.z = 0.015;
    hpBarGroup.add(hpBarFill);
    root.add(hpBarGroup);

    return {
      id,
      archetype: 'runner',
      traits: [],
      isAlive: false,
      isDying: false,
      deathTimer: 0,
      hp: 100,
      maxHp: 100,
      moveSpeed: 6,
      attackDamage: 12,
      attackRange: 2.2,
      attackCooldown: 1.1,
      attackTimer: 0,
      aggroRange: 15,
      radius: 0.95,
      scoreValue: 100,
      coinReward: 10,
      slowFactor: 1,
      slowTimer: 0,
      hitFlashTimer: 0,
      lungeTimer: 0,
      animPhase: Math.random() * Math.PI * 2,
      position: root.position,
      knockbackVel: new THREE.Vector3(),
      facingYaw: 0,
      laneIndex: -1,
      waypointIndex: 0,
      root,
      bodyMat,
      baseColor: new THREE.Color(0xd9483b),
      rig: {
        runnerGroup,
        runnerFallbackGroup,
        runnerLeftArm,
        runnerRightArm,
        runnerLeftLeg,
        runnerRightLeg,
        runnerGlb: null,
        tankGroup,
        tankFallbackGroup,
        tankLeftArm,
        tankRightArm,
        tankCore,
        tankGlb: null,
        eliteGroup,
        eliteRuneOrbit,
        eliteAuraRing,
        traitRing,
        hpBarGroup,
        hpBarFill,
        hpBarFillMat,
      },
    };
  }

  public getAliveCount(): number {
    let count = 0;
    for (let i = 0; i < this.activeList.length; i++) {
      if (this.activeList[i].isAlive) count++;
    }
    return count;
  }

  public getActiveEnemies(): readonly RelicEnemy[] {
    return this.activeList;
  }

  public spawn(
    archetype: EnemyArchetype,
    x: number,
    y: number,
    z: number,
    wave: number,
    traits: EnemyTrait[] = [],
    laneIndex = -1
  ): RelicEnemy | null {
    let slot: RelicEnemy | null = null;
    for (let i = 0; i < this.pool.length; i++) {
      const candidate = this.pool[i];
      if (!candidate.isAlive && !candidate.isDying) {
        slot = candidate;
        break;
      }
    }
    if (!slot) return null;

    const cfg = ENEMY_ARCHETYPES[archetype];
    const waveHpScale = 1 + (wave - 1) * 0.19 + Math.pow(Math.max(0, wave - 1), 1.25) * 0.035;
    const waveSpeedScale = Math.min(1.55, 1 + (wave - 1) * 0.035);
    const waveDmgScale = 1 + (wave - 1) * 0.11;

    slot.archetype = archetype;
    slot.traits.length = 0;
    for (let i = 0; i < traits.length; i++) {
      slot.traits.push(traits[i]);
    }

    const hasHaste = slot.traits.includes('haste');
    const hasArmored = slot.traits.includes('armored');
    const hasVolatile = slot.traits.includes('volatile');
    const hasSiphon = slot.traits.includes('siphon');

    slot.maxHp = Math.round(cfg.baseHp * waveHpScale * (hasArmored ? 1.45 : 1));
    slot.hp = slot.maxHp;
    slot.moveSpeed = cfg.baseSpeed * waveSpeedScale * (hasHaste ? 1.32 : 1);
    slot.attackDamage = Math.round(cfg.baseDamage * waveDmgScale);
    slot.attackRange = cfg.attackRange;
    slot.attackCooldown = cfg.attackCooldown * (hasHaste ? 0.85 : 1);
    slot.attackTimer = 0.25;
    slot.aggroRange = cfg.aggroRange;
    slot.radius = cfg.hitRadius;
    slot.scoreValue = Math.round(cfg.scoreValue * (1 + slot.traits.length * 0.25));
    slot.coinReward = Math.round(cfg.coinReward * (1 + slot.traits.length * 0.3));

    slot.isAlive = true;
    slot.isDying = false;
    slot.deathTimer = 0;
    slot.slowFactor = 1;
    slot.slowTimer = 0;
    slot.hitFlashTimer = 0;
    slot.lungeTimer = 0;
    slot.animPhase = Math.random() * Math.PI * 2;
    slot.knockbackVel.set(0, 0, 0);
    slot.position.set(x, y, z);
    slot.laneIndex = laneIndex;
    slot.waypointIndex = laneIndex >= 0 ? 1 : 0;
    slot.root.scale.setScalar(1);
    slot.root.visible = true;

    slot.baseColor.setHex(cfg.baseColor);
    if (hasVolatile) {
      slot.baseColor.lerp(COLOR_VOLATILE, 0.35);
    } else if (hasArmored) {
      slot.baseColor.lerp(COLOR_ARMORED, 0.28);
    }
    slot.bodyMat.color.copy(slot.baseColor);
    slot.bodyMat.emissive.copy(COLOR_BLACK);
    slot.bodyMat.emissiveIntensity = 0;

    slot.rig.runnerGroup.visible = archetype === 'runner';
    slot.rig.tankGroup.visible = archetype === 'tank';
    slot.rig.eliteGroup.visible = archetype === 'elite';
    syncSkinnedEnemyMaterialVisuals(slot.rig.runnerGlb, false, COLOR_BLACK, 0);
    syncSkinnedEnemyMaterialVisuals(slot.rig.tankGlb, false, COLOR_BLACK, 0);
    if (archetype === 'runner' && slot.rig.runnerGlb) {
      setSkinnedEnemyAnimState(slot.rig.runnerGlb, 'run', 1.15);
    } else if (archetype === 'tank' && slot.rig.tankGlb) {
      setSkinnedEnemyAnimState(slot.rig.tankGlb, 'run', 1.0);
    }

    slot.rig.hpBarGroup.position.set(0, cfg.hpBarHeight, 0);
    slot.rig.hpBarGroup.visible = false;
    slot.rig.hpBarFill.scale.x = 1;
    slot.rig.hpBarFill.position.x = 0;
    slot.rig.hpBarFillMat.color.copy(COLOR_HP_HIGH);

    // Trait ground ring visual
    const traitRing = slot.rig.traitRing;
    const traitMat = traitRing.material as THREE.MeshBasicMaterial;
    if (slot.traits.length > 0) {
      traitRing.visible = true;
      const ringScale = archetype === 'tank' ? 1.45 : archetype === 'elite' ? 1.35 : 0.95;
      traitRing.scale.setScalar(ringScale);
      if (hasVolatile) traitMat.color.copy(COLOR_VOLATILE);
      else if (hasSiphon) traitMat.color.copy(COLOR_SIPHON);
      else if (hasHaste) traitMat.color.copy(COLOR_HASTE);
      else traitMat.color.copy(COLOR_ARMORED);
    } else {
      traitRing.visible = false;
    }

    if (!this.activeList.includes(slot)) {
      this.activeList.push(slot);
    }
    return slot;
  }

  public damageEnemy(
    enemy: RelicEnemy,
    rawDamage: number,
    opts: DamageEnemyOptions = {}
  ): EnemyDamageResult {
    if (!enemy.isAlive) {
      return { applied: 0, killed: false, isCrit: false, remainingHp: 0 };
    }

    let dmg = Math.max(0, rawDamage);
    if (enemy.traits.includes('armored')) {
      dmg *= 0.78;
    }
    const applied = Math.max(1, Math.round(dmg));
    enemy.hp = Math.max(0, enemy.hp - applied);
    enemy.hitFlashTimer = HIT_FLASH_DURATION;

    // Update floating 3D HP bar
    const ratio = enemy.maxHp > 0 ? enemy.hp / enemy.maxHp : 0;
    enemy.rig.hpBarGroup.visible = enemy.hp > 0 && ratio < 0.999;
    enemy.rig.hpBarFill.scale.x = Math.max(0.001, ratio);
    enemy.rig.hpBarFill.position.x = -(1 - ratio) * 0.71;
    if (ratio > 0.55) {
      enemy.rig.hpBarFillMat.color.copy(COLOR_HP_HIGH);
    } else if (ratio > 0.25) {
      enemy.rig.hpBarFillMat.color.copy(COLOR_HP_MID);
    } else {
      enemy.rig.hpBarFillMat.color.copy(COLOR_HP_LOW);
    }

    if (enemy.hp <= 0) {
      enemy.isAlive = false;
      enemy.isDying = true;
      enemy.deathTimer = DEATH_DURATION;
      enemy.rig.hpBarGroup.visible = false;
      enemy.rig.traitRing.visible = false;

      if (enemy.traits.includes('volatile')) {
        this.callbacks.onVolatileExplode?.(
          enemy,
          VOLATILE_RADIUS,
          Math.round(enemy.attackDamage * 1.45)
        );
      }
      this.callbacks.onEnemyDeath?.(enemy);
      return {
        applied,
        killed: true,
        isCrit: Boolean(opts.isCrit),
        remainingHp: 0,
      };
    }

    return {
      applied,
      killed: false,
      isCrit: Boolean(opts.isCrit),
      remainingHp: enemy.hp,
    };
  }

  public applySlow(enemy: RelicEnemy, factor: number, duration: number): void {
    if (!enemy.isAlive) return;
    const clampedFactor = Math.max(0.18, Math.min(1, factor));
    if (clampedFactor < enemy.slowFactor || enemy.slowTimer <= 0) {
      enemy.slowFactor = clampedFactor;
    }
    enemy.slowTimer = Math.max(enemy.slowTimer, duration);
  }

  public applyPullOrKnockback(
    enemy: RelicEnemy,
    originX: number,
    originZ: number,
    pullStrength = 0,
    knockback = 0
  ): void {
    if (!enemy.isAlive) return;
    const dx = originX - enemy.position.x;
    const dz = originZ - enemy.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.05) return;

    const inv = 1 / dist;
    const massResist = enemy.archetype === 'tank' ? 0.45 : enemy.archetype === 'elite' ? 0.55 : 1.0;

    if (pullStrength !== 0) {
      // Positive pullStrength pulls toward origin; negative pushes away.
      const clampedPull = Math.max(-24, Math.min(24, pullStrength)) * massResist;
      enemy.knockbackVel.x += dx * inv * clampedPull;
      enemy.knockbackVel.z += dz * inv * clampedPull;
    }
    if (knockback > 0) {
      const kb = Math.min(26, knockback) * massResist;
      enemy.knockbackVel.x -= dx * inv * kb;
      enemy.knockbackVel.z -= dz * inv * kb;
    }

    const speed = Math.hypot(enemy.knockbackVel.x, enemy.knockbackVel.z);
    if (speed > 22) {
      const clampScale = 22 / speed;
      enemy.knockbackVel.x *= clampScale;
      enemy.knockbackVel.z *= clampScale;
    }
  }

  public update(
    dt: number,
    elapsed: number,
    playerPos: THREE.Vector3,
    playerAlive: boolean,
    relicPos: THREE.Vector3,
    getGroundY: (x: number, z: number) => number,
    cameraPos?: THREE.Vector3,
    playerAttackRangeMargin = 0
  ): void {
    const clampedDt = Math.min(dt, 0.08);
    this.grid.rebuild(this.activeList);

    const lookTarget = cameraPos ?? playerPos;

    for (let i = this.activeList.length - 1; i >= 0; i--) {
      const enemy = this.activeList[i];

      if (enemy.isDying) {
        enemy.deathTimer -= clampedDt;
        const progress = Math.max(0, enemy.deathTimer / DEATH_DURATION);
        enemy.root.scale.setScalar(Math.max(0.01, progress));
        enemy.root.rotation.y += clampedDt * 8;
        enemy.bodyMat.emissive.copy(COLOR_WHITE);
        enemy.bodyMat.emissiveIntensity = progress * 1.4;
        const activeGlb = enemy.archetype === 'runner' ? enemy.rig.runnerGlb : enemy.archetype === 'tank' ? enemy.rig.tankGlb : null;
        syncSkinnedEnemyMaterialVisuals(activeGlb, false, COLOR_WHITE, progress * 1.4);
        if (enemy.deathTimer <= 0) {
          enemy.isDying = false;
          enemy.root.visible = false;
          this.activeList.splice(i, 1);
        }
        continue;
      }

      if (!enemy.isAlive) {
        enemy.root.visible = false;
        this.activeList.splice(i, 1);
        continue;
      }

      // Status timers
      if (enemy.slowTimer > 0) {
        enemy.slowTimer = Math.max(0, enemy.slowTimer - clampedDt);
        if (enemy.slowTimer === 0) enemy.slowFactor = 1;
      }
      if (enemy.hitFlashTimer > 0) {
        enemy.hitFlashTimer = Math.max(0, enemy.hitFlashTimer - clampedDt);
      }
      if (enemy.attackTimer > 0) {
        enemy.attackTimer = Math.max(0, enemy.attackTimer - clampedDt);
      }
      if (enemy.lungeTimer > 0) {
        enemy.lungeTimer = Math.max(0, enemy.lungeTimer - clampedDt);
      }

      // Visual tint: hit flash + frost slow + volatile pulse
      if (enemy.slowTimer > 0) {
        enemy.bodyMat.color.copy(enemy.baseColor).lerp(COLOR_FROST, 0.56);
      } else {
        enemy.bodyMat.color.copy(enemy.baseColor);
      }

      if (enemy.hitFlashTimer > 0) {
        const flashAmt = enemy.hitFlashTimer / HIT_FLASH_DURATION;
        enemy.bodyMat.emissive.copy(COLOR_WHITE);
        enemy.bodyMat.emissiveIntensity = flashAmt * 1.35;
      } else if (enemy.slowTimer > 0) {
        enemy.bodyMat.emissive.copy(COLOR_FROST);
        enemy.bodyMat.emissiveIntensity = 0.25;
      } else if (enemy.traits.includes('volatile')) {
        enemy.bodyMat.emissive.copy(COLOR_VOLATILE);
        enemy.bodyMat.emissiveIntensity = 0.25 + 0.25 * Math.sin(elapsed * 9 + enemy.id);
      } else {
        enemy.bodyMat.emissive.copy(COLOR_BLACK);
        enemy.bodyMat.emissiveIntensity = 0;
      }
      const activeGlbForMat =
        enemy.archetype === 'runner' ? enemy.rig.runnerGlb : enemy.archetype === 'tank' ? enemy.rig.tankGlb : null;
      syncSkinnedEnemyMaterialVisuals(
        activeGlbForMat,
        enemy.slowTimer > 0,
        enemy.bodyMat.emissive,
        enemy.bodyMat.emissiveIntensity
      );

      // Target AI: prioritize living player within aggro range, else follow temple bridge lane waypoints to Relic
      const dPlayerX = playerPos.x - enemy.position.x;
      const dPlayerZ = playerPos.z - enemy.position.z;
      const distPlayerSq = dPlayerX * dPlayerX + dPlayerZ * dPlayerZ;
      const targetingPlayer = playerAlive && distPlayerSq <= enemy.aggroRange * enemy.aggroRange;

      let targetX = targetingPlayer ? playerPos.x : relicPos.x;
      let targetZ = targetingPlayer ? playerPos.z : relicPos.z;
      let followingWaypoint = false;
      if (!targetingPlayer && enemy.laneIndex >= 0 && enemy.laneIndex < RELIC_ARENA_LANES.length) {
        const lane = RELIC_ARENA_LANES[enemy.laneIndex];
        while (enemy.waypointIndex < lane.length - 1) {
          const wp = lane[enemy.waypointIndex];
          const wdx = relicPos.x + wp[0] - enemy.position.x;
          const wdz = relicPos.z + wp[1] - enemy.position.z;
          if (wdx * wdx + wdz * wdz < 6.25) {
            enemy.waypointIndex += 1;
          } else {
            break;
          }
        }
        if (enemy.waypointIndex < lane.length - 1) {
          const wp = lane[enemy.waypointIndex];
          targetX = relicPos.x + wp[0];
          targetZ = relicPos.z + wp[1];
          followingWaypoint = true;
        }
      }

      const toX = targetX - enemy.position.x;
      const toZ = targetZ - enemy.position.z;
      const distToTarget = Math.hypot(toX, toZ);
      const stopRange = followingWaypoint
        ? 0.4
        : targetingPlayer
          ? Math.max(0, enemy.attackRange - playerAttackRangeMargin)
          : enemy.attackRange + 1.85;

      let moveX = 0;
      let moveZ = 0;
      const effSpeed = enemy.moveSpeed * enemy.slowFactor;

      if (distToTarget > stopRange && distToTarget > 0.05) {
        const inv = 1 / distToTarget;
        moveX = toX * inv * effSpeed;
        moveZ = toZ * inv * effSpeed;
      } else if (enemy.attackTimer <= 0) {
        // Execute melee/cast strike
        enemy.attackTimer = enemy.attackCooldown;
        enemy.lungeTimer = enemy.archetype === 'tank' ? 0.65 : 0.52;
        if (targetingPlayer) {
          this.callbacks.onAttackPlayer?.(enemy.attackDamage, enemy);
        } else {
          this.callbacks.onAttackRelic?.(enemy.attackDamage, enemy);
        }
        if (enemy.traits.includes('siphon') && enemy.hp < enemy.maxHp) {
          enemy.hp = Math.min(enemy.maxHp, enemy.hp + Math.round(enemy.maxHp * 0.06));
        }
      }

      // Soft neighbor separation via spatial hash
      this.grid.queryRadius(enemy.position, enemy.radius * 2.1, _sepNeighbors);
      let sepX = 0;
      let sepZ = 0;
      for (let n = 0; n < _sepNeighbors.length; n++) {
        const other = _sepNeighbors[n];
        if (other === enemy || !other.isAlive) continue;
        const ox = enemy.position.x - other.position.x;
        const oz = enemy.position.z - other.position.z;
        const dSq = ox * ox + oz * oz;
        const minSep = enemy.radius + other.radius;
        if (dSq > 1e-4 && dSq < minSep * minSep) {
          const d = Math.sqrt(dSq);
          const push = ((minSep - d) / minSep) * 4.5;
          sepX += (ox / d) * push;
          sepZ += (oz / d) * push;
        }
      }

      // Integrate velocity + knockback/singularity pull
      const prevDx = enemy.position.x - relicPos.x;
      const prevDz = enemy.position.z - relicPos.z;
      enemy.position.x += (moveX + sepX + enemy.knockbackVel.x) * clampedDt;
      enemy.position.z += (moveZ + sepZ + enemy.knockbackVel.z) * clampedDt;

      // Keep lane-bound temple enemies safely on stone bridges/plaza (prevent chasm fall)
      if (enemy.laneIndex >= 0) {
        const candDx = enemy.position.x - relicPos.x;
        const candDz = enemy.position.z - relicPos.z;
        if (!isRelicArenaWalkable(candDx, candDz)) {
          const clamped = { dx: candDx, dz: candDz };
          clampToRelicArenaWalkable(candDx, candDz, prevDx, prevDz, clamped);
          enemy.position.x = relicPos.x + clamped.dx;
          enemy.position.z = relicPos.z + clamped.dz;
        }
      }

      // Keep enemies outside the solid Relic plinth core
      const fromRelicX = enemy.position.x - relicPos.x;
      const fromRelicZ = enemy.position.z - relicPos.z;
      const relicDist = Math.hypot(fromRelicX, fromRelicZ);
      const minRelicDist = 1.9 + enemy.radius;
      if (relicDist > 0.001 && relicDist < minRelicDist) {
        const pushOut = minRelicDist / relicDist;
        enemy.position.x = relicPos.x + fromRelicX * pushOut;
        enemy.position.z = relicPos.z + fromRelicZ * pushOut;
      }

      const damp = Math.exp(-7.5 * clampedDt);
      enemy.knockbackVel.x *= damp;
      enemy.knockbackVel.z *= damp;

      // Ground snap
      const groundY = getGroundY(enemy.position.x, enemy.position.z);
      enemy.position.y = groundY;

      // Smooth facing yaw
      if (distToTarget > 0.1) {
        const desiredYaw = Math.atan2(toX, toZ);
        let diff = desiredYaw - enemy.facingYaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        enemy.facingYaw += diff * Math.min(1, clampedDt * 10);
        enemy.root.rotation.y = enemy.facingYaw;
      }

      // Skeletal GLB animations (or procedural fallback before GLB loads)
      const strideRate = enemy.archetype === 'runner' ? 11.5 : enemy.archetype === 'tank' ? 5.2 : 3.8;
      const isMoving = distToTarget > stopRange;
      enemy.animPhase += clampedDt * strideRate * enemy.slowFactor * (isMoving ? 1 : 0.35);
      const swing = Math.sin(enemy.animPhase);
      const lungeDur = enemy.archetype === 'tank' ? 0.65 : 0.52;
      const lunge = enemy.lungeTimer > 0 ? Math.sin((enemy.lungeTimer / lungeDur) * Math.PI) : 0;

      if (enemy.archetype === 'runner') {
        if (enemy.rig.runnerGlb) {
          const speedScale = Math.max(0.55, (effSpeed / ENEMY_ARCHETYPES.runner.baseSpeed) * 1.25);
          if (enemy.lungeTimer > 0) {
            setSkinnedEnemyAnimState(enemy.rig.runnerGlb, 'attack', 1.45 * enemy.slowFactor);
          } else if (isMoving) {
            setSkinnedEnemyAnimState(enemy.rig.runnerGlb, 'run', speedScale);
          } else {
            setSkinnedEnemyAnimState(enemy.rig.runnerGlb, 'idle', 1.0);
          }
          enemy.rig.runnerGlb.mixer.update(clampedDt);
          enemy.rig.runnerGroup.position.y = 0;
        } else {
          enemy.rig.runnerLeftLeg.rotation.x = swing * 0.72;
          enemy.rig.runnerRightLeg.rotation.x = -swing * 0.72;
          enemy.rig.runnerLeftArm.rotation.x = -swing * 0.65 - lunge * 1.1;
          enemy.rig.runnerRightArm.rotation.x = swing * 0.65 - lunge * 1.45;
          enemy.rig.runnerGroup.position.y = Math.abs(swing) * 0.14;
        }
      } else if (enemy.archetype === 'tank') {
        if (enemy.rig.tankGlb) {
          const speedScale = Math.max(0.55, (effSpeed / ENEMY_ARCHETYPES.tank.baseSpeed) * 1.1);
          if (enemy.lungeTimer > 0) {
            setSkinnedEnemyAnimState(enemy.rig.tankGlb, 'attack', 1.4 * enemy.slowFactor);
          } else if (isMoving) {
            setSkinnedEnemyAnimState(enemy.rig.tankGlb, 'run', speedScale);
          } else {
            setSkinnedEnemyAnimState(enemy.rig.tankGlb, 'idle', 1.0);
          }
          enemy.rig.tankGlb.mixer.update(clampedDt);
          enemy.rig.tankGroup.position.y = 0;
        } else {
          enemy.rig.tankLeftArm.rotation.x = -swing * 0.45 - lunge * 1.15;
          enemy.rig.tankRightArm.rotation.x = swing * 0.45 - lunge * 1.15;
          enemy.rig.tankGroup.position.y = Math.abs(swing) * 0.08;
          enemy.rig.tankCore.rotation.y = elapsed * 2.4 + enemy.id;
          enemy.rig.tankCore.scale.setScalar(0.95 + Math.sin(elapsed * 6 + enemy.id) * 0.14);
        }
      } else {
        enemy.rig.eliteGroup.position.y = 0.24 + Math.sin(elapsed * 3.1 + enemy.id) * 0.16 + lunge * 0.25;
        enemy.rig.eliteRuneOrbit.rotation.y = elapsed * 2.2 + enemy.id;
        enemy.rig.eliteAuraRing.rotation.z = elapsed * 1.2;
      }

      if (enemy.rig.traitRing.visible) {
        enemy.rig.traitRing.rotation.z = -elapsed * 1.6;
      }

      // Billboard HP bar toward camera
      if (enemy.rig.hpBarGroup.visible) {
        _tmpVec.set(lookTarget.x, enemy.position.y + enemy.rig.hpBarGroup.position.y, lookTarget.z);
        enemy.rig.hpBarGroup.lookAt(_tmpVec);
      }
    }
  }

  public getEnemyById(id: number): RelicEnemy | undefined {
    if (id >= 0 && id < this.pool.length) {
      const e = this.pool[id];
      if (e && e.id === id) return e;
    }
    return this.pool.find((e) => e.id === id);
  }

  public exportSyncTuples(
    anchorX: number,
    anchorZ: number
  ): Array<[number, number, number, number, number, number, number]> {
    const out: Array<[number, number, number, number, number, number, number]> = [];
    for (let i = 0; i < this.activeList.length; i++) {
      const e = this.activeList[i];
      if (!e.isAlive) continue;
      const archIdx = e.archetype === 'tank' ? 1 : e.archetype === 'elite' ? 2 : 0;
      let mask = 0;
      if (e.traits.includes('haste')) mask |= 1;
      if (e.traits.includes('armored')) mask |= 2;
      if (e.traits.includes('volatile')) mask |= 4;
      if (e.traits.includes('siphon')) mask |= 8;
      out.push([
        e.id,
        archIdx,
        Math.round((e.position.x - anchorX) * 20) / 20,
        Math.round((e.position.z - anchorZ) * 20) / 20,
        Math.ceil(e.hp),
        Math.ceil(e.maxHp),
        mask,
      ]);
    }
    return out;
  }

  public syncFromHostSnapshot(
    tuples: readonly [number, number, number, number, number, number, number][],
    anchorX: number,
    anchorZ: number,
    wave: number,
    getGroundY: (x: number, z: number) => number
  ): void {
    const seen = new Set<number>();
    const archList: EnemyArchetype[] = ['runner', 'tank', 'elite'];

    for (let i = 0; i < tuples.length; i++) {
      const [id, archIdx, relX, relZ, hp, maxHp, mask] = tuples[i];
      if (id < 0 || id >= this.pool.length) continue;
      seen.add(id);

      const slot = this.pool[id];
      const wx = anchorX + relX;
      const wz = anchorZ + relZ;
      const wy = getGroundY(wx, wz);
      const archetype = archList[archIdx] ?? 'runner';

      if (!slot.isAlive) {
        const traits: EnemyTrait[] = [];
        if (mask & 1) traits.push('haste');
        if (mask & 2) traits.push('armored');
        if (mask & 4) traits.push('volatile');
        if (mask & 8) traits.push('siphon');
        // Activate exact pool slot matching host id
        const cfg = ENEMY_ARCHETYPES[archetype];
        slot.archetype = archetype;
        slot.traits = traits;
        slot.maxHp = Math.max(1, maxHp);
        slot.hp = Math.max(1, hp);
        slot.moveSpeed = cfg.baseSpeed * (1 + Math.min(0.4, (wave - 1) * 0.03));
        slot.radius = cfg.hitRadius;
        slot.scoreValue = cfg.scoreValue;
        slot.coinReward = cfg.coinReward;
        slot.isAlive = true;
        slot.isDying = false;
        slot.deathTimer = 0;
        slot.slowFactor = 1;
        slot.slowTimer = 0;
        slot.hitFlashTimer = 0;
        slot.position.set(wx, wy, wz);
        slot.root.scale.setScalar(1);
        slot.root.visible = true;
        slot.baseColor.setHex(cfg.baseColor);
        slot.bodyMat.color.copy(slot.baseColor);
        slot.bodyMat.emissive.copy(COLOR_BLACK);
        slot.bodyMat.emissiveIntensity = 0;
        slot.rig.runnerGroup.visible = archetype === 'runner';
        slot.rig.tankGroup.visible = archetype === 'tank';
        slot.rig.eliteGroup.visible = archetype === 'elite';
        slot.rig.hpBarGroup.position.set(0, cfg.hpBarHeight, 0);
        slot.rig.traitRing.visible = traits.length > 0;
        if (!this.activeList.includes(slot)) this.activeList.push(slot);
      } else {
        // Smooth glide toward authoritative host position
        const dx = wx - slot.position.x;
        const dz = wz - slot.position.z;
        if (dx * dx + dz * dz > 0.04) {
          slot.facingYaw = Math.atan2(dx, dz);
          slot.root.rotation.y = slot.facingYaw;
        }
        slot.position.x += dx * 0.42;
        slot.position.z += dz * 0.42;
        slot.position.y = wy;
        if (hp < slot.hp) {
          slot.hitFlashTimer = HIT_FLASH_DURATION;
        }
        slot.hp = Math.max(0, hp);
        slot.maxHp = Math.max(1, maxHp);
      }

      const ratio = slot.maxHp > 0 ? slot.hp / slot.maxHp : 0;
      slot.rig.hpBarGroup.visible = slot.hp > 0 && ratio < 0.999;
      slot.rig.hpBarFill.scale.x = Math.max(0.001, ratio);
      slot.rig.hpBarFill.position.x = -(1 - ratio) * 0.71;
      slot.rig.hpBarFillMat.color.copy(
        ratio > 0.55 ? COLOR_HP_HIGH : ratio > 0.25 ? COLOR_HP_MID : COLOR_HP_LOW
      );
    }

    // Trigger clean death dissolve for any enemies removed on host
    for (let i = 0; i < this.activeList.length; i++) {
      const e = this.activeList[i];
      if (e.isAlive && !seen.has(e.id)) {
        e.isAlive = false;
        e.isDying = true;
        e.deathTimer = DEATH_DURATION;
        e.rig.hpBarGroup.visible = false;
        e.rig.traitRing.visible = false;
        this.callbacks.onEnemyDeath?.(e);
      }
    }

    this.grid.rebuild(this.activeList);
  }

  public updateClientVisuals(
    dt: number,
    elapsed: number,
    cameraPos?: THREE.Vector3
  ): void {
    const clampedDt = Math.min(dt, 0.08);
    const lookTarget = cameraPos ?? _tmpVec.set(0, 4, 8);
    for (let i = this.activeList.length - 1; i >= 0; i--) {
      const enemy = this.activeList[i];
      if (enemy.isDying) {
        enemy.deathTimer -= clampedDt;
        const p = Math.max(0, enemy.deathTimer / DEATH_DURATION);
        enemy.root.scale.setScalar(Math.max(0.01, p));
        enemy.root.rotation.y += clampedDt * 8;
        if (enemy.deathTimer <= 0) {
          enemy.isDying = false;
          enemy.root.visible = false;
          this.activeList.splice(i, 1);
        }
        continue;
      }
      if (!enemy.isAlive) continue;

      if (enemy.hitFlashTimer > 0) {
        enemy.hitFlashTimer = Math.max(0, enemy.hitFlashTimer - clampedDt);
        const f = enemy.hitFlashTimer / HIT_FLASH_DURATION;
        enemy.bodyMat.emissive.copy(COLOR_WHITE);
        enemy.bodyMat.emissiveIntensity = f * 0.85;
      } else {
        enemy.bodyMat.emissive.copy(COLOR_BLACK);
        enemy.bodyMat.emissiveIntensity = 0;
      }
      const clientGlb =
        enemy.archetype === 'runner' ? enemy.rig.runnerGlb : enemy.archetype === 'tank' ? enemy.rig.tankGlb : null;
      syncSkinnedEnemyMaterialVisuals(clientGlb, false, enemy.bodyMat.emissive, enemy.bodyMat.emissiveIntensity);

      const strideRate = enemy.archetype === 'runner' ? 11 : enemy.archetype === 'tank' ? 5 : 3.6;
      enemy.animPhase += clampedDt * strideRate;
      const swing = Math.sin(enemy.animPhase);
      if (enemy.archetype === 'runner') {
        if (enemy.rig.runnerGlb) {
          setSkinnedEnemyAnimState(enemy.rig.runnerGlb, 'run', 1.2);
          enemy.rig.runnerGlb.mixer.update(clampedDt);
          enemy.rig.runnerGroup.position.y = 0;
        } else {
          enemy.rig.runnerLeftLeg.rotation.x = swing * 0.72;
          enemy.rig.runnerRightLeg.rotation.x = -swing * 0.72;
          enemy.rig.runnerLeftArm.rotation.x = -swing * 0.65;
          enemy.rig.runnerRightArm.rotation.x = swing * 0.65;
          enemy.rig.runnerGroup.position.y = Math.abs(swing) * 0.14;
        }
      } else if (enemy.archetype === 'tank') {
        if (enemy.rig.tankGlb) {
          setSkinnedEnemyAnimState(enemy.rig.tankGlb, 'run', 1.0);
          enemy.rig.tankGlb.mixer.update(clampedDt);
          enemy.rig.tankGroup.position.y = 0;
        } else {
          enemy.rig.tankLeftArm.rotation.x = -swing * 0.45;
          enemy.rig.tankRightArm.rotation.x = swing * 0.45;
          enemy.rig.tankCore.rotation.y = elapsed * 2.4 + enemy.id;
        }
      } else {
        enemy.rig.eliteGroup.position.y = 0.24 + Math.sin(elapsed * 3.1 + enemy.id) * 0.16;
        enemy.rig.eliteRuneOrbit.rotation.y = elapsed * 2.2 + enemy.id;
        enemy.rig.eliteAuraRing.rotation.z = elapsed * 1.2;
      }
      if (enemy.rig.hpBarGroup.visible) {
        _tmpVec.set(lookTarget.x, enemy.position.y + enemy.rig.hpBarGroup.position.y, lookTarget.z);
        enemy.rig.hpBarGroup.lookAt(_tmpVec);
      }
    }
    this.grid.rebuild(this.activeList);
  }

  public clearAll(): void {
    for (let i = 0; i < this.pool.length; i++) {
      const enemy = this.pool[i];
      enemy.isAlive = false;
      enemy.isDying = false;
      enemy.deathTimer = 0;
      enemy.root.visible = false;
      enemy.rig.hpBarGroup.visible = false;
      enemy.rig.traitRing.visible = false;
      enemy.knockbackVel.set(0, 0, 0);
    }
    this.activeList.length = 0;
    this.grid.clear();
  }

  public dispose(): void {
    this.disposed = true;
    this.clearAll();
    for (let i = 0; i < this.pool.length; i++) {
      this.pool[i].rig.runnerGlb?.mixer.stopAllAction();
      this.pool[i].rig.tankGlb?.mixer.stopAllAction();
    }
    this.rootContainer.parent?.remove(this.rootContainer);
    for (let i = 0; i < this.perSlotDisposables.length; i++) {
      this.perSlotDisposables[i].dispose();
    }
    this.perSlotDisposables.length = 0;
    for (let i = 0; i < this.shared.disposables.length; i++) {
      this.shared.disposables[i].dispose();
    }
    this.shared.disposables.length = 0;
  }
}
