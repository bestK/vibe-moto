import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] }, appType: 'custom' });
after(() => vite.close());
const { RenderInterpolation } = await vite.ssrLoadModule('/src/game/RenderInterpolation.ts');
const rider = (id, s = 0) => ({ id, s, x: 0, y: 0, crashed: false, heading: 3.1, heldItems: [] });
const foot = () => ({ active: true, cameraMode: 1, wx: 0, wy: 0, ws: 2399, yaw: 3.1, facingYaw: 3.1, walkPhase: 0, parkedBike: { wx: 1, wy: 0, ws: 0, yaw: 0 } });
const car = (id, s) => ({ id, type: 0, s, x: 0 });

test('snapshots mutated inputs, interpolates cyclic positions and angles, reuses outputs', () => {
  const i = new RenderInterpolation(), l = rider('local', 2399), f = foot(), b = rider('bot', 2399), c = car(1, 2399);
  i.capture(l, f, [b], [c]);
  l.s = b.s = c.s = 1; l.x = b.x = c.x = 2; l.heading = -3.1; f.ws = 1; f.wx = 2; f.yaw = -3.1;
  const r = i.sample(l, f, [b], [c], 0.5);
  assert.equal(r.local.s, 2400); assert.equal(r.bots[0].s, 2400); assert.equal(r.traffic[0].s, 2400); assert.equal(r.foot.ws, 2400);
  assert.equal(r.local.x, 1); assert.equal(r.foot.wx, 1); assert.ok(Math.abs(r.local.heading - Math.PI) < 0.001); assert.ok(Math.abs(r.foot.yaw - Math.PI) < 0.001);
  assert.equal(l.s, 1); assert.equal(f.wx, 2);
  const again = i.sample(l, f, [b], [c], 1); assert.equal(again, r); assert.equal(again.local, r.local); assert.equal(again.foot.parkedBike.wx, 1);
});

test('matches ids, snaps new entities, jumps, crash and mode transitions', () => {
  const i = new RenderInterpolation(), l = rider('local'), f = foot(), a = rider('a'), b = rider('b', 10), c = car(1, 0);
  i.capture(l, f, [a, b], [c]);
  a.s = 2; b.s = 12; l.s = 100; f.active = false; f.wx = 100; c.s = 100;
  let r = i.sample(l, f, [b, a, rider('new', 50)], [c, car(2, 50)], 0.5);
  assert.deepEqual(r.bots.map(x => x.s), [11, 1, 50]); assert.equal(r.local.s, 100); assert.equal(r.foot.wx, 100); assert.equal(r.traffic[0].s, 100);
  i.capture(l, f, [a], []); a.crashed = true; a.s = 4;
  r = i.sample(l, f, [a], [], 0); assert.equal(r.bots[0].s, 4);
  i.reset(); l.s = 101; assert.equal(i.sample(l, f, [], [], 0).local.s, 101);
});
