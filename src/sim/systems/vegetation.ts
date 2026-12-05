import type { SimConfig } from '../core/config';
import type { SimState } from '../core/state';
import { ticksPerYear } from '../core/config';
import { Biome } from '../world/world';
import { hasScience, Science } from './era';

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
 * A sown field holds more and grows faster, but only while farmers keep working it.
 */
export function stepVegetation(s: SimState) {
  const world = s.world, cfg = s.cfg, tick = s.tick;
  const { w, h, food, foodCap, wood, woodCap, temp, farm, biome, struct, drought } = world;
  const fallow = cfg.farmFallowYears * ticksPerYear(cfg);
  const tpd = cfg.ticksPerDay;
  const season = seasonOf(cfg, tick);
  const phase = tick % tpd;
  const r = cfg.foodRegrow * cfg.growthMult;
  const farmRate = r * cfg.farmGrowth * (hasScience(s, Science.SeedSelection) ? 1.15 : 1);
  const irrigation = hasScience(s, Science.Irrigation);
  for (let y = phase; y < h; y += tpd) {
    let i = y * w;
    for (let x = 0; x < w; x++, i++) {
      let cap = foodCap[i];
      let rate = r;
      if (farm[i] !== 0) {
        const b = biome[i];
        if (struct[i] >= 0 || (b !== Biome.Grass && b !== Biome.Dry) || tick - farm[i] > fallow) { farm[i] = 0; s.c.fields--; }
        else { if (cap < cfg.farmCap) cap = cfg.farmCap; rate = farmRate; }
      }
      if (cap <= 0) continue;
      let g = growthFactor(temp[i], season);
      let f = food[i];
      if (drought[i] !== 0) {
        if (tick >= drought[i]) drought[i] = 0;
        else if (irrigation && farm[i] !== 0) {
          g *= (1 + cfg.droughtGrowth) / 2;
          f -= f * cfg.droughtDecay / 2;
        } else { g *= cfg.droughtGrowth; f -= f * cfg.droughtDecay; }
      }
      if (g > 0) f += rate * g * (f + 0.15 * cap) * (1 - f / cap);
      if (g < 0.15) f -= f * cfg.winterDecay * (1 - g / 0.15);
      food[i] = f < 0 ? 0 : f > cap ? cap : f;
      const wc = woodCap[i];
      if (wc > 0 && wood[i] < wc) wood[i] = Math.min(wc, wood[i] + wc * cfg.woodRegrow * g);
    }
  }
}
