export interface FixedStepContext {
  dt: number;
  nowUtcSec: number;
  timeSec: number;
  solo: boolean;
  nearbyRealCount: number;
}

export interface RenderFrameContext {
  dt: number;
  rawDt: number;
  nowPerfMs: number;
  nowUtcMs: number;
  timeSec: number;
  alpha: number;
  solo: boolean;
}

export interface EngineSystem {
  readonly name: string;
  readonly order: number;
  enabled?: boolean;
  fixedUpdate?(step: FixedStepContext): void;
  renderUpdate?(frame: RenderFrameContext): void;
  dispose?(): void;
}

export interface SystemDescriptor {
  readonly name: string;
  readonly order: number;
  readonly enabled: boolean;
  readonly hasFixed: boolean;
  readonly hasRender: boolean;
  readonly hasDispose: boolean;
}

interface RegisteredSystem {
  readonly system: EngineSystem;
  readonly seq: number;
}

/**
 * Deterministic subsystem lifecycle manager.
 *
 * Maintains pre-sorted dense execution lists for `fixedUpdate` (60 Hz) and
 * `renderUpdate` (rAF) so every frame runs with zero allocations, explicit
 * execution ordering, and reverse-order LIFO disposal.
 */
export class SystemRegistry {
  private readonly entries: RegisteredSystem[] = [];
  private readonly byName = new Map<string, RegisteredSystem>();
  private fixedQueue: EngineSystem[] = [];
  private renderQueue: EngineSystem[] = [];
  private nextSeq = 0;

  register(system: EngineSystem): () => void {
    if (this.byName.has(system.name)) {
      throw new Error(`EngineSystem "${system.name}" is already registered`);
    }
    if (system.enabled === undefined) {
      system.enabled = true;
    }
    const entry: RegisteredSystem = { system, seq: this.nextSeq++ };
    this.entries.push(entry);
    this.byName.set(system.name, entry);
    this.rebuildQueues();

    let active = true;
    return () => {
      if (!active) return;
      active = false;
      this.unregister(system.name);
    };
  }

  unregister(name: string): boolean {
    const entry = this.byName.get(name);
    if (!entry) return false;
    this.byName.delete(name);
    const idx = this.entries.indexOf(entry);
    if (idx !== -1) {
      this.entries.splice(idx, 1);
    }
    this.rebuildQueues();
    return true;
  }

  get(name: string): EngineSystem | undefined {
    return this.byName.get(name)?.system;
  }

  setEnabled(name: string, enabled: boolean): boolean {
    const entry = this.byName.get(name);
    if (!entry) return false;
    entry.system.enabled = enabled;
    return true;
  }

  runFixedUpdate(step: FixedStepContext): void {
    const queue = this.fixedQueue;
    for (let i = 0; i < queue.length; i++) {
      const sys = queue[i];
      if (sys.enabled !== false && sys.fixedUpdate) {
        sys.fixedUpdate(step);
      }
    }
  }

  runRenderUpdate(frame: RenderFrameContext): void {
    const queue = this.renderQueue;
    for (let i = 0; i < queue.length; i++) {
      const sys = queue[i];
      if (sys.enabled !== false && sys.renderUpdate) {
        sys.renderUpdate(frame);
      }
    }
  }

  disposeAll(): void {
    // LIFO teardown: reverse registration order
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const sys = this.entries[i].system;
      if (sys.dispose) {
        try {
          sys.dispose();
        } catch {
          // Isolate subsystem teardown errors so remaining systems still dispose cleanly
        }
      }
    }
    this.entries.length = 0;
    this.byName.clear();
    this.fixedQueue.length = 0;
    this.renderQueue.length = 0;
  }

  getSnapshot(): readonly SystemDescriptor[] {
    return this.entries.map(({ system }) => ({
      name: system.name,
      order: system.order,
      enabled: system.enabled !== false,
      hasFixed: typeof system.fixedUpdate === 'function',
      hasRender: typeof system.renderUpdate === 'function',
      hasDispose: typeof system.dispose === 'function',
    }));
  }

  private rebuildQueues(): void {
    this.entries.sort((a, b) => a.system.order - b.system.order || a.seq - b.seq);
    this.fixedQueue = [];
    this.renderQueue = [];
    for (let i = 0; i < this.entries.length; i++) {
      const sys = this.entries[i].system;
      if (sys.fixedUpdate) this.fixedQueue.push(sys);
      if (sys.renderUpdate) this.renderQueue.push(sys);
    }
  }
}
