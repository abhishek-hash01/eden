// Headless experiment runner: npm run exp -- <name> [--seeds N] [--years Y] [--seed S] [--verbose]
import { Simulation } from '../src/sim/sim';
import { ticksPerYear, SimConfig } from '../src/sim/core/config';
import { GENE_NAMES } from '../src/sim/agents/genome';
import { ACT_NAMES } from '../src/sim/core/state';

const args = process.argv.slice(2);
const name = args[0] && !args[0].startsWith('--') ? args[0] : 'viability';
const opt = (k: string, d: number) => { const i = args.indexOf('--' + k); return i >= 0 ? Number(args[i + 1]) : d; };
const flag = (k: string) => args.includes('--' + k);
const SEEDS = opt('seeds', 5);
const YEARS = opt('years', 100);
const SEED0 = opt('seed', 1);

function run(cfg: Partial<SimConfig>, years: number, yearly?: (sim: Simulation, year: number) => void): Simulation {
  const sim = Simulation.create(cfg);
  const tpy = ticksPerYear(sim.s.cfg);
  for (let y = 1; y <= years; y++) {
    for (let t = 0; t < tpy; t++) sim.step();
    yearly?.(sim, y);
    if (sim.s.agents.length === 0) break;
  }
  return sim;
}

const pad = (v: unknown, n: number) => String(v).padStart(n);

function viability() {
  console.log(`viability: ${SEEDS} seeds x ${YEARS} years`);
  console.log('seed  founders  final   peak   min  huts  settl  starved thirst oldAge expos   ms/yr');
  let alive = 0;
  for (let k = 0; k < SEEDS; k++) {
    const seed = SEED0 + k;
    let peak = 0, min = 1e9, starved = 0, thirst = 0, old = 0, expo = 0, founders = 0;
    const t0 = performance.now();
    const sim = run({ seed }, YEARS, (s, y) => {
      const h = s.s.history[s.s.history.length - 1];
      if (y === 1) founders = s.s.people.size - h.births;
      peak = Math.max(peak, h.pop); min = Math.min(min, h.pop);
      starved += h.starved; thirst += h.thirst; old += h.oldAge; expo += h.exposure;
      if (flag('verbose') && (y % 10 === 0 || y <= 5)) console.log(`   y${pad(y, 4)} pop ${pad(h.pop, 5)} births ${pad(h.births, 4)} deaths ${pad(h.deaths, 4)} (st ${h.starved} th ${h.thirst} old ${h.oldAge} ex ${h.exposure}) huts ${h.huts} settl ${h.settlements} age ${h.meanAge.toFixed(1)}`);
    });
    const ms = (performance.now() - t0) / Math.max(1, sim.s.history.length);
    const pop = sim.s.agents.length;
    if (pop > 0) alive++;
    console.log(`${pad(seed, 4)} ${pad(founders, 9)} ${pad(pop, 6)} ${pad(peak, 6)} ${pad(min, 5)} ${pad(sim.s.structures.length, 5)} ${pad(sim.s.settlements.filter((v) => v.ended < 0).length, 6)} ${pad(starved, 8)} ${pad(thirst, 6)} ${pad(old, 6)} ${pad(expo, 5)} ${pad(ms.toFixed(0), 7)}`);
  }
  console.log(`survived: ${alive}/${SEEDS}`);
}

function genes() {
  const sim = run({ seed: SEED0 }, YEARS);
  const first = sim.s.history[0], last = sim.s.history[sim.s.history.length - 1];
  console.log(`gene means, seed ${SEED0}, year 1 -> year ${last.year} (pop ${last.pop})`);
  GENE_NAMES.forEach((n, i) => console.log(`${n.padEnd(16)} ${first.meanGenes[i].toFixed(3)} -> ${last.meanGenes[i].toFixed(3)}`));
}

function deaths() {
  const sim = Simulation.create({ seed: SEED0 });
  const w = sim.s.world;
  const counts = new Array(12).fill(0);
  let capSum = 0;
  for (let i = 0; i < w.biome.length; i++) { counts[w.biome[i]]++; capSum += w.foodCap[i]; }
  console.log(`seed ${SEED0} biomes [deep,ocean,lake,river,sand,grass,forest,dry,tundra,hill,mtn,snow]: ${counts.join(' ')}  foodCap total ${capSum.toFixed(0)}`);
  const tpy = ticksPerYear(sim.s.cfg);
  const rows = new Map<string, number>();
  let evI = 0;
  const preState = new Map<number, string>();
  for (let t = 0; t < YEARS * tpy; t++) {
    for (const a of sim.s.agents) preState.set(a.id, `${ACT_NAMES[a.act]}|wd${Math.min(99, Math.round(w.waterDist[a.y * w.w + a.x] / 10) * 10)}`);
    sim.step();
    for (; evI < sim.s.events.length; evI++) {
      const e = sim.s.events[evI];
      if (e.type !== 'death') continue;
      const ageB = e.n! < 2 ? 'infant' : e.n! < 9 ? 'child' : e.n! < 15 ? 'teen' : e.n! < 45 ? 'adult' : 'elder';
      const key = `${e.s!.padEnd(11)} ${ageB.padEnd(7)} ${preState.get(e.a!) ?? ''}`;
      rows.set(key, (rows.get(key) ?? 0) + 1);
    }
  }
  [...rows.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30).forEach(([k, v]) => console.log(pad(v, 5), k));
  const h = sim.s.history;
  console.log('pop by decade:', h.filter((y) => y.year % 10 === 0).map((y) => y.pop).join(' '));
  let food = 0, cap = 0;
  for (let i = 0; i < w.food.length; i++) { food += w.food[i]; cap += w.foodCap[i]; }
  console.log(`food on map ${food.toFixed(0)} / cap ${cap.toFixed(0)}; avg inv ${(sim.s.agents.reduce((s, a) => s + a.invFood, 0) / Math.max(1, sim.s.agents.length)).toFixed(2)}; hut stores ${sim.s.structures.reduce((s, st) => s + st.food, 0).toFixed(0)}`);
}

const table: Record<string, () => void> = { viability, genes, deaths };
(table[name] ?? viability)();
