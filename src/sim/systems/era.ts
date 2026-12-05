import { ticksPerYear } from '../core/config';
import { rnd, seedRng } from '../core/rng';
import type { SimState } from '../core/state';

export const MIN_ERA_YEARS = 1_000;
export const MAX_ERA_YEARS = 10_000_000;

type Field = 'food' | 'craft' | 'study';
export const enum Science {
  SeedSelection = 0,
  Ceramics = 1,
  Irrigation = 3,
  GermTheory = 7,
}

// Save files use these indices. Keep the order, and put prerequisites before dependants.
const DISCOVERIES: {
  name: string; detail: string; field: Field; years: number; after: number[];
}[] = [
  { name: 'Seed selection', detail: 'Growers keep seeds from their strongest harvests. Sown crops grow faster.', field: 'food', years: 350, after: [] },
  { name: 'Fired ceramics', detail: 'Durable vessels let households store more food.', field: 'craft', years: 600, after: [] },
  { name: 'Written records', detail: 'Communities preserve measurements and methods across generations.', field: 'study', years: 1_600, after: [] },
  { name: 'Irrigation', detail: 'Managed water supplies protect sown crops during drought.', field: 'food', years: 1_800, after: [0, 2] },
  { name: 'Metallurgy', detail: 'Craftworkers use controlled heat to extract and shape metals.', field: 'craft', years: 3_200, after: [1] },
  { name: 'Experimental science', detail: 'Investigators compare repeatable trials and share their results.', field: 'study', years: 8_000, after: [2] },
  { name: 'Mechanical power', detail: 'Machines turn flowing water and heat into useful work.', field: 'craft', years: 18_000, after: [4, 5] },
  { name: 'Germ theory', detail: 'People take precautions that slow the spread of sickness.', field: 'study', years: 45_000, after: [5] },
  { name: 'Electrical engineering', detail: 'Generators and circuits carry energy and information.', field: 'craft', years: 85_000, after: [6] },
  { name: 'Computing', detail: 'Programmable machines automate calculations and process records.', field: 'study', years: 180_000, after: [8] },
];

export interface EraReport {
  fromYear: number;
  toYear: number;
  discoveries: ScienceDiscovery[];
  remaining: number;
}

export interface ScienceDiscovery { name: string; detail: string; year: number }
export interface ScienceProgress { name: string; percent: number }

export interface EraState {
  calendar: { tick: number; offset: number }[];
  progress: number[];
  discovered: (number | null)[];
  latest?: EraReport;
}

export function hasScience(s: SimState, discovery: Science): boolean {
  return s.era?.discovered[discovery] != null;
}

export function knownScience(s: SimState): ScienceDiscovery[] {
  const result: ScienceDiscovery[] = [];
  for (const [id, discovery] of DISCOVERIES.entries()) {
    const year = s.era?.discovered[id];
    if (year != null) result.push({ name: discovery.name, detail: discovery.detail, year });
  }
  return result.sort((a, b) => a.year - b.year);
}

function scienceTargets(seed: number): number[] {
  // Research uses its own seed so it never consumes the agent simulation's random stream.
  const rng = seedRng(seed ^ 0x0e7a5eed);
  return DISCOVERIES.map(({ years }) => years * (0.75 + rnd(rng) * 0.5));
}

export function scienceInProgress(s: SimState): ScienceProgress | null {
  if (!s.era) return null;
  const { progress, discovered } = s.era;
  const targets = scienceTargets(s.cfg.seed);
  let best: ScienceProgress | null = null;
  for (const [id, { name }] of DISCOVERIES.entries()) {
    if (discovered[id] != null) continue;
    const percent = Math.min(99, Math.floor(100 * (progress[id] ?? 0) / targets[id]));
    if (percent > (best?.percent ?? 0)) best = { name, percent };
  }
  return best;
}

export function calendarYear(s: SimState, tick: number): number {
  const calendar = s.era?.calendar ?? [];
  let lo = 0, hi = calendar.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (calendar[mid].tick <= tick) lo = mid + 1;
    else hi = mid;
  }
  return Math.floor(tick / ticksPerYear(s.cfg)) + 1 + (calendar[lo - 1]?.offset ?? 0);
}

export function validEraYears(years: number): boolean {
  return Number.isInteger(years) && years >= MIN_ERA_YEARS && years <= MAX_ERA_YEARS;
}

/** Accumulate research from the current world. Era jumps hold conditions fixed over the interval. */
function advanceScience(s: SimState, fromYear: number, toYear: number, detailed: boolean) {
  const pop = s.agents.length;
  if (pop === 0) return [];
  const state = s.era ??= {
    calendar: [], progress: new Array<number>(DISCOVERIES.length).fill(0),
    discovered: new Array<number | null>(DISCOVERIES.length).fill(null),
  };
  const { progress, discovered } = state;
  const settlements = s.settlements.filter((set) => set.ended < 0).length;
  const crafts = s.recipes.filter((recipe) => recipe.knowers > 0).length;
  const farmers = s.c.knowers[0] ?? 0;
  const collaboration = Math.min(2, 0.35 + Math.sqrt(pop / 100) * 0.65);
  const rates: Record<Field, number> = {
    food: collaboration * (0.55 + farmers / pop),
    craft: collaboration * (0.7 + Math.min(1, crafts / 20)),
    study: collaboration * (0.6 + Math.min(1, settlements / 6)),
  };
  // Detailed play tracks work in active communities. A jump also allows fields to emerge in the skipped generations.
  if (detailed) {
    rates.food *= farmers > 0 ? 36 : 0;
    rates.craft *= crafts > 0 ? 36 : 0;
    rates.study *= settlements > 0 ? 36 : 0;
  }
  const targets = scienceTargets(s.cfg.seed);
  const newDiscoveries: ScienceDiscovery[] = [];
  for (const [id, discovery] of DISCOVERIES.entries()) {
    const target = targets[id];
    const rate = rates[discovery.field];
    if (rate > 0 && discovered[id] == null && discovery.after.every((key) => discovered[key] != null)) {
      const start = Math.max(fromYear, ...discovery.after.map((key) => discovered[key]!));
      const required = Math.max(1, Math.ceil((target - (progress[id] ?? 0)) / rate));
      if (required <= toYear - start) {
        const year = start + required;
        discovered[id] = year;
        newDiscoveries.push({ name: discovery.name, detail: discovery.detail, year });
      } else {
        progress[id] = (progress[id] ?? 0) + (toYear - start) * rate;
      }
    }
  }
  return newDiscoveries;
}

export function researchYear(s: SimState): ScienceDiscovery[] {
  if (s.era?.calendar.at(-1)?.tick === s.tick) return [];
  const end = calendarYear(s, s.tick);
  return advanceScience(s, end - 1, end, true);
}

/** Jump in calendar time with one calculation per discovery. */
export function projectEra(s: SimState, years: number): EraReport | null {
  if (!validEraYears(years) || s.agents.length === 0 || s.possessed >= 0) return null;
  const fromYear = calendarYear(s, s.tick);
  const toYear = fromYear + years;
  if (!Number.isSafeInteger(toYear)) return null;
  advanceScience(s, fromYear, toYear, false);
  const discoveries = knownScience(s);
  const latest = { fromYear, toYear, discoveries, remaining: DISCOVERIES.length - discoveries.length };
  const tick = s.tick + 1;
  const offset = toYear - (Math.floor(tick / ticksPerYear(s.cfg)) + 1);
  s.era!.calendar.push({ tick, offset });
  s.era!.latest = latest;
  return latest;
}
