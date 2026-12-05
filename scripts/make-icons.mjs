// Draws the app icon (a sun over a green shore, in the game's own colours) and writes it as PNG files.
// No image library: the PNG is assembled by hand. Run with `node scripts/make-icons.mjs` after changing the drawing.
import fs from 'fs';
import zlib from 'zlib';

function crc32(buf) {
  let c, crc = ~0;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return ~crc >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function png(size, pixel) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b] = pixel((x + 0.5) / size, (y + 0.5) / size);
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = 255;
    }
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0); head.writeUInt32BE(size, 4); head[8] = 8; head[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * Math.max(0, Math.min(1, t))));
const NIGHT = [11, 16, 36], DUSK = [38, 44, 92], GOLD = [240, 212, 138], SEA = [58, 110, 190], LAND = [86, 158, 78], DARK = [48, 104, 60], SAND = [222, 200, 140];

/** The drawing, in blocks, so it reads as the pixel world it stands for. */
function pixel(u, v) {
  const G = 16; // blocks across
  const bx = Math.floor(u * G), by = Math.floor(v * G);
  const cx = (bx + 0.5) / G, cy = (by + 0.5) / G;
  let c = mix(DUSK, NIGHT, cy * 1.5);
  const d = Math.hypot(cx - 0.5, cy - 0.36);
  if (d < 0.2) c = GOLD;
  else if (d < 0.34) c = mix(c, GOLD, 0.22 * (1 - (d - 0.2) / 0.14));
  const hill = 0.66 + 0.07 * Math.sin(cx * 5.2 + 0.6);
  if (cy > hill + 0.2) c = SEA;
  else if (cy > hill + 0.13) c = SAND;
  else if (cy > hill) c = (bx + by) % 2 ? LAND : DARK;
  return c;
}

for (const [name, size] of [['icon-192.png', 192], ['icon-512.png', 512], ['apple-touch-icon.png', 180]]) {
  fs.writeFileSync(new URL(`../public/${name}`, import.meta.url), png(size, pixel));
  console.log('wrote', name);
}
