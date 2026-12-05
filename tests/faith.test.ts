import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/sim/sim';
import type { Agent } from '../src/sim/core/state';
import { ageYears, isAdult } from '../src/sim/agents/relations';
import { CREED_NAMES, CREED_RULES, callProphet, decree, findListener, giveAlms, preach, shareCreed } from '../src/sim/systems/belief';

// Commandment numbers, spelled out: const enums do not cross into the test runner.
const SHARE = 1, PEACE = 2, TELL = 4;
const PREACH = 23;

const run = (sim: Simulation, ticks: number) => { for (let i = 0; i < ticks; i++) sim.step(); };

// One world thirty years old, in which no god has ever acted; each test works on its own copy.
let grown: Simulation | undefined;
const world = () => {
  if (!grown) { grown = Simulation.create({ width: 128, height: 128, seed: 1 }); run(grown, 480 * 30); }
  return new Simulation(structuredClone(grown.s));
};
const adults = (sim: Simulation) => sim.s.agents.filter((a) => isAdult(sim.s.cfg, a, sim.s.tick));
/** Put b beside a, so that the two can hear each other. */
const beside = (sim: Simulation, a: Agent, b: Agent) => { b.x = a.x; b.y = a.y; sim.rebuildGrid(); };

describe('prophets', () => {
  it('nobody believes, preaches or holds a commandment in a world the god has left alone', () => {
    const sim = world();
    expect(sim.s.agents.every((a) => a.faith === 0 && a.creed === 0 && a.prophet < 0)).toBe(true);
    expect(sim.s.history.every((h) => h.sermons === 0 && h.prophets === 0)).toBe(true);
    expect(sim.s.events.some((e) => e.type === 'prophet' || e.type === 'decree')).toBe(false);
  }, 60000); // the first test grows the shared world

  it('the person spoken to believes completely and for life; a small child cannot be called', () => {
    const sim = world();
    const [a] = adults(sim);
    sim.applyCommand({ type: 'prophet', id: a.id });
    expect(a.prophet).toBe(sim.s.tick);
    expect(a.faith).toBe(1);
    expect(sim.s.events.filter((e) => e.type === 'prophet' && e.a === a.id).length).toBe(1);
    expect(a.mem.some((m) => m.k === 'called')).toBe(true);
    // Years of unanswered silence do not shake someone who heard the voice.
    run(sim, 480 * 3);
    if (a.alive) expect(a.faith).toBeGreaterThanOrEqual(sim.s.cfg.prophetFaith);

    const child = sim.s.agents.find((c) => ageYears(sim.s.cfg, c, sim.s.tick) < sim.s.cfg.learnAge);
    if (child) { expect(callProphet(sim, child)).toBe(false); expect(child.prophet).toBe(-1); }
  });

  it('only a few can hear the god at once, and another can be called when one dies', () => {
    const sim = world();
    const all = adults(sim);
    const max = sim.s.cfg.prophetMax;
    for (let i = 0; i < max; i++) expect(callProphet(sim, all[i])).toBe(true);
    expect(callProphet(sim, all[max])).toBe(false);
    expect(all[max].prophet).toBe(-1);
    sim.kill(all[0], 'other');
    const dead = sim.s.events.filter((e) => e.type === 'prophetdead');
    expect(dead.length).toBe(1);
    expect(dead[0].a).toBe(all[0].id);
    expect(callProphet(sim, all[max])).toBe(true);
  });

  it('a prophet left alone goes and preaches, and listeners come to believe', () => {
    const sim = world();
    const all = adults(sim);
    for (let i = 0; i < 3; i++) callProphet(sim, all[Math.floor((i * all.length) / 3)]);
    let preaching = 0;
    for (let t = 0; t < 480 * 3; t++) { sim.step(); if (sim.s.agents.some((a) => a.act === PREACH)) preaching++; }
    const years = sim.s.history.slice(-3);
    const sermons = years.reduce((n, h) => n + h.sermons, 0), won = years.reduce((n, h) => n + h.converted, 0);
    expect(preaching).toBeGreaterThan(0);
    expect(sermons).toBeGreaterThan(10);
    expect(won).toBeGreaterThan(0);
    // The yearly record counts the people who really believe.
    const last = years[years.length - 1];
    expect(last.believers).toBeGreaterThan(3);
    expect(sim.s.agents.some((a) => a.prophet < 0 && a.mem.some((m) => m.k === 'converted'))).toBe(true);
  });

  it('one sermon moves the people within hearing toward the preacher, and no one else', () => {
    const sim = world();
    const [p, near, far] = adults(sim);
    callProphet(sim, p);
    near.faith = 0; far.faith = 0;
    beside(sim, p, near);
    far.x = Math.min(sim.s.world.w - 1, p.x + 20); far.y = p.y;
    sim.rebuildGrid();
    const before = sim.s.c.sermons;
    preach(sim, p, near);
    expect(sim.s.c.sermons).toBe(before + 1);
    expect(near.faith).toBeGreaterThan(0.1);
    expect(near.faith).toBeLessThan(1);
    expect(far.faith).toBe(0);
    expect(findListener(sim, p, 6)).toBeDefined();
  });
});

describe('commandments', () => {
  it('every commandment has a name and a rule to show the player', () => {
    expect(CREED_NAMES.length).toBe(CREED_RULES.length);
    expect(CREED_RULES.every((r) => r.length > 10)).toBe(true);
  });

  it('only prophets hear a commandment from the god; a new prophet is given the one in force', () => {
    const sim = world();
    const [p, q, other] = adults(sim);
    callProphet(sim, p);
    other.faith = 0.9; // a believer, but no one has told them anything
    sim.applyCommand({ type: 'decree', creed: PEACE });
    expect(sim.s.god.decree).toBe(PEACE);
    expect(p.creed).toBe(PEACE);
    expect(other.creed).toBe(0);
    expect(sim.s.agents.filter((a) => a.creed !== 0).length).toBe(1);
    expect(sim.s.events.filter((e) => e.type === 'decree').length).toBe(1);
    callProphet(sim, q);
    expect(q.creed).toBe(PEACE);
    // Giving the same commandment again is not news.
    decree(sim, PEACE);
    expect(sim.s.events.filter((e) => e.type === 'decree').length).toBe(1);
  });

  it('a commandment passes in talk only to someone who believes enough to take it', () => {
    const sim = world();
    const [p, doubter, believer] = adults(sim);
    callProphet(sim, p);
    decree(sim, SHARE);
    sim.s.cfg.creedTalk = 1; // certain to pass if it can
    doubter.faith = 0; believer.faith = 0.8;
    for (let i = 0; i < 20; i++) { shareCreed(sim, p, doubter); shareCreed(sim, p, believer); }
    expect(doubter.creed).toBe(0);
    expect(believer.creed).toBe(SHARE);
  });

  it('belief gone, the commandment goes with it', () => {
    const sim = world();
    const [a] = adults(sim);
    a.faith = 0.01; a.creed = SHARE;
    run(sim, sim.s.cfg.ticksPerDay * 2);
    if (a.alive) expect(a.creed).toBe(0);
  });

  it('"Feed the hungry": a follower gives food to a hungry person, and none is made or lost', () => {
    const sim = world();
    const [giver, hungry] = adults(sim);
    giver.faith = 1; giver.creed = SHARE; giver.invFood = 4;
    hungry.full = 0.2; hungry.invFood = 0;
    giveAlms(sim, giver, hungry);
    expect(hungry.invFood).toBeGreaterThan(0);
    expect(giver.invFood + hungry.invFood).toBeCloseTo(4, 6);
    expect(giver.invFood).toBeGreaterThanOrEqual(1); // they keep something for themselves
    expect(hungry.mem.some((m) => m.k === 'fed')).toBe(true);
    // Someone who does not hold the commandment gives nothing.
    const [, , other, hungry2] = adults(sim);
    other.faith = 1; other.creed = 0; other.invFood = 4;
    hungry2.full = 0.2; hungry2.invFood = 0;
    giveAlms(sim, other, hungry2);
    expect(hungry2.invFood).toBe(0);
  });

  it('"Shed no blood": a follower with a grudge is far less willing to fight than the same person without it', () => {
    const fightScore = (creed: number) => {
      const sim = world();
      const [a, b] = adults(sim);
      a.full = 0.9; a.water = 0.9; a.energy = 0.9; a.health = 1;
      a.genes[6] = 0.1; // bold
      a.faith = 1; a.creed = creed;
      a.grudge = [{ id: b.id, b: 1 }];
      beside(sim, a, b);
      a.nextThink = 0;
      sim.step();
      return a.scores[19];
    };
    const without = fightScore(0), withIt = fightScore(PEACE);
    expect(without).toBeGreaterThan(0);
    expect(withIt).toBeLessThan(without * 0.5);
  });

  it('"Carry the word": followers who are not prophets preach too', () => {
    const sim = world();
    const all = adults(sim);
    callProphet(sim, all[0]);
    decree(sim, TELL);
    for (const a of all.slice(1, 12)) { a.faith = 0.9; a.creed = TELL; }
    let lay = 0;
    for (let t = 0; t < 480 * 2; t++) { sim.step(); if (sim.s.agents.some((a) => a.act === PREACH && a.prophet < 0)) lay++; }
    expect(lay).toBeGreaterThan(0);
  });
});

describe('the god in the saved world', () => {
  it('the name is kept, cleaned and bounded', () => {
    const sim = world();
    sim.applyCommand({ type: 'godname', name: '  <b>Aru</b> the Unseen, who watches over everything  ' });
    expect(sim.s.god.name.length).toBeLessThanOrEqual(24);
    expect(sim.s.god.name.startsWith('bAru')).toBe(true);
    expect(/[<>]/.test(sim.s.god.name)).toBe(false);
  });

  it('a world saved before the god could speak loads with no prophets and no commandment', () => {
    const sim = world();
    const old = structuredClone(sim.s) as unknown as Record<string, unknown> & { agents: Record<string, unknown>[] };
    delete old.god;
    for (const a of old.agents) { delete a.prophet; delete a.creed; delete a.preachAt; (a.scores as number[]).length = 23; }
    const loaded = new Simulation(old as never);
    expect(loaded.s.god).toEqual({ name: '', decree: 0 });
    expect(loaded.s.agents.every((a) => a.prophet === -1 && a.creed === 0)).toBe(true);
    run(loaded, 480);
    expect(loaded.s.agents.length).toBeGreaterThan(0);
  });

  it('the same world given the same words at the same moments is the same world afterwards', () => {
    const play = () => {
      const sim = world();
      const all = adults(sim);
      sim.applyCommand({ type: 'prophet', id: all[0].id });
      sim.applyCommand({ type: 'prophet', id: all[3].id });
      sim.applyCommand({ type: 'decree', creed: SHARE });
      run(sim, 480 * 2);
      return sim.hash();
    };
    expect(play()).toBe(play());
  });

  it('a save taken in the middle carries on exactly as the original does', () => {
    const sim = world();
    const all = adults(sim);
    sim.applyCommand({ type: 'prophet', id: all[0].id });
    sim.applyCommand({ type: 'decree', creed: TELL });
    run(sim, 480);
    const copy = new Simulation(structuredClone(sim.s));
    run(sim, 480);
    run(copy, 480);
    expect(copy.hash()).toBe(sim.hash());
  });
});
