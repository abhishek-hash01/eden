# EDEN — The God Experiment

Browser god-sim / artificial-life sandbox. Full plan and milestone gates: `docs/PLAN.md`.

## Commands
- `npm run dev` — game at http://localhost:5173
- `npm test` — simulation rule tests (Vitest)
- `npm run exp -- <name> --seeds N --years Y` — headless experiments (viability, capacity, settlements, selection, famine)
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
