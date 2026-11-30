export type ArcadeGameId = 'snowball' | 'cs16';

export type ArcadeConnectionStatus = 'offline' | 'connecting' | 'online';

export interface ArcadeRoomSpec {
  id: string;              // e.g. 'snow-1', 'snow-2', 'snow-3', 'cs-1', 'cs-2', 'cs-3'
  gameId: ArcadeGameId;
  roomNumber: 1 | 2 | 3;
  code: string;            // e.g. 'SNOW-01', 'CS-01'
  nameZh: string;
  nameEn: string;
  mapName: string;         // e.g. 'FROST FIELD', 'de_dust2'
  modeZh: string;
  modeEn: string;
  descZh: string;
  descEn: string;
  maxPlayers: number;
  baseOccupancy: number;   // initial bot/player count for lobby display
  accentHex: string;
  rewardCoins: number;
}

export interface ArcadeRoomPresence {
  roomId: string;
  gameId: ArcadeGameId;
  humanCount: number;
  humanNames: string[];
  pingMs?: number;
}

export interface ArcadeLeaderboardEntry {
  id: string;
  name: string;
  score: number;
  isLocal: boolean;
  isHuman: boolean;
  color?: string;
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
  rank?: number;
  totalCompetitors?: number;
  mass?: number;
  cellCount?: number;
  splitReady?: boolean;
  ejectReady?: boolean;
  leaderboard?: ArcadeLeaderboardEntry[];
  onlineHumans?: number;
  connectionStatus?: ArcadeConnectionStatus;
}

export interface ArcadePeerStatePacket {
  id: string;
  name: string;
  roomId: string;
  gameId: ArcadeGameId;
  ts: number;
  cts?: number;
  snow?: {
    alive: boolean;
    color: string;
    kills: number;
    totalMass: number;
    cells: Array<{ id: number; x: number; y: number; vx: number; vy: number; mass: number }>;
  };
  cs?: {
    team: 'CT' | 'T';
    x: number;
    y: number;
    vx?: number;
    vy?: number;
    angle: number;
    hp: number;
    alive: boolean;
    weaponId: 'ak47' | 'm4a1' | 'awp' | 'deagle';
    walkPhase: number;
    muzzle: boolean;
    kills: number;
    deaths: number;
  };
}

export type ArcadeNetEvent =
  | {
      t: 'snow_eat';
      roomId: string;
      from: string;
      fromName: string;
      victimId: string;
      victimName: string;
      victimCellId: number;
      gainedMass: number;
      ts: number;
    }
  | {
      t: 'snow_eject';
      roomId: string;
      from: string;
      x: number;
      y: number;
      vx: number;
      vy: number;
      color: string;
      mass: number;
      ts: number;
    }
  | {
      t: 'snow_pellet';
      roomId: string;
      from: string;
      pelletId: number;
      ts: number;
    }
  | {
      t: 'cs_shot';
      roomId: string;
      from: string;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      weaponId: 'ak47' | 'm4a1' | 'awp' | 'deagle';
      ts: number;
    }
  | {
      t: 'cs_hit';
      roomId: string;
      from: string;
      fromName: string;
      fromTeam: 'CT' | 'T';
      to: string;
      damage: number;
      headshot: boolean;
      weapon: string;
      ts: number;
    }
  | {
      t: 'cs_kill';
      roomId: string;
      killerId: string;
      killerName: string;
      killerTeam: 'CT' | 'T';
      victimId: string;
      victimName: string;
      victimTeam: 'CT' | 'T';
      weapon: string;
      headshot: boolean;
      ts: number;
    };

export interface ArcadeNetBridge {
  readonly localId: string;
  readonly localName: string;
  getStatus(): ArcadeConnectionStatus;
  getRoomPeers(roomId: string): ArcadePeerStatePacket[];
  getRoomHumanCount(roomId: string): number;
  getRoomSeed(roomId: string): number;
  isRoomHost(roomId: string): boolean;
  publishState(packet: Omit<ArcadePeerStatePacket, 'id' | 'name' | 'ts'>): void;
  publishEvent(event: ArcadeNetEvent): void;
  onEvent(handler: (event: ArcadeNetEvent) => void): () => void;
  onPeersChange(handler: (peers: ArcadePeerStatePacket[]) => void): () => void;
}

export interface ArcadeSessionCallbacks {
  onHudUpdate?: (snap: ArcadeHudSnapshot) => void;
  onMatchEnd?: (result: ArcadeMatchResult) => void;
  net?: ArcadeNetBridge;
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
    nameZh: '1号房 · 冰原初雪',
    nameEn: 'Room 1 · Frost Field',
    mapName: 'FROST FIELD',
    modeZh: '经典吞噬混战',
    modeEn: 'Classic Snowball Devour',
    descZh: '吞噬雪晶与比你小的对手越滚越大，支持分裂冲刺与喷雪。',
    descEn: 'Devour snow crystals and smaller rivals to roll bigger, with split dash and snow eject.',
    maxPlayers: 12,
    baseOccupancy: 8,
    accentHex: '#2ee6d6',
    rewardCoins: 140,
  },
  {
    id: 'snow-2',
    gameId: 'snowball',
    roomNumber: 2,
    code: 'SNOW-02',
    nameZh: '2号房 · 霜刺裂谷',
    nameEn: 'Room 2 · Spike Rift',
    mapName: 'SPIKE RIFT',
    modeZh: '冰刺分裂博弈',
    modeEn: 'Frost Spike Tactics',
    descZh: '高密度霜刺陷阱，巨球撞刺爆裂，小球逆袭翻盘。',
    descEn: 'High-density frost spike traps burst giant snowballs on contact for tactical comebacks.',
    maxPlayers: 14,
    baseOccupancy: 10,
    accentHex: '#56c2ff',
    rewardCoins: 180,
  },
  {
    id: 'snow-3',
    gameId: 'snowball',
    roomNumber: 3,
    code: 'SNOW-03',
    nameZh: '3号房 · 极光冰核',
    nameEn: 'Room 3 · Aurora Core',
    mapName: 'AURORA CORE',
    modeZh: '极速冰面狂潮',
    modeEn: 'Hyper Ice Frenzy',
    descZh: '低摩擦滑行 + 金色高能雪核刷新，极致冲刺吞噬。',
    descEn: 'Low-friction ice glide with golden high-energy snow cores for high-speed split devours.',
    maxPlayers: 16,
    baseOccupancy: 12,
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
    descZh: '经典沙漠二木门、中路狙击线与A/B包点对枪，重温战术竞技黄金年代。',
    descEn: 'Iconic sandstone lanes, mid double doors, and A/B site gunfights from the golden era.',
    maxPlayers: 10,
    baseOccupancy: 9,
    accentHex: '#ff9429',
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
    descZh: '对称冰柱四方阵，开局瞬秒刚枪，高节奏雪地死亡竞赛。',
    descEn: 'Symmetrical four-pillar ice arena built for instant sightlines and non-stop deathmatch.',
    maxPlayers: 12,
    baseOccupancy: 11,
    accentHex: '#63d2ff',
    rewardCoins: 240,
  },
] as const;
