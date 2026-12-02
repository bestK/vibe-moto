import * as THREE from 'three';
import type { HqHumanRig } from './HqAssets';

/**
 * Unified Humanoid Animation Library & Zero-Allocation Runtime Player
 * -------------------------------------------------------------------
 * Loads the shared CC0 retargeted animation pack (`public/models/human_anims.json`
 * + `public/models/human_anims.bin`) once into typed arrays and drives:
 *   - All 13 HQ rigged GLB avatars (`avatar_0..11.glb` + `character_human.glb`)
 *   - Pixel & Custom voxel avatars via exact character-space limb retargeting
 *   - Local & remote multiplayer characters (and future NPCs)
 *
 * Features:
 *   - Smooth full-body crossfading (0.14s–0.22s) across locomotion, emotes, rolls & reactions
 *   - Upper-body masked overlay layer (spine + head + both arms) so 3-hit melee combos,
 *     hit flinches, and upper-body emotes (`phone`, `yes`, `no`) play smoothly while moving
 *   - Strictly zero per-frame object allocations
 */

export type EmoteId =
  | 'dance'
  | 'fold_arms'
  | 'phone'
  | 'sit'
  | 'yes'
  | 'no'
  | 'roll'
  | 'zombie';

export type EmoteIconId =
  | 'emote_dance'
  | 'emote_fold_arms'
  | 'emote_phone'
  | 'emote_sit'
  | 'emote_yes'
  | 'emote_no'
  | 'emote_roll'
  | 'emote_zombie';

export interface EmoteCatalogEntry {
  id: EmoteId;
  i18nKey: string;
  labelZh: string;
  labelEn: string;
  iconId: EmoteIconId;
  upperBodyOnly: boolean;
  loop: boolean;
  cancelOnMove: boolean;
}

export const EMOTE_CATALOG: readonly EmoteCatalogEntry[] = [
  {
    id: 'dance',
    i18nKey: 'emote.dance',
    labelZh: '热舞',
    labelEn: 'Dance',
    iconId: 'emote_dance',
    upperBodyOnly: false,
    loop: true,
    cancelOnMove: true,
  },
  {
    id: 'fold_arms',
    i18nKey: 'emote.fold_arms',
    labelZh: '抱臂',
    labelEn: 'Fold Arms',
    iconId: 'emote_fold_arms',
    upperBodyOnly: false,
    loop: true,
    cancelOnMove: true,
  },
  {
    id: 'phone',
    i18nKey: 'emote.phone',
    labelZh: '刷手机',
    labelEn: 'Phone',
    iconId: 'emote_phone',
    upperBodyOnly: true,
    loop: true,
    cancelOnMove: false,
  },
  {
    id: 'sit',
    i18nKey: 'emote.sit',
    labelZh: '坐下',
    labelEn: 'Sit',
    iconId: 'emote_sit',
    upperBodyOnly: false,
    loop: true,
    cancelOnMove: true,
  },
  {
    id: 'yes',
    i18nKey: 'emote.yes',
    labelZh: '点头',
    labelEn: 'Yes',
    iconId: 'emote_yes',
    upperBodyOnly: true,
    loop: false,
    cancelOnMove: false,
  },
  {
    id: 'no',
    i18nKey: 'emote.no',
    labelZh: '摇头',
    labelEn: 'No',
    iconId: 'emote_no',
    upperBodyOnly: true,
    loop: false,
    cancelOnMove: false,
  },
  {
    id: 'roll',
    i18nKey: 'emote.roll',
    labelZh: '翻滚',
    labelEn: 'Roll',
    iconId: 'emote_roll',
    upperBodyOnly: false,
    loop: false,
    cancelOnMove: false,
  },
  {
    id: 'zombie',
    i18nKey: 'emote.zombie',
    labelZh: '僵尸步',
    labelEn: 'Zombie',
    iconId: 'emote_zombie',
    upperBodyOnly: false,
    loop: true,
    cancelOnMove: false,
  },
] as const;

const EMOTE_SPEC_MAP: Readonly<Record<EmoteId, EmoteCatalogEntry>> = {
  dance: EMOTE_CATALOG[0],
  fold_arms: EMOTE_CATALOG[1],
  phone: EMOTE_CATALOG[2],
  sit: EMOTE_CATALOG[3],
  yes: EMOTE_CATALOG[4],
  no: EMOTE_CATALOG[5],
  roll: EMOTE_CATALOG[6],
  zombie: EMOTE_CATALOG[7],
};

export function getEmoteSpec(id: EmoteId): EmoteCatalogEntry {
  return EMOTE_SPEC_MAP[id];
}

export type TacticalStance = 'stand' | 'crouch' | 'prone';

export type HumanoidClipId =
  | 'idle'
  | 'walk'
  | 'jog'
  | 'sprint'
  | 'crouch_idle'
  | 'crouch_walk'
  | 'prone_idle'
  | 'prone_crawl'
  | 'slide'
  | 'jump_start'
  | 'jump_loop'
  | 'jump_land'
  | 'sword_a'
  | 'sword_b'
  | 'sword_c'
  | 'sword_heavy'
  | 'punch_jab'
  | 'punch_cross'
  | 'melee_hook'
  | 'throw'
  | 'hit_chest'
  | 'hit_knockback'
  | 'death'
  | 'get_up'
  | 'roll'
  | 'dance'
  | 'fold_arms'
  | 'phone'
  | 'sit'
  | 'yes'
  | 'no'
  | 'zombie'
  | 'interact';

export interface HumanoidAnimClipMeta {
  source?: string;
  frameOffset: number;
  frameCount: number;
  duration: number;
  loop: boolean;
}

export interface HumanoidAnimManifest {
  version: number;
  fps: number;
  boneCount: number;
  bones: string[];
  boneKeys: string[];
  upperBodyMask: number[];
  totalFrames: number;
  quatScale: number;
  quatsByteOffset: number;
  quatsByteLength: number;
  hipsByteOffset: number;
  hipsByteLength: number;
  hipsSpace?: string;
  clips: Record<string, HumanoidAnimClipMeta>;
}

export interface HumanoidAnimClip {
  id: string;
  frameOffset: number;
  frameCount: number;
  duration: number;
  loop: boolean;
}

export interface VoxelRigPose {
  bodyX: number;
  bodyY: number;
  bodyZ: number;
  headX: number;
  headY: number;
  headZ: number;
  armLX: number;
  armLY: number;
  armLZ: number;
  armRX: number;
  armRY: number;
  armRZ: number;
  legLX: number;
  legLY: number;
  legLZ: number;
  legRX: number;
  legRY: number;
  legRZ: number;
  hipsX: number;
  hipsY: number;
  hipsZ: number;
  /** 0..1 weight for full-body / lower-body override (0 when only upper-body overlay is active) */
  lowerBodyWeight: number;
  /** 0..1 weight for upper-body override (head + arms) */
  upperBodyWeight: number;
}

export function createVoxelRigPose(): VoxelRigPose {
  return {
    bodyX: 0,
    bodyY: 0,
    bodyZ: 0,
    headX: 0,
    headY: 0,
    headZ: 0,
    armLX: 0,
    armLY: 0,
    armLZ: 0,
    armRX: 0,
    armRY: 0,
    armRZ: 0,
    legLX: 0,
    legLY: 0,
    legLZ: 0,
    legRX: 0,
    legRY: 0,
    legRZ: 0,
    hipsX: 0,
    hipsY: 0,
    hipsZ: 0,
    lowerBodyWeight: 0,
    upperBodyWeight: 0,
  };
}

// Canonical 21-bone character-space rest world rotations from avatar_0..11.glb (model faces -Z, +X right, +Y up).
// Used solely for fast zero-allocation projection of HQ bone deltas into Pixel/Custom voxel rig angles.
const AVATAR_REST_WORLD_QUATS: Readonly<Record<string, readonly [number, number, number, number]>> = {
  root: [0, 1, 0, 0],
  hips: [0, 0.9976, 0.0694, 0],
  abdomen: [0, 0.9998, 0.0216, 0],
  torso: [0, 1, -0.0059, 0],
  chest: [0, 1, -0.0095, 0],
  neck: [0, 1, 0, 0],
  head: [0, 1, 0, 0],
  shoulderl: [-0.115, 0.277, 0.454, 0.839],
  upperarml: [-0.495, 0.505, 0.505, 0.495],
  lowerarml: [-0.528, 0.465, 0.47, 0.533],
  handl: [-0.509, 0.506, 0.488, 0.496],
  shoulderr: [0.115, 0.277, 0.454, -0.839],
  upperarmr: [0.495, 0.505, 0.505, -0.495],
  lowerarmr: [0.528, 0.465, 0.47, -0.533],
  handr: [0.509, 0.506, 0.488, -0.496],
  upperlegl: [0.706, -0.035, 0.706, -0.035],
  lowerlegl: [0, 0.025, 1, 0],
  footl: [0, -0.709, 0.705, 0],
  upperlegr: [-0.706, -0.035, 0.706, 0.035],
  lowerlegr: [0, 0.025, 1, 0],
  footr: [0, -0.709, 0.705, 0],
};

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function smoothstep01(t: number): number {
  const c = t <= 0 ? 0 : t >= 1 ? 1 : t;
  return c * c * (3 - 2 * c);
}

/**
 * Shortest-arc SLERP between two unit quaternions read directly from a Float32Array,
 * writing the result into `out` with zero heap allocations.
 */
function slerpQuatFromBuffer(
  buf: Float32Array,
  offA: number,
  offB: number,
  t: number,
  out: THREE.Quaternion
): void {
  const ax = buf[offA];
  const ay = buf[offA + 1];
  const az = buf[offA + 2];
  const aw = buf[offA + 3];

  let bx = buf[offB];
  let by = buf[offB + 1];
  let bz = buf[offB + 2];
  let bw = buf[offB + 3];

  let dot = ax * bx + ay * by + az * bz + aw * bw;
  if (dot < 0) {
    dot = -dot;
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
  }

  let s0: number;
  let s1: number;
  if (dot > 0.9995) {
    s0 = 1 - t;
    s1 = t;
  } else {
    const theta = Math.acos(clamp(dot, -1, 1));
    const invSin = 1 / Math.sin(theta);
    s0 = Math.sin((1 - t) * theta) * invSin;
    s1 = Math.sin(t * theta) * invSin;
  }

  const rx = s0 * ax + s1 * bx;
  const ry = s0 * ay + s1 * by;
  const rz = s0 * az + s1 * bz;
  const rw = s0 * aw + s1 * bw;
  const lenSq = rx * rx + ry * ry + rz * rz + rw * rw;
  if (lenSq > 1e-8) {
    const invLen = 1 / Math.sqrt(lenSq);
    out.set(rx * invLen, ry * invLen, rz * invLen, rw * invLen);
  } else {
    out.set(0, 0, 0, 1);
  }
}

export class HumanoidAnimLibrary {
  readonly fps: number;
  readonly boneCount: number;
  readonly boneKeys: readonly string[];
  readonly boneIndexByKey: ReadonlyMap<string, number>;
  readonly upperBodyMask: Float32Array;
  readonly totalFrames: number;
  /** Decoded normalized unit quaternions [frame * boneCount * 4 + bone * 4 + xyzw] */
  readonly quats: Float32Array;
  /** Hips root-space meter offsets [frame * 3 + xyz] */
  readonly hips: Float32Array;
  readonly clips: ReadonlyMap<string, HumanoidAnimClip>;
  /** Precomputed character-space rest world rotations & inverses for voxel projection */
  readonly restWorldQ: readonly THREE.Quaternion[];
  readonly restWorldInvQ: readonly THREE.Quaternion[];

  constructor(meta: HumanoidAnimManifest, binBuf: ArrayBuffer) {
    this.fps = meta.fps || 24;
    this.boneCount = meta.boneCount;
    this.boneKeys = meta.boneKeys.map((k) => k.replace(/[^a-z0-9]/gi, '').toLowerCase());
    this.totalFrames = meta.totalFrames;

    const indexMap = new Map<string, number>();
    for (let i = 0; i < this.boneCount; i++) {
      indexMap.set(this.boneKeys[i], i);
    }
    this.boneIndexByKey = indexMap;

    // Build biomechanical upper-body mask with soft waist taper so walking hips blend cleanly
    const mask = new Float32Array(this.boneCount);
    for (let i = 0; i < this.boneCount; i++) {
      const raw = meta.upperBodyMask?.[i] ?? 0;
      if (raw <= 0) {
        mask[i] = 0;
      } else {
        const key = this.boneKeys[i];
        if (key === 'abdomen') mask[i] = 0.55;
        else if (key === 'torso') mask[i] = 0.85;
        else mask[i] = 1.0;
      }
    }
    this.upperBodyMask = mask;

    // Decode Int16 quantized quaternions ONCE into normalized Float32Array
    const quatCount = this.totalFrames * this.boneCount * 4;
    const rawQuats =
      meta.quatsByteOffset % 2 === 0
        ? new Int16Array(binBuf, meta.quatsByteOffset, quatCount)
        : new Int16Array(binBuf.slice(meta.quatsByteOffset, meta.quatsByteOffset + quatCount * 2));
    const decoded = new Float32Array(quatCount);
    const invScale = 1 / (meta.quatScale || 32767);
    for (let i = 0; i < quatCount; i += 4) {
      const x = rawQuats[i] * invScale;
      const y = rawQuats[i + 1] * invScale;
      const z = rawQuats[i + 2] * invScale;
      const w = rawQuats[i + 3] * invScale;
      const lenSq = x * x + y * y + z * z + w * w;
      if (Number.isFinite(lenSq) && lenSq > 1e-8) {
        const invLen = 1 / Math.sqrt(lenSq);
        decoded[i] = x * invLen;
        decoded[i + 1] = y * invLen;
        decoded[i + 2] = z * invLen;
        decoded[i + 3] = w * invLen;
      } else {
        decoded[i] = 0;
        decoded[i + 1] = 0;
        decoded[i + 2] = 0;
        decoded[i + 3] = 1;
      }
    }
    this.quats = decoded;

    // Decode hips translation track (Float32 [dx, dy, dz] in rig.root meters)
    const hipsCount = this.totalFrames * 3;
    const rawHips =
      meta.hipsByteOffset % 4 === 0
        ? new Float32Array(binBuf, meta.hipsByteOffset, hipsCount)
        : new Float32Array(binBuf.slice(meta.hipsByteOffset, meta.hipsByteOffset + hipsCount * 4));
    this.hips = rawHips;

    // Register clips
    const clipMap = new Map<string, HumanoidAnimClip>();
    for (const [id, c] of Object.entries(meta.clips)) {
      if (c.frameCount > 0 && c.frameOffset >= 0 && c.frameOffset + c.frameCount <= this.totalFrames) {
        clipMap.set(id, {
          id,
          frameOffset: c.frameOffset,
          frameCount: c.frameCount,
          duration: Math.max(0.01, c.duration),
          loop: Boolean(c.loop),
        });
      }
    }
    this.clips = clipMap;

    // Precompute rest world quaternions & inverses per bone for voxel projection
    const rw: THREE.Quaternion[] = [];
    const rwInv: THREE.Quaternion[] = [];
    for (let i = 0; i < this.boneCount; i++) {
      const tuple = AVATAR_REST_WORLD_QUATS[this.boneKeys[i]] ?? [0, 1, 0, 0];
      const q = new THREE.Quaternion(tuple[0], tuple[1], tuple[2], tuple[3]).normalize();
      rw.push(q);
      rwInv.push(q.clone().invert());
    }
    this.restWorldQ = rw;
    this.restWorldInvQ = rwInv;
  }

  hasClip(id: string): boolean {
    return this.clips.has(id);
  }

  getClip(id: string): HumanoidAnimClip | null {
    return this.clips.get(id) ?? null;
  }

  /**
   * Samples a clip at `timeSec` into pre-allocated `outQuats` and `outHips`.
   * Zero per-frame allocations.
   */
  sampleClip(
    clip: HumanoidAnimClip,
    timeSec: number,
    loopOverride: boolean,
    outQuats: THREE.Quaternion[],
    outHips: THREE.Vector3
  ): void {
    const fc = clip.frameCount;
    const dur = clip.duration;
    let f0 = 0;
    let f1 = 0;
    let alpha = 0;

    if (fc <= 1) {
      f0 = 0;
      f1 = 0;
      alpha = 0;
    } else if (loopOverride) {
      const u = ((timeSec % dur) + dur) % dur;
      // Seamless wrap when clip itself is authored as a loop; otherwise span [0..fc-1]
      const fFloat = clip.loop ? (u / dur) * fc : (u / dur) * (fc - 1);
      const fl = Math.floor(fFloat);
      f0 = ((fl % fc) + fc) % fc;
      f1 = clip.loop ? (f0 + 1) % fc : Math.min(fc - 1, f0 + 1);
      alpha = fFloat - fl;
    } else {
      const u = clamp(timeSec, 0, dur);
      const fFloat = (u / dur) * (fc - 1);
      f0 = Math.min(fc - 1, Math.floor(fFloat));
      f1 = Math.min(fc - 1, f0 + 1);
      alpha = fFloat - f0;
    }

    const gf0 = clip.frameOffset + f0;
    const gf1 = clip.frameOffset + f1;
    const stride = this.boneCount * 4;
    const baseA = gf0 * stride;
    const baseB = gf1 * stride;
    const qBuf = this.quats;

    if (alpha <= 0.0001 || gf0 === gf1) {
      for (let b = 0; b < this.boneCount; b++) {
        const off = baseA + b * 4;
        outQuats[b].set(qBuf[off], qBuf[off + 1], qBuf[off + 2], qBuf[off + 3]);
      }
      const hOff = gf0 * 3;
      outHips.set(this.hips[hOff], this.hips[hOff + 1], this.hips[hOff + 2]);
    } else {
      for (let b = 0; b < this.boneCount; b++) {
        const offA = baseA + b * 4;
        const offB = baseB + b * 4;
        slerpQuatFromBuffer(qBuf, offA, offB, alpha, outQuats[b]);
      }
      const hA = gf0 * 3;
      const hB = gf1 * 3;
      const hBuf = this.hips;
      outHips.set(
        hBuf[hA] + (hBuf[hB] - hBuf[hA]) * alpha,
        hBuf[hA + 1] + (hBuf[hB + 1] - hBuf[hA + 1]) * alpha,
        hBuf[hA + 2] + (hBuf[hB + 2] - hBuf[hA + 2]) * alpha
      );
    }
  }
}

let _cachedLibrary: HumanoidAnimLibrary | null = null;
let _loadPromise: Promise<HumanoidAnimLibrary | null> | null = null;

/** Synchronous accessor returning the loaded library or `null` while still loading. */
export function getHumanoidAnimLibrary(): HumanoidAnimLibrary | null {
  return _cachedLibrary;
}

/**
 * Lazy singleton loader for `${BASE_URL}models/human_anims.json` + `human_anims.bin`.
 * Gracefully returns `null` if unavailable so callers fall back to procedural animation.
 */
export function loadHumanoidAnimLibrary(): Promise<HumanoidAnimLibrary | null> {
  if (_cachedLibrary) return Promise.resolve(_cachedLibrary);
  if (_loadPromise) return _loadPromise;

  const rawBase = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL;
  const base = rawBase && rawBase.endsWith('/') ? rawBase : rawBase ? `${rawBase}/` : '/';
  const jsonUrl = `${base}models/human_anims.json`;
  const binUrl = `${base}models/human_anims.bin`;

  _loadPromise = Promise.all([
    fetch(jsonUrl).then((r) => {
      if (!r.ok) throw new Error(`human_anims.json HTTP ${r.status}`);
      return r.json() as Promise<HumanoidAnimManifest>;
    }),
    fetch(binUrl).then((r) => {
      if (!r.ok) throw new Error(`human_anims.bin HTTP ${r.status}`);
      return r.arrayBuffer();
    }),
  ])
    .then(([meta, buf]) => {
      if (
        !meta ||
        typeof meta.boneCount !== 'number' ||
        meta.boneCount <= 0 ||
        typeof meta.totalFrames !== 'number' ||
        meta.totalFrames <= 0 ||
        buf.byteLength < meta.hipsByteOffset + meta.hipsByteLength
      ) {
        throw new Error('Invalid human_anims manifest or buffer size');
      }
      _cachedLibrary = new HumanoidAnimLibrary(meta, buf);
      return _cachedLibrary;
    })
    .catch((err) => {
      console.warn('[HumanoidAnimLibrary] Failed to load shared animation pack, using procedural fallback:', err);
      return null;
    });

  return _loadPromise;
}

// Reusable scratch objects for zero-allocation HQ & Voxel pose application
const _tmpTargetQ = new THREE.Quaternion();
const _tmpCharQ = new THREE.Quaternion();
const _tmpChainQ = new THREE.Quaternion();
const _tmpAccumQ = new THREE.Quaternion();
const _tmpLimbQ = new THREE.Quaternion();
const _tmpEuler = new THREE.Euler(0, 0, 0, 'XYZ');
const _tmpVecA = new THREE.Vector3();
const _tmpVecB = new THREE.Vector3();
const _DOWN_Y = new THREE.Vector3(0, -1, 0);
const _LEFT_X = new THREE.Vector3(-1, 0, 0);
const _RIGHT_X = new THREE.Vector3(1, 0, 0);

function toCharSpaceDelta(
  lib: HumanoidAnimLibrary,
  boneIdx: number,
  localDeltaQ: THREE.Quaternion,
  out: THREE.Quaternion
): THREE.Quaternion {
  // delta_char = W_rest * localDeltaQ * W_rest^-1
  return out
    .copy(lib.restWorldQ[boneIdx])
    .multiply(localDeltaQ)
    .multiply(lib.restWorldInvQ[boneIdx]);
}

function dirToVoxelEuler(dir: THREE.Vector3, outEuler: THREE.Euler): void {
  const lenSq = dir.lengthSq();
  if (lenSq < 1e-6) {
    outEuler.set(0, 0, 0, 'XYZ');
    return;
  }
  dir.multiplyScalar(1 / Math.sqrt(lenSq));
  // Guard exact antipodal (+Y) direction so setFromUnitVectors stays continuous
  if (dir.y > 0.9992) {
    outEuler.set(Math.PI, 0, 0, 'XYZ');
    return;
  }
  _tmpLimbQ.setFromUnitVectors(_DOWN_Y, dir);
  outEuler.setFromQuaternion(_tmpLimbQ, 'XYZ');
}

type BaseActionKind = 'none' | 'emote' | 'roll' | 'hit_knockback' | 'get_up' | 'jump_start' | 'jump_land';
type UpperActionKind = 'none' | 'emote' | 'attack' | 'hit';

const MAX_BONES = 21;

/**
 * Per-character lightweight animation state machine & blender.
 * Manages full-body crossfades + upper-body masked overlays with zero per-frame allocations.
 */
export class HumanoidAnimPlayer {
  // Base layer (full-body)
  private baseClipId: string = 'idle';
  private baseTime = 0;
  private baseLoop = true;
  private baseSpeed = 1;
  private baseAction: BaseActionKind = 'none';

  // Previous base layer for smooth crossfade
  private prevBaseClipId: string | null = null;
  private prevBaseTime = 0;
  private prevBaseLoop = true;
  private prevBaseSpeed = 1;
  private baseFadeElapsed = 1;
  private baseFadeDuration = 0.18;

  // Upper-body masked overlay layer
  private upperClipId: string | null = null;
  private upperTime = 0;
  private upperLoop = false;
  private upperSpeed = 1;
  private upperWeight = 0;
  private upperTargetWeight = 0;
  private upperFadeInSec = 0.08;
  private upperFadeOutSec = 0.16;
  private upperKind: UpperActionKind = 'none';
  private upperMaxDuration = 0;

  // Previous upper-body clip for snappy combo-to-combo crossfade
  private prevUpperClipId: string | null = null;
  private prevUpperTime = 0;
  private prevUpperLoop = false;
  private prevUpperSpeed = 1;
  private upperCrossElapsed = 1;
  private upperCrossDuration = 0.08;

  // Emote, tactical stance & locomotion tracking
  private activeEmote: EmoteId | null = null;
  private wasGrounded = true;
  private poseValid = false;
  private readyBlend = 0;
  private fullBodyOverrideBlend = 0;
  private currentStance: TacticalStance = 'stand';
  private isSliding = false;
  private currentMoveSpeed = 0;
  private stanceAnimTime = 0;
  private tacticalPoseBlend = 0;
  private crouchBlend = 0;
  private slideBlend = 0;
  private proneBlend = 0;

  // Pre-allocated quaternion & hips buffers (zero per-frame GC!)
  private readonly baseQuats: THREE.Quaternion[] = [];
  private readonly prevBaseQuats: THREE.Quaternion[] = [];
  private readonly upperQuats: THREE.Quaternion[] = [];
  private readonly prevUpperQuats: THREE.Quaternion[] = [];
  private readonly finalQuats: THREE.Quaternion[] = [];
  private readonly baseHips = new THREE.Vector3();
  private readonly prevBaseHips = new THREE.Vector3();
  private readonly upperHips = new THREE.Vector3();
  private readonly finalHips = new THREE.Vector3();

  constructor() {
    for (let i = 0; i < MAX_BONES; i++) {
      this.baseQuats.push(new THREE.Quaternion());
      this.prevBaseQuats.push(new THREE.Quaternion());
      this.upperQuats.push(new THREE.Quaternion());
      this.prevUpperQuats.push(new THREE.Quaternion());
      this.finalQuats.push(new THREE.Quaternion());
    }
    // Kick off lazy load automatically on first character creation
    void loadHumanoidAnimLibrary();
  }

  isReady(): boolean {
    return _cachedLibrary !== null && this.poseValid;
  }

  /** Smooth 0..1 ramp after the binary animation pack finishes loading (avoids any 1-frame pop). */
  getReadyBlend(): number {
    return smoothstep01(this.readyBlend);
  }

  getActiveEmote(): EmoteId | null {
    return this.activeEmote;
  }

  getBaseClipId(): string {
    return this.baseClipId;
  }

  getStance(): TacticalStance {
    return this.currentStance;
  }

  isSlidingActive(): boolean {
    return this.isSliding;
  }

  getFinalHipsDeltaY(): number {
    return this.finalHips.y;
  }

  hasTacticalStance(): boolean {
    return this.isSliding || this.currentStance !== 'stand';
  }

  hasFullBodyOverride(): boolean {
    return (
      this.baseAction === 'emote' ||
      this.baseAction === 'roll' ||
      this.baseAction === 'hit_knockback' ||
      this.baseAction === 'get_up'
    );
  }

  hasUpperBodyOverride(): boolean {
    return this.upperClipId !== null && this.upperWeight > 0.01;
  }

  /** True when an emote, roll, hit reaction, tactical stance, or 3-hit attack clip is actively driving the character. */
  hasSpecialAction(): boolean {
    return (
      this.fullBodyOverrideBlend > 0.005 ||
      this.tacticalPoseBlend > 0.005 ||
      this.upperWeight > 0.005
    );
  }

  /** True when full-body emote (not combat) is active and hands can relax slightly. */
  isFullBodyEmoteActive(): boolean {
    return this.baseAction === 'emote' && this.activeEmote !== null;
  }

  private transitionBase(
    clipId: string,
    loop: boolean,
    speed: number,
    fadeDuration: number,
    action: BaseActionKind,
    forceRestart = false
  ): void {
    if (!forceRestart && this.baseClipId === clipId && this.baseAction === action) {
      this.baseSpeed = speed;
      this.baseLoop = loop;
      return;
    }
    this.prevBaseClipId = this.baseClipId;
    this.prevBaseTime = this.baseTime;
    this.prevBaseLoop = this.baseLoop;
    this.prevBaseSpeed = this.baseSpeed;
    this.baseFadeElapsed = 0;
    this.baseFadeDuration = Math.max(0.04, fadeDuration);

    this.baseClipId = clipId;
    this.baseTime = 0;
    this.baseLoop = loop;
    this.baseSpeed = speed;
    this.baseAction = action;
  }

  private startUpper(
    clipId: string,
    loop: boolean,
    speed: number,
    fadeInSec: number,
    fadeOutSec: number,
    kind: UpperActionKind,
    maxDuration = 0
  ): void {
    if (this.upperClipId && this.upperWeight > 0.05) {
      this.prevUpperClipId = this.upperClipId;
      this.prevUpperTime = this.upperTime;
      this.prevUpperLoop = this.upperLoop;
      this.prevUpperSpeed = this.upperSpeed;
      this.upperCrossElapsed = 0;
      this.upperCrossDuration = Math.min(0.09, Math.max(0.04, fadeInSec));
    } else {
      this.prevUpperClipId = null;
      this.upperCrossElapsed = 1;
    }

    this.upperClipId = clipId;
    this.upperTime = 0;
    this.upperLoop = loop;
    this.upperSpeed = speed;
    this.upperTargetWeight = 1;
    this.upperFadeInSec = Math.max(0.03, fadeInSec);
    this.upperFadeOutSec = Math.max(0.06, fadeOutSec);
    this.upperKind = kind;
    this.upperMaxDuration = maxDuration;
  }

  private stopUpper(fadeOutSec = 0.16): void {
    this.upperTargetWeight = 0;
    this.upperFadeOutSec = Math.max(0.05, fadeOutSec);
    if (this.upperKind === 'emote') {
      this.upperKind = 'none';
    }
  }

  /**
   * Plays an emote (`dance`, `fold_arms`, `phone`, `sit`, `yes`, `no`, `roll`, `zombie`)
   * or cancels any active emote when passed `null`.
   */
  playEmote(emote: EmoteId | null): void {
    if (emote === null) {
      this.cancelEmote();
      return;
    }
    if (emote === 'roll') {
      this.triggerRoll();
      return;
    }

    const spec = EMOTE_SPEC_MAP[emote];
    if (!spec) return;

    this.activeEmote = emote;

    if (spec.upperBodyOnly) {
      // If a full-body emote was running, release base layer cleanly back to locomotion
      if (this.baseAction === 'emote') {
        this.baseAction = 'none';
      }
      // `no` uses Idle_No_Loop in UAL; cap to 1 expressive cycle when non-looping
      const maxDur = emote === 'no' ? 2.2 : 0;
      const spd = emote === 'yes' || emote === 'no' ? 1.15 : 1.0;
      this.startUpper(
        emote,
        spec.loop,
        spd,
        0.14,
        0.18,
        'emote',
        maxDur
      );
    } else {
      // Cancel any upper-body emote when starting a full-body emote
      if (this.upperKind === 'emote') {
        this.stopUpper(0.14);
      }
      this.transitionBase(emote, spec.loop, 1.0, 0.20, 'emote', true);
    }
  }

  cancelEmote(): void {
    if (this.activeEmote === null && this.baseAction !== 'emote' && this.upperKind !== 'emote') {
      return;
    }
    this.activeEmote = null;
    if (this.baseAction === 'emote') {
      this.baseAction = 'none';
    }
    if (this.upperKind === 'emote') {
      this.stopUpper(0.16);
    }
  }

  /** Triggers a full-body acrobatic dodge roll (auto-returns to locomotion). */
  triggerRoll(): void {
    // Avoid restarting a roll that was just triggered on the same frame
    if (this.baseAction === 'roll' && this.baseTime < 0.08) return;
    this.activeEmote = null;
    if (this.upperKind === 'emote') {
      this.stopUpper(0.08);
    }
    this.transitionBase('roll', false, 1.85, 0.10, 'roll', true);
  }

  /**
   * Triggers a combat/impact hit reaction:
   *  - `heavy = false` (default): upper-body `hit_chest` flinch without freezing legs
   *  - `heavy = true`: full-body `hit_knockback` -> automatic `get_up` recovery
   */
  triggerHitReaction(heavy = false): void {
    if (heavy) {
      this.activeEmote = null;
      if (this.upperKind === 'emote') {
        this.stopUpper(0.08);
      }
      this.transitionBase('hit_knockback', false, 1.2, 0.08, 'hit_knockback', true);
    } else {
      // Cancel upper-body emote if flinching, preserve walking/running legs!
      if (this.upperKind === 'emote') {
        this.activeEmote = null;
      }
      this.startUpper('hit_chest', false, 1.05, 0.05, 0.14, 'hit');
    }
  }

  /**
   * Triggers a 3-hit melee or unarmed combo strike on the upper-body overlay layer
   * so players can slash/punch while walking, sprinting, or standing!
   */
  triggerAttack(weapon: number, comboStep: 0 | 1 | 2, swingDurationSec: number): void {
    // Attacking interrupts standing/seated full-body emotes cleanly
    if (this.activeEmote !== null) {
      this.cancelEmote();
    }

    let clipId: HumanoidClipId;
    if (weapon === 0) {
      clipId = comboStep === 0 ? 'punch_jab' : comboStep === 1 ? 'punch_cross' : 'melee_hook';
    } else {
      clipId = comboStep === 0 ? 'sword_a' : comboStep === 1 ? 'sword_b' : 'sword_c';
    }

    // Scale clip speed so the strike lands briskly within the gameplay swing window
    const lib = _cachedLibrary;
    const clip = lib?.getClip(clipId);
    let speed = 1.35;
    let maxDur = 0;
    if (clip && swingDurationSec > 0.05) {
      // `sword_c` has a long 2.0s flourish tail; play the decisive finisher arc cleanly (~0.95s)
      const effectiveDur = clipId === 'sword_c' ? Math.min(clip.duration, 1.05) : clip.duration;
      if (clipId === 'sword_c') maxDur = effectiveDur;
      const targetPlaySec = Math.max(0.32, swingDurationSec * (clipId === 'sword_c' ? 1.55 : 1.28));
      speed = clamp(effectiveDur / targetPlaySec, 1.05, 2.25);
    }

    this.startUpper(clipId, false, speed, 0.06, 0.14, 'attack', maxDur);
  }

  /**
   * Advances animation timers, crossfades, locomotion & tactical stance state transitions,
   * and caches the blended 21-bone pose for this frame. Zero allocations.
   */
  updateLocomotion(
    dt: number,
    moveSpeed: number,
    sprintBlend: number,
    grounded: boolean,
    vy: number,
    airBlend: number,
    landCompress: number,
    stance: TacticalStance = 'stand',
    sliding = false
  ): void {
    const safeDt = clamp(dt, 0, 0.05);
    const lib = _cachedLibrary;

    this.currentStance = stance;
    this.isSliding = sliding;
    this.currentMoveSpeed = moveSpeed;
    this.stanceAnimTime += safeDt;

    const inTacticalStance = sliding || stance !== 'stand';

    // 1. Auto-cancel incompatible emotes when player enters crouch/prone/slide, moves, or leaves ground
    if (this.activeEmote !== null) {
      const spec = EMOTE_SPEC_MAP[this.activeEmote];
      if (!grounded && !spec.upperBodyOnly) {
        this.cancelEmote();
      } else if (inTacticalStance && !spec.upperBodyOnly) {
        this.cancelEmote();
      } else if (spec.cancelOnMove && moveSpeed > 0.45) {
        this.cancelEmote();
      }
    }

    // 2. Detect takeoff / touchdown for jump_start / jump_land
    const justTookOff = this.wasGrounded && !grounded && vy > 2.0;
    const justLanded = !this.wasGrounded && grounded && landCompress > 0.14;
    this.wasGrounded = grounded;

    if (this.baseAction === 'jump_land' && (sliding || stance === 'prone')) {
      this.baseAction = 'none';
    }

    if (justTookOff && this.baseAction !== 'roll' && this.baseAction !== 'hit_knockback') {
      if (this.baseAction === 'emote') this.cancelEmote();
      this.transitionBase('jump_start', false, 1.25, 0.08, 'jump_start', true);
    } else if (
      justLanded &&
      !inTacticalStance &&
      moveSpeed < 2.4 &&
      this.baseAction !== 'roll' &&
      this.baseAction !== 'hit_knockback' &&
      this.baseAction !== 'get_up' &&
      this.baseAction !== 'emote'
    ) {
      this.transitionBase('jump_land', false, 1.35, 0.08, 'jump_land', true);
    }

    // 3. Advance base layer & handle one-shot completion
    this.baseTime += safeDt * this.baseSpeed;
    if (this.prevBaseClipId !== null) {
      this.prevBaseTime += safeDt * this.prevBaseSpeed;
      this.baseFadeElapsed += safeDt;
      if (this.baseFadeElapsed >= this.baseFadeDuration) {
        this.prevBaseClipId = null;
        this.baseFadeElapsed = this.baseFadeDuration;
      }
    }

    const curBaseClip = lib?.getClip(this.baseClipId) ?? null;
    if (!this.baseLoop && curBaseClip) {
      if (this.baseAction === 'jump_start' && (vy < 0.8 || this.baseTime >= 0.45 || grounded)) {
        if (!grounded || airBlend > 0.35) {
          this.transitionBase('jump_loop', true, 1.0, 0.14, 'none', false);
        } else {
          this.baseAction = 'none';
        }
      } else if (this.baseAction === 'jump_land' && (moveSpeed > 0.65 || this.baseTime >= 0.48)) {
        this.baseAction = 'none';
      } else {
        const endMargin = this.baseAction === 'roll' ? 0.14 : 0.06;
        if (this.baseTime >= Math.max(0.05, curBaseClip.duration - endMargin)) {
          if (this.baseAction === 'hit_knockback') {
            this.transitionBase('get_up', false, 1.35, 0.12, 'get_up', true);
          } else if (this.baseAction === 'jump_start' && (!grounded || airBlend > 0.35)) {
            this.transitionBase('jump_loop', true, 1.0, 0.14, 'none', false);
          } else {
            this.baseAction = 'none';
          }
        }
      }
    }

    // 4. Select base locomotion / tactical stance clip when no blocking full-body action/emote is active
    if (this.baseAction === 'emote' && this.activeEmote === 'zombie') {
      // Zombie walk adapts cadence smoothly to movement speed
      this.baseSpeed = moveSpeed > 0.3 ? clamp(moveSpeed / 2.6, 0.85, 1.6) : 0.45;
    } else if (this.baseAction === 'none') {
      let targetClip: HumanoidClipId = 'idle';
      let targetSpeed = 1.0;
      let fadeSec = 0.18;

      if (!grounded || airBlend > 0.42) {
        targetClip = 'jump_loop';
        targetSpeed = 1.0;
        fadeSec = 0.14;
      } else if (sliding) {
        targetClip = !lib || lib.hasClip('slide') ? 'slide' : 'crouch_walk';
        targetSpeed = 1.0;
        fadeSec = 0.12;
      } else if (stance === 'prone') {
        if (moveSpeed > 0.18) {
          targetClip = !lib || lib.hasClip('prone_crawl') ? 'prone_crawl' : 'crouch_walk';
          targetSpeed = clamp(moveSpeed / 1.5, 0.55, 1.8);
        } else {
          targetClip = !lib || lib.hasClip('prone_idle') ? 'prone_idle' : 'crouch_idle';
          targetSpeed = 1.0;
        }
        fadeSec = 0.22;
      } else if (stance === 'crouch') {
        if (moveSpeed > 0.25) {
          targetClip = 'crouch_walk';
          targetSpeed = clamp(moveSpeed / 2.5, 0.62, 1.6);
        } else {
          targetClip = 'crouch_idle';
          targetSpeed = 1.0;
        }
        fadeSec = 0.16;
      } else if (moveSpeed < 0.28) {
        targetClip = 'idle';
        targetSpeed = 1.0;
        fadeSec = 0.20;
      } else if (moveSpeed < 3.6) {
        targetClip = 'walk';
        targetSpeed = clamp(0.76 + moveSpeed * 0.16, 0.78, 1.38);
        fadeSec = 0.16;
      } else if (moveSpeed < 6.4 && sprintBlend < 0.45) {
        targetClip = 'jog';
        targetSpeed = clamp(0.86 + (moveSpeed - 3.0) * 0.10, 0.86, 1.35);
        fadeSec = 0.16;
      } else {
        targetClip = 'sprint';
        targetSpeed = clamp(0.92 + Math.max(0, moveSpeed - 6.0) * 0.06, 0.92, 1.42);
        fadeSec = 0.15;
      }

      this.transitionBase(targetClip, true, targetSpeed, fadeSec, 'none', false);
    }

    // 5. Advance upper-body overlay layer
    if (this.upperClipId !== null) {
      this.upperTime += safeDt * this.upperSpeed;
      if (this.prevUpperClipId !== null) {
        this.prevUpperTime += safeDt * this.prevUpperSpeed;
        this.upperCrossElapsed += safeDt;
        if (this.upperCrossElapsed >= this.upperCrossDuration) {
          this.prevUpperClipId = null;
          this.upperCrossElapsed = this.upperCrossDuration;
        }
      }

      const curUpperClip = lib?.getClip(this.upperClipId) ?? null;
      if (!this.upperLoop && curUpperClip) {
        const playEnd =
          this.upperMaxDuration > 0
            ? Math.min(curUpperClip.duration, this.upperMaxDuration)
            : curUpperClip.duration;
        const fadeLead = Math.min(playEnd * 0.28, this.upperFadeOutSec);
        if (this.upperTime >= Math.max(0.05, playEnd - fadeLead)) {
          if (this.upperKind === 'emote' && this.activeEmote === this.upperClipId) {
            this.activeEmote = null;
          }
          this.upperTargetWeight = 0;
        }
      }

      // Smooth weight ramp in/out
      if (this.upperTargetWeight > this.upperWeight) {
        this.upperWeight = Math.min(1, this.upperWeight + safeDt / this.upperFadeInSec);
      } else if (this.upperTargetWeight < this.upperWeight) {
        this.upperWeight = Math.max(0, this.upperWeight - safeDt / this.upperFadeOutSec);
        if (this.upperWeight <= 0.001) {
          this.upperWeight = 0;
          this.upperClipId = null;
          this.prevUpperClipId = null;
          this.upperKind = 'none';
        }
      }
    }

    // 6. Smooth full-body override & tactical stance blends (for Pixel/Custom voxel rig crossfade)
    const targetFullBody = this.hasFullBodyOverride() ? 1 : 0;
    if (targetFullBody > this.fullBodyOverrideBlend) {
      this.fullBodyOverrideBlend = Math.min(1, this.fullBodyOverrideBlend + safeDt / 0.16);
    } else if (targetFullBody < this.fullBodyOverrideBlend) {
      this.fullBodyOverrideBlend = Math.max(0, this.fullBodyOverrideBlend - safeDt / 0.18);
    }

    const targetTactical = inTacticalStance && grounded && !this.hasFullBodyOverride() ? 1 : 0;
    if (targetTactical > this.tacticalPoseBlend) {
      this.tacticalPoseBlend = Math.min(1, this.tacticalPoseBlend + safeDt / 0.14);
    } else if (targetTactical < this.tacticalPoseBlend) {
      this.tacticalPoseBlend = Math.max(0, this.tacticalPoseBlend - safeDt / 0.16);
    }

    const targetSlide = sliding && grounded ? 1 : 0;
    const targetProne = !sliding && stance === 'prone' && grounded ? 1 : 0;
    const targetCrouch = !sliding && stance === 'crouch' && grounded ? 1 : 0;
    const slideRate = 1 - Math.exp(-14.0 * safeDt);
    const stanceRate = 1 - Math.exp(-9.5 * safeDt);
    this.slideBlend += (targetSlide - this.slideBlend) * slideRate;
    this.proneBlend += (targetProne - this.proneBlend) * stanceRate;
    this.crouchBlend += (targetCrouch - this.crouchBlend) * stanceRate;

    // 7. Evaluate & cache final blended pose (21 quaternions + hips delta)
    if (!lib) {
      this.poseValid = false;
      this.readyBlend = 0;
      return;
    }

    const baseClip = lib.getClip(this.baseClipId) ?? lib.getClip('idle');
    if (!baseClip) {
      this.poseValid = false;
      return;
    }
    this.readyBlend = Math.min(1, this.readyBlend + safeDt / 0.18);

    lib.sampleClip(baseClip, this.baseTime, this.baseLoop, this.baseQuats, this.baseHips);

    const boneCount = Math.min(MAX_BONES, lib.boneCount);
    if (this.prevBaseClipId !== null) {
      const prevClip = lib.getClip(this.prevBaseClipId);
      if (prevClip && this.baseFadeElapsed < this.baseFadeDuration) {
        lib.sampleClip(prevClip, this.prevBaseTime, this.prevBaseLoop, this.prevBaseQuats, this.prevBaseHips);
        const t = smoothstep01(this.baseFadeElapsed / this.baseFadeDuration);
        for (let b = 0; b < boneCount; b++) {
          this.finalQuats[b].copy(this.prevBaseQuats[b]).slerp(this.baseQuats[b], t);
        }
        this.finalHips.copy(this.prevBaseHips).lerp(this.baseHips, t);
      } else {
        for (let b = 0; b < boneCount; b++) {
          this.finalQuats[b].copy(this.baseQuats[b]);
        }
        this.finalHips.copy(this.baseHips);
      }
    } else {
      for (let b = 0; b < boneCount; b++) {
        this.finalQuats[b].copy(this.baseQuats[b]);
      }
      this.finalHips.copy(this.baseHips);
    }

    // Blend upper-body masked overlay layer on top of base layer
    // During prone or slide, attenuate spine/neck/head mask so strikes/flinches never break low-profile posture!
    if (this.upperClipId !== null && this.upperWeight > 0.001) {
      const upClip = lib.getClip(this.upperClipId);
      if (upClip) {
        lib.sampleClip(upClip, this.upperTime, this.upperLoop, this.upperQuats, this.upperHips);

        if (this.prevUpperClipId !== null && this.upperCrossElapsed < this.upperCrossDuration) {
          const prevUp = lib.getClip(this.prevUpperClipId);
          if (prevUp) {
            lib.sampleClip(prevUp, this.prevUpperTime, this.prevUpperLoop, this.prevUpperQuats, this.upperHips);
            const ut = smoothstep01(this.upperCrossElapsed / this.upperCrossDuration);
            for (let b = 0; b < boneCount; b++) {
              if (lib.upperBodyMask[b] > 0) {
                this.upperQuats[b].copy(this.prevUpperQuats[b]).slerp(this.upperQuats[b], ut);
              }
            }
          }
        }

        const lowPosture = Math.max(this.proneBlend, this.slideBlend);
        const wMaster = smoothstep01(this.upperWeight);
        for (let b = 0; b < boneCount; b++) {
          let maskW = lib.upperBodyMask[b];
          if (maskW > 0) {
            if (lowPosture > 0.01) {
              const key = lib.boneKeys[b];
              let stanceAtten = 1.0;
              if (key === 'abdomen') stanceAtten = 0.16;
              else if (key === 'torso') stanceAtten = 0.22;
              else if (key === 'chest') stanceAtten = 0.34;
              else if (key === 'neck' || key === 'head') stanceAtten = 0.22;
              else stanceAtten = this.slideBlend > this.proneBlend ? 0.65 : 0.78;
              maskW *= 1 - lowPosture * (1 - stanceAtten);
            }
            this.finalQuats[b].slerp(this.upperQuats[b], wMaster * maskW);
          }
        }
      }
    }

    this.poseValid = true;
  }

  /**
   * Applies the sampled & blended 21-bone pose directly onto any HQ GLB `HqHumanRig`
   * (`avatar_0..11.glb` & `character_human.glb`) on top of `rig.restQuats` + smooth `hipsDelta`.
   * Returns `false` if the shared binary pack has not finished loading yet.
   */
  samplePoseToHqRig(rig: HqHumanRig, blendWeight = 1): boolean {
    const lib = _cachedLibrary;
    if (!lib || !this.poseValid || blendWeight <= 0.0001) return false;

    const w = clamp(blendWeight, 0, 1);
    const boneCount = Math.min(MAX_BONES, lib.boneCount);
    for (let b = 0; b < boneCount; b++) {
      const key = lib.boneKeys[b];
      const bone = rig.bones[key];
      const restQ = rig.restQuats[key];
      if (!bone || !restQ) continue;
      _tmpTargetQ.copy(restQ).multiply(this.finalQuats[b]);
      if (w >= 0.999) {
        bone.quaternion.copy(_tmpTargetQ);
      } else {
        bone.quaternion.slerp(_tmpTargetQ, w);
      }
    }

    // Keep Hips bone at rest position (it inherits ~95x armature scale) and apply meter-scale offset on rig.model
    const hips = rig.bones['hips'];
    if (hips) {
      hips.position.y = rig.restHipsY;
    }

    // Clamp hips translation defensively so root motion never drifts away from the physics capsule
    // (lower Y allows full prone/slide ground drop down to -0.98m without floating)
    const dx = clamp(this.finalHips.x, -0.65, 0.65);
    const dy = clamp(this.finalHips.y, -0.98, 0.65);
    const dz = clamp(this.finalHips.z, -0.65, 0.65);

    if (w >= 0.999) {
      rig.model.position.set(dx, dy, dz);
    } else {
      rig.model.position.x += (dx - rig.model.position.x) * w;
      rig.model.position.y += (dy - rig.model.position.y) * w;
      rig.model.position.z += (dz - rig.model.position.z) * w;
    }
    rig.model.rotation.set(0, Math.PI, 0);
    rig.model.scale.set(1, 1, 1);
    return true;
  }

  /**
   * Projects the current blended 21-bone pose into clean character-space Euler angles
   * for Pixel & Custom voxel avatars (`bodyPivot`, `upperMesh`, `leftArmPivot`,
   * `rightArmPivot`, `leftLegPivot`, `rightLegPivot`, `hipsY`), with foot-origin-compensated
   * tactical crouch, sprint-slide, and prone/belly-crawl poses.
   * Zero per-frame allocations.
   */
  samplePoseToVoxelRig(out: VoxelRigPose): boolean {
    const lib = _cachedLibrary;
    const hasLibPose = Boolean(lib && this.poseValid);
    const tacticalW = smoothstep01(this.tacticalPoseBlend);
    if (!hasLibPose && tacticalW <= 0.005) return false;

    if (hasLibPose && lib) {
      const idx = lib.boneIndexByKey;
      const iHips = idx.get('hips');
      const iAbd = idx.get('abdomen');
      const iTorso = idx.get('torso');
      const iChest = idx.get('chest');
      const iNeck = idx.get('neck');
      const iHead = idx.get('head');
      const iShL = idx.get('shoulderl');
      const iUAL = idx.get('upperarml');
      const iLAL = idx.get('lowerarml');
      const iShR = idx.get('shoulderr');
      const iUAR = idx.get('upperarmr');
      const iLAR = idx.get('lowerarmr');
      const iULL = idx.get('upperlegl');
      const iLLL = idx.get('lowerlegl');
      const iULR = idx.get('upperlegr');
      const iLLR = idx.get('lowerlegr');

      // 1. Body (Hips + Abdomen + Torso) in character space
      _tmpAccumQ.set(0, 0, 0, 1);
      if (iHips !== undefined) {
        toCharSpaceDelta(lib, iHips, this.finalQuats[iHips], _tmpCharQ);
        _tmpAccumQ.multiply(_tmpCharQ);
      }
      if (iAbd !== undefined) {
        toCharSpaceDelta(lib, iAbd, this.finalQuats[iAbd], _tmpCharQ);
        _tmpAccumQ.multiply(_tmpCharQ);
      }
      if (iTorso !== undefined) {
        toCharSpaceDelta(lib, iTorso, this.finalQuats[iTorso], _tmpCharQ);
        _tmpAccumQ.multiply(_tmpCharQ);
      }
      _tmpEuler.setFromQuaternion(_tmpAccumQ, 'XYZ');
      out.bodyX = _tmpEuler.x;
      out.bodyY = _tmpEuler.y;
      out.bodyZ = _tmpEuler.z;

      // 2. Upper torso / Head (Chest + Neck + Head)
      _tmpAccumQ.set(0, 0, 0, 1);
      if (iChest !== undefined) {
        toCharSpaceDelta(lib, iChest, this.finalQuats[iChest], _tmpCharQ);
        _tmpAccumQ.multiply(_tmpCharQ);
      }
      if (iNeck !== undefined) {
        toCharSpaceDelta(lib, iNeck, this.finalQuats[iNeck], _tmpCharQ);
        _tmpAccumQ.multiply(_tmpCharQ);
      }
      if (iHead !== undefined) {
        toCharSpaceDelta(lib, iHead, this.finalQuats[iHead], _tmpCharQ);
        _tmpAccumQ.multiply(_tmpCharQ);
      }
      _tmpEuler.setFromQuaternion(_tmpAccumQ, 'XYZ');
      out.headX = _tmpEuler.x;
      out.headY = _tmpEuler.y;
      out.headZ = _tmpEuler.z;

      // 3. Left Arm: rotate rest left-arm axis (-X) by Shoulder.L * UpperArm.L (and elbow blend LowerArm.L)
      _tmpChainQ.set(0, 0, 0, 1);
      if (iShL !== undefined) {
        toCharSpaceDelta(lib, iShL, this.finalQuats[iShL], _tmpCharQ);
        _tmpChainQ.multiply(_tmpCharQ);
      }
      if (iUAL !== undefined) {
        toCharSpaceDelta(lib, iUAL, this.finalQuats[iUAL], _tmpCharQ);
        _tmpChainQ.multiply(_tmpCharQ);
      }
      _tmpVecA.copy(_LEFT_X).applyQuaternion(_tmpChainQ);
      if (iLAL !== undefined) {
        toCharSpaceDelta(lib, iLAL, this.finalQuats[iLAL], _tmpCharQ);
        _tmpChainQ.multiply(_tmpCharQ);
        _tmpVecB.copy(_LEFT_X).applyQuaternion(_tmpChainQ);
        _tmpVecA.multiplyScalar(0.55).addScaledVector(_tmpVecB, 0.45);
      }
      dirToVoxelEuler(_tmpVecA, _tmpEuler);
      out.armLX = _tmpEuler.x;
      out.armLY = _tmpEuler.y;
      out.armLZ = _tmpEuler.z;

      // 4. Right Arm: rotate rest right-arm axis (+X) by Shoulder.R * UpperArm.R (and elbow blend LowerArm.R)
      _tmpChainQ.set(0, 0, 0, 1);
      if (iShR !== undefined) {
        toCharSpaceDelta(lib, iShR, this.finalQuats[iShR], _tmpCharQ);
        _tmpChainQ.multiply(_tmpCharQ);
      }
      if (iUAR !== undefined) {
        toCharSpaceDelta(lib, iUAR, this.finalQuats[iUAR], _tmpCharQ);
        _tmpChainQ.multiply(_tmpCharQ);
      }
      _tmpVecA.copy(_RIGHT_X).applyQuaternion(_tmpChainQ);
      if (iLAR !== undefined) {
        toCharSpaceDelta(lib, iLAR, this.finalQuats[iLAR], _tmpCharQ);
        _tmpChainQ.multiply(_tmpCharQ);
        _tmpVecB.copy(_RIGHT_X).applyQuaternion(_tmpChainQ);
        _tmpVecA.multiplyScalar(0.55).addScaledVector(_tmpVecB, 0.45);
      }
      dirToVoxelEuler(_tmpVecA, _tmpEuler);
      out.armRX = _tmpEuler.x;
      out.armRY = _tmpEuler.y;
      out.armRZ = _tmpEuler.z;

      // 5. Left Leg: rotate rest leg axis (-Y) by UpperLeg.L (and gentle knee blend LowerLeg.L)
      _tmpChainQ.set(0, 0, 0, 1);
      if (iULL !== undefined) {
        toCharSpaceDelta(lib, iULL, this.finalQuats[iULL], _tmpCharQ);
        _tmpChainQ.multiply(_tmpCharQ);
      }
      _tmpVecA.copy(_DOWN_Y).applyQuaternion(_tmpChainQ);
      if (iLLL !== undefined) {
        toCharSpaceDelta(lib, iLLL, this.finalQuats[iLLL], _tmpCharQ);
        _tmpChainQ.multiply(_tmpCharQ);
        _tmpVecB.copy(_DOWN_Y).applyQuaternion(_tmpChainQ);
        _tmpVecA.multiplyScalar(0.72).addScaledVector(_tmpVecB, 0.28);
      }
      dirToVoxelEuler(_tmpVecA, _tmpEuler);
      out.legLX = _tmpEuler.x;
      out.legLY = _tmpEuler.y;
      out.legLZ = _tmpEuler.z;

      // 6. Right Leg: rotate rest leg axis (-Y) by UpperLeg.R (and gentle knee blend LowerLeg.R)
      _tmpChainQ.set(0, 0, 0, 1);
      if (iULR !== undefined) {
        toCharSpaceDelta(lib, iULR, this.finalQuats[iULR], _tmpCharQ);
        _tmpChainQ.multiply(_tmpCharQ);
      }
      _tmpVecA.copy(_DOWN_Y).applyQuaternion(_tmpChainQ);
      if (iLLR !== undefined) {
        toCharSpaceDelta(lib, iLLR, this.finalQuats[iLLR], _tmpCharQ);
        _tmpChainQ.multiply(_tmpCharQ);
        _tmpVecB.copy(_DOWN_Y).applyQuaternion(_tmpChainQ);
        _tmpVecA.multiplyScalar(0.72).addScaledVector(_tmpVecB, 0.28);
      }
      dirToVoxelEuler(_tmpVecA, _tmpEuler);
      out.legRX = _tmpEuler.x;
      out.legRY = _tmpEuler.y;
      out.legRZ = _tmpEuler.z;

      // 7. Hips offset
      out.hipsX = clamp(this.finalHips.x, -0.55, 0.55);
      out.hipsY = clamp(this.finalHips.y, -0.68, 0.55);
      out.hipsZ = clamp(this.finalHips.z, -0.55, 0.55);
    } else {
      out.bodyX = 0;
      out.bodyY = 0;
      out.bodyZ = 0;
      out.headX = 0;
      out.headY = 0;
      out.headZ = 0;
      out.armLX = 0;
      out.armLY = 0;
      out.armLZ = 0;
      out.armRX = 0;
      out.armRY = 0;
      out.armRZ = 0;
      out.legLX = 0;
      out.legLY = 0;
      out.legLZ = 0;
      out.legRX = 0;
      out.legRY = 0;
      out.legRZ = 0;
      out.hipsX = 0;
      out.hipsY = 0;
      out.hipsZ = 0;
    }

    // 8. Foot-origin-compensated PUBG tactical stances for Pixel & Custom Voxel rigs:
    //    Crouch (lowered pelvis + bent knees), Slide (reclined low baseball slide),
    //    and Prone / Prone Crawl (horizontal face-down with lifted head + contralateral arm/leg crawl).
    const fullW = smoothstep01(this.fullBodyOverrideBlend);
    const upperW = smoothstep01(this.upperWeight);
    const stanceSum = this.crouchBlend + this.slideBlend + this.proneBlend;

    if (tacticalW > 0.005 && stanceSum > 0.001 && fullW < 0.995) {
      const invSum = 1 / stanceSum;
      const cW = this.crouchBlend * invSum;
      const sW = this.slideBlend * invSum;
      const pW = this.proneBlend * invSum;

      // Crouch & Crouch-Walk
      const crouchMove = clamp(this.currentMoveSpeed / 2.5, 0, 1.25);
      const cCycle = Math.sin(this.baseTime * 5.2) * crouchMove;
      const cBodyX = -0.26 - crouchMove * 0.08;
      const cBodyY = cCycle * 0.09;
      const cBodyZ = Math.cos(this.baseTime * 5.2) * 0.03 * crouchMove;
      const cHeadX = 0.22 + crouchMove * 0.06;
      const cHipsY = -0.24 - Math.abs(cCycle) * 0.035;
      const cHipsZ = 0.06;
      const cLegLX = 0.54 + cCycle * 0.36;
      const cLegRX = 0.40 - cCycle * 0.36;
      const cLegLZ = -0.10;
      const cLegRZ = 0.10;
      const cArmLX = 0.24 - cCycle * 0.32;
      const cArmRX = 0.44 + cCycle * 0.28;
      const cArmLZ = -0.16;
      const cArmRZ = 0.14;

      // Tactical Sprint-Slide (reclined low slide with extended lead leg & tucked trail leg)
      const sBodyX = 0.72;
      const sBodyY = -0.18;
      const sBodyZ = 0.10;
      const sHeadX = -0.48;
      const sHeadY = 0.16;
      const sHipsY = -0.34;
      const sHipsZ = -0.24;
      const sLegLX = 0.88;
      const sLegRX = 0.34;
      const sLegLZ = -0.08;
      const sLegRZ = 0.28;
      const sArmLX = -0.42;
      const sArmRX = 0.68;
      const sArmLZ = -0.54;
      const sArmRZ = 0.22;

      // Prone Idle & Prone Crawl (face-down horizontal along -Z, chin lifted forward, alternating crawl)
      const crawlAmp = this.currentMoveSpeed > 0.18 ? clamp(this.currentMoveSpeed / 1.5, 0.38, 1.15) : 0;
      const crawlPhase = (this.baseTime / 1.25) * Math.PI * 2;
      const sC = Math.sin(crawlPhase) * crawlAmp;
      const cC = Math.cos(crawlPhase) * crawlAmp;
      const proneBreath = Math.sin(this.stanceAnimTime * 2.1) * 0.014 * (1 - clamp(crawlAmp, 0, 1));
      const pBodyX = -1.42;
      const pBodyY = sC * 0.12;
      const pBodyZ = cC * 0.11;
      const pHeadX = 0.78 + proneBreath * 1.4;
      const pHeadY = -sC * 0.10;
      const pHipsY = 0.16 + proneBreath;
      const pHipsZ = 0.62;
      const pLegLX = -0.06 - sC * 0.22;
      const pLegRX = -0.06 + sC * 0.22;
      const pLegLZ = -0.16 - Math.max(0, -sC) * 0.28;
      const pLegRZ = 0.16 + Math.max(0, sC) * 0.28;
      const pArmLX = 2.62 + sC * 0.42;
      const pArmLY = 0.18;
      const pArmLZ = -0.34 - Math.max(0, sC) * 0.22;
      const pArmRX = 2.62 - sC * 0.42;
      const pArmRY = -0.18;
      const pArmRZ = 0.34 + Math.max(0, -sC) * 0.22;

      // Normalized blend across active tactical stance(s)
      const tBodyX = cBodyX * cW + sBodyX * sW + pBodyX * pW;
      const tBodyY = cBodyY * cW + sBodyY * sW + pBodyY * pW;
      const tBodyZ = cBodyZ * cW + sBodyZ * sW + pBodyZ * pW;
      const tHeadX = cHeadX * cW + sHeadX * sW + pHeadX * pW;
      const tHeadY = sHeadY * sW + pHeadY * pW;
      const tHipsY = cHipsY * cW + sHipsY * sW + pHipsY * pW;
      const tHipsZ = cHipsZ * cW + sHipsZ * sW + pHipsZ * pW;
      const tLegLX = cLegLX * cW + sLegLX * sW + pLegLX * pW;
      const tLegRX = cLegRX * cW + sLegRX * sW + pLegRX * pW;
      const tLegLZ = cLegLZ * cW + sLegLZ * sW + pLegLZ * pW;
      const tLegRZ = cLegRZ * cW + sLegRZ * sW + pLegRZ * pW;
      const tArmLX = cArmLX * cW + sArmLX * sW + pArmLX * pW;
      const tArmLY = pArmLY * pW;
      const tArmLZ = cArmLZ * cW + sArmLZ * sW + pArmLZ * pW;
      const tArmRX = cArmRX * cW + sArmRX * sW + pArmRX * pW;
      const tArmRY = pArmRY * pW;
      const tArmRZ = cArmRZ * cW + sArmRZ * sW + pArmRZ * pW;

      // Full-body overrides (roll / knockback) smoothly supersede tactical pose
      const mix = 1 - fullW;
      const invMix = 1 - mix;
      out.hipsX = out.hipsX * invMix;
      out.hipsY = out.hipsY * invMix + tHipsY * mix;
      out.hipsZ = out.hipsZ * invMix + tHipsZ * mix;
      out.bodyX = out.bodyX * invMix + tBodyX * mix;
      out.bodyY = out.bodyY * invMix + tBodyY * mix;
      out.bodyZ = out.bodyZ * invMix + tBodyZ * mix;
      out.legLX = out.legLX * invMix + tLegLX * mix;
      out.legLY = out.legLY * invMix;
      out.legLZ = out.legLZ * invMix + tLegLZ * mix;
      out.legRX = out.legRX * invMix + tLegRX * mix;
      out.legRY = out.legRY * invMix;
      out.legRZ = out.legRZ * invMix + tLegRZ * mix;

      // Preserve upper-body overlays (3-hit melee combo / hit flinch / upper emotes) cleanly over crouch,
      // and subtly over prone/slide without breaking the low-profile silhouette!
      const upperKeep = hasLibPose ? upperW * (1 - 0.55 * Math.max(sW, pW)) : 0;
      const armMix = mix * (1 - upperKeep);
      const invArmMix = 1 - armMix;
      const headKeep = hasLibPose ? upperW * (1 - 0.72 * Math.max(sW, pW)) : 0;
      const headMix = mix * (1 - headKeep);
      const invHeadMix = 1 - headMix;

      out.headX = out.headX * invHeadMix + tHeadX * headMix;
      out.headY = out.headY * invHeadMix + tHeadY * headMix;
      out.headZ = out.headZ * invHeadMix;
      out.armLX = out.armLX * invArmMix + tArmLX * armMix;
      out.armLY = out.armLY * invArmMix + tArmLY * armMix;
      out.armLZ = out.armLZ * invArmMix + tArmLZ * armMix;
      out.armRX = out.armRX * invArmMix + tArmRX * armMix;
      out.armRY = out.armRY * invArmMix + tArmRY * armMix;
      out.armRZ = out.armRZ * invArmMix + tArmRZ * armMix;
    }

    const lowerW = Math.max(fullW, tacticalW);
    out.lowerBodyWeight = lowerW;
    out.upperBodyWeight = Math.max(lowerW, hasLibPose ? upperW : 0);
    return true;
  }
}
