import type { PixelIconId } from '../../ui/PixelIcons';
import {
  DEFAULT_UPGRADE_MODIFIERS,
  type AbilityUpgradeModifiers,
} from '../../vfx/types';

export type UpgradeRarity = 'common' | 'rare' | 'epic';

export type RelicUpgradeId =
  | 'elemental_power'
  | 'arcane_expansion'
  | 'haste_casting'
  | 'twin_echo'
  | 'relic_restoration'
  | 'nitro_overdrive'
  | 'golden_bounty'
  | 'titanium_plating'
  | 'celestial_crit'
  | 'glacial_dominion'
  | 'relic_bastion'
  | 'aether_surge'
  | 'treasure_vault'
  | 'cataclysm_core';

export interface RelicUpgradeCard {
  id: RelicUpgradeId;
  titleZh: string;
  titleEn: string;
  descriptionZh: string;
  descriptionEn: string;
  rarity: UpgradeRarity;
  icon: PixelIconId;
  accent: string;
  maxStacks: number;
  instantRelicHealRatio?: number;
  instantPlayerHealFull?: boolean;
  instantBonusCoins?: number;
  relicMaxHpBonus?: number;
  critChanceBonus?: number;
  critDamageBonus?: number;
  controlDurationBonus?: number;
  applyToModifiers: (mods: AbilityUpgradeModifiers, stacks: number) => void;
}

export interface AppliedUpgradeEntry {
  card: RelicUpgradeCard;
  stacks: number;
}

export interface UpgradeApplyResult {
  card: RelicUpgradeCard;
  stacks: number;
  modifiers: AbilityUpgradeModifiers;
  instantRelicHealRatio: number;
  instantPlayerHealFull: boolean;
  instantBonusCoins: number;
  relicMaxHpBonus: number;
}

export const RELIC_UPGRADE_CARDS: readonly RelicUpgradeCard[] = [
  {
    id: 'elemental_power',
    titleZh: '元素增幅',
    titleEn: 'Elemental Power',
    descriptionZh: '所有技能伤害 +25%',
    descriptionEn: '+25% Ability Damage',
    rarity: 'rare',
    icon: 'flame',
    accent: '#ff7b29',
    maxStacks: 6,
    applyToModifiers: (mods, stacks) => {
      mods.damageMul += 0.25 * stacks;
    },
  },
  {
    id: 'arcane_expansion',
    titleZh: '奥术扩张',
    titleEn: 'Arcane Expansion',
    descriptionZh: '技能范围与光束宽度 +20%',
    descriptionEn: '+20% Ability Radius',
    rarity: 'common',
    icon: 'vortex',
    accent: '#38bdf8',
    maxStacks: 5,
    applyToModifiers: (mods, stacks) => {
      mods.radiusMul += 0.2 * stacks;
    },
  },
  {
    id: 'haste_casting',
    titleZh: '急速施法',
    titleEn: 'Haste Casting',
    descriptionZh: '全部技能冷却时间 -18%',
    descriptionEn: '-18% Skill Cooldown',
    rarity: 'rare',
    icon: 'bolt',
    accent: '#60a5fa',
    maxStacks: 4,
    applyToModifiers: (mods, stacks) => {
      mods.cooldownMul *= Math.pow(0.82, stacks);
    },
  },
  {
    id: 'twin_echo',
    titleZh: '双重回响',
    titleEn: 'Twin Echo',
    descriptionZh: '技能额外触发 +1 次多重释放',
    descriptionEn: '+1 Extra Skill Echo Cast',
    rarity: 'epic',
    icon: 'sparkle',
    accent: '#c084fc',
    maxStacks: 2,
    applyToModifiers: (mods, stacks) => {
      mods.extraProjectiles += stacks;
    },
  },
  {
    id: 'relic_restoration',
    titleZh: '圣物修复',
    titleEn: 'Relic Restoration',
    descriptionZh: '立刻恢复遗迹 40% 血量，并每秒回复 +6 血',
    descriptionEn: 'Restore 40% Relic HP & +6 HP/s',
    rarity: 'rare',
    icon: 'gem',
    accent: '#22d3ee',
    maxStacks: 4,
    instantRelicHealRatio: 0.4,
    applyToModifiers: (mods, stacks) => {
      mods.relicRegenPerSec += 6 * stacks;
    },
  },
  {
    id: 'nitro_overdrive',
    titleZh: '氮气超频',
    titleEn: 'Nitro Overdrive',
    descriptionZh: '移速与载具极速 +15%，技能冷却 -5%',
    descriptionEn: '+15% Speed & -5% Cooldown',
    rarity: 'common',
    icon: 'ctl_nitro',
    accent: '#4ade80',
    maxStacks: 4,
    applyToModifiers: (mods, stacks) => {
      mods.speedMul += 0.15 * stacks;
      mods.cooldownMul *= Math.pow(0.95, stacks);
    },
  },
  {
    id: 'golden_bounty',
    titleZh: '黄金悬赏',
    titleEn: 'Golden Bounty',
    descriptionZh: '击杀与清波金币收益 +35%',
    descriptionEn: '+35% Coin Rewards',
    rarity: 'common',
    icon: 'coin',
    accent: '#facc15',
    maxStacks: 5,
    applyToModifiers: (mods, stacks) => {
      mods.coinMul += 0.35 * stacks;
    },
  },
  {
    id: 'titanium_plating',
    titleZh: '钛金装甲',
    titleEn: 'Titanium Plating',
    descriptionZh: '玩家生命上限 +40，并立刻回满血量',
    descriptionEn: '+40 Max HP & Full Heal',
    rarity: 'common',
    icon: 'shield',
    accent: '#94a3b8',
    maxStacks: 5,
    instantPlayerHealFull: true,
    applyToModifiers: (mods, stacks) => {
      mods.maxHpBonus += 40 * stacks;
    },
  },
  {
    id: 'celestial_crit',
    titleZh: '星辉暴击',
    titleEn: 'Celestial Crit',
    descriptionZh: '技能暴击率 +14%，暴击倍率 +35%',
    descriptionEn: '+14% Crit Chance & +35% Crit DMG',
    rarity: 'rare',
    icon: 'star',
    accent: '#fde047',
    maxStacks: 4,
    critChanceBonus: 0.14,
    critDamageBonus: 0.35,
    applyToModifiers: () => {},
  },
  {
    id: 'glacial_dominion',
    titleZh: '极寒领域',
    titleEn: 'Glacial Dominion',
    descriptionZh: '技能伤害 +12%，冰冻/减速控制时长 +35%',
    descriptionEn: '+12% DMG & +35% Slow Duration',
    rarity: 'common',
    icon: 'ice',
    accent: '#67e8f9',
    maxStacks: 4,
    controlDurationBonus: 0.35,
    applyToModifiers: (mods, stacks) => {
      mods.damageMul += 0.12 * stacks;
    },
  },
  {
    id: 'relic_bastion',
    titleZh: '古神壁垒',
    titleEn: 'Relic Bastion',
    descriptionZh: '遗迹最大血量 +250，并回复 25% 血量',
    descriptionEn: '+250 Relic Max HP & 25% Heal',
    rarity: 'rare',
    icon: 'temple',
    accent: '#34d399',
    maxStacks: 4,
    relicMaxHpBonus: 250,
    instantRelicHealRatio: 0.25,
    applyToModifiers: (mods, stacks) => {
      mods.relicRegenPerSec += 2.5 * stacks;
    },
  },
  {
    id: 'aether_surge',
    titleZh: '以太洪流',
    titleEn: 'Aether Surge',
    descriptionZh: '伤害 +18%、范围 +15%、冷却 -12%',
    descriptionEn: '+18% DMG, +15% Radius, -12% CD',
    rarity: 'epic',
    icon: 'orb',
    accent: '#a855f7',
    maxStacks: 3,
    applyToModifiers: (mods, stacks) => {
      mods.damageMul += 0.18 * stacks;
      mods.radiusMul += 0.15 * stacks;
      mods.cooldownMul *= Math.pow(0.88, stacks);
    },
  },
  {
    id: 'treasure_vault',
    titleZh: '古代秘藏',
    titleEn: 'Treasure Vault',
    descriptionZh: '立刻获得 +180 金币，且后续金币收益 +20%',
    descriptionEn: 'Instant +180 Coins & +20% Gain',
    rarity: 'rare',
    icon: 'crown',
    accent: '#fbbf24',
    maxStacks: 4,
    instantBonusCoins: 180,
    applyToModifiers: (mods, stacks) => {
      mods.coinMul += 0.2 * stacks;
    },
  },
  {
    id: 'cataclysm_core',
    titleZh: '天灾核心',
    titleEn: 'Cataclysm Core',
    descriptionZh: '技能伤害 +38%、范围 +14%',
    descriptionEn: '+38% Ability DMG & +14% Radius',
    rarity: 'epic',
    icon: 'meteor',
    accent: '#f97316',
    maxStacks: 3,
    applyToModifiers: (mods, stacks) => {
      mods.damageMul += 0.38 * stacks;
      mods.radiusMul += 0.14 * stacks;
    },
  },
] as const;

const CARD_BY_ID: Record<string, RelicUpgradeCard> = Object.fromEntries(
  RELIC_UPGRADE_CARDS.map((card) => [card.id, card])
);

const BASE_RARITY_WEIGHT: Record<UpgradeRarity, number> = {
  common: 54,
  rare: 33,
  epic: 13,
};

export class RelicUpgradeSystem {
  private readonly stacks = new Map<RelicUpgradeId, number>();
  private currentOffers: RelicUpgradeCard[] = [];
  private cachedModifiers: AbilityUpgradeModifiers = { ...DEFAULT_UPGRADE_MODIFIERS };
  private critChance = 0.12;
  private critMultiplier = 1.65;
  private controlDurationMul = 1.0;

  public getStackCount(id: string): number {
    return this.stacks.get(id as RelicUpgradeId) ?? 0;
  }

  public getCurrentOffers(): readonly RelicUpgradeCard[] {
    return this.currentOffers;
  }

  public rollChoices(count = 3, wave = 1): RelicUpgradeCard[] {
    const eligible = RELIC_UPGRADE_CARDS.filter(
      (card) => this.getStackCount(card.id) < card.maxStacks
    );
    const pool = eligible.length >= count ? [...eligible] : [...RELIC_UPGRADE_CARDS];

    // Higher waves gently boost rare & epic appearance rates.
    const waveTier = Math.min(1, Math.max(0, (wave - 1) / 10));
    const weightOf = (card: RelicUpgradeCard): number => {
      if (card.rarity === 'epic') return BASE_RARITY_WEIGHT.epic + waveTier * 14;
      if (card.rarity === 'rare') return BASE_RARITY_WEIGHT.rare + waveTier * 8;
      return Math.max(22, BASE_RARITY_WEIGHT.common - waveTier * 16);
    };

    const chosen: RelicUpgradeCard[] = [];
    while (chosen.length < count && pool.length > 0) {
      let totalWeight = 0;
      for (let i = 0; i < pool.length; i++) {
        totalWeight += weightOf(pool[i]);
      }
      let roll = Math.random() * totalWeight;
      let pickedIdx = 0;
      for (let i = 0; i < pool.length; i++) {
        roll -= weightOf(pool[i]);
        if (roll <= 0) {
          pickedIdx = i;
          break;
        }
      }
      chosen.push(pool[pickedIdx]);
      pool.splice(pickedIdx, 1);
    }

    this.currentOffers = chosen;
    return [...chosen];
  }

  public applyUpgrade(id: string): UpgradeApplyResult | null {
    const card = CARD_BY_ID[id];
    if (!card) return null;

    const nextStacks = Math.min(card.maxStacks + 2, this.getStackCount(card.id) + 1);
    this.stacks.set(card.id, nextStacks);
    this.currentOffers = [];
    this.recomputeModifiers();

    return {
      card,
      stacks: nextStacks,
      modifiers: this.getModifiers(),
      instantRelicHealRatio: card.instantRelicHealRatio ?? 0,
      instantPlayerHealFull: Boolean(card.instantPlayerHealFull),
      instantBonusCoins: card.instantBonusCoins ?? 0,
      relicMaxHpBonus: card.relicMaxHpBonus ?? 0,
    };
  }

  public getModifiers(): AbilityUpgradeModifiers {
    return { ...this.cachedModifiers };
  }

  public getCritChance(): number {
    return this.critChance;
  }

  public getCritMultiplier(): number {
    return this.critMultiplier;
  }

  public getControlDurationMultiplier(): number {
    return this.controlDurationMul;
  }

  public getAppliedList(): AppliedUpgradeEntry[] {
    const list: AppliedUpgradeEntry[] = [];
    for (const [id, stacks] of this.stacks.entries()) {
      const card = CARD_BY_ID[id];
      if (card && stacks > 0) {
        list.push({ card, stacks });
      }
    }
    return list;
  }

  public reset(): void {
    this.stacks.clear();
    this.currentOffers = [];
    this.recomputeModifiers();
  }

  private recomputeModifiers(): void {
    const mods: AbilityUpgradeModifiers = { ...DEFAULT_UPGRADE_MODIFIERS };
    let critChance = 0.12;
    let critMul = 1.65;
    let controlMul = 1.0;

    for (const [id, stacks] of this.stacks.entries()) {
      const card = CARD_BY_ID[id];
      if (!card || stacks <= 0) continue;
      card.applyToModifiers(mods, stacks);
      if (card.critChanceBonus) critChance += card.critChanceBonus * stacks;
      if (card.critDamageBonus) critMul += card.critDamageBonus * stacks;
      if (card.controlDurationBonus) controlMul += card.controlDurationBonus * stacks;
    }

    mods.cooldownMul = Math.max(0.32, Math.min(1, mods.cooldownMul));
    mods.radiusMul = Math.min(2.6, mods.radiusMul);
    mods.speedMul = Math.min(2.0, mods.speedMul);

    this.cachedModifiers = mods;
    this.critChance = Math.min(0.85, critChance);
    this.critMultiplier = critMul;
    this.controlDurationMul = Math.min(2.8, controlMul);
  }
}
