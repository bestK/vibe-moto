import * as THREE from 'three';
import { AVATAR_COUNT } from './PixelAvatars';
import {
  RoadFrame,
  getBiomeAt,
  openWorldGroundY,
  roadFrameToLocalWorld,
  roadX,
  roadY,
  sampleRoadFrame,
  signedTrackDelta,
  worldAbsToLocal,
  wrapTrackS,
} from './RoadMath';
import { getPixelAtlas } from './PixelTextures';
import {
  getHqAssetBankSync,
  loadHqAssetBank,
  prepareHqAvatar,
  type HqAssetBank,
} from './HqAssets';
import { getHqAtlas } from './HqTextures';
import { loadRealHdriEnvironment, updateWorldPbrUniforms } from './PbrAssets';
import { getBootLoader } from '../ui/BootLoader';
import { createOutdoorPbrEnvironment, updateZeldaWorldUniforms } from './ZeldaToon';
import { ZeldaGrassSystem } from './ZeldaGrass';
import { ZeldaSkySystem } from './ZeldaSky';
import { CrossingAnimal } from './AnimalSystem';
import { BikeVisual } from './BikeModel';
import { BlueprintManager, BlueprintRenderData } from './BlueprintSystem';
import { getPeerCustomSkin } from './CustomAvatarSystem';
import type { ItemVisuals } from './ItemSystem';
import type { PatrolVisual, PursuitRenderSnapshot } from '../gameplay/StreetPursuit';
import { ON_FOOT_SWING_SEC, type OnFootState } from './OnFootController';
import type { EmoteId } from './HumanoidAnimLibrary';
import type { PlayerCharacterVisual } from './PlayerCharacterVisual';
import type { ResourceNode } from './ResourceNodes';
import { getLang } from '../i18n';
import {
  BIKE_PALETTES,
  type BotPersonality,
  FallenCargo,
  IntruderSiteVisual,
  NamedBuildingVisual,
  NavTargetVisual,
  PALM_FAN_WEAPON_ID,
  RiderRenderState,
  TrafficCar,
} from './types';
import { BlockType, VoxelWorld, VoxelWorldVisual } from './VoxelWorld';
import type { WeatherId, WeatherRenderSnapshot } from './WeatherSystem';
import {
  PerformanceQualityController,
  qualityLevelToTier,
  tierToQualityLevel,
} from '../vfx/core/PerformanceQuality';
import type { VfxCoreContext } from '../vfx/core/VfxContext';
import type {
  AbilityHitZone,
  AimMode,
  QualityLevel,
  VfxStatsSnapshot,
} from '../vfx/types';
import {
  type CameraMode,
  QUALITY_PROFILES,
  type VisualStyle,
  createRoadFrameScratch,
  setRoadBasisQuaternion,
} from './render/RenderShared';
import { CameraRig } from './render/CameraRig';
import { TerrainRoadLayer } from './render/TerrainRoadLayer';
import { SceneryLayer } from './render/SceneryLayer';
import { WorldOverlayLayer } from './render/WorldOverlayLayer';
import { TrafficAnimalLayer } from './render/TrafficAnimalLayer';
import { WorldVfxLayer } from './render/WorldVfxLayer';

export type { CameraMode, VisualStyle } from './render/RenderShared';

const BIOME_FOG = [
  new THREE.Color('#c8e4f5'), // 0 Coastal sky-horizon
  new THREE.Color('#b6dec9'), // 1 Pine highland
  new THREE.Color('#e8b288'), // 2 Red canyon
  new THREE.Color('#475285'), // 3 Twilight neon ridge
];

const BIOME_FOG_HQ = [
  new THREE.Color('#9ad0f2'), // 0 Clean airy azure-cyan aerial perspective haze
  new THREE.Color('#a4d2ee'), // 1 Alpine spruce highland sky haze
  new THREE.Color('#c9d8e6'), // 2 Sunny canyon pale-blue dust haze
  new THREE.Color('#253562'), // 3 Moonlit twilight cobalt mist
];

const BIOME_TERRAIN_TINT = [
  new THREE.Color('#84b565'), // sunlit coastal meadow
  new THREE.Color('#5a9e60'), // lush highland pine valley
  new THREE.Color('#d48455'), // warm terracotta canyon mesa
  new THREE.Color('#4b5d8a'), // cool indigo twilight ridge
];

const BIOME_TERRAIN_HQ = [
  new THREE.Color('#d8ddd2'), // Near-neutral multiplier (world PBR overlay paints lush emerald-lime meadow)
  new THREE.Color('#bcd8c4'), // Cool alpine pine valley tint
  new THREE.Color('#e6d6b8'), // Warm golden coastal canyon tint
  new THREE.Color('#889cc4'), // Moonlit twilight ridge tint
];

const HQ_SUN_OFFSET_X = -46;
const HQ_SUN_OFFSET_Y = 52;
const HQ_SUN_OFFSET_Z = -46;

interface HqAtmoPreset {
  sunColor: THREE.Color;
  sunIntensity: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  rimColor: THREE.Color;
  rimIntensity: number;
  fogBiomeBlend: number;
}

const HQ_ATMO_PRESETS: Readonly<Record<WeatherId, HqAtmoPreset>> = {
  clear: {
    sunColor: new THREE.Color('#fff5df'),
    sunIntensity: 3.35,
    hemiSky: new THREE.Color('#7cc8ff'),
    hemiGround: new THREE.Color('#88b85a'),
    hemiIntensity: 0.74,
    rimColor: new THREE.Color('#b8dcff'),
    rimIntensity: 0.2,
    fogBiomeBlend: 0.78,
  },
  sunset: {
    sunColor: new THREE.Color('#ffd9a8'),
    sunIntensity: 3.05,
    hemiSky: new THREE.Color('#8cc4f2'),
    hemiGround: new THREE.Color('#8aa85a'),
    hemiIntensity: 0.66,
    rimColor: new THREE.Color('#ffc890'),
    rimIntensity: 0.22,
    fogBiomeBlend: 0.4,
  },
  storm: {
    sunColor: new THREE.Color('#9eb8d8'),
    sunIntensity: 1.48,
    hemiSky: new THREE.Color('#6c88ab'),
    hemiGround: new THREE.Color('#1f2a3c'),
    hemiIntensity: 0.6,
    rimColor: new THREE.Color('#7ca8d8'),
    rimIntensity: 0.14,
    fogBiomeBlend: 0.2,
  },
  fog: {
    sunColor: new THREE.Color('#e4edf4'),
    sunIntensity: 1.72,
    hemiSky: new THREE.Color('#c2d6e8'),
    hemiGround: new THREE.Color('#4a5b66'),
    hemiIntensity: 0.64,
    rimColor: new THREE.Color('#c4dcf0'),
    rimIntensity: 0.12,
    fogBiomeBlend: 0.16,
  },
  snow: {
    sunColor: new THREE.Color('#eef6ff'),
    sunIntensity: 2.48,
    hemiSky: new THREE.Color('#b4d8fc'),
    hemiGround: new THREE.Color('#5a728e'),
    hemiIntensity: 0.66,
    rimColor: new THREE.Color('#bee2fc'),
    rimIntensity: 0.16,
    fogBiomeBlend: 0.22,
  },
};

const HQ_NIGHT_ATMO: HqAtmoPreset = {
  sunColor: new THREE.Color('#9cc4ff'),
  sunIntensity: 1.65,
  hemiSky: new THREE.Color('#4868a8'),
  hemiGround: new THREE.Color('#1c2442'),
  hemiIntensity: 0.52,
  rimColor: new THREE.Color('#60a5fa'),
  rimIntensity: 0.22,
  fogBiomeBlend: 0.82,
};

const BOT_PERSONALITY_TAGS_ZH: Record<BotPersonality, string> = {
  kind: '善良',
  violent: '暴力',
  timid: '胆小',
  builder: '基建',
};
const BOT_PERSONALITY_TAGS_EN: Record<BotPersonality, string> = {
  kind: 'KIND',
  violent: 'WILD',
  timid: 'SHY',
  builder: 'BLD',
};
const BOT_PERSONALITY_ACCENTS: Record<BotPersonality, string> = {
  kind: '#46d97c',
  violent: '#ff3b5c',
  timid: '#38e2d4',
  builder: '#ffbe3b',
};

const RELIC_ARENA_BG_COLOR = new THREE.Color('#070716');
const RELIC_ARENA_FOG_COLOR = new THREE.Color('#120e28');
const RELIC_ARENA_SUN_COLOR = new THREE.Color('#d8e6ff');
const RELIC_ARENA_HEMI_SKY = new THREE.Color('#5b7be8');
const RELIC_ARENA_HEMI_GROUND = new THREE.Color('#191230');
const RELIC_ARENA_RIM_COLOR = new THREE.Color('#7c6cff');

const RELIC_INTRO_HOLD_SEC = 1.95;
const RELIC_INTRO_RETURN_SEC = 1.35;
const RELIC_INTRO_TOTAL_SEC = RELIC_INTRO_HOLD_SEC + RELIC_INTRO_RETURN_SEC;

export class WorldRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly vfxWorldRoot: THREE.Group;

  // Modular rendering subsystems
  private readonly openWorldRoot = new THREE.Group();
  private relicArenaSceneActive = false;
  private relicFogRevealProgress = 1;
  private relicIntroCamActive = false;
  private relicIntroCamElapsed = 0;
  private readonly cameraRig = new CameraRig();
  private readonly terrainRoad: TerrainRoadLayer;
  private readonly scenery: SceneryLayer;
  private readonly worldOverlays: WorldOverlayLayer;
  private readonly trafficAnimals: TrafficAnimalLayer;
  private readonly worldVfx: WorldVfxLayer;

  private readonly perfQuality: PerformanceQualityController;
  private lastSceneDrawCalls = 0;
  private lastSceneTriangles = 0;

  // Atmosphere, sky, lighting & grass
  private readonly fog: THREE.Fog;
  private readonly skyDome: THREE.Mesh;
  private readonly skyDomeMat: THREE.MeshBasicMaterial;
  private readonly skyDomeBlend: THREE.Mesh;
  private readonly skyDomeBlendMat: THREE.MeshBasicMaterial;
  private readonly zeldaSky: ZeldaSkySystem;
  private readonly zeldaGrass: ZeldaGrassSystem;
  private pbrEnvMap: THREE.Texture;
  private readonly _syncedSunDir = new THREE.Vector3(HQ_SUN_OFFSET_X, HQ_SUN_OFFSET_Y, HQ_SUN_OFFSET_Z).normalize();
  private readonly sunLight: THREE.DirectionalLight;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private lastSkyWeather: WeatherId = 'clear';
  private lastSkyPrev: WeatherId = 'clear';
  private lastWeatherLampBoost = false;
  private smoothFogColor = BIOME_FOG_HQ[0].clone();
  private smoothTerrainTint = BIOME_TERRAIN_HQ[0].clone();
  private wpbrWetness = 0;

  // Visual style mode ('hq' = Zelda Cel-Shaded Toon, 'pixel' = Classic Retro Pixel)
  private visualStyle: VisualStyle = 'hq';
  private hqBank: HqAssetBank | null = null;
  private hqModelsApplied = false;

  // Open-World Voxel Building + On-Foot 3D Character + Parked Bike Beacon
  private readonly voxelVisual: VoxelWorldVisual;
  private voxelAnchorX = Number.NaN;
  private voxelAnchorY = 0;
  private voxelAnchorS = Number.NaN;
  private charVisual: PlayerCharacterVisual | null = null;
  private charVisualCtor: (new () => PlayerCharacterVisual) | null = null;
  private charVisualLoading: Promise<void> | null = null;
  private pendingLocalEmote: EmoteId | null = null;
  private pendingLocalRoll = false;
  private pendingLocalHitHeavy: boolean | null = null;
  private readonly bikeBeaconMesh: THREE.Mesh;

  // Grass floating-origin cache & shadow state
  private grassAnchorX = Number.NaN;
  private grassAnchorS = Number.NaN;
  private grassBaseSnapX = 0;
  private grassBaseSnapS = 0;
  private grassLastBiome = -1;
  private grassLastTier = -1;
  private grassLastUpdateSec = -10;
  private lastShadowOnFoot = false;
  private shadowFrameCounter = 0;

  // Rider visuals keyed by rider id (reusable Sets for zero per-frame allocations)
  private readonly bikeMap = new Map<string, BikeVisual>();
  private readonly activeRiderIds = new Set<string>();
  private readonly remoteCharMap = new Map<string, PlayerCharacterVisual>();
  private readonly remoteCharAnim = new Map<
    string,
    {
      lastWx: number;
      lastWy: number;
      lastWs: number;
      smoothSpeed: number;
      smoothVy: number;
      lastEmote: EmoteId | null;
      lastEmoteSeq: number;
      lastHp: number;
    }
  >();
  private readonly activeRemoteFootIds = new Set<string>();

  // Presentation & performance governance
  pixelScale = 1; // 1 = HD crisp, 2 = chunky retro pixel grid
  private isCoarsePointer: boolean;
  private readonly maxBootTier: 0 | 1 | 2;
  private qualityTier: 0 | 1 | 2;
  private effectiveDpr = 1;
  private lastCssW = 0;
  private lastCssH = 0;
  private observedCssW = 0;
  private observedCssH = 0;
  private canvasResizeObserver: ResizeObserver | null = null;
  private lastDpr = 0;
  private lastPixelScale = 0;

  // Combat hit flash & camera push feedback
  private readonly combatFlashes = new Map<string, number>();
  private readonly combatFlashMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff });
  private readonly combatFlashRestore: Array<{ mesh: THREE.Mesh; material: THREE.Material | THREE.Material[] }> = [];
  private combatPushTime = 0;
  private localRiderId = '';
  private nextWarmupAvatar = 0;
  private avatarWarmupPending = false;
  private disposed = false;

  // Pre-allocated scratch math objects (zero GC per frame)
  private readonly _f: RoadFrame = createRoadFrameScratch();
  private readonly _v1 = new THREE.Vector3();
  private readonly _vfxTmp2 = new THREE.Vector3();
  private readonly _q = new THREE.Quaternion();
  private readonly _euler = new THREE.Euler();
  private readonly _tmpColor = new THREE.Color();
  private readonly _targetFogColor = new THREE.Color();
  private readonly _targetTerrainColor = new THREE.Color();
  private readonly _atmoSunColor = new THREE.Color();
  private readonly _atmoHemiSky = new THREE.Color();
  private readonly _atmoHemiGround = new THREE.Color();
  private readonly _atmoRimColor = new THREE.Color();
  private readonly _flashColor = new THREE.Color('#eef6ff');
  private readonly _shadowL = new THREE.Vector3();
  private readonly _shadowR = new THREE.Vector3();
  private readonly _shadowU = new THREE.Vector3();
  private readonly _introBasePos = new THREE.Vector3();
  private readonly _introBaseQuat = new THREE.Quaternion();
  private readonly _introCamPos = new THREE.Vector3();
  private readonly _introLookPos = new THREE.Vector3();
  private readonly _introCamQuat = new THREE.Quaternion();
  private readonly _introLookMat = new THREE.Matrix4();

  get cameraMode(): CameraMode {
    return this.cameraRig.cameraMode;
  }

  set cameraMode(mode: CameraMode) {
    this.cameraRig.cameraMode = mode;
  }

  constructor(canvas: HTMLCanvasElement) {
    this.isCoarsePointer =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches;
    const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
    const mem =
      typeof navigator !== 'undefined'
        ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8
        : 8;
    const initialTier: 0 | 1 | 2 =
      cores <= 2 || mem <= 2 ? 0 : cores <= 4 || mem <= 4 || this.isCoarsePointer ? 1 : 2;
    this.maxBootTier = initialTier === 0 ? 1 : 2;
    this.qualityTier = initialTier;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: false,
      antialias: true,
      stencil: false,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;

    this.scene = new THREE.Scene();
    this.fog = new THREE.Fog('#9ad0f2', 148, QUALITY_PROFILES[this.qualityTier].maxFogFar);
    this.scene.fog = this.fog;

    this.pbrEnvMap = createOutdoorPbrEnvironment(this.renderer, this._syncedSunDir);
    this.scene.environment = this.pbrEnvMap;
    loadRealHdriEnvironment(this.renderer).then((hdrEnv) => {
      if (hdrEnv && !this.disposed) {
        this.pbrEnvMap = hdrEnv;
        if (this.visualStyle === 'hq') {
          this.scene.environment = hdrEnv;
        }
      }
    });

    this.camera = new THREE.PerspectiveCamera(68, window.innerWidth / window.innerHeight, 0.15, 760);
    this.scene.add(this.camera);

    // Dual-layer legacy sky domes (active in 'pixel' mode; replaced by ZeldaSkySystem in 'hq' mode)
    const skyGeo = new THREE.SphereGeometry(460, 24, 16);
    this.skyDomeMat = new THREE.MeshBasicMaterial({
      map: null,
      side: THREE.BackSide,
      fog: false,
      depthWrite: false,
    });
    this.skyDome = new THREE.Mesh(skyGeo, this.skyDomeMat);
    this.skyDome.rotation.y = Math.PI * 0.5;
    this.scene.add(this.skyDome);

    const skyBlendGeo = new THREE.SphereGeometry(452, 24, 16);
    this.skyDomeBlendMat = new THREE.MeshBasicMaterial({
      map: null,
      side: THREE.BackSide,
      fog: false,
      depthWrite: false,
      transparent: true,
      opacity: 0,
    });
    this.skyDomeBlend = new THREE.Mesh(skyBlendGeo, this.skyDomeBlendMat);
    this.skyDomeBlend.rotation.y = Math.PI * 0.5;
    this.skyDomeBlend.visible = false;
    this.scene.add(this.skyDomeBlend);

    this.zeldaSky = new ZeldaSkySystem();
    this.scene.add(this.zeldaSky.group);

    this.openWorldRoot.name = 'OpenWorldSceneRoot';
    this.scene.add(this.openWorldRoot);
    const openWorldScene = this.openWorldRoot as unknown as THREE.Scene;

    this.zeldaGrass = new ZeldaGrassSystem();
    this.openWorldRoot.add(this.zeldaGrass.group);

    // Physically balanced coastal outdoor lighting
    this.hemiLight = new THREE.HemisphereLight('#8cc5fa', '#3a4236', 0.56);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight('#fff5e0', 3.15);
    this.sunLight.position.set(HQ_SUN_OFFSET_X, HQ_SUN_OFFSET_Y, -14 + HQ_SUN_OFFSET_Z);
    this.sunLight.target.position.set(0, 0, -14);
    this.sunLight.castShadow = true;
    const shadowRes = this.isCoarsePointer ? 1024 : 2048;
    this.sunLight.shadow.mapSize.set(shadowRes, shadowRes);
    this.sunLight.shadow.camera.near = 6;
    this.sunLight.shadow.camera.far = 175;
    this.sunLight.shadow.camera.left = -31;
    this.sunLight.shadow.camera.right = 31;
    this.sunLight.shadow.camera.top = 31;
    this.sunLight.shadow.camera.bottom = -31;
    this.sunLight.shadow.bias = -0.00018;
    this.sunLight.shadow.normalBias = 0.022;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.rimLight = new THREE.DirectionalLight('#b0d4f8', 0.16);
    this.rimLight.position.set(52, 24, 38);
    this.rimLight.target.position.set(0, 0, -14);
    this.rimLight.castShadow = false;
    this.scene.add(this.rimLight);
    this.scene.add(this.rimLight.target);

    // Initialize modular scene layers inside openWorldRoot so Relic Arena can cleanly swap dimensions
    this.terrainRoad = new TerrainRoadLayer(openWorldScene, this.renderer, this.smoothTerrainTint);

    this.voxelVisual = new VoxelWorldVisual();
    this.openWorldRoot.add(this.voxelVisual.group);

    const beaconGeo = new THREE.OctahedronGeometry(0.42, 0);
    this.bikeBeaconMesh = new THREE.Mesh(
      beaconGeo,
      new THREE.MeshBasicMaterial({ color: 0x00f5d4 })
    );
    this.bikeBeaconMesh.visible = false;
    this.openWorldRoot.add(this.bikeBeaconMesh);

    this.worldOverlays = new WorldOverlayLayer(openWorldScene);
    this.scenery = new SceneryLayer(openWorldScene, this.renderer);
    this.trafficAnimals = new TrafficAnimalLayer(openWorldScene);

    const initialVfxQuality: QualityLevel = tierToQualityLevel(initialTier);
    this.worldVfx = new WorldVfxLayer(
      this.renderer,
      this.scene,
      this.camera,
      initialVfxQuality,
      (intensity, duration) => this.triggerShake(intensity, duration)
    );
    this.vfxWorldRoot = this.worldVfx.vfxWorldRoot;

    this.scene.onAfterRender = () => {
      this.lastSceneDrawCalls = this.renderer.info.render.calls;
      this.lastSceneTriangles = this.renderer.info.render.triangles;
    };

    this.perfQuality = new PerformanceQualityController({
      initialQuality: initialVfxQuality,
      maxAutoQuality: tierToQualityLevel(this.maxBootTier),
      autoQuality: true,
      lowFpsThreshold: 38,
      lowFpsDuration: 3.5,
      changeCooldown: 7.5,
      onChange: (q) => {
        this.applyUnifiedQuality(q);
      },
    });

    this.terrainRoad.applyRibbonDrawRange(this.qualityTier);
    this.applyVisualStyle();
    this.applyUnifiedQuality(initialVfxQuality, false);

    if (typeof ResizeObserver !== 'undefined') {
      this.canvasResizeObserver = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry) return;
        const w = Math.round(entry.contentRect.width);
        const h = Math.round(entry.contentRect.height);
        if (w > 0 && h > 0) {
          this.observedCssW = w;
          this.observedCssH = h;
        }
      });
      this.canvasResizeObserver.observe(canvas);
    }

    this.resize();
    const bootLoader = getBootLoader();
    bootLoader.reportEngineReady();

    // Non-blocking async load of sculpted Blender PBR GLB asset bank
    const cachedBank = getHqAssetBankSync();
    if (cachedBank) {
      this.applyHqModels(cachedBank);
      bootLoader.reportHqModelsApplied();
    } else {
      void loadHqAssetBank()
        .then((bank) => {
          if (!this.disposed) {
            this.applyHqModels(bank);
          }
          bootLoader.reportHqModelsApplied();
        })
        .catch((err) => {
          console.warn('[WorldRenderer] Failed to load HQ Blender asset bank, keeping procedural meshes:', err);
          bootLoader.reportHqModelsApplied();
        });
    }
  }

  private setQualityTier(next: 0 | 1 | 2, triggerResize = true): void {
    if (next === this.qualityTier) return;
    this.qualityTier = next;
    this.terrainRoad.applyRibbonDrawRange(next);
    this.terrainRoad.invalidateRoadCache();
    this.scenery.invalidatePropsCache();
    if (triggerResize) {
      this.resize();
    }
  }

  private applyUnifiedQuality(q: QualityLevel, triggerResize = true): void {
    const nextTier = qualityLevelToTier(q);
    this.setQualityTier(nextTier, triggerResize);
    this.worldVfx.applyQualityProfile(q);
  }

  getPerfState(): { qualityTier: 0 | 1 | 2; effectiveDpr: number } {
    return {
      qualityTier: this.qualityTier,
      effectiveDpr: Number(this.effectiveDpr.toFixed(2)),
    };
  }

  private measureCanvasCssSize(forceDom = false): { w: number; h: number } {
    if (!forceDom && this.observedCssW > 0 && this.observedCssH > 0) {
      return { w: this.observedCssW, h: this.observedCssH };
    }
    const dom = this.renderer.domElement;
    const rect = dom.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width || dom.clientWidth || window.innerWidth));
    const h = Math.max(1, Math.round(rect.height || dom.clientHeight || window.innerHeight));
    this.observedCssW = w;
    this.observedCssH = h;
    return { w, h };
  }

  private refreshPointerCoarseness(): void {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      this.isCoarsePointer = window.matchMedia('(pointer: coarse)').matches;
    }
  }

  private getTargetDpr(): number {
    const profile = QUALITY_PROFILES[this.qualityTier];
    const cap = this.isCoarsePointer ? profile.dprMobile : profile.dprDesktop;
    return Math.min(Math.max(window.devicePixelRatio || 1, 1), cap);
  }

  resize(): void {
    this.refreshPointerCoarseness();
    const dom = this.renderer.domElement;
    const { w, h } = this.measureCanvasCssSize(true);
    const dpr = this.getTargetDpr();
    const effectiveRatio = this.pixelScale === 1 ? dpr : Math.min(dpr, 1 / this.pixelScale);

    this.lastCssW = w;
    this.lastCssH = h;
    this.lastDpr = dpr;
    this.lastPixelScale = this.pixelScale;
    this.effectiveDpr = effectiveRatio;

    dom.style.imageRendering = this.pixelScale === 1 ? 'auto' : 'pixelated';

    this.renderer.setPixelRatio(effectiveRatio);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.worldVfx.resize(w, h, effectiveRatio);
  }

  getCameraFov(): number {
    return this.camera.fov;
  }

  getViewportMetrics(): { cssW: number; cssH: number; bufW: number; bufH: number; camAspect: number; aspectDiff: number } {
    const dom = this.renderer.domElement;
    const cssW = Math.max(1, dom.clientWidth || this.lastCssW || window.innerWidth);
    const cssH = Math.max(1, dom.clientHeight || this.lastCssH || window.innerHeight);
    const bufW = dom.width;
    const bufH = dom.height;
    const camAspect = this.camera.aspect;
    const cssAspect = cssW / cssH;
    return {
      cssW,
      cssH,
      bufW,
      bufH,
      camAspect: Number(camAspect.toFixed(4)),
      aspectDiff: Number(Math.abs(cssAspect - camAspect).toFixed(6)),
    };
  }

  getVisualStyle(): VisualStyle {
    return this.visualStyle;
  }

  setVisualStyle(style: VisualStyle): void {
    const nextScale = style === 'pixel' ? 2 : 1;
    if (this.visualStyle === style && this.pixelScale === nextScale) {
      return;
    }
    this.visualStyle = style;
    this.pixelScale = nextScale;
    this.applyVisualStyle();
    this.resize();
  }

  setPixelScale(scale: 1 | 2 | number): void {
    const normalized = scale === 2 ? 2 : 1;
    this.pixelScale = normalized;
    this.visualStyle = normalized === 2 ? 'pixel' : 'hq';
    this.applyVisualStyle();
    this.resize();
  }

  private getSkyTexture(weather: WeatherId): THREE.Texture {
    if (this.visualStyle === 'hq') {
      return getHqAtlas().getSky(weather);
    }
    return getPixelAtlas().getSky(weather);
  }

  private applyHqModels(bank: HqAssetBank): void {
    this.hqBank = bank;
    this.applyVisualStyle();
  }

  private applyVisualStyle(): void {
    const isHq = this.visualStyle === 'hq';
    const bank = isHq ? this.hqBank : null;
    const useHqModels = bank !== null;
    this.hqModelsApplied = useHqModels;
    this.renderer.domElement.style.imageRendering = this.pixelScale === 1 ? 'auto' : 'pixelated';

    // 1. Tone mapping, soft PCF shadows & HDR PMREM environment reflections
    if (isHq) {
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.1;
      this.renderer.shadowMap.enabled = true;
      this.sunLight.castShadow = true;
      this.sunLight.position.set(HQ_SUN_OFFSET_X, HQ_SUN_OFFSET_Y, -14 + HQ_SUN_OFFSET_Z);
      this.rimLight.visible = true;
      this.rimLight.castShadow = false;
      this.rimLight.position.set(52, 24, 38);
      this.scene.environment = this.pbrEnvMap;
    } else {
      this.renderer.toneMapping = THREE.NoToneMapping;
      this.renderer.toneMappingExposure = 1.0;
      this.renderer.shadowMap.enabled = false;
      this.sunLight.castShadow = false;
      this.sunLight.position.set(18, 42, -90);
      this.rimLight.visible = false;
      this.scene.environment = null;
    }

    // 2. Sky & Grass
    this.zeldaSky.setEnabled(isHq);
    this.zeldaGrass.setEnabled(isHq);
    this.skyDome.visible = !isHq;
    if (isHq) {
      this.skyDomeBlend.visible = false;
    } else {
      const prevSky = this.getSkyTexture(this.lastSkyPrev);
      const curSky = this.getSkyTexture(this.lastSkyWeather);
      if (this.skyDomeMat.map !== prevSky) {
        this.skyDomeMat.map = prevSky;
        this.skyDomeMat.needsUpdate = true;
      }
      if (this.skyDomeBlendMat.map !== curSky) {
        this.skyDomeBlendMat.map = curSky;
        this.skyDomeBlendMat.needsUpdate = true;
      }
    }

    // 3. Delegate style switch across all modular layers
    this.terrainRoad.applyVisualStyle(isHq);
    this.scenery.applyVisualStyle(isHq, bank);
    this.trafficAnimals.applyVisualStyle(isHq, bank);
    this.worldVfx.applyVisualStyle(useHqModels, bank);
    this.worldOverlays.applyVisualStyle(useHqModels, bank);

    // 4. Voxels, characters & bikes
    this.voxelVisual.setHqMode(useHqModels, bank);
    this.charVisual?.setHqMode(useHqModels, bank);
    for (const charVis of this.remoteCharMap.values()) {
      charVis.setHqMode(useHqModels, bank);
    }
    for (const vis of this.bikeMap.values()) {
      vis.setHqMode(useHqModels, bank);
    }
  }

  precompileVfx = (object: THREE.Object3D): void => {
    this.worldVfx.precompile(object);
  };

  warmupFrame(localAvatar: number): boolean {
    if (!this.hqBank) return false;
    if (!this.avatarWarmupPending && this.nextWarmupAvatar < AVATAR_COUNT) {
      const variant = (localAvatar + ++this.nextWarmupAvatar) % AVATAR_COUNT;
      this.avatarWarmupPending = true;
      void prepareHqAvatar(this.hqBank, variant)
        .catch(() => {
          // Missing optional avatars still use the normal rig fallback.
        })
        .finally(() => {
          this.avatarWarmupPending = false;
        });
    }
    return this.nextWarmupAvatar === AVATAR_COUNT && !this.avatarWarmupPending;
  }

  setLowHealth(amount: number): void {
    this.worldVfx.setLowHealth(amount);
  }

  flashCombatRider(id: string): void {
    this.combatFlashes.set(id, 0.12);
  }

  playCombatImpact(
    tier: 'light' | 'heavy' | 'finisher',
    pos: THREE.Vector3,
    dir: THREE.Vector3,
    victimId?: string,
    comboTier = 0
  ): void {
    if (victimId) this.flashCombatRider(victimId);
    const strength = tier === 'finisher' ? 3 : tier === 'heavy' ? 2 : 1;
    const count = Math.min(28, 5 + strength * 4 + Math.max(0, Math.min(4, comboTier)));
    this.worldVfx.emitCombatImpactParticles(strength, count, pos, dir);
    this.triggerShake(0.025 * strength, 0.16);
    if (tier === 'finisher') this.combatPushTime = 0.22;
  }

  triggerShake(intensity: number, duration = 0.24): void {
    this.cameraRig.triggerShake(intensity, duration);
  }

  preloadOnFootVisual(): void {
    this.ensureCharVisualLoaded();
  }

  private ensureCharVisualLoaded(): void {
    if (this.charVisual && this.charVisualCtor) return;
    if (this.charVisualLoading || this.disposed) return;
    this.charVisualLoading = import('./PlayerCharacterVisual')
      .then(({ PlayerCharacterVisual: Ctor }) => {
        if (this.disposed) return;
        this.charVisualCtor = Ctor;
        if (!this.charVisual) {
          const vis = new Ctor();
          vis.root.visible = false;
          vis.fpHandGroup.visible = false;
          const useHqModels = this.hqModelsApplied && Boolean(this.hqBank);
          vis.setHqMode(useHqModels, this.hqBank);
          this.scene.add(vis.root);
          this.camera.add(vis.fpHandGroup);
          this.charVisual = vis;
          if (this.pendingLocalEmote !== null) {
            vis.playEmote(this.pendingLocalEmote);
            this.pendingLocalEmote = null;
          }
          if (this.pendingLocalRoll) {
            vis.triggerRoll();
            this.pendingLocalRoll = false;
          }
          if (this.pendingLocalHitHeavy !== null) {
            vis.triggerHitReaction(this.pendingLocalHitHeavy);
            this.pendingLocalHitHeavy = null;
          }
        }
      })
      .catch(() => {
        this.charVisualLoading = null;
      });
  }

  playLocalEmote(emote: EmoteId | null): void {
    if (this.charVisual) {
      this.charVisual.playEmote(emote);
    } else {
      this.pendingLocalEmote = emote;
      if (emote !== null) this.ensureCharVisualLoaded();
    }
  }

  getLocalActiveEmote(): EmoteId | null {
    return this.charVisual ? this.charVisual.getActiveEmote() : this.pendingLocalEmote;
  }

  triggerLocalRoll(): void {
    if (this.charVisual) {
      this.charVisual.triggerRoll();
    } else {
      this.pendingLocalRoll = true;
      this.ensureCharVisualLoaded();
    }
  }

  triggerLocalHitReaction(heavy = false): void {
    if (this.charVisual) {
      this.charVisual.triggerHitReaction(heavy);
    } else {
      this.pendingLocalHitHeavy = heavy;
      this.ensureCharVisualLoaded();
    }
  }

  // =========================================================================
  // Floating-Origin VFX Coordinate & Pipeline Facade (delegates to WorldVfxLayer)
  // =========================================================================

  worldAbsToVfxLocal(wx: number, wy: number, ws: number, out = new THREE.Vector3()): THREE.Vector3 {
    return this.worldVfx.worldAbsToVfxLocal(wx, wy, ws, out);
  }

  vfxLocalToWorldAbs(vfxPos: THREE.Vector3): { wx: number; wy: number; ws: number } {
    return this.worldVfx.vfxLocalToWorldAbs(vfxPos);
  }

  vfxLocalToScene(vfxPos: THREE.Vector3, out = new THREE.Vector3()): THREE.Vector3 {
    return this.worldVfx.vfxLocalToScene(vfxPos, out);
  }

  getVfxAnchorDistance(wx: number, ws: number): number {
    return this.worldVfx.getVfxAnchorDistance(wx, ws);
  }

  recenterVfxAnchor(wx: number, wy: number, ws: number): void {
    this.worldVfx.recenterVfxAnchor(wx, wy, ws);
  }

  getVfxGroundY(vx: number, vz: number): number {
    return this.worldVfx.getVfxGroundY(vx, vz);
  }

  setRelicArenaGroundOverride(fn: ((vx: number, vz: number) => number) | null): void {
    this.worldVfx.setRelicArenaGroundOverride(fn);
  }

  /**
   * Switches between the open-world highway dimension and the dedicated Floating Ancient Relic Arena
   * dimension, synchronizing scene visibility, mystic twilight atmosphere, and LOL Fog-of-War distance.
   */
  setRelicArenaSceneMode(active: boolean, fogRevealProgress = 0): void {
    this.relicArenaSceneActive = active;
    this.relicFogRevealProgress = active ? Math.max(0, Math.min(1, fogRevealProgress)) : 1;
    this.openWorldRoot.visible = !active;

    if (active) {
      this.zeldaSky.group.visible = false;
      this.skyDome.visible = false;
      this.skyDomeBlend.visible = false;
      this.scene.background = RELIC_ARENA_BG_COLOR;
      this.sunLight.color.copy(RELIC_ARENA_SUN_COLOR);
      this.sunLight.intensity = 1.65;
      this.hemiLight.color.copy(RELIC_ARENA_HEMI_SKY);
      this.hemiLight.groundColor.copy(RELIC_ARENA_HEMI_GROUND);
      this.hemiLight.intensity = 0.98;
      this.rimLight.color.copy(RELIC_ARENA_RIM_COLOR);
      this.rimLight.intensity = 0.55;
      this.relicIntroCamActive = true;
      this.relicIntroCamElapsed = 0;
      this.updateRelicArenaFog(this.relicFogRevealProgress);
      this.renderer.shadowMap.needsUpdate = true;
    } else {
      this.relicIntroCamActive = false;
      this.relicIntroCamElapsed = 0;
      this.scene.background = null;
      this.applyVisualStyle();
      this.renderer.shadowMap.needsUpdate = true;
    }
  }

  updateRelicArenaFog(revealProgress: number): void {
    if (!this.relicArenaSceneActive) return;
    const p = Math.max(0, Math.min(1, revealProgress));
    this.relicFogRevealProgress = p;
    this.fog.color.copy(RELIC_ARENA_FOG_COLOR);
    // Keep aerial reveal view crisp so the 3D volumetric mist & lightning front lead the atmosphere
    this.fog.near = 18.0 + (72.0 - 18.0) * p;
    this.fog.far = 68.0 + (235.0 - 68.0) * p;
  }

  raycastVfxGround(
    ndcX: number,
    ndcY: number,
    fallbackOriginVfx: THREE.Vector3,
    fallbackDir: THREE.Vector3,
    maxRange: number,
    out = new THREE.Vector3()
  ): THREE.Vector3 {
    return this.worldVfx.raycastVfxGround(ndcX, ndcY, fallbackOriginVfx, fallbackDir, maxRange, out);
  }

  setAbilityHitHandler(fn: ((zone: AbilityHitZone) => void) | null): void {
    this.worldVfx.setAbilityHitHandler(fn);
  }

  setVfxSfxHandler(fn: ((kind: string) => void) | null): void {
    this.worldVfx.setVfxSfxHandler(fn);
  }

  getVfxContext(): VfxCoreContext {
    return this.worldVfx.getVfxContext();
  }

  getVfxCamera(): THREE.PerspectiveCamera {
    return this.camera;
  }

  getVfxQuality(): QualityLevel {
    return this.perfQuality.getQuality();
  }

  setVfxQuality(q: QualityLevel): void {
    this.perfQuality.setQuality(q, true);
    this.applyUnifiedQuality(q, true);
  }

  getLastRenderStats(): { drawCalls: number; triangles: number } {
    return {
      drawCalls: this.lastSceneDrawCalls || this.renderer.info.render.calls,
      triangles: this.lastSceneTriangles || this.renderer.info.render.triangles,
    };
  }

  getVfxSubsystemStatus(): {
    postProcessing: boolean;
    dustMotes: boolean;
    particleEngine: boolean;
    aimIndicators: boolean;
    quality: QualityLevel;
  } {
    return this.worldVfx.getSubsystemStatus(this.perfQuality.getQuality());
  }

  getVfxStats(activeAbilities: number): VfxStatsSnapshot {
    const drawCalls = this.lastSceneDrawCalls || this.renderer.info.render.calls;
    return {
      fps: this.perfQuality.getFps(),
      particles: this.worldVfx.getLiveParticleCount(),
      activeAbilities,
      drawCalls,
      quality: this.perfQuality.getQuality(),
    };
  }

  updateAimPreview(
    aimMode: AimMode,
    originVfx: THREE.Vector3,
    targetVfx: THREE.Vector3,
    radius: number,
    range: number,
    accentHex: number,
    elapsed: number,
    reveal = 1.0,
    valid = true
  ): void {
    this.worldVfx.updateAimPreview(aimMode, originVfx, targetVfx, radius, range, accentHex, elapsed, reveal, valid);
  }

  hideAimPreview(): void {
    this.worldVfx.hideAimPreview();
  }

  triggerFlash(colorHex: number, strength = 0.4): void {
    this.worldVfx.triggerFlash(colorHex, strength);
  }

  triggerChromaticPulse(strength = 0.55): void {
    this.worldVfx.triggerChromaticPulse(strength);
  }

  triggerExplosionGlsl(s: number, x: number, y: number, colorHex = 0xff6b24, scale = 1.0): void {
    this.worldVfx.triggerExplosionGlsl(s, x, y, colorHex, scale);
  }

  triggerExplosionGlslAtVfx(posVfx: THREE.Vector3, colorHex = 0xff6b24, scale = 1.0): void {
    this.worldVfx.triggerExplosionGlslAtVfx(posVfx, colorHex, scale);
  }

  triggerSniperBeamGlsl(
    fromS: number,
    fromX: number,
    fromY: number,
    toS: number,
    toX: number,
    toY: number,
    colorHex = 0x38f9ff
  ): void {
    this.worldVfx.triggerSniperBeamGlsl(fromS, fromX, fromY, toS, toX, toY, colorHex);
  }

  spawnParticles(
    s: number,
    x: number,
    y: number,
    count: number,
    colorHex: number,
    speedSpread: number,
    size = 0.16,
    life = 0.42,
    gravity = 12,
    baseVs = 0
  ): void {
    this.worldVfx.spawnParticles(this.qualityTier, s, x, y, count, colorHex, speedSpread, size, life, gravity, baseVs);
  }

  spawnHitPopup(kind: string, s: number, x: number, y: number): void {
    this.worldVfx.spawnHitPopup(kind, s, x, y);
  }

  // =========================================================================
  // Shadow Snapping & Daylight / Weather Atmosphere
  // =========================================================================

  private snapShadowFrustumToTexels(originX: number, originY: number, originS: number): void {
    const light = this.sunLight;
    const cam = light.shadow.camera;
    const texel = (cam.right - cam.left) / Math.max(1, light.shadow.mapSize.x);
    if (!(texel > 0)) return;
    const L = this._shadowL.copy(light.target.position).sub(light.position);
    if (L.lengthSq() < 1e-6) return;
    L.normalize();
    const R = this._shadowR.set(-L.z, 0, L.x);
    if (R.lengthSq() < 1e-6) return;
    R.normalize();
    const U = this._shadowU.crossVectors(R, L).normalize();
    const ax = light.position.x + originX;
    const ay = light.position.y + originY;
    const az = light.position.z - originS;
    const a = ax * R.x + ay * R.y + az * R.z;
    const b = ax * U.x + ay * U.y + az * U.z;
    const da = Math.round(a / texel) * texel - a;
    const db = Math.round(b / texel) * texel - b;
    const ox = R.x * da + U.x * db;
    const oy = R.y * da + U.y * db;
    const oz = R.z * da + U.z * db;
    light.position.x += ox;
    light.position.y += oy;
    light.position.z += oz;
    light.target.position.x += ox;
    light.target.position.y += oy;
    light.target.position.z += oz;
  }

  private computeDaylightFactor(biome: number, weather?: WeatherRenderSnapshot): number {
    const weatherDay = (id: WeatherId): number => {
      switch (id) {
        case 'clear':
          return 1.0;
        case 'snow':
          return 0.94;
        case 'fog':
          return 0.84;
        case 'storm':
          return 0.58;
        case 'sunset':
          return 0.52;
      }
    };

    let day = 1.0;
    if (weather) {
      const a = weatherDay(weather.prev);
      const b = weatherDay(weather.current);
      day = a + (b - a) * THREE.MathUtils.clamp(weather.transition, 0, 1);
      if (weather.lightningFlash > 0.02) {
        day = Math.min(1.0, day + weather.lightningFlash * 0.25);
      }
    }
    if (biome === 3) {
      day = Math.min(day, 0.24);
    }
    return THREE.MathUtils.clamp(day, 0.14, 1.0);
  }

  private applyWeatherAtmosphere(biome: number, w: WeatherRenderSnapshot, dt: number): void {
    const rate = Math.min(1, dt * 2.2);
    const isHq = this.visualStyle === 'hq';

    if (isHq) {
      this.lastSkyPrev = w.prev;
      this.lastSkyWeather = w.current;
      if (this.skyDomeBlend.visible) {
        this.skyDomeBlend.visible = false;
      }
    } else if (w.transition < 0.999) {
      if (this.lastSkyPrev !== w.prev || this.lastSkyWeather !== w.current) {
        this.lastSkyPrev = w.prev;
        this.lastSkyWeather = w.current;
        this.skyDomeMat.map = this.getSkyTexture(w.prev);
        this.skyDomeMat.needsUpdate = true;
        this.skyDomeBlendMat.map = this.getSkyTexture(w.current);
        this.skyDomeBlendMat.needsUpdate = true;
      }
      this.skyDomeBlend.visible = true;
      this.skyDomeBlendMat.opacity = w.transition;
    } else {
      const targetSky = this.getSkyTexture(w.current);
      if (this.lastSkyWeather !== w.current || this.skyDomeMat.map !== targetSky) {
        this.lastSkyWeather = w.current;
        this.lastSkyPrev = w.current;
        this.skyDomeMat.map = targetSky;
        this.skyDomeMat.needsUpdate = true;
      }
      if (this.skyDomeBlend.visible) {
        this.skyDomeBlend.visible = false;
      }
    }

    const flash = w.lightningFlash;
    if (flash > 0.01) {
      this._tmpColor.setRGB(1 + flash * 0.85, 1 + flash * 0.92, 1 + flash * 1.15);
      this.skyDomeMat.color.copy(this._tmpColor);
    } else {
      this.skyDomeMat.color.setHex(0xffffff);
    }

    const tierFogMax = QUALITY_PROFILES[this.qualityTier].maxFogFar;
    const biomeFog = isHq ? BIOME_FOG_HQ[biome] : BIOME_FOG[biome];
    const t = THREE.MathUtils.clamp(w.transition, 0, 1);
    const prevAtmo = HQ_ATMO_PRESETS[w.prev] ?? HQ_ATMO_PRESETS.clear;
    const curAtmo = HQ_ATMO_PRESETS[w.current] ?? HQ_ATMO_PRESETS.clear;
    const isNightBiome = biome === 3;

    let fogBlend = w.fogBlendBiome;
    if (isHq) {
      fogBlend = prevAtmo.fogBiomeBlend + (curAtmo.fogBiomeBlend - prevAtmo.fogBiomeBlend) * t;
      if (isNightBiome) {
        fogBlend = Math.max(fogBlend, HQ_NIGHT_ATMO.fogBiomeBlend);
      }
    }
    this._targetFogColor.copy(w.fogColor).lerp(biomeFog, fogBlend);
    if (flash > 0.01) {
      this._targetFogColor.lerp(this._flashColor, flash * 0.55);
    }
    this.smoothFogColor.lerp(this._targetFogColor, rate);
    this.fog.color.copy(this.smoothFogColor);

    const targetFogNear = isHq && w.current === 'fog' ? Math.max(w.fogNear, 46) : w.fogNear;
    const targetFogFar = isHq && w.current === 'fog' ? Math.max(w.fogFar, 195) : w.fogFar;
    const clampedNear = Math.min(targetFogNear, tierFogMax * 0.44);
    const clampedFar = Math.min(targetFogFar, tierFogMax);
    this.fog.near += (clampedNear - this.fog.near) * rate;
    this.fog.far += (clampedFar - this.fog.far) * rate;

    const biomeTerr = isHq ? BIOME_TERRAIN_HQ[biome] : BIOME_TERRAIN_TINT[biome];
    this._targetTerrainColor.copy(biomeTerr).lerp(w.terrainTint, isHq ? w.terrainBlend * 0.58 : w.terrainBlend);
    this.smoothTerrainTint.lerp(this._targetTerrainColor, rate);
    this.terrainRoad.setTerrainTint(this.smoothTerrainTint);
    this.terrainRoad.setRoadTint(w.roadTint);

    if (isHq) {
      this._atmoSunColor.copy(prevAtmo.sunColor).lerp(curAtmo.sunColor, t);
      this._atmoHemiSky.copy(prevAtmo.hemiSky).lerp(curAtmo.hemiSky, t);
      this._atmoHemiGround.copy(prevAtmo.hemiGround).lerp(curAtmo.hemiGround, t);
      this._atmoRimColor.copy(prevAtmo.rimColor).lerp(curAtmo.rimColor, t);

      let targetSunInt = prevAtmo.sunIntensity + (curAtmo.sunIntensity - prevAtmo.sunIntensity) * t;
      let targetHemiInt = prevAtmo.hemiIntensity + (curAtmo.hemiIntensity - prevAtmo.hemiIntensity) * t;
      let targetRimInt = prevAtmo.rimIntensity + (curAtmo.rimIntensity - prevAtmo.rimIntensity) * t;

      if (isNightBiome) {
        this._atmoSunColor.lerp(HQ_NIGHT_ATMO.sunColor, 0.78);
        this._atmoHemiSky.lerp(HQ_NIGHT_ATMO.hemiSky, 0.78);
        this._atmoHemiGround.lerp(HQ_NIGHT_ATMO.hemiGround, 0.78);
        this._atmoRimColor.lerp(HQ_NIGHT_ATMO.rimColor, 0.85);
        targetSunInt = THREE.MathUtils.lerp(targetSunInt, HQ_NIGHT_ATMO.sunIntensity, 0.75);
        targetHemiInt = THREE.MathUtils.lerp(targetHemiInt, HQ_NIGHT_ATMO.hemiIntensity, 0.75);
        targetRimInt = THREE.MathUtils.lerp(targetRimInt, HQ_NIGHT_ATMO.rimIntensity, 0.82);
      }

      if (flash > 0.01) {
        this._atmoSunColor.lerp(this._flashColor, flash * 0.55);
        this._atmoRimColor.lerp(this._flashColor, flash * 0.45);
      }

      this.sunLight.color.lerp(this._atmoSunColor, rate);
      this.sunLight.intensity += (targetSunInt + flash * 2.1 - this.sunLight.intensity) * rate;
      this.hemiLight.color.lerp(this._atmoHemiSky, rate);
      this.hemiLight.groundColor.lerp(this._atmoHemiGround, rate);
      this.hemiLight.intensity += (targetHemiInt + flash * 0.65 - this.hemiLight.intensity) * rate;
      this.rimLight.color.lerp(this._atmoRimColor, rate);
      this.rimLight.intensity += (targetRimInt + flash * 0.45 - this.rimLight.intensity) * rate;
    } else {
      this.sunLight.color.copy(w.sunColor);
      this.sunLight.intensity = w.sunIntensity + flash * 1.75;
      this.hemiLight.color.copy(w.hemiSky);
      this.hemiLight.groundColor.copy(w.hemiGround);
      this.hemiLight.intensity = w.hemiIntensity + flash * 0.95;
    }

    this.lastWeatherLampBoost = w.lampBoost;
  }

  // =========================================================================
  // Main Frame Orchestration
  // =========================================================================

  renderFrame(
    local: RiderRenderState,
    allRiders: RiderRenderState[],
    traffic: TrafficCar[],
    dt: number,
    timeSec: number,
    itemVisuals?: ItemVisuals,
    fallenCargo?: readonly FallenCargo[],
    animals?: readonly CrossingAnimal[],
    weather?: WeatherRenderSnapshot,
    voxels?: VoxelWorld,
    onFoot?: OnFootState,
    resourceNodes?: readonly ResourceNode[],
    blueprint?: BlueprintManager | BlueprintRenderData | null,
    intruderSites?: readonly IntruderSiteVisual[],
    namedBuildings?: readonly NamedBuildingVisual[],
    navTarget?: NavTargetVisual | null,
    hideVoxelGuide = false,
    pursuitPatrols?: readonly PatrolVisual[] | PursuitRenderSnapshot,
    trackFramePerformance = true
  ): void {
    this.localRiderId = local.id;

    // Self-healing zero-stretch & HiDPI guard
    const dom = this.renderer.domElement;
    const { w: cw, h: ch } = this.measureCanvasCssSize();
    const dpr = this.getTargetDpr();
    const expectedRatio = this.pixelScale === 1 ? dpr : Math.min(dpr, 1 / this.pixelScale);
    const expectedBufW = Math.max(1, Math.floor(cw * expectedRatio));
    const expectedBufH = Math.max(1, Math.floor(ch * expectedRatio));
    if (
      cw > 0 &&
      ch > 0 &&
      (cw !== this.lastCssW ||
        ch !== this.lastCssH ||
        Math.abs(dpr - this.lastDpr) > 0.001 ||
        this.pixelScale !== this.lastPixelScale ||
        dom.width !== expectedBufW ||
        dom.height !== expectedBufH)
    ) {
      this.resize();
    }

    const originS = onFoot?.active
      ? onFoot.ws
      : local.freeRoam && local.worldS !== undefined
        ? local.worldS
        : local.s;
    const originX = onFoot?.active
      ? onFoot.wx
      : local.freeRoam && local.worldX !== undefined
        ? local.worldX
        : roadX(originS);
    const originY = onFoot?.active
      ? onFoot.wy
      : local.freeRoam && local.worldY !== undefined
        ? local.worldY
        : roadY(originS);

    // Sync floating-origin VFX world root
    this.worldVfx.syncOrigin(originS, originX, originY);

    // Smooth biome + weather atmosphere blending
    const isHq = this.visualStyle === 'hq';
    const biome = getBiomeAt(originS);
    const daylight = this.relicArenaSceneActive ? 0.45 : this.computeDaylightFactor(biome, weather);
    this.worldVfx.setDaylightFactor(daylight);

    if (this.relicArenaSceneActive) {
      this.updateRelicArenaFog(this.relicFogRevealProgress);
    } else {
      this.scenery.updateLampGlow(isHq, daylight, this.lastWeatherLampBoost, dt);

      if (weather) {
        this.applyWeatherAtmosphere(biome, weather, dt);
      } else {
        const atmoRate = Math.min(1, dt * 1.8);
        this.smoothFogColor.lerp(isHq ? BIOME_FOG_HQ[biome] : BIOME_FOG[biome], atmoRate);
        this.fog.color.copy(this.smoothFogColor);
        this.smoothTerrainTint.lerp(isHq ? BIOME_TERRAIN_HQ[biome] : BIOME_TERRAIN_TINT[biome], atmoRate);
        this.terrainRoad.setTerrainTint(this.smoothTerrainTint);
        if (isHq) {
          const preset = biome === 3 ? HQ_NIGHT_ATMO : HQ_ATMO_PRESETS.clear;
          this.sunLight.color.lerp(preset.sunColor, atmoRate);
          this.sunLight.intensity += (preset.sunIntensity - this.sunLight.intensity) * atmoRate;
          this.hemiLight.color.lerp(preset.hemiSky, atmoRate);
          this.hemiLight.groundColor.lerp(preset.hemiGround, atmoRate);
          this.hemiLight.intensity += (preset.hemiIntensity - this.hemiLight.intensity) * atmoRate;
          this.rimLight.color.lerp(preset.rimColor, atmoRate);
          this.rimLight.intensity += (preset.rimIntensity - this.rimLight.intensity) * atmoRate;
        }
      }

      // 1. Infinite open-world terrain + sliding highway ribbons
      this.terrainRoad.update(originS, originX, originY, this.qualityTier);

      // 2. Roadside props + infinite wilderness props + landmarks + arcade city
      this.scenery.update(
        originS,
        originX,
        originY,
        timeSec,
        this.qualityTier,
        this.lastWeatherLampBoost,
        local,
        onFoot
      );

      // 2b. Voxel world blocks & aim highlight (coarse 12m floating anchor)
      if (voxels) {
        if (
          !Number.isFinite(this.voxelAnchorX) ||
          !Number.isFinite(this.voxelAnchorS) ||
          Math.abs(originX - this.voxelAnchorX) > 12 ||
          Math.abs(originY - this.voxelAnchorY) > 12 ||
          Math.abs(signedTrackDelta(originS, this.voxelAnchorS)) > 12
        ) {
          this.voxelAnchorX = Math.round(originX);
          this.voxelAnchorY = Math.round(originY);
          this.voxelAnchorS = wrapTrackS(Math.round(originS));
        }
        this.voxelVisual.update(
          voxels,
          this.voxelAnchorS,
          this.voxelAnchorX,
          this.voxelAnchorY,
          onFoot?.aimHit ?? null,
          onFoot?.selectedBlock ?? 3,
          Boolean(onFoot?.active) && !hideVoxelGuide,
          onFoot?.canPlaceAim ?? true
        );
        this.voxelVisual.group.position.set(
          this.voxelAnchorX - originX,
          this.voxelAnchorY - originY,
          -signedTrackDelta(this.voxelAnchorS, originS)
        );
      }

      // 2c. Natural world resource nodes, blueprint overlays, intruder beacons, building signs & nav pillar
      this.worldOverlays.update(
        resourceNodes,
        blueprint,
        intruderSites,
        namedBuildings,
        navTarget,
        onFoot,
        originS,
        originX,
        originY,
        timeSec
      );

      // 3. Traffic vehicles, fallen cargo & crossing animals
      this.trafficAnimals.updateTraffic(traffic, originS, originX, originY, timeSec);
      if (itemVisuals) {
        this.worldVfx.updateItemVisuals(itemVisuals, originS, originX, originY, timeSec, pursuitPatrols);
      }
      if (fallenCargo) {
        this.trafficAnimals.updateFallenCargo(fallenCargo, originS, originX, originY, timeSec);
      }
      if (animals) {
        this.trafficAnimals.updateAnimals(animals, originS, originX, originY);
      }
    }

    // 4. Sync & update all motorcycles + remote on-foot walking characters
    this.updateRiders(allRiders, originS, originX, originY, dt, timeSec);

    // 4b. Sync local on-foot 3D character visual & parked bike beacon
    if (onFoot?.active) {
      this.ensureCharVisualLoaded();
      if (this.charVisual) {
        const footCamMode = onFoot.cameraMode ?? (onFoot.firstPerson ? 0 : 1);
        const isFirstPerson = footCamMode === 0;
        this.charVisual.setAvatar(local.avatarIdx, getPeerCustomSkin(local.id));
        this.charVisual.setBuildMode(!hideVoxelGuide);
        this.charVisual.setHeldBlock(onFoot.selectedBlock);
        this.charVisual.setWeapon(local.weapon);
        this.charVisual.setTacticalStance(onFoot.stance, onFoot.slideTimer > 0, onFoot.rollTimer > 0);
        this.charVisual.updateAnimation(
          onFoot.walkPhase,
          onFoot.moveSpeed,
          onFoot.swingTimer,
          timeSec,
          isFirstPerson,
          onFoot.grounded,
          onFoot.vy,
          Math.max(0, onFoot.wy - onFoot.supportY),
          local.wandSlow ?? 0,
          local.wandCollapse ?? 0,
          local.wandCollapseElapsed
        );
        if (isFirstPerson) {
          this.charVisual.root.visible = false;
          this.charVisual.root.matrixWorldAutoUpdate = false;
        } else {
          this.charVisual.root.visible = true;
          this.charVisual.root.matrixWorldAutoUpdate = true;
          worldAbsToLocal(onFoot.wx, onFoot.wy, onFoot.ws, originS, originX, originY, this._v1);
          this.charVisual.root.position.copy(this._v1);
          this.charVisual.root.rotation.set(0, onFoot.facingYaw ?? onFoot.yaw, 0);
        }
      }

      if (onFoot.distToBike > 5.0) {
        this.bikeBeaconMesh.visible = true;
        const bobY = 2.6 + Math.sin(timeSec * 4.5) * 0.3;
        worldAbsToLocal(
          onFoot.parkedBike.wx,
          onFoot.parkedBike.wy + bobY,
          onFoot.parkedBike.ws,
          originS,
          originX,
          originY,
          this._v1
        );
        this.bikeBeaconMesh.position.copy(this._v1);
        this.bikeBeaconMesh.rotation.y = timeSec * 2.5;
      } else {
        this.bikeBeaconMesh.visible = false;
      }
    } else {
      if (this.charVisual) {
        this.charVisual.setTacticalStance('stand', false, false);
        this.charVisual.root.visible = false;
        this.charVisual.root.matrixWorldAutoUpdate = false;
        this.charVisual.fpHandGroup.visible = false;
      }
      this.bikeBeaconMesh.visible = false;
    }

    // 5. Particles, 3D hit popups, supersonic nitro sparks & off-road dust
    this.worldVfx.updateParticlesAndPopups(dt, originS, originX, originY);
    const localBikeVisible = Boolean(this.bikeMap.get(local.id)?.root.visible);
    this.worldVfx.updateHighSpeedAndOffroadVfx(local, onFoot, localBikeVisible, this.cameraRig.cameraMode, dt);

    // 6. Camera rig (arcade chase / free-roam / 1P handlebar cockpit / on-foot 1P & 3P with occlusion & speed FOV)
    const localBikeVis = !onFoot?.active ? this.bikeMap.get(local.id) ?? null : null;
    this.cameraRig.update(
      this.camera,
      local,
      originS,
      originX,
      originY,
      dt,
      onFoot,
      traffic,
      voxels,
      timeSec,
      localBikeVis
    );

    // 6b. Brief ceremonial overhead reveal flyover when entering the Ancient Relic Arena
    if (this.relicArenaSceneActive && this.relicIntroCamActive) {
      this.applyRelicIntroCamera(dt, onFoot);
    }

    // 7. Shared PBR world uniforms, grass, sky & texel-snapped sun shadow frustum
    if (isHq) {
      const targetZ = onFoot?.active ? 0 : -14;
      const isSunsetWeather = weather?.current === 'sunset';
      const sunOffY = isSunsetWeather ? 26 : HQ_SUN_OFFSET_Y;
      this.sunLight.target.position.set(0, 0, targetZ);
      this.sunLight.position.set(HQ_SUN_OFFSET_X, sunOffY, targetZ + HQ_SUN_OFFSET_Z);
      this._syncedSunDir.set(HQ_SUN_OFFSET_X, sunOffY, HQ_SUN_OFFSET_Z).normalize();
      this.rimLight.target.position.set(0, 0, targetZ);

      const curWeather = weather?.current ?? 'clear';
      let cloudShadowStrength =
        curWeather === 'clear'
          ? 0.17
          : curWeather === 'sunset'
            ? 0.14
            : curWeather === 'snow'
              ? 0.12
              : curWeather === 'storm'
                ? 0.10
                : 0.05;
      if (biome === 3) {
        cloudShadowStrength *= 0.42;
      }
      const isFootMode = Boolean(onFoot?.active);
      if (isFootMode !== this.lastShadowOnFoot) {
        this.lastShadowOnFoot = isFootMode;
        const halfExtent = isFootMode ? 26 : 31;
        this.sunLight.shadow.camera.left = -halfExtent;
        this.sunLight.shadow.camera.right = halfExtent;
        this.sunLight.shadow.camera.top = halfExtent;
        this.sunLight.shadow.camera.bottom = -halfExtent;
        this.sunLight.shadow.camera.updateProjectionMatrix();
        this.renderer.shadowMap.needsUpdate = true;
      }

      this.snapShadowFrustumToTexels(originX, originY, originS);

      const wetTarget =
        curWeather === 'storm' ? 1.0 : curWeather === 'fog' ? 0.22 : curWeather === 'snow' ? 0.18 : 0.0;
      this.wpbrWetness += (wetTarget - this.wpbrWetness) * Math.min(1, dt * 0.35);
      updateWorldPbrUniforms(originX, originY, originS, this.wpbrWetness);

      const windX = weather?.windX ?? 0;
      updateZeldaWorldUniforms(originX, originY, originS, timeSec, cloudShadowStrength, 4.2 + windX * 0.45, 2.6);

      if (!this.relicArenaSceneActive) {
        const grassDistMoved =
          Number.isFinite(this.grassAnchorX) && Number.isFinite(this.grassAnchorS)
            ? Math.hypot(originX - this.grassAnchorX, signedTrackDelta(originS, this.grassAnchorS))
            : Infinity;
        const needGrassRebuild =
          grassDistMoved >= 5.25 ||
          biome !== this.grassLastBiome ||
          this.qualityTier !== this.grassLastTier ||
          timeSec - this.grassLastUpdateSec >= 0.45;
        if (needGrassRebuild) {
          this.zeldaGrass.update(
            originS,
            originX,
            originY,
            this.camera,
            this.qualityTier,
            biome,
            this.smoothTerrainTint,
            this.fog,
            this.sunLight,
            this.hemiLight,
            daylight,
            windX
          );
          this.grassAnchorX = originX;
          this.grassAnchorS = originS;
          this.grassBaseSnapX = this.zeldaGrass.group.position.x + originX;
          this.grassBaseSnapS = wrapTrackS(originS - this.zeldaGrass.group.position.z);
          this.grassLastBiome = biome;
          this.grassLastTier = this.qualityTier;
          this.grassLastUpdateSec = timeSec;
        } else {
          this.zeldaGrass.group.position.set(
            this.grassBaseSnapX - originX,
            -originY,
            -signedTrackDelta(this.grassBaseSnapS, originS)
          );
        }

        this.zeldaSky.update(
          this.camera.position,
          originX,
          originS,
          biome,
          weather,
          this.fog.color,
          dt,
          timeSec,
          this.qualityTier,
          this._syncedSunDir
        );
      }
    } else {
      this.skyDome.position.copy(this.camera.position);
      if (this.skyDomeBlend.visible) {
        this.skyDomeBlend.position.copy(this.camera.position);
      }
    }

    // 8. Headlight beam & 3D weather precipitation
    if (weather) {
      this.worldVfx.updateHeadlightBeam(local, originS, originX, originY, weather);
      this.worldVfx.updateWeatherPrecipitation(
        weather,
        onFoot?.active ? onFoot.moveSpeed : local.speed,
        dt,
        timeSec,
        this.qualityTier,
        this.visualStyle
      );
    }

    // 9. GPU VFX pipelines & auto-quality governor
    this.worldVfx.updateGpuPipelines(local, itemVisuals, onFoot, dt, timeSec);
    if (trackFramePerformance) this.perfQuality.update(dt, true);

    // Shadow-map update cadence
    this.shadowFrameCounter++;
    if (
      this.renderer.shadowMap.enabled &&
      ((onFoot?.active && this.qualityTier >= 1) ||
        (this.qualityTier === 0
          ? (this.shadowFrameCounter & 3) === 0
          : (this.shadowFrameCounter & 1) === 0))
    ) {
      this.renderer.shadowMap.needsUpdate = true;
    }

    if (this.combatPushTime > 0) {
      this.combatPushTime = Math.max(0, this.combatPushTime - dt);
      this.camera.getWorldDirection(this._vfxTmp2);
      this.camera.position.addScaledVector(this._vfxTmp2, Math.sin((this.combatPushTime / 0.22) * Math.PI) * 0.12);
    }

    for (const [id, remaining] of this.combatFlashes) {
      const footRoot = id === this.localRiderId ? this.charVisual?.root : this.remoteCharMap.get(id)?.root;
      const bike = this.bikeMap.get(id) as unknown as { riderGroup: THREE.Group } | undefined;
      const root = footRoot?.visible ? footRoot : id === this.localRiderId && onFoot?.active ? null : bike?.riderGroup;
      root?.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (!mesh.isMesh || !mesh.material) return;
        this.combatFlashRestore.push({ mesh, material: mesh.material });
        mesh.material = this.combatFlashMaterial;
      });
      if (remaining <= dt) this.combatFlashes.delete(id);
      else this.combatFlashes.set(id, remaining - dt);
    }
    try {
      this.worldVfx.renderPost(dt);
    } finally {
      for (const entry of this.combatFlashRestore) entry.mesh.material = entry.material;
      this.combatFlashRestore.length = 0;
    }
  }

  private applyRelicIntroCamera(dt: number, onFoot?: OnFootState): void {
    const stepMul =
      this.relicIntroCamElapsed > 0.45 && onFoot?.active && onFoot.moveSpeed > 1.2 ? 2.6 : 1.0;
    this.relicIntroCamElapsed += Math.min(dt, 0.08) * stepMul;

    const baseFov = this.camera.fov;
    if (this.relicIntroCamElapsed >= RELIC_INTRO_TOTAL_SEC) {
      this.relicIntroCamActive = false;
      return;
    }

    this._introBasePos.copy(this.camera.position);
    this._introBaseQuat.copy(this.camera.quaternion);

    // Slow ceremonial isometric-tilt orbital glide high above the altar & 3 stone bridges
    const arcRaw = Math.min(1, this.relicIntroCamElapsed / (RELIC_INTRO_HOLD_SEC + RELIC_INTRO_RETURN_SEC * 0.45));
    const arcT = arcRaw * arcRaw * (3 - 2 * arcRaw);

    const anchor = this.vfxWorldRoot.position;
    this._introCamPos.set(
      anchor.x + THREE.MathUtils.lerp(-14.5, -5.5, arcT),
      anchor.y + THREE.MathUtils.lerp(17.5, 14.2, arcT),
      anchor.z + THREE.MathUtils.lerp(-10.5, -3.5, arcT)
    );
    this._introLookPos.set(
      anchor.x + THREE.MathUtils.lerp(0.6, 0.0, arcT),
      anchor.y + THREE.MathUtils.lerp(0.2, 0.9, arcT),
      anchor.z + THREE.MathUtils.lerp(12.0, 10.2, arcT)
    );

    this._introLookMat.lookAt(this._introCamPos, this._introLookPos, this.camera.up);
    this._introCamQuat.setFromRotationMatrix(this._introLookMat);

    // Hold overhead during the reveal climax, then quintic-glide seamlessly back to 3rd-person
    let blend = 1.0;
    let returnArcLift = 0;
    if (this.relicIntroCamElapsed > RELIC_INTRO_HOLD_SEC) {
      const r = Math.min(1, (this.relicIntroCamElapsed - RELIC_INTRO_HOLD_SEC) / RELIC_INTRO_RETURN_SEC);
      const ease = r * r * r * (r * (r * 6 - 15) + 10);
      blend = 1.0 - ease;
      returnArcLift = Math.sin(r * Math.PI) * 1.4;
    }

    this.camera.position.lerpVectors(this._introBasePos, this._introCamPos, blend);
    this.camera.position.y += returnArcLift;
    this.camera.quaternion.copy(this._introBaseQuat).slerp(this._introCamQuat, blend);

    const targetFov = baseFov + 5.5 * blend;
    if (Math.abs(this.camera.fov - targetFov) > 0.02) {
      this.camera.fov = targetFov;
      this.camera.updateProjectionMatrix();
    }
  }

  private updateRiders(
    riders: RiderRenderState[],
    originS: number,
    originX: number,
    originY: number,
    dt: number,
    timeSec: number
  ): void {
    const activeIds = this.activeRiderIds;
    activeIds.clear();
    const activeFootIds = this.activeRemoteFootIds;
    activeFootIds.clear();
    this.worldVfx.palmFanGusts.beginFrame();
    const f = this._f;
    const pos = this._v1;

    for (let i = 0; i < riders.length; i++) {
      const r = riders[i];
      activeIds.add(r.id);
      let vis = this.bikeMap.get(r.id);
      if (!vis) {
        const palIdx = Math.abs(r.colorIdx);
        vis = new BikeVisual(BIKE_PALETTES[palIdx % BIKE_PALETTES.length], !r.isLocal);
        vis.setPalette(palIdx, r.isBot, r.deliveryRole ?? null, r.avatarIdx);
        if (this.hqModelsApplied && this.hqBank) {
          vis.setHqMode(true, this.hqBank);
        }
        this.scene.add(vis.root);
        this.bikeMap.set(r.id, vis);
      }

      const useWorldBikePos =
        (r.freeRoam === true || r.onFoot === true) &&
        r.worldX !== undefined &&
        r.worldY !== undefined &&
        r.worldS !== undefined;
      const bikeS = useWorldBikePos ? r.worldS! : r.s;
      const bikeDs = signedTrackDelta(bikeS, originS);
      const bikeDx = useWorldBikePos ? Math.abs(r.worldX! - originX) : 0;
      if (this.relicArenaSceneActive || bikeDs < -140 || bikeDs > 320 || bikeDx > 320) {
        vis.root.visible = false;
        vis.root.matrixWorldAutoUpdate = false;
      } else {
        vis.root.visible = true;
        vis.root.matrixWorldAutoUpdate = true;
        vis.setDistanceLod(Math.hypot(bikeDs, bikeDx));
        if (useWorldBikePos) {
          worldAbsToLocal(r.worldX!, r.worldY!, r.worldS!, originS, originX, originY, pos);
          vis.root.position.copy(pos);
          this._euler.set(0, r.heading ?? 0, 0);
          vis.root.quaternion.setFromEuler(this._euler);
        } else {
          sampleRoadFrame(r.s, f);
          roadFrameToLocalWorld(f, r.s, r.x, 0, originS, originX, originY, pos);
          vis.root.position.copy(pos);
          setRoadBasisQuaternion(f, vis.root.quaternion);
        }
        vis.setFirstPersonCockpit(Boolean(r.isLocal && !r.onFoot && this.cameraRig.cameraMode === 2));
        vis.updateVisuals(r, timeSec);
        if (!r.onFoot && !r.crashed && r.weapon === PALM_FAN_WEAPON_ID && r.attackSide !== 0) {
          this.worldVfx.palmFanGusts.show(
            vis.root.position,
            vis.root.quaternion,
            r.attackPhase,
            r.attackSide,
            useWorldBikePos ? 0 : r.y
          );
        }
      }

      const footSwing = r.footSwing ?? 0;
      if (
        r.onFoot &&
        r.footFanSwing &&
        footSwing > 0 &&
        r.footWx !== undefined &&
        r.footWy !== undefined &&
        r.footWs !== undefined
      ) {
        worldAbsToLocal(r.footWx, r.footWy, r.footWs, originS, originX, originY, pos);
        this._euler.set(0, r.footYaw ?? 0, 0);
        this._q.setFromEuler(this._euler);
        this.worldVfx.palmFanGusts.show(pos, this._q, 1 - footSwing / ON_FOOT_SWING_SEC, 0);
      }

      // Remote player & AI bot on-foot walking/building character visual + floating nameplate
      if (
        !r.isLocal &&
        r.onFoot === true &&
        r.footWx !== undefined &&
        r.footWy !== undefined &&
        r.footWs !== undefined &&
        Number.isFinite(r.footWx) &&
        Number.isFinite(r.footWy) &&
        Number.isFinite(r.footWs)
      ) {
        activeFootIds.add(r.id);
        let charVis = this.remoteCharMap.get(r.id);
        if (!charVis) {
          if (!this.charVisualCtor) {
            this.ensureCharVisualLoaded();
            continue;
          }
          charVis = new this.charVisualCtor();
          if (this.hqModelsApplied && this.hqBank) {
            charVis.setHqMode(true, this.hqBank);
          }
          this.scene.add(charVis.root);
          this.remoteCharMap.set(r.id, charVis);
        }

        let anim = this.remoteCharAnim.get(r.id);
        let instVy = 0;
        const hasSyncedVel =
          r.footVx !== undefined &&
          r.footVs !== undefined &&
          Number.isFinite(r.footVx) &&
          Number.isFinite(r.footVs);
        if (!anim) {
          const initSpd = hasSyncedVel ? Math.min(14, Math.hypot(r.footVx!, r.footVs!)) : 0;
          const initVy =
            r.footVy !== undefined && Number.isFinite(r.footVy)
              ? THREE.MathUtils.clamp(r.footVy, -26, 16)
              : 0;
          anim = {
            lastWx: r.footWx,
            lastWy: r.footWy,
            lastWs: r.footWs,
            smoothSpeed: initSpd,
            smoothVy: initVy,
            lastEmote: null,
            lastEmoteSeq: 0,
            lastHp: r.hp,
          };
          this.remoteCharAnim.set(r.id, anim);
        } else if (dt > 0.0001) {
          const stepDist = Math.hypot(r.footWx - anim.lastWx, signedTrackDelta(r.footWs, anim.lastWs));
          const posSpeed = Math.min(14, stepDist / dt);
          const instSpeed = hasSyncedVel ? Math.min(14, Math.hypot(r.footVx!, r.footVs!)) : posSpeed;
          const targetSpd = hasSyncedVel ? instSpeed * 0.72 + posSpeed * 0.28 : posSpeed;
          anim.smoothSpeed += (targetSpd - anim.smoothSpeed) * (1 - Math.exp(-16 * dt));
          if (anim.smoothSpeed < 0.06 && targetSpd < 0.06) anim.smoothSpeed = 0;

          instVy =
            r.footVy !== undefined && Number.isFinite(r.footVy)
              ? THREE.MathUtils.clamp(r.footVy, -26, 16)
              : THREE.MathUtils.clamp((r.footWy - anim.lastWy) / dt, -26, 16);
          anim.smoothVy += (instVy - anim.smoothVy) * (1 - Math.exp(-18 * dt));
          if (Math.abs(anim.smoothVy) < 0.1 && Math.abs(instVy) < 0.1) anim.smoothVy = 0;
          anim.lastWx = r.footWx;
          anim.lastWy = r.footWy;
          anim.lastWs = r.footWs;
        }

        const footDs = signedTrackDelta(r.footWs, originS);
        const footDx = Math.abs(r.footWx - originX);
        if (Math.abs(footDs) > 260 || footDx > 260) {
          charVis.root.visible = false;
          charVis.root.matrixWorldAutoUpdate = false;
          anim.lastHp = r.hp;
        } else {
          charVis.root.visible = true;
          charVis.root.matrixWorldAutoUpdate = true;
          charVis.setAvatar(r.avatarIdx, r.isBot ? null : getPeerCustomSkin(r.id));
          const rawBlock = r.footBlock !== undefined ? Math.trunc(r.footBlock) : 3;
          const blockId = (rawBlock >= 1 && rawBlock <= 10 ? rawBlock : 3) as BlockType;
          charVis.setHeldBlock(blockId);
          charVis.setWeapon(r.weapon);
          charVis.setTacticalStance(r.stance ?? 'stand', Boolean(r.sliding), Boolean(r.rolling));
          const remoteEmote = r.emote ?? null;
          const remoteEmoteSeq = r.emoteSeq ?? 0;
          if (remoteEmote !== null) {
            if (remoteEmote !== anim.lastEmote || remoteEmoteSeq !== anim.lastEmoteSeq) {
              charVis.playEmote(remoteEmote);
              anim.lastEmote = remoteEmote;
              anim.lastEmoteSeq = remoteEmoteSeq;
            }
          } else if (anim.lastEmote !== null) {
            charVis.playEmote(null);
            anim.lastEmote = null;
            anim.lastEmoteSeq = remoteEmoteSeq;
          }
          if (anim.lastHp - r.hp >= 8) {
            charVis.triggerHitReaction(anim.lastHp - r.hp >= 22);
          }
          anim.lastHp = r.hp;
          const remoteGroundY = openWorldGroundY(r.footWx, r.footWs);
          const remoteClearance = Math.max(0, r.footWy - remoteGroundY);
          const remoteGrounded =
            r.footGrounded !== undefined
              ? r.footGrounded
              : Math.abs(anim.smoothVy) < 0.75 &&
                (remoteClearance < 0.16 || Math.abs(instVy) < 0.25);
          const footSwingTimer = Math.max(
            r.footSwing ?? 0,
            r.attackSide !== 0 && r.attackPhase > 0 ? (1 - r.attackPhase) * 0.24 : 0
          );
          charVis.updateAnimation(
            r.footWalkPhase ?? 0,
            anim.smoothSpeed,
            footSwingTimer,
            timeSec,
            false,
            remoteGrounded,
            anim.smoothVy,
            remoteGrounded ? 0 : remoteClearance,
            r.wandSlow ?? 0,
            r.wandCollapse ?? 0,
            r.wandCollapseElapsed
          );
          worldAbsToLocal(r.footWx, r.footWy, r.footWs, originS, originX, originY, pos);
          charVis.root.position.copy(pos);
          charVis.root.rotation.set(0, r.footYaw ?? 0, 0);
          let plateName = r.name;
          let plateAccent: string | undefined = undefined;
          if (r.isBot && r.personality) {
            const tag =
              getLang() === 'en'
                ? BOT_PERSONALITY_TAGS_EN[r.personality]
                : BOT_PERSONALITY_TAGS_ZH[r.personality];
            const shortName = r.name.replace(/^BOT_/, '').slice(0, 8);
            plateName = `${shortName}·${tag}`;
            plateAccent = BOT_PERSONALITY_ACCENTS[r.personality];
          }
          charVis.setNameplate(plateName, false, r.avatarIdx, r.id, r.hp, plateAccent);
        }
      }
    }

    this.worldVfx.palmFanGusts.endFrame();

    for (const [id, vis] of this.bikeMap) {
      if (!activeIds.has(id)) {
        this.scene.remove(vis.root);
        vis.dispose();
        this.bikeMap.delete(id);
      }
    }

    for (const [id, charVis] of this.remoteCharMap) {
      if (!activeFootIds.has(id)) {
        this.scene.remove(charVis.root);
        charVis.dispose();
        this.remoteCharMap.delete(id);
        this.remoteCharAnim.delete(id);
      }
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.canvasResizeObserver?.disconnect();
    this.canvasResizeObserver = null;

    const openWorldScene = this.openWorldRoot as unknown as THREE.Scene;
    this.terrainRoad.dispose(openWorldScene);
    this.scenery.dispose(openWorldScene);
    this.worldOverlays.dispose(openWorldScene);
    this.trafficAnimals.dispose(openWorldScene);
    this.worldVfx.dispose(this.scene);

    for (const vis of this.bikeMap.values()) {
      this.scene.remove(vis.root);
      vis.dispose();
    }
    this.bikeMap.clear();
    for (const charVis of this.remoteCharMap.values()) {
      this.scene.remove(charVis.root);
      charVis.dispose();
    }
    this.remoteCharMap.clear();
    this.remoteCharAnim.clear();

    this.disposed = true;
    this.scene.remove(
      this.openWorldRoot,
      this.skyDome,
      this.skyDomeBlend,
      this.zeldaSky.group
    );
    if (this.charVisual) {
      this.scene.remove(this.charVisual.root);
      this.camera.remove(this.charVisual.fpHandGroup);
      this.charVisual.dispose();
      this.charVisual = null;
    }
    this.skyDome.geometry.dispose();
    this.skyDomeMat.dispose();
    this.skyDomeBlend.geometry.dispose();
    this.skyDomeBlendMat.dispose();
    this.bikeBeaconMesh.geometry.dispose();
    (this.bikeBeaconMesh.material as THREE.Material).dispose();
    this.combatFlashMaterial.dispose();
    this.pbrEnvMap.dispose();
    this.renderer.dispose();
  }
}
