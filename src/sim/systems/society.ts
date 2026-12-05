// Rule: leaders, halls, palisades, kingdoms and captives. Nothing here is switched on by a date or a population count
// alone. Each thing follows from what people already do:
//  - A settlement's leader is the adult its own people think best of (the sum of their regard), and when a leader dies
//    their eldest grown child there follows them, so families come to rule.
//  - A leader has a hall raised. People carry wood to it, households that have enough put their surplus in it, and
//    anyone of the settlement with nothing at home eats from it.
//  - A led settlement that has been robbed or fought has a palisade put up, stake by stake, by its own people. Built
//    stakes block every path; the gaps left as gates are shut to people it is at war with.
//  - A settlement that loses far more people in a war than its enemy submits to the enemy's leader. It then carries
//    food to the lord's hall every year, shares the lord's wars, and breaks away when it has outgrown the lord.
//  - In a war, a beaten enemy may be taken alive instead of killed. A captive lives in the captor's hut and gathers
//    for it, runs when no one is watching, and is let go after some years, or sooner by a master told to.
import { ticksPerYear } from '../core/config';
import { Act } from '../core/state';
import type { Agent, Feud, Settlement, Structure } from '../core/state';
import { rnd } from '../core/rng';
import type { Simulation } from '../sim';
import { Biome, MOVE_COST } from '../world/world';
import { computeWater } from '../world/worldgen';
import { addMem } from '../agents/memory';
import { addRel, cheb, isAdult } from '../agents/relations';
import { addGrudge, feudOf, rebuildWars, settlementOf, warFeud } from './conflict';
import { Creed, follows } from './belief';

// ---------- the wall layer ----------
// world.wall: 0 nothing; sid + 1 a stake standing; -(sid + 1) a stake still to be set; -(sid + 1) - GATE a gap left as a gate.
// world.enc:  0 open ground; sid + 1 inside a finished palisade; -(sid + 1) inside one not yet closed.
export const GATE = 1 << 24;
export const isPlanned = (v: number) => v < 0 && v > -GATE;
export const isGate = (v: number) => v <= -GATE;
const ownerOf = (v: number) => (v > 0 ? v : v <= -GATE ? -v - GATE : -v) - 1;

const BUILDABLE = (b: number) => b === Biome.Grass || b === Biome.Forest || b === Biome.Dry || b === Biome.Sand || b === Biome.Tundra;

// ---------- realms ----------
/** The settlement this one answers to, or itself. Lordship is one level deep. */
export function rootOf(sim: Simulation, sid: number): number {
  if (sid < 0) return -1;
  const set = sim.settlement(sid);
  return set && set.lord >= 0 ? set.lord : sid;
}
export const sameRealm = (sim: Simulation, a: number, b: number) => a >= 0 && b >= 0 && rootOf(sim, a) === rootOf(sim, b);

export function subjectsOf(sim: Simulation, sid: number): Settlement[] {
  const out: Settlement[] = [];
  for (const v of sim.s.settlements) if (v.ended < 0 && v.lord === sid) out.push(v);
  return out;
}

/** What a settlement's leader is called. Only the structure decides: someone others submit to is a king or queen. */
export function titleOf(sim: Simulation, set: Settlement): string {
  if (set.leader < 0) return '';
  if (subjectsOf(sim, set.id).length === 0) return 'chief';
  const p = sim.s.people.get(set.leader);
  return p && p.sex === 0 ? 'queen' : 'king';
}

/** The settlement's hall, once it stands. */
export function hallOf(sim: Simulation, set: Settlement | undefined): Structure | undefined {
  if (!set || set.hall < 0) return undefined;
  const st = sim.structById.get(set.hall);
  return st && st.need <= 0 ? st : undefined;
}

// ---------- leaders ----------
function residentsBySettlement(sim: Simulation): Map<number, Agent[]> {
  const by = new Map<number, Agent[]>();
  for (const a of sim.s.agents) {
    if (!a.alive || a.home < 0) continue;
    const st = sim.structById.get(a.home);
    if (!st || st.settlement < 0) continue;
    let l = by.get(st.settlement);
    if (!l) { l = []; by.set(st.settlement, l); }
    l.push(a);
  }
  return by;
}

/** The adult the others think best of: the sum of the regard every other adult resident has for them. */
function mostRegarded(sim: Simulation, res: Agent[]): { who: Agent | undefined; standing: number; friends: number } {
  const s = sim.s;
  const adults: Agent[] = [];
  const ids = new Set<number>();
  for (const a of res) if (a.master < 0 && isAdult(s.cfg, a, s.tick)) { adults.push(a); ids.add(a.id); }
  const score = new Map<number, number>();
  const count = new Map<number, number>();
  for (const r of adults) {
    for (const rel of r.rel) {
      if (rel.a <= 0 || !ids.has(rel.id)) continue;
      score.set(rel.id, (score.get(rel.id) ?? 0) + rel.a);
      count.set(rel.id, (count.get(rel.id) ?? 0) + 1);
    }
  }
  let who: Agent | undefined;
  let bv = 0;
  for (const a of adults) {
    const v = score.get(a.id) ?? 0;
    if (v > bv || (v === bv && v > 0 && who && a.born < who.born)) { bv = v; who = a; }
  }
  return { who, standing: bv, friends: who ? count.get(who.id) ?? 0 : 0 };
}

/** The dead leader's eldest grown child who still lives there. */
function heirOf(sim: Simulation, set: Settlement, old: number): Agent | undefined {
  const s = sim.s;
  const rec = s.people.get(old);
  if (!rec) return undefined;
  let heir: Agent | undefined;
  for (const cid of rec.children) {
    const c = sim.byId.get(cid);
    if (!c || c.master >= 0 || !isAdult(s.cfg, c, s.tick) || settlementOf(sim, c) !== set.id) continue;
    if (!heir || c.born < heir.born) heir = c;
  }
  return heir;
}

/** Every hundred ticks, after settlements are recounted: who leads, who has no lord any more, whose hall has fallen. */
export function updateRule(sim: Simulation) {
  const s = sim.s;
  const cfg = s.cfg;
  sim.leaders.clear();
  if (cfg.society <= 0) return;
  const tick = s.tick;
  const by = residentsBySettlement(sim);
  let changed = false;
  for (const set of s.settlements) {
    if (set.ended >= 0) continue;
    if (set.hall >= 0 && !sim.structById.has(set.hall)) set.hall = -1;
    if (set.hall < 0) for (const st of s.structures) if (st.kind === 2 && st.settlement === set.id) { set.hall = st.id; break; } // a hall that came with a settlement grown into this one
    const res = by.get(set.id) ?? [];
    let fallen = '';
    if (set.leader >= 0) {
      const cur = sim.byId.get(set.leader);
      if (!cur || cur.master >= 0 || settlementOf(sim, cur) !== set.id) {
        // Dead, carried off, or gone to live elsewhere.
        const heir = heirOf(sim, set, set.leader);
        if (heir) {
          set.leader = heir.id; set.line++;
          addMem(heir, { t: tick, k: 'leader', s: set.name });
          sim.ev({ t: tick, type: 'succession', a: heir.id, an: heir.name, b: set.id, s: set.name, bn: set.leaderName, n: set.line, x: set.x, y: set.y });
          set.leaderName = heir.name;
        } else { set.leader = -1; set.line = 0; fallen = set.leaderName; set.leaderName = ''; }
        changed = true;
      }
    }
    // A place that has had a leader, a hall or subjects does not wait to be large again before it has another.
    const used = fallen !== '' || set.hall >= 0 || set.wall !== 0 || subjectsOf(sim, set.id).length > 0;
    if (set.leader < 0 && set.pop >= (used ? cfg.leaderMinPop / 2 : cfg.leaderMinPop)) {
      const m = mostRegarded(sim, res);
      if (m.who && m.standing >= cfg.leaderStanding) {
        set.leader = m.who.id; set.leaderName = m.who.name; set.line = 1;
        addMem(m.who, { t: tick, k: 'leader', s: set.name });
        // bn: the leader who died without an heir, when this one takes their place.
        sim.ev({ t: tick, type: 'leader', a: m.who.id, an: m.who.name, b: set.id, s: set.name, bn: fallen, n: m.friends, x: set.x, y: set.y });
        fallen = '';
        changed = true;
      }
    }
    if (fallen) sim.ev({ t: tick, type: 'leaderless', b: set.id, s: set.name, bn: fallen, x: set.x, y: set.y });
    if (set.leader >= 0) sim.leaders.add(set.leader);
  }
  if (releaseSubjects(sim, false)) changed = true;
  if (changed) { s.c.structVersion++; rebuildWars(sim); }
}

/** A subject answers to its lord while the lord's settlement stands. A lord left without a leader at the turn of the year loses them too. */
function releaseSubjects(sim: Simulation, yearly: boolean): boolean {
  const s = sim.s;
  let changed = false;
  for (const set of s.settlements) {
    if (set.ended >= 0 || set.lord < 0) continue;
    const lord = sim.settlement(set.lord);
    const stands = lord !== undefined && lord.ended < 0;
    if (stands && (!yearly || lord.leader >= 0)) continue;
    sim.ev({ t: s.tick, type: 'free', b: set.id, s: set.name, bn: lord ? lord.name : '', n: stands ? 1 : 0, x: set.x, y: set.y });
    set.lord = -1; set.due = 0;
    changed = true;
  }
  return changed;
}

// ---------- the yearly round ----------
function feared(sim: Simulation, set: Settlement): boolean {
  for (const f of sim.s.feuds) if ((f.a === set.id || f.b === set.id) && (f.war >= 0 || f.h >= sim.s.cfg.wallFear)) return true;
  return false;
}

/** Once a year: tribute falls due, leaders order halls and palisades, and subjects that have outgrown their lord break away. */
export function yearlyRule(sim: Simulation) {
  const s = sim.s;
  const cfg = s.cfg;
  if (cfg.society <= 0) return;
  if (releaseSubjects(sim, true)) { s.c.structVersion++; rebuildWars(sim); }
  for (const set of s.settlements) {
    if (set.ended >= 0) continue;
    set.paid = 0;
    set.due = set.lord >= 0 ? cfg.tributeHead * set.pop : 0;
    if (set.leader < 0) continue;
    if (set.hall < 0 && set.pop >= cfg.hallMinPop) orderHall(sim, set);
    if (set.wall === 0 && set.pop >= cfg.wallMinPop && feared(sim, set)) planWall(sim, set);
  }
  for (const set of s.settlements) {
    if (set.ended >= 0 || set.lord < 0) continue;
    const lord = sim.settlement(set.lord);
    if (!lord || lord.ended >= 0) continue;
    const f = feudOf(sim, set.id, lord.id);
    if (!f || f.h < cfg.revoltAnger || set.pop < cfg.revoltOdds * lord.pop) continue;
    // Resentment of the tribute, and more people than the lord has: they stop paying and take up arms.
    set.lord = -1; set.due = 0;
    f.h = Math.max(f.h, cfg.warThreshold);
    f.war = s.tick; f.dead = 0; f.da = 0; f.db = 0;
    s.c.structVersion++;
    rebuildWars(sim);
    sim.ev({ t: s.tick, type: 'revolt', b: set.id, s: set.name, bn: lord.name, an: lord.leaderName, n: set.pop, x: set.x, y: set.y });
  }
}

// ---------- the hall ----------
function orderHall(sim: Simulation, set: Settlement) {
  const s = sim.s;
  const world = s.world;
  const { w, h, biome, struct, wall, landId } = world;
  let land = 0;
  for (const st of s.structures) if (st.settlement === set.id) { land = landId[st.y * w + st.x]; break; }
  if (!land) return;
  // The free ground nearest the middle of the settlement.
  let best = -1;
  let bd = 99;
  for (let y = Math.max(1, set.y - 6); y <= Math.min(h - 2, set.y + 6); y++) {
    for (let x = Math.max(1, set.x - 6); x <= Math.min(w - 2, set.x + 6); x++) {
      const j = y * w + x;
      if (struct[j] !== -1 || wall[j] !== 0 || landId[j] !== land || !BUILDABLE(biome[j])) continue;
      const d = cheb(x, y, set.x, set.y);
      if (d < bd) { bd = d; best = j; }
    }
  }
  if (best < 0) return;
  const st: Structure = { id: s.c.nextStruct++, kind: 2, x: best % w, y: (best / w) | 0, owners: [], food: 0, built: s.tick, settlement: set.id, emptySince: -1, need: s.cfg.hallWood };
  s.structures.push(st);
  sim.structById.set(st.id, st);
  struct[best] = st.id;
  world.food[best] = 0; world.foodCap[best] = 0;
  world.wood[best] = 0; world.woodCap[best] = 0;
  if (world.farm[best] !== 0) { world.farm[best] = 0; s.c.fields--; }
  set.hall = st.id;
  s.c.structVersion++;
}

/** Wood is handed over at a building: the hall being raised, or one's own hut being made a house. */
export function deliverWood(sim: Simulation, a: Agent, st: Structure) {
  const s = sim.s;
  const give = Math.min(a.invWood, st.need);
  if (give <= 0) return;
  a.invWood -= give;
  st.need -= give;
  if (st.need > 0.001) return;
  st.need = 0;
  s.c.structVersion++;
  if (st.kind === 2) {
    const set = sim.settlement(st.settlement);
    if (!(s.c.firsts & 2048)) { s.c.firsts |= 2048; s.events.push({ t: s.tick, type: 'first', s: 'hall', an: set?.leaderName ?? '', bn: set?.name ?? '', x: st.x, y: st.y }); }
    sim.ev({ t: s.tick, type: 'hall', b: st.settlement, s: set?.name ?? '', an: set?.leaderName ?? '', x: st.x, y: st.y });
  } else {
    st.kind = 1;
    addMem(a, { t: s.tick, k: 'house' });
    if (!(s.c.firsts & 512)) { s.c.firsts |= 512; s.events.push({ t: s.tick, type: 'first', s: 'house', a: a.id, an: a.name, x: st.x, y: st.y }); }
    sim.ev({ t: s.tick, type: 'house', a: a.id, an: a.name, x: st.x, y: st.y });
  }
}

// ---------- the palisade ----------
/** Mark out a ring of stakes around everything the settlement has built, leaving up to four gaps as gates. */
function planWall(sim: Simulation, set: Settlement): boolean {
  const s = sim.s;
  const world = s.world;
  const { w, h, biome, wall, enc } = world;
  const m = s.cfg.wallMargin;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  const mine: Structure[] = [];
  for (const st of s.structures) {
    if (st.settlement !== set.id) continue;
    mine.push(st);
    if (st.x < x0) x0 = st.x; if (st.x > x1) x1 = st.x;
    if (st.y < y0) y0 = st.y; if (st.y > y1) y1 = st.y;
  }
  if (mine.length === 0) return false;
  // A working window two tiles wider than the ring on every side, so its rim is certainly outside.
  x0 -= m + 2; y0 -= m + 2; x1 += m + 2; y1 += m + 2;
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
  const inside = new Uint8Array(bw * bh);
  for (const st of mine) {
    for (let dy = -m; dy <= m; dy++) for (let dx = -m; dx <= m; dx++) inside[(st.y + dy - y0) * bw + st.x + dx - x0] = 1;
  }
  // The line runs where open country meets the settlement, and nowhere else. Walk in from the rim of the window over
  // ground that is neither inside nor right beside it: whatever that walk cannot reach is shut in and belongs inside
  // too, and so does ground beside the inside that touches no open country (a notch between two arms of the town).
  const edge = new Uint8Array(bw * bh);
  const free = new Uint8Array(bw * bh);
  const q: number[] = [];
  for (let again = true; again;) {
    again = false;
    edge.fill(0);
    for (let y = 1; y < bh - 1; y++) for (let x = 1; x < bw - 1; x++) {
      const i = y * bw + x;
      if (inside[i]) continue;
      for (let d = 0; d < 9; d++) if (inside[i + (((d / 3) | 0) - 1) * bw + (d % 3) - 1]) { edge[i] = 1; break; }
    }
    free.fill(0);
    q.length = 0;
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) if (x === 0 || y === 0 || x === bw - 1 || y === bh - 1) { free[y * bw + x] = 1; q.push(y * bw + x); }
    for (let k = 0; k < q.length; k++) {
      const i = q[k], x = i % bw, y = (i / bw) | 0;
      const visit = (j: number) => { if (!inside[j] && !edge[j] && !free[j]) { free[j] = 1; q.push(j); } };
      if (x > 0) visit(i - 1); if (x < bw - 1) visit(i + 1); if (y > 0) visit(i - bw); if (y < bh - 1) visit(i + bw);
    }
    for (let y = 1; y < bh - 1; y++) for (let x = 1; x < bw - 1; x++) {
      const i = y * bw + x;
      if (inside[i] || free[i]) continue;
      let open = false;
      if (edge[i]) for (let d = 0; d < 9; d++) if (free[i + (((d / 3) | 0) - 1) * bw + (d % 3) - 1]) { open = true; break; }
      if (!open) { inside[i] = 1; again = true; }
    }
  }
  const onMap = (x: number, y: number) => x >= 1 && y >= 1 && x < w - 1 && y < h - 1;
  const ring: number[] = []; // window indices
  for (let y = 1; y < bh - 1; y++) for (let x = 1; x < bw - 1; x++) {
    const i = y * bw + x;
    if (inside[i]) continue;
    let touch = false;
    for (let dy = -1; dy <= 1 && !touch; dy++) for (let dx = -1; dx <= 1; dx++) if (inside[i + dy * bw + dx]) { touch = true; break; }
    if (!touch) continue;
    const wx = x + x0, wy = y + y0;
    if (!onMap(wx, wy)) continue;
    const j = wy * w + wx;
    if (MOVE_COST[biome[j]] === 0) continue; // water and rock are wall enough
    if (wall[j] !== 0 || enc[j] !== 0) return false; // another settlement's palisade stands in the way
    ring.push(i);
  }
  if (ring.length < 8) return false;
  for (let i = 0; i < bw * bh; i++) {
    if (!inside[i]) continue;
    const wx = (i % bw) + x0, wy = ((i / bw) | 0) + y0;
    if (onMap(wx, wy) && (wall[wy * w + wx] !== 0 || enc[wy * w + wx] !== 0)) return false;
  }
  // Gates: toward each side, the stake furthest that way that has walkable ground both in front and behind.
  const isRing = new Uint8Array(bw * bh);
  for (const i of ring) isRing[i] = 1;
  const cx = set.x - x0, cy = set.y - y0;
  const gates = new Set<number>();
  const walk = (i: number) => { const wx = (i % bw) + x0, wy = ((i / bw) | 0) + y0; return onMap(wx, wy) && MOVE_COST[biome[wy * w + wx]] > 0; };
  for (const [ux, uy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    let best = -1;
    let bv = -Infinity;
    for (const i of ring) {
      if (gates.has(i)) continue;
      const x = i % bw, y = (i / bw) | 0;
      const front = i + uy * bw + ux, back = i - uy * bw - ux;
      if (!inside[back] || !walk(back) || inside[front] || isRing[front] || !walk(front)) continue;
      const v = (x - cx) * ux + (y - cy) * uy - 0.6 * Math.abs((x - cx) * uy) - 0.6 * Math.abs((y - cy) * ux);
      if (v > bv) { bv = v; best = i; }
    }
    if (best >= 0) gates.add(best);
  }
  if (gates.size === 0) return false;
  // No ground may be shut off for good. A stream can cut the inside in two, a gate can open onto a strip of shore that
  // leads nowhere, and the line can seal a beach against the water. So walk in from the rim of the window, and give each
  // piece that walk leaves out a gate of its own: first the pieces inside, then any outside (a postern to the waterside).
  const open = (i: number) => walk(i) && wall[(((i / bw) | 0) + y0) * w + (i % bw) + x0] <= 0;
  const reach = new Uint8Array(bw * bh);
  const fq: number[] = [];
  const land = world.landId[mine[0].y * w + mine[0].x];
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    if (x !== 0 && y !== 0 && x !== bw - 1 && y !== bh - 1) continue;
    const i = y * bw + x;
    if (open(i) && world.landId[(y + y0) * w + x + x0] === land) { reach[i] = 1; fq.push(i); }
  }
  const part = new Uint8Array(bw * bh);
  for (;;) {
    for (let k = 0; k < fq.length; k++) {
      const i = fq[k], x = i % bw, y = (i / bw) | 0;
      const visit = (j: number) => { if (!reach[j] && open(j) && (!isRing[j] || gates.has(j))) { reach[j] = 1; fq.push(j); } };
      if (x > 0) visit(i - 1); if (x < bw - 1) visit(i + 1); if (y > 0) visit(i - bw); if (y < bh - 1) visit(i + bw);
    }
    fq.length = 0;
    let stuck = -1;
    const cut = (i: number) => !reach[i] && !isRing[i] && open(i) && world.landId[(((i / bw) | 0) + y0) * w + (i % bw) + x0] === land;
    for (let i = 0; i < bw * bh; i++) if (inside[i] && cut(i)) { stuck = i; break; }
    if (stuck < 0) for (let i = 0; i < bw * bh; i++) if (cut(i)) { stuck = i; break; }
    if (stuck < 0) break;
    // The piece that tile belongs to, and a stake beside it with open country on another side.
    part.fill(0);
    const pq = [stuck];
    part[stuck] = 1;
    let gate = -1;
    for (let k = 0; k < pq.length && gate < 0; k++) {
      const i = pq[k];
      for (const j of [i - 1, i + 1, i - bw, i + bw]) {
        if (isRing[j] && !gates.has(j)) {
          for (const o of [j - 1, j + 1, j - bw, j + bw]) if (o >= 0 && o < bw * bh && reach[o]) { gate = j; break; }
          if (gate >= 0) break;
        } else if (j >= 0 && j < bw * bh && !part[j] && cut(j)) { part[j] = 1; pq.push(j); }
      }
    }
    if (gate < 0) return false; // ground that would be shut in for good: no palisade here
    gates.add(gate);
    reach[gate] = 1;
    fq.push(gate);
  }
  const tag = set.id + 1;
  let stakes = 0;
  for (const i of ring) {
    const j = (((i / bw) | 0) + y0) * w + (i % bw) + x0;
    if (gates.has(i)) { wall[j] = -tag - GATE; enc[j] = -tag; } else { wall[j] = -tag; stakes++; }
  }
  for (let i = 0; i < bw * bh; i++) {
    if (!inside[i]) continue;
    const wx = (i % bw) + x0, wy = ((i / bw) | 0) + y0;
    if (onMap(wx, wy)) enc[wy * w + wx] = -tag;
  }
  set.wall = 1;
  set.wallLeft = stakes;
  sim.wallPlan.clear();
  s.c.structVersion++;
  sim.ev({ t: s.tick, type: 'wallbegun', b: set.id, s: set.name, an: set.leaderName, n: stakes, x: set.x, y: set.y });
  return true;
}

/** The stakes of this settlement's palisade that are still to be set. Rebuilt from the wall layer when it changes. */
function planOf(sim: Simulation, sid: number): number[] {
  if (sim.wallPlan.size === 0) {
    const wall = sim.s.world.wall;
    for (let j = 0; j < wall.length; j++) {
      const v = wall[j];
      if (!isPlanned(v)) continue;
      const id = -v - 1;
      let l = sim.wallPlan.get(id);
      if (!l) { l = []; sim.wallPlan.set(id, l); }
      l.push(j);
    }
    sim.wallPlan.set(-1, []); // marks the cache as built even when nothing is planned anywhere
  }
  return sim.wallPlan.get(sid) ?? [];
}

/** One stake is driven in. When the last one stands the ground inside is closed. */
export function raiseWall(sim: Simulation, a: Agent, j: number) {
  const s = sim.s;
  const world = s.world;
  const v = world.wall[j];
  if (!isPlanned(v) || a.invWood < s.cfg.wallWood) return;
  const sid = -v - 1;
  a.invWood -= s.cfg.wallWood;
  world.wall[j] = sid + 1;
  world.food[j] = 0; world.foodCap[j] = 0;
  world.wood[j] = 0; world.woodCap[j] = 0;
  if (world.farm[j] !== 0) { world.farm[j] = 0; s.c.fields--; }
  sim.wallPlan.clear();
  computeWater(world);
  s.c.structVersion++;
  const set = sim.settlement(sid);
  if (!set) return;
  set.wallLeft--;
  if (set.wallLeft > 0) return;
  // Closed. From now on the ground inside is this settlement's own.
  let stakes = 0;
  const { wall, enc } = world;
  for (let i = 0; i < enc.length; i++) { if (enc[i] === -(sid + 1)) enc[i] = sid + 1; if (wall[i] === sid + 1) stakes++; }
  set.wall = 2;
  set.wallLeft = 0;
  rebuildWars(sim);
  if (!(s.c.firsts & 4096)) { s.c.firsts |= 4096; s.events.push({ t: s.tick, type: 'first', s: 'wall', bn: set.name, n: stakes, x: set.x, y: set.y }); }
  sim.ev({ t: s.tick, type: 'walled', b: set.id, s: set.name, an: set.leaderName, n: stakes, x: set.x, y: set.y });
}

/** A settlement is gone. Its palisade passes to the settlement it grew into, or is left to fall. */
export function passWalls(sim: Simulation, from: Settlement, to: Settlement | undefined) {
  if (from.wall === 0) return;
  const world = sim.s.world;
  const { wall, enc } = world;
  const a = from.id + 1, b = to ? to.id + 1 : 0;
  for (let i = 0; i < wall.length; i++) {
    const v = wall[i];
    if (v !== 0 && ownerOf(v) === from.id) wall[i] = !to ? 0 : v > 0 ? b : isGate(v) ? -b - GATE : -b;
    if (enc[i] === a) enc[i] = b; else if (enc[i] === -a) enc[i] = -b;
  }
  if (to) {
    to.wallLeft += from.wallLeft;
    to.wall = to.wallLeft > 0 ? 1 : 2;
  } else computeWater(world);
  from.wall = 0; from.wallLeft = 0;
  sim.wallPlan.clear();
  sim.s.c.structVersion++;
}

// ---------- work for the settlement ----------
export interface Job { tile: number; id: number; min: number }
const job: Job = { tile: -1, id: -1, min: 0 };

/** Something this person could carry wood to: their own hut being made a house, the hall being raised, the nearest stake to set. */
export function findWork(sim: Simulation, a: Agent, home: Structure, set: Settlement | undefined): Job | undefined {
  const s = sim.s;
  const w = s.world.w;
  if (home.kind === 0 && home.need > 0 && home.owners.indexOf(a.id) >= 0) { job.tile = home.y * w + home.x; job.id = home.id; job.min = 1; return job; }
  if (!set) return undefined;
  if (set.hall >= 0) {
    const st = sim.structById.get(set.hall);
    if (st && st.need > 0) { job.tile = st.y * w + st.x; job.id = st.id; job.min = 1; return job; }
  }
  if (set.wall === 1) {
    const plan = planOf(sim, set.id);
    let best = -1;
    let bd = 1e9;
    for (const j of plan) {
      const d = cheb(a.x, a.y, j % w, (j / w) | 0);
      if (d < bd) { bd = d; best = j; }
    }
    if (best >= 0) { job.tile = best; job.id = -1; job.min = s.cfg.wallWood; return job; }
  }
  return undefined;
}

// ---------- tribute ----------
/** Where a subject's food is owed: the lord's hall, or the lord's leader's own hut until there is one. */
export function tributeDest(sim: Simulation, set: Settlement): Structure | undefined {
  const lord = sim.settlement(set.lord);
  if (!lord || lord.ended >= 0) return undefined;
  const hall = hallOf(sim, lord);
  if (hall) return hall;
  const ruler = sim.byId.get(lord.leader);
  return ruler && ruler.home >= 0 ? sim.structById.get(ruler.home) : undefined;
}

/** Food handed over at the lord's store. Those who carry it think less of the lord for it. */
export function payTribute(sim: Simulation, a: Agent, set: Settlement, dest: Structure, room: number) {
  const s = sim.s;
  const amt = Math.max(0, Math.min(a.invFood - 1, set.due, room));
  if (amt <= 0) return;
  a.invFood -= amt;
  dest.food += amt;
  set.due -= amt;
  set.paid += amt;
  s.c.tribute += amt;
  const lord = sim.settlement(set.lord);
  if (!lord) return;
  if (lord.leader >= 0) addRel(a, lord.leader, -0.05);
  let f = feudOf(sim, set.id, lord.id);
  if (!f) { f = { a: Math.min(set.id, lord.id), b: Math.max(set.id, lord.id), h: 0, war: -1, dead: 0, da: 0, db: 0 }; s.feuds.push(f); }
  f.h = Math.min(s.cfg.feudMax, f.h + amt * s.cfg.tributeGrudge);
}

// ---------- submission ----------
/** After a death in a war: a side that has lost far more than it has killed gives in, if the other side has a leader to give in to. */
export function checkSubmit(sim: Simulation, f: Feud) {
  const s = sim.s;
  const cfg = s.cfg;
  if (cfg.society <= 0 || f.war < 0) return;
  const A = sim.settlement(rootOf(sim, f.a)), B = sim.settlement(rootOf(sim, f.b));
  if (!A || !B || A === B || A.ended >= 0 || B.ended >= 0) return;
  const aLoses = f.da >= f.db;
  const loser = aLoses ? A : B, winner = aLoses ? B : A;
  const dl = aLoses ? f.da : f.db, dw = aLoses ? f.db : f.da;
  if (dl < cfg.submitDead || dl < cfg.submitRatio * Math.max(1, dw) || winner.leader < 0) return;
  // Captives the losing side took from the winners go home.
  for (const c of s.agents) {
    if (!c.alive || c.master < 0) continue;
    if (rootOf(sim, c.from) === winner.id && rootOf(sim, settlementOf(sim, c)) === loser.id) free(sim, c, 'peace');
  }
  const dead = f.dead;
  for (const v of s.settlements) if (v.ended < 0 && v.lord === loser.id) v.lord = winner.id;
  loser.lord = winner.id;
  loser.due = 0;
  for (const g of s.feuds) {
    if (g.war < 0 || rootOf(sim, g.a) !== rootOf(sim, g.b)) continue;
    g.war = -1;
    g.h = Math.min(g.h, cfg.peaceThreshold * 0.5);
  }
  rebuildWars(sim);
  s.c.structVersion++;
  const realm = 1 + subjectsOf(sim, winner.id).length;
  if (!(s.c.firsts & 8192)) { s.c.firsts |= 8192; s.events.push({ t: s.tick, type: 'first', s: 'realm', an: winner.leaderName, bn: winner.name, x: winner.x, y: winner.y }); }
  sim.ev({ t: s.tick, type: 'submit', a: winner.leader, an: winner.leaderName, b: loser.id, s: loser.name, bn: winner.name, n: dead, x: loser.x, y: loser.y });
  if (realm >= 3) sim.ev({ t: s.tick, type: 'realm', a: winner.leader, an: winner.leaderName, b: winner.id, s: winner.name, n: realm, x: winner.x, y: winner.y });
}

// ---------- captives ----------
/** Could this blow end with the struck person taken alive? Only an enemy in a war, by someone with a home to take them to. */
export function canCapture(sim: Simulation, a: Agent, t: Agent, war: boolean): boolean {
  const cfg = sim.s.cfg;
  if (cfg.society <= 0 || !war || a.master >= 0 || t.master >= 0 || a.home < 0) return false;
  if (t.health <= 0 || t.health >= cfg.captureHealth) return false;
  for (const g of a.grudge) if (g.id === t.id && g.b === 1) return false; // blood is not settled this way
  return rnd(sim.s.rng) < cfg.captureChance * (1 - cfg.creedFree * follows(a, Creed.Free));
}

export function capture(sim: Simulation, a: Agent, t: Agent) {
  const s = sim.s;
  const from = settlementOf(sim, t);
  // Someone carried off is lost to their side as surely as someone killed.
  const fought = warFeud(sim, settlementOf(sim, a), from);
  if (fought) { if (rootOf(sim, fought.a) === rootOf(sim, from)) fought.da++; else fought.db++; }
  const old = t.home >= 0 ? sim.structById.get(t.home) : undefined;
  if (old) { const k = old.owners.indexOf(t.id); if (k >= 0) old.owners.splice(k, 1); }
  t.home = a.home;
  t.master = a.id;
  t.held = s.tick;
  t.from = from;
  t.fleeAt = s.tick + s.cfg.escapeRestDays * s.cfg.ticksPerDay;
  t.act = Act.Idle;
  t.path.length = 0;
  t.foe = -1;
  if (!t.controlled) t.nextThink = s.tick + 1;
  const k = a.grudge.findIndex((g) => g.id === t.id);
  if (k >= 0) a.grudge.splice(k, 1);
  addMem(t, { t: s.tick, k: 'captured', id: a.id });
  addMem(a, { t: s.tick, k: 'captor', id: t.id });
  // Their family know who holds them.
  for (const id of [t.partner, t.mother, t.father, ...t.children]) {
    const q = sim.byId.get(id);
    if (!q || q === a) continue;
    addGrudge(q, a.id, false);
    addRel(q, a.id, -0.5);
    addMem(q, { t: s.tick, k: 'taken', id: t.id });
  }
  s.c.captured++;
  const name = sim.settlement(from)?.name ?? '';
  if (!(s.c.firsts & 1024)) { s.c.firsts |= 1024; s.events.push({ t: s.tick, type: 'first', s: 'captive', a: a.id, an: a.name, b: t.id, bn: t.name, x: t.x, y: t.y }); }
  sim.ev({ t: s.tick, type: 'captive', a: a.id, an: a.name, b: t.id, bn: t.name, s: name, x: t.x, y: t.y });
  if (fought) checkSubmit(sim, fought);
}

/** why: escaped, served (their years are done), creed (the master was told to), peace (their people won), nomaster. */
export function free(sim: Simulation, t: Agent, why: string) {
  const s = sim.s;
  if (t.master < 0) return;
  const master = s.people.get(t.master)?.name ?? '';
  t.master = -1;
  t.held = 0;
  // Those let go where they are may stay on as one of the settlement; the rest have no home there.
  if (why !== 'served' && why !== 'creed') t.home = -1;
  t.from = -1;
  if (t.act === Act.Escape) { t.act = Act.Idle; t.path.length = 0; }
  if (!t.controlled) t.nextThink = s.tick + 1;
  addMem(t, { t: s.tick, k: 'freed', s: why });
  sim.ev({ t: s.tick, type: 'freed', a: t.id, an: t.name, bn: master, s: why, x: t.x, y: t.y });
}

/** Is anyone of the household's settlement, grown and free, close enough to see this captive? */
export function watched(sim: Simulation, t: Agent, reach: number): boolean {
  const s = sim.s;
  const home = sim.structById.get(t.home);
  const sid = home ? home.settlement : -1;
  let seen = false;
  sim.near(t.x, t.y, reach, (o) => {
    if (seen || o === t || o.master >= 0 || o.act === Act.Sleep || !isAdult(s.cfg, o, s.tick)) return;
    if (o.id === t.master || o.home === t.home || (sid >= 0 && settlementOf(sim, o) === sid)) seen = true;
  });
  return seen;
}

/** Once a day for someone held: they follow the household, pass to whoever heads it, and are let go when their time is served. */
export function dailyCaptive(sim: Simulation, t: Agent) {
  const s = sim.s;
  const cfg = s.cfg;
  let m = sim.byId.get(t.master);
  if (m && m.home >= 0 && m.master < 0) t.home = m.home; // the household moved
  else {
    m = undefined;
    const home = t.home >= 0 ? sim.structById.get(t.home) : undefined;
    if (home) for (const id of home.owners) { const o = sim.byId.get(id); if (o && o.master < 0 && isAdult(cfg, o, s.tick)) { m = o; break; } }
    if (!m) { free(sim, t, 'nomaster'); return; }
    t.master = m.id;
  }
  const home = sim.structById.get(t.home);
  if (!home) { free(sim, t, 'nomaster'); return; }
  if (cheb(t.x, t.y, home.x, home.y) > cfg.escapeDist) { free(sim, t, 'escaped'); return; }
  if (s.tick - t.held >= cfg.captiveYears * ticksPerYear(cfg)) { free(sim, t, 'served'); return; }
  const told = follows(m, Creed.Free);
  if (told > 0 && rnd(s.rng) < told * 0.2) free(sim, t, 'creed');
}
