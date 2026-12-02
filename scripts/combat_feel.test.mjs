import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, watch: null }, appType: 'custom' });
after(() => vite.close());
const { CombatFeel, SoloSurvival, combatImpactTier } = await vite.ssrLoadModule('/src/game/CombatFeel.ts');
const { FixedStepClock, FIXED_STEP_SEC } = await vite.ssrLoadModule('/src/game/FixedStepClock.ts');
const { PlayerPhysics } = await vite.ssrLoadModule('/src/game/PlayerPhysics.ts');
const { WEAPONS } = await vite.ssrLoadModule('/src/game/types.ts');

test('fixed-step is independent of 30–144 Hz refresh and caps slow-frame catchup', () => {
  for (const fps of [30, 60, 120, 144]) {
    const clock = new FixedStepClock();
    let ticks = 0;
    for (let f = 0; f < fps; f++) {
      clock.advance(1 / fps);
      while (clock.takeStep()) ticks++;
      assert.ok(clock.alpha >= 0 && clock.alpha < 1);
    }
    assert.equal(ticks, 60, `${fps} Hz`);
  }
  const clock = new FixedStepClock();
  clock.advance(1);
  assert.deepEqual(Array.from({ length: 4 }, () => clock.takeStep()), [true, true, true, false]);
  clock.advance(FIXED_STEP_SEC, 0.38);
  assert.equal(clock.takeStep(), false);
  assert.ok(Math.abs(clock.alpha - 0.38) < 1e-8);
  clock.reset();
  assert.equal(clock.alpha, 0);
});

test('hitstop lasts 2 / 6 / 8 ticks, cannot stack and cannot pause multiplayer', () => {
  const feel = new CombatFeel();
  for (const [tier, ticks] of [['light', 2], ['heavy', 6], ['finisher', 8]]) {
    feel.impact(tier);
    feel.impact('light');
    assert.deepEqual(Array.from({ length: ticks + 1 }, () => feel.consumeHitstop(true)), [...Array(ticks).fill(true), false]);
  }
  assert.equal(combatImpactTier(24), 'light');
  assert.equal(combatImpactTier(38), 'heavy');
  assert.equal(combatImpactTier(24, true), 'finisher');
  feel.impact('finisher');
  assert.equal(feel.consumeHitstop(false), false);
  assert.equal(feel.consumeHitstop(true), false);
});

test('hit and pickup chains expire separately; heat stays locked below peak until cooldown', () => {
  const feel = new CombatFeel();
  assert.equal(feel.addHits(12), 4);
  assert.equal(feel.addHits(), 5);
  assert.equal(feel.addPickup(), 1);
  assert.equal(feel.addPickup(), 2);
  feel.update(2.5);
  assert.equal(feel.hitChain, 0);
  assert.equal(feel.pickupChain, 2);
  feel.addHeat(48);
  feel.addHeat(56);
  feel.addHeat(62);
  assert.equal(feel.heat, 1);
  assert.equal(feel.overheated, true);
  feel.update(1);
  assert.ok(feel.heat < 1 && feel.heat > 0.32);
  assert.equal(feel.overheated, true);
  feel.update(1.6);
  assert.equal(feel.overheated, false);
  assert.equal(feel.pickupChain, 0);
});

test('solo grace preserves one HP only once; an ordinary hit does not alter PvP rules', () => {
  const guard = new SoloSurvival();
  assert.equal(guard.damage(18, 100, 8), 6);
  assert.equal(guard.damage(10, 100, 30), 9);
  assert.ok(guard.damage(1, 100, 10) >= 1);
  guard.damage(60, 100, 8);
  assert.equal(guard.damage(10, 100, 30), 9);
  for (const solo of [false, true]) {
    const p = new PlayerPhysics('local', 'Rider', 0, 0);
    p.state.hp = 10;
    p.state.invulnTimer = 0;
    assert.equal(p.applyExternalHit(32, 3, false, solo), !solo);
    assert.equal(p.state.hp, solo ? 1 : 0);
  }
});

test('released ride attack is buffered and a reach bonus applies to solo bots only', () => {
  const outcomes = [[false, true, 0], [true, false, 0], [true, true, 1]];
  for (const [solo, isBot, expected] of outcomes) {
    const p = new PlayerPhysics('local', 'Rider', 0, 0);
    const rival = { ...p.state, id: 'target', isLocal: false, isBot, invulnTimer: 0, x: p.state.x + WEAPONS[0].reach + 0.16 };
    let hits = 0;
    const swings = [];
    const cb = { onAttackSwing: (side) => swings.push(side), onHitLanded: () => hits++, onBoostPad() {}, onNearMiss() {}, onCrash() {}, onParticles() {} };
    const tick = () => p.update(FIXED_STEP_SEC, [rival], [], cb, undefined, undefined, undefined, undefined, solo);
    p.queueAttack(2);
    for (let i = 0; i < 16; i++) tick();
    assert.equal(hits, expected);
    p.queueAttack(1);
    for (let i = 0; i < 12; i++) tick();
    assert.deepEqual(swings, [2, 1]);
  }
});
