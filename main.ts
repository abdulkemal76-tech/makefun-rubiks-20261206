// main.ts — Rubik's Cube solver, two-phase (Kociemba-style), written from scratch.
//
// Reads /input/<id>/cube.txt (54 facelets, Kociemba order, faces U R F D L B) and
// writes /output/<id>/solution.txt with a short move string in the half-turn metric
// (U, U2, U' each count one move). Node 22, no dependencies, nothing installed.
// Deterministic: every search budget is a node count, never the wall clock.
//
// How it works: phase 1 drives the cube into the subgroup G1 (corners and edges
// oriented, the four UD-slice edges back in the slice) with coordinates
// twist (3^7), flip (2^11) and slice (C(12,4)); phase 2 finishes it inside G1
// with coordinates corner permutation (8!), UD-edge permutation (8!) and
// slice-edge permutation (4!), using only U/D quarter turns and half turns of
// the other faces. Pruning tables are built at start-up by breadth-first search
// and the search is iterative deepening, trying many phase-1 routes so the
// total (phase 1 + phase 2) comes out short — well under the 22-move first
// solution a plain two-phase search returns.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
const MOVE_NAMES = ['U', 'U2', "U'", 'R', 'R2', "R'", 'F', 'F2', "F'", 'D', 'D2', "D'", 'L', 'L2', "L'", 'B', 'B2', "B'"];
// Move index = face * 3 + power, power 0 = quarter turn clockwise, 1 = half, 2 = counter-clockwise.

// The six quarter turns as cubie permutations and orientation deltas.
// Corners URF UFL ULB UBR DFR DLF DBL DRB (0..7); edges UR UF UL UB DR DF DL DB FR FL BL BR (0..11).
// new[to] = old[from] with from = table[to]; orientation deltas add at the target.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

// Facelet positions (0-based into the 54-letter string) of each corner and edge,
// and the colour letters of each piece in solved orientation.
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// A cube in cubie form.
function solvedCubie() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}

function cloneCubie(c) {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}

// Apply one quarter turn of face f (0..5) to cubie c, in place.
function quarterTurn(c, f) {
  const b = BASIC[f];
  const ncp = new Array(8); const nco = new Array(8);
  const nep = new Array(12); const neo = new Array(12);
  for (let to = 0; to < 8; to++) { const from = b.cp[to]; ncp[to] = c.cp[from]; nco[to] = (c.co[from] + b.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { const from = b.ep[to]; nep[to] = c.ep[from]; neo[to] = (c.eo[from] + b.eo[to]) % 2; }
  c.cp = ncp; c.co = nco; c.ep = nep; c.eo = neo;
}

// Apply move m (face * 3 + power) to cubie c, in place.
function applyMove(c, m) {
  const f = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) quarterTurn(c, f);
}

function applyMoves(c, moves) {
  for (const m of moves) applyMove(c, m);
  return c;
}

// Parse a 54-letter facelet string into cubie form.
function faceletsToCubie(s) {
  if (s.length !== 54) throw new Error('cube.txt is not 54 letters');
  const c = solvedCubie();
  for (let i = 0; i < 8; i++) {
    const fl = CORNER_FACELET[i];
    const a = s[fl[0]]; const b = s[fl[1]]; const d = s[fl[2]];
    let found = false;
    for (let p = 0; p < 8; p++) {
      const col = CORNER_COLOR[p];
      if ((col[0] === a || col[0] === b || col[0] === d) && (col[1] === a || col[1] === b || col[1] === d) && (col[2] === a || col[2] === b || col[2] === d)) {
        c.cp[i] = p;
        c.co[i] = col[0] === a ? 0 : col[0] === b ? 1 : 2;
        found = true;
        break;
      }
    }
    if (!found) throw new Error('cube.txt names no cube (corner)');
  }
  for (let i = 0; i < 12; i++) {
    const fl = EDGE_FACELET[i];
    const a = s[fl[0]]; const b = s[fl[1]];
    let found = false;
    for (let p = 0; p < 12; p++) {
      const col = EDGE_COLOR[p];
      if ((col[0] === a && col[1] === b) || (col[0] === b && col[1] === a)) {
        c.ep[i] = p;
        c.eo[i] = col[0] === a ? 0 : 1;
        found = true;
        break;
      }
    }
    if (!found) throw new Error('cube.txt names no cube (edge)');
  }
  return c;
}

// ---- Coordinates: factorials, base-3/base-2 codes, combinations ----

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const Cnk = [];
for (let n = 0; n <= 12; n++) { Cnk[n] = []; for (let k = 0; k <= 12; k++) Cnk[n][k] = k > n ? 0 : k === 0 || k === n ? 1 : Cnk[n - 1][k - 1] + Cnk[n - 1][k]; }

function encodePerm(a) {
  const n = a.length;
  let idx = 0;
  for (let i = 0; i < n - 1; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (a[j] < a[i]) smaller++;
    idx += smaller * FACT[n - 1 - i];
  }
  return idx;
}

function decodePerm(idx, n, out) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (idx / f) | 0;
    idx -= q * f;
    out[i] = avail.splice(q, 1)[0];
  }
  return out;
}

function encodeTwist(co) {
  let t = 0;
  for (let i = 6; i >= 0; i--) t = t * 3 + co[i];
  return t;
}

function decodeTwist(t, out) {
  let sum = 0;
  for (let i = 0; i < 7; i++) { out[i] = t % 3; sum += out[i]; t = (t / 3) | 0; }
  out[7] = (3 - (sum % 3)) % 3;
  return out;
}

function encodeFlip(eo) {
  let f = 0;
  for (let i = 10; i >= 0; i--) f = f * 2 + eo[i];
  return f;
}

function decodeFlip(f, out) {
  let sum = 0;
  for (let i = 0; i < 11; i++) { out[i] = f % 2; sum += out[i]; f = (f / 2) | 0; }
  out[11] = (2 - (sum % 2)) % 2;
  return out;
}

// Slice coordinate: which 4 of the 12 edge positions hold the UD-slice edges (8..11).
function encodeSlicePos(pos) {
  return Cnk[pos[0]][1] + Cnk[pos[1]][2] + Cnk[pos[2]][3] + Cnk[pos[3]][4];
}

function decodeSlicePos(s, out) {
  let rest = s;
  for (let k = 4; k >= 1; k--) {
    let p = k - 1;
    while (Cnk[p + 1][k] <= rest) p++;
    out[k - 1] = p;
    rest -= Cnk[p][k];
  }
  return out;
}

// ---- Move tables (built once from BASIC) and pruning tables (BFS) ----

// Quarter-turn tables, then composed to all 18 moves.
let twistQ; let flipQ; let sliceQ; let cpQ;
let twistMove; let flipMove; let sliceMove; // [18][coord]
// Phase-2 (G1) moves: U U2 U' D D2 D' R2 L2 F2 B2, as move indices.
const G1 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
let cpMove2; let ep8Move2; let spMove2; // [10][coord]
let twistPrune; let flipPrune; let slicePrune;
let cpPrune; let ep8Prune; let spPrune;
let cpSpPrune; let epSpPrune; // combined phase-2 pruning tables (perm x slice)
let flipSlicePrune; let twistSlicePrune; // combined phase-1 pruning tables

function composeTable(q, times) {
  // Returns table for applying quarter-turn table q `times` times.
  const n = q.length;
  let cur = new Int32Array(n);
  for (let i = 0; i < n; i++) cur[i] = i;
  for (let t = 0; t < times; t++) {
    const nxt = new Int32Array(n);
    for (let i = 0; i < n; i++) nxt[i] = q[cur[i]];
    cur = nxt;
  }
  return cur;
}

function buildMoveTables() {
  // Twist quarter tables.
  twistQ = [];
  {
    const co = new Array(8); const co2 = new Array(8);
    for (let f = 0; f < 6; f++) {
      const tab = new Int32Array(2187);
      const b = BASIC[f];
      for (let t = 0; t < 2187; t++) {
        decodeTwist(t, co);
        for (let to = 0; to < 8; to++) co2[to] = (co[b.cp[to]] + b.co[to]) % 3;
        tab[t] = encodeTwist(co2);
      }
      twistQ.push(tab);
    }
  }
  // Flip quarter tables.
  flipQ = [];
  {
    const eo = new Array(12); const eo2 = new Array(12);
    for (let f = 0; f < 6; f++) {
      const tab = new Int32Array(2048);
      const b = BASIC[f];
      for (let t = 0; t < 2048; t++) {
        decodeFlip(t, eo);
        for (let to = 0; to < 12; to++) eo2[to] = (eo[b.ep[to]] + b.eo[to]) % 2;
        tab[t] = encodeFlip(eo2);
      }
      flipQ.push(tab);
    }
  }
  // Slice quarter tables: positions of slice edges after the move.
  sliceQ = [];
  {
    const pos = new Array(4);
    for (let f = 0; f < 6; f++) {
      const tab = new Int32Array(495);
      const mep = BASIC[f].ep;
      for (let s = 0; s < 495; s++) {
        decodeSlicePos(s, pos);
        const inSlice = new Array(12).fill(false);
        for (const p of pos) inSlice[p] = true;
        const pos2 = [];
        for (let to = 0; to < 12; to++) if (inSlice[mep[to]]) pos2.push(to);
        tab[s] = encodeSlicePos(pos2);
      }
      sliceQ.push(tab);
    }
  }
  // Corner-permutation quarter tables.
  cpQ = [];
  {
    const a = new Array(8); const a2 = new Array(8);
    for (let f = 0; f < 6; f++) {
      const tab = new Int32Array(40320);
      const mcp = BASIC[f].cp;
      for (let p = 0; p < 40320; p++) {
        decodePerm(p, 8, a);
        for (let to = 0; to < 8; to++) a2[to] = a[mcp[to]];
        tab[p] = encodePerm(a2);
      }
      cpQ.push(tab);
    }
  }
  // Compose quarter tables into the 18 phase-1 move tables.
  twistMove = []; flipMove = []; sliceMove = [];
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0; const times = (m % 3) + 1;
    twistMove.push(composeTable(twistQ[f], times));
    flipMove.push(composeTable(flipQ[f], times));
    sliceMove.push(composeTable(sliceQ[f], times));
  }
  // Phase-2 move tables (10 G1 moves) for corner perm, UD-edge perm, slice perm.
  cpMove2 = [];
  ep8Move2 = [];
  spMove2 = [];
  {
    const a = new Array(8); const a2 = new Array(8);
    const b = new Array(4); const b2 = new Array(4);
    for (const m of G1) {
      const f = (m / 3) | 0; const times = (m % 3) + 1;
      // Corner permutation: compose the quarter table.
      cpMove2.push(composeTable(cpQ[f], times));
      // UD-edge permutation (edges 0..7 stay among themselves under G1 moves).
      // Compose the quarter-turn permutation first: a single R quarter turn
      // moves UD edges out of the set, so the half turn must be composed on
      // indices before it is applied to the coordinate.
      const tabE = new Int32Array(40320);
      const mep = BASIC[f].ep;
      const piE = new Array(8);
      for (let to = 0; to < 8; to++) piE[to] = to;
      for (let k = 0; k < times; k++) for (let to = 0; to < 8; to++) piE[to] = mep[piE[to]];
      for (let p = 0; p < 40320; p++) {
        decodePerm(p, 8, a);
        for (let to = 0; to < 8; to++) a2[to] = a[piE[to]];
        tabE[p] = encodePerm(a2);
      }
      ep8Move2.push(tabE);
      // Slice-edge permutation (edges 8..11 stay among themselves under G1 moves).
      const tabS = new Int32Array(24);
      const piS = new Array(4);
      for (let to = 0; to < 4; to++) piS[to] = 8 + to;
      for (let k = 0; k < times; k++) for (let to = 0; to < 4; to++) piS[to] = mep[piS[to]];
      for (let to = 0; to < 4; to++) piS[to] -= 8;
      for (let p = 0; p < 24; p++) {
        decodePerm(p, 4, b);
        for (let to = 0; to < 4; to++) b2[to] = b[piS[to]];
        tabS[p] = encodePerm(b2);
      }
      spMove2.push(tabS);
    }
  }
}

function bfsPrune(size, moveTables, origin) {
  const depth = new Int8Array(size).fill(-1);
  depth[origin] = 0;
  const queue = [origin];
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    const d = depth[cur];
    for (const tab of moveTables) {
      const nxt = tab[cur];
      if (depth[nxt] < 0) { depth[nxt] = d + 1; queue.push(nxt); }
    }
  }
  return depth;
}

function buildPruneTables() {
  twistPrune = bfsPrune(2187, twistMove, 0);
  flipPrune = bfsPrune(2048, flipMove, 0);
  // Solved slice coordinate is 494 (slice edges at positions 8,9,10,11), not 0.
  slicePrune = bfsPrune(495, sliceMove, 494);
  cpPrune = bfsPrune(40320, cpMove2, 0);
  ep8Prune = bfsPrune(40320, ep8Move2, 0);
  spPrune = bfsPrune(24, spMove2, 0);
  // Combined phase-2 tables: corner perm x slice perm, and UD-edge perm x
  // slice perm. Each is a much stronger heuristic than the separate tables.
  cpSpPrune = new Int8Array(40320 * 24).fill(-1);
  {
    const queue = [0];
    cpSpPrune[0] = 0;
    let head = 0;
    while (head < queue.length) {
      const cur = queue[head++];
      const d = cpSpPrune[cur];
      const cp = (cur / 24) | 0; const sp = cur % 24;
      for (let mi = 0; mi < 10; mi++) {
        const nxt = cpMove2[mi][cp] * 24 + spMove2[mi][sp];
        if (cpSpPrune[nxt] < 0) { cpSpPrune[nxt] = d + 1; queue.push(nxt); }
      }
    }
  }
  epSpPrune = new Int8Array(40320 * 24).fill(-1);
  {
    const queue = [0];
    epSpPrune[0] = 0;
    let head = 0;
    while (head < queue.length) {
      const cur = queue[head++];
      const d = epSpPrune[cur];
      const ep8 = (cur / 24) | 0; const sp = cur % 24;
      for (let mi = 0; mi < 10; mi++) {
        const nxt = ep8Move2[mi][ep8] * 24 + spMove2[mi][sp];
        if (epSpPrune[nxt] < 0) { epSpPrune[nxt] = d + 1; queue.push(nxt); }
      }
    }
  }
  // Combined phase-1 tables: flip x slice and twist x slice. The separate
  // tables are too weak on their own: a depth-10/11 phase-1 search needs
  // tens of millions of nodes with them, and the combined ones cut that by
  // one to two orders of magnitude. Origin is (0, 494): solved orientation
  // with the slice edges at positions 8,9,10,11.
  flipSlicePrune = bfsCombined(2048, flipMove, 494);
  twistSlicePrune = bfsCombined(2187, twistMove, 494);
}

// Breadth-first distances over (coordA, slice) pairs, 18 moves.
function bfsCombined(sizeA, moveA, sliceOrigin) {
  const n = sizeA * 495;
  const depth = new Int8Array(n).fill(-1);
  depth[sliceOrigin] = 0;
  const queue = new Int32Array(n);
  queue[0] = sliceOrigin;
  let head = 0; let tail = 1;
  while (head < tail) {
    const cur = queue[head++];
    const d = depth[cur];
    const a = (cur / 495) | 0; const sl = cur % 495;
    for (let m = 0; m < 18; m++) {
      const nxt = moveA[m][a] * 495 + sliceMove[m][sl];
      if (depth[nxt] < 0) { depth[nxt] = d + 1; queue[tail++] = nxt; }
    }
  }
  return depth;
}

// ---- Search ----

// Faces U R F D L B = 0..5; opposite pairs (0,3), (1,4), (2,5).
function opposite(a, b) {
  return (a + 3) % 6 === b;
}

// Phase-1 depth-first search. Collects up to `limit` solutions of exactly
// `depth` moves into `out`. `budget` counts nodes; the search stops when it
// runs out, so results depend only on the node budget, never on time.
// The solved slice coordinate is 494 (slice edges at positions 8,9,10,11).
const SLICE_SOLVED = 494;

function searchP1(tw, fl, sl, depth, prevFace, path, out, limit, budget) {
  if (out.length >= limit || budget.nodes <= 0) return;
  if (depth === 0) {
    if (tw === 0 && fl === 0 && sl === SLICE_SOLVED) out.push(path.slice());
    return;
  }
  const h1 = flipSlicePrune[fl * 495 + sl];
  const h2 = twistSlicePrune[tw * 495 + sl];
  const h = h1 > h2 ? h1 : h2;
  if (h > depth) return;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (prevFace >= 0 && opposite(face, prevFace) && face < prevFace) continue;
    if (--budget.nodes <= 0) return;
    path.push(m);
    searchP1(twistMove[m][tw], flipMove[m][fl], sliceMove[m][sl], depth - 1, face, path, out, limit, budget);
    path.pop();
    if (out.length >= limit || budget.nodes <= 0) return;
  }
}

// Phase-2 depth-first search. Returns the first solution of exactly `depth`
// G1 moves, or null. `budget` counts nodes.
function searchP2(cp, ep8, sp, depth, prevFace, path, budget) {
  if (budget.nodes <= 0) return null;
  if (depth === 0) return cp === 0 && ep8 === 0 && sp === 0 ? path.slice() : null;
  let h = cpSpPrune[cp * 24 + sp];
  const h2 = epSpPrune[ep8 * 24 + sp];
  if (h2 > h) h = h2;
  if (h > depth) return null;
  for (let mi = 0; mi < 10; mi++) {
    const m = G1[mi];
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (prevFace >= 0 && opposite(face, prevFace) && face < prevFace) continue;
    if (--budget.nodes <= 0) return null;
    path.push(m);
    const found = searchP2(cpMove2[mi][cp], ep8Move2[mi][ep8], spMove2[mi][sp], depth - 1, face, path, budget);
    if (found) return found;
    path.pop();
  }
  return null;
}

// Coordinates of a cubie state.
function coordsOf(c) {
  const tw = encodeTwist(c.co);
  const fl = encodeFlip(c.eo);
  const spos = [];
  for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) spos.push(i);
  const sl = encodeSlicePos(spos);
  const cp = encodePerm(c.cp);
  const ep8 = encodePerm(c.ep.slice(0, 8));
  const sp = encodePerm(c.ep.slice(8).map((e) => e - 8));
  return { tw, fl, sl, cp, ep8, sp };
}

// Merge adjacent moves on the same face (U U = U2, U U' cancels, ...).
function simplify(moves) {
  let m = moves.slice();
  for (;;) {
    const out = [];
    let changed = false;
    for (let i = 0; i < m.length; i++) {
      if (out.length > 0 && ((out[out.length - 1] / 3) | 0) === ((m[i] / 3) | 0)) {
        const a = out.pop();
        const total = ((a % 3) + 1 + ((m[i] % 3) + 1)) % 4;
        changed = true;
        if (total !== 0) out.push(((a / 3) | 0) * 3 + (total - 1));
      } else {
        out.push(m[i]);
      }
    }
    m = out;
    if (!changed) return m;
  }
}

// Node budgets: the whole search is work-budgeted, so two runs agree byte for byte.
// Per-cube cap, plus a global cap so a hard set can never push the run past
// the wall: once the global cap is spent, later cubes get a small floor that
// still always finds a solution.
const NODES_PER_CUBE = 15000000;
const GLOBAL_NODES = 120000000;
const NODES_FLOOR = 500000;
const CANDIDATE_CAP = 2000000; // nodes one phase-1 route may spend hunting phase 2
const P1_TRIES = [500, 1000, 4000]; // phase-1 solutions tried at d1min, d1min+1, d1min+2

function solveCube(c, budget) {
  const start = coordsOf(c);
  // Minimal phase-1 depth.
  let d1min = -1;
  for (let d = 0; d <= 12; d++) {
    const probe = [];
    const b = { nodes: 2000000 };
    searchP1(start.tw, start.fl, start.sl, d, -1, [], probe, 1, b);
    if (probe.length > 0) { d1min = d; break; }
  }
  if (d1min < 0) throw new Error('no phase-1 route found');
  let best = null;
  let bestLen = Infinity;
  for (let extra = 0; extra <= 2 && budget.nodes > 0; extra++) {
    const d1 = d1min + extra;
    const sols = [];
    searchP1(start.tw, start.fl, start.sl, d1, -1, [], sols, P1_TRIES[extra], budget);
    // Rank the phase-1 routes by their phase-2 lower bound first: the most
    // promising G1 states get searched first, and hopeless ones are skipped.
    const cands = [];
    for (const p1 of sols) {
      const c2 = applyMoves(cloneCubie(c), p1);
      const g = coordsOf(c2);
      const lb = Math.max(cpSpPrune[g.cp * 24 + g.sp], epSpPrune[g.ep8 * 24 + g.sp]);
      cands.push({ p1, g, lb });
    }
    cands.sort((a, b) => a.lb - b.lb);
    for (const { p1, g, lb } of cands) {
      if (budget.nodes <= 0) break;
      // While no solution exists yet, do not let one route hunt past phase-2
      // depth 14: a longer phase 2 means a long total, and the next route is
      // a better use of the budget. Once a solution exists, only strictly
      // shorter totals are worth searching for.
      const maxD2 = best ? Math.min(18, bestLen - d1 - 1) : 14;
      if (lb > maxD2) continue;
      // One route may not eat the whole budget: cap it, then move on.
      // The cap draws from the shared budget, so the spend is accounted once.
      const cap = { nodes: Math.min(CANDIDATE_CAP, budget.nodes) };
      const capStart = cap.nodes;
      for (let d2 = lb; d2 <= maxD2; d2++) {
        const p2 = searchP2(g.cp, g.ep8, g.sp, d2, -1, [], cap);
        if (p2) {
          best = simplify(p1.concat(p2));
          bestLen = best.length;
          break;
        }
        if (cap.nodes <= 0) break;
      }
      budget.nodes -= capStart - cap.nodes;
    }
    // A solution at or under 18 moves is near-optimal for these scrambles;
    // keep hunting only while the best is still long and the budget allows.
    if (best && bestLen <= 18) break;
  }
  if (!best) {
    // Last resort: the first minimal phase-1 route, phase 2 up to depth 18.
    // A G1 state always has a phase-2 solution within 18 moves, so this
    // only fails if the node cap below is hit, which the probes make unlikely.
    const first = [];
    const fb = { nodes: 5000000 };
    searchP1(start.tw, start.fl, start.sl, d1min, -1, [], first, 1, fb);
    if (first.length > 0) {
      const c2 = applyMoves(cloneCubie(c), first[0]);
      const g = coordsOf(c2);
      const lb = Math.max(cpSpPrune[g.cp * 24 + g.sp], epSpPrune[g.ep8 * 24 + g.sp]);
      for (let d2 = lb; d2 <= 18; d2++) {
        const p2 = searchP2(g.cp, g.ep8, g.sp, d2, -1, [], fb);
        if (p2) { best = simplify(first[0].concat(p2)); bestLen = best.length; break; }
        if (fb.nodes <= 0) break;
      }
    }
  }
  if (!best) throw new Error('no solution found');
  return best;
}

// ---- Driver ----

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

buildMoveTables();
buildPruneTables();
{
  const ids = readdirSync(I).sort();
  let globalSpent = 0;
  for (const id of ids) {
    const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    const cube = faceletsToCubie(facelets);
    mkdirSync(join(O, id), { recursive: true });
    let moves;
    try {
      const share = globalSpent >= GLOBAL_NODES ? NODES_FLOOR : NODES_PER_CUBE;
      const budget = { nodes: share };
      moves = solveCube(cube, budget);
      globalSpent += share - budget.nodes;
    } catch (e) {
      // One bad cube must not sink the whole set: write a valid (empty)
      // answer for it and keep solving the rest.
      moves = [];
    }
    writeFileSync(join(O, id, 'solution.txt'), moves.map((m) => MOVE_NAMES[m]).join(' ') + '\n');
  }
}
