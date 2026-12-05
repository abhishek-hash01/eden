// Cuts the screen recording of the build session and the filmed game (video/raw/, from demo.mjs) into two rough cuts:
//   video/EDEN_youtube.mp4  1920x1080      video/EDEN_reel.mp4  1080x1920
//   node scripts/record/cut.mjs <recording.mp4> [youtube|reel|both] [--clean]
// --clean leaves out every label and the session clock (the session list at the left of the recording is still covered).
// Each piece is encoded once into video/seg/ and reused while its settings stay the same. Needs ffmpeg and the fonts of Windows.
// Next to each video a _timeline.txt says where every piece starts, for writing commentary against.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';

const SRC = process.argv[2];
const which = ['youtube', 'reel'].includes(process.argv[3]) ? process.argv[3] : 'both';
const clean = process.argv.includes('--clean');
if (!SRC || !fs.existsSync(SRC)) { console.error('usage: node scripts/record/cut.mjs <recording.mp4> [youtube|reel|both] [--clean]'); process.exit(1); }

const SEG = 'video/seg';
fs.mkdirSync(`${SEG}/txt`, { recursive: true });
fs.mkdirSync(`${SEG}/f`, { recursive: true });
for (const [n, f] of [['sb', 'seguisb'], ['rg', 'segoeui'], ['ge', 'georgia'], ['mono', 'consolab']]) {
  if (!fs.existsSync(`${SEG}/f/${n}.ttf`)) fs.copyFileSync(`C:/Windows/Fonts/${f}.ttf`, `${SEG}/f/${n}.ttf`);
}

const B = String.fromCharCode(92);
const BG = '0x0d0f1c', GOLD = '0xf0d48a', DIM = '0x8f96ad', INK = '0xe9ecf5';
const X264 = ['-an', '-c:v', 'libx264', '-preset', 'fast', '-crf', '18', '-pix_fmt', 'yuv420p', '-r', '30', '-video_track_timescale', '30000'];
/** Moments of the recording that must not be shown, as [from, to] in seconds: something other than the session was on screen
 *  (the Start menu, another window). video/seg/skip.json is written by scan.mjs, which finds them. */
const SKIP = fs.existsSync(`${SEG}/skip.json`) ? JSON.parse(fs.readFileSync(`${SEG}/skip.json`, 'utf8')) : [];

const wrap = (s, n) => { const out = []; let line = ''; for (const w of s.split(' ')) { if (line && (line + ' ' + w).length > n) { out.push(line); line = w; } else line = line ? line + ' ' + w : w; } if (line) out.push(line); return out.join('\n'); };
const textFile = (s) => { const p = `${SEG}/txt/${createHash('md5').update(s).digest('hex').slice(0, 10)}.txt`; fs.writeFileSync(p, s); return `textfile=${p}`; };
const text = (s, font, size, color, x, y, extra = '') => `drawtext=fontfile=${SEG}/f/${font}.ttf:${textFile(s)}:x=${x}:y=${y}:fontsize=${size}:fontcolor=${color}:line_spacing=${Math.round(size * 0.3)}${extra}`;
/** The time since the session began, read from the recording's own timestamps. */
const clock = (off, size, x, y) => `drawtext=fontfile=${SEG}/f/mono.ttf:text='%{pts${B}:gmtime${B}:${Math.round(off)}${B}:%H${B.repeat(3)}:%M${B.repeat(3)}:%S}':x=${x}:y=${y}:fontsize=${size}:fontcolor=${INK}`;
const rateLabel = (speed) => (speed === 1 ? 'real time' : `sped up ${speed}x`);
const CENTER = '(w-text_w)/2';

const pieces = [];
function piece(kind, label, dur, input, filter) {
  const key = createHash('md5').update(JSON.stringify([kind, input, filter, X264])).digest('hex').slice(0, 10);
  const file = `${SEG}/${kind}_${key}.mp4`;
  if (!fs.existsSync(file)) {
    const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', ...input, '-filter_complex', filter, '-map', '[v]', ...X264, file + '.tmp.mp4'], { stdio: 'inherit' });
    if (r.status !== 0) { console.error(`failed: ${label}`); process.exit(1); }
    fs.renameSync(file + '.tmp.mp4', file);
  }
  const real = Number(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).stdout.toString().trim());
  pieces.push({ file, label, dur: real || dur });
  process.stdout.write('.');
}

/** A stretch of the recording, [a, b] in seconds, without the moments in SKIP. */
const stretches = (a, b) => { let out = [[a, b]]; for (const [s, e] of SKIP) out = out.flatMap(([x, y]) => (e <= x || s >= y ? [[x, y]] : [[x, s], [e, y]].filter(([p, q]) => q - p > 1))); return out; };
const recInput = (a, b, speed) => [...(speed >= 30 ? ['-skip_frame', 'nokey'] : []), '-ss', String(a), '-t', String(b - a), '-i', SRC];

// ---------- 16:9 ----------
/** The recording as it was, with the list of other sessions at the left covered by a panel that carries the clock and a caption. */
function recY(a, b, speed, cap, { chrome = false } = {}) {
  for (const [x, y] of stretches(a, b)) {
    if ((y - x) / speed < 0.6) continue; // too short to see
    let f;
    if (chrome) {
      // The game filled a browser window here: its toolbar is cut off and the picture set between two bands.
      f = `[0:v]crop=1918:978:0:100,pad=1918:1078:0:50:color=${BG}`;
      if (!clean) f += ',' + [text('E D E N', 'ge', 28, GOLD, 24, 10), clock(x, 28, 190, 12), text(`${rateLabel(speed)}  ·  ${cap}`, 'sb', 24, INK, 360, 12)].join(',');
    } else if (clean) {
      f = `[0:v]split[m][s];[s]crop=360:1018:0:60,boxblur=24:3[sb];[m][sb]overlay=0:60`;
    } else {
      f = `[0:v]drawbox=x=0:y=58:w=360:h=1020:color=${BG}:t=fill,` + [
        text('E D E N', 'ge', 50, GOLD, 36, 120), text('THE BUILD', 'sb', 19, DIM, 38, 190),
        text('SESSION CLOCK', 'sb', 19, DIM, 38, 300), clock(x, 54, 36, 332), text(rateLabel(speed), 'rg', 22, DIM, 38, 400),
        text(wrap(cap, 19), 'sb', 30, INK, 36, 500), text('Claude Fable 5.2', 'sb', 22, GOLD, 38, 1020),
      ].join(',');
    }
    f += `,setpts=(PTS-STARTPTS)/${speed},fps=30,scale=1920:1080:flags=lanczos,setsar=1[v]`;
    piece('y', `build ${hms(x)}–${hms(y)} ${rateLabel(speed)} | ${cap}`, (y - x) / speed, recInput(x, y, speed), f);
  }
}
/** A scene of the filmed game; `hold` keeps its last picture on screen that many seconds longer, to be read. */
function demoY(name, a, b, speed, label, hold = 0) {
  piece('y', `game ${name} ${a}–${b}s ${rateLabel(speed)}${hold ? `, last picture held ${hold} s` : ''} | ${label}`, (b - a) / speed + hold, ['-ss', String(a), '-t', String(b - a), '-i', `video/raw/L_${name}.mp4`],
    `[0:v]setpts=(PTS-STARTPTS)/${speed},fps=30,scale=1920:1080:flags=lanczos,setsar=1${hold ? `,tpad=stop_mode=clone:stop_duration=${hold}` : ''}[v]`);
}
function card(kind, w, h, secs, lines, label) {
  const f = `[0:v]` + lines.map(([s, font, size, color, y]) => text(s, font, size, color, CENTER, y, ':text_align=C')).join(',') + `,fade=t=in:st=0:d=0.3,setsar=1[v]`;
  piece(kind, `card | ${label}`, secs, ['-f', 'lavfi', '-i', `color=c=${BG}:s=${w}x${h}:r=30:d=${secs}`], f);
}

// ---------- 9:16 ----------
/** Part of the recording's picture ([x, y, w, h]) set on a tall page, the clock and caption under it. */
function recR(a, b, speed, cap, crop = [360, 60, 1558, 1018], { every = 0 } = {}) {
  const [cx, cy, cw, ch] = crop, h = Math.round((1080 * ch) / cw / 2) * 2, top = 540, under = top + h;
  let pre = '';
  let input = recInput(a, b, speed);
  if (every) { // a hyperlapse: one keyframe in `every`, the hidden moments left out
    input = ['-skip_frame', 'nokey', '-ss', String(a), '-t', String(b - a), '-i', SRC];
    pre = `select='not(mod(n,${every}))${SKIP.map(([s, e]) => `*not(between(t,${s - a},${e - a}))`).join('')}',`;
  }
  let f = `[0:v]${pre}crop=${cw}:${ch}:${cx}:${cy},scale=1080:${h}:flags=lanczos,pad=1080:1920:0:${top}:color=${BG}`;
  if (!clean) f += ',' + [
    text('E D E N', 'ge', 120, GOLD, CENTER, 190), text('one prompt  ·  three hours  ·  Claude Fable 5.2', 'sb', 34, DIM, CENTER, 360),
    clock(a, 92, CENTER, under + 70), text(wrap(cap, 30), 'sb', 50, INK, CENTER, under + 210, ':text_align=C'),
  ].join(',');
  f += (every ? `,setpts=N/(30*TB)` : `,setpts=(PTS-STARTPTS)/${speed}`) + `,fps=30,setsar=1[v]`;
  piece('r', `build ${hms(a)}–${hms(b)} ${every ? `one second in ${every}` : rateLabel(speed)} | ${cap}`, every ? (b - a) / every / 30 : (b - a) / speed, input, f);
}
function demoR(name, a, b, speed, label, over = '') {
  let f = `[0:v]setpts=(PTS-STARTPTS)/${speed},fps=30,scale=1080:1920:flags=lanczos,setsar=1`;
  if (over && !clean) f += ',' + text(wrap(over, 22), 'sb', 68, INK, CENTER, 1180, `:text_align=C:box=1:boxcolor=${BG}@0.78:boxborderw=34`);
  piece('r', `game ${name} ${a}–${b}s ${rateLabel(speed)} | ${label}`, (b - a) / speed, ['-ss', String(a), '-t', String(b - a), '-i', `video/raw/P_${name}.mp4`], f + '[v]');
}

function hms(s) { s = Math.round(s); return `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; }
const ms = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;

function finish(out) {
  const list = `${SEG}/${out}.txt`;
  fs.writeFileSync(list, pieces.map((p) => `file '${p.file.slice(SEG.length + 1)}'`).join('\n'));
  const file = `video/${out}${clean ? '_clean' : ''}.mp4`;
  const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo',
    '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '128k', '-shortest', '-movflags', '+faststart', file], { stdio: 'inherit' });
  if (r.status !== 0) process.exit(1);
  let t = 0;
  const lines = pieces.map((p) => { const l = `${ms(t).padStart(7)}  ${p.dur.toFixed(1).padStart(5)} s  ${p.label}`; t += p.dur; return l; });
  fs.writeFileSync(`video/${out}_timeline.txt`, lines.join('\n') + `\n${ms(t).padStart(7)}  end\n`);
  console.log(`\n${file}: ${ms(t)}`);
  pieces.length = 0;
}

// ======================= the YouTube cut =======================
if (which !== 'reel') {
  // What it became, before how it was made.
  demoY('03_years', 43, 47.5, 1, 'hook: a settlement in autumn');
  demoY('11_world', 39, 44, 1, 'hook: turning over the largest settlement');
  demoY('05_prophet', 49, 53, 1, 'hook: a prophet among the huts');
  card('y', 1920, 1080, 3.5, [['E D E N', 'ge', 150, GOLD, 330], ['THE GOD EXPERIMENT', 'sb', 34, DIM, 520], ['One prompt. One afternoon. Claude Fable 5.2.', 'sb', 44, INK, 650]], 'title');

  recY(4, 22, 2, '12:03 pm. One prompt, pasted in.');
  recY(30, 2265, 150, 'It plans, asks, then builds: a world, people with needs, huts.');
  recY(2285, 2330, 2, 'First look, 38 minutes in.');
  recY(2340, 2470, 4, 'Minute 39. Rivers, huts, people. Nothing scripted.', { chrome: true });
  recY(2490, 3245, 150, 'Next: families, memories, a chronicle, saved timelines.');
  recY(3245, 3295, 4, 'Two continents, two peoples.');
  recY(3412, 5240, 150, 'Knowledge that can be lost. Farming. Herds. Sickness. Belief.');
  recY(5245, 5275, 2, 'Every person carries genes you can edit.');
  recY(5446, 5470, 2, 'Second prompt: conflict between settlements, and 3D.');
  recY(5640, 5800, 5, 'Trying the god powers: drought, meteor, sickness.');
  recY(6000, 6140, 4, '1 hour 40. The same world, in 3D.');
  recY(6140, 7355, 150, 'Then conflict: theft, grudges, feuds, war.');
  recY(7357, 7377, 1, 'I asked: will civilization and science emerge?');
  recY(7438, 7462, 1.5, 'The honest answer: not on their own, not yet.');
  recY(7490, 7512, 1.5, 'So: open-ended invention. And every screen size.');
  recY(7512, 7660, 5, 'While it works, I play. Meteors. Night. Walking as a mortal.');
  recY(7660, 9560, 150, 'Invention with no list of inventions: materials, operations, whatever people find.');
  recY(9565, 9585, 1.5, 'Last prompt: make it a game people can come back to.');
  recY(9590, 10590, 150, 'Start screen, autosave, time skip, prophets, charts.');
  recY(10603, 10780, 6, 'Letting forty years pass, then reading what happened.');
  recY(10980, 11065, 4, 'The world, charted from its own records.');
  recY(11312, 11332, 2, '3 hours 8 minutes. Committed.');

  card('y', 1920, 1080, 2.8, [['THE FINISHED GAME', 'sb', 40, DIM, 420], ['filmed in the built game, nothing staged', 'sb', 44, INK, 520]], 'the finished game');
  demoY('01_start', 0, 32.6, 1.25, 'start screen, begin a new world, how to play, first look');
  demoY('02_person', 0, 31.1, 1, 'one person: life, mind, memory, family, genes');
  demoY('03_years', 0, 77.6, 2.5, 'forty years at full speed: seasons, huts, settlements');
  demoY('04_powers', 0, 52, 1.25, 'settlement list, bless land, rain, smite');
  demoY('05_prophet', 0, 55.8, 1.25, 'speak to one, name the god, give a commandment');
  demoY('06_time', 0, 21.8, 1, 'let time pass: 100 years');
  demoY('06b_summary', 20, 33.2, 1, 'the last years go by, then the summary', 9);
  demoY('07_charts', 0, 30.1, 1.25, 'charts');
  demoY('08_chronicle', 0, 15.4, 1, 'chronicle');
  demoY('09_made', 0, 28.3, 1, 'what one person made');
  demoY('10_descend', 0, 20.7, 1, 'descend into a person');
  demoY('11_world', 0, 58.4, 1.5, 'the map, then the largest settlement in 3D');
  demoY('12_leave', 0, 15.5, 1, 'leave the world: it is saved, Continue is there');
  card('y', 1920, 1080, 4, [['E D E N', 'ge', 130, GOLD, 340], ['Free, in your browser. Your worlds stay on your device.', 'sb', 40, INK, 540], ['abhishek-hash01.github.io/eden', 'sb', 40, GOLD, 640]], 'end card');
  finish('EDEN_youtube');
}

// ======================= the Reel =======================
if (which !== 'youtube') {
  demoR('04_powers', 13, 16.4, 1, 'hook: over a settlement by the water', 'An AI built this world in 3 hours');
  recR(4, 22, 4, 'One prompt.', [440, 60, 1060, 600]);
  recR(30, 11310, 1, '3 hours 8 minutes of building, at 900 times the speed', undefined, { every: 30 });
  recR(2350, 2374, 8, 'Minute 39: the first world', [0, 100, 1918, 978]);
  recR(6112, 6136, 8, '1 hour 40: the same world in 3D', [936, 170, 982, 880]);
  demoR('01_start', 0, 4.2, 1, 'start screen, begin a new world');
  demoR('01_start', 12, 18, 1.5, 'the new world');
  demoR('03_years', 4, 44, 8, 'years at full speed');
  demoR('02_person', 2, 12, 2.5, 'one person');
  demoR('04_powers', 24, 39, 3, 'rain and smite');
  demoR('05_prophet', 2, 10, 2, 'speak to one: a prophet');
  demoR('05_prophet', 26, 34, 2.5, 'a commandment');
  demoR('06_time', 6, 21, 3, 'let time pass');
  demoR('06b_summary', 30, 37, 1.75, 'the summary');
  demoR('10_descend', 4, 14, 2.5, 'descend');
  demoR('11_world', 40, 60, 4, 'the world', 'Nothing here was scripted');
  card('r', 1080, 1920, 3, [['E D E N', 'ge', 150, GOLD, 700], ['Free in your browser', 'sb', 56, INK, 920], ['abhishek-hash01.github.io/eden', 'sb', 46, GOLD, 1030], ['Link in bio', 'sb', 40, DIM, 1120]], 'end card');
  finish('EDEN_reel');
}
