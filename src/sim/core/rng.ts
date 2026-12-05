// Deterministic seeded randomness. The state is a plain 4-number array stored in SimState.
export type RngState = [number, number, number, number];

export function seedRng(seed: number): RngState {
  let s = seed >>> 0;
  const sm = () => {
    s = (s + 0x9e3779b9) >>> 0;
    let z = s;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
    return (z ^ (z >>> 16)) >>> 0;
  };
  const st: RngState = [sm(), sm(), sm(), sm()];
  for (let i = 0; i < 12; i++) rnd(st);
  return st;
}

/** sfc32: uniform float in [0, 1). */
export function rnd(s: RngState): number {
  const t = (((s[0] + s[1]) >>> 0) + s[3]) >>> 0;
  s[3] = (s[3] + 1) >>> 0;
  s[0] = (s[1] ^ (s[1] >>> 9)) >>> 0;
  s[1] = (s[2] + (s[2] << 3)) >>> 0;
  s[2] = (((s[2] << 21) | (s[2] >>> 11)) >>> 0) + t >>> 0;
  return t / 4294967296;
}

export const rint = (s: RngState, n: number) => Math.floor(rnd(s) * n);
export const rrange = (s: RngState, a: number, b: number) => a + rnd(s) * (b - a);
/** Approximate standard normal (sum of uniforms; avoids engine-dependent log/cos). */
export const rgauss = (s: RngState) => (rnd(s) + rnd(s) + rnd(s) + rnd(s) - 2) * 1.7320508;
export const rpick = <T>(s: RngState, arr: readonly T[]): T => arr[rint(s, arr.length)];

/** Stateless positional hash in [0, 1) — for worldgen noise. */
export function hash2(seed: number, x: number, y: number): number {
  let h = (seed ^ Math.imul(x, 374761393) ^ Math.imul(y, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
