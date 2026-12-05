import type { SimConfig } from '../core/config';
import type { World } from '../world/world';

const SEASON_TEMP = [0, 0.15, 0, -0.25];

export function seasonOf(cfg: SimConfig, tick: number): number {
  const day = Math.floor(tick / cfg.ticksPerDay) % cfg.daysPerYear;
  return Math.floor((day * 4) / cfg.daysPerYear);
}

/** Effective temperature of a tile in the current season. */
export function seasonalTemp(baseTemp: number, season: number): number {
  return baseTemp + SEASON_TEMP[season];
}

/** Plant growth multiplier 0..~1.15 from temperature and season. */
export function growthFactor(baseTemp: number, season: number): number {
  const g = (baseTemp + SEASON_TEMP[season] - 0.2) * 2.5;
  const c = g < 0 ? 0 : g > 1 ? 1 : g;
  return season === 0 ? c * 1.15 : c;
}

/**
 * Vegetation: each tile is updated once per day (rows are striped across the day's ticks).
 * Food grows logistically, so tiles stripped bare recover slowly; in cold seasons it decays.
 */
export function stepVegetation(world: World, cfg: SimConfig, tick: number) {
  const { w, h, food, foodCap, wood, woodCap, temp } = world;
  const tpd = cfg.ticksPerDay;
  const season = seasonOf(cfg, tick);
  const phase = tick % tpd;
  const r = cfg.foodRegrow * cfg.growthMult;
  for (let y = phase; y < h; y += tpd) {
    let i = y * w;
    for (let x = 0; x < w; x++, i++) {
      const cap = foodCap[i];
      if (cap <= 0) continue;
      const g = growthFactor(temp[i], season);
      let f = food[i];
      if (g > 0) f += r * g * (f + 0.15 * cap) * (1 - f / cap);
      if (g < 0.15) f -= f * cfg.winterDecay * (1 - g / 0.15);
      food[i] = f < 0 ? 0 : f > cap ? cap : f;
      const wc = woodCap[i];
      if (wc > 0 && wood[i] < wc) wood[i] = Math.min(wc, wood[i] + wc * cfg.woodRegrow * g);
    }
  }
}
