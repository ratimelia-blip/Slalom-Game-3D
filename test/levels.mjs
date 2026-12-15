import { runPass, mainLevel } from '../docs/js/sim.js';
const diff = process.argv[2] || 'standard';
for (let i = 0; i < 9; i++) { const lv = mainLevel(i); const r = [];
  for (const seed of [1, 2, 3]) { const sim = runPass({ kmh: lv.kmh, L: lv.L, seed, difficulty: diff, endless: lv.endless }, {}, lv.endless ? 30 : 40);
    r.push(sim.done + (sim.result?.clean ? 'C' : '') + (sim.fail ? ':' + (sim.crash && sim.crash.type !== 'let_go' ? sim.crash.type : sim.fail.kind) : '') + ` T${(sim.m.maxT/9.81).toFixed(0)}kg v${(sim.m.maxSpeed*3.6).toFixed(0)} imb${(sim.m.imbalancePeak*57.3).toFixed(0)}`); }
  console.log(`pass ${i + 1}: ${lv.kmh} km/h ${lv.L} m${lv.endless ? ' endless' : ''}  `, r.join(' | ')); }
