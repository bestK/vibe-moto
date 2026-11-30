import {
  CS16_ROOMS,
  type ArcadeConnectionStatus,
  type ArcadeGameId,
  type ArcadeGameSession,
  type ArcadeHudSnapshot,
  type ArcadeLeaderboardEntry,
  type ArcadeMatchResult,
  type ArcadeNetBridge,
  type ArcadeNetEvent,
  type ArcadePeerStatePacket,
  type ArcadeRoomSpec,
  type ArcadeSessionCallbacks,
} from './arcadeTypes';
import {
  PeerClockEstimator,
  SnapshotBuffer,
  evalClampedHermite,
  evalDampedExtrap,
  type HermiteEvalResult,
  type SnapshotQueryResult,
} from '../../net/SyncInterpolator';

type Team = 'CT' | 'T';
type WeaponId = 'ak47' | 'm4a1' | 'awp' | 'deagle';
type MapThemeId = 'dust2' | 'italy' | 'iceworld';

interface WeaponSpec {
  slot: 1 | 2 | 3 | 4;
  id: WeaponId;
  name: string;
  shortName: string;
  damageBody: number;
  damageHead: number;
  fireInterval: number;
  reloadTime: number;
  magSize: number;
  reserveMax: number;
  auto: boolean;
  recoilKick: number;
  baseSpread: number;
  maxSpread: number;
  canScope: boolean;
  tracerColor: string;
}

interface WeaponAmmoState {
  mag: number;
  reserve: number;
}

interface Vec2 {
  x: number;
  y: number;
}

interface MapConfig {
  id: string;
  theme: MapThemeId;
  mapName: string;
  teamSize: number;
  grid: number[][];
  width: number;
  height: number;
  ctSpawns: Vec2[];
  tSpawns: Vec2[];
  waypoints: Vec2[];
  skyTop: [number, number, number];
  skyHorizon: [number, number, number];
  fogColor: [number, number, number];
  sunColor: [number, number, number];
  sunAngle: number;
  ambientFloorFogDist: number;
}

interface BotAgent {
  id: string;
  name: string;
  team: Team;
  x: number;
  y: number;
  angle: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  respawnTimer: number;
  deathAnim: number; // 0..1 when dead
  walkPhase: number;
  hitFlash: number;
  muzzleFlash: number;
  fireCooldown: number;
  reactionTimer: number;
  strafeDir: number;
  strafeTimer: number;
  waypointIdx: number;
  weaponId: WeaponId;
  spottedTimer: number;
  visibleToPlayer: boolean;
  spawnProtect: number;
  kills: number;
  deaths: number;
}

interface CsRemoteSnap {
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  walkPhase: number;
  sampleMs: number;
  arrivalMs: number;
}

interface RemoteHumanAgent {
  id: string;
  name: string;
  team: Team;
  x: number;
  y: number;
  angle: number;
  targetX: number;
  targetY: number;
  targetAngle: number;
  clock: PeerClockEstimator;
  buf: SnapshotBuffer<CsRemoteSnap>;
  errX: number;
  errY: number;
  wasExtrap: boolean;
  lastSampleKey: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  deathAnim: number;
  walkPhase: number;
  targetWalkPhase: number;
  hitFlash: number;
  muzzleFlash: number;
  weaponId: WeaponId;
  spottedTimer: number;
  visibleToPlayer: boolean;
  kills: number;
  deaths: number;
  lastPacketTs: number;
}

interface SoldierRenderable {
  name: string;
  team: Team;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  deathAnim: number;
  walkPhase: number;
  hitFlash: number;
  muzzleFlash: number;
  weaponId: WeaponId;
  isHuman: boolean;
  onVisible: () => void;
}

interface TracerEffect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  life: number;
  maxLife: number;
  fromPlayer: boolean;
}

interface ImpactParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  color: string;
  size: number;
  life: number;
  maxLife: number;
}

interface KillFeedItem {
  text: string;
  killerTeam: Team;
  victimTeam: Team;
  killer: string;
  victim: string;
  weapon: string;
  headshot: boolean;
  age: number;
}

interface DamageIndicator {
  fromX: number;
  fromY: number;
  alpha: number;
}

interface TextureBank {
  walls: Record<number, Uint8Array>;
  floor: Uint8Array;
}

const TARGET_SCORE = 12;
const MATCH_DURATION_SEC = 90;
const TEX_SIZE = 64;
const PLAYER_RADIUS = 0.28;
const BOT_RADIUS = 0.28;
const PLAYER_SPEED = 4.35;
const BOT_SPEED = 2.65;

const WEAPONS: readonly WeaponSpec[] = [
  {
    slot: 1,
    id: 'ak47',
    name: 'AK-47',
    shortName: 'AK-47',
    damageBody: 36,
    damageHead: 118,
    fireInterval: 0.105,
    reloadTime: 1.65,
    magSize: 30,
    reserveMax: 90,
    auto: true,
    recoilKick: 0.024,
    baseSpread: 0.009,
    maxSpread: 0.056,
    canScope: false,
    tracerColor: '#ffe07a',
  },
  {
    slot: 2,
    id: 'm4a1',
    name: 'M4A1',
    shortName: 'M4A1',
    damageBody: 29,
    damageHead: 94,
    fireInterval: 0.088,
    reloadTime: 1.5,
    magSize: 30,
    reserveMax: 90,
    auto: true,
    recoilKick: 0.015,
    baseSpread: 0.006,
    maxSpread: 0.038,
    canScope: false,
    tracerColor: '#9be7ff',
  },
  {
    slot: 3,
    id: 'awp',
    name: 'AWP',
    shortName: 'AWP',
    damageBody: 125,
    damageHead: 260,
    fireInterval: 1.12,
    reloadTime: 2.05,
    magSize: 10,
    reserveMax: 30,
    auto: false,
    recoilKick: 0.052,
    baseSpread: 0.0015,
    maxSpread: 0.048,
    canScope: true,
    tracerColor: '#fff6c4',
  },
  {
    slot: 4,
    id: 'deagle',
    name: 'Desert Eagle',
    shortName: 'DEAGLE',
    damageBody: 54,
    damageHead: 138,
    fireInterval: 0.27,
    reloadTime: 1.4,
    magSize: 7,
    reserveMax: 35,
    auto: false,
    recoilKick: 0.034,
    baseSpread: 0.009,
    maxSpread: 0.044,
    canScope: false,
    tracerColor: '#ffd28e',
  },
] as const;

const CT_BOT_NAMES = [
  'SAS_Bravo',
  'GIGN_Viper',
  'GSG9_Kilo',
  'SEAL_Ghost',
  'Urban_Fox',
  'Delta_Six',
];

const T_BOT_NAMES = [
  'Leet_Krew',
  'Phoenix_X',
  'Arctic_07',
  'Guerilla_9',
  'Dust_Sniper',
  'Cobra_1337',
];

function parseGrid(rows: string[]): number[][] {
  return rows.map((row) =>
    row.split('').map((ch) => {
      const n = Number(ch);
      return Number.isFinite(n) ? n : 1;
    }),
  );
}

const MAP_DUST2: MapConfig = {
  id: 'cs-1',
  theme: 'dust2',
  mapName: 'de_dust2',
  teamSize: 5,
  grid: parseGrid([
    '11111111111111111111',
    '10000000000000000001',
    '10000000000000000001',
    '10440011000011004401',
    '10000010000001000001',
    '12200010000001000221',
    '10000000000000000001',
    '10500010000001000501',
    '10000011300311000001',
    '10040000000000004001',
    '10000000000000000001',
    '10000011300311000001',
    '10040010000001004001',
    '12200000000000000221',
    '10000010000001000001',
    '10400010000001000401',
    '10000000000000000001',
    '10000000000000000001',
    '10004000000000040001',
    '11111111111111111111',
  ]),
  width: 20,
  height: 20,
  ctSpawns: [
    { x: 9.5, y: 16.5 },
    { x: 7.5, y: 16.8 },
    { x: 11.5, y: 16.8 },
    { x: 4.5, y: 16.5 },
    { x: 15.5, y: 16.5 },
  ],
  tSpawns: [
    { x: 9.5, y: 2.3 },
    { x: 7.5, y: 2.2 },
    { x: 11.5, y: 2.2 },
    { x: 4.5, y: 2.4 },
    { x: 15.5, y: 2.4 },
  ],
  waypoints: [
    { x: 9.5, y: 10.0 },
    { x: 9.5, y: 6.5 },
    { x: 9.5, y: 13.5 },
    { x: 4.5, y: 10.0 },
    { x: 15.5, y: 10.0 },
    { x: 4.5, y: 6.5 },
    { x: 15.5, y: 6.5 },
    { x: 4.5, y: 14.0 },
    { x: 15.5, y: 14.0 },
    { x: 2.5, y: 10.5 },
    { x: 17.5, y: 10.5 },
    { x: 9.5, y: 4.2 },
    { x: 9.5, y: 15.2 },
  ],
  skyTop: [122, 166, 206],
  skyHorizon: [236, 214, 166],
  fogColor: [188, 160, 114],
  sunColor: [255, 245, 205],
  sunAngle: -Math.PI * 0.35,
  ambientFloorFogDist: 17,
};

const MAP_ITALY: MapConfig = {
  id: 'cs-2',
  theme: 'italy',
  mapName: 'cs_italy',
  teamSize: 4,
  grid: parseGrid([
    '11111111111111111111',
    '10000000000000000001',
    '10002200000000220001',
    '10000000000000000001',
    '10110015000051001101',
    '10100000000000000101',
    '10300010000001000301',
    '10000010400401000001',
    '12200000000000000221',
    '10000500000000500001',
    '10000500000000500001',
    '12200000000000000221',
    '10000010400401000001',
    '10300010000001000301',
    '10100000000000000101',
    '10110015000051001101',
    '10000000000000000001',
    '10002200000000220001',
    '10000000000000000001',
    '11111111111111111111',
  ]),
  width: 20,
  height: 20,
  ctSpawns: [
    { x: 9.5, y: 16.5 },
    { x: 7.5, y: 16.5 },
    { x: 11.5, y: 16.5 },
    { x: 2.5, y: 16.5 },
  ],
  tSpawns: [
    { x: 9.5, y: 2.5 },
    { x: 7.5, y: 2.5 },
    { x: 11.5, y: 2.5 },
    { x: 17.5, y: 2.5 },
  ],
  waypoints: [
    { x: 9.5, y: 9.8 },
    { x: 7.5, y: 9.8 },
    { x: 12.5, y: 9.8 },
    { x: 4.5, y: 10.0 },
    { x: 15.5, y: 10.0 },
    { x: 4.5, y: 5.5 },
    { x: 15.5, y: 5.5 },
    { x: 4.5, y: 14.5 },
    { x: 15.5, y: 14.5 },
    { x: 9.5, y: 5.5 },
    { x: 9.5, y: 14.5 },
  ],
  skyTop: [88, 134, 184],
  skyHorizon: [236, 194, 148],
  fogColor: [164, 136, 114],
  sunColor: [255, 226, 178],
  sunAngle: -Math.PI * 0.62,
  ambientFloorFogDist: 16,
};

const MAP_ICEWORLD: MapConfig = {
  id: 'cs-3',
  theme: 'iceworld',
  mapName: 'fy_iceworld',
  teamSize: 6,
  grid: parseGrid([
    '22222222222222222222',
    '20000000000000000002',
    '20000000000000000002',
    '20040000000000004002',
    '20000555000055500002',
    '20000515000051500002',
    '20000555000055500002',
    '20000000000000000002',
    '20030000000000003002',
    '20000000000000000002',
    '20000000000000000002',
    '20030000000000003002',
    '20000000000000000002',
    '20000555000055500002',
    '20000515000051500002',
    '20000555000055500002',
    '20040000000000004002',
    '20000000000000000002',
    '20000000000000000002',
    '22222222222222222222',
  ]),
  width: 20,
  height: 20,
  ctSpawns: [
    { x: 9.5, y: 17.5 },
    { x: 7.2, y: 17.5 },
    { x: 11.8, y: 17.5 },
    { x: 3.5, y: 17.5 },
    { x: 16.5, y: 17.5 },
    { x: 10.5, y: 17.8 },
  ],
  tSpawns: [
    { x: 9.5, y: 2.2 },
    { x: 7.2, y: 2.2 },
    { x: 11.8, y: 2.2 },
    { x: 3.5, y: 2.2 },
    { x: 16.5, y: 2.2 },
    { x: 10.5, y: 1.8 },
  ],
  waypoints: [
    { x: 9.5, y: 9.8 },
    { x: 9.5, y: 7.2 },
    { x: 9.5, y: 12.5 },
    { x: 3.2, y: 9.8 },
    { x: 16.8, y: 9.8 },
    { x: 2.5, y: 5.5 },
    { x: 17.5, y: 5.5 },
    { x: 2.5, y: 14.5 },
    { x: 17.5, y: 14.5 },
    { x: 6.5, y: 10.0 },
    { x: 13.5, y: 10.0 },
  ],
  skyTop: [108, 162, 208],
  skyHorizon: [212, 238, 250],
  fogColor: [164, 204, 224],
  sunColor: [236, 250, 255],
  sunAngle: -Math.PI * 0.45,
  ambientFloorFogDist: 19,
};

function getMapConfig(room: ArcadeRoomSpec): MapConfig {
  if (room.id === 'cs-2' || room.roomNumber === 2) return MAP_ITALY;
  if (room.id === 'cs-3' || room.roomNumber === 3) return MAP_ICEWORLD;
  return MAP_DUST2;
}

function hash2d(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = ((h ^ (h >> 13)) * 1274126177) | 0;
  return ((h ^ (h >> 16)) >>> 0) / 4294967295;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function normalizeAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function hashId32(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function createProceduralTextures(theme: MapThemeId): TextureBank {
  const makeTex = (
    fn: (x: number, y: number) => [number, number, number],
  ): Uint8Array => {
    const arr = new Uint8Array(TEX_SIZE * TEX_SIZE * 3);
    let idx = 0;
    for (let y = 0; y < TEX_SIZE; y++) {
      for (let x = 0; x < TEX_SIZE; x++) {
        const [r, g, b] = fn(x, y);
        arr[idx++] = clamp(r | 0, 0, 255);
        arr[idx++] = clamp(g | 0, 0, 255);
        arr[idx++] = clamp(b | 0, 0, 255);
      }
    }
    return arr;
  };

  const makeWoodCrate = (
    baseR: number,
    baseG: number,
    baseB: number,
  ): Uint8Array =>
    makeTex((x, y) => {
      const border = x < 5 || x >= 59 || y < 5 || y >= 59;
      const innerBorder =
        !border && (x === 5 || x === 58 || y === 5 || y === 58);
      const diag = Math.abs(x - y) < 4 || Math.abs(x + y - 63) < 4;
      const plankSeam = y % 12 === 0;
      const grain = (hash2d(x, y >> 1, 17) - 0.5) * 18;
      const nail =
        (x === 3 || x === 60) && (y === 3 || y === 60 || y === 31 || y === 32);
      if (nail) return [42, 34, 28];
      if (innerBorder) return [baseR * 0.56, baseG * 0.52, baseB * 0.48];
      if (border) {
        return [baseR * 0.88 + grain, baseG * 0.86 + grain, baseB * 0.82 + grain];
      }
      if (diag) {
        return [baseR * 0.94 + grain, baseG * 0.9 + grain, baseB * 0.84 + grain];
      }
      const seamMul = plankSeam ? 0.65 : 1.0;
      return [
        (baseR + grain) * seamMul,
        (baseG + grain) * seamMul,
        (baseB + grain) * seamMul,
      ];
    });

  if (theme === 'dust2') {
    const sandstoneWall = makeTex((x, y) => {
      const row = y >> 4;
      const brickX = (x + (row % 2) * 16) % 32;
      const mortar = y % 16 === 0 || brickX === 0;
      const n = (hash2d(x, y, 1) - 0.5) * 20;
      const weather = y > 50 ? (y - 50) * -2.2 : y < 6 ? -12 : 0;
      if (mortar) return [134 + n * 0.4, 114 + n * 0.4, 82 + n * 0.4];
      const brickTint = (hash2d(row, (x + (row % 2) * 16) >> 5, 9) - 0.5) * 18;
      return [
        196 + n + brickTint + weather,
        168 + n + brickTint + weather,
        122 + n + brickTint * 0.7 + weather,
      ];
    });

    const archPlaster = makeTex((x, y) => {
      const n = (hash2d(x, y, 2) - 0.5) * 18;
      const topTrim = y < 10 || (y >= 12 && y <= 14);
      const bottomBand = y > 54;
      if (topTrim) return [168 + n, 128 + n, 88 + n];
      if (bottomBand) return [142 + n, 118 + n, 86 + n];
      return [210 + n, 186 + n, 144 + n];
    });

    const dustDoubleDoors = makeTex((x, y) => {
      const seam = x === 31 || x === 32;
      const plank = x % 8 === 0;
      const frame = x < 4 || x >= 60 || y < 4;
      const ironBand = (y >= 14 && y <= 18) || (y >= 46 && y <= 50);
      const handle =
        (x >= 26 && x <= 29 && y >= 30 && y <= 37) ||
        (x >= 34 && x <= 37 && y >= 30 && y <= 37);
      const grain = (hash2d(x >> 1, y, 3) - 0.5) * 16;
      if (seam) return [32, 24, 18];
      if (handle) return [64, 68, 72];
      if (ironBand) return [54 + grain * 0.3, 52 + grain * 0.3, 50 + grain * 0.3];
      if (frame) return [84 + grain, 62 + grain, 42 + grain];
      const mul = plank ? 0.72 : 1.0;
      return [(118 + grain) * mul, (86 + grain) * mul, (56 + grain) * mul];
    });

    const crate = makeWoodCrate(156, 116, 68);

    const bombsiteWall = makeTex((x, y) => {
      const n = (hash2d(x, y, 5) - 0.5) * 18;
      // Classic Dust2 red spray-painted "A" stencil with target ring
      const dx = x - 32;
      const dy = y - 30;
      const dist = Math.hypot(dx, dy);
      const ring = dist >= 16 && dist <= 19;
      const leftLeg = y >= 18 && y <= 42 && Math.abs(x - (32 - (y - 18) * 0.48)) < 2.2;
      const rightLeg = y >= 18 && y <= 42 && Math.abs(x - (32 + (y - 18) * 0.48)) < 2.2;
      const crossBar = y >= 32 && y <= 35 && x >= 25 && x <= 39;
      if (ring || leftLeg || rightLeg || crossBar) {
        return [186 + n * 0.5, 42 + n * 0.3, 34 + n * 0.3];
      }
      const mortar = y % 16 === 0;
      if (mortar) return [138 + n * 0.4, 118 + n * 0.4, 86 + n * 0.4];
      return [202 + n, 174 + n, 128 + n];
    });

    const floor = makeTex((x, y) => {
      const n = (hash2d(x, y, 11) - 0.5) * 20;
      const tile = x % 32 === 0 || y % 32 === 0 ? -16 : 0;
      const pebble = hash2d(x >> 1, y >> 1, 13) > 0.94 ? -18 : 0;
      return [176 + n + tile + pebble, 148 + n + tile + pebble, 104 + n + tile + pebble];
    });

    return {
      walls: {
        1: sandstoneWall,
        2: archPlaster,
        3: dustDoubleDoors,
        4: crate,
        5: bombsiteWall,
      },
      floor,
    };
  }

  if (theme === 'italy') {
    const terracottaWall = makeTex((x, y) => {
      const n = (hash2d(x, y, 21) - 0.5) * 20;
      const exposedBrick = x > 14 && x < 42 && y > 38 && y < 56;
      if (exposedBrick) {
        const mortar = y % 6 === 0 || (x + ((y / 6) | 0) * 6) % 12 === 0;
        if (mortar) return [142, 126, 108];
        return [172 + n, 92 + n, 68 + n];
      }
      const trim = y < 8 ? -20 : y > 56 ? -24 : 0;
      return [196 + n + trim, 132 + n + trim, 94 + n + trim];
    });

    const shutterVilla = makeTex((x, y) => {
      const n = (hash2d(x, y, 22) - 0.5) * 16;
      const inWindow = x >= 16 && x <= 47 && y >= 14 && y <= 46;
      if (inWindow) {
        const frame = x < 19 || x > 44 || y < 17 || y > 43 || x === 31 || x === 32;
        if (frame) return [72, 54, 38];
        const slat = y % 4 === 0 ? -18 : 0;
        return [58 + slat + n * 0.4, 106 + slat + n * 0.4, 72 + slat + n * 0.4];
      }
      const sill = x >= 13 && x <= 50 && y >= 47 && y <= 50;
      if (sill) return [158 + n, 146 + n, 132 + n];
      return [218 + n, 198 + n, 166 + n];
    });

    const cellarDoor = makeTex((x, y) => {
      const n = (hash2d(x, y, 23) - 0.5) * 14;
      const arch = Math.hypot(x - 32, y - 24) > 26 && y < 24;
      if (arch) return [156 + n, 144 + n, 130 + n];
      const plank = x % 9 === 0 ? 0.72 : 1.0;
      const band = y === 26 || y === 27 || y === 48 || y === 49;
      if (band) return [52, 50, 48];
      return [(102 + n) * plank, (68 + n) * plank, (46 + n) * plank];
    });

    const marketCrate = makeWoodCrate(166, 114, 62);

    const limestonePillar = makeTex((x, y) => {
      const n = (hash2d(x, y, 25) - 0.5) * 18;
      const row = y >> 4;
      const seam = y % 16 === 0 || (x + (row % 2) * 16) % 32 === 0;
      if (seam) return [110 + n * 0.4, 102 + n * 0.4, 92 + n * 0.4];
      const shade = (hash2d(row, x >> 4, 26) - 0.5) * 16;
      return [176 + n + shade, 164 + n + shade, 146 + n + shade];
    });

    const floor = makeTex((x, y) => {
      const row = y >> 3;
      const cx = (x + (row % 2) * 8) % 16;
      const cy = y % 8;
      const groove = cx === 0 || cy === 0;
      const n = (hash2d(x, y, 29) - 0.5) * 16;
      const tint = (hash2d(row, (x + (row % 2) * 8) >> 4, 30) - 0.5) * 24;
      if (groove) return [72, 66, 62];
      return [128 + n + tint, 118 + n + tint, 108 + n + tint];
    });

    return {
      walls: {
        1: terracottaWall,
        2: shutterVilla,
        3: cellarDoor,
        4: marketCrate,
        5: limestonePillar,
      },
      floor,
    };
  }

  // fy_iceworld
  const crystalIce = makeTex((x, y) => {
    const n = (hash2d(x, y, 41) - 0.5) * 16;
    const facet = ((x + y) % 24 < 4 ? 22 : 0) + ((x - y + 64) % 32 < 2 ? 16 : 0);
    const seam = x % 32 === 0 || y % 32 === 0 ? -24 : 0;
    return [148 + n + facet + seam, 206 + n + facet + seam, 236 + n + facet * 0.7 + seam];
  });

  const glacierWall = makeTex((x, y) => {
    const n = (hash2d(x, y, 42) - 0.5) * 16;
    const snowCap = y < 10 + ((Math.sin(x * 0.3) * 3) | 0);
    if (snowCap) return [226 + n * 0.6, 240 + n * 0.5, 248 + n * 0.4];
    const row = y >> 4;
    const seam = y % 16 === 0 || (x + (row % 2) * 16) % 32 === 0;
    if (seam) return [74, 128, 164];
    return [112 + n, 174 + n, 212 + n];
  });

  const arcticBunker = makeTex((x, y) => {
    const n = (hash2d(x, y, 43) - 0.5) * 14;
    const border = x < 4 || x >= 60 || y < 4 || y >= 60;
    const rivet = (x === 6 || x === 57) && (y === 6 || y === 57 || y === 32);
    const frost = y < 12 ? 32 : 0;
    if (rivet) return [52, 74, 92];
    if (border) return [98 + n + frost, 128 + n + frost, 152 + n + frost];
    const stripe = y >= 28 && y <= 35 ? -16 : 0;
    return [132 + n + frost + stripe, 162 + n + frost + stripe, 186 + n + frost + stripe];
  });

  const iceCrate = makeWoodCrate(128, 172, 198);

  const icePillar = makeTex((x, y) => {
    const n = (hash2d(x, y, 45) - 0.5) * 12;
    const check = ((x >> 4) + (y >> 4)) % 2 === 0 ? 14 : -10;
    const seam = x % 16 === 0 || y % 16 === 0 ? -20 : 0;
    const sheen = Math.abs(x - y) < 3 ? 20 : 0;
    return [
      166 + n + check + seam + sheen,
      216 + n + check + seam + sheen,
      242 + n + check + seam + sheen * 0.6,
    ];
  });

  const floor = makeTex((x, y) => {
    const n = (hash2d(x, y, 47) - 0.5) * 12;
    const grid = x % 32 === 0 || y % 32 === 0 ? -18 : 0;
    const shimmer = ((x * 2 + y) % 48 < 3 ? 12 : 0);
    return [176 + n + grid + shimmer, 214 + n + grid + shimmer, 236 + n + grid + shimmer];
  });

  return {
    walls: {
      1: crystalIce,
      2: glacierWall,
      3: arcticBunker,
      4: iceCrate,
      5: icePillar,
    },
    floor,
  };
}

class RetroCsAudio {
  private ctx: AudioContext | null = null;
  private noiseBuf: AudioBuffer | null = null;

  private ensure(): AudioContext | null {
    try {
      if (!this.ctx) {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
      if (!this.noiseBuf && this.ctx) {
        const len = Math.floor(this.ctx.sampleRate * 0.35);
        const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const ch = buf.getChannelData(0);
        for (let i = 0; i < len; i++) {
          ch[i] = Math.random() * 2 - 1;
        }
        this.noiseBuf = buf;
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  playShot(weaponId: WeaponId): void {
    const ctx = this.ensure();
    if (!ctx || !this.noiseBuf) return;
    try {
      const now = ctx.currentTime;
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuf;

      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      if (weaponId === 'awp') {
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(1400, now);
        filter.frequency.exponentialRampToValueAtTime(180, now + 0.32);
        gain.gain.setValueAtTime(0.32, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.33);
      } else if (weaponId === 'ak47') {
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(920, now);
        filter.Q.value = 0.8;
        gain.gain.setValueAtTime(0.22, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      } else if (weaponId === 'm4a1') {
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(1450, now);
        filter.Q.value = 1.2;
        gain.gain.setValueAtTime(0.16, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
      } else {
        // deagle
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(1800, now);
        filter.frequency.exponentialRampToValueAtTime(320, now + 0.2);
        gain.gain.setValueAtTime(0.26, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.21);
      }

      noise.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      noise.start(now);
      noise.stop(now + 0.34);

      // Punchy low thump oscillator
      const osc = ctx.createOscillator();
      const oscGain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(weaponId === 'awp' ? 140 : 190, now);
      osc.frequency.exponentialRampToValueAtTime(42, now + 0.09);
      oscGain.gain.setValueAtTime(weaponId === 'awp' ? 0.26 : 0.14, now);
      oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
      osc.connect(oscGain);
      oscGain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.11);
    } catch {
      // Ignore audio errors on restricted environments
    }
  }

  playHeadshot(): void {
    const ctx = this.ensure();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1680, now);
      osc.frequency.exponentialRampToValueAtTime(980, now + 0.12);
      gain.gain.setValueAtTime(0.18, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.14);
    } catch {
      // Ignore
    }
  }

  playReload(): void {
    const ctx = this.ensure();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.setValueAtTime(760, now + 0.06);
      gain.gain.setValueAtTime(0.06, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.13);
    } catch {
      // Ignore
    }
  }

  destroy(): void {
    try {
      if (this.ctx) {
        void this.ctx.close().catch(() => {});
        this.ctx = null;
      }
    } catch {
      // Ignore
    }
  }
}

export class Cs16ArenaGame implements ArcadeGameSession {
  readonly gameId: ArcadeGameId = 'cs16';
  readonly room: ArcadeRoomSpec;

  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly playerName: string;
  private readonly callbacks?: ArcadeSessionCallbacks;
  private readonly net?: ArcadeNetBridge;
  private readonly map: MapConfig;
  private readonly textures: TextureBank;
  private readonly audio = new RetroCsAudio();

  // Multiplayer subscriptions & state
  private unsubNetEvent: (() => void) | null = null;
  private unsubNetPeers: (() => void) | null = null;
  private playerTeam: Team = 'CT';
  private initialTeamRebalanced = false;
  private matchElapsedSec = 0;
  private botReconcileAccum = 0;
  private botSerial = 0;
  private readonly remoteHumans = new Map<string, RemoteHumanAgent>();
  private readonly recentKillKeys: string[] = [];

  // Offscreen raycaster buffer
  private readonly rayCanvas: HTMLCanvasElement;
  private readonly rayCtx: CanvasRenderingContext2D;
  private rayImgData: ImageData;
  private bufW = 420;
  private bufH = 240;
  private zBuffer: Float32Array = new Float32Array(420);

  // Display dimensions
  private viewW = 960;
  private viewH = 540;
  private dpr = 1;

  // Lifecycle
  private rafId = 0;
  private running = false;
  private destroyed = false;
  private lastFrameMs = 0;
  private hudEmitAccum = 0;

  // Match state
  private ctScore = 0;
  private tScore = 0;
  private timeRemaining = MATCH_DURATION_SEC;
  private matchOver = false;
  private matchResult: ArcadeMatchResult | undefined;

  // Player state
  private px = 9.5;
  private pVx = 0;
  private pVy = 0;
  private readonly _csHermOut: HermiteEvalResult = { pos: 0, vel: 0 };
  private readonly _csQuery: SnapshotQueryResult<CsRemoteSnap> = {
    mode: 'hold',
    prev: { x: 0, y: 0, vx: 0, vy: 0, angle: 0, walkPhase: 0, sampleMs: 0, arrivalMs: 0 },
    next: { x: 0, y: 0, vx: 0, vy: 0, angle: 0, walkPhase: 0, sampleMs: 0, arrivalMs: 0 },
    u: 0,
    dtSec: 0,
    extrapSec: 0,
  };
  private py = 16.5;
  private pAngle = -Math.PI / 2;
  private pPitch = 0; // normalized -0.45..0.45
  private pHp = 100;
  private pArmor = 100;
  private pAlive = true;
  private pRespawnTimer = 0;
  private pSpawnProtect = 1.0;
  private pJumpZ = 0;
  private pJumpVel = 0;
  private pWalkPhase = 0;
  private pMoveSpeedNorm = 0;
  private pKills = 0;
  private pDeaths = 0;
  private pHeadshots = 0;
  private pStreak = 0;

  // Weapon state
  private activeSlot: 1 | 2 | 3 | 4 = 1;
  private ammoState: Record<WeaponId, WeaponAmmoState> = {
    ak47: { mag: 30, reserve: 90 },
    m4a1: { mag: 30, reserve: 90 },
    awp: { mag: 10, reserve: 30 },
    deagle: { mag: 7, reserve: 35 },
  };
  private fireCooldown = 0;
  private reloadTimer = 0;
  private reloadTotal = 0;
  private recoilOffset = 0;
  private spreadBloom = 0;
  private muzzleFlashTimer = 0;
  private scoped = false;
  private primaryHeld = false;
  private primaryConsumedSemi = false;

  // Feedback / VFX
  private hitmarkerTimer = 0;
  private hitmarkerHeadshot = false;
  private headshotBannerTimer = 0;
  private bannerText = '';
  private bannerColor = '#ffd447';
  private damageFlash = 0;
  private damageIndicators: DamageIndicator[] = [];
  private tracers: TracerEffect[] = [];
  private particles: ImpactParticle[] = [];
  private killFeed: KillFeedItem[] = [];

  // Entities
  private bots: BotAgent[] = [];

  // Input state
  private readonly keys = new Set<string>();
  private pointerLocked = false;
  private lastMouseX: number | null = null;
  private lastMouseY: number | null = null;
  private touchMoveX = 0;
  private touchMoveY = 0;
  private touchAimX = 0;
  private touchAimY = 0;
  private canvasTouchId: number | null = null;
  private canvasTouchLastX = 0;
  private canvasTouchLastY = 0;

  // Bound event listeners
  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onMouseDownBound: (e: MouseEvent) => void;
  private readonly onMouseUpBound: (e: MouseEvent) => void;
  private readonly onMouseMoveBound: (e: MouseEvent) => void;
  private readonly onMouseLeaveBound: () => void;
  private readonly onContextMenuBound: (e: MouseEvent) => void;
  private readonly onPointerLockChangeBound: () => void;
  private readonly onTouchStartBound: (e: TouchEvent) => void;
  private readonly onTouchMoveBound: (e: TouchEvent) => void;
  private readonly onTouchEndBound: (e: TouchEvent) => void;
  private readonly onBlurBound: () => void;

  constructor(
    canvas: HTMLCanvasElement,
    room: ArcadeRoomSpec,
    playerName: string,
    callbacks?: ArcadeSessionCallbacks,
  ) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Cs16ArenaGame: failed to initialize 2D canvas context');
    }
    this.ctx = ctx;
    this.room =
      room ||
      CS16_ROOMS[0] || {
        id: 'cs-1',
        gameId: 'cs16',
        roomNumber: 1,
        code: 'CS-01',
        nameZh: '1号房 · de_dust2',
        nameEn: 'Room 1 · de_dust2',
        mapName: 'de_dust2',
        modeZh: '5v5 沙漠经典',
        modeEn: '5v5 Desert Classic',
        descZh: '经典沙漠二木门对枪',
        descEn: 'Iconic sandstone lanes and mid doors',
        maxPlayers: 10,
        baseOccupancy: 9,
        accentHex: '#ff9f1c',
        rewardCoins: 150,
      };
    this.playerName = (playerName || 'PLAYER').trim().slice(0, 14) || 'PLAYER';
    this.callbacks = callbacks;
    this.net = callbacks?.net;
    this.map = getMapConfig(this.room);
    this.textures = createProceduralTextures(this.map.theme);

    this.rayCanvas = document.createElement('canvas');
    this.rayCanvas.width = this.bufW;
    this.rayCanvas.height = this.bufH;
    const rCtx = this.rayCanvas.getContext('2d');
    if (!rCtx) {
      throw new Error('Cs16ArenaGame: failed to create offscreen raycast buffer');
    }
    this.rayCtx = rCtx;
    this.rayImgData = this.rayCtx.createImageData(this.bufW, this.bufH);

    // Bind listeners
    this.onKeyDownBound = this.handleKeyDown.bind(this);
    this.onKeyUpBound = this.handleKeyUp.bind(this);
    this.onMouseDownBound = this.handleMouseDown.bind(this);
    this.onMouseUpBound = this.handleMouseUp.bind(this);
    this.onMouseMoveBound = this.handleMouseMove.bind(this);
    this.onMouseLeaveBound = () => {
      this.lastMouseX = null;
      this.lastMouseY = null;
    };
    this.onContextMenuBound = (e: MouseEvent) => {
      e.preventDefault();
    };
    this.onPointerLockChangeBound = () => {
      this.pointerLocked = document.pointerLockElement === this.canvas;
    };
    this.onTouchStartBound = this.handleTouchStart.bind(this);
    this.onTouchMoveBound = this.handleTouchMove.bind(this);
    this.onTouchEndBound = this.handleTouchEnd.bind(this);
    this.onBlurBound = () => {
      this.keys.clear();
      this.primaryHeld = false;
      this.touchMoveX = 0;
      this.touchMoveY = 0;
      this.touchAimX = 0;
      this.touchAimY = 0;
    };

    const rect = canvas.getBoundingClientRect();
    this.resize(
      Math.max(320, Math.round(rect.width || canvas.width || 960)),
      Math.max(220, Math.round(rect.height || canvas.height || 540)),
    );
    this.resetMatchState();
  }

  start(): void {
    if (this.destroyed || this.running) return;
    this.running = true;
    this.attachListeners();
    this.attachNetListeners();
    this.lastFrameMs = performance.now();
    this.publishNetState();
    this.emitHudSnapshot();
    // Draw immediate initial frame so screenshots/first paint are never blank
    this.render();
    this.rafId = requestAnimationFrame(this.loop);
  }

  restart(): void {
    if (this.destroyed) return;
    this.resetMatchState();
    this.emitHudSnapshot();
    this.render();
    if (!this.running) {
      this.start();
    }
  }

  resize(width: number, height: number): void {
    if (this.destroyed) return;
    const w = Math.max(240, Math.floor(width));
    const h = Math.max(180, Math.floor(height));
    this.viewW = w;
    this.viewH = h;
    this.dpr = Math.min(1.5, window.devicePixelRatio || 1);

    this.canvas.width = Math.floor(w * this.dpr);
    this.canvas.height = Math.floor(h * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // Proportional internal raycaster resolution for smooth 60fps
    const aspect = w / h;
    const targetW = w < 520 ? 280 : 440;
    const targetH = clamp(Math.round(targetW / aspect), 160, 320);
    if (targetW !== this.bufW || targetH !== this.bufH) {
      this.bufW = targetW;
      this.bufH = targetH;
      this.rayCanvas.width = this.bufW;
      this.rayCanvas.height = this.bufH;
      this.rayImgData = this.rayCtx.createImageData(this.bufW, this.bufH);
      this.zBuffer = new Float32Array(this.bufW);
    }

    if (this.running) {
      this.render();
    }
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.running = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    this.detachListeners();
    this.detachNetListeners();
    try {
      if (document.pointerLockElement === this.canvas) {
        document.exitPointerLock?.();
      }
    } catch {
      // Ignore pointer lock exit errors
    }
    this.audio.destroy();
  }

  setTouchMove(dx: number, dy: number): void {
    this.touchMoveX = clamp(dx, -1, 1);
    this.touchMoveY = clamp(dy, -1, 1);
  }

  setTouchAim(dx: number, dy: number): void {
    this.touchAimX = clamp(dx, -1, 1);
    this.touchAimY = clamp(dy, -1, 1);
  }

  triggerPrimaryAction(active: boolean): void {
    this.primaryHeld = active;
    if (!active) {
      this.primaryConsumedSemi = false;
    } else if (!this.matchOver && this.pAlive) {
      this.tryPlayerShoot();
    }
  }

  triggerSecondaryAction(): void {
    if (this.matchOver || !this.pAlive) return;
    const weapon = this.getActiveWeapon();
    if (weapon.canScope) {
      this.scoped = !this.scoped;
      this.emitHudSnapshot();
    } else {
      // Tactical quick reload if magazine is low on non-sniper
      const ammo = this.ammoState[weapon.id];
      if (ammo.mag < weapon.magSize && ammo.reserve > 0 && this.reloadTimer <= 0) {
        this.startReload();
      }
    }
  }

  selectSlot(slot: number): void {
    if (slot < 1 || slot > 4) return;
    const nextSlot = slot as 1 | 2 | 3 | 4;
    if (nextSlot === this.activeSlot) return;
    this.activeSlot = nextSlot;
    this.reloadTimer = 0;
    this.reloadTotal = 0;
    this.scoped = false;
    this.recoilOffset = 0.04; // subtle weapon draw kick
    this.primaryConsumedSemi = false;
    this.emitHudSnapshot();
  }

  getHudSnapshot(): ArcadeHudSnapshot {
    const weapon = this.getActiveWeapon();
    const ammo = this.ammoState[weapon.id];
    const reloading = this.reloadTimer > 0;
    const onlineHumans = this.net
      ? Math.max(1, this.net.getRoomHumanCount(this.room.id))
      : 1;
    const connectionStatus: ArcadeConnectionStatus = this.net
      ? this.net.getStatus()
      : 'offline';
    const playerScore = this.playerTeam === 'CT' ? this.ctScore : this.tScore;
    const enemyScore = this.playerTeam === 'CT' ? this.tScore : this.ctScore;
    const leaderboard = this.buildLeaderboard();

    return {
      playerScore,
      enemyScore,
      targetScore: TARGET_SCORE,
      timeRemainingSec: Math.max(0, Math.ceil(this.timeRemaining)),
      hp: Math.max(0, Math.round(this.pHp)),
      maxHp: 100,
      armor: Math.max(0, Math.round(this.pArmor)),
      kills: this.pKills,
      deaths: this.pDeaths,
      streak: this.pStreak,
      weaponLabel:
        weapon.id === 'awp' && this.scoped
          ? `${weapon.shortName} [SCOPE]`
          : weapon.shortName,
      ammoLabel: reloading
        ? 'RELOAD...'
        : `${ammo.mag} | ${ammo.reserve}`,
      statusHintZh:
        weapon.id === 'awp'
          ? `[${this.playerTeam}] WASD 移动 · 鼠标/QE 瞄准 · 左键狙击 · 右键开镜 · 1-4 切枪 · R 换弹`
          : `[${this.playerTeam}] WASD 移动 · 鼠标/QE 瞄准 · 左键射击 · 1-4 切枪(3号AWP右键开镜) · R 换弹`,
      statusHintEn:
        weapon.id === 'awp'
          ? `[${this.playerTeam}] WASD Move · Mouse/QE Aim · LMB Fire · RMB Scope · 1-4 Weapons · R Reload`
          : `[${this.playerTeam}] WASD Move · Mouse/QE Aim · LMB Fire · 1-4 Weapons (3 AWP RMB Scope) · R Reload`,
      killFeed: this.killFeed.slice(0, 4).map((k) => k.text),
      matchOver: this.matchOver,
      result: this.matchResult,
      onlineHumans,
      connectionStatus,
      leaderboard,
    };
  }

  private buildLeaderboard(): ArcadeLeaderboardEntry[] {
    const entries: Array<ArcadeLeaderboardEntry & { deaths: number }> = [
      {
        id: this.net?.localId ?? 'local',
        name: this.playerName,
        score: this.pKills,
        deaths: this.pDeaths,
        isLocal: true,
        isHuman: true,
        color: this.playerTeam === 'CT' ? '#49c5ff' : '#ff8b4a',
      },
    ];
    for (const peer of this.remoteHumans.values()) {
      entries.push({
        id: peer.id,
        name: peer.name,
        score: peer.kills,
        deaths: peer.deaths,
        isLocal: false,
        isHuman: true,
        color: peer.team === 'CT' ? '#49c5ff' : '#ff8b4a',
      });
    }
    for (const bot of this.bots) {
      entries.push({
        id: bot.id,
        name: bot.name,
        score: bot.kills,
        deaths: bot.deaths,
        isLocal: false,
        isHuman: false,
        color: bot.team === 'CT' ? '#49c5ff' : '#ff8b4a',
      });
    }
    entries.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.deaths !== b.deaths) return a.deaths - b.deaths;
      if (a.isHuman !== b.isHuman) return a.isHuman ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    return entries.slice(0, 6).map(({ deaths: _d, ...rest }) => rest);
  }

  private getActiveWeapon(): WeaponSpec {
    return WEAPONS[this.activeSlot - 1] ?? WEAPONS[0];
  }

  private resetMatchState(): void {
    this.ctScore = 0;
    this.tScore = 0;
    this.timeRemaining = MATCH_DURATION_SEC;
    this.matchOver = false;
    this.matchResult = undefined;
    this.matchElapsedSec = 0;
    this.initialTeamRebalanced = false;
    this.botReconcileAccum = 0;
    this.recentKillKeys.length = 0;

    this.pKills = 0;
    this.pDeaths = 0;
    this.pHeadshots = 0;
    this.pStreak = 0;
    this.activeSlot = 1;
    this.scoped = false;
    this.primaryHeld = false;
    this.primaryConsumedSemi = false;
    this.fireCooldown = 0;
    this.reloadTimer = 0;
    this.reloadTotal = 0;
    this.recoilOffset = 0;
    this.spreadBloom = 0;
    this.muzzleFlashTimer = 0;
    this.hitmarkerTimer = 0;
    this.headshotBannerTimer = 0;
    this.damageFlash = 0;
    this.damageIndicators = [];
    this.tracers = [];
    this.particles = [];
    this.killFeed = [];

    if (this.net) {
      this.syncRemoteHumansFromPeers(this.net.getRoomPeers(this.room.id));
    }
    this.playerTeam = this.determineInitialTeam();

    this.resetAmmo();
    this.respawnPlayer();
    this.spawnInitialBots();
    this.publishNetState();
  }

  private determineInitialTeam(): Team {
    if (!this.net) return 'CT';
    let remoteCt = 0;
    let remoteT = 0;
    for (const peer of this.remoteHumans.values()) {
      if (peer.team === 'CT') remoteCt += 1;
      else remoteT += 1;
    }
    if (remoteCt > remoteT) return 'T';
    if (remoteT > remoteCt) return 'CT';
    if (remoteCt === 0 && remoteT === 0) return 'CT';
    return hashId32(`${this.net.localId}:${this.room.id}`) % 2 === 0 ? 'CT' : 'T';
  }

  private maybeRebalanceInitialTeam(): void {
    if (!this.net || this.initialTeamRebalanced) return;
    if (this.matchElapsedSec > 4.0 || this.pKills > 0 || this.pDeaths > 0) {
      this.initialTeamRebalanced = true;
      return;
    }
    if (this.remoteHumans.size === 0) return;

    let sameTeamCount = 0;
    let otherTeamCount = 0;
    let smallestSameTeamId = this.net.localId;
    for (const peer of this.remoteHumans.values()) {
      if (peer.team === this.playerTeam) {
        sameTeamCount += 1;
        if (peer.id < smallestSameTeamId) {
          smallestSameTeamId = peer.id;
        }
      } else {
        otherTeamCount += 1;
      }
    }

    // If multiple humans landed on the same side on initial join, deterministically flip higher-id player
    if (sameTeamCount >= 1 && otherTeamCount === 0 && this.net.localId > smallestSameTeamId) {
      this.playerTeam = this.playerTeam === 'CT' ? 'T' : 'CT';
      this.initialTeamRebalanced = true;
      this.respawnPlayer();
      this.reconcileBotsForHumans();
      this.publishNetState();
      this.emitHudSnapshot();
    } else if (otherTeamCount > 0) {
      this.initialTeamRebalanced = true;
    }
  }

  private resetAmmo(): void {
    for (const w of WEAPONS) {
      this.ammoState[w.id] = { mag: w.magSize, reserve: w.reserveMax };
    }
  }

  private respawnPlayer(): void {
    const spawns = this.playerTeam === 'CT' ? this.map.ctSpawns : this.map.tSpawns;
    const spawnIdx = this.net ? hashId32(this.net.localId) % spawns.length : 0;
    const sp = spawns[spawnIdx] ?? spawns[0] ?? { x: 9.5, y: 16.5 };
    this.px = sp.x;
    this.py = sp.y;
    this.pAngle = this.playerTeam === 'CT' ? -Math.PI / 2 : Math.PI / 2;
    this.pPitch = 0;
    this.pHp = 100;
    this.pArmor = 100;
    this.pAlive = true;
    this.pRespawnTimer = 0;
    this.pSpawnProtect = 1.0;
    this.pJumpZ = 0;
    this.pJumpVel = 0;
    this.scoped = false;
    this.reloadTimer = 0;
    this.reloadTotal = 0;
    this.resetAmmo();
  }

  private createBotForTeam(team: Team, slotIndex: number, initialPlacement: boolean): BotAgent {
    const weaponCycle: WeaponId[] = ['ak47', 'm4a1', 'awp', 'deagle'];
    const spawns = team === 'CT' ? this.map.ctSpawns : this.map.tSpawns;
    const sp = spawns[slotIndex % spawns.length] ?? spawns[0];
    let sx = sp.x;
    let sy = sp.y;

    if (initialPlacement) {
      const isFriendly = team === this.playerTeam;
      if (isFriendly) {
        const offsetX = slotIndex === 0 ? -1.4 : slotIndex === 1 ? 1.6 : 0;
        const dirY = team === 'CT' ? -1 : 1;
        const offsetY = (slotIndex <= 1 ? 2.2 : 0.8) * dirY;
        if (this.isWalkable(sp.x + offsetX, sp.y + offsetY, BOT_RADIUS)) {
          sx = sp.x + offsetX;
          sy = sp.y + offsetY;
        }
      } else {
        const midY1 = team === 'T' ? 8.8 : 11.2;
        const midY2 = team === 'T' ? 6.2 : 13.8;
        if (slotIndex === 0 && this.isWalkable(9.6, midY1, BOT_RADIUS)) {
          sx = 9.6;
          sy = midY1;
        } else if (slotIndex === 1 && this.isWalkable(8.6, midY2, BOT_RADIUS)) {
          sx = 8.6;
          sy = midY2;
        }
      }
    } else {
      const jx = sp.x + (Math.random() - 0.5) * 0.4;
      const jy = sp.y + (Math.random() - 0.5) * 0.4;
      if (this.isWalkable(jx, jy, BOT_RADIUS)) {
        sx = jx;
        sy = jy;
      }
    }

    const serial = ++this.botSerial;
    const names = team === 'CT' ? CT_BOT_NAMES : T_BOT_NAMES;
    return {
      id: `${team.toLowerCase()}-bot-${serial}`,
      name: names[(slotIndex + serial) % names.length],
      team,
      x: sx,
      y: sy,
      angle: team === 'CT' ? -Math.PI / 2 : Math.PI / 2,
      hp: 100,
      maxHp: 100,
      alive: true,
      respawnTimer: 0,
      deathAnim: 0,
      walkPhase: slotIndex * 1.05,
      hitFlash: 0,
      muzzleFlash: 0,
      fireCooldown: 0.45 + (slotIndex % 4) * 0.14,
      reactionTimer: 0.4,
      strafeDir: slotIndex % 2 === 0 ? 1 : -1,
      strafeTimer: 1.2,
      waypointIdx: (slotIndex * 2) % this.map.waypoints.length,
      weaponId:
        team === 'T'
          ? slotIndex === 2
            ? 'awp'
            : slotIndex % 2 === 0
              ? 'ak47'
              : 'deagle'
          : weaponCycle[slotIndex % weaponCycle.length],
      spottedTimer: team !== this.playerTeam && slotIndex <= 1 ? 2.5 : 0,
      visibleToPlayer: false,
      spawnProtect: 0.6,
      kills: 0,
      deaths: 0,
    };
  }

  private spawnInitialBots(): void {
    this.bots = [];
    this.botSerial = 0;
    const teamSize = this.map.teamSize;
    let ctHumans = this.playerTeam === 'CT' ? 1 : 0;
    let tHumans = this.playerTeam === 'T' ? 1 : 0;
    for (const peer of this.remoteHumans.values()) {
      if (peer.team === 'CT') ctHumans += 1;
      else tHumans += 1;
    }

    const ctBotsNeeded = Math.max(0, teamSize - ctHumans);
    const tBotsNeeded = Math.max(0, teamSize - tHumans);

    for (let i = 0; i < ctBotsNeeded; i++) {
      this.bots.push(this.createBotForTeam('CT', i, true));
    }
    for (let i = 0; i < tBotsNeeded; i++) {
      this.bots.push(this.createBotForTeam('T', i, true));
    }
  }

  private reconcileBotsForHumans(): void {
    const teamSize = this.map.teamSize;
    let ctHumans = this.playerTeam === 'CT' ? 1 : 0;
    let tHumans = this.playerTeam === 'T' ? 1 : 0;
    for (const peer of this.remoteHumans.values()) {
      if (peer.team === 'CT') ctHumans += 1;
      else tHumans += 1;
    }

    const desiredByTeam: Record<Team, number> = {
      CT: Math.max(0, teamSize - ctHumans),
      T: Math.max(0, teamSize - tHumans),
    };

    for (const team of ['CT', 'T'] as const) {
      const teamBots = this.bots.filter((b) => b.team === team);
      const desired = desiredByTeam[team];

      if (teamBots.length > desired) {
        let toRemove = teamBots.length - desired;
        // Prefer removing dead or furthest bots so replacements feel seamless
        const candidates = [...teamBots].sort((a, b) => {
          if (a.alive !== b.alive) return a.alive ? 1 : -1;
          const da = (a.x - this.px) ** 2 + (a.y - this.py) ** 2;
          const db = (b.x - this.px) ** 2 + (b.y - this.py) ** 2;
          return db - da;
        });
        const removeIds = new Set<string>();
        for (let i = 0; i < candidates.length && toRemove > 0; i++) {
          removeIds.add(candidates[i].id);
          toRemove -= 1;
        }
        this.bots = this.bots.filter((b) => !removeIds.has(b.id));
      } else if (teamBots.length < desired) {
        const missing = desired - teamBots.length;
        for (let i = 0; i < missing; i++) {
          this.bots.push(this.createBotForTeam(team, teamBots.length + i, false));
        }
      }
    }
  }

  private attachNetListeners(): void {
    if (!this.net) return;
    this.detachNetListeners();
    this.syncRemoteHumansFromPeers(this.net.getRoomPeers(this.room.id));
    this.unsubNetPeers = this.net.onPeersChange((peers) => {
      if (this.destroyed) return;
      this.syncRemoteHumansFromPeers(peers);
    });
    this.unsubNetEvent = this.net.onEvent((ev) => {
      if (this.destroyed) return;
      this.handleNetEvent(ev);
    });
  }

  private detachNetListeners(): void {
    if (this.unsubNetEvent) {
      this.unsubNetEvent();
      this.unsubNetEvent = null;
    }
    if (this.unsubNetPeers) {
      this.unsubNetPeers();
      this.unsubNetPeers = null;
    }
  }

  private syncRemoteHumansFromPeers(peers: ArcadePeerStatePacket[]): void {
    const activeIds = new Set<string>();
    let topologyChanged = false;
    const nowLocal = performance.now();

    for (let i = 0; i < peers.length; i++) {
      const p = peers[i];
      if (!p.cs || p.roomId !== this.room.id || p.id === this.net?.localId) continue;
      activeIds.add(p.id);
      const cs = p.cs;
      const sampleKey = p.cts && p.cts > 0 ? p.cts : p.ts;
      const existing = this.remoteHumans.get(p.id);
      if (!existing) {
        topologyChanged = true;
        const clock = new PeerClockEstimator(33, 40, 140);
        const sampleMs = clock.ingestMonotonic(p.cts, nowLocal);
        const buf = new SnapshotBuffer<CsRemoteSnap>(16);
        buf.push({
          x: cs.x,
          y: cs.y,
          vx: cs.vx ?? 0,
          vy: cs.vy ?? 0,
          angle: cs.angle,
          walkPhase: cs.walkPhase,
          sampleMs,
          arrivalMs: nowLocal,
        });
        this.remoteHumans.set(p.id, {
          id: p.id,
          name: p.name,
          team: cs.team,
          x: cs.x,
          y: cs.y,
          angle: cs.angle,
          targetX: cs.x,
          targetY: cs.y,
          targetAngle: cs.angle,
          clock,
          buf,
          errX: 0,
          errY: 0,
          wasExtrap: false,
          lastSampleKey: sampleKey,
          hp: cs.hp,
          maxHp: 100,
          alive: cs.alive,
          deathAnim: cs.alive ? 0 : 1,
          walkPhase: cs.walkPhase,
          targetWalkPhase: cs.walkPhase,
          hitFlash: 0,
          muzzleFlash: cs.muzzle ? 0.085 : 0,
          weaponId: cs.weaponId,
          spottedTimer: 0,
          visibleToPlayer: false,
          kills: cs.kills,
          deaths: cs.deaths,
          lastPacketTs: p.ts,
        });
      } else {
        if (existing.team !== cs.team) {
          topologyChanged = true;
          existing.team = cs.team;
        }
        existing.name = p.name;
        const respawned = !existing.alive && cs.alive;
        const jumpedFar =
          (cs.x - existing.targetX) ** 2 + (cs.y - existing.targetY) ** 2 > 12.25;
        if (respawned || jumpedFar) {
          existing.buf.clear();
          existing.errX = 0;
          existing.errY = 0;
          existing.wasExtrap = false;
        }
        if (sampleKey !== existing.lastSampleKey || respawned || jumpedFar) {
          existing.lastSampleKey = sampleKey;
          const prevSnap = existing.buf.latest();
          const sampleMs = existing.clock.ingestMonotonic(p.cts, nowLocal);
          let vx = cs.vx ?? 0;
          let vy = cs.vy ?? 0;
          if (cs.vx === undefined && prevSnap && !respawned && !jumpedFar) {
            const dtS = (sampleMs - prevSnap.sampleMs) / 1000;
            if (dtS >= 0.02 && dtS <= 0.35) {
              vx = clamp((cs.x - prevSnap.x) / dtS, -10, 10);
              vy = clamp((cs.y - prevSnap.y) / dtS, -10, 10);
            }
          }
          existing.buf.push({
            x: cs.x,
            y: cs.y,
            vx,
            vy,
            angle: cs.angle,
            walkPhase: cs.walkPhase,
            sampleMs,
            arrivalMs: nowLocal,
          });
        }
        existing.targetX = cs.x;
        existing.targetY = cs.y;
        existing.targetAngle = cs.angle;
        existing.hp = cs.hp;
        if (existing.alive && !cs.alive) {
          existing.deathAnim = Math.max(0.01, existing.deathAnim);
        } else if (respawned) {
          existing.deathAnim = 0;
          existing.x = cs.x;
          existing.y = cs.y;
        }
        existing.alive = cs.alive;
        existing.weaponId = cs.weaponId;
        existing.targetWalkPhase = cs.walkPhase;
        if (cs.muzzle) {
          existing.muzzleFlash = Math.max(existing.muzzleFlash, 0.085);
          if (existing.team !== this.playerTeam) {
            existing.spottedTimer = Math.max(existing.spottedTimer, 3.0);
          }
        }
        existing.kills = cs.kills;
        existing.deaths = cs.deaths;
        existing.lastPacketTs = p.ts;
      }
    }

    for (const id of Array.from(this.remoteHumans.keys())) {
      if (!activeIds.has(id)) {
        this.remoteHumans.delete(id);
        topologyChanged = true;
      }
    }

    if (topologyChanged) {
      this.maybeRebalanceInitialTeam();
      this.reconcileBotsForHumans();
    }
  }

  private updateRemoteHumans(dt: number): void {
    const nowLocal = performance.now();
    const errDecay = Math.exp(-18 * dt);
    const q = this._csQuery;

    for (const peer of this.remoteHumans.values()) {
      peer.hitFlash = Math.max(0, peer.hitFlash - dt);
      peer.muzzleFlash = Math.max(0, peer.muzzleFlash - dt);
      peer.spottedTimer = Math.max(0, peer.spottedTimer - dt);

      const renderMs = peer.clock.getRenderTimeMs(nowLocal, dt);
      if (peer.buf.query(renderMs, q)) {
        let bx = q.next.x;
        let by = q.next.y;
        let bAngle = q.next.angle;
        let bWalk = q.next.walkPhase;
        let isExtrap = false;

        if (q.mode === 'interp') {
          const d2 = (q.next.x - q.prev.x) ** 2 + (q.next.y - q.prev.y) ** 2;
          if (d2 <= 12.25) {
            evalClampedHermite(q.prev.x, q.prev.vx, q.next.x, q.next.vx, q.dtSec, q.u, this._csHermOut);
            bx = this._csHermOut.pos;
            evalClampedHermite(q.prev.y, q.prev.vy, q.next.y, q.next.vy, q.dtSec, q.u, this._csHermOut);
            by = this._csHermOut.pos;
            bAngle = normalizeAngle(q.prev.angle + normalizeAngle(q.next.angle - q.prev.angle) * q.u);
            bWalk = q.prev.walkPhase + (q.next.walkPhase - q.prev.walkPhase) * q.u;
          } else {
            peer.errX = 0;
            peer.errY = 0;
          }
        } else if (q.mode === 'extrap') {
          isExtrap = true;
          const moving = Math.hypot(q.next.vx, q.next.vy) >= 0.15;
          evalDampedExtrap(q.next.x, moving ? q.next.vx : 0, q.extrapSec, 0.08, 9.0, this._csHermOut);
          bx = this._csHermOut.pos;
          evalDampedExtrap(q.next.y, moving ? q.next.vy : 0, q.extrapSec, 0.08, 9.0, this._csHermOut);
          by = this._csHermOut.pos;
        } else {
          bx = q.prev.x;
          by = q.prev.y;
          bAngle = q.prev.angle;
          bWalk = q.prev.walkPhase;
        }

        if (peer.wasExtrap && !isExtrap) {
          const ex = peer.x - bx;
          const ey = peer.y - by;
          if (ex * ex + ey * ey <= 4.0) {
            peer.errX = ex;
            peer.errY = ey;
          } else {
            peer.errX = 0;
            peer.errY = 0;
          }
        }
        peer.wasExtrap = isExtrap;
        if (Math.abs(peer.errX) > 1e-4) peer.errX *= errDecay;
        else peer.errX = 0;
        if (Math.abs(peer.errY) > 1e-4) peer.errY *= errDecay;
        else peer.errY = 0;

        peer.x = bx + peer.errX;
        peer.y = by + peer.errY;
        peer.angle = bAngle;
        peer.walkPhase = bWalk;
      }

      if (!peer.alive) {
        peer.deathAnim = Math.min(1, peer.deathAnim + dt * 2.4);
      } else {
        peer.deathAnim = 0;
      }
    }
  }

  private publishNetState(): void {
    if (!this.net || this.destroyed) return;
    this.net.publishState({
      roomId: this.room.id,
      gameId: 'cs16',
      cs: {
        team: this.playerTeam,
        x: Math.round(this.px * 1000) / 1000,
        y: Math.round(this.py * 1000) / 1000,
        vx: Math.round(this.pVx * 100) / 100,
        vy: Math.round(this.pVy * 100) / 100,
        angle: Math.round(this.pAngle * 1000) / 1000,
        hp: Math.max(0, Math.round(this.pHp)),
        alive: this.pAlive,
        weaponId: this.getActiveWeapon().id,
        walkPhase: Math.round(this.pWalkPhase * 100) / 100,
        muzzle: this.muzzleFlashTimer > 0,
        kills: this.pKills,
        deaths: this.pDeaths,
      },
    });
  }

  private handleNetEvent(ev: ArcadeNetEvent): void {
    if (!this.net || ev.roomId !== this.room.id) return;

    if (ev.t === 'cs_shot') {
      const shooter = this.remoteHumans.get(ev.from);
      if (shooter) {
        shooter.muzzleFlash = 0.09;
        if (shooter.team !== this.playerTeam) {
          shooter.spottedTimer = Math.max(shooter.spottedTimer, 3.5);
        }
      }
      const weapon = WEAPONS.find((w) => w.id === ev.weaponId) ?? WEAPONS[0];
      this.tracers.push({
        x1: ev.x1,
        y1: ev.y1,
        x2: ev.x2,
        y2: ev.y2,
        color: weapon.tracerColor,
        life: ev.weaponId === 'awp' ? 0.14 : 0.09,
        maxLife: ev.weaponId === 'awp' ? 0.14 : 0.09,
        fromPlayer: false,
      });
      const dist = Math.hypot(ev.x1 - this.px, ev.y1 - this.py);
      if (dist < 13) {
        this.audio.playShot(ev.weaponId);
      }
      return;
    }

    if (ev.t === 'cs_hit') {
      if (ev.to !== this.net.localId) {
        const victim = this.remoteHumans.get(ev.to);
        if (victim) {
          victim.hitFlash = 0.16;
        }
        return;
      }

      if (this.matchOver || !this.pAlive || this.pSpawnProtect > 0) return;
      if (ev.fromTeam === this.playerTeam) return;

      const rawDmg = clamp(ev.damage, 1, 260);
      const armorAbsorb =
        this.pArmor > 0 ? Math.min(this.pArmor, Math.round(rawDmg * 0.3)) : 0;
      this.pArmor = Math.max(0, this.pArmor - armorAbsorb);
      const hpDmg = Math.max(4, rawDmg - armorAbsorb);
      this.pHp -= hpDmg;
      this.damageFlash = Math.min(0.88, this.damageFlash + (ev.headshot ? 0.58 : 0.38));

      const attacker = this.remoteHumans.get(ev.from);
      if (attacker) {
        attacker.spottedTimer = Math.max(attacker.spottedTimer, 4.0);
        this.damageIndicators.push({ fromX: attacker.x, fromY: attacker.y, alpha: 1.0 });
      }

      if (this.pHp <= 0) {
        this.handleKill(
          ev.fromName,
          ev.fromTeam,
          'PLAYER',
          ev.weapon,
          ev.headshot,
          false,
        );
        this.net.publishEvent({
          t: 'cs_kill',
          roomId: this.room.id,
          killerId: ev.from,
          killerName: ev.fromName,
          killerTeam: ev.fromTeam,
          victimId: this.net.localId,
          victimName: this.playerName,
          victimTeam: this.playerTeam,
          weapon: ev.weapon,
          headshot: ev.headshot,
          ts: Date.now(),
        });
        this.publishNetState();
      } else {
        this.emitHudSnapshot();
      }
      return;
    }

    if (ev.t === 'cs_kill') {
      if (ev.victimId === this.net.localId) return;

      const dedupeKey = `${ev.killerId}:${ev.victimId}:${Math.floor(ev.ts / 1000)}`;
      if (this.recentKillKeys.includes(dedupeKey)) return;
      this.recentKillKeys.push(dedupeKey);
      if (this.recentKillKeys.length > 24) {
        this.recentKillKeys.shift();
      }

      const victimPeer = this.remoteHumans.get(ev.victimId);
      if (victimPeer) {
        victimPeer.alive = false;
        victimPeer.hp = 0;
        victimPeer.deathAnim = Math.max(0.01, victimPeer.deathAnim);
        victimPeer.deaths += 1;
      }
      const killerPeer = this.remoteHumans.get(ev.killerId);
      if (killerPeer) {
        killerPeer.kills += 1;
      }

      if (ev.killerTeam === 'CT') {
        this.ctScore += 1;
      } else {
        this.tScore += 1;
      }

      const killerIsLocal = ev.killerId === this.net.localId;
      if (killerIsLocal) {
        this.pKills += 1;
        this.pStreak += 1;
        if (ev.headshot) {
          this.pHeadshots += 1;
          this.audio.playHeadshot();
          this.bannerText = 'HEADSHOT!';
          this.bannerColor = '#ffd447';
          this.headshotBannerTimer = 1.25;
        } else if (this.pStreak >= 3) {
          this.bannerText =
            this.pStreak === 3
              ? 'TRIPLE KILL!'
              : this.pStreak === 4
                ? 'MEGA KILL!'
                : 'UNSTOPPABLE!';
          this.bannerColor = '#ff8c38';
          this.headshotBannerTimer = 1.15;
        } else if (this.pStreak === 2) {
          this.bannerText = 'DOUBLE KILL!';
          this.bannerColor = '#7ef7d4';
          this.headshotBannerTimer = 1.0;
        }
      }

      const hsTag = ev.headshot ? ' [HS]' : '';
      const text = `${ev.killerName} [${ev.weapon}]${hsTag} ${ev.victimName}`;
      this.killFeed.unshift({
        text,
        killerTeam: ev.killerTeam,
        victimTeam: ev.victimTeam,
        killer: ev.killerName,
        victim: ev.victimName,
        weapon: ev.weapon,
        headshot: ev.headshot,
        age: 0,
      });
      if (this.killFeed.length > 5) {
        this.killFeed.length = 5;
      }

      if (!this.matchOver && (this.ctScore >= TARGET_SCORE || this.tScore >= TARGET_SCORE)) {
        this.finishMatch();
      } else {
        this.emitHudSnapshot();
      }
    }
  }

  private attachListeners(): void {
    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    window.addEventListener('mouseup', this.onMouseUpBound);
    window.addEventListener('blur', this.onBlurBound);
    document.addEventListener('pointerlockchange', this.onPointerLockChangeBound);
    this.canvas.addEventListener('mousedown', this.onMouseDownBound);
    this.canvas.addEventListener('mousemove', this.onMouseMoveBound);
    this.canvas.addEventListener('mouseleave', this.onMouseLeaveBound);
    this.canvas.addEventListener('contextmenu', this.onContextMenuBound);
    this.canvas.addEventListener('touchstart', this.onTouchStartBound, {
      passive: true,
    });
    this.canvas.addEventListener('touchmove', this.onTouchMoveBound, {
      passive: true,
    });
    this.canvas.addEventListener('touchend', this.onTouchEndBound, {
      passive: true,
    });
    this.canvas.addEventListener('touchcancel', this.onTouchEndBound, {
      passive: true,
    });
  }

  private detachListeners(): void {
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    window.removeEventListener('mouseup', this.onMouseUpBound);
    window.removeEventListener('blur', this.onBlurBound);
    document.removeEventListener(
      'pointerlockchange',
      this.onPointerLockChangeBound,
    );
    this.canvas.removeEventListener('mousedown', this.onMouseDownBound);
    this.canvas.removeEventListener('mousemove', this.onMouseMoveBound);
    this.canvas.removeEventListener('mouseleave', this.onMouseLeaveBound);
    this.canvas.removeEventListener('contextmenu', this.onContextMenuBound);
    this.canvas.removeEventListener('touchstart', this.onTouchStartBound);
    this.canvas.removeEventListener('touchmove', this.onTouchMoveBound);
    this.canvas.removeEventListener('touchend', this.onTouchEndBound);
    this.canvas.removeEventListener('touchcancel', this.onTouchEndBound);
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (!this.running || this.destroyed) return;
    const code = e.code;
    if (
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'Space'
    ) {
      e.preventDefault();
    }
    this.keys.add(code);

    if (code === 'Digit1') this.selectSlot(1);
    else if (code === 'Digit2') this.selectSlot(2);
    else if (code === 'Digit3') this.selectSlot(3);
    else if (code === 'Digit4') this.selectSlot(4);
    else if (code === 'KeyR') this.startReload();
    else if (code === 'Space' && this.pAlive && this.pJumpZ <= 0.001) {
      this.pJumpVel = 2.4;
    }
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.keys.delete(e.code);
  }

  private handleMouseDown(e: MouseEvent): void {
    if (!this.running || this.destroyed) return;
    if (e.button === 2) {
      e.preventDefault();
      this.triggerSecondaryAction();
      return;
    }
    if (e.button === 0) {
      // Optional Pointer Lock for authentic 360° desktop aiming; fails silently in headless/restricted browsers
      if (!this.pointerLocked && document.pointerLockElement !== this.canvas) {
        try {
          const maybePromise = this.canvas.requestPointerLock?.() as unknown;
          if (
            maybePromise &&
            typeof (maybePromise as Promise<void>).catch === 'function'
          ) {
            (maybePromise as Promise<void>).catch(() => {});
          }
        } catch {
          // Non-pointer-lock fallback always active
        }
      }
      this.lastMouseX = e.clientX;
      this.lastMouseY = e.clientY;
      this.primaryHeld = true;
      this.primaryConsumedSemi = false;
      if (!this.matchOver && this.pAlive) {
        this.tryPlayerShoot();
      }
    }
  }

  private handleMouseUp(e: MouseEvent): void {
    if (e.button === 0) {
      this.primaryHeld = false;
      this.primaryConsumedSemi = false;
    }
  }

  private handleMouseMove(e: MouseEvent): void {
    if (!this.running || this.destroyed || this.matchOver) return;
    const sensMul = this.scoped ? 0.38 : 1.0;

    if (this.pointerLocked) {
      const dx = clamp(e.movementX || 0, -90, 90);
      const dy = clamp(e.movementY || 0, -90, 90);
      this.pAngle = normalizeAngle(this.pAngle + dx * 0.0032 * sensMul);
      this.pPitch = clamp(this.pPitch - dy * 0.0016 * sensMul, -0.35, 0.35);
      return;
    }

    // Seamless non-pointer-lock aiming (hover / drag over canvas)
    if (this.lastMouseX !== null && this.lastMouseY !== null) {
      const dx = clamp(e.clientX - this.lastMouseX, -64, 64);
      const dy = clamp(e.clientY - this.lastMouseY, -64, 64);
      this.pAngle = normalizeAngle(this.pAngle + dx * 0.0042 * sensMul);
      this.pPitch = clamp(this.pPitch - dy * 0.0014 * sensMul, -0.32, 0.32);
    }
    this.lastMouseX = e.clientX;
    this.lastMouseY = e.clientY;
  }

  private handleTouchStart(e: TouchEvent): void {
    if (!this.running || this.destroyed || this.canvasTouchId !== null) return;
    const t = e.changedTouches[0];
    if (!t) return;
    this.canvasTouchId = t.identifier;
    this.canvasTouchLastX = t.clientX;
    this.canvasTouchLastY = t.clientY;
  }

  private handleTouchMove(e: TouchEvent): void {
    if (!this.running || this.destroyed || this.canvasTouchId === null) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === this.canvasTouchId) {
        const dx = clamp(t.clientX - this.canvasTouchLastX, -60, 60);
        const dy = clamp(t.clientY - this.canvasTouchLastY, -60, 60);
        const sensMul = this.scoped ? 0.42 : 1.0;
        this.pAngle = normalizeAngle(this.pAngle + dx * 0.0065 * sensMul);
        this.pPitch = clamp(this.pPitch - dy * 0.002 * sensMul, -0.3, 0.3);
        this.canvasTouchLastX = t.clientX;
        this.canvasTouchLastY = t.clientY;
        break;
      }
    }
  }

  private handleTouchEnd(e: TouchEvent): void {
    if (this.canvasTouchId === null) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      if (e.changedTouches[i].identifier === this.canvasTouchId) {
        this.canvasTouchId = null;
        break;
      }
    }
  }

  private readonly loop = (nowMs: number): void => {
    if (!this.running || this.destroyed) return;
    const dt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
    this.lastFrameMs = nowMs;

    this.update(dt);
    this.render();

    this.rafId = requestAnimationFrame(this.loop);
  };

  private update(dt: number): void {
    // Decay visual timers even if match ended
    this.muzzleFlashTimer = Math.max(0, this.muzzleFlashTimer - dt);
    this.hitmarkerTimer = Math.max(0, this.hitmarkerTimer - dt);
    this.headshotBannerTimer = Math.max(0, this.headshotBannerTimer - dt);
    this.damageFlash = Math.max(0, this.damageFlash - dt * 2.2);
    this.recoilOffset = Math.max(0, this.recoilOffset - dt * 0.24);
    this.spreadBloom = Math.max(0, this.spreadBloom - dt * 0.14);

    // Update tracers
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      this.tracers[i].life -= dt;
      if (this.tracers[i].life <= 0) this.tracers.splice(i, 1);
    }

    // Update particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vz -= 4.2 * dt;
    }

    // Update damage direction arcs
    for (let i = this.damageIndicators.length - 1; i >= 0; i--) {
      this.damageIndicators[i].alpha -= dt * 1.1;
      if (this.damageIndicators[i].alpha <= 0) {
        this.damageIndicators.splice(i, 1);
      }
    }

    // Age kill feed
    for (let i = this.killFeed.length - 1; i >= 0; i--) {
      this.killFeed[i].age += dt;
      if (this.killFeed[i].age > 7.5) {
        this.killFeed.splice(i, 1);
      }
    }

    if (this.matchOver) {
      this.updateRemoteHumans(dt);
      return;
    }

    // Match timer
    this.matchElapsedSec += dt;
    this.timeRemaining -= dt;
    if (this.timeRemaining <= 0) {
      this.timeRemaining = 0;
      this.finishMatch();
      return;
    }

    this.updatePlayer(dt);
    this.updateRemoteHumans(dt);
    this.updateBots(dt);

    if (this.net) {
      this.publishNetState();
      this.botReconcileAccum += dt;
      if (this.botReconcileAccum >= 1.0) {
        this.botReconcileAccum = 0;
        this.syncRemoteHumansFromPeers(this.net.getRoomPeers(this.room.id));
        this.reconcileBotsForHumans();
      }
    }

    // Periodic HUD callback (~10 Hz)
    this.hudEmitAccum += dt;
    if (this.hudEmitAccum >= 0.1) {
      this.hudEmitAccum = 0;
      this.emitHudSnapshot();
    }
  }

  private updatePlayer(dt: number): void {
    this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    this.pSpawnProtect = Math.max(0, this.pSpawnProtect - dt);

    if (!this.pAlive) {
      this.pRespawnTimer -= dt;
      if (this.pRespawnTimer <= 0) {
        this.respawnPlayer();
        this.emitHudSnapshot();
      }
      return;
    }

    // Reload progress
    if (this.reloadTimer > 0) {
      this.reloadTimer -= dt;
      if (this.reloadTimer <= 0) {
        this.reloadTimer = 0;
        const w = this.getActiveWeapon();
        const st = this.ammoState[w.id];
        const needed = w.magSize - st.mag;
        const taken = Math.min(needed, st.reserve);
        st.mag += taken;
        st.reserve -= taken;
        this.emitHudSnapshot();
      }
    }

    // Keyboard & touch turning
    const turnRate = this.scoped ? 1.05 : 2.35;
    let turnInput = this.touchAimX;
    if (this.keys.has('KeyQ') || this.keys.has('ArrowLeft')) turnInput -= 1;
    if (this.keys.has('KeyE') || this.keys.has('ArrowRight')) turnInput += 1;
    if (Math.abs(turnInput) > 0.01) {
      this.pAngle = normalizeAngle(this.pAngle + turnInput * turnRate * dt);
    }
    if (Math.abs(this.touchAimY) > 0.01) {
      this.pPitch = clamp(
        this.pPitch - this.touchAimY * 0.9 * dt,
        -0.32,
        0.32,
      );
    }

    // Movement (WASD + Up/Down + Touch virtual pad)
    let forward = -this.touchMoveY;
    let strafe = this.touchMoveX;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) forward += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) forward -= 1;
    if (this.keys.has('KeyD')) strafe += 1;
    if (this.keys.has('KeyA')) strafe -= 1;

    const len = Math.hypot(forward, strafe);
    if (len > 0.01) {
      const norm = len > 1 ? 1 / len : 1;
      const f = forward * norm;
      const s = strafe * norm;
      const speed = this.scoped ? PLAYER_SPEED * 0.52 : PLAYER_SPEED;
      const cos = Math.cos(this.pAngle);
      const sin = Math.sin(this.pAngle);
      const vx = (cos * f - sin * s) * speed;
      const vy = (sin * f + cos * s) * speed;
      const prevPx = this.px;
      const prevPy = this.py;
      const moved = this.tryMove(this.px, this.py, vx * dt, vy * dt, PLAYER_RADIUS);
      this.px = moved.x;
      this.py = moved.y;
      if (dt > 1e-4) {
        this.pVx = (this.px - prevPx) / dt;
        this.pVy = (this.py - prevPy) / dt;
      }
      this.pWalkPhase += dt * (this.scoped ? 6 : 10.5) * Math.min(1, len);
      this.pMoveSpeedNorm = Math.min(1, len);
    } else {
      this.pVx = 0;
      this.pVy = 0;
      this.pMoveSpeedNorm = Math.max(0, this.pMoveSpeedNorm - dt * 6);
    }

    // Tactical hop physics
    if (this.pJumpZ > 0 || this.pJumpVel !== 0) {
      this.pJumpZ += this.pJumpVel * dt;
      this.pJumpVel -= 7.8 * dt;
      if (this.pJumpZ <= 0) {
        this.pJumpZ = 0;
        this.pJumpVel = 0;
      }
    }

    // Continuous fire for automatic weapons
    if (this.primaryHeld) {
      const weapon = this.getActiveWeapon();
      if (weapon.auto || !this.primaryConsumedSemi) {
        this.tryPlayerShoot();
      }
    }
  }

  private startReload(): void {
    if (!this.pAlive || this.matchOver || this.reloadTimer > 0) return;
    const weapon = this.getActiveWeapon();
    const st = this.ammoState[weapon.id];
    if (st.mag >= weapon.magSize || st.reserve <= 0) return;
    this.reloadTimer = weapon.reloadTime;
    this.reloadTotal = weapon.reloadTime;
    this.scoped = false;
    this.audio.playReload();
    this.emitHudSnapshot();
  }

  private tryPlayerShoot(): void {
    if (!this.pAlive || this.matchOver) return;
    if (this.fireCooldown > 0 || this.reloadTimer > 0) return;
    const weapon = this.getActiveWeapon();
    const st = this.ammoState[weapon.id];
    if (st.mag <= 0) {
      if (st.reserve > 0) this.startReload();
      return;
    }

    st.mag -= 1;
    this.fireCooldown = weapon.fireInterval;
    this.muzzleFlashTimer = 0.065;
    this.recoilOffset = Math.min(0.16, this.recoilOffset + weapon.recoilKick * 2.1);
    this.primaryConsumedSemi = true;
    this.audio.playShot(weapon.id);

    // Compute shot spread
    const moveSpread = this.pMoveSpeedNorm * (weapon.id === 'awp' && !this.scoped ? 0.035 : 0.012);
    const hipPenalty = weapon.id === 'awp' && !this.scoped ? 0.032 : 0;
    const totalSpread = Math.min(
      weapon.maxSpread,
      weapon.baseSpread + this.spreadBloom + moveSpread + hipPenalty,
    );
    const shotAngle = this.pAngle + (Math.random() - 0.5) * 2 * totalSpread;
    this.spreadBloom = Math.min(weapon.maxSpread, this.spreadBloom + weapon.recoilKick * 0.72);

    // Wall hit distance
    const wallHit = this.castRayWorld(this.px, this.py, shotAngle);

    // Check enemy bots and enemy remote humans along shot ray
    const dirX = Math.cos(shotAngle);
    const dirY = Math.sin(shotAngle);
    let bestBot: BotAgent | null = null;
    let bestHuman: RemoteHumanAgent | null = null;
    let bestDist = wallHit.dist;
    let bestPerp = 999;

    for (const bot of this.bots) {
      if (!bot.alive || bot.team === this.playerTeam) continue;
      const rx = bot.x - this.px;
      const ry = bot.y - this.py;
      const along = rx * dirX + ry * dirY;
      if (along <= 0.15 || along >= bestDist) continue;
      const perp = Math.abs(-rx * dirY + ry * dirX);
      const hitRadius = 0.35;
      if (perp <= hitRadius) {
        bestDist = along;
        bestBot = bot;
        bestHuman = null;
        bestPerp = perp;
      }
    }

    for (const peer of this.remoteHumans.values()) {
      if (!peer.alive || peer.team === this.playerTeam) continue;
      const rx = peer.x - this.px;
      const ry = peer.y - this.py;
      const along = rx * dirX + ry * dirY;
      if (along <= 0.15 || along >= bestDist) continue;
      const perp = Math.abs(-rx * dirY + ry * dirX);
      const hitRadius = 0.38;
      if (perp <= hitRadius) {
        bestDist = along;
        bestHuman = peer;
        bestBot = null;
        bestPerp = perp;
      }
    }

    const hitX = this.px + dirX * bestDist;
    const hitY = this.py + dirY * bestDist;
    const muzzleX = this.px + dirX * 0.35;
    const muzzleY = this.py + dirY * 0.35;

    this.tracers.push({
      x1: muzzleX,
      y1: muzzleY,
      x2: hitX,
      y2: hitY,
      color: weapon.tracerColor,
      life: weapon.id === 'awp' ? 0.16 : 0.08,
      maxLife: weapon.id === 'awp' ? 0.16 : 0.08,
      fromPlayer: true,
    });

    if (this.net) {
      this.net.publishEvent({
        t: 'cs_shot',
        roomId: this.room.id,
        from: this.net.localId,
        x1: Math.round(muzzleX * 100) / 100,
        y1: Math.round(muzzleY * 100) / 100,
        x2: Math.round(hitX * 100) / 100,
        y2: Math.round(hitY * 100) / 100,
        weaponId: weapon.id,
        ts: Date.now(),
      });
    }

    if (bestHuman) {
      const aimedAtHeadPitch = this.pPitch > 0.03 && this.pPitch < 0.24 && bestPerp < 0.22;
      const deadCenterBullseye = bestPerp < 0.12 && this.spreadBloom < 0.035;
      const isHeadshot = aimedAtHeadPitch || deadCenterBullseye;
      const dmg = isHeadshot ? weapon.damageHead : weapon.damageBody;

      bestHuman.hitFlash = 0.18;
      bestHuman.spottedTimer = 5.0;
      bestHuman.hp = Math.max(0, bestHuman.hp - dmg);

      this.hitmarkerTimer = isHeadshot ? 0.24 : 0.14;
      this.hitmarkerHeadshot = isHeadshot;
      this.spawnImpactParticles(
        hitX,
        hitY,
        isHeadshot ? '#ff3b3b' : '#d62828',
        isHeadshot ? 10 : 6,
      );
      if (isHeadshot) {
        this.audio.playHeadshot();
      }

      if (this.net) {
        this.net.publishEvent({
          t: 'cs_hit',
          roomId: this.room.id,
          from: this.net.localId,
          fromName: this.playerName,
          fromTeam: this.playerTeam,
          to: bestHuman.id,
          damage: dmg,
          headshot: isHeadshot,
          weapon: weapon.shortName,
          ts: Date.now(),
        });
      }
    } else if (bestBot) {
      // Headshot detection: aiming slightly up at head band OR dead-center crisp bullseye
      const aimedAtHeadPitch = this.pPitch > 0.03 && this.pPitch < 0.24 && bestPerp < 0.22;
      const deadCenterBullseye = bestPerp < 0.115 && this.spreadBloom < 0.035;
      const isHeadshot = aimedAtHeadPitch || deadCenterBullseye;
      const dmg = isHeadshot ? weapon.damageHead : weapon.damageBody;

      bestBot.hp -= dmg;
      bestBot.hitFlash = 0.18;
      bestBot.spottedTimer = 4.0;

      this.hitmarkerTimer = isHeadshot ? 0.24 : 0.14;
      this.hitmarkerHeadshot = isHeadshot;
      this.spawnImpactParticles(hitX, hitY, isHeadshot ? '#ff3b3b' : '#d62828', isHeadshot ? 10 : 6);

      if (bestBot.hp <= 0) {
        this.handleKill(
          this.playerName,
          this.playerTeam,
          bestBot,
          weapon.shortName,
          isHeadshot,
          true,
        );
      } else if (isHeadshot) {
        this.audio.playHeadshot();
      }
    } else {
      // Wall spark puff
      this.spawnImpactParticles(hitX, hitY, '#f7d99c', 5);
    }

    this.publishNetState();

    // Auto-unscope AWP briefly during bolt cycle for classic CS feel
    if (weapon.id === 'awp' && this.scoped) {
      this.scoped = false;
    }

    // Auto-reload when magazine hits 0
    if (st.mag === 0 && st.reserve > 0) {
      this.startReload();
    } else {
      this.emitHudSnapshot();
    }
  }

  private handleKill(
    killerName: string,
    killerTeam: Team,
    victim: BotAgent | 'PLAYER',
    weaponName: string,
    headshot: boolean,
    killerIsPlayer: boolean,
  ): void {
    const victimName = victim === 'PLAYER' ? this.playerName : victim.name;
    const victimTeam: Team = victim === 'PLAYER' ? this.playerTeam : victim.team;

    if (victim === 'PLAYER') {
      this.pAlive = false;
      this.pHp = 0;
      this.pDeaths += 1;
      this.pStreak = 0;
      this.pRespawnTimer = 2.6;
      this.scoped = false;
      this.damageFlash = 0.9;
    } else {
      victim.alive = false;
      victim.hp = 0;
      victim.deaths += 1;
      victim.deathAnim = 0.01;
      victim.respawnTimer = 3.0;
    }

    if (killerTeam === 'CT') {
      this.ctScore += 1;
    } else {
      this.tScore += 1;
    }

    if (killerIsPlayer) {
      this.pKills += 1;
      this.pStreak += 1;
      if (headshot) {
        this.pHeadshots += 1;
        this.audio.playHeadshot();
        this.bannerText = 'HEADSHOT!';
        this.bannerColor = '#ffd447';
        this.headshotBannerTimer = 1.25;
      } else if (this.pStreak >= 3) {
        this.bannerText =
          this.pStreak === 3
            ? 'TRIPLE KILL!'
            : this.pStreak === 4
              ? 'MEGA KILL!'
              : 'UNSTOPPABLE!';
        this.bannerColor = '#ff8c38';
        this.headshotBannerTimer = 1.15;
      } else if (this.pStreak === 2) {
        this.bannerText = 'DOUBLE KILL!';
        this.bannerColor = '#7ef7d4';
        this.headshotBannerTimer = 1.0;
      }
    }

    const hsTag = headshot ? ' [HS]' : '';
    const text = `${killerName} [${weaponName}]${hsTag} ${victimName}`;
    this.killFeed.unshift({
      text,
      killerTeam,
      victimTeam,
      killer: killerName,
      victim: victimName,
      weapon: weaponName,
      headshot,
      age: 0,
    });
    if (this.killFeed.length > 5) {
      this.killFeed.length = 5;
    }

    if (this.ctScore >= TARGET_SCORE || this.tScore >= TARGET_SCORE) {
      this.finishMatch();
    } else {
      this.emitHudSnapshot();
    }
  }

  private finishMatch(): void {
    if (this.matchOver) return;
    this.matchOver = true;
    this.scoped = false;
    this.primaryHeld = false;
    try {
      if (document.pointerLockElement === this.canvas) {
        document.exitPointerLock?.();
      }
    } catch {
      // Ignore
    }

    const myTeamScore = this.playerTeam === 'CT' ? this.ctScore : this.tScore;
    const enemyTeamScore = this.playerTeam === 'CT' ? this.tScore : this.ctScore;
    const won =
      myTeamScore > enemyTeamScore ||
      (myTeamScore === enemyTeamScore && this.pKills >= this.pDeaths);
    const coinsEarned = won
      ? this.room.rewardCoins + this.pKills * 12 + this.pHeadshots * 8
      : Math.round(this.room.rewardCoins * 0.45) +
        this.pKills * 8 +
        this.pHeadshots * 5;
    const teamWinZh = this.playerTeam === 'CT' ? '反恐精英胜利' : '突击阵营胜利';
    const teamWinEn = this.playerTeam === 'CT' ? 'Counter-Terrorists Win' : 'Terrorists Win';

    this.matchResult = {
      gameId: 'cs16',
      roomId: this.room.id,
      won,
      playerScore: myTeamScore,
      enemyScore: enemyTeamScore,
      kills: this.pKills,
      deaths: this.pDeaths,
      coinsEarned,
      summaryZh: won
        ? `${teamWinZh} · ${this.map.mapName} ${myTeamScore}:${enemyTeamScore}（击杀 ${this.pKills} / 爆头 ${this.pHeadshots}）`
        : `回合结束 · ${this.map.mapName} ${myTeamScore}:${enemyTeamScore}（击杀 ${this.pKills} / 爆头 ${this.pHeadshots}）`,
      summaryEn: won
        ? `${teamWinEn} · ${this.map.mapName} ${myTeamScore}:${enemyTeamScore} (${this.pKills} Kills / ${this.pHeadshots} HS)`
        : `Match Over · ${this.map.mapName} ${myTeamScore}:${enemyTeamScore} (${this.pKills} Kills / ${this.pHeadshots} HS)`,
    };

    this.emitHudSnapshot();
    this.callbacks?.onMatchEnd?.(this.matchResult);
  }

  private updateBots(dt: number): void {
    for (const bot of this.bots) {
      bot.hitFlash = Math.max(0, bot.hitFlash - dt);
      bot.muzzleFlash = Math.max(0, bot.muzzleFlash - dt);
      bot.spottedTimer = Math.max(0, bot.spottedTimer - dt);
      bot.spawnProtect = Math.max(0, bot.spawnProtect - dt);

      if (!bot.alive) {
        bot.deathAnim = Math.min(1, bot.deathAnim + dt * 2.4);
        bot.respawnTimer -= dt;
        if (bot.respawnTimer <= 0) {
          this.respawnBot(bot);
        }
        continue;
      }

      bot.fireCooldown = Math.max(0, bot.fireCooldown - dt);
      bot.strafeTimer -= dt;
      if (bot.strafeTimer <= 0) {
        bot.strafeTimer = 0.8 + Math.random() * 1.4;
        bot.strafeDir = Math.random() < 0.5 ? -1 : 1;
      }

      // Find nearest visible hostile target
      let targetX = 0;
      let targetY = 0;
      let targetBot: BotAgent | 'PLAYER' | null = null;
      let bestDist = 14.5;

      // Check player if bot is on opposing team
      if (bot.team !== this.playerTeam && this.pAlive) {
        const d = Math.hypot(this.px - bot.x, this.py - bot.y);
        if (d < bestDist && this.hasLineOfSight(bot.x, bot.y, this.px, this.py)) {
          bestDist = d;
          targetX = this.px;
          targetY = this.py;
          targetBot = 'PLAYER';
        }
      }

      // Check opposing bots
      for (const other of this.bots) {
        if (!other.alive || other.team === bot.team) continue;
        const d = Math.hypot(other.x - bot.x, other.y - bot.y);
        if (d < bestDist && this.hasLineOfSight(bot.x, bot.y, other.x, other.y)) {
          bestDist = d;
          targetX = other.x;
          targetY = other.y;
          targetBot = other;
        }
      }

      if (targetBot) {
        const desiredAngle = Math.atan2(targetY - bot.y, targetX - bot.x);
        const diff = normalizeAngle(desiredAngle - bot.angle);
        bot.angle = normalizeAngle(bot.angle + clamp(diff, -5 * dt, 5 * dt));

        // Tactical strafe while engaging
        const perpAngle = bot.angle + (Math.PI / 2) * bot.strafeDir;
        const approach = bestDist > 6.5 ? 0.55 : bestDist < 3.0 ? -0.45 : 0;
        const vx =
          (Math.cos(perpAngle) * 0.7 + Math.cos(bot.angle) * approach) *
          BOT_SPEED *
          0.72;
        const vy =
          (Math.sin(perpAngle) * 0.7 + Math.sin(bot.angle) * approach) *
          BOT_SPEED *
          0.72;
        const moved = this.tryMove(bot.x, bot.y, vx * dt, vy * dt, BOT_RADIUS);
        bot.x = moved.x;
        bot.y = moved.y;
        bot.walkPhase += dt * 7.5;

        bot.reactionTimer = Math.max(0, bot.reactionTimer - dt);
        if (bot.reactionTimer <= 0 && bot.fireCooldown <= 0 && Math.abs(diff) < 0.35) {
          this.fireBotWeapon(bot, targetBot, targetX, targetY, bestDist);
        }
      } else {
        bot.reactionTimer = 0.28 + Math.random() * 0.28;
        // Patrol waypoints
        const wp = this.map.waypoints[bot.waypointIdx % this.map.waypoints.length];
        const dx = wp.x - bot.x;
        const dy = wp.y - bot.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 0.75) {
          bot.waypointIdx = Math.floor(Math.random() * this.map.waypoints.length);
        } else {
          const desiredAngle = Math.atan2(dy, dx);
          const diff = normalizeAngle(desiredAngle - bot.angle);
          bot.angle = normalizeAngle(bot.angle + clamp(diff, -4.2 * dt, 4.2 * dt));
          const vx = (dx / dist) * BOT_SPEED;
          const vy = (dy / dist) * BOT_SPEED;
          const moved = this.tryMove(bot.x, bot.y, vx * dt, vy * dt, BOT_RADIUS);
          const stepDist = Math.hypot(moved.x - bot.x, moved.y - bot.y);
          bot.x = moved.x;
          bot.y = moved.y;
          bot.walkPhase += dt * 8.5;
          if (stepDist < BOT_SPEED * dt * 0.2) {
            bot.waypointIdx = Math.floor(Math.random() * this.map.waypoints.length);
          }
        }
      }
    }
  }

  private fireBotWeapon(
    bot: BotAgent,
    target: BotAgent | 'PLAYER',
    tx: number,
    ty: number,
    dist: number,
  ): void {
    const isAwp = bot.weaponId === 'awp';
    bot.fireCooldown = isAwp
      ? 1.5 + Math.random() * 0.5
      : 0.36 + Math.random() * 0.32;
    bot.muzzleFlash = 0.085;
    bot.spottedTimer = 3.5;

    const jitter = (Math.random() - 0.5) * 0.65;
    this.tracers.push({
      x1: bot.x,
      y1: bot.y,
      x2: tx + jitter * 0.4,
      y2: ty - jitter * 0.4,
      color: bot.team === 'CT' ? '#8fd8ff' : '#ffb866',
      life: 0.09,
      maxLife: 0.09,
      fromPlayer: false,
    });

    // Accuracy scales with distance so player gets exciting combat without instant death
    const hitChance =
      target === 'PLAYER'
        ? clamp(0.46 - dist * 0.022, 0.14, 0.42)
        : clamp(0.42 - dist * 0.018, 0.16, 0.4);
    if (Math.random() > hitChance) return;

    const weaponLabel =
      bot.weaponId === 'ak47'
        ? 'AK-47'
        : bot.weaponId === 'm4a1'
          ? 'M4A1'
          : bot.weaponId === 'awp'
            ? 'AWP'
            : 'DEAGLE';

    if (target === 'PLAYER') {
      if (!this.pAlive || this.pSpawnProtect > 0) return;
      const rawDmg = isAwp ? 28 : 11 + Math.floor(Math.random() * 6);
      const armorAbsorb = this.pArmor > 0 ? Math.min(this.pArmor, Math.round(rawDmg * 0.35)) : 0;
      this.pArmor = Math.max(0, this.pArmor - armorAbsorb);
      const hpDmg = Math.max(4, rawDmg - armorAbsorb);
      this.pHp -= hpDmg;
      this.damageFlash = Math.min(0.8, this.damageFlash + 0.36);
      this.damageIndicators.push({ fromX: bot.x, fromY: bot.y, alpha: 0.95 });

      if (this.pHp <= 0) {
        this.handleKill(bot.name, bot.team, 'PLAYER', weaponLabel, false, false);
      } else {
        this.emitHudSnapshot();
      }
    } else {
      if (!target.alive || target.spawnProtect > 0) return;
      const dmg = isAwp ? 52 : 22;
      target.hp -= dmg;
      target.hitFlash = 0.16;
      if (target.hp <= 0) {
        bot.kills += 1;
        this.handleKill(
          bot.name,
          bot.team,
          target,
          weaponLabel,
          Math.random() < 0.24,
          false,
        );
      }
    }
  }

  private respawnBot(bot: BotAgent): void {
    const spawns = bot.team === 'CT' ? this.map.ctSpawns : this.map.tSpawns;
    const sp = spawns[Math.floor(Math.random() * spawns.length)];
    bot.x = sp.x + (Math.random() - 0.5) * 0.4;
    bot.y = sp.y + (Math.random() - 0.5) * 0.4;
    if (!this.isWalkable(bot.x, bot.y, BOT_RADIUS)) {
      bot.x = sp.x;
      bot.y = sp.y;
    }
    bot.angle = bot.team === 'CT' ? -Math.PI / 2 : Math.PI / 2;
    bot.hp = bot.maxHp;
    bot.alive = true;
    bot.deathAnim = 0;
    bot.spawnProtect = 0.8;
    bot.waypointIdx = Math.floor(Math.random() * this.map.waypoints.length);
  }

  private spawnImpactParticles(
    x: number,
    y: number,
    color: string,
    count: number,
  ): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 0.8 + Math.random() * 2.1;
      this.particles.push({
        x,
        y,
        z: 0.45 + (Math.random() - 0.5) * 0.2,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        vz: 0.9 + Math.random() * 1.4,
        color,
        size: 2.5 + Math.random() * 3,
        life: 0.22 + Math.random() * 0.18,
        maxLife: 0.4,
      });
    }
  }

  private isCellWall(gx: number, gy: number): boolean {
    if (gx < 0 || gy < 0 || gx >= this.map.width || gy >= this.map.height) {
      return true;
    }
    return this.map.grid[gy][gx] !== 0;
  }

  private isWalkable(x: number, y: number, r: number): boolean {
    return (
      !this.isCellWall(Math.floor(x - r), Math.floor(y - r)) &&
      !this.isCellWall(Math.floor(x + r), Math.floor(y - r)) &&
      !this.isCellWall(Math.floor(x - r), Math.floor(y + r)) &&
      !this.isCellWall(Math.floor(x + r), Math.floor(y + r))
    );
  }

  private tryMove(
    x: number,
    y: number,
    dx: number,
    dy: number,
    r: number,
  ): Vec2 {
    let nx = x;
    let ny = y;
    if (this.isWalkable(nx + dx, ny, r)) {
      nx += dx;
    }
    if (this.isWalkable(nx, ny + dy, r)) {
      ny += dy;
    }
    return { x: nx, y: ny };
  }

  private castRayWorld(
    ox: number,
    oy: number,
    angle: number,
  ): { dist: number; wallId: number; side: number; wallX: number } {
    const rayDirX = Math.cos(angle);
    const rayDirY = Math.sin(angle);
    let mapX = Math.floor(ox);
    let mapY = Math.floor(oy);

    const deltaDistX =
      rayDirX === 0 ? 1e30 : Math.abs(1 / rayDirX);
    const deltaDistY =
      rayDirY === 0 ? 1e30 : Math.abs(1 / rayDirY);

    let stepX = 0;
    let stepY = 0;
    let sideDistX = 0;
    let sideDistY = 0;

    if (rayDirX < 0) {
      stepX = -1;
      sideDistX = (ox - mapX) * deltaDistX;
    } else {
      stepX = 1;
      sideDistX = (mapX + 1.0 - ox) * deltaDistX;
    }
    if (rayDirY < 0) {
      stepY = -1;
      sideDistY = (oy - mapY) * deltaDistY;
    } else {
      stepY = 1;
      sideDistY = (mapY + 1.0 - oy) * deltaDistY;
    }

    let side = 0;
    let wallId = 1;
    for (let i = 0; i < 42; i++) {
      if (sideDistX < sideDistY) {
        sideDistX += deltaDistX;
        mapX += stepX;
        side = 0;
      } else {
        sideDistY += deltaDistY;
        mapY += stepY;
        side = 1;
      }
      if (
        mapX < 0 ||
        mapY < 0 ||
        mapX >= this.map.width ||
        mapY >= this.map.height
      ) {
        wallId = 1;
        break;
      }
      const cell = this.map.grid[mapY][mapX];
      if (cell > 0) {
        wallId = cell;
        break;
      }
    }

    const perpDist =
      side === 0 ? sideDistX - deltaDistX : sideDistY - deltaDistY;
    const dist = Math.max(0.05, perpDist);
    let wallX = side === 0 ? oy + dist * rayDirY : ox + dist * rayDirX;
    wallX -= Math.floor(wallX);
    return { dist, wallId, side, wallX };
  }

  private hasLineOfSight(x1: number, y1: number, x2: number, y2: number): boolean {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const dist = Math.hypot(dx, dy);
    if (dist < 0.2) return true;
    const hit = this.castRayWorld(x1, y1, Math.atan2(dy, dx));
    return hit.dist >= dist - 0.15;
  }

  private emitHudSnapshot(): void {
    this.callbacks?.onHudUpdate?.(this.getHudSnapshot());
  }

  // ===========================================================================
  // RENDERING PIPELINE (2.5D Textured Raycaster + Crisp Native Sprites & HUD)
  // ===========================================================================

  private render(): void {
    const w = this.viewW;
    const h = this.viewH;
    const ctx = this.ctx;

    const fovScale = this.scoped ? 0.24 : 0.68;
    const dirX = Math.cos(this.pAngle);
    const dirY = Math.sin(this.pAngle);
    const planeX = -dirY * fovScale;
    const planeY = dirX * fovScale;

    const pitchTotal = this.pPitch + this.recoilOffset * 0.55;
    const jumpNorm = this.pJumpZ * 0.35;
    const horizonBuf = Math.floor(
      this.bufH * (0.5 + pitchTotal * 0.58 + jumpNorm * 0.25),
    );
    const horizonScreen = (horizonBuf / this.bufH) * h;

    // 1. Render Sky, Textured Floor, and Textured Walls to offscreen pixel buffer
    this.renderRaycastBuffer(dirX, dirY, planeX, planeY, horizonBuf);
    this.rayCtx.putImageData(this.rayImgData, 0, 0);

    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.rayCanvas, 0, 0, w, h);
    ctx.imageSmoothingEnabled = true;

    // 2. Render Z-occluded Soldiers (CT & T billboards)
    this.renderSprites(ctx, dirX, dirY, planeX, planeY, horizonScreen);

    // 3. Render 3D-projected bullet tracers & impact particles
    this.renderWorldEffects(ctx, dirX, dirY, planeX, planeY, horizonScreen);

    // 4. First-person weapon viewmodel OR AWP black sniper scope
    if (this.scoped && this.getActiveWeapon().canScope) {
      this.renderAwpScope(ctx, w, h);
    } else if (this.pAlive) {
      this.renderWeaponViewmodel(ctx, w, h);
    }

    // 5. Damage vignette & directional indicator
    this.renderDamageFeedback(ctx, w, h);

    // 6. Center CS 1.6 dynamic crosshair + hitmarker + HEADSHOT banner
    if (this.pAlive && !this.matchOver) {
      if (!this.scoped) {
        this.renderCrosshair(ctx, w, h);
      }
      this.renderHitFeedback(ctx, w, h);
    }

    // 7. Classic CS 1.6 HUD: Circular Radar, Top Score, Kill Feed, Bottom Amber HP/AP/Ammo
    this.renderRadar(ctx, w, h);
    this.renderTopScoreBar(ctx, w);
    this.renderKillFeed(ctx, w);
    this.renderBottomCsHud(ctx, w, h);

    // 8. Respawn overlay when dead
    if (!this.pAlive && !this.matchOver) {
      this.renderRespawnOverlay(ctx, w, h);
    }
  }

  private renderRaycastBuffer(
    dirX: number,
    dirY: number,
    planeX: number,
    planeY: number,
    horizon: number,
  ): void {
    const bw = this.bufW;
    const bh = this.bufH;
    const data = this.rayImgData.data;
    const fogR = this.map.fogColor[0];
    const fogG = this.map.fogColor[1];
    const fogB = this.map.fogColor[2];
    const skyTop = this.map.skyTop;
    const skyHor = this.map.skyHorizon;
    const sunCol = this.map.sunColor;

    const clampedHorizon = clamp(horizon, 0, bh);

    // Sun screen X projection
    const sunDiff = normalizeAngle(this.map.sunAngle - this.pAngle);
    const sunScreenX = bw * 0.5 + (sunDiff / (this.scoped ? 0.35 : 0.95)) * bw * 0.5;
    const sunScreenY = Math.max(14, clampedHorizon * 0.36);

    // Sky pass
    for (let y = 0; y < clampedHorizon; y++) {
      const t = clampedHorizon > 1 ? y / clampedHorizon : 1;
      const baseR = skyTop[0] + (skyHor[0] - skyTop[0]) * t;
      const baseG = skyTop[1] + (skyHor[1] - skyTop[1]) * t;
      const baseB = skyTop[2] + (skyHor[2] - skyTop[2]) * t;
      let idx = y * bw * 4;
      const dySun = y - sunScreenY;
      const dySun2 = dySun * dySun;

      for (let x = 0; x < bw; x++) {
        let r = baseR;
        let g = baseG;
        let b = baseB;
        const dxSun = x - sunScreenX;
        const d2 = dxSun * dxSun + dySun2;
        if (d2 < 1200) {
          const glow = Math.max(0, 1 - Math.sqrt(d2) / 34.6);
          const g2 = glow * glow;
          r += (sunCol[0] - r) * g2 * 0.72;
          g += (sunCol[1] - g) * g2 * 0.72;
          b += (sunCol[2] - b) * g2 * 0.72;
        }
        data[idx++] = r | 0;
        data[idx++] = g | 0;
        data[idx++] = b | 0;
        data[idx++] = 255;
      }
    }

    // Perspective Floor pass
    const floorTex = this.textures.floor;
    const rayDirX0 = dirX - planeX;
    const rayDirY0 = dirY - planeY;
    const rayDirX1 = dirX + planeX;
    const rayDirY1 = dirY + planeY;
    const posZ = (0.5 + this.pJumpZ * 0.25) * bh;
    const fogDist = this.map.ambientFloorFogDist;

    for (let y = clampedHorizon; y < bh; y++) {
      const p = y - horizon + 0.5;
      if (p <= 0.1) continue;
      const rowDist = posZ / p;
      const fogT = Math.min(0.86, rowDist / fogDist);
      const invFog = 1 - fogT;

      const floorStepX = (rowDist * (rayDirX1 - rayDirX0)) / bw;
      const floorStepY = (rowDist * (rayDirY1 - rayDirY0)) / bw;
      let fx = this.px + rowDist * rayDirX0;
      let fy = this.py + rowDist * rayDirY0;

      let idx = y * bw * 4;
      for (let x = 0; x < bw; x++) {
        const tx = ((fx * TEX_SIZE) | 0) & (TEX_SIZE - 1);
        const ty = ((fy * TEX_SIZE) | 0) & (TEX_SIZE - 1);
        const tIdx = (ty * TEX_SIZE + tx) * 3;

        data[idx++] = (floorTex[tIdx] * invFog + fogR * fogT) | 0;
        data[idx++] = (floorTex[tIdx + 1] * invFog + fogG * fogT) | 0;
        data[idx++] = (floorTex[tIdx + 2] * invFog + fogB * fogT) | 0;
        data[idx++] = 255;

        fx += floorStepX;
        fy += floorStepY;
      }
    }

    // DDA Textured Walls pass
    const walls = this.textures.walls;
    const defaultWall = walls[1];
    const mapGrid = this.map.grid;
    const mapW = this.map.width;
    const mapH = this.map.height;
    const wallHeightMul = this.scoped ? 1.52 : 1.0;

    for (let x = 0; x < bw; x++) {
      const cameraX = (2 * x) / bw - 1;
      const rayDirX = dirX + planeX * cameraX;
      const rayDirY = dirY + planeY * cameraX;

      let mapX = Math.floor(this.px);
      let mapY = Math.floor(this.py);

      const deltaDistX = rayDirX === 0 ? 1e30 : Math.abs(1 / rayDirX);
      const deltaDistY = rayDirY === 0 ? 1e30 : Math.abs(1 / rayDirY);

      let stepX = 0;
      let stepY = 0;
      let sideDistX = 0;
      let sideDistY = 0;

      if (rayDirX < 0) {
        stepX = -1;
        sideDistX = (this.px - mapX) * deltaDistX;
      } else {
        stepX = 1;
        sideDistX = (mapX + 1.0 - this.px) * deltaDistX;
      }
      if (rayDirY < 0) {
        stepY = -1;
        sideDistY = (this.py - mapY) * deltaDistY;
      } else {
        stepY = 1;
        sideDistY = (mapY + 1.0 - this.py) * deltaDistY;
      }

      let side = 0;
      let wallId = 1;
      for (let iter = 0; iter < 40; iter++) {
        if (sideDistX < sideDistY) {
          sideDistX += deltaDistX;
          mapX += stepX;
          side = 0;
        } else {
          sideDistY += deltaDistY;
          mapY += stepY;
          side = 1;
        }
        if (mapX < 0 || mapY < 0 || mapX >= mapW || mapY >= mapH) {
          wallId = 1;
          break;
        }
        const cell = mapGrid[mapY][mapX];
        if (cell > 0) {
          wallId = cell;
          break;
        }
      }

      const perpWallDist = Math.max(
        0.05,
        side === 0 ? sideDistX - deltaDistX : sideDistY - deltaDistY,
      );
      this.zBuffer[x] = perpWallDist;

      const lineHeight = Math.floor((bh / perpWallDist) * wallHeightMul);
      const wallBottom = horizon + Math.floor(lineHeight * 0.52);
      const wallTop = wallBottom - lineHeight;
      const drawStart = Math.max(0, wallTop);
      const drawEnd = Math.min(bh - 1, wallBottom);

      let wallX =
        side === 0
          ? this.py + perpWallDist * rayDirY
          : this.px + perpWallDist * rayDirX;
      wallX -= Math.floor(wallX);

      let texX = Math.floor(wallX * TEX_SIZE);
      if ((side === 0 && rayDirX > 0) || (side === 1 && rayDirY < 0)) {
        texX = TEX_SIZE - texX - 1;
      }
      texX = clamp(texX, 0, TEX_SIZE - 1);

      const tex = walls[wallId] ?? defaultWall;
      const sideMul = side === 1 ? 0.78 : 1.0;
      const fogT = Math.min(0.75, perpWallDist / (fogDist + 3));
      const invFog = (1 - fogT) * sideMul;
      const fogAddR = fogR * fogT;
      const fogAddG = fogG * fogT;
      const fogAddB = fogB * fogT;

      const step = TEX_SIZE / Math.max(1, lineHeight);
      let texPos = (drawStart - wallTop) * step;

      for (let y = drawStart; y <= drawEnd; y++) {
        const texY = clamp(texPos | 0, 0, TEX_SIZE - 1);
        texPos += step;
        const tIdx = (texY * TEX_SIZE + texX) * 3;
        const pIdx = (y * bw + x) * 4;
        data[pIdx] = (tex[tIdx] * invFog + fogAddR) | 0;
        data[pIdx + 1] = (tex[tIdx + 1] * invFog + fogAddG) | 0;
        data[pIdx + 2] = (tex[tIdx + 2] * invFog + fogAddB) | 0;
        data[pIdx + 3] = 255;
      }
    }
  }

  private renderSprites(
    ctx: CanvasRenderingContext2D,
    dirX: number,
    dirY: number,
    planeX: number,
    planeY: number,
    horizonScreen: number,
  ): void {
    const w = this.viewW;
    const h = this.viewH;
    const invDet = 1.0 / (planeX * dirY - dirX * planeY);
    const heightMul = this.scoped ? 1.52 : 1.0;

    // Collect & sort both bots and remote human players far -> near
    const renderables: Array<{ unit: SoldierRenderable; distSq: number }> = [];

    for (const bot of this.bots) {
      bot.visibleToPlayer = false;
      if (!bot.alive && bot.deathAnim >= 1) continue;
      renderables.push({
        unit: {
          name: bot.name,
          team: bot.team,
          x: bot.x,
          y: bot.y,
          hp: bot.hp,
          maxHp: bot.maxHp,
          alive: bot.alive,
          deathAnim: bot.deathAnim,
          walkPhase: bot.walkPhase,
          hitFlash: bot.hitFlash,
          muzzleFlash: bot.muzzleFlash,
          weaponId: bot.weaponId,
          isHuman: false,
          onVisible: () => {
            bot.visibleToPlayer = true;
            if (bot.team !== this.playerTeam) {
              bot.spottedTimer = Math.max(bot.spottedTimer, 1.4);
            }
          },
        },
        distSq: (bot.x - this.px) ** 2 + (bot.y - this.py) ** 2,
      });
    }

    for (const peer of this.remoteHumans.values()) {
      peer.visibleToPlayer = false;
      if (!peer.alive && peer.deathAnim >= 1) continue;
      renderables.push({
        unit: {
          name: peer.name,
          team: peer.team,
          x: peer.x,
          y: peer.y,
          hp: peer.hp,
          maxHp: peer.maxHp,
          alive: peer.alive,
          deathAnim: peer.deathAnim,
          walkPhase: peer.walkPhase,
          hitFlash: peer.hitFlash,
          muzzleFlash: peer.muzzleFlash,
          weaponId: peer.weaponId,
          isHuman: true,
          onVisible: () => {
            peer.visibleToPlayer = true;
            if (peer.team !== this.playerTeam) {
              peer.spottedTimer = Math.max(peer.spottedTimer, 1.8);
            }
          },
        },
        distSq: (peer.x - this.px) ** 2 + (peer.y - this.py) ** 2,
      });
    }

    renderables.sort((a, b) => b.distSq - a.distSq);

    for (const item of renderables) {
      const unit = item.unit;

      const sx = unit.x - this.px;
      const sy = unit.y - this.py;

      const transformX = invDet * (dirY * sx - dirX * sy);
      const transformY = invDet * (-planeY * sx + planeX * sy);
      if (transformY <= 0.28) continue;

      const spriteScreenX = (w * 0.5) * (1 + transformX / transformY);
      const spriteHeight = Math.abs((h / transformY) * heightMul * 0.92);
      const spriteWidth = spriteHeight * 0.52;

      const feetY = horizonScreen + (h / transformY) * heightMul * 0.5;
      const topY = feetY - spriteHeight;
      const leftX = spriteScreenX - spriteWidth * 0.5;
      const rightX = spriteScreenX + spriteWidth * 0.5;

      if (rightX < 0 || leftX > w) continue;

      // Build exact Z-buffer visible column intervals
      const colStart = Math.max(0, Math.floor((leftX / w) * this.bufW));
      const colEnd = Math.min(this.bufW - 1, Math.ceil((rightX / w) * this.bufW));
      const segments: Array<[number, number]> = [];
      let segStart = -1;
      let visibleCols = 0;

      for (let col = colStart; col <= colEnd; col++) {
        if (transformY < this.zBuffer[col] + 0.1) {
          visibleCols++;
          if (segStart < 0) segStart = col;
        } else if (segStart >= 0) {
          segments.push([
            (segStart / this.bufW) * w,
            (col / this.bufW) * w,
          ]);
          segStart = -1;
        }
      }
      if (segStart >= 0) {
        segments.push([
          (segStart / this.bufW) * w,
          ((colEnd + 1) / this.bufW) * w,
        ]);
      }

      if (segments.length === 0) continue;
      if (visibleCols >= 2 && unit.alive) {
        unit.onVisible();
      }

      ctx.save();
      ctx.beginPath();
      for (const [x0, x1] of segments) {
        ctx.rect(x0 - 1, 0, x1 - x0 + 2, h);
      }
      ctx.clip();

      this.drawCsSoldier(
        ctx,
        unit,
        spriteScreenX,
        topY,
        spriteWidth,
        spriteHeight,
        transformY,
      );
      ctx.restore();
    }
  }

  private drawCsSoldier(
    ctx: CanvasRenderingContext2D,
    unit: SoldierRenderable,
    cx: number,
    topY: number,
    sw: number,
    sh: number,
    dist: number,
  ): void {
    const isCT = unit.team === 'CT';
    const isFriendly = unit.team === this.playerTeam;
    const fogAlpha = clamp(dist / 20, 0, 0.45);
    const stride = unit.alive ? Math.sin(unit.walkPhase) * sw * 0.08 : 0;

    ctx.save();
    if (!unit.alive) {
      // Fall sideways onto the floor
      const pivotX = cx;
      const pivotY = topY + sh;
      ctx.translate(pivotX, pivotY);
      ctx.rotate(unit.deathAnim * (Math.PI * 0.48));
      ctx.globalAlpha = Math.max(0.15, 1 - unit.deathAnim * 0.8);
      ctx.translate(-pivotX, -pivotY);
    }

    // Ground shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
    ctx.beginPath();
    ctx.ellipse(cx, topY + sh * 0.98, sw * 0.38, sh * 0.045, 0, 0, Math.PI * 2);
    ctx.fill();

    // Subtle live-player ground ring so real players pop cleanly in 3D space
    if (unit.isHuman && unit.alive) {
      ctx.strokeStyle = isFriendly ? 'rgba(53, 224, 123, 0.72)' : 'rgba(255, 148, 41, 0.78)';
      ctx.lineWidth = Math.max(1.2, sw * 0.03);
      ctx.beginPath();
      ctx.ellipse(cx, topY + sh * 0.98, sw * 0.44, sh * 0.055, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Boots & tactical legs
    const legCol = isCT ? '#1e2c44' : '#4a4332';
    const bootCol = '#16181c';
    ctx.fillStyle = legCol;
    ctx.fillRect(cx - sw * 0.24, topY + sh * 0.62 + stride * 0.4, sw * 0.2, sh * 0.32);
    ctx.fillRect(cx + sw * 0.04, topY + sh * 0.62 - stride * 0.4, sw * 0.2, sh * 0.32);

    ctx.fillStyle = bootCol;
    ctx.fillRect(cx - sw * 0.26, topY + sh * 0.9 + stride * 0.4, sw * 0.23, sh * 0.09);
    ctx.fillRect(cx + sw * 0.03, topY + sh * 0.9 - stride * 0.4, sw * 0.23, sh * 0.09);

    // Torso & tactical vest
    const uniformCol = isCT ? '#263c5e' : '#6c6244';
    const vestCol = isCT ? '#182438' : '#3d372a';
    ctx.fillStyle = uniformCol;
    ctx.fillRect(cx - sw * 0.3, topY + sh * 0.26, sw * 0.6, sh * 0.38);

    // Armor vest plates + shoulder straps
    ctx.fillStyle = vestCol;
    ctx.fillRect(cx - sw * 0.23, topY + sh * 0.28, sw * 0.46, sh * 0.3);
    ctx.fillStyle = isCT ? '#3c5c8a' : '#8f7d54';
    ctx.fillRect(cx - sw * 0.18, topY + sh * 0.36, sw * 0.36, sh * 0.06);
    ctx.fillRect(cx - sw * 0.18, topY + sh * 0.46, sw * 0.15, sh * 0.09);
    ctx.fillRect(cx + sw * 0.03, topY + sh * 0.46, sw * 0.15, sh * 0.09);

    // Arms & Rifle across chest
    ctx.fillStyle = uniformCol;
    ctx.fillRect(cx - sw * 0.4, topY + sh * 0.29, sw * 0.13, sh * 0.26);
    ctx.fillRect(cx + sw * 0.27, topY + sh * 0.29, sw * 0.13, sh * 0.26);

    // Weapon held in hands
    ctx.fillStyle = '#1b1d22';
    ctx.fillRect(cx - sw * 0.24, topY + sh * 0.42, sw * 0.66, sh * 0.075);
    ctx.fillStyle = unit.weaponId === 'ak47' ? '#7d4c27' : unit.weaponId === 'awp' ? '#3d5939' : '#2f343c';
    ctx.fillRect(cx - sw * 0.12, topY + sh * 0.43, sw * 0.24, sh * 0.06);

    // Head + Helmet (CT) or Balaclava/Headband (T)
    const headR = sw * 0.17;
    const headY = topY + sh * 0.145;
    ctx.fillStyle = isCT ? '#242f42' : '#d6a47c';
    ctx.beginPath();
    ctx.arc(cx, headY, headR, 0, Math.PI * 2);
    ctx.fill();

    if (isCT) {
      // Tactical SAS helmet + pale cyan visor goggles
      ctx.fillStyle = '#1a273d';
      ctx.beginPath();
      ctx.arc(cx, headY - headR * 0.14, headR * 1.12, Math.PI, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = unit.isHuman ? '#35e07b' : '#6ad4ff';
      ctx.fillRect(cx - headR * 0.72, headY - headR * 0.15, headR * 1.44, headR * 0.42);
    } else {
      // Terrorist dark balaclava / red-amber headband
      ctx.fillStyle = '#23201c';
      ctx.beginPath();
      ctx.arc(cx, headY + headR * 0.08, headR * 0.96, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#d6a47c';
      ctx.fillRect(cx - headR * 0.56, headY - headR * 0.2, headR * 1.12, headR * 0.34);
      ctx.fillStyle = unit.isHuman ? '#ff9429' : '#c83e2b';
      ctx.fillRect(cx - headR * 0.95, headY - headR * 0.58, headR * 1.9, headR * 0.26);
    }

    // Hit flash overlay
    if (unit.hitFlash > 0) {
      ctx.fillStyle = `rgba(255, 80, 60, ${Math.min(0.65, unit.hitFlash * 3.5)})`;
      ctx.fillRect(cx - sw * 0.34, topY + sh * 0.03, sw * 0.68, sh * 0.88);
    }

    // Subtle distance fog tint
    if (fogAlpha > 0.05) {
      ctx.fillStyle = `rgba(${this.map.fogColor[0]}, ${this.map.fogColor[1]}, ${this.map.fogColor[2]}, ${fogAlpha})`;
      ctx.fillRect(cx - sw * 0.36, topY + sh * 0.03, sw * 0.72, sh * 0.92);
    }

    // Enemy/Teammate muzzle flash star
    if (unit.muzzleFlash > 0 && unit.alive) {
      const fx = cx + sw * 0.38;
      const fy = topY + sh * 0.45;
      const fr = sw * 0.26;
      const grad = ctx.createRadialGradient(fx, fy, 0, fx, fy, fr);
      grad.addColorStop(0, 'rgba(255, 255, 230, 0.98)');
      grad.addColorStop(0.45, 'rgba(255, 185, 50, 0.82)');
      grad.addColorStop(1, 'rgba(255, 110, 20, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(fx, fy, fr, 0, Math.PI * 2);
      ctx.fill();
    }

    // Crisp floating tag / HP bar when alive and within readable distance
    const maxTagDist = unit.isHuman ? 17.5 : 13.5;
    if (unit.alive && dist < maxTagDist) {
      const barW = clamp(sw * 0.72, 26, 64);
      const barH = unit.isHuman ? 5 : 4;
      const barX = cx - barW * 0.5;
      const barY = topY - 10;

      ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
      ctx.fillRect(barX - 1, barY - 1, barW + 2, barH + 2);
      const hpRatio = clamp(unit.hp / unit.maxHp, 0, 1);
      ctx.fillStyle = isFriendly ? '#47b8ff' : '#ff4d4d';
      ctx.fillRect(barX, barY, barW * hpRatio, barH);

      if (unit.isHuman || dist < 10.5) {
        const label = unit.isHuman ? `[LIVE] ${unit.name}` : unit.name;
        ctx.font = unit.isHuman
          ? '800 10px ui-monospace, SFMono-Regular, Menlo, monospace'
          : 'bold 10px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        if (unit.isHuman) {
          const textW = ctx.measureText(label).width;
          const padX = 5;
          const boxW = textW + padX * 2;
          const boxH = 14;
          const boxX = cx - boxW * 0.5;
          const boxY = barY - boxH - 3;
          ctx.fillStyle = 'rgba(8, 12, 18, 0.86)';
          ctx.fillRect(boxX, boxY, boxW, boxH);
          ctx.strokeStyle = isFriendly ? '#35e07b' : '#ff9429';
          ctx.lineWidth = 1;
          ctx.strokeRect(boxX + 0.5, boxY + 0.5, boxW - 1, boxH - 1);
          ctx.fillStyle = isFriendly ? '#8ef5b8' : '#ffd094';
          ctx.fillText(label, cx, barY - 4);
        } else {
          ctx.fillStyle = isFriendly ? '#9ed8ff' : '#ffb8a8';
          ctx.fillText(label, cx, barY - 4);
        }
      }
    }

    ctx.restore();
  }

  private renderWorldEffects(
    ctx: CanvasRenderingContext2D,
    dirX: number,
    dirY: number,
    planeX: number,
    planeY: number,
    horizonScreen: number,
  ): void {
    const w = this.viewW;
    const h = this.viewH;
    const invDet = 1.0 / (planeX * dirY - dirX * planeY);
    const heightMul = this.scoped ? 1.52 : 1.0;

    const project = (wx: number, wy: number, wz: number): { x: number; y: number; depth: number } | null => {
      const sx = wx - this.px;
      const sy = wy - this.py;
      const tx = invDet * (dirY * sx - dirX * sy);
      const ty = invDet * (-planeY * sx + planeX * sy);
      if (ty <= 0.15) return null;
      const px = w * 0.5 * (1 + tx / ty);
      const py = horizonScreen + ((0.5 - wz) * h * heightMul) / ty;
      return { x: px, y: py, depth: ty };
    };

    // Bullet tracers
    ctx.save();
    for (const tr of this.tracers) {
      const alpha = clamp(tr.life / tr.maxLife, 0, 1);
      const p2 = project(tr.x2, tr.y2, 0.48);
      if (!p2) continue;
      let x1: number;
      let y1: number;
      if (tr.fromPlayer) {
        x1 = this.scoped ? w * 0.5 : w * 0.64;
        y1 = this.scoped ? h * 0.54 : h * 0.72;
      } else {
        const p1 = project(tr.x1, tr.y1, 0.5);
        if (!p1) continue;
        x1 = p1.x;
        y1 = p1.y;
      }
      ctx.strokeStyle = tr.color;
      ctx.globalAlpha = alpha * 0.85;
      ctx.lineWidth = tr.fromPlayer ? 2.2 : 1.6;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();
    }

    // Impact sparks & blood bursts
    for (const pt of this.particles) {
      const proj = project(pt.x, pt.y, pt.z);
      if (!proj) continue;
      const col = clamp(Math.floor((proj.x / w) * this.bufW), 0, this.bufW - 1);
      if (proj.depth > this.zBuffer[col] + 0.18) continue;
      const r = clamp((pt.size / proj.depth) * 2.2, 1.5, 9);
      ctx.globalAlpha = clamp(pt.life / pt.maxLife, 0, 1);
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(proj.x, proj.y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private renderWeaponViewmodel(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
  ): void {
    const weapon = this.getActiveWeapon();
    const bobX = Math.cos(this.pWalkPhase) * 9 * this.pMoveSpeedNorm;
    const bobY = Math.abs(Math.sin(this.pWalkPhase)) * 10 * this.pMoveSpeedNorm;
    const kickY = this.recoilOffset * 165;
    const kickX = this.recoilOffset * 48;

    let reloadDrop = 0;
    let reloadTilt = 0;
    if (this.reloadTimer > 0 && this.reloadTotal > 0) {
      const progress = 1 - this.reloadTimer / this.reloadTotal;
      const arc = Math.sin(progress * Math.PI);
      reloadDrop = arc * 88;
      reloadTilt = -arc * 0.24;
    }

    const scale = clamp(Math.min(w / 960, h / 540), 0.56, 1.2);
    const baseX = w * 0.67 + bobX + kickX;
    const baseY = h * 0.96 + bobY + kickY + reloadDrop;

    ctx.save();
    ctx.translate(baseX, baseY);
    ctx.scale(scale, scale);
    ctx.rotate(reloadTilt);

    // Muzzle flash behind barrel tip
    if (this.muzzleFlashTimer > 0) {
      const flashX = weapon.id === 'deagle' ? -42 : -118;
      const flashY = weapon.id === 'deagle' ? -156 : -178;
      const flashR = weapon.id === 'awp' ? 92 : 66;
      const grad = ctx.createRadialGradient(flashX, flashY, 4, flashX, flashY, flashR);
      grad.addColorStop(0, 'rgba(255, 255, 240, 0.98)');
      grad.addColorStop(0.35, 'rgba(255, 206, 70, 0.9)');
      grad.addColorStop(1, 'rgba(255, 110, 20, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2 + this.muzzleFlashTimer * 25;
        const rad = i % 2 === 0 ? flashR : flashR * 0.36;
        const px = flashX + Math.cos(a) * rad;
        const py = flashY + Math.sin(a) * rad;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
    }

    if (weapon.id === 'ak47') {
      // Iconic CS 1.6 AK-47: Wooden handguard + curved steel banana mag + dark receiver
      // Barrel & gas tube
      ctx.fillStyle = '#252930';
      ctx.beginPath();
      ctx.moveTo(-124, -182);
      ctx.lineTo(-42, -138);
      ctx.lineTo(-34, -124);
      ctx.lineTo(-120, -172);
      ctx.closePath();
      ctx.fill();

      // Front sight post
      ctx.fillStyle = '#1b1e24';
      ctx.fillRect(-118, -195, 7, 16);

      // Wooden handguard
      ctx.fillStyle = '#9b5927';
      ctx.beginPath();
      ctx.moveTo(-76, -158);
      ctx.lineTo(-10, -118);
      ctx.lineTo(-22, -96);
      ctx.lineTo(-86, -142);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#633513';
      ctx.lineWidth = 2;
      ctx.stroke();

      // Receiver body
      ctx.fillStyle = '#2a2e35';
      ctx.beginPath();
      ctx.moveTo(-22, -124);
      ctx.lineTo(94, -56);
      ctx.lineTo(68, -14);
      ctx.lineTo(-46, -92);
      ctx.closePath();
      ctx.fill();

      // Curved banana magazine
      ctx.fillStyle = '#38322c';
      ctx.beginPath();
      ctx.moveTo(-18, -86);
      ctx.quadraticCurveTo(-50, -34, -36, 12);
      ctx.lineTo(-8, 4);
      ctx.quadraticCurveTo(-18, -32, 8, -72);
      ctx.closePath();
      ctx.fill();

      // Wooden buttstock
      ctx.fillStyle = '#8b4d20';
      ctx.beginPath();
      ctx.moveTo(64, -68);
      ctx.lineTo(170, 12);
      ctx.lineTo(132, 34);
      ctx.lineTo(44, -32);
      ctx.closePath();
      ctx.fill();

      // Tactical CT gloved hands
      ctx.fillStyle = '#1d2738';
      ctx.beginPath();
      ctx.ellipse(-42, -110, 26, 18, 0.55, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#28364d';
      ctx.beginPath();
      ctx.ellipse(54, -22, 30, 24, 0.4, 0, Math.PI * 2);
      ctx.fill();
    } else if (weapon.id === 'm4a1') {
      // M4A1 Carbine with tactical suppressor & carry handle rail
      // Suppressor barrel
      ctx.fillStyle = '#20242b';
      ctx.beginPath();
      ctx.moveTo(-142, -190);
      ctx.lineTo(-76, -152);
      ctx.lineTo(-68, -138);
      ctx.lineTo(-134, -176);
      ctx.closePath();
      ctx.fill();

      // Ribbed handguard
      ctx.fillStyle = '#2d333d';
      ctx.beginPath();
      ctx.moveTo(-82, -158);
      ctx.lineTo(-8, -114);
      ctx.lineTo(-22, -92);
      ctx.lineTo(-94, -140);
      ctx.closePath();
      ctx.fill();

      // Carry handle sight
      ctx.fillStyle = '#1c2026';
      ctx.beginPath();
      ctx.moveTo(-10, -134);
      ctx.lineTo(60, -90);
      ctx.lineTo(54, -76);
      ctx.lineTo(-18, -120);
      ctx.closePath();
      ctx.fill();

      // Receiver
      ctx.fillStyle = '#363d49';
      ctx.beginPath();
      ctx.moveTo(-18, -120);
      ctx.lineTo(118, -36);
      ctx.lineTo(90, 12);
      ctx.lineTo(-42, -88);
      ctx.closePath();
      ctx.fill();

      // Straight STANAG mag
      ctx.fillStyle = '#242930';
      ctx.beginPath();
      ctx.moveTo(-14, -84);
      ctx.lineTo(-34, -8);
      ctx.lineTo(-6, -2);
      ctx.lineTo(12, -70);
      ctx.closePath();
      ctx.fill();

      // Gloved hands
      ctx.fillStyle = '#1c2638';
      ctx.beginPath();
      ctx.ellipse(-44, -112, 26, 17, 0.52, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(62, -14, 30, 24, 0.35, 0, Math.PI * 2);
      ctx.fill();
    } else if (weapon.id === 'awp') {
      // Iconic Olive-Green AWP Sniper Rifle with top scope tube
      // Long steel fluted barrel
      ctx.fillStyle = '#22262c';
      ctx.beginPath();
      ctx.moveTo(-162, -198);
      ctx.lineTo(-44, -134);
      ctx.lineTo(-38, -124);
      ctx.lineTo(-156, -188);
      ctx.closePath();
      ctx.fill();

      // Olive polymer chassis
      ctx.fillStyle = '#47633b';
      ctx.beginPath();
      ctx.moveTo(-88, -158);
      ctx.lineTo(132, -26);
      ctx.lineTo(106, 20);
      ctx.lineTo(-98, -138);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#2e4226';
      ctx.lineWidth = 2.5;
      ctx.stroke();

      // Top telescopic scope tube
      ctx.fillStyle = '#1b1f25';
      ctx.beginPath();
      ctx.moveTo(-48, -166);
      ctx.lineTo(66, -100);
      ctx.lineTo(54, -80);
      ctx.lineTo(-60, -148);
      ctx.closePath();
      ctx.fill();
      // Scope lens rim
      ctx.strokeStyle = '#5a708c';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(58, -90, 12, 16, 0.4, 0, Math.PI * 2);
      ctx.stroke();

      // Gloved support hand
      ctx.fillStyle = '#1c2638';
      ctx.beginPath();
      ctx.ellipse(-48, -112, 26, 18, 0.52, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // Desert Eagle: Gleaming brushed-chrome heavy pistol
      ctx.translate(-30, 10);
      // Heavy chrome slide
      const slideGrad = ctx.createLinearGradient(-56, -172, 24, -100);
      slideGrad.addColorStop(0, '#eef3f8');
      slideGrad.addColorStop(0.5, '#adb7c4');
      slideGrad.addColorStop(1, '#586270');
      ctx.fillStyle = slideGrad;
      ctx.beginPath();
      ctx.moveTo(-64, -174);
      ctx.lineTo(28, -130);
      ctx.lineTo(16, -94);
      ctx.lineTo(-74, -142);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#2c323b';
      ctx.lineWidth = 2;
      ctx.stroke();

      // Dark receiver under-rail & trigger guard
      ctx.fillStyle = '#232830';
      ctx.beginPath();
      ctx.moveTo(-68, -142);
      ctx.lineTo(14, -96);
      ctx.lineTo(40, -12);
      ctx.lineTo(-8, 2);
      ctx.lineTo(-32, -88);
      ctx.closePath();
      ctx.fill();

      // Twin tactical gloves gripping Deagle
      ctx.fillStyle = '#1b2638';
      ctx.beginPath();
      ctx.ellipse(-6, -42, 34, 42, -0.25, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#2b3b54';
      ctx.beginPath();
      ctx.ellipse(18, -30, 26, 36, -0.15, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  private renderAwpScope(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
  ): void {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const r = Math.min(w, h) * 0.43;

    ctx.save();
    // Subtle green-tinted lens glass vignette
    const lensGrad = ctx.createRadialGradient(cx, cy, r * 0.6, cx, cy, r);
    lensGrad.addColorStop(0, 'rgba(0, 0, 0, 0)');
    lensGrad.addColorStop(1, 'rgba(0, 12, 6, 0.42)');
    ctx.fillStyle = lensGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    // Matte black exterior mask
    ctx.fillStyle = '#050709';
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.arc(cx, cy, r, 0, Math.PI * 2, true);
    ctx.fill('evenodd');

    // Fine reticle crosshairs
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.92)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(cx - r, cy);
    ctx.lineTo(cx + r, cy);
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx, cy + r);
    ctx.stroke();

    // Thick outer sniper posts
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.moveTo(cx - r, cy);
    ctx.lineTo(cx - r * 0.48, cy);
    ctx.moveTo(cx + r * 0.48, cy);
    ctx.lineTo(cx + r, cy);
    ctx.moveTo(cx, cy + r * 0.48);
    ctx.lineTo(cx, cy + r);
    ctx.stroke();

    // Mil-dot range ticks
    ctx.lineWidth = 1.5;
    for (let i = 1; i <= 4; i++) {
      const off = i * (r * 0.11);
      ctx.beginPath();
      ctx.moveTo(cx - off, cy - 4);
      ctx.lineTo(cx - off, cy + 4);
      ctx.moveTo(cx + off, cy - 4);
      ctx.lineTo(cx + off, cy + 4);
      ctx.moveTo(cx - 4, cy - off);
      ctx.lineTo(cx + 4, cy - off);
      ctx.moveTo(cx - 4, cy + off);
      ctx.lineTo(cx + 4, cy + off);
      ctx.stroke();
    }

    // Center red dot
    ctx.fillStyle = '#ff2e2e';
    ctx.beginPath();
    ctx.arc(cx, cy, 2.2, 0, Math.PI * 2);
    ctx.fill();

    // Metallic scope ring rim
    ctx.strokeStyle = '#1e242c';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  private renderCrosshair(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
  ): void {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const bloomPx =
      6 + this.pMoveSpeedNorm * 6 + this.spreadBloom * 220 + this.recoilOffset * 90;
    const lineLen = 9;

    ctx.save();
    // Subtle dark outline for high contrast against bright desert/ice backgrounds
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.65)';
    ctx.lineWidth = 3.6;
    ctx.beginPath();
    ctx.moveTo(cx - bloomPx - lineLen, cy);
    ctx.lineTo(cx - bloomPx, cy);
    ctx.moveTo(cx + bloomPx, cy);
    ctx.lineTo(cx + bloomPx + lineLen, cy);
    ctx.moveTo(cx, cy - bloomPx - lineLen);
    ctx.lineTo(cx, cy - bloomPx);
    ctx.moveTo(cx, cy + bloomPx);
    ctx.lineTo(cx, cy + bloomPx + lineLen);
    ctx.stroke();

    // Classic CS 1.6 bright green crosshair
    ctx.strokeStyle = '#2eff64';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(cx - bloomPx - lineLen, cy);
    ctx.lineTo(cx - bloomPx, cy);
    ctx.moveTo(cx + bloomPx, cy);
    ctx.lineTo(cx + bloomPx + lineLen, cy);
    ctx.moveTo(cx, cy - bloomPx - lineLen);
    ctx.lineTo(cx, cy - bloomPx);
    ctx.moveTo(cx, cy + bloomPx);
    ctx.lineTo(cx, cy + bloomPx + lineLen);
    ctx.stroke();

    // Center dot
    ctx.fillStyle = '#2eff64';
    ctx.fillRect(cx - 1, cy - 1, 2, 2);
    ctx.restore();
  }

  private renderHitFeedback(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
  ): void {
    const cx = w * 0.5;
    const cy = h * 0.5;

    if (this.hitmarkerTimer > 0) {
      const alpha = Math.min(1, this.hitmarkerTimer * 5);
      const inner = this.hitmarkerHeadshot ? 5 : 4;
      const outer = this.hitmarkerHeadshot ? 14 : 10;
      ctx.save();
      ctx.strokeStyle = this.hitmarkerHeadshot
        ? `rgba(255, 208, 48, ${alpha})`
        : `rgba(255, 255, 255, ${alpha})`;
      ctx.lineWidth = this.hitmarkerHeadshot ? 2.6 : 2;
      ctx.beginPath();
      ctx.moveTo(cx - outer, cy - outer);
      ctx.lineTo(cx - inner, cy - inner);
      ctx.moveTo(cx + outer, cy - outer);
      ctx.lineTo(cx + inner, cy - inner);
      ctx.moveTo(cx - outer, cy + outer);
      ctx.lineTo(cx - inner, cy + inner);
      ctx.moveTo(cx + outer, cy + outer);
      ctx.lineTo(cx + inner, cy + inner);
      ctx.stroke();
      ctx.restore();
    }

    if (this.headshotBannerTimer > 0 && this.bannerText) {
      const alpha = clamp(this.headshotBannerTimer * 1.6, 0, 1);
      const lift = (1.25 - this.headshotBannerTimer) * 14;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = '900 18px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
      ctx.fillText(this.bannerText, cx + 1.5, cy - 46 - lift + 1.5);
      ctx.fillStyle = this.bannerColor;
      ctx.fillText(this.bannerText, cx, cy - 46 - lift);
      ctx.restore();
    }
  }

  private renderDamageFeedback(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
  ): void {
    if (this.damageFlash > 0.01) {
      const grad = ctx.createRadialGradient(
        w * 0.5,
        h * 0.5,
        Math.min(w, h) * 0.28,
        w * 0.5,
        h * 0.5,
        Math.max(w, h) * 0.65,
      );
      grad.addColorStop(0, 'rgba(220, 20, 20, 0)');
      grad.addColorStop(1, `rgba(210, 22, 22, ${this.damageFlash * 0.65})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    }

    // Directional attacker arcs around crosshair
    const cx = w * 0.5;
    const cy = h * 0.5;
    const arcR = Math.min(w, h) * 0.16;
    for (const ind of this.damageIndicators) {
      const worldAngle = Math.atan2(ind.fromY - this.py, ind.fromX - this.px);
      const rel = normalizeAngle(worldAngle - this.pAngle) - Math.PI / 2;
      ctx.save();
      ctx.strokeStyle = `rgba(255, 52, 42, ${ind.alpha * 0.85})`;
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(cx, cy, arcR, rel - 0.32, rel + 0.32);
      ctx.stroke();
      ctx.restore();
    }
  }

  private renderRadar(
    ctx: CanvasRenderingContext2D,
    w: number,
    _h: number,
  ): void {
    const compact = w < 560;
    const r = w < 440 ? 32 : compact ? 40 : 56;
    const cx = (w < 440 ? 10 : 14) + r;
    const cy = (w < 440 ? 10 : 14) + r;
    const range = 11.5; // world units visible in radar radius
    const scale = r / range;

    ctx.save();
    // Circular emerald radar background
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(7, 34, 18, 0.78)';
    ctx.fill();
    ctx.clip();

    // Radar concentric rings & crosshairs
    ctx.strokeStyle = 'rgba(66, 245, 132, 0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.45, 0, Math.PI * 2);
    ctx.arc(cx, cy, r * 0.8, 0, Math.PI * 2);
    ctx.moveTo(cx - r, cy);
    ctx.lineTo(cx + r, cy);
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx, cy + r);
    ctx.stroke();

    // Player FOV cone pointing UP on radar
    ctx.fillStyle = 'rgba(78, 255, 146, 0.14)';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, r * 0.92, -Math.PI / 2 - 0.56, -Math.PI / 2 + 0.56);
    ctx.closePath();
    ctx.fill();

    // Rotate world walls & dots into player-up radar space
    const rot = -this.pAngle - Math.PI / 2;
    const cosR = Math.cos(rot);
    const sinR = Math.sin(rot);

    // Draw nearby walls
    ctx.fillStyle = 'rgba(84, 214, 128, 0.32)';
    const minGX = Math.max(0, Math.floor(this.px - range));
    const maxGX = Math.min(this.map.width - 1, Math.ceil(this.px + range));
    const minGY = Math.max(0, Math.floor(this.py - range));
    const maxGY = Math.min(this.map.height - 1, Math.ceil(this.py + range));
    const cellPx = Math.max(3, scale * 0.95);

    for (let gy = minGY; gy <= maxGY; gy++) {
      for (let gx = minGX; gx <= maxGX; gx++) {
        if (this.map.grid[gy][gx] === 0) continue;
        const dx = gx + 0.5 - this.px;
        const dy = gy + 0.5 - this.py;
        const rx = (dx * cosR - dy * sinR) * scale;
        const ry = (dx * sinR + dy * cosR) * scale;
        if (rx * rx + ry * ry > (r + 4) * (r + 4)) continue;
        ctx.fillRect(cx + rx - cellPx * 0.5, cy + ry - cellPx * 0.5, cellPx, cellPx);
      }
    }

    // Draw teammates (blue) & spotted/nearby enemies (red) for both bots and real players
    const drawRadarDot = (
      x: number,
      y: number,
      team: Team,
      spotted: boolean,
      visible: boolean,
      isHuman: boolean,
    ): void => {
      const isEnemy = team !== this.playerTeam;
      if (isEnemy && !spotted && !visible) return;
      const dx = x - this.px;
      const dy = y - this.py;
      let rx = (dx * cosR - dy * sinR) * scale;
      let ry = (dx * sinR + dy * cosR) * scale;
      const d = Math.hypot(rx, ry);
      if (d > r - 4) {
        rx = (rx / d) * (r - 4);
        ry = (ry / d) * (r - 4);
      }
      ctx.fillStyle = isEnemy ? '#ff4040' : '#49c5ff';
      ctx.beginPath();
      ctx.arc(cx + rx, cy + ry, isHuman ? 4.0 : isEnemy ? 3.5 : 3.0, 0, Math.PI * 2);
      ctx.fill();
      if (isHuman) {
        ctx.strokeStyle = isEnemy ? '#ffd166' : '#35e07b';
        ctx.lineWidth = 1.3;
        ctx.stroke();
      }
    };

    for (const bot of this.bots) {
      if (!bot.alive) continue;
      drawRadarDot(bot.x, bot.y, bot.team, bot.spottedTimer > 0, bot.visibleToPlayer, false);
    }

    for (const peer of this.remoteHumans.values()) {
      if (!peer.alive) continue;
      drawRadarDot(peer.x, peer.y, peer.team, peer.spottedTimer > 0, peer.visibleToPlayer, true);
    }

    // Center player arrow
    ctx.fillStyle = '#b6ffce';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 5);
    ctx.lineTo(cx - 3.5, cy + 4);
    ctx.lineTo(cx + 3.5, cy + 4);
    ctx.closePath();
    ctx.fill();

    ctx.restore();

    // Outer phosphor ring & rotated North marker
    ctx.save();
    ctx.strokeStyle = 'rgba(72, 245, 138, 0.72)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();

    const northAngle = rot - Math.PI / 2;
    const nx = cx + Math.cos(northAngle) * (r - 8);
    const ny = cy + Math.sin(northAngle) * (r - 8);
    ctx.font = 'bold 9px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#9dffbe';
    ctx.fillText('N', nx, ny);
    ctx.restore();
  }

  private renderTopScoreBar(ctx: CanvasRenderingContext2D, w: number): void {
    const narrow = w < 520;
    const pillW = narrow ? Math.min(196, Math.max(152, w - 156)) : Math.min(270, w * 0.52);
    const pillH = narrow ? 34 : 38;
    const x = narrow ? Math.max(82, (w - pillW) * 0.5) : (w - pillW) * 0.5;
    const centerX = x + pillW * 0.5;
    const y = 10;

    ctx.save();
    ctx.fillStyle = 'rgba(8, 12, 18, 0.74)';
    ctx.strokeStyle = 'rgba(255, 178, 46, 0.45)';
    ctx.lineWidth = 1.2;
    this.roundRect(ctx, x, y, pillW, pillH, 7);
    ctx.fill();
    ctx.stroke();

    const mins = Math.floor(Math.max(0, this.timeRemaining) / 60);
    const secs = Math.floor(Math.max(0, this.timeRemaining) % 60);
    const timeStr = `${mins}:${secs.toString().padStart(2, '0')}`;

    const sideOffset = narrow ? 28 : 38;
    ctx.textBaseline = 'middle';
    ctx.font = narrow
      ? '800 13px ui-monospace, SFMono-Regular, Menlo, monospace'
      : '800 15px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'right';
    ctx.fillStyle = '#6ec6ff';
    ctx.fillText(`CT ${this.ctScore}`, centerX - sideOffset, y + (narrow ? 13 : 15));

    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffbe3d';
    ctx.fillText(timeStr, centerX, y + (narrow ? 13 : 15));

    ctx.textAlign = 'left';
    ctx.fillStyle = '#ff8b4a';
    ctx.fillText(`${this.tScore} T`, centerX + sideOffset, y + (narrow ? 13 : 15));

    ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(220, 230, 240, 0.78)';
    const liveHumans = this.net ? Math.max(1, this.net.getRoomHumanCount(this.room.id)) : 1;
    const subLine =
      liveHumans > 1
        ? `${this.map.mapName} · ${this.playerTeam} · LIVE x${liveHumans}`
        : `${this.map.mapName} · ${this.playerTeam} · FIRST TO ${TARGET_SCORE}`;
    ctx.fillText(subLine, centerX, y + (narrow ? 26 : 30));
    ctx.restore();
  }

  private renderKillFeed(ctx: CanvasRenderingContext2D, w: number): void {
    if (this.killFeed.length === 0) return;
    const compact = w < 560;
    ctx.save();
    ctx.font = compact
      ? '700 10px ui-monospace, SFMono-Regular, Menlo, monospace'
      : '700 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textBaseline = 'middle';

    const maxItems = compact ? 3 : 4;
    for (let i = 0; i < Math.min(maxItems, this.killFeed.length); i++) {
      const k = this.killFeed[i];
      const alpha = clamp(1 - Math.max(0, k.age - 5.5) / 2, 0.15, 1);
      const y = 16 + i * 22;
      const textW = ctx.measureText(k.text).width + 18;
      const x = w - textW - 12;

      ctx.globalAlpha = alpha;
      ctx.fillStyle = 'rgba(8, 12, 18, 0.72)';
      this.roundRect(ctx, x, y - 9, textW, 18, 4);
      ctx.fill();

      ctx.textAlign = 'right';
      const rightX = w - 20;
      const victimCol = k.victimTeam === 'CT' ? '#79c8ff' : '#ff9f5a';
      const killerCol = k.killerTeam === 'CT' ? '#79c8ff' : '#ff9f5a';

      ctx.fillStyle = victimCol;
      ctx.fillText(k.victim, rightX, y);
      const vW = ctx.measureText(k.victim).width;

      const midStr = k.headshot ? ` [${k.weapon} HS] ` : ` [${k.weapon}] `;
      ctx.fillStyle = k.headshot ? '#ffd84d' : '#d6dde8';
      ctx.fillText(midStr, rightX - vW, y);
      const mW = ctx.measureText(midStr).width;

      ctx.fillStyle = killerCol;
      ctx.fillText(k.killer, rightX - vW - mW, y);
    }
    ctx.restore();
  }

  private renderBottomCsHud(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
  ): void {
    const compact = w < 560;
    const pad = compact ? 10 : 16;
    const barH = compact ? 42 : 48;
    const y = h - barH - pad;

    ctx.save();
    // Bottom-left classic amber-gold HP / AP
    const leftW = w < 420 ? 138 : compact ? 168 : 210;
    ctx.fillStyle = 'rgba(8, 12, 16, 0.72)';
    ctx.strokeStyle = 'rgba(255, 174, 38, 0.35)';
    ctx.lineWidth = 1;
    this.roundRect(ctx, pad, y, leftW, barH, 6);
    ctx.fill();
    ctx.stroke();

    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const hpLow = this.pHp <= 30;
    ctx.fillStyle = hpLow ? '#ff4646' : '#ffaa1d';
    ctx.font = w < 420
      ? '900 17px ui-monospace, SFMono-Regular, Menlo, monospace'
      : compact
        ? '900 20px ui-monospace, SFMono-Regular, Menlo, monospace'
        : '900 24px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(`HP ${Math.max(0, Math.round(this.pHp))}`, pad + 10, y + barH * 0.54);

    ctx.fillStyle = '#ffaa1d';
    ctx.font = w < 420
      ? '800 14px ui-monospace, SFMono-Regular, Menlo, monospace'
      : compact
        ? '800 17px ui-monospace, SFMono-Regular, Menlo, monospace'
        : '800 20px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(
      `AP ${Math.max(0, Math.round(this.pArmor))}`,
      pad + (w < 420 ? 78 : compact ? 94 : 116),
      y + barH * 0.54,
    );

    // Bottom-right Weapon Slots & Amber Ammo Counter
    const weapon = this.getActiveWeapon();
    const ammo = this.ammoState[weapon.id];
    const rightW = w < 420 ? 152 : compact ? 176 : 246;
    const rx = w - rightW - pad;

    ctx.fillStyle = 'rgba(8, 12, 16, 0.72)';
    ctx.strokeStyle = 'rgba(255, 174, 38, 0.35)';
    this.roundRect(ctx, rx, y, rightW, barH, 6);
    ctx.fill();
    ctx.stroke();

    // Slot pips [1..4] above ammo box on desktop
    if (!compact) {
      const slotY = y - 22;
      const slotW = 58;
      for (let i = 0; i < WEAPONS.length; i++) {
        const ws = WEAPONS[i];
        const sx = w - pad - (WEAPONS.length - i) * (slotW + 4) + 4;
        const active = ws.slot === this.activeSlot;
        ctx.fillStyle = active
          ? 'rgba(255, 168, 28, 0.88)'
          : 'rgba(10, 14, 20, 0.68)';
        this.roundRect(ctx, sx, slotY, slotW, 18, 4);
        ctx.fill();
        ctx.font = '800 10px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.fillStyle = active ? '#11151b' : 'rgba(255, 198, 108, 0.82)';
        ctx.fillText(`${ws.slot} ${ws.shortName}`, sx + slotW * 0.5, slotY + 9.5);
      }
    }

    // Active weapon label + ammo
    ctx.textAlign = 'left';
    ctx.font = '800 12px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = '#ffd178';
    ctx.fillText(weapon.shortName, rx + 12, y + 15);

    if (weapon.id === 'awp') {
      ctx.font = '700 10px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = this.scoped ? '#5eff9c' : 'rgba(255, 209, 120, 0.72)';
      ctx.fillText(this.scoped ? 'SCOPED' : '[RMB] SCOPE', rx + 12, y + 32);
    } else {
      ctx.font = '700 10px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = 'rgba(210, 224, 240, 0.72)';
      ctx.fillText(`K:${this.pKills} D:${this.pDeaths}`, rx + 12, y + 32);
    }

    ctx.textAlign = 'right';
    if (this.reloadTimer > 0 && this.reloadTotal > 0) {
      const pct = clamp(1 - this.reloadTimer / this.reloadTotal, 0, 1);
      ctx.fillStyle = '#ffbe42';
      ctx.font = '800 13px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText('RELOADING', rx + rightW - 12, y + 17);
      const barW = compact ? 74 : 106;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
      ctx.fillRect(rx + rightW - 12 - barW, y + 29, barW, 6);
      ctx.fillStyle = '#ffaa1d';
      ctx.fillRect(rx + rightW - 12 - barW, y + 29, barW * pct, 6);
    } else {
      ctx.fillStyle = ammo.mag <= 5 ? '#ff5547' : '#ffaa1d';
      ctx.font = compact
        ? '900 20px ui-monospace, SFMono-Regular, Menlo, monospace'
        : '900 24px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText(
        `${ammo.mag} | ${ammo.reserve}`,
        rx + rightW - 12,
        y + barH * 0.54,
      );
    }
    ctx.restore();
  }

  private renderRespawnOverlay(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
  ): void {
    ctx.save();
    ctx.fillStyle = 'rgba(18, 6, 8, 0.45)';
    ctx.fillRect(0, 0, w, h);

    ctx.fillStyle = 'rgba(10, 14, 20, 0.84)';
    ctx.strokeStyle = 'rgba(255, 92, 72, 0.75)';
    ctx.lineWidth = 1.5;
    this.roundRect(ctx, w * 0.5 - 120, h * 0.5 - 32, 240, 64, 8);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 16px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = '#ff6a5b';
    ctx.fillText('ELIMINATED', w * 0.5, h * 0.5 - 10);

    ctx.font = '700 13px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = '#ffe09c';
    ctx.fillText(
      `RESPAWNING IN ${Math.max(0.1, this.pRespawnTimer).toFixed(1)}s`,
      w * 0.5,
      h * 0.5 + 14,
    );
    ctx.restore();
  }

  private roundRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
  ): void {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }
}
