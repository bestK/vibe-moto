import { signedTrackDelta, wrapTrackS } from '../game/RoadMath';

export interface TimedSnapshot {
  /** Sender's sample time mapped onto the receiver's monotonic clock (ms). */
  sampleMs: number;
  /** Receiver's monotonic arrival timestamp (ms). */
  arrivalMs: number;
}

export interface HermiteEvalResult {
  pos: number;
  vel: number;
}

export interface SnapshotQueryResult<T extends TimedSnapshot> {
  /** 'interp' when renderMs lies between [prev, next]; 'extrap' when ahead of newest; 'hold' when before oldest. */
  mode: 'interp' | 'extrap' | 'hold';
  prev: T;
  next: T;
  /** Normalized [0, 1] interpolation factor when mode === 'interp'. */
  u: number;
  /** Interval between prev and next in seconds when mode === 'interp'. */
  dtSec: number;
  /** Seconds ahead of next.sampleMs when mode === 'extrap'. */
  extrapSec: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Signed difference `(a - b)` for 32-bit unsigned millisecond timestamps (handles 49.7-day wrap).
 */
export function signedUint32Delta(a: number, b: number): number {
  return ((a >>> 0) - (b >>> 0)) | 0;
}

/**
 * Per-peer monotonic clock mapper & adaptive jitter buffer estimator.
 *
 * Maps sender monotonic timestamps onto the local monotonic clock using an
 * asymmetric lower-envelope tracker (fast-down, slow-up), isolating true
 * inter-sample spacing from TCP/WS coalescing bursts and network jitter.
 */
export class PeerClockEstimator {
  private initialized = false;
  private lastSenderUnwrappedMs = 0;
  private lastSenderRaw32 = 0;
  private hasRaw32 = false;
  private baseOffsetMs = 0;
  private lastSampleMs = 0;
  private lastArrivalMs = 0;

  private avgIntervalMs: number;
  private jitterPeakMs = 4;
  private targetDelayMs: number;
  private currentDelayMs: number;

  private readonly minDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly nominalIntervalMs: number;

  constructor(nominalIntervalMs = 33, minDelayMs = 42, maxDelayMs = 155) {
    this.nominalIntervalMs = nominalIntervalMs;
    this.minDelayMs = minDelayMs;
    this.maxDelayMs = maxDelayMs;
    this.avgIntervalMs = nominalIntervalMs;
    const initDelay = clamp(nominalIntervalMs * 1.45, minDelayMs, maxDelayMs);
    this.targetDelayMs = initDelay;
    this.currentDelayMs = initDelay;
  }

  reset(): void {
    this.initialized = false;
    this.lastSenderUnwrappedMs = 0;
    this.lastSenderRaw32 = 0;
    this.hasRaw32 = false;
    this.baseOffsetMs = 0;
    this.lastSampleMs = 0;
    this.lastArrivalMs = 0;
    this.avgIntervalMs = this.nominalIntervalMs;
    this.jitterPeakMs = 4;
    const initDelay = clamp(this.nominalIntervalMs * 1.45, this.minDelayMs, this.maxDelayMs);
    this.targetDelayMs = initDelay;
    this.currentDelayMs = initDelay;
  }

  /**
   * Ingest a 32-bit unsigned millisecond sender timestamp and return its mapped
   * local monotonic sample time (ms).
   */
  ingestUint32(senderTs32: number, arrivalMs: number): number {
    const raw = senderTs32 >>> 0;
    if (!this.hasRaw32) {
      this.hasRaw32 = true;
      this.lastSenderRaw32 = raw;
      this.lastSenderUnwrappedMs = raw;
      return this.ingestUnwrapped(raw, arrivalMs);
    }
    const delta = signedUint32Delta(raw, this.lastSenderRaw32);
    // Large backwards/forwards jump (peer tab resume / reconnect) -> reset cleanly
    if (delta < -1500 || delta > 15_000) {
      this.lastSenderRaw32 = raw;
      this.lastSenderUnwrappedMs = raw;
      this.initialized = false;
      return this.ingestUnwrapped(raw, arrivalMs);
    }
    this.lastSenderRaw32 = raw;
    this.lastSenderUnwrappedMs += delta;
    return this.ingestUnwrapped(this.lastSenderUnwrappedMs, arrivalMs);
  }

  /**
   * Ingest a floating-point monotonic sender timestamp (ms) or fall back to arrivalMs
   * when legacy peers omit sender timestamps.
   */
  ingestMonotonic(senderMs: number | undefined, arrivalMs: number): number {
    if (senderMs === undefined || !Number.isFinite(senderMs) || senderMs <= 0) {
      // Legacy fallback: pace monotonically using arrival time without negative jumps
      if (!this.initialized) {
        this.initialized = true;
        this.lastSampleMs = arrivalMs;
        this.lastArrivalMs = arrivalMs;
        return arrivalMs;
      }
      const arrDt = arrivalMs - this.lastArrivalMs;
      this.lastArrivalMs = arrivalMs;
      if (arrDt >= 8 && arrDt <= 250) {
        this.avgIntervalMs = this.avgIntervalMs * 0.85 + arrDt * 0.15;
        const dev = Math.abs(arrDt - this.avgIntervalMs);
        this.jitterPeakMs =
          dev > this.jitterPeakMs
            ? this.jitterPeakMs * 0.65 + dev * 0.35
            : this.jitterPeakMs * 0.96 + dev * 0.04;
      }
      const nextSample = Math.max(this.lastSampleMs + 1, arrivalMs);
      this.lastSampleMs = nextSample;
      this.recomputeTargetDelay();
      return nextSample;
    }

    if (!this.initialized) {
      this.lastSenderUnwrappedMs = senderMs;
      return this.ingestUnwrapped(senderMs, arrivalMs);
    }
    const delta = senderMs - this.lastSenderUnwrappedMs;
    if (delta < -1500 || delta > 15_000) {
      this.initialized = false;
      this.lastSenderUnwrappedMs = senderMs;
      return this.ingestUnwrapped(senderMs, arrivalMs);
    }
    this.lastSenderUnwrappedMs = senderMs;
    return this.ingestUnwrapped(senderMs, arrivalMs);
  }

  private ingestUnwrapped(senderMs: number, arrivalMs: number): number {
    const obsOffset = arrivalMs - senderMs;

    if (!this.initialized) {
      this.initialized = true;
      this.baseOffsetMs = obsOffset;
      this.lastSampleMs = arrivalMs;
      this.lastArrivalMs = arrivalMs;
      this.recomputeTargetDelay();
      return arrivalMs;
    }

    const offsetErr = obsOffset - this.baseOffsetMs;
    if (Math.abs(offsetErr) > 1200) {
      // Clock discontinuity (suspend/resume) -> re-anchor immediately
      this.baseOffsetMs = obsOffset;
      this.jitterPeakMs = 6;
    } else if (offsetErr < 0) {
      // Faster packet arrived -> lower one-way transit bound; pull base offset down promptly
      this.baseOffsetMs += offsetErr * 0.65;
    } else {
      // Slower packet (network queuing jitter) -> drift base offset up very slowly to track clock skew
      this.baseOffsetMs += Math.min(offsetErr, 40) * 0.008;
    }

    const instJitter = Math.max(0, obsOffset - this.baseOffsetMs);
    if (instJitter > this.jitterPeakMs) {
      this.jitterPeakMs = this.jitterPeakMs * 0.55 + Math.min(instJitter, 140) * 0.45;
    } else {
      this.jitterPeakMs = this.jitterPeakMs * 0.965 + instJitter * 0.035;
    }

    let mappedSampleMs = senderMs + this.baseOffsetMs;
    const sampleDt = mappedSampleMs - this.lastSampleMs;
    if (sampleDt >= 8 && sampleDt <= 260) {
      this.avgIntervalMs = this.avgIntervalMs * 0.88 + sampleDt * 0.12;
    }

    // Never allow sample time to appear in the future of arrival or regress backward
    if (mappedSampleMs > arrivalMs + 4) {
      mappedSampleMs = arrivalMs;
    }
    if (mappedSampleMs <= this.lastSampleMs) {
      mappedSampleMs = this.lastSampleMs + 0.5;
    }

    this.lastSampleMs = mappedSampleMs;
    this.lastArrivalMs = arrivalMs;
    this.recomputeTargetDelay();
    return mappedSampleMs;
  }

  private recomputeTargetDelay(): void {
    const intervalTerm = clamp(this.avgIntervalMs, 16, 85) * 1.2;
    const jitterTerm = this.jitterPeakMs * 1.35 + 6;
    this.targetDelayMs = clamp(intervalTerm + jitterTerm, this.minDelayMs, this.maxDelayMs);
  }

  /**
   * Smoothly advances the adaptive render delay and returns `renderTimeMs = clockMs - currentDelayMs`.
   */
  getRenderTimeMs(clockMs: number, dtSec: number): number {
    const rate = this.targetDelayMs > this.currentDelayMs ? 4.5 : 1.4;
    const alpha = 1 - Math.exp(-rate * clamp(dtSec, 0, 0.1));
    this.currentDelayMs += (this.targetDelayMs - this.currentDelayMs) * alpha;
    return clockMs - this.currentDelayMs;
  }

  get delayMs(): number {
    return this.currentDelayMs;
  }

  get jitterMs(): number {
    return this.jitterPeakMs;
  }
}

/**
 * Fixed-capacity ordered ring buffer of timed snapshots for entity interpolation.
 */
export class SnapshotBuffer<T extends TimedSnapshot> {
  private readonly items: T[] = [];
  private readonly capacity: number;

  constructor(capacity = 16) {
    this.capacity = Math.max(4, capacity);
  }

  get length(): number {
    return this.items.length;
  }

  clear(): void {
    this.items.length = 0;
  }

  latest(): T | null {
    return this.items.length > 0 ? this.items[this.items.length - 1] : null;
  }

  push(snap: T): void {
    const n = this.items.length;
    if (n === 0) {
      this.items.push(snap);
      return;
    }
    const last = this.items[n - 1];
    if (snap.sampleMs <= last.sampleMs) {
      // Replace identical/stale timestamp only if strictly newer arrival; drop out-of-order older packet
      if (snap.sampleMs >= last.sampleMs - 1) {
        this.items[n - 1] = snap;
      }
      return;
    }
    if (n >= this.capacity) {
      this.items.shift();
    }
    this.items.push(snap);
  }

  /**
   * Queries the interpolation bracket or extrapolation anchor for `renderMs`.
   * Reuses the caller-provided `out` object to avoid per-frame allocations.
   */
  query(renderMs: number, out: SnapshotQueryResult<T>): boolean {
    const n = this.items.length;
    if (n === 0) return false;

    const newest = this.items[n - 1];
    if (n === 1) {
      out.prev = newest;
      out.next = newest;
      out.u = 1;
      out.dtSec = 0;
      if (renderMs > newest.sampleMs) {
        out.mode = 'extrap';
        out.extrapSec = (renderMs - newest.sampleMs) / 1000;
      } else {
        out.mode = 'hold';
        out.extrapSec = 0;
      }
      return true;
    }

    if (renderMs >= newest.sampleMs) {
      out.mode = 'extrap';
      out.prev = this.items[n - 2];
      out.next = newest;
      out.u = 1;
      out.dtSec = Math.max(0.001, (newest.sampleMs - this.items[n - 2].sampleMs) / 1000);
      out.extrapSec = (renderMs - newest.sampleMs) / 1000;
      return true;
    }

    const oldest = this.items[0];
    if (renderMs <= oldest.sampleMs) {
      out.mode = 'hold';
      out.prev = oldest;
      out.next = oldest;
      out.u = 0;
      out.dtSec = 0;
      out.extrapSec = 0;
      return true;
    }

    // Reverse scan (renderMs is almost always in the latest 1-3 brackets)
    for (let i = n - 2; i >= 0; i--) {
      const a = this.items[i];
      const b = this.items[i + 1];
      if (renderMs >= a.sampleMs && renderMs <= b.sampleMs) {
        const spanMs = b.sampleMs - a.sampleMs;
        out.mode = 'interp';
        out.prev = a;
        out.next = b;
        out.dtSec = Math.max(0.001, spanMs / 1000);
        out.u = spanMs > 0.0001 ? clamp((renderMs - a.sampleMs) / spanMs, 0, 1) : 1;
        out.extrapSec = 0;
        return true;
      }
    }

    out.mode = 'hold';
    out.prev = newest;
    out.next = newest;
    out.u = 1;
    out.dtSec = 0;
    out.extrapSec = 0;
    return true;
  }
}

/**
 * Chord-clamped (monotone-safe) Cubic Hermite Spline evaluation in 1D.
 * Preserves C1 velocity continuity across high-speed turns while guaranteeing
 * zero overshoot, zero ringing, and zero backwards drift during hard stops or impacts.
 */
export function evalClampedHermite(
  p0: number,
  v0: number,
  p1: number,
  v1: number,
  dtSec: number,
  u: number,
  out: HermiteEvalResult
): HermiteEvalResult {
  if (dtSec <= 1e-4) {
    out.pos = p1;
    out.vel = v1;
    return out;
  }

  const dp = p1 - p0;
  if (Math.abs(dp) < 1e-4 && Math.abs(v0) < 0.08 && Math.abs(v1) < 0.08) {
    out.pos = p1;
    out.vel = 0;
    return out;
  }

  const vAvg = dp / dtSec;
  const maxTan = Math.abs(vAvg) * 2.1;

  // Clamp tangents so they never oppose the chord or cause Hermite overshoot bulges
  let cV0 = v0 * vAvg <= 0 ? 0 : Math.sign(v0) * Math.min(Math.abs(v0), maxTan);
  let cV1 = v1 * vAvg <= 0 ? 0 : Math.sign(v1) * Math.min(Math.abs(v1), maxTan);

  // Additional Fritsch-Carlson monotonicity bound: alpha^2 + beta^2 <= 9
  if (Math.abs(vAvg) > 1e-4) {
    const a = cV0 / vAvg;
    const b = cV1 / vAvg;
    const r2 = a * a + b * b;
    if (r2 > 9) {
      const s = 3 / Math.sqrt(r2);
      cV0 *= s;
      cV1 *= s;
    }
  }

  const t = clamp(u, 0, 1);
  const t2 = t * t;
  const t3 = t2 * t;

  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;

  const m0 = cV0 * dtSec;
  const m1 = cV1 * dtSec;

  out.pos = p0 + (h01 * dp + h10 * m0 + h11 * m1) - (1 - h00 - h01) * 0;
  // Exact derivative dp/dt = (dh00*0 + dh01*dp + dh10*m0 + dh11*m1) / dtSec
  const dh01 = 6 * (t - t2);
  const dh10 = 3 * t2 - 4 * t + 1;
  const dh11 = 3 * t2 - 2 * t;
  out.vel = (dh01 * dp + dh10 * m0 + dh11 * m1) / dtSec;
  return out;
}

/**
 * Chord-clamped Cubic Hermite evaluation on the 2400m periodic cyclic track (`wrapTrackS`).
 */
export function evalClampedHermiteTrack(
  s0: number,
  v0: number,
  s1: number,
  v1: number,
  dtSec: number,
  u: number,
  out: HermiteEvalResult
): HermiteEvalResult {
  const ds = signedTrackDelta(s1, s0);
  evalClampedHermite(0, v0, ds, v1, dtSec, u, out);
  out.pos = wrapTrackS(s0 + out.pos);
  return out;
}

/**
 * Exponentially damped dead-reckoning displacement for short packet gaps:
 *   dx(t) = v * (1 - exp(-lambda * t)) / lambda
 * Prevents runaway overshoot if the peer brakes or stops during a brief packet stall.
 */
export function evalDampedExtrap(
  p: number,
  v: number,
  extrapSec: number,
  maxExtrapSec: number,
  decayRate: number,
  out: HermiteEvalResult
): HermiteEvalResult {
  const t = clamp(extrapSec, 0, maxExtrapSec);
  if (t <= 1e-5 || Math.abs(v) < 1e-4) {
    out.pos = p;
    out.vel = Math.abs(v) < 1e-4 ? 0 : v;
    return out;
  }
  const lam = Math.max(0.5, decayRate);
  const expTerm = Math.exp(-lam * t);
  const disp = v * ((1 - expTerm) / lam);
  out.pos = p + disp;
  out.vel = v * expTerm;
  return out;
}
