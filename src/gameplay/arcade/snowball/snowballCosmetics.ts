// ============================================================================
// Snowball Cosmetics Catalog (Skins, Hats, Faces) + Persistence & Net Encoding
// ============================================================================

export type SnowSkinId =
  | 'classic'
  | 'aurora'
  | 'candy'
  | 'glacier'
  | 'knit'
  | 'kintsugi'
  | 'ember'
  | 'gold';

export type SnowHatId =
  | 'none'
  | 'santa'
  | 'top'
  | 'crown'
  | 'witch'
  | 'party'
  | 'horns'
  | 'shroom'
  | 'kabuto'
  | 'wisps';

export type SnowFaceId =
  | 'jolly'
  | 'cool'
  | 'grump'
  | 'cyclops'
  | 'button'
  | 'fang';

export interface SnowCosmeticLoadout {
  skin: SnowSkinId;
  hat: SnowHatId;
  face: SnowFaceId;
}

export interface SnowSkinSpec {
  id: SnowSkinId;
  nameZh: string;
  nameEn: string;
  swatch: string;
  accentHex: string;
  baseHex: number;
  emissiveHex: number;
  emissiveIntensity: number;
  roughness: number;
  metalness: number;
}

export interface SnowHatSpec {
  id: SnowHatId;
  nameZh: string;
  nameEn: string;
  swatch: string;
}

export interface SnowFaceSpec {
  id: SnowFaceId;
  nameZh: string;
  nameEn: string;
}

export const SNOW_SKINS: readonly SnowSkinSpec[] = [
  {
    id: 'classic',
    nameZh: '经典新雪',
    nameEn: 'Classic Powder',
    swatch: 'linear-gradient(135deg,#ffffff,#cfe4ff)',
    accentHex: '#2ee6d6',
    baseHex: 0xf4f9ff,
    emissiveHex: 0x132642,
    emissiveIntensity: 0.22,
    roughness: 0.72,
    metalness: 0.03,
  },
  {
    id: 'aurora',
    nameZh: '北极光',
    nameEn: 'Northern Lights',
    swatch: 'linear-gradient(135deg,#49f2b0,#8a6bff)',
    accentHex: '#49f2b0',
    baseHex: 0xdffef6,
    emissiveHex: 0x1f6b64,
    emissiveIntensity: 0.48,
    roughness: 0.45,
    metalness: 0.14,
  },
  {
    id: 'candy',
    nameZh: '圣诞糖果',
    nameEn: 'Candy Cane',
    swatch: 'repeating-linear-gradient(45deg,#ffffff 0 5px,#e63946 5px 10px)',
    accentHex: '#ff5d73',
    baseHex: 0xfff5f6,
    emissiveHex: 0x3b1018,
    emissiveIntensity: 0.2,
    roughness: 0.36,
    metalness: 0.08,
  },
  {
    id: 'glacier',
    nameZh: '冰晶棱镜',
    nameEn: 'Glacier Crystal',
    swatch: 'linear-gradient(135deg,#c9f7ff,#46b8ff)',
    accentHex: '#6be2ff',
    baseHex: 0xbef2ff,
    emissiveHex: 0x1f69a8,
    emissiveIntensity: 0.52,
    roughness: 0.18,
    metalness: 0.28,
  },
  {
    id: 'knit',
    nameZh: '冬日毛衣',
    nameEn: 'Knitted Jumper',
    swatch: 'linear-gradient(135deg,#c92a3e,#f8e8d4)',
    accentHex: '#ff7066',
    baseHex: 0xf9e6dd,
    emissiveHex: 0x3a1414,
    emissiveIntensity: 0.18,
    roughness: 0.88,
    metalness: 0.02,
  },
  {
    id: 'kintsugi',
    nameZh: '金继雪瓷',
    nameEn: 'Kintsugi Gold',
    swatch: 'linear-gradient(135deg,#1d3557,#ffd166)',
    accentHex: '#ffd166',
    baseHex: 0xdce8f8,
    emissiveHex: 0x332810,
    emissiveIntensity: 0.34,
    roughness: 0.32,
    metalness: 0.35,
  },
  {
    id: 'ember',
    nameZh: '炉火余烬',
    nameEn: 'Yule Fire',
    swatch: 'linear-gradient(135deg,#252238,#ff7b24)',
    accentHex: '#ff9436',
    baseHex: 0xffe4cc,
    emissiveHex: 0x6b2806,
    emissiveIntensity: 0.56,
    roughness: 0.52,
    metalness: 0.12,
  },
  {
    id: 'gold',
    nameZh: '星金雪皇',
    nameEn: 'Star Gold',
    swatch: 'linear-gradient(135deg,#fff0a8,#e09f24)',
    accentHex: '#ffd24c',
    baseHex: 0xffe69a,
    emissiveHex: 0x5c3e08,
    emissiveIntensity: 0.42,
    roughness: 0.26,
    metalness: 0.65,
  },
] as const;

export const SNOW_HATS: readonly SnowHatSpec[] = [
  { id: 'none', nameZh: '无帽', nameEn: 'None', swatch: '#526580' },
  { id: 'santa', nameZh: '圣诞帽', nameEn: 'Santa', swatch: '#e63946' },
  { id: 'top', nameZh: '雪人礼帽', nameEn: 'Top Hat', swatch: '#2a2e3d' },
  { id: 'crown', nameZh: '冰雪王冠', nameEn: 'Crown', swatch: '#ffd24c' },
  { id: 'witch', nameZh: '女巫帽', nameEn: 'Witch', swatch: '#7c4dff' },
  { id: 'party', nameZh: '派对尖帽', nameEn: 'Party', swatch: '#2ee6d6' },
  { id: 'horns', nameZh: '恶魔犄角', nameEn: 'Horns', swatch: '#d62839' },
  { id: 'shroom', nameZh: '红蘑菇帽', nameEn: 'Toadstool', swatch: '#ff4d5a' },
  { id: 'kabuto', nameZh: '武士兜', nameEn: 'Kabuto', swatch: '#3d5a99' },
  { id: 'wisps', nameZh: '极光精灵', nameEn: 'Wisps', swatch: '#56f0ff' },
] as const;

export const SNOW_FACES: readonly SnowFaceSpec[] = [
  { id: 'jolly', nameZh: '经典笑脸', nameEn: 'Jolly' },
  { id: 'cool', nameZh: '极地墨镜', nameEn: 'Shades' },
  { id: 'grump', nameZh: '霸气怒眉', nameEn: 'Grump' },
  { id: 'cyclops', nameZh: '独眼雪怪', nameEn: 'Cyclops' },
  { id: 'button', nameZh: '纽扣玩偶', nameEn: 'Button' },
  { id: 'fang', nameZh: '冰霜獠牙', nameEn: 'Fang' },
] as const;

const STORAGE_KEY = 'vmoto.snowball.cosmetics.v1';

const VALID_SKINS = new Set<string>(SNOW_SKINS.map((s) => s.id));
const VALID_HATS = new Set<string>(SNOW_HATS.map((h) => h.id));
const VALID_FACES = new Set<string>(SNOW_FACES.map((f) => f.id));

export const DEFAULT_COSMETICS: SnowCosmeticLoadout = {
  skin: 'classic',
  hat: 'santa',
  face: 'jolly',
};

export function getSkinSpec(id: SnowSkinId): SnowSkinSpec {
  return SNOW_SKINS.find((s) => s.id === id) ?? SNOW_SKINS[0];
}

export function loadSavedSnowCosmetics(): SnowCosmeticLoadout {
  if (typeof window === 'undefined') return { ...DEFAULT_COSMETICS };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_COSMETICS };
    const parsed = JSON.parse(raw) as Partial<Record<string, unknown>>;
    return {
      skin: typeof parsed.skin === 'string' && VALID_SKINS.has(parsed.skin) ? (parsed.skin as SnowSkinId) : DEFAULT_COSMETICS.skin,
      hat: typeof parsed.hat === 'string' && VALID_HATS.has(parsed.hat) ? (parsed.hat as SnowHatId) : DEFAULT_COSMETICS.hat,
      face: typeof parsed.face === 'string' && VALID_FACES.has(parsed.face) ? (parsed.face as SnowFaceId) : DEFAULT_COSMETICS.face,
    };
  } catch {
    return { ...DEFAULT_COSMETICS };
  }
}

export function saveSnowCosmetics(loadout: SnowCosmeticLoadout): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(loadout));
  } catch {
    // Ignore storage quota / private mode failures
  }
}

/** Pick deterministic varied cosmetics for bots so the arena feels lively */
export function pickBotCosmetics(seedIndex: number): SnowCosmeticLoadout {
  const skin = SNOW_SKINS[seedIndex % SNOW_SKINS.length].id;
  // Most bots wear a fun hat, some go bare-headed
  const hat = SNOW_HATS[(seedIndex * 3 + 1) % SNOW_HATS.length].id;
  const face = SNOW_FACES[(seedIndex * 5 + 2) % SNOW_FACES.length].id;
  return { skin, hat, face };
}

/**
 * Compact encoding into the existing 24-char `snow.color` network field so
 * remote players see each other's skin/hat/face without changing backend schema.
 * Format: `#rrggbb|s,h,f` (indices into catalog arrays, max ~14 chars).
 */
export function encodeCosmeticsIntoColor(accentHex: string, loadout: SnowCosmeticLoadout): string {
  const cleanHex = /^#[0-9a-fA-F]{6}$/.test(accentHex) ? accentHex : '#2ee6d6';
  const si = Math.max(0, SNOW_SKINS.findIndex((s) => s.id === loadout.skin));
  const hi = Math.max(0, SNOW_HATS.findIndex((h) => h.id === loadout.hat));
  const fi = Math.max(0, SNOW_FACES.findIndex((f) => f.id === loadout.face));
  return `${cleanHex}|${si},${hi},${fi}`;
}

export function decodeCosmeticsFromColor(
  rawColor: string | undefined,
  fallbackIndex = 0
): { accentHex: string; loadout: SnowCosmeticLoadout } {
  if (!rawColor) {
    return {
      accentHex: SNOW_SKINS[fallbackIndex % SNOW_SKINS.length].accentHex,
      loadout: pickBotCosmetics(fallbackIndex),
    };
  }
  const [hexPart, metaPart] = rawColor.split('|');
  const accentHex = /^#[0-9a-fA-F]{3,6}$/.test(hexPart) ? hexPart : '#2ee6d6';
  if (metaPart) {
    const parts = metaPart.split(',').map((n) => Number.parseInt(n, 10));
    if (parts.length === 3 && parts.every((n) => Number.isFinite(n) && n >= 0)) {
      const skin = SNOW_SKINS[parts[0] % SNOW_SKINS.length]?.id ?? 'classic';
      const hat = SNOW_HATS[parts[1] % SNOW_HATS.length]?.id ?? 'none';
      const face = SNOW_FACES[parts[2] % SNOW_FACES.length]?.id ?? 'jolly';
      return { accentHex, loadout: { skin, hat, face } };
    }
  }
  return {
    accentHex,
    loadout: { skin: 'classic', hat: 'none', face: 'jolly' },
  };
}
