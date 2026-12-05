# EDEN — The God Experiment: build plan

## Context

`C:\Users\AVI\EDEN` is empty (no git repo). Node 22, npm 11 and git are installed. The goal is a browser-based god sim / artificial-life sandbox built in about one day of AI-assisted work, with one allowance reset, and filmed for YouTube/Instagram. The brief describes months of work, so this plan cuts it down to the smallest version that is genuinely alive, then orders everything else by impact per hour.

## Evaluation of the brief

**What is realistic:** a seeded world, a few hundred to ~2,000 autonomous humans with needs, heritable traits, reproduction, death, emergent villages, a handful of god powers, possession, genealogy, a chronicle, saves. That is Milestones 1–2 below and it is enough for a compelling video.

**Assumptions I am pushing back on:**

1. **Neural-network or evolved brains.** Neuroevolution needs hundreds of generations before agents stop walking into the sea, cannot be debugged in a day, and "current intention" becomes uninspectable. Instead: **utility AI whose weights are genes.** Agents are competent at tick 0, every decision is explainable in the inspector (scored action list), and selection still acts on real behavioural parameters.
2. **Evolution without trade-offs is fake.** If genes are pure upside, selection just maxes them. Every trait gets a cost (speed and size raise metabolism, fertility shortens lifespan, wide perception costs energy). One **neutral marker gene** with no effect is the drift baseline, so we can *measure* selection rather than claim it.
3. **Balance, not code, is the main risk.** Untuned agent sims either go extinct in 5 years or explode. The highest-leverage decision is a **headless sim that runs 300 years in under ~3 minutes in Node**, so tuning is a script, not an afternoon of watching the screen. Reserve ~25% of the time for tuning.
4. **No hard population cap, no scripted events.** Population is limited only by food, water, childcare cost and exposure. Settlements are *detected* clusters of huts, never spawned. The chronicle is text rendered from real event records only.
5. **Art with no artist.** All pixel art is generated in code (palette + hash dithering for tiles, gene-driven 8×10 human sprites). No asset licensing problems for YouTube.
6. **Deferred outright:** politics/leadership, trade economy, per-agent LLM calls, multiple sapient species, sound. Culture, belief, technology and disease are Milestone 3, picked in priority order as time allows.

## Architecture

**Stack:** TypeScript + Vite, Canvas2D renderer (no engine dependency), Preact for UI panels, Vitest for tests, `tsx` for headless experiments. Saves in IndexedDB plus file export.

**Hard rule:** `src/sim/` is pure TypeScript with no DOM, no `Math.random`, no `Date`. The same code runs in a Web Worker (game), in Node (tests, experiments), and never knows a renderer exists.

```
src/sim/
  core/      rng.ts (sfc32, state saved)  config.ts (every tunable)  state.ts  events.ts  hash.ts  serialize.ts
  world/     noise.ts  worldgen.ts  climate.ts (seasons, temperature, rain)  regions.ts (landmass ids, water distance field)
  agents/    genome.ts  agent.ts  needs.ts  brain.ts (utility AI)  actions/*.ts  memory.ts  relations.ts  lifecycle.ts
  systems/   vegetation.ts  movement.ts  pathfinding.ts  spatial.ts  structures.ts  settlements.ts  chronicle.ts  divine.ts
  sim.ts     Simulation: step(), applyCommand(cmd), snapshot(), inspect(id)
src/worker/  sim.worker.ts  protocol.ts (Command / Snapshot / InspectReply types)
src/render/  camera.ts  terrainRenderer.ts (chunked offscreen canvases, dirty-chunk redraw)  spriteGen.ts  entityRenderer.ts  effects.ts
src/ui/      HUD, time controls, powers toolbar, inspector, chronicle, family tree
experiments/ run.ts + one file per experiment
tests/
```

**Key decisions**

- **Time model:** fixed timestep. 20 ticks = 1 day, 24 days = 1 year (4 seasons × 6 days). 1× = 10 ticks/s, so a year is 48 s and a 60-year life is ~2.5 min at 20×. All in `config.ts`.
- **Determinism and branching:** state + PRNG state + tick-stamped command log fully reproduce a world. Every player action (god power or mortal input) is a `Command`. A branch is just a saved state loaded into a new slot. Same-machine reproducibility is guaranteed; cross-browser float differences are not promised.
- **Worker from the start:** the worker runs ticks in ~12 ms slices, posts a transferable `Float32Array` render snapshot at ≤30 Hz plus dirty-tile deltas, new events and stats. The renderer interpolates between snapshots. Rendering can never throttle the sim.
- **World:** 256×256 tiles. fBm elevation + moisture → biomes; rivers traced downhill; per-tile typed-array layers for food (regrows with fertility × season), wood (slow), stone (finite), fresh water.
- **Agents:** plain objects (identity, age, needs: hunger/thirst/energy/health/social, genome ~16 floats, skills, inventory, home, relations, memories, parents/children ids). Decisions re-evaluated on action completion, on critical-need interrupt, or every ~10 ticks staggered — not every tick.
- **Brain:** `score(action) = needCurve × geneWeight × opportunity(distance, known locations)`. Actions for M1: drink, forage, eat, sleep, gather wood, build hut, socialize, court/mate, feed child, explore/migrate. Memory of known water/food sites feeds `opportunity`, so memory is mechanical, not decorative.
- **Movement:** uniform-grid spatial index; bounded A* (node cap) for local targets; precomputed water distance field; landmass ids reject unreachable targets instantly (and make the "two populations across an ocean" scenario work for free).
- **Mortal Mode:** an agent has a decision source: `UtilityBrain` or `PlayerBrain`. Possession swaps the source; the action executor and survival rules are the same code path.
- **Knowledge and belief (M3):** both are per-agent state transmitted through the same social-contact channel as parent→child teaching. A plague can therefore genuinely erase farming, and belief spreads, mutates and decays by the same rules.

## Milestones (each ends with a git commit)

### M0 — Skeleton (~10% of time)
Vite/TS project, git init, `CLAUDE.md` with commands and the sim-purity rule (so a post-reset session resumes cheaply), PRNG, worldgen, sim loop in worker, chunked terrain renderer, pan/zoom camera.
**Done when:** same seed → identical world hash in a test; 60 fps pan/zoom over the full map.

### M1 — A living world (~40%)
Needs, utility brain, foraging/drinking/sleeping, pathfinding, pair bonding, pregnancy, dependent children, inheritance with mutation, death (starvation, thirst, age, exposure), huts and detected settlements, seasons affecting regrowth, time controls (pause / 1× / 5× / 20× / max), inspector v1 (needs, genes, scored intentions), god powers v1: spawn humans, bless land, rain, smite, heal, raise/lower terrain.
**Done when:**
- Untouched world survives 200 years in ≥8 of 10 seeds without hitting the safety cap.
- At least one settlement forms with zero player input.
- Headless ≥1,000 ticks/s at 500 agents; browser holds 60 fps with 1,000 agents on screen.
- Determinism test and save→load→continue hash test pass.

### M2 — Lives and history (~25%)
Relationship graph (partner, kin, friends, rivals) driven by interactions, per-agent memories, family tree view, chronicle panel from the event log, Mortal Mode (WASD + context actions, follow camera), observer follow-cam for people and settlements, save/load/export, branch-from-save, New World dialog with scenario presets (seed + config overrides — a first scenario editor at near-zero cost).
**Done when:** possess → act → release leaves a consistent agent that resumes AI; any person's ancestry is traceable to a founder; every chronicle line links to a real event record; a branched save diverges only after differing commands.

### M3 — Depth, in this order, as time allows (~25%)
1. Knowledge discovery and social transmission (farming → storage → tools), with farms and stockpiles as real structures.
2. Animals (grazing herds: food source and competitor for vegetation).
3. Contagious disease power (proximity transmission, so density matters) plus drought and meteor.
4. Divine awareness: witnessed-miracle memories → belief → prayer when in need → faith decay when unanswered.
5. Conflict over scarce resources between settlements.
6. Full scenario editor (paint terrain/resources/populations while paused, trait multipliers).
7. Gene editing and lineage-level divine protection.

## Experiments (`npm run exp -- <name> --seeds N`, CSV + console table)

| Experiment | Claim tested | Pass signal |
|---|---|---|
| viability | world sustains itself | ≥80% of seeds alive at year 300 |
| carrying-capacity | ecology, not a cap, limits population | 2× regrowth → clearly higher equilibrium |
| settlement-emergence | villages are not random | hut clustering beats a random-placement null; correlates with water/fertility |
| selection | traits evolve under pressure | harsh vs lush worlds diverge on metabolism genes more than the neutral marker gene does |
| famine | interventions propagate | drought → deaths, migration, measurable recovery |
| isolation (M3) | separated groups diverge | gene/knowledge distance grows across an ocean |

These double as on-camera proof that behaviour is emergent.

## Most interesting achievable features

1. Heritable utility-AI genomes with trade-offs and a measurable drift baseline.
2. Branching timelines from the command-log design: fork a world, send a plague in one branch, compare.
3. Technology and belief as losable, socially transmitted per-agent state.
4. Possession with zero special-casing of survival rules.
5. Carrying capacity and village sites that fall out of ecology.

## Risks

- **Extinction/explosion spirals:** mitigated by the headless harness and all tunables in one config.
- **Pathfinding cost at scale:** node-capped A*, distance fields, staggered decisions; profile before optimizing further.
- **Scope creep:** nothing from M3 starts until M1 and M2 "done when" checks pass.
- **Allowance reset mid-build:** commit per milestone and keep `CLAUDE.md` current so a fresh session picks up from the repo, not from chat history.

## Verification

- `npm test` — determinism, save/load round trip, starvation/thirst timing, reproduction preconditions, inheritance bounds, resource conservation (gathered = removed), pathfinding, landmass isolation.
- `npm run exp -- viability --seeds 10` (and the others) — milestone gates above.
- `npm run dev` opened in the browser pane — check pan/zoom, time controls, each god power visibly changing sim state, inspector values updating, possession round trip, frame rate with 1,000 agents.
- `npm run build` — production bundle loads from static files with no server.

## First steps after approval

M0 in full, then M1 in this order: needs + brain + foraging (headless, with the viability experiment running from the first hour) → reproduction and death → huts and settlements → renderer sprites and inspector → god powers.
