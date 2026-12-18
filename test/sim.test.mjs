// Headless rule + physics tests: node --test test/
import test from 'node:test';
import assert from 'node:assert/strict';
import { SlalomSim, runPass, mainLevel, RULES, makeAutopilot, quarters } from '../docs/js/sim.js';

test('course and ladder follow IWWF Rule 8 / 5.09e', () => {
  assert.deepEqual(RULES.BUOY_X, [27, 68, 109, 150, 191, 232]);
  assert.equal(RULES.EXIT, 259); assert.equal(RULES.BX, 11.5); assert.equal(RULES.GATE, 1.25); assert.equal(RULES.GUIDE, 1.15);
  assert.deepEqual(RULES.LADDER.slice(0, 5).map(l => [l.kmh, l.L]), [[49, 18.25], [52, 18.25], [55, 18.25], [58, 18.25], [58, 16]]);
  assert.deepEqual(RULES.LADDER.slice(4).map(l => l.L), [16, 14.25, 13, 12, 11.25, 10.75, 10.25, 9.75, 9.5]);
  assert.equal(quarters(5.5), '5½'); assert.equal(quarters(0.25), '¼'); assert.equal(quarters(3), '3');
});

test('every pass of the ladder can be skied clean (autopilot)', () => {
  for (const difficulty of ['assisted', 'standard', 'pro']) for (let i = 0; i < RULES.LADDER.length; i++) {
    const lv = mainLevel(i), sim = runPass({ kmh: lv.kmh, L: lv.L, seed: i + 1, difficulty });
    assert.ok(sim.result?.clean, `${difficulty} pass ${i + 1} (${lv.kmh}/${lv.L}): ${sim.score} buoys, ${sim.fail?.title}`);
    assert.equal(sim.score, 6);
  }
});

test('no input: entry gate is fine (straight), buoy 1 is missed, score 0', () => {
  const sim = new SlalomSim({ kmh: 58, L: 18.25, seed: 1 });
  while (sim.phase !== 'done' && sim.t < 30) sim.step(1 / 120, { steer: 0, pitch: 0 });
  assert.equal(sim.fail.kind, 'buoy'); assert.equal(sim.score, 0);
});

test('holding one side misses the entry gate', () => {
  const sim = new SlalomSim({ kmh: 58, L: 18.25, seed: 1 });
  while (sim.phase !== 'done' && sim.t < 30) sim.step(1 / 120, { steer: 1, pitch: 0 });
  assert.equal(sim.fail.kind, 'gate');
});

test('partial points: round buoy 1 then stop steering scores ½ (back inside the buoy line, never across)', () => {
  const sim = new SlalomSim({ kmh: 58, L: 18.25, seed: 1 }), p = makeAutopilot();
  while (sim.phase !== 'done' && sim.t < 40) { const inp = sim.ev >= 2 ? { steer: 1, pitch: 0 } : p(sim); sim.step(1 / 120, inp); }
  assert.ok(sim.score > 0 && sim.score < 1, `score ${sim.score}`);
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
