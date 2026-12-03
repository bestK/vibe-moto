import {
  DEFAULT_CUSTOM_SKIN,
  normalizeHex,
  sanitizeCustomSkin,
  shadeCssHex,
  type CustomAccessory,
  type CustomAvatarSkin,
} from './CustomAvatarSystem';

// ---------------------------------------------------------------------------
// Crisp 32x32 Pixel-Art Portrait Generator
// ---------------------------------------------------------------------------

export function renderSkinPortraitDataUrl(
  skin: CustomAvatarSkin,
  _refImageDataUrl?: string
): string {
  if (typeof document === 'undefined') return '';
  const clean = sanitizeCustomSkin(skin) ?? DEFAULT_CUSTOM_SKIN;

  const canvas = document.createElement('canvas');
  canvas.width = 32;
  canvas.height = 32;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.imageSmoothingEnabled = false;

  const bgDark = shadeCssHex(clean.bikePrimary, 0.34);
  const bgMid = shadeCssHex(clean.bikePrimary, 0.52);
  const outline = '#0b0d14';

  // Background checkerboard / arcade sky bands
  ctx.fillStyle = bgDark;
  ctx.fillRect(0, 0, 32, 32);
  ctx.fillStyle = bgMid;
  ctx.fillRect(0, 0, 32, 18);
  ctx.fillStyle = clean.bikeAccent;
  ctx.fillRect(0, 0, 32, 1);
  ctx.fillRect(0, 31, 32, 1);

  // Back accessories (wings / cape) behind shoulders & head
  if (clean.accessory === 'wings') {
    ctx.fillStyle = outline;
    ctx.fillRect(1, 13, 7, 11);
    ctx.fillRect(24, 13, 7, 11);
    ctx.fillStyle = clean.bikeAccent;
    ctx.fillRect(2, 14, 6, 4);
    ctx.fillRect(24, 14, 6, 4);
    ctx.fillStyle = clean.visor;
    ctx.fillRect(2, 18, 5, 3);
    ctx.fillRect(25, 18, 5, 3);
    ctx.fillStyle = clean.bikeAccent;
    ctx.fillRect(3, 21, 4, 2);
    ctx.fillRect(25, 21, 4, 2);
  } else if (clean.accessory === 'cape') {
    ctx.fillStyle = outline;
    ctx.fillRect(3, 21, 26, 11);
    ctx.fillStyle = clean.bikeAccent;
    ctx.fillRect(4, 22, 24, 10);
    ctx.fillStyle = clean.stripe;
    ctx.fillRect(4, 22, 24, 2);
  }

  // Shoulders & jacket + center stripe
  ctx.fillStyle = outline;
  ctx.fillRect(5, 22, 22, 10);
  ctx.fillStyle = clean.jacket;
  ctx.fillRect(6, 23, 20, 9);
  ctx.fillStyle = clean.stripe;
  ctx.fillRect(14, 23, 4, 9);
  ctx.fillRect(11, 22, 10, 2);
  // Shoulder accent tabs
  ctx.fillStyle = clean.bikeAccent;
  ctx.fillRect(6, 23, 3, 3);
  ctx.fillRect(23, 23, 3, 3);

  // Head silhouette & face
  ctx.fillStyle = outline;
  ctx.fillRect(8, 8, 16, 15);
  ctx.fillStyle = clean.head;
  ctx.fillRect(9, 9, 14, 13);
  ctx.fillStyle = clean.face;
  ctx.fillRect(10, 12, 12, 9);

  // Hair cap, bangs & side locks
  ctx.fillStyle = clean.hair;
  ctx.fillRect(9, 8, 14, 5);
  ctx.fillRect(8, 10, 2, 7);
  ctx.fillRect(22, 10, 2, 7);
  ctx.fillRect(11, 13, 3, 2);
  ctx.fillRect(18, 13, 3, 2);
  ctx.fillStyle = shadeCssHex(clean.hair, 0.78);
  ctx.fillRect(10, 7, 12, 2);

  // Visor & crisp pixel eyes
  ctx.fillStyle = outline;
  ctx.fillRect(9, 14, 14, 5);
  ctx.fillStyle = clean.visor;
  ctx.fillRect(10, 15, 12, 3);
  ctx.fillStyle = '#0b0d14';
  ctx.fillRect(11, 15, 3, 3);
  ctx.fillRect(18, 15, 3, 3);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(11, 15, 1, 1);
  ctx.fillRect(18, 15, 1, 1);

  // Mouth
  ctx.fillStyle = shadeCssHex(clean.face, 0.56);
  ctx.fillRect(14, 20, 4, 1);

  // Top head accessories
  if (clean.accessory === 'halo') {
    ctx.fillStyle = '#ffdd4a';
    ctx.fillRect(9, 2, 14, 2);
    ctx.fillStyle = '#fff6b8';
    ctx.fillRect(11, 2, 10, 1);
    ctx.fillRect(8, 3, 2, 1);
    ctx.fillRect(22, 3, 2, 1);
  } else if (clean.accessory === 'horns') {
    ctx.fillStyle = clean.bikeAccent;
    ctx.fillRect(8, 4, 3, 4);
    ctx.fillRect(21, 4, 3, 4);
    ctx.fillStyle = clean.visor;
    ctx.fillRect(6, 2, 3, 3);
    ctx.fillRect(23, 2, 3, 3);
  } else if (clean.accessory === 'crown') {
    ctx.fillStyle = outline;
    ctx.fillRect(9, 2, 14, 6);
    ctx.fillStyle = '#ffcb32';
    ctx.fillRect(10, 5, 12, 2);
    ctx.fillRect(10, 3, 2, 2);
    ctx.fillRect(15, 2, 2, 3);
    ctx.fillRect(20, 3, 2, 2);
    ctx.fillStyle = clean.visor;
    ctx.fillRect(15, 5, 2, 2);
  } else if (clean.accessory === 'antenna') {
    ctx.fillStyle = '#1a1e2e';
    ctx.fillRect(11, 4, 1, 4);
    ctx.fillRect(20, 4, 1, 4);
    ctx.fillStyle = clean.visor;
    ctx.fillRect(10, 2, 3, 2);
    ctx.fillRect(19, 2, 3, 2);
  }

  return canvas.toDataURL('image/png');
}

// ---------------------------------------------------------------------------
// Offline / Local Keyword + Reference-Palette Custom Skin Generator
// ---------------------------------------------------------------------------

interface ColorKeyword {
  words: readonly string[];
  hex: string;
}

const COLOR_KEYWORDS: readonly ColorKeyword[] = [
  { words: ['红', '赤', '焰', '火', 'red', 'crimson', 'flame', 'fire', 'ruby'], hex: '#e63946' },
  { words: ['黑', '暗', '影', '夜', '墨', 'black', 'dark', 'shadow', 'obsidian'], hex: '#1a1e2b' },
  { words: ['白', '雪', '银', '圣', 'white', 'snow', 'silver', 'pearl', 'holy'], hex: '#edf2f7' },
  { words: ['青', '赛博', '霓虹', '电', 'cyan', 'neon', 'cyber', 'teal', 'aqua'], hex: '#00e5ff' },
  { words: ['蓝', '海', '冰', '霜', 'blue', 'ice', 'frost', 'cobalt', 'ocean'], hex: '#2f80ed' },
  { words: ['金', '黄', '皇', '阳', '光', 'gold', 'yellow', 'sun', 'amber'], hex: '#ffbe0b' },
  { words: ['紫', '魅', '幻', '星', 'purple', 'violet', 'magenta', 'galaxy'], hex: '#8b5cf6' },
  { words: ['绿', '森', '翠', '毒', '草', 'green', 'emerald', 'lime', 'jade', 'forest'], hex: '#2ecc71' },
  { words: ['粉', '樱', '桃', '甜', 'pink', 'sakura', 'rose', 'peach'], hex: '#ff5ca8' },
  { words: ['橙', '橘', '夕阳', 'orange', 'sunset', 'tangerine'], hex: '#ff7b00' },
  { words: ['棕', '褐', '咖', '木', '沙', 'brown', 'wood', 'desert', 'coffee'], hex: '#8d5524' },
];

const FALLBACK_PALETTES: readonly { primary: string; accent: string; visor: string; hair: string }[] = [
  { primary: '#e63946', accent: '#ffbe0b', visor: '#00f5d4', hair: '#181c28' },
  { primary: '#3b82f6', accent: '#38e2d4', visor: '#ffbe3b', hair: '#1e293b' },
  { primary: '#8b5cf6', accent: '#ff5ca8', visor: '#00f5d4', hair: '#2a1b3d' },
  { primary: '#10b981', accent: '#facc15', visor: '#38bdf8', hair: '#142920' },
  { primary: '#f97316', accent: '#fde047', visor: '#06b6d4', hair: '#2b1810' },
  { primary: '#ec4899', accent: '#a855f7', visor: '#fef08a', hair: '#2c1528' },
];

function hashPrompt(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function detectAccessory(lower: string): CustomAccessory {
  if (/光环|天使|圣|halo|angel|divine/.test(lower)) return 'halo';
  if (/角|恶魔|魔|牛|horn|demon|devil/.test(lower)) return 'horns';
  if (/皇冠|王冠|国王|女王|王子|公主|crown|king|queen|royal/.test(lower)) return 'crown';
  if (/翅|机翼|羽|龙|wing|dragon|phoenix|飞/.test(lower)) return 'wings';
  if (/披风|斗篷|忍者|侠|英雄|武士|cape|cloak|ninja|hero|samurai/.test(lower)) return 'cape';
  if (/天线|外星|机甲|机器|赛博|宇航|antenna|alien|robot|mecha|cyber|astro/.test(lower)) return 'antenna';
  return 'none';
}

function deriveShortName(prompt: string, accessory: CustomAccessory): string {
  const cleaned = prompt
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[，。！？,.!?:：;；"'()（）【】[\]]+/g, ' ')
    .trim();
  if (cleaned.length >= 2) {
    const firstChunk = cleaned.split(/\s+/)[0] || cleaned;
    if (firstChunk.length >= 2 && firstChunk.length <= 12) return firstChunk;
    return cleaned.slice(0, 12).trim();
  }
  const accLabels: Record<CustomAccessory, string> = {
    none: '自定义车手',
    halo: '星光天使',
    horns: '暗影魔王',
    crown: '荣耀之王',
    wings: '苍穹翼骑',
    cape: '疾风侠客',
    antenna: '赛博机甲',
  };
  return accLabels[accessory];
}

export function generateLocalCustomSkin(
  prompt: string,
  dominantHexes?: string[]
): { name: string; skin: CustomAvatarSkin } {
  const text = (prompt || '').trim();
  const lower = text.toLowerCase();
  const h = hashPrompt(text || 'vibemoto-custom');

  const accessory = detectAccessory(lower);

  // Extract explicit colors mentioned in prompt
  const promptColors: string[] = [];
  for (let i = 0; i < COLOR_KEYWORDS.length; i++) {
    const kw = COLOR_KEYWORDS[i];
    for (let j = 0; j < kw.words.length; j++) {
      if (lower.includes(kw.words[j])) {
        if (!promptColors.includes(kw.hex)) promptColors.push(kw.hex);
        break;
      }
    }
  }

  // Sanitize dominant reference image hexes
  const refColors: string[] = [];
  if (dominantHexes && dominantHexes.length > 0) {
    for (let i = 0; i < dominantHexes.length; i++) {
      const hex = normalizeHex(dominantHexes[i]);
      if (hex && !refColors.includes(hex)) {
        refColors.push(hex);
      }
    }
  }

  const preset = FALLBACK_PALETTES[h % FALLBACK_PALETTES.length];
  const merged = [...promptColors, ...refColors];

  const primary = merged[0] ?? preset.primary;
  const secondary = merged[1] ?? preset.accent;
  const tertiary = merged[2] ?? preset.visor;

  // Skin / helmet head tone
  const isMechaOrAlien = /机甲|机器|外星|赛博|robot|mecha|alien|cyber/.test(lower);
  const isDarkTheme = /黑|暗|影|忍者|恶魔|dark|shadow|ninja|demon|goth/.test(lower);

  const head = isMechaOrAlien
    ? primary
    : isDarkTheme
      ? '#d8b49c'
      : '#f3c6a5';
  const face = isMechaOrAlien
    ? shadeCssHex(primary, 0.72)
    : isDarkTheme
      ? '#e2bfa8'
      : '#f7d2b6';

  const hair =
    refColors.length >= 2 && promptColors.length === 0
      ? shadeCssHex(refColors[1], 0.65)
      : /白发|银发|white hair|silver hair/.test(lower)
        ? '#edf2f7'
        : /金发|黄发|blonde|gold hair/.test(lower)
          ? '#ffcf40'
          : /红发|red hair/.test(lower)
            ? '#d62839'
            : /蓝发|青发|blue hair|cyan hair/.test(lower)
              ? '#00b4ff'
              : /粉发|pink hair/.test(lower)
                ? '#ff5ca8'
                : /紫发|purple hair/.test(lower)
                  ? '#8b5cf6'
                  : isDarkTheme
                    ? '#141722'
                    : preset.hair;

  const pants = isDarkTheme ? '#151924' : shadeCssHex(primary, 0.36);
  const boots = shadeCssHex(pants, 0.62);

  const skin: CustomAvatarSkin = {
    head,
    face,
    hair,
    jacket: primary,
    stripe: secondary,
    pants,
    boots,
    bikePrimary: primary,
    bikeAccent: secondary,
    visor: tertiary,
    accessory,
  };

  return {
    name: deriveShortName(text, accessory),
    skin,
  };
}
