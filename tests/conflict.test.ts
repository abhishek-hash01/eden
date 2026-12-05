import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/sim/sim';
import type { Agent, Structure } from '../src/sim/core/state';
import { isAdult, closeKin } from '../src/sim/agents/relations';
import { addGrudge, atWar, findFoe, hasGrudge, provoke, rebuildWars, robbed, settlementOf } from '../src/sim/systems/conflict';
import { MOVE_COST } from '../src/sim/world/world';

const run = (sim: Simulation, ticks: number) => { for (let i = 0; i < ticks; i++) sim.step(); };

// One world with several settlements, grown once; each test works on its own copy.
let grown: Simulation | undefined;
const settled = () => {
  if (!grown) { grown = Simulation.create({ width: 128, height: 128, seed: 2 }); run(grown, 480 * 20); }
  const sim = new Simulation(structuredClone(grown.s));
  // Twenty years leave quarrels of their own behind. Each test starts from peace so that it measures only what it does.
  sim.s.feuds.length = 0;
  rebuildWars(sim);
  for (const a of sim.s.agents) { a.grudge = []; a.foe = -1; }
  return sim;
};

/** Two living settlements, with an adult of each who are not family. */
function twoSides(sim: Simulation) {
  const s = sim.s;
  const live = s.settlements.filter((v) => v.ended < 0);
  for (const X of live) for (const Y of live) {
    if (X === Y) continue;
    const xs = s.agents.filter((a) => isAdult(s.cfg, a, s.tick) && settlementOf(sim, a) === X.id);
    const ys = s.agents.filter((a) => isAdult(s.cfg, a, s.tick) && settlementOf(sim, a) === Y.id);
    for (const a of xs) for (const b of ys) if (!closeKin(a, b) && a.partner !== b.id && b.partner >= 0 && sim.byId.has(b.partner)) return { X, Y, a, b };
  }
  throw new Error('this world has no two settlements to set against each other');
}

/** Put a person on a walkable tile next to (x, y). */
function placeBeside(sim: Simulation, p: Agent, x: number, y: number) {
  const { w, biome, landId } = sim.s.world;
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
    const j = (y + dy) * w + x + dx;
    if (MOVE_COST[biome[j]] > 0 && landId[j] === landId[y * w + x]) { p.x = x + dx; p.y = y + dy; p.path.length = 0; p.act = 0; return; }
  }
  throw new Error('nowhere to stand');
}

const hutOf = (sim: Simulation, a: Agent): Structure => sim.structById.get(a.home)!;

describe('conflict between settlements', () => {
  it('never happens in a world where it is switched off', () => {
    const sim = Simulation.create({ width: 128, height: 128, seed: 2, conflict: 0 });
    run(sim, 480 * 20);
    expect(sim.s.events.some((e) => e.type === 'raid' || e.type === 'killing' || e.type === 'war')).toBe(false);
    expect(sim.s.feuds.length).toBe(0);
    expect(sim.s.agents.every((a) => a.grudge.length === 0)).toBe(true);
    expect([...sim.s.people.values()].some((p) => p.cause === 'violence')).toBe(false);
  }, 60000);

  it('a starving, bold person with nothing to gather takes real food from another settlement\'s hut', () => {
    const sim = settled();
    const s = sim.s;
    const { a: thief, b: owner } = twoSides(sim);
    const hut = hutOf(sim, owner);
    hut.food = 20;
    // Nothing grows, nothing to hunt, nothing at home, and no fear of consequences.
    s.world.food.fill(0);
    s.cfg.growthMult = 0;
    for (const an of s.animals) an.alive = false;
    s.animals.length = 0;
    sim.animalById.clear();
    hutOf(sim, thief).food = 0;
    thief.invFood = 0; thief.full = 0.12; thief.water = 1; thief.energy = 1; thief.memFood = [];
    thief.genes[6] = 0;
    placeBeside(sim, thief, hut.x, hut.y);
    thief.nextThink = s.tick;
    const before = s.events.length;
    let raid;
    for (let t = 0; t < 120 && !raid; t++) { sim.step(); raid = s.events.slice(before).find((e) => e.type === 'raid' && e.a === thief.id); }
    expect(raid).toBeDefined();
    expect(raid!.n).toBeGreaterThan(0);
    expect(hut.food).toBeLessThan(20);
    expect(thief.mem.some((m) => m.k === 'stole')).toBe(true);
  }, 60000);

  it('a theft becomes a grievance between settlements only if someone awake saw it', () => {
    // Seen: the owner stands by the hut, awake.
    let sim = settled();
    let { X, Y, a: thief, b: owner } = twoSides(sim);
    let hut = hutOf(sim, owner);
    placeBeside(sim, owner, hut.x, hut.y);
    sim.rebuildGrid();
    robbed(sim, thief, hut, 5);
    expect(hasGrudge(owner, thief.id)).toBe(true);
    expect(owner.mem.some((m) => m.k === 'robbed' && m.id === thief.id)).toBe(true);
    let feud = sim.s.feuds.find((f) => f.a === Math.min(X.id, Y.id) && f.b === Math.max(X.id, Y.id));
    expect(feud?.h).toBeCloseTo(sim.s.cfg.feudRaid, 6);

    // Unseen: everyone near is asleep. The food is gone, but no one knows whom to blame.
    sim = settled();
    ({ X, Y, a: thief, b: owner } = twoSides(sim));
    hut = hutOf(sim, owner);
    for (const p of sim.s.agents) if (p !== thief) p.act = 5; // Act.Sleep
    sim.rebuildGrid();
    robbed(sim, thief, hut, 5);
    expect(hasGrudge(owner, thief.id)).toBe(false);
    expect(owner.mem.some((m) => m.k === 'robbed' && m.id === undefined)).toBe(true);
    feud = sim.s.feuds.find((f) => f.a === Math.min(X.id, Y.id) && f.b === Math.max(X.id, Y.id));
    expect(feud).toBeUndefined();
  }, 60000);

  it('a grudge ends in blows; a killing is a real death that the victim\'s family remember and the settlements feel', () => {
    const sim = settled();
    const s = sim.s;
    const { X, Y, a: killer, b: victim } = twoSides(sim);
    const partner = sim.byId.get(victim.partner)!;
    addGrudge(killer, victim.id, true);
    killer.genes[6] = 0; killer.genes[1] = 1; killer.health = 1; killer.full = 1; killer.water = 1; killer.energy = 1;
    victim.genes[1] = 0; victim.health = 0.35;
    placeBeside(sim, killer, victim.x, victim.y);
    killer.nextThink = s.tick;
    const before = s.events.length;
    for (let t = 0; t < 960 && s.people.get(victim.id)!.died < 0; t++) {
      sim.step();
      killer.full = 1; killer.water = 1; killer.energy = 1; // keep the attacker's mind on it
    }
    const rec = s.people.get(victim.id)!;
    expect(rec.cause).toBe('violence');
    const ev = s.events.slice(before);
    const killing = ev.find((e) => e.type === 'killing' && e.b === victim.id);
    expect(killing).toBeDefined();
    expect(killing!.a).toBe(killer.id);
    expect(ev.some((e) => e.type === 'death' && e.a === victim.id && e.s === 'violence')).toBe(true);
    // The widowed partner knows who did it and holds it against them for good.
    if (partner.alive) {
      expect(partner.grudge.some((g) => g.id === killer.id && g.b === 1)).toBe(true);
      expect(partner.mem.some((m) => m.k === 'wronged' && m.id === killer.id)).toBe(true);
    }
    expect(killer.mem.some((m) => m.k === 'killed' && m.id === victim.id) || !killer.alive).toBe(true);
    expect(s.feuds.some((f) => f.a === Math.min(X.id, Y.id) && f.b === Math.max(X.id, Y.id))).toBe(true);
  }, 60000);

  it('enough bad blood becomes a war: enemies are attacked on sight, and peace reports the true number of dead', () => {
    const sim = settled();
    const s = sim.s;
    const { X, Y, a, b } = twoSides(sim);
    const mine = settlementOf(sim, a);
    placeBeside(sim, a, b.x, b.y);
    sim.rebuildGrid();
    // Strangers with no quarrel leave each other alone.
    expect(findFoe(sim, a, 3, mine)).toBeUndefined();
    // Just under the threshold: still no war.
    provoke(sim, X.id, Y.id, s.cfg.warThreshold - 0.01, a.x, a.y);
    expect(atWar(sim, X.id, Y.id)).toBe(false);
    const before = s.events.length;
    provoke(sim, X.id, Y.id, 0.02, a.x, a.y);
    expect(atWar(sim, X.id, Y.id)).toBe(true);
    const war = s.events.slice(before).find((e) => e.type === 'war');
    expect(war).toBeDefined();
    expect([war!.s, war!.bn].sort()).toEqual([X.name, Y.name].sort());
    // Now the same two people are enemies.
    expect(findFoe(sim, a, 3, mine)).toBeDefined();

    // Let it run until it ends. Count the dead as the feud itself counts them.
    s.cfg.feudDecayYear = 0.5;
    const feud = s.feuds.find((f) => f.a === Math.min(X.id, Y.id) && f.b === Math.max(X.id, Y.id))!;
    let end;
    for (let y = 0; y < 30 && !end; y++) {
      run(sim, 480);
      // A war now also ends when one side gives in to the other.
      end = s.events.slice(before).find((e) => (e.type === 'peace' || e.type === 'warover' || e.type === 'submit') && [e.s, e.bn].sort().join() === [X.name, Y.name].sort().join());
    }
    expect(end).toBeDefined();
    expect(end!.n).toBe(feud.dead);
    expect(atWar(sim, X.id, Y.id)).toBe(false);
    const killings = s.events.slice(before).filter((e) => e.type === 'killing' && e.s === 'war' && e.t <= end!.t).length;
    expect(killings).toBeGreaterThanOrEqual(end!.n!);
  }, 120000);
});
