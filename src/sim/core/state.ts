import type { SimConfig } from './config';
import type { RngState } from './rng';
import type { World } from '../world/world';

export const enum Act {
  Idle = 0,
  Wander = 1,
  Drink = 2,
  Forage = 3,
  Eat = 4,
  Sleep = 5,
  GatherWood = 6,
  Build = 7,
  Socialize = 8,
  Mate = 9,
  Deposit = 10,
  FetchFood = 11,
  Migrate = 12,
  Follow = 13,
  Player = 14,
  Sow = 15,
  Hunt = 16,
  Pray = 17,
  Raid = 18,
  Fight = 19,
  Flee = 20,
  Tinker = 21,
  Craft = 22,
  Preach = 23,
}
export const ACT_NAMES = ['Idle', 'Wandering', 'Finding water', 'Foraging', 'Eating', 'Sleeping', 'Gathering wood', 'Building a hut', 'Socialising', 'Courting', 'Storing food', 'Fetching food from home', 'Migrating', 'Following parent', 'Possessed', 'Sowing a field', 'Hunting', 'Praying', 'Stealing food', 'Fighting', 'Fleeing', 'Trying to make something', 'Making something', 'Preaching'];
export const ACT_COUNT = 24;

export interface Relation { id: number; a: number } // affinity -1..1
export interface Memory { t: number; k: string; id?: number; s?: string }
/** Someone who has wronged this person. b = 1 when they killed one of this person's family. */
export interface Grudge { id: number; b: 0 | 1 }
/** A made thing someone carries. */
export interface Item {
  r: number; // recipe id
  u: number[]; // what this particular one is good for (see systems/craft.ts), from the materials it was made of
  w: number; // uses left before it breaks
}
/** A way of making something that someone, at some time, found worth keeping. Never written by hand: see systems/craft.ts. */
export interface Recipe {
  id: number;
  code: string; // the tree of operations and raw materials
  name: string; // rendered from the tree and what it turned out to be good for
  how: string;
  t: number; // tick first made
  by: number;
  byName: string;
  knowers: number; // living people who know how to make it
  made: number; // how many have ever been made
  use: number; // what it is best at
  val: number;
  u: number[]; // its uses as first made
}
/** Bad blood between two settlements (a < b). */
export interface Feud {
  a: number;
  b: number;
  h: number; // hostility, built only by real thefts, blows, killings and quarrels over food
  war: number; // tick the war began, -1 while there is none
  dead: number; // people killed by the other side since it began
}

export interface Agent {
  id: number;
  name: string;
  sex: 0 | 1; // 0 female, 1 male
  alive: boolean;
  x: number;
  y: number;
  born: number; // tick
  gen: number; // generations from founders
  genes: number[];
  // needs, all 0..1 (1 = satisfied)
  full: number;
  water: number;
  energy: number;
  health: number;
  social: number;
  invFood: number;
  invWood: number;
  home: number; // structure id or -1
  partner: number;
  mother: number;
  father: number;
  children: number[];
  dueTick: number; // pregnancy due tick, -1 if not pregnant
  pregFather: number;
  lastBirth: number;
  // current action
  act: Act;
  tx: number;
  ty: number;
  targetId: number;
  path: number[]; // tile indices, last element is the next step
  work: number; // ticks of work remaining at the target
  moveCd: number;
  nextThink: number;
  forageFail: number;
  memFood: number[]; // remembered good foraging tiles
  rel: Relation[];
  mem: Memory[]; // things that happened to this person
  scores: number[]; // last decision utilities, indexed by Act (for inspection)
  controlled: boolean; // possessed by the player
  skillForage: number;
  skillBuild: number;
  know: number; // bitmask of what this person knows how to do (see agents/knowledge.ts)
  sick: number; // ticks of sickness left, 0 = well
  immune: number; // immune to the sickness until this tick
  faith: number; // 0..1, belief that an unseen power acts in the world
  prayed: number; // tick of a prayer still waiting for an answer, -1 if none
  prophet: number; // tick at which the god spoke to them, -1 if never
  creed: number; // the commandment they hold (see systems/belief.ts), 0 if none
  preachAt: number; // tick before which they will not preach again
  grudge: Grudge[]; // people who robbed or struck them, or killed their kin
  foe: number; // id of whoever last struck them, -1 if no one
  foeTick: number;
  rec: number[]; // recipe ids this person knows how to make
  items: Item[]; // made things they carry
  stock: number[]; // bone, hide, sinew kept from animals they killed
  bonus: number[]; // best of their items at each use (derived from items)
  tinkerAt: number; // tick before which they will not try anything new
  craftAt: number; // tick before which they will not try again to make what they failed to make
}

/** A wild grazing animal. */
export interface Animal { id: number; x: number; y: number; fat: number; born: number; alive: boolean }

/** Permanent record of everyone who ever lived (genealogy). */
export interface Person {
  id: number;
  name: string;
  sex: 0 | 1;
  born: number;
  died: number; // tick, -1 while alive
  cause: string;
  mother: number;
  father: number;
  children: number[];
  gen: number;
  genes: number[];
}

export interface Structure {
  id: number;
  kind: 0; // 0 = hut
  x: number;
  y: number;
  owners: number[];
  food: number;
  built: number;
  settlement: number;
  emptySince: number; // tick the last resident left, -1 while lived in
}

export interface Settlement {
  id: number;
  name: string;
  founded: number;
  x: number;
  y: number;
  huts: number;
  pop: number;
  peak: number;
  ended: number; // tick abandoned, -1 while alive
}

export interface SimEvent {
  t: number;
  type: string;
  a?: number; // agent id
  b?: number; // other agent / settlement id
  x?: number;
  y?: number;
  n?: number;
  s?: string;
  an?: string; // name of a, recorded at the time
  bn?: string;
}

export interface YearStats {
  year: number;
  pop: number;
  births: number;
  deaths: number;
  starved: number;
  thirst: number;
  oldAge: number;
  exposure: number;
  other: number;
  huts: number;
  settlements: number;
  meanGenes: number[];
  meanAge: number;
  know: number[]; // living people who hold each kind of knowledge
  fields: number;
  animals: number;
  hunted: number;
  believers: number;
  meanFaith: number;
  prayers: number;
  answered: number;
  prophets: number; // living people the god has spoken to
  creeds: number[]; // living people who hold each commandment
  sermons: number; // this year
  converted: number; // people brought to belief by preaching this year
  alms: number; // food given to the hungry because of a commandment this year
  raids: number;
  killed: number;
  wars: number; // wars under way at the end of the year
  recipes: number; // ways of making things that at least one living person knows
  inventions: number; // new ones this year
  attempts: number; // things tried this year, most of which came to nothing
  crafted: number; // known things made this year
  meanUse: number[]; // mean over living adults of their best item at each use
  maxUse: number[];
}

export interface Counters {
  nextAgent: number;
  nextStruct: number;
  nextSettlement: number;
  births: number;
  deaths: number;
  starved: number;
  thirst: number;
  oldAge: number;
  exposure: number;
  other: number;
  structVersion: number;
  popRecord: number; // highest population milestone announced
  oldestAge: number; // oldest age anyone has died at
  firsts: number; // bitmask of first-ever events already recorded
  knowers: number[]; // living people who hold each kind of knowledge
  common: number; // bitmask: knowledge already recorded as held by half the world
  fields: number; // tiles under cultivation
  nextAnimal: number;
  hunted: number; // animals killed by hunters this year
  animalStarved: number; // animals starved this year
  sick: number; // people sick right now
  plagueCases: number; // in the current outbreak
  plagueDead: number; // in the current outbreak
  prayers: number; // this year
  answered: number; // this year
  faithMark: number; // bitmask: 1 = belief exists, 2 = half the world believes
  sermons: number; // this year
  converted: number; // this year
  alms: number; // food given under a commandment this year
  raids: number; // thefts from other people's huts this year
  killed: number; // people killed by people this year
  attempts: number; // things people tried to make this year
  inventions: number; // of which were new and worth keeping
  crafted: number; // known things made this year
  bestUse: number[]; // the best thing ever made in this world at each use
}

export interface SimState {
  cfg: SimConfig;
  tick: number;
  rng: RngState;
  world: World;
  agents: Agent[];
  people: Map<number, Person>;
  structures: Structure[];
  animals: Animal[];
  settlements: Settlement[];
  feuds: Feud[];
  recipes: Recipe[];
  events: SimEvent[];
  history: YearStats[];
  c: Counters;
  possessed: number; // id of the person the player inhabits, -1 if none
  /** What the player has made of themselves: the name people know them by, and the commandment last given. */
  god: { name: string; decree: number };
}
