import {
  BIKE_PALETTES,
  ITEMS,
  ITEM_BY_ID,
  type CombatHitEvent,
  type ItemNetEvent,
  type ItemType,
  type RiderRenderState,
  type VoxelNetEvent,
  type WeaponType,
} from '../game/types';
import { ROAD_HALF_WIDTH, dsForMeters, signedTrackDelta, wrapTrackS } from '../game/RoadMath';
import { AVATAR_COUNT, isValidCustomAvatarDataUrl } from '../game/PixelAvatars';
import { sanitizeCustomSkin, type CustomAvatarSkin } from '../game/CustomAvatarSystem';
import { ABILITY_BY_ID } from '../vfx/abilities/AbilitySpecs';
import type { AbilityId, RelicEnemySyncTuple, RelicNetEvent, SkillNetEvent } from '../vfx/types';
import {
  WEATHER_MANUAL_HOLD_MS,
  isValidWeatherId,
  type WeatherId,
} from '../game/WeatherSystem';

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

const BROKER_URL = 'wss://broker.emqx.io:8084/mqtt';
const TOPIC_VERSION = 'vmoto/v2';
const META_TOPIC_PREFIX = `${TOPIC_VERSION}/meta/`;
const META_QUERY_TOPIC_PREFIX = `${TOPIC_VERSION}/metaq/`;
const LOBBY_ROOMS_TOPIC = `${TOPIC_VERSION}/lobby/rooms`;
const LOBBY_QUERY_TOPIC = `${TOPIC_VERSION}/lobby/query`;
const ROOM_META_TTL_MS = 86_400_000; // 24 hours
const META_POST_SUBACK_WAIT_MS = 1_200;
const META_PROBE_RETRY_MS = 450;
const META_QUERY_HARD_TIMEOUT_MS = 2_500;
const META_REPLY_MIN_INTERVAL_MS = 120;
const LOBBY_ANNOUNCE_INTERVAL_MS = 8_000;
const LOBBY_ANNOUNCE_MIN_INTERVAL_MS = 350;
const LOBBY_PROBE_RETRY_MS = 500;
const LOBBY_ROOM_TTL_MS = 18_000;
const LOBBY_PRUNE_INTERVAL_MS = 4_000;
const CONNECT_WAIT_TIMEOUT_MS = 5_000;

const STATE_PACKET_MIN_BYTES = 32;
const STATE_PACKET_BYTES = 34;

const ACTIVE_PUBLISH_MS = 62; // ~16Hz while riding / attacking / wheelieing
const IDLE_PUBLISH_MS = 400; // 2.5Hz while stationary so newcomers discover parked riders quickly
const EDGE_PUBLISH_MIN_MS = 28;
const OW_ACTIVE_PUBLISH_MS = 62; // ~16Hz while moving in open-world or on-foot (matches highway riding!)
const OW_IDLE_PUBLISH_MS = 1_000; // 1Hz while idle in open-world or on-foot
const OW_EDGE_PUBLISH_MS = 28; // immediate on freeRoam/onFoot transition, block change or swing
const OW_SNAP_DIST = 28.0;
const STOP_LEAD_SPEED = 0.35; // Clamp dead-reckoning lead to 0 below this speed
const MAX_OW_LEAD_SEC = 0.08;
const PARKED_BIKE_LOCK_EPS = 0.08;
const PROFILE_REFRESH_MS = 10_000;
const PEER_TIMEOUT_MS = 6_500;

const KEEPALIVE_SEC = 25;
const PING_INTERVAL_MS = 20_000;
const PING_TIMEOUT_MS = 9_000;
const CONNECT_TIMEOUT_MS = 10_000;
const RECONNECT_BASE_MS = 1_000;
const RECONNECT_MAX_MS = 15_000;
const MAX_WS_BUFFERED_BYTES = 65_536;
const MAX_INCOMING_PACKET_BYTES = 32_768; // Supports up to 16KB+ custom base64 avatar frames safely
const MAX_CACHED_CUSTOM_AVATARS = 64;

const DISCOVERY_MAX_MS = 850;
const DISCOVERY_AFTER_FIRST_PEER_MS = 380;

const MAX_LEAD_S_SEC = 0.16;
const MAX_LEAD_X_SEC = 0.12;
const TELEPORT_SNAP_S = 28.0;
const SPAWN_BEHIND_METERS = 5.0;
const SPAWN_LATERAL_SHIFT = 2.3;
const SPAWN_X_LIMIT = ROAD_HALF_WIDTH - 1.4;
const SPAWN_MIN_SPEED = 14.0;
const WHEEL_RADIUS = 0.35;

// MQTT 3.1.1 fixed control packets
const PKT_PINGREQ = new Uint8Array([0xc0, 0x00]);
const PKT_DISCONNECT = new Uint8Array([0xe0, 0x00]);
const EMPTY_BYTES = new Uint8Array(0);
const META_PROBE_PAYLOAD = new Uint8Array([0x31]);

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();
const LOBBY_ROOMS_TOPIC_BYTES = textEncoder.encode(LOBBY_ROOMS_TOPIC);
const LOBBY_QUERY_TOPIC_BYTES = textEncoder.encode(LOBBY_QUERY_TOPIC);

// ---- Pure-TS Deterministic SHA-256 (works on HTTPS, localhost & plain HTTP LAN) ----

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const SHA256_W = new Uint32Array(64);

function hashHex(input: string, len = 12): string {
  const bytes = textEncoder.encode(input);
  const bitLen = bytes.byteLength * 8;
  const paddedLen = (((bytes.byteLength + 9 + 63) >>> 6) << 6);
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes, 0);
  buf[bytes.byteLength] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(paddedLen - 8, Math.floor(bitLen / 0x1_0000_0000), false);
  dv.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) {
      SHA256_W[i] = dv.getUint32(off + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const w15 = SHA256_W[i - 15];
      const w2 = SHA256_W[i - 2];
      const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
      const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
      SHA256_W[i] = (SHA256_W[i - 16] + s0 + SHA256_W[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + SHA256_K[i] + SHA256_W[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const hex =
    h0.toString(16).padStart(8, '0') +
    h1.toString(16).padStart(8, '0') +
    h2.toString(16).padStart(8, '0') +
    h3.toString(16).padStart(8, '0') +
    h4.toString(16).padStart(8, '0') +
    h5.toString(16).padStart(8, '0') +
    h6.toString(16).padStart(8, '0') +
    h7.toString(16).padStart(8, '0');
  return hex.slice(0, len);
}

function verifyHash(slug: string, pwd: string): string {
  return hashHex(`vmoto:v2:verify:${slug}:${pwd}`, 16);
}

function channelHash(slug: string, pwd: string): string {
  return hashHex(`vmoto:v2:chan:${slug}:${pwd}`, 12);
}

interface RoomMeta {
  l: boolean;
  h: string;
  ts: number;
}

interface PendingMetaQuery {
  topic: string;
  queryTopicBytes: Uint8Array;
  packetId: number;
  subackReceived: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  retryTimer: ReturnType<typeof setTimeout> | null;
  hardTimer: ReturnType<typeof setTimeout> | null;
  staleMeta: RoomMeta | null;
  resolve: (meta: RoomMeta | null) => void;
}

interface RemoteLobbyRoom {
  slug: string;
  title: string;
  count: number;
  locked: boolean;
  hostId: string;
  updatedAt: number;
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
  arrivalMs: number;
}

interface OpenWorldPose {
  freeRoam: boolean;
  onFoot: boolean;
  wx?: number;
  wy?: number;
  ws?: number;
  hd?: number;
  fx?: number;
  fy?: number;
  fs?: number;
  fyaw?: number;
  wp?: number;
  fb?: number;
  sw?: number;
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
  prevSnap: StateSnapshot;
  currSnap: StateSnapshot;
  owTarget: OpenWorldPose | null;
  footVx: number;
  footVs: number;
  bikeVx: number;
  bikeVs: number;
  parkedBike: ParkedBikeAnchor | null;
  lastSeq: number;
  lastStateAt: number;
  render: RiderRenderState;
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

function varIntSize(len: number): number {
  if (len < 128) return 1;
  if (len < 16_384) return 2;
  if (len < 2_097_152) return 3;
  return 4;
}

function writeVarInt(buf: Uint8Array, offset: number, len: number): number {
  let x = len;
  do {
    let b = x & 0x7f;
    x >>>= 7;
    if (x > 0) b |= 0x80;
    buf[offset++] = b;
  } while (x > 0);
  return offset;
}

function writeMqttString(buf: Uint8Array, offset: number, bytes: Uint8Array): number {
  const len = bytes.byteLength;
  buf[offset++] = (len >>> 8) & 0xff;
  buf[offset++] = len & 0xff;
  buf.set(bytes, offset);
  return offset + len;
}

function buildConnectPacket(clientId: string, willTopic: string): Uint8Array {
  const cidBytes = textEncoder.encode(clientId);
  const willTopicBytes = textEncoder.encode(willTopic);
  // Variable header (10B) + ClientId (2+N) + WillTopic (2+M) + empty WillPayload (2B)
  const remaining = 10 + 2 + cidBytes.byteLength + 2 + willTopicBytes.byteLength + 2;
  const pkt = new Uint8Array(1 + varIntSize(remaining) + remaining);
  let o = 0;
  pkt[o++] = 0x10; // CONNECT
  o = writeVarInt(pkt, o, remaining);
  // Protocol Name "MQTT" + Protocol Level 4 (MQTT 3.1.1)
  pkt[o++] = 0x00;
  pkt[o++] = 0x04;
  pkt[o++] = 0x4d; // 'M'
  pkt[o++] = 0x51; // 'Q'
  pkt[o++] = 0x54; // 'T'
  pkt[o++] = 0x54; // 'T'
  pkt[o++] = 0x04; // Level 4 (3.1.1)
  // Connect Flags: CleanSession (0x02) | WillFlag (0x04) | WillQoS 0 | WillRetain (0x20)
  pkt[o++] = 0x26;
  // KeepAlive (25s)
  pkt[o++] = (KEEPALIVE_SEC >>> 8) & 0xff;
  pkt[o++] = KEEPALIVE_SEC & 0xff;
  // Payload: ClientId, Will Topic, Empty Will Payload
  o = writeMqttString(pkt, o, cidBytes);
  o = writeMqttString(pkt, o, willTopicBytes);
  pkt[o++] = 0x00;
  pkt[o++] = 0x00;
  return pkt;
}

function buildSubscribePacket(packetId: number, topicFilter: string): Uint8Array {
  const topicBytes = textEncoder.encode(topicFilter);
  const remaining = 2 + 2 + topicBytes.byteLength + 1;
  const pkt = new Uint8Array(1 + varIntSize(remaining) + remaining);
  let o = 0;
  pkt[o++] = 0x82; // SUBSCRIBE (reserved flags MUST be 0x02 in MQTT 3.1.1)
  o = writeVarInt(pkt, o, remaining);
  pkt[o++] = (packetId >>> 8) & 0xff;
  pkt[o++] = packetId & 0xff;
  o = writeMqttString(pkt, o, topicBytes);
  pkt[o++] = 0x00; // Requested QoS 0
  return pkt;
}

function buildUnsubscribePacket(packetId: number, topicFilter: string): Uint8Array {
  const topicBytes = textEncoder.encode(topicFilter);
  const remaining = 2 + 2 + topicBytes.byteLength;
  const pkt = new Uint8Array(1 + varIntSize(remaining) + remaining);
  let o = 0;
  pkt[o++] = 0xa2; // UNSUBSCRIBE (reserved flags MUST be 0x02 in MQTT 3.1.1)
  o = writeVarInt(pkt, o, remaining);
  pkt[o++] = (packetId >>> 8) & 0xff;
  pkt[o++] = packetId & 0xff;
  writeMqttString(pkt, o, topicBytes);
  return pkt;
}

function buildPublishPacket(topicBytes: Uint8Array, payloadBytes: Uint8Array, retain: boolean): Uint8Array {
  const remaining = 2 + topicBytes.byteLength + payloadBytes.byteLength;
  const pkt = new Uint8Array(1 + varIntSize(remaining) + remaining);
  let o = 0;
  pkt[o++] = retain ? 0x31 : 0x30; // PUBLISH QoS 0, DUP 0, RETAIN bit 0
  o = writeVarInt(pkt, o, remaining);
  o = writeMqttString(pkt, o, topicBytes);
  if (payloadBytes.byteLength > 0) {
    pkt.set(payloadBytes, o);
  }
  return pkt;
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
    arrivalMs: 0,
  };
}

function sanitizeRoom(raw: string | null | undefined): string {
  if (!raw) return '';
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/_{2,}/g, '_') // Reserve '__' exclusively for locked channel isolation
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

function parseRoomMeta(payload: Uint8Array): RoomMeta | null {
  if (payload.byteLength === 0) return null;
  try {
    const parsed = JSON.parse(textDecoder.decode(payload));
    if (!parsed || typeof parsed !== 'object') return null;
    const obj = parsed as Record<string, unknown>;
    const l = Boolean(obj.l);
    const h = typeof obj.h === 'string' ? obj.h : '';
    const ts = typeof obj.ts === 'number' && Number.isFinite(obj.ts) ? obj.ts : 0;
    return { l, h, ts };
  } catch {
    return null;
  }
}

function isFreshLockedMeta(meta: RoomMeta | null): boolean {
  return (
    meta !== null &&
    meta.l === true &&
    meta.h.length > 0 &&
    Date.now() - meta.ts < ROOM_META_TTL_MS
  );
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

export class MqttSync {
  readonly clientId: string;

  private _displayRoom: string;
  private _roomTitle: string;
  private _roomHostId = '';
  private _roomInfoRev = 0;
  private _roomInfoTs = 0;
  private _isRoomLocked = false;
  private _roomPassword = '';
  private _roomLockHash = '';
  private channelRoom: string;

  private readonly callbacks: MqttCallbacks;

  // Dynamic room topic strings & pre-allocated zero-GC binary state PUBLISH packet
  private topicPrefix = '';
  private topicState = '';
  private topicOpenWorld = '';
  private topicProfile = '';
  private topicAvatar = '';
  private topicEvents = '';
  private topicWeather = '';
  private topicRoomInfo = '';
  private topicWildcard = '';
  private topicMeta = '';
  private topicMetaBytes: Uint8Array | null = null;
  private topicMetaQuery = '';
  private lastMetaReplyMs = -Infinity;
  private lastLobbyAnnounceMs = -Infinity;
  private lastRoomInfoPublishMs = -Infinity;
  private statePrefix = '';
  private openWorldPrefix = '';
  private profilePrefix = '';
  private avatarPrefix = '';

  private topicOpenWorldBytes!: Uint8Array;
  private topicProfileBytes!: Uint8Array;
  private topicAvatarBytes!: Uint8Array;
  private topicEventsBytes!: Uint8Array;
  private topicWeatherBytes!: Uint8Array;
  private topicRoomInfoBytes!: Uint8Array;
  private clearOpenWorldPacket!: Uint8Array;
  private clearAvatarPacket!: Uint8Array;
  private unloadCoalescedPacket!: Uint8Array;
  private disposeCoalescedPacket!: Uint8Array;
  private statePacketBuf!: Uint8Array;
  private statePayloadView!: DataView;
  private readonly pubackBuf = new Uint8Array([0x40, 0x02, 0x00, 0x00]);

  private ws: WebSocket | null = null;
  private mqttConnected = false;
  private activeInRoom = false;
  private pendingInitialMetaCheck = false;
  private pendingInitialPassword = '';
  private awaitingPassword = false;
  private status: ConnectionStatus = 'offline';
  private disposed = false;
  private didSendBye = false;
  private connectStarted = false;

  private packetId = 1;
  private roomSubPacketId = 0;
  private lobbySubPacketId = 0;
  private lobbyBrowsing = false;
  private lobbySubscribed = false;
  private roomSwitchGen = 0;
  private reconnectAttempt = 0;
  private awaitingPingResp = false;
  private rxRemainder: Uint8Array | null = null;

  private connectWaiters: Array<() => void> = [];
  private metaQuery: PendingMetaQuery | null = null;
  private pendingMetaPacket: Uint8Array | null = null;

  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private pingTimeoutTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private lobbyRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private lobbyPruneTimer: ReturnType<typeof setInterval> | null = null;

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
  private lastProfilePublishMs = -Infinity;
  private prevLocalAttackSide: 0 | 1 | 2 = 0;
  private prevLocalCrashed = false;
  private prevLocalOwActive = false;
  private prevLocalOnFoot = false;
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

  // Initial pack discovery window state (runs once per joined room)
  private initialSpawnDone = false;
  private subackAtMs: number | null = null;
  private firstLivePeerAtMs: number | null = null;

  private readonly profiles = new Map<string, PeerProfile>();
  private readonly openWorldPoses = new Map<string, OpenWorldPose>();
  private readonly customAvatars = new Map<string, string>();
  private readonly customSkins = new Map<string, CustomAvatarSkin>();
  private readonly customSkinSigs = new Map<string, string>();
  private readonly peers = new Map<string, RemotePeer>();
  private readonly lobbyRooms = new Map<string, RemoteLobbyRoom>();
  private readonly remoteList: RiderRenderState[] = [];

  private readonly handleUnload = (): void => {
    this.sendCleanDisconnect(false);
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
    this.channelRoom = initialSlug;
    this.pendingInitialMetaCheck = initialSlug !== 'global';
    this.pendingInitialPassword = initialSlug !== 'global' ? readPasswordFromLocation() : '';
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

    this.configureTopics(this.channelRoom);
  }

  get room(): string {
    return this.channelRoom;
  }

  get displayRoom(): string {
    return this._displayRoom;
  }

  get isRoomLocked(): boolean {
    return this._isRoomLocked;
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
      this._roomHostId === this.clientId
    );
  }

  getRoomInfo(): RoomInfoSnapshot {
    return {
      room: this._displayRoom,
      title: this.roomTitle,
      locked: this._isRoomLocked && this._displayRoom !== 'global',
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
    this._roomInfoRev += 1;
    this._roomInfoTs = Date.now();
    this.publishRoomInfo(monotonicNow());
    this.announceLobbyRoom(true);
    this.emitRoomInfo();
    if (this.lobbyBrowsing) {
      this.emitLobbyRooms();
    }
    return true;
  }

  setLobbyBrowsing(active: boolean): void {
    if (this.disposed) return;
    if (this.lobbyBrowsing === active) {
      if (active) {
        this.refreshLobbyRooms();
      }
      return;
    }
    this.lobbyBrowsing = active;
    if (active) {
      this.emitLobbyRooms();
      if (this.isConnected()) {
        this.subscribeLobbyRooms();
      }
      if (this.lobbyPruneTimer === null) {
        this.lobbyPruneTimer = setInterval(() => {
          this.pruneLobbyRooms();
        }, LOBBY_PRUNE_INTERVAL_MS);
      }
    } else {
      this.clearLobbyTimers();
      if (this.lobbySubscribed && this.isConnected()) {
        this.sendRaw(buildUnsubscribePacket(this.nextPacketId(), LOBBY_ROOMS_TOPIC));
      }
      this.lobbySubscribed = false;
      this.lobbySubPacketId = 0;
    }
  }

  refreshLobbyRooms(): void {
    if (this.disposed) return;
    this.pruneLobbyRooms(false);
    if (!this.isConnected()) {
      this.emitLobbyRooms();
      return;
    }
    if (!this.lobbySubscribed) {
      this.subscribeLobbyRooms();
    } else {
      this.sendLobbyProbe();
    }
    this.emitLobbyRooms();
  }

  getLobbyRooms(): LobbyRoomSummary[] {
    const now = monotonicNow();
    const bySlug = new Map<string, LobbyRoomSummary>();

    for (const [slug, entry] of this.lobbyRooms) {
      if (now - entry.updatedAt > LOBBY_ROOM_TTL_MS) continue;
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
        locked: this._isRoomLocked && slug !== 'global',
        hostId: this._roomHostId,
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
    this.didSendBye = false;

    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', this.handleUnload);
      window.addEventListener('beforeunload', this.handleUnload);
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

    if (!this.connectStarted) {
      this.connect();
    }

    const gen = ++this.roomSwitchGen;
    const pwd = password.trim();
    const cleanTitle = sanitizeRoomTitle(initialTitle, slug);

    // Public hall 'global' is always open & unlocked
    if (slug === 'global') {
      this.pendingInitialMetaCheck = false;
      this.pendingInitialPassword = '';
      this.awaitingPassword = false;
      if (this.channelRoom === 'global' && this.activeInRoom) {
        this._displayRoom = 'global';
        this._isRoomLocked = false;
        this._roomPassword = '';
        this._roomLockHash = '';
        this.topicMeta = '';
        this.topicMetaBytes = null;
        this.topicMetaQuery = '';
        return { ok: true, room: 'global', locked: false, created: false };
      }
      await this.switchChannel('global', 'global', false, '', '', false, gen);
      return { ok: true, room: 'global', locked: false, created: false };
    }

    // Ensure WebSocket is connected before querying room metadata
    const online = await this.waitForConnected(CONNECT_WAIT_TIMEOUT_MS);
    if (this.disposed || gen !== this.roomSwitchGen) {
      return { ok: false, error: 'invalid_room', room: slug, locked: false };
    }

    const meta = online ? await this.queryRoomMeta(slug) : null;
    if (this.disposed || gen !== this.roomSwitchGen) {
      return { ok: false, error: 'invalid_room', room: slug, locked: false };
    }

    if (meta !== null && isFreshLockedMeta(meta)) {
      if (!pwd) {
        return { ok: false, error: 'password_required', room: slug, locked: true };
      }
      if (verifyHash(slug, pwd) !== meta.h) {
        return { ok: false, error: 'wrong_password', room: slug, locked: true };
      }
      const isolatedChannel = `${slug}__${channelHash(slug, pwd)}`;
      this.pendingInitialMetaCheck = false;
      this.pendingInitialPassword = '';
      this.awaitingPassword = false;
      if (this.channelRoom === isolatedChannel && this.activeInRoom) {
        this._displayRoom = slug;
        this._isRoomLocked = true;
        this._roomPassword = pwd;
        this._roomLockHash = meta.h;
        return { ok: true, room: slug, locked: true, created: false };
      }
      await this.switchChannel(slug, isolatedChannel, true, pwd, meta.h, false, gen);
      return { ok: true, room: slug, locked: true, created: false };
    }

    // New or expired/unlocked room
    this.pendingInitialMetaCheck = false;
    this.pendingInitialPassword = '';
    this.awaitingPassword = false;

    if (pwd) {
      // Lock the room with retained verifyHash metadata (NEVER plaintext password!)
      const lockHash = verifyHash(slug, pwd);
      const metaTopicBytes = textEncoder.encode(`${META_TOPIC_PREFIX}${slug}`);
      const metaPayload = textEncoder.encode(
        JSON.stringify({
          l: true,
          h: lockHash,
          ts: Date.now(),
        })
      );
      this.pendingMetaPacket = buildPublishPacket(metaTopicBytes, metaPayload, true);
      const isolatedChannel = `${slug}__${channelHash(slug, pwd)}`;
      await this.switchChannel(slug, isolatedChannel, true, pwd, lockHash, true, gen, cleanTitle);
      return { ok: true, room: slug, locked: true, created: true };
    }

    // Clear stale expired lock metadata if present
    if (meta !== null && meta.l) {
      const metaTopicBytes = textEncoder.encode(`${META_TOPIC_PREFIX}${slug}`);
      this.pendingMetaPacket = buildPublishPacket(metaTopicBytes, EMPTY_BYTES, true);
      if (this.channelRoom === slug && this.activeInRoom && this.isConnected()) {
        this.sendRaw(this.pendingMetaPacket);
        this.pendingMetaPacket = null;
      }
    }

    if (this.channelRoom === slug && this.activeInRoom) {
      this._displayRoom = slug;
      this._isRoomLocked = false;
      this._roomPassword = '';
      this._roomLockHash = '';
      this.topicMeta = '';
      this.topicMetaBytes = null;
      this.topicMetaQuery = '';
      return { ok: true, room: slug, locked: false, created: !meta };
    }

    const isKnownOccupied = this.lobbyRooms.has(slug) && (this.lobbyRooms.get(slug)?.count ?? 0) > 0;
    const creating = !meta && !isKnownOccupied;
    await this.switchChannel(
      slug,
      slug,
      false,
      '',
      '',
      creating,
      gen,
      creating ? cleanTitle : slug
    );
    return { ok: true, room: slug, locked: false, created: creating };
  }

  setName(name: string): void {
    const cleaned = sanitizeName(name, this.name);
    if (cleaned === this.name) return;
    this.name = cleaned;
    this.publishProfile(monotonicNow());
  }

  setColor(colorIdx: number): void {
    const normalized = Math.abs(Math.trunc(colorIdx)) % BIKE_PALETTES.length;
    if (normalized === this.colorIdx) return;
    this.colorIdx = normalized;
    this.publishProfile(monotonicNow());
  }

  setAvatar(avatarIdx: number): void {
    if (!Number.isFinite(avatarIdx)) return;
    const normalized = normalizeAvatar(avatarIdx);
    if (normalized === this.avatarIdx) return;
    this.avatarIdx = normalized;
    this.publishProfile(monotonicNow());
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
    this.publishProfile(monotonicNow());
  }

  tick(local: RiderRenderState, nowMs: number, dt: number): void {
    if (this.disposed) return;

    const clockMs = this.resolveClockMs(nowMs);
    const clampedDt = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.1);

    // 1. Check initial pack discovery window (fires at most once per room join)
    this.checkInitialDiscovery(clockMs);

    // 2. Adaptive local state publish (15Hz active / 2.5Hz idle) & retained profile refresh
    if (this.isRoomActive()) {
      const kos = Math.max(0, Math.trunc(local.kos));
      if (kos !== this.lastPublishedKos || clockMs - this.lastProfilePublishMs >= PROFILE_REFRESH_MS) {
        this.lastPublishedKos = kos;
        this.publishProfile(clockMs);
        if (this.isRoomHost && clockMs - this.lastRoomInfoPublishMs >= PROFILE_REFRESH_MS) {
          this.publishRoomInfo(clockMs);
        }
      }

      if (clockMs - this.lastLobbyAnnounceMs >= LOBBY_ANNOUNCE_INTERVAL_MS) {
        this.announceLobbyRoom(false);
      }

      const isActive =
        Math.abs(local.speed) > 0.6 ||
        Math.abs(local.vx) > 0.15 ||
        local.attackSide !== 0 ||
        local.y > 0.05 ||
        local.nitroActive ||
        local.crashed ||
        local.wheelieCharge > 0.05 ||
        local.spinOutTimer > 0 ||
        local.turboShieldTimer > 0 ||
        local.magnetTimer > 0;

      const edgeTriggered =
        (local.attackSide !== 0 && local.attackSide !== this.prevLocalAttackSide) ||
        local.crashed !== this.prevLocalCrashed;

      const minInterval = edgeTriggered ? EDGE_PUBLISH_MIN_MS : isActive ? ACTIVE_PUBLISH_MS : IDLE_PUBLISH_MS;
      if (clockMs - this.lastStatePublishMs >= minInterval) {
        this.publishState(local);
        this.lastStatePublishMs = clockMs;
        this.prevLocalAttackSide = local.attackSide;
        this.prevLocalCrashed = local.crashed;
      }

      // Open-world & On-Foot pose sync (~10Hz moving / 1Hz idle / immediate on transitions & swings)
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

        const modeChanged = !this.prevLocalOwActive || owOnFoot !== this.prevLocalOnFoot;
        const swingEdge = sw > 0.12 && this.prevLocalFootSwing <= 0.12;
        const blockChanged = owOnFoot && fb !== this.prevLocalFootBlock;

        const bikeMoved =
          !owOnFoot &&
          (Math.abs(local.speed) > 0.35 ||
            (wx !== undefined &&
              (!Number.isFinite(this.prevLocalOwWx) || Math.abs(wx - this.prevLocalOwWx) > 0.02)) ||
            (wy !== undefined &&
              (!Number.isFinite(this.prevLocalOwWy) || Math.abs(wy - this.prevLocalOwWy) > 0.02)) ||
            (ws !== undefined &&
              (!Number.isFinite(this.prevLocalOwWs) ||
                Math.abs(signedTrackDelta(ws, this.prevLocalOwWs)) > 0.02)) ||
            !Number.isFinite(this.prevLocalOwHd) ||
            Math.abs(angleDiff(hd, this.prevLocalOwHd)) > 0.018);

        const footMoved =
          owOnFoot &&
          ((fx !== undefined &&
            (!Number.isFinite(this.prevLocalFootWx) || Math.abs(fx - this.prevLocalFootWx) > 0.015)) ||
            (fy !== undefined &&
              (!Number.isFinite(this.prevLocalFootWy) || Math.abs(fy - this.prevLocalFootWy) > 0.015)) ||
            (fs !== undefined &&
              (!Number.isFinite(this.prevLocalFootWs) ||
                Math.abs(signedTrackDelta(fs, this.prevLocalFootWs)) > 0.015)) ||
            !Number.isFinite(this.prevLocalFootYaw) ||
            Math.abs(angleDiff(fyaw, this.prevLocalFootYaw)) > 0.018 ||
            sw > 0.01);

        const owInterval =
          modeChanged || swingEdge || blockChanged
            ? OW_EDGE_PUBLISH_MS
            : bikeMoved || footMoved
              ? OW_ACTIVE_PUBLISH_MS
              : OW_IDLE_PUBLISH_MS;

        if (clockMs - this.lastOwPublishMs >= owInterval) {
          this.publishOpenWorldPose(local);
          this.lastOwPublishMs = clockMs;
          this.prevLocalOwActive = true;
          this.prevLocalOnFoot = owOnFoot;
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
        }
      } else if (this.prevLocalOwActive) {
        this.publishOpenWorldClear();
        this.lastOwPublishMs = clockMs;
        this.prevLocalOwActive = false;
        this.prevLocalOnFoot = false;
        this.prevLocalFootSwing = 0;
      }
    }

    // 3. Prune stale remote peers & advance smooth dead-reckoning / interpolation (zero array alloc)
    this.remoteList.length = 0;
    let prunedAny = false;
    let prunedHost = false;
    for (const [peerId, peer] of this.peers) {
      if (clockMs - peer.lastStateAt > PEER_TIMEOUT_MS) {
        this.peers.delete(peerId);
        this.profiles.delete(peerId);
        this.openWorldPoses.delete(peerId);
        prunedAny = true;
        if (peerId === this._roomHostId) {
          prunedHost = true;
        }
        if (this.customAvatars.delete(peerId)) {
          this.callbacks.onRemoteCustomAvatar?.(peerId, null);
        }
        if (this.customSkins.delete(peerId)) {
          this.customSkinSigs.delete(peerId);
          this.callbacks.onRemoteCustomSkin?.(peerId, null);
        } else {
          this.customSkinSigs.delete(peerId);
        }
        continue;
      }
      this.integrateRemotePeer(peer, clockMs, clampedDt);
      this.remoteList.push(peer.render);
    }

    if (prunedHost) {
      this.reconcileRoomHost();
    }
    if (prunedAny) {
      this.announceLobbyRoom(false);
      if (this.lobbyBrowsing) {
        this.emitLobbyRooms();
      }
    }
  }

  publishHit(ev: Omit<CombatHitEvent, 't' | 'from' | 'fromName' | 'ts'>): void {
    if (this.disposed || !this.isRoomActive()) return;
    const packet: CombatHitEvent = {
      t: 'hit',
      from: this.clientId,
      fromName: this.name,
      to: ev.to,
      dmg: ev.dmg,
      side: ev.side,
      weapon: ev.weapon,
      knockX: ev.knockX,
      ko: ev.ko,
      s: ev.s,
      x: ev.x,
      ts: Date.now(),
    };
    const payload = textEncoder.encode(JSON.stringify(packet));
    this.sendRaw(buildPublishPacket(this.topicEventsBytes, payload, false));
  }

  publishItemEvent(ev: Omit<ItemNetEvent, 'from' | 'fromName' | 'ts'>): void {
    if (this.disposed || !this.isRoomActive()) return;
    const packet: ItemNetEvent = {
      ...ev,
      from: this.clientId,
      fromName: this.name,
      ts: Date.now(),
    };
    const payload = textEncoder.encode(JSON.stringify(packet));
    this.sendRaw(buildPublishPacket(this.topicEventsBytes, payload, false));
  }

  publishSkillEvent(ev: Omit<SkillNetEvent, 'from' | 'fromName' | 'ts'>): void {
    if (this.disposed || !this.isRoomActive()) return;
    const packet: SkillNetEvent = {
      ...ev,
      from: this.clientId,
      fromName: this.name,
      ts: Date.now(),
    };
    const payload = textEncoder.encode(JSON.stringify(packet));
    this.sendRaw(buildPublishPacket(this.topicEventsBytes, payload, false));
  }

  publishRelicEvent(ev: Omit<RelicNetEvent, 'from' | 'fromName' | 'ts'>): void {
    if (this.disposed || !this.isRoomActive()) return;
    const packet: RelicNetEvent = {
      ...ev,
      from: this.clientId,
      fromName: this.name,
      ts: Date.now(),
    };
    const payload = textEncoder.encode(JSON.stringify(packet));
    this.sendRaw(buildPublishPacket(this.topicEventsBytes, payload, false));
  }

  publishVoxelEvent(ev: Omit<VoxelNetEvent, 't' | 'from' | 'ts'>): void {
    if (this.disposed || !this.isRoomActive()) return;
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
      ts: Date.now(),
    };
    const payload = textEncoder.encode(JSON.stringify(packet));
    this.sendRaw(buildPublishPacket(this.topicEventsBytes, payload, false));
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
      ts: Date.now(),
    };
    if (this.disposed || !this.isRoomActive()) return packet;
    const payload = textEncoder.encode(JSON.stringify(packet));
    // Live broadcast to room event stream + retained snapshot for late-joining room peers
    this.sendRaw(buildPublishPacket(this.topicEventsBytes, payload, false));
    this.sendRaw(buildPublishPacket(this.topicWeatherBytes, payload, true));
    return packet;
  }

  getRemoteRiders(): RiderRenderState[] {
    return this.remoteList;
  }

  getOnlineCount(): number {
    return 1 + this.peers.size;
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
      if (ageMs > PEER_TIMEOUT_MS) continue;

      const ageSec = Math.max(0, (clockMs - peer.currSnap.arrivalMs) / 1000);
      const leadSec = Math.min(ageSec, MAX_LEAD_S_SEC);
      const liveS = peer.currSnap.s + peer.currSnap.speed * leadSec;

      if (liveS < minS) {
        minS = liveS;
        lastPeer = peer;
        lastPeerAgeSec = ageSec;
      }
    }

    if (!lastPeer || !Number.isFinite(minS)) return null;

    const spawnS = Math.max(0, minS - dsForMeters(minS, SPAWN_BEHIND_METERS));
    const peerLiveX = lastPeer.currSnap.x + lastPeer.currSnap.vx * Math.min(lastPeerAgeSec, MAX_LEAD_X_SEC);
    const shiftedX = peerLiveX >= 0 ? peerLiveX - SPAWN_LATERAL_SHIFT : peerLiveX + SPAWN_LATERAL_SHIFT;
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
    }

    this.cancelMetaQuery(null);
    this.flushConnectWaiters();
    this.clearLobbyTimers();
    this.announceRoomEmptyIfSoleMember();
    this.sendCleanDisconnect(true);
    this.clearTimers();

    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      this.mqttConnected = false;
      this.activeInRoom = false;
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      try {
        ws.close(1000);
      } catch {
        // Ignore teardown errors
      }
    }

    this.rxRemainder = null;
    this.peers.clear();
    this.profiles.clear();
    this.openWorldPoses.clear();
    this.customAvatars.clear();
    this.customSkins.clear();
    this.customSkinSigs.clear();
    this.remoteList.length = 0;
    this.setStatus('offline');
  }

  // ---- Room Switching & Lock Metadata Helpers ----

  private configureTopics(channelRoom: string): void {
    this.channelRoom = channelRoom;
    this.topicPrefix = `${TOPIC_VERSION}/${channelRoom}`;
    this.topicState = `${this.topicPrefix}/s/${this.clientId}`;
    this.topicOpenWorld = `${this.topicPrefix}/ow/${this.clientId}`;
    this.topicProfile = `${this.topicPrefix}/p/${this.clientId}`;
    this.topicAvatar = `${this.topicPrefix}/a/${this.clientId}`;
    this.topicEvents = `${this.topicPrefix}/e`;
    this.topicWeather = `${this.topicPrefix}/w`;
    this.topicRoomInfo = `${this.topicPrefix}/r`;
    this.topicWildcard = `${this.topicPrefix}/#`;
    this.statePrefix = `${this.topicPrefix}/s/`;
    this.openWorldPrefix = `${this.topicPrefix}/ow/`;
    this.profilePrefix = `${this.topicPrefix}/p/`;
    this.avatarPrefix = `${this.topicPrefix}/a/`;

    this.topicOpenWorldBytes = textEncoder.encode(this.topicOpenWorld);
    this.topicProfileBytes = textEncoder.encode(this.topicProfile);
    this.topicAvatarBytes = textEncoder.encode(this.topicAvatar);
    this.topicEventsBytes = textEncoder.encode(this.topicEvents);
    this.topicWeatherBytes = textEncoder.encode(this.topicWeather);
    this.topicRoomInfoBytes = textEncoder.encode(this.topicRoomInfo);
    const clearProfilePacket = buildPublishPacket(this.topicProfileBytes, EMPTY_BYTES, true);
    this.clearOpenWorldPacket = buildPublishPacket(this.topicOpenWorldBytes, EMPTY_BYTES, true);
    this.clearAvatarPacket = buildPublishPacket(this.topicAvatarBytes, EMPTY_BYTES, true);
    const byeEventPacket = buildPublishPacket(
      this.topicEventsBytes,
      textEncoder.encode(JSON.stringify({ t: 'bye', id: this.clientId })),
      false
    );

    // Coalesce unload cleanup into a single atomic WS frame WITHOUT DISCONNECT so EMQX LWT always backs up tab close
    const unloadLen =
      byeEventPacket.byteLength +
      clearProfilePacket.byteLength +
      this.clearAvatarPacket.byteLength +
      this.clearOpenWorldPacket.byteLength;
    this.unloadCoalescedPacket = new Uint8Array(unloadLen);
    let uOff = 0;
    this.unloadCoalescedPacket.set(byeEventPacket, uOff);
    uOff += byeEventPacket.byteLength;
    this.unloadCoalescedPacket.set(clearProfilePacket, uOff);
    uOff += clearProfilePacket.byteLength;
    this.unloadCoalescedPacket.set(this.clearAvatarPacket, uOff);
    uOff += this.clearAvatarPacket.byteLength;
    this.unloadCoalescedPacket.set(this.clearOpenWorldPacket, uOff);

    // Coalesce programmatic dispose / room-switch cleanup WITH MQTT DISCONNECT
    this.disposeCoalescedPacket = new Uint8Array(unloadLen + PKT_DISCONNECT.byteLength);
    this.disposeCoalescedPacket.set(this.unloadCoalescedPacket, 0);
    this.disposeCoalescedPacket.set(PKT_DISCONNECT, unloadLen);

    // Pre-allocate fixed PUBLISH frame for 34-byte binary state (0 bytes allocated per tick!)
    const topicStateBytes = textEncoder.encode(this.topicState);
    const stateRemaining = 2 + topicStateBytes.byteLength + STATE_PACKET_BYTES;
    const headerLen = 1 + varIntSize(stateRemaining);
    this.statePacketBuf = new Uint8Array(headerLen + stateRemaining);
    let o = 0;
    this.statePacketBuf[o++] = 0x30; // PUBLISH QoS 0, retain=false
    o = writeVarInt(this.statePacketBuf, o, stateRemaining);
    o = writeMqttString(this.statePacketBuf, o, topicStateBytes);
    this.statePayloadView = new DataView(this.statePacketBuf.buffer, o, STATE_PACKET_BYTES);
  }

  private async switchChannel(
    displayRoom: string,
    newChannelRoom: string,
    locked: boolean,
    roomPassword: string,
    roomLockHash: string,
    claimHost: boolean,
    gen: number,
    initialTitle = ''
  ): Promise<void> {
    this.cancelMetaQuery(null);

    // Cleanly announce departure & clear old retained profile/avatar if we were active in a previous room
    if (this.activeInRoom && this.isConnected()) {
      this.announceRoomEmptyIfSoleMember();
      this.sendCleanDisconnect(true);
    } else if (this.isConnected()) {
      this.sendRaw(PKT_DISCONNECT);
    }

    // Tear down existing socket quietly before opening a fresh socket with updated LWT
    this.clearTimers();
    this.lobbySubscribed = false;
    this.lobbySubPacketId = 0;
    if (this.ws) {
      const oldWs = this.ws;
      this.ws = null;
      this.mqttConnected = false;
      this.activeInRoom = false;
      oldWs.onopen = null;
      oldWs.onmessage = null;
      oldWs.onerror = null;
      oldWs.onclose = null;
      try {
        oldWs.close(1000);
      } catch {
        // Ignore
      }
    }

    // Clear all remote state from the previous room
    for (const peerId of this.customAvatars.keys()) {
      this.callbacks.onRemoteCustomAvatar?.(peerId, null);
    }
    for (const peerId of this.customSkins.keys()) {
      this.callbacks.onRemoteCustomSkin?.(peerId, null);
    }
    this.peers.clear();
    this.profiles.clear();
    this.openWorldPoses.clear();
    this.customAvatars.clear();
    this.customSkins.clear();
    this.customSkinSigs.clear();
    this.remoteList.length = 0;

    // Reconfigure topics, LWT & pre-allocated binary header, and re-arm 5m behind-last-player discovery
    this._displayRoom = displayRoom;
    const resolvedTitle =
      displayRoom !== 'global' && claimHost
        ? sanitizeRoomTitle(initialTitle, displayRoom)
        : displayRoom;
    this._roomTitle = resolvedTitle;
    this._roomHostId = displayRoom !== 'global' && claimHost ? this.clientId : '';
    this._roomInfoRev = displayRoom !== 'global' && claimHost && resolvedTitle !== displayRoom ? 1 : 0;
    this._roomInfoTs = this._roomInfoRev > 0 ? Date.now() : 0;
    this._isRoomLocked = locked;
    this._roomPassword = locked ? roomPassword : '';
    this._roomLockHash = locked ? roomLockHash : '';
    if (locked && displayRoom !== 'global') {
      this.topicMeta = `${META_TOPIC_PREFIX}${displayRoom}`;
      this.topicMetaBytes = textEncoder.encode(this.topicMeta);
      this.topicMetaQuery = `${META_QUERY_TOPIC_PREFIX}${displayRoom}`;
    } else {
      this.topicMeta = '';
      this.topicMetaBytes = null;
      this.topicMetaQuery = '';
    }
    this.lastMetaReplyMs = -Infinity;
    this.lastLobbyAnnounceMs = -Infinity;
    this.lastRoomInfoPublishMs = -Infinity;
    this.configureTopics(newChannelRoom);

    this.didSendBye = false;
    this.initialSpawnDone = false;
    this.subackAtMs = null;
    this.firstLivePeerAtMs = null;
    this.lastStatePublishMs = -Infinity;
    this.lastOwPublishMs = -Infinity;
    this.lastProfilePublishMs = -Infinity;
    this.prevLocalOwActive = false;
    this.prevLocalOnFoot = false;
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
    this.seq = 0;
    this.roomSubPacketId = 0;

    if (this.disposed || gen !== this.roomSwitchGen) return;

    this.openSocket();
    await this.waitForConnected(CONNECT_WAIT_TIMEOUT_MS);
  }

  private waitForConnected(timeoutMs: number): Promise<boolean> {
    if (this.isConnected()) return Promise.resolve(true);
    if (this.disposed) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      let done = false;
      const finish = (ok: boolean) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(ok);
      };
      const timer = setTimeout(() => finish(this.isConnected()), timeoutMs);
      this.connectWaiters.push(() => finish(this.isConnected()));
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

  private queryRoomMeta(slug: string): Promise<RoomMeta | null> {
    this.cancelMetaQuery(null);
    if (!this.isConnected() || this.disposed) {
      return Promise.resolve(null);
    }

    const topic = `${META_TOPIC_PREFIX}${slug}`;
    const queryTopicBytes = textEncoder.encode(`${META_QUERY_TOPIC_PREFIX}${slug}`);
    const packetId = this.nextPacketId();

    return new Promise<RoomMeta | null>((resolve) => {
      const q: PendingMetaQuery = {
        topic,
        queryTopicBytes,
        packetId,
        subackReceived: false,
        timer: null,
        retryTimer: null,
        hardTimer: null,
        staleMeta: null,
        resolve,
      };
      q.hardTimer = setTimeout(() => {
        if (this.metaQuery === q) {
          this.finishMetaQuery(q.staleMeta);
        }
      }, META_QUERY_HARD_TIMEOUT_MS);

      this.metaQuery = q;
      this.sendRaw(buildSubscribePacket(packetId, topic));
    });
  }

  private finishMetaQuery(meta: RoomMeta | null): void {
    const q = this.metaQuery;
    if (!q) return;
    this.metaQuery = null;
    if (q.timer !== null) clearTimeout(q.timer);
    if (q.retryTimer !== null) clearTimeout(q.retryTimer);
    if (q.hardTimer !== null) clearTimeout(q.hardTimer);
    if (this.isConnected()) {
      this.sendRaw(buildUnsubscribePacket(this.nextPacketId(), q.topic));
    }
    q.resolve(meta);
  }

  private cancelMetaQuery(meta: RoomMeta | null): void {
    const q = this.metaQuery;
    if (!q) return;
    this.metaQuery = null;
    if (q.timer !== null) clearTimeout(q.timer);
    if (q.retryTimer !== null) clearTimeout(q.retryTimer);
    if (q.hardTimer !== null) clearTimeout(q.hardTimer);
    q.resolve(meta);
  }

  private enterActiveRoom(): void {
    if (this.disposed || !this.isConnected()) return;
    if (this.pendingMetaPacket !== null) {
      this.sendRaw(this.pendingMetaPacket);
      this.pendingMetaPacket = null;
    }
    this.activeInRoom = true;
    const pid = this.nextPacketId();
    this.roomSubPacketId = pid;
    this.sendRaw(buildSubscribePacket(pid, this.topicWildcard));
    // Listen for live lobby queries so active rooms always appear in the lobby list
    this.sendRaw(buildSubscribePacket(this.nextPacketId(), LOBBY_QUERY_TOPIC));
    // Listen for live lock-metadata probes so locked rooms stay protected even when brokers disable retained messages
    if (this._isRoomLocked && this._roomLockHash && this.topicMetaQuery) {
      this.sendRaw(buildSubscribePacket(this.nextPacketId(), this.topicMetaQuery));
    }
    if (this.lobbyBrowsing) {
      this.subscribeLobbyRooms();
    }
    const now = monotonicNow();
    this.publishProfile(now);
    if (this.customAvatar !== null) {
      this.publishCustomAvatar();
    }
    if (this.isRoomHost) {
      this.publishRoomInfo(now);
    }
    this.announceLobbyRoom(true);
    this.emitRoomInfo();
    if (this.lobbyBrowsing) {
      this.emitLobbyRooms();
    }
    this.lastStatePublishMs = -Infinity;
    this.lastOwPublishMs = -Infinity;
    this.prevLocalOwActive = false;
    this.prevLocalOnFoot = false;
  }

  private emitRoomInfo(): void {
    this.callbacks.onRoomInfoChange?.(this.getRoomInfo());
  }

  private isLobbyRep(): boolean {
    if (!this.isRoomActive()) return false;
    if (this._displayRoom !== 'global') {
      if (this._roomHostId === this.clientId) return true;
      if (this._roomHostId && this.peers.has(this._roomHostId)) return false;
    }
    for (const peerId of this.peers.keys()) {
      if (peerId < this.clientId) return false;
    }
    return true;
  }

  private publishRoomInfo(clockMs: number): void {
    if (!this.isRoomActive() || this._displayRoom === 'global' || !this._roomHostId) return;
    this.lastRoomInfoPublishMs = clockMs;
    const payload = textEncoder.encode(
      JSON.stringify({
        t: this.roomTitle,
        h: this._roomHostId,
        rev: this._roomInfoRev,
        ts: this._roomInfoTs || Date.now(),
      })
    );
    this.sendRaw(buildPublishPacket(this.topicRoomInfoBytes, payload, true));
  }

  private announceLobbyRoom(force: boolean): void {
    if (!this.isRoomActive() || !this.isLobbyRep()) return;
    const now = monotonicNow();
    if (!force && now - this.lastLobbyAnnounceMs < LOBBY_ANNOUNCE_MIN_INTERVAL_MS) return;
    this.lastLobbyAnnounceMs = now;
    const payload = textEncoder.encode(
      JSON.stringify({
        s: this._displayRoom,
        t: this.roomTitle,
        c: this.getOnlineCount(),
        l: this._isRoomLocked && this._displayRoom !== 'global',
        h: this._roomHostId,
        ts: Date.now(),
      })
    );
    this.sendRaw(buildPublishPacket(LOBBY_ROOMS_TOPIC_BYTES, payload, false));
  }

  private announceRoomEmptyIfSoleMember(): void {
    if (!this.isRoomActive() || this.peers.size > 0) return;
    const payload = textEncoder.encode(
      JSON.stringify({
        s: this._displayRoom,
        t: this.roomTitle,
        c: 0,
        l: false,
        h: '',
        ts: Date.now(),
      })
    );
    this.sendRaw(buildPublishPacket(LOBBY_ROOMS_TOPIC_BYTES, payload, false));
  }

  private subscribeLobbyRooms(): void {
    if (!this.isConnected() || this.disposed) return;
    const pid = this.nextPacketId();
    this.lobbySubPacketId = pid;
    this.lobbySubscribed = true;
    this.sendRaw(buildSubscribePacket(pid, LOBBY_ROOMS_TOPIC));
  }

  private sendLobbyProbe(): void {
    if (!this.isConnected() || this.disposed) return;
    this.sendRaw(buildPublishPacket(LOBBY_QUERY_TOPIC_BYTES, META_PROBE_PAYLOAD, false));
    if (this.lobbyRetryTimer !== null) {
      clearTimeout(this.lobbyRetryTimer);
    }
    this.lobbyRetryTimer = setTimeout(() => {
      this.lobbyRetryTimer = null;
      if (this.lobbyBrowsing && this.isConnected() && !this.disposed) {
        this.sendRaw(buildPublishPacket(LOBBY_QUERY_TOPIC_BYTES, META_PROBE_PAYLOAD, false));
      }
    }, LOBBY_PROBE_RETRY_MS);
  }

  private clearLobbyTimers(): void {
    if (this.lobbyRetryTimer !== null) {
      clearTimeout(this.lobbyRetryTimer);
      this.lobbyRetryTimer = null;
    }
    if (this.lobbyPruneTimer !== null) {
      clearInterval(this.lobbyPruneTimer);
      this.lobbyPruneTimer = null;
    }
  }

  private pruneLobbyRooms(emit = true): void {
    const now = monotonicNow();
    let changed = false;
    for (const [slug, entry] of this.lobbyRooms) {
      if (now - entry.updatedAt > LOBBY_ROOM_TTL_MS || entry.count <= 0) {
        this.lobbyRooms.delete(slug);
        changed = true;
      }
    }
    if (changed && emit && this.lobbyBrowsing) {
      this.emitLobbyRooms();
    }
  }

  private emitLobbyRooms(): void {
    this.callbacks.onLobbyRoomsChange?.(this.getLobbyRooms());
  }

  private reconcileRoomHost(): void {
    if (!this.activeInRoom || this._displayRoom === 'global') return;
    if (this._roomHostId === this.clientId) return;
    if (this._roomHostId && (this.peers.has(this._roomHostId) || this.profiles.has(this._roomHostId))) {
      return;
    }
    let nextHost = this.clientId;
    for (const peerId of this.peers.keys()) {
      if (peerId < nextHost) nextHost = peerId;
    }
    if (nextHost !== this._roomHostId) {
      this._roomHostId = nextHost;
      this.emitRoomInfo();
      if (this.isRoomHost) {
        this._roomInfoRev += 1;
        this._roomInfoTs = Date.now();
        this.publishRoomInfo(monotonicNow());
        this.announceLobbyRoom(true);
      }
    }
  }

  private replyRoomLockMeta(): void {
    if (!this.isRoomActive() || !this._isRoomLocked || !this._roomLockHash || !this.topicMetaBytes) {
      return;
    }
    const now = monotonicNow();
    if (now - this.lastMetaReplyMs < META_REPLY_MIN_INTERVAL_MS) return;
    this.lastMetaReplyMs = now;
    const payload = textEncoder.encode(
      JSON.stringify({
        l: true,
        h: this._roomLockHash,
        ts: Date.now(),
      })
    );
    this.sendRaw(buildPublishPacket(this.topicMetaBytes, payload, true));
  }

  private async runInitialUrlLockCheck(slug: string, gen: number): Promise<void> {
    const meta = await this.queryRoomMeta(slug);
    if (this.disposed || gen !== this.roomSwitchGen || !this.isConnected()) return;

    const initialPwd = this.pendingInitialPassword;
    this.pendingInitialMetaCheck = false;
    this.pendingInitialPassword = '';

    if (meta !== null && isFreshLockedMeta(meta)) {
      if (!initialPwd) {
        this._isRoomLocked = true;
        this._roomPassword = '';
        this._roomLockHash = '';
        this.awaitingPassword = true;
        this.activeInRoom = false;
        this.callbacks.onRoomPasswordRequired?.(slug, 'password_required');
        return;
      }
      if (verifyHash(slug, initialPwd) !== meta.h) {
        this._isRoomLocked = true;
        this._roomPassword = '';
        this._roomLockHash = '';
        this.awaitingPassword = true;
        this.activeInRoom = false;
        this.callbacks.onRoomPasswordRequired?.(slug, 'wrong_password');
        return;
      }
      const isolatedChannel = `${slug}__${channelHash(slug, initialPwd)}`;
      this.awaitingPassword = false;
      await this.switchChannel(slug, isolatedChannel, true, initialPwd, meta.h, false, gen);
      if (this.disposed || gen !== this.roomSwitchGen) return;
      this.emitRoomInfo();
      return;
    }

    if (initialPwd) {
      const lockHash = verifyHash(slug, initialPwd);
      const metaTopicBytes = textEncoder.encode(`${META_TOPIC_PREFIX}${slug}`);
      const metaPayload = textEncoder.encode(
        JSON.stringify({
          l: true,
          h: lockHash,
          ts: Date.now(),
        })
      );
      this.pendingMetaPacket = buildPublishPacket(metaTopicBytes, metaPayload, true);
      const isolatedChannel = `${slug}__${channelHash(slug, initialPwd)}`;
      this.awaitingPassword = false;
      await this.switchChannel(slug, isolatedChannel, true, initialPwd, lockHash, true, gen);
      if (this.disposed || gen !== this.roomSwitchGen) return;
      this.emitRoomInfo();
      return;
    }

    this._isRoomLocked = false;
    this._roomPassword = '';
    this._roomLockHash = '';
    this.awaitingPassword = false;
    this.enterActiveRoom();
  }

  // ---- Native MQTT 3.1.1 WebSocket Transport ----

  private isConnected(): boolean {
    return this.mqttConnected && this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  private isRoomActive(): boolean {
    return this.activeInRoom && this.isConnected();
  }

  private nextPacketId(): number {
    const id = this.packetId;
    this.packetId = id >= 0xffff ? 1 : id + 1;
    return id;
  }

  private openSocket(): void {
    if (this.disposed) return;

    this.clearTimers();
    this.mqttConnected = false;
    this.activeInRoom = false;
    this.awaitingPingResp = false;
    this.rxRemainder = null;
    this.setStatus('connecting');

    let ws: WebSocket;
    try {
      ws = new WebSocket(BROKER_URL, 'mqtt');
    } catch {
      this.setStatus('offline');
      this.scheduleReconnect();
      return;
    }

    ws.binaryType = 'arraybuffer';
    this.ws = ws;

    this.connectTimer = setTimeout(() => {
      if (this.ws !== ws || this.mqttConnected) return;
      try {
        ws.close();
      } catch {
        // Ignore
      }
    }, CONNECT_TIMEOUT_MS);

    ws.onopen = () => {
      if (this.disposed || this.ws !== ws) return;
      this.sendRaw(buildConnectPacket(this.clientId, this.topicProfile));
    };

    ws.onmessage = (ev: MessageEvent) => {
      if (this.disposed || this.ws !== ws) return;
      if (ev.data instanceof ArrayBuffer) {
        this.processIncomingBytes(new Uint8Array(ev.data));
      } else if (ev.data instanceof Blob) {
        void ev.data.arrayBuffer().then((ab) => {
          if (!this.disposed && this.ws === ws) {
            this.processIncomingBytes(new Uint8Array(ab));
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
      this.mqttConnected = false;
      this.activeInRoom = false;
      this.lobbySubscribed = false;
      this.lobbySubPacketId = 0;
      this.rxRemainder = null;
      this.cancelMetaQuery(null);
      this.clearTimers();
      if (!this.disposed) {
        this.setStatus('offline');
        this.scheduleReconnect();
      }
    };
  }

  private scheduleReconnect(): void {
    if (this.disposed || this.reconnectTimer !== null) return;
    const base = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * (1 << Math.min(this.reconnectAttempt, 4)));
    const jitter = base * (0.85 + Math.random() * 0.3);
    this.reconnectAttempt++;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.disposed) {
        this.openSocket();
      }
    }, Math.round(jitter));
  }

  private startKeepalive(): void {
    if (this.pingTimer !== null) clearInterval(this.pingTimer);
    this.awaitingPingResp = false;
    this.pingTimer = setInterval(() => {
      if (this.disposed || !this.isConnected()) return;
      this.awaitingPingResp = true;
      this.sendRaw(PKT_PINGREQ);
      if (this.pingTimeoutTimer !== null) clearTimeout(this.pingTimeoutTimer);
      this.pingTimeoutTimer = setTimeout(() => {
        if (!this.disposed && this.awaitingPingResp && this.ws) {
          try {
            this.ws.close();
          } catch {
            // Trigger clean reconnect
          }
        }
      }, PING_TIMEOUT_MS);
    }, PING_INTERVAL_MS);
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
    if (this.pingTimeoutTimer !== null) {
      clearTimeout(this.pingTimeoutTimer);
      this.pingTimeoutTimer = null;
    }
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private sendRaw(buf: Uint8Array): void {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(buf);
    } catch {
      // Socket closing; onclose will recover
    }
  }

  private processIncomingBytes(chunk: Uint8Array): void {
    let buf: Uint8Array;
    if (this.rxRemainder !== null) {
      const merged = new Uint8Array(this.rxRemainder.byteLength + chunk.byteLength);
      merged.set(this.rxRemainder, 0);
      merged.set(chunk, this.rxRemainder.byteLength);
      this.rxRemainder = null;
      buf = merged;
    } else {
      buf = chunk;
    }

    let offset = 0;
    const total = buf.byteLength;

    while (offset < total) {
      const header = buf[offset];
      let multiplier = 1;
      let remaining = 0;
      let pos = offset + 1;
      let varintDone = false;

      while (pos < total) {
        const encoded = buf[pos++];
        remaining += (encoded & 0x7f) * multiplier;
        if ((encoded & 0x80) === 0) {
          varintDone = true;
          break;
        }
        multiplier *= 128;
        if (multiplier > 2_097_152) {
          // Malformed MQTT remaining length -> reset connection
          this.ws?.close();
          return;
        }
      }

      if (!varintDone) {
        this.rxRemainder = buf.slice(offset);
        return;
      }

      if (remaining > MAX_INCOMING_PACKET_BYTES) {
        // Protect memory against oversized frames on public broker
        this.ws?.close();
        return;
      }

      const packetEnd = pos + remaining;
      if (packetEnd > total) {
        this.rxRemainder = buf.slice(offset);
        return;
      }

      this.dispatchControlPacket(header, buf, pos, packetEnd);
      offset = packetEnd;
    }
  }

  private dispatchControlPacket(header: number, buf: Uint8Array, bodyStart: number, bodyEnd: number): void {
    const type = header >>> 4;

    switch (type) {
      case 2: {
        // CONNACK
        if (bodyEnd - bodyStart < 2) return;
        const returnCode = buf[bodyStart + 1];
        if (this.connectTimer !== null) {
          clearTimeout(this.connectTimer);
          this.connectTimer = null;
        }
        if (returnCode !== 0) {
          this.ws?.close();
          return;
        }
        this.mqttConnected = true;
        this.reconnectAttempt = 0;
        this.didSendBye = false;
        this.setStatus('online');
        this.startKeepalive();

        if (this.pendingInitialMetaCheck) {
          this.flushConnectWaiters();
          // Verify whether initial URL ?room=<slug> is password-locked before entering
          void this.runInitialUrlLockCheck(this._displayRoom, this.roomSwitchGen);
        } else if (!this.awaitingPassword) {
          this.enterActiveRoom();
          this.flushConnectWaiters();
        } else {
          if (this.lobbyBrowsing && !this.lobbySubscribed) {
            this.subscribeLobbyRooms();
          }
          this.flushConnectWaiters();
        }
        return;
      }

      case 9: {
        // SUBACK
        if (bodyEnd - bodyStart < 3) return;
        const pid = (buf[bodyStart] << 8) | buf[bodyStart + 1];
        const granted = buf[bodyStart + 2];

        if (this.metaQuery && this.metaQuery.packetId === pid) {
          const q = this.metaQuery;
          q.subackReceived = true;
          if (granted === 0x80) {
            this.finishMetaQuery(q.staleMeta);
          } else if (q.timer === null) {
            // Actively probe live members of the locked room in case the broker ignores retained messages
            this.sendRaw(buildPublishPacket(q.queryTopicBytes, META_PROBE_PAYLOAD, false));
            q.retryTimer = setTimeout(() => {
              if (this.metaQuery === q && this.isConnected()) {
                this.sendRaw(buildPublishPacket(q.queryTopicBytes, META_PROBE_PAYLOAD, false));
              }
            }, META_PROBE_RETRY_MS);
            q.timer = setTimeout(() => {
              if (this.metaQuery === q) {
                this.finishMetaQuery(q.staleMeta);
              }
            }, META_POST_SUBACK_WAIT_MS);
          }
          return;
        }

        if (this.lobbyBrowsing && pid === this.lobbySubPacketId && granted !== 0x80) {
          this.sendLobbyProbe();
          return;
        }

        if (
          this.activeInRoom &&
          pid === this.roomSubPacketId &&
          granted !== 0x80 &&
          !this.initialSpawnDone &&
          this.subackAtMs === null
        ) {
          this.subackAtMs = monotonicNow();
        }
        return;
      }

      case 3: {
        // PUBLISH
        if (bodyEnd - bodyStart < 2) return;
        const qos = (header >>> 1) & 0x03;
        const isRetained = (header & 0x01) !== 0;
        const topicLen = (buf[bodyStart] << 8) | buf[bodyStart + 1];
        const topicStart = bodyStart + 2;
        let payloadStart = topicStart + topicLen;
        if (payloadStart > bodyEnd) return;

        const topic = textDecoder.decode(buf.subarray(topicStart, payloadStart));

        if (qos > 0) {
          if (payloadStart + 2 > bodyEnd) return;
          if (qos === 1) {
            this.pubackBuf[2] = buf[payloadStart];
            this.pubackBuf[3] = buf[payloadStart + 1];
            this.sendRaw(this.pubackBuf);
          }
          payloadStart += 2;
        }

        const payload = buf.subarray(payloadStart, bodyEnd);
        this.handleMessage(topic, payload, isRetained);
        return;
      }

      case 11: {
        // UNSUBACK
        return;
      }

      case 13: {
        // PINGRESP
        this.awaitingPingResp = false;
        if (this.pingTimeoutTimer !== null) {
          clearTimeout(this.pingTimeoutTimer);
          this.pingTimeoutTimer = null;
        }
        return;
      }

      default:
        return;
    }
  }

  // ---- Application Sync Protocol ----

  private resolveClockMs(nowMs: number): number {
    const mono = monotonicNow();
    return Number.isFinite(nowMs) && Math.abs(nowMs - mono) < 5000 ? nowMs : mono;
  }

  private setStatus(next: ConnectionStatus): void {
    if (this.status === next) return;
    this.status = next;
    this.callbacks.onStatus(next);
  }

  private sendCleanDisconnect(includeMqttDisconnect: boolean): void {
    if (this.didSendBye || !this.isRoomActive()) return;
    this.didSendBye = true;
    this.sendRaw(includeMqttDisconnect ? this.disposeCoalescedPacket : this.unloadCoalescedPacket);
  }

  private publishProfile(clockMs: number): void {
    if (!this.isRoomActive()) return;
    this.lastProfilePublishMs = clockMs;
    const body: Record<string, unknown> = {
      n: this.name,
      c: this.colorIdx,
      a: this.avatarIdx,
      ko: this.lastPublishedKos,
      ts: Date.now(),
    };
    if (this.customSkin !== null) {
      body.sk = packCustomSkin(this.customSkin);
    }
    const payload = textEncoder.encode(JSON.stringify(body));
    this.sendRaw(buildPublishPacket(this.topicProfileBytes, payload, true));
  }

  private publishCustomAvatar(): void {
    if (!this.isRoomActive()) return;
    if (this.customAvatar === null) {
      this.sendRaw(this.clearAvatarPacket);
      return;
    }
    const payload = textEncoder.encode(this.customAvatar);
    this.sendRaw(buildPublishPacket(this.topicAvatarBytes, payload, true));
  }

  private publishState(local: RiderRenderState): void {
    const ws = this.ws;
    if (!this.activeInRoom || !this.mqttConnected || !ws || ws.readyState !== WebSocket.OPEN) return;
    if (ws.bufferedAmount > MAX_WS_BUFFERED_BYTES) return;

    const view = this.statePayloadView;
    const vxScaled = clamp(Math.round(local.vx * 100), -32768, 32767);
    const leanScaled = clamp(Math.round(local.lean * 1000), -32768, 32767);
    const hpByte = clamp(Math.round(local.hp), 0, 100);

    let flags = 0;
    flags |= local.weapon & 0x03;
    flags |= (local.attackSide & 0x03) << 2;
    if (local.nitroActive) flags |= 1 << 4;
    if (local.wheelie > 0.15) flags |= 1 << 5;
    if (local.crashed) flags |= 1 << 6;
    if (local.braking) flags |= 1 << 7;

    const attackPhaseByte = clamp(Math.round(local.attackPhase * 255), 0, 255);
    const seqByte = this.seq & 0xff;
    this.seq = (this.seq + 1) & 0xff;

    const wheelieChargeByte = clamp(Math.round(local.wheelieCharge * 255), 0, 255);
    let itemBits = 0;
    if (local.heldItem && isValidItemType(local.heldItem)) {
      itemBits |= (ITEM_BY_ID[local.heldItem].idx + 1) & 0x0f;
    }
    if (local.magnetTimer > 0) itemBits |= 1 << 4;
    if (local.turboShieldTimer > 0) itemBits |= 1 << 5;
    if (local.spinOutTimer > 0) itemBits |= 1 << 6;
    if ((local.weapon & 0x04) !== 0) itemBits |= 1 << 7;

    view.setFloat64(0, local.s, true);
    view.setFloat32(8, local.x, true);
    view.setFloat32(12, local.y, true);
    view.setFloat32(16, local.speed, true);
    view.setInt16(20, vxScaled, true);
    view.setInt16(22, leanScaled, true);
    view.setUint8(24, hpByte);
    view.setUint8(25, flags);
    view.setUint8(26, attackPhaseByte);
    view.setUint8(27, seqByte);
    view.setUint32(28, Date.now() >>> 0, true);
    view.setUint8(32, wheelieChargeByte);
    view.setUint8(33, itemBits);

    try {
      ws.send(this.statePacketBuf);
    } catch {
      // Socket closing; onclose will recover
    }
  }

  private publishOpenWorldPose(local: RiderRenderState): void {
    const ws = this.ws;
    if (!this.activeInRoom || !this.mqttConnected || !ws || ws.readyState !== WebSocket.OPEN) return;
    if (ws.bufferedAmount > MAX_WS_BUFFERED_BYTES) return;

    const body: Record<string, number> = {
      f: local.freeRoam ? 1 : 0,
      of: local.onFoot ? 1 : 0,
    };
    if (local.worldX !== undefined && Number.isFinite(local.worldX)) body.wx = round3(local.worldX);
    if (local.worldY !== undefined && Number.isFinite(local.worldY)) body.wy = round3(local.worldY);
    if (local.worldS !== undefined && Number.isFinite(local.worldS)) body.ws = round3(wrapTrackS(local.worldS));
    if (local.heading !== undefined && Number.isFinite(local.heading)) body.hd = round3(normalizeAngle(local.heading));

    if (local.onFoot) {
      if (local.footWx !== undefined && Number.isFinite(local.footWx)) body.fx = round3(local.footWx);
      if (local.footWy !== undefined && Number.isFinite(local.footWy)) body.fy = round3(local.footWy);
      if (local.footWs !== undefined && Number.isFinite(local.footWs)) body.fs = round3(wrapTrackS(local.footWs));
      if (local.footYaw !== undefined && Number.isFinite(local.footYaw)) body.fyaw = round3(normalizeAngle(local.footYaw));
      if (local.footWalkPhase !== undefined && Number.isFinite(local.footWalkPhase)) {
        body.wp = round2(local.footWalkPhase);
      }
      if (local.footBlock !== undefined && Number.isFinite(local.footBlock)) {
        body.fb = clamp(Math.trunc(local.footBlock), 1, 10);
      }
      if (local.footSwing !== undefined && Number.isFinite(local.footSwing) && local.footSwing > 0.005) {
        body.sw = round3(clamp(local.footSwing, 0, 1));
      }
    }

    const payload = textEncoder.encode(JSON.stringify(body));
    this.sendRaw(buildPublishPacket(this.topicOpenWorldBytes, payload, true));
  }

  private publishOpenWorldClear(): void {
    if (!this.isRoomActive()) return;
    const payload = textEncoder.encode('{"f":0,"of":0}');
    this.sendRaw(buildPublishPacket(this.topicOpenWorldBytes, payload, true));
  }

  private handleMessage(topic: string, payload: Uint8Array, isRetained: boolean): void {
    // Intercept room lock metadata query responses first
    if (this.metaQuery && topic === this.metaQuery.topic) {
      const parsed = parseRoomMeta(payload);
      if (parsed !== null && isFreshLockedMeta(parsed)) {
        this.finishMetaQuery(parsed);
      } else if (parsed !== null) {
        this.metaQuery.staleMeta = parsed;
      }
      return;
    }

    if (this.lobbyBrowsing && topic === LOBBY_ROOMS_TOPIC) {
      this.handleLobbyRoomPacket(payload);
      return;
    }

    if (!this.activeInRoom) return;

    if (topic === LOBBY_QUERY_TOPIC) {
      this.announceLobbyRoom(false);
      return;
    }

    if (this._isRoomLocked && this.topicMetaQuery && topic === this.topicMetaQuery) {
      this.replyRoomLockMeta();
      return;
    }

    if (topic === this.topicRoomInfo) {
      this.handleRoomInfoPacket(payload);
      return;
    }

    if (topic.startsWith(this.statePrefix)) {
      if (isRetained) return; // Never accept retained state ghosts as live riders
      const peerId = topic.slice(this.statePrefix.length);
      if (!peerId || peerId === this.clientId) return;
      this.handleStatePacket(peerId, payload);
      return;
    }

    if (topic.startsWith(this.openWorldPrefix)) {
      const peerId = topic.slice(this.openWorldPrefix.length);
      if (!peerId || peerId === this.clientId) return;
      this.handleOpenWorldPacket(peerId, payload);
      return;
    }

    if (topic.startsWith(this.profilePrefix)) {
      const peerId = topic.slice(this.profilePrefix.length);
      if (!peerId || peerId === this.clientId) return;
      this.handleProfilePacket(peerId, payload);
      return;
    }

    if (topic.startsWith(this.avatarPrefix)) {
      const peerId = topic.slice(this.avatarPrefix.length);
      if (!peerId || peerId === this.clientId) return;
      this.handleCustomAvatarPacket(peerId, payload);
      return;
    }

    if (topic === this.topicEvents) {
      if (isRetained) return;
      this.handleEventPacket(payload);
      return;
    }

    if (topic === this.topicWeather) {
      // Live updates arrive via topicEvents; retained topicWeather syncs late-joining room peers
      if (!isRetained) return;
      this.handleRetainedWeatherPacket(payload);
    }
  }

  private handleStatePacket(peerId: string, payload: Uint8Array): void {
    if (payload.byteLength < STATE_PACKET_MIN_BYTES) return;

    const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
    const s = view.getFloat64(0, true);
    const x = view.getFloat32(8, true);
    const y = view.getFloat32(12, true);
    const speed = view.getFloat32(16, true);
    if (!Number.isFinite(s) || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(speed)) {
      return;
    }

    const vx = view.getInt16(20, true) / 100;
    const lean = view.getInt16(22, true) / 1000;
    const hp = clamp(view.getUint8(24), 0, 100);
    const flags = view.getUint8(25);
    const weaponLow = flags & 0x03;
    let weaponRaw = weaponLow;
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

    // Extended 34-byte fields (gracefully falls back for legacy 32-byte packets)
    let wheelieCharge = wheelie ? 0.65 : 0;
    let heldItem: ItemType | null = null;
    let magnetActive = false;
    let turboShield = false;
    let spinOut = false;
    if (payload.byteLength >= STATE_PACKET_BYTES) {
      wheelieCharge = view.getUint8(32) / 255;
      const itemBits = view.getUint8(33);
      const heldCode = itemBits & 0x0f;
      if (heldCode >= 1 && heldCode <= ITEMS.length) {
        heldItem = ITEMS[heldCode - 1].id;
      }
      magnetActive = (itemBits & (1 << 4)) !== 0;
      turboShield = (itemBits & (1 << 5)) !== 0;
      spinOut = (itemBits & (1 << 6)) !== 0;
      if ((itemBits & (1 << 7)) !== 0) {
        weaponRaw |= 0x04;
      }
    }
    const weapon: WeaponType =
      weaponRaw >= 0 && weaponRaw <= 6 ? (weaponRaw as WeaponType) : 0;

    const cx = clamp(x, -100000, 100000);
    const cy = clamp(y, -64, 256);
    const cspeed = clamp(speed, -10, 120);
    const cvx = clamp(vx, -40, 40);
    const clean = clamp(lean, -1.5, 1.5);

    const existing = this.peers.get(peerId);
    if (existing) {
      // Ignore stale / duplicate out-of-order packets (wrapping 8-bit seq) unless quiet for > 2s
      if (arrivalMs - existing.lastStateAt < 2000) {
        const diff = (seq - existing.lastSeq) & 0xff;
        if (diff === 0 || diff >= 128) return;
      }
      // Zero-GC in-place snapshot update
      copySnapshot(existing.prevSnap, existing.currSnap);
      const dst = existing.currSnap;
      dst.s = s;
      dst.x = cx;
      dst.y = cy;
      dst.speed = cspeed;
      dst.vx = cvx;
      dst.lean = clean;
      dst.hp = hp;
      dst.weapon = weapon;
      dst.attackSide = attackSide;
      dst.attackPhase = attackPhase;
      dst.nitroActive = nitroActive;
      dst.wheelie = wheelie;
      dst.crashed = crashed;
      dst.braking = braking;
      dst.wheelieCharge = wheelieCharge;
      dst.heldItem = heldItem;
      dst.magnetActive = magnetActive;
      dst.turboShield = turboShield;
      dst.spinOut = spinOut;
      dst.seq = seq;
      dst.sentTs = sentTs;
      dst.arrivalMs = arrivalMs;
      existing.lastSeq = seq;
      existing.lastStateAt = arrivalMs;
      return;
    }

    const currSnap = createEmptySnapshot();
    currSnap.s = s;
    currSnap.x = cx;
    currSnap.y = cy;
    currSnap.speed = cspeed;
    currSnap.vx = cvx;
    currSnap.lean = clean;
    currSnap.hp = hp;
    currSnap.weapon = weapon;
    currSnap.attackSide = attackSide;
    currSnap.attackPhase = attackPhase;
    currSnap.nitroActive = nitroActive;
    currSnap.wheelie = wheelie;
    currSnap.crashed = crashed;
    currSnap.braking = braking;
    currSnap.wheelieCharge = wheelieCharge;
    currSnap.heldItem = heldItem;
    currSnap.magnetActive = magnetActive;
    currSnap.turboShield = turboShield;
    currSnap.spinOut = spinOut;
    currSnap.seq = seq;
    currSnap.sentTs = sentTs;
    currSnap.arrivalMs = arrivalMs;

    const prevSnap = createEmptySnapshot();
    copySnapshot(prevSnap, currSnap);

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
    };

    const pendingOw = this.openWorldPoses.get(peerId) ?? null;
    if (pendingOw) {
      render.freeRoam = pendingOw.freeRoam;
      render.onFoot = pendingOw.onFoot;
      if (pendingOw.wx !== undefined) render.worldX = pendingOw.wx;
      if (pendingOw.wy !== undefined) render.worldY = pendingOw.wy;
      if (pendingOw.ws !== undefined) render.worldS = pendingOw.ws;
      if (pendingOw.hd !== undefined) render.heading = pendingOw.hd;
      if (pendingOw.onFoot) {
        if (pendingOw.fx !== undefined) render.footWx = pendingOw.fx;
        if (pendingOw.fy !== undefined) render.footWy = pendingOw.fy;
        if (pendingOw.fs !== undefined) render.footWs = pendingOw.fs;
        if (pendingOw.fyaw !== undefined) render.footYaw = pendingOw.fyaw;
        if (pendingOw.wp !== undefined) render.footWalkPhase = pendingOw.wp;
        if (pendingOw.fb !== undefined) render.footBlock = pendingOw.fb;
        if (pendingOw.sw !== undefined) render.footSwing = pendingOw.sw;
      }
    }

    const peer: RemotePeer = {
      id: peerId,
      hasLiveState: true,
      customAvatar: pendingCustomAvatar,
      prevSnap,
      currSnap,
      owTarget: pendingOw,
      footVx: 0,
      footVs: 0,
      bikeVx: 0,
      bikeVs: 0,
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
      lastSeq: seq,
      lastStateAt: arrivalMs,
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

    if (this.isRoomHost) {
      this.publishRoomInfo(arrivalMs);
    }
    this.announceLobbyRoom(false);
    if (this.lobbyBrowsing) {
      this.emitLobbyRooms();
    }

    if (!this.initialSpawnDone) {
      if (this.firstLivePeerAtMs === null) {
        this.firstLivePeerAtMs = arrivalMs;
      }
      if (this.subackAtMs === null) {
        this.subackAtMs = arrivalMs;
      }
    } else {
      this.callbacks.onPeerEvent?.(`${name} JOINED`);
    }
  }

  private clearPeerOpenWorld(peer: RemotePeer): void {
    peer.owTarget = null;
    peer.footVx = 0;
    peer.footVs = 0;
    peer.bikeVx = 0;
    peer.bikeVs = 0;
    peer.parkedBike = null;
    const r = peer.render;
    r.freeRoam = false;
    r.onFoot = false;
    r.worldX = undefined;
    r.worldY = undefined;
    r.worldS = undefined;
    r.heading = undefined;
    r.footWx = undefined;
    r.footWy = undefined;
    r.footWs = undefined;
    r.footYaw = undefined;
    r.footWalkPhase = undefined;
    r.footBlock = undefined;
    r.footSwing = undefined;
  }

  private handleOpenWorldPacket(peerId: string, payload: Uint8Array): void {
    if (payload.byteLength === 0) {
      this.openWorldPoses.delete(peerId);
      const peer = this.peers.get(peerId);
      if (peer) this.clearPeerOpenWorld(peer);
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(textDecoder.decode(payload));
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== 'object') return;
    const obj = parsed as Record<string, unknown>;

    const freeRoam = Boolean(obj.f);
    const onFoot = Boolean(obj.of);
    if (!freeRoam && !onFoot) {
      this.openWorldPoses.delete(peerId);
      const peer = this.peers.get(peerId);
      if (peer) this.clearPeerOpenWorld(peer);
      return;
    }

    const num = (v: unknown, lo: number, hi: number): number | undefined =>
      typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : undefined;

    const nowMs = monotonicNow();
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
      fx: num(obj.fx, -100_000, 100_000),
      fy: num(obj.fy, -128, 512),
      fs: typeof obj.fs === 'number' && Number.isFinite(obj.fs) ? wrapTrackS(obj.fs) : undefined,
      fyaw:
        typeof obj.fyaw === 'number' && Number.isFinite(obj.fyaw)
          ? normalizeAngle(obj.fyaw)
          : undefined,
      wp: typeof obj.wp === 'number' && Number.isFinite(obj.wp) ? obj.wp : undefined,
      fb:
        typeof obj.fb === 'number' && Number.isFinite(obj.fb)
          ? clamp(Math.trunc(obj.fb), 1, 10)
          : undefined,
      sw: num(obj.sw, 0, 1),
      arrivalMs: nowMs,
    };

    const prevPose = this.openWorldPoses.get(peerId) ?? null;
    this.openWorldPoses.set(peerId, pose);
    const peer = this.peers.get(peerId);
    if (peer) {
      const dtSec = prevPose ? (nowMs - prevPose.arrivalMs) / 1000 : 0;

      // Estimate smooth open-world / on-foot velocities for short-horizon lead
      if (
        prevPose &&
        dtSec >= 0.025 &&
        dtSec <= 0.45 &&
        pose.onFoot &&
        prevPose.onFoot &&
        pose.fx !== undefined &&
        prevPose.fx !== undefined &&
        pose.fs !== undefined &&
        prevPose.fs !== undefined
      ) {
        const fdx = pose.fx - prevPose.fx;
        const fds = signedTrackDelta(pose.fs, prevPose.fs);
        const dist = Math.hypot(fdx, fds);
        if (dist <= OW_SNAP_DIST && dist / dtSec >= STOP_LEAD_SPEED) {
          peer.footVx = clamp(fdx / dtSec, -18, 18);
          peer.footVs = clamp(fds / dtSec, -18, 18);
        } else {
          peer.footVx = 0;
          peer.footVs = 0;
        }
      } else {
        peer.footVx = 0;
        peer.footVs = 0;
      }

      if (pose.onFoot) {
        // Keep parked bike position rock-steady while peer walks around
        peer.bikeVx = 0;
        peer.bikeVs = 0;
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
              // Bike was legitimately moved/summoned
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
          prevPose &&
          !prevPose.onFoot &&
          dtSec >= 0.025 &&
          dtSec <= 0.45 &&
          pose.wx !== undefined &&
          prevPose.wx !== undefined &&
          pose.ws !== undefined &&
          prevPose.ws !== undefined
        ) {
          const bdx = pose.wx - prevPose.wx;
          const bds = signedTrackDelta(pose.ws, prevPose.ws);
          const dist = Math.hypot(bdx, bds);
          if (dist <= OW_SNAP_DIST && dist / dtSec >= STOP_LEAD_SPEED) {
            peer.bikeVx = clamp(bdx / dtSec, -90, 90);
            peer.bikeVs = clamp(bds / dtSec, -90, 90);
          } else {
            peer.bikeVx = 0;
            peer.bikeVs = 0;
          }
        } else {
          peer.bikeVx = 0;
          peer.bikeVs = 0;
        }
      }

      peer.owTarget = pose;
      if (pose.fb !== undefined) {
        peer.render.footBlock = pose.fb;
      }
      if (pose.sw !== undefined && pose.sw > (peer.render.footSwing ?? 0)) {
        peer.render.footSwing = pose.sw;
      }
    }
  }

  private handleProfilePacket(peerId: string, payload: Uint8Array): void {
    if (payload.byteLength === 0) {
      this.removePeer(peerId);
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(textDecoder.decode(payload));
    } catch {
      return;
    }

    if (!parsed || typeof parsed !== 'object') return;
    const obj = parsed as Record<string, unknown>;
    const rawName = typeof obj.n === 'string' ? obj.n : '';
    const name = sanitizeName(rawName, fallbackPeerName(peerId));
    const colorIdx =
      typeof obj.c === 'number' && Number.isFinite(obj.c)
        ? Math.abs(Math.trunc(obj.c)) % BIKE_PALETTES.length
        : hashString(peerId) % BIKE_PALETTES.length;
    const avatarIdx =
      typeof obj.a === 'number' && Number.isFinite(obj.a)
        ? normalizeAvatar(obj.a)
        : colorIdx % AVATAR_COUNT;
    const kos =
      typeof obj.ko === 'number' && Number.isFinite(obj.ko) && obj.ko >= 0
        ? Math.trunc(obj.ko)
        : 0;

    const isNewProfile = !this.profiles.has(peerId);
    this.profiles.set(peerId, {
      name,
      colorIdx,
      avatarIdx,
      kos,
      updatedAt: monotonicNow(),
    });

    if (isNewProfile && this.isRoomHost) {
      this.publishRoomInfo(monotonicNow());
    }

    const peer = this.peers.get(peerId);
    if (peer) {
      peer.render.name = name;
      peer.render.colorIdx = colorIdx;
      peer.render.avatarIdx = avatarIdx;
      peer.render.kos = kos;
    }

    const nextSkin = obj.sk !== undefined ? unpackCustomSkin(obj.sk) : null;
    const nextSig = customSkinSignature(nextSkin);
    const prevSig = this.customSkinSigs.get(peerId) ?? '';
    if (nextSig !== prevSig) {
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
  }

  private handleCustomAvatarPacket(peerId: string, payload: Uint8Array): void {
    if (payload.byteLength === 0) {
      this.customAvatars.delete(peerId);
      const peer = this.peers.get(peerId);
      if (peer) peer.customAvatar = null;
      this.callbacks.onRemoteCustomAvatar?.(peerId, null);
      return;
    }

    const raw = textDecoder.decode(payload);
    const valid = isValidCustomAvatarDataUrl(raw) ? raw : null;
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

  private handleEventPacket(payload: Uint8Array): void {
    if (payload.byteLength === 0) return;

    let parsed: unknown;
    try {
      parsed = JSON.parse(textDecoder.decode(payload));
    } catch {
      return;
    }

    if (!parsed || typeof parsed !== 'object') return;
    const obj = parsed as Record<string, unknown>;

    if (obj.t === 'bye') {
      if (typeof obj.id === 'string' && obj.id !== this.clientId) {
        this.removePeer(obj.id);
      }
      return;
    }

    if (obj.t === 'hit') {
      if (typeof obj.from !== 'string' || obj.from === this.clientId) return;
      if (obj.to !== this.clientId) return;

      const dmg = typeof obj.dmg === 'number' && Number.isFinite(obj.dmg) ? clamp(obj.dmg, 0, 200) : 0;
      const knockX = typeof obj.knockX === 'number' && Number.isFinite(obj.knockX) ? clamp(obj.knockX, -30, 30) : 0;
      const side: 1 | 2 = obj.side === 1 ? 1 : 2;
      const rawWeapon = Number(obj.weapon);
      const weapon: WeaponType =
        Number.isInteger(rawWeapon) && rawWeapon >= 0 && rawWeapon <= 6
          ? (rawWeapon as WeaponType)
          : 0;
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
        ko: Boolean(obj.ko),
        s,
        x,
        ts,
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

    if (obj.t === 'item_pick' || obj.t === 'item_use' || obj.t === 'item_hit' || obj.t === 'item_miss') {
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
      if (typeof obj.wave === 'number' && Number.isFinite(obj.wave)) ev.wave = Math.max(0, Math.floor(obj.wave));
      if (typeof obj.relicHp === 'number' && Number.isFinite(obj.relicHp)) ev.relicHp = Math.max(0, obj.relicHp);
      if (typeof obj.relicMaxHp === 'number' && Number.isFinite(obj.relicMaxHp)) ev.relicMaxHp = Math.max(1, obj.relicMaxHp);
      if (typeof obj.score === 'number' && Number.isFinite(obj.score)) ev.score = Math.max(0, Math.floor(obj.score));
      if (typeof obj.kills === 'number' && Number.isFinite(obj.kills)) ev.kills = Math.max(0, Math.floor(obj.kills));
      if (typeof obj.pending === 'number' && Number.isFinite(obj.pending)) ev.pending = Math.max(0, Math.floor(obj.pending));
      if (typeof obj.coopCount === 'number' && Number.isFinite(obj.coopCount)) ev.coopCount = clamp(Math.floor(obj.coopCount), 1, 16);
      if (typeof obj.enemyId === 'number' && Number.isFinite(obj.enemyId)) ev.enemyId = Math.floor(obj.enemyId);
      if (typeof obj.dmg === 'number' && Number.isFinite(obj.dmg)) ev.dmg = clamp(obj.dmg, 0, 1500);
      if (typeof obj.isCrit === 'boolean') ev.isCrit = obj.isCrit;
      if (typeof obj.slowFactor === 'number' && Number.isFinite(obj.slowFactor)) ev.slowFactor = clamp(obj.slowFactor, 0.15, 1);
      if (typeof obj.slowDur === 'number' && Number.isFinite(obj.slowDur)) ev.slowDur = clamp(obj.slowDur, 0, 8);
      if (typeof obj.pullX === 'number' && Number.isFinite(obj.pullX)) ev.pullX = obj.pullX;
      if (typeof obj.pullZ === 'number' && Number.isFinite(obj.pullZ)) ev.pullZ = obj.pullZ;
      if (typeof obj.pullStrength === 'number' && Number.isFinite(obj.pullStrength)) ev.pullStrength = clamp(obj.pullStrength, -40, 40);
      if (typeof obj.knockback === 'number' && Number.isFinite(obj.knockback)) ev.knockback = clamp(obj.knockback, 0, 40);
      if (typeof obj.amount === 'number' && Number.isFinite(obj.amount)) ev.amount = clamp(obj.amount, 0, 1000);
      if (typeof obj.bonusCoins === 'number' && Number.isFinite(obj.bonusCoins)) ev.bonusCoins = clamp(Math.floor(obj.bonusCoins), 0, 5000);
      if (Array.isArray(obj.enemies)) {
        const list: RelicEnemySyncTuple[] = [];
        for (let i = 0; i < obj.enemies.length && i < 48; i++) {
          const item = obj.enemies[i];
          if (Array.isArray(item) && item.length >= 7) {
            const nums = item.slice(0, 7).map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0));
            list.push([nums[0], nums[1], nums[2], nums[3], nums[4], nums[5], nums[6]]);
          }
        }
        ev.enemies = list;
      }

      this.callbacks.onRelicEvent?.(ev);
    }
  }

  private handleRetainedWeatherPacket(payload: Uint8Array): void {
    if (payload.byteLength === 0) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(textDecoder.decode(payload));
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== 'object') return;
    this.dispatchWeatherSyncObject(parsed as Record<string, unknown>, true);
  }

  private dispatchWeatherSyncObject(obj: Record<string, unknown>, isRetained: boolean): void {
    if (typeof obj.from !== 'string' || obj.from === this.clientId) return;
    if (!isValidWeatherId(obj.weather)) return;
    const durationMs =
      typeof obj.durationMs === 'number' && Number.isFinite(obj.durationMs)
        ? clamp(Math.round(obj.durationMs), 1_000, 3_600_000)
        : WEATHER_MANUAL_HOLD_MS;
    const ts = typeof obj.ts === 'number' && Number.isFinite(obj.ts) ? obj.ts : Date.now();
    if (isRetained && ts + durationMs <= Date.now()) return;
    const fromName =
      typeof obj.fromName === 'string' && obj.fromName.trim().length > 0
        ? sanitizeName(obj.fromName, fallbackPeerName(obj.from))
        : this.profiles.get(obj.from)?.name ?? fallbackPeerName(obj.from);
    this.callbacks.onWeatherEvent?.({
      t: 'weather_sync',
      from: obj.from,
      fromName,
      weather: obj.weather,
      durationMs,
      ts,
    });
  }

  private handleRoomInfoPacket(payload: Uint8Array): void {
    if (this._displayRoom === 'global' || payload.byteLength === 0) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(textDecoder.decode(payload));
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== 'object') return;
    const obj = parsed as Record<string, unknown>;
    const hostId = typeof obj.h === 'string' ? obj.h.trim() : '';
    if (!hostId) return;
    const rev = typeof obj.rev === 'number' && Number.isFinite(obj.rev) ? Math.trunc(obj.rev) : 0;
    const ts = typeof obj.ts === 'number' && Number.isFinite(obj.ts) ? obj.ts : 0;
    const rawTitle = typeof obj.t === 'string' ? obj.t : '';
    const title = sanitizeRoomTitle(rawTitle, this._displayRoom);

    if (rev < this._roomInfoRev) return;
    if (rev === this._roomInfoRev && ts < this._roomInfoTs && this._roomHostId) return;

    const changed = title !== this._roomTitle || hostId !== this._roomHostId;
    this._roomTitle = title;
    this._roomHostId = hostId;
    this._roomInfoRev = rev;
    this._roomInfoTs = ts;

    if (changed) {
      this.emitRoomInfo();
      if (this.lobbyBrowsing) {
        this.emitLobbyRooms();
      }
    }
  }

  private handleLobbyRoomPacket(payload: Uint8Array): void {
    if (payload.byteLength === 0) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(textDecoder.decode(payload));
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== 'object') return;
    const obj = parsed as Record<string, unknown>;
    const slug = sanitizeRoom(typeof obj.s === 'string' ? obj.s : '');
    if (!slug) return;
    const count = typeof obj.c === 'number' && Number.isFinite(obj.c) ? Math.max(0, Math.trunc(obj.c)) : 0;
    if (count <= 0) {
      if (this.lobbyRooms.delete(slug)) {
        this.emitLobbyRooms();
      }
      return;
    }
    const locked = slug !== 'global' && Boolean(obj.l);
    const title =
      slug === 'global'
        ? 'global'
        : sanitizeRoomTitle(typeof obj.t === 'string' ? obj.t : '', slug);
    const hostId = typeof obj.h === 'string' ? obj.h : '';

    this.lobbyRooms.set(slug, {
      slug,
      title,
      count,
      locked,
      hostId,
      updatedAt: monotonicNow(),
    });
    this.emitLobbyRooms();
  }

  private removePeer(peerId: string): void {
    const existing = this.peers.get(peerId);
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
    if (peerId === this._roomHostId) {
      this.reconcileRoomHost();
    }
    if (existing) {
      this.announceLobbyRoom(false);
      if (this.lobbyBrowsing) {
        this.emitLobbyRooms();
      }
      if (this.initialSpawnDone) {
        this.callbacks.onPeerEvent?.(`${existing.render.name} LEFT`);
      }
    }
  }

  private checkInitialDiscovery(clockMs: number): void {
    if (!this.activeInRoom || this.initialSpawnDone || this.subackAtMs === null) return;

    const sinceSuback = clockMs - this.subackAtMs;
    const sinceFirstLive = this.firstLivePeerAtMs !== null ? clockMs - this.firstLivePeerAtMs : -1;

    if (sinceSuback >= DISCOVERY_MAX_MS || (this.firstLivePeerAtMs !== null && sinceFirstLive >= DISCOVERY_AFTER_FIRST_PEER_MS)) {
      this.initialSpawnDone = true;
      this.reconcileRoomHost();
      const target = this.computeSpawnBehindLastPlayer();
      if (target) {
        this.callbacks.onInitialPackSpawn(target);
      }
    }
  }

  private integrateRemotePeer(peer: RemotePeer, clockMs: number, dt: number): void {
    const snap = peer.currSnap;
    const r = peer.render;
    const ow = peer.owTarget;
    const isOnFoot = Boolean(ow && ow.onFoot);

    const ageSec = Math.max(0, (clockMs - snap.arrivalMs) / 1000);
    // Clamp lead extrapolation cleanly to 0 when remote player is stopped or dismounted
    const speedMoving = !isOnFoot && Math.abs(snap.speed) >= STOP_LEAD_SPEED;
    const lateralMoving = speedMoving && Math.abs(snap.vx) >= 0.15;
    const leadS = speedMoving ? Math.min(ageSec, MAX_LEAD_S_SEC) : 0;
    const leadX = lateralMoving ? Math.min(ageSec, MAX_LEAD_X_SEC) : 0;

    const targetS = snap.s + (speedMoving ? snap.speed * leadS : 0);
    const targetX = clamp(snap.x + (lateralMoving ? snap.vx * leadX : 0), -11.2, 11.2);
    const targetY = snap.y;

    const errS = targetS - r.s;
    if (Math.abs(errS) > TELEPORT_SNAP_S) {
      // Peer regrouped or teleported; snap cleanly without streaking across highway
      r.s = targetS;
      r.x = targetX;
      r.y = targetY;
      r.speed = speedMoving ? snap.speed : 0;
      r.vx = lateralMoving ? snap.vx : 0;
      r.lean = snap.lean;
    } else {
      // Smooth velocity dead-reckoning + frame-rate-independent exponential spring pull
      const alphaS = 1 - Math.exp(-12 * dt);
      const alphaX = 1 - Math.exp(-15 * dt);
      const alphaY = 1 - Math.exp(-18 * dt);
      const alphaRate = 1 - Math.exp(-14 * dt);

      if (speedMoving) {
        const extrapWeightS =
          ageSec <= MAX_LEAD_S_SEC ? 1 : Math.max(0, 1 - (ageSec - MAX_LEAD_S_SEC) / 0.35);
        r.s += r.speed * dt * extrapWeightS;
      }
      r.s += (targetS - r.s) * alphaS;
      if (!speedMoving && Math.abs(targetS - r.s) < 0.005) {
        r.s = targetS;
      }

      if (lateralMoving && ageSec <= MAX_LEAD_X_SEC) {
        r.x += r.vx * dt;
      }
      r.x += (targetX - r.x) * alphaX;
      if (!lateralMoving && Math.abs(targetX - r.x) < 0.004) {
        r.x = targetX;
      }

      r.y += (targetY - r.y) * alphaY;
      if (r.y < 0.01 && targetY <= 0.01) r.y = 0;

      const targetSpeed = speedMoving ? snap.speed : 0;
      const targetVx = lateralMoving ? snap.vx : 0;
      r.speed += (targetSpeed - r.speed) * alphaRate;
      if (!speedMoving && Math.abs(r.speed) < 0.08) r.speed = 0;
      r.vx += (targetVx - r.vx) * alphaRate;
      if (!lateralMoving && Math.abs(r.vx) < 0.05) r.vx = 0;
      r.lean += (snap.lean - r.lean) * alphaRate;
    }

    if (!r.onFoot) {
      r.wheelAngle += (Math.max(0, r.speed) / WHEEL_RADIUS) * dt;
    }
    r.hp = snap.hp;
    r.weapon = snap.weapon;
    r.nitroActive = snap.nitroActive;
    r.nitro = snap.nitroActive ? 80 : 50;
    r.braking = snap.braking;

    r.wheelieCharge += (snap.wheelieCharge - r.wheelieCharge) * Math.min(1, dt * 14);
    const wheelieTarget = snap.wheelieCharge > 0.02 ? snap.wheelieCharge : snap.wheelie ? 1 : 0;
    r.wheelie += (wheelieTarget - r.wheelie) * Math.min(1, dt * 12);

    r.heldItem = snap.heldItem;
    r.magnetTimer = snap.magnetActive ? 1 : 0;
    r.turboShieldTimer = snap.turboShield ? 1 : 0;
    if (snap.spinOut) {
      r.spinOutTimer = r.spinOutTimer > 0 ? Math.max(0.05, r.spinOutTimer - dt) : 1.3;
    } else {
      r.spinOutTimer = 0;
    }
    r.incomingLockName = null;

    // Smooth melee swing progression between state snapshots
    if (snap.attackSide !== 0) {
      if (r.attackSide !== snap.attackSide) {
        r.attackSide = snap.attackSide;
        r.attackPhase = snap.attackPhase;
      } else {
        const predictedPhase = Math.min(1, r.attackPhase + dt * 3.4);
        const snapAdvance = Math.min(1, snap.attackPhase + Math.min(ageSec, 0.12) * 3.4);
        r.attackPhase = predictedPhase + (snapAdvance - predictedPhase) * Math.min(1, dt * 18);
      }
    } else {
      r.attackSide = 0;
      r.attackPhase = 0;
    }

    // Track wipeout tumble animation & post-recovery blink locally
    if (snap.crashed) {
      if (!r.crashed) {
        r.crashed = true;
        r.crashTimer = 0;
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

    // Smooth open-world bike & on-foot walking character interpolation
    if (ow && (ow.freeRoam || ow.onFoot)) {
      r.freeRoam = ow.freeRoam;
      r.onFoot = ow.onFoot;

      const owAgeSec = Math.max(0, (clockMs - ow.arrivalMs) / 1000);
      const alphaBike = 1 - Math.exp(-15 * dt);
      const alphaBikeY = 1 - Math.exp(-18 * dt);

      // Parked bike stays rock-steady when peer is on foot; open-world riding uses short clamped lead
      const parked = ow.onFoot ? peer.parkedBike : null;
      const goalBikeWx = parked ? parked.wx : ow.wx;
      const goalBikeWy = parked ? parked.wy : ow.wy;
      const goalBikeWs = parked ? parked.ws : ow.ws;
      const goalBikeHd = parked ? parked.hd : ow.hd;

      if (goalBikeWx !== undefined && goalBikeWy !== undefined && goalBikeWs !== undefined) {
        if (r.worldX === undefined || r.worldY === undefined || r.worldS === undefined) {
          r.worldX = goalBikeWx;
          r.worldY = goalBikeWy;
          r.worldS = wrapTrackS(goalBikeWs);
          r.heading = normalizeAngle(goalBikeHd ?? 0);
        } else if (ow.onFoot) {
          const dx = goalBikeWx - r.worldX;
          const dy = goalBikeWy - r.worldY;
          const ds = signedTrackDelta(goalBikeWs, r.worldS);
          const dist = Math.hypot(dx, ds);
          if (dist > OW_SNAP_DIST || (dist < PARKED_BIKE_LOCK_EPS && Math.abs(dy) < PARKED_BIKE_LOCK_EPS)) {
            r.worldX = goalBikeWx;
            r.worldY = goalBikeWy;
            r.worldS = wrapTrackS(goalBikeWs);
            if (goalBikeHd !== undefined) {
              r.heading = normalizeAngle(goalBikeHd);
            }
          } else {
            r.worldX += dx * alphaBike;
            r.worldY += dy * alphaBikeY;
            r.worldS = wrapTrackS(r.worldS + ds * alphaBike);
            if (goalBikeHd !== undefined) {
              r.heading = lerpAngle(r.heading ?? goalBikeHd, goalBikeHd, alphaBike);
            }
          }
        } else {
          const bikeSpeed = Math.hypot(peer.bikeVx, peer.bikeVs);
          const bikeLead = bikeSpeed >= STOP_LEAD_SPEED ? Math.min(owAgeSec, MAX_OW_LEAD_SEC) : 0;
          const targetWx = goalBikeWx + peer.bikeVx * bikeLead;
          const targetWs = wrapTrackS(goalBikeWs + peer.bikeVs * bikeLead);
          const dx = targetWx - r.worldX;
          const ds = signedTrackDelta(targetWs, r.worldS);
          if (Math.hypot(dx, ds) > OW_SNAP_DIST) {
            r.worldX = goalBikeWx;
            r.worldY = goalBikeWy;
            r.worldS = wrapTrackS(goalBikeWs);
            if (goalBikeHd !== undefined) r.heading = normalizeAngle(goalBikeHd);
          } else {
            r.worldX += dx * alphaBike;
            r.worldY += (goalBikeWy - r.worldY) * alphaBikeY;
            r.worldS = wrapTrackS(r.worldS + ds * alphaBike);
            if (goalBikeHd !== undefined) {
              r.heading = lerpAngle(r.heading ?? goalBikeHd, goalBikeHd, alphaBike);
            }
          }
        }
      }

      if (ow.onFoot && ow.fx !== undefined && ow.fy !== undefined && ow.fs !== undefined) {
        const alphaFoot = 1 - Math.exp(-16 * dt);
        const alphaFootY = 1 - Math.exp(-20 * dt);
        const alphaYaw = 1 - Math.exp(-18 * dt);
        if (r.footWx === undefined || r.footWy === undefined || r.footWs === undefined) {
          r.footWx = ow.fx;
          r.footWy = ow.fy;
          r.footWs = wrapTrackS(ow.fs);
          r.footYaw = normalizeAngle(ow.fyaw ?? 0);
          r.footWalkPhase = ow.wp ?? 0;
          r.footBlock = ow.fb ?? 3;
          r.footSwing = ow.sw ?? 0;
        } else {
          const footSpeed = Math.hypot(peer.footVx, peer.footVs);
          const footLead = footSpeed >= STOP_LEAD_SPEED ? Math.min(owAgeSec, MAX_OW_LEAD_SEC) : 0;
          const targetFx = ow.fx + peer.footVx * footLead;
          const targetFs = wrapTrackS(ow.fs + peer.footVs * footLead);
          const fdx = targetFx - r.footWx;
          const fds = signedTrackDelta(targetFs, r.footWs);
          if (Math.hypot(fdx, fds) > OW_SNAP_DIST) {
            r.footWx = ow.fx;
            r.footWy = ow.fy;
            r.footWs = wrapTrackS(ow.fs);
            if (ow.fyaw !== undefined) r.footYaw = normalizeAngle(ow.fyaw);
            if (ow.wp !== undefined) r.footWalkPhase = ow.wp;
          } else {
            const stepX = fdx * alphaFoot;
            const stepS = fds * alphaFoot;
            r.footWx += stepX;
            r.footWy += (ow.fy - r.footWy) * alphaFootY;
            r.footWs = wrapTrackS(r.footWs + stepS);
            if (ow.fyaw !== undefined) {
              r.footYaw = lerpAngle(r.footYaw ?? ow.fyaw, ow.fyaw, alphaYaw);
            }
            const movedMeters = Math.hypot(stepX, stepS);
            if (movedMeters > 0.002) {
              r.footWalkPhase = (r.footWalkPhase ?? 0) + movedMeters * 1.45;
            }
          }
          if (ow.fb !== undefined) {
            r.footBlock = ow.fb;
          }
          if ((r.footSwing ?? 0) > 0) {
            r.footSwing = Math.max(0, (r.footSwing ?? 0) - dt);
          }
        }
      } else if (!ow.onFoot) {
        r.footWx = undefined;
        r.footWy = undefined;
        r.footWs = undefined;
        r.footYaw = undefined;
        r.footWalkPhase = undefined;
        r.footBlock = undefined;
        r.footSwing = undefined;
      }
    } else if (r.freeRoam || r.onFoot) {
      this.clearPeerOpenWorld(peer);
    }
  }
}
