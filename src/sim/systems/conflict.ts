// Conflict. Nothing here starts a fight or a war by decree. Three things people really do feed it:
// stripping the same patch bare as someone from another settlement, stealing food from another settlement's hut,
// and striking or killing. Those acts raise a hostility number kept for each pair of settlements; when it passes
// `warThreshold` the two are at war, which only means their people attack each other on sight. It decays every year,
// and does not grow while the war lasts, so a war burns out in a few years unless later revenge rekindles it.
import { Act } from '../core/state';
import type { Agent, Feud, Structure } from '../core/state';
import { rnd } from '../core/rng';
import type { Simulation } from '../sim';
import { G } from '../agents/genome';
import { addRel, cheb, closeKin, isAdult } from '../agents/relations';
import { addMem } from '../agents/memory';
import { U, wear } from './craft';
import { canCapture, capture, checkSubmit, rootOf } from './society';

const MAX_GRUDGES = 6;

export function settlementOf(sim: Simulation, a: Agent): number {
  const h = a.home >= 0 ? sim.structById.get(a.home) : undefined;
  return h ? h.settlement : -1;
}

const key = (a: number, b: number) => (a < b ? a * 65536 + b : b * 65536 + a);

/** A settlement fights its lord's wars and its lord fights its own: wars are between whole realms. */
export function atWar(sim: Simulation, sa: number, sb: number): boolean {
  if (sa < 0 || sb < 0 || sa === sb) return false;
  const ra = rootOf(sim, sa), rb = rootOf(sim, sb);
  return ra !== rb && sim.wars.has(key(ra, rb));
}

/** The set of wars is a lookup cache built from `state.feuds` and from who answers to whom. */
export function rebuildWars(sim: Simulation) {
  sim.wars.clear();
  sim.warring.clear();
  sim.shut.clear();
  const roots = new Set<number>();
  for (const f of sim.s.feuds) {
    if (f.war < 0) continue;
    const ra = rootOf(sim, f.a), rb = rootOf(sim, f.b);
    if (ra === rb) continue;
    sim.wars.add(key(ra, rb));
    roots.add(ra); roots.add(rb);
  }
  if (roots.size === 0) return;
  const live = sim.s.settlements.filter((v) => v.ended < 0 && roots.has(rootOf(sim, v.id)));
  for (const v of live) sim.warring.add(v.id);
  // Whose gates are shut to whom: every palisade of a settlement on the other side of a war.
  for (const v of live) {
    if (v.wall === 0) continue;
    for (const o of live) {
      if (!atWar(sim, o.id, v.id)) continue;
      let set = sim.shut.get(o.id);
      if (!set) { set = new Set(); sim.shut.set(o.id, set); }
      set.add(v.id + 1);
    }
  }
}

const nameOf = (sim: Simulation, id: number) => sim.s.settlements.find((v) => v.id === id)?.name ?? '';

export function feudOf(sim: Simulation, sa: number, sb: number): Feud | undefined {
  const lo = Math.min(sa, sb), hi = Math.max(sa, sb);
  for (const f of sim.s.feuds) if (f.a === lo && f.b === hi) return f;
  return undefined;
}

/** The war, if any, that these two settlements' realms are fighting each other in. */
export function warFeud(sim: Simulation, sa: number, sb: number): Feud | undefined {
  if (sa < 0 || sb < 0) return undefined;
  const x = rootOf(sim, sa), y = rootOf(sim, sb);
  if (x === y) return undefined;
  for (const f of sim.s.feuds) {
    if (f.war < 0) continue;
    const ra = rootOf(sim, f.a), rb = rootOf(sim, f.b);
    if ((ra === x && rb === y) || (ra === y && rb === x)) return f;
  }
  return undefined;
}

/** A member of one settlement has wronged a member of another. */
export function provoke(sim: Simulation, sa: number, sb: number, amount: number, x: number, y: number) {
  if (sa < 0 || sb < 0 || sa === sb || amount <= 0) return;
  if (rootOf(sim, sa) === rootOf(sim, sb)) return; // under one lord, quarrels stay between the people concerned
  const s = sim.s;
  let f = feudOf(sim, sa, sb);
  if (!f) { f = { a: Math.min(sa, sb), b: Math.max(sa, sb), h: 0, war: -1, dead: 0, da: 0, db: 0 }; s.feuds.push(f); }
  // Once two settlements are at war, more blood does not deepen it: the war runs on what started it and cools from there.
  // Blood grudges outlive the peace, though, and a few revenge killings afterwards can start it again.
  if (f.war >= 0) return;
  f.h = Math.min(s.cfg.feudMax, f.h + amount);
  if (f.h >= s.cfg.warThreshold) {
    f.war = s.tick;
    f.dead = 0; f.da = 0; f.db = 0;
    rebuildWars(sim);
    sim.ev({ t: s.tick, type: 'war', b: f.a, s: nameOf(sim, f.a), bn: nameOf(sim, f.b), x, y });
  }
}

/** Once a year: tempers cool. A war ends when hostility has fallen far enough, or when one side no longer exists. */
export function yearlyFeuds(sim: Simulation) {
  const s = sim.s;
  const cfg = s.cfg;
  let changed = false;
  for (let k = s.feuds.length - 1; k >= 0; k--) {
    const f = s.feuds[k];
    const A = s.settlements.find((v) => v.id === f.a), B = s.settlements.find((v) => v.id === f.b);
    const gone = !A || !B || A.ended >= 0 || B.ended >= 0;
    f.h = Math.max(0, f.h - cfg.feudDecayYear);
    if (f.war >= 0 && (gone || f.h < cfg.peaceThreshold)) {
      sim.ev({ t: s.tick, type: gone ? 'warover' : 'peace', b: f.a, s: A?.name ?? '', bn: B?.name ?? '', n: f.dead, x: A?.x, y: A?.y });
      f.war = -1;
      changed = true;
    }
    if (gone || (f.h <= 0 && f.war < 0)) s.feuds.splice(k, 1);
  }
  if (changed) rebuildWars(sim);
}

// ---------- grudges: who has wronged this person ----------
export function hasGrudge(a: Agent, id: number): boolean {
  for (let k = 0; k < a.grudge.length; k++) if (a.grudge[k].id === id) return true;
  return false;
}

/** `blood` marks a grudge for a killed relative: it is never settled by a mere beating. */
export function addGrudge(a: Agent, id: number, blood: boolean) {
  for (const g of a.grudge) if (g.id === id) { if (blood) g.b = 1; return; }
  if (a.grudge.length >= MAX_GRUDGES) {
    const k = a.grudge.findIndex((g) => g.b === 0);
    a.grudge.splice(k >= 0 ? k : 0, 1);
  }
  a.grudge.push({ id, b: blood ? 1 : 0 });
}

function dropGrudge(a: Agent, id: number) {
  const k = a.grudge.findIndex((g) => g.id === id);
  if (k >= 0) a.grudge.splice(k, 1);
}

/** How strongly `findFoe`'s last result is hated: 1 for a personal grudge, `warZeal` for an enemy in a war. */
export let foeWeight = 0;

/** Who would this adult attack, if anyone? Someone who wronged them, or an adult of a settlement theirs is at war with. */
export function findFoe(sim: Simulation, a: Agent, sight: number, mine: number): Agent | undefined {
  foeWeight = 0;
  const s = sim.s;
  const war = mine >= 0 && sim.warring.has(mine);
  if (!war && a.grudge.length === 0) return undefined;
  let best: Agent | undefined;
  let bv = 0;
  const shut = mine >= 0 ? sim.shut.get(mine) : undefined;
  const { enc, w: W } = s.world;
  const myEnc = enc[a.y * W + a.x];
  sim.near(a.x, a.y, sight, (b) => {
    if (b === a || b.id === a.partner || closeKin(a, b) || !isAdult(s.cfg, b, s.tick)) return; // no one attacks kin or children
    if (shut) { const e = enc[b.y * W + b.x]; if (e > 0 && e !== myEnc && shut.has(e)) return; } // behind gates shut to this person
    let w = hasGrudge(a, b.id) ? 1 : 0;
    if (w === 0 && war && b.master < 0 && atWar(sim, mine, settlementOf(sim, b))) w = s.cfg.warZeal; // captives are not the enemy
    if (w === 0) return;
    const v = w / (1 + 0.08 * cheb(a.x, a.y, b.x, b.y));
    if (v > bv) { bv = v; best = b; foeWeight = w; }
  });
  return best;
}

/** A hut with food in it that belongs to other people: never one's own home, never one's own settlement. */
export function findRaidTarget(sim: Simulation, a: Agent, r: number, mine: number): Structure | undefined {
  const s = sim.s;
  const { w, h, struct, landId, enc } = s.world;
  const land = landId[a.y * w + a.x];
  const shut = mine >= 0 ? sim.shut.get(mine) : undefined;
  let best: Structure | undefined;
  let bv = 0;
  for (let y = Math.max(0, a.y - r); y <= Math.min(h - 1, a.y + r); y++) {
    for (let x = Math.max(0, a.x - r); x <= Math.min(w - 1, a.x + r); x++) {
      const j = y * w + x;
      if (struct[j] < 0 || landId[j] !== land) continue;
      const st = sim.structById.get(struct[j]);
      if (!st || st.id === a.home || st.food < s.cfg.raidMinFood || (mine >= 0 && st.settlement === mine)) continue;
      if (enc[j] > 0 && shut && shut.has(enc[j])) continue; // the gates are shut to them
      // Inside a palisade a stranger cannot come and go unseen, and a thief knows it.
      const v = (st.food / (1 + 0.2 * cheb(a.x, a.y, x, y))) * (enc[j] > 0 ? s.cfg.wallDeter : 1);
      if (v > bv) { bv = v; best = st; }
    }
  }
  return best;
}

/** Food has just been taken from someone else's hut. Only if someone awake saw it does anyone know whom to blame. */
export function robbed(sim: Simulation, thief: Agent, st: Structure, amount: number) {
  const s = sim.s;
  const cfg = s.cfg;
  s.c.raids++;
  let seen = false;
  sim.near(st.x, st.y, cfg.raidWitness, (o) => {
    if (o === thief || o.act === Act.Sleep || !isAdult(cfg, o, s.tick)) return;
    const owner = st.owners.indexOf(o.id) >= 0;
    if (!owner && (st.settlement < 0 || settlementOf(sim, o) !== st.settlement)) return;
    seen = true;
    addRel(o, thief.id, owner ? -cfg.robbedRel : -cfg.robbedRel * 0.4);
    if (owner) { addGrudge(o, thief.id, false); if (!o.controlled) o.nextThink = s.tick; }
  });
  if (!seen && s.world.enc[st.y * s.world.w + st.x] > 0) {
    // Whoever walks out through the gate with food is known.
    seen = true;
    for (const id of st.owners) { const o = sim.byId.get(id); if (o) { addRel(o, thief.id, -cfg.robbedRel); addGrudge(o, thief.id, false); } }
  }
  for (const id of st.owners) { const o = sim.byId.get(id); if (o) addMem(o, seen ? { t: s.tick, k: 'robbed', id: thief.id } : { t: s.tick, k: 'robbed' }); }
  addMem(thief, { t: s.tick, k: 'stole', s: nameOf(sim, st.settlement) });
  if (seen) provoke(sim, settlementOf(sim, thief), st.settlement, cfg.feudRaid, st.x, st.y);
  if (!(s.c.firsts & 128)) { s.c.firsts |= 128; s.events.push({ t: s.tick, type: 'first', s: 'raid', a: thief.id, an: thief.name, x: st.x, y: st.y }); }
  s.events.push({ t: s.tick, type: 'raid', a: thief.id, an: thief.name, b: st.settlement, s: nameOf(sim, st.settlement), n: Math.round(amount * 10) / 10, x: st.x, y: st.y });
}

/** One attempted blow. Returns true if the fight is over for the attacker. */
export function strike(sim: Simulation, a: Agent, t: Agent): boolean {
  const s = sim.s;
  const cfg = s.cfg;
  if (rnd(s.rng) >= cfg.fightHit) return false;
  // Bigger people hit harder; whatever they carry that is good for striking makes it worse.
  t.health -= cfg.fightDamage * (0.6 + 0.8 * a.genes[G.Size]) * (1 + cfg.useStrike * a.bonus[U.Strike]);
  wear(sim, a, U.Strike);
  t.foe = a.id;
  t.foeTick = s.tick;
  addGrudge(t, a.id, false);
  addRel(t, a.id, -0.3);
  if (!t.controlled && t.act !== Act.Fight && t.act !== Act.Flee) t.nextThink = s.tick; // fight or flight: their own nature decides
  if (t.health <= 0) { slay(sim, a, t); return true; }
  // A beaten enemy may be taken alive.
  if (canCapture(sim, a, t, atWar(sim, settlementOf(sim, a), settlementOf(sim, t)))) { capture(sim, a, t); return true; }
  // A grudge over theft or a blow is settled by a beating; a blood grudge is not.
  const g = a.grudge.find((v) => v.id === t.id);
  if (g && g.b === 0 && rnd(s.rng) < cfg.fightSettle) { dropGrudge(a, t.id); return true; }
  return false;
}

function slay(sim: Simulation, killer: Agent, victim: Agent) {
  const s = sim.s;
  const cfg = s.cfg;
  const ks = settlementOf(sim, killer), vs = settlementOf(sim, victim);
  const kin = [victim.partner, victim.mother, victim.father, ...victim.children];
  const x = victim.x, y = victim.y;
  sim.kill(victim, 'violence');
  s.c.killed++;
  addMem(killer, { t: s.tick, k: 'killed', id: victim.id });
  dropGrudge(killer, victim.id);
  // The dead person's closest family know who did it, and do not forget.
  for (const id of kin) {
    const q = sim.byId.get(id);
    if (!q || q === killer) continue;
    addGrudge(q, killer.id, true);
    addRel(q, killer.id, -1);
    addMem(q, { t: s.tick, k: 'wronged', id: killer.id });
  }
  const war = atWar(sim, ks, vs);
  const fought = war ? warFeud(sim, ks, vs) : undefined;
  if (fought) { fought.dead++; if (rootOf(sim, fought.a) === rootOf(sim, vs)) fought.da++; else fought.db++; }
  provoke(sim, ks, vs, cfg.feudKill, x, y);
  if (!(s.c.firsts & 256)) { s.c.firsts |= 256; s.events.push({ t: s.tick, type: 'first', s: 'killing', a: killer.id, an: killer.name, b: victim.id, bn: victim.name, x, y }); }
  s.events.push({ t: s.tick, type: 'killing', a: killer.id, an: killer.name, b: victim.id, bn: victim.name, s: war ? 'war' : '', x, y });
  if (fought) checkSubmit(sim, fought);
}

/** A tile to run to, away from whoever is attacking. -1 if cornered. */
export function fleeTarget(sim: Simulation, a: Agent, from: Agent): number {
  const s = sim.s;
  const { w, h, landId, biome } = s.world;
  const land = landId[a.y * w + a.x];
  let dx = Math.sign(a.x - from.x), dy = Math.sign(a.y - from.y);
  if (dx === 0 && dy === 0) dx = rnd(s.rng) < 0.5 ? 1 : -1;
  const tries: [number, number][] = [[dx, dy], [dx - dy, dy + dx], [dx + dy, dy - dx], [-dy, dx], [dy, -dx]];
  for (const [ux, uy] of tries) {
    for (const d of [s.cfg.fleeDist, s.cfg.fleeDist >> 1]) {
      const x = a.x + Math.sign(ux) * d, y = a.y + Math.sign(uy) * d;
      if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) continue;
      const j = y * w + x;
      if (landId[j] === land && biome[j] > 3) return j; // dry land on the same landmass
    }
  }
  return -1;
}
