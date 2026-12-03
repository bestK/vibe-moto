import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

// Use the game's Vite resolution for extensionless TypeScript imports without opening a port.
const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] },
  appType: 'custom',
});
after(() => vite.close());
const [{ ItemSystem }, { PlayerPhysics }, { StreetPursuit }, { openWorldGroundY, roadX, signedTrackDelta, wrapTrackS }] = await Promise.all([
  vite.ssrLoadModule('/src/game/ItemSystem.ts'),
  vite.ssrLoadModule('/src/game/PlayerPhysics.ts'),
  vite.ssrLoadModule('/src/gameplay/StreetPursuit.ts'),
  vite.ssrLoadModule('/src/game/RoadMath.ts'),
]);

const noop = () => {};
const STEP = 0.02;
const FIST_REACH = 2.55;

function riderAt(s = 100, x = 0, speed = 25, autoSide) {
  const player = new PlayerPhysics('local', 'Player', 0, 0, autoSide);
  player.spawnAt(s, x, speed);
  return player;
}

function itemCallbacks(player, onDrag = noop) {
  return {
    onBroadcast: noop, onToast: noop, onLocalDamage: noop, onLocalSpinOut: noop,
    onPoliceDragRival: noop, onHitRival: noop, onSfx: noop,
    onLocalActivateTurbo: noop, onLocalActivateMagnet: noop, onParticles: noop,
    onPopup: noop, onShake: noop,
    onPublishNetEvent: () => assert.fail('Inbound item/pursuit action published a new event'),
    onLocalPoliceDrag(dt, shove) {
      const applied = player.applyPoliceDrag(dt, shove);
      if (applied) onDrag();
      return applied;
    },
  };
}

function spawnItemCop(items, player, cb, overrides = {}) {
  const local = player.state;
  items.handleNetEvent({
    t: 'item_use', item: 'police', from: 'rival', fromName: 'Rival', to: local.id,
    s: wrapTrackS(local.s + 1.1), x: local.x + 1.85, ts: 1, ...overrides,
  }, local, cb);
}

function advance(pursuit, rider, seconds, speed = rider.speed) {
  let result = null;
  rider.speed = speed;
  for (let i = 0; i < Math.round(seconds / STEP) && !result; i++) {
    rider.s = wrapTrackS(rider.s + rider.speed * STEP);
    result = pursuit.update(STEP, rider);
  }
  return result;
}

function repelPatrol(pursuit, rider) {
  for (let i = 0; i < 250; i++) {
    const car = pursuit.findCounter(rider, FIST_REACH);
    if (car) {
      const side = car.x < rider.x ? 1 : 2;
      assert.ok(pursuit.counterPatrol(rider, FIST_REACH, side));
      pursuit.registerCounter(rider);
      return;
    }
    assert.equal(advance(pursuit, rider, STEP), null);
  }
  assert.fail('A following patrol never came into counter range');
}

test('only a successful same-vehicle intercept opens a melee counter, including over the lap seam', () => {
  const player = riderAt(2399, 0);
  const local = player.state;
  const items = new ItemSystem();
  let drags = 0;
  const cb = itemCallbacks(player, () => drags++);
  const other = { ...local, id: 'other' };
  const step = () => items.update(STEP, local, [], [local, other], cb);

  spawnItemCop(items, player, cb, { from: local.id });
  spawnItemCop(items, player, cb, { to: other.id });
  spawnItemCop(items, player, cb, { s: local.s - 12 });
  step();
  // The first car is our own and cannot start a pursuit, even if an event names us as its target.
  assert.equal(items.findPoliceCounter(local, FIST_REACH), null);

  spawnItemCop(items, player, cb);
  assert.equal(items.counterPolice(local, FIST_REACH, 2), null);
  local.turboShieldTimer = 1;
  step();
  assert.equal(items.findPoliceCounter(local, FIST_REACH), null);
  local.turboShieldTimer = 0;
  const speedBefore = local.speed;
  step();
  assert.ok(drags > 0 && local.speed < speedBefore, 'ordinary police drag still applies');
  assert.equal(items.counterPolice(local, FIST_REACH, 1), null, 'wrong side');
  assert.equal(items.counterPolice(local, 1, 2), null, 'out of reach');
  local.y = 1.8;
  assert.equal(items.counterPolice(local, FIST_REACH, 2), null, 'too high');
  local.y = 0;
  const hit = items.counterPolice(local, FIST_REACH, 2);
  assert.ok(hit && hit.s < 4, 'a wrapped car can be hit across s=2400');
  assert.equal(items.counterPolice(local, FIST_REACH, 2), null, 'the same car cannot count twice');

  spawnItemCop(items, player, cb);
  assert.equal(items.counterPolice(local, FIST_REACH, 2), null, 'reused slot has not intercepted yet');
  step();
  assert.ok(items.findPoliceCounter(local, FIST_REACH));
  items.resetActiveEffects();
  assert.equal(items.findPoliceCounter(local, FIST_REACH), null);
});

test('an AI with the existing police item can intercept a solo rider without starting a pursuit', () => {
  const player = riderAt();
  const local = player.state;
  const bot = { ...riderAt(88, -1.9).state, id: 'bot', isBot: true, heldItems: [{ type: 'police', ttl: 30 }] };
  const items = new ItemSystem();
  const pursuit = new StreetPursuit();
  const cb = itemCallbacks(player);

  for (let i = 0; i < 425 && !items.findPoliceCounter(local, FIST_REACH); i++) {
    items.update(STEP, local, [bot], [local, bot], cb);
    pursuit.update(STEP, local);
  }
  assert.equal(bot.heldItems.length, 0);
  assert.equal(items.findPoliceCounter(local, FIST_REACH)?.ownerId, 'bot');
  assert.equal(pursuit.stars, 0);
  for (let i = 0; i < 200; i++) items.update(STEP, local, [], [local, bot], cb);
  assert.equal(items.findPoliceCounter(local, FIST_REACH), null, 'no swing leaves normal expiration intact');
  assert.equal(pursuit.stars, 0);
});

test('automatic side selection and the normal active swing permit at most one police counter', () => {
  const pursuit = new StreetPursuit();
  const items = new ItemSystem();
  const player = riderAt(100, 0, 15, (reach) => {
    const cop = items.findPoliceCounter(player.state, reach);
    return cop ? (cop.x < player.state.x ? 1 : 2) : 0;
  });
  const local = player.state;
  const icb = itemCallbacks(player);
  spawnItemCop(items, player, icb);
  spawnItemCop(items, player, icb, { from: 'second-rival' });
  items.update(STEP, local, [], [local], icb);
  let landed = 0;
  const pcb = {
    onAttackSwing: noop, onHitLanded: noop, onBoostPad: noop, onNearMiss: noop,
    onCrash: noop, onParticles: noop,
    onPatrolMeleeContact(side, _weapon, reach) {
      if (!items.counterPolice(local, reach, side)) return false;
      landed++;
      pursuit.registerCounter(local);
      return true;
    },
  };

  player.triggerAttack(0, []);
  assert.equal(local.attackSide, 2);
  for (let i = 0; i < 3; i++) player.update(STEP, [], [], pcb);
  assert.equal(landed, 0, 'windup is not a hit');
  for (let i = 0; i < 10; i++) player.update(STEP, [], [], pcb);
  assert.equal(landed, 1);
  assert.equal(pursuit.stars, 1);
  assert.equal(items.visuals.interceptors.filter((cop) => cop.active).length, 1);
});

test('countering patrols escalates up to three stars and never uses more than two patrol slots', () => {
  const rider = riderAt(2396, 0, 32).state;
  const pursuit = new StreetPursuit();
  pursuit.registerCounter(rider);
  assert.equal(pursuit.stars, 1);
  assert.equal(pursuit.patrols.filter((car) => car.active).length, 1);
  assert.equal(signedTrackDelta(pursuit.patrols[0].s, rider.s), -16);
  repelPatrol(pursuit, rider);
  assert.equal(pursuit.stars, 2);
  repelPatrol(pursuit, rider);
  assert.equal(pursuit.stars, 3);
  repelPatrol(pursuit, rider);
  assert.equal(pursuit.stars, 3);
  assert.equal(advance(pursuit, rider, 1.8), null);
  assert.equal(pursuit.patrols.filter((car) => car.active).length, 2);
});

test('escape must stay clear continuously, including across a lap, and settles only once', () => {
  const rider = riderAt(2388, 0, 30).state;
  const pursuit = new StreetPursuit();
  pursuit.registerCounter(rider);
  assert.equal(advance(pursuit, rider, 1.15, 75), null);
  assert.ok(pursuit.escapeProgress > 0);
  assert.equal(advance(pursuit, rider, 1, 24), null);
  assert.equal(pursuit.escapeProgress, 0, 'a pursuer closing the gap resets progress');
  assert.equal(advance(pursuit, rider, 4, 75), 'escaped');
  assert.equal(pursuit.lastEscapeReward, 80, '1-star escape grants 80 coins');
  assert.equal(advance(pursuit, rider, 0.2), null);
  assert.equal(pursuit.stars, 0);
  assert.equal(pursuit.nearestM, null);
  assert.ok(pursuit.patrols.every((car) => !car.active));

  // Higher star escape scales reward (3-star -> 300 coins)
  pursuit.registerCounter(rider);
  pursuit.registerCounter(rider);
  pursuit.registerCounter(rider);
  assert.equal(pursuit.stars, 3);
  assert.equal(advance(pursuit, rider, 6, 85), 'escaped');
  assert.equal(pursuit.lastEscapeReward, 300, '3-star escape grants 300 coins');
});

test('continuous boxing can bust the rider; crashes and cancellation clear the chase', () => {
  const rider = riderAt(100, 0, 24).state;
  const pursuit = new StreetPursuit();
  pursuit.registerCounter(rider);
  repelPatrol(pursuit, rider);
  assert.equal(pursuit.stars, 2);
  assert.equal(advance(pursuit, rider, 9), 'busted');
  assert.equal(pursuit.dragDirection, 0);
  pursuit.registerCounter(rider);
  rider.crashed = true;
  assert.equal(pursuit.update(STEP, rider), 'crashed');
  assert.equal(pursuit.update(STEP, rider), null);
  assert.ok(pursuit.patrols.every((car) => !car.active));
  rider.crashed = false;
  pursuit.registerCounter(rider);
  rider.onFoot = true;
  assert.equal(pursuit.update(STEP, rider), null, 'dismounting preserves wanted stars');
  assert.equal(pursuit.stars, 1);
  rider.hp = 0;
  assert.equal(pursuit.update(STEP, rider), 'downed', 'zero HP on foot ends the chase as downed');
  assert.equal(pursuit.stars, 0);
  assert.ok(pursuit.patrols.every((car) => !car.active));
});

test('on-foot and free-roam police counters respect facing aim and clear line of sight', () => {
  const player = riderAt(120, 0, 0);
  const local = player.state;
  const items = new ItemSystem();
  const pursuit = new StreetPursuit();
  const cb = itemCallbacks(player);

  const wx = roadX(120);
  const wy = openWorldGroundY(wx, 120);
  local.onFoot = true;
  local.hp = 100;
  local.footWx = wx;
  local.footWy = wy;
  local.footWs = 120;
  local.heading = 0;
  spawnItemCop(items, player, cb, { s: 122.4, x: 0 });
  // Trigger boxing while on foot
  items.update(STEP, local, [], [local], {
    ...cb,
    onLocalPoliceDrag: () => true,
  });

  const facingAway = { wx, wy, ws: 120, yaw: Math.PI };
  const blocked = { wx, wy, ws: 120, yaw: 0, clearPath: () => false };
  const clear = { wx, wy, ws: 120, yaw: 0, clearPath: () => true };
  assert.equal(items.findPoliceCounter(local, 3.6, 0, facingAway), null, 'facing away cannot counter');
  assert.equal(items.findPoliceCounter(local, 3.6, 0, blocked), null, 'blocked line of sight cannot counter');
  const countered = items.counterPolice(local, 3.6, 0, clear);
  assert.ok(countered, 'facing cruiser with clear path counters cleanly');
  pursuit.registerCounter(local);
  assert.equal(pursuit.stars, 1);
});

test('assaulting bots and vandalizing buildings trigger and escalate police pursuit with heat decay', () => {
  const rider = riderAt(150, 0, 28).state;
  const pursuit = new StreetPursuit();

  // Single minor vandalism decays cleanly after cooldown without triggering pursuit
  const minor = pursuit.registerOffense(rider, 'vandalism', 0.55);
  assert.equal(minor.escalated, false);
  assert.equal(pursuit.stars, 0);
  for (let i = 0; i < 450; i++) pursuit.update(STEP, rider); // 9s -> cooled down
  const afterDecay = pursuit.registerOffense(rider, 'vandalism', 0.55);
  assert.equal(afterDecay.escalated, false, 'decayed heat does not carry over');
  assert.equal(pursuit.stars, 0);

  // Second vandalism hit within window crosses 1.0 -> 1 star + patrol dispatched
  const trigger = pursuit.registerOffense(rider, 'vandalism', 0.55);
  assert.equal(trigger.escalated, true);
  assert.equal(trigger.prevStars, 0);
  assert.equal(trigger.stars, 1);
  assert.equal(pursuit.patrols.filter((c) => c.active).length, 1);

  // Continuing to assault/KO bots escalates to 2 stars and spawns second patrol
  assert.equal(pursuit.registerOffense(rider, 'assault', 1.1).escalated, false);
  const star2 = pursuit.registerOffense(rider, 'assault', 1.1);
  assert.equal(star2.escalated, true);
  assert.equal(star2.stars, 2);
  assert.equal(pursuit.patrols.filter((c) => c.active).length, 2);

  // Instant KO from 0 stars triggers 1 star right away
  pursuit.reset();
  const koTrigger = pursuit.registerOffense(rider, 'assault', 1.1);
  assert.equal(koTrigger.escalated, true);
  assert.equal(koTrigger.stars, 1);
});

test('3-star pursuit deploys police helicopter and highway roadblock with navigable gap', () => {
  const rider = riderAt(200, 0, 40).state;
  const pursuit = new StreetPursuit();
  pursuit.registerCounter(rider);
  pursuit.registerCounter(rider);
  assert.equal(pursuit.chopper.active, false, 'chopper inactive below 3 stars');
  assert.equal(pursuit.roadblock.active, false, 'roadblock inactive below 3 stars');

  // Escalate to 3 stars -> both chopper and roadblock deploy
  pursuit.registerCounter(rider);
  assert.equal(pursuit.stars, 3);
  assert.equal(pursuit.chopper.active, true, 'chopper spawns at 3 stars');
  assert.equal(pursuit.roadblock.active, true, 'roadblock deploys ahead at 3 stars');
  const rbS = pursuit.roadblock.s;
  const gapX = pursuit.roadblock.gapX;

  // Weaving through the gap does not trigger roadblockHit
  rider.s = rbS;
  rider.x = gapX;
  rider.y = 0;
  pursuit.update(STEP, rider);
  assert.equal(pursuit.roadblockHit, false, 'passing through the gap avoids roadblock collision');

  // Hitting a blocked lane triggers roadblockHit once
  rider.x = gapX === 0 ? 4.8 : 0;
  pursuit.update(STEP, rider);
  assert.equal(pursuit.roadblockHit, true, 'colliding with blocked lane hits roadblock');
  pursuit.update(STEP, rider);
  assert.equal(pursuit.roadblockHit, false, 'same roadblock hits at most once');

  // Reset cleanly clears chopper and roadblock
  pursuit.reset();
  assert.equal(pursuit.chopper.active, false);
  assert.equal(pursuit.roadblock.active, false);
});

test('3-star helicopter alternates dropping flashbangs and spike strips with dodge and impact checks', () => {
  const rider = riderAt(300, 0, 58).state;
  const pursuit = new StreetPursuit();
  pursuit.registerCounter(rider);
  pursuit.registerCounter(rider);
  pursuit.registerCounter(rider);
  assert.equal(pursuit.stars, 3);

  // Advance through high-speed chase until both flashbang and spike drop occur
  let sawFlashbangDrop = false;
  let sawFlashbangBurst = false;
  let sawSpikeDrop = false;
  for (let i = 0; i < 450 && !(sawFlashbangBurst && sawSpikeDrop); i++) {
    rider.s = wrapTrackS(rider.s + rider.speed * STEP);
    pursuit.update(STEP, rider);
    if (pursuit.chopperDropKind === 'flashbang') sawFlashbangDrop = true;
    if (pursuit.flashbangBurst.active) sawFlashbangBurst = true;
    if (pursuit.chopperDropKind === 'spike') sawSpikeDrop = true;
  }
  assert.equal(sawFlashbangDrop, true, 'chopper drops flashbang');
  assert.equal(sawFlashbangBurst, true, 'dropped flashbang detonates after fuse');
  assert.equal(sawSpikeDrop, true, 'chopper alternates and drops spike strip');

  // Verify riding over an active spike triggers spikeHit once, while jumping over avoids it
  const activeSpike = pursuit.spikes.find((sp) => sp.active);
  assert.ok(activeSpike, 'dropped spike remains active on road');
  rider.s = activeSpike.s;
  rider.x = activeSpike.x;
  rider.y = 1.4;
  pursuit.update(STEP, rider);
  assert.equal(pursuit.spikeHit, false, 'jumping clears dropped spike strip');
  rider.y = 0;
  pursuit.update(STEP, rider);
  assert.equal(pursuit.spikeHit, true, 'grounded contact hits dropped spike strip');
  assert.equal(activeSpike.active, false, 'consumed spike strip clears after hit');
});
