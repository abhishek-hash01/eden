import { ticksPerYear } from '../core/config';
import type { Agent, Settlement, Structure } from '../core/state';
import { rnd } from '../core/rng';
import { Biome, FOOD_CAP, WOOD_CAP } from '../world/world';
import type { Simulation } from '../sim';
import { placeName } from '../agents/names';
import { addMem } from '../agents/memory';
import { cheb, isAdult } from '../agents/relations';
import { rebuildWars } from './conflict';
import { passWalls, updateRule } from './society';
import { hasScience, Science } from './era';

/** How much food a hut can keep. It holds more if someone living there owns something good for storing food. */
export function storeCap(sim: Simulation, st: Structure): number {
  const cfg = sim.s.cfg;
  if (st.kind === 2) return cfg.hallStore;
  let best = 0;
  for (const id of st.owners) { const o = sim.byId.get(id); if (o && o.bonus[5] > best) best = o.bonus[5]; } // U.Store
  const ceramics = hasScience(sim.s, Science.Ceramics) ? 1.15 : 1;
  return cfg.hutStore * (st.kind === 1 ? cfg.houseStore : 1) * (1 + cfg.useStore * best) * ceramics;
}

const BUILDABLE = (b: number) => b === Biome.Grass || b === Biome.Forest || b === Biome.Dry || b === Biome.Sand || b === Biome.Tundra;

/**
 * Where would this person build? Near their parents' home if they have one (kin stay close),
 * otherwise where they stand; close to water, near but not touching other huts.
 */
export function pickHutSite(sim: Simulation, a: Agent): number {
  const s = sim.s;
  const { w, h, biome, struct, waterDist, landId, wall } = s.world;
  let ax = a.x, ay = a.y;
  const parentHome = a.home >= 0 ? sim.structById.get(a.home) : undefined;
  if (parentHome && cheb(a.x, a.y, parentHome.x, parentHome.y) <= 25) { ax = parentHome.x; ay = parentHome.y; }
  else if (a.partner >= 0) {
    const p = sim.byId.get(a.partner);
    const ph = p && p.home >= 0 ? sim.structById.get(p.home) : undefined;
    if (ph && cheb(a.x, a.y, ph.x, ph.y) <= 25) { ax = ph.x; ay = ph.y; }
  }
  const land = landId[a.y * w + a.x];
  const R = 6;
  let best = -1;
  let bv = -Infinity;
  for (let y = Math.max(1, ay - R); y <= Math.min(h - 2, ay + R); y++) {
    for (let x = Math.max(1, ax - R); x <= Math.min(w - 2, ax + R); x++) {
      const j = y * w + x;
      if (struct[j] !== -1 || wall[j] !== 0 || landId[j] !== land || !BUILDABLE(biome[j])) continue; // never on the line of a palisade or in a gate
      let near = 0;
      let touching = 0;
      for (let dy = -3; dy <= 3; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
          const k = j + dy * w + dx;
          if (k < 0 || k >= w * h || struct[k] === -1) continue;
          near++;
          if (dx >= -1 && dx <= 1 && dy >= -1 && dy <= 1) touching++;
        }
      }
      const v = -0.3 * cheb(x, y, ax, ay) + 0.5 * Math.min(near, 4) - 1.2 * touching - 0.4 * Math.min(waterDist[j], 20) + 0.5 * rnd(s.rng);
      if (v > bv) { bv = v; best = j; }
    }
  }
  return best;
}

export function buildHut(sim: Simulation, a: Agent, tile: number) {
  const s = sim.s;
  const world = s.world;
  const owners = [a.id];
  const hut: Structure = { id: s.c.nextStruct++, kind: 0, x: tile % world.w, y: (tile / world.w) | 0, owners, food: 0, built: s.tick, settlement: -1, emptySince: -1, need: 0 };
  s.structures.push(hut);
  sim.structById.set(hut.id, hut);
  world.struct[tile] = hut.id;
  world.food[tile] = 0; world.foodCap[tile] = 0;
  world.wood[tile] = 0; world.woodCap[tile] = 0;
  a.invWood = Math.max(0, a.invWood - s.cfg.hutWoodCost);
  a.home = hut.id;
  const p = a.partner >= 0 ? sim.byId.get(a.partner) : undefined;
  if (p) { p.home = hut.id; owners.push(p.id); }
  // Dependent children move with their parents.
  for (const cid of a.children) {
    const c = sim.byId.get(cid);
    if (c && !isAdult(s.cfg, c, s.tick)) c.home = hut.id;
  }
  s.c.structVersion++;
  addMem(a, { t: s.tick, k: 'hut' });
  sim.ev({ t: s.tick, type: 'hut', a: a.id, an: a.name, x: hut.x, y: hut.y });
}

/** A new couple shares one roof: whoever owns a home takes the other in. */
export function joinHome(sim: Simulation, a: Agent, b: Agent) {
  const ha = a.home >= 0 ? sim.structById.get(a.home) : undefined;
  const hb = b.home >= 0 ? sim.structById.get(b.home) : undefined;
  const ownsA = ha !== undefined && ha.owners.indexOf(a.id) >= 0;
  const ownsB = hb !== undefined && hb.owners.indexOf(b.id) >= 0;
  if (ownsA && (!ownsB || ha!.food >= hb!.food)) {
    if (ownsB) leaveHome(sim, b);
    b.home = ha!.id; ha!.owners.push(b.id);
  } else if (ownsB) {
    if (ownsA) leaveHome(sim, a);
    a.home = hb!.id; hb!.owners.push(a.id);
  }
}

export function leaveHome(sim: Simulation, a: Agent) {
  const h = sim.structById.get(a.home);
  if (h) {
    const k = h.owners.indexOf(a.id);
    if (k >= 0) h.owners.splice(k, 1);
  }
  a.home = -1;
}

export function removeStructure(sim: Simulation, st: Structure) {
  const s = sim.s;
  const world = s.world;
  const tile = st.y * world.w + st.x;
  world.struct[tile] = -1;
  world.foodCap[tile] = FOOD_CAP[world.biome[tile]] * world.fert[tile] * (st.x >= world.w / 2 ? s.cfg.eastFertility : 1);
  world.woodCap[tile] = WOOD_CAP[world.biome[tile]] * (0.5 + 0.5 * world.fert[tile]);
  const k = s.structures.indexOf(st);
  if (k >= 0) s.structures.splice(k, 1);
  sim.structById.delete(st.id);
  for (const a of s.agents) if (a.home === st.id) a.home = -1;
  s.c.structVersion++;
}

/**
 * Housekeeping + settlement detection. A settlement is nothing more than a cluster of huts
 * that agents happened to build near each other; this only observes and names what exists.
 */
export function updateSettlements(sim: Simulation) {
  const s = sim.s;
  const cfg = s.cfg;
  const tick = s.tick;
  const residents = new Map<number, Agent[]>();
  for (const a of s.agents) {
    if (a.home < 0) continue;
    let list = residents.get(a.home);
    if (!list) { list = []; residents.set(a.home, list); }
    list.push(a);
  }
  // Empty huts fall into ruin after a year; orphaned huts pass to the eldest adult resident.
  // A hall is nobody's home: it stands as long as the settlement that raised it does.
  const alive = new Set<number>();
  for (const set of s.settlements) if (set.ended < 0) alive.add(set.id);
  for (let k = s.structures.length - 1; k >= 0; k--) {
    const st = s.structures[k];
    const res = residents.get(st.id);
    if (st.kind === 2 && alive.has(st.settlement)) { st.emptySince = -1; continue; }
    if (!res) {
      if (st.emptySince < 0) st.emptySince = tick;
      else if (tick - st.emptySince > ticksPerYear(cfg)) removeStructure(sim, st);
      continue;
    }
    st.emptySince = -1;
    if (st.owners.length === 0) {
      let heir: Agent | undefined;
      for (const r of res) if (r.master < 0 && isAdult(cfg, r, tick) && (!heir || r.born < heir.born)) heir = r;
      if (heir) {
        st.owners.push(heir.id);
        const p = heir.partner >= 0 ? sim.byId.get(heir.partner) : undefined;
        if (p && p.home === st.id) st.owners.push(p.id);
      }
    }
  }

  // Cluster huts (union-find on proximity).
  const huts = s.structures;
  const n = huts.length;
  const parent = new Int32Array(n);
  for (let i = 0; i < n; i++) parent[i] = i;
  const find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const link = cfg.settlementLinkDist;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (cheb(huts[i].x, huts[i].y, huts[j].x, huts[j].y) <= link) {
        const a = find(i), b = find(j);
        if (a !== b) parent[b] = a;
      }
    }
  }
  const clusters = new Map<number, Structure[]>();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    let c = clusters.get(r);
    if (!c) { c = []; clusters.set(r, c); }
    c.push(huts[i]);
  }
  const groups = [...clusters.values()].sort((a, b) => b.length - a.length || a[0].id - b[0].id);
  // A settlement is founded at settlementMinHuts huts housing settlementMinPop people, and then keeps its identity while anyone
  // still lives in what is left of it, so the record does not flicker around the threshold.
  const prev = new Map<number, number>();
  for (const st of huts) { prev.set(st.id, st.settlement); st.settlement = -1; }
  const live = new Map<number, Settlement>();
  for (const set of s.settlements) if (set.ended < 0) live.set(set.id, set);
  const claimed = new Set<number>();
  const before = s.settlements.length;
  for (const gr of groups) {
    let cx = 0, cy = 0, pop = 0;
    for (const st of gr) { cx += st.x; cy += st.y; pop += residents.get(st.id)?.length ?? 0; }
    if (pop === 0) continue;
    const tally = new Map<number, number>();
    for (const st of gr) { const sid = prev.get(st.id)!; if (sid >= 0) tally.set(sid, (tally.get(sid) ?? 0) + 1); }
    let id = -1;
    let bestN = 0;
    for (const [sid, cnt] of tally) if (!claimed.has(sid) && live.has(sid) && (cnt > bestN || (cnt === bestN && sid < id))) { bestN = cnt; id = sid; }
    if (id < 0 && (gr.length < cfg.settlementMinHuts || pop < cfg.settlementMinPop)) continue;
    cx = Math.round(cx / gr.length); cy = Math.round(cy / gr.length);
    let set = id >= 0 ? live.get(id) : undefined;
    if (!set) {
      set = { id: s.c.nextSettlement++, name: placeName(s.rng), founded: tick, x: cx, y: cy, huts: 0, pop: 0, peak: 0, ended: -1, leader: -1, leaderName: '', line: 0, lord: -1, hall: -1, wall: 0, wallLeft: 0, due: 0, paid: 0 };
      s.settlements.push(set);
      sim.ev({ t: tick, type: 'founded', b: set.id, x: cx, y: cy, s: set.name, n: pop });
    }
    claimed.add(set.id);
    let homes = 0;
    for (const st of gr) if (st.kind !== 2) homes++;
    set.x = cx; set.y = cy; set.huts = homes; set.pop = pop;
    for (const mark of [25, 50, 100, 200]) if (set.peak < mark && pop >= mark) sim.ev({ t: tick, type: 'grown', b: set.id, x: cx, y: cy, s: set.name, n: mark });
    if (pop > set.peak) set.peak = pop;
    for (const st of gr) st.settlement = set.id;
  }
  let changed = s.settlements.length !== before;
  for (const set of s.settlements) {
    if (set.ended >= 0 || claimed.has(set.id)) continue;
    // Where did its huts go? If they now stand inside another settlement, it was absorbed, not abandoned.
    const into = new Map<number, number>();
    for (const st of huts) if (prev.get(st.id) === set.id && st.settlement >= 0) into.set(st.settlement, (into.get(st.settlement) ?? 0) + 1);
    let host = -1;
    let hostN = 0;
    for (const [sid, cnt] of into) if (cnt > hostN || (cnt === hostN && sid < host)) { hostN = cnt; host = sid; }
    const hostSet = host >= 0 ? s.settlements.find((v) => v.id === host) : undefined;
    set.ended = tick; set.huts = 0; set.pop = 0;
    set.leader = -1; set.leaderName = ''; set.line = 0; set.lord = -1; set.due = 0;
    passWalls(sim, set, hostSet);
    changed = true;
    if (hostSet) sim.ev({ t: tick, type: 'merged', b: hostSet.id, x: hostSet.x, y: hostSet.y, s: set.name, bn: hostSet.name, n: set.peak });
    else sim.ev({ t: tick, type: 'abandoned', b: set.id, x: set.x, y: set.y, s: set.name, n: set.peak });
  }
  if (changed) { s.c.structVersion++; rebuildWars(sim); }
  updateRule(sim);
}
