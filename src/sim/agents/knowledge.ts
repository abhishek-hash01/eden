import type { Agent } from '../core/state';
import { rnd } from '../core/rng';
import type { Simulation } from '../sim';
import { G } from './genome';
import { addMem } from './memory';
import { ageYears } from './relations';

/**
 * Knowledge lives in people's heads and nowhere else: a bit per person. It is discovered by chance while
 * doing the related work, passed on in conversation and from parent to child, and it is gone when the
 * last person who holds it dies.
 */
export const enum K { Farming = 0, Storage = 1, Tools = 2 }
export const K_COUNT = 3;
export const K_KEYS = ['farming', 'storage', 'tools'];
export const K_NAMES = ['Farming', 'Food storage', 'Stone tools'];

export const knows = (a: Agent, k: K) => ((a.know >> k) & 1) === 1;

export function learn(sim: Simulation, a: Agent, k: K, from?: Agent) {
  if (knows(a, k)) return;
  const s = sim.s;
  a.know |= 1 << k;
  const before = s.c.knowers[k]++;
  if (from) addMem(a, { t: s.tick, k: 'learned', id: from.id, s: K_KEYS[k] });
  else {
    addMem(a, { t: s.tick, k: 'discovered', s: K_KEYS[k] });
    sim.ev({ t: s.tick, type: 'discovery', a: a.id, an: a.name, s: K_KEYS[k], n: before, x: a.x, y: a.y });
  }
}

/** Called while doing the work a discovery could come from. Sharper eyes notice more. */
export function tryDiscover(sim: Simulation, a: Agent, k: K) {
  if (knows(a, k)) return;
  const cfg = sim.s.cfg;
  const p = cfg.discovery * (k === K.Farming ? cfg.discoverFarming : k === K.Storage ? cfg.discoverStorage : cfg.discoverTools) * (0.5 + a.genes[G.Percept]);
  if (p > 0 && rnd(sim.s.rng) < p) learn(sim, a, k);
}

/** `a` may pass on each thing it knows that `b` does not. */
export function teach(sim: Simulation, a: Agent, b: Agent, chance: number) {
  const missing = a.know & ~b.know;
  if (missing === 0 || chance <= 0) return;
  const s = sim.s;
  if (ageYears(s.cfg, b, s.tick) < s.cfg.learnAge) return;
  for (let k = 0; k < K_COUNT; k++) if ((missing >> k) & 1 && rnd(s.rng) < chance) learn(sim, b, k, a);
}

/** A knower has died. If they were the last, the knowledge is lost until someone discovers it again. */
export function forget(sim: Simulation, a: Agent) {
  if (a.know === 0) return;
  const s = sim.s;
  for (let k = 0; k < K_COUNT; k++) {
    if (!knows(a, k)) continue;
    if (--s.c.knowers[k] === 0) {
      s.c.common &= ~(1 << k);
      sim.ev({ t: s.tick, type: 'lost', a: a.id, an: a.name, s: K_KEYS[k], x: a.x, y: a.y });
    }
  }
}
