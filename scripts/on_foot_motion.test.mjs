import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] }, appType: 'custom' });
after(() => vite.close());
const { OnFootController } = await vite.ssrLoadModule('/src/game/OnFootController.ts');
const { openWorldGroundY } = await vite.ssrLoadModule('/src/game/RoadMath.ts');
const voxels = { getSupportHeight: () => -Infinity, overlapsBox: () => false, getBlock: () => null, raycast: () => null };
const base = { forward: 0, strafe: 0, jump: false, sprint: false, lookYawDelta: 0, lookPitchDelta: 0 };
function setup() {
  const c = new OnFootController();
  Object.assign(c.state, { active: true, wx: 1000, ws: 1000, wy: openWorldGroundY(1000, 1000), grounded: true });
  Object.assign(c.state.parkedBike, { wx: 2000, ws: 2000 });
  return c;
}
function step(c, input = {}, cb) { c.update(0.01, { ...base, ...input }, voxels, cb); }

test('held jump rises higher than a released pulse, without repeating', () => {
  function run(held) {
    const c = setup(); let jumps = 0; let peak = c.state.wy;
    for (let i = 0; i < 150; i++) {
      step(c, { jump: held ? i < 60 : false, jumpPressed: !held && i === 0 }, { onJump: () => jumps++ });
      peak = Math.max(peak, c.state.wy);
    }
    assert.equal(jumps, 1);
    return peak;
  }
  assert.ok(run(true) - run(false) > 0.6);
});

test('landing buffer consumes a released tap once', () => {
  const c = setup(); let jumps = 0;
  c.state.wy += 0.3; c.state.vy = -4; c.state.grounded = false;
  for (let i = 0; i < 100; i++) step(c, { jumpPressed: i === 0 }, { onJump: () => jumps++ });
  assert.equal(jumps, 1);
});

test('stepping off a support preserves a short coyote window, not an air jump', () => {
  for (const [waitSteps, expected] of [[3, 1], [16, 0]]) {
    const c = setup();
    const top = c.state.wy + 4;
    c.state.wy = top;
    const ledge = { ...voxels, getSupportHeight: (x) => x < 1000.5 ? top : -Infinity };
    const move = () => c.update(0.01, { ...base, strafe: 1 }, ledge);
    for (let i = 0; i < 50 && c.state.grounded; i++) move();
    assert.equal(c.state.grounded, false);
    for (let i = 0; i < waitSteps; i++) move();
    let jumps = 0;
    c.update(0.01, { ...base, jumpPressed: true }, ledge, { onJump: () => jumps++ });
    assert.equal(jumps, expected);
  }
});

test('knockback is not shortened by release and coyote cannot double jump', () => {
  const c = setup(); c.applyKnockback(0, 0, 8); step(c);
  assert.ok(c.state.vy > 7);
  let jumps = 0; step(c, { jumpPressed: true }, { onJump: () => jumps++ });
  assert.equal(jumps, 0);
});

test('acceleration and reversal preserve inertia', () => {
  const c = setup(); step(c, { forward: 1 });
  assert.ok(c.state.vs > 0 && c.state.vs < 6.4);
  for (let i = 0; i < 30; i++) step(c, { forward: 1 });
  step(c, { forward: -1 }); assert.ok(c.state.vs > 0);
  for (let i = 0; i < 30; i++) step(c, { forward: -1 });
  assert.ok(c.state.vs < 0);
});
