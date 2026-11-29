/**
 * Procedural Web Audio synthesizer dedicated to the 10 GLSL Elemental Skills
 * (20 distinct cast/impact phases) + Relic Last Stand cues.
 *
 * Zero external audio assets required; reuses RetroAudio's master sfxBus,
 * DynamicsCompressorNode, and shared white-noise AudioBuffer.
 */

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function createSoftClipCurve(drive: number): Float32Array<ArrayBuffer> {
  const n = 256;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  const norm = Math.tanh(drive);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    curve[i] = Math.tanh(x * drive) / norm;
  }
  return curve;
}

export class SkillAudioSynth {
  private lastPlayedMs = new Map<string, number>();
  private driveCurve = createSoftClipCurve(2.4);

  /**
   * Play a bespoke procedural sound for any of the 20 skill phases or Relic cues.
   * Returns true if `kind` was handled.
   */
  play(
    kind: string,
    ctx: AudioContext,
    dest: AudioNode,
    noiseBuffer: AudioBuffer | null,
    pan = 0
  ): boolean {
    const nowMs = performance.now();
    const minInterval = kind.endsWith('_cast') || kind === 'beam_charge' || kind === 'skill_arm' ? 55 : 45;
    const prevMs = this.lastPlayedMs.get(kind) ?? 0;
    if (nowMs - prevMs < minInterval) return true;
    this.lastPlayedMs.set(kind, nowMs);

    const t = ctx.currentTime + 0.004;
    const out = this.createPannedOut(ctx, dest, pan);

    switch (kind) {
      case 'rift_sever':
        this.playRiftSever(ctx, out, noiseBuffer, t);
        return true;
      case 'rift_burst':
        this.playRiftBurst(ctx, out, noiseBuffer, t);
        return true;

      case 'phoenix_cast':
        this.playPhoenixCast(ctx, out, noiseBuffer, t);
        return true;
      case 'phoenix_impact':
        this.playPhoenixImpact(ctx, out, noiseBuffer, t);
        return true;

      case 'singularity_cast':
        this.playSingularityCast(ctx, out, noiseBuffer, t);
        return true;
      case 'singularity_burst':
        this.playSingularityBurst(ctx, out, noiseBuffer, t);
        return true;

      case 'worldroot_cast':
        this.playWorldrootCast(ctx, out, noiseBuffer, t);
        return true;
      case 'worldroot_bloom':
        this.playWorldrootBloom(ctx, out, noiseBuffer, t);
        return true;

      case 'ice_cast':
        this.playIceCast(ctx, out, noiseBuffer, t);
        return true;
      case 'ice_impact':
        this.playIceImpact(ctx, out, noiseBuffer, t);
        return true;

      case 'storm_cast':
        this.playStormCast(ctx, out, noiseBuffer, t);
        return true;
      case 'storm_impact':
        this.playStormImpact(ctx, out, noiseBuffer, t);
        return true;

      case 'meteor_cast':
        this.playMeteorCast(ctx, out, noiseBuffer, t);
        return true;
      case 'meteor_impact':
        this.playMeteorImpact(ctx, out, noiseBuffer, t);
        return true;

      case 'beam_charge':
        this.playBeamCharge(ctx, out, noiseBuffer, t);
        return true;
      case 'beam_fire':
        this.playBeamFire(ctx, out, noiseBuffer, t);
        return true;

      case 'snare_cast':
        this.playSnareCast(ctx, out, noiseBuffer, t);
        return true;
      case 'snare_snap':
        this.playSnareSnap(ctx, out, noiseBuffer, t);
        return true;

      case 'glacier_cast':
        this.playGlacierCast(ctx, out, noiseBuffer, t);
        return true;
      case 'glacier_bloom':
        this.playGlacierBloom(ctx, out, noiseBuffer, t);
        return true;

      case 'skill_arm':
        this.playSkillArm(ctx, out, t);
        return true;
      case 'relic_start':
        this.playRelicStart(ctx, out, noiseBuffer, t);
        return true;
      case 'relic_wave_clear':
        this.playRelicWaveClear(ctx, out, t);
        return true;
      case 'relic_upgrade':
        this.playRelicUpgrade(ctx, out, t);
        return true;

      default:
        return false;
    }
  }

  /* ------------------------------------------------------------------ */
  /*  Core audio primitives                                              */
  /* ------------------------------------------------------------------ */

  private createPannedOut(ctx: AudioContext, dest: AudioNode, pan: number): AudioNode {
    if (Math.abs(pan) > 0.02 && typeof ctx.createStereoPanner === 'function') {
      const p = ctx.createStereoPanner();
      p.pan.value = clamp(pan, -0.85, 0.85);
      p.connect(dest);
      return p;
    }
    return dest;
  }

  private tone(
    ctx: AudioContext,
    dest: AudioNode,
    opts: {
      type: OscillatorType;
      f0: number;
      f1?: number;
      f2?: number;
      t0: number;
      dur: number;
      peak: number;
      attack?: number;
      filterType?: BiquadFilterType;
      filterFreq?: number;
      filterQ?: number;
      drive?: boolean;
    }
  ): void {
    const osc = ctx.createOscillator();
    osc.type = opts.type;
    osc.frequency.setValueAtTime(Math.max(20, opts.f0), opts.t0);
    if (opts.f1 !== undefined && opts.f2 !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, opts.f1), opts.t0 + opts.dur * 0.45);
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, opts.f2), opts.t0 + opts.dur);
    } else if (opts.f1 !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, opts.f1), opts.t0 + opts.dur);
    }

    const g = ctx.createGain();
    const atk = Math.min(opts.attack ?? 0.012, opts.dur * 0.45);
    g.gain.setValueAtTime(0.0008, opts.t0);
    g.gain.linearRampToValueAtTime(opts.peak, opts.t0 + atk);
    g.gain.exponentialRampToValueAtTime(0.0008, opts.t0 + opts.dur);

    let chain: AudioNode = osc;
    if (opts.drive) {
      const shaper = ctx.createWaveShaper();
      shaper.curve = this.driveCurve;
      chain.connect(shaper);
      chain = shaper;
    }
    if (opts.filterType) {
      const flt = ctx.createBiquadFilter();
      flt.type = opts.filterType;
      flt.frequency.setValueAtTime(opts.filterFreq ?? 1200, opts.t0);
      flt.Q.value = opts.filterQ ?? 1.4;
      chain.connect(flt);
      chain = flt;
    }
    chain.connect(g);
    g.connect(dest);

    osc.start(opts.t0);
    osc.stop(opts.t0 + opts.dur + 0.02);
  }

  private noise(
    ctx: AudioContext,
    dest: AudioNode,
    noiseBuffer: AudioBuffer | null,
    opts: {
      t0: number;
      dur: number;
      peak: number;
      attack?: number;
      filterType: BiquadFilterType;
      f0: number;
      f1?: number;
      q?: number;
      drive?: boolean;
    }
  ): void {
    if (!noiseBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    src.loop = true;

    const flt = ctx.createBiquadFilter();
    flt.type = opts.filterType;
    flt.frequency.setValueAtTime(Math.max(30, opts.f0), opts.t0);
    if (opts.f1 !== undefined) {
      flt.frequency.exponentialRampToValueAtTime(Math.max(30, opts.f1), opts.t0 + opts.dur);
    }
    flt.Q.value = opts.q ?? 1.2;

    const g = ctx.createGain();
    const atk = Math.min(opts.attack ?? 0.015, opts.dur * 0.45);
    g.gain.setValueAtTime(0.0008, opts.t0);
    g.gain.linearRampToValueAtTime(opts.peak, opts.t0 + atk);
    g.gain.exponentialRampToValueAtTime(0.0008, opts.t0 + opts.dur);

    let chain: AudioNode = src;
    chain.connect(flt);
    chain = flt;
    if (opts.drive) {
      const shaper = ctx.createWaveShaper();
      shaper.curve = this.driveCurve;
      chain.connect(shaper);
      chain = shaper;
    }
    chain.connect(g);
    g.connect(dest);

    const offset = Math.random() * Math.max(0.1, noiseBuffer.duration - 0.2);
    src.start(opts.t0, offset);
    src.stop(opts.t0 + opts.dur + 0.02);
  }

  private fmTone(
    ctx: AudioContext,
    dest: AudioNode,
    opts: {
      t0: number;
      dur: number;
      carrierF0: number;
      carrierF1: number;
      modFreq: number;
      modIndex: number;
      peak: number;
      attack?: number;
    }
  ): void {
    const car = ctx.createOscillator();
    const mod = ctx.createOscillator();
    const modGain = ctx.createGain();
    const outGain = ctx.createGain();

    car.type = 'sine';
    mod.type = 'sawtooth';
    car.frequency.setValueAtTime(Math.max(25, opts.carrierF0), opts.t0);
    car.frequency.exponentialRampToValueAtTime(Math.max(25, opts.carrierF1), opts.t0 + opts.dur);
    mod.frequency.setValueAtTime(opts.modFreq, opts.t0);
    modGain.gain.setValueAtTime(opts.modIndex, opts.t0);
    modGain.gain.exponentialRampToValueAtTime(Math.max(1, opts.modIndex * 0.15), opts.t0 + opts.dur);

    const atk = Math.min(opts.attack ?? 0.008, opts.dur * 0.4);
    outGain.gain.setValueAtTime(0.0008, opts.t0);
    outGain.gain.linearRampToValueAtTime(opts.peak, opts.t0 + atk);
    outGain.gain.exponentialRampToValueAtTime(0.0008, opts.t0 + opts.dur);

    mod.connect(modGain);
    modGain.connect(car.frequency);
    car.connect(outGain);
    outGain.connect(dest);

    car.start(opts.t0);
    mod.start(opts.t0);
    car.stop(opts.t0 + opts.dur + 0.02);
    mod.stop(opts.t0 + opts.dur + 0.02);
  }

  /* ------------------------------------------------------------------ */
  /*  1. Rift Sever (虚空裂隙)                                            */
  /* ------------------------------------------------------------------ */

  private playRiftSever(ctx: AudioContext, out: AudioNode, nb: AudioBuffer | null, t: number): void {
    // Razor spatial blade tear: FM metallic rip + highpass void tear + sub dip
    this.fmTone(ctx, out, {
      t0: t,
      dur: 0.34,
      carrierF0: 1580,
      carrierF1: 190,
      modFreq: 317,
      modIndex: 920,
      peak: 0.24,
      attack: 0.006,
    });
    this.noise(ctx, out, nb, {
      t0: t,
      dur: 0.38,
      peak: 0.34,
      attack: 0.01,
      filterType: 'bandpass',
      f0: 3600,
      f1: 420,
      q: 3.2,
    });
    this.tone(ctx, out, {
      type: 'sine',
      f0: 135,
      f1: 42,
      t0: t + 0.02,
      dur: 0.45,
      peak: 0.34,
      attack: 0.015,
    });
    // Eerie cyan-violet seam hum
    this.tone(ctx, out, {
      type: 'triangle',
      f0: 440,
      f1: 622,
      t0: t + 0.06,
      dur: 0.52,
      peak: 0.11,
      attack: 0.08,
    });
  }

  private playRiftBurst(ctx: AudioContext, out: AudioNode, nb: AudioBuffer | null, t: number): void {
    // Vacuum zip-shut implosion -> sharp dimensional snap
    this.noise(ctx, out, nb, {
      t0: t,
      dur: 0.14,
      peak: 0.24,
      attack: 0.09,
      filterType: 'bandpass',
      f0: 380,
      f1: 4200,
      q: 2.8,
    });
    this.tone(ctx, out, {
      type: 'sine',
      f0: 165,
      f1: 30,
      t0: t + 0.11,
      dur: 0.42,
      peak: 0.44,
      attack: 0.006,
      drive: true,
    });
    this.fmTone(ctx, out, {
      t0: t + 0.11,
      dur: 0.28,
      carrierF0: 920,
      carrierF1: 240,
      modFreq: 491,
      modIndex: 620,
      peak: 0.22,
      attack: 0.004,
    });
  }

  /* ------------------------------------------------------------------ */
  /*  2. Solar Phoenix (烈日凤凰)                                         */
  /* ------------------------------------------------------------------ */

  private playPhoenixCast(ctx: AudioContext, out: AudioNode, nb: AudioBuffer | null, t: number): void {
    // Majestic bird cry harmonic glide + fiery wingbeat whooshes
    this.tone(ctx, out, {
      type: 'sawtooth',
      f0: 1280,
      f1: 2380,
      f2: 1120,
      t0: t,
      dur: 0.56,
      peak: 0.16,
      attack: 0.05,
      filterType: 'bandpass',
      filterFreq: 1950,
      filterQ: 4.2,
    });
    this.tone(ctx, out, {
      type: 'sine',
      f0: 1920,
      f1: 3180,
      f2: 1680,
      t0: t + 0.02,
      dur: 0.5,
      peak: 0.11,
      attack: 0.06,
    });
    // Two powerful fiery wingbeats
    for (let i = 0; i < 2; i++) {
      const wt = t + i * 0.22;
      this.noise(ctx, out, nb, {
        t0: wt,
        dur: 0.26,
        peak: 0.3,
        attack: 0.035,
        filterType: 'bandpass',
        f0: 320,
        f1: 1480,
        q: 1.5,
      });
    }
  }

  private playPhoenixImpact(ctx: AudioContext, out: AudioNode, nb: AudioBuffer | null, t: number): void {
    // Blazing sun-wheel dive explosion + ember sparkles
    this.tone(ctx, out, {
      type: 'sine',
      f0: 115,
      f1: 26,
      t0: t,
      dur: 0.55,
      peak: 0.46,
      attack: 0.006,
      drive: true,
    });
    this.noise(ctx, out, nb, {
      t0: t,
      dur: 0.65,
      peak: 0.38,
      attack: 0.012,
      filterType: 'lowpass',
      f0: 2600,
      f1: 260,
      q: 1.1,
      drive: true,
    });
    // Golden solar resonance chord
    const notes = [587.3, 880.0, 1174.7];
    for (let i = 0; i < notes.length; i++) {
      this.tone(ctx, out, {
        type: 'triangle',
        f0: notes[i],
        f1: notes[i] * 0.96,
        t0: t + 0.02 + i * 0.035,
        dur: 0.52,
        peak: 0.09,
        attack: 0.015,
      });
    }
  }

  /* ------------------------------------------------------------------ */
  /*  3. Gravity Singularity (引力奇点)                                   */
  /* ------------------------------------------------------------------ */

  private playSingularityCast(ctx: AudioContext, out: AudioNode, nb: AudioBuffer | null, t: number): void {
    // Deep beating sub-bass event horizon + hollow gravity suction
    this.tone(ctx, out, {
      type: 'sine',
      f0: 76,
      f1: 36,
      t0: t,
      dur: 0.95,
      peak: 0.36,
      attack: 0.14,
    });
    this.tone(ctx, out, {
      type: 'sawtooth',
      f0: 81.5,
      f1: 39.2,
      t0: t,
      dur: 0.95,
      peak: 0.18,
      attack: 0.18,
      filterType: 'lowpass',
      filterFreq: 210,
      filterQ: 4.5,
    });
    this.noise(ctx, out, nb, {
      t0: t,
      dur: 0.85,
      peak: 0.24,
      attack: 0.25,
      filterType: 'bandpass',
      f0: 1400,
      f1: 220,
      q: 3.4,
    });
  }

  private playSingularityBurst(ctx: AudioContext, out: AudioNode, nb: AudioBuffer | null, t: number): void {
    // Brief inward vacuum inhale -> colossal reverse-supernova bass drop & starlight scatter
    this.noise(ctx, out, nb, {
      t0: t,
      dur: 0.11,
      peak: 0.2,
      attack: 0.08,
      filterType: 'highpass',
      f0: 900,
      f1: 5200,
      q: 1.5,
    });
    const dropT = t + 0.095;
    this.tone(ctx, out, {
      type: 'sine',
      f0: 150,
      f1: 24,
      t0: dropT,
      dur: 0.72,
      peak: 0.5,
      attack: 0.005,
      drive: true,
    });
    this.noise(ctx, out, nb, {
      t0: dropT,
      dur: 0.62,
      peak: 0.36,
      attack: 0.008,
      filterType: 'bandpass',
      f0: 2800,
      f1: 320,
      q: 1.3,
    });
    // Cosmic harmonic scatter
    const freqs = [523.25, 783.99, 1046.5, 1567.98];
    for (let i = 0; i < freqs.length; i++) {
      this.tone(ctx, out, {
        type: 'sine',
        f0: freqs[i] * 1.12,
        f1: freqs[i],
        t0: dropT + i * 0.025,
        dur: 0.58,
        peak: 0.085,
        attack: 0.008,
      });
    }
  }

  /* ------------------------------------------------------------------ */
  /*  4. Worldroot Bloom (世界树绽放)                                     */
  /* ------------------------------------------------------------------ */

  private playWorldrootCast(ctx: AudioContext, out: AudioNode, nb: AudioBuffer | null, t: number): void {
    // Earthy surging roots + resonant wooden pulse
    this.noise(ctx, out, nb, {
      t0: t,
      dur: 0.45,
      peak: 0.28,
      attack: 0.04,
      filterType: 'lowpass',
      f0: 360,
      f1: 150,
      q: 2.2,
    });
    const knocks = [148, 196, 246];
    for (let i = 0; i < knocks.length; i++) {
      this.tone(ctx, out, {
        type: 'triangle',
        f0: knocks[i],
        f1: knocks[i] * 0.65,
        t0: t + i * 0.065,
        dur: 0.16,
        peak: 0.22,
        attack: 0.005,
      });
    }
  }

  private playWorldrootBloom(ctx: AudioContext, out: AudioNode, nb: AudioBuffer | null, t: number): void {
    // Zelda BOTW sanctuary emerald harp / celesta pentatonic bloom + rustling canopy breeze
    const arp = [587.33, 739.99, 880.0, 987.77, 1174.66, 1479.98]; // D major pentatonic
    for (let i = 0; i < arp.length; i++) {
      const nt = t + i * 0.048;
      this.tone(ctx, out, {
        type: 'sine',
        f0: arp[i],
        f1: arp[i] * 1.004,
        t0: nt,
        dur: 0.65,
        peak: 0.12,
        attack: 0.008,
      });
      this.tone(ctx, out, {
        type: 'triangle',
        f0: arp[i] * 2,
        t0: nt,
        dur: 0.34,
        peak: 0.045,
        attack: 0.006,
      });
    }
    this.noise(ctx, out, nb, {
      t0: t + 0.05,
      dur: 0.7,
      peak: 0.14,
      attack: 0.12,
      filterType: 'bandpass',
      f0: 2200,
      f1: 950,
      q: 1.8,
    });
  }

  /* ------------------------------------------------------------------ */
  /*  5. Frost Lance (寒冰枪阵 — Q)                                       */
  /* ------------------------------------------------------------------ */

  private playIceCast(ctx: AudioContext, out: AudioNode, nb: AudioBuffer | null, t: number): void {
    // Sweeping icy gale + staggered crystalline frost shards
    this.noise(ctx, out, nb, {
      t0: t,
      dur: 0.42,
      peak: 0.25,
      attack: 0.02,
      filterType: 'bandpass',
      f0: 4600,
      f1: 1400,
      q: 2.6,
    });
    const shards = [2480, 3120, 3890, 2940, 4420];
    for (let i = 0; i < shards.length; i++) {
      this.tone(ctx, out, {
        type: 'triangle',
        f0: shards[i],
        f1: shards[i] * 0.86,
        t0: t + i * 0.036,
        dur: 0.18,
        peak: 0.095,
        attack: 0.003,
      });
    }
  }

  private playIceImpact(ctx: AudioContext, out: AudioNode, nb: AudioBuffer | null, t: number): void {
    // Crisp shattering crystal wall burst
    this.tone(ctx, out, {
      type: 'sine',
      f0: 140,
      f1: 48,
      t0: t,
      dur: 0.24,
      peak: 0.32,
      attack: 0.004,
    });
    this.noise(ctx, out, nb, {
      t0: t,
      dur: 0.34,
      peak: 0.32,
      attack: 0.004,
      filterType: 'highpass',
      f0: 2800,
      f1: 5400,
      q: 1.4,
    });
    const shatter = [3320, 4180, 5210, 2760];
    for (let i = 0; i < shatter.length; i++) {
      this.tone(ctx, out, {
        type: 'sine',
        f0: shatter[i],
        f1: shatter[i] * 1.08,
        t0: t + i * 0.022,
        dur: 0.26,
        peak: 0.08,
        attack: 0.002,
      });
    }
  }

  /* ------------------------------------------------------------------ */
  /*  6. Storm Lance (雷霆之枪 — E)                                       */
  /* ------------------------------------------------------------------ */

  private playStormCast(ctx: AudioContext, out: AudioNode, nb: AudioBuffer | null, t: number): void {
    // Jagged electric zip + high-voltage snap
    this.fmTone(ctx, out, {
      t0: t,
      dur: 0.22,
      carrierF0: 2200,
      carrierF1: 380,
      modFreq: 640,
      modIndex: 1400,
      peak: 0.26,
      attack: 0.003,
    });
    this.noise(ctx, out, nb, {
      t0: t,
      dur: 0.16,
      peak: 0.32,
      attack: 0.002,
      filterType: 'bandpass',
      f0: 5200,
      f1: 1600,
      q: 2.0,
      drive: true,
    });
  }

  private playStormImpact(ctx: AudioContext, out: AudioNode, nb: AudioBuffer | null, t: number): void {
    // Thunderclap crack + rolling distorted thunder + static crackle tail
    this.noise(ctx, out, nb, {
      t0: t,
      dur: 0.12,
      peak: 0.42,
      attack: 0.002,
      filterType: 'highpass',
      f0: 1800,
      f1: 4200,
      drive: true,
    });
    this.noise(ctx, out, nb, {
      t0: t + 0.03,
      dur: 0.72,
      peak: 0.34,
      attack: 0.02,
      filterType: 'lowpass',
      f0: 680,
      f1: 110,
      q: 1.4,
      drive: true,
    });
    this.tone(ctx, out, {
      type: 'sine',
      f0: 98,
      f1: 28,
      t0: t,
      dur: 0.44,
      peak: 0.4,
      attack: 0.005,
    });
    // Electric re-strike crackles
    for (let i = 0; i < 3; i++) {
      this.fmTone(ctx, out, {
        t0: t + 0.08 + i * 0.085,
        dur: 0.06,
        carrierF0: 1600 + i * 320,
        carrierF1: 480,
        modFreq: 810,
        modIndex: 900,
        peak: 0.12,
        attack: 0.002,
      });
    }
  }

  /* ------------------------------------------------------------------ */
  /*  7. Cinder Fall (焚天陨石 — R)                                       */
  /* ------------------------------------------------------------------ */

  private playMeteorCast(ctx: AudioContext, out: AudioNode, nb: AudioBuffer | null, t: number): void {
    // Incoming burning whistle + turbulent roaring flame trail
    this.tone(ctx, out, {
      type: 'sine',
      f0: 840,
      f1: 210,
      t0: t,
      dur: 0.56,
      peak: 0.16,
      attack: 0.04,
    });
    this.noise(ctx, out, nb, {
      t0: t,
      dur: 0.62,
      peak: 0.3,
      attack: 0.08,
      filterType: 'bandpass',
      f0: 1200,
      f1: 380,
      q: 1.6,
      drive: true,
    });
  }

  private playMeteorImpact(ctx: AudioContext, out: AudioNode, nb: AudioBuffer | null, t: number): void {
    // Seismic magma crater impact + shattering molten rock chunks
    this.tone(ctx, out, {
      type: 'sine',
      f0: 128,
      f1: 24,
      t0: t,
      dur: 0.66,
      peak: 0.52,
      attack: 0.005,
      drive: true,
    });
    this.noise(ctx, out, nb, {
      t0: t,
      dur: 0.78,
      peak: 0.42,
      attack: 0.008,
      filterType: 'lowpass',
      f0: 1900,
      f1: 160,
      q: 1.2,
      drive: true,
    });
    // Debris rock impacts
    for (let i = 0; i < 4; i++) {
      this.tone(ctx, out, {
        type: 'triangle',
        f0: 190 - i * 24,
        f1: 58,
        t0: t + 0.08 + i * 0.065,
        dur: 0.14,
        peak: 0.16,
        attack: 0.004,
      });
    }
  }

  /* ------------------------------------------------------------------ */
  /*  8. Nova Beam (新星光束 — F)                                         */
  /* ------------------------------------------------------------------ */

  private playBeamCharge(ctx: AudioContext, out: AudioNode, nb: AudioBuffer | null, t: number): void {
    // Accelerating harmonic plasma charge orb
    this.tone(ctx, out, {
      type: 'sawtooth',
      f0: 180,
      f1: 960,
      t0: t,
      dur: 0.34,
      peak: 0.16,
      attack: 0.04,
      filterType: 'bandpass',
      filterFreq: 1200,
      filterQ: 2.5,
    });
    this.tone(ctx, out, {
      type: 'sine',
      f0: 360,
      f1: 1920,
      t0: t,
      dur: 0.34,
      peak: 0.14,
      attack: 0.05,
    });
    this.noise(ctx, out, nb, {
      t0: t,
      dur: 0.32,
      peak: 0.16,
      attack: 0.12,
      filterType: 'bandpass',
      f0: 600,
      f1: 3800,
      q: 3.0,
    });
  }

  private playBeamFire(ctx: AudioContext, out: AudioNode, nb: AudioBuffer | null, t: number): void {
    // Monumental sustained 3-layer plasma beam roar + spiraling golden harmonics
    this.tone(ctx, out, {
      type: 'sawtooth',
      f0: 110,
      f1: 92,
      t0: t,
      dur: 0.92,
      peak: 0.24,
      attack: 0.015,
      filterType: 'lowpass',
      filterFreq: 900,
      filterQ: 2.2,
      drive: true,
    });
    this.tone(ctx, out, {
      type: 'sawtooth',
      f0: 221.5,
      f1: 185,
      t0: t,
      dur: 0.88,
      peak: 0.14,
      attack: 0.02,
      filterType: 'bandpass',
      filterFreq: 1400,
      filterQ: 1.8,
    });
    // Shimmering gold helical ring overtone
    this.tone(ctx, out, {
      type: 'sine',
      f0: 1320,
      f1: 880,
      t0: t + 0.02,
      dur: 0.78,
      peak: 0.11,
      attack: 0.03,
    });
    this.noise(ctx, out, nb, {
      t0: t,
      dur: 0.88,
      peak: 0.28,
      attack: 0.012,
      filterType: 'bandpass',
      f0: 3200,
      f1: 980,
      q: 1.4,
    });
  }

  /* ------------------------------------------------------------------ */
  /*  9. Voltaic Snare (雷电牢笼 — V)                                     */
  /* ------------------------------------------------------------------ */

  private playSnareCast(ctx: AudioContext, out: AudioNode, nb: AudioBuffer | null, t: number): void {
    // Whipping electric tether lash
    this.tone(ctx, out, {
      type: 'sawtooth',
      f0: 340,
      f1: 1420,
      f2: 520,
      t0: t,
      dur: 0.26,
      peak: 0.18,
      attack: 0.01,
      filterType: 'bandpass',
      filterFreq: 1500,
      filterQ: 2.8,
    });
    this.noise(ctx, out, nb, {
      t0: t,
      dur: 0.22,
      peak: 0.24,
      attack: 0.01,
      filterType: 'bandpass',
      f0: 2600,
      f1: 4400,
      q: 2.2,
    });
  }

  private playSnareSnap(ctx: AudioContext, out: AudioNode, nb: AudioBuffer | null, t: number): void {
    // High-voltage electric cage snap-open + pulsing transformer hum
    this.fmTone(ctx, out, {
      t0: t,
      dur: 0.3,
      carrierF0: 1240,
      carrierF1: 310,
      modFreq: 420,
      modIndex: 1100,
      peak: 0.24,
      attack: 0.004,
    });
    this.tone(ctx, out, {
      type: 'sawtooth',
      f0: 100,
      f1: 96,
      t0: t + 0.03,
      dur: 0.68,
      peak: 0.18,
      attack: 0.02,
      filterType: 'lowpass',
      filterFreq: 420,
      filterQ: 3.5,
      drive: true,
    });
    this.noise(ctx, out, nb, {
      t0: t,
      dur: 0.48,
      peak: 0.24,
      attack: 0.005,
      filterType: 'highpass',
      f0: 3200,
      f1: 1900,
      q: 1.6,
    });
  }

  /* ------------------------------------------------------------------ */
  /*  10. Glacial Crown (冰霜之冠 — X)                                    */
  /* ------------------------------------------------------------------ */

  private playGlacierCast(ctx: AudioContext, out: AudioNode, nb: AudioBuffer | null, t: number): void {
    // Sub-zero pressure inhale before the crown erupts
    this.noise(ctx, out, nb, {
      t0: t,
      dur: 0.28,
      peak: 0.22,
      attack: 0.12,
      filterType: 'bandpass',
      f0: 900,
      f1: 4200,
      q: 2.6,
    });
    this.tone(ctx, out, {
      type: 'sine',
      f0: 240,
      f1: 580,
      t0: t,
      dur: 0.26,
      peak: 0.15,
      attack: 0.05,
    });
  }

  private playGlacierBloom(ctx: AudioContext, out: AudioNode, nb: AudioBuffer | null, t: number): void {
    // Ringing glacial crown eruption + frost shockwave shatter
    this.tone(ctx, out, {
      type: 'sine',
      f0: 132,
      f1: 38,
      t0: t,
      dur: 0.36,
      peak: 0.38,
      attack: 0.005,
    });
    this.noise(ctx, out, nb, {
      t0: t,
      dur: 0.48,
      peak: 0.3,
      attack: 0.006,
      filterType: 'highpass',
      f0: 2400,
      f1: 5600,
      q: 1.5,
    });
    // Crystalline crown chord (F# minor/icy Lydian shimmer)
    const crownNotes = [1479.98, 1864.66, 2217.46, 2959.96, 3729.31];
    for (let i = 0; i < crownNotes.length; i++) {
      this.tone(ctx, out, {
        type: 'triangle',
        f0: crownNotes[i],
        f1: crownNotes[i] * 0.985,
        t0: t + i * 0.026,
        dur: 0.54,
        peak: 0.085,
        attack: 0.004,
      });
    }
  }

  /* ------------------------------------------------------------------ */
  /*  Bonus UI / Relic Cues                                              */
  /* ------------------------------------------------------------------ */

  private playSkillArm(ctx: AudioContext, out: AudioNode, t: number): void {
    this.tone(ctx, out, {
      type: 'sine',
      f0: 660,
      f1: 990,
      t0: t,
      dur: 0.09,
      peak: 0.1,
      attack: 0.006,
    });
  }

  private playRelicStart(ctx: AudioContext, out: AudioNode, nb: AudioBuffer | null, t: number): void {
    // Ancient Zelda shrine activation chime + resonant gong
    const notes = [293.66, 440.0, 587.33, 880.0];
    for (let i = 0; i < notes.length; i++) {
      this.tone(ctx, out, {
        type: 'triangle',
        f0: notes[i],
        t0: t + i * 0.075,
        dur: 0.72,
        peak: 0.14,
        attack: 0.012,
      });
    }
    this.noise(ctx, out, nb, {
      t0: t,
      dur: 0.5,
      peak: 0.14,
      attack: 0.08,
      filterType: 'bandpass',
      f0: 1200,
      f1: 2800,
      q: 2.0,
    });
  }

  private playRelicWaveClear(ctx: AudioContext, out: AudioNode, t: number): void {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    for (let i = 0; i < notes.length; i++) {
      this.tone(ctx, out, {
        type: 'sine',
        f0: notes[i],
        t0: t + i * 0.065,
        dur: 0.48,
        peak: 0.14,
        attack: 0.008,
      });
    }
  }

  private playRelicUpgrade(ctx: AudioContext, out: AudioNode, t: number): void {
    const notes = [587.33, 739.99, 880.0, 1174.66];
    for (let i = 0; i < notes.length; i++) {
      this.tone(ctx, out, {
        type: 'triangle',
        f0: notes[i],
        t0: t + i * 0.045,
        dur: 0.42,
        peak: 0.13,
        attack: 0.006,
      });
    }
  }
}
