import type { SimConfig } from '../sim/core/config';
import type { SimEvent, Settlement } from '../sim/core/state';
import type { Command, InspectData } from '../sim/sim';

export type ToWorker =
  | { t: 'init'; cfg: Partial<SimConfig> }
  | { t: 'speed'; tps: number } // 0 = paused, Infinity = max
  | { t: 'cmd'; cmd: Command }
  | { t: 'inspect'; id: number };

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
  food: Uint8Array; // 0 stripped bare, 1 normal, 2 lush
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
}

/** Per-agent stride in FrameMsg.agents. */
export const AGENT_STRIDE = 9; // id, x, y, stage, sex, skin, hair, act (-1 asleep), settlement

export interface FrameMsg {
  t: 'frame';
  tick: number;
  n: number;
  agents: Float32Array;
  structs?: StructView[];
  settlements?: Settlement[];
  stats: FrameStats;
  events: SimEvent[];
  inspect?: InspectData | null;
}

export type FromWorker = WorldMsg | LayersMsg | FrameMsg;
