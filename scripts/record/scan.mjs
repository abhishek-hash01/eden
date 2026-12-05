// Finds the moments of a screen recording of the Claude desktop app in which something else was on screen (the Start menu,
// the taskbar, another window), so that cut.mjs can leave them out. Writes video/seg/skip.json: [[from, to], ...] in seconds.
//   node scripts/record/scan.mjs <recording.mp4> [keep-from keep-to ...]
// It reads one frame a second and measures three patches that never change while the app fills the screen: the list of
// sessions at the left, the account row under it (the taskbar covers it) and the toolbar above it. A second in which any of
// them differs from its usual brightness is left out, with a margin either side. Ranges given as "keep" are not left out
// (the stretch where the game filled a browser window, which cut.mjs crops by itself).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

const SRC = process.argv[2];
if (!SRC || !fs.existsSync(SRC)) { console.error('usage: node scripts/record/scan.mjs <recording.mp4> [keep-from keep-to ...]'); process.exit(1); }
const keep = [];
for (let i = 3; i + 1 < process.argv.length; i += 2) keep.push([Number(process.argv[i]), Number(process.argv[i + 1])]);
const DIR = 'video/seg';
fs.mkdirSync(DIR, { recursive: true });
const PATCHES = { side: 'crop=340:900:8:120,scale=34:90', acct: 'crop=300:36:10:1036', head: 'crop=340:44:10:6' };
const MARGIN = 4, TOLERANCE = { side: 0.6, acct: 1.5, head: 1.5 };

const names = Object.keys(PATCHES);
if (!names.every((n) => fs.existsSync(`${DIR}/scan_${n}.txt`))) {
  const graph = `[0:v]split=${names.length}${names.map((n) => `[i${n}]`).join('')};` + names.map((n) => `[i${n}]${PATCHES[n]},signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=${DIR}/scan_${n}.txt[o${n}]`).join(';');
  const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-skip_frame', 'nokey', '-i', SRC, '-an', '-filter_complex', graph,
    ...names.flatMap((n) => ['-map', `[o${n}]`, '-fps_mode', 'passthrough', '-f', 'null', '-'])], { stdio: 'inherit' });
  if (r.status !== 0) process.exit(1);
}

const odd = new Set();
for (const n of names) {
  const rows = [];
  let t = 0;
  for (const line of fs.readFileSync(`${DIR}/scan_${n}.txt`, 'utf8').split('\n')) {
    const a = line.match(/pts_time:([\d.]+)/), b = line.match(/YAVG=([\d.]+)/);
    if (a) t = Number(a[1]);
    if (b) rows.push([t, Number(b[1])]);
  }
  const usual = rows.map((r) => r[1]).sort((x, y) => x - y)[rows.length >> 1];
  let count = 0;
  for (const [at, v] of rows) if (Math.abs(v - usual) > TOLERANCE[n]) { odd.add(Math.round(at)); count++; }
  console.log(`${n}: ${rows.length} seconds read, usual brightness ${usual.toFixed(2)}, ${count} differ`);
}
const skip = [];
for (const at of [...odd].sort((x, y) => x - y)) {
  if (keep.some(([a, b]) => at >= a && at <= b)) continue;
  const last = skip[skip.length - 1];
  if (last && at - MARGIN <= last[1]) last[1] = at + MARGIN; else skip.push([Math.max(0, at - MARGIN), at + MARGIN]);
}
fs.writeFileSync(`${DIR}/skip.json`, JSON.stringify(skip));
const hms = (s) => `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
console.log(`${skip.length} stretches left out, ${skip.reduce((n, [a, b]) => n + b - a, 0)} s in all:`);
console.log(skip.map(([a, b]) => `${hms(a)}-${hms(b)}`).join('  '));
