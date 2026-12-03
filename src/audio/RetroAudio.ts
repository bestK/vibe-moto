import { WeaponType } from '../game/types';
import type { SkillAudioSynth } from './SkillAudioSynth';

const SKILL_SYNTH_KINDS: ReadonlySet<string> = new Set([
  'rift_sever',
  'rift_burst',
  'phoenix_cast',
  'phoenix_impact',
  'singularity_cast',
  'singularity_burst',
  'worldroot_cast',
  'worldroot_bloom',
  'ice_cast',
  'ice_impact',
  'storm_cast',
  'storm_impact',
  'meteor_cast',
  'meteor_impact',
  'beam_charge',
  'beam_fire',
  'snare_cast',
  'snare_snap',
  'glacier_cast',
  'glacier_bloom',
  'skill_arm',
  'relic_start',
  'relic_wave_clear',
  'relic_upgrade',
]);

const GEAR_BOUNDS = [0, 16, 28, 41, 54, 78] as const;

export type FootSurface = 'stone' | 'grass' | 'wood';

type SfxKey =
  | 'swing'
  | 'hit_punch'
  | 'hit_bat'
  | 'hit_chain'
  | 'ko_impact'
  | 'slam'
  | 'explosion'
  | 'crash'
  | 'sniper_shot'
  | 'sniper_lock'
  | 'siren'
  | 'horn'
  | 'pickup'
  | 'boost'
  | 'banana_slip'
  | 'jet_flyby'
  | 'fuel_chime'
  | 'truck_horn'
  | 'block_place'
  | 'block_break'
  | 'footstep'
  | 'dismount'
  | 'shop_buy'
  | 'teleport'
  | 'harvest'
  | 'shield_on'
  | 'intruder_alert'
  | 'ui_click'
  | 'rage_roar'
  | 'vo_ko'
  | 'vo_lap'
  | 'animal_cow'
  | 'animal_sheep'
  | 'animal_dog'
  | 'animal_boar'
  | 'animal_goose'
  | 'engine_idle'
  | 'engine_high'
  | 'attack_grunt_1'
  | 'attack_grunt_2'
  | 'hurt_grunt_1'
  | 'hurt_grunt_2'
  | 'hurt_ko'
  | 'voice_atk_0'
  | 'voice_atk_1'
  | 'voice_atk_2'
  | 'voice_atk_3'
  | 'voice_atk_4'
  | 'voice_atk_5'
  | 'voice_atk_6'
  | 'voice_atk_7'
  | 'voice_atk_8'
  | 'voice_atk_9'
  | 'voice_atk_heavy_9'
  | 'voice_select_9'
  | 'voice_atk_12'
  | 'voice_atk_heavy_12'
  | 'voice_select_12'
  | 'voice_atk_13'
  | 'voice_atk_heavy_13'
  | 'voice_select_13'
  | 'voice_hurt_0'
  | 'voice_hurt_1'
  | 'voice_hurt_2'
  | 'voice_hurt_3'
  | 'voice_hurt_4'
  | 'voice_hurt_5'
  | 'voice_hurt_6'
  | 'voice_hurt_7'
  | 'voice_hurt_8'
  | 'voice_hurt_9'
  | 'voice_ko_9'
  | 'voice_hurt_12'
  | 'voice_ko_12'
  | 'voice_hurt_13'
  | 'voice_ko_13'
  | 'footstep_run'
  | 'footstep_grass'
  | 'footstep_wood'
  | 'jump'
  | 'land_soft'
  | 'land_heavy'
  | 'melee_strike'
  | 'empty_swing'
  | 'thunder';

const SFX_MANIFEST: Record<SfxKey, string> = {
  swing: 'swing.mp3',
  hit_punch: 'hit_punch.mp3',
  hit_bat: 'hit_bat.mp3',
  hit_chain: 'hit_chain.mp3',
  ko_impact: 'ko_impact.mp3',
  slam: 'slam.mp3',
  explosion: 'explosion.mp3',
  crash: 'crash.mp3',
  sniper_shot: 'sniper_shot.mp3',
  sniper_lock: 'sniper_lock.mp3',
  siren: 'siren.mp3',
  horn: 'horn.mp3',
  pickup: 'pickup.mp3',
  boost: 'boost.mp3',
  banana_slip: 'banana_slip.mp3',
  jet_flyby: 'jet_flyby.mp3',
  fuel_chime: 'fuel_chime.mp3',
  truck_horn: 'truck_horn.mp3',
  block_place: 'block_place.mp3',
  block_break: 'block_break.mp3',
  footstep: 'footstep.mp3',
  dismount: 'dismount.mp3',
  shop_buy: 'shop_buy.mp3',
  teleport: 'teleport.mp3',
  harvest: 'harvest.mp3',
  shield_on: 'shield_on.mp3',
  intruder_alert: 'intruder_alert.mp3',
  ui_click: 'ui_click.mp3',
  rage_roar: 'rage_roar.mp3',
  vo_ko: 'vo_ko.mp3',
  vo_lap: 'vo_lap.mp3',
  animal_cow: 'animal_cow.mp3',
  animal_sheep: 'animal_sheep.mp3',
  animal_dog: 'animal_dog.mp3',
  animal_boar: 'animal_boar.mp3',
  animal_goose: 'animal_goose.mp3',
  engine_idle: 'engine_idle.mp3',
  engine_high: 'engine_high.mp3',
  attack_grunt_1: 'attack_grunt_1.mp3',
  attack_grunt_2: 'attack_grunt_2.mp3',
  hurt_grunt_1: 'hurt_grunt_1.mp3',
  hurt_grunt_2: 'hurt_grunt_2.mp3',
  hurt_ko: 'hurt_ko.mp3',
  voice_atk_0: 'voice_atk_0.mp3',
  voice_atk_1: 'voice_atk_1.mp3',
  voice_atk_2: 'voice_atk_2.mp3',
  voice_atk_3: 'voice_atk_3.mp3',
  voice_atk_4: 'voice_atk_4.mp3',
  voice_atk_5: 'voice_atk_5.mp3',
  voice_atk_6: 'voice_atk_6.mp3',
  voice_atk_7: 'voice_atk_7.mp3',
  voice_atk_8: 'voice_atk_8.mp3',
  voice_atk_9: 'voice_atk_9.mp3',
  voice_atk_heavy_9: 'voice_atk_heavy_9.mp3',
  voice_select_9: 'voice_select_9.mp3',
  voice_atk_12: 'voice_atk_12.mp3',
  voice_atk_heavy_12: 'voice_atk_heavy_12.mp3',
  voice_select_12: 'voice_select_12.mp3',
  voice_atk_13: 'voice_atk_13.mp3',
  voice_atk_heavy_13: 'voice_atk_heavy_13.mp3',
  voice_select_13: 'voice_select_13.mp3',
  voice_hurt_0: 'voice_hurt_0.mp3',
  voice_hurt_1: 'voice_hurt_1.mp3',
  voice_hurt_2: 'voice_hurt_2.mp3',
  voice_hurt_3: 'voice_hurt_3.mp3',
  voice_hurt_4: 'voice_hurt_4.mp3',
  voice_hurt_5: 'voice_hurt_5.mp3',
  voice_hurt_6: 'voice_hurt_6.mp3',
  voice_hurt_7: 'voice_hurt_7.mp3',
  voice_hurt_8: 'voice_hurt_8.mp3',
  voice_hurt_9: 'voice_hurt_9.mp3',
  voice_ko_9: 'voice_ko_9.mp3',
  voice_hurt_12: 'voice_hurt_12.mp3',
  voice_ko_12: 'voice_ko_12.mp3',
  voice_hurt_13: 'voice_hurt_13.mp3',
  voice_ko_13: 'voice_ko_13.mp3',
  footstep_run: 'footstep_run.mp3',
  footstep_grass: 'footstep_grass.mp3',
  footstep_wood: 'footstep_wood.mp3',
  jump: 'jump.mp3',
  land_soft: 'land_soft.mp3',
  land_heavy: 'land_heavy.mp3',
  melee_strike: 'melee_strike.mp3',
  empty_swing: 'empty_swing.mp3',
  thunder: 'thunder.mp3',
};

const SFX_KEYS = Object.keys(SFX_MANIFEST) as SfxKey[];

/** Avatars with full 5-clip dedicated voice packs (select / atk / atk_heavy / hurt / ko). */
const FULL_VOICE_AVATARS = new Set<number>([9, 12, 13]);

const SKILL_SFX_KINDS = [
  'rift_sever',
  'rift_burst',
  'phoenix_cast',
  'phoenix_impact',
  'singularity_cast',
  'singularity_burst',
  'worldroot_cast',
  'worldroot_bloom',
  'ice_cast',
  'ice_impact',
  'storm_cast',
  'storm_impact',
  'meteor_cast',
  'meteor_impact',
  'beam_charge',
  'beam_fire',
  'snare_cast',
  'snare_snap',
  'glacier_cast',
  'glacier_bloom',
  'skill_arm',
  'relic_start',
  'relic_wave_clear',
  'relic_upgrade',
] as const;

type WandVoiceKey =
  | 'wand_slow_1'
  | 'wand_slow_2'
  | 'wand_slow_3'
  | 'wand_collapse_1'
  | 'wand_collapse_2';

const WAND_SLOW_VOICE_KEYS: readonly WandVoiceKey[] = [
  'wand_slow_1',
  'wand_slow_2',
  'wand_slow_3',
];

const WAND_COLLAPSE_VOICE_KEYS: readonly WandVoiceKey[] = [
  'wand_collapse_1',
  'wand_collapse_2',
];

const WAND_VOICE_MANIFEST: Record<WandVoiceKey, string> = {
  wand_slow_1: 'wand_slow_1.mp3',
  wand_slow_2: 'wand_slow_2.mp3',
  wand_slow_3: 'wand_slow_3.mp3',
  wand_collapse_1: 'wand_collapse_1.mp3',
  wand_collapse_2: 'wand_collapse_2.mp3',
};

/**
 * ElevenLabs-generated wand vocal samples in `public/sfx/` (`wand_slow_1..3.mp3` &
 * `wand_collapse_1..2.mp3`), with automatic formant-synthesized WebAudio fallback
 * if any file is still loading or fails to decode.
 */
const ENABLED_WAND_VOICE_KEYS: readonly WandVoiceKey[] = [
  ...WAND_SLOW_VOICE_KEYS,
  ...WAND_COLLAPSE_VOICE_KEYS,
];

interface SamplePlayOptions {
  volume?: number;
  rate?: number;
  rateJitter?: number;
  pan?: number;
  panEnd?: number;
  panDuration?: number;
  delay?: number;
  lowpassHz?: number;
  highpassHz?: number;
  cooldownMs?: number;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function resolveSfxUrl(filename: string): string {
  const rawBase = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL;
  const base =
    rawBase && rawBase.length > 0 ? (rawBase.endsWith('/') ? rawBase : `${rawBase}/`) : './';
  const rel = `${base}sfx/${filename}`;
  try {
    return new URL(rel, document.baseURI || window.location.href).href;
  } catch {
    return rel;
  }
}

function createWarmDriveCurve(drive: number): Float32Array<ArrayBuffer> {
  const samples = 512;
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  const norm = Math.tanh(drive);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    curve[i] = Math.tanh(x * drive) / norm;
  }
  return curve;
}

export class RetroAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private engineBus: GainNode | null = null;
  private musicInput: GainNode | null = null;
  private musicDuck: GainNode | null = null;
  private musicFocus: BiquadFilterNode | null = null;
  private nextHeartbeat = 0;
  private nextCombatDrum = 0;
  private nextMusicNote = 0;
  private musicStep = 0;
  private combatMusicUntil = 0;

  // Upgraded dual-oscillator + harmonic boxer/sportbike engine nodes
  private engineOscSaw: OscillatorNode | null = null;
  private engineOscTri: OscillatorNode | null = null;
  private engineOscHarm: OscillatorNode | null = null;
  private engineHarmGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;
  private exhaustFilter: BiquadFilterNode | null = null;
  private exhaustGain: GainNode | null = null;

  // Dual-layer seamless sampled motorcycle engine (idle rumble + high-RPM superbike roar)
  private engineIdleSrc: AudioBufferSourceNode | null = null;
  private engineIdleGain: GainNode | null = null;
  private engineHighSrc: AudioBufferSourceNode | null = null;
  private engineHighGain: GainNode | null = null;
  private engineSampleFilter: BiquadFilterNode | null = null;
  private engineSampleGain: GainNode | null = null;
  private engineSampleReady = false;

  // Nitro whoosh + turbocharger spool whistle nodes
  private nitroFilter: BiquadFilterNode | null = null;
  private nitroGain: GainNode | null = null;
  private turboOsc: OscillatorNode | null = null;
  private turboGain: GainNode | null = null;

  // Continuous procedural weather ambience (rain patter / fog breeze / winter wind)
  private weatherFilter: BiquadFilterNode | null = null;
  private weatherGain: GainNode | null = null;
  private smoothWeatherLevel = 0;

  // Pursuit audio timers (3-star helicopter rotor beat & chasing siren cadence)
  private chopperRotorAccum = 0;
  private chopperRotorPhase = 0;
  private pursuitSirenCooldown = 0;
  private pursuitSirenAlt = false;

  private noiseBuffer: AudioBuffer | null = null;
  private pinkNoiseBuffer: AudioBuffer | null = null;
  private skillSynth: SkillAudioSynth | null = null;
  private skillSynthLoading: Promise<SkillAudioSynth | null> | null = null;

  // Lazy non-blocking studio sample bank (CC0 Freesound SFX curated via vibe-motion/sound)
  private samples = new Map<SfxKey, AudioBuffer>();
  private skillSamples = new Map<string, AudioBuffer>();
  private wandVoiceSamples = new Map<WandVoiceKey, AudioBuffer>();
  private preloadStarted = false;
  private preparationStarted = false;
  private sampleLoads = new Map<SfxKey, Promise<void>>();
  private lastPlayedMs = new Map<SfxKey, number>();
  private lastSkillPlayedMs = new Map<string, number>();
  private lastWandVoicePlayedMs = new Map<WandVoiceKey, number>();
  private lastAttackVoiceMs = -1e9;
  private lastHurtVoiceMs = -1e9;
  private lastWandBuzzMs = -1e9;
  private lastWandSlowVoiceMs = -1e9;
  private lastWandCollapseVoiceMs = -1e9;
  private lastWandSlowIdx = -1;
  private lastWandCollapseIdx = -1;
  private lastWheelOpenMs = -1e9;
  private lastWheelTickMs = -1e9;
  private lastWheelLockMs = -1e9;
  private lastWheelConfirmMs = -1e9;
  private lastWheelCloseMs = -1e9;
  private footstepParity = 1;

  private muted = false;
  private bgPaused = false;
  private initialized = false;
  private smoothRpm = 0.12;
  private smoothNitro = 0;
  private lastGear = 0;
  private lastSpeed = 0;
  private shiftDipTimer = 0;
  private crackleCooldown = 0;
  private engineSchedAccum = 0;
  private lastWeatherMode: 'none' | 'rain' | 'fog' | 'snow' = 'none';

  unlock(): void {
    if (!this.initialized) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      try {
        const ctx = new AudioCtx();
        this.ctx = ctx;

        // Studio mastering chain: sfxBus / engineBus -> masterGain -> DynamicsCompressorNode -> destination
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -12;
        comp.knee.value = 14;
        comp.ratio.value = 5.5;
        comp.attack.value = 0.003;
        comp.release.value = 0.14;
        comp.connect(ctx.destination);

        const master = ctx.createGain();
        master.gain.value = this.muted ? 0 : 0.48;
        master.connect(comp);
        this.masterGain = master;

        const sfxBus = ctx.createGain();
        sfxBus.gain.value = 0.96;
        sfxBus.connect(master);
        this.sfxBus = sfxBus;

        const engineBus = ctx.createGain();
        engineBus.gain.value = 0.84;
        engineBus.connect(master);
        this.engineBus = engineBus;

        // Music is isolated from effects so combat processing never muffles gameplay cues.
        const musicInput = ctx.createGain();
        const musicFocus = ctx.createBiquadFilter();
        musicFocus.type = 'lowpass';
        musicFocus.frequency.value = 20000;
        const musicDuck = ctx.createGain();
        musicInput.connect(musicFocus);
        musicFocus.connect(musicDuck);
        musicDuck.connect(master);
        this.musicInput = musicInput;
        this.musicFocus = musicFocus;
        this.musicDuck = musicDuck;

        // Shared 2-second white noise buffer (allocated once, reused by exhaust, nitro & procedural fallbacks)
        const sampleCount = Math.floor(ctx.sampleRate * 2.0);
        const buf = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
        const data = buf.getChannelData(0);
        for (let i = 0; i < sampleCount; i++) {
          data[i] = Math.random() * 2 - 1;
        }
        this.noiseBuffer = buf;

        // Shared 2-second warm 1/f pink noise buffer (Paul Kellet filter) for breathy vocal aspiration & cloth rustle
        const pinkBuf = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
        const pinkData = pinkBuf.getChannelData(0);
        let b0 = 0;
        let b1 = 0;
        let b2 = 0;
        let b3 = 0;
        let b4 = 0;
        let b5 = 0;
        let b6 = 0;
        for (let i = 0; i < sampleCount; i++) {
          const white = Math.random() * 2 - 1;
          b0 = 0.99886 * b0 + white * 0.0555179;
          b1 = 0.99332 * b1 + white * 0.0750759;
          b2 = 0.969 * b2 + white * 0.153852;
          b3 = 0.8665 * b3 + white * 0.3104856;
          b4 = 0.55 * b4 + white * 0.5329522;
          b5 = -0.7616 * b5 - white * 0.016898;
          const pink = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362;
          b6 = white * 0.115926;
          pinkData[i] = clamp(pink * 0.11, -0.95, 0.95);
        }
        this.pinkNoiseBuffer = pinkBuf;

        // Warm analog saturation + dual-stage tone sculpting for continuous motorcycle engine
        // oversample='none' cuts DSP CPU by ~45% on budget hardware (lowpass filter tames harmonics cleanly)
        const engineDrive = ctx.createWaveShaper();
        engineDrive.curve = createWarmDriveCurve(1.65);
        engineDrive.oversample = 'none';

        const engineFilter = ctx.createBiquadFilter();
        engineFilter.type = 'lowpass';
        engineFilter.frequency.value = 240;
        engineFilter.Q.value = 2.1;

        const engineBodyEq = ctx.createBiquadFilter();
        engineBodyEq.type = 'peaking';
        engineBodyEq.frequency.value = 220;
        engineBodyEq.Q.value = 1.1;
        engineBodyEq.gain.value = 3.2;

        const engineTame = ctx.createBiquadFilter();
        engineTame.type = 'highshelf';
        engineTame.frequency.value = 2800;
        engineTame.gain.value = -5.5;

        const engineGain = ctx.createGain();
        engineGain.gain.value = 0.001;

        engineDrive.connect(engineFilter);
        engineFilter.connect(engineBodyEq);
        engineBodyEq.connect(engineTame);
        engineTame.connect(engineGain);
        engineGain.connect(engineBus);

        // Primary boxer/sportbike sawtooth
        const saw = ctx.createOscillator();
        saw.type = 'sawtooth';
        saw.frequency.value = 50;
        const sawMix = ctx.createGain();
        sawMix.gain.value = 0.56;
        saw.connect(sawMix);
        sawMix.connect(engineDrive);

        // Warm sub-octave twin rumble (slight 0.5015 detune for authentic twin cylinder throb)
        const tri = ctx.createOscillator();
        tri.type = 'triangle';
        tri.frequency.value = 25.1;
        const triMix = ctx.createGain();
        triMix.gain.value = 0.82;
        tri.connect(triMix);
        triMix.connect(engineDrive);

        // Upper sportbike 5th-harmonic growl (swells smoothly with RPM)
        const harm = ctx.createOscillator();
        harm.type = 'sawtooth';
        harm.frequency.value = 74.8;
        const harmMix = ctx.createGain();
        harmMix.gain.value = 0.1;
        harm.connect(harmMix);
        harmMix.connect(engineDrive);

        saw.start();
        tri.start();
        harm.start();

        this.engineOscSaw = saw;
        this.engineOscTri = tri;
        this.engineOscHarm = harm;
        this.engineHarmGain = harmMix;
        this.engineFilter = engineFilter;
        this.engineGain = engineGain;

        // Subtle mechanical exhaust burble texture
        const exhaustSrc = ctx.createBufferSource();
        exhaustSrc.buffer = buf;
        exhaustSrc.loop = true;

        const exhaustFilter = ctx.createBiquadFilter();
        exhaustFilter.type = 'bandpass';
        exhaustFilter.frequency.value = 180;
        exhaustFilter.Q.value = 2.4;

        const exhaustGain = ctx.createGain();
        exhaustGain.gain.value = 0.001;

        exhaustSrc.connect(exhaustFilter);
        exhaustFilter.connect(exhaustGain);
        exhaustGain.connect(engineBus);
        exhaustSrc.start();

        this.exhaustFilter = exhaustFilter;
        this.exhaustGain = exhaustGain;

        // Continuous looping nitro jet whoosh
        const nitroSrc = ctx.createBufferSource();
        nitroSrc.buffer = buf;
        nitroSrc.loop = true;

        const nitroFilter = ctx.createBiquadFilter();
        nitroFilter.type = 'bandpass';
        nitroFilter.frequency.value = 1050;
        nitroFilter.Q.value = 1.3;

        const nitroGain = ctx.createGain();
        nitroGain.gain.value = 0;

        nitroSrc.connect(nitroFilter);
        nitroFilter.connect(nitroGain);
        nitroGain.connect(engineBus);
        nitroSrc.start();

        this.nitroFilter = nitroFilter;
        this.nitroGain = nitroGain;

        // Smooth turbocharger spool whistle on nitro (sine, subtle & non-fatiguing)
        const turboOsc = ctx.createOscillator();
        turboOsc.type = 'sine';
        turboOsc.frequency.value = 1600;
        const turboGain = ctx.createGain();
        turboGain.gain.value = 0;
        turboOsc.connect(turboGain);
        turboGain.connect(engineBus);
        turboOsc.start();

        this.turboOsc = turboOsc;
        this.turboGain = turboGain;

        // Subtle continuous weather ambience (reuses shared noise buffer, silent in clear/sunset)
        const weatherSrc = ctx.createBufferSource();
        weatherSrc.buffer = buf;
        weatherSrc.loop = true;

        const weatherFilter = ctx.createBiquadFilter();
        weatherFilter.type = 'bandpass';
        weatherFilter.frequency.value = 1200;
        weatherFilter.Q.value = 0.7;

        const weatherGain = ctx.createGain();
        weatherGain.gain.value = 0;

        weatherSrc.connect(weatherFilter);
        weatherFilter.connect(weatherGain);
        weatherGain.connect(master);
        weatherSrc.start();

        this.weatherFilter = weatherFilter;
        this.weatherGain = weatherGain;

        this.initialized = true;
      } catch {
        // Ignore browser audio errors cleanly
        return;
      }
    }

    if (this.ctx && this.ctx.state === 'suspended' && !this.muted && !this.bgPaused) {
      this.ctx.resume().catch(() => {});
    }

    if (!this.preloadStarted && this.ctx) {
      this.preloadStarted = true;
      void this.preloadSamples();
    }
  }

  /** Decode a small combat bank without creating or resuming a live AudioContext. */
  prepareSamples(): void {
    if (this.preparationStarted) return;
    const OfflineCtx = window.OfflineAudioContext ||
      (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext;
    if (!OfflineCtx) return;
    let decoder: OfflineAudioContext;
    try {
      decoder = new OfflineCtx(1, 1, 44100);
    } catch {
      return; // unlock() still loads the complete bank using its live context.
    }
    this.preparationStarted = true;
    const keys: SfxKey[] = ['swing', 'hit_punch', 'hit_bat', 'hit_chain', 'ko_impact', 'pickup'];
    void (async () => {
      // Sequential fetch/decode keeps title-screen work bounded.
      for (const key of keys) await this.loadSample(key, decoder);
    })();
  }

  private loadSample(key: SfxKey, decoder: BaseAudioContext): Promise<void> {
    if (this.samples.has(key)) return Promise.resolve();
    const pending = this.sampleLoads.get(key);
    if (pending) return pending;
    const load = (async () => {
      try {
        const res = await fetch(resolveSfxUrl(SFX_MANIFEST[key]), { cache: 'force-cache' });
        if (!res.ok) return;
        const decoded = await decoder.decodeAudioData(await res.arrayBuffer());
        this.samples.set(key, decoded);
        if (key === 'engine_idle' || key === 'engine_high') this.startSampledEngineIfReady();
      } catch {
        // unlock() can retry, and procedural SFX remain available.
      }
    })();
    this.sampleLoads.set(key, load);
    void load.then(() => this.sampleLoads.delete(key));
    return load;
  }

  private async preloadSamples(): Promise<void> {
    const ctx = this.ctx;
    if (!ctx) return;

    await Promise.allSettled(
      SFX_KEYS.map(async (key) => {
        await this.loadSample(key, ctx);
        // An offline preparation may have failed; retry with the live decoder.
        if (!this.samples.has(key)) await this.loadSample(key, ctx);
      })
    );

    // Load the 24 elemental skill & relic samples asynchronously right after core SFX
    void this.preloadSkillSamples();
    // Optionally preload ElevenLabs wand vocal MP3s when enabled in ENABLED_WAND_VOICE_KEYS
    void this.preloadWandVoiceSamples();
  }

  private async preloadWandVoiceSamples(
    keys: readonly WandVoiceKey[] = ENABLED_WAND_VOICE_KEYS
  ): Promise<void> {
    const ctx = this.ctx;
    if (!ctx || keys.length === 0) return;

    await Promise.allSettled(
      keys.map(async (key) => {
        if (this.wandVoiceSamples.has(key)) return;
        try {
          const res = await fetch(resolveSfxUrl(WAND_VOICE_MANIFEST[key]), {
            cache: 'force-cache',
          });
          if (!res.ok) return;
          const raw = await res.arrayBuffer();
          if (!this.ctx) return;
          const decoded = await this.ctx.decodeAudioData(raw.slice(0));
          this.wandVoiceSamples.set(key, decoded);
        } catch {
          // Silently retain formant-synthesized WebAudio voice fallback
        }
      })
    );
  }

  private async preloadSkillSamples(): Promise<void> {
    const ctx = this.ctx;
    if (!ctx) return;
    await Promise.allSettled(
      SKILL_SFX_KINDS.map(async (kind) => {
        try {
          const res = await fetch(resolveSfxUrl(`skill_${kind}.mp3`), { cache: 'force-cache' });
          if (!res.ok) return;
          const raw = await res.arrayBuffer();
          if (!this.ctx) return;
          const decoded = await this.ctx.decodeAudioData(raw.slice(0));
          this.skillSamples.set(kind, decoded);
        } catch {
          // Retain procedural SkillAudioSynth fallback cleanly
        }
      })
    );
  }

  private startSampledEngineIfReady(): void {
    if (this.engineSampleReady || !this.ctx || !this.engineBus) return;
    const idleBuf = this.samples.get('engine_idle');
    const highBuf = this.samples.get('engine_high');
    if (!idleBuf || !highBuf) return;

    try {
      const ctx = this.ctx;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 720;
      filter.Q.value = 0.85;

      const master = ctx.createGain();
      master.gain.value = 0.001;
      filter.connect(master);
      master.connect(this.engineBus);

      const createLoopNode = (buf: AudioBuffer): [AudioBufferSourceNode, GainNode] => {
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        const g = ctx.createGain();
        g.gain.value = 0;
        src.connect(g);
        g.connect(filter);

        // Both engine loops are strictly periodic with period=2.5s and +/-0.20s guard bands
        // to eliminate MP3 encoder padding clicks across browsers.
        const period = 2.5;
        const startOffset = 0.2;
        if (buf.duration > startOffset + period + 0.05) {
          src.loopStart = startOffset;
          src.loopEnd = startOffset + period;
          src.start(0, startOffset);
        } else {
          src.start(0);
        }
        return [src, g];
      };

      const [idleSrc, idleGain] = createLoopNode(idleBuf);
      const [highSrc, highGain] = createLoopNode(highBuf);
      idleGain.gain.value = 1;

      this.engineIdleSrc = idleSrc;
      this.engineIdleGain = idleGain;
      this.engineHighSrc = highSrc;
      this.engineHighGain = highGain;
      this.engineSampleFilter = filter;
      this.engineSampleGain = master;
      this.engineSampleReady = true;
    } catch {
      // Retain procedural engine fallback on any Web Audio scheduling error
    }
  }

  getSampleStatus(): { loaded: number; total: number; keys: string[] } {
    return {
      loaded: this.samples.size,
      total: SFX_KEYS.length,
      keys: Array.from(this.samples.keys()),
    };
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.48, now, 0.015);
      if (muted) {
        if (this.ctx.state === 'running') {
          this.ctx.suspend().catch(() => {});
        }
      } else if (!this.bgPaused && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
    }
  }

  setBackgroundPaused(paused: boolean): void {
    this.bgPaused = paused;
    if (!this.ctx) return;
    if (paused) {
      if (this.ctx.state === 'running') {
        this.ctx.suspend().catch(() => {});
      }
    } else if (!this.muted && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  setSuspended(suspended: boolean): void {
    this.setBackgroundPaused(suspended);
  }

  isMuted(): boolean {
    return this.muted;
  }

  private playExhaustCrackle(intensity: number): void {
    if (!this.canPlaySfx() || !this.ctx || !this.engineBus || !this.noiseBuffer) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const burstCount = intensity > 0.7 ? 2 : 1;

    for (let i = 0; i < burstCount; i++) {
      const t = now + i * (0.032 + Math.random() * 0.02);
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(260 + Math.random() * 240, t);
      bp.Q.value = 1.9;

      const g = ctx.createGain();
      const peak = clamp(0.065 + intensity * 0.075, 0.05, 0.14);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(peak, t + 0.005);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.048);

      src.connect(bp);
      bp.connect(g);
      g.connect(this.engineBus);
      src.start(t, Math.random() * 1.4, 0.055);
    }
  }

  updateEngine(speed: number, nitro: boolean, crashed: boolean, dt: number): void {
    if (!this.initialized || this.muted || this.bgPaused || !this.ctx || this.ctx.state !== 'running') {
      return;
    }
    if (
      !this.engineOscSaw ||
      !this.engineOscTri ||
      !this.engineOscHarm ||
      !this.engineHarmGain ||
      !this.engineFilter ||
      !this.engineGain ||
      !this.exhaustFilter ||
      !this.exhaustGain ||
      !this.nitroFilter ||
      !this.nitroGain ||
      !this.turboOsc ||
      !this.turboGain
    ) {
      return;
    }

    const step = dt > 0.05 ? 0.05 : dt < 0.001 ? 0.001 : dt;
    const clampedSpeed = Math.max(0, speed);
    const decelRate = (this.lastSpeed - clampedSpeed) / step;

    // Compute 5-gear arcade RPM step curve
    let gear = 0;
    for (let g = 0; g < 5; g++) {
      if (clampedSpeed >= GEAR_BOUNDS[g]) {
        gear = g;
      }
    }

    if (this.crackleCooldown > 0) this.crackleCooldown = Math.max(0, this.crackleCooldown - step);
    if (this.shiftDipTimer > 0) this.shiftDipTimer = Math.max(0, this.shiftDipTimer - step);

    // Trigger crisp exhaust crackle + momentary RPM shift dip on upshift or hard throttle-off decel
    if (!crashed && this.crackleCooldown <= 0) {
      if (gear > this.lastGear && clampedSpeed > 15) {
        this.shiftDipTimer = 0.075;
        this.crackleCooldown = 0.22;
        this.playExhaustCrackle(0.55 + gear * 0.1);
      } else if (decelRate > 16 && clampedSpeed > 22) {
        this.crackleCooldown = 0.28;
        this.playExhaustCrackle(clamp(decelRate / 35, 0.35, 0.85));
      }
    }
    this.lastGear = gear;
    this.lastSpeed = clampedSpeed;

    const gMin = GEAR_BOUNDS[gear];
    const gMax = GEAR_BOUNDS[gear + 1];
    const gearFrac = clamp((clampedSpeed - gMin) / Math.max(1, gMax - gMin), 0, 1);

    const floorRpm = gear === 0 ? 0.11 : 0.36 + gear * 0.055;
    let targetRpm = crashed ? 0.06 : floorRpm + gearFrac * (0.98 - floorRpm);
    if (this.shiftDipTimer > 0 && !crashed) {
      targetRpm *= 0.87;
    }
    if (nitro && !crashed) {
      targetRpm = Math.min(1.24, targetRpm + 0.22);
    }

    // Smooth shift dip & responsive throttle
    const rpmRate = targetRpm < this.smoothRpm ? 10.5 : 14.5;
    this.smoothRpm += (targetRpm - this.smoothRpm) * Math.min(1, step * rpmRate);

    const targetNitro = nitro && !crashed ? 1 : 0;
    this.smoothNitro += (targetNitro - this.smoothNitro) * Math.min(1, step * 9.5);

    // Throttle Web Audio automation scheduling to ~30Hz (setTargetAtTime interpolates smoothly at audio rate!)
    this.engineSchedAccum += step;
    if (this.engineSchedAccum < 0.032) {
      return;
    }
    this.engineSchedAccum = 0;

    const now = this.ctx.currentTime;
    if (
      this.engineSampleReady &&
      this.engineIdleSrc &&
      this.engineIdleGain &&
      this.engineHighSrc &&
      this.engineHighGain &&
      this.engineSampleFilter &&
      this.engineSampleGain
    ) {
      // Smoothly crossfade from synth fallback to dual-layer real motorcycle engine recordings
      this.engineGain.gain.setTargetAtTime(0.0001, now, 0.08);
      this.exhaustGain.gain.setTargetAtTime(0.0001, now, 0.08);

      const rpm = clamp(this.smoothRpm, 0.05, 1.25);
      const blend = clamp((rpm - 0.24) / 0.56, 0, 1);
      const idleWeight = Math.cos(blend * Math.PI * 0.5);
      const highWeight = Math.sin(blend * Math.PI * 0.5);

      const idleRate = clamp(0.78 + rpm * 0.78, 0.72, 1.8);
      const highRate = clamp(0.68 + rpm * 0.64 + this.smoothNitro * 0.14, 0.65, 1.72);
      this.engineIdleSrc.playbackRate.setTargetAtTime(idleRate, now, 0.03);
      this.engineHighSrc.playbackRate.setTargetAtTime(highRate, now, 0.03);

      this.engineIdleGain.gain.setTargetAtTime(idleWeight, now, 0.04);
      this.engineHighGain.gain.setTargetAtTime(highWeight, now, 0.04);

      const sampleCutoff = crashed ? 360 : 620 + rpm * 2900 + this.smoothNitro * 1650;
      this.engineSampleFilter.frequency.setTargetAtTime(sampleCutoff, now, 0.03);

      const sampleMaster = crashed
        ? 0.022
        : 0.19 + Math.min(1, clampedSpeed / 58) * 0.23 + this.smoothNitro * 0.08;
      this.engineSampleGain.gain.setTargetAtTime(sampleMaster, now, 0.035);
    } else {
      const baseFreq = 46 + this.smoothRpm * 158;
      this.engineOscSaw.frequency.setTargetAtTime(baseFreq, now, 0.02);
      this.engineOscTri.frequency.setTargetAtTime(baseFreq * 0.5015, now, 0.02);
      this.engineOscHarm.frequency.setTargetAtTime(baseFreq * 1.497, now, 0.02);

      // 5th-harmonic sportbike bite blooms naturally at mid/high RPM
      const harmMix = crashed ? 0.03 : 0.07 + clamp(this.smoothRpm, 0, 1.2) * 0.19;
      this.engineHarmGain.gain.setTargetAtTime(harmMix, now, 0.03);

      const cutoff = 210 + this.smoothRpm * 1180 + this.smoothNitro * 540;
      this.engineFilter.frequency.setTargetAtTime(cutoff, now, 0.025);

      const gainTarget = crashed
        ? 0.022
        : 0.078 + Math.min(1, clampedSpeed / 58) * 0.095 + this.smoothNitro * 0.035;
      this.engineGain.gain.setTargetAtTime(gainTarget, now, 0.03);

      // Mechanical exhaust rumble texture
      this.exhaustFilter.frequency.setTargetAtTime(145 + this.smoothRpm * 270, now, 0.03);
      this.exhaustGain.gain.setTargetAtTime(
        crashed ? 0.008 : 0.024 + clamp(this.smoothRpm, 0, 1.1) * 0.038,
        now,
        0.03
      );
    }

    // Nitro jet air whoosh + smooth turbocharger spool whistle
    this.nitroFilter.frequency.setTargetAtTime(920 + this.smoothRpm * 760, now, 0.03);
    this.nitroGain.gain.setTargetAtTime(this.smoothNitro * 0.19, now, 0.03);

    this.turboOsc.frequency.setTargetAtTime(1480 + this.smoothRpm * 1180 + this.smoothNitro * 320, now, 0.04);
    this.turboGain.gain.setTargetAtTime(this.smoothNitro * 0.028, now, 0.04);
  }

  updateWeatherAmbience(mode: 'none' | 'rain' | 'fog' | 'snow', level: number, dt: number): void {
    if (
      !this.initialized ||
      this.muted ||
      this.bgPaused ||
      !this.ctx ||
      this.ctx.state !== 'running' ||
      !this.weatherFilter ||
      !this.weatherGain
    ) {
      return;
    }

    const step = dt > 0.05 ? 0.05 : dt < 0.001 ? 0.001 : dt;
    const targetLevel = mode === 'none' ? 0 : clamp(level, 0, 1);

    // Short-circuit Web Audio scheduling when completely silent & unchanged
    if (targetLevel === 0 && this.smoothWeatherLevel < 0.001 && this.lastWeatherMode === 'none') {
      return;
    }

    this.smoothWeatherLevel += (targetLevel - this.smoothWeatherLevel) * Math.min(1, step * 3.0);
    if (targetLevel === 0 && this.smoothWeatherLevel < 0.001) {
      this.smoothWeatherLevel = 0;
      this.lastWeatherMode = 'none';
      this.weatherGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
      return;
    }
    this.lastWeatherMode = mode;

    const now = this.ctx.currentTime;
    const freq = mode === 'rain' ? 1450 : mode === 'snow' ? 680 : 340;
    const q = mode === 'rain' ? 0.55 : mode === 'snow' ? 1.15 : 1.6;
    const gainScale = mode === 'rain' ? 0.052 : mode === 'snow' ? 0.03 : 0.022;

    this.weatherFilter.frequency.setTargetAtTime(freq, now, 0.12);
    this.weatherFilter.Q.setTargetAtTime(q, now, 0.12);
    this.weatherGain.gain.setTargetAtTime(this.smoothWeatherLevel * gainScale, now, 0.1);
  }

  playThunder(intensity = 0.75): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    const lvl = clamp(intensity, 0.35, 1.0);
    if (
      this.playSample('thunder', {
        volume: 0.34 + lvl * 0.36,
        rate: 0.94 + (1 - lvl) * 0.08,
        rateJitter: 0.06,
        pan: (Math.random() * 2 - 1) * 0.45,
        lowpassHz: 1800 + lvl * 2400,
        cooldownMs: 900,
      })
    ) {
      this.playSubPunch(82, 26, 0.42, 0.16 * lvl);
      return;
    }

    if (!this.noiseBuffer) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    // Distant rolling low-pass thunder rumble
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(340 + lvl * 220, now);
    lp.frequency.exponentialRampToValueAtTime(68, now + 1.45);
    lp.Q.value = 1.4;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.28 * lvl, now + 0.045);
    g.gain.linearRampToValueAtTime(0.18 * lvl, now + 0.28);
    g.gain.exponentialRampToValueAtTime(0.001, now + 1.5);

    src.connect(lp);
    lp.connect(g);
    g.connect(this.sfxBus);
    src.start(now, Math.random() * 0.4, 1.55);

    // Subtle deep sub-bass crack
    this.playSubPunch(92, 28, 0.48, 0.22 * lvl);
  }

  private canPlaySfx(): boolean {
    return (
      this.initialized &&
      !this.muted &&
      !this.bgPaused &&
      this.ctx !== null &&
      this.masterGain !== null &&
      this.sfxBus !== null &&
      this.ctx.state === 'running'
    );
  }

  private playSample(key: SfxKey, opts: SamplePlayOptions = {}): boolean {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return false;
    const buffer = this.samples.get(key);
    if (!buffer) return false;

    const cooldown = opts.cooldownMs ?? 32;
    const perfNow = performance.now();
    const prev = this.lastPlayedMs.get(key) ?? -1e9;
    if (perfNow - prev < cooldown) return true;
    this.lastPlayedMs.set(key, perfNow);

    const ctx = this.ctx;
    const startAt = ctx.currentTime + (opts.delay ?? 0);
    const src = ctx.createBufferSource();
    src.buffer = buffer;

    const baseRate = opts.rate ?? 1.0;
    const jitter = opts.rateJitter ?? 0.05;
    const rate = baseRate * (1 + (Math.random() * 2 - 1) * jitter);
    src.playbackRate.setValueAtTime(clamp(rate, 0.45, 2.2), startAt);

    let tail: AudioNode = src;

    if (opts.highpassHz) {
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(opts.highpassHz, startAt);
      tail.connect(hp);
      tail = hp;
    }

    if (opts.lowpassHz) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(opts.lowpassHz, startAt);
      tail.connect(lp);
      tail = lp;
    }

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(opts.volume ?? 0.72, startAt);
    tail.connect(gain);
    tail = gain;

    if (typeof ctx.createStereoPanner === 'function' && (opts.pan !== undefined || opts.panEnd !== undefined)) {
      const panner = ctx.createStereoPanner();
      const startPan = clamp(opts.pan ?? 0, -1, 1);
      panner.pan.setValueAtTime(startPan, startAt);
      if (opts.panEnd !== undefined) {
        const dur = opts.panDuration ?? Math.max(0.15, buffer.duration / Math.max(0.5, rate));
        panner.pan.linearRampToValueAtTime(clamp(opts.panEnd, -1, 1), startAt + dur);
      }
      tail.connect(panner);
      tail = panner;
    }

    tail.connect(this.sfxBus);
    src.start(startAt);
    return true;
  }

  private playSubPunch(startHz: number, endHz: number, dur: number, vol: number, delay = 0): void {
    if (!this.ctx || !this.sfxBus) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(startHz, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endHz), t + dur);

    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur + 0.02);

    osc.connect(g);
    g.connect(this.sfxBus);
    osc.start(t);
    osc.stop(t + dur + 0.03);
  }

  private playKoFanfare(): void {
    if (!this.ctx || !this.sfxBus) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const notes = [330, 440, 659.25];
    for (let i = 0; i < notes.length; i++) {
      const t = now + 0.045 + i * 0.06;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(notes[i], t);

      const over = ctx.createOscillator();
      over.type = 'square';
      over.frequency.setValueAtTime(notes[i], t);

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(2200, t);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.16, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.17);

      osc.connect(lp);
      over.connect(lp);
      lp.connect(g);
      g.connect(this.sfxBus);
      osc.start(t);
      over.start(t);
      osc.stop(t + 0.18);
      over.stop(t + 0.18);
    }
  }

  playSelectVoice(avatarIdx?: number): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    const rawAv =
      avatarIdx !== undefined && Number.isFinite(avatarIdx) ? Math.floor(avatarIdx) : -1;
    if (
      FULL_VOICE_AVATARS.has(rawAv) &&
      this.playSample(`voice_select_${rawAv}` as SfxKey, {
        volume: 0.9,
        rate: 1.0,
        rateJitter: 0.02,
        cooldownMs: 300,
      })
    ) {
      return;
    }
    this.playAttackVoice(false, avatarIdx);
  }

  playAttackVoice(heavy = false, avatarIdx?: number): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    const nowMs = performance.now();
    if (nowMs - this.lastAttackVoiceMs < 320) return;
    this.lastAttackVoiceMs = nowMs;

    const rawAv =
      avatarIdx !== undefined && Number.isFinite(avatarIdx) ? Math.floor(avatarIdx) : -1;
    const hasFullPack = FULL_VOICE_AVATARS.has(rawAv);
    const validAvatar = hasFullPack || (rawAv >= 0 && rawAv <= 9) ? rawAv : -1;

    const key: SfxKey = hasFullPack
      ? ((heavy ? `voice_atk_heavy_${rawAv}` : `voice_atk_${rawAv}`) as SfxKey)
      : validAvatar >= 0
        ? (`voice_atk_${validAvatar}` as SfxKey)
        : heavy
          ? Math.random() < 0.72
            ? 'attack_grunt_2'
            : 'attack_grunt_1'
          : Math.random() < 0.65
            ? 'attack_grunt_1'
            : 'attack_grunt_2';

    if (
      this.playSample(key, {
        volume: hasFullPack ? (heavy ? 0.88 : 0.82) : heavy ? 0.8 : 0.72,
        rate: hasFullPack ? 1.0 : heavy ? 0.96 : 1.02,
        rateJitter: hasFullPack ? 0.035 : 0.055,
        pan: (Math.random() * 2 - 1) * 0.14,
        delay: 0.012,
        cooldownMs: 260,
      })
    ) {
      return;
    }

    // Fallback to generic grunt if avatar-specific clip is still loading
    if (
      validAvatar >= 0 &&
      this.playSample(heavy ? 'attack_grunt_2' : 'attack_grunt_1', {
        volume: heavy ? 0.76 : 0.68,
        rate: heavy ? 0.98 : 1.02,
        rateJitter: 0.06,
        pan: (Math.random() * 2 - 1) * 0.14,
        delay: 0.012,
        cooldownMs: 260,
      })
    ) {
      return;
    }

    // Subtle procedural breath-exertion fallback
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(heavy ? 210 : 250, now);
    osc.frequency.exponentialRampToValueAtTime(115, now + 0.12);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(740, now);
    bp.Q.value = 2.2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.18, now + 0.018);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    osc.connect(bp);
    bp.connect(g);
    g.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.14);
  }

  playHurtVoice(ko = false, isEnemy = false, avatarIdx?: number): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    const nowMs = performance.now();
    const minGap = ko ? 240 : isEnemy ? 220 : 260;
    if (nowMs - this.lastHurtVoiceMs < minGap) return;
    this.lastHurtVoiceMs = nowMs;

    const rawAv =
      avatarIdx !== undefined && Number.isFinite(avatarIdx) ? Math.floor(avatarIdx) : -1;
    const hasFullPack = FULL_VOICE_AVATARS.has(rawAv);
    const validAvatar = hasFullPack || (rawAv >= 0 && rawAv <= 9) ? rawAv : -1;

    const key: SfxKey = hasFullPack
      ? ((ko ? `voice_ko_${rawAv}` : `voice_hurt_${rawAv}`) as SfxKey)
      : validAvatar >= 0
        ? (`voice_hurt_${validAvatar}` as SfxKey)
        : ko
          ? 'hurt_ko'
          : Math.random() < 0.52
            ? 'hurt_grunt_1'
            : 'hurt_grunt_2';

    const volume = hasFullPack
      ? ko
        ? isEnemy
          ? 0.68
          : 0.92
        : isEnemy
          ? 0.6
          : 0.85
      : ko
        ? isEnemy
          ? 0.62
          : 0.88
        : isEnemy
          ? 0.54
          : 0.8;
    // Keep dedicated full-pack KO voices natural; pitch-drop legacy single-clip KO fallbacks
    const baseRate = hasFullPack
      ? isEnemy
        ? 1.03
        : 1.0
      : validAvatar >= 0
        ? ko
          ? isEnemy
            ? 0.92
            : 0.86
          : isEnemy
            ? 1.06
            : 1.0
        : isEnemy
          ? 1.07
          : 1.0;

    if (
      this.playSample(key, {
        volume,
        rate: baseRate,
        rateJitter: hasFullPack ? 0.03 : 0.055,
        pan: isEnemy ? (Math.random() * 2 - 1) * 0.34 : 0,
        delay: 0.025,
        cooldownMs: 200,
      })
    ) {
      return;
    }

    // Fallback to generic hurt clip if avatar-specific clip is still loading
    if (
      validAvatar >= 0 &&
      this.playSample(ko ? 'hurt_ko' : 'hurt_grunt_1', {
        volume,
        rate: isEnemy ? 1.07 : 1.0,
        rateJitter: 0.06,
        pan: isEnemy ? (Math.random() * 2 - 1) * 0.34 : 0,
        delay: 0.025,
        cooldownMs: 200,
      })
    ) {
      return;
    }

    // Subtle procedural hurt grunt fallback
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(ko ? 235 : 195, now);
    osc.frequency.exponentialRampToValueAtTime(ko ? 82 : 108, now + (ko ? 0.34 : 0.16));
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(560, now);
    bp.Q.value = 2.0;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(isEnemy ? 0.14 : 0.22, now + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, now + (ko ? 0.36 : 0.18));
    osc.connect(bp);
    bp.connect(g);
    g.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + (ko ? 0.38 : 0.19));
  }

  private playWandMotorBuzz(opts: {
    delay?: number;
    duration: number;
    pitchStops: ReadonlyArray<readonly [number, number]>;
    lfoStops: ReadonlyArray<readonly [number, number]>;
    pitchWobbleHz: number;
    amDepth: number;
    filterStartHz: number;
    filterPeakHz: number;
    filterEndHz: number;
    filterQ: number;
    gainPeak: number;
    pan: number;
    pulseSwells?: ReadonlyArray<readonly [number, number]>;
  }): void {
    if (!this.ctx || !this.sfxBus) return;
    const ctx = this.ctx;
    const start = ctx.currentTime + (opts.delay ?? 0);
    const dur = Math.max(0.12, opts.duration);
    const end = start + dur;
    const stopAt = end + 0.03;

    const firstPitch = Math.max(40, opts.pitchStops[0]?.[1] ?? 118);
    const firstLfo = Math.max(8, opts.lfoStops[0]?.[1] ?? 28);

    // Core electric motor stack: detuned sawtooth + triangle (+3 Hz) + subtle 2nd harmonic
    const oscSaw = ctx.createOscillator();
    oscSaw.type = 'sawtooth';
    oscSaw.frequency.setValueAtTime(firstPitch, start);

    const oscTri = ctx.createOscillator();
    oscTri.type = 'triangle';
    oscTri.frequency.setValueAtTime(firstPitch + 3.0, start);

    const oscHarm = ctx.createOscillator();
    oscHarm.type = 'triangle';
    oscHarm.frequency.setValueAtTime(firstPitch * 2.0, start);

    for (let i = 1; i < opts.pitchStops.length; i++) {
      const [frac, hz] = opts.pitchStops[i];
      const t = start + dur * clamp(frac, 0.02, 1);
      const safeHz = Math.max(40, hz);
      oscSaw.frequency.exponentialRampToValueAtTime(safeHz, t);
      oscTri.frequency.exponentialRampToValueAtTime(safeHz + 3.0, t);
      oscHarm.frequency.exponentialRampToValueAtTime(safeHz * 2.0, t);
    }

    const sawGain = ctx.createGain();
    sawGain.gain.value = 0.56;
    const triGain = ctx.createGain();
    triGain.gain.value = 0.58;
    const harmGain = ctx.createGain();
    harmGain.gain.value = 0.24;

    const motorMix = ctx.createGain();
    motorMix.gain.value = 1.0;

    // Warm plastic/silicone casing resonant lowpass + body warmth (never a harsh chiptune beep)
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(opts.filterStartHz, start);
    lp.frequency.exponentialRampToValueAtTime(opts.filterPeakHz, start + dur * 0.36);
    lp.frequency.exponentialRampToValueAtTime(opts.filterEndHz, end);
    lp.Q.value = opts.filterQ;

    const bodyEq = ctx.createBiquadFilter();
    bodyEq.type = 'peaking';
    bodyEq.frequency.setValueAtTime(240, start);
    bodyEq.Q.value = 1.6;
    bodyEq.gain.value = 3.5;

    // Rapid mechanical motor flutter LFO (26-32 Hz): modulates both AM tremolo & ±6 Hz pitch wobble
    const lfoOsc = ctx.createOscillator();
    lfoOsc.type = 'sine';
    lfoOsc.frequency.setValueAtTime(firstLfo, start);
    for (let i = 1; i < opts.lfoStops.length; i++) {
      const [frac, hz] = opts.lfoStops[i];
      lfoOsc.frequency.linearRampToValueAtTime(Math.max(8, hz), start + dur * clamp(frac, 0.02, 1));
    }

    const lfoPitchGain = ctx.createGain();
    lfoPitchGain.gain.value = opts.pitchWobbleHz;
    const lfoHarmPitchGain = ctx.createGain();
    lfoHarmPitchGain.gain.value = opts.pitchWobbleHz * 2.0;

    lfoOsc.connect(lfoPitchGain);
    lfoPitchGain.connect(oscSaw.frequency);
    lfoPitchGain.connect(oscTri.frequency);
    lfoOsc.connect(lfoHarmPitchGain);
    lfoHarmPitchGain.connect(oscHarm.frequency);

    const amDepth = clamp(opts.amDepth, 0.05, 0.42);
    const amGain = ctx.createGain();
    amGain.gain.setValueAtTime(1.0 - amDepth, start);
    const lfoAmpGain = ctx.createGain();
    lfoAmpGain.gain.value = amDepth;
    lfoOsc.connect(lfoAmpGain);
    lfoAmpGain.connect(amGain.gain);

    // Overall macro envelope with optional subtle "嗡—嗡—嗡—" pulse swells
    const envGain = ctx.createGain();
    envGain.gain.setValueAtTime(0.001, start);
    envGain.gain.linearRampToValueAtTime(opts.gainPeak, start + 0.022);
    if (opts.pulseSwells && opts.pulseSwells.length > 0) {
      for (let i = 0; i < opts.pulseSwells.length; i++) {
        const [frac, mult] = opts.pulseSwells[i];
        envGain.gain.linearRampToValueAtTime(
          Math.max(0.002, opts.gainPeak * mult),
          start + dur * clamp(frac, 0.06, 0.94)
        );
      }
    }
    envGain.gain.exponentialRampToValueAtTime(0.0001, end);
    envGain.gain.linearRampToValueAtTime(0, end + 0.015);

    oscSaw.connect(sawGain);
    oscTri.connect(triGain);
    oscHarm.connect(harmGain);
    sawGain.connect(motorMix);
    triGain.connect(motorMix);
    harmGain.connect(motorMix);
    motorMix.connect(lp);
    lp.connect(bodyEq);
    bodyEq.connect(amGain);
    amGain.connect(envGain);

    let panner: StereoPannerNode | null = null;
    if (typeof ctx.createStereoPanner === 'function') {
      panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(clamp(opts.pan, -1, 1), start);
      envGain.connect(panner);
      panner.connect(this.sfxBus);
    } else {
      envGain.connect(this.sfxBus);
    }

    oscSaw.onended = () => {
      try {
        oscSaw.disconnect();
        oscTri.disconnect();
        oscHarm.disconnect();
        lfoOsc.disconnect();
        sawGain.disconnect();
        triGain.disconnect();
        harmGain.disconnect();
        motorMix.disconnect();
        lp.disconnect();
        bodyEq.disconnect();
        lfoPitchGain.disconnect();
        lfoHarmPitchGain.disconnect();
        lfoAmpGain.disconnect();
        amGain.disconnect();
        envGain.disconnect();
        panner?.disconnect();
      } catch {
        // Ignore already-disconnected nodes
      }
    };

    oscSaw.start(start);
    oscTri.start(start);
    oscHarm.start(start);
    lfoOsc.start(start);
    oscSaw.stop(stopAt);
    oscTri.stop(stopAt);
    oscHarm.stop(stopAt);
    lfoOsc.stop(stopAt);
  }

  private playWandSwingBuzz(pan: number): void {
    if (!this.ctx || !this.sfxBus) return;
    const perfNow = performance.now();
    if (perfNow - this.lastWandBuzzMs < 55) return;
    this.lastWandBuzzMs = perfNow;

    // Unmistakable comical electric wand massager "嗡—嗡—嗡—" rev-up/rev-down buzz
    this.playWandMotorBuzz({
      duration: 0.42,
      pitchStops: [
        [0, 108],
        [0.32, 148],
        [0.68, 126],
        [1.0, 112],
      ],
      lfoStops: [
        [0, 26],
        [0.35, 32],
        [1.0, 27],
      ],
      pitchWobbleHz: 6.0,
      amDepth: 0.28,
      filterStartHz: 460,
      filterPeakHz: 600,
      filterEndHz: 480,
      filterQ: 2.5,
      gainPeak: 0.56,
      pan,
      pulseSwells: [
        [0.24, 0.82],
        [0.45, 1.05],
        [0.68, 0.78],
        [0.84, 0.92],
      ],
    });

    // Subtle soft air whoosh behind the buzzing motor so swings feel kinetic
    if (this.noiseBuffer) {
      const ctx = this.ctx;
      const now = ctx.currentTime;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(760, now);
      bp.frequency.exponentialRampToValueAtTime(320, now + 0.13);
      bp.Q.value = 1.4;

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.09, now + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.14);

      src.connect(bp);
      bp.connect(g);
      g.connect(this.sfxBus);
      src.onended = () => {
        try {
          src.disconnect();
          bp.disconnect();
          g.disconnect();
        } catch {
          // Ignore already-disconnected nodes
        }
      };
      src.start(now, Math.random() * 1.2, 0.15);
    }
  }

  private playWandHitBuzz(pan: number): void {
    if (!this.ctx || !this.sfxBus) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    // 1) Punchy rubbery silicone tap (zero harsh KO blast; blends cleanly with vocal reaction)
    const bonkOsc = ctx.createOscillator();
    bonkOsc.type = 'triangle';
    bonkOsc.frequency.setValueAtTime(330, now);
    bonkOsc.frequency.exponentialRampToValueAtTime(126, now + 0.04);
    bonkOsc.frequency.exponentialRampToValueAtTime(178, now + 0.072);
    bonkOsc.frequency.exponentialRampToValueAtTime(94, now + 0.115);

    const bonkSub = ctx.createOscillator();
    bonkSub.type = 'sine';
    bonkSub.frequency.setValueAtTime(215, now);
    bonkSub.frequency.exponentialRampToValueAtTime(92, now + 0.085);

    const bonkLp = ctx.createBiquadFilter();
    bonkLp.type = 'lowpass';
    bonkLp.frequency.setValueAtTime(1080, now);
    bonkLp.Q.value = 2.0;

    const bonkGain = ctx.createGain();
    bonkGain.gain.setValueAtTime(0.0001, now);
    bonkGain.gain.linearRampToValueAtTime(0.34, now + 0.005);
    bonkGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.115);
    bonkGain.gain.linearRampToValueAtTime(0, now + 0.125);

    bonkOsc.connect(bonkLp);
    bonkSub.connect(bonkLp);
    bonkLp.connect(bonkGain);

    let bonkPanner: StereoPannerNode | null = null;
    if (typeof ctx.createStereoPanner === 'function') {
      bonkPanner = ctx.createStereoPanner();
      bonkPanner.pan.setValueAtTime(clamp(pan, -1, 1), now);
      bonkGain.connect(bonkPanner);
      bonkPanner.connect(this.sfxBus);
    } else {
      bonkGain.connect(this.sfxBus);
    }

    bonkOsc.onended = () => {
      try {
        bonkOsc.disconnect();
        bonkSub.disconnect();
        bonkLp.disconnect();
        bonkGain.disconnect();
        bonkPanner?.disconnect();
      } catch {
        // Ignore already-disconnected nodes
      }
    };

    bonkOsc.start(now);
    bonkSub.start(now);
    bonkOsc.stop(now + 0.135);
    bonkSub.stop(now + 0.135);

    // Light silicone rubber slap transient
    if (this.noiseBuffer) {
      const slapSrc = ctx.createBufferSource();
      slapSrc.buffer = this.noiseBuffer;
      const slapBp = ctx.createBiquadFilter();
      slapBp.type = 'bandpass';
      slapBp.frequency.setValueAtTime(960, now);
      slapBp.Q.value = 1.5;
      const slapGain = ctx.createGain();
      slapGain.gain.setValueAtTime(0.0001, now);
      slapGain.gain.linearRampToValueAtTime(0.16, now + 0.003);
      slapGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.044);
      slapGain.gain.linearRampToValueAtTime(0, now + 0.05);
      slapSrc.connect(slapBp);
      slapBp.connect(slapGain);
      slapGain.connect(this.sfxBus);
      slapSrc.onended = () => {
        try {
          slapSrc.disconnect();
          slapBp.disconnect();
          slapGain.disconnect();
        } catch {
          // Ignore already-disconnected nodes
        }
      };
      slapSrc.start(now, Math.random() * 1.2, 0.056);
    }

    this.playSubPunch(138, 52, 0.08, 0.16);

    // 2) Clean electric silicone tingle buzz (compact & lively so formant vocals shine through)
    this.playWandMotorBuzz({
      delay: 0.008,
      duration: 0.24,
      pitchStops: [
        [0, 148],
        [0.34, 206],
        [0.72, 168],
        [1.0, 136],
      ],
      lfoStops: [
        [0, 32],
        [0.45, 38],
        [1.0, 30],
      ],
      pitchWobbleHz: 6.5,
      amDepth: 0.28,
      filterStartHz: 540,
      filterPeakHz: 740,
      filterEndHz: 500,
      filterQ: 2.3,
      gainPeak: 0.3,
      pan,
      pulseSwells: [
        [0.32, 1.04],
        [0.68, 0.78],
      ],
    });

    // 3) Subtle electric tingle shimmer ("麻酥酥" sparkle)
    const tingleOsc = ctx.createOscillator();
    tingleOsc.type = 'sine';
    tingleOsc.frequency.setValueAtTime(1660, now + 0.01);
    tingleOsc.frequency.exponentialRampToValueAtTime(1280, now + 0.17);

    const tingleLfo = ctx.createOscillator();
    tingleLfo.type = 'sine';
    tingleLfo.frequency.setValueAtTime(36, now + 0.01);

    const tingleAm = ctx.createGain();
    tingleAm.gain.setValueAtTime(0.68, now + 0.01);
    const tingleLfoDepth = ctx.createGain();
    tingleLfoDepth.gain.value = 0.32;
    tingleLfo.connect(tingleLfoDepth);
    tingleLfoDepth.connect(tingleAm.gain);

    const tingleEnv = ctx.createGain();
    tingleEnv.gain.setValueAtTime(0.0001, now + 0.01);
    tingleEnv.gain.linearRampToValueAtTime(0.028, now + 0.024);
    tingleEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.17);
    tingleEnv.gain.linearRampToValueAtTime(0, now + 0.18);

    tingleOsc.connect(tingleAm);
    tingleAm.connect(tingleEnv);
    tingleEnv.connect(this.sfxBus);

    tingleOsc.onended = () => {
      try {
        tingleOsc.disconnect();
        tingleLfo.disconnect();
        tingleLfoDepth.disconnect();
        tingleAm.disconnect();
        tingleEnv.disconnect();
      } catch {
        // Ignore already-disconnected nodes
      }
    };

    tingleOsc.start(now + 0.01);
    tingleLfo.start(now + 0.01);
    tingleOsc.stop(now + 0.19);
    tingleLfo.stop(now + 0.19);
  }

  private playFormantBreathVoice(opts: {
    delay: number;
    duration: number;
    pitchStops: ReadonlyArray<readonly [number, number]>;
    f1Stops: ReadonlyArray<readonly [number, number]>;
    f2Stops: ReadonlyArray<readonly [number, number]>;
    f3Stops: ReadonlyArray<readonly [number, number]>;
    vibratoRateStops: ReadonlyArray<readonly [number, number]>;
    vibratoDepthStops: ReadonlyArray<readonly [number, number]>;
    amDepth: number;
    voiceEnvStops: ReadonlyArray<readonly [number, number]>;
    voicePeak: number;
    breathLeadSec: number;
    breathTailSec: number;
    breathEnvStops: ReadonlyArray<readonly [number, number]>;
    breathPeak: number;
    breathMidHz: readonly [number, number];
    breathAirHz: readonly [number, number];
    pan: number;
  }): void {
    if (!this.ctx || !this.sfxBus) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const dur = Math.max(0.18, opts.duration);
    const voiceStart = Math.max(now + 0.004, now + opts.delay);
    const voiceEnd = voiceStart + dur;
    const voiceStop = voiceEnd + 0.03;

    const breathStart = Math.max(now + 0.002, voiceStart - opts.breathLeadSec);
    const breathEnd = voiceEnd + opts.breathTailSec;
    const breathStop = Math.max(voiceStop + 0.01, breathEnd + 0.03);
    const breathDur = Math.max(0.12, breathEnd - breathStart);

    // 1) Warm glottal vocal-fold source: soft sawtooth + triangle blended through natural spectral tilt lowpass
    const firstPitch = Math.max(120, opts.pitchStops[0]?.[1] ?? 420);
    const oscSaw = ctx.createOscillator();
    oscSaw.type = 'sawtooth';
    oscSaw.frequency.setValueAtTime(firstPitch, voiceStart);

    const oscTri = ctx.createOscillator();
    oscTri.type = 'triangle';
    oscTri.frequency.setValueAtTime(firstPitch, voiceStart);

    for (let i = 1; i < opts.pitchStops.length; i++) {
      const [frac, hz] = opts.pitchStops[i];
      const t = voiceStart + dur * clamp(frac, 0.01, 1);
      const safeHz = Math.max(120, hz);
      oscSaw.frequency.exponentialRampToValueAtTime(safeHz, t);
      oscTri.frequency.exponentialRampToValueAtTime(safeHz, t);
    }

    const sawMix = ctx.createGain();
    sawMix.gain.value = 0.62;
    const triMix = ctx.createGain();
    triMix.gain.value = 0.44;

    const glottalTilt = ctx.createBiquadFilter();
    glottalTilt.type = 'lowpass';
    glottalTilt.frequency.setValueAtTime(2550, voiceStart);
    glottalTilt.Q.value = 0.65;

    oscSaw.connect(sawMix);
    oscTri.connect(triMix);
    sawMix.connect(glottalTilt);
    triMix.connect(glottalTilt);

    // 2) Expressive vocal vibrato / tremble LFO (modulates pitch + gentle amplitude flutter)
    const vibOsc = ctx.createOscillator();
    vibOsc.type = 'sine';
    vibOsc.frequency.setValueAtTime(Math.max(1, opts.vibratoRateStops[0]?.[1] ?? 6.0), voiceStart);
    for (let i = 1; i < opts.vibratoRateStops.length; i++) {
      const [frac, hz] = opts.vibratoRateStops[i];
      vibOsc.frequency.linearRampToValueAtTime(
        Math.max(1, hz),
        voiceStart + dur * clamp(frac, 0.02, 1)
      );
    }

    const vibPitchDepth = ctx.createGain();
    vibPitchDepth.gain.setValueAtTime(opts.vibratoDepthStops[0]?.[1] ?? 5.5, voiceStart);
    for (let i = 1; i < opts.vibratoDepthStops.length; i++) {
      const [frac, depthHz] = opts.vibratoDepthStops[i];
      vibPitchDepth.gain.linearRampToValueAtTime(
        Math.max(0, depthHz),
        voiceStart + dur * clamp(frac, 0.02, 1)
      );
    }

    vibOsc.connect(vibPitchDepth);
    vibPitchDepth.connect(oscSaw.frequency);
    vibPitchDepth.connect(oscTri.frequency);

    // 3) Parallel multi-formant vocal tract filters (F1, F2, F3)
    const makeFormant = (
      stops: ReadonlyArray<readonly [number, number]>,
      q: number,
      gainVal: number
    ): [BiquadFilterNode, GainNode] => {
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = q;
      bp.frequency.setValueAtTime(Math.max(180, stops[0]?.[1] ?? 700), voiceStart);
      for (let i = 1; i < stops.length; i++) {
        const [frac, hz] = stops[i];
        bp.frequency.exponentialRampToValueAtTime(
          Math.max(180, hz),
          voiceStart + dur * clamp(frac, 0.02, 1)
        );
      }
      const g = ctx.createGain();
      g.gain.value = gainVal;
      glottalTilt.connect(bp);
      bp.connect(g);
      return [bp, g];
    };

    const [f1Bp, f1Gain] = makeFormant(opts.f1Stops, 5.4, 1.15);
    const [f2Bp, f2Gain] = makeFormant(opts.f2Stops, 7.0, 0.78);
    const [f3Bp, f3Gain] = makeFormant(opts.f3Stops, 8.8, 0.3);

    const formantSum = ctx.createGain();
    formantSum.gain.value = 1.0;
    f1Gain.connect(formantSum);
    f2Gain.connect(formantSum);
    f3Gain.connect(formantSum);

    // Smooth vocal bus tone shaping (clean sub-rumble removal & silky top roll-off)
    const voiceHp = ctx.createBiquadFilter();
    voiceHp.type = 'highpass';
    voiceHp.frequency.setValueAtTime(210, voiceStart);
    voiceHp.Q.value = 0.7;

    const voiceLp = ctx.createBiquadFilter();
    voiceLp.type = 'lowpass';
    voiceLp.frequency.setValueAtTime(4300, voiceStart);
    voiceLp.Q.value = 0.65;

    // Gentle amplitude flutter linked to vibrato LFO
    const amDepth = clamp(opts.amDepth, 0, 0.2);
    const amGain = ctx.createGain();
    amGain.gain.setValueAtTime(1.0 - amDepth * 0.5, voiceStart);
    const vibAmDepth = ctx.createGain();
    vibAmDepth.gain.value = amDepth * 0.5;
    vibOsc.connect(vibAmDepth);
    vibAmDepth.connect(amGain.gain);

    // Smooth click-free vocal envelope
    const voiceEnv = ctx.createGain();
    voiceEnv.gain.setValueAtTime(0.0001, voiceStart);
    for (let i = 0; i < opts.voiceEnvStops.length; i++) {
      const [frac, mult] = opts.voiceEnvStops[i];
      const t = voiceStart + dur * clamp(frac, 0.01, 0.99);
      voiceEnv.gain.linearRampToValueAtTime(Math.max(0.0002, opts.voicePeak * mult), t);
    }
    voiceEnv.gain.exponentialRampToValueAtTime(0.0001, voiceEnd);
    voiceEnv.gain.linearRampToValueAtTime(0, voiceEnd + 0.016);

    // Stereo panner shared by voiced formants and breathy air layer
    let panner: StereoPannerNode | null = null;
    const outputDest: AudioNode =
      typeof ctx.createStereoPanner === 'function'
        ? (() => {
            panner = ctx.createStereoPanner();
            panner.pan.setValueAtTime(clamp(opts.pan, -1, 1), breathStart);
            panner.connect(this.sfxBus);
            return panner;
          })()
        : this.sfxBus;

    formantSum.connect(voiceHp);
    voiceHp.connect(voiceLp);
    voiceLp.connect(amGain);
    amGain.connect(voiceEnv);
    voiceEnv.connect(outputDest);

    // 4) Gentle breathy pink/bandpass aspiration noise layer (soft intake + airy sigh tail)
    const breathBuf = this.pinkNoiseBuffer ?? this.noiseBuffer;
    let breathSrc: AudioBufferSourceNode | null = null;
    let breathMidBp: BiquadFilterNode | null = null;
    let breathAirBp: BiquadFilterNode | null = null;
    let breathMidGain: GainNode | null = null;
    let breathAirGain: GainNode | null = null;
    let breathEnv: GainNode | null = null;

    if (breathBuf && opts.breathPeak > 0.001) {
      breathSrc = ctx.createBufferSource();
      breathSrc.buffer = breathBuf;
      breathSrc.loop = true;

      breathMidBp = ctx.createBiquadFilter();
      breathMidBp.type = 'bandpass';
      breathMidBp.Q.value = 1.5;
      breathMidBp.frequency.setValueAtTime(Math.max(300, opts.breathMidHz[0]), breathStart);
      breathMidBp.frequency.exponentialRampToValueAtTime(
        Math.max(300, opts.breathMidHz[1]),
        breathEnd
      );

      breathAirBp = ctx.createBiquadFilter();
      breathAirBp.type = 'bandpass';
      breathAirBp.Q.value = 1.9;
      breathAirBp.frequency.setValueAtTime(Math.max(600, opts.breathAirHz[0]), breathStart);
      breathAirBp.frequency.exponentialRampToValueAtTime(
        Math.max(600, opts.breathAirHz[1]),
        breathEnd
      );

      breathMidGain = ctx.createGain();
      breathMidGain.gain.value = 0.72;
      breathAirGain = ctx.createGain();
      breathAirGain.gain.value = 0.34;

      breathEnv = ctx.createGain();
      breathEnv.gain.setValueAtTime(0.0001, breathStart);
      for (let i = 0; i < opts.breathEnvStops.length; i++) {
        const [frac, mult] = opts.breathEnvStops[i];
        const t = breathStart + breathDur * clamp(frac, 0.01, 0.99);
        breathEnv.gain.linearRampToValueAtTime(Math.max(0.0002, opts.breathPeak * mult), t);
      }
      breathEnv.gain.exponentialRampToValueAtTime(0.0001, breathEnd);
      breathEnv.gain.linearRampToValueAtTime(0, breathEnd + 0.016);

      breathSrc.connect(breathMidBp);
      breathSrc.connect(breathAirBp);
      breathMidBp.connect(breathMidGain);
      breathAirBp.connect(breathAirGain);
      breathMidGain.connect(breathEnv);
      breathAirGain.connect(breathEnv);
      breathEnv.connect(outputDest);
    }

    const cleanup = () => {
      try {
        oscSaw.disconnect();
        oscTri.disconnect();
        vibOsc.disconnect();
        sawMix.disconnect();
        triMix.disconnect();
        glottalTilt.disconnect();
        vibPitchDepth.disconnect();
        vibAmDepth.disconnect();
        f1Bp.disconnect();
        f1Gain.disconnect();
        f2Bp.disconnect();
        f2Gain.disconnect();
        f3Bp.disconnect();
        f3Gain.disconnect();
        formantSum.disconnect();
        voiceHp.disconnect();
        voiceLp.disconnect();
        amGain.disconnect();
        voiceEnv.disconnect();
        breathSrc?.disconnect();
        breathMidBp?.disconnect();
        breathAirBp?.disconnect();
        breathMidGain?.disconnect();
        breathAirGain?.disconnect();
        breathEnv?.disconnect();
        panner?.disconnect();
      } catch {
        // Ignore already-disconnected nodes
      }
    };

    if (breathSrc) {
      breathSrc.onended = cleanup;
    } else {
      oscSaw.onended = cleanup;
    }

    oscSaw.start(voiceStart);
    oscTri.start(voiceStart);
    vibOsc.start(voiceStart);
    oscSaw.stop(voiceStop);
    oscTri.stop(voiceStop);
    vibOsc.stop(voiceStop);

    if (breathSrc) {
      const maxOffset = Math.max(0.05, breathBuf!.duration - 0.1);
      breathSrc.start(breathStart, Math.random() * maxOffset);
      breathSrc.stop(breathStop);
    }
  }

  private playWandCollapseSlump(delaySec: number, pan: number): void {
    if (!this.ctx || !this.sfxBus) return;
    const ctx = this.ctx;
    const tThud = ctx.currentTime + Math.max(0.02, delaySec);

    // 1) Soft cushioned body slump thud (~90 Hz damped sine + gentle secondary settle)
    const thudOsc = ctx.createOscillator();
    thudOsc.type = 'sine';
    thudOsc.frequency.setValueAtTime(92, tThud);
    thudOsc.frequency.exponentialRampToValueAtTime(46, tThud + 0.17);

    const thudGain = ctx.createGain();
    thudGain.gain.setValueAtTime(0.0001, tThud);
    thudGain.gain.linearRampToValueAtTime(0.23, tThud + 0.012);
    thudGain.gain.exponentialRampToValueAtTime(0.0001, tThud + 0.22);
    thudGain.gain.linearRampToValueAtTime(0, tThud + 0.235);

    const settleT = tThud + 0.095;
    const settleOsc = ctx.createOscillator();
    settleOsc.type = 'sine';
    settleOsc.frequency.setValueAtTime(74, settleT);
    settleOsc.frequency.exponentialRampToValueAtTime(42, settleT + 0.12);

    const settleGain = ctx.createGain();
    settleGain.gain.setValueAtTime(0.0001, settleT);
    settleGain.gain.linearRampToValueAtTime(0.085, settleT + 0.014);
    settleGain.gain.exponentialRampToValueAtTime(0.0001, settleT + 0.145);
    settleGain.gain.linearRampToValueAtTime(0, settleT + 0.16);

    let panner: StereoPannerNode | null = null;
    const dest: AudioNode =
      typeof ctx.createStereoPanner === 'function'
        ? (() => {
            panner = ctx.createStereoPanner();
            panner.pan.setValueAtTime(clamp(pan, -1, 1), tThud);
            panner.connect(this.sfxBus);
            return panner;
          })()
        : this.sfxBus;

    thudOsc.connect(thudGain);
    thudGain.connect(dest);
    settleOsc.connect(settleGain);
    settleGain.connect(dest);

    // 2) Brief soft cloth rustle as character slumps limply onto the ground
    const rustleBuf = this.pinkNoiseBuffer ?? this.noiseBuffer;
    let rustleSrc: AudioBufferSourceNode | null = null;
    let rustleBp: BiquadFilterNode | null = null;
    let rustleLp: BiquadFilterNode | null = null;
    let rustleGain: GainNode | null = null;
    const tRustle = Math.max(ctx.currentTime + 0.005, tThud - 0.04);

    if (rustleBuf) {
      rustleSrc = ctx.createBufferSource();
      rustleSrc.buffer = rustleBuf;
      rustleSrc.loop = true;

      rustleBp = ctx.createBiquadFilter();
      rustleBp.type = 'bandpass';
      rustleBp.Q.value = 1.1;
      rustleBp.frequency.setValueAtTime(680, tRustle);
      rustleBp.frequency.exponentialRampToValueAtTime(340, tRustle + 0.26);

      rustleLp = ctx.createBiquadFilter();
      rustleLp.type = 'lowpass';
      rustleLp.frequency.setValueAtTime(1750, tRustle);

      rustleGain = ctx.createGain();
      rustleGain.gain.setValueAtTime(0.0001, tRustle);
      rustleGain.gain.linearRampToValueAtTime(0.11, tRustle + 0.055);
      rustleGain.gain.linearRampToValueAtTime(0.065, tRustle + 0.14);
      rustleGain.gain.exponentialRampToValueAtTime(0.0001, tRustle + 0.26);
      rustleGain.gain.linearRampToValueAtTime(0, tRustle + 0.275);

      rustleSrc.connect(rustleBp);
      rustleBp.connect(rustleLp);
      rustleLp.connect(rustleGain);
      rustleGain.connect(dest);
    }

    const cleanup = () => {
      try {
        thudOsc.disconnect();
        thudGain.disconnect();
        settleOsc.disconnect();
        settleGain.disconnect();
        rustleSrc?.disconnect();
        rustleBp?.disconnect();
        rustleLp?.disconnect();
        rustleGain?.disconnect();
        panner?.disconnect();
      } catch {
        // Ignore already-disconnected nodes
      }
    };

    settleOsc.onended = cleanup;

    thudOsc.start(tThud);
    thudOsc.stop(tThud + 0.245);
    settleOsc.start(settleT);
    settleOsc.stop(settleT + 0.17);

    if (rustleSrc && rustleBuf) {
      rustleSrc.start(tRustle, Math.random() * Math.max(0.05, rustleBuf.duration - 0.1));
      rustleSrc.stop(tRustle + 0.285);
    }
  }

  private playWandVoiceSample(key: WandVoiceKey, opts: SamplePlayOptions = {}): boolean {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return false;
    const buffer = this.wandVoiceSamples.get(key);
    if (!buffer) return false;

    const cooldown = opts.cooldownMs ?? 80;
    const perfNow = performance.now();
    const prev = this.lastWandVoicePlayedMs.get(key) ?? -1e9;
    if (perfNow - prev < cooldown) return true;
    this.lastWandVoicePlayedMs.set(key, perfNow);

    const ctx = this.ctx;
    const startAt = ctx.currentTime + (opts.delay ?? 0);
    const src = ctx.createBufferSource();
    src.buffer = buffer;

    const baseRate = opts.rate ?? 1.0;
    const jitter = opts.rateJitter ?? 0.035;
    const rate = clamp(baseRate * (1 + (Math.random() * 2 - 1) * jitter), 0.72, 1.45);
    src.playbackRate.setValueAtTime(rate, startAt);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(opts.volume ?? 0.82, startAt);
    src.connect(gain);

    let panner: StereoPannerNode | null = null;
    if (typeof ctx.createStereoPanner === 'function' && opts.pan !== undefined) {
      panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(clamp(opts.pan, -1, 1), startAt);
      gain.connect(panner);
      panner.connect(this.sfxBus);
    } else {
      gain.connect(this.sfxBus);
    }

    src.onended = () => {
      try {
        src.disconnect();
        gain.disconnect();
        panner?.disconnect();
      } catch {
        // Ignore already-disconnected nodes
      }
    };

    src.start(startAt);
    return true;
  }

  /**
   * Expressive anime/cartoon-style breathy gasp-sigh ("啊~嗯~") for AV棒 (Weapon 7)
   * slow hits 1–4. Plays ElevenLabs MP3s (`wand_slow_1..3.mp3`) when loaded, and falls
   * back seamlessly to multi-formant WebAudio vocal synthesis otherwise.
   */
  playWandSlowVoice(stack = 1): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    const perfNow = performance.now();
    if (perfNow - this.lastWandSlowVoiceMs < 90) return;
    this.lastWandSlowVoiceMs = perfNow;

    const clampedStack = clamp(Number.isFinite(stack) ? Math.round(stack) : 1, 1, 4);
    const tier = (clampedStack - 1) / 3; // 0..1 as stack rises 1 -> 4
    const pan = (Math.random() * 2 - 1) * 0.16;

    // Prefer loaded ElevenLabs MP3 clips (`wand_slow_1..3.mp3`) when available
    if (this.wandVoiceSamples.size > 0) {
      const available = WAND_SLOW_VOICE_KEYS.filter((k) => this.wandVoiceSamples.has(k));
      if (available.length > 0) {
        let pickIdx = Math.floor(Math.random() * available.length);
        if (available.length > 1 && pickIdx === this.lastWandSlowIdx) {
          pickIdx = (pickIdx + 1 + Math.floor(Math.random() * (available.length - 1))) % available.length;
        }
        this.lastWandSlowIdx = pickIdx;
        if (
          this.playWandVoiceSample(available[pickIdx], {
            volume: 0.78 + tier * 0.1,
            rate: 0.97 + tier * 0.05,
            rateJitter: 0.035,
            pan,
            delay: 0.018,
            cooldownMs: 85,
          })
        ) {
          return;
        }
      }
    }

    // Subtle organic variation per hit so consecutive hits sound lively & never robotic
    const pitchJitter = (Math.random() * 2 - 1) * 16;
    const baseF0 = clamp(408 + tier * 34 + pitchJitter, 390, 466);
    const dur = clamp(0.31 + tier * 0.075 + (Math.random() * 2 - 1) * 0.02, 0.3, 0.42);
    const f1Jit = (Math.random() * 2 - 1) * 22;
    const f2Jit = (Math.random() * 2 - 1) * 40;
    const f3Jit = (Math.random() * 2 - 1) * 70;
    const vibBase = 5.55 + tier * 1.15 + (Math.random() * 2 - 1) * 0.3;

    this.playFormantBreathVoice({
      delay: 0.024,
      duration: dur,
      pitchStops: [
        [0, baseF0 * 0.94],
        [0.08, Math.min(482, baseF0 * 1.07)],
        [0.36, baseF0 * 0.96],
        [0.54, baseF0 * 0.99],
        [0.84, baseF0 * 0.89],
        [1.0, baseF0 * 0.83],
      ],
      f1Stops: [
        [0, 720 + f1Jit],
        [0.34, 695 + f1Jit * 0.8],
        [0.72, 545 + f1Jit * 0.5],
        [1.0, 515 + f1Jit * 0.4],
      ],
      f2Stops: [
        [0, 1380 + f2Jit],
        [0.36, 1345 + f2Jit * 0.8],
        [0.76, 1200 + f2Jit * 0.5],
        [1.0, 1175 + f2Jit * 0.4],
      ],
      f3Stops: [
        [0, 2750 + f3Jit],
        [1.0, 2630 + f3Jit * 0.5],
      ],
      vibratoRateStops: [
        [0, vibBase],
        [0.55, vibBase + 0.45],
        [1.0, vibBase - 0.15],
      ],
      vibratoDepthStops: [
        [0, 3.0],
        [0.24, 5.8 + tier * 5.6],
        [0.75, 6.4 + tier * 5.8],
        [1.0, 4.2 + tier * 4.0],
      ],
      amDepth: 0.045 + tier * 0.06,
      voicePeak: 0.56 + tier * 0.05,
      voiceEnvStops: [
        [0.09, 1.0],
        [0.32, 0.84],
        [0.44, 0.58],
        [0.58, 0.78],
        [0.82, 0.42],
      ],
      breathLeadSec: 0.012,
      breathTailSec: 0.065 + tier * 0.025,
      breathPeak: 0.15 + tier * 0.11,
      breathEnvStops: [
        [0.07, 0.92],
        [0.28, 0.62],
        [0.54, 0.82],
        [0.8, 0.48],
      ],
      breathMidHz: [1920, 1320],
      breathAirHz: [3150, 2320],
      pan,
    });
  }

  /**
   * Longer, melting, weakening two-syllable sigh ("啊——嗯…") + soft cushioned slump thud
   * & brief cloth rustle when AV棒 (Weapon 7) triggers the 5-hit 3.0s ground collapse.
   * Plays ElevenLabs MP3s (`wand_collapse_1..2.mp3`) when loaded, and falls back to
   * multi-formant WebAudio vocal synthesis otherwise.
   */
  playWandCollapseVoice(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    const perfNow = performance.now();
    if (perfNow - this.lastWandCollapseVoiceMs < 180) return;
    this.lastWandCollapseVoiceMs = perfNow;

    const pan = (Math.random() * 2 - 1) * 0.14;

    // Cushioned ground-contact slump thud + soft cloth rustle aligned with collapse fall (~0.38s)
    this.playWandCollapseSlump(0.38, pan);

    // Prefer loaded ElevenLabs MP3 clips (`wand_collapse_1..2.mp3`) when available
    if (this.wandVoiceSamples.size > 0) {
      const available = WAND_COLLAPSE_VOICE_KEYS.filter((k) => this.wandVoiceSamples.has(k));
      if (available.length > 0) {
        let pickIdx = Math.floor(Math.random() * available.length);
        if (available.length > 1 && pickIdx === this.lastWandCollapseIdx) {
          pickIdx = (pickIdx + 1) % available.length;
        }
        this.lastWandCollapseIdx = pickIdx;
        if (
          this.playWandVoiceSample(available[pickIdx], {
            volume: 0.88,
            rate: 1.0,
            rateJitter: 0.03,
            pan,
            delay: 0.02,
            cooldownMs: 160,
          })
        ) {
          return;
        }
      }
    }

    const pitchJit = (Math.random() * 2 - 1) * 10;
    const startPeakF0 = 480 + pitchJit;
    const endLowF0 = 310 + pitchJit * 0.5;
    const dur = clamp(0.88 + (Math.random() * 2 - 1) * 0.045, 0.85, 0.95);

    this.playFormantBreathVoice({
      delay: 0.025,
      duration: dur,
      pitchStops: [
        [0, startPeakF0 * 0.94],
        [0.06, startPeakF0],
        [0.26, startPeakF0 * 0.9],
        [0.45, startPeakF0 * 0.81],
        [0.55, startPeakF0 * 0.84],
        [0.78, endLowF0 * 1.1],
        [0.94, endLowF0],
        [1.0, endLowF0 * 0.95],
      ],
      f1Stops: [
        [0, 755],
        [0.28, 705],
        [0.48, 615],
        [0.8, 465],
        [1.0, 430],
      ],
      f2Stops: [
        [0, 1415],
        [0.3, 1340],
        [0.5, 1235],
        [0.82, 1085],
        [1.0, 1040],
      ],
      f3Stops: [
        [0, 2810],
        [0.55, 2670],
        [1.0, 2520],
      ],
      vibratoRateStops: [
        [0, 6.0],
        [0.46, 7.2],
        [1.0, 5.2],
      ],
      vibratoDepthStops: [
        [0, 4.0],
        [0.2, 11.0],
        [0.64, 13.8],
        [1.0, 8.2],
      ],
      amDepth: 0.095,
      voicePeak: 0.62,
      voiceEnvStops: [
        [0.06, 0.98],
        [0.24, 0.92],
        [0.42, 0.6],
        [0.5, 0.44],
        [0.58, 0.72],
        [0.78, 0.42],
        [0.92, 0.16],
      ],
      breathLeadSec: 0.015,
      breathTailSec: 0.16,
      breathPeak: 0.25,
      breathEnvStops: [
        [0.05, 0.95],
        [0.26, 0.68],
        [0.52, 0.86],
        [0.76, 0.56],
        [0.9, 0.24],
      ],
      breathMidHz: [2040, 840],
      breathAirHz: [3120, 1980],
      pan,
    });
  }

  /** Connect a music source from this instance's AudioContext after unlock(). */
  getMusicInput(): AudioNode | null {
    return this.musicInput;
  }

  playCombatImpact(weapon: WeaponType, tier: 'light' | 'heavy' | 'finisher'): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    this.playHit(weapon, tier === 'finisher');
    const strength = tier === 'light' ? 0.12 : tier === 'heavy' ? 0.24 : 0.34;
    this.playSubPunch(tier === 'light' ? 115 : 150, 45, 0.14, strength);
    if (!this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    src.buffer = this.noiseBuffer;
    filter.type = 'highpass';
    filter.frequency.value = 2600;
    gain.gain.setValueAtTime(strength * 0.55, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxBus);
    src.start(now, 0, 0.05);
  }

  cueHeavyWindup(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.musicDuck) return;
    const t = this.ctx.currentTime;
    this.combatMusicUntil = t + 1.2;
    const gain = this.musicDuck.gain;
    gain.cancelScheduledValues(t);
    gain.setValueAtTime(gain.value, t);
    gain.linearRampToValueAtTime(0.48, t + 0.035);
    gain.linearRampToValueAtTime(1, t + 0.3);
  }

  cueDamageFocus(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.musicFocus) return;
    const t = this.ctx.currentTime;
    this.combatMusicUntil = t + 1.2;
    const freq = this.musicFocus.frequency;
    freq.cancelScheduledValues(t);
    freq.setValueAtTime(freq.value, t);
    freq.exponentialRampToValueAtTime(650, t + 0.025);
    freq.exponentialRampToValueAtTime(20000, t + 0.4);
  }

  playComboStep(step: number, kind: 'hit' | 'pickup'): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus || !Number.isFinite(step)) return;
    const scale = [0, 2, 4, 7, 9, 12, 14, 16];
    const index = Math.max(0, Math.min(scale.length - 1, Math.floor(step) - 1));
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = (kind === 'pickup' ? 660 : 440) * Math.pow(2, scale[index] / 12);
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.075, t + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
    osc.connect(gain);
    gain.connect(this.sfxBus);
    osc.start(t);
    osc.stop(t + 0.14);
  }

  /** Call each frame; hpRatio is 0..1 and dt is in seconds. */
  updateCombatMusic(combo: number, hpRatio: number, _dt: number, combatActive: boolean): void {
    if (!this.canPlaySfx() || !this.ctx || !this.musicInput) return;
    const t = this.ctx.currentTime;
    if (combatActive) this.combatMusicUntil = t + 0.2;
    const active = combatActive || t < this.combatMusicUntil;
    if (active && t >= this.nextMusicNote) {
      const notes = [110, 130.81, 164.81, 146.83, 110, 130.81, 196, 164.81];
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = notes[this.musicStep++ % notes.length];
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.045, t + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.34);
      osc.connect(gain);
      gain.connect(this.musicInput);
      osc.start(t);
      osc.stop(t + 0.35);
      this.nextMusicNote = t + 0.4;
    }
    if (hpRatio > 0 && hpRatio <= 0.3 && t >= this.nextHeartbeat) {
      this.playSubPunch(88, 45, 0.12, 0.18);
      this.nextHeartbeat = t + (hpRatio <= 0.15 ? 0.65 : 0.9);
    }
    if (active && combo >= 5 && t >= this.nextCombatDrum) {
      const drum = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      drum.frequency.setValueAtTime(105, t);
      drum.frequency.exponentialRampToValueAtTime(55, t + 0.09);
      gain.gain.setValueAtTime(0.06, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
      drum.connect(gain);
      gain.connect(this.musicInput);
      drum.start(t);
      drum.stop(t + 0.11);
      this.nextCombatDrum = t + 0.8;
    }
  }

  playSwing(weapon?: WeaponType): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    const pan = (Math.random() * 2 - 1) * 0.18;

    // Signature comical electric wand massager "嗡—嗡—嗡—" motor buzz for AV棒 (weapon 7)
    if (weapon === 7) {
      this.playWandSwingBuzz(pan);
      return;
    }

    if (this.playSample('swing', { volume: 0.62, rateJitter: 0.06, pan, cooldownMs: 45 })) {
      return;
    }

    // Procedural fallback
    if (!this.noiseBuffer) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1400, now);
    filter.frequency.exponentialRampToValueAtTime(280, now + 0.14);
    filter.Q.value = 1.6;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.28, now + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxBus);
    src.start(now, Math.random() * 1.2, 0.16);
  }

  playHit(weapon: WeaponType, ko: boolean): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    const pan = (Math.random() * 2 - 1) * 0.16;

    // Punchy rubbery silicone buzz-tap for AV棒 (weapon 7 — 0 damage, never KOs)
    if (weapon === 7) {
      this.playWandHitBuzz(pan);
      return;
    }

    // The deeper pan and smaller steel ladle resonate at different pitches.
    if (weapon === 4 || weapon === 9) {
      const ctx = this.ctx;
      const now = ctx.currentTime;
      const freqs = weapon === 9 ? [1460, 2240, 3180] : ko ? [980, 1520, 2340] : [1120, 1740, 2680];
      for (let i = 0; i < freqs.length; i++) {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = i === 0 ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(freqs[i], now);
        osc.frequency.exponentialRampToValueAtTime(freqs[i] * 0.86, now + 0.32);
        g.gain.setValueAtTime(0.22 / (i + 1), now);
        g.gain.exponentialRampToValueAtTime(0.001, now + (ko ? 0.38 : 0.28));
        osc.connect(g);
        g.connect(this.sfxBus);
        osc.start(now);
        osc.stop(now + 0.4);
      }
      this.playSubPunch(ko ? 160 : 135, 42, 0.14, ko ? 0.4 : 0.26);
    }

    const softHit = weapon === 8 || weapon === 10;
    const key: SfxKey =
      weapon === 0 || softHit
        ? 'hit_punch'
        : weapon === 1 || weapon === 3 || weapon === 6
          ? 'hit_bat'
          : 'hit_chain';
    const sampleVol = softHit ? 0.63 : weapon === 6 ? 0.92 : weapon === 3 ? 0.88 :
      weapon === 5 ? 0.72 : weapon === 0 ? 0.78 : 0.84;
    const baseRate = weapon === 8 ? 1.32 : weapon === 10 ? 0.91 : weapon === 9 ? 1.35 :
      weapon === 5 ? 1.24 : weapon === 6 ? 0.82 : weapon === 3 ? 0.88 : weapon === 4 ? 1.18 : 1.0;
    const played = this.playSample(key, {
      volume: ko ? Math.min(0.96, sampleVol * 1.1) : sampleVol,
      rate: ko ? baseRate * 0.94 : baseRate,
      rateJitter: 0.055,
      pan,
      cooldownMs: 35,
    });

    if (played) {
      // Subtle low-end impact body so melee hits feel weighty on laptop & mobile speakers
      this.playSubPunch(ko ? 155 : 130, 38, ko ? 0.2 : 0.11, ko ? 0.36 : 0.24);
      if (ko) {
        this.playSample('ko_impact', {
          volume: 0.72,
          rate: 0.96,
          rateJitter: 0.04,
          pan: -pan,
          delay: 0.02,
          cooldownMs: 60,
        });
        this.playKoFanfare();
        this.playSample('vo_ko', {
          volume: 0.84,
          rate: 1.0,
          rateJitter: 0.02,
          delay: 0.09,
          cooldownMs: 450,
        });
      }
      return;
    }

    // Procedural fallback (if sample bank still decoding or offline)
    if (!this.noiseBuffer) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    this.playSubPunch(ko ? 175 : 145, 38, ko ? 0.24 : 0.13, ko ? 0.62 : 0.46);

    if (weapon === 0) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1050, now);
      bp.Q.value = 1.2;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.36, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      src.connect(bp);
      bp.connect(g);
      g.connect(this.sfxBus);
      src.start(now, Math.random(), 0.1);
    } else if (weapon === 1) {
      const crack = ctx.createOscillator();
      crack.type = 'sawtooth';
      crack.frequency.setValueAtTime(520, now);
      crack.frequency.exponentialRampToValueAtTime(135, now + 0.12);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.34, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
      crack.connect(g);
      g.connect(this.sfxBus);
      crack.start(now);
      crack.stop(now + 0.14);
    } else {
      const f1 = ctx.createOscillator();
      const f2 = ctx.createOscillator();
      f1.type = 'square';
      f2.type = 'triangle';
      f1.frequency.setValueAtTime(920, now);
      f2.frequency.setValueAtTime(1470, now);
      f1.frequency.exponentialRampToValueAtTime(640, now + 0.16);
      f2.frequency.exponentialRampToValueAtTime(1080, now + 0.16);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.22, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      f1.connect(g);
      f2.connect(g);
      g.connect(this.sfxBus);
      f1.start(now);
      f2.start(now);
      f1.stop(now + 0.19);
      f2.stop(now + 0.19);
    }

    if (ko) {
      this.playKoFanfare();
      this.playSample('vo_ko', {
        volume: 0.84,
        rate: 1.0,
        rateJitter: 0.02,
        delay: 0.09,
        cooldownMs: 450,
      });
    }
  }

  playCrash(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    if (
      this.playSample('crash', {
        volume: 0.85,
        rateJitter: 0.05,
        pan: (Math.random() * 2 - 1) * 0.12,
        cooldownMs: 70,
      })
    ) {
      this.playSubPunch(125, 32, 0.28, 0.34);
      return;
    }

    if (!this.noiseBuffer) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1900, now);
    lp.frequency.exponentialRampToValueAtTime(190, now + 0.55);
    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.55, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.58);
    src.connect(lp);
    lp.connect(nGain);
    nGain.connect(this.sfxBus);
    src.start(now, Math.random() * 0.8, 0.6);

    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(240, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.42);
    const oGain = ctx.createGain();
    oGain.gain.setValueAtTime(0.32, now);
    oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.44);
    osc.connect(oGain);
    oGain.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.45);
  }

  playBoost(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    if (
      this.playSample('boost', {
        volume: 0.72,
        rateJitter: 0.04,
        cooldownMs: 80,
      })
    ) {
      return;
    }

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc2.type = 'triangle';
    osc1.frequency.setValueAtTime(220, now);
    osc1.frequency.exponentialRampToValueAtTime(880, now + 0.34);
    osc2.frequency.setValueAtTime(330, now);
    osc2.frequency.exponentialRampToValueAtTime(1320, now + 0.34);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(700, now);
    filter.frequency.exponentialRampToValueAtTime(3200, now + 0.3);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.26, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxBus);
    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + 0.39);
    osc2.stop(now + 0.39);
  }

  playHorn(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    // Slight stereo pass-by pan makes highway Near Miss feel kinetic
    const dir = Math.random() < 0.5 ? -1 : 1;
    if (
      this.playSample('horn', {
        volume: 0.58,
        rateJitter: 0.06,
        pan: dir * 0.38,
        panEnd: -dir * 0.38,
        panDuration: 0.45,
        cooldownMs: 90,
      })
    ) {
      return;
    }

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const oscA = ctx.createOscillator();
    const oscB = ctx.createOscillator();
    oscA.type = 'sawtooth';
    oscB.type = 'sawtooth';
    oscA.frequency.setValueAtTime(415, now);
    oscB.frequency.setValueAtTime(523.25, now);

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 920;
    bp.Q.value = 1.8;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.22, now + 0.015);
    gain.gain.setValueAtTime(0.22, now + 0.16);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);

    oscA.connect(bp);
    oscB.connect(bp);
    bp.connect(gain);
    gain.connect(this.sfxBus);
    oscA.start(now);
    oscB.start(now);
    oscA.stop(now + 0.25);
    oscB.stop(now + 0.25);
  }

  playSpawnChime(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    if (
      this.playSample('fuel_chime', {
        volume: 0.46,
        rate: 1.12,
        rateJitter: 0.02,
        cooldownMs: 120,
      })
    ) {
      return;
    }

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const freqs = [523.25, 659.25, 783.99, 1046.5];
    for (let i = 0; i < freqs.length; i++) {
      const t = now + i * 0.055;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freqs[i], t);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.24, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
      osc.connect(gain);
      gain.connect(this.sfxBus);
      osc.start(t);
      osc.stop(t + 0.19);
    }
  }

  playLapComplete(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    this.playSpawnChime();
    this.playSample('vo_lap', {
      volume: 0.82,
      rate: 1.0,
      rateJitter: 0.015,
      delay: 0.08,
      cooldownMs: 800,
    });
  }

  playPickup(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    if (
      this.playSample('pickup', {
        volume: 0.62,
        rateJitter: 0.04,
        cooldownMs: 45,
      })
    ) {
      return;
    }

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const notes = [587.33, 880, 1174.66];
    for (let i = 0; i < notes.length; i++) {
      const t = now + i * 0.045;
      const osc = ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.setValueAtTime(notes[i], t);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.18, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
      osc.connect(g);
      g.connect(this.sfxBus);
      osc.start(t);
      osc.stop(t + 0.13);
    }
  }

  playWheelieSlam(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    if (
      this.playSample('slam', {
        volume: 0.84,
        rateJitter: 0.045,
        cooldownMs: 80,
      })
    ) {
      this.playSubPunch(135, 34, 0.22, 0.38);
      return;
    }

    if (!this.noiseBuffer) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    this.playSubPunch(140, 34, 0.24, 0.68);

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1400, now);
    lp.frequency.exponentialRampToValueAtTime(220, now + 0.2);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.38, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    src.connect(lp);
    lp.connect(ng);
    ng.connect(this.sfxBus);
    src.start(now, Math.random(), 0.23);
  }

  playExplosion(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    if (
      this.playSample('explosion', {
        volume: 0.78,
        rateJitter: 0.06,
        pan: (Math.random() * 2 - 1) * 0.18,
        cooldownMs: 65,
      })
    ) {
      this.playSubPunch(92, 26, 0.32, 0.3);
      return;
    }

    if (!this.noiseBuffer) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1600, now);
    lp.frequency.exponentialRampToValueAtTime(95, now + 0.65);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.68, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.68);
    src.connect(lp);
    lp.connect(ng);
    ng.connect(this.sfxBus);
    src.start(now, Math.random() * 0.5, 0.7);

    this.playSubPunch(115, 28, 0.45, 0.58);
  }

  playSniperLock(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    if (
      this.playSample('sniper_lock', {
        volume: 0.5,
        rateJitter: 0.025,
        cooldownMs: 80,
      })
    ) {
      return;
    }

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1320, now);
    osc.frequency.setValueAtTime(1760, now + 0.05);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.16, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    osc.connect(g);
    g.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.15);
  }

  playSniperShot(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    if (
      this.playSample('sniper_shot', {
        volume: 0.82,
        rateJitter: 0.04,
        cooldownMs: 75,
      })
    ) {
      this.playSubPunch(118, 34, 0.15, 0.22);
      return;
    }

    if (!this.noiseBuffer) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(900, now);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.62, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    src.connect(hp);
    hp.connect(ng);
    ng.connect(this.sfxBus);
    src.start(now, Math.random(), 0.24);

    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(680, now);
    osc.frequency.exponentialRampToValueAtTime(95, now + 0.16);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.32, now);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(og);
    og.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.19);
  }

  playSiren(intensity = 1, yelp = false): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    const clamped = clamp(intensity, 0.35, 1.35);
    const playedSample = this.playSample('siren', {
      volume: 0.56 * clamped,
      rate: yelp ? 1.14 : 1.0,
      rateJitter: 0.03,
      pan: yelp ? 0.35 : -0.32,
      panEnd: yelp ? -0.35 : 0.32,
      panDuration: yelp ? 0.55 : 0.82,
      lowpassHz: 4600,
      cooldownMs: 140,
    });

    // Always layer a crisp harmonic electronic police wail/yelp horn so sirens cut through engine roar
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const dur = yelp ? 0.44 : 0.68;
    const peakGain = (playedSample ? 0.1 : 0.24) * clamped;

    const oscA = ctx.createOscillator();
    const oscB = ctx.createOscillator();
    oscA.type = 'sawtooth';
    oscB.type = 'triangle';
    if (yelp) {
      oscA.frequency.setValueAtTime(720, now);
      oscA.frequency.linearRampToValueAtTime(1380, now + 0.11);
      oscA.frequency.linearRampToValueAtTime(700, now + 0.22);
      oscA.frequency.linearRampToValueAtTime(1420, now + 0.33);
      oscA.frequency.linearRampToValueAtTime(680, now + dur);
      oscB.frequency.setValueAtTime(1440, now);
      oscB.frequency.linearRampToValueAtTime(2100, now + 0.11);
      oscB.frequency.linearRampToValueAtTime(1400, now + 0.22);
      oscB.frequency.linearRampToValueAtTime(2150, now + 0.33);
      oscB.frequency.linearRampToValueAtTime(1360, now + dur);
    } else {
      oscA.frequency.setValueAtTime(620, now);
      oscA.frequency.linearRampToValueAtTime(1180, now + dur * 0.48);
      oscA.frequency.linearRampToValueAtTime(610, now + dur);
      oscB.frequency.setValueAtTime(1240, now);
      oscB.frequency.linearRampToValueAtTime(1780, now + dur * 0.48);
      oscB.frequency.linearRampToValueAtTime(1220, now + dur);
    }

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1150, now);
    bp.Q.value = 1.35;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(peakGain, now + 0.035);
    g.gain.setValueAtTime(peakGain * 0.92, now + dur - 0.09);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);

    oscA.connect(bp);
    oscB.connect(bp);
    bp.connect(g);
    g.connect(this.sfxBus);
    oscA.start(now);
    oscB.start(now);
    oscA.stop(now + dur + 0.02);
    oscB.stop(now + dur + 0.02);
  }

  private playChopperRotorThump(locked: boolean): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const intensity = locked ? 1.15 : 0.82;
    const noiseBuf = this.pinkNoiseBuffer ?? this.noiseBuffer;

    if (noiseBuf) {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(locked ? 210 : 175, now);
      bp.frequency.exponentialRampToValueAtTime(95, now + 0.055);
      bp.Q.value = 1.5;

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.16 * intensity, now + 0.008);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.068);

      src.connect(bp);
      bp.connect(g);
      g.connect(this.sfxBus);
      src.start(now, (this.chopperRotorPhase * 0.17) % Math.max(0.2, noiseBuf.duration - 0.1), 0.075);
    }

    // Sub-bass rotor air slap pulse
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(locked ? 64 : 54, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.052);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.001, now);
    og.gain.linearRampToValueAtTime(0.11 * intensity, now + 0.007);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    osc.connect(og);
    og.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.065);
  }

  /**
   * Drives live police pursuit ambience: continuous 3-star helicopter rotor beat
   * and distance-reactive chasing police sirens. Stops cleanly when inactive/muted.
   */
  updatePursuitAudio(
    stars: number,
    nearestM: number | null,
    chopperActive: boolean,
    chopperLocked: boolean,
    dt: number
  ): void {
    if (!this.canPlaySfx() || !this.ctx || this.ctx.state !== 'running') {
      this.chopperRotorAccum = 0;
      return;
    }
    const safeDt = Math.min(0.1, Math.max(0, dt));

    if (chopperActive && stars >= 3) {
      const beatInterval = chopperLocked ? 0.074 : 0.088;
      this.chopperRotorAccum += safeDt;
      if (this.chopperRotorAccum >= beatInterval) {
        this.chopperRotorAccum %= beatInterval;
        this.chopperRotorPhase++;
        this.playChopperRotorThump(chopperLocked);
      }
    } else {
      this.chopperRotorAccum = 0;
    }

    if (stars > 0 && nearestM !== null && nearestM < 68) {
      this.pursuitSirenCooldown -= safeDt;
      if (this.pursuitSirenCooldown <= 0) {
        const proximity = clamp(1 - nearestM / 68, 0.25, 1);
        const yelp = stars >= 2 && (nearestM < 18 || this.pursuitSirenAlt);
        this.pursuitSirenAlt = !this.pursuitSirenAlt;
        this.playSiren(0.45 + proximity * 0.65, yelp);
        this.pursuitSirenCooldown = nearestM < 14 ? 1.45 : nearestM < 32 ? 2.05 : 2.75;
      }
    } else {
      this.pursuitSirenCooldown = Math.min(this.pursuitSirenCooldown, 0.4);
    }
  }

  playFlashbang(hitLocal = true): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    // Concussive flashbang blast crack
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.setValueAtTime(1850, now);
      hp.Q.value = 0.7;
      const g = ctx.createGain();
      const peak = hitLocal ? 0.42 : 0.22;
      g.gain.setValueAtTime(peak, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      src.connect(hp);
      hp.connect(g);
      g.connect(this.sfxBus);
      src.start(now, Math.random() * 0.3, 0.24);
    }

    this.playSubPunch(150, 42, 0.22, hitLocal ? 0.36 : 0.2);

    // Subtle tactical stun ring when player is caught in the blast
    if (hitLocal) {
      const ring = ctx.createOscillator();
      ring.type = 'sine';
      ring.frequency.setValueAtTime(3420, now);
      ring.frequency.exponentialRampToValueAtTime(3180, now + 0.65);
      const rg = ctx.createGain();
      rg.gain.setValueAtTime(0.001, now);
      rg.gain.linearRampToValueAtTime(0.08, now + 0.02);
      rg.gain.exponentialRampToValueAtTime(0.001, now + 0.68);
      ring.connect(rg);
      rg.connect(this.sfxBus);
      ring.start(now);
      ring.stop(now + 0.7);
    }
  }

  playBananaSlip(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    if (
      this.playSample('banana_slip', {
        volume: 0.66,
        rateJitter: 0.05,
        cooldownMs: 80,
      })
    ) {
      return;
    }

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(980, now);
    osc.frequency.exponentialRampToValueAtTime(240, now + 0.16);
    osc.frequency.exponentialRampToValueAtTime(760, now + 0.3);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.24, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
    osc.connect(g);
    g.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.33);
  }

  playJetFlyby(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    const dir = Math.random() < 0.5 ? -1 : 1;
    if (
      this.playSample('jet_flyby', {
        volume: 0.7,
        rateJitter: 0.04,
        pan: dir * 0.84,
        panEnd: -dir * 0.84,
        panDuration: 1.55,
        cooldownMs: 280,
      })
    ) {
      return;
    }

    if (!this.noiseBuffer) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(320, now);
    bp.frequency.exponentialRampToValueAtTime(1600, now + 0.35);
    bp.frequency.exponentialRampToValueAtTime(240, now + 0.85);
    bp.Q.value = 1.6;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.38, now + 0.32);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.88);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.sfxBus);
    src.start(now, Math.random() * 0.4, 0.9);
  }

  playRageRoar(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    if (
      this.playSample('rage_roar', {
        volume: 0.82,
        rate: 1.0,
        rateJitter: 0.04,
        cooldownMs: 400,
      })
    ) {
      this.playSubPunch(120, 42, 0.24, 0.26);
      return;
    }

    const ctx = this.ctx;
    const now = ctx.currentTime;

    // Fierce delivery-rider enraged throttle rev + urgent warning alarm chord
    const growlA = ctx.createOscillator();
    const growlB = ctx.createOscillator();
    const alarm = ctx.createOscillator();
    growlA.type = 'sawtooth';
    growlB.type = 'sawtooth';
    alarm.type = 'triangle';

    growlA.frequency.setValueAtTime(140, now);
    growlA.frequency.exponentialRampToValueAtTime(340, now + 0.18);
    growlA.frequency.exponentialRampToValueAtTime(120, now + 0.48);

    growlB.frequency.setValueAtTime(144, now);
    growlB.frequency.exponentialRampToValueAtTime(348, now + 0.18);
    growlB.frequency.exponentialRampToValueAtTime(124, now + 0.48);

    alarm.frequency.setValueAtTime(587.33, now);
    alarm.frequency.setValueAtTime(739.99, now + 0.11);
    alarm.frequency.setValueAtTime(587.33, now + 0.22);
    alarm.frequency.setValueAtTime(880, now + 0.32);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1800, now);
    lp.Q.value = 2.2;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.3, now + 0.03);
    g.gain.setValueAtTime(0.26, now + 0.34);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.52);

    growlA.connect(lp);
    growlB.connect(lp);
    alarm.connect(lp);
    lp.connect(g);
    g.connect(this.sfxBus);

    growlA.start(now);
    growlB.start(now);
    alarm.start(now);
    growlA.stop(now + 0.54);
    growlB.stop(now + 0.54);
    alarm.stop(now + 0.54);
  }

  playAnimalSound(species: 'cow' | 'sheep' | 'dog' | 'boar' | 'goose'): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    const sampleKey: SfxKey = `animal_${species}`;
    const volumeMap: Record<typeof species, number> = {
      cow: 0.78,
      sheep: 0.74,
      dog: 0.76,
      boar: 0.82,
      goose: 0.72,
    };
    if (
      this.playSample(sampleKey, {
        volume: volumeMap[species],
        rate: 1.0,
        rateJitter: 0.06,
        pan: (Math.random() * 2 - 1) * 0.25,
        cooldownMs: 220,
      })
    ) {
      return;
    }

    const ctx = this.ctx;
    const now = ctx.currentTime;

    // Formant-filtered expressive procedural animal vocalizations
    const osc = ctx.createOscillator();
    const formant = ctx.createBiquadFilter();
    formant.type = 'bandpass';
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1800;
    const g = ctx.createGain();

    let stopAt = now + 0.48;

    if (species === 'cow') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(142, now);
      osc.frequency.linearRampToValueAtTime(154, now + 0.1);
      osc.frequency.linearRampToValueAtTime(114, now + 0.44);
      formant.frequency.setValueAtTime(420, now);
      formant.frequency.linearRampToValueAtTime(340, now + 0.44);
      formant.Q.value = 2.5;
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.32, now + 0.06);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
      stopAt = now + 0.5;
    } else if (species === 'sheep') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(375, now);
      osc.frequency.linearRampToValueAtTime(315, now + 0.38);
      // Natural bleat vibrato LFO
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      lfo.frequency.value = 16;
      lfoGain.gain.value = 24;
      lfo.connect(lfoGain);
      lfoGain.connect(osc.frequency);
      lfo.start(now);
      lfo.stop(now + 0.42);

      formant.frequency.setValueAtTime(1050, now);
      formant.Q.value = 3.2;
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.28, now + 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
      stopAt = now + 0.42;
    } else if (species === 'dog') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(460, now);
      osc.frequency.exponentialRampToValueAtTime(210, now + 0.09);
      osc.frequency.setValueAtTime(510, now + 0.14);
      osc.frequency.exponentialRampToValueAtTime(225, now + 0.25);
      formant.frequency.setValueAtTime(860, now);
      formant.Q.value = 2.0;
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.28, now + 0.012);
      g.gain.exponentialRampToValueAtTime(0.01, now + 0.11);
      g.gain.linearRampToValueAtTime(0.3, now + 0.155);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
      stopAt = now + 0.3;
    } else if (species === 'boar') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(185, now);
      osc.frequency.exponentialRampToValueAtTime(84, now + 0.26);
      formant.frequency.setValueAtTime(320, now);
      formant.Q.value = 2.2;
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.34, now + 0.025);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
      stopAt = now + 0.32;
    } else {
      // Goose nasal resonant honk
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(640, now);
      osc.frequency.linearRampToValueAtTime(505, now + 0.2);
      formant.frequency.setValueAtTime(1320, now);
      formant.Q.value = 3.8;
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.28, now + 0.018);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
      stopAt = now + 0.26;
    }

    osc.connect(formant);
    formant.connect(lp);
    lp.connect(g);
    g.connect(this.sfxBus);
    osc.start(now);
    osc.stop(stopAt);
  }

  playFuelChime(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    if (
      this.playSample('fuel_chime', {
        volume: 0.56,
        rateJitter: 0.02,
        cooldownMs: 120,
      })
    ) {
      return;
    }

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const notes = [659.25, 880, 1174.66, 1318.5];
    for (let i = 0; i < notes.length; i++) {
      const t = now + i * 0.05;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(notes[i], t);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.22, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      osc.connect(g);
      g.connect(this.sfxBus);
      osc.start(t);
      osc.stop(t + 0.17);
    }
  }

  playTruckCrash(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    const playedHorn = this.playSample('truck_horn', {
      volume: 0.72,
      rate: 0.96,
      rateJitter: 0.04,
      pan: -0.15,
      cooldownMs: 120,
    });
    const playedCrash = this.playSample('crash', {
      volume: 0.84,
      rate: 0.9,
      rateJitter: 0.04,
      pan: 0.15,
      delay: 0.03,
      cooldownMs: 90,
    });
    if (playedHorn || playedCrash) {
      this.playSubPunch(105, 28, 0.34, 0.42);
      return;
    }

    // Procedural fallback
    if (!this.noiseBuffer) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const hornA = ctx.createOscillator();
    const hornB = ctx.createOscillator();
    hornA.type = 'sawtooth';
    hornB.type = 'sawtooth';
    hornA.frequency.setValueAtTime(185, now);
    hornB.frequency.setValueAtTime(233, now);
    const hg = ctx.createGain();
    hg.gain.setValueAtTime(0.24, now);
    hg.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    hornA.connect(hg);
    hornB.connect(hg);
    hg.connect(this.sfxBus);
    hornA.start(now);
    hornB.start(now);
    hornA.stop(now + 0.44);
    hornB.stop(now + 0.44);

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1500, now);
    lp.frequency.exponentialRampToValueAtTime(160, now + 0.48);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.45, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.52);
    src.connect(lp);
    lp.connect(ng);
    ng.connect(this.sfxBus);
    src.start(now, Math.random() * 0.5, 0.54);
  }

  playBlockPlace(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    if (
      this.playSample('block_place', {
        volume: 0.62,
        rate: 1.06,
        rateJitter: 0.1,
        cooldownMs: 45,
      })
    ) {
      return;
    }
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    const baseFreq = 210 + Math.random() * 40;
    osc.frequency.setValueAtTime(baseFreq * 1.45, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.72, now + 0.065);
    g.gain.setValueAtTime(0.28, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
    osc.connect(g);
    g.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.08);
  }

  private lastNoStockMs = 0;

  /** Crisp Nintendo/Zelda-style descending double-bonk cue when placing a block with 0 stock. */
  playNoStock(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    const nowMs = performance.now();
    if (nowMs - this.lastNoStockMs < 180) return;
    this.lastNoStockMs = nowMs;

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const notes: readonly [number, number, number][] = [
      [310, 255, 0.0],
      [220, 165, 0.078],
    ];

    for (const [startHz, endHz, offset] of notes) {
      const t0 = now + offset;
      const osc = ctx.createOscillator();
      const over = ctx.createOscillator();
      const lp = ctx.createBiquadFilter();
      const g = ctx.createGain();

      osc.type = 'triangle';
      over.type = 'sine';
      osc.frequency.setValueAtTime(startHz, t0);
      osc.frequency.exponentialRampToValueAtTime(endHz, t0 + 0.072);
      over.frequency.setValueAtTime(startHz * 1.5, t0);
      over.frequency.exponentialRampToValueAtTime(endHz * 1.5, t0 + 0.072);

      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(980, t0);

      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(0.24, t0 + 0.008);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.085);

      osc.connect(lp);
      over.connect(lp);
      lp.connect(g);
      g.connect(this.sfxBus);

      osc.start(t0);
      over.start(t0);
      osc.stop(t0 + 0.09);
      over.stop(t0 + 0.09);
    }
  }

  playBlockBreak(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    if (
      this.playSample('block_break', {
        volume: 0.56,
        rate: 1.08,
        rateJitter: 0.1,
        cooldownMs: 55,
      })
    ) {
      return;
    }
    const ctx = this.ctx;
    const now = ctx.currentTime;

    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(720 + Math.random() * 260, now);
      bp.Q.value = 1.4;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.32, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
      src.connect(bp);
      bp.connect(ng);
      ng.connect(this.sfxBus);
      src.start(now, Math.random() * 0.8, 0.12);
    }

    const osc = ctx.createOscillator();
    const og = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(165, now);
    osc.frequency.exponentialRampToValueAtTime(68, now + 0.09);
    og.gain.setValueAtTime(0.16, now);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
    osc.connect(og);
    og.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  playFootstep(sprinting = false, surface: FootSurface = 'stone'): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    this.footstepParity = -this.footstepParity;
    const pan = this.footstepParity * (sprinting ? 0.2 : 0.14);

    const key: SfxKey =
      surface === 'grass'
        ? 'footstep_grass'
        : surface === 'wood'
          ? 'footstep_wood'
          : sprinting
            ? 'footstep_run'
            : 'footstep';

    const volume =
      surface === 'grass'
        ? sprinting
          ? 0.48
          : 0.34
        : surface === 'wood'
          ? sprinting
            ? 0.48
            : 0.36
          : sprinting
            ? 0.46
            : 0.34;

    const rate =
      surface === 'stone'
        ? sprinting
          ? 1.04
          : 0.98
        : sprinting
          ? 1.14
          : 0.96;

    if (
      this.playSample(key, {
        volume,
        rate,
        rateJitter: 0.1,
        pan,
        cooldownMs: sprinting ? 105 : 145,
      })
    ) {
      return;
    }

    if (
      key !== 'footstep' &&
      this.playSample('footstep', {
        volume: sprinting ? 0.38 : 0.28,
        rate: sprinting ? 1.12 : 1.0,
        rateJitter: 0.12,
        pan,
        cooldownMs: sprinting ? 105 : 145,
      })
    ) {
      return;
    }

    if (!this.noiseBuffer) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime((sprinting ? 580 : 420) + Math.random() * 140, now);
    const g = ctx.createGain();
    g.gain.setValueAtTime(sprinting ? 0.15 : 0.09, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    src.connect(lp);
    lp.connect(g);
    g.connect(this.sfxBus);
    src.start(now, Math.random() * 1.2, 0.065);
  }

  playJump(sprinting = false): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    if (
      this.playSample('jump', {
        volume: sprinting ? 0.5 : 0.42,
        rate: sprinting ? 1.05 : 1.0,
        rateJitter: 0.05,
        cooldownMs: 140,
      })
    ) {
      return;
    }

    // Natural cloth-air pushoff fallback (no cartoon synth boing)
    if (!this.noiseBuffer) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(320, now);
    bp.frequency.exponentialRampToValueAtTime(920, now + 0.11);
    bp.Q.value = 1.2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.14, now + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.sfxBus);
    src.start(now, Math.random() * 1.1, 0.13);
  }

  playLand(impactSpeed: number, surface: FootSurface = 'stone', avatarIdx?: number): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    // Flat jumps land around ~9.2 m/s; reserve heavy landing for real 3+ block drops
    const heavy = impactSpeed >= 14.5;
    const intensity = clamp((impactSpeed - 2.2) / 12.5, 0.2, 1.0);
    const key: SfxKey = heavy ? 'land_heavy' : 'land_soft';

    const played = this.playSample(key, {
      volume: heavy ? 0.56 : 0.26 + intensity * 0.18,
      rate: surface === 'wood' ? 1.08 : surface === 'grass' ? 0.94 : 1.0,
      rateJitter: 0.05,
      lowpassHz: surface === 'grass' ? 2400 : undefined,
      cooldownMs: 140,
    });

    if (surface !== 'stone') {
      this.playSample(surface === 'grass' ? 'footstep_grass' : 'footstep_wood', {
        volume: 0.16 + intensity * 0.1,
        rate: 0.9,
        rateJitter: 0.06,
        cooldownMs: 120,
      });
    }

    if (heavy) {
      this.playSubPunch(96, 36, 0.13, 0.14);
      this.playHurtVoice(false, true, avatarIdx);
    }

    if (played) return;

    this.playSubPunch(heavy ? 105 : 130, 42, heavy ? 0.13 : 0.07, heavy ? 0.2 : 0.12);
  }

  playMeleeStrike(heavy = false): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    if (
      this.playSample('melee_strike', {
        volume: heavy ? 0.72 : 0.54,
        rate: heavy ? 0.94 : 1.06,
        rateJitter: 0.07,
        pan: (Math.random() * 2 - 1) * 0.18,
        cooldownMs: 90,
      })
    ) {
      return;
    }
    this.playSwing();
  }

  playEmptySwing(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    if (
      this.playSample('empty_swing', {
        volume: 0.42,
        rate: 1.04,
        rateJitter: 0.08,
        pan: (Math.random() * 2 - 1) * 0.12,
        cooldownMs: 110,
      })
    ) {
      return;
    }
    if (!this.noiseBuffer) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(980, now);
    bp.frequency.exponentialRampToValueAtTime(420, now + 0.1);
    bp.Q.value = 1.4;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.12, now + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.sfxBus);
    src.start(now, Math.random() * 1.1, 0.12);
  }

  playDismount(dismounting: boolean): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    if (
      this.playSample('dismount', {
        volume: 0.52,
        rate: dismounting ? 0.94 : 1.14,
        rateJitter: 0.04,
        cooldownMs: 120,
      })
    ) {
      return;
    }
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    if (dismounting) {
      osc.frequency.setValueAtTime(420, now);
      osc.frequency.exponentialRampToValueAtTime(220, now + 0.14);
    } else {
      osc.frequency.setValueAtTime(240, now);
      osc.frequency.exponentialRampToValueAtTime(520, now + 0.14);
    }
    g.gain.setValueAtTime(0.22, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(g);
    g.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.17);
  }

  playShopBuy(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    if (
      this.playSample('shop_buy', {
        volume: 0.56,
        rate: 1.02,
        rateJitter: 0.04,
        cooldownMs: 65,
      })
    ) {
      return;
    }
    this.playPickup();
  }

  playTeleport(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    if (
      this.playSample('teleport', {
        volume: 0.68,
        rate: 1.0,
        rateJitter: 0.03,
        pan: -0.25,
        panEnd: 0.25,
        panDuration: 0.65,
        cooldownMs: 200,
      })
    ) {
      return;
    }
    this.playSpawnChime();
  }

  playHarvest(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    if (
      this.playSample('harvest', {
        volume: 0.58,
        rate: 1.04,
        rateJitter: 0.05,
        cooldownMs: 120,
      })
    ) {
      return;
    }
    this.playFuelChime();
  }

  playShieldActivate(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    if (
      this.playSample('shield_on', {
        volume: 0.6,
        rate: 1.0,
        rateJitter: 0.02,
        cooldownMs: 200,
      })
    ) {
      return;
    }
    this.playSpawnChime();
  }

  playIntruderAlert(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    if (
      this.playSample('intruder_alert', {
        volume: 0.64,
        rate: 1.05,
        rateJitter: 0.02,
        cooldownMs: 300,
      })
    ) {
      return;
    }
    this.playHorn();
  }

  playSkillSfx(kind: string, pan = 0): boolean {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return false;
    const buffer = this.skillSamples.get(kind);
    if (buffer) {
      const cooldown = kind === 'skill_arm' ? 50 : 60;
      const perfNow = performance.now();
      const prev = this.lastSkillPlayedMs.get(kind) ?? -1e9;
      if (perfNow - prev < cooldown) return true;
      this.lastSkillPlayedMs.set(kind, perfNow);

      const ctx = this.ctx;
      const now = ctx.currentTime;
      const src = ctx.createBufferSource();
      src.buffer = buffer;

      const rate = clamp(1 + (Math.random() * 2 - 1) * 0.04, 0.85, 1.15);
      src.playbackRate.setValueAtTime(rate, now);

      const isImpact =
        kind.endsWith('_impact') ||
        kind.endsWith('_burst') ||
        kind === 'beam_fire' ||
        kind === 'snare_snap';
      const vol =
        kind === 'skill_arm'
          ? 0.46
          : kind.startsWith('relic_')
            ? 0.68
            : isImpact
              ? 0.76
              : 0.64;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(vol, now);
      src.connect(gain);

      if (typeof ctx.createStereoPanner === 'function' && Math.abs(pan) > 0.02) {
        const panner = ctx.createStereoPanner();
        panner.pan.setValueAtTime(clamp(pan, -0.85, 0.85), now);
        gain.connect(panner);
        panner.connect(this.sfxBus);
      } else {
        gain.connect(this.sfxBus);
      }

      src.start(now);

      if (
        kind === 'meteor_impact' ||
        kind === 'singularity_burst' ||
        kind === 'beam_fire' ||
        kind === 'rift_burst'
      ) {
        this.playSubPunch(96, 28, 0.24, 0.22);
      }
      return true;
    }

    if (this.skillSynth) {
      return this.skillSynth.play(kind, this.ctx, this.sfxBus, this.noiseBuffer, pan);
    }
    if (!SKILL_SYNTH_KINDS.has(kind)) return false;

    if (!this.skillSynthLoading) {
      this.skillSynthLoading = import('./SkillAudioSynth')
        .then(({ SkillAudioSynth: Ctor }) => {
          this.skillSynth = new Ctor();
          return this.skillSynth;
        })
        .catch(() => {
          this.skillSynthLoading = null;
          return null;
        });
    }
    void this.skillSynthLoading.then((synth) => {
      if (!synth || !this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
      synth.play(kind, this.ctx, this.sfxBus, this.noiseBuffer, pan);
    });
    return true;
  }

  playUiClick(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    if (
      this.playSample('ui_click', {
        volume: 0.34,
        rate: 1.08,
        rateJitter: 0.05,
        cooldownMs: 40,
      })
    ) {
      return;
    }
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(760, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.04);
    g.gain.setValueAtTime(0.12, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
    osc.connect(g);
    g.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.05);
  }

  /**
   * Smooth airy rising glass-whoosh + soft crystalline pop (~0.14s) when a radial wheel expands.
   */
  playWheelOpen(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    const perfNow = performance.now();
    if (perfNow - this.lastWheelOpenMs < 45) return;
    this.lastWheelOpenMs = perfNow;

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const noiseBuf = this.pinkNoiseBuffer ?? this.noiseBuffer;

    // 1. Airy rising glass-whoosh filtered noise (~0.135s)
    if (noiseBuf) {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(640, now);
      bp.frequency.exponentialRampToValueAtTime(2480, now + 0.125);
      bp.Q.value = 1.65;

      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.0001, now);
      ng.gain.linearRampToValueAtTime(0.06, now + 0.032);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.138);

      src.connect(bp);
      bp.connect(ng);
      ng.connect(this.sfxBus);
      src.start(now, Math.random() * 1.3, 0.145);
    }

    // 2. Soft crystalline pop (fundamental sine rising smoothly)
    const body = ctx.createOscillator();
    const bodyGain = ctx.createGain();
    body.type = 'sine';
    body.frequency.setValueAtTime(520, now);
    body.frequency.exponentialRampToValueAtTime(880, now + 0.095);
    bodyGain.gain.setValueAtTime(0.0001, now);
    bodyGain.gain.linearRampToValueAtTime(0.092, now + 0.012);
    bodyGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.138);
    body.connect(bodyGain);
    bodyGain.connect(this.sfxBus);
    body.start(now);
    body.stop(now + 0.145);

    // 3. Delicate crystalline upper shimmer (5th/octave overtone)
    const shimmer = ctx.createOscillator();
    const shimmerGain = ctx.createGain();
    shimmer.type = 'sine';
    shimmer.frequency.setValueAtTime(1320, now + 0.01);
    shimmer.frequency.exponentialRampToValueAtTime(1760, now + 0.105);
    shimmerGain.gain.setValueAtTime(0.0001, now + 0.01);
    shimmerGain.gain.linearRampToValueAtTime(0.036, now + 0.022);
    shimmerGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.132);
    shimmer.connect(shimmerGain);
    shimmerGain.connect(this.sfxBus);
    shimmer.start(now + 0.01);
    shimmer.stop(now + 0.14);
  }

  /**
   * Crisp delicate tactile detent click (~0.035s) when gliding across radial slots
   * (slightly higher pitch on L2 vs L1), or distinct soft dual-tone notch shift (~0.075s)
   * when switching between concentric layers.
   */
  playWheelTick(layer = 0, isLayerSwitch = false): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    const perfNow = performance.now();
    const cooldown = isLayerSwitch ? 30 : 20;
    if (perfNow - this.lastWheelTickMs < cooldown) return;
    this.lastWheelTickMs = perfNow;

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const layerIdx = Math.max(0, Math.floor(layer));

    if (isLayerSwitch) {
      // Distinct soft dual-tone notch shift (~0.075s)
      const ascending = layerIdx > 0;
      const f1Start = ascending ? 620 : 860;
      const f1End = ascending ? 540 : 720;
      const f2Start = ascending ? 960 : 650;
      const f2End = ascending ? 1140 : 540;

      // First notch detent
      const osc1 = ctx.createOscillator();
      const g1 = ctx.createGain();
      osc1.type = 'triangle';
      osc1.frequency.setValueAtTime(f1Start, now);
      osc1.frequency.exponentialRampToValueAtTime(f1End, now + 0.028);
      g1.gain.setValueAtTime(0.0001, now);
      g1.gain.linearRampToValueAtTime(0.075, now + 0.004);
      g1.gain.exponentialRampToValueAtTime(0.0001, now + 0.032);
      osc1.connect(g1);
      g1.connect(this.sfxBus);
      osc1.start(now);
      osc1.stop(now + 0.036);

      // Second settled ring tone
      const t2 = now + 0.024;
      const osc2 = ctx.createOscillator();
      const g2 = ctx.createGain();
      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(f2Start, t2);
      osc2.frequency.exponentialRampToValueAtTime(f2End, t2 + 0.046);
      g2.gain.setValueAtTime(0.0001, t2);
      g2.gain.linearRampToValueAtTime(0.095, t2 + 0.005);
      g2.gain.exponentialRampToValueAtTime(0.0001, t2 + 0.052);
      osc2.connect(g2);
      g2.connect(this.sfxBus);
      osc2.start(t2);
      osc2.stop(t2 + 0.056);

      // Subtle tactile air tick on the layer step
      if (this.noiseBuffer) {
        const src = ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        const hp = ctx.createBiquadFilter();
        hp.type = 'bandpass';
        hp.frequency.setValueAtTime(ascending ? 2600 : 1950, t2);
        hp.Q.value = 2.0;
        const ng = ctx.createGain();
        ng.gain.setValueAtTime(0.0001, t2);
        ng.gain.linearRampToValueAtTime(0.03, t2 + 0.003);
        ng.gain.exponentialRampToValueAtTime(0.0001, t2 + 0.022);
        src.connect(hp);
        hp.connect(ng);
        ng.connect(this.sfxBus);
        src.start(t2, Math.random() * 1.4, 0.026);
      }
      return;
    }

    // Standard single-slot tactile detent click (~0.035s), higher pitch on L2+ vs L1
    const jitter = 1 + (Math.random() * 2 - 1) * 0.018;
    const baseHz = (layerIdx >= 1 ? 1140 : 880) * jitter;

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(baseHz, now);
    osc.frequency.exponentialRampToValueAtTime(baseHz * 0.72, now + 0.03);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.085, now + 0.0025);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.034);
    osc.connect(g);
    g.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.038);

    // Micro crisp transient click
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(layerIdx >= 1 ? 3800 : 3200, now);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.0001, now);
      ng.gain.linearRampToValueAtTime(0.026, now + 0.002);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.014);
      src.connect(hp);
      hp.connect(ng);
      ng.connect(this.sfxBus);
      src.start(now, Math.random() * 1.4, 0.018);
    }
  }

  /**
   * Crisp crystalline power-up charge-lock ping (~0.125s) when a radial skill sector activates/locks.
   */
  playWheelLock(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    const perfNow = performance.now();
    if (perfNow - this.lastWheelLockMs < 45) return;
    this.lastWheelLockMs = perfNow;

    const ctx = this.ctx;
    const now = ctx.currentTime;

    // 1. Snappy magnetic charge-up octave sweep (~0.045s)
    const snap = ctx.createOscillator();
    const snapGain = ctx.createGain();
    snap.type = 'triangle';
    snap.frequency.setValueAtTime(660, now);
    snap.frequency.exponentialRampToValueAtTime(1320, now + 0.036);
    snapGain.gain.setValueAtTime(0.0001, now);
    snapGain.gain.linearRampToValueAtTime(0.072, now + 0.003);
    snapGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.046);
    snap.connect(snapGain);
    snapGain.connect(this.sfxBus);
    snap.start(now);
    snap.stop(now + 0.05);

    // 2. Pure crystalline lock ping fundamental (E6 ~ 1318.5Hz)
    const tPing = now + 0.012;
    const ping = ctx.createOscillator();
    const pingGain = ctx.createGain();
    ping.type = 'sine';
    ping.frequency.setValueAtTime(1318.5, tPing);
    ping.frequency.exponentialRampToValueAtTime(1332, tPing + 0.105);
    pingGain.gain.setValueAtTime(0.0001, tPing);
    pingGain.gain.linearRampToValueAtTime(0.095, tPing + 0.005);
    pingGain.gain.exponentialRampToValueAtTime(0.0001, tPing + 0.112);
    ping.connect(pingGain);
    pingGain.connect(this.sfxBus);
    ping.start(tPing);
    ping.stop(tPing + 0.118);

    // 3. Delicate crystalline fifth/octave harmonic shimmer (B6 -> E7)
    const tHarm = now + 0.018;
    const harm = ctx.createOscillator();
    const harmGain = ctx.createGain();
    harm.type = 'sine';
    harm.frequency.setValueAtTime(1975.5, tHarm);
    harm.frequency.exponentialRampToValueAtTime(2637, tHarm + 0.055);
    harmGain.gain.setValueAtTime(0.0001, tHarm);
    harmGain.gain.linearRampToValueAtTime(0.042, tHarm + 0.006);
    harmGain.gain.exponentialRampToValueAtTime(0.0001, tHarm + 0.104);
    harm.connect(harmGain);
    harmGain.connect(this.sfxBus);
    harm.start(tHarm);
    harm.stop(tHarm + 0.11);

    // 4. Micro high-frequency crystal transient sparkle
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(4200, now);
      bp.Q.value = 2.6;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.0001, now);
      ng.gain.linearRampToValueAtTime(0.022, now + 0.002);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.022);
      src.connect(bp);
      bp.connect(ng);
      ng.connect(this.sfxBus);
      src.start(now, Math.random() * 1.4, 0.026);
    }
  }

  /**
   * Clean bright confirmation chime/lock (~0.14s) when releasing on a valid radial slot.
   */
  playWheelConfirm(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    const perfNow = performance.now();
    if (perfNow - this.lastWheelConfirmMs < 45) return;
    this.lastWheelConfirmMs = perfNow;

    const ctx = this.ctx;
    const now = ctx.currentTime;

    // 1. Crisp tactile lock click-pop
    const lock = ctx.createOscillator();
    const lockGain = ctx.createGain();
    lock.type = 'triangle';
    lock.frequency.setValueAtTime(780, now);
    lock.frequency.exponentialRampToValueAtTime(1180, now + 0.042);
    lockGain.gain.setValueAtTime(0.0001, now);
    lockGain.gain.linearRampToValueAtTime(0.082, now + 0.004);
    lockGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.052);
    lock.connect(lockGain);
    lockGain.connect(this.sfxBus);
    lock.start(now);
    lock.stop(now + 0.058);

    // 2. Clean bright crystalline chime (C6 + G6 perfect fifth)
    const tChime = now + 0.02;
    const chime1 = ctx.createOscillator();
    const cg1 = ctx.createGain();
    chime1.type = 'sine';
    chime1.frequency.setValueAtTime(1046.5, tChime);
    chime1.frequency.exponentialRampToValueAtTime(1062, tChime + 0.11);
    cg1.gain.setValueAtTime(0.0001, tChime);
    cg1.gain.linearRampToValueAtTime(0.095, tChime + 0.006);
    cg1.gain.exponentialRampToValueAtTime(0.0001, tChime + 0.12);
    chime1.connect(cg1);
    cg1.connect(this.sfxBus);
    chime1.start(tChime);
    chime1.stop(tChime + 0.125);

    const chime2 = ctx.createOscillator();
    const cg2 = ctx.createGain();
    chime2.type = 'sine';
    chime2.frequency.setValueAtTime(1568, tChime + 0.008);
    cg2.gain.setValueAtTime(0.0001, tChime + 0.008);
    cg2.gain.linearRampToValueAtTime(0.048, tChime + 0.015);
    cg2.gain.exponentialRampToValueAtTime(0.0001, tChime + 0.118);
    chime2.connect(cg2);
    cg2.connect(this.sfxBus);
    chime2.start(tChime + 0.008);
    chime2.stop(tChime + 0.124);
  }

  /**
   * Soft downward muted glass tuck/whoosh (~0.11s) when cancelling at center or dismissing wheel.
   */
  playWheelClose(cancelled = false): void {
    if (!this.canPlaySfx() || !this.ctx || !this.sfxBus) return;
    const perfNow = performance.now();
    if (perfNow - this.lastWheelCloseMs < 45) return;
    this.lastWheelCloseMs = perfNow;

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const noiseBuf = this.pinkNoiseBuffer ?? this.noiseBuffer;

    // 1. Soft downward filtered glass tuck whoosh
    if (noiseBuf) {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(cancelled ? 1480 : 1720, now);
      bp.frequency.exponentialRampToValueAtTime(420, now + 0.102);
      bp.Q.value = 1.4;

      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.0001, now);
      ng.gain.linearRampToValueAtTime(cancelled ? 0.044 : 0.036, now + 0.014);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.108);

      src.connect(bp);
      bp.connect(ng);
      ng.connect(this.sfxBus);
      src.start(now, Math.random() * 1.3, 0.114);
    }

    // 2. Muted downward glass settle tone
    const osc = ctx.createOscillator();
    const lp = ctx.createBiquadFilter();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(cancelled ? 540 : 620, now);
    osc.frequency.exponentialRampToValueAtTime(cancelled ? 270 : 340, now + 0.1);
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1400, now);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(cancelled ? 0.068 : 0.056, now + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.108);

    osc.connect(lp);
    lp.connect(g);
    g.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.114);
  }
}
