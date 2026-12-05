import type { Agent } from '../core/state';
import type { Simulation } from '../sim';
import { addMem } from '../agents/memory';

/**
 * Belief. Nobody is born believing. Faith begins when a person sees something no one could have done,
 * passes between people who talk, is handed to children, and wears away with time. A believer in trouble
 * may pray; an answer in time deepens faith and silence erodes it.
 */
export const believes = (a: Agent) => a.faith >= 0.5;

/** Two people talk: the surer one pulls the other toward belief, and doubt pulls back a little. */
export function shareFaith(sim: Simulation, a: Agent, b: Agent) {
  if (a.faith === b.faith) return;
  const cfg = sim.s.cfg;
  const hi = a.faith > b.faith ? a : b, lo = hi === a ? b : a;
  const gap = hi.faith - lo.faith;
  lo.faith += gap * cfg.faithTalk;
  hi.faith -= gap * cfg.faithDoubt;
}

/** Once a day: faith fades a little, a child leans toward its parents' belief, and an old prayer goes unanswered. */
export function dailyFaith(sim: Simulation, a: Agent, child: boolean) {
  const s = sim.s;
  const cfg = s.cfg;
  if (child) {
    for (const pid of [a.mother, a.father]) {
      const par = sim.byId.get(pid);
      if (par && Math.abs(par.x - a.x) <= 4 && Math.abs(par.y - a.y) <= 4) a.faith += (par.faith - a.faith) * cfg.faithChildDaily;
    }
  }
  if (a.faith > 0) {
    a.faith -= cfg.faithDecayYear / cfg.daysPerYear;
    if (a.faith < 0.001) a.faith = 0;
  }
  if (a.prayed >= 0 && s.tick - a.prayed > cfg.prayerWindowDays * cfg.ticksPerDay) {
    a.prayed = -1;
    a.faith = Math.max(0, a.faith - cfg.faithUnanswered);
    addMem(a, { t: s.tick, k: 'unanswered' });
  }
}

/** A god's help has reached these people. Whoever among them was waiting on a prayer has been answered. */
export function answerPrayers(sim: Simulation, x: number, y: number, r: number) {
  const s = sim.s;
  sim.near(x, y, r, (a) => {
    if (a.prayed < 0) return;
    a.prayed = -1;
    a.faith = Math.min(1, a.faith + s.cfg.faithAnswered);
    s.c.answered++;
    addMem(a, { t: s.tick, k: 'answered' });
  });
}
