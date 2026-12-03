import { createAttackMotionPose, evaluateAttackMotionFromTimer } from './CombatMotionSystem';
import { ON_FOOT_SWING_SEC } from './OnFootController';
import type { HumanoidAnimPlayer, TacticalStance } from './HumanoidAnimLibrary';
import {
  applyBoneEulerDelta,
  applyHqHumanWandStatus,
  setHqHumanGrip,
  updateHqShoeShadows,
  type HqHumanRig,
  type HqJumpAnimState,
  type WandStatusAnimState,
} from './HqAssets';

const _hqAttackPose = createAttackMotionPose();

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerpNum(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep01(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Poses & animates the sculpted rigged character standing / walking / sprinting / jumping / landing on foot.
 * Calibrated directly against the verified GLB armature local axes (model.rotation.y = Math.PI -> faces -Z):
 *  - Idle: relaxed upright poise, soft elbows & knees, gentle breathing (never frozen T-pose)
 *  - Walk: crisp upright stride with pelvis/torso counter-rotation (steady forward gaze), grounded foot contact,
 *          clean parallel leg tracking (zero bow-legged splay) and natural opposite arm swing
 *  - Sprint: heroic ~18° forward torso lean, crisp bent-arm runner pump clear of torso/chin, grounded foot plant
 *            with brief athletic flight phase and knee recovery (zero rubber-balloon scale distortion!)
 *  - Jump & Land: smooth 5-phase takeoff / apex / fall / cushion-squat / rebound arc
 */
export function poseHqHumanWalking(
  rig: HqHumanRig,
  walkPhase: number,
  moveSpeed: number,
  swingTimer: number,
  jump?: HqJumpAnimState,
  weapon = 0,
  wand?: WandStatusAnimState,
  comboStep: 0 | 1 = 0,
  animPlayer?: HumanoidAnimPlayer
): void {
  const air = jump ? clamp01(jump.airBlend) : 0;
  const groundedWeight = 1 - air;
  const vy = jump ? jump.vy : 0;
  const takeoff = jump ? clamp01(jump.takeoffBurst) : 0;
  const land = jump ? Math.max(0, Math.min(1.15, jump.landCompress)) : 0;
  const airTime = jump ? Math.max(0, jump.airTime) : 0;
  const lead: 1 | -1 = jump ? jump.leadSide : 1;
  const timeSec = jump ? jump.timeSec : 0;

  // Separate walk cadence blend (0 -> 4.6 m/s) from athletic sprint posture blend (6.6 -> 9.2 m/s)
  const moveBlend = smoothstep01(0.18, 4.6, moveSpeed);
  const sprint =
    jump?.sprintBlend !== undefined
      ? clamp01(jump.sprintBlend)
      : smoothstep01(6.6, 9.2, moveSpeed);
  const gMove = moveBlend * groundedWeight;
  const gSprint = sprint * gMove;

  // Fast path: shared retargeted CC0 HumanoidAnimLibrary once loaded (smooth 0.18s ready blend; zero per-frame allocs)
  const animReady = Boolean(animPlayer && animPlayer.isReady());
  const animBlend = animReady && animPlayer ? animPlayer.getReadyBlend() : 0;
  const runProcedural = animBlend < 0.999;

  if (runProcedural) {
  const runFactor = Math.min(1.2, moveSpeed / 7.5);
  // Unified 4-phase biomechanical attack pose shared across every character rig & weapon archetype
  const atk = evaluateAttackMotionFromTimer(
    swingTimer,
    ON_FOOT_SWING_SEC,
    weapon,
    _hqAttackPose,
    comboStep
  );
  const punch = Math.min(1, atk.strike + atk.follow * 0.35);
  const swingActive = atk.active;
  const torsoSwingYaw = atk.torsoYaw;
  const torsoSwingPitch = atk.torsoPitch;
  const torsoSwingRoll = atk.torsoRoll;

  // Gait phase per leg: sin(p) = +1 at forward heel-strike, cos(p) = +1 at mid-swing,
  // sin(p) = -1 at rear toe-off, cos(p) = -1 at mid-stance.
  // Keeping pL = walkPhase + PI preserves exact polarity with jump leadSide.
  const pL = walkPhase + Math.PI;
  const pR = walkPhase;
  const sL = Math.sin(pL);
  const cL = Math.cos(pL);
  const sR = Math.sin(pR);
  const cR = Math.cos(pR);
  const strideBase = Math.sin(walkPhase) * gMove; // +1 when R leg forward & L arm swings forward

  // Continuous 5-phase jump envelopes driven by vertical velocity & hang time
  const rise = clamp01(vy / 9.0);
  const apex = Math.exp(-((vy / 3.4) * (vy / 3.4)));
  const fall = Math.max(0, Math.min(1.25, -vy / 10.5));
  const longFall = clamp01((airTime - 0.38) / 0.55) * clamp01(fall);
  const flutterA = Math.sin(airTime * 10.0);
  const flutterB = Math.cos(airTime * 7.6);

  // Subtle living breath & idle weight shift so character never looks frozen
  const idleFactor = (1 - moveBlend) * groundedWeight * (1 - clamp01(land * 1.6));
  const breath = Math.sin(timeSec * 2.3) * 0.02 * idleFactor;
  const idleShift = Math.sin(timeSec * 1.15) * 0.014 * idleFactor;

  // --- 1. HIPS / PELVIS ---
  // Local Y is world +Y: +ry twists pelvis LEFT (advancing Right hip forward when Right leg leads, strideBase > 0).
  const hipsPitchGround = 0.01 * gMove + 0.03 * gSprint + land * 0.14 + atk.stanceDip * 0.08 * groundedWeight;
  const hipsYawGround = strideBase * lerpNum(0.08, 0.13, sprint) + atk.hipsYaw;
  const hipsRollGround = Math.cos(walkPhase) * lerpNum(0.03, 0.042, sprint) * gMove + idleShift;
  const hipsPitchAir =
    0.04 * runFactor + 0.04 * apex - 0.08 * takeoff * (1 - runFactor * 0.4) - 0.09 * fall;
  const hipsYawAir = lead * (0.12 * (0.35 + 0.65 * runFactor) * (rise * 0.85 + apex * 0.65) - 0.05 * fall) + atk.hipsYaw * 0.6;
  const hipsRollAir = lead * (0.07 * rise + 0.05 * apex) + flutterB * 0.03 * (apex + fall);
  applyBoneEulerDelta(
    rig,
    'Hips',
    lerpNum(hipsPitchGround, hipsPitchAir, air),
    lerpNum(hipsYawGround, hipsYawAir, air),
    lerpNum(hipsRollGround, hipsRollAir, air)
  );

  // --- 2. SPINE CHAIN (Abdomen -> Torso -> Chest -> Neck -> Head) ---
  // Spine COUNTER-rotates (-ry) against pelvis (+ry) so net chest yaw stays a crisp ±6°..±9° (never corkscrewing!).
  // Forward lean distributes smoothly (~6° upright walk -> ~18° athletic sprint) while head counters to stay level.
  const counterTwist = strideBase * lerpNum(0.18, 0.28, sprint);
  const netChestYawGround = hipsYawGround - counterTwist;
  const sway = Math.cos(walkPhase) * lerpNum(0.024, 0.034, sprint) * gMove;

  const abdRxGround = 0.01 + gMove * 0.015 + gSprint * 0.045 + breath * 0.35 + land * 0.12;
  const abdRxAir = 0.02 + runFactor * 0.04 - takeoff * 0.05 + apex * 0.03 - fall * 0.05;
  applyBoneEulerDelta(
    rig,
    'Abdomen',
    lerpNum(abdRxGround, abdRxAir, air) + torsoSwingPitch * 0.35,
    lerpNum(-counterTwist * 0.30 + torsoSwingYaw * 0.32, -lead * 0.06 * rise + torsoSwingYaw * 0.32, air),
    lerpNum(-sway * 0.45 - idleShift * 0.45, -lead * 0.025 * rise, air)
  );

  const torsoRxWalk = 0.015 + gMove * 0.025 + gSprint * 0.075 + breath * 0.5 + land * 0.18 + torsoSwingPitch * 0.45;
  const torsoRxAir = 0.03 + runFactor * 0.10 - takeoff * 0.10 + apex * 0.06 - fall * 0.10 + torsoSwingPitch * 0.45;
  const torsoRyWalk = -counterTwist * 0.42 + torsoSwingYaw * 0.48;
  const torsoRyAir = -lead * (0.14 * rise + 0.10 * apex) + torsoSwingYaw * 0.48;
  const torsoRzAir = -lead * 0.05 * (rise + apex * 0.5) - flutterB * 0.035 * fall;
  applyBoneEulerDelta(
    rig,
    'Torso',
    lerpNum(torsoRxWalk, torsoRxAir, air),
    lerpNum(torsoRyWalk, torsoRyAir, air),
    lerpNum(-sway * 0.40, torsoRzAir, air) + torsoSwingRoll * 0.55
  );

  const chestRxWalk = 0.01 + gMove * 0.015 + gSprint * 0.055 + breath * 0.8 + land * 0.12 + torsoSwingPitch * 0.25;
  const chestRxAir = -0.10 * rise + 0.03 * apex - 0.08 * fall + torsoSwingPitch * 0.25;
  applyBoneEulerDelta(
    rig,
    'Chest',
    lerpNum(chestRxWalk, chestRxAir, air),
    lerpNum(-counterTwist * 0.28 + torsoSwingYaw * 0.42, -lead * 0.09 * rise + torsoSwingYaw * 0.42, air),
    lerpNum(-sway * 0.15, -torsoRzAir * 0.45, air) + torsoSwingRoll * 0.45
  );

  // Neck + Head cancel spine forward pitch and net chest yaw so gaze stays rock-steady on the horizon
  const neckRxGround = -0.01 - gMove * 0.018 - gSprint * 0.07 - land * 0.12;
  const neckRxAir = -0.06 * rise - 0.04 * apex + 0.05 * fall;
  applyBoneEulerDelta(
    rig,
    'Neck',
    lerpNum(neckRxGround, neckRxAir, air),
    lerpNum(-netChestYawGround * 0.42 + atk.headCounterYaw * 0.42, lead * 0.04 * rise + atk.headCounterYaw * 0.42, air),
    0
  );

  const headRxWalk = -0.015 - gMove * 0.03 - gSprint * 0.125 - breath * 0.7 - land * 0.24;
  const headRxAir = -0.15 * rise - 0.10 * apex + 0.12 * fall;
  applyBoneEulerDelta(
    rig,
    'Head',
    lerpNum(headRxWalk, headRxAir, air),
    lerpNum(-netChestYawGround * 0.58 + atk.headCounterYaw * 0.58, lead * 0.10 * rise + atk.headCounterYaw * 0.58, air),
    lerpNum(sway * 0.45, -lead * 0.04 * apex, air)
  );

  // --- 3. LEGS, KNEES & ANKLES ---
  // Verified armature signs:
  //   UpperLeg.L: +rz swings FORWARD, -rz swings BACKWARD; rx < 0 splays outward
  //   UpperLeg.R: -rz swings FORWARD, +rz swings BACKWARD; rx < 0 splays outward
  //   LowerLeg.L/R: +rx bends knee ANATOMICALLY BACKWARD
  //   Foot.L/R: +rx plantarflexes (toes down / toe-off), -rx dorsiflexes (toes up / heel-strike)
  const strideAmp = lerpNum(0.45, 0.68, sprint);
  const strideBias = lerpNum(0.03, 0.06, sprint);
  const harmonicAmp = lerpNum(0.025, 0.04, sprint);

  const thighWalkL = (sL * strideAmp + strideBias + Math.sin(2 * pL) * harmonicAmp) * gMove;
  const thighWalkR = (sR * strideAmp + strideBias + Math.sin(2 * pR) * harmonicAmp) * gMove;

  // Natural double-peak knee flexion:
  //  1) Swing recovery tuck (peaks after toe-off; clear of ground without kicking above hips)
  //  2) Stance weight-acceptance cushion (soft bend after heel-strike, straightens cleanly at mid-stance)
  const swingKneeAmp = lerpNum(0.56, 1.02, sprint);
  const stanceKneeAmp = lerpNum(0.14, 0.22, sprint);
  const baseKnee = lerpNum(0.05, lerpNum(0.07, 0.11, sprint), gMove);

  const swingKneeL = Math.pow(Math.max(0, Math.cos(pL + 0.30)), 1.45) * swingKneeAmp * gMove;
  const stanceKneeL = Math.pow(Math.max(0, Math.sin(pL - 0.55)), 1.6) * stanceKneeAmp * gMove;
  const atkKneeDip = atk.stanceDip * 0.16 * groundedWeight;
  const kneeGroundL = baseKnee + swingKneeL + stanceKneeL + land * 1.05 + atkKneeDip;

  const swingKneeR = Math.pow(Math.max(0, Math.cos(pR + 0.30)), 1.45) * swingKneeAmp * gMove;
  const stanceKneeR = Math.pow(Math.max(0, Math.sin(pR - 0.55)), 1.6) * stanceKneeAmp * gMove;
  const kneeGroundR = baseKnee + swingKneeR + stanceKneeR + land * 1.05 + atkKneeDip;

  // Ankle articulation: crisp toe-off push & subtle heel-strike dorsiflexion
  const toeOffAmp = lerpNum(0.26, 0.46, sprint);
  const heelStrikeAmp = lerpNum(0.18, 0.24, sprint);
  const footGroundL =
    (Math.pow(Math.max(0, -sL - 0.12), 1.25) * toeOffAmp -
      Math.max(0, sL) * heelStrikeAmp -
      Math.max(0, cL) * 0.08) *
      gMove -
    land * 0.26;
  const footGroundR =
    (Math.pow(Math.max(0, -sR - 0.12), 1.25) * toeOffAmp -
      Math.max(0, sR) * heelStrikeAmp -
      Math.max(0, cR) * 0.08) *
      gMove -
    land * 0.26;

  const leadThighFwdAir =
    rise * (0.78 + 0.22 * runFactor) +
    apex * 0.84 +
    fall * (0.28 + 0.08 * flutterA);
  const trailThighFwdAir =
    rise * (-0.42 - 0.18 * runFactor) +
    apex * (0.46 - 0.12 * runFactor) +
    fall * (0.10 - 0.08 * flutterA);
  const leadKneeAir =
    rise * (1.05 + 0.16 * takeoff) +
    apex * 1.22 +
    fall * (0.42 + 0.14 * longFall + 0.10 * flutterA);
  const trailKneeAir =
    rise * (0.30 + 0.20 * (1 - takeoff)) +
    apex * 0.96 +
    fall * (0.32 + 0.14 * longFall - 0.10 * flutterA);

  const thighFwdAirL = lead > 0 ? leadThighFwdAir : trailThighFwdAir;
  const thighFwdAirR = lead > 0 ? trailThighFwdAir : leadThighFwdAir;
  const kneeAirL = lead > 0 ? leadKneeAir : trailKneeAir;
  const kneeAirR = lead > 0 ? trailKneeAir : leadKneeAir;
  const footAirL = lead > 0 ? 0.18 * rise + 0.26 * apex : 0.36 * rise + 0.20 * apex;
  const footAirR = lead > 0 ? 0.36 * rise + 0.20 * apex : 0.18 * rise + 0.26 * apex;

  const thighFwdGroundL = thighWalkL + 0.02 + land * 0.62;
  const thighFwdGroundR = thighWalkR + 0.02 + land * 0.62;
  // Keep legs tracking straight & parallel during walk/sprint (kills bow-legged duck gait!)
  const splayLeg = -(0.012 + gMove * 0.008 + gSprint * 0.012 + land * 0.16 + air * (0.11 + 0.06 * apex));

  applyBoneEulerDelta(rig, 'UpperLeg.L', splayLeg, 0, lerpNum(thighFwdGroundL, thighFwdAirL, air));
  applyBoneEulerDelta(rig, 'LowerLeg.L', Math.max(0, lerpNum(kneeGroundL, kneeAirL, air)), 0, 0);
  applyBoneEulerDelta(rig, 'Foot.L', lerpNum(footGroundL, footAirL, air), 0, 0);

  applyBoneEulerDelta(rig, 'UpperLeg.R', splayLeg, 0, -lerpNum(thighFwdGroundR, thighFwdAirR, air));
  applyBoneEulerDelta(rig, 'LowerLeg.R', Math.max(0, lerpNum(kneeGroundR, kneeAirR, air)), 0, 0);
  applyBoneEulerDelta(rig, 'Foot.R', lerpNum(footGroundR, footAirR, air), 0, 0);

  // --- 4. ARMS, ELBOWS & WRISTS ---
  // Verified armature signs:
  //   UpperArm.L/R: rx = -1.28 hangs down; rx = 0 is horizontal T; rx > 0 lifts ABOVE shoulders
  //   UpperArm.L: rz < 0 swings FORWARD, rz > 0 swings BACKWARD; LowerArm.L rz < 0 bends elbow forward
  //   UpperArm.R: rz > 0 swings FORWARD, rz < 0 swings BACKWARD; LowerArm.R rz > 0 bends elbow forward
  const armLiftBase =
    rise * (1.12 + 0.32 * takeoff) +
    apex * 1.18 +
    fall * (1.38 + 0.28 * longFall);
  const armLiftAirL = Math.min(1.85, armLiftBase + (lead < 0 ? 0.22 * rise : -0.10 * rise) + flutterA * (0.10 + 0.12 * fall));
  const armLiftAirR = Math.min(1.85, armLiftBase + (lead > 0 ? 0.22 * rise : -0.10 * rise) - flutterA * (0.10 + 0.12 * fall));

  const armFwdAirL =
    rise * (lead < 0 ? 0.46 + 0.20 * runFactor : -0.36 - 0.14 * runFactor) +
    apex * (lead < 0 ? 0.18 : -0.14) +
    fall * (0.10 + 0.12 * flutterB);
  const armFwdAirR =
    rise * (lead > 0 ? 0.46 + 0.20 * runFactor : -0.36 - 0.14 * runFactor) +
    apex * (lead > 0 ? 0.18 : -0.14) +
    fall * (0.10 - 0.12 * flutterB);

  const elbowAirL = 0.62 * rise + 0.68 * apex + (0.46 + 0.12 * flutterB) * fall;
  const elbowAirR = 0.62 * rise + 0.68 * apex + (0.46 - 0.12 * flutterB) * fall;

  // Grounded arms: relaxed natural walk pendulum -> athletic bent-arm runner pump (hands stay strictly on own side!)
  const armSwingAmp = lerpNum(0.46, 0.78, sprint);
  const armLiftGroundL =
    0.04 + gMove * 0.03 + gSprint * 0.08 + Math.abs(strideBase) * lerpNum(0.02, 0.05, sprint) + land * 0.38 + breath * 1.1 + atk.offArmLift;
  const armLiftGroundR =
    0.04 + gMove * 0.03 + gSprint * 0.08 + Math.abs(strideBase) * lerpNum(0.02, 0.05, sprint) + land * 0.38 + breath * 1.1;

  const armFwdGroundL =
    strideBase * armSwingAmp + gSprint * 0.07 - land * 0.42 + atk.offArmFwd;
  const armFwdGroundR = -strideBase * armSwingAmp + 0.03 + gSprint * 0.07 - land * 0.42;

  // Restrained inward swing so forearms never cross centerline or clip chest/face
  const armCrossL = (Math.max(0, strideBase) * lerpNum(0.04, 0.10, sprint) + gSprint * 0.025) * groundedWeight;
  const armCrossR = (Math.max(0, -strideBase) * lerpNum(0.04, 0.10, sprint) + gSprint * 0.025) * groundedWeight;

  // Elbow flexion: soft 10° idle -> natural 14°..33° walk -> crisp 54°..74° sprinter drive
  const elbowIdle = 0.18;
  const elbowWalkL = 0.24 + Math.max(0, strideBase) * 0.34 + Math.max(0, -strideBase) * 0.08;
  const elbowSprintL = 0.94 + Math.max(0, strideBase) * 0.34 + Math.max(0, -strideBase) * 0.12;
  const elbowGroundL = lerpNum(elbowIdle, lerpNum(elbowWalkL, elbowSprintL, sprint), moveBlend) + land * 0.42;

  const elbowWalkR = 0.24 + Math.max(0, -strideBase) * 0.34 + Math.max(0, strideBase) * 0.08;
  const elbowSprintR = 0.94 + Math.max(0, -strideBase) * 0.34 + Math.max(0, strideBase) * 0.12;
  const elbowGroundR = lerpNum(elbowIdle, lerpNum(elbowWalkR, elbowSprintR, sprint), moveBlend) + land * 0.42;

  const finalArmLiftL = lerpNum(armLiftGroundL, armLiftAirL, air);
  const finalArmLiftR = lerpNum(armLiftGroundR, armLiftAirR, air);
  const finalArmFwdL = lerpNum(armFwdGroundL, armFwdAirL, air);
  const finalArmFwdR = lerpNum(armFwdGroundR, armFwdAirR, air);
  const finalElbowL = lerpNum(elbowGroundL, elbowAirL, air);
  const finalElbowR = lerpNum(elbowGroundR, elbowAirR, air);

  const forearmTuckL = -(0.02 * gMove + 0.05 * gSprint);
  applyBoneEulerDelta(rig, 'UpperArm.L', -1.28 + finalArmLiftL, -armCrossL, -finalArmFwdL);
  applyBoneEulerDelta(rig, 'LowerArm.L', forearmTuckL, 0, -finalElbowL);
  applyBoneEulerDelta(rig, 'Hand.L', 0, 0, strideBase * lerpNum(0.06, 0.12, sprint) * groundedWeight);

  const hasMeleeWeapon = weapon >= 1;
  const readyLift = hasMeleeWeapon ? 0.22 + gSprint * 0.06 : 0;
  const readyFwd = hasMeleeWeapon ? 0.24 - gSprint * 0.08 : 0;

  // Unified 3P attack kinematics from CombatMotionSystem:
  // windup cocks arm & bends elbow -> strike extends arm forward/across -> follow-through & curved return
  const baseArmFwdR = hasMeleeWeapon
    ? finalArmFwdR * lerpNum(0.55, 0.38, sprint) * (1 - swingActive * 0.75) + readyFwd
    : finalArmFwdR * (1 - swingActive * 0.75);
  const weaponArmFwdR = baseArmFwdR + atk.shoulderFwd;

  const baseArmLiftR = finalArmLiftR * (1 - swingActive * 0.55) + readyLift;
  const weaponArmLiftR = baseArmLiftR + atk.shoulderLift;

  const baseElbowR = hasMeleeWeapon
    ? lerpNum(finalElbowR * 0.55 + 0.42, 0.88 + Math.max(0, -strideBase) * 0.22, gSprint)
    : finalElbowR;
  const weaponElbowR = Math.max(0.08, baseElbowR + atk.elbowDelta);

  applyBoneEulerDelta(
    rig,
    'UpperArm.R',
    -1.28 + weaponArmLiftR,
    (hasMeleeWeapon ? 0.03 * gSprint : armCrossR) + atk.shoulderCross,
    weaponArmFwdR
  );
  applyBoneEulerDelta(
    rig,
    'LowerArm.R',
    hasMeleeWeapon ? 0 : -(0.02 * gMove + 0.05 * gSprint),
    hasMeleeWeapon ? (0.50 + gSprint * 0.16) * (1 - atk.strike * 0.30) + atk.forearmTwist : atk.forearmTwist * 0.45,
    weaponElbowR
  );
  applyBoneEulerDelta(
    rig,
    'Hand.R',
    0,
    hasMeleeWeapon ? (0.28 + gSprint * 0.10) * (1 - atk.strike * 0.40) : 0,
    hasMeleeWeapon
      ? -0.18 - gSprint * 0.06 + atk.wristSnap
      : -strideBase * lerpNum(0.06, 0.12, sprint) * groundedWeight + atk.wristSnap * 0.55
  );

  // Expressive finger grip: relaxed hands walking -> athletic runner fists sprinting -> 100% locked on weapon
  const sprintFistL = lerpNum(0.16, 0.72, gSprint);
  setHqHumanGrip(
    rig,
    weapon === 0
      ? Math.max(sprintFistL, 0.50 + punch * 0.35 + takeoff * 0.22)
      : Math.min(1, sprintFistL + takeoff * 0.32 + land * 0.28),
    hasMeleeWeapon ? 1.0 : Math.max(sprintFistL, 0.50 + punch * 0.35 + takeoff * 0.15)
  );

  // --- 5. GROUNDED PELVIS VERTICAL ARC & SUBTLE JUMP/LAND ELASTICITY ---
  const hips = rig.bones['hips'];
  if (hips) {
    hips.position.y = rig.restHipsY;
  }
  // Inverted-pendulum vertical drop matched to leg-angle shortening so stance foot contacts y ≈ 0.01..0.03m
  const strideDip = Math.abs(Math.sin(walkPhase));
  const walkBob = (-0.010 - strideDip * 0.050) * gMove * (1 - sprint);
  const sprintBounce = (-0.026 - strideDip * 0.086) * gSprint;
  const landDip = -land * 0.145;
  const atkStanceDrop = -atk.stanceDip * 0.038 * groundedWeight;
  const apexFloat = apex * 0.06 * air;
  rig.model.position.set(0, walkBob + sprintBounce + landDip + atkStanceDrop + apexFloat, 0);
  rig.model.rotation.set(0, Math.PI, 0);

  // Keep grounded walk/sprint strictly rigid (no rubber-balloon squash/stretch on every step!)
  // Reserve subtle volume-preserving stretch solely for jump takeoff & landing cushion.
  const stretchY = 1 + takeoff * 0.055 * air - land * 0.075;
  const clampedSY = Math.max(0.90, Math.min(1.06, stretchY));
  const scaleXZ = 1 / Math.sqrt(clampedSY);
  rig.model.scale.set(scaleXZ, clampedSY, scaleXZ);
  }

  const stance: TacticalStance = jump?.stance ?? animPlayer?.getStance() ?? 'stand';
  const sliding = Boolean(jump?.sliding ?? animPlayer?.isSlidingActive());

  if (animReady && animPlayer && animBlend > 0.001) {
    animPlayer.samplePoseToHqRig(rig, animBlend);
    const activeEmote = animPlayer.getActiveEmote();
    const hasMeleeWeapon = weapon >= 1;
    if (activeEmote === 'phone') {
      setHqHumanGrip(rig, 0.16, 0.72);
    } else if (animPlayer.isFullBodyEmoteActive()) {
      setHqHumanGrip(rig, 0.16, 0.16);
    } else {
      const sprintFistL = lerpNum(0.16, 0.72, gSprint);
      const swinging = swingTimer > 0;
      setHqHumanGrip(
        rig,
        weapon === 0
          ? Math.max(sprintFistL, swinging ? 0.85 : 0.48 + takeoff * 0.22)
          : Math.min(1, sprintFistL + takeoff * 0.32 + land * 0.28),
        hasMeleeWeapon
          ? 1.0
          : Math.max(sprintFistL, swinging ? 0.88 : 0.48 + takeoff * 0.15)
      );
    }
    if (!animPlayer.hasFullBodyOverride() && !sliding && stance === 'stand' && (air > 0.02 || land > 0.02)) {
      const stretchY = 1 + takeoff * 0.055 * air - land * 0.075;
      const clampedSY = Math.max(0.90, Math.min(1.06, stretchY));
      const scaleXZ = 1 / Math.sqrt(clampedSY);
      rig.model.scale.set(scaleXZ, clampedSY, scaleXZ);
    }
  }

  let shoeShadowAir = air;
  if (animReady && animPlayer) {
    const baseId = animPlayer.getBaseClipId();
    const hipsDeltaY = animPlayer.getFinalHipsDeltaY();
    if (
      baseId === 'roll' ||
      baseId === 'hit_knockback' ||
      baseId === 'get_up' ||
      baseId === 'prone_idle' ||
      baseId === 'prone_crawl' ||
      baseId === 'slide' ||
      stance === 'prone' ||
      sliding ||
      hipsDeltaY < -0.45
    ) {
      shoeShadowAir = 1;
    }
  } else if (stance === 'prone' || sliding) {
    shoeShadowAir = 1;
  }
  if (wand && (wand.wandCollapse > 0 || wand.wandSlow > 0)) {
    const env = applyHqHumanWandStatus(rig, wand, false);
    if (env.collapseW > 0.01) {
      shoeShadowAir = Math.max(shoeShadowAir, Math.min(1, env.pelvisW * 1.4));
    }
  }

  // Soft grounded per-shoe contact shadows tracking the planted feet (hidden while prone, sliding, rolling, or collapsed)
  updateHqShoeShadows(rig, shoeShadowAir < 0.55, shoeShadowAir);
}
