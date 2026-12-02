import { isWeaponType, type WeaponType } from './types';

export type BikeModId = 'engine' | 'nitroTank' | 'crashBar' | 'tires';

export const MAX_BIKE_MOD_LEVEL = 3;

export interface BikeModSpec {
  id: BikeModId;
  zhName: string;
  enName: string;
  zhDesc: string;
  enDesc: string;
  zhStat: string;
  enStat: string;
  prices: readonly [number, number, number];
  accent: string;
  icon: 'flame' | 'bolt' | 'shield' | 'bike';
}

export const BIKE_MOD_SPECS: readonly BikeModSpec[] = [
  {
    id: 'engine',
    zhName: '涡轮引擎',
    enName: 'TURBO ENGINE',
    zhDesc: '每级极速 +6% · 加速 +8%',
    enDesc: '+6% Top Speed · +8% Accel / Lv',
    zhStat: '极速动力',
    enStat: 'TOP SPEED',
    prices: [220, 420, 700],
    accent: '#ff7a2f',
    icon: 'flame',
  },
  {
    id: 'nitroTank',
    zhName: '氮气钢瓶',
    enName: 'NITRO TANK',
    zhDesc: '每级耗气 -14% · 回气 +18%',
    enDesc: '-14% Drain · +18% Regen / Lv',
    zhStat: '氮气续航',
    enStat: 'NITRO',
    prices: [180, 350, 600],
    accent: '#38e2d4',
    icon: 'bolt',
  },
  {
    id: 'crashBar',
    zhName: '防摔护杠',
    enName: 'CRASH GUARD',
    zhDesc: '每级血量 +25 · 减伤 15% · 速起',
    enDesc: '+25 Max HP · -15% Dmg · Fast Up',
    zhStat: '车身护甲',
    enStat: 'ARMOR',
    prices: [200, 380, 650],
    accent: '#ffbe3b',
    icon: 'shield',
  },
  {
    id: 'tires',
    zhName: '竞速轮胎',
    enName: 'RACING TIRES',
    zhDesc: '每级抓地 +10% · 越野 +12% · 防滑',
    enDesc: '+10% Grip · +12% Off-road / Lv',
    zhStat: '操控抓地',
    enStat: 'HANDLING',
    prices: [160, 320, 550],
    accent: '#46d97c',
    icon: 'bike',
  },
] as const;

export const BIKE_MOD_BY_ID: Readonly<Record<BikeModId, BikeModSpec>> = {
  engine: BIKE_MOD_SPECS[0],
  nitroTank: BIKE_MOD_SPECS[1],
  crashBar: BIKE_MOD_SPECS[2],
  tires: BIKE_MOD_SPECS[3],
};

export interface UnlockableWeaponMeta {
  id: WeaponType;
  price: number;
  zhTag: string;
  enTag: string;
  zhDesc: string;
  enDesc: string;
  accent: string;
}

export const UNLOCKABLE_WEAPONS: readonly UnlockableWeaponMeta[] = [
  {
    id: 5,
    price: 180,
    zhTag: '超长抽打',
    enTag: 'LONG REACH',
    zhDesc: '4.15m 全场最长攻距 · 0.31s 极速连抽',
    enDesc: '4.15m longest reach · 0.31s fast whip',
    accent: '#46d97c',
  },
  {
    id: 3,
    price: 260,
    zhTag: '强力击退',
    enTag: 'MEGA KNOCK',
    zhDesc: '44 高伤 · 19.5 暴力击飞拍进路肩',
    enDesc: '44 DMG · 19.5 massive side knockback',
    accent: '#ff5266',
  },
  {
    id: 4,
    price: 320,
    zhTag: '铛！暴击回气',
    enTag: 'CLANG +N2O',
    zhDesc: '42 伤害 · 清脆铁锅声 · 命中额外 +6 N2O',
    enDesc: '42 DMG · crispy CLANG · +6 bonus N2O',
    accent: '#ffbe3b',
  },
  {
    id: 6,
    price: 420,
    zhTag: '国道核弹重锤',
    enTag: 'HEAVY SLAM',
    zhDesc: '52 全场最高单发伤害 · 两下放倒对手',
    enDesc: '52 highest burst DMG · heavy delivery slam',
    accent: '#ffd166',
  },
  {
    id: 8,
    price: 160,
    zhTag: '轻快连抽',
    enTag: 'QUICK WHIP',
    zhDesc: '挥动轻快，适合连续出手',
    enDesc: 'Light, quick swings for repeated strikes',
    accent: '#e29360',
  },
  {
    id: 9,
    price: 280,
    zhTag: '钢勺重击',
    enTag: 'STEEL CLANG',
    zhDesc: '钢勺敲击，伤害与击退兼顾',
    enDesc: 'A steel strike with solid damage and knockback',
    accent: '#83cdc2',
  },
  {
    id: 10,
    price: 240,
    zhTag: '扇面横扫',
    enTag: 'SWEEPING FAN',
    zhDesc: '伤害不高，擅长把对手扇开',
    enDesc: 'Modest damage with strong knockback',
    accent: '#dfb76a',
  },
  {
    id: 7,
    price: 5000,
    zhTag: '高频震慑',
    enTag: 'BUZZ STUN',
    zhDesc: '0 伤不击倒 · 命中减速 1 秒 · 连击 5 次瘫软 3 秒',
    enDesc: '0 DMG · 1s buzz slow · 5 hits trigger 3s collapse',
    accent: '#ff69b4',
  },
] as const;

export const GARAGE_SCHEMA_VERSION = 2;

export interface GarageState {
  v?: number;
  mods: Record<BikeModId, number>;
  unlockedWeapons: WeaponType[];
}

export interface GarageModifiers {
  engineLevel: number;
  nitroLevel: number;
  crashBarLevel: number;
  tiresLevel: number;
  topSpeedMul: number;
  accelMul: number;
  nitroDrainMul: number;
  nitroRegenMul: number;
  maxHpBonus: number;
  damageTakenMul: number;
  crashRecoveryMul: number;
  steerGripMul: number;
  offroadSpeedMul: number;
  weatherGripBonus: number;
}

const GARAGE_STORAGE_KEY = 'vibemoto_garage_v1';
const BASE_WEAPONS: readonly WeaponType[] = [0, 1, 2];

export function createDefaultGarageState(): GarageState {
  return {
    v: GARAGE_SCHEMA_VERSION,
    mods: {
      engine: 0,
      nitroTank: 0,
      crashBar: 0,
      tires: 0,
    },
    unlockedWeapons: [...BASE_WEAPONS],
  };
}

export function normalizeGarageState(raw: unknown): GarageState {
  const def = createDefaultGarageState();
  if (!raw || typeof raw !== 'object') return def;
  const obj = raw as Record<string, unknown>;
  const legacyPreWandLock = (Number(obj.v) || 0) < GARAGE_SCHEMA_VERSION;
  const rawMods = obj.mods && typeof obj.mods === 'object' ? (obj.mods as Record<string, unknown>) : {};
  const clampLv = (v: unknown): number => {
    const n = Number(v);
    if (!Number.isFinite(n)) return 0;
    return Math.max(0, Math.min(MAX_BIKE_MOD_LEVEL, Math.floor(n)));
  };
  const mods: Record<BikeModId, number> = {
    engine: clampLv(rawMods.engine),
    nitroTank: clampLv(rawMods.nitroTank),
    crashBar: clampLv(rawMods.crashBar),
    tires: clampLv(rawMods.tires),
  };

  const unlockedSet = new Set<WeaponType>(BASE_WEAPONS);
  if (Array.isArray(obj.unlockedWeapons)) {
    for (const w of obj.unlockedWeapons) {
      const id = Number(w);
      if (id === 7 && legacyPreWandLock) continue;
      if (isWeaponType(id)) unlockedSet.add(id);
    }
  }
  const unlockedWeapons = Array.from(unlockedSet).sort((a, b) => a - b);
  return { v: GARAGE_SCHEMA_VERSION, mods, unlockedWeapons };
}

export function loadGarageState(): GarageState {
  try {
    const raw = window.localStorage.getItem(GARAGE_STORAGE_KEY);
    if (!raw) return createDefaultGarageState();
    return normalizeGarageState(JSON.parse(raw));
  } catch {
    return createDefaultGarageState();
  }
}

export function saveGarageState(state: GarageState): void {
  try {
    window.localStorage.setItem(GARAGE_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota/security errors
  }
}

export function getNextModPrice(state: GarageState, modId: BikeModId): number | null {
  const lv = state.mods[modId] ?? 0;
  if (lv >= MAX_BIKE_MOD_LEVEL) return null;
  return BIKE_MOD_BY_ID[modId].prices[lv] ?? null;
}

export function isWeaponUnlocked(state: GarageState, w: WeaponType): boolean {
  return state.unlockedWeapons.includes(w);
}

export function computeGarageModifiers(state: GarageState): GarageModifiers {
  const engineLevel = Math.max(0, Math.min(MAX_BIKE_MOD_LEVEL, state.mods.engine ?? 0));
  const nitroLevel = Math.max(0, Math.min(MAX_BIKE_MOD_LEVEL, state.mods.nitroTank ?? 0));
  const crashBarLevel = Math.max(0, Math.min(MAX_BIKE_MOD_LEVEL, state.mods.crashBar ?? 0));
  const tiresLevel = Math.max(0, Math.min(MAX_BIKE_MOD_LEVEL, state.mods.tires ?? 0));

  return {
    engineLevel,
    nitroLevel,
    crashBarLevel,
    tiresLevel,
    topSpeedMul: 1 + engineLevel * 0.06,
    accelMul: 1 + engineLevel * 0.08,
    nitroDrainMul: Math.max(0.55, 1 - nitroLevel * 0.14),
    nitroRegenMul: 1 + nitroLevel * 0.18,
    maxHpBonus: crashBarLevel * 25,
    damageTakenMul: Math.max(0.55, 1 - crashBarLevel * 0.15),
    crashRecoveryMul: Math.max(0.55, 1 - crashBarLevel * 0.15),
    steerGripMul: 1 + tiresLevel * 0.1,
    offroadSpeedMul: 1 + tiresLevel * 0.12,
    weatherGripBonus: tiresLevel * 0.12,
  };
}

export const DEFAULT_GARAGE_MODIFIERS: Readonly<GarageModifiers> = computeGarageModifiers(
  createDefaultGarageState()
);

export const BUILDING_INCOME_INTERVAL_SEC = 60;
export const BUILDING_INCOME_MAX_MINUTES = 30;

export interface BuildingIncomeSummary {
  ownedBlocks: number;
  namedCount: number;
  shieldActive: boolean;
  ratePerMin: number;
  pendingCoins: number;
  nextClaimInSec: number;
}

/**
 * Computes roadside self-built service area passive coin income per minute.
 * Mirrors the authoritative Go backend formula in server/internal/economy/store.go.
 */
export function computeBuildingIncomePerMin(
  ownedBlocks: number,
  namedCount: number,
  shieldActive: boolean
): number {
  const blocks = Math.max(0, Math.floor(ownedBlocks));
  const named = Math.max(0, Math.floor(namedCount));
  if (blocks < 4 && named <= 0) return 0;
  const blockTiers = Math.min(12, Math.floor(blocks / 8));
  const namedBonus = Math.min(5, named);
  let base = blockTiers * 2 + namedBonus * 4;
  if (base < 4) base = 4;
  if (shieldActive) {
    base = Math.floor((base * 125 + 50) / 100);
  }
  return Math.min(60, base);
}

export function computeBuildingIncomeSummary(
  ownedBlocks: number,
  namedCount: number,
  shieldActive: boolean,
  lastClaimAtSec: number,
  nowSec = Math.floor(Date.now() / 1000)
): BuildingIncomeSummary {
  const ratePerMin = computeBuildingIncomePerMin(ownedBlocks, namedCount, shieldActive);
  if (ratePerMin <= 0) {
    return {
      ownedBlocks,
      namedCount,
      shieldActive,
      ratePerMin: 0,
      pendingCoins: 0,
      nextClaimInSec: BUILDING_INCOME_INTERVAL_SEC,
    };
  }
  if (!lastClaimAtSec || lastClaimAtSec <= 0) {
    return {
      ownedBlocks,
      namedCount,
      shieldActive,
      ratePerMin,
      pendingCoins: ratePerMin,
      nextClaimInSec: 0,
    };
  }
  const elapsed = Math.max(0, nowSec - lastClaimAtSec);
  if (elapsed < BUILDING_INCOME_INTERVAL_SEC) {
    return {
      ownedBlocks,
      namedCount,
      shieldActive,
      ratePerMin,
      pendingCoins: 0,
      nextClaimInSec: BUILDING_INCOME_INTERVAL_SEC - elapsed,
    };
  }
  const mins = Math.min(BUILDING_INCOME_MAX_MINUTES, Math.max(1, Math.floor(elapsed / BUILDING_INCOME_INTERVAL_SEC)));
  return {
    ownedBlocks,
    namedCount,
    shieldActive,
    ratePerMin,
    pendingCoins: ratePerMin * mins,
    nextClaimInSec: 0,
  };
}
