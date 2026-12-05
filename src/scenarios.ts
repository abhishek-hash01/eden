import type { SimConfig } from './sim/core/config';

/** A scenario only sets initial conditions. What happens next is up to the simulation. */
export interface Scenario { id: string; name: string; blurb: string; cfg: Partial<SimConfig> }

export const SCENARIOS: Scenario[] = [
  { id: 'eden', name: 'Eden', blurb: 'Three small bands on one continent. The default world.', cfg: {} },
  { id: 'shores', name: 'Two shores', blurb: 'Two peoples on two continents with an ocean between them. They cannot meet unless you join the land.', cfg: { continents: 2, initialGroups: 2, landFraction: 0.44 } },
  { id: 'divide', name: 'Rich west, poor east', blurb: 'The eastern half of the world yields a third of the food. One band starts on each side.', cfg: { eastFertility: 0.33, initialGroups: 2 } },
  { id: 'famine', name: 'The long hunger', blurb: 'Plants grow at 45% of the normal rate, everywhere, for ever.', cfg: { growthMult: 0.45 } },
  { id: 'garden', name: 'The garden', blurb: 'Plants grow at twice the normal rate.', cfg: { growthMult: 2 } },
  { id: 'elders', name: 'Long lives', blurb: 'Everyone lives about twice as long. Does a world of elders grow faster or starve sooner?', cfg: { lifespanMult: 2 } },
  { id: 'pair', name: 'Two people', blurb: 'One woman and one man. Every person who ever lives descends from them.', cfg: { initialPop: 2, initialGroups: 1 } },
  { id: 'crowd', name: 'Crowded cradle', blurb: 'Three hundred founders in three places. The land cannot feed them all.', cfg: { initialPop: 300 } },
];

export interface Knob { key: keyof SimConfig; label: string; min: number; max: number; step: number; fmt: (v: number) => string }
export const KNOBS: Knob[] = [
  { key: 'initialPop', label: 'Founders', min: 2, max: 400, step: 2, fmt: (v) => String(v) },
  { key: 'growthMult', label: 'Plant growth', min: 0.2, max: 2.5, step: 0.05, fmt: (v) => `${Math.round(v * 100)}%` },
  { key: 'lifespanMult', label: 'Lifespan', min: 0.5, max: 3, step: 0.1, fmt: (v) => `${Math.round(v * 100)}%` },
  { key: 'landFraction', label: 'Land', min: 0.15, max: 0.65, step: 0.01, fmt: (v) => `${Math.round(v * 100)}% of map` },
  { key: 'mutationSd', label: 'Mutation', min: 0, max: 0.15, step: 0.005, fmt: (v) => v.toFixed(3) },
];
