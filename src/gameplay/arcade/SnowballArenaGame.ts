import {
  type ArcadeGameId,
  type ArcadeGameSession,
  type ArcadeHudSnapshot,
  type ArcadeMatchResult,
  type ArcadeRoomSpec,
  type ArcadeSessionCallbacks,
} from './arcadeTypes';

type Team = 'blue' | 'red';

type ObstacleKind = 'cabin' | 'pine' | 'snowman' | 'fortWall' | 'icePillar' | 'boulder';

interface Obstacle {
  id: number;
  kind: ObstacleKind;
  x: number;
  y: number;
  w: number;
  h: number;
  radius: number;
  isCircle: boolean;
  destructible: boolean;
  hp: number;
  maxHp: number;
  broken: boolean;
  rebuildTimer: number;
  tint: string;
}

interface Fighter {
  id: string;
  name: string;
  team: Team;
  isPlayer: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  aimAngle: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  respawnTimer: number;
  spawnShieldTimer: number;
  dashTimer: number;
  dashCooldown: number;
  dashDirX: number;
  dashDirY: number;
  charging: boolean;
  chargeTime: number;
  fireCooldown: number;
  hitFlashTimer: number;
  outOfCombatTimer: number;
  tripleTimer: number;
  kills: number;
  deaths: number;
  streak: number;
  walkPhase: number;
  // AI fields
  aiStrafeDir: number;
  aiStrafeTimer: number;
  aiDesiredCharge: number;
  aiWanderX: number;
  aiWanderY: number;
  aiDecisionTimer: number;
}

interface Snowball {
  id: number;
  ownerId: string;
  ownerName: string;
  team: Team;
  x: number;
  y: number;
  vx: number;
  vy: number;
  z: number;
  vz: number;
  radius: number;
  damage: number;
  knockback: number;
  mega: boolean;
  golden: boolean;
  life: number;
  maxLife: number;
  trail: Array<{ x: number; y: number; z: number }>;
}

interface Particle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  radius: number;
  color: string;
  alpha: number;
  life: number;
  maxLife: number;
  gravity: number;
  kind: 'snow' | 'spark' | 'chunk' | 'ring';
}

interface SplatDecal {
  x: number;
  y: number;
  radius: number;
  color: string;
  alpha: number;
  life: number;
  maxLife: number;
}

interface FloatingPopup {
  x: number;
  y: number;
  vy: number;
  text: string;
  color: string;
  scale: number;
  life: number;
  maxLife: number;
}

interface Powerup {
  id: number;
  x: number;
  y: number;
  active: boolean;
  respawnTimer: number;
  bobPhase: number;
}

interface Snowflake {
  x: number;
  y: number;
  r: number;
  speedY: number;
  driftX: number;
  phase: number;
  alpha: number;
}

const WORLD_W = 1200;
const WORLD_H = 740;
const TARGET_SCORE = 15;
const MATCH_DURATION_SEC = 90;
const MAX_CHARGE_SEC = 0.85;
const RESPAWN_SEC = 2.5;
const DASH_DURATION = 0.22;
const DASH_COOLDOWN = 2.2;
const DASH_SPEED = 690;

const BLUE_BOT_NAMES = ['FrostByte', 'Polaris', 'Glacier', 'Mochi', 'Skadi', 'Icicle'];
const RED_BOT_NAMES = ['YetiKing', 'Blizzard', 'Avalanche', 'SnowFox', 'Crimson', 'Nord'];

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function hypot2(dx: number, dy: number): number {
  return Math.hypot(dx, dy);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export class SnowballArenaGame implements ArcadeGameSession {
  public readonly gameId: ArcadeGameId = 'snowball';
  public readonly room: ArcadeRoomSpec;

  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly playerName: string;
  private readonly callbacks: ArcadeSessionCallbacks;

  private viewW = 960;
  private viewH = 580;
  private dpr = 1;
  private camX = WORLD_W * 0.5;
  private camY = WORLD_H * 0.5;
  private camZoom = 0.8;
  private shakeTime = 0;
  private shakeStrength = 0;

  private running = false;
  private destroyed = false;
  private rafId: number | null = null;
  private lastTimestamp = 0;
  private elapsedSec = 0;
  private hudEmitAccum = 0;

  private blueScore = 0;
  private redScore = 0;
  private timeRemainingSec = MATCH_DURATION_SEC;
  private matchOver = false;
  private matchResult: ArcadeMatchResult | undefined;

  private fighters: Fighter[] = [];
  private player!: Fighter;
  private obstacles: Obstacle[] = [];
  private snowballs: Snowball[] = [];
  private particles: Particle[] = [];
  private decals: SplatDecal[] = [];
  private popups: FloatingPopup[] = [];
  private powerups: Powerup[] = [];
  private snowflakes: Snowflake[] = [];
  private killFeed: string[] = [];

  // Room-specific mechanics
  private blizzardCooldown = 12;
  private blizzardActiveTimer = 0;
  private blizzardWindX = 0;
  private blizzardWindY = 0;
  private windDirSign = 1;

  // Input state
  private keys = new Set<string>();
  private mouseCanvasX = 480;
  private mouseCanvasY = 290;
  private hasMouseMoved = false;
  private mouseDown = false;
  private touchMoveX = 0;
  private touchMoveY = 0;
  private touchAimX = 0;
  private touchAimY = 0;
  private touchFireHeld = false;

  private nextProjectileId = 1;
  private listenersAttached = false;
  private groundPatternCanvas: HTMLCanvasElement | null = null;

  // Bound event listeners
  private readonly onKeyDown: (e: KeyboardEvent) => void;
  private readonly onKeyUp: (e: KeyboardEvent) => void;
  private readonly onMouseMove: (e: MouseEvent) => void;
  private readonly onMouseDown: (e: MouseEvent) => void;
  private readonly onMouseUp: (e: MouseEvent) => void;
  private readonly onContextMenu: (e: MouseEvent) => void;
  private readonly onWindowBlur: () => void;

  constructor(
    canvas: HTMLCanvasElement,
    room: ArcadeRoomSpec,
    playerName: string,
    callbacks: ArcadeSessionCallbacks = {},
  ) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('SnowballArenaGame: failed to acquire 2D canvas context');
    }
    this.ctx = ctx;
    this.room = room;
    this.playerName = (playerName || 'Rider').trim().slice(0, 14) || 'Rider';
    this.callbacks = callbacks;

    this.onKeyDown = (e: KeyboardEvent) => this.handleKeyDown(e);
    this.onKeyUp = (e: KeyboardEvent) => this.handleKeyUp(e);
    this.onMouseMove = (e: MouseEvent) => this.handleMouseMove(e);
    this.onMouseDown = (e: MouseEvent) => this.handleMouseDown(e);
    this.onMouseUp = (e: MouseEvent) => this.handleMouseUp(e);
    this.onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };
    this.onWindowBlur = () => {
      this.keys.clear();
      this.mouseDown = false;
      this.touchFireHeld = false;
    };

    this.buildGroundTexture();
    this.initSnowflakes();
    this.resize(
      canvas.clientWidth || canvas.width || 960,
      canvas.clientHeight || canvas.height || 580,
    );
    this.resetMatchState();
  }

  public start(): void {
    if (this.destroyed) return;
    this.attachListeners();
    if (this.running) return;
    this.running = true;
    this.lastTimestamp = performance.now();
    this.emitHudSnapshot(true);
    this.rafId = requestAnimationFrame(this.tick);
  }

  public restart(): void {
    if (this.destroyed) return;
    this.resetMatchState();
    this.emitHudSnapshot(true);
    if (!this.running) {
      this.start();
    }
  }

  public resize(width: number, height: number): void {
    const safeW = Math.max(1, Math.floor(width));
    const safeH = Math.max(1, Math.floor(height));
    this.viewW = safeW;
    this.viewH = safeH;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.floor(safeW * this.dpr));
    this.canvas.height = Math.max(1, Math.floor(safeH * this.dpr));

    const fitScale = Math.min(safeW / WORLD_W, safeH / WORLD_H);
    if (safeW < 640) {
      // Mobile: slightly closer zoom with smooth camera follow so fighters stay crisp & readable
      this.camZoom = clamp(Math.max(fitScale * 1.35, 0.56), 0.52, 0.95);
    } else {
      this.camZoom = clamp(fitScale * 1.02, 0.52, 1.25);
    }

    if (!this.hasMouseMoved) {
      this.mouseCanvasX = safeW * 0.68;
      this.mouseCanvasY = safeH * 0.5;
    }
  }

  public destroy(): void {
    this.destroyed = true;
    this.running = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.detachListeners();
    this.keys.clear();
  }

  public getHudSnapshot(): ArcadeHudSnapshot {
    const chargeRatio = this.player?.charging
      ? clamp(this.player.chargeTime / MAX_CHARGE_SEC, 0, 1)
      : 0;

    let statusHintZh = 'WASD 移动 · 按住左键蓄力雪球 · 空格/右键雪地翻滚';
    let statusHintEn = 'WASD Move · Hold Click Charge Snowball · Space/R-Click Dash';

    if (this.matchOver && this.matchResult) {
      statusHintZh = this.matchResult.won ? '胜利！雪球大师诞生！' : '惜败！再来一局雪地复仇！';
      statusHintEn = this.matchResult.won ? 'Victory! Snowball Champion!' : 'Defeat! Ready for a rematch?';
    } else if (!this.player.alive) {
      const sec = Math.max(0.1, this.player.respawnTimer).toFixed(1);
      statusHintZh = `被冻住啦！${sec}s 后重返雪场...`;
      statusHintEn = `Frozen out! Respawning in ${sec}s...`;
    } else if (this.player.tripleTimer > 0) {
      statusHintZh = `金色三连雪球狂热！剩余 ${this.player.tripleTimer.toFixed(1)}s`;
      statusHintEn = `Golden Triple-Snowball Frenzy! ${this.player.tripleTimer.toFixed(1)}s`;
    } else if (this.room.id === 'snow-2' && this.blizzardActiveTimer > 0) {
      statusHintZh = '暴风雪来袭！强风会吹偏雪球弹道！';
      statusHintEn = 'Blizzard Gust! Crosswinds curve snowball arcs!';
    } else if (this.room.id === 'snow-3') {
      statusHintZh = '极光冰湖低摩擦漂移 · 抢夺金色雪星三连发！';
      statusHintEn = 'Low-friction Aurora Ice · Grab Golden Stars for Triple Volley!';
    }

    const weaponLabel = this.player.tripleTimer > 0
      ? 'TRIPLE SNOW'
      : chargeRatio >= 0.8
        ? 'MEGA SNOWBALL'
        : 'SNOWBALL';

    const dashReady = this.player.dashCooldown <= 0.05;
    const ammoLabel = dashReady
      ? 'DASH READY'
      : `DASH ${this.player.dashCooldown.toFixed(1)}s`;

    return {
      playerScore: this.blueScore,
      enemyScore: this.redScore,
      targetScore: TARGET_SCORE,
      timeRemainingSec: Math.max(0, Math.ceil(this.timeRemainingSec)),
      hp: Math.max(0, Math.round(this.player.hp)),
      maxHp: this.player.maxHp,
      kills: this.player.kills,
      deaths: this.player.deaths,
      streak: this.player.streak,
      weaponLabel,
      ammoLabel,
      chargeRatio,
      statusHintZh,
      statusHintEn,
      killFeed: [...this.killFeed],
      matchOver: this.matchOver,
      result: this.matchResult,
    };
  }

  public setTouchMove(dx: number, dy: number): void {
    const len = hypot2(dx, dy);
    if (len > 1) {
      this.touchMoveX = dx / len;
      this.touchMoveY = dy / len;
    } else {
      this.touchMoveX = dx;
      this.touchMoveY = dy;
    }
  }

  public setTouchAim(dx: number, dy: number): void {
    const len = hypot2(dx, dy);
    if (len > 0.08) {
      this.touchAimX = dx / len;
      this.touchAimY = dy / len;
    } else {
      this.touchAimX = 0;
      this.touchAimY = 0;
    }
  }

  public triggerPrimaryAction(active: boolean): void {
    const prev = this.touchFireHeld;
    this.touchFireHeld = active;
    if (this.matchOver || !this.player?.alive) return;
    if (active && !prev) {
      this.beginCharge(this.player);
    } else if (!active && prev) {
      this.releaseThrow(this.player);
    }
  }

  public triggerSecondaryAction(): void {
    if (this.matchOver || !this.player?.alive) return;
    this.tryDash(this.player);
  }

  // ---- Lifecycle & Events ----

  private attachListeners(): void {
    if (this.listenersAttached) return;
    this.listenersAttached = true;
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('blur', this.onWindowBlur);
    this.canvas.addEventListener('mousedown', this.onMouseDown);
    this.canvas.addEventListener('contextmenu', this.onContextMenu);
  }

  private detachListeners(): void {
    if (!this.listenersAttached) return;
    this.listenersAttached = false;
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('blur', this.onWindowBlur);
    this.canvas.removeEventListener('mousedown', this.onMouseDown);
    this.canvas.removeEventListener('contextmenu', this.onContextMenu);
  }

  private handleKeyDown(e: KeyboardEvent): void {
    const code = e.code;
    if (
      code === 'KeyW' ||
      code === 'KeyA' ||
      code === 'KeyS' ||
      code === 'KeyD' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'Space'
    ) {
      e.preventDefault();
    }
    this.keys.add(code);

    if (this.matchOver) {
      if (code === 'KeyR') {
        this.restart();
      }
      return;
    }

    if ((code === 'Space' || code === 'ShiftLeft' || code === 'ShiftRight') && this.player.alive) {
      this.tryDash(this.player);
    }
    if ((code === 'KeyJ' || code === 'Enter') && this.player.alive && !this.player.charging) {
      this.beginCharge(this.player);
    }
  }

  private handleKeyUp(e: KeyboardEvent): void {
    const code = e.code;
    this.keys.delete(code);
    if ((code === 'KeyJ' || code === 'Enter') && this.player.charging && !this.mouseDown && !this.touchFireHeld) {
      this.releaseThrow(this.player);
    }
  }

  private handleMouseMove(e: MouseEvent): void {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    this.mouseCanvasX = ((e.clientX - rect.left) / rect.width) * this.viewW;
    this.mouseCanvasY = ((e.clientY - rect.top) / rect.height) * this.viewH;
    this.hasMouseMoved = true;
  }

  private handleMouseDown(e: MouseEvent): void {
    this.handleMouseMove(e);
    if (this.matchOver || !this.player.alive) return;
    if (e.button === 0) {
      e.preventDefault();
      this.mouseDown = true;
      this.beginCharge(this.player);
    } else if (e.button === 2) {
      e.preventDefault();
      this.tryDash(this.player);
    }
  }

  private handleMouseUp(e: MouseEvent): void {
    if (e.button === 0 && this.mouseDown) {
      this.mouseDown = false;
      if (this.player.alive && this.player.charging) {
        this.releaseThrow(this.player);
      }
    }
  }

  // ---- Setup & Map Builders ----

  private buildGroundTexture(): void {
    const tile = document.createElement('canvas');
    tile.width = 160;
    tile.height = 160;
    const tctx = tile.getContext('2d');
    if (!tctx) return;

    if (this.room.id === 'snow-3') {
      // Aurora icy rink texture
      tctx.fillStyle = '#0f273c';
      tctx.fillRect(0, 0, 160, 160);
      tctx.strokeStyle = 'rgba(130, 236, 255, 0.08)';
      tctx.lineWidth = 1;
      for (let i = 0; i < 12; i++) {
        const sx = (i * 37) % 160;
        const sy = (i * 53) % 160;
        tctx.beginPath();
        tctx.moveTo(sx, sy);
        tctx.quadraticCurveTo(sx + 22, sy - 10, sx + 48, sy + 14);
        tctx.stroke();
      }
      tctx.fillStyle = 'rgba(190, 250, 255, 0.06)';
      for (let i = 0; i < 24; i++) {
        tctx.beginPath();
        tctx.arc((i * 41) % 160, (i * 67) % 160, 1.5 + (i % 3), 0, Math.PI * 2);
        tctx.fill();
      }
    } else if (this.room.id === 'snow-2') {
      // Blizzard fort packed snow & stone flagstones
      tctx.fillStyle = '#c8daea';
      tctx.fillRect(0, 0, 160, 160);
      tctx.strokeStyle = 'rgba(130, 160, 192, 0.22)';
      tctx.lineWidth = 1.2;
      tctx.strokeRect(0, 0, 80, 80);
      tctx.strokeRect(80, 80, 80, 80);
      tctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
      for (let i = 0; i < 32; i++) {
        tctx.beginPath();
        tctx.arc((i * 29) % 160, (i * 59) % 160, 2 + (i % 4), 0, Math.PI * 2);
        tctx.fill();
      }
    } else {
      // Frost village fluffy snow
      tctx.fillStyle = '#d9ecf7';
      tctx.fillRect(0, 0, 160, 160);
      tctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
      for (let i = 0; i < 38; i++) {
        tctx.beginPath();
        tctx.arc((i * 31) % 160, (i * 47) % 160, 2 + (i % 5), 0, Math.PI * 2);
        tctx.fill();
      }
      tctx.fillStyle = 'rgba(150, 194, 224, 0.22)';
      for (let i = 0; i < 18; i++) {
        tctx.beginPath();
        tctx.ellipse((i * 43) % 160, (i * 71) % 160, 9, 4, 0.2, 0, Math.PI * 2);
        tctx.fill();
      }
    }
    this.groundPatternCanvas = tile;
  }

  private initSnowflakes(): void {
    this.snowflakes = [];
    const count = this.room.id === 'snow-2' ? 95 : 64;
    for (let i = 0; i < count; i++) {
      this.snowflakes.push({
        x: Math.random() * WORLD_W,
        y: Math.random() * WORLD_H,
        r: 1.4 + Math.random() * 2.6,
        speedY: 26 + Math.random() * 44,
        driftX: (Math.random() - 0.5) * 28,
        phase: Math.random() * Math.PI * 2,
        alpha: 0.35 + Math.random() * 0.55,
      });
    }
  }

  private resetMatchState(): void {
    this.blueScore = 0;
    this.redScore = 0;
    this.timeRemainingSec = MATCH_DURATION_SEC;
    this.matchOver = false;
    this.matchResult = undefined;
    this.elapsedSec = 0;
    this.hudEmitAccum = 0;
    this.shakeTime = 0;
    this.shakeStrength = 0;
    this.snowballs = [];
    this.particles = [];
    this.decals = [];
    this.popups = [];
    this.killFeed = [];
    this.powerups = [];
    this.blizzardCooldown = 10;
    this.blizzardActiveTimer = 0;
    this.blizzardWindX = 0;
    this.blizzardWindY = 0;

    this.buildArenaLayout();
    this.spawnTeams();
    this.camX = this.player.x;
    this.camY = this.player.y;
  }

  private buildArenaLayout(): void {
    this.obstacles = [];
    let oid = 1;
    const addRect = (
      kind: ObstacleKind,
      x: number,
      y: number,
      w: number,
      h: number,
      destructible = false,
      hp = 90,
      tint = '#ffffff',
    ) => {
      this.obstacles.push({
        id: oid++,
        kind,
        x,
        y,
        w,
        h,
        radius: Math.max(w, h) * 0.5,
        isCircle: false,
        destructible,
        hp,
        maxHp: hp,
        broken: false,
        rebuildTimer: 0,
        tint,
      });
    };
    const addCircle = (kind: ObstacleKind, x: number, y: number, radius: number, tint = '#ffffff') => {
      this.obstacles.push({
        id: oid++,
        kind,
        x,
        y,
        w: radius * 2,
        h: radius * 2,
        radius,
        isCircle: true,
        destructible: false,
        hp: 999,
        maxHp: 999,
        broken: false,
        rebuildTimer: 0,
        tint,
      });
    };

    if (this.room.id === 'snow-2') {
      // Blizzard Fort: solid stone bastions + destructible snow-brick fort walls!
      addRect('cabin', 310, 150, 92, 66, false, 999, '#6c849f');
      addRect('cabin', 310, 524, 92, 66, false, 999, '#6c849f');
      addRect('cabin', 798, 150, 92, 66, false, 999, '#6c849f');
      addRect('cabin', 798, 524, 92, 66, false, 999, '#6c849f');

      // Central destructible fort walls (frontline & mid)
      const wallCoords: Array<[number, number, number, number]> = [
        [470, 210, 34, 92],
        [470, 438, 34, 92],
        [696, 210, 34, 92],
        [696, 438, 34, 92],
        [564, 148, 72, 34],
        [564, 340, 72, 60],
        [564, 558, 72, 34],
      ];
      for (const [wx, wy, ww, wh] of wallCoords) {
        addRect('fortWall', wx, wy, ww, wh, true, 85, '#e8f5ff');
      }

      addCircle('pine', 200, 100, 26, '#215f5b');
      addCircle('pine', 200, 640, 26, '#215f5b');
      addCircle('pine', 1000, 100, 26, '#215f5b');
      addCircle('pine', 1000, 640, 26, '#215f5b');
    } else if (this.room.id === 'snow-3') {
      // Aurora Summit: ice rink with glowing crystal pillars & 3 golden triple-snowball powerups
      addCircle('icePillar', 360, 215, 32, '#5ae8ff');
      addCircle('icePillar', 360, 525, 32, '#5ae8ff');
      addCircle('icePillar', 840, 215, 32, '#5ae8ff');
      addCircle('icePillar', 840, 525, 32, '#5ae8ff');
      addCircle('icePillar', 600, 145, 28, '#80ffdb');
      addCircle('icePillar', 600, 595, 28, '#80ffdb');
      addCircle('boulder', 240, 370, 24, '#3c6f91');
      addCircle('boulder', 960, 370, 24, '#3c6f91');

      this.powerups = [
        { id: 1, x: 600, y: 370, active: true, respawnTimer: 0, bobPhase: 0 },
        { id: 2, x: 485, y: 170, active: true, respawnTimer: 0, bobPhase: 2.1 },
        { id: 3, x: 715, y: 570, active: true, respawnTimer: 0, bobPhase: 4.2 },
      ];
    } else {
      // snow-1: Frost Village — timber snow-capped cabins, pine trees, festive snowmen
      addRect('cabin', 290, 130, 108, 74, false, 999, '#8b5a3c');
      addRect('cabin', 802, 536, 108, 74, false, 999, '#8b5a3c');
      addRect('cabin', 290, 536, 108, 74, false, 999, '#7c4f35');
      addRect('cabin', 802, 130, 108, 74, false, 999, '#7c4f35');

      // Festive snowmen flanking the central frozen pond
      addCircle('snowman', 495, 270, 24, '#f8fdff');
      addCircle('snowman', 705, 470, 24, '#f8fdff');
      addCircle('snowman', 495, 470, 24, '#f8fdff');
      addCircle('snowman', 705, 270, 24, '#f8fdff');

      // Snowy pine trees
      addCircle('pine', 600, 128, 28, '#1e6450');
      addCircle('pine', 600, 612, 28, '#1e6450');
      addCircle('pine', 190, 250, 24, '#1e6450');
      addCircle('pine', 1010, 490, 24, '#1e6450');
    }
  }

  private spawnTeams(): void {
    this.fighters = [];
    const teamSize = Math.max(3, Math.floor(this.room.maxPlayers / 2));

    for (let i = 0; i < teamSize; i++) {
      const isPlayer = i === 0;
      const spawn = this.getSpawnPoint('blue', i, teamSize);
      const fighter = this.createFighter(
        isPlayer ? 'player' : `blue-${i}`,
        isPlayer ? this.playerName : BLUE_BOT_NAMES[(i - 1) % BLUE_BOT_NAMES.length],
        'blue',
        isPlayer,
        spawn.x,
        spawn.y,
      );
      this.fighters.push(fighter);
      if (isPlayer) {
        this.player = fighter;
      }
    }

    for (let i = 0; i < teamSize; i++) {
      const spawn = this.getSpawnPoint('red', i, teamSize);
      const fighter = this.createFighter(
        `red-${i}`,
        RED_BOT_NAMES[i % RED_BOT_NAMES.length],
        'red',
        false,
        spawn.x,
        spawn.y,
      );
      this.fighters.push(fighter);
    }
  }

  private getSpawnPoint(team: Team, index: number, total: number): { x: number; y: number } {
    const baseX = team === 'blue' ? 96 : WORLD_W - 96;
    const marginY = 110;
    const span = WORLD_H - marginY * 2;
    const frac = total <= 1 ? 0.5 : index / (total - 1);
    const offsetX = (index % 2 === 0 ? 0 : team === 'blue' ? 38 : -38);
    return {
      x: baseX + offsetX,
      y: marginY + span * frac,
    };
  }

  private createFighter(
    id: string,
    name: string,
    team: Team,
    isPlayer: boolean,
    x: number,
    y: number,
  ): Fighter {
    return {
      id,
      name,
      team,
      isPlayer,
      x,
      y,
      vx: 0,
      vy: 0,
      radius: 17,
      aimAngle: team === 'blue' ? 0 : Math.PI,
      hp: 100,
      maxHp: 100,
      alive: true,
      respawnTimer: 0,
      spawnShieldTimer: 1.4,
      dashTimer: 0,
      dashCooldown: 0,
      dashDirX: team === 'blue' ? 1 : -1,
      dashDirY: 0,
      charging: false,
      chargeTime: 0,
      fireCooldown: 0,
      hitFlashTimer: 0,
      outOfCombatTimer: 0,
      tripleTimer: 0,
      kills: 0,
      deaths: 0,
      streak: 0,
      walkPhase: Math.random() * Math.PI * 2,
      aiStrafeDir: Math.random() < 0.5 ? -1 : 1,
      aiStrafeTimer: 1 + Math.random() * 1.6,
      aiDesiredCharge: 0.25 + Math.random() * 0.55,
      aiWanderX: WORLD_W * 0.5,
      aiWanderY: WORLD_H * 0.5,
      aiDecisionTimer: 0.2 + Math.random() * 0.4,
    };
  }

  // ---- Main Loop ----

  private readonly tick = (now: number): void => {
    if (!this.running || this.destroyed) return;
    const rawDt = (now - this.lastTimestamp) / 1000;
    this.lastTimestamp = now;
    const dt = clamp(Number.isFinite(rawDt) ? rawDt : 0.016, 0.001, 0.05);

    this.update(dt);
    this.render();

    this.rafId = requestAnimationFrame(this.tick);
  };

  private update(dt: number): void {
    this.elapsedSec += dt;

    if (this.shakeTime > 0) {
      this.shakeTime = Math.max(0, this.shakeTime - dt);
    }

    this.updateSnowflakes(dt);
    this.updateParticles(dt);
    this.updateDecals(dt);
    this.updatePopups(dt);

    if (!this.matchOver) {
      this.timeRemainingSec = Math.max(0, this.timeRemainingSec - dt);
      if (this.timeRemainingSec <= 0) {
        this.finishMatch();
      }
    }

    // Room 2: periodic blizzard gusts & destructible wall rebuild
    if (this.room.id === 'snow-2' && !this.matchOver) {
      this.updateBlizzard(dt);
      for (const obs of this.obstacles) {
        if (obs.destructible && obs.broken) {
          obs.rebuildTimer -= dt;
          if (obs.rebuildTimer <= 0) {
            obs.broken = false;
            obs.hp = obs.maxHp;
            this.spawnSnowBurst(obs.x + obs.w * 0.5, obs.y + obs.h * 0.5, 14, '#e6f7ff', 140);
          }
        }
      }
    }

    // Room 3: golden triple-snowball powerups
    if (this.room.id === 'snow-3' && !this.matchOver) {
      this.updatePowerups(dt);
    }

    // Update fighters
    for (let i = 0; i < this.fighters.length; i++) {
      const f = this.fighters[i];
      this.updateFighter(f, i, dt);
    }

    // Soft fighter-vs-fighter separation
    for (let i = 0; i < this.fighters.length; i++) {
      const a = this.fighters[i];
      if (!a.alive) continue;
      for (let j = i + 1; j < this.fighters.length; j++) {
        const b = this.fighters[j];
        if (!b.alive) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = hypot2(dx, dy);
        const minDist = a.radius + b.radius + 2;
        if (dist > 0.001 && dist < minDist) {
          const push = (minDist - dist) * 0.5;
          const nx = dx / dist;
          const ny = dy / dist;
          a.x -= nx * push;
          a.y -= ny * push;
          b.x += nx * push;
          b.y += ny * push;
        }
      }
    }

    this.updateSnowballs(dt);
    this.updateCamera(dt);

    this.hudEmitAccum += dt;
    if (this.hudEmitAccum >= 0.085) {
      this.hudEmitAccum = 0;
      this.emitHudSnapshot(false);
    }
  }

  private updateBlizzard(dt: number): void {
    if (this.blizzardActiveTimer > 0) {
      this.blizzardActiveTimer -= dt;
      const targetWindX = 185 * this.windDirSign;
      const targetWindY = 38 * Math.sin(this.elapsedSec * 1.8);
      this.blizzardWindX = lerp(this.blizzardWindX, targetWindX, dt * 3.5);
      this.blizzardWindY = lerp(this.blizzardWindY, targetWindY, dt * 3.5);
      if (this.blizzardActiveTimer <= 0) {
        this.blizzardCooldown = 12 + Math.random() * 5;
        this.windDirSign *= -1;
      }
    } else {
      this.blizzardWindX = lerp(this.blizzardWindX, 0, dt * 2.8);
      this.blizzardWindY = lerp(this.blizzardWindY, 0, dt * 2.8);
      this.blizzardCooldown -= dt;
      if (this.blizzardCooldown <= 0) {
        this.blizzardActiveTimer = 5.5;
        this.addPopup(WORLD_W * 0.5, 110, 'BLIZZARD GUST!', '#8ee8ff', 1.3);
      }
    }
  }

  private updatePowerups(dt: number): void {
    for (const p of this.powerups) {
      p.bobPhase += dt * 3.2;
      if (!p.active) {
        p.respawnTimer -= dt;
        if (p.respawnTimer <= 0) {
          p.active = true;
          this.spawnSnowBurst(p.x, p.y, 12, '#ffe066', 120);
        }
        continue;
      }
      for (const f of this.fighters) {
        if (!f.alive) continue;
        if (hypot2(f.x - p.x, f.y - p.y) < f.radius + 20) {
          p.active = false;
          p.respawnTimer = 11.5;
          f.tripleTimer = 8.5;
          f.hp = Math.min(f.maxHp, f.hp + 25);
          this.spawnSnowBurst(p.x, p.y, 18, '#ffd95e', 180);
          this.addPopup(f.x, f.y - 26, 'TRIPLE SNOW!', '#ffe066', 1.15);
          if (f.isPlayer) {
            this.emitHudSnapshot(true);
          }
          break;
        }
      }
    }
  }

  private updateFighter(f: Fighter, index: number, dt: number): void {
    if (f.hitFlashTimer > 0) f.hitFlashTimer = Math.max(0, f.hitFlashTimer - dt);
    if (f.fireCooldown > 0) f.fireCooldown = Math.max(0, f.fireCooldown - dt);
    if (f.dashCooldown > 0) f.dashCooldown = Math.max(0, f.dashCooldown - dt);
    if (f.spawnShieldTimer > 0) f.spawnShieldTimer = Math.max(0, f.spawnShieldTimer - dt);
    if (f.tripleTimer > 0) f.tripleTimer = Math.max(0, f.tripleTimer - dt);

    if (!f.alive) {
      f.respawnTimer -= dt;
      if (f.respawnTimer <= 0 && !this.matchOver) {
        const teamSize = Math.max(3, Math.floor(this.room.maxPlayers / 2));
        const teamIdx = f.team === 'blue' ? index : index - teamSize;
        const sp = this.getSpawnPoint(f.team, Math.max(0, teamIdx), teamSize);
        f.x = sp.x;
        f.y = sp.y;
        f.vx = 0;
        f.vy = 0;
        f.hp = f.maxHp;
        f.alive = true;
        f.charging = false;
        f.chargeTime = 0;
        f.spawnShieldTimer = 1.5;
        f.outOfCombatTimer = 0;
        this.spawnSnowBurst(f.x, f.y, 14, f.team === 'blue' ? '#58e2ff' : '#ff8a80', 130);
      }
      return;
    }

    // Passive regen when safely out of combat
    f.outOfCombatTimer += dt;
    if (f.outOfCombatTimer > 4.5 && f.hp < f.maxHp) {
      f.hp = Math.min(f.maxHp, f.hp + 10 * dt);
    }

    let moveX = 0;
    let moveY = 0;

    if (this.matchOver) {
      f.charging = false;
      f.chargeTime = 0;
    } else if (f.isPlayer) {
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) moveY -= 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) moveY += 1;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) moveX -= 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) moveX += 1;

      if (Math.abs(this.touchMoveX) > 0.05 || Math.abs(this.touchMoveY) > 0.05) {
        moveX = this.touchMoveX;
        moveY = this.touchMoveY;
      }

      // Aim calculation
      if (Math.abs(this.touchAimX) > 0.05 || Math.abs(this.touchAimY) > 0.05) {
        f.aimAngle = Math.atan2(this.touchAimY, this.touchAimX);
      } else if (this.hasMouseMoved) {
        const worldMouse = this.canvasToWorld(this.mouseCanvasX, this.mouseCanvasY);
        f.aimAngle = Math.atan2(worldMouse.y - f.y, worldMouse.x - f.x);
      } else {
        const nearest = this.findNearestEnemy(f);
        if (nearest) {
          f.aimAngle = Math.atan2(nearest.y - f.y, nearest.x - f.x);
        } else if (Math.abs(moveX) > 0.05 || Math.abs(moveY) > 0.05) {
          f.aimAngle = Math.atan2(moveY, moveX);
        }
      }

      if (f.charging) {
        f.chargeTime = Math.min(MAX_CHARGE_SEC, f.chargeTime + dt);
      }
    } else {
      const aiMove = this.updateBotAI(f, dt);
      moveX = aiMove.mx;
      moveY = aiMove.my;
    }

    const mLen = hypot2(moveX, moveY);
    if (mLen > 1) {
      moveX /= mLen;
      moveY /= mLen;
    }

    const isIceRink = this.room.id === 'snow-3';
    const onVillagePond =
      this.room.id === 'snow-1' &&
      ((f.x - WORLD_W * 0.5) / 145) ** 2 + ((f.y - WORLD_H * 0.5) / 96) ** 2 < 1;

    if (f.dashTimer > 0) {
      f.dashTimer = Math.max(0, f.dashTimer - dt);
      f.vx = f.dashDirX * DASH_SPEED;
      f.vy = f.dashDirY * DASH_SPEED;
      if (Math.random() < 0.75) {
        this.particles.push({
          x: f.x + (Math.random() - 0.5) * 10,
          y: f.y + (Math.random() - 0.5) * 10,
          z: 5,
          vx: -f.dashDirX * (50 + Math.random() * 70),
          vy: -f.dashDirY * (50 + Math.random() * 70),
          vz: 20 + Math.random() * 40,
          radius: 4 + Math.random() * 4,
          color: '#e8fbff',
          alpha: 0.85,
          life: 0.28,
          maxLife: 0.28,
          gravity: 140,
          kind: 'snow',
        });
      }
    } else {
      const baseSpeed = isIceRink ? 305 : 265;
      const chargePenalty = f.charging ? 0.72 : 1;
      const tripleBoost = f.tripleTimer > 0 ? 1.18 : 1;
      const maxSpeed = baseSpeed * chargePenalty * tripleBoost;

      const accel = isIceRink ? 4.4 : onVillagePond ? 6.2 : 12.5;
      const targetVx = moveX * maxSpeed + (this.room.id === 'snow-2' ? this.blizzardWindX * 0.34 : 0);
      const targetVy = moveY * maxSpeed + (this.room.id === 'snow-2' ? this.blizzardWindY * 0.25 : 0);

      f.vx = lerp(f.vx, targetVx, clamp(accel * dt, 0, 1));
      f.vy = lerp(f.vy, targetVy, clamp(accel * dt, 0, 1));

      // Ice skate sparkle trail on sharp turns in Room 3
      if (isIceRink && hypot2(f.vx, f.vy) > 155 && Math.random() < 0.28) {
        this.particles.push({
          x: f.x + (Math.random() - 0.5) * 8,
          y: f.y + 8,
          z: 1,
          vx: -f.vx * 0.12,
          vy: -f.vy * 0.12,
          vz: 18,
          radius: 2.2,
          color: '#9cf6ff',
          alpha: 0.65,
          life: 0.24,
          maxLife: 0.24,
          gravity: 80,
          kind: 'spark',
        });
      }
    }

    f.x += f.vx * dt;
    f.y += f.vy * dt;

    const speedNow = hypot2(f.vx, f.vy);
    if (speedNow > 18) {
      f.walkPhase += dt * (speedNow * 0.055);
    }

    this.resolveFighterCollisions(f);
  }

  private updateBotAI(f: Fighter, dt: number): { mx: number; my: number } {
    f.aiStrafeTimer -= dt;
    if (f.aiStrafeTimer <= 0) {
      f.aiStrafeTimer = 0.9 + Math.random() * 1.4;
      f.aiStrafeDir = Math.random() < 0.5 ? -1 : 1;
    }

    // Dodge incoming mega snowballs!
    if (f.dashCooldown <= 0) {
      for (const sb of this.snowballs) {
        if (sb.team === f.team || !sb.mega) continue;
        const dx = f.x - sb.x;
        const dy = f.y - sb.y;
        const dist = hypot2(dx, dy);
        if (dist < 130) {
          const dot = dx * sb.vx + dy * sb.vy;
          if (dot > 0) {
            const perpX = -sb.vy;
            const perpY = sb.vx;
            const plen = hypot2(perpX, perpY) || 1;
            this.tryDash(f, (perpX / plen) * f.aiStrafeDir, (perpY / plen) * f.aiStrafeDir);
            break;
          }
        }
      }
    }

    const target = this.findNearestEnemy(f);
    let mx = 0;
    let my = 0;

    // Room 3: bots compete for active golden powerups when nearby
    let goalPowerup: Powerup | null = null;
    if (this.room.id === 'snow-3' && f.tripleTimer <= 0) {
      let bestP = 280;
      for (const p of this.powerups) {
        if (!p.active) continue;
        const d = hypot2(p.x - f.x, p.y - f.y);
        if (d < bestP) {
          bestP = d;
          goalPowerup = p;
        }
      }
    }

    if (goalPowerup) {
      const dx = goalPowerup.x - f.x;
      const dy = goalPowerup.y - f.y;
      const d = hypot2(dx, dy) || 1;
      mx = dx / d;
      my = dy / d;
    } else if (target) {
      const dx = target.x - f.x;
      const dy = target.y - f.y;
      const dist = hypot2(dx, dy) || 1;

      // Slight lead prediction
      const leadT = clamp(dist / 640, 0.05, 0.42);
      const aimX = target.x + target.vx * leadT;
      const aimY = target.y + target.vy * leadT;
      f.aimAngle = Math.atan2(aimY - f.y, aimX - f.x);

      const nx = dx / dist;
      const ny = dy / dist;
      const strafeX = -ny * f.aiStrafeDir;
      const strafeY = nx * f.aiStrafeDir;

      const idealDist = f.hp < 35 ? 360 : 240;
      if (dist > idealDist + 55) {
        mx = nx * 0.78 + strafeX * 0.55;
        my = ny * 0.78 + strafeY * 0.55;
      } else if (dist < idealDist - 55) {
        mx = -nx * 0.72 + strafeX * 0.65;
        my = -ny * 0.72 + strafeY * 0.65;
      } else {
        mx = strafeX;
        my = strafeY;
      }

      // Combat throwing
      const canThrow = dist < 560 && this.hasRoughLineOfSight(f.x, f.y, target.x, target.y);
      if (f.charging) {
        f.chargeTime = Math.min(MAX_CHARGE_SEC, f.chargeTime + dt);
        if (f.chargeTime >= f.aiDesiredCharge || !canThrow) {
          this.releaseThrow(f);
          f.aiDesiredCharge = Math.random() < 0.28 ? 0.82 : 0.14 + Math.random() * 0.35;
        }
      } else if (canThrow && f.fireCooldown <= 0) {
        f.aiDecisionTimer -= dt;
        if (f.aiDecisionTimer <= 0) {
          this.beginCharge(f);
          f.aiDecisionTimer = 0.25 + Math.random() * 0.45;
        }
      }
    } else {
      // Drift toward center
      const dx = WORLD_W * 0.5 - f.x;
      const dy = WORLD_H * 0.5 - f.y;
      const d = hypot2(dx, dy) || 1;
      mx = dx / d;
      my = dy / d;
    }

    // Obstacle repulsion feeler so bots smoothly steer around cabins & walls
    for (const obs of this.obstacles) {
      if (obs.broken) continue;
      const cx = obs.isCircle ? obs.x : obs.x + obs.w * 0.5;
      const cy = obs.isCircle ? obs.y : obs.y + obs.h * 0.5;
      const ox = f.x - cx;
      const oy = f.y - cy;
      const avoidDist = (obs.isCircle ? obs.radius : Math.max(obs.w, obs.h) * 0.58) + f.radius + 32;
      const od = hypot2(ox, oy);
      if (od > 0.01 && od < avoidDist) {
        const push = (avoidDist - od) / avoidDist;
        mx += (ox / od) * push * 1.65;
        my += (oy / od) * push * 1.65;
      }
    }

    // Soft border steer
    if (f.x < 75) mx += 0.9;
    if (f.x > WORLD_W - 75) mx -= 0.9;
    if (f.y < 75) my += 0.9;
    if (f.y > WORLD_H - 75) my -= 0.9;

    return { mx, my };
  }

  private hasRoughLineOfSight(x1: number, y1: number, x2: number, y2: number): boolean {
    const steps = 6;
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      const px = x1 + (x2 - x1) * t;
      const py = y1 + (y2 - y1) * t;
      for (const obs of this.obstacles) {
        if (obs.broken || obs.destructible) continue; // Bots intentionally shoot through/at destructible walls!
        if (obs.isCircle) {
          if (hypot2(px - obs.x, py - obs.y) < obs.radius - 2) return false;
        } else {
          if (px >= obs.x && px <= obs.x + obs.w && py >= obs.y && py <= obs.y + obs.h) return false;
        }
      }
    }
    return true;
  }

  private findNearestEnemy(f: Fighter): Fighter | null {
    let best: Fighter | null = null;
    let bestD = Infinity;
    for (const other of this.fighters) {
      if (!other.alive || other.team === f.team) continue;
      const d = hypot2(other.x - f.x, other.y - f.y);
      if (d < bestD) {
        bestD = d;
        best = other;
      }
    }
    return best;
  }

  private beginCharge(f: Fighter): void {
    if (!f.alive || f.fireCooldown > 0 || f.charging) return;
    f.charging = true;
    f.chargeTime = 0;
  }

  private releaseThrow(f: Fighter): void {
    if (!f.alive || !f.charging) return;
    const ratio = clamp(f.chargeTime / MAX_CHARGE_SEC, 0, 1);
    f.charging = false;
    f.chargeTime = 0;

    const isMega = ratio >= 0.8;
    const isTriple = f.tripleTimer > 0;
    const speed = isMega ? 610 : lerp(735, 635, ratio);
    const radius = isMega ? 16 : lerp(7.2, 12.5, ratio);
    const damage = isMega ? 68 : Math.round(lerp(24, 52, ratio));
    const knockback = isMega ? 430 : lerp(135, 295, ratio);

    f.fireCooldown = isMega ? 0.42 : isTriple ? 0.28 : 0.23;

    const angles = isTriple
      ? [f.aimAngle - 0.16, f.aimAngle, f.aimAngle + 0.16]
      : [f.aimAngle];

    for (const ang of angles) {
      const cos = Math.cos(ang);
      const sin = Math.sin(ang);
      const spawnDist = f.radius + radius + 3;
      this.snowballs.push({
        id: this.nextProjectileId++,
        ownerId: f.id,
        ownerName: f.name,
        team: f.team,
        x: f.x + cos * spawnDist,
        y: f.y + sin * spawnDist,
        vx: cos * speed,
        vy: sin * speed,
        z: 14,
        vz: isMega ? 155 : 105,
        radius,
        damage: isTriple ? Math.round(damage * 0.72) : damage,
        knockback,
        mega: isMega,
        golden: isTriple,
        life: 0,
        maxLife: isMega ? 1.15 : 0.92,
        trail: [],
      });
    }

    // Small recoil puff
    this.spawnSnowBurst(
      f.x + Math.cos(f.aimAngle) * (f.radius + 6),
      f.y + Math.sin(f.aimAngle) * (f.radius + 6),
      isMega ? 10 : 4,
      isTriple ? '#ffe680' : '#ffffff',
      90,
    );
  }

  private tryDash(f: Fighter, overrideDx?: number, overrideDy?: number): void {
    if (!f.alive || f.dashCooldown > 0 || f.dashTimer > 0) return;

    let dx = overrideDx ?? 0;
    let dy = overrideDy ?? 0;

    if (dx === 0 && dy === 0) {
      if (f.isPlayer) {
        if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) dy -= 1;
        if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) dy += 1;
        if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) dx -= 1;
        if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) dx += 1;
        if (Math.abs(this.touchMoveX) > 0.1 || Math.abs(this.touchMoveY) > 0.1) {
          dx = this.touchMoveX;
          dy = this.touchMoveY;
        }
      }
      if (dx === 0 && dy === 0) {
        dx = Math.cos(f.aimAngle);
        dy = Math.sin(f.aimAngle);
      }
    }

    const len = hypot2(dx, dy) || 1;
    f.dashDirX = dx / len;
    f.dashDirY = dy / len;
    f.dashTimer = DASH_DURATION;
    f.dashCooldown = DASH_COOLDOWN;
    this.spawnSnowBurst(f.x, f.y, 12, '#dff8ff', 140);
  }

  private resolveFighterCollisions(f: Fighter): void {
    const pad = f.radius + 14;
    f.x = clamp(f.x, pad, WORLD_W - pad);
    f.y = clamp(f.y, pad, WORLD_H - pad);

    for (const obs of this.obstacles) {
      if (obs.broken) continue;
      if (obs.isCircle) {
        const dx = f.x - obs.x;
        const dy = f.y - obs.y;
        const dist = hypot2(dx, dy);
        const minDist = f.radius + obs.radius;
        if (dist > 0.0001 && dist < minDist) {
          const push = minDist - dist;
          f.x += (dx / dist) * push;
          f.y += (dy / dist) * push;
        }
      } else {
        const closestX = clamp(f.x, obs.x, obs.x + obs.w);
        const closestY = clamp(f.y, obs.y, obs.y + obs.h);
        const dx = f.x - closestX;
        const dy = f.y - closestY;
        const distSq = dx * dx + dy * dy;
        if (distSq < f.radius * f.radius) {
          const dist = Math.sqrt(distSq);
          if (dist > 0.0001) {
            const push = f.radius - dist;
            f.x += (dx / dist) * push;
            f.y += (dy / dist) * push;
          } else {
            // Inside rect fallback
            const left = Math.abs(f.x - obs.x);
            const right = Math.abs(obs.x + obs.w - f.x);
            const top = Math.abs(f.y - obs.y);
            const bottom = Math.abs(obs.y + obs.h - f.y);
            const m = Math.min(left, right, top, bottom);
            if (m === left) f.x = obs.x - f.radius;
            else if (m === right) f.x = obs.x + obs.w + f.radius;
            else if (m === top) f.y = obs.y - f.radius;
            else f.y = obs.y + obs.h + f.radius;
          }
        }
      }
    }
  }

  private updateSnowballs(dt: number): void {
    for (let i = this.snowballs.length - 1; i >= 0; i--) {
      const sb = this.snowballs[i];
      sb.life += dt;

      // Room 2 Blizzard wind curves projectiles!
      if (this.room.id === 'snow-2' && (Math.abs(this.blizzardWindX) > 2 || Math.abs(this.blizzardWindY) > 2)) {
        sb.vx += this.blizzardWindX * dt * 1.45;
        sb.vy += this.blizzardWindY * dt * 1.45;
      }

      sb.x += sb.vx * dt;
      sb.y += sb.vy * dt;
      sb.vz -= 295 * dt;
      sb.z += sb.vz * dt;

      sb.trail.push({ x: sb.x, y: sb.y, z: Math.max(0, sb.z) });
      if (sb.trail.length > (sb.mega ? 12 : 7)) {
        sb.trail.shift();
      }

      let hit = false;

      // Ground drop / bounds
      if (sb.z <= 0 || sb.life >= sb.maxLife || sb.x < 8 || sb.x > WORLD_W - 8 || sb.y < 8 || sb.y > WORLD_H - 8) {
        hit = true;
      }

      // Obstacle hit
      if (!hit) {
        for (const obs of this.obstacles) {
          if (obs.broken) continue;
          let collided = false;
          if (obs.isCircle) {
            collided = hypot2(sb.x - obs.x, sb.y - obs.y) < obs.radius + sb.radius;
          } else {
            const cx = clamp(sb.x, obs.x, obs.x + obs.w);
            const cy = clamp(sb.y, obs.y, obs.y + obs.h);
            collided = hypot2(sb.x - cx, sb.y - cy) < sb.radius;
          }
          if (collided) {
            hit = true;
            if (obs.destructible) {
              const wallDmg = sb.mega ? 55 : 22;
              obs.hp -= wallDmg;
              this.spawnSnowBurst(sb.x, sb.y, 10, '#eef9ff', 140);
              if (obs.hp <= 0) {
                obs.broken = true;
                obs.rebuildTimer = 18;
                this.triggerShake(0.22, 6);
                this.spawnFortDebris(obs.x + obs.w * 0.5, obs.y + obs.h * 0.5);
                this.addPopup(obs.x + obs.w * 0.5, obs.y, 'FORT BREACHED!', '#82e9ff', 1.1);
              }
            }
            break;
          }
        }
      }

      // Fighter hit
      if (!hit) {
        for (const f of this.fighters) {
          if (!f.alive || f.team === sb.team) continue;
          if (f.dashTimer > 0) continue; // Brief snow-roll dash invulnerability!
          if (hypot2(sb.x - f.x, sb.y - f.y) < f.radius + sb.radius + 2) {
            hit = true;
            this.applySnowballImpact(sb, f);
            break;
          }
        }
      }

      if (hit) {
        if (sb.mega) {
          // Mega-snowball splash AoE
          for (const f of this.fighters) {
            if (!f.alive || f.team === sb.team || f.dashTimer > 0) continue;
            const d = hypot2(sb.x - f.x, sb.y - f.y);
            if (d < 62 && d > f.radius + sb.radius) {
              this.damageFighter(f, Math.round(sb.damage * 0.45), sb.ownerId, sb.ownerName, sb.team, sb.vx, sb.vy, sb.knockback * 0.55, false);
            }
          }
          this.spawnMegaImpact(sb.x, sb.y, sb.golden);
          this.triggerShake(0.18, 5.5);
        } else {
          this.spawnSnowBurst(sb.x, sb.y, 8, sb.golden ? '#ffe680' : '#ffffff', 120);
        }
        this.addDecal(sb.x, sb.y, sb.mega ? 26 : 13, sb.golden ? 'rgba(255,230,128,0.45)' : 'rgba(255,255,255,0.68)');
        this.snowballs.splice(i, 1);
      }
    }
  }

  private applySnowballImpact(sb: Snowball, victim: Fighter): void {
    this.damageFighter(
      victim,
      sb.damage,
      sb.ownerId,
      sb.ownerName,
      sb.team,
      sb.vx,
      sb.vy,
      sb.knockback,
      sb.mega,
    );
  }

  private damageFighter(
    victim: Fighter,
    amount: number,
    attackerId: string,
    attackerName: string,
    attackerTeam: Team,
    dirX: number,
    dirY: number,
    knockback: number,
    isMega: boolean,
  ): void {
    if (!victim.alive || this.matchOver) return;
    if (victim.spawnShieldTimer > 0) {
      this.addPopup(victim.x, victim.y - 24, 'SHIELD', '#9ceeff', 0.85);
      return;
    }

    victim.hp -= amount;
    victim.hitFlashTimer = 0.16;
    victim.outOfCombatTimer = 0;

    const len = hypot2(dirX, dirY) || 1;
    victim.vx += (dirX / len) * knockback;
    victim.vy += (dirY / len) * knockback;

    this.addPopup(
      victim.x + (Math.random() - 0.5) * 14,
      victim.y - 24,
      isMega ? `-${amount} MEGA!` : `-${amount}`,
      isMega ? '#ffe066' : victim.isPlayer ? '#ff7676' : '#ffffff',
      isMega ? 1.18 : 0.94,
    );

    if (victim.isPlayer) {
      this.triggerShake(isMega ? 0.22 : 0.12, isMega ? 7 : 3.5);
    }

    if (victim.hp <= 0) {
      victim.hp = 0;
      victim.alive = false;
      victim.charging = false;
      victim.chargeTime = 0;
      victim.respawnTimer = RESPAWN_SEC;
      victim.deaths += 1;
      victim.streak = 0;

      const attacker = this.fighters.find((x) => x.id === attackerId);
      if (attacker) {
        attacker.kills += 1;
        attacker.streak += 1;
      }

      if (attackerTeam === 'blue') {
        this.blueScore += 1;
      } else {
        this.redScore += 1;
      }

      const koTag = isMega ? 'MEGA KO' : 'KO';
      this.pushKillFeed(`${attackerName} ❄ ${victim.name}${isMega ? ' [MEGA]' : ''}`);
      this.addPopup(victim.x, victim.y - 36, koTag, attackerTeam === 'blue' ? '#58ffe8' : '#ff7b7b', 1.3);
      this.spawnSnowBurst(victim.x, victim.y, 24, victim.team === 'blue' ? '#70ecff' : '#ff8a80', 210);
      this.addDecal(victim.x, victim.y, 28, 'rgba(235, 250, 255, 0.72)');

      if (attacker?.isPlayer) {
        this.triggerShake(0.2, 6);
      }

      if (this.blueScore >= TARGET_SCORE || this.redScore >= TARGET_SCORE) {
        this.finishMatch();
      } else {
        this.emitHudSnapshot(true);
      }
    }
  }

  private finishMatch(): void {
    if (this.matchOver) return;
    this.matchOver = true;
    this.mouseDown = false;
    this.touchFireHeld = false;

    const won =
      this.blueScore > this.redScore ||
      (this.blueScore === this.redScore && this.player.kills >= this.player.deaths);

    const coinsEarned = won
      ? this.room.rewardCoins + this.player.kills * 6
      : Math.max(35, Math.round(this.room.rewardCoins * 0.42) + this.player.kills * 4);

    this.matchResult = {
      gameId: this.gameId,
      roomId: this.room.id,
      won,
      playerScore: this.blueScore,
      enemyScore: this.redScore,
      kills: this.player.kills,
      deaths: this.player.deaths,
      coinsEarned,
      summaryZh: won
        ? `${this.room.nameZh} 获胜！比分 ${this.blueScore}:${this.redScore}，淘汰 ${this.player.kills} 人，赢得 ${coinsEarned} 金币！`
        : `${this.room.nameZh} 结束！比分 ${this.blueScore}:${this.redScore}，淘汰 ${this.player.kills} 人，获得参与奖 ${coinsEarned} 金币。`,
      summaryEn: won
        ? `Victory in ${this.room.mapName}! ${this.blueScore}-${this.redScore} with ${this.player.kills} KOs (+${coinsEarned} coins)`
        : `Match finished in ${this.room.mapName}: ${this.blueScore}-${this.redScore} (${this.player.kills} KOs, +${coinsEarned} coins)`,
    };

    this.emitHudSnapshot(true);
    this.callbacks.onMatchEnd?.(this.matchResult);
  }

  private pushKillFeed(entry: string): void {
    this.killFeed.unshift(entry);
    if (this.killFeed.length > 5) {
      this.killFeed.length = 5;
    }
  }

  private emitHudSnapshot(force: boolean): void {
    if (!this.callbacks.onHudUpdate) return;
    if (force || this.running) {
      this.callbacks.onHudUpdate(this.getHudSnapshot());
    }
  }

  // ---- VFX & Camera ----

  private spawnSnowBurst(x: number, y: number, count: number, color: string, speed: number): void {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = speed * (0.3 + Math.random() * 0.75);
      const life = 0.25 + Math.random() * 0.35;
      this.particles.push({
        x,
        y,
        z: 8 + Math.random() * 10,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        vz: 40 + Math.random() * 110,
        radius: 2.5 + Math.random() * 4,
        color,
        alpha: 0.92,
        life,
        maxLife: life,
        gravity: 260,
        kind: 'snow',
      });
    }
  }

  private spawnMegaImpact(x: number, y: number, golden: boolean): void {
    this.spawnSnowBurst(x, y, 22, golden ? '#ffe066' : '#e8fbff', 230);
    this.particles.push({
      x,
      y,
      z: 2,
      vx: 0,
      vy: 0,
      vz: 0,
      radius: 14,
      color: golden ? '#ffd95e' : '#7ef7ff',
      alpha: 0.9,
      life: 0.32,
      maxLife: 0.32,
      gravity: 0,
      kind: 'ring',
    });
  }

  private spawnFortDebris(x: number, y: number): void {
    for (let i = 0; i < 18; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 80 + Math.random() * 180;
      const life = 0.45 + Math.random() * 0.35;
      this.particles.push({
        x,
        y,
        z: 14,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        vz: 90 + Math.random() * 130,
        radius: 5 + Math.random() * 5,
        color: i % 2 === 0 ? '#eef8ff' : '#a9cbe4',
        alpha: 1,
        life,
        maxLife: life,
        gravity: 340,
        kind: 'chunk',
      });
    }
  }

  private addDecal(x: number, y: number, radius: number, color: string): void {
    this.decals.push({
      x,
      y,
      radius,
      color,
      alpha: 0.75,
      life: 6.5,
      maxLife: 6.5,
    });
    if (this.decals.length > 42) {
      this.decals.shift();
    }
  }

  private addPopup(x: number, y: number, text: string, color: string, scale = 1): void {
    this.popups.push({
      x,
      y,
      vy: -44,
      text,
      color,
      scale,
      life: 0.95,
      maxLife: 0.95,
    });
  }

  private triggerShake(duration: number, strength: number): void {
    this.shakeTime = Math.max(this.shakeTime, duration);
    this.shakeStrength = Math.max(this.shakeStrength, strength);
  }

  private updateSnowflakes(dt: number): void {
    const windBoost = this.room.id === 'snow-2' ? this.blizzardWindX * 1.8 : 0;
    for (const sf of this.snowflakes) {
      sf.phase += dt * 2.1;
      sf.x += (sf.driftX + Math.sin(sf.phase) * 16 + windBoost) * dt;
      sf.y += (sf.speedY + Math.abs(windBoost) * 0.12) * dt;
      if (sf.y > WORLD_H + 12) {
        sf.y = -12;
        sf.x = Math.random() * WORLD_W;
      }
      if (sf.x < -12) sf.x = WORLD_W + 12;
      if (sf.x > WORLD_W + 12) sf.x = -12;
    }
  }

  private updateParticles(dt: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      if (p.kind === 'ring') {
        p.radius += 175 * dt;
      } else {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vz -= p.gravity * dt;
        p.z = Math.max(0, p.z + p.vz * dt);
        p.vx *= 0.96;
        p.vy *= 0.96;
      }
    }
  }

  private updateDecals(dt: number): void {
    for (let i = this.decals.length - 1; i >= 0; i--) {
      const d = this.decals[i];
      d.life -= dt;
      if (d.life <= 0) {
        this.decals.splice(i, 1);
      }
    }
  }

  private updatePopups(dt: number): void {
    for (let i = this.popups.length - 1; i >= 0; i--) {
      const p = this.popups[i];
      p.life -= dt;
      p.y += p.vy * dt;
      p.vy *= 0.94;
      if (p.life <= 0) {
        this.popups.splice(i, 1);
      }
    }
  }

  private updateCamera(dt: number): void {
    const halfViewW = (this.viewW / this.camZoom) * 0.5;
    const halfViewH = (this.viewH / this.camZoom) * 0.5;

    let targetX = this.player.x;
    let targetY = this.player.y;

    if (halfViewW * 2 >= WORLD_W) {
      targetX = WORLD_W * 0.5;
    } else {
      targetX = clamp(targetX, halfViewW - 24, WORLD_W - halfViewW + 24);
    }

    if (halfViewH * 2 >= WORLD_H) {
      targetY = WORLD_H * 0.5;
    } else {
      targetY = clamp(targetY, halfViewH - 24, WORLD_H - halfViewH + 24);
    }

    this.camX = lerp(this.camX, targetX, clamp(dt * 7, 0, 1));
    this.camY = lerp(this.camY, targetY, clamp(dt * 7, 0, 1));
  }

  private canvasToWorld(cx: number, cy: number): { x: number; y: number } {
    return {
      x: (cx - this.viewW * 0.5) / this.camZoom + this.camX,
      y: (cy - this.viewH * 0.5) / this.camZoom + this.camY,
    };
  }

  // ---- Rendering ----

  private render(): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // Outer backdrop
    ctx.fillStyle = this.room.id === 'snow-3' ? '#071525' : '#132436';
    ctx.fillRect(0, 0, this.viewW, this.viewH);

    // Camera transform + shake
    let shakeX = 0;
    let shakeY = 0;
    if (this.shakeTime > 0) {
      const mag = this.shakeStrength * (this.shakeTime / 0.22);
      shakeX = (Math.random() - 0.5) * mag * 2;
      shakeY = (Math.random() - 0.5) * mag * 2;
    }

    ctx.save();
    ctx.translate(this.viewW * 0.5 + shakeX, this.viewH * 0.5 + shakeY);
    ctx.scale(this.camZoom, this.camZoom);
    ctx.translate(-this.camX, -this.camY);

    this.drawArenaGround(ctx);
    this.drawDecals(ctx);
    this.drawPowerups(ctx);

    // Depth-sorted entities (obstacles + fighters) for crisp 2.5D overlap
    type RenderItem = { sortY: number; draw: () => void };
    const items: RenderItem[] = [];

    for (const obs of this.obstacles) {
      if (obs.broken) continue;
      const sortY = obs.isCircle ? obs.y + obs.radius * 0.5 : obs.y + obs.h;
      items.push({ sortY, draw: () => this.drawObstacle(ctx, obs) });
    }
    for (const f of this.fighters) {
      if (!f.alive) continue;
      items.push({ sortY: f.y + f.radius, draw: () => this.drawFighter(ctx, f) });
    }

    items.sort((a, b) => a.sortY - b.sortY);
    for (const item of items) {
      item.draw();
    }

    this.drawSnowballs(ctx);
    this.drawParticles(ctx);
    this.drawPopups(ctx);
    this.drawSnowflakes(ctx);
    this.drawBlizzardOverlayWorld(ctx);

    ctx.restore(); // end camera world transform

    this.drawCanvasHudOverlay(ctx);
    this.drawCrosshair(ctx);

    ctx.restore();
  }

  private drawArenaGround(ctx: CanvasRenderingContext2D): void {
    // Ground base
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(0, 0, WORLD_W, WORLD_H, 18);
    ctx.clip();

    if (this.groundPatternCanvas) {
      const pat = ctx.createPattern(this.groundPatternCanvas, 'repeat');
      if (pat) {
        ctx.fillStyle = pat;
        ctx.fillRect(0, 0, WORLD_W, WORLD_H);
      }
    } else {
      ctx.fillStyle = '#d7ebf7';
      ctx.fillRect(0, 0, WORLD_W, WORLD_H);
    }

    // Room-specific floor details
    if (this.room.id === 'snow-1') {
      // Trodden village snow paths + central frozen pond
      ctx.fillStyle = 'rgba(182, 214, 236, 0.32)';
      ctx.fillRect(0, WORLD_H * 0.5 - 38, WORLD_W, 76);
      ctx.fillRect(WORLD_W * 0.5 - 38, 0, 76, WORLD_H);

      const pondGrad = ctx.createRadialGradient(
        WORLD_W * 0.5 - 24,
        WORLD_H * 0.5 - 18,
        15,
        WORLD_W * 0.5,
        WORLD_H * 0.5,
        150,
      );
      pondGrad.addColorStop(0, '#a6ecff');
      pondGrad.addColorStop(0.75, '#76cae8');
      pondGrad.addColorStop(1, 'rgba(130, 200, 230, 0.25)');
      ctx.fillStyle = pondGrad;
      ctx.beginPath();
      ctx.ellipse(WORLD_W * 0.5, WORLD_H * 0.5, 145, 96, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.lineWidth = 3;
      ctx.stroke();
    } else if (this.room.id === 'snow-2') {
      // Fortress courtyard markings
      ctx.strokeStyle = 'rgba(84, 122, 160, 0.35)';
      ctx.lineWidth = 4;
      ctx.strokeRect(180, 90, WORLD_W - 360, WORLD_H - 180);
      ctx.setLineDash([14, 12]);
      ctx.beginPath();
      ctx.moveTo(WORLD_W * 0.5, 28);
      ctx.lineTo(WORLD_W * 0.5, WORLD_H - 28);
      ctx.stroke();
      ctx.setLineDash([]);
    } else if (this.room.id === 'snow-3') {
      // Shimmering Aurora ribbons reflected on the ice rink!
      for (let r = 0; r < 3; r++) {
        const yOff = 130 + r * 235 + Math.sin(this.elapsedSec * 0.9 + r * 2) * 32;
        const grad = ctx.createLinearGradient(0, yOff - 70, WORLD_W, yOff + 70);
        grad.addColorStop(0, 'rgba(56, 226, 212, 0.03)');
        grad.addColorStop(0.32, r % 2 === 0 ? 'rgba(94, 245, 216, 0.16)' : 'rgba(132, 128, 255, 0.15)');
        grad.addColorStop(0.68, 'rgba(86, 210, 255, 0.16)');
        grad.addColorStop(1, 'rgba(56, 226, 212, 0.03)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(0, yOff);
        for (let x = 0; x <= WORLD_W; x += 120) {
          const wave = Math.sin(x * 0.006 + this.elapsedSec * 1.4 + r) * 36;
          ctx.lineTo(x, yOff + wave);
        }
        ctx.lineTo(WORLD_W, yOff + 90);
        ctx.lineTo(0, yOff + 90);
        ctx.closePath();
        ctx.fill();
      }
      // Ice rink center circle
      ctx.strokeStyle = 'rgba(126, 247, 212, 0.35)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(WORLD_W * 0.5, WORLD_H * 0.5, 118, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Team spawn zone subtle glow
    const blueZone = ctx.createLinearGradient(0, 0, 170, 0);
    blueZone.addColorStop(0, 'rgba(41, 182, 246, 0.22)');
    blueZone.addColorStop(1, 'rgba(41, 182, 246, 0)');
    ctx.fillStyle = blueZone;
    ctx.fillRect(0, 0, 170, WORLD_H);

    const redZone = ctx.createLinearGradient(WORLD_W - 170, 0, WORLD_W, 0);
    redZone.addColorStop(0, 'rgba(255, 82, 82, 0)');
    redZone.addColorStop(1, 'rgba(255, 82, 82, 0.22)');
    ctx.fillStyle = redZone;
    ctx.fillRect(WORLD_W - 170, 0, 170, WORLD_H);

    ctx.restore();

    // Arena snowbank border
    ctx.strokeStyle = this.room.id === 'snow-3' ? '#4de5d8' : '#ffffff';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.roundRect(4, 4, WORLD_W - 8, WORLD_H - 8, 16);
    ctx.stroke();
  }

  private drawDecals(ctx: CanvasRenderingContext2D): void {
    for (const d of this.decals) {
      const a = (d.life / d.maxLife) * d.alpha;
      ctx.save();
      ctx.globalAlpha = a;
      ctx.fillStyle = d.color;
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(d.x + d.radius * 0.55, d.y - d.radius * 0.25, d.radius * 0.42, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  private drawPowerups(ctx: CanvasRenderingContext2D): void {
    for (const p of this.powerups) {
      if (!p.active) {
        // Respawn ring preview
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 224, 102, 0.28)';
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.arc(p.x, p.y, 14, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
        continue;
      }

      const bob = Math.sin(p.bobPhase) * 4;
      ctx.save();
      // Ground shadow & aura
      const aura = ctx.createRadialGradient(p.x, p.y, 4, p.x, p.y, 30);
      aura.addColorStop(0, 'rgba(255, 224, 102, 0.55)');
      aura.addColorStop(1, 'rgba(255, 224, 102, 0)');
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 30, 0, Math.PI * 2);
      ctx.fill();

      // Golden triple-snowball star badge
      ctx.translate(p.x, p.y - 8 + bob);
      ctx.rotate(this.elapsedSec * 1.4);
      ctx.fillStyle = '#ffd95e';
      ctx.strokeStyle = '#fff8d6';
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let s = 0; s < 10; s++) {
        const r = s % 2 === 0 ? 15 : 7;
        const a = (s * Math.PI) / 5;
        if (s === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
        else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawObstacle(ctx: CanvasRenderingContext2D, obs: Obstacle): void {
    ctx.save();
    if (obs.kind === 'cabin') {
      // Cast shadow
      ctx.fillStyle = 'rgba(15, 36, 58, 0.24)';
      ctx.beginPath();
      ctx.roundRect(obs.x + 10, obs.y + 12, obs.w, obs.h, 8);
      ctx.fill();

      // 2.5D cabin wall base
      ctx.fillStyle = obs.tint;
      ctx.beginPath();
      ctx.roundRect(obs.x, obs.y, obs.w, obs.h, 6);
      ctx.fill();

      // Snow-covered pitched roof lifted slightly up
      const roofY = obs.y - 14;
      ctx.fillStyle = '#f2f9ff';
      ctx.beginPath();
      ctx.roundRect(obs.x - 4, roofY, obs.w + 8, obs.h - 4, 8);
      ctx.fill();
      ctx.strokeStyle = '#b4d6ee';
      ctx.lineWidth = 2;
      ctx.stroke();

      // Roof ridge line
      ctx.strokeStyle = '#cde6f7';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(obs.x + 4, roofY + (obs.h - 4) * 0.5);
      ctx.lineTo(obs.x + obs.w - 4, roofY + (obs.h - 4) * 0.5);
      ctx.stroke();

      // Warm glowing window on south wall
      ctx.fillStyle = '#ffd166';
      ctx.fillRect(obs.x + obs.w * 0.22, obs.y + obs.h - 11, 16, 7);
      ctx.fillRect(obs.x + obs.w * 0.62, obs.y + obs.h - 11, 16, 7);
    } else if (obs.kind === 'fortWall') {
      const hpRatio = clamp(obs.hp / obs.maxHp, 0, 1);
      // Shadow
      ctx.fillStyle = 'rgba(18, 42, 68, 0.25)';
      ctx.fillRect(obs.x + 6, obs.y + 8, obs.w, obs.h);

      // Snow-brick block body
      ctx.fillStyle = '#b9d6ee';
      ctx.beginPath();
      ctx.roundRect(obs.x, obs.y, obs.w, obs.h, 5);
      ctx.fill();

      // Top snow cap
      ctx.fillStyle = hpRatio > 0.5 ? '#f4fbff' : '#d8ecf9';
      ctx.beginPath();
      ctx.roundRect(obs.x + 2, obs.y - 6, obs.w - 4, obs.h - 2, 4);
      ctx.fill();
      ctx.strokeStyle = '#7ea6c8';
      ctx.lineWidth = 1.8;
      ctx.stroke();

      // Damage cracks
      if (hpRatio < 0.72) {
        ctx.strokeStyle = '#476b8c';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(obs.x + obs.w * 0.25, obs.y + 4);
        ctx.lineTo(obs.x + obs.w * 0.55, obs.y + obs.h * 0.45);
        ctx.lineTo(obs.x + obs.w * 0.35, obs.y + obs.h * 0.8);
        ctx.stroke();
      }
      if (hpRatio < 0.4) {
        ctx.beginPath();
        ctx.moveTo(obs.x + obs.w * 0.75, obs.y + 6);
        ctx.lineTo(obs.x + obs.w * 0.5, obs.y + obs.h * 0.6);
        ctx.stroke();
      }
    } else if (obs.kind === 'pine') {
      // Shadow
      ctx.fillStyle = 'rgba(14, 38, 56, 0.25)';
      ctx.beginPath();
      ctx.ellipse(obs.x + 8, obs.y + 10, obs.radius * 1.05, obs.radius * 0.72, 0, 0, Math.PI * 2);
      ctx.fill();

      // Layered snow-dusted pine tiers
      const tiers = [
        { dy: 0, r: obs.radius, c: '#1a5c4b' },
        { dy: -10, r: obs.radius * 0.78, c: '#23755f' },
        { dy: -19, r: obs.radius * 0.52, c: '#eef9ff' },
      ];
      for (const t of tiers) {
        ctx.fillStyle = t.c;
        ctx.beginPath();
        ctx.arc(obs.x, obs.y + t.dy, t.r, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (obs.kind === 'snowman') {
      ctx.fillStyle = 'rgba(18, 42, 68, 0.22)';
      ctx.beginPath();
      ctx.ellipse(obs.x + 6, obs.y + 8, obs.radius * 0.95, obs.radius * 0.65, 0, 0, Math.PI * 2);
      ctx.fill();

      // Lower body
      ctx.fillStyle = '#e7f5ff';
      ctx.beginPath();
      ctx.arc(obs.x, obs.y, obs.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#b4d6ee';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // Red scarf
      ctx.fillStyle = '#ef476f';
      ctx.fillRect(obs.x - 11, obs.y - 13, 22, 5);

      // Head
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(obs.x, obs.y - 16, obs.radius * 0.62, 0, Math.PI * 2);
      ctx.fill();

      // Carrot nose + coal eyes
      ctx.fillStyle = '#ff8c2b';
      ctx.beginPath();
      ctx.moveTo(obs.x, obs.y - 16);
      ctx.lineTo(obs.x + 12, obs.y - 14);
      ctx.lineTo(obs.x, obs.y - 12);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#1b2a3b';
      ctx.beginPath();
      ctx.arc(obs.x - 4, obs.y - 19, 1.8, 0, Math.PI * 2);
      ctx.arc(obs.x + 4, obs.y - 19, 1.8, 0, Math.PI * 2);
      ctx.fill();
    } else if (obs.kind === 'icePillar') {
      // Aurora glowing ice crystal pillar
      const glow = ctx.createRadialGradient(obs.x, obs.y, 4, obs.x, obs.y, obs.radius * 1.65);
      glow.addColorStop(0, 'rgba(110, 245, 255, 0.32)');
      glow.addColorStop(1, 'rgba(110, 245, 255, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(obs.x, obs.y, obs.radius * 1.65, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#256c8f';
      ctx.beginPath();
      ctx.arc(obs.x, obs.y, obs.radius, 0, Math.PI * 2);
      ctx.fill();

      // Hex crystal top
      ctx.fillStyle = '#8ef5ff';
      ctx.strokeStyle = '#e8ffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let k = 0; k < 6; k++) {
        const a = (k * Math.PI) / 3 + 0.25;
        const px = obs.x + Math.cos(a) * (obs.radius * 0.85);
        const py = obs.y - 12 + Math.sin(a) * (obs.radius * 0.72);
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else {
      // Boulder
      ctx.fillStyle = 'rgba(10, 24, 38, 0.3)';
      ctx.beginPath();
      ctx.ellipse(obs.x + 5, obs.y + 7, obs.radius, obs.radius * 0.7, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = obs.tint;
      ctx.beginPath();
      ctx.arc(obs.x, obs.y, obs.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#d5f2ff';
      ctx.beginPath();
      ctx.arc(obs.x - 4, obs.y - 6, obs.radius * 0.55, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawFighter(ctx: CanvasRenderingContext2D, f: Fighter): void {
    ctx.save();

    const bob = Math.sin(f.walkPhase) * 2.2;
    const isDashing = f.dashTimer > 0;

    // Ground shadow
    ctx.fillStyle = 'rgba(12, 32, 52, 0.28)';
    ctx.beginPath();
    ctx.ellipse(f.x, f.y + 11, f.radius * 0.95, f.radius * 0.52, 0, 0, Math.PI * 2);
    ctx.fill();

    // Player highlight ring & golden triple aura
    if (f.isPlayer) {
      ctx.strokeStyle = f.tripleTimer > 0 ? '#ffe066' : '#38e2d4';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.ellipse(f.x, f.y + 9, f.radius + 6, f.radius * 0.65 + 4, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (f.tripleTimer > 0) {
      ctx.strokeStyle = '#ffe066';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(f.x, f.y + 9, f.radius + 5, f.radius * 0.6 + 3, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Spawn shield bubble
    if (f.spawnShieldTimer > 0) {
      ctx.strokeStyle = 'rgba(142, 240, 255, 0.78)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(f.x, f.y - 4, f.radius + 8, 0, Math.PI * 2);
      ctx.stroke();
    }

    const coatColor = f.hitFlashTimer > 0
      ? '#ffffff'
      : f.team === 'blue'
        ? f.isPlayer ? '#16a8e8' : '#2f82d8'
        : '#e64848';

    const hoodTrim = f.team === 'blue' ? '#b8f3ff' : '#ffd2c7';

    // Parka body (tumbles slightly when snow-roll dashing)
    ctx.save();
    ctx.translate(f.x, f.y - 4 + bob);
    if (isDashing) {
      ctx.rotate(this.elapsedSec * 22);
    }

    // Coat torso
    ctx.fillStyle = coatColor;
    ctx.beginPath();
    ctx.arc(0, 2, f.radius * 0.92, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#0f2234';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Winter beanie / hood
    ctx.fillStyle = hoodTrim;
    ctx.beginPath();
    ctx.arc(0, -6, f.radius * 0.62, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = f.team === 'blue' ? '#0e6aa8' : '#b82828';
    ctx.beginPath();
    ctx.arc(0, -8, f.radius * 0.46, Math.PI, Math.PI * 2);
    ctx.fill();
    // Pom-pom
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(0, -16, 4.2, 0, Math.PI * 2);
    ctx.fill();

    // Throwing hand + charged snowball
    const handX = Math.cos(f.aimAngle) * (f.radius + 3);
    const handY = Math.sin(f.aimAngle) * (f.radius + 3);
    ctx.fillStyle = '#ffe5c8';
    ctx.beginPath();
    ctx.arc(handX, handY, 4.5, 0, Math.PI * 2);
    ctx.fill();

    if (f.charging) {
      const cr = clamp(f.chargeTime / MAX_CHARGE_SEC, 0, 1);
      const sbR = lerp(5.5, 14.5, cr);
      ctx.fillStyle = f.tripleTimer > 0 ? '#ffe066' : cr >= 0.8 ? '#c7f8ff' : '#ffffff';
      ctx.beginPath();
      ctx.arc(handX + Math.cos(f.aimAngle) * (sbR * 0.55), handY + Math.sin(f.aimAngle) * (sbR * 0.55), sbR, 0, Math.PI * 2);
      ctx.fill();
      if (cr >= 0.8) {
        ctx.strokeStyle = '#38e2d4';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }

    ctx.restore();

    // Nameplate & crisp HP bar
    const labelY = f.y - 34;
    const barW = 36;
    const barH = 5;
    const hpRatio = clamp(f.hp / f.maxHp, 0, 1);

    ctx.fillStyle = 'rgba(8, 18, 30, 0.72)';
    ctx.fillRect(f.x - barW * 0.5 - 1, labelY + 4, barW + 2, barH + 2);
    ctx.fillStyle = f.team === 'blue' ? '#38e2d4' : '#ff5b5b';
    ctx.fillRect(f.x - barW * 0.5, labelY + 5, barW * hpRatio, barH);

    ctx.font = f.isPlayer ? '700 12px system-ui, -apple-system, sans-serif' : '600 11px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(6, 15, 24, 0.82)';
    ctx.fillText(f.name, f.x + 1, labelY + 1);
    ctx.fillStyle = f.isPlayer ? '#ffe066' : f.team === 'blue' ? '#c8f8ff' : '#ffd2d2';
    ctx.fillText(f.name, f.x, labelY);

    // Player charge progress arc beneath feet
    if (f.isPlayer && f.charging) {
      const cr = clamp(f.chargeTime / MAX_CHARGE_SEC, 0, 1);
      ctx.strokeStyle = cr >= 0.8 ? '#ffe066' : '#38e2d4';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.arc(f.x, f.y - 4, f.radius + 11, -Math.PI * 0.5, -Math.PI * 0.5 + Math.PI * 2 * cr);
      ctx.stroke();
    }

    ctx.restore();
  }

  private drawSnowballs(ctx: CanvasRenderingContext2D): void {
    for (const sb of this.snowballs) {
      // Soft ground shadow
      ctx.save();
      ctx.fillStyle = 'rgba(12, 32, 52, 0.24)';
      ctx.beginPath();
      ctx.ellipse(sb.x, sb.y + 4, sb.radius * 0.9, sb.radius * 0.5, 0, 0, Math.PI * 2);
      ctx.fill();

      // Motion trail
      for (let t = 0; t < sb.trail.length; t++) {
        const pt = sb.trail[t];
        const frac = (t + 1) / (sb.trail.length + 1);
        ctx.fillStyle = sb.golden
          ? `rgba(255, 224, 102, ${frac * 0.45})`
          : sb.mega
            ? `rgba(126, 247, 255, ${frac * 0.5})`
            : `rgba(255, 255, 255, ${frac * 0.4})`;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y - pt.z, sb.radius * frac * 0.82, 0, Math.PI * 2);
        ctx.fill();
      }

      const drawY = sb.y - Math.max(0, sb.z);
      const grad = ctx.createRadialGradient(
        sb.x - sb.radius * 0.3,
        drawY - sb.radius * 0.3,
        1,
        sb.x,
        drawY,
        sb.radius,
      );
      if (sb.golden) {
        grad.addColorStop(0, '#fffbe0');
        grad.addColorStop(0.65, '#ffd95e');
        grad.addColorStop(1, '#e09f1f');
      } else if (sb.mega) {
        grad.addColorStop(0, '#ffffff');
        grad.addColorStop(0.6, '#c8f7ff');
        grad.addColorStop(1, '#58c7f3');
      } else {
        grad.addColorStop(0, '#ffffff');
        grad.addColorStop(0.75, '#e8f6ff');
        grad.addColorStop(1, '#b6d8f0');
      }

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(sb.x, drawY, sb.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = sb.team === 'blue' ? 'rgba(56, 226, 212, 0.7)' : 'rgba(255, 96, 96, 0.7)';
      ctx.lineWidth = sb.mega ? 2.2 : 1.3;
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawParticles(ctx: CanvasRenderingContext2D): void {
    for (const p of this.particles) {
      const a = clamp(p.life / p.maxLife, 0, 1) * p.alpha;
      ctx.save();
      ctx.globalAlpha = a;
      if (p.kind === 'ring') {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
        ctx.stroke();
      } else if (p.kind === 'chunk') {
        ctx.fillStyle = p.color;
        ctx.fillRect(p.x - p.radius * 0.5, p.y - p.z - p.radius * 0.5, p.radius, p.radius);
      } else {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y - p.z, p.radius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  private drawPopups(ctx: CanvasRenderingContext2D): void {
    for (const p of this.popups) {
      const a = clamp(p.life / p.maxLife, 0, 1);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.font = `800 ${Math.round(14 * p.scale)}px system-ui, -apple-system, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(7, 16, 26, 0.78)';
      ctx.fillText(p.text, p.x + 1.5, p.y + 1.5);
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, p.x, p.y);
      ctx.restore();
    }
  }

  private drawSnowflakes(ctx: CanvasRenderingContext2D): void {
    ctx.save();
    ctx.fillStyle = '#ffffff';
    for (const sf of this.snowflakes) {
      ctx.globalAlpha = sf.alpha;
      ctx.beginPath();
      ctx.arc(sf.x, sf.y, sf.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawBlizzardOverlayWorld(ctx: CanvasRenderingContext2D): void {
    if (this.room.id !== 'snow-2' || Math.abs(this.blizzardWindX) < 12) return;
    const intensity = clamp(Math.abs(this.blizzardWindX) / 185, 0, 1);
    ctx.save();
    ctx.strokeStyle = `rgba(225, 248, 255, ${0.34 * intensity})`;
    ctx.lineWidth = 2;
    for (let i = 0; i < 18; i++) {
      const sx = ((i * 97 + this.elapsedSec * this.blizzardWindX * 3.4) % (WORLD_W + 160) + WORLD_W + 160) % (WORLD_W + 160) - 80;
      const sy = (i * 53 + 28) % WORLD_H;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + this.windDirSign * 78, sy + 12);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawCanvasHudOverlay(ctx: CanvasRenderingContext2D): void {
    ctx.save();

    // Compact top-center live scoreboard directly on canvas
    const pillW = Math.min(264, this.viewW - 24);
    const pillH = 34;
    const px = (this.viewW - pillW) * 0.5;
    const py = 10;

    ctx.fillStyle = 'rgba(9, 20, 34, 0.78)';
    ctx.beginPath();
    ctx.roundRect(px, py, pillW, pillH, 17);
    ctx.fill();
    ctx.strokeStyle = 'rgba(56, 226, 212, 0.45)';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    const mins = Math.floor(Math.max(0, this.timeRemainingSec) / 60);
    const secs = Math.floor(Math.max(0, this.timeRemainingSec) % 60);
    const timeStr = `${mins}:${secs < 10 ? '0' : ''}${secs}`;

    ctx.font = '800 15px system-ui, -apple-system, sans-serif';
    ctx.textBaseline = 'middle';

    ctx.textAlign = 'right';
    ctx.fillStyle = '#4de8ff';
    ctx.fillText(`BLUE ${this.blueScore}`, px + pillW * 0.37, py + pillH * 0.5 + 1);

    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 13px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText(timeStr, px + pillW * 0.5, py + pillH * 0.5 + 1);

    ctx.textAlign = 'left';
    ctx.font = '800 15px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#ff6b6b';
    ctx.fillText(`${this.redScore} RED`, px + pillW * 0.63, py + pillH * 0.5 + 1);

    // Top-right mini kill feed (desktop/tablet)
    if (this.viewW >= 460 && this.killFeed.length > 0) {
      ctx.font = '600 11px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'right';
      const maxEntries = Math.min(3, this.killFeed.length);
      for (let i = 0; i < maxEntries; i++) {
        const line = this.killFeed[i];
        const y = 18 + i * 20;
        const w = ctx.measureText(line).width + 16;
        ctx.fillStyle = 'rgba(8, 18, 30, 0.62)';
        ctx.beginPath();
        ctx.roundRect(this.viewW - w - 10, y - 9, w, 17, 6);
        ctx.fill();
        ctx.fillStyle = '#e7f8ff';
        ctx.fillText(line, this.viewW - 18, y);
      }
    }

    // Respawn banner when player is frozen
    if (!this.player.alive && !this.matchOver) {
      const msg = `FROZEN · RESPAWN IN ${Math.max(0.1, this.player.respawnTimer).toFixed(1)}s`;
      ctx.fillStyle = 'rgba(7, 19, 34, 0.72)';
      ctx.beginPath();
      ctx.roundRect(this.viewW * 0.5 - 125, this.viewH * 0.5 - 22, 250, 44, 12);
      ctx.fill();
      ctx.strokeStyle = '#56c2ff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = '#dff8ff';
      ctx.font = '700 14px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(msg, this.viewW * 0.5, this.viewH * 0.5 + 1);
    }

    // Match over banner on canvas
    if (this.matchOver && this.matchResult) {
      ctx.fillStyle = 'rgba(6, 15, 28, 0.62)';
      ctx.fillRect(0, 0, this.viewW, this.viewH);
      ctx.textAlign = 'center';
      ctx.font = '900 30px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = this.matchResult.won ? '#58ffe8' : '#ff7b7b';
      ctx.fillText(
        this.matchResult.won ? 'VICTORY!' : 'MATCH OVER',
        this.viewW * 0.5,
        this.viewH * 0.44,
      );
      ctx.font = '700 15px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = '#eef9ff';
      ctx.fillText(
        `${this.blueScore} : ${this.redScore}  ·  +${this.matchResult.coinsEarned} COINS`,
        this.viewW * 0.5,
        this.viewH * 0.53,
      );
    }

    ctx.restore();
  }

  private drawCrosshair(ctx: CanvasRenderingContext2D): void {
    if (!this.hasMouseMoved || this.matchOver) return;
    const x = this.mouseCanvasX;
    const y = this.mouseCanvasY;
    const charge = this.player.charging ? clamp(this.player.chargeTime / MAX_CHARGE_SEC, 0, 1) : 0;

    ctx.save();
    ctx.strokeStyle = charge >= 0.8 ? '#ffe066' : '#38e2d4';
    ctx.lineWidth = 2;
    const r = 8 + charge * 6;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(x - r - 5, y);
    ctx.lineTo(x - r + 2, y);
    ctx.moveTo(x + r - 2, y);
    ctx.lineTo(x + r + 5, y);
    ctx.moveTo(x, y - r - 5);
    ctx.lineTo(x, y - r + 2);
    ctx.moveTo(x, y + r - 2);
    ctx.lineTo(x, y + r + 5);
    ctx.stroke();
    ctx.restore();
  }
}
