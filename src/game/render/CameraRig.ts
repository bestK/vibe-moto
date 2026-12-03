import * as THREE from 'three';
import {
  CURB_WIDTH,
  ROAD_HALF_WIDTH,
  RoadFrame,
  WorldAbsPos,
  openWorldGroundY,
  roadFrameToLocalWorld,
  roadToLocalWorld,
  roadToWorldAbs,
  roadX,
  roadY,
  sampleRoadFrame,
  signedTrackDelta,
  worldAbsToLocal,
  wrapTrackS,
} from '../RoadMath';
import { evaluateWandCollapseEnvelope } from '../HqAssets';
import type { OnFootState } from '../OnFootController';
import type { RiderRenderState, TrafficCar } from '../types';
import type { VoxelWorld } from '../VoxelWorld';
import { type CameraMode, createRoadFrameScratch } from './RenderShared';

const MAX_CAM_ROLL_RAD = THREE.MathUtils.degToRad(2.2);

/**
 * Manages bike camera modes (chase / low aggressive / first-person hood),
 * on-foot 1P / 3P Rear / 3P Front cameras, portrait FOV boost, stance eyeHeightOffset,
 * anti-clipping occlusion against traffic & voxels, hit/nitro camera shake, and FOV punch.
 * Zero per-frame heap allocations.
 */
export class CameraRig {
  cameraMode: CameraMode = 0;

  private freeCamYaw = 0;
  private freeCamYawInit = false;
  private camOccludePull = 0;
  private camOccludeLift = 0;
  private shakeTime = 0;
  private shakeIntensity = 0;
  private currentFov = 68;
  private currentCamRoll = 0;
  private footWasGrounded = true;
  private footLastVy = 0;
  private footLandDip = 0;
  private footLandDipVel = 0;
  private footWalkBob = 0;
  private nitroFovPunch = 0;
  private lastNitroForFov = false;

  // Pre-allocated scratch math objects (zero GC per frame)
  private readonly _fCam: RoadFrame = createRoadFrameScratch();
  private readonly _v1 = new THREE.Vector3();
  private readonly _v2 = new THREE.Vector3();
  private readonly _camShake = new THREE.Vector3();
  private readonly _camAbsOut: WorldAbsPos = { wx: 0, wy: 0, ws: 0 };
  private readonly _camBikeAbs: WorldAbsPos = { wx: 0, wy: 0, ws: 0 };

  triggerShake(intensity: number, duration = 0.24): void {
    this.shakeIntensity = Math.max(this.shakeIntensity, intensity);
    this.shakeTime = Math.max(this.shakeTime, duration);
  }

  /**
   * Prevents 3rd-person cameras (chase motorcycle & on-foot) from clipping into nearby
   * traffic vehicles (especially tall cargo truck roofs) or player-built voxel blocks.
   * Smoothly pulls forward and/or lifts the camera with fast attack and gentle release.
   */
  private resolveCameraOcclusion(
    anchorWx: number,
    anchorWy: number,
    anchorWs: number,
    desiredWx: number,
    desiredWy: number,
    desiredWs: number,
    traffic: TrafficCar[] | undefined,
    voxels: VoxelWorld | undefined,
    safeDt: number,
    outAbs: WorldAbsPos
  ): void {
    const dx = desiredWx - anchorWx;
    const dy = desiredWy - anchorWy;
    const ds = signedTrackDelta(desiredWs, anchorWs);

    let needPull = 0;
    let needLift = 0;

    // 1. Check player-built solid voxel blocks along the anchor -> desired camera ray
    if (voxels && voxels.getBlockCount() > 0) {
      const steps = 7;
      for (let i = 1; i <= steps; i++) {
        const t = 0.22 + (0.78 * i) / steps;
        const px = anchorWx + dx * t;
        const py = anchorWy + dy * t;
        const ps = wrapTrackS(anchorWs + ds * t);
        const gx = Math.floor(px);
        const gy = Math.floor(py);
        const gz = Math.floor(ps);
        const b = voxels.getBlock(gx, gy, gz);
        if (b !== null && b !== 7) {
          needPull = Math.max(needPull, 1 - Math.max(0.26, t - 0.14));
          break;
        }
        // Small side-clearance check at camera endpoint so near-plane doesn't clip wall faces
        if (i === steps) {
          const nearHit =
            (voxels.getBlock(Math.floor(px + 0.32), gy, gz) ?? 7) !== 7 ||
            (voxels.getBlock(Math.floor(px - 0.32), gy, gz) ?? 7) !== 7 ||
            (voxels.getBlock(gx, gy, Math.floor(wrapTrackS(ps + 0.32))) ?? 7) !== 7 ||
            (voxels.getBlock(gx, gy, Math.floor(wrapTrackS(ps - 0.32))) ?? 7) !== 7;
          if (nearHit) {
            needPull = Math.max(needPull, 0.24);
          }
        }
      }
    }

    // 2. Check nearby traffic vehicle bounding boxes strictly near the camera eye (outer segment t = 0.76..1.0)
    //    Uses accurate vehicle roof heights and prefers smooth lift over truck roofs with tight pull caps
    //    so passing/overtaking traffic never shoves the motorcycle out of the lower screen edge.
    if (traffic && traffic.length > 0) {
      for (let i = 0; i < traffic.length; i++) {
        const car = traffic[i];
        const carDsAnchor = signedTrackDelta(car.s, anchorWs);
        if (carDsAnchor < -16 || carDsAnchor > 10) continue;
        if ((car.y ?? 0) > 1.5) continue;

        const isTruck = car.type === 4;
        const isPolice = car.type === 3;
        const carWx = roadX(car.s) + car.x + car.bumpOffset;
        const carWy = roadY(car.s) + Math.max(0, car.y ?? 0);
        const halfW = isTruck ? 1.68 : 1.28;
        const halfLen = isTruck ? 4.55 : 2.42;
        const topH = isTruck ? 3.55 : isPolice ? 1.88 : 1.72;

        // Sample only the outer 24% of the chase boom around the camera eye (avoids false hits when overtaking)
        for (let k = 0; k < 3; k++) {
          const t = 0.76 + k * 0.12;
          const px = anchorWx + dx * t;
          const py = anchorWy + dy * t;
          const ps = wrapTrackS(anchorWs + ds * t);

          if (
            Math.abs(px - carWx) < halfW &&
            Math.abs(signedTrackDelta(ps, car.s)) < halfLen &&
            py >= carWy - 0.2 &&
            py <= carWy + topH
          ) {
            const clearLift = Math.max(0, carWy + topH + 0.34 - desiredWy);
            if (isTruck) {
              needPull = Math.max(needPull, Math.min(0.20, (1.0 - t) * 0.75 + 0.08));
              needLift = Math.max(needLift, Math.min(1.55, clearLift));
            } else {
              needPull = Math.max(needPull, Math.min(0.11, (1.0 - t) * 0.45 + 0.04));
              needLift = Math.max(needLift, Math.min(0.55, clearLift));
            }
            break;
          }
        }
      }
    }

    // Fast attack when entering occlusion (zero visible clipping frames), smooth release when clear
    const pullRate = needPull > this.camOccludePull ? 18.0 : 5.5;
    const liftRate = needLift > this.camOccludeLift ? 15.0 : 4.8;
    this.camOccludePull += (needPull - this.camOccludePull) * (1 - Math.exp(-pullRate * safeDt));
    this.camOccludeLift += (needLift - this.camOccludeLift) * (1 - Math.exp(-liftRate * safeDt));
    if (this.camOccludePull < 0.003 && needPull === 0) this.camOccludePull = 0;
    if (this.camOccludeLift < 0.005 && needLift === 0) this.camOccludeLift = 0;

    const effT = 1.0 - THREE.MathUtils.clamp(this.camOccludePull, 0, 0.72);
    const outWx = anchorWx + dx * effT;
    const outWs = wrapTrackS(anchorWs + ds * effT);
    const groundY = openWorldGroundY(outWx, outWs);
    const outWy = Math.max(groundY + 0.55, anchorWy + dy * effT + this.camOccludeLift);

    outAbs.wx = outWx;
    outAbs.wy = outWy;
    outAbs.ws = outWs;
  }

  /**
   * Smooth coherent high-speed / nitro camera micro-shake (sum of incommensurate sines instead of
   * per-frame white-noise jitter): engine-vibration feel that ramps in from ~120 km/h, stronger on nitro.
   */
  private computeRideMicroShake(speedKmh: number, boosting: boolean, timeSec: number, out: THREE.Vector3): void {
    const speedT = THREE.MathUtils.smoothstep(speedKmh, 120, 300);
    const amp = speedT * 0.016 + (boosting ? 0.026 : 0);
    if (amp <= 0.0001) {
      out.set(0, 0, 0);
      return;
    }
    const t = timeSec;
    const nx = Math.sin(t * 23.1) * 0.5 + Math.sin(t * 37.7 + 1.3) * 0.3 + Math.sin(t * 61.3 + 2.1) * 0.2;
    const ny = Math.sin(t * 27.9 + 0.7) * 0.5 + Math.sin(t * 43.1 + 2.9) * 0.3 + Math.sin(t * 71.7 + 0.4) * 0.2;
    out.set(nx * amp, ny * amp * 0.8, 0);
  }

  update(
    camera: THREE.PerspectiveCamera,
    local: RiderRenderState,
    originS: number,
    originX: number,
    originY: number,
    dt: number,
    onFoot?: OnFootState,
    traffic?: TrafficCar[],
    voxels?: VoxelWorld,
    timeSec = 0,
    firstPersonBike?: { getFirstPersonEyeWorld(outPos: THREE.Vector3, outLook: THREE.Vector3): boolean } | null
  ): void {
    const safeDt = Math.min(Math.max(dt, 0.001), 0.05);
    const portraitBoost = camera.aspect < 0.85 ? Math.min(18, (0.85 - camera.aspect) * 42) : 0;

    // MODE A: On-Foot Minecraft-Style 3-Mode Camera (0: 1st-Person, 1: 3rd-Person Rear, 2: 3rd-Person Front/Selfie)
    if (onFoot?.active) {
      this.freeCamYawInit = false;
      this.nitroFovPunch = 0;
      this.lastNitroForFov = false;
      const footCamMode = onFoot.cameraMode ?? (onFoot.firstPerson ? 0 : 1);
      // Continuous speed-ramped sprint FOV (never snaps abruptly on speed threshold or hops)
      const sprintBoost = THREE.MathUtils.smoothstep(onFoot.moveSpeed, 6.6, 9.6) * 2.4;
      const baseFootFov = footCamMode === 2 ? 65 : 70;
      const targetFov = baseFootFov + sprintBoost + portraitBoost;
      this.currentFov += (targetFov - this.currentFov) * (1 - Math.exp(-7.5 * safeDt));
      if (Math.abs(camera.fov - this.currentFov) > 0.04) {
        camera.fov = this.currentFov;
        camera.updateProjectionMatrix();
      }
      const camWandEnv = evaluateWandCollapseEnvelope(
        local.wandSlow ?? 0,
        local.wandCollapse ?? 0,
        local.wandCollapseElapsed,
        timeSec
      );
      const targetFootRoll =
        footCamMode === 0
          ? camWandEnv.collapseW > 0.001
            ? -0.68 * camWandEnv.headW + camWandEnv.shiverZ * 0.032
            : camWandEnv.slowEnv > 0.001
              ? camWandEnv.shiverZ * 0.022
              : 0
          : 0;
      this.currentCamRoll += (targetFootRoll - this.currentCamRoll) * (1 - Math.exp(-14.0 * safeDt));

      // Subtle vertical walk bob in 1st-person only + damped landing dip spring (rock-steady in 3rd-person)
      if (onFoot.grounded && !this.footWasGrounded) {
        const impact = Math.max(0, -this.footLastVy);
        if (impact > 2.8) {
          this.footLandDipVel -= Math.min(1.15, (impact - 2.6) * 0.12);
        }
      }
      this.footWasGrounded = onFoot.grounded;
      this.footLastVy = onFoot.vy;

      this.footLandDipVel += (-145.0 * this.footLandDip - 23.0 * this.footLandDipVel) * safeDt;
      this.footLandDip = THREE.MathUtils.clamp(this.footLandDip + this.footLandDipVel * safeDt, -0.12, 0.03);

      if (
        footCamMode === 0 &&
        onFoot.grounded &&
        onFoot.moveSpeed > 0.45 &&
        onFoot.slideTimer <= 0 &&
        onFoot.rollTimer <= 0
      ) {
        const moveRatio = Math.min(1.0, onFoot.moveSpeed / 9.8);
        const targetBob = Math.sin(onFoot.walkPhase * 2.0) * 0.024 * moveRatio;
        this.footWalkBob += (targetBob - this.footWalkBob) * (1 - Math.exp(-14.0 * safeDt));
      } else {
        this.footWalkBob += (0 - this.footWalkBob) * (1 - Math.exp(-12.0 * safeDt));
      }

      const footSpringY = (footCamMode === 0 ? this.footWalkBob : 0) + this.footLandDip * (footCamMode === 0 ? 1.0 : 0.55);
      const fpCollapseEyeDrop =
        footCamMode === 0
          ? -1.16 * camWandEnv.pelvisW - 0.16 * camWandEnv.kneeW * (1 - camWandEnv.pelvisW) + camWandEnv.breath * 0.024 - 0.08 * camWandEnv.slowEnv
          : 0;

      const cp = Math.cos(onFoot.pitch);
      const lookX = -Math.sin(onFoot.yaw) * cp;
      const lookY = Math.sin(onFoot.pitch);
      const lookS = Math.cos(onFoot.yaw) * cp;
      const stanceEyeOffset = onFoot.eyeHeightOffset ?? 0;
      const eyeWy = onFoot.wy + 1.54 + stanceEyeOffset + footSpringY + fpCollapseEyeDrop;
      const camMinGroundClear = 0.55 + stanceEyeOffset * 0.18;
      const occPivotWy = Math.max(onFoot.wy + 0.36, eyeWy);

      if (footCamMode === 0) {
        // First-Person camera (smoothly dips & rolls during collapse without dipping below asphalt)
        this.camOccludePull = 0;
        this.camOccludeLift = 0;
        const safeFpWy = Math.max(onFoot.wy + 0.34, eyeWy);
        worldAbsToLocal(onFoot.wx, safeFpWy, onFoot.ws, originS, originX, originY, this._v1);
        this._v2.set(this._v1.x + lookX * 10, this._v1.y + lookY * 10, this._v1.z - lookS * 10);
      } else if (footCamMode === 1) {
        // Third-Person Rear camera with anti-clipping occlusion check
        const backDist = 4.3;
        const desiredWx = onFoot.wx - lookX * backDist;
        const desiredWs = wrapTrackS(onFoot.ws - lookS * backDist);
        const groundAtCam = openWorldGroundY(desiredWx, desiredWs);
        const desiredWy = Math.max(
          groundAtCam + camMinGroundClear,
          eyeWy - lookY * backDist + 0.65 + stanceEyeOffset * 0.12
        );
        this.resolveCameraOcclusion(
          onFoot.wx,
          occPivotWy,
          onFoot.ws,
          desiredWx,
          desiredWy,
          desiredWs,
          traffic,
          voxels,
          safeDt,
          this._camAbsOut
        );
        worldAbsToLocal(
          this._camAbsOut.wx,
          this._camAbsOut.wy,
          this._camAbsOut.ws,
          originS,
          originX,
          originY,
          this._v1
        );
        worldAbsToLocal(
          onFoot.wx + lookX * 10,
          eyeWy + lookY * 10,
          onFoot.ws + lookS * 10,
          originS,
          originX,
          originY,
          this._v2
        );
      } else {
        // Third-Person Front/Selfie camera (~3.6m in front looking back at player's face/chest)
        const frontDist = 3.6;
        const selfiePitch = Math.max(-0.55, Math.min(0.65, -onFoot.pitch * 0.55));
        const horizDist = frontDist * Math.cos(selfiePitch);
        const fwdX = -Math.sin(onFoot.yaw);
        const fwdS = Math.cos(onFoot.yaw);
        const desiredWx = onFoot.wx + fwdX * horizDist;
        const desiredWs = wrapTrackS(onFoot.ws + fwdS * horizDist);
        const groundAtCam = openWorldGroundY(desiredWx, desiredWs);
        const desiredWy = Math.max(
          groundAtCam + camMinGroundClear,
          eyeWy + 0.14 + frontDist * Math.sin(selfiePitch)
        );
        this.resolveCameraOcclusion(
          onFoot.wx,
          occPivotWy,
          onFoot.ws,
          desiredWx,
          desiredWy,
          desiredWs,
          traffic,
          voxels,
          safeDt,
          this._camAbsOut
        );
        worldAbsToLocal(
          this._camAbsOut.wx,
          this._camAbsOut.wy,
          this._camAbsOut.ws,
          originS,
          originX,
          originY,
          this._v1
        );
        const selfieLookY =
          onFoot.wy + 1.26 + stanceEyeOffset * 0.88 - 0.72 * camWandEnv.pelvisW + footSpringY * 0.5;
        worldAbsToLocal(onFoot.wx, selfieLookY, onFoot.ws, originS, originX, originY, this._v2);
      }

      if (this.shakeTime > 0) {
        this.shakeTime -= dt;
        const mag = this.shakeIntensity * Math.max(0, this.shakeTime / 0.24);
        this._v1.x += (Math.random() - 0.5) * mag * 0.6;
        this._v1.y += (Math.random() - 0.5) * mag * 0.6;
      }

      camera.position.copy(this._v1);
      camera.lookAt(this._v2);
      if (Math.abs(this.currentCamRoll) > 0.0005) {
        camera.rotateZ(this.currentCamRoll);
      }
      return;
    }

    // Reset on-foot spring state cleanly when mounted on motorcycle
    this.footWasGrounded = true;
    this.footLastVy = 0;
    this.footLandDip = 0;
    this.footLandDipVel = 0;
    this.footWalkBob = 0;

    // Dynamic speed-responsive FOV: 68 deg idle -> 72 deg @ 180 km/h -> +10~13 deg overdrive above 180 km/h & nitro/turbo
    const absSpeed = Math.abs(local.speed);
    const speedKmh = absSpeed * 3.6;
    const cruiseNorm = Math.min(1, speedKmh / 180);
    const cruiseFov = cruiseNorm * (1.2 - 0.2 * cruiseNorm) * 4.0;
    const highSpeedSurge = THREE.MathUtils.smoothstep(speedKmh, 175, 290) * 6.8;
    const overdriveBonus =
      local.nitroActive && local.turboShieldTimer > 0
        ? 6.2
        : local.turboShieldTimer > 0
          ? 5.2
          : local.nitroActive
            ? 4.6
            : 0;
    const dynamicFovAdd = Math.min(13.0, highSpeedSurge + overdriveBonus);
    const hoodOffset = this.cameraMode === 2 ? 10.0 : 0;
    const bikeTargetFov = 68 + hoodOffset + cruiseFov + dynamicFovAdd + portraitBoost;
    this.currentFov += (bikeTargetFov - this.currentFov) * (1 - Math.exp(-6.8 * safeDt));
    // Punchy nitro ignition FOV kick that settles smoothly (layered on top of the speed-ramped FOV)
    const nitroNow = Boolean(local.nitroActive);
    if (nitroNow && !this.lastNitroForFov) {
      this.nitroFovPunch = 3.2;
    }
    this.lastNitroForFov = nitroNow;
    this.nitroFovPunch *= Math.exp(-3.4 * safeDt);
    const effBikeFov = this.currentFov + this.nitroFovPunch;
    if (Math.abs(camera.fov - effBikeFov) > 0.04) {
      camera.fov = effBikeFov;
      camera.updateProjectionMatrix();
    }

    const speedBankScale = THREE.MathUtils.smoothstep(absSpeed, 6, 38);
    const targetRoll = THREE.MathUtils.clamp(
      -THREE.MathUtils.clamp(local.lean, -1, 1) *
        MAX_CAM_ROLL_RAD *
        speedBankScale *
        (this.cameraMode === 2 ? 1.0 : 0.92),
      -MAX_CAM_ROLL_RAD,
      MAX_CAM_ROLL_RAD
    );
    this.currentCamRoll += (targetRoll - this.currentCamRoll) * (1 - Math.exp(-9.0 * safeDt));

    // Helper for subtle tactile off-road grass rumble at speed
    const applyOffroadRumble = (bikeWx: number, bikeWs: number, grounded: boolean) => {
      if (!grounded || local.crashed || absSpeed < 14) return;
      const distRoad = Math.abs(bikeWx - roadX(bikeWs));
      if (distRoad > ROAD_HALF_WIDTH + CURB_WIDTH + 0.35) {
        const rumble = THREE.MathUtils.clamp((absSpeed - 14) / 45, 0.15, 1.0) * 0.045;
        this._v1.y += (Math.sin(timeSec * 39.0) * 0.65 + Math.cos(timeSec * 67.0) * 0.35) * rumble;
        this._v1.x += Math.sin(timeSec * 29.0) * rumble * 0.55;
      }
    };

    // MODE B0: First-Person Rider-Eye Handlebar Cockpit Camera (works identically on highway & free-roam!)
    if (
      this.cameraMode === 2 &&
      !local.crashed &&
      firstPersonBike &&
      firstPersonBike.getFirstPersonEyeWorld(this._v1, this._v2)
    ) {
      this.camOccludePull = 0;
      this.camOccludeLift = 0;
      if (local.freeRoam && local.worldX !== undefined && local.worldS !== undefined) {
        applyOffroadRumble(local.worldX, local.worldS, true);
      } else {
        roadToWorldAbs(local.s, local.x, local.y, this._camBikeAbs);
        applyOffroadRumble(this._camBikeAbs.wx, this._camBikeAbs.ws, local.y <= 0.15);
      }
      if (this.shakeTime > 0) {
        this.shakeTime -= dt;
        const mag = this.shakeIntensity * Math.max(0, this.shakeTime / 0.24) * 0.45;
        this._v1.x += (Math.random() - 0.5) * mag;
        this._v1.y += (Math.random() - 0.5) * mag * 0.7;
      } else {
        this.computeRideMicroShake(speedKmh, local.nitroActive || local.turboShieldTimer > 0, timeSec, this._camShake);
        this._v1.x += this._camShake.x * 0.35;
        this._v1.y += this._camShake.y * 0.35;
      }
      camera.position.copy(this._v1);
      camera.lookAt(this._v2);
      camera.rotateZ(this.currentCamRoll * 0.75);
      return;
    }

    // MODE B: Open-World 360-deg Free-Roam Motorcycle Camera
    if (local.freeRoam && local.worldX !== undefined && local.worldY !== undefined && local.worldS !== undefined) {
      const heading = local.heading ?? 0;
      if (!this.freeCamYawInit) {
        this.freeCamYaw = heading;
        this.freeCamYawInit = true;
      } else {
        let diff = (heading - this.freeCamYaw) % (Math.PI * 2);
        if (diff > Math.PI) diff -= Math.PI * 2;
        if (diff < -Math.PI) diff += Math.PI * 2;
        this.freeCamYaw += diff * Math.min(1, dt * 6.5);
      }

      const camYaw = this.cameraMode === 2 ? heading : this.freeCamYaw;
      const fwdX = -Math.sin(camYaw);
      const fwdS = Math.cos(camYaw);

      const backDist = this.cameraMode === 2 ? -0.3 : this.cameraMode === 1 ? 4.2 : 5.6;
      const camH = this.cameraMode === 2 ? 1.48 : this.cameraMode === 1 ? 1.75 : 2.6;
      const desiredWx = local.worldX - fwdX * backDist;
      const desiredWs = wrapTrackS(local.worldS - fwdS * backDist);
      const desiredWy = Math.max(openWorldGroundY(desiredWx, desiredWs) + 0.9, local.worldY + camH);

      if (this.cameraMode === 2) {
        this.camOccludePull = 0;
        this.camOccludeLift = 0;
        worldAbsToLocal(desiredWx, desiredWy, desiredWs, originS, originX, originY, this._v1);
      } else {
        this.resolveCameraOcclusion(
          local.worldX,
          local.worldY + 1.25,
          local.worldS,
          desiredWx,
          desiredWy,
          desiredWs,
          traffic,
          voxels,
          safeDt,
          this._camAbsOut
        );
        worldAbsToLocal(
          this._camAbsOut.wx,
          this._camAbsOut.wy,
          this._camAbsOut.ws,
          originS,
          originX,
          originY,
          this._v1
        );
      }

      const freeLiftRatio = Math.min(1, this.camOccludeLift / 1.45);
      const freeLookDist = THREE.MathUtils.lerp(14.0, 8.2, freeLiftRatio * 0.75);
      const freeLookLift = THREE.MathUtils.lerp(1.15, 0.72, freeLiftRatio * 0.65);
      const lookWx = local.worldX + fwdX * freeLookDist;
      const lookWs = local.worldS + fwdS * freeLookDist;
      const lookWy = Math.max(local.worldY + freeLookLift, openWorldGroundY(lookWx, lookWs) + 0.75);
      worldAbsToLocal(lookWx, lookWy, lookWs, originS, originX, originY, this._v2);

      applyOffroadRumble(local.worldX, local.worldS, true);

      if (this.shakeTime > 0) {
        this.shakeTime -= dt;
        const mag = this.shakeIntensity * Math.max(0, this.shakeTime / 0.24);
        this._v1.x += (Math.random() - 0.5) * mag;
        this._v1.y += (Math.random() - 0.5) * mag * 0.8;
      } else {
        this.computeRideMicroShake(speedKmh, local.nitroActive || local.turboShieldTimer > 0, timeSec, this._camShake);
        this._v1.x += this._camShake.x;
        this._v1.y += this._camShake.y;
      }

      camera.position.copy(this._v1);
      camera.lookAt(this._v2);
      camera.rotateZ(this.currentCamRoll);
      return;
    }

    // MODE C: Classic Highway Arcade Camera
    this.freeCamYawInit = false;

    let backDist = 5.4;
    let camHeight = 2.45;
    let lookAhead = 15.0;
    let lookHeight = 1.15;

    if (this.cameraMode === 1) {
      backDist = 4.0;
      camHeight = 1.65;
      lookAhead = 18.0;
      lookHeight = 1.0;
    } else if (this.cameraMode === 2) {
      backDist = -0.35;
      camHeight = 1.48 + local.y;
      lookAhead = 22.0;
      lookHeight = 1.1 + local.y * 0.5;
    }

    const camS = local.s - backDist;
    sampleRoadFrame(camS, this._fCam);
    const camLat = local.x * (this.cameraMode === 2 ? 1.0 : 0.84);
    const desiredCamY = camHeight + (this.cameraMode === 2 ? 0 : local.y * 0.35);

    if (this.cameraMode === 2) {
      this.camOccludePull = 0;
      this.camOccludeLift = 0;
      roadFrameToLocalWorld(
        this._fCam,
        camS,
        camLat,
        desiredCamY,
        originS,
        originX,
        originY,
        this._v1
      );
    } else {
      roadToWorldAbs(local.s, local.x, local.y + 1.25, this._camBikeAbs);
      const desiredWx = this._fCam.x + this._fCam.rx * camLat + this._fCam.ux * desiredCamY;
      const desiredWy = this._fCam.y + this._fCam.ry * camLat + this._fCam.uy * desiredCamY;
      const desiredWs = wrapTrackS(camS - this._fCam.rz * camLat - this._fCam.uz * desiredCamY);
      this.resolveCameraOcclusion(
        this._camBikeAbs.wx,
        this._camBikeAbs.wy,
        this._camBikeAbs.ws,
        desiredWx,
        desiredWy,
        desiredWs,
        traffic,
        voxels,
        safeDt,
        this._camAbsOut
      );
      worldAbsToLocal(
        this._camAbsOut.wx,
        this._camAbsOut.wy,
        this._camAbsOut.ws,
        originS,
        originX,
        originY,
        this._v1
      );
    }

    applyOffroadRumble(roadX(local.s) + local.x, local.s, local.y <= 0.18);

    // Camera shake on impact / nitro roar / 210+ km/h rush
    if (this.shakeTime > 0) {
      this.shakeTime -= dt;
      const mag = this.shakeIntensity * Math.max(0, this.shakeTime / 0.24);
      this._v1.x += (Math.random() - 0.5) * mag;
      this._v1.y += (Math.random() - 0.5) * mag * 0.8;
    } else {
      this.computeRideMicroShake(speedKmh, local.nitroActive || local.turboShieldTimer > 0, timeSec, this._camShake);
      this._v1.x += this._camShake.x;
      this._v1.y += this._camShake.y;
    }

    // Gently pitch down / pull look target closer when lifted over a truck roof so bike & rider stay centered in view
    const liftRatio = this.cameraMode === 2 ? 0 : Math.min(1, this.camOccludeLift / 1.45);
    const effLookAhead = THREE.MathUtils.lerp(lookAhead, 8.2, liftRatio * 0.75);
    const effLookHeight = THREE.MathUtils.lerp(lookHeight, 0.65, liftRatio * 0.65);
    const targetS = local.s + effLookAhead;
    roadToLocalWorld(targetS, local.x * 0.68, effLookHeight, originS, originX, originY, this._v2);

    camera.position.copy(this._v1);
    camera.lookAt(this._v2);
    camera.rotateZ(this.currentCamRoll);
  }
}
