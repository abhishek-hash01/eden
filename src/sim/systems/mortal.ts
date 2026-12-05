import { Act } from '../core/state';
import type { Simulation } from '../sim';
import { ageYears, cheb } from '../agents/relations';
import { Biome, MOVE_COST } from '../world/world';
import { canSow } from './farming';
import { findPrey } from './animals';
import { findFoe } from './conflict';
import { wantToMake } from './craft';
import { findListener } from './belief';
import { isAdult } from '../agents/relations';

export type MortalDo = 'move' | 'gather' | 'drink' | 'rest' | 'eat' | 'talk' | 'mate' | 'build' | 'store' | 'sow' | 'hunt' | 'attack' | 'steal' | 'tinker' | 'make' | 'preach';

/**
 * Mortal Mode. The player replaces the utility brain as the source of decisions for one person;
 * every choice is carried out by the same action executor and under the same survival rules as everyone else.
 */
export function possess(sim: Simulation, id: number) {
  const s = sim.s;
  release(sim);
  const a = sim.byId.get(id);
  if (!a || ageYears(s.cfg, a, s.tick) < s.cfg.infantYears) return;
  a.controlled = true;
  a.act = Act.Idle;
  a.path.length = 0;
  s.possessed = id;
  sim.ev({ t: s.tick, type: 'possess', a: id, an: a.name, x: a.x, y: a.y });
}

export function release(sim: Simulation) {
  const s = sim.s;
  const a = sim.byId.get(s.possessed);
  if (a) {
    a.controlled = false;
    a.act = Act.Idle;
    a.path.length = 0;
    a.nextThink = s.tick;
    sim.ev({ t: s.tick, type: 'release', a: a.id, an: a.name, x: a.x, y: a.y });
  }
  s.possessed = -1;
}

export function mortalAct(sim: Simulation, what: MortalDo, dx = 0, dy = 0) {
  const s = sim.s;
  const a = sim.byId.get(s.possessed);
  if (!a) return;
  const world = s.world;
  const W = world.w;
  const here = a.y * W + a.x;
  const setHere = (act: Act, targetId = -1) => { a.act = act; a.tx = a.x; a.ty = a.y; a.path.length = 0; a.work = 0; a.targetId = targetId; };
  switch (what) {
    case 'move': {
      const x = a.x + Math.sign(dx), y = a.y + Math.sign(dy);
      if (x < 0 || y < 0 || x >= W || y >= world.h) return;
      const j = y * W + x;
      if (MOVE_COST[world.biome[j]] === 0 || world.wall[j] > 0) return;
      a.act = Act.Wander; a.tx = x; a.ty = y; a.path = [j]; a.work = 0; a.targetId = -1;
      break;
    }
    case 'gather':
      if (world.food[here] >= 0.05) setHere(Act.Forage);
      else if (world.wood[here] >= 0.3) setHere(Act.GatherWood);
      break;
    case 'drink': setHere(Act.Drink); break;
    case 'rest': setHere(Act.Sleep); break;
    case 'eat': setHere(Act.Eat); break;
    case 'talk':
    case 'mate': {
      if (what === 'mate') {
        const p = sim.byId.get(a.partner);
        if (p && cheb(a.x, a.y, p.x, p.y) <= 2) { setHere(Act.Mate, p.id); a.tx = p.x; a.ty = p.y; }
        break;
      }
      let best = -1;
      let bd = 99;
      sim.rebuildGrid();
      sim.near(a.x, a.y, 2, (b) => {
        if (b === a || ageYears(s.cfg, b, s.tick) < s.cfg.infantYears) return;
        const d = cheb(a.x, a.y, b.x, b.y);
        if (d < bd) { bd = d; best = b.id; }
      });
      const t = sim.byId.get(best);
      if (t) { setHere(Act.Socialize, t.id); a.tx = t.x; a.ty = t.y; }
      break;
    }
    case 'build': {
      const b = world.biome[here];
      const ok = b === Biome.Grass || b === Biome.Forest || b === Biome.Dry || b === Biome.Sand || b === Biome.Tundra;
      if (ok && world.struct[here] === -1 && a.invWood >= s.cfg.hutWoodCost) setHere(Act.Build);
      break;
    }
    case 'sow':
      if (a.know & 1 && a.invFood >= s.cfg.sowSeed && canSow(world, s.cfg, here)) setHere(Act.Sow);
      break;
    case 'hunt': {
      const prey = findPrey(sim, a.x, a.y, 3);
      if (prey) { setHere(Act.Hunt, prey.id); a.tx = prey.x; a.ty = prey.y; }
      break;
    }
    case 'attack': {
      // Only someone they have cause to strike: a person who wronged them, or an enemy in a war. The same rule everyone lives by.
      if (s.cfg.conflict <= 0 || !isAdult(s.cfg, a, s.tick)) break;
      sim.rebuildGrid();
      const home = a.home >= 0 ? sim.structById.get(a.home) : undefined;
      const foe = findFoe(sim, a, 2, home ? home.settlement : -1);
      if (foe) { setHere(Act.Fight, foe.id); a.tx = foe.x; a.ty = foe.y; }
      break;
    }
    case 'steal': {
      const st = world.struct[here] >= 0 ? sim.structById.get(world.struct[here]) : undefined;
      const home = a.home >= 0 ? sim.structById.get(a.home) : undefined;
      if (s.cfg.conflict > 0 && st && st.id !== a.home && st.food >= 0.5 && !(home && home.settlement >= 0 && home.settlement === st.settlement)) setHere(Act.Raid, st.id);
      break;
    }
    case 'tinker':
      if (s.cfg.invention > 0 && isAdult(s.cfg, a, s.tick)) setHere(Act.Tinker);
      break;
    case 'preach': {
      if (a.faith < 0.5 || !(a.prophet >= 0 || a.creed === 4)) break;
      sim.rebuildGrid();
      const to = findListener(sim, a, 3);
      if (to) { setHere(Act.Preach, to.id); a.tx = to.x; a.ty = to.y; }
      break;
    }
    case 'make': {
      const id = s.cfg.invention > 0 ? wantToMake(sim, a) : -1;
      if (id >= 0) setHere(Act.Craft, id);
      break;
    }
    case 'store':
      if (a.home >= 0 && world.struct[here] === a.home) setHere(a.invFood > 0.5 ? Act.Deposit : Act.FetchFood);
      break;
  }
}
