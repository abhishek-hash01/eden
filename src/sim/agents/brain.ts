import { ACT_COUNT, Act, Agent } from '../core/state';
import { rnd, rint } from '../core/rng';
import { Biome, NO_WATER } from '../world/world';
import type { Simulation } from '../sim';
import { G, maturityYears, sightOf } from './genome';
import { U, carryCap, wantToMake } from '../systems/craft';
import { ageYears, canConceive, cheb, closeKin, eligible, getRel } from './relations';
import { pickHutSite, storeCap } from '../systems/structures';
import { fieldNeed, findField } from '../systems/farming';
import { seasonOf } from '../systems/vegetation';
import { findPrey } from '../systems/animals';
import type { Animal, Structure } from '../core/state';
import { fleeTarget, findFoe, findRaidTarget, foeWeight } from '../systems/conflict';
import { Creed, findListener, follows, isProphet } from '../systems/belief';
import { findWork, hallOf, tributeDest, watched } from '../systems/society';

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Best visible foraging tile, or a remembered one. -1 if none. */
function findFood(sim: Simulation, a: Agent, sight: number): number {
  const wd = sim.s.world;
  const { w, h, food, foodCap, landId } = wd;
  const land = landId[a.y * w + a.x];
  let best = -1;
  let bv = 0;
  const y0 = Math.max(0, a.y - sight), y1 = Math.min(h - 1, a.y + sight);
  const x0 = Math.max(0, a.x - sight), x1 = Math.min(w - 1, a.x + sight);
  for (let y = y0; y <= y1; y++) {
    const dy = y > a.y ? y - a.y : a.y - y;
    for (let x = x0; x <= x1; x++) {
      const j = y * w + x;
      const f = food[j];
      if (f < 0.3 || landId[j] !== land) continue;
      const dx = x > a.x ? x - a.x : a.x - x;
      const v = f / (1 + 0.3 * (dx > dy ? dx : dy));
      if (v > bv) { bv = v; best = j; }
    }
  }
  if (best >= 0) return best;
  // Nothing in sight: fall back on memory. The agent believes the place is as rich as it usually is.
  for (let k = a.memFood.length - 1; k >= 0; k--) {
    const j = a.memFood[k];
    const mx = j % w, my = (j / w) | 0;
    const d = cheb(a.x, a.y, mx, my);
    if (d <= sight || landId[j] !== land) { a.memFood.splice(k, 1); continue; } // seen to be empty, or cut off
    const v = (foodCap[j] * 0.5) / (1 + 0.1 * d);
    if (v > bv) { bv = v; best = j; }
  }
  return best;
}

function findWood(sim: Simulation, a: Agent, sight: number): number {
  const { w, h, wood, landId } = sim.s.world;
  const land = landId[a.y * w + a.x];
  const r = sight + 4; // trees are visible from farther away than berries
  let best = -1;
  let bv = 0;
  const y0 = Math.max(0, a.y - r), y1 = Math.min(h - 1, a.y + r);
  const x0 = Math.max(0, a.x - r), x1 = Math.min(w - 1, a.x + r);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const j = y * w + x;
      if (wood[j] < 1 || landId[j] !== land) continue;
      const v = wood[j] / (1 + 0.5 * cheb(a.x, a.y, x, y));
      if (v > bv) { bv = v; best = j; }
    }
  }
  return best;
}

let companionEligible = false;
function findCompanion(sim: Simulation, a: Agent, sight: number, adult: boolean): Agent | undefined {
  const s = sim.s;
  let best: Agent | undefined;
  let bv = -Infinity;
  companionEligible = false;
  sim.near(a.x, a.y, sight, (b) => {
    if (b === a || !b.alive) return;
    if (ageYears(s.cfg, b, s.tick) < s.cfg.infantYears) return;
    const el = adult && eligible(s.cfg, a, b, s.tick);
    const v = getRel(a, b.id) + (closeKin(a, b) || b.id === a.partner ? 0.2 : 0) + (el ? 0.5 : 0) - 0.03 * cheb(a.x, a.y, b.x, b.y);
    if (v > bv) { bv = v; best = b; companionEligible = el; }
  });
  return best;
}

function wanderTarget(sim: Simulation, a: Agent, minR: number, maxR: number, preferLush: boolean): number {
  const s = sim.s;
  const { w, h, landId, waterDist, foodCap, biome } = s.world;
  const land = landId[a.y * w + a.x];
  let best = -1;
  let bv = -Infinity;
  const tries = preferLush ? 10 : 5;
  for (let k = 0; k < tries; k++) {
    const dx = rint(s.rng, maxR * 2 + 1) - maxR;
    const dy = rint(s.rng, maxR * 2 + 1) - maxR;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < minR) continue;
    const x = a.x + dx, y = a.y + dy;
    if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) continue;
    const j = y * w + x;
    if (landId[j] !== land || biome[j] === Biome.River || s.world.wall[j] > 0) continue;
    let v = rnd(s.rng);
    if (preferLush) v += foodCap[j] * 0.5 + (waterDist[j] <= 6 ? 1.5 : waterDist[j] === NO_WATER ? -5 : 0);
    if (v > bv) { bv = v; best = j; }
  }
  return best;
}

function setAction(sim: Simulation, a: Agent, act: Act, target: number, targetId: number, budget: number) {
  const w = sim.s.world.w;
  a.act = act;
  a.targetId = targetId;
  a.work = 0;
  a.tx = target % w;
  a.ty = (target / w) | 0;
  const here = a.y * w + a.x;
  a.path = target === here ? [] : sim.path(a, here, target, budget);
}

/**
 * Utility AI. Every candidate action gets a score from the agent's needs, its heritable weights
 * and what it can perceive or remember; the best one wins. Scores are kept on the agent for inspection.
 */
export function decide(sim: Simulation, a: Agent) {
  const s = sim.s;
  const cfg = s.cfg;
  const world = s.world;
  const W = world.w;
  const here = a.y * W + a.x;
  const tick = s.tick;
  const g = a.genes;
  const age = ageYears(cfg, a, tick);
  const isChild = age < cfg.childYears;
  const adult = age >= maturityYears(cfg, g);
  const sight = sightOf(g);
  const sc = a.scores;
  for (let k = 0; k < ACT_COUNT; k++) sc[k] = 0;

  const caut = g[G.Caution];
  const dH = 1 - a.full, dT = 1 - a.water, dE = 1 - a.energy;
  const uH = dH * (caut + (1 - caut) * dH);
  const uT = dT * (caut + (1 - caut) * dT);
  const carry = carryCap(cfg, a) * (isChild ? 0.4 : 1);
  const home = a.home >= 0 ? sim.structById.get(a.home) : undefined;
  const carer = isChild ? sim.carerOf(a) : undefined;
  const comfort = Math.min(a.full, a.water);
  const set = home && home.settlement >= 0 ? sim.settlement(home.settlement) : undefined;
  const hall = cfg.society > 0 ? hallOf(sim, set) : undefined;
  const captive = a.master >= 0;

  // --- thirst ---
  const wdist = world.waterDist[here];
  if (wdist !== NO_WATER) sc[Act.Drink] = uT * 1.35 * (1 + Math.min(1, wdist / 40));

  // --- hunger ---
  let fetchFrom = -1; // agent id to take food from (children), or -1 = home store
  let fetchHall = false; // nothing at home: eat from the settlement's hall
  if (a.invFood > 0.05) sc[Act.Eat] = uH * 1.5;
  else if (carer && carer.invFood > 1 && cheb(a.x, a.y, carer.x, carer.y) <= sight) { sc[Act.FetchFood] = uH * 1.3; fetchFrom = carer.id; }
  else if (home && home.food > 0.5 && (!captive || uH > cfg.captiveRation)) sc[Act.FetchFood] = (uH * 1.25) / (1 + cheb(a.x, a.y, home.x, home.y) / 30); // a captive eats from the master's store only when really hungry
  else if (hall && !captive && hall.food > 0.5) { sc[Act.FetchFood] = (uH * 1.2) / (1 + cheb(a.x, a.y, hall.x, hall.y) / 30); fetchHall = true; }

  let dependents = 0;
  if (!isChild) for (let k = 0; k < a.children.length; k++) {
    const c = sim.byId.get(a.children[k]);
    if (c && ageYears(cfg, c, tick) < cfg.childYears) dependents++;
  }
  let foodTarget = -1;
  let noFoodSeen = false;
  let foodWant = 0;
  if (a.invFood < carry - 0.05) {
    const wantInv = Math.min(carry, carry * (0.3 + 0.7 * g[G.Industry]) + dependents * 3 * g[G.Nurture]);
    let hoard = clamp01((wantInv - a.invFood) / wantInv) * 0.4;
    if (home && !isChild) {
      const sw = storeCap(sim, home) * (0.25 + 0.75 * g[G.Industry]);
      hoard = Math.max(hoard, clamp01((sw - home.food) / sw) * (0.2 + 0.3 * g[G.Industry]));
      // A household with enough of its own goes on gathering for the hall while the hall has room.
      if (hall && !captive && home.food >= storeCap(sim, home) * cfg.hallShare) hoard = Math.max(hoard, clamp01((cfg.hallStore - hall.food) / cfg.hallStore) * (0.12 + 0.2 * g[G.Industry]));
      if (captive) hoard = Math.max(hoard, 0.35); // a captive is kept at it
    }
    const fs = Math.max(uH * 1.15, hoard * comfort);
    foodWant = fs;
    if (fs > 0.05) {
      foodTarget = findFood(sim, a, sight);
      if (foodTarget >= 0) sc[Act.Forage] = fs;
      else { noFoodSeen = true; if (uH > 0.3) a.forageFail++; }
    }
  }

  // --- the hunt: worth it for the fast and the well equipped, or when there is nothing to gather ---
  let prey: Animal | undefined;
  if (!isChild && foodWant > 0.05 && s.animals.length > 0 && a.invFood < carry - 1) {
    prey = findPrey(sim, a.x, a.y, sight + 3);
    if (prey) sc[Act.Hunt] = (foodWant * (0.65 + 0.5 * g[G.Speed] + 0.5 * a.bonus[U.Hunt])) / (1 + 0.025 * cheb(a.x, a.y, prey.x, prey.y));
  }

  // --- rest ---
  const tod = (tick % cfg.ticksPerDay) / cfg.ticksPerDay;
  const night = tod > 0.72 || tod < 0.2;
  // Exhaustion is never lethal, so rest is capped below the scores that fatal thirst or hunger reach.
  sc[Act.Sleep] = dE * (0.3 + 0.5 * dE) + (night && dE > 0.25 ? 0.2 : 0);
  if (a.act === Act.Sleep && a.energy < 0.95) sc[Act.Sleep] = Math.max(sc[Act.Sleep], 0.5);

  // --- shelter and storage ---
  let woodTarget = -1;
  let depositTo = -1; // structure id of the hall, when that is where the food goes
  if (!isChild) {
    const ownsHome = home !== undefined && home.owners.indexOf(a.id) >= 0;
    if (adult && !ownsHome && !captive) {
      if (a.invWood >= cfg.hutWoodCost) sc[Act.Build] = 0.1 + 0.6 * comfort;
      else {
        woodTarget = findWood(sim, a, sight);
        if (woodTarget >= 0) sc[Act.GatherWood] = (0.22 + 0.33 * g[G.Industry]) * (a.partner >= 0 ? 1.3 : 0.75) * comfort;
      }
    }
    if (home) {
      const cap = storeCap(sim, home);
      const laden = a.invFood > 3 && a.invFood >= carry * 0.8;
      if (captive) { if (a.invFood > 2 && home.food < cap - 1) sc[Act.Deposit] = 0.5; } // what a captive gathers goes into the master's store
      else if (laden && hall && home.food >= cap * cfg.hallShare && hall.food < cfg.hallStore - 1) { sc[Act.Deposit] = 0.28 + 0.3 * g[G.Industry]; depositTo = hall.id; }
      else if (laden && home.food < cap - 1) sc[Act.Deposit] = 0.3 + 0.3 * g[G.Industry];
      // A full household in a full hut decides to make it a house. The wood is then carried like any other work.
      if (cfg.society > 0 && adult && ownsHome && home.kind === 0 && home.need <= 0 && comfort > 0.6 && home.owners.length + dependents >= cfg.houseMin && home.food >= cap * cfg.houseFull) home.need = cfg.houseWood;
    }
  }

  // --- works: wood carried to one's own hut being made a house, to the hall being raised, to the palisade ---
  let workTile = -1, workId = -1;
  if (cfg.society > 0 && adult && home && comfort > 0.4 && !night) {
    const job = findWork(sim, a, home, set);
    if (job) {
      // Fed people give their time to it; more of it when there is a war on, and a captive has no say.
      const urge = cfg.workUrge * (0.5 + 0.5 * g[G.Industry]) * (set && sim.warring.has(set.id) ? cfg.workFear : 1) * (captive ? 1.4 : 1);
      if (a.invWood >= job.min) { sc[Act.Work] = urge; workTile = job.tile; workId = job.id; }
      else if (urge > sc[Act.GatherWood]) {
        if (woodTarget < 0) woodTarget = findWood(sim, a, sight);
        if (woodTarget >= 0) sc[Act.GatherWood] = urge;
      }
    }
  }

  // --- tribute: a subject settlement's people carry what is owed to their lord's store ---
  let tributeTo: Structure | undefined;
  if (set && set.lord >= 0 && set.due > 0.5 && adult && !captive && home && a.invFood > 3 && a.invFood >= carry * 0.8 && comfort > 0.5) {
    const dest = tributeDest(sim, set);
    if (dest && cheb(home.x, home.y, dest.x, dest.y) <= 40 && world.landId[dest.y * W + dest.x] === world.landId[here] && dest.food < storeCap(sim, dest) - 1) {
      tributeTo = dest;
      sc[Act.Tribute] = 0.42 + 0.3 * g[G.Industry]; // ahead of putting it in their own store: what is owed goes first
    }
  }

  // --- a captive runs when no one of the household's settlement is near enough to see ---
  let escapeTo = -1;
  if (captive && !isChild && tick >= a.fleeAt && !watched(sim, a, cfg.watchReach)) {
    const old = sim.settlement(a.from);
    if (old && old.ended < 0 && world.landId[old.y * W + old.x] === world.landId[here]) escapeTo = old.y * W + old.x;
    else escapeTo = wanderTarget(sim, a, 18, 44, true);
    const years = (tick - a.held) / (cfg.ticksPerDay * cfg.daysPerYear);
    if (escapeTo >= 0) sc[Act.Escape] = (cfg.escapeUrge * (1.3 - caut) * (0.4 + 0.6 * a.health)) / (1 + years / 3);
  }

  // --- fields: only for those who know how, with seed to spare, outside winter ---
  let sowTarget = -1;
  if (!isChild && home && (a.know & 1) && a.invFood >= cfg.sowSeed + 1 && comfort > 0.45 && seasonOf(cfg, tick) !== 3) {
    sowTarget = findField(sim, a, home);
    if (sowTarget >= 0) sc[Act.Sow] = (0.24 + 0.3 * g[G.Industry]) * comfort * (0.4 + 0.6 * fieldNeed);
  }

  // --- company ---
  const friend = findCompanion(sim, a, sight, adult);
  const friendEligible = companionEligible;
  if (friend) sc[Act.Socialize] = (1 - a.social) * (0.25 + 0.75 * g[G.Social]) * 0.85 + (friendEligible ? 0.15 : 0);

  let mate: Agent | undefined;
  if (adult && a.partner >= 0) {
    mate = sim.byId.get(a.partner);
    if (mate && canConceive(cfg, a, mate, tick) && cheb(a.x, a.y, mate.x, mate.y) <= sight + 4) {
      // Couples want children when the household has food put by, not in lean times.
      const stores = a.invFood + mate.invFood + (home ? home.food : 0);
      sc[Act.Mate] = 0.42 * (0.5 + g[G.Fertility]) * comfort * clamp01(stores / 6) * (1 + cfg.creedMultiply * follows(a, Creed.Multiply));
    }
  }

  // --- prayer: a believer in real trouble, with no prayer already waiting ---
  if (a.faith >= cfg.prayThreshold && a.prayed < 0) {
    const trouble = Math.max(1 - a.health, a.sick > 0 ? 0.8 : 0, a.full < 0.2 && noFoodSeen ? 0.75 : 0);
    if (trouble > 0.45) sc[Act.Pray] = trouble * (0.4 + 0.8 * a.faith);
  }

  // --- conflict: theft by the hungry and bold, blows for those who wronged them or for the enemy in a war ---
  let loot: Structure | undefined;
  let foe: Agent | undefined;
  let fleeTo = -1;
  if (cfg.conflict > 0) {
    const mine = home ? home.settlement : -1;
    if (adult && !captive) {
      if (uH > cfg.raidHunger && a.invFood < 0.5 && !(home && home.food > 0.5) && !(hall && hall.food > 0.5) && (noFoodSeen || sim.warring.has(mine))) {
        loot = findRaidTarget(sim, a, sight + cfg.raidReach, mine);
        if (loot) sc[Act.Raid] = uH * (1.3 - caut) * cfg.conflict;
      }
      foe = findFoe(sim, a, sight, mine);
      if (foe) sc[Act.Fight] = foeWeight * (1.25 - caut) * a.health * (0.5 + 0.5 * comfort) * cfg.conflict;
    }
    // Someone has just struck them: the cautious and the badly hurt run.
    if (a.foe >= 0) {
      const threat = sim.byId.get(a.foe);
      if (!threat || tick - a.foeTick > cfg.fleeTicks || cheb(a.x, a.y, threat.x, threat.y) > sight + 2) a.foe = -1;
      else {
        fleeTo = fleeTarget(sim, a, threat);
        if (fleeTo >= 0) sc[Act.Flee] = (0.25 + caut) * (1.5 - a.health);
      }
    }
  }

  // --- a commandment against bloodshed holds a follower back, as far as they believe ---
  const peace = follows(a, Creed.Peace);
  if (peace > 0) { const k = 1 - cfg.creedPeace * peace; sc[Act.Raid] *= k; sc[Act.Fight] *= k; }

  // --- preaching: the prophets, and followers told to carry the word ---
  let listener: Agent | undefined;
  if (adult && !night && comfort > 0.3 && a.faith >= 0.5 && tick >= a.preachAt) {
    const urge = isProphet(a) ? 1 : cfg.creedTell * follows(a, Creed.Tell);
    if (urge > 0) {
      // Someone already being spoken to is not dropped for a slightly better listener.
      const cur = a.act === Act.Preach ? sim.byId.get(a.targetId) : undefined;
      listener = cur && cur.alive && Math.abs(cur.x - a.x) <= sight + 2 && Math.abs(cur.y - a.y) <= sight + 2 ? cur : findListener(sim, a, sight);
      if (listener) sc[Act.Preach] = cfg.preachUrge * urge * (0.5 + 0.5 * comfort);
    }
  }

  // --- making things: in idle hours, by daylight, when fed and watered ---
  let makeId = -1;
  if (cfg.invention > 0 && adult && comfort > 0.5 && !night) {
    if (tick >= a.craftAt && a.rec.length > 0) {
      makeId = wantToMake(sim, a);
      if (makeId >= 0) sc[Act.Craft] = (0.2 + 0.3 * g[G.Industry]) * comfort;
      else if (makeId === -2) a.craftAt = tick + cfg.ticksPerDay; // what it takes is not within reach: look again tomorrow, somewhere else
    }
    if (tick >= a.tinkerAt) sc[Act.Tinker] = (cfg.tinkerUrge + 0.3 * g[G.Industry]) * comfort;
  }

  // --- movement ---
  if (isChild && carer) {
    const d = cheb(a.x, a.y, carer.x, carer.y);
    if (d > 2) sc[Act.Follow] = 0.3 + Math.min(0.5, d * 0.05);
  }
  sc[Act.Wander] = 0.06 + 0.1 * g[G.Wander] + (noFoodSeen ? uH * 0.6 : 0);
  if (!isChild) sc[Act.Migrate] = Math.min(1, a.forageFail / 5) * (0.45 + 0.55 * g[G.Wander]);
  // Someone held captive builds nothing of their own, takes no partner and does not go where they please.
  if (captive) { sc[Act.Build] = 0; sc[Act.Mate] = 0; sc[Act.Migrate] = 0; }

  // --- choose ---
  let best = Act.Idle;
  let bs = 0.02;
  for (let k = 1; k < ACT_COUNT; k++) {
    let v = sc[k];
    if (v <= 0) continue;
    if (k === a.act) v *= 1.2; // commitment
    v *= 1 + 0.06 * rnd(s.rng);
    if (v > bs) { bs = v; best = k as Act; }
  }
  a.nextThink = tick + 8;

  // Keep going if the same long-running action is still valid.
  if (best === a.act) {
    if (best === Act.Sleep || best === Act.Build || best === Act.Migrate || best === Act.Deposit || best === Act.Drink || best === Act.Wander || best === Act.Sow || best === Act.Pray || best === Act.Tinker) return;
    if (best === Act.Craft && a.targetId === makeId) return;
    if (best === Act.Preach && listener && a.targetId === listener.id) return;
    if (best === Act.Forage && world.food[a.ty * W + a.tx] >= 0.3) return;
    if (best === Act.GatherWood && world.wood[a.ty * W + a.tx] >= 0.3) return;
    if (best === Act.Hunt && sim.animalById.has(a.targetId)) return;
    if (best === Act.Raid && loot && a.targetId === loot.id) return;
    if (best === Act.Fight && foe && a.targetId === foe.id) return;
    if (best === Act.Flee && a.path.length > 0) return;
    if (best === Act.Work && a.targetId === workId && a.ty * W + a.tx === workTile) return;
    if (best === Act.Tribute && tributeTo && a.targetId === tributeTo.id) return;
    if (best === Act.Escape && a.path.length > 0) return;
  }

  switch (best) {
    case Act.Drink:
      a.act = Act.Drink; a.path = []; a.targetId = -1; a.work = 0;
      break;
    case Act.Eat:
      a.act = Act.Eat; a.path = []; a.targetId = -1; a.work = 0;
      break;
    case Act.FetchFood: {
      const t = fetchFrom >= 0 ? sim.byId.get(fetchFrom) : undefined;
      if (t) setAction(sim, a, Act.FetchFood, t.y * W + t.x, t.id, 600);
      else if (fetchHall && hall) setAction(sim, a, Act.FetchFood, hall.y * W + hall.x, -2 - hall.id, 1500);
      else if (home) setAction(sim, a, Act.FetchFood, home.y * W + home.x, -1, 1500);
      break;
    }
    case Act.Forage:
      setAction(sim, a, Act.Forage, foodTarget, -1, 1200);
      break;
    case Act.Sleep: {
      const goHome = home !== undefined && cheb(a.x, a.y, home.x, home.y) <= 12;
      setAction(sim, a, Act.Sleep, goHome ? home!.y * W + home!.x : here, -1, 1200);
      break;
    }
    case Act.GatherWood:
      setAction(sim, a, Act.GatherWood, woodTarget, -1, 1200);
      break;
    case Act.Build: {
      const site = pickHutSite(sim, a);
      if (site >= 0) setAction(sim, a, Act.Build, site, -1, 1200);
      else { a.act = Act.Wander; const t = wanderTarget(sim, a, 3, 10, true); if (t >= 0) setAction(sim, a, Act.Wander, t, -1, 800); }
      break;
    }
    case Act.Socialize:
      setAction(sim, a, Act.Socialize, friend!.y * W + friend!.x, friend!.id, 600);
      break;
    case Act.Mate:
      setAction(sim, a, Act.Mate, mate!.y * W + mate!.x, mate!.id, 800);
      break;
    case Act.Deposit: {
      const store = depositTo >= 0 && hall ? hall : home!;
      setAction(sim, a, Act.Deposit, store.y * W + store.x, depositTo >= 0 && hall ? hall.id : -1, 1500);
      break;
    }
    case Act.Work:
      setAction(sim, a, Act.Work, workTile, workId, 1200);
      break;
    case Act.Tribute:
      setAction(sim, a, Act.Tribute, tributeTo!.y * W + tributeTo!.x, tributeTo!.id, 3000);
      break;
    case Act.Escape:
      setAction(sim, a, Act.Escape, escapeTo, -1, 2400);
      break;
    case Act.Sow:
      setAction(sim, a, Act.Sow, sowTarget, -1, 600);
      break;
    case Act.Pray:
      a.act = Act.Pray; a.path = []; a.targetId = -1; a.work = 0;
      break;
    case Act.Hunt:
      setAction(sim, a, Act.Hunt, prey!.y * W + prey!.x, prey!.id, 600);
      break;
    case Act.Follow:
      setAction(sim, a, Act.Follow, carer!.y * W + carer!.x, carer!.id, 600);
      break;
    case Act.Tinker:
      a.act = Act.Tinker; a.path = []; a.targetId = -1; a.work = 0;
      break;
    case Act.Preach:
      setAction(sim, a, Act.Preach, listener!.y * W + listener!.x, listener!.id, 600);
      break;
    case Act.Craft:
      a.act = Act.Craft; a.path = []; a.targetId = makeId; a.work = 0;
      break;
    case Act.Raid:
      setAction(sim, a, Act.Raid, loot!.y * W + loot!.x, loot!.id, 1200);
      break;
    case Act.Fight:
      setAction(sim, a, Act.Fight, foe!.y * W + foe!.x, foe!.id, 600);
      break;
    case Act.Flee:
      setAction(sim, a, Act.Flee, fleeTo, -1, 600);
      break;
    case Act.Migrate: {
      const t = wanderTarget(sim, a, 18, 44, true);
      if (t >= 0) {
        setAction(sim, a, Act.Migrate, t, -1, 2400);
        // A partner close by comes along.
        if (mate === undefined && a.partner >= 0) mate = sim.byId.get(a.partner);
        if (mate && !mate.controlled && cheb(a.x, a.y, mate.x, mate.y) <= 12 && mate.act !== Act.Migrate) {
          setAction(sim, mate, Act.Migrate, t, -1, 2400);
          mate.nextThink = tick + 8;
        }
      } else a.act = Act.Idle;
      break;
    }
    case Act.Wander: {
      const t = wanderTarget(sim, a, 2, sight + 3, false);
      if (t >= 0) setAction(sim, a, Act.Wander, t, -1, 600);
      else a.act = Act.Idle;
      break;
    }
    default:
      a.act = Act.Idle; a.path = [];
  }
}
