// Glue between the simulation worker, the renderer and the UI. Holds no simulation logic.
import type { SimConfig } from './sim/core/config';
import type { SimEvent, Settlement } from './sim/core/state';
import type { Command, InspectData } from './sim/sim';
import type { MortalDo } from './sim/systems/mortal';
import { Renderer } from './render/renderer';
import type { FrameStats, FromWorker, ToWorker } from './worker/protocol';
import { SaveMeta, decodeState, deleteSave, encodeState, getSave, listSaves, putSave } from './save';

export type Tool = 'inspect' | 'spawn' | 'herd' | 'plague' | 'drought' | 'meteor' | 'bless' | 'rain' | 'smite' | 'heal' | 'raise' | 'lower';

export interface ToolDef { id: Tool; glyph: string; name: string; hint: string; r: number; drag: boolean; color: string }
export const TOOLS: ToolDef[] = [
  { id: 'inspect', glyph: '◎', name: 'Observe', hint: 'Click a person to inspect. Drag to move the view. In 3D, right-drag or Q/E turns it.', r: 0, drag: false, color: '#ffffff' },
  { id: 'spawn', glyph: '✦', name: 'Create life', hint: 'Places six adults with random genes.', r: 2, drag: false, color: '#ffecaa' },
  { id: 'herd', glyph: '♞', name: 'Create herd', hint: 'Places eight wild grazers. They eat the land people forage, and can be hunted.', r: 2, drag: false, color: '#e8d9b0' },
  { id: 'bless', glyph: '❀', name: 'Bless land', hint: 'Raises moisture and fertility for good. Drylands turn green.', r: 5, drag: true, color: '#96ffa0' },
  { id: 'rain', glyph: '☂', name: 'Rain', hint: 'Regrows food on the land at once.', r: 7, drag: true, color: '#82beff' },
  { id: 'heal', glyph: '✚', name: 'Heal', hint: 'Restores health, hunger and thirst of everyone in the circle.', r: 4, drag: false, color: '#ffaad2' },
  { id: 'smite', glyph: '⚡', name: 'Smite', hint: 'Lightning. Kills people, burns food, trees and huts.', r: 2, drag: false, color: '#ffffff' },
  { id: 'plague', glyph: '☣', name: 'Sickness', hint: 'Infects everyone in the circle. It then spreads by itself, from person to person, wherever people are close together.', r: 3, drag: false, color: '#b4e66e' },
  { id: 'drought', glyph: '☀', name: 'Drought', hint: 'For three years almost nothing grows on this land.', r: 9, drag: true, color: '#e6c86e' },
  { id: 'meteor', glyph: '☄', name: 'Meteor', hint: 'Kills everything in the circle and leaves a crater.', r: 6, drag: false, color: '#ffb478' },
  { id: 'raise', glyph: '▲', name: 'Raise land', hint: 'Lifts terrain. Sea becomes land, land becomes mountain.', r: 4, drag: true, color: '#dcbe8c' },
  { id: 'lower', glyph: '▼', name: 'Lower land', hint: 'Sinks terrain. Whoever cannot reach the shore drowns.', r: 4, drag: true, color: '#78a0dc' },
];

export const SPEEDS = [0, 8, 32, 128, Infinity];
export const SPEED_LABELS = ['❚❚', '1×', '4×', '16×', 'MAX'];

export interface ChronLine { t: number; year: number; text: string; kind: string; routine: boolean; x?: number; y?: number; a?: number; b?: number }

const ROUTINE = new Set(['birth', 'death', 'bond', 'hut', 'stillbirth', 'raid']);
const KNOW: Record<string, string> = { farming: 'farming', storage: 'storing food', tools: 'stone tools' };

/** Chronicle text. Every line is rendered from one real simulation event; nothing here is invented. */
export function describe(e: SimEvent): string {
  switch (e.type) {
    case 'first':
      return e.s === 'birth' ? `${e.an} is born: the first child of this world.` : e.s === 'death' ? `${e.an} is the first to die, of ${e.bn}, aged ${e.n}.`
        : e.s === 'bond' ? `${e.an} and ${e.bn} become the first couple.` : e.s === 'field' ? `${e.an} puts seed in the ground: the first sown field.` : e.s === 'hunt' ? `${e.an} brings down a wild animal: the first hunt.` : e.s === 'prayer' ? `${e.an}, in trouble, asks the unseen for help: the first prayer.`
        : e.s === 'raid' ? `${e.an}, starving, takes food from another's hut: the first theft.` : e.s === 'killing' ? `${e.an} strikes ${e.bn} dead: the first time one person has killed another.` : `${e.an} raises the first hut.`;
    case 'founded': return `The settlement of ${e.s} is founded.`;
    case 'abandoned': return `${e.s} lies abandoned. At its height ${e.n} lived there.`;
    case 'merged': return `${e.s} and ${e.bn} have grown together. They are one settlement now, called ${e.bn}.`;
    case 'grown': return `${e.s} now holds ${e.n} people.`;
    case 'milestone': return `The world now holds ${e.n} people.`;
    case 'famine': return `A year of hunger: ${e.n} starve.`;
    case 'extinct': return 'The last human is dead. The world is silent.';
    case 'record': return `${e.an} dies aged ${e.n}, older than anyone before.`;
    case 'possess': return `A god walks the earth as ${e.an}.`;
    case 'release': return `The god departs from ${e.an}.`;
    case 'divine':
      return e.s === 'spawn' ? `${e.n} people step out of nothing.` : e.s === 'herd' ? 'A herd of animals appears where there was none.' : e.s === 'gene' ? `Something reaches into ${e.an} and remakes what they will pass on.`
        : e.s === 'plague' ? `A sickness falls on ${e.n} people at once.` : e.s === 'drought' ? 'The rains fail. The land dries out.' : e.s === 'meteor' ? `A star falls from the sky${e.n ? ` and kills ${e.n}` : ''}.` : e.s === 'smite' ? `Lightning from a clear sky${e.n ? ` kills ${e.n}` : ''}.`
        : e.s === 'bless' ? 'The land is blessed and turns green.' : e.s === 'heal' ? `${e.n} are made whole by an unseen hand.` : e.s === 'rain' ? 'Rain falls out of season.'
        : e.s === 'raise' ? 'The land itself rises.' : 'The land sinks beneath the water.';
    case 'birth': return `${e.an} is born to ${e.bn}.`;
    case 'death': return `${e.an} dies of ${e.s}, aged ${e.n}.`;
    case 'bond': return `${e.an} and ${e.bn} become partners.`;
    case 'hut': return `${e.an} builds a hut.`;
    case 'stillbirth': return 'A starving mother loses her child.';
    case 'discovery': {
      const what = e.s === 'farming' ? 'that seed put in the ground grows where it is put' : e.s === 'storage' ? 'how to keep food from spoiling' : 'how to shape stone into tools';
      return e.n === 0 ? `${e.an} discovers ${what}. No one alive knew it.` : `${e.an} works out alone ${what}.`;
    }
    case 'lost': return `${e.an} dies, and the knowledge of ${KNOW[e.s ?? ''] ?? e.s} dies with them. No one alive remembers it.`;
    case 'plagueend': return `The sickness has burned itself out. ${e.s} caught it; ${e.n} died of it.`;
    case 'faith': return e.s === 'rise' ? `${e.n} people now believe that an unseen power acts in the world.` : e.s === 'half' ? 'Half the world now believes in the unseen power.' : 'No one alive believes in the unseen any more.';
    case 'herdsgone': return 'The last of the wild herds is dead.';
    case 'raid': return e.s ? `${e.an} steals ${e.n} food from a hut in ${e.s}.` : `${e.an} steals ${e.n} food from a lone hut.`;
    case 'killing': return e.s === 'war' ? `${e.an} kills ${e.bn} in the war.` : `${e.an} kills ${e.bn}.`;
    case 'war': return `Too much has passed between ${e.s} and ${e.bn}. Their people now attack each other on sight.`;
    case 'peace': return `The fighting between ${e.s} and ${e.bn} has died down. ${e.n} were killed in it.`;
    case 'warover': return e.s && e.bn ? `The war between ${e.s} and ${e.bn} is over: they are no longer two settlements. ${e.n} were killed in it.` : `A war has ended: one side is no longer a settlement. ${e.n} were killed in it.`;
    case 'common': return `Half the world now knows ${KNOW[e.s ?? ''] ?? e.s}.`;
  }
  return '';
}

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
  mortalId = -1;
  seed = 1;
  scenario = 'eden';
  chronicle: ChronLine[] = [];
  routine: ChronLine[] = [];
  ticker: ChronLine[] = [];
  saves: SaveMeta[] = [];
  notice = '';
  private exportNext = false;
  private keys = new Set<string>();
  private lastMove = 0;
  private drag: { x: number; y: number; moved: number; pan: boolean; orbit: boolean; paint: boolean; lastPaint: number } | null = null;
  /** False where the browser has no WebGL2: the flat map is then the only view. */
  has3d = false;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new Renderer(canvas);
    const gl = document.getElementById('world3d') as HTMLCanvasElement | null, over = document.getElementById('overlay3d') as HTMLCanvasElement | null;
    this.has3d = !!gl && !!over && this.renderer.attach3d(gl, over);
    this.setView3d(this.has3d);
    this.worker = new Worker(new URL('./worker/sim.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<FromWorker>) => this.onMessage(e.data);
    this.bindInput(canvas);
    this.newWorld(Math.floor(Math.random() * 99999) + 1, {}, 'eden');
    this.refreshSaves();
    let last = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      this.heldKeys(dt, now);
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
  private say(text: string) { this.notice = text; this.emit(true); setTimeout(() => { if (this.notice === text) { this.notice = ''; this.emit(true); } }, 3500); }

  // ---------- worlds ----------
  private reset() {
    this.chronicle = []; this.routine = []; this.ticker = [];
    this.mortalId = -1;
    this.select(-1);
    this.stats = null;
  }

  newWorld(seed: number, cfg: Partial<SimConfig> = {}, scenario = 'custom') {
    this.seed = seed;
    this.scenario = scenario;
    this.reset();
    this.send({ t: 'init', cfg: { ...cfg, seed } });
    this.send({ t: 'speed', tps: SPEEDS[this.speed] });
    this.emit(true);
  }

  async refreshSaves() {
    try { this.saves = await listSaves(); } catch { this.saves = []; }
    this.emit(true);
  }

  /** Save the present moment. Loading it later and playing on creates a branch of this timeline. */
  save(name: string) { this.send({ t: 'save', id: `s${Date.now()}`, name }); }
  exportFile() { this.exportNext = true; this.send({ t: 'save', id: 'export', name: 'export' }); }

  async load(id: string) {
    const rec = await getSave(id);
    if (!rec) return;
    this.reset();
    this.seed = rec.seed;
    this.send({ t: 'load', state: rec.state });
    this.send({ t: 'speed', tps: SPEEDS[this.speed] });
    this.say(`Returned to "${rec.name}".`);
  }

  async remove(id: string) { await deleteSave(id); this.refreshSaves(); }

  async importFile(file: File) {
    try {
      const state = decodeState(await file.text());
      this.reset();
      this.seed = state.cfg.seed;
      this.send({ t: 'load', state });
      this.send({ t: 'speed', tps: SPEEDS[this.speed] });
      this.say(`Loaded ${file.name}.`);
    } catch { this.say('That file is not an EDEN world.'); }
  }

  // ---------- controls ----------
  setSpeed(i: number) {
    this.speed = Math.max(0, Math.min(SPEEDS.length - 1, i));
    if (this.speed > 0) this.prevSpeed = this.speed;
    this.send({ t: 'speed', tps: SPEEDS[this.speed] });
    this.emit(true);
  }
  togglePause() { this.setSpeed(this.speed === 0 ? this.prevSpeed : 0); }

  setTool(t: Tool) {
    if (this.mortalId >= 0) return;
    this.tool = t;
    if (t === 'inspect') this.renderer.cursor = null;
    this.emit(true);
  }

  select(id: number, follow = false) {
    if (this.mortalId >= 0 && id !== this.mortalId) return; // a mortal sees through one pair of eyes
    this.selectedId = id;
    this.renderer.selectedId = id;
    this.renderer.follow = follow && id >= 0;
    if (id < 0) this.inspect = null;
    this.send({ t: 'inspect', id });
    this.emit(true);
  }

  get view3d() { return this.renderer.mode3d; }
  setView3d(on: boolean) {
    this.renderer.mode3d = on && this.has3d;
    document.body.classList.toggle('v3d', this.renderer.mode3d);
    this.renderer.resize();
    this.emit(true);
  }

  toggleFollow() { this.renderer.follow = !this.renderer.follow && this.selectedId >= 0; this.emit(true); }
  get following() { return this.renderer.follow; }

  command(cmd: Command) { this.send({ t: 'cmd', cmd }); }

  // ---------- Mortal Mode ----------
  possess() {
    const d = this.inspect;
    if (!d || !d.alive || d.age < 2) return;
    this.mortalId = d.id;
    this.tool = 'inspect';
    this.renderer.cursor = null;
    this.command({ type: 'possess', id: d.id });
    this.renderer.follow = true;
    if (this.renderer.cam.zoom < 5) this.renderer.cam.zoom = 6;
    if (this.speed !== 1) this.setSpeed(1);
    this.emit(true);
  }

  release() {
    if (this.mortalId < 0) return;
    this.command({ type: 'release' });
    this.mortalId = -1;
    this.emit(true);
  }

  /** Move the view to someone whose prayer is waiting. */
  showPrayer() {
    const at = this.stats?.prayAt ?? -1;
    const v = this.renderer.view;
    if (at < 0 || !v) return;
    this.renderer.cam.x = ((at % v.w) + 0.5) * 8;
    this.renderer.cam.y = (Math.floor(at / v.w) + 0.5) * 8;
    if (this.renderer.cam.zoom < 2.5) this.renderer.cam.zoom = 2.5;
  }

  /** Move the view to a settlement. */
  showSettlement(id: number) {
    const set = this.settlements.find((v) => v.id === id);
    if (!set) return;
    this.renderer.focusTile(set.x, set.y);
    if (this.renderer.cam.zoom < 2) this.renderer.cam.zoom = 2;
  }

  mortal(what: MortalDo, dx = 0, dy = 0) {
    if (this.mortalId >= 0) this.command({ type: 'mortal', do: what, dx, dy });
  }

  // ---------- worker messages ----------
  private onMessage(m: FromWorker) {
    if (m.t === 'world') this.renderer.setWorld(m);
    else if (m.t === 'layers') this.renderer.setLayers(m);
    else if (m.t === 'saved') this.onSaved(m);
    else {
      if (m.fresh) { this.chronicle = []; this.routine = []; this.ticker = []; }
      this.renderer.setFrame(m);
      this.stats = m.stats;
      this.seed = m.stats.seed;
      if (m.settlements) this.settlements = m.settlements;
      if (m.inspect !== undefined) this.inspect = m.inspect;
      if (this.mortalId >= 0 && m.possessed !== this.mortalId && !m.fresh && m.events.some((e) => e.type === 'death' && e.a === this.mortalId)) {
        this.mortalId = -1;
        this.say('Your mortal body has died. You return to the heavens.');
      }
      for (const e of m.events) this.logEvent(e, m.stats.pop, m.fresh || m.events.length > 60);
      this.emit();
    }
  }

  private async onSaved(m: Extract<FromWorker, { t: 'saved' }>) {
    if (this.exportNext) {
      this.exportNext = false;
      const blob = new Blob([encodeState(m.state)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `eden-seed${m.seed}-year${m.year}.eden.json`;
      a.click();
      URL.revokeObjectURL(a.href);
      return;
    }
    try {
      await putSave({ id: m.id, name: m.name, seed: m.seed, year: m.year, pop: m.pop, savedAt: Date.now(), state: m.state });
      this.say(`Saved "${m.name}".`);
    } catch { this.say('Could not save: browser storage refused.'); }
    this.refreshSaves();
  }

  private logEvent(e: SimEvent, pop: number, bulk: boolean) {
    const text = describe(e);
    if (!text) return;
    const routine = ROUTINE.has(e.type) || (e.type === 'discovery' && (e.n ?? 0) > 0); // repeat discoveries are kept with the births and deaths
    const line: ChronLine = { t: e.t, year: Math.floor(e.t / 480) + 1, text, kind: e.type === 'first' ? 'founded' : e.type, routine, x: e.x, y: e.y, a: e.a, b: e.b };
    if (routine) { this.routine.push(line); if (this.routine.length > 1500) this.routine.splice(0, 300); }
    else { this.chronicle.push(line); if (this.chronicle.length > 4000) this.chronicle.splice(0, 500); }
    if (bulk) return;
    const mine = this.selectedId >= 0 && (e.a === this.selectedId || e.b === this.selectedId);
    if (!routine || mine || pop < 100) {
      this.ticker.push(line);
      if (this.ticker.length > 7) this.ticker.shift();
    }
  }

  // ---------- input ----------
  private toolDef() { return TOOLS.find((t) => t.id === this.tool)!; }

  private applyTool(sx: number, sy: number) {
    const [x, y] = this.renderer.screenToTile(sx, sy);
    const def = this.toolDef();
    switch (this.tool) {
      case 'spawn': this.command({ type: 'spawn', x, y, n: 6 }); break;
      case 'herd': this.command({ type: 'herd', x, y, n: 8 }); break;
      case 'bless': this.command({ type: 'bless', x, y, r: def.r }); break;
      case 'rain': this.command({ type: 'rain', x, y, r: def.r }); break;
      case 'smite': this.command({ type: 'smite', x, y, r: def.r }); break;
      case 'heal': this.command({ type: 'heal', x, y, r: def.r }); break;
      case 'plague': this.command({ type: 'plague', x, y, r: def.r }); break;
      case 'drought': this.command({ type: 'drought', x, y, r: def.r }); break;
      case 'meteor': this.command({ type: 'meteor', x, y, r: def.r }); break;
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
      const orbit = e.button !== 0 && this.renderer.mode3d;
      this.drag = { x: e.offsetX, y: e.offsetY, moved: 0, pan, orbit, paint: !pan, lastPaint: performance.now() };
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
      if (d.orbit) this.renderer.view3d?.orbit(dx, dy);
      else if (d.pan) { if (d.moved > 4 && this.mortalId < 0) this.renderer.pan(dx, dy); }
      else if (d.paint && def.drag && performance.now() - d.lastPaint > 110) { d.lastPaint = performance.now(); this.applyTool(e.offsetX, e.offsetY); }
    });
    canvas.addEventListener('pointerup', (e) => {
      const d = this.drag;
      this.drag = null;
      if (!d || e.button !== 0 || this.tool !== 'inspect' || d.moved > 4 || this.mortalId >= 0) return;
      this.select(this.renderer.pickAt(e.offsetX, e.offsetY));
    });
    canvas.addEventListener('pointerleave', () => { this.renderer.cursor = null; });
    window.addEventListener('resize', () => this.renderer.resize());
    window.addEventListener('keydown', (e) => {
      const tag = (e.target as HTMLElement).tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      const k = e.key.toLowerCase();
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      this.keys.add(k);
      if (k === ' ') { e.preventDefault(); this.togglePause(); return; }
      if (k === '=' || k === '+') { this.setSpeed(this.speed + 1); return; }
      if (k === '-') { this.setSpeed(this.speed - 1); return; }
      if (k === 'v' && !e.repeat) { this.setView3d(!this.view3d); return; }
      if (this.mortalId >= 0) {
        const map: Record<string, MortalDo> = { e: 'gather', q: 'drink', r: 'rest', f: 'eat', t: 'talk', g: 'mate', b: 'build', x: 'store', c: 'sow', h: 'hunt', k: 'attack', z: 'steal' };
        if (k === 'escape') this.release();
        else if (map[k] && !e.repeat) this.mortal(map[k]);
        return;
      }
      if (k === 'escape') { if (this.tool !== 'inspect') this.setTool('inspect'); else this.select(-1); }
      else if (k === 'f') this.toggleFollow();
      else if (k >= '1' && k <= '9') this.setTool(TOOLS[Number(k) - 1].id);
      else if (k === '0' && TOOLS[9]) this.setTool(TOOLS[9].id);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => this.keys.clear());
  }

  private heldKeys(dt: number, now: number) {
    const k = this.keys;
    let dx = (k.has('d') || k.has('arrowright') ? 1 : 0) - (k.has('a') || k.has('arrowleft') ? 1 : 0);
    let dy = (k.has('s') || k.has('arrowdown') ? 1 : 0) - (k.has('w') || k.has('arrowup') ? 1 : 0);
    const v3 = this.renderer.mode3d ? this.renderer.view3d : null;
    if (v3 && this.mortalId < 0) {
      const turn = (k.has('e') ? 1 : 0) - (k.has('q') ? 1 : 0);
      if (turn) v3.orbit(turn * 260 * dt, 0);
    }
    if (!dx && !dy) return;
    if (this.mortalId >= 0) {
      if (v3) {
        // Walk relative to where the camera is facing.
        const c = Math.cos(v3.yaw), s = Math.sin(v3.yaw);
        [dx, dy] = [Math.round(dx * c + dy * s), Math.round(-dx * s + dy * c)];
      }
      // One step per simulation tick at normal speed.
      if (now - this.lastMove >= 125 && (dx || dy)) { this.lastMove = now; this.mortal('move', dx, dy); }
    } else this.renderer.pan(-dx * 900 * dt, -dy * 900 * dt);
  }
}
