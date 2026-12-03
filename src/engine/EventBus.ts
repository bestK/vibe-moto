import type { CombatImpactTier } from '../game/CombatFeel';
import type { WeatherId } from '../game/WeatherSystem';
import type { WeaponType } from '../game/types';
import type { ConnectionStatus } from '../net/MqttSync';
import type { HudModalId, HudMode } from '../ui/LayoutManager';

export type Unsubscribe = () => void;
export type EventListener<TPayload> = (payload: TPayload) => void;

export interface EngineEventMap {
  'mode:changed': {
    mode: HudMode;
    prevMode: HudMode;
  };
  'stance:changed': {
    stance: 'stand' | 'crouch' | 'prone';
  };
  'emote:changed': {
    emote: string | null;
    seq: number;
  };
  'combat:hit': {
    weapon: WeaponType;
    tier: CombatImpactTier;
    victimId?: string;
    hitCount: number;
  };
  'session:save': {
    reason: 'manual' | 'autosave' | 'visibility' | 'lifecycle' | 'mode';
  };
  'modal:state': {
    modal: HudModalId;
    open: boolean;
  };
  'economy:updated': {
    coins: number;
    shieldSec: number;
  };
  'network:status': {
    status: ConnectionStatus;
    onlineCount: number;
  };
  'weather:changed': {
    weather: WeatherId;
    manual: boolean;
  };
  'navigation:changed': {
    active: boolean;
    label: string | null;
  };
  'lap:completed': {
    lap: number;
    coinsAwarded: number;
  };
  'pursuit:outcome': {
    outcome: 'escaped' | 'busted' | 'crashed' | 'downed';
  };
  'system:visibility': {
    hidden: boolean;
  };
}

interface ListenerChannel<TPayload> {
  listeners: Array<EventListener<TPayload> | null>;
  emitDepth: number;
  needsCompact: boolean;
}

/**
 * Strongly-typed, zero-allocation publish/subscribe event bus for decoupled
 * engine, gameplay, UI, audio, and networking signals.
 *
 * Hot-path `emit()` iterates dense listener arrays in place without allocating
 * slices or closures, and compacts deferred removals after nested emits unwind.
 */
export class EventBus<TEvents extends { [K in keyof TEvents]: object }> {
  private readonly channels = new Map<keyof TEvents, ListenerChannel<unknown>>();
  private emitCount = 0;

  private getOrCreateChannel<K extends keyof TEvents>(event: K): ListenerChannel<TEvents[K]> {
    let ch = this.channels.get(event) as ListenerChannel<TEvents[K]> | undefined;
    if (!ch) {
      ch = { listeners: [], emitDepth: 0, needsCompact: false };
      this.channels.set(event, ch as ListenerChannel<unknown>);
    }
    return ch;
  }

  on<K extends keyof TEvents>(event: K, listener: EventListener<TEvents[K]>): Unsubscribe {
    const ch = this.getOrCreateChannel(event);
    if (!ch.listeners.includes(listener)) {
      ch.listeners.push(listener);
    }
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      this.off(event, listener);
    };
  }

  once<K extends keyof TEvents>(event: K, listener: EventListener<TEvents[K]>): Unsubscribe {
    const wrapped: EventListener<TEvents[K]> = (payload) => {
      this.off(event, wrapped);
      listener(payload);
    };
    return this.on(event, wrapped);
  }

  off<K extends keyof TEvents>(event: K, listener: EventListener<TEvents[K]>): void {
    const ch = this.channels.get(event) as ListenerChannel<TEvents[K]> | undefined;
    if (!ch) return;
    const idx = ch.listeners.indexOf(listener);
    if (idx === -1) return;
    if (ch.emitDepth > 0) {
      ch.listeners[idx] = null;
      ch.needsCompact = true;
    } else {
      ch.listeners.splice(idx, 1);
    }
  }

  emit<K extends keyof TEvents>(event: K, payload: TEvents[K]): void {
    this.emitCount++;
    const ch = this.channels.get(event) as ListenerChannel<TEvents[K]> | undefined;
    if (!ch || ch.listeners.length === 0) return;

    const list = ch.listeners;
    const count = list.length;
    ch.emitDepth++;
    try {
      for (let i = 0; i < count; i++) {
        const fn = list[i];
        if (fn !== null) {
          fn(payload);
        }
      }
    } finally {
      ch.emitDepth--;
      if (ch.emitDepth === 0 && ch.needsCompact) {
        let write = 0;
        for (let read = 0; read < list.length; read++) {
          const item = list[read];
          if (item !== null) {
            list[write++] = item;
          }
        }
        list.length = write;
        ch.needsCompact = false;
      }
    }
  }

  listenerCount<K extends keyof TEvents>(event?: K): number {
    if (event !== undefined) {
      const ch = this.channels.get(event);
      if (!ch) return 0;
      let count = 0;
      for (let i = 0; i < ch.listeners.length; i++) {
        if (ch.listeners[i] !== null) count++;
      }
      return count;
    }
    let total = 0;
    for (const ch of this.channels.values()) {
      for (let i = 0; i < ch.listeners.length; i++) {
        if (ch.listeners[i] !== null) total++;
      }
    }
    return total;
  }

  getEmitCount(): number {
    return this.emitCount;
  }

  clear(): void {
    this.channels.clear();
  }
}

export type EngineEventBus = EventBus<EngineEventMap>;

export function createEngineEventBus(): EngineEventBus {
  return new EventBus<EngineEventMap>();
}
