import {
  CS16_ROOMS,
  SNOWBALL_ROOMS,
  type ArcadeConnectionStatus,
  type ArcadeGameId,
  type ArcadeNetBridge,
  type ArcadeNetEvent,
  type ArcadePeerStatePacket,
  type ArcadeRoomPresence,
  type ArcadeRoomSpec,
} from '../gameplay/arcade/arcadeTypes';

const BROKER_URL = 'wss://broker.emqx.io:8084/mqtt';
const TOPIC_ROOT = 'vmoto/v2/arcade';
const PRESENCE_FILTER = `${TOPIC_ROOT}/presence/+`;
const PRESENCE_PREFIX = `${TOPIC_ROOT}/presence/`;
const ROOM_PREFIX = `${TOPIC_ROOT}/room/`;

const PRESENCE_HEARTBEAT_MS = 2_500;
const PRESENCE_TTL_MS = 7_000;
const PEER_STATE_TTL_MS = 5_000;
const PRUNE_INTERVAL_MS = 1_000;
const STATE_PUBLISH_MIN_MS = 55; // ~18Hz
const STATE_EDGE_MIN_MS = 20;

const KEEPALIVE_SEC = 25;
const PING_INTERVAL_MS = 20_000;
const PING_TIMEOUT_MS = 9_000;
const CONNECT_TIMEOUT_MS = 10_000;
const RECONNECT_BASE_MS = 1_000;
const RECONNECT_MAX_MS = 15_000;
const MAX_INCOMING_PACKET_BYTES = 32_768;
const MAX_WS_BUFFERED_BYTES = 65_536;
const SEED_WINDOW_MS = 600_000; // 10-minute deterministic room seed window

const PKT_PINGREQ = new Uint8Array([0xc0, 0x00]);
const PKT_DISCONNECT = new Uint8Array([0xe0, 0x00]);

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

const ALL_KNOWN_ROOMS: readonly ArcadeRoomSpec[] = [...SNOWBALL_ROOMS, ...CS16_ROOMS];

interface PresenceEntry {
  id: string;
  name: string;
  roomId: string;
  gameId: ArcadeGameId;
  lastSeenMs: number;
}

interface RoomPeerEntry {
  packet: ArcadePeerStatePacket;
  lastSeenMs: number;
}

function monotonicNow(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function sanitizeName(raw: string, fallback: string): string {
  const cleaned = raw.trim().replace(/\s+/g, ' ').slice(0, 16);
  return cleaned.length > 0 ? cleaned : fallback;
}

function fallbackName(id: string): string {
  const tail = id.replace(/[^a-zA-Z0-9]/g, '').slice(-4).toUpperCase() || '0000';
  return `PLAYER_${tail}`;
}

function randomNonce(len = 5): string {
  const chars = '0123456789abcdefghijklmnopqrstuvwxyz';
  let out = '';
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(len);
    crypto.getRandomValues(bytes);
    for (let i = 0; i < len; i++) {
      out += chars[bytes[i] % chars.length];
    }
  } else {
    for (let i = 0; i < len; i++) {
      out += chars[Math.floor(Math.random() * chars.length)];
    }
  }
  return out;
}

function hashFnv1a32(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function isValidGameId(v: unknown): v is ArcadeGameId {
  return v === 'snowball' || v === 'cs16';
}

function isValidWeaponId(v: unknown): v is 'ak47' | 'm4a1' | 'awp' | 'deagle' {
  return v === 'ak47' || v === 'm4a1' || v === 'awp' || v === 'deagle';
}

function isValidTeam(v: unknown): v is 'CT' | 'T' {
  return v === 'CT' || v === 'T';
}

function finiteNumber(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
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

function buildConnectPacket(
  mqttClientId: string,
  willTopic: string,
  willPayload: Uint8Array
): Uint8Array {
  const cidBytes = textEncoder.encode(mqttClientId);
  const willTopicBytes = textEncoder.encode(willTopic);
  const remaining =
    10 +
    2 +
    cidBytes.byteLength +
    2 +
    willTopicBytes.byteLength +
    2 +
    willPayload.byteLength;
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
  pkt[o++] = 0x04; // 3.1.1
  // Flags: CleanSession (0x02) | WillFlag (0x04) | WillQoS 0 | WillRetain 0
  pkt[o++] = 0x06;
  // KeepAlive
  pkt[o++] = (KEEPALIVE_SEC >>> 8) & 0xff;
  pkt[o++] = KEEPALIVE_SEC & 0xff;
  // Payload: ClientId, WillTopic, WillMessage
  o = writeMqttString(pkt, o, cidBytes);
  o = writeMqttString(pkt, o, willTopicBytes);
  writeMqttString(pkt, o, willPayload);
  return pkt;
}

function buildSubscribePacket(packetId: number, topicFilter: string): Uint8Array {
  const topicBytes = textEncoder.encode(topicFilter);
  const remaining = 2 + 2 + topicBytes.byteLength + 1;
  const pkt = new Uint8Array(1 + varIntSize(remaining) + remaining);
  let o = 0;
  pkt[o++] = 0x82; // SUBSCRIBE (flags 0x02 required by MQTT 3.1.1)
  o = writeVarInt(pkt, o, remaining);
  pkt[o++] = (packetId >>> 8) & 0xff;
  pkt[o++] = packetId & 0xff;
  o = writeMqttString(pkt, o, topicBytes);
  pkt[o++] = 0x00; // QoS 0
  return pkt;
}

function buildUnsubscribePacket(packetId: number, topicFilter: string): Uint8Array {
  const topicBytes = textEncoder.encode(topicFilter);
  const remaining = 2 + 2 + topicBytes.byteLength;
  const pkt = new Uint8Array(1 + varIntSize(remaining) + remaining);
  let o = 0;
  pkt[o++] = 0xa2; // UNSUBSCRIBE (flags 0x02 required by MQTT 3.1.1)
  o = writeVarInt(pkt, o, remaining);
  pkt[o++] = (packetId >>> 8) & 0xff;
  pkt[o++] = packetId & 0xff;
  writeMqttString(pkt, o, topicBytes);
  return pkt;
}

function buildPublishPacket(topicBytes: Uint8Array, payloadBytes: Uint8Array, retain = false): Uint8Array {
  const remaining = 2 + topicBytes.byteLength + payloadBytes.byteLength;
  const pkt = new Uint8Array(1 + varIntSize(remaining) + remaining);
  let o = 0;
  pkt[o++] = retain ? 0x31 : 0x30;
  o = writeVarInt(pkt, o, remaining);
  o = writeMqttString(pkt, o, topicBytes);
  if (payloadBytes.byteLength > 0) {
    pkt.set(payloadBytes, o);
  }
  return pkt;
}

function parsePeerStatePacket(raw: unknown, fallbackRoomId: string, fallbackPeerId: string): ArcadePeerStatePacket | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const id = typeof o.id === 'string' && o.id.length > 0 ? o.id : fallbackPeerId;
  const roomId = typeof o.roomId === 'string' && o.roomId.length > 0 ? o.roomId : fallbackRoomId;
  const gameId = isValidGameId(o.gameId) ? o.gameId : null;
  if (!id || !roomId || !gameId) return null;

  const name = sanitizeName(typeof o.name === 'string' ? o.name : '', fallbackName(id));
  const ts = finiteNumber(o.ts, Date.now());
  const packet: ArcadePeerStatePacket = { id, name, roomId, gameId, ts };

  if (o.snow && typeof o.snow === 'object') {
    const s = o.snow as Record<string, unknown>;
    const rawCells = Array.isArray(s.cells) ? s.cells : [];
    const cells: Array<{ id: number; x: number; y: number; vx: number; vy: number; mass: number }> = [];
    const maxCells = Math.min(rawCells.length, 32);
    for (let i = 0; i < maxCells; i++) {
      const c = rawCells[i];
      if (!c || typeof c !== 'object') continue;
      const co = c as Record<string, unknown>;
      cells.push({
        id: Math.trunc(finiteNumber(co.id, i)),
        x: finiteNumber(co.x, 0),
        y: finiteNumber(co.y, 0),
        vx: finiteNumber(co.vx, 0),
        vy: finiteNumber(co.vy, 0),
        mass: Math.max(1, finiteNumber(co.mass, 10)),
      });
    }
    packet.snow = {
      alive: Boolean(s.alive),
      color: typeof s.color === 'string' && s.color.length > 0 ? s.color.slice(0, 24) : '#2ee6d6',
      kills: Math.max(0, Math.trunc(finiteNumber(s.kills, 0))),
      totalMass: Math.max(0, finiteNumber(s.totalMass, 0)),
      cells,
    };
  }

  if (o.cs && typeof o.cs === 'object') {
    const c = o.cs as Record<string, unknown>;
    packet.cs = {
      team: isValidTeam(c.team) ? c.team : 'CT',
      x: finiteNumber(c.x, 0),
      y: finiteNumber(c.y, 0),
      angle: finiteNumber(c.angle, 0),
      hp: Math.max(0, Math.min(200, finiteNumber(c.hp, 100))),
      alive: Boolean(c.alive),
      weaponId: isValidWeaponId(c.weaponId) ? c.weaponId : 'ak47',
      walkPhase: finiteNumber(c.walkPhase, 0),
      muzzle: Boolean(c.muzzle),
      kills: Math.max(0, Math.trunc(finiteNumber(c.kills, 0))),
      deaths: Math.max(0, Math.trunc(finiteNumber(c.deaths, 0))),
    };
  }

  return packet;
}

function parseNetEvent(raw: unknown, fallbackRoomId: string): { event: ArcadeNetEvent; senderId: string | null } | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const senderId = typeof o._sender === 'string' && o._sender.length > 0 ? o._sender : null;
  const roomId = typeof o.roomId === 'string' && o.roomId.length > 0 ? o.roomId : fallbackRoomId;
  const ts = finiteNumber(o.ts, Date.now());
  const t = o.t;

  switch (t) {
    case 'snow_eat': {
      if (typeof o.from !== 'string' || typeof o.victimId !== 'string') return null;
      return {
        senderId: senderId ?? o.from,
        event: {
          t: 'snow_eat',
          roomId,
          from: o.from,
          fromName: sanitizeName(typeof o.fromName === 'string' ? o.fromName : '', fallbackName(o.from)),
          victimId: o.victimId,
          victimName: sanitizeName(typeof o.victimName === 'string' ? o.victimName : '', fallbackName(o.victimId)),
          victimCellId: Math.trunc(finiteNumber(o.victimCellId, 0)),
          gainedMass: Math.max(0, finiteNumber(o.gainedMass, 0)),
          ts,
        },
      };
    }
    case 'snow_eject': {
      if (typeof o.from !== 'string') return null;
      return {
        senderId: senderId ?? o.from,
        event: {
          t: 'snow_eject',
          roomId,
          from: o.from,
          x: finiteNumber(o.x, 0),
          y: finiteNumber(o.y, 0),
          vx: finiteNumber(o.vx, 0),
          vy: finiteNumber(o.vy, 0),
          color: typeof o.color === 'string' && o.color.length > 0 ? o.color.slice(0, 24) : '#7ef7d4',
          mass: Math.max(1, finiteNumber(o.mass, 14)),
          ts,
        },
      };
    }
    case 'snow_pellet': {
      if (typeof o.from !== 'string') return null;
      return {
        senderId: senderId ?? o.from,
        event: {
          t: 'snow_pellet',
          roomId,
          from: o.from,
          pelletId: Math.trunc(finiteNumber(o.pelletId, -1)),
          ts,
        },
      };
    }
    case 'cs_shot': {
      if (typeof o.from !== 'string') return null;
      return {
        senderId: senderId ?? o.from,
        event: {
          t: 'cs_shot',
          roomId,
          from: o.from,
          x1: finiteNumber(o.x1, 0),
          y1: finiteNumber(o.y1, 0),
          x2: finiteNumber(o.x2, 0),
          y2: finiteNumber(o.y2, 0),
          weaponId: isValidWeaponId(o.weaponId) ? o.weaponId : 'ak47',
          ts,
        },
      };
    }
    case 'cs_hit': {
      if (typeof o.from !== 'string' || typeof o.to !== 'string') return null;
      return {
        senderId: senderId ?? o.from,
        event: {
          t: 'cs_hit',
          roomId,
          from: o.from,
          fromName: sanitizeName(typeof o.fromName === 'string' ? o.fromName : '', fallbackName(o.from)),
          fromTeam: isValidTeam(o.fromTeam) ? o.fromTeam : 'CT',
          to: o.to,
          damage: Math.max(0, Math.min(300, finiteNumber(o.damage, 0))),
          headshot: Boolean(o.headshot),
          weapon: typeof o.weapon === 'string' ? o.weapon.slice(0, 24) : 'AK-47',
          ts,
        },
      };
    }
    case 'cs_kill': {
      if (typeof o.killerId !== 'string' || typeof o.victimId !== 'string') return null;
      return {
        senderId,
        event: {
          t: 'cs_kill',
          roomId,
          killerId: o.killerId,
          killerName: sanitizeName(typeof o.killerName === 'string' ? o.killerName : '', fallbackName(o.killerId)),
          killerTeam: isValidTeam(o.killerTeam) ? o.killerTeam : 'CT',
          victimId: o.victimId,
          victimName: sanitizeName(typeof o.victimName === 'string' ? o.victimName : '', fallbackName(o.victimId)),
          victimTeam: isValidTeam(o.victimTeam) ? o.victimTeam : 'T',
          weapon: typeof o.weapon === 'string' ? o.weapon.slice(0, 24) : 'AK-47',
          headshot: Boolean(o.headshot),
          ts,
        },
      };
    }
    default:
      return null;
  }
}

export class ArcadeMqttSync {
  readonly localId: string;
  private localName: string;
  private readonly mqttClientId: string;
  private readonly localPresenceTopic: string;
  private readonly localPresenceTopicBytes: Uint8Array;

  private ws: WebSocket | null = null;
  private wantedConnected = false;
  private mqttConnected = false;
  private status: ArcadeConnectionStatus = 'offline';
  private packetId = 1;
  private reconnectAttempt = 0;
  private awaitingPingResp = false;
  private pingSentAtMs = 0;
  private connectSentAtMs = 0;
  private measuredPingMs: number | undefined = undefined;
  private rxRemainder: Uint8Array | null = null;
  private readonly pubackBuf = new Uint8Array([0x40, 0x02, 0x00, 0x00]);

  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private pingTimeoutTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private presenceTimer: ReturnType<typeof setInterval> | null = null;
  private pruneTimer: ReturnType<typeof setInterval> | null = null;

  private currentRoom: ArcadeRoomSpec | null = null;
  private subscribedRoomId: string | null = null;
  private currentRoomStateTopicBytes: Uint8Array | null = null;
  private currentRoomEvTopicBytes: Uint8Array | null = null;
  private lastStatePublishMs = -Infinity;
  private prevSnowAlive: boolean | null = null;
  private prevSnowCellCount = -1;
  private prevCsAlive: boolean | null = null;

  private readonly presenceByPeer = new Map<string, PresenceEntry>();
  private readonly roomPeers = new Map<string, RoomPeerEntry>();

  private readonly statusListeners = new Set<(status: ArcadeConnectionStatus) => void>();
  private readonly presenceListeners = new Set<(presence: Record<string, ArcadeRoomPresence>) => void>();
  private readonly eventListeners = new Set<(event: ArcadeNetEvent) => void>();
  private readonly peersListeners = new Set<(peers: ArcadePeerStatePacket[]) => void>();

  private unloadBound = false;
  private readonly handleUnload = (): void => {
    if (this.isConnected()) {
      this.publishLeavePresence();
    }
  };

  constructor(localId: string, localName: string) {
    const cleanId = localId.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || `arc_${randomNonce(8)}`;
    this.localId = cleanId;
    this.localName = sanitizeName(localName, fallbackName(cleanId));
    // Distinct MQTT clientId so we never evict the main-world MqttSync connection on EMQX
    this.mqttClientId = `vma_${cleanId.slice(0, 14)}_${randomNonce(5)}`;
    this.localPresenceTopic = `${PRESENCE_PREFIX}${this.localId}`;
    this.localPresenceTopicBytes = textEncoder.encode(this.localPresenceTopic);
  }

  connect(): void {
    if (this.wantedConnected && (this.ws !== null || this.reconnectTimer !== null)) {
      return;
    }
    this.wantedConnected = true;
    this.reconnectAttempt = 0;

    if (typeof window !== 'undefined' && !this.unloadBound) {
      this.unloadBound = true;
      window.addEventListener('pagehide', this.handleUnload);
      window.addEventListener('beforeunload', this.handleUnload);
    }

    this.startMaintenanceTimers();
    this.openSocket();
  }

  disconnect(): void {
    this.wantedConnected = false;

    if (typeof window !== 'undefined' && this.unloadBound) {
      this.unloadBound = false;
      window.removeEventListener('pagehide', this.handleUnload);
      window.removeEventListener('beforeunload', this.handleUnload);
    }

    if (this.isConnected()) {
      this.publishLeavePresence();
      this.sendRaw(PKT_DISCONNECT);
    }

    this.clearSocketTimers();
    this.clearMaintenanceTimers();

    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      this.mqttConnected = false;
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
    this.subscribedRoomId = null;
    this.currentRoom = null;
    this.currentRoomStateTopicBytes = null;
    this.currentRoomEvTopicBytes = null;
    this.presenceByPeer.clear();
    this.roomPeers.clear();
    this.eventListeners.clear();
    this.peersListeners.clear();
    this.setStatus('offline');
    this.emitPresence();
  }

  setLocalName(name: string): void {
    const next = sanitizeName(name, this.localName);
    if (next === this.localName) return;
    this.localName = next;
    if (this.currentRoom && this.isConnected()) {
      this.publishCurrentPresence();
    }
    this.emitPresence();
  }

  getStatus(): ArcadeConnectionStatus {
    return this.status;
  }

  getLobbyPresence(): Record<string, ArcadeRoomPresence> {
    const now = monotonicNow();
    const result: Record<string, ArcadeRoomPresence> = {};

    for (let i = 0; i < ALL_KNOWN_ROOMS.length; i++) {
      const r = ALL_KNOWN_ROOMS[i];
      result[r.id] = {
        roomId: r.id,
        gameId: r.gameId,
        humanCount: 0,
        humanNames: [],
        pingMs: this.measuredPingMs,
      };
    }

    const seenByRoom = new Map<string, Set<string>>();
    const addHuman = (roomId: string, gameId: ArcadeGameId, id: string, name: string): void => {
      let entry = result[roomId];
      if (!entry) {
        entry = {
          roomId,
          gameId,
          humanCount: 0,
          humanNames: [],
          pingMs: this.measuredPingMs,
        };
        result[roomId] = entry;
      }
      let seen = seenByRoom.get(roomId);
      if (!seen) {
        seen = new Set<string>();
        seenByRoom.set(roomId, seen);
      }
      if (seen.has(id)) return;
      seen.add(id);
      entry.humanCount += 1;
      entry.humanNames.push(name);
    };

    if (this.currentRoom) {
      addHuman(this.currentRoom.id, this.currentRoom.gameId, this.localId, this.localName);
    }

    for (const entry of this.presenceByPeer.values()) {
      if (now - entry.lastSeenMs > PRESENCE_TTL_MS) continue;
      addHuman(entry.roomId, entry.gameId, entry.id, entry.name);
    }

    // Also include active room peers in case state packet arrived before presence heartbeat
    if (this.currentRoom) {
      for (const peer of this.roomPeers.values()) {
        if (now - peer.lastSeenMs > PEER_STATE_TTL_MS) continue;
        if (peer.packet.roomId === this.currentRoom.id) {
          addHuman(peer.packet.roomId, peer.packet.gameId, peer.packet.id, peer.packet.name);
        }
      }
    }

    return result;
  }

  joinRoom(room: ArcadeRoomSpec): ArcadeNetBridge {
    const prevRoomId = this.subscribedRoomId;
    if (prevRoomId && prevRoomId !== room.id && this.isConnected()) {
      this.unsubscribeRoomTopics(prevRoomId);
    }

    if (this.currentRoom?.id !== room.id) {
      this.roomPeers.clear();
      this.lastStatePublishMs = -Infinity;
      this.prevSnowAlive = null;
      this.prevSnowCellCount = -1;
      this.prevCsAlive = null;
    }

    this.currentRoom = room;
    this.currentRoomStateTopicBytes = textEncoder.encode(
      `${ROOM_PREFIX}${room.id}/state/${this.localId}`
    );
    this.currentRoomEvTopicBytes = textEncoder.encode(`${ROOM_PREFIX}${room.id}/ev`);

    if (!this.wantedConnected) {
      this.connect();
    } else if (this.isConnected()) {
      if (this.subscribedRoomId !== room.id) {
        this.subscribeRoomTopics(room.id);
      }
      this.publishCurrentPresence();
    }

    this.emitPresence();
    this.emitPeers();

    return this.createBridge(room.id);
  }

  leaveRoom(): void {
    const prevRoomId = this.subscribedRoomId;
    const hadRoom = this.currentRoom !== null;

    if (prevRoomId && this.isConnected()) {
      this.unsubscribeRoomTopics(prevRoomId);
    }

    this.subscribedRoomId = null;
    this.currentRoom = null;
    this.currentRoomStateTopicBytes = null;
    this.currentRoomEvTopicBytes = null;
    this.roomPeers.clear();
    this.eventListeners.clear();
    this.peersListeners.clear();
    this.lastStatePublishMs = -Infinity;
    this.prevSnowAlive = null;
    this.prevSnowCellCount = -1;
    this.prevCsAlive = null;

    if (hadRoom && this.isConnected()) {
      this.publishLeavePresence();
    }
    if (hadRoom) {
      this.emitPresence();
    }
  }

  onStatusChange(handler: (status: ArcadeConnectionStatus) => void): () => void {
    this.statusListeners.add(handler);
    return () => {
      this.statusListeners.delete(handler);
    };
  }

  onPresenceChange(handler: (presence: Record<string, ArcadeRoomPresence>) => void): () => void {
    this.presenceListeners.add(handler);
    return () => {
      this.presenceListeners.delete(handler);
    };
  }

  // ---- Bridge Construction ----

  private createBridge(boundRoomId: string): ArcadeNetBridge {
    const self = this;
    return {
      get localId(): string {
        return self.localId;
      },
      get localName(): string {
        return self.localName;
      },
      getStatus(): ArcadeConnectionStatus {
        return self.getStatus();
      },
      getRoomPeers(roomId: string): ArcadePeerStatePacket[] {
        return self.getRoomPeersList(roomId);
      },
      getRoomHumanCount(roomId: string): number {
        return self.getRoomHumanIds(roomId).length;
      },
      getRoomSeed(roomId: string): number {
        const bucket = Math.floor(Date.now() / SEED_WINDOW_MS);
        return hashFnv1a32(`vmoto:arcade:seed:${roomId}:${bucket}`);
      },
      isRoomHost(roomId: string): boolean {
        const ids = self.getRoomHumanIds(roomId);
        if (ids.length === 0) return true;
        let smallest = self.localId;
        for (let i = 0; i < ids.length; i++) {
          if (ids[i] < smallest) {
            smallest = ids[i];
          }
        }
        return smallest === self.localId;
      },
      publishState(packet: Omit<ArcadePeerStatePacket, 'id' | 'name' | 'ts'>): void {
        if (!self.currentRoom || self.currentRoom.id !== boundRoomId) return;
        self.publishLocalState(boundRoomId, packet);
      },
      publishEvent(event: ArcadeNetEvent): void {
        if (!self.currentRoom || self.currentRoom.id !== boundRoomId) return;
        self.publishRoomEvent(boundRoomId, event);
      },
      onEvent(handler: (event: ArcadeNetEvent) => void): () => void {
        const wrapped = (ev: ArcadeNetEvent): void => {
          if (ev.roomId === boundRoomId) {
            handler(ev);
          }
        };
        self.eventListeners.add(wrapped);
        return () => {
          self.eventListeners.delete(wrapped);
        };
      },
      onPeersChange(handler: (peers: ArcadePeerStatePacket[]) => void): () => void {
        const wrapped = (peers: ArcadePeerStatePacket[]): void => {
          if (self.currentRoom?.id === boundRoomId) {
            handler(peers);
          }
        };
        self.peersListeners.add(wrapped);
        return () => {
          self.peersListeners.delete(wrapped);
        };
      },
    };
  }

  private getRoomPeersList(roomId: string): ArcadePeerStatePacket[] {
    if (this.currentRoom?.id !== roomId) return [];
    const now = monotonicNow();
    const list: ArcadePeerStatePacket[] = [];
    for (const entry of this.roomPeers.values()) {
      if (now - entry.lastSeenMs > PEER_STATE_TTL_MS) continue;
      if (entry.packet.roomId === roomId) {
        list.push(entry.packet);
      }
    }
    list.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return list;
  }

  private getRoomHumanIds(roomId: string): string[] {
    const now = monotonicNow();
    const ids = new Set<string>();
    if (this.currentRoom?.id === roomId) {
      ids.add(this.localId);
    }
    for (const entry of this.presenceByPeer.values()) {
      if (now - entry.lastSeenMs > PRESENCE_TTL_MS) continue;
      if (entry.roomId === roomId) {
        ids.add(entry.id);
      }
    }
    if (this.currentRoom?.id === roomId) {
      for (const peer of this.roomPeers.values()) {
        if (now - peer.lastSeenMs > PEER_STATE_TTL_MS) continue;
        if (peer.packet.roomId === roomId) {
          ids.add(peer.packet.id);
        }
      }
    }
    return Array.from(ids);
  }

  // ---- Application Publishing ----

  private publishCurrentPresence(): void {
    if (!this.isConnected()) return;
    if (!this.currentRoom) {
      this.publishLeavePresence();
      return;
    }
    const payload = textEncoder.encode(
      JSON.stringify({
        id: this.localId,
        name: this.localName,
        roomId: this.currentRoom.id,
        gameId: this.currentRoom.gameId,
        ts: Date.now(),
      })
    );
    this.sendRaw(buildPublishPacket(this.localPresenceTopicBytes, payload, false));
  }

  private publishLeavePresence(): void {
    if (!this.isConnected()) return;
    const payload = textEncoder.encode(
      JSON.stringify({
        id: this.localId,
        name: this.localName,
        roomId: null,
        ts: Date.now(),
      })
    );
    this.sendRaw(buildPublishPacket(this.localPresenceTopicBytes, payload, false));
  }

  private publishLocalState(
    roomId: string,
    packet: Omit<ArcadePeerStatePacket, 'id' | 'name' | 'ts'>
  ): void {
    if (!this.isConnected() || !this.currentRoomStateTopicBytes) return;
    if (this.ws && this.ws.bufferedAmount > MAX_WS_BUFFERED_BYTES) return;

    const now = monotonicNow();
    const snowEdge =
      packet.snow !== undefined &&
      (packet.snow.alive !== this.prevSnowAlive ||
        packet.snow.cells.length !== this.prevSnowCellCount);
    const csEdge =
      packet.cs !== undefined &&
      (packet.cs.alive !== this.prevCsAlive || packet.cs.muzzle);

    const minInterval = snowEdge || csEdge ? STATE_EDGE_MIN_MS : STATE_PUBLISH_MIN_MS;
    if (now - this.lastStatePublishMs < minInterval) return;

    this.lastStatePublishMs = now;
    if (packet.snow !== undefined) {
      this.prevSnowAlive = packet.snow.alive;
      this.prevSnowCellCount = packet.snow.cells.length;
    }
    if (packet.cs !== undefined) {
      this.prevCsAlive = packet.cs.alive;
    }

    const fullPacket: ArcadePeerStatePacket = {
      id: this.localId,
      name: this.localName,
      roomId,
      gameId: packet.gameId,
      ts: Date.now(),
      snow: packet.snow,
      cs: packet.cs,
    };

    const payload = textEncoder.encode(JSON.stringify(fullPacket));
    this.sendRaw(buildPublishPacket(this.currentRoomStateTopicBytes, payload, false));
  }

  private publishRoomEvent(roomId: string, event: ArcadeNetEvent): void {
    if (!this.isConnected() || !this.currentRoomEvTopicBytes) return;
    const wire = {
      ...event,
      roomId,
      _sender: this.localId,
    };
    const payload = textEncoder.encode(JSON.stringify(wire));
    this.sendRaw(buildPublishPacket(this.currentRoomEvTopicBytes, payload, false));
  }

  // ---- MQTT Subscriptions & Incoming Handling ----

  private subscribeRoomTopics(roomId: string): void {
    if (!this.isConnected()) return;
    this.subscribedRoomId = roomId;
    this.sendRaw(buildSubscribePacket(this.nextPacketId(), `${ROOM_PREFIX}${roomId}/state/+`));
    this.sendRaw(buildSubscribePacket(this.nextPacketId(), `${ROOM_PREFIX}${roomId}/ev`));
  }

  private unsubscribeRoomTopics(roomId: string): void {
    if (!this.isConnected()) return;
    this.sendRaw(buildUnsubscribePacket(this.nextPacketId(), `${ROOM_PREFIX}${roomId}/state/+`));
    this.sendRaw(buildUnsubscribePacket(this.nextPacketId(), `${ROOM_PREFIX}${roomId}/ev`));
  }

  private handleMessage(topic: string, payload: Uint8Array): void {
    if (topic.startsWith(PRESENCE_PREFIX)) {
      this.handlePresenceMessage(topic.slice(PRESENCE_PREFIX.length), payload);
      return;
    }

    if (!topic.startsWith(ROOM_PREFIX)) return;
    const rest = topic.slice(ROOM_PREFIX.length);
    const slashIdx = rest.indexOf('/');
    if (slashIdx <= 0) return;

    const roomId = rest.slice(0, slashIdx);
    const sub = rest.slice(slashIdx + 1);

    if (!this.currentRoom || this.currentRoom.id !== roomId) return;

    if (sub.startsWith('state/')) {
      const peerId = sub.slice(6);
      if (!peerId || peerId === this.localId) return;
      this.handleRoomStateMessage(roomId, peerId, payload);
    } else if (sub === 'ev') {
      this.handleRoomEventMessage(roomId, payload);
    }
  }

  private handlePresenceMessage(topicPeerId: string, payload: Uint8Array): void {
    if (!topicPeerId || topicPeerId === this.localId) return;
    if (payload.byteLength === 0) {
      const removedPresence = this.presenceByPeer.delete(topicPeerId);
      const removedPeer = this.roomPeers.delete(topicPeerId);
      if (removedPresence) this.emitPresence();
      if (removedPeer) this.emitPeers();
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
    const id = typeof obj.id === 'string' && obj.id.length > 0 ? obj.id : topicPeerId;
    if (id === this.localId) return;

    if (obj.roomId === null || obj.roomId === '' || obj.roomId === undefined) {
      const removedPresence = this.presenceByPeer.delete(id);
      const removedPeer = this.roomPeers.delete(id);
      if (removedPresence) this.emitPresence();
      if (removedPeer) this.emitPeers();
      return;
    }

    if (typeof obj.roomId !== 'string') return;
    const roomId = obj.roomId;
    const gameId: ArcadeGameId = isValidGameId(obj.gameId)
      ? obj.gameId
      : roomId.startsWith('cs-')
        ? 'cs16'
        : 'snowball';
    const name = sanitizeName(typeof obj.name === 'string' ? obj.name : '', fallbackName(id));

    const prev = this.presenceByPeer.get(id);
    const changed =
      !prev || prev.roomId !== roomId || prev.name !== name || prev.gameId !== gameId;

    this.presenceByPeer.set(id, {
      id,
      name,
      roomId,
      gameId,
      lastSeenMs: monotonicNow(),
    });

    // If this peer switched away from our current room, evict them from roomPeers immediately
    if (this.currentRoom && roomId !== this.currentRoom.id && this.roomPeers.delete(id)) {
      this.emitPeers();
    }

    if (changed) {
      this.emitPresence();
    }
  }

  private handleRoomStateMessage(roomId: string, topicPeerId: string, payload: Uint8Array): void {
    if (payload.byteLength === 0) {
      if (this.roomPeers.delete(topicPeerId)) {
        this.emitPeers();
      }
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(textDecoder.decode(payload));
    } catch {
      return;
    }

    const packet = parsePeerStatePacket(parsed, roomId, topicPeerId);
    if (!packet || packet.id === this.localId) return;

    const now = monotonicNow();
    const hadPeer = this.roomPeers.has(packet.id);
    this.roomPeers.set(packet.id, { packet, lastSeenMs: now });

    // Keep lobby presence fresh from active room traffic as well
    const prevPres = this.presenceByPeer.get(packet.id);
    const presenceChanged = !prevPres || prevPres.roomId !== roomId || prevPres.name !== packet.name;
    this.presenceByPeer.set(packet.id, {
      id: packet.id,
      name: packet.name,
      roomId,
      gameId: packet.gameId,
      lastSeenMs: now,
    });

    if (presenceChanged || !hadPeer) {
      this.emitPresence();
    }
    this.emitPeers();
  }

  private handleRoomEventMessage(roomId: string, payload: Uint8Array): void {
    if (payload.byteLength === 0) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(textDecoder.decode(payload));
    } catch {
      return;
    }

    const decoded = parseNetEvent(parsed, roomId);
    if (!decoded) return;
    if (decoded.senderId === this.localId) return;

    for (const listener of this.eventListeners) {
      try {
        listener(decoded.event);
      } catch {
        // Isolate subscriber errors
      }
    }
  }

  // ---- Maintenance & Expiry Timers ----

  private startMaintenanceTimers(): void {
    if (this.presenceTimer === null) {
      this.presenceTimer = setInterval(() => {
        if (this.currentRoom && this.isConnected()) {
          this.publishCurrentPresence();
        }
      }, PRESENCE_HEARTBEAT_MS);
    }

    if (this.pruneTimer === null) {
      this.pruneTimer = setInterval(() => {
        this.pruneStaleEntries();
      }, PRUNE_INTERVAL_MS);
    }
  }

  private clearMaintenanceTimers(): void {
    if (this.presenceTimer !== null) {
      clearInterval(this.presenceTimer);
      this.presenceTimer = null;
    }
    if (this.pruneTimer !== null) {
      clearInterval(this.pruneTimer);
      this.pruneTimer = null;
    }
  }

  private pruneStaleEntries(): void {
    const now = monotonicNow();
    let presenceChanged = false;
    let peersChanged = false;

    for (const [peerId, entry] of this.presenceByPeer) {
      if (now - entry.lastSeenMs > PRESENCE_TTL_MS) {
        this.presenceByPeer.delete(peerId);
        presenceChanged = true;
      }
    }

    for (const [peerId, entry] of this.roomPeers) {
      if (now - entry.lastSeenMs > PEER_STATE_TTL_MS) {
        this.roomPeers.delete(peerId);
        peersChanged = true;
      }
    }

    if (presenceChanged) {
      this.emitPresence();
    }
    if (peersChanged) {
      this.emitPeers();
    }
  }

  // ---- Native MQTT 3.1.1 WebSocket Transport ----

  private isConnected(): boolean {
    return this.mqttConnected && this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  private nextPacketId(): number {
    const id = this.packetId;
    this.packetId = id >= 0xffff ? 1 : id + 1;
    return id;
  }

  private openSocket(): void {
    if (!this.wantedConnected) return;

    this.clearSocketTimers();
    this.mqttConnected = false;
    this.subscribedRoomId = null;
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
      if (!this.wantedConnected || this.ws !== ws) return;
      this.connectSentAtMs = monotonicNow();
      const willPayload = textEncoder.encode(
        JSON.stringify({ id: this.localId, roomId: null, ts: 0 })
      );
      this.sendRaw(buildConnectPacket(this.mqttClientId, this.localPresenceTopic, willPayload));
    };

    ws.onmessage = (ev: MessageEvent) => {
      if (!this.wantedConnected || this.ws !== ws) return;
      if (ev.data instanceof ArrayBuffer) {
        this.processIncomingBytes(new Uint8Array(ev.data));
      } else if (ev.data instanceof Blob) {
        void ev.data.arrayBuffer().then((ab) => {
          if (this.wantedConnected && this.ws === ws) {
            this.processIncomingBytes(new Uint8Array(ab));
          }
        });
      }
    };

    ws.onerror = () => {
      // Quietly handled; onclose triggers exponential backoff reconnect.
    };

    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.mqttConnected = false;
      this.subscribedRoomId = null;
      this.rxRemainder = null;
      this.clearSocketTimers();
      if (this.wantedConnected) {
        this.setStatus('offline');
        this.scheduleReconnect();
      }
    };
  }

  private scheduleReconnect(): void {
    if (!this.wantedConnected || this.reconnectTimer !== null) return;
    const base = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * (1 << Math.min(this.reconnectAttempt, 4)));
    const jitter = base * (0.85 + Math.random() * 0.3);
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.wantedConnected) {
        this.openSocket();
      }
    }, Math.round(jitter));
  }

  private startKeepalive(): void {
    if (this.pingTimer !== null) clearInterval(this.pingTimer);
    this.awaitingPingResp = false;
    this.pingTimer = setInterval(() => {
      if (!this.wantedConnected || !this.isConnected()) return;
      this.awaitingPingResp = true;
      this.pingSentAtMs = monotonicNow();
      this.sendRaw(PKT_PINGREQ);
      if (this.pingTimeoutTimer !== null) clearTimeout(this.pingTimeoutTimer);
      this.pingTimeoutTimer = setTimeout(() => {
        if (this.wantedConnected && this.awaitingPingResp && this.ws) {
          try {
            this.ws.close();
          } catch {
            // Trigger clean reconnect
          }
        }
      }, PING_TIMEOUT_MS);
    }, PING_INTERVAL_MS);
  }

  private clearSocketTimers(): void {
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
          this.ws?.close();
          return;
        }
      }

      if (!varintDone) {
        this.rxRemainder = buf.slice(offset);
        return;
      }

      if (remaining > MAX_INCOMING_PACKET_BYTES) {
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

  private dispatchControlPacket(
    header: number,
    buf: Uint8Array,
    bodyStart: number,
    bodyEnd: number
  ): void {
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
        if (this.connectSentAtMs > 0) {
          this.measuredPingMs = Math.max(1, Math.round(monotonicNow() - this.connectSentAtMs));
        }
        this.setStatus('online');
        this.startKeepalive();

        // Always subscribe to arcade lobby presence
        this.sendRaw(buildSubscribePacket(this.nextPacketId(), PRESENCE_FILTER));

        // Re-subscribe and announce current room if already joined
        if (this.currentRoom) {
          this.subscribeRoomTopics(this.currentRoom.id);
          this.publishCurrentPresence();
        }
        return;
      }

      case 3: {
        // PUBLISH
        if (bodyEnd - bodyStart < 2) return;
        const qos = (header >>> 1) & 0x03;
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
        this.handleMessage(topic, payload);
        return;
      }

      case 9: // SUBACK
      case 11: // UNSUBACK
        return;

      case 13: {
        // PINGRESP
        this.awaitingPingResp = false;
        if (this.pingTimeoutTimer !== null) {
          clearTimeout(this.pingTimeoutTimer);
          this.pingTimeoutTimer = null;
        }
        if (this.pingSentAtMs > 0) {
          this.measuredPingMs = Math.max(1, Math.round(monotonicNow() - this.pingSentAtMs));
        }
        return;
      }

      default:
        return;
    }
  }

  // ---- Notifications ----

  private setStatus(next: ArcadeConnectionStatus): void {
    if (this.status === next) return;
    this.status = next;
    for (const listener of this.statusListeners) {
      try {
        listener(next);
      } catch {
        // Isolate subscriber errors
      }
    }
  }

  private emitPresence(): void {
    if (this.presenceListeners.size === 0) return;
    const snap = this.getLobbyPresence();
    for (const listener of this.presenceListeners) {
      try {
        listener(snap);
      } catch {
        // Isolate subscriber errors
      }
    }
  }

  private emitPeers(): void {
    if (this.peersListeners.size === 0 || !this.currentRoom) return;
    const peers = this.getRoomPeersList(this.currentRoom.id);
    for (const listener of this.peersListeners) {
      try {
        listener(peers);
      } catch {
        // Isolate subscriber errors
      }
    }
  }
}
