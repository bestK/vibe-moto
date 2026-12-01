// ============================================================================
// Genex Snowball (Roll. Smash. Grow.) — 1:1 Tuned Config, Formulas & Tiers
// ============================================================================

export type SnowMapMode = 'village' | 'lake' | 'rush';

export type PropType =
  | 'snowman'       // headstone (12 kg)
  | 'presents'      // cross (12 kg)
  | 'gingerbread'   // skeleton / penguin (12 kg, mobile)
  | 'sprite'        // ghost / ice light (12 kg, mobile)
  | 'fence'         // fence / fish rack (30 kg)
  | 'lamp'          // lantern / lantern pole (30 kg)
  | 'reindeer'      // obelisk / ice swan (150 / 250 kg)
  | 'fir'           // tree / shanty (300 kg)
  | 'nutcracker'    // angel / frozen boat (600 kg)
  | 'cottage'       // crypt / fisher cottage (1500 kg)
  | 'bellTower'     // bellTower / lighthouse (4000 kg)
  | 'icePalace'     // greatCrypt / iceHeart (12000 kg - Finale Goal!)
  | 'frostGiant';   // jackStatue (30000 kg - Secret Boss)

export type BreakStyle =
  | 'snow'
  | 'wood'
  | 'ice'
  | 'glass'
  | 'stone'
  | 'sprite'
  | 'cottage'
  | 'tower'
  | 'finale';

export interface PropSpec {
  type: PropType;
  labelEn: string;
  labelZh: string;
  gate: number;
  gain: number;
  fades: boolean;
  radius: number;
  height: number;
  breakStyle: BreakStyle;
  chunkGain: number;
  chunks: number;
  shout: string;
  feedEn: string;
  feedZh: string;
  isBox?: boolean;
  hx?: number;
  hz?: number;
}

export interface TierUnlockSpec {
  gate: number;
  labelEn: string;
  labelZh: string;
  pluralEn: string;
  epitaphEn: string;
  epitaphZh: string;
}

export interface RoomGameplayTuning {
  mapMode: SnowMapMode;
  matchDurationSec: number;
  goalMass: number;
  worldRadius: number;
  botCount: number;
  gainMultiplier: number;
  snowHarvestMultiplier: number;
  hasIceLake: boolean;
  omenFrequencyScale: number;
  goalNameEn: string;
  goalNameZh: string;
}

export const GOAL_MASS = 12_000;
export const START_MASS = 12;
export const MATCH_DURATION_VILLAGE = 270; // 4:30 exact Genex night length
export const MATCH_DURATION_RUSH = 180;    // 3:00 high-octane rush

// Flare (boost) tuning — exact Genex numbers
export const FLARE_SPEED_MULT = 1.5;
export const FLARE_ACCEL_MULT = 1.8;
export const FLARE_DRAIN_PER_SEC = 1 / 4.8;
export const FLARE_REGEN_PER_SEC = 1 / 6.0;
export const FLARE_RECOVER_THRESHOLD = 0.1;

// PvP Clash & Burst tuning — exact Genex numbers
export const PVP_RESTITUTION = 0.45;
export const PVP_KNOCKBACK = 0.75;
export const PVP_HOP = 0.14;
export const PVP_HOP_MAX = 5.0;
export const PVP_LOCKOUT = 0.55;
export const PVP_FREE_BELOW = 0.22;
export const PVP_BURST_AT = 0.78;
export const RESPAWN_KEEP_SHARE = 0.4;
export const RESPAWN_DELAY_SEC = 2.6;
export const SAFE_SPAWN_SEC = 3.0;

// Bell tower shockwave (toll) — exact Genex numbers
export const TOLL_RADIUS = 30;
export const TOLL_SHOVE = 15;
export const TOLL_HOP = 4.5;
export const TOLL_REF_MASS = 4000;

// Snowball growth curve constants — exact Genex numbers
const APPETITE_MASS = 600;
const APPETITE_EXP = 1.0;
const RELEVANCE_EXP = 0.6;
const RELEVANCE_FLOOR = 0.05;
const BULK_MASS = 1500;
const BULK_EARLY_EXP = 1.2;
const BULK_EXP = 0.8;
const SATE_MASS = 12_000;
const SATE_EXP = 0.25;

// Palette — exact Genex winter night palette
export const WINTER_PALETTE = {
  night: 0x0b1428,
  skyTop: 0x071022,
  skyLow: 0x1a2c4a,
  fog: 0x162540,
  moonLight: 0xb9d4ff,
  candleLight: 0xffc66b,
  lanternLight: 0xffb04a,
  auroraGreen: 0x49f2b0,
  auroraViolet: 0x8a6bff,
  snowLit: 0xeef5ff,
  snowShade: 0x9fb8df,
  ice: 0x8fe8ff,
  iceDeep: 0x1b456b,
  holly: 0xd8343f,
  pine: 0x245942,
  gold: 0xffd27a,
};

export const SNOWBALL_SCARF_COLORS = [
  '#2ee6d6',
  '#ff6b8b',
  '#ffb84d',
  '#45b6ff',
  '#a78bfa',
  '#35e07b',
  '#f472b6',
  '#facc15',
  '#fb923c',
  '#38bdf8',
  '#e879f9',
  '#4ade80',
];

export const BOT_NAMES = [
  'FrostByte',
  'Polaris',
  'BuzzyBat',
  'Mochi',
  'Skadi',
  'Icicle',
  'YetiKing',
  'Blizzard',
  'SnowFox',
  'Tundra',
  'Nordic',
  'Glacier',
  'Pippin',
  'Waffles',
  'Boreal',
  'Pebbles',
  'Koko',
  'Lumi',
];

export const VILLAGE_PROP_SPECS: Record<PropType, PropSpec> = {
  snowman: {
    type: 'snowman',
    labelEn: 'Snowman',
    labelZh: '雪人',
    gate: 12,
    gain: 4,
    fades: true,
    radius: 0.45,
    height: 1.25,
    breakStyle: 'snow',
    chunkGain: 0.35,
    chunks: 4,
    shout: 'POOF!',
    feedEn: '{who} toppled a snowman',
    feedZh: '{who} 撞翻了一个雪人',
  },
  presents: {
    type: 'presents',
    labelEn: 'Stack of presents',
    labelZh: '礼物堆',
    gate: 12,
    gain: 3.5,
    fades: true,
    radius: 0.42,
    height: 1.25,
    breakStyle: 'wood',
    chunkGain: 0.35,
    chunks: 3,
    shout: 'UNWRAPPED!',
    feedEn: '{who} unwrapped a stack of presents',
    feedZh: '{who} 撞散了一堆礼物',
  },
  gingerbread: {
    type: 'gingerbread',
    labelEn: 'Gingerbread man',
    labelZh: '姜饼人',
    gate: 12,
    gain: 14,
    fades: false,
    radius: 0.48,
    height: 1.7,
    breakStyle: 'wood',
    chunkGain: 0.7,
    chunks: 5,
    shout: 'CRUNCH!',
    feedEn: '{who} crumbled a gingerbread man',
    feedZh: '{who} 碾碎了一个姜饼人',
  },
  sprite: {
    type: 'sprite',
    labelEn: 'Snow sprite',
    labelZh: '雪精灵',
    gate: 12,
    gain: 9,
    fades: false,
    radius: 0.72,
    height: 2.2,
    breakStyle: 'sprite',
    chunkGain: 0,
    chunks: 0,
    shout: 'WHOOSH!',
    feedEn: '{who} scattered a snow sprite',
    feedZh: '{who} 冲散了一只雪精灵',
  },
  fence: {
    type: 'fence',
    labelEn: 'Picket fence',
    labelZh: '木栅栏',
    gate: 30,
    gain: 8,
    fades: false,
    radius: 0.75,
    height: 1.4,
    breakStyle: 'wood',
    chunkGain: 0.7,
    chunks: 4,
    shout: 'CRACK!',
    feedEn: '{who} flattened a picket fence',
    feedZh: '{who} 碾平了木栅栏',
    isBox: true,
    hx: 1.3,
    hz: 0.22,
  },
  lamp: {
    type: 'lamp',
    labelEn: 'Street lamp',
    labelZh: '暖光路灯',
    gate: 30,
    gain: 10,
    fades: false,
    radius: 0.38,
    height: 3.4,
    breakStyle: 'glass',
    chunkGain: 0.75,
    chunks: 3,
    shout: 'TINKLE!',
    feedEn: '{who} put out a street lamp',
    feedZh: '{who} 撞灭了一盏路灯',
  },
  reindeer: {
    type: 'reindeer',
    labelEn: 'Ice reindeer',
    labelZh: '冰驯鹿',
    gate: 150,
    gain: 40,
    fades: false,
    radius: 1.15,
    height: 4.4,
    breakStyle: 'ice',
    chunkGain: 2.8,
    chunks: 5,
    shout: 'SHATTER!',
    feedEn: '{who} shattered an ice reindeer',
    feedZh: '{who} 撞碎了冰雕驯鹿',
  },
  fir: {
    type: 'fir',
    labelEn: 'Christmas fir',
    labelZh: '圣诞冷杉',
    gate: 300,
    gain: 60,
    fades: false,
    radius: 1.1,
    height: 8.2,
    breakStyle: 'wood',
    chunkGain: 4.0,
    chunks: 5,
    shout: 'TIMBER!',
    feedEn: '{who} felled a Christmas fir',
    feedZh: '{who} 撞倒了圣诞冷杉',
  },
  nutcracker: {
    type: 'nutcracker',
    labelEn: 'Nutcracker',
    labelZh: '胡桃夹子',
    gate: 600,
    gain: 90,
    fades: false,
    radius: 1.25,
    height: 4.5,
    breakStyle: 'wood',
    chunkGain: 6.5,
    chunks: 5,
    shout: 'NUTS!',
    feedEn: '{who} cracked a nutcracker',
    feedZh: '{who} 碾碎了胡桃夹子',
  },
  cottage: {
    type: 'cottage',
    labelEn: 'Village cottage',
    labelZh: '童话木屋',
    gate: 1500,
    gain: 130,
    fades: false,
    radius: 4.2,
    height: 8.2,
    breakStyle: 'cottage',
    chunkGain: 10,
    chunks: 9,
    shout: 'CRASH!',
    feedEn: '{who} flattened a village cottage',
    feedZh: '{who} 推平了一座童话木屋',
    isBox: true,
    hx: 3.4,
    hz: 4.2,
  },
  bellTower: {
    type: 'bellTower',
    labelEn: 'Bell tower',
    labelZh: '钟楼',
    gate: 4000,
    gain: 420,
    fades: false,
    radius: 3.0,
    height: 17.0,
    breakStyle: 'tower',
    chunkGain: 26,
    chunks: 7,
    shout: 'DOOONG!',
    feedEn: '{who} brought down a bell tower',
    feedZh: '{who} 推倒了一座钟楼',
    isBox: true,
    hx: 2.6,
    hz: 2.6,
  },
  icePalace: {
    type: 'icePalace',
    labelEn: 'The Ice Palace',
    labelZh: '水晶冰宫',
    gate: GOAL_MASS,
    gain: 0,
    fades: false,
    radius: 11.0,
    height: 24.0,
    breakStyle: 'finale',
    chunkGain: 0,
    chunks: 0,
    shout: 'THE PALACE FALLS!',
    feedEn: '{who} brought down the Ice Palace!',
    feedZh: '{who} 推倒了水晶冰宫！',
    isBox: true,
    hx: 8.8,
    hz: 11.5,
  },
  frostGiant: {
    type: 'frostGiant',
    labelEn: 'Frost Giant Statue',
    labelZh: '冰霜巨人像',
    gate: 30_000,
    gain: 2500,
    fades: false,
    radius: 6.5,
    height: 24.0,
    breakStyle: 'tower',
    chunkGain: 0,
    chunks: 0,
    shout: 'IT WAKES!',
    feedEn: '{who} shattered the Frost Giant!',
    feedZh: '{who} 击碎了冰霜巨人像！',
  },
};

export const LAKE_PROP_OVERRIDES: Partial<Record<PropType, Partial<PropSpec>>> = {
  gingerbread: {
    labelEn: 'Penguin',
    labelZh: '冰原企鹅',
    shout: 'SQUAWK!',
    feedEn: '{who} sent a penguin flying',
    feedZh: '{who} 撞飞了一只企鹅',
  },
  sprite: {
    labelEn: 'Ice light',
    labelZh: '极光冰灵',
    shout: 'WHOOSH!',
    feedEn: '{who} scattered an ice light',
    feedZh: '{who} 冲散了极光冰灵',
  },
  fence: {
    labelEn: 'Fish rack',
    labelZh: '晒鱼架',
    shout: 'CRACK!',
    feedEn: '{who} flattened a fish rack',
    feedZh: '{who} 压垮了晒鱼架',
  },
  lamp: {
    labelEn: 'Lantern pole',
    labelZh: '冰湖灯杆',
    shout: 'TINKLE!',
    feedEn: '{who} knocked out a lantern pole',
    feedZh: '{who} 撞倒了冰湖灯杆',
  },
  reindeer: {
    labelEn: 'Ice swan',
    labelZh: '冰天鹅',
    gate: 180,
    gain: 52,
    shout: 'SHATTER!',
    feedEn: '{who} shattered an ice swan',
    feedZh: '{who} 撞碎了冰天鹅',
  },
  fir: {
    labelEn: 'Ice-fishing shanty',
    labelZh: '冰钓木棚',
    shout: 'CRASH!',
    feedEn: '{who} flattened an ice-fishing shanty',
    feedZh: '{who} 推翻了冰钓木棚',
  },
  nutcracker: {
    labelEn: 'Frozen fishing boat',
    labelZh: '冰封渔船',
    shout: 'SHIPWRECK!',
    feedEn: '{who} smashed a frozen boat loose',
    feedZh: '{who} 撞碎了冰封渔船',
  },
  cottage: {
    labelEn: "Fisher's cottage",
    labelZh: '渔夫木屋',
    shout: 'CRASH!',
    feedEn: "{who} flattened a fisher's cottage",
    feedZh: '{who} 推平了渔夫木屋',
  },
  bellTower: {
    labelEn: 'Lighthouse',
    labelZh: '极光灯塔',
    shout: 'HOOOONK!',
    feedEn: '{who} toppled a lighthouse',
    feedZh: '{who} 推倒了极光灯塔',
  },
  icePalace: {
    labelEn: 'The Ice Heart',
    labelZh: '极光冰心圣殿',
    shout: 'THE HEART BREAKS!',
    feedEn: '{who} shattered the Ice Heart!',
    feedZh: '{who} 击碎了极光冰心圣殿！',
    isBox: false,
    radius: 10.5,
  },
};

export function getPropSpec(type: PropType, mode: SnowMapMode): PropSpec {
  const base = VILLAGE_PROP_SPECS[type];
  if (mode === 'lake' && LAKE_PROP_OVERRIDES[type]) {
    return { ...base, ...LAKE_PROP_OVERRIDES[type] };
  }
  return base;
}

export const VILLAGE_TIERS: readonly TierUnlockSpec[] = [
  {
    gate: 12,
    labelEn: 'Snowmen & presents',
    labelZh: '雪人与礼物堆',
    pluralEn: 'SNOWMEN',
    epitaphEn: 'Small enough for snowmen. Not yet for the fences.',
    epitaphZh: '先滚雪人和礼物堆，积蓄重量撞碎木栅栏。',
  },
  {
    gate: 30,
    labelEn: 'Fences & street lamps',
    labelZh: '木栅栏与路灯',
    pluralEn: 'FENCES',
    epitaphEn: 'Heavy enough for fences. Not yet for ice reindeer.',
    epitaphZh: '已可碾碎木栅栏与路灯，冲向 150kg 冰驯鹿！',
  },
  {
    gate: 150,
    labelEn: 'Ice reindeer',
    labelZh: '冰雕驯鹿',
    pluralEn: 'ICE REINDEER',
    epitaphEn: 'The ice reindeer give way. The tall firs do not.',
    epitaphZh: '冰驯鹿已可撞碎，继续滚向 300kg 圣诞冷杉！',
  },
  {
    gate: 300,
    labelEn: 'Christmas firs',
    labelZh: '圣诞冷杉',
    pluralEn: 'FIRS',
    epitaphEn: 'The firs bow to you. The nutcrackers stand firm.',
    epitaphZh: '圣诞冷杉任你碾倒，目标 600kg 胡桃夹子！',
  },
  {
    gate: 600,
    labelEn: 'Nutcrackers',
    labelZh: '胡桃夹子',
    pluralEn: 'NUTCRACKERS',
    epitaphEn: 'Heavy enough for nutcrackers. Not yet for cottages.',
    epitaphZh: '胡桃夹子不堪一击，准备 1,500kg 推平童话木屋！',
  },
  {
    gate: 1500,
    labelEn: 'Village cottages',
    labelZh: '童话木屋',
    pluralEn: 'COTTAGES',
    epitaphEn: 'The cottages tremble. The bell towers do not.',
    epitaphZh: '童话木屋已可推平，冲向 4,000kg 钟楼！',
  },
  {
    gate: 4000,
    labelEn: 'Bell towers',
    labelZh: '村落钟楼',
    pluralEn: 'BELL TOWERS',
    epitaphEn: 'The bells fall silent. The Ice Palace waits on the hill.',
    epitaphZh: '钟楼轰然倒塌，山巅水晶冰宫 (12,000kg) 就在眼前！',
  },
  {
    gate: GOAL_MASS,
    labelEn: 'The Ice Palace',
    labelZh: '水晶冰宫',
    pluralEn: 'THE ICE PALACE',
    epitaphEn: 'Nothing stands between you and the Ice Palace!',
    epitaphZh: '冲上山巅，撞碎水晶冰宫夺取终局胜利！',
  },
];

export const LAKE_TIERS: readonly TierUnlockSpec[] = [
  {
    gate: 12,
    labelEn: 'Snowmen & penguins',
    labelZh: '雪人与企鹅',
    pluralEn: 'SNOWMEN',
    epitaphEn: 'Small enough for snowmen. Not yet for fish racks.',
    epitaphZh: '先撞雪人与企鹅，小心湖面薄冰！',
  },
  {
    gate: 30,
    labelEn: 'Fish racks & lamps',
    labelZh: '晒鱼架与灯杆',
    pluralEn: 'FISH RACKS',
    epitaphEn: 'Heavy enough for fish racks. Not yet for ice swans.',
    epitaphZh: '已可碾平晒鱼架与灯杆，冲向 180kg 冰天鹅！',
  },
  {
    gate: 180,
    labelEn: 'Ice swans',
    labelZh: '冰天鹅',
    pluralEn: 'ICE SWANS',
    epitaphEn: 'The ice swans shatter. The shanties hold fast.',
    epitaphZh: '冰天鹅应声碎裂，冲向 300kg 冰钓木棚！',
  },
  {
    gate: 300,
    labelEn: 'Fishing shanties',
    labelZh: '冰钓木棚',
    pluralEn: 'SHANTIES',
    epitaphEn: 'The shanties topple. Frozen boats hold fast.',
    epitaphZh: '冰钓木棚已可撞碎，注意超重不要久留薄冰区！',
  },
  {
    gate: 600,
    labelEn: 'Frozen boats',
    labelZh: '冰封渔船',
    pluralEn: 'FROZEN BOATS',
    epitaphEn: 'Heavy enough for frozen boats. Not yet for cottages.',
    epitaphZh: '碾碎冰封渔船，准备 1,500kg 推平渔夫木屋！',
  },
  {
    gate: 1500,
    labelEn: "Fisher's cottages",
    labelZh: '渔夫木屋',
    pluralEn: 'COTTAGES',
    epitaphEn: 'The cottages tremble. The lighthouses stand tall.',
    epitaphZh: '渔夫木屋已可推平，冲向 4,000kg 极光灯塔！',
  },
  {
    gate: 4000,
    labelEn: 'Lighthouses',
    labelZh: '极光灯塔',
    pluralEn: 'LIGHTHOUSES',
    epitaphEn: 'The lighthouses go dark. The Ice Heart awaits.',
    epitaphZh: '灯塔熄灭！沿厚冰堤道直冲湖心冰心圣殿！',
  },
  {
    gate: GOAL_MASS,
    labelEn: 'The Ice Heart',
    labelZh: '极光冰心圣殿',
    pluralEn: 'THE ICE HEART',
    epitaphEn: 'Roll to the center island and shatter the Ice Heart!',
    epitaphZh: '冲向湖心岛，击碎极光冰心圣殿！',
  },
];

export function getTiersForMode(mode: SnowMapMode): readonly TierUnlockSpec[] {
  return mode === 'lake' ? LAKE_TIERS : VILLAGE_TIERS;
}

export function getRoomTuning(roomId: string): RoomGameplayTuning {
  if (roomId === 'snow-2') {
    return {
      mapMode: 'lake',
      matchDurationSec: MATCH_DURATION_VILLAGE,
      goalMass: GOAL_MASS,
      worldRadius: 215,
      botCount: 14,
      gainMultiplier: 1.15,
      snowHarvestMultiplier: 1.65,
      hasIceLake: true,
      omenFrequencyScale: 1.0,
      goalNameEn: 'The Ice Heart',
      goalNameZh: '极光冰心圣殿',
    };
  }
  if (roomId === 'snow-3') {
    return {
      mapMode: 'rush',
      matchDurationSec: MATCH_DURATION_RUSH,
      goalMass: GOAL_MASS,
      worldRadius: 205,
      botCount: 16,
      gainMultiplier: 1.55,
      snowHarvestMultiplier: 1.5,
      hasIceLake: false,
      omenFrequencyScale: 1.65,
      goalNameEn: 'The Ice Palace',
      goalNameZh: '水晶冰宫',
    };
  }
  return {
    mapMode: 'village',
    matchDurationSec: MATCH_DURATION_VILLAGE,
    goalMass: GOAL_MASS,
    worldRadius: 212,
    botCount: 14,
    gainMultiplier: 1.12,
    snowHarvestMultiplier: 1.25,
    hasIceLake: false,
    omenFrequencyScale: 1.0,
    goalNameEn: 'The Ice Palace',
    goalNameZh: '水晶冰宫',
  };
}

// ============================================================================
// Exact Genex Physics & Growth Math
// ============================================================================

export function massToRadius(mass: number): number {
  return 0.8 * Math.cbrt(Math.max(1, mass) / 12);
}

export function radiusToMaxSpeed(radius: number): number {
  return 7.6 + 2.0 * Math.min(radius, 4) + 1.2 * Math.max(0, Math.min(radius, 9) - 4);
}

export function radiusToAccel(radius: number): number {
  return Math.max(11, 32 / Math.pow(Math.max(0.4, radius) / 0.8, 0.3));
}

function appetiteFactor(mass: number): number {
  return 1 + Math.pow(Math.max(0, mass) / APPETITE_MASS, APPETITE_EXP);
}

/** Exact Genex smash gain curve — scales smoothly from 12 kg to 12,000+ kg */
export function computeSmashGain(spec: PropSpec, ballMass: number, roomMult = 1): number {
  if (spec.gain <= 0) return 0;
  let raw: number;
  if (spec.fades) {
    raw = spec.gain * Math.pow(Math.min(1, spec.gate / Math.max(1, ballMass)), RELEVANCE_EXP);
  } else {
    const bulkRatio = ballMass / Math.max(BULK_MASS, spec.gate);
    if (bulkRatio < 1) {
      const overRatio = Math.max(1, ballMass / Math.max(1, spec.gate));
      const relevance = Math.max(RELEVANCE_FLOOR, Math.pow(overRatio, -RELEVANCE_EXP));
      const base = spec.gain * (appetiteFactor(ballMass) / appetiteFactor(spec.gate)) * relevance;
      raw = Math.max(base, spec.gain * Math.pow(bulkRatio, BULK_EARLY_EXP));
    } else {
      const sateRatio = Math.max(1, ballMass / SATE_MASS);
      raw = spec.gain * Math.pow(bulkRatio, BULK_EXP) * Math.pow(sateRatio, SATE_EXP - BULK_EXP);
    }
  }
  return Math.max(1, Math.round(raw * roomMult));
}

/** Speed slow-down fraction when smashing an object */
export function computeSmashDrag(spec: PropSpec, ballMass: number): number {
  const ratio = spec.gate / Math.max(1, ballMass);
  const extra =
    spec.type === 'cottage' || spec.type === 'bellTower'
      ? 0.12
      : spec.type === 'nutcracker' || spec.type === 'fir'
        ? 0.04
        : 0;
  return Math.min(0.46, ratio * 0.36 + extra);
}

/** Mass loss when bonking a too-heavy object or wall */
export function computeBonkLoss(ballMass: number, impactSpeed: number, isWall = false): number {
  if (impactSpeed < 5) return 0;
  return ballMass * Math.min(0.1, 0.009 * (impactSpeed - 5)) * (isWall ? 0.5 : 1);
}

/** PvP share factor based on approach speed */
export function pvpApproachShare(approachA: number, approachB: number, refSpeed: number): number {
  const pad = 0.18 * refSpeed;
  const a = Math.max(0, approachA);
  const b = Math.max(0, approachB);
  return Math.min(0.85, Math.max(0.15, (a + pad) / (a + b + 2 * pad)));
}

/** PvP mass loss dealt to victim by attacker */
export function computePvpDamage(
  victimMass: number,
  attackerMass: number,
  closingSpeed: number,
  refSpeed: number,
  attackerShare: number
): number {
  const normSpeed = closingSpeed / Math.max(4, refSpeed);
  if (normSpeed <= PVP_FREE_BELOW || victimMass <= 0 || attackerMass <= 0) return 0;
  const speedPart = (normSpeed - PVP_FREE_BELOW) / (1 - PVP_FREE_BELOW);
  const baseFrac = Math.min(0.55, 0.3 * Math.pow(speedPart, 1.2));
  const massRatio = attackerMass / victimMass;
  const massFactor = Math.min(1.7, Math.max(0.55, Math.pow(massRatio, 0.3)));
  const shareBoost = 1.65 * attackerShare;
  const clampFactor = Math.min(1, 2 * attackerShare) * Math.min(1, massRatio);
  return victimMass * Math.min(0.95, baseFrac * massFactor * shareBoost * Math.max(0.12, clampFactor));
}

/** Instant crush check when a much heavier ball slams a smaller one */
export function isInstantCrush(victimMass: number, attackerMass: number, closingSpeed: number): boolean {
  const ref = radiusToMaxSpeed(massToRadius(attackerMass));
  return attackerMass >= 150 && attackerMass > victimMass * 3.2 && closingSpeed > ref * 0.3;
}

/** Respawn mass after burst/plunge */
export function computeRespawnMass(mass: number): number {
  return Math.max(START_MASS, mass * RESPAWN_KEEP_SHARE);
}

/** Object respawn delay in seconds */
export function propRespawnSec(type: PropType, rand01: number): number {
  const baseTable: Partial<Record<PropType, number>> = {
    snowman: 10,
    presents: 10,
    fence: 12,
    lamp: 13,
    reindeer: 16,
    fir: 19,
    nutcracker: 20,
    cottage: 26,
    bellTower: 32,
  };
  const base = baseTable[type];
  if (base === undefined) return Infinity;
  return base * (0.75 + 0.5 * rand01);
}

export function formatKg(mass: number): string {
  const n = Math.round(Math.max(0, mass));
  return n.toLocaleString('en-US');
}
