// Glue between the simulation worker, the renderer and the UI. Holds no simulation logic.
import type { SimEvent, Settlement } from './sim/core/state';
import type { Command, InspectData } from './sim/sim';
import { Renderer } from './render/renderer';
import type { FrameStats, FromWorker, ToWorker } from './worker/protocol';

export type Tool = 'inspect' | 'spawn' | 'bless' | 'rain' | 'smite' | 'heal' | 'raise' | 'lower';

export interface ToolDef { id: Tool; glyph: string; name: string; hint: string; r: number; drag: boolean; color: string }
export const TOOLS: ToolDef[] = [
  { id: 'inspect', glyph: '◎', name: 'Observe', hint: 'Click a person to inspect. Drag to move the view.', r: 0, drag: false, color: '#ffffff' },
  { id: 'spawn', glyph: '✦', name: 'Create life', hint: 'Places six adults with random genes.', r: 2, drag: false, color: '#ffecaa' },
  { id: 'bless', glyph: '❀', name: 'Bless land', hint: 'Raises moisture and fertility for good. Drylands turn green.', r: 5, drag: true, color: '#96ffa0' },
  { id: 'rain', glyph: '☂', name: 'Rain', hint: 'Regrows food on the land at once.', r: 7, drag: true, color: '#82beff' },
  { id: 'heal', glyph: '✚', name: 'Heal', hint: 'Restores health, hunger and thirst of everyone in the circle.', r: 4, drag: false, color: '#ffaad2' },
  { id: 'smite', glyph: '⚡', name: 'Smite', hint: 'Lightning. Kills people, burns food, trees and huts.', r: 2, drag: false, color: '#ffffff' },
  { id: 'raise', glyph: '▲', name: 'Raise land', hint: 'Lifts terrain. Sea becomes land, land becomes mountain.', r: 4, drag: true, color: '#dcbe8c' },
  { id: 'lower', glyph: '▼', name: 'Lower land', hint: 'Sinks terrain. Whoever cannot reach the shore drowns.', r: 4, drag: true, color: '#78a0dc' },
];

export const SPEEDS = [0, 8, 32, 128, Infinity];
export const SPEED_LABELS = ['❚❚', '1×', '4×', '16×', 'MAX'];

export interface LogLine { t: number; text: string; kind: string; x?: number; y?: number; id?: number }

export class Game {
  renderer: Renderer;
  private worker: Worker;
  private listeners = new Set<() => void>();
  private lastEmit = 0;
  stats: FrameStats | null = null;
  inspect: InspectData | null = null;
  settlements: Settlement[] = [];
  tool: Tool = 'inspect';
  speed = 1;
  private prevSpeed = 1;
  selectedId = -1;
  seed = 1;
  log: LogLine[] = [];
  private keys = new Set<string>();
  private drag: { x: number; y: number; moved: number; pan: boolean; paint: boolean; lastPaint: number } | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new Renderer(canvas);
    this.worker = new Worker(new URL('./worker/sim.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<FromWorker>) => this.onMessage(e.data);
    this.bindInput(canvas);
    this.newWorld(Math.floor(Math.random() * 99999) + 1);
    let last = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      this.keyPan(dt);
      this.renderer.draw(dt);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  subscribe(fn: () => void) { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
  private emit(force = false) {
    const now = performance.now();
    if (!force && now - this.lastEmit < 120) return;
    this.lastEmit = now;
    for (const fn of this.listeners) fn();
  }
  private send(m: ToWorker) { this.worker.postMessage(m); }

  newWorld(seed: number) {
    this.seed = seed;
    this.log = [];
    this.select(-1);
    this.stats = null;
    this.send({ t: 'init', cfg: { seed } });
    this.send({ t: 'speed', tps: SPEEDS[this.speed] });
    this.emit(true);
  }

  setSpeed(i: number) {
    this.speed = Math.max(0, Math.min(SPEEDS.length - 1, i));
    if (this.speed > 0) this.prevSpeed = this.speed;
    this.send({ t: 'speed', tps: SPEEDS[this.speed] });
    this.emit(true);
  }
  togglePause() { this.setSpeed(this.speed === 0 ? this.prevSpeed : 0); }

  setTool(t: Tool) {
    this.tool = t;
    if (t === 'inspect') this.renderer.cursor = null;
    this.emit(true);
  }

  select(id: number, follow = false) {
    this.selectedId = id;
    this.renderer.selectedId = id;
    this.renderer.follow = follow && id >= 0;
    if (id < 0) this.inspect = null;
    this.send({ t: 'inspect', id });
    this.emit(true);
  }

  toggleFollow() { this.renderer.follow = !this.renderer.follow && this.selectedId >= 0; this.emit(true); }
  get following() { return this.renderer.follow; }

  command(cmd: Command) { this.send({ t: 'cmd', cmd }); }

  private onMessage(m: FromWorker) {
    if (m.t === 'world') this.renderer.setWorld(m);
    else if (m.t === 'layers') this.renderer.setLayers(m);
    else {
      this.renderer.setFrame(m);
      this.stats = m.stats;
      if (m.settlements) this.settlements = m.settlements;
      if (m.inspect !== undefined) {
        this.inspect = m.inspect;
        if (m.inspect === null && this.selectedId >= 0) this.select(-1); // they died
      }
      for (const e of m.events) this.logEvent(e, m.stats.pop);
      this.emit();
    }
  }

  private logEvent(e: SimEvent, pop: number) {
    let text = '';
    const mine = e.a === this.selectedId || e.b === this.selectedId;
    switch (e.type) {
      case 'founded': text = `The settlement of ${e.s} is founded.`; break;
      case 'abandoned': text = `${e.s} lies abandoned. At its height ${e.n} lived there.`; break;
      case 'divine':
        text = e.s === 'spawn' ? `${e.n} people step out of nothing.` : e.s === 'smite' ? `Lightning from a clear sky${e.n ? ` kills ${e.n}` : ''}.`
          : e.s === 'bless' ? 'The land is blessed.' : e.s === 'heal' ? `${e.n} are made whole.` : e.s === 'rain' ? 'Rain falls out of season.' : '';
        break;
      case 'birth': if (pop < 120 || mine) text = `${e.an} is born to ${e.bn}.`; break;
      case 'death': if (pop < 120 || mine || e.s === 'divine wrath') text = `${e.an} dies of ${e.s}, aged ${e.n}.`; break;
      case 'bond': if (pop < 120 || mine) text = `${e.an} and ${e.bn} become partners.`; break;
      case 'hut': if (pop < 80 || mine) text = `${e.an} builds a hut.`; break;
    }
    if (!text) return;
    this.log.push({ t: e.t, text, kind: e.type, x: e.x, y: e.y, id: e.a });
    if (this.log.length > 60) this.log.splice(0, this.log.length - 60);
  }

  // ---------- input ----------
  private toolDef() { return TOOLS.find((t) => t.id === this.tool)!; }

  private applyTool(sx: number, sy: number) {
    const [x, y] = this.renderer.screenToTile(sx, sy);
    const def = this.toolDef();
    switch (this.tool) {
      case 'spawn': this.command({ type: 'spawn', x, y, n: 6 }); break;
      case 'bless': this.command({ type: 'bless', x, y, r: def.r }); break;
      case 'rain': this.command({ type: 'rain', x, y, r: def.r }); break;
      case 'smite': this.command({ type: 'smite', x, y, r: def.r }); break;
      case 'heal': this.command({ type: 'heal', x, y, r: def.r }); break;
      case 'raise': this.command({ type: 'terrain', x, y, r: def.r, delta: 0.035 }); break;
      case 'lower': this.command({ type: 'terrain', x, y, r: def.r, delta: -0.035 }); break;
      default: return;
    }
    this.renderer.addEffect(x, y, def.r, this.tool);
  }

  private bindInput(canvas: HTMLCanvasElement) {
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.renderer.zoomAt(e.offsetX, e.offsetY, e.deltaY < 0 ? 1.18 : 1 / 1.18);
    }, { passive: false });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture(e.pointerId);
      const pan = e.button !== 0 || this.tool === 'inspect';
      this.drag = { x: e.offsetX, y: e.offsetY, moved: 0, pan, paint: !pan, lastPaint: performance.now() };
      if (!pan) this.applyTool(e.offsetX, e.offsetY);
    });
    canvas.addEventListener('pointermove', (e) => {
      const def = this.toolDef();
      if (this.tool !== 'inspect') {
        const [x, y] = this.renderer.screenToTile(e.offsetX, e.offsetY);
        this.renderer.cursor = { x, y, r: def.r, color: def.color };
      }
      const d = this.drag;
      if (!d) return;
      const dx = e.offsetX - d.x, dy = e.offsetY - d.y;
      d.moved += Math.abs(dx) + Math.abs(dy);
      d.x = e.offsetX; d.y = e.offsetY;
      if (d.pan) { if (d.moved > 4) this.renderer.pan(dx, dy); }
      else if (d.paint && def.drag && performance.now() - d.lastPaint > 110) { d.lastPaint = performance.now(); this.applyTool(e.offsetX, e.offsetY); }
    });
    const up = (e: PointerEvent) => {
      const d = this.drag;
      this.drag = null;
      if (!d || e.button !== 0 || this.tool !== 'inspect' || d.moved > 4) return;
      const dpr = window.devicePixelRatio || 1;
      const z = this.renderer.cam.zoom;
      const wx = (e.offsetX * dpr - canvas.width / 2) / z + this.renderer.cam.x;
      const wy = (e.offsetY * dpr - canvas.height / 2) / z + this.renderer.cam.y;
      this.select(this.renderer.pickAgent(wx / 8 - 0.5, wy / 8 - 0.2, Math.max(1.2, 14 / z)));
    };
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointerleave', () => { this.renderer.cursor = null; });
    window.addEventListener('resize', () => this.renderer.resize());
    window.addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement).tagName === 'INPUT') return;
      const k = e.key.toLowerCase();
      this.keys.add(k);
      if (k === ' ') { e.preventDefault(); this.togglePause(); }
      else if (k === 'escape') { if (this.tool !== 'inspect') this.setTool('inspect'); else this.select(-1); }
      else if (k === '=' || k === '+') this.setSpeed(this.speed + 1);
      else if (k === '-') this.setSpeed(this.speed - 1);
      else if (k === 'f') this.toggleFollow();
      else if (k >= '1' && k <= '8') this.setTool(TOOLS[Number(k) - 1].id);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => this.keys.clear());
  }

  private keyPan(dt: number) {
    const k = this.keys;
    const dx = (k.has('d') || k.has('arrowright') ? 1 : 0) - (k.has('a') || k.has('arrowleft') ? 1 : 0);
    const dy = (k.has('s') || k.has('arrowdown') ? 1 : 0) - (k.has('w') || k.has('arrowup') ? 1 : 0);
    if (dx || dy) this.renderer.pan(-dx * 900 * dt, -dy * 900 * dt);
  }
}
