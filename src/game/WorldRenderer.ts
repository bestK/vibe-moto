import * as THREE from 'three';
import { AVATAR_COUNT } from './PixelAvatars';
import {
  CURB_WIDTH,
  ROAD_HALF_WIDTH,
  RoadFrame,
  SHOULDER_HALF_WIDTH,
  TRACK_LENGTH,
  WorldAbsPos,
  getBiomeAt,
  getBoostPadInSlot,
  hash1,
  openWorldGroundY,
  roadFrameToLocalWorld,
  roadToLocalWorld,
  roadToWorldAbs,
  roadX,
  roadY,
  sampleRoadFrame,
  signedTrackDelta,
  worldAbsToLocal,
  wrapTrackS,
} from './RoadMath';
import { getPixelAtlas } from './PixelTextures';
import { getChinaAtlas } from './ChinaTextures';
import {
  evaluateWandCollapseEnvelope,
  getHqAssetBankSync,
  getHqVehicleContactShadowSpec,
  loadHqAssetBank,
  prepareHqAvatar,
  type HqAssetBank,
} from './HqAssets';
import { getHqAtlas } from './HqTextures';
import {
  applyWorldPbrOverlay,
  getRealPbrBank,
  loadRealHdriEnvironment,
  updateWorldPbrUniforms,
} from './PbrAssets';
import { ARCADE_CITY_CONFIG, createArcadeCityLandmark, isNearArcadeCity, type ArcadeCityRig } from './ArcadeCityLandmark';
import { getBootLoader } from '../ui/BootLoader';
import {
  createOutdoorPbrEnvironment,
  createZeldaToonMaterial,
  setZeldaToonSpecular,
  updateZeldaWorldUniforms,
} from './ZeldaToon';
import { ZeldaGrassSystem } from './ZeldaGrass';
import { ZeldaSkySystem } from './ZeldaSky';
import { CrossingAnimal } from './AnimalSystem';
import { BikeVisual } from './BikeModel';
import { BlueprintManager, BlueprintRenderData, MAX_BLUEPRINT_BLOCKS } from './BlueprintSystem';
import { getPeerCustomSkin } from './CustomAvatarSystem';
import { MAX_INTERCEPTORS, type ItemVisuals } from './ItemSystem';
import { PURSUIT_PATROL_CAPACITY, type PatrolVisual } from '../gameplay/StreetPursuit';
import { ON_FOOT_SWING_SEC, type OnFootState } from './OnFootController';
import type { EmoteId } from './HumanoidAnimLibrary';
import { PlayerCharacterVisual } from './PlayerCharacterVisual';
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
import { BlockType, VoxelWorld, VoxelWorldVisual, wrapGridZ } from './VoxelWorld';
import type { WeatherId, WeatherRenderSnapshot } from './WeatherSystem';
import { AimIndicator, ZoneIndicator } from '../vfx/core/AimIndicators';
import { DustMotes } from '../vfx/core/DustMotes';
import { GroundDecals } from '../vfx/core/GroundDecals';
import {
  ItemGlslVfx,
  type ItemAuraTrailState,
  type ItemBombWarningInput,
  type ItemRocketTrailInput,
} from '../vfx/core/ItemGlslVfx';
import { LightPool } from '../vfx/core/LightPool';
import { PalmFanGusts } from '../vfx/core/PalmFanGusts';
import { ParticleEngine } from '../vfx/core/ParticleEngine';
import {
  PerformanceQualityController,
  QUALITY_PROFILES as VFX_QUALITY_PROFILES,
  qualityLevelToTier,
  tierToQualityLevel,
} from '../vfx/core/PerformanceQuality';
import type { ParticleChannel, VfxCoreContext } from '../vfx/core/VfxContext';
import { VfxPostProcessing } from '../vfx/core/VfxPostProcessing';
import type {
  AbilityHitZone,
  AimMode,
  QualityLevel,
  VfxStatsSnapshot,
} from '../vfx/types';

// Progressive road LOD slices: 12m rear (-144m..-36m) for 360° open-world turning, 3m near (-24m..+108m), 6m far (+114m..+324m)
const ROAD_SLICE_SNAP = 12.0;
const ROAD_SLICE_OFFSETS: Float32Array = (() => {
  const offs: number[] = [];
  for (let d = -144; d <= -36; d += 12) offs.push(d);
  for (let d = -24; d <= 108; d += 3) offs.push(d);
  for (let d = 114; d <= 324; d += 6) offs.push(d);
  return new Float32Array(offs);
})();
const ROAD_SLICES = ROAD_SLICE_OFFSETS.length; // 91 slices (full 360° open-world visibility!)
const MAX_PARTICLES = 120;
const MAX_PROPS_PER_POOL = 96;
const MAX_TRAFFIC_RENDER = 26;
const MAX_TRUCK_RENDER = 10;
const MAX_TRAFFIC_FX_RENDER = MAX_TRAFFIC_RENDER + MAX_TRUCK_RENDER;
const MAX_FALLEN_CARGO_RENDER = 20;
const MAX_ANIMAL_RENDER = 16;
const MAX_HQ_ANIMAL_PER_SPECIES = 10;
const MAX_RESOURCE_NODES = 48;
const MAX_INTRUDER_SITES = 16;
const MAX_NAMED_BUILDINGS = 24;
const MAX_SIREN_RENDER = 12;
const MAX_POPUPS = 14;
const MAX_WEATHER_DROPS = 220;
const INF_TERRAIN_N = 64; // 64x64 cells @ 11.25m = 720m x 720m (±360m radius, 2.25x fewer verts + incremental scroll!)
const INF_TERRAIN_CELL = 11.25;
const WILD_CELL = 36.0;
const MAX_WILD_PROPS = 144;

interface QualityProfile {
  dprDesktop: number;
  dprMobile: number;
  roadSlices: number;
  propRange: number;
  maxFogFar: number;
  maxWeatherDrops: number;
  maxParticles: number;
}

const QUALITY_PROFILES: readonly QualityProfile[] = [
  // Tier 0: Power-saving mode (bypasses composer & trims effects while preserving crisp HiDPI)
  {
    dprDesktop: 1.35,
    dprMobile: 1.75,
    roadSlices: 72, // 216m ahead + 144m behind
    propRange: 196,
    maxFogFar: 210,
    maxWeatherDrops: 64,
    maxParticles: 48,
  },
  // Tier 1: Balanced mode for laptops & mobile devices (native crisp 2x Retina on phones!)
  {
    dprDesktop: 1.75,
    dprMobile: 2.0,
    roadSlices: 80, // 264m ahead + 144m behind
    propRange: 242,
    maxFogFar: 278,
    maxWeatherDrops: 120,
    maxParticles: 76,
  },
  // Tier 2: Crisp HD mode for fast machines & high-DPI mobile
  {
    dprDesktop: 2.0,
    dprMobile: 2.0,
    roadSlices: ROAD_SLICES, // 324m ahead + 144m behind
    propRange: 295,
    maxFogFar: 425,
    maxWeatherDrops: MAX_WEATHER_DROPS,
    maxParticles: MAX_PARTICLES,
  },
];

const ICE_TINT_COLOR = new THREE.Color(0x6ee7ff);
const HORN_FLASH_COLOR = new THREE.Color(0xfff8d6);

const CARGO_DEBRIS_COLORS = [0x3b82f6, 0xc68642, 0x52b788, 0xe9c46a, 0xd62828, 0x8d99ae] as const;
const TRUCK_CARGO_TINTS = [0xffffff, 0xd8a47f, 0x80ed99] as const;
const GAS_STATION_STOPS = [420, 1620] as const;
const DINER_STOPS = [900, 2100] as const;

interface BoxPartSpec {
  w: number;
  h: number;
  d: number;
  x: number;
  y: number;
  z: number;
  colorHex?: number;
}

function mergeBoxGeometries(parts: readonly BoxPartSpec[], withVertexColors = false): THREE.BufferGeometry {
  const boxVerts = 24;
  const boxIndices = 36;
  const totalVerts = parts.length * boxVerts;
  const totalIndices = parts.length * boxIndices;

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const colors = withVertexColors ? new Float32Array(totalVerts * 3) : null;
  const indices = new Uint16Array(totalIndices);
  const tmpColor = new THREE.Color();

  for (let p = 0; p < parts.length; p++) {
    const part = parts[p];
    const g = new THREE.BoxGeometry(part.w, part.h, part.d);
    g.translate(part.x, part.y, part.z);

    const posArr = g.attributes.position.array as Float32Array;
    const normArr = g.attributes.normal.array as Float32Array;
    const uvArr = g.attributes.uv.array as Float32Array;
    const idxArr = g.index!.array;

    const vOff = p * boxVerts;
    positions.set(posArr, vOff * 3);
    normals.set(normArr, vOff * 3);
    uvs.set(uvArr, vOff * 2);

    if (colors) {
      tmpColor.setHex(part.colorHex ?? 0xffffff);
      for (let v = 0; v < boxVerts; v++) {
        const ci = (vOff + v) * 3;
        colors[ci] = tmpColor.r;
        colors[ci + 1] = tmpColor.g;
        colors[ci + 2] = tmpColor.b;
      }
    }

    const iOff = p * boxIndices;
    for (let k = 0; k < boxIndices; k++) {
      indices[iOff + k] = idxArr[k] + vOff;
    }

    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  if (colors) {
    merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  return merged;
}

export type CameraMode = 0 | 1 | 2; // 0: Arcade Chase, 1: Low Aggressive, 2: First-Person Hood
export type VisualStyle = 'hq' | 'pixel'; // 'hq': Blender Stylized PBR, 'pixel': Classic Retro Pixel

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

const CAR_COLORS = [
  0xe63946, 0x2a9d8f, 0xf4c44e, 0x3f84c7, 0xf78c4f, 0x8b5cf6, 0x46c97a, 0xe8edf2,
];

// Refined daylight automotive metallic lacquer palette for HQ mode (no oversaturated neon/play-doh greens)
const CAR_COLORS_HQ = [
  0xeae6dc, // Pearl Champagne White
  0xc94238, // Rosso Metallic Crimson
  0x345c85, // Deep Cobalt Slate
  0x7d8794, // Titanium Alloy Silver
  0x2f6354, // British Racing Forest Emerald
  0xd99b38, // Sunburst Amber Ochre
  0x7e3448, // Midnight Burgundy Wine
  0x587fa3, // Nordic Steel Blue
];

const BIOME_FOG = [
  new THREE.Color('#c8e4f5'), // 0 Coastal sky-horizon
  new THREE.Color('#b6dec9'), // 1 Pine highland
  new THREE.Color('#e8b288'), // 2 Red canyon
  new THREE.Color('#475285'), // 3 Twilight neon ridge
];

const BIOME_FOG_HQ = [
  new THREE.Color('#9ad0f2'), // 0 Clean airy azure-cyan aerial perspective haze (style reference)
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
  // Bright stylized-PBR sunshine (style-reference.jpg): warm-white key, sky-blue zenith vs sunlit-grass bounce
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
  // Late-afternoon golden variant that stays bright & joyful (no muddy purple twilight)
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
    hemiIntensity: 0.60,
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

const MAX_CAM_ROLL_RAD = THREE.MathUtils.degToRad(2.2);

/**
 * Stylized rounded sunlit broadleaf tree (style reference): tapered trunk + 6 overlapping lumpy canopy
 * lobes with upward-biased normals (classic stylized foliage trick so undersides glow softly with
 * meadow bounce instead of dark-bellied spheres!) and bright golden-lime -> emerald vertex colors.
 */
function createStylizedBroadleafGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const top = new THREE.Color('#b6f258'); // Sunlit golden-lime crown (#8ee04e+ under ACES)
  const side = new THREE.Color('#66c83b'); // Vibrant sunny meadow emerald
  const under = new THREE.Color('#429834'); // Soft sunlit-green underside (no muddy dark belly!)
  const bark = new THREE.Color('#7a5436');
  const tmp = new THREE.Color();

  const trunk = new THREE.CylinderGeometry(0.16, 0.28, 3.0, 8, 1, true).toNonIndexed();
  trunk.translate(0, 1.45, 0);
  const tp = trunk.attributes.position.array as Float32Array;
  const tn = trunk.attributes.normal.array as Float32Array;
  for (let i = 0; i < tp.length; i += 3) {
    pos.push(tp[i], tp[i + 1], tp[i + 2]);
    nor.push(tn[i], tn[i + 1], tn[i + 2]);
    const shade = 0.78 + 0.22 * Math.min(1, tp[i + 1] / 3.0);
    col.push(bark.r * shade, bark.g * shade, bark.b * shade);
  }
  trunk.dispose();

  const blobs = [
    { x: 0.0, y: 3.85, z: 0.0, r: 1.72 },
    { x: 1.05, y: 3.30, z: 0.50, r: 1.25 },
    { x: -1.02, y: 3.35, z: -0.35, r: 1.32 },
    { x: 0.15, y: 4.88, z: -0.22, r: 1.18 },
    { x: -0.45, y: 3.55, z: 0.92, r: 1.08 },
    { x: 0.55, y: 3.45, z: -0.88, r: 1.10 },
  ];
  for (let b = 0; b < blobs.length; b++) {
    const bl = blobs[b];
    const ico = new THREE.IcosahedronGeometry(1, 2);
    const ip = ico.attributes.position.array as Float32Array;
    for (let i = 0; i < ip.length; i += 3) {
      const nx = ip[i];
      const ny = ip[i + 1];
      const nz = ip[i + 2];
      // Organic botanical cluster lumps (continuous across shared vertices)
      const lump =
        1 +
        0.12 * Math.sin(nx * 4.8 + b * 1.9) * Math.cos(nz * 4.1 - b) +
        0.07 * Math.sin(ny * 6.3 + nx * 2.5 + b * 2.7);
      const r = bl.r * lump;
      const px = bl.x + nx * r;
      const py = bl.y + ny * r * 0.88;
      const pz = bl.z + nz * r;
      pos.push(px, py, pz);
      // Upward-biased smooth normal prevents harsh dark shadows on lower canopy hemisphere
      const bnx = nx * 0.82;
      const bny = ny * 0.66 + 0.42;
      const bnz = nz * 0.82;
      const invN = 1 / Math.hypot(bnx, bny, bnz);
      nor.push(bnx * invN, bny * invN, bnz * invN);
      // Bright sunlit crown gradient with soft volumetric core
      const crownH = THREE.MathUtils.smoothstep(py, 2.5, 5.4);
      const upT = THREE.MathUtils.clamp(THREE.MathUtils.smoothstep(ny, -0.65, 0.75) * 0.65 + crownH * 0.45, 0, 1);
      tmp.copy(under).lerp(side, Math.min(1, upT * 1.55));
      tmp.lerp(top, THREE.MathUtils.smoothstep(upT, 0.45, 0.96));
      const core = 0.88 + 0.12 * THREE.MathUtils.smoothstep(Math.hypot(px, pz), 0.35, 2.2);
      col.push(tmp.r * core, tmp.g * core, tmp.b * core);
    }
    ico.dispose();
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Samples the minimum terrain height across a circular prop footprint so boulders and tree trunks
 * sit firmly embedded into hillside slopes without downhill corners ever floating.
 */
function sampleAnchoredGroundY(wx: number, ws: number, radius: number): { minY: number; drop: number } {
  const c = openWorldGroundY(wx, ws);
  const a = openWorldGroundY(wx - radius, ws);
  const b = openWorldGroundY(wx + radius, ws);
  const d = openWorldGroundY(wx, ws - radius);
  const e = openWorldGroundY(wx, ws + radius);
  const minY = Math.min(c, a, b, d, e);
  const maxY = Math.max(c, a, b, d, e);
  return { minY, drop: maxY - minY };
}

/** Lamp-local glow geometry: quad 0 = camera-facing glow billboard, quad 1 = ground light pool (aKind). */
function createLampGlowGeometry(): THREE.BufferGeometry {
  const positions = new Float32Array([
    // billboard (xy corners)
    -1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0,
    // ground pool (xz corners)
    -1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1,
  ]);
  const kinds = new Float32Array([0, 0, 0, 0, 1, 1, 1, 1]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aKind', new THREE.BufferAttribute(kinds, 1));
  geo.setIndex([0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6]);
  return geo;
}

function createLampGlowMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uIntensity: { value: 0 },
      uColor: { value: new THREE.Color(1.0, 0.78, 0.5) },
    },
    vertexShader: /* glsl */ `
      attribute float aKind;
      varying vec2 vQuad;
      varying float vKind;
      varying float vFade;
      void main() {
        vKind = aKind;
        vec4 mvPos;
        if ( aKind < 0.5 ) {
          vec4 head = instanceMatrix * vec4( 1.32, 5.88, 0.0, 1.0 );
          mvPos = modelViewMatrix * head;
          mvPos.xy += position.xy * 1.45;
          vQuad = position.xy;
        } else {
          vec4 g = instanceMatrix * vec4( 1.32 + position.x * 4.8, 0.1, position.z * 4.8, 1.0 );
          mvPos = modelViewMatrix * g;
          vQuad = position.xz;
        }
        vFade = 1.0 - smoothstep( 110.0, 230.0, -mvPos.z );
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uIntensity;
      uniform vec3 uColor;
      varying vec2 vQuad;
      varying float vKind;
      varying float vFade;
      void main() {
        float r2 = dot( vQuad, vQuad );
        float a = vKind < 0.5
          ? exp( -r2 * 4.2 ) * 0.75 + exp( -r2 * 22.0 ) * 0.9
          : exp( -r2 * 3.0 ) * 0.30;
        a *= ( 1.0 - smoothstep( 0.86, 1.0, sqrt( r2 ) ) ) * uIntensity * vFade;
        gl_FragColor = vec4( uColor * a, 1.0 );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
}

interface WeatherDrop {
  rx: number;
  ry: number;
  rz: number;
  phase: number;
  speedMul: number;
}

interface IntruderMarkerSlot {
  wire: THREE.LineSegments;
  sprite: THREE.Sprite;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  tex: THREE.CanvasTexture;
  lastKey: string;
}

export class WorldRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  public readonly vfxWorldRoot = new THREE.Group();
  private vfxAnchorX = 0;
  private vfxAnchorY = 0;
  private vfxAnchorS = 0;
  private vfxAnchorInitialized = false;
  private lastOriginX = 0;
  private lastOriginY = 0;
  private lastOriginS = 0;
  private lastSceneDrawCalls = 0;
  private lastSceneTriangles = 0;
  private readonly vfxPost: VfxPostProcessing;
  private readonly lightPool: LightPool;
  private readonly dustMotes: DustMotes;
  private readonly particleEngine: ParticleEngine;
  private readonly groundDecals: GroundDecals;
  private readonly palmFanGusts = new PalmFanGusts();
  private readonly aimIndicator: AimIndicator;
  private readonly zoneIndicator: ZoneIndicator;
  private readonly perfQuality: PerformanceQualityController;
  private readonly vfxContext: VfxCoreContext;
  private readonly itemGlslVfx: ItemGlslVfx;
  private abilityHitHandler: ((zone: AbilityHitZone) => void) | null = null;
  private vfxSfxHandler: ((kind: string) => void) | null = null;
  private readonly _raycaster = new THREE.Raycaster();
  private readonly _ndc2 = new THREE.Vector2();
  private readonly _rayPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly _rayHit = new THREE.Vector3();
  private readonly _vfxTmp = new THREE.Vector3();
  private readonly _vfxTmp2 = new THREE.Vector3();
  private readonly _vfxDir = new THREE.Vector3();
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
  private readonly fog: THREE.Fog;
  private readonly skyDome: THREE.Mesh;
  private readonly skyDomeMat: THREE.MeshBasicMaterial;
  private readonly skyDomeBlend: THREE.Mesh;
  private readonly skyDomeBlendMat: THREE.MeshBasicMaterial;
  private readonly zeldaSky: ZeldaSkySystem;
  private readonly zeldaGrass: ZeldaGrassSystem;
  private pbrEnvMap: THREE.Texture;
  private readonly _syncedSunDir = new THREE.Vector3(HQ_SUN_OFFSET_X, HQ_SUN_OFFSET_Y, HQ_SUN_OFFSET_Z).normalize();
  private readonly pixelPostMat: THREE.MeshLambertMaterial;
  private readonly hqPostMat: THREE.MeshStandardMaterial;
  private readonly hqRockMat: THREE.MeshStandardMaterial;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly headlightBeam: THREE.Mesh;
  private readonly headlightBeamMat: THREE.MeshBasicMaterial;
  private readonly weatherDropsInst: THREE.InstancedMesh;
  private readonly weatherDropsMat: THREE.MeshBasicMaterial;
  private readonly weatherDrops: WeatherDrop[] = [];
  private lastWeatherDropCount = 0;
  private lastSkyWeather: WeatherId = 'clear';
  private lastSkyPrev: WeatherId = 'clear';
  private lastWeatherLampBoost = false;

  // Visual style mode ('hq' = Zelda Cel-Shaded Toon, 'pixel' = Classic Retro Pixel)
  private visualStyle: VisualStyle = 'hq';
  private hqBank: HqAssetBank | null = null;
  private hqModelsApplied = false;

  // High-speed supersonic twin-exhaust GLSL afterburner jet & off-road grass feedback state
  private readonly nitroJetGroup = new THREE.Group();
  private readonly nitroJetOuterMat: THREE.ShaderMaterial;
  private readonly nitroJetCoreMat: THREE.ShaderMaterial;
  private nitroJetIntensity = 0;
  private nitroSparkAccum = 0;
  private offroadDustAccum = 0;
  private smoothSpeedIntensity = 0;

  // Dynamic sliding road geometries (updated in-place, 0 allocs/frame)
  private readonly roadGeo: THREE.BufferGeometry;
  private readonly roadMesh: THREE.Mesh;
  private readonly pixelRoadMat: THREE.MeshLambertMaterial;
  private readonly hqRoadMat: THREE.MeshStandardMaterial;
  private readonly curbLGeo: THREE.BufferGeometry;
  private readonly curbRGeo: THREE.BufferGeometry;
  private readonly curbLMesh: THREE.Mesh;
  private readonly curbRMesh: THREE.Mesh;
  private readonly pixelCurbMat: THREE.MeshLambertMaterial;
  private readonly hqCurbMat: THREE.MeshStandardMaterial;
  private readonly pixelTerrainMat: THREE.MeshLambertMaterial;
  private readonly hqTerrainMat: THREE.MeshStandardMaterial;
  private readonly infiniteTerrainGeo: THREE.BufferGeometry;
  private readonly infiniteTerrainMesh: THREE.Mesh;
  private lastTerrSnapX = Number.NaN;
  private lastTerrSnapS = Number.NaN;

  // Saved original pixel geometries/materials for instant HQ <-> Pixel toggling
  private readonly pixelPineGeo: THREE.BufferGeometry;
  private readonly pixelPineMat: THREE.Material;
  private readonly pixelPalmGeo: THREE.BufferGeometry;
  private readonly pixelPalmMat: THREE.Material;
  private readonly pixelRockGeo: THREE.BufferGeometry;
  private readonly pixelRockMat: THREE.Material;
  private readonly pixelCarBodyGeo: THREE.BufferGeometry;
  private readonly pixelCarBodyMat: THREE.Material;
  private readonly pixelTruckCabGeo: THREE.BufferGeometry;
  private readonly pixelTruckCabMat: THREE.Material;
  private readonly pixelInterceptorGeo: THREE.BufferGeometry;
  private readonly pixelInterceptorMat: THREE.Material;
  private readonly pixelCrateGeo: THREE.BufferGeometry;
  private readonly pixelCrateMat: THREE.Material;
  private readonly pixelResCrystalGeo: THREE.BufferGeometry;
  private readonly pixelResCrystalMat: THREE.Material;

  // Infinite procedural wilderness props (trees & boulders beyond the highway, snapped 36m grid)
  private readonly wildGroup = new THREE.Group();
  private readonly wildTrunkInst: THREE.InstancedMesh;
  private readonly wildPineInst: THREE.InstancedMesh;
  private readonly wildRockInst: THREE.InstancedMesh;
  private lastWildSnapX = Number.NaN;
  private lastWildSnapS = Number.NaN;

  // Open-World Voxel Building + On-Foot 3D Character + Parked Bike Beacon
  private readonly voxelVisual: VoxelWorldVisual;
  private voxelAnchorX = Number.NaN;
  private voxelAnchorY = 0;
  private voxelAnchorS = Number.NaN;
  private readonly charVisual: PlayerCharacterVisual;
  private readonly bikeBeaconMesh: THREE.Mesh;
  private freeCamYaw = 0;
  private freeCamYawInit = false;

  // Coarse floating-origin anchors for zero-thrash grass & roadside prop translation while sprinting
  private readonly propsGroup = new THREE.Group();
  private propsAnchorX = Number.NaN;
  private propsAnchorS = Number.NaN;
  private grassAnchorX = Number.NaN;
  private grassAnchorS = Number.NaN;
  private grassBaseSnapX = 0;
  private grassBaseSnapS = 0;
  private grassLastBiome = -1;
  private grassLastTier = -1;
  private grassLastUpdateSec = -10;
  private lastShadowOnFoot = false;

  // Natural World Resource Nodes (rotating crystal/crate clusters + pedestals + vertical light pillars)
  private readonly resCrystalInst: THREE.InstancedMesh;
  private readonly resBaseInst: THREE.InstancedMesh;
  private readonly resPillarInst: THREE.InstancedMesh;
  private lastResNodeCount = 0;
  private lastResPillarCount = 0;

  // Blueprint 3D gold selection box wireframe + translucent cyan reconstruction preview
  private readonly bpSelWire: THREE.LineSegments;
  private readonly bpSelFill: THREE.Mesh;
  private readonly bpPreviewWire: THREE.LineSegments;
  private readonly bpPreviewInst: THREE.InstancedMesh;
  private lastBpPreviewCount = 0;

  // 3D Intruder Warning Markers at destroyed player buildings (up to 16 active, created lazily)
  private readonly intruderPillarInst: THREE.InstancedMesh;
  private readonly intruderUnitEdgesGeo: THREE.EdgesGeometry;
  private readonly intruderWireMat: THREE.LineBasicMaterial;
  private readonly intruderMarkers: IntruderMarkerSlot[] = [];
  private lastIntruderCount = 0;

  // 3D Floating Signposts for Named Buildings (up to 24 active, created lazily)
  private readonly buildingSigns: {
    sprite: THREE.Sprite;
    canvas: HTMLCanvasElement;
    ctx: CanvasRenderingContext2D;
    tex: THREE.CanvasTexture;
    lastKey: string;
  }[] = [];
  private lastBuildingSignCount = 0;

  // 3D Cyan/Gold Navigation Waypoint Sky Pillar + Ground Ring + Billboard Sprite (label canvas created lazily)
  private readonly navBeaconGroup = new THREE.Group();
  private readonly navOuterPillar: THREE.Mesh;
  private readonly navInnerPillar: THREE.Mesh;
  private readonly navOuterRing: THREE.Mesh;
  private readonly navInnerRing: THREE.Mesh;
  private readonly navDiamond: THREE.Mesh;
  private navLabelSprite: THREE.Sprite | null = null;
  private navLabelCanvas: HTMLCanvasElement | null = null;
  private navLabelCtx: CanvasRenderingContext2D | null = null;
  private navLabelTex: THREE.CanvasTexture | null = null;
  private lastNavLabelKey = '';

  // Instanced roadside scenery pools
  private readonly trunkInst: THREE.InstancedMesh;
  private readonly pineInst: THREE.InstancedMesh;
  private readonly palmInst: THREE.InstancedMesh;
  private readonly rockInst: THREE.InstancedMesh;
  private readonly postInst: THREE.InstancedMesh;
  private readonly lampInst: THREE.InstancedMesh;
  private readonly sedanContactShadowInst: THREE.InstancedMesh;
  private readonly broadleafInst: THREE.InstancedMesh;
  private readonly raceContactShadowInst: THREE.InstancedMesh;
  private readonly truckContactShadowInst: THREE.InstancedMesh;
  private readonly lampLensInst: THREE.InstancedMesh;
  private readonly lampLensMat: THREE.MeshBasicMaterial;
  private readonly lampGlowInst: THREE.InstancedMesh;
  private readonly lampGlowMat: THREE.ShaderMaterial;
  private lampGlowLevel = 0;
  private readonly boostInst: THREE.InstancedMesh;
  private readonly boostMat: THREE.MeshBasicMaterial;
  private readonly billboardBoards: THREE.Mesh[] = [];
  private readonly billboardPolesInst: THREE.InstancedMesh;
  private readonly lapArchGroup: THREE.Group;
  private readonly pixelLapArchFrame: THREE.Mesh;
  private readonly lapArchBannerMat: THREE.MeshBasicMaterial;
  private hqLapArchModel: THREE.Group | null = null;
  private readonly gasStationGroup: THREE.Group;
  private readonly pixelGasBody: THREE.Group;
  private readonly gasSignMat: THREE.MeshBasicMaterial;
  private hqGasModel: THREE.Group | null = null;
  private readonly dinerGroup: THREE.Group;
  private readonly pixelDinerBody: THREE.Group;
  private readonly dinerSignMat: THREE.MeshBasicMaterial;
  private hqDinerModel: THREE.Group | null = null;
  private readonly arcadeCityRig: ArcadeCityRig;

  // Particle pool
  private readonly particles: Particle[] = [];
  private readonly particleInst: THREE.InstancedMesh;
  private lastParticleCount = 0;
  private shadowFrameCounter = 0;
  private terrBaseColScratch: Float32Array | null = null;

  // 3D comic hit popups
  private readonly popups: HitPopup[] = [];

  // Instanced traffic visuals (cuts up to 260 car draw calls down to 4-5!)
  private readonly carBodyInst: THREE.InstancedMesh;
  private readonly raceCarInst: THREE.InstancedMesh;
  private readonly carCabinInst: THREE.InstancedMesh;
  private readonly carWheelsInst: THREE.InstancedMesh;
  private readonly carLightsInst: THREE.InstancedMesh;
  private readonly carSirenInst: THREE.InstancedMesh;
  private readonly carSirenMat: THREE.MeshBasicMaterial;
  private readonly carFreezeInst: THREE.InstancedMesh;
  private readonly carHornFlashInst: THREE.InstancedMesh;
  private lastTrafficCount = 0;
  private lastRaceCarCount = 0;
  private lastFreezeCount = 0;
  private lastHornFlashCount = 0;

  // Instanced Chinese overloaded cargo trucks (3 draw calls) + fallen cargo debris (1 draw call)
  private readonly truckCabInst: THREE.InstancedMesh;
  private readonly truckRearInst: THREE.InstancedMesh;
  private readonly truckCargoInst: THREE.InstancedMesh;
  private readonly fallenCargoInst: THREE.InstancedMesh;
  private lastTruckCount = 0;
  private lastFallenCargoCount = 0;

  // Instanced crossing animals (classic 3-pool pixel herd + 5 distinct HQ Zelda toon species pools!)
  private readonly animalBodyInst: THREE.InstancedMesh;
  private readonly animalHeadInst: THREE.InstancedMesh;
  private readonly animalLegsInst: THREE.InstancedMesh;
  private lastAnimalCount = 0;
  private readonly animalCowInst: THREE.InstancedMesh;
  private readonly animalSheepInst: THREE.InstancedMesh;
  private readonly animalDogInst: THREE.InstancedMesh;
  private readonly animalBoarInst: THREE.InstancedMesh;
  private readonly animalGooseInst: THREE.InstancedMesh;
  private lastHqAnimalCounts = { cow: 0, sheep: 0, dog: 0, boar: 0, goose: 0 };

  // Instanced powerup & hazard visuals (0 draw calls when inactive!)
  private readonly crateInst: THREE.InstancedMesh;
  private readonly rocketInst: THREE.InstancedMesh;
  private readonly jetInst: THREE.InstancedMesh;
  private readonly bombInst: THREE.InstancedMesh;
  private readonly warningRingInst: THREE.InstancedMesh;
  private readonly interceptorInst: THREE.InstancedMesh;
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
  private lastTrapCount = 0;
  private lastBananaCount = 0;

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

  // Camera, unified adaptive performance governor & presentation controls
  cameraMode: CameraMode = 0;
  pixelScale = 1; // 1 = HD crisp, 2 = chunky retro pixel grid
  private isCoarsePointer: boolean;
  private readonly maxBootTier: 0 | 1 | 2;
  private qualityTier: 0 | 1 | 2;
  private effectiveDpr = 1;
  private camOccludePull = 0;
  private camOccludeLift = 0;
  private readonly _camAbsOut: WorldAbsPos = { wx: 0, wy: 0, ws: 0 };
  private readonly _camBikeAbs: WorldAbsPos = { wx: 0, wy: 0, ws: 0 };
  private lastRoadBuiltS = Number.NaN;
  private lastRoadBuiltX = Number.NaN;
  private lastRoadBuiltY = Number.NaN;
  private lastRoadSlicesBuilt = -1;
  private lastPropsBuiltS = Number.NaN;
  private lastPropsBuiltX = Number.NaN;
  private lastPropsBuiltY = Number.NaN;
  private lastPropsLampBoost = false;
  private lastPropsRange = -1;
  private lastCssW = 0;
  private lastCssH = 0;
  private observedCssW = 0;
  private observedCssH = 0;
  private canvasResizeObserver: ResizeObserver | null = null;
  private lastDpr = 0;
  private lastPixelScale = 0;
  private shakeTime = 0;
  private readonly combatFlashes = new Map<string, number>();
  private readonly combatFlashMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff });
  private readonly combatFlashRestore: Array<{ mesh: THREE.Mesh; material: THREE.Material | THREE.Material[] }> = [];
  private combatPushTime = 0;
  private localRiderId = '';
  private nextWarmupAvatar = 0;
  private avatarWarmupPending = false;
  private shakeIntensity = 0;
  private currentFov = 68;
  private currentCamRoll = 0;
  private footWasGrounded = true;
  private footLastVy = 0;
  private footLandDip = 0;
  private footLandDipVel = 0;
  private footWalkBob = 0;
  private smoothFogColor = BIOME_FOG_HQ[0].clone();
  private smoothTerrainTint = BIOME_TERRAIN_HQ[0].clone();

  // Pre-allocated scratch math objects (ZERO GC per frame)
  private readonly _f: RoadFrame = {
    x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: -1,
    rx: 1, ry: 0, rz: 0, ux: 0, uy: 1, uz: 0,
    curvature: 0, tangentLen: 1, bank: 0,
  };
  private readonly _fCam: RoadFrame = {
    x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: -1,
    rx: 1, ry: 0, rz: 0, ux: 0, uy: 1, uz: 0,
    curvature: 0, tangentLen: 1, bank: 0,
  };
  private readonly _v1 = new THREE.Vector3();
  private readonly _v2 = new THREE.Vector3();
  private readonly _vR = new THREE.Vector3();
  private readonly _vU = new THREE.Vector3();
  private readonly _vB = new THREE.Vector3();
  private readonly _m4 = new THREE.Matrix4();
  private readonly _q = new THREE.Quaternion();
  private readonly _q2 = new THREE.Quaternion();
  private readonly _shadowPos = new THREE.Vector3();
  private readonly _shadowQ = new THREE.Quaternion();
  private readonly _pivotUp = new THREE.Vector3();
  private readonly _rotUp = new THREE.Vector3();
  private readonly _euler = new THREE.Euler();
  private readonly _scale = new THREE.Vector3();
  private readonly _dummy = new THREE.Object3D();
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
  private wpbrWetness = 0;
  private nitroFovPunch = 0;
  private lastNitroForFov = false;
  private readonly _camShake = new THREE.Vector3();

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
    // Ordinary/low-core laptops & mobile start at balanced tier 1; stronger machines start at tier 2
    const initialTier: 0 | 1 | 2 =
      cores <= 2 || mem <= 2 ? 0 : cores <= 4 || mem <= 4 || this.isCoarsePointer ? 1 : 2;
    this.maxBootTier = initialTier === 0 ? 1 : 2;
    this.qualityTier = initialTier;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: false,
      antialias: true, // smooth crisp edges for Art-of-Rally stylized cinema!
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
    // Procedural HDR PMREM fallback on frame 0, seamlessly upgraded to real CC0 32-bit sky_day_1k.hdr once loaded!
    this.pbrEnvMap = createOutdoorPbrEnvironment(this.renderer, this._syncedSunDir);
    this.scene.environment = this.pbrEnvMap;
    loadRealHdriEnvironment(this.renderer).then((hdrEnv) => {
      if (hdrEnv) {
        this.pbrEnvMap = hdrEnv;
        if (this.visualStyle === 'hq') {
          this.scene.environment = hdrEnv;
        }
      }
    });

    this.camera = new THREE.PerspectiveCamera(68, window.innerWidth / window.innerHeight, 0.15, 760);
    this.scene.add(this.camera);

    const atlas = getPixelAtlas();
    const hqAtlas = getHqAtlas();
    const pbrBank = getRealPbrBank(this.renderer);
    // Calibrate true 1:1 physical square tiling for real photographic 1K asphalt & concrete maps
    // NOTE: V repeats are integers so the 12 m (road) / 4 m (curb) ribbon UV re-basing never pops the texture.
    pbrBank.asphalt.map.repeat.set(3.6, 3);
    pbrBank.asphalt.normalMap.repeat.set(3.6, 3);
    pbrBank.asphalt.roughnessMap.repeat.set(3.6, 3);
    pbrBank.concrete.map.repeat.set(0.6, 3);
    pbrBank.concrete.normalMap.repeat.set(0.6, 3);
    pbrBank.concrete.roughnessMap.repeat.set(0.6, 3);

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

    // Painterly Breath of the Wild Sky Dome, 3D Cel-Shaded Clouds & Distant Hyrule Mountain Silhouettes
    this.zeldaSky = new ZeldaSkySystem();
    this.scene.add(this.zeldaSky.group);

    // Wind-Swept Hyrule Grass & Wildflower Meadow System
    this.zeldaGrass = new ZeldaGrassSystem();
    this.scene.add(this.zeldaGrass.group);

    // Physically balanced coastal outdoor lighting: warm afternoon sun + sky/ground hemisphere + subtle bounce fill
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
    this.sunLight.shadow.camera.left = -34;
    this.sunLight.shadow.camera.right = 34;
    this.sunLight.shadow.camera.top = 34;
    this.sunLight.shadow.camera.bottom = -34;
    this.sunLight.shadow.camera.left = -31;
    this.sunLight.shadow.camera.right = 31;
    this.sunLight.shadow.camera.top = 31;
    this.sunLight.shadow.camera.bottom = -31;
    // Texel-snapped (see snapShadowFrustumToTexels) -> small constant + slope-scaled normal bias = zero acne/peter-panning
    this.sunLight.shadow.bias = -0.00018;
    this.sunLight.shadow.normalBias = 0.022;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Subtle shadowless opposite sky bounce light (real reflections come from PMREM environment!)
    this.rimLight = new THREE.DirectionalLight('#b0d4f8', 0.16);
    this.rimLight.position.set(52, 24, 38);
    this.rimLight.target.position.set(0, 0, -14);
    this.rimLight.castShadow = false;
    this.scene.add(this.rimLight);
    this.scene.add(this.rimLight.target);

    // Sliding ribbon meshes (road, curbs, terrain shoulders) with real photographic CC0 PBR maps & Pixel fallback
    this.roadGeo = this.createRibbonGeometry(ROAD_SLICES);
    this.pixelRoadMat = new THREE.MeshLambertMaterial({ map: atlas.road, color: 0xffffff });
    this.hqRoadMat = createZeldaToonMaterial({
      name: 'hq_road',
      surfaceKind: 'asphalt',
      map: pbrBank.asphalt.map,
      normalMap: pbrBank.asphalt.normalMap,
      normalScale: new THREE.Vector2(0.62, 0.62),
      // Lane-aligned packed surface map: R paint integrity, G roughness (tire-wear grooves), B cavity
      roughnessMap: hqAtlas.roadRoughnessMap,
      roughness: 1.0,
      metalness: 0.02,
      envMapIntensity: 0.74,
      color: 0xffffff,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -2,
      highwayMarkings: true,
      worldCloudShadows: true,
    });
    applyWorldPbrOverlay(this.hqRoadMat, 'road');
    this.roadMesh = new THREE.Mesh(this.roadGeo, this.hqRoadMat);
    this.roadMesh.frustumCulled = false;
    this.roadMesh.receiveShadow = true;
    this.scene.add(this.roadMesh);

    // Local bike soft conical headlight beam for low-visibility weather (Storm, Fog, Snow, Sunset)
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
    this.scene.add(this.headlightBeam);

    // Instanced 3D weather precipitation pool (rain streaks / drifting snowflakes / fog wisps)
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
    this.scene.add(this.weatherDropsInst);
    for (let i = 0; i < MAX_WEATHER_DROPS; i++) {
      this.weatherDrops.push({
        rx: (Math.random() - 0.5) * 44,
        ry: Math.random() * 18,
        rz: -2 - Math.random() * 48,
        phase: Math.random() * Math.PI * 2,
        speedMul: 0.78 + Math.random() * 0.48,
      });
    }

    this.pixelCurbMat = new THREE.MeshLambertMaterial({ map: atlas.curb });
    this.hqCurbMat = createZeldaToonMaterial({
      name: 'hq_curb',
      surfaceKind: 'rock',
      map: pbrBank.concrete.map,
      normalMap: pbrBank.concrete.normalMap,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap: pbrBank.concrete.roughnessMap,
      roughness: 1.0,
      metalness: 0.02,
      envMapIntensity: 0.6,
      color: 0xffffff,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -2,
      curbMarkings: true,
    });
    applyWorldPbrOverlay(this.hqCurbMat, 'curb');
    this.curbLGeo = this.createRibbonGeometry(ROAD_SLICES);
    this.curbLMesh = new THREE.Mesh(this.curbLGeo, this.hqCurbMat);
    this.curbLMesh.frustumCulled = false;
    this.scene.add(this.curbLMesh);

    this.curbRGeo = this.createRibbonGeometry(ROAD_SLICES);
    this.curbRMesh = new THREE.Mesh(this.curbRGeo, this.hqCurbMat);
    this.curbRMesh.frustumCulled = false;
    this.scene.add(this.curbRMesh);

    this.pixelTerrainMat = new THREE.MeshLambertMaterial({
      map: atlas.terrain,
      color: this.smoothTerrainTint,
      vertexColors: true,
    });
    this.hqTerrainMat = createZeldaToonMaterial({
      name: 'hq_terrain',
      surfaceKind: 'terrain',
      map: pbrBank.grass.map,
      normalMap: pbrBank.grass.normalMap,
      normalScale: new THREE.Vector2(0.68, 0.68),
      roughnessMap: pbrBank.grass.roughnessMap,
      cliffMap: pbrBank.cliff.map,
      cliffNormalMap: pbrBank.cliff.normalMap,
      cliffRoughnessMap: pbrBank.cliff.roughnessMap,
      roughness: 1.0,
      metalness: 0.0,
      envMapIntensity: 0.28,
      color: this.smoothTerrainTint,
      vertexColors: true,
      worldCloudShadows: true,
      terrainCliffBlend: true,
    });
    applyWorldPbrOverlay(this.hqTerrainMat, 'terrain');
    this.infiniteTerrainGeo = this.createInfiniteTerrainGeometry(INF_TERRAIN_N, INF_TERRAIN_CELL);
    this.infiniteTerrainMesh = new THREE.Mesh(this.infiniteTerrainGeo, this.hqTerrainMat);
    this.infiniteTerrainMesh.frustumCulled = false;
    this.infiniteTerrainMesh.receiveShadow = true;
    this.scene.add(this.infiniteTerrainMesh);

    // Minecraft-style Voxel World renderer + On-Foot 3D Character + Parked Bike Beacon
    this.voxelVisual = new VoxelWorldVisual();
    this.scene.add(this.voxelVisual.group);

    this.charVisual = new PlayerCharacterVisual();
    this.charVisual.root.visible = false;
    this.scene.add(this.charVisual.root);
    this.camera.add(this.charVisual.fpHandGroup);

    const beaconGeo = new THREE.OctahedronGeometry(0.42, 0);
    this.bikeBeaconMesh = new THREE.Mesh(
      beaconGeo,
      new THREE.MeshBasicMaterial({ color: 0x00f5d4 })
    );
    this.bikeBeaconMesh.visible = false;
    this.scene.add(this.bikeBeaconMesh);

    // Natural World Resource Node instanced visuals (3 draw calls total, 0 when empty)
    const resClusterGeo = mergeBoxGeometries([
      { w: 0.92, h: 0.92, d: 0.92, x: 0, y: 0, z: 0 },
      { w: 0.48, h: 1.28, d: 0.48, x: 0.42, y: 0.14, z: 0.25 },
      { w: 0.44, h: 0.84, d: 0.44, x: -0.42, y: -0.1, z: -0.28 },
    ]);
    const resClusterMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.pixelResCrystalGeo = resClusterGeo;
    this.pixelResCrystalMat = resClusterMat;
    this.resCrystalInst = this.makeInstanced(
      resClusterGeo,
      resClusterMat,
      MAX_RESOURCE_NODES
    );
    this._tmpColor.setHex(0xffffff);
    this.resCrystalInst.setColorAt(0, this._tmpColor);
    this.resCrystalInst.instanceColor!.setUsage(THREE.DynamicDrawUsage);

    const resBaseGeo = mergeBoxGeometries([
      { w: 2.1, h: 0.24, d: 2.1, x: 0, y: 0.12, z: 0 },
      { w: 1.5, h: 0.22, d: 1.5, x: 0, y: 0.34, z: 0 },
    ]);
    this.resBaseInst = this.makeInstanced(
      resBaseGeo,
      new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }),
      MAX_RESOURCE_NODES
    );
    this.resBaseInst.setColorAt(0, this._tmpColor);
    this.resBaseInst.instanceColor!.setUsage(THREE.DynamicDrawUsage);

    const resPillarGeo = new THREE.BoxGeometry(0.46, 15.0, 0.46);
    resPillarGeo.translate(0, 7.8, 0);
    this.resPillarInst = this.makeInstanced(
      resPillarGeo,
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.24,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
      MAX_RESOURCE_NODES
    );
    this.resPillarInst.setColorAt(0, this._tmpColor);
    this.resPillarInst.instanceColor!.setUsage(THREE.DynamicDrawUsage);

    // Blueprint gold selection wireframe + translucent cyan reconstruction footprint preview
    const unitEdgesGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1));
    this.bpSelWire = new THREE.LineSegments(
      unitEdgesGeo,
      new THREE.LineBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.96 })
    );
    this.bpSelWire.frustumCulled = false;
    this.bpSelWire.visible = false;
    this.scene.add(this.bpSelWire);

    this.bpSelFill = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial({
        color: 0xffd166,
        transparent: true,
        opacity: 0.1,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    this.bpSelFill.frustumCulled = false;
    this.bpSelFill.visible = false;
    this.scene.add(this.bpSelFill);

    this.bpPreviewWire = new THREE.LineSegments(
      unitEdgesGeo,
      new THREE.LineBasicMaterial({ color: 0x00f5d4, transparent: true, opacity: 0.95 })
    );
    this.bpPreviewWire.frustumCulled = false;
    this.bpPreviewWire.visible = false;
    this.scene.add(this.bpPreviewWire);

    this.bpPreviewInst = this.makeInstanced(
      new THREE.BoxGeometry(0.96, 0.96, 0.96),
      new THREE.MeshBasicMaterial({
        color: 0x00f5d4,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
      }),
      MAX_BLUEPRINT_BLOCKS
    );

    // 3D Intruder Warning Markers at destroyed building sites (red pulsing box + laser pillar + billboard label)
    const intruderPillarGeo = new THREE.BoxGeometry(0.34, 18.0, 0.34);
    intruderPillarGeo.translate(0, 9.0, 0);
    this.intruderPillarInst = this.makeInstanced(
      intruderPillarGeo,
      new THREE.MeshBasicMaterial({
        color: 0xff2244,
        transparent: true,
        opacity: 0.36,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
      MAX_INTRUDER_SITES
    );

    this.intruderUnitEdgesGeo = unitEdgesGeo;
    this.intruderWireMat = new THREE.LineBasicMaterial({
      color: 0xff2a44,
      transparent: true,
      opacity: 0.96,
    });
    // Intruder warning markers (up to 16) and named building signposts (up to 24)
    // allocate their 2D canvas/sprite slots lazily on first use to minimize mobile canvas memory.

    // 3D Navigation Waypoint Sky Pillar (120m tall cyan/gold beam + ground rings + billboard sprite)
    const navOuterGeo = new THREE.CylinderGeometry(0.62, 1.08, 120, 8, 1, true);
    navOuterGeo.translate(0, 60, 0);
    this.navOuterPillar = new THREE.Mesh(
      navOuterGeo,
      new THREE.MeshBasicMaterial({
        color: 0x00f5d4,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        fog: false,
      })
    );
    this.navOuterPillar.frustumCulled = false;
    this.navBeaconGroup.add(this.navOuterPillar);

    const navInnerGeo = new THREE.CylinderGeometry(0.22, 0.36, 120, 6, 1, true);
    navInnerGeo.translate(0, 60, 0);
    this.navInnerPillar = new THREE.Mesh(
      navInnerGeo,
      new THREE.MeshBasicMaterial({
        color: 0xffd166,
        transparent: true,
        opacity: 0.62,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        fog: false,
      })
    );
    this.navInnerPillar.frustumCulled = false;
    this.navBeaconGroup.add(this.navInnerPillar);

    const navOuterRingGeo = new THREE.RingGeometry(2.15, 2.85, 24);
    navOuterRingGeo.rotateX(-Math.PI / 2);
    this.navOuterRing = new THREE.Mesh(
      navOuterRingGeo,
      new THREE.MeshBasicMaterial({
        color: 0x00f5d4,
        transparent: true,
        opacity: 0.82,
        side: THREE.DoubleSide,
        depthWrite: false,
        fog: false,
      })
    );
    this.navOuterRing.position.y = 0.24;
    this.navOuterRing.frustumCulled = false;
    this.navBeaconGroup.add(this.navOuterRing);

    const navInnerRingGeo = new THREE.RingGeometry(1.05, 1.55, 24);
    navInnerRingGeo.rotateX(-Math.PI / 2);
    this.navInnerRing = new THREE.Mesh(
      navInnerRingGeo,
      new THREE.MeshBasicMaterial({
        color: 0xffd166,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        depthWrite: false,
        fog: false,
      })
    );
    this.navInnerRing.position.y = 0.28;
    this.navInnerRing.frustumCulled = false;
    this.navBeaconGroup.add(this.navInnerRing);

    this.navDiamond = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.72, 0),
      new THREE.MeshBasicMaterial({ color: 0xffd166, fog: false })
    );
    this.navDiamond.position.y = 4.8;
    this.navDiamond.frustumCulled = false;
    this.navBeaconGroup.add(this.navDiamond);

    // Navigation billboard canvas/sprite is allocated lazily in ensureNavLabel() on first waypoint.

    this.navBeaconGroup.visible = false;
    this.navBeaconGroup.frustumCulled = false;
    this.scene.add(this.navBeaconGroup);

    // Instanced roadside props (single draw call per category!)
    const trunkGeo = new THREE.BoxGeometry(0.95, 5.2, 0.95);
    trunkGeo.translate(0, 2.6, 0);
    const barkMat = new THREE.MeshLambertMaterial({ map: atlas.bark, flatShading: true });
    this.trunkInst = this.makeInstanced(trunkGeo, barkMat, MAX_PROPS_PER_POOL);

    const pineGeo = new THREE.ConeGeometry(3.2, 7.6, 6);
    pineGeo.translate(0, 7.0, 0);
    const pineMat = new THREE.MeshLambertMaterial({ map: atlas.foliagePine, flatShading: true });
    this.pixelPineGeo = pineGeo;
    this.pixelPineMat = pineMat;
    this.pineInst = this.makeInstanced(pineGeo, pineMat, MAX_PROPS_PER_POOL);

    const palmGeo = new THREE.BoxGeometry(5.6, 1.4, 5.6);
    palmGeo.translate(0, 6.2, 0);
    const palmMat = new THREE.MeshLambertMaterial({ map: atlas.foliagePalm, flatShading: true });
    this.pixelPalmGeo = palmGeo;
    this.pixelPalmMat = palmMat;
    this.palmInst = this.makeInstanced(palmGeo, palmMat, MAX_PROPS_PER_POOL);

    const rockGeo = new THREE.BoxGeometry(6.8, 7.5, 6.4);
    rockGeo.translate(0, 3.4, 0);
    const rockMat = new THREE.MeshLambertMaterial({ map: atlas.canyonRock, flatShading: true });
    this.pixelRockGeo = rockGeo;
    this.pixelRockMat = rockMat;
    // Clean sunlit light-grey meadow boulder material (#9aa3ad matching style-reference.jpg, no muddy brown!)
    this.hqRockMat = createZeldaToonMaterial({
      name: 'hq_meadow_boulder',
      surfaceKind: 'rock',
      color: 0xa0aab4,
      normalMap: pbrBank.concrete.normalMap,
      normalScale: new THREE.Vector2(0.95, 0.95),
      roughnessMap: pbrBank.concrete.roughnessMap,
      roughness: 0.88,
      metalness: 0.02,
      envMapIntensity: 0.44,
      vertexColors: false,
    });
    this.rockInst = this.makeInstanced(rockGeo, rockMat, MAX_PROPS_PER_POOL);

    // Stylized rounded sunlit broadleaf trees (HQ coastal meadows, mixed with palms)
    this.broadleafInst = this.makeInstanced(
      createStylizedBroadleafGeometry(),
      new THREE.MeshStandardMaterial({
        name: 'hq_broadleaf_canopy',
        vertexColors: true,
        roughness: 0.78,
        metalness: 0.0,
        envMapIntensity: 0.52,
      }),
      MAX_PROPS_PER_POOL
    );
    this.broadleafInst.visible = false;

    // Infinite wilderness trees & boulders (anchored in wildGroup so zero CPU between 36m crossings!)
    this.wildTrunkInst = new THREE.InstancedMesh(trunkGeo, barkMat, MAX_WILD_PROPS);
    this.wildTrunkInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.wildTrunkInst.frustumCulled = false;
    this.wildTrunkInst.count = 0;
    this.wildPineInst = new THREE.InstancedMesh(pineGeo, pineMat, MAX_WILD_PROPS);
    this.wildPineInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.wildPineInst.frustumCulled = false;
    this.wildPineInst.count = 0;
    this.wildRockInst = new THREE.InstancedMesh(rockGeo, rockMat, MAX_WILD_PROPS);
    this.wildRockInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.wildRockInst.frustumCulled = false;
    this.wildRockInst.count = 0;
    this.wildGroup.add(this.wildTrunkInst, this.wildPineInst, this.wildRockInst);
    this.scene.add(this.wildGroup);

    // Sleek galvanized highway delineator post with concrete footing & reflective top band
    const postGeo = mergeBoxGeometries(
      [
        { w: 0.14, h: 1.05, d: 0.14, x: 0, y: 0.52, z: 0, colorHex: 0x9aa3ae },
        { w: 0.24, h: 0.18, d: 0.24, x: 0, y: 0.09, z: 0, colorHex: 0x626972 },
        { w: 0.155, h: 0.16, d: 0.155, x: 0, y: 0.88, z: 0, colorHex: 0xc93b3b },
      ],
      true
    );
    this.pixelPostMat = new THREE.MeshLambertMaterial({ color: 0xe9ecef, flatShading: true });
    this.hqPostMat = createZeldaToonMaterial({
      name: 'hq_steel_post',
      surfaceKind: 'metal',
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.36,
      metalness: 0.72,
      envMapIntensity: 1.25,
    });
    this.postInst = this.makeInstanced(postGeo, this.hqPostMat, MAX_PROPS_PER_POOL * 2);

    // Sleek galvanized highway streetlight pole + curved arm + warm lamp housing (replaces solid yellow block stick!)
    const lampGeo = mergeBoxGeometries(
      [
        { w: 0.16, h: 6.2, d: 0.16, x: 0, y: 3.1, z: 0, colorHex: 0x454f5e },
        { w: 0.34, h: 0.35, d: 0.34, x: 0, y: 0.18, z: 0, colorHex: 0x626b78 },
        { w: 1.45, h: 0.11, d: 0.11, x: 0.68, y: 6.12, z: 0, colorHex: 0x515c6c },
        { w: 0.52, h: 0.14, d: 0.24, x: 1.32, y: 6.02, z: 0, colorHex: 0xffe49e },
      ],
      true
    );
    const lampMat = createZeldaToonMaterial({
      name: 'hq_street_lamp',
      surfaceKind: 'metal',
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.38,
      metalness: 0.72,
      envMapIntensity: 1.15,
    });
    this.lampInst = this.makeInstanced(lampGeo, lampMat, MAX_PROPS_PER_POOL);

    // Warm emissive lamp lens (HDR > 1 for selective bloom at dusk) + additive volumetric glow sprite
    // & soft ground light pool. Both share the lamp instance matrices (zero extra CPU per rebuild).
    const lensGeo = mergeBoxGeometries([{ w: 0.46, h: 0.04, d: 0.2, x: 1.32, y: 5.93, z: 0 }]);
    this.lampLensMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.92, 0.9, 0.84) });
    this.lampLensInst = new THREE.InstancedMesh(lensGeo, this.lampLensMat, MAX_PROPS_PER_POOL);
    this.lampLensInst.instanceMatrix = this.lampInst.instanceMatrix;
    this.lampLensInst.frustumCulled = false;
    this.lampLensInst.count = 0;
    this.lampGlowMat = createLampGlowMaterial();
    this.lampGlowInst = new THREE.InstancedMesh(createLampGlowGeometry(), this.lampGlowMat, MAX_PROPS_PER_POOL);
    this.lampGlowInst.instanceMatrix = this.lampInst.instanceMatrix;
    this.lampGlowInst.frustumCulled = false;
    this.lampGlowInst.renderOrder = 3;
    this.lampGlowInst.count = 0;
    this.lampGlowInst.visible = false;

    const boostGeo = new THREE.PlaneGeometry(3.1, 7.2);
    boostGeo.rotateX(-Math.PI / 2);
    this.boostMat = new THREE.MeshBasicMaterial({ map: hqAtlas.boostPadMap, polygonOffset: true, polygonOffsetFactor: -2 });
    this.boostInst = this.makeInstanced(
      boostGeo,
      this.boostMat,
      20
    );

    // 8 pooled roadside billboards with galvanized steel I-beam truss, concrete footings & metallic frame
    const bbGeo = new THREE.PlaneGeometry(7.6, 3.8);
    bbGeo.translate(0, 5.4, 0.06);
    const polesGeo = mergeBoxGeometries(
      [
        // Two galvanized steel H-columns + concrete footings + horizontal truss beam + sign backing plate
        { w: 0.24, h: 5.8, d: 0.24, x: -2.6, y: 2.9, z: -0.14, colorHex: 0x6c7580 },
        { w: 0.24, h: 5.8, d: 0.24, x: 2.6, y: 2.9, z: -0.14, colorHex: 0x6c7580 },
        { w: 0.52, h: 0.42, d: 0.52, x: -2.6, y: 0.21, z: -0.14, colorHex: 0x8a8780 },
        { w: 0.52, h: 0.42, d: 0.52, x: 2.6, y: 0.21, z: -0.14, colorHex: 0x8a8780 },
        { w: 5.4, h: 0.16, d: 0.16, x: 0, y: 3.35, z: -0.14, colorHex: 0x5c6470 },
        { w: 7.82, h: 4.02, d: 0.14, x: 0, y: 5.4, z: -0.04, colorHex: 0x3b424c },
      ],
      true
    );
    const polesMat = createZeldaToonMaterial({
      name: 'hq_billboard_steel',
      surfaceKind: 'metal',
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.40,
      metalness: 0.72,
      envMapIntensity: 1.15,
    });
    this.billboardPolesInst = this.makeInstanced(polesGeo, polesMat, 8);
    this.billboardPolesInst.castShadow = true;
    this.billboardPolesInst.receiveShadow = true;
    for (let i = 0; i < 8; i++) {
      const board = new THREE.Mesh(
        bbGeo,
        new THREE.MeshStandardMaterial({
          map: hqAtlas.billboardMaps[i % hqAtlas.billboardMaps.length],
          roughness: 0.48,
          metalness: 0.04,
          envMapIntensity: 0.48,
        })
      );
      board.visible = false;
      board.castShadow = true;
      board.receiveShadow = true;
      this.scene.add(board);
      this.billboardBoards.push(board);
    }

    // Checkered 3D Start/Finish Lap Arch placed at cyclic loop s = 0
    this.lapArchGroup = new THREE.Group();
    const archSpan = ROAD_HALF_WIDTH + 1.3;
    const archFrameGeo = mergeBoxGeometries(
      [
        { w: 0.9, h: 7.4, d: 0.9, x: -archSpan, y: 3.7, z: 0, colorHex: 0x24283b },
        { w: 0.9, h: 7.4, d: 0.9, x: archSpan, y: 3.7, z: 0, colorHex: 0x24283b },
        { w: 1.05, h: 0.55, d: 1.05, x: -archSpan, y: 7.6, z: 0, colorHex: 0x00f5d4 },
        { w: 1.05, h: 0.55, d: 1.05, x: archSpan, y: 7.6, z: 0, colorHex: 0x00f5d4 },
        { w: archSpan * 2 + 1.0, h: 0.35, d: 0.72, x: 0, y: 7.45, z: 0, colorHex: 0xffd166 },
      ],
      true
    );
    this.pixelLapArchFrame = new THREE.Mesh(
      archFrameGeo,
      new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true })
    );
    this.lapArchGroup.add(this.pixelLapArchFrame);

    const archBannerGeo = new THREE.PlaneGeometry(archSpan * 2 - 0.5, 2.15);
    this.lapArchBannerMat = new THREE.MeshBasicMaterial({
      map: hqAtlas.lapArchMap,
      side: THREE.DoubleSide,
    });
    const archBanner = new THREE.Mesh(archBannerGeo, this.lapArchBannerMat);
    archBanner.position.set(0, 6.25, 0);
    this.lapArchGroup.add(archBanner);
    this.lapArchGroup.visible = false;
    this.propsGroup.add(
      this.trunkInst,
      this.pineInst,
      this.palmInst,
      this.broadleafInst,
      this.rockInst,
      this.postInst,
      this.lampInst,
      this.lampLensInst,
      this.lampGlowInst,
      this.billboardPolesInst,
      ...this.billboardBoards,
      this.lapArchGroup
    );
    this.scene.add(this.propsGroup);

    const china = getChinaAtlas();

    // Chinese Roadside Gas Station ("中国加油") pooled group (placed at s=420m & 1620m, x=+17.5m)
    const gasBuilt = this.buildGasStationGroup(china, hqAtlas.gasSignMap);
    this.gasStationGroup = gasBuilt.group;
    this.pixelGasBody = gasBuilt.pixelBody;
    this.gasSignMat = gasBuilt.signMat;
    this.gasStationGroup.visible = false;
    this.scene.add(this.gasStationGroup);

    // Chinese National Highway Restaurant ("国道饭店") pooled group (placed at s=900m & 2100m, x=-17.5m)
    const dinerBuilt = this.buildDinerGroup(china, hqAtlas.dinerSignMap);
    this.dinerGroup = dinerBuilt.group;
    this.pixelDinerBody = dinerBuilt.pixelBody;
    this.dinerSignMat = dinerBuilt.signMat;
    this.dinerGroup.visible = false;
    this.scene.add(this.dinerGroup);

    // 3D VIBE 娱乐城 (Arcade City) open-world landmark beside the highway near spawn
    this.arcadeCityRig = createArcadeCityLandmark();
    this.scene.add(this.arcadeCityRig.group);

    // Soft rounded ground contact shadows under HQ traffic (1 instanced draw per vehicle kind)
    const makeContactShadowInst = (kind: 'sedan' | 'raceCar' | 'truck', max: number): THREE.InstancedMesh => {
      const spec = getHqVehicleContactShadowSpec(kind);
      const inst = this.makeInstanced(spec.geometry, spec.material, max);
      inst.castShadow = false;
      inst.receiveShadow = false;
      inst.renderOrder = 1;
      inst.visible = false;
      return inst;
    };
    this.sedanContactShadowInst = makeContactShadowInst('sedan', MAX_TRAFFIC_RENDER);
    this.raceContactShadowInst = makeContactShadowInst('raceCar', MAX_TRAFFIC_RENDER);
    this.truckContactShadowInst = makeContactShadowInst('truck', MAX_TRUCK_RENDER);

    // Instanced traffic meshes (all cars rendered in 4-5 draw calls total)
    const carBodyGeo = new THREE.BoxGeometry(2.15, 0.85, 4.5);
    carBodyGeo.translate(0, 0.68, 0);
    const carBodyMat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
    this.pixelCarBodyGeo = carBodyGeo;
    this.pixelCarBodyMat = carBodyMat;
    this.carBodyInst = this.makeInstanced(
      carBodyGeo,
      carBodyMat,
      MAX_TRAFFIC_RENDER
    );
    this._tmpColor.setHex(0xffffff);
    this.carBodyInst.setColorAt(0, this._tmpColor);
    this.carBodyInst.instanceColor!.setUsage(THREE.DynamicDrawUsage);

    // Secondary HQ futuristic racing car pool (bound to bank.raceCar in HQ mode!)
    this.raceCarInst = this.makeInstanced(
      carBodyGeo,
      carBodyMat,
      MAX_TRAFFIC_RENDER
    );
    this.raceCarInst.setColorAt(0, this._tmpColor);
    this.raceCarInst.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    this.raceCarInst.visible = false;

    const carCabinGeo = new THREE.BoxGeometry(1.85, 0.68, 2.25);
    this.carCabinInst = this.makeInstanced(
      carCabinGeo,
      new THREE.MeshLambertMaterial({ map: atlas.carWindows, flatShading: true }),
      MAX_TRAFFIC_RENDER
    );

    const carWheelsGeo = mergeBoxGeometries([
      { w: 0.32, h: 0.56, d: 0.72, x: -1.02, y: 0.3, z: -1.35 },
      { w: 0.32, h: 0.56, d: 0.72, x: 1.02, y: 0.3, z: -1.35 },
      { w: 0.32, h: 0.56, d: 0.72, x: -1.02, y: 0.3, z: 1.35 },
      { w: 0.32, h: 0.56, d: 0.72, x: 1.02, y: 0.3, z: 1.35 },
    ]);
    this.carWheelsInst = this.makeInstanced(
      carWheelsGeo,
      new THREE.MeshLambertMaterial({ color: 0x161820, flatShading: true }),
      MAX_TRAFFIC_RENDER
    );

    const carLightsGeo = mergeBoxGeometries(
      [
        { w: 0.48, h: 0.22, d: 0.1, x: -0.72, y: 0.78, z: 2.26, colorHex: 0xff2a44 },
        { w: 0.48, h: 0.22, d: 0.1, x: 0.72, y: 0.78, z: 2.26, colorHex: 0xff2a44 },
        { w: 0.48, h: 0.22, d: 0.1, x: -0.72, y: 0.74, z: -2.26, colorHex: 0xfff3b0 },
        { w: 0.48, h: 0.22, d: 0.1, x: 0.72, y: 0.74, z: -2.26, colorHex: 0xfff3b0 },
      ],
      true
    );
    this.carLightsInst = this.makeInstanced(
      carLightsGeo,
      new THREE.MeshBasicMaterial({ vertexColors: true }),
      MAX_TRAFFIC_RENDER
    );

    const carSirenGeo = new THREE.BoxGeometry(0.55, 0.22, 0.28);
    this.carSirenMat = new THREE.MeshBasicMaterial({ color: 0xff1e42 });
    this.carSirenInst = this.makeInstanced(carSirenGeo, this.carSirenMat, MAX_SIREN_RENDER);

    // Translucent glacial frost shell for frozen highway vehicles (0 draw calls when none frozen!)
    const carFreezeGeo = new THREE.BoxGeometry(1, 1, 1);
    const carFreezeMat = new THREE.MeshStandardMaterial({
      color: 0x7ceeff,
      emissive: 0x1aa8d8,
      emissiveIntensity: 0.48,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      roughness: 0.14,
      metalness: 0.12,
      flatShading: true,
    });
    this.carFreezeInst = this.makeInstanced(carFreezeGeo, carFreezeMat, MAX_TRAFFIC_FX_RENDER);
    this.carFreezeInst.renderOrder = 3;
    this.carFreezeInst.visible = false;

    // Twin additive headlight bright flash flares when traffic cars honk (0 draw calls at rest!)
    const carHornFlashGeo = mergeBoxGeometries([
      // Bright headlight cores
      { w: 0.56, h: 0.28, d: 0.22, x: -0.74, y: 0.72, z: -2.36 },
      { w: 0.56, h: 0.28, d: 0.22, x: 0.74, y: 0.72, z: -2.36 },
      // Forward headlight burst beams
      { w: 0.92, h: 0.42, d: 1.45, x: -0.78, y: 0.68, z: -3.15 },
      { w: 0.92, h: 0.42, d: 1.45, x: 0.78, y: 0.68, z: -3.15 },
    ]);
    const carHornFlashMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    this.carHornFlashInst = this.makeInstanced(carHornFlashGeo, carHornFlashMat, MAX_TRAFFIC_FX_RENDER);
    this.carHornFlashInst.setColorAt(0, HORN_FLASH_COLOR);
    this.carHornFlashInst.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    this.carHornFlashInst.renderOrder = 4;
    this.carHornFlashInst.visible = false;

    // Chinese Overloaded Cargo Trucks (3 dedicated InstancedMeshes + 1 FallenCargo debris pool)
    const truckCabGeo = mergeBoxGeometries(
      [
        // Vivid Chinese freight blue flat-nose cab + glowing cyan windshield + headlights
        { w: 2.45, h: 2.1, d: 2.25, x: 0, y: 1.55, z: -3.25, colorHex: 0x0068b7 },
        { w: 2.15, h: 0.78, d: 0.14, x: 0, y: 1.98, z: -4.38, colorHex: 0x4cc9f0 },
        { w: 2.52, h: 0.48, d: 8.8, x: 0, y: 0.88, z: 0.0, colorHex: 0x2b2d42 },
        { w: 0.44, h: 0.24, d: 0.12, x: -0.82, y: 0.88, z: -4.42, colorHex: 0xfff3b0 },
        { w: 0.44, h: 0.24, d: 0.12, x: 0.82, y: 0.88, z: -4.42, colorHex: 0xfff3b0 },
        // 6 heavy truck tires
        { w: 0.42, h: 0.88, d: 0.92, x: -1.24, y: 0.44, z: -3.1, colorHex: 0x15171e },
        { w: 0.42, h: 0.88, d: 0.92, x: 1.24, y: 0.44, z: -3.1, colorHex: 0x15171e },
        { w: 0.42, h: 0.88, d: 0.92, x: -1.24, y: 0.44, z: 1.6, colorHex: 0x15171e },
        { w: 0.42, h: 0.88, d: 0.92, x: 1.24, y: 0.44, z: 1.6, colorHex: 0x15171e },
        { w: 0.42, h: 0.88, d: 0.92, x: -1.24, y: 0.44, z: 3.1, colorHex: 0x15171e },
        { w: 0.42, h: 0.88, d: 0.92, x: 1.24, y: 0.44, z: 3.1, colorHex: 0x15171e },
      ],
      true
    );
    const truckCabMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    this.pixelTruckCabGeo = truckCabGeo;
    this.pixelTruckCabMat = truckCabMat;
    this.truckCabInst = this.makeInstanced(
      truckCabGeo,
      truckCabMat,
      MAX_TRUCK_RENDER
    );

    const truckRearGeo = new THREE.BoxGeometry(2.5, 1.32, 0.22);
    truckRearGeo.translate(0, 1.5, 4.38);
    this.truckRearInst = this.makeInstanced(
      truckRearGeo,
      new THREE.MeshBasicMaterial({ map: china.truckRear }),
      MAX_TRUCK_RENDER
    );

    const truckCargoGeo = new THREE.BoxGeometry(2.62, 2.35, 6.25);
    truckCargoGeo.translate(0, 1.18, 0);
    this.truckCargoInst = this.makeInstanced(
      truckCargoGeo,
      new THREE.MeshLambertMaterial({ map: china.truckTarp, color: 0xffffff, flatShading: true }),
      MAX_TRUCK_RENDER
    );
    this._tmpColor.setHex(0xffffff);
    this.truckCargoInst.setColorAt(0, this._tmpColor);
    this.truckCargoInst.instanceColor!.setUsage(THREE.DynamicDrawUsage);

    const fallenCargoGeo = new THREE.BoxGeometry(0.88, 0.72, 0.88);
    this.fallenCargoInst = this.makeInstanced(
      fallenCargoGeo,
      new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }),
      MAX_FALLEN_CARGO_RENDER
    );
    this.fallenCargoInst.setColorAt(0, this._tmpColor);
    this.fallenCargoInst.instanceColor!.setUsage(THREE.DynamicDrawUsage);

    // Crossing animal herd InstancedMeshes (body, head, animated legs -> 3 draw calls total!)
    const animalBodyGeo = new THREE.BoxGeometry(1.0, 0.65, 0.6);
    this.animalBodyInst = this.makeInstanced(
      animalBodyGeo,
      new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }),
      MAX_ANIMAL_RENDER
    );
    this.animalBodyInst.setColorAt(0, this._tmpColor);
    this.animalBodyInst.instanceColor!.setUsage(THREE.DynamicDrawUsage);

    const animalHeadGeo = new THREE.BoxGeometry(0.45, 0.42, 0.42);
    this.animalHeadInst = this.makeInstanced(
      animalHeadGeo,
      new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }),
      MAX_ANIMAL_RENDER
    );
    this.animalHeadInst.setColorAt(0, this._tmpColor);
    this.animalHeadInst.instanceColor!.setUsage(THREE.DynamicDrawUsage);

    const animalLegsGeo = mergeBoxGeometries([
      { w: 0.16, h: 0.5, d: 0.16, x: -0.32, y: 0.25, z: -0.18 },
      { w: 0.16, h: 0.5, d: 0.16, x: -0.32, y: 0.25, z: 0.18 },
      { w: 0.16, h: 0.5, d: 0.16, x: 0.32, y: 0.25, z: -0.18 },
      { w: 0.16, h: 0.5, d: 0.16, x: 0.32, y: 0.25, z: 0.18 },
    ]);
    this.animalLegsInst = this.makeInstanced(
      animalLegsGeo,
      new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }),
      MAX_ANIMAL_RENDER
    );
    this.animalLegsInst.setColorAt(0, this._tmpColor);
    this.animalLegsInst.instanceColor!.setUsage(THREE.DynamicDrawUsage);

    // 5 Distinct HQ Zelda Cel-Shaded Sculpted Animal Pools (bound to bank.animals.* in applyVisualStyle)
    const hqAnimalPlaceholderMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    this.animalCowInst = this.makeInstanced(animalBodyGeo, hqAnimalPlaceholderMat, MAX_HQ_ANIMAL_PER_SPECIES);
    this.animalSheepInst = this.makeInstanced(animalBodyGeo, hqAnimalPlaceholderMat, MAX_HQ_ANIMAL_PER_SPECIES);
    this.animalDogInst = this.makeInstanced(animalBodyGeo, hqAnimalPlaceholderMat, MAX_HQ_ANIMAL_PER_SPECIES);
    this.animalBoarInst = this.makeInstanced(animalBodyGeo, hqAnimalPlaceholderMat, MAX_HQ_ANIMAL_PER_SPECIES);
    this.animalGooseInst = this.makeInstanced(animalBodyGeo, hqAnimalPlaceholderMat, MAX_HQ_ANIMAL_PER_SPECIES);
    for (const pool of [
      this.animalCowInst,
      this.animalSheepInst,
      this.animalDogInst,
      this.animalBoarInst,
      this.animalGooseInst,
    ]) {
      pool.visible = false;
      pool.castShadow = true;
      pool.receiveShadow = true;
    }

    // Instanced powerup crates, projectiles, bomber jets, bombs, police interceptors & road hazards
    const crateGeo = new THREE.BoxGeometry(1.18, 1.18, 1.18);
    const crateMat = new THREE.MeshBasicMaterial({ map: atlas.crate });
    this.pixelCrateGeo = crateGeo;
    this.pixelCrateMat = crateMat;
    this.crateInst = this.makeInstanced(
      crateGeo,
      crateMat,
      16
    );

    const rocketGeo = mergeBoxGeometries(
      [
        { w: 0.24, h: 0.24, d: 1.05, x: 0, y: 0, z: 0, colorHex: 0xedf2f4 },
        { w: 0.3, h: 0.3, d: 0.38, x: 0, y: 0, z: -0.68, colorHex: 0xff2a54 },
        { w: 0.56, h: 0.08, d: 0.34, x: 0, y: 0, z: 0.42, colorHex: 0xffb703 },
        { w: 0.08, h: 0.56, d: 0.34, x: 0, y: 0, z: 0.42, colorHex: 0xffb703 },
      ],
      true
    );
    this.rocketInst = this.makeInstanced(
      rocketGeo,
      new THREE.MeshBasicMaterial({ vertexColors: true }),
      8
    );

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
    this.jetInst = this.makeInstanced(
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
    this.bombInst = this.makeInstanced(
      bombGeo,
      new THREE.MeshBasicMaterial({ vertexColors: true }),
      16
    );

    const ringGeo = new THREE.RingGeometry(2.05, 2.75, 16);
    ringGeo.rotateX(-Math.PI / 2);
    this.warningRingInst = this.makeInstanced(
      ringGeo,
      new THREE.MeshBasicMaterial({
        color: 0xff0054,
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
      16
    );

    const interceptorGeo = mergeBoxGeometries(
      [
        { w: 2.2, h: 0.86, d: 4.6, x: 0, y: 0.68, z: 0, colorHex: 0x111626 },
        { w: 2.24, h: 0.26, d: 2.2, x: 0, y: 0.72, z: 0, colorHex: 0xedf2f4 },
        { w: 1.85, h: 0.66, d: 2.2, x: 0, y: 1.38, z: 0.12, colorHex: 0x1e2c42 },
        { w: 0.6, h: 0.24, d: 0.3, x: -0.36, y: 1.82, z: 0.05, colorHex: 0xff1e42 },
        { w: 0.6, h: 0.24, d: 0.3, x: 0.36, y: 1.82, z: 0.05, colorHex: 0x00b4ff },
        // 4 grounded tires so Pixel-mode police interceptors sit flush on the road/terrain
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
    this.interceptorInst = this.makeInstanced(
      interceptorGeo,
      interceptorMat,
      MAX_INTERCEPTORS + PURSUIT_PATROL_CAPACITY
    );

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
    this.trapInst = this.makeInstanced(
      trapGeo,
      new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }),
      16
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
    this.bananaInst = this.makeInstanced(
      bananaGeo,
      new THREE.MeshBasicMaterial({ vertexColors: true }),
      16
    );

    this.sniperLaserPos = new Float32Array(6);
    const laserGeo = new THREE.BufferGeometry();
    const laserAttr = new THREE.BufferAttribute(this.sniperLaserPos, 3);
    laserAttr.setUsage(THREE.DynamicDrawUsage);
    laserGeo.setAttribute('position', laserAttr);
    this.sniperLaserMat = new THREE.LineBasicMaterial({ color: 0xff0054 });
    this.sniperLaserLine = new THREE.Line(laserGeo, this.sniperLaserMat);
    this.sniperLaserLine.frustumCulled = false;
    this.sniperLaserLine.visible = false;
    this.scene.add(this.sniperLaserLine);

    // Pixel particle pool
    const pGeo = new THREE.BoxGeometry(1, 1, 1);
    const pMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.particleInst = new THREE.InstancedMesh(pGeo, pMat, MAX_PARTICLES);
    this.particleInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.particleInst.setColorAt(0, this._tmpColor);
    this.particleInst.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    this.particleInst.frustumCulled = false;
    this.particleInst.count = 0;
    this.scene.add(this.particleInst);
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
      this.scene.add(sprite);
      this.popups.push({ sprite, active: false, s: 0, x: 0, y: 0, life: 0, maxLife: 0.65 });
    }

    // Supersonic twin-exhaust GLSL afterburner jet cones (electric cyan-blue sheath + white/orange-gold Mach-diamond core)
    const jetVert = /* glsl */ `
      varying vec2 vUv;
      varying float vAlong;
      void main() {
        vUv = uv;
        // ConeGeometry has tip at +y (uv.y = 1) and base at -y (uv.y = 0); after rotateX(+PI/2), base is at nozzle, tip extends +Z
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
            // Sharp Mach shock diamonds streaming rearward at high velocity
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
    this.scene.add(this.nitroJetGroup);

    this.applyRibbonDrawRange();
    this.applyVisualStyle();

    // Floating-origin VFX world root & full GPU VFX + Post-Processing pipeline
    this.vfxWorldRoot.name = 'VfxWorldRoot';
    this.scene.add(this.vfxWorldRoot, this.palmFanGusts.group);

    this.scene.onAfterRender = () => {
      this.lastSceneDrawCalls = this.renderer.info.render.calls;
      this.lastSceneTriangles = this.renderer.info.render.triangles;
    };

    const initialVfxQuality: QualityLevel = tierToQualityLevel(initialTier);
    const vfxScene = this.vfxWorldRoot as unknown as THREE.Scene;

    this.vfxPost = new VfxPostProcessing(this.renderer, this.scene, this.camera, initialVfxQuality);
    this.lightPool = new LightPool(vfxScene, 4);
    this.dustMotes = new DustMotes(this.scene, 1000);
    this.particleEngine = new ParticleEngine(vfxScene);
    this.groundDecals = new GroundDecals(vfxScene);
    this.aimIndicator = new AimIndicator(vfxScene);
    this.zoneIndicator = new ZoneIndicator(vfxScene);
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
    this.vfxContext = {
      scene: vfxScene,
      camera: this.camera,
      particles: this.particleEngine,
      lights: this.lightPool,
      decals: this.groundDecals,
      feedback: {
        onShake: (intensity: number, duration = 0.24) => {
          this.triggerShake(intensity, duration);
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
    this.applyUnifiedQuality(initialVfxQuality, false);

    // Freeze local matrices on stationary world-root meshes (their geometries slide in local space;
    // infiniteTerrainMesh translates its floating-origin position every frame so its matrix must stay auto-updated)
    for (const staticObj of [this.roadMesh, this.curbLMesh, this.curbRMesh]) {
      staticObj.updateMatrix();
      staticObj.matrixAutoUpdate = false;
    }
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
          this.applyHqModels(bank);
          bootLoader.reportHqModelsApplied();
        })
        .catch((err) => {
          console.warn('[WorldRenderer] Failed to load HQ Blender asset bank, keeping procedural meshes:', err);
          bootLoader.reportHqModelsApplied();
        });
    }
  }

  private applyRibbonDrawRange(): void {
    const activeSlices = QUALITY_PROFILES[this.qualityTier].roadSlices;
    const indexCount = (activeSlices - 1) * 6;
    this.roadGeo.setDrawRange(0, indexCount);
    this.curbLGeo.setDrawRange(0, indexCount);
    this.curbRGeo.setDrawRange(0, indexCount);
  }

  private setQualityTier(next: 0 | 1 | 2, triggerResize = true): void {
    if (next === this.qualityTier) return;
    this.qualityTier = next;
    this.applyRibbonDrawRange();
    this.lastRoadSlicesBuilt = -1;
    this.lastPropsRange = -1;
    if (triggerResize) {
      this.resize();
    }
  }

  private applyUnifiedQuality(q: QualityLevel, triggerResize = true): void {
    const nextTier = qualityLevelToTier(q);
    this.setQualityTier(nextTier, triggerResize);
    this.applyVfxQualityProfile(q);
  }

  getPerfState(): { qualityTier: 0 | 1 | 2; effectiveDpr: number } {
    return {
      qualityTier: this.qualityTier,
      effectiveDpr: Number(this.effectiveDpr.toFixed(2)),
    };
  }

  private makeInstanced(geo: THREE.BufferGeometry, mat: THREE.Material, count: number): THREE.InstancedMesh {
    const inst = new THREE.InstancedMesh(geo, mat, count);
    inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    inst.frustumCulled = false;
    inst.count = 0;
    this.scene.add(inst);
    return inst;
  }

  private buildGasStationGroup(
    china: ReturnType<typeof getChinaAtlas>,
    initialSignMap: THREE.Texture
  ): { group: THREE.Group; pixelBody: THREE.Group; signMat: THREE.MeshBasicMaterial } {
    const g = new THREE.Group();
    const pixelBody = new THREE.Group();
    const structGeo = mergeBoxGeometries(
      [
        // Iconic red cantilevered canopy roof
        { w: 10.6, h: 1.25, d: 15.0, x: 0, y: 5.55, z: 0, colorHex: 0xd62828 },
        { w: 10.8, h: 0.25, d: 15.2, x: 0, y: 4.92, z: 0, colorHex: 0xf8f9fa },
        // Warm glowing ceiling light strips
        { w: 6.4, h: 0.14, d: 11.0, x: -0.6, y: 4.84, z: 0, colorHex: 0xfff3b0 },
        // 4 crisp white steel support pillars
        { w: 0.55, h: 5.0, d: 0.55, x: -3.2, y: 2.5, z: -4.6, colorHex: 0xedf2f4 },
        { w: 0.55, h: 5.0, d: 0.55, x: 2.2, y: 2.5, z: -4.6, colorHex: 0xedf2f4 },
        { w: 0.55, h: 5.0, d: 0.55, x: -3.2, y: 2.5, z: 4.6, colorHex: 0xedf2f4 },
        { w: 0.55, h: 5.0, d: 0.55, x: 2.2, y: 2.5, z: 4.6, colorHex: 0xedf2f4 },
        // 2 red-white fuel dispenser islands
        { w: 1.15, h: 1.85, d: 2.2, x: -1.6, y: 0.92, z: -2.6, colorHex: 0xe63946 },
        { w: 1.18, h: 0.72, d: 1.9, x: -1.6, y: 1.48, z: -2.6, colorHex: 0xf8f9fa },
        { w: 1.15, h: 1.85, d: 2.2, x: -1.6, y: 0.92, z: 2.6, colorHex: 0xe63946 },
        { w: 1.18, h: 0.72, d: 1.9, x: -1.6, y: 1.48, z: 2.6, colorHex: 0xf8f9fa },
        // Concrete apron slab
        { w: 11.4, h: 0.14, d: 16.2, x: 0, y: 0.05, z: 0, colorHex: 0x6c757d },
      ],
      true
    );
    pixelBody.add(new THREE.Mesh(structGeo, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true })));

    // 24H convenience store booth behind pumps (pixel fallback)
    const store = new THREE.Mesh(
      new THREE.BoxGeometry(5.2, 4.0, 11.2),
      new THREE.MeshLambertMaterial({ map: china.gasStore, flatShading: true })
    );
    store.position.set(5.4, 2.0, 0);
    pixelBody.add(store);
    g.add(pixelBody);

    // Road-facing & approach-facing "中国加油 92# 95#" signboards (shared across Pixel & HQ!)
    const signMat = new THREE.MeshBasicMaterial({ map: initialSignMap, side: THREE.DoubleSide });
    const frontSign = new THREE.Mesh(new THREE.PlaneGeometry(10.2, 1.35), signMat);
    frontSign.position.set(0, 5.58, 7.66);
    g.add(frontSign);
    const sideSign = new THREE.Mesh(new THREE.PlaneGeometry(13.8, 1.35), signMat);
    sideSign.position.set(-5.48, 5.58, 0);
    sideSign.rotation.y = -Math.PI / 2;
    g.add(sideSign);

    return { group: g, pixelBody, signMat };
  }

  private buildDinerGroup(
    china: ReturnType<typeof getChinaAtlas>,
    initialSignMap: THREE.Texture
  ): { group: THREE.Group; pixelBody: THREE.Group; signMat: THREE.MeshBasicMaterial } {
    const g = new THREE.Group();
    const pixelBody = new THREE.Group();

    // White ceramic-tiled national highway restaurant building (pixel fallback)
    const building = new THREE.Mesh(
      new THREE.BoxGeometry(8.0, 4.6, 13.6),
      new THREE.MeshLambertMaterial({ map: china.dinerFacade, flatShading: true })
    );
    building.position.set(-2.4, 2.3, 0);
    pixelBody.add(building);

    // Blue roadside awning, outdoor tables/stools, and roof frame
    const propsGeo = mergeBoxGeometries(
      [
        { w: 4.2, h: 0.34, d: 13.8, x: 3.4, y: 3.55, z: 0, colorHex: 0x1d4ed8 },
        { w: 0.25, h: 3.5, d: 0.25, x: 5.2, y: 1.75, z: -6.2, colorHex: 0x94a3b8 },
        { w: 0.25, h: 3.5, d: 0.25, x: 5.2, y: 1.75, z: 6.2, colorHex: 0x94a3b8 },
        // Roadside plastic dining tables & crimson stools
        { w: 1.4, h: 0.82, d: 1.4, x: 3.4, y: 0.42, z: -3.2, colorHex: 0xf8f9fa },
        { w: 0.45, h: 0.5, d: 0.45, x: 2.3, y: 0.25, z: -3.2, colorHex: 0xe63946 },
        { w: 0.45, h: 0.5, d: 0.45, x: 4.5, y: 0.25, z: -3.2, colorHex: 0xe63946 },
        { w: 1.4, h: 0.82, d: 1.4, x: 3.4, y: 0.42, z: 3.2, colorHex: 0xf8f9fa },
        { w: 0.45, h: 0.5, d: 0.45, x: 2.3, y: 0.25, z: 3.2, colorHex: 0xe63946 },
        { w: 0.45, h: 0.5, d: 0.45, x: 4.5, y: 0.25, z: 3.2, colorHex: 0xe63946 },
        // Concrete patio
        { w: 12.8, h: 0.14, d: 15.2, x: 0.4, y: 0.05, z: 0, colorHex: 0x7a7d85 },
      ],
      true
    );
    pixelBody.add(new THREE.Mesh(propsGeo, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true })));

    // 4 glowing red pixel lanterns hanging under the blue awning
    const lanternGeo = mergeBoxGeometries([
      { w: 0.52, h: 0.68, d: 0.52, x: 5.0, y: 3.05, z: -4.8 },
      { w: 0.52, h: 0.68, d: 0.52, x: 5.0, y: 3.05, z: -1.6 },
      { w: 0.52, h: 0.68, d: 0.52, x: 5.0, y: 3.05, z: 1.6 },
      { w: 0.52, h: 0.68, d: 0.52, x: 5.0, y: 3.05, z: 4.8 },
    ]);
    pixelBody.add(new THREE.Mesh(lanternGeo, new THREE.MeshBasicMaterial({ map: china.lantern })));
    g.add(pixelBody);

    // Bold crimson/gold rooftop signboard ("国道驿站 · 公路餐厅")
    const signMat = new THREE.MeshBasicMaterial({ map: initialSignMap, side: THREE.DoubleSide });
    const frontSign = new THREE.Mesh(new THREE.PlaneGeometry(11.0, 2.3), signMat);
    frontSign.position.set(0.2, 6.25, 6.7);
    g.add(frontSign);
    const sideSign = new THREE.Mesh(new THREE.PlaneGeometry(13.2, 2.3), signMat);
    sideSign.position.set(1.78, 6.25, 0);
    sideSign.rotation.y = Math.PI / 2;
    g.add(sideSign);

    return { group: g, pixelBody, signMat };
  }

  private createRibbonGeometry(slices: number): THREE.BufferGeometry {
    const vertCount = slices * 2;
    const positions = new Float32Array(vertCount * 3);
    const normals = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const indices = new Uint16Array((slices - 1) * 6);

    for (let i = 0; i < slices; i++) {
      normals[i * 6 + 1] = 1;
      normals[i * 6 + 4] = 1;
      uvs[i * 4] = 0;
      uvs[i * 4 + 2] = 1;
    }

    let idx = 0;
    for (let i = 0; i < slices - 1; i++) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices[idx++] = a;
      indices[idx++] = b;
      indices[idx++] = c;
      indices[idx++] = b;
      indices[idx++] = d;
      indices[idx++] = c;
    }

    const geo = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(positions, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    const uvAttr = new THREE.BufferAttribute(uvs, 2);
    uvAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', posAttr);
    geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geo.setAttribute('uv', uvAttr);
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    return geo;
  }

  private createInfiniteTerrainGeometry(cells: number, cellSize: number): THREE.BufferGeometry {
    const vertsPerSide = cells + 1;
    const vertCount = vertsPerSide * vertsPerSide;
    const positions = new Float32Array(vertCount * 3);
    const normals = new Float32Array(vertCount * 3);
    const colors = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const indices = new Uint32Array(cells * cells * 6);

    const half = (cells * cellSize) * 0.5;
    let vi = 0;
    let ui = 0;
    for (let iz = 0; iz <= cells; iz++) {
      const lz = half - iz * cellSize; // iz increases along +ws => -Z in Three.js
      for (let ix = 0; ix <= cells; ix++) {
        const lx = ix * cellSize - half;
        positions[vi] = lx;
        positions[vi + 1] = 0;
        positions[vi + 2] = lz;
        normals[vi + 1] = 1;
        colors[vi] = 1;
        colors[vi + 1] = 1;
        colors[vi + 2] = 1;
        vi += 3;
        uvs[ui] = ix * 0.75;
        uvs[ui + 1] = iz * 0.75;
        ui += 2;
      }
    }

    let ii = 0;
    for (let iz = 0; iz < cells; iz++) {
      for (let ix = 0; ix < cells; ix++) {
        const a = iz * vertsPerSide + ix;
        const b = a + 1;
        const c = a + vertsPerSide;
        const d = c + 1;
        // Upward (+Y) front-facing winding in right-handed XZ (lz decreases as iz grows)
        indices[ii++] = a;
        indices[ii++] = b;
        indices[ii++] = c;
        indices[ii++] = b;
        indices[ii++] = d;
        indices[ii++] = c;
      }
    }

    const geo = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(positions, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    const normAttr = new THREE.BufferAttribute(normals, 3);
    normAttr.setUsage(THREE.DynamicDrawUsage);
    const colAttr = new THREE.BufferAttribute(colors, 3);
    colAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', posAttr);
    geo.setAttribute('normal', normAttr);
    geo.setAttribute('color', colAttr);
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    return geo;
  }

  private updateInfiniteTerrain(originS: number, originX: number, originY: number): void {
    const snapX = Math.floor(originX / INF_TERRAIN_CELL) * INF_TERRAIN_CELL;
    const snapS = Math.floor(originS / INF_TERRAIN_CELL) * INF_TERRAIN_CELL;

    // Zero vertex work between 7.5m grid crossings — just translate mesh in floating-origin space!
    this.infiniteTerrainMesh.position.set(
      snapX - originX,
      -originY,
      -signedTrackDelta(snapS, originS)
    );

    if (snapX === this.lastTerrSnapX && snapS === this.lastTerrSnapS) {
      return;
    }

    const prevSnapX = this.lastTerrSnapX;
    const prevSnapS = this.lastTerrSnapS;
    this.lastTerrSnapX = snapX;
    this.lastTerrSnapS = snapS;

    const posAttr = this.infiniteTerrainGeo.attributes.position as THREE.BufferAttribute;
    const normAttr = this.infiniteTerrainGeo.attributes.normal as THREE.BufferAttribute;
    const colAttr = this.infiniteTerrainGeo.attributes.color as THREE.BufferAttribute;
    const uvAttr = this.infiniteTerrainGeo.attributes.uv as THREE.BufferAttribute;

    const posArr = posAttr.array as Float32Array;
    const normArr = normAttr.array as Float32Array;
    const colArr = colAttr.array as Float32Array;
    const uvArr = uvAttr.array as Float32Array;

    const cells = INF_TERRAIN_N;
    const side = cells + 1;
    const half = (cells * INF_TERRAIN_CELL) * 0.5;
    const roadClearInner = ROAD_HALF_WIDTH + CURB_WIDTH + 2.4;
    const roadClearOuter = ROAD_HALF_WIDTH + CURB_WIDTH + 7.2;
    const twoCell = INF_TERRAIN_CELL * 2.0;

    if (!this.terrBaseColScratch || this.terrBaseColScratch.length !== colArr.length) {
      this.terrBaseColScratch = new Float32Array(colArr.length);
    }
    const baseCol = this.terrBaseColScratch;

    const dCellsX = Number.isFinite(prevSnapX) ? Math.round((snapX - prevSnapX) / INF_TERRAIN_CELL) : 9999;
    const dCellsS = Number.isFinite(prevSnapS) ? Math.round((snapS - prevSnapS) / INF_TERRAIN_CELL) : 9999;
    const canIncremental =
      Math.abs(dCellsX) <= 3 &&
      Math.abs(dCellsS) <= 3 &&
      (dCellsX !== 0 || dCellsS !== 0);

    const sampleVertex = (iz: number, ix: number, ws: number, rX: number, rY: number, uvV: number) => {
      const wx = snapX + ix * INF_TERRAIN_CELL - half;
      let wy = openWorldGroundY(wx, ws);

      const absLat = Math.abs(wx - rX);
      if (absLat < roadClearOuter) {
        const dip =
          absLat < roadClearInner
            ? 1.0
            : (roadClearOuter - absLat) / Math.max(0.5, roadClearOuter - roadClearInner);
        const smoothDip = dip * dip * (3 - 2 * dip);
        // Guarantee terrain triangles bridging curves & crests stay strictly below the highway deck!
        const depressed = Math.min(wy - 0.55 * smoothDip, rY - 0.52 * smoothDip);
        wy = wy + (depressed - wy) * smoothDip;
      }

      const vi = (iz * side + ix) * 3;
      const ui = (iz * side + ix) * 2;
      posArr[vi + 1] = wy;

      const relH = wy - rY;
      // Smooth continuous elevation & low-frequency spatial variation (eliminates hard horizontal contour bands)
      const smoothHi = THREE.MathUtils.smoothstep(relH, 12, 36);
      const smoothLow = THREE.MathUtils.smoothstep(-relH, 2, 18);
      const spatialWave =
        Math.sin(wx * 0.023 + ws * 0.019) * Math.cos(wx * 0.013 - ws * 0.029) * 0.045;
      let cr = 0.98 + smoothHi * 0.14 - smoothLow * 0.12 + spatialWave;
      let cg = 1.0 + smoothHi * 0.12 - smoothLow * 0.07 + spatialWave * 0.6;
      let cb = 0.96 + smoothHi * 0.18 - smoothLow * 0.05 - spatialWave * 0.5;
      baseCol[vi] = cr;
      baseCol[vi + 1] = cg;
      baseCol[vi + 2] = cb;
      colArr[vi] = cr;
      colArr[vi + 1] = cg;
      colArr[vi + 2] = cb;

      uvArr[ui] = wx * 0.16;
      uvArr[ui + 1] = uvV;
    };

    const computeNormalAndCliff = (iz: number, ix: number) => {
      const izPrev = iz > 0 ? iz - 1 : 0;
      const izNext = iz < cells ? iz + 1 : cells;
      const ixPrev = ix > 0 ? ix - 1 : 0;
      const ixNext = ix < cells ? ix + 1 : cells;

      const hL = posArr[(iz * side + ixPrev) * 3 + 1];
      const hR = posArr[(iz * side + ixNext) * 3 + 1];
      const hB = posArr[(izPrev * side + ix) * 3 + 1];
      const hF = posArr[(izNext * side + ix) * 3 + 1];

      const nx = hL - hR;
      const ny = twoCell;
      const nz = hF - hB;
      const inv = 1.0 / Math.hypot(nx, ny, nz);
      const nNormY = ny * inv;
      const idx = (iz * side + ix) * 3;
      normArr[idx] = nx * inv;
      normArr[idx + 1] = nNormY;
      normArr[idx + 2] = nz * inv;

      let cr = baseCol[idx];
      let cg = baseCol[idx + 1];
      let cb = baseCol[idx + 2];
      if (nNormY < 0.92) {
        const rockT = THREE.MathUtils.smoothstep(0.92 - nNormY, 0.0, 0.24) * 0.65;
        cr = cr * (1 - rockT) + 1.12 * rockT;
        cg = cg * (1 - rockT) + 1.01 * rockT;
        cb = cb * (1 - rockT) + 0.86 * rockT;
      }
      colArr[idx] = cr;
      colArr[idx + 1] = cg;
      colArr[idx + 2] = cb;
    };

    if (canIncremental) {
      // Shift overlapping interior vertices in-place (cuts high-speed riding CPU spikes by ~30x!)
      const zStart = dCellsS >= 0 ? 0 : cells;
      const zEnd = dCellsS >= 0 ? side : -1;
      const zStep = dCellsS >= 0 ? 1 : -1;
      const xStart = dCellsX >= 0 ? 0 : cells;
      const xEnd = dCellsX >= 0 ? side : -1;
      const xStep = dCellsX >= 0 ? 1 : -1;

      for (let iz = zStart; iz !== zEnd; iz += zStep) {
        const srcZ = iz + dCellsS;
        if (srcZ < 0 || srcZ > cells) continue;
        for (let ix = xStart; ix !== xEnd; ix += xStep) {
          const srcX = ix + dCellsX;
          if (srcX < 0 || srcX > cells) continue;
          const dstI = iz * side + ix;
          const srcI = srcZ * side + srcX;
          const d3 = dstI * 3;
          const s3 = srcI * 3;
          posArr[d3 + 1] = posArr[s3 + 1];
          normArr[d3] = normArr[s3];
          normArr[d3 + 1] = normArr[s3 + 1];
          normArr[d3 + 2] = normArr[s3 + 2];
          baseCol[d3] = baseCol[s3];
          baseCol[d3 + 1] = baseCol[s3 + 1];
          baseCol[d3 + 2] = baseCol[s3 + 2];
          colArr[d3] = colArr[s3];
          colArr[d3 + 1] = colArr[s3 + 1];
          colArr[d3 + 2] = colArr[s3 + 2];
          const d2 = dstI * 2;
          const s2 = srcI * 2;
          uvArr[d2] = uvArr[s2];
          uvArr[d2 + 1] = uvArr[s2 + 1];
        }
      }

      // Sample ONLY newly uncovered border rows/columns
      for (let iz = 0; iz <= cells; iz++) {
        const newRow = iz + dCellsS < 0 || iz + dCellsS > cells;
        if (!newRow && dCellsX === 0) continue;
        const ws = snapS + iz * INF_TERRAIN_CELL - half;
        const rX = roadX(ws);
        const rY = roadY(ws);
        const uvV = ws * 0.16;
        if (newRow) {
          for (let ix = 0; ix <= cells; ix++) {
            sampleVertex(iz, ix, ws, rX, rY, uvV);
          }
        } else {
          for (let ix = 0; ix <= cells; ix++) {
            if (ix + dCellsX < 0 || ix + dCellsX > cells) {
              sampleVertex(iz, ix, ws, rX, rY, uvV);
            }
          }
        }
      }

      // Recompute normals only on newly sampled border + 1-cell neighbor seam
      const zMinBand = dCellsS < 0 ? 0 : Math.max(0, cells - dCellsS - 1);
      const zMaxBand = dCellsS < 0 ? Math.min(cells, -dCellsS + 1) : cells;
      const xMinBand = dCellsX < 0 ? 0 : Math.max(0, cells - dCellsX - 1);
      const xMaxBand = dCellsX < 0 ? Math.min(cells, -dCellsX + 1) : cells;

      for (let iz = 0; iz <= cells; iz++) {
        const inZBand = dCellsS !== 0 && iz >= zMinBand && iz <= zMaxBand;
        if (inZBand) {
          for (let ix = 0; ix <= cells; ix++) computeNormalAndCliff(iz, ix);
        } else if (dCellsX !== 0) {
          for (let ix = xMinBand; ix <= xMaxBand; ix++) computeNormalAndCliff(iz, ix);
        }
      }
    } else {
      // Full rebuild on boot or long teleport
      for (let iz = 0; iz <= cells; iz++) {
        const ws = snapS + iz * INF_TERRAIN_CELL - half;
        const rX = roadX(ws);
        const rY = roadY(ws);
        const uvV = ws * 0.16;
        for (let ix = 0; ix <= cells; ix++) {
          sampleVertex(iz, ix, ws, rX, rY, uvV);
        }
      }
      for (let iz = 0; iz <= cells; iz++) {
        for (let ix = 0; ix <= cells; ix++) {
          computeNormalAndCliff(iz, ix);
        }
      }
    }

    posAttr.needsUpdate = true;
    normAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
    uvAttr.needsUpdate = true;
  }

  private updateWildernessProps(originS: number, originX: number, originY: number): void {
    const snapX = Math.floor(originX / WILD_CELL) * WILD_CELL;
    const snapS = Math.floor(originS / WILD_CELL) * WILD_CELL;

    this.wildGroup.position.set(
      snapX - originX,
      -originY,
      -signedTrackDelta(snapS, originS)
    );

    if (snapX === this.lastWildSnapX && snapS === this.lastWildSnapS) {
      return;
    }
    this.lastWildSnapX = snapX;
    this.lastWildSnapS = snapS;

    const d = this._dummy;
    const radiusCells = 5; // ±180m around player
    let treeC = 0;
    let rockC = 0;

    for (let dz = -radiusCells; dz <= radiusCells; dz++) {
      for (let dx = -radiusCells; dx <= radiusCells; dx++) {
        const cellX = Math.round(snapX / WILD_CELL) + dx;
        const cellS = Math.round(snapS / WILD_CELL) + dz;
        const wrappedCellS = ((cellS % Math.round(TRACK_LENGTH / WILD_CELL)) + Math.round(TRACK_LENGTH / WILD_CELL)) % Math.round(TRACK_LENGTH / WILD_CELL);

        const seed = Math.imul(cellX, 73856093) ^ Math.imul(wrappedCellS, 19349663);
        const h1 = hash1(seed);
        if (h1 > 0.56) continue;

        const h2 = hash1(seed + 17);
        const h3 = hash1(seed + 53);
        const wx = (cellX + 0.15 + h2 * 0.7) * WILD_CELL;
        const ws = (cellS + 0.15 + h3 * 0.7) * WILD_CELL;

        // Keep clear of highway & roadside scenery strip (already populated by updateProps)
        if (Math.abs(wx - roadX(ws)) < 56) continue;

        const wy = openWorldGroundY(wx, ws);
        const relH = wy - roadY(ws);
        const lx = wx - snapX;
        const lz = -(ws - snapS);

        if ((relH > 20 || h1 > 0.42) && rockC < MAX_WILD_PROPS) {
          const sc = 0.8 + h2 * 1.05;
          const anchor = sampleAnchoredGroundY(wx, ws, 1.5 * sc);
          // Skip extreme cliff ledges & sink deeply into downhill slope so hillside boulders never float!
          if (anchor.drop < 2.4) {
            d.position.set(lx, anchor.minY - 0.58 * sc, lz);
            d.rotation.set(0, h3 * 6.28, 0);
            d.scale.set(sc, sc * (0.68 + h1 * 0.95), sc);
            d.updateMatrix();
            this.wildRockInst.setMatrixAt(rockC++, d.matrix);
          }
        } else if (treeC < MAX_WILD_PROPS) {
          const sc = 0.9 + h2 * 0.85;
          const anchor = sampleAnchoredGroundY(wx, ws, 0.95);
          d.position.set(lx, anchor.minY - 0.3, lz);
          d.rotation.set(0, h3 * 6.28, 0);
          d.scale.set(sc, sc, sc);
          d.updateMatrix();
          this.wildTrunkInst.setMatrixAt(treeC, d.matrix);
          this.wildPineInst.setMatrixAt(treeC, d.matrix);
          treeC++;
        }
      }
    }

    this.wildTrunkInst.count = treeC;
    this.wildPineInst.count = treeC;
    this.wildRockInst.count = rockC;
    this.wildTrunkInst.instanceMatrix.needsUpdate = true;
    this.wildPineInst.instanceMatrix.needsUpdate = true;
    this.wildRockInst.instanceMatrix.needsUpdate = true;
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

    // Ensure crisp browser scaling in HD mode (never nearest-neighbor pixelated on Retina phones)
    dom.style.imageRendering = this.pixelScale === 1 ? 'auto' : 'pixelated';

    this.renderer.setPixelRatio(effectiveRatio);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.vfxPost) {
      this.vfxPost.resize(w, h, effectiveRatio);
    }
    if (this.dustMotes) {
      this.dustMotes.setPixelRatio(effectiveRatio);
    }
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
    this.propsAnchorS = Number.NaN; // force roadside prop pools (palms vs broadleaf) to rebuild
    this.renderer.domElement.style.imageRendering = this.pixelScale === 1 ? 'auto' : 'pixelated';

    // 1. Tone mapping, real soft PCF shadows & HDR PMREM environment reflections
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

    // Toggle painterly Zelda BOTW sky, 3D clouds, distant mountains & wind-swept grass in HQ mode
    this.zeldaSky.setEnabled(isHq);
    this.zeldaGrass.setEnabled(isHq);
    this.skyDome.visible = !isHq;
    if (isHq) {
      this.skyDomeBlend.visible = false;
    }
    this.postInst.material = isHq ? this.hqPostMat : this.pixelPostMat;
    this.postInst.castShadow = isHq;
    this.postInst.receiveShadow = isHq;

    // Shadow casting & receiving on instanced trees, rocks, traffic, crates & curbs
    this.curbLMesh.receiveShadow = isHq;
    this.curbRMesh.receiveShadow = isHq;
    this.pineInst.castShadow = useHqModels;
    this.pineInst.receiveShadow = useHqModels;
    // Far wilderness props (>56m off highway) sit outside the +-31m sun shadow frustum — skip shadow caster pass
    this.wildPineInst.castShadow = false;
    this.palmInst.castShadow = useHqModels;
    this.rockInst.castShadow = useHqModels;
    this.rockInst.receiveShadow = useHqModels;
    this.wildRockInst.castShadow = false;
    this.carBodyInst.castShadow = useHqModels;
    this.carBodyInst.receiveShadow = useHqModels;
    this.truckCabInst.castShadow = useHqModels;
    this.truckCabInst.receiveShadow = useHqModels;
    this.crateInst.castShadow = useHqModels;
    this.resCrystalInst.castShadow = useHqModels;

    // 2. Smooth 512x512 PBR vs classic pixel road, curbs, terrain & sky domes
    this.roadMesh.material = isHq ? this.hqRoadMat : this.pixelRoadMat;
    this.curbLMesh.material = isHq ? this.hqCurbMat : this.pixelCurbMat;
    this.curbRMesh.material = isHq ? this.hqCurbMat : this.pixelCurbMat;
    this.infiniteTerrainMesh.material = isHq ? this.hqTerrainMat : this.pixelTerrainMat;

    if (!isHq) {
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

    // 3. Roadside & wilderness trees + boulders (1 draw call per instanced pool!)
    if (useHqModels) {
      this.pineInst.geometry = bank.pine.geometry;
      this.pineInst.material = bank.pine.material;
      this.wildPineInst.geometry = bank.pine.geometry;
      this.wildPineInst.material = bank.pine.material;
      this.palmInst.geometry = bank.palm.geometry;
      this.palmInst.material = bank.palm.material;
      this.rockInst.geometry = bank.boulder.geometry;
      // Preserve sculpted boulder normal map while overriding muddy brown albedo with sunlit light-grey #9aa3ad
      const srcRockMat = Array.isArray(bank.boulder.material)
        ? bank.boulder.material[0]
        : bank.boulder.material;
      if (srcRockMat && 'normalMap' in srcRockMat && (srcRockMat as THREE.MeshStandardMaterial).normalMap) {
        this.hqRockMat.normalMap = (srcRockMat as THREE.MeshStandardMaterial).normalMap;
        this.hqRockMat.needsUpdate = true;
      }
      this.rockInst.material = this.hqRockMat;
      this.wildRockInst.geometry = bank.boulder.geometry;
      this.wildRockInst.material = this.hqRockMat;
      // Hide separate blocky trunks since Blender pine_tree.glb & palm_tree.glb already include sculpted trunks
      this.trunkInst.visible = false;
      this.wildTrunkInst.visible = false;
      this.broadleafInst.visible = true;
      this.broadleafInst.castShadow = true;
      this.broadleafInst.receiveShadow = true;
    } else {
      this.pineInst.geometry = this.pixelPineGeo;
      this.pineInst.material = this.pixelPineMat;
      this.wildPineInst.geometry = this.pixelPineGeo;
      this.wildPineInst.material = this.pixelPineMat;
      this.palmInst.geometry = this.pixelPalmGeo;
      this.palmInst.material = this.pixelPalmMat;
      this.rockInst.geometry = this.pixelRockGeo;
      this.rockInst.material = this.pixelRockMat;
      this.wildRockInst.geometry = this.pixelRockGeo;
      this.wildRockInst.material = this.pixelRockMat;
      this.trunkInst.visible = true;
      this.wildTrunkInst.visible = true;
      this.broadleafInst.visible = false;
    }

    // 4. Traffic sedans, futuristic race cars & cargo trucks
    if (useHqModels) {
      // Crisp automotive metallic clearcoat sheen on glossy vehicles while keeping trees/rocks strictly matte
      setZeldaToonSpecular(bank.sedan.material, 0.34, 38, 0xfff8ea);
      setZeldaToonSpecular(bank.raceCar.material, 0.40, 42, 0xfff9ee);
      setZeldaToonSpecular(bank.police.material, 0.36, 40, 0xf0f8ff);
      setZeldaToonSpecular(bank.truck.material, 0.20, 28, 0xfff5e0);
      setZeldaToonSpecular(bank.crystal.material, 0.4, 44, 0xe6fbff);
      setZeldaToonSpecular(bank.pine.material, 0, 32);
      setZeldaToonSpecular(bank.palm.material, 0, 32);
      setZeldaToonSpecular(bank.boulder.material, 0, 32);

      this.carBodyInst.geometry = bank.sedan.geometry;
      this.carBodyInst.material = bank.sedan.material;
      this.carCabinInst.visible = false;
      this.carWheelsInst.visible = false;
      this.carLightsInst.visible = false;

      this.raceCarInst.geometry = bank.raceCar.geometry;
      this.raceCarInst.material = bank.raceCar.material;
      this.raceCarInst.visible = true;
      this.raceCarInst.castShadow = true;
      this.raceCarInst.receiveShadow = true;

      this.truckCabInst.geometry = bank.truck.geometry;
      this.truckCabInst.material = bank.truck.material;
      this.truckRearInst.visible = false;
      this.truckCargoInst.visible = false;

      this.interceptorInst.geometry = bank.police.geometry;
      this.interceptorInst.material = bank.police.material;
      this.interceptorInst.castShadow = true;
      this.interceptorInst.receiveShadow = true;

      // 5 Distinct Refined Sculpted Animal Pools (Zelda Toon Shaded)
      this.animalCowInst.geometry = bank.animals.cow.geometry;
      this.animalCowInst.material = bank.animals.cow.material;
      this.animalSheepInst.geometry = bank.animals.sheep.geometry;
      this.animalSheepInst.material = bank.animals.sheep.material;
      this.animalDogInst.geometry = bank.animals.dog.geometry;
      this.animalDogInst.material = bank.animals.dog.material;
      this.animalBoarInst.geometry = bank.animals.boar.geometry;
      this.animalBoarInst.material = bank.animals.boar.material;
      this.animalGooseInst.geometry = bank.animals.goose.geometry;
      this.animalGooseInst.material = bank.animals.goose.material;
      for (const pool of [
        this.animalCowInst,
        this.animalSheepInst,
        this.animalDogInst,
        this.animalBoarInst,
        this.animalGooseInst,
      ]) {
        pool.visible = true;
        pool.castShadow = true;
        pool.receiveShadow = true;
      }
      this.animalBodyInst.visible = false;
      this.animalHeadInst.visible = false;
      this.animalLegsInst.visible = false;
    } else {
      this.carBodyInst.geometry = this.pixelCarBodyGeo;
      this.carBodyInst.material = this.pixelCarBodyMat;
      this.carCabinInst.visible = true;
      this.carWheelsInst.visible = true;
      this.carLightsInst.visible = true;

      this.raceCarInst.visible = false;
      this.raceCarInst.castShadow = false;
      this.raceCarInst.receiveShadow = false;
      this.raceCarInst.count = 0;
      this.lastRaceCarCount = 0;

      this.truckCabInst.geometry = this.pixelTruckCabGeo;
      this.truckCabInst.material = this.pixelTruckCabMat;
      this.truckRearInst.visible = true;
      this.truckCargoInst.visible = true;

      this.interceptorInst.geometry = this.pixelInterceptorGeo;
      this.interceptorInst.material = this.pixelInterceptorMat;
      this.interceptorInst.castShadow = false;
      this.interceptorInst.receiveShadow = false;

      for (const pool of [
        this.animalCowInst,
        this.animalSheepInst,
        this.animalDogInst,
        this.animalBoarInst,
        this.animalGooseInst,
      ]) {
        pool.visible = false;
        pool.castShadow = false;
        pool.receiveShadow = false;
        pool.count = 0;
      }
      this.lastHqAnimalCounts.cow = 0;
      this.lastHqAnimalCounts.sheep = 0;
      this.lastHqAnimalCounts.dog = 0;
      this.lastHqAnimalCounts.boar = 0;
      this.lastHqAnimalCounts.goose = 0;
      this.animalBodyInst.visible = true;
      this.animalHeadInst.visible = true;
      this.animalLegsInst.visible = true;
    }

    // 5. Highway powerup crates & open-world resource crystals
    if (useHqModels) {
      this.crateInst.geometry = bank.crate.geometry;
      this.crateInst.material = bank.crate.material;
      this.resCrystalInst.geometry = bank.crystal.geometry;
      this.resCrystalInst.material = bank.crystal.material;
    } else {
      this.crateInst.geometry = this.pixelCrateGeo;
      this.crateInst.material = this.pixelCrateMat;
      this.resCrystalInst.geometry = this.pixelResCrystalGeo;
      this.resCrystalInst.material = this.pixelResCrystalMat;
    }
    this.resBaseInst.visible = !useHqModels;

    // 6. Upgrade / revert all active motorcycles, seated riders, on-foot characters, buildings & voxels!
    const hqAtlas = getHqAtlas();
    const pixelAtlas = getPixelAtlas();
    const chinaAtlas = getChinaAtlas();

    // Smooth HD vs pixel road boost pads, billboards & signboards
    this.boostMat.map = isHq ? hqAtlas.boostPadMap : pixelAtlas.boostPad;
    this.boostMat.needsUpdate = true;
    for (let i = 0; i < this.billboardBoards.length; i++) {
      const mat = this.billboardBoards[i].material as THREE.MeshStandardMaterial;
      mat.map = isHq
        ? hqAtlas.billboardMaps[i % hqAtlas.billboardMaps.length]
        : pixelAtlas.billboards[i % pixelAtlas.billboards.length];
      mat.needsUpdate = true;
    }
    this.lapArchBannerMat.map = isHq ? hqAtlas.lapArchMap : pixelAtlas.lapArch;
    this.lapArchBannerMat.needsUpdate = true;
    this.gasSignMat.map = isHq ? hqAtlas.gasSignMap : chinaAtlas.gasSign;
    this.gasSignMat.needsUpdate = true;
    this.dinerSignMat.map = isHq ? hqAtlas.dinerSignMap : chinaAtlas.dinerSign;
    this.dinerSignMat.needsUpdate = true;

    // Lazily attach sculpted Blender PBR landmark buildings (Gas Station, Diner, Start/Finish Gantry)
    if (useHqModels && bank) {
      if (!this.hqGasModel) {
        this.hqGasModel = bank.gasStationScene.clone(true);
        this.gasStationGroup.add(this.hqGasModel);
      }
      if (!this.hqDinerModel) {
        this.hqDinerModel = bank.dinerScene.clone(true);
        this.dinerGroup.add(this.hqDinerModel);
      }
      if (!this.hqLapArchModel) {
        this.hqLapArchModel = bank.lapArchScene.clone(true);
        this.lapArchGroup.add(this.hqLapArchModel);
      }
    }
    if (this.hqGasModel) this.hqGasModel.visible = useHqModels;
    this.pixelGasBody.visible = !useHqModels;
    if (this.hqDinerModel) this.hqDinerModel.visible = useHqModels;
    this.pixelDinerBody.visible = !useHqModels;
    if (this.hqLapArchModel) this.hqLapArchModel.visible = useHqModels;
    this.pixelLapArchFrame.visible = !useHqModels;

    // Upgrade player-built architectural blocks (VoxelWorld) to Blender sculpted PBR modules
    this.voxelVisual.setHqMode(useHqModels, bank);

    // Upgrade local & remote on-foot walking characters to Blender sculpted PBR characters
    this.charVisual.setHqMode(useHqModels, bank);
    for (const charVis of this.remoteCharMap.values()) {
      charVis.setHqMode(useHqModels, bank);
    }

    // Upgrade all motorcycles & seated riders
    for (const vis of this.bikeMap.values()) {
      vis.setHqMode(useHqModels, bank);
    }
  }

  precompileVfx = (object: THREE.Object3D): void => {
    this.vfxPost.precompile(object);
  };

  /** Run during the title screen. The normal world render compiles the active scene; stage optional avatar decoding separately. */
  warmupFrame(localAvatar: number): boolean {
    if (!this.hqBank) return false;
    if (!this.avatarWarmupPending && this.nextWarmupAvatar < AVATAR_COUNT) {
      // Warm the next cycling option first; one additional download/decode in flight.
      const variant = (localAvatar + ++this.nextWarmupAvatar) % AVATAR_COUNT;
      this.avatarWarmupPending = true;
      void prepareHqAvatar(this.hqBank, variant).catch(() => {
        // Missing optional avatars still use the normal rig fallback.
      }).finally(() => { this.avatarWarmupPending = false; });
    }
    return this.nextWarmupAvatar === AVATAR_COUNT && !this.avatarWarmupPending;
  }

  /** 0 disables desaturation, 1 is maximum low-health desaturation. */
  setLowHealth(amount: number): void {
    this.vfxPost.setLowHealth(amount);
  }

  flashCombatRider(id: string): void {
    this.combatFlashes.set(id, 0.12);
  }

  /** Call only after a confirmed hit. Position and direction are in VFX-local space. */
  playCombatImpact(tier: 'light' | 'heavy' | 'finisher', pos: THREE.Vector3, dir: THREE.Vector3, victimId?: string, comboTier = 0): void {
    if (victimId) this.flashCombatRider(victimId);
    const strength = tier === 'finisher' ? 3 : tier === 'heavy' ? 2 : 1;
    const count = Math.min(28, 5 + strength * 4 + Math.max(0, Math.min(4, comboTier)));
    this._vfxDir.copy(dir);
    if (this._vfxDir.lengthSq() < 0.0001) this._vfxDir.set(0, 0, 1);
    this._vfxDir.normalize();
    for (let i = 0; i < count; i++) {
      this._vfxTmp2.set(
        this._vfxDir.x + (Math.random() - 0.5) * 0.9,
        this._vfxDir.y + Math.random() * 0.8,
        this._vfxDir.z + (Math.random() - 0.5) * 0.9,
      ).normalize().multiplyScalar(2 + Math.random() * (2 + strength));
      this.particleEngine.emit({ channel: 'debris', position: pos, velocity: this._vfxTmp2, color: i % 2 ? 0xffdba3 : 0xffffff, life: 0.24 + Math.random() * 0.2, size: 0.12 + strength * 0.035 });
    }
    this.triggerShake(0.025 * strength, 0.16);
    if (tier === 'finisher') this.combatPushTime = 0.22;
  }

  triggerShake(intensity: number, duration = 0.24): void {
    this.shakeIntensity = Math.max(this.shakeIntensity, intensity);
    this.shakeTime = Math.max(this.shakeTime, duration);
  }

  playLocalEmote(emote: EmoteId | null): void {
    this.charVisual.playEmote(emote);
  }

  getLocalActiveEmote(): EmoteId | null {
    return this.charVisual.getActiveEmote();
  }

  triggerLocalRoll(): void {
    this.charVisual.triggerRoll();
  }

  triggerLocalHitReaction(heavy = false): void {
    this.charVisual.triggerHitReaction(heavy);
  }

  // =========================================================================
  // Floating-Origin VFX Coordinate & Pipeline Helpers
  // =========================================================================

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

  getVfxGroundY(vx: number, vz: number): number {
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
            // Refine height against sloped open-world terrain (2 iterations)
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

  setAbilityHitHandler(fn: ((zone: AbilityHitZone) => void) | null): void {
    this.abilityHitHandler = fn;
  }

  setVfxSfxHandler(fn: ((kind: string) => void) | null): void {
    this.vfxSfxHandler = fn;
  }

  getVfxContext(): VfxCoreContext {
    return this.vfxContext;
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

  private applyVfxQualityProfile(q: QualityLevel): void {
    const prof = VFX_QUALITY_PROFILES[q];
    this.vfxPost.setQuality(q);
    this.particleEngine.setDensityScale(prof.particleDensity);
    this.dustMotes.setDensityScale(prof.dustDensity);
    this.lightPool.setIntensityScale(q === 'low' ? 0.65 : 1.0);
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
    return {
      postProcessing: Boolean(this.vfxPost),
      dustMotes: Boolean(this.dustMotes),
      particleEngine: Boolean(this.particleEngine),
      aimIndicators: Boolean(this.aimIndicator && this.zoneIndicator),
      quality: this.perfQuality.getQuality(),
    };
  }

  getVfxStats(activeAbilities: number): VfxStatsSnapshot {
    const drawCalls = this.lastSceneDrawCalls || this.renderer.info.render.calls;
    return {
      fps: this.perfQuality.getFps(),
      particles: this.particleEngine.getLiveCount(),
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
    this.aimIndicator.setVisible(false);
    this.zoneIndicator.setVisible(false);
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

  /** Street-lamp lens emission, volumetric glow sprites & ground light pools fade in as daylight drops. */
  private updateLampGlow(daylight: number, dt: number): void {
    const isHq = this.visualStyle === 'hq';
    let target = THREE.MathUtils.smoothstep(1.0 - daylight, 0.08, 0.62);
    if (this.lastWeatherLampBoost) target = Math.max(target, 0.45);
    if (!isHq) target = 0;
    this.lampGlowLevel += (target - this.lampGlowLevel) * Math.min(1, dt * 1.6);
    const g = this.lampGlowLevel;
    // Daytime: cool unlit frosted lens; dusk/night: HDR warm sodium-white (> 1.0 -> selective bloom)
    this.lampLensMat.color.setRGB(0.92 + g * 3.1, 0.9 + g * 2.35, 0.84 + g * 1.25);
    this.lampGlowMat.uniforms.uIntensity.value = g;
    this.lampGlowInst.visible = g > 0.01;
  }

  /**
   * Quantizes the sun shadow camera's light-space position to whole shadow-map texels relative to the
   * absolute world, so static shadow edges never crawl or shimmer while the floating origin slides
   * under the bike at speed (classic cascaded-shadow texel snapping).
   */
  private snapShadowFrustumToTexels(originX: number, originY: number, originS: number): void {
    const light = this.sunLight;
    const cam = light.shadow.camera;
    const texel = (cam.right - cam.left) / Math.max(1, light.shadow.mapSize.x);
    if (!(texel > 0)) return;
    const L = this._shadowL.copy(light.target.position).sub(light.position);
    if (L.lengthSq() < 1e-6) return;
    L.normalize();
    // Light-space right axis = cross(L, worldUp) (matches Object3D.lookAt basis of the shadow camera)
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
    // Biome 3 is the Twilight Neon Ridge — lower daylight factor so glowing VFX bloom vividly
    if (biome === 3) {
      day = Math.min(day, 0.24);
    }
    return THREE.MathUtils.clamp(day, 0.14, 1.0);
  }

  private updateItemGlslAurasAndTrails(
    local: RiderRenderState,
    itemVisuals: ItemVisuals | undefined,
    onFoot: OnFootState | undefined,
    dt: number,
    timeSec: number
  ): void {
    // 1. Active RPG rockets fiery wake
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

    // 2. Active Airstrike bombs red-gold warning rings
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

    // 3. Resolve local bike position & heading in VFX local space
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
    const cap = QUALITY_PROFILES[this.qualityTier].maxParticles;
    const scaledCount = this.qualityTier === 2 ? count : Math.max(2, Math.ceil(count * (this.qualityTier === 1 ? 0.7 : 0.45)));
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

    // Also emit crisp GPU particles in floating-origin vfxWorldRoot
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
    pursuitPatrols?: readonly PatrolVisual[],
    trackFramePerformance = true
  ): void {
    this.localRiderId = local.id;
    // Self-healing zero-stretch & HiDPI guard: keeps camera.aspect, CSS size & WebGL backing buffer synced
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

    // Sync floating-origin VFX world root to current floating origin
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

    // Smooth biome + weather atmosphere blending
    const biome = getBiomeAt(originS);
    const daylight = this.computeDaylightFactor(biome, weather);
    this.vfxPost.setDaylightFactor(daylight);
    this.updateLampGlow(daylight, dt);
    this.dustMotes.setDaylightFactor(daylight);
    if (weather) {
      this.applyWeatherAtmosphere(biome, weather, dt);
    } else {
      const isHq = this.visualStyle === 'hq';
      const atmoRate = Math.min(1, dt * 1.8);
      this.smoothFogColor.lerp(isHq ? BIOME_FOG_HQ[biome] : BIOME_FOG[biome], atmoRate);
      this.fog.color.copy(this.smoothFogColor);
      this.smoothTerrainTint.lerp(
        isHq ? BIOME_TERRAIN_HQ[biome] : BIOME_TERRAIN_TINT[biome],
        atmoRate
      );
      this.pixelTerrainMat.color.copy(this.smoothTerrainTint);
      this.hqTerrainMat.color.copy(this.smoothTerrainTint);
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

    // 1. Update infinite procedural open-world terrain + sliding highway ribbons
    this.updateInfiniteTerrain(originS, originX, originY);
    this.updateRoadRibbons(originS, originX, originY);

    // 2. Update deterministic instanced roadside props + infinite wilderness props + landmarks
    this.updateProps(originS, originX, originY, timeSec);
    this.updateWildernessProps(originS, originX, originY);
    this.updateRoadsideLandmarks(originS, originX, originY);
    if (this.arcadeCityRig.syncWorldPosition(originS, originX, originY)) {
      // The floating origin follows the road centre in riding mode, so account for the rider's lane.
      const roadPose = onFoot?.active || local.freeRoam
        ? null
        : roadToWorldAbs(local.s, local.x, local.y, this._absTmp);
      const nearEntrance = isNearArcadeCity(roadPose?.wx ?? originX, roadPose?.ws ?? originS);
      this.arcadeCityRig.update(timeSec, nearEntrance ? local.name : '');
    }

    // 2b. Update Minecraft-style voxel world blocks & aim highlight (coarse 12m floating anchor avoids per-frame rebuilds!)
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

    // 2c. Update Natural World Resource Nodes, Blueprint 3D overlays & Intruder Warning Beacons
    this.updateResourceNodeVisuals(resourceNodes, originS, originX, originY, timeSec);
    this.updateBlueprintVisuals(blueprint, onFoot, originS, originX, originY, timeSec);
    this.updateIntruderSiteVisuals(intruderSites, originS, originX, originY, timeSec);
    this.updateNamedBuildingVisuals(namedBuildings, originS, originX, originY, timeSec);
    this.updateNavBeaconVisual(navTarget, originS, originX, originY, timeSec);

    // 3. Update traffic car meshes (sedans/police + Chinese overloaded cargo trucks)
    this.updateTrafficVisuals(traffic, originS, originX, originY, timeSec);

    // 4. Update instanced powerups, fallen truck cargo & crossing animals
    if (itemVisuals) {
      this.updateItemVisuals(itemVisuals, originS, originX, originY, timeSec, pursuitPatrols);
    }
    if (fallenCargo) {
      this.updateFallenCargoVisuals(fallenCargo, originS, originX, originY, timeSec);
    }
    if (animals) {
      this.updateAnimalVisuals(animals, originS, originX, originY);
    }

    // 5. Sync & update all motorcycle visuals + remote on-foot walking characters
    this.updateRiders(allRiders, originS, originX, originY, dt, timeSec);

    // 5b. Sync on-foot 3D character visual & parked bike beacon
    if (onFoot?.active) {
      const footCamMode = onFoot.cameraMode ?? (onFoot.firstPerson ? 0 : 1);
      const isFirstPerson = footCamMode === 0;
      this.charVisual.setAvatar(local.avatarIdx, getPeerCustomSkin(local.id));
      this.charVisual.setHeldBlock(onFoot.selectedBlock);
      this.charVisual.setWeapon(local.weapon);
      this.charVisual.setTacticalStance(
        onFoot.stance,
        onFoot.slideTimer > 0,
        onFoot.rollTimer > 0
      );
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
        // Visible in BOTH mode 1 (3rd-person rear) and mode 2 (3rd-person front selfie)!
        this.charVisual.root.visible = true;
        this.charVisual.root.matrixWorldAutoUpdate = true;
        worldAbsToLocal(onFoot.wx, onFoot.wy, onFoot.ws, originS, originX, originY, this._v1);
        this.charVisual.root.position.copy(this._v1);
        this.charVisual.root.rotation.set(0, onFoot.facingYaw ?? onFoot.yaw, 0);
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
      this.charVisual.setTacticalStance('stand', false, false);
      this.charVisual.root.visible = false;
      this.charVisual.root.matrixWorldAutoUpdate = false;
      this.charVisual.fpHandGroup.visible = false;
      this.bikeBeaconMesh.visible = false;
    }

    // 6. Update particles, 3D hit popups, supersonic nitro afterburner & off-road grass feedback
    this.updateParticles(dt, originS, originX, originY);
    this.updatePopups(dt, originS, originX, originY);
    this.updateHighSpeedAndOffroadVfx(local, onFoot, originS, originX, originY, dt, timeSec);

    // 7. Update arcade / open-world / on-foot camera (with anti-clipping occlusion & dynamic speed FOV)
    this.updateCamera(local, originS, originX, originY, dt, onFoot, traffic, voxels, timeSec);

    // 7b. Sync shared PBR world-space uniforms (drifting cloud shadows, synced sun direction, coastal grass & sky!)
    const isHq = this.visualStyle === 'hq';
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

      // World PBR overlays (road/curb/terrain): floating origin + smoothed rain wetness
      const wetTarget =
        curWeather === 'storm' ? 1.0 : curWeather === 'fog' ? 0.22 : curWeather === 'snow' ? 0.18 : 0.0;
      this.wpbrWetness += (wetTarget - this.wpbrWetness) * Math.min(1, dt * 0.35);
      updateWorldPbrUniforms(originX, originY, originS, this.wpbrWetness);

      const windX = weather?.windX ?? 0;
      updateZeldaWorldUniforms(
        originX,
        originY,
        originS,
        timeSec,
        cloudShadowStrength,
        4.2 + windX * 0.45,
        2.6
      );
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
        // Pure O(1) world-locked floating-origin translation between coarse 5.25m rebuilds (eliminates 6-8Hz sprint spikes!)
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

    // 8. Update local bike headlight beam & 3D weather precipitation
    if (weather) {
      this.updateHeadlightBeam(local, originS, originX, originY, weather);
      this.updateWeatherPrecipitation(weather, onFoot?.active ? onFoot.moveSpeed : local.speed, dt, timeSec);
    }

    // Keep legacy pixel sky domes centered on camera when active
    if (!isHq) {
      this.skyDome.position.copy(this.camera.position);
      if (this.skyDomeBlend.visible) {
        this.skyDomeBlend.position.copy(this.camera.position);
      }
    }

    // 9. Update atmospheric dust motes, GPU particles, pooled lights, ground decals, item GLSL VFX & auto-quality
    this.dustMotes.update(timeSec, this.camera.position);
    this.updateItemGlslAurasAndTrails(local, itemVisuals, onFoot, dt, timeSec);
    this.itemGlslVfx.update(dt, timeSec);
    this.particleEngine.update(timeSec, dt);
    this.lightPool.update(dt);
    this.groundDecals.update(dt, timeSec);
    if (trackFramePerformance) this.perfQuality.update(dt, true);

    // Update shadow map every frame on foot (tier >= 1) to eliminate 30 Hz shadow strobe judder under the sprinting character;
    // keep 2-frame cadence on low tier or high-speed motorcycle riding to halve shadow-pass GPU cost.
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
      const footRoot = id === this.localRiderId ? this.charVisual.root : this.remoteCharMap.get(id)?.root;
      // BikeVisual's riderGroup is the animated rider subtree; do not flash the bike itself.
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
      this.vfxPost.render(dt);
    } finally {
      for (const entry of this.combatFlashRestore) entry.mesh.material = entry.material;
      this.combatFlashRestore.length = 0;
    }
  }

  private applyWeatherAtmosphere(biome: number, w: WeatherRenderSnapshot, dt: number): void {
    const rate = Math.min(1, dt * 2.2);

    // Crossfade legacy sky dome textures cleanly in pixel mode (HQ uses ZeldaSkySystem)
    const isHqStyle = this.visualStyle === 'hq';
    if (isHqStyle) {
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

    // Lightning flash briefly brightens sky dome & lighting in storm
    const flash = w.lightningFlash;
    if (flash > 0.01) {
      this._tmpColor.setRGB(1 + flash * 0.85, 1 + flash * 0.92, 1 + flash * 1.15);
      this.skyDomeMat.color.copy(this._tmpColor);
    } else {
      this.skyDomeMat.color.setHex(0xffffff);
    }

    // Fog color & visibility depth (painterly Hyrule atmospheric haze in HQ mode across Clear/Sunset/Night/Rain/Fog/Snow)
    const isHq = this.visualStyle === 'hq';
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

    // Terrain & road color grading (lush emerald-gold daylight & vivid twilight/snow harmony in HQ mode)
    const biomeTerr = isHq ? BIOME_TERRAIN_HQ[biome] : BIOME_TERRAIN_TINT[biome];
    this._targetTerrainColor.copy(biomeTerr).lerp(w.terrainTint, isHq ? w.terrainBlend * 0.58 : w.terrainBlend);
    this.smoothTerrainTint.lerp(this._targetTerrainColor, rate);
    this.pixelTerrainMat.color.copy(this.smoothTerrainTint);
    this.hqTerrainMat.color.copy(this.smoothTerrainTint);
    this.pixelRoadMat.color.copy(w.roadTint);
    this.hqRoadMat.color.copy(w.roadTint);

    // Sculptural BOTW lighting: golden sun + cool sky hemisphere bounce + shadowless opposite back-rim
    if (isHq) {
      this._atmoSunColor.copy(prevAtmo.sunColor).lerp(curAtmo.sunColor, t);
      this._atmoHemiSky.copy(prevAtmo.hemiSky).lerp(curAtmo.hemiSky, t);
      this._atmoHemiGround.copy(prevAtmo.hemiGround).lerp(curAtmo.hemiGround, t);
      this._atmoRimColor.copy(prevAtmo.rimColor).lerp(curAtmo.rimColor, t);

      let targetSunInt = prevAtmo.sunIntensity + (curAtmo.sunIntensity - prevAtmo.sunIntensity) * t;
      let targetHemiInt = prevAtmo.hemiIntensity + (curAtmo.hemiIntensity - prevAtmo.hemiIntensity) * t;
      let targetRimInt = prevAtmo.rimIntensity + (curAtmo.rimIntensity - prevAtmo.rimIntensity) * t;

      // Biome 3 (Lanayru Twilight Ridge) shifts smoothly into vibrant moonlit night harmony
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

  private updateHeadlightBeam(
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
    this.setRoadBasisQuaternion(this._f, this.headlightBeam.quaternion);
  }

  private updateWeatherPrecipitation(
    w: WeatherRenderSnapshot,
    playerSpeed: number,
    dt: number,
    timeSec: number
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

    const maxDrops = QUALITY_PROFILES[this.qualityTier].maxWeatherDrops;
    const camX = this.camera.position.x;
    const camY = this.camera.position.y;
    const camZ = this.camera.position.z;
    const d = this._dummy;
    const windTilt = w.windX * 0.045;
    let count = 0;

    if (mode === 1) {
      // Heavy slanted 3D rain streaks rushing past camera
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
      // Crisp drifting pixel snowflakes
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
      // In HQ PBR mode, skip blocky BoxGeometry fog slabs (atmospheric depth fog handles mist cleanly!)
      if (this.visualStyle === 'hq') {
        if (this.lastWeatherDropCount > 0) {
          this.weatherDropsInst.count = 0;
          this.lastWeatherDropCount = 0;
        }
        return;
      }
      // Low rolling mist puffs drifting across shoulders in fog (pixel mode)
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

  private updateRoadRibbons(originS: number, originX: number, originY: number): void {
    const activeSlices = QUALITY_PROFILES[this.qualityTier].roadSlices;
    if (
      Math.abs(originS - this.lastRoadBuiltS) < 0.015 &&
      Math.abs(originX - this.lastRoadBuiltX) < 0.015 &&
      Math.abs(originY - this.lastRoadBuiltY) < 0.015 &&
      this.lastRoadSlicesBuilt === activeSlices
    ) {
      return;
    }
    this.lastRoadBuiltS = originS;
    this.lastRoadBuiltX = originX;
    this.lastRoadBuiltY = originY;
    this.lastRoadSlicesBuilt = activeSlices;

    const baseS = Math.floor(originS / ROAD_SLICE_SNAP) * ROAD_SLICE_SNAP;
    const uvBaseRoad = Math.floor(originS / 12.0) * 12.0;
    const uvBaseCurb = Math.floor(originS / 4.0) * 4.0;

    const rPos = this.roadGeo.attributes.position as THREE.BufferAttribute;
    const rUv = this.roadGeo.attributes.uv as THREE.BufferAttribute;
    const clPos = this.curbLGeo.attributes.position as THREE.BufferAttribute;
    const clUv = this.curbLGeo.attributes.uv as THREE.BufferAttribute;
    const crPos = this.curbRGeo.attributes.position as THREE.BufferAttribute;
    const crUv = this.curbRGeo.attributes.uv as THREE.BufferAttribute;

    const rArr = rPos.array as Float32Array;
    const rUvArr = rUv.array as Float32Array;
    const clArr = clPos.array as Float32Array;
    const clUvArr = clUv.array as Float32Array;
    const crArr = crPos.array as Float32Array;
    const crUvArr = crUv.array as Float32Array;

    const f = this._f;
    const curbOuter = ROAD_HALF_WIDTH + CURB_WIDTH;

    for (let i = 0; i < activeSlices; i++) {
      const s = baseS + ROAD_SLICE_OFFSETS[i];
      sampleRoadFrame(s, f);
      const cx = f.x - originX;
      const cy = f.y - originY;
      const cz = -(s - originS);

      const vi = i * 6;
      const ui = i * 4;
      const vRoad = (s - uvBaseRoad) / 12.0;
      const vCurb = (s - uvBaseCurb) / 4.0;

      // Asphalt surface: [-ROAD_HALF_WIDTH, +ROAD_HALF_WIDTH]
      rArr[vi] = cx - f.rx * ROAD_HALF_WIDTH;
      rArr[vi + 1] = cy - f.ry * ROAD_HALF_WIDTH;
      rArr[vi + 2] = cz - f.rz * ROAD_HALF_WIDTH;
      rArr[vi + 3] = cx + f.rx * ROAD_HALF_WIDTH;
      rArr[vi + 4] = cy + f.ry * ROAD_HALF_WIDTH;
      rArr[vi + 5] = cz + f.rz * ROAD_HALF_WIDTH;
      rUvArr[ui + 1] = vRoad;
      rUvArr[ui + 3] = vRoad;

      // Left curb
      clArr[vi] = cx - f.rx * curbOuter;
      clArr[vi + 1] = cy - f.ry * curbOuter + 0.04;
      clArr[vi + 2] = cz - f.rz * curbOuter;
      clArr[vi + 3] = cx - f.rx * ROAD_HALF_WIDTH;
      clArr[vi + 4] = cy - f.ry * ROAD_HALF_WIDTH + 0.02;
      clArr[vi + 5] = cz - f.rz * ROAD_HALF_WIDTH;
      clUvArr[ui + 1] = vCurb;
      clUvArr[ui + 3] = vCurb;

      // Right curb
      crArr[vi] = cx + f.rx * ROAD_HALF_WIDTH;
      crArr[vi + 1] = cy + f.ry * ROAD_HALF_WIDTH + 0.02;
      crArr[vi + 2] = cz + f.rz * ROAD_HALF_WIDTH;
      crArr[vi + 3] = cx + f.rx * curbOuter;
      crArr[vi + 4] = cy + f.ry * curbOuter + 0.04;
      crArr[vi + 5] = cz + f.rz * curbOuter;
      crUvArr[ui + 1] = vCurb;
      crUvArr[ui + 3] = vCurb;
    }

    rPos.needsUpdate = true;
    rUv.needsUpdate = true;
    clPos.needsUpdate = true;
    clUv.needsUpdate = true;
    crPos.needsUpdate = true;
    crUv.needsUpdate = true;
  }

  private updateProps(originS: number, originX: number, originY: number, timeSec: number): void {
    const propRange = QUALITY_PROFILES[this.qualityTier].propRange;
    const d = this._dummy;
    const pos = this._v1;
    const f = this._f;

    const slotStep = 12.0;
    const snapS = Math.floor(originS / slotStep) * slotStep;
    const snapX = Math.floor(originX / slotStep) * slotStep;

    const propsDirty =
      snapS !== this.propsAnchorS ||
      snapX !== this.propsAnchorX ||
      this.lastPropsLampBoost !== this.lastWeatherLampBoost ||
      this.lastPropsRange !== propRange;

    if (propsDirty) {
      this.propsAnchorS = snapS;
      this.propsAnchorX = snapX;
      this.lastPropsBuiltS = snapS;
      this.lastPropsBuiltX = snapX;
      this.lastPropsBuiltY = 0;
      this.lastPropsLampBoost = this.lastWeatherLampBoost;
      this.lastPropsRange = propRange;

      const minSlot = Math.floor((snapS - 96) / slotStep);
      const maxSlot = Math.floor((snapS + propRange + slotStep) / slotStep);

      let trunkC = 0;
      let pineC = 0;
      let palmC = 0;
      let broadC = 0;
      let rockC = 0;
      let postC = 0;
      let lampC = 0;
      let bbIdx = 0;

      for (let slot = minSlot; slot <= maxSlot; slot++) {
        const s = slot * slotStep;
        const wSlot = ((slot % 200) + 200) % 200; // 2400 / 12 = 200 exact slots per lap
        const biome = getBiomeAt(s);
        sampleRoadFrame(s, f);
        const yaw = Math.atan2(-f.tx, -f.tz);

        // Open roadside shoulder posts (wider gaps so players can ride off-road anywhere!)
        for (let side = -1; side <= 1; side += 2) {
          const isCraftOutpostZone = side > 0 && wSlot >= 2 && wSlot <= 6;
          const isArcadeCityZone =
            side > 0 && Math.abs(signedTrackDelta(s, ARCADE_CITY_CONFIG.roadS)) < 32;
          const isReservedZone = isCraftOutpostZone || isArcadeCityZone;
          if (!isReservedZone && postC < MAX_PROPS_PER_POOL * 2 && wSlot % 4 === 0) {
            roadFrameToLocalWorld(f, s, side * (SHOULDER_HALF_WIDTH - 0.4), 0, snapS, snapX, 0, pos);
            d.position.copy(pos);
            d.rotation.set(0, yaw, 0);
            d.scale.set(1, 1, 1);
            d.updateMatrix();
            this.postInst.setMatrixAt(postC++, d.matrix);
          }

          const h = hash1(wSlot * 37 + (side > 0 ? 101 : 211));
          const h2 = hash1(wSlot * 71 + (side > 0 ? 19 : 83));
          const dist = SHOULDER_HALF_WIDTH + 6.5 + h2 * 44.0;

          // Street lamps in twilight biome, low-visibility weather, or periodic highway lamps
          if (
            lampC < MAX_PROPS_PER_POOL &&
            ((biome === 3 && wSlot % 2 === 0) ||
              (this.lastWeatherLampBoost && wSlot % 3 === 0) ||
              wSlot % 6 === 0)
          ) {
            if ((wSlot + (side > 0 ? 1 : 0)) % 2 === 0) {
              roadFrameToLocalWorld(f, s, side * (SHOULDER_HALF_WIDTH + 0.8), 0, snapS, snapX, 0, pos);
              d.position.copy(pos);
              // Arm (+X local) always reaches out over the highway on both shoulders
              d.rotation.set(0, side > 0 ? yaw + Math.PI : yaw, 0);
              d.scale.set(1, 1, 1);
              d.updateMatrix();
              this.lampInst.setMatrixAt(lampC++, d.matrix);
            }
          }

          // Biome-specific trees & canyon mesas anchored cleanly on exact downhill groundY (zero floating!)
          if (!isReservedZone && h < 0.62) {
            const sc = 0.85 + h2 * 0.65;
            const wx = f.x + side * dist;
            const treeAnchor = sampleAnchoredGroundY(wx, s, 0.95);
            const wy = treeAnchor.minY - 0.24;
            worldAbsToLocal(wx, wy, s, snapS, snapX, 0, pos);
            d.position.copy(pos);
            d.rotation.set(0, h * 6.28, 0);
            d.scale.set(sc, sc, sc);
            d.updateMatrix();

            if (biome === 2 && h < 0.46 && rockC < MAX_PROPS_PER_POOL) {
              const mesaAnchor = sampleAnchoredGroundY(wx, s, 1.8 * sc);
              worldAbsToLocal(wx, mesaAnchor.minY - 0.55 * sc, s, snapS, snapX, 0, pos);
              d.position.copy(pos);
              d.scale.set(sc * 1.4, sc * (1.2 + h * 1.8), sc * 1.2);
              d.updateMatrix();
              this.rockInst.setMatrixAt(rockC++, d.matrix);
            } else if (
              biome === 0 &&
              this.hqModelsApplied &&
              hash1(wSlot * 13 + (side > 0 ? 7 : 3)) < 0.62 &&
              broadC < MAX_PROPS_PER_POOL
            ) {
              this.broadleafInst.setMatrixAt(broadC++, d.matrix);
            } else if (biome === 0 && trunkC < MAX_PROPS_PER_POOL && palmC < MAX_PROPS_PER_POOL) {
              this.trunkInst.setMatrixAt(trunkC++, d.matrix);
              this.palmInst.setMatrixAt(palmC++, d.matrix);
            } else if (trunkC < MAX_PROPS_PER_POOL && pineC < MAX_PROPS_PER_POOL) {
              this.trunkInst.setMatrixAt(trunkC++, d.matrix);
              this.pineInst.setMatrixAt(pineC++, d.matrix);
            }
          } else if (!isReservedZone && h > 0.84 && rockC < MAX_PROPS_PER_POOL) {
            const wx = f.x + side * (dist + 18);
            const sc = 0.8 + h2;
            const rockAnchor = sampleAnchoredGroundY(wx, s, 1.55 * sc);
            if (rockAnchor.drop < 2.2) {
              const wy = rockAnchor.minY - 0.55 * sc;
              worldAbsToLocal(wx, wy, s, snapS, snapX, 0, pos);
              d.position.copy(pos);
              d.rotation.set(0, h2 * 6.28, 0);
              d.scale.set(sc, 0.65 + h2 * 1.05, sc);
              d.updateMatrix();
              this.rockInst.setMatrixAt(rockC++, d.matrix);
            }
          }
        }

        // Retro arcade billboards every 9 slots (boards pooled + poles instanced in 1 draw call!)
        if (wSlot > 2 && wSlot % 9 === 3 && bbIdx < this.billboardBoards.length) {
          const side = wSlot % 18 === 3 ? -1 : 1;
          const blocksArcadeCity =
            side > 0 && Math.abs(signedTrackDelta(s, ARCADE_CITY_CONFIG.roadS)) < 32;
          if (!blocksArcadeCity) {
            roadFrameToLocalWorld(f, s, side * (SHOULDER_HALF_WIDTH + 3.6), 0, snapS, snapX, 0, pos);
            const bbRotY = yaw - side * 0.22;
            const bb = this.billboardBoards[bbIdx];
            bb.visible = true;
            bb.position.copy(pos);
            bb.rotation.set(0, bbRotY, 0);

            d.position.copy(pos);
            d.rotation.set(0, bbRotY, 0);
            d.scale.set(1, 1, 1);
            d.updateMatrix();
            this.billboardPolesInst.setMatrixAt(bbIdx, d.matrix);
            bbIdx++;
          }
        }
      }

      // Checkered Start/Finish Overhead Lap Arch at cyclic s = 0
      const archDs = signedTrackDelta(0, snapS);
      if (archDs >= -44 && archDs <= propRange + 36) {
        sampleRoadFrame(0, f);
        roadFrameToLocalWorld(f, 0, 0, 0, snapS, snapX, 0, pos);
        this.lapArchGroup.visible = true;
        this.lapArchGroup.position.copy(pos);
        this.setRoadBasisQuaternion(f, this.lapArchGroup.quaternion);
      } else if (this.lapArchGroup.visible) {
        this.lapArchGroup.visible = false;
      }

      for (let i = bbIdx; i < this.billboardBoards.length; i++) {
        this.billboardBoards[i].visible = false;
      }
      this.billboardPolesInst.count = bbIdx;
      this.billboardPolesInst.instanceMatrix.needsUpdate = true;

      this.trunkInst.count = trunkC;
      this.pineInst.count = pineC;
      this.palmInst.count = palmC;
      this.broadleafInst.count = broadC;
      this.broadleafInst.instanceMatrix.needsUpdate = true;
      this.rockInst.count = rockC;
      this.postInst.count = postC;
      this.lampInst.count = lampC;
      this.lampLensInst.count = lampC;
      this.lampGlowInst.count = lampC;
      this.trunkInst.instanceMatrix.needsUpdate = true;
      this.pineInst.instanceMatrix.needsUpdate = true;
      this.palmInst.instanceMatrix.needsUpdate = true;
      this.rockInst.instanceMatrix.needsUpdate = true;
      this.postInst.instanceMatrix.needsUpdate = true;
      this.lampInst.instanceMatrix.needsUpdate = true;
    }

    // Pure O(1) floating-origin translation between 12m slot crossings (zero per-frame matrix rebuilds/uploads!)
    this.propsGroup.position.set(
      this.propsAnchorX - originX,
      -originY,
      -signedTrackDelta(this.propsAnchorS, originS)
    );

    // Boost pads along the road
    let boostC = 0;
    const minB = Math.floor((originS - 24) / 24);
    const maxB = Math.floor((originS + propRange) / 24);
    for (let bi = minB; bi <= maxB && boostC < 20; bi++) {
      const pad = getBoostPadInSlot(bi);
      if (!pad) continue;
      sampleRoadFrame(pad.s, f);
      roadFrameToLocalWorld(f, pad.s, pad.x, 0.06, originS, originX, originY, pos);
      this.setRoadBasisQuaternion(f, this._q);
      const pulse = 1.0 + 0.05 * Math.sin(timeSec * 12 + bi);
      this._scale.set(pulse, 1, 1);
      this._m4.compose(pos, this._q, this._scale);
      this.boostInst.setMatrixAt(boostC++, this._m4);
    }
    this.boostInst.count = boostC;
    if (boostC > 0 || this.boostInst.count > 0) {
      this.boostInst.instanceMatrix.needsUpdate = true;
    }
  }

  private setRoadBasisQuaternion(f: RoadFrame, outQ: THREE.Quaternion): void {
    this._vR.set(f.rx, f.ry, f.rz);
    this._vU.set(f.ux, f.uy, f.uz);
    this._vB.set(-f.tx, -f.ty, -f.tz);
    this._m4.makeBasis(this._vR, this._vU, this._vB);
    outQ.setFromRotationMatrix(this._m4);
  }

  /**
   * Grounds an item entity (police interceptor, hazard, bomb/warning ring) seamlessly onto either
   * the banked highway surface or the open-world meadow/hillside (`openWorldGroundY`), with a
   * slope-conformed basis so off-road interceptors & hazards never hover on curves or hills.
   */
  private placeItemOnSurface(
    s: number,
    relX: number,
    heightAboveGround: number,
    originS: number,
    originX: number,
    originY: number,
    outPos: THREE.Vector3,
    outQuat: THREE.Quaternion,
    f: RoadFrame
  ): void {
    sampleRoadFrame(s, f);
    const wx = f.x + relX;
    const groundY = openWorldGroundY(wx, s);
    worldAbsToLocal(wx, groundY + heightAboveGround, s, originS, originX, originY, outPos);

    if (Math.abs(relX) <= ROAD_HALF_WIDTH + CURB_WIDTH) {
      this.setRoadBasisQuaternion(f, outQuat);
      return;
    }

    const eps = 0.85;
    const dYdX = (openWorldGroundY(wx + eps, s) - openWorldGroundY(wx - eps, s)) / (2 * eps);
    const dYdZ = -(openWorldGroundY(wx, s + eps) - openWorldGroundY(wx, s - eps)) / (2 * eps);
    this._vU.set(-dYdX, 1, -dYdZ).normalize();

    this._vB.set(-f.tx, 0, -f.tz);
    if (this._vB.lengthSq() < 1e-6) {
      this._vB.set(0, 0, 1);
    } else {
      this._vB.normalize();
    }
    this._vR.crossVectors(this._vU, this._vB);
    if (this._vR.lengthSq() < 1e-6) {
      this._vR.set(1, 0, 0);
    } else {
      this._vR.normalize();
    }
    this._vB.crossVectors(this._vR, this._vU).normalize();
    this._m4.makeBasis(this._vR, this._vU, this._vB);
    outQuat.setFromRotationMatrix(this._m4);
  }

  private updateResourceNodeVisuals(
    nodes: readonly ResourceNode[] | undefined,
    originS: number,
    originX: number,
    originY: number,
    timeSec: number
  ): void {
    if (!nodes || nodes.length === 0) {
      if (this.lastResNodeCount > 0) {
        this.resCrystalInst.count = 0;
        this.resBaseInst.count = 0;
        this.resCrystalInst.instanceMatrix.needsUpdate = true;
        this.resBaseInst.instanceMatrix.needsUpdate = true;
        this.lastResNodeCount = 0;
      }
      if (this.lastResPillarCount > 0) {
        this.resPillarInst.count = 0;
        this.resPillarInst.instanceMatrix.needsUpdate = true;
        this.lastResPillarCount = 0;
      }
      return;
    }

    const d = this._dummy;
    const pos = this._v1;
    let nodeC = 0;
    let pillarC = 0;

    for (let i = 0; i < nodes.length && nodeC < MAX_RESOURCE_NODES; i++) {
      const n = nodes[i];
      const ds = signedTrackDelta(n.ws, originS);
      if (Math.abs(ds) > 220 || Math.abs(n.wx - originX) > 220) continue;

      const cooling = n.cooldown > 0;
      const phase = i * 1.17;
      worldAbsToLocal(n.wx, n.wy, n.ws, originS, originX, originY, pos);

      // Base pedestal
      d.position.copy(pos);
      d.rotation.set(0, 0, 0);
      d.scale.set(1, 1, 1);
      d.updateMatrix();
      this.resBaseInst.setMatrixAt(nodeC, d.matrix);
      this._tmpColor.setHex(cooling ? 0x3b4252 : 0x2a3245);
      this.resBaseInst.setColorAt(nodeC, this._tmpColor);

      // Rotating glowing crystal cluster (Blender HQ crystal includes grounded hexagonal pedestal!)
      if (this.hqModelsApplied) {
        const sc = cooling ? 0.65 : 1.0 + Math.sin(timeSec * 4.2 + phase) * 0.04;
        d.position.set(pos.x, pos.y, pos.z);
        d.rotation.set(0, timeSec * (cooling ? 0.35 : 1.1) + phase, 0);
        d.scale.set(sc, sc, sc);
      } else {
        const bobY = cooling ? 0.72 : 1.38 + Math.sin(timeSec * 3.4 + phase) * 0.24;
        const sc = cooling ? 0.55 : 1.0 + Math.sin(timeSec * 5.0 + phase) * 0.05;
        d.position.set(pos.x, pos.y + bobY, pos.z);
        d.rotation.set(
          cooling ? 0.15 : 0.28 * Math.sin(timeSec * 2.1 + phase),
          timeSec * (cooling ? 0.45 : 1.8) + phase,
          cooling ? 0.15 : 0.22 * Math.cos(timeSec * 1.7 + phase)
        );
        d.scale.set(sc, sc, sc);
      }
      d.updateMatrix();
      this.resCrystalInst.setMatrixAt(nodeC, d.matrix);
      this._tmpColor.setHex(n.colorHex);
      if (cooling) {
        this._tmpColor.multiplyScalar(0.28);
      }
      this.resCrystalInst.setColorAt(nodeC, this._tmpColor);
      nodeC++;

      // Tall glowing beacon light pillar for ready (unharvested) nodes
      if (!cooling && pillarC < MAX_RESOURCE_NODES) {
        const pulse = 0.85 + 0.22 * Math.sin(timeSec * 4.2 + phase);
        d.position.copy(pos);
        d.rotation.set(0, timeSec * 0.9 + phase, 0);
        d.scale.set(pulse, 1, pulse);
        d.updateMatrix();
        this.resPillarInst.setMatrixAt(pillarC, d.matrix);
        this._tmpColor.setHex(n.colorHex);
        this.resPillarInst.setColorAt(pillarC, this._tmpColor);
        pillarC++;
      }
    }

    this.resCrystalInst.count = nodeC;
    this.resBaseInst.count = nodeC;
    if (nodeC > 0 || this.lastResNodeCount > 0) {
      this.resCrystalInst.instanceMatrix.needsUpdate = true;
      this.resBaseInst.instanceMatrix.needsUpdate = true;
      if (this.resCrystalInst.instanceColor) this.resCrystalInst.instanceColor.needsUpdate = true;
      if (this.resBaseInst.instanceColor) this.resBaseInst.instanceColor.needsUpdate = true;
      this.lastResNodeCount = nodeC;
    }

    this.resPillarInst.count = pillarC;
    if (pillarC > 0 || this.lastResPillarCount > 0) {
      this.resPillarInst.instanceMatrix.needsUpdate = true;
      if (this.resPillarInst.instanceColor) this.resPillarInst.instanceColor.needsUpdate = true;
      this.lastResPillarCount = pillarC;
    }
  }

  private updateBlueprintVisuals(
    blueprint: BlueprintManager | BlueprintRenderData | null | undefined,
    onFoot: OnFootState | undefined,
    originS: number,
    originX: number,
    originY: number,
    timeSec: number
  ): void {
    const data: BlueprintRenderData | null = !blueprint
      ? null
      : blueprint instanceof BlueprintManager
        ? blueprint.getRenderData()
        : blueprint;

    const wrappedOriginS = wrapTrackS(originS);

    // 1. Gold 3D selection box wireframe (when Corner A and/or Corner B is set)
    const sel = data?.selection ?? null;
    if (sel) {
      const cx = sel.minX + sel.sizeX * 0.5 - originX;
      const cy = sel.minY + sel.sizeY * 0.5 - originY;
      const centerZ = wrapTrackS(sel.minZ + sel.sizeZ * 0.5);
      const cz = -signedTrackDelta(centerZ, wrappedOriginS);

      this.bpSelWire.position.set(cx, cy, cz);
      this.bpSelWire.scale.set(sel.sizeX + 0.06, sel.sizeY + 0.06, sel.sizeZ + 0.06);
      this.bpSelWire.visible = true;

      this.bpSelFill.position.set(cx, cy, cz);
      this.bpSelFill.scale.set(sel.sizeX + 0.02, sel.sizeY + 0.02, sel.sizeZ + 0.02);
      this.bpSelFill.visible = sel.complete;
    } else {
      if (this.bpSelWire.visible) this.bpSelWire.visible = false;
      if (this.bpSelFill.visible) this.bpSelFill.visible = false;
    }

    // 2. Translucent cyan blueprint footprint preview
    const preview = data?.preview ?? null;
    let anchor = data?.previewOrigin ?? null;
    if (preview && !anchor && onFoot?.active && onFoot.aimHit) {
      anchor = {
        gx: onFoot.aimHit.placeX,
        gy: onFoot.aimHit.placeY,
        gz: onFoot.aimHit.placeZ,
      };
    }

    if (preview && anchor) {
      const pulse = 0.94 + 0.04 * Math.sin(timeSec * 5.0);
      const cx = anchor.gx + preview.sizeX * 0.5 - originX;
      const cy = anchor.gy + preview.sizeY * 0.5 - originY;
      const centerZ = wrapTrackS(anchor.gz + preview.sizeZ * 0.5);
      const cz = -signedTrackDelta(centerZ, wrappedOriginS);

      this.bpPreviewWire.position.set(cx, cy, cz);
      this.bpPreviewWire.scale.set(preview.sizeX + 0.08, preview.sizeY + 0.08, preview.sizeZ + 0.08);
      this.bpPreviewWire.visible = true;

      const d = this._dummy;
      const count = Math.min(preview.blocks.length, MAX_BLUEPRINT_BLOCKS);
      for (let i = 0; i < count; i++) {
        const blk = preview.blocks[i];
        const gz = wrapGridZ(anchor.gz + blk.dz);
        const ds = signedTrackDelta(gz + 0.5, wrappedOriginS);
        d.position.set(
          anchor.gx + blk.dx + 0.5 - originX,
          anchor.gy + blk.dy + 0.5 - originY,
          -ds
        );
        d.rotation.set(0, 0, 0);
        d.scale.set(pulse, pulse, pulse);
        d.updateMatrix();
        this.bpPreviewInst.setMatrixAt(i, d.matrix);
      }
      this.bpPreviewInst.count = count;
      this.bpPreviewInst.instanceMatrix.needsUpdate = true;
      this.lastBpPreviewCount = count;
    } else {
      if (this.bpPreviewWire.visible) this.bpPreviewWire.visible = false;
      if (this.lastBpPreviewCount > 0) {
        this.bpPreviewInst.count = 0;
        this.bpPreviewInst.instanceMatrix.needsUpdate = true;
        this.lastBpPreviewCount = 0;
      }
    }
  }

  private drawIntruderBadgeCanvas(
    ctx: CanvasRenderingContext2D,
    name: string,
    coordLine: string,
    online: boolean
  ): void {
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Retro dark crimson danger panel + sharp red border
    ctx.fillStyle = 'rgba(20, 6, 12, 0.92)';
    ctx.fillRect(2, 2, w - 4, h - 4);
    ctx.strokeStyle = '#ff2a44';
    ctx.lineWidth = 3;
    ctx.strokeRect(2, 2, w - 4, h - 4);
    ctx.fillStyle = '#ff2a44';
    ctx.fillRect(2, 2, w - 4, 5);

    const safeName = (name || 'UNKNOWN').slice(0, 14);
    const labelText = `入侵者: ${safeName}`;
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 18px "Courier New", monospace';
    const textW = ctx.measureText(labelText).width;
    const triSize = 16;
    const gap = 7;
    const startX = (w - (triSize + gap + textW)) * 0.5;
    const triCx = startX + triSize * 0.5;
    const triCy = 25;

    // Crisp vector warning triangle with exclamation mark
    ctx.beginPath();
    ctx.moveTo(triCx, triCy - 8);
    ctx.lineTo(triCx + 8.5, triCy + 7);
    ctx.lineTo(triCx - 8.5, triCy + 7);
    ctx.closePath();
    ctx.fillStyle = '#ffdf4d';
    ctx.fill();
    ctx.fillStyle = '#14060c';
    ctx.fillRect(triCx - 1.2, triCy - 3.5, 2.4, 5.5);
    ctx.fillRect(triCx - 1.2, triCy + 3.2, 2.4, 2.2);

    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffdf4d';
    ctx.fillText(labelText, startX + triSize + gap, 25);

    ctx.textAlign = 'center';

    ctx.font = 'bold 14px "Courier New", monospace';
    ctx.fillStyle = online ? '#ff7b8a' : '#b8c0d4';
    ctx.fillText(coordLine, w * 0.5, 48);
  }

  private getOrCreateIntruderMarker(index: number): IntruderMarkerSlot | null {
    while (this.intruderMarkers.length <= index && this.intruderMarkers.length < MAX_INTRUDER_SITES) {
      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 64;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        canvas.width = 0;
        canvas.height = 0;
        return null;
      }
      const wire = new THREE.LineSegments(this.intruderUnitEdgesGeo, this.intruderWireMat);
      wire.frustumCulled = false;
      wire.visible = false;
      this.scene.add(wire);

      const tex = new THREE.CanvasTexture(canvas);
      tex.magFilter = THREE.NearestFilter;
      tex.minFilter = THREE.NearestFilter;
      tex.generateMipmaps = false;
      tex.colorSpace = THREE.SRGBColorSpace;

      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: tex,
          transparent: true,
          depthTest: false,
          depthWrite: false,
        })
      );
      sprite.scale.set(4.2, 1.05, 1);
      sprite.frustumCulled = false;
      sprite.visible = false;
      this.scene.add(sprite);

      this.intruderMarkers.push({ wire, sprite, canvas, ctx, tex, lastKey: '' });
    }
    return this.intruderMarkers[index] ?? null;
  }

  private getOrCreateBuildingSign(index: number) {
    while (this.buildingSigns.length <= index && this.buildingSigns.length < MAX_NAMED_BUILDINGS) {
      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 56;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        canvas.width = 0;
        canvas.height = 0;
        return null;
      }
      const tex = new THREE.CanvasTexture(canvas);
      tex.magFilter = THREE.NearestFilter;
      tex.minFilter = THREE.NearestFilter;
      tex.generateMipmaps = false;
      tex.colorSpace = THREE.SRGBColorSpace;

      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: tex,
          transparent: true,
          depthTest: true,
          depthWrite: false,
        })
      );
      sprite.scale.set(4.0, 0.88, 1);
      sprite.frustumCulled = false;
      sprite.visible = false;
      this.scene.add(sprite);
      this.buildingSigns.push({ sprite, canvas, ctx, tex, lastKey: '' });
    }
    return this.buildingSigns[index] ?? null;
  }

  private ensureNavLabel(): boolean {
    if (this.navLabelCanvas && this.navLabelCtx && this.navLabelTex && this.navLabelSprite) {
      return true;
    }
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 72;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      canvas.width = 0;
      canvas.height = 0;
      return false;
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: tex,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        fog: false,
      })
    );
    sprite.position.set(0, 7.6, 0);
    sprite.scale.set(5.2, 1.17, 1);
    sprite.frustumCulled = false;
    this.navBeaconGroup.add(sprite);
    this.navLabelCanvas = canvas;
    this.navLabelCtx = ctx;
    this.navLabelTex = tex;
    this.navLabelSprite = sprite;
    return true;
  }

  private updateIntruderSiteVisuals(
    sites: readonly IntruderSiteVisual[] | undefined,
    originS: number,
    originX: number,
    originY: number,
    timeSec: number
  ): void {
    if (!sites || sites.length === 0) {
      if (this.lastIntruderCount > 0) {
        for (let i = 0; i < this.lastIntruderCount; i++) {
          const slot = this.intruderMarkers[i];
          if (!slot) continue;
          slot.wire.visible = false;
          slot.sprite.visible = false;
        }
        this.intruderPillarInst.count = 0;
        this.intruderPillarInst.instanceMatrix.needsUpdate = true;
        this.lastIntruderCount = 0;
      }
      return;
    }

    const d = this._dummy;
    const pos = this._v1;
    let count = 0;

    for (let i = 0; i < sites.length && count < MAX_INTRUDER_SITES; i++) {
      const s = sites[i];
      const wx = s.gx + 0.5;
      const wy = s.gy + 0.5;
      const ws = s.gz + 0.5;
      const ds = signedTrackDelta(ws, originS);
      if (Math.abs(ds) > 260 || Math.abs(wx - originX) > 260) continue;

      worldAbsToLocal(wx, wy, ws, originS, originX, originY, pos);

      const slot = this.getOrCreateIntruderMarker(count);
      if (!slot) break;
      const boxPulse = 1.12 + 0.1 * Math.sin(timeSec * 8.0 + count * 1.1);
      slot.wire.position.copy(pos);
      slot.wire.scale.set(boxPulse, boxPulse, boxPulse);
      slot.wire.visible = true;

      // Vertical translucent red laser pillar
      const pillarPulse = 0.8 + 0.28 * Math.sin(timeSec * 6.5 + count * 0.9);
      d.position.set(pos.x, pos.y - 0.5, pos.z);
      d.rotation.set(0, timeSec * 1.4 + count, 0);
      d.scale.set(pillarPulse, 1, pillarPulse);
      d.updateMatrix();
      this.intruderPillarInst.setMatrixAt(count, d.matrix);

      // Floating billboard label showing intruder name & live coordinates
      const hasLive =
        typeof s.liveWx === 'number' &&
        Number.isFinite(s.liveWx) &&
        typeof s.liveWs === 'number' &&
        Number.isFinite(s.liveWs);
      const coordX = Math.round(hasLive ? s.liveWx! : s.gx);
      const coordZ = Math.round(hasLive ? s.liveWs! : s.gz);
      const statusTag = hasLive ? (s.online ? '●在线' : '离线') : '现场';
      const coordLine = `(${coordX}, ${coordZ}) ${statusTag}`;
      const intruderTitle = s.buildingName ? `${s.buildingName}·${s.intruderName}` : s.intruderName;
      const badgeKey = `${intruderTitle}|${coordLine}|${s.online ? 1 : 0}`;
      if (slot.lastKey !== badgeKey) {
        slot.lastKey = badgeKey;
        this.drawIntruderBadgeCanvas(slot.ctx, intruderTitle, coordLine, Boolean(s.online));
        slot.tex.needsUpdate = true;
      }

      const bob = Math.sin(timeSec * 3.8 + count * 0.7) * 0.15;
      slot.sprite.position.set(pos.x, pos.y + 2.15 + bob, pos.z);
      slot.sprite.visible = true;

      count++;
    }

    for (let i = count; i < this.lastIntruderCount; i++) {
      const slot = this.intruderMarkers[i];
      if (!slot) continue;
      slot.wire.visible = false;
      slot.sprite.visible = false;
    }

    this.intruderPillarInst.count = count;
    if (count > 0 || this.lastIntruderCount > 0) {
      this.intruderPillarInst.instanceMatrix.needsUpdate = true;
      this.lastIntruderCount = count;
    }
  }

  private drawBuildingSignCanvas(
    ctx: CanvasRenderingContext2D,
    name: string,
    ownerName?: string
  ): void {
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = 'rgba(11, 16, 28, 0.9)';
    ctx.fillRect(2, 2, w - 4, h - 4);
    ctx.strokeStyle = '#ffbe3b';
    ctx.lineWidth = 3;
    ctx.strokeRect(2, 2, w - 4, h - 4);
    ctx.fillStyle = '#ffbe3b';
    ctx.fillRect(6, 6, 4, h - 12);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fff3c4';
    ctx.font = 'bold 20px "Microsoft YaHei", monospace';
    const shortName = name.length > 14 ? `${name.slice(0, 13)}…` : name;
    ctx.fillText(shortName, w / 2 + 2, ownerName ? 20 : h / 2);

    if (ownerName) {
      ctx.fillStyle = '#38e2d4';
      ctx.font = 'bold 12px "Microsoft YaHei", monospace';
      ctx.fillText(ownerName.slice(0, 14), w / 2 + 2, 41);
    }
  }

  private updateNamedBuildingVisuals(
    buildings: readonly NamedBuildingVisual[] | undefined,
    originS: number,
    originX: number,
    originY: number,
    timeSec: number
  ): void {
    if (!buildings || buildings.length === 0) {
      if (this.lastBuildingSignCount > 0) {
        for (let i = 0; i < this.lastBuildingSignCount; i++) {
          const sign = this.buildingSigns[i];
          if (sign) sign.sprite.visible = false;
        }
        this.lastBuildingSignCount = 0;
      }
      return;
    }

    const pos = this._v1;
    let count = 0;
    for (let i = 0; i < buildings.length && count < MAX_NAMED_BUILDINGS; i++) {
      const b = buildings[i];
      const wx = b.gx + 0.5;
      const wy = b.gy + 3.2;
      const ws = b.gz + 0.5;
      const ds = signedTrackDelta(ws, originS);
      if (Math.abs(ds) > 220 || Math.abs(wx - originX) > 220) continue;

      worldAbsToLocal(wx, wy, ws, originS, originX, originY, pos);
      const slot = this.getOrCreateBuildingSign(count);
      if (!slot) break;
      const key = `${b.name}|${b.ownerName ?? ''}`;
      if (slot.lastKey !== key) {
        slot.lastKey = key;
        this.drawBuildingSignCanvas(slot.ctx, b.name, b.ownerName);
        slot.tex.needsUpdate = true;
      }
      const bob = Math.sin(timeSec * 2.2 + count * 0.9) * 0.12;
      slot.sprite.position.set(pos.x, pos.y + bob, pos.z);
      slot.sprite.visible = true;
      count++;
    }

    for (let i = count; i < this.lastBuildingSignCount; i++) {
      const sign = this.buildingSigns[i];
      if (sign) sign.sprite.visible = false;
    }
    this.lastBuildingSignCount = count;
  }

  private drawNavBeaconCanvas(name: string, distMeters: number): void {
    const ctx = this.navLabelCtx;
    const canvas = this.navLabelCanvas;
    if (!ctx || !canvas) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // High-contrast retro cyan/gold navigation banner
    ctx.fillStyle = 'rgba(7, 14, 24, 0.92)';
    ctx.fillRect(3, 3, w - 6, h - 6);
    ctx.strokeStyle = '#00f5d4';
    ctx.lineWidth = 3;
    ctx.strokeRect(3, 3, w - 6, h - 6);
    ctx.fillStyle = '#ffd166';
    ctx.fillRect(3, 3, w - 6, 5);
    ctx.fillRect(3, h - 8, w - 6, 5);

    const safeName = (name || 'TARGET').slice(0, 14);
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 21px "Microsoft YaHei", "PingFang SC", monospace';
    const textW = ctx.measureText(safeName).width;
    const iconSize = 18;
    const gap = 8;
    const startX = (w - (iconSize + gap + textW)) * 0.5;
    const icx = startX + iconSize * 0.5;
    const icy = 29;

    // Crisp vector compass ring + directional diamond needle
    ctx.beginPath();
    ctx.arc(icx, icy, 8.5, 0, Math.PI * 2);
    ctx.strokeStyle = '#00f5d4';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(icx + 4.5, icy - 4.5);
    ctx.lineTo(icx + 1.4, icy + 1.4);
    ctx.lineTo(icx - 1.4, icy - 1.4);
    ctx.closePath();
    ctx.fillStyle = '#ffd166';
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(icx - 4.5, icy + 4.5);
    ctx.lineTo(icx + 1.4, icy + 1.4);
    ctx.lineTo(icx - 1.4, icy - 1.4);
    ctx.closePath();
    ctx.fillStyle = '#00f5d4';
    ctx.fill();

    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(safeName, startX + iconSize + gap, 29);

    ctx.textAlign = 'center';

    ctx.font = 'bold 15px "Courier New", monospace';
    ctx.fillStyle = '#ffd166';
    ctx.fillText(`${distMeters}m`, w * 0.5, 53);
  }

  private updateNavBeaconVisual(
    navTarget: NavTargetVisual | null | undefined,
    originS: number,
    originX: number,
    originY: number,
    timeSec: number
  ): void {
    if (!navTarget || !Number.isFinite(navTarget.wx) || !Number.isFinite(navTarget.ws)) {
      if (this.navBeaconGroup.visible) {
        this.navBeaconGroup.visible = false;
      }
      this.navBeaconGroup.matrixWorldAutoUpdate = false;
      return;
    }

    const groundY = openWorldGroundY(navTarget.wx, navTarget.ws);
    worldAbsToLocal(navTarget.wx, groundY, navTarget.ws, originS, originX, originY, this._v1);
    this.navBeaconGroup.position.copy(this._v1);
    this.navBeaconGroup.visible = true;
    this.navBeaconGroup.matrixWorldAutoUpdate = true;

    const dist = Math.hypot(this._v1.x, this._v1.z);
    const distRounded = Math.max(0, Math.round(dist));
    const key = `${navTarget.name}|${distRounded}`;
    if (this.lastNavLabelKey !== key && this.ensureNavLabel()) {
      this.lastNavLabelKey = key;
      this.drawNavBeaconCanvas(navTarget.name, distRounded);
      if (this.navLabelTex) this.navLabelTex.needsUpdate = true;
    }

    // Pulsing cyan/gold sky pillar + rotating ground target rings + floating diamond & billboard
    const outerPulse = 0.88 + 0.24 * Math.sin(timeSec * 4.2);
    const innerPulse = 0.82 + 0.26 * Math.sin(timeSec * 6.5 + 1.1);
    this.navOuterPillar.scale.set(outerPulse, 1, outerPulse);
    this.navOuterPillar.rotation.y = timeSec * 0.65;
    this.navInnerPillar.scale.set(innerPulse, 1, innerPulse);
    this.navInnerPillar.rotation.y = -timeSec * 1.45;

    const ringPulse = 1.0 + 0.14 * Math.sin(timeSec * 5.0);
    this.navOuterRing.scale.set(ringPulse, 1, ringPulse);
    this.navOuterRing.rotation.y = timeSec * 1.1;
    const innerRingPulse = 1.0 - 0.12 * Math.sin(timeSec * 5.0);
    this.navInnerRing.scale.set(innerRingPulse, 1, innerRingPulse);
    this.navInnerRing.rotation.y = -timeSec * 1.9;

    this.navDiamond.position.y = 4.8 + Math.sin(timeSec * 3.8) * 0.45;
    this.navDiamond.rotation.set(timeSec * 1.4, timeSec * 2.4, 0);

    // Gently lift & scale billboard with distance so the destination name stays legible across hills
    const scaleMul = Math.max(1.0, Math.min(4.6, dist / 26));
    const labelLift = Math.min(26, dist * 0.12);
    if (this.navLabelSprite) {
      this.navLabelSprite.position.y = 7.4 + labelLift + Math.sin(timeSec * 2.8) * 0.35;
      this.navLabelSprite.scale.set(5.2 * scaleMul, 1.17 * scaleMul, 1);
    }
  }

  private updateTrafficVisuals(
    traffic: TrafficCar[],
    originS: number,
    originX: number,
    originY: number,
    timeSec: number
  ): void {
    const f = this._f;
    const pos = this._v1;
    const subPos = this._v2;
    const groundPos = this._shadowPos;
    let used = 0;
    let racers = 0;
    let trucks = 0;
    let sirens = 0;
    let frozenCount = 0;
    let hornFlashes = 0;
    const sirenToggle = Math.floor(timeSec * 9) % 2 === 0;
    const sirenX = sirenToggle ? -0.34 : 0.34;
    this.carSirenMat.color.setHex(sirenToggle ? 0xff1e42 : 0x00b4ff);

    for (let i = 0; i < traffic.length; i++) {
      const car = traffic[i];
      const ds = signedTrackDelta(car.s, originS);
      if (ds < -32 || ds > 295) continue;

      sampleRoadFrame(car.s, f);
      roadFrameToLocalWorld(f, car.s, car.x + car.bumpOffset, 0, originS, originX, originY, groundPos);
      const carY = Math.max(0, car.y ?? 0);
      if (carY > 0.001) {
        pos.set(groundPos.x + f.ux * carY, groundPos.y + f.uy * carY, groundPos.z + f.uz * carY);
      } else {
        pos.copy(groundPos);
      }
      this.setRoadBasisQuaternion(f, this._q);

      // Apply dynamic spinout fishtail, blast tilt & 3D skill tumble (pitch / roll / yawOffset)
      const spinT = car.spinTimer ?? 0;
      const tilt = car.hitTilt ?? 0;
      const pitch = car.pitch ?? 0;
      const roll = (car.roll ?? 0) + tilt;
      const yawSpin = (spinT > 0 ? Math.sin(spinT * 7.5) * 0.65 : 0) + (car.yawOffset ?? 0);
      const hasPitchOrRoll = pitch !== 0 || roll !== 0;

      // Keep ground contact shadow flat on the road plane with yaw-only orientation
      this._shadowQ.copy(this._q);
      if (yawSpin !== 0) {
        this._euler.set(0, yawSpin, 0);
        this._q2.setFromEuler(this._euler);
        this._shadowQ.multiply(this._q2);
      }

      if (hasPitchOrRoll || yawSpin !== 0) {
        const pivotY = car.type === 4 ? 1.35 : 0.72;
        if (hasPitchOrRoll) {
          this._pivotUp.set(0, pivotY, 0).applyQuaternion(this._q);
        }
        this._euler.set(pitch, yawSpin, roll, 'YXZ');
        this._q2.setFromEuler(this._euler);
        this._q.multiply(this._q2);
        if (hasPitchOrRoll) {
          // Pivot tumble around vehicle body center so pitching/rolling cars don't clip underground
          this._rotUp.set(0, pivotY, 0).applyQuaternion(this._q);
          pos.add(this._pivotUp).sub(this._rotUp);
        }
      }

      const frozenT = car.frozenTimer ?? 0;
      const freezeAmt =
        frozenT > 0
          ? Math.min(1, frozenT > 0.45 ? 1 : frozenT / 0.45) *
            (0.88 + 0.12 * Math.sin(timeSec * 8.0 + car.id * 1.7))
          : 0;
      const hornT = car.hornFlashTimer ?? 0;
      const shadowScale = carY > 12 ? 0 : Math.max(0.22, 1 - carY * 0.065);

      // Emit optional 3D frost crystal casing for frozen vehicles (all types including HQ trucks)
      if (frozenT > 0 && frozenCount < MAX_TRAFFIC_FX_RENDER) {
        const isTruck = car.type === 4;
        const iceCenterY = isTruck ? 1.78 : 0.86;
        subPos.set(0, iceCenterY, 0).applyQuaternion(this._q).add(pos);
        const sPop = 0.92 + 0.08 * freezeAmt;
        if (isTruck) {
          this._scale.set(2.96 * sPop, 3.55 * sPop, 9.2 * sPop);
        } else {
          this._scale.set(2.42 * sPop, 1.66 * sPop, 4.92 * sPop);
        }
        this._m4.compose(subPos, this._q, this._scale);
        this.carFreezeInst.setMatrixAt(frozenCount++, this._m4);
      }

      // Emit brief additive headlight flash burst when car honks
      if (hornT > 0 && hornFlashes < MAX_TRAFFIC_FX_RENDER) {
        const isTruck = car.type === 4;
        const blink = Math.sin(hornT * 28) > -0.25 ? 1.0 : 0.35;
        const inten = Math.min(1, hornT / 0.14) * blink;
        if (isTruck) {
          subPos.set(0, 0.18, -2.12).applyQuaternion(this._q).add(pos);
          this._scale.set(1.18, 1.15, 1.25);
        } else {
          subPos.copy(pos);
          this._scale.set(1, 1, 1);
        }
        this._m4.compose(subPos, this._q, this._scale);
        this.carHornFlashInst.setMatrixAt(hornFlashes, this._m4);
        this._tmpColor.copy(HORN_FLASH_COLOR).multiplyScalar(inten);
        this.carHornFlashInst.setColorAt(hornFlashes, this._tmpColor);
        hornFlashes++;
      }

      if (car.type === 4) {
        if (trucks >= MAX_TRUCK_RENDER) continue;
        this._scale.set(1, 1, 1);
        this._m4.compose(pos, this._q, this._scale);
        this.truckCabInst.setMatrixAt(trucks, this._m4);
        this.truckRearInst.setMatrixAt(trucks, this._m4);

        this._scale.set(shadowScale, 1, shadowScale);
        this._m4.compose(groundPos, this._shadowQ, this._scale);
        this.truckContactShadowInst.setMatrixAt(trucks, this._m4);

        subPos.set(0, 1.12, 0.92).applyQuaternion(this._q).add(pos);
        this._scale.set(1, car.cargoDropped ? 0.45 : 1.0, 1);
        this._m4.compose(subPos, this._q, this._scale);
        this.truckCargoInst.setMatrixAt(trucks, this._m4);
        this._tmpColor.setHex(TRUCK_CARGO_TINTS[(car.cargoStyle ?? 0) % TRUCK_CARGO_TINTS.length]);
        if (freezeAmt > 0) {
          this._tmpColor.lerp(ICE_TINT_COLOR, 0.62 * freezeAmt);
        }
        this.truckCargoInst.setColorAt(trucks, this._tmpColor);
        trucks++;
        continue;
      }

      const isPolice = car.type === 3;
      const palette = this.hqModelsApplied ? CAR_COLORS_HQ : CAR_COLORS;

      // In HQ mode, split highway passenger traffic between Kenney sports sedans & futuristic sleek race cars!
      if (this.hqModelsApplied && !isPolice && (car.type === 1 || (car.id & 1) === 1)) {
        if (racers >= MAX_TRAFFIC_RENDER) continue;
        this._scale.set(1, 1, 1);
        this._m4.compose(pos, this._q, this._scale);
        this.raceCarInst.setMatrixAt(racers, this._m4);

        this._scale.set(shadowScale, 1, shadowScale);
        this._m4.compose(groundPos, this._shadowQ, this._scale);
        this.raceContactShadowInst.setMatrixAt(racers, this._m4);

        this._tmpColor.setHex(palette[car.colorIdx % palette.length]);
        if (freezeAmt > 0) {
          this._tmpColor.lerp(ICE_TINT_COLOR, 0.65 * freezeAmt);
        }
        this.raceCarInst.setColorAt(racers, this._tmpColor);
        racers++;
        continue;
      }

      if (used >= MAX_TRAFFIC_RENDER) continue;

      // Shared base matrix for body, merged 4-wheels, and merged 4-lights
      this._scale.set(1, 1, 1);
      this._m4.compose(pos, this._q, this._scale);
      this.carBodyInst.setMatrixAt(used, this._m4);
      this.carWheelsInst.setMatrixAt(used, this._m4);
      this.carLightsInst.setMatrixAt(used, this._m4);

      this._scale.set(shadowScale, 1, shadowScale);
      this._m4.compose(groundPos, this._shadowQ, this._scale);
      this.sedanContactShadowInst.setMatrixAt(used, this._m4);

      this._tmpColor.setHex(isPolice ? 0x1e2433 : palette[car.colorIdx % palette.length]);
      if (freezeAmt > 0) {
        this._tmpColor.lerp(ICE_TINT_COLOR, 0.65 * freezeAmt);
      }
      this.carBodyInst.setColorAt(used, this._tmpColor);

      // Cabin with pickup scale support
      subPos.set(0, 1.38, 0.12).applyQuaternion(this._q).add(pos);
      if (car.type === 2) {
        this._scale.set(1, 0.85, 0.72);
      } else {
        this._scale.set(1, 1, 1);
      }
      this._m4.compose(subPos, this._q, this._scale);
      this.carCabinInst.setMatrixAt(used, this._m4);

      // Flashing police roof siren (alternates left red / right blue)
      if (isPolice && sirens < MAX_SIREN_RENDER) {
        const sirenY = this.hqModelsApplied ? 1.46 : 1.82;
        subPos.set(sirenX, sirenY, 0.05).applyQuaternion(this._q).add(pos);
        this._scale.set(1, 1, 1);
        this._m4.compose(subPos, this._q, this._scale);
        this.carSirenInst.setMatrixAt(sirens++, this._m4);
      }

      used++;
    }

    this.carBodyInst.count = used;
    this.carCabinInst.count = used;
    this.carWheelsInst.count = used;
    this.carLightsInst.count = used;
    this.carSirenInst.count = sirens;

    if (used > 0 || this.lastTrafficCount > 0) {
      this.carBodyInst.instanceMatrix.needsUpdate = true;
      if (this.carBodyInst.instanceColor) {
        this.carBodyInst.instanceColor.needsUpdate = true;
      }
      this.carCabinInst.instanceMatrix.needsUpdate = true;
      this.carWheelsInst.instanceMatrix.needsUpdate = true;
      this.carLightsInst.instanceMatrix.needsUpdate = true;
      this.carSirenInst.instanceMatrix.needsUpdate = true;
      this.lastTrafficCount = used;
    }

    this.raceCarInst.count = racers;
    if (racers > 0 || this.lastRaceCarCount > 0) {
      this.raceCarInst.instanceMatrix.needsUpdate = true;
      if (this.raceCarInst.instanceColor) {
        this.raceCarInst.instanceColor.needsUpdate = true;
      }
      this.lastRaceCarCount = racers;
    }

    this.truckCabInst.count = trucks;
    this.truckRearInst.count = trucks;
    this.truckCargoInst.count = trucks;

    // HQ ground contact shadows stay anchored to the highway below airborne/tumbling cars
    const showContact = this.hqModelsApplied && this.visualStyle === 'hq';
    this.sedanContactShadowInst.visible = showContact && used > 0;
    this.raceContactShadowInst.visible = showContact && racers > 0;
    this.truckContactShadowInst.visible = showContact && trucks > 0;
    this.sedanContactShadowInst.count = used;
    this.raceContactShadowInst.count = racers;
    this.truckContactShadowInst.count = trucks;
    if (showContact) {
      this.sedanContactShadowInst.instanceMatrix.needsUpdate = true;
      this.raceContactShadowInst.instanceMatrix.needsUpdate = true;
      this.truckContactShadowInst.instanceMatrix.needsUpdate = true;
    }
    if (trucks > 0 || this.lastTruckCount > 0) {
      this.truckCabInst.instanceMatrix.needsUpdate = true;
      this.truckRearInst.instanceMatrix.needsUpdate = true;
      this.truckCargoInst.instanceMatrix.needsUpdate = true;
      if (this.truckCargoInst.instanceColor) {
        this.truckCargoInst.instanceColor.needsUpdate = true;
      }
      this.lastTruckCount = trucks;
    }

    // Frozen glacial casing & horn headlight flash pools (0 draw calls when inactive)
    this.carFreezeInst.visible = frozenCount > 0;
    this.carFreezeInst.count = frozenCount;
    if (frozenCount > 0 || this.lastFreezeCount > 0) {
      this.carFreezeInst.instanceMatrix.needsUpdate = true;
      this.lastFreezeCount = frozenCount;
    }

    this.carHornFlashInst.visible = hornFlashes > 0;
    this.carHornFlashInst.count = hornFlashes;
    if (hornFlashes > 0 || this.lastHornFlashCount > 0) {
      this.carHornFlashInst.instanceMatrix.needsUpdate = true;
      if (this.carHornFlashInst.instanceColor) {
        this.carHornFlashInst.instanceColor.needsUpdate = true;
      }
      this.lastHornFlashCount = hornFlashes;
    }
  }

  private updateRoadsideLandmarks(originS: number, originX: number, originY: number): void {
    const f = this._f;
    const pos = this._v1;

    // Nearest Chinese Gas Station ("中国加油") at cyclic s = 420m or 1620m, right side x = +17.5m
    let gasVisible = false;
    for (let i = 0; i < GAS_STATION_STOPS.length; i++) {
      const stopS = GAS_STATION_STOPS[i];
      const ds = signedTrackDelta(stopS, originS);
      if (ds >= -45 && ds <= 320) {
        sampleRoadFrame(stopS, f);
        roadFrameToLocalWorld(f, stopS, 17.5, 0, originS, originX, originY, pos);
        this.gasStationGroup.position.copy(pos);
        this.setRoadBasisQuaternion(f, this.gasStationGroup.quaternion);
        gasVisible = true;
        break;
      }
    }
    this.gasStationGroup.visible = gasVisible;
    this.gasStationGroup.matrixWorldAutoUpdate = gasVisible;

    // Nearest National Highway Restaurant ("国道饭店") at cyclic s = 900m or 2100m, left side x = -17.5m
    let dinerVisible = false;
    for (let i = 0; i < DINER_STOPS.length; i++) {
      const stopS = DINER_STOPS[i];
      const ds = signedTrackDelta(stopS, originS);
      if (ds >= -45 && ds <= 320) {
        sampleRoadFrame(stopS, f);
        roadFrameToLocalWorld(f, stopS, -17.5, 0, originS, originX, originY, pos);
        this.dinerGroup.position.copy(pos);
        this.setRoadBasisQuaternion(f, this.dinerGroup.quaternion);
        dinerVisible = true;
        break;
      }
    }
    this.dinerGroup.visible = dinerVisible;
    this.dinerGroup.matrixWorldAutoUpdate = dinerVisible;
  }

  private updateFallenCargoVisuals(
    cargo: readonly FallenCargo[],
    originS: number,
    originX: number,
    originY: number,
    timeSec: number
  ): void {
    const d = this._dummy;
    const pos = this._v1;
    let count = 0;

    for (let i = 0; i < cargo.length && count < MAX_FALLEN_CARGO_RENDER; i++) {
      const c = cargo[i];
      if (!c.active) continue;
      const ds = signedTrackDelta(c.s, originS);
      if (ds < -26 || ds > 260) continue;
      roadToLocalWorld(c.s, c.x, c.y, originS, originX, originY, pos);
      d.position.copy(pos);
      const tumble = c.y > 0.36 ? timeSec * 7 + i : i * 0.7;
      d.rotation.set(tumble, tumble * 0.8, 0);
      d.scale.set(1, 1, 1);
      d.updateMatrix();
      this.fallenCargoInst.setMatrixAt(count, d.matrix);
      this._tmpColor.setHex(CARGO_DEBRIS_COLORS[c.colorIdx % CARGO_DEBRIS_COLORS.length]);
      this.fallenCargoInst.setColorAt(count, this._tmpColor);
      count++;
    }

    this.fallenCargoInst.count = count;
    if (count > 0 || this.lastFallenCargoCount > 0) {
      this.fallenCargoInst.instanceMatrix.needsUpdate = true;
      if (this.fallenCargoInst.instanceColor) {
        this.fallenCargoInst.instanceColor.needsUpdate = true;
      }
      this.lastFallenCargoCount = count;
    }
  }

  private updateAnimalVisuals(
    animals: readonly CrossingAnimal[],
    originS: number,
    originX: number,
    originY: number
  ): void {
    const f = this._f;
    const pos = this._v1;
    const subPos = this._v2;

    // HQ Mode: 5 distinct sculpted Zelda cel-shaded species pools (cow, sheep, dog, boar, goose)
    if (this.hqModelsApplied) {
      if (this.lastAnimalCount > 0) {
        this.animalBodyInst.count = 0;
        this.animalHeadInst.count = 0;
        this.animalLegsInst.count = 0;
        this.animalBodyInst.instanceMatrix.needsUpdate = true;
        this.animalHeadInst.instanceMatrix.needsUpdate = true;
        this.animalLegsInst.instanceMatrix.needsUpdate = true;
        this.lastAnimalCount = 0;
      }

      let cowC = 0;
      let sheepC = 0;
      let dogC = 0;
      let boarC = 0;
      let gooseC = 0;

      for (let i = 0; i < animals.length; i++) {
        const a = animals[i];
        if (!a.active) continue;
        const ds = signedTrackDelta(a.s, originS);
        if (ds < -28 || ds > 260) continue;

        sampleRoadFrame(a.s, f);
        const bob = Math.abs(Math.sin(a.phase)) * 0.14;
        roadFrameToLocalWorld(f, a.s, a.x, bob, originS, originX, originY, pos);
        this.setRoadBasisQuaternion(f, this._q);

        // animal_*.glb models face local +X (dir === 1 ? 0 : Math.PI) with natural trot pitch/roll wobble
        this._euler.set(
          Math.sin(a.phase * 0.5) * 0.04,
          a.dir === 1 ? 0 : Math.PI,
          Math.sin(a.phase) * 0.08
        );
        this._q2.setFromEuler(this._euler);
        this._q.multiply(this._q2);

        const sc = a.size;
        this._scale.set(sc, sc, sc);
        this._m4.compose(pos, this._q, this._scale);

        if (a.species === 'cow' && cowC < MAX_HQ_ANIMAL_PER_SPECIES) {
          this.animalCowInst.setMatrixAt(cowC++, this._m4);
        } else if (a.species === 'sheep' && sheepC < MAX_HQ_ANIMAL_PER_SPECIES) {
          this.animalSheepInst.setMatrixAt(sheepC++, this._m4);
        } else if (a.species === 'dog' && dogC < MAX_HQ_ANIMAL_PER_SPECIES) {
          this.animalDogInst.setMatrixAt(dogC++, this._m4);
        } else if (a.species === 'boar' && boarC < MAX_HQ_ANIMAL_PER_SPECIES) {
          this.animalBoarInst.setMatrixAt(boarC++, this._m4);
        } else if (a.species === 'goose' && gooseC < MAX_HQ_ANIMAL_PER_SPECIES) {
          this.animalGooseInst.setMatrixAt(gooseC++, this._m4);
        }
      }

      this.animalCowInst.count = cowC;
      if (cowC > 0 || this.lastHqAnimalCounts.cow > 0) {
        this.animalCowInst.instanceMatrix.needsUpdate = true;
        this.lastHqAnimalCounts.cow = cowC;
      }
      this.animalSheepInst.count = sheepC;
      if (sheepC > 0 || this.lastHqAnimalCounts.sheep > 0) {
        this.animalSheepInst.instanceMatrix.needsUpdate = true;
        this.lastHqAnimalCounts.sheep = sheepC;
      }
      this.animalDogInst.count = dogC;
      if (dogC > 0 || this.lastHqAnimalCounts.dog > 0) {
        this.animalDogInst.instanceMatrix.needsUpdate = true;
        this.lastHqAnimalCounts.dog = dogC;
      }
      this.animalBoarInst.count = boarC;
      if (boarC > 0 || this.lastHqAnimalCounts.boar > 0) {
        this.animalBoarInst.instanceMatrix.needsUpdate = true;
        this.lastHqAnimalCounts.boar = boarC;
      }
      this.animalGooseInst.count = gooseC;
      if (gooseC > 0 || this.lastHqAnimalCounts.goose > 0) {
        this.animalGooseInst.instanceMatrix.needsUpdate = true;
        this.lastHqAnimalCounts.goose = gooseC;
      }
      return;
    }

    let count = 0;

    for (let i = 0; i < animals.length && count < MAX_ANIMAL_RENDER; i++) {
      const a = animals[i];
      if (!a.active) continue;
      const ds = signedTrackDelta(a.s, originS);
      if (ds < -28 || ds > 260) continue;

      sampleRoadFrame(a.s, f);
      const bob = Math.abs(Math.sin(a.phase)) * 0.14 * a.size;
      roadFrameToLocalWorld(f, a.s, a.x, bob, originS, originX, originY, pos);
      this.setRoadBasisQuaternion(f, this._q);

      // Face left (-X) or right (+X) along crossing direction
      this._euler.set(0, a.dir > 0 ? 0 : Math.PI, Math.sin(a.phase) * 0.08);
      this._q2.setFromEuler(this._euler);
      this._q.multiply(this._q2);

      let bodyHex = 0xf1faee;
      let headHex = 0x22242e;
      let legHex = 0x22242e;
      let sx = 1.0;
      let sy = 1.0;
      let sz = 1.0;
      if (a.species === 'cow') {
        bodyHex = 0xf1faee;
        headHex = 0x1d1e2c;
        legHex = 0x1d1e2c;
        sx = 1.45;
        sy = 1.15;
        sz = 1.15;
      } else if (a.species === 'sheep') {
        bodyHex = 0xf8f9fa;
        headHex = 0x3d405b;
        legHex = 0x3d405b;
        sx = 0.96;
        sy = 0.88;
        sz = 0.95;
      } else if (a.species === 'dog') {
        bodyHex = 0xe09f3e;
        headHex = 0xc97d20;
        legHex = 0x9e5a14;
        sx = 0.9;
        sy = 0.65;
        sz = 0.68;
      } else if (a.species === 'boar') {
        bodyHex = 0x4a3728;
        headHex = 0x2f2118;
        legHex = 0x231710;
        sx = 1.1;
        sy = 0.82;
        sz = 0.92;
      } else {
        // white goose!
        bodyHex = 0xffffff;
        headHex = 0xff9f1c;
        legHex = 0xff9f1c;
        sx = 0.62;
        sy = 0.66;
        sz = 0.68;
      }

      const sc = a.size;

      // Body
      subPos.set(0, 0.72 * sy * sc, 0).applyQuaternion(this._q).add(pos);
      this._scale.set(sx * sc, sy * sc, sz * sc);
      this._m4.compose(subPos, this._q, this._scale);
      this.animalBodyInst.setMatrixAt(count, this._m4);
      this._tmpColor.setHex(bodyHex);
      this.animalBodyInst.setColorAt(count, this._tmpColor);

      // Head (in front along +X local after facing dir)
      subPos.set(0.62 * sx * sc, 0.96 * sy * sc, 0).applyQuaternion(this._q).add(pos);
      this._scale.set(sx * 0.85 * sc, sy * 0.9 * sc, sz * 0.85 * sc);
      this._m4.compose(subPos, this._q, this._scale);
      this.animalHeadInst.setMatrixAt(count, this._m4);
      this._tmpColor.setHex(headHex);
      this.animalHeadInst.setColorAt(count, this._tmpColor);

      // Legs
      this._scale.set(sx * sc, sy * sc, sz * sc);
      this._m4.compose(pos, this._q, this._scale);
      this.animalLegsInst.setMatrixAt(count, this._m4);
      this._tmpColor.setHex(legHex);
      this.animalLegsInst.setColorAt(count, this._tmpColor);

      count++;
    }

    this.animalBodyInst.count = count;
    this.animalHeadInst.count = count;
    this.animalLegsInst.count = count;
    if (count > 0 || this.lastAnimalCount > 0) {
      this.animalBodyInst.instanceMatrix.needsUpdate = true;
      this.animalHeadInst.instanceMatrix.needsUpdate = true;
      this.animalLegsInst.instanceMatrix.needsUpdate = true;
      if (this.animalBodyInst.instanceColor) this.animalBodyInst.instanceColor.needsUpdate = true;
      if (this.animalHeadInst.instanceColor) this.animalHeadInst.instanceColor.needsUpdate = true;
      if (this.animalLegsInst.instanceColor) this.animalLegsInst.instanceColor.needsUpdate = true;
      this.lastAnimalCount = count;
    }
  }

  private updateItemVisuals(
    vis: ItemVisuals,
    originS: number,
    originX: number,
    originY: number,
    timeSec: number,
    pursuitPatrols: readonly PatrolVisual[] = []
  ): void {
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
      this.setRoadBasisQuaternion(f, this._q);
      this._scale.set(1, 1, 1);
      this._m4.compose(pos, this._q, this._scale);
      this.rocketInst.setMatrixAt(rocketC++, this._m4);
    }
    this.rocketInst.count = rocketC;
    if (rocketC > 0 || this.lastRocketCount > 0) {
      this.rocketInst.instanceMatrix.needsUpdate = true;
      this.lastRocketCount = rocketC;
    }

    // 3. Overhead pixel bomber jets
    let jetC = 0;
    for (let i = 0; i < vis.jets.length && jetC < 3; i++) {
      const j = vis.jets[i];
      if (!j.active) continue;
      sampleRoadFrame(j.s, f);
      roadFrameToLocalWorld(f, j.s, j.x, j.y, originS, originX, originY, pos);
      this.setRoadBasisQuaternion(f, this._q);
      this._scale.set(1, 1, 1);
      this._m4.compose(pos, this._q, this._scale);
      this.jetInst.setMatrixAt(jetC++, this._m4);
    }
    this.jetInst.count = jetC;
    if (jetC > 0 || this.lastJetCount > 0) {
      this.jetInst.instanceMatrix.needsUpdate = true;
      this.lastJetCount = jetC;
    }

    // 4. Falling airstrike bombs + pulsing red ground warning rings
    let bombC = 0;
    for (let i = 0; i < vis.bombs.length && bombC < 16; i++) {
      const b = vis.bombs[i];
      if (!b.active) continue;
      this.placeItemOnSurface(b.s, b.x, b.y, originS, originX, originY, pos, this._q, f);
      this._scale.set(1, 1, 1);
      this._m4.compose(pos, this._q, this._scale);
      this.bombInst.setMatrixAt(bombC, this._m4);

      this.placeItemOnSurface(b.s, b.x, 0.08, originS, originX, originY, pos, this._q, f);
      const pulse = 0.72 + 0.42 * (b.fuse / Math.max(0.1, b.maxFuse)) + 0.1 * Math.sin(timeSec * 28);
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

    // 5. Item interceptors and local pursuit patrols share the police model, not their pools.
    let copC = 0;
    const itemCopCount = vis.interceptors.length;
    for (let i = 0; i < itemCopCount + pursuitPatrols.length; i++) {
      const cop = i < itemCopCount ? vis.interceptors[i] : pursuitPatrols[i - itemCopCount];
      if (!cop.active) continue;
      const ds = signedTrackDelta(cop.s, originS);
      if (ds < -35 || ds > 290) continue;
      this.placeItemOnSurface(cop.s, cop.x, 0, originS, originX, originY, pos, this._q, f);
      this._scale.set(1, 1, 1);
      this._m4.compose(pos, this._q, this._scale);
      this.interceptorInst.setMatrixAt(copC++, this._m4);
    }
    this.interceptorInst.count = copC;
    if (copC > 0 || this.lastInterceptorCount > 0) {
      this.interceptorInst.instanceMatrix.needsUpdate = true;
      this.lastInterceptorCount = copC;
    }

    // 6. Road spike traps & banana peels
    let trapC = 0;
    let bananaC = 0;
    for (let i = 0; i < vis.hazards.length; i++) {
      const h = vis.hazards[i];
      if (!h.active) continue;
      const ds = signedTrackDelta(h.s, originS);
      if (ds < -24 || ds > 260) continue;
      this.placeItemOnSurface(h.s, h.x, 0.04, originS, originX, originY, pos, this._q, f);
      this._scale.set(1, 1, 1);
      this._m4.compose(pos, this._q, this._scale);
      if (h.kind === 'trap' && trapC < 16) {
        this.trapInst.setMatrixAt(trapC++, this._m4);
      } else if (h.kind === 'banana' && bananaC < 16) {
        this.bananaInst.setMatrixAt(bananaC++, this._m4);
      }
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
    this.palmFanGusts.beginFrame();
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
      if (bikeDs < -140 || bikeDs > 320 || bikeDx > 320) {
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
          this.setRoadBasisQuaternion(f, vis.root.quaternion);
        }
        vis.updateVisuals(r, timeSec);
        if (!r.onFoot && !r.crashed && r.weapon === PALM_FAN_WEAPON_ID && r.attackSide !== 0) {
          this.palmFanGusts.show(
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
        r.onFoot && r.footFanSwing && footSwing > 0 &&
        r.footWx !== undefined && r.footWy !== undefined && r.footWs !== undefined
      ) {
        worldAbsToLocal(r.footWx, r.footWy, r.footWs, originS, originX, originY, pos);
        this._euler.set(0, r.footYaw ?? 0, 0);
        this._q.setFromEuler(this._euler);
        this.palmFanGusts.show(pos, this._q, 1 - footSwing / ON_FOOT_SWING_SEC, 0);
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
          charVis = new PlayerCharacterVisual();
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
          const stepDist = Math.hypot(
            r.footWx - anim.lastWx,
            signedTrackDelta(r.footWs, anim.lastWs)
          );
          const posSpeed = Math.min(14, stepDist / dt);
          const instSpeed = hasSyncedVel
            ? Math.min(14, Math.hypot(r.footVx!, r.footVs!))
            : posSpeed;
          // Blend synced physical speed with actual rendered foot motion so legs match ground travel 1:1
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
          charVis.setTacticalStance(
            r.stance ?? 'stand',
            Boolean(r.sliding),
            Boolean(r.rolling)
          );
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

    this.palmFanGusts.endFrame();

    // Cleanup disconnected riders
    for (const [id, vis] of this.bikeMap) {
      if (!activeIds.has(id)) {
        this.scene.remove(vis.root);
        vis.dispose();
        this.bikeMap.delete(id);
      }
    }

    // Cleanup remote walking characters that remounted or disconnected
    for (const [id, charVis] of this.remoteCharMap) {
      if (!activeFootIds.has(id)) {
        this.scene.remove(charVis.root);
        charVis.dispose();
        this.remoteCharMap.delete(id);
        this.remoteCharAnim.delete(id);
      }
    }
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

  private updateHighSpeedAndOffroadVfx(
    local: RiderRenderState,
    onFoot: OnFootState | undefined,
    originS: number,
    originX: number,
    originY: number,
    dt: number,
    timeSec: number
  ): void {
    const safeDt = Math.min(Math.max(dt, 0.001), 0.05);
    const riding = !onFoot?.active && !local.crashed;
    const absSpeed = riding ? Math.abs(local.speed) : 0;
    const speedKmh = absSpeed * 3.6;
    const nitroOn = riding && (local.nitroActive || local.turboShieldTimer > 0);
    const turboOn = riding && local.turboShieldTimer > 0;

    // 1. Drive high-speed screen-edge speedlines & radial motion intensity (>170 km/h or nitro overdrive)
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

    // 2. Supersonic twin-exhaust GLSL afterburner jet cones aligned to the local motorcycle
    const targetJet = nitroOn && this.cameraMode !== 2 ? 1.0 : 0.0;
    const jetRate = targetJet > this.nitroJetIntensity ? 22.0 : 12.0;
    this.nitroJetIntensity += (targetJet - this.nitroJetIntensity) * (1 - Math.exp(-jetRate * safeDt));

    const localVis = this.bikeMap.get(local.id);
    // Keep legacy WorldRenderer afterburner cones hidden so BikeModel.ts's sleek Mach-diamond
    // nitro plasma jet is the sole flame source (no 4m double-stacked cones!), while preserving sparks below.
    this.nitroJetGroup.visible = false;
    if (this.nitroJetIntensity > 0.02 && localVis && localVis.root.visible) {
      // Crisp incandescent orange-gold & electric-cyan spark streaks shooting out of the exhaust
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
            this._vfxTmp2
              .copy(this._vfxTmp)
              .addScaledVector(this._vfxDir, -1.25);
            this._vfxTmp2.x += rightX * side * 0.25;
            this._vfxTmp2.z += rightZ * side * 0.25;
            this._vfxTmp2.y += 0.44;
            this._v1
              .copy(this._vfxDir)
              .multiplyScalar(-(16.0 + absSpeed * 0.36));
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
    } else if (this.nitroJetGroup.visible) {
      this.nitroJetGroup.visible = false;
    }

    // 3. Off-road grass high-speed tire rooster-tail (grass blades + warm earthy dust)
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

          // Warm meadow dust puff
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

          // Crisp kicked-up grass blades / dirt clods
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

  /**
   * Prevents 3rd-person cameras (chase motorcycle & on-foot) from clipping into nearby
   * traffic vehicles (especially tall cargo truck roofs) or player-built voxel blocks.
   * Smoothly pulls forward and/or lifts the camera with fast attack and gentle release.
   */
  private resolveCameraOcclusion(
    anchorWx: number,
    anchorWy: number,
    anchorWs: number,
    desiredWx: number,
    desiredWy: number,
    desiredWs: number,
    traffic: TrafficCar[] | undefined,
    voxels: VoxelWorld | undefined,
    safeDt: number,
    outAbs: WorldAbsPos
  ): void {
    const dx = desiredWx - anchorWx;
    const dy = desiredWy - anchorWy;
    const ds = signedTrackDelta(desiredWs, anchorWs);

    let needPull = 0;
    let needLift = 0;

    // 1. Check player-built solid voxel blocks along the anchor -> desired camera ray
    if (voxels && voxels.getBlockCount() > 0) {
      const steps = 7;
      for (let i = 1; i <= steps; i++) {
        const t = 0.22 + (0.78 * i) / steps;
        const px = anchorWx + dx * t;
        const py = anchorWy + dy * t;
        const ps = wrapTrackS(anchorWs + ds * t);
        const gx = Math.floor(px);
        const gy = Math.floor(py);
        const gz = Math.floor(ps);
        const b = voxels.getBlock(gx, gy, gz);
        if (b !== null && b !== 7) {
          needPull = Math.max(needPull, 1 - Math.max(0.26, t - 0.14));
          break;
        }
        // Small side-clearance check at camera endpoint so near-plane doesn't clip wall faces
        if (i === steps) {
          const nearHit =
            (voxels.getBlock(Math.floor(px + 0.32), gy, gz) ?? 7) !== 7 ||
            (voxels.getBlock(Math.floor(px - 0.32), gy, gz) ?? 7) !== 7 ||
            (voxels.getBlock(gx, gy, Math.floor(wrapTrackS(ps + 0.32))) ?? 7) !== 7 ||
            (voxels.getBlock(gx, gy, Math.floor(wrapTrackS(ps - 0.32))) ?? 7) !== 7;
          if (nearHit) {
            needPull = Math.max(needPull, 0.24);
          }
        }
      }
    }

    // 2. Check nearby traffic vehicle bounding boxes strictly near the camera eye (outer segment t = 0.76..1.0)
    //    Uses accurate vehicle roof heights and prefers smooth lift over truck roofs with tight pull caps
    //    so passing/overtaking traffic never shoves the motorcycle out of the lower screen edge.
    if (traffic && traffic.length > 0) {
      for (let i = 0; i < traffic.length; i++) {
        const car = traffic[i];
        const carDsAnchor = signedTrackDelta(car.s, anchorWs);
        if (carDsAnchor < -16 || carDsAnchor > 10) continue;
        if ((car.y ?? 0) > 1.5) continue;

        const isTruck = car.type === 4;
        const isPolice = car.type === 3;
        const carWx = roadX(car.s) + car.x + car.bumpOffset;
        const carWy = roadY(car.s) + Math.max(0, car.y ?? 0);
        const halfW = isTruck ? 1.68 : 1.28;
        const halfLen = isTruck ? 4.55 : 2.42;
        const topH = isTruck ? 3.55 : isPolice ? 1.88 : 1.72;

        // Sample only the outer 24% of the chase boom around the camera eye (avoids false hits when overtaking)
        for (let k = 0; k < 3; k++) {
          const t = 0.76 + k * 0.12;
          const px = anchorWx + dx * t;
          const py = anchorWy + dy * t;
          const ps = wrapTrackS(anchorWs + ds * t);

          if (
            Math.abs(px - carWx) < halfW &&
            Math.abs(signedTrackDelta(ps, car.s)) < halfLen &&
            py >= carWy - 0.2 &&
            py <= carWy + topH
          ) {
            const clearLift = Math.max(0, carWy + topH + 0.34 - desiredWy);
            if (isTruck) {
              needPull = Math.max(needPull, Math.min(0.20, (1.0 - t) * 0.75 + 0.08));
              needLift = Math.max(needLift, Math.min(1.55, clearLift));
            } else {
              needPull = Math.max(needPull, Math.min(0.11, (1.0 - t) * 0.45 + 0.04));
              needLift = Math.max(needLift, Math.min(0.55, clearLift));
            }
            break;
          }
        }
      }
    }

    // Fast attack when entering occlusion (zero visible clipping frames), smooth release when clear
    const pullRate = needPull > this.camOccludePull ? 18.0 : 5.5;
    const liftRate = needLift > this.camOccludeLift ? 15.0 : 4.8;
    this.camOccludePull += (needPull - this.camOccludePull) * (1 - Math.exp(-pullRate * safeDt));
    this.camOccludeLift += (needLift - this.camOccludeLift) * (1 - Math.exp(-liftRate * safeDt));
    if (this.camOccludePull < 0.003 && needPull === 0) this.camOccludePull = 0;
    if (this.camOccludeLift < 0.005 && needLift === 0) this.camOccludeLift = 0;

    const effT = 1.0 - THREE.MathUtils.clamp(this.camOccludePull, 0, 0.72);
    const outWx = anchorWx + dx * effT;
    const outWs = wrapTrackS(anchorWs + ds * effT);
    const groundY = openWorldGroundY(outWx, outWs);
    const outWy = Math.max(groundY + 0.55, anchorWy + dy * effT + this.camOccludeLift);

    outAbs.wx = outWx;
    outAbs.wy = outWy;
    outAbs.ws = outWs;
  }

  /**
   * Smooth coherent high-speed / nitro camera micro-shake (sum of incommensurate sines instead of
   * per-frame white-noise jitter): engine-vibration feel that ramps in from ~120 km/h, stronger on nitro.
   */
  private computeRideMicroShake(speedKmh: number, boosting: boolean, timeSec: number, out: THREE.Vector3): void {
    const speedT = THREE.MathUtils.smoothstep(speedKmh, 120, 300);
    const amp = speedT * 0.016 + (boosting ? 0.026 : 0);
    if (amp <= 0.0001) {
      out.set(0, 0, 0);
      return;
    }
    const t = timeSec;
    const nx = Math.sin(t * 23.1) * 0.5 + Math.sin(t * 37.7 + 1.3) * 0.3 + Math.sin(t * 61.3 + 2.1) * 0.2;
    const ny = Math.sin(t * 27.9 + 0.7) * 0.5 + Math.sin(t * 43.1 + 2.9) * 0.3 + Math.sin(t * 71.7 + 0.4) * 0.2;
    out.set(nx * amp, ny * amp * 0.8, 0);
  }

  private updateCamera(
    local: RiderRenderState,
    originS: number,
    originX: number,
    originY: number,
    dt: number,
    onFoot?: OnFootState,
    traffic?: TrafficCar[],
    voxels?: VoxelWorld,
    timeSec = 0
  ): void {
    const safeDt = Math.min(Math.max(dt, 0.001), 0.05);
    const portraitBoost = this.camera.aspect < 0.85 ? Math.min(18, (0.85 - this.camera.aspect) * 42) : 0;

    // MODE A: On-Foot Minecraft-Style 3-Mode Camera (0: 1st-Person, 1: 3rd-Person Rear, 2: 3rd-Person Front/Selfie)
    if (onFoot?.active) {
      this.freeCamYawInit = false;
      this.nitroFovPunch = 0;
      this.lastNitroForFov = false;
      const footCamMode = onFoot.cameraMode ?? (onFoot.firstPerson ? 0 : 1);
      // Continuous speed-ramped sprint FOV (never snaps abruptly on speed threshold or hops!)
      const sprintBoost = THREE.MathUtils.smoothstep(onFoot.moveSpeed, 6.6, 9.6) * 2.4;
      const baseFootFov = footCamMode === 2 ? 65 : 70;
      const targetFov = baseFootFov + sprintBoost + portraitBoost;
      this.currentFov += (targetFov - this.currentFov) * (1 - Math.exp(-7.5 * safeDt));
      if (Math.abs(this.camera.fov - this.currentFov) > 0.04) {
        this.camera.fov = this.currentFov;
        this.camera.updateProjectionMatrix();
      }
      const camWandEnv = evaluateWandCollapseEnvelope(
        local.wandSlow ?? 0,
        local.wandCollapse ?? 0,
        local.wandCollapseElapsed,
        timeSec
      );
      const targetFootRoll =
        footCamMode === 0
          ? camWandEnv.collapseW > 0.001
            ? -0.68 * camWandEnv.headW + camWandEnv.shiverZ * 0.032
            : camWandEnv.slowEnv > 0.001
              ? camWandEnv.shiverZ * 0.022
              : 0
          : 0;
      this.currentCamRoll += (targetFootRoll - this.currentCamRoll) * (1 - Math.exp(-14.0 * safeDt));

      // Subtle vertical walk bob in 1st-person only + damped landing dip spring (rock-steady in 3rd-person!)
      if (onFoot.grounded && !this.footWasGrounded) {
        const impact = Math.max(0, -this.footLastVy);
        if (impact > 2.8) {
          this.footLandDipVel -= Math.min(1.15, (impact - 2.6) * 0.12);
        }
      }
      this.footWasGrounded = onFoot.grounded;
      this.footLastVy = onFoot.vy;

      this.footLandDipVel += (-145.0 * this.footLandDip - 23.0 * this.footLandDipVel) * safeDt;
      this.footLandDip = THREE.MathUtils.clamp(this.footLandDip + this.footLandDipVel * safeDt, -0.12, 0.03);

      if (
        footCamMode === 0 &&
        onFoot.grounded &&
        onFoot.moveSpeed > 0.45 &&
        onFoot.slideTimer <= 0 &&
        onFoot.rollTimer <= 0
      ) {
        const moveRatio = Math.min(1.0, onFoot.moveSpeed / 9.8);
        const targetBob = Math.sin(onFoot.walkPhase * 2.0) * 0.024 * moveRatio;
        this.footWalkBob += (targetBob - this.footWalkBob) * (1 - Math.exp(-14.0 * safeDt));
      } else {
        this.footWalkBob += (0 - this.footWalkBob) * (1 - Math.exp(-12.0 * safeDt));
      }

      const footSpringY = (footCamMode === 0 ? this.footWalkBob : 0) + this.footLandDip * (footCamMode === 0 ? 1.0 : 0.55);
      const fpCollapseEyeDrop =
        footCamMode === 0
          ? -1.16 * camWandEnv.pelvisW - 0.16 * camWandEnv.kneeW * (1 - camWandEnv.pelvisW) + camWandEnv.breath * 0.024 - 0.08 * camWandEnv.slowEnv
          : 0;

      const cp = Math.cos(onFoot.pitch);
      const lookX = -Math.sin(onFoot.yaw) * cp;
      const lookY = Math.sin(onFoot.pitch);
      const lookS = Math.cos(onFoot.yaw) * cp;
      const stanceEyeOffset = onFoot.eyeHeightOffset ?? 0;
      const eyeWy = onFoot.wy + 1.54 + stanceEyeOffset + footSpringY + fpCollapseEyeDrop;
      const camMinGroundClear = 0.55 + stanceEyeOffset * 0.18;
      const occPivotWy = Math.max(onFoot.wy + 0.36, eyeWy);

      if (footCamMode === 0) {
        // First-Person camera (smoothly dips & rolls during AV棒 collapse without dipping below asphalt!)
        this.camOccludePull = 0;
        this.camOccludeLift = 0;
        const safeFpWy = Math.max(onFoot.wy + 0.34, eyeWy);
        worldAbsToLocal(onFoot.wx, safeFpWy, onFoot.ws, originS, originX, originY, this._v1);
        this._v2.set(this._v1.x + lookX * 10, this._v1.y + lookY * 10, this._v1.z - lookS * 10);
      } else if (footCamMode === 1) {
        // Third-Person Rear camera with anti-clipping occlusion check
        const backDist = 4.3;
        const desiredWx = onFoot.wx - lookX * backDist;
        const desiredWs = wrapTrackS(onFoot.ws - lookS * backDist);
        const groundAtCam = openWorldGroundY(desiredWx, desiredWs);
        const desiredWy = Math.max(
          groundAtCam + camMinGroundClear,
          eyeWy - lookY * backDist + 0.65 + stanceEyeOffset * 0.12
        );
        this.resolveCameraOcclusion(
          onFoot.wx,
          occPivotWy,
          onFoot.ws,
          desiredWx,
          desiredWy,
          desiredWs,
          traffic,
          voxels,
          safeDt,
          this._camAbsOut
        );
        worldAbsToLocal(
          this._camAbsOut.wx,
          this._camAbsOut.wy,
          this._camAbsOut.ws,
          originS,
          originX,
          originY,
          this._v1
        );
        worldAbsToLocal(
          onFoot.wx + lookX * 10,
          eyeWy + lookY * 10,
          onFoot.ws + lookS * 10,
          originS,
          originX,
          originY,
          this._v2
        );
      } else {
        // Third-Person Front/Selfie camera (~3.6m in front looking back at player's face/chest)
        const frontDist = 3.6;
        const selfiePitch = Math.max(-0.55, Math.min(0.65, -onFoot.pitch * 0.55));
        const horizDist = frontDist * Math.cos(selfiePitch);
        const fwdX = -Math.sin(onFoot.yaw);
        const fwdS = Math.cos(onFoot.yaw);
        const desiredWx = onFoot.wx + fwdX * horizDist;
        const desiredWs = wrapTrackS(onFoot.ws + fwdS * horizDist);
        const groundAtCam = openWorldGroundY(desiredWx, desiredWs);
        const desiredWy = Math.max(
          groundAtCam + camMinGroundClear,
          eyeWy + 0.14 + frontDist * Math.sin(selfiePitch)
        );
        this.resolveCameraOcclusion(
          onFoot.wx,
          occPivotWy,
          onFoot.ws,
          desiredWx,
          desiredWy,
          desiredWs,
          traffic,
          voxels,
          safeDt,
          this._camAbsOut
        );
        worldAbsToLocal(
          this._camAbsOut.wx,
          this._camAbsOut.wy,
          this._camAbsOut.ws,
          originS,
          originX,
          originY,
          this._v1
        );
        const selfieLookY =
          onFoot.wy + 1.26 + stanceEyeOffset * 0.88 - 0.72 * camWandEnv.pelvisW + footSpringY * 0.5;
        worldAbsToLocal(onFoot.wx, selfieLookY, onFoot.ws, originS, originX, originY, this._v2);
      }

      if (this.shakeTime > 0) {
        this.shakeTime -= dt;
        const mag = this.shakeIntensity * Math.max(0, this.shakeTime / 0.24);
        this._v1.x += (Math.random() - 0.5) * mag * 0.6;
        this._v1.y += (Math.random() - 0.5) * mag * 0.6;
      }

      this.camera.position.copy(this._v1);
      this.camera.lookAt(this._v2);
      if (Math.abs(this.currentCamRoll) > 0.0005) {
        this.camera.rotateZ(this.currentCamRoll);
      }
      return;
    }

    // Reset on-foot spring state cleanly when mounted on motorcycle
    this.footWasGrounded = true;
    this.footLastVy = 0;
    this.footLandDip = 0;
    this.footLandDipVel = 0;
    this.footWalkBob = 0;

    // Dynamic speed-responsive FOV: 68° idle -> 72° @ 180 km/h -> +10°~13° overdrive widening above 180 km/h & nitro/turbo
    const absSpeed = Math.abs(local.speed);
    const speedKmh = absSpeed * 3.6;
    const cruiseNorm = Math.min(1, speedKmh / 180);
    const cruiseFov = cruiseNorm * (1.2 - 0.2 * cruiseNorm) * 4.0;
    const highSpeedSurge = THREE.MathUtils.smoothstep(speedKmh, 175, 290) * 6.8;
    const overdriveBonus =
      local.nitroActive && local.turboShieldTimer > 0
        ? 6.2
        : local.turboShieldTimer > 0
          ? 5.2
          : local.nitroActive
            ? 4.6
            : 0;
    const dynamicFovAdd = Math.min(13.0, highSpeedSurge + overdriveBonus);
    const hoodOffset = this.cameraMode === 2 ? 3.0 : 0;
    const bikeTargetFov = 68 + hoodOffset + cruiseFov + dynamicFovAdd + portraitBoost;
    this.currentFov += (bikeTargetFov - this.currentFov) * (1 - Math.exp(-6.8 * safeDt));
    // Punchy nitro ignition FOV kick that settles smoothly (layered on top of the speed-ramped FOV)
    const nitroNow = Boolean(local.nitroActive);
    if (nitroNow && !this.lastNitroForFov) {
      this.nitroFovPunch = 3.2;
    }
    this.lastNitroForFov = nitroNow;
    this.nitroFovPunch *= Math.exp(-3.4 * safeDt);
    const effBikeFov = this.currentFov + this.nitroFovPunch;
    if (Math.abs(this.camera.fov - effBikeFov) > 0.04) {
      this.camera.fov = effBikeFov;
      this.camera.updateProjectionMatrix();
    }

    const speedBankScale = THREE.MathUtils.smoothstep(absSpeed, 6, 38);
    const targetRoll = THREE.MathUtils.clamp(
      -THREE.MathUtils.clamp(local.lean, -1, 1) *
        MAX_CAM_ROLL_RAD *
        speedBankScale *
        (this.cameraMode === 2 ? 1.0 : 0.92),
      -MAX_CAM_ROLL_RAD,
      MAX_CAM_ROLL_RAD
    );
    this.currentCamRoll += (targetRoll - this.currentCamRoll) * (1 - Math.exp(-9.0 * safeDt));

    // Helper for subtle tactile off-road grass rumble at speed
    const applyOffroadRumble = (bikeWx: number, bikeWs: number, grounded: boolean) => {
      if (!grounded || local.crashed || absSpeed < 14) return;
      const distRoad = Math.abs(bikeWx - roadX(bikeWs));
      if (distRoad > ROAD_HALF_WIDTH + CURB_WIDTH + 0.35) {
        const rumble = THREE.MathUtils.clamp((absSpeed - 14) / 45, 0.15, 1.0) * 0.045;
        this._v1.y += (Math.sin(timeSec * 39.0) * 0.65 + Math.cos(timeSec * 67.0) * 0.35) * rumble;
        this._v1.x += Math.sin(timeSec * 29.0) * rumble * 0.55;
      }
    };

    // MODE B: Open-World 360° Free-Roam Motorcycle Camera
    if (local.freeRoam && local.worldX !== undefined && local.worldY !== undefined && local.worldS !== undefined) {
      const heading = local.heading ?? 0;
      if (!this.freeCamYawInit) {
        this.freeCamYaw = heading;
        this.freeCamYawInit = true;
      } else {
        let diff = (heading - this.freeCamYaw) % (Math.PI * 2);
        if (diff > Math.PI) diff -= Math.PI * 2;
        if (diff < -Math.PI) diff += Math.PI * 2;
        this.freeCamYaw += diff * Math.min(1, dt * 6.5);
      }

      const camYaw = this.cameraMode === 2 ? heading : this.freeCamYaw;
      const fwdX = -Math.sin(camYaw);
      const fwdS = Math.cos(camYaw);

      const backDist = this.cameraMode === 2 ? -0.3 : this.cameraMode === 1 ? 4.2 : 5.6;
      const camH = this.cameraMode === 2 ? 1.48 : this.cameraMode === 1 ? 1.75 : 2.6;
      const desiredWx = local.worldX - fwdX * backDist;
      const desiredWs = wrapTrackS(local.worldS - fwdS * backDist);
      const desiredWy = Math.max(openWorldGroundY(desiredWx, desiredWs) + 0.9, local.worldY + camH);

      if (this.cameraMode === 2) {
        this.camOccludePull = 0;
        this.camOccludeLift = 0;
        worldAbsToLocal(desiredWx, desiredWy, desiredWs, originS, originX, originY, this._v1);
      } else {
        this.resolveCameraOcclusion(
          local.worldX,
          local.worldY + 1.25,
          local.worldS,
          desiredWx,
          desiredWy,
          desiredWs,
          traffic,
          voxels,
          safeDt,
          this._camAbsOut
        );
        worldAbsToLocal(
          this._camAbsOut.wx,
          this._camAbsOut.wy,
          this._camAbsOut.ws,
          originS,
          originX,
          originY,
          this._v1
        );
      }

      const freeLiftRatio = Math.min(1, this.camOccludeLift / 1.45);
      const freeLookDist = THREE.MathUtils.lerp(14.0, 8.2, freeLiftRatio * 0.75);
      const freeLookLift = THREE.MathUtils.lerp(1.15, 0.72, freeLiftRatio * 0.65);
      const lookWx = local.worldX + fwdX * freeLookDist;
      const lookWs = local.worldS + fwdS * freeLookDist;
      const lookWy = Math.max(local.worldY + freeLookLift, openWorldGroundY(lookWx, lookWs) + 0.75);
      worldAbsToLocal(lookWx, lookWy, lookWs, originS, originX, originY, this._v2);

      applyOffroadRumble(local.worldX, local.worldS, true);

      if (this.shakeTime > 0) {
        this.shakeTime -= dt;
        const mag = this.shakeIntensity * Math.max(0, this.shakeTime / 0.24);
        this._v1.x += (Math.random() - 0.5) * mag;
        this._v1.y += (Math.random() - 0.5) * mag * 0.8;
      } else {
        this.computeRideMicroShake(speedKmh, local.nitroActive || local.turboShieldTimer > 0, timeSec, this._camShake);
        this._v1.x += this._camShake.x;
        this._v1.y += this._camShake.y;
      }

      this.camera.position.copy(this._v1);
      this.camera.lookAt(this._v2);
      this.camera.rotateZ(this.currentCamRoll);
      return;
    }

    // MODE C: Classic Highway Arcade Camera
    this.freeCamYawInit = false;

    let backDist = 5.4;
    let camHeight = 2.45;
    let lookAhead = 15.0;
    let lookHeight = 1.15;

    if (this.cameraMode === 1) {
      backDist = 4.0;
      camHeight = 1.65;
      lookAhead = 18.0;
      lookHeight = 1.0;
    } else if (this.cameraMode === 2) {
      backDist = -0.35;
      camHeight = 1.48 + local.y;
      lookAhead = 22.0;
      lookHeight = 1.1 + local.y * 0.5;
    }

    const camS = local.s - backDist;
    sampleRoadFrame(camS, this._fCam);
    const camLat = local.x * (this.cameraMode === 2 ? 1.0 : 0.84);
    const desiredCamY = camHeight + (this.cameraMode === 2 ? 0 : local.y * 0.35);

    if (this.cameraMode === 2) {
      this.camOccludePull = 0;
      this.camOccludeLift = 0;
      roadFrameToLocalWorld(
        this._fCam,
        camS,
        camLat,
        desiredCamY,
        originS,
        originX,
        originY,
        this._v1
      );
    } else {
      roadToWorldAbs(local.s, local.x, local.y + 1.25, this._camBikeAbs);
      const desiredWx = this._fCam.x + this._fCam.rx * camLat + this._fCam.ux * desiredCamY;
      const desiredWy = this._fCam.y + this._fCam.ry * camLat + this._fCam.uy * desiredCamY;
      const desiredWs = wrapTrackS(camS - this._fCam.rz * camLat - this._fCam.uz * desiredCamY);
      this.resolveCameraOcclusion(
        this._camBikeAbs.wx,
        this._camBikeAbs.wy,
        this._camBikeAbs.ws,
        desiredWx,
        desiredWy,
        desiredWs,
        traffic,
        voxels,
        safeDt,
        this._camAbsOut
      );
      worldAbsToLocal(
        this._camAbsOut.wx,
        this._camAbsOut.wy,
        this._camAbsOut.ws,
        originS,
        originX,
        originY,
        this._v1
      );
    }

    applyOffroadRumble(roadX(local.s) + local.x, local.s, local.y <= 0.18);

    // Camera shake on impact / nitro roar / 210+ km/h rush
    if (this.shakeTime > 0) {
      this.shakeTime -= dt;
      const mag = this.shakeIntensity * Math.max(0, this.shakeTime / 0.24);
      this._v1.x += (Math.random() - 0.5) * mag;
      this._v1.y += (Math.random() - 0.5) * mag * 0.8;
    } else {
      this.computeRideMicroShake(speedKmh, local.nitroActive || local.turboShieldTimer > 0, timeSec, this._camShake);
      this._v1.x += this._camShake.x;
      this._v1.y += this._camShake.y;
    }

    // Gently pitch down / pull look target closer when lifted over a truck roof so bike & rider stay centered in view
    const liftRatio = this.cameraMode === 2 ? 0 : Math.min(1, this.camOccludeLift / 1.45);
    const effLookAhead = THREE.MathUtils.lerp(lookAhead, 8.2, liftRatio * 0.75);
    const effLookHeight = THREE.MathUtils.lerp(lookHeight, 0.65, liftRatio * 0.65);
    const targetS = local.s + effLookAhead;
    roadToLocalWorld(targetS, local.x * 0.68, effLookHeight, originS, originX, originY, this._v2);

    this.camera.position.copy(this._v1);
    this.camera.lookAt(this._v2);
    this.camera.rotateZ(this.currentCamRoll);
  }
}
