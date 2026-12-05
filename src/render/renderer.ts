import type { Settlement } from '../sim/core/state';
import { AGENT_STRIDE, FrameMsg, LayersMsg, StructView, WorldMsg } from '../worker/protocol';
import { CHUNK, CPX, TS, WorldView, paintChunk } from './terrain';
import { HUT, SPR_H, SPR_W, Sprites, TRIBE, buildSprites, tribeIndex } from './sprites';
import { View3D } from './view3d';
import { pixelRatio } from './dpr';

interface Chunk { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; dirty: boolean; painted: boolean }
interface Effect { x: number; y: number; r: number; kind: string; age: number; life: number }

const SEASON_TINT = [[120, 220, 120, 0.03], [255, 240, 200, 0.0], [210, 120, 40, 0.09], [215, 228, 255, 0.2]];
const EFFECT_COLOR: Record<string, string> = {
  spawn: '255,236,170', bless: '150,255,160', rain: '130,190,255', smite: '255,255,255', heal: '255,170,210', raise: '220,190,140', lower: '120,160,220', herd: '232,217,176', plague: '180,230,110', drought: '230,200,110', meteor: '255,180,120',
  birth: '255,240,160', death: '225,225,235', bond: '255,140,170', hut: '230,200,140',
};

export class Renderer {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  cam = { x: 0, y: 0, zoom: 3 };
  targetZoom = 3;
  view: WorldView | null = null;
  private chunks: Chunk[] = [];
  private ncx = 0;
  private ncy = 0;
  private img: ImageData;
  private sprites: Sprites;
  // Shared with the 3D view, which draws the same data.
  agents: Float32Array = new Float32Array(0);
  n = 0;
  animals: Float32Array = new Float32Array(0);
  na = 0;
  apos = new Map<number, { x: number; y: number; tick: number; flip: boolean }>();
  pos = new Map<number, { x: number; y: number; tick: number; moving: boolean }>();
  frameNo = 0;
  structs: StructView[] = [];
  /** Palisade tiles as the simulation has them: tile index * 4 + (1 stake standing, 2 stake marked out, 3 gate). A new array whenever they change. */
  walls: number[] = [];
  structAt = new Map<number, StructView>();
  settlements: Settlement[] = [];
  effects: Effect[] = [];
  view3d: View3D | null = null;
  mode3d = false;
  private tint = [0, 0, 0, 0];
  selectedId = -1;
  follow = false;
  cursor: { x: number; y: number; r: number; color: string } | null = null;
  season = 0;
  tod = 0.5;
  tps = 8;
  time = 0;
  showLabels = true;
  /** Settlements at war right now, from the simulation's own list of wars. */
  warIds = new Set<number>();

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.img = new ImageData(CPX, CPX);
    this.sprites = buildSprites();
    this.resize();
  }

  resize() {
    const dpr = pixelRatio();
    this.canvas.width = Math.floor(this.canvas.clientWidth * dpr);
    this.canvas.height = Math.floor(this.canvas.clientHeight * dpr);
    this.view3d?.resize();
  }

  /** Start the 3D view on its own canvases. Returns false where WebGL2 is missing; the 2D map still works. */
  attach3d(gl: HTMLCanvasElement, overlay: HTMLCanvasElement): boolean {
    try { this.view3d = new View3D(gl, overlay, this); } catch (err) { console.warn('3D view unavailable:', err); this.view3d = null; }
    return this.view3d !== null;
  }

  effectColor(kind: string): string { return EFFECT_COLOR[kind] ?? '255,255,255'; }

  // ---------- data in ----------
  setWorld(m: WorldMsg) {
    const first = !this.view || this.view.w !== m.w || this.view.h !== m.h || this.view.seed !== m.seed;
    const n = m.w * m.h;
    this.view = {
      w: m.w, h: m.h, seed: m.seed, seaLevel: m.seaLevel, elev: m.elev, biome: m.biome, temp: m.temp, moist: m.moist,
      wood: first ? new Uint8Array(n).fill(2) : this.view!.wood, food: first ? new Uint8Array(n).fill(1) : this.view!.food,
      farm: first ? new Uint8Array(n) : this.view!.farm,
    };
    if (first) {
      this.ncx = Math.ceil(m.w / CHUNK);
      this.ncy = Math.ceil(m.h / CHUNK);
      this.chunks = [];
      for (let i = 0; i < this.ncx * this.ncy; i++) {
        const canvas = document.createElement('canvas');
        canvas.width = CPX; canvas.height = CPX;
        this.chunks.push({ canvas, ctx: canvas.getContext('2d', { alpha: false })!, dirty: true, painted: false });
      }
      this.cam.x = (m.w * TS) / 2;
      this.cam.y = (m.h * TS) / 2;
      this.pos.clear();
      this.effects = [];
    } else for (const c of this.chunks) c.dirty = true;
  }

  /** A hall: a long roof in the settlement's colour over timber walls. While it is being raised, only its posts and ridge. */
  private drawHall(ctx: CanvasRenderingContext2D, s: StructView, z: number, ox: number, oy: number) {
    const cx = (s.x + 0.5) * TS * z + ox, base = (s.y + 1) * TS * z + oy;
    if (z < 0.9) { ctx.fillStyle = s.raising ? '#8a7350' : '#f0d58a'; ctx.fillRect(Math.round(cx - 2), Math.round(base - 4), 5, 4); return; }
    const w = TS * 2 * z, h = TS * 1.5 * z;
    const x = Math.round(cx - w / 2), y = Math.round(base - h);
    const u = Math.max(1, Math.round(z * 0.8));
    if (s.raising) {
      ctx.fillStyle = '#8c6a3e';
      for (const f of [0, 0.33, 0.66, 1]) ctx.fillRect(Math.round(x + (w - u) * f), Math.round(y + h * 0.4), u, Math.round(h * 0.6));
      ctx.fillRect(x, Math.round(y + h * 0.4), Math.round(w), u);
      return;
    }
    ctx.fillStyle = '#6b4f30';
    ctx.fillRect(x, Math.round(y + h * 0.5), Math.round(w), Math.round(h * 0.5));
    ctx.fillStyle = TRIBE[tribeIndex(s.settlement)] ?? '#c9a85a';
    ctx.beginPath();
    ctx.moveTo(x - z, y + h * 0.58); ctx.lineTo(x + w * 0.16, y); ctx.lineTo(x + w * 0.84, y); ctx.lineTo(x + w + z, y + h * 0.58);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fillRect(Math.round(x + w * 0.16), y, Math.round(w * 0.68), u);
    ctx.fillRect(x - Math.round(z), Math.round(y + h * 0.58) - u, Math.round(w + 2 * z), u);
    ctx.fillStyle = '#24170d';
    ctx.fillRect(Math.round(cx - z * 1.3), Math.round(base - h * 0.32), Math.round(z * 2.6), Math.round(h * 0.32));
  }

  setLayers(m: LayersMsg) {
    const v = this.view;
    if (!v) return;
    const { w, h } = v;
    for (let i = 0; i < w * h; i++) {
      if (m.wood[i] === v.wood[i] && m.food[i] === v.food[i] && m.farm[i] === v.farm[i]) continue;
      const x = i % w, y = (i / w) | 0;
      // A tile's art can spill one tile over, so dirty every chunk within reach.
      for (let cy = Math.max(0, ((y - 1) / CHUNK) | 0); cy <= Math.min(this.ncy - 1, ((y + 1) / CHUNK) | 0); cy++)
        for (let cx = Math.max(0, ((x - 1) / CHUNK) | 0); cx <= Math.min(this.ncx - 1, ((x + 1) / CHUNK) | 0); cx++) this.chunks[cy * this.ncx + cx].dirty = true;
    }
    v.wood = m.wood;
    v.food = m.food;
    v.farm = m.farm;
    const walls: number[] = [];
    for (let i = 0; i < w * h; i++) if (m.wall[i] !== 0) walls.push(i * 4 + m.wall[i]);
    let same = walls.length === this.walls.length;
    for (let k = 0; same && k < walls.length; k++) same = walls[k] === this.walls[k];
    if (!same) this.walls = walls;
  }

  setFrame(m: FrameMsg) {
    this.agents = m.agents;
    this.n = m.n;
    this.animals = m.animals;
    this.na = m.na;
    this.frameNo++;
    this.season = m.stats.season;
    this.tod = m.stats.tod;
    this.tps = m.stats.tps;
    this.warIds.clear();
    for (const w of m.stats.wars) { this.warIds.add(w.a); this.warIds.add(w.b); }
    if (m.structs) {
      this.structs = m.structs;
      this.structAt.clear();
      if (this.view) for (const s of m.structs) this.structAt.set(s.y * this.view.w + s.x, s);
    }
    if (m.settlements) this.settlements = m.settlements;
    if (this.tps <= 80) for (const e of m.events) {
      if (e.x === undefined || e.y === undefined) continue;
      if (e.type === 'birth' || e.type === 'death' || e.type === 'bond' || e.type === 'hut') this.addEffect(e.x, e.y, 0, e.type);
    }
  }

  addEffect(x: number, y: number, r: number, kind: string) {
    if (this.effects.length > 300) return;
    this.effects.push({ x, y, r, kind, age: 0, life: r > 0 ? 0.9 : 1.4 });
  }

  // ---------- coordinates ----------
  screenToTile(sx: number, sy: number): [number, number] {
    if (this.mode3d && this.view3d) return this.view3d.screenToTile(sx, sy);
    const dpr = pixelRatio();
    const z = this.cam.zoom;
    const wx = (sx * dpr - this.canvas.width / 2) / z + this.cam.x;
    const wy = (sy * dpr - this.canvas.height / 2) / z + this.cam.y;
    return [Math.floor(wx / TS), Math.floor(wy / TS)];
  }

  zoomAt(sx: number, sy: number, factor: number) {
    const dpr = pixelRatio();
    const z0 = this.cam.zoom;
    const z1 = Math.min(14, Math.max(0.3, z0 * factor));
    if (this.mode3d && this.view3d) {
      // Move toward the ground under the pointer.
      const [tx, ty] = this.view3d.screenToTile(sx, sy);
      if (tx >= 0 && this.view && tx < this.view.w && ty < this.view.h) {
        this.cam.x += ((tx + 0.5) * TS - this.cam.x) * (1 - z0 / z1);
        this.cam.y += ((ty + 0.5) * TS - this.cam.y) * (1 - z0 / z1);
      }
      this.cam.zoom = this.targetZoom = z1;
      return;
    }
    const px = sx * dpr - this.canvas.width / 2, py = sy * dpr - this.canvas.height / 2;
    this.cam.x += px / z0 - px / z1;
    this.cam.y += py / z0 - py / z1;
    this.cam.zoom = this.targetZoom = z1;
  }

  pan(dxScreen: number, dyScreen: number) {
    this.follow = false;
    if (this.mode3d && this.view3d) { this.view3d.pan(dxScreen, dyScreen); this.clampCam(); return; }
    const dpr = pixelRatio();
    this.cam.x -= (dxScreen * dpr) / this.cam.zoom;
    this.cam.y -= (dyScreen * dpr) / this.cam.zoom;
    this.follow = false;
  }

  /** Nearest person to a tile coordinate, within `radius` tiles. */
  pickAgent(tx: number, ty: number, radius: number): number {
    let best = -1;
    let bd = radius * radius + 0.01;
    const a = this.agents;
    for (let k = 0; k < this.n; k++) {
      const o = k * AGENT_STRIDE;
      if (a[o + 3] === 0) continue;
      const dx = a[o + 1] - tx, dy = a[o + 2] - ty;
      const d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = a[o]; }
    }
    return best;
  }

  private clampCam() {
    if (!this.view) return;
    this.cam.x = Math.min(this.view.w * TS, Math.max(0, this.cam.x));
    this.cam.y = Math.min(this.view.h * TS, Math.max(0, this.cam.y));
  }

  /** The person under a screen position, or -1. */
  pickAt(sx: number, sy: number): number {
    if (this.mode3d && this.view3d) return this.view3d.pickAt(sx, sy);
    const dpr = pixelRatio();
    const z = this.cam.zoom;
    const wx = (sx * dpr - this.canvas.width / 2) / z + this.cam.x;
    const wy = (sy * dpr - this.canvas.height / 2) / z + this.cam.y;
    return this.pickAgent(wx / TS - 0.5, wy / TS - 0.2, Math.max(1.2, 14 / z));
  }

  focusTile(x: number, y: number, zoom?: number) {
    this.cam.x = (x + 0.5) * TS;
    this.cam.y = (y + 0.5) * TS;
    if (zoom) this.cam.zoom = this.targetZoom = zoom;
  }

  // ---------- drawing ----------
  private paintDirty(x0: number, y0: number, x1: number, y1: number) {
    if (!this.view) return;
    let budget = this.chunks.some((c) => !c.painted) ? 6 : 1;
    const paint = (c: Chunk, cx: number, cy: number) => {
      paintChunk(this.view!, cx, cy, this.img);
      c.ctx.putImageData(this.img, 0, 0);
      c.dirty = false; c.painted = true;
      budget--;
    };
    for (let cy = y0; cy <= y1 && budget > 0; cy++) for (let cx = x0; cx <= x1 && budget > 0; cx++) {
      const c = this.chunks[cy * this.ncx + cx];
      if (c.dirty) paint(c, cx, cy);
    }
    for (let i = 0; i < this.chunks.length && budget > 0; i++) {
      const c = this.chunks[(i + this.frameNo) % this.chunks.length];
      if (c.dirty && !c.painted) paint(c, ((i + this.frameNo) % this.chunks.length) % this.ncx, Math.floor(((i + this.frameNo) % this.chunks.length) / this.ncx));
    }
  }

  draw(dt: number) {
    if (this.mode3d && this.view3d) { this.view3d.draw(dt); return; }
    const { ctx, canvas } = this;
    const W = canvas.width, H = canvas.height;
    this.time += dt;
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#101a3c';
    ctx.fillRect(0, 0, W, H);
    const v = this.view;
    if (!v) return;

    // Follow the selected person.
    if (this.follow && this.selectedId >= 0) {
      const p = this.pos.get(this.selectedId);
      if (p) {
        const k = Math.min(1, dt * 5);
        this.cam.x += ((p.x + 0.5) * TS - this.cam.x) * k;
        this.cam.y += ((p.y + 0.5) * TS - this.cam.y) * k;
      }
    }
    const z = this.cam.zoom;
    const ox = W / 2 - this.cam.x * z, oy = H / 2 - this.cam.y * z;

    // Terrain chunks.
    const cx0 = Math.max(0, Math.floor(-ox / z / CPX)), cx1 = Math.min(this.ncx - 1, Math.floor((W - ox) / z / CPX));
    const cy0 = Math.max(0, Math.floor(-oy / z / CPX)), cy1 = Math.min(this.ncy - 1, Math.floor((H - oy) / z / CPX));
    this.paintDirty(cx0, cy0, cx1, cy1);
    for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) {
      const c = this.chunks[cy * this.ncx + cx];
      if (!c.painted) continue;
      const x0 = Math.round(cx * CPX * z + ox), x1 = Math.round((cx + 1) * CPX * z + ox);
      const y0 = Math.round(cy * CPX * z + oy), y1 = Math.round((cy + 1) * CPX * z + oy);
      ctx.drawImage(c.canvas, x0, y0, x1 - x0, y1 - y0);
    }

    // Visible tile bounds (with margin).
    const tx0 = -ox / z / TS - 2, tx1 = (W - ox) / z / TS + 2, ty0 = -oy / z / TS - 2, ty1 = (H - oy) / z / TS + 2;

    // Palisades: every stake that stands, the ones marked out and not yet set, and the gaps left as gates.
    const tpx = TS * z, cell = Math.max(1, Math.round(tpx));
    for (const k of this.walls) {
      const i = k >> 2, kind = k & 3;
      const x = i % v.w, y = (i / v.w) | 0;
      if (x < tx0 || x > tx1 || y < ty0 || y > ty1) continue;
      const sx = Math.round(x * tpx + ox), sy = Math.round(y * tpx + oy);
      if (kind === 1) {
        const lift = Math.round(tpx * 0.3);
        ctx.fillStyle = '#4e3620';
        ctx.fillRect(sx, sy - lift, cell, cell + lift);
        ctx.fillStyle = '#8c6a3e';
        ctx.fillRect(sx, sy - lift, cell, Math.max(1, Math.round(tpx * 0.35)));
        if (z >= 2) { ctx.fillStyle = 'rgba(30,18,8,0.55)'; const u = Math.max(1, Math.round(z * 0.4)); ctx.fillRect(sx + Math.round(cell / 3), sy - lift, u, cell + lift); ctx.fillRect(sx + Math.round((cell * 2) / 3), sy - lift, u, cell + lift); }
      } else if (z >= 1.4) {
        const u = Math.max(1, Math.round(tpx * 0.22));
        if (kind === 2) { ctx.fillStyle = 'rgba(244,226,180,0.6)'; ctx.fillRect(sx + ((cell - u) >> 1), sy + ((cell - u) >> 1), u, u); }
        else { ctx.fillStyle = '#8c6a3e'; ctx.fillRect(sx, sy, u, cell); ctx.fillRect(sx + cell - u, sy, u, cell); }
      }
    }

    // Huts, houses (the same hut drawn larger) and halls.
    const hutPx = HUT * z;
    for (const s of this.structs) {
      if (s.x < tx0 || s.x > tx1 || s.y < ty0 || s.y > ty1) continue;
      if (s.kind === 2) { this.drawHall(ctx, s, z, ox, oy); continue; }
      const big = s.kind === 1 ? 1.4 : 1;
      const sx = Math.round((s.x * TS - 0.5) * z + ox - (hutPx * (big - 1)) / 2), sy = Math.round((s.y * TS - 1.5) * z + oy - hutPx * (big - 1));
      if (z < 0.9) { ctx.fillStyle = '#c9a85a'; ctx.fillRect(sx, sy, Math.max(2, hutPx * 0.8 * big), Math.max(2, hutPx * 0.8 * big)); }
      else ctx.drawImage(this.sprites.huts, tribeIndex(s.settlement) * HUT, 0, HUT, HUT, sx, sy, Math.round(hutPx * big), Math.round(hutPx * big));
    }

    // Wild animals: small grazers, drawn straight from their positions in the simulation.
    const lerpK = 1 - Math.exp(-dt * Math.min(60, Math.max(7, this.tps * 1.4)));
    const an = this.animals;
    if (z >= 0.55) {
      const u = Math.max(1, Math.round(z));
      for (let k = 0; k < this.na; k++) {
        const id = an[k * 3], x = an[k * 3 + 1], y = an[k * 3 + 2];
        let p = this.apos.get(id);
        if (!p) { p = { x, y, tick: this.frameNo, flip: (id & 1) === 1 }; this.apos.set(id, p); }
        else {
          const dx = x - p.x, dy = y - p.y;
          if (dx > 4 || dx < -4 || dy > 4 || dy < -4) { p.x = x; p.y = y; }
          else { p.x += dx * lerpK; p.y += dy * lerpK; }
          if (dx > 0.05) p.flip = false; else if (dx < -0.05) p.flip = true;
          p.tick = this.frameNo;
        }
        if (p.x < tx0 || p.x > tx1 || p.y < ty0 || p.y > ty1) continue;
        const px = Math.round((p.x + 0.5 + (((id * 5) % 5) - 2) * 0.12) * TS * z + ox), py = Math.round((p.y + 0.6 + (((id * 3) % 5) - 2) * 0.1) * TS * z + oy);
        if (z < 1.6) { ctx.fillStyle = '#e8d9b0'; ctx.fillRect(px - 1, py - 1, 2, 2); continue; }
        const f = p.flip ? -1 : 1;
        ctx.fillStyle = 'rgba(20,30,20,0.3)';
        ctx.fillRect(px - 2 * u, py + u, 4 * u, u);
        ctx.fillStyle = '#b08a5a';
        ctx.fillRect(px - 2 * u, py - 2 * u, 4 * u, 2 * u); // body
        ctx.fillStyle = '#8f6c43';
        ctx.fillRect(px - 2 * u, py, u, u); // legs
        ctx.fillRect(px + u, py, u, u);
        ctx.fillStyle = '#c9a676';
        ctx.fillRect(f > 0 ? px + 2 * u : px - 3 * u, py - 3 * u, u, 2 * u); // neck and head
        ctx.fillStyle = '#f2ead6';
        ctx.fillRect(f > 0 ? px - 3 * u : px + 2 * u, py - 2 * u, u, u); // tail
      }
      if (this.apos.size > this.na * 2 + 200) for (const [id, p] of this.apos) if (p.tick !== this.frameNo) this.apos.delete(id);
    }

    // People.
    const a = this.agents;
    const frame = Math.floor(this.time * 7) & 1;
    const dots = z < 1.6;
    const order: number[] = [];
    for (let k = 0; k < this.n; k++) {
      const o = k * AGENT_STRIDE;
      const id = a[o];
      const x = a[o + 1], y = a[o + 2];
      let p = this.pos.get(id);
      if (!p) { p = { x, y, tick: this.frameNo, moving: false }; this.pos.set(id, p); }
      else {
        const dx = x - p.x, dy = y - p.y;
        if (dx > 4 || dx < -4 || dy > 4 || dy < -4) { p.x = x; p.y = y; }
        else { p.x += dx * lerpK; p.y += dy * lerpK; }
        p.moving = dx * dx + dy * dy > 0.01;
        p.tick = this.frameNo;
      }
      if (a[o + 3] === 0) continue; // infants are carried
      if (p.x < tx0 || p.x > tx1 || p.y < ty0 || p.y > ty1) continue;
      if (a[o + 7] === -1 && this.structAt.has(y * v.w + x) && id !== this.selectedId) continue; // asleep indoors
      order.push(k);
    }
    if (this.pos.size > this.n * 2 + 200) for (const [id, p] of this.pos) if (p.tick !== this.frameNo) this.pos.delete(id);
    if (!dots) order.sort((i, j) => this.pos.get(a[i * AGENT_STRIDE])!.y - this.pos.get(a[j * AGENT_STRIDE])!.y);
    for (const k of order) {
      const o = k * AGENT_STRIDE;
      const id = a[o];
      const p = this.pos.get(id)!;
      const jx = (((id * 7) % 5) - 2) * 0.1, jy = (((id * 13) % 5) - 2) * 0.08;
      const wx = (p.x + 0.5 + jx) * TS, wy = (p.y + 0.5 + jy) * TS;
      const tribe = tribeIndex(a[o + 8]);
      if (dots) {
        const sz = Math.max(2, Math.round(z * 2.2));
        ctx.fillStyle = TRIBE[tribe];
        ctx.fillRect(Math.round(wx * z + ox - sz / 2), Math.round(wy * z + oy - sz / 2), sz, sz);
      } else {
        const stage = a[o + 3] === 1 ? 0 : a[o + 3] === 3 ? 2 : 1;
        const skin = Math.min(3, Math.floor(a[o + 5] * 4)), hair = Math.min(3, Math.floor(a[o + 6] * 4));
        const asleep = a[o + 7] === -1;
        const [sx, sy] = this.sprites.personAt(tribe, a[o + 4], stage, skin, hair, p.moving && !asleep ? frame : 0);
        const dx = Math.round((wx - SPR_W / 2) * z + ox), dy = Math.round((wy - SPR_H + 1.5) * z + oy);
        if (asleep) {
          // Lying down: draw rotated.
          ctx.save();
          ctx.translate(dx + SPR_W * z * 0.5, dy + SPR_H * z * 0.75);
          ctx.rotate(Math.PI / 2);
          ctx.drawImage(this.sprites.people, sx, sy, SPR_W, SPR_H, -SPR_W * z * 0.5, -SPR_H * z * 0.5, SPR_W * z, SPR_H * z);
          ctx.restore();
        } else ctx.drawImage(this.sprites.people, sx, sy, SPR_W, SPR_H, dx, dy, Math.round(SPR_W * z), Math.round(SPR_H * z));
      }
      const flags = a[o + 9];
      if (flags & 2 && !dots) {
        // Waiting on a prayer: a small gold flame over the head.
        const u = Math.max(1, Math.round(z * 0.9));
        ctx.fillStyle = '#ffe08a';
        ctx.fillRect(Math.round(wx * z + ox - u / 2), Math.round((wy - SPR_H - 2.5) * z + oy), u, u * 2);
      } else if (flags & 2) {
        ctx.fillStyle = '#ffe08a';
        ctx.fillRect(Math.round(wx * z + ox - 1), Math.round(wy * z + oy - 4), 3, 3);
      }
      if (flags & 1 && !dots) {
        // Sick: a green mark over the head, shown for exactly as long as the simulation says they are ill.
        ctx.fillStyle = '#b4e66e';
        const u = Math.max(1, Math.round(z * 0.9));
        ctx.fillRect(Math.round(wx * z + ox - u / 2), Math.round((wy - SPR_H - 1) * z + oy), u, u);
      } else if (flags & 1) {
        ctx.fillStyle = '#b4e66e';
        ctx.fillRect(Math.round(wx * z + ox - 1), Math.round(wy * z + oy - 1), 3, 3);
      }
      if (flags & 4) {
        // Fighting: a red mark, for exactly as long as the simulation has them in a fight.
        ctx.fillStyle = '#ff5a4a';
        const u = Math.max(2, Math.round(z * 0.9));
        if (dots) ctx.fillRect(Math.round(wx * z + ox - 2), Math.round(wy * z + oy - 5), 4, 4);
        else { ctx.fillRect(Math.round(wx * z + ox - u * 1.5), Math.round((wy - SPR_H - 2) * z + oy), u * 3, u); ctx.fillRect(Math.round(wx * z + ox - u / 2), Math.round((wy - SPR_H - 2) * z + oy - u), u, u * 3); }
      }
      if (flags & 8) {
        // A prophet: a gold ring over the head, for as long as they live.
        const u = Math.max(1, Math.round(z * 0.5));
        const cx = Math.round(wx * z + ox), top = dots ? Math.round(wy * z + oy - 7) : Math.round((wy - SPR_H - 4.5) * z + oy);
        const hw = dots ? 3 : Math.max(2, Math.round(z * 2.2));
        ctx.fillStyle = '#ffe08a';
        ctx.fillRect(cx - hw, top, hw * 2, u); ctx.fillRect(cx - hw, top + u * 2, hw * 2, u);
        ctx.fillRect(cx - hw - u, top + u, u, u); ctx.fillRect(cx + hw, top + u, u, u);
      }
      if (flags & 32) {
        // Leads a settlement: a pale band with three points, for as long as they do.
        const u = Math.max(1, Math.round(z * 0.5));
        const cx = Math.round(wx * z + ox), top = dots ? Math.round(wy * z + oy - 6) : Math.round((wy - SPR_H - 1.5) * z + oy);
        const hw = dots ? 2 : Math.max(2, Math.round(z * 1.7));
        ctx.fillStyle = '#f2f4fa';
        ctx.fillRect(cx - hw, top, hw * 2, u);
        ctx.fillRect(cx - hw, top - u, u, u); ctx.fillRect(cx - (u >> 1), top - u, u, u); ctx.fillRect(cx + hw - u, top - u, u, u);
      }
      if (flags & 16) {
        // Held captive: a grey bar at the feet, until they are free.
        ctx.fillStyle = '#a3a5ae';
        if (dots) ctx.fillRect(Math.round(wx * z + ox - 2), Math.round(wy * z + oy + 2), 4, 1);
        else ctx.fillRect(Math.round((wx - SPR_W / 2) * z + ox), Math.round((wy + 1.5) * z + oy), Math.round(SPR_W * z), Math.max(1, Math.round(z * 0.6)));
      }
      if (id === this.selectedId) {
        ctx.strokeStyle = 'rgba(255,240,170,0.95)';
        ctx.lineWidth = Math.max(2, z * 0.4);
        ctx.beginPath();
        ctx.ellipse(wx * z + ox, (wy + 0.6) * z + oy, Math.max(7, 4.4 * z), Math.max(4, 2.4 * z), 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // Season and night grading.
    const target = SEASON_TINT[this.season];
    for (let k = 0; k < 4; k++) this.tint[k] += (target[k] - this.tint[k]) * Math.min(1, dt * 1.5);
    if (this.tint[3] > 0.004) {
      ctx.fillStyle = `rgba(${this.tint[0] | 0},${this.tint[1] | 0},${this.tint[2] | 0},${this.tint[3].toFixed(3)})`;
      ctx.fillRect(0, 0, W, H);
    }
    const t = this.tod;
    const night = t < 0.18 || t > 0.78 ? 1 : t < 0.28 ? (0.28 - t) / 0.1 : t > 0.68 ? (t - 0.68) / 0.1 : 0;
    const nightAlpha = night * 0.42 * Math.min(1, Math.max(0, (20 - this.tps) / 8));
    if (nightAlpha > 0.01) {
      ctx.fillStyle = `rgba(10,14,50,${nightAlpha.toFixed(3)})`;
      ctx.fillRect(0, 0, W, H);
      if (z >= 0.9) {
        ctx.fillStyle = `rgba(255,205,120,${Math.min(1, nightAlpha * 2.4).toFixed(3)})`;
        for (const s of this.structs) {
          if (s.x < tx0 || s.x > tx1 || s.y < ty0 || s.y > ty1) continue;
          ctx.fillRect(Math.round((s.x * TS + 3.5) * z + ox), Math.round((s.y * TS + 4.5) * z + oy), Math.ceil(z), Math.ceil(z * 2));
        }
      }
    }

    // Effects.
    for (let i = this.effects.length - 1; i >= 0; i--) {
      const e = this.effects[i];
      e.age += dt;
      if (e.age >= e.life) { this.effects.splice(i, 1); continue; }
      const f = e.age / e.life;
      const col = EFFECT_COLOR[e.kind] ?? '255,255,255';
      const sx = (e.x + 0.5) * TS * z + ox, sy = (e.y + 0.5) * TS * z + oy;
      if (e.r > 0) {
        ctx.strokeStyle = `rgba(${col},${(1 - f).toFixed(3)})`;
        ctx.lineWidth = Math.max(2, z * 0.8);
        ctx.beginPath();
        ctx.arc(sx, sy, (e.r + 0.5) * TS * z * (0.25 + 0.75 * f), 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = `rgba(${col},${((1 - f) * 0.22).toFixed(3)})`;
        ctx.fill();
        if (e.kind === 'meteor' && f < 0.5) {
          ctx.fillStyle = `rgba(255,240,210,${(0.8 * (1 - f * 2)).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(sx, sy, (e.r + 0.5) * TS * z * (0.4 + 1.6 * f), 0, Math.PI * 2);
          ctx.fill();
        }
        if (e.kind === 'smite' && f < 0.35) {
          ctx.strokeStyle = `rgba(255,255,255,${(1 - f * 2.5).toFixed(3)})`;
          ctx.lineWidth = Math.max(2, z);
          ctx.beginPath();
          let bx = sx, by = sy;
          ctx.moveTo(bx, by);
          for (let s = 0; s < 9; s++) { bx += (((s * 37 + (e.x | 0) * 13) % 9) - 4) * z * 1.2; by -= TS * z * 2.2; ctx.lineTo(bx, by); }
          ctx.stroke();
        }
      } else if (z >= 1.6) {
        // Small rising mark for births, deaths, bonds and new huts.
        const px = Math.max(1, Math.round(z));
        ctx.fillStyle = `rgba(${col},${(1 - f * f).toFixed(3)})`;
        const bx = Math.round(sx), by = Math.round(sy - TS * z * (0.9 + f * 1.6));
        if (e.kind === 'bond') { ctx.fillRect(bx - px, by - px, px, px); ctx.fillRect(bx + px, by - px, px, px); ctx.fillRect(bx - px, by, px * 3, px); ctx.fillRect(bx, by + px, px, px); }
        else if (e.kind === 'death') { ctx.fillRect(bx, by - px, px, px * 4); ctx.fillRect(bx - px, by, px * 3, px); }
        else { ctx.fillRect(bx, by - px, px, px * 3); ctx.fillRect(bx - px, by, px * 3, px); }
      }
    }

    // Settlement names.
    if (this.showLabels && z >= 0.45 && z <= 7) {
      const fs = Math.round(Math.min(26, Math.max(12, 9 + z * 3)) * (pixelRatio()) * 0.8);
      ctx.font = `600 ${fs}px Inter, "Segoe UI", system-ui, sans-serif`;
      ctx.textAlign = 'center';
      for (const s of this.settlements) {
        if (s.x < tx0 - 10 || s.x > tx1 + 10 || s.y < ty0 - 10 || s.y > ty1 + 10) continue;
        const sx = (s.x + 0.5) * TS * z + ox, sy = (s.y - 3.2) * TS * z + oy;
        const label = `${this.warIds.has(s.id) ? '⚔ ' : ''}${s.name} · ${s.pop}`;
        ctx.lineWidth = 4;
        ctx.strokeStyle = 'rgba(12,14,28,0.75)';
        ctx.strokeText(label, sx, sy);
        ctx.fillStyle = TRIBE[tribeIndex(s.id)];
        ctx.fillText(label, sx, sy);
      }
    }

    // Tool cursor.
    if (this.cursor) {
      const c = this.cursor;
      ctx.strokeStyle = c.color;
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.arc((c.x + 0.5) * TS * z + ox, (c.y + 0.5) * TS * z + oy, (c.r + 0.5) * TS * z, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
}
