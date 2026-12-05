import type { SimConfig } from '../sim/core/config';
import type { SimEvent, Settlement, YearStats } from '../sim/core/state';
import type { SaveMeta } from '../save';
import type { Command, InspectData } from '../sim/sim';
import type { EraReport, ScienceDiscovery, ScienceProgress } from '../sim/systems/era';

export type ToWorker =
  | { t: 'init'; cfg: Partial<SimConfig> }
  | { t: 'speed'; tps: number } // 0 = paused, Infinity = max
  | { t: 'cmd'; cmd: Command }
  | { t: 'inspect'; id: number }
  /** Write the whole world to this browser's storage. The worker does it, so the page never has to copy the world. */
  | { t: 'save'; id: string; name: string; auto: boolean; scenario: string; cam?: SaveMeta['cam'] }
  | { t: 'load'; id: string }
  | { t: 'export' }
  | { t: 'import'; text: string; name: string }
  /** Run this many years flat out, sending only progress and a frame now and then. */
  | { t: 'skip'; years: number }
  | { t: 'era'; years: number }
  | { t: 'stopskip' }
  | { t: 'history' };

export interface WorldMsg {
  t: 'world';
  w: number;
  h: number;
  seed: number;
  seaLevel: number;
  elev: Float32Array;
  biome: Uint8Array;
  temp: Float32Array;
  moist: Float32Array;
  version: number;
}

export interface LayersMsg {
  t: 'layers';
  wood: Uint8Array; // 0..3 density level
  food: Uint8Array; // 0 stripped bare, 1 normal, 2 lush, 3 parched by drought
  farm: Uint8Array; // 1 where the tile is a sown field
  wall: Uint8Array; // palisades: 1 a stake standing, 2 a stake marked out but not yet set, 3 a gap left as a gate
}

/** kind: 0 hut, 1 house, 2 hall. raising: a hall that still needs wood carried to it. */
export interface StructView { id: number; x: number; y: number; settlement: number; food: number; kind: number; raising: boolean }

export interface FrameStats {
  pop: number;
  year: number;
  day: number;
  season: number;
  tod: number;
  tps: number;
  huts: number;
  births: number;
  deaths: number;
  seed: number;
  know: number[]; // living people who hold each kind of knowledge (farming)
  fields: number;
  animals: number;
  hunted: number; // so far this year
  sick: number;
  believers: number;
  praying: number; // prayers waiting for an answer right now
  prayAt: number; // tile index of one of them, -1 if none
  raids: number; // thefts so far this year
  killed: number; // people killed by people so far this year
  /** What people make: counted from the recipes living people hold, about once a second. */
  craft: { known: number; ever: number; tried: number; found: number; top: { name: string; how: string; knowers: number; use: string }[] };
  science: { discoveries: ScienceDiscovery[]; progress: ScienceProgress | null };
  /** The god's own following: the name people use, the commandment in force, the prophets, and what preaching did this year. */
  faith: { name: string; decree: number; max: number; prophets: { id: number; name: string; x: number; y: number; since: number }[]; creeds: number[]; sermons: number; converted: number; alms: number };
  /** Rule, counted from the settlements and people as they are: led settlements, halls standing, closed palisades, people held captive, and each settlement that others answer to. */
  rule: { leaders: number; halls: number; walled: number; captives: number; realms: { id: number; name: string; ruler: string; title: string; subjects: string[] }[] };
  /** Wars under way: settlement ids and names, and those killed in each so far. */
  wars: { a: number; b: number; an: string; bn: string; dead: number; year: number }[];
}

/** Per-agent stride in FrameMsg.agents. */
export const AGENT_STRIDE = 10; // id, x, y, stage, sex, skin, hair, act (-1 asleep), settlement, flags (1 sick, 2 praying, 4 fighting, 8 prophet, 16 held captive, 32 leads a settlement)

export interface FrameMsg {
  t: 'frame';
  tick: number;
  n: number;
  agents: Float32Array;
  /** Wild animals, stride 3: id, x, y. */
  animals: Float32Array;
  na: number;
  structs?: StructView[];
  settlements?: (Settlement & { foundedYear: number })[];
  stats: FrameStats;
  events: (SimEvent & { year: number })[];
  /** The saved projection is sent on the first frame of a world. */
  era?: EraReport | null;
  inspect?: InspectData | null;
  possessed: number;
  /** True on the first frame of a new or loaded world: the client should drop what it knew. */
  fresh: boolean;
}

export interface SavedMsg { t: 'saved'; ok: boolean; auto: boolean; meta: SaveMeta }
/** A world was read back from storage or from a file (ok), or could not be. */
export interface LoadedMsg { t: 'loaded'; ok: boolean; file: boolean; name: string; meta?: SaveMeta }
export interface ExportMsg { t: 'export'; blob: Blob; seed: number; year: number }

/** What happened while time was let pass. Every number is counted from the simulation's own yearly records and events. */
export interface SkipSummary {
  fromYear: number; toYear: number;
  seconds: number;
  stopped: boolean; extinct: boolean;
  popFrom: number; popTo: number; popMin: number; popMinYear: number; popMax: number; popMaxYear: number;
  births: number; deaths: number; starved: number; killed: number; sickDead: number;
  settlementsFrom: number; settlementsTo: number; founded: number; abandoned: number; merged: number;
  wars: number; warDead: number;
  /** Rule: leaders chosen or followed by a child, halls raised, palisades closed, settlements that gave in to another, risings against a lord, people taken captive. */
  leaders: number; halls: number; walled: number; submitted: number; revolts: number; captured: number;
  recipesFrom: number; recipesTo: number; invented: number; records: number; lostCrafts: number;
  science: number;
  farmersFrom: number; farmersTo: number;
  believersFrom: number; believersTo: number; prophetsDied: number;
  famines: number; plagues: number;
  /** Population at the end of each year that passed, for the small chart. */
  pop: number[];
}
export interface SkipMsg { t: 'skip'; done: boolean; fromYear: number; year: number; toYear: number; pop: number; yearsPerSec: number; summary?: SkipSummary }
export interface HistoryMsg { t: 'history'; rows: YearStats[] }
export type EraMsg = { t: 'era'; report: EraReport | null };

export type FromWorker = WorldMsg | LayersMsg | FrameMsg | SavedMsg | LoadedMsg | ExportMsg | SkipMsg | HistoryMsg | EraMsg;
