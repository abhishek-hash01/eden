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
      if (flag('verbose') && (y % 10 === 0 || y <= 5)) console.log(`   y${pad(y, 4)} pop ${pad(h.pop, 5)} births ${pad(h.births, 4)} deaths ${pad(h.deaths, 4)} (st ${h.starved} th ${h.thirst} old ${h.oldAge} ex ${h.exposure}) huts ${h.huts} settl ${h.settlements} age ${h.meanAge.toFixed(1)} animals ${h.animals} hunted ${h.hunted} know ${h.know.join('/')} fields ${h.fields}`);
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

const SIZE = opt('size', 256);
const base = (seed: number): Partial<SimConfig> => ({ seed, width: SIZE, height: SIZE });
const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / Math.max(1, v.length);
const sd = (v: number[]) => { const m = mean(v); return Math.sqrt(mean(v.map((x) => (x - m) ** 2))); };

/** Claim: ecology, not a cap, sets population. Same seeds, only plant growth differs. */
function capacity() {
  console.log(`capacity: ${SEEDS} seeds x ${YEARS} years, ${SIZE}x${SIZE}; equilibrium = mean population over the last 20 years`);
  console.log('growth   ' + Array.from({ length: SEEDS }, (_, k) => pad('seed' + (SEED0 + k), 8)).join('') + '     mean');
  for (const g of [0.5, 1, 2]) {
    const eq: number[] = [];
    for (let k = 0; k < SEEDS; k++) {
      const sim = run({ ...base(SEED0 + k), growthMult: g }, YEARS);
      eq.push(mean(sim.s.history.slice(-20).map((h) => h.pop)));
    }
    console.log(`${pad(g.toFixed(1) + 'x', 6)}   ${eq.map((v) => pad(v.toFixed(0), 8)).join('')} ${pad(mean(eq).toFixed(0), 8)}`);
  }
}

/** Claim: villages are not random. Compare real hut sites with the same number of random buildable tiles. */
function settlements() {
  console.log(`settlements: ${SEEDS} seeds x ${YEARS} years, ${SIZE}x${SIZE}; huts vs random buildable tiles (null model, 20 draws)`);
  console.log('seed  huts   nn-dist real/null   water-dist real/null   food-cap real/null');
  for (let k = 0; k < SEEDS; k++) {
    const sim = run(base(SEED0 + k), YEARS);
    const w = sim.s.world;
    const huts = sim.s.structures.map((st) => ({ x: st.x, y: st.y }));
    if (huts.length < 3) { console.log(`${pad(SEED0 + k, 4)} ${pad(huts.length, 5)}   too few huts`); continue; }
    const land: number[] = [];
    for (let i = 0; i < w.biome.length; i++) if (w.foodCap[i] > 0 || w.woodCap[i] > 0) land.push(i);
    const measure = (pts: { x: number; y: number }[]) => {
      let nn = 0, wd = 0, fc = 0;
      for (const a of pts) {
        let best = 1e9;
        for (const b of pts) if (a !== b) best = Math.min(best, Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)));
        nn += best;
        wd += Math.min(200, w.waterDist[a.y * w.w + a.x]);
        // Fertility of the neighbourhood, not of the tile the hut stands on.
        let f = 0, c = 0;
        for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
          const x = a.x + dx, y = a.y + dy;
          if (x < 0 || y < 0 || x >= w.w || y >= w.h) continue;
          f += w.foodCap[y * w.w + x]; c++;
        }
        fc += f / c;
      }
      return [nn / pts.length, wd / pts.length, fc / pts.length];
    };
    const real = measure(huts);
    // The null model draws from its own stream so it cannot disturb the world's RNG.
    let st = 12345 + k;
    const r = () => { st = (Math.imul(st, 1664525) + 1013904223) >>> 0; return st / 4294967296; };
    const nul = [0, 0, 0];
    for (let d = 0; d < 20; d++) {
      const pts = huts.map(() => { const i = land[Math.floor(r() * land.length)]; return { x: i % w.w, y: Math.floor(i / w.w) }; });
      const m = measure(pts);
      for (let j = 0; j < 3; j++) nul[j] += m[j] / 20;
    }
    console.log(`${pad(SEED0 + k, 4)} ${pad(huts.length, 5)}   ${pad(real[0].toFixed(2), 7)} / ${nul[0].toFixed(2).padEnd(8)}   ${pad(real[1].toFixed(1), 8)} / ${nul[1].toFixed(1).padEnd(9)}   ${pad(real[2].toFixed(2), 7)} / ${nul[2].toFixed(2)}`);
  }
}

/** Claim: traits respond to pressure. Harsh vs lush worlds from the same seeds; the Marker gene has no effect and shows what drift alone does. */
function selection() {
  console.log(`selection: ${SEEDS} seeds x ${YEARS} years, ${SIZE}x${SIZE}; change in gene mean from year 1`);
  const conds: [string, number][] = [['harsh 0.5x', 0.5], ['lush 2x', 2]];
  const delta: number[][][] = conds.map(() => []);
  conds.forEach(([, g], c) => {
    for (let k = 0; k < SEEDS; k++) {
      const sim = run({ ...base(SEED0 + k), growthMult: g }, YEARS);
      const h = sim.s.history;
      if (sim.s.agents.length === 0) continue;
      delta[c].push(h[h.length - 1].meanGenes.map((v, i) => v - h[0].meanGenes[i]));
    }
  });
  console.log(`${'gene'.padEnd(15)} ${conds.map(([n]) => pad(n + ' mean±sd', 22) + pad('t', 7)).join('')}   |harsh-lush| / pooled sd`);
  const tstat = (c: number[]) => mean(c) / ((sd(c) || 1e-9) / Math.sqrt(Math.max(1, c.length - 1)));
  GENE_NAMES.forEach((n, i) => {
    const cols = delta.map((d) => d.map((row) => row[i]));
    const pooled = Math.sqrt((sd(cols[0]) ** 2 + sd(cols[1]) ** 2) / 2) || 1e-9;
    const z = Math.abs(mean(cols[0]) - mean(cols[1])) / pooled;
    console.log(`${n.padEnd(15)} ${cols.map((c) => pad(`${mean(c) >= 0 ? '+' : ''}${mean(c).toFixed(3)} ± ${sd(c).toFixed(3)}`, 22) + pad(tstat(c).toFixed(1), 7)).join('')}   ${z.toFixed(2)}${n === 'Neutral marker' ? '   <- drift baseline' : ''}`);
  });
  console.log('t = mean change / standard error across seeds: a gene under selection moves the same way in every seed (large |t|); drift does not.');
  console.log(`survivors: ${conds.map(([n], c) => `${n} ${delta[c].length}/${SEEDS}`).join(', ')}`);
}

/** Claim: knowledge changes what the land can carry. Same seeds, with and without the possibility of discovery. */
function knowledge() {
  console.log(`knowledge: ${SEEDS} seeds x ${YEARS} years, ${SIZE}x${SIZE}`);
  console.log('seed  discovery   pop(last 20y)  farmers  fields   first farming (year)   lost');
  for (let k = 0; k < SEEDS; k++) {
    for (const d of [0, opt('discovery', 1)]) {
      const sim = run({ ...base(SEED0 + k), discovery: d }, YEARS, flag('verbose') ? (s, y) => {
        const h = s.s.history[s.s.history.length - 1];
        if (y % 10 === 0) console.log(`   y${pad(y, 4)} pop ${pad(h.pop, 5)} know ${h.know.join('/')} fields ${h.fields} starved ${h.starved}`);
      } : undefined);
      const tpy = ticksPerYear(sim.s.cfg);
      const first = ['farming'].map((key) => { const e = sim.s.events.find((v) => v.type === 'discovery' && v.s === key); return e ? String(Math.floor(e.t / tpy) + 1) : '-'; });
      const lost = sim.s.events.filter((v) => v.type === 'lost').length;
      const h = sim.s.history;
      const last = h[h.length - 1];
      console.log(`${pad(SEED0 + k, 4)} ${pad(d ? 'on' : 'off', 10)} ${pad(mean(h.slice(-20).map((v) => v.pop)).toFixed(0), 15)} ${pad(last.know[0], 8)} ${pad(last.fields, 7)}   ${pad(first.join(' / '), 20)} ${pad(lost, 6)}`);
    }
  }
}

/** Theft, killing and war: how much of each actually happens, and whether the world survives it. */
function conflict() {
  const size = opt('size', 256);
  console.log(`conflict: ${SEEDS} seeds x ${YEARS} years, ${size}x${size}`);
  console.log('seed  final   peak  settl  thefts  killed  wars  ended  warDead  longest  caution0  caution1   ms/yr');
  let alive = 0;
  for (let k = 0; k < SEEDS; k++) {
    const seed = SEED0 + k;
    let peak = 0, thefts = 0, killed = 0, caution0 = 0;
    const t0 = performance.now();
    const sim = run({ seed, width: size, height: size }, YEARS, (s, y) => {
      const h = s.s.history[s.s.history.length - 1];
      if (y === 1) caution0 = h.meanGenes[6];
      peak = Math.max(peak, h.pop); thefts += h.raids; killed += h.killed;
      if (flag('verbose') && y % 10 === 0) console.log(`   y${pad(y, 4)} pop ${pad(h.pop, 5)} settl ${pad(h.settlements, 3)} thefts ${pad(h.raids, 4)} killed ${pad(h.killed, 4)} wars ${h.wars} feuds ${s.s.feuds.length} top ${Math.max(0, ...s.s.feuds.map((f) => f.h)).toFixed(2)}`);
    });
    const ev = sim.s.events;
    const tpy = ticksPerYear(sim.s.cfg);
    const starts = ev.filter((e) => e.type === 'war');
    const ends = ev.filter((e) => e.type === 'peace' || e.type === 'warover');
    let longest = 0;
    for (const w of starts) {
      const end = ends.find((e) => e.t > w.t && e.s === w.s && e.bn === w.bn);
      longest = Math.max(longest, ((end ? end.t : sim.s.tick) - w.t) / tpy);
    }
    const warDead = ends.reduce((n, e) => n + (e.n ?? 0), 0) + sim.s.feuds.reduce((n, f) => n + (f.war >= 0 ? f.dead : 0), 0);
    const h = sim.s.history[sim.s.history.length - 1];
    const ms = (performance.now() - t0) / Math.max(1, sim.s.history.length);
    const pop = sim.s.agents.length;
    if (pop > 0) alive++;
    console.log(`${pad(seed, 4)} ${pad(pop, 6)} ${pad(peak, 6)} ${pad(sim.s.settlements.filter((v) => v.ended < 0).length, 6)} ${pad(thefts, 7)} ${pad(killed, 7)} ${pad(starts.length, 5)} ${pad(ends.length, 6)} ${pad(warDead, 8)} ${pad(longest.toFixed(0) + 'y', 8)} ${pad(caution0.toFixed(3), 9)} ${pad(h.meanGenes[6].toFixed(3), 9)} ${pad(ms.toFixed(0), 7)}`);
  }
  console.log(`survived: ${alive}/${SEEDS}`);
}

/** What do people come to make, with no list of inventions anywhere in the code? */
function invention() {
  const size = opt('size', 256);
  const rate = opt('invention', 1);
  console.log(`invention: ${SEEDS} seeds x ${YEARS} years, ${size}x${size}, urge x${rate}`);
  const USES = ['cut', 'hunt', 'strike', 'dig', 'carry', 'store', 'warm', 'cook'];
  let alive = 0;
  for (let k = 0; k < SEEDS; k++) {
    const seed = SEED0 + k;
    let attempts = 0, inventions = 0, crafted = 0;
    const t0 = performance.now();
    const sim = run({ seed, width: size, height: size, invention: rate }, YEARS, (s, y) => {
      const h = s.s.history[s.s.history.length - 1];
      attempts += h.attempts; inventions += h.inventions; crafted += h.crafted;
      if (flag('verbose') && y % 10 === 0) console.log(`   y${pad(y, 4)} pop ${pad(h.pop, 5)} tried ${pad(h.attempts, 5)} new ${pad(h.inventions, 3)} made ${pad(h.crafted, 4)} known ${pad(h.recipes, 3)}  mean ${h.meanUse.map((v) => v.toFixed(2)).join(' ')}`);
    });
    const s = sim.s;
    const tpy = ticksPerYear(s.cfg);
    const h = s.history[s.history.length - 1];
    const pop = s.agents.length;
    if (pop > 0) alive++;
    const ms = (performance.now() - t0) / Math.max(1, s.history.length);
    console.log(`seed ${seed}: pop ${pop}, ${attempts} attempts, ${inventions} kept as new, ${crafted} made from memory, ${h.recipes} ways of making things known at the end (${s.recipes.length} ever), ${ms.toFixed(0)} ms/yr`);
    console.log(`   best held at the end:  ${USES.map((u, i) => `${u} ${h.maxUse[i].toFixed(2)}`).join('  ')}`);
    console.log(`   mean over the living:  ${USES.map((u, i) => `${u} ${h.meanUse[i].toFixed(2)}`).join('  ')}`);
    const first = (test: (code: string) => boolean) => { const r = s.recipes.find((v) => test(v.code)); return r ? `year ${Math.floor(r.t / tpy) + 1}` : 'never'; };
    console.log(`   first: edge worked on stone ${first((c) => c.includes('S(s,'))} | something hafted ${first((c) => c.includes('B('))} | something woven ${first((c) => c.includes('W('))} | clay fired ${first((c) => c.includes('H(M(c)') || c.includes('H(c'))} | metal smelted ${first((c) => c.includes('H(o'))} | metal worked ${first((c) => c.includes('S(H(o'))}`);
    for (const r of s.recipes.filter((v) => v.knowers > 0).sort((a, b) => b.knowers - a.knowers).slice(0, opt('top', 12))) {
      console.log(`   ${pad(r.knowers, 5)} know  ${r.name}  [${r.code}]  ${USES[r.use]} ${r.val.toFixed(2)}, first made year ${Math.floor(r.t / tpy) + 1} by ${r.byName}, ${r.made} made`);
    }
  }
  console.log(`survived: ${alive}/${SEEDS}`);
}

/** Does a following grow from a few prophets, and does a commandment change what its holders do? */
function faith() {
  const size = opt('size', 256);
  const call = opt('call', 30), creed = opt('creed', 1), n = opt('prophets', 3);
  console.log(`faith: ${SEEDS} seeds x ${YEARS} years, ${size}x${size}; ${n} prophets called in year ${call}, commandment ${creed}`);
  for (let k = 0; k < SEEDS; k++) {
    const seed = SEED0 + k;
    let sermons = 0, converted = 0, alms = 0, peak = 0, killed = 0;
    const sim = run({ seed, width: size, height: size }, YEARS, (s, y) => {
      const h = s.s.history[s.s.history.length - 1];
      if (y === call || (y > call && flag('recall') && h.prophets < n)) {
        // The god speaks to adults in the largest settlement, as a player would.
        const tpy = ticksPerYear(s.s.cfg);
        const adults = s.s.agents.filter((a) => a.alive && a.prophet < 0 && (s.s.tick - a.born) / tpy > 16 && (s.s.tick - a.born) / tpy < 30);
        for (let i = 0; i < n - h.prophets && i < adults.length; i++) s.applyCommand({ type: 'prophet', id: adults[Math.floor((i * adults.length) / n)].id });
        s.applyCommand({ type: 'decree', creed });
      }
      sermons += h.sermons; converted += h.converted; alms += h.alms; killed += h.killed; peak = Math.max(peak, h.believers);
      if (flag('verbose') && (y % 5 === 0 || (y >= call && y < call + 6))) console.log(`   y${pad(y, 4)} pop ${pad(h.pop, 5)} believers ${pad(h.believers, 5)} mean faith ${h.meanFaith.toFixed(3)} prophets ${h.prophets} sermons ${pad(h.sermons, 5)} won ${pad(h.converted, 4)} hold ${h.creeds.slice(1).join('/')} alms ${h.alms.toFixed(0)} killed ${h.killed}`);
    });
    const h = sim.s.history[sim.s.history.length - 1];
    console.log(`seed ${seed}: pop ${h.pop}, believers ${h.believers} at the end (most ${peak}), ${sermons} sermons, ${converted} brought to belief by them, holders ${h.creeds.slice(1).join('/')}, ${alms.toFixed(0)} food given, ${killed} killed`);
  }
}

/** What rule arises: leaders, halls, palisades, submissions and captives, counted from yearly records and events. `--society 0` runs the same worlds without any of it. */
function society() {
  const size = opt('size', 256);
  const on = opt('society', 1);
  console.log('society: ' + SEEDS + ' seeds x ' + YEARS + ' years, ' + size + 'x' + size + (on ? '' : ', switched off'));
  let alive = 0;
  for (let k = 0; k < SEEDS; k++) {
    const seed = SEED0 + k;
    const t0 = performance.now();
    let captured = 0, tribute = 0, peakCaptives = 0, killed = 0, starved = 0, peakLargest = 0;
    const sim = run({ seed, width: size, height: size, society: on }, YEARS, (s, y) => {
      const h = s.s.history[s.s.history.length - 1];
      captured += h.captured; tribute += h.tribute; killed += h.killed; starved += h.starved;
      peakCaptives = Math.max(peakCaptives, h.captives); peakLargest = Math.max(peakLargest, h.largest);
      if (flag('verbose') && y % 10 === 0) console.log('   y' + pad(y, 4) + ' pop ' + pad(h.pop, 5) + ' settl ' + pad(h.settlements, 3) + ' largest ' + pad(h.largest, 4) + ' leaders ' + pad(h.leaders, 3) + ' halls ' + pad(h.halls, 3) + ' houses ' + pad(h.houses, 4) + ' walled ' + pad(h.walled, 2) + ' lords ' + h.realms + ' subjects ' + h.subjects + ' captives ' + pad(h.captives, 3) + ' wars ' + h.wars + ' killed ' + pad(h.killed, 3) + ' starved ' + pad(h.starved, 3));
    });
    const s = sim.s;
    const tpy = ticksPerYear(s.cfg);
    const h = s.history[s.history.length - 1];
    const n: Record<string, number> = {};
    const first: Record<string, number> = {};
    const freed: Record<string, number> = {};
    for (const e of s.events) {
      n[e.type] = (n[e.type] ?? 0) + 1;
      if (first[e.type] === undefined) first[e.type] = Math.floor(e.t / tpy) + 1;
      if (e.type === 'freed') freed[e.s ?? ''] = (freed[e.s ?? ''] ?? 0) + 1;
    }
    const c = (t: string) => (n[t] ?? 0) + (first[t] !== undefined ? ' (first y' + first[t] + ')' : '');
    if (h.pop > 0) alive++;
    const ms = (performance.now() - t0) / Math.max(1, s.history.length);
    console.log('seed ' + seed + ': pop ' + h.pop + ', ' + h.settlements + ' settlements, largest ' + h.largest + ' (most ever ' + peakLargest + '), ' + killed + ' killed, ' + starved + ' starved, ' + ms.toFixed(0) + ' ms/yr');
    console.log('   leaders ' + c('leader') + ', successions ' + c('succession') + ', left leaderless ' + c('leaderless') + '; at the end ' + h.leaders + ' led');
    console.log('   halls raised ' + c('hall') + ', standing ' + h.halls + '; houses ' + h.houses + '; palisades begun ' + c('wallbegun') + ', closed ' + c('walled') + ', standing ' + h.walled);
    console.log('   wars ' + c('war') + ', submissions ' + c('submit') + ', revolts ' + c('revolt') + ', set free when a lord fell' + c('free') + '; at the end ' + h.realms + ' lords over ' + h.subjects + ' subjects; ' + Math.round(tribute) + ' food carried as tribute');
    console.log('   captives taken ' + captured + ' (first y' + (first.captive ?? '-') + '), most held at once ' + peakCaptives + ', held at the end ' + h.captives + '; freed: ' + (Object.entries(freed).map(([k, v]) => k + ' ' + v).join(', ') || 'none'));
    const top = s.settlements.filter((v) => v.ended < 0).sort((a, b) => b.pop - a.pop).slice(0, opt('top', 4));
    for (const v of top) console.log('     ' + v.name.padEnd(12) + ' pop ' + pad(v.pop, 4) + ' huts ' + pad(v.huts, 3) + (v.leader >= 0 ? ' leader ' + v.leaderName + ' (line of ' + v.line + ')' : ' no leader') + (v.lord >= 0 ? ' under ' + (s.settlements.find((o) => o.id === v.lord)?.name ?? '?') : '') + (v.hall >= 0 ? ' hall' : '') + (v.wall === 2 ? ' walled' : v.wall === 1 ? ' wall ' + v.wallLeft + ' to go' : ''));
  }
  console.log('survived: ' + alive + '/' + SEEDS);
}

const table: Record<string, () => void> = { society, faith, invention,  viability, genes, deaths, capacity, settlements, selection, knowledge, conflict };
(table[name] ?? viability)();
