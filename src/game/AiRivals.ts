import { deliveryName, getLang, type Lang } from '../i18n';
import { ARCADE_CITY_CONFIG } from './ArcadeCityLandmark';
import {
  LANE_CENTERS,
  MAX_LATERAL,
  ROAD_HALF_WIDTH,
  RoadFrame,
  WorldAbsPos,
  openWorldGroundY,
  roadForwardYaw,
  roadToWorldAbs,
  roadX,
  roadY,
  sampleRoadFrame,
  signedTrackDelta,
  wrapTrackS,
} from './RoadMath';
import { AVATAR_COUNT } from './PixelAvatars';
import {
  BotPersonality,
  RiderRenderState,
  TrafficCar,
  WAND_COLLAPSE_DURATION,
  WAND_SLOW_DURATION,
  WAND_SLOW_SPEED_MULT,
  WAND_STACK_THRESHOLD,
  WAND_STACK_WINDOW,
  WEAPONS,
  type WandHitResult,
  WeaponType,
} from './types';
import {
  BLOCK_SPEC_BY_ID,
  BlockType,
  VoxelVehicleImpact,
  VoxelWorld,
  groundPlaceGy,
  wrapGridZ,
} from './VoxelWorld';

export interface CrateHint {
  s: number;
  x: number;
}

export type BotAiMode = 'racing' | 'free-roam' | 'on-foot';

export interface AiOpenWorldContext {
  voxels?: VoxelWorld;
  onBotPlaceBlock?: (
    botId: string,
    botName: string,
    gx: number,
    gy: number,
    gz: number,
    block: BlockType
  ) => void;
  onBotBreakBlock?: (
    botId: string,
    botName: string,
    gx: number,
    gy: number,
    gz: number
  ) => void;
  onBotActionQuip?: (
    botId: string,
    botName: string,
    personality: BotPersonality,
    textZh: string,
    textEn: string
  ) => void;
}

export interface BotSummary {
  id: string;
  name: string;
  personality: BotPersonality;
  aiMode: BotAiMode;
  freeRoam: boolean;
  onFoot: boolean;
  blocksBuilt: number;
  wx: number;
  ws: number;
}

interface BotProfile {
  id: string;
  name: string;
  personality: BotPersonality;
  colorIdx: number;
  avatarIdx: number;
  weapon: WeaponType;
  baseOffsetS: number;
  prefLane: number;
  waveFreq: number;
  wavePhase: number;
  aggression: number;
  deliveryRole?: 'meituan' | 'eleme' | null;
}

interface BlueprintBlockOffset {
  dx: number;
  dy: number;
  dz: number;
  block: BlockType;
}

interface PlannedBlock {
  gx: number;
  gy: number;
  gz: number;
  block: BlockType;
}

interface PlacedBlockRef {
  gx: number;
  gy: number;
  gz: number;
}

interface GlobalPlacedBlockRef {
  botId: string;
  gx: number;
  gy: number;
  gz: number;
}

type RoamSubMode = 'to-site' | 'flee' | 'chase' | 'return-road';
type FootSubMode = 'building' | 'roaming' | 'returning-to-bike';

interface BotAgent {
  profile: BotProfile;
  state: RiderRenderState;
  active: boolean;
  targetX: number;
  attackTimer: number;
  attackCooldown: number;
  didHitThisSwing: boolean;
  duelTimer: number;
  duelSide: -1 | 1;
  laneTimer: number;
  rageTimer: number;
  enragedKoCount: number;
  voxelHitCooldown: number;
  wandSlowTimer: number;
  wandCollapseTimer: number;
  wandCollapseElapsed: number;
  wandHitStacks: number;
  wandStackDecayTimer: number;
  // Open-world & personality state machine
  aiMode: BotAiMode;
  roamSubMode: RoamSubMode;
  footSubMode: FootSubMode;
  modeCooldown: number;
  roamTimer: number;
  roamTargetWx: number;
  roamTargetWs: number;
  footTimer: number;
  footMaxDuration: number;
  buildTimer: number;
  buildQueue: PlannedBlock[];
  buildQueueIdx: number;
  buildAnchorWx: number;
  buildAnchorWs: number;
  buildFinishedPause: number;
  blocksBuilt: number;
  placedBlocks: PlacedBlockRef[];
  provokedTimer: number;
  spookedTimer: number;
  footWalkTargetWx: number;
  footWalkTargetWs: number;
  footWanderTimer: number;
  footBreakCooldown: number;
  quipCooldown: number;
  manualBuildLockTimer: number;
}

// 3 pack bots (yield as real players join) + 2 permanent Chinese delivery riders (always cruising!)
// Personalities distributed so all 4 ('violent', 'timid', 'builder', 'kind') are ALWAYS present!
const BOT_PROFILES: readonly BotProfile[] = [
  {
    id: 'bot-viper',
    name: 'BOT_VIPER',
    personality: 'violent',
    colorIdx: 0,
    avatarIdx: 1,
    weapon: 1,
    baseOffsetS: 8,
    prefLane: 1,
    waveFreq: 0.34,
    wavePhase: 0.0,
    aggression: 0.92,
    deliveryRole: null,
  },
  {
    id: 'bot-axel',
    name: 'BOT_AXEL',
    personality: 'timid',
    colorIdx: 4,
    avatarIdx: 8 % AVATAR_COUNT,
    weapon: 0,
    baseOffsetS: -5,
    prefLane: 0,
    waveFreq: 0.31,
    wavePhase: 4.3,
    aggression: 0.15,
    deliveryRole: null,
  },
  {
    id: 'bot-spike',
    name: 'BOT_SPIKE',
    personality: 'builder',
    colorIdx: 2,
    avatarIdx: 4,
    weapon: 2,
    baseOffsetS: 20,
    prefLane: 2,
    waveFreq: 0.27,
    wavePhase: 2.1,
    aggression: 0.38,
    deliveryRole: null,
  },
  {
    id: 'bot-meituan',
    name: '美团·小哥',
    personality: 'kind',
    colorIdx: 3,
    avatarIdx: 0,
    weapon: 0,
    baseOffsetS: 34,
    prefLane: 3,
    waveFreq: 0.22,
    wavePhase: 1.2,
    aggression: 0.18,
    deliveryRole: 'meituan',
  },
  {
    id: 'bot-eleme',
    name: '饿了么·骑士',
    personality: 'builder',
    colorIdx: 5,
    avatarIdx: 2,
    weapon: 0,
    baseOffsetS: -26,
    prefLane: 0,
    waveFreq: 0.25,
    wavePhase: 3.7,
    aggression: 0.22,
    deliveryRole: 'eleme',
  },
] as const;

const REGULAR_BOT_COUNT = 3;
const NORMAL_BOT_MAX_HP = 70;
const DELIVERY_BOT_MAX_HP = 75;
const DELIVERY_RAGE_DURATION = 11.0;
const BOT_MAX_HELD_ITEMS = 2;

const WHEEL_RADIUS = 0.35;
const BOT_CRASH_DURATION = 2.1;

// Open-world building guardrails & performance caps
const HIGHWAY_BLOCK_CLEARANCE = 14.5;
const HIGHWAY_PARK_CLEARANCE = 16.0;
const MAX_BLOCKS_PER_BOT = 24;
const MAX_TOTAL_BOT_BLOCKS = 250;
const ROADSIDE_LANDMARK_STOPS = [420, 900, 1620, 2100] as const;

// Curated multi-block voxel blueprints per personality (ordered bottom-up!)
const BLUEPRINT_KIND_PAVILION: readonly BlueprintBlockOffset[] = [
  // Floor & corner pillars
  { dx: -1, dy: 0, dz: -1, block: 5 },
  { dx: 1, dy: 0, dz: -1, block: 5 },
  { dx: -1, dy: 0, dz: 1, block: 5 },
  { dx: 1, dy: 0, dz: 1, block: 5 },
  { dx: 0, dy: 0, dz: -1, block: 3 },
  { dx: -1, dy: 0, dz: 0, block: 3 },
  { dx: 1, dy: 0, dz: 0, block: 3 },
  // Second tier pillars & glass windows
  { dx: -1, dy: 1, dz: -1, block: 5 },
  { dx: 1, dy: 1, dz: -1, block: 5 },
  { dx: -1, dy: 1, dz: 1, block: 5 },
  { dx: 1, dy: 1, dz: 1, block: 5 },
  { dx: 0, dy: 1, dz: -1, block: 7 },
  { dx: -1, dy: 1, dz: 0, block: 7 },
  // Leaf canopy roof + glowing lantern crown
  { dx: -1, dy: 2, dz: 0, block: 6 },
  { dx: 1, dy: 2, dz: 0, block: 6 },
  { dx: 0, dy: 2, dz: -1, block: 6 },
  { dx: 0, dy: 2, dz: 1, block: 6 },
  { dx: 0, dy: 2, dz: 0, block: 6 },
  { dx: 0, dy: 3, dz: 0, block: 8 },
];

const BLUEPRINT_KIND_LANTERN_ARCH: readonly BlueprintBlockOffset[] = [
  { dx: -2, dy: 0, dz: 0, block: 5 },
  { dx: 2, dy: 0, dz: 0, block: 5 },
  { dx: -2, dy: 0, dz: 1, block: 6 },
  { dx: 2, dy: 0, dz: 1, block: 6 },
  { dx: -2, dy: 1, dz: 0, block: 5 },
  { dx: 2, dy: 1, dz: 0, block: 5 },
  { dx: -1, dy: 1, dz: 0, block: 7 },
  { dx: 1, dy: 1, dz: 0, block: 7 },
  { dx: -2, dy: 2, dz: 0, block: 3 },
  { dx: -1, dy: 2, dz: 0, block: 3 },
  { dx: 0, dy: 2, dz: 0, block: 3 },
  { dx: 1, dy: 2, dz: 0, block: 3 },
  { dx: 2, dy: 2, dz: 0, block: 3 },
  { dx: -1, dy: 3, dz: 0, block: 8 },
  { dx: 1, dy: 3, dz: 0, block: 8 },
  { dx: 0, dy: 3, dz: 0, block: 6 },
];

const BLUEPRINT_BUILDER_WATCHTOWER: readonly BlueprintBlockOffset[] = [
  // Cobblestone foundation (doorway open at dx:0, dz:1)
  { dx: -1, dy: 0, dz: -1, block: 2 },
  { dx: 0, dy: 0, dz: -1, block: 2 },
  { dx: 1, dy: 0, dz: -1, block: 2 },
  { dx: -1, dy: 0, dz: 0, block: 2 },
  { dx: 1, dy: 0, dz: 0, block: 2 },
  { dx: -1, dy: 0, dz: 1, block: 2 },
  { dx: 1, dy: 0, dz: 1, block: 2 },
  // Brick walls & glass lookout slits
  { dx: -1, dy: 1, dz: -1, block: 4 },
  { dx: 1, dy: 1, dz: -1, block: 4 },
  { dx: -1, dy: 1, dz: 1, block: 4 },
  { dx: 1, dy: 1, dz: 1, block: 4 },
  { dx: 0, dy: 1, dz: -1, block: 7 },
  { dx: -1, dy: 1, dz: 0, block: 7 },
  { dx: 1, dy: 1, dz: 0, block: 7 },
  // Wooden lookout parapet + beacon lamp
  { dx: -1, dy: 2, dz: -1, block: 3 },
  { dx: 1, dy: 2, dz: -1, block: 3 },
  { dx: -1, dy: 2, dz: 1, block: 3 },
  { dx: 1, dy: 2, dz: 1, block: 3 },
  { dx: 0, dy: 2, dz: 0, block: 3 },
  { dx: 0, dy: 3, dz: 0, block: 8 },
];

const BLUEPRINT_BUILDER_BRICK_GATE: readonly BlueprintBlockOffset[] = [
  { dx: -2, dy: 0, dz: 0, block: 2 },
  { dx: -2, dy: 0, dz: 1, block: 2 },
  { dx: 2, dy: 0, dz: 0, block: 2 },
  { dx: 2, dy: 0, dz: 1, block: 2 },
  { dx: -2, dy: 1, dz: 0, block: 4 },
  { dx: -2, dy: 1, dz: 1, block: 4 },
  { dx: 2, dy: 1, dz: 0, block: 4 },
  { dx: 2, dy: 1, dz: 1, block: 4 },
  { dx: -2, dy: 2, dz: 0, block: 4 },
  { dx: -1, dy: 2, dz: 0, block: 4 },
  { dx: 0, dy: 2, dz: 0, block: 4 },
  { dx: 1, dy: 2, dz: 0, block: 4 },
  { dx: 2, dy: 2, dz: 0, block: 4 },
  { dx: -1, dy: 2, dz: 1, block: 3 },
  { dx: 0, dy: 2, dz: 1, block: 3 },
  { dx: 1, dy: 2, dz: 1, block: 3 },
  { dx: -2, dy: 3, dz: 0, block: 8 },
  { dx: 2, dy: 3, dz: 0, block: 8 },
];

const BLUEPRINT_TIMID_BUNKER: readonly BlueprintBlockOffset[] = [
  // U-shaped protective bunker around hiding spot
  { dx: -1, dy: 0, dz: -1, block: 2 },
  { dx: 0, dy: 0, dz: -1, block: 2 },
  { dx: 1, dy: 0, dz: -1, block: 2 },
  { dx: -1, dy: 0, dz: 0, block: 2 },
  { dx: 1, dy: 0, dz: 0, block: 2 },
  { dx: -1, dy: 0, dz: 1, block: 2 },
  { dx: 1, dy: 0, dz: 1, block: 2 },
  { dx: -1, dy: 1, dz: -1, block: 3 },
  { dx: 0, dy: 1, dz: -1, block: 3 },
  { dx: 1, dy: 1, dz: -1, block: 3 },
  { dx: -1, dy: 1, dz: 0, block: 3 },
  { dx: 1, dy: 1, dz: 0, block: 3 },
  { dx: -1, dy: 2, dz: -1, block: 6 },
  { dx: 1, dy: 2, dz: -1, block: 6 },
];

const BLUEPRINT_VIOLENT_BARRICADE: readonly BlueprintBlockOffset[] = [
  { dx: -2, dy: 0, dz: 0, block: 2 },
  { dx: -1, dy: 0, dz: 0, block: 2 },
  { dx: 0, dy: 0, dz: 0, block: 2 },
  { dx: 1, dy: 0, dz: 0, block: 2 },
  { dx: 2, dy: 0, dz: 0, block: 2 },
  { dx: -2, dy: 1, dz: 0, block: 4 },
  { dx: -1, dy: 1, dz: 0, block: 2 },
  { dx: 0, dy: 1, dz: 0, block: 4 },
  { dx: 1, dy: 1, dz: 0, block: 2 },
  { dx: 2, dy: 1, dz: 0, block: 4 },
  { dx: -2, dy: 2, dz: 0, block: 4 },
  { dx: 2, dy: 2, dz: 0, block: 4 },
  { dx: 0, dy: 2, dz: 0, block: 8 },
];

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function shortestAngleDelta(target: number, current: number): number {
  let d = (target - current) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  else if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function isSafeBuildCell(gx: number, gz: number): boolean {
  const cx = gx + 0.5;
  const cs = wrapTrackS(gz + 0.5);
  // HARD GUARDRAIL: never place blocks on the highway asphalt or shoulder!
  if (Math.abs(cx - roadX(cs)) < HIGHWAY_BLOCK_CLEARANCE) return false;
  // Keep clear of Victoria Arcade landmark footprint
  const acDx = Math.abs(cx - ARCADE_CITY_CONFIG.worldX);
  const acDs = Math.abs(signedTrackDelta(cs, ARCADE_CITY_CONFIG.worldS));
  if (
    acDx < ARCADE_CITY_CONFIG.colliderHalfW + 8.5 &&
    acDs < ARCADE_CITY_CONFIG.colliderHalfD + 8.5
  ) {
    return false;
  }
  // Keep clear of roadside gas stations & diners
  for (let i = 0; i < ROADSIDE_LANDMARK_STOPS.length; i++) {
    const stopS = ROADSIDE_LANDMARK_STOPS[i];
    if (
      Math.abs(signedTrackDelta(cs, stopS)) < 24 &&
      Math.abs(cx - roadX(cs)) < 34
    ) {
      return false;
    }
  }
  return true;
}

function isSafeParkingSpot(wx: number, ws: number): boolean {
  const wws = wrapTrackS(ws);
  const absLat = Math.abs(wx - roadX(wws));
  if (absLat < HIGHWAY_PARK_CLEARANCE || absLat > 42.0) return false;
  const acDx = Math.abs(wx - ARCADE_CITY_CONFIG.worldX);
  const acDs = Math.abs(signedTrackDelta(wws, ARCADE_CITY_CONFIG.worldS));
  if (
    acDx < ARCADE_CITY_CONFIG.colliderHalfW + 10.5 &&
    acDs < ARCADE_CITY_CONFIG.colliderHalfD + 10.5
  ) {
    return false;
  }
  for (let i = 0; i < ROADSIDE_LANDMARK_STOPS.length; i++) {
    const stopS = ROADSIDE_LANDMARK_STOPS[i];
    if (
      Math.abs(signedTrackDelta(wws, stopS)) < 26 &&
      Math.abs(wx - roadX(wws)) < 35
    ) {
      return false;
    }
  }
  return true;
}

function getBlueprintForPersonality(
  personality: BotPersonality,
  variantSeed: number
): readonly BlueprintBlockOffset[] {
  const alt = (Math.floor(Math.abs(variantSeed)) & 1) === 1;
  switch (personality) {
    case 'kind':
      return alt ? BLUEPRINT_KIND_LANTERN_ARCH : BLUEPRINT_KIND_PAVILION;
    case 'builder':
      return alt ? BLUEPRINT_BUILDER_BRICK_GATE : BLUEPRINT_BUILDER_WATCHTOWER;
    case 'timid':
      return BLUEPRINT_TIMID_BUNKER;
    case 'violent':
      return BLUEPRINT_VIOLENT_BARRICADE;
  }
}

export class AiRivals {
  private readonly bots: BotAgent[] = [];
  private readonly activeList: RiderRenderState[] = [];
  private readonly globalBotBlocks: GlobalPlacedBlockRef[] = [];
  private readonly _frame: RoadFrame = {
    x: 0,
    y: 0,
    z: 0,
    tx: 0,
    ty: 0,
    tz: -1,
    rx: 1,
    ry: 0,
    rz: 0,
    ux: 0,
    uy: 1,
    uz: 0,
    curvature: 0,
    tangentLen: 1,
    bank: 0,
  };
  private readonly _absTmp: WorldAbsPos = { wx: 0, wy: 0, ws: 0 };
  private readonly _playerAbs: WorldAbsPos = { wx: 0, wy: 0, ws: 0 };
  private time = 0;
  private lastLang: Lang = getLang();
  private onDeliveryEnrageCb:
    | ((riderName: string, role: 'meituan' | 'eleme') => void)
    | null = null;
  private lastVoxels: VoxelWorld | undefined = undefined;
  private lastOpenWorldCtx: AiOpenWorldContext | undefined = undefined;
  private lastLocalS = 20;

  constructor() {
    for (let i = 0; i < BOT_PROFILES.length; i++) {
      const p = BOT_PROFILES[i];
      const maxHp = p.deliveryRole ? DELIVERY_BOT_MAX_HP : NORMAL_BOT_MAX_HP;
      const initialModeCooldown =
        p.personality === 'builder'
          ? 5.0 + i * 1.4
          : p.personality === 'kind'
            ? 8.5 + i * 1.2
            : p.personality === 'timid'
              ? 10.5
              : 11.5;
      this.bots.push({
        profile: p,
        active: false,
        targetX: LANE_CENTERS[p.prefLane],
        attackTimer: 0,
        attackCooldown: 1.6 + i * 0.5,
        didHitThisSwing: false,
        duelTimer: 0,
        duelSide: i % 2 === 0 ? -1 : 1,
        laneTimer: 0.3 + i * 0.2,
        rageTimer: 0,
        enragedKoCount: 0,
        voxelHitCooldown: 0,
        wandSlowTimer: 0,
        wandCollapseTimer: 0,
        wandCollapseElapsed: 0,
        wandHitStacks: 0,
        wandStackDecayTimer: 0,
        aiMode: 'racing',
        roamSubMode: 'to-site',
        footSubMode: 'building',
        modeCooldown: initialModeCooldown,
        roamTimer: 0,
        roamTargetWx: 0,
        roamTargetWs: 0,
        footTimer: 0,
        footMaxDuration: 18,
        buildTimer: 0.8,
        buildQueue: [],
        buildQueueIdx: 0,
        buildAnchorWx: 0,
        buildAnchorWs: 0,
        buildFinishedPause: 0,
        blocksBuilt: 0,
        placedBlocks: [],
        provokedTimer: 0,
        spookedTimer: 0,
        footWalkTargetWx: 0,
        footWalkTargetWs: 0,
        footWanderTimer: 0,
        footBreakCooldown: 0,
        quipCooldown: 2.0 + i * 1.5,
        manualBuildLockTimer: 0,
        state: {
          id: p.id,
          name: p.deliveryRole ? deliveryName(p.deliveryRole) : p.name,
          isLocal: false,
          isBot: true,
          personality: p.personality,
          colorIdx: p.colorIdx,
          avatarIdx: ((p.avatarIdx % AVATAR_COUNT) + AVATAR_COUNT) % AVATAR_COUNT,
          s: 20 + p.baseOffsetS,
          x: LANE_CENTERS[p.prefLane],
          y: 0,
          speed: p.deliveryRole ? 37 : 18,
          vx: 0,
          lean: 0,
          hp: maxHp,
          nitro: 50,
          weapon: p.weapon,
          attackSide: 0,
          attackPhase: 0,
          nitroActive: false,
          wheelie: 0,
          crashed: false,
          crashTimer: 0,
          braking: false,
          invulnTimer: 1.0,
          wheelAngle: 0,
          kos: 0,
          heldItem: null,
          heldItems: [],
          wheelieCharge: 0,
          magnetTimer: 0,
          turboShieldTimer: 0,
          spinOutTimer: 0,
          incomingLockName: null,
          deliveryRole: p.deliveryRole ?? null,
          enraged: false,
          enragedTargetId: null,
          freeRoam: false,
          heading: 0,
          onFoot: false,
          worldX: undefined,
          worldY: undefined,
          worldS: undefined,
          worldVx: 0,
          worldVy: 0,
          worldVs: 0,
          footWx: undefined,
          footWy: undefined,
          footWs: undefined,
          footVx: 0,
          footVy: 0,
          footVs: 0,
          footGrounded: true,
          footYaw: 0,
          footWalkPhase: 0,
          footBlock: 3,
          footSwing: 0,
          wandSlow: 0,
          wandCollapse: 0,
          wandCollapseElapsed: 0,
          wandHitStacks: 0,
        },
      });
    }
  }

  setOnDeliveryEnrage(cb: (riderName: string, role: 'meituan' | 'eleme') => void): void {
    this.onDeliveryEnrageCb = cb;
  }

  isAnyDeliveryEnraged(): string | null {
    for (let i = 0; i < this.bots.length; i++) {
      const b = this.bots[i];
      if (b.active && b.profile.deliveryRole && b.state.enraged) {
        return b.state.name;
      }
    }
    return null;
  }

  triggerDeliveryRage(botId: string): boolean {
    for (let i = 0; i < this.bots.length; i++) {
      const bot = this.bots[i];
      if (bot.state.id !== botId || !bot.profile.deliveryRole) continue;
      const wasEnraged = Boolean(bot.state.enraged);
      bot.state.enraged = true;
      bot.state.enragedTargetId = 'local';
      bot.rageTimer = DELIVERY_RAGE_DURATION;
      if (!wasEnraged) {
        bot.enragedKoCount = 0;
        this.onDeliveryEnrageCb?.(bot.state.name, bot.profile.deliveryRole);
      }
      return true;
    }
    return false;
  }

  /**
   * Returns a live diagnostic snapshot of every active bot (or all bots before first tick),
   * including personality, AI mode, open-world coordinates, and block count built.
   */
  getBotSummary(): BotSummary[] {
    const anyActive = this.bots.some((b) => b.active);
    const out: BotSummary[] = [];
    for (let i = 0; i < this.bots.length; i++) {
      const b = this.bots[i];
      if (anyActive && !b.active) continue;
      const pos = this.getBotWorldPos(b);
      out.push({
        id: b.state.id,
        name: b.state.name,
        personality: b.profile.personality,
        aiMode: b.aiMode,
        freeRoam: Boolean(b.state.freeRoam),
        onFoot: Boolean(b.state.onFoot),
        blocksBuilt: b.blocksBuilt,
        wx: Number(pos.wx.toFixed(2)),
        ws: Number(wrapTrackS(pos.ws).toFixed(2)),
      });
    }
    return out;
  }

  /**
   * Immediately brings 1-2 AI bots into the nearby off-road open world beside the player:
   * - Bot 1 (preferring 'builder' or 'kind') parks its bike cleanly, dismounts on-foot,
   *   and immediately begins constructing a real multi-block voxel structure right nearby!
   * - Bot 2 smoothly rides off-road toward an adjacent meadow site to park & build!
   */
  forceBotBuildNearPlayer(
    playerWx: number,
    playerWs: number,
    voxels?: VoxelWorld
  ): BotSummary[] {
    const activeVoxels = voxels ?? this.lastVoxels ?? this.lastOpenWorldCtx?.voxels;
    if (voxels) this.lastVoxels = voxels;
    const pWs = wrapTrackS(playerWs);
    const playerLat = playerWx - roadX(pWs);
    const prefSide: -1 | 1 =
      Math.abs(playerLat) >= 8 ? (playerLat >= 0 ? 1 : -1) : 1;

    // Prioritize builder first, then kind, then any remaining active/available bot
    const priorityOrder: BotPersonality[] = ['builder', 'kind', 'timid', 'violent'];
    const chosen: BotAgent[] = [];
    for (const pers of priorityOrder) {
      for (let i = 0; i < this.bots.length; i++) {
        const b = this.bots[i];
        if (b.profile.personality === pers && !chosen.includes(b)) {
          chosen.push(b);
          break;
        }
      }
      if (chosen.length >= 2) break;
    }

    const result: BotSummary[] = [];
    for (let k = 0; k < chosen.length; k++) {
      const bot = chosen[k];
      bot.active = true;
      bot.state.crashed = false;
      bot.state.crashTimer = 0;
      bot.state.hp = bot.profile.deliveryRole ? DELIVERY_BOT_MAX_HP : NORMAL_BOT_MAX_HP;
      this.clearBotWandEffects(bot);
      bot.manualBuildLockTimer = 32.0;

      const baseForward = k === 0 ? 13.0 : 25.0;
      const desiredAbsLat =
        Math.abs(playerLat) >= 16
          ? clamp(Math.abs(playerLat) + (k === 0 ? 5.5 : 10.0), 18.0, 36.0)
          : k === 0
            ? 20.5
            : 26.5;

      const spot = this.findSafeSpotNear(pWs + baseForward, prefSide, desiredAbsLat, bot.state.id);
      const parkWx = spot.wx;
      const parkWs = spot.ws;
      const parkWy = openWorldGroundY(parkWx, parkWs);
      const parkHeading = roadForwardYaw(parkWs) + (prefSide > 0 ? -0.45 : 0.45);

      if (k === 0) {
        // Put Bot 1 directly on-foot beside its parked motorcycle, actively building!
        bot.state.freeRoam = true;
        bot.state.worldX = parkWx;
        bot.state.worldY = parkWy;
        bot.state.worldS = parkWs;
        bot.state.heading = parkHeading;
        bot.state.speed = 0;
        bot.state.vx = 0;
        bot.state.lean = 0;
        bot.state.braking = false;
        bot.state.nitroActive = false;
        bot.state.s = this.lastLocalS + signedTrackDelta(parkWs, this.lastLocalS);
        bot.state.x = clamp(parkWx - roadX(parkWs), -180, 180);
        bot.state.y = 0;

        this.enterOnFootMode(bot, activeVoxels, this.lastOpenWorldCtx, true);
        // Place 2 initial foundation blocks immediately if voxels are available so structure is visible right away
        if (activeVoxels) {
          this.tryPlaceNextBlueprintBlock(bot, activeVoxels, this.lastOpenWorldCtx);
          this.tryPlaceNextBlueprintBlock(bot, activeVoxels, this.lastOpenWorldCtx);
        }
        bot.buildTimer = 0.45;
      } else {
        // Put Bot 2 in open-world free-roam driving right up to its nearby build site!
        const startWs = wrapTrackS(parkWs - 14.0);
        const startLat = prefSide * clamp(desiredAbsLat - 7.0, 14.5, 34.0);
        const startWx = roadX(startWs) + startLat;
        const startWy = openWorldGroundY(startWx, startWs);
        const dx = parkWx - startWx;
        const ds = signedTrackDelta(parkWs, startWs);

        bot.aiMode = 'free-roam';
        bot.roamSubMode = 'to-site';
        bot.roamTimer = 0;
        bot.roamTargetWx = parkWx;
        bot.roamTargetWs = parkWs;
        bot.state.freeRoam = true;
        bot.state.onFoot = false;
        bot.state.worldX = startWx;
        bot.state.worldY = startWy;
        bot.state.worldS = startWs;
        bot.state.heading = Math.atan2(-dx, ds);
        bot.state.speed = 14.5;
        bot.state.s = this.lastLocalS + signedTrackDelta(startWs, this.lastLocalS);
        bot.state.x = clamp(startWx - roadX(startWs), -180, 180);
        bot.state.y = 0;
      }

      const pos = this.getBotWorldPos(bot);
      result.push({
        id: bot.state.id,
        name: bot.state.name,
        personality: bot.profile.personality,
        aiMode: bot.aiMode,
        freeRoam: Boolean(bot.state.freeRoam),
        onFoot: Boolean(bot.state.onFoot),
        blocksBuilt: bot.blocksBuilt,
        wx: Number(pos.wx.toFixed(2)),
        ws: Number(wrapTrackS(pos.ws).toFixed(2)),
      });
    }

    return result;
  }

  private soloCombatAssist = false;

  update(
    dt: number,
    local: RiderRenderState,
    traffic: TrafficCar[],
    nearbyRealCount: number,
    onBotHitPlayer: (dmg: number, knockX: number, attacker: RiderRenderState) => void,
    crates?: readonly CrateHint[],
    voxels?: VoxelWorld,
    onVoxelImpact?: (ev: VoxelVehicleImpact) => void,
    openWorldCtx?: AiOpenWorldContext,
    soloAssist = false
  ): RiderRenderState[] {
    this.soloCombatAssist = soloAssist;
    const step = dt > 0.05 ? 0.05 : dt < 0.0001 ? 0.0001 : dt;
    this.time += step;
    this.activeList.length = 0;
    this.lastLocalS = local.s;

    const activeVoxels = openWorldCtx?.voxels ?? voxels;
    if (activeVoxels) this.lastVoxels = activeVoxels;
    if (openWorldCtx) this.lastOpenWorldCtx = openWorldCtx;

    // Cache local player world-space position for open-world interactions
    this.resolvePlayerWorldPos(local, this._playerAbs);

    // Keep delivery rider names live-synced with UI language toggle
    const curLang = getLang();
    if (curLang !== this.lastLang) {
      this.lastLang = curLang;
      for (let i = 0; i < this.bots.length; i++) {
        const role = this.bots[i].profile.deliveryRole;
        if (role) {
          this.bots[i].state.name = deliveryName(role);
        }
      }
    }

    const targetBotCount = Math.max(0, REGULAR_BOT_COUNT - nearbyRealCount);

    for (let i = 0; i < this.bots.length; i++) {
      const bot = this.bots[i];
      const isDelivery = Boolean(bot.profile.deliveryRole);
      if (!isDelivery && i >= targetBotCount && bot.manualBuildLockTimer <= 0) {
        bot.active = false;
        continue;
      }

      const botPos = this.getBotWorldPos(bot);
      const maxRoamDist =
        bot.manualBuildLockTimer > 0
          ? 340
          : bot.aiMode !== 'racing'
            ? 280
            : isDelivery && !bot.state.enraged
              ? 380
              : 165;
      const distS = Math.abs(signedTrackDelta(botPos.ws, this._playerAbs.ws));
      const distX = Math.abs(botPos.wx - this._playerAbs.wx);

      if (
        !bot.active ||
        (!isDelivery &&
          bot.wandCollapseTimer <= 0 &&
          (distS > maxRoamDist || (bot.aiMode !== 'racing' && distX > 240)))
      ) {
        this.spawnBotNear(bot, local);
        bot.active = true;
      }

      this.updateBot(
        bot,
        step,
        local,
        traffic,
        onBotHitPlayer,
        crates,
        activeVoxels,
        onVoxelImpact,
        openWorldCtx
      );
      this.activeList.push(bot.state);
    }

    return this.activeList;
  }

  private resolvePlayerWorldPos(local: RiderRenderState, out: WorldAbsPos): void {
    if (
      local.onFoot &&
      local.footWx !== undefined &&
      local.footWs !== undefined &&
      Number.isFinite(local.footWx) &&
      Number.isFinite(local.footWs)
    ) {
      out.wx = local.footWx;
      out.ws = local.footWs;
      out.wy = local.footWy ?? openWorldGroundY(local.footWx, local.footWs);
      return;
    }
    if (
      local.freeRoam &&
      local.worldX !== undefined &&
      local.worldS !== undefined &&
      Number.isFinite(local.worldX) &&
      Number.isFinite(local.worldS)
    ) {
      out.wx = local.worldX;
      out.ws = local.worldS;
      out.wy = local.worldY ?? openWorldGroundY(local.worldX, local.worldS);
      return;
    }
    roadToWorldAbs(local.s, local.x, local.y, out);
  }

  private getBotWorldPos(bot: BotAgent): WorldAbsPos {
    const st = bot.state;
    if (
      st.onFoot &&
      st.footWx !== undefined &&
      st.footWs !== undefined &&
      Number.isFinite(st.footWx) &&
      Number.isFinite(st.footWs)
    ) {
      this._absTmp.wx = st.footWx;
      this._absTmp.wy = st.footWy ?? openWorldGroundY(st.footWx, st.footWs);
      this._absTmp.ws = st.footWs;
      return this._absTmp;
    }
    if (
      st.freeRoam &&
      st.worldX !== undefined &&
      st.worldS !== undefined &&
      Number.isFinite(st.worldX) &&
      Number.isFinite(st.worldS)
    ) {
      this._absTmp.wx = st.worldX;
      this._absTmp.wy = st.worldY ?? openWorldGroundY(st.worldX, st.worldS);
      this._absTmp.ws = st.worldS;
      return this._absTmp;
    }
    return roadToWorldAbs(st.s, st.x, st.y, this._absTmp);
  }

  private syncBotWandState(bot: BotAgent): void {
    const st = bot.state;
    st.wandSlow =
      bot.wandSlowTimer > 0 ? clamp(bot.wandSlowTimer / WAND_SLOW_DURATION, 0, 1) : 0;
    st.wandCollapse =
      bot.wandCollapseTimer > 0
        ? clamp(bot.wandCollapseTimer / WAND_COLLAPSE_DURATION, 0, 1)
        : 0;
    st.wandCollapseElapsed =
      bot.wandCollapseTimer > 0
        ? clamp(bot.wandCollapseElapsed, 0, WAND_COLLAPSE_DURATION)
        : 0;
    st.wandHitStacks = bot.wandHitStacks;
  }

  private clearBotWandEffects(bot: BotAgent): void {
    bot.wandSlowTimer = 0;
    bot.wandCollapseTimer = 0;
    bot.wandCollapseElapsed = 0;
    bot.wandHitStacks = 0;
    bot.wandStackDecayTimer = 0;
    this.syncBotWandState(bot);
  }

  clearAllWandEffects(): void {
    for (let i = 0; i < this.bots.length; i++) {
      this.clearBotWandEffects(this.bots[i]);
    }
  }

  applyWandHit(botId: string, knockX = 0): WandHitResult {
    for (let i = 0; i < this.bots.length; i++) {
      const bot = this.bots[i];
      if (bot.state.id !== botId) continue;
      const st = bot.state;
      if (!bot.active || st.crashed || st.invulnTimer > 0 || st.turboShieldTimer > 0) {
        return {
          applied: false,
          ignoredBecauseCollapsed: false,
          stacks: bot.wandHitStacks,
          triggeredCollapse: false,
        };
      }
      if (bot.wandCollapseTimer > 0) {
        return {
          applied: false,
          ignoredBecauseCollapsed: true,
          stacks: 0,
          triggeredCollapse: false,
        };
      }

      // Personality reactions to being poked with the AV wand
      if (bot.profile.personality === 'timid') {
        bot.spookedTimer = Math.max(bot.spookedTimer, 11.0);
      } else if (bot.profile.personality === 'kind') {
        bot.provokedTimer = Math.max(bot.provokedTimer, 6.0);
      }

      // AV wand deals 0 HP damage and NEVER triggers crash/KO!
      bot.wandHitStacks = Math.min(WAND_STACK_THRESHOLD, bot.wandHitStacks + 1);
      bot.wandStackDecayTimer = WAND_STACK_WINDOW;
      st.vx = clamp(st.vx + knockX * 0.4, -14, 14);
      st.attackSide = 0;
      st.attackPhase = 0;
      st.footSwing = 0;
      bot.attackTimer = 0;
      bot.attackCooldown = Math.max(bot.attackCooldown, 0.55);

      if (bot.wandHitStacks >= WAND_STACK_THRESHOLD) {
        bot.wandHitStacks = 0;
        bot.wandStackDecayTimer = 0;
        bot.wandSlowTimer = 0;
        bot.wandCollapseTimer = WAND_COLLAPSE_DURATION;
        bot.wandCollapseElapsed = 0;
        st.nitroActive = false;
        st.footVx = 0;
        st.footVs = 0;
        this.syncBotWandState(bot);
        return {
          applied: true,
          ignoredBecauseCollapsed: false,
          stacks: WAND_STACK_THRESHOLD,
          triggeredCollapse: true,
        };
      }

      bot.wandSlowTimer = WAND_SLOW_DURATION;
      st.speed = Math.max(4.0, st.speed * 0.72);
      if (st.onFoot) {
        st.footVx = (st.footVx ?? 0) * 0.45;
        st.footVs = (st.footVs ?? 0) * 0.45;
      }
      this.syncBotWandState(bot);
      return {
        applied: true,
        ignoredBecauseCollapsed: false,
        stacks: bot.wandHitStacks,
        triggeredCollapse: false,
      };
    }
    return {
      applied: false,
      ignoredBecauseCollapsed: false,
      stacks: 0,
      triggeredCollapse: false,
    };
  }

  applyHit(botId: string, dmg: number, knockX: number, knockS = 0): boolean {
    for (let i = 0; i < this.bots.length; i++) {
      const bot = this.bots[i];
      if (bot.state.id !== botId) continue;
      const st = bot.state;
      if (!bot.active || st.crashed || st.invulnTimer > 0 || st.turboShieldTimer > 0) return false;

      if (bot.profile.deliveryRole) {
        this.triggerDeliveryRage(botId);
      }
      if (bot.profile.personality === 'kind' || bot.profile.personality === 'builder') {
        bot.provokedTimer = Math.max(bot.provokedTimer, 8.5);
      } else if (bot.profile.personality === 'timid') {
        bot.spookedTimer = Math.max(bot.spookedTimer, 11.0);
      }

      if (dmg > 0) {
        st.hp = Math.max(0, st.hp - dmg);
      }
      if (st.onFoot) {
        st.footVx = clamp((st.footVx ?? 0) + knockX, -14, 14);
        st.footVs = clamp((st.footVs ?? 0) + knockS, -14, 14);
      } else {
        st.vx = clamp(st.vx + knockX, -22, 22);
        st.speed = Math.max(12, st.speed * 0.87);
      }
      st.attackSide = 0;
      st.attackPhase = 0;
      bot.attackTimer = 0;
      bot.attackCooldown = Math.max(bot.attackCooldown, st.enraged ? 0.38 : 0.85);

      if (dmg > 0 && st.hp <= 0) {
        st.crashed = true;
        st.crashTimer = 0;
        st.nitroActive = false;
        st.braking = false;
        st.spinOutTimer = 0;
        st.onFoot = false;
        st.freeRoam = false;
        bot.aiMode = 'racing';
        this.clearBotWandEffects(bot);
        if (st.enraged) {
          bot.enragedKoCount++;
          if (bot.enragedKoCount >= 1) {
            st.enraged = false;
            st.enragedTargetId = null;
            bot.rageTimer = 0;
          }
        }
        return true;
      }
      return false;
    }
    return false;
  }

  applySpinOut(botId: string, duration: number, dmg: number): boolean {
    for (let i = 0; i < this.bots.length; i++) {
      const bot = this.bots[i];
      if (bot.state.id !== botId) continue;
      const st = bot.state;
      if (!bot.active || st.crashed || st.invulnTimer > 0 || st.turboShieldTimer > 0) return false;
      if (bot.profile.deliveryRole) {
        this.triggerDeliveryRage(botId);
      }
      if (bot.profile.personality === 'timid') {
        bot.spookedTimer = Math.max(bot.spookedTimer, 10.0);
      } else if (bot.profile.personality === 'kind') {
        bot.provokedTimer = Math.max(bot.provokedTimer, 8.0);
      }
      st.spinOutTimer = Math.max(st.spinOutTimer, duration);
      st.speed = Math.max(10, st.speed * 0.62);
      st.hp = Math.max(0, st.hp - dmg);
      if (st.hp <= 0) {
        st.crashed = true;
        st.crashTimer = 0;
        st.spinOutTimer = 0;
        st.onFoot = false;
        st.freeRoam = false;
        bot.aiMode = 'racing';
        if (st.enraged) {
          bot.enragedKoCount++;
          if (bot.enragedKoCount >= 1) {
            st.enraged = false;
            st.enragedTargetId = null;
            bot.rageTimer = 0;
          }
        }
        return true;
      }
      return false;
    }
    return false;
  }

  applyPoliceDrag(botId: string, dt: number, shoveX: number): void {
    for (let i = 0; i < this.bots.length; i++) {
      const bot = this.bots[i];
      if (bot.state.id !== botId || !bot.active || bot.state.crashed) continue;
      if (bot.profile.deliveryRole && !bot.state.enraged) {
        this.triggerDeliveryRage(botId);
      }
      const st = bot.state;
      st.speed = Math.max(11, st.speed * Math.exp(-1.5 * dt));
      st.vx = clamp(st.vx + shoveX * dt, -14, 14);
      break;
    }
  }

  private emitQuip(
    bot: BotAgent,
    ctx: AiOpenWorldContext | undefined,
    textZh: string,
    textEn: string
  ): void {
    if (!ctx?.onBotActionQuip || bot.quipCooldown > 0) return;
    bot.quipCooldown = 14.0 + Math.random() * 8.0;
    ctx.onBotActionQuip(bot.state.id, bot.state.name, bot.profile.personality, textZh, textEn);
  }

  private spawnBotNear(bot: BotAgent, local: RiderRenderState): void {
    const p = bot.profile;
    const st = bot.state;
    const desiredS = Math.max(2, local.s + p.baseOffsetS);

    // Choose a lane distinct from local player's current x
    let laneX: number = LANE_CENTERS[p.prefLane];
    if (Math.abs(laneX - local.x) < 1.6) {
      laneX = LANE_CENTERS[(p.prefLane + 2) % 4];
    }

    st.s = desiredS;
    st.x = laneX;
    st.y = 0;
    st.speed = p.deliveryRole ? 37 : clamp(local.speed * 0.85, 18, 42);
    st.vx = 0;
    st.lean = 0;
    st.hp = p.deliveryRole ? DELIVERY_BOT_MAX_HP : NORMAL_BOT_MAX_HP;
    st.crashed = false;
    st.crashTimer = 0;
    st.attackSide = 0;
    st.attackPhase = 0;
    st.nitroActive = false;
    st.braking = false;
    st.invulnTimer = 1.0;
    st.freeRoam = false;
    st.onFoot = false;
    st.weapon = p.weapon;
    st.heading = roadForwardYaw(desiredS);
    st.worldX = undefined;
    st.worldY = undefined;
    st.worldS = undefined;
    st.footWx = undefined;
    st.footWy = undefined;
    st.footWs = undefined;
    st.footVx = 0;
    st.footVy = 0;
    st.footVs = 0;
    st.footSwing = 0;

    bot.aiMode = 'racing';
    bot.roamSubMode = 'to-site';
    bot.footSubMode = 'building';
    bot.buildQueue.length = 0;
    bot.buildQueueIdx = 0;
    bot.modeCooldown =
      p.personality === 'builder'
        ? 5.5 + Math.random() * 4.5
        : p.personality === 'kind'
          ? 8.5 + Math.random() * 5.5
          : 11.0 + Math.random() * 6.0;
    bot.targetX = laneX;
    bot.attackTimer = 0;
    bot.attackCooldown = 2.0;
    bot.didHitThisSwing = false;
    bot.duelTimer = 0;
    bot.provokedTimer = 0;
    bot.spookedTimer = 0;
    this.clearBotWandEffects(bot);
  }

  private findSafeSpotNear(
    baseS: number,
    prefSide: -1 | 1,
    prefAbsLat: number,
    excludeBotId: string
  ): { wx: number; ws: number } {
    for (let attempt = 0; attempt < 16; attempt++) {
      const side: -1 | 1 = attempt % 2 === 0 ? prefSide : prefSide === 1 ? -1 : 1;
      const ws = wrapTrackS(baseS + Math.floor(attempt / 2) * 14);
      const absLat = clamp(prefAbsLat + ((attempt * 5) % 13) - 3, 17.5, 38.0);
      const wx = roadX(ws) + side * absLat;
      if (!isSafeParkingSpot(wx, ws)) continue;

      // Avoid crowding another bot's build site
      let crowded = false;
      for (let j = 0; j < this.bots.length; j++) {
        const other = this.bots[j];
        if (!other.active || other.state.id === excludeBotId || other.aiMode === 'racing') continue;
        const oPos = this.getBotWorldPos(other);
        const d = Math.hypot(wx - oPos.wx, signedTrackDelta(ws, oPos.ws));
        if (d < 9.5) {
          crowded = true;
          break;
        }
      }
      if (!crowded) {
        return { wx, ws };
      }
    }
    const fallbackS = wrapTrackS(baseS + 32);
    return { wx: roadX(fallbackS) + prefSide * 22.0, ws: fallbackS };
  }

  private enterFreeRoamMode(
    bot: BotAgent,
    subMode: RoamSubMode,
    targetWx: number,
    targetWs: number,
    ctx: AiOpenWorldContext | undefined
  ): void {
    const st = bot.state;
    if (!st.freeRoam || st.worldX === undefined || st.worldS === undefined) {
      roadToWorldAbs(st.s, st.x, st.y, this._absTmp);
      st.worldX = this._absTmp.wx;
      st.worldS = wrapTrackS(this._absTmp.ws);
      st.worldY = openWorldGroundY(st.worldX, st.worldS);
      st.heading = roadForwardYaw(st.s);
    }
    st.freeRoam = true;
    st.onFoot = false;
    bot.aiMode = 'free-roam';
    bot.roamSubMode = subMode;
    bot.roamTimer = 0;
    bot.roamTargetWx = targetWx;
    bot.roamTargetWs = wrapTrackS(targetWs);

    if (subMode === 'to-site') {
      if (bot.profile.personality === 'builder') {
        this.emitQuip(
          bot,
          ctx,
          '发现一块绝佳平地，基建狂魔开工！',
          'Prime flat ground spotted — time to build!'
        );
      } else if (bot.profile.personality === 'kind') {
        this.emitQuip(
          bot,
          ctx,
          '去路边盖座暖灯小木屋歇歇脚~',
          'Pulling off to build a cozy lantern hut~'
        );
      } else if (bot.profile.personality === 'violent') {
        this.emitQuip(
          bot,
          ctx,
          '去野外立个尖刺路障！',
          'Heading off-road to raise a spiky barricade!'
        );
      }
    } else if (subMode === 'flee') {
      this.emitQuip(
        bot,
        ctx,
        '别过来啊！我先躲到路边砌墙！',
        'Stay back! Walling up a bunker off-road!'
      );
    } else if (subMode === 'chase') {
      this.emitQuip(
        bot,
        ctx,
        '别想跑！荒野里照样收拾你！',
        'No running! Hunting you off-road too!'
      );
    }
  }

  private enterOnFootMode(
    bot: BotAgent,
    voxels: VoxelWorld | undefined,
    ctx: AiOpenWorldContext | undefined,
    forceImmediate = false
  ): void {
    const st = bot.state;
    const parkWx = st.worldX ?? roadX(st.s) + 20;
    const parkWs = wrapTrackS(st.worldS ?? st.s);
    const parkWy = openWorldGroundY(parkWx, parkWs);
    const heading = st.heading ?? roadForwardYaw(parkWs);

    st.freeRoam = true;
    st.onFoot = true;
    st.worldX = parkWx;
    st.worldY = parkWy;
    st.worldS = parkWs;
    st.heading = heading;
    st.speed = 0;
    st.vx = 0;
    st.lean = 0;
    st.braking = false;
    st.nitroActive = false;
    st.attackSide = 0;
    st.attackPhase = 0;

    // Dismount cleanly to the side of the parked motorcycle (~1.9m lateral)
    const sideSign = parkWx >= roadX(parkWs) ? 1 : -1;
    const footWx = parkWx + sideSign * 1.9;
    const footWs = wrapTrackS(parkWs + 0.4);
    const footWy = openWorldGroundY(footWx, footWs);

    st.footWx = footWx;
    st.footWy = footWy;
    st.footWs = footWs;
    st.footVx = 0;
    st.footVy = 0;
    st.footVs = 0;
    st.footGrounded = true;
    st.footYaw = Math.atan2(-sideSign, 0.3);
    st.footWalkPhase = 0;
    st.footSwing = 0;

    bot.aiMode = 'on-foot';
    bot.footSubMode = 'building';
    bot.footTimer = 0;
    bot.footMaxDuration =
      bot.profile.personality === 'builder'
        ? 24.0
        : bot.profile.personality === 'kind'
          ? 22.0
          : bot.profile.personality === 'timid'
            ? 17.0
            : 18.0;
    bot.buildFinishedPause = 0;
    bot.footBreakCooldown = 1.2;
    bot.buildTimer = forceImmediate ? 0.35 : 0.75;

    // Anchor curated blueprint ~4.0m further away from the road & bike (never overlapping parked bike or asphalt!)
    const buildDirX = sideSign;
    const anchorGx = Math.floor(parkWx + buildDirX * 4.2);
    const anchorGz = wrapGridZ(Math.floor(parkWs + 1.5));
    bot.buildAnchorWx = anchorGx + 0.5;
    bot.buildAnchorWs = wrapTrackS(anchorGz + 0.5);

    const bp = getBlueprintForPersonality(
      bot.profile.personality,
      this.time * 13 + bot.blocksBuilt
    );
    const baseGy = groundPlaceGy(bot.buildAnchorWx, bot.buildAnchorWs);
    bot.buildQueue.length = 0;
    bot.buildQueueIdx = 0;

    for (let k = 0; k < bp.length; k++) {
      const part = bp[k];
      const gx = anchorGx + part.dx;
      const gz = wrapGridZ(anchorGz + part.dz);
      const gy = baseGy + part.dy;
      if (!isSafeBuildCell(gx, gz)) continue;
      // Keep clear of parked bike footprint
      const distBike = Math.hypot(
        gx + 0.5 - parkWx,
        signedTrackDelta(gz + 0.5, parkWs)
      );
      if (distBike < 2.2) continue;
      bot.buildQueue.push({ gx, gy, gz, block: part.block });
    }

    if (bot.buildQueue.length > 0) {
      st.footBlock = bot.buildQueue[0].block;
      st.weapon = 0;
    } else {
      st.footBlock = 3;
      st.weapon = bot.profile.weapon;
      bot.footSubMode = 'roaming';
    }

    bot.footWalkTargetWx = footWx;
    bot.footWalkTargetWs = footWs;
    bot.footWanderTimer = 0.5;

    if (!voxels && bot.buildQueue.length === 0) {
      bot.footSubMode = 'roaming';
    }
    if (forceImmediate && bot.profile.personality === 'builder') {
      this.emitQuip(
        bot,
        ctx,
        '下车施工！马上给你搭一座瞭望塔！',
        'Dismounting to construct a watchtower right here!'
      );
    }
  }

  private recycleBotBlockIfNeeded(bot: BotAgent, voxels: VoxelWorld): void {
    // Enforce per-bot block cap (max 24)
    while (bot.placedBlocks.length >= MAX_BLOCKS_PER_BOT) {
      const oldest = bot.placedBlocks.shift()!;
      const entry = voxels.getBlockEntry(oldest.gx, oldest.gy, oldest.gz);
      if (entry && entry.ownerId === bot.state.id) {
        voxels.removeBlock(oldest.gx, oldest.gy, oldest.gz, false);
      }
      const gIdx = this.globalBotBlocks.findIndex(
        (b) =>
          b.botId === bot.state.id &&
          b.gx === oldest.gx &&
          b.gy === oldest.gy &&
          b.gz === oldest.gz
      );
      if (gIdx >= 0) this.globalBotBlocks.splice(gIdx, 1);
    }

    // Enforce global bot block cap (max 250)
    while (this.globalBotBlocks.length >= MAX_TOTAL_BOT_BLOCKS) {
      const oldest = this.globalBotBlocks.shift()!;
      const entry = voxels.getBlockEntry(oldest.gx, oldest.gy, oldest.gz);
      if (entry && entry.ownerId === oldest.botId) {
        voxels.removeBlock(oldest.gx, oldest.gy, oldest.gz, false);
      }
      const ownerBot = this.bots.find((b) => b.state.id === oldest.botId);
      if (ownerBot) {
        const bIdx = ownerBot.placedBlocks.findIndex(
          (p) => p.gx === oldest.gx && p.gy === oldest.gy && p.gz === oldest.gz
        );
        if (bIdx >= 0) ownerBot.placedBlocks.splice(bIdx, 1);
      }
    }
  }

  private tryPlaceNextBlueprintBlock(
    bot: BotAgent,
    voxels: VoxelWorld,
    ctx: AiOpenWorldContext | undefined
  ): boolean {
    const st = bot.state;
    while (bot.buildQueueIdx < bot.buildQueue.length) {
      const item = bot.buildQueue[bot.buildQueueIdx];
      bot.buildQueueIdx++;

      // Double-check highway safety guardrail
      if (!isSafeBuildCell(item.gx, item.gz)) continue;

      // Skip if cell is already occupied by a player-built block
      const existing = voxels.getBlockEntry(item.gx, item.gy, item.gz);
      if (existing && existing.ownerId !== st.id) continue;

      // Don't place directly on top of the bot's own feet!
      if (st.footWx !== undefined && st.footWs !== undefined && st.footWy !== undefined) {
        const dxSelf = Math.abs(st.footWx - (item.gx + 0.5));
        const dsSelf = Math.abs(signedTrackDelta(st.footWs, item.gz + 0.5));
        const dySelf = item.gy - Math.floor(st.footWy);
        if (dxSelf < 0.72 && dsSelf < 0.72 && dySelf >= 0 && dySelf <= 1) {
          // Step slightly back first and place on next beat
          bot.buildQueueIdx--;
          return false;
        }
      }

      this.recycleBotBlockIfNeeded(bot, voxels);
      const placed = voxels.setBlock(
        item.gx,
        item.gy,
        item.gz,
        item.block,
        false,
        st.id,
        st.name
      );
      st.footBlock = item.block;
      st.footSwing = 0.26;
      if (st.footWx !== undefined && st.footWs !== undefined) {
        st.footYaw = Math.atan2(
          -(item.gx + 0.5 - st.footWx),
          signedTrackDelta(item.gz + 0.5, st.footWs)
        );
      }

      if (placed) {
        bot.blocksBuilt++;
        bot.placedBlocks.push({ gx: item.gx, gy: item.gy, gz: item.gz });
        this.globalBotBlocks.push({
          botId: st.id,
          gx: item.gx,
          gy: item.gy,
          gz: item.gz,
        });
        ctx?.onBotPlaceBlock?.(
          st.id,
          st.name,
          item.gx,
          item.gy,
          item.gz,
          item.block
        );
      }
      return true;
    }
    return false;
  }

  private updateBot(
    bot: BotAgent,
    dt: number,
    local: RiderRenderState,
    traffic: TrafficCar[],
    onBotHitPlayer: (dmg: number, knockX: number, attacker: RiderRenderState) => void,
    crates?: readonly CrateHint[],
    voxels?: VoxelWorld,
    onVoxelImpact?: (ev: VoxelVehicleImpact) => void,
    openWorldCtx?: AiOpenWorldContext
  ): void {
    const st = bot.state;
    const p = bot.profile;
    const hasVoxels = Boolean(voxels && voxels.getBlockCount() > 0);

    if (bot.voxelHitCooldown > 0) bot.voxelHitCooldown = Math.max(0, bot.voxelHitCooldown - dt);
    if (st.invulnTimer > 0) st.invulnTimer = Math.max(0, st.invulnTimer - dt);
    if (st.magnetTimer > 0) st.magnetTimer = Math.max(0, st.magnetTimer - dt);
    if (st.turboShieldTimer > 0) {
      st.turboShieldTimer = Math.max(0, st.turboShieldTimer - dt);
      st.spinOutTimer = 0;
    }
    if (st.spinOutTimer > 0) {
      st.spinOutTimer = Math.max(0, st.spinOutTimer - dt);
      st.speed = Math.max(10, st.speed - 14.0 * dt);
    }
    if (bot.attackCooldown > 0) bot.attackCooldown = Math.max(0, bot.attackCooldown - dt);
    if (bot.provokedTimer > 0) bot.provokedTimer = Math.max(0, bot.provokedTimer - dt);
    if (bot.spookedTimer > 0) bot.spookedTimer = Math.max(0, bot.spookedTimer - dt);
    if (bot.quipCooldown > 0) bot.quipCooldown = Math.max(0, bot.quipCooldown - dt);
    if (bot.modeCooldown > 0) bot.modeCooldown = Math.max(0, bot.modeCooldown - dt);
    if (bot.manualBuildLockTimer > 0) {
      bot.manualBuildLockTimer = Math.max(0, bot.manualBuildLockTimer - dt);
    }

    if (bot.rageTimer > 0) {
      bot.rageTimer = Math.max(0, bot.rageTimer - dt);
      if (bot.rageTimer <= 0) {
        st.enraged = false;
        st.enragedTargetId = null;
      }
    }

    // Step AV wand slow/collapse timers & sync render state
    const wasWandImpaired = bot.wandCollapseTimer > 0 || bot.wandSlowTimer > 0;
    if (bot.wandCollapseTimer > 0) {
      bot.wandCollapseTimer = Math.max(0, bot.wandCollapseTimer - dt);
      bot.wandCollapseElapsed = Math.min(WAND_COLLAPSE_DURATION, bot.wandCollapseElapsed + dt);
      if (bot.wandCollapseTimer <= 0) {
        bot.wandCollapseElapsed = 0;
      }
    } else {
      bot.wandCollapseElapsed = 0;
      if (bot.wandSlowTimer > 0) {
        bot.wandSlowTimer = Math.max(0, bot.wandSlowTimer - dt);
      }
      if (bot.wandStackDecayTimer > 0) {
        bot.wandStackDecayTimer = Math.max(0, bot.wandStackDecayTimer - dt);
        if (bot.wandStackDecayTimer <= 0) {
          bot.wandHitStacks = 0;
        }
      }
    }
    const isWandImpaired = bot.wandCollapseTimer > 0 || bot.wandSlowTimer > 0;
    if (wasWandImpaired && !isWandImpaired && p.personality === 'timid') {
      // Timid bots immediately panic and flee once AV wand slow/collapse wears off!
      bot.spookedTimer = Math.max(bot.spookedTimer, 10.0);
    }
    this.syncBotWandState(bot);

    // Dispatch to open-world state machine when off-highway or on-foot
    if (bot.aiMode === 'on-foot') {
      this.updateBotOnFoot(bot, dt, local, onBotHitPlayer, voxels, openWorldCtx);
      return;
    }
    if (bot.aiMode === 'free-roam') {
      this.updateBotFreeRoam(bot, dt, local, voxels, openWorldCtx);
      return;
    }

    // Standard Highway Racing Mode (with personality behaviors & transition triggers)
    this.updateBotRacing(
      bot,
      dt,
      local,
      traffic,
      onBotHitPlayer,
      crates,
      voxels,
      hasVoxels,
      onVoxelImpact,
      openWorldCtx
    );
  }

  private updateBotFreeRoam(
    bot: BotAgent,
    dt: number,
    local: RiderRenderState,
    voxels: VoxelWorld | undefined,
    ctx: AiOpenWorldContext | undefined
  ): void {
    const st = bot.state;
    const p = bot.profile;

    if (st.worldX === undefined || st.worldS === undefined) {
      this.enterFreeRoamMode(bot, 'return-road', roadX(st.s), st.s + 24, ctx);
    }
    let wx = st.worldX!;
    let ws = wrapTrackS(st.worldS!);
    let heading = st.heading ?? roadForwardYaw(ws);

    // AV wand 3.0s limp collapse while riding off-road: smoothly brake to 0 & stay collapsed!
    if (bot.wandCollapseTimer > 0) {
      st.nitroActive = false;
      st.attackSide = 0;
      st.attackPhase = 0;
      bot.attackTimer = 0;
      st.braking = st.speed > 0.5;
      st.speed = Math.max(0, st.speed - 32.0 * dt);
      st.lean *= Math.exp(-6.0 * dt);
      const fwdX = -Math.sin(heading);
      const fwdS = Math.cos(heading);
      wx += fwdX * st.speed * dt;
      ws = wrapTrackS(ws + fwdS * st.speed * dt);
      st.worldX = wx;
      st.worldS = ws;
      st.worldY = openWorldGroundY(wx, ws);
      st.heading = heading;
      st.wheelAngle = (st.wheelAngle + (st.speed / WHEEL_RADIUS) * dt) % (Math.PI * 2);
      st.s = local.s + signedTrackDelta(ws, local.s);
      st.x = clamp(wx - roadX(ws), -180, 180);
      return;
    }

    bot.roamTimer += dt;

    // Update dynamic target based on sub-mode
    if (bot.roamSubMode === 'chase') {
      const playerDist = Math.hypot(
        this._playerAbs.wx - wx,
        signedTrackDelta(this._playerAbs.ws, ws)
      );
      bot.roamTargetWx = this._playerAbs.wx;
      bot.roamTargetWs = wrapTrackS(this._playerAbs.ws);

      const playerOffRoad = Math.abs(this._playerAbs.wx - roadX(this._playerAbs.ws)) >= 14.5;
      if (playerOffRoad && playerDist < 7.8 && Math.abs(wx - roadX(ws)) >= 15.5) {
        this.enterOnFootMode(bot, voxels, ctx);
        return;
      }
      if (!playerOffRoad || playerDist > 92 || bot.roamTimer > 13.0) {
        const spot = this.findSafeSpotNear(ws + 16, wx >= roadX(ws) ? 1 : -1, 22.0, st.id);
        bot.roamSubMode = 'to-site';
        bot.roamTargetWx = spot.wx;
        bot.roamTargetWs = spot.ws;
        bot.roamTimer = 0;
      }
    } else if (bot.roamSubMode === 'return-road') {
      const mergeS = wrapTrackS(ws + 26.0);
      bot.roamTargetWs = mergeS;
      bot.roamTargetWx = roadX(mergeS) + LANE_CENTERS[p.prefLane];
    }

    const dx = bot.roamTargetWx - wx;
    const ds = signedTrackDelta(bot.roamTargetWs, ws);
    const dist = Math.hypot(dx, ds);

    // Arrival transitions
    if (bot.roamSubMode === 'to-site' || bot.roamSubMode === 'flee') {
      if (dist < 2.8 && Math.abs(wx - roadX(ws)) >= 15.0) {
        this.enterOnFootMode(bot, voxels, ctx);
        return;
      }
      if (bot.roamTimer > 15.0) {
        if (Math.abs(wx - roadX(ws)) >= 15.5) {
          this.enterOnFootMode(bot, voxels, ctx);
          return;
        }
        bot.roamSubMode = 'return-road';
        bot.roamTimer = 0;
      }
    } else if (bot.roamSubMode === 'return-road') {
      const latFromRoad = wx - roadX(ws);
      const roadYaw = roadForwardYaw(ws);
      const yawErr = Math.abs(shortestAngleDelta(roadYaw, heading));
      if (
        (Math.abs(latFromRoad) < ROAD_HALF_WIDTH - 1.1 && yawErr < 0.55) ||
        bot.roamTimer > 11.0
      ) {
        // Cleanly merge back onto highway racing mode!
        bot.aiMode = 'racing';
        st.freeRoam = false;
        st.onFoot = false;
        st.s = local.s + signedTrackDelta(ws, local.s);
        st.x = clamp(latFromRoad, -ROAD_HALF_WIDTH + 1.2, ROAD_HALF_WIDTH - 1.2);
        st.y = 0;
        st.speed = clamp(st.speed, 18, 38);
        st.vx = 0;
        st.lean = 0;
        bot.modeCooldown =
          p.personality === 'builder'
            ? 10.0 + Math.random() * 6.0
            : p.personality === 'kind'
              ? 13.0 + Math.random() * 7.0
              : 15.0 + Math.random() * 8.0;
        return;
      }
    }

    // Smooth off-road steering & speed control
    const desiredHeading = Math.atan2(-dx, ds);
    const dHeading = shortestAngleDelta(desiredHeading, heading);
    const maxTurnRate = 2.9;
    const turnStep = clamp(dHeading, -maxTurnRate * dt, maxTurnRate * dt);
    heading += turnStep;

    let desiredSpeed =
      bot.roamSubMode === 'flee'
        ? 25.0
        : bot.roamSubMode === 'chase'
          ? 23.0
          : bot.roamSubMode === 'return-road'
            ? 24.0
            : dist < 10.0
              ? clamp(dist * 1.9, 4.5, 16.0)
              : 18.5;

    if (Math.abs(dHeading) > 0.9) {
      desiredSpeed *= 0.62;
    }
    if (bot.wandSlowTimer > 0 && st.turboShieldTimer <= 0) {
      desiredSpeed *= WAND_SLOW_SPEED_MULT;
    }

    const speedDiff = desiredSpeed - st.speed;
    st.speed = Math.max(
      2.5,
      st.speed + clamp(speedDiff * 2.8, -24.0, 20.0) * dt
    );
    st.braking = speedDiff < -5.5;
    st.nitroActive = bot.wandSlowTimer <= 0 && bot.roamSubMode === 'flee' && dist > 10.0;

    const fwdX = -Math.sin(heading);
    const fwdS = Math.cos(heading);
    const nextWx = wx + fwdX * st.speed * dt;
    const nextWs = wrapTrackS(ws + fwdS * st.speed * dt);

    // Softly deflect around Arcade City solid building footprint
    const acDx = nextWx - ARCADE_CITY_CONFIG.worldX;
    const acDs = signedTrackDelta(nextWs, ARCADE_CITY_CONFIG.worldS);
    const padW = ARCADE_CITY_CONFIG.colliderHalfW + 2.5;
    const padD = ARCADE_CITY_CONFIG.colliderHalfD + 2.5;
    if (Math.abs(acDx) < padW && Math.abs(acDs) < padD) {
      const pushX = acDx >= 0 ? 1 : -1;
      wx = ARCADE_CITY_CONFIG.worldX + pushX * (padW + 0.3);
      ws = nextWs;
    } else {
      wx = nextWx;
      ws = nextWs;
    }

    const targetLean = clamp(-dHeading * 0.42, -0.45, 0.45);
    st.lean += (targetLean - st.lean) * Math.min(1, dt * 8.0);
    st.wheelAngle = (st.wheelAngle + (st.speed / WHEEL_RADIUS) * dt) % (Math.PI * 2);

    st.worldX = wx;
    st.worldS = ws;
    st.worldY = openWorldGroundY(wx, ws);
    st.worldVx = fwdX * st.speed;
    st.worldVy = 0;
    st.worldVs = fwdS * st.speed;
    st.heading = heading;

    // Keep legacy highway coords synced for minimap/radar/combat checks
    st.s = local.s + signedTrackDelta(ws, local.s);
    st.x = clamp(wx - roadX(ws), -180, 180);
    st.y = 0;
  }

  private updateBotOnFoot(
    bot: BotAgent,
    dt: number,
    local: RiderRenderState,
    onBotHitPlayer: (dmg: number, knockX: number, attacker: RiderRenderState) => void,
    voxels: VoxelWorld | undefined,
    ctx: AiOpenWorldContext | undefined
  ): void {
    const st = bot.state;
    const p = bot.profile;

    if (st.footWx === undefined || st.footWs === undefined) {
      this.enterOnFootMode(bot, voxels, ctx);
    }

    let footWx = st.footWx!;
    let footWs = wrapTrackS(st.footWs!);
    let footYaw = st.footYaw ?? 0;

    // Decay arm swing & melee attack animation
    if (st.footSwing && st.footSwing > 0) {
      st.footSwing = Math.max(0, st.footSwing - dt);
    }
    if (st.attackSide !== 0) {
      const spec = WEAPONS[st.weapon];
      bot.attackTimer += dt;
      st.attackPhase = Math.min(1, bot.attackTimer / spec.duration);
      if (bot.attackTimer >= spec.duration) {
        st.attackSide = 0;
        st.attackPhase = 0;
        bot.attackTimer = 0;
      }
    }

    // AV wand 3.0s limp collapse while on-foot: freeze movement & building cleanly on ground!
    if (bot.wandCollapseTimer > 0) {
      st.footVx = 0;
      st.footVy = 0;
      st.footVs = 0;
      st.footSwing = 0;
      st.attackSide = 0;
      st.attackPhase = 0;
      st.footGrounded = true;
      st.footWy = openWorldGroundY(footWx, footWs);
      return;
    }

    bot.footTimer += dt;
    if (bot.footBreakCooldown > 0) {
      bot.footBreakCooldown = Math.max(0, bot.footBreakCooldown - dt);
    }

    const slowMul = bot.wandSlowTimer > 0 ? WAND_SLOW_SPEED_MULT : 1.0;
    const parkWx = st.worldX ?? footWx;
    const parkWs = wrapTrackS(st.worldS ?? footWs);
    const playerDx = this._playerAbs.wx - footWx;
    const playerDs = signedTrackDelta(this._playerAbs.ws, footWs);
    const playerDist = Math.hypot(playerDx, playerDs);
    const localSwinging =
      local.attackSide !== 0 || (local.footSwing !== undefined && local.footSwing > 0);

    // Timid spook check while on foot
    if (p.personality === 'timid' && (playerDist < 5.8 || (localSwinging && playerDist < 9.5))) {
      bot.spookedTimer = Math.max(bot.spookedTimer, 7.0);
    }

    // Check whether it is time to walk back to parked bike & remount
    if (bot.footSubMode !== 'returning-to-bike') {
      const finishedBuild =
        bot.buildQueueIdx >= bot.buildQueue.length && bot.buildFinishedPause >= 2.6;
      const timedOut = bot.footTimer >= bot.footMaxDuration && bot.manualBuildLockTimer <= 0;
      const timidBolts =
        p.personality === 'timid' &&
        bot.spookedTimer > 0 &&
        bot.buildQueueIdx >= Math.min(6, bot.buildQueue.length) &&
        playerDist < 5.5;
      const violentTargetFar =
        p.personality === 'violent' &&
        bot.footTimer > 8.0 &&
        playerDist > 26.0 &&
        bot.buildQueueIdx >= bot.buildQueue.length;

      if (finishedBuild || timedOut || timidBolts || violentTargetFar) {
        bot.footSubMode = 'returning-to-bike';
      }
    }

    let walkTargetWx = footWx;
    let walkTargetWs = footWs;
    let desiredWalkSpeed = 3.8;
    let lookOverrideYaw: number | null = null;

    if (bot.footSubMode === 'returning-to-bike') {
      walkTargetWx = parkWx;
      walkTargetWs = parkWs;
      desiredWalkSpeed = p.personality === 'timid' && bot.spookedTimer > 0 ? 5.2 : 4.2;
      const distBike = Math.hypot(parkWx - footWx, signedTrackDelta(parkWs, footWs));
      if (distBike < 1.95 || bot.footTimer > bot.footMaxDuration + 10.0) {
        // Remount motorcycle cleanly!
        st.onFoot = false;
        st.weapon = p.weapon;
        st.footVx = 0;
        st.footVs = 0;
        st.footSwing = 0;
        bot.aiMode = 'free-roam';
        bot.roamTimer = 0;
        if (p.personality === 'timid' && bot.spookedTimer > 0) {
          const fleeSide: -1 | 1 = parkWx >= roadX(parkWs) ? 1 : -1;
          const fleeSpot = this.findSafeSpotNear(parkWs + 48, fleeSide, 28.0, st.id);
          bot.roamSubMode = 'flee';
          bot.roamTargetWx = fleeSpot.wx;
          bot.roamTargetWs = fleeSpot.ws;
        } else if (
          (p.personality === 'builder' || p.personality === 'kind') &&
          Math.random() < 0.32
        ) {
          const nextSide: -1 | 1 = parkWx >= roadX(parkWs) ? 1 : -1;
          const nextSpot = this.findSafeSpotNear(parkWs + 42, nextSide, 24.0, st.id);
          bot.roamSubMode = 'to-site';
          bot.roamTargetWx = nextSpot.wx;
          bot.roamTargetWs = nextSpot.ws;
        } else {
          bot.roamSubMode = 'return-road';
          bot.roamTargetWs = wrapTrackS(parkWs + 26);
          bot.roamTargetWx = roadX(bot.roamTargetWs) + LANE_CENTERS[p.prefLane];
        }
        return;
      }
    } else if (
      p.personality === 'violent' &&
      !local.crashed &&
      playerDist < 17.5 &&
      Math.abs(this._playerAbs.wx - roadX(this._playerAbs.ws)) >= 12.5
    ) {
      // Violent bot hunts & brawls nearby off-road players on foot!
      st.weapon = p.weapon;
      walkTargetWx = this._playerAbs.wx;
      walkTargetWs = wrapTrackS(this._playerAbs.ws);
      desiredWalkSpeed = 4.9;
      lookOverrideYaw = Math.atan2(-playerDx, playerDs);
      if (playerDist < (this.soloCombatAssist ? 2.4 : 2.65) && bot.attackCooldown <= 0 && local.invulnTimer <= 0) {
        st.attackSide = 2;
        st.attackPhase = 0;
        bot.attackTimer = 0;
        st.footSwing = 0.26;
        bot.attackCooldown = 1.35;
        const knockDir = playerDx >= 0 ? 1 : -1;
        onBotHitPlayer(10, knockDir * 5.5, st);
      }
    } else if (bot.footSubMode === 'building' && voxels) {
      // Hold build block visibly in hand while actively constructing (weapon 0 shows held voxel block!)
      st.weapon = bot.buildQueueIdx < bot.buildQueue.length ? 0 : p.weapon;
      // Walk around build site and place blueprint blocks one by one!
      if (bot.buildQueueIdx < bot.buildQueue.length) {
        const nextItem = bot.buildQueue[bot.buildQueueIdx];
        st.footBlock = nextItem.block;
        const bx = nextItem.gx + 0.5;
        const bs = wrapTrackS(nextItem.gz + 0.5);
        const dxB = bx - footWx;
        const dsB = signedTrackDelta(bs, footWs);
        const distB = Math.hypot(dxB, dsB);

        if (distB > 2.75) {
          // Walk toward comfortable building distance (~2.0m away from block)
          const inv = 1 / Math.max(0.01, distB);
          walkTargetWx = bx - dxB * inv * 1.95;
          walkTargetWs = wrapTrackS(bs - dsB * inv * 1.95);
          desiredWalkSpeed = p.personality === 'timid' ? 4.4 : 3.9;
        } else if (distB < 1.15) {
          // Step slightly outward so bot never stands inside its own wall
          const inv = 1 / Math.max(0.01, distB);
          walkTargetWx = bx - dxB * inv * 1.85;
          walkTargetWs = wrapTrackS(bs - dsB * inv * 1.85);
          desiredWalkSpeed = 3.2;
        } else {
          // Pause smoothly in place, face the block, and place when buildTimer ticks!
          walkTargetWx = footWx;
          walkTargetWs = footWs;
          lookOverrideYaw = Math.atan2(-dxB, dsB);
        }

        bot.buildTimer -= dt * slowMul;
        if (distB <= 3.35 && bot.buildTimer <= 0) {
          const placed = this.tryPlaceNextBlueprintBlock(bot, voxels, ctx);
          const baseInterval =
            p.personality === 'timid'
              ? 0.68
              : p.personality === 'builder'
                ? 0.72
                : 0.82;
          bot.buildTimer = baseInterval + Math.random() * 0.28;
          if (!placed) {
            // Nudged to step aside; retry shortly
            bot.buildTimer = 0.25;
          } else if (bot.buildQueueIdx >= bot.buildQueue.length) {
            if (p.personality === 'kind') {
              this.emitQuip(
                bot,
                ctx,
                '花园小亭盖好啦，路过的朋友欢迎来坐！',
                'Garden pavilion done — travelers welcome!'
              );
            } else if (p.personality === 'builder') {
              this.emitQuip(
                bot,
                ctx,
                '瞭望塔竣工！这施工速度怎么样？',
                'Watchtower complete! How is that build speed?'
              );
            } else if (p.personality === 'timid') {
              this.emitQuip(
                bot,
                ctx,
                '掩体筑好，躲在里面安全多了…',
                'Safety bunker up... much safer in here.'
              );
            } else if (p.personality === 'violent') {
              this.emitQuip(
                bot,
                ctx,
                '路障立好了，谁敢来拆试试！',
                'Barricade up — dare anyone to mess with it!'
              );
            }
          }
        }
      } else {
        // Finished blueprint: admire/patrol briefly (or violent bot smashes a nearby block!)
        bot.buildFinishedPause += dt;
        bot.footWanderTimer -= dt;
        if (bot.footWanderTimer <= 0) {
          bot.footWanderTimer = 1.6 + Math.random() * 1.2;
          const ang = this.time * 1.7 + bot.profile.colorIdx;
          bot.footWalkTargetWx = bot.buildAnchorWx + Math.cos(ang) * 3.2;
          bot.footWalkTargetWs = wrapTrackS(bot.buildAnchorWs + Math.sin(ang) * 3.2);
        }
        walkTargetWx = bot.footWalkTargetWx;
        walkTargetWs = bot.footWalkTargetWs;
        desiredWalkSpeed = 2.6;

        // Violent bot occasionally smashes a nearby non-owned or spare off-road voxel!
        if (p.personality === 'violent' && bot.footBreakCooldown <= 0) {
          this.tryViolentSmashNearbyBlock(bot, voxels, ctx);
          bot.footBreakCooldown = 2.4;
        }
      }
    } else {
      // Roaming gently around parked bike
      bot.buildFinishedPause += dt;
      bot.footWanderTimer -= dt;
      if (bot.footWanderTimer <= 0) {
        bot.footWanderTimer = 1.8 + Math.random() * 1.4;
        const ang = Math.random() * Math.PI * 2;
        bot.footWalkTargetWx = parkWx + Math.cos(ang) * 3.5;
        bot.footWalkTargetWs = wrapTrackS(parkWs + Math.sin(ang) * 3.5);
      }
      walkTargetWx = bot.footWalkTargetWx;
      walkTargetWs = bot.footWalkTargetWs;
      desiredWalkSpeed = 3.0;
    }

    // Integrate smooth on-foot movement
    const dxW = walkTargetWx - footWx;
    const dsW = signedTrackDelta(walkTargetWs, footWs);
    const distW = Math.hypot(dxW, dsW);
    const maxSpeed = desiredWalkSpeed * slowMul;
    let targetVx = 0;
    let targetVs = 0;
    if (distW > 0.22) {
      const moveSpd = Math.min(maxSpeed, distW * 3.6);
      targetVx = (dxW / distW) * moveSpd;
      targetVs = (dsW / distW) * moveSpd;
    }

    const curVx = st.footVx ?? 0;
    const curVs = st.footVs ?? 0;
    const blend = 1 - Math.exp(-12.0 * dt);
    const nextVx = curVx + (targetVx - curVx) * blend;
    const nextVs = curVs + (targetVs - curVs) * blend;

    footWx += nextVx * dt;
    footWs = wrapTrackS(footWs + nextVs * dt);

    // Keep on-foot bot from walking onto the highway asphalt
    const latRoad = footWx - roadX(footWs);
    if (Math.abs(latRoad) < HIGHWAY_BLOCK_CLEARANCE - 0.5) {
      footWx = roadX(footWs) + (latRoad >= 0 ? 1 : -1) * (HIGHWAY_BLOCK_CLEARANCE - 0.5);
    }

    // Lightweight voxel collision pushout so bots never clip inside newly placed walls!
    let footWy = openWorldGroundY(footWx, footWs);
    if (voxels && voxels.getBlockCount() > 0) {
      const gx = Math.floor(footWx);
      const gz = wrapGridZ(Math.floor(footWs));
      const baseGy = Math.floor(footWy + 0.15);
      if (voxels.hasBlock(gx, baseGy, gz)) {
        // Push gently out of occupied cell toward nearest edge
        const fx = footWx - gx;
        const fs = footWs - Math.floor(footWs);
        const dLeft = fx;
        const dRight = 1 - fx;
        const dBack = fs;
        const dFront = 1 - fs;
        const minEdge = Math.min(dLeft, dRight, dBack, dFront);
        if (minEdge === dLeft) footWx = gx - 0.35;
        else if (minEdge === dRight) footWx = gx + 1.35;
        else if (minEdge === dBack) footWs = wrapTrackS(Math.floor(footWs) - 0.35);
        else footWs = wrapTrackS(Math.floor(footWs) + 1.35);
        footWy = openWorldGroundY(footWx, footWs);
      }
    }

    const actualSpeed = Math.hypot(nextVx, nextVs);
    const targetYaw =
      lookOverrideYaw !== null && actualSpeed < 1.2
        ? lookOverrideYaw
        : actualSpeed > 0.35
          ? Math.atan2(-nextVx, nextVs)
          : footYaw;
    footYaw += shortestAngleDelta(targetYaw, footYaw) * (1 - Math.exp(-11.0 * dt));

    st.footWx = footWx;
    st.footWy = footWy;
    st.footWs = footWs;
    st.footVx = nextVx;
    st.footVy = 0;
    st.footVs = nextVs;
    st.footGrounded = true;
    st.footYaw = footYaw;
    st.footWalkPhase = ((st.footWalkPhase ?? 0) + actualSpeed * dt * 2.15) % (Math.PI * 200);

    // Sync legacy road coords so minimap/radar/combat stays accurate
    st.s = local.s + signedTrackDelta(footWs, local.s);
    st.x = clamp(footWx - roadX(footWs), -180, 180);
    st.y = 0;
  }

  private tryViolentSmashNearbyBlock(
    bot: BotAgent,
    voxels: VoxelWorld,
    ctx: AiOpenWorldContext | undefined
  ): void {
    const st = bot.state;
    if (st.footWx === undefined || st.footWs === undefined || st.footWy === undefined) return;
    const baseGx = Math.floor(st.footWx);
    const baseGz = Math.floor(st.footWs);
    const baseGy = Math.floor(st.footWy);

    for (let dx = -3; dx <= 3; dx++) {
      for (let dz = -3; dz <= 3; dz++) {
        for (let dy = 0; dy <= 2; dy++) {
          const gx = baseGx + dx;
          const gy = baseGy + dy;
          const gz = wrapGridZ(baseGz + dz);
          const entry = voxels.getBlockEntry(gx, gy, gz);
          if (!entry) continue;
          // Only smash off-road blocks (and avoid smashing road ramps)
          if (entry.type === 9) continue;
          if (!isSafeBuildCell(gx, gz)) continue;
          // Prefer smashing other blocks rather than its own freshly placed foundation
          if (entry.ownerId === st.id && bot.placedBlocks.length < 6) continue;
          voxels.removeBlock(gx, gy, gz, false);
          st.footSwing = 0.26;
          st.footYaw = Math.atan2(
            -(gx + 0.5 - st.footWx),
            signedTrackDelta(gz + 0.5, st.footWs)
          );
          ctx?.onBotBreakBlock?.(st.id, st.name, gx, gy, gz);
          this.emitQuip(
            bot,
            ctx,
            '看我一棒砸碎这破砖！',
            'Smashing blocks to bits!'
          );
          return;
        }
      }
    }
  }

  private updateBotRacing(
    bot: BotAgent,
    dt: number,
    local: RiderRenderState,
    traffic: TrafficCar[],
    onBotHitPlayer: (dmg: number, knockX: number, attacker: RiderRenderState) => void,
    crates: readonly CrateHint[] | undefined,
    voxels: VoxelWorld | undefined,
    hasVoxels: boolean,
    onVoxelImpact: ((ev: VoxelVehicleImpact) => void) | undefined,
    openWorldCtx: AiOpenWorldContext | undefined
  ): void {
    const st = bot.state;
    const p = bot.profile;
    const pers = p.personality;

    sampleRoadFrame(st.s, this._frame);

    // Handle bot wipeout slide & recovery (also clamped against placed solid voxels!)
    if (st.crashed) {
      const prevCrashS = st.s;
      const prevCrashX = st.x;
      st.crashTimer += dt;
      st.speed = Math.max(0, st.speed - 25.0 * dt);
      st.vx *= Math.exp(-3.0 * dt);
      st.s += (st.speed / this._frame.tangentLen) * dt;
      st.x = clamp(st.x + st.vx * dt, -MAX_LATERAL, MAX_LATERAL);
      if (hasVoxels && voxels) {
        this.resolveBotVoxels(bot, prevCrashS, prevCrashX, voxels, onVoxelImpact, true);
      }

      const remountTime = st.enraged ? 1.65 : BOT_CRASH_DURATION;
      if (st.crashTimer >= remountTime) {
        st.crashed = false;
        st.crashTimer = 0;
        st.hp = p.deliveryRole ? DELIVERY_BOT_MAX_HP : NORMAL_BOT_MAX_HP;
        st.invulnTimer = st.enraged ? 1.1 : 1.6;
        st.vx = 0;
        st.lean = 0;
        st.x = clamp(st.x, -ROAD_HALF_WIDTH + 1.2, ROAD_HALF_WIDTH - 1.2);
        if (signedTrackDelta(st.s, local.s) < -34) {
          st.s = Math.max(0, local.s - 22);
        }
        st.speed = st.enraged
          ? clamp(local.speed * 0.96, 38, 56)
          : clamp(local.speed * 0.82, 18, 40);
      }
      return;
    }

    // Handle AV wand 3.0s limp collapse on ground: smoothly brake to 0, lock steering/accel/attack
    if (bot.wandCollapseTimer > 0) {
      const prevColS = st.s;
      const prevColX = st.x;
      st.nitroActive = false;
      st.attackSide = 0;
      st.attackPhase = 0;
      bot.attackTimer = 0;
      st.braking = st.speed > 0.5;
      st.speed = Math.max(0, st.speed - 32.0 * dt);
      st.vx *= Math.exp(-7.0 * dt);
      st.lean *= Math.exp(-6.0 * dt);
      st.s += (st.speed / this._frame.tangentLen) * dt;
      st.x = clamp(st.x + st.vx * dt, -MAX_LATERAL, MAX_LATERAL);
      st.wheelAngle = (st.wheelAngle + (st.speed / WHEEL_RADIUS) * dt) % (Math.PI * 2);
      if (hasVoxels && voxels) {
        this.resolveBotVoxels(bot, prevColS, prevColX, voxels, onVoxelImpact, true);
      } else if (st.y > 0) {
        st.y = Math.max(0, st.y - 8.0 * dt);
      }
      return;
    }

    const isDelivery = Boolean(p.deliveryRole);
    const isEnraged = Boolean(st.enraged);

    // Distance & threat sensing relative to local player
    const dsToPlayer = signedTrackDelta(local.s, st.s);
    const absDsPlayer = Math.abs(dsToPlayer);
    const dxToPlayer = local.x - st.x;
    const distToPlayer = Math.hypot(dxToPlayer, dsToPlayer);
    const localSwinging =
      local.attackSide !== 0 || (local.footSwing !== undefined && local.footSwing > 0);
    const playerOffRoad =
      Boolean(local.freeRoam || local.onFoot) &&
      Math.abs(this._playerAbs.wx - roadX(this._playerAbs.ws)) >= 14.5;

    // Timid bot gets spooked if player approaches within ~9m or swings nearby!
    if (pers === 'timid' && !local.crashed) {
      if (distToPlayer < 9.2 || (localSwinging && distToPlayer < 14.5)) {
        bot.spookedTimer = Math.max(bot.spookedTimer, 6.5);
      }
    }

    // Decide whether to leave the highway for Open-World Free-Roam / Exploration / Building!
    if (!isEnraged && bot.wandSlowTimer <= 0 && bot.modeCooldown <= 0) {
      const nearPlayerWindow = absDsPlayer < 95.0;
      if (pers === 'timid' && bot.spookedTimer > 0 && nearPlayerWindow) {
        const fleeSide: -1 | 1 = st.x >= local.x ? 1 : -1;
        const spot = this.findSafeSpotNear(st.s + 30, fleeSide, 26.0, st.id);
        this.enterFreeRoamMode(bot, 'flee', spot.wx, spot.ws, openWorldCtx);
        return;
      }
      if (pers === 'violent' && playerOffRoad && absDsPlayer < 65.0) {
        this.enterFreeRoamMode(
          bot,
          'chase',
          this._playerAbs.wx,
          this._playerAbs.ws,
          openWorldCtx
        );
        return;
      }
      if (nearPlayerWindow && voxels) {
        // Check probability weighted by personality (builder & kind pull off frequently!)
        const chance =
          pers === 'builder'
            ? 0.65
            : pers === 'kind'
              ? 0.45
              : pers === 'violent'
                ? 0.30
                : 0.25;
        if (Math.random() < chance) {
          const side: -1 | 1 = st.x >= 0 ? 1 : -1;
          const absLat = pers === 'builder' ? 21.0 : pers === 'kind' ? 23.0 : 25.0;
          const spot = this.findSafeSpotNear(st.s + 26, side, absLat, st.id);
          this.enterFreeRoamMode(bot, 'to-site', spot.wx, spot.ws, openWorldCtx);
          return;
        }
        bot.modeCooldown = pers === 'builder' ? 6.0 : 9.0;
      } else {
        bot.modeCooldown = 3.0;
      }
    }

    // Periodic duel engagement modulated by personality!
    bot.duelTimer -= dt;
    const duelRest = pers === 'violent' ? -2.0 : -5.5;
    if (bot.duelTimer <= duelRest) {
      bot.duelTimer =
        pers === 'violent'
          ? 4.2 + p.aggression * 2.2
          : pers === 'builder'
            ? 1.5
            : 0;
      bot.duelSide = st.x >= local.x ? 1 : -1;
    }
    const inDuel = isEnraged
      ? !local.crashed
      : pers === 'violent'
        ? bot.duelTimer > 0 && !local.crashed && local.speed > 10
        : pers === 'kind'
          ? bot.provokedTimer > 0 && !local.crashed
          : pers === 'timid'
            ? false
            : !isDelivery && bot.duelTimer > 0 && bot.provokedTimer > 0 && !local.crashed;

    // Gentle arcade rubber-banding (bots stay nearby for brawls, never slingshot past player!)
    const wave = Math.sin(this.time * p.waveFreq + p.wavePhase) * 14.0;
    const timidFleeOffset = pers === 'timid' && bot.spookedTimer > 0 ? 28.0 : 0;
    const desiredOffset = isEnraged
      ? 0.3
      : inDuel
        ? 0.5
        : p.baseOffsetS + wave + timidFleeOffset;
    const errS = signedTrackDelta(local.s + desiredOffset, st.s);

    let desiredSpeed: number;
    if (st.turboShieldTimer > 0) {
      desiredSpeed = 58.0;
    } else if (isEnraged) {
      desiredSpeed = clamp(local.speed * 0.96 + errS * 0.72, 42.0, 58.5);
    } else if (pers === 'timid' && bot.spookedTimer > 0) {
      // Timid panic speed burst away from player!
      desiredSpeed = clamp(local.speed + 10.0, 38.0, 50.0);
    } else if (isDelivery) {
      const calmBase = 37.0 + Math.sin(this.time * 0.4 + p.wavePhase) * 2.8;
      desiredSpeed = clamp(calmBase + clamp(errS * 0.05, -2.5, 3.0), 34.0, 40.5);
    } else if (local.speed < 6) {
      desiredSpeed = errS < -45 ? 12.0 : 20.0;
    } else {
      const cruiseBase =
        (pers === 'violent' ? 39.5 : 37.0) +
        Math.sin(this.time * 0.42 + p.wavePhase) * 3.8;
      const catchup = errS > 0 ? Math.min(8.5, errS * 0.25) : Math.max(-8.0, errS * 0.22);
      const pacedBase = Math.min(local.speed * 0.88 + 6.5, cruiseBase);
      desiredSpeed = clamp(pacedBase + catchup, 18.0, pers === 'violent' ? 49.0 : 47.0);
    }

    if (bot.wandSlowTimer > 0 && st.turboShieldTimer <= 0) {
      desiredSpeed *= WAND_SLOW_SPEED_MULT;
    }

    const speedDiff = desiredSpeed - st.speed;
    const maxAccel = bot.wandSlowTimer > 0 ? 14.0 : isEnraged ? 34.0 : 22.0;
    const maxDecel = bot.wandSlowTimer > 0 ? -44.0 : -30.0;
    const accel =
      speedDiff >= 0
        ? Math.min(maxAccel, speedDiff * 2.4)
        : Math.max(maxDecel, speedDiff * (bot.wandSlowTimer > 0 ? 4.5 : 2.8));
    const minBotSpeed = bot.wandSlowTimer > 0 ? 4.0 : 10.0;
    st.speed = Math.max(minBotSpeed, st.speed + accel * dt);
    st.braking = speedDiff < -7.0;
    st.nitroActive =
      bot.wandSlowTimer <= 0 &&
      (st.turboShieldTimer > 0 ||
        isEnraged ||
        (pers === 'timid' && bot.spookedTimer > 0 && distToPlayer < 16.0) ||
        (errS > 48.0 && local.speed > 40.0 && st.speed > 42.0));

    // Lane selection & traffic/voxel weaving
    bot.laneTimer -= dt;
    if (bot.laneTimer <= 0) {
      bot.laneTimer = isEnraged || pers === 'timid' ? 0.1 : 0.16;
      bot.targetX = this.chooseBestLateralX(
        bot,
        local,
        traffic,
        inDuel,
        crates,
        hasVoxels ? voxels : undefined
      );
    }

    // Immediate traffic evasion override
    for (let i = 0; i < traffic.length; i++) {
      const car = traffic[i];
      const isTruck = car.type === 4;
      const ds = signedTrackDelta(car.s, st.s);
      if (ds < (isTruck ? -4.5 : -2.2) || ds > (isTruck ? 32.0 : 26.0)) continue;
      const carX = car.x + car.bumpOffset;
      const avoidWidth = isTruck ? 2.35 : 1.85;
      if (Math.abs(carX - st.x) < avoidWidth) {
        const stepX = isTruck ? 3.8 : 3.3;
        if (carX > 3.5) {
          bot.targetX = carX - stepX;
        } else if (carX < -3.5) {
          bot.targetX = carX + stepX;
        } else {
          bot.targetX = st.x >= carX ? carX + stepX : carX - stepX;
        }
        bot.targetX = clamp(bot.targetX, -ROAD_HALF_WIDTH + 1.1, ROAD_HALF_WIDTH - 1.1);
        break;
      }
    }

    // PD lateral steering controller
    const latErr = bot.targetX - st.x;
    const maxLatV = isEnraged || (pers === 'timid' && bot.spookedTimer > 0) ? 11.5 : 8.5;
    const desiredVx = clamp(latErr * (isEnraged ? 5.6 : 4.4), -maxLatV, maxLatV);
    st.vx += (desiredVx - st.vx) * Math.min(1, dt * (isEnraged ? 9.5 : 7.5));

    // Polite separation from local player (kind & timid keep extra room; violent crowds aggressively!)
    const minSep = pers === 'kind' ? 2.1 : pers === 'timid' ? 2.8 : 1.1;
    if (!local.crashed && Math.abs(signedTrackDelta(st.s, local.s)) < 2.6) {
      const dxPlayer = st.x - local.x;
      const absDx = Math.abs(dxPlayer);
      if (absDx < minSep) {
        const push = dxPlayer >= 0 ? 1 : -1;
        st.vx += push * (pers === 'timid' ? 22.0 : 16.0) * dt;
      }
    }

    // Avoid overlapping other active highway bots
    for (let i = 0; i < this.bots.length; i++) {
      const other = this.bots[i];
      if (other === bot || !other.active || other.state.crashed || other.aiMode !== 'racing') {
        continue;
      }
      if (Math.abs(signedTrackDelta(st.s, other.state.s)) < 2.4) {
        const dxBot = st.x - other.state.x;
        if (Math.abs(dxBot) < 1.35) {
          const push = dxBot >= 0 ? 1 : -1;
          st.vx += push * 14.0 * dt;
        }
      }
    }

    // Integrate motion
    const prevS = st.s;
    const prevX = st.x;
    st.s += (st.speed / this._frame.tangentLen) * dt;
    st.x = clamp(st.x + st.vx * dt, -MAX_LATERAL, MAX_LATERAL);
    const targetLean = clamp((st.vx / 11.0) * 0.48, -0.5, 0.5);
    st.lean += (targetLean - st.lean) * Math.min(1, dt * 10.0);
    st.wheelAngle = (st.wheelAngle + (st.speed / WHEEL_RADIUS) * dt) % (Math.PI * 2);

    // Swept voxel block collision & material-based destruction (ZERO clipping!)
    if (hasVoxels && voxels) {
      this.resolveBotVoxels(bot, prevS, prevX, voxels, onVoxelImpact, false);
    } else if (st.y > 0) {
      st.y = Math.max(0, st.y - 8.0 * dt);
    }

    // Traffic side-bump protection for bots (including cargo trucks)
    for (let i = 0; i < traffic.length; i++) {
      const car = traffic[i];
      const isTruck = car.type === 4;
      const ds = signedTrackDelta(car.s, st.s);
      const halfL = isTruck ? 4.8 : 2.7;
      if (ds < -halfL || ds > halfL) continue;
      const carX = car.x + car.bumpOffset;
      const dx = st.x - carX;
      const halfW = isTruck ? 1.88 : 1.38;
      if (Math.abs(dx) < halfW) {
        const push = dx >= 0 ? 1 : -1;
        st.x = clamp(carX + push * (halfW + 0.12), -MAX_LATERAL, MAX_LATERAL);
        st.vx = push * 5.0;
        st.speed = Math.max(car.speed * 0.9, st.speed * 0.88);
      }
    }

    // Personality-governed melee attacks when riding side-by-side with player:
    // - violent: hunts and swings eagerly!
    // - kind: NEVER attacks unprovoked; only gently defends if recently hit (provokedTimer > 0) or enraged!
    // - timid: NEVER attacks!
    // - builder: only defends if provoked or enraged!
    const canAttack =
      isEnraged ||
      pers === 'violent' ||
      ((pers === 'kind' || pers === 'builder') && bot.provokedTimer > 0);
    const spec = WEAPONS[st.weapon];
    const effectiveReach = isEnraged ? 2.85 : spec.reach;
    if (
      canAttack &&
      st.attackSide === 0 &&
      bot.attackCooldown <= 0 &&
      !local.crashed &&
      local.invulnTimer <= 0
    ) {
      const dsPlayer = Math.abs(signedTrackDelta(st.s, local.s));
      const dxPlayer = local.x - st.x;
      const absDx = Math.abs(dxPlayer);
      if (dsPlayer < (isEnraged ? 3.1 : 2.6) && absDx >= 0.7 && absDx <= effectiveReach - 0.05) {
        const swingChance = isEnraged ? 1.0 : pers === 'violent' ? 0.78 : 0.42;
        if (Math.random() > swingChance) {
          bot.attackCooldown = 0.55;
        } else {
          st.attackSide = dxPlayer < 0 ? 1 : 2;
          st.attackPhase = 0;
          bot.attackTimer = 0;
          bot.didHitThisSwing = false;
          bot.attackCooldown = isEnraged
            ? 0.95
            : pers === 'violent'
              ? 1.35 + Math.random() * 0.45
              : 2.1 + Math.random() * 0.6;
        }
      }
    }

    if (st.attackSide !== 0) {
      bot.attackTimer += dt;
      st.attackPhase = Math.min(1, bot.attackTimer / spec.duration);

      if (!bot.didHitThisSwing && st.attackPhase >= 0.36 && st.attackPhase <= 0.68) {
        const reachInset = this.soloCombatAssist ? 0.23 : 0;
        const side = st.attackSide;
        const sideDist = side === 1 ? st.x - local.x : local.x - st.x;
        if (
          !local.crashed &&
          local.invulnTimer <= 0 &&
          Math.abs(signedTrackDelta(st.s, local.s)) < (isEnraged ? 3.3 : 2.9) - reachInset &&
          Math.abs(local.y - st.y) < 1.1 &&
          sideDist >= 0.45 &&
          sideDist <= effectiveReach - reachInset
        ) {
          bot.didHitThisSwing = true;
          const knockDir = side === 1 ? -1 : 1;
          const dmg = isEnraged
            ? 18
            : pers === 'kind'
              ? 7
              : st.weapon === 1
                ? 13
                : st.weapon === 2
                  ? 12
                  : 10;
          const knockX = knockDir * (isEnraged ? 11.0 : spec.knockback * 0.45);
          onBotHitPlayer(dmg, knockX, st);
        }
      }

      if (bot.attackTimer >= spec.duration) {
        st.attackSide = 0;
        st.attackPhase = 0;
        bot.attackTimer = 0;
      }
    }
  }

  private chooseBestLateralX(
    bot: BotAgent,
    local: RiderRenderState,
    traffic: TrafficCar[],
    inDuel: boolean,
    crates?: readonly CrateHint[],
    voxels?: VoxelWorld
  ): number {
    const st = bot.state;
    const pers = bot.profile.personality;
    let idealX: number = LANE_CENTERS[bot.profile.prefLane];
    const wantsCrate = (st.heldItems?.length ?? 0) < BOT_MAX_HELD_ITEMS;
    const nearPlayerS = Math.abs(signedTrackDelta(st.s, local.s));

    if (pers === 'timid' && (bot.spookedTimer > 0 || nearPlayerS < 10.0)) {
      // Timid swerves WIDE away from the player!
      const awaySign = st.x >= local.x ? 1 : -1;
      idealX = clamp(local.x + awaySign * 5.8, -ROAD_HALF_WIDTH + 1.2, ROAD_HALF_WIDTH - 1.2);
    } else if (pers === 'kind' && !bot.state.enraged && bot.provokedTimer <= 0 && nearPlayerS < 8.0) {
      // Kind politely yields space so it doesn't crowd the player
      if (Math.abs(idealX - local.x) < 2.6) {
        const yieldSign = local.x >= 0 ? -1 : 1;
        idealX = clamp(local.x + yieldSign * 3.4, -ROAD_HALF_WIDTH + 1.2, ROAD_HALF_WIDTH - 1.2);
      }
    } else if (inDuel && nearPlayerS < 16.0) {
      idealX = clamp(
        local.x + bot.duelSide * (pers === 'violent' ? 1.75 : 2.05),
        -ROAD_HALF_WIDTH + 1.2,
        ROAD_HALF_WIDTH - 1.2
      );
    }

    // Score each lane center plus ideal X for traffic clearance, placed roadblocks & nearby '?' crates
    let bestX = idealX;
    let bestScore = -1e9;

    for (let c = 0; c < 5; c++) {
      const candX = c < 4 ? LANE_CENTERS[c] : idealX;
      let score = -Math.abs(candX - idealX) * 1.4 - Math.abs(candX - st.x) * 0.45;

      // Gentle steering bias toward upcoming '?' mystery crates when safe
      if (wantsCrate && crates && crates.length > 0) {
        for (let k = 0; k < crates.length; k++) {
          const cr = crates[k];
          const ds = signedTrackDelta(cr.s, st.s);
          if (ds < 3.0 || ds > 44.0) continue;
          if (Math.abs(cr.x - candX) < 1.35) {
            score += 9.0 * (1.0 - ds / 44.0);
          }
        }
      }

      for (let i = 0; i < traffic.length; i++) {
        const car = traffic[i];
        const ds = signedTrackDelta(car.s, st.s);
        if (ds < -3.0 || ds > 46.0) continue;
        const carX = car.x + car.bumpOffset;
        const dx = Math.abs(carX - candX);
        if (dx < 2.2) {
          const proximity = 1.0 - clamp((ds + 3.0) / 49.0, 0, 1);
          score -= (28.0 + proximity * 75.0) * (1.0 - dx / 2.2);
        }
      }

      // Avoid tough placed voxel walls ahead in this lane
      if (voxels) {
        for (let dist = 2.0; dist <= 22.0; dist += 2.0) {
          const probeS = wrapTrackS(st.s + dist);
          const wx = roadX(probeS) + candX;
          const roadBase = roadY(probeS);
          const wgz = wrapGridZ(Math.floor(probeS));
          const minX = Math.floor(wx - 0.65);
          const maxX = Math.floor(wx + 0.65);
          const minY = Math.floor(roadBase + 0.1);
          const maxY = Math.floor(roadBase + 1.5);
          let blockedPenalty = 0;
          for (let gx = minX; gx <= maxX; gx++) {
            for (let gy = minY; gy <= maxY; gy++) {
              const bt = voxels.getBlock(gx, gy, wgz);
              if (bt === null) continue;
              const spec = BLOCK_SPEC_BY_ID[bt];
              if (spec.isRamp || spec.brittle) continue;
              blockedPenalty = Math.max(blockedPenalty, spec.maxHp >= 100 ? 95 : 55);
            }
          }
          if (blockedPenalty > 0) {
            const prox = 1.0 - (dist - 2.0) / 20.0;
            score -= blockedPenalty * (0.4 + prox * 0.8);
            break;
          }
        }
      }

      if (score > bestScore) {
        bestScore = score;
        bestX = candX;
      }
    }

    return clamp(bestX, -ROAD_HALF_WIDTH + 1.1, ROAD_HALF_WIDTH - 1.1);
  }

  private resolveBotVoxels(
    bot: BotAgent,
    prevS: number,
    prevX: number,
    voxels: VoxelWorld,
    onVoxelImpact: ((ev: VoxelVehicleImpact) => void) | undefined,
    isCrashedSlide: boolean
  ): void {
    const st = bot.state;
    const totalDs = st.s - prevS;
    const totalDx = st.x - prevX;
    const maxMove = Math.max(Math.abs(totalDs), Math.abs(totalDx));
    const subSteps = Math.max(1, Math.min(10, Math.ceil(maxMove / 0.45)));

    const mass = st.turboShieldTimer > 0 ? 1.85 : st.enraged ? 1.25 : 1.0;
    const preSpeed = st.speed;
    let finalSupportRelY = 0;

    let stepPrevS = prevS;
    let stepPrevX = prevX;

    for (let sub = 1; sub <= subSteps; sub++) {
      const curS = prevS + (totalDs * sub) / subSteps;
      const curX = prevX + (totalDx * sub) / subSteps;
      const ws = wrapTrackS(curS);
      const wx = roadX(ws) + curX;
      const roadBase = roadY(ws);
      const wy = roadBase + st.y;

      const minX = Math.floor(wx - 0.52);
      const maxX = Math.floor(wx + 0.52);
      const minS = Math.floor(ws - 0.85);
      const maxS = Math.floor(ws + 0.85);
      const minY = Math.floor(Math.min(roadBase, wy) - 0.5);
      const maxY = Math.floor(wy + 1.45);

      let highestSupport = roadBase;
      let survivedFront = false;
      let survivedAny = false;
      let destroyedAny = false;
      let minRetention = 1.0;
      let hitGx = 0;
      let hitGs = 0;
      let hitDistSq = Infinity;

      const prevWs = wrapTrackS(stepPrevS);

      for (let gx = minX; gx <= maxX; gx++) {
        for (let gs = minS; gs <= maxS; gs++) {
          const wgz = wrapGridZ(gs);
          for (let gy = minY; gy <= maxY; gy++) {
            const bt = voxels.getBlock(gx, gy, wgz);
            if (bt === null) continue;
            const spec = BLOCK_SPEC_BY_ID[bt];
            const topY = gy + 1;

            if (spec.isRamp) {
              if (topY <= wy + 1.15 && topY > highestSupport) {
                highestSupport = topY;
              }
              continue;
            }

            if (wy >= topY - 0.22) {
              if (topY > highestSupport) highestSupport = topY;
              continue;
            }

            if (topY <= wy + 0.12 || gy >= wy + 1.45) continue;

            // Overlapping blocking voxel!
            const ovX = Math.min(wx + 0.52, gx + 1) - Math.max(wx - 0.52, gx);
            const ovS = Math.min(ws + 0.85, gs + 1) - Math.max(ws - 0.85, gs);
            if (ovX <= 0.001 || ovS <= 0.001) continue;

            if (bot.voxelHitCooldown <= 0 && !isCrashedSlide) {
              const impactForce = mass * Math.max(preSpeed, 8);
              const res = voxels.damageBlock(gx, gy, wgz, impactForce);
              onVoxelImpact?.({
                gx,
                gy,
                gz: wgz,
                type: bt,
                destroyed: res.destroyed,
                remainingHp: res.remainingHp,
                maxHp: res.maxHp,
                impactForce,
                source: 'bot',
                vehicleSpeed: preSpeed,
              });
              if (res.destroyed) {
                destroyedAny = true;
                if (spec.breakSpeedRetention < minRetention) {
                  minRetention = spec.breakSpeedRetention;
                }
                continue;
              }
            }

            survivedAny = true;
            const wasBeforeS = prevWs + 0.85 <= gs + 0.08;
            const isFront = wasBeforeS || ovS <= ovX;
            const d2 = (wx - (gx + 0.5)) ** 2 + (ws - (gs + 0.5)) ** 2;
            const score = isFront ? d2 : d2 + 1000;
            if (score < hitDistSq) {
              hitDistSq = score;
              hitGx = gx;
              hitGs = gs;
              survivedFront = isFront;
            }
          }
        }
      }

      finalSupportRelY = Math.max(0, highestSupport - roadBase);

      if (destroyedAny) {
        st.speed = Math.max(8, st.speed * minRetention);
        const wobbleDir = (bot.profile.colorIdx & 1) === 0 ? 1 : -1;
        st.vx = clamp(st.vx + wobbleDir * (1.0 - minRetention) * 10.0, -14, 14);
      }

      if (survivedAny) {
        bot.voxelHitCooldown = 0.4;
        const pushDir = wx >= hitGx + 0.5 ? 1 : -1;

        if (survivedFront) {
          const targetWs = hitGs - 0.88;
          const deltaS = signedTrackDelta(targetWs, ws);
          st.s = Math.min(stepPrevS, curS + deltaS);
          st.x = curX;
          if (!isCrashedSlide && preSpeed > 24 && st.turboShieldTimer <= 0) {
            st.speed = 0;
            st.vx = pushDir * 5.0;
            st.crashed = true;
            st.crashTimer = 0;
            st.nitroActive = false;
            st.braking = false;
          } else {
            st.speed = 0;
            st.vx = clamp(pushDir * 7.5, -14, 14);
            bot.targetX = clamp(
              st.x + pushDir * 3.0,
              -ROAD_HALF_WIDTH + 1.1,
              ROAD_HALF_WIDTH - 1.1
            );
          }
        } else {
          const targetWx = pushDir < 0 ? hitGx - 0.56 : hitGx + 1.56;
          st.s = curS;
          st.x = clamp(targetWx - roadX(ws), -MAX_LATERAL, MAX_LATERAL);
          st.speed *= 0.68;
          st.vx = clamp(pushDir * 7.5, -14, 14);
        }
        return;
      }

      stepPrevS = curS;
      stepPrevX = curX;
    }

    if (finalSupportRelY > st.y) {
      st.y = Math.min(finalSupportRelY, st.y + 1.15);
    } else if (st.y > finalSupportRelY) {
      st.y = Math.max(finalSupportRelY, st.y - 0.35);
    }
  }
}
