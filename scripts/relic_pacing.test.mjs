import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';
import * as THREE from 'three';

const vite = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] }, appType: 'custom' });
after(() => vite.close());
const { RelicLastStandManager } = await vite.ssrLoadModule('/src/gameplay/relic/RelicLastStandManager.ts');
const ground = () => 0;
const coop = { hostId: 'host', hostName: 'Host', absPos: { wx: 0, wy: 0, ws: 0 } };

test('solo pacing tightens and failure assistance is bounded and recovers', () => {
  const m = new RelicLastStandManager(new THREE.Scene());
  for (let i = 0; i < 6; i++) { m.start(0, 0, ground); m.triggerGameOver(); }
  m.retry();
  assert.equal(m.runAssistLevel, 4);
  m.phase = 'fighting';
  m.spawnTimer = 0;
  m.update(0.08, 0, new THREE.Vector3(), true, ground);
  const first = m.spawnTimer;
  m.spawnTimer = 0;
  m.pendingSpawns.splice(0, m.pendingSpawns.length - 2);
  m.update(0.08, 1, new THREE.Vector3(), true, ground);
  assert.ok(m.spawnTimer < first);
  m.onWaveCleared();
  assert.equal(m.soloFailures, 3);
  assert.equal(m.getPhase(), 'upgrading');
  const choice = m.getSnapshot().upgradeChoices[0];
  assert.ok(m.selectUpgrade(choice.id));
  assert.equal(m.getPhase(), 'countdown');
  m.dispose();
});

test('consecutive solo player KOs ease future spawn pressure until a wave clear', () => {
  const m = new RelicLastStandManager(new THREE.Scene());
  m.start(0, 0, ground, coop);
  m.phase = 'fighting';
  m.recordSoloPlayerKo();
  assert.equal(m.runAssistLevel, 0);
  m.recordSoloPlayerKo();
  assert.equal(m.runAssistLevel, 2);
  m.onWaveCleared();
  assert.equal(m.runAssistLevel, 1);
  m.dispose();
});

test('co-op never inherits solo assistance and repeated clear pays once', () => {
  let coins = 0, clears = 0;
  const m = new RelicLastStandManager(new THREE.Scene(), { onAwardCoins: n => coins += n, onWaveClear: () => clears++ });
  m.start(0, 0, ground); m.triggerGameOver();
  m.start(0, 0, ground, coop);
  assert.equal(m.canUseSoloAssist(), true);
  assert.equal(m.runAssistLevel, 1);
  m.spawnTimer = 5;
  m.handleIncomingCoopEvent({ t: 'relic_join', runId: m.getCoopRunId(), from: 'guest', fromName: 'Guest' }, ground);
  assert.equal(m.canUseSoloAssist(), false);
  assert.ok(m.spawnTimer <= 1.09);
  m.coopPeers.clear();
  assert.equal(m.canUseSoloAssist(), false);
  m.joinCoop('run', 'host', 'Host', 0, 0, ground);
  assert.equal(m.canUseSoloAssist(), false);
  const event = { t: 'relic_wave_clear', runId: 'run', from: 'host', fromName: 'Host', wave: 1, bonusCoins: 65 };
  m.handleIncomingCoopEvent(event, ground);
  m.handleIncomingCoopEvent(event, ground);
  assert.equal(coins, 65);
  assert.equal(clears, 1);
  m.dispose();
});
