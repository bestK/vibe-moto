import {
  BIKE_PALETTES,
  ITEMS,
  ITEM_BY_ID,
  WAND_COLLAPSE_DURATION,
  WAND_SLOW_DURATION,
  WAND_STACK_THRESHOLD,
  WAND_STACK_WINDOW,
  isWeaponType,
  type CombatHitEvent,
  type EmoteId,
  type ItemNetEvent,
  type ItemType,
  type OnFootStance,
  type RiderRenderState,
  type VoxelNetEvent,
  type WandHitResult,
  type WeaponType,
} from '../game/types';
import {
  ROAD_HALF_WIDTH,
  dsForMeters,
  roadTangentLength,
  signedTrackDelta,
  wrapTrackS,
} from '../game/RoadMath';
import {
  PeerClockEstimator,
  SnapshotBuffer,
  evalClampedHermite,
  evalClampedHermiteTrack,
  evalDampedExtrap,
  type HermiteEvalResult,
  type SnapshotQueryResult,
} from './SyncInterpolator';
import { AVATAR_COUNT, isValidCustomAvatarDataUrl } from '../game/PixelAvatars';
import { sanitizeCustomSkin, type CustomAvatarSkin } from '../game/CustomAvatarSystem';
import { ABILITY_BY_ID } from '../vfx/abilities/AbilitySpecs';
import type { AbilityId, RelicEnemySyncTuple, RelicNetEvent, SkillNetEvent } from '../vfx/types';
import {
  WEATHER_MANUAL_HOLD_MS,
  isValidWeatherId,
  type WeatherId,
} from '../game/WeatherSystem';
import { resolveRealtimeWsUrl } from './ServerClient';
import { packRiderGear, unpackRiderGear } from './RiderGear';

export type ConnectionStatus = 'connecting' | 'online' | 'offline';

export interface WeatherNetEvent {
  t: 'weather_sync';
  from: string;
  fromName: string;
  weather: WeatherId;
  durationMs: number;
  ts: number;
}

export interface PackSpawnTarget {
  targetId: string;
  targetName: string;
  s: number;
  x: number;
  speed: number;
}

export interface RoomJoinResult {
  ok: boolean;
  error?: 'password_required' | 'wrong_password' | 'invalid_room';
  room: string;
  locked: boolean;
  created?: boolean;
}

export interface RoomInfoSnapshot {
  room: string;
  title: string;
  locked: boolean;
  isHost: boolean;
}

export interface LobbyRoomSummary {
  slug: string;
  title: string;
  count: number;
  locked: boolean;
  hostId: string;
  isCurrent: boolean;
}

export interface MqttCallbacks {
  onStatus(status: ConnectionStatus): void;
  onInitialPackSpawn(target: PackSpawnTarget): void;
  onIncomingHit(ev: CombatHitEvent): void;
  onPeerEvent?(msg: string): void;
  onItemEvent?(ev: ItemNetEvent): void;
  onSkillEvent?(ev: SkillNetEvent): void;
  onRelicEvent?(ev: RelicNetEvent): void;
  onVoxelEvent?(ev: VoxelNetEvent): void;
  onWeatherEvent?(ev: WeatherNetEvent): void;
  onRemoteCustomAvatar?(peerId: string, dataUrl: string | null): void;
  onRemoteCustomSkin?(peerId: string, skin: CustomAvatarSkin | null): void;
  onRoomPasswordRequired?(
    roomSlug: string,
    reason?: 'password_required' | 'wrong_password'
  ): void;
  onRoomInfoChange?(info: RoomInfoSnapshot): void;
  onLobbyRoomsChange?(rooms: LobbyRoomSummary[]): void;
}

// Binary frame opcodes aligned with server/internal/realtime/world.go
const BIN_OP_CLIENT_STATE = 0x01;
const BIN_OP_SERVER_BATCH = 0x02;
const STATE_PACKET_MIN_BYTES = 32;
const STATE_PACKET_BYTES = 34;

// High-frequency sync & edge-trigger pacing (30Hz active, 16ms edge/stop triggers, 100x idle backoff)
const ACTIVE_PUBLISH_MS = 33;
const IDLE_PUBLISH_MS = 32_000;
const EDGE_PUBLISH_MIN_MS = 16;
const OW_ACTIVE_PUBLISH_MS = 33;
const OW_IDLE_PUBLISH_MS = 60_000;
const OW_EDGE_PUBLISH_MS = 16;
const IDLE_WAKEUP_RESET_MS = 1_500;

// Snapshot interpolation, damped extrapolation & parked-bike anchor tuning
const OW_SNAP_DIST = 28.0;
const STOP_LEAD_SPEED = 0.25;
const MAX_EXTRAP_HIGHWAY_SEC = 0.13;
const MAX_EXTRAP_HIGHWAY_X_SEC = 0.09;
const MAX_EXTRAP_OW_BIKE_SEC = 0.09;
const MAX_EXTRAP_OW_FOOT_SEC = 0.08;
const EXTRAP_DECAY_HIGHWAY_S = 5.2;
const EXTRAP_DECAY_HIGHWAY_X = 8.0;
const EXTRAP_DECAY_OW_BIKE = 7.0;
const EXTRAP_DECAY_OW_FOOT = 9.0;
const ERROR_DECAY_RATE = 18.0;
const MAX_BLEND_ERR_HIGHWAY = 10.0;
const MAX_BLEND_ERR_OW = 8.0;
const PARKED_BIKE_LOCK_EPS = 0.06;
const MAX_LEAD_S_SEC = 0.14;
const MAX_LEAD_X_SEC = 0.1;
const TELEPORT_SNAP_S = 28.0;
const SPAWN_BEHIND_METERS = 5.0;
const SPAWN_LATERAL_SHIFT = 2.3;
const SPAWN_X_LIMIT = ROAD_HALF_WIDTH - 1.4;
const SPAWN_MIN_SPEED = 14.0;
const WHEEL_RADIUS = 0.35;

// Connection, keepalive, reconnect & queue budgets
const PING_INTERVAL_MS = 8_000;
const RESPONSE_TIMEOUT_MS = 12_000;
const WATCHDOG_INTERVAL_MS = 2_000;
const CONNECT_TIMEOUT_MS = 8_000;
const CONNECT_WAIT_TIMEOUT_MS = 6_000;
const JOIN_REQUEST_TIMEOUT_MS = 6_000;
const RECONNECT_BASE_MS = 750;
const RECONNECT_MAX_MS = 12_000;
const MAX_WS_BUFFERED_BYTES = 65_536;
const MAX_CACHED_CUSTOM_AVATARS = 64;
const MAX_RELIABLE_QUEUE = 64;
const RELIABLE_QUEUE_TTL_MS = 10_000;
const PEER_SAFETY_TIMEOUT_MS = 15_000;
const FALLBACK_SPAWN_WAIT_MS = 350;

const textDecoder = new TextDecoder();

interface RemoteLobbyRoom {
  slug: string;
  title: string;
  count: number;
  locked: boolean;
  hostId: string;
}

interface PeerProfile {
  name: string;
  colorIdx: number;
  avatarIdx: number;
  kos: number;
  updatedAt: number;
}

interface StateSnapshot {
  s: number;
  x: number;
  y: number;
  speed: number;
  vx: number;
  lean: number;
  hp: number;
  weapon: WeaponType;
  attackSide: 0 | 1 | 2;
  attackPhase: number;
  nitroActive: boolean;
  wheelie: boolean;
  crashed: boolean;
  braking: boolean;
  wheelieCharge: number;
  heldItem: ItemType | null;
  magnetActive: boolean;
  turboShield: boolean;
  spinOut: boolean;
  seq: number;
  sentTs: number;
  sampleMs: number;
  arrivalMs: number;
}

interface OpenWorldPose {
  freeRoam: boolean;
  onFoot: boolean;
  wx?: number;
  wy?: number;
  ws?: number;
  hd?: number;
  bvx?: number;
  bvy?: number;
  bvs?: number;
  fx?: number;
  fy?: number;
  fs?: number;
  fyaw?: number;
  fvx?: number;
  fvy?: number;
  fvs?: number;
  fg?: boolean;
  wp?: number;
  fb?: number;
  sw?: number;
  fanSwing?: boolean;
  stance?: OnFootStance;
  sliding?: boolean;
  rolling?: boolean;
  emote?: EmoteId | null;
  emoteSeq?: number;
  wslow?: number;
  wcol?: number;
  wstk?: number;
  sentTs?: number;
  sampleMs: number;
  arrivalMs: number;
}

interface ParkedBikeAnchor {
  wx: number;
  wy: number;
  ws: number;
  hd: number;
}

interface RemotePeer {
  id: string;
  hasLiveState: boolean;
  customAvatar: string | null;
  stateClock: PeerClockEstimator;
  stateBuf: SnapshotBuffer<StateSnapshot>;
  currSnap: StateSnapshot;
  owClock: PeerClockEstimator;
  owBuf: SnapshotBuffer<OpenWorldPose>;
  owTarget: OpenWorldPose | null;
  parkedBike: ParkedBikeAnchor | null;
  // Seamless error-decay offsets when transitioning out of brief packet-gap extrapolation
  errS: number;
  errX: number;
  errY: number;
  wasExtrapState: boolean;
  errBikeWx: number;
  errBikeWy: number;
  errBikeWs: number;
  wasExtrapBike: boolean;
  errFootWx: number;
  errFootWy: number;
  errFootWs: number;
  wasExtrapFoot: boolean;
  lastSeq: number;
  lastStateAt: number;
  wandSlowTimer: number;
  wandCollapseTimer: number;
  wandCollapseElapsed: number;
  wandHitStacks: number;
  wandStackDecayTimer: number;
  stance: OnFootStance;
  sliding: boolean;
  rolling: boolean;
  emote: EmoteId | null;
  emoteSeq: number;
  render: RiderRenderState;
}

interface PendingJoinRequest {
  reqId: string;
  room: string;
  password: string;
  title: string;
  timer: ReturnType<typeof setTimeout>;
  resolve: (result: RoomJoinResult) => void;
}

interface QueuedReliableMsg {
  room: string;
  json: string;
  queuedAtMs: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function normalizeAngle(a: number): number {
  const twoPi = Math.PI * 2;
  let r = (a + Math.PI) % twoPi;
  if (r < 0) r += twoPi;
  return r - Math.PI;
}

function angleDiff(target: number, cur: number): number {
  return normalizeAngle(target - cur);
}

function lerpAngle(cur: number, target: number, alpha: number): number {
  return normalizeAngle(cur + angleDiff(target, cur) * alpha);
}

function normalizeAvatar(idx: number): number {
  const n = Math.trunc(idx);
  return ((n % AVATAR_COUNT) + AVATAR_COUNT) % AVATAR_COUNT;
}

function monotonicNow(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function decodeBase64ToBytes(b64: string): Uint8Array | null {
  if (!b64 || typeof b64 !== 'string') return null;
  try {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i) & 0xff;
    }
    return out;
  } catch {
    return null;
  }
}

function copySnapshot(dst: StateSnapshot, src: StateSnapshot): void {
  dst.s = src.s;
  dst.x = src.x;
  dst.y = src.y;
  dst.speed = src.speed;
  dst.vx = src.vx;
  dst.lean = src.lean;
  dst.hp = src.hp;
  dst.weapon = src.weapon;
  dst.attackSide = src.attackSide;
  dst.attackPhase = src.attackPhase;
  dst.nitroActive = src.nitroActive;
  dst.wheelie = src.wheelie;
  dst.crashed = src.crashed;
  dst.braking = src.braking;
  dst.wheelieCharge = src.wheelieCharge;
  dst.heldItem = src.heldItem;
  dst.magnetActive = src.magnetActive;
  dst.turboShield = src.turboShield;
  dst.spinOut = src.spinOut;
  dst.seq = src.seq;
  dst.sentTs = src.sentTs;
  dst.sampleMs = src.sampleMs;
  dst.arrivalMs = src.arrivalMs;
}

function createEmptySnapshot(): StateSnapshot {
  return {
    s: 0,
    x: 0,
    y: 0,
    speed: 0,
    vx: 0,
    lean: 0,
    hp: 100,
    weapon: 0,
    attackSide: 0,
    attackPhase: 0,
    nitroActive: false,
    wheelie: false,
    crashed: false,
    braking: false,
    wheelieCharge: 0,
    heldItem: null,
    magnetActive: false,
    turboShield: false,
    spinOut: false,
    seq: 0,
    sentTs: 0,
    sampleMs: 0,
    arrivalMs: 0,
  };
}

function sanitizeRoom(raw: string | null | undefined): string {
  if (!raw) return '';
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/_{2,}/g, '_')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, 20)
    .replace(/[-_]+$/g, '');
  if (!cleaned || cleaned === 'meta') return '';
  return cleaned;
}

function readRoomFromLocation(): string {
  if (typeof window === 'undefined' || !window.location?.search) return 'global';
  try {
    const params = new URLSearchParams(window.location.search);
    return sanitizeRoom(params.get('room')) || 'global';
  } catch {
    return 'global';
  }
}

function readPasswordFromLocation(): string {
  if (typeof window === 'undefined' || !window.location?.search) return '';
  try {
    const params = new URLSearchParams(window.location.search);
    return (params.get('pwd') ?? params.get('password') ?? '').trim();
  } catch {
    return '';
  }
}

function sanitizeName(raw: string, fallback: string): string {
  const cleaned = raw.trim().replace(/\s+/g, ' ').slice(0, 14);
  return cleaned.length > 0 ? cleaned : fallback;
}

function sanitizeRoomTitle(raw: string, fallback: string): string {
  const cleaned = raw.trim().replace(/\s+/g, ' ').slice(0, 20);
  return cleaned.length > 0 ? cleaned : fallback;
}

function generateClientId(): string {
  const chars = '0123456789abcdefghijklmnopqrstuvwxyz';
  let suffix = '';
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(10);
    crypto.getRandomValues(bytes);
    for (let i = 0; i < bytes.length; i++) {
      suffix += chars[bytes[i] % chars.length];
    }
  } else {
    for (let i = 0; i < 10; i++) {
      suffix += chars[Math.floor(Math.random() * chars.length)];
    }
  }
  return `vm_${suffix}`;
}

function hashString(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

function fallbackPeerName(peerId: string): string {
  const tail = peerId.replace(/[^a-zA-Z0-9]/g, '').slice(-4).toUpperCase() || '0000';
  return `RIDER_${tail}`;
}

function isValidItemType(val: unknown): val is ItemType {
  return typeof val === 'string' && Object.prototype.hasOwnProperty.call(ITEM_BY_ID, val);
}

function isValidAbilityId(val: unknown): val is AbilityId {
  return typeof val === 'string' && Object.prototype.hasOwnProperty.call(ABILITY_BY_ID, val);
}

const VALID_EMOTE_IDS: ReadonlySet<EmoteId> = new Set<EmoteId>([
  'dance',
  'fold_arms',
  'phone',
  'sit',
  'yes',
  'no',
  'roll',
  'zombie',
]);

function isValidEmoteId(val: unknown): val is EmoteId {
  return typeof val === 'string' && VALID_EMOTE_IDS.has(val as EmoteId);
}

function parseWireStance(val: unknown): OnFootStance {
  if (val === 1) return 'crouch';
  if (val === 2) return 'prone';
  return 'stand';
}

function parseWireEmoteSeq(val: unknown): number {
  if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) return 0;
  return Math.min(Math.trunc(val), 0x7fffffff);
}

function packCustomSkin(skin: CustomAvatarSkin): string[] {
  return [
    skin.head,
    skin.face,
    skin.hair,
    skin.jacket,
    skin.stripe,
    skin.pants,
    skin.boots,
    skin.bikePrimary,
    skin.bikeAccent,
    skin.visor,
    skin.accessory,
  ];
}

function unpackCustomSkin(raw: unknown): CustomAvatarSkin | null {
  if (!raw) return null;
  if (Array.isArray(raw) && raw.length >= 11) {
    return sanitizeCustomSkin({
      head: raw[0],
      face: raw[1],
      hair: raw[2],
      jacket: raw[3],
      stripe: raw[4],
      pants: raw[5],
      boots: raw[6],
      bikePrimary: raw[7],
      bikeAccent: raw[8],
      visor: raw[9],
      accessory: raw[10],
    });
  }
  return sanitizeCustomSkin(raw);
}

function customSkinSignature(skin: CustomAvatarSkin | null): string {
  return skin ? packCustomSkin(skin).join('|') : '';
}

function normalizeJoinError(
  raw: unknown
): 'password_required' | 'wrong_password' | 'invalid_room' {
  if (raw === 'password_required' || raw === 'wrong_password' || raw === 'invalid_room') {
    return raw;
  }
  return 'invalid_room';
}

export class MqttSync {
  readonly clientId: string;

  private _displayRoom: string;
  private _roomTitle: string;
  private _roomHostId = '';
  private _isRoomHost = false;
  private _isRoomLocked = false;
  private _roomPassword = '';

  private readonly callbacks: MqttCallbacks;

  // Pre-allocated zero-GC binary frame: [0x01][34B rider state]
  private readonly stateFrameBuf = new Uint8Array(1 + STATE_PACKET_BYTES);
  private readonly statePayloadView: DataView;
  private readonly lastSentStatePayload = new Uint8Array(STATE_PACKET_BYTES);
  private hasSentState = false;
  private hasSentOw = false;

  private ws: WebSocket | null = null;
  private wsReady = false;
  private activeInRoom = false;
  private awaitingPassword = false;
  private status: ConnectionStatus = 'offline';
  private disposed = false;
  private unloading = false;
  private connectStarted = false;

  private lobbyBrowsing = false;
  private reconnectAttempt = 0;
  private joinReqSeq = 0;
  private pendingJoin: PendingJoinRequest | null = null;
  private pendingConnectJoin: {
    room: string;
    password: string;
    title: string;
    resolve: (res: RoomJoinResult) => void;
    timer: ReturnType<typeof setTimeout>;
  } | null = null;

  private connectWaiters: Array<() => void> = [];
  private readonly reliableQueue: QueuedReliableMsg[] = [];

  // RTT & server clock offset tracking
  private _rttMs: number | undefined = undefined;
  private _serverClockOffsetMs = 0;
  private hasClockSync = false;
  private lastRxMs = 0;
  private awaitingPongSinceMs = 0;

  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  private name: string;
  private colorIdx: number;
  private avatarIdx: number;
  private customAvatar: string | null;
  private customSkin: CustomAvatarSkin | null = null;
  private customSkinSig = '';
  private lastPublishedKos = 0;

  private seq = 0;
  private lastStatePublishMs = -Infinity;
  private lastOwPublishMs = -Infinity;
  private prevLocalAttackSide: 0 | 1 | 2 = 0;
  private prevLocalCrashed = false;
  private prevLocalNitro = false;
  private prevLocalWheelie = false;
  private prevLocalWeapon: WeaponType = 0;
  private prevLocalMoving = false;
  private prevLocalOwActive = false;
  private prevLocalOnFoot = false;
  private prevLocalOwBikeMoving = false;
  private prevLocalOwFootMoving = false;
  private prevLocalFootGrounded = true;
  private prevLocalOwWx = Number.NaN;
  private prevLocalOwWy = Number.NaN;
  private prevLocalOwWs = Number.NaN;
  private prevLocalOwHd = Number.NaN;
  private prevLocalFootWx = Number.NaN;
  private prevLocalFootWy = Number.NaN;
  private prevLocalFootWs = Number.NaN;
  private prevLocalFootYaw = Number.NaN;
  private prevLocalFootBlock = -1;
  private prevLocalFootSwing = 0;
  private prevLocalFootFanSwing = false;
  private prevLocalStance: OnFootStance = 'stand';
  private prevLocalSliding = false;
  private prevLocalRolling = false;
  private prevLocalEmote: EmoteId | null = null;
  private prevLocalEmoteSeq = 0;
  private prevLocalWandSlow = false;
  private prevLocalWandCollapse = false;
  private prevLocalWandStacks = 0;

  // Reusable zero-GC scratch objects for snapshot interpolation
  private readonly _hermOut: HermiteEvalResult = { pos: 0, vel: 0 };
  private readonly _stateQuery: SnapshotQueryResult<StateSnapshot> = {
    mode: 'hold',
    prev: createEmptySnapshot(),
    next: createEmptySnapshot(),
    u: 0,
    dtSec: 0,
    extrapSec: 0,
  };
  private readonly _owQuery: SnapshotQueryResult<OpenWorldPose> = {
    mode: 'hold',
    prev: { freeRoam: false, onFoot: false, sampleMs: 0, arrivalMs: 0 },
    next: { freeRoam: false, onFoot: false, sampleMs: 0, arrivalMs: 0 },
    u: 0,
    dtSec: 0,
    extrapSec: 0,
  };

  // Instant 0ms spawn after welcome/join_res (with brief fallback if peers exist without state yet)
  private initialSpawnDone = false;
  private fallbackSpawnDeadlineMs: number | null = null;

  private readonly roomMemberIds = new Set<string>();
  private readonly announcedPeers = new Set<string>();
  private readonly profiles = new Map<string, PeerProfile>();
  private readonly openWorldPoses = new Map<string, OpenWorldPose>();
  private readonly customAvatars = new Map<string, string>();
  private readonly customSkins = new Map<string, CustomAvatarSkin>();
  private readonly customSkinSigs = new Map<string, string>();
  private readonly peers = new Map<string, RemotePeer>();
  private readonly lobbyRooms = new Map<string, RemoteLobbyRoom>();
  private readonly remoteList: RiderRenderState[] = [];

  private readonly handleUnload = (): void => {
    this.unloading = true;
    this.closeSocketClean('bye');
  };

  private readonly handlePageShow = (ev: PageTransitionEvent): void => {
    if (ev.persisted && !this.disposed && this.connectStarted) {
      this.unloading = false;
      if (!this.ws) {
        this.openSocket();
      }
    }
  };

  constructor(
    initialName: string,
    colorIdx: number,
    initialAvatar: number,
    callbacks: MqttCallbacks,
    initialCustomAvatar: string | null = null
  ) {
    this.clientId = generateClientId();
    const initialSlug = readRoomFromLocation();
    this._displayRoom = initialSlug;
    this._roomTitle = initialSlug;
    this._roomPassword = initialSlug !== 'global' ? readPasswordFromLocation() : '';
    this.callbacks = callbacks;

    this.name = sanitizeName(initialName, fallbackPeerName(this.clientId));
    this.colorIdx = Math.abs(Math.trunc(colorIdx)) % BIKE_PALETTES.length;
    this.avatarIdx = Number.isFinite(initialAvatar)
      ? normalizeAvatar(initialAvatar)
      : this.colorIdx % AVATAR_COUNT;
    this.customAvatar =
      initialCustomAvatar && isValidCustomAvatarDataUrl(initialCustomAvatar)
        ? initialCustomAvatar
        : null;

    this.stateFrameBuf[0] = BIN_OP_CLIENT_STATE;
    this.statePayloadView = new DataView(this.stateFrameBuf.buffer, 1, STATE_PACKET_BYTES);
  }

  get room(): string {
    return this._displayRoom;
  }

  get displayRoom(): string {
    return this._displayRoom;
  }

  get isRoomLocked(): boolean {
    return this._isRoomLocked && this._displayRoom !== 'global';
  }

  get roomPassword(): string {
    return this._roomPassword;
  }

  get roomTitle(): string {
    return this._displayRoom === 'global' ? 'global' : this._roomTitle || this._displayRoom;
  }

  get isRoomHost(): boolean {
    return (
      this._displayRoom !== 'global' &&
      this.activeInRoom &&
      (this._isRoomHost || this._roomHostId === this.clientId)
    );
  }

  get rttMs(): number | undefined {
    return this._rttMs !== undefined ? Math.round(this._rttMs) : undefined;
  }

  get serverClockOffsetMs(): number {
    return Math.round(this._serverClockOffsetMs);
  }

  getRoomInfo(): RoomInfoSnapshot {
    return {
      room: this._displayRoom,
      title: this.roomTitle,
      locked: this.isRoomLocked,
      isHost: this.isRoomHost,
    };
  }

  setRoomTitle(rawTitle: string): boolean {
    if (this.disposed || !this.isRoomHost || this._displayRoom === 'global') {
      return false;
    }
    const nextTitle = sanitizeRoomTitle(rawTitle, this._displayRoom);
    if (nextTitle === this._roomTitle) {
      return true;
    }
    this._roomTitle = nextTitle;
    this.sendJson({ t: 'set_title', title: nextTitle });
    this.emitRoomInfo();
    if (this.lobbyBrowsing) {
      this.emitLobbyRooms();
    }
    return true;
  }

  setLobbyBrowsing(active: boolean): void {
    if (this.disposed) return;
    this.lobbyBrowsing = active;
    if (active) {
      this.emitLobbyRooms();
      if (this.isSocketOpen()) {
        this.sendJson({ t: 'lobby_req' });
      }
    }
  }

  refreshLobbyRooms(): void {
    if (this.disposed) return;
    if (this.isSocketOpen()) {
      this.sendJson({ t: 'lobby_req' });
    }
    this.emitLobbyRooms();
  }

  getLobbyRooms(): LobbyRoomSummary[] {
    const bySlug = new Map<string, LobbyRoomSummary>();

    for (const [slug, entry] of this.lobbyRooms) {
      if (entry.count <= 0) continue;
      bySlug.set(slug, {
        slug: entry.slug,
        title: entry.slug === 'global' ? 'global' : entry.title || entry.slug,
        count: entry.count,
        locked: entry.slug !== 'global' && entry.locked,
        hostId: entry.hostId,
        isCurrent: false,
      });
    }

    if (this.activeInRoom) {
      const slug = this._displayRoom;
      bySlug.set(slug, {
        slug,
        title: this.roomTitle,
        count: this.getOnlineCount(),
        locked: this.isRoomLocked,
        hostId: this._roomHostId || (this._isRoomHost ? this.clientId : ''),
        isCurrent: true,
      });
    }

    const list = Array.from(bySlug.values());
    list.sort((a, b) => {
      if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1;
      if (a.slug === 'global') return -1;
      if (b.slug === 'global') return 1;
      if (b.count !== a.count) return b.count - a.count;
      return a.slug.localeCompare(b.slug);
    });
    return list;
  }

  connect(): void {
    if (this.disposed || this.connectStarted) return;
    this.connectStarted = true;
    this.unloading = false;

    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', this.handleUnload);
      window.addEventListener('beforeunload', this.handleUnload);
      window.addEventListener('pageshow', this.handlePageShow);
    }

    this.openSocket();
  }

  async joinRoom(rawRoom: string, password = '', initialTitle = ''): Promise<RoomJoinResult> {
    if (this.disposed) {
      return { ok: false, error: 'invalid_room', room: '', locked: false };
    }

    const slug = sanitizeRoom(rawRoom);
    if (!slug) {
      return { ok: false, error: 'invalid_room', room: '', locked: false };
    }

    const pwd = slug === 'global' ? '' : password.trim();
    const cleanTitle = slug === 'global' ? 'global' : sanitizeRoomTitle(initialTitle, slug);

    if (!this.connectStarted) {
      this.connect();
    }

    // Cancel any previous in-flight join request
    this.cancelPendingJoin({ ok: false, error: 'invalid_room', room: slug, locked: false });

    // If the socket was closed while awaiting password (or currently disconnected),
    // reopen directly with the target room/password so handshake succeeds in one RTT.
    if (!this.isSocketOpen() && (this.awaitingPassword || !this.ws)) {
      this._displayRoom = slug;
      this._roomTitle = cleanTitle;
      this._roomPassword = pwd;
      this.awaitingPassword = false;
      this.reconnectAttempt = 0;

      return new Promise<RoomJoinResult>((resolve) => {
        const timer = setTimeout(() => {
          if (this.pendingConnectJoin?.resolve === resolve) {
            this.pendingConnectJoin = null;
            resolve({ ok: false, error: 'invalid_room', room: slug, locked: false });
          }
        }, JOIN_REQUEST_TIMEOUT_MS);

        this.pendingConnectJoin = {
          room: slug,
          password: pwd,
          title: cleanTitle,
          resolve,
          timer,
        };
        this.openSocket();
      });
    }

    const socketReady = await this.waitForSocketOpen(CONNECT_WAIT_TIMEOUT_MS);
    if (this.disposed || !socketReady) {
      return { ok: false, error: 'invalid_room', room: slug, locked: false };
    }

    const reqId = `jr_${++this.joinReqSeq}`;
    return new Promise<RoomJoinResult>((resolve) => {
      const timer = setTimeout(() => {
        if (this.pendingJoin?.reqId === reqId) {
          this.pendingJoin = null;
          resolve({ ok: false, error: 'invalid_room', room: slug, locked: false });
        }
      }, JOIN_REQUEST_TIMEOUT_MS);

      this.pendingJoin = {
        reqId,
        room: slug,
        password: pwd,
        title: cleanTitle,
        timer,
        resolve,
      };

      const msg: Record<string, unknown> = {
        t: 'join_room',
        reqId,
        room: slug,
      };
      if (pwd) msg.pwd = pwd;
      if (slug !== 'global' && cleanTitle) msg.title = cleanTitle;
      this.sendJson(msg);
    });
  }

  setName(name: string): void {
    const cleaned = sanitizeName(name, this.name);
    if (cleaned === this.name) return;
    this.name = cleaned;
    this.publishProfile();
  }

  setColor(colorIdx: number): void {
    const normalized = Math.abs(Math.trunc(colorIdx)) % BIKE_PALETTES.length;
    if (normalized === this.colorIdx) return;
    this.colorIdx = normalized;
    this.publishProfile();
  }

  setAvatar(avatarIdx: number): void {
    if (!Number.isFinite(avatarIdx)) return;
    const normalized = normalizeAvatar(avatarIdx);
    if (normalized === this.avatarIdx) return;
    this.avatarIdx = normalized;
    this.publishProfile();
  }

  setCustomAvatar(dataUrl: string | null): void {
    const next = dataUrl && isValidCustomAvatarDataUrl(dataUrl) ? dataUrl : null;
    if (next === this.customAvatar) return;
    this.customAvatar = next;
    this.publishCustomAvatar();
  }

  setCustomSkin(skin: CustomAvatarSkin | null): void {
    const next = skin ? sanitizeCustomSkin(skin) : null;
    const nextSig = customSkinSignature(next);
    if (nextSig === this.customSkinSig) return;
    this.customSkin = next;
    this.customSkinSig = nextSig;
    this.publishCustomSkin();
  }

  tick(local: RiderRenderState, nowMs: number, dt: number): void {
    if (this.disposed) return;
    this.publishLocal(local, nowMs);
    this.stepRemote(nowMs, dt);
  }

  /**
   * Publishes local player highway & open-world / on-foot pose at 30Hz (16ms on state/stop edges).
   * Call immediately after local physics simulation to eliminate 1-frame outbound latency.
   */
  publishLocal(local: RiderRenderState, nowMs: number): void {
    if (this.disposed) return;
    const clockMs = this.resolveClockMs(nowMs);

    if (!this.isRoomActive()) return;

    const kos = Math.max(0, Math.trunc(local.kos));
    if (kos !== this.lastPublishedKos) {
      this.lastPublishedKos = kos;
      this.publishProfile();
    }

    const isWheelie = local.wheelie > 0.15;
    const isMoving = Math.abs(local.speed) > 0.35 || Math.abs(local.vx) > 0.12;
    const stopEdge = !isMoving && this.prevLocalMoving;
    const isActive =
      isMoving ||
      local.attackSide !== 0 ||
      local.y > 0.04 ||
      local.nitroActive ||
      local.crashed ||
      local.wheelieCharge > 0.05 ||
      local.spinOutTimer > 0 ||
      local.turboShieldTimer > 0 ||
      local.magnetTimer > 0;

    const edgeTriggered =
      stopEdge ||
      (local.attackSide !== 0 && local.attackSide !== this.prevLocalAttackSide) ||
      local.crashed !== this.prevLocalCrashed ||
      local.nitroActive !== this.prevLocalNitro ||
      isWheelie !== this.prevLocalWheelie ||
      local.weapon !== this.prevLocalWeapon;

    const stateChanged = this.packAndCheckBinaryStateChanged(local);
    const minInterval =
      !this.hasSentState || edgeTriggered
        ? EDGE_PUBLISH_MIN_MS
        : isActive || stateChanged
          ? ACTIVE_PUBLISH_MS
          : IDLE_PUBLISH_MS;
    if (clockMs - this.lastStatePublishMs >= minInterval) {
      if (this.flushPreparedBinaryState()) {
        this.lastStatePublishMs = clockMs;
        this.prevLocalAttackSide = local.attackSide;
        this.prevLocalCrashed = local.crashed;
        this.prevLocalNitro = local.nitroActive;
        this.prevLocalWheelie = isWheelie;
        this.prevLocalWeapon = local.weapon;
        this.prevLocalMoving = isMoving;
      }
    }

    // Open-world & On-Foot pose sync (30Hz moving / 16ms transitions, jumps & stop-edges)
    const owFreeRoam = Boolean(local.freeRoam);
    const owOnFoot = Boolean(local.onFoot);
    const owActive = owFreeRoam || owOnFoot;
    if (owActive) {
      const wx = local.worldX;
      const wy = local.worldY;
      const ws = local.worldS;
      const hd = local.heading ?? 0;
      const fx = local.footWx;
      const fy = local.footWy;
      const fs = local.footWs;
      const fyaw = local.footYaw ?? 0;
      const fb = local.footBlock ?? 3;
      const sw = local.footSwing ?? 0;
      const fanSwing = owOnFoot && Boolean(local.footFanSwing);
      const fGrounded = local.footGrounded ?? true;

      const modeChanged = !this.prevLocalOwActive || owOnFoot !== this.prevLocalOnFoot;
      const swingEdge =
        (sw > 0.12 && this.prevLocalFootSwing <= 0.12) || fanSwing !== this.prevLocalFootFanSwing;
      const blockChanged = owOnFoot && fb !== this.prevLocalFootBlock;
      const groundChanged = owOnFoot && fGrounded !== this.prevLocalFootGrounded;
      const wandSlowActive = (local.wandSlow ?? 0) > 0.01;
      const wandColActive = (local.wandCollapse ?? 0) > 0.01;
      const wandStacks = local.wandHitStacks ?? 0;
      const wandChanged =
        wandSlowActive !== this.prevLocalWandSlow ||
        wandColActive !== this.prevLocalWandCollapse ||
        wandStacks !== this.prevLocalWandStacks;

      const stance: OnFootStance = owOnFoot
        ? local.stance === 'crouch' || local.stance === 'prone'
          ? local.stance
          : 'stand'
        : 'stand';
      const sliding = owOnFoot && Boolean(local.sliding);
      const rolling = owOnFoot && Boolean(local.rolling);
      const emote: EmoteId | null = owOnFoot && isValidEmoteId(local.emote) ? local.emote : null;
      const emoteSeq = owOnFoot ? parseWireEmoteSeq(local.emoteSeq) : 0;
      const stanceEmoteChanged =
        stance !== this.prevLocalStance ||
        sliding !== this.prevLocalSliding ||
        rolling !== this.prevLocalRolling ||
        emote !== this.prevLocalEmote ||
        emoteSeq !== this.prevLocalEmoteSeq;

      const bikeSpeed = Math.hypot(local.worldVx ?? 0, local.worldVs ?? 0);
      const bikeMovingNow =
        !owOnFoot &&
        (Math.abs(local.speed) > 0.25 ||
          bikeSpeed > 0.25 ||
          Math.abs(local.worldVy ?? 0) > 0.2);
      const bikeStopEdge = !owOnFoot && !bikeMovingNow && this.prevLocalOwBikeMoving;

      const bikeMoved =
        !owOnFoot &&
        (bikeMovingNow ||
          (wx !== undefined &&
            (!Number.isFinite(this.prevLocalOwWx) || Math.abs(wx - this.prevLocalOwWx) > 0.015)) ||
          (wy !== undefined &&
            (!Number.isFinite(this.prevLocalOwWy) || Math.abs(wy - this.prevLocalOwWy) > 0.015)) ||
          (ws !== undefined &&
            (!Number.isFinite(this.prevLocalOwWs) ||
              Math.abs(signedTrackDelta(ws, this.prevLocalOwWs)) > 0.015)) ||
          !Number.isFinite(this.prevLocalOwHd) ||
          Math.abs(angleDiff(hd, this.prevLocalOwHd)) > 0.015);

      const footSpeed = Math.hypot(local.footVx ?? 0, local.footVs ?? 0);
      const footMovingNow = owOnFoot && (footSpeed > 0.18 || Math.abs(local.footVy ?? 0) > 0.18);
      const footStopEdge = owOnFoot && !footMovingNow && this.prevLocalOwFootMoving;

      const footMoved =
        owOnFoot &&
        (footMovingNow ||
          (fx !== undefined &&
            (!Number.isFinite(this.prevLocalFootWx) || Math.abs(fx - this.prevLocalFootWx) > 0.012)) ||
          (fy !== undefined &&
            (!Number.isFinite(this.prevLocalFootWy) || Math.abs(fy - this.prevLocalFootWy) > 0.012)) ||
          (fs !== undefined &&
            (!Number.isFinite(this.prevLocalFootWs) ||
              Math.abs(signedTrackDelta(fs, this.prevLocalFootWs)) > 0.012)) ||
          !Number.isFinite(this.prevLocalFootYaw) ||
          Math.abs(angleDiff(fyaw, this.prevLocalFootYaw)) > 0.015 ||
          sw > 0.01);

      const isStopEdge = bikeStopEdge || footStopEdge;
      const isPriorityEdge = isStopEdge || stanceEmoteChanged;
      const owInterval = stanceEmoteChanged
        ? 0
        : !this.hasSentOw ||
            modeChanged ||
            swingEdge ||
            blockChanged ||
            groundChanged ||
            isStopEdge ||
            wandChanged
          ? OW_EDGE_PUBLISH_MS
          : bikeMoved || footMoved || wandColActive
            ? OW_ACTIVE_PUBLISH_MS
            : OW_IDLE_PUBLISH_MS;

      if (clockMs - this.lastOwPublishMs >= owInterval) {
        if (this.publishOpenWorldPose(local, isPriorityEdge)) {
          this.lastOwPublishMs = clockMs;
          this.hasSentOw = true;
          this.prevLocalOwActive = true;
          this.prevLocalOnFoot = owOnFoot;
          this.prevLocalOwBikeMoving = bikeMovingNow;
          this.prevLocalOwFootMoving = footMovingNow;
          this.prevLocalFootGrounded = fGrounded;
          this.prevLocalOwWx = wx ?? Number.NaN;
          this.prevLocalOwWy = wy ?? Number.NaN;
          this.prevLocalOwWs = ws ?? Number.NaN;
          this.prevLocalOwHd = hd;
          this.prevLocalFootWx = fx ?? Number.NaN;
          this.prevLocalFootWy = fy ?? Number.NaN;
          this.prevLocalFootWs = fs ?? Number.NaN;
          this.prevLocalFootYaw = fyaw;
          this.prevLocalFootBlock = fb;
          this.prevLocalFootSwing = sw;
          this.prevLocalFootFanSwing = fanSwing;
          this.prevLocalStance = stance;
          this.prevLocalSliding = sliding;
          this.prevLocalRolling = rolling;
          this.prevLocalEmote = emote;
          this.prevLocalEmoteSeq = emoteSeq;
          this.prevLocalWandSlow = wandSlowActive;
          this.prevLocalWandCollapse = wandColActive;
          this.prevLocalWandStacks = wandStacks;
        }
      }
    } else if (this.prevLocalOwActive) {
      this.publishOpenWorldClear();
      this.lastOwPublishMs = clockMs;
      this.hasSentOw = false;
      this.prevLocalOwActive = false;
      this.prevLocalOnFoot = false;
      this.prevLocalOwBikeMoving = false;
      this.prevLocalOwFootMoving = false;
      this.prevLocalFootGrounded = true;
      this.prevLocalFootSwing = 0;
      this.prevLocalFootFanSwing = false;
      this.prevLocalStance = 'stand';
      this.prevLocalSliding = false;
      this.prevLocalRolling = false;
      this.prevLocalEmote = null;
      this.prevLocalEmoteSeq = 0;
      this.prevLocalWandStacks = 0;
    }
  }

  /**
   * Advances adaptive jitter-buffered Hermite snapshot interpolation for all remote peers.
   */
  stepRemote(nowMs: number, dt: number): void {
    if (this.disposed) return;

    const clockMs = this.resolveClockMs(nowMs);
    const clampedDt = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.1);

    // 1. Check fallback initial pack spawn if welcome had peers without binary state yet
    this.checkFallbackPackSpawn(clockMs);

    // 2. Advance smooth Hermite snapshot interpolation (zero array alloc)
    // Authoritative removal happens via server peer_leave; safety timeout only prunes non-member orphans
    // so stationary peers stay visible indefinitely without periodic state spam.
    this.remoteList.length = 0;
    let prunedAny = false;
    for (const [peerId, peer] of this.peers) {
      if (!this.roomMemberIds.has(peerId) && clockMs - peer.lastStateAt > PEER_SAFETY_TIMEOUT_MS) {
        this.removePeerInternal(peerId, false);
        prunedAny = true;
        continue;
      }
      if (!peer.hasLiveState) continue;
      this.integrateRemotePeer(peer, clockMs, clampedDt);
      this.remoteList.push(peer.render);
    }

    if (prunedAny && this.lobbyBrowsing) {
      this.emitLobbyRooms();
    }
  }

  private syncPeerWandState(peer: RemotePeer): void {
    const r = peer.render;
    r.wandSlow = peer.wandSlowTimer > 0 ? clamp(peer.wandSlowTimer / WAND_SLOW_DURATION, 0, 1) : 0;
    r.wandCollapse =
      peer.wandCollapseTimer > 0 ? clamp(peer.wandCollapseTimer / WAND_COLLAPSE_DURATION, 0, 1) : 0;
    r.wandCollapseElapsed =
      peer.wandCollapseTimer > 0 ? clamp(peer.wandCollapseElapsed, 0, WAND_COLLAPSE_DURATION) : 0;
    r.wandHitStacks = peer.wandHitStacks;
  }

  private applyWandHitToPeer(
    peer: RemotePeer,
    explicitCollapse?: boolean,
    explicitStacks?: number
  ): WandHitResult {
    if (peer.render.crashed || peer.render.turboShieldTimer > 0) {
      return {
        applied: false,
        ignoredBecauseCollapsed: false,
        stacks: peer.wandHitStacks,
        triggeredCollapse: false,
      };
    }
    if (peer.wandCollapseTimer > 0) {
      return {
        applied: false,
        ignoredBecauseCollapsed: true,
        stacks: 0,
        triggeredCollapse: false,
      };
    }

    const nextStacks =
      typeof explicitStacks === 'number' && Number.isFinite(explicitStacks)
        ? clamp(Math.trunc(explicitStacks), 1, WAND_STACK_THRESHOLD)
        : Math.min(WAND_STACK_THRESHOLD, peer.wandHitStacks + 1);
    peer.wandHitStacks = nextStacks;
    peer.wandStackDecayTimer = WAND_STACK_WINDOW;

    if (explicitCollapse === true || peer.wandHitStacks >= WAND_STACK_THRESHOLD) {
      peer.wandHitStacks = 0;
      peer.wandStackDecayTimer = 0;
      peer.wandSlowTimer = 0;
      peer.wandCollapseTimer = WAND_COLLAPSE_DURATION;
      peer.wandCollapseElapsed = 0;
      this.syncPeerWandState(peer);
      return {
        applied: true,
        ignoredBecauseCollapsed: false,
        stacks: WAND_STACK_THRESHOLD,
        triggeredCollapse: true,
      };
    }

    peer.wandSlowTimer = WAND_SLOW_DURATION;
    this.syncPeerWandState(peer);
    return {
      applied: true,
      ignoredBecauseCollapsed: false,
      stacks: peer.wandHitStacks,
      triggeredCollapse: false,
    };
  }

  applyLocalWandHitToPeer(peerId: string): WandHitResult {
    const peer = this.peers.get(peerId);
    if (!peer) {
      return {
        applied: false,
        ignoredBecauseCollapsed: false,
        stacks: 0,
        triggeredCollapse: false,
      };
    }
    return this.applyWandHitToPeer(peer);
  }

  publishHit(ev: Omit<CombatHitEvent, 't' | 'from' | 'fromName' | 'ts'>): void {
    if (this.disposed) return;
    const isWand = ev.weapon === 7;
    const packet: CombatHitEvent = {
      t: 'hit',
      from: this.clientId,
      fromName: this.name,
      to: ev.to,
      dmg: isWand ? 0 : ev.dmg,
      side: ev.side,
      weapon: ev.weapon,
      knockX: ev.knockX,
      ko: isWand ? false : ev.ko,
      s: ev.s,
      x: ev.x,
      ts: this.serverNowMs(),
      ...(ev.wandStacks !== undefined ? { wandStacks: ev.wandStacks } : {}),
      ...(ev.wandCollapse !== undefined ? { wandCollapse: ev.wandCollapse } : {}),
    };
    this.sendReliableEvent('hit', packet);
  }

  publishItemEvent(ev: Omit<ItemNetEvent, 'from' | 'fromName' | 'ts'>): void {
    if (this.disposed) return;
    const packet: ItemNetEvent = {
      ...ev,
      from: this.clientId,
      fromName: this.name,
      ts: this.serverNowMs(),
    };
    this.sendReliableEvent('item', packet);
  }

  publishSkillEvent(ev: Omit<SkillNetEvent, 'from' | 'fromName' | 'ts'>): void {
    if (this.disposed) return;
    const packet: SkillNetEvent = {
      ...ev,
      from: this.clientId,
      fromName: this.name,
      ts: this.serverNowMs(),
    };
    this.sendReliableEvent('skill', packet);
  }

  publishRelicEvent(ev: Omit<RelicNetEvent, 'from' | 'fromName' | 'ts'>): void {
    if (this.disposed) return;
    const packet: RelicNetEvent = {
      ...ev,
      from: this.clientId,
      fromName: this.name,
      ts: this.serverNowMs(),
    };
    this.sendReliableEvent('relic', packet);
  }

  publishVoxelEvent(ev: Omit<VoxelNetEvent, 't' | 'from' | 'ts'>): void {
    if (this.disposed) return;
    const packet: VoxelNetEvent = {
      t: 'vox',
      from: this.clientId,
      op: ev.op,
      gx: ev.gx,
      gy: ev.gy,
      gz: ev.gz,
      b: ev.b,
      ownerId: ev.ownerId,
      ownerName: ev.ownerName,
      ts: this.serverNowMs(),
    };
    this.sendReliableEvent('vox', packet);
  }

  publishWeatherEvent(
    weather: WeatherId,
    durationMs = WEATHER_MANUAL_HOLD_MS
  ): WeatherNetEvent | null {
    if (!isValidWeatherId(weather)) return null;
    const safeDur = clamp(
      Number.isFinite(durationMs) ? Math.round(durationMs) : WEATHER_MANUAL_HOLD_MS,
      1_000,
      3_600_000
    );
    const packet: WeatherNetEvent = {
      t: 'weather_sync',
      from: this.clientId,
      fromName: this.name,
      weather,
      durationMs: safeDur,
      ts: this.serverNowMs(),
    };
    if (!this.disposed) {
      this.sendReliableEvent('weather', packet);
    }
    return packet;
  }

  getRemoteRiders(): RiderRenderState[] {
    return this.remoteList;
  }

  getOnlineCount(): number {
    return 1 + Math.max(this.peers.size, this.roomMemberIds.size);
  }

  getStatus(): ConnectionStatus {
    return this.status;
  }

  computeSpawnBehindLastPlayer(): PackSpawnTarget | null {
    const clockMs = monotonicNow();
    let lastPeer: RemotePeer | null = null;
    let minS = Infinity;
    let lastPeerAgeSec = 0;

    for (const peer of this.peers.values()) {
      if (!peer.hasLiveState) continue;
      const ageMs = clockMs - peer.lastStateAt;
      if (!this.roomMemberIds.has(peer.id) && ageMs > PEER_SAFETY_TIMEOUT_MS) continue;

      const ageSec = Math.max(0, (clockMs - peer.currSnap.arrivalMs) / 1000);
      const leadSec = Math.min(ageSec, MAX_LEAD_S_SEC);
      const dsRate = peer.currSnap.speed / roadTangentLength(peer.currSnap.s);
      const liveS = peer.currSnap.s + dsRate * leadSec;

      if (liveS < minS) {
        minS = liveS;
        lastPeer = peer;
        lastPeerAgeSec = ageSec;
      }
    }

    if (!lastPeer || !Number.isFinite(minS)) return null;

    const spawnS = Math.max(0, minS - dsForMeters(minS, SPAWN_BEHIND_METERS));
    const peerLiveX =
      lastPeer.currSnap.x + lastPeer.currSnap.vx * Math.min(lastPeerAgeSec, MAX_LEAD_X_SEC);
    const shiftedX =
      peerLiveX >= 0 ? peerLiveX - SPAWN_LATERAL_SHIFT : peerLiveX + SPAWN_LATERAL_SHIFT;
    const spawnX = clamp(shiftedX, -SPAWN_X_LIMIT, SPAWN_X_LIMIT);
    const spawnSpeed = Math.max(SPAWN_MIN_SPEED, lastPeer.currSnap.speed * 0.96);

    return {
      targetId: lastPeer.id,
      targetName: lastPeer.render.name,
      s: spawnS,
      x: spawnX,
      speed: spawnSpeed,
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', this.handleUnload);
      window.removeEventListener('beforeunload', this.handleUnload);
      window.removeEventListener('pageshow', this.handlePageShow);
    }

    this.cancelPendingJoin({ ok: false, error: 'invalid_room', room: '', locked: false });
    this.flushConnectWaiters();
    this.reliableQueue.length = 0;
    this.clearTimers();
    this.closeSocketClean('dispose');
    this.clearAllRemoteState(false);
    this.setStatus('offline');
  }

  // ---- Self-Hosted Go WebSocket Transport (/ws/world) ----

  private buildWsUrl(): string {
    const base = resolveRealtimeWsUrl('/ws/world');
    const params = new URLSearchParams();
    params.set('cid', this.clientId);
    params.set('name', this.name);
    params.set('room', this._displayRoom || 'global');
    if (this._displayRoom !== 'global' && this._roomPassword) {
      params.set('pwd', this._roomPassword);
    }
    if (
      this._displayRoom !== 'global' &&
      this._roomTitle &&
      this._roomTitle !== this._displayRoom
    ) {
      params.set('title', this._roomTitle);
    }
    params.set('color', String(this.colorIdx));
    params.set('avatar', String(this.avatarIdx));
    return `${base}?${params.toString()}`;
  }

  private isSocketOpen(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  private isRoomActive(): boolean {
    return this.activeInRoom && this.wsReady && this.isSocketOpen();
  }

  private openSocket(): void {
    if (this.disposed || this.unloading) return;

    this.clearTimers();
    this.closeSocketClean('reconnect');
    this.wsReady = false;
    this.activeInRoom = false;
    this.awaitingPongSinceMs = 0;
    this.setStatus('connecting');

    let ws: WebSocket;
    try {
      ws = new WebSocket(this.buildWsUrl());
    } catch {
      this.setStatus('offline');
      this.scheduleReconnect();
      return;
    }

    ws.binaryType = 'arraybuffer';
    this.ws = ws;

    this.connectTimer = setTimeout(() => {
      if (this.ws !== ws || this.wsReady) return;
      try {
        ws.close();
      } catch {
        // Ignore
      }
    }, CONNECT_TIMEOUT_MS);

    ws.onopen = () => {
      if (this.disposed || this.ws !== ws) return;
      this.lastRxMs = monotonicNow();
      this.flushConnectWaiters();
    };

    ws.onmessage = (ev: MessageEvent) => {
      if (this.disposed || this.ws !== ws) return;
      this.lastRxMs = monotonicNow();
      if (typeof ev.data === 'string') {
        this.handleJsonFrame(ev.data);
      } else if (ev.data instanceof ArrayBuffer) {
        this.handleBinaryFrame(ev.data);
      } else if (ev.data instanceof Blob) {
        void ev.data.arrayBuffer().then((ab) => {
          if (!this.disposed && this.ws === ws) {
            this.handleBinaryFrame(ab);
          }
        });
      }
    };

    ws.onerror = () => {
      // Quietly handled; onclose drives clean exponential backoff reconnect.
    };

    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.wsReady = false;
      this.activeInRoom = false;
      this.awaitingPongSinceMs = 0;
      this.clearTimers();
      this.cancelPendingJoin({ ok: false, error: 'invalid_room', room: this._displayRoom, locked: false });
      this.flushConnectWaiters();
      if (!this.disposed && !this.unloading) {
        this.setStatus('offline');
        // Don't spam reconnects while the user is typing a room password in the modal
        if (!this.awaitingPassword) {
          this.scheduleReconnect();
        }
      }
    };
  }

  private closeSocketClean(reason: string): void {
    const ws = this.ws;
    if (!ws) return;
    this.ws = null;
    this.wsReady = false;
    this.activeInRoom = false;
    ws.onopen = null;
    ws.onmessage = null;
    ws.onerror = null;
    ws.onclose = null;
    try {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close(1000, reason);
      }
    } catch {
      // Ignore teardown errors
    }
  }

  private scheduleReconnect(): void {
    if (this.disposed || this.unloading || this.reconnectTimer !== null) return;
    const base = Math.min(
      RECONNECT_MAX_MS,
      RECONNECT_BASE_MS * (1 << Math.min(this.reconnectAttempt, 4))
    );
    const jitter = base * (0.8 + Math.random() * 0.4);
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.disposed && !this.unloading && !this.awaitingPassword) {
        this.openSocket();
      }
    }, Math.round(jitter));
  }

  private startKeepalive(): void {
    if (this.pingTimer !== null) clearInterval(this.pingTimer);
    if (this.watchdogTimer !== null) clearInterval(this.watchdogTimer);

    this.lastRxMs = monotonicNow();
    this.awaitingPongSinceMs = 0;

    // Immediate initial RTT probe right after welcome
    this.sendPing();

    this.pingTimer = setInterval(() => {
      if (this.disposed || !this.isSocketOpen()) return;
      this.sendPing();
    }, PING_INTERVAL_MS);

    this.watchdogTimer = setInterval(() => {
      if (this.disposed || !this.ws) return;
      const now = monotonicNow();
      const silentTooLong = now - this.lastRxMs > RESPONSE_TIMEOUT_MS;
      const pongTimedOut =
        this.awaitingPongSinceMs > 0 && now - this.awaitingPongSinceMs > RESPONSE_TIMEOUT_MS;
      if (silentTooLong || pongTimedOut) {
        try {
          this.ws.close();
        } catch {
          // onclose will drive reconnect
        }
      }
    }, WATCHDOG_INTERVAL_MS);
  }

  private sendPing(): void {
    if (!this.isSocketOpen()) return;
    const now = monotonicNow();
    if (this.awaitingPongSinceMs === 0) {
      this.awaitingPongSinceMs = now;
    }
    this.sendJson({ t: 'ping', ts: now });
  }

  private clearTimers(): void {
    if (this.connectTimer !== null) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.watchdogTimer !== null) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private waitForSocketOpen(timeoutMs: number): Promise<boolean> {
    if (this.isSocketOpen()) return Promise.resolve(true);
    if (this.disposed) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      let done = false;
      const finish = (ok: boolean) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(ok);
      };
      const timer = setTimeout(() => finish(this.isSocketOpen()), timeoutMs);
      this.connectWaiters.push(() => finish(this.isSocketOpen()));
    });
  }

  private flushConnectWaiters(): void {
    if (this.connectWaiters.length === 0) return;
    const waiters = this.connectWaiters;
    this.connectWaiters = [];
    for (let i = 0; i < waiters.length; i++) {
      waiters[i]();
    }
  }

  private cancelPendingJoin(result: RoomJoinResult): void {
    if (this.pendingJoin) {
      const p = this.pendingJoin;
      this.pendingJoin = null;
      clearTimeout(p.timer);
      p.resolve(result);
    }
    if (this.pendingConnectJoin) {
      const p = this.pendingConnectJoin;
      this.pendingConnectJoin = null;
      clearTimeout(p.timer);
      p.resolve(result);
    }
  }

  private sendJson(obj: Record<string, unknown>): boolean {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    try {
      ws.send(JSON.stringify(obj));
      return true;
    } catch {
      return false;
    }
  }

  private sendReliableEvent(
    kind: 'hit' | 'item' | 'skill' | 'relic' | 'vox' | 'weather',
    payload: unknown
  ): void {
    const json = JSON.stringify({ t: kind, payload });
    if (this.isRoomActive() && this.ws) {
      try {
        this.ws.send(json);
        return;
      } catch {
        // Fall through to queue for brief reconnect recovery
      }
    }
    if (this.awaitingPassword) return;
    const now = monotonicNow();
    while (this.reliableQueue.length >= MAX_RELIABLE_QUEUE) {
      this.reliableQueue.shift();
    }
    this.reliableQueue.push({
      room: this._displayRoom,
      json,
      queuedAtMs: now,
    });
  }

  private flushReliableQueue(): void {
    if (!this.isRoomActive() || !this.ws || this.reliableQueue.length === 0) return;
    const now = monotonicNow();
    const pending = this.reliableQueue.splice(0, this.reliableQueue.length);
    for (let i = 0; i < pending.length; i++) {
      const item = pending[i];
      if (item.room !== this._displayRoom) continue;
      if (now - item.queuedAtMs > RELIABLE_QUEUE_TTL_MS) continue;
      try {
        this.ws.send(item.json);
      } catch {
        break;
      }
    }
  }

  // ---- Outgoing Application Frames ----

  private publishProfile(): void {
    if (!this.isRoomActive()) return;
    this.sendJson({
      t: 'profile',
      name: this.name,
      colorIdx: this.colorIdx,
      avatarIdx: this.avatarIdx,
      kos: this.lastPublishedKos,
    });
  }

  private publishCustomAvatar(): void {
    if (!this.isRoomActive()) return;
    this.sendJson({
      t: 'custom_avatar',
      dataUrl: this.customAvatar ?? '',
    });
  }

  private publishCustomSkin(): void {
    if (!this.isRoomActive()) return;
    this.sendJson({
      t: 'custom_skin',
      skin: this.customSkin,
    });
  }

  private packAndCheckBinaryStateChanged(local: RiderRenderState): boolean {
    const view = this.statePayloadView;
    const vxScaled = clamp(Math.round(local.vx * 100), -32768, 32767);
    const leanScaled = clamp(Math.round(local.lean * 1000), -32768, 32767);
    const hpByte = clamp(Math.round(local.hp), 0, 100);

    const heldCode = local.heldItem && isValidItemType(local.heldItem) ? ITEM_BY_ID[local.heldItem].idx + 1 : 0;
    const gear = packRiderGear(local.weapon, heldCode);
    let flags = gear & 3;
    flags |= (local.attackSide & 0x03) << 2;
    if (local.nitroActive) flags |= 1 << 4;
    if (local.wheelie > 0.15) flags |= 1 << 5;
    if (local.crashed) flags |= 1 << 6;
    if (local.braking) flags |= 1 << 7;

    const attackPhaseByte = clamp(Math.round(local.attackPhase * 255), 0, 255);
    const wheelieChargeByte = clamp(Math.round(local.wheelieCharge * 255), 0, 255);
    let itemBits = (gear >> 3) | ((gear & 4) << 5);
    if (local.magnetTimer > 0) itemBits |= 1 << 4;
    if (local.turboShieldTimer > 0) itemBits |= 1 << 5;
    if (local.spinOutTimer > 0) itemBits |= 1 << 6;

    view.setFloat64(0, local.s, true);
    view.setFloat32(8, local.x, true);
    view.setFloat32(12, local.y, true);
    view.setFloat32(16, local.speed, true);
    view.setInt16(20, vxScaled, true);
    view.setInt16(22, leanScaled, true);
    view.setUint8(24, hpByte);
    view.setUint8(25, flags);
    view.setUint8(26, attackPhaseByte);
    view.setUint8(32, wheelieChargeByte);
    view.setUint8(33, itemBits);

    if (!this.hasSentState) return true;
    const prev = this.lastSentStatePayload;
    const buf = this.stateFrameBuf;
    for (let i = 0; i < 27; i++) {
      if (buf[1 + i] !== prev[i]) return true;
    }
    for (let i = 32; i < STATE_PACKET_BYTES; i++) {
      if (buf[1 + i] !== prev[i]) return true;
    }
    return false;
  }

  private flushPreparedBinaryState(): boolean {
    const ws = this.ws;
    if (!this.activeInRoom || !this.wsReady || !ws || ws.readyState !== WebSocket.OPEN) return false;
    if (ws.bufferedAmount > MAX_WS_BUFFERED_BYTES) return false;

    const seqByte = this.seq & 0xff;
    this.seq = (this.seq + 1) & 0xff;
    this.statePayloadView.setUint8(27, seqByte);
    // Monotonic sender millisecond clock (immune to NTP/pong offset jumps)
    this.statePayloadView.setUint32(28, Math.round(monotonicNow()) >>> 0, true);

    try {
      ws.send(this.stateFrameBuf);
      this.lastSentStatePayload.set(this.stateFrameBuf.subarray(1));
      this.hasSentState = true;
      return true;
    } catch {
      // Socket closing; onclose will recover
      return false;
    }
  }

  private publishOpenWorldPose(local: RiderRenderState, isStopEdge = false): boolean {
    const ws = this.ws;
    if (!this.activeInRoom || !this.wsReady || !ws || ws.readyState !== WebSocket.OPEN) return false;
    if (ws.bufferedAmount > MAX_WS_BUFFERED_BYTES) return false;

    const body: Record<string, unknown> = {
      t: 'ow',
      f: local.freeRoam ? 1 : 0,
      of: local.onFoot ? 1 : 0,
      ts: Math.round(monotonicNow()),
    };
    if (isStopEdge) {
      body.st = 1;
    }
    if (local.worldX !== undefined && Number.isFinite(local.worldX)) body.wx = round3(local.worldX);
    if (local.worldY !== undefined && Number.isFinite(local.worldY)) body.wy = round3(local.worldY);
    if (local.worldS !== undefined && Number.isFinite(local.worldS)) {
      body.ws = round3(wrapTrackS(local.worldS));
    }
    if (local.heading !== undefined && Number.isFinite(local.heading)) {
      body.hd = round3(normalizeAngle(local.heading));
    }

    if (!local.onFoot) {
      if (local.worldVx !== undefined && Number.isFinite(local.worldVx)) {
        body.bvx = round2(local.worldVx);
      }
      if (local.worldVy !== undefined && Number.isFinite(local.worldVy)) {
        body.bvy = round2(local.worldVy);
      }
      if (local.worldVs !== undefined && Number.isFinite(local.worldVs)) {
        body.bvs = round2(local.worldVs);
      }
    } else {
      if (local.footWx !== undefined && Number.isFinite(local.footWx)) body.fx = round3(local.footWx);
      if (local.footWy !== undefined && Number.isFinite(local.footWy)) body.fy = round3(local.footWy);
      if (local.footWs !== undefined && Number.isFinite(local.footWs)) {
        body.fs = round3(wrapTrackS(local.footWs));
      }
      if (local.footYaw !== undefined && Number.isFinite(local.footYaw)) {
        body.fyaw = round3(normalizeAngle(local.footYaw));
      }
      if (local.footVx !== undefined && Number.isFinite(local.footVx)) {
        body.fvx = round2(local.footVx);
      }
      if (local.footVy !== undefined && Number.isFinite(local.footVy)) {
        body.fvy = round2(local.footVy);
      }
      if (local.footVs !== undefined && Number.isFinite(local.footVs)) {
        body.fvs = round2(local.footVs);
      }
      if (local.footGrounded !== undefined) {
        body.fg = local.footGrounded ? 1 : 0;
      }
      if (local.footWalkPhase !== undefined && Number.isFinite(local.footWalkPhase)) {
        body.wp = round2(local.footWalkPhase);
      }
      if (local.footBlock !== undefined && Number.isFinite(local.footBlock)) {
        body.fb = clamp(Math.trunc(local.footBlock), 1, 10);
      }
      if (local.footSwing !== undefined && Number.isFinite(local.footSwing) && local.footSwing > 0.005) {
        body.sw = round3(clamp(local.footSwing, 0, 1));
        if (local.footFanSwing) body.fan = 1;
      }
      if (local.stance === 'crouch') {
        body.stn = 1;
      } else if (local.stance === 'prone') {
        body.stn = 2;
      }
      if (local.sliding) {
        body.sld = 1;
      }
      if (local.rolling) {
        body.rll = 1;
      }
      if (isValidEmoteId(local.emote)) {
        body.emo = local.emote;
      }
      const eseq = parseWireEmoteSeq(local.emoteSeq);
      if (eseq > 0) {
        body.eseq = eseq;
      }
    }

    if (local.wandSlow !== undefined && Number.isFinite(local.wandSlow) && local.wandSlow > 0.005) {
      body.wslow = round3(clamp(local.wandSlow, 0, 1));
    }
    if (
      local.wandCollapse !== undefined &&
      Number.isFinite(local.wandCollapse) &&
      local.wandCollapse > 0.005
    ) {
      body.wcol = round3(clamp(local.wandCollapseElapsed ?? 0, 0, WAND_COLLAPSE_DURATION));
    }
    if (local.wandHitStacks !== undefined && local.wandHitStacks > 0) {
      body.wstk = clamp(Math.trunc(local.wandHitStacks), 0, WAND_STACK_THRESHOLD);
    }

    return this.sendJson(body);
  }

  private publishOpenWorldClear(): void {
    if (!this.isRoomActive()) return;
    this.sendJson({ t: 'ow', f: 0, of: 0 });
  }

  // ---- Incoming Frames (Binary 0x02 & JSON) ----

  private handleBinaryFrame(ab: ArrayBuffer): void {
    if (!this.activeInRoom) return;
    const bytes = new Uint8Array(ab);
    if (bytes.byteLength < 3) return;
    if (bytes[0] !== BIN_OP_SERVER_BATCH) return;

    const view = new DataView(ab, 0, bytes.byteLength);
    const count = view.getUint16(1, true);
    let pos = 3;

    for (let i = 0; i < count; i++) {
      if (pos + 1 > bytes.byteLength) break;
      const idLen = bytes[pos++];
      if (idLen === 0 || pos + idLen + STATE_PACKET_BYTES > bytes.byteLength) break;
      const peerId = textDecoder.decode(bytes.subarray(pos, pos + idLen));
      pos += idLen;
      const stateSlice = bytes.subarray(pos, pos + STATE_PACKET_BYTES);
      pos += STATE_PACKET_BYTES;
      if (peerId && peerId !== this.clientId) {
        this.roomMemberIds.add(peerId);
        this.handleStateBytes(peerId, stateSlice, false);
      }
    }
  }

  private handleJsonFrame(raw: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== 'object') return;
    const msg = parsed as Record<string, unknown>;
    const t = msg.t;
    if (typeof t !== 'string') return;

    switch (t) {
      case 'pong':
        this.handlePong(msg);
        return;

      case 'welcome':
        this.handleWelcome(msg);
        return;

      case 'room_error':
        this.handleRoomError(msg);
        return;

      case 'join_res':
        this.handleJoinRes(msg);
        return;

      case 'peer_join':
        if (msg.peer && typeof msg.peer === 'object') {
          this.hydrateWirePeer(msg.peer as Record<string, unknown>, false);
          if (this.lobbyBrowsing) this.emitLobbyRooms();
        }
        return;

      case 'peer_leave':
        if (typeof msg.id === 'string' && msg.id && msg.id !== this.clientId) {
          this.removePeerInternal(msg.id, true);
        }
        return;

      case 'peer_profile':
        if (typeof msg.id === 'string' && msg.id && msg.id !== this.clientId) {
          this.applyPeerProfile(msg.id, msg);
        }
        return;

      case 'peer_avatar':
        if (typeof msg.id === 'string' && msg.id && msg.id !== this.clientId) {
          this.applyPeerCustomAvatar(
            msg.id,
            typeof msg.dataUrl === 'string' ? msg.dataUrl : null
          );
        }
        return;

      case 'peer_skin':
        if (typeof msg.id === 'string' && msg.id && msg.id !== this.clientId) {
          this.applyPeerCustomSkin(msg.id, msg.skin);
        }
        return;

      case 'peer_ow':
        if (typeof msg.id === 'string' && msg.id && msg.id !== this.clientId) {
          const poseSrc =
            msg.pose && typeof msg.pose === 'object'
              ? (msg.pose as Record<string, unknown>)
              : msg;
          this.handleOpenWorldObject(msg.id, poseSrc);
        }
        return;

      case 'peer_ow_batch':
        if (Array.isArray(msg.peers)) {
          for (let i = 0; i < msg.peers.length; i++) {
            const entry = msg.peers[i];
            if (entry && typeof entry === 'object') {
              const obj = entry as Record<string, unknown>;
              if (typeof obj.id === 'string' && obj.id && obj.id !== this.clientId) {
                this.handleOpenWorldObject(obj.id, obj);
              }
            }
          }
        }
        return;

      case 'room_info':
        this.handleRoomInfoMessage(msg);
        return;

      case 'lobby':
        this.applyLobbySnapshot(msg.rooms ?? msg.lobby);
        return;

      case 'ev':
        this.handleServerEventEnvelope(msg);
        return;

      default:
        return;
    }
  }

  private handlePong(msg: Record<string, unknown>): void {
    this.awaitingPongSinceMs = 0;
    const sentTs = typeof msg.ts === 'number' && Number.isFinite(msg.ts) ? msg.ts : 0;
    const st = typeof msg.st === 'number' && Number.isFinite(msg.st) ? msg.st : 0;

    if (sentTs > 0) {
      const sampleRtt = clamp(monotonicNow() - sentTs, 1, 5_000);
      this._rttMs = this._rttMs === undefined ? sampleRtt : this._rttMs * 0.7 + sampleRtt * 0.3;
      if (st > 0) {
        const estOffset = st - (Date.now() - sampleRtt * 0.5);
        this._serverClockOffsetMs = this.hasClockSync
          ? this._serverClockOffsetMs * 0.8 + estOffset * 0.2
          : estOffset;
        this.hasClockSync = true;
      }
    } else if (st > 0) {
      const estOffset = st - Date.now();
      this._serverClockOffsetMs = this.hasClockSync
        ? this._serverClockOffsetMs * 0.8 + estOffset * 0.2
        : estOffset;
      this.hasClockSync = true;
    }
  }

  private handleWelcome(msg: Record<string, unknown>): void {
    if (this.connectTimer !== null) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }

    this.wsReady = true;
    this.reconnectAttempt = 0;
    this.setStatus('online');
    this.startKeepalive();

    const st = typeof msg.st === 'number' && Number.isFinite(msg.st) ? msg.st : 0;
    if (st > 0 && !this.hasClockSync) {
      this._serverClockOffsetMs = st - Date.now();
      this.hasClockSync = true;
    }

    if (msg.lobby !== undefined) {
      this.applyLobbySnapshot(msg.lobby);
    }

    // If a room_error already arrived before welcome (e.g. server fell back to global while
    // prompting password), keep the password modal open until user submits joinRoom().
    if (this.awaitingPassword && !this.pendingConnectJoin) {
      this.flushConnectWaiters();
      return;
    }

    const roomSlug =
      sanitizeRoom(typeof msg.room === 'string' ? msg.room : '') || this._displayRoom || 'global';
    const locked = roomSlug !== 'global' && Boolean(msg.locked);
    const title =
      roomSlug === 'global'
        ? 'global'
        : sanitizeRoomTitle(typeof msg.title === 'string' ? msg.title : '', roomSlug);
    const isHost = roomSlug !== 'global' && Boolean(msg.isHost);
    const hostId =
      typeof msg.hostId === 'string' && msg.hostId
        ? msg.hostId
        : isHost
          ? this.clientId
          : '';

    const prevRoom = this._displayRoom;
    this.clearAllRemoteState(true);

    this._displayRoom = roomSlug;
    this._roomTitle = title;
    this._isRoomLocked = locked;
    this._isRoomHost = isHost;
    this._roomHostId = hostId;
    if (!locked) {
      this._roomPassword = '';
    }
    this.activeInRoom = true;
    this.awaitingPassword = false;

    this.resetLocalPublishTracking();
    if (prevRoom !== roomSlug) {
      this.reliableQueue.length = 0;
    }

    // 0ms instant hydration of all peers in the room
    const peersArr = Array.isArray(msg.peers) ? msg.peers : [];
    for (let i = 0; i < peersArr.length; i++) {
      const item = peersArr[i];
      if (item && typeof item === 'object') {
        this.hydrateWirePeer(item as Record<string, unknown>, true);
      }
    }

    // Apply authoritative room weather if present & active
    if (msg.weather && typeof msg.weather === 'object') {
      this.dispatchWeatherSyncObject(msg.weather as Record<string, unknown>, true);
    }

    // Sync local custom cosmetics that aren't passed via WS query params
    if (this.customAvatar !== null) {
      this.publishCustomAvatar();
    }
    if (this.customSkin !== null) {
      this.publishCustomSkin();
    }
    if (this.lastPublishedKos > 0) {
      this.publishProfile();
    }

    this.emitRoomInfo();
    if (this.lobbyBrowsing) {
      this.emitLobbyRooms();
    }

    // Trigger 0ms pack spawn on initial join or room change (avoid jarring warp on brief same-room reconnect)
    if (!this.initialSpawnDone || prevRoom !== roomSlug) {
      this.initialSpawnDone = false;
      this.triggerImmediateOrFallbackPackSpawn(peersArr.length);
    }

    // Resolve pending connect-based joinRoom (if reconnecting after room_error)
    if (this.pendingConnectJoin) {
      const p = this.pendingConnectJoin;
      this.pendingConnectJoin = null;
      clearTimeout(p.timer);
      p.resolve({
        ok: true,
        room: roomSlug,
        locked,
        created: Boolean(msg.created),
      });
    }

    this.flushReliableQueue();
    this.flushConnectWaiters();
  }

  private handleRoomError(msg: Record<string, unknown>): void {
    if (this.connectTimer !== null) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }

    const roomSlug =
      sanitizeRoom(typeof msg.room === 'string' ? msg.room : '') || this._displayRoom || 'global';
    const err = normalizeJoinError(msg.error);

    if (this.pendingConnectJoin) {
      const p = this.pendingConnectJoin;
      this.pendingConnectJoin = null;
      clearTimeout(p.timer);
      this.awaitingPassword = err === 'password_required' || err === 'wrong_password';
      this._roomPassword = '';
      p.resolve({
        ok: false,
        error: err,
        room: roomSlug,
        locked: err === 'password_required' || err === 'wrong_password',
      });
      this.flushConnectWaiters();
      return;
    }

    this._displayRoom = roomSlug;
    this._isRoomLocked = true;
    this._roomPassword = '';
    this._isRoomHost = false;
    this._roomHostId = '';
    this.awaitingPassword = true;
    this.activeInRoom = false;

    if (err === 'password_required' || err === 'wrong_password') {
      this.callbacks.onRoomPasswordRequired?.(roomSlug, err);
    } else {
      this.callbacks.onRoomPasswordRequired?.(roomSlug, 'password_required');
    }
    this.flushConnectWaiters();
  }

  private handleJoinRes(msg: Record<string, unknown>): void {
    const reqId = typeof msg.reqId === 'string' ? msg.reqId : '';
    const pending =
      this.pendingJoin && (!reqId || this.pendingJoin.reqId === reqId) ? this.pendingJoin : null;
    if (pending) {
      this.pendingJoin = null;
      clearTimeout(pending.timer);
    }

    const ok = Boolean(msg.ok);
    const roomSlug =
      sanitizeRoom(typeof msg.room === 'string' ? msg.room : '') ||
      pending?.room ||
      this._displayRoom ||
      'global';
    const locked = roomSlug !== 'global' && Boolean(msg.locked);

    if (!ok) {
      const err = normalizeJoinError(msg.error);
      pending?.resolve({
        ok: false,
        error: err,
        room: roomSlug,
        locked: locked || err === 'password_required' || err === 'wrong_password',
      });
      return;
    }

    const title =
      roomSlug === 'global'
        ? 'global'
        : sanitizeRoomTitle(
            typeof msg.title === 'string' ? msg.title : pending?.title ?? '',
            roomSlug
          );
    const isHost = roomSlug !== 'global' && Boolean(msg.isHost);
    const hostId =
      typeof msg.hostId === 'string' && msg.hostId
        ? msg.hostId
        : isHost
          ? this.clientId
          : '';
    const created = Boolean(msg.created);

    this.clearAllRemoteState(true);
    this.reliableQueue.length = 0;

    this._displayRoom = roomSlug;
    this._roomTitle = title;
    this._isRoomLocked = locked;
    this._isRoomHost = isHost;
    this._roomHostId = hostId;
    this._roomPassword = locked ? pending?.password ?? this._roomPassword : '';
    this.activeInRoom = true;
    this.awaitingPassword = false;
    this.wsReady = true;

    this.resetLocalPublishTracking();
    this.initialSpawnDone = false;
    this.fallbackSpawnDeadlineMs = null;

    const peersArr = Array.isArray(msg.peers) ? msg.peers : [];
    for (let i = 0; i < peersArr.length; i++) {
      const item = peersArr[i];
      if (item && typeof item === 'object') {
        this.hydrateWirePeer(item as Record<string, unknown>, true);
      }
    }

    if (msg.lobby !== undefined) {
      this.applyLobbySnapshot(msg.lobby);
    }

    if (msg.weather && typeof msg.weather === 'object') {
      this.dispatchWeatherSyncObject(msg.weather as Record<string, unknown>, true);
    }

    // Re-publish local profile/custom cosmetics so the new room has fresh state
    this.publishProfile();
    if (this.customAvatar !== null) {
      this.publishCustomAvatar();
    }
    if (this.customSkin !== null) {
      this.publishCustomSkin();
    }

    this.emitRoomInfo();
    if (this.lobbyBrowsing) {
      this.emitLobbyRooms();
    }

    this.triggerImmediateOrFallbackPackSpawn(peersArr.length);

    pending?.resolve({
      ok: true,
      room: roomSlug,
      locked,
      created,
    });
  }

  private handleRoomInfoMessage(msg: Record<string, unknown>): void {
    const roomSlug = sanitizeRoom(typeof msg.room === 'string' ? msg.room : '') || this._displayRoom;
    if (roomSlug !== this._displayRoom) return;

    const locked = roomSlug !== 'global' && Boolean(msg.locked);
    const title =
      roomSlug === 'global'
        ? 'global'
        : sanitizeRoomTitle(typeof msg.title === 'string' ? msg.title : '', roomSlug);
    const isHost = roomSlug !== 'global' && Boolean(msg.isHost);
    const hostId =
      typeof msg.hostId === 'string' && msg.hostId
        ? msg.hostId
        : isHost
          ? this.clientId
          : this._roomHostId;

    const changed =
      title !== this._roomTitle ||
      locked !== this._isRoomLocked ||
      isHost !== this._isRoomHost ||
      hostId !== this._roomHostId;

    this._roomTitle = title;
    this._isRoomLocked = locked;
    this._isRoomHost = isHost;
    this._roomHostId = hostId;

    if (changed && !this.awaitingPassword) {
      this.emitRoomInfo();
      if (this.lobbyBrowsing) {
        this.emitLobbyRooms();
      }
    }
  }

  private applyLobbySnapshot(raw: unknown): void {
    if (!Array.isArray(raw)) return;
    this.lobbyRooms.clear();
    for (let i = 0; i < raw.length; i++) {
      const item = raw[i];
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const slug = sanitizeRoom(
        typeof obj.slug === 'string' ? obj.slug : typeof obj.s === 'string' ? obj.s : ''
      );
      if (!slug) continue;
      const countRaw = typeof obj.count === 'number' ? obj.count : typeof obj.c === 'number' ? obj.c : 0;
      const count = Number.isFinite(countRaw) ? Math.max(0, Math.trunc(countRaw)) : 0;
      if (count <= 0) continue;
      const locked = slug !== 'global' && Boolean(obj.locked ?? obj.l);
      const rawTitle =
        typeof obj.title === 'string' ? obj.title : typeof obj.t === 'string' ? obj.t : '';
      const title = slug === 'global' ? 'global' : sanitizeRoomTitle(rawTitle, slug);
      const hostId =
        typeof obj.hostId === 'string' ? obj.hostId : typeof obj.h === 'string' ? obj.h : '';

      this.lobbyRooms.set(slug, { slug, title, count, locked, hostId });
    }
    if (this.lobbyBrowsing) {
      this.emitLobbyRooms();
    }
  }

  private hydrateWirePeer(raw: Record<string, unknown>, fromSnapshot: boolean): void {
    const peerId = typeof raw.id === 'string' ? raw.id.trim() : '';
    if (!peerId || peerId === this.clientId) return;

    const alreadyMember = this.roomMemberIds.has(peerId);
    this.roomMemberIds.add(peerId);

    this.applyPeerProfile(peerId, raw);

    if (typeof raw.customAvatar === 'string' && raw.customAvatar.length > 0) {
      this.applyPeerCustomAvatar(peerId, raw.customAvatar);
    }

    if (raw.customSkin !== undefined && raw.customSkin !== null) {
      this.applyPeerCustomSkin(peerId, raw.customSkin);
    }

    if (raw.ow && typeof raw.ow === 'object') {
      this.handleOpenWorldObject(peerId, raw.ow as Record<string, unknown>);
    }

    if (typeof raw.stateB64 === 'string' && raw.stateB64.length > 0) {
      const bytes = decodeBase64ToBytes(raw.stateB64);
      if (bytes && bytes.byteLength >= STATE_PACKET_MIN_BYTES) {
        this.handleStateBytes(peerId, bytes, fromSnapshot);
      }
    }

    if (fromSnapshot) {
      this.announcedPeers.add(peerId);
    } else if (!alreadyMember && this.initialSpawnDone && !this.announcedPeers.has(peerId)) {
      this.announcedPeers.add(peerId);
      const name = this.profiles.get(peerId)?.name ?? fallbackPeerName(peerId);
      this.callbacks.onPeerEvent?.(`${name} JOINED`);
    }
  }

  private applyPeerProfile(peerId: string, obj: Record<string, unknown>): void {
    const rawName =
      typeof obj.name === 'string' ? obj.name : typeof obj.n === 'string' ? obj.n : '';
    const existingProfile = this.profiles.get(peerId);
    const name = rawName
      ? sanitizeName(rawName, existingProfile?.name ?? fallbackPeerName(peerId))
      : existingProfile?.name ?? fallbackPeerName(peerId);

    const rawColor = obj.colorIdx ?? obj.c;
    const colorIdx =
      typeof rawColor === 'number' && Number.isFinite(rawColor)
        ? Math.abs(Math.trunc(rawColor)) % BIKE_PALETTES.length
        : existingProfile?.colorIdx ?? hashString(peerId) % BIKE_PALETTES.length;

    const rawAvatar = obj.avatarIdx ?? obj.a;
    const avatarIdx =
      typeof rawAvatar === 'number' && Number.isFinite(rawAvatar)
        ? normalizeAvatar(rawAvatar)
        : existingProfile?.avatarIdx ?? colorIdx % AVATAR_COUNT;

    const rawKos = obj.kos ?? obj.ko;
    const kos =
      typeof rawKos === 'number' && Number.isFinite(rawKos) && rawKos >= 0
        ? Math.trunc(rawKos)
        : existingProfile?.kos ?? 0;

    this.profiles.set(peerId, {
      name,
      colorIdx,
      avatarIdx,
      kos,
      updatedAt: monotonicNow(),
    });

    const peer = this.peers.get(peerId);
    if (peer) {
      peer.render.name = name;
      peer.render.colorIdx = colorIdx;
      peer.render.avatarIdx = avatarIdx;
      peer.render.kos = kos;
    }
  }

  private applyPeerCustomAvatar(peerId: string, raw: string | null): void {
    const valid = raw && isValidCustomAvatarDataUrl(raw) ? raw : null;
    if (valid !== null) {
      if (!this.customAvatars.has(peerId) && this.customAvatars.size >= MAX_CACHED_CUSTOM_AVATARS) {
        const oldestKey = this.customAvatars.keys().next().value;
        if (oldestKey !== undefined) {
          this.customAvatars.delete(oldestKey);
        }
      }
      this.customAvatars.set(peerId, valid);
    } else {
      this.customAvatars.delete(peerId);
    }

    const peer = this.peers.get(peerId);
    if (peer) {
      peer.customAvatar = valid;
    }
    this.callbacks.onRemoteCustomAvatar?.(peerId, valid);
  }

  private applyPeerCustomSkin(peerId: string, raw: unknown): void {
    const nextSkin = raw !== undefined && raw !== null ? unpackCustomSkin(raw) : null;
    const nextSig = customSkinSignature(nextSkin);
    const prevSig = this.customSkinSigs.get(peerId) ?? '';
    if (nextSig === prevSig) return;

    if (nextSkin) {
      if (!this.customSkins.has(peerId) && this.customSkins.size >= MAX_CACHED_CUSTOM_AVATARS) {
        const oldestKey = this.customSkins.keys().next().value;
        if (oldestKey !== undefined) {
          this.customSkins.delete(oldestKey);
          this.customSkinSigs.delete(oldestKey);
        }
      }
      this.customSkins.set(peerId, nextSkin);
      this.customSkinSigs.set(peerId, nextSig);
    } else {
      this.customSkins.delete(peerId);
      this.customSkinSigs.delete(peerId);
    }
    this.callbacks.onRemoteCustomSkin?.(peerId, nextSkin);
  }

  private handleStateBytes(peerId: string, payload: Uint8Array, fromSnapshot: boolean): void {
    if (payload.byteLength < STATE_PACKET_MIN_BYTES) return;

    const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
    const s = view.getFloat64(0, true);
    const x = view.getFloat32(8, true);
    const y = view.getFloat32(12, true);
    const speed = view.getFloat32(16, true);
    if (
      !Number.isFinite(s) ||
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      !Number.isFinite(speed)
    ) {
      return;
    }

    const vx = view.getInt16(20, true) / 100;
    const lean = view.getInt16(22, true) / 1000;
    const hp = clamp(view.getUint8(24), 0, 100);
    const flags = view.getUint8(25);
    const attackSideRaw = (flags >> 2) & 0x03;
    const attackSide: 0 | 1 | 2 = attackSideRaw === 1 || attackSideRaw === 2 ? attackSideRaw : 0;
    const nitroActive = (flags & (1 << 4)) !== 0;
    const wheelie = (flags & (1 << 5)) !== 0;
    const crashed = (flags & (1 << 6)) !== 0;
    const braking = (flags & (1 << 7)) !== 0;
    const attackPhase = view.getUint8(26) / 255;
    const seq = view.getUint8(27);
    const sentTs = view.getUint32(28, true);
    const arrivalMs = monotonicNow();

    const hasItemBits = payload.byteLength >= STATE_PACKET_BYTES;
    const wheelieCharge = hasItemBits ? view.getUint8(32) / 255 : wheelie ? 0.65 : 0;
    const itemBits = hasItemBits ? view.getUint8(33) : 0;
    const { weapon: weaponRaw, heldCode } = unpackRiderGear(flags, itemBits);
    const weapon = isWeaponType(weaponRaw) ? weaponRaw : 0;
    const heldItem = ITEMS[heldCode - 1]?.id ?? null;
    const magnetActive = (itemBits & (1 << 4)) !== 0;
    const turboShield = (itemBits & (1 << 5)) !== 0;
    const spinOut = (itemBits & (1 << 6)) !== 0;

    const cx = clamp(x, -100000, 100000);
    const cy = clamp(y, -64, 256);
    const cspeed = clamp(speed, -10, 120);
    const cvx = clamp(vx, -40, 40);
    const clean = clamp(lean, -1.5, 1.5);

    const existing = this.peers.get(peerId);
    if (existing) {
      if (!fromSnapshot && arrivalMs - existing.lastStateAt < 2000) {
        const diff = (seq - existing.lastSeq) & 0xff;
        if (diff === 0 || diff >= 128) {
          // Keep peer alive even if server re-broadcasts identical seq
          existing.lastStateAt = arrivalMs;
          return;
        }
      }

      const idleWakeup = !fromSnapshot && arrivalMs - existing.lastStateAt > IDLE_WAKEUP_RESET_MS;
      if (fromSnapshot || idleWakeup) {
        existing.stateClock.reset();
        existing.stateBuf.clear();
        existing.errS = 0;
        existing.errX = 0;
        existing.errY = 0;
        existing.wasExtrapState = false;
      }

      const sampleMs = fromSnapshot
        ? arrivalMs
        : existing.stateClock.ingestUint32(sentTs, arrivalMs);

      const snap: StateSnapshot = {
        s,
        x: cx,
        y: cy,
        speed: cspeed,
        vx: cvx,
        lean: clean,
        hp,
        weapon,
        attackSide,
        attackPhase,
        nitroActive,
        wheelie,
        crashed,
        braking,
        wheelieCharge,
        heldItem,
        magnetActive,
        turboShield,
        spinOut,
        seq,
        sentTs,
        sampleMs,
        arrivalMs,
      };

      // If peer teleported far away, flush old interpolation history to prevent warp smears
      if (Math.abs(s - existing.currSnap.s) > TELEPORT_SNAP_S) {
        existing.stateBuf.clear();
        existing.errS = 0;
        existing.errX = 0;
        existing.errY = 0;
        existing.wasExtrapState = false;
      }

      copySnapshot(existing.currSnap, snap);
      existing.stateBuf.push(snap);
      existing.hasLiveState = true;
      existing.lastSeq = seq;
      existing.lastStateAt = arrivalMs;
      return;
    }

    const stateClock = new PeerClockEstimator(ACTIVE_PUBLISH_MS, 42, 150);
    const sampleMs = fromSnapshot ? arrivalMs : stateClock.ingestUint32(sentTs, arrivalMs);

    const currSnap: StateSnapshot = {
      s,
      x: cx,
      y: cy,
      speed: cspeed,
      vx: cvx,
      lean: clean,
      hp,
      weapon,
      attackSide,
      attackPhase,
      nitroActive,
      wheelie,
      crashed,
      braking,
      wheelieCharge,
      heldItem,
      magnetActive,
      turboShield,
      spinOut,
      seq,
      sentTs,
      sampleMs,
      arrivalMs,
    };

    const stateBuf = new SnapshotBuffer<StateSnapshot>(16);
    stateBuf.push({ ...currSnap });

    const profile = this.profiles.get(peerId);
    const name = profile ? profile.name : fallbackPeerName(peerId);
    const colorIdx = profile ? profile.colorIdx : hashString(peerId) % BIKE_PALETTES.length;
    const avatarIdx = profile ? profile.avatarIdx : colorIdx % AVATAR_COUNT;
    const kos = profile ? profile.kos : 0;
    const pendingCustomAvatar = this.customAvatars.get(peerId) ?? null;

    const render: RiderRenderState = {
      id: peerId,
      name,
      isLocal: false,
      isBot: false,
      colorIdx,
      avatarIdx,
      s,
      x: cx,
      y: cy,
      speed: cspeed,
      vx: cvx,
      lean: clean,
      hp,
      nitro: nitroActive ? 80 : 50,
      weapon,
      attackSide,
      attackPhase,
      nitroActive,
      wheelie: wheelieCharge > 0.02 ? wheelieCharge : wheelie ? 1 : 0,
      crashed,
      crashTimer: 0,
      braking,
      invulnTimer: 0,
      wheelAngle: 0,
      kos,
      heldItem,
      heldItems: [],
      wheelieCharge,
      magnetTimer: magnetActive ? 1 : 0,
      turboShieldTimer: turboShield ? 1 : 0,
      spinOutTimer: spinOut ? 1.3 : 0,
      incomingLockName: null,
      stance: 'stand',
      sliding: false,
      rolling: false,
      emote: null,
      emoteSeq: 0,
      wandSlow: 0,
      wandCollapse: 0,
      wandCollapseElapsed: 0,
      wandHitStacks: 0,
    };

    const owClock = new PeerClockEstimator(OW_ACTIVE_PUBLISH_MS, 42, 150);
    const owBuf = new SnapshotBuffer<OpenWorldPose>(16);
    const pendingOw = this.openWorldPoses.get(peerId) ?? null;
    if (pendingOw) {
      pendingOw.sampleMs = owClock.ingestMonotonic(pendingOw.sentTs, pendingOw.arrivalMs);
      owBuf.push(pendingOw);
      render.freeRoam = pendingOw.freeRoam;
      render.onFoot = pendingOw.onFoot;
      if (pendingOw.wx !== undefined) render.worldX = pendingOw.wx;
      if (pendingOw.wy !== undefined) render.worldY = pendingOw.wy;
      if (pendingOw.ws !== undefined) render.worldS = pendingOw.ws;
      if (pendingOw.hd !== undefined) render.heading = pendingOw.hd;
      if (pendingOw.bvx !== undefined) render.worldVx = pendingOw.bvx;
      if (pendingOw.bvy !== undefined) render.worldVy = pendingOw.bvy;
      if (pendingOw.bvs !== undefined) render.worldVs = pendingOw.bvs;
      if (pendingOw.onFoot) {
        if (pendingOw.fx !== undefined) render.footWx = pendingOw.fx;
        if (pendingOw.fy !== undefined) render.footWy = pendingOw.fy;
        if (pendingOw.fs !== undefined) render.footWs = pendingOw.fs;
        if (pendingOw.fyaw !== undefined) render.footYaw = pendingOw.fyaw;
        if (pendingOw.fvx !== undefined) render.footVx = pendingOw.fvx;
        if (pendingOw.fvy !== undefined) render.footVy = pendingOw.fvy;
        if (pendingOw.fvs !== undefined) render.footVs = pendingOw.fvs;
        if (pendingOw.fg !== undefined) render.footGrounded = pendingOw.fg;
        if (pendingOw.wp !== undefined) render.footWalkPhase = pendingOw.wp;
        if (pendingOw.fb !== undefined) render.footBlock = pendingOw.fb;
        if (pendingOw.sw !== undefined) render.footSwing = pendingOw.sw;
        if (pendingOw.fanSwing) render.footFanSwing = true;
        render.stance = pendingOw.stance ?? 'stand';
        render.sliding = Boolean(pendingOw.sliding);
        render.rolling = Boolean(pendingOw.rolling);
        render.emote = pendingOw.emote ?? null;
        render.emoteSeq = pendingOw.emoteSeq ?? 0;
      } else {
        render.stance = 'stand';
        render.sliding = false;
        render.rolling = false;
        render.emote = null;
        render.emoteSeq = 0;
      }
    }

    const peer: RemotePeer = {
      id: peerId,
      hasLiveState: true,
      customAvatar: pendingCustomAvatar,
      stateClock,
      stateBuf,
      currSnap,
      owClock,
      owBuf,
      owTarget: pendingOw,
      parkedBike:
        pendingOw &&
        pendingOw.onFoot &&
        pendingOw.wx !== undefined &&
        pendingOw.wy !== undefined &&
        pendingOw.ws !== undefined
          ? {
              wx: pendingOw.wx,
              wy: pendingOw.wy,
              ws: wrapTrackS(pendingOw.ws),
              hd: normalizeAngle(pendingOw.hd ?? 0),
            }
          : null,
      errS: 0,
      errX: 0,
      errY: 0,
      wasExtrapState: false,
      errBikeWx: 0,
      errBikeWy: 0,
      errBikeWs: 0,
      wasExtrapBike: false,
      errFootWx: 0,
      errFootWy: 0,
      errFootWs: 0,
      wasExtrapFoot: false,
      lastSeq: seq,
      lastStateAt: arrivalMs,
      wandSlowTimer: 0,
      wandCollapseTimer: 0,
      wandCollapseElapsed: 0,
      wandHitStacks: 0,
      wandStackDecayTimer: 0,
      stance: render.stance ?? 'stand',
      sliding: Boolean(render.sliding),
      rolling: Boolean(render.rolling),
      emote: render.emote ?? null,
      emoteSeq: render.emoteSeq ?? 0,
      render,
    };
    this.peers.set(peerId, peer);

    if (pendingCustomAvatar !== null) {
      this.callbacks.onRemoteCustomAvatar?.(peerId, pendingCustomAvatar);
    }
    const pendingCustomSkin = this.customSkins.get(peerId) ?? null;
    if (pendingCustomSkin !== null) {
      this.callbacks.onRemoteCustomSkin?.(peerId, pendingCustomSkin);
    }

    if (this.lobbyBrowsing) {
      this.emitLobbyRooms();
    }

    if (fromSnapshot) {
      this.announcedPeers.add(peerId);
    } else if (!this.initialSpawnDone) {
      // If we were waiting briefly for the first state of an existing peer, spawn immediately
      const target = this.computeSpawnBehindLastPlayer();
      if (target) {
        this.initialSpawnDone = true;
        this.fallbackSpawnDeadlineMs = null;
        this.callbacks.onInitialPackSpawn(target);
      }
      this.announcedPeers.add(peerId);
    } else if (!this.announcedPeers.has(peerId)) {
      this.announcedPeers.add(peerId);
      this.callbacks.onPeerEvent?.(`${name} JOINED`);
    }
  }

  private clearPeerOpenWorld(peer: RemotePeer): void {
    peer.owTarget = null;
    peer.owBuf.clear();
    peer.owClock.reset();
    peer.parkedBike = null;
    peer.errBikeWx = 0;
    peer.errBikeWy = 0;
    peer.errBikeWs = 0;
    peer.wasExtrapBike = false;
    peer.errFootWx = 0;
    peer.errFootWy = 0;
    peer.errFootWs = 0;
    peer.wasExtrapFoot = false;
    peer.stance = 'stand';
    peer.sliding = false;
    peer.rolling = false;
    peer.emote = null;
    peer.emoteSeq = 0;
    const r = peer.render;
    r.freeRoam = false;
    r.onFoot = false;
    r.worldX = undefined;
    r.worldY = undefined;
    r.worldS = undefined;
    r.worldVx = undefined;
    r.worldVy = undefined;
    r.worldVs = undefined;
    r.heading = undefined;
    r.footWx = undefined;
    r.footWy = undefined;
    r.footWs = undefined;
    r.footVx = undefined;
    r.footVy = undefined;
    r.footVs = undefined;
    r.footGrounded = undefined;
    r.footYaw = undefined;
    r.footWalkPhase = undefined;
    r.footBlock = undefined;
    r.footSwing = undefined;
    r.footFanSwing = undefined;
    r.stance = 'stand';
    r.sliding = false;
    r.rolling = false;
    r.emote = null;
    r.emoteSeq = 0;
  }

  private handleOpenWorldObject(peerId: string, obj: Record<string, unknown>): void {
    const freeRoam = Boolean(obj.f ?? obj.freeRoam);
    const onFoot = Boolean(obj.of ?? obj.onFoot);
    if (!freeRoam && !onFoot) {
      this.openWorldPoses.delete(peerId);
      const peer = this.peers.get(peerId);
      if (peer) this.clearPeerOpenWorld(peer);
      return;
    }

    const num = (v: unknown, lo: number, hi: number): number | undefined =>
      typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : undefined;

    const nowMs = monotonicNow();
    const sentTs = typeof obj.ts === 'number' && Number.isFinite(obj.ts) && obj.ts > 0 ? obj.ts : undefined;
    const pose: OpenWorldPose = {
      freeRoam: freeRoam || onFoot,
      onFoot,
      wx: num(obj.wx, -100_000, 100_000),
      wy: num(obj.wy, -128, 512),
      ws: typeof obj.ws === 'number' && Number.isFinite(obj.ws) ? wrapTrackS(obj.ws) : undefined,
      hd:
        typeof obj.hd === 'number' && Number.isFinite(obj.hd)
          ? normalizeAngle(obj.hd)
          : undefined,
      bvx: num(obj.bvx, -120, 120),
      bvy: num(obj.bvy, -60, 60),
      bvs: num(obj.bvs, -120, 120),
      fx: num(obj.fx, -100_000, 100_000),
      fy: num(obj.fy, -128, 512),
      fs: typeof obj.fs === 'number' && Number.isFinite(obj.fs) ? wrapTrackS(obj.fs) : undefined,
      fyaw:
        typeof obj.fyaw === 'number' && Number.isFinite(obj.fyaw)
          ? normalizeAngle(obj.fyaw)
          : undefined,
      fvx: num(obj.fvx, -30, 30),
      fvy: num(obj.fvy, -40, 30),
      fvs: num(obj.fvs, -30, 30),
      fg: obj.fg !== undefined ? Boolean(obj.fg) : undefined,
      wp: typeof obj.wp === 'number' && Number.isFinite(obj.wp) ? obj.wp : undefined,
      fb:
        typeof obj.fb === 'number' && Number.isFinite(obj.fb)
          ? clamp(Math.trunc(obj.fb), 1, 10)
          : undefined,
      sw: num(obj.sw, 0, 1),
      fanSwing: onFoot && obj.fan === 1,
      stance: onFoot ? parseWireStance(obj.stn) : 'stand',
      sliding: onFoot && obj.sld === 1,
      rolling: onFoot && obj.rll === 1,
      emote: onFoot && isValidEmoteId(obj.emo) ? obj.emo : null,
      emoteSeq: onFoot ? parseWireEmoteSeq(obj.eseq) : 0,
      wslow: num(obj.wslow, 0, 1),
      wcol: num(obj.wcol, 0, WAND_COLLAPSE_DURATION),
      wstk:
        typeof obj.wstk === 'number' && Number.isFinite(obj.wstk)
          ? clamp(Math.trunc(obj.wstk), 0, WAND_STACK_THRESHOLD)
          : undefined,
      sentTs,
      sampleMs: nowMs,
      arrivalMs: nowMs,
    };

    const prevPose = this.openWorldPoses.get(peerId) ?? null;
    const peer = this.peers.get(peerId);
    if (peer) {
      peer.lastStateAt = nowMs;
      if (pose.wcol !== undefined) {
        peer.wandCollapseElapsed = pose.wcol;
        peer.wandCollapseTimer = Math.max(0.05, WAND_COLLAPSE_DURATION - pose.wcol);
        peer.wandSlowTimer = 0;
      } else if (pose.wslow !== undefined && pose.wslow > 0.01 && peer.wandCollapseTimer <= 0) {
        peer.wandSlowTimer = Math.max(peer.wandSlowTimer, pose.wslow * WAND_SLOW_DURATION);
      }
      if (pose.wstk !== undefined) {
        peer.wandHitStacks = pose.wstk;
        peer.wandStackDecayTimer = WAND_STACK_WINDOW;
      }

      // Flush interpolation buffer cleanly on dismount/remount transitions or long idle wakeups
      const modeSwitched = prevPose !== null && prevPose.onFoot !== pose.onFoot;
      const idleWakeup = prevPose !== null && nowMs - prevPose.arrivalMs > IDLE_WAKEUP_RESET_MS;
      if (modeSwitched || idleWakeup) {
        if (idleWakeup) {
          peer.owClock.reset();
        }
        peer.owBuf.clear();
        peer.errBikeWx = 0;
        peer.errBikeWy = 0;
        peer.errBikeWs = 0;
        peer.wasExtrapBike = false;
        peer.errFootWx = 0;
        peer.errFootWy = 0;
        peer.errFootWs = 0;
        peer.wasExtrapFoot = false;
      }

      pose.sampleMs = peer.owClock.ingestMonotonic(sentTs, nowMs);

      // Legacy fallback: only estimate velocity when sender did not include explicit velocities,
      // and always use mapped sampleMs (immune to WebSocket arrival bursts).
      const sampleDtSec = prevPose && !modeSwitched ? (pose.sampleMs - prevPose.sampleMs) / 1000 : 0;
      if (pose.onFoot) {
        if (
          pose.fvx === undefined &&
          prevPose &&
          prevPose.onFoot &&
          sampleDtSec >= 0.025 &&
          sampleDtSec <= 0.45 &&
          pose.fx !== undefined &&
          prevPose.fx !== undefined &&
          pose.fs !== undefined &&
          prevPose.fs !== undefined
        ) {
          const fdx = pose.fx - prevPose.fx;
          const fds = signedTrackDelta(pose.fs, prevPose.fs);
          const dist = Math.hypot(fdx, fds);
          if (dist <= OW_SNAP_DIST && dist / sampleDtSec >= STOP_LEAD_SPEED) {
            pose.fvx = clamp(fdx / sampleDtSec, -16, 16);
            pose.fvs = clamp(fds / sampleDtSec, -16, 16);
            pose.fvy =
              pose.fy !== undefined && prevPose.fy !== undefined
                ? clamp((pose.fy - prevPose.fy) / sampleDtSec, -32, 16)
                : 0;
          } else {
            pose.fvx = 0;
            pose.fvy = 0;
            pose.fvs = 0;
          }
        }

        if (pose.wx !== undefined && pose.wy !== undefined && pose.ws !== undefined) {
          const hd = pose.hd ?? peer.parkedBike?.hd ?? 0;
          if (!peer.parkedBike) {
            peer.parkedBike = { wx: pose.wx, wy: pose.wy, ws: pose.ws, hd };
          } else {
            const moved = Math.hypot(
              pose.wx - peer.parkedBike.wx,
              signedTrackDelta(pose.ws, peer.parkedBike.ws)
            );
            const dy = Math.abs(pose.wy - peer.parkedBike.wy);
            if (moved > PARKED_BIKE_LOCK_EPS || dy > PARKED_BIKE_LOCK_EPS) {
              peer.parkedBike.wx = pose.wx;
              peer.parkedBike.wy = pose.wy;
              peer.parkedBike.ws = pose.ws;
              peer.parkedBike.hd = hd;
            }
          }
        }
      } else {
        peer.parkedBike = null;
        if (
          pose.bvx === undefined &&
          prevPose &&
          !prevPose.onFoot &&
          sampleDtSec >= 0.025 &&
          sampleDtSec <= 0.45 &&
          pose.wx !== undefined &&
          prevPose.wx !== undefined &&
          pose.ws !== undefined &&
          prevPose.ws !== undefined
        ) {
          const bdx = pose.wx - prevPose.wx;
          const bds = signedTrackDelta(pose.ws, prevPose.ws);
          const dist = Math.hypot(bdx, bds);
          if (dist <= OW_SNAP_DIST && dist / sampleDtSec >= STOP_LEAD_SPEED) {
            pose.bvx = clamp(bdx / sampleDtSec, -90, 90);
            pose.bvs = clamp(bds / sampleDtSec, -90, 90);
            pose.bvy =
              pose.wy !== undefined && prevPose.wy !== undefined
                ? clamp((pose.wy - prevPose.wy) / sampleDtSec, -40, 40)
                : 0;
          } else {
            pose.bvx = 0;
            pose.bvy = 0;
            pose.bvs = 0;
          }
        }
      }

      // Teleport guard: flush old OW buffer if peer jumped far
      if (prevPose && !modeSwitched) {
        const jumpDist = pose.onFoot
          ? pose.fx !== undefined &&
            prevPose.fx !== undefined &&
            pose.fs !== undefined &&
            prevPose.fs !== undefined
            ? Math.hypot(pose.fx - prevPose.fx, signedTrackDelta(pose.fs, prevPose.fs))
            : 0
          : pose.wx !== undefined &&
              prevPose.wx !== undefined &&
              pose.ws !== undefined &&
              prevPose.ws !== undefined
            ? Math.hypot(pose.wx - prevPose.wx, signedTrackDelta(pose.ws, prevPose.ws))
            : 0;
        if (jumpDist > OW_SNAP_DIST) {
          peer.owBuf.clear();
          peer.errBikeWx = 0;
          peer.errBikeWy = 0;
          peer.errBikeWs = 0;
          peer.errFootWx = 0;
          peer.errFootWy = 0;
          peer.errFootWs = 0;
          peer.wasExtrapBike = false;
          peer.wasExtrapFoot = false;
        }
      }

      peer.owTarget = pose;
      peer.owBuf.push(pose);
      if (pose.fb !== undefined) {
        peer.render.footBlock = pose.fb;
      }
      if (pose.sw !== undefined && pose.sw > (peer.render.footSwing ?? 0)) {
        peer.render.footSwing = pose.sw;
      }
      if (pose.onFoot) {
        peer.stance = pose.stance ?? 'stand';
        peer.sliding = Boolean(pose.sliding);
        peer.rolling = Boolean(pose.rolling);
        peer.emote = pose.emote ?? null;
        peer.emoteSeq = pose.emoteSeq ?? 0;
      } else {
        peer.stance = 'stand';
        peer.sliding = false;
        peer.rolling = false;
        peer.emote = null;
        peer.emoteSeq = 0;
      }
      peer.render.stance = peer.stance;
      peer.render.sliding = peer.sliding;
      peer.render.rolling = peer.rolling;
      peer.render.emote = peer.emote;
      peer.render.emoteSeq = peer.emoteSeq;
    }
    this.openWorldPoses.set(peerId, pose);
  }

  private handleServerEventEnvelope(msg: Record<string, unknown>): void {
    const sender = typeof msg.from === 'string' ? msg.from : '';
    if (sender === this.clientId) return;

    const kind = typeof msg.kind === 'string' ? msg.kind : '';
    const st = typeof msg.st === 'number' && Number.isFinite(msg.st) ? msg.st : undefined;
    const rawPayload = msg.payload;
    if (!rawPayload || typeof rawPayload !== 'object') return;

    const payloadObj: Record<string, unknown> = { ...(rawPayload as Record<string, unknown>) };
    if (typeof payloadObj.from !== 'string' && sender) {
      payloadObj.from = sender;
    }
    if (typeof payloadObj.ts !== 'number' && st !== undefined) {
      payloadObj.ts = st;
    }
    if (typeof payloadObj.t !== 'string') {
      if (kind === 'hit') payloadObj.t = 'hit';
      else if (kind === 'vox') payloadObj.t = 'vox';
      else if (kind === 'weather') payloadObj.t = 'weather_sync';
    }

    this.handleEventObject(payloadObj);
  }

  private handleEventObject(obj: Record<string, unknown>): void {
    if (obj.t === 'hit') {
      if (typeof obj.from !== 'string' || obj.from === this.clientId) return;
      if (typeof obj.to !== 'string' || obj.to.length === 0) return;

      const rawWeapon = Number(obj.weapon);
      const weapon = isWeaponType(rawWeapon) ? rawWeapon : 0;
      const wandStacks =
        typeof obj.wandStacks === 'number' && Number.isFinite(obj.wandStacks)
          ? clamp(Math.trunc(obj.wandStacks), 0, WAND_STACK_THRESHOLD)
          : undefined;
      const wandCollapse = typeof obj.wandCollapse === 'boolean' ? obj.wandCollapse : undefined;

      // Also sync AV wand slow/collapse animations on third-party remote peers in the room
      if (obj.to !== this.clientId) {
        if (weapon === 7) {
          const peer = this.peers.get(obj.to);
          if (peer) {
            this.applyWandHitToPeer(peer, wandCollapse, wandStacks);
          }
        }
        return;
      }

      const isWand = weapon === 7;
      const dmg = isWand
        ? 0
        : typeof obj.dmg === 'number' && Number.isFinite(obj.dmg)
          ? clamp(obj.dmg, 0, 200)
          : 0;
      const knockX =
        typeof obj.knockX === 'number' && Number.isFinite(obj.knockX)
          ? clamp(obj.knockX, -30, 30)
          : 0;
      const side: 1 | 2 = obj.side === 1 ? 1 : 2;
      const s = typeof obj.s === 'number' && Number.isFinite(obj.s) ? obj.s : 0;
      const x = typeof obj.x === 'number' && Number.isFinite(obj.x) ? obj.x : 0;
      const fromName =
        typeof obj.fromName === 'string' && obj.fromName.trim().length > 0
          ? sanitizeName(obj.fromName, fallbackPeerName(obj.from))
          : this.profiles.get(obj.from)?.name ?? fallbackPeerName(obj.from);
      const ts = typeof obj.ts === 'number' && Number.isFinite(obj.ts) ? obj.ts : Date.now();

      this.callbacks.onIncomingHit({
        t: 'hit',
        from: obj.from,
        fromName,
        to: this.clientId,
        dmg,
        side,
        weapon,
        knockX,
        ko: isWand ? false : Boolean(obj.ko),
        s,
        x,
        ts,
        ...(wandStacks !== undefined ? { wandStacks } : {}),
        ...(wandCollapse !== undefined ? { wandCollapse } : {}),
      });
      return;
    }

    if (obj.t === 'vox') {
      if (typeof obj.from !== 'string' || obj.from === this.clientId) return;
      if (obj.op !== 'set' && obj.op !== 'del') return;
      if (
        typeof obj.gx !== 'number' ||
        typeof obj.gy !== 'number' ||
        typeof obj.gz !== 'number' ||
        !Number.isFinite(obj.gx) ||
        !Number.isFinite(obj.gy) ||
        !Number.isFinite(obj.gz)
      ) {
        return;
      }
      const b = typeof obj.b === 'number' && Number.isFinite(obj.b) ? Math.trunc(obj.b) : undefined;
      const ownerId =
        typeof obj.ownerId === 'string' && obj.ownerId.length > 0
          ? obj.ownerId.slice(0, 48)
          : undefined;
      const ownerName =
        typeof obj.ownerName === 'string' && obj.ownerName.trim().length > 0
          ? sanitizeName(obj.ownerName, fallbackPeerName(obj.from))
          : undefined;
      this.callbacks.onVoxelEvent?.({
        t: 'vox',
        from: obj.from,
        op: obj.op,
        gx: Math.trunc(obj.gx),
        gy: Math.trunc(obj.gy),
        gz: Math.trunc(obj.gz),
        b,
        ownerId,
        ownerName,
        ts: typeof obj.ts === 'number' && Number.isFinite(obj.ts) ? obj.ts : Date.now(),
      });
      return;
    }

    if (obj.t === 'weather_sync') {
      this.dispatchWeatherSyncObject(obj, false);
      return;
    }

    if (
      obj.t === 'item_pick' ||
      obj.t === 'item_use' ||
      obj.t === 'item_hit' ||
      obj.t === 'item_miss'
    ) {
      if (typeof obj.from !== 'string' || obj.from === this.clientId) return;
      if (!isValidItemType(obj.item)) return;

      const fromName =
        typeof obj.fromName === 'string' && obj.fromName.trim().length > 0
          ? sanitizeName(obj.fromName, fallbackPeerName(obj.from))
          : this.profiles.get(obj.from)?.name ?? fallbackPeerName(obj.from);
      const s = typeof obj.s === 'number' && Number.isFinite(obj.s) ? obj.s : 0;
      const x = typeof obj.x === 'number' && Number.isFinite(obj.x) ? clamp(obj.x, -12, 12) : 0;
      const ts = typeof obj.ts === 'number' && Number.isFinite(obj.ts) ? obj.ts : Date.now();

      const ev: ItemNetEvent = {
        t: obj.t,
        from: obj.from,
        fromName,
        item: obj.item,
        s,
        x,
        ts,
      };
      if (typeof obj.to === 'string' && obj.to.length > 0) ev.to = obj.to;
      if (typeof obj.toName === 'string' && obj.toName.trim().length > 0) {
        ev.toName = sanitizeName(obj.toName, '');
      }
      if (typeof obj.dmg === 'number' && Number.isFinite(obj.dmg)) {
        ev.dmg = clamp(obj.dmg, 0, 200);
      }
      if (typeof obj.knockX === 'number' && Number.isFinite(obj.knockX)) {
        ev.knockX = clamp(obj.knockX, -40, 40);
      }
      if (typeof obj.ko === 'boolean') ev.ko = obj.ko;
      if (typeof obj.seed === 'number' && Number.isFinite(obj.seed)) ev.seed = obj.seed;

      this.callbacks.onItemEvent?.(ev);
      return;
    }

    if (obj.t === 'skill_cast' || obj.t === 'skill_hit') {
      if (typeof obj.from !== 'string' || obj.from === this.clientId) return;
      if (!isValidAbilityId(obj.ability)) return;

      const fromName =
        typeof obj.fromName === 'string' && obj.fromName.trim().length > 0
          ? sanitizeName(obj.fromName, fallbackPeerName(obj.from))
          : this.profiles.get(obj.from)?.name ?? fallbackPeerName(obj.from);
      const ox = typeof obj.ox === 'number' && Number.isFinite(obj.ox) ? obj.ox : 0;
      const oy = typeof obj.oy === 'number' && Number.isFinite(obj.oy) ? obj.oy : 0;
      const oz = typeof obj.oz === 'number' && Number.isFinite(obj.oz) ? wrapTrackS(obj.oz) : 0;
      const tx = typeof obj.tx === 'number' && Number.isFinite(obj.tx) ? obj.tx : ox;
      const ty = typeof obj.ty === 'number' && Number.isFinite(obj.ty) ? obj.ty : oy;
      const tz = typeof obj.tz === 'number' && Number.isFinite(obj.tz) ? wrapTrackS(obj.tz) : oz;
      const ts = typeof obj.ts === 'number' && Number.isFinite(obj.ts) ? obj.ts : Date.now();

      const ev: SkillNetEvent = {
        t: obj.t,
        from: obj.from,
        fromName,
        ability: obj.ability,
        ox,
        oy,
        oz,
        tx,
        ty,
        tz,
        ts,
      };
      if (typeof obj.to === 'string' && obj.to.length > 0) ev.to = obj.to;
      if (typeof obj.dmg === 'number' && Number.isFinite(obj.dmg)) {
        ev.dmg = clamp(obj.dmg, 0, 260);
      }
      if (typeof obj.knockX === 'number' && Number.isFinite(obj.knockX)) {
        ev.knockX = clamp(obj.knockX, -45, 45);
      }
      if (typeof obj.ko === 'boolean') ev.ko = obj.ko;
      if (typeof obj.seed === 'number' && Number.isFinite(obj.seed)) ev.seed = obj.seed;

      this.callbacks.onSkillEvent?.(ev);
      return;
    }

    if (
      obj.t === 'relic_start' ||
      obj.t === 'relic_state' ||
      obj.t === 'relic_join' ||
      obj.t === 'relic_dmg' ||
      obj.t === 'relic_heal' ||
      obj.t === 'relic_wave_clear' ||
      obj.t === 'relic_stop'
    ) {
      if (typeof obj.from !== 'string' || obj.from === this.clientId) return;
      if (typeof obj.runId !== 'string' || obj.runId.length === 0) return;

      const fromName =
        typeof obj.fromName === 'string' && obj.fromName.trim().length > 0
          ? sanitizeName(obj.fromName, fallbackPeerName(obj.from))
          : this.profiles.get(obj.from)?.name ?? fallbackPeerName(obj.from);
      const ts = typeof obj.ts === 'number' && Number.isFinite(obj.ts) ? obj.ts : Date.now();
      const ev: RelicNetEvent = {
        t: obj.t,
        from: obj.from,
        fromName,
        runId: obj.runId.slice(0, 48),
        ts,
      };
      if (typeof obj.hostId === 'string') ev.hostId = obj.hostId.slice(0, 48);
      if (typeof obj.hostName === 'string') ev.hostName = sanitizeName(obj.hostName, fromName);
      if (typeof obj.wx === 'number' && Number.isFinite(obj.wx)) ev.wx = obj.wx;
      if (typeof obj.wy === 'number' && Number.isFinite(obj.wy)) ev.wy = obj.wy;
      if (typeof obj.ws === 'number' && Number.isFinite(obj.ws)) ev.ws = wrapTrackS(obj.ws);
      if (
        obj.phase === 'idle' ||
        obj.phase === 'countdown' ||
        obj.phase === 'fighting' ||
        obj.phase === 'upgrading' ||
        obj.phase === 'gameover'
      ) {
        ev.phase = obj.phase;
      }
      if (typeof obj.wave === 'number' && Number.isFinite(obj.wave)) {
        ev.wave = Math.max(0, Math.floor(obj.wave));
      }
      if (typeof obj.relicHp === 'number' && Number.isFinite(obj.relicHp)) {
        ev.relicHp = Math.max(0, obj.relicHp);
      }
      if (typeof obj.relicMaxHp === 'number' && Number.isFinite(obj.relicMaxHp)) {
        ev.relicMaxHp = Math.max(1, obj.relicMaxHp);
      }
      if (typeof obj.score === 'number' && Number.isFinite(obj.score)) {
        ev.score = Math.max(0, Math.floor(obj.score));
      }
      if (typeof obj.kills === 'number' && Number.isFinite(obj.kills)) {
        ev.kills = Math.max(0, Math.floor(obj.kills));
      }
      if (typeof obj.pending === 'number' && Number.isFinite(obj.pending)) {
        ev.pending = Math.max(0, Math.floor(obj.pending));
      }
      if (typeof obj.coopCount === 'number' && Number.isFinite(obj.coopCount)) {
        ev.coopCount = clamp(Math.floor(obj.coopCount), 1, 16);
      }
      if (typeof obj.enemyId === 'number' && Number.isFinite(obj.enemyId)) {
        ev.enemyId = Math.floor(obj.enemyId);
      }
      if (typeof obj.dmg === 'number' && Number.isFinite(obj.dmg)) {
        ev.dmg = clamp(obj.dmg, 0, 1500);
      }
      if (typeof obj.isCrit === 'boolean') ev.isCrit = obj.isCrit;
      if (typeof obj.slowFactor === 'number' && Number.isFinite(obj.slowFactor)) {
        ev.slowFactor = clamp(obj.slowFactor, 0.15, 1);
      }
      if (typeof obj.slowDur === 'number' && Number.isFinite(obj.slowDur)) {
        ev.slowDur = clamp(obj.slowDur, 0, 8);
      }
      if (typeof obj.pullX === 'number' && Number.isFinite(obj.pullX)) ev.pullX = obj.pullX;
      if (typeof obj.pullZ === 'number' && Number.isFinite(obj.pullZ)) ev.pullZ = obj.pullZ;
      if (typeof obj.pullStrength === 'number' && Number.isFinite(obj.pullStrength)) {
        ev.pullStrength = clamp(obj.pullStrength, -40, 40);
      }
      if (typeof obj.knockback === 'number' && Number.isFinite(obj.knockback)) {
        ev.knockback = clamp(obj.knockback, 0, 40);
      }
      if (typeof obj.amount === 'number' && Number.isFinite(obj.amount)) {
        ev.amount = clamp(obj.amount, 0, 1000);
      }
      if (typeof obj.bonusCoins === 'number' && Number.isFinite(obj.bonusCoins)) {
        ev.bonusCoins = clamp(Math.floor(obj.bonusCoins), 0, 5000);
      }
      if (Array.isArray(obj.enemies)) {
        const list: RelicEnemySyncTuple[] = [];
        for (let i = 0; i < obj.enemies.length && i < 48; i++) {
          const item = obj.enemies[i];
          if (Array.isArray(item) && item.length >= 7) {
            const nums = item
              .slice(0, 7)
              .map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0));
            list.push([nums[0], nums[1], nums[2], nums[3], nums[4], nums[5], nums[6]]);
          }
        }
        ev.enemies = list;
      }

      this.callbacks.onRelicEvent?.(ev);
    }
  }

  private dispatchWeatherSyncObject(raw: Record<string, unknown>, isSnapshot: boolean): void {
    const obj =
      raw.payload && typeof raw.payload === 'object'
        ? (raw.payload as Record<string, unknown>)
        : raw;
    if (!isValidWeatherId(obj.weather)) return;

    const from = typeof obj.from === 'string' && obj.from ? obj.from : 'server';
    if (!isSnapshot && from === this.clientId) return;

    const durationMs =
      typeof obj.durationMs === 'number' && Number.isFinite(obj.durationMs)
        ? clamp(Math.round(obj.durationMs), 1_000, 3_600_000)
        : WEATHER_MANUAL_HOLD_MS;
    const ts = typeof obj.ts === 'number' && Number.isFinite(obj.ts) ? obj.ts : this.serverNowMs();
    if (isSnapshot && ts + durationMs <= this.serverNowMs()) return;

    const fromName =
      typeof obj.fromName === 'string' && obj.fromName.trim().length > 0
        ? sanitizeName(obj.fromName, fallbackPeerName(from))
        : this.profiles.get(from)?.name ?? fallbackPeerName(from);

    this.callbacks.onWeatherEvent?.({
      t: 'weather_sync',
      from,
      fromName,
      weather: obj.weather,
      durationMs,
      ts,
    });
  }

  // ---- Peer Lifecycle & Pack Spawn ----

  private clearAllRemoteState(notifyCosmetics: boolean): void {
    if (notifyCosmetics) {
      for (const peerId of this.customAvatars.keys()) {
        this.callbacks.onRemoteCustomAvatar?.(peerId, null);
      }
      for (const peerId of this.customSkins.keys()) {
        this.callbacks.onRemoteCustomSkin?.(peerId, null);
      }
    }
    this.roomMemberIds.clear();
    this.announcedPeers.clear();
    this.peers.clear();
    this.profiles.clear();
    this.openWorldPoses.clear();
    this.customAvatars.clear();
    this.customSkins.clear();
    this.customSkinSigs.clear();
    this.remoteList.length = 0;
  }

  private removePeerInternal(peerId: string, emitToast: boolean): void {
    const existing = this.peers.get(peerId);
    const existingProfile = this.profiles.get(peerId);
    const wasPresent = this.roomMemberIds.delete(peerId) || existing !== undefined;

    this.announcedPeers.delete(peerId);
    this.peers.delete(peerId);
    this.profiles.delete(peerId);
    this.openWorldPoses.delete(peerId);

    if (this.customAvatars.delete(peerId)) {
      this.callbacks.onRemoteCustomAvatar?.(peerId, null);
    }
    if (this.customSkins.delete(peerId)) {
      this.customSkinSigs.delete(peerId);
      this.callbacks.onRemoteCustomSkin?.(peerId, null);
    } else {
      this.customSkinSigs.delete(peerId);
    }

    if (wasPresent) {
      if (this.lobbyBrowsing) {
        this.emitLobbyRooms();
      }
      if (emitToast && this.initialSpawnDone) {
        const displayName =
          existing?.render.name ?? existingProfile?.name ?? fallbackPeerName(peerId);
        this.callbacks.onPeerEvent?.(`${displayName} LEFT`);
      }
    }
  }

  private triggerImmediateOrFallbackPackSpawn(snapshotPeerCount: number): void {
    const target = this.computeSpawnBehindLastPlayer();
    if (target) {
      this.initialSpawnDone = true;
      this.fallbackSpawnDeadlineMs = null;
      this.callbacks.onInitialPackSpawn(target);
      return;
    }
    if (snapshotPeerCount > 0) {
      // Peers exist in room but hadn't published their first binary state yet; wait briefly
      this.initialSpawnDone = false;
      this.fallbackSpawnDeadlineMs = monotonicNow() + FALLBACK_SPAWN_WAIT_MS;
    } else {
      this.initialSpawnDone = true;
      this.fallbackSpawnDeadlineMs = null;
    }
  }

  private checkFallbackPackSpawn(clockMs: number): void {
    if (this.initialSpawnDone || this.fallbackSpawnDeadlineMs === null) return;
    if (clockMs >= this.fallbackSpawnDeadlineMs) {
      this.initialSpawnDone = true;
      this.fallbackSpawnDeadlineMs = null;
      const target = this.computeSpawnBehindLastPlayer();
      if (target) {
        this.callbacks.onInitialPackSpawn(target);
      }
    }
  }

  private resetLocalPublishTracking(): void {
    this.lastStatePublishMs = -Infinity;
    this.lastOwPublishMs = -Infinity;
    this.hasSentState = false;
    this.hasSentOw = false;
    this.prevLocalMoving = false;
    this.prevLocalOwActive = false;
    this.prevLocalOnFoot = false;
    this.prevLocalOwBikeMoving = false;
    this.prevLocalOwFootMoving = false;
    this.prevLocalFootGrounded = true;
    this.prevLocalOwWx = Number.NaN;
    this.prevLocalOwWy = Number.NaN;
    this.prevLocalOwWs = Number.NaN;
    this.prevLocalOwHd = Number.NaN;
    this.prevLocalFootWx = Number.NaN;
    this.prevLocalFootWy = Number.NaN;
    this.prevLocalFootWs = Number.NaN;
    this.prevLocalFootYaw = Number.NaN;
    this.prevLocalFootBlock = -1;
    this.prevLocalFootSwing = 0;
    this.prevLocalFootFanSwing = false;
    this.prevLocalStance = 'stand';
    this.prevLocalSliding = false;
    this.prevLocalRolling = false;
    this.prevLocalEmote = null;
    this.prevLocalEmoteSeq = 0;
    this.prevLocalWandSlow = false;
    this.prevLocalWandCollapse = false;
    this.prevLocalWandStacks = 0;
    this.seq = 0;
  }

  private serverNowMs(): number {
    return Date.now() + this._serverClockOffsetMs;
  }

  private resolveClockMs(nowMs: number): number {
    const mono = monotonicNow();
    return Number.isFinite(nowMs) && Math.abs(nowMs - mono) < 5000 ? nowMs : mono;
  }

  private setStatus(next: ConnectionStatus): void {
    if (this.status === next) return;
    this.status = next;
    this.callbacks.onStatus(next);
  }

  private emitRoomInfo(): void {
    this.callbacks.onRoomInfoChange?.(this.getRoomInfo());
  }

  private emitLobbyRooms(): void {
    this.callbacks.onLobbyRoomsChange?.(this.getLobbyRooms());
  }

  // ---- Adaptive Jitter-Buffered Hermite Interpolation & Damped Extrapolation ----

  private integrateRemotePeer(peer: RemotePeer, clockMs: number, dt: number): void {
    const r = peer.render;
    const ow = peer.owTarget;
    const isOnFoot = Boolean(ow && ow.onFoot);
    const errDecay = Math.exp(-ERROR_DECAY_RATE * dt);

    // 1. Highway state: adaptive jitter buffer + chord-clamped Cubic Hermite spline
    const stateRenderMs = peer.stateClock.getRenderTimeMs(clockMs, dt);
    const sq = this._stateQuery;
    const hasStateBracket = peer.stateBuf.query(stateRenderMs, sq);
    const snap = hasStateBracket ? sq.next : peer.currSnap;
    const prevS = hasStateBracket ? sq.prev : snap;

    let baseS = snap.s;
    let baseX = clamp(snap.x, -11.2, 11.2);
    let baseY = snap.y;
    let baseSpeed = isOnFoot ? 0 : snap.speed;
    let baseVx = isOnFoot ? 0 : snap.vx;
    let baseLean = snap.lean;
    let isExtrapState = false;

    if (hasStateBracket) {
      if (sq.mode === 'interp') {
        const u = sq.u;
        const spanSec = sq.dtSec;
        if (Math.abs(snap.s - prevS.s) > TELEPORT_SNAP_S) {
          baseS = snap.s;
          baseX = clamp(snap.x, -11.2, 11.2);
          baseY = snap.y;
          baseSpeed = isOnFoot ? 0 : snap.speed;
          baseVx = isOnFoot ? 0 : snap.vx;
          baseLean = snap.lean;
          peer.errS = 0;
          peer.errX = 0;
          peer.errY = 0;
        } else {
          // Exact road arc-length derivative: ds/dt = speed / roadTangentLength(s)
          const ds0 = isOnFoot ? 0 : prevS.speed / roadTangentLength(prevS.s);
          const ds1 = isOnFoot ? 0 : snap.speed / roadTangentLength(snap.s);
          evalClampedHermite(prevS.s, ds0, snap.s, ds1, spanSec, u, this._hermOut);
          baseS = this._hermOut.pos;
          const interpDsRate = this._hermOut.vel;

          const x0 = clamp(prevS.x, -11.2, 11.2);
          const x1 = clamp(snap.x, -11.2, 11.2);
          const vx0 = isOnFoot ? 0 : prevS.vx;
          const vx1 = isOnFoot ? 0 : snap.vx;
          evalClampedHermite(x0, vx0, x1, vx1, spanSec, u, this._hermOut);
          baseX = clamp(this._hermOut.pos, -11.2, 11.2);
          baseVx = isOnFoot ? 0 : this._hermOut.vel;

          // Linear/smooth Y (jumps follow smooth parabolic arc across 30Hz snapshots)
          const yAvg = (snap.y - prevS.y) / spanSec;
          evalClampedHermite(prevS.y, yAvg, snap.y, yAvg, spanSec, u, this._hermOut);
          baseY = Math.max(0, this._hermOut.pos);

          const linSpeed = prevS.speed + (snap.speed - prevS.speed) * u;
          baseSpeed = isOnFoot
            ? 0
            : Math.abs(linSpeed) < STOP_LEAD_SPEED && Math.abs(interpDsRate) < STOP_LEAD_SPEED
              ? 0
              : linSpeed;
          baseLean = prevS.lean + (snap.lean - prevS.lean) * u;
        }
      } else if (sq.mode === 'extrap') {
        isExtrapState = true;
        const speedMoving = !isOnFoot && Math.abs(snap.speed) >= STOP_LEAD_SPEED;
        const dsRate = speedMoving ? snap.speed / roadTangentLength(snap.s) : 0;
        evalDampedExtrap(
          snap.s,
          dsRate,
          sq.extrapSec,
          MAX_EXTRAP_HIGHWAY_SEC,
          EXTRAP_DECAY_HIGHWAY_S,
          this._hermOut
        );
        baseS = this._hermOut.pos;
        baseSpeed = speedMoving ? this._hermOut.vel * roadTangentLength(baseS) : 0;

        const latMoving = speedMoving && Math.abs(snap.vx) >= 0.15;
        evalDampedExtrap(
          clamp(snap.x, -11.2, 11.2),
          latMoving ? snap.vx : 0,
          sq.extrapSec,
          MAX_EXTRAP_HIGHWAY_X_SEC,
          EXTRAP_DECAY_HIGHWAY_X,
          this._hermOut
        );
        baseX = clamp(this._hermOut.pos, -11.2, 11.2);
        baseVx = latMoving ? this._hermOut.vel : 0;
        baseY = snap.y;
        baseLean = snap.lean * Math.exp(-3.0 * Math.min(sq.extrapSec, MAX_EXTRAP_HIGHWAY_SEC));
      } else {
        baseS = prevS.s;
        baseX = clamp(prevS.x, -11.2, 11.2);
        baseY = prevS.y;
        baseSpeed = isOnFoot ? 0 : prevS.speed;
        baseVx = isOnFoot ? 0 : prevS.vx;
        baseLean = prevS.lean;
      }
    }

    // Seamlessly absorb any tiny deviation when returning from brief packet-gap extrapolation
    if (peer.wasExtrapState && !isExtrapState) {
      const dsErr = r.s - baseS;
      const dxErr = r.x - baseX;
      const dyErr = r.y - baseY;
      if (Math.abs(dsErr) <= MAX_BLEND_ERR_HIGHWAY && Math.abs(dxErr) <= MAX_BLEND_ERR_HIGHWAY) {
        peer.errS = dsErr;
        peer.errX = dxErr;
        peer.errY = dyErr;
      } else {
        peer.errS = 0;
        peer.errX = 0;
        peer.errY = 0;
      }
    }
    peer.wasExtrapState = isExtrapState;

    if (Math.abs(peer.errS) > 1e-4) peer.errS *= errDecay;
    else peer.errS = 0;
    if (Math.abs(peer.errX) > 1e-4) peer.errX *= errDecay;
    else peer.errX = 0;
    if (Math.abs(peer.errY) > 1e-4) peer.errY *= errDecay;
    else peer.errY = 0;

    r.s = baseS + peer.errS;
    r.x = clamp(baseX + peer.errX, -11.2, 11.2);
    r.y = Math.max(0, baseY + peer.errY);
    if (r.y < 0.008 && baseY <= 0.008) r.y = 0;
    r.speed = Math.abs(baseSpeed) < 0.06 ? 0 : baseSpeed;
    r.vx = Math.abs(baseVx) < 0.04 ? 0 : baseVx;
    r.lean = baseLean;

    // Discrete & cosmetic state (driven by newest snapshot in bracket for snappy responsiveness)
    const latestSnap = peer.currSnap;
    const latestAgeSec = Math.max(0, (clockMs - latestSnap.arrivalMs) / 1000);
    r.hp = latestSnap.hp;
    r.weapon = latestSnap.weapon;
    r.nitroActive = latestSnap.nitroActive;
    r.nitro = latestSnap.nitroActive ? 80 : 50;
    r.braking = latestSnap.braking;

    r.wheelieCharge += (latestSnap.wheelieCharge - r.wheelieCharge) * (1 - Math.exp(-15 * dt));
    const wheelieTarget =
      latestSnap.wheelieCharge > 0.02 ? latestSnap.wheelieCharge : latestSnap.wheelie ? 1 : 0;
    r.wheelie += (wheelieTarget - r.wheelie) * (1 - Math.exp(-14 * dt));

    r.heldItem = latestSnap.heldItem;
    r.magnetTimer = latestSnap.magnetActive ? 1 : 0;
    r.turboShieldTimer = latestSnap.turboShield ? 1 : 0;
    if (latestSnap.spinOut) {
      r.spinOutTimer = r.spinOutTimer > 0 ? Math.max(0.05, r.spinOutTimer - dt) : 1.3;
    } else {
      r.spinOutTimer = 0;
    }
    r.incomingLockName = null;

    if (latestSnap.attackSide !== 0) {
      if (r.attackSide !== latestSnap.attackSide) {
        r.attackSide = latestSnap.attackSide;
        r.attackPhase = latestSnap.attackPhase;
      } else {
        const predictedPhase = Math.min(1, r.attackPhase + dt * 3.4);
        const snapAdvance = Math.min(1, latestSnap.attackPhase + Math.min(latestAgeSec, 0.1) * 3.4);
        r.attackPhase = predictedPhase + (snapAdvance - predictedPhase) * (1 - Math.exp(-18 * dt));
      }
    } else {
      r.attackSide = 0;
      r.attackPhase = 0;
    }

    if (latestSnap.crashed) {
      if (!r.crashed) {
        r.crashed = true;
        r.crashTimer = 0;
        peer.wandSlowTimer = 0;
        peer.wandCollapseTimer = 0;
        peer.wandCollapseElapsed = 0;
        peer.wandHitStacks = 0;
        peer.wandStackDecayTimer = 0;
      } else {
        r.crashTimer += dt;
      }
      r.invulnTimer = 0;
    } else {
      if (r.crashed) {
        r.crashed = false;
        r.crashTimer = 0;
        r.invulnTimer = 1.6;
      } else if (r.invulnTimer > 0) {
        r.invulnTimer = Math.max(0, r.invulnTimer - dt);
      }
    }

    // Advance remote peer AV wand slow/collapse animation timers cleanly
    if (peer.wandCollapseTimer > 0) {
      peer.wandCollapseTimer = Math.max(0, peer.wandCollapseTimer - dt);
      peer.wandCollapseElapsed = Math.min(WAND_COLLAPSE_DURATION, peer.wandCollapseElapsed + dt);
      if (peer.wandCollapseTimer <= 0) {
        peer.wandCollapseElapsed = 0;
      }
    } else {
      peer.wandCollapseElapsed = 0;
      if (peer.wandSlowTimer > 0) {
        peer.wandSlowTimer = Math.max(0, peer.wandSlowTimer - dt);
      }
      if (peer.wandStackDecayTimer > 0) {
        peer.wandStackDecayTimer = Math.max(0, peer.wandStackDecayTimer - dt);
        if (peer.wandStackDecayTimer <= 0) {
          peer.wandHitStacks = 0;
        }
      }
    }
    this.syncPeerWandState(peer);

    // 2. Open-world bike & on-foot walking character: jitter-buffered Hermite spline interpolation
    if (ow && (ow.freeRoam || ow.onFoot)) {
      r.freeRoam = ow.freeRoam;
      r.onFoot = ow.onFoot;

      const owRenderMs = peer.owClock.getRenderTimeMs(clockMs, dt);
      const oq = this._owQuery;
      const hasOwBracket = peer.owBuf.query(owRenderMs, oq);
      const owPrev = hasOwBracket ? oq.prev : ow;
      const owNext = hasOwBracket ? oq.next : ow;

      // 2a. Motorcycle world pose (parked anchor when onFoot, Hermite spline when free-roam riding)
      if (ow.onFoot) {
        const parked = peer.parkedBike;
        const goalWx = parked ? parked.wx : ow.wx;
        const goalWy = parked ? parked.wy : ow.wy;
        const goalWs = parked ? parked.ws : ow.ws;
        const goalHd = parked ? parked.hd : ow.hd;
        if (goalWx !== undefined && goalWy !== undefined && goalWs !== undefined) {
          if (r.worldX === undefined || r.worldY === undefined || r.worldS === undefined) {
            r.worldX = goalWx;
            r.worldY = goalWy;
            r.worldS = wrapTrackS(goalWs);
            r.heading = normalizeAngle(goalHd ?? 0);
          } else {
            const dx = goalWx - r.worldX;
            const dy = goalWy - r.worldY;
            const ds = signedTrackDelta(goalWs, r.worldS);
            const dist = Math.hypot(dx, ds);
            if (
              dist > OW_SNAP_DIST ||
              (dist < PARKED_BIKE_LOCK_EPS && Math.abs(dy) < PARKED_BIKE_LOCK_EPS)
            ) {
              r.worldX = goalWx;
              r.worldY = goalWy;
              r.worldS = wrapTrackS(goalWs);
              if (goalHd !== undefined) r.heading = normalizeAngle(goalHd);
            } else {
              const alphaPark = 1 - Math.exp(-18 * dt);
              r.worldX += dx * alphaPark;
              r.worldY += dy * alphaPark;
              r.worldS = wrapTrackS(r.worldS + ds * alphaPark);
              if (goalHd !== undefined) {
                r.heading = lerpAngle(r.heading ?? goalHd, goalHd, alphaPark);
              }
            }
          }
          r.worldVx = 0;
          r.worldVy = 0;
          r.worldVs = 0;
        }
        peer.errBikeWx = 0;
        peer.errBikeWy = 0;
        peer.errBikeWs = 0;
        peer.wasExtrapBike = false;
      } else if (
        owNext.wx !== undefined &&
        owNext.wy !== undefined &&
        owNext.ws !== undefined
      ) {
        let bWx = owNext.wx;
        let bWy = owNext.wy;
        let bWs = wrapTrackS(owNext.ws);
        let bVx = owNext.bvx ?? 0;
        let bVy = owNext.bvy ?? 0;
        let bVs = owNext.bvs ?? 0;
        let bHd = owNext.hd ?? r.heading ?? 0;
        let isExtrapBike = false;

        if (
          hasOwBracket &&
          oq.mode === 'interp' &&
          owPrev.wx !== undefined &&
          owPrev.wy !== undefined &&
          owPrev.ws !== undefined
        ) {
          const jumpDist = Math.hypot(
            owNext.wx - owPrev.wx,
            signedTrackDelta(owNext.ws, owPrev.ws)
          );
          if (jumpDist <= OW_SNAP_DIST) {
            const u = oq.u;
            const spanSec = oq.dtSec;
            evalClampedHermite(
              owPrev.wx,
              owPrev.bvx ?? 0,
              owNext.wx,
              owNext.bvx ?? 0,
              spanSec,
              u,
              this._hermOut
            );
            bWx = this._hermOut.pos;
            bVx = this._hermOut.vel;

            evalClampedHermiteTrack(
              owPrev.ws,
              owPrev.bvs ?? 0,
              owNext.ws,
              owNext.bvs ?? 0,
              spanSec,
              u,
              this._hermOut
            );
            bWs = this._hermOut.pos;
            bVs = this._hermOut.vel;

            evalClampedHermite(
              owPrev.wy,
              owPrev.bvy ?? 0,
              owNext.wy,
              owNext.bvy ?? 0,
              spanSec,
              u,
              this._hermOut
            );
            bWy = this._hermOut.pos;
            bVy = this._hermOut.vel;

            if (owPrev.hd !== undefined && owNext.hd !== undefined) {
              bHd = lerpAngle(owPrev.hd, owNext.hd, u);
            }
          } else {
            peer.errBikeWx = 0;
            peer.errBikeWy = 0;
            peer.errBikeWs = 0;
          }
        } else if (hasOwBracket && oq.mode === 'extrap') {
          isExtrapBike = true;
          const speedMag = Math.hypot(bVx, bVs);
          const moving = speedMag >= STOP_LEAD_SPEED;
          evalDampedExtrap(
            owNext.wx,
            moving ? bVx : 0,
            oq.extrapSec,
            MAX_EXTRAP_OW_BIKE_SEC,
            EXTRAP_DECAY_OW_BIKE,
            this._hermOut
          );
          bWx = this._hermOut.pos;
          bVx = moving ? this._hermOut.vel : 0;

          evalDampedExtrap(
            0,
            moving ? bVs : 0,
            oq.extrapSec,
            MAX_EXTRAP_OW_BIKE_SEC,
            EXTRAP_DECAY_OW_BIKE,
            this._hermOut
          );
          bWs = wrapTrackS(owNext.ws + this._hermOut.pos);
          bVs = moving ? this._hermOut.vel : 0;
        } else if (owPrev.wx !== undefined && owPrev.wy !== undefined && owPrev.ws !== undefined) {
          bWx = owPrev.wx;
          bWy = owPrev.wy;
          bWs = wrapTrackS(owPrev.ws);
          bVx = owPrev.bvx ?? 0;
          bVy = owPrev.bvy ?? 0;
          bVs = owPrev.bvs ?? 0;
          bHd = owPrev.hd ?? bHd;
        }

        if (r.worldX === undefined || r.worldY === undefined || r.worldS === undefined) {
          r.worldX = bWx;
          r.worldY = bWy;
          r.worldS = bWs;
          r.heading = normalizeAngle(bHd);
          peer.errBikeWx = 0;
          peer.errBikeWy = 0;
          peer.errBikeWs = 0;
        } else {
          if (peer.wasExtrapBike && !isExtrapBike) {
            const ex = r.worldX - bWx;
            const ey = r.worldY - bWy;
            const es = signedTrackDelta(r.worldS, bWs);
            if (Math.hypot(ex, es) <= MAX_BLEND_ERR_OW) {
              peer.errBikeWx = ex;
              peer.errBikeWy = ey;
              peer.errBikeWs = es;
            } else {
              peer.errBikeWx = 0;
              peer.errBikeWy = 0;
              peer.errBikeWs = 0;
            }
          }
          if (Math.abs(peer.errBikeWx) > 1e-4) peer.errBikeWx *= errDecay;
          else peer.errBikeWx = 0;
          if (Math.abs(peer.errBikeWy) > 1e-4) peer.errBikeWy *= errDecay;
          else peer.errBikeWy = 0;
          if (Math.abs(peer.errBikeWs) > 1e-4) peer.errBikeWs *= errDecay;
          else peer.errBikeWs = 0;

          r.worldX = bWx + peer.errBikeWx;
          r.worldY = bWy + peer.errBikeWy;
          r.worldS = wrapTrackS(bWs + peer.errBikeWs);
          r.heading = normalizeAngle(bHd);
        }
        peer.wasExtrapBike = isExtrapBike;
        r.worldVx = Math.abs(bVx) < 0.04 ? 0 : bVx;
        r.worldVy = Math.abs(bVy) < 0.04 ? 0 : bVy;
        r.worldVs = Math.abs(bVs) < 0.04 ? 0 : bVs;
      }

      // 2b. On-foot walking character: jitter-buffered Hermite spline with true velocity & facing
      if (ow.onFoot) {
        peer.stance = ow.stance ?? 'stand';
        peer.sliding = Boolean(ow.sliding);
        peer.rolling = Boolean(ow.rolling);
        peer.emote = ow.emote ?? null;
        peer.emoteSeq = ow.emoteSeq ?? 0;
        r.stance = peer.stance;
        r.sliding = peer.sliding;
        r.rolling = peer.rolling;
        r.emote = peer.emote;
        r.emoteSeq = peer.emoteSeq;
      }
      if (ow.onFoot && owNext.fx !== undefined && owNext.fy !== undefined && owNext.fs !== undefined) {
        let fWx = owNext.fx;
        let fWy = owNext.fy;
        let fWs = wrapTrackS(owNext.fs);
        let fVx = owNext.fvx ?? 0;
        let fVy = owNext.fvy ?? 0;
        let fVs = owNext.fvs ?? 0;
        let fYaw = owNext.fyaw ?? r.footYaw ?? 0;
        let fGrounded = owNext.fg;
        let isExtrapFoot = false;

        if (
          hasOwBracket &&
          oq.mode === 'interp' &&
          owPrev.onFoot &&
          owPrev.fx !== undefined &&
          owPrev.fy !== undefined &&
          owPrev.fs !== undefined
        ) {
          const jumpDist = Math.hypot(
            owNext.fx - owPrev.fx,
            signedTrackDelta(owNext.fs, owPrev.fs)
          );
          if (jumpDist <= OW_SNAP_DIST) {
            const u = oq.u;
            const spanSec = oq.dtSec;
            evalClampedHermite(
              owPrev.fx,
              owPrev.fvx ?? 0,
              owNext.fx,
              owNext.fvx ?? 0,
              spanSec,
              u,
              this._hermOut
            );
            fWx = this._hermOut.pos;
            fVx = this._hermOut.vel;

            evalClampedHermiteTrack(
              owPrev.fs,
              owPrev.fvs ?? 0,
              owNext.fs,
              owNext.fvs ?? 0,
              spanSec,
              u,
              this._hermOut
            );
            fWs = this._hermOut.pos;
            fVs = this._hermOut.vel;

            evalClampedHermite(
              owPrev.fy,
              owPrev.fvy ?? 0,
              owNext.fy,
              owNext.fvy ?? 0,
              spanSec,
              u,
              this._hermOut
            );
            fWy = this._hermOut.pos;
            fVy = this._hermOut.vel;

            if (owPrev.fyaw !== undefined && owNext.fyaw !== undefined) {
              fYaw = lerpAngle(owPrev.fyaw, owNext.fyaw, u);
            }
            if (owPrev.fg !== undefined && owNext.fg !== undefined) {
              fGrounded = u < 0.5 ? owPrev.fg : owNext.fg;
            }
          } else {
            peer.errFootWx = 0;
            peer.errFootWy = 0;
            peer.errFootWs = 0;
          }
        } else if (hasOwBracket && oq.mode === 'extrap') {
          isExtrapFoot = true;
          const speedMag = Math.hypot(fVx, fVs);
          const moving = speedMag >= STOP_LEAD_SPEED;
          evalDampedExtrap(
            owNext.fx,
            moving ? fVx : 0,
            oq.extrapSec,
            MAX_EXTRAP_OW_FOOT_SEC,
            EXTRAP_DECAY_OW_FOOT,
            this._hermOut
          );
          fWx = this._hermOut.pos;
          fVx = moving ? this._hermOut.vel : 0;

          evalDampedExtrap(
            0,
            moving ? fVs : 0,
            oq.extrapSec,
            MAX_EXTRAP_OW_FOOT_SEC,
            EXTRAP_DECAY_OW_FOOT,
            this._hermOut
          );
          fWs = wrapTrackS(owNext.fs + this._hermOut.pos);
          fVs = moving ? this._hermOut.vel : 0;

          if (fGrounded === false && Math.abs(fVy) > 0.1) {
            const tAir = Math.min(oq.extrapSec, MAX_EXTRAP_OW_FOOT_SEC);
            fWy = owNext.fy + fVy * tAir - 0.5 * 24.0 * tAir * tAir;
            fVy = fVy - 24.0 * tAir;
          }
        } else if (
          owPrev.onFoot &&
          owPrev.fx !== undefined &&
          owPrev.fy !== undefined &&
          owPrev.fs !== undefined
        ) {
          fWx = owPrev.fx;
          fWy = owPrev.fy;
          fWs = wrapTrackS(owPrev.fs);
          fVx = owPrev.fvx ?? 0;
          fVy = owPrev.fvy ?? 0;
          fVs = owPrev.fvs ?? 0;
          fYaw = owPrev.fyaw ?? fYaw;
          fGrounded = owPrev.fg;
        }

        if (r.footWx === undefined || r.footWy === undefined || r.footWs === undefined) {
          r.footWx = fWx;
          r.footWy = fWy;
          r.footWs = fWs;
          r.footYaw = normalizeAngle(fYaw);
          r.footWalkPhase = owNext.wp ?? 0;
          r.footBlock = ow.fb ?? 3;
          r.footSwing = ow.sw ?? 0;
          peer.errFootWx = 0;
          peer.errFootWy = 0;
          peer.errFootWs = 0;
        } else {
          if (peer.wasExtrapFoot && !isExtrapFoot) {
            const ex = r.footWx - fWx;
            const ey = r.footWy - fWy;
            const es = signedTrackDelta(r.footWs, fWs);
            if (Math.hypot(ex, es) <= MAX_BLEND_ERR_OW) {
              peer.errFootWx = ex;
              peer.errFootWy = ey;
              peer.errFootWs = es;
            } else {
              peer.errFootWx = 0;
              peer.errFootWy = 0;
              peer.errFootWs = 0;
            }
          }
          if (Math.abs(peer.errFootWx) > 1e-4) peer.errFootWx *= errDecay;
          else peer.errFootWx = 0;
          if (Math.abs(peer.errFootWy) > 1e-4) peer.errFootWy *= errDecay;
          else peer.errFootWy = 0;
          if (Math.abs(peer.errFootWs) > 1e-4) peer.errFootWs *= errDecay;
          else peer.errFootWs = 0;

          const prevFootX = r.footWx;
          const prevFootS = r.footWs;
          r.footWx = fWx + peer.errFootWx;
          r.footWy = fWy + peer.errFootWy;
          r.footWs = wrapTrackS(fWs + peer.errFootWs);
          r.footYaw = normalizeAngle(fYaw);

          const movedMeters = Math.hypot(
            r.footWx - prevFootX,
            signedTrackDelta(r.footWs, prevFootS)
          );
          if (movedMeters > 0.0015 && fGrounded !== false) {
            const sprintRatio = clamp((Math.hypot(fVx, fVs) - 6.0) / 3.8, 0, 1);
            const phaseRate = 1.26 - 0.12 * sprintRatio;
            r.footWalkPhase = (r.footWalkPhase ?? 0) + movedMeters * phaseRate;
          }
        }
        peer.wasExtrapFoot = isExtrapFoot;
        r.footVx = Math.abs(fVx) < 0.04 ? 0 : fVx;
        r.footVy = Math.abs(fVy) < 0.04 ? 0 : fVy;
        r.footVs = Math.abs(fVs) < 0.04 ? 0 : fVs;
        r.footGrounded = fGrounded;
        if (ow.fb !== undefined) {
          r.footBlock = ow.fb;
        }
        if ((r.footSwing ?? 0) > 0) {
          r.footSwing = Math.max(0, (r.footSwing ?? 0) - dt);
        }
        r.footFanSwing = ow.fanSwing && (r.footSwing ?? 0) > 0;
      } else if (!ow.onFoot) {
        r.footWx = undefined;
        r.footWy = undefined;
        r.footWs = undefined;
        r.footVx = undefined;
        r.footVy = undefined;
        r.footVs = undefined;
        r.footGrounded = undefined;
        r.footYaw = undefined;
        r.footWalkPhase = undefined;
        r.footBlock = undefined;
        r.footSwing = undefined;
        r.footFanSwing = undefined;
        peer.stance = 'stand';
        peer.sliding = false;
        peer.rolling = false;
        peer.emote = null;
        peer.emoteSeq = 0;
        r.stance = 'stand';
        r.sliding = false;
        r.rolling = false;
        r.emote = null;
        r.emoteSeq = 0;
      }
    } else if (r.freeRoam || r.onFoot) {
      this.clearPeerOpenWorld(peer);
    }

    if (!r.onFoot) {
      const wheelSpeed =
        r.freeRoam && r.worldVx !== undefined && r.worldVs !== undefined
          ? Math.hypot(r.worldVx, r.worldVs)
          : Math.max(0, r.speed);
      r.wheelAngle += (wheelSpeed / WHEEL_RADIUS) * dt;
    }
  }
}
