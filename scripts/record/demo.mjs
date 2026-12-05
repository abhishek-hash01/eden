// Films the finished game, scene by scene, into video/raw/. Needs the built game served on :4173 (`npx vite preview --port 4173`).
//   node scripts/record/demo.mjs landscape <profile dir>     1920x1080, the desktop layout
//   node scripts/record/demo.mjs portrait  <profile dir>     1080x1920, the phone layout
// Everything on screen is the real game being clicked. The only things set from outside are the seed of the new world
// (so the film can be made again) and which person the camera goes to.
import { launch } from './cdp.mjs';

const layout = process.argv[2] === 'portrait' ? 'portrait' : 'landscape';
const profile = process.argv[3];
const only = process.argv[4] ? new Set(process.argv[4].split(',')) : null;
const P = layout === 'portrait';
const b = await launch(P ? { width: 432, height: 768, scale: 2.5, profile, port: 9334 } : { width: 1280, height: 720, scale: 1.5, profile, port: 9333 });
const { ev, sleep, press, find, click, move, drag, wheel, key, type } = b;
const W = b.width, H = b.height, cx = W / 2, cy = P ? H * 0.42 : H / 2;
const out = (name) => `video/raw/${P ? 'P' : 'L'}_${name}.mp4`;

const until = async (expr, ms = 60000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await ev(expr)) return true; await sleep(300); } return false; };
/** A top-bar action: pressed directly where the bar shows it, otherwise through the menu. */
async function bar(...names) {
  for (const n of names) { const p = await find('.quick button', n); if (p) { await click(p.x, p.y); return; } }
  await press('.menu-btn');
  await sleep(450);
  for (const n of names) { const p = await find('.seed.open button', n); if (p) { await sleep(350); await click(p.x, p.y); return; } }
  throw new Error(`no menu entry: ${names}`);
}
async function tool(name) {
  await ev(`document.querySelector('.tool[aria-label="${name}"]').scrollIntoView({ inline: 'center', block: 'nearest' })`);
  await sleep(250);
  await press(`.tool[aria-label="${name}"]`);
}
const speed = (label) => press('.speeds.time button', label);
/** An adult of the biggest settlement (or anyone grown, before there are settlements). */
const pickAdult = (extra = 'true') => ev(`(() => { const r = eden.renderer, a = r.agents; const top = eden.settlements.slice().sort((p, q) => q.pop - p.pop)[0]; let any = -1;
  for (let i = 0; i < r.n; i++) { const o = i * 10; if (a[o + 3] !== 2) continue; const id = a[o]; if (!(${extra})) continue; if (any < 0) any = id; if (top && a[o + 8] === top.id) return id; } return any; })()`);
const year = () => ev('eden.stats ? eden.stats.year + 1 : 0');
const scene = async (name, fn) => {
  if (only && !only.has(name)) return;
  try { await b.clip(out(name), fn); } catch (e) { console.log(`!! ${name}: ${e.message}`); }
};
const orbit = (dx, ms = 2200) => drag(cx + (P ? 60 : 200), cy + 40, cx + (P ? 60 : 200) + dx, cy + 40, ms, 'right');

try {
  await b.send('Page.navigate', { url: 'http://localhost:4173/' });
  await sleep(2500);
  const fresh = await ev('!eden.started && eden.saves.filter((s) => s.auto).length === 0');

  if (fresh) {
    await scene('01_start', async () => {
      await move(cx, H * 0.3, 10);
      await sleep(2600);
      await ev('window.__r = Math.random; Math.random = () => 2.5 / 99999'); // the new world gets seed 3
      await press('button', 'Begin a new world', 900);
      await ev('Math.random = window.__r');
      await sleep(3200);
      if (await find('.guide .begin')) { await wheel(P ? 120 : 60, 6, 120); await sleep(1200); await press('.guide .begin', '', 700); }
      await sleep(1500);
      await orbit(P ? -90 : -220, 2600);
      await sleep(800);
    });
  } else if (!(await ev('eden.started'))) {
    await press('button', 'Continue');
    await until('eden.started && eden.stats', 15000);
    await sleep(1500);
  }

  await scene('02_person', async () => {
    const id = await pickAdult();
    const at = await ev(`(() => { const r = eden.renderer, a = r.agents; for (let i = 0; i < r.n; i++) if (a[i * 10] === ${id}) return [a[i * 10 + 1], a[i * 10 + 2]]; })()`);
    await ev(`eden.renderer.focusTile(${at[0]}, ${at[1]})`);
    await move(cx, cy, 500);
    await wheel(-100, 7, 110);
    await sleep(600);
    await ev(`eden.select(${id}, true)`);
    await sleep(2600);
    for (const t of ['Mind', 'Memory', 'Family', 'Genes']) { await press('.tabs button', t, 550); await sleep(t === 'Mind' ? 3000 : 2000); }
    await press('.tabs button', 'Life', 500);
    await sleep(800);
  });

  await scene('03_years', async () => {
    await ev('eden.select(-1)');
    await move(cx, cy, 400);
    await wheel(100, 5, 110);
    await speed('MAX');
    const t0 = Date.now();
    let dir = 1;
    while ((await year()) < 40 && Date.now() - t0 < 70000) { await orbit(dir * (P ? 70 : 160), 2600); dir = -dir; await sleep(500); }
    await speed('1×');
    await sleep(1200);
  });

  await scene('04_powers', async () => {
    await press('.stat.click');
    await sleep(1600);
    await press('.settlements .kv', '', 700);
    await sleep(1200);
    await orbit(P ? 80 : 200, 2400);
    await tool('Bless land');
    await drag(cx - (P ? 90 : 220), cy + 60, cx + (P ? 90 : 220), cy + 90, 1800);
    await sleep(1500);
    await tool('Rain');
    await click(cx, cy + 40, 600);
    await sleep(1800);
    await tool('Smite');
    await move(cx + 20, cy - 10, 800);
    await sleep(700);
    await click(cx + 20, cy - 10, 200);
    await sleep(3800);
    await tool('Observe');
    await sleep(600);
  });

  let prophet = -1;
  await scene('05_prophet', async () => {
    prophet = await pickAdult();
    await ev(`eden.select(${prophet}, true); eden.renderer.cam.zoom = Math.max(eden.renderer.cam.zoom, 7)`);
    await sleep(2200);
    const p = await find('button', 'Speak to them');
    if (p) await click(p.x, p.y, 800); else await ev(`eden.speakTo(${prophet})`);
    await sleep(3200);
    await bar('Following', 'Your following');
    await sleep(2200);
    await press('.modal input.grow', '', 700);
    await type('Fable', 130);
    await sleep(500);
    await press('.modal button', 'Take this name', 600);
    await sleep(1300);
    const m = await find('.modal');
    await move(m.x, m.y, 500);
    await wheel(120, 4, 160);
    await sleep(900);
    await press('.creeds button', 'Feed the hungry', 800);
    await sleep(2400);
    await wheel(-120, 5, 120);
    await sleep(700);
    await press('.modal .x', '', 600);
    await sleep(600);
    await speed('16×');
    await sleep(P ? 9000 : 12000);
    await speed('1×');
    await sleep(800);
  });

  // A decade of preaching before time is let pass, so the charts have a following in them.
  if (!only || only.has('06_time')) {
    await ev('eden.select(-1)');
    await speed('MAX');
    const y0 = await year();
    await until(`eden.stats.year + 1 >= ${y0 + 8}`, 60000);
    await speed('1×');
    await sleep(500);
  }

  await scene('06_time', async () => {
    await bar('Let time pass');
    await sleep(2600);
    await press('.skip-choice', '100 years', 900);
    await sleep(14000);
  });
  if (!only || only.has('06_time')) {
    console.log('letting 100 years pass...');
    await until('eden.skip && eden.skip.toYear - eden.skip.year <= 5 || !eden.skip', 900000);
  }
  await scene('06b_summary', async () => {
    await until('eden.skipSummary', 60000);
    await sleep(4500);
    const m = await find('.modal');
    if (m) { await move(m.x, m.y + 60, 600); await wheel(90, 4, 260); }
    await sleep(4500);
  });

  await scene('07_charts', async () => {
    const see = await find('.modal button', 'See the charts');
    if (see) await click(see.x, see.y, 700); else await bar('Charts');
    await until('document.querySelectorAll(".chart svg").length >= 4', 8000);
    await sleep(1800);
    const c = await ev('(() => { const r = document.querySelector(".chart svg").getBoundingClientRect(); return { l: r.left, r: r.right, y: r.top + r.height / 2 }; })()');
    await move(c.l + 50, c.y, 600);
    await move(c.r - 12, c.y, 3600);
    await sleep(600);
    await wheel(110, P ? 7 : 4, 320);
    await sleep(900);
    const c2 = await ev('(() => { const all = [...document.querySelectorAll(".chart svg")].map((s) => s.getBoundingClientRect()).filter((r) => r.top > 80 && r.bottom < innerHeight - 20); const r = all[Math.min(1, all.length - 1)]; return r ? { l: r.left, r: r.right, y: r.top + r.height / 2 } : null; })()');
    if (c2) { await move(c2.r - 12, c2.y, 500); await move(c2.l + 60, c2.y, 3200); }
    await wheel(110, P ? 9 : 5, 320);
    await sleep(2200);
    // The close button scrolls with the charts: bring it back before pressing it.
    await ev('document.querySelector(".modal").scrollTo({ top: 0, behavior: "smooth" })');
    await sleep(900);
    await press('.modal .x', '', 600);
    await sleep(500);
  });

  await scene('08_chronicle', async () => {
    await bar('Chronicle');
    await sleep(1800);
    const c = await find('.chron-body');
    await move(c.x, c.y, 600);
    await wheel(70, 14, 330);
    await sleep(1500);
    await press('.chronicle .x', '', 500);
    await sleep(400);
  });

  let maker = -1;
  await scene('09_made', async () => {
    // Someone carrying things they made: look through adults until the game reports one.
    await speed('1×');
    const ids = await ev('(() => { const r = eden.renderer, a = r.agents, out = []; for (let i = 0; i < r.n && out.length < 40; i += 3) if (a[i * 10 + 3] === 2) out.push(a[i * 10]); return out; })()');
    for (const id of ids) {
      await ev(`eden.select(${id}, true)`);
      await sleep(350);
      if (await ev(`eden.inspect && eden.inspect.id === ${id} && eden.inspect.items.length >= 3 && eden.inspect.age < 40`)) { maker = id; break; }
    }
    if (maker < 0) maker = ids[0];
    await ev(`eden.select(${maker}, true); eden.renderer.cam.zoom = 7`);
    await sleep(2000);
    await press('.tabs button', 'Craft', 700);
    await sleep(2800);
    const i = await find('.inspector');
    await move(i.x, i.y + 40, 500);
    await wheel(80, 6, 420);
    await sleep(2000);
    await wheel(-80, 8, 60);
    await press('.tabs button', 'Life', 500);
    await sleep(600);
  });

  await scene('10_descend', async () => {
    await ev(`eden.select(${maker >= 0 ? maker : await pickAdult()}, true)`);
    await sleep(900);
    await press('button', 'Descend into', 900);
    await sleep(2800);
    for (const [k, ms] of [['w', 1700], ['d', 1500], ['s', 900]]) { await key(k, ms); await sleep(250); }
    await key('e'); await sleep(900); await key('e'); await sleep(900);
    await key('a', 1300);
    await key('q'); await sleep(2600);
    await key('f'); await sleep(1500);
    await key('Escape');
    await sleep(1800);
  });

  await scene('11_world', async () => {
    await ev('eden.select(-1)');
    await speed('4×');
    await key('v');
    await move(cx, cy, 300);
    await wheel(100, 9, 140);
    await sleep(3200);
    await drag(cx + 120, cy + 60, cx - 60, cy - 30, 1800);
    await sleep(1400);
    await key('v');
    await sleep(700);
    await press('.stat.click');
    await sleep(1300);
    await press('.settlements .kv', '', 700);
    await sleep(800);
    await orbit(P ? 150 : 420, 5200);
    await sleep(600);
    await orbit(P ? -90 : -240, 3400);
    await sleep(800);
  });

  await scene('12_leave', async () => {
    await speed('1×');
    await press('.menu-btn');
    await sleep(900);
    await press('.seed.open button', 'Leave this world', 900);
    await sleep(2200);
    const c = await find('button', 'Continue');
    if (c) await move(c.x, c.y, 900);
    await sleep(3200);
  });
  console.log('world at the end: year', await ev('eden.saves[0] && eden.saves[0].year'), 'people', await ev('eden.saves[0] && eden.saves[0].pop'));
} finally {
  await b.close();
}
