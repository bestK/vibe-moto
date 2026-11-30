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
import { resolveRealtimeWsUrl } from './ServerClient';

const STATE_PUBLISH_MIN_MS = 33; // 30Hz high-frequency sync
const STATE_EDGE_MIN_MS = 16; // Immediate edge trigger for alive/split/fire
const PEER_SAFETY_TTL_MS = 15_000; // Primary removal is instant via server peer_leave

const PING_INTERVAL_MS = 8_000;
const RESPONSE_TIMEOUT_MS = 12_000;
const WATCHDOG_INTERVAL_MS = 2_000;
const CONNECT_TIMEOUT_MS = 8_000;
const RECONNECT_BASE_MS = 750;
const RECONNECT_MAX_MS = 12_000;
const MAX_WS_BUFFERED_BYTES = 65_536;
const SEED_WINDOW_MS = 600_000;
const MAX_QUEUED_EVENTS = 32;
const QUEUED_EVENT_TTL_MS = 5_000;

const ALL_KNOWN_ROOMS: readonly ArcadeRoomSpec[] = [...SNOWBALL_ROOMS, ...CS16_ROOMS];

interface RoomPeerEntry {
  packet: ArcadePeerStatePacket;
  lastSeenMs: number;
}

interface ServerPresenceEntry {
  roomId: string;
  gameId: ArcadeGameId;
  humanCount: number;
  humanNames: string[];
}

interface QueuedArcadeEvent {
  roomId: string;
  json: string;
  queuedAtMs: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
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

function parsePeerStatePacket(
  raw: unknown,
  fallbackRoomId: string,
  fallbackGameId: ArcadeGameId | null
): ArcadePeerStatePacket | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const id = typeof o.id === 'string' && o.id.length > 0 ? o.id : '';
  const roomId = typeof o.roomId === 'string' && o.roomId.length > 0 ? o.roomId : fallbackRoomId;
  const gameId = isValidGameId(o.gameId)
    ? o.gameId
    : fallbackGameId ?? (roomId.startsWith('cs-') ? 'cs16' : 'snowball');
  if (!id || !roomId || !gameId) return null;

  const name = sanitizeName(typeof o.name === 'string' ? o.name : '', fallbackName(id));
  const ts = finiteNumber(o.ts, Date.now());
  const cts = typeof o.cts === 'number' && Number.isFinite(o.cts) && o.cts > 0 ? o.cts : undefined;
  const packet: ArcadePeerStatePacket = { id, name, roomId, gameId, ts, cts };

  if (o.snow && typeof o.snow === 'object') {
    const s = o.snow as Record<string, unknown>;
    const rawCells = Array.isArray(s.cells) ? s.cells : [];
    const cells: Array<{ id: number; x: number; y: number; vx: number; vy: number; mass: number }> =
      [];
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
      vx: typeof c.vx === 'number' && Number.isFinite(c.vx) ? clamp(c.vx, -20, 20) : undefined,
      vy: typeof c.vy === 'number' && Number.isFinite(c.vy) ? clamp(c.vy, -20, 20) : undefined,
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

function parseNetEvent(
  raw: unknown,
  fallbackRoomId: string,
  envelopeFrom: string | null
): { event: ArcadeNetEvent; senderId: string | null } | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const senderId =
    envelopeFrom ??
    (typeof o._sender === 'string' && o._sender.length > 0 ? o._sender : null);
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
          fromName: sanitizeName(
            typeof o.fromName === 'string' ? o.fromName : '',
            fallbackName(o.from)
          ),
          victimId: o.victimId,
          victimName: sanitizeName(
            typeof o.victimName === 'string' ? o.victimName : '',
            fallbackName(o.victimId)
          ),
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
          color:
            typeof o.color === 'string' && o.color.length > 0 ? o.color.slice(0, 24) : '#7ef7d4',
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
          fromName: sanitizeName(
            typeof o.fromName === 'string' ? o.fromName : '',
            fallbackName(o.from)
          ),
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
          killerName: sanitizeName(
            typeof o.killerName === 'string' ? o.killerName : '',
            fallbackName(o.killerId)
          ),
          killerTeam: isValidTeam(o.killerTeam) ? o.killerTeam : 'CT',
          victimId: o.victimId,
          victimName: sanitizeName(
            typeof o.victimName === 'string' ? o.victimName : '',
            fallbackName(o.victimId)
          ),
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

  private ws: WebSocket | null = null;
  private wantedConnected = false;
  private wsReady = false;
  private unloading = false;
  private status: ArcadeConnectionStatus = 'offline';
  private reconnectAttempt = 0;

  private connectSentAtMs = 0;
  private lastRxMs = 0;
  private awaitingPongSinceMs = 0;
  private smoothedRttMs: number | undefined = undefined;
  private measuredPingMs: number | undefined = undefined;

  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  private currentRoom: ArcadeRoomSpec | null = null;
  private joinedRoomId: string | null = null;
  private roomSeed: number | null = null;
  private roomHostId: string | null = null;

  private lastStatePublishMs = -Infinity;
  private prevSnowAlive: boolean | null = null;
  private prevSnowCellCount = -1;
  private prevCsAlive: boolean | null = null;

  private readonly serverPresence = new Map<string, ServerPresenceEntry>();
  private readonly roomPeers = new Map<string, RoomPeerEntry>();
  private readonly pendingEvents: QueuedArcadeEvent[] = [];

  private readonly statusListeners = new Set<(status: ArcadeConnectionStatus) => void>();
  private readonly presenceListeners = new Set<
    (presence: Record<string, ArcadeRoomPresence>) => void
  >();
  private readonly eventListeners = new Set<(event: ArcadeNetEvent) => void>();
  private readonly peersListeners = new Set<(peers: ArcadePeerStatePacket[]) => void>();

  private unloadBound = false;
  private readonly handleUnload = (): void => {
    this.unloading = true;
    if (this.isConnected() && this.currentRoom) {
      this.sendJson({ t: 'leave' });
    }
    this.closeSocketClean('bye');
  };

  constructor(localId: string, localName: string) {
    const cleanId =
      localId
        .trim()
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 32) || `arc_${randomNonce(8)}`;
    this.localId = cleanId;
    this.localName = sanitizeName(localName, fallbackName(cleanId));
  }

  connect(): void {
    if (this.wantedConnected && (this.ws !== null || this.reconnectTimer !== null)) {
      return;
    }
    this.wantedConnected = true;
    this.unloading = false;
    this.reconnectAttempt = 0;

    if (typeof window !== 'undefined' && !this.unloadBound) {
      this.unloadBound = true;
      window.addEventListener('pagehide', this.handleUnload);
      window.addEventListener('beforeunload', this.handleUnload);
    }

    this.openSocket();
  }

  disconnect(): void {
    this.wantedConnected = false;

    if (typeof window !== 'undefined' && this.unloadBound) {
      this.unloadBound = false;
      window.removeEventListener('pagehide', this.handleUnload);
      window.removeEventListener('beforeunload', this.handleUnload);
    }

    if (this.isConnected() && this.currentRoom) {
      this.sendJson({ t: 'leave' });
    }

    this.clearSocketTimers();
    this.closeSocketClean('disconnect');

    this.joinedRoomId = null;
    this.currentRoom = null;
    this.roomSeed = null;
    this.roomHostId = null;
    this.serverPresence.clear();
    this.roomPeers.clear();
    this.pendingEvents.length = 0;
    this.eventListeners.clear();
    this.peersListeners.clear();
    this.setStatus('offline');
    this.emitPresence();
  }

  setLocalName(name: string): void {
    const next = sanitizeName(name, this.localName);
    if (next === this.localName) return;
    this.localName = next;
    if (this.isConnected()) {
      this.sendJson({ t: 'set_name', name: this.localName });
    }
    this.emitPresence();
  }

  getStatus(): ArcadeConnectionStatus {
    return this.status;
  }

  getPingMs(): number | undefined {
    return this.measuredPingMs;
  }

  getLobbyPresence(): Record<string, ArcadeRoomPresence> {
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

    for (const [roomId, entry] of this.serverPresence) {
      result[roomId] = {
        roomId: entry.roomId,
        gameId: entry.gameId,
        humanCount: entry.humanCount,
        humanNames: [...entry.humanNames],
        pingMs: this.measuredPingMs,
      };
    }

    // Ensure local player is reflected immediately while join is in flight or offline
    if (this.currentRoom) {
      const rid = this.currentRoom.id;
      let entry = result[rid];
      if (!entry) {
        entry = {
          roomId: rid,
          gameId: this.currentRoom.gameId,
          humanCount: 0,
          humanNames: [],
          pingMs: this.measuredPingMs,
        };
        result[rid] = entry;
      }
      if (entry.humanCount === 0) {
        entry.humanCount = 1 + this.roomPeers.size;
        entry.humanNames = [this.localName];
        for (const p of this.roomPeers.values()) {
          if (p.packet.roomId === rid) {
            entry.humanNames.push(p.packet.name);
          }
        }
      }
    }

    return result;
  }

  joinRoom(room: ArcadeRoomSpec): ArcadeNetBridge {
    const switching = this.currentRoom?.id !== room.id;
    if (switching) {
      this.roomPeers.clear();
      this.pendingEvents.length = 0;
      this.joinedRoomId = null;
      this.roomSeed = null;
      this.roomHostId = null;
      this.lastStatePublishMs = -Infinity;
      this.prevSnowAlive = null;
      this.prevSnowCellCount = -1;
      this.prevCsAlive = null;
    }

    this.currentRoom = room;

    if (!this.wantedConnected) {
      this.connect();
    } else if (this.isConnected()) {
      this.sendJoin(room);
    }

    this.emitPresence();
    this.emitPeers();

    return this.createBridge(room.id);
  }

  leaveRoom(): void {
    const hadRoom = this.currentRoom !== null;

    if (hadRoom && this.isConnected()) {
      this.sendJson({ t: 'leave' });
    }

    this.joinedRoomId = null;
    this.currentRoom = null;
    this.roomSeed = null;
    this.roomHostId = null;
    this.roomPeers.clear();
    this.pendingEvents.length = 0;
    this.eventListeners.clear();
    this.peersListeners.clear();
    this.lastStatePublishMs = -Infinity;
    this.prevSnowAlive = null;
    this.prevSnowCellCount = -1;
    this.prevCsAlive = null;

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
        return self.getRoomHumanCount(roomId);
      },
      getRoomSeed(roomId: string): number {
        if (self.currentRoom?.id === roomId && self.roomSeed !== null) {
          return self.roomSeed;
        }
        const bucket = Math.floor(Date.now() / SEED_WINDOW_MS);
        return hashFnv1a32(`vmoto:arcade:seed:${roomId}:${bucket}`);
      },
      isRoomHost(roomId: string): boolean {
        if (self.currentRoom?.id === roomId && self.roomHostId) {
          return self.roomHostId === self.localId;
        }
        const peers = self.getRoomPeersList(roomId);
        let smallest = self.localId;
        for (let i = 0; i < peers.length; i++) {
          if (peers[i].id < smallest) {
            smallest = peers[i].id;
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
    for (const [peerId, entry] of this.roomPeers) {
      if (now - entry.lastSeenMs > PEER_SAFETY_TTL_MS) {
        this.roomPeers.delete(peerId);
        continue;
      }
      if (entry.packet.roomId === roomId) {
        list.push(entry.packet);
      }
    }
    list.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return list;
  }

  private getRoomHumanCount(roomId: string): number {
    const presCount = this.serverPresence.get(roomId)?.humanCount ?? 0;
    const localCount =
      this.currentRoom?.id === roomId ? 1 + this.getRoomPeersList(roomId).length : 0;
    return Math.max(presCount, localCount);
  }

  // ---- Application Publishing ----

  private sendJoin(room: ArcadeRoomSpec): void {
    this.sendJson({
      t: 'join',
      roomId: room.id,
      gameId: room.gameId,
    });
  }

  private publishLocalState(
    roomId: string,
    packet: Omit<ArcadePeerStatePacket, 'id' | 'name' | 'ts'>
  ): void {
    if (!this.isConnected() || this.joinedRoomId !== roomId) return;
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

    const msg: Record<string, unknown> = {
      t: 'state',
      roomId,
      gameId: packet.gameId,
      cts: Math.round(now),
    };
    if (packet.snow !== undefined) msg.snow = packet.snow;
    if (packet.cs !== undefined) msg.cs = packet.cs;

    this.sendJson(msg);
  }

  private publishRoomEvent(roomId: string, event: ArcadeNetEvent): void {
    const json = JSON.stringify({
      t: 'ev',
      event: {
        ...event,
        roomId,
        _sender: this.localId,
      },
    });
    if (this.isConnected() && this.joinedRoomId === roomId && this.ws) {
      try {
        this.ws.send(json);
        return;
      } catch {
        // Fall through to brief reconnect buffer
      }
    }
    while (this.pendingEvents.length >= MAX_QUEUED_EVENTS) {
      this.pendingEvents.shift();
    }
    this.pendingEvents.push({
      roomId,
      json,
      queuedAtMs: monotonicNow(),
    });
  }

  private flushPendingEvents(roomId: string): void {
    if (!this.isConnected() || !this.ws || this.pendingEvents.length === 0) return;
    const now = monotonicNow();
    const items = this.pendingEvents.splice(0, this.pendingEvents.length);
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (it.roomId !== roomId) continue;
      if (now - it.queuedAtMs > QUEUED_EVENT_TTL_MS) continue;
      try {
        this.ws.send(it.json);
      } catch {
        break;
      }
    }
  }

  // ---- Incoming Self-Hosted WebSocket Frame Dispatch ----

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
      case 'welcome':
        this.handleWelcome(msg);
        return;

      case 'pong':
        this.handlePong(msg);
        return;

      case 'presence':
        this.applyPresenceMap(msg.presence);
        this.emitPresence();
        return;

      case 'room_joined':
        this.handleRoomJoined(msg);
        return;

      case 'room_states':
        this.handleRoomStates(msg);
        return;

      case 'peer_leave':
        this.handlePeerLeave(msg);
        return;

      case 'ev':
        this.handleIncomingEvent(msg);
        return;

      default:
        return;
    }
  }

  private handleWelcome(msg: Record<string, unknown>): void {
    if (this.connectTimer !== null) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }

    this.wsReady = true;
    this.reconnectAttempt = 0;

    if (this.connectSentAtMs > 0 && this.smoothedRttMs === undefined) {
      const handshakeRtt = clamp(monotonicNow() - this.connectSentAtMs, 1, 5_000);
      this.smoothedRttMs = handshakeRtt;
      this.measuredPingMs = Math.max(1, Math.round(handshakeRtt));
    }

    this.applyPresenceMap(msg.presence);
    this.setStatus('online');
    this.startKeepalive();
    this.emitPresence();

    // Auto re-join current room on connect or reconnect
    if (this.currentRoom) {
      this.sendJoin(this.currentRoom);
    }
  }

  private handlePong(msg: Record<string, unknown>): void {
    this.awaitingPongSinceMs = 0;
    const sentTs = typeof msg.ts === 'number' && Number.isFinite(msg.ts) ? msg.ts : 0;
    if (sentTs <= 0) return;

    const sample = clamp(monotonicNow() - sentTs, 1, 5_000);
    this.smoothedRttMs =
      this.smoothedRttMs === undefined ? sample : this.smoothedRttMs * 0.7 + sample * 0.3;
    const nextPing = Math.max(1, Math.round(this.smoothedRttMs));
    if (nextPing !== this.measuredPingMs) {
      this.measuredPingMs = nextPing;
      this.emitPresence();
    }
  }

  private applyPresenceMap(raw: unknown): void {
    if (!raw || typeof raw !== 'object') return;
    const map = raw as Record<string, unknown>;
    this.serverPresence.clear();

    for (const key of Object.keys(map)) {
      const item = map[key];
      if (!item || typeof item !== 'object') continue;
      const o = item as Record<string, unknown>;
      const roomId = typeof o.roomId === 'string' && o.roomId ? o.roomId : key;
      const gameId: ArcadeGameId = isValidGameId(o.gameId)
        ? o.gameId
        : roomId.startsWith('cs-')
          ? 'cs16'
          : 'snowball';
      const humanNames: string[] = [];
      if (Array.isArray(o.humanNames)) {
        for (let i = 0; i < o.humanNames.length && i < 64; i++) {
          const n = o.humanNames[i];
          if (typeof n === 'string' && n.trim().length > 0) {
            humanNames.push(n.trim().slice(0, 16));
          }
        }
      }
      const rawCount =
        typeof o.humanCount === 'number' && Number.isFinite(o.humanCount)
          ? Math.max(0, Math.trunc(o.humanCount))
          : humanNames.length;
      this.serverPresence.set(roomId, {
        roomId,
        gameId,
        humanCount: rawCount,
        humanNames,
      });
    }
  }

  private handleRoomJoined(msg: Record<string, unknown>): void {
    const roomId = typeof msg.roomId === 'string' ? msg.roomId : '';
    if (!this.currentRoom || this.currentRoom.id !== roomId) return;

    this.joinedRoomId = roomId;
    if (typeof msg.seed === 'number' && Number.isFinite(msg.seed)) {
      this.roomSeed = Math.trunc(msg.seed) >>> 0;
    }
    if (typeof msg.hostId === 'string' && msg.hostId.length > 0) {
      this.roomHostId = msg.hostId;
    }

    this.roomPeers.clear();
    const now = monotonicNow();
    const peersArr = Array.isArray(msg.peers) ? msg.peers : [];
    for (let i = 0; i < peersArr.length; i++) {
      const packet = parsePeerStatePacket(peersArr[i], roomId, this.currentRoom.gameId);
      if (!packet || packet.id === this.localId) continue;
      if (packet.snow !== undefined || packet.cs !== undefined) {
        this.roomPeers.set(packet.id, { packet, lastSeenMs: now });
      }
    }

    this.emitPeers();
    this.emitPresence();
    this.flushPendingEvents(roomId);
  }

  private handleRoomStates(msg: Record<string, unknown>): void {
    const roomId = typeof msg.roomId === 'string' ? msg.roomId : '';
    if (!this.currentRoom || this.currentRoom.id !== roomId) return;

    const peersArr = Array.isArray(msg.peers) ? msg.peers : [];
    const now = monotonicNow();
    let updated = false;

    for (let i = 0; i < peersArr.length; i++) {
      const packet = parsePeerStatePacket(peersArr[i], roomId, this.currentRoom.gameId);
      if (!packet || packet.id === this.localId) continue;
      if (packet.snow !== undefined || packet.cs !== undefined) {
        this.roomPeers.set(packet.id, { packet, lastSeenMs: now });
        updated = true;
      }
    }

    if (updated) {
      this.emitPeers();
    }
  }

  private handlePeerLeave(msg: Record<string, unknown>): void {
    const roomId = typeof msg.roomId === 'string' ? msg.roomId : '';
    const peerId = typeof msg.id === 'string' ? msg.id : '';
    if (!peerId || peerId === this.localId) return;

    if (this.currentRoom && (!roomId || this.currentRoom.id === roomId)) {
      if (typeof msg.hostId === 'string' && msg.hostId.length > 0) {
        this.roomHostId = msg.hostId;
      }
      if (this.roomPeers.delete(peerId)) {
        this.emitPeers();
      }
      this.emitPresence();
    }
  }

  private handleIncomingEvent(msg: Record<string, unknown>): void {
    if (!this.currentRoom) return;
    const envelopeFrom =
      typeof msg.from === 'string' && msg.from.length > 0 ? msg.from : null;
    if (envelopeFrom === this.localId) return;

    const decoded = parseNetEvent(msg.event, this.currentRoom.id, envelopeFrom);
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

  // ---- Self-Hosted Go WebSocket Transport (/ws/arcade) ----

  private buildWsUrl(): string {
    const base = resolveRealtimeWsUrl('/ws/arcade');
    const params = new URLSearchParams();
    params.set('cid', this.localId);
    params.set('name', this.localName);
    return `${base}?${params.toString()}`;
  }

  private isConnected(): boolean {
    return this.wsReady && this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  private openSocket(): void {
    if (!this.wantedConnected || this.unloading) return;

    this.clearSocketTimers();
    this.closeSocketClean('reconnect');
    this.wsReady = false;
    this.joinedRoomId = null;
    this.awaitingPongSinceMs = 0;
    this.setStatus('connecting');

    let ws: WebSocket;
    try {
      this.connectSentAtMs = monotonicNow();
      ws = new WebSocket(this.buildWsUrl());
    } catch {
      this.setStatus('offline');
      this.scheduleReconnect();
      return;
    }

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
      if (!this.wantedConnected || this.ws !== ws) return;
      this.lastRxMs = monotonicNow();
    };

    ws.onmessage = (ev: MessageEvent) => {
      if (!this.wantedConnected || this.ws !== ws) return;
      this.lastRxMs = monotonicNow();
      if (typeof ev.data === 'string') {
        this.handleJsonFrame(ev.data);
      }
    };

    ws.onerror = () => {
      // Quietly handled; onclose drives exponential backoff reconnect.
    };

    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.wsReady = false;
      this.joinedRoomId = null;
      this.awaitingPongSinceMs = 0;
      this.clearSocketTimers();
      if (this.wantedConnected && !this.unloading) {
        this.setStatus('offline');
        this.scheduleReconnect();
      }
    };
  }

  private closeSocketClean(reason: string): void {
    const ws = this.ws;
    if (!ws) return;
    this.ws = null;
    this.wsReady = false;
    this.joinedRoomId = null;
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
    if (!this.wantedConnected || this.unloading || this.reconnectTimer !== null) return;
    const base = Math.min(
      RECONNECT_MAX_MS,
      RECONNECT_BASE_MS * (1 << Math.min(this.reconnectAttempt, 4))
    );
    const jitter = base * (0.8 + Math.random() * 0.4);
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.wantedConnected && !this.unloading) {
        this.openSocket();
      }
    }, Math.round(jitter));
  }

  private startKeepalive(): void {
    if (this.pingTimer !== null) clearInterval(this.pingTimer);
    if (this.watchdogTimer !== null) clearInterval(this.watchdogTimer);

    this.lastRxMs = monotonicNow();
    this.awaitingPongSinceMs = 0;

    // Immediate RTT sample right after welcome
    this.sendPing();

    this.pingTimer = setInterval(() => {
      if (!this.wantedConnected || !this.isConnected()) return;
      this.sendPing();
    }, PING_INTERVAL_MS);

    this.watchdogTimer = setInterval(() => {
      if (!this.wantedConnected || !this.ws) return;
      const now = monotonicNow();
      const silentTooLong = now - this.lastRxMs > RESPONSE_TIMEOUT_MS;
      const pongTimedOut =
        this.awaitingPongSinceMs > 0 && now - this.awaitingPongSinceMs > RESPONSE_TIMEOUT_MS;
      if (silentTooLong || pongTimedOut) {
        try {
          this.ws.close();
        } catch {
          // Trigger clean reconnect
        }
      }
    }, WATCHDOG_INTERVAL_MS);
  }

  private sendPing(): void {
    if (!this.isConnected()) return;
    const now = monotonicNow();
    if (this.awaitingPongSinceMs === 0) {
      this.awaitingPongSinceMs = now;
    }
    this.sendJson({ t: 'ping', ts: now });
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
    if (this.watchdogTimer !== null) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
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
