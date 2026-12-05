// Drives a headless Chrome over the DevTools protocol and records what it shows, with no dependencies beyond Node 22 and ffmpeg.
// Used to film the finished game: the page is the real built game, clicked and typed into like a player would.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function launch({ width, height, scale, profile, port = 9333 }) {
  fs.mkdirSync(profile, { recursive: true });
  const chrome = spawn(CHROME, [
    '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, `--window-size=${width},${height}`,
    '--hide-scrollbars', '--mute-audio', '--no-first-run', '--no-default-browser-check', '--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', 'about:blank',
  ], { stdio: 'ignore' });
  let target;
  for (let i = 0; i < 60 && !target; i++) {
    await sleep(250);
    try { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page'); } catch { /* not up yet */ }
  }
  if (!target) throw new Error('Chrome did not start');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let next = 1;
  const waiting = new Map();
  const handlers = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && waiting.has(m.id)) { const { res, rej } = waiting.get(m.id); waiting.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result); }
    else if (m.method && handlers.has(m.method)) handlers.get(m.method)(m.params);
  };
  const send = (method, params = {}) => new Promise((res, rej) => { const id = next++; waiting.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); });

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
  // A pointer the viewer can follow: headless Chrome draws none.
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    const make = () => {
      if (document.getElementById('__cur')) return;
      const c = document.createElement('div');
      c.id = '__cur';
      c.style.cssText = 'position:fixed;left:0;top:0;width:22px;height:22px;z-index:2147483647;pointer-events:none;transform:translate(-100px,-100px);filter:drop-shadow(0 1px 2px rgba(0,0,0,.7))';
      c.innerHTML = '<svg viewBox="0 0 22 22" width="22" height="22"><path d="M3 2 L3 17 L7.2 13.4 L10 19.6 L12.6 18.4 L9.8 12.4 L15.4 12.2 Z" fill="#fff" stroke="#111" stroke-width="1.2" stroke-linejoin="round"/></svg>';
      const ring = document.createElement('div');
      ring.id = '__ring';
      ring.style.cssText = 'position:fixed;left:0;top:0;width:34px;height:34px;margin:-17px 0 0 -17px;border:2px solid rgba(255,224,138,.95);border-radius:50%;z-index:2147483646;pointer-events:none;opacity:0;transform:translate(-100px,-100px)';
      document.documentElement.append(ring, c);
      const at = (e) => { c.style.transform = 'translate(' + (e.clientX - 3) + 'px,' + (e.clientY - 2) + 'px)'; ring.dataset.x = e.clientX; ring.dataset.y = e.clientY; };
      addEventListener('pointermove', at, true);
      addEventListener('pointerdown', (e) => { at(e); ring.style.transition = 'none'; ring.style.opacity = '1'; ring.style.transform = 'translate(' + e.clientX + 'px,' + e.clientY + 'px) scale(.4)'; requestAnimationFrame(() => { ring.style.transition = 'transform .35s ease-out, opacity .45s ease-out'; ring.style.transform = 'translate(' + e.clientX + 'px,' + e.clientY + 'px) scale(1)'; ring.style.opacity = '0'; }); }, true);
    };
    if (document.documentElement) make();
    addEventListener('DOMContentLoaded', make);
  })();` });

  const ev = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`in page: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}\n${expression.slice(0, 200)}`);
    return r.result.value;
  };

  // ---- pointer and keys ----
  const mouse = { x: width / 2, y: height / 2, buttons: 0 };
  const raw = (type, extra = {}) => send('Input.dispatchMouseEvent', { type, x: mouse.x, y: mouse.y, button: 'none', buttons: mouse.buttons, ...extra });
  async function move(x, y, ms = 600) {
    const x0 = mouse.x, y0 = mouse.y, steps = Math.max(2, Math.round(ms / 16));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps, e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      mouse.x = x0 + (x - x0) * e; mouse.y = y0 + (y - y0) * e;
      await raw('mouseMoved', { button: mouse.buttons === 2 ? 'right' : mouse.buttons === 1 ? 'left' : 'none' });
      await sleep(16);
    }
  }
  async function down(button = 'left') { mouse.buttons = button === 'right' ? 2 : 1; await raw('mousePressed', { button, clickCount: 1 }); }
  async function up(button = 'left') { mouse.buttons = 0; await raw('mouseReleased', { button, clickCount: 1 }); }
  async function click(x, y, ms = 600) { await move(x, y, ms); await sleep(120); await down(); await sleep(70); await up(); await sleep(150); }
  async function drag(x0, y0, x1, y1, ms = 900, button = 'left') { await move(x0, y0, 450); await down(button); await move(x1, y1, ms); await up(button); }
  async function wheel(dy, times = 1, gap = 40) { for (let i = 0; i < times; i++) { await raw('mouseWheel', { deltaX: 0, deltaY: dy }); await sleep(gap); } }
  const VK = { Escape: 27, ' ': 32, Enter: 13 };
  async function key(k, holdMs = 60) {
    const code = k.length === 1 && /[a-z]/i.test(k) ? `Key${k.toUpperCase()}` : k === ' ' ? 'Space' : k;
    const vk = VK[k] ?? k.toUpperCase().charCodeAt(0);
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk });
    await sleep(holdMs);
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk });
  }
  async function type(text, gap = 90) { for (const ch of text) { await send('Input.insertText', { text: ch }); await sleep(gap); } }

  /** Centre of the first visible element matching the selector whose text starts with `text` (any text if empty). */
  async function find(selector, text = '') {
    return ev(`(() => { for (const el of document.querySelectorAll(${JSON.stringify(selector)})) { const r = el.getBoundingClientRect(); if (r.width > 0 && r.height > 0 && el.textContent.trim().startsWith(${JSON.stringify(text)})) return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; } return null; })()`);
  }
  async function press(selector, text = '', ms = 650) {
    const p = await find(selector, text);
    if (!p) throw new Error(`nothing to press: ${selector} "${text}"`);
    await click(p.x, p.y, ms);
    return p;
  }

  // ---- recording: screencast frames go straight into ffmpeg, stamped as they arrive ----
  let ff = null, frames = 0;
  handlers.set('Page.screencastFrame', (p) => {
    send('Page.screencastFrameAck', { sessionId: p.sessionId }).catch(() => {});
    if (ff && ff.stdin.writable) { ff.stdin.write(Buffer.from(p.data, 'base64')); frames++; }
  });
  async function startClip(file) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    frames = 0;
    ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-use_wallclock_as_timestamps', '1', '-c:v', 'mjpeg', '-i', '-',
      '-vf', `fps=30,scale=${Math.round(width * scale)}:${Math.round(height * scale)}:flags=lanczos`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-pix_fmt', 'yuv420p', file], { stdio: ['pipe', 'ignore', 'inherit'] });
    await send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: Math.round(width * scale), maxHeight: Math.round(height * scale), everyNthFrame: 1 });
  }
  async function stopClip() {
    await send('Page.stopScreencast');
    const f = ff; ff = null;
    await new Promise((res) => { f.on('close', res); f.stdin.end(); });
    return frames;
  }
  /** Record one named clip while `fn` runs. */
  async function clip(file, fn) {
    await startClip(file);
    const t0 = Date.now();
    try { await fn(); } finally { const n = await stopClip(); console.log(`${path.basename(file)}: ${((Date.now() - t0) / 1000).toFixed(1)} s, ${n} frames`); }
  }

  const close = async () => { try { await send('Browser.close'); } catch { /* gone */ } chrome.kill(); };
  return { send, ev, move, down, up, click, drag, wheel, key, type, find, press, clip, sleep, close, mouse, width, height };
}
