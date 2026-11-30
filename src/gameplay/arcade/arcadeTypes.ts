export type ArcadeGameId = 'snowball' | 'cs16';

export interface ArcadeRoomSpec {
  id: string;              // e.g. 'snow-1', 'snow-2', 'snow-3', 'cs-1', 'cs-2', 'cs-3'
  gameId: ArcadeGameId;
  roomNumber: 1 | 2 | 3;
  code: string;            // e.g. 'SNOW-01', 'CS-01'
  nameZh: string;
  nameEn: string;
  mapName: string;         // e.g. 'FROST VILLAGE', 'de_dust2'
  modeZh: string;
  modeEn: string;
  descZh: string;
  descEn: string;
  maxPlayers: number;
  baseOccupancy: number;   // initial bot/player count for lobby display
  accentHex: string;
  rewardCoins: number;
}

export interface ArcadeMatchResult {
  gameId: ArcadeGameId;
  roomId: string;
  won: boolean;
  playerScore: number;
  enemyScore: number;
  kills: number;
  deaths: number;
  coinsEarned: number;
  summaryZh: string;
  summaryEn: string;
}

export interface ArcadeHudSnapshot {
  playerScore: number;
  enemyScore: number;
  targetScore: number;
  timeRemainingSec: number;
  hp: number;
  maxHp: number;
  armor?: number;
  kills: number;
  deaths: number;
  streak: number;
  weaponLabel?: string;
  ammoLabel?: string;
  chargeRatio?: number;    // 0..1 snowball charge
  statusHintZh: string;
  statusHintEn: string;
  killFeed: string[];
  matchOver: boolean;
  result?: ArcadeMatchResult;
}

export interface ArcadeSessionCallbacks {
  onHudUpdate?: (snap: ArcadeHudSnapshot) => void;
  onMatchEnd?: (result: ArcadeMatchResult) => void;
}

export interface ArcadeGameSession {
  readonly gameId: ArcadeGameId;
  readonly room: ArcadeRoomSpec;
  start(): void;
  restart(): void;
  resize(width: number, height: number): void;
  destroy(): void;
  getHudSnapshot(): ArcadeHudSnapshot;
  /** Optional mobile touch helpers */
  setTouchMove?(dx: number, dy: number): void;
  setTouchAim?(dx: number, dy: number): void;
  triggerPrimaryAction?(active: boolean): void;
  triggerSecondaryAction?(): void;
  selectSlot?(slot: number): void;
}

export const SNOWBALL_ROOMS: readonly ArcadeRoomSpec[] = [
  {
    id: 'snow-1',
    gameId: 'snowball',
    roomNumber: 1,
    code: 'SNOW-01',
    nameZh: '1号房 · 冰湖雪镇',
    nameEn: 'Room 1 · Frost Village',
    mapName: 'FROST VILLAGE',
    modeZh: '4v4 经典雪战',
    modeEn: '4v4 Classic Snow Brawl',
    descZh: '木屋雪人掩体林立，蓄力巨型雪球击退对手，先达15次淘汰获胜。',
    descEn: 'Duck behind frosted cabins and snowmen, charge mega-snowballs, first to 15 KOs wins.',
    maxPlayers: 8,
    baseOccupancy: 7,
    accentHex: '#38e2d4',
    rewardCoins: 120,
  },
  {
    id: 'snow-2',
    gameId: 'snowball',
    roomNumber: 2,
    code: 'SNOW-02',
    nameZh: '2号房 · 暴风雪堡',
    nameEn: 'Room 2 · Blizzard Fort',
    mapName: 'BLIZZARD FORT',
    modeZh: '5v5 破墙据点',
    modeEn: '5v5 Fort Siege',
    descZh: '可击碎雪砖堡垒叠加周期性暴风雪狂风，重球破防强攻中路！',
    descEn: 'Smash destructible snow-fort walls while battling periodic blizzard gusts across the courtyard.',
    maxPlayers: 10,
    baseOccupancy: 9,
    accentHex: '#56c2ff',
    rewardCoins: 180,
  },
  {
    id: 'snow-3',
    gameId: 'snowball',
    roomNumber: 3,
    code: 'SNOW-03',
    nameZh: '3号房 · 极光雪巅',
    nameEn: 'Room 3 · Aurora Summit',
    mapName: 'AURORA SUMMIT',
    modeZh: '6v6 滑冰狂热',
    modeEn: '6v6 Ice Rink Frenzy',
    descZh: '极光映照低摩擦冰湖，争夺金色三连雪球道具，极速漂移对轰！',
    descEn: 'Low-friction aurora ice rink with golden triple-snowball powerups and high-speed drifts.',
    maxPlayers: 12,
    baseOccupancy: 11,
    accentHex: '#7ef7d4',
    rewardCoins: 240,
  },
] as const;

export const CS16_ROOMS: readonly ArcadeRoomSpec[] = [
  {
    id: 'cs-1',
    gameId: 'cs16',
    roomNumber: 1,
    code: 'CS-01',
    nameZh: '1号房 · de_dust2',
    nameEn: 'Room 1 · de_dust2',
    mapName: 'de_dust2',
    modeZh: '5v5 沙漠经典',
    modeEn: '5v5 Desert Classic',
    descZh: '经典沙漠二木门、中路狙击线与A/B包点对枪，重温网吧黄金年代。',
    descEn: 'Iconic sandstone lanes, mid double doors, and A/B site gunfights from the golden era.',
    maxPlayers: 10,
    baseOccupancy: 9,
    accentHex: '#ff9f1c',
    rewardCoins: 150,
  },
  {
    id: 'cs-2',
    gameId: 'cs16',
    roomNumber: 2,
    code: 'CS-02',
    nameZh: '2号房 · cs_italy',
    nameEn: 'Room 2 · cs_italy',
    mapName: 'cs_italy',
    modeZh: '4v4 意大利巷战',
    modeEn: '4v4 Italy Alley Brawl',
    descZh: '暖色调石拱长廊与市集木箱近中距离快节奏卡点交火。',
    descEn: 'Terracotta archways, market crates, and tight close-to-mid tactical alley duels.',
    maxPlayers: 8,
    baseOccupancy: 7,
    accentHex: '#ff7b3b',
    rewardCoins: 180,
  },
  {
    id: 'cs-3',
    gameId: 'cs16',
    roomNumber: 3,
    code: 'CS-03',
    nameZh: '3号房 · fy_iceworld',
    nameEn: 'Room 3 · fy_iceworld',
    mapName: 'fy_iceworld',
    modeZh: '6v6 雪地乱斗',
    modeEn: '6v6 Iceworld Chaos',
    descZh: '对称冰柱四方阵，开局瞬秒刚枪，极致爽快的雪地死亡竞赛！',
    descEn: 'Symmetrical four-pillar ice arena built for instant sightlines and non-stop deathmatch.',
    maxPlayers: 12,
    baseOccupancy: 11,
    accentHex: '#63d2ff',
    rewardCoins: 240,
  },
] as const;
