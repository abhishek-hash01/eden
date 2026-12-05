import { Act, Agent } from '../core/state';
import { rnd } from '../core/rng';
import { MOVE_COST, NO_WATER } from '../world/world';
import type { Simulation } from '../sim';
import { G, conceiveChance, extraStepChance, harvestRate } from './genome';
import { U, carryCap, craft, mealOf, takeParts, teachRecipe, tinker, wear } from '../systems/craft';
import { addRel, ageYears, canConceive, cheb, closeKin, eligible, getRel } from './relations';
import { buildHut, joinHome, storeCap } from '../systems/structures';
import { canSow } from '../systems/farming';
import { killAnimal } from '../systems/animals';
import { giveAlms, isProphet, preach, shareCreed, shareFaith } from '../systems/belief';
import { provoke, robbed, settlementOf, strike } from '../systems/conflict';
import { K, teach, tryDiscover } from './knowledge';
import { addMem } from './memory';
import { GATE, deliverWood, free, payTribute, raiseWall, watched } from '../systems/society';

function done(sim: Simulation, a: Agent) {
  a.act = Act.Idle;
  a.path.length = 0;
  a.work = 0;
  if (a.nextThink > sim.s.tick + 1) a.nextThink = sim.s.tick + 1;
}

function moveTo(sim: Simulation, a: Agent, j: number) {
  const world = sim.s.world;
  a.x = j % world.w;
  a.y = (j / world.w) | 0;
  a.moveCd = MOVE_COST[world.biome[j]] - 1;
}

function stepPath(sim: Simulation, a: Agent) {
  const world = sim.s.world;
  const j = a.path.pop()!;
  if (MOVE_COST[world.biome[j]] === 0 || world.wall[j] > 0) { a.path.length = 0; return; } // terrain changed under us, or a stake went up
  moveTo(sim, a, j);
  if (a.energy <= 0) { a.moveCd++; return; } // the exhausted trudge
  if (a.moveCd === 0 && a.path.length > 0 && rnd(sim.s.rng) < extraStepChance(a.genes)) {
    const k = a.path[a.path.length - 1];
    if (MOVE_COST[world.biome[k]] === 1 && world.wall[k] <= 0) { a.path.pop(); moveTo(sim, a, k); }
  }
}

/** Walk toward (tx,ty). Returns true once within `reach`. Re-plans when the path runs out early. */
function arrive(sim: Simulation, a: Agent, reach: number): boolean {
  if (cheb(a.x, a.y, a.tx, a.ty) <= reach) return true;
  if (a.path.length === 0) {
    const w = sim.s.world.w;
    a.path = sim.path(a, a.y * w + a.x, a.ty * w + a.tx, 1200);
    if (a.path.length === 0) { done(sim, a); return false; }
  }
  stepPath(sim, a);
  return false;
}

/** Would this step take them in through gates that are shut to their settlement? */
function barred(sim: Simulation, a: Agent, from: number, to: number): boolean {
  if (sim.shut.size === 0 || a.home < 0) return false;
  const enc = sim.s.world.enc;
  if (enc[to] <= 0 || enc[to] === enc[from]) return false;
  const st = sim.structById.get(a.home);
  const shut = st && st.settlement >= 0 ? sim.shut.get(st.settlement) : undefined;
  return shut !== undefined && shut.has(enc[to]);
}

/** The nearest place to drink that is not behind someone's palisade. -1 if there is none within a long walk. */
function otherWater(sim: Simulation, a: Agent): number {
  const { w, h, waterDist, landId, enc } = sim.s.world;
  const land = landId[a.y * w + a.x];
  const R = 40;
  let best = -1;
  let bd = 1e9;
  for (let y = Math.max(0, a.y - R); y <= Math.min(h - 1, a.y + R); y++) {
    for (let x = Math.max(0, a.x - R); x <= Math.min(w - 1, a.x + R); x++) {
      const j = y * w + x;
      if (waterDist[j] !== 0 || landId[j] !== land || enc[j] > 0) continue;
      const d = cheb(a.x, a.y, x, y);
      if (d < bd) { bd = d; best = j; }
    }
  }
  return best;
}

function remember(a: Agent, tile: number) {
  if (a.memFood.indexOf(tile) >= 0) return;
  if (a.memFood.length >= 5) a.memFood.shift();
  a.memFood.push(tile);
}

function eatFromInventory(sim: Simulation, a: Agent) {
  const mv = mealOf(sim.s.cfg, a);
  const u = Math.min(a.invFood, (1 - a.full) / mv);
  if (u > 0) { a.invFood -= u; a.full = Math.min(1, a.full + u * mv); }
}

/** Two people spend time together: company, affinity, shared knowledge, and possibly a pair bond. */
export function interact(sim: Simulation, a: Agent, b: Agent) {
  const s = sim.s;
  const kin = closeKin(a, b) ? 0.04 : 0;
  a.social = Math.min(1, a.social + 0.35);
  b.social = Math.min(1, b.social + 0.25);
  // People who share a belief are drawn closer by it.
  const creed = s.cfg.faithBond * 0.1 * Math.min(a.faith, b.faith);
  addRel(a, b.id, 0.1 + kin + creed);
  addRel(b, a.id, 0.1 + kin + creed);
  shareFaith(sim, a, b);
  shareCreed(sim, a, b);
  giveAlms(sim, a, b);
  giveAlms(sim, b, a);
  // Share knowledge of a foraging site.
  if (a.memFood.length > 0) remember(b, a.memFood[a.memFood.length - 1]);
  if (b.memFood.length > 0) remember(a, b.memFood[b.memFood.length - 1]);
  // ...and of how to do things.
  if (a.know !== b.know) {
    const c = s.cfg.teachChance * (kin > 0 ? 2 : 1);
    teach(sim, a, b, c);
    teach(sim, b, a, c);
  }
  // ...and of how to make things.
  const tc = s.cfg.teachChance * (kin > 0 ? 2 : 1);
  teachRecipe(sim, a, b, tc);
  teachRecipe(sim, b, a, tc);
  if (eligible(s.cfg, a, b, s.tick) && getRel(a, b.id) >= 0.28 && getRel(b, a.id) >= 0.28) {
    a.partner = b.id;
    b.partner = a.id;
    joinHome(sim, a, b);
    addMem(a, { t: s.tick, k: 'bond', id: b.id });
    addMem(b, { t: s.tick, k: 'bond', id: a.id });
    sim.ev({ t: s.tick, type: 'bond', a: a.id, an: a.name, b: b.id, bn: b.name, x: a.x, y: a.y });
  }
}

export function execute(sim: Simulation, a: Agent) {
  if (a.moveCd > 0) { a.moveCd--; return; }
  const s = sim.s;
  const cfg = s.cfg;
  const world = s.world;
  const W = world.w;
  const here = a.y * W + a.x;
  switch (a.act) {
    case Act.Drink: {
      const d = world.waterDist[here];
      if (d === 0) {
        a.water = Math.min(1, a.water + 0.45);
        if (a.water >= 0.97) done(sim, a);
      } else if (a.targetId === -2) arrive(sim, a, 0); // walking round to other water: the nearest is behind shut gates
      else if (d === NO_WATER) done(sim, a);
      else {
        // Walk down the distance-to-water field.
        let best = -1;
        let bd = d;
        const x = a.x;
        if (x > 0 && world.waterDist[here - 1] < bd) { bd = world.waterDist[here - 1]; best = here - 1; }
        if (x < W - 1 && world.waterDist[here + 1] < bd) { bd = world.waterDist[here + 1]; best = here + 1; }
        if (here >= W && world.waterDist[here - W] < bd) { bd = world.waterDist[here - W]; best = here - W; }
        if (here < world.w * world.h - W && world.waterDist[here + W] < bd) { bd = world.waterDist[here + W]; best = here + W; }
        if (best < 0) done(sim, a);
        else if (barred(sim, a, here, best)) {
          const alt = otherWater(sim, a);
          if (alt < 0) done(sim, a);
          else { a.targetId = -2; a.tx = alt % W; a.ty = (alt / W) | 0; a.path = sim.path(a, here, alt, 2400); if (a.path.length === 0) done(sim, a); }
        } else moveTo(sim, a, best);
      }
      break;
    }
    case Act.Forage: {
      if (!arrive(sim, a, 0)) break;
      const child = ageYears(cfg, a, s.tick) < cfg.childYears;
      const carry = carryCap(cfg, a) * (child ? 0.4 : 1);
      const rate = harvestRate(a.genes) * (child ? 0.5 : 1) * (0.8 + 0.4 * a.skillForage) * (1 + cfg.useCut * a.bonus[U.Cut]);
      const amt = Math.min(world.food[here], rate, carry - a.invFood);
      if (amt > 0) {
        world.food[here] -= amt;
        a.invFood += amt;
        a.skillForage = Math.min(1, a.skillForage + 0.002);
        a.forageFail = 0;
        wear(sim, a, U.Cut);
        if (world.foodCap[here] >= 1.5 || world.farm[here] !== 0) remember(a, here);
        // A farmer replants as they harvest; anyone else just takes the crop.
        if (world.farm[here] !== 0 && a.know & 1) world.farm[here] = s.tick + 1;
        if (!child) tryDiscover(sim, a, K.Farming);
      }
      if (a.full < 0.5) eatFromInventory(sim, a);
      // Scarcity breeds resentment: people who strip the same patch bare think less of each other.
      if (amt > 0 && world.food[here] < 0.2 && world.foodCap[here] >= 1) {
        sim.near(a.x, a.y, 1, (b) => {
          if (b === a || b.act !== Act.Forage || closeKin(a, b) || b.id === a.partner) return;
          addRel(a, b.id, -0.05);
          addRel(b, a.id, -0.05);
          // Between two settlements the quarrel is not only personal.
          if (cfg.conflict > 0) provoke(sim, settlementOf(sim, a), settlementOf(sim, b), cfg.feudPatch, a.x, a.y);
        });
      }
      if (amt <= 0 || world.food[here] < 0.2 || a.invFood >= carry - 0.01) done(sim, a);
      break;
    }
    case Act.Eat:
      eatFromInventory(sim, a);
      done(sim, a);
      break;
    case Act.FetchFood: {
      const mv = mealOf(cfg, a);
      if (a.targetId >= 0) {
        const t = sim.byId.get(a.targetId);
        if (!t || !t.alive) { done(sim, a); break; }
        a.tx = t.x; a.ty = t.y;
        if (!arrive(sim, a, 1)) break;
        // A parent keeps a reserve unless it is a generous one.
        const reserve = (1 - t.genes[G.Nurture]) * 1.5;
        const take = Math.min(Math.max(0, t.invFood - reserve), (1 - a.full) / mv);
        if (take > 0) { t.invFood -= take; a.full = Math.min(1, a.full + take * mv); }
        done(sim, a);
      } else if (a.targetId <= -2) {
        // Nothing at home: the settlement's hall feeds its own, and they think the better of whoever leads it.
        const hall = sim.structById.get(-2 - a.targetId);
        if (!hall || hall.need > 0) { done(sim, a); break; }
        if (!arrive(sim, a, 0)) break;
        const take = Math.min(hall.food, (1 - a.full) / mv + 1);
        hall.food -= take;
        a.invFood += take;
        eatFromInventory(sim, a);
        const set = take > 0 ? sim.settlement(hall.settlement) : undefined;
        if (set && set.leader >= 0 && set.leader !== a.id) addRel(a, set.leader, cfg.hallThanks);
        done(sim, a);
      } else {
        const home = sim.structById.get(a.home);
        if (!home) { done(sim, a); break; }
        if (!arrive(sim, a, 0)) break;
        const take = Math.min(home.food, (1 - a.full) / mv + 1);
        home.food -= take;
        a.invFood += take;
        eatFromInventory(sim, a);
        done(sim, a);
      }
      break;
    }
    case Act.Sleep: {
      if (!arrive(sim, a, 0)) break;
      const inHut = a.home >= 0 && world.struct[here] === a.home;
      a.energy = Math.min(1, a.energy + (inHut ? 0.2 : 0.14));
      if (inHut) a.health = Math.min(1, a.health + cfg.healRate);
      if (a.energy >= 0.97) done(sim, a);
      break;
    }
    case Act.GatherWood: {
      if (!arrive(sim, a, 0)) break;
      const amt = Math.min(world.wood[here], 0.6 * harvestRate(a.genes) * (1 + cfg.useCut * a.bonus[U.Cut]), cfg.hutWoodCost - a.invWood);
      if (amt > 0) { world.wood[here] -= amt; a.invWood += amt; wear(sim, a, U.Cut); }
      if (amt <= 0 || a.invWood >= cfg.hutWoodCost - 0.001 || world.wood[here] < 0.3) done(sim, a);
      break;
    }
    case Act.Build: {
      if (!arrive(sim, a, 0)) break;
      if (world.struct[here] !== -1 || a.invWood < cfg.hutWoodCost - 0.001) { done(sim, a); break; } // someone got here first, or not enough wood
      a.work++;
      if (a.work >= cfg.hutBuildTicks * (1.3 - 0.6 * a.skillBuild)) {
        buildHut(sim, a, here);
        a.skillBuild = Math.min(1, a.skillBuild + 0.25);
        done(sim, a);
      }
      break;
    }
    case Act.Socialize:
    case Act.Mate: {
      const t = sim.byId.get(a.targetId);
      if (!t || !t.alive) { done(sim, a); break; }
      a.tx = t.x; a.ty = t.y;
      if (!arrive(sim, a, 1)) break;
      if (a.act === Act.Socialize) {
        if (++a.work >= 2) { interact(sim, a, t); done(sim, a); }
      } else {
        if (canConceive(cfg, a, t, s.tick) && s.agents.length < cfg.maxAgents) {
          const f = a.sex === 0 ? a : t;
          const m = a.sex === 0 ? t : a;
          if (rnd(s.rng) < conceiveChance(f.genes)) {
            f.dueTick = s.tick + cfg.pregnancyDays * cfg.ticksPerDay;
            f.pregFather = m.id;
          }
        }
        a.social = Math.min(1, a.social + 0.2);
        t.social = Math.min(1, t.social + 0.2);
        addRel(a, t.id, 0.03);
        addRel(t, a.id, 0.03);
        done(sim, a);
      }
      break;
    }
    case Act.Deposit: {
      // Into the hall when that is where they set out for, otherwise into their own home.
      const store = sim.structById.get(a.targetId >= 0 ? a.targetId : a.home);
      if (!store || (store.kind === 2 && store.need > 0)) { done(sim, a); break; }
      if (!arrive(sim, a, 0)) break;
      const move = Math.max(0, Math.min(a.invFood - (a.master >= 0 ? 0.5 : 2), storeCap(sim, store) - store.food));
      store.food += move;
      a.invFood -= move;
      done(sim, a);
      break;
    }
    case Act.Work: {
      if (a.targetId >= 0) {
        // Wood for a building: the hall being raised, or their own hut being made a house.
        const st = sim.structById.get(a.targetId);
        if (!st || st.need <= 0 || a.invWood <= 0) { done(sim, a); break; }
        if (!arrive(sim, a, 1)) break;
        if (++a.work >= cfg.workTicks) { deliverWood(sim, a, st); done(sim, a); }
      } else {
        // One stake of the palisade.
        const j = a.ty * W + a.tx;
        const v = world.wall[j];
        if (v >= 0 || v <= -GATE || a.invWood < cfg.wallWood) { done(sim, a); break; }
        if (!arrive(sim, a, 1)) break;
        if (++a.work >= cfg.workTicks) { raiseWall(sim, a, j); done(sim, a); }
      }
      break;
    }
    case Act.Tribute: {
      const st = sim.structById.get(a.targetId);
      const mine = a.home >= 0 ? sim.structById.get(a.home) : undefined;
      const set = mine && mine.settlement >= 0 ? sim.settlement(mine.settlement) : undefined;
      if (!st || !set || set.lord < 0 || set.due <= 0) { done(sim, a); break; }
      if (!arrive(sim, a, 0)) break;
      payTribute(sim, a, set, st, storeCap(sim, st) - st.food);
      done(sim, a);
      break;
    }
    case Act.Escape: {
      if (a.master < 0) { done(sim, a); break; }
      if (watched(sim, a, 2)) {
        // Seen and stopped. They will not try again for a while.
        a.fleeAt = s.tick + cfg.escapeRestDays * cfg.ticksPerDay;
        addMem(a, { t: s.tick, k: 'caught' });
        done(sim, a);
        break;
      }
      const hut = sim.structById.get(a.home);
      if (!hut || cheb(a.x, a.y, hut.x, hut.y) >= cfg.escapeDist) { free(sim, a, 'escaped'); done(sim, a); break; }
      if (arrive(sim, a, 1)) {
        if (watched(sim, a, cfg.watchReach)) a.fleeAt = s.tick + cfg.escapeRestDays * cfg.ticksPerDay;
        else free(sim, a, 'escaped');
        done(sim, a);
      }
      break;
    }
    case Act.Sow: {
      if (!arrive(sim, a, 0)) break;
      if (!(a.know & 1) || a.invFood < cfg.sowSeed || !canSow(world, cfg, here)) { done(sim, a); break; }
      if (++a.work >= cfg.sowTicks / (1 + cfg.useDig * a.bonus[U.Dig])) {
        wear(sim, a, U.Dig);
        a.invFood -= cfg.sowSeed; // the seed goes into the ground
        world.farm[here] = s.tick + 1;
        s.c.fields++;
        if (!(s.c.firsts & 16)) { s.c.firsts |= 16; s.events.push({ t: s.tick, type: 'first', s: 'field', a: a.id, an: a.name, x: a.x, y: a.y }); }
        done(sim, a);
      }
      break;
    }
    case Act.Hunt: {
      const t = sim.animalById.get(a.targetId);
      if (!t || ++a.work > cfg.huntPatience) { done(sim, a); break; }
      if (cheb(a.x, a.y, t.x, t.y) <= 1) {
        wear(sim, a, U.Hunt);
        if (rnd(s.rng) < cfg.huntBase + 0.3 * a.genes[G.Speed] + cfg.useHunt * a.bonus[U.Hunt]) {
          // The meat is what the animal had put on from grazing; what cannot be carried is left.
          const meat = cfg.meatValue * (0.4 + 0.6 * t.fat);
          killAnimal(sim, t);
          s.c.hunted++;
          a.invFood += Math.max(0, Math.min(meat, carryCap(cfg, a) - a.invFood));
          takeParts(sim, a);
          a.forageFail = 0;
          if (!(s.c.firsts & 32)) { s.c.firsts |= 32; s.events.push({ t: s.tick, type: 'first', s: 'hunt', a: a.id, an: a.name, x: a.x, y: a.y }); }
          if (a.full < 0.5) eatFromInventory(sim, a);
          done(sim, a);
        } else a.moveCd = 1; // a miss costs a moment
        break;
      }
      if (a.tx !== t.x || a.ty !== t.y) { a.tx = t.x; a.ty = t.y; if (a.work % 5 === 0) a.path.length = 0; }
      arrive(sim, a, 1);
      break;
    }
    case Act.Pray: {
      if (++a.work >= cfg.prayTicks) {
        a.prayed = s.tick;
        s.c.prayers++;
        addMem(a, { t: s.tick, k: 'prayed' });
        if (!(s.c.firsts & 64)) { s.c.firsts |= 64; s.events.push({ t: s.tick, type: 'first', s: 'prayer', a: a.id, an: a.name, x: a.x, y: a.y }); }
        done(sim, a);
      }
      break;
    }
    case Act.Raid: {
      const st = sim.structById.get(a.targetId);
      if (!st || st.id === a.home || st.food < 0.5) { done(sim, a); break; }
      a.tx = st.x; a.ty = st.y;
      if (!arrive(sim, a, 0)) break;
      const take = Math.max(0, Math.min(st.food, carryCap(cfg, a) - a.invFood));
      if (take > 0) {
        st.food -= take;
        a.invFood += take;
        a.forageFail = 0;
        robbed(sim, a, st, take);
        eatFromInventory(sim, a);
      }
      done(sim, a);
      break;
    }
    case Act.Fight: {
      const t = sim.byId.get(a.targetId);
      if (!t || !t.alive || ++a.work > cfg.fightPatience) { done(sim, a); break; }
      if (cheb(a.x, a.y, t.x, t.y) > 1) {
        if (a.tx !== t.x || a.ty !== t.y) { a.tx = t.x; a.ty = t.y; if (a.work % 4 === 0) a.path.length = 0; }
        arrive(sim, a, 1);
        break;
      }
      if (strike(sim, a, t)) done(sim, a);
      break;
    }
    case Act.Flee:
      if (arrive(sim, a, 0)) done(sim, a);
      break;
    case Act.Preach: {
      const t = sim.byId.get(a.targetId);
      if (!t || !t.alive) { done(sim, a); break; }
      if (cheb(a.x, a.y, t.x, t.y) > cfg.preachReach) {
        // Walk up to them; they may have moved on since the last look.
        if (a.tx !== t.x || a.ty !== t.y) { a.tx = t.x; a.ty = t.y; a.path = []; }
        arrive(sim, a, cfg.preachReach);
        break;
      }
      if (++a.work >= cfg.preachTicks) {
        preach(sim, a, t);
        a.preachAt = s.tick + cfg.preachRestDays * cfg.ticksPerDay * (isProphet(a) ? 1 : 3);
        a.social = Math.min(1, a.social + 0.2);
        done(sim, a);
      }
      break;
    }
    case Act.Tinker:
      if (++a.work >= cfg.tinkerTicks) {
        tinker(sim, a);
        a.tinkerAt = s.tick + Math.round((cfg.tinkerRestDays * cfg.ticksPerDay) / Math.max(0.01, cfg.invention));
        done(sim, a);
      }
      break;
    case Act.Craft:
      if (++a.work >= cfg.craftTicks) {
        if (!craft(sim, a, a.targetId)) a.craftAt = s.tick + cfg.craftRetryDays * cfg.ticksPerDay; // the materials are not here; try again another day
        done(sim, a);
      }
      break;
    case Act.Follow: {
      const t = sim.byId.get(a.targetId);
      if (!t || !t.alive) { done(sim, a); break; }
      a.tx = t.x; a.ty = t.y;
      if (arrive(sim, a, 1)) done(sim, a);
      break;
    }
    case Act.Migrate:
      if (arrive(sim, a, 1)) { a.forageFail = 0; addMem(a, { t: s.tick, k: 'moved' }); done(sim, a); }
      break;
    case Act.Wander:
      if (arrive(sim, a, 0)) done(sim, a);
      break;
    default:
      break;
  }
}
