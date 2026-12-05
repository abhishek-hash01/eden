/// <reference lib="webworker" />
// Hosts the simulation off the main thread. Rendering speed can never limit simulation speed.
import { Simulation } from '../sim/sim';
import { ticksPerYear } from '../sim/core/config';
import { seasonOf } from '../sim/systems/vegetation';
import { U_NAMES } from '../sim/systems/craft';
import { knownScience, scienceInProgress } from '../sim/systems/era';
import { CREED_COUNT } from '../sim/systems/belief';
import { hallOf, isGate, subjectsOf, titleOf } from '../sim/systems/society';
import type { SimEvent } from '../sim/core/state';
import { SaveMeta, decodeState, encodeState, getSave, putSave } from '../save';
import { AGENT_STRIDE, EraMsg, ExportMsg, FrameMsg, HistoryMsg, LayersMsg, LoadedMsg, SavedMsg, SkipMsg, SkipSummary, StructView, ToWorker, WorldMsg } from './protocol';

const ctx = self as unknown as DedicatedWorkerGlobalScope;

let sim: Simulation | null = null;
let tps = 8;
let acc = 0;
let last = performance.now();
let evCursor = 0;
let sentWorld = -1;
let sentStruct = -1;
let lastLayers = 0;
let inspectId = -1;
let tickWindow = 0;
let windowStart = performance.now();
let measuredTps = 0;
let forceFrame = false;
let fresh = false;
let lastInspect = 0;
let inspectDirty = false;
let lastCraft = 0;
let craftTop: FrameMsg['stats']['craft']['top'] = [];
let craftKnown = 0;

/** Time being let pass: where it began, where it ends, and a tally of what the simulation recorded on the way. */
interface Skip {
  fromTick: number; toTick: number; started: number; lastPost: number; lastFrame: number; stop: boolean;
  base: { births: number; deaths: number; starved: number; killed: number };
  popFrom: number; settlementsFrom: number; recipesFrom: number; farmersFrom: number; believersFrom: number;
  n: Record<string, number>;
}
let skip: Skip | null = null;

const livingRecipes = () => sim!.s.recipes.reduce((m, r) => m + (r.knowers > 0 ? 1 : 0), 0);
const livingBelievers = () => sim!.s.agents.reduce((m, a) => m + (a.faith >= 0.5 ? 1 : 0), 0);
const livingSettlements = () => sim!.s.settlements.reduce((m, v) => m + (v.ended < 0 ? 1 : 0), 0);

function startSkip(years: number) {
  if (!sim || skip || years <= 0) return;
  const s = sim.s, tpy = ticksPerYear(s.cfg);
  const n: Record<string, number> = { founded: 0, abandoned: 0, merged: 0, war: 0, warDead: 0, invention: 0, records: 0, lostcraft: 0, science: 0, sickDead: 0, plagueend: 0, famine: 0, prophetdead: 0, leader: 0, succession: 0, hall: 0, walled: 0, submit: 0, revolt: 0, captive: 0 };
  const now = performance.now();
  skip = {
    fromTick: s.tick, toTick: (Math.floor(s.tick / tpy) + Math.round(years)) * tpy, started: now, lastPost: 0, lastFrame: now, stop: false,
    base: { births: s.c.births, deaths: s.c.deaths, starved: s.c.starved, killed: s.c.killed },
    popFrom: s.agents.length, settlementsFrom: livingSettlements(), recipesFrom: livingRecipes(), farmersFrom: s.c.knowers[0] ?? 0, believersFrom: livingBelievers(), n,
  };
  sim.tap = (e: SimEvent) => {
    switch (e.type) {
      case 'founded': case 'abandoned': case 'merged': case 'war': case 'lostcraft': case 'plagueend': case 'famine': case 'prophetdead':
      case 'leader': case 'succession': case 'hall': case 'walled': case 'submit': case 'revolt': case 'captive': case 'science': n[e.type]++; break;
      case 'invention': n.invention++; if (e.n) n.records++; break;
      case 'peace': case 'warover': n.warDead += e.n ?? 0; break;
      case 'death': if (e.s === 'sickness') n.sickDead++; break;
    }
  };
}

function skipProgress(done: boolean): SkipMsg {
  const s = sim!.s, k = skip!, tpy = ticksPerYear(s.cfg);
  const secs = Math.max(0.001, (performance.now() - k.started) / 1000);
  return { t: 'skip', done, fromYear: sim!.year(k.fromTick), year: sim!.year(s.tick), toYear: sim!.year(k.toTick), pop: s.agents.length, yearsPerSec: (s.tick - k.fromTick) / tpy / secs };
}

function finishSkip() {
  if (!sim || !skip) return;
  const s = sim.s, k = skip, c = s.c, tpy = ticksPerYear(s.cfg);
  sim.tap = null;
  const y0 = Math.floor(k.fromTick / tpy), y1 = Math.floor(s.tick / tpy);
  const rows = s.history.filter((r) => r.year > y0 && r.year <= y1);
  const mid = s.tick % tpy !== 0; // stopped part-way through a year: that year's counters are not in a yearly record yet
  const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((m, r) => m + f(r), 0);
  const fromYear = sim.year(k.fromTick);
  let popMin = k.popFrom, popMinYear = fromYear, popMax = k.popFrom, popMaxYear = fromYear;
  for (const r of rows) {
    // A yearly record is taken as the year ends, which is the first moment of the next one.
    if (r.pop < popMin) { popMin = r.pop; popMinYear = sim.year(r.year * tpy); }
    if (r.pop > popMax) { popMax = r.pop; popMaxYear = sim.year(r.year * tpy); }
  }
  const summary: SkipSummary = {
    fromYear, toYear: sim.year(s.tick), seconds: (performance.now() - k.started) / 1000,
    stopped: k.stop && s.tick < k.toTick && s.agents.length > 0, extinct: s.agents.length === 0,
    popFrom: k.popFrom, popTo: s.agents.length, popMin, popMinYear, popMax, popMaxYear,
    births: sum((r) => r.births) + (mid ? c.births : 0) - k.base.births, deaths: sum((r) => r.deaths) + (mid ? c.deaths : 0) - k.base.deaths,
    starved: sum((r) => r.starved) + (mid ? c.starved : 0) - k.base.starved, killed: sum((r) => r.killed) + (mid ? c.killed : 0) - k.base.killed, sickDead: k.n.sickDead,
    settlementsFrom: k.settlementsFrom, settlementsTo: livingSettlements(), founded: k.n.founded, abandoned: k.n.abandoned, merged: k.n.merged,
    wars: k.n.war, warDead: k.n.warDead,
    leaders: k.n.leader + k.n.succession, halls: k.n.hall, walled: k.n.walled, submitted: k.n.submit, revolts: k.n.revolt, captured: k.n.captive,
    recipesFrom: k.recipesFrom, recipesTo: livingRecipes(), invented: k.n.invention, records: k.n.records, lostCrafts: k.n.lostcraft,
    science: k.n.science,
    farmersFrom: k.farmersFrom, farmersTo: c.knowers[0] ?? 0,
    believersFrom: k.believersFrom, believersTo: livingBelievers(), prophetsDied: k.n.prophetdead,
    famines: k.n.famine, plagues: k.n.plagueend,
    pop: [k.popFrom, ...rows.map((r) => r.pop)],
  };
  const msg = skipProgress(true);
  msg.summary = summary;
  skip = null;
  tps = 0; acc = 0;
  // The page rebuilds its chronicle from the world's own event log, as after a load.
  evCursor = 0; sentStruct = -1; lastLayers = 0; fresh = true; forceFrame = true;
  ctx.postMessage(msg);
}

function adopt(next: Simulation) {
  sim = next;
  skip = null;
  evCursor = 0; sentWorld = -1; sentStruct = -1; lastLayers = 0; acc = 0;
  forceFrame = true; fresh = true;
}

function postWorld() {
  if (!sim) return;
  const w = sim.s.world;
  const msg: WorldMsg = {
    t: 'world', w: w.w, h: w.h, seed: sim.s.cfg.seed, seaLevel: sim.s.cfg.seaLevel,
    elev: w.elev.slice(), biome: w.biome.slice(), temp: w.temp.slice(), moist: w.moist.slice(), version: w.version,
  };
  ctx.postMessage(msg, [msg.elev.buffer, msg.biome.buffer, msg.temp.buffer, msg.moist.buffer]);
  sentWorld = w.version;
}

function postLayers() {
  if (!sim) return;
  const w = sim.s.world;
  const n = w.w * w.h;
  const wood = new Uint8Array(n);
  const food = new Uint8Array(n);
  const farm = new Uint8Array(n);
  const wall = new Uint8Array(n);
  const ww = w.wall;
  const farmCap = sim.s.cfg.farmCap;
  const tickNow = sim.s.tick;
  for (let i = 0; i < n; i++) {
    const wc = w.woodCap[i];
    if (wc > 0) wood[i] = Math.min(3, Math.ceil((w.wood[i] / wc) * 3));
    let fc = w.foodCap[i];
    if (w.farm[i] !== 0) { farm[i] = 1; if (fc < farmCap) fc = farmCap; }
    if (fc < 0.3) food[i] = 1;
    else if (farm[i]) { const r = w.food[i] / fc; food[i] = r < 0.06 ? 0 : r < 0.3 ? 1 : 2; } // bare soil, green shoots, ripe
    else { const r = w.food[i] / fc; food[i] = r < 0.22 ? 0 : r < 0.72 ? 1 : 2; }
    if (w.drought[i] > tickNow && farm[i] === 0) food[i] = 3;
    const k = ww[i];
    if (k !== 0) wall[i] = k > 0 ? 1 : isGate(k) ? 3 : 2;
  }
  const msg: LayersMsg = { t: 'layers', wood, food, farm, wall };
  ctx.postMessage(msg, [wood.buffer, food.buffer, farm.buffer, wall.buffer]);
}

function postFrame(quiet = false) {
  if (!sim) return;
  const s = sim.s;
  if (s.world.version !== sentWorld) postWorld();
  const now = performance.now();
  if (now - lastLayers > 900) { lastLayers = now; postLayers(); }
  const buf = new Float32Array(s.agents.length * AGENT_STRIDE);
  const n = sim.writeAgents(buf);
  const abuf = new Float32Array(s.animals.length * 3);
  const na = sim.writeAnimals(abuf);
  const cfg = s.cfg;
  const day = Math.floor(s.tick / cfg.ticksPerDay);
  let believers = 0, praying = 0, prayAt = -1;
  const year = (tick: number) => sim!.year(tick);
  const prophets: FrameMsg['stats']['faith']['prophets'] = [];
  const creeds = new Array<number>(CREED_COUNT).fill(0);
  let captives = 0;
  for (const a of s.agents) {
    if (a.faith >= 0.5) believers++;
    if (a.master >= 0) captives++;
    if (a.prophet >= 0) prophets.push({ id: a.id, name: a.name, x: a.x, y: a.y, since: year(a.prophet) });
    if (a.creed > 0) creeds[a.creed]++;
    if (a.prayed >= 0) { praying++; if (prayAt < 0) prayAt = a.y * s.world.w + a.x; }
  }
  const wars: FrameMsg['stats']['wars'] = [];
  for (const f of s.feuds) {
    if (f.war < 0) continue;
    const A = s.settlements.find((v) => v.id === f.a), B = s.settlements.find((v) => v.id === f.b);
    if (A && B) wars.push({ a: f.a, b: f.b, an: A.name, bn: B.name, dead: f.dead, year: year(f.war) });
  }
  const rule: FrameMsg['stats']['rule'] = { leaders: 0, halls: 0, walled: 0, captives, realms: [] };
  for (const v of s.settlements) {
    if (v.ended >= 0) continue;
    if (v.leader >= 0) rule.leaders++;
    if (v.wall === 2) rule.walled++;
    if (hallOf(sim, v)) rule.halls++;
    if (v.leader < 0) continue;
    const subjects = subjectsOf(sim, v.id);
    if (subjects.length > 0) rule.realms.push({ id: v.id, name: v.name, ruler: v.leaderName, title: titleOf(sim, v), subjects: subjects.map((q) => q.name) });
  }
  if (fresh || now - lastCraft > 1000) {
    lastCraft = now;
    const living = s.recipes.filter((r) => r.knowers > 0).sort((a, b) => b.knowers - a.knowers || a.id - b.id);
    craftKnown = living.length;
    craftTop = living.slice(0, 6).map((r) => ({ name: r.name, how: r.how, knowers: r.knowers, use: U_NAMES[r.use] }));
  }
  const msg: FrameMsg = {
    t: 'frame', tick: s.tick, n, agents: buf, animals: abuf, na,
    stats: {
      pop: s.agents.length, year: year(s.tick) - 1, day: day % cfg.daysPerYear, season: seasonOf(cfg, s.tick),
      tod: (s.tick % cfg.ticksPerDay) / cfg.ticksPerDay, tps: measuredTps, huts: s.structures.length, births: s.c.births, deaths: s.c.deaths, seed: cfg.seed,
      know: s.c.knowers.slice(), fields: s.c.fields, animals: s.animals.length, hunted: s.c.hunted, sick: s.c.sick, believers, praying, prayAt,
      raids: s.c.raids, killed: s.c.killed, wars, rule,
      faith: { name: s.god.name, decree: s.god.decree, max: cfg.prophetMax, prophets, creeds, sermons: s.c.sermons, converted: s.c.converted, alms: s.c.alms },
      craft: { known: craftKnown, ever: s.recipes.length, tried: s.c.attempts, found: s.c.inventions, top: craftTop },
      science: { discoveries: knownScience(s), progress: scienceInProgress(s) },
    },
    possessed: s.possessed,
    fresh,
    events: [],
  };
  if (!quiet) {
    // A long backlog (a world just loaded, or centuries just passed) goes across in bigger pieces.
    const step = s.events.length - evCursor > 400 ? 4000 : 400;
    if (evCursor < s.events.length) msg.events = s.events.slice(evCursor, evCursor + step).map((e) => ({ ...e, year: e.year ?? year(e.t) }));
    if (evCursor > s.events.length) evCursor = s.events.length; // the log was trimmed
    else evCursor = Math.min(s.events.length, evCursor + step);
    if (fresh) msg.era = s.era?.latest ?? null;
    fresh = false;
  }
  if (s.c.structVersion !== sentStruct) {
    sentStruct = s.c.structVersion;
    msg.structs = s.structures.map((st): StructView => ({ id: st.id, x: st.x, y: st.y, settlement: st.settlement, food: st.food, kind: st.kind, raising: st.kind === 2 && st.need > 0 }));
    msg.settlements = s.settlements.filter((v) => v.ended < 0).map((v) => ({ ...v, foundedYear: year(v.founded) }));
  }
  if (inspectId >= 0 && (inspectDirty || now - lastInspect > 180)) { lastInspect = now; inspectDirty = false; sim.rebuildGrid(); msg.inspect = sim.inspect(inspectId); }
  ctx.postMessage(msg, [buf.buffer, abuf.buffer]);
}

function loop() {
  const now = performance.now();
  const dt = Math.min(200, now - last);
  last = now;
  let ran = 0;
  if (sim && skip) {
    // Letting time pass: nothing but the simulation, in slices short enough to hear "stop".
    const s = sim.s, tpy = ticksPerYear(s.cfg);
    while (performance.now() - now < 40 && s.tick < skip.toTick && !(s.agents.length === 0 && s.tick % tpy === 0)) sim.step();
    const over = skip.stop || s.tick >= skip.toTick || (s.agents.length === 0 && s.tick % tpy === 0);
    if (over) finishSkip();
    else {
      if (now - skip.lastPost > 250) { skip.lastPost = now; ctx.postMessage(skipProgress(false)); }
      if (now - skip.lastFrame > 600) { skip.lastFrame = now; postFrame(true); }
      setTimeout(loop, 0);
      return;
    }
  }
  if (sim && tps > 0) {
    if (tps === Infinity) {
      while (performance.now() - now < 26) { sim.step(); ran++; }
    } else {
      acc += (dt * tps) / 1000;
      let n = Math.floor(acc);
      acc -= n;
      while (n-- > 0 && performance.now() - now < 26) { sim.step(); ran++; }
      if (n > 0) acc = 0; // cannot keep up; drop the backlog
    }
  }
  tickWindow += ran;
  if (now - windowStart > 500) {
    measuredTps = (tickWindow * 1000) / (now - windowStart);
    tickWindow = 0;
    windowStart = now;
  }
  if (sim && (ran > 0 || forceFrame || tps === 0)) { forceFrame = false; postFrame(); }
  setTimeout(loop, tps === 0 ? 100 : tps === Infinity ? 0 : 16);
}

ctx.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  switch (m.t) {
    case 'init':
      adopt(Simulation.create(m.cfg));
      break;
    case 'load': {
      const fail: LoadedMsg = { t: 'loaded', ok: false, file: false, name: '' };
      getSave(m.id).then((rec) => {
        if (!rec) { ctx.postMessage(fail); return; }
        adopt(new Simulation(rec.state));
        const { state: _state, ...meta } = rec;
        const msg: LoadedMsg = { t: 'loaded', ok: true, file: false, name: rec.name, meta };
        ctx.postMessage(msg);
      }).catch(() => ctx.postMessage(fail));
      break;
    }
    case 'import': {
      const msg: LoadedMsg = { t: 'loaded', ok: false, file: true, name: m.name };
      try {
        const state = decodeState(m.text);
        if (!state || !state.cfg || !state.world || !Array.isArray(state.agents)) throw new Error('not a world');
        adopt(new Simulation(state));
        msg.ok = true;
      } catch { /* not an EDEN world */ }
      ctx.postMessage(msg);
      break;
    }
    case 'save':
      if (sim) {
        const s = sim.s;
        const meta: SaveMeta = { id: m.id, name: m.name, seed: s.cfg.seed, year: sim.year(s.tick), pop: s.agents.length, savedAt: Date.now(), auto: m.auto, scenario: m.scenario, cam: m.cam };
        const done = (ok: boolean) => { const msg: SavedMsg = { t: 'saved', ok, auto: m.auto, meta }; ctx.postMessage(msg); };
        // The store copies the whole world at the moment of the call, so the simulation can go straight on.
        putSave({ ...meta, state: s }).then(() => done(true), () => done(false));
      }
      break;
    case 'export':
      if (sim) {
        const s = sim.s;
        const msg: ExportMsg = { t: 'export', blob: new Blob([encodeState(s)], { type: 'application/json' }), seed: s.cfg.seed, year: sim.year(s.tick) };
        ctx.postMessage(msg);
      }
      break;
    case 'skip':
      startSkip(m.years);
      break;
    case 'era': {
      const report = sim && !skip ? sim.jumpEra(m.years) : null;
      if (report) {
        tps = 0;
        acc = 0;
        inspectDirty = true;
        postFrame();
      }
      const msg: EraMsg = { t: 'era', report };
      ctx.postMessage(msg);
      break;
    }
    case 'stopskip':
      if (skip) skip.stop = true;
      break;
    case 'history':
      if (sim) {
        const tpy = ticksPerYear(sim.s.cfg);
        const rows = sim.s.history.map((r) => ({ ...r, year: sim!.year(r.year * tpy - 1) }));
        const msg: HistoryMsg = { t: 'history', rows };
        ctx.postMessage(msg);
      }
      break;
    case 'speed':
      tps = m.tps;
      acc = 0;
      break;
    case 'cmd':
      if (sim) { sim.applyCommand(m.cmd); forceFrame = true; inspectDirty = true; if (m.cmd.type !== 'mortal') lastLayers = 0; }
      break;
    case 'inspect':
      inspectId = m.id;
      forceFrame = true; inspectDirty = true;
      break;
  }
};

loop();
