// Making things. There is no list of inventions anywhere in this file.
//
// What is written down is a small physics: eight raw materials, each a vector of properties (hardness, toughness,
// flexibility...), and five things a person can do to them (work one with another, bind, weave, hollow, heat).
// Each operation is a rule from the properties going in to the properties coming out. A made thing is a tree of
// those operations, and what it is good for is computed from its final properties by `usesOf`. People try trees
// at random or by altering one they know, keep what works better than what they hold, and teach it.
// An axe, a spear, a fired pot or smelted metal exist in a world only if someone there stumbled on the tree.
import type { Agent, Item, Recipe } from '../core/state';
import type { SimConfig } from '../core/config';
import { carryOf } from '../agents/genome';
import { hash2, rint, rnd } from '../core/rng';
import type { Simulation } from '../sim';
import { addMem } from '../agents/memory';
import { Biome } from '../world/world';
import { valueNoise } from '../world/noise';

export const enum M { Wood, Stone, Fibre, Clay, Bone, Hide, Sinew, Ore }
export const M_COUNT = 8;
const M_CODE = 'wsfcbhno';
export const M_NAMES = ['wood', 'stone', 'plant fibre', 'clay', 'bone', 'hide', 'sinew', 'ore'];

export const enum P { Hard, Tough, Flex, Mass, Edge, Len, Tens, Hold, Seal, Heat, Cover, Plastic, Fuel, Ore }
export const P_COUNT = 14;

/** What a thing can be used for. Each is a number computed from its properties. */
export const enum U { Cut, Hunt, Strike, Dig, Carry, Store, Warm, Cook }
export const U_COUNT = 8;
export const U_NAMES = ['cutting', 'hunting', 'striking', 'digging', 'carrying', 'storing food', 'keeping warm', 'cooking'];

//                hard tough flex  mass  edge  len   tens  hold  seal  heat  cover plast fuel  ore
const BASE: number[][] = [
  /* wood  */ [0.35, 0.70, 0.30, 0.30, 0.00, 0.80, 0.15, 0, 0.30, 0.20, 0.00, 0.00, 0.55, 0],
  /* stone */ [0.80, 0.35, 0.00, 0.80, 0.05, 0.15, 0.00, 0, 0.90, 0.80, 0.00, 0.00, 0.00, 0],
  /* fibre */ [0.05, 0.50, 0.95, 0.05, 0.00, 0.50, 0.45, 0, 0.00, 0.10, 0.20, 0.00, 0.35, 0],
  /* clay  */ [0.10, 0.20, 0.00, 0.60, 0.00, 0.10, 0.00, 0, 0.20, 0.50, 0.00, 0.95, 0.00, 0],
  /* bone  */ [0.55, 0.50, 0.10, 0.25, 0.10, 0.30, 0.00, 0, 0.50, 0.30, 0.00, 0.00, 0.00, 0],
  /* hide  */ [0.10, 0.70, 0.80, 0.20, 0.00, 0.50, 0.40, 0, 0.50, 0.15, 0.80, 0.00, 0.00, 0],
  /* sinew */ [0.05, 0.80, 0.90, 0.02, 0.00, 0.40, 0.90, 0, 0.00, 0.10, 0.00, 0.00, 0.00, 0],
  /* ore   */ [0.60, 0.30, 0.00, 0.90, 0.00, 0.10, 0.00, 0, 0.90, 0.70, 0.00, 0.00, 0.00, 0.7],
];

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** The properties of a raw material before any regional difference. */
export const baseMaterial = (m: number): number[] => BASE[m].slice();

/**
 * The properties of a raw material where it is picked up. Stone, wood, fibre and ore differ from region to region:
 * one valley has brittle stone that fractures to an edge, another has tough stone that can only be ground.
 */
export function materialAt(seed: number, m: number, x: number, y: number): number[] {
  const p = BASE[m].slice();
  const n1 = valueNoise(seed + 401 + m * 7, x / 40, y / 40) - 0.5, n2 = valueNoise(seed + 409 + m * 7, x / 40, y / 40) - 0.5;
  if (m === M.Stone) { p[P.Hard] = clamp01(p[P.Hard] + n1 * 0.3); p[P.Tough] = clamp01(p[P.Tough] + n2 * 0.5); }
  else if (m === M.Wood) { p[P.Hard] = clamp01(p[P.Hard] + n1 * 0.2); p[P.Tough] = clamp01(p[P.Tough] + n2 * 0.2); }
  else if (m === M.Fibre) p[P.Tens] = clamp01(p[P.Tens] + n1 * 0.3);
  else if (m === M.Ore) p[P.Ore] = clamp01(0.7 + n1 * 0.6);
  return p;
}

// ---------- recipes: trees of operations ----------
/** op 0 is a raw material (m); S work, B bind, W weave, M hollow, H heat. */
export interface Node { op: string; m: number; k: Node[] }

export function parse(code: string): Node {
  let i = 0;
  const read = (): Node => {
    const c = code[i++];
    if (code[i] !== '(') return { op: '', m: M_CODE.indexOf(c), k: [] };
    i++;
    const k: Node[] = [];
    while (code[i] !== ')') { k.push(read()); if (code[i] === ',') i++; }
    i++;
    return { op: c, m: -1, k };
  };
  return read();
}

export const codeOf = (n: Node): string => (n.op === '' ? M_CODE[n.m] : `${n.op}(${n.k.map(codeOf).join(',')})`);
export const sizeOf = (n: Node): number => 1 + n.k.reduce((s, c) => s + sizeOf(c), 0);

function leaves(n: Node, out: Node[]) { if (n.op === '') out.push(n); else for (const c of n.k) leaves(c, out); }

/** The rules. Each takes the properties going in and gives the properties coming out, or null if nothing comes of it. */
function apply(op: string, k: number[][]): number[] | null {
  const x = k[0];
  const r = x.slice();
  switch (op) {
    case 'S': { // work x with y: knap, carve or grind
      const y = k[1];
      if (!y || k.length !== 2) return null;
      if (x[P.Flex] > 0.6 || x[P.Plastic] > 0.5) return null; // nothing to sharpen in cord or wet clay
      if (y[P.Hard] < x[P.Hard] * 0.8) return null; // the tool must be about as hard as the work
      let e: number;
      if (x[P.Hard] > 0.5 && x[P.Tough] < 0.5) e = x[P.Hard] * (1 - x[P.Tough]) * 1.6; // hard and brittle: it fractures to an edge
      else e = x[P.Hard] * Math.min(1, Math.max(y[P.Edge], (0.7 * y[P.Hard]) / Math.max(0.01, x[P.Hard])) + 0.3 * Math.max(0, x[P.Tough] - 0.5)); // tough: carved or ground
      r[P.Edge] = clamp01(Math.max(x[P.Edge], e));
      r[P.Mass] = x[P.Mass] * 0.8;
      return r;
    }
    case 'B': { // bind a head to a shaft, with or without a lashing
      const shaft = k[1], lash = k[2];
      if (!shaft || k.length > 3) return null;
      if (x[P.Flex] > 0.6 || x[P.Len] > 0.35) return null; // the head: short and solid
      if (shaft[P.Flex] > 0.6 || shaft[P.Len] < 0.6 || shaft[P.Mass] > 0.5) return null; // the shaft: long, stiff, light enough to swing
      if (lash && lash[P.Flex] < 0.6) return null;
      const joint = lash ? Math.min(1, 0.25 + lash[P.Tens]) : 0.25; // without a lashing the head is only wedged
      r[P.Len] = clamp01(shaft[P.Len] * (0.35 + 0.65 * joint) + x[P.Len] * 0.2);
      r[P.Mass] = clamp01(x[P.Mass] + shaft[P.Mass] * 0.5);
      r[P.Tough] = Math.min(x[P.Tough], shaft[P.Tough]) * (0.6 + 0.4 * joint);
      r[P.Hold] = 0; r[P.Cover] = 0; r[P.Fuel] = 0; r[P.Plastic] = 0;
      return r;
    }
    case 'W': // twist or weave something pliable: cord, cloth, basket
      if (k.length !== 1 || x[P.Flex] < 0.6 || x[P.Hold] > 0.2) return null; // loose strands only: what is already woven or sewn cannot be woven again
      r[P.Tens] = clamp01(x[P.Tens] * 1.5);
      r[P.Cover] = clamp01(x[P.Cover] + 0.3 * x[P.Flex]);
      r[P.Hold] = Math.max(x[P.Hold], 0.3 + 0.4 * x[P.Tough]);
      return r;
    case 'M': // shape something hollow: wet clay into a bowl, a hide into a bag
      if (k.length !== 1) return null;
      if (x[P.Plastic] >= 0.5) { if (x[P.Hold] > 0.2) return null; r[P.Hold] = 0.7; r[P.Len] = 0.2; return r; }
      if (x[P.Flex] >= 0.6 && x[P.Hold] < 0.6) { r[P.Hold] = clamp01(0.3 + 0.6 * x[P.Cover] + 0.1 * x[P.Tough]); r[P.Cover] = x[P.Cover] * 0.3; return r; } // a bag is as good as the sheet it is gathered from
      return null;
    case 'H': { // heat x over a fuel, optionally inside a vessel
      const fuel = k[1], vessel = k[2];
      if (!fuel || k.length > 3 || fuel[P.Fuel] <= 0.2) return null;
      if (vessel && (vessel[P.Hold] <= 0.3 || vessel[P.Heat] <= 0.7)) return null; // not a vessel, or one the fire destroys
      // A hollow thing that survives the fire keeps the heat in.
      const t = fuel[P.Fuel] + (vessel ? 0.3 : 0);
      if (x[P.Plastic] >= 0.5) { // clay bakes hard
        if (t < 0.5) return null;
        r[P.Hard] = 0.6; r[P.Tough] = t > 0.8 ? 0.35 : 0.25; r[P.Plastic] = 0; r[P.Seal] = 0.9; r[P.Heat] = 0.9;
        return r;
      }
      if (x[P.Ore] > 0) { // hot enough, the metal runs out of the rock
        if (t < 0.8) return null;
        r[P.Hard] = Math.min(0.95, 0.45 + 0.5 * x[P.Ore]); r[P.Tough] = 0.9; r[P.Mass] = 0.9; r[P.Edge] = 0; r[P.Len] = 0.3; r[P.Heat] = 0.8; r[P.Seal] = 1; r[P.Ore] = 0;
        return r;
      }
      if (x[P.Fuel] > 0.3 && x[P.Flex] < 0.6) { // wood
        if (x[P.Edge] > 0.1) { r[P.Hard] = clamp01(x[P.Hard] + 0.15); r[P.Edge] = clamp01(x[P.Edge] * 1.25); r[P.Tough] = x[P.Tough] - 0.1; r[P.Fuel] = 0; } // a point hardened in the fire
        else if (x[P.Len] < 0.3) return null; // already charred
        else { r[P.Fuel] = clamp01(x[P.Fuel] + 0.3); r[P.Hard] = 0.2; r[P.Tough] = 0.1; r[P.Len] = 0.2; r[P.Mass] = 0.15; } // charred through: it burns hotter
        return r;
      }
      return null; // everything else burns, cracks or spoils
    }
  }
  return null;
}

/** What a thing with these properties is good for. This is the only place where form becomes function. */
export function usesOf(p: number[]): number[] {
  const last = 0.55 + 0.45 * p[P.Tough]; // something that breaks at once is worth less
  const e = p[P.Edge];
  return [
    e * (0.5 + 0.5 * p[P.Hard]) * (0.6 + 0.4 * p[P.Len]) * last,
    e * (0.25 + 0.75 * p[P.Len]) * last,
    clamp01(p[P.Mass] * p[P.Hard] * (0.4 + 0.6 * p[P.Len]) + 0.5 * e * p[P.Len]) * last,
    clamp01(p[P.Hard] * p[P.Len] * (0.5 + 0.5 * e) * p[P.Tough] * 1.6),
    p[P.Hold] * (1 - p[P.Mass]) * (0.4 + 0.6 * p[P.Tough]) * (0.5 + 0.5 * p[P.Flex]),
    p[P.Hold] * p[P.Seal] * (0.5 + 0.5 * p[P.Hard]),
    p[P.Cover] * p[P.Flex] * (0.5 + 0.5 * p[P.Tough]),
    p[P.Hold] * p[P.Heat] * p[P.Seal],
  ];
}

/** Properties of the thing a tree makes from the given raw materials (indexed by M), or null. */
export function evaluate(n: Node, raw: (number[] | null)[]): number[] | null {
  if (n.op === '') return raw[n.m];
  const k: number[][] = [];
  for (const c of n.k) { const p = evaluate(c, raw); if (!p) return null; k.push(p); }
  return apply(n.op, k);
}

// ---------- words: rendered from the tree and the computed properties ----------
function partsOf(n: Node, out: string[]) {
  const add = (w: string) => { if (out.indexOf(w) < 0) out.push(w); };
  if (n.op === '') add(M_NAMES[n.m]);
  else if (n.op === 'S' || n.op === 'M') partsOf(n.k[0], out); // the tool it was worked with is not part of it
  else if (n.op === 'W') { const sub: string[] = []; partsOf(n.k[0], sub); for (const w of sub) add(w.startsWith('woven ') ? w : `woven ${w}`); }
  else if (n.op === 'B') for (const c of n.k) partsOf(c, out);
  else {
    // Heated: what the thing itself is made of has changed. What it was worked with, or burned over, is no part of it.
    const sub: string[] = [];
    partsOf(n.k[0], sub);
    for (const w of sub) add(w === 'clay' ? 'fired clay' : w === 'ore' ? 'metal' : w === 'wood' ? (n.k[0].op === '' ? 'charcoal' : 'fire-hardened wood') : w);
  }
}

const NOUN = [['blade', 'axe'], ['point', 'spear'], ['hammer', 'club'], ['digging tool', 'hoe'], ['bag', 'bag'], ['jar', 'jar'], ['cloak', 'cloak'], ['cooking pot', 'cooking pot']];

/** A name built from what the thing is best at and what it is made of. */
export function nameOf(n: Node, p: number[], u: number[]): string {
  let best = 0;
  for (let k = 1; k < U_COUNT; k++) if (u[k] > u[best]) best = k;
  const parts: string[] = [];
  partsOf(n, parts);
  const made = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0];
  if (u[best] < 0.03) return n.op === '' ? `a piece of ${made}` : `a thing of ${made}`;
  if (n.op === '') return `${made} used for ${U_NAMES[best]}`;
  return `${NOUN[best][p[P.Len] >= 0.5 ? 1 : 0]} of ${made}`;
}

/** The making of it, in words. */
export function howOf(n: Node, top = true): string {
  if (n.op === '') return M_NAMES[n.m];
  const k = n.k.map((c) => howOf(c, false));
  const s = n.op === 'S' ? `${k[0]} worked with ${k[1]}`
    : n.op === 'B' ? `${k[0]} bound to ${k[1]}${k[2] ? ` with ${k[2]}` : ''}`
    : n.op === 'W' ? `woven ${k[0]}`
    : n.op === 'M' ? `${k[0]} shaped hollow`
    : `${k[0]} heated over ${k[1]}${k[2] ? ` inside ${k[2]}` : ''}`;
  return top ? s : `(${s})`;
}

// ---------- where materials are ----------
/** Is this raw material to be had on this tile? */
function hasMaterial(sim: Simulation, m: number, j: number): boolean {
  const wd = sim.s.world;
  const b = wd.biome[j];
  switch (m) {
    case M.Wood: return wd.wood[j] >= 0.5;
    case M.Stone: return b === Biome.Hill || b === Biome.Mountain || b === Biome.River; // outcrops, and cobbles in the river bed
    case M.Fibre: return b === Biome.Grass || b === Biome.Dry;
    case M.Clay: return b > Biome.River && b < Biome.Hill && wd.waterDist[j] <= 1; // banks and shores
    case M.Ore: { const w = wd.w; return (b === Biome.Hill || b === Biome.Mountain) && hash2(sim.s.cfg.seed + 733, (j % w) >> 1, ((j / w) | 0) >> 1) > 0.86; }
  }
  return false;
}

/**
 * The raw materials within reach of this person: for each, its properties where the nearest source is, or null.
 * Bone, hide and sinew come only from animals the person has killed. `at` receives the source tiles.
 */
export function gather(sim: Simulation, a: Agent, at: Int32Array): (number[] | null)[] {
  const s = sim.s;
  const { w, h, landId } = s.world;
  const r = s.cfg.craftReach;
  const land = landId[a.y * w + a.x];
  const dist = [99, 99, 99, 99, 99, 99, 99, 99];
  at.fill(-1);
  for (let y = Math.max(0, a.y - r); y <= Math.min(h - 1, a.y + r); y++) {
    for (let x = Math.max(0, a.x - r); x <= Math.min(w - 1, a.x + r); x++) {
      const j = y * w + x;
      const d = Math.max(Math.abs(x - a.x), Math.abs(y - a.y));
      for (const m of [M.Wood, M.Stone, M.Fibre, M.Clay, M.Ore]) {
        if (d >= dist[m] || !hasMaterial(sim, m, j)) continue;
        if (m !== M.Stone && landId[j] !== land) continue;
        dist[m] = d; at[m] = j;
      }
    }
  }
  const raw: (number[] | null)[] = [];
  for (let m = 0; m < M_COUNT; m++) {
    if (m >= M.Bone && m <= M.Sinew) raw.push(a.stock[m - M.Bone] >= 1 ? BASE[m] : null);
    else raw.push(at[m] >= 0 ? materialAt(s.cfg.seed, m, at[m] % w, (at[m] / w) | 0) : null);
  }
  return raw;
}

// ---------- people and their things ----------
export function recomputeBonus(a: Agent) {
  for (let k = 0; k < U_COUNT; k++) a.bonus[k] = 0;
  for (const it of a.items) for (let k = 0; k < U_COUNT; k++) if (it.u[k] > a.bonus[k]) a.bonus[k] = it.u[k];
}

/** Using a thing wears it. Returns true if it broke. */
export function wear(sim: Simulation, a: Agent, use: number, amount = 1): boolean {
  if (a.bonus[use] <= 0) return false;
  for (let i = 0; i < a.items.length; i++) {
    const it = a.items[i];
    if (it.u[use] < a.bonus[use]) continue;
    it.w -= amount;
    if (it.w > 0) return false;
    a.items.splice(i, 1);
    recomputeBonus(a);
    addMem(a, { t: sim.s.tick, k: 'broke', s: sim.s.recipes[it.r]?.name ?? '' });
    return true;
  }
  return false;
}

const better = (v: number, have: number) => v > have * 1.05 + 0.02;

/** Would this person be better off with a thing of these uses than with what they hold? */
function useful(a: Agent, u: number[]): boolean {
  for (let k = 0; k < U_COUNT; k++) if (better(u[k], a.bonus[k])) return true;
  return false;
}

function keep(sim: Simulation, a: Agent, id: number, p: number[], u: number[]) {
  const cfg = sim.s.cfg;
  a.items.push({ r: id, u, w: Math.max(8, Math.round(cfg.itemLife * (0.2 + p[P.Tough]) * (0.5 + p[P.Hard]))) });
  recomputeBonus(a);
  // Carry only what is the best one has at something.
  for (let i = a.items.length - 1; i >= 0; i--) {
    const it = a.items[i];
    let best = false;
    for (let k = 0; k < U_COUNT && !best; k++) if (it.u[k] > 0 && it.u[k] >= a.bonus[k] && !a.items.some((o, j) => j < i && o.u[k] >= it.u[k])) best = true;
    if (!best) a.items.splice(i, 1);
  }
  while (a.items.length > cfg.itemCap) {
    let wi = 0, wv = Infinity;
    a.items.forEach((it, i) => { const v = Math.max(...it.u); if (v < wv) { wv = v; wi = i; } });
    a.items.splice(wi, 1);
  }
  recomputeBonus(a);
}

export const knowsRecipe = (a: Agent, id: number) => a.rec.indexOf(id) >= 0;

/** A person comes to know how to make something, by working it out or by being shown. */
export function learnRecipe(sim: Simulation, a: Agent, id: number, from?: Agent) {
  if (knowsRecipe(a, id)) return;
  const s = sim.s;
  const rec = s.recipes[id];
  if (a.rec.length >= s.cfg.recipeCap) {
    // A head holds only so much. What goes is the way most outdone by the other ways they know of doing the same job.
    const drop = leastWorth(sim, a, id);
    if (drop < 0) return;
    unlearn(sim, a, drop);
  }
  a.rec.push(id);
  rec.knowers++;
  if (from) addMem(a, { t: s.tick, k: 'shown', id: from.id, s: rec.name });
}

/** Of the ways this person knows and one more: the index of the one least worth knowing, or -1 if it is the new one. */
function leastWorth(sim: Simulation, a: Agent, id: number): number {
  const R = sim.s.recipes;
  const ids = a.rec.concat(id);
  let wi = -1, wr = -1, wv = Infinity;
  for (let i = 0; i < ids.length; i++) {
    const r = R[ids[i]];
    const need = needOf(sim.recipeTree.get(r.id)!);
    let rank = 0; // how many others they know that do the same job better out of nothing more
    for (let j = 0; j < ids.length; j++) {
      if (j === i) continue;
      const o = R[ids[j]];
      if ((needOf(sim.recipeTree.get(o.id)!) & ~need) !== 0) continue; // it takes something this one does not: no substitute where that is lacking
      if (o.u[r.use] > r.val || (o.u[r.use] === r.val && j < i)) rank++;
    }
    if (rank > wr || (rank === wr && r.val < wv)) { wr = rank; wv = r.val; wi = i; }
  }
  return wi === ids.length - 1 ? -1 : wi;
}

/** Is a thing of these uses better at something than anything this person knows how to make from the same materials? */
function advance(sim: Simulation, a: Agent, n: Node, u: number[]): boolean {
  const R = sim.s.recipes;
  const need = needOf(n);
  for (let k = 0; k < U_COUNT; k++) {
    let have = 0;
    for (const id of a.rec) if (R[id].u[k] > have && (needOf(sim.recipeTree.get(id)!) & ~need) === 0) have = R[id].u[k];
    if (better(u[k], have)) return true;
  }
  return false;
}

const NEED = new WeakMap<Node, number>();
/** Which raw materials a tree needs, as a bit per material. */
function needOf(n: Node): number {
  let v = NEED.get(n);
  if (v === undefined) {
    const ls: Node[] = [];
    leaves(n, ls);
    v = 0;
    for (const l of ls) v |= 1 << l.m;
    NEED.set(n, v);
  }
  return v;
}

function unlearn(sim: Simulation, a: Agent, index: number) {
  const rec = sim.s.recipes[a.rec[index]];
  a.rec.splice(index, 1);
  rec.knowers--;
}

/** Someone who knew how to make things has died. What only they knew is gone. */
export function forgetRecipes(sim: Simulation, a: Agent) {
  const s = sim.s;
  for (const id of a.rec) {
    const rec = s.recipes[id];
    if (--rec.knowers === 0 && rec.made >= s.cfg.craftNotable) sim.ev({ t: s.tick, type: 'lostcraft', a: a.id, an: a.name, s: rec.name, n: rec.made, x: a.x, y: a.y });
  }
  a.rec.length = 0;
}

/** `a` may show `b` one way of making things that `b` does not know. */
export function teachRecipe(sim: Simulation, a: Agent, b: Agent, chance: number) {
  if (a.rec.length === 0 || chance <= 0) return;
  const s = sim.s;
  if (s.tick - b.born < s.cfg.learnAge * s.cfg.ticksPerDay * s.cfg.daysPerYear) return; // too young to be shown
  const id = a.rec[rint(s.rng, a.rec.length)];
  if (!knowsRecipe(b, id) && rnd(s.rng) < chance) learnRecipe(sim, b, id, a);
}

const AT = new Int32Array(M_COUNT);

/** Make the thing a tree describes, here, from what is within reach. Returns its uses, or null if it cannot be made. */
function make(sim: Simulation, a: Agent, n: Node): { p: number[]; u: number[] } | null {
  const s = sim.s;
  const raw = gather(sim, a, AT);
  const p = evaluate(n, raw);
  if (!p) return null;
  // What goes into it is used up: wood from the nearest tree, animal parts from what the hunter kept.
  const ls: Node[] = [];
  leaves(n, ls);
  for (const l of ls) {
    if (l.m === M.Wood && AT[M.Wood] >= 0) s.world.wood[AT[M.Wood]] = Math.max(0, s.world.wood[AT[M.Wood]] - s.cfg.craftWood);
    else if (l.m >= M.Bone && l.m <= M.Sinew) a.stock[l.m - M.Bone] = Math.max(0, a.stock[l.m - M.Bone] - 1);
  }
  return { p, u: usesOf(p) };
}

function register(sim: Simulation, a: Agent, n: Node, p: number[], u: number[]): Recipe {
  const s = sim.s;
  const code = codeOf(n);
  let id = sim.recipeByCode.get(code);
  if (id === undefined) {
    id = s.recipes.length;
    let best = 0;
    for (let k = 1; k < U_COUNT; k++) if (u[k] > u[best]) best = k;
    s.recipes.push({ id, code, name: nameOf(n, p, u), how: howOf(n), t: s.tick, by: a.id, byName: a.name, knowers: 0, made: 0, use: best, val: u[best], u: u.slice() });
    sim.recipeByCode.set(code, id);
    sim.recipeTree.set(id, n);
  }
  return s.recipes[id];
}

/** One of the materials at hand. A material this person has never made anything of draws the hand more. */
function randomLeaf(sim: Simulation, raw: (number[] | null)[], used: number): Node | null {
  const have: number[] = [];
  for (let m = 0; m < M_COUNT; m++) if (raw[m]) { have.push(m); if (!(used & (1 << m))) have.push(m, m); }
  return have.length ? { op: '', m: have[rint(sim.s.rng, have.length)], k: [] } : null;
}

const OPS = 'SBWMH';
const ARITY = [2, 3, 1, 1, 3];

/** A tree to try: something new from what is at hand, or a change to something this person already knows how to make. */
function propose(sim: Simulation, a: Agent, raw: (number[] | null)[]): Node | null {
  const rng = sim.s.rng;
  let used = 0;
  for (const id of a.rec) { const t = sim.recipeTree.get(id); if (t) used |= needOf(t); }
  const leaf = () => randomLeaf(sim, raw, used);
  const known = a.rec.length > 0 ? sim.recipeTree.get(a.rec[rint(rng, a.rec.length)]) : undefined;
  const wrap = (base: Node | null): Node | null => {
    const o = rint(rng, OPS.length);
    let n = ARITY[o];
    if (n === 3 && rnd(rng) < 0.5) n = 2; // the lashing, or the vessel, is optional
    const at = base ? rint(rng, n) : -1;
    const k: Node[] = [];
    for (let i = 0; i < n; i++) { const c = i === at ? base : leaf(); if (!c) return null; k.push(c); }
    return { op: OPS[o], m: -1, k };
  };
  if (!known || rnd(rng) < 0.3) return rnd(rng) < 0.25 ? leaf() : wrap(null);
  const copy = parse(codeOf(known));
  const r = rnd(rng);
  if (r < 0.5) return wrap(copy); // do one more thing to it, or use it in making something else
  const ls: Node[] = [];
  leaves(copy, ls);
  const target = ls[rint(rng, ls.length)];
  if (r < 0.8) { const l = leaf(); if (!l) return null; target.m = l.m; return copy; } // the same thing in another material
  const other = sim.recipeTree.get(a.rec[rint(rng, a.rec.length)]); // put one known thing in place of a raw material in another
  if (!other || other.op === '') return null;
  const sub = parse(codeOf(other));
  target.op = sub.op; target.m = -1; target.k = sub.k;
  return copy;
}

/** An hour of trying things. Most attempts come to nothing. */
export function tinker(sim: Simulation, a: Agent) {
  const s = sim.s;
  const cfg = s.cfg;
  s.c.attempts++;
  const raw = gather(sim, a, AT);
  const n = propose(sim, a, raw);
  if (!n || sizeOf(n) > cfg.recipeMaxSize) return;
  const code = codeOf(n);
  const known = sim.recipeByCode.get(code);
  if (known !== undefined && knowsRecipe(a, known)) return;
  const made = make(sim, a, n);
  if (!made || !advance(sim, a, n, made.u)) return;
  // It does something better than anything they have or know how to make. They keep it, and remember how it was made.
  const fresh = known === undefined;
  const rec = register(sim, a, n, made.p, made.u);
  const again = !fresh && rec.knowers === 0;
  rec.made++;
  learnRecipe(sim, a, rec.id);
  keep(sim, a, rec.id, made.p, made.u);
  if (!knowsRecipe(a, rec.id)) return;
  addMem(a, { t: s.tick, k: 'invented', s: rec.name });
  if (fresh || again) {
    s.c.inventions++;
    // Has anyone in this world ever made anything better at what it does best?
    let record = false;
    if (made.u[rec.use] > s.c.bestUse[rec.use] * 1.1 + 0.02) { s.c.bestUse[rec.use] = made.u[rec.use]; record = true; }
    sim.ev({ t: s.tick, type: again ? 'reinvention' : 'invention', a: a.id, an: a.name, s: rec.name, bn: rec.how, n: record ? rec.use + 1 : 0, x: a.x, y: a.y });
  }
}

/**
 * The known recipe this person most wants to make now out of what is within reach.
 * -1 if they want for nothing they know how to make, -2 if they do but the materials are not here.
 */
export function wantToMake(sim: Simulation, a: Agent): number {
  const recipes = sim.s.recipes;
  const worth = sim.s.cfg.craftWorth;
  let any = false;
  for (let i = 0; i < a.rec.length && !any; i++) {
    const u = recipes[a.rec[i]].u;
    for (let k = 0; k < U_COUNT; k++) if (u[k] - a.bonus[k] >= worth) { any = true; break; }
  }
  if (!any) return -1;
  const raw = gather(sim, a, AT);
  let have = 0;
  for (let m = 0; m < M_COUNT; m++) if (raw[m]) have |= 1 << m;
  let best = -2;
  let bv = 0;
  for (const id of a.rec) {
    const n = sim.recipeTree.get(id);
    if (!n || (needOf(n) & ~have) !== 0) continue;
    const u = recipes[id].u;
    for (let k = 0; k < U_COUNT; k++) if (u[k] - a.bonus[k] >= worth && u[k] - a.bonus[k] > bv) { bv = u[k] - a.bonus[k]; best = id; }
  }
  return best;
}

/** Make a known thing. Returns false if it could not be made here, or was no better than what they hold. */
export function craft(sim: Simulation, a: Agent, id: number): boolean {
  const n = sim.recipeTree.get(id);
  if (!n || !knowsRecipe(a, id)) return false;
  const made = make(sim, a, n);
  if (!made || !useful(a, made.u)) return false;
  sim.s.recipes[id].made++;
  sim.s.c.crafted++;
  keep(sim, a, id, made.p, made.u);
  return true;
}

/** How much this person can carry, and how far a meal goes for them, given what they own. */
export const carryCap = (cfg: SimConfig, a: Agent) => carryOf(cfg, a.genes) * (1 + cfg.useCarry * a.bonus[U.Carry]);
export const mealOf = (cfg: SimConfig, a: Agent) => cfg.mealValue * (1 + cfg.useCook * a.bonus[U.Cook]);

/** What a kill leaves the hunter besides meat. */
export function takeParts(sim: Simulation, a: Agent) {
  for (let k = 0; k < 3; k++) a.stock[k] = Math.min(sim.s.cfg.stockCap, a.stock[k] + 1);
}

/** Things carried and worn wear out with the days. */
export function dailyWear(sim: Simulation, a: Agent) {
  if (a.items.length === 0) return;
  const d = sim.s.cfg.dailyWear;
  let broke = false;
  for (let i = a.items.length - 1; i >= 0; i--) {
    const it = a.items[i];
    let inUse = false;
    for (const k of [U.Carry, U.Store, U.Warm, U.Cook]) if (it.u[k] > 0 && it.u[k] >= a.bonus[k]) inUse = true;
    if (!inUse) continue;
    it.w -= d;
    if (it.w <= 0) { a.items.splice(i, 1); broke = true; addMem(a, { t: sim.s.tick, k: 'broke', s: sim.s.recipes[it.r]?.name ?? '' }); }
  }
  if (broke) recomputeBonus(a);
}

export type { Item };
