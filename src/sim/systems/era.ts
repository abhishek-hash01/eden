import { ticksPerYear } from '../core/config';
import { rnd, seedRng } from '../core/rng';
import type { SimState } from '../core/state';

export const MIN_ERA_YEARS = 1_000;
export const MAX_ERA_YEARS = 10_000_000;

type Field = 'food' | 'craft' | 'study';
const DISCOVERIES: {
  name: string; detail: string; field: Field; years: number; after: number[];
}[] = [
  { name: 'Seed selection', detail: 'Growers keep seeds from their strongest harvests.', field: 'food', years: 350, after: [] },
  { name: 'Fired ceramics', detail: 'Kilns produce durable vessels for storing food and water.', field: 'craft', years: 600, after: [] },
  { name: 'Written records', detail: 'Communities preserve measurements and methods across generations.', field: 'study', years: 1_600, after: [] },
  { name: 'Irrigation', detail: 'Growers measure and divert water to sustain crops.', field: 'food', years: 1_800, after: [0, 2] },
  { name: 'Metallurgy', detail: 'Craftworkers use controlled heat to extract and shape metals.', field: 'craft', years: 3_200, after: [1] },
  { name: 'Experimental science', detail: 'Investigators compare repeatable trials and share their results.', field: 'study', years: 8_000, after: [2] },
  { name: 'Mechanical power', detail: 'Machines turn flowing water and heat into useful work.', field: 'craft', years: 18_000, after: [4, 5] },
  { name: 'Germ theory', detail: 'Microscopy and controlled trials link microbes to disease.', field: 'study', years: 45_000, after: [5] },
  { name: 'Electrical engineering', detail: 'Generators and circuits carry energy and information.', field: 'craft', years: 85_000, after: [6] },
  { name: 'Computing', detail: 'Programmable machines automate calculations and process records.', field: 'study', years: 180_000, after: [8] },
];

export interface EraReport {
  fromYear: number;
  toYear: number;
  discoveries: { name: string; detail: string; year: number }[];
  remaining: number;
}

export interface EraState {
  calendar: { tick: number; offset: number }[];
  progress: number[];
  discovered: (number | null)[];
  latest: EraReport;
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

/** Project only knowledge. Rates come from the current world and stay fixed during a jump.
 * Each discovery only needs one calculation, even when the jump spans millions of years. */
export function projectEra(s: SimState, years: number): EraReport | null {
  const pop = s.agents.length;
  if (!validEraYears(years) || pop === 0 || s.possessed >= 0) return null;
  const fromYear = calendarYear(s, s.tick);
  const toYear = fromYear + years;
  if (!Number.isSafeInteger(toYear)) return null;
  const tick = s.tick + 1;
  const calendar = s.era?.calendar ?? [];
  const progress = s.era?.progress.slice() ?? new Array<number>(DISCOVERIES.length).fill(0);
  const discovered = s.era?.discovered.slice() ?? new Array<number | null>(DISCOVERIES.length).fill(null);
  const settlements = s.settlements.filter((set) => set.ended < 0).length;
  const crafts = s.recipes.filter((recipe) => recipe.knowers > 0).length;
  const collaboration = Math.min(2, 0.35 + Math.sqrt(pop / 100) * 0.65);
  const rates: Record<Field, number> = {
    food: collaboration * (0.55 + (s.c.knowers[0] ?? 0) / pop),
    craft: collaboration * (0.7 + Math.min(1, crafts / 20)),
    study: collaboration * (0.6 + Math.min(1, settlements / 6)),
  };
  // A separate seed means projections never consume the agent simulation's random stream.
  const rng = seedRng(s.cfg.seed ^ 0x0e7a5eed);
  const discoveries: EraReport['discoveries'] = [];
  for (const [id, discovery] of DISCOVERIES.entries()) {
    const target = discovery.years * (0.75 + rnd(rng) * 0.5);
    if (discovered[id] == null && discovery.after.every((key) => discovered[key] != null)) {
      const start = Math.max(fromYear, ...discovery.after.map((key) => discovered[key]!));
      const rate = rates[discovery.field];
      const required = Math.max(1, Math.ceil((target - (progress[id] ?? 0)) / rate));
      if (required <= toYear - start) discovered[id] = start + required;
      else progress[id] = (progress[id] ?? 0) + (toYear - start) * rate;
    }
    const year = discovered[id];
    if (year != null) discoveries.push({ name: discovery.name, detail: discovery.detail, year });
  }
  discoveries.sort((a, b) => a.year - b.year);
  const latest = { fromYear, toYear, discoveries, remaining: DISCOVERIES.length - discoveries.length };
  const offset = toYear - (Math.floor(tick / ticksPerYear(s.cfg)) + 1);
  calendar.push({ tick, offset });
  s.era = { calendar, progress, discovered, latest };
  return latest;
}
