import {
  openWorldGroundY,
  roadX,
  signedTrackDelta,
  wrapTrackS,
} from './RoadMath';
import { BlockType, VoxelRaycastHit, VoxelWorld, wrapGridZ } from './VoxelWorld';
import { StaticObstacle, collectNearbyStaticObstacles } from './WorldObstacles';
import {
  WAND_COLLAPSE_DURATION,
  WAND_SLOW_DURATION,
  WAND_SLOW_SPEED_MULT,
  WAND_STACK_THRESHOLD,
  WAND_STACK_WINDOW,
  type WandHitResult,
} from './types';
import type { FootSurface } from '../audio/RetroAudio';

export interface OnFootActionCallbacks {
  onFootstep?: (sprinting: boolean, surface: FootSurface) => void;
  onJump?: (sprinting: boolean) => void;
  onLand?: (impactSpeed: number, surface: FootSurface) => void;
}

export interface OnFootInput {
  forward: number; // -1..1
  strafe: number; // -1..1 (right positive)
  jump: boolean;
  sprint: boolean;
  lookYawDelta: number;
  lookPitchDelta: number;
}

export interface ParkedBikeState {
  wx: number;
  wy: number;
  ws: number;
  yaw: number;
}

export type OnFootCameraMode = 0 | 1 | 2; // 0: First Person, 1: Third Person Rear, 2: Third Person Front/Selfie

export interface OnFootState {
  active: boolean;
  wx: number;
  wy: number;
  ws: number;
  vx: number;
  vy: number;
  vs: number;
  yaw: number;
  facingYaw: number;
  pitch: number;
  grounded: boolean;
  supportY: number;
  walkPhase: number;
  moveSpeed: number;
  swingTimer: number; // > 0 when breaking/placing block
  firstPerson: boolean;
  cameraMode: OnFootCameraMode;
  selectedBlock: BlockType;
  aimHit: VoxelRaycastHit | null;
  canPlaceAim: boolean;
  parkedBike: ParkedBikeState;
  distToBike: number;
  wandSlow: number;
  wandCollapse: number;
  wandCollapseElapsed: number;
  wandHitStacks: number;
}

const WALK_SPEED = 6.4;
const SPRINT_SPEED = 9.8;
const JUMP_VEL = 9.2; // clears ground-aligned 1m voxel blocks + sloped road plinths (~1.76m peak)
const GRAVITY = 24.0;
const GROUND_ACCEL = 48.0; // m/s² crisp Zelda-style ground acceleration
const GROUND_DECEL = 42.0; // m/s² high-traction ground stopping deceleration
const AIR_ACCEL = 18.0; // m/s² controllable mid-air strafing
const AIR_DRAG = 3.5; // m/s² light air drag when releasing directional input
const COYOTE_TIME = 0.12; // 120ms ledge forgiveness window
const JUMP_BUFFER_TIME = 0.13; // 130ms pre-landing jump input buffer
const PLAYER_HALF_W = 0.34;
const PLAYER_HEIGHT = 1.72;
const EYE_HEIGHT = 1.54;
const BUILD_REACH = 10.5;
const WALK_PHASE_RATE = 1.26; // ~8.06 rad/s (~2.57 steps/s) at 6.4 m/s brisk walk
const SPRINT_PHASE_RATE = 1.14; // ~11.17 rad/s (~3.55 steps/s) at 9.8 m/s athletic sprint
const WALK_PHASE_WRAP = Math.PI * 2048;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function shortestAngleDelta(target: number, current: number): number {
  let diff = (target - current) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  else if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

export class OnFootController {
  readonly state: OnFootState = {
    active: false,
    wx: 0,
    wy: 0,
    ws: 20,
    vx: 0,
    vy: 0,
    vs: 0,
    yaw: 0,
    facingYaw: 0,
    pitch: -0.1,
    grounded: true,
    supportY: 0,
    walkPhase: 0,
    moveSpeed: 0,
    swingTimer: 0,
    firstPerson: true,
    cameraMode: 0,
    selectedBlock: 3, // Oak planks default
    aimHit: null,
    canPlaceAim: false,
    parkedBike: { wx: 0, wy: 0, ws: 20, yaw: 0 },
    distToBike: 0,
    wandSlow: 0,
    wandCollapse: 0,
    wandCollapseElapsed: 0,
    wandHitStacks: 0,
  };

  private prevJump = false;
  private coyoteTimer = 0;
  private jumpBufferTimer = 0;
  private lastStepIndex = 0;
  private footstepCooldown = 0;
  private knockbackTimer = 0;
  private peakFallSpeed = 0;
  private speedMultiplier = 1.0;
  private wandSlowTimer = 0;
  private wandCollapseTimer = 0;
  private wandCollapseElapsed = 0;
  private wandHitStacks = 0;
  private wandStackDecayTimer = 0;
  private readonly _nearbyObs: StaticObstacle[] = [];

  setSpeedMultiplier(mul: number): void {
    this.speedMultiplier = Number.isFinite(mul) ? clamp(mul, 0.5, 2.5) : 1.0;
  }

  getSpeedMultiplier(): number {
    return this.speedMultiplier;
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
    this.syncWandState();
  }

  private syncWandState(): void {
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
    this.syncWandState();
  }

  applyWandHit(dx = 0, ds = 0): WandHitResult {
    const st = this.state;
    if (!st.active) {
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

    if (Number.isFinite(dx) && Number.isFinite(ds)) {
      st.vx = clamp(st.vx + clamp(dx, -6, 6) * 0.35, -12, 12);
      st.vs = clamp(st.vs + clamp(ds, -6, 6) * 0.35, -12, 12);
    }

    if (this.wandHitStacks >= WAND_STACK_THRESHOLD) {
      this.wandHitStacks = 0;
      this.wandStackDecayTimer = 0;
      this.wandSlowTimer = 0;
      this.wandCollapseTimer = WAND_COLLAPSE_DURATION;
      this.wandCollapseElapsed = 0;
      st.swingTimer = 0;
      this.jumpBufferTimer = 0;
      this.syncWandState();
      return {
        applied: true,
        ignoredBecauseCollapsed: false,
        stacks: WAND_STACK_THRESHOLD,
        triggeredCollapse: true,
      };
    }

    this.wandSlowTimer = WAND_SLOW_DURATION;
    this.syncWandState();
    return {
      applied: true,
      ignoredBecauseCollapsed: false,
      stacks: this.wandHitStacks,
      triggeredCollapse: false,
    };
  }

  private detectFootSurface(voxels: VoxelWorld): FootSurface {
    const st = this.state;
    const gx = Math.floor(st.wx);
    const gy = Math.floor(st.wy - 0.14);
    const gz = wrapGridZ(Math.floor(st.ws));
    const underBlock = voxels.getBlock(gx, gy, gz);
    if (underBlock !== null) {
      if (underBlock === 3 || underBlock === 5) return 'wood';
      if (underBlock === 1 || underBlock === 6) return 'grass';
      return 'stone';
    }
    const distFromRoad = Math.abs(st.wx - roadX(st.ws));
    return distFromRoad <= 7.8 ? 'stone' : 'grass';
  }

  private overlapsStaticObstacles(
    wx: number,
    wy: number,
    ws: number,
    halfW: number,
    height: number
  ): boolean {
    const obs = this._nearbyObs;
    for (let i = 0; i < obs.length; i++) {
      const o = obs[i];
      if (wy + 0.08 >= o.wy + o.height || wy + height <= o.wy) continue;
      const effHalfX = o.kind === 'pole' ? o.halfX * 0.72 : o.halfX;
      const effHalfZ = o.kind === 'pole' ? o.halfZ * 0.72 : o.halfZ;
      if (
        Math.abs(wx - o.wx) < effHalfX + halfW &&
        Math.abs(signedTrackDelta(ws, o.ws)) < effHalfZ + halfW
      ) {
        return true;
      }
    }
    return false;
  }

  private pushOutOfStaticObstacles(): void {
    const st = this.state;
    const obs = this._nearbyObs;
    for (let i = 0; i < obs.length; i++) {
      const o = obs[i];
      if (st.wy + 0.08 >= o.wy + o.height || st.wy + PLAYER_HEIGHT <= o.wy) continue;
      const effHalfX = o.kind === 'pole' ? o.halfX * 0.72 : o.halfX;
      const effHalfZ = o.kind === 'pole' ? o.halfZ * 0.72 : o.halfZ;
      const dx = st.wx - o.wx;
      const ds = signedTrackDelta(st.ws, o.ws);
      const penX = effHalfX + PLAYER_HALF_W - Math.abs(dx);
      const penS = effHalfZ + PLAYER_HALF_W - Math.abs(ds);
      if (penX > 0 && penS > 0) {
        if (penX < penS) {
          st.wx += (dx >= 0 ? 1 : -1) * (penX + 0.01);
          st.vx = 0;
        } else {
          st.ws += (ds >= 0 ? 1 : -1) * (penS + 0.01);
          st.vs = 0;
        }
      }
    }
  }

  dismountFromBike(
    bikeWx: number,
    bikeWy: number,
    bikeWs: number,
    bikeYaw: number,
    voxels: VoxelWorld
  ): void {
    const st = this.state;
    st.active = true;
    st.parkedBike.wx = bikeWx;
    st.parkedBike.wy = bikeWy;
    st.parkedBike.ws = bikeWs;
    st.parkedBike.yaw = bikeYaw;

    collectNearbyStaticObstacles(bikeWx, bikeWs, 12, this._nearbyObs);

    // Step off to the left side of the bike if clear, else right side
    const leftX = -Math.cos(bikeYaw);
    const leftS = -Math.sin(bikeYaw);
    let spawnWx = bikeWx + leftX * 1.45;
    let spawnWs = bikeWs + leftS * 1.45;
    let spawnWy = Math.max(
      openWorldGroundY(spawnWx, spawnWs),
      voxels.getSupportHeight(spawnWx, spawnWs, PLAYER_HALF_W, PLAYER_HALF_W, bikeWy + 1.1)
    );

    if (
      voxels.overlapsBox(spawnWx, spawnWy, spawnWs, PLAYER_HALF_W, PLAYER_HEIGHT, PLAYER_HALF_W) ||
      this.overlapsStaticObstacles(spawnWx, spawnWy, spawnWs, PLAYER_HALF_W, PLAYER_HEIGHT)
    ) {
      spawnWx = bikeWx - leftX * 1.45;
      spawnWs = bikeWs - leftS * 1.45;
      spawnWy = Math.max(
        openWorldGroundY(spawnWx, spawnWs),
        voxels.getSupportHeight(spawnWx, spawnWs, PLAYER_HALF_W, PLAYER_HALF_W, bikeWy + 1.1)
      );
    }

    st.wx = spawnWx;
    st.wy = spawnWy;
    st.ws = spawnWs;
    st.vx = 0;
    st.vy = 0;
    st.vs = 0;
    st.yaw = bikeYaw;
    st.facingYaw = bikeYaw;
    st.pitch = -0.28;
    st.grounded = true;
    st.supportY = spawnWy;
    st.walkPhase = 0;
    st.moveSpeed = 0;
    st.swingTimer = 0;
    st.distToBike = 1.45;
    this.prevJump = false;
    this.coyoteTimer = COYOTE_TIME;
    this.jumpBufferTimer = 0;
    this.lastStepIndex = 0;
    this.footstepCooldown = 0;
    this.knockbackTimer = 0;
    this.peakFallSpeed = 0;
    this.clearWandEffects();
  }

  mountBike(): ParkedBikeState {
    const st = this.state;
    st.active = false;
    st.aimHit = null;
    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;
    this.knockbackTimer = 0;
    this.peakFallSpeed = 0;
    this.clearWandEffects();
    return { ...st.parkedBike };
  }

  summonBikeNearPlayer(voxels: VoxelWorld): ParkedBikeState {
    const st = this.state;
    const fwdX = -Math.sin(st.yaw);
    const fwdS = Math.cos(st.yaw);
    const bx = st.wx + fwdX * 2.2;
    const bs = st.ws + fwdS * 2.2;
    const by = Math.max(
      openWorldGroundY(bx, bs),
      voxels.getSupportHeight(bx, bs, 0.45, 0.85, st.wy + 1.2)
    );
    st.parkedBike.wx = bx;
    st.parkedBike.wy = by;
    st.parkedBike.ws = bs;
    st.parkedBike.yaw = st.yaw;
    st.distToBike = 2.2;
    return { ...st.parkedBike };
  }

  selectBlock(type: BlockType): void {
    this.state.selectedBlock = type;
  }

  cycleBlock(delta: number): BlockType {
    const idx = ((this.state.selectedBlock - 1 + delta) % 10 + 10) % 10;
    this.state.selectedBlock = (idx + 1) as BlockType;
    return this.state.selectedBlock;
  }

  cycleCameraMode(): 0 | 1 | 2 {
    const next = (((this.state.cameraMode + 1) % 3) as 0 | 1 | 2);
    this.state.cameraMode = next;
    this.state.firstPerson = next === 0;
    return next;
  }

  setCameraMode(mode: OnFootCameraMode): void {
    this.state.cameraMode = mode;
    this.state.firstPerson = mode === 0;
  }

  togglePerspective(): boolean {
    const next: OnFootCameraMode = this.state.cameraMode === 0 ? 1 : 0;
    this.state.cameraMode = next;
    this.state.firstPerson = next === 0;
    return this.state.firstPerson;
  }

  teleportTo(wx: number, ws: number, voxels: VoxelWorld): void {
    if (!Number.isFinite(wx) || !Number.isFinite(ws)) return;
    const targetWs = wrapTrackS(ws);
    const st = this.state;
    const groundY = openWorldGroundY(wx, targetWs);
    let safeY = Math.max(
      groundY,
      voxels.getSupportHeight(wx, targetWs, PLAYER_HALF_W, PLAYER_HALF_W, groundY + 64)
    );
    let guard = 0;
    while (
      guard < 32 &&
      voxels.overlapsBox(wx, safeY + 0.05, targetWs, PLAYER_HALF_W, PLAYER_HEIGHT - 0.05, PLAYER_HALF_W)
    ) {
      safeY += 1.0;
      guard++;
    }

    st.wx = wx;
    st.wy = safeY;
    st.ws = targetWs;
    st.vx = 0;
    st.vy = 0;
    st.vs = 0;
    st.grounded = true;
    st.supportY = safeY;
    st.facingYaw = st.yaw;
    st.moveSpeed = 0;
    st.swingTimer = 0;
    st.aimHit = null;
    this.prevJump = false;
    this.coyoteTimer = COYOTE_TIME;
    this.jumpBufferTimer = 0;
    this.lastStepIndex = Math.floor((st.walkPhase + Math.PI * 0.5) / Math.PI);
    this.footstepCooldown = 0;
    this.knockbackTimer = 0;
    this.peakFallSpeed = 0;
    this.clearWandEffects();

    // Move parked bike cleanly beside the player on safe ground
    const rightX = Math.cos(st.yaw);
    const rightS = Math.sin(st.yaw);
    const bx = wx + rightX * 2.1;
    const bs = wrapTrackS(targetWs + rightS * 2.1);
    const bikeGround = openWorldGroundY(bx, bs);
    let by = Math.max(
      bikeGround,
      voxels.getSupportHeight(bx, bs, 0.45, 0.85, bikeGround + 64)
    );
    let bGuard = 0;
    while (bGuard < 32 && voxels.overlapsBox(bx, by + 0.05, bs, 0.45, 1.4, 0.45)) {
      by += 1.0;
      bGuard++;
    }
    st.parkedBike.wx = bx;
    st.parkedBike.wy = by;
    st.parkedBike.ws = bs;
    st.parkedBike.yaw = st.yaw;
    st.distToBike = Math.hypot(st.wx - bx, st.wy - by, signedTrackDelta(st.ws, bs));
  }

  triggerSwing(): void {
    if (this.wandCollapseTimer > 0) return;
    this.state.swingTimer = 0.24;
  }

  /**
   * Applies a physical knockback impulse when the player takes damage/explosions while on foot.
   */
  applyKnockback(dx: number, ds: number, jumpVy = 4.8): void {
    const st = this.state;
    if (!st.active) return;

    const impX = Number.isFinite(dx) ? clamp(dx, -22, 22) : 0;
    const impS = Number.isFinite(ds) ? clamp(ds, -22, 22) : 0;
    st.vx += impX;
    st.vs += impS;

    const horizSpd = Math.hypot(st.vx, st.vs);
    if (horizSpd > 24) {
      const scale = 24 / horizSpd;
      st.vx *= scale;
      st.vs *= scale;
    }

    if (Number.isFinite(jumpVy) && jumpVy > 0) {
      st.vy = Math.max(st.vy, clamp(jumpVy, 0, 12));
      st.grounded = false;
      this.coyoteTimer = 0;
    }

    this.knockbackTimer = Math.max(this.knockbackTimer, 0.28);
  }

  getEyePosition(): { wx: number; wy: number; ws: number } {
    return {
      wx: this.state.wx,
      wy: this.state.wy + EYE_HEIGHT,
      ws: this.state.ws,
    };
  }

  getLookDirection(): { dx: number; dy: number; ds: number } {
    const cp = Math.cos(this.state.pitch);
    return {
      dx: -Math.sin(this.state.yaw) * cp,
      dy: Math.sin(this.state.pitch),
      ds: Math.cos(this.state.yaw) * cp,
    };
  }

  /**
   * Returns the exact crosshair ray in world (wx, wy, ws) space.
   * Aligns with the actual camera in 3rd-person rear mode so the reticle matches the hit point with zero parallax!
   */
  getAimRay(): {
    ox: number;
    oy: number;
    os: number;
    dx: number;
    dy: number;
    ds: number;
    maxDist: number;
    minDist: number;
  } {
    const st = this.state;
    const eye = this.getEyePosition();
    const look = this.getLookDirection();

    if (st.cameraMode === 1) {
      // Match WorldRenderer's 3rd-person rear camera exactly
      const backDist = 4.3;
      const camWx = st.wx - look.dx * backDist;
      const camWs = st.ws - look.ds * backDist;
      const groundAtCam = openWorldGroundY(camWx, camWs);
      const camWy = Math.max(groundAtCam + 0.55, eye.wy - look.dy * backDist + 0.65);

      const targetWx = st.wx + look.dx * 10;
      const targetWy = eye.wy + look.dy * 10;
      const targetWs = st.ws + look.ds * 10;

      const rdx = targetWx - camWx;
      const rdy = targetWy - camWy;
      const rds = targetWs - camWs;
      const rLen = Math.hypot(rdx, rdy, rds) || 1;
      const camToPlayerDist = Math.hypot(st.wx - camWx, eye.wy - camWy, st.ws - camWs);

      return {
        ox: camWx,
        oy: camWy,
        os: camWs,
        dx: rdx / rLen,
        dy: rdy / rLen,
        ds: rds / rLen,
        maxDist: camToPlayerDist + BUILD_REACH,
        minDist: Math.max(0, camToPlayerDist - 0.25),
      };
    }

    return {
      ox: eye.wx,
      oy: eye.wy,
      os: eye.ws,
      dx: look.dx,
      dy: look.dy,
      ds: look.ds,
      maxDist: BUILD_REACH,
      minDist: 0,
    };
  }

  /**
   * Checks whether placing a voxel at (gx, gy, gz) would intersect the player's body.
   * Uses a slightly forgiving horizontal radius (0.28m) and allows jump-pillaring beneath feet.
   */
  wouldIntersectPlayer(gx: number, gy: number, gz: number): boolean {
    const st = this.state;
    const placeHalfW = 0.28;
    const ds = signedTrackDelta(gz + 0.5, st.ws);
    if (Math.abs(ds) >= 0.5 + placeHalfW) return false;
    if (gx + 1 <= st.wx - placeHalfW || gx >= st.wx + placeHalfW) return false;
    if (gy + 1 <= st.wy + 0.05 || gy >= st.wy + PLAYER_HEIGHT - 0.05) return false;
    return true;
  }

  /**
   * Returns true if placing at (gx, gy, gz) overlaps only the player's lower legs/feet during a jump
   * and there is headroom to cleanly lift the player onto the new block top (Minecraft jump-towering).
   */
  private canLiftOntoBlock(gx: number, gy: number, gz: number, voxels: VoxelWorld): boolean {
    const st = this.state;
    if (st.wy < gy + 0.38) return false;
    if (st.grounded && st.wy < gy + 0.65) return false;
    const liftY = gy + 1.0;
    if (voxels.overlapsBox(st.wx, liftY + 0.02, st.ws, 0.28, PLAYER_HEIGHT - 0.04, 0.28)) {
      return false;
    }
    return true;
  }

  canPlaceAt(gx: number, gy: number, gz: number, voxels: VoxelWorld): boolean {
    if (voxels.hasBlock(gx, gy, gz)) return false;
    if (!this.wouldIntersectPlayer(gx, gy, gz)) return true;
    return this.canLiftOntoBlock(gx, gy, gz, voxels);
  }

  /**
   * After placing a block at (gx, gy, gz), smoothly lifts the player onto its top surface
   * when jump-pillaring directly beneath themselves.
   */
  tryLiftOntoPlacedBlock(gx: number, gy: number, gz: number, voxels: VoxelWorld): void {
    const st = this.state;
    if (!this.wouldIntersectPlayer(gx, gy, gz)) return;
    if (!this.canLiftOntoBlock(gx, gy, gz, voxels)) return;
    st.wy = gy + 1.0;
    if (st.vy < 0) st.vy = 0;
    st.grounded = true;
    st.supportY = st.wy;
    this.coyoteTimer = COYOTE_TIME;
  }

  refreshAim(voxels: VoxelWorld): void {
    const st = this.state;
    if (!st.active) {
      st.aimHit = null;
      st.canPlaceAim = false;
      return;
    }
    const ray = this.getAimRay();
    const hit = voxels.raycast(
      ray.ox,
      ray.oy,
      ray.os,
      ray.dx,
      ray.dy,
      ray.ds,
      ray.maxDist,
      ray.minDist
    );
    st.aimHit = hit;
    st.canPlaceAim = hit ? this.canPlaceAt(hit.placeX, hit.placeY, hit.placeZ, voxels) : false;
  }

  update(
    dt: number,
    input: OnFootInput,
    voxels: VoxelWorld,
    callbacks?: OnFootActionCallbacks | (() => void)
  ): void {
    const st = this.state;
    if (!st.active) return;

    const cb: OnFootActionCallbacks =
      typeof callbacks === 'function' ? { onFootstep: () => callbacks() } : (callbacks ?? {});

    const step = dt > 0.05 ? 0.05 : dt < 0.0001 ? 0.0001 : dt;
    const wasGrounded = st.grounded;

    // 1. Update look orientation
    st.yaw += input.lookYawDelta;
    st.pitch = clamp(st.pitch + input.lookPitchDelta, -1.36, 1.36);

    if (st.swingTimer > 0) {
      st.swingTimer = Math.max(0, st.swingTimer - step);
    }
    if (this.knockbackTimer > 0) {
      this.knockbackTimer = Math.max(0, this.knockbackTimer - step);
    }
    this.stepWandTimers(step);
    const isWandCollapsed = this.wandCollapseTimer > 0;
    const isWandSlowed = !isWandCollapsed && this.wandSlowTimer > 0;

    // 2. Horizontal movement relative to camera yaw (locked to 0 while collapsed on ground)
    const fwdX = -Math.sin(st.yaw);
    const fwdS = Math.cos(st.yaw);
    const rightX = Math.cos(st.yaw);
    const rightS = Math.sin(st.yaw);

    let moveX = isWandCollapsed ? 0 : fwdX * input.forward + rightX * input.strafe;
    let moveS = isWandCollapsed ? 0 : fwdS * input.forward + rightS * input.strafe;
    const moveLen = Math.hypot(moveX, moveS);
    if (moveLen > 1) {
      moveX /= moveLen;
      moveS /= moveLen;
    }

    const spdMul = this.speedMultiplier * (isWandSlowed ? WAND_SLOW_SPEED_MULT : 1.0);
    const effWalkSpeed = WALK_SPEED * spdMul;
    const effSprintSpeed = SPRINT_SPEED * spdMul;
    const wantsSprint = !isWandCollapsed && input.sprint;
    const maxSpd = wantsSprint ? effSprintSpeed : effWalkSpeed;
    const inKnockback = this.knockbackTimer > 0;
    const hasMoveInput = !isWandCollapsed && moveLen >= 0.02;
    const targetVx = hasMoveInput ? moveX * maxSpd : 0;
    const targetVs = hasMoveInput ? moveS * maxSpd : 0;

    // Smooth high-traction ground accel/decel & controllable Zelda-style air-strafe
    let accelRate: number;
    if (inKnockback) {
      accelRate = st.grounded ? (hasMoveInput ? 14.0 : 18.0) : hasMoveInput ? 7.0 : 3.0;
    } else if (st.grounded) {
      if (hasMoveInput) {
        const velDot = st.vx * moveX + st.vs * moveS;
        accelRate = (velDot < -0.5 ? GROUND_ACCEL * 1.25 : GROUND_ACCEL) * spdMul;
      } else {
        accelRate = GROUND_DECEL;
      }
    } else {
      accelRate = hasMoveInput ? AIR_ACCEL * spdMul : AIR_DRAG;
    }

    const dvx = targetVx - st.vx;
    const dvs = targetVs - st.vs;
    const dvLen = Math.hypot(dvx, dvs);
    const maxDelta = accelRate * step;
    if (dvLen <= maxDelta || dvLen < 1e-6) {
      st.vx = targetVx;
      st.vs = targetVs;
    } else {
      const scale = maxDelta / dvLen;
      st.vx += dvx * scale;
      st.vs += dvs * scale;
    }

    // 3. Coyote Time (0.12s) & Jump Input Buffer (0.13s)
    if (st.grounded) {
      this.coyoteTimer = COYOTE_TIME;
    } else if (this.coyoteTimer > 0) {
      this.coyoteTimer = Math.max(0, this.coyoteTimer - step);
    }

    const jumpPressed = !isWandCollapsed && input.jump && !this.prevJump;
    this.prevJump = !isWandCollapsed && input.jump;
    if (isWandCollapsed) {
      this.jumpBufferTimer = 0;
    } else if (jumpPressed) {
      this.jumpBufferTimer = JUMP_BUFFER_TIME;
    } else if (this.jumpBufferTimer > 0) {
      this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - step);
    }

    if (!isWandCollapsed && this.jumpBufferTimer > 0 && (st.grounded || this.coyoteTimer > 0)) {
      st.vy = JUMP_VEL;
      st.grounded = false;
      this.coyoteTimer = 0;
      this.jumpBufferTimer = 0;
      this.peakFallSpeed = 0;
      cb.onJump?.(wantsSprint && Math.hypot(st.vx, st.vs) > effWalkSpeed * 0.9);
    }
    const jumpedThisFrame = wasGrounded && !st.grounded && st.vy > 0;

    // 4. Gravity
    st.vy -= GRAVITY * step;
    if (st.vy < -32) st.vy = -32;
    if (!st.grounded && st.vy < 0) {
      this.peakFallSpeed = Math.max(this.peakFallSpeed, -st.vy);
    }

    // 5. Axis-separated AABB collision resolution (X -> S -> Y) against voxels + static world obstacles
    collectNearbyStaticObstacles(st.wx, st.ws, 16, this._nearbyObs);

    const prevWx = st.wx;
    const prevWs = st.ws;
    const nextWx = st.wx + st.vx * step;
    if (
      !voxels.overlapsBox(nextWx, st.wy + 0.08, st.ws, PLAYER_HALF_W, PLAYER_HEIGHT - 0.08, PLAYER_HALF_W) &&
      !this.overlapsStaticObstacles(nextWx, st.wy, st.ws, PLAYER_HALF_W, PLAYER_HEIGHT)
    ) {
      st.wx = nextWx;
    } else {
      st.vx = 0;
    }

    const nextWs = st.ws + st.vs * step;
    if (
      !voxels.overlapsBox(st.wx, st.wy + 0.08, nextWs, PLAYER_HALF_W, PLAYER_HEIGHT - 0.08, PLAYER_HALF_W) &&
      !this.overlapsStaticObstacles(st.wx, st.wy, nextWs, PLAYER_HALF_W, PLAYER_HEIGHT)
    ) {
      st.ws = nextWs;
    } else {
      st.vs = 0;
    }

    // Safety push-out if already overlapping a static obstacle (e.g. after dismount/teleport)
    this.pushOutOfStaticObstacles();

    // Infinite open world: zero lateral walls!
    // Vertical resolution (blocks + static obstacle tops + natural open-world ground)
    const prevWy = st.wy;
    let nextWy = st.wy + st.vy * step;
    const groundY = openWorldGroundY(st.wx, st.ws);
    const horizStep = Math.hypot(st.wx - prevWx, signedTrackDelta(st.ws, prevWs));

    let staticSupport = groundY;
    for (let i = 0; i < this._nearbyObs.length; i++) {
      const o = this._nearbyObs[i];
      const effHalfX = o.kind === 'pole' ? o.halfX * 0.72 : o.halfX;
      const effHalfZ = o.kind === 'pole' ? o.halfZ * 0.72 : o.halfZ;
      if (
        Math.abs(st.wx - o.wx) < effHalfX + PLAYER_HALF_W - 0.02 &&
        Math.abs(signedTrackDelta(st.ws, o.ws)) < effHalfZ + PLAYER_HALF_W - 0.02
      ) {
        const top = o.wy + o.height;
        if (top > staticSupport && top <= prevWy + 0.25) {
          staticSupport = top;
        }
      }
    }
    const supportY = Math.max(
      staticSupport,
      voxels.getSupportHeight(st.wx, st.ws, PLAYER_HALF_W, PLAYER_HALF_W, prevWy + 0.25)
    );

    if (st.vy > 0) {
      // Head bump check against ceiling blocks
      if (voxels.overlapsBox(st.wx, nextWy, st.ws, PLAYER_HALF_W, PLAYER_HEIGHT, PLAYER_HALF_W)) {
        const ceilingY = Math.floor(nextWy + PLAYER_HEIGHT);
        nextWy = Math.max(prevWy, ceilingY - PLAYER_HEIGHT - 0.01);
        st.vy = 0;
      }
      st.grounded = false;
    } else {
      // Downhill slope-gluing tolerance: keeps sprinting glued to rolling roads & hillsides at any FPS (60/120/240Hz)
      // without flickering grounded true/false, while still dropping cleanly off 1m voxel ledges!
      const slopeSnapTol =
        wasGrounded && !jumpedThisFrame
          ? Math.min(0.42, horizStep * 1.2 + 0.09)
          : 0.004;
      if (nextWy <= supportY + slopeSnapTol) {
        nextWy = supportY;
        st.vy = 0;
        st.grounded = true;
      } else {
        st.grounded = false;
      }
    }

    // Never sink below ground when walking up slopes
    if (nextWy < groundY) {
      nextWy = groundY;
      st.vy = 0;
      st.grounded = true;
    }
    st.wy = nextWy;
    st.supportY = st.grounded ? nextWy : Math.min(nextWy, Math.max(groundY, supportY));

    // 6. Landing detection, buffered touchdown jump & surface-aware walking / sprinting footsteps
    if (!wasGrounded && st.grounded) {
      if (this.peakFallSpeed >= 2.2) {
        cb.onLand?.(this.peakFallSpeed, this.detectFootSurface(voxels));
      }
      this.peakFallSpeed = 0;
      this.coyoteTimer = COYOTE_TIME;
      if (!isWandCollapsed && this.jumpBufferTimer > 0) {
        // Effortless buffered landing-jump combo immediately on touchdown!
        st.vy = JUMP_VEL;
        st.grounded = false;
        this.coyoteTimer = 0;
        this.jumpBufferTimer = 0;
        cb.onJump?.(wantsSprint && Math.hypot(st.vx, st.vs) > effWalkSpeed * 0.9);
      }
    } else if (st.grounded) {
      this.peakFallSpeed = 0;
      this.coyoteTimer = COYOTE_TIME;
    }

    if (this.footstepCooldown > 0) {
      this.footstepCooldown = Math.max(0, this.footstepCooldown - step);
    }

    st.moveSpeed = Math.hypot(st.vx, st.vs);
    if (!isWandCollapsed && st.grounded && st.moveSpeed > 0.35) {
      const sprintT = clamp(
        (st.moveSpeed - effWalkSpeed * 0.95) / Math.max(0.5, effSprintSpeed - effWalkSpeed * 0.95),
        0,
        1
      );
      const isSprinting = wantsSprint && sprintT > 0.35;
      const phaseRate = WALK_PHASE_RATE + (SPRINT_PHASE_RATE - WALK_PHASE_RATE) * sprintT;
      st.walkPhase += st.moveSpeed * step * phaseRate;
      if (st.walkPhase >= WALK_PHASE_WRAP) {
        st.walkPhase -= WALK_PHASE_WRAP;
        this.lastStepIndex = Math.floor((st.walkPhase + Math.PI * 0.5) / Math.PI);
      } else {
        const stepIdx = Math.floor((st.walkPhase + Math.PI * 0.5) / Math.PI);
        if (stepIdx !== this.lastStepIndex) {
          this.lastStepIndex = stepIdx;
          if (this.footstepCooldown <= 0) {
            this.footstepCooldown = isSprinting ? 0.14 : 0.19;
            cb.onFootstep?.(isSprinting, this.detectFootSurface(voxels));
          }
        }
      }
    } else {
      this.lastStepIndex = Math.floor((st.walkPhase + Math.PI * 0.5) / Math.PI);
    }

    // 6b. Smooth 3rd-person character facing direction (locked while collapsed on ground;
    // aligns with travel vector while moving, snaps to aim on swing, faces aim when idle in 3P!)
    if (isWandCollapsed) {
      // Keep character body facing locked on ground while camera orbits freely
    } else if (st.firstPerson) {
      st.facingYaw = st.yaw;
    } else if (st.swingTimer > 0) {
      const dAim = shortestAngleDelta(st.yaw, st.facingYaw);
      st.facingYaw += dAim * (1 - Math.exp(-24.0 * step));
    } else if (st.moveSpeed > 0.35) {
      const moveYaw = Math.atan2(-st.vx, st.vs);
      const dMove = shortestAngleDelta(moveYaw, st.facingYaw);
      st.facingYaw += dMove * (1 - Math.exp(-13.5 * step));
    } else if (st.cameraMode === 1) {
      const dIdle = shortestAngleDelta(st.yaw, st.facingYaw);
      if (Math.abs(dIdle) < 0.002) {
        st.facingYaw = st.yaw;
      } else {
        st.facingYaw += dIdle * (1 - Math.exp(-11.5 * step));
      }
    } else if (st.cameraMode === 2) {
      const dSelfie = shortestAngleDelta(st.yaw, st.facingYaw);
      st.facingYaw += dSelfie * (1 - Math.exp(-7.5 * step));
    }

    // 7. Distance to parked bike
    const dBikeX = st.wx - st.parkedBike.wx;
    const dBikeS = signedTrackDelta(st.ws, st.parkedBike.ws);
    const dBikeY = st.wy - st.parkedBike.wy;
    st.distToBike = Math.hypot(dBikeX, dBikeY, dBikeS);

    // 8. Raycast for Minecraft block highlight / placement target
    this.refreshAim(voxels);
  }
}
