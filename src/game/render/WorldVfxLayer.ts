import * as THREE from 'three';
import {
  CURB_WIDTH,
  ROAD_HALF_WIDTH,
  RoadFrame,
  WorldAbsPos,
  openWorldGroundY,
  roadFrameToLocalWorld,
  roadToLocalWorld,
  roadToWorldAbs,
  roadX,
  sampleRoadFrame,
  signedTrackDelta,
  worldAbsToLocal,
  wrapTrackS,
} from '../RoadMath';
import { getPixelAtlas } from '../PixelTextures';
import {
  cloneHqPoliceChopper,
  ensureHqPoliceChopperLoaded,
  type HqAssetBank,
} from '../HqAssets';
import { setZeldaToonSpecular } from '../ZeldaToon';
import { MAX_INTERCEPTORS, type ItemVisuals } from '../ItemSystem';
import {
  PURSUIT_FLASHBANG_CAPACITY,
  PURSUIT_PATROL_CAPACITY,
  PURSUIT_ROADBLOCK_BARRIER_CAPACITY,
  PURSUIT_ROADBLOCK_CAR_CAPACITY,
  PURSUIT_SPIKE_CAPACITY,
  type PatrolVisual,
  type PursuitRenderSnapshot,
} from '../../gameplay/StreetPursuit';
import type { OnFootState } from '../OnFootController';
import type { RiderRenderState } from '../types';
import type { WeatherRenderSnapshot } from '../WeatherSystem';
import type { AimIndicator, ZoneIndicator } from '../../vfx/core/AimIndicators';
import { DustMotes } from '../../vfx/core/DustMotes';
import { GroundDecals } from '../../vfx/core/GroundDecals';
import {
  ItemGlslVfx,
  type ItemAuraTrailState,
  type ItemBombWarningInput,
  type ItemRocketTrailInput,
} from '../../vfx/core/ItemGlslVfx';
import { LightPool } from '../../vfx/core/LightPool';
import { PalmFanGusts } from '../../vfx/core/PalmFanGusts';
import { ParticleEngine } from '../../vfx/core/ParticleEngine';
import { QUALITY_PROFILES as VFX_QUALITY_PROFILES } from '../../vfx/core/PerformanceQuality';
import type { ParticleChannel, VfxCoreContext } from '../../vfx/core/VfxContext';
import { VfxPostProcessing } from '../../vfx/core/VfxPostProcessing';
import type { AbilityHitZone, AimMode, QualityLevel } from '../../vfx/types';
import {
  type CameraMode,
  MAX_PARTICLES,
  MAX_WEATHER_DROPS,
  QUALITY_PROFILES,
  type VisualStyle,
  createRoadFrameScratch,
  makeInstanced,
  mergeBoxGeometries,
  placeItemOnSurface,
  setRoadBasisQuaternion,
} from './RenderShared';

const MAX_POPUPS = 14;

interface Particle {
  active: boolean;
  s: number;
  x: number;
  y: number;
  vs: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: THREE.Color;
  gravity: number;
}

interface HitPopup {
  sprite: THREE.Sprite;
  active: boolean;
  s: number;
  x: number;
  y: number;
  life: number;
  maxLife: number;
}

interface WeatherDrop {
  rx: number;
  ry: number;
  rz: number;
  phase: number;
  speedMul: number;
}

/**
 * Owns the floating-origin GPU VFX pipeline, post-processing, explosions, speed lines,
 * nitro trails, off-road debris, pixel particles, 3D comic popups, item/hazard pickups,
 * pursuit patrol visuals, ground decals, headlight beam, and 3D weather precipitation.
 * Zero per-frame heap allocations.
 */
export class WorldVfxLayer {
  readonly vfxWorldRoot = new THREE.Group();
  readonly palmFanGusts = new PalmFanGusts();

  private readonly camera: THREE.PerspectiveCamera;
  private readonly vfxPost: VfxPostProcessing;
  private readonly lightPool: LightPool;
  private readonly dustMotes: DustMotes;
  private readonly particleEngine: ParticleEngine;
  private readonly groundDecals: GroundDecals;
  private aimIndicator: AimIndicator | null = null;
  private zoneIndicator: ZoneIndicator | null = null;
  private aimIndicatorsLoading: Promise<void> | null = null;
  private aimPreviewWanted = false;
  private disposed = false;
  private readonly itemGlslVfx: ItemGlslVfx;
  private readonly vfxContext: VfxCoreContext;

  private abilityHitHandler: ((zone: AbilityHitZone) => void) | null = null;
  private vfxSfxHandler: ((kind: string) => void) | null = null;

  // Floating-origin VFX anchor
  private vfxAnchorX = 0;
  private vfxAnchorY = 0;
  private vfxAnchorS = 0;
  private vfxAnchorInitialized = false;
  private lastOriginX = 0;
  private lastOriginY = 0;
  private lastOriginS = 0;

  // High-speed supersonic twin-exhaust GLSL afterburner & off-road dust state
  private readonly nitroJetGroup = new THREE.Group();
  private readonly nitroJetOuterMat: THREE.ShaderMaterial;
  private readonly nitroJetCoreMat: THREE.ShaderMaterial;
  private nitroJetIntensity = 0;
  private nitroSparkAccum = 0;
  private offroadDustAccum = 0;
  private smoothSpeedIntensity = 0;

  // Headlight beam & 3D weather precipitation
  private readonly headlightBeam: THREE.Mesh;
  private readonly headlightBeamMat: THREE.MeshBasicMaterial;
  private readonly weatherDropsInst: THREE.InstancedMesh;
  private readonly weatherDropsMat: THREE.MeshBasicMaterial;
  private readonly weatherDrops: WeatherDrop[] = [];
  private lastWeatherDropCount = 0;

  // Pixel particle pool & 3D hit popups
  private readonly particles: Particle[] = [];
  private readonly particleInst: THREE.InstancedMesh;
  private lastParticleCount = 0;
  private readonly popups: HitPopup[] = [];

  // Instanced powerup & hazard visuals
  private readonly pixelCrateGeo: THREE.BufferGeometry;
  private readonly pixelCrateMat: THREE.Material;
  private readonly pixelInterceptorGeo: THREE.BufferGeometry;
  private readonly pixelInterceptorMat: THREE.Material;
  private readonly crateInst: THREE.InstancedMesh;
  private readonly rocketInst: THREE.InstancedMesh;
  private readonly jetInst: THREE.InstancedMesh;
  private readonly bombInst: THREE.InstancedMesh;
  private readonly warningRingInst: THREE.InstancedMesh;
  private readonly interceptorInst: THREE.InstancedMesh;
  private readonly policeLightRedInst: THREE.InstancedMesh;
  private readonly policeLightBlueInst: THREE.InstancedMesh;
  private readonly policeGlowRedInst: THREE.InstancedMesh;
  private readonly policeGlowBlueInst: THREE.InstancedMesh;
  private readonly roadblockBarrierInst: THREE.InstancedMesh;
  private readonly chopperGroup: THREE.Group;
  private readonly chopperBodyMesh: THREE.Mesh;
  private readonly chopperMainRotor: THREE.Mesh;
  private readonly chopperTailRotor: THREE.Mesh;
  private hqChopperGroup: THREE.Group | null = null;
  private hqChopperMainRotor: THREE.Object3D | null = null;
  private hqChopperTailRotor: THREE.Object3D | null = null;
  private hqAssetBank: HqAssetBank | null = null;
  private useHqModels = false;
  private readonly chopperRedStrobe: THREE.Mesh;
  private readonly chopperBlueStrobe: THREE.Mesh;
  private readonly chopperBeamMesh: THREE.Mesh;
  private readonly chopperBeamMat: THREE.MeshBasicMaterial;
  private readonly chopperSpotDisc: THREE.Mesh;
  private readonly chopperSpotMat: THREE.MeshBasicMaterial;
  private readonly trapInst: THREE.InstancedMesh;
  private readonly bananaInst: THREE.InstancedMesh;
  private readonly sniperLaserLine: THREE.Line;
  private readonly sniperLaserPos: Float32Array;
  private readonly sniperLaserMat: THREE.LineBasicMaterial;
  private lastCrateCount = 0;
  private lastRocketCount = 0;
  private lastJetCount = 0;
  private lastBombCount = 0;
  private lastInterceptorCount = 0;
  private lastPoliceLightCount = 0;
  private lastRoadblockBarrierCount = 0;
  private lastTrapCount = 0;
  private lastBananaCount = 0;

  // Reusable scratch objects (zero GC per frame)
  private readonly _f: RoadFrame = createRoadFrameScratch();
  private readonly _raycaster = new THREE.Raycaster();
  private readonly _ndc2 = new THREE.Vector2();
  private readonly _rayPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly _rayHit = new THREE.Vector3();
  private readonly _v1 = new THREE.Vector3();
  private readonly _vfxTmp = new THREE.Vector3();
  private readonly _vfxTmp2 = new THREE.Vector3();
  private readonly _vfxDir = new THREE.Vector3();
  private readonly _q = new THREE.Quaternion();
  private readonly _euler = new THREE.Euler();
  private readonly _scale = new THREE.Vector3();
  private readonly _m4 = new THREE.Matrix4();
  private readonly _dummy = new THREE.Object3D();
  private readonly _tmpColor = new THREE.Color();
  private readonly _absTmp: WorldAbsPos = { wx: 0, wy: 0, ws: 0 };
  private readonly _rocketTrailPool: ItemRocketTrailInput[] = Array.from({ length: 8 }, () => ({
    position: new THREE.Vector3(),
    velocity: new THREE.Vector3(),
  }));
  private readonly _rocketTrailActive: ItemRocketTrailInput[] = [];
  private readonly _bombWarnPool: ItemBombWarningInput[] = Array.from({ length: 16 }, () => ({
    position: new THREE.Vector3(),
    groundY: 0,
    fuseRatio: 0,
    radius: 4.5,
  }));
  private readonly _bombWarnActive: ItemBombWarningInput[] = [];
  private readonly _turboPos = new THREE.Vector3();
  private readonly _magnetPos = new THREE.Vector3();
  private readonly _bikeTrailPos = new THREE.Vector3();
  private readonly _bikeTrailFwd = new THREE.Vector3();
  private readonly _itemAuraState: ItemAuraTrailState = {};

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    initialVfxQuality: QualityLevel,
    onShake: (intensity: number, duration?: number) => void
  ) {
    this.camera = camera;
    const atlas = getPixelAtlas();

    // Headlight beam for low-visibility weather
    const beamGeo = new THREE.PlaneGeometry(5.8, 26.0);
    beamGeo.rotateX(-Math.PI / 2);
    beamGeo.translate(0, 0, -13.4);
    this.headlightBeamMat = new THREE.MeshBasicMaterial({
      map: atlas.headlightBeam,
      color: 0xfff5d4,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
    });
    this.headlightBeam = new THREE.Mesh(beamGeo, this.headlightBeamMat);
    this.headlightBeam.visible = false;
    scene.add(this.headlightBeam);

    // Instanced 3D weather precipitation pool
    const dropGeo = new THREE.BoxGeometry(1, 1, 1);
    this.weatherDropsMat = new THREE.MeshBasicMaterial({
      color: 0xcce8ff,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
    });
    this.weatherDropsInst = new THREE.InstancedMesh(dropGeo, this.weatherDropsMat, MAX_WEATHER_DROPS);
    this.weatherDropsInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.weatherDropsInst.frustumCulled = false;
    this.weatherDropsInst.count = 0;
    scene.add(this.weatherDropsInst);
    for (let i = 0; i < MAX_WEATHER_DROPS; i++) {
      this.weatherDrops.push({
        rx: (Math.random() - 0.5) * 44,
        ry: Math.random() * 18,
        rz: -2 - Math.random() * 48,
        phase: Math.random() * Math.PI * 2,
        speedMul: 0.78 + Math.random() * 0.48,
      });
    }

    // Instanced powerup crates, projectiles, bomber jets, bombs, police interceptors & road hazards
    const crateGeo = new THREE.BoxGeometry(1.18, 1.18, 1.18);
    const crateMat = new THREE.MeshBasicMaterial({ map: atlas.crate });
    this.pixelCrateGeo = crateGeo;
    this.pixelCrateMat = crateMat;
    this.crateInst = makeInstanced(scene, crateGeo, crateMat, 16);

    const rocketGeo = mergeBoxGeometries(
      [
        { w: 0.24, h: 0.24, d: 1.05, x: 0, y: 0, z: 0, colorHex: 0xedf2f4 },
        { w: 0.3, h: 0.3, d: 0.38, x: 0, y: 0, z: -0.68, colorHex: 0xff2a54 },
        { w: 0.56, h: 0.08, d: 0.34, x: 0, y: 0, z: 0.42, colorHex: 0xffb703 },
        { w: 0.08, h: 0.56, d: 0.34, x: 0, y: 0, z: 0.42, colorHex: 0xffb703 },
      ],
      true
    );
    this.rocketInst = makeInstanced(scene, rocketGeo, new THREE.MeshBasicMaterial({ vertexColors: true }), 8);

    const jetGeo = mergeBoxGeometries(
      [
        { w: 1.5, h: 0.85, d: 6.4, x: 0, y: 0, z: 0, colorHex: 0x3b4252 },
        { w: 8.6, h: 0.22, d: 2.2, x: 0, y: -0.05, z: 0.4, colorHex: 0x4c566a },
        { w: 1.2, h: 0.3, d: 1.4, x: -4.1, y: 0, z: 0.6, colorHex: 0xff0054 },
        { w: 1.2, h: 0.3, d: 1.4, x: 4.1, y: 0, z: 0.6, colorHex: 0xff0054 },
        { w: 0.26, h: 1.7, d: 1.5, x: 0, y: 0.9, z: 2.4, colorHex: 0xffd166 },
        { w: 0.9, h: 0.5, d: 1.6, x: 0, y: 0.55, z: -1.4, colorHex: 0x00f5d4 },
      ],
      true
    );
    this.jetInst = makeInstanced(
      scene,
      jetGeo,
      new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }),
      3
    );

    const bombGeo = mergeBoxGeometries(
      [
        { w: 0.42, h: 0.88, d: 0.42, x: 0, y: 0, z: 0, colorHex: 0x1b1d2e },
        { w: 0.62, h: 0.26, d: 0.14, x: 0, y: 0.48, z: 0, colorHex: 0xffd166 },
        { w: 0.14, h: 0.26, d: 0.62, x: 0, y: 0.48, z: 0, colorHex: 0xffd166 },
      ],
      true
    );
    this.bombInst = makeInstanced(
      scene,
      bombGeo,
      new THREE.MeshBasicMaterial({ vertexColors: true }),
      16 + PURSUIT_FLASHBANG_CAPACITY
    );

    const ringGeo = new THREE.RingGeometry(2.05, 2.75, 16);
    ringGeo.rotateX(-Math.PI / 2);
    this.warningRingInst = makeInstanced(
      scene,
      ringGeo,
      new THREE.MeshBasicMaterial({
        color: 0xff0054,
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
      16 + PURSUIT_FLASHBANG_CAPACITY
    );

    const interceptorGeo = mergeBoxGeometries(
      [
        { w: 2.2, h: 0.86, d: 4.6, x: 0, y: 0.68, z: 0, colorHex: 0x111626 },
        { w: 2.24, h: 0.26, d: 2.2, x: 0, y: 0.72, z: 0, colorHex: 0xedf2f4 },
        { w: 1.85, h: 0.66, d: 2.2, x: 0, y: 1.38, z: 0.12, colorHex: 0x1e2c42 },
        { w: 0.6, h: 0.24, d: 0.3, x: -0.36, y: 1.82, z: 0.05, colorHex: 0xff1e42 },
        { w: 0.6, h: 0.24, d: 0.3, x: 0.36, y: 1.82, z: 0.05, colorHex: 0x00b4ff },
        { w: 0.34, h: 0.56, d: 0.68, x: -1.04, y: 0.28, z: -1.36, colorHex: 0x1b1f2a },
        { w: 0.34, h: 0.56, d: 0.68, x: 1.04, y: 0.28, z: -1.36, colorHex: 0x1b1f2a },
        { w: 0.34, h: 0.56, d: 0.68, x: -1.04, y: 0.28, z: 1.36, colorHex: 0x1b1f2a },
        { w: 0.34, h: 0.56, d: 0.68, x: 1.04, y: 0.28, z: 1.36, colorHex: 0x1b1f2a },
      ],
      true
    );
    const interceptorMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    this.pixelInterceptorGeo = interceptorGeo;
    this.pixelInterceptorMat = interceptorMat;
    const maxPoliceCars =
      MAX_INTERCEPTORS + PURSUIT_PATROL_CAPACITY + PURSUIT_ROADBLOCK_CAR_CAPACITY;
    this.interceptorInst = makeInstanced(scene, interceptorGeo, interceptorMat, maxPoliceCars);

    // Enhanced LED police lightbar strobes + ground red/blue glow pools for every active cruiser
    const strobeBarGeo = new THREE.BoxGeometry(0.62, 0.28, 0.34);
    this.policeLightRedInst = makeInstanced(
      scene,
      strobeBarGeo,
      new THREE.MeshBasicMaterial({
        color: 0xff1e42,
        transparent: true,
        opacity: 0.96,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
      maxPoliceCars
    );
    this.policeLightBlueInst = makeInstanced(
      scene,
      strobeBarGeo,
      new THREE.MeshBasicMaterial({
        color: 0x00b4ff,
        transparent: true,
        opacity: 0.96,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
      maxPoliceCars
    );

    const glowDiscGeo = new THREE.CircleGeometry(3.4, 18);
    glowDiscGeo.rotateX(-Math.PI * 0.5);
    this.policeGlowRedInst = makeInstanced(
      scene,
      glowDiscGeo,
      new THREE.MeshBasicMaterial({
        color: 0xff1e42,
        transparent: true,
        opacity: 0.26,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
      maxPoliceCars
    );
    this.policeGlowBlueInst = makeInstanced(
      scene,
      glowDiscGeo,
      new THREE.MeshBasicMaterial({
        color: 0x00b4ff,
        transparent: true,
        opacity: 0.26,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
      maxPoliceCars
    );

    const roadblockBarrierGeo = mergeBoxGeometries(
      [
        // Sawhorse legs
        { w: 0.14, h: 1.05, d: 0.6, x: -1.15, y: 0.52, z: 0, colorHex: 0x1e2536 },
        { w: 0.14, h: 1.05, d: 0.6, x: 1.15, y: 0.52, z: 0, colorHex: 0x1e2536 },
        // Red & white striped upper barricade board
        { w: 0.65, h: 0.42, d: 0.14, x: -0.95, y: 0.88, z: 0, colorHex: 0xef233c },
        { w: 0.65, h: 0.42, d: 0.14, x: -0.32, y: 0.88, z: 0, colorHex: 0xf8fafc },
        { w: 0.65, h: 0.42, d: 0.14, x: 0.32, y: 0.88, z: 0, colorHex: 0xef233c },
        { w: 0.65, h: 0.42, d: 0.14, x: 0.95, y: 0.88, z: 0, colorHex: 0xf8fafc },
        // Flashing police beacons on top
        { w: 0.24, h: 0.22, d: 0.24, x: -0.95, y: 1.2, z: 0, colorHex: 0xff1e42 },
        { w: 0.24, h: 0.22, d: 0.24, x: 0.95, y: 1.2, z: 0, colorHex: 0x00b4ff },
      ],
      true
    );
    this.roadblockBarrierInst = makeInstanced(
      scene,
      roadblockBarrierGeo,
      new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }),
      PURSUIT_ROADBLOCK_BARRIER_CAPACITY
    );

    // 3-star Police Helicopter + volumetric searchlight cone (hidden unless 3 stars)
    this.chopperGroup = new THREE.Group();
    this.chopperGroup.visible = false;
    const chopperBodyGeo = mergeBoxGeometries(
      [
        // Main fuselage + white police stripe
        { w: 2.3, h: 1.65, d: 4.8, x: 0, y: 0, z: 0, colorHex: 0x111a2e },
        { w: 2.36, h: 0.36, d: 4.1, x: 0, y: -0.18, z: -0.1, colorHex: 0xf1f5f9 },
        // Tinted glass cockpit nose
        { w: 2.0, h: 1.05, d: 1.75, x: 0, y: 0.08, z: -2.55, colorHex: 0x38bdf8 },
        // Engine cowling & rotor mast
        { w: 1.2, h: 0.58, d: 2.0, x: 0, y: 1.06, z: 0.25, colorHex: 0x1e293b },
        { w: 0.28, h: 0.65, d: 0.28, x: 0, y: 1.56, z: 0.15, colorHex: 0x94a3b8 },
        // Tail boom & tail fin
        { w: 0.52, h: 0.56, d: 4.8, x: 0, y: 0.22, z: 4.6, colorHex: 0x111a2e },
        { w: 0.2, h: 1.8, d: 1.05, x: 0, y: 0.85, z: 6.75, colorHex: 0xef233c },
        { w: 1.8, h: 0.14, d: 0.6, x: 0, y: 0.25, z: 5.5, colorHex: 0xf1f5f9 },
        // Landing skids
        { w: 0.16, h: 0.14, d: 4.4, x: -1.18, y: -1.32, z: -0.1, colorHex: 0x64748b },
        { w: 0.16, h: 0.14, d: 4.4, x: 1.18, y: -1.32, z: -0.1, colorHex: 0x64748b },
        { w: 0.14, h: 0.55, d: 0.14, x: -1.18, y: -1.0, z: -1.1, colorHex: 0x475569 },
        { w: 0.14, h: 0.55, d: 0.14, x: 1.18, y: -1.0, z: -1.1, colorHex: 0x475569 },
        { w: 0.14, h: 0.55, d: 0.14, x: -1.18, y: -1.0, z: 1.1, colorHex: 0x475569 },
        { w: 0.14, h: 0.55, d: 0.14, x: 1.18, y: -1.0, z: 1.1, colorHex: 0x475569 },
      ],
      true
    );
    this.chopperBodyMesh = new THREE.Mesh(
      chopperBodyGeo,
      new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true })
    );
    this.chopperGroup.add(this.chopperBodyMesh);

    const mainRotorGeo = mergeBoxGeometries(
      [
        { w: 9.6, h: 0.08, d: 0.32, x: 0, y: 0, z: 0, colorHex: 0xdbeafe },
        { w: 0.32, h: 0.08, d: 9.6, x: 0, y: 0, z: 0, colorHex: 0x94a3b8 },
      ],
      true
    );
    this.chopperMainRotor = new THREE.Mesh(
      mainRotorGeo,
      new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.88 })
    );
    this.chopperMainRotor.position.set(0, 1.9, 0.15);
    this.chopperGroup.add(this.chopperMainRotor);

    const tailRotorGeo = mergeBoxGeometries(
      [
        { w: 0.08, h: 1.65, d: 0.16, x: 0, y: 0, z: 0, colorHex: 0xe2e8f0 },
        { w: 0.08, h: 0.16, d: 1.65, x: 0, y: 0, z: 0, colorHex: 0xe2e8f0 },
      ],
      true
    );
    this.chopperTailRotor = new THREE.Mesh(
      tailRotorGeo,
      new THREE.MeshBasicMaterial({ vertexColors: true })
    );
    this.chopperTailRotor.position.set(0.28, 1.15, 6.8);
    this.chopperGroup.add(this.chopperTailRotor);

    const strobeGeo = new THREE.BoxGeometry(0.42, 0.24, 0.42);
    this.chopperRedStrobe = new THREE.Mesh(
      strobeGeo,
      new THREE.MeshBasicMaterial({ color: 0xff1e42 })
    );
    this.chopperRedStrobe.position.set(-0.8, -0.88, -0.5);
    this.chopperBlueStrobe = new THREE.Mesh(
      strobeGeo,
      new THREE.MeshBasicMaterial({ color: 0x00b4ff })
    );
    this.chopperBlueStrobe.position.set(0.8, -0.88, -0.5);
    this.chopperGroup.add(this.chopperRedStrobe, this.chopperBlueStrobe);
    scene.add(this.chopperGroup);

    const chopperBeamGeo = new THREE.ConeGeometry(4.4, 1, 18, 1, true);
    chopperBeamGeo.translate(0, -0.5, 0);
    this.chopperBeamMat = new THREE.MeshBasicMaterial({
      color: 0xd8f8ff,
      transparent: true,
      opacity: 0.18,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.chopperBeamMesh = new THREE.Mesh(chopperBeamGeo, this.chopperBeamMat);
    this.chopperBeamMesh.frustumCulled = false;
    this.chopperBeamMesh.visible = false;
    scene.add(this.chopperBeamMesh);

    const spotGeo = new THREE.CircleGeometry(4.6, 24);
    spotGeo.rotateX(-Math.PI * 0.5);
    this.chopperSpotMat = new THREE.MeshBasicMaterial({
      color: 0xd8f8ff,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.chopperSpotDisc = new THREE.Mesh(spotGeo, this.chopperSpotMat);
    this.chopperSpotDisc.frustumCulled = false;
    this.chopperSpotDisc.visible = false;
    scene.add(this.chopperSpotDisc);

    const trapGeo = mergeBoxGeometries(
      [
        { w: 2.7, h: 0.12, d: 0.46, x: 0, y: 0.07, z: 0, colorHex: 0x2b2d42 },
        { w: 0.18, h: 0.34, d: 0.18, x: -1.05, y: 0.24, z: 0, colorHex: 0xef233c },
        { w: 0.18, h: 0.34, d: 0.18, x: -0.52, y: 0.24, z: 0, colorHex: 0xd9e0e8 },
        { w: 0.18, h: 0.34, d: 0.18, x: 0.0, y: 0.24, z: 0, colorHex: 0xef233c },
        { w: 0.18, h: 0.34, d: 0.18, x: 0.52, y: 0.24, z: 0, colorHex: 0xd9e0e8 },
        { w: 0.18, h: 0.34, d: 0.18, x: 1.05, y: 0.24, z: 0, colorHex: 0xef233c },
      ],
      true
    );
    this.trapInst = makeInstanced(
      scene,
      trapGeo,
      new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }),
      16 + PURSUIT_SPIKE_CAPACITY
    );

    const bananaGeo = mergeBoxGeometries(
      [
        { w: 0.95, h: 0.18, d: 0.32, x: 0, y: 0.12, z: 0, colorHex: 0xffe600 },
        { w: 0.32, h: 0.18, d: 0.95, x: 0, y: 0.12, z: 0, colorHex: 0xffd166 },
        { w: 0.32, h: 0.42, d: 0.32, x: 0, y: 0.32, z: 0, colorHex: 0xfff3b0 },
        { w: 0.16, h: 0.16, d: 0.16, x: 0, y: 0.56, z: 0, colorHex: 0x5c3d2e },
      ],
      true
    );
    this.bananaInst = makeInstanced(scene, bananaGeo, new THREE.MeshBasicMaterial({ vertexColors: true }), 16);

    this.sniperLaserPos = new Float32Array(6);
    const laserGeo = new THREE.BufferGeometry();
    const laserAttr = new THREE.BufferAttribute(this.sniperLaserPos, 3);
    laserAttr.setUsage(THREE.DynamicDrawUsage);
    laserGeo.setAttribute('position', laserAttr);
    this.sniperLaserMat = new THREE.LineBasicMaterial({ color: 0xff0054 });
    this.sniperLaserLine = new THREE.Line(laserGeo, this.sniperLaserMat);
    this.sniperLaserLine.frustumCulled = false;
    this.sniperLaserLine.visible = false;
    scene.add(this.sniperLaserLine);

    // Pixel particle pool
    const pGeo = new THREE.BoxGeometry(1, 1, 1);
    const pMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.particleInst = new THREE.InstancedMesh(pGeo, pMat, MAX_PARTICLES);
    this.particleInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this._tmpColor.setHex(0xffffff);
    this.particleInst.setColorAt(0, this._tmpColor);
    this.particleInst.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    this.particleInst.frustumCulled = false;
    this.particleInst.count = 0;
    scene.add(this.particleInst);
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles.push({
        active: false,
        s: 0, x: 0, y: 0,
        vs: 0, vx: 0, vy: 0,
        life: 0, maxLife: 0.4,
        size: 0.2,
        color: new THREE.Color(0xffffff),
        gravity: 9.8,
      });
    }

    // 3D pixel comic popups pool
    for (let i = 0; i < MAX_POPUPS; i++) {
      const mat = new THREE.SpriteMaterial({
        map: atlas.hitWords.POW,
        transparent: true,
        depthTest: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      scene.add(sprite);
      this.popups.push({ sprite, active: false, s: 0, x: 0, y: 0, life: 0, maxLife: 0.65 });
    }

    // Supersonic twin-exhaust GLSL afterburner jet cones
    const jetVert = /* glsl */ `
      varying vec2 vUv;
      varying float vAlong;
      void main() {
        vUv = uv;
        vAlong = clamp(1.0 - uv.y, 0.0, 1.0);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `;
    const makeJetMat = (isCore: boolean) =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        toneMapped: false,
        uniforms: {
          uTime: { value: 0 },
          uIntensity: { value: 0 },
          uTurbo: { value: 0 },
          uIsCore: { value: isCore ? 1.0 : 0.0 },
        },
        vertexShader: jetVert,
        fragmentShader: /* glsl */ `
          uniform float uTime;
          uniform float uIntensity;
          uniform float uTurbo;
          uniform float uIsCore;
          varying vec2 vUv;
          varying float vAlong;

          void main() {
            float wave = sin(vAlong * 26.0 - uTime * 54.0) * 0.5 + 0.5;
            float diamonds = pow(wave, 2.2);
            float streak = 0.72 + 0.28 * sin(vUv.x * 25.1327 + uTime * 28.0);
            float nozzleFade = smoothstep(0.0, 0.07, vAlong);
            float tipFade = pow(1.0 - vAlong, uIsCore > 0.5 ? 1.45 : 1.15);

            vec3 coreHot = mix(vec3(1.0, 0.94, 0.78), vec3(1.0, 0.62, 0.14), smoothstep(0.18, 0.78, vAlong));
            vec3 outerBlue = mix(vec3(0.28, 0.90, 1.0), vec3(0.06, 0.44, 1.0), smoothstep(0.15, 0.85, vAlong));
            vec3 outerTurbo = mix(vec3(1.0, 0.78, 0.24), vec3(1.0, 0.32, 0.10), smoothstep(0.18, 0.85, vAlong));
            vec3 outerCol = mix(outerBlue, outerTurbo, uTurbo * 0.55);

            vec3 col = uIsCore > 0.5
              ? mix(coreHot, vec3(1.0, 0.98, 0.92), diamonds * 0.65) * 2.45
              : mix(outerCol, vec3(0.75, 0.96, 1.0), diamonds * 0.42) * 1.95;

            float alpha = nozzleFade * tipFade * streak * (0.68 + 0.32 * diamonds) * uIntensity;
            if (alpha < 0.008) discard;
            gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.96));
          }
        `,
      });

    this.nitroJetOuterMat = makeJetMat(false);
    this.nitroJetCoreMat = makeJetMat(true);
    const outerJetGeo = new THREE.ConeGeometry(0.165, 1.85, 10, 1, true);
    outerJetGeo.rotateX(Math.PI / 2);
    outerJetGeo.translate(0, 0, 0.92);
    const coreJetGeo = new THREE.ConeGeometry(0.088, 1.28, 8, 1, true);
    coreJetGeo.rotateX(Math.PI / 2);
    coreJetGeo.translate(0, 0, 0.62);

    for (const side of [-0.25, 0.25]) {
      const outerMesh = new THREE.Mesh(outerJetGeo, this.nitroJetOuterMat);
      outerMesh.position.set(side, 0.44, 1.06);
      outerMesh.renderOrder = 16;
      outerMesh.frustumCulled = false;
      const coreMesh = new THREE.Mesh(coreJetGeo, this.nitroJetCoreMat);
      coreMesh.position.set(side, 0.44, 1.04);
      coreMesh.renderOrder = 17;
      coreMesh.frustumCulled = false;
      this.nitroJetGroup.add(outerMesh, coreMesh);
    }
    this.nitroJetGroup.visible = false;
    this.nitroJetGroup.frustumCulled = false;
    scene.add(this.nitroJetGroup);

    // Floating-origin VFX world root & GPU VFX + Post-Processing pipeline
    this.vfxWorldRoot.name = 'VfxWorldRoot';
    scene.add(this.vfxWorldRoot, this.palmFanGusts.group);

    const vfxScene = this.vfxWorldRoot as unknown as THREE.Scene;
    this.vfxPost = new VfxPostProcessing(renderer, scene, camera, initialVfxQuality);
    this.lightPool = new LightPool(vfxScene, 4);
    this.dustMotes = new DustMotes(scene, 1000);
    this.particleEngine = new ParticleEngine(vfxScene);
    this.groundDecals = new GroundDecals(vfxScene);

    this.vfxContext = {
      scene: vfxScene,
      camera,
      particles: this.particleEngine,
      lights: this.lightPool,
      decals: this.groundDecals,
      feedback: {
        onShake: (intensity: number, duration = 0.24) => {
          onShake(intensity, duration);
        },
        onFlash: (colorHex: number, strength: number) => {
          this.triggerFlash(colorHex, strength);
        },
        onChromaticPulse: (strength: number) => {
          this.triggerChromaticPulse(strength);
        },
        onSfx: (kind: string) => {
          this.vfxSfxHandler?.(kind);
        },
      },
      emitHitZone: (zone: AbilityHitZone) => {
        this.abilityHitHandler?.(zone);
      },
      getGroundY: (vx: number, vz: number) => this.getVfxGroundY(vx, vz),
    };
    this.itemGlslVfx = new ItemGlslVfx(this.vfxContext);
  }

  applyVisualStyle(useHqModels: boolean, bank: HqAssetBank | null): void {
    this.useHqModels = useHqModels;
    this.hqAssetBank = bank;
    this.crateInst.castShadow = useHqModels;
    if (useHqModels && bank) {
      setZeldaToonSpecular(bank.police.material, 0.36, 40, 0xf0f8ff);
      this.interceptorInst.geometry = bank.police.geometry;
      this.interceptorInst.material = bank.police.material;
      this.interceptorInst.castShadow = true;
      this.interceptorInst.receiveShadow = true;

      this.crateInst.geometry = bank.crate.geometry;
      this.crateInst.material = bank.crate.material;
    } else {
      this.interceptorInst.geometry = this.pixelInterceptorGeo;
      this.interceptorInst.material = this.pixelInterceptorMat;
      this.interceptorInst.castShadow = false;
      this.interceptorInst.receiveShadow = false;

      this.crateInst.geometry = this.pixelCrateGeo;
      this.crateInst.material = this.pixelCrateMat;
    }
    this.syncChopperVisualMode();
  }

  private syncChopperVisualMode(): void {
    const showHq = Boolean(this.useHqModels && this.hqChopperGroup);
    if (this.hqChopperGroup) this.hqChopperGroup.visible = showHq;
    this.chopperBodyMesh.visible = !showHq;
    this.chopperMainRotor.visible = !showHq;
    this.chopperTailRotor.visible = !showHq;
    if (showHq) {
      // Align red/blue strobes beneath the Blue Hawk fuselage belly/skid struts
      this.chopperRedStrobe.position.set(-0.92, -0.78, -1.65);
      this.chopperBlueStrobe.position.set(0.92, -0.78, -1.65);
    } else {
      this.chopperRedStrobe.position.set(-0.8, -0.88, -0.5);
      this.chopperBlueStrobe.position.set(0.8, -0.88, -0.5);
    }
  }

  resize(w: number, h: number, effectiveRatio: number): void {
    this.vfxPost.resize(w, h, effectiveRatio);
    this.dustMotes.setPixelRatio(effectiveRatio);
  }

  applyQualityProfile(q: QualityLevel): void {
    const prof = VFX_QUALITY_PROFILES[q];
    this.vfxPost.setQuality(q);
    this.particleEngine.setDensityScale(prof.particleDensity);
    this.dustMotes.setDensityScale(prof.dustDensity);
    this.lightPool.setIntensityScale(q === 'low' ? 0.65 : 1.0);
  }

  precompile(object: THREE.Object3D): void {
    this.vfxPost.precompile(object);
  }

  setLowHealth(amount: number): void {
    this.vfxPost.setLowHealth(amount);
  }

  setDaylightFactor(daylight: number): void {
    this.vfxPost.setDaylightFactor(daylight);
    this.dustMotes.setDaylightFactor(daylight);
  }

  setAbilityHitHandler(fn: ((zone: AbilityHitZone) => void) | null): void {
    this.abilityHitHandler = fn;
  }

  setVfxSfxHandler(fn: ((kind: string) => void) | null): void {
    this.vfxSfxHandler = fn;
  }

  getVfxContext(): VfxCoreContext {
    return this.vfxContext;
  }

  getLiveParticleCount(): number {
    return this.particleEngine.getLiveCount();
  }

  getSubsystemStatus(quality: QualityLevel): {
    postProcessing: boolean;
    dustMotes: boolean;
    particleEngine: boolean;
    aimIndicators: boolean;
    quality: QualityLevel;
  } {
    return {
      postProcessing: Boolean(this.vfxPost),
      dustMotes: Boolean(this.dustMotes),
      particleEngine: Boolean(this.particleEngine),
      aimIndicators: Boolean(this.aimIndicator && this.zoneIndicator),
      quality,
    };
  }

  emitCombatImpactParticles(
    strength: number,
    count: number,
    pos: THREE.Vector3,
    dir: THREE.Vector3
  ): void {
    this._vfxDir.copy(dir);
    if (this._vfxDir.lengthSq() < 0.0001) this._vfxDir.set(0, 0, 1);
    this._vfxDir.normalize();
    for (let i = 0; i < count; i++) {
      this._vfxTmp2
        .set(
          this._vfxDir.x + (Math.random() - 0.5) * 0.9,
          this._vfxDir.y + Math.random() * 0.8,
          this._vfxDir.z + (Math.random() - 0.5) * 0.9
        )
        .normalize()
        .multiplyScalar(2 + Math.random() * (2 + strength));
      this.particleEngine.emit({
        channel: 'debris',
        position: pos,
        velocity: this._vfxTmp2,
        color: i % 2 ? 0xffdba3 : 0xffffff,
        life: 0.24 + Math.random() * 0.2,
        size: 0.12 + strength * 0.035,
      });
    }
  }

  // =========================================================================
  // Floating-Origin VFX Coordinate Helpers
  // =========================================================================

  syncOrigin(originS: number, originX: number, originY: number): void {
    this.lastOriginX = originX;
    this.lastOriginY = originY;
    this.lastOriginS = originS;
    if (!this.vfxAnchorInitialized) {
      this.vfxAnchorX = originX;
      this.vfxAnchorY = originY;
      this.vfxAnchorS = wrapTrackS(originS);
      this.vfxAnchorInitialized = true;
    }
    this.vfxWorldRoot.position.set(
      this.vfxAnchorX - originX,
      this.vfxAnchorY - originY,
      -signedTrackDelta(this.vfxAnchorS, originS)
    );
    this.vfxWorldRoot.updateMatrix();
    this.vfxWorldRoot.matrixWorld.copy(this.vfxWorldRoot.matrix);
    this.vfxWorldRoot.matrixWorldNeedsUpdate = true;
  }

  worldAbsToVfxLocal(
    wx: number,
    wy: number,
    ws: number,
    out = new THREE.Vector3()
  ): THREE.Vector3 {
    return out.set(
      wx - this.vfxAnchorX,
      wy - this.vfxAnchorY,
      -signedTrackDelta(ws, this.vfxAnchorS)
    );
  }

  vfxLocalToWorldAbs(vfxPos: THREE.Vector3): { wx: number; wy: number; ws: number } {
    return {
      wx: this.vfxAnchorX + vfxPos.x,
      wy: this.vfxAnchorY + vfxPos.y,
      ws: wrapTrackS(this.vfxAnchorS - vfxPos.z),
    };
  }

  vfxLocalToScene(vfxPos: THREE.Vector3, out = new THREE.Vector3()): THREE.Vector3 {
    return out.copy(vfxPos).add(this.vfxWorldRoot.position);
  }

  getVfxAnchorDistance(wx: number, ws: number): number {
    if (!this.vfxAnchorInitialized) return Infinity;
    const dx = wx - this.vfxAnchorX;
    const ds = signedTrackDelta(ws, this.vfxAnchorS);
    return Math.hypot(dx, ds);
  }

  recenterVfxAnchor(wx: number, wy: number, ws: number): void {
    this.vfxAnchorX = wx;
    this.vfxAnchorY = wy;
    this.vfxAnchorS = wrapTrackS(ws);
    this.vfxAnchorInitialized = true;
    this.groundDecals.clear();
    this.vfxWorldRoot.position.set(
      this.vfxAnchorX - this.lastOriginX,
      this.vfxAnchorY - this.lastOriginY,
      -signedTrackDelta(this.vfxAnchorS, this.lastOriginS)
    );
    this.vfxWorldRoot.updateMatrix();
    this.vfxWorldRoot.matrixWorld.copy(this.vfxWorldRoot.matrix);
    this.vfxWorldRoot.matrixWorldNeedsUpdate = true;
  }

  private relicArenaGroundOverride: ((vx: number, vz: number) => number) | null = null;

  setRelicArenaGroundOverride(fn: ((vx: number, vz: number) => number) | null): void {
    this.relicArenaGroundOverride = fn;
  }

  getVfxGroundY(vx: number, vz: number): number {
    if (this.relicArenaGroundOverride) {
      return this.relicArenaGroundOverride(vx, vz);
    }
    const wx = this.vfxAnchorX + vx;
    const ws = wrapTrackS(this.vfxAnchorS - vz);
    return openWorldGroundY(wx, ws) - this.vfxAnchorY;
  }

  raycastVfxGround(
    ndcX: number,
    ndcY: number,
    fallbackOriginVfx: THREE.Vector3,
    fallbackDir: THREE.Vector3,
    maxRange: number,
    out = new THREE.Vector3()
  ): THREE.Vector3 {
    const safeRange = Math.max(2, maxRange);
    let hitValid = false;

    if (Number.isFinite(ndcX) && Number.isFinite(ndcY) && ndcY > -0.66) {
      this._ndc2.set(ndcX, ndcY);
      this._raycaster.setFromCamera(this._ndc2, this.camera);
      const ray = this._raycaster.ray;
      if (ray.direction.y < -0.025) {
        const planeY = fallbackOriginVfx.y + this.vfxWorldRoot.position.y;
        this._rayPlane.setComponents(0, 1, 0, -planeY);
        if (ray.intersectPlane(this._rayPlane, this._rayHit)) {
          const distToCam = this._rayHit.distanceTo(ray.origin);
          if (distToCam > 1.5 && distToCam < 280) {
            out.copy(this._rayHit).sub(this.vfxWorldRoot.position);
            for (let iter = 0; iter < 2; iter++) {
              const terrainSceneY = this.getVfxGroundY(out.x, out.z) + this.vfxWorldRoot.position.y;
              this._rayPlane.setComponents(0, 1, 0, -terrainSceneY);
              if (ray.intersectPlane(this._rayPlane, this._rayHit)) {
                out.copy(this._rayHit).sub(this.vfxWorldRoot.position);
              }
            }
            const horizDist = Math.hypot(out.x - fallbackOriginVfx.x, out.z - fallbackOriginVfx.z);
            if (horizDist >= 2.2) {
              hitValid = true;
            }
          }
        }
      }
    }

    if (!hitValid) {
      this._vfxDir.copy(fallbackDir);
      this._vfxDir.y = 0;
      if (this._vfxDir.lengthSq() < 1e-4) {
        this._vfxDir.set(0, 0, -1);
      } else {
        this._vfxDir.normalize();
      }
      const dist = Math.min(safeRange * 0.65, 16);
      out.set(
        fallbackOriginVfx.x + this._vfxDir.x * dist,
        fallbackOriginVfx.y,
        fallbackOriginVfx.z + this._vfxDir.z * dist
      );
    }

    const dx = out.x - fallbackOriginVfx.x;
    const dz = out.z - fallbackOriginVfx.z;
    const horizDist = Math.hypot(dx, dz);
    if (horizDist > safeRange) {
      const s = safeRange / horizDist;
      out.x = fallbackOriginVfx.x + dx * s;
      out.z = fallbackOriginVfx.z + dz * s;
    }

    out.y = this.getVfxGroundY(out.x, out.z);
    return out;
  }

  private ensureAimIndicators(): void {
    if (this.aimIndicator && this.zoneIndicator) return;
    if (this.aimIndicatorsLoading || this.disposed) return;
    const vfxScene = this.vfxWorldRoot as unknown as THREE.Scene;
    this.aimIndicatorsLoading = import('../../vfx/core/AimIndicators')
      .then(({ AimIndicator: AimCtor, ZoneIndicator: ZoneCtor }) => {
        if (this.disposed) return;
        this.aimIndicator = new AimCtor(vfxScene);
        this.zoneIndicator = new ZoneCtor(vfxScene);
        if (!this.aimPreviewWanted) {
          this.aimIndicator.setVisible(false);
          this.zoneIndicator.setVisible(false);
        }
      })
      .catch(() => {
        this.aimIndicatorsLoading = null;
      });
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
    this.aimPreviewWanted = true;
    if (!this.aimIndicator || !this.zoneIndicator) {
      this.ensureAimIndicators();
      return;
    }
    const sampleGround = (vx: number, vz: number) => this.getVfxGroundY(vx, vz);
    if (aimMode === 'line') {
      const dx = targetVfx.x - originVfx.x;
      const dz = targetVfx.z - originVfx.z;
      const dist = Math.max(5.0, Math.min(range, Math.hypot(dx, dz)));
      const yaw = Math.atan2(dx, dz);
      const gy = this.getVfxGroundY(originVfx.x, originVfx.z);
      this.aimIndicator.update(
        originVfx,
        yaw,
        dist,
        radius,
        gy,
        accentHex,
        elapsed,
        reveal,
        valid,
        sampleGround
      );
      this.aimIndicator.setVisible(true);
      this.zoneIndicator.setVisible(false);
    } else {
      const targetGy = this.getVfxGroundY(targetVfx.x, targetVfx.z);
      const casterGy = this.getVfxGroundY(originVfx.x, originVfx.z);
      this.zoneIndicator.update(
        originVfx,
        targetVfx,
        radius,
        range,
        targetGy,
        accentHex,
        elapsed,
        reveal,
        valid,
        casterGy,
        sampleGround
      );
      this.zoneIndicator.setVisible(true);
      this.aimIndicator.setVisible(false);
    }
  }

  hideAimPreview(): void {
    this.aimPreviewWanted = false;
    this.aimIndicator?.setVisible(false);
    this.zoneIndicator?.setVisible(false);
  }

  triggerFlash(colorHex: number, strength = 0.4): void {
    this.vfxPost.triggerFlash(colorHex, strength);
  }

  triggerChromaticPulse(strength = 0.55): void {
    this.vfxPost.triggerChromaticPulse(strength);
  }

  triggerExplosionGlsl(
    s: number,
    x: number,
    y: number,
    colorHex = 0xff6b24,
    scale = 1.0
  ): void {
    roadToWorldAbs(s, x, y, this._absTmp);
    this.worldAbsToVfxLocal(this._absTmp.wx, this._absTmp.wy, this._absTmp.ws, this._vfxTmp);
    this.itemGlslVfx.spawnExplosionBurst(this._vfxTmp, colorHex, scale);
  }

  triggerExplosionGlslAtVfx(
    posVfx: THREE.Vector3,
    colorHex = 0xff6b24,
    scale = 1.0
  ): void {
    this.itemGlslVfx.spawnExplosionBurst(posVfx, colorHex, scale);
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
    roadToWorldAbs(fromS, fromX, fromY, this._absTmp);
    this.worldAbsToVfxLocal(this._absTmp.wx, this._absTmp.wy, this._absTmp.ws, this._vfxTmp);
    roadToWorldAbs(toS, toX, toY, this._absTmp);
    this.worldAbsToVfxLocal(this._absTmp.wx, this._absTmp.wy, this._absTmp.ws, this._vfxTmp2);
    this.itemGlslVfx.spawnSniperNovaBeam(this._vfxTmp, this._vfxTmp2, colorHex);
  }

  spawnParticles(
    qualityTier: 0 | 1 | 2,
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
    const cap = QUALITY_PROFILES[qualityTier].maxParticles;
    const scaledCount =
      qualityTier === 2 ? count : Math.max(2, Math.ceil(count * (qualityTier === 1 ? 0.7 : 0.45)));
    let spawned = 0;
    for (let i = 0; i < cap && spawned < scaledCount; i++) {
      const p = this.particles[i];
      if (!p.active) {
        p.active = true;
        p.s = s + (Math.random() - 0.5) * 0.4;
        p.x = x + (Math.random() - 0.5) * 0.4;
        p.y = y + Math.random() * 0.35;
        p.vs = baseVs + (Math.random() - 0.5) * speedSpread;
        p.vx = (Math.random() - 0.5) * speedSpread;
        p.vy = Math.random() * speedSpread * 0.8 + 1.2;
        p.life = life * (0.65 + Math.random() * 0.55);
        p.maxLife = p.life;
        p.size = size * (0.7 + Math.random() * 0.7);
        p.color.setHex(colorHex);
        p.gravity = gravity;
        spawned++;
      }
    }

    if (this.vfxAnchorInitialized) {
      roadToWorldAbs(s, x, y, this._absTmp);
      this.worldAbsToVfxLocal(this._absTmp.wx, this._absTmp.wy, this._absTmp.ws, this._vfxTmp);
      const channel: ParticleChannel =
        gravity <= 0
          ? 'smoke'
          : colorHex === 0xd4a373 || colorHex === 0x8d99ae
            ? 'debris'
            : colorHex === 0x38e2d4 || colorHex === 0x00f5d4 || colorHex === 0xbfe4ff || colorHex === 0xf0f8ff
              ? 'soft'
              : 'spark';
      const gpuCount = Math.max(2, Math.min(28, Math.round(count * 0.85)));
      this.particleEngine.emitBurst(channel, this._vfxTmp, gpuCount, {
        color: colorHex,
        speedMin: Math.max(1.2, speedSpread * 0.32),
        speedMax: Math.max(2.5, speedSpread * 1.1),
        upBias: gravity <= 0 ? 0.75 : 0.4,
        spread: 0.38,
        lifeMin: Math.max(0.16, life * 0.7),
        lifeMax: Math.max(0.28, life * 1.25),
        sizeMin: Math.max(0.12, size * 0.9),
        sizeMax: Math.max(0.24, size * 1.9),
        gravity: gravity <= 0 ? Math.abs(gravity) * 0.8 : -gravity * 0.85,
      });
      if (count >= 12 && speedSpread >= 8) {
        this.particleEngine.emit({
          channel: 'ring',
          position: this._vfxTmp,
          color: colorHex,
          life: 0.32,
          size: Math.max(0.8, size * 4.5),
        });
      }
    }
  }

  spawnHitPopup(kind: string, s: number, x: number, y: number): void {
    const atlas = getPixelAtlas();
    const tex = atlas.hitWords[kind] ?? atlas.hitWords.POW;
    for (const p of this.popups) {
      if (!p.active) {
        p.active = true;
        p.s = s;
        p.x = x;
        p.y = y;
        p.life = 0.72;
        p.maxLife = 0.72;
        (p.sprite.material as THREE.SpriteMaterial).map = tex;
        (p.sprite.material as THREE.SpriteMaterial).opacity = 1;
        p.sprite.scale.set(2.4, 1.2, 1);
        p.sprite.visible = true;
        return;
      }
    }
  }

  updateItemVisuals(
    vis: ItemVisuals,
    originS: number,
    originX: number,
    originY: number,
    timeSec: number,
    pursuitVisuals?: readonly PatrolVisual[] | PursuitRenderSnapshot
  ): void {
    const isSnapshot = Boolean(pursuitVisuals && !Array.isArray(pursuitVisuals));
    const snapshot = isSnapshot ? (pursuitVisuals as PursuitRenderSnapshot) : undefined;
    const pursuitPatrols = snapshot
      ? snapshot.patrols
      : ((pursuitVisuals as readonly PatrolVisual[] | undefined) ?? []);
    const pursuitChopper = snapshot?.chopper;
    const pursuitRoadblock = snapshot?.roadblock;
    const pursuitFlashbangs = snapshot?.flashbangs ?? [];
    const pursuitSpikes = snapshot?.spikes ?? [];
    const f = this._f;
    const pos = this._v1;
    const d = this._dummy;

    // 1. Rotating glowing '?' mystery crates
    let crateC = 0;
    for (let i = 0; i < vis.crates.length && crateC < 16; i++) {
      const c = vis.crates[i];
      const ds = signedTrackDelta(c.s, originS);
      if (ds < -20 || ds > 260) continue;
      sampleRoadFrame(c.s, f);
      const bobY = 0.98 + 0.22 * Math.sin(timeSec * 4.5 + c.slot);
      roadFrameToLocalWorld(f, c.s, c.x, bobY, originS, originX, originY, pos);
      d.position.copy(pos);
      d.rotation.set(0.35 * Math.sin(timeSec * 2.5 + c.slot), timeSec * 2.6 + c.slot, 0.2);
      d.scale.set(1, 1, 1);
      d.updateMatrix();
      this.crateInst.setMatrixAt(crateC++, d.matrix);
    }
    this.crateInst.count = crateC;
    if (crateC > 0 || this.lastCrateCount > 0) {
      this.crateInst.instanceMatrix.needsUpdate = true;
      this.lastCrateCount = crateC;
    }

    // 2. Homing RPG rockets
    let rocketC = 0;
    for (let i = 0; i < vis.rockets.length && rocketC < 8; i++) {
      const r = vis.rockets[i];
      if (!r.active) continue;
      sampleRoadFrame(r.s, f);
      roadFrameToLocalWorld(f, r.s, r.x, r.y, originS, originX, originY, pos);
      setRoadBasisQuaternion(f, this._q);
      this._scale.set(1, 1, 1);
      this._m4.compose(pos, this._q, this._scale);
      this.rocketInst.setMatrixAt(rocketC++, this._m4);
    }
    this.rocketInst.count = rocketC;
    if (rocketC > 0 || this.lastRocketCount > 0) {
      this.rocketInst.instanceMatrix.needsUpdate = true;
      this.lastRocketCount = rocketC;
    }

    // 3. Overhead bomber jets
    let jetC = 0;
    for (let i = 0; i < vis.jets.length && jetC < 3; i++) {
      const j = vis.jets[i];
      if (!j.active) continue;
      sampleRoadFrame(j.s, f);
      roadFrameToLocalWorld(f, j.s, j.x, j.y, originS, originX, originY, pos);
      setRoadBasisQuaternion(f, this._q);
      this._scale.set(1, 1, 1);
      this._m4.compose(pos, this._q, this._scale);
      this.jetInst.setMatrixAt(jetC++, this._m4);
    }
    this.jetInst.count = jetC;
    if (jetC > 0 || this.lastJetCount > 0) {
      this.jetInst.instanceMatrix.needsUpdate = true;
      this.lastJetCount = jetC;
    }

    // 4. Falling airstrike bombs & 3-star chopper flashbangs + pulsing red ground warning rings
    let bombC = 0;
    const maxBombs = 16 + PURSUIT_FLASHBANG_CAPACITY;
    for (let i = 0; i < vis.bombs.length && bombC < maxBombs; i++) {
      const b = vis.bombs[i];
      if (!b.active) continue;
      placeItemOnSurface(b.s, b.x, b.y, originS, originX, originY, pos, this._q, f);
      this._scale.set(1, 1, 1);
      this._m4.compose(pos, this._q, this._scale);
      this.bombInst.setMatrixAt(bombC, this._m4);

      placeItemOnSurface(b.s, b.x, 0.08, originS, originX, originY, pos, this._q, f);
      const pulse = 0.72 + 0.42 * (b.fuse / Math.max(0.1, b.maxFuse)) + 0.1 * Math.sin(timeSec * 28);
      this._scale.set(pulse, 1, pulse);
      this._m4.compose(pos, this._q, this._scale);
      this.warningRingInst.setMatrixAt(bombC, this._m4);
      bombC++;
    }
    for (let i = 0; i < pursuitFlashbangs.length && bombC < maxBombs; i++) {
      const fb = pursuitFlashbangs[i];
      if (!fb.active) continue;
      placeItemOnSurface(fb.s, fb.x, fb.y, originS, originX, originY, pos, this._q, f);
      this._scale.set(0.85, 0.85, 0.85);
      this._m4.compose(pos, this._q, this._scale);
      this.bombInst.setMatrixAt(bombC, this._m4);

      placeItemOnSurface(fb.s, fb.x, 0.09, originS, originX, originY, pos, this._q, f);
      const pulse = 0.88 + 0.48 * (fb.fuse / Math.max(0.1, fb.maxFuse)) + 0.14 * Math.sin(timeSec * 32);
      this._scale.set(pulse, 1, pulse);
      this._m4.compose(pos, this._q, this._scale);
      this.warningRingInst.setMatrixAt(bombC, this._m4);
      bombC++;
    }
    this.bombInst.count = bombC;
    this.warningRingInst.count = bombC;
    if (bombC > 0 || this.lastBombCount > 0) {
      this.bombInst.instanceMatrix.needsUpdate = true;
      this.warningRingInst.instanceMatrix.needsUpdate = true;
      this.lastBombCount = bombC;
    }

    // 5. Item interceptors, local pursuit patrols, and 3-star roadblock cruisers + LED lightbars
    let copC = 0;
    let redLightC = 0;
    let blueLightC = 0;
    const strobeStep = Math.floor(timeSec * 12) % 6;
    const redFlash = strobeStep === 0 || strobeStep === 2;
    const blueFlash = strobeStep === 3 || strobeStep === 5;
    const pushPoliceStrobes = (idxSeed: number): void => {
      const alt = (idxSeed & 1) === 1;
      const isRedOn = alt ? blueFlash : redFlash;
      const isBlueOn = alt ? redFlash : blueFlash;

      // Local right vector from cruiser quaternion for left/right lightbar pods
      this._vfxDir.set(1, 0, 0).applyQuaternion(this._q);
      this._vfxTmp.set(0, 1, 0).applyQuaternion(this._q);

      if (isRedOn) {
        this._vfxTmp2.copy(pos).addScaledVector(this._vfxTmp, 1.92).addScaledVector(this._vfxDir, -0.44);
        this._scale.set(1.25, 1.25, 1.25);
        this._m4.compose(this._vfxTmp2, this._q, this._scale);
        this.policeLightRedInst.setMatrixAt(redLightC, this._m4);

        this._vfxTmp2.copy(pos).addScaledVector(this._vfxTmp, 0.1).addScaledVector(this._vfxDir, -1.25);
        this._scale.set(1.15, 1, 1.15);
        this._m4.compose(this._vfxTmp2, this._q, this._scale);
        this.policeGlowRedInst.setMatrixAt(redLightC, this._m4);
        redLightC++;
      }
      if (isBlueOn) {
        this._vfxTmp2.copy(pos).addScaledVector(this._vfxTmp, 1.92).addScaledVector(this._vfxDir, 0.44);
        this._scale.set(1.25, 1.25, 1.25);
        this._m4.compose(this._vfxTmp2, this._q, this._scale);
        this.policeLightBlueInst.setMatrixAt(blueLightC, this._m4);

        this._vfxTmp2.copy(pos).addScaledVector(this._vfxTmp, 0.1).addScaledVector(this._vfxDir, 1.25);
        this._scale.set(1.15, 1, 1.15);
        this._m4.compose(this._vfxTmp2, this._q, this._scale);
        this.policeGlowBlueInst.setMatrixAt(blueLightC, this._m4);
        blueLightC++;
      }
    };

    const itemCopCount = vis.interceptors.length;
    for (let i = 0; i < itemCopCount + pursuitPatrols.length; i++) {
      const cop = i < itemCopCount ? vis.interceptors[i] : pursuitPatrols[i - itemCopCount];
      if (!cop.active) continue;
      const ds = signedTrackDelta(cop.s, originS);
      if (ds < -35 || ds > 290) continue;
      placeItemOnSurface(cop.s, cop.x, 0, originS, originX, originY, pos, this._q, f, cop.yaw);
      this._scale.set(1, 1, 1);
      this._m4.compose(pos, this._q, this._scale);
      this.interceptorInst.setMatrixAt(copC, this._m4);
      pushPoliceStrobes(copC);
      copC++;
    }

    let barrierC = 0;
    if (pursuitRoadblock?.active) {
      const rbDs = signedTrackDelta(pursuitRoadblock.s, originS);
      if (rbDs > -35 && rbDs < 290) {
        for (let i = 0; i < pursuitRoadblock.cars.length; i++) {
          const rc = pursuitRoadblock.cars[i];
          placeItemOnSurface(rc.s, rc.x, 0, originS, originX, originY, pos, this._q, f, rc.yaw);
          this._scale.set(1, 1, 1);
          this._m4.compose(pos, this._q, this._scale);
          this.interceptorInst.setMatrixAt(copC, this._m4);
          pushPoliceStrobes(copC);
          copC++;
        }
        for (let i = 0; i < pursuitRoadblock.barriers.length; i++) {
          const b = pursuitRoadblock.barriers[i];
          placeItemOnSurface(b.s, b.x, 0, originS, originX, originY, pos, this._q, f);
          this._scale.set(1, 1, 1);
          this._m4.compose(pos, this._q, this._scale);
          this.roadblockBarrierInst.setMatrixAt(barrierC++, this._m4);
        }
      }
    }

    this.interceptorInst.count = copC;
    if (copC > 0 || this.lastInterceptorCount > 0) {
      this.interceptorInst.instanceMatrix.needsUpdate = true;
      this.lastInterceptorCount = copC;
    }
    this.policeLightRedInst.count = redLightC;
    this.policeGlowRedInst.count = redLightC;
    this.policeLightBlueInst.count = blueLightC;
    this.policeGlowBlueInst.count = blueLightC;
    const totalLights = redLightC + blueLightC;
    if (totalLights > 0 || this.lastPoliceLightCount > 0) {
      this.policeLightRedInst.instanceMatrix.needsUpdate = true;
      this.policeGlowRedInst.instanceMatrix.needsUpdate = true;
      this.policeLightBlueInst.instanceMatrix.needsUpdate = true;
      this.policeGlowBlueInst.instanceMatrix.needsUpdate = true;
      this.lastPoliceLightCount = totalLights;
    }
    this.roadblockBarrierInst.count = barrierC;
    if (barrierC > 0 || this.lastRoadblockBarrierCount > 0) {
      this.roadblockBarrierInst.instanceMatrix.needsUpdate = true;
      this.lastRoadblockBarrierCount = barrierC;
    }

    // 5b. 3-star Police Helicopter + searchlight cone
    if (pursuitChopper?.active) {
      worldAbsToLocal(
        pursuitChopper.wx,
        pursuitChopper.wy,
        pursuitChopper.ws,
        originS,
        originX,
        originY,
        this._vfxTmp
      );
      this.chopperGroup.visible = true;
      if (this.useHqModels && this.hqAssetBank && !this.hqChopperGroup) {
        const chopperScene = ensureHqPoliceChopperLoaded(this.hqAssetBank);
        if (chopperScene) {
          const cloned = cloneHqPoliceChopper(chopperScene);
          this.hqChopperGroup = cloned.group;
          this.hqChopperMainRotor = cloned.mainRotor;
          this.hqChopperTailRotor = cloned.tailRotor;
          this.chopperGroup.add(cloned.group);
          this.syncChopperVisualMode();
        }
      }
      this.chopperGroup.position.copy(this._vfxTmp);
      this.chopperGroup.rotation.set(0.14, pursuitChopper.yaw, Math.sin(timeSec * 1.9) * 0.12);
      this.chopperMainRotor.rotation.y = timeSec * 26;
      this.chopperTailRotor.rotation.x = timeSec * 38;
      if (this.hqChopperMainRotor) this.hqChopperMainRotor.rotation.y = timeSec * 26;
      if (this.hqChopperTailRotor) this.hqChopperTailRotor.rotation.x = timeSec * 38;
      const strobePhase = Math.floor(timeSec * 8) % 2 === 0;
      this.chopperRedStrobe.visible = strobePhase;
      this.chopperBlueStrobe.visible = !strobePhase;

      const spotGroundY = openWorldGroundY(pursuitChopper.spotlightWx, pursuitChopper.spotlightWs);
      worldAbsToLocal(
        pursuitChopper.spotlightWx,
        spotGroundY + 0.08,
        pursuitChopper.spotlightWs,
        originS,
        originX,
        originY,
        this._vfxTmp2
      );
      this._vfxDir.subVectors(this._vfxTmp2, this._vfxTmp);
      const beamLen = Math.max(2, this._vfxDir.length());
      this._vfxDir.divideScalar(beamLen);
      this.chopperBeamMesh.visible = true;
      this.chopperBeamMesh.position.copy(this._vfxTmp);
      this.chopperBeamMesh.position.y -= 0.7;
      this._q.setFromUnitVectors(this._scale.set(0, -1, 0), this._vfxDir);
      this.chopperBeamMesh.quaternion.copy(this._q);
      this.chopperBeamMesh.scale.set(1, beamLen, 1);

      const lockColor = pursuitChopper.locked ? 0xffc864 : 0xd8f8ff;
      this.chopperBeamMat.color.setHex(lockColor);
      this.chopperBeamMat.opacity = pursuitChopper.locked
        ? 0.24 + 0.06 * Math.sin(timeSec * 12)
        : 0.16;

      this.chopperSpotDisc.visible = true;
      this.chopperSpotDisc.position.copy(this._vfxTmp2);
      const discScale = pursuitChopper.locked ? 0.92 + 0.1 * Math.sin(timeSec * 12) : 1.05;
      this.chopperSpotDisc.scale.set(discScale, 1, discScale);
      this.chopperSpotMat.color.setHex(lockColor);
      this.chopperSpotMat.opacity = pursuitChopper.locked ? 0.44 : 0.28;
    } else if (this.chopperGroup.visible) {
      this.chopperGroup.visible = false;
      this.chopperBeamMesh.visible = false;
      this.chopperSpotDisc.visible = false;
    }

    // 6. Road spike traps (items + 3-star chopper drops) & banana peels
    let trapC = 0;
    let bananaC = 0;
    const maxTraps = 16 + PURSUIT_SPIKE_CAPACITY;
    for (let i = 0; i < vis.hazards.length; i++) {
      const h = vis.hazards[i];
      if (!h.active) continue;
      const ds = signedTrackDelta(h.s, originS);
      if (ds < -24 || ds > 260) continue;
      placeItemOnSurface(h.s, h.x, 0.04, originS, originX, originY, pos, this._q, f);
      this._scale.set(1, 1, 1);
      this._m4.compose(pos, this._q, this._scale);
      if (h.kind === 'trap' && trapC < maxTraps) {
        this.trapInst.setMatrixAt(trapC++, this._m4);
      } else if (h.kind === 'banana' && bananaC < 16) {
        this.bananaInst.setMatrixAt(bananaC++, this._m4);
      }
    }
    for (let i = 0; i < pursuitSpikes.length && trapC < maxTraps; i++) {
      const sp = pursuitSpikes[i];
      if (!sp.active) continue;
      const ds = signedTrackDelta(sp.s, originS);
      if (ds < -24 || ds > 260) continue;
      placeItemOnSurface(sp.s, sp.x, 0.04, originS, originX, originY, pos, this._q, f);
      this._scale.set(1, 1, 1);
      this._m4.compose(pos, this._q, this._scale);
      this.trapInst.setMatrixAt(trapC++, this._m4);
    }
    this.trapInst.count = trapC;
    if (trapC > 0 || this.lastTrapCount > 0) {
      this.trapInst.instanceMatrix.needsUpdate = true;
      this.lastTrapCount = trapC;
    }
    this.bananaInst.count = bananaC;
    if (bananaC > 0 || this.lastBananaCount > 0) {
      this.bananaInst.instanceMatrix.needsUpdate = true;
      this.lastBananaCount = bananaC;
    }

    // 7. Sniper aiming laser beam
    const laser = vis.sniperLaser;
    if (laser.active) {
      roadToLocalWorld(laser.fromS, laser.fromX, laser.fromY, originS, originX, originY, pos);
      this.sniperLaserPos[0] = pos.x;
      this.sniperLaserPos[1] = pos.y;
      this.sniperLaserPos[2] = pos.z;
      roadToLocalWorld(laser.toS, laser.toX, laser.toY, originS, originX, originY, pos);
      this.sniperLaserPos[3] = pos.x;
      this.sniperLaserPos[4] = pos.y;
      this.sniperLaserPos[5] = pos.z;
      this.sniperLaserMat.color.setHex(laser.progress > 0.72 ? 0xff0054 : 0x00f5d4);
      (this.sniperLaserLine.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      this.sniperLaserLine.visible = true;
    } else if (this.sniperLaserLine.visible) {
      this.sniperLaserLine.visible = false;
    }
  }

  updateParticlesAndPopups(dt: number, originS: number, originX: number, originY: number): void {
    this.updateParticles(dt, originS, originX, originY);
    this.updatePopups(dt, originS, originX, originY);
  }

  private updateParticles(dt: number, originS: number, originX: number, originY: number): void {
    let count = 0;
    const d = this._dummy;
    const pos = this._v1;

    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        continue;
      }
      p.s += p.vs * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy -= p.gravity * dt;
      if (p.y < 0.08) {
        p.y = 0.08;
        p.vy *= -0.35;
      }

      const t = p.life / p.maxLife;
      const sz = p.size * (0.35 + 0.65 * t);
      roadToLocalWorld(p.s, p.x, p.y, originS, originX, originY, pos);
      d.position.copy(pos);
      d.rotation.set(p.life * 6, p.life * 8, 0);
      d.scale.set(sz, sz, sz);
      d.updateMatrix();
      this.particleInst.setMatrixAt(count, d.matrix);
      this.particleInst.setColorAt(count, p.color);
      count++;
    }

    if (count === 0 && this.lastParticleCount === 0) return;

    this.lastParticleCount = count;
    this.particleInst.count = count;
    this.particleInst.instanceMatrix.needsUpdate = true;
    if (this.particleInst.instanceColor) {
      this.particleInst.instanceColor.needsUpdate = true;
    }
  }

  private updatePopups(dt: number, originS: number, originX: number, originY: number): void {
    const pos = this._v1;
    for (const p of this.popups) {
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        p.sprite.visible = false;
        continue;
      }
      p.y += dt * 2.2;
      const t = 1 - p.life / p.maxLife;
      const pop = t < 0.18 ? 0.6 + (t / 0.18) * 0.75 : 1.35 - t * 0.25;
      p.sprite.scale.set(2.3 * pop, 1.15 * pop, 1);
      (p.sprite.material as THREE.SpriteMaterial).opacity = t > 0.65 ? (1 - t) / 0.35 : 1;
      roadToLocalWorld(p.s, p.x, p.y, originS, originX, originY, pos);
      p.sprite.position.copy(pos);
    }
  }

  updateHighSpeedAndOffroadVfx(
    local: RiderRenderState,
    onFoot: OnFootState | undefined,
    localBikeVisible: boolean,
    cameraMode: CameraMode,
    dt: number
  ): void {
    const safeDt = Math.min(Math.max(dt, 0.001), 0.05);
    const riding = !onFoot?.active && !local.crashed;
    const absSpeed = riding ? Math.abs(local.speed) : 0;
    const speedKmh = absSpeed * 3.6;
    const nitroOn = riding && (local.nitroActive || local.turboShieldTimer > 0);
    const turboOn = riding && local.turboShieldTimer > 0;

    // 1. High-speed screen-edge speedlines & radial motion intensity
    let targetSpeedFx = 0;
    if (riding) {
      const highSpeedNorm = THREE.MathUtils.smoothstep(speedKmh, 172, 278);
      targetSpeedFx = highSpeedNorm * 0.72 + (local.nitroActive ? 0.32 : 0) + (turboOn ? 0.28 : 0);
      targetSpeedFx = Math.min(1.0, targetSpeedFx);
    }
    this.smoothSpeedIntensity +=
      (targetSpeedFx - this.smoothSpeedIntensity) * (1 - Math.exp(-8.5 * safeDt));
    if (this.smoothSpeedIntensity < 0.004 && targetSpeedFx === 0) {
      this.smoothSpeedIntensity = 0;
    }
    this.vfxPost.setSpeedIntensity(this.smoothSpeedIntensity);

    // 2. Supersonic nitro exhaust sparks (BikeModel renders the Mach-diamond cones)
    const targetJet = nitroOn && cameraMode !== 2 ? 1.0 : 0.0;
    const jetRate = targetJet > this.nitroJetIntensity ? 22.0 : 12.0;
    this.nitroJetIntensity += (targetJet - this.nitroJetIntensity) * (1 - Math.exp(-jetRate * safeDt));

    this.nitroJetGroup.visible = false;
    if (this.nitroJetIntensity > 0.02 && localBikeVisible) {
      if (this.vfxAnchorInitialized) {
        this.nitroSparkAccum += safeDt;
        if (this.nitroSparkAccum >= 0.022) {
          this.nitroSparkAccum = 0;
          if (local.freeRoam && local.worldX !== undefined && local.worldS !== undefined) {
            this.worldAbsToVfxLocal(
              local.worldX,
              local.worldY ?? openWorldGroundY(local.worldX, local.worldS),
              local.worldS,
              this._vfxTmp
            );
            const h = local.heading ?? 0;
            this._vfxDir.set(-Math.sin(h), 0, -Math.cos(h));
          } else {
            roadToWorldAbs(local.s, local.x, local.y, this._absTmp);
            this.worldAbsToVfxLocal(this._absTmp.wx, this._absTmp.wy, this._absTmp.ws, this._vfxTmp);
            sampleRoadFrame(local.s, this._f);
            this._vfxDir.set(this._f.tx, 0, this._f.tz).normalize();
          }
          const rightX = -this._vfxDir.z;
          const rightZ = this._vfxDir.x;
          for (let side = -1; side <= 1; side += 2) {
            this._vfxTmp2.copy(this._vfxTmp).addScaledVector(this._vfxDir, -1.25);
            this._vfxTmp2.x += rightX * side * 0.25;
            this._vfxTmp2.z += rightZ * side * 0.25;
            this._vfxTmp2.y += 0.44;
            this._v1.copy(this._vfxDir).multiplyScalar(-(16.0 + absSpeed * 0.36));
            this._v1.x += rightX * (Math.random() - 0.5) * 2.1;
            this._v1.z += rightZ * (Math.random() - 0.5) * 2.1;
            this._v1.y = (Math.random() - 0.35) * 1.6;
            this.particleEngine.emit({
              channel: 'spark',
              position: this._vfxTmp2,
              velocity: this._v1,
              color: Math.random() > 0.45 ? 0x00d4ff : 0xffb703,
              life: 0.14 + Math.random() * 0.08,
              size: 0.14 + Math.random() * 0.08,
            });
          }
        }
      }
    }

    // 3. Off-road grass high-speed tire rooster-tail
    const grounded = riding && (local.freeRoam ? true : local.y <= 0.18);
    if (grounded && absSpeed > 14 && this.vfxAnchorInitialized) {
      let bikeWx: number;
      let bikeWy: number;
      let bikeWs: number;
      if (local.freeRoam && local.worldX !== undefined && local.worldS !== undefined) {
        bikeWx = local.worldX;
        bikeWs = local.worldS;
        bikeWy = local.worldY ?? openWorldGroundY(bikeWx, bikeWs);
      } else {
        roadToWorldAbs(local.s, local.x, local.y, this._absTmp);
        bikeWx = this._absTmp.wx;
        bikeWy = this._absTmp.wy;
        bikeWs = this._absTmp.ws;
      }
      const distFromRoadCenter = Math.abs(bikeWx - roadX(bikeWs));
      const isOffRoad = distFromRoadCenter > ROAD_HALF_WIDTH + CURB_WIDTH + 0.35;
      if (isOffRoad) {
        const rate = THREE.MathUtils.clamp((absSpeed - 14) / 42, 0.25, 1.0);
        const interval = THREE.MathUtils.lerp(0.055, 0.022, rate);
        this.offroadDustAccum += safeDt;
        if (this.offroadDustAccum >= interval) {
          this.offroadDustAccum = 0;
          this.worldAbsToVfxLocal(bikeWx, bikeWy + 0.12, bikeWs, this._vfxTmp);
          if (local.freeRoam) {
            const h = local.heading ?? 0;
            this._vfxDir.set(-Math.sin(h), 0, -Math.cos(h));
          } else {
            sampleRoadFrame(local.s, this._f);
            this._vfxDir.set(this._f.tx, 0, this._f.tz).normalize();
          }
          this._vfxTmp.addScaledVector(this._vfxDir, -0.95);
          const rightX = -this._vfxDir.z;
          const rightZ = this._vfxDir.x;

          this._v1.copy(this._vfxDir).multiplyScalar(-(4.5 + absSpeed * 0.14));
          this._v1.x += rightX * (Math.random() - 0.5) * 3.0;
          this._v1.z += rightZ * (Math.random() - 0.5) * 3.0;
          this._v1.y = 1.4 + Math.random() * 1.8 * rate;
          this.particleEngine.emit({
            channel: 'smoke',
            position: this._vfxTmp,
            velocity: this._v1,
            color: Math.random() > 0.4 ? 0xa38b5d : 0x7a9e52,
            life: 0.34 + Math.random() * 0.2,
            size: 0.34 + Math.random() * 0.24 * rate,
          });

          this._v1.copy(this._vfxDir).multiplyScalar(-(6.5 + absSpeed * 0.2));
          this._v1.x += rightX * (Math.random() - 0.5) * 4.2;
          this._v1.z += rightZ * (Math.random() - 0.5) * 4.2;
          this._v1.y = 2.4 + Math.random() * 2.4 * rate;
          this.particleEngine.emit({
            channel: 'debris',
            position: this._vfxTmp,
            velocity: this._v1,
            color: Math.random() > 0.32 ? 0x5ea844 : 0x8b6b43,
            life: 0.28 + Math.random() * 0.16,
            size: 0.15 + Math.random() * 0.1,
          });
        }
      } else {
        this.offroadDustAccum = 0;
      }
    }
  }

  updateHeadlightBeam(
    local: RiderRenderState,
    originS: number,
    originX: number,
    originY: number,
    w: WeatherRenderSnapshot
  ): void {
    const op = local.crashed || local.onFoot ? 0 : w.headlightOpacity * 0.62;
    if (op <= 0.015) {
      if (this.headlightBeam.visible) {
        this.headlightBeam.visible = false;
      }
      return;
    }
    this.headlightBeam.visible = true;
    this.headlightBeamMat.opacity = op;
    if (local.freeRoam && local.worldX !== undefined && local.worldY !== undefined && local.worldS !== undefined) {
      worldAbsToLocal(local.worldX, local.worldY + 0.14, local.worldS, originS, originX, originY, this._v1);
      this.headlightBeam.position.copy(this._v1);
      this._euler.set(0, local.heading ?? 0, 0);
      this.headlightBeam.quaternion.setFromEuler(this._euler);
      return;
    }
    sampleRoadFrame(local.s, this._f);
    roadFrameToLocalWorld(this._f, local.s, local.x, 0.14 + local.y * 0.25, originS, originX, originY, this._v1);
    this.headlightBeam.position.copy(this._v1);
    setRoadBasisQuaternion(this._f, this.headlightBeam.quaternion);
  }

  updateWeatherPrecipitation(
    w: WeatherRenderSnapshot,
    playerSpeed: number,
    dt: number,
    timeSec: number,
    qualityTier: 0 | 1 | 2,
    visualStyle: VisualStyle
  ): void {
    const rain = w.rainIntensity;
    const snow = w.snowIntensity;
    const fogWisp = w.fogWispIntensity;

    const mode =
      rain >= snow && rain >= fogWisp && rain > 0.04
        ? 1
        : snow >= fogWisp && snow > 0.04
          ? 2
          : fogWisp > 0.04
            ? 3
            : 0;

    if (mode === 0) {
      if (this.lastWeatherDropCount > 0) {
        this.weatherDropsInst.count = 0;
        this.lastWeatherDropCount = 0;
      }
      return;
    }

    const maxDrops = QUALITY_PROFILES[qualityTier].maxWeatherDrops;
    const camX = this.camera.position.x;
    const camY = this.camera.position.y;
    const camZ = this.camera.position.z;
    const d = this._dummy;
    const windTilt = w.windX * 0.045;
    let count = 0;

    if (mode === 1) {
      count = Math.max(12, Math.floor(maxDrops * rain));
      this.weatherDropsMat.color.setHex(0xc8e8ff);
      this.weatherDropsMat.opacity = 0.68 * rain;
      const fallVy = 34.0;
      const streakZ = Math.max(16, playerSpeed * 0.72 + 12);
      const streakTiltX = 0.28 + Math.min(0.45, playerSpeed * 0.008);

      for (let i = 0; i < count; i++) {
        const drop = this.weatherDrops[i];
        drop.ry -= fallVy * drop.speedMul * dt;
        drop.rx += w.windX * 1.4 * dt;
        drop.rz += streakZ * drop.speedMul * dt;

        if (drop.ry < -1.5) drop.ry += 19.5;
        if (drop.rz > 2.5) drop.rz -= 50;
        if (drop.rx < -22) drop.rx += 44;
        else if (drop.rx > 22) drop.rx -= 44;

        d.position.set(camX + drop.rx, camY + drop.ry - 3.5, camZ + drop.rz);
        d.rotation.set(streakTiltX, 0, -windTilt);
        d.scale.set(0.052, 1.8, 0.052);
        d.updateMatrix();
        this.weatherDropsInst.setMatrixAt(i, d.matrix);
      }
    } else if (mode === 2) {
      count = Math.max(12, Math.floor(Math.min(180, maxDrops) * snow));
      this.weatherDropsMat.color.setHex(0xf4f9ff);
      this.weatherDropsMat.opacity = 0.85 * snow;
      const forwardZ = Math.max(10, playerSpeed * 0.45 + 6);

      for (let i = 0; i < count; i++) {
        const drop = this.weatherDrops[i];
        drop.ry -= (4.8 + drop.speedMul * 2.4) * dt;
        drop.rx += (w.windX * 1.1 + Math.sin(timeSec * 2.4 + drop.phase) * 2.2) * dt;
        drop.rz += forwardZ * drop.speedMul * dt;

        if (drop.ry < -1.5) drop.ry += 18.5;
        if (drop.rz > 2.5) drop.rz -= 48;
        if (drop.rx < -22) drop.rx += 44;
        else if (drop.rx > 22) drop.rx -= 44;

        const sz = 0.14 + (i % 3) * 0.04;
        d.position.set(camX + drop.rx, camY + drop.ry - 3.0, camZ + drop.rz);
        d.rotation.set(timeSec * 1.5 + drop.phase, timeSec * 1.1 + drop.phase, 0);
        d.scale.set(sz, sz, sz);
        d.updateMatrix();
        this.weatherDropsInst.setMatrixAt(i, d.matrix);
      }
    } else {
      if (visualStyle === 'hq') {
        if (this.lastWeatherDropCount > 0) {
          this.weatherDropsInst.count = 0;
          this.lastWeatherDropCount = 0;
        }
        return;
      }
      count = Math.max(8, Math.floor(38 * fogWisp));
      this.weatherDropsMat.color.setHex(0xd9e6f0);
      this.weatherDropsMat.opacity = 0.14 * fogWisp;
      const forwardZ = Math.max(8, playerSpeed * 0.36 + 4);

      for (let i = 0; i < count; i++) {
        const drop = this.weatherDrops[i];
        drop.rx += Math.sin(timeSec * 0.6 + drop.phase) * 1.4 * dt;
        drop.rz += forwardZ * drop.speedMul * dt;

        if (drop.rz > 2.0) {
          drop.rz -= 58;
          drop.rx = (Math.random() - 0.5) * 34;
        }
        if (drop.rx < -20) drop.rx += 40;
        else if (drop.rx > 20) drop.rx -= 40;

        d.position.set(camX + drop.rx, camY - 1.1 + (i % 4) * 0.65, camZ + drop.rz - 6);
        d.rotation.set(0, 0, 0);
        d.scale.set(5.2, 1.35, 2.4);
        d.updateMatrix();
        this.weatherDropsInst.setMatrixAt(i, d.matrix);
      }
    }

    this.weatherDropsInst.count = count;
    this.weatherDropsInst.instanceMatrix.needsUpdate = true;
    this.lastWeatherDropCount = count;
  }

  updateGpuPipelines(
    local: RiderRenderState,
    itemVisuals: ItemVisuals | undefined,
    onFoot: OnFootState | undefined,
    dt: number,
    timeSec: number
  ): void {
    this.dustMotes.update(timeSec, this.camera.position);
    this.updateItemGlslAurasAndTrails(local, itemVisuals, onFoot, dt, timeSec);
    this.itemGlslVfx.update(dt, timeSec);
    this.particleEngine.update(timeSec, dt);
    this.lightPool.update(dt);
    this.groundDecals.update(dt, timeSec);
  }

  private updateItemGlslAurasAndTrails(
    local: RiderRenderState,
    itemVisuals: ItemVisuals | undefined,
    onFoot: OnFootState | undefined,
    dt: number,
    timeSec: number
  ): void {
    this._rocketTrailActive.length = 0;
    if (itemVisuals) {
      let rIdx = 0;
      for (let i = 0; i < itemVisuals.rockets.length && rIdx < this._rocketTrailPool.length; i++) {
        const r = itemVisuals.rockets[i];
        if (!r.active) continue;
        roadToWorldAbs(r.s, r.x, r.y, this._absTmp);
        const slot = this._rocketTrailPool[rIdx++];
        this.worldAbsToVfxLocal(this._absTmp.wx, this._absTmp.wy, this._absTmp.ws, slot.position);
        slot.velocity!.set(r.vx, 0, -r.vs);
        this._rocketTrailActive.push(slot);
      }
    }

    this._bombWarnActive.length = 0;
    if (itemVisuals) {
      let bIdx = 0;
      for (let i = 0; i < itemVisuals.bombs.length && bIdx < this._bombWarnPool.length; i++) {
        const b = itemVisuals.bombs[i];
        if (!b.active) continue;
        roadToWorldAbs(b.s, b.x, b.y, this._absTmp);
        const slot = this._bombWarnPool[bIdx++];
        this.worldAbsToVfxLocal(this._absTmp.wx, this._absTmp.wy, this._absTmp.ws, slot.position);
        slot.groundY = this.getVfxGroundY(slot.position.x, slot.position.z);
        slot.fuseRatio = 1.0 - THREE.MathUtils.clamp(b.fuse / Math.max(0.1, b.maxFuse), 0, 1);
        slot.radius = 4.5;
        this._bombWarnActive.push(slot);
      }
    }

    const riding = !onFoot?.active && !local.crashed;
    let bikeHeading = 0;
    if (riding) {
      if (local.freeRoam && local.worldX !== undefined && local.worldS !== undefined) {
        this.worldAbsToVfxLocal(
          local.worldX,
          local.worldY ?? openWorldGroundY(local.worldX, local.worldS),
          local.worldS,
          this._bikeTrailPos
        );
        bikeHeading = local.heading ?? 0;
        this._bikeTrailFwd.set(-Math.sin(bikeHeading), 0, -Math.cos(bikeHeading));
      } else {
        roadToWorldAbs(local.s, local.x, local.y, this._absTmp);
        this.worldAbsToVfxLocal(this._absTmp.wx, this._absTmp.wy, this._absTmp.ws, this._bikeTrailPos);
        sampleRoadFrame(local.s, this._f);
        this._bikeTrailFwd.set(this._f.tx, 0, this._f.tz).normalize();
        bikeHeading = Math.atan2(this._bikeTrailFwd.x, this._bikeTrailFwd.z);
      }
    }

    const turboActive = riding && local.turboShieldTimer > 0;
    const magnetActive = riding && local.magnetTimer > 0;

    this._itemAuraState.rockets = this._rocketTrailActive;
    this._itemAuraState.bombs = this._bombWarnActive;
    this._itemAuraState.turbo = turboActive
      ? {
          active: true,
          position: this._turboPos.copy(this._bikeTrailPos),
          heading: Math.atan2(this._bikeTrailFwd.x, this._bikeTrailFwd.z),
          speed: local.speed,
          intensity: 0.95,
        }
      : {
          active: false,
          position: this._turboPos,
          heading: 0,
          speed: 0,
        };
    this._itemAuraState.magnet = magnetActive
      ? {
          active: true,
          position: this._magnetPos.copy(this._bikeTrailPos),
          radius: 2.35,
        }
      : {
          active: false,
          position: this._magnetPos,
        };
    this._itemAuraState.bikeTrail = riding
      ? {
          position: this._bikeTrailPos,
          heading: bikeHeading,
          forwardDir: this._bikeTrailFwd,
          speed: local.speed,
          nitro: local.nitroActive || turboActive,
          drifting: Math.abs(local.vx) > 3.2 || Math.abs(local.lean) > 0.42,
          grounded: local.y <= 0.16,
        }
      : undefined;

    this.itemGlslVfx.updateItemAuraAndTrails(dt, timeSec, this._itemAuraState);
  }

  renderPost(dt: number): void {
    this.vfxPost.render(dt);
  }

  dispose(scene: THREE.Scene): void {
    scene.remove(
      this.vfxWorldRoot,
      this.palmFanGusts.group,
      this.headlightBeam,
      this.weatherDropsInst,
      this.crateInst,
      this.rocketInst,
      this.jetInst,
      this.bombInst,
      this.warningRingInst,
      this.interceptorInst,
      this.policeLightRedInst,
      this.policeLightBlueInst,
      this.policeGlowRedInst,
      this.policeGlowBlueInst,
      this.roadblockBarrierInst,
      this.chopperGroup,
      this.chopperBeamMesh,
      this.chopperSpotDisc,
      this.trapInst,
      this.bananaInst,
      this.sniperLaserLine,
      this.particleInst,
      this.nitroJetGroup
    );
    for (const p of this.popups) {
      scene.remove(p.sprite);
      p.sprite.material.dispose();
    }
    this.headlightBeam.geometry.dispose();
    this.headlightBeamMat.dispose();
    this.weatherDropsInst.geometry.dispose();
    this.weatherDropsMat.dispose();
    this.pixelCrateGeo.dispose();
    this.pixelCrateMat.dispose();
    this.pixelInterceptorGeo.dispose();
    this.pixelInterceptorMat.dispose();
    this.policeLightRedInst.geometry.dispose();
    (this.policeLightRedInst.material as THREE.Material).dispose();
    (this.policeLightBlueInst.material as THREE.Material).dispose();
    this.policeGlowRedInst.geometry.dispose();
    (this.policeGlowRedInst.material as THREE.Material).dispose();
    (this.policeGlowBlueInst.material as THREE.Material).dispose();
    this.roadblockBarrierInst.geometry.dispose();
    (this.roadblockBarrierInst.material as THREE.Material).dispose();
    this.chopperBodyMesh.geometry.dispose();
    (this.chopperBodyMesh.material as THREE.Material).dispose();
    this.chopperMainRotor.geometry.dispose();
    (this.chopperMainRotor.material as THREE.Material).dispose();
    this.chopperTailRotor.geometry.dispose();
    (this.chopperTailRotor.material as THREE.Material).dispose();
    this.chopperRedStrobe.geometry.dispose();
    (this.chopperRedStrobe.material as THREE.Material).dispose();
    (this.chopperBlueStrobe.material as THREE.Material).dispose();
    this.chopperBeamMesh.geometry.dispose();
    this.chopperBeamMat.dispose();
    this.chopperSpotDisc.geometry.dispose();
    this.chopperSpotMat.dispose();
    this.rocketInst.geometry.dispose();
    (this.rocketInst.material as THREE.Material).dispose();
    this.jetInst.geometry.dispose();
    (this.jetInst.material as THREE.Material).dispose();
    this.bombInst.geometry.dispose();
    (this.bombInst.material as THREE.Material).dispose();
    this.warningRingInst.geometry.dispose();
    (this.warningRingInst.material as THREE.Material).dispose();
    this.trapInst.geometry.dispose();
    (this.trapInst.material as THREE.Material).dispose();
    this.bananaInst.geometry.dispose();
    (this.bananaInst.material as THREE.Material).dispose();
    this.sniperLaserLine.geometry.dispose();
    this.sniperLaserMat.dispose();
    this.particleInst.geometry.dispose();
    (this.particleInst.material as THREE.Material).dispose();
    this.nitroJetOuterMat.dispose();
    this.nitroJetCoreMat.dispose();
    this.vfxPost.dispose();
    this.dustMotes.dispose();
    this.particleEngine.dispose();
    this.groundDecals.dispose();
    this.disposed = true;
    this.itemGlslVfx.dispose();
    this.aimIndicator?.dispose();
    this.zoneIndicator?.dispose();
  }
}
