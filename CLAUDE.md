# EDEN — The God Experiment

Browser god-sim / artificial-life sandbox. Full plan and milestone gates: `docs/PLAN.md`.

## Commands
- `npm run dev` — game at http://localhost:5173
- `npm test` — simulation rule tests (Vitest)
- `npx tsx experiments/run.ts <name> --seeds N --years Y` — headless experiments (viability, genes, deaths). In PowerShell `npm run exp -- …` swallows the flags, so call tsx directly.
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
- `src/render/` Canvas2D renderer (procedural pixel art, no external assets)
- `src/ui/` Preact panels
- `experiments/` headless experiment runner, `tests/` Vitest

## Status
- **M0, M1 done** (commit `2b3f843`): world, autonomous humans, settlements, god powers.
- **M2 done**: relations (partner/kin/friend/rival), memories, chronicle from event records, family tab, Mortal Mode (`systems/mortal.ts`), IndexedDB saves + export + branching (`src/save.ts`), scenarios (`src/scenarios.ts`).
- **M3 next**, in the order given in `docs/PLAN.md`: knowledge + farming, animals, disease/drought/meteor, belief, conflict, scenario editor, gene editing.
- Time model: 20 ticks/day, 24 days/year (480 ticks/year). Balance is tuned with the viability experiment; rerun it after touching needs, food or reproduction numbers.
- Settlement events: `founded` (≥ settlementMinHuts huts housing ≥ settlementMinPop), `merged` (cluster absorbed by another), `abandoned` (no residents left). Do not emit `abandoned` for anything else.
