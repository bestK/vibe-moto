import type { PixelIconId } from '../ui/PixelIcons';
import type { EmoteId } from './HumanoidAnimLibrary';

export type { EmoteId };
export type OnFootStance = 'stand' | 'crouch' | 'prone';

// IDs are stable across garage saves and multiplayer snapshots.
export type WeaponType = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;
export const PALM_FAN_WEAPON_ID = 10;

export type BotPersonality = 'kind' | 'violent' | 'timid' | 'builder';

export type ItemType =
  | 'rpg'
  | 'airstrike'
  | 'sniper'
  | 'police'
  | 'turbo'
  | 'trap'
  | 'magnet'
  | 'banana';

export interface ItemSpec {
  id: ItemType;
  idx: number;
  code: string;
  zhName: string;
  icon: PixelIconId;
  color: string;
  needsTarget: boolean;
}

export const ITEMS: readonly ItemSpec[] = [
  { id: 'rpg', idx: 0, code: 'RPG', zhName: 'RPG 火箭筒', icon: 'item_rpg', color: '#ff6b2b', needsTarget: false },
  { id: 'airstrike', idx: 1, code: 'AIR', zhName: '空中支援', icon: 'item_airstrike', color: '#ff3b5c', needsTarget: false },
  { id: 'sniper', idx: 2, code: 'SNP', zhName: '狙击枪', icon: 'item_sniper', color: '#38e2d4', needsTarget: true },
  { id: 'police', idx: 3, code: 'COP', zhName: '警车拦截', icon: 'item_police', color: '#4c9aff', needsTarget: false },
  { id: 'turbo', idx: 4, code: 'MAX', zhName: '超级加速', icon: 'item_turbo', color: '#ffbe3b', needsTarget: false },
  { id: 'trap', idx: 5, code: 'TRP', zhName: '路钉陷阱', icon: 'item_trap', color: '#f24b60', needsTarget: false },
  { id: 'magnet', idx: 6, code: 'MAG', zhName: '磁铁', icon: 'item_magnet', color: '#a875ff', needsTarget: false },
  { id: 'banana', idx: 7, code: 'BAN', zhName: '香蕉皮', icon: 'item_banana', color: '#ffe14d', needsTarget: false },
] as const;

export const ITEM_BY_ID: Record<ItemType, ItemSpec> = {
  rpg: ITEMS[0],
  airstrike: ITEMS[1],
  sniper: ITEMS[2],
  police: ITEMS[3],
  turbo: ITEMS[4],
  trap: ITEMS[5],
  magnet: ITEMS[6],
  banana: ITEMS[7],
};

export const MAX_HELD_ITEMS = 4;
export const MULTI_ITEM_TTL = 30.0;

export interface HeldItemSlot {
  type: ItemType;
  ttl: number;
}

export interface ItemNetEvent {
  t: 'item_pick' | 'item_use' | 'item_hit' | 'item_miss';
  from: string;
  fromName: string;
  item: ItemType;
  to?: string;
  toName?: string;
  s: number;
  x: number;
  dmg?: number;
  knockX?: number;
  ko?: boolean;
  seed?: number;
  ts: number;
}

export interface SniperHudState {
  phase: 'selecting' | 'aiming' | 'fired';
  targetId: string | null;
  targetName: string;
  progress: number;
  lockQuality: number;
  result?: 'HIT' | 'DODGED' | 'MISS';
}

export interface WeaponSpec {
  id: WeaponType;
  code: string;
  damage: number;
  reach: number;
  knockback: number;
  cooldown: number;
  duration: number;
  unlockPrice?: number;
  bonusNitro?: number;
}

export const WEAPONS: readonly WeaponSpec[] = [
  { id: 0, code: 'FIST', damage: 24, reach: 2.55, knockback: 9.5, cooldown: 0.34, duration: 0.24 },
  { id: 1, code: 'BAT', damage: 38, reach: 3.15, knockback: 14.5, cooldown: 0.48, duration: 0.32 },
  { id: 2, code: 'CHAIN', damage: 32, reach: 3.65, knockback: 12.5, cooldown: 0.44, duration: 0.30 },
  { id: 3, code: 'STOOL', damage: 44, reach: 3.05, knockback: 19.5, cooldown: 0.54, duration: 0.34, unlockPrice: 260 },
  { id: 4, code: 'PAN', damage: 42, reach: 2.95, knockback: 14.0, cooldown: 0.42, duration: 0.28, unlockPrice: 320, bonusNitro: 6 },
  { id: 5, code: 'SCALLION', damage: 28, reach: 4.15, knockback: 10.5, cooldown: 0.31, duration: 0.24, unlockPrice: 180 },
  { id: 6, code: 'DELIVERY', damage: 52, reach: 3.35, knockback: 17.5, cooldown: 0.62, duration: 0.36, unlockPrice: 420 },
  { id: 7, code: 'WAND', damage: 0, reach: 3.35, knockback: 4.5, cooldown: 0.34, duration: 0.26, unlockPrice: 5000 },
  { id: 8, code: 'FEATHER_DUSTER', damage: 24, reach: 3.55, knockback: 8.5, cooldown: 0.26, duration: 0.21, unlockPrice: 160 },
  { id: 9, code: 'SOUP_LADLE', damage: 40, reach: 3.25, knockback: 15.5, cooldown: 0.43, duration: 0.29, unlockPrice: 280 },
  { id: PALM_FAN_WEAPON_ID, code: 'PALM_FAN', damage: 27, reach: 3.45, knockback: 17.5, cooldown: 0.43, duration: 0.30, unlockPrice: 240 },
] as const;

export function isWeaponType(value: number): value is WeaponType {
  return Number.isInteger(value) && value >= 0 && value < WEAPONS.length;
}

export const WAND_SLOW_DURATION = 1.0;
export const WAND_COLLAPSE_DURATION = 3.0;
export const WAND_STACK_THRESHOLD = 5;
export const WAND_STACK_WINDOW = 4.5;
export const WAND_SLOW_SPEED_MULT = 0.45;

export interface WandHitResult {
  applied: boolean;
  ignoredBecauseCollapsed: boolean;
  stacks: number;
  triggeredCollapse: boolean;
}

export interface BikePalette {
  name: string;
  primary: string;
  secondary: string;
  jacket: string;
  helmet: string;
  visor: string;
  accent: string;
}

export const BIKE_PALETTES: readonly BikePalette[] = [
  { name: 'CRIMSON', primary: '#ef3e56', secondary: '#1c202e', jacket: '#232838', helmet: '#f4f7fb', visor: '#38e2d4', accent: '#ffbe3b' },
  { name: 'COBALT', primary: '#3b8cff', secondary: '#151d30', jacket: '#1d2842', helmet: '#ffbe3b', visor: '#ff5266', accent: '#5ce8e0' },
  { name: 'EMERALD', primary: '#46d97c', secondary: '#17261f', jacket: '#1f262e', helmet: '#1a2029', visor: '#b6f55c', accent: '#ffda47' },
  { name: 'AMBER', primary: '#ff962e', secondary: '#261c16', jacket: '#2d211b', helmet: '#fff5e4', visor: '#ff3b6b', accent: '#ffe173' },
  { name: 'VIOLET', primary: '#9f6ef5', secondary: '#1d172e', jacket: '#261e3b', helmet: '#f8f7ff', visor: '#38e2d4', accent: '#ff6db8' },
  { name: 'CYAN', primary: '#26c6f0', secondary: '#12222e', jacket: '#192a38', helmet: '#ff526d', visor: '#ffe173', accent: '#7ef2e2' },
  { name: 'PEARL', primary: '#edf2f7', secondary: '#282d40', jacket: '#de2b43', helmet: '#191d29', visor: '#ffbe3b', accent: '#ff3b5c' },
  { name: 'MAGMA', primary: '#ff5d22', secondary: '#241818', jacket: '#211d22', helmet: '#ffbe3b', visor: '#4c9aff', accent: '#ffea75' },
] as const;

export const BOT_PALETTE: BikePalette = {
  name: 'BOT',
  primary: '#97a6bd',
  secondary: '#282e42',
  jacket: '#3a425c',
  helmet: '#edf2f7',
  visor: '#ff3b5c',
  accent: '#ffbe3b',
};

export interface RiderRenderState {
  id: string;
  name: string;
  isLocal: boolean;
  isBot: boolean;
  colorIdx: number;
  avatarIdx: number;
  s: number;
  x: number;
  y: number;
  speed: number;
  vx: number;
  lean: number;
  hp: number;
  maxHp?: number;
  nitro: number;
  crashBarLevel?: number;
  engineLevel?: number;
  nitroLevel?: number;
  weapon: WeaponType;
  attackSide: 0 | 1 | 2; // 0 none, 1 left, 2 right
  attackPhase: number; // 0..1
  nitroActive: boolean;
  wheelie: number; // 0..1
  crashed: boolean;
  crashTimer: number;
  braking: boolean;
  invulnTimer: number;
  wheelAngle: number;
  kos: number;
  heldItem: ItemType | null;
  heldItems: HeldItemSlot[];
  wheelieCharge: number;
  magnetTimer: number;
  turboShieldTimer: number;
  spinOutTimer: number;
  incomingLockName: string | null;
  deliveryRole?: 'meituan' | 'eleme' | null;
  enraged?: boolean;
  enragedTargetId?: string | null;
  freeRoam?: boolean;
  heading?: number; // world yaw in radians (0 = -Z, positive = left/CCW) when freeRoam or parked
  onFoot?: boolean;
  worldX?: number;
  worldY?: number;
  worldS?: number;
  worldVx?: number;
  worldVy?: number;
  worldVs?: number;
  footWx?: number;
  footWy?: number;
  footWs?: number;
  footVx?: number;
  footVy?: number;
  footVs?: number;
  footGrounded?: boolean;
  footYaw?: number;
  footWalkPhase?: number;
  footBlock?: number;
  footSwing?: number;
  footFanSwing?: boolean; // melee only, not a block placement/break animation
  stance?: OnFootStance;
  sliding?: boolean;
  rolling?: boolean;
  emote?: EmoteId | null;
  emoteSeq?: number;
  wandSlow?: number; // 0..1 remaining slow intensity/ratio during 1.0s slow
  wandCollapse?: number; // 0..1 (> 0 while collapsed on ground; 0 when normal)
  wandCollapseElapsed?: number; // 0..3.0s elapsed into 3.0s limp collapse
  wandHitStacks?: number; // 0..5 consecutive AV wand hit stack count
  personality?: BotPersonality;
}

export interface VoxelNetEvent {
  t: 'vox';
  from: string;
  op: 'set' | 'del';
  gx: number;
  gy: number;
  gz: number;
  b?: number;
  ownerId?: string;
  ownerName?: string;
  ts: number;
}

export interface CombatHitEvent {
  t: 'hit';
  from: string;
  fromName: string;
  to: string;
  dmg: number;
  side: 1 | 2;
  weapon: WeaponType;
  knockX: number;
  ko: boolean;
  s: number;
  x: number;
  ts: number;
  wandStacks?: number;
  wandCollapse?: boolean;
}

export interface TrafficCar {
  id: number;
  lane: number;
  s: number;
  x: number;
  speed: number;
  type: 0 | 1 | 2 | 3 | 4; // 0 sedan, 1 muscle, 2 pickup, 3 police, 4 overloaded cargo truck
  colorIdx: number;
  bumpOffset: number;
  bumpVel: number;
  honked: boolean;
  nearMissed: boolean;
  cargoStyle?: number; // 0 tarp, 1 timber logs, 2 melon crates
  spinTimer?: number;
  slowTimer?: number;
  hitTilt?: number;
  cargoDropped?: boolean;
  // 3D skill reaction, wreck physics & horn fields
  y?: number;
  vx?: number;
  vy?: number;
  vs?: number;
  pitch?: number;
  roll?: number;
  yawOffset?: number;
  spinPitch?: number;
  spinRoll?: number;
  spinYaw?: number;
  wreckedTimer?: number;
  frozenTimer?: number;
  hornCooldown?: number;
  hornFlashTimer?: number;
  baseSpeed?: number;
}

export interface FallenCargo {
  active: boolean;
  s: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  vs: number;
  life: number;
  colorIdx: number;
}

export interface IntruderSiteVisual {
  id: string;
  gx: number;
  gy: number;
  gz: number;
  intruderName: string;
  buildingName?: string;
  liveWx?: number;
  liveWs?: number;
  online?: boolean;
  createdAt: number;
}

export interface NamedBuildingVisual {
  id: string;
  name: string;
  ownerName?: string;
  gx: number;
  gy: number;
  gz: number;
}

export interface NavTargetVisual {
  name: string;
  wx: number;
  ws: number;
}
