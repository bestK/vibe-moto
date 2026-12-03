import { test } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { readFile, stat } from 'node:fs/promises';

const source = await readFile(new URL('./RetroAudio.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
  .replace(/^import .*;\s*$/gm, '')
  .replace('export class RetroAudio', 'class RetroAudio');
const { RetroAudio } = await import(`data:text/javascript,${encodeURIComponent('class SkillAudioSynth {}\n' + js + '\nexport { RetroAudio };')}`);

function setup() {
  const events = [];
  const param = () => ({ value: 1, setValueAtTime(v, t) { events.push(['set', v, t]); }, linearRampToValueAtTime(v, t) { events.push(['linear', v, t]); }, exponentialRampToValueAtTime(v, t) { events.push(['exp', v, t]); }, cancelScheduledValues() {} });
  const node = () => ({ gain: param(), frequency: param(), connect() {}, start() { events.push(['start']); }, stop() {} });
  const audio = new RetroAudio();
  audio.ctx = { currentTime: 1, state: 'running', createOscillator: node, createGain: node, createBufferSource: node, createBiquadFilter: node };
  audio.initialized = true;
  audio.masterGain = node(); audio.sfxBus = node(); audio.musicInput = node(); audio.musicDuck = node(); audio.musicFocus = node();
  return { audio, events };
}

test('title preparation decodes sequentially without a live audio context', async () => {
  let liveContexts = 0, active = 0, maximum = 0, decoded = 0;
  globalThis.window = {
    AudioContext: class { constructor() { liveContexts++; } },
    OfflineAudioContext: class {
      async decodeAudioData() { active++; maximum = Math.max(maximum, active); await Promise.resolve(); active--; decoded++; return {}; }
    },
  };
  const oldFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) });
  try {
    const audio = new RetroAudio();
    audio.prepareSamples();
    audio.prepareSamples();
    for (let i = 0; i < 100 && decoded < 6; i++) await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(decoded, 6);
    assert.equal(maximum, 1);
    assert.equal(liveContexts, 0);
    assert.equal(audio.samples.size, 6);
  } finally { globalThis.fetch = oldFetch; delete globalThis.window; }
});

test('music effects and active-window scheduling', () => {
  const { audio, events } = setup();
  audio.updateCombatMusic(0, 1, 0.016, false);
  assert.equal(events.length, 0);
  audio.cueHeavyWindup();
  assert.ok(events.some(e => e[0] === 'linear' && e[1] === 0.48));
  audio.cueDamageFocus();
  assert.ok(events.some(e => e[0] === 'exp' && e[1] === 650));
  audio.updateCombatMusic(0, 1, 0.016, false);
  assert.ok(events.some(e => e[0] === 'start'));
});

test('heartbeat and drums do not duplicate per frame or play while muted', () => {
  const { audio, events } = setup();
  audio.updateCombatMusic(6, 0.2, 0.016, true);
  const count = events.filter(e => e[0] === 'start').length;
  audio.updateCombatMusic(6, 0.2, 0.016, true);
  assert.equal(events.filter(e => e[0] === 'start').length, count);
  audio.muted = true;
  audio.ctx.currentTime += 2;
  audio.updateCombatMusic(6, 0.2, 0.016, true);
  assert.equal(events.filter(e => e[0] === 'start').length, count);
});

test('Cyber Neko (12) and Officer (13) route select, attack, heavy, hurt and KO to dedicated clips', async () => {
  const { audio } = setup();
  const played = [];
  audio.playSample = (key) => {
    played.push(key);
    return true;
  };
  for (const id of [9, 12, 13]) {
    audio.lastAttackVoiceMs = -10000;
    audio.lastHurtVoiceMs = -10000;
    audio.playSelectVoice(id);
    audio.lastAttackVoiceMs = -10000;
    audio.playAttackVoice(false, id);
    audio.lastAttackVoiceMs = -10000;
    audio.playAttackVoice(true, id);
    audio.lastHurtVoiceMs = -10000;
    audio.playHurtVoice(false, false, id);
    audio.lastHurtVoiceMs = -10000;
    audio.playHurtVoice(true, false, id);
  }
  assert.deepEqual(played, [
    'voice_select_9', 'voice_atk_9', 'voice_atk_heavy_9', 'voice_hurt_9', 'voice_ko_9',
    'voice_select_12', 'voice_atk_12', 'voice_atk_heavy_12', 'voice_hurt_12', 'voice_ko_12',
    'voice_select_13', 'voice_atk_13', 'voice_atk_heavy_13', 'voice_hurt_13', 'voice_ko_13',
  ]);
  for (const key of played) {
    const info = await stat(new URL(`../../public/sfx/${key}.mp3`, import.meta.url));
    assert.ok(info.size > 1000, `${key}.mp3 should be non-empty`);
  }
});
