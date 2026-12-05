import type { SimConfig } from '../core/config';
import { RngState, rgauss, rnd } from '../core/rng';

/**
 * Genes are floats in 0..1. Every useful trait carries a cost so selection has something to trade off.
 * `Marker` has no effect on anything: it is the neutral baseline for measuring drift vs selection.
 */
export const enum G {
  Size = 0, // carries/harvests more, resists cold; eats more
  Speed = 1, // extra steps; eats more
  Percept = 2, // sees farther; eats a little more
  Fertility = 3, // conceives more easily; shorter life
  Longevity = 4, // longer life; matures later
  Social = 5, // weight on company
  Caution = 6, // reacts to hunger/thirst earlier
  Industry = 7, // hoards food, builds
  Wander = 8, // explores and migrates
  Nurture = 9, // provisions children at own expense
  Skin = 10, // appearance only
  Hair = 11, // appearance only
  Marker = 12, // neutral
}
export const GENE_COUNT = 13;
export const GENE_NAMES = ['Size', 'Speed', 'Perception', 'Fertility', 'Longevity', 'Sociability', 'Caution', 'Industry', 'Wanderlust', 'Nurture', 'Skin tone', 'Hair', 'Neutral marker'];

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

export function randomGenome(rng: RngState): number[] {
  const g: number[] = [];
  for (let i = 0; i < GENE_COUNT; i++) g.push(clamp01(0.5 + rgauss(rng) * 0.14));
  return g;
}

export function inherit(rng: RngState, a: number[], b: number[], sd: number): number[] {
  const g: number[] = [];
  for (let i = 0; i < GENE_COUNT; i++) g.push(clamp01((rnd(rng) < 0.5 ? a[i] : b[i]) + rgauss(rng) * sd));
  return g;
}

// ---- phenotype ----
export const metabolism = (g: number[]) => 0.725 + 0.25 * g[G.Size] + 0.2 * g[G.Speed] + 0.1 * g[G.Percept];
export const sightOf = (g: number[]) => 5 + Math.round(8 * g[G.Percept]);
export const carryOf = (cfg: SimConfig, g: number[]) => cfg.carryBase * (0.6 + 0.8 * g[G.Size]);
export const harvestRate = (g: number[]) => 0.7 + 0.6 * g[G.Size];
export const extraStepChance = (g: number[]) => 0.4 * g[G.Speed];
export const conceiveChance = (g: number[]) => 0.2 + 0.5 * g[G.Fertility];
export const coldResist = (g: number[]) => 0.4 + 0.6 * g[G.Size];
export const lifespanYears = (cfg: SimConfig, g: number[]) =>
  (cfg.lifespanMin + (cfg.lifespanMax - cfg.lifespanMin) * g[G.Longevity]) * (1 - 0.3 * (g[G.Fertility] - 0.5)) * cfg.lifespanMult;
export const maturityYears = (cfg: SimConfig, g: number[]) => cfg.maturityBase + 5 * (g[G.Longevity] - 0.5);
