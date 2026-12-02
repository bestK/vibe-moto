/**
 * Unified Biomechanical Combat Motion System
 * ------------------------------------------
 * Single source of truth for melee & punch animations across EVERY character model and view mode:
 *  - 1P First-Person Viewmodel (Shoulder-IK HQ sculpted arm, Shoulder-IK Pixel arm, held block, all 11 weapons)
 *  - 3P On-Foot Humanoid Rigs (HQ GLB skeletal rig & Pixel/Custom voxel rig)
 *  - 3P Motorcycle Riding Rigs (HQ GLB skeletal rig & Pixel/Custom voxel rig, left/right attacks)
 *  - Stylized Crescent Slash Arc VFX (1P & 3P unified envelope + orientation)
 *  - Any future custom character or NPC model
 *
 * Every attack uses C1-continuous, slow-in / explosive-snap / weighted-follow-through / elliptical-return
 * kinematics with automatic 2-hit combo alternation (0 = Forehand Diagonal Slash, 1 = Backhand Cross-Cut).
 *
 * Zero per-frame allocations: callers pass reusable `AttackMotionPose` / `FirstPersonFrame` structs.
 */

export type AttackArchetype = 'jab' | 'cleave' | 'whip' | 'heavy' | 'sweep' | 'buzz';

export interface AttackMotionPose {
  /** Normalized progress 0..1 */
  progress: number;
  /** Combo strike index (0 = forehand right-to-left, 1 = backhand left-to-right cross-cut) */
  comboStep: 0 | 1;
  /** Overall active blend 0..1 (0 at rest) */
  active: number;
  /** C1-smooth anticipation coil 0..1 */
  windup: number;
  /** Sharp explosive strike impulse 0..1 */
  strike: number;
  /** Lagged follow-through inertia 0..1 */
  follow: number;
  /** Curved elliptical recovery arc 0..1 */
  returnArc: number;

  // --- Shared Pelvis / Spine Kinematics (radians) ---
  /** Pelvis / hips counter-coil & drive into strike */
  hipsYaw: number;
  /** Subtle athletic knee & pelvis weight dip (0..1) on impact */
  stanceDip: number;
  torsoYaw: number;
  torsoPitch: number;
  torsoRoll: number;
  headCounterYaw: number;

  // --- Standardized 3P Attacking Arm Joint Deltas (radians) ---
  /** Positive lifts upper arm higher; drops cleanly into chest-height diagonal sweep on strike */
  shoulderLift: number;
  /** Positive swings upper arm forward toward target; negative draws back during windup */
  shoulderFwd: number;
  /** Positive sweeps arm inward across chest; negative opens outward during windup/backhand */
  shoulderCross: number;
  /** Positive bends/cocks elbow; negative extends elbow cleanly into the strike */
  elbowDelta: number;
  /** Forearm pronation/supination twist during swing */
  forearmTwist: number;
  /** Wrist cock (-) -> explosive whip snap (+) */
  wristSnap: number;
  /** Counter-balance forward swing on off-hand arm */
  offArmFwd: number;
  /** Counter-balance lift on off-hand arm */
  offArmLift: number;

  // --- Standardized Riding Side-Attack Channels (side: -1 left, +1 right) ---
  /** Signed smooth swing (-0.62 windup -> +1.60 peak strike -> 0 return) */
  rideSwing: number;
  /** Outward side-kick blend 0..1 (for unarmed riding kick) */
  rideKick: number;
  /** Extra shoulder pitch lift for long melee weapons while riding */
  rideWeaponLift: number;

  // --- Standardized 1P Viewmodel Offsets (camera-local meters & radians) ---
  fpPosX: number;
  fpPosY: number;
  fpPosZ: number;
  fpRotX: number;
  fpRotY: number;
  fpRotZ: number;
  /** Subtle wrist lag for pixel arm & secondary hand springiness */
  fpArmLagX: number;
  fpArmLagZ: number;
  /** High-frequency tip vibration envelope (used by AV wand weapon 7) */
  buzzEnvelope: number;

  // --- Standardized Stylized Crescent Slash VFX Channels ---
  /** Opacity/intensity of crescent motion-blur trail (0 outside active strike window) */
  slashAlpha: number;
  /** Normalized travel along the slash arc (0..1) for sweeping trail rotation */
  slashSweep: number;
  /** Roll tilt of the slash plane in radians (diagonal cleave vs horizontal sweep vs backhand) */
  slashTilt: number;
  /** Scale multiplier of the crescent ribbon */
  slashScale: number;
  /** Hex tint color matching weapon archetype */
  slashColor: number;
}

export interface FirstPersonFrame {
  /** Horizontal placement scale (1.0 desktop/landscape -> ~0.44 narrow mobile portrait) */
  xScale: number;
  /** Vertical baseline lift on portrait phones so hand & cuff sit cleanly above touch controls */
  yOffset: number;
  /** Depth adjustment on portrait phones */
  zOffset: number;
  /** Uniform viewmodel scale factor */
  scale: number;
  /** Inward horizontal rotation bias */
  yawBias: number;
  /** Slight outward roll bias on narrow phones so weapon tip stays cleanly clear of center crosshair */
  rollBias: number;
  /** Camera-local right shoulder anchor X for 1P forearm IK */
  shoulderX: number;
  /** Camera-local right shoulder anchor Y for 1P forearm IK */
  shoulderY: number;
  /** Camera-local right shoulder anchor Z for 1P forearm IK */
  shoulderZ: number;
  /** Normalized narrowness 0 (wide landscape) .. 1 (9:19.5 mobile portrait) */
  narrowT: number;
}

interface ArchetypeParams {
  windupPeak: number;
  windupEnd: number;
  strikeStart: number;
  strikePeak: number;
  strikePow: number;
  strikeOutStart: number;
  followStart: number;
  followPeak: number;
  torsoAmp: number;
  armAmp: number;
  elbowCock: number;
  elbowExtend: number;
  wristAmp: number;
  rideAmp: number;
  rideLift: number;
  slashColor: number;
  slashScale: number;
  slashTilt: number;
}

const ARCHETYPE_PARAMS: Readonly<Record<AttackArchetype, ArchetypeParams>> = {
  // Weapon 0: Bare fist / block jab — ultra-snappy punch with crisp air-flash streak
  jab: {
    windupPeak: 0.13,
    windupEnd: 0.25,
    strikeStart: 0.11,
    strikePeak: 0.30,
    strikePow: 0.50,
    strikeOutStart: 0.40,
    followStart: 0.25,
    followPeak: 0.46,
    torsoAmp: 0.96,
    armAmp: 1.05,
    elbowCock: 0.68,
    elbowExtend: 0.56,
    wristAmp: 0.52,
    rideAmp: 1.04,
    rideLift: 0.0,
    slashColor: 0xfff4d6,
    slashScale: 0.72,
    slashTilt: -0.22,
  },
  // Weapons 1 (Bat), 4 (Pan), 9 (Soup Ladle): Athletic baseball/sword diagonal cleave
  cleave: {
    windupPeak: 0.17,
    windupEnd: 0.31,
    strikeStart: 0.15,
    strikePeak: 0.34,
    strikePow: 0.52,
    strikeOutStart: 0.45,
    followStart: 0.30,
    followPeak: 0.54,
    torsoAmp: 1.18,
    armAmp: 1.20,
    elbowCock: 0.62,
    elbowExtend: 0.38,
    wristAmp: 1.15,
    rideAmp: 1.18,
    rideLift: 0.22,
    slashColor: 0xffe49e,
    slashScale: 1.06,
    slashTilt: -0.42,
  },
  // Weapons 2 (Chain), 5 (Scallion), 8 (Feather Duster): High-velocity snap whip
  whip: {
    windupPeak: 0.14,
    windupEnd: 0.27,
    strikeStart: 0.12,
    strikePeak: 0.30,
    strikePow: 0.46,
    strikeOutStart: 0.40,
    followStart: 0.26,
    followPeak: 0.50,
    torsoAmp: 1.12,
    armAmp: 1.26,
    elbowCock: 0.54,
    elbowExtend: 0.44,
    wristAmp: 1.32,
    rideAmp: 1.24,
    rideLift: 0.28,
    slashColor: 0xb8ecff,
    slashScale: 1.15,
    slashTilt: -0.28,
  },
  // Weapons 3 (Folding Stool), 6 (Delivery Box): Heavy windup -> crushing downward slam
  heavy: {
    windupPeak: 0.22,
    windupEnd: 0.37,
    strikeStart: 0.19,
    strikePeak: 0.40,
    strikePow: 0.58,
    strikeOutStart: 0.54,
    followStart: 0.36,
    followPeak: 0.62,
    torsoAmp: 1.30,
    armAmp: 1.28,
    elbowCock: 0.74,
    elbowExtend: 0.34,
    wristAmp: 0.96,
    rideAmp: 1.28,
    rideLift: 0.24,
    slashColor: 0xffc66e,
    slashScale: 1.18,
    slashTilt: -0.68,
  },
  // Weapon 10 (Palm Fan): Wide breezy horizontal sweep
  sweep: {
    windupPeak: 0.18,
    windupEnd: 0.33,
    strikeStart: 0.15,
    strikePeak: 0.37,
    strikePow: 0.52,
    strikeOutStart: 0.48,
    followStart: 0.32,
    followPeak: 0.58,
    torsoAmp: 1.24,
    armAmp: 1.22,
    elbowCock: 0.48,
    elbowExtend: 0.40,
    wristAmp: 1.20,
    rideAmp: 1.18,
    rideLift: 0.22,
    slashColor: 0x9cf7d2,
    slashScale: 1.22,
    slashTilt: -0.10,
  },
  // Weapon 7 (AV Wand): Playful glowing neon sweep with strong tip vibration
  buzz: {
    windupPeak: 0.15,
    windupEnd: 0.29,
    strikeStart: 0.13,
    strikePeak: 0.34,
    strikePow: 0.50,
    strikeOutStart: 0.46,
    followStart: 0.29,
    followPeak: 0.54,
    torsoAmp: 1.02,
    armAmp: 1.14,
    elbowCock: 0.52,
    elbowExtend: 0.38,
    wristAmp: 1.02,
    rideAmp: 1.20,
    rideLift: 0.24,
    slashColor: 0xffa6e8,
    slashScale: 0.98,
    slashTilt: -0.32,
  },
};

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

export function getWeaponAttackArchetype(weapon: number): AttackArchetype {
  switch (weapon) {
    case 0:
      return 'jab';
    case 2:
    case 5:
    case 8:
      return 'whip';
    case 3:
    case 6:
      return 'heavy';
    case 7:
      return 'buzz';
    case 10:
      return 'sweep';
    default:
      return 'cleave';
  }
}

export function createAttackMotionPose(): AttackMotionPose {
  return {
    progress: 0,
    comboStep: 0,
    active: 0,
    windup: 0,
    strike: 0,
    follow: 0,
    returnArc: 0,
    hipsYaw: 0,
    stanceDip: 0,
    torsoYaw: 0,
    torsoPitch: 0,
    torsoRoll: 0,
    headCounterYaw: 0,
    shoulderLift: 0,
    shoulderFwd: 0,
    shoulderCross: 0,
    elbowDelta: 0,
    forearmTwist: 0,
    wristSnap: 0,
    offArmFwd: 0,
    offArmLift: 0,
    rideSwing: 0,
    rideKick: 0,
    rideWeaponLift: 0,
    fpPosX: 0,
    fpPosY: 0,
    fpPosZ: 0,
    fpRotX: 0,
    fpRotY: 0,
    fpRotZ: 0,
    fpArmLagX: 0,
    fpArmLagZ: 0,
    buzzEnvelope: 0,
    slashAlpha: 0,
    slashSweep: 0,
    slashTilt: 0,
    slashScale: 1,
    slashColor: 0xffe49e,
  };
}

export function createFirstPersonFrame(): FirstPersonFrame {
  return {
    xScale: 1,
    yOffset: 0,
    zOffset: 0,
    scale: 1,
    yawBias: 0,
    rollBias: 0,
    shoulderX: 0.64,
    shoulderY: -0.78,
    shoulderZ: 0.08,
    narrowT: 0,
  };
}

function resetPose(out: AttackMotionPose): AttackMotionPose {
  out.progress = 0;
  out.comboStep = 0;
  out.active = 0;
  out.windup = 0;
  out.strike = 0;
  out.follow = 0;
  out.returnArc = 0;
  out.hipsYaw = 0;
  out.stanceDip = 0;
  out.torsoYaw = 0;
  out.torsoPitch = 0;
  out.torsoRoll = 0;
  out.headCounterYaw = 0;
  out.shoulderLift = 0;
  out.shoulderFwd = 0;
  out.shoulderCross = 0;
  out.elbowDelta = 0;
  out.forearmTwist = 0;
  out.wristSnap = 0;
  out.offArmFwd = 0;
  out.offArmLift = 0;
  out.rideSwing = 0;
  out.rideKick = 0;
  out.rideWeaponLift = 0;
  out.fpPosX = 0;
  out.fpPosY = 0;
  out.fpPosZ = 0;
  out.fpRotX = 0;
  out.fpRotY = 0;
  out.fpRotZ = 0;
  out.fpArmLagX = 0;
  out.fpArmLagZ = 0;
  out.buzzEnvelope = 0;
  out.slashAlpha = 0;
  out.slashSweep = 0;
  out.slashTilt = 0;
  out.slashScale = 1;
  out.slashColor = 0xffe49e;
  return out;
}

/**
 * Evaluates a unified, C1-continuous 4-phase attack pose for ANY character rig.
 *
 * @param progress01 Normalized attack progress in `[0, 1]` (`0` = attack start, `1` = finished).
 * @param weapon     WeaponType ID (`0..10`).
 * @param out        Reusable output struct (zero GC allocations).
 * @param comboStep  `0` = forehand diagonal cleave (default), `1` = backhand cross-slash follow-up.
 */
export function evaluateAttackMotion(
  progress01: number,
  weapon: number,
  out: AttackMotionPose,
  comboStep: 0 | 1 = 0
): AttackMotionPose {
  if (!(progress01 > 0.0001 && progress01 < 0.9999)) {
    return resetPose(out);
  }

  const p = clamp01(progress01);
  const arch = getWeaponAttackArchetype(weapon);
  const cfg = ARCHETYPE_PARAMS[arch];
  const isMelee = weapon >= 1;
  const backhand = comboStep === 1 && isMelee;

  // 1. Slow-in coil -> sharp explosive snap -> weighted follow-through -> elliptical low recovery
  const windup =
    smoothstep(0, cfg.windupPeak, p) * (1 - smoothstep(cfg.windupPeak, cfg.windupEnd, p));
  const strikeIn = smoothstep(cfg.strikeStart, cfg.strikePeak, p);
  const strikeOut = 1 - smoothstep(cfg.strikeOutStart, 0.96, p);
  const strike = Math.pow(strikeIn, cfg.strikePow) * strikeOut;
  const follow =
    smoothstep(cfg.followStart, cfg.followPeak, p) * (1 - smoothstep(cfg.followPeak, 1.0, p));
  const returnArc = Math.sin(smoothstep(0.50, 1.0, p) * Math.PI);
  const active = Math.min(1, windup * 0.92 + strike + follow * 0.65);

  // Brief impact micro-dip right through the strike peak for grounded physical weight
  const impactPulse =
    smoothstep(cfg.strikeStart + 0.04, cfg.strikePeak, p) *
    (1 - smoothstep(cfg.strikePeak, cfg.followPeak + 0.14, p));

  out.progress = p;
  out.comboStep = backhand ? 1 : 0;
  out.active = active;
  out.windup = windup;
  out.strike = strike;
  out.follow = follow;
  out.returnArc = returnArc;

  // 2. Pelvis + Spine athletic whip torque (forehand twists right->left; backhand twists left->right!)
  const dirSign = backhand ? -1 : 1;
  out.hipsYaw = (-windup * 0.18 + strike * 0.28 + follow * 0.10) * cfg.torsoAmp * dirSign;
  out.stanceDip = (windup * 0.25 + impactPulse * 0.85 + follow * 0.25) * (arch === 'heavy' ? 1.25 : 1.0);
  out.torsoYaw = (-windup * 0.36 + strike * 0.56 + follow * 0.20) * cfg.torsoAmp * dirSign;
  out.torsoPitch = (-windup * 0.07 + strike * 0.14 + follow * 0.06) * cfg.torsoAmp;
  out.torsoRoll = (windup * 0.08 - strike * 0.12 - follow * 0.05) * cfg.torsoAmp * dirSign;
  out.headCounterYaw = -(out.hipsYaw * 0.6 + out.torsoYaw * 0.85);

  // 3. Standardized 3P Attacking Arm kinematics
  // Key biomechanical insight: keep strike arm sweeping ACROSS CHEST LEVEL (never waving above the head!)
  if (backhand) {
    // Combo Hit 2: Coil arm inward-left across chest -> whip outward-right in a snappy horizontal backhand cut!
    out.shoulderLift = (windup * 0.22 + strike * 0.16 - follow * 0.10) * cfg.armAmp;
    out.shoulderFwd = (windup * 0.55 + strike * 0.92 - follow * 0.18) * cfg.armAmp;
    out.shoulderCross = (windup * 0.72 - strike * 0.62 - follow * 0.24) * cfg.armAmp;
    out.elbowDelta = windup * (cfg.elbowCock * 0.95) - strike * (cfg.elbowExtend * 1.15) + follow * 0.12;
    out.forearmTwist = windup * 0.42 - strike * 0.58 - follow * 0.18;
    out.wristSnap = (windup * 0.38 - strike * 0.68 - follow * 0.22) * cfg.wristAmp;
    out.offArmFwd = -windup * 0.24 + strike * 0.42 + follow * 0.14;
    out.offArmLift = windup * 0.10 + strike * 0.22;
  } else if (arch === 'sweep') {
    // Wide horizontal fan sweep: pull wide right -> sweep cleanly across horizontal chest plane
    out.shoulderLift = (windup * 0.30 + strike * 0.14 - follow * 0.08) * cfg.armAmp;
    out.shoulderFwd = (-windup * 0.42 + strike * 0.96 + follow * 0.22) * cfg.armAmp;
    out.shoulderCross = (-windup * 0.54 + strike * 0.86 + follow * 0.34) * cfg.armAmp;
    out.elbowDelta = windup * cfg.elbowCock - strike * cfg.elbowExtend + follow * 0.14;
    out.forearmTwist = -windup * 0.34 + strike * 0.44 + follow * 0.16;
    out.wristSnap = (-windup * 0.40 + strike * 0.74 + follow * 0.24) * cfg.wristAmp;
    out.offArmFwd = windup * 0.36 - strike * 0.56 - follow * 0.16;
    out.offArmLift = windup * 0.14 + strike * 0.22;
  } else if (arch === 'heavy') {
    // High overhead windup -> heavy front-diagonal downward smash finishing low in front
    out.shoulderLift = (windup * 0.76 + strike * 0.06 - follow * 0.36) * cfg.armAmp;
    out.shoulderFwd = (-windup * 0.52 + strike * 1.22 + follow * 0.26) * cfg.armAmp;
    out.shoulderCross = (-windup * 0.28 + strike * 0.58 + follow * 0.24) * cfg.armAmp;
    out.elbowDelta = windup * cfg.elbowCock - strike * cfg.elbowExtend + follow * 0.14;
    out.forearmTwist = -windup * 0.30 + strike * 0.38 + follow * 0.14;
    out.wristSnap = (-windup * 0.46 + strike * 0.86 + follow * 0.26) * cfg.wristAmp;
    out.offArmFwd = windup * 0.42 - strike * 0.58 - follow * 0.18;
    out.offArmLift = windup * 0.18 + strike * 0.26;
  } else if (arch === 'jab') {
    // Snappy boxer cross-punch: compact guard draw -> explosive straight extension
    out.shoulderLift = windup * 0.24 + strike * 0.34 - follow * 0.10;
    out.shoulderFwd = -windup * 0.38 + strike * 1.26 + follow * 0.16;
    out.shoulderCross = -windup * 0.14 + strike * 0.32 + follow * 0.08;
    out.elbowDelta = windup * cfg.elbowCock - strike * cfg.elbowExtend + follow * 0.12;
    out.forearmTwist = -windup * 0.22 + strike * 0.42 + follow * 0.10;
    out.wristSnap = (-windup * 0.28 + strike * 0.48 + follow * 0.14) * cfg.wristAmp;
    out.offArmFwd = windup * 0.30 - strike * 0.48 - follow * 0.14;
    out.offArmLift = windup * 0.12 + strike * 0.18;
  } else {
    // Cleave / Whip / Buzz: open wide-right coil -> powerful chest-level diagonal cross-slash -> low follow-through
    out.shoulderLift = (windup * 0.46 + strike * 0.08 - follow * 0.22) * cfg.armAmp;
    out.shoulderFwd = (-windup * 0.48 + strike * 1.14 + follow * 0.24) * cfg.armAmp;
    out.shoulderCross = (-windup * 0.44 + strike * 0.78 + follow * 0.30) * cfg.armAmp;
    out.elbowDelta = windup * cfg.elbowCock - strike * cfg.elbowExtend + follow * 0.14;
    out.forearmTwist = -windup * 0.34 + strike * 0.48 + follow * 0.16;
    out.wristSnap = (-windup * 0.44 + strike * 0.84 + follow * 0.26) * cfg.wristAmp;
    out.offArmFwd = windup * 0.38 - strike * 0.56 - follow * 0.16;
    out.offArmLift = windup * 0.14 + strike * 0.24;
  }

  // 4. Standardized Motorcycle Riding Side-Attack channels
  out.rideSwing = (-windup * 0.62 + strike * 1.56 + follow * 0.26) * cfg.rideAmp;
  out.rideKick = arch === 'jab' ? Math.max(0, strike * 1.12 + follow * 0.20) : 0;
  out.rideWeaponLift = cfg.rideLift;

  // 5. Standardized 1P Viewmodel Arc (camera-local meters & radians)
  // Designed for Shoulder-Anchored Forearm IK: wrist & weapon whip freely while sleeve stays anchored to right shoulder!
  if (!isMelee) {
    // Bare hand / held block: crisp boxer jab / block swing with curved low recovery
    out.fpPosX = windup * 0.045 - strike * 0.14 - follow * 0.03 + returnArc * 0.035;
    out.fpPosY = -windup * 0.025 + strike * 0.06 - follow * 0.04 - returnArc * 0.03;
    out.fpPosZ = windup * 0.075 - strike * 0.23 - follow * 0.035;
    out.fpRotX = -windup * 0.22 + strike * 0.68 + follow * 0.16;
    out.fpRotY = windup * 0.16 - strike * 0.46 - follow * 0.12;
    out.fpRotZ = -windup * 0.16 + strike * 0.38 + follow * 0.14;
    out.fpArmLagX = -windup * 0.08 + strike * 0.16;
    out.fpArmLagZ = strike * 0.12 + follow * 0.08;
  } else if (backhand) {
    // Combo Hit 2 (1P Backhand Cross-Cut): tuck low-left -> whip cleanly up-right across crosshair -> settle!
    const whipScale = arch === 'whip' ? 1.1 : 1.0;
    out.fpPosX = (-windup * 0.24 + strike * 0.12 + follow * 0.07 - returnArc * 0.025) * whipScale;
    out.fpPosY = (-windup * 0.09 + strike * 0.06 + follow * 0.04 - returnArc * 0.04) * whipScale;
    out.fpPosZ = (windup * 0.06 - strike * 0.24 - follow * 0.04) * whipScale;
    out.fpRotX = (-windup * 0.22 - strike * 0.96 - follow * 0.18) * whipScale;
    out.fpRotY = (windup * 0.56 - strike * 0.88 - follow * 0.24) * whipScale;
    out.fpRotZ = (windup * 0.62 - strike * 0.92 - follow * 0.22) * whipScale;
    out.fpArmLagX = -windup * 0.10 - strike * 0.18;
    out.fpArmLagZ = windup * 0.16 - strike * 0.22;
  } else if (arch === 'sweep') {
    // Horizontal breezy fan sweep across lower viewport
    out.fpPosX = windup * 0.10 - strike * 0.36 - follow * 0.09 + returnArc * 0.05;
    out.fpPosY = windup * 0.035 - strike * 0.035 - follow * 0.045 - returnArc * 0.04;
    out.fpPosZ = windup * 0.08 - strike * 0.22 - follow * 0.045;
    out.fpRotX = windup * 0.16 - strike * 0.58 - follow * 0.14;
    out.fpRotY = -windup * 0.46 + strike * 1.04 + follow * 0.30;
    out.fpRotZ = -windup * 0.32 + strike * 0.82 + follow * 0.26;
    out.fpArmLagX = windup * 0.10 - strike * 0.20;
    out.fpArmLagZ = -windup * 0.12 + strike * 0.24;
  } else if (arch === 'heavy') {
    // High right-overhead coil -> crushing diagonal slam -> heavy low rebound
    out.fpPosX = windup * 0.07 - strike * 0.26 - follow * 0.07 + returnArc * 0.045;
    out.fpPosY = windup * 0.13 - strike * 0.18 - follow * 0.10 - returnArc * 0.04;
    out.fpPosZ = windup * 0.10 - strike * 0.25 - follow * 0.05;
    out.fpRotX = windup * 0.56 - strike * 1.38 - follow * 0.26;
    out.fpRotY = -windup * 0.26 + strike * 0.62 + follow * 0.20;
    out.fpRotZ = -windup * 0.26 + strike * 0.78 + follow * 0.24;
    out.fpArmLagX = windup * 0.14 - strike * 0.28;
    out.fpArmLagZ = -windup * 0.10 + strike * 0.22;
  } else if (arch === 'buzz') {
    // Forward-diagonal playful poke/slash for AV wand
    out.fpPosX = windup * 0.065 - strike * 0.24 - follow * 0.06 + returnArc * 0.035;
    out.fpPosY = windup * 0.07 - strike * 0.09 - follow * 0.05 - returnArc * 0.03;
    out.fpPosZ = windup * 0.08 - strike * 0.24 - follow * 0.045;
    out.fpRotX = windup * 0.32 - strike * 1.02 - follow * 0.20;
    out.fpRotY = -windup * 0.24 + strike * 0.62 + follow * 0.18;
    out.fpRotZ = -windup * 0.24 + strike * 0.72 + follow * 0.22;
    out.fpArmLagX = windup * 0.10 - strike * 0.18;
    out.fpArmLagZ = -windup * 0.08 + strike * 0.18;
  } else {
    // Cleave & Whip (Forehand): pull right-up & cock wrist -> explosive diagonal slash -> low elliptical return
    const whipScale = arch === 'whip' ? 1.12 : 1.0;
    out.fpPosX = (windup * 0.085 - strike * 0.30 - follow * 0.08 + returnArc * 0.05) * whipScale;
    out.fpPosY = (windup * 0.085 - strike * 0.12 - follow * 0.075 - returnArc * 0.045) * whipScale;
    out.fpPosZ = (windup * 0.09 - strike * 0.25 - follow * 0.045) * whipScale;
    out.fpRotX = (windup * 0.42 - strike * 1.24 - follow * 0.22) * whipScale;
    out.fpRotY = (-windup * 0.34 + strike * 0.76 + follow * 0.22) * whipScale;
    out.fpRotZ = (-windup * 0.36 + strike * 0.98 + follow * 0.26) * whipScale;
    out.fpArmLagX = windup * 0.12 - strike * 0.22;
    out.fpArmLagZ = -windup * 0.10 + strike * 0.22;
  }

  out.buzzEnvelope = 0.45 + 0.9 * Math.min(1, strike + follow * 0.5);

  // 6. Stylized Crescent Slash Trail Envelope (crisp flash right across the strike window)
  const slashIn = smoothstep(cfg.strikeStart + 0.02, cfg.strikePeak - 0.02, p);
  const slashOut = 1 - smoothstep(cfg.strikePeak + 0.04, cfg.followPeak + 0.10, p);
  out.slashAlpha = Math.pow(slashIn, 0.7) * slashOut * (isMelee ? 0.92 : 0.62);
  out.slashSweep = smoothstep(cfg.strikeStart, cfg.followPeak + 0.08, p);
  out.slashTilt = backhand ? -cfg.slashTilt * 0.78 + 0.12 : cfg.slashTilt;
  out.slashScale = cfg.slashScale;
  out.slashColor = cfg.slashColor;

  return out;
}

/**
 * Convenience helper converting a countdown `swingTimer` (`durationSec -> 0`) into normalized `[0, 1]` progress.
 */
export function evaluateAttackMotionFromTimer(
  swingTimer: number,
  durationSec: number,
  weapon: number,
  out: AttackMotionPose,
  comboStep: 0 | 1 = 0
): AttackMotionPose {
  if (swingTimer <= 0 || durationSec <= 0) {
    return resetPose(out);
  }
  const progress = clamp01(1 - Math.min(durationSec, swingTimer) / durationSec);
  return evaluateAttackMotion(progress, weapon, out, comboStep);
}

/**
 * Computes aspect-ratio-adaptive 1P viewmodel framing + right-shoulder IK anchor so the held hand,
 * forearm sleeve, and weapon stay cleanly framed across ultrawide desktop, 16:9, tablet, and narrow mobile portrait.
 */
export function computeFirstPersonFrame(
  aspect: number,
  out: FirstPersonFrame
): FirstPersonFrame {
  const safeAspect = Number.isFinite(aspect) && aspect > 0.15 ? aspect : 16 / 9;
  const narrowT = clamp01((1.25 - safeAspect) / 0.80);
  const eased = narrowT * narrowT * (3 - 2 * narrowT);

  // Keep hand & cuff 100% inside mobile portrait viewport while leaving center crosshair cleanly open
  out.xScale = 1 - eased * 0.56; // 1.0 desktop -> ~0.44 on 390x844 phone
  out.yOffset = eased * 0.028; // Cleanly clears bottom-right touch buttons without crowding center
  out.zOffset = eased * 0.015; // Crisp readable proportions
  out.scale = 1 - eased * 0.18; // Slightly tighter on narrow phones for unobstructed aiming
  out.yawBias = eased * 0.06;
  out.rollBias = -eased * 0.09; // Gently angles weapon tip outward-right away from center crosshair

  // Anatomical right-shoulder anchor in camera-local meters (forearm sleeve always aims back here!)
  out.shoulderX = 0.64 * (1 - eased * 0.42); // 0.64 desktop -> ~0.37 mobile portrait (just outside lower-right edge)
  out.shoulderY = -0.78 + eased * 0.06; // Firmly below the wrist in the bottom-right corner
  out.shoulderZ = 0.08;
  out.narrowT = eased;
  return out;
}
