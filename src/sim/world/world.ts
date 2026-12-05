// World data: per-tile typed-array layers. Part of SimState (structured-cloneable).
export const enum Biome {
  Deep = 0,
  Ocean = 1,
  Lake = 2,
  River = 3,
  Sand = 4,
  Grass = 5,
  Forest = 6,
  Dry = 7,
  Tundra = 8,
  Hill = 9,
  Mountain = 10,
  Snow = 11,
}
export const BIOME_NAMES = ['Deep ocean', 'Ocean', 'Lake', 'River', 'Beach', 'Grassland', 'Forest', 'Drylands', 'Tundra', 'Hills', 'Mountain', 'Snow peak'];

/** Ticks needed to enter a tile; 0 = impassable. */
export const MOVE_COST = [0, 0, 0, 2, 1, 1, 1, 1, 1, 2, 0, 0];
/** Food capacity per tile (food units) at fertility 1. */
export const FOOD_CAP = [0, 0, 0, 0, 0.15, 2.2, 3.4, 0.5, 0.6, 0.8, 0, 0];
/** Wood capacity per tile. */
export const WOOD_CAP = [0, 0, 0, 0, 0, 0.0, 6, 0, 0, 0.5, 0, 0];

export const NO_WATER = 65535;

export interface World {
  w: number;
  h: number;
  elev: Float32Array;
  moist: Float32Array;
  temp: Float32Array; // annual base temperature 0..1
  biome: Uint8Array;
  fert: Float32Array;
  food: Float32Array;
  foodCap: Float32Array;
  wood: Float32Array;
  woodCap: Float32Array;
  waterDist: Uint16Array; // walking distance to a tile where one can drink (0 = here)
  landId: Uint16Array; // connected walkable region, 0 = not walkable
  struct: Int32Array; // structure id on tile, -1 none
  drought: Int32Array; // tick until which nothing much grows here, 0 = none
  farm: Int32Array; // 0 = wild; otherwise 1 + the tick the field was last sown or harvested by a farmer
  wall: Int32Array; // palisades: 0 none, settlement id + 1 a stake standing, negative = planned or a gate (see systems/society.ts)
  enc: Int32Array; // ground inside a palisade: settlement id + 1 once it is closed, negative while it is being built
  version: number; // bumped when terrain changes
}

export const isWalkable = (w: World, i: number) => MOVE_COST[w.biome[i]] > 0;
export const isFresh = (b: number) => b === Biome.Lake || b === Biome.River;
export const isWater = (b: number) => b <= Biome.River;
