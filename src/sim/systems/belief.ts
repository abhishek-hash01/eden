import type { Agent } from '../core/state';
import type { Simulation } from '../sim';
import { addMem } from '../agents/memory';
import { rnd } from '../core/rng';
import { G } from '../agents/genome';
import { addRel, ageYears, cheb } from '../agents/relations';

/**
 * Belief. Nobody is born believing. Faith begins when a person sees something no one could have done,
 * passes between people who talk, is handed to children, and wears away with time. A believer in trouble
 * may pray; an answer in time deepens faith and silence erodes it.
 */
export const believes = (a: Agent) => a.faith >= 0.5;

// ---------- the god's own following ----------
// The god can speak to a few people. Each becomes a prophet: sure of what they heard, and driven to tell others.
// The god can also give one commandment. Only prophets hear it; everyone else holds it only if someone who holds
// it passed it on to them, and follows it only as far as they believe.
export const enum Creed { None, Share, Peace, Multiply, Tell, Free }
export const CREED_COUNT = 6;
export const CREED_NAMES = ['', 'Feed the hungry', 'Shed no blood', 'Fill the earth', 'Carry the word', 'Hold no one captive'];
/** What each commandment does, as the rules apply it. Shown to the player as written. */
export const CREED_RULES = [
  'No commandment. Believers believe, and nothing more is asked of them.',
  'A follower carrying food gives some to a hungry person they talk with.',
  'Followers are far less willing to fight or to steal, even when wronged or starving.',
  'Followers want children more than others do.',
  'Every follower preaches, not only the prophets, though less well.',
  'A follower who beats an enemy in a war rarely takes them captive, and one who holds captives lets them go.',
];

export const isProphet = (a: Agent) => a.prophet >= 0;
/** How far this person follows a commandment: their faith if they hold it, otherwise nothing. */
export const follows = (a: Agent, creed: number) => (a.creed === creed ? a.faith : 0);
export const prophetsAlive = (sim: Simulation) => sim.s.agents.reduce((n, a) => n + (a.alive && a.prophet >= 0 ? 1 : 0), 0);

/** The god speaks to one person. They believe completely from that moment and hold the commandment in force. */
export function callProphet(sim: Simulation, a: Agent): boolean {
  const s = sim.s;
  if (!a.alive || a.prophet >= 0 || ageYears(s.cfg, a, s.tick) < s.cfg.learnAge * 2) return false;
  if (prophetsAlive(sim) >= s.cfg.prophetMax) return false;
  a.prophet = s.tick;
  a.faith = 1;
  a.creed = s.god.decree;
  a.preachAt = s.tick;
  addMem(a, { t: s.tick, k: 'called' });
  sim.ev({ t: s.tick, type: 'prophet', a: a.id, an: a.name, x: a.x, y: a.y, n: prophetsAlive(sim) });
  return true;
}

/** The god gives a commandment. Living prophets hear it at once; no one else does. */
export function decree(sim: Simulation, creed: number) {
  const s = sim.s;
  if (creed < 0 || creed >= CREED_COUNT || creed === s.god.decree) return;
  s.god.decree = creed;
  let heard = 0;
  for (const a of s.agents) if (a.alive && a.prophet >= 0) { a.creed = creed; heard++; addMem(a, { t: s.tick, k: 'decree', s: CREED_NAMES[creed] }); }
  sim.ev({ t: s.tick, type: 'decree', s: CREED_NAMES[creed], n: heard });
}

/** Who a preacher would speak to: someone in sight, old enough to understand, who believes less or holds another commandment. */
export function findListener(sim: Simulation, a: Agent, sight: number): Agent | undefined {
  const s = sim.s;
  const cfg = s.cfg;
  let best: Agent | undefined;
  let bv = 0.05;
  sim.near(a.x, a.y, sight, (b) => {
    if (b === a || !b.alive || ageYears(cfg, b, s.tick) < cfg.learnAge) return;
    let v = a.faith - b.faith;
    if (a.creed !== 0 && b.creed !== a.creed && b.faith >= cfg.creedFloor) v = Math.max(v, 0.3);
    v -= 0.03 * cheb(a.x, a.y, b.x, b.y);
    if (v > bv) { bv = v; best = b; }
  });
  return best;
}

/** A sermon. The listener and anyone standing close hear it; each moves toward the preacher's certainty. */
export function preach(sim: Simulation, a: Agent, to: Agent) {
  const s = sim.s;
  const cfg = s.cfg;
  const power = cfg.preachGain * (isProphet(a) ? 1 : cfg.creedTell) * (0.5 + 0.5 * a.genes[G.Social]) * a.faith;
  s.c.sermons++;
  sim.near(to.x, to.y, cfg.preachReach, (b) => {
    if (b === a || !b.alive || ageYears(cfg, b, s.tick) < cfg.learnAge) return;
    const before = b.faith;
    if (b.faith < a.faith) b.faith += (a.faith - b.faith) * power;
    if (a.creed !== 0 && b.creed !== a.creed && b.faith >= cfg.creedFloor && (b.creed === 0 || b.faith < a.faith) && rnd(s.rng) < power * 2) b.creed = a.creed;
    if (before < 0.5 && b.faith >= 0.5) { s.c.converted++; addMem(b, { t: s.tick, k: 'converted', id: a.id }); }
  });
}

/** Two people talk. A commandment passes from the one who holds it more firmly, if the other believes enough to take it. */
export function shareCreed(sim: Simulation, a: Agent, b: Agent) {
  if (a.creed === b.creed) return;
  const s = sim.s;
  const cfg = s.cfg;
  const wa = a.creed !== 0 ? a.faith : 0, wb = b.creed !== 0 ? b.faith : 0;
  const from = wa >= wb ? a : b, to = from === a ? b : a;
  if (to.creed !== 0) {
    // Two commandments meet. They think less of each other for it, and the less sure may give way.
    addRel(a, b.id, -cfg.creedRift);
    addRel(b, a.id, -cfg.creedRift);
    if (from.faith > to.faith && rnd(s.rng) < cfg.creedTalk * (from.faith - to.faith)) to.creed = from.creed;
  } else if (to.faith >= cfg.creedFloor && rnd(s.rng) < cfg.creedTalk * from.faith) to.creed = from.creed;
}

/** "Feed the hungry": a follower with food to spare hands some to a hungry person they are talking with. */
export function giveAlms(sim: Simulation, a: Agent, b: Agent) {
  const f = follows(a, Creed.Share);
  if (f <= 0 || a.invFood <= 2 || b.full >= 0.5 || b.invFood >= 1) return;
  const amount = Math.min(a.invFood - 1, sim.s.cfg.creedGive * f);
  a.invFood -= amount;
  b.invFood += amount;
  sim.s.c.alms += amount;
  addMem(b, { t: sim.s.tick, k: 'fed', id: a.id });
}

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
  if (child && a.creed === 0 && a.faith >= cfg.creedFloor) {
    // A believing child takes the commandment a parent lives by.
    for (const pid of [a.mother, a.father]) {
      const par = sim.byId.get(pid);
      if (par && par.creed !== 0 && Math.abs(par.x - a.x) <= 4 && Math.abs(par.y - a.y) <= 4) { a.creed = par.creed; break; }
    }
  }
  if (a.prophet >= 0) {
    // Someone the god spoke to does not come to doubt it.
    if (a.faith < cfg.prophetFaith) a.faith = cfg.prophetFaith;
  } else if (a.faith > 0) {
    a.faith -= cfg.faithDecayYear / cfg.daysPerYear;
    if (a.faith < 0.001) a.faith = 0;
  }
  if (a.creed !== 0 && a.prophet < 0 && a.faith < cfg.creedFloor * 0.6) a.creed = 0; // belief gone, the commandment goes with it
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
