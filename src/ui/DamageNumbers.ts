import * as THREE from 'three';

export type FloatingNumberKind =
  | 'damage'
  | 'crit'
  | 'kill'
  | 'heal'
  | 'coin'
  | 'relic'
  | 'player_hit'
  | 'text';

export interface SpawnDamageOptions {
  targetId?: string | number;
  color?: string;
  isCrit?: boolean;
  isKill?: boolean;
  isDot?: boolean;
  yOffset?: number;
}

interface DamageRecord {
  active: boolean;
  targetKey: string;
  amount: number;
  customText: string;
  subLabel: string;
  color: string;
  kind: FloatingNumberKind;
  age: number;
  life: number;
  createdAt: number;
  offsetX: number;
  risePx: number;
  baseSize: number;
  worldPos: THREE.Vector3;
}

const MAX_RECORDS = 96;
const MERGE_WINDOW_SEC = 0.12;
const _proj = new THREE.Vector3();

/**
 * Single transparent full-viewport 2D Canvas projecting 3D world positions to
 * screen with zero DOM churn, rapid DoT merging (0.12s window), and juicy
 * pop-up bounce animations for normal / crit / kill / heal / coin numbers.
 */
export class DamageNumbers {
  private camera: THREE.Camera;
  private worldRoot: THREE.Object3D | null = null;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly pool: DamageRecord[] = [];
  private elapsed = 0;
  private dpr = 1;
  private width = 1;
  private height = 1;
  private cursor = 0;

  constructor(camera: THREE.Camera, container: HTMLElement = document.body) {
    this.camera = camera;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'vfx-damage-numbers';
    this.canvas.setAttribute('aria-hidden', 'true');
    container.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d');

    for (let i = 0; i < MAX_RECORDS; i++) {
      this.pool.push({
        active: false,
        targetKey: '',
        amount: 0,
        customText: '',
        subLabel: '',
        color: '#ffffff',
        kind: 'damage',
        age: 0,
        life: 1,
        createdAt: 0,
        offsetX: 0,
        risePx: 76,
        baseSize: 24,
        worldPos: new THREE.Vector3(),
      });
    }

    this.resize();
    window.addEventListener('resize', this.resize, { passive: true });
  }

  public setCamera(camera: THREE.Camera): void {
    this.camera = camera;
  }

  /**
   * Optional floating-origin root (e.g. `world.vfxWorldRoot`). When set,
   * stored coordinates are treated as local to `root` and offset by
   * `root.position` each frame before projection so numbers stay pinned
   * in 3D world space even while riding at high speed.
   */
  public setWorldRoot(root: THREE.Object3D | null): void {
    this.worldRoot = root;
  }

  private readonly resize = (): void => {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = Math.max(1, window.innerWidth);
    this.height = Math.max(1, window.innerHeight);
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;
  };

  private acquireSlot(): DamageRecord {
    for (let i = 0; i < MAX_RECORDS; i++) {
      const idx = (this.cursor + i) % MAX_RECORDS;
      if (!this.pool[idx].active) {
        this.cursor = (idx + 1) % MAX_RECORDS;
        return this.pool[idx];
      }
    }
    const oldest = this.pool[this.cursor];
    this.cursor = (this.cursor + 1) % MAX_RECORDS;
    return oldest;
  }

  public spawnDamage(
    worldPos: THREE.Vector3,
    amount: number,
    options: SpawnDamageOptions = {}
  ): void {
    if (!Number.isFinite(amount) || amount <= 0) return;
    const targetKey =
      options.targetId !== undefined ? `dmg:${options.targetId}` : '';
    const yOff = options.yOffset ?? 1.85;

    // Auto-merge rapid ticks (DoT / multi-hit) against the same target within 0.12s
    if (targetKey) {
      for (let i = 0; i < MAX_RECORDS; i++) {
        const rec = this.pool[i];
        if (
          rec.active &&
          rec.targetKey === targetKey &&
          this.elapsed - rec.createdAt <= MERGE_WINDOW_SEC
        ) {
          rec.amount += amount;
          rec.age = 0;
          rec.createdAt = this.elapsed;
          rec.worldPos.set(worldPos.x, worldPos.y + yOff, worldPos.z);
          if (options.isKill) {
            rec.kind = 'kill';
            rec.life = 1.28;
            rec.baseSize = 35;
            rec.subLabel = 'KO!';
          } else if (options.isCrit && rec.kind !== 'kill') {
            rec.kind = 'crit';
            rec.life = 1.15;
            rec.baseSize = 33;
            rec.color = '#fde047';
            rec.subLabel = 'CRIT!';
          }
          return;
        }
      }
    }

    const rec = this.acquireSlot();
    const kind: FloatingNumberKind = options.isKill
      ? 'kill'
      : options.isCrit
      ? 'crit'
      : 'damage';

    rec.active = true;
    rec.targetKey = targetKey;
    rec.amount = amount;
    rec.customText = '';
    rec.kind = kind;
    rec.color =
      kind === 'crit'
        ? '#fde047'
        : kind === 'kill'
        ? options.color ?? '#ff7b29'
        : options.color ?? '#ffffff';
    rec.subLabel = kind === 'kill' ? 'KO!' : kind === 'crit' ? 'CRIT!' : '';
    rec.age = 0;
    rec.life = kind === 'kill' ? 1.28 : kind === 'crit' ? 1.15 : 0.96;
    rec.createdAt = this.elapsed;
    rec.offsetX = (Math.random() - 0.5) * 34;
    rec.risePx = kind === 'kill' ? 92 : kind === 'crit' ? 86 : 72;
    rec.baseSize = kind === 'kill' ? 35 : kind === 'crit' ? 32 : options.isDot ? 21 : 25;
    rec.worldPos.set(worldPos.x, worldPos.y + yOff, worldPos.z);
  }

  public spawnHeal(worldPos: THREE.Vector3, amount: number, label = '治疗'): void {
    if (!Number.isFinite(amount) || amount <= 0) return;
    const rec = this.acquireSlot();
    rec.active = true;
    rec.targetKey = '';
    rec.amount = amount;
    rec.customText = '';
    rec.subLabel = label;
    rec.color = '#4ade80';
    rec.kind = 'heal';
    rec.age = 0;
    rec.life = 1.32;
    rec.createdAt = this.elapsed;
    rec.offsetX = (Math.random() - 0.5) * 20;
    rec.risePx = 88;
    rec.baseSize = 29;
    rec.worldPos.set(worldPos.x, worldPos.y + 2.2, worldPos.z);
  }

  public spawnCoin(worldPos: THREE.Vector3, amount: number): void {
    if (!Number.isFinite(amount) || amount <= 0) return;
    const rec = this.acquireSlot();
    rec.active = true;
    rec.targetKey = '';
    rec.amount = amount;
    rec.customText = `+${Math.round(amount)}G`;
    rec.subLabel = '';
    rec.color = '#ffd54a';
    rec.kind = 'coin';
    rec.age = 0;
    rec.life = 1.18;
    rec.createdAt = this.elapsed;
    rec.offsetX = (Math.random() - 0.5) * 44;
    rec.risePx = 94;
    rec.baseSize = 20;
    rec.worldPos.set(worldPos.x, worldPos.y + 2.35, worldPos.z);
  }

  public spawnPlayerHit(worldPos: THREE.Vector3, amount: number): void {
    if (!Number.isFinite(amount) || amount <= 0) return;
    const rec = this.acquireSlot();
    rec.active = true;
    rec.targetKey = '';
    rec.amount = amount;
    rec.customText = '';
    rec.subLabel = 'HIT';
    rec.color = '#ff4d6d';
    rec.kind = 'player_hit';
    rec.age = 0;
    rec.life = 1.05;
    rec.createdAt = this.elapsed;
    rec.offsetX = (Math.random() - 0.5) * 24;
    rec.risePx = 84;
    rec.baseSize = 30;
    rec.worldPos.set(worldPos.x, worldPos.y + 2.15, worldPos.z);
  }

  public spawnText(
    worldPos: THREE.Vector3,
    text: string,
    color = '#67e8f9',
    baseSize = 22
  ): void {
    const rec = this.acquireSlot();
    rec.active = true;
    rec.targetKey = '';
    rec.amount = 0;
    rec.customText = text;
    rec.subLabel = '';
    rec.color = color;
    rec.kind = 'text';
    rec.age = 0;
    rec.life = 1.25;
    rec.createdAt = this.elapsed;
    rec.offsetX = (Math.random() - 0.5) * 18;
    rec.risePx = 76;
    rec.baseSize = baseSize;
    rec.worldPos.set(worldPos.x, worldPos.y + 2.4, worldPos.z);
  }

  public update(dt: number): void {
    const clampedDt = Math.min(dt, 0.1);
    this.elapsed += clampedDt;
    const ctx = this.ctx;
    if (!ctx) return;

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);

    let hasAny = false;
    for (let i = 0; i < MAX_RECORDS; i++) {
      if (this.pool[i].active) {
        hasAny = true;
        break;
      }
    }
    if (!hasAny) return;

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';

    for (let i = 0; i < MAX_RECORDS; i++) {
      const rec = this.pool[i];
      if (!rec.active) continue;

      rec.age += clampedDt;
      if (rec.age >= rec.life) {
        rec.active = false;
        continue;
      }

      _proj.copy(rec.worldPos);
      if (this.worldRoot) {
        _proj.add(this.worldRoot.position);
      }
      _proj.project(this.camera);
      if (_proj.z < -1 || _proj.z > 1) continue;

      const t = rec.age / rec.life;
      const sx = (_proj.x * 0.5 + 0.5) * this.width + rec.offsetX * Math.sin(t * Math.PI);
      const sy = (-_proj.y * 0.5 + 0.5) * this.height - rec.risePx * t - Math.sin(t * Math.PI) * 14;

      // Juicy elastic pop-in bounce
      const popIn = Math.min(1, t / 0.13);
      const overshoot = 1 + Math.sin(popIn * Math.PI) * (rec.kind === 'crit' || rec.kind === 'kill' ? 0.46 : 0.34);
      const settle = 1 - Math.max(0, t - 0.3) * 0.18;
      const scale = Math.max(0.72, popIn * overshoot * settle);
      const alpha = Math.min(1, (1 - t) * 2.9);

      const fontSize = Math.round(rec.baseSize * scale);
      let text = rec.customText;
      if (!text) {
        const prefix = rec.kind === 'heal' ? '+' : '-';
        text = `${prefix}${Math.round(rec.amount)}`;
      }

      ctx.globalAlpha = alpha;
      ctx.font = `900 ${fontSize}px 'Inter', 'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif`;
      ctx.lineWidth = Math.max(3.5, fontSize * 0.18);
      ctx.strokeStyle = 'rgba(4, 7, 14, 0.92)';
      ctx.shadowColor = rec.color;
      ctx.shadowBlur = rec.kind === 'crit' || rec.kind === 'kill' ? 18 : 10;

      if (rec.kind === 'coin') {
        const textWidth = ctx.measureText(text).width;
        const coinR = Math.max(5.5, fontSize * 0.34);
        const gap = Math.max(4, fontSize * 0.22);
        const totalW = coinR * 2 + gap + textWidth;
        const coinCx = sx - totalW * 0.5 + coinR;
        const textCx = coinCx + coinR + gap + textWidth * 0.5;

        ctx.save();
        ctx.beginPath();
        ctx.arc(coinCx, sy, coinR, 0, Math.PI * 2);
        ctx.fillStyle = '#ffd54a';
        ctx.fill();
        ctx.lineWidth = Math.max(2, coinR * 0.32);
        ctx.strokeStyle = 'rgba(4, 7, 14, 0.92)';
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(coinCx, sy, coinR * 0.62, 0, Math.PI * 2);
        ctx.strokeStyle = '#d97706';
        ctx.lineWidth = Math.max(1.2, coinR * 0.18);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(coinCx - coinR * 0.26, sy - coinR * 0.26, Math.max(1.2, coinR * 0.2), 0, Math.PI * 2);
        ctx.fillStyle = '#fff9db';
        ctx.fill();
        ctx.restore();

        ctx.strokeText(text, textCx, sy);
        ctx.fillStyle = rec.color;
        ctx.fillText(text, textCx, sy);
        ctx.shadowBlur = 0;
      } else {
        ctx.strokeText(text, sx, sy);
        ctx.fillStyle = rec.color;
        ctx.fillText(text, sx, sy);
        ctx.shadowBlur = 0;
      }

      if (rec.subLabel && t < 0.72) {
        const subSize = Math.max(10, Math.round(fontSize * 0.34));
        ctx.globalAlpha = alpha * 0.9;
        ctx.font = `800 ${subSize}px 'Inter', 'PingFang SC', 'Microsoft YaHei', sans-serif`;
        ctx.lineWidth = Math.max(2.5, subSize * 0.22);
        ctx.strokeStyle = 'rgba(4, 7, 14, 0.9)';
        ctx.strokeText(rec.subLabel, sx, sy - fontSize * 0.66);
        ctx.fillStyle = rec.kind === 'heal' ? '#dcfce7' : rec.kind === 'crit' ? '#fef08a' : '#ffe4e6';
        ctx.fillText(rec.subLabel, sx, sy - fontSize * 0.66);
      }
    }

    ctx.globalAlpha = 1;
  }

  public clear(): void {
    for (let i = 0; i < MAX_RECORDS; i++) {
      this.pool[i].active = false;
    }
    if (this.ctx) {
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    }
  }

  public dispose(): void {
    window.removeEventListener('resize', this.resize);
    this.clear();
    this.canvas.remove();
  }
}
