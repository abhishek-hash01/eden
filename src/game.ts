// Glue between the simulation worker, the renderer and the UI. Holds no simulation logic.
import type { SimConfig } from './sim/core/config';
import type { SimEvent, YearStats } from './sim/core/state';
import { validEraYears, type EraReport } from './sim/systems/era';
import type { Command, InspectData } from './sim/sim';
import type { MortalDo } from './sim/systems/mortal';
import { Renderer } from './render/renderer';
import type { FrameMsg, FrameStats, FromWorker, SkipMsg, SkipSummary, ToWorker } from './worker/protocol';
import { U_NAMES } from './sim/systems/craft';
import { SaveMeta, deleteSave, listSaves } from './save';

export type Tool = 'inspect' | 'speak' | 'spawn' | 'herd' | 'plague' | 'drought' | 'meteor' | 'bless' | 'rain' | 'smite' | 'heal' | 'raise' | 'lower';

export interface ToolDef { id: Tool; glyph: string; name: string; hint: string; r: number; drag: boolean; color: string }
export const TOOLS: ToolDef[] = [
  { id: 'inspect', glyph: '◎', name: 'Observe', hint: 'Click a person to inspect. Drag to move the view. In 3D, right-drag or Q/E turns it.', r: 0, drag: false, color: '#ffffff' },
  { id: 'spawn', glyph: '✦', name: 'Create life', hint: 'Places six adults with random genes.', r: 2, drag: false, color: '#ffecaa' },
  { id: 'herd', glyph: '♞', name: 'Create herd', hint: 'Places eight wild grazers. They eat the land people forage, and can be hunted.', r: 2, drag: false, color: '#e8d9b0' },
  { id: 'speak', glyph: '☉', name: 'Speak to one', hint: 'Speak to one person. They become your prophet: sure of you for life, and driven to tell others. Only a few can hear you at a time.', r: 0, drag: false, color: '#ffe08a' },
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
/** The most years that can be let pass in one go. More is allowed by going again. */
export const MAX_SKIP_YEARS = 1000;
/** How many worlds are kept by themselves, most recently played first. */
const KEEP_WORLDS = 5;

export interface Settings { view3d: boolean; speed: number; guideSeen: boolean; /** Years per second this machine managed the last time time was let pass. 0 until measured. */ rate: number }
function loadSettings(): Settings {
  const def: Settings = { view3d: true, speed: 1, guideSeen: false, rate: 0 };
  try { return { ...def, ...JSON.parse(localStorage.getItem('eden.settings') ?? '{}') }; } catch { return def; }
}
export const SPEED_LABELS = ['❚❚', '1×', '4×', '16×', 'MAX'];

export interface ChronLine { t: number; year: number; text: string; kind: string; routine: boolean; x?: number; y?: number; a?: number; b?: number }

const ROUTINE = new Set(['birth', 'death', 'bond', 'hut', 'stillbirth', 'raid', 'house', 'freed']);
const NTH = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];
export const nth = (n: number) => NTH[n] ?? `${n}th`;
const KNOW: Record<string, string> = { farming: 'farming' };
/** "a blade of stone", "an axe of stone and wood". Names of made things come from the simulation; only the article is added here. */
export const aThing = (name: string) => (name.startsWith('a ') ? name : `${/^[aeiou]/.test(name) ? 'an' : 'a'} ${name}`);

/** Chronicle text. Every line is rendered from one real simulation event; nothing here is invented. */
export function describe(e: SimEvent, god = ''): string {
  switch (e.type) {
    case 'prophet': return god ? `${e.an} hears a voice and knows it for ${god}. They will not doubt again.` : `${e.an} hears a voice that belongs to no one. They will not doubt again.`;
    case 'prophetdead': return `${e.an}, who heard ${god || 'the voice'}, dies of ${e.s}. ${e.n} believers are left in the world.`;
    case 'decree': return e.s ? `A commandment is given: "${e.s}". ${e.n === 1 ? 'One prophet hears' : `${e.n} prophets hear`} it. It is theirs to carry.` : 'The commandment is withdrawn. The prophets are asked for nothing more.';
    case 'first':
      return e.s === 'birth' ? `${e.an} is born: the first child of this world.` : e.s === 'death' ? `${e.an} is the first to die, of ${e.bn}, aged ${e.n}.`
        : e.s === 'bond' ? `${e.an} and ${e.bn} become the first couple.` : e.s === 'field' ? `${e.an} puts seed in the ground: the first sown field.` : e.s === 'hunt' ? `${e.an} brings down a wild animal: the first hunt.` : e.s === 'prayer' ? `${e.an}, in trouble, asks the unseen for help: the first prayer.`
        : e.s === 'raid' ? `${e.an}, starving, takes food from another's hut: the first theft.` : e.s === 'killing' ? `${e.an} strikes ${e.bn} dead: the first time one person has killed another.`
        : e.s === 'hall' ? `${e.bn} raises a hall${e.an ? ` at ${e.an}'s word` : ''}: the first building in this world that is no one's home.` : e.s === 'house' ? `${e.an} builds a hut into something larger: the first house.`
        : e.s === 'wall' ? `${e.bn} closes a palisade of ${e.n} stakes around itself: the first walled settlement.` : e.s === 'realm' ? `${e.an} of ${e.bn} is the first to rule a settlement other than their own.`
        : e.s === 'captive' ? `${e.an} takes ${e.bn} alive instead of killing them: the first captive.` : `${e.an} raises the first hut.`;
    case 'leader': return e.bn ? `${e.bn} left no grown child in ${e.s}. Its people now look to ${e.an}.` : `The people of ${e.s} have come to look to one of their own. ${e.an} leads them: ${e.n} of them think well of ${e.an}, more than of anyone else.`;
    case 'succession': return `${e.bn} of ${e.s} is gone, and ${e.an}, their eldest child there, leads in their place: the ${nth(e.n ?? 2)} of that family to lead.`;
    case 'leaderless': return `${e.bn} is gone and ${e.s} has no leader.`;
    case 'hall': return `The people of ${e.s} have raised a hall${e.an ? ` at ${e.an}'s word` : ''}. What households can spare is kept there for those with nothing at home.`;
    case 'house': return `${e.an} builds their hut into a house.`;
    case 'wallbegun': return `${e.an} of ${e.s} has a palisade marked out around the settlement: ${e.n} stakes to cut, carry and set.`;
    case 'walled': return `The palisade of ${e.s} is closed: ${e.n} stakes. Its gates are shut to anyone it is at war with.`;
    case 'submit': return `${e.s} has lost too many to ${e.bn} and gives in. It answers to ${e.an} now and owes food every year.`;
    case 'realm': return `${e.an} of ${e.s} now rules ${e.n} settlements.`;
    case 'revolt': return `${e.s} has outgrown ${e.bn} and resents what it carries there. It pays no more, and the two are at war.`;
    case 'free': return e.n === 1 ? `${e.bn} has no leader, and ${e.s} answers to no one any more.` : `${e.bn || 'Its lord'} is no more, and ${e.s} answers to no one.`;
    case 'captive': return `${e.an} takes ${e.bn}${e.s ? ` of ${e.s}` : ''} alive in the war, to work for their household.`;
    case 'freed':
      return e.s === 'escaped' ? `${e.an} gets away from ${e.bn}'s household and is free.` : e.s === 'served' ? `${e.an} has served their years in ${e.bn}'s household and is let go.`
        : e.s === 'creed' ? `${e.bn}, told to hold no one captive, lets ${e.an} go.` : e.s === 'peace' ? `${e.an} is set free: their people won the war.` : `No one is left of the household that held ${e.an}. They walk free.`;
    case 'founded': return `The settlement of ${e.s} is founded.`;
    case 'abandoned': return `${e.s} lies abandoned. At its height ${e.n} lived there.`;
    case 'merged': return `${e.s} and ${e.bn} have grown together. They are one settlement now, called ${e.bn}.`;
    case 'grown': return `${e.s} now holds ${e.n} people.`;
    case 'milestone': return `The world now holds ${e.n} people.`;
    case 'famine': return `A year of hunger: ${e.n} starve.`;
    case 'extinct': return 'The last human is dead. The world is silent.';
    case 'era': return `An Era Jump advances the world by ${(e.n ?? 0).toLocaleString('en-US')} years.`;
    case 'science': return `${e.s}. ${e.bn}`;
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
    case 'invention': {
      const s = e.s ?? '';
      const best = e.n ? ` Nothing made in this world has been better for ${U_NAMES[e.n - 1]}.` : '';
      if (s.includes(' used for ')) return `${e.an} picks up ${s.replace(' used for ', ' and uses it for ')}. No one had thought to.${best}`;
      return `${e.an} makes something no one has made before: ${aThing(s)}. The making: ${e.bn}.${best}`;
    }
    case 'reinvention': return `${e.an} works out again how to make ${aThing(e.s ?? '')}. No one alive remembered how.`;
    case 'lostcraft': return `${e.an} dies, and no one alive knows how to make ${aThing(e.s ?? '')} any more. ${e.n} were made.`;
    case 'discovery': {
      const what = 'that seed put in the ground grows where it is put';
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
  settlements: NonNullable<FrameMsg['settlements']> = [];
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
  private keys = new Set<string>();
  private lastMove = 0;
  private drag: { x: number; y: number; moved: number; pan: boolean; orbit: boolean; paint: boolean; lastPaint: number; touch: boolean } | null = null;
  /** Fingers on the map, and the two-finger gesture under way (distance, angle, midpoint). */
  private touches = new Map<number, { x: number; y: number }>();
  private pinch: { d: number; a: number; mx: number; my: number } | null = null;
  /** Direction held on the on-screen pad (touch screens have no WASD). */
  private pad = { dx: 0, dy: 0 };
  /** Turn the 3D view while an on-screen button is held: -1, 0 or 1. */
  private turning = 0;
  /** False where the browser has no WebGL2: the flat map is then the only view. */
  has3d = false;
  /** True once there is a world on screen. Until then the start screen is shown. */
  started = false;
  /** Names the world being played, so that its automatic save always overwrites itself and nothing else. */
  private worldId = '';
  private tick = -1;
  private savedTick = -1;
  /** When this world was last written to storage by itself. */
  lastSaved = 0;
  /** Whether the browser has promised not to clear this site's storage by itself. Null until asked. */
  persisted: boolean | null = null;
  settings = loadSettings();
  /** Time being let pass, and what came of it. */
  skip: SkipMsg | null = null;
  skipSummary: SkipSummary | null = null;
  eraReport: EraReport | null = null;
  eraPending = false;
  eraError = '';
  /** One record per year the world has lived, asked for when the charts are opened. */
  history: YearStats[] | null = null;
  private pendingCam: SaveMeta['cam'] | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new Renderer(canvas);
    const gl = document.getElementById('world3d') as HTMLCanvasElement | null, over = document.getElementById('overlay3d') as HTMLCanvasElement | null;
    this.has3d = !!gl && !!over && this.renderer.attach3d(gl, over);
    this.setView3d(this.has3d && this.settings.view3d);
    this.speed = this.prevSpeed = Math.max(1, Math.min(SPEEDS.length - 2, this.settings.speed));
    this.worker = new Worker(new URL('./worker/sim.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<FromWorker>) => this.onMessage(e.data);
    this.bindInput(canvas);
    this.refreshSaves();
    // The world is written to this browser's storage by itself: every minute it has moved on, and whenever the page is put away.
    setInterval(() => this.autosave(), 60000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') this.autosave(); });
    window.addEventListener('pagehide', () => this.autosave());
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

  private begin(worldId: string) {
    this.worldId = worldId;
    this.started = true;
    this.tick = this.savedTick = -1;
    this.lastSaved = 0;
    this.skip = null; this.skipSummary = null; this.history = null;
    this.eraReport = null; this.eraPending = false; this.eraError = '';
    if (this.persisted === null && navigator.storage?.persist) navigator.storage.persist().then((ok) => { this.persisted = ok; this.emit(true); }, () => { this.persisted = false; });
  }

  newWorld(seed: number, cfg: Partial<SimConfig> = {}, scenario = 'custom') {
    this.autosave(); // the world being left is kept
    this.seed = seed;
    this.scenario = scenario;
    this.reset();
    this.begin(`w${Date.now().toString(36)}`);
    this.pendingCam = null;
    if (this.speed === 0) this.speed = this.prevSpeed;
    this.send({ t: 'init', cfg: { ...cfg, seed } });
    this.send({ t: 'speed', tps: SPEEDS[this.speed] });
    this.emit(true);
  }

  /** Write the world being played to this browser's storage, over its own earlier copy. */
  autosave() {
    if (!this.started || this.skip || this.eraPending || this.tick < 0 || this.tick === this.savedTick) return;
    this.savedTick = this.tick;
    const r = this.renderer, v3 = r.view3d;
    this.send({ t: 'save', id: `auto-${this.worldId}`, name: `Seed ${this.seed}`, auto: true, scenario: this.scenario, cam: { x: r.cam.x, y: r.cam.y, zoom: r.cam.zoom, yaw: v3 ? v3.yaw : 0, pitch: v3 ? v3.pitch : 0.62 } });
  }

  /** Back to the start screen. The world is saved first and stops where it is. */
  leave() {
    if (!this.started) return;
    this.release();
    this.autosave();
    this.send({ t: 'speed', tps: 0 });
    this.started = false;
    this.tool = 'inspect';
    this.renderer.cursor = null;
    this.select(-1);
    this.refreshSaves();
  }

  saveSettings() {
    this.settings.view3d = this.renderer.mode3d || !this.has3d;
    if (this.speed > 0 && this.speed < SPEEDS.length - 1) this.settings.speed = this.speed;
    try { localStorage.setItem('eden.settings', JSON.stringify(this.settings)); } catch { /* private window: nothing is remembered */ }
  }
  guideSeen() { this.settings.guideSeen = true; this.saveSettings(); this.emit(true); }

  async refreshSaves() {
    try { this.saves = await listSaves(); } catch { this.saves = []; }
    this.emit(true);
  }

  /** Save the present moment. Loading it later and playing on creates a branch of this timeline. */
  save(name: string) { if (this.started) this.send({ t: 'save', id: `s${Date.now()}`, name, auto: false, scenario: this.scenario }); }
  exportFile() { if (this.started) this.send({ t: 'export' }); }

  /** Open a saved world. An automatic save carries on as the same world; a saved moment starts a new branch of it. */
  load(id: string) {
    this.autosave();
    this.send({ t: 'load', id });
  }

  async remove(id: string) { try { await deleteSave(id); } catch { /* already gone */ } this.refreshSaves(); }

  async importFile(file: File) {
    this.autosave();
    this.send({ t: 'import', text: await file.text(), name: file.name });
  }

  private onLoaded(m: Extract<FromWorker, { t: 'loaded' }>) {
    if (!m.ok) { this.say(m.file ? 'That file is not an EDEN world.' : 'That world could not be read from storage.'); this.refreshSaves(); return; }
    const meta = m.meta;
    this.reset();
    this.begin(meta?.auto ? meta.id.replace(/^auto-/, '') : `w${Date.now().toString(36)}`);
    this.scenario = meta?.scenario ?? 'custom';
    this.pendingCam = meta?.cam ?? null;
    this.command({ type: 'release' }); // no one stays possessed across a save
    if (this.speed === 0) this.speed = this.prevSpeed;
    this.send({ t: 'speed', tps: SPEEDS[this.speed] });
    this.say(m.file ? `Loaded ${m.name}.` : meta?.auto ? 'Welcome back. The world is as you left it.' : `Returned to "${m.name}".`);
  }

  // ---------- time ----------
  /** Let years go by as fast as this machine can work them out. Every tick is still simulated; nothing is estimated. */
  letTimePass(years: number) {
    if (!this.started || this.skip || this.eraPending || this.mortalId >= 0 || !this.stats || this.stats.pop === 0) return;
    years = Math.max(1, Math.min(MAX_SKIP_YEARS, Math.round(years)));
    this.skipSummary = null;
    this.tool = 'inspect';
    this.renderer.cursor = null;
    this.skip = { t: 'skip', done: false, fromYear: this.stats.year + 1, year: this.stats.year + 1, toYear: this.stats.year + 1 + years, pop: this.stats.pop, yearsPerSec: 0 };
    this.send({ t: 'skip', years });
    this.emit(true);
  }
  stopSkip() { this.send({ t: 'stopskip' }); }
  closeSummary() { this.skipSummary = null; this.emit(true); }

  jumpEra(years: number): boolean {
    if (!this.started || this.skip || this.eraPending || this.mortalId >= 0 || !this.stats?.pop || !validEraYears(years)) return false;
    this.eraPending = true;
    this.eraError = '';
    this.tool = 'inspect';
    this.renderer.cursor = null;
    this.send({ t: 'era', years });
    this.emit(true);
    return true;
  }

  private onSkip(m: SkipMsg) {
    if (!m.done) { this.skip = m; this.emit(); return; }
    this.skip = null;
    this.skipSummary = m.summary ?? null;
    this.history = null;
    this.speed = 0; // the world waits for the player to look at what happened
    if (m.yearsPerSec > 0) { this.settings.rate = m.yearsPerSec; this.saveSettings(); }
    this.emit(true);
    setTimeout(() => this.autosave(), 1500);
  }

  askHistory() { if (this.started) this.send({ t: 'history' }); }

  // ---------- the god's following ----------
  /** Speak to one person. If they are old enough to understand, and not too many already listen, they become a prophet. */
  speakTo(id: number) {
    const f = this.stats?.faith;
    if (id < 0 || !f) return;
    this.select(id);
    if (f.prophets.some((p) => p.id === id)) return;
    if (f.prophets.length >= f.max) { this.say(`${f.max} already hear you. You can speak to another only when one of them has died.`); return; }
    this.command({ type: 'prophet', id });
    setTimeout(() => { const d = this.inspect; if (d && d.id === id && d.alive && !d.prophet) this.say(`${d.name} is too young to understand you.`); }, 900);
  }
  setDecree(creed: number) { this.command({ type: 'decree', creed }); }
  nameGod(name: string) { this.command({ type: 'godname', name }); }
  showPerson(id: number) { this.select(id, true); }

  // ---------- controls ----------
  setSpeed(i: number) {
    this.speed = Math.max(0, Math.min(SPEEDS.length - 1, i));
    if (this.speed > 0) this.prevSpeed = this.speed;
    this.send({ t: 'speed', tps: SPEEDS[this.speed] });
    this.saveSettings();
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
    if (this.worker) this.saveSettings();
    this.emit(true);
  }

  holdPad(dx: number, dy: number) { this.pad.dx = dx; this.pad.dy = dy; }
  holdTurn(dir: number) { this.turning = dir; }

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
    else if (m.t === 'loaded') this.onLoaded(m);
    else if (m.t === 'skip') this.onSkip(m);
    else if (m.t === 'era') {
      if (!this.eraPending) return;
      this.eraPending = false;
      if (m.report) {
        this.eraReport = m.report;
        this.speed = 0;
        this.history = null;
        this.autosave();
      } else {
        this.eraError = 'An Era Jump needs a living world and no other time advance in progress.';
      }
      this.emit(true);
    }
    else if (m.t === 'history') { this.history = m.rows; this.emit(true); }
    else if (m.t === 'export') {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(m.blob);
      a.download = `eden-seed${m.seed}-year${m.year}.eden.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } else {
      if (!this.started) return; // a frame from a world already left
      if (m.fresh) { this.chronicle = []; this.routine = []; this.ticker = []; }
      this.renderer.setFrame(m);
      if (this.pendingCam && this.renderer.view) {
        const c = this.pendingCam, v3 = this.renderer.view3d;
        this.pendingCam = null;
        this.renderer.cam.x = c.x; this.renderer.cam.y = c.y; this.renderer.cam.zoom = c.zoom;
        if (v3) { v3.yaw = c.yaw; v3.pitch = c.pitch; }
      }
      this.tick = m.tick;
      this.stats = m.stats;
      if (m.era !== undefined) this.eraReport = m.era;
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
    if (!m.ok) { this.say('Could not save: this browser refused the storage.'); this.savedTick = -1; return; }
    if (!m.auto) this.say(`Saved "${m.meta.name}".`);
    else if (m.meta.id === `auto-${this.worldId}`) this.lastSaved = m.meta.savedAt;
    await this.refreshSaves();
    // Keep the worlds most recently played; older automatic copies make room. Saved moments are never removed.
    const old = this.saves.filter((s) => s.auto).slice(KEEP_WORLDS);
    if (old.length) { for (const s of old) { try { await deleteSave(s.id); } catch { /* already gone */ } } this.refreshSaves(); }
  }

  private logEvent(e: FrameMsg['events'][number], pop: number, bulk: boolean) {
    const text = describe(e, this.stats?.faith.name ?? '');
    if (!text) return;
    // Repeat discoveries, and things made that set no record, are kept with the births and deaths.
    const routine = ROUTINE.has(e.type) || (e.type === 'discovery' && (e.n ?? 0) > 0) || (e.type === 'invention' && !e.n) || e.type === 'reinvention';
    const line: ChronLine = { t: e.t, year: e.year, text, kind: e.type === 'first' ? 'founded' : e.type, routine, x: e.x, y: e.y, a: e.a, b: e.b };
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
      case 'speak': { const id = this.renderer.pickAt(sx, sy); if (id < 0) this.say('No one is there to hear you.'); else this.speakTo(id); return; }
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
    const twoFingers = () => {
      const [p, q] = [...this.touches.values()];
      return { d: Math.hypot(q.x - p.x, q.y - p.y), a: Math.atan2(q.y - p.y, q.x - p.x), mx: (p.x + q.x) / 2, my: (p.y + q.y) / 2 };
    };
    canvas.addEventListener('pointerdown', (e) => {
      if (!this.started || this.skip || this.eraPending) return;
      const touch = e.pointerType === 'touch';
      if (touch) {
        this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (this.touches.size >= 2) { // a second finger: this is a pinch, not a tap or a drag
          this.drag = null;
          this.renderer.cursor = null;
          this.pinch = this.touches.size === 2 ? twoFingers() : this.pinch;
          return;
        }
      }
      try { canvas.setPointerCapture(e.pointerId); } catch { /* the pointer is already gone */ }
      // A finger always moves the view when dragged and acts when tapped, so a power is never used by accident while zooming.
      const pan = touch || e.button !== 0 || this.tool === 'inspect';
      const orbit = !touch && e.button !== 0 && this.renderer.mode3d;
      this.drag = { x: e.clientX, y: e.clientY, moved: 0, pan, orbit, paint: !pan, lastPaint: performance.now(), touch };
      if (!pan) this.applyTool(e.clientX, e.clientY);
    });
    canvas.addEventListener('pointermove', (e) => {
      const def = this.toolDef();
      const touch = e.pointerType === 'touch';
      if (touch) {
        const t = this.touches.get(e.pointerId);
        if (t) { t.x = e.clientX; t.y = e.clientY; }
        if (this.pinch && this.touches.size === 2) {
          const now = twoFingers(), was = this.pinch;
          this.pinch = now;
          if (was.d > 10 && now.d > 10) this.renderer.zoomAt(now.mx, now.my, now.d / was.d);
          if (this.mortalId < 0) this.renderer.pan(now.mx - was.mx, now.my - was.my);
          if (this.renderer.mode3d && this.renderer.view3d) {
            let da = now.a - was.a;
            if (da > Math.PI) da -= 2 * Math.PI; else if (da < -Math.PI) da += 2 * Math.PI;
            this.renderer.view3d.yaw += da; // the ground turns with the fingers
          }
          return;
        }
      } else if (this.tool !== 'inspect') {
        const [x, y] = this.renderer.screenToTile(e.clientX, e.clientY);
        this.renderer.cursor = { x, y, r: def.r, color: def.color };
      }
      const d = this.drag;
      if (!d) return;
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      d.moved += Math.abs(dx) + Math.abs(dy);
      d.x = e.clientX; d.y = e.clientY;
      if (d.orbit) this.renderer.view3d?.orbit(dx, dy);
      else if (d.pan) { if (d.moved > (d.touch ? 10 : 4) && this.mortalId < 0) this.renderer.pan(dx, dy); }
      else if (d.paint && def.drag && performance.now() - d.lastPaint > 110) { d.lastPaint = performance.now(); this.applyTool(e.clientX, e.clientY); }
    });
    const lift = (e: PointerEvent, cancelled: boolean) => {
      const touch = e.pointerType === 'touch';
      if (touch) {
        this.touches.delete(e.pointerId);
        if (this.pinch) { if (this.touches.size === 0) this.pinch = null; this.drag = null; return; } // the end of a pinch is not a tap
      }
      const d = this.drag;
      this.drag = null;
      if (!d || cancelled || d.moved > (d.touch ? 10 : 4)) return;
      if (d.touch && this.tool !== 'inspect') { if (this.mortalId < 0) this.applyTool(e.clientX, e.clientY); return; }
      if (e.button !== 0 || this.tool !== 'inspect' || this.mortalId >= 0) return;
      this.select(this.renderer.pickAt(e.clientX, e.clientY));
    };
    canvas.addEventListener('pointerup', (e) => lift(e, false));
    canvas.addEventListener('pointercancel', (e) => lift(e, true));
    canvas.addEventListener('pointerleave', () => { this.renderer.cursor = null; });
    window.addEventListener('resize', () => this.renderer.resize());
    window.addEventListener('orientationchange', () => setTimeout(() => this.renderer.resize(), 250));
    window.visualViewport?.addEventListener('resize', () => this.renderer.resize());
    window.addEventListener('keydown', (e) => {
      const tag = (e.target as HTMLElement).tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      const k = e.key.toLowerCase();
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (!this.started || this.skip || this.eraPending) return; // no world to act on, or time is passing
      this.keys.add(k);
      if (k === ' ') { e.preventDefault(); this.togglePause(); return; }
      if (k === '=' || k === '+') { this.setSpeed(this.speed + 1); return; }
      if (k === '-') { this.setSpeed(this.speed - 1); return; }
      if (k === 'v' && !e.repeat) { this.setView3d(!this.view3d); return; }
      if (this.mortalId >= 0) {
        const map: Record<string, MortalDo> = { e: 'gather', q: 'drink', r: 'rest', f: 'eat', t: 'talk', g: 'mate', b: 'build', x: 'store', c: 'sow', h: 'hunt', k: 'attack', z: 'steal', m: 'tinker', n: 'make', p: 'preach' };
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
    let dx = (k.has('d') || k.has('arrowright') ? 1 : 0) - (k.has('a') || k.has('arrowleft') ? 1 : 0) + this.pad.dx;
    let dy = (k.has('s') || k.has('arrowdown') ? 1 : 0) - (k.has('w') || k.has('arrowup') ? 1 : 0) + this.pad.dy;
    dx = Math.sign(dx); dy = Math.sign(dy);
    const v3 = this.renderer.mode3d ? this.renderer.view3d : null;
    if (v3 && this.mortalId < 0) {
      const turn = (k.has('e') ? 1 : 0) - (k.has('q') ? 1 : 0);
      if (turn) v3.orbit(turn * 260 * dt, 0);
    }
    if (v3 && this.turning) v3.orbit(this.turning * 260 * dt, 0);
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
