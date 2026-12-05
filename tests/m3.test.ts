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
  }, 60000);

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

describe('sickness, drought and meteor', () => {
  it('sickness passes only between people who are close: it cannot cross an ocean', () => {
    const sim = Simulation.create({ ...small, seed: 2, width: 160, height: 160, continents: 2, initialGroups: 2, landFraction: 0.44, initialPop: 60 });
    run(sim, 480 * 3);
    const w = sim.s.world;
    const landOf = (a: { x: number; y: number }) => w.landId[a.y * w.w + a.x];
    const first = sim.s.agents[0];
    const home = landOf(first);
    expect(sim.s.agents.some((a) => landOf(a) !== home)).toBe(true);
    sim.applyCommand({ type: 'plague', x: first.x, y: first.y, r: 3 });
    expect(sim.s.c.sick).toBeGreaterThan(0);
    const caught = new Set<number>();
    let ended = false;
    for (let d = 0; d < 24 * 12 && !ended; d++) {
      run(sim, 20);
      for (const a of sim.s.agents) if (a.sick > 0) { caught.add(a.id); expect(landOf(a)).toBe(home); }
      expect(sim.s.c.sick).toBe(sim.s.agents.filter((a) => a.sick > 0).length);
      ended = sim.s.events.some((e) => e.type === 'plagueend');
    }
    expect(ended).toBe(true);
    // It spread beyond the people the god touched, and the end-of-outbreak record matches the dead.
    const start = sim.s.events.find((e) => e.type === 'divine' && e.s === 'plague')!;
    expect(caught.size).toBeGreaterThan(start.n!);
    const end = sim.s.events.find((e) => e.type === 'plagueend')!;
    const dead = [...sim.s.people.values()].filter((p) => p.cause === 'sickness').length;
    expect(end.n).toBe(dead);
    expect(Number(end.s)).toBeGreaterThanOrEqual(caught.size);
    // Survivors are immune; nobody on the far shore ever was sick.
    for (const a of sim.s.agents) if (landOf(a) !== home) expect(a.immune).toBe(0);
  }, 60000);

  it('drought stops growth on the land it strikes and nowhere else, then ends', () => {
    const dry = Simulation.create({ ...small, seed: 3, initialPop: 0, animalDensity: 0 });
    const wet = new Simulation(structuredClone(dry.s));
    const w = dry.s.world;
    let cx = 0, cy = 0;
    for (let i = 0; i < w.biome.length; i++) if (w.biome[i] === 5 && w.temp[i] > 0.45) { cx = i % w.w; cy = (i / w.w) | 0; break; }
    for (const s of [dry, wet]) s.s.world.food.fill(0.2);
    dry.applyCommand({ type: 'drought', x: cx, y: cy, r: 5 });
    run(dry, 240); run(wet, 240);
    const i = cy * w.w + cx;
    expect(dry.s.world.food[i]).toBeLessThan(wet.s.world.food[i] * 0.5);
    let same = 0;
    for (let j = 0; j < w.biome.length; j++) if (w.drought[j] === 0 && w.foodCap[j] > 0) { expect(dry.s.world.food[j]).toBe(wet.s.world.food[j]); same++; }
    expect(same).toBeGreaterThan(100);
    run(dry, 480 * 3);
    expect(dry.s.world.drought.every((v) => v === 0)).toBe(true);
  });

  it('a meteor kills everyone under it, leaves a crater, and is remembered by those who saw it', () => {
    const sim = Simulation.create({ ...small, seed: 3 });
    run(sim, 200);
    const t = sim.s.agents[0];
    const [x, y] = [t.x, t.y];
    const i = y * sim.s.world.w + x;
    const before = sim.s.world.elev[i];
    const doomed = sim.s.agents.filter((a) => Math.max(Math.abs(a.x - x), Math.abs(a.y - y)) <= 2).map((a) => a.id);
    sim.applyCommand({ type: 'meteor', x, y, r: 6 });
    expect(sim.s.world.elev[i]).toBeLessThan(before);
    for (const id of doomed) { expect(sim.byId.has(id)).toBe(false); expect(sim.s.people.get(id)!.cause).toBe('the falling star'); }
    const e = sim.s.events.find((v) => v.type === 'divine' && v.s === 'meteor')!;
    expect(e.n).toBeGreaterThanOrEqual(doomed.length);
    for (const a of sim.s.agents) {
      if (Math.max(Math.abs(a.x - x), Math.abs(a.y - y)) <= 20) expect(a.mem.some((m) => m.k === 'miracle' && m.s === 'meteor')).toBe(true);
    }
  });
});

describe('belief', () => {
  it('never arises in a world where no god has acted', () => {
    const sim = Simulation.create({ ...small, seed: 6 });
    run(sim, 480 * 8);
    expect(sim.s.agents.every((a) => a.faith === 0 && a.prayed === -1)).toBe(true);
    expect(sim.s.events.some((e) => e.type === 'faith' || (e.type === 'first' && e.s === 'prayer'))).toBe(false);
  }, 60000);

  it('begins in those who witness a miracle, reaches others only through people, and fades without more', () => {
    const sim = Simulation.create({ ...small, seed: 6 });
    run(sim, 480);
    const t = sim.s.agents[0];
    sim.applyCommand({ type: 'rain', x: t.x, y: t.y, r: 7 });
    const far = (a: { x: number; y: number }) => Math.max(Math.abs(a.x - t.x), Math.abs(a.y - t.y)) > 16;
    const saw = sim.s.agents.filter((a) => a.faith > 0);
    expect(saw.length).toBeGreaterThan(0);
    for (const a of saw) { expect(far(a)).toBe(false); expect(a.mem.some((m) => m.k === 'miracle')).toBe(true); }
    const sawIds = new Set(saw.map((a) => a.id));
    const before = sim.s.agents.reduce((n, a) => n + a.faith, 0);
    run(sim, 480 * 2);
    // Some who saw nothing now believe a little: they were told, or raised in it.
    expect(sim.s.agents.some((a) => a.faith > 0 && !sawIds.has(a.id))).toBe(true);
    run(sim, 480 * 40);
    const after = sim.s.agents.reduce((n, a) => n + a.faith, 0);
    expect(after).toBeLessThan(before * 0.5);
  }, 120000);

  it('a prayer answered in time deepens faith; a prayer met with silence erodes it', () => {
    const base = Simulation.create({ ...small, seed: 6 });
    run(base, 200);
    const pick = base.s.agents.find((a) => (base.s.tick - a.born) / 480 > 16)!;
    pick.faith = 0.8; pick.health = 0.3;
    let guard = 0;
    while (pick.prayed < 0 && guard++ < 400) { pick.health = Math.min(pick.health, 0.3); base.step(); }
    expect(pick.prayed).toBeGreaterThanOrEqual(0);
    expect(pick.mem.some((m) => m.k === 'prayed')).toBe(true);
    const f0 = pick.faith;
    const silent = new Simulation(structuredClone(base.s));
    base.applyCommand({ type: 'heal', x: pick.x, y: pick.y, r: 4 });
    expect(pick.prayed).toBe(-1);
    expect(pick.faith).toBeGreaterThan(f0);
    expect(pick.mem.some((m) => m.k === 'answered')).toBe(true);
    const other = silent.byId.get(pick.id)!;
    for (let k = 0; k < 20 * 6 && other.alive && other.prayed >= 0; k++) silent.step();
    if (other.alive) {
      expect(other.faith).toBeLessThan(f0);
      expect(other.mem.some((m) => m.k === 'unanswered')).toBe(true);
    }
  }, 60000);
});

describe('gene editing', () => {
  it('rewrites a living person through the command stream, in the body and in the record their children inherit from', () => {
    const mk = () => {
      const sim = Simulation.create({ ...small, seed: 8 });
      run(sim, 100);
      const a = sim.s.agents[3];
      sim.applyCommand({ type: 'gene', id: a.id, gene: 1, value: 0.95 });
      return { sim, id: a.id };
    };
    const { sim, id } = mk();
    expect(sim.byId.get(id)!.genes[1]).toBe(0.95);
    expect(sim.s.people.get(id)!.genes[1]).toBe(0.95);
    expect(sim.s.events.some((e) => e.type === 'divine' && e.s === 'gene' && e.a === id)).toBe(true);
    // Out-of-range edits are refused.
    sim.applyCommand({ type: 'gene', id, gene: 1, value: 7 });
    sim.applyCommand({ type: 'gene', id, gene: 99, value: 0.5 });
    expect(sim.byId.get(id)!.genes[1]).toBe(0.95);
    expect(sim.byId.get(id)!.genes.length).toBe(13);
    // Same edit at the same tick gives the same world.
    const a = mk().sim, b = mk().sim;
    run(a, 300); run(b, 300);
    expect(a.hash()).toBe(b.hash());
  });
});
