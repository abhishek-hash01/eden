// 3D view. Everything drawn here comes from the same simulation data as the 2D map: the terrain mesh is the
// world's elevation layer, snow lies where the simulated temperature is below freezing-harm, and every tree,
// hut, person and animal stands where the simulation says it is. No models or textures are loaded.
import { hash2 } from '../sim/core/rng';
import { seasonalTemp } from '../sim/systems/vegetation';
import { Biome } from '../sim/world/world';
import { AGENT_STRIDE } from '../worker/protocol';
import type { Renderer } from './renderer';
import { PALETTE, TS } from './terrain';
import { pixelRatio } from './dpr';
import { TRIBE, tribeIndex } from './sprites';

type V3 = [number, number, number];
const FOVY = 0.7;
const HEIGHT = 26; // tiles of height for the highest peak
const INST = 13; // floats per instance: pos3, scale, colour A, B, C

const TERRAIN_VS = `#version 300 es
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aCol;
uniform mat4 uVP; out vec3 vW; out vec3 vC; flat out float vE;
void main(){ vW=aPos; vC=aCol; vE=0.; gl_Position=uVP*vec4(aPos,1.); }`;
const PROP_VS = `#version 300 es
layout(location=0) in vec3 aPos; layout(location=1) in float aPart;
layout(location=2) in vec4 iPos; layout(location=3) in vec3 iA; layout(location=4) in vec3 iB; layout(location=5) in vec3 iC;
uniform mat4 uVP; uniform float uGrow; out vec3 vW; flat out vec3 vC; flat out float vE;
void main(){ vec3 w=iPos.xyz+aPos*iPos.w*uGrow; vW=w; vC=aPart<0.5?iA:(aPart<1.5?iB:iC); vE=aPart>1.5?1.:0.; gl_Position=uVP*vec4(w,1.); }`;
const LIT_FS = `#version 300 es
precision highp float;
in vec3 vW; flat in vec3 vC; flat in float vE;
uniform vec3 uCam,uSun,uSunCol,uAmb,uFog; uniform float uFogK,uGlow; out vec4 o;
void main(){
  vec3 n=normalize(cross(dFdx(vW),dFdy(vW))); if(dot(n,uCam-vW)<0.) n=-n;
  vec3 c=vC*(uAmb+uSunCol*max(dot(n,uSun),0.));
  if(vE>0.5) c=mix(c,vC*1.7,uGlow);
  float f=clamp(1.-exp(-length(uCam-vW)*uFogK),0.,1.);
  o=vec4(mix(c,uFog,f),1.);
}`;
const WATER_VS = `#version 300 es
layout(location=0) in vec3 aPos; uniform mat4 uVP; out vec3 vW;
void main(){ vW=aPos; gl_Position=uVP*vec4(aPos,1.); }`;
const WATER_FS = `#version 300 es
precision highp float;
in vec3 vW; uniform vec3 uCam,uSunCol,uAmb,uFog; uniform float uFogK,uT; out vec4 o;
void main(){
  float r=sin(vW.x*0.9+uT*1.3)*sin(vW.z*1.1-uT*1.1)*0.5+0.5;
  float r2=sin(vW.x*0.23-uT*0.4)*sin(vW.z*0.19+uT*0.5)*0.5+0.5;
  vec3 c=mix(vec3(0.13,0.30,0.55),vec3(0.24,0.50,0.72),r*0.35+r2*0.4)*(uAmb+uSunCol*0.75);
  float f=clamp(1.-exp(-length(uCam-vW)*uFogK),0.,1.);
  o=vec4(mix(c,uFog,f),0.80);
}`;

function compile(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const mk = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
    return s;
  };
  const p = gl.createProgram()!;
  gl.attachShader(p, mk(gl.VERTEX_SHADER, vs));
  gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link');
  return p;
}

// ---- tiny matrix helpers (column-major) ----
function perspective(o: Float32Array, fovy: number, aspect: number, near: number, far: number) {
  const f = 1 / Math.tan(fovy / 2);
  o.fill(0);
  o[0] = f / aspect; o[5] = f; o[10] = (far + near) / (near - far); o[11] = -1; o[14] = (2 * far * near) / (near - far);
}
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
function lookAt(o: Float32Array, eye: V3, f: V3, r: V3, u: V3) {
  o[0] = r[0]; o[1] = u[0]; o[2] = -f[0]; o[3] = 0;
  o[4] = r[1]; o[5] = u[1]; o[6] = -f[1]; o[7] = 0;
  o[8] = r[2]; o[9] = u[2]; o[10] = -f[2]; o[11] = 0;
  o[12] = -dot(r, eye); o[13] = -dot(u, eye); o[14] = dot(f, eye); o[15] = 1;
}
function mul(o: Float32Array, a: Float32Array, b: Float32Array) {
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  }
}

// ---- procedural meshes: x, y, z, part ----
function box(out: number[], x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, part: number) {
  const c = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
  const f = [[0, 1, 2, 3], [5, 4, 7, 6], [4, 0, 3, 7], [1, 5, 6, 2], [3, 2, 6, 7], [4, 5, 1, 0]];
  for (const q of f) for (const k of [0, 1, 2, 0, 2, 3]) out.push(c[q[k]][0], c[q[k]][1], c[q[k]][2], part);
}
function pyramid(out: number[], y0: number, y1: number, half: number, part: number) {
  const b = [[-half, y0, -half], [half, y0, -half], [half, y0, half], [-half, y0, half]];
  for (let k = 0; k < 4; k++) { const p = b[k], q = b[(k + 1) % 4]; out.push(p[0], p[1], p[2], part, q[0], q[1], q[2], part, 0, y1, 0, part); }
}
const TREE: number[] = [];
box(TREE, -0.07, -0.25, -0.07, 0.07, 0.45, 0.07, 1);
pyramid(TREE, 0.3, 1.15, 0.5, 0);
pyramid(TREE, 0.75, 1.6, 0.36, 0);
const HUTM: number[] = [];
box(HUTM, -0.42, -0.35, -0.42, 0.42, 0.5, 0.42, 1);
pyramid(HUTM, 0.5, 1.05, 0.6, 0);
box(HUTM, -0.1, 0, 0.42, 0.1, 0.32, 0.45, 2);
/** A long gabled roof: two slopes meeting at a ridge along x, and the two ends. */
function gable(out: number[], x0: number, x1: number, y0: number, y1: number, half: number, part: number) {
  const A = [x0, y0, -half], B = [x1, y0, -half], C = [x1, y0, half], D = [x0, y0, half], R0 = [x0, y1, 0], R1 = [x1, y1, 0];
  for (const t of [[A, B, R1], [A, R1, R0], [C, D, R0], [C, R0, R1], [D, A, R0], [B, C, R1]]) for (const p of t) out.push(p[0], p[1], p[2], part);
}
const HALLM: number[] = [];
box(HALLM, -0.8, -0.35, -0.48, 0.8, 0.62, 0.48, 1);
gable(HALLM, -0.95, 0.95, 0.62, 1.3, 0.68, 0);
box(HALLM, -0.13, 0, 0.48, 0.13, 0.4, 0.51, 2);
// One tile of palisade: four posts of two heights, so a row of them reads as stakes from any side.
const STAKEM: number[] = [];
box(STAKEM, -0.5, -0.4, -0.5, 0, 0.8, 0, 1);
box(STAKEM, 0, -0.4, -0.5, 0.5, 0.68, 0, 0);
box(STAKEM, -0.5, -0.4, 0, 0, 0.68, 0.5, 0);
box(STAKEM, 0, -0.4, 0, 0.5, 0.8, 0.5, 1);
const PERSON: number[] = [];
box(PERSON, -0.17, 0, -0.11, 0.17, 0.52, 0.11, 0);
box(PERSON, -0.13, 0.52, -0.12, 0.13, 0.76, 0.12, 1);
box(PERSON, -0.145, 0.7, -0.135, 0.145, 0.82, 0.135, 2);
const BEAST: number[] = [];
box(BEAST, -0.3, 0.2, -0.12, 0.3, 0.48, 0.12, 0);
box(BEAST, 0.24, 0.38, -0.09, 0.44, 0.64, 0.09, 1);
box(BEAST, -0.26, 0, -0.1, -0.18, 0.2, 0.1, 2);
box(BEAST, 0.18, 0, -0.1, 0.26, 0.2, 0.1, 2);

interface Prop { vao: WebGLVertexArrayObject; buf: WebGLBuffer; verts: number; data: Float32Array; n: number }

const hex = (s: string): V3 => [parseInt(s.slice(1, 3), 16) / 255, parseInt(s.slice(3, 5), 16) / 255, parseInt(s.slice(5, 7), 16) / 255];
const SKIN = ['#f1cfa6', '#dba878', '#b47d4e', '#7b4f2e'].map(hex);
const HAIR = ['#1d1a18', '#5a3a20', '#a2562a', '#d9b25a'].map(hex);
const GREY = hex('#c9c9cf');
const LEAVES = ['#2f6b33', '#3a7a38', '#4a8434'].map(hex);
const PINE = hex('#235a3c');
const AUTUMN = ['#c8792b', '#b5522a', '#d3a03a'].map(hex);
const BARE = hex('#6f6456');
const TRUNK = hex('#5a4026');

export class View3D {
  yaw = 0;
  pitch = 0.62;
  private gl: WebGL2RenderingContext;
  private octx: CanvasRenderingContext2D;
  private lit: WebGLProgram;
  private prop: WebGLProgram;
  private water: WebGLProgram;
  private terrainVao: WebGLVertexArrayObject | null = null;
  private terrainPos: WebGLBuffer | null = null;
  private terrainCol: WebGLBuffer | null = null;
  private terrainIdx: WebGLBuffer | null = null;
  private indexCount = 0;
  private waterVao: WebGLVertexArrayObject | null = null;
  private waterBuf: WebGLBuffer | null = null;
  private hts = new Float32Array(0);
  private cols = new Uint8Array(0);
  private trees: Prop;
  private huts: Prop;
  private halls: Prop;
  private stakes: Prop;
  private wallsFor: unknown = null;
  private people: Prop;
  private beasts: Prop;
  private tribeRgb: V3[] = [];
  private builtFor: unknown = null;
  private layersFor: unknown = null;
  private structsFor: unknown = null;
  private seasonFor = -1;
  private vp = new Float32Array(16);
  private eye: V3 = [0, 0, 0];
  private fwd: V3 = [0, 0, -1];
  private right: V3 = [1, 0, 0];
  private up: V3 = [0, 1, 0];
  private dist = 50;
  private light = { sun: [0.4, 0.8, 0.4] as V3, sunCol: [1, 1, 1] as V3, amb: [0.4, 0.4, 0.5] as V3, sky: [0.6, 0.75, 0.9] as V3, night: 0 };

  constructor(private canvas: HTMLCanvasElement, private overlay: HTMLCanvasElement, private host: Renderer) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false });
    if (!gl) throw new Error('WebGL2 is not available');
    this.gl = gl;
    this.octx = overlay.getContext('2d')!;
    this.lit = compile(gl, TERRAIN_VS, LIT_FS.replace('flat in vec3 vC', 'in vec3 vC'));
    this.prop = compile(gl, PROP_VS, LIT_FS);
    this.water = compile(gl, WATER_VS, WATER_FS);
    this.trees = this.makeProp(TREE);
    this.huts = this.makeProp(HUTM);
    this.halls = this.makeProp(HALLM);
    this.stakes = this.makeProp(STAKEM);
    this.people = this.makeProp(PERSON);
    this.beasts = this.makeProp(BEAST);
    // Settlement colours, read back from the same CSS colours the 2D sprites use.
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    const cx = c.getContext('2d', { willReadFrequently: true })!;
    for (const col of TRIBE) { cx.fillStyle = col; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; this.tribeRgb.push([d[0] / 255, d[1] / 255, d[2] / 255]); }
    this.resize();
  }

  resize() {
    const dpr = pixelRatio();
    for (const c of [this.canvas, this.overlay]) {
      c.width = Math.max(1, Math.floor(c.clientWidth * dpr));
      c.height = Math.max(1, Math.floor(c.clientHeight * dpr));
    }
  }

  private makeProp(mesh: number[]): Prop {
    const gl = this.gl;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    const vb = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(mesh), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 16, 12);
    const buf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    const st = INST * 4;
    const at = (loc: number, size: number, off: number) => { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, st, off * 4); gl.vertexAttribDivisor(loc, 1); };
    at(2, 4, 0); at(3, 3, 4); at(4, 3, 7); at(5, 3, 10);
    gl.bindVertexArray(null);
    return { vao, buf, verts: mesh.length / 4, data: new Float32Array(INST * 256), n: 0 };
  }

  private put(p: Prop, x: number, y: number, z: number, s: number, a: V3, b: V3, c: V3) {
    if ((p.n + 1) * INST > p.data.length) { const d = new Float32Array(p.data.length * 2); d.set(p.data); p.data = d; }
    const o = p.n++ * INST;
    const d = p.data;
    d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = s;
    d[o + 4] = a[0]; d[o + 5] = a[1]; d[o + 6] = a[2];
    d[o + 7] = b[0]; d[o + 8] = b[1]; d[o + 9] = b[2];
    d[o + 10] = c[0]; d[o + 11] = c[1]; d[o + 12] = c[2];
  }

  private upload(p: Prop, usage: number) {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, p.buf);
    gl.bufferData(gl.ARRAY_BUFFER, p.data.subarray(0, p.n * INST), usage);
  }

  // ---------- geometry from the world ----------
  /** Height of the ground, in tiles, at a world position (tile x covers x..x+1). */
  heightAt(wx: number, wz: number): number {
    const v = this.host.view;
    if (!v || this.hts.length === 0) return 0;
    const x = Math.min(v.w - 0.001, Math.max(0, wx)), y = Math.min(v.h - 0.001, Math.max(0, wz));
    const x0 = Math.floor(x), y0 = Math.floor(y), tx = x - x0, ty = y - y0;
    const cw = v.w + 1;
    const i = y0 * cw + x0;
    const a = this.hts[i], b = this.hts[i + 1], c = this.hts[i + cw], d = this.hts[i + cw + 1];
    return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
  }

  private buildTerrain() {
    const v = this.host.view!;
    const gl = this.gl;
    const { w, h, elev, biome } = v;
    const sea = v.seaLevel;
    // Height of each tile, straight from the elevation layer the simulation uses.
    const tile = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const e = elev[i];
      let ht = e > sea ? 0.12 + Math.pow((e - sea) / (1 - sea), 1.6) * HEIGHT : (e - sea) * 14 - 0.3;
      if (biome[i] === Biome.River || biome[i] === Biome.Lake) ht = Math.max(0.03, ht - 0.2);
      else if (biome[i] > Biome.River && ht < 0.12) ht = 0.12;
      tile[i] = ht;
    }
    // Corner heights: the mean of the tiles that meet there. A corner on the sea stays under the surface and a
    // corner on fresh water sits at the water, so shores slope into the water instead of water climbing the bank.
    const cw = w + 1;
    this.hts = new Float32Array(cw * (h + 1));
    for (let cy = 0; cy <= h; cy++) for (let cx = 0; cx <= w; cx++) {
      let sum = 0, n = 0, ocean = false, fresh = Infinity;
      for (let ty = cy - 1; ty <= cy; ty++) for (let tx = cx - 1; tx <= cx; tx++) {
        if (tx < 0 || ty < 0 || tx >= w || ty >= h) continue;
        const j = ty * w + tx;
        sum += tile[j]; n++;
        if (biome[j] <= Biome.Ocean) ocean = true;
        else if (biome[j] <= Biome.River && tile[j] < fresh) fresh = tile[j];
      }
      let ht = sum / n;
      if (ocean) ht = Math.min(ht, -0.08);
      else if (fresh < ht) ht = fresh;
      this.hts[cy * cw + cx] = ht;
    }
    const pos = new Float32Array(w * h * 12);
    const idx = new Uint32Array(w * h * 6);
    let o = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, p = i * 12, c = y * cw + x;
      const a = this.hts[c], b = this.hts[c + 1], d = this.hts[c + cw], e = this.hts[c + cw + 1];
      pos[p] = x; pos[p + 1] = a; pos[p + 2] = y;
      pos[p + 3] = x + 1; pos[p + 4] = b; pos[p + 5] = y;
      pos[p + 6] = x; pos[p + 7] = d; pos[p + 8] = y + 1;
      pos[p + 9] = x + 1; pos[p + 10] = e; pos[p + 11] = y + 1;
      const q = i * 4;
      // Split each square along the flatter diagonal, so ridges and valleys keep their line.
      if (Math.abs(a - e) <= Math.abs(b - d)) { idx[o++] = q; idx[o++] = q + 2; idx[o++] = q + 3; idx[o++] = q; idx[o++] = q + 3; idx[o++] = q + 1; }
      else { idx[o++] = q; idx[o++] = q + 2; idx[o++] = q + 1; idx[o++] = q + 1; idx[o++] = q + 2; idx[o++] = q + 3; }
    }
    this.indexCount = idx.length;
    if (!this.terrainVao) {
      this.terrainVao = gl.createVertexArray();
      this.terrainPos = gl.createBuffer();
      this.terrainCol = gl.createBuffer();
      this.terrainIdx = gl.createBuffer();
    }
    gl.bindVertexArray(this.terrainVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.terrainPos);
    gl.bufferData(gl.ARRAY_BUFFER, pos, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    this.cols = new Uint8Array(w * h * 12);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.terrainCol);
    gl.bufferData(gl.ARRAY_BUFFER, this.cols, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.UNSIGNED_BYTE, true, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.terrainIdx);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    // Sea surface: one sheet at height zero, far wider than the map.
    if (!this.waterVao) { this.waterVao = gl.createVertexArray(); this.waterBuf = gl.createBuffer(); }
    gl.bindVertexArray(this.waterVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.waterBuf);
    const m = 600;
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-m, 0, -m, w + m, 0, -m, w + m, 0, h + m, -m, 0, -m, w + m, 0, h + m, -m, 0, h + m]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
  }

  /** Ground colours and trees, from biome, food, wood, farm and the season's temperature. */
  private buildSurface() {
    const v = this.host.view!;
    const gl = this.gl;
    const { w, h, biome, elev, moist, temp, seed } = v;
    const P = PALETTE;
    const season = this.host.season;
    const cols = this.cols;
    this.trees.n = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const b = biome[i];
      const n = hash2(seed + 5, x, y);
      let c: number[];
      let land = false;
      if (b <= Biome.Ocean) {
        const depth = (v.seaLevel - elev[i]) / v.seaLevel;
        c = P.WATER[Math.max(0, Math.min(8, Math.floor(8.6 - depth * 11)))];
      } else if (b <= Biome.River) c = P.FRESH[2 + (n > 0.5 ? 1 : 0)];
      else {
        land = true;
        const level = v.food[i];
        const k = 1 + Math.min(2, Math.floor(n * 3));
        if (v.farm[i] === 1) c = level === 0 ? P.SOIL[k - 1] : level === 1 ? P.SPROUT[k - 1] : P.CROP[k - 1];
        else {
          let rmp = P.LAND[b];
          if (b === Biome.Grass && moist[i] < 0.44) rmp = P.MEADOW;
          if ((b === Biome.Grass || b === Biome.Forest) && level === 0) rmp = P.DIRT;
          if (level === 3 && b >= Biome.Grass && b <= Biome.Hill) rmp = n < 0.55 ? P.DRY : P.DIRT;
          c = rmp[k];
        }
      }
      let r = c[0], g = c[1], bl = c[2];
      // Snow lies where the season's temperature is below the point at which the simulation harms people outdoors.
      const cold = seasonalTemp(temp[i], season) < 0.25;
      if (land && cold && b !== Biome.Snow) { const k = b >= Biome.Mountain ? 0.75 : 0.55 + 0.2 * n; r += (236 - r) * k; g += (240 - g) * k; bl += (248 - bl) * k; }
      for (let k = i * 12; k < i * 12 + 12; k += 3) { cols[k] = r; cols[k + 1] = g; cols[k + 2] = bl; }

      const wood = v.wood[i];
      if (wood === 0 || (b !== Biome.Forest && b !== Biome.Hill)) continue;
      const hs = hash2(seed + 131, x, y);
      if (b === Biome.Hill && hs > 0.5) continue;
      const pine = temp[i] + (hs - 0.5) * 0.15 < 0.42;
      let leaf: V3 = pine ? PINE : LEAVES[Math.floor(hs * 2.99)];
      if (!pine && season === 2) leaf = AUTUMN[Math.floor(hs * 2.99)];
      if (!pine && season === 3) leaf = BARE;
      if (cold) leaf = [leaf[0] * 0.5 + 0.47, leaf[1] * 0.5 + 0.48, leaf[2] * 0.5 + 0.5];
      const size = b === Biome.Hill ? 0.5 : (wood === 1 ? 0.55 : wood === 2 ? 0.85 : 1.05) * (0.85 + 0.3 * hash2(seed + 137, x, y));
      const jx = (hs - 0.5) * 0.5, jz = (hash2(seed + 139, x, y) - 0.5) * 0.5;
      this.put(this.trees, x + 0.5 + jx, this.heightAt(x + 0.5 + jx, y + 0.5 + jz), y + 0.5 + jz, size, leaf, TRUNK, leaf);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.terrainCol);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, cols);
    this.upload(this.trees, gl.DYNAMIC_DRAW);
  }

  /** The palisades, tile by tile from the simulation's wall layer: full stakes where they stand, a peg where one is only marked out. */
  private buildWalls() {
    const v = this.host.view;
    this.stakes.n = 0;
    if (!v) return;
    const dark: V3 = [0.36, 0.26, 0.15], light: V3 = [0.47, 0.35, 0.21], peg: V3 = [0.86, 0.78, 0.6];
    for (const k of this.host.walls) {
      const i = k >> 2, kind = k & 3;
      if (kind === 3) continue; // a gate is the gap itself
      const x = (i % v.w) + 0.5, z = ((i / v.w) | 0) + 0.5;
      if (kind === 1) this.put(this.stakes, x, this.heightAt(x, z), z, 1, dark, light, light);
      else this.put(this.stakes, x, this.heightAt(x, z), z, 0.22, peg, peg, peg);
    }
    this.upload(this.stakes, this.gl.DYNAMIC_DRAW);
  }

  private buildHuts() {
    this.huts.n = 0;
    this.halls.n = 0;
    const thatch: V3 = [0.8, 0.67, 0.36], wall: V3 = [0.54, 0.42, 0.27], door: V3 = [1, 0.82, 0.45];
    for (const s of this.host.structs) {
      const t = this.tribeRgb[tribeIndex(s.settlement)] ?? thatch;
      const roof: V3 = s.settlement < 0 ? thatch : [thatch[0] * 0.5 + t[0] * 0.5, thatch[1] * 0.5 + t[1] * 0.5, thatch[2] * 0.5 + t[2] * 0.5];
      // A hall being raised is drawn small and bare; a house is the hut drawn larger.
      if (s.kind === 2) this.put(this.halls, s.x + 0.5, this.heightAt(s.x + 0.5, s.y + 0.5), s.y + 0.5, s.raising ? 0.6 : 1.25, s.raising ? wall : roof, wall, s.raising ? wall : door);
      else this.put(this.huts, s.x + 0.5, this.heightAt(s.x + 0.5, s.y + 0.5), s.y + 0.5, s.kind === 1 ? 1.55 : 1.15, roof, wall, door);
    }
    this.upload(this.huts, this.gl.DYNAMIC_DRAW);
    this.upload(this.halls, this.gl.DYNAMIC_DRAW);
  }

  // ---------- camera ----------
  private camera() {
    const h = this.host;
    const H = this.canvas.height;
    this.dist = H / (TS * h.cam.zoom) / (2 * Math.tan(FOVY / 2));
    const tx = h.cam.x / TS, tz = h.cam.y / TS;
    const ty = Math.max(0, this.heightAt(tx, tz));
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    this.eye = [tx + this.dist * cp * Math.sin(this.yaw), ty + this.dist * sp, tz + this.dist * cp * Math.cos(this.yaw)];
    this.fwd = norm(sub([tx, ty, tz], this.eye));
    this.right = norm(cross(this.fwd, [0, 1, 0]));
    this.up = cross(this.right, this.fwd);
    const proj = new Float32Array(16), view = new Float32Array(16);
    perspective(proj, FOVY, this.canvas.width / H, Math.max(0.3, this.dist * 0.05), this.dist * 6 + 400);
    lookAt(view, this.eye, this.fwd, this.right, this.up);
    mul(this.vp, proj, view);
  }

  /** World point to canvas pixels. z is the distance in front of the camera (<= 0 means behind). */
  project(x: number, y: number, z: number): V3 {
    const m = this.vp;
    const cw = m[3] * x + m[7] * y + m[11] * z + m[15];
    if (cw <= 0.001) return [0, 0, -1];
    const cx = (m[0] * x + m[4] * y + m[8] * z + m[12]) / cw, cy = (m[1] * x + m[5] * y + m[9] * z + m[13]) / cw;
    return [(cx * 0.5 + 0.5) * this.canvas.width, (0.5 - cy * 0.5) * this.canvas.height, cw];
  }

  /** The tile under a screen position: walk the view ray until it meets the ground or the sea. */
  screenToTile(sx: number, sy: number): [number, number] {
    const dpr = pixelRatio();
    const W = this.canvas.width, H = this.canvas.height;
    const nx = ((sx * dpr) / W) * 2 - 1, ny = 1 - ((sy * dpr) / H) * 2;
    const th = Math.tan(FOVY / 2);
    const d = norm([
      this.fwd[0] + this.right[0] * nx * th * (W / H) + this.up[0] * ny * th,
      this.fwd[1] + this.right[1] * nx * th * (W / H) + this.up[1] * ny * th,
      this.fwd[2] + this.right[2] * nx * th * (W / H) + this.up[2] * ny * th,
    ]);
    const max = this.dist * 6 + 200;
    for (let t = 0; t < max; t += 0.35) {
      const x = this.eye[0] + d[0] * t, y = this.eye[1] + d[1] * t, z = this.eye[2] + d[2] * t;
      if (y <= Math.max(0, this.heightAt(x, z))) return [Math.floor(x), Math.floor(z)];
    }
    return [-1, -1];
  }

  /** The person drawn closest to a screen position, or -1. */
  pickAt(sx: number, sy: number): number {
    const dpr = pixelRatio();
    const px = sx * dpr, py = sy * dpr;
    const a = this.host.agents;
    let best = -1;
    let bd = (22 * dpr) ** 2;
    for (let k = 0; k < this.host.n; k++) {
      const o = k * AGENT_STRIDE;
      if (a[o + 3] === 0) continue;
      const p = this.host.pos.get(a[o]);
      const x = p ? p.x : a[o + 1], y = p ? p.y : a[o + 2];
      const s = this.project(x + 0.5, this.heightAt(x + 0.5, y + 0.5) + 0.5, y + 0.5);
      if (s[2] <= 0) continue;
      const d = (s[0] - px) ** 2 + (s[1] - py) ** 2;
      if (d < bd) { bd = d; best = a[o]; }
    }
    return best;
  }

  pan(dx: number, dy: number) {
    const h = this.host;
    const dpr = pixelRatio();
    const k = dpr / h.cam.zoom; // world pixels per screen pixel at the point being looked at
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw), rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
    const f = (dy * k) / Math.max(0.3, Math.sin(this.pitch));
    h.cam.x += -rx * dx * k + fx * f;
    h.cam.y += -rz * dx * k + fz * f;
  }

  orbit(dx: number, dy: number) {
    this.yaw -= dx * 0.006;
    this.pitch = Math.min(1.5, Math.max(0.22, this.pitch + dy * 0.005));
  }

  // ---------- lighting from the simulated time of day ----------
  private lighting() {
    const h = this.host;
    // At very high speeds the day flickers past, so hold the light at noon rather than strobe.
    const tod = h.tps > 80 ? 0.46 : h.tod;
    const p = (tod - 0.2) / 0.52; // 0 at dawn, 1 at dusk
    const day = p > 0 && p < 1;
    const elevn = day ? Math.sin(Math.PI * p) : 0;
    const night = 1 - Math.min(1, elevn * 3.5);
    const L = this.light;
    L.night = night;
    L.sun = day ? norm([Math.cos(Math.PI * p) * 0.9, 0.25 + elevn * 0.9, 0.35]) : norm([0.3, 0.8, -0.3]);
    const warm = day ? 1 - Math.min(1, elevn * 2.2) : 0;
    const mix3 = (a: V3, b: V3, k: number): V3 => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
    L.sunCol = mix3(mix3([1.0, 0.96, 0.86], [1.0, 0.62, 0.36], warm), [0.24, 0.3, 0.48], night);
    L.amb = mix3([0.46, 0.5, 0.58], [0.2, 0.24, 0.4], night);
    L.sky = mix3(mix3([0.6, 0.76, 0.92], [0.9, 0.62, 0.45], warm * 0.8), [0.05, 0.08, 0.18], night);
    if (h.season === 3 && night < 0.5) L.sky = mix3(L.sky, [0.78, 0.82, 0.88], 0.5);
  }

  private uniforms(p: WebGLProgram) {
    const gl = this.gl;
    const L = this.light;
    gl.useProgram(p);
    gl.uniformMatrix4fv(gl.getUniformLocation(p, 'uVP'), false, this.vp);
    gl.uniform3fv(gl.getUniformLocation(p, 'uCam'), this.eye);
    gl.uniform3fv(gl.getUniformLocation(p, 'uSun'), L.sun);
    gl.uniform3fv(gl.getUniformLocation(p, 'uSunCol'), L.sunCol);
    gl.uniform3fv(gl.getUniformLocation(p, 'uAmb'), L.amb);
    gl.uniform3fv(gl.getUniformLocation(p, 'uFog'), L.sky);
    gl.uniform1f(gl.getUniformLocation(p, 'uFogK'), 0.55 / (this.dist * 4 + 120));
    gl.uniform1f(gl.getUniformLocation(p, 'uGlow'), 0);
  }

  private drawProp(p: Prop, grow: number, glow: number) {
    if (p.n === 0) return;
    const gl = this.gl;
    gl.uniform1f(gl.getUniformLocation(this.prop, 'uGrow'), grow);
    gl.uniform1f(gl.getUniformLocation(this.prop, 'uGlow'), glow);
    gl.bindVertexArray(p.vao);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, p.verts, p.n);
  }

  // ---------- frame ----------
  draw(dt: number) {
    const h = this.host;
    const gl = this.gl;
    const v = h.view;
    h.time += dt;
    if (this.canvas.width !== Math.floor(this.canvas.clientWidth * (pixelRatio()))) this.resize();
    const W = this.canvas.width, H = this.canvas.height;
    this.lighting();
    gl.viewport(0, 0, W, H);
    gl.clearColor(this.light.sky[0], this.light.sky[1], this.light.sky[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const o = this.octx;
    o.clearRect(0, 0, W, H);
    if (!v) return;

    if (this.builtFor !== v.elev) { this.buildTerrain(); this.builtFor = v.elev; this.layersFor = null; this.structsFor = null; }
    if (this.layersFor !== v.food || this.seasonFor !== h.season) { this.buildSurface(); this.layersFor = v.food; this.seasonFor = h.season; }
    if (this.structsFor !== h.structs) { this.buildHuts(); this.structsFor = h.structs; this.wallsFor = null; }
    if (this.wallsFor !== h.walls) { this.buildWalls(); this.wallsFor = h.walls; }

    // Smooth movement between simulation frames, exactly as the 2D view does.
    const lerpK = 1 - Math.exp(-dt * Math.min(60, Math.max(7, h.tps * 1.4)));
    const a = h.agents;
    this.people.n = 0;
    const marks: { x: number; y: number; z: number; flags: number; sel: boolean }[] = [];
    for (let k = 0; k < h.n; k++) {
      const q = k * AGENT_STRIDE;
      const id = a[q], x = a[q + 1], y = a[q + 2];
      let p = h.pos.get(id);
      if (!p) { p = { x, y, tick: h.frameNo, moving: false }; h.pos.set(id, p); }
      else {
        const dx = x - p.x, dy = y - p.y;
        if (dx > 4 || dx < -4 || dy > 4 || dy < -4) { p.x = x; p.y = y; } else { p.x += dx * lerpK; p.y += dy * lerpK; }
        p.moving = dx * dx + dy * dy > 0.01;
        p.tick = h.frameNo;
      }
      const stage = a[q + 3];
      if (stage === 0) continue; // infants are carried
      if (a[q + 7] === -1 && h.structAt.has(y * v.w + x) && id !== h.selectedId) continue; // asleep indoors
      const jx = (((id * 7) % 5) - 2) * 0.1, jz = (((id * 13) % 5) - 2) * 0.08;
      const gy = this.heightAt(p.x + 0.5 + jx, p.y + 0.5 + jz);
      const bob = p.moving ? Math.abs(Math.sin(h.time * 9 + id)) * 0.06 : 0;
      const tribe = this.tribeRgb[tribeIndex(a[q + 8])];
      const skin = SKIN[Math.min(3, Math.floor(a[q + 5] * 4))];
      const hair = stage === 3 ? GREY : HAIR[Math.min(3, Math.floor(a[q + 6] * 4))];
      const asleep = a[q + 7] === -1;
      this.put(this.people, p.x + 0.5 + jx, gy + bob, p.y + 0.5 + jz, (stage === 1 ? 0.62 : 1) * (asleep ? 0.55 : 1), tribe, skin, hair);
      if (a[q + 9] > 0 || id === h.selectedId) marks.push({ x: p.x + 0.5 + jx, y: gy, z: p.y + 0.5 + jz, flags: a[q + 9], sel: id === h.selectedId });
    }
    if (h.pos.size > h.n * 2 + 200) for (const [id, p] of h.pos) if (p.tick !== h.frameNo) h.pos.delete(id);
    const an = h.animals;
    this.beasts.n = 0;
    const hide: V3 = [0.69, 0.54, 0.35], head: V3 = [0.79, 0.65, 0.46], legs: V3 = [0.5, 0.38, 0.24];
    for (let k = 0; k < h.na; k++) {
      const id = an[k * 3], x = an[k * 3 + 1], y = an[k * 3 + 2];
      let p = h.apos.get(id);
      if (!p) { p = { x, y, tick: h.frameNo, flip: false }; h.apos.set(id, p); }
      else {
        const dx = x - p.x, dy = y - p.y;
        if (dx > 4 || dx < -4 || dy > 4 || dy < -4) { p.x = x; p.y = y; } else { p.x += dx * lerpK; p.y += dy * lerpK; }
        p.tick = h.frameNo;
      }
      const ax = p.x + 0.5 + (((id * 5) % 5) - 2) * 0.12, az = p.y + 0.5 + (((id * 3) % 5) - 2) * 0.1;
      this.put(this.beasts, ax, this.heightAt(ax, az), az, 0.9, hide, head, legs);
    }
    if (h.apos.size > h.na * 2 + 200) for (const [id, p] of h.apos) if (p.tick !== h.frameNo) h.apos.delete(id);

    // Follow the selected person.
    if (h.follow && h.selectedId >= 0) {
      const p = h.pos.get(h.selectedId);
      if (p) { const k = Math.min(1, dt * 5); h.cam.x += ((p.x + 0.5) * TS - h.cam.x) * k; h.cam.y += ((p.y + 0.5) * TS - h.cam.y) * k; }
    }
    this.camera();

    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    this.uniforms(this.lit);
    gl.bindVertexArray(this.terrainVao);
    gl.drawElements(gl.TRIANGLES, this.indexCount, gl.UNSIGNED_INT, 0);
    this.uniforms(this.prop);
    // People and animals are drawn a little larger from far away, so a village still reads as people.
    const grow = Math.min(2.4, Math.max(1, this.dist / 60));
    this.drawProp(this.trees, 1, 0);
    this.drawProp(this.stakes, 1, 0);
    this.drawProp(this.huts, Math.min(1.8, Math.max(1, this.dist / 110)), this.light.night);
    this.drawProp(this.halls, Math.min(1.8, Math.max(1, this.dist / 110)), this.light.night);
    this.upload(this.people, gl.STREAM_DRAW);
    this.drawProp(this.people, grow, 0);
    this.upload(this.beasts, gl.STREAM_DRAW);
    this.drawProp(this.beasts, Math.min(1.7, Math.max(1, this.dist / 90)), 0);
    this.uniforms(this.water);
    gl.uniform1f(gl.getUniformLocation(this.water, 'uT'), h.time);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.bindVertexArray(this.waterVao);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.depthMask(true);
    gl.bindVertexArray(null);

    this.drawOverlay(dt, marks, grow);
  }

  /** A circle of `r` tiles lying on the ground, as a screen path. */
  private ring(cx: number, cz: number, r: number): boolean {
    const o = this.octx;
    let started = false;
    o.beginPath();
    for (let k = 0; k <= 40; k++) {
      const t = (k / 40) * Math.PI * 2;
      const x = cx + Math.cos(t) * r, z = cz + Math.sin(t) * r;
      const s = this.project(x, Math.max(0, this.heightAt(x, z)) + 0.08, z);
      if (s[2] <= 0) continue;
      if (started) o.lineTo(s[0], s[1]); else { o.moveTo(s[0], s[1]); started = true; }
    }
    return started;
  }

  private drawOverlay(dt: number, marks: { x: number; y: number; z: number; flags: number; sel: boolean }[], grow: number) {
    const h = this.host;
    const o = this.octx;
    const dpr = pixelRatio();
    // Marks over heads: sick (green), waiting on a prayer (gold), a prophet (gold ring); a ring under the selected person.
    for (const m of marks) {
      if (m.sel) { o.strokeStyle = 'rgba(255,240,170,0.95)'; o.lineWidth = 2 * dpr; if (this.ring(m.x, m.z, 0.55 * grow)) o.stroke(); }
      if (m.flags === 0) continue;
      const s = this.project(m.x, m.y + 1.05 * grow, m.z);
      if (s[2] <= 0) continue;
      const u = Math.max(2 * dpr, (this.canvas.height / s[2]) * 0.12 * grow);
      if (m.flags & 1) { o.fillStyle = '#b4e66e'; o.fillRect(s[0] - u / 2, s[1] - u / 2, u, u); }
      if (m.flags & 2) { o.fillStyle = '#ffe08a'; o.fillRect(s[0] - u / 2, s[1] - u * (m.flags & 1 ? 2.6 : 1.2), u, u * 1.8); }
      if (m.flags & 4) { o.fillStyle = '#ff5a4a'; o.fillRect(s[0] - u * 1.5, s[1] - u * 0.5, u * 3, u); o.fillRect(s[0] - u * 0.5, s[1] - u * 1.5, u, u * 3); }
      if (m.flags & 8) { o.strokeStyle = '#ffe08a'; o.lineWidth = Math.max(1.5 * dpr, u * 0.45); o.beginPath(); o.ellipse(s[0], s[1] - u * 1.4, u * 1.9, u * 0.75, 0, 0, Math.PI * 2); o.stroke(); }
      // Leads a settlement: a pale band with three points. Held captive: a grey bar.
      if (m.flags & 32) { o.fillStyle = '#f2f4fa'; o.fillRect(s[0] - u * 1.3, s[1] - u * 0.2, u * 2.6, u * 0.5); for (const k of [-1.3, -0.25, 0.8]) o.fillRect(s[0] + u * k, s[1] - u * 0.8, u * 0.5, u * 0.6); }
      if (m.flags & 16) { o.fillStyle = '#a3a5ae'; o.fillRect(s[0] - u * 1.3, s[1] + u * 0.7, u * 2.6, u * 0.45); }
    }
    // Effects of god powers and life events.
    for (let i = h.effects.length - 1; i >= 0; i--) {
      const e = h.effects[i];
      e.age += dt;
      if (e.age >= e.life) { h.effects.splice(i, 1); continue; }
      const f = e.age / e.life;
      const col = h.effectColor(e.kind);
      if (e.r > 0) {
        o.strokeStyle = `rgba(${col},${(1 - f).toFixed(3)})`;
        o.fillStyle = `rgba(${col},${((1 - f) * (e.kind === 'meteor' ? 0.6 : 0.22)).toFixed(3)})`;
        o.lineWidth = 3 * dpr;
        if (this.ring(e.x + 0.5, e.y + 0.5, (e.r + 0.5) * (0.25 + 0.75 * f))) { o.closePath(); o.fill(); o.stroke(); }
        if (e.kind === 'smite' || e.kind === 'meteor') {
          const s = this.project(e.x + 0.5, Math.max(0, this.heightAt(e.x + 0.5, e.y + 0.5)), e.y + 0.5);
          if (s[2] > 0 && f < 0.4) {
            o.strokeStyle = `rgba(255,255,255,${(1 - f * 2.5).toFixed(3)})`;
            o.lineWidth = (e.kind === 'meteor' ? 7 : 3) * dpr;
            o.beginPath(); o.moveTo(s[0], s[1]);
            let bx = s[0], by = s[1];
            for (let k = 0; k < 9; k++) { bx += e.kind === 'meteor' ? 26 * dpr : (((k * 37 + (e.x | 0) * 13) % 9) - 4) * 4 * dpr; by -= this.canvas.height / 9; o.lineTo(bx, by); }
            o.stroke();
          }
        }
      } else if (this.dist < 90) {
        const s = this.project(e.x + 0.5, this.heightAt(e.x + 0.5, e.y + 0.5) + 1.2 + f * 1.4, e.y + 0.5);
        if (s[2] <= 0) continue;
        const px = Math.max(2, (this.canvas.height / s[2]) * 0.09);
        o.fillStyle = `rgba(${col},${(1 - f * f).toFixed(3)})`;
        o.fillRect(s[0] - px / 2, s[1] - px * 1.5, px, px * 3);
        o.fillRect(s[0] - px * 1.5, s[1] - px / 2 - (e.kind === 'death' ? px * 0.5 : 0), px * 3, px);
      }
    }
    // Settlement names.
    if (h.showLabels && h.cam.zoom >= 0.45 && h.cam.zoom <= 9) {
      const fs = Math.round(Math.min(26, Math.max(12, 9 + h.cam.zoom * 3)) * dpr * 0.8);
      o.font = `600 ${fs}px Inter, "Segoe UI", system-ui, sans-serif`;
      o.textAlign = 'center';
      for (const s of h.settlements) {
        const p = this.project(s.x + 0.5, this.heightAt(s.x + 0.5, s.y + 0.5) + 3.2, s.y + 0.5);
        if (p[2] <= 0 || p[0] < -200 || p[0] > this.canvas.width + 200) continue;
        const label = `${h.warIds.has(s.id) ? '⚔ ' : ''}${s.name} · ${s.pop}`;
        o.lineWidth = 4;
        o.strokeStyle = 'rgba(12,14,28,0.75)';
        o.strokeText(label, p[0], p[1]);
        o.fillStyle = TRIBE[tribeIndex(s.id)];
        o.fillText(label, p[0], p[1]);
      }
    }
    // Tool cursor, laid on the ground.
    if (h.cursor && h.cursor.x >= 0) {
      o.strokeStyle = h.cursor.color;
      o.lineWidth = 2 * dpr;
      o.setLineDash([6 * dpr, 5 * dpr]);
      if (this.ring(h.cursor.x + 0.5, h.cursor.y + 0.5, h.cursor.r + 0.5)) o.stroke();
      o.setLineDash([]);
    }
  }
}
