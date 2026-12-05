// Procedural pixel-art terrain. Everything is painted from the simulation's own tile data; no image assets.
import { hash2 } from '../sim/core/rng';
import { valueNoise } from '../sim/world/noise';
import { Biome } from '../sim/world/world';

export const TS = 8; // world pixels per tile
export const CHUNK = 32; // tiles per chunk side
export const CPX = TS * CHUNK;

export interface WorldView {
  w: number;
  h: number;
  seed: number;
  seaLevel: number;
  elev: Float32Array;
  biome: Uint8Array;
  temp: Float32Array;
  moist: Float32Array;
  wood: Uint8Array;
  food: Uint8Array;
  farm: Uint8Array;
}

const hex = (s: string) => [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];
const ramp = (...c: string[]) => c.map(hex);

const WATER = ramp('#13224a', '#172d5a', '#1c3a6c', '#22497f', '#295a92', '#3470a6', '#4489b6', '#5fa5c4', '#84c1d2');
const FRESH = ramp('#2c64a0', '#3577b0', '#4189be', '#58a1cc', '#78bbda');
const SAND = ramp('#b59c64', '#c8b077', '#dac58b', '#e7d6a0', '#f0e3b5');
const GRASS = ramp('#447f36', '#51903d', '#5fa046', '#70b052', '#84bf61');
const MEADOW = ramp('#6f8f3c', '#7f9e44', '#8fad4e', '#a0ba5a', '#b0c668');
const FOREST = ramp('#2a5f30', '#326d37', '#3b7b3e', '#458a46', '#519950');
const DRY = ramp('#9a8850', '#ad9a5b', '#bfab68', '#cdbb77', '#d9c98a');
const TUNDRA = ramp('#788a76', '#889a85', '#98a994', '#a9b8a5', '#bac7b7');
const HILL = ramp('#66714a', '#768154', '#86905f', '#97a06c', '#a9b07b');
const MOUNTAIN = ramp('#4b4852', '#5d5a63', '#716e76', '#88858b', '#a3a0a5');
const SNOW = ramp('#aebbd0', '#c4cfe0', '#d8e1ec', '#e9eff6', '#ffffff');
const DIRT = ramp('#705d3c', '#806b45', '#8f7a50', '#9e895c', '#ac9768');
const SOIL = ramp('#5b4630', '#6a5338', '#7a6142');
const SPROUT = ramp('#5f8f3a', '#79a846', '#93bd55');
const CROP = ramp('#b9962f', '#d4b23c', '#ecd05a');
const FLOWERS = ramp('#f4f1e4', '#f2d44e', '#e98aa8', '#c9a6ee');

const LAND_RAMPS = [WATER, WATER, FRESH, FRESH, SAND, GRASS, FOREST, DRY, TUNDRA, HILL, MOUNTAIN, SNOW];
/** The same colours, for the 3D view. */
export const PALETTE = { WATER, FRESH, MEADOW, DRY, DIRT, SOIL, SPROUT, CROP, LAND: LAND_RAMPS };

// Tree sprites: characters index into a small palette (D dark, M mid, L light, T trunk, S shadow).
const LEAF = [
  '..DMM..',
  '.DMLLM.',
  'DMLLMMD',
  'DMMMMDD',
  '.DDMDD.',
  '..STS..',
];
const PINE = [
  '...M...',
  '..MLD..',
  '..MMD..',
  '.MLMDD.',
  '.MMMDD.',
  'MLMMDDD',
  '..STS..',
];
const BUSH = [
  '.DMM.',
  'DMLMD',
  '.DDD.',
];
const LEAF_PAL: Record<string, number[]>[] = [
  { D: hex('#1f4d28'), M: hex('#2f6b33'), L: hex('#4c9147'), T: hex('#5a4026'), S: hex('#234f2b') },
  { D: hex('#25532a'), M: hex('#3a7a38'), L: hex('#5fa24c'), T: hex('#5a4026'), S: hex('#234f2b') },
  { D: hex('#2b5a26'), M: hex('#4a8434'), L: hex('#77ad45'), T: hex('#624729'), S: hex('#234f2b') },
];
const PINE_PAL: Record<string, number[]> = { D: hex('#17402e'), M: hex('#235a3c'), L: hex('#37774b'), T: hex('#4c3722'), S: hex('#1d4630') };

function stamp(d: Uint8ClampedArray, sprite: string[], pal: Record<string, number[]>, ox: number, oy: number) {
  for (let r = 0; r < sprite.length; r++) {
    const y = oy + r;
    if (y < 0 || y >= CPX) continue;
    const row = sprite[r];
    for (let c = 0; c < row.length; c++) {
      const ch = row[c];
      if (ch === '.') continue;
      const x = ox + c;
      if (x < 0 || x >= CPX) continue;
      const col = pal[ch];
      const o = (y * CPX + x) * 4;
      d[o] = col[0]; d[o + 1] = col[1]; d[o + 2] = col[2]; d[o + 3] = 255;
    }
  }
}

/** Paint one chunk of terrain into an ImageData. */
export function paintChunk(v: WorldView, cx: number, cy: number, img: ImageData) {
  const d = img.data;
  const { w, h, elev, biome, moist, temp, seed } = v;
  const sea = v.seaLevel;
  const maxX = w - 1, maxY = h - 1;
  const px0 = cx * CPX, py0 = cy * CPX;
  for (let py = 0; py < CPX; py++) {
    const wy = py0 + py;
    for (let px = 0; px < CPX; px++) {
      const wx = px0 + px;
      // Wobble the sampling point so biome borders are ragged instead of square.
      const jx = valueNoise(seed + 11, wx / 5, wy / 5) - 0.5;
      const jy = valueNoise(seed + 23, wx / 5, wy / 5) - 0.5;
      const sx = wx + jx * 7, sy = wy + jy * 7;
      let tx = Math.floor(sx / TS), ty = Math.floor(sy / TS);
      tx = tx < 0 ? 0 : tx > maxX ? maxX : tx;
      ty = ty < 0 ? 0 : ty > maxY ? maxY : ty;
      const ti = ty * w + tx;
      const b = biome[ti];
      const n = hash2(seed + 5, wx, wy);
      let col: number[];
      // A sown field: square-edged, furrowed, and coloured by how much is actually growing on it.
      const qx = (wx / TS) | 0, qy = (wy / TS) | 0;
      const sq = qy * w + qx;
      if (v.farm[sq] === 1) {
        const level = v.food[sq];
        const furrow = ((hash2(seed + 91, qx, qy) < 0.5 ? wx : wy) & 1) === 0;
        const shade = n < 0.25 ? 0 : n < 0.8 ? 1 : 2;
        col = furrow ? SOIL[shade === 2 ? 1 : 0] : level === 0 ? SOIL[2] : level === 1 ? SPROUT[shade] : CROP[shade];
        const o = (py * CPX + px) * 4;
        d[o] = col[0]; d[o + 1] = col[1]; d[o + 2] = col[2]; d[o + 3] = 255;
        continue;
      }
      if (b <= Biome.Ocean) {
        const depth = (sea - elev[ti]) / sea;
        let idx = Math.floor(8.6 - depth * 11 + (n - 0.5) * 0.9);
        idx = idx < 0 ? 0 : idx > 8 ? 8 : idx;
        col = WATER[idx];
        // Foam where the sea meets land.
        const fx = sx - tx * TS, fy = sy - ty * TS;
        if (n > 0.3 && ((fx < 1.6 && tx > 0 && biome[ti - 1] > Biome.River) || (fx > TS - 1.6 && tx < maxX && biome[ti + 1] > Biome.River) ||
          (fy < 1.6 && ty > 0 && biome[ti - w] > Biome.River) || (fy > TS - 1.6 && ty < maxY && biome[ti + w] > Biome.River))) col = SNOW[3];
      } else if (b <= Biome.River) {
        let idx = Math.round(2 + (n - 0.5) * 2.2 + (valueNoise(seed + 41, wx / 9, wy / 3) - 0.5) * 2);
        idx = idx < 0 ? 0 : idx > 4 ? 4 : idx;
        col = FRESH[idx];
      } else {
        const l = tx > 0 ? elev[ti - 1] : elev[ti];
        const r = tx < maxX ? elev[ti + 1] : elev[ti];
        const u = ty > 0 ? elev[ti - w] : elev[ti];
        const dn = ty < maxY ? elev[ti + w] : elev[ti];
        let hs = (r - l + dn - u) * (b >= Biome.Mountain ? 34 : 22);
        hs = hs < -1.7 ? -1.7 : hs > 1.7 ? 1.7 : hs;
        let idx = Math.round(2 + hs + (n - 0.5) * 1.15);
        idx = idx < 0 ? 0 : idx > 4 ? 4 : idx;
        let rmp = LAND_RAMPS[b];
        const level = v.food[ti];
        if (b === Biome.Grass && moist[ti] + (n - 0.5) * 0.12 < 0.44) rmp = MEADOW;
        if ((b === Biome.Grass || b === Biome.Forest) && level === 0 && hash2(seed + 77, wx, wy) < 0.62) rmp = DIRT; // stripped bare
        if (level === 3 && b >= Biome.Grass && b <= Biome.Hill) rmp = hash2(seed + 77, wx, wy) < 0.55 ? DRY : DIRT; // parched by drought
        col = rmp[idx];
        if (b === Biome.Grass || b === Biome.Forest) {
          const f = hash2(seed + 61, wx, wy);
          if (level === 2 && f < 0.007) col = FLOWERS[Math.floor(f * 200) & 3];
          else if (f > 0.965 && idx > 0) col = rmp[idx - 1];
        } else if (b === Biome.Hill || b === Biome.Dry || b === Biome.Sand) {
          if (hash2(seed + 61, wx, wy) > 0.975) col = MOUNTAIN[b === Biome.Hill ? 3 : 4];
        }
        // Damp edge next to water.
        const fx = sx - tx * TS, fy = sy - ty * TS;
        if (idx > 0 && ((fx < 1 && tx > 0 && biome[ti - 1] <= Biome.River) || (fy < 1 && ty > 0 && biome[ti - w] <= Biome.River) ||
          (fx > TS - 1 && tx < maxX && biome[ti + 1] <= Biome.River) || (fy > TS - 1 && ty < maxY && biome[ti + w] <= Biome.River))) col = rmp[idx - 1];
      }
      const o = (py * CPX + px) * 4;
      d[o] = col[0]; d[o + 1] = col[1]; d[o + 2] = col[2]; d[o + 3] = 255;
    }
  }
  // Trees, back to front; one tile of margin so canopies cross chunk borders cleanly.
  for (let ty = cy * CHUNK - 1; ty <= cy * CHUNK + CHUNK; ty++) {
    if (ty < 0 || ty > maxY) continue;
    for (let tx = cx * CHUNK - 1; tx <= cx * CHUNK + CHUNK; tx++) {
      if (tx < 0 || tx > maxX) continue;
      const ti = ty * w + tx;
      const level = v.wood[ti];
      if (level === 0) continue;
      const b = biome[ti];
      if (b !== Biome.Forest && b !== Biome.Hill) continue;
      const hsh = hash2(seed + 131, tx, ty);
      const ox = tx * TS - px0 + Math.floor(hsh * 3) - 1;
      const oy = ty * TS - py0 + Math.floor(hash2(seed + 137, tx, ty) * 3) - 1;
      if (b === Biome.Hill) { if (hsh < 0.5) stamp(d, BUSH, LEAF_PAL[1], ox + 1, oy + 3); continue; }
      const pine = temp[ti] + (hsh - 0.5) * 0.15 < 0.42;
      const pal = pine ? PINE_PAL : LEAF_PAL[Math.floor(hsh * 2.99)];
      if (level === 1) stamp(d, BUSH, pal, ox + 1, oy + 3);
      else {
        if (level === 3) stamp(d, BUSH, pal, ox + 3 - Math.floor(hsh * 5), oy - 1);
        stamp(d, pine ? PINE : LEAF, pal, ox, oy + (pine ? 0 : 1));
      }
    }
  }
}
