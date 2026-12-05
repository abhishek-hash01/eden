import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/sim/sim';
import { DEFAULT_CONFIG } from '../src/sim/core/config';
import { seedRng } from '../src/sim/core/rng';
import { GENE_COUNT, inherit, randomGenome } from '../src/sim/agents/genome';
import { canConceive } from '../src/sim/agents/relations';
import { MOVE_COST, NO_WATER } from '../src/sim/world/world';
import { generateWorld } from '../src/sim/world/worldgen';
import { Pathfinder } from '../src/sim/systems/pathfinding';

const small = { width: 128, height: 128, initialPop: 24, initialGroups: 2 };
const run = (sim: Simulation, ticks: number) => { for (let i = 0; i < ticks; i++) sim.step(); };

describe('determinism', () => {
  it('same seed gives the same world and the same history', () => {
    const a = Simulation.create({ ...small, seed: 7 });
    const b = Simulation.create({ ...small, seed: 7 });
    expect(Array.from(a.s.world.biome)).toEqual(Array.from(b.s.world.biome));
    run(a, 700); run(b, 700);
    expect(a.hash()).toBe(b.hash());
    expect(a.s.agents.length).toBeGreaterThan(0);
  });

  it('different seeds diverge', () => {
    const a = Simulation.create({ ...small, seed: 7 });
    const b = Simulation.create({ ...small, seed: 8 });
    run(a, 200); run(b, 200);
    expect(a.hash()).not.toBe(b.hash());
  });

  it('a cloned state continues identically (save/load round trip)', () => {
    const a = Simulation.create({ ...small, seed: 11 });
    run(a, 400);
    const b = new Simulation(structuredClone(a.s));
    run(a, 400); run(b, 400);
    expect(b.hash()).toBe(a.hash());
  });

  it('a command applied at the same tick gives the same result', () => {
    const mk = () => { const s = Simulation.create({ ...small, seed: 5 }); run(s, 100); s.applyCommand({ type: 'spawn', x: s.s.agents[0].x, y: s.s.agents[0].y, n: 6 }); run(s, 200); return s; };
    expect(mk().hash()).toBe(mk().hash());
  });
});

describe('survival rules', () => {
  it('people starve when nothing grows', () => {
    const sim = Simulation.create({ ...small, seed: 3, growthMult: 0, animalDensity: 0 }); // no plants and no game to hunt
    sim.s.world.food.fill(0);
    const limit = Math.ceil((1 / DEFAULT_CONFIG.hungerRate + 1 / DEFAULT_CONFIG.starveDamage) * 1.5);
    run(sim, limit);
    expect(sim.s.agents.length).toBe(0);
    const causes = [...sim.s.people.values()].map((p) => p.cause);
    expect(causes.filter((c) => c === 'starvation').length).toBeGreaterThan(causes.length * 0.9);
  });

  it('people die of thirst when no water can be reached', () => {
    const sim = Simulation.create({ ...small, seed: 3 });
    sim.s.world.waterDist.fill(NO_WATER);
    run(sim, Math.ceil((1 / DEFAULT_CONFIG.thirstRate + 1 / DEFAULT_CONFIG.thirstDamage) * 1.4));
    expect(sim.s.agents.length).toBe(0);
    expect([...sim.s.people.values()].some((p) => p.cause === 'thirst')).toBe(true);
  });

  it('nothing goes negative and food is not created from nothing', () => {
    const sim = Simulation.create({ ...small, seed: 9, growthMult: 0, winterDecay: 0 });
    const total = () => {
      let t = 0;
      for (const f of sim.s.world.food) { expect(f).toBeGreaterThanOrEqual(0); t += f; }
      for (const a of sim.s.agents) { expect(a.invFood).toBeGreaterThanOrEqual(0); expect(a.invWood).toBeGreaterThanOrEqual(0); t += a.invFood; }
      for (const s of sim.s.structures) { expect(s.food).toBeGreaterThanOrEqual(0); t += s.food; }
      return t;
    };
    let prev = total();
    for (let k = 0; k < 6; k++) {
      run(sim, 50);
      const now = total();
      expect(now).toBeLessThanOrEqual(prev + 1e-3);
      prev = now;
    }
  });
});

describe('reproduction and inheritance', () => {
  it('children inherit each gene from a parent, within mutation range', () => {
    const rng = seedRng(42);
    for (let k = 0; k < 200; k++) {
      const a = randomGenome(rng), b = randomGenome(rng);
      const c = inherit(rng, a, b, 0.045);
      expect(c.length).toBe(GENE_COUNT);
      for (let g = 0; g < GENE_COUNT; g++) {
        expect(c[g]).toBeGreaterThanOrEqual(0);
        expect(c[g]).toBeLessThanOrEqual(1);
        // gauss is bounded at +-2*1.732 sd by construction
        expect(Math.min(Math.abs(c[g] - a[g]), Math.abs(c[g] - b[g]))).toBeLessThanOrEqual(0.045 * 3.5 + 1e-9);
      }
    }
  });

  it('conception needs a fed, non-pregnant woman and a man', () => {
    const sim = Simulation.create({ ...small, seed: 2 });
    const f = sim.s.agents.find((a) => a.sex === 0)!;
    const m = sim.s.agents.find((a) => a.sex === 1)!;
    const cfg = sim.s.cfg;
    f.full = 0.9; m.full = 0.9; f.health = 1;
    expect(canConceive(cfg, f, m, sim.s.tick)).toBe(true);
    expect(canConceive(cfg, m, f, sim.s.tick)).toBe(true);
    f.full = 0.3;
    expect(canConceive(cfg, f, m, sim.s.tick)).toBe(false);
    f.full = 0.9; f.dueTick = 100;
    expect(canConceive(cfg, f, m, sim.s.tick)).toBe(false);
    f.dueTick = -1;
    const f2 = sim.s.agents.find((a) => a.sex === 0 && a !== f)!;
    f2.full = 0.9;
    expect(canConceive(cfg, f, f2, sim.s.tick)).toBe(false);
  });

  it('every child has two recorded parents and appears in their records', () => {
    const sim = Simulation.create({ ...small, seed: 4 });
    run(sim, 480 * 6);
    const born = [...sim.s.people.values()].filter((p) => p.gen > 0);
    expect(born.length).toBeGreaterThan(0);
    for (const p of born) {
      const mo = sim.s.people.get(p.mother)!, fa = sim.s.people.get(p.father)!;
      expect(mo.sex).toBe(0);
      expect(fa.sex).toBe(1);
      expect(mo.children).toContain(p.id);
      expect(fa.children).toContain(p.id);
    }
  });
});

describe('world', () => {
  it('paths are continuous, walkable and stay on one landmass', () => {
    const world = generateWorld({ ...DEFAULT_CONFIG, ...small, seed: 6 });
    const pf = new Pathfinder(world.w * world.h);
    const walk: number[] = [];
    for (let i = 0; i < world.biome.length; i++) if (MOVE_COST[world.biome[i]] > 0) walk.push(i);
    const start = walk[Math.floor(walk.length / 3)];
    const same = walk.filter((i) => world.landId[i] === world.landId[start]);
    const goal = same[Math.min(same.length - 1, Math.floor(same.length / 3) + 40)];
    const path = pf.find(world, start, goal, 100000);
    expect(path[0]).toBe(goal);
    let cur = start;
    for (let k = path.length - 1; k >= 0; k--) {
      const n = path[k];
      expect(MOVE_COST[world.biome[n]]).toBeGreaterThan(0);
      expect(Math.max(Math.abs((n % world.w) - (cur % world.w)), Math.abs(Math.floor(n / world.w) - Math.floor(cur / world.w)))).toBe(1);
      cur = n;
    }
    const other = walk.find((i) => world.landId[i] !== world.landId[start]);
    if (other !== undefined) expect(pf.find(world, start, other, 100000)).toEqual([]);
  });

  it('settlements emerge without any player input', () => {
    const sim = Simulation.create({ seed: 1 });
    const founders = sim.s.agents.length;
    run(sim, 480 * 15);
    expect(sim.s.agents.length).toBeGreaterThan(founders);
    expect(sim.s.settlements.length).toBeGreaterThan(0);
    expect(sim.s.structures.length).toBeGreaterThanOrEqual(3);
  }, 60000);
});
