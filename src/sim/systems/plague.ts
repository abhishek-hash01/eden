import type { Agent } from '../core/state';
import { ticksPerYear } from '../core/config';
import { rnd } from '../core/rng';
import type { Simulation } from '../sim';
import { addMem } from '../agents/memory';
import { hasScience, Science } from './era';

/**
 * A sickness that passes between people who are close together. It damages health for as long as it lasts;
 * whoever is still alive at the end is immune for some years. It has no other way of travelling, so it
 * runs through crowded villages and misses people who live apart.
 */
export function infect(sim: Simulation, a: Agent): boolean {
  const s = sim.s;
  if (a.sick > 0 || s.tick < a.immune) return false;
  a.sick = s.cfg.plagueDays * s.cfg.ticksPerDay;
  s.c.sick++;
  s.c.plagueCases++;
  addMem(a, { t: s.tick, k: 'sick' });
  return true;
}

/** The sickness has left this person, by recovery, cure or death. (Deaths from it are counted by the caller.) */
export function endSickness(sim: Simulation, a: Agent, died: boolean) {
  const s = sim.s;
  if (a.sick <= 0) return;
  a.sick = 0;
  if (!died) a.immune = s.tick + s.cfg.plagueImmuneYears * ticksPerYear(s.cfg);
  if (--s.c.sick === 0) {
    sim.ev({ t: s.tick, type: 'plagueend', n: s.c.plagueDead, s: String(s.c.plagueCases) });
    s.c.plagueDead = 0;
    s.c.plagueCases = 0;
  }
}

/** Once a day, a sick person may pass it to each susceptible person within reach. */
export function spread(sim: Simulation, a: Agent) {
  const s = sim.s;
  const cfg = s.cfg;
  const minBorn = s.tick - cfg.infantYears * ticksPerYear(cfg);
  const chance = cfg.plagueSpread * (hasScience(s, Science.GermTheory) ? 0.75 : 1);
  sim.near(a.x, a.y, cfg.plagueReach, (b) => {
    if (b === a || b.sick > 0 || s.tick < b.immune || b.born > minBorn) return;
    if (rnd(s.rng) < chance) infect(sim, b);
  });
}
