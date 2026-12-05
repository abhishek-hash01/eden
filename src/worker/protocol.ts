import type { SimConfig } from '../sim/core/config';
import type { SimEvent, SimState, Settlement } from '../sim/core/state';
import type { Command, InspectData } from '../sim/sim';

export type ToWorker =
  | { t: 'init'; cfg: Partial<SimConfig> }
  | { t: 'speed'; tps: number } // 0 = paused, Infinity = max
  | { t: 'cmd'; cmd: Command }
  | { t: 'inspect'; id: number }
  | { t: 'save'; id: string; name: string }
  | { t: 'load'; state: SimState };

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
}

export interface StructView { id: number; x: number; y: number; settlement: number; food: number }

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
  know: number[]; // living people who hold each kind of knowledge (farming, storage, tools)
  fields: number;
  animals: number;
  hunted: number; // so far this year
  sick: number;
}

/** Per-agent stride in FrameMsg.agents. */
export const AGENT_STRIDE = 10; // id, x, y, stage, sex, skin, hair, act (-1 asleep), settlement, sick

export interface FrameMsg {
  t: 'frame';
  tick: number;
  n: number;
  agents: Float32Array;
  /** Wild animals, stride 3: id, x, y. */
  animals: Float32Array;
  na: number;
  structs?: StructView[];
  settlements?: Settlement[];
  stats: FrameStats;
  events: SimEvent[];
  inspect?: InspectData | null;
  possessed: number;
  /** True on the first frame of a new or loaded world: the client should drop what it knew. */
  fresh: boolean;
}

export interface SavedMsg { t: 'saved'; id: string; name: string; seed: number; year: number; pop: number; state: SimState }

export type FromWorker = WorldMsg | LayersMsg | FrameMsg | SavedMsg;
