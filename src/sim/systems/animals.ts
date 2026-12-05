import { ticksPerYear } from '../core/config';
import type { Animal } from '../core/state';
import { rint, rnd } from '../core/rng';
import { Biome, MOVE_COST } from '../world/world';
import type { Simulation } from '../sim';

/**
 * Wild grazers. They eat the same vegetation people forage, avoid people, keep loosely together,
 * breed when fat and starve when the grass runs out. Nothing sets their numbers but the land and the hunters.
 */
const DX = [0, 1, -1, 0, 0, 1, 1, -1, -1];
const DY = [0, 0, 0, 1, -1, 1, -1, 1, -1];

export function seedAnimals(sim: Simulation) {
  const s = sim.s;
  const world = s.world;
  const { w, h } = world;
  let land = 0;
  for (let i = 0; i < w * h; i++) if (world.foodCap[i] > 0.4) land++;
  const want = Math.round(land * s.cfg.animalDensity);
  const tpy = ticksPerYear(s.cfg);
  for (let tries = 0; s.animals.length < want && tries < want * 40; tries++) {
    const x = 2 + rint(s.rng, w - 4), y = 2 + rint(s.rng, h - 4);
    if (world.biome[y * w + x] !== Biome.Grass) continue;
    const herd = 4 + rint(s.rng, 6);
    for (let k = 0; k < herd && s.animals.length < want; k++) {
      const ax = x + rint(s.rng, 5) - 2, ay = y + rint(s.rng, 5) - 2;
      if (MOVE_COST[world.biome[ay * w + ax]] === 0) continue;
      spawnAnimal(sim, ax, ay, 0.5 + 0.3 * rnd(s.rng), -Math.round(rnd(s.rng) * 5 * tpy));
    }
  }
  sim.rebuildAnimalGrid();
}

export function spawnAnimal(sim: Simulation, x: number, y: number, fat: number, born: number): Animal {
  const s = sim.s;
  const an: Animal = { id: s.c.nextAnimal++, x, y, fat, born, alive: true };
  s.animals.push(an);
  sim.animalById.set(an.id, an);
  return an;
}

export function killAnimal(sim: Simulation, an: Animal) {
  if (!an.alive) return;
  an.alive = false;
  sim.animalById.delete(an.id);
  sim.anyDeadAnimal = true;
}

export function stepAnimals(sim: Simulation) {
  const s = sim.s;
  const list = s.animals;
  if (list.length === 0) return;
  const cfg = s.cfg;
  const world = s.world;
  const { w, h, food, biome, wall } = world;
  const tick = s.tick;
  const step = cfg.animalStep;
  const stubble = cfg.animalStubble;
  const maxAge = cfg.animalMaxAge * ticksPerYear(cfg);
  const n = list.length; // the newborn wait their turn
  for (let k = 0; k < n; k++) {
    const an = list[k];
    if (!an.alive || (tick + an.id) % step !== 0) continue;
    // Who is close: people to run from, and the rest of the herd to stay with.
    let hx = 0, hy = 0, hd = 99;
    sim.near(an.x, an.y, 4, (p) => {
      const d = Math.max(Math.abs(p.x - an.x), Math.abs(p.y - an.y));
      if (d < hd) { hd = d; hx = p.x; hy = p.y; }
    });
    let cx = 0, cy = 0, cn = 0;
    sim.nearAnimals(an.x, an.y, 6, (o) => { if (o !== an) { cx += o.x; cy += o.y; cn++; } });
    if (cn > 0) { cx /= cn; cy /= cn; }
    const moves = hd < 99 ? 2 : 1; // a frightened animal bolts
    for (let m = 0; m < moves; m++) {
      let best = 0;
      let bv = -Infinity;
      for (let c = 0; c < 9; c++) {
        const x = an.x + DX[c], y = an.y + DY[c];
        if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) continue;
        const j = y * w + x;
        if (MOVE_COST[biome[j]] === 0 || wall[j] > 0) continue;
        // Grass here, and a glance at what lies further the same way, so a herd on grazed-out ground moves on.
        const j2 = (y + DY[c]) * w + x + DX[c];
        let v = Math.min(Math.max(0, food[j] - stubble), 1.2) + (c > 0 ? 0.6 * Math.min(Math.max(0, food[j2] - stubble), 1.2) : 0) + 0.3 * rnd(s.rng);
        if (hd < 99) v += 3 * Math.max(Math.abs(x - hx), Math.abs(y - hy));
        if (cn > 0) v -= 0.06 * Math.max(Math.abs(x - cx), Math.abs(y - cy));
        if (cn > 5 && c === 0) v -= 0.3; // a crowded herd spreads out
        if (v > bv) { bv = v; best = c; }
      }
      an.x += DX[best];
      an.y += DY[best];
    }
    const here = an.y * w + an.x;
    const eat = Math.min(food[here] - stubble, cfg.animalGraze); // grazers crop the grass, they do not dig it up
    if (eat > 0) { food[here] -= eat; an.fat = Math.min(1, an.fat + eat * cfg.animalGain); }
    an.fat -= cfg.animalMetab;
    if (an.fat <= 0) { killAnimal(sim, an); s.c.animalStarved++; continue; }
    if (tick - an.born > maxAge) { killAnimal(sim, an); continue; }
    if (an.fat > cfg.animalBreedFat && list.length < cfg.maxAnimals && rnd(s.rng) < cfg.animalBreedChance) {
      an.fat -= 0.4;
      spawnAnimal(sim, an.x, an.y, 0.35, tick);
    }
  }
  if (sim.anyDeadAnimal) {
    s.animals = list.filter((a) => a.alive);
    sim.anyDeadAnimal = false;
    if (s.animals.length === 0) sim.ev({ t: tick, type: 'herdsgone' });
  }
  sim.rebuildAnimalGrid();
}

/** Nearest animal an agent could go after, or undefined. */
export function findPrey(sim: Simulation, x: number, y: number, r: number): Animal | undefined {
  const world = sim.s.world;
  const land = world.landId[y * world.w + x];
  let best: Animal | undefined;
  let bd = 99;
  sim.nearAnimals(x, y, r, (an) => {
    const d = Math.max(Math.abs(an.x - x), Math.abs(an.y - y));
    if (d < bd && world.landId[an.y * world.w + an.x] === land) { bd = d; best = an; }
  });
  return best;
}
