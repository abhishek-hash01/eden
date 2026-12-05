import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/sim/sim';
import type { Agent, Settlement } from '../src/sim/core/state';
import { addRel, eligible, isAdult } from '../src/sim/agents/relations';
import { atWar, feudOf, provoke, rebuildWars, settlementOf } from '../src/sim/systems/conflict';
import { storeCap } from '../src/sim/systems/structures';
import {
  canCapture, capture, checkSubmit, dailyCaptive, deliverWood, free, hallOf, isGate, isPlanned, payTribute, raiseWall, rootOf, titleOf, tributeDest, updateRule, yearlyRule,
} from '../src/sim/systems/society';
import { MOVE_COST } from '../src/sim/world/world';

const run = (sim: Simulation, ticks: number) => { for (let i = 0; i < ticks; i++) sim.step(); };

// One world grown for twenty years with nobody leading anybody; each test switches the rules on in its own copy and
// sets up exactly the situation it is about.
let grown: Simulation | undefined;
const settled = () => {
  if (!grown) { grown = Simulation.create({ width: 128, height: 128, seed: 2, society: 0 }); run(grown, 480 * 20); }
  const sim = new Simulation(structuredClone(grown.s));
  sim.s.cfg.society = 1;
  sim.s.feuds.length = 0;
  rebuildWars(sim);
  for (const a of sim.s.agents) { a.grudge = []; a.foe = -1; }
  return sim;
};

const living = (sim: Simulation) => sim.s.settlements.filter((v) => v.ended < 0).sort((a, b) => b.pop - a.pop);
const adultsOf = (sim: Simulation, set: Settlement) => sim.s.agents.filter((a) => isAdult(sim.s.cfg, a, sim.s.tick) && settlementOf(sim, a) === set.id);

/** Make this adult the one everybody in the settlement thinks best of, and let the rule notice. */
function lead(sim: Simulation, set: Settlement, who: Agent) {
  const cfg = sim.s.cfg;
  cfg.leaderMinPop = 1;
  for (const r of adultsOf(sim, set)) { r.rel.length = 0; if (r !== who) addRel(r, who.id, 1); }
  updateRule(sim);
}

describe('rule: leaders, halls, palisades, kingdoms and captives', () => {
  it('none of it exists in a world where it is switched off', () => {
    const sim = settled();
    sim.s.cfg.society = 0;
    run(sim, 480 * 3);
    const s = sim.s;
    expect(s.events.some((e) => ['leader', 'succession', 'hall', 'house', 'wallbegun', 'walled', 'submit', 'captive'].includes(e.type))).toBe(false);
    expect(s.settlements.every((v) => v.leader < 0 && v.lord < 0 && v.hall < 0 && v.wall === 0)).toBe(true);
    expect(s.structures.every((st) => st.kind === 0)).toBe(true);
    expect(s.world.wall.every((v) => v === 0)).toBe(true);
    expect(s.agents.every((a) => a.master < 0)).toBe(true);
  }, 60000);

  it('the adult a settlement thinks best of leads it, and a grown child living there follows them', () => {
    const sim = settled();
    const s = sim.s;
    const X = living(sim)[0];
    const adults = adultsOf(sim, X);
    expect(adults.length).toBeGreaterThan(3);
    const [first, child] = adults;
    const before = s.events.length;
    lead(sim, X, first);
    expect(X.leader).toBe(first.id);
    expect(X.line).toBe(1);
    expect(sim.leaders.has(first.id)).toBe(true);
    expect(titleOf(sim, X)).toBe('chief');
    expect(s.events.slice(before).some((e) => e.type === 'leader' && e.a === first.id && e.b === X.id)).toBe(true);
    expect(sim.inspect(first.id)!.leads!.place).toBe(X.name);

    // The leader is carried off. One of the adults there is their child: that one leads next, and the line is counted.
    s.people.get(first.id)!.children.push(child.id);
    first.master = adults[2].id;
    updateRule(sim);
    expect(X.leader).toBe(child.id);
    expect(X.line).toBe(2);
    const ev = s.events.slice(before).find((e) => e.type === 'succession');
    expect(ev).toBeDefined();
    expect(ev!.a).toBe(child.id);
    expect(ev!.bn).toBe(first.name);
    expect(ev!.n).toBe(2);

    // They are carried off in turn. A grown child of theirs follows if there is one; if not, the people choose again at
    // once or are left without a leader. Whichever it is, it is recorded against their name.
    child.master = adults[2].id;
    updateRule(sim);
    expect(X.leader).not.toBe(child.id);
    expect(s.events.slice(before).some((e) => (e.type === 'leader' || e.type === 'leaderless' || e.type === 'succession') && e.b === X.id && e.bn === child.name)).toBe(true);
  });

  it('a leader has a hall raised: it takes real wood, then stores what is put there', () => {
    const sim = settled();
    const s = sim.s;
    const X = living(sim)[0];
    const [boss, carrier] = adultsOf(sim, X);
    lead(sim, X, boss);
    s.cfg.hallMinPop = 1;
    s.cfg.wallMinPop = 1e9;
    const before = s.events.length;
    yearlyRule(sim);
    expect(X.hall).toBeGreaterThanOrEqual(0);
    const hall = sim.structById.get(X.hall)!;
    expect(hall.kind).toBe(2);
    expect(hall.need).toBe(s.cfg.hallWood);
    expect(hall.settlement).toBe(X.id);
    expect(hallOf(sim, X)).toBeUndefined(); // not until it is built

    carrier.invWood = s.cfg.hallWood - 5;
    deliverWood(sim, carrier, hall);
    expect(carrier.invWood).toBe(0);
    expect(hall.need).toBeCloseTo(5);
    expect(hallOf(sim, X)).toBeUndefined();
    carrier.invWood = 9;
    deliverWood(sim, carrier, hall);
    expect(carrier.invWood).toBeCloseTo(4); // only what was still needed is taken
    expect(hall.need).toBe(0);
    expect(hallOf(sim, X)).toBe(hall);
    expect(storeCap(sim, hall)).toBe(s.cfg.hallStore);
    const ev = s.events.slice(before);
    expect(ev.some((e) => e.type === 'hall' && e.b === X.id && e.an === boss.name)).toBe(true);
    expect(ev.some((e) => e.type === 'first' && e.s === 'hall')).toBe(true);
    // The hall is nobody's home and stands while the settlement does.
    run(sim, 480 * 2);
    if (X.ended < 0) expect(sim.structById.has(hall.id)).toBe(true);
  }, 60000);

  it('a threatened settlement is ringed stake by stake; nothing is sealed in, and the gates are shut to an enemy', () => {
    const sim = settled();
    const s = sim.s;
    const world = s.world;
    const { w, h, wall, enc, biome, landId } = world;
    s.cfg.wallMinPop = 1;
    s.cfg.hallMinPop = 1e9;
    // The first settlement, largest first, whose ground allows a palisade.
    let X: Settlement | undefined, Y: Settlement | undefined;
    for (const cand of living(sim)) {
      const other = living(sim).find((v) => v !== cand)!;
      lead(sim, cand, adultsOf(sim, cand)[0]);
      provoke(sim, cand.id, other.id, s.cfg.wallFear + 0.05, cand.x, cand.y);
      yearlyRule(sim);
      if (cand.wall === 1) { X = cand; Y = other; break; }
    }
    expect(X).toBeDefined();
    const tag = X!.id + 1;
    const stakes: number[] = [];
    for (let j = 0; j < wall.length; j++) if (isPlanned(wall[j]) && -wall[j] - 1 === X!.id) stakes.push(j);
    expect(stakes.length).toBe(X!.wallLeft);
    expect(stakes.length).toBeGreaterThan(8);
    expect(wall.some((v) => isGate(v))).toBe(true);
    expect(s.events.some((e) => e.type === 'wallbegun' && e.b === X!.id && e.n === stakes.length)).toBe(true);

    // Ground people can walk to, by the pathfinder's own rules: before any stake stands, and after the last one does.
    const land = landId[X!.y * w + X!.x];
    const reach = () => {
      const seen = new Uint8Array(w * h);
      const ok = (j: number) => MOVE_COST[biome[j]] > 0 && wall[j] <= 0 && landId[j] === land;
      const q: number[] = [];
      // Start far from the settlement, on its own land.
      for (let j = 0; j < w * h && q.length === 0; j++) if (ok(j) && enc[j] === 0 && Math.max(Math.abs((j % w) - X!.x), Math.abs(((j / w) | 0) - X!.y)) > 30) { seen[j] = 1; q.push(j); }
      for (let k = 0; k < q.length; k++) {
        const i = q[k], x = i % w, y = (i / w) | 0;
        for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) if (j >= 0 && !seen[j] && ok(j)) { seen[j] = 1; q.push(j); }
      }
      return seen;
    };
    const open = reach();

    const builder = adultsOf(sim, X!)[1];
    builder.invWood = 0;
    raiseWall(sim, builder, stakes[0]);
    expect(wall[stakes[0]]).toBeLessThan(0); // no wood, no stake
    for (const j of stakes) { builder.invWood = s.cfg.wallWood; raiseWall(sim, builder, j); expect(wall[j]).toBe(tag); expect(builder.invWood).toBe(0); }
    expect(X!.wall).toBe(2);
    expect(X!.wallLeft).toBe(0);
    expect(s.events.some((e) => e.type === 'walled' && e.b === X!.id && e.n === stakes.length)).toBe(true);
    for (const st of s.structures) if (st.settlement === X!.id) expect(enc[st.y * w + st.x]).toBe(tag);

    const closed = reach();
    let sealed = 0;
    for (let j = 0; j < w * h; j++) if (open[j] && wall[j] <= 0 && !closed[j]) sealed++;
    expect(sealed).toBe(0);

    // A resident walks out through a gate. Nobody walks through a stake.
    const hut = s.structures.find((st) => st.settlement === X!.id && st.kind !== 2)!;
    let far = -1;
    for (let j = 0; j < w * h && far < 0; j++) if (closed[j] && enc[j] === 0 && Math.max(Math.abs((j % w) - hut.x), Math.abs(((j / w) | 0) - hut.y)) > 25) far = j;
    const resident = adultsOf(sim, X!)[0];
    const out = sim.path(resident, hut.y * w + hut.x, far, 20000);
    expect(out[0]).toBe(far);
    expect(out.every((j) => wall[j] <= 0)).toBe(true);
    expect(out.some((j) => isGate(wall[j]))).toBe(true);

    // At war, the gates are shut to the other side and open to their own.
    provoke(sim, X!.id, Y!.id, s.cfg.warThreshold, X!.x, X!.y);
    expect(atWar(sim, X!.id, Y!.id)).toBe(true);
    const enemy = adultsOf(sim, Y!)[0];
    const inn = sim.path(enemy, far, hut.y * w + hut.x, 20000);
    expect(inn.every((j) => enc[j] !== tag)).toBe(true);
    const home = sim.path(resident, far, hut.y * w + hut.x, 20000);
    expect(home[0]).toBe(hut.y * w + hut.x);
  }, 60000);

  it('in a war a beaten enemy can be taken alive: held, counted as a loss, and let go when their years are served', () => {
    const sim = settled();
    const s = sim.s;
    const [X, Y] = living(sim);
    const captor = adultsOf(sim, X)[0], victim = adultsOf(sim, Y)[0];
    victim.health = 0.2;
    expect(canCapture(sim, captor, victim, false)).toBe(false); // only an enemy in a war
    provoke(sim, X.id, Y.id, s.cfg.warThreshold, X.x, X.y);
    s.cfg.captureChance = 1;
    expect(canCapture(sim, captor, victim, true)).toBe(true);
    victim.health = 0.9;
    expect(canCapture(sim, captor, victim, true)).toBe(false); // not while they can still stand
    const before = s.events.length;
    const suitor = s.agents.find((q) => eligible(s.cfg, victim, q, s.tick));
    capture(sim, captor, victim);
    if (suitor) expect(eligible(s.cfg, victim, suitor, s.tick)).toBe(false); // no one pairs with a captive
    expect(victim.master).toBe(captor.id);
    expect(victim.home).toBe(captor.home);
    expect(victim.from).toBe(Y.id);
    expect(sim.structById.get(captor.home)!.owners.includes(victim.id)).toBe(false);
    const f = feudOf(sim, X.id, Y.id)!;
    expect(f.da + f.db).toBe(1);
    expect(rootOf(sim, f.a) === Y.id ? f.da : f.db).toBe(1);
    expect(s.c.captured).toBe(1);
    expect(s.events.slice(before).some((e) => e.type === 'captive' && e.a === captor.id && e.b === victim.id && e.s === Y.name)).toBe(true);
    const seen = sim.inspect(victim.id)!;
    expect(seen.captive!.master!.id).toBe(captor.id);
    expect(seen.captive!.from).toBe(Y.name);
    expect(sim.inspect(captor.id)!.captives.map((p) => p.id)).toEqual([victim.id]);
    expect(canCapture(sim, victim, captor, true)).toBe(false); // a captive takes no captives

    // Their years are served.
    victim.x = sim.structById.get(captor.home)!.x; victim.y = sim.structById.get(captor.home)!.y;
    dailyCaptive(sim, victim);
    expect(victim.master).toBe(captor.id);
    victim.held = s.tick - s.cfg.captiveYears * 480 - 1;
    dailyCaptive(sim, victim);
    expect(victim.master).toBe(-1);
    expect(s.events.slice(before).some((e) => e.type === 'freed' && e.a === victim.id && e.s === 'served' && e.bn === captor.name)).toBe(true);
    free(sim, victim, 'served'); // already free: nothing more is recorded
    expect(s.events.slice(before).filter((e) => e.type === 'freed').length).toBe(1);
  });

  it('a settlement that loses far more than its enemy answers to the enemy\'s leader, owes food, and is free when the lord has no leader', () => {
    const sim = settled();
    const s = sim.s;
    const [X, Y] = living(sim);
    const king = adultsOf(sim, X)[0];
    lead(sim, X, king);
    s.cfg.hallMinPop = 1e9; s.cfg.wallMinPop = 1e9;
    provoke(sim, X.id, Y.id, s.cfg.warThreshold, X.x, X.y);
    const f = feudOf(sim, X.id, Y.id)!;
    const lose = (n: number) => { if (rootOf(sim, f.a) === Y.id) f.da = n; else f.db = n; };
    lose(s.cfg.submitDead - 1);
    checkSubmit(sim, f);
    expect(Y.lord).toBe(-1); // not yet
    lose(s.cfg.submitDead);
    const before = s.events.length;
    checkSubmit(sim, f);
    expect(Y.lord).toBe(X.id);
    expect(rootOf(sim, Y.id)).toBe(X.id);
    expect(atWar(sim, X.id, Y.id)).toBe(false);
    expect(['king', 'queen']).toContain(titleOf(sim, X));
    expect(s.events.slice(before).some((e) => e.type === 'submit' && e.b === Y.id && e.a === king.id && e.bn === X.name)).toBe(true);
    expect(sim.inspect(king.id)!.leads!.subjects).toEqual([Y.name]);
    // Nothing more passes between them as enemies while one answers to the other.
    provoke(sim, X.id, Y.id, 5, X.x, X.y);
    expect(atWar(sim, X.id, Y.id)).toBe(false);

    // The year turns: food falls due by head, and what is carried lands in the lord's store and is resented.
    yearlyRule(sim);
    expect(Y.lord).toBe(X.id);
    expect(Y.due).toBeCloseTo(s.cfg.tributeHead * Y.pop);
    const dest = tributeDest(sim, Y)!;
    expect(dest.id).toBe(king.home);
    const payer = adultsOf(sim, Y)[0];
    payer.invFood = 6;
    const had = dest.food, owed = Y.due, grudge = f.h;
    payTribute(sim, payer, Y, dest, 100);
    expect(payer.invFood).toBe(1); // they keep one meal for the road
    expect(dest.food).toBeCloseTo(had + 5);
    expect(Y.due).toBeCloseTo(owed - 5);
    expect(Y.paid).toBeCloseTo(5);
    expect(s.c.tribute).toBeCloseTo(5);
    expect(f.h).toBeGreaterThan(grudge);

    // The lord's settlement is left without a leader at the turn of the year: its subjects answer to no one.
    X.leader = -1; X.leaderName = '';
    const b2 = s.events.length;
    yearlyRule(sim);
    expect(Y.lord).toBe(-1);
    expect(s.events.slice(b2).some((e) => e.type === 'free' && e.b === Y.id && e.bn === X.name)).toBe(true);
  });

  it('a world saved before any of this existed loads, and plays on', () => {
    const sim = settled();
    const old = structuredClone(sim.s) as unknown as Record<string, any>;
    delete old.world.wall; delete old.world.enc;
    delete old.c.captured; delete old.c.tribute;
    for (const a of old.agents) { delete a.master; delete a.held; delete a.from; delete a.fleeAt; a.scores.length = 24; }
    for (const st of old.structures) delete st.need;
    for (const v of old.settlements) for (const k of ['leader', 'leaderName', 'line', 'lord', 'hall', 'wall', 'wallLeft', 'due', 'paid']) delete v[k];
    const again = new Simulation(old as never);
    expect(again.s.world.wall.length).toBe(128 * 128);
    expect(again.s.agents.every((a) => a.master === -1)).toBe(true);
    expect(again.s.settlements.every((v) => v.leader === -1 && v.lord === -1 && v.wall === 0)).toBe(true);
    run(again, 480 * 2);
    expect(again.s.agents.length).toBeGreaterThan(0);
  }, 60000);

  it('left alone, people arrive at leaders by themselves, and the same seed gives the same history', () => {
    const a = Simulation.create({ width: 96, height: 96, seed: 5 });
    const b = Simulation.create({ width: 96, height: 96, seed: 5 });
    run(a, 480 * 25);
    run(b, 480 * 25);
    expect(a.hash()).toBe(b.hash());
    const led = a.s.events.filter((e) => e.type === 'leader');
    expect(led.length).toBeGreaterThan(0);
    // Whoever leads now is a living adult of that settlement.
    for (const v of a.s.settlements) {
      if (v.ended >= 0 || v.leader < 0) continue;
      const who = a.byId.get(v.leader)!;
      expect(who.alive).toBe(true);
      expect(isAdult(a.s.cfg, who, a.s.tick)).toBe(true);
    }
  }, 120000);
});
