/// <reference lib="webworker" />
// Hosts the simulation off the main thread. Rendering speed can never limit simulation speed.
import { Simulation } from '../sim/sim';
import { ticksPerYear } from '../sim/core/config';
import { seasonOf } from '../sim/systems/vegetation';
import { U_NAMES } from '../sim/systems/craft';
import { AGENT_STRIDE, FrameMsg, LayersMsg, SavedMsg, StructView, ToWorker, WorldMsg } from './protocol';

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
  }
  const msg: LayersMsg = { t: 'layers', wood, food, farm };
  ctx.postMessage(msg, [wood.buffer, food.buffer, farm.buffer]);
}

function postFrame() {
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
  for (const a of s.agents) {
    if (a.faith >= 0.5) believers++;
    if (a.prayed >= 0) { praying++; if (prayAt < 0) prayAt = a.y * s.world.w + a.x; }
  }
  const wars: FrameMsg['stats']['wars'] = [];
  for (const f of s.feuds) {
    if (f.war < 0) continue;
    const A = s.settlements.find((v) => v.id === f.a), B = s.settlements.find((v) => v.id === f.b);
    if (A && B) wars.push({ a: f.a, b: f.b, an: A.name, bn: B.name, dead: f.dead, year: Math.floor(f.war / ticksPerYear(cfg)) + 1 });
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
      pop: s.agents.length, year: Math.floor(s.tick / ticksPerYear(cfg)), day: day % cfg.daysPerYear, season: seasonOf(cfg, s.tick),
      tod: (s.tick % cfg.ticksPerDay) / cfg.ticksPerDay, tps: measuredTps, huts: s.structures.length, births: s.c.births, deaths: s.c.deaths, seed: cfg.seed,
      know: s.c.knowers.slice(), fields: s.c.fields, animals: s.animals.length, hunted: s.c.hunted, sick: s.c.sick, believers, praying, prayAt,
      raids: s.c.raids, killed: s.c.killed, wars,
      craft: { known: craftKnown, ever: s.recipes.length, tried: s.c.attempts, found: s.c.inventions, top: craftTop },
    },
    possessed: s.possessed,
    fresh,
    events: evCursor < s.events.length ? s.events.slice(evCursor, evCursor + 400) : [],
  };
  if (evCursor > s.events.length) evCursor = s.events.length; // the log was trimmed
  else evCursor = Math.min(s.events.length, evCursor + 400);
  fresh = false;
  if (s.c.structVersion !== sentStruct) {
    sentStruct = s.c.structVersion;
    msg.structs = s.structures.map((st): StructView => ({ id: st.id, x: st.x, y: st.y, settlement: st.settlement, food: st.food }));
    msg.settlements = s.settlements.filter((v) => v.ended < 0);
  }
  if (inspectId >= 0 && (inspectDirty || now - lastInspect > 180)) { lastInspect = now; inspectDirty = false; sim.rebuildGrid(); msg.inspect = sim.inspect(inspectId); }
  ctx.postMessage(msg, [buf.buffer, abuf.buffer]);
}

function loop() {
  const now = performance.now();
  const dt = Math.min(200, now - last);
  last = now;
  let ran = 0;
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
      sim = Simulation.create(m.cfg);
      evCursor = 0; sentWorld = -1; sentStruct = -1; lastLayers = 0; acc = 0;
      forceFrame = true; fresh = true;
      break;
    case 'load':
      sim = new Simulation(m.state);
      evCursor = 0; sentWorld = -1; sentStruct = -1; lastLayers = 0; acc = 0;
      forceFrame = true; fresh = true;
      break;
    case 'save':
      if (sim) {
        const s = sim.s;
        const msg: SavedMsg = { t: 'saved', id: m.id, name: m.name, seed: s.cfg.seed, year: Math.floor(s.tick / ticksPerYear(s.cfg)) + 1, pop: s.agents.length, state: s };
        ctx.postMessage(msg); // structured clone copies the whole state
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
