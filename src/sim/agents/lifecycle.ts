import { Act, Agent } from '../core/state';
import { rnd } from '../core/rng';
import type { Simulation } from '../sim';
import { seasonOf, seasonalTemp } from '../systems/vegetation';
import { leaveHome } from '../systems/structures';
import { G, coldResist, inherit, lifespanYears, metabolism } from './genome';
import { ageYears, cheb } from './relations';
import { addMem } from './memory';
import { teach } from './knowledge';
import { endSickness, spread } from '../systems/plague';
import { dailyFaith } from '../systems/belief';
import { dailyWear, teachRecipe } from '../systems/craft';
import { dailyCaptive } from '../systems/society';

/** Per-tick physiology. Returns false if the agent died. */
export function tickNeeds(sim: Simulation, a: Agent, season: number): boolean {
  const s = sim.s;
  const cfg = s.cfg;
  const age = ageYears(cfg, a, s.tick);

  if (age < cfg.infantYears) {
    // Infants are carried and nursed; the cost falls on the carer.
    const c = sim.carerOf(a);
    if (c) {
      a.x = c.x; a.y = c.y;
      c.full = Math.max(0, c.full - cfg.hungerRate * 0.4);
      if (c.full > 0.25) a.full = Math.min(1, a.full + 0.03);
      else a.full = Math.max(0, a.full - cfg.hungerRate * 0.6);
    } else a.full = Math.max(0, a.full - cfg.hungerRate);
    if (a.full <= 0) a.health -= cfg.starveDamage * 1.5;
    else a.health = Math.min(1, a.health + cfg.healRate);
    if (a.health <= 0) { sim.kill(a, 'starvation'); return false; }
    return true;
  }

  const world = s.world;
  const here = a.y * world.w + a.x;
  const asleep = a.act === Act.Sleep && a.path.length === 0;
  const child = age < cfg.childYears;
  const m = metabolism(a.genes) * (child ? 0.6 : 1) * (asleep ? 0.6 : 1) * (a.dueTick >= 0 ? 1.25 : 1);
  const wasFed = a.full > 0;
  a.full -= cfg.hungerRate * m;
  if (wasFed && a.full <= 0) addMem(a, { t: s.tick, k: 'hunger' });
  a.water -= cfg.thirstRate * (asleep ? 0.6 : 1);
  if (!asleep) a.energy -= cfg.energyRate * (0.85 + 0.3 * a.genes[G.Speed]);
  a.social -= 1 / 160;
  if (a.full < 0) a.full = 0;
  if (a.water < 0) a.water = 0;
  if (a.energy < 0) a.energy = 0;
  if (a.social < 0) a.social = 0;

  let dmg = 0;
  if (a.sick > 0) {
    dmg += cfg.plagueDamage;
    if (a.sick === 1) endSickness(sim, a, false); else a.sick--;
  }
  if (a.full <= 0) dmg += cfg.starveDamage;
  if (a.water <= 0) dmg += cfg.thirstDamage;
  let cold = 0;
  const st = seasonalTemp(world.temp[here], season);
  if (st < 0.25 && world.struct[here] < 0) {
    cold = cfg.exposureDamage * (0.25 - st) * 4 * (1.4 - coldResist(a.genes)) * (asleep ? 1.5 : 0.6) * (1 - cfg.useWarm * a.bonus[6]); // U.Warm
    dmg += cold;
  }
  if (dmg > 0) {
    a.health -= dmg;
    if (a.health <= 0) {
      sim.kill(a, a.full <= 0 ? 'starvation' : a.water <= 0 ? 'thirst' : a.sick > 0 ? 'sickness' : 'exposure');
      return false;
    }
  } else if (a.full > 0.35 && a.water > 0.35) a.health = Math.min(1, a.health + cfg.healRate);

  // Urgent needs interrupt whatever the agent is doing.
  if (!a.controlled) {
    const urgent = (a.water < 0.2 && a.act !== Act.Drink) ||
      (a.full < 0.18 && a.act !== Act.Eat && a.act !== Act.Forage && a.act !== Act.FetchFood && a.act !== Act.Drink);
    if (urgent && a.nextThink > s.tick + 3) a.nextThink = s.tick + 3;
  }
  return true;
}

/** Once per day per agent: ageing, birth, drifting away from a distant home. Returns false if the agent died. */
export function daily(sim: Simulation, a: Agent): boolean {
  const s = sim.s;
  const cfg = s.cfg;
  const age = ageYears(cfg, a, s.tick);
  const r = age / lifespanYears(cfg, a.genes);
  if (r > 0.6) {
    const p = 0.0003 * Math.exp(12 * (r - 0.8));
    if (rnd(s.rng) < p) { sim.kill(a, 'old age'); return false; }
  }
  if (a.sick > 0) spread(sim, a);
  dailyFaith(sim, a, age < cfg.maturityBase);
  if (a.dueTick >= 0 && s.tick >= a.dueTick) giveBirth(sim, a);
  if (age < cfg.maturityBase) {
    for (const pid of [a.mother, a.father]) {
      const par = sim.byId.get(pid);
      if (par && par.know & ~a.know && cheb(a.x, a.y, par.x, par.y) <= 4) teach(sim, par, a, cfg.teachChildDaily);
      if (par && age >= cfg.learnAge && par.rec.length > 0 && cheb(a.x, a.y, par.x, par.y) <= 4) teachRecipe(sim, par, a, cfg.teachChildDaily);
    }
  }
  dailyWear(sim, a);
  if (a.master >= 0) dailyCaptive(sim, a);
  if (a.home >= 0) {
    const h = sim.structById.get(a.home);
    if (!h) a.home = -1;
    else if (cheb(a.x, a.y, h.x, h.y) > 45) leaveHome(sim, a);
  }
  return true;
}

function giveBirth(sim: Simulation, m: Agent) {
  const s = sim.s;
  m.dueTick = -1;
  m.lastBirth = s.tick;
  const fatherRec = s.people.get(m.pregFather);
  if (!fatherRec) return;
  if (m.full < 0.12 && rnd(s.rng) < 0.5) {
    sim.ev({ t: s.tick, type: 'stillbirth', a: m.id, x: m.x, y: m.y });
    return;
  }
  const genes = inherit(s.rng, m.genes, fatherRec.genes, s.cfg.mutationSd);
  const father = sim.byId.get(fatherRec.id);
  const child = sim.spawnAgent({
    x: m.x, y: m.y, sex: rnd(s.rng) < 0.5 ? 0 : 1, genes, born: s.tick,
    mother: m.id, father: fatherRec.id, gen: Math.max(m.gen, fatherRec.gen) + 1, home: m.home,
  });
  child.full = 0.7;
  m.children.push(child.id);
  addMem(m, { t: s.tick, k: 'child', id: child.id });
  if (father) addMem(father, { t: s.tick, k: 'child', id: child.id });
  s.people.get(m.id)!.children.push(child.id);
  fatherRec.children.push(child.id);
  if (father) father.children.push(child.id);
  m.full = Math.max(0, m.full - 0.08);
  s.c.births++;
  sim.ev({ t: s.tick, type: 'birth', a: child.id, an: child.name, b: m.id, bn: m.name, x: m.x, y: m.y });
}
