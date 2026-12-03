import { AVATAR_COUNT } from '../../game/PixelAvatars';
import type { BlockType } from '../../game/VoxelWorld';
import { BIKE_PALETTES, BOT_PALETTE, type WeaponType } from '../../game/types';
import type { WeatherId } from '../../game/WeatherSystem';
import type {
  GameAccount,
  GuestMigrationPreview,
  ServerConnStatus,
  ServerHealthInfo,
} from '../../net/ServerClient';
import type { AbilityId } from '../../vfx/types';
import type { RadialWheelAim } from '../RadialWheelOverlay';

export type ConnectionStatus = 'connecting' | 'online' | 'offline';
export type ToastAccent = 'gold' | 'cyan' | 'red';
export type BroadcastAccent = 'gold' | 'cyan' | 'red' | 'green';

export interface SniperCandidate {
  id: string;
  name: string;
  distM: number;
  avatarIdx: number;
}

export interface NavHudTarget {
  name: string;
  distanceM: number;
  /**
   * Relative bearing to target in radians:
   * 0 = straight ahead (arrow points UP),
   * positive = clockwise / right,
   * negative = counter-clockwise / left,
   * ±PI = directly behind (arrow points DOWN).
   */
  relativeAngleRad: number;
}

export type TouchInputPatch = Partial<{
  left: boolean;
  right: boolean;
  brake: boolean;
  nitro: boolean;
  wheelie: boolean;
  attackLeft: boolean;
  attackRight: boolean;
  attackAuto: boolean;
  analogSteer: number | null;
}>;

export interface HudCallbacks {
  onNameChange(name: string): void;
  onAvatarChange(avatarIdx: number): void;
  onCustomAvatarUpload(file: File): void;
  onClearCustomAvatar(): void;
  onUseItem(slotIndex?: number): void;
  onSelectSniperTarget(targetId: string): void;
  onCancelSniper(): void;
  onEditingName(editing: boolean): void;
  onToggleMute(): boolean;
  onTogglePixelScale(): number;
  onCycleCamera(): number;
  onCycleWeather?(): WeatherId;
  onSelectWeapon(w: WeaponType): void;
  onRegroupPack(): void;
  onGyroSteer(steer: number | null): void;
  onRoomModalToggle?(open: boolean): void;
  onJoinRoom?(room: string, password: string, title?: string): Promise<void>;
  onCopyRoomLink?(): void;
  onRenameRoom?(title: string): void;
  onRefreshLobbyRooms?(): void;
  onTouchInput?(patch: TouchInputPatch): void;
  onToggleDismount?(): void;
  onReturnToTrack?(): void;
  onSelectBlock?(block: BlockType): void;
  onBreakBlock?(): void;
  onPlaceBlock?(): void;
  onClearBlocks?(): void;
  onFootTouchInput?(patch: { forward?: number; strafe?: number; jump?: boolean; sprint?: boolean }): void;
  onServerModalToggle?(open: boolean): void;
  onSaveServerUrl?(url: string): Promise<ServerHealthInfo>;
  onResetServerUrl?(): Promise<ServerHealthInfo>;
  onPingServer?(url?: string): Promise<ServerHealthInfo>;
  onAccountLogin?(username: string, password: string): Promise<{ ok: boolean; error?: string }>;
  onAccountRegister?(
    username: string,
    password: string,
    displayName: string
  ): Promise<{ ok: boolean; error?: string }>;
  onAccountLogout?(): void;
  onMigrateGuestData?(): Promise<{ ok: boolean; summary?: string; error?: string }>;
  onOpenEconomy?(tab?: 'shop' | 'market' | 'bag' | 'blueprints'): void;
  onOpenAiBuilder?(): void;
  onOpenWorldMap?(): void;
  onOpenPlayers?(): void;
  onOpenAvatarStudio?(): void;
  onOpenArcadeCity?(): void;
  onInteract?(): void;
  onStashItem?(): void;
  onFireBagItem?(bagIndex: number): void;
  onEquipBagItem?(bagIndex: number): void;
  onCancelNavigation?(): void;
  onDrawerToggle?(open: boolean): void;
  onTogglePerf?(): boolean;
  onToggleSkillMode?(): void;
  onCastAbility?(id: AbilityId, aim?: RadialWheelAim | null): void;
  onSkillWheelAimChange?(id: AbilityId, aim: RadialWheelAim | null): void;
  onWheelOpen?(): void;
  onWheelTick?(layer: number, isLayerSwitch: boolean): void;
  onWheelLock?(): void;
  onWheelConfirm?(): void;
  onWheelClose?(cancelled: boolean): void;
  getAbilityCooldown?(id: AbilityId): { remaining: number; total: number } | null;
  onReplayTutorial?(): void;
}

export type { GameAccount, GuestMigrationPreview, ServerConnStatus, ServerHealthInfo };

export const CROSSHAIR_STORAGE_KEY = 'vibe_moto_crosshair';
export const MATERIAL_WHEEL_STORAGE_KEY = 'vm-material-wheel-v1';
export const SKILL_WHEEL_STORAGE_KEY = 'vm-skill-wheel-v1';

export const ABILITY_SHORT_ZH: Record<AbilityId, string> = {
  rift_sever: '裂隙',
  solar_phoenix: '凤凰',
  gravity_singularity: '奇点',
  worldroot_bloom: '世界树',
  frost_lance: '冰枪',
  storm_lance: '雷枪',
  cinder_fall: '陨石',
  nova_beam: '光束',
  voltaic_snare: '雷笼',
  glacial_crown: '冰冠',
};

export const ABILITY_SHORT_EN: Record<AbilityId, string> = {
  rift_sever: 'Rift',
  solar_phoenix: 'Phnx',
  gravity_singularity: 'Hole',
  worldroot_bloom: 'Root',
  frost_lance: 'Frst',
  storm_lance: 'Strm',
  cinder_fall: 'Cind',
  nova_beam: 'Nova',
  voltaic_snare: 'Cage',
  glacial_crown: 'Crwn',
};

export const BLOCK_SHORT_ZH: Record<BlockType, string> = {
  1: '草块',
  2: '圆石',
  3: '木板',
  4: '红砖',
  5: '原木',
  6: '树叶',
  7: '玻璃',
  8: '霓虹',
  9: '赛道',
  10: '电脑',
};

export const BLOCK_SHORT_EN: Record<BlockType, string> = {
  1: 'Grs',
  2: 'Stn',
  3: 'Wod',
  4: 'Brk',
  5: 'Log',
  6: 'Lef',
  7: 'Gls',
  8: 'Neo',
  9: 'Rod',
  10: 'PC',
};

export function getRiderColor(colorIdx: number, isBot: boolean): string {
  if (isBot) return BOT_PALETTE.primary;
  const idx = ((colorIdx % BIKE_PALETTES.length) + BIKE_PALETTES.length) % BIKE_PALETTES.length;
  return BIKE_PALETTES[idx].primary;
}

export function normalizeAvatarIdx(avatarIdx: number): number {
  if (!Number.isFinite(avatarIdx)) return 0;
  return ((Math.floor(avatarIdx) % AVATAR_COUNT) + AVATAR_COUNT) % AVATAR_COUNT;
}

export function formatDeltaMeters(rounded: number): string {
  if (rounded === 0) return '0m';
  const sign = rounded > 0 ? '+' : '-';
  const abs = Math.abs(rounded);
  if (abs >= 1000) return `${sign}${(abs / 1000).toFixed(1)}km`;
  return `${sign}${abs}m`;
}

export function formatShieldClock(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${rem < 10 ? '0' : ''}${rem}`;
}
