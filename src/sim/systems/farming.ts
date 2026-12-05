import type { SimConfig } from '../core/config';
import type { Agent, Structure } from '../core/state';
import { Biome, World } from '../world/world';
import type { Simulation } from '../sim';
import { G } from '../agents/genome';

/** A field can be sown on open ground close enough to fresh water to carry it there. */
export function canSow(world: World, cfg: SimConfig, j: number): boolean {
  const b = world.biome[j];
  return (b === Biome.Grass || b === Biome.Dry) && world.struct[j] === -1 && world.farm[j] === 0 && world.waterDist[j] <= cfg.farmWaterDist;
}

/** How much more land the household wants under crops, 0..1. Set by findField. */
export let fieldNeed = 0;

const R = 4;

/** Best tile near home for a new field, or -1. Fields are kept together, close to the hut. */
export function findField(sim: Simulation, a: Agent, home: Structure): number {
  const s = sim.s;
  const world = s.world;
  const { w, h, farm, landId } = world;
  const land = landId[a.y * w + a.x];
  let fields = 0;
  let best = -1;
  let bv = -Infinity;
  for (let y = Math.max(1, home.y - R); y <= Math.min(h - 2, home.y + R); y++) {
    for (let x = Math.max(1, home.x - R); x <= Math.min(w - 2, home.x + R); x++) {
      const j = y * w + x;
      if (farm[j] !== 0) { fields++; continue; }
      if (landId[j] !== land || !canSow(world, s.cfg, j)) continue;
      const d = Math.max(Math.abs(x - home.x), Math.abs(y - home.y));
      const joined = farm[j - 1] !== 0 || farm[j + 1] !== 0 || farm[j - w] !== 0 || farm[j + w] !== 0;
      const v = -d + (joined ? 1.5 : 0);
      if (v > bv) { bv = v; best = j; }
    }
  }
  const want = s.cfg.fieldsPerHousehold * (0.5 + a.genes[G.Industry]) * (1 + s.cfg.useDig * a.bonus[3]); // U.Dig: a better digging tool works more land
  fieldNeed = fields >= want ? 0 : (want - fields) / want;
  return fieldNeed > 0 ? best : -1;
}
