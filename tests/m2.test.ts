import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/sim/sim';
import { isAdult } from '../src/sim/agents/relations';
import { MOVE_COST } from '../src/sim/world/world';

const small = { width: 128, height: 128, initialPop: 24, initialGroups: 2 };
const run = (sim: Simulation, ticks: number) => { for (let i = 0; i < ticks; i++) sim.step(); };

describe('Mortal Mode', () => {
  it('a possessed person obeys the player and the same survival rules, then resumes on release', () => {
    const sim = Simulation.create({ ...small, seed: 21 });
    run(sim, 40);
    const a = sim.s.agents.find((p) => isAdult(sim.s.cfg, p, sim.s.tick))!;
    sim.applyCommand({ type: 'possess', id: a.id });
    expect(a.controlled).toBe(true);
    expect(sim.s.possessed).toBe(a.id);
    const x0 = a.x, y0 = a.y, water0 = a.water;
    run(sim, 12);
    // No will of their own while possessed...
    expect([a.x, a.y]).toEqual([x0, y0]);
    // ...but the body still thirsts.
    expect(a.water).toBeLessThan(water0);
    // Walk one tile in a walkable direction.
    const w = sim.s.world;
    const dir = [[1, 0], [-1, 0], [0, 1], [0, -1]].find(([dx, dy]) => MOVE_COST[w.biome[(a.y + dy) * w.w + a.x + dx]] > 0)!;
    sim.applyCommand({ type: 'mortal', do: 'move', dx: dir[0], dy: dir[1] });
    run(sim, 3);
    expect([a.x, a.y]).toEqual([x0 + dir[0], y0 + dir[1]]);
    sim.applyCommand({ type: 'release' });
    expect(a.controlled).toBe(false);
    expect(sim.s.possessed).toBe(-1);
    run(sim, 30);
    expect(a.scores.some((v) => v > 0)).toBe(true); // thinking for themselves again
    expect(a.alive).toBe(true);
  });

  it('possession is part of the deterministic command stream', () => {
    const mk = () => {
      const sim = Simulation.create({ ...small, seed: 22 });
      run(sim, 60);
      const id = sim.s.agents[3].id;
      sim.applyCommand({ type: 'possess', id });
      sim.applyCommand({ type: 'mortal', do: 'drink' });
      run(sim, 80);
      sim.applyCommand({ type: 'release' });
      run(sim, 100);
      return sim.hash();
    };
    expect(mk()).toBe(mk());
  });
});

describe('history', () => {
  const sim = Simulation.create({ ...small, seed: 23 });
  run(sim, 480 * 25);

  it('every living person traces back to a founder', () => {
    expect(sim.s.agents.length).toBeGreaterThan(0);
    for (const a of sim.s.agents) {
      let cur = sim.s.people.get(a.id)!;
      let steps = 0;
      while (cur.mother >= 0) { cur = sim.s.people.get(cur.mother)!; expect(cur).toBeDefined(); if (++steps > 100) throw new Error('cycle'); }
      expect(cur.gen).toBe(0);
      expect(cur.father).toBe(-1);
    }
    const d = sim.inspect(sim.s.agents[sim.s.agents.length - 1].id)!;
    expect(d.family.lineage.length).toBeGreaterThan(0);
  });

  it('every chronicle event points at people who really existed', () => {
    expect(sim.s.events.length).toBeGreaterThan(10);
    for (const e of sim.s.events) {
      if (e.a !== undefined) expect(sim.s.people.has(e.a)).toBe(true);
      if (e.type === 'death') { const p = sim.s.people.get(e.a!)!; expect(p.died).toBe(e.t); expect(p.cause).toBe(e.s); }
      if (e.type === 'birth') expect(sim.s.people.get(e.a!)!.born).toBe(e.t);
    }
    expect(sim.s.events.filter((e) => e.type === 'first').length).toBeGreaterThanOrEqual(2);
  });

  it('the bereaved remember their dead', () => {
    const couple = sim.s.agents.find((a) => a.partner >= 0)!;
    const partner = sim.byId.get(couple.partner)!;
    sim.kill(partner, 'divine wrath');
    expect(couple.partner).toBe(-1);
    expect(couple.mem.some((m) => m.k === 'lost' && m.id === partner.id && m.s === 'partner')).toBe(true);
    expect(sim.inspect(partner.id)!.alive).toBe(false); // the dead can still be looked up
  });
});

describe('branching timelines', () => {
  it('branches of one save are identical until the player acts differently', () => {
    const root = Simulation.create({ ...small, seed: 24 });
    run(root, 300);
    const b1 = new Simulation(structuredClone(root.s));
    const b2 = new Simulation(structuredClone(root.s));
    const b3 = new Simulation(structuredClone(root.s));
    run(b1, 200); run(b2, 200);
    expect(b1.hash()).toBe(b2.hash());
    const t = b3.s.agents[0];
    b3.applyCommand({ type: 'smite', x: t.x, y: t.y, r: 2 });
    run(b3, 200);
    expect(b3.hash()).not.toBe(b1.hash());
  });
});

describe('scenarios', () => {
  it('two shores puts the founding groups on separate landmasses', () => {
    const sim = Simulation.create({ seed: 5, continents: 2, initialGroups: 2, landFraction: 0.44 });
    const w = sim.s.world;
    const lands = new Set(sim.s.agents.map((a) => w.landId[a.y * w.w + a.x]));
    expect(lands.size).toBe(2);
  });
});

describe('settlement record', () => {
  it('a living settlement always has huts, and every ending is either an abandonment or a merger', () => {
    const sim = Simulation.create({ ...small, seed: 5 });
    const ended = new Set<number>();
    let lastT = -1;
    for (let y = 0; y < 30; y++) {
      run(sim, 480);
      const byId = new Map(sim.s.settlements.map((v) => [v.id, v]));
      for (const e of sim.s.events) {
        if (e.t <= lastT) continue;
        if (e.type === 'abandoned') ended.add(e.b!);
        if (e.type === 'merged') {
          // The absorbing settlement is real and carries the name the chronicle will print.
          const host = byId.get(e.b!)!;
          expect(host).toBeDefined();
          expect(host.name).toBe(e.bn);
          ended.add(sim.s.settlements.find((v) => v.name === e.s && v.ended === e.t)!.id);
        }
      }
      lastT = sim.s.tick;
      for (const set of sim.s.settlements) if (set.ended < 0) expect(set.huts).toBeGreaterThan(0);
      for (const st of sim.s.structures) if (st.settlement >= 0) expect(byId.get(st.settlement)!.ended).toBe(-1);
    }
    expect(sim.s.settlements.length).toBeGreaterThan(0);
    for (const set of sim.s.settlements) if (set.ended >= 0) expect(ended.has(set.id)).toBe(true);
  }, 60000);
});
