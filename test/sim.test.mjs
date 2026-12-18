// Headless rule + physics tests: node --test test/
import test from 'node:test';
import assert from 'node:assert/strict';
import { SlalomSim, runPass, mainLevel, customLevel, RULES, makeAutopilot } from '../docs/js/sim.js';

test('rules match the 2D game', () => {
  assert.deepEqual(RULES.BUOY_X, [27, 68, 109, 150, 191, 232]);
  assert.equal(RULES.EXIT, 259); assert.equal(RULES.BX, 11.5); assert.equal(RULES.GATE, 1.75);
  assert.deepEqual([0, 1, 2, 3].map(i => mainLevel(i)).map(l => [l.kmh, l.L]), [[58, 18.25], [58, 14.25], [58, 12], [58, 10.75]]);
  assert.deepEqual([4, 5, 6, 7, 8].map(i => mainLevel(i).kmh), [68, 78, 88, 98, 108]);
  assert.equal(RULES.ENDLESS_FROM, 8); assert.ok(mainLevel(8).endless && !mainLevel(7).endless);
  assert.deepEqual([0, 1, 2].map(i => customLevel({ kmh: 40, L: 18.25, fixed: false }, i)).map(l => [l.kmh, l.L]), [[40, 18.25], [43, 16], [46, 14.25]]);
  assert.deepEqual(customLevel({ kmh: 50, L: 12, fixed: true }, 5), { kmh: 50, L: 12, superhuman: false, endless: false });
});

test('every pass of the main game can be skied clean (autopilot, all difficulties)', () => {
  for (const difficulty of ['assisted', 'standard', 'pro']) for (let i = 0; i < 8; i++) {
    const lv = mainLevel(i), sim = runPass({ kmh: lv.kmh, L: lv.L, seed: i + 1, difficulty });
    assert.ok(sim.result?.clean, `${difficulty} pass ${i + 1}: ${sim.done} buoys, ${sim.fail?.title}`);
  }
});

test('endless keeps going set after set at 108 km/h', () => {
  const sim = runPass({ kmh: 108, L: 10.75, endless: true, seed: 3 }, {}, 25);
  assert.ok(sim.done >= 14, `only ${sim.done} buoys`); // 25 s at 30 m/s ≈ 17 buoys
  assert.equal(sim.phase, 'ski');
});

test('no input: entry gate is fine (straight), buoy 1 is missed', () => {
  const sim = new SlalomSim({ kmh: 58, L: 18.25, seed: 1 });
  while (sim.phase !== 'done' && sim.t < 30) sim.step(1 / 120, { steer: 0, pitch: 0 });
  assert.equal(sim.fail.kind, 'buoy'); assert.equal(sim.done, 0);
});

test('holding one side misses the entry gate', () => {
  const sim = new SlalomSim({ kmh: 58, L: 18.25, seed: 1 });
  while (sim.phase !== 'done' && sim.t < 30) sim.step(1 / 120, { steer: 1, pitch: 0 });
  assert.equal(sim.fail.kind, 'gate');
});

test('pro: ignoring balance eventually pulls you over', () => {
  const sim = new SlalomSim({ kmh: 58, L: 14.25, seed: 1, difficulty: 'pro' }), p = makeAutopilot();
  while (sim.phase !== 'done' && sim.t < 40) { const inp = p(sim); inp.pitch = 0; sim.step(1 / 120, inp); }
  assert.equal(sim.crash?.type, 'pulled_over');
});

test('boat really runs 10 km/h faster than shown', () => {
  const sim = new SlalomSim({ kmh: 58, L: 18.25 });
  assert.equal(Math.round(sim.vb * 3.6), 68); assert.equal(sim.kmh, 58);
});

test('you must lean into the buoy: cutting away too early misses on a short rope', () => {
  const sim = runPass({ kmh: 58, L: 10.75, seed: 1 }, { coast: 0, early: 1.5, margin: -0.5, roomy: 99 });
  assert.ok(!sim.result?.clean);
});
