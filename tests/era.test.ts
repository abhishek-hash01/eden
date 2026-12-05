import { describe, expect, it } from 'vitest';
import { decodeState, encodeState } from '../src/save';
import { ticksPerYear } from '../src/sim/core/config';
import { Simulation } from '../src/sim/sim';
import { MAX_ERA_YEARS, MIN_ERA_YEARS } from '../src/sim/systems/era';

const world = (initialPop = 24) => Simulation.create({ width: 128, height: 128, initialPop, initialGroups: 2, seed: 7 });

describe('era jumps', () => {
  it('advances millions of calendar years with a single tick and preserves older dates', () => {
    const sim = world();
    const exact = new Simulation(structuredClone(sim.s));
    const report = sim.jumpEra(MAX_ERA_YEARS)!;
    exact.step();

    expect(report.fromYear).toBe(1);
    expect(report.toYear).toBe(1 + MAX_ERA_YEARS);
    expect(sim.year(0)).toBe(1);
    expect(sim.year(sim.s.tick)).toBe(report.toYear);
    expect(sim.s.tick).toBe(1);
    expect(sim.s.agents).toEqual(exact.s.agents);
    expect(sim.s.rng).toEqual(exact.s.rng);
    expect(sim.s.history).toEqual([]);
    expect(sim.s.events.find((event) => event.type === 'era')?.t).toBe(1);
    expect(report.discoveries.length).toBeGreaterThan(0);
    expect(report.discoveries.every(({ year }) => year > report.fromYear && year <= report.toYear)).toBe(true);
  });

  it('preserves progress, milestone dates, and the calendar in an exported save', () => {
    const sim = world();
    const first = sim.jumpEra(MIN_ERA_YEARS)!;
    expect(sim.s.era!.progress.some((amount) => amount > 0)).toBe(true);
    const restored = new Simulation(decodeState(encodeState(sim.s)));
    expect(restored.s.era?.latest).toEqual(first);
    const next = restored.jumpEra(1_000_000)!;
    expect(next).toEqual(sim.jumpEra(1_000_000));
    expect(next.fromYear).toBe(first.toYear);
    expect(next.discoveries).toEqual(expect.arrayContaining(first.discoveries));
    expect(restored.year(1)).toBe(first.toYear);
    expect(restored.year(2)).toBe(next.toYear);
  });

  it('lands on the requested year when the arrival tick is a normal year boundary', () => {
    const sim = world();
    const tpy = ticksPerYear(sim.s.cfg);
    sim.s.tick = tpy - 1;
    sim.jumpEra(MIN_ERA_YEARS);
    expect(sim.year(tpy - 1)).toBe(1);
    expect(sim.year(tpy)).toBe(1 + MIN_ERA_YEARS);
    expect(sim.s.history.map(({ year }) => sim.year(year * tpy - 1))).toEqual([1]);
    for (let i = 0; i < tpy; i++) sim.step();
    expect(sim.year(sim.s.tick)).toBe(2 + MIN_ERA_YEARS);
    expect(sim.s.history.map(({ year }) => sim.year(year * tpy - 1))).toEqual([1, 1 + MIN_ERA_YEARS]);
  });

  it('uses living knowledge to determine when milestones arrive', () => {
    const worldWithFarming = world();
    worldWithFarming.s.c.knowers[0] = worldWithFarming.s.agents.length;
    const without = world().jumpEra(10_000)!;
    const withFarming = worldWithFarming.jumpEra(10_000)!;
    const seedSelection = (report: typeof without) => report.discoveries.find(({ name }) => name === 'Seed selection')!.year;
    expect(seedSelection(withFarming)).toBeLessThan(seedSelection(without));
  });

  it('rejects invalid durations, extinct worlds, and possession without changing time', () => {
    const sim = world();
    for (const years of [MIN_ERA_YEARS - 1, MAX_ERA_YEARS + 1, MIN_ERA_YEARS + 0.5, Infinity, NaN]) {
      expect(sim.jumpEra(years)).toBeNull();
    }
    sim.s.possessed = sim.s.agents[0].id;
    expect(sim.jumpEra(MIN_ERA_YEARS)).toBeNull();
    expect(world(0).jumpEra(MIN_ERA_YEARS)).toBeNull();
    expect(sim.s.tick).toBe(0);
    expect(sim.s.era).toBeUndefined();
  });
});
