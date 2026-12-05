import type { SimConfig } from '../core/config';
import { hash2 } from '../core/rng';
import { fbm } from './noise';
import { Biome, FOOD_CAP, MOVE_COST, NO_WATER, WOOD_CAP, World, isFresh } from './world';

export function generateWorld(cfg: SimConfig): World {
  const w = cfg.width;
  const h = cfg.height;
  const n = w * h;
  const seed = cfg.seed | 0;
  const world: World = {
    w, h,
    elev: new Float32Array(n),
    moist: new Float32Array(n),
    temp: new Float32Array(n),
    biome: new Uint8Array(n),
    fert: new Float32Array(n),
    food: new Float32Array(n),
    foodCap: new Float32Array(n),
    wood: new Float32Array(n),
    woodCap: new Float32Array(n),
    waterDist: new Uint16Array(n),
    landId: new Uint16Array(n),
    wall: new Int32Array(n),
    enc: new Int32Array(n),
    struct: new Int32Array(n).fill(-1),
    farm: new Int32Array(n),
    drought: new Int32Array(n),
    version: 1,
  };
  const { elev, moist, temp } = world;

  // 1. Elevation: fractal noise shaped so the map edge is ocean.
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const nx = (x / w) * 2 - 1;
      const ny = (y / h) * 2 - 1;
      const edge = 1 - (1 - nx * nx) * (1 - ny * ny);
      const base = fbm(seed, x / 52, y / 52, 5);
      const cont = fbm(seed + 7919, x / 120, y / 120, 2);
      let e = base * 0.72 + cont * 0.42 - 0.07 + cfg.landBias;
      e -= 0.6 * edge * edge * edge + 0.12 * edge;
      if (cfg.continents === 2) e -= 0.7 * Math.max(0, 1 - Math.abs(nx + (fbm(seed + 333, y / 40, 0.5, 2) - 0.5) * 0.25) / 0.17);
      elev[y * w + x] = e;
    }
  }
  // Normalise so that exactly `landFraction` of tiles are above sea level and the highest peak is 1.
  {
    const sorted = Float32Array.from(elev).sort();
    const cut = sorted[Math.min(n - 1, Math.floor(n * (1 - cfg.landFraction)))];
    const lo = sorted[0];
    const hi = sorted[n - 1];
    const sl = cfg.seaLevel;
    for (let i = 0; i < n; i++) {
      const e = elev[i];
      if (e >= cut) {
        const t = (e - cut) / Math.max(1e-6, hi - cut);
        elev[i] = sl + (0.55 * t + 0.45 * t * t) * (1 - sl) + 1e-4;
      } else elev[i] = sl - ((cut - e) / Math.max(1e-6, cut - lo)) * sl - 1e-4;
    }
  }

  // 2. Rivers: walk downhill from high sources, carving through local minima.
  const river = new Uint8Array(n);
  const sea = cfg.seaLevel;
  let placed = 0;
  for (let attempt = 0; attempt < cfg.riverSources * 40 && placed < cfg.riverSources; attempt++) {
    const sx = Math.floor(hash2(seed + 31, attempt, 1) * w);
    const sy = Math.floor(hash2(seed + 31, attempt, 2) * h);
    let i = sy * w + sx;
    const hgt = (elev[i] - sea) / (1 - sea);
    if (hgt < 0.3 || hgt > 0.8 || river[i]) continue;
    placed++;
    let cur = elev[i];
    for (let step = 0; step < 600; step++) {
      river[i] = 1;
      if (cur < elev[i]) elev[i] = cur; // carve
      const x = i % w;
      const y = (i / w) | 0;
      if (x <= 0 || y <= 0 || x >= w - 1 || y >= h - 1) break;
      let best = -1;
      let bestE = Infinity;
      for (let d = 0; d < 4; d++) {
        const j = d === 0 ? i - 1 : d === 1 ? i + 1 : d === 2 ? i - w : i + w;
        if (river[j] && elev[j] >= cur) continue; // do not loop back uphill onto ourselves
        const ej = elev[j] + hash2(seed + 97, j, step) * 0.004;
        if (ej < bestE) { bestE = ej; best = j; }
      }
      if (best < 0) break;
      cur = Math.min(cur, elev[best]) - 0.0004;
      i = best;
      if (elev[i] < sea) break;
      if (river[i]) { break; } // joined another river
    }
  }

  // 3. Ocean flood fill from the border; other below-sea water is lake.
  const ocean = floodOcean(elev, w, h, sea);
  const queue = new Int32Array(n);
  let qh = 0, qt = 0;

  // 4. Moisture: noise + proximity to fresh water.
  const fresh = new Uint8Array(n);
  for (let i = 0; i < n; i++) if ((elev[i] < sea && !ocean[i]) || (river[i] && elev[i] >= sea)) fresh[i] = 1;
  const fd = new Uint8Array(n).fill(255);
  qh = 0; qt = 0;
  for (let i = 0; i < n; i++) if (fresh[i]) { fd[i] = 0; queue[qt++] = i; }
  while (qh < qt) {
    const i = queue[qh++];
    const d = fd[i];
    if (d >= 9) continue;
    const x = i % w;
    const tryN = (j: number) => { if (fd[j] === 255) { fd[j] = d + 1; queue[qt++] = j; } };
    if (x > 0) tryN(i - 1);
    if (x < w - 1) tryN(i + 1);
    if (i >= w) tryN(i - w);
    if (i < n - w) tryN(i + w);
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let m = fbm(seed + 4241, x / 44, y / 44, 4) * 0.95 - 0.02;
      if (fd[i] < 9) m += 0.3 * (1 - fd[i] / 9);
      moist[i] = Math.min(1, Math.max(0, m));
      const lat = y / h; // north is cold, south is warm
      const above = Math.max(0, (elev[i] - sea) / (1 - sea));
      temp[i] = Math.min(1, Math.max(0, 0.16 + 0.72 * lat - above * 0.5 + (fbm(seed + 911, x / 60, y / 60, 2) - 0.5) * 0.16));
    }
  }

  // 5. Biomes + resources.
  for (let i = 0; i < n; i++) classifyTile(world, cfg, i, ocean[i] === 1, river[i] === 1, true);

  computeRegions(world);
  return world;
}

/** Marks below-sea tiles connected to the map border (ocean). Other below-sea tiles are lakes. */
export function floodOcean(elev: Float32Array, w: number, h: number, sea: number): Uint8Array {
  const n = w * h;
  const ocean = new Uint8Array(n);
  const queue = new Int32Array(n);
  let qh = 0, qt = 0;
  const push = (i: number) => {
    if (!ocean[i] && elev[i] < sea) { ocean[i] = 1; queue[qt++] = i; }
  };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  while (qh < qt) {
    const i = queue[qh++];
    const x = i % w;
    if (x > 0) push(i - 1);
    if (x < w - 1) push(i + 1);
    if (i >= w) push(i - w);
    if (i < n - w) push(i + w);
  }
  return ocean;
}

/** Assign biome, fertility and resource caps for one tile. `fill` also sets current resources to cap. */
export function classifyTile(world: World, cfg: SimConfig, i: number, isOcean: boolean, isRiver: boolean, fill: boolean) {
  const sea = cfg.seaLevel;
  const e = world.elev[i];
  const m = world.moist[i];
  const t = world.temp[i];
  let b: Biome;
  const hgt = (e - sea) / (1 - sea); // 0 at the shore, 1 at the highest peak
  if (e < sea) b = !isOcean ? Biome.Lake : e < sea * 0.62 ? Biome.Deep : Biome.Ocean;
  else if (hgt > 0.74) b = Biome.Snow;
  else if (hgt > 0.56) b = Biome.Mountain;
  else if (isRiver) b = Biome.River;
  else if (hgt > 0.4) b = Biome.Hill;
  else if (hgt < 0.022) b = Biome.Sand;
  else if (t < 0.2) b = Biome.Tundra;
  else if (m < 0.33) b = Biome.Dry;
  else if (m > 0.56) b = Biome.Forest;
  else b = Biome.Grass;
  world.biome[i] = b;
  const fert = Math.min(1, Math.max(0.05, 0.25 + m * 0.9));
  world.fert[i] = fert;
  world.foodCap[i] = FOOD_CAP[b] * fert * (i % world.w >= world.w / 2 ? cfg.eastFertility : 1);
  world.woodCap[i] = WOOD_CAP[b] * (0.5 + 0.5 * fert);
  if (fill) {
    world.food[i] = world.foodCap[i] * 0.8;
    world.wood[i] = world.woodCap[i];
  } else {
    world.food[i] = Math.min(world.food[i], world.foodCap[i]);
    world.wood[i] = Math.min(world.wood[i], world.woodCap[i]);
  }
}

/** Recompute walkable region ids and the distance-to-drinkable-water field. Call after terrain edits. */
export function computeRegions(world: World) {
  const { w, h, biome, landId, waterDist } = world;
  const n = w * h;
  const queue = new Int32Array(n);
  landId.fill(0);
  let next = 1;
  for (let s = 0; s < n; s++) {
    if (landId[s] || MOVE_COST[biome[s]] === 0) continue;
    const id = next < 65535 ? next++ : 65535;
    let qh = 0, qt = 0;
    landId[s] = id;
    queue[qt++] = s;
    while (qh < qt) {
      const i = queue[qh++];
      const x = i % w;
      const visit = (j: number) => { if (!landId[j] && MOVE_COST[biome[j]] > 0) { landId[j] = id; queue[qt++] = j; } };
      if (x > 0) visit(i - 1);
      if (x < w - 1) visit(i + 1);
      if (i >= w) visit(i - w);
      if (i < n - w) visit(i + w);
    }
  }
  computeWater(world);
}

/** The distance-to-drinkable-water field alone. Palisade stakes are in the way like rock is. Call when a stake goes up or comes down. */
export function computeWater(world: World) {
  const { w, h, biome, waterDist, wall } = world;
  const n = w * h;
  const queue = new Int32Array(n);
  // Drinkable = walkable tile that is a river or touches fresh water.
  waterDist.fill(NO_WATER);
  let qh = 0, qt = 0;
  for (let i = 0; i < n; i++) {
    if (MOVE_COST[biome[i]] === 0 || wall[i] > 0) continue;
    const x = i % w;
    const drink = isFresh(biome[i]) ||
      (x > 0 && isFresh(biome[i - 1])) || (x < w - 1 && isFresh(biome[i + 1])) ||
      (i >= w && isFresh(biome[i - w])) || (i < n - w && isFresh(biome[i + w]));
    if (drink) { waterDist[i] = 0; queue[qt++] = i; }
  }
  while (qh < qt) {
    const i = queue[qh++];
    const d = waterDist[i] + 1;
    const x = i % w;
    const visit = (j: number) => { if (waterDist[j] === NO_WATER && MOVE_COST[biome[j]] > 0 && wall[j] <= 0) { waterDist[j] = d; queue[qt++] = j; } };
    if (x > 0) visit(i - 1);
    if (x < w - 1) visit(i + 1);
    if (i >= w) visit(i - w);
    if (i < n - w) visit(i + w);
  }
}
