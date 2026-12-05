# EDEN — The God Experiment

Browser god-sim / artificial-life sandbox. Full plan and milestone gates: `docs/PLAN.md`.

## Commands
- `npm run dev` — game at http://localhost:5173
- `npm test` — simulation rule tests (Vitest)
- `npx tsx experiments/run.ts <name> --seeds N --years Y` — headless experiments (viability, capacity, settlements, selection, knowledge, conflict, genes, deaths; add `--size 128` for quick runs, `--discovery N` to speed up discovery in `knowledge`). In PowerShell `npm run exp -- …` swallows the flags, so call tsx directly.
- `npx tsx experiments/trace.ts` — replay the last ticks of an agent before a given cause of death (balance debugging)
- `npm run build` — typecheck + production bundle

## Invariants (do not break)
- `src/sim/` is pure TypeScript: no DOM, no `Math.random`, no `Date`/`performance`. All randomness goes through `core/rng.ts` on `state.rng`.
- All simulation state lives in one structured-cloneable `SimState` object (plain objects, arrays, typed arrays). Caches that can be rebuilt live on the `Simulation` class, not in state.
- Every player action is a `Command` applied through `Simulation.applyCommand`; god powers and Mortal Mode never mutate state directly.
- Every tunable number lives in `src/sim/core/config.ts`.
- Nothing decorative: UI may only show what the simulation actually computes; chronicle text is rendered from real event records.
- Settlements are detected from hut clusters, never spawned. No hard population cap besides the `maxAgents` safety limit.

## Layout
- `src/sim/` engine (world, agents, systems, `sim.ts`)
- `src/worker/` Web Worker host + message protocol
- `src/render/` two views of the same data, no external assets: `renderer.ts` (Canvas2D pixel-art map, owns camera and frame data) and `view3d.ts` (raw WebGL2, no library; drawn on `#world3d` with a 2D overlay `#overlay3d`, while the invisible `#world` canvas keeps receiving input). `Renderer.mode3d` switches; `screenToTile`, `pan`, `zoomAt`, `pickAt` delegate. The 3D camera reuses `cam {x, y, zoom}` plus `view3d.yaw/pitch`
- `src/ui/` Preact panels
- `experiments/` headless experiment runner, `tests/` Vitest

## Status
- **M0, M1 done** (commit `2b3f843`): world, autonomous humans, settlements, god powers.
- **M2 done**: relations (partner/kin/friend/rival), memories, chronicle from event records, family tab, Mortal Mode (`systems/mortal.ts`), IndexedDB saves + export + branching (`src/save.ts`), scenarios (`src/scenarios.ts`).
- **M3.1 done**: knowledge (`agents/knowledge.ts`: farming, storage, tools as a per-person bitmask; discovered by chance while doing the related work, taught in conversation and parent to child, lost when the last holder dies) and sown fields (`systems/farming.ts`, `world.farm` layer; a field goes wild after `farmFallowYears` without a farmer).
- **M3.2 done**: wild grazers (`systems/animals.ts`, `state.animals`): eat tile food down to `animalStubble`, flee people, breed when fat, starve otherwise; people hunt them (`Act.Hunt`), more so once they have tools. "Create herd" god power. In a 256x256 world herds settle near 1,000, then fall to about 100 by year 120 as people spread and hunt.
- **M3.3 done**: sickness (`systems/plague.ts`: spreads daily to people within `plagueReach`, immunity afterwards, `plagueend` event carries real case and death counts), drought (`world.drought` layer, 3 years of near-zero growth) and meteor (kills, craters the terrain) as god powers.
- **M3.4 done**: belief (`systems/belief.ts`): `faith` starts only when a person witnesses a god power, spreads in conversation and to children, decays yearly; believers in trouble pray (`Act.Pray`), and heal/rain/bless within range answers them (faith up) while silence past `prayerWindowDays` erodes it. Fellow believers gain extra affinity. The UI lists prayers waiting.
- **M3.5 done**: conflict (`systems/conflict.ts`, `state.feuds`). A hungry, bold adult with nothing to gather steals from another settlement's hut (`Act.Raid`); only a theft someone awake saw is blamed on anyone. People attack those they hold a grudge against (`Agent.grudge`: robbed them, struck them, or killed their kin, the last never settled) with `Act.Fight`; the struck fight back or run (`Act.Flee`) by their Caution gene and health. Witnessed thefts, killings and stripping the same patch bare raise a hostility number per pair of settlements; at `warThreshold` they are at war, which only means their adults attack each other on sight (`sim.wars` / `sim.warring` are caches of `state.feuds`). Hostility decays yearly and does not grow during a war, so a war lasts about (hostility at its start - `peaceThreshold`) / `feudDecayYear` years (5 to 10 with the defaults) unless revenge killings afterwards restart it; `peace` and `warover` events carry the feud's real death count. `conflict: 0` switches all of it off. Mortal Mode has Attack (K) and Steal (Z) under the same rules.
- **3D view done**: default view, toggle with V or the 3D/Map buttons; right-drag or Q/E turns it. Terrain height is the elevation layer, snow lies where `seasonalTemp < 0.25` (the simulation's own exposure threshold), light follows the simulated time of day. People and animals are drawn up to about 2x size from far away so they stay visible; that is the one deliberate distortion.
- **M3.7 (part) done**: gene editing (`gene` command, sliders in the inspector's Genes tab). Lineage protection is not built.
- **Not built yet**: paint-while-paused scenario editor (M3.6), lineage protection, and the famine/isolation experiments.
- Old saves load: `Simulation`'s constructor fills in fields added since they were written.
- Measured so far (see `experiments/out/`, not committed): 10/10 seeds alive at year 200; equilibrium population scales with plant growth (0.5x/1x/2x -> 71/143/292 on 128x128); huts sit 0.1 tiles from water vs 3-6 for random sites; no gene separates harsh from lush worlds beyond the neutral marker in 150 years with 4 seeds, so do not claim selection on camera without a bigger run.
- Time model: 20 ticks/day, 24 days/year (480 ticks/year). Balance is tuned with the viability experiment; rerun it after touching needs, food or reproduction numbers.
- Settlement events: `founded` (≥ settlementMinHuts huts housing ≥ settlementMinPop), `merged` (cluster absorbed by another), `abandoned` (no residents left). Do not emit `abandoned` for anything else.
