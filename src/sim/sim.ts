import { DEFAULT_CONFIG, SimConfig, ticksPerYear } from './core/config';
import { rint, rnd, seedRng } from './core/rng';
import { ACT_COUNT, ACT_NAMES, Act, Agent, Animal, Person, Settlement, SimEvent, SimState, Structure, YearStats } from './core/state';
import { subjectsOf, titleOf, yearlyRule } from './systems/society';
import { findPrey, seedAnimals, stepAnimals } from './systems/animals';
import { GENE_COUNT, lifespanYears, maturityYears, randomGenome } from './agents/genome';
import { personName } from './agents/names';
import { decide } from './agents/brain';
import { execute } from './agents/actions';
import { daily, tickNeeds } from './agents/lifecycle';
import { addMem } from './agents/memory';
import { K_COUNT, K_NAMES, forget } from './agents/knowledge';
import { canSow } from './systems/farming';
import { endSickness } from './systems/plague';
import { calendarYear, projectEra, researchYear } from './systems/era';
import { CREED_COUNT, CREED_NAMES, findListener } from './systems/belief';
import { findFoe, hasGrudge, rebuildWars, yearlyFeuds } from './systems/conflict';
import { M_NAMES, Node, U_COUNT, U_NAMES, forgetRecipes, parse, recomputeBonus, wantToMake } from './systems/craft';
import { addRel, ageYears, canConceive, cheb } from './agents/relations';
import { Pathfinder } from './systems/pathfinding';
import { seasonOf, stepVegetation } from './systems/vegetation';
import { updateSettlements } from './systems/structures';
import { Command, applyCommand } from './systems/divine';
import { BIOME_NAMES, Biome, MOVE_COST } from './world/world';
import { generateWorld } from './world/worldgen';

export type { Command } from './systems/divine';

const CELL = 8;
const ROUTINE = new Set(['birth', 'death', 'bond', 'hut', 'stillbirth']);

export interface SpawnOpts {
  x: number; y: number; sex: 0 | 1; genes: number[]; born: number;
  mother: number; father: number; gen: number; home: number;
}

export interface PersonRef { id: number; name: string; alive: boolean; sex: 0 | 1; by: number; dy: number; cause: string }

export interface InspectData {
  id: number;
  name: string;
  sex: 0 | 1;
  alive: boolean;
  age: number;
  cause: string;
  gen: number;
  bornYear: number;
  x: number;
  y: number;
  biome: string;
  full: number; water: number; energy: number; health: number; social: number;
  invFood: number; invWood: number;
  act: number;
  actName: string;
  scores: number[];
  genes: number[];
  lifespan: number;
  maturity: number;
  pregnantDays: number;
  partner: PersonRef | null;
  mother: PersonRef | null;
  father: PersonRef | null;
  children: PersonRef[];
  relations: { ref: PersonRef; a: number; kind: string }[];
  memories: { year: number; k: string; s: string; who: string }[];
  family: { grandparents: PersonRef[]; siblings: PersonRef[]; grandchildren: PersonRef[]; lineage: PersonRef[]; descendants: number; living: number };
  home: { id: number; food: number; settlement: string; kind: number; lord: string } | null;
  /** The settlement this person leads, what that makes them, how many of their family have led it in a row, and who answers to it. */
  leads: { title: string; place: string; line: number; subjects: string[] } | null;
  /** If they are held captive: by whom, for how many years so far, and where they were taken from. */
  captive: { master: PersonRef | null; years: number; from: string } | null;
  /** People this person holds captive. */
  captives: PersonRef[];
  skillForage: number;
  skillBuild: number;
  knows: string[];
  /** Made things carried: what each is, what it is best for and how good, and how worn (1 = new). */
  items: { name: string; how: string; use: string; v: number; uses: number[] }[];
  /** Everything this person knows how to make. */
  recipes: { id: number; name: string; how: string; knowers: number; by: string; year: number }[];
  /** Bone, hide and sinew kept from kills. */
  stock: string;
  /** Living people this person holds a grudge against; blood = they killed one of the family. */
  grudges: { ref: PersonRef; blood: boolean }[];
  faith: number;
  /** True if the god has spoken to this person. */
  prophet: boolean;
  /** The commandment they hold, in words, or '' if none. */
  creed: string;
  /** Old enough for the god to speak to. */
  callable: boolean;
  praying: boolean; // a prayer is waiting for an answer
  sickDays: number; // days of sickness left, 0 = well
  immune: boolean;
  controlled: boolean;
  /** What the person could do right where they stand (drives the Mortal Mode action bar). */
  ctx: { canDrink: boolean; tileFood: number; tileWood: number; near: string; partnerNear: boolean; canMate: boolean; canBuild: boolean; atHome: boolean; woodCost: number; canSow: boolean; farmer: boolean; field: boolean; prey: boolean; foe: string; loot: boolean; make: string; inventing: boolean; preach: string };
}

export class Simulation {
  s: SimState;
  byId = new Map<number, Agent>();
  structById = new Map<number, Structure>();
  pf: Pathfinder;
  landSize = new Uint32Array(65536);
  animalById = new Map<number, Animal>();
  anyDeadAnimal = false;
  /** Lookup caches for recipes, rebuilt from state.recipes. */
  recipeByCode = new Map<string, number>();
  recipeTree = new Map<number, Node>();
  /** Lookup caches for wars, rebuilt from state.feuds. */
  wars = new Set<number>();
  warring = new Set<number>();
  /** For each settlement at war, the palisades (as enc values) whose gates are shut to its people. Rebuilt with the wars. */
  shut = new Map<number, Set<number>>();
  /** Who leads a settlement right now. Rebuilt from state.settlements. */
  leaders = new Set<number>();
  /** Stakes still to be set, by settlement. Rebuilt from world.wall when it changes. */
  wallPlan = new Map<number, number[]>();
  private setMap = new Map<number, Settlement>();
  private setCount = -1;
  private agrid: Animal[][] = [];
  private grid: Agent[][] = [];
  private gw: number;
  private gh: number;
  private anyDead = false;

  constructor(state: SimState) {
    this.s = state;
    const { w, h } = state.world;
    // Worlds saved before knowledge and farming existed load as worlds where nothing has been discovered yet.
    state.cfg = { ...DEFAULT_CONFIG, ...state.cfg };
    if (!state.world.farm) state.world.farm = new Int32Array(w * h);
    if (!state.c.knowers) { state.c.knowers = [0, 0, 0]; state.c.common = 0; state.c.fields = 0; }
    if (!state.world.drought) state.world.drought = new Int32Array(w * h);
    if (state.c.sick === undefined) { state.c.sick = 0; state.c.plagueCases = 0; state.c.plagueDead = 0; }
    for (const a of state.agents) if (a.sick === undefined) { a.sick = 0; a.immune = 0; }
    if (state.c.prayers === undefined) { state.c.prayers = 0; state.c.answered = 0; state.c.faithMark = 0; }
    for (const a of state.agents) if (a.faith === undefined) { a.faith = 0; a.prayed = -1; }
    if (!state.animals) { state.animals = []; state.c.nextAnimal = 1; state.c.hunted = 0; state.c.animalStarved = 0; }
    for (const a of state.agents) { if (a.know === undefined) a.know = 0; while (a.scores.length < ACT_COUNT) a.scores.push(0); }
    if (!state.feuds) { state.feuds = []; state.c.raids = 0; state.c.killed = 0; }
    for (const a of state.agents) if (!a.grudge) { a.grudge = []; a.foe = -1; a.foeTick = 0; }
    // Worlds saved before people could make things: the old "storage" and "tools" discoveries no longer exist as ideas.
    if (!state.recipes) {
      state.recipes = [];
      state.c.attempts = 0; state.c.inventions = 0; state.c.crafted = 0; state.c.bestUse = new Array(U_COUNT).fill(0);
      state.c.knowers = [state.c.knowers[0] ?? 0];
      state.c.common &= 1;
    }
    for (const a of state.agents) if (!a.items) { a.know &= 1; a.rec = []; a.items = []; a.stock = [0, 0, 0]; a.bonus = new Array(U_COUNT).fill(0); a.craftAt = 0; a.tinkerAt = 0; }
    for (const a of state.agents) if (a.tinkerAt === undefined) a.tinkerAt = 0;
    // Worlds saved before the god could speak: no prophets, no commandment, no name.
    if (!state.god) { state.god = { name: '', decree: 0 }; state.c.sermons = 0; state.c.converted = 0; state.c.alms = 0; }
    for (const a of state.agents) { if (a.prophet === undefined) { a.prophet = -1; a.creed = 0; a.preachAt = 0; } while (a.scores.length < ACT_COUNT) a.scores.push(0); }
    // Worlds saved before anyone led anyone: no leaders, halls, palisades, lords or captives.
    if (!state.world.wall) { state.world.wall = new Int32Array(w * h); state.world.enc = new Int32Array(w * h); }
    if (state.c.captured === undefined) { state.c.captured = 0; state.c.tribute = 0; }
    for (const a of state.agents) { if (a.master === undefined) { a.master = -1; a.held = 0; a.from = -1; a.fleeAt = 0; } while (a.scores.length < ACT_COUNT) a.scores.push(0); }
    for (const st of state.structures) if (st.need === undefined) st.need = 0;
    for (const v of state.settlements) if (v.leader === undefined) { v.leader = -1; v.leaderName = ''; v.line = 0; v.lord = -1; v.hall = -1; v.wall = 0; v.wallLeft = 0; v.due = 0; v.paid = 0; }
    for (const f of state.feuds) if (f.da === undefined) { f.da = 0; f.db = 0; }
    for (const v of state.settlements) if (v.ended < 0 && v.leader >= 0) this.leaders.add(v.leader);
    rebuildWars(this);
    for (const r of state.recipes) { this.recipeByCode.set(r.code, r.id); this.recipeTree.set(r.id, parse(r.code)); }
    for (const a of state.agents) recomputeBonus(a);
    this.pf = new Pathfinder(w * h);
    this.gw = Math.ceil(w / CELL);
    this.gh = Math.ceil(h / CELL);
    for (let i = 0; i < this.gw * this.gh; i++) { this.grid.push([]); this.agrid.push([]); }
    for (const an of state.animals) this.animalById.set(an.id, an);
    for (const a of state.agents) this.byId.set(a.id, a);
    for (const st of state.structures) this.structById.set(st.id, st);
    this.recountLand();
    this.rebuildGrid();
    this.rebuildAnimalGrid();
  }

  static create(partial: Partial<SimConfig> = {}): Simulation {
    const cfg: SimConfig = { ...DEFAULT_CONFIG, ...partial };
    const state: SimState = {
      cfg,
      tick: 0,
      rng: seedRng((cfg.seed ^ 0x5eed1e) >>> 0),
      world: generateWorld(cfg),
      agents: [],
      people: new Map(),
      structures: [],
      animals: [],
      settlements: [],
      feuds: [],
      recipes: [],
      events: [],
      history: [],
      c: {
        nextAgent: 1, nextStruct: 1, nextSettlement: 1, births: 0, deaths: 0, starved: 0, thirst: 0, oldAge: 0, exposure: 0, other: 0,
        structVersion: 1, popRecord: 0, oldestAge: 0, firsts: 0, knowers: [0], common: 0, fields: 0, nextAnimal: 1, hunted: 0, animalStarved: 0, sick: 0, plagueCases: 0, plagueDead: 0, prayers: 0, answered: 0, faithMark: 0, raids: 0, killed: 0, sermons: 0, converted: 0, alms: 0,
        attempts: 0, inventions: 0, crafted: 0, bestUse: new Array(U_COUNT).fill(0), captured: 0, tribute: 0,
      },
      possessed: -1,
      god: { name: '', decree: 0 },
    };
    const sim = new Simulation(state);
    sim.seedPopulation();
    seedAnimals(sim);
    return sim;
  }

  // ---------- caches ----------
  /** A settlement by its id, living or ended. */
  settlement(id: number): Settlement | undefined {
    const list = this.s.settlements;
    if (list.length !== this.setCount) {
      this.setMap.clear();
      for (const v of list) this.setMap.set(v.id, v);
      this.setCount = list.length;
    }
    return this.setMap.get(id);
  }

  /** A path for this person. Gates of a settlement at war with theirs are shut to them. */
  path(a: Agent, from: number, to: number, budget: number): number[] {
    let shut: Set<number> | null = null;
    if (this.shut.size > 0 && a.home >= 0) {
      const st = this.structById.get(a.home);
      if (st && st.settlement >= 0) shut = this.shut.get(st.settlement) ?? null;
    }
    return this.pf.find(this.s.world, from, to, budget, shut);
  }

  recountLand() {
    this.landSize.fill(0);
    const land = this.s.world.landId;
    for (let i = 0; i < land.length; i++) this.landSize[land[i]]++;
  }

  rebuildGrid() {
    const grid = this.grid;
    for (let i = 0; i < grid.length; i++) grid[i].length = 0;
    const gw = this.gw;
    for (const a of this.s.agents) if (a.alive) grid[((a.y / CELL) | 0) * gw + ((a.x / CELL) | 0)].push(a);
  }

  /** Visit living agents within Chebyshev distance r of (x, y). */
  near(x: number, y: number, r: number, fn: (a: Agent) => void) {
    const gx0 = Math.max(0, ((x - r) / CELL) | 0), gx1 = Math.min(this.gw - 1, ((x + r) / CELL) | 0);
    const gy0 = Math.max(0, ((y - r) / CELL) | 0), gy1 = Math.min(this.gh - 1, ((y + r) / CELL) | 0);
    for (let gy = gy0; gy <= gy1; gy++) {
      for (let gx = gx0; gx <= gx1; gx++) {
        const cell = this.grid[gy * this.gw + gx];
        for (let k = 0; k < cell.length; k++) {
          const a = cell[k];
          if (!a.alive) continue;
          const dx = a.x - x, dy = a.y - y;
          if (dx <= r && dx >= -r && dy <= r && dy >= -r) fn(a);
        }
      }
    }
  }

  rebuildAnimalGrid() {
    const grid = this.agrid;
    for (let i = 0; i < grid.length; i++) grid[i].length = 0;
    const gw = this.gw;
    for (const an of this.s.animals) if (an.alive) grid[((an.y / CELL) | 0) * gw + ((an.x / CELL) | 0)].push(an);
  }

  /** Visit living animals within Chebyshev distance r of (x, y). */
  nearAnimals(x: number, y: number, r: number, fn: (a: Animal) => void) {
    const gx0 = Math.max(0, ((x - r) / CELL) | 0), gx1 = Math.min(this.gw - 1, ((x + r) / CELL) | 0);
    const gy0 = Math.max(0, ((y - r) / CELL) | 0), gy1 = Math.min(this.gh - 1, ((y + r) / CELL) | 0);
    for (let gy = gy0; gy <= gy1; gy++) {
      for (let gx = gx0; gx <= gx1; gx++) {
        const cell = this.agrid[gy * this.gw + gx];
        for (let k = 0; k < cell.length; k++) {
          const a = cell[k];
          if (!a.alive) continue;
          const dx = a.x - x, dy = a.y - y;
          if (dx <= r && dx >= -r && dy <= r && dy >= -r) fn(a);
        }
      }
    }
  }

  carerOf(a: Agent): Agent | undefined {
    return this.byId.get(a.mother) ?? this.byId.get(a.father);
  }

  /** Record something that happened. The first birth, death, bond and hut in a world are marked as such. */
  /** Whoever hosts the simulation may listen to events as they are recorded. Not part of the world's state. */
  tap: ((e: SimEvent) => void) | null = null;

  ev(e: SimEvent) {
    const s = this.s;
    if (this.tap) this.tap(e);
    const bit = e.type === 'birth' ? 1 : e.type === 'death' ? 2 : e.type === 'bond' ? 4 : e.type === 'hut' ? 8 : 0;
    if (bit && !(s.c.firsts & bit)) {
      s.c.firsts |= bit;
      s.events.push({ ...e, type: 'first', s: e.type, n: e.type === 'death' ? e.n : undefined, bn: e.type === 'death' ? e.s : e.bn });
    }
    s.events.push(e);
  }

  // ---------- population ----------
  spawnAgent(o: SpawnOpts): Agent {
    const s = this.s;
    const id = s.c.nextAgent++;
    const scores: number[] = [];
    for (let k = 0; k < ACT_COUNT; k++) scores.push(0);
    const a: Agent = {
      id, name: personName(s.rng, o.sex), sex: o.sex, alive: true, x: o.x, y: o.y, born: o.born, gen: o.gen, genes: o.genes,
      full: 0.8, water: 0.8, energy: 0.8, health: 1, social: 0.6, invFood: 0, invWood: 0,
      home: o.home, partner: -1, mother: o.mother, father: o.father, children: [],
      dueTick: -1, pregFather: -1, lastBirth: -1e9,
      act: Act.Idle, tx: o.x, ty: o.y, targetId: -1, path: [], work: 0, moveCd: 0, nextThink: s.tick + 1 + (id % 8),
      forageFail: 0, memFood: [], rel: [], mem: [], scores, controlled: false, skillForage: 0, skillBuild: 0, know: 0, sick: 0, immune: 0, faith: 0, prayed: -1, prophet: -1, creed: 0, preachAt: 0, grudge: [], foe: -1, foeTick: 0,
      rec: [], items: [], stock: [0, 0, 0], bonus: new Array(U_COUNT).fill(0), craftAt: 0, tinkerAt: 0, master: -1, held: 0, from: -1, fleeAt: 0,
    };
    s.agents.push(a);
    this.byId.set(id, a);
    const p: Person = { id, name: a.name, sex: a.sex, born: a.born, died: -1, cause: '', mother: a.mother, father: a.father, children: a.children.slice(), gen: a.gen, genes: a.genes };
    s.people.set(id, p);
    return a;
  }

  kill(a: Agent, cause: string) {
    if (!a.alive) return;
    const s = this.s;
    a.alive = false;
    this.anyDead = true;
    this.byId.delete(a.id);
    if (s.possessed === a.id) s.possessed = -1;
    const p = s.people.get(a.id)!;
    p.died = s.tick;
    p.cause = cause;
    const age = Math.floor(ageYears(s.cfg, a, s.tick));
    // Those closest to the dead remember it, and feel the absence.
    const grieve = (id: number, what: string) => {
      const q = this.byId.get(id);
      if (!q) return;
      addMem(q, { t: s.tick, k: 'lost', id: a.id, s: what });
      q.social = Math.min(q.social, 0.15);
    };
    if (a.partner >= 0) { const q = this.byId.get(a.partner); if (q) q.partner = -1; grieve(a.partner, 'partner'); }
    grieve(a.mother, 'child');
    grieve(a.father, 'child');
    for (const c of a.children) grieve(c, a.sex === 0 ? 'mother' : 'father');
    if (a.home >= 0) {
      const h = this.structById.get(a.home);
      if (h) { const k = h.owners.indexOf(a.id); if (k >= 0) h.owners.splice(k, 1); }
    }
    s.c.deaths++;
    if (a.prophet >= 0) {
      let believers = 0;
      for (const q of s.agents) if (q.alive && q.faith >= 0.5) believers++;
      this.ev({ t: s.tick, type: 'prophetdead', a: a.id, an: a.name, s: cause, n: believers, x: a.x, y: a.y });
    }
    forget(this, a);
    forgetRecipes(this, a);
    if (cause === 'sickness') s.c.plagueDead++;
    endSickness(this, a, true);
    if (cause === 'starvation') s.c.starved++;
    else if (cause === 'thirst') s.c.thirst++;
    else if (cause === 'old age') s.c.oldAge++;
    else if (cause === 'exposure') s.c.exposure++;
    else s.c.other++;
    this.ev({ t: s.tick, type: 'death', a: a.id, an: a.name, s: cause, n: age, x: a.x, y: a.y });
    if (cause === 'old age' && age > s.c.oldestAge) {
      if (s.c.oldestAge >= 60) this.ev({ t: s.tick, type: 'record', a: a.id, an: a.name, n: age, x: a.x, y: a.y });
      s.c.oldestAge = age;
    }
  }

  compact() {
    if (!this.anyDead) return;
    this.s.agents = this.s.agents.filter((a) => a.alive);
    this.anyDead = false;
  }

  private seedPopulation() {
    const s = this.s;
    const cfg = s.cfg;
    const world = s.world;
    const { w, h } = world;
    const cands: { j: number; v: number }[] = [];
    for (let k = 0; k < 2500; k++) {
      const x = 4 + rint(s.rng, w - 8), y = 4 + rint(s.rng, h - 8);
      const j = y * w + x;
      const b = world.biome[j];
      if ((b !== Biome.Grass && b !== Biome.Forest) || this.landSize[world.landId[j]] < 500 || world.waterDist[j] > 3 || world.temp[j] < 0.38) continue;
      let v = 0;
      for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) v += world.foodCap[j + dy * w + dx];
      cands.push({ j, v });
    }
    cands.sort((a, b) => b.v - a.v || a.j - b.j);
    const sites: number[] = [];
    // With two continents, each founding group starts on its own landmass (and its own side of the map).
    const twoLands = cfg.continents === 2;
    const apart = twoLands || cfg.eastFertility !== 1;
    for (let pass = 0; pass < 2 && sites.length < cfg.initialGroups; pass++) {
      for (let sep = 34; sep >= 0 && sites.length < cfg.initialGroups; sep -= 17) {
        for (const c of cands) {
          if (sites.length >= cfg.initialGroups) break;
          const x = c.j % w, y = (c.j / w) | 0;
          if (sites.indexOf(c.j) >= 0) continue;
          if (apart && pass === 0 && sites.some((o) => (twoLands && world.landId[o] === world.landId[c.j]) || (o % w < w / 2) === (x < w / 2))) continue;
          if (sites.every((o) => Math.max(Math.abs((o % w) - x), Math.abs(((o / w) | 0) - y)) >= sep)) sites.push(c.j);
        }
      }
    }
    if (sites.length === 0) return;
    const per = Math.ceil(cfg.initialPop / sites.length);
    const tpy = ticksPerYear(cfg);
    for (const site of sites) {
      const sx = site % w, sy = (site / w) | 0;
      const group: Agent[] = [];
      for (let m = 0; m < per; m++) {
        for (let tries = 0; tries < 20; tries++) {
          const x = sx + rint(s.rng, 7) - 3, y = sy + rint(s.rng, 7) - 3;
          const j = y * w + x;
          if (x < 0 || y < 0 || x >= w || y >= h || MOVE_COST[world.biome[j]] === 0 || world.landId[j] !== world.landId[site]) continue;
          const age = 16 + rnd(s.rng) * 12;
          group.push(this.spawnAgent({ x, y, sex: (m % 2) as 0 | 1, genes: randomGenome(s.rng), born: -Math.round(age * tpy), mother: -1, father: -1, gen: 0, home: -1 }));
          break;
        }
      }
      for (const a of group) for (const b of group) if (a !== b) addRel(a, b.id, 0.12);
    }
  }

  // ---------- simulation step ----------
  step() {
    const s = this.s;
    const cfg = s.cfg;
    const tick = ++s.tick;
    stepVegetation(s);
    this.rebuildGrid();
    const season = seasonOf(cfg, tick);
    const tpd = cfg.ticksPerDay;
    const tpy = ticksPerYear(cfg);
    const infantTicks = cfg.infantYears * tpy;
    const agents = s.agents;
    const n = agents.length; // newborns act from the next tick
    for (let k = 0; k < n; k++) {
      const a = agents[k];
      if (!a.alive) continue;
      if (!tickNeeds(this, a, season)) continue;
      if ((tick + a.id) % tpd === 0 && !daily(this, a)) continue;
      if (tick - a.born < infantTicks) continue; // infants are carried
      // A possessed person takes decisions from the player, but acts through the same executor.
      if (!a.controlled && tick >= a.nextThink) decide(this, a);
      execute(this, a);
    }
    this.compact();
    stepAnimals(this);
    if (tick % 100 === 0) updateSettlements(this);
    if (tick % tpy === 0) this.yearEnd();
  }

  private yearEnd() {
    const s = this.s;
    const c = s.c;
    const mean: number[] = [];
    for (let g = 0; g < GENE_COUNT; g++) mean.push(0);
    let ageSum = 0;
    let believers = 0, faithSum = 0, prophets = 0, captives = 0;
    const creeds = new Array(CREED_COUNT).fill(0);
    const meanUse = new Array(U_COUNT).fill(0), maxUse = new Array(U_COUNT).fill(0);
    for (const a of s.agents) {
      for (let k = 0; k < U_COUNT; k++) { meanUse[k] += a.bonus[k]; if (a.bonus[k] > maxUse[k]) maxUse[k] = a.bonus[k]; }
      faithSum += a.faith;
      if (a.faith >= 0.5) believers++;
      if (a.prophet >= 0) prophets++;
      if (a.master >= 0) captives++;
      creeds[a.creed]++;
      for (let g = 0; g < GENE_COUNT; g++) mean[g] += a.genes[g];
      ageSum += ageYears(s.cfg, a, s.tick);
    }
    const pop = s.agents.length;
    const n = Math.max(1, pop);
    let leaders = 0, subjects = 0, walled = 0, largest = 0, halls = 0, houses = 0;
    const lords = new Set<number>();
    for (const v of s.settlements) {
      if (v.ended >= 0) continue;
      if (v.leader >= 0) leaders++;
      if (v.lord >= 0) { subjects++; lords.add(v.lord); }
      if (v.wall === 2) walled++;
      if (v.pop > largest) largest = v.pop;
    }
    for (const st of s.structures) { if (st.kind === 2 && st.need <= 0) halls++; else if (st.kind === 1) houses++; }
    for (let g = 0; g < GENE_COUNT; g++) mean[g] /= n;
    for (let k = 0; k < U_COUNT; k++) meanUse[k] /= n;
    const ys: YearStats = {
      year: Math.floor(s.tick / ticksPerYear(s.cfg)), pop, births: c.births, deaths: c.deaths,
      starved: c.starved, thirst: c.thirst, oldAge: c.oldAge, exposure: c.exposure, other: c.other,
      huts: s.structures.length, settlements: s.settlements.filter((v) => v.ended < 0).length, meanGenes: mean, meanAge: ageSum / n,
      know: c.knowers.slice(), fields: c.fields, animals: s.animals.length, hunted: c.hunted,
      believers, meanFaith: faithSum / n, prayers: c.prayers, answered: c.answered,
      prophets, creeds, sermons: c.sermons, converted: c.converted, alms: c.alms,
      raids: c.raids, killed: c.killed, wars: this.wars.size,
      recipes: s.recipes.reduce((m, r) => m + (r.knowers > 0 ? 1 : 0), 0), inventions: c.inventions, attempts: c.attempts, crafted: c.crafted, meanUse, maxUse,
      leaders, realms: lords.size, subjects, captives, captured: c.captured, tribute: Math.round(c.tribute), halls, walled, houses, largest,
    };
    s.history.push(ys);
    // Chronicle entries derived from the year's real numbers.
    for (const mark of [100, 250, 500, 1000, 2000, 4000]) {
      if (pop >= mark && c.popRecord < mark) { c.popRecord = mark; this.ev({ t: s.tick, type: 'milestone', n: mark }); }
    }
    if (c.starved >= Math.max(8, pop * 0.06)) this.ev({ t: s.tick, type: 'famine', n: c.starved });
    if (pop === 0 && c.deaths > 0) this.ev({ t: s.tick, type: 'extinct' });
    for (let k = 0; k < K_COUNT; k++) {
      if (pop >= 20 && c.knowers[k] * 2 >= pop && !(c.common & (1 << k))) { c.common |= 1 << k; this.ev({ t: s.tick, type: 'common', s: 'farming', n: c.knowers[k] }); }
    }
    c.births = c.deaths = c.starved = c.thirst = c.oldAge = c.exposure = c.other = 0;
    c.hunted = c.animalStarved = 0;
    c.prayers = c.answered = 0;
    c.raids = c.killed = 0;
    c.sermons = c.converted = c.alms = 0;
    c.attempts = c.inventions = c.crafted = 0;
    c.captured = c.tribute = 0;
    yearlyFeuds(this);
    yearlyRule(this);
    // Belief, as counted in living heads this year.
    if (believers > 0 && !(c.faithMark & 1)) { c.faithMark |= 1; this.ev({ t: s.tick, type: 'faith', s: 'rise', n: believers }); }
    if (believers * 2 >= pop && pop >= 20 && !(c.faithMark & 2)) { c.faithMark |= 2; this.ev({ t: s.tick, type: 'faith', s: 'half', n: believers }); }
    if (believers === 0 && c.faithMark & 1) { c.faithMark = 0; this.ev({ t: s.tick, type: 'faith', s: 'gone' }); }
    for (const discovery of researchYear(s)) {
      this.ev({ t: s.tick, type: 'science', s: discovery.name, bn: discovery.detail });
    }
    // Keep the event log bounded: old routine events go first.
    if (s.events.length > 40000) {
      const cut = s.events.length - 20000;
      s.events = s.events.filter((e, i) => i >= cut || !ROUTINE.has(e.type));
    }
  }

  applyCommand(cmd: Command) {
    applyCommand(this, cmd);
  }

  jumpEra(years: number) {
    const report = projectEra(this.s, years);
    if (!report) return null;
    // Land on the next tick so events recorded before the jump keep their original dates.
    const arrival = this.s.tick + 1;
    for (const discovery of report.discoveries) {
      if (discovery.year <= report.fromYear) continue;
      this.ev({ t: arrival, type: 'science', year: discovery.year, s: discovery.name, bn: discovery.detail });
    }
    this.ev({ t: arrival, type: 'era', n: years });
    this.step();
    return report;
  }

  // ---------- views ----------
  year(t: number) {
    return calendarYear(this.s, t);
  }

  private ref(id: number): PersonRef | null {
    const p = this.s.people.get(id);
    return p ? { id, name: p.name, alive: p.died < 0, sex: p.sex, by: this.year(p.born), dy: p.died < 0 ? -1 : this.year(p.died), cause: p.cause } : null;
  }

  private refs(ids: number[]): PersonRef[] {
    const out: PersonRef[] = [];
    for (const id of ids) { const r = this.ref(id); if (r) out.push(r); }
    return out;
  }

  private family(p: Person): InspectData['family'] {
    const people = this.s.people;
    const mo = people.get(p.mother), fa = people.get(p.father);
    const grand: number[] = [];
    for (const par of [mo, fa]) if (par) { if (par.mother >= 0) grand.push(par.mother); if (par.father >= 0) grand.push(par.father); }
    const sib = new Set<number>();
    for (const par of [mo, fa]) if (par) for (const c of par.children) if (c !== p.id) sib.add(c);
    const grandchildren: number[] = [];
    for (const c of p.children) { const cp = people.get(c); if (cp) grandchildren.push(...cp.children); }
    const lineage: number[] = [];
    for (let cur = p.mother, k = 0; cur >= 0 && k < 80; k++) { lineage.push(cur); cur = people.get(cur)?.mother ?? -1; }
    let descendants = 0, living = 0;
    const stack = p.children.slice();
    const seen = new Set<number>();
    while (stack.length) {
      const id = stack.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      const d = people.get(id);
      if (!d) continue;
      descendants++;
      if (d.died < 0) living++;
      for (const c of d.children) stack.push(c);
    }
    return { grandparents: this.refs(grand), siblings: this.refs([...sib]), grandchildren: this.refs(grandchildren.slice(0, 40)), lineage: this.refs(lineage), descendants, living };
  }

  inspect(id: number): InspectData | null {
    const s = this.s;
    const p = s.people.get(id);
    if (!p) return null;
    const cfg = s.cfg;
    const a = this.byId.get(id);
    const base = {
      id, name: p.name, sex: p.sex, gen: p.gen, bornYear: this.year(p.born), genes: p.genes.slice(),
      lifespan: lifespanYears(cfg, p.genes), maturity: maturityYears(cfg, p.genes),
      mother: this.ref(p.mother), father: this.ref(p.father), children: this.refs(p.children), family: this.family(p),
    };
    if (!a) {
      return {
        ...base, alive: false, age: (p.died - p.born) / ticksPerYear(cfg), cause: p.cause, x: -1, y: -1, biome: '',
        full: 0, water: 0, energy: 0, health: 0, social: 0, invFood: 0, invWood: 0, act: 0, actName: '', scores: [],
        pregnantDays: -1, partner: null, relations: [], memories: [], home: null, leads: null, captive: null, captives: [], skillForage: 0, skillBuild: 0, knows: [], items: [], recipes: [], stock: '', grudges: [], faith: 0, prophet: false, creed: '', callable: false, praying: false, sickDays: 0, immune: false, controlled: false,
        ctx: { canDrink: false, tileFood: 0, tileWood: 0, near: '', partnerNear: false, canMate: false, canBuild: false, atHome: false, woodCost: cfg.hutWoodCost, canSow: false, farmer: false, field: false, prey: false, foe: '', loot: false, make: '', inventing: false, preach: '' },
      };
    }
    const world = s.world;
    const here = a.y * world.w + a.x;
    const home = a.home >= 0 ? this.structById.get(a.home) : undefined;
    const set = home && home.settlement >= 0 ? s.settlements.find((v) => v.id === home.settlement) : undefined;
    const relations: InspectData['relations'] = [];
    for (const r of a.rel.slice().sort((x, y) => Math.abs(y.a) - Math.abs(x.a)).slice(0, 10)) {
      const ref = this.ref(r.id);
      if (!ref) continue;
      const o = s.people.get(r.id)!;
      const kind = r.id === a.partner ? 'partner' : r.id === a.mother ? 'mother' : r.id === a.father ? 'father' : a.children.indexOf(r.id) >= 0 ? 'child'
        : (a.mother >= 0 && o.mother === a.mother) || (a.father >= 0 && o.father === a.father) ? 'sibling' : hasGrudge(a, r.id) ? 'enemy' : r.a >= 0.4 ? 'friend' : r.a <= -0.15 ? 'rival' : 'acquaintance';
      relations.push({ ref, a: r.a, kind });
    }
    const memories = a.mem.map((m) => ({ year: this.year(m.t), k: m.k, s: m.s ?? '', who: m.id !== undefined ? s.people.get(m.id)?.name ?? '' : '' })).reverse();
    let near = '';
    let nd = 99;
    this.near(a.x, a.y, 2, (b) => {
      if (b === a || ageYears(cfg, b, s.tick) < cfg.infantYears) return;
      const d = cheb(a.x, a.y, b.x, b.y);
      if (d < nd) { nd = d; near = b.name; }
    });
    const partner = this.byId.get(a.partner);
    const partnerNear = partner !== undefined && cheb(a.x, a.y, partner.x, partner.y) <= 2;
    const b = world.biome[here];
    const grudges: InspectData['grudges'] = [];
    for (const g of a.grudge) { const ref = this.ref(g.id); if (ref && ref.alive) grudges.push({ ref, blood: g.b === 1 }); }
    const hutHere = world.struct[here] >= 0 ? this.structById.get(world.struct[here]) : undefined;
    const mine = home ? home.settlement : -1;
    const foeNear = ageYears(cfg, a, s.tick) >= maturityYears(cfg, a.genes) ? findFoe(this, a, 2, mine) : undefined;
    const adultNow = ageYears(cfg, a, s.tick) >= maturityYears(cfg, a.genes);
    const preachTo = a.faith >= 0.5 && (a.prophet >= 0 || a.creed === 4) ? findListener(this, a, 3) : undefined;
    const makeNow = cfg.invention > 0 && adultNow && a.rec.length > 0 ? wantToMake(this, a) : -1;
    const lordSet = set && set.lord >= 0 ? this.settlement(set.lord) : undefined;
    const led = this.leaders.has(a.id) ? s.settlements.find((v) => v.ended < 0 && v.leader === a.id) : undefined;
    const captives: number[] = [];
    for (const o of s.agents) if (o.alive && o.master === a.id) captives.push(o.id);
    const buildable = (b === Biome.Grass || b === Biome.Forest || b === Biome.Dry || b === Biome.Sand || b === Biome.Tundra) && world.struct[here] === -1;
    return {
      ...base, alive: true, age: ageYears(cfg, a, s.tick), cause: '', x: a.x, y: a.y, biome: BIOME_NAMES[b],
      full: a.full, water: a.water, energy: a.energy, health: a.health, social: a.social,
      invFood: a.invFood, invWood: a.invWood, act: a.act, actName: a.controlled && a.act === Act.Idle ? 'Awaiting your will' : ACT_NAMES[a.act], scores: a.scores.slice(),
      pregnantDays: a.dueTick >= 0 ? Math.max(0, Math.ceil((a.dueTick - s.tick) / cfg.ticksPerDay)) : -1,
      partner: a.partner >= 0 ? this.ref(a.partner) : null,
      relations, memories,
      home: home ? { id: home.id, food: home.food, settlement: set ? set.name : '', kind: home.kind, lord: lordSet ? lordSet.name : '' } : null,
      leads: led ? { title: titleOf(this, led), place: led.name, line: led.line, subjects: subjectsOf(this, led.id).map((v) => v.name) } : null,
      captive: a.master >= 0 ? { master: this.ref(a.master), years: (s.tick - a.held) / ticksPerYear(cfg), from: this.settlement(a.from)?.name ?? '' } : null,
      captives: this.refs(captives),
      skillForage: a.skillForage, skillBuild: a.skillBuild, knows: K_NAMES.filter((_, k) => (a.know >> k) & 1), grudges,
      items: a.items.map((it) => { const r = s.recipes[it.r]; let b = 0; for (let k = 1; k < U_COUNT; k++) if (it.u[k] > it.u[b]) b = k; return { name: r.name, how: r.how, use: U_NAMES[b], v: it.u[b], uses: it.u.slice() }; }),
      recipes: a.rec.map((id) => { const r = s.recipes[id]; return { id, name: r.name, how: r.how, knowers: r.knowers, by: r.byName, year: this.year(r.t) }; }),
      stock: a.stock.map((n, k) => (n > 0 ? `${n} ${M_NAMES[4 + k]}` : '')).filter((v) => v).join(' · '), faith: a.faith, prophet: a.prophet >= 0, creed: CREED_NAMES[a.creed], callable: a.prophet < 0 && ageYears(cfg, a, s.tick) >= cfg.learnAge * 2, praying: a.prayed >= 0, sickDays: Math.ceil(a.sick / cfg.ticksPerDay), immune: a.sick === 0 && s.tick < a.immune, controlled: a.controlled,
      ctx: {
        canDrink: world.waterDist[here] === 0, tileFood: world.food[here], tileWood: world.wood[here], near, partnerNear,
        canMate: partnerNear && canConceive(cfg, a, partner!, s.tick), canBuild: buildable && a.invWood >= cfg.hutWoodCost,
        atHome: a.home >= 0 && world.struct[here] === a.home, woodCost: cfg.hutWoodCost,
        prey: findPrey(this, a.x, a.y, 3) !== undefined,
        make: makeNow >= 0 ? s.recipes[makeNow].name : '', inventing: cfg.invention > 0 && adultNow,
        preach: preachTo ? preachTo.name : '',
        foe: foeNear ? foeNear.name : '',
        loot: cfg.conflict > 0 && hutHere !== undefined && hutHere.id !== a.home && hutHere.food >= 0.5 && !(mine >= 0 && hutHere.settlement === mine),
        farmer: (a.know & 1) === 1, field: world.farm[here] !== 0, canSow: (a.know & 1) === 1 && a.invFood >= cfg.sowSeed && canSow(world, cfg, here),
      },
    };
  }

  /** Packs living agents into buf (stride 10: id, x, y, stage, sex, skin, hair, act, settlement, flags). Returns the count written. */
  writeAgents(buf: Float32Array): number {
    const s = this.s;
    const cfg = s.cfg;
    const tpy = ticksPerYear(cfg);
    let o = 0;
    for (const a of s.agents) {
      if (o + 10 > buf.length) break;
      const age = (s.tick - a.born) / tpy;
      buf[o++] = a.id;
      buf[o++] = a.x;
      buf[o++] = a.y;
      buf[o++] = age < cfg.infantYears ? 0 : age < cfg.childYears ? 1 : age < 50 ? 2 : 3;
      buf[o++] = a.sex;
      buf[o++] = a.genes[10];
      buf[o++] = a.genes[11];
      buf[o++] = a.act === Act.Sleep && a.path.length === 0 ? -1 : a.act;
      const home = a.home >= 0 ? this.structById.get(a.home) : undefined;
      buf[o++] = home ? home.settlement : -1;
      buf[o++] = (a.sick > 0 ? 1 : 0) + (a.prayed >= 0 || a.act === Act.Pray ? 2 : 0) + (a.act === Act.Fight ? 4 : 0) + (a.prophet >= 0 ? 8 : 0) + (a.master >= 0 ? 16 : 0) + (this.leaders.has(a.id) ? 32 : 0);
    }
    return o / 10;
  }

  /** Packs living animals into buf (stride 3: id, x, y). Returns the count written. */
  writeAnimals(buf: Float32Array): number {
    let o = 0;
    for (const an of this.s.animals) { if (o + 3 > buf.length) break; buf[o++] = an.id; buf[o++] = an.x; buf[o++] = an.y; }
    return o / 3;
  }

  /** Order-sensitive digest of the whole simulation state, for determinism tests. */
  hash(): number {
    const s = this.s;
    let h = 2166136261;
    const mix = (v: number) => { h = Math.imul(h ^ (v | 0), 16777619); };
    mix(s.tick);
    for (let k = 0; k < 4; k++) mix(s.rng[k]);
    for (const a of s.agents) {
      mix(a.id); mix(a.x); mix(a.y); mix(a.act);
      mix(a.full * 1e6); mix(a.water * 1e6); mix(a.energy * 1e6); mix(a.health * 1e6);
      mix(a.invFood * 1e4); mix(a.partner); mix(a.home); mix(a.know); mix(a.sick); mix(a.faith * 1e6); mix(a.grudge.length); mix(a.foe); mix(a.items.length); mix(a.rec.length); mix(a.creed); mix(a.prophet); mix(a.master);
    }
    for (const v of s.settlements) { mix(v.leader); mix(v.lord); mix(v.hall); mix(v.wall); mix(v.wallLeft); mix(v.due * 100); }
    for (const st of s.structures) { mix(st.kind); mix(st.need * 100); }
    const food = s.world.food;
    let fs = 0;
    for (let i = 0; i < food.length; i++) fs += food[i];
    mix(fs * 100);
    mix(s.structures.length);
    mix(s.c.fields);
    mix(s.animals.length);
    for (const f of s.feuds) { mix(f.a); mix(f.b); mix(f.h * 1e6); mix(f.war); mix(f.dead); }
    for (const an of s.animals) { mix(an.x); mix(an.y); mix(an.fat * 1e6); }
    mix(s.people.size);
    mix(s.recipes.length);
    return h >>> 0;
  }
}
