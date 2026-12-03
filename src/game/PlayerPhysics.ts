import {
  MAX_LATERAL,
  ROAD_HALF_WIDTH,
  RoadFrame,
  SHOULDER_HALF_WIDTH,
  getBoostPadInSlot,
  openWorldGroundY,
  roadForwardYaw,
  roadToWorldAbs,
  roadX,
  roadY,
  sampleRoadFrame,
  signedTrackDelta,
  wrapTrackS,
} from './RoadMath';
import { AVATAR_COUNT } from './PixelAvatars';
import { MELEE_BUFFER_SEC, SOLO_MELEE_REACH_BONUS, SoloSurvival } from './CombatFeel';
import {
  FallenCargo,
  RiderRenderState,
  TrafficCar,
  WAND_COLLAPSE_DURATION,
  WAND_SLOW_DURATION,
  WAND_SLOW_SPEED_MULT,
  WAND_STACK_THRESHOLD,
  WAND_STACK_WINDOW,
  WEAPONS,
  type WandHitResult,
  WeaponType,
} from './types';
import { DEFAULT_GARAGE_MODIFIERS, type GarageModifiers } from './GarageSystem';
import type { WeatherPhysicsMod } from './WeatherSystem';
import {
  BLOCK_SPEC_BY_ID,
  BlockType,
  VoxelVehicleImpact,
  VoxelWorld,
  wrapGridZ,
} from './VoxelWorld';
import { StaticObstacle, collectNearbyStaticObstacles } from './WorldObstacles';

export interface InputState {
  throttle: boolean;
  brake: boolean;
  left: boolean;
  right: boolean;
  analogSteer?: number;
  nitro: boolean;
  wheelie: boolean;
  attackLeft: boolean;
  attackRight: boolean;
  attackAuto: boolean;
  weaponSwitch?: WeaponType;
}

export type ParticleKind = 'spark' | 'smoke' | 'dust' | 'nitro' | 'crash' | 'water' | 'snow';

export interface PlayerCallbacks {
  onAttackSwing(side: 1 | 2, weapon: WeaponType): void;
  onMeleeContact?(side: 1 | 2, weapon: WeaponType): void;
  onPatrolMeleeContact?(side: 1 | 2, weapon: WeaponType, reach: number): boolean;
  onHitLanded(
    target: RiderRenderState,
    dmg: number,
    side: 1 | 2,
    weapon: WeaponType,
    knockX: number,
    ko: boolean
  ): void;
  onWheelieSlam?(charge: number, hitsCount: number): void;
  onWheelieSlamHit?(
    target: RiderRenderState,
    dmg: number,
    knockX: number,
    ko: boolean,
    charge: number
  ): void;
  onWheelieFlip?(): void;
  onBoostPad(): void;
  onNearMiss(): void;
  onCarHorn?(car: TrafficCar, distM: number): void;
  onCrash(): void;
  onLeaveTrack?(): void;
  onReturnTrack?(): void;
  onBlockEffect?(kind: 'block' | 'slow' | 'boost' | 'crash', blockType: BlockType): void;
  onVoxelImpact?(ev: VoxelVehicleImpact): void;
  onParticles(
    kind: ParticleKind,
    s: number,
    x: number,
    y: number,
    vs?: number
  ): void;
}

const TOP_SPEED_NORMAL = 58.0; // ~209 km/h
const TOP_SPEED_NITRO = 74.0; // ~266 km/h
const TOP_SPEED_BOOST = 78.0;
const TOP_SPEED_TURBO_SHIELD = 84.0; // ~302 km/h overdrive shield
const TOP_SPEED_OFFROAD = 37.0;
const WHEELIE_SPEED_BONUS = 8.5;
const WHEELIE_CHARGE_RATE = 1 / 1.55; // 0 -> 1.0 over ~1.55s
const WHEEL_RADIUS = 0.35;
const WIPEOUT_DURATION = 1.8;
const REMOUNT_INVULN = 1.8;
const SPAWN_INVULN = 1.6;
const GRAVITY = 25.0;
const HOP_VELOCITY = 8.4; // peak height ~1.41m
const COUNTER_STEER_MULTIPLIER = 1.65; // crisp snap responsiveness when reversing steer direction
const DRIFT_FX_MIN_SPEED = 32.0;
const DRIFT_FX_MIN_STEER = 0.65;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function isSlowVoxel(bt: BlockType): boolean {
  return bt === 1 || bt === 6;
}

function isSolidVoxel(bt: BlockType): boolean {
  return bt === 2 || bt === 3 || bt === 4 || bt === 5 || bt === 7 || bt === 8 || bt === 10;
}

export class PlayerPhysics {
  readonly state: RiderRenderState;

  private readonly input: InputState = {
    throttle: false,
    brake: false,
    left: false,
    right: false,
    nitro: false,
    wheelie: false,
    attackLeft: false,
    attackRight: false,
    attackAuto: false,
  };

  private readonly _frame: RoadFrame = {
    x: 0,
    y: 0,
    z: 0,
    tx: 0,
    ty: 0,
    tz: -1,
    rx: 1,
    ry: 0,
    rz: 0,
    ux: 0,
    uy: 1,
    uz: 0,
    curvature: 0,
    tangentLen: 1,
    bank: 0,
  };

  private readonly hitIdsThisSwing = new Set<string>();
  private readonly soloSurvival = new SoloSurvival();
  private hitPatrolThisSwing = false;

  private vy = 0;
  private hopCooldown = 0;
  private prevWheelieKey = false;
  private wheelieHoldTime = 0;
  private attackTimer = 0;
  private attackCooldown = 0;
  private bufferedAttackSide: 0 | 1 | 2 | null = null;
  private bufferedAttackTimer = 0;
  private prevAttackLeft = false;
  private prevAttackRight = false;
  private prevAttackAuto = false;
  private pendingSwingSide: 0 | 1 | 2 = 0;
  private lastAutoSide: 1 | 2 = 2;
  private nitroDepleted = false;
  private prevThrottle = false;
  private prevBrake = false;
  private prevNitroActive = false;
  private throttleKickTimer = 0;
  private brakeKickTimer = 0;
  private nitroKickTimer = 0;
  private smoothSteer = 0;
  private _landingImpulse = 0;
  private driftParticleTimer = 0;
  private driftFxToggle = false;
  private boostPadTimer = 0;
  private lastBoostSlot = -999;
  private particleTimer = 0;
  private railSparkTimer = 0;
  private blockHitCooldown = 0;
  private blockSlowFeedbackTimer = 0;
  private blockBoostFeedbackTimer = 0;
  private slowBlockTimer = 0;
  private asphaltBoostTimer = 0;
  private voxelSupportY = 0;
  private wandSlowTimer = 0;
  private wandCollapseTimer = 0;
  private wandCollapseElapsed = 0;
  private wandHitStacks = 0;
  private wandStackDecayTimer = 0;
  private speedMultiplier = 1.0;
  private garageMods: GarageModifiers = { ...DEFAULT_GARAGE_MODIFIERS };
  private unlockedWeapons: WeaponType[] = [0, 1, 2];

  // Open-world free-roam Euclidean pose
  private freeWx = 0;
  private freeWy = 0;
  private freeWs = 20;
  private freeYaw = 0;
  private freeRejoinCooldown = 0;
  private readonly _tmpAbs = { wx: 0, wy: 0, ws: 0 };
  private readonly _tmpPrevAbs = { wx: 0, wy: 0, ws: 0 };
  private readonly _nearbyObs: StaticObstacle[] = [];
  private readonly _carFrame: RoadFrame = {
    x: 0,
    y: 0,
    z: 0,
    tx: 0,
    ty: 0,
    tz: -1,
    rx: 1,
    ry: 0,
    rz: 0,
    ux: 0,
    uy: 1,
    uz: 0,
    curvature: 0,
    tangentLen: 1,
    bank: 0,
  };

  constructor(
    id: string,
    name: string,
    colorIdx: number,
    avatarIdx = 0,
    private readonly pickPatrolCounterSide?: (reach: number) => 0 | 1 | 2
  ) {
    this.state = {
      id,
      name,
      isLocal: true,
      isBot: false,
      colorIdx,
      avatarIdx: ((Math.trunc(avatarIdx) % AVATAR_COUNT) + AVATAR_COUNT) % AVATAR_COUNT,
      s: 20,
      x: 1.9,
      y: 0,
      speed: 14,
      vx: 0,
      lean: 0,
      hp: 100,
      maxHp: 100,
      nitro: 45,
      weapon: 0,
      attackSide: 0,
      attackPhase: 0,
      nitroActive: false,
      wheelie: 0,
      crashed: false,
      crashTimer: 0,
      braking: false,
      invulnTimer: 0,
      wheelAngle: 0,
      kos: 0,
      heldItem: null,
      heldItems: [],
      wheelieCharge: 0,
      magnetTimer: 0,
      turboShieldTimer: 0,
      spinOutTimer: 0,
      incomingLockName: null,
      freeRoam: false,
      heading: 0,
      onFoot: false,
      wandSlow: 0,
      wandCollapse: 0,
      wandCollapseElapsed: 0,
      wandHitStacks: 0,
    };
  }

  /**
   * Read-only normalized (0..1) landing squash impulse after hops & wheelie slams.
   * Smoothly decays over time so renderers can animate crisp suspension compression without Y snaps.
   */
  get landingImpulse(): number {
    return this._landingImpulse;
  }

  getMaxHp(): number {
    const raw = this.state.maxHp;
    return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 100;
  }

  setMaxHp(maxHp: number): void {
    const safeMax = Math.max(100, Math.round(Number.isFinite(maxHp) ? maxHp : 100));
    this.state.maxHp = safeMax;
    if (this.state.hp > safeMax) {
      this.state.hp = safeMax;
    }
  }

  setSpeedMultiplier(mul: number): void {
    this.speedMultiplier = Number.isFinite(mul) ? clamp(mul, 0.5, 2.5) : 1.0;
  }

  getSpeedMultiplier(): number {
    return this.speedMultiplier * this.garageMods.topSpeedMul;
  }

  setGarageModifiers(mods: GarageModifiers): void {
    this.garageMods = { ...mods };
    this.state.engineLevel = mods.engineLevel;
    this.state.nitroLevel = mods.nitroLevel;
    this.state.crashBarLevel = mods.crashBarLevel;
  }

  getGarageModifiers(): GarageModifiers {
    return this.garageMods;
  }

  setUnlockedWeapons(weapons: readonly WeaponType[]): void {
    const valid = weapons.filter((w) => w >= 0 && w < WEAPONS.length);
    this.unlockedWeapons = valid.length > 0 ? [...valid] : [0, 1, 2];
    if (!this.unlockedWeapons.includes(this.state.weapon)) {
      this.state.weapon = this.unlockedWeapons[0];
    }
  }

  getUnlockedWeapons(): readonly WeaponType[] {
    return this.unlockedWeapons;
  }

  private resetFeelTimers(): void {
    this.bufferedAttackSide = null;
    this.bufferedAttackTimer = 0;
    this.prevAttackLeft = false;
    this.prevAttackRight = false;
    this.prevAttackAuto = false;
    this.prevThrottle = false;
    this.prevBrake = false;
    this.prevNitroActive = false;
    this.throttleKickTimer = 0;
    this.brakeKickTimer = 0;
    this.nitroKickTimer = 0;
    this.smoothSteer = 0;
    this._landingImpulse = 0;
    this.driftParticleTimer = 0;
  }

  setInput(input: InputState): void {
    this.input.throttle = input.throttle;
    this.input.brake = input.brake;
    this.input.left = input.left;
    this.input.right = input.right;
    this.input.analogSteer = input.analogSteer ?? 0;
    this.input.nitro = input.nitro;
    this.input.wheelie = input.wheelie;
    this.input.attackLeft = input.attackLeft;
    this.input.attackRight = input.attackRight;
    this.input.attackAuto = input.attackAuto;
    this.input.weaponSwitch = input.weaponSwitch;

    if (input.weaponSwitch !== undefined) {
      this.cycleWeapon(input.weaponSwitch);
    }
  }

  cycleWeapon(next?: WeaponType): WeaponType {
    const pool = this.unlockedWeapons.length > 0 ? this.unlockedWeapons : ([0, 1, 2] as WeaponType[]);
    if (next !== undefined) {
      if (pool.includes(next)) {
        this.state.weapon = next;
      }
    } else {
      const idx = pool.indexOf(this.state.weapon);
      this.state.weapon = pool[(idx + 1) % pool.length];
    }
    return this.state.weapon;
  }

  spawnAt(s: number, x: number, speed: number): void {
    const st = this.state;
    st.s = Math.max(0, s);
    st.x = clamp(x, -ROAD_HALF_WIDTH + 1.0, ROAD_HALF_WIDTH - 1.0);
    st.y = 0;
    st.speed = Math.max(0, speed);
    st.vx = 0;
    st.lean = 0;
    st.hp = this.getMaxHp();
    st.crashed = false;
    st.crashTimer = 0;
    st.invulnTimer = SPAWN_INVULN;
    st.attackSide = 0;
    st.attackPhase = 0;
    st.nitroActive = false;
    st.wheelie = 0;
    st.wheelieCharge = 0;
    st.spinOutTimer = 0;
    st.braking = false;
    st.freeRoam = false;
    st.heading = 0;
    st.onFoot = false;
    st.worldX = undefined;
    st.worldY = undefined;
    st.worldS = undefined;
    st.worldVx = 0;
    st.worldVy = 0;
    st.worldVs = 0;

    this.vy = 0;
    this.hopCooldown = 0;
    this.prevWheelieKey = false;
    this.wheelieHoldTime = 0;
    this.attackTimer = 0;
    this.attackCooldown = 0;
    this.pendingSwingSide = 0;
    this.nitroDepleted = false;
    this.boostPadTimer = 0;
    this.lastBoostSlot = -999;
    this.freeRejoinCooldown = 0;
    this.blockHitCooldown = 0;
    this.blockSlowFeedbackTimer = 0;
    this.blockBoostFeedbackTimer = 0;
    this.slowBlockTimer = 0;
    this.asphaltBoostTimer = 0;
    this.voxelSupportY = 0;
    this.clearWandEffects();
    this.hitIdsThisSwing.clear();
    this.resetFeelTimers();
  }

  getWorldPose(): { wx: number; wy: number; ws: number; yaw: number } {
    const st = this.state;
    if (st.freeRoam || st.onFoot) {
      return { wx: this.freeWx, wy: this.freeWy, ws: this.freeWs, yaw: this.freeYaw };
    }
    const abs = roadToWorldAbs(st.s, st.x, st.y, this._tmpAbs);
    const yaw = roadForwardYaw(st.s);
    return { wx: abs.wx, wy: abs.wy, ws: abs.ws, yaw };
  }

  parkForDismount(): { wx: number; wy: number; ws: number; yaw: number } {
    const st = this.state;
    const pose = this.getWorldPose();
    this.freeWx = pose.wx;
    this.freeWy = Math.max(openWorldGroundY(pose.wx, pose.ws), pose.wy);
    this.freeWs = pose.ws;
    this.freeYaw = pose.yaw;

    st.onFoot = true;
    st.freeRoam = true;
    st.speed = 0;
    st.vx = 0;
    st.lean = 0.18; // parked kickstand lean
    st.nitroActive = false;
    st.braking = false;
    st.wheelie = 0;
    st.wheelieCharge = 0;
    st.spinOutTimer = 0;
    st.attackSide = 0;
    st.attackPhase = 0;
    st.crashed = false;
    st.crashTimer = 0;
    if (st.hp <= 0) st.hp = this.getMaxHp();
    st.heading = this.freeYaw;
    st.worldX = this.freeWx;
    st.worldY = this.freeWy;
    st.worldS = this.freeWs;
    st.worldVx = 0;
    st.worldVy = 0;
    st.worldVs = 0;
    st.s = this.freeWs;
    st.x = this.freeWx - roadX(this.freeWs);
    st.y = Math.max(0, this.freeWy - openWorldGroundY(this.freeWx, this.freeWs));
    this.vy = 0;
    this.prevWheelieKey = false;
    this.wheelieHoldTime = 0;
    this.attackTimer = 0;
    this.pendingSwingSide = 0;
    this.resetFeelTimers();
    return { wx: this.freeWx, wy: this.freeWy, ws: this.freeWs, yaw: this.freeYaw };
  }

  remountAt(wx: number, wy: number, ws: number, yaw: number): void {
    const st = this.state;
    this.freeWx = wx;
    this.freeWy = wy;
    this.freeWs = ws;
    this.freeYaw = yaw;
    this.freeRejoinCooldown = 0.35;

    st.onFoot = false;
    st.freeRoam = true;
    st.speed = 0;
    st.vx = 0;
    st.lean = 0;
    st.crashed = false;
    st.crashTimer = 0;
    st.spinOutTimer = 0;
    st.wheelie = 0;
    st.wheelieCharge = 0;
    st.attackSide = 0;
    st.attackPhase = 0;
    if (st.hp <= 0) {
      st.hp = this.getMaxHp();
      st.invulnTimer = Math.max(st.invulnTimer, 1.0);
    }
    st.heading = yaw;
    st.worldX = wx;
    st.worldY = wy;
    st.worldS = ws;
    st.worldVx = 0;
    st.worldVy = 0;
    st.worldVs = 0;
    st.s = ws;
    st.x = wx - roadX(ws);
    st.y = Math.max(0, wy - openWorldGroundY(wx, ws));
    this.vy = 0;
    this.prevWheelieKey = false;
    this.wheelieHoldTime = 0;
    this.attackTimer = 0;
    this.pendingSwingSide = 0;
    this.hitIdsThisSwing.clear();
    this.resetFeelTimers();
  }

  returnToTrack(): void {
    const st = this.state;
    const targetS = Math.max(0, st.freeRoam ? this.freeWs : st.s);
    this.spawnAt(targetS, 1.9, 18);
  }

  teleportToWorld(wx: number, ws: number, voxels?: VoxelWorld, headingRad?: number): void {
    if (!Number.isFinite(wx) || !Number.isFinite(ws)) return;
    const st = this.state;
    const targetWs = ws < 0 ? wrapTrackS(ws) : ws;
    const groundY = openWorldGroundY(wx, targetWs);
    let safeY = groundY;
    if (voxels) {
      safeY = Math.max(
        groundY,
        voxels.getSupportHeight(wx, targetWs, 0.48, 0.88, groundY + 64)
      );
      let guard = 0;
      while (guard < 32 && voxels.overlapsBox(wx, safeY + 0.08, targetWs, 0.45, 1.4, 0.45)) {
        safeY += 1.0;
        guard++;
      }
    }

    const lat = wx - roadX(targetWs);
    const roadBase = roadY(targetWs);
    const onRoad =
      headingRad === undefined &&
      Math.abs(lat) <= ROAD_HALF_WIDTH - 0.5 &&
      Math.abs(safeY - roadBase) < 1.5;
    const yaw =
      typeof headingRad === 'number' && Number.isFinite(headingRad)
        ? headingRad
        : roadForwardYaw(targetWs);

    // Clear crash, combat, wheelie, spin-out & transient input state cleanly
    st.crashed = false;
    st.crashTimer = 0;
    st.hp = this.getMaxHp();
    st.invulnTimer = Math.max(st.invulnTimer, 1.0);
    st.vx = 0;
    st.lean = 0;
    st.braking = false;
    st.nitroActive = false;
    st.wheelie = 0;
    st.wheelieCharge = 0;
    st.spinOutTimer = 0;
    st.attackSide = 0;
    st.attackPhase = 0;
    st.incomingLockName = null;
    st.onFoot = false;

    this.vy = 0;
    this.hopCooldown = 0;
    this.prevWheelieKey = false;
    this.wheelieHoldTime = 0;
    this.attackTimer = 0;
    this.attackCooldown = 0;
    this.pendingSwingSide = 0;
    this.nitroDepleted = false;
    this.boostPadTimer = 0;
    this.particleTimer = 0;
    this.railSparkTimer = 0;
    this.blockHitCooldown = 0;
    this.blockSlowFeedbackTimer = 0;
    this.blockBoostFeedbackTimer = 0;
    this.slowBlockTimer = 0;
    this.asphaltBoostTimer = 0;
    this.voxelSupportY = 0;
    this.clearWandEffects();
    this.hitIdsThisSwing.clear();
    this.resetFeelTimers();

    // Prevent stale held/tapped controls from firing on the post-teleport frame
    this.input.brake = false;
    this.input.wheelie = false;
    this.input.attackLeft = false;
    this.input.attackRight = false;
    this.input.attackAuto = false;

    this.freeWx = wx;
    this.freeWy = safeY;
    this.freeWs = targetWs;
    this.freeYaw = yaw;
    this.freeRejoinCooldown = 0.6;

    st.worldX = wx;
    st.worldY = safeY;
    st.worldS = targetWs;
    st.worldVx = 0;
    st.worldVy = 0;
    st.worldVs = 0;
    st.s = targetWs;

    if (onRoad) {
      st.freeRoam = false;
      st.heading = 0;
      st.x = clamp(lat, -ROAD_HALF_WIDTH + 0.8, ROAD_HALF_WIDTH - 0.8);
      st.y = Math.max(0, safeY - roadBase);
      st.speed = 14;
    } else {
      st.freeRoam = true;
      st.heading = yaw;
      st.x = lat;
      st.y = Math.max(0, safeY - groundY);
      st.speed = 0;
    }
  }

  private enterFreeRoam(cb: PlayerCallbacks): void {
    const st = this.state;
    const abs = roadToWorldAbs(st.s, st.x, st.y, this._tmpAbs);
    const roadYaw = roadForwardYaw(st.s);
    const slipYaw = Math.atan2(-st.vx, Math.max(10, st.speed));
    this.freeWx = abs.wx;
    this.freeWy = abs.wy;
    this.freeWs = abs.ws;
    this.freeYaw = roadYaw + clamp(slipYaw, -0.75, 0.75);
    this.freeRejoinCooldown = 0.85;

    st.freeRoam = true;
    st.heading = this.freeYaw;
    st.worldX = this.freeWx;
    st.worldY = this.freeWy;
    st.worldS = this.freeWs;
    st.worldVx = -Math.sin(this.freeYaw) * st.speed;
    st.worldVy = this.vy;
    st.worldVs = Math.cos(this.freeYaw) * st.speed;
    st.s = this.freeWs;
    st.x = this.freeWx - roadX(this.freeWs);
    st.y = Math.max(0, this.freeWy - openWorldGroundY(this.freeWx, this.freeWs));
    cb.onLeaveTrack?.();
  }

  activateTurboShield(duration = 3.5): void {
    this.state.nitro = 100;
    this.state.turboShieldTimer = Math.max(this.state.turboShieldTimer, duration);
    this.state.spinOutTimer = 0;
    this.clearWandEffects();
  }

  isWandCollapsed(): boolean {
    return this.wandCollapseTimer > 0;
  }

  clearWandEffects(): void {
    this.wandSlowTimer = 0;
    this.wandCollapseTimer = 0;
    this.wandCollapseElapsed = 0;
    this.wandHitStacks = 0;
    this.wandStackDecayTimer = 0;
    this.syncWandStateToRender();
  }

  private syncWandStateToRender(): void {
    const st = this.state;
    st.wandSlow = this.wandSlowTimer > 0 ? clamp(this.wandSlowTimer / WAND_SLOW_DURATION, 0, 1) : 0;
    st.wandCollapse =
      this.wandCollapseTimer > 0 ? clamp(this.wandCollapseTimer / WAND_COLLAPSE_DURATION, 0, 1) : 0;
    st.wandCollapseElapsed =
      this.wandCollapseTimer > 0 ? clamp(this.wandCollapseElapsed, 0, WAND_COLLAPSE_DURATION) : 0;
    st.wandHitStacks = this.wandHitStacks;
  }

  private stepWandTimers(step: number): void {
    if (this.wandCollapseTimer > 0) {
      this.wandCollapseTimer = Math.max(0, this.wandCollapseTimer - step);
      this.wandCollapseElapsed = Math.min(WAND_COLLAPSE_DURATION, this.wandCollapseElapsed + step);
      if (this.wandCollapseTimer <= 0) {
        this.wandCollapseElapsed = 0;
      }
    } else {
      this.wandCollapseElapsed = 0;
      if (this.wandSlowTimer > 0) {
        this.wandSlowTimer = Math.max(0, this.wandSlowTimer - step);
      }
      if (this.wandStackDecayTimer > 0) {
        this.wandStackDecayTimer = Math.max(0, this.wandStackDecayTimer - step);
        if (this.wandStackDecayTimer <= 0) {
          this.wandHitStacks = 0;
        }
      }
    }
    this.syncWandStateToRender();
  }

  applyWandHit(knockX = 0): WandHitResult {
    const st = this.state;
    if (st.crashed || st.invulnTimer > 0 || st.turboShieldTimer > 0) {
      return {
        applied: false,
        ignoredBecauseCollapsed: false,
        stacks: this.wandHitStacks,
        triggeredCollapse: false,
      };
    }
    if (this.wandCollapseTimer > 0) {
      return {
        applied: false,
        ignoredBecauseCollapsed: true,
        stacks: 0,
        triggeredCollapse: false,
      };
    }

    this.wandHitStacks = Math.min(WAND_STACK_THRESHOLD, this.wandHitStacks + 1);
    this.wandStackDecayTimer = WAND_STACK_WINDOW;

    if (!st.onFoot) {
      st.vx = clamp(st.vx + knockX * 0.45, -18, 18);
      st.speed = Math.max(0, st.speed * 0.85);
    }

    if (this.wandHitStacks >= WAND_STACK_THRESHOLD) {
      this.wandHitStacks = 0;
      this.wandStackDecayTimer = 0;
      this.wandSlowTimer = 0;
      this.wandCollapseTimer = WAND_COLLAPSE_DURATION;
      this.wandCollapseElapsed = 0;
      st.nitroActive = false;
      st.wheelie = 0;
      st.wheelieCharge = 0;
      st.attackSide = 0;
      st.attackPhase = 0;
      this.attackTimer = 0;
      this.pendingSwingSide = 0;
      this.bufferedAttackSide = null;
      this.bufferedAttackTimer = 0;
      this.syncWandStateToRender();
      return {
        applied: true,
        ignoredBecauseCollapsed: false,
        stacks: WAND_STACK_THRESHOLD,
        triggeredCollapse: true,
      };
    }

    this.wandSlowTimer = WAND_SLOW_DURATION;
    this.syncWandStateToRender();
    return {
      applied: true,
      ignoredBecauseCollapsed: false,
      stacks: this.wandHitStacks,
      triggeredCollapse: false,
    };
  }

  activateMagnet(duration = 5.0): void {
    this.state.magnetTimer = Math.max(this.state.magnetTimer, duration);
  }

  applySpinOut(duration = 1.3, dmg = 22, soloAssist = false): boolean {
    const st = this.state;
    if (!this.canTakeCombatHit()) return false;
    if (soloAssist) dmg = this.soloSurvival.damage(st.hp, this.getMaxHp(), dmg);
    if (st.onFoot) {
      st.spinOutTimer = Math.max(st.spinOutTimer, duration);
      st.hp = Math.max(0, st.hp - dmg);
      if (st.hp <= 0) {
        st.hp = 0;
        st.spinOutTimer = 0;
        st.invulnTimer = REMOUNT_INVULN;
        return true;
      }
      return false;
    }
    st.spinOutTimer = Math.max(st.spinOutTimer, duration);
    st.wheelieCharge = 0;
    st.wheelie = 0;
    st.speed = Math.max(10, st.speed * 0.62);
    st.hp = Math.max(0, st.hp - dmg);
    if (st.hp <= 0) {
      this.startCrash(st.vx >= 0 ? 8 : -8);
      return true;
    }
    return false;
  }

  applyPoliceDrag(dt: number, shoveX: number): boolean {
    const st = this.state;
    if (st.onFoot || st.crashed || st.turboShieldTimer > 0) return false;
    st.speed = Math.max(11, st.speed * Math.exp(-1.55 * dt));
    st.vx = clamp(st.vx + shoveX * dt, -16, 16);
    return true;
  }

  queueAttack(side: 0 | 1 | 2): void {
    if (this.state.crashed || this.state.onFoot || this.wandCollapseTimer > 0) return;
    this.bufferedAttackSide = side;
    this.bufferedAttackTimer = MELEE_BUFFER_SEC;
  }

  clearAttackBuffer(): void {
    this.bufferedAttackSide = null;
    this.bufferedAttackTimer = 0;
  }

  triggerAttack(side: 0 | 1 | 2, targets: RiderRenderState[]): void {
    const st = this.state;
    if (st.crashed || st.onFoot || this.wandCollapseTimer > 0) return;
    if (st.attackSide !== 0 || this.attackCooldown > 0) {
      this.queueAttack(side);
      return;
    }

    this.clearAttackBuffer();

    const spec = WEAPONS[st.weapon];
    let chosenSide = side;
    if (!chosenSide) chosenSide = this.pickPatrolCounterSide?.(spec.reach) ?? 0;
    if (!chosenSide) {
      // Auto-pick nearest live rider on left or right if there's no counter target.
      let bestDistSq = Infinity;
      let bestSide: 0 | 1 | 2 = 0;
      const maxLat = spec.reach + 1.4;

      const fwdX = st.freeRoam ? -Math.sin(this.freeYaw) : 0;
      const fwdS = st.freeRoam ? Math.cos(this.freeYaw) : 1;
      const rightX = st.freeRoam ? Math.cos(this.freeYaw) : 1;
      const rightS = st.freeRoam ? Math.sin(this.freeYaw) : 0;

      for (let i = 0; i < targets.length; i++) {
        const t = targets[i];
        if (t.id === st.id || t.crashed) continue;
        let ds: number;
        let dx: number;
        const tWs =
          t.onFoot && t.footWs !== undefined
            ? t.footWs
            : t.freeRoam && t.worldS !== undefined
              ? t.worldS
              : t.s;
        const tWx =
          t.onFoot && t.footWx !== undefined
            ? t.footWx
            : t.freeRoam && t.worldX !== undefined
              ? t.worldX
              : roadX(tWs) + t.x;
        if (st.freeRoam) {
          const dwx = tWx - this.freeWx;
          const dws = signedTrackDelta(tWs, this.freeWs);
          ds = dwx * fwdX + dws * fwdS;
          dx = dwx * rightX + dws * rightS;
        } else {
          ds = signedTrackDelta(tWs, st.s);
          dx = (tWx - roadX(tWs)) - st.x;
        }
        if (ds < -4.2 || ds > 4.2) continue;
        const absDx = Math.abs(dx);
        if (absDx > maxLat) continue;
        const d2 = ds * ds + dx * dx;
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          bestSide = dx < 0 ? 1 : 2;
        }
      }

      if (bestSide !== 0) {
        chosenSide = bestSide;
      } else {
        chosenSide = this.lastAutoSide === 1 ? 2 : 1;
      }
    }
    if (side === 0) this.lastAutoSide = chosenSide;

    st.attackSide = chosenSide;
    st.attackPhase = 0;
    this.attackTimer = 0;
    this.attackCooldown = spec.cooldown;
    this.hitIdsThisSwing.clear();
    this.hitPatrolThisSwing = false;
    this.pendingSwingSide = chosenSide;
  }

  canTakeCombatHit(): boolean {
    const st = this.state;
    return !st.crashed && st.invulnTimer <= 0 && st.turboShieldTimer <= 0;
  }

  applyExternalHit(dmg: number, knockX: number, forceKo: boolean, soloAssist = false): boolean {
    const st = this.state;
    if (!this.canTakeCombatHit()) return false;

    const armored = dmg <= 0 ? 0 : Math.max(1, Math.round(dmg * this.garageMods.damageTakenMul));
    const effectiveDmg = soloAssist && !forceKo ? this.soloSurvival.damage(st.hp, this.getMaxHp(), armored) : armored;
    if (st.onFoot) {
      if (effectiveDmg > 0) {
        st.hp = Math.max(0, st.hp - effectiveDmg);
      }
      if (forceKo || (effectiveDmg > 0 && st.hp <= 0)) {
        st.hp = 0;
        st.spinOutTimer = 0;
        st.invulnTimer = REMOUNT_INVULN;
        return true;
      }
      return false;
    }

    if (effectiveDmg > 0) {
      st.hp = Math.max(0, st.hp - effectiveDmg);
    }
    st.vx = clamp(st.vx + knockX * (1 - this.garageMods.crashBarLevel * 0.08), -24, 24);
    st.speed = Math.max(10, st.speed * 0.9);

    if (forceKo || (effectiveDmg > 0 && st.hp <= 0)) {
      this.startCrash(knockX);
      return true;
    }
    return false;
  }

  private startCrash(knockX: number): void {
    const st = this.state;
    st.crashed = true;
    st.crashTimer = 0;
    st.hp = 0;
    st.nitroActive = false;
    st.wheelie = 0;
    st.wheelieCharge = 0;
    st.spinOutTimer = 0;
    st.braking = false;
    st.attackSide = 0;
    st.attackPhase = 0;
    st.vx = clamp(knockX !== 0 ? knockX : st.vx >= 0 ? 6.5 : -6.5, -18, 18);
    this.vy = 0;
    this.wheelieHoldTime = 0;
    this.attackTimer = 0;
    this.pendingSwingSide = 0;
    this.boostPadTimer = 0;
    this.slowBlockTimer = 0;
    this.asphaltBoostTimer = 0;
    this.voxelSupportY = 0;
    this.clearWandEffects();
    this.hitIdsThisSwing.clear();
    this.resetFeelTimers();
  }

  update(
    dt: number,
    targets: RiderRenderState[],
    traffic: TrafficCar[],
    cb: PlayerCallbacks,
    fallenCargo?: readonly FallenCargo[],
    weatherMod?: WeatherPhysicsMod,
    voxels?: VoxelWorld,
    extraStaticObstacles?: readonly StaticObstacle[],
    soloAssist = false
  ): void {
    const step = dt > 0.05 ? 0.05 : dt < 0.0001 ? 0.0001 : dt;
    const st = this.state;
    const inp = this.input;

    if (st.onFoot) {
      if (st.invulnTimer > 0) {
        st.invulnTimer = Math.max(0, st.invulnTimer - step);
      }
      if (st.magnetTimer > 0) {
        st.magnetTimer = Math.max(0, st.magnetTimer - step);
      }
      if (st.turboShieldTimer > 0) {
        st.turboShieldTimer = Math.max(0, st.turboShieldTimer - step);
        st.nitro = 100;
      }
      if (st.spinOutTimer > 0) {
        st.spinOutTimer = Math.max(0, st.spinOutTimer - step);
      }
      if (st.crashed) {
        st.crashed = false;
        st.crashTimer = 0;
      }
      if (st.hp <= 0 && st.invulnTimer <= 0) {
        st.hp = this.getMaxHp();
      }
      return;
    }

    if (st.freeRoam) {
      this.updateFreeRoam(step, targets, traffic, cb, fallenCargo, weatherMod, voxels, extraStaticObstacles, soloAssist);
      return;
    }

    if (st.invulnTimer > 0) {
      st.invulnTimer = Math.max(0, st.invulnTimer - step);
    }
    if (st.magnetTimer > 0) {
      st.magnetTimer = Math.max(0, st.magnetTimer - step);
    }
    if (st.turboShieldTimer > 0) {
      st.turboShieldTimer = Math.max(0, st.turboShieldTimer - step);
      st.nitro = 100;
    }
    if (st.spinOutTimer > 0) {
      st.spinOutTimer = Math.max(0, st.spinOutTimer - step);
    }
    if (this.attackCooldown > 0) {
      this.attackCooldown = Math.max(0, this.attackCooldown - step);
    }
    if (this.bufferedAttackTimer > 0) {
      this.bufferedAttackTimer = Math.max(0, this.bufferedAttackTimer - step);
      if (this.bufferedAttackTimer <= 0) {
        this.bufferedAttackSide = null;
      }
    }
    if (this.throttleKickTimer > 0) {
      this.throttleKickTimer = Math.max(0, this.throttleKickTimer - step);
    }
    if (this.brakeKickTimer > 0) {
      this.brakeKickTimer = Math.max(0, this.brakeKickTimer - step);
    }
    if (this.nitroKickTimer > 0) {
      this.nitroKickTimer = Math.max(0, this.nitroKickTimer - step);
    }
    if (this._landingImpulse > 0) {
      this._landingImpulse *= Math.exp(-10.5 * step);
      if (this._landingImpulse < 0.005) this._landingImpulse = 0;
    }
    if (this.hopCooldown > 0) {
      this.hopCooldown = Math.max(0, this.hopCooldown - step);
    }
    if (this.boostPadTimer > 0) {
      this.boostPadTimer = Math.max(0, this.boostPadTimer - step);
    }
    if (this.railSparkTimer > 0) {
      this.railSparkTimer = Math.max(0, this.railSparkTimer - step);
    }
    if (this.blockHitCooldown > 0) {
      this.blockHitCooldown = Math.max(0, this.blockHitCooldown - step);
    }
    if (this.blockSlowFeedbackTimer > 0) {
      this.blockSlowFeedbackTimer = Math.max(0, this.blockSlowFeedbackTimer - step);
    }
    if (this.blockBoostFeedbackTimer > 0) {
      this.blockBoostFeedbackTimer = Math.max(0, this.blockBoostFeedbackTimer - step);
    }
    if (this.slowBlockTimer > 0) {
      this.slowBlockTimer = Math.max(0, this.slowBlockTimer - step);
    }
    if (this.asphaltBoostTimer > 0) {
      this.asphaltBoostTimer = Math.max(0, this.asphaltBoostTimer - step);
    }
    this.stepWandTimers(step);

    sampleRoadFrame(st.s, this._frame);

    // Handle wipeout tumble & auto-remount
    if (st.crashed) {
      st.crashTimer += step;
      st.speed = Math.max(0, st.speed - 28.0 * step);
      st.vx *= Math.exp(-3.2 * step);
      st.s += (st.speed / this._frame.tangentLen) * step;
      st.x += st.vx * step;
      st.y = Math.max(0, st.y - 8.0 * step);

      if (Math.abs(st.x) > MAX_LATERAL) {
        st.x = Math.sign(st.x) * MAX_LATERAL;
        st.vx *= -0.45;
      }

      this.particleTimer += step;
      if (st.speed > 6 && this.particleTimer >= 0.06) {
        this.particleTimer = 0;
        cb.onParticles('spark', st.s, st.x, 0.25, st.speed * 0.35);
      }

      if (st.crashTimer >= WIPEOUT_DURATION * this.garageMods.crashRecoveryMul) {
        st.crashed = false;
        st.crashTimer = 0;
        st.hp = this.getMaxHp();
        st.invulnTimer = REMOUNT_INVULN;
        st.y = 0;
        st.vx = 0;
        st.lean = 0;
        st.speed = Math.max(16, st.speed);
        st.x = clamp(st.x, -ROAD_HALF_WIDTH + 1.2, ROAD_HALF_WIDTH - 1.2);
        this.vy = 0;
        this.resetFeelTimers();
      }
      return;
    }

    // Handle AV wand 3.0s limp collapse while riding on highway: lock throttle/boost/attack & smoothly stop
    if (this.wandCollapseTimer > 0) {
      st.nitroActive = false;
      st.wheelieCharge = 0;
      st.wheelie = Math.max(0, st.wheelie - 6.0 * step);
      st.attackSide = 0;
      st.attackPhase = 0;
      this.attackTimer = 0;
      this.pendingSwingSide = 0;
      this.bufferedAttackSide = null;
      this.bufferedAttackTimer = 0;
      st.braking = st.speed > 0.5;
      st.speed = Math.max(0, st.speed - 28.0 * step);
      st.vx *= Math.exp(-7.0 * step);
      st.lean *= Math.exp(-6.0 * step);
      if (st.y > 0 || this.vy > 0) {
        st.y += this.vy * step;
        this.vy -= GRAVITY * step;
        if (st.y <= 0) {
          st.y = 0;
          this.vy = 0;
        }
      }
      const prevS = st.s;
      const prevX = st.x;
      st.s += (st.speed / this._frame.tangentLen) * step;
      st.x = clamp(st.x + st.vx * step, -MAX_LATERAL, MAX_LATERAL);
      st.wheelAngle = (st.wheelAngle + (st.speed / WHEEL_RADIUS) * step) % (Math.PI * 2);
      if (voxels && voxels.getBlockCount() > 0) {
        this.handleHighwayVoxels(step, prevS, prevX, cb, voxels);
      }
      return;
    }

    // Buffer melee input rising edges from InputState when clicked slightly before cooldown finishes
    const atkLeftPressed = inp.attackLeft && !this.prevAttackLeft;
    const atkRightPressed = inp.attackRight && !this.prevAttackRight;
    const atkAutoPressed = inp.attackAuto && !this.prevAttackAuto;
    this.prevAttackLeft = inp.attackLeft;
    this.prevAttackRight = inp.attackRight;
    this.prevAttackAuto = inp.attackAuto;

    if (st.attackSide !== 0 || this.attackCooldown > 0) {
      if (atkLeftPressed) {
        this.bufferedAttackSide = 1;
        this.bufferedAttackTimer = MELEE_BUFFER_SEC;
      } else if (atkRightPressed) {
        this.bufferedAttackSide = 2;
        this.bufferedAttackTimer = MELEE_BUFFER_SEC;
      } else if (atkAutoPressed) {
        this.bufferedAttackSide = 0;
        this.bufferedAttackTimer = MELEE_BUFFER_SEC;
      }
    }

    // Trigger attacks from buffered click or held/tapped inputs immediately when ready
    if (st.attackSide === 0 && this.attackCooldown <= 0) {
      if (this.bufferedAttackTimer > 0 && this.bufferedAttackSide !== null) {
        const bufferedSide = this.bufferedAttackSide;
        this.bufferedAttackSide = null;
        this.bufferedAttackTimer = 0;
        this.triggerAttack(bufferedSide, targets);
      } else if (inp.attackLeft) {
        this.triggerAttack(1, targets);
      } else if (inp.attackRight) {
        this.triggerAttack(2, targets);
      } else if (inp.attackAuto) {
        this.triggerAttack(0, targets);
      }
    }

    if (this.pendingSwingSide !== 0) {
      const swingSide = this.pendingSwingSide;
      this.pendingSwingSide = 0;
      cb.onAttackSwing(swingSide, st.weapon);
    }

    // Nitro logic with anti-sputter lock
    if (st.nitro <= 0.1) {
      this.nitroDepleted = true;
    } else if (st.nitro >= 8) {
      this.nitroDepleted = false;
    }

    const wantsNitro = inp.nitro && !inp.brake && !this.nitroDepleted && st.nitro > 0.5;
    if (wantsNitro && !this.prevNitroActive) {
      this.nitroKickTimer = 0.24;
    }
    if (inp.throttle && !this.prevThrottle && !inp.brake) {
      this.throttleKickTimer = 0.16;
    }
    if (inp.brake && !this.prevBrake && st.speed > 4.0) {
      this.brakeKickTimer = 0.14;
      this.nitroKickTimer = 0;
      this.throttleKickTimer = 0;
    }
    this.prevNitroActive = wantsNitro;
    this.prevThrottle = inp.throttle;
    this.prevBrake = inp.brake;

    st.nitroActive = wantsNitro;
    if (st.nitroActive) {
      st.nitro = Math.max(0, st.nitro - 24.0 * this.garageMods.nitroDrainMul * step);
    } else if (st.speed > 26) {
      st.nitro = Math.min(100, st.nitro + 2.2 * this.garageMods.nitroRegenMul * step);
    }

    // Wheelie charge boost + charge-slam + over-wheelie flip + short-tap hop (Space)
    const wheeliePressed = inp.wheelie && st.spinOutTimer <= 0;
    const grounded = st.y <= this.voxelSupportY + 0.05 && this.vy <= 0;

    if (wheeliePressed && grounded && !inp.brake && st.speed > 7.5) {
      this.wheelieHoldTime += step;
      st.wheelieCharge = Math.min(1.0, st.wheelieCharge + WHEELIE_CHARGE_RATE * step);
      if (st.turboShieldTimer > 0 && st.wheelieCharge > 0.94) {
        st.wheelieCharge = 0.94;
      }
      st.wheelie += (Math.max(0.45, st.wheelieCharge) - st.wheelie) * (1 - Math.exp(-12.0 * step));

      // Over-wheelie flip crash if held past 100%!
      if (st.wheelieCharge >= 1.0) {
        this.prevWheelieKey = false;
        this.startCrash(st.vx >= 0 ? 5.5 : -5.5);
        cb.onWheelieFlip?.();
        cb.onCrash();
        cb.onParticles('crash', st.s, st.x, 0.85, st.speed * 0.32);
        return;
      }
    } else if (!wheeliePressed && this.prevWheelieKey) {
      if (this.wheelieHoldTime < 0.2 && grounded && this.hopCooldown <= 0 && st.spinOutTimer <= 0) {
        // Short tap Space (< 0.2s) -> crisp hop to dodge bananas/traps/snipers!
        this.vy = HOP_VELOCITY;
        st.y = Math.max(st.y, this.voxelSupportY) + 0.01;
        st.speed = Math.min(TOP_SPEED_TURBO_SHIELD * this.speedMultiplier, st.speed + 2.2);
        st.wheelieCharge = 0;
      } else if (st.wheelieCharge >= 0.32 && grounded) {
        // Charge-Slam Attack! Slam front wheel down with tactile squash recovery
        const charge = st.wheelieCharge;
        st.wheelieCharge = 0;
        st.wheelie *= 0.22; // smooth fork-compression follow-through instead of jarring snap
        this._landingImpulse = Math.max(this._landingImpulse, clamp(0.48 + charge * 0.52, 0.48, 1.0));
        this.hopCooldown = 0.2;
        // Stylish charged wheelie slam recharges nitro to fuel highway skills & boost!
        st.nitro = Math.min(100, st.nitro + Math.round(6 + charge * 10));

        cb.onParticles('spark', st.s + 1.0, st.x - 1.2, 0.2, st.speed * 0.45);
        cb.onParticles('spark', st.s + 1.0, st.x + 1.2, 0.2, st.speed * 0.45);

        let slamHits = 0;
        for (let i = 0; i < targets.length; i++) {
          const t = targets[i];
          if (t.id === st.id || t.crashed || t.invulnTimer > 0 || t.turboShieldTimer > 0) continue;
          const ds = signedTrackDelta(t.s, st.s);
          if (ds < -2.2 || ds > 4.4) continue;
          if (Math.abs(t.x - st.x) >= 2.9) continue;

          const dmg = Math.round(28 + charge * 34);
          const knockDir = t.x >= st.x ? 1 : -1;
          const knockX = knockDir * (12.0 + charge * 8.0);
          const ko = charge > 0.78 || t.hp - dmg <= 0;
          if (ko) {
            st.kos += 1;
            st.nitro = Math.min(100, st.nitro + 36);
          } else {
            st.nitro = Math.min(100, st.nitro + 18);
          }
          slamHits++;
          cb.onWheelieSlamHit?.(t, dmg, knockX, ko, charge);
          cb.onParticles('spark', t.s, t.x, 0.85, st.speed * 0.45);
        }
        cb.onWheelieSlam?.(charge, slamHits);
      } else {
        st.wheelieCharge = 0;
      }
      this.wheelieHoldTime = 0;
    } else if (!wheeliePressed) {
      this.wheelieHoldTime = 0;
      st.wheelieCharge = Math.max(0, st.wheelieCharge - step * 3.5);
    }
    this.prevWheelieKey = wheeliePressed;

    if (st.y > 0 || this.vy > 0) {
      const prevVy = this.vy;
      st.y += this.vy * step;
      this.vy -= GRAVITY * step;
      if (st.y <= 0) {
        st.y = 0;
        this.vy = 0;
        this.hopCooldown = 0.18;
        const impactSpeed = Math.max(0, -prevVy);
        if (impactSpeed > 1.8) {
          this._landingImpulse = Math.max(
            this._landingImpulse,
            clamp(impactSpeed / 10.5, 0.22, 1.0)
          );
          if (
            impactSpeed > 3.2 &&
            !inp.brake &&
            (inp.throttle || st.nitroActive) &&
            st.spinOutTimer <= 0
          ) {
            // Subtle traction boost kick on clean hop touchdown
            st.speed = Math.min(TOP_SPEED_TURBO_SHIELD * this.speedMultiplier, st.speed + 1.5);
          }
        }
        if (st.speed > 16 || impactSpeed > 4.5) {
          cb.onParticles('dust', st.s - 0.5, st.x, 0.12, st.speed * 0.25);
        }
      }
      const airAboveSupport = Math.max(0, st.y - this.voxelSupportY);
      if (airAboveSupport > 0.12 || this.vy > 0) {
        const airPitch = this.vy > 0 ? 1.0 : clamp(airAboveSupport / 1.1, 0.15, 0.85);
        st.wheelie += (airPitch - st.wheelie) * (1 - Math.exp(-14.0 * step));
      } else if (!wheeliePressed) {
        st.wheelie += (0 - st.wheelie) * (1 - Math.exp(-13.5 * step));
      }
    } else if (!wheeliePressed) {
      st.wheelie += (0 - st.wheelie) * (1 - Math.exp(-13.5 * step));
    }

    // Longitudinal acceleration / braking / off-road drag / wheelie boost / turbo shield
    const spdMul = this.speedMultiplier * this.garageMods.topSpeedMul;
    const accelGarageMul = this.speedMultiplier * this.garageMods.accelMul;
    const onShoulder = Math.abs(st.x) > ROAD_HALF_WIDTH && st.y < 0.2;
    const wheelieBoosting = st.wheelieCharge > 0.12 && !onShoulder;
    const wheelieBonus = wheelieBoosting ? WHEELIE_SPEED_BONUS : 0;
    let topSpeed = TOP_SPEED_NORMAL + wheelieBonus;
    if (st.turboShieldTimer > 0) {
      topSpeed = TOP_SPEED_TURBO_SHIELD;
    } else if (this.boostPadTimer > 0) {
      topSpeed = TOP_SPEED_BOOST + wheelieBonus * 0.5;
    } else if (st.nitroActive) {
      topSpeed = TOP_SPEED_NITRO + wheelieBonus * 0.5;
    } else if (onShoulder) {
      topSpeed = TOP_SPEED_OFFROAD * this.garageMods.offroadSpeedMul;
    }
    if (this.asphaltBoostTimer > 0) {
      topSpeed *= 1.12;
    }
    topSpeed *= spdMul;
    if (this.slowBlockTimer > 0 && st.turboShieldTimer <= 0) {
      topSpeed = Math.min(topSpeed, 26.0 * spdMul);
    }
    if (st.spinOutTimer > 0) {
      topSpeed = Math.min(topSpeed, 22.0);
    }
    if (this.wandSlowTimer > 0 && st.turboShieldTimer <= 0) {
      topSpeed *= WAND_SLOW_SPEED_MULT;
    }

    st.braking = inp.brake && st.speed > 0.5;

    const weatherGrip = Math.min(1.0, (weatherMod ? weatherMod.grip : 1.0) + this.garageMods.weatherGripBonus);
    const weatherBrake = weatherMod ? weatherMod.brakeMul : 1.0;
    const weatherWindX = weatherMod ? weatherMod.windX : 0;

    if (st.spinOutTimer > 0) {
      st.speed = Math.max(10, st.speed - 22.0 * step);
    } else if (inp.brake) {
      const brakeBite = 1.0 + 0.32 * (this.brakeKickTimer / 0.14);
      st.speed = Math.max(0, st.speed - 44.0 * brakeBite * weatherBrake * step);
    } else if (inp.throttle || st.nitroActive || this.boostPadTimer > 0 || st.turboShieldTimer > 0) {
      const speedRatio = clamp(st.speed / topSpeed, 0, 1.2);
      let accel = 29.0 * (1.14 - 0.68 * Math.pow(Math.min(1, speedRatio), 0.88));
      if (this.throttleKickTimer > 0 && inp.throttle) {
        accel += 9.5 * (this.throttleKickTimer / 0.16);
      }
      if (wheelieBoosting) accel *= 1.18;
      if (st.nitroActive) {
        const nitroCurve = 22.0 + 8.0 * (1.0 - clamp(st.speed / (TOP_SPEED_NITRO * spdMul), 0, 1));
        const nitroKick = this.nitroKickTimer > 0 ? 18.0 * (this.nitroKickTimer / 0.24) : 0;
        accel += nitroCurve + nitroKick;
      }
      if (this.boostPadTimer > 0) accel += 26.0;
      if (st.turboShieldTimer > 0) accel += 36.0;
      if (onShoulder && !st.nitroActive && st.turboShieldTimer <= 0) accel *= 0.55;
      if (this.wandSlowTimer > 0 && st.turboShieldTimer <= 0) accel *= 0.65;
      accel *= accelGarageMul;

      if (st.speed < topSpeed) {
        st.speed = Math.min(topSpeed, st.speed + accel * step);
      } else {
        const decay = this.wandSlowTimer > 0 ? 48.0 : onShoulder ? 22.0 : 9.5;
        st.speed = Math.max(topSpeed, st.speed - decay * step);
      }
    } else {
      const coastDrag = this.wandSlowTimer > 0 ? 34.0 : onShoulder ? 16.0 : st.speed > 18 ? 6.5 : 2.8;
      st.speed = Math.max(0, st.speed - coastDrag * step);
    }

    // Progressive steering + ~1.65x snappy counter-steer & exponential speed-scaled bike lean
    const digitalSteer = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
    const steer = digitalSteer !== 0 ? digitalSteer : clamp(inp.analogSteer ?? 0, -1, 1);
    const reversingInput = Math.abs(steer) > 0.05 && steer * this.smoothSteer < -0.02;
    const steerRampRate =
      digitalSteer === 0
        ? 24.0
        : Math.abs(steer) <= 0.05
          ? 19.0
          : reversingInput
            ? 26.0
            : 15.5;
    this.smoothSteer += (steer - this.smoothSteer) * (1 - Math.exp(-steerRampRate * step));
    if (Math.abs(steer) < 0.01 && Math.abs(this.smoothSteer) < 0.01) {
      this.smoothSteer = 0;
    }

    const opposingVx = Math.abs(steer) > 0.05 && steer * st.vx < -0.35;
    const counterBlend = opposingVx
      ? clamp((Math.abs(st.vx) - 0.35) / 2.2, 0.35, 1.0)
      : reversingInput
        ? 0.65
        : 0;
    const counterSteerMul = 1.0 + (COUNTER_STEER_MULTIPLIER - 1.0) * counterBlend;
    const effectiveSteer =
      opposingVx || reversingInput
        ? steer * (0.65 + 0.35 * clamp(Math.abs(this.smoothSteer), 0, 1))
        : this.smoothSteer;

    const speedAuthority = clamp(st.speed / 12.0, 0, 1);
    const airFactor = st.y > 0.15 ? 0.48 : 1.0;
    const spinFactor = st.spinOutTimer > 0 ? 0.35 : 1.0;
    const asphaltGrip = this.asphaltBoostTimer > 0 ? 1.12 : 1.0;
    const steerGrip = (0.85 + 0.15 * weatherGrip) * asphaltGrip * this.garageMods.steerGripMul;
    const steerAccel =
      effectiveSteer *
      45.0 *
      steerGrip *
      counterSteerMul *
      (0.45 + 0.72 * speedAuthority) *
      airFactor *
      spinFactor;
    const spinWobble = st.spinOutTimer > 0 ? Math.sin(st.spinOutTimer * 22) * 14.0 : 0;

    // Positive curvature => road bends right => centrifugal force pushes left (-x)
    const centrifugal = -this._frame.curvature * st.speed * st.speed * 0.46;
    const crosswind = weatherWindX * speedAuthority * (st.turboShieldTimer > 0 ? 0.25 : 1.0);

    st.vx += (steerAccel + centrifugal + spinWobble + crosswind) * step;
    const latDamp = (Math.abs(steer) > 0.05 ? 5.6 : 8.8) * weatherGrip * asphaltGrip;
    st.vx *= Math.exp(-latDamp * step);

    // Keep stopped bike from drifting sideways
    if (st.speed < 0.8 && Math.abs(steer) <= 0.05) {
      st.vx *= Math.exp(-12.0 * step);
    }

    // Smooth exponential damping on speed-scaled lean (zero jitter across frame rates)
    const speedLeanScale =
      clamp(st.speed / 10.0, 0, 1) * (0.82 + 0.18 * clamp((st.speed - 20.0) / 38.0, 0, 1));
    const targetLean =
      clamp(this.smoothSteer * 0.48 + (st.vx / 15.0) * 0.14, -0.56, 0.56) * speedLeanScale;
    const counterLeaning = targetLean * st.lean < -0.02;
    const leanRate = counterLeaning ? 17.5 : 12.0;
    st.lean += (targetLean - st.lean) * (1 - Math.exp(-leanRate * step));

    // Integrate road coordinates (save prevS/prevX for strict zero-clipping collision push-out)
    const prevS = st.s;
    const prevX = st.x;
    st.s += (st.speed / this._frame.tangentLen) * step;
    st.x += st.vx * step;
    st.wheelAngle = (st.wheelAngle + (st.speed / WHEEL_RADIUS) * step) % (Math.PI * 2);

    // Check voxel blocks built directly on the highway (asphalt ramps, slowing grass/leaves, solid walls!)
    if (voxels && voxels.getBlockCount() > 0) {
      if (this.handleHighwayVoxels(step, prevS, prevX, cb, voxels)) {
        return;
      }
    } else {
      this.voxelSupportY = 0;
    }

    // Check roadside static obstacles (shoulder posts, nearby trees/rocks/buildings if riding near/off shoulder)
    if (
      Math.abs(st.x) > ROAD_HALF_WIDTH - 0.6 ||
      Math.abs(prevX) > ROAD_HALF_WIDTH - 0.6 ||
      (extraStaticObstacles && extraStaticObstacles.length > 0)
    ) {
      if (this.handleHighwayStaticObstacles(prevS, prevX, cb, extraStaticObstacles)) {
        return;
      }
    }

    // Leave track seamlessly into 360° Open-World Free-Roam when riding past the shoulder!
    if (Math.abs(st.x) > SHOULDER_HALF_WIDTH) {
      this.enterFreeRoam(cb);
      return;
    }

    // Boost pads
    const padSlot = Math.floor(st.s / 24);
    const pad = getBoostPadInSlot(padSlot);
    if (
      pad !== null &&
      padSlot !== this.lastBoostSlot &&
      Math.abs(st.s - pad.s) < 3.9 &&
      Math.abs(st.x - pad.x) < 1.85 &&
      st.y < 0.85
    ) {
      this.lastBoostSlot = padSlot;
      this.boostPadTimer = 0.85;
      st.speed = Math.min(
        TOP_SPEED_BOOST * this.speedMultiplier,
        Math.max(st.speed + 16.0, 62.0 * this.speedMultiplier)
      );
      st.nitro = Math.min(100, st.nitro + 28);
      cb.onBoostPad();
      cb.onParticles('nitro', st.s, st.x, 0.3, st.speed * 0.5);
    }

    // Traffic collisions & near-miss nitro refill (cyclic across 2400m seam, including long cargo trucks!)
    for (let i = 0; i < traffic.length; i++) {
      const car = traffic[i];
      const carY = car.y ?? 0;
      // Skip cars launched high overhead
      if ((car.wreckedTimer ?? 0) > 0 && carY > 2.2) continue;

      const isTruck = car.type === 4;
      const maxCheckDs = isTruck ? 7.5 : 5.5;
      const ds = signedTrackDelta(car.s, st.s);
      if (ds < -maxCheckDs || ds > maxCheckDs) continue;

      const carX = car.x + car.bumpOffset;
      const dx = st.x - carX;
      const absDs = Math.abs(ds);
      const absDx = Math.abs(dx);

      const hitLen = isTruck ? 4.9 : 2.85;
      const hitWid = isTruck ? 1.95 : 1.42;
      const clearY = isTruck ? 2.8 : 1.12;

      if (absDs < hitLen && absDx < hitWid) {
        if (st.y > carY + clearY) {
          // Hopped cleanly over the car!
          if (!car.nearMissed) {
            car.nearMissed = true;
            st.nitro = Math.min(100, st.nitro + 16);
            cb.onNearMiss();
            cb.onParticles('spark', st.s, st.x, st.y, st.speed * 0.4);
          }
          continue;
        }
        if (st.y + 1.45 < carY + 0.1) {
          // Riding cleanly underneath a lifted car
          continue;
        }

        const relSpeed = st.speed - car.speed;
        const pushDir = dx >= 0 ? 1 : -1;

        if ((car.hornCooldown ?? 0) <= 0) {
          car.hornCooldown = 2.4;
          car.hornFlashTimer = 0.45;
          car.honked = true;
          cb.onCarHorn?.(car, Math.hypot(dx, ds));
        }

        // Turbo overdrive shield blasts traffic aside without slowing or crashing!
        if (st.turboShieldTimer > 0) {
          car.bumpVel += -pushDir * (isTruck ? 5.5 : 8.5);
          st.x = clamp(carX + pushDir * (hitWid + 0.12), -MAX_LATERAL, MAX_LATERAL);
          cb.onParticles('spark', st.s, (st.x + carX) * 0.5, 0.6, st.speed * 0.5);
          continue;
        }

        // Hard rear-end slam => wipeout!
        if (
          st.invulnTimer <= 0 &&
          ds > (isTruck ? 1.2 : 0.7) &&
          absDx < (isTruck ? 1.45 : 1.02) &&
          relSpeed > (isTruck ? 15.0 : 18.0)
        ) {
          car.bumpVel += -pushDir * (isTruck ? 2.0 : 3.2);
          this.startCrash(pushDir * 7.5);
          cb.onCrash();
          cb.onParticles('crash', st.s, st.x, 0.75, st.speed * 0.35);
          return;
        }

        // Side-swipe or low-delta shove
        st.x = clamp(carX + pushDir * (hitWid + 0.12), -MAX_LATERAL, MAX_LATERAL);
        st.vx = pushDir * Math.max(6.5, Math.abs(st.vx) + 4.2);
        st.speed = Math.max(car.speed * 0.85, st.speed * 0.84);
        car.bumpVel += -pushDir * (isTruck ? 1.6 : 2.8);
        cb.onParticles('spark', st.s, (st.x + carX) * 0.5, 0.55, st.speed * 0.4);

        if (st.invulnTimer <= 0 && relSpeed > 12.0) {
          st.hp = Math.max(0, st.hp - (isTruck ? 16 : 12));
          if (st.hp <= 0) {
            this.startCrash(pushDir * 7.0);
            cb.onCrash();
            cb.onParticles('crash', st.s, st.x, 0.75, st.speed * 0.35);
            return;
          }
        }
        continue;
      }

      // Close cut-in front of a moving highway car triggers angry warning horn!
      if (
        car.speed > 6.0 &&
        (car.frozenTimer ?? 0) <= 0 &&
        (car.wreckedTimer ?? 0) <= 0 &&
        ds < -0.4 &&
        ds > -(isTruck ? 7.0 : 5.2) &&
        absDx < hitWid + 1.05 &&
        (Math.abs(st.vx) > 3.2 || Math.abs(st.speed - car.speed) > 10.0) &&
        (car.hornCooldown ?? 0) <= 0
      ) {
        car.hornCooldown = 2.4;
        car.hornFlashTimer = 0.45;
        car.honked = true;
        cb.onCarHorn?.(car, Math.hypot(dx, ds));
      }

      // Near-miss bonus: passing traffic within close clearance at >35 m/s
      const nearMaxX = isTruck ? 2.85 : 2.35;
      if (
        !car.nearMissed &&
        st.speed > 35.0 &&
        ds < (isTruck ? 2.8 : 1.4) &&
        ds > -(isTruck ? 4.4 : 2.6) &&
        absDx >= hitWid - 0.04 &&
        absDx <= nearMaxX
      ) {
        car.nearMissed = true;
        st.nitro = Math.min(100, st.nitro + 16);
        cb.onNearMiss();
        cb.onParticles('nitro', st.s, st.x, 0.4, st.speed * 0.4);
      }
    }

    // Scattered fallen truck cargo debris (dodgeable or jumpable with Space!)
    if (fallenCargo) {
      for (let i = 0; i < fallenCargo.length; i++) {
        const box = fallenCargo[i];
        if (!box.active || box.y > 1.2) continue;
        if (Math.abs(signedTrackDelta(box.s, st.s)) < 1.25 && Math.abs(box.x - st.x) < 1.05) {
          if (st.y > 0.65) {
            st.nitro = Math.min(100, st.nitro + 4);
            continue;
          }
          const pushDir = st.x >= box.x ? 1 : -1;
          box.active = false;
          cb.onParticles('spark', box.s, box.x, 0.5, st.speed * 0.4);
          if (st.turboShieldTimer <= 0 && st.invulnTimer <= 0) {
            st.vx = clamp(st.vx + pushDir * 7.5, -20, 20);
            st.speed = Math.max(12, st.speed * 0.8);
            st.hp = Math.max(0, st.hp - 14);
            if (st.hp <= 0) {
              this.startCrash(pushDir * 7.0);
              cb.onCrash();
              cb.onParticles('crash', st.s, st.x, 0.7, st.speed * 0.35);
              return;
            }
          }
        }
      }
    }

    // Soft bike-to-bike body separation (cyclic across laps!)
    for (let i = 0; i < targets.length; i++) {
      const t = targets[i];
      if (t.id === st.id || t.crashed) continue;
      if (Math.abs(signedTrackDelta(t.s, st.s)) < 2.0 && Math.abs(st.y - t.y) < 0.9) {
        const dx = st.x - t.x;
        const absDx = Math.abs(dx);
        if (absDx < 0.92) {
          const push = dx >= 0 ? 1 : -1;
          st.vx += push * 20.0 * step;
          st.x = clamp(st.x + push * (0.92 - absDx) * 0.35, -MAX_LATERAL, MAX_LATERAL);
        }
      }
    }

    // Active melee attack progression & hit detection (cyclic across laps!)
    if (st.attackSide !== 0) {
      const spec = WEAPONS[st.weapon];
      const inWindup = st.attackPhase < 0.3;
      this.attackTimer += step;
      st.attackPhase = Math.min(1, this.attackTimer / spec.duration);

      if (st.attackPhase >= 0.3 && st.attackPhase <= 0.68) {
        const side = st.attackSide;
        if (inWindup) cb.onMeleeContact?.(side, st.weapon);
        const knockDir = side === 1 ? -1 : 1;
        if (!this.hitPatrolThisSwing && cb.onPatrolMeleeContact?.(side, st.weapon, spec.reach)) {
          this.hitPatrolThisSwing = true;
        }

        for (let i = 0; i < targets.length; i++) {
          const t = targets[i];
          if (t.id === st.id || t.crashed || t.invulnTimer > 0) continue;
          if (this.hitIdsThisSwing.has(t.id)) continue;

          const tS = t.onFoot && t.footWs !== undefined ? t.footWs : t.s;
          const tX =
            t.onFoot && t.footWx !== undefined ? t.footWx - roadX(tS) : t.x;
          const tY =
            t.onFoot && t.footWy !== undefined
              ? Math.max(0, t.footWy - openWorldGroundY(t.footWx ?? roadX(tS), tS))
              : t.y;
          const ds = signedTrackDelta(tS, st.s);
          if (Math.abs(ds) >= 3.5) continue;
          if (Math.abs(tY - st.y) > 1.5) continue;

          const signedDx = tX - st.x;
          const sideDist = side === 1 ? -signedDx : signedDx;
          const bonusReach = soloAssist && t.isBot ? SOLO_MELEE_REACH_BONUS : 0;
          if (sideDist < 0.45 || sideDist > spec.reach + bonusReach || t.turboShieldTimer > 0) continue;

          this.hitIdsThisSwing.add(t.id);
          const dmg = st.weapon === 7 ? 0 : spec.damage;
          const knockX = knockDir * spec.knockback;
          const ko = st.weapon === 7 || dmg <= 0 ? false : t.hp - dmg <= 0;

          const bonusN2o = spec.bonusNitro ?? 0;
          if (ko) {
            st.kos += 1;
            st.nitro = Math.min(100, st.nitro + (36 + bonusN2o) * this.garageMods.nitroRegenMul);
          } else {
            st.nitro = Math.min(100, st.nitro + (16 + bonusN2o) * this.garageMods.nitroRegenMul);
          }

          // Tactile attacker recoil
          st.vx = clamp(st.vx - knockDir * 1.8, -22, 22);

          cb.onHitLanded(t, dmg, side, st.weapon, knockX, ko);
          cb.onParticles(
            'spark',
            st.s + ds * 0.5,
            (st.x + t.x) * 0.5,
            1.0 + st.y * 0.5,
            st.speed * 0.5
          );
        }
      }

      if (this.attackTimer >= spec.duration) {
        st.attackSide = 0;
        st.attackPhase = 0;
        this.attackTimer = 0;
      }
    }

    // Periodic exhaust / shoulder dust / brake smoke / over-wheelie danger sparks
    this.particleTimer += step;
    if (this.particleTimer >= 0.045) {
      if (st.wheelieCharge > 0.72) {
        this.particleTimer = 0;
        cb.onParticles('spark', st.s - 0.9, st.x, 0.16, st.speed * 0.35);
      } else if (st.spinOutTimer > 0) {
        this.particleTimer = 0;
        cb.onParticles('smoke', st.s - 0.6, st.x, 0.16, st.speed * 0.2);
      } else if (st.nitroActive || this.boostPadTimer > 0 || st.turboShieldTimer > 0) {
        this.particleTimer = 0;
        cb.onParticles('nitro', st.s - 1.15, st.x, st.y + 0.45, st.speed * 0.25);
      } else if (onShoulder && st.speed > 12) {
        this.particleTimer = 0;
        cb.onParticles('dust', st.s - 0.8, st.x, 0.12, st.speed * 0.2);
      } else if (st.braking && st.speed > 16 && st.y < 0.1) {
        this.particleTimer = 0;
        cb.onParticles('smoke', st.s - 0.9, st.x, 0.12, st.speed * 0.15);
      } else if (weatherMod && weatherMod.sprayKind !== 'none' && st.speed > 18 && st.y < 0.1) {
        this.particleTimer = 0;
        cb.onParticles(weatherMod.sprayKind, st.s - 1.05, st.x, 0.14, st.speed * 0.3);
      }
    }

    // Subtle high-speed hard-carve tire drift sparks & dust feedback
    if (
      st.speed > DRIFT_FX_MIN_SPEED &&
      Math.abs(steer) > DRIFT_FX_MIN_STEER &&
      grounded &&
      st.spinOutTimer <= 0
    ) {
      this.driftParticleTimer += step;
      if (this.driftParticleTimer >= 0.065) {
        this.driftParticleTimer = 0;
        this.driftFxToggle = !this.driftFxToggle;
        const driftSide = -Math.sign(steer) * 0.24;
        const driftKind: ParticleKind =
          onShoulder
            ? 'dust'
            : this.driftFxToggle || st.speed > 46
              ? 'spark'
              : 'dust';
        cb.onParticles(driftKind, st.s - 0.85, st.x + driftSide, st.y + 0.12, st.speed * 0.28);
      }
    } else {
      this.driftParticleTimer = Math.min(this.driftParticleTimer, 0.03);
    }
  }

  /**
   * Checks whether the bike AABB overlaps any solid voxel block (`2,3,4,5,7,8,10`)
   * that rises above `wy + 0.22` (i.e. not cleanly riding on top of it).
   */
  private overlapsBlockingSolidVoxel(
    voxels: VoxelWorld,
    wx: number,
    wy: number,
    ws: number,
    halfX: number,
    height: number,
    halfS: number
  ): boolean {
    const minX = Math.floor(wx - halfX + 0.002);
    const maxX = Math.floor(wx + halfX - 0.002);
    const minS = Math.floor(ws - halfS + 0.002);
    const maxS = Math.floor(ws + halfS - 0.002);
    const minY = Math.floor(wy + 0.12);
    const maxY = Math.floor(wy + height - 0.002);

    for (let gx = minX; gx <= maxX; gx++) {
      for (let gs = minS; gs <= maxS; gs++) {
        for (let gy = minY; gy <= maxY; gy++) {
          const bt = voxels.getBlock(gx, gy, gs);
          if (bt === null || !isSolidVoxel(bt)) continue;
          const topY = gy + 1;
          if (topY > wy + 0.22 && gy < wy + height) {
            return true;
          }
        }
      }
    }
    return false;
  }

  /**
   * Finds the block type of any voxel overlapping the given AABB (for collision feedback).
   */
  private findOverlappingVoxelType(
    voxels: VoxelWorld,
    wx: number,
    wy: number,
    ws: number,
    halfX: number,
    height: number,
    halfS: number
  ): BlockType | null {
    const minX = Math.floor(wx - halfX + 0.001);
    const maxX = Math.floor(wx + halfX - 0.001);
    const minY = Math.floor(wy + 0.001);
    const maxY = Math.floor(wy + height - 0.001);
    const minS = Math.floor(ws - halfS + 0.001);
    const maxS = Math.floor(ws + halfS - 0.001);

    let bestType: BlockType | null = null;
    let bestDistSq = Infinity;
    for (let gx = minX; gx <= maxX; gx++) {
      for (let gy = minY; gy <= maxY; gy++) {
        for (let gs = minS; gs <= maxS; gs++) {
          const bt = voxels.getBlock(gx, gy, gs);
          if (bt === null) continue;
          const d2 = (wx - (gx + 0.5)) ** 2 + signedTrackDelta(ws, gs + 0.5) ** 2;
          if (d2 < bestDistSq) {
            bestDistSq = d2;
            bestType = bt;
          }
        }
      }
    }
    return bestType;
  }

  /**
   * Returns a climbable step-up Y if an asphalt ramp (or low <= 0.25m ledge) sits at (wx, ws)
   * and the space above it is clear for the bike.
   */
  private findFreeRoamStepUpY(
    voxels: VoxelWorld,
    wx: number,
    ws: number,
    curWy: number
  ): number {
    const minX = Math.floor(wx - 0.55 + 0.002);
    const maxX = Math.floor(wx + 0.55 - 0.002);
    const minS = Math.floor(ws - 0.55 + 0.002);
    const maxS = Math.floor(ws + 0.55 - 0.002);
    const minY = Math.floor(curWy - 0.2);
    const maxY = Math.floor(curWy + 1.15);

    let bestTop = curWy;
    for (let gx = minX; gx <= maxX; gx++) {
      for (let gs = minS; gs <= maxS; gs++) {
        for (let gy = minY; gy <= maxY; gy++) {
          const bt = voxels.getBlock(gx, gy, gs);
          if (bt === null) continue;
          const topY = gy + 1;
          if (bt === 9 && topY > bestTop && topY <= curWy + 1.15) {
            bestTop = topY;
          } else if (topY > bestTop && topY <= curWy + 0.25) {
            bestTop = topY;
          }
        }
      }
    }
    return bestTop;
  }

  /**
   * Evaluates placed voxel material physics on the highway with ZERO clipping:
   * - Swept sub-stepping prevents high-speed tunneling through 1m voxel walls
   * - Asphalt (9): smooth climbable ramp/bridge surface + 12% top speed & grip boost
   * - Grass (1) & Leaves (6): heavy drag + 26 m/s speed cap + dust + throttled slow callback
   * - Solid blocks (2, 3, 4, 5, 7, 8, 10): ride cleanly over top ONLY when `abs.wy >= topY - 0.22`,
   *   otherwise physically resolve penetration on S or X so the bike NEVER clips through!
   */
  private handleHighwayVoxels(
    step: number,
    prevS: number,
    prevX: number,
    cb: PlayerCallbacks,
    voxels: VoxelWorld
  ): boolean {
    const st = this.state;
    const totalDs = st.s - prevS;
    const totalDx = st.x - prevX;
    const maxMove = Math.max(Math.abs(totalDs), Math.abs(totalDx));
    const subSteps = Math.max(1, Math.min(10, Math.ceil(maxMove / 0.42)));

    let curS = prevS;
    let curX = prevX;
    let touchedAsphalt = false;
    let slowHit: BlockType | null = null;
    let finalSupportRelY = 0;

    for (let sub = 1; sub <= subSteps; sub++) {
      const stepPrevS = curS;
      const stepPrevX = curX;
      curS = prevS + (totalDs * sub) / subSteps;
      curX = prevX + (totalDx * sub) / subSteps;

      const abs = roadToWorldAbs(curS, curX, st.y, this._tmpAbs);
      const prevAbs = roadToWorldAbs(stepPrevS, stepPrevX, st.y, this._tmpPrevAbs);
      const roadBase = roadY(abs.ws);

      const minX = Math.floor(abs.wx - 0.52);
      const maxX = Math.floor(abs.wx + 0.52);
      const minS = Math.floor(abs.ws - 0.85);
      const maxS = Math.floor(abs.ws + 0.85);
      const minY = Math.floor(Math.min(roadBase, abs.wy) - 1);
      const maxY = Math.floor(abs.wy + 1.45);

      let highestSupport = roadBase;
      let solidHitType: BlockType | null = null;
      let solidHitGx = 0;
      let solidHitGy = 0;
      let solidHitGs = 0;
      let solidHitIsFront = false;
      let solidHitFromFront = true;
      let solidHitScore = Infinity;
      let destroyedAnyThisStep = false;
      let minBreakRetention = 1.0;

      const playerMass = st.turboShieldTimer > 0 ? 2.1 : st.nitroActive ? 1.38 : 1.05;
      const impactForce = playerMass * Math.max(Math.abs(st.speed), 8);

      for (let gx = minX; gx <= maxX; gx++) {
        for (let gs = minS; gs <= maxS; gs++) {
          const wgz = wrapGridZ(gs);
          for (let gy = minY; gy <= maxY; gy++) {
            const bt = voxels.getBlock(gx, gy, wgz);
            if (bt === null) continue;
            const spec = BLOCK_SPEC_BY_ID[bt];
            const topY = gy + 1;

            if (bt === 9) {
              // Asphalt block: climbable ramp/bridge + grip/speed boost
              if (topY <= abs.wy + 1.15 && topY > highestSupport) {
                highestSupport = topY;
              }
              if (abs.wy >= gy - 0.15 && abs.wy <= topY + 0.45) {
                touchedAsphalt = true;
              }
            } else if (isSlowVoxel(bt)) {
              // Grass / Leaves: fragile foliage breaks cleanly on fast impact; gentle speeds bog down
              if (abs.wy >= gy - 0.25 && abs.wy <= topY + 0.4) {
                if (Math.abs(st.speed) >= (bt === 6 ? 7 : 18)) {
                  const res = voxels.damageBlock(gx, gy, wgz, impactForce);
                  cb.onVoxelImpact?.({
                    gx,
                    gy,
                    gz: wgz,
                    type: bt,
                    destroyed: res.destroyed,
                    remainingHp: res.remainingHp,
                    maxHp: res.maxHp,
                    impactForce,
                    source: 'player',
                    vehicleSpeed: Math.abs(st.speed),
                  });
                  if (res.destroyed) {
                    destroyedAnyThisStep = true;
                    minBreakRetention = Math.min(minBreakRetention, spec.breakSpeedRetention);
                    continue;
                  }
                }
                slowHit = bt;
                if (topY <= abs.wy + 0.35 && topY > highestSupport) {
                  highestSupport = topY;
                }
              }
            } else if (isSolidVoxel(bt)) {
              // Exact horizontal AABB overlap against [abs.wx-0.52, abs.wx+0.52] x [abs.ws-0.85, abs.ws+0.85]
              const ovX = Math.min(abs.wx + 0.52, gx + 1) - Math.max(abs.wx - 0.52, gx);
              const ovS = Math.min(abs.ws + 0.85, gs + 1) - Math.max(abs.ws - 0.85, gs);
              if (ovX <= 0.001 || ovS <= 0.001) continue;

              if (abs.wy >= topY - 0.22) {
                // Riding cleanly over top of solid block
                if (topY > highestSupport) {
                  highestSupport = topY;
                }
              } else if (topY > abs.wy + 0.12 && gy < abs.wy + 1.45) {
                // Evaluate material destructibility: brittle/damaged blocks shatter on impact!
                if (this.blockHitCooldown <= 0 || spec.brittle) {
                  const res = voxels.damageBlock(gx, gy, wgz, impactForce);
                  cb.onVoxelImpact?.({
                    gx,
                    gy,
                    gz: wgz,
                    type: bt,
                    destroyed: res.destroyed,
                    remainingHp: res.remainingHp,
                    maxHp: res.maxHp,
                    impactForce,
                    source: 'player',
                    vehicleSpeed: Math.abs(st.speed),
                  });
                  if (res.destroyed) {
                    destroyedAnyThisStep = true;
                    minBreakRetention = Math.min(minBreakRetention, spec.breakSpeedRetention);
                    continue;
                  }
                }

                // Solid penetration on surviving block! Never bypassed by st.y > 0.9 so 2+ tall walls always block!
                const wasBeforeS = prevAbs.ws + 0.85 <= gs + 0.06;
                const wasAfterS = prevAbs.ws - 0.85 >= gs + 0.94;
                const isFront = wasBeforeS || wasAfterS || ovS <= ovX;
                const fromFront = wasBeforeS || (!wasAfterS && prevAbs.ws <= gs + 0.5);
                const cx = gx + 0.5;
                const cs = gs + 0.5;
                const distSq = (abs.wx - cx) ** 2 + (abs.ws - cs) ** 2;
                // Prioritize front-face hits (so hitting a flat wall resolves cleanly on S)
                const score = isFront ? distSq : distSq + 1000;
                if (score < solidHitScore) {
                  solidHitScore = score;
                  solidHitType = bt;
                  solidHitGx = gx;
                  solidHitGy = gy;
                  solidHitGs = gs;
                  solidHitIsFront = isFront;
                  solidHitFromFront = fromFront;
                }
              }
            }
          }
        }
      }

      if (destroyedAnyThisStep && solidHitType === null) {
        st.speed *= minBreakRetention;
      }
      void solidHitGy;

      const blockRelY = Math.max(0, highestSupport - roadBase);
      finalSupportRelY = blockRelY;
      if (solidHitType === null && blockRelY > st.y + 0.01 && blockRelY <= st.y + 1.15) {
        if (this.vy < -2.0) {
          this._landingImpulse = Math.max(
            this._landingImpulse,
            clamp(-this.vy / 10.5, 0.22, 1.0)
          );
        }
        st.y = blockRelY;
        if (this.vy < 0) this.vy = 0;
      }

      if (solidHitType !== null) {
        const pushDir = abs.wx >= solidHitGx + 0.5 ? 1 : -1;
        const preSpeed = st.speed;

        if (solidHitIsFront) {
          // Front/back face collision: physically clamp st.s before block's face!
          const targetWs = solidHitFromFront ? solidHitGs - 0.88 : solidHitGs + 1.88;
          const clampedS = solidHitFromFront
            ? Math.min(stepPrevS, curS + (targetWs - abs.ws))
            : Math.max(stepPrevS, curS + (targetWs - abs.ws));
          st.s = clampedS;
          st.x = curX;

          if (st.turboShieldTimer > 0) {
            // Even with turbo shield, never clip through: deflect sharply sideways around the block
            const sideWx = pushDir < 0 ? solidHitGx - 0.56 : solidHitGx + 1.56;
            const sideX = clamp(sideWx - roadX(st.s), -SHOULDER_HALF_WIDTH, SHOULDER_HALF_WIDTH);
            const sideAbs = roadToWorldAbs(st.s, sideX, st.y, this._tmpPrevAbs);
            if (!this.overlapsBlockingSolidVoxel(voxels, sideAbs.wx, sideAbs.wy, sideAbs.ws, 0.52, 1.45, 0.85)) {
              st.x = sideX;
            }
            st.vx = clamp(pushDir * Math.max(8.5, Math.abs(st.vx) + 5.0), -20, 20);
            st.speed *= 0.6;
            if (this.blockHitCooldown <= 0) {
              this.blockHitCooldown = 0.28;
              cb.onParticles('spark', st.s, st.x, st.y + 0.55, preSpeed * 0.4);
              cb.onBlockEffect?.('block', solidHitType);
            }
            break;
          }

          st.speed = 0;

          if (preSpeed > 28 && st.invulnTimer <= 0) {
            this.startCrash(pushDir * 8.0);
            cb.onBlockEffect?.('crash', solidHitType);
            cb.onCrash();
            cb.onParticles('crash', st.s, st.x, st.y + 0.75, preSpeed * 0.3);
            return true;
          }

          if (this.blockHitCooldown <= 0) {
            this.blockHitCooldown = 0.35;
            cb.onParticles('spark', st.s, st.x, st.y + 0.55, Math.max(8, preSpeed) * 0.35);
            if (preSpeed > 12 && st.invulnTimer <= 0) {
              st.hp = Math.max(0, st.hp - 12);
              if (st.hp <= 0) {
                this.startCrash(pushDir * 7.5);
                cb.onBlockEffect?.('crash', solidHitType);
                cb.onCrash();
                cb.onParticles('crash', st.s, st.x, st.y + 0.75, preSpeed * 0.3);
                return true;
              }
            }
            cb.onBlockEffect?.('block', solidHitType);
          }
          break;
        } else {
          // Side face graze: push st.x cleanly outside the block's side face!
          const targetWx = pushDir < 0 ? solidHitGx - 0.55 : solidHitGx + 1.55;
          const pushedX = clamp(targetWx - roadX(curS), -SHOULDER_HALF_WIDTH, SHOULDER_HALF_WIDTH);
          const checkAbs = roadToWorldAbs(curS, pushedX, st.y, this._tmpPrevAbs);

          if (this.overlapsBlockingSolidVoxel(voxels, checkAbs.wx, checkAbs.wy, checkAbs.ws, 0.52, 1.45, 0.85)) {
            // Corner / corridor wedge fallback: never clip — revert cleanly to pre-step pose
            st.s = stepPrevS;
            st.x = stepPrevX;
            st.speed = 0;
            st.vx = 0;
          } else {
            st.s = curS;
            st.x = pushedX;
            st.speed *= 0.65;
            st.vx = clamp(pushDir * Math.max(7.5, Math.abs(st.vx) + 4.5), -20, 20);
          }

          if (this.blockHitCooldown <= 0) {
            this.blockHitCooldown = 0.35;
            cb.onParticles('spark', st.s, st.x, st.y + 0.55, preSpeed * 0.35);
            if (preSpeed > 14 && st.invulnTimer <= 0 && st.turboShieldTimer <= 0) {
              st.hp = Math.max(0, st.hp - 10);
              if (st.hp <= 0) {
                this.startCrash(pushDir * 7.5);
                cb.onBlockEffect?.('crash', solidHitType);
                cb.onCrash();
                cb.onParticles('crash', st.s, st.x, st.y + 0.75, preSpeed * 0.3);
                return true;
              }
            }
            cb.onBlockEffect?.('block', solidHitType);
          }
          break;
        }
      }
    }

    this.voxelSupportY = finalSupportRelY;

    if (touchedAsphalt) {
      this.asphaltBoostTimer = 0.28;
      if (this.blockBoostFeedbackTimer <= 0 && st.speed > 10) {
        this.blockBoostFeedbackTimer = 1.4;
        cb.onBlockEffect?.('boost', 9);
      }
    }

    if (slowHit !== null) {
      this.slowBlockTimer = 0.18;
      st.speed *= Math.exp(-3.4 * step);
      if (st.speed > 26.0 && st.turboShieldTimer <= 0) {
        st.speed = Math.min(st.speed, 26.0);
      }
      if (this.blockSlowFeedbackTimer <= 0) {
        this.blockSlowFeedbackTimer = 0.75;
        cb.onParticles('dust', st.s - 0.5, st.x, st.y + 0.18, st.speed * 0.25);
        cb.onBlockEffect?.('slow', slowHit);
      }
    }

    return false;
  }

  /**
   * Resolves highway shoulder collisions against deterministic static obstacles
   * (roadside shoulder posts, trees, canyon rocks, gas stations & diners).
   */
  private handleHighwayStaticObstacles(
    prevS: number,
    prevX: number,
    cb: PlayerCallbacks,
    extraStaticObstacles?: readonly StaticObstacle[]
  ): boolean {
    const st = this.state;
    const abs = roadToWorldAbs(st.s, st.x, st.y, this._tmpAbs);
    const moveDist = Math.hypot(st.s - prevS, st.x - prevX);
    collectNearbyStaticObstacles(abs.wx, abs.ws, 14 + moveDist, this._nearbyObs);
    const hasExtra = Boolean(
      extraStaticObstacles &&
        extraStaticObstacles !== this._nearbyObs &&
        extraStaticObstacles.length > 0
    );
    if (this._nearbyObs.length === 0 && !hasExtra) return false;

    const totalDs = st.s - prevS;
    const totalDx = st.x - prevX;
    const subSteps = Math.max(1, Math.min(8, Math.ceil(Math.max(Math.abs(totalDs), Math.abs(totalDx)) / 0.45)));

    let curS = prevS;
    let curX = prevX;

    const testObstacleList = (
      obsList: readonly StaticObstacle[],
      curAbs: { wx: number; wy: number; ws: number },
      stepPrevS: number
    ): 'none' | 'hit' | 'crash' => {
      for (let i = 0; i < obsList.length; i++) {
        const o = obsList[i];
        if (curAbs.wy >= o.wy + o.height - 0.12 || curAbs.wy + 1.45 <= o.wy + 0.1) continue;

        const bikeHX = o.kind === 'pole' ? 0.34 : 0.52;
        const bikeHS = o.kind === 'pole' ? 0.45 : 0.85;
        const dx = curAbs.wx - o.wx;
        const ds = signedTrackDelta(curAbs.ws, o.ws);
        const penX = o.halfX + bikeHX - Math.abs(dx);
        const penS = o.halfZ + bikeHS - Math.abs(ds);

        if (penX > 0 && penS > 0) {
          const pushDir = dx >= 0 ? 1 : -1;
          const preSpeed = st.speed;

          if (penS < penX) {
            // Head-on hit along S
            const targetWs = ds >= 0 ? o.ws + o.halfZ + bikeHS + 0.03 : o.ws - o.halfZ - bikeHS - 0.03;
            st.s = ds < 0 ? Math.min(stepPrevS, curS + signedTrackDelta(targetWs, curAbs.ws)) : curS + signedTrackDelta(targetWs, curAbs.ws);
            st.x = curX;

            if (o.kind !== 'pole' && preSpeed > 28 && st.invulnTimer <= 0 && st.turboShieldTimer <= 0) {
              this.startCrash(pushDir * 8.0);
              cb.onCrash();
              cb.onParticles('crash', st.s, st.x, st.y + 0.75, preSpeed * 0.3);
              return 'crash';
            }
            st.speed = o.kind === 'pole' ? preSpeed * 0.45 : 0;
            st.vx = clamp(pushDir * Math.max(6.5, Math.abs(st.vx) + 4.0), -20, 20);
          } else {
            // Side graze along X
            const targetWx = o.wx + pushDir * (o.halfX + bikeHX + 0.03);
            st.s = curS;
            st.x = curX + (targetWx - curAbs.wx);
            st.speed *= 0.68;
            st.vx = clamp(pushDir * Math.max(7.0, Math.abs(st.vx) + 4.0), -20, 20);
          }

          if (this.blockHitCooldown <= 0) {
            this.blockHitCooldown = 0.32;
            cb.onParticles('spark', st.s, st.x, st.y + 0.55, preSpeed * 0.35);
          }
          return 'hit';
        }
      }
      return 'none';
    };

    for (let sub = 1; sub <= subSteps; sub++) {
      const stepPrevS = curS;
      curS = prevS + (totalDs * sub) / subSteps;
      curX = prevX + (totalDx * sub) / subSteps;
      const curAbs = roadToWorldAbs(curS, curX, st.y, this._tmpAbs);

      const res1 = testObstacleList(this._nearbyObs, curAbs, stepPrevS);
      if (res1 === 'crash') return true;
      if (res1 === 'hit') return false;
      if (hasExtra && extraStaticObstacles) {
        const res2 = testObstacleList(extraStaticObstacles, curAbs, stepPrevS);
        if (res2 === 'crash') return true;
        if (res2 === 'hit') return false;
      }
    }

    return false;
  }

  /**
   * Full 360° Open-World Off-Road Motorcycle Physics!
   * Supports arbitrary heading, reversing, voxel ramp climbing, zero-clipping wall, traffic car,
   * rider & static obstacle collisions, material physical effects, and seamless auto-rejoin onto the highway.
   */
  private updateFreeRoam(
    step: number,
    targets: RiderRenderState[],
    traffic: TrafficCar[],
    cb: PlayerCallbacks,
    fallenCargo?: readonly FallenCargo[],
    weatherMod?: WeatherPhysicsMod,
    voxels?: VoxelWorld,
    extraStaticObstacles?: readonly StaticObstacle[],
    soloAssist = false
  ): void {
    const st = this.state;
    const inp = this.input;

    if (st.invulnTimer > 0) st.invulnTimer = Math.max(0, st.invulnTimer - step);
    if (st.magnetTimer > 0) st.magnetTimer = Math.max(0, st.magnetTimer - step);
    if (st.turboShieldTimer > 0) {
      st.turboShieldTimer = Math.max(0, st.turboShieldTimer - step);
      st.nitro = 100;
    }
    if (st.spinOutTimer > 0) st.spinOutTimer = Math.max(0, st.spinOutTimer - step);
    if (this.attackCooldown > 0) {
      this.attackCooldown = Math.max(0, this.attackCooldown - step);
    }
    if (this.bufferedAttackTimer > 0) {
      this.bufferedAttackTimer = Math.max(0, this.bufferedAttackTimer - step);
      if (this.bufferedAttackTimer <= 0) {
        this.bufferedAttackSide = null;
      }
    }
    if (this.hopCooldown > 0) this.hopCooldown = Math.max(0, this.hopCooldown - step);
    if (this.throttleKickTimer > 0) this.throttleKickTimer = Math.max(0, this.throttleKickTimer - step);
    if (this.brakeKickTimer > 0) this.brakeKickTimer = Math.max(0, this.brakeKickTimer - step);
    if (this.nitroKickTimer > 0) this.nitroKickTimer = Math.max(0, this.nitroKickTimer - step);
    if (this._landingImpulse > 0) {
      this._landingImpulse *= Math.exp(-10.5 * step);
      if (this._landingImpulse < 0.005) this._landingImpulse = 0;
    }
    if (this.freeRejoinCooldown > 0) this.freeRejoinCooldown = Math.max(0, this.freeRejoinCooldown - step);
    if (this.blockHitCooldown > 0) this.blockHitCooldown = Math.max(0, this.blockHitCooldown - step);
    if (this.blockSlowFeedbackTimer > 0) this.blockSlowFeedbackTimer = Math.max(0, this.blockSlowFeedbackTimer - step);
    if (this.blockBoostFeedbackTimer > 0) this.blockBoostFeedbackTimer = Math.max(0, this.blockBoostFeedbackTimer - step);
    if (this.slowBlockTimer > 0) this.slowBlockTimer = Math.max(0, this.slowBlockTimer - step);
    if (this.asphaltBoostTimer > 0) this.asphaltBoostTimer = Math.max(0, this.asphaltBoostTimer - step);
    this.stepWandTimers(step);

    // Handle wipeout tumble & auto-remount in free-roam mode
    if (st.crashed) {
      st.crashTimer += step;
      st.speed = Math.max(0, st.speed - 28.0 * step);
      const fwdX = -Math.sin(this.freeYaw);
      const fwdS = Math.cos(this.freeYaw);
      const tryWx = this.freeWx + fwdX * st.speed * step * 0.5;
      const tryWs = this.freeWs + fwdS * st.speed * step * 0.5;
      if (!voxels || !voxels.overlapsBox(tryWx, this.freeWy + 0.22, this.freeWs, 0.55, 1.45, 0.55)) {
        this.freeWx = tryWx;
      }
      if (!voxels || !voxels.overlapsBox(this.freeWx, this.freeWy + 0.22, tryWs, 0.55, 1.45, 0.55)) {
        this.freeWs = tryWs;
      }
      const gY = openWorldGroundY(this.freeWx, this.freeWs);
      this.freeWy = Math.max(gY, this.freeWy - 8.0 * step);

      st.s = this.freeWs;
      st.x = this.freeWx - roadX(this.freeWs);
      st.y = Math.max(0, this.freeWy - gY);
      st.worldX = this.freeWx;
      st.worldY = this.freeWy;
      st.worldS = this.freeWs;

      this.particleTimer += step;
      if (st.speed > 6 && this.particleTimer >= 0.06) {
        this.particleTimer = 0;
        cb.onParticles('spark', st.s, st.x, st.y + 0.25, st.speed * 0.35);
      }

      if (st.crashTimer >= WIPEOUT_DURATION * this.garageMods.crashRecoveryMul) {
        st.crashed = false;
        st.crashTimer = 0;
        st.hp = this.getMaxHp();
        st.invulnTimer = REMOUNT_INVULN;
        st.speed = 0;
        st.vx = 0;
        st.lean = 0;
        this.vy = 0;
        this.resetFeelTimers();
      }
      return;
    }

    // Handle AV wand 3.0s limp collapse in free-roam: lock controls & smoothly brake to a halt
    if (this.wandCollapseTimer > 0) {
      st.nitroActive = false;
      st.wheelieCharge = 0;
      st.wheelie = Math.max(0, st.wheelie - 6.0 * step);
      st.attackSide = 0;
      st.attackPhase = 0;
      this.attackTimer = 0;
      this.pendingSwingSide = 0;
      this.bufferedAttackSide = null;
      this.bufferedAttackTimer = 0;
      st.braking = Math.abs(st.speed) > 0.5;
      if (st.speed > 0) {
        st.speed = Math.max(0, st.speed - 28.0 * step);
      } else if (st.speed < 0) {
        st.speed = Math.min(0, st.speed + 28.0 * step);
      }
      st.lean *= Math.exp(-6.0 * step);
      const fwdX = -Math.sin(this.freeYaw);
      const fwdS = Math.cos(this.freeYaw);
      const tryWx = this.freeWx + fwdX * st.speed * step;
      const tryWs = this.freeWs + fwdS * st.speed * step;
      if (!voxels || !voxels.overlapsBox(tryWx, this.freeWy + 0.22, this.freeWs, 0.55, 1.45, 0.55)) {
        this.freeWx = tryWx;
      }
      if (!voxels || !voxels.overlapsBox(this.freeWx, this.freeWy + 0.22, tryWs, 0.55, 1.45, 0.55)) {
        this.freeWs = tryWs;
      }
      const gY = openWorldGroundY(this.freeWx, this.freeWs);
      const supY = voxels
        ? Math.max(gY, voxels.getSupportHeight(this.freeWx, this.freeWs, 0.52, 0.52, this.freeWy + 0.35))
        : gY;
      if (this.freeWy > supY || this.vy > 0) {
        this.freeWy += this.vy * step;
        this.vy -= GRAVITY * step;
        if (this.freeWy <= supY) {
          this.freeWy = supY;
          this.vy = 0;
        }
      } else {
        this.freeWy = supY;
        this.vy = 0;
      }
      st.wheelAngle = (st.wheelAngle + (st.speed / WHEEL_RADIUS) * step) % (Math.PI * 2);
      st.s = this.freeWs;
      st.x = this.freeWx - roadX(this.freeWs);
      st.y = Math.max(0, this.freeWy - gY);
      st.vx = fwdX * st.speed;
      st.heading = this.freeYaw;
      st.worldX = this.freeWx;
      st.worldY = this.freeWy;
      st.worldS = this.freeWs;
      st.worldVx = fwdX * st.speed;
      st.worldVy = this.vy;
      st.worldVs = fwdS * st.speed;
      return;
    }

    // Melee input buffering & triggering in free-roam (matches highway combat responsiveness)
    const atkLeftPressed = inp.attackLeft && !this.prevAttackLeft;
    const atkRightPressed = inp.attackRight && !this.prevAttackRight;
    const atkAutoPressed = inp.attackAuto && !this.prevAttackAuto;
    this.prevAttackLeft = inp.attackLeft;
    this.prevAttackRight = inp.attackRight;
    this.prevAttackAuto = inp.attackAuto;

    if (st.attackSide !== 0 || this.attackCooldown > 0) {
      if (atkLeftPressed) {
        this.bufferedAttackSide = 1;
        this.bufferedAttackTimer = MELEE_BUFFER_SEC;
      } else if (atkRightPressed) {
        this.bufferedAttackSide = 2;
        this.bufferedAttackTimer = MELEE_BUFFER_SEC;
      } else if (atkAutoPressed) {
        this.bufferedAttackSide = 0;
        this.bufferedAttackTimer = MELEE_BUFFER_SEC;
      }
    }

    if (st.attackSide === 0 && this.attackCooldown <= 0) {
      if (this.bufferedAttackTimer > 0 && this.bufferedAttackSide !== null) {
        const bufferedSide = this.bufferedAttackSide;
        this.bufferedAttackSide = null;
        this.bufferedAttackTimer = 0;
        this.triggerAttack(bufferedSide, targets);
      } else if (inp.attackLeft) {
        this.triggerAttack(1, targets);
      } else if (inp.attackRight) {
        this.triggerAttack(2, targets);
      } else if (inp.attackAuto) {
        this.triggerAttack(0, targets);
      }
    }

    if (this.pendingSwingSide !== 0) {
      const swingSide = this.pendingSwingSide;
      this.pendingSwingSide = 0;
      cb.onAttackSwing(swingSide, st.weapon);
    }

    // Nitro
    if (st.nitro <= 0.1) this.nitroDepleted = true;
    else if (st.nitro >= 8) this.nitroDepleted = false;

    const wantsNitro = inp.nitro && !inp.brake && !this.nitroDepleted && st.nitro > 0.5;
    if (wantsNitro && !this.prevNitroActive) {
      this.nitroKickTimer = 0.24;
    }
    if (inp.throttle && !this.prevThrottle && !inp.brake) {
      this.throttleKickTimer = 0.16;
    }
    if (inp.brake && !this.prevBrake && st.speed > 4.0) {
      this.brakeKickTimer = 0.14;
      this.nitroKickTimer = 0;
      this.throttleKickTimer = 0;
    }
    this.prevNitroActive = wantsNitro;
    this.prevThrottle = inp.throttle;
    this.prevBrake = inp.brake;

    st.nitroActive = wantsNitro;
    if (st.nitroActive) {
      st.nitro = Math.max(0, st.nitro - 22.0 * this.garageMods.nitroDrainMul * step);
    } else if (Math.abs(st.speed) > 12) {
      st.nitro = Math.min(100, st.nitro + 3.0 * this.garageMods.nitroRegenMul * step);
    }

    // Acceleration, braking & slow reverse gear
    const spdMul = this.speedMultiplier * this.garageMods.topSpeedMul * this.garageMods.offroadSpeedMul;
    const accelFreeMul = this.speedMultiplier * this.garageMods.accelMul;
    let topOffroad = (st.turboShieldTimer > 0 ? 74.0 : st.nitroActive ? 58.0 : 42.0) * spdMul;
    if (this.asphaltBoostTimer > 0) {
      topOffroad *= 1.12;
    }
    if (this.slowBlockTimer > 0 && st.turboShieldTimer <= 0) {
      topOffroad = Math.min(topOffroad, 26.0 * spdMul);
    }
    if (this.wandSlowTimer > 0 && st.turboShieldTimer <= 0) {
      topOffroad *= WAND_SLOW_SPEED_MULT;
    }
    const weatherBrake = weatherMod ? weatherMod.brakeMul : 1.0;
    st.braking = inp.brake && st.speed > 0.6;

    if (inp.throttle || st.nitroActive || st.turboShieldTimer > 0) {
      if (st.speed < 0) {
        st.speed = Math.min(0, st.speed + 36.0 * step);
      } else {
        const speedRatio = clamp(st.speed / Math.max(1, topOffroad), 0, 1.2);
        let accel = (st.nitroActive ? 44.0 : 25.5) * (1.1 - 0.55 * Math.pow(Math.min(1, speedRatio), 0.9));
        if (this.throttleKickTimer > 0 && inp.throttle) {
          accel += 8.5 * (this.throttleKickTimer / 0.16);
        }
        if (st.nitroActive && this.nitroKickTimer > 0) {
          accel += 16.0 * (this.nitroKickTimer / 0.24);
        }
        if (this.wandSlowTimer > 0 && st.turboShieldTimer <= 0) accel *= 0.65;
        accel *= accelFreeMul;
        if (st.speed <= topOffroad) {
          st.speed = Math.min(topOffroad, st.speed + accel * step);
        } else {
          st.speed = Math.max(topOffroad, st.speed - 48.0 * step);
        }
      }
    } else if (inp.brake) {
      if (st.speed > 0.4) {
        const brakeBite = 1.0 + 0.3 * (this.brakeKickTimer / 0.14);
        st.speed = Math.max(0, st.speed - 38.0 * brakeBite * weatherBrake * step);
      } else {
        // Gentle reverse gear so players can back out of buildings / garages
        const maxRev = this.wandSlowTimer > 0 ? -9.5 * WAND_SLOW_SPEED_MULT : -9.5;
        st.speed = Math.max(maxRev, st.speed - 14.0 * step);
      }
    } else {
      const drag = this.wandSlowTimer > 0 ? 32.0 : Math.abs(st.speed) > 10 ? 11.0 : 8.5;
      if (st.speed > 0) st.speed = Math.max(0, st.speed - drag * step);
      else if (st.speed < 0) st.speed = Math.min(0, st.speed + drag * step);
    }

    // 360° Free steering (positive yaw turns left, negative turns right) with progressive counter-steer
    const digitalSteer = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
    const steer = digitalSteer !== 0 ? digitalSteer : clamp(inp.analogSteer ?? 0, -1, 1);
    const reversingSteer = Math.abs(steer) > 0.05 && steer * this.smoothSteer < -0.02;
    const freeSteerRate =
      digitalSteer === 0
        ? 24.0
        : Math.abs(steer) <= 0.05
          ? 18.0
          : reversingSteer
            ? 26.0
            : 15.0;
    this.smoothSteer += (steer - this.smoothSteer) * (1 - Math.exp(-freeSteerRate * step));
    if (Math.abs(steer) < 0.01 && Math.abs(this.smoothSteer) < 0.01) {
      this.smoothSteer = 0;
    }

    const dirSign = st.speed >= -0.05 ? 1 : -1;
    const speedMag = Math.abs(st.speed);
    const asphaltGrip = this.asphaltBoostTimer > 0 ? 1.12 : 1.0;
    const turnAuthority = (speedMag < 0.35 ? 0.55 : clamp(0.45 + speedMag / 14.0, 0.45, 1.35)) * asphaltGrip;
    const highSpeedTighten = 1.0 / (1.0 + speedMag * 0.014);
    const counterLean = Math.abs(steer) > 0.05 && steer * st.lean < -0.04;
    const effectiveFreeSteer = reversingSteer
      ? steer * (0.65 + 0.35 * clamp(Math.abs(this.smoothSteer), 0, 1))
      : this.smoothSteer;
    const freeCounterMul =
      (reversingSteer || counterLean) && effectiveFreeSteer * steer > 0 ? 1.45 : 1.0;
    const turnRate = -effectiveFreeSteer * dirSign * 2.55 * freeCounterMul * turnAuthority * highSpeedTighten;
    this.freeYaw += turnRate * step;

    const targetLean =
      clamp(this.smoothSteer * 0.46, -0.52, 0.52) *
      clamp(speedMag / 8.5, 0, 1) *
      (0.84 + 0.16 * clamp((speedMag - 18.0) / 30.0, 0, 1));
    const freeLeanRate = targetLean * st.lean < -0.02 ? 16.5 : 11.5;
    st.lean += (targetLean - st.lean) * (1 - Math.exp(-freeLeanRate * step));

    // Jump / hop in open world
    const groundY = openWorldGroundY(this.freeWx, this.freeWs);
    const supportY = voxels
      ? Math.max(groundY, voxels.getSupportHeight(this.freeWx, this.freeWs, 0.52, 0.52, this.freeWy + 0.35))
      : groundY;
    const grounded = this.freeWy <= supportY + 0.08 && this.vy <= 0;

    if (inp.wheelie && grounded && this.hopCooldown <= 0) {
      this.vy = HOP_VELOCITY * 1.08;
      this.hopCooldown = 0.24;
    }

    // Integrate horizontal world position along heading with swept sub-steps (ZERO tunneling!)
    const fwdX = -Math.sin(this.freeYaw);
    const fwdS = Math.cos(this.freeYaw);
    const prevWx = this.freeWx;
    const prevWs = this.freeWs;
    const dx = fwdX * st.speed * step;
    const ds = fwdS * st.speed * step;
    const moveDist = Math.hypot(dx, ds);
    const subSteps = Math.max(1, Math.min(10, Math.ceil(moveDist / 0.42)));

    // Collect all nearby static world obstacles once for this frame (trees, rocks, gas stations, diners, posts)
    collectNearbyStaticObstacles(this.freeWx, this.freeWs, 16 + moveDist, this._nearbyObs);

    const hasVoxels = Boolean(voxels && voxels.getBlockCount() > 0);
    let curWx = this.freeWx;
    let curWs = this.freeWs;
    let voxelHitX = false;
    let voxelHitS = false;
    let voxelHitNormalX = 0;
    let voxelHitNormalS = 0;
    let voxelHitType: BlockType | null = null;
    let obsCollided = false;
    let obsHitNormalX = 0;
    let obsHitNormalS = 0;
    let obsHitKind: StaticObstacle['kind'] = 'tree';

    const subDx = dx / subSteps;
    const subDs = ds / subSteps;

    for (let sub = 0; sub < subSteps; sub++) {
      // 1. Strict axis-separated voxel movement & push-out (bike half-extents 0.55, 1.45, 0.55)
      if (hasVoxels && voxels) {
        const tryWx = curWx + subDx;
        if (!voxels.overlapsBox(tryWx, this.freeWy + 0.22, curWs, 0.55, 1.45, 0.55)) {
          curWx = tryWx;
        } else {
          const stepUpY = this.findFreeRoamStepUpY(voxels, tryWx, curWs, this.freeWy);
          if (stepUpY > this.freeWy && !voxels.overlapsBox(tryWx, stepUpY + 0.12, curWs, 0.55, 1.45, 0.55)) {
            this.freeWy = stepUpY;
            if (this.vy < 0) this.vy = 0;
            curWx = tryWx;
          } else {
            voxelHitX = true;
            voxelHitNormalX = subDx >= 0 ? -1 : 1;
            voxelHitType = this.findOverlappingVoxelType(voxels, tryWx, this.freeWy + 0.22, curWs, 0.55, 1.45, 0.55) ?? 2;
          }
        }

        const tryWs = curWs + subDs;
        if (!voxels.overlapsBox(curWx, this.freeWy + 0.22, tryWs, 0.55, 1.45, 0.55)) {
          curWs = tryWs;
        } else {
          const stepUpY = this.findFreeRoamStepUpY(voxels, curWx, tryWs, this.freeWy);
          if (stepUpY > this.freeWy && !voxels.overlapsBox(curWx, stepUpY + 0.12, tryWs, 0.55, 1.45, 0.55)) {
            this.freeWy = stepUpY;
            if (this.vy < 0) this.vy = 0;
            curWs = tryWs;
          } else {
            voxelHitS = true;
            voxelHitNormalS = subDs >= 0 ? -1 : 1;
            voxelHitType =
              voxelHitType ??
              this.findOverlappingVoxelType(voxels, curWx, this.freeWy + 0.22, tryWs, 0.55, 1.45, 0.55) ??
              2;
          }
        }

        // If already overlapping a newly placed block at current position, push cleanly outside
        if (voxels.overlapsBox(curWx, this.freeWy + 0.22, curWs, 0.55, 1.45, 0.55)) {
          const gx = Math.floor(curWx);
          const gs = Math.floor(curWs);
          const pushL = curWx - (gx - 0.56);
          const pushR = gx + 1.56 - curWx;
          const pushB = curWs - (gs - 0.56);
          const pushF = gs + 1.56 - curWs;
          const minP = Math.min(pushL, pushR, pushB, pushF);
          if (minP === pushL && !voxels.overlapsBox(gx - 0.56, this.freeWy + 0.22, curWs, 0.55, 1.45, 0.55)) {
            curWx = gx - 0.56;
          } else if (minP === pushR && !voxels.overlapsBox(gx + 1.56, this.freeWy + 0.22, curWs, 0.55, 1.45, 0.55)) {
            curWx = gx + 1.56;
          } else if (minP === pushB && !voxels.overlapsBox(curWx, this.freeWy + 0.22, gs - 0.56, 0.55, 1.45, 0.55)) {
            curWs = gs - 0.56;
          } else if (!voxels.overlapsBox(curWx, this.freeWy + 0.22, gs + 1.56, 0.55, 1.45, 0.55)) {
            curWs = gs + 1.56;
          }
        }
      } else {
        curWx += subDx;
        curWs += subDs;
      }

      // 2. Resolve collisions against static world obstacles (trees, rocks, gas stations, diners, posts)
      const obsPassCount =
        extraStaticObstacles &&
        extraStaticObstacles !== this._nearbyObs &&
        extraStaticObstacles.length > 0
          ? 2
          : 1;
      for (let pass = 0; pass < obsPassCount; pass++) {
        const obsList = pass === 0 ? this._nearbyObs : extraStaticObstacles!;
        for (let i = 0; i < obsList.length; i++) {
          const o = obsList[i];
          if (this.freeWy >= o.wy + o.height - 0.12 || this.freeWy + 1.45 <= o.wy + 0.1) continue;
          const bikeH = o.kind === 'pole' ? 0.36 : 0.55;
          const odx = curWx - o.wx;
          const ods = signedTrackDelta(curWs, o.ws);
          const penX = o.halfX + bikeH - Math.abs(odx);
          const penS = o.halfZ + bikeH - Math.abs(ods);
          if (penX > 0 && penS > 0) {
            if (penX < penS) {
              const sgn = odx >= 0 ? 1 : -1;
              curWx += sgn * (penX + 0.015);
              obsHitNormalX = sgn;
            } else {
              const sgn = ods >= 0 ? 1 : -1;
              curWs += sgn * (penS + 0.015);
              obsHitNormalS = sgn;
            }
            obsCollided = true;
            obsHitKind = o.kind;
          }
        }
      }

      if (voxelHitX || voxelHitS || obsCollided) {
        break;
      }
    }

    // Evaluate surface material underfoot (asphalt speed boost, grass/leaves slow drag)
    if (hasVoxels && voxels) {
      const footGy = Math.floor(this.freeWy - 0.08);
      let touchedAsphalt = false;
      let slowHit: BlockType | null = null;
      const minX = Math.floor(curWx - 0.45);
      const maxX = Math.floor(curWx + 0.45);
      const minS = Math.floor(curWs - 0.45);
      const maxS = Math.floor(curWs + 0.45);
      for (let gx = minX; gx <= maxX; gx++) {
        for (let gs = minS; gs <= maxS; gs++) {
          const bt = voxels.getBlock(gx, footGy, gs);
          if (bt === 9) touchedAsphalt = true;
          else if (bt !== null && isSlowVoxel(bt)) slowHit = bt;
        }
      }

      if (touchedAsphalt) {
        this.asphaltBoostTimer = 0.28;
        if (this.blockBoostFeedbackTimer <= 0 && speedMag > 10) {
          this.blockBoostFeedbackTimer = 1.4;
          cb.onBlockEffect?.('boost', 9);
        }
      }
      if (slowHit !== null) {
        this.slowBlockTimer = 0.18;
        st.speed *= Math.exp(-3.4 * step);
        if (Math.abs(st.speed) > 26.0 && st.turboShieldTimer <= 0) {
          st.speed = Math.sign(st.speed) * 26.0;
        }
        if (this.blockSlowFeedbackTimer <= 0) {
          this.blockSlowFeedbackTimer = 0.75;
          const gHere = openWorldGroundY(curWx, curWs);
          cb.onParticles('dust', curWs, curWx - roadX(curWs), Math.max(0.15, this.freeWy - gHere + 0.15), 0);
          cb.onBlockEffect?.('slow', slowHit);
        }
      }
    }

    // Apply voxel collision velocity halt & callback
    if (voxelHitX || voxelHitS) {
      const preSpeed = Math.abs(st.speed);
      const nLen = Math.hypot(voxelHitNormalX, voxelHitNormalS) || 1;
      const nx = voxelHitNormalX / nLen;
      const ns = voxelHitNormalS / nLen;
      const into = -(fwdX * nx + fwdS * ns) * st.speed;
      const hitBt = voxelHitType ?? 2;
      const gFx = openWorldGroundY(curWx, curWs);
      const curLatForFx = curWx - roadX(curWs);
      const curRelYForFx = Math.max(0.35, this.freeWy - gFx + 0.35);

      if (
        preSpeed > 28 &&
        into > 14 &&
        st.invulnTimer <= 0 &&
        st.turboShieldTimer <= 0
      ) {
        this.freeWx = curWx;
        this.freeWs = curWs;
        this.blockHitCooldown = 0.45;
        this.startCrash(nx * 8.0);
        cb.onBlockEffect?.('crash', hitBt);
        cb.onCrash();
        cb.onParticles('crash', this.freeWs, curLatForFx, curRelYForFx, preSpeed * 0.25);
        return;
      }

      // Strictly halt velocity on direct collision; damp sharply on glancing scrape
      if ((voxelHitX && voxelHitS) || into > preSpeed * 0.45) {
        st.speed = 0;
      } else {
        st.speed *= 0.45;
      }

      if (this.blockHitCooldown <= 0 && preSpeed > 1.5) {
        this.blockHitCooldown = 0.35;
        cb.onParticles('spark', curWs, curLatForFx, curRelYForFx, preSpeed * 0.3);
        if (preSpeed > 12 && st.invulnTimer <= 0 && st.turboShieldTimer <= 0) {
          st.hp = Math.max(0, st.hp - 12);
          if (st.hp <= 0) {
            this.freeWx = curWx;
            this.freeWs = curWs;
            this.startCrash(nx * 7.5);
            cb.onBlockEffect?.('crash', hitBt);
            cb.onCrash();
            cb.onParticles('crash', this.freeWs, curLatForFx, curRelYForFx, preSpeed * 0.25);
            return;
          }
        }
        cb.onBlockEffect?.('block', hitBt);
      }
    }

    // Apply static obstacle (tree/rock/building/pole) collision velocity halt & feedback
    if (obsCollided) {
      const preSpeed = Math.abs(st.speed);
      const nLen = Math.hypot(obsHitNormalX, obsHitNormalS) || 1;
      const nx = obsHitNormalX / nLen;
      const ns = obsHitNormalS / nLen;
      const into = -(fwdX * nx + fwdS * ns) * st.speed;
      const gFx = openWorldGroundY(curWx, curWs);
      const curLatForFx = curWx - roadX(curWs);
      const curRelYForFx = Math.max(0.35, this.freeWy - gFx + 0.35);

      if (
        obsHitKind !== 'pole' &&
        preSpeed > 28 &&
        into > 14 &&
        st.invulnTimer <= 0 &&
        st.turboShieldTimer <= 0
      ) {
        this.freeWx = curWx;
        this.freeWs = curWs;
        this.blockHitCooldown = 0.45;
        this.startCrash(nx * 8.0);
        cb.onCrash();
        cb.onParticles('crash', this.freeWs, curLatForFx, curRelYForFx, preSpeed * 0.25);
        return;
      }

      if (into > preSpeed * 0.45) {
        st.speed = 0;
      } else {
        st.speed *= 0.5;
      }

      if (this.blockHitCooldown <= 0 && preSpeed > 2.0) {
        this.blockHitCooldown = 0.32;
        cb.onParticles('spark', curWs, curLatForFx, curRelYForFx, preSpeed * 0.3);
      }
    }

    // Commit resolved open-world coordinates
    this.freeWx = curWx;
    this.freeWs = curWs;

    // 3. Resolve free-roam collisions against highway traffic cars (OBB deflection + close-cut horn!)
    if (traffic.length > 0) {
      const bikeR = 0.68;
      for (let i = 0; i < traffic.length; i++) {
        const car = traffic[i];
        const carY = car.y ?? 0;
        if ((car.wreckedTimer ?? 0) > 0 && carY > 2.2) continue;

        const isTruck = car.type === 4;
        const halfW = isTruck ? 1.32 : 1.06;
        const halfL = isTruck ? 3.7 : 2.3;
        const height = isTruck ? 2.65 : 1.65;

        const carLat = car.x + car.bumpOffset;
        const carWx = roadX(car.s) + carLat;
        const carWs = car.s;
        const dsCar = signedTrackDelta(this.freeWs, carWs);
        if (Math.abs(dsCar) > halfL + 18.0) continue;
        const dxCar = this.freeWx - carWx;
        if (Math.abs(dxCar) > halfW + 6.0) continue;

        sampleRoadFrame(car.s, this._carFrame);
        const fLen = Math.hypot(this._carFrame.tx, -this._carFrame.tz) || 1;
        const ufx = this._carFrame.tx / fLen;
        const ufs = -this._carFrame.tz / fLen;
        const urx = ufs;
        const urs = -ufx;

        const localRight = dxCar * urx + dsCar * urs;
        const localFwd = dxCar * ufx + dsCar * ufs;
        const penW = halfW + bikeR - Math.abs(localRight);
        const penL = halfL + bikeR - Math.abs(localFwd);

        if (penW > 0 && penL > 0) {
          const carBaseY = roadY(car.s) + carY;
          if (this.freeWy >= carBaseY + height - 0.18) {
            if (!car.nearMissed) {
              car.nearMissed = true;
              st.nitro = Math.min(100, st.nitro + 16);
              cb.onNearMiss();
              cb.onParticles('spark', this.freeWs, this.freeWx - roadX(this.freeWs), Math.max(0.5, this.freeWy - openWorldGroundY(this.freeWx, this.freeWs)), Math.abs(st.speed) * 0.4);
            }
            continue;
          }
          if (this.freeWy + 1.45 <= carBaseY + 0.1) continue;

          let nx: number;
          let ns: number;
          let pushDist: number;
          if (penW < penL) {
            const sgn = localRight >= 0 ? 1 : -1;
            nx = urx * sgn;
            ns = urs * sgn;
            pushDist = penW + 0.04;
          } else {
            const sgn = localFwd >= 0 ? 1 : -1;
            nx = ufx * sgn;
            ns = ufs * sgn;
            pushDist = penL + 0.04;
          }

          this.freeWx += nx * pushDist;
          this.freeWs += ns * pushDist;

          const latPushSign = localRight >= 0 ? 1 : -1;
          if ((car.hornCooldown ?? 0) <= 0) {
            car.hornCooldown = 2.4;
            car.hornFlashTimer = 0.45;
            car.honked = true;
            cb.onCarHorn?.(car, 0);
          }

          const gFx = openWorldGroundY(this.freeWx, this.freeWs);
          const fxLat = this.freeWx - roadX(this.freeWs);
          const fxRelY = Math.max(0.45, this.freeWy - gFx + 0.45);

          if (st.turboShieldTimer > 0) {
            car.bumpVel = clamp(car.bumpVel - latPushSign * (isTruck ? 5.5 : 8.5), -10, 10);
            cb.onParticles('spark', this.freeWs, fxLat, fxRelY, Math.abs(st.speed) * 0.5);
            continue;
          }

          const bikeVx = fwdX * st.speed;
          const bikeVs = fwdS * st.speed;
          const carVx = ufx * car.speed;
          const carVs = ufs * car.speed;
          const relInto = -((bikeVx - carVx) * nx + (bikeVs - carVs) * ns);
          car.bumpVel = clamp(car.bumpVel - latPushSign * (isTruck ? 1.8 : 3.2), -9, 9);
          cb.onParticles('spark', this.freeWs, fxLat, fxRelY, Math.max(8, Math.abs(st.speed)) * 0.4);

          if (relInto > 18.0 && st.invulnTimer <= 0) {
            this.startCrash(nx * 8.0);
            cb.onCrash();
            cb.onParticles('crash', this.freeWs, fxLat, fxRelY + 0.25, Math.abs(st.speed) * 0.35);
            return;
          }

          // Realistic deflection: damp speed and nudge heading away from car normal
          st.speed *= relInto > 6 ? 0.42 : 0.65;
          const cross = fwdX * ns - fwdS * nx;
          this.freeYaw += clamp(cross * 0.38, -0.35, 0.35);

          if (relInto > 10.0 && st.invulnTimer <= 0) {
            st.hp = Math.max(0, st.hp - (isTruck ? 16 : 12));
            if (st.hp <= 0) {
              this.startCrash(nx * 7.5);
              cb.onCrash();
              cb.onParticles('crash', this.freeWs, fxLat, fxRelY + 0.25, Math.abs(st.speed) * 0.35);
              return;
            }
          }
        } else if (
          car.speed > 6.0 &&
          (car.frozenTimer ?? 0) <= 0 &&
          (car.wreckedTimer ?? 0) <= 0 &&
          localFwd > halfL &&
          localFwd < halfL + 16.0 &&
          Math.abs(localRight) < halfW + 1.45 &&
          (car.hornCooldown ?? 0) <= 0
        ) {
          // Riding closely across/in front of a moving highway car triggers warning horn
          car.hornCooldown = 2.4;
          car.hornFlashTimer = 0.45;
          car.honked = true;
          cb.onCarHorn?.(car, Math.hypot(dxCar, dsCar));
        }
      }
    }

    // 4. Resolve free-roam collisions against scattered fallen truck cargo debris
    if (fallenCargo && fallenCargo.length > 0) {
      for (let i = 0; i < fallenCargo.length; i++) {
        const box = fallenCargo[i];
        if (!box.active || box.y > 1.2) continue;
        const boxWx = roadX(box.s) + box.x;
        const dsBox = signedTrackDelta(this.freeWs, box.s);
        const dxBox = this.freeWx - boxWx;
        if (Math.abs(dsBox) < 1.3 && Math.abs(dxBox) < 1.15) {
          const boxBaseY = roadY(box.s);
          if (this.freeWy > boxBaseY + 0.7) continue;
          box.active = false;
          cb.onParticles('spark', box.s, box.x, 0.5, Math.abs(st.speed) * 0.4);
          if (st.turboShieldTimer <= 0 && st.invulnTimer <= 0) {
            st.speed *= 0.75;
            st.hp = Math.max(0, st.hp - 12);
            if (st.hp <= 0) {
              this.startCrash((dxBox >= 0 ? 1 : -1) * 7.0);
              cb.onCrash();
              cb.onParticles('crash', this.freeWs, this.freeWx - roadX(this.freeWs), 0.7, Math.abs(st.speed) * 0.35);
              return;
            }
          }
        }
      }
    }

    // 5. Smooth horizontal separation from other riders / bots in free-roam
    for (let i = 0; i < targets.length; i++) {
      const t = targets[i];
      if (t.id === st.id || t.crashed) continue;
      const tWs =
        t.onFoot && t.footWs !== undefined
          ? t.footWs
          : t.freeRoam && t.worldS !== undefined
            ? t.worldS
            : t.s;
      const tWx =
        t.onFoot && t.footWx !== undefined
          ? t.footWx
          : t.freeRoam && t.worldX !== undefined
            ? t.worldX
            : roadX(tWs) + t.x;
      const tWy =
        t.onFoot && t.footWy !== undefined
          ? t.footWy
          : t.freeRoam && t.worldY !== undefined
            ? t.worldY
            : openWorldGroundY(tWx, tWs) + t.y;
      if (Math.abs(tWy - this.freeWy) > 1.45) continue;

      const rdx = this.freeWx - tWx;
      const rds = signedTrackDelta(this.freeWs, tWs);
      const minDist = t.onFoot ? 0.95 : 1.12;
      const dSq = rdx * rdx + rds * rds;
      if (dSq < minDist * minDist) {
        const d = Math.sqrt(dSq);
        const nx = d > 1e-4 ? rdx / d : 1;
        const ns = d > 1e-4 ? rds / d : 0;
        const pen = (minDist - d) * 0.65 + 0.01;
        this.freeWx += nx * pen;
        this.freeWs += ns * pen;
      }
    }

    // Vertical gravity & smooth terrain/block following (cresting hills launches cleanly!)
    const prevGround = openWorldGroundY(prevWx, prevWs);
    const newGround = openWorldGroundY(this.freeWx, this.freeWs);
    const slopeVy = (newGround - prevGround) / step;
    const newSupport = voxels
      ? Math.max(newGround, voxels.getSupportHeight(this.freeWx, this.freeWs, 0.52, 0.52, this.freeWy + 0.35))
      : newGround;

    const prevFreeVy = this.vy;
    if (grounded && this.vy <= 0) {
      // Stick smoothly to climbing slopes & voxel ramps; gently lift off when cresting steep hilltops at high speed
      if (newSupport <= newGround + 0.05 && slopeVy < -6.5 && speedMag > 24) {
        this.vy = Math.max(-2.0, slopeVy * 0.35);
        this.freeWy += this.vy * step;
      } else {
        this.freeWy = newSupport;
        this.vy = 0;
      }
    } else {
      this.freeWy += this.vy * step;
      this.vy -= GRAVITY * step;
    }

    if (this.freeWy <= newSupport) {
      if (!grounded && prevFreeVy < -2.2) {
        const impactSpeed = -prevFreeVy;
        this._landingImpulse = Math.max(
          this._landingImpulse,
          clamp(impactSpeed / 10.5, 0.22, 1.0)
        );
        const curLatLand = this.freeWx - roadX(this.freeWs);
        cb.onParticles(
          'dust',
          this.freeWs - fwdS * 0.5,
          curLatLand - fwdX * 0.5,
          Math.max(0.12, newSupport - newGround + 0.12),
          0
        );
      }
      this.freeWy = newSupport;
      this.vy = 0;
    }

    const relAirY = Math.max(0, this.freeWy - newSupport);
    st.wheelie += ((relAirY > 0.15 ? 0.55 : 0) - st.wheelie) * (1 - Math.exp(-12.5 * step));
    st.wheelAngle = (st.wheelAngle + (st.speed / WHEEL_RADIUS) * step) % (Math.PI * 2);

    // Sync RiderRenderState fields
    const curLat = this.freeWx - roadX(this.freeWs);
    st.s = this.freeWs;
    st.x = curLat;
    st.y = Math.max(0, this.freeWy - newGround);
    st.vx = fwdX * st.speed;
    st.heading = this.freeYaw;
    st.worldX = this.freeWx;
    st.worldY = this.freeWy;
    st.worldS = this.freeWs;
    st.worldVx = fwdX * st.speed;
    st.worldVy = this.vy;
    st.worldVs = fwdS * st.speed;

    // Active melee swing timer, hit detection & clean recovery in free-roam
    if (st.attackSide !== 0) {
      const spec = WEAPONS[st.weapon];
      const inWindup = st.attackPhase < 0.3;
      this.attackTimer += step;
      st.attackPhase = Math.min(1, this.attackTimer / spec.duration);

      if (st.attackPhase >= 0.3 && st.attackPhase <= 0.68) {
        const side = st.attackSide;
        if (inWindup) cb.onMeleeContact?.(side, st.weapon);
        if (!this.hitPatrolThisSwing && cb.onPatrolMeleeContact?.(side, st.weapon, spec.reach)) {
          this.hitPatrolThisSwing = true;
        }
        const knockDir = side === 1 ? -1 : 1;
        const rightX = Math.cos(this.freeYaw);
        const rightS = Math.sin(this.freeYaw);

        for (let i = 0; i < targets.length; i++) {
          const t = targets[i];
          if (t.id === st.id || t.crashed || t.invulnTimer > 0) continue;
          if (this.hitIdsThisSwing.has(t.id)) continue;

          const tWs =
            t.onFoot && t.footWs !== undefined
              ? t.footWs
              : t.freeRoam && t.worldS !== undefined
                ? t.worldS
                : t.s;
          const tWx =
            t.onFoot && t.footWx !== undefined
              ? t.footWx
              : t.freeRoam && t.worldX !== undefined
                ? t.worldX
                : roadX(tWs) + t.x;
          const tWy =
            t.onFoot && t.footWy !== undefined
              ? t.footWy
              : t.freeRoam && t.worldY !== undefined
                ? t.worldY
                : openWorldGroundY(tWx, tWs) + t.y;
          if (Math.abs(tWy - this.freeWy) > 2.2) continue;

          const dwx = tWx - this.freeWx;
          const dws = signedTrackDelta(tWs, this.freeWs);
          const fwdDist = dwx * fwdX + dws * fwdS;
          if (Math.abs(fwdDist) >= 3.8) continue;

          const signedRight = dwx * rightX + dws * rightS;
          const sideDist = side === 1 ? -signedRight : signedRight;
          const bonusReach = soloAssist && t.isBot ? SOLO_MELEE_REACH_BONUS : 0;
          if (sideDist < 0.25 || sideDist > spec.reach + 0.35 + bonusReach || t.turboShieldTimer > 0) continue;

          this.hitIdsThisSwing.add(t.id);
          const dmg = st.weapon === 7 ? 0 : spec.damage;
          const knockX = knockDir * spec.knockback;
          const ko = st.weapon === 7 || dmg <= 0 ? false : t.hp - dmg <= 0;

          const bonusN2o = spec.bonusNitro ?? 0;
          if (ko) {
            st.kos += 1;
            st.nitro = Math.min(100, st.nitro + (36 + bonusN2o) * this.garageMods.nitroRegenMul);
          } else {
            st.nitro = Math.min(100, st.nitro + (16 + bonusN2o) * this.garageMods.nitroRegenMul);
          }

          cb.onHitLanded(t, dmg, side, st.weapon, knockX, ko);
          cb.onParticles(
            'spark',
            t.s,
            t.x,
            1.0 + t.y * 0.5,
            Math.abs(st.speed) * 0.45
          );
        }
      }

      if (this.attackTimer >= spec.duration) {
        st.attackSide = 0;
        st.attackPhase = 0;
        this.attackTimer = 0;
      }
    }

    // Off-road dust / nitro particles
    this.particleTimer += step;
    if (this.particleTimer >= 0.055 && speedMag > 6 && relAirY < 0.2) {
      this.particleTimer = 0;
      cb.onParticles(
        st.nitroActive ? 'nitro' : 'dust',
        st.s - fwdS * 0.9,
        st.x - fwdX * 0.9,
        st.y + 0.15,
        0
      );
    }

    // Subtle high-speed hard-carve drift sparks/dust in free-roam
    if (
      speedMag > DRIFT_FX_MIN_SPEED &&
      Math.abs(steer) > DRIFT_FX_MIN_STEER &&
      relAirY < 0.2
    ) {
      this.driftParticleTimer += step;
      if (this.driftParticleTimer >= 0.07) {
        this.driftParticleTimer = 0;
        this.driftFxToggle = !this.driftFxToggle;
        const driftKind: ParticleKind =
          this.asphaltBoostTimer > 0 && this.driftFxToggle ? 'spark' : 'dust';
        cb.onParticles(
          driftKind,
          st.s - fwdS * 0.85,
          st.x - fwdX * 0.85,
          st.y + 0.12,
          0
        );
      }
    } else {
      this.driftParticleTimer = Math.min(this.driftParticleTimer, 0.03);
    }

    // Seamless auto-rejoin highway racing when riding back onto asphalt facing forward!
    if (
      this.freeRejoinCooldown <= 0 &&
      Math.abs(curLat) < ROAD_HALF_WIDTH - 0.3 &&
      st.speed > 10.0 &&
      Math.abs(this.freeWy - roadY(this.freeWs)) < 1.2
    ) {
      const roadYaw = roadForwardYaw(this.freeWs);
      let angleDiff = (this.freeYaw - roadYaw) % (Math.PI * 2);
      if (angleDiff > Math.PI) angleDiff -= Math.PI * 2;
      if (angleDiff < -Math.PI) angleDiff += Math.PI * 2;
      if (Math.abs(angleDiff) < 0.52) {
        st.freeRoam = false;
        st.heading = 0;
        st.worldX = undefined;
        st.worldY = undefined;
        st.worldS = undefined;
        st.worldVx = 0;
        st.worldVy = 0;
        st.worldVs = 0;
        st.vx = clamp(-Math.sin(angleDiff) * st.speed, -14, 14);
        cb.onReturnTrack?.();
      }
    }
  }
}
