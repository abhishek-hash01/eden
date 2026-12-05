import type { Agent, Memory } from '../core/state';
import type { Simulation } from '../sim';
import { ageYears } from './relations';

const MAX_MEM = 16;

/** Episodic memory: a short list of things that actually happened to this person. */
export function addMem(a: Agent, m: Memory) {
  if (a.mem.length >= MAX_MEM) a.mem.shift();
  a.mem.push(m);
}

/** Everyone old enough within `r` tiles remembers what they saw. Returns how many witnessed it. */
export function witness(sim: Simulation, x: number, y: number, r: number, k: string, s: string): number {
  const st = sim.s;
  let n = 0;
  sim.near(x, y, r, (a) => {
    if (ageYears(st.cfg, a, st.tick) < st.cfg.infantYears) return;
    addMem(a, { t: st.tick, k, s });
    if (k === 'miracle') a.faith = Math.min(1, a.faith + st.cfg.faithWitness);
    n++;
  });
  return n;
}
