import { MOVE_COST, World } from '../world/world';

const DX = [1, -1, 0, 0, 1, 1, -1, -1];
const DY = [0, 0, 1, -1, 1, -1, 1, -1];

/** Node-capped A* with reusable scratch buffers. Returns the path reversed (last element = next step). */
export class Pathfinder {
  private g: Float32Array;
  private from: Int32Array;
  private seen: Uint32Array;
  private closed: Uint32Array;
  private stamp = 0;
  private heap: Int32Array;
  private heapF: Float32Array;
  private hn = 0;

  constructor(n: number) {
    this.g = new Float32Array(n);
    this.from = new Int32Array(n);
    this.seen = new Uint32Array(n);
    this.closed = new Uint32Array(n);
    this.heap = new Int32Array(32768);
    this.heapF = new Float32Array(32768);
  }

  private push(i: number, f: number) {
    if (this.hn >= this.heap.length) return;
    let c = this.hn++;
    const { heap, heapF } = this;
    while (c > 0) {
      const p = (c - 1) >> 1;
      if (heapF[p] <= f) break;
      heap[c] = heap[p]; heapF[c] = heapF[p];
      c = p;
    }
    heap[c] = i; heapF[c] = f;
  }

  private pop(): number {
    const { heap, heapF } = this;
    const top = heap[0];
    const n = --this.hn;
    if (n > 0) {
      const li = heap[n];
      const lf = heapF[n];
      let c = 0;
      for (;;) {
        let k = c * 2 + 1;
        if (k >= n) break;
        if (k + 1 < n && heapF[k + 1] < heapF[k]) k++;
        if (heapF[k] >= lf) break;
        heap[c] = heap[k]; heapF[c] = heapF[k];
        c = k;
      }
      heap[c] = li; heapF[c] = lf;
    }
    return top;
  }

  /**
   * Path from start to goal. If the node budget runs out, returns a path to the explored tile closest to the goal.
   * Empty array = already there or unreachable. `shut` lists the palisades (as enc values) this walker may not enter.
   */
  find(world: World, start: number, goal: number, maxNodes: number, shut: Set<number> | null = null): number[] {
    if (start === goal) return [];
    const { w, h, biome, landId, wall, enc } = world;
    if (!landId[goal] || landId[start] !== landId[goal]) return [];
    const stamp = ++this.stamp;
    const { g, from, seen, closed } = this;
    const gx = goal % w;
    const gy = (goal / w) | 0;
    this.hn = 0;
    g[start] = 0; from[start] = -1; seen[start] = stamp;
    this.push(start, 0);
    let best = start;
    let bestH = Infinity;
    let expanded = 0;
    let found = false;
    while (this.hn > 0) {
      const i = this.pop();
      if (closed[i] === stamp) continue;
      closed[i] = stamp;
      if (i === goal) { found = true; break; }
      const x = i % w;
      const y = (i / w) | 0;
      const ddx = x > gx ? x - gx : gx - x;
      const ddy = y > gy ? y - gy : gy - y;
      const hh = ddx > ddy ? ddx + 0.41 * ddy : ddy + 0.41 * ddx;
      if (hh < bestH) { bestH = hh; best = i; }
      if (++expanded > maxNodes) break;
      for (let d = 0; d < 8; d++) {
        const nx = x + DX[d];
        const ny = y + DY[d];
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        const c = MOVE_COST[biome[j]];
        if (c === 0 || closed[j] === stamp || wall[j] > 0) continue; // rock, water, or a palisade stake
        if (d >= 4 && (MOVE_COST[biome[y * w + nx]] === 0 || MOVE_COST[biome[ny * w + x]] === 0 || wall[y * w + nx] > 0 || wall[ny * w + x] > 0)) continue; // no corner cutting
        if (shut !== null && enc[j] > 0 && enc[j] !== enc[i] && shut.has(enc[j])) continue; // the gates of a settlement at war with theirs
        const ng = g[i] + (d >= 4 ? c * 1.41 : c);
        if (seen[j] === stamp && ng >= g[j]) continue;
        g[j] = ng; from[j] = i; seen[j] = stamp;
        const ex = nx > gx ? nx - gx : gx - nx;
        const ey = ny > gy ? ny - gy : gy - ny;
        this.push(j, ng + (ex > ey ? ex + 0.41 * ey : ey + 0.41 * ex));
      }
    }
    const end = found ? goal : best;
    const path: number[] = [];
    for (let i = end; i !== start && i >= 0; i = from[i]) path.push(i);
    return path;
  }
}
