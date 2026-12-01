import type { BreakStyle } from './snowballConfig';

// ============================================================================
// Procedural Web Audio Synth for Winter Snowball (Zero external audio assets)
// ============================================================================

export class SnowballAudioEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private rollGain: GainNode | null = null;
  private rollFilter: BiquadFilterNode | null = null;
  private muted = false;
  private unlocked = false;

  public unlock(): void {
    if (this.unlocked || typeof window === 'undefined') return;
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
      this.noiseBuffer = this.buildNoiseBuffer(this.ctx);
      this.setupRollBed(this.ctx);
      this.unlocked = true;
    } catch {
      // Ignore audio errors on headless/restricted environments
    }
  }

  public setMuted(mute: boolean): void {
    this.muted = mute;
    if (this.rollGain && this.ctx) {
      this.rollGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  private buildNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.08 * white) / 1.08;
      data[i] = last * 2.4;
    }
    return buf;
  }

  private setupRollBed(ctx: AudioContext): void {
    if (!this.noiseBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 340;
    filter.Q.value = 0.9;

    const gain = ctx.createGain();
    gain.gain.value = 0;

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start();

    this.rollFilter = filter;
    this.rollGain = gain;
  }

  public updateRoll(speedNorm: number, grounded: boolean, flaring: boolean): void {
    if (!this.ctx || !this.rollGain || !this.rollFilter || this.muted) return;
    if (this.ctx.state !== 'running') return;
    const targetGain = grounded ? Math.min(0.11, speedNorm * 0.08 + (flaring ? 0.035 : 0)) : 0;
    const targetFreq = 220 + speedNorm * 580 + (flaring ? 320 : 0);
    const t = this.ctx.currentTime;
    this.rollGain.gain.setTargetAtTime(targetGain, t, 0.06);
    this.rollFilter.frequency.setTargetAtTime(targetFreq, t, 0.06);
  }

  public playSmash(style: BreakStyle, weightFactor = 1): void {
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;

    if (style === 'ice' || style === 'glass') {
      // Crystalline high chimes
      const freqs = style === 'ice' ? [1320, 1760, 2340] : [1680, 2240];
      for (let i = 0; i < freqs.length; i++) {
        this.tone(freqs[i] * (0.94 + Math.random() * 0.12), t + i * 0.02, 0.18, 'triangle', 0.065);
      }
      this.noiseBurst(t, 0.12, 2400, 0.06);
      return;
    }

    if (style === 'tower' || style === 'finale') {
      // Deep bell toll / palace shatter boom
      this.tone(110, t, 1.1, 'sine', 0.18);
      this.tone(220, t + 0.02, 0.9, 'triangle', 0.11);
      this.tone(330, t + 0.04, 0.75, 'sine', 0.08);
      this.noiseBurst(t, style === 'finale' ? 1.2 : 0.48, 420, 0.18);
      return;
    }

    if (style === 'cottage') {
      this.tone(92, t, 0.35, 'sawtooth', 0.11);
      this.noiseBurst(t, 0.34, 620, 0.14);
      return;
    }

    if (style === 'sprite') {
      this.tone(660, t, 0.16, 'sine', 0.07, 1320);
      return;
    }

    // Snow / Wood crunch
    const baseFreq = style === 'wood' ? 190 : 140;
    this.tone(baseFreq * Math.max(0.65, 1.15 - weightFactor * 0.15), t, 0.11, 'triangle', 0.085);
    this.noiseBurst(t, 0.1, style === 'wood' ? 1200 : 880, 0.08);
  }

  public playBonk(intensity: number): void {
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;
    const gain = Math.min(0.16, 0.04 + intensity * 0.08);
    this.tone(130, t, 0.16, 'sine', gain, 52);
  }

  public playPickup(): void {
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;
    this.tone(580 + Math.random() * 180, t, 0.08, 'sine', 0.045, 920);
  }

  public playUnlock(): void {
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((f, idx) => {
      this.tone(f, t + idx * 0.075, 0.34, 'triangle', 0.085);
    });
  }

  public playClash(burst: boolean): void {
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;
    this.tone(burst ? 82 : 145, t, burst ? 0.38 : 0.16, 'sawtooth', burst ? 0.14 : 0.09, 44);
    this.noiseBurst(t, burst ? 0.36 : 0.14, burst ? 900 : 1200, burst ? 0.15 : 0.08);
  }

  public playIceCreak(): void {
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;
    this.tone(420 + Math.random() * 120, t, 0.12, 'sawtooth', 0.04, 180);
  }

  private tone(
    freq: number,
    startTime: number,
    duration: number,
    type: OscillatorType,
    peakGain: number,
    endFreq?: number
  ): void {
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, startTime);
    if (endFreq !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), startTime + duration);
    }
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.02);
  }

  private noiseBurst(startTime: number, duration: number, freq: number, peakGain: number): void {
    if (!this.ctx || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(freq, startTime);
    filter.Q.value = 0.8;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(peakGain, startTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    src.start(startTime, Math.random() * 1.2, duration);
  }

  public dispose(): void {
    const ctx = this.ctx;
    this.ctx = null;
    this.rollGain = null;
    this.rollFilter = null;
    this.noiseBuffer = null;
    this.unlocked = false;
    if (ctx && ctx.state !== 'closed') {
      void ctx.close().catch(() => {});
    }
  }
}
