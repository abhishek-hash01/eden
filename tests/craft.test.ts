import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/sim/sim';
import type { Agent } from '../src/sim/core/state';
import { isAdult } from '../src/sim/agents/relations';
import {
  M_COUNT, U_COUNT, baseMaterial, carryCap, codeOf, craft, evaluate, howOf, knowsRecipe, learnRecipe, mealOf, nameOf, parse, recomputeBonus, teachRecipe, usesOf, wantToMake, wear,
} from '../src/sim/systems/craft';
import { storeCap } from '../src/sim/systems/structures';

// Indices of the uses and properties, spelled out: const enums do not cross into the test runner.
const CUT = 0, HUNT = 1, STRIKE = 2, DIG = 3, CARRY = 4, STORE = 5, WARM = 6, COOK = 7;
const HARD = 0, TOUGH = 1, EDGE = 4, LEN = 5;

const run = (sim: Simulation, ticks: number) => { for (let i = 0; i < ticks; i++) sim.step(); };
const RAW = Array.from({ length: M_COUNT }, (_, m) => baseMaterial(m));
const props = (code: string) => evaluate(parse(code), RAW);
const uses = (code: string) => { const p = props(code); return p ? usesOf(p) : null; };

// One world where people have had thirty years to try things; each test works on its own copy.
let grown: Simulation | undefined;
const world = () => {
  if (!grown) { grown = Simulation.create({ width: 128, height: 128, seed: 1 }); run(grown, 480 * 30); }
  return new Simulation(structuredClone(grown.s));
};
const adults = (sim: Simulation) => sim.s.agents.filter((a) => isAdult(sim.s.cfg, a, sim.s.tick));
const bare = (a: Agent) => { a.items = []; recomputeBonus(a); };

describe('the physics of making things', () => {
  it('working stone with stone gives an edge; cord and wet clay cannot be sharpened', () => {
    expect(props('s')![EDGE]).toBeLessThan(0.1);
    expect(props('S(s,s)')![EDGE]).toBeGreaterThan(0.5);
    expect(uses('S(s,s)')![CUT]).toBeGreaterThan(uses('s')![CUT] * 3);
    expect(props('S(f,s)')).toBeNull();
    expect(props('S(c,s)')).toBeNull();
    // Wood is too soft to work stone.
    expect(props('S(s,w)')).toBeNull();
  });

  it('a head needs a long stiff shaft, and a lashing makes the join; the result reaches further', () => {
    expect(props('B(w,w)')).toBeNull(); // two poles are not a tool
    expect(props('B(s,f)')).toBeNull(); // cord is not a shaft
    expect(props('B(s,w,s)')).toBeNull(); // a stone is not a lashing
    const blade = uses('S(s,s)')!, wedged = uses('B(S(s,s),w)')!, lashed = uses('B(S(s,s),w,W(f))')!;
    expect(props('B(S(s,s),w,W(f))')![LEN]).toBeGreaterThan(props('B(S(s,s),w)')![LEN]);
    expect(wedged[HUNT]).toBeGreaterThan(blade[HUNT]);
    expect(lashed[HUNT]).toBeGreaterThan(wedged[HUNT]);
    expect(lashed[CUT]).toBeGreaterThan(blade[CUT]);
    // Sinew holds better than twisted grass.
    expect(uses('B(S(s,s),w,n)')![STRIKE]).toBeGreaterThan(uses('B(S(s,s),w,f)')![STRIKE]);
  });

  it('weaving makes cover out of loose strands, once; a bag is as good as the sheet it is made from', () => {
    expect(uses('W(f)')![WARM]).toBeGreaterThan(uses('f')![WARM]);
    expect(props('W(W(f))')).toBeNull();
    expect(props('W(s)')).toBeNull();
    expect(uses('M(W(f))')![CARRY]).toBeGreaterThan(uses('M(f)')![CARRY]);
    expect(uses('M(h)')![CARRY]).toBeGreaterThan(uses('M(W(f))')![CARRY]);
    expect(props('M(s)')).toBeNull();
    expect(props('M(M(c))')).toBeNull();
  });

  it('clay only holds food and stands the fire once it has been baked hot enough', () => {
    expect(uses('M(c)')![COOK]).toBeLessThan(0.2);
    expect(uses('H(M(c),w)')![COOK]).toBeGreaterThan(0.4);
    expect(uses('H(M(c),w)')![STORE]).toBeGreaterThan(uses('M(c)')![STORE] * 3);
    expect(props('H(M(c),f)')).toBeNull(); // a grass fire is not hot enough
    expect(props('H(M(c),s)')).toBeNull(); // stone does not burn
    expect(props('H(s,w)')).toBeNull(); // heating a stone does nothing useful
  });

  it('ore gives metal only in a fire hotter than open wood: inside a fired vessel, or over charcoal', () => {
    expect(props('H(o,w)')).toBeNull();
    expect(props('H(o,w,M(c))')).toBeNull(); // unfired clay is no kiln
    const inKiln = props('H(o,w,H(M(c),w))'), overCharcoal = props('H(o,H(w,w))');
    expect(inKiln).not.toBeNull();
    expect(overCharcoal).not.toBeNull();
    expect(inKiln![TOUGH]).toBeGreaterThan(RAW[7][TOUGH] * 2);
    expect(inKiln![HARD]).toBeGreaterThan(RAW[7][HARD]);
    // Metal takes an edge, and a metal head on a shaft outlasts a stone one.
    expect(props('S(H(o,w,H(M(c),w)),s)')![EDGE]).toBeGreaterThan(0.4);
    expect(props('B(S(H(o,w,H(M(c),w)),s),w,W(f))')![TOUGH]).toBeGreaterThan(props('B(S(s,s),w,W(f))')![TOUGH]);
  });

  it('a wooden point is hardened by fire, plain wood is only charred', () => {
    expect(uses('H(S(w,s),w)')![HUNT]).toBeGreaterThan(uses('S(w,s)')![HUNT]);
    expect(uses('H(S(w,w),w)')![DIG]).toBeGreaterThan(uses('S(w,w)')![DIG]);
    expect(Math.max(...uses('H(w,w)')!)).toBeLessThan(0.1);
    expect(props('H(H(w,w),w)')).toBeNull();
  });

  it('names and descriptions are built from the tree and what the thing is best at', () => {
    const name = (code: string) => { const n = parse(code), p = evaluate(n, RAW)!; return nameOf(n, p, usesOf(p)); };
    expect(name('S(s,s)')).toBe('blade of stone');
    expect(name('H(M(c),w)')).toBe('cooking pot of fired clay');
    expect(name('W(h)')).toBe('cloak of woven hide');
    // What a thing was worked with or burned over is no part of it.
    expect(name('H(S(w,o),f)')).toBe('spear of fire-hardened wood');
    expect(name('H(o,w,H(M(c),w))')).toContain('metal');
    expect(howOf(parse('B(S(s,s),w,W(f))'))).toBe('(stone worked with stone) bound to wood with (woven plant fibre)');
  });
});

describe('invention in a living world', () => {
  it('never happens in a world where it is switched off', () => {
    const sim = Simulation.create({ width: 128, height: 128, seed: 1, invention: 0 });
    run(sim, 480 * 8);
    expect(sim.s.recipes.length).toBe(0);
    expect(sim.s.agents.every((a) => a.items.length === 0 && a.rec.length === 0 && a.bonus.every((v) => v === 0))).toBe(true);
    expect(sim.s.events.some((e) => e.type === 'invention')).toBe(false);
    expect(sim.s.history.every((h) => h.attempts === 0)).toBe(true);
  }, 60000);

  it('people work things out with no list to draw on, and the books balance', () => {
    const sim = world();
    const s = sim.s;
    expect(s.recipes.length).toBeGreaterThan(3);
    expect(s.events.filter((e) => e.type === 'invention').length).toBeGreaterThan(3);
    // Every way of making things is counted exactly as often as it is held in a living head.
    for (const r of s.recipes) expect(r.knowers).toBe(s.agents.filter((a) => a.rec.includes(r.id)).length);
    for (const r of s.recipes) {
      // What is recorded is a tree of operations on raw materials and nothing else; its description is read off that tree.
      const n = parse(r.code);
      expect(codeOf(n)).toBe(r.code);
      expect(r.code).toMatch(/^[SBWMHwsfcbhno(),]+$/);
      expect(r.how).toBe(howOf(n));
      expect(r.val).toBeGreaterThan(0);
    }
    for (const a of s.agents) {
      expect(a.rec.length).toBeLessThanOrEqual(s.cfg.recipeCap);
      expect(a.items.length).toBeLessThanOrEqual(s.cfg.itemCap);
      for (let k = 0; k < U_COUNT; k++) expect(a.bonus[k]).toBeCloseTo(Math.max(0, ...a.items.map((it) => it.u[k])), 9);
      for (const it of a.items) { expect(s.recipes[it.r]).toBeDefined(); expect(it.w).toBeGreaterThan(0); }
    }
    // Far more is tried than is kept.
    const tried = s.history.reduce((n, h) => n + h.attempts, 0), kept = s.history.reduce((n, h) => n + h.inventions, 0);
    expect(tried).toBeGreaterThan(kept * 3);
  }, 120000);

  it('a copy of the world, with its caches rebuilt, goes on exactly as the original does', () => {
    const a = world(), b = world();
    run(a, 480);
    run(b, 480);
    expect(a.hash()).toBe(b.hash());
    expect(a.s.recipes.length).toBe(b.s.recipes.length);
  }, 60000);

  it('a way of making something is lost when the last person who knows it dies', () => {
    const sim = world();
    const s = sim.s;
    const rec = s.recipes.filter((r) => r.knowers > 0).sort((x, y) => y.made - x.made)[0];
    expect(rec.made).toBeGreaterThanOrEqual(s.cfg.craftNotable);
    const before = s.events.length;
    for (const a of s.agents.slice()) if (a.rec.includes(rec.id)) sim.kill(a, 'smitten');
    expect(rec.knowers).toBe(0);
    const lost = s.events.slice(before).filter((e) => e.type === 'lostcraft' && e.s === rec.name);
    expect(lost.length).toBe(1);
    expect(lost[0].n).toBe(rec.made);
    expect(s.agents.some((a) => a.rec.includes(rec.id))).toBe(false);
  }, 60000);

  it('is passed on by showing, but not to a child too young to learn', () => {
    const sim = world();
    const s = sim.s;
    const teacher = adults(sim).find((a) => a.rec.length > 0)!;
    const pupil = adults(sim).find((a) => a !== teacher)!;
    for (const id of pupil.rec.slice()) { s.recipes[id].knowers--; }
    pupil.rec = [];
    const only = teacher.rec[0];
    for (const id of teacher.rec.slice(1)) s.recipes[id].knowers--;
    teacher.rec = [only];
    const n0 = s.recipes[only].knowers;
    teachRecipe(sim, teacher, pupil, 1);
    expect(knowsRecipe(pupil, only)).toBe(true);
    expect(s.recipes[only].knowers).toBe(n0 + 1);
    expect(pupil.mem.some((m) => m.k === 'shown' && m.id === teacher.id)).toBe(true);
    const infant = s.agents.find((a) => s.tick - a.born < s.cfg.learnAge * 480);
    if (infant) { teachRecipe(sim, teacher, infant, 1); expect(knowsRecipe(infant, only)).toBe(false); }
    teachRecipe(sim, teacher, pupil, 0);
    expect(s.recipes[only].knowers).toBe(n0 + 1);
  }, 60000);

  it('made things change what their owner can do, wear out with use, and are made again from memory', () => {
    const sim = world();
    const s = sim.s;
    const cfg = s.cfg;
    const a = adults(sim)[0];
    bare(a);
    const carry0 = carryCap(cfg, a), meal0 = mealOf(cfg, a);
    expect(meal0).toBe(cfg.mealValue);
    a.items.push({ r: 0, u: [0, 0, 0, 0, 0.5, 0, 0, 0.5], w: 2 });
    recomputeBonus(a);
    expect(carryCap(cfg, a)).toBeCloseTo(carry0 * (1 + cfg.useCarry * 0.5), 9);
    expect(mealOf(cfg, a)).toBeCloseTo(cfg.mealValue * (1 + cfg.useCook * 0.5), 9);
    // Use wears a thing; when it is worn through it is gone, and so is what it gave.
    expect(wear(sim, a, CARRY)).toBe(false);
    expect(a.items.length).toBe(1);
    expect(wear(sim, a, CARRY)).toBe(true);
    expect(a.items.length).toBe(0);
    expect(a.bonus[CARRY]).toBe(0);
    expect(a.mem.some((m) => m.k === 'broke')).toBe(true);
    expect(wear(sim, a, CARRY)).toBe(false); // nothing left to wear

    // A household with a jar keeps more.
    const owner = adults(sim).find((p) => p.home >= 0 && sim.structById.get(p.home)!.owners.includes(p.id))!;
    const hut = sim.structById.get(owner.home)!;
    for (const id of hut.owners) { const o = sim.byId.get(id); if (o) bare(o); }
    const bareCap = storeCap(sim, hut); // including any world-wide storage improvement
    owner.items.push({ r: 0, u: [0, 0, 0, 0, 0, 0.5, 0, 0], w: 50 });
    recomputeBonus(owner);
    expect(storeCap(sim, hut)).toBeCloseTo(bareCap * (1 + cfg.useStore * 0.5), 9);

    // Someone who knows how, standing where the materials are, makes it again; the wood it takes is really gone.
    const maker = adults(sim).find((p) => { bare(p); return wantToMake(sim, p) >= 0; });
    expect(maker).toBeDefined();
    const id = wantToMake(sim, maker!);
    const made0 = s.recipes[id].made;
    expect(craft(sim, maker!, id)).toBe(true);
    expect(maker!.items.some((it) => it.r === id)).toBe(true);
    expect(s.recipes[id].made).toBe(made0 + 1);
    expect(Math.max(...maker!.bonus)).toBeGreaterThan(0);
    // Having it, they do not want another.
    expect(wantToMake(sim, maker!)).not.toBe(id);
    // A way they were never shown cannot be made.
    const stranger = adults(sim).find((p) => !knowsRecipe(p, id));
    if (stranger) expect(craft(sim, stranger, id)).toBe(false);
  }, 60000);

  it('a full head lets go of the way most outdone from the same materials, not of the only way to do something', () => {
    const sim = world();
    const s = sim.s;
    const a = adults(sim)[0];
    for (const id of a.rec) s.recipes[id].knowers--;
    a.rec = [];
    // Two invented ways of doing each of two jobs, registered by hand so the test controls their worth.
    const add = (code: string, use: number, val: number) => {
      const id = s.recipes.length;
      const u = new Array(U_COUNT).fill(0); u[use] = val;
      s.recipes.push({ id, code, name: code, how: code, t: s.tick, by: a.id, byName: a.name, knowers: 0, made: 0, use, val, u });
      sim.recipeByCode.set(code, id);
      sim.recipeTree.set(id, parse(code));
      return id;
    };
    s.cfg.recipeCap = 3;
    const weakCut = add('S(s,S(s,s))', CUT, 0.3), strongCut = add('S(S(s,s),s)', CUT, 0.5), warm = add('W(f)', WARM, 0.2), hideWarm = add('W(h)', WARM, 0.6);
    learnRecipe(sim, a, weakCut); learnRecipe(sim, a, warm); learnRecipe(sim, a, strongCut);
    expect(a.rec.length).toBe(3);
    // The hide cloak is better than the grass one, but takes hide: the grass one is still the only way where there is none.
    learnRecipe(sim, a, hideWarm);
    expect(a.rec.length).toBe(3);
    expect(knowsRecipe(a, weakCut)).toBe(false);
    expect(knowsRecipe(a, strongCut)).toBe(true);
    expect(knowsRecipe(a, warm)).toBe(true);
    expect(knowsRecipe(a, hideWarm)).toBe(true);
    expect(s.recipes[weakCut].knowers).toBe(0);
  }, 60000);
});
