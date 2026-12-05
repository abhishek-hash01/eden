import type { SimConfig } from '../core/config';
import { ticksPerYear } from '../core/config';
import type { Agent } from '../core/state';
import { maturityYears } from './genome';

export const cheb = (ax: number, ay: number, bx: number, by: number) => Math.max(Math.abs(ax - bx), Math.abs(ay - by));

export function getRel(a: Agent, id: number): number {
  for (let k = 0; k < a.rel.length; k++) if (a.rel[k].id === id) return a.rel[k].a;
  return 0;
}

const MAX_REL = 14;
export function addRel(a: Agent, id: number, d: number) {
  for (let k = 0; k < a.rel.length; k++) {
    if (a.rel[k].id === id) {
      const v = a.rel[k].a + d;
      a.rel[k].a = v > 1 ? 1 : v < -1 ? -1 : v;
      return;
    }
  }
  if (a.rel.length >= MAX_REL) {
    // forget the weakest tie
    let wi = 0;
    for (let k = 1; k < a.rel.length; k++) if (Math.abs(a.rel[k].a) < Math.abs(a.rel[wi].a)) wi = k;
    a.rel.splice(wi, 1);
  }
  a.rel.push({ id, a: d });
}

export function closeKin(a: Agent, b: Agent): boolean {
  return a.mother === b.id || a.father === b.id || b.mother === a.id || b.father === a.id ||
    (a.mother >= 0 && a.mother === b.mother) || (a.father >= 0 && a.father === b.father);
}

export const ageYears = (cfg: SimConfig, a: Agent, tick: number) => (tick - a.born) / ticksPerYear(cfg);
export const isAdult = (cfg: SimConfig, a: Agent, tick: number) => ageYears(cfg, a, tick) >= maturityYears(cfg, a.genes);

/** Could these two become partners? */
export function eligible(cfg: SimConfig, a: Agent, b: Agent, tick: number): boolean {
  if (a.sex === b.sex || a.partner >= 0 || b.partner >= 0 || a.master >= 0 || b.master >= 0 || closeKin(a, b)) return false; // no one held captive is free to pair
  const aa = ageYears(cfg, a, tick);
  const ab = ageYears(cfg, b, tick);
  return aa >= maturityYears(cfg, a.genes) && ab >= maturityYears(cfg, b.genes) && aa < cfg.fertileEnd + 8 && ab < cfg.fertileEnd + 8;
}

/** Can this couple conceive right now? Food is the limiting factor by design. */
export function canConceive(cfg: SimConfig, a: Agent, b: Agent, tick: number): boolean {
  const f = a.sex === 0 ? a : b;
  const m = a.sex === 0 ? b : a;
  if (f.sex === m.sex || f.dueTick >= 0) return false;
  if (ageYears(cfg, f, tick) >= cfg.fertileEnd || ageYears(cfg, m, tick) >= cfg.fertileEnd + 15) return false;
  if (tick - f.lastBirth < cfg.birthGapYears * ticksPerYear(cfg)) return false;
  return f.full > 0.6 && f.health > 0.5 && m.full > 0.4;
}
