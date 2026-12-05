import { ticksPerYear } from '../core/config';
import { rint, rnd } from '../core/rng';
import type { Simulation } from '../sim';
import { killAnimal, spawnAnimal } from './animals';
import { endSickness, infect } from './plague';
import { answerPrayers, callProphet, decree } from './belief';
import type { SimEvent } from '../core/state';
import { randomGenome } from '../agents/genome';
import { addRel, cheb } from '../agents/relations';
import { Biome, MOVE_COST, isWater } from '../world/world';
import { classifyTile, computeRegions, floodOcean } from '../world/worldgen';
import { removeStructure } from './structures';
import { witness } from '../agents/memory';
import { MortalDo, mortalAct, possess, release } from './mortal';

/** Every way the player can touch the world. Commands are the only entry point, so a command log replays a timeline. */
export type Command =
  | { type: 'spawn'; x: number; y: number; n: number }
  | { type: 'herd'; x: number; y: number; n: number }
  | { type: 'plague'; x: number; y: number; r: number }
  | { type: 'drought'; x: number; y: number; r: number }
  | { type: 'meteor'; x: number; y: number; r: number }
  | { type: 'bless'; x: number; y: number; r: number }
  | { type: 'rain'; x: number; y: number; r: number }
  | { type: 'smite'; x: number; y: number; r: number }
  | { type: 'heal'; x: number; y: number; r: number }
  | { type: 'terrain'; x: number; y: number; r: number; delta: number }
  | { type: 'gene'; id: number; gene: number; value: number }
  | { type: 'prophet'; id: number }
  | { type: 'decree'; creed: number }
  | { type: 'godname'; name: string }
  | { type: 'possess'; id: number }
  | { type: 'release' }
  | { type: 'mortal'; do: MortalDo; dx?: number; dy?: number };

function forTiles(sim: Simulation, cx: number, cy: number, r: number, fn: (j: number, falloff: number) => void) {
  const { w, h } = sim.s.world;
  for (let y = Math.max(0, cy - r); y <= Math.min(h - 1, cy + r); y++) {
    for (let x = Math.max(0, cx - r); x <= Math.min(w - 1, cx + r); x++) {
      const d2 = (x - cx) * (x - cx) + (y - cy) * (y - cy);
      if (d2 > r * r + r) continue;
      fn(y * w + x, 1 - Math.sqrt(d2) / (r + 1));
    }
  }
}

/** After elevation edits: rebuild biomes, regions and deal with whoever was standing there. */
function reclassifyAll(sim: Simulation) {
  const s = sim.s;
  const world = s.world;
  const { w, h, biome, struct } = world;
  const ocean = floodOcean(world.elev, w, h, s.cfg.seaLevel);
  for (let i = 0; i < w * h; i++) {
    classifyTile(world, s.cfg, i, ocean[i] === 1, biome[i] === Biome.River, false);
    if (struct[i] >= 0) {
      if (MOVE_COST[biome[i]] === 0) { const st = sim.structById.get(struct[i]); if (st) removeStructure(sim, st); }
      else { world.foodCap[i] = 0; world.food[i] = 0; world.woodCap[i] = 0; world.wood[i] = 0; }
    }
  }
  computeRegions(world);
  world.version++;
  sim.recountLand();
  for (const a of s.agents) {
    const i = a.y * w + a.x;
    if (!a.alive || MOVE_COST[biome[i]] > 0) continue;
    let moved = false;
    for (let r = 1; r <= 2 && !moved; r++) {
      for (let dy = -r; dy <= r && !moved; dy++) {
        for (let dx = -r; dx <= r && !moved; dx++) {
          const x = a.x + dx, y = a.y + dy;
          if (x < 0 || y < 0 || x >= w || y >= h || MOVE_COST[biome[y * w + x]] === 0) continue;
          a.x = x; a.y = y; a.path.length = 0; moved = true;
        }
      }
    }
    if (!moved) sim.kill(a, isWater(biome[i]) ? 'drowning' : 'the rising earth');
  }
}

/** Log a divine act, but not once per brush stroke: repeats of the same act within two days are folded together. */
function quiet(sim: Simulation, e: SimEvent) {
  const ev = sim.s.events;
  for (let k = ev.length - 1; k >= 0 && k >= ev.length - 30; k--) {
    if (ev[k].type === 'divine' && ev[k].s === e.s && e.t - ev[k].t < 40) return;
  }
  sim.ev(e);
}

export function applyCommand(sim: Simulation, cmd: Command) {
  const s = sim.s;
  const world = s.world;
  const { w, h } = world;
  if (cmd.type === 'gene') {
    // Rewrite one inherited trait of one living person. Their body changes at once; their children inherit the new value.
    const a = sim.byId.get(cmd.id);
    if (!a || !(cmd.gene >= 0 && cmd.gene < a.genes.length) || !(cmd.value >= 0 && cmd.value <= 1)) return;
    a.genes[cmd.gene] = cmd.value;
    const rec = s.people.get(a.id);
    if (rec) rec.genes[cmd.gene] = cmd.value;
    quiet(sim, { t: s.tick, type: 'divine', s: 'gene', a: a.id, an: a.name, x: a.x, y: a.y });
    return;
  }
  if (cmd.type === 'prophet') { const a = sim.byId.get(cmd.id); if (a) callProphet(sim, a); return; }
  if (cmd.type === 'decree') { decree(sim, cmd.creed); return; }
  if (cmd.type === 'godname') { s.god.name = cmd.name.replace(/[^\p{L}\p{N} '\-]/gu, '').trim().slice(0, 24); return; }
  if (cmd.type === 'possess') { possess(sim, cmd.id); return; }
  if (cmd.type === 'release') { release(sim); return; }
  if (cmd.type === 'mortal') { mortalAct(sim, cmd.do, cmd.dx, cmd.dy); return; }
  if (cmd.x < 0 || cmd.y < 0 || cmd.x >= w || cmd.y >= h) return;
  sim.rebuildGrid();
  // People nearby see the hand of something they cannot explain, and remember it.
  const seen = (kind: string, r: number) => witness(sim, cmd.x, cmd.y, r + 9, 'miracle', kind);
  switch (cmd.type) {
    case 'spawn': {
      const made: number[] = [];
      for (let k = 0; k < cmd.n; k++) {
        for (let tries = 0; tries < 12; tries++) {
          const x = cmd.x + rint(s.rng, 5) - 2, y = cmd.y + rint(s.rng, 5) - 2;
          if (x < 0 || y < 0 || x >= w || y >= h || MOVE_COST[world.biome[y * w + x]] === 0) continue;
          const age = 16 + rnd(s.rng) * 10;
          const a = sim.spawnAgent({ x, y, sex: (k % 2) as 0 | 1, genes: randomGenome(s.rng), born: s.tick - Math.round(age * ticksPerYear(s.cfg)), mother: -1, father: -1, gen: 0, home: -1 });
          made.push(a.id);
          break;
        }
      }
      for (const i of made) for (const j of made) if (i !== j) addRel(sim.byId.get(i)!, j, 0.12);
      if (made.length) { seen('spawn', 2); sim.ev({ t: s.tick, type: 'divine', s: 'spawn', x: cmd.x, y: cmd.y, n: made.length }); }
      break;
    }
    case 'herd': {
      let made = 0;
      for (let k = 0; k < cmd.n; k++) {
        for (let tries = 0; tries < 12; tries++) {
          const x = cmd.x + rint(s.rng, 5) - 2, y = cmd.y + rint(s.rng, 5) - 2;
          if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1 || MOVE_COST[world.biome[y * w + x]] === 0) continue;
          spawnAnimal(sim, x, y, 0.7, s.tick - Math.round(rnd(s.rng) * 3 * ticksPerYear(s.cfg)));
          made++;
          break;
        }
      }
      sim.rebuildAnimalGrid();
      if (made) { seen('herd', 2); quiet(sim, { t: s.tick, type: 'divine', s: 'herd', x: cmd.x, y: cmd.y, n: made }); }
      break;
    }
    case 'bless': {
      forTiles(sim, cmd.x, cmd.y, cmd.r, (j, f) => {
        const b = world.biome[j];
        if (MOVE_COST[b] === 0 || b === Biome.River) return;
        world.moist[j] = Math.min(1, world.moist[j] + 0.3 * f);
        classifyTile(world, s.cfg, j, false, false, false);
        if (world.struct[j] >= 0) { world.foodCap[j] = 0; world.woodCap[j] = 0; }
        world.food[j] = world.foodCap[j];
      });
      world.version++;
      answerPrayers(sim, cmd.x, cmd.y, cmd.r + 4);
      seen('bless', cmd.r);
      quiet(sim, { t: s.tick, type: 'divine', s: 'bless', x: cmd.x, y: cmd.y });
      break;
    }
    case 'rain': {
      forTiles(sim, cmd.x, cmd.y, cmd.r, (j) => {
        world.food[j] = world.foodCap[j];
        world.wood[j] = Math.min(world.woodCap[j], world.wood[j] + world.woodCap[j] * 0.15);
      });
      answerPrayers(sim, cmd.x, cmd.y, cmd.r + 4);
      seen('rain', cmd.r);
      quiet(sim, { t: s.tick, type: 'divine', s: 'rain', x: cmd.x, y: cmd.y });
      break;
    }
    case 'smite': {
      let killed = 0;
      const victims: number[] = [];
      sim.near(cmd.x, cmd.y, cmd.r, (a) => { if (a.alive && cheb(a.x, a.y, cmd.x, cmd.y) <= cmd.r) victims.push(a.id); });
      for (const id of victims) { const a = sim.byId.get(id); if (a && a.alive) { sim.kill(a, 'divine wrath'); killed++; } }
      forTiles(sim, cmd.x, cmd.y, cmd.r, (j) => {
        world.food[j] = 0;
        world.wood[j] = 0;
        if (world.struct[j] >= 0) { const st = sim.structById.get(world.struct[j]); if (st) removeStructure(sim, st); }
      });
      sim.compact();
      sim.rebuildGrid();
      seen('smite', cmd.r);
      sim.ev({ t: s.tick, type: 'divine', s: 'smite', x: cmd.x, y: cmd.y, n: killed });
      break;
    }
    case 'heal': {
      let n = 0;
      sim.near(cmd.x, cmd.y, cmd.r, (a) => {
        if (!a.alive) return;
        a.health = 1;
        endSickness(sim, a, false); // the cured do not catch it again for years
        a.full = Math.max(a.full, 0.85);
        a.water = Math.max(a.water, 0.85);
        a.energy = Math.max(a.energy, 0.85);
        n++;
      });
      answerPrayers(sim, cmd.x, cmd.y, cmd.r);
      if (n) { seen('heal', cmd.r); sim.ev({ t: s.tick, type: 'divine', s: 'heal', x: cmd.x, y: cmd.y, n }); }
      break;
    }
    case 'plague': {
      let n = 0;
      sim.near(cmd.x, cmd.y, cmd.r, (a) => { if (a.alive && infect(sim, a)) n++; });
      if (n) sim.ev({ t: s.tick, type: 'divine', s: 'plague', x: cmd.x, y: cmd.y, n });
      break;
    }
    case 'drought': {
      const until = s.tick + s.cfg.droughtYears * ticksPerYear(s.cfg);
      forTiles(sim, cmd.x, cmd.y, cmd.r, (j) => { if (world.foodCap[j] > 0 || world.farm[j] !== 0) world.drought[j] = until; });
      seen('drought', cmd.r);
      quiet(sim, { t: s.tick, type: 'divine', s: 'drought', x: cmd.x, y: cmd.y });
      break;
    }
    case 'meteor': {
      let killed = 0;
      const victims: number[] = [];
      sim.near(cmd.x, cmd.y, cmd.r, (a) => { if (a.alive) victims.push(a.id); });
      for (const id of victims) { const a = sim.byId.get(id); if (a && a.alive) { sim.kill(a, 'the falling star'); killed++; } }
      sim.nearAnimals(cmd.x, cmd.y, cmd.r, (an) => killAnimal(sim, an));
      forTiles(sim, cmd.x, cmd.y, cmd.r, (j, f) => {
        world.food[j] = 0;
        world.wood[j] = 0;
        if (world.farm[j] !== 0) { world.farm[j] = 0; s.c.fields--; }
        world.elev[j] -= s.cfg.meteorDepth * f;
        if (world.struct[j] >= 0) { const st = sim.structById.get(world.struct[j]); if (st) removeStructure(sim, st); }
      });
      reclassifyAll(sim);
      sim.compact();
      sim.rebuildGrid();
      witness(sim, cmd.x, cmd.y, cmd.r + 30, 'miracle', 'meteor');
      sim.ev({ t: s.tick, type: 'divine', s: 'meteor', x: cmd.x, y: cmd.y, n: killed });
      break;
    }
    case 'terrain': {
      forTiles(sim, cmd.x, cmd.y, cmd.r, (j, f) => { world.elev[j] += cmd.delta * (0.35 + 0.65 * f); });
      reclassifyAll(sim);
      sim.compact();
      sim.rebuildGrid();
      seen(cmd.delta > 0 ? 'raise' : 'lower', cmd.r);
      quiet(sim, { t: s.tick, type: 'divine', s: cmd.delta > 0 ? 'raise' : 'lower', x: cmd.x, y: cmd.y });
      break;
    }
  }
}
