// Rubik's Cube solver for make.fun: a Kociemba two-phase search written for this entry.
// Cubie moves are derived from the sticker geometry of the 3x3x3 cube, coordinate move
// tables and pruning tables are generated at startup, and the search budgets work in
// nodes (never wall-clock time) so two executions write identical answers.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
type V = [number, number, number];
const faceNormal: V[] = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];

function stickerPos(face: number, row: number, col: number): V {
  if (face === 0) return [col - 1, 1, row - 1];
  if (face === 1) return [1, 1 - row, 1 - col];
  if (face === 2) return [col - 1, 1 - row, 1];
  if (face === 3) return [col - 1, -1, 1 - row];
  if (face === 4) return [-1, 1 - row, col - 1];
  return [1 - col, 1 - row, -1];
}

const stickers: { p: V; n: V }[] = [];
const stickerIndex = new Map<string, number>();
for (let f = 0; f < 6; f++) {
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      const p = stickerPos(f, r, c);
      const n = faceNormal[f];
      stickerIndex.set(p.join(',') + '|' + n.join(','), stickers.length);
      stickers.push({ p, n });
    }
  }
}

function rotVec(v: V, a: V, dir: number): V {
  const cross: V = [a[1] * v[2] - a[2] * v[1], a[2] * v[0] - a[0] * v[2], a[0] * v[1] - a[1] * v[0]];
  const d = a[0] * v[0] + a[1] * v[1] + a[2] * v[2];
  return [dir * cross[0] + a[0] * d, dir * cross[1] + a[1] * d, dir * cross[2] + a[2] * d];
}

function permFromTransform(fn: (s: { p: V; n: V }) => { p: V; n: V } | null): number[] {
  const perm = new Array<number>(54);
  for (let i = 0; i < 54; i++) {
    const t = fn(stickers[i]);
    const s = t ?? stickers[i];
    perm[i] = stickerIndex.get(s.p.join(',') + '|' + s.n.join(','))!;
  }
  return perm;
}

// Face turns: move = face * 3 + power (0 clockwise, 1 half, 2 counter-clockwise).
const facePerm: number[][] = [];
for (let f = 0; f < 6; f++) {
  const n = faceNormal[f];
  const quarter = permFromTransform((s) =>
    s.p[0] * n[0] + s.p[1] * n[1] + s.p[2] * n[2] === 1
      ? { p: rotVec(s.p, n, -1), n: rotVec(s.n, n, -1) }
      : null,
  );
  const half = quarter.map((i) => quarter[i]);
  const ccw = quarter.map((i) => half[i]);
  facePerm.push(quarter, half, ccw);
}

function faceOfNormal(n: V): number {
  return faceNormal.findIndex((m) => m[0] === n[0] && m[1] === n[1] && m[2] === n[2]);
}
function idxOf(p: V, n: V): number {
  return stickerIndex.get(p.join(',') + '|' + n.join(','))!;
}

const cornerPos: V[] = [[1, 1, 1], [-1, 1, 1], [-1, 1, -1], [1, 1, -1], [1, -1, 1], [-1, -1, 1], [-1, -1, -1], [1, -1, -1]];
const cornerFacelets: number[][] = [];
const cornerColors: string[] = [];
for (const p of cornerPos) {
  const prim: V = [0, p[1], 0];
  const nx: V = [p[0], 0, 0];
  const nz: V = [0, 0, p[2]];
  const second = p[0] * p[1] * p[2] > 0 ? nx : nz;
  const third = second === nx ? nz : nx;
  const ns = [prim, second, third];
  cornerFacelets.push(ns.map((n) => idxOf(p, n)));
  cornerColors.push(ns.map((n) => FACES[faceOfNormal(n)]).join(''));
}

const edgePos: V[] = [[1, 1, 0], [0, 1, 1], [-1, 1, 0], [0, 1, -1], [1, -1, 0], [0, -1, 1], [-1, -1, 0], [0, -1, -1], [1, 0, 1], [-1, 0, 1], [-1, 0, -1], [1, 0, -1]];
const edgeFacelets: number[][] = [];
const edgeColors: string[] = [];
for (const p of edgePos) {
  let ns: V[];
  if (p[1] !== 0) {
    const prim: V = [0, p[1], 0];
    const other: V = p[0] !== 0 ? [p[0], 0, 0] : [0, 0, p[2]];
    ns = [prim, other];
  } else {
    const prim: V = [0, 0, p[2]];
    const other: V = [p[0], 0, 0];
    ns = [prim, other];
  }
  edgeFacelets.push(ns.map((n) => idxOf(p, n)));
  edgeColors.push(ns.map((n) => FACES[faceOfNormal(n)]).join(''));
}

type Cubie = { cp: number[]; co: number[]; ep: number[]; eo: number[] };

function identity(): Cubie {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}

function parseCube(s: string): Cubie {
  const cp = new Array<number>(8);
  const co = new Array<number>(8);
  const ep = new Array<number>(12);
  const eo = new Array<number>(12);
  for (let i = 0; i < 8; i++) {
    const fl = cornerFacelets[i];
    let ori = 0;
    while (ori < 3 && s[fl[ori]] !== 'U' && s[fl[ori]] !== 'D') ori++;
    const cols = s[fl[ori]] + s[fl[(ori + 1) % 3]] + s[fl[(ori + 2) % 3]];
    cp[i] = cornerColors.indexOf(cols);
    co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const fl = edgeFacelets[i];
    const a = s[fl[0]];
    const b = s[fl[1]];
    const j = edgeColors.indexOf(a + b);
    if (j >= 0) {
      ep[i] = j;
      eo[i] = 0;
    } else {
      ep[i] = edgeColors.indexOf(b + a);
      eo[i] = 1;
    }
  }
  return { cp, co, ep, eo };
}

function toFacelets(c: Cubie): string {
  const out = new Array<string>(54);
  for (let f = 0; f < 6; f++) out[f * 9 + 4] = FACES[f];
  for (let i = 0; i < 8; i++) {
    const cols = cornerColors[c.cp[i]];
    for (let n = 0; n < 3; n++) out[cornerFacelets[i][(n + c.co[i]) % 3]] = cols[n];
  }
  for (let i = 0; i < 12; i++) {
    const cols = edgeColors[c.ep[i]];
    for (let n = 0; n < 2; n++) out[edgeFacelets[i][(n + c.eo[i]) % 2]] = cols[n];
  }
  return out.join('');
}

const SOLVED = 'UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB';
function applyPermStr(s: string, perm: number[]): string {
  const out = new Array<string>(54);
  for (let i = 0; i < 54; i++) out[perm[i]] = s[i];
  return out.join('');
}

const moveCubie: Cubie[] = facePerm.map((p) => parseCube(applyPermStr(SOLVED, p)));

function applyMove(c: Cubie, m: number): Cubie {
  const mv = moveCubie[m];
  const cp = new Array<number>(8);
  const co = new Array<number>(8);
  const ep = new Array<number>(12);
  const eo = new Array<number>(12);
  for (let i = 0; i < 8; i++) {
    const src = mv.cp[i];
    cp[i] = c.cp[src];
    co[i] = (c.co[src] + mv.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    const src = mv.ep[i];
    ep[i] = c.ep[src];
    eo[i] = c.eo[src] ^ mv.eo[i];
  }
  return { cp, co, ep, eo };
}

function applyMoveInto(dst: Cubie, src: Cubie, m: number): void {
  const mv = moveCubie[m];
  for (let i = 0; i < 8; i++) {
    const s = mv.cp[i];
    dst.cp[i] = src.cp[s];
    dst.co[i] = (src.co[s] + mv.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    const s = mv.ep[i];
    dst.ep[i] = src.ep[s];
    dst.eo[i] = src.eo[s] ^ mv.eo[i];
  }
}

const cubieBuffers: Cubie[] = Array.from({ length: 64 }, () => identity());

function isSolved(c: Cubie): boolean {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

function inverse(c: Cubie): Cubie {
  const cp = new Array<number>(8);
  const co = new Array<number>(8);
  const ep = new Array<number>(12);
  const eo = new Array<number>(12);
  for (let i = 0; i < 8; i++) {
    cp[c.cp[i]] = i;
    co[c.cp[i]] = (3 - c.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    ep[c.ep[i]] = i;
    eo[c.ep[i]] = c.eo[i];
  }
  return { cp, co, ep, eo };
}

// ---- Kociemba coordinates ----
function twistOf(co: number[]): number {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + co[i];
  return t;
}
function flipOf(eo: number[]): number {
  let t = 0;
  for (let i = 0; i < 11; i++) t = t * 2 + eo[i];
  return t;
}
function binom(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return r;
}
function sliceOf(ep: number[]): number {
  const pos: number[] = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  let rank = 0;
  for (let j = 0; j < 4; j++) rank += binom(pos[j], j + 1);
  return 494 - rank;
}
function slicePositions(slice: number): number[] {
  let rank = 494 - slice;
  const pos = [0, 0, 0, 0];
  for (let j = 4; j >= 1; j--) {
    let p = j - 1;
    while (binom(p + 1, j) <= rank) p++;
    pos[j - 1] = p;
    rank -= binom(p, j);
  }
  return pos;
}
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function permRank(p: number[]): number {
  const n = p.length;
  let r = 0;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) smaller++;
    r += smaller * FACT[n - 1 - i];
  }
  return r;
}
function permUnrank(r0: number, n: number): number[] {
  let r = r0;
  const p = new Array<number>(n);
  const used = new Array<boolean>(n).fill(false);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    let k = Math.floor(r / f);
    r %= f;
    let v = -1;
    for (let x = 0; x < n; x++) {
      if (!used[x]) {
        if (k === 0) { v = x; break; }
        k--;
      }
    }
    p[i] = v;
    used[v] = true;
  }
  return p;
}
function cornerPermOf(c: Cubie): number { return permRank(c.cp); }
function udEdgePermOf(c: Cubie): number { return permRank(c.ep.slice(0, 8)); }
function slicePermOf(c: Cubie): number { return permRank(c.ep.slice(8).map((x) => x - 8)); }

function cubieForTwist(t0: number): Cubie {
  const c = identity();
  let t = t0;
  let sum = 0;
  for (let i = 6; i >= 0; i--) { c.co[i] = t % 3; sum += c.co[i]; t = Math.floor(t / 3); }
  c.co[7] = (3 - (sum % 3)) % 3;
  return c;
}
function cubieForFlip(t0: number): Cubie {
  const c = identity();
  let t = t0;
  let sum = 0;
  for (let i = 10; i >= 0; i--) { c.eo[i] = t % 2; sum += c.eo[i]; t = Math.floor(t / 2); }
  c.eo[11] = sum % 2;
  return c;
}
function cubieForSlice(slice: number): Cubie {
  const c = identity();
  const pos = slicePositions(slice);
  const inSlice = new Set(pos);
  let s = 8;
  let u = 0;
  for (let i = 0; i < 12; i++) c.ep[i] = inSlice.has(i) ? s++ : u++;
  return c;
}
function cubieForCornerPerm(v: number): Cubie {
  const c = identity();
  c.cp = permUnrank(v, 8);
  return c;
}
function cubieForUdEdgePerm(v: number): Cubie {
  const c = identity();
  const p = permUnrank(v, 8);
  for (let i = 0; i < 8; i++) c.ep[i] = p[i];
  return c;
}
function cubieForSlicePerm(v: number): Cubie {
  const c = identity();
  const p = permUnrank(v, 4);
  for (let i = 0; i < 4; i++) c.ep[8 + i] = p[i] + 8;
  return c;
}

function buildMoveTable(size: number, decode: (v: number) => Cubie, encode: (c: Cubie) => number): Uint16Array {
  const tab = new Uint16Array(size * 18);
  for (let v = 0; v < size; v++) {
    const c = decode(v);
    for (let m = 0; m < 18; m++) tab[v * 18 + m] = encode(applyMove(c, m));
  }
  return tab;
}

const twistMove = buildMoveTable(2187, cubieForTwist, (c) => twistOf(c.co));
const flipMove = buildMoveTable(2048, cubieForFlip, (c) => flipOf(c.eo));
const sliceMove = buildMoveTable(495, cubieForSlice, (c) => sliceOf(c.ep));
const cornerMove = buildMoveTable(40320, cubieForCornerPerm, cornerPermOf);
const udEdgeMove = buildMoveTable(40320, cubieForUdEdgePerm, udEdgePermOf);
const slicePermMove = buildMoveTable(24, cubieForSlicePerm, slicePermOf);

const PHASE2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const ALL_MOVES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];

function buildPrune(sizeA: number, moveA: Uint16Array, sizeB: number, moveB: Uint16Array, moves: number[]): Int8Array {
  const dist = new Int8Array(sizeA * sizeB).fill(-1);
  const q = new Int32Array(sizeA * sizeB);
  let qh = 0;
  let qt = 0;
  dist[0] = 0;
  q[qt++] = 0;
  while (qh < qt) {
    const cur = q[qh++];
    const a = Math.floor(cur / sizeB);
    const b = cur % sizeB;
    const d = dist[cur] + 1;
    for (const m of moves) {
      const idx = moveA[a * 18 + m] * sizeB + moveB[b * 18 + m];
      if (dist[idx] < 0) {
        dist[idx] = d;
        q[qt++] = idx;
      }
    }
  }
  return dist;
}

const twistSlicePrune = buildPrune(2187, twistMove, 495, sliceMove, ALL_MOVES);
const flipSlicePrune = buildPrune(2048, flipMove, 495, sliceMove, ALL_MOVES);
const cornerSlicePrune = buildPrune(40320, cornerMove, 24, slicePermMove, PHASE2_MOVES);
const edgeSlicePrune = buildPrune(40320, udEdgeMove, 24, slicePermMove, PHASE2_MOVES);

function h1(twist: number, flip: number, slice: number): number {
  const a = twistSlicePrune[twist * 495 + slice];
  const b = flipSlicePrune[flip * 495 + slice];
  return a > b ? a : b;
}
function h2(cp: number, ue: number, sp: number): number {
  const a = cornerSlicePrune[cp * 24 + sp];
  const b = edgeSlicePrune[ue * 24 + sp];
  return a > b ? a : b;
}

// ---- Search (node-budgeted, deterministic) ----
let nodes = 0;
let nodeBudget = 0;
let aborted = false;
let attemptNodeLimit = Infinity;
let attemptAborted = false;

function faceOf(m: number): number { return Math.floor(m / 3); }
function moveAllowed(m: number, prevFace: number): boolean {
  const f = faceOf(m);
  if (f === prevFace) return false;
  if (prevFace >= 0 && f % 3 === prevFace % 3 && f < prevFace) return false;
  return true;
}

const p2Scratch = Array.from({ length: 64 }, () => ({
  m: new Int16Array(10), cp: new Int32Array(10), ue: new Int32Array(10),
  sp: new Int16Array(10), h: new Int16Array(10), hs: new Int16Array(10), idx: new Int16Array(10),
}));

function searchPhase2(cp: number, ue: number, sp: number, depth: number, limit: number, prevFace: number, path: number[]): boolean {
  if (cp === 0 && ue === 0 && sp === 0) return true;
  if (depth === limit) return false;
  if (depth + h2(cp, ue, sp) > limit) return false;
  const sc = p2Scratch[depth];
  let cnt = 0;
  for (const m of PHASE2_MOVES) {
    if (!moveAllowed(m, prevFace)) continue;
    const ncp = cornerMove[cp * 18 + m];
    const nue = udEdgeMove[ue * 18 + m];
    const nsp = slicePermMove[sp * 18 + m];
    sc.m[cnt] = m;
    sc.cp[cnt] = ncp;
    sc.ue[cnt] = nue;
    sc.sp[cnt] = nsp;
    const ha = cornerSlicePrune[ncp * 24 + nsp];
    const hb = edgeSlicePrune[nue * 24 + nsp];
    sc.h[cnt] = ha > hb ? ha : hb;
    sc.hs[cnt] = ha + hb;
    sc.idx[cnt] = cnt;
    cnt++;
  }
  for (let i = 1; i < cnt; i++) {
    const v = sc.idx[i];
    let j = i - 1;
    while (j >= 0 && (sc.h[sc.idx[j]] > sc.h[v] || (sc.h[sc.idx[j]] === sc.h[v] && (sc.hs[sc.idx[j]] > sc.hs[v] || (sc.hs[sc.idx[j]] === sc.hs[v] && sc.m[sc.idx[j]] > sc.m[v]))))) {
      sc.idx[j + 1] = sc.idx[j];
      j--;
    }
    sc.idx[j + 1] = v;
  }
  for (let k = 0; k < cnt; k++) {
    const i = sc.idx[k];
    if (depth + 1 + sc.h[i] > limit) continue;
    nodes++;
    if (nodes > nodeBudget) { aborted = true; return false; }
    if (nodes > attemptNodeLimit) { attemptAborted = true; return false; }
    path.push(sc.m[i]);
    if (searchPhase2(sc.cp[i], sc.ue[i], sc.sp[i], depth + 1, limit, faceOf(sc.m[i]), path)) return true;
    path.pop();
    if (aborted || attemptAborted) return false;
  }
  return false;
}

function phase2First(c: Cubie): number[] {
  const cp = cornerPermOf(c);
  const ue = udEdgePermOf(c);
  const sp = slicePermOf(c);
  for (let limit = h2(cp, ue, sp); limit <= 18; limit++) {
    const path: number[] = [];
    if (searchPhase2(cp, ue, sp, 0, limit, -1, path)) return path;
    if (aborted) return path;
  }
  return [];
}

const p1Scratch = Array.from({ length: 64 }, () => ({
  m: new Int16Array(18), t: new Int16Array(18), f: new Int16Array(18),
  s: new Int16Array(18), h: new Int16Array(18), hs: new Int16Array(18), idx: new Int16Array(18),
}));

// Phase 1 DFS over cubieBuffers[depth]. onG1 is called at G1 states reached at
// exactly maxDepth; returning true stops the search.
function searchPhase1(
  twist: number, flip: number, slice: number,
  depth: number, maxDepth: number, prevFace: number, path: number[],
  onG1: (c: Cubie, path: number[]) => boolean,
): boolean {
  if (twist === 0 && flip === 0 && slice === 0) {
    // A phase-1 solution ends at its first G1 state; never expand beyond it.
    if (depth === maxDepth) return onG1(cubieBuffers[depth], path);
    return false;
  }
  if (depth === maxDepth) return false;
  if (depth + h1(twist, flip, slice) > maxDepth) return false;
  const sc = p1Scratch[depth];
  let cnt = 0;
  for (const m of ALL_MOVES) {
    if (!moveAllowed(m, prevFace)) continue;
    const t = twistMove[twist * 18 + m];
    const f = flipMove[flip * 18 + m];
    const s = sliceMove[slice * 18 + m];
    sc.m[cnt] = m;
    sc.t[cnt] = t;
    sc.f[cnt] = f;
    sc.s[cnt] = s;
    const ha = twistSlicePrune[t * 495 + s];
    const hb = flipSlicePrune[f * 495 + s];
    sc.h[cnt] = ha > hb ? ha : hb;
    sc.hs[cnt] = ha + hb;
    sc.idx[cnt] = cnt;
    cnt++;
  }
  for (let i = 1; i < cnt; i++) {
    const v = sc.idx[i];
    let j = i - 1;
    while (j >= 0 && (sc.h[sc.idx[j]] > sc.h[v] || (sc.h[sc.idx[j]] === sc.h[v] && (sc.hs[sc.idx[j]] > sc.hs[v] || (sc.hs[sc.idx[j]] === sc.hs[v] && sc.m[sc.idx[j]] > sc.m[v]))))) {
      sc.idx[j + 1] = sc.idx[j];
      j--;
    }
    sc.idx[j + 1] = v;
  }
  for (let k = 0; k < cnt; k++) {
    const i = sc.idx[k];
    if (depth + 1 + sc.h[i] > maxDepth) continue;
    nodes++;
    if (nodes > nodeBudget) { aborted = true; return false; }
    applyMoveInto(cubieBuffers[depth + 1], cubieBuffers[depth], sc.m[i]);
    path.push(sc.m[i]);
    if (searchPhase1(sc.t[i], sc.f[i], sc.s[i], depth + 1, maxDepth, faceOf(sc.m[i]), path, onG1)) return true;
    path.pop();
    if (aborted) return false;
  }
  return false;
}

function seedBuffer(c: Cubie): void {
  cubieBuffers[0].cp = c.cp.slice();
  cubieBuffers[0].co = c.co.slice();
  cubieBuffers[0].ep = c.ep.slice();
  cubieBuffers[0].eo = c.eo.slice();
}

function solveView(c: Cubie, budget: number): number[] | null {
  nodes = 0;
  nodeBudget = budget;
  aborted = false;
  const twist = twistOf(c.co);
  const flip = flipOf(c.eo);
  const slice = sliceOf(c.ep);
  const lb = h1(twist, flip, slice);

  // First solution: shortest phase 1, then shortest phase 2.
  let best: number[] | null = null;
  for (let d1 = lb; d1 <= 12 && best === null; d1++) {
    seedBuffer(c);
    searchPhase1(twist, flip, slice, 0, d1, -1, [], (g1, p1) => {
      const p2 = phase2First(g1);
      if (!aborted) best = p1.concat(p2);
      return true;
    });
    if (aborted) break;
  }
  if (best === null) return null;

  // Improve: enumerate phase-1 solutions by increasing depth, each time seeking a
  // phase-2 finish that beats the incumbent. The phase-2 limit shrinks as the
  // incumbent improves, so later candidates are pruned harder.
  for (let d1 = lb; d1 < best.length && d1 <= 14; d1++) {
    seedBuffer(c);
    searchPhase1(twist, flip, slice, 0, d1, -1, [], (g1, p1) => {
      const limit2 = best!.length - 1 - p1.length;
      if (limit2 < 0) return false;
      const cp = cornerPermOf(g1);
      const ue = udEdgePermOf(g1);
      const sp = slicePermOf(g1);
      if (h2(cp, ue, sp) > limit2) return false;
      const p2: number[] = [];
      attemptNodeLimit = nodes + 12000;
      attemptAborted = false;
      if (searchPhase2(cp, ue, sp, 0, limit2, -1, p2)) {
        best = p1.concat(p2);
      }
      attemptNodeLimit = Infinity;
      return false;
    });
    if (aborted) break;
  }
  return best;
}

// ---- Whole-cube rotation views (three choices of the phase-1 axis) ----
type Rotation = { perm: number[]; invFace: number[] };
function makeRotation(axis: V, dir: number): Rotation {
  const perm = permFromTransform((s) => ({ p: rotVec(s.p, axis, dir), n: rotVec(s.n, axis, dir) }));
  const invFace = new Array<number>(6);
  for (let f = 0; f < 6; f++) invFace[faceOfNormal(rotVec(faceNormal[f], axis, dir))] = f;
  return { perm, invFace };
}
const ROTATIONS: Rotation[] = [
  { perm: stickers.map((_, i) => i), invFace: [0, 1, 2, 3, 4, 5] },
  makeRotation([1, 0, 0], 1),
  makeRotation([0, 0, 1], 1),
];

function invertMove(m: number): number {
  const power = m % 3;
  return m - power + (power === 1 ? 1 : 2 - power);
}
function invertSequence(moves: number[]): number[] {
  return moves.slice().reverse().map(invertMove);
}
function verifies(c: Cubie, moves: number[]): boolean {
  let cur = c;
  for (const m of moves) cur = applyMove(cur, m);
  return isSolved(cur);
}

const VIEW_BUDGETS = [900000, 300000, 300000, 270000, 270000, 240000];

function solveCube(c: Cubie): number[] {
  if (isSolved(c)) return [];
  let best: number[] | null = null;
  let viewIndex = 0;
  for (const rot of ROTATIONS) {
    const rotated = parseCube(applyPermStr(toFacelets(c), rot.perm));
    for (const inv of [false, true]) {
      const budget = VIEW_BUDGETS[viewIndex++];
      const viewCubie = inv ? inverse(rotated) : rotated;
      const sol = solveView(viewCubie, budget);
      if (sol === null) continue;
      const unInverted = inv ? invertSequence(sol) : sol;
      const mapped = unInverted.map((m) => rot.invFace[faceOf(m)] * 3 + (m % 3));
      if (!verifies(c, mapped)) continue;
      if (best === null || mapped.length < best.length) best = mapped;
      if (best.length <= 14) return best;
    }
  }
  return best ?? [];
}

function moveName(m: number): string {
  return FACES[faceOf(m)] + ['', '2', "'"][m % 3];
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const cube = parseCube(facelets);
  const moves = solveCube(cube);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
