// Debug: npx tsx experiments/trace.ts <seed> <cause> [nth] — replays the run and prints the last ticks of the nth agent to die of <cause>.
import { Simulation } from '../src/sim/sim';
import { ACT_NAMES } from '../src/sim/core/state';

const seed = Number(process.argv[2] ?? 3);
const cause = process.argv[3] ?? 'thirst';
const nth = Number(process.argv[4] ?? 5);

let sim = Simulation.create({ seed });
let target = -1, deathTick = -1, seen = 0, evI = 0;
while (target < 0 && sim.s.tick < 60 * 480) {
  sim.step();
  for (; evI < sim.s.events.length; evI++) {
    const e = sim.s.events[evI];
    if (e.type === 'death' && e.s === cause && e.n! >= 15 && ++seen === nth) { target = e.a!; deathTick = e.t; }
  }
}
if (target < 0) { console.log('no such death'); process.exit(0); }
console.log(`agent ${target} dies of ${cause} at tick ${deathTick}`);
sim = Simulation.create({ seed });
while (sim.s.tick < deathTick - 1) {
  sim.step();
  if (sim.s.tick >= deathTick - 90) {
    const a = sim.byId.get(target);
    if (!a) break;
    const w = sim.s.world;
    const sc = a.scores.map((v, i) => (v > 0.01 ? `${ACT_NAMES[i].split(' ')[0]}:${v.toFixed(2)}` : '')).filter(Boolean).join(' ');
    console.log(`t${sim.s.tick} (${a.x},${a.y}) wd${w.waterDist[a.y * w.w + a.x]} ${ACT_NAMES[a.act].padEnd(14)} path${a.path.length} full ${a.full.toFixed(2)} water ${a.water.toFixed(2)} en ${a.energy.toFixed(2)} hp ${a.health.toFixed(2)} inv ${a.invFood.toFixed(1)} think@${a.nextThink} | ${sc}`);
  }
}
