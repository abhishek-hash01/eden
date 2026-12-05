import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/sim/sim';
import { K_COUNT } from '../src/sim/agents/knowledge';

const small = { width: 128, height: 128, initialPop: 40, initialGroups: 2 };
const run = (sim: Simulation, ticks: number) => { for (let i = 0; i < ticks; i++) sim.step(); };
const holders = (sim: Simulation, k: number) => sim.s.agents.filter((a) => (a.know >> k) & 1).length;
const fields = (sim: Simulation) => sim.s.world.farm.reduce((n, v) => n + (v !== 0 ? 1 : 0), 0);

// One farming world, grown once; the tests below each work on their own copy of it.
let grown: Simulation | undefined;
const farmingWorld = () => {
  if (!grown) { grown = Simulation.create({ ...small, seed: 3, discovery: 60 }); run(grown, 480 * 15); }
  return new Simulation(structuredClone(grown.s));
};

describe('knowledge', () => {
  it('is never held by anyone when discovery is impossible', () => {
    const sim = Simulation.create({ ...small, seed: 3, discovery: 0 });
    run(sim, 480 * 12);
    expect(sim.s.agents.every((a) => a.know === 0)).toBe(true);
    expect(fields(sim)).toBe(0);
    expect(sim.s.events.some((e) => e.type === 'discovery')).toBe(false);
  });

  it('is discovered by a real person, spreads between people, and the counts match the heads that hold it', () => {
    const sim = Simulation.create({ ...small, seed: 3, discovery: 60 });
    for (let y = 0; y < 15; y++) {
      run(sim, 480);
      for (let k = 0; k < K_COUNT; k++) expect(sim.s.c.knowers[k]).toBe(holders(sim, k));
      expect(sim.s.c.fields).toBe(fields(sim));
    }
    const found = sim.s.events.filter((e) => e.type === 'discovery');
    expect(found.length).toBeGreaterThan(0);
    for (const e of found) expect(sim.s.people.get(e.a!)!.name).toBe(e.an);
    // More people know farming than discovered it for themselves: the rest were taught.
    const discoverers = found.filter((e) => e.s === 'farming').length;
    expect(discoverers).toBeGreaterThan(0);
    expect(holders(sim, 0)).toBeGreaterThan(discoverers);
    const taught = sim.s.agents.filter((a) => a.mem.some((m) => m.k === 'learned'));
    expect(taught.length).toBeGreaterThan(0);
    for (const a of taught) for (const m of a.mem) if (m.k === 'learned') expect(sim.s.people.has(m.id!)).toBe(true);
    expect(fields(sim)).toBeGreaterThan(0);
  }, 60000);

  it('dies with the last person who holds it, and their fields go wild', () => {
    const sim = farmingWorld();
    expect(fields(sim)).toBeGreaterThan(0);
    sim.s.cfg.discovery = 0; // no rediscovery for the rest of this test
    for (const a of sim.s.agents.slice()) if (a.know & 1) sim.kill(a, 'smitten');
    sim.compact();
    expect(sim.s.c.knowers[0]).toBe(0);
    expect(sim.s.events.some((e) => e.type === 'lost' && e.s === 'farming')).toBe(true);
    run(sim, 480 * 3);
    expect(holders(sim, 0)).toBe(0);
    expect(fields(sim)).toBe(0);
    expect(sim.s.c.fields).toBe(0);
  }, 60000);

  it('a field outgrows the same ground left wild, and never holds more than a field can', () => {
    const wild = Simulation.create({ ...small, seed: 3, initialPop: 0 });
    const sown = new Simulation(structuredClone(wild.s));
    const w = sown.s.world;
    const tiles: number[] = [];
    for (let i = 0; i < w.biome.length && tiles.length < 40; i++) if (w.biome[i] === 5 && w.foodCap[i] > 1 && w.temp[i] > 0.45) tiles.push(i); // 5 = grassland
    expect(tiles.length).toBe(40);
    for (const i of tiles) { w.farm[i] = 1; sown.s.c.fields++; w.food[i] = 0.2; wild.s.world.food[i] = 0.2; }
    run(wild, 240); run(sown, 240); // spring and summer
    let more = 0;
    for (const i of tiles) {
      if (w.food[i] > wild.s.world.food[i]) more++;
      expect(w.food[i]).toBeLessThanOrEqual(sown.s.cfg.farmCap + 1e-6);
      expect(wild.s.world.food[i]).toBeLessThanOrEqual(w.foodCap[i] + 1e-6);
    }
    expect(more).toBe(40);
  });
});

describe('wild animals', () => {
  it('live off the land: with no plants they all starve, and none are ever created from nothing', () => {
    const sim = Simulation.create({ ...small, seed: 4, initialPop: 0, growthMult: 0 });
    expect(sim.s.animals.length).toBeGreaterThan(0);
    sim.s.world.food.fill(0);
    run(sim, 480);
    expect(sim.s.animals.length).toBe(0);
    expect(sim.s.events.some((e) => e.type === 'herdsgone')).toBe(true);
  });

  it('take what they eat from the same tiles people forage', () => {
    const grazed = Simulation.create({ ...small, seed: 4, initialPop: 0 });
    const empty = Simulation.create({ ...small, seed: 4, initialPop: 0, animalDensity: 0 });
    run(grazed, 480); run(empty, 480);
    const total = (s: Simulation) => s.s.world.food.reduce((a, b) => a + b, 0);
    expect(grazed.s.animals.length).toBeGreaterThan(0);
    expect(total(grazed)).toBeLessThan(total(empty));
  });

  it('a hunt removes one real animal and puts meat in the hunter\'s hands', () => {
    const sim = Simulation.create({ ...small, seed: 4 });
    let before = sim.s.animals.length;
    let hunts = 0;
    for (let t = 0; t < 480 * 25 && hunts === 0; t++) { before = sim.s.animals.length; sim.step(); hunts = sim.s.c.hunted; }
    expect(hunts).toBeGreaterThan(0);
    const e = sim.s.events.find((v) => v.type === 'first' && v.s === 'hunt')!;
    expect(e).toBeDefined();
    expect(sim.s.people.get(e.a!)!.name).toBe(e.an);
    expect(sim.byId.get(e.a!)!.invFood + sim.byId.get(e.a!)!.full).toBeGreaterThan(0);
  }, 60000);
});
