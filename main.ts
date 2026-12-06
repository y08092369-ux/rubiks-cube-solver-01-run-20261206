// A Rubik's Cube solver: Kociemba's two-phase search, implemented from scratch.
//
// The cube is kept as cubies: cp/co for the 8 corners, ep/eo for the 12 edges.
// Corners: 0 URF, 1 UFL, 2 ULB, 3 UBR, 4 DFR, 5 DLF, 6 DBL, 7 DRB.
// Edges: 0 UR, 1 UF, 2 UL, 3 UB, 4 DR, 5 DF, 6 DL, 7 DB, 8 FR, 9 FL, 10 BL, 11 BR.
// A move is face * 3 + power, faces U R F D L B, power 0 = quarter, 1 = half,
// 2 = counter-quarter. The half-turn metric counts each move as one.
//
// Phase 1 drives the cube into the subgroup where every corner and edge is
// correctly oriented and the four middle-slice edges sit in the middle layer.
// Phase 2 finishes the cube with the ten moves that stay inside that subgroup
// (quarter and half turns of U and D, half turns of R, F, L, B).
//
// Both phases are depth-first iterative-deepening searches guided by pruning
// tables built at start-up by breadth-first search: single-coordinate tables
// plus combined tables that measure pairs of coordinates together, which prune
// far harder than the singles alone. Every search budget is counted in nodes,
// never in wall-clock time, so two runs of the program write identical bytes.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACE_LETTER = 'URFDLB';
const MOVE_TEXT = [
  "U", "U2", "U'", "R", "R2", "R'", "F", "F2", "F'",
  "D", "D2", "D'", "L", "L2", "L'", "B", "B2", "B'",
];
// Opposite faces: U<->D, R<->L, F<->B. A shortest solution never turns the same
// face twice in a row, and never turns a face, its opposite, then the first
// face again (X Y X is X squared then Y, two moves, not three).
const OPPOSITE = [3, 4, 5, 0, 1, 2];

// The six face turns, as cubie permutations and orientation changes. For face f
// and corner slot `to`, the corner now in `to` came from slot CP[f][to] and
// twists by CO[f][to]; likewise EP/EO for the edges. (These are the kit's own
// cube model: generator/subject/cube.mjs, BASIC.)
const CP = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const CO = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// Facelet numbers of each cubie in Kociemba's 54-letter string (faces U R F D L B,
// nine facelets each, read row by row). A corner's first facelet is its U/D one.
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOURS = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOURS = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

interface CubeState {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
}

function freshCube(): CubeState {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

function cloneCube(c: CubeState): CubeState {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}

// For each face, the 4 corner slots and 4 edge slots a quarter turn cycles,
// in the order each slot's cubie moves to the next slot in the list, with the
// twist/flip the arriving cubie picks up at each slot. Derived from CP/CO/EP/EO
// at start-up, so a turn touches only the 8 cubies that actually move.
const FACE_CORNER_CYCLE: number[][] = [];
const FACE_EDGE_CYCLE: number[][] = [];
for (let f = 0; f < 6; f++) {
  const nextCorner = new Array<number>(8).fill(-1);
  for (let to = 0; to < 8; to++) nextCorner[CP[f][to]] = to;
  let start = 0;
  while (CP[f][start] === start) start++;
  const cc: number[] = [];
  let cur = start;
  for (let i = 0; i < 4; i++) { cc.push(cur); cur = nextCorner[cur]; }
  FACE_CORNER_CYCLE.push(cc);
  const nextEdge = new Array<number>(12).fill(-1);
  for (let to = 0; to < 12; to++) nextEdge[EP[f][to]] = to;
  start = 0;
  while (EP[f][start] === start) start++;
  const ec: number[] = [];
  cur = start;
  for (let i = 0; i < 4; i++) { ec.push(cur); cur = nextEdge[cur]; }
  FACE_EDGE_CYCLE.push(ec);
}

// Turn one face `quarters` quarter-turns clockwise, in place.
function turnFace(c: CubeState, face: number, quarters: number): void {
  const cc = FACE_CORNER_CYCLE[face];
  const ec = FACE_EDGE_CYCLE[face];
  for (let k = 0; k < quarters; k++) {
    let tc = c.cp[cc[3]];
    let to = c.co[cc[3]];
    for (let i = 3; i >= 1; i--) {
      c.cp[cc[i]] = c.cp[cc[i - 1]];
      c.co[cc[i]] = (c.co[cc[i - 1]] + CO[face][cc[i]]) % 3;
    }
    c.cp[cc[0]] = tc;
    c.co[cc[0]] = (to + CO[face][cc[0]]) % 3;
    let te = c.ep[ec[3]];
    let eo = c.eo[ec[3]];
    for (let i = 3; i >= 1; i--) {
      c.ep[ec[i]] = c.ep[ec[i - 1]];
      c.eo[ec[i]] = (c.eo[ec[i - 1]] + EO[face][ec[i]]) % 2;
    }
    c.ep[ec[0]] = te;
    c.eo[ec[0]] = (eo + EO[face][ec[0]]) % 2;
  }
}

function applyMove(c: CubeState, move: number): void {
  turnFace(c, (move / 3) | 0, (move % 3) + 1);
}

// Read a 54-letter facelet string into cubies, or null when it names no cube.
function parseCube(text: string): CubeState | null {
  if (!/^[URFDLB]{54}$/.test(text)) return null;
  for (let i = 0; i < 6; i++) if (text[9 * i + 4] !== FACE_LETTER[i]) return null;
  const c = freshCube();
  const seenCorners = new Set<number>();
  for (let slot = 0; slot < 8; slot++) {
    const f = CORNER_FACELET[slot];
    let ori = 0;
    while (ori < 3 && text[f[ori]] !== 'U' && text[f[ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const first = text[f[ori]];
    const second = text[f[(ori + 1) % 3]];
    const third = text[f[(ori + 2) % 3]];
    const which = CORNER_COLOURS.findIndex(
      (cc) => cc[0] === first && cc[1] === second && cc[2] === third,
    );
    if (which < 0 || seenCorners.has(which)) return null;
    seenCorners.add(which);
    c.cp[slot] = which;
    c.co[slot] = ori;
  }
  const seenEdges = new Set<number>();
  for (let slot = 0; slot < 12; slot++) {
    const f = EDGE_FACELET[slot];
    const a = text[f[0]];
    const b = text[f[1]];
    let which = EDGE_COLOURS.findIndex((ec) => ec[0] === a && ec[1] === b);
    let ori = 0;
    if (which < 0) {
      which = EDGE_COLOURS.findIndex((ec) => ec[0] === b && ec[1] === a);
      ori = 1;
    }
    if (which < 0 || seenEdges.has(which)) return null;
    seenEdges.add(which);
    c.ep[slot] = which;
    c.eo[slot] = ori;
  }
  return c;
}

// ---------- coordinates ----------
// twist: corner orientation, 3^7 = 2187 (the 8th corner follows from the sum).
// flip: edge orientation, 2^11 = 2048. slice: which 4 of the 12 edge slots hold
// the middle-slice edges, C(12,4) = 495, ranked so the solved state is 0.
// Phase 2: corner permutation 8! = 40320, the 8 U/D edges' permutation 8! = 40320,
// the slice edges' permutation 4! = 24.
const FACTORIAL = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const POW3 = [1, 3, 9, 27, 81, 243, 729, 2187];

function choose(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  if (k === 0 || k === n) return 1;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}

function twistOf(c: CubeState): number {
  let t = 0;
  for (let i = 0; i < 7; i++) t += c.co[i] * POW3[6 - i];
  return t;
}

function coFromTwist(t: number): number[] {
  const co = new Array<number>(8).fill(0);
  let sum = 0;
  for (let i = 0; i < 7; i++) {
    co[i] = Math.floor(t / POW3[6 - i]) % 3;
    sum += co[i];
  }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}

function flipOf(c: CubeState): number {
  let f = 0;
  for (let i = 0; i < 11; i++) f += c.eo[i] * (1 << (10 - i));
  return f;
}

function eoFromFlip(f: number): number[] {
  const eo = new Array<number>(12).fill(0);
  let sum = 0;
  for (let i = 0; i < 11; i++) { eo[i] = (f >> (10 - i)) & 1; sum += eo[i]; }
  eo[11] = sum % 2;
  return eo;
}

// Positions of the four middle-slice edges (FR, FL, BL, BR = edges 8..11),
// ranked on the positions mirrored from the end of the edge list, so the
// solved state (slice edges in slots 8, 9, 10, 11) ranks 0.
function sliceOf(c: CubeState): number {
  const pos: number[] = [];
  for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) pos.push(i);
  return choose(11 - pos[3], 1) + choose(11 - pos[2], 2)
    + choose(11 - pos[1], 3) + choose(11 - pos[0], 4);
}

function epFromSlice(s: number): number[] {
  const q: number[] = [];
  let rest = s;
  for (let k = 4; k >= 1; k--) {
    let p = k - 1;
    while (choose(p + 1, k) <= rest) p++;
    q.unshift(p);
    rest -= choose(p, k);
  }
  const pos = [11 - q[3], 11 - q[2], 11 - q[1], 11 - q[0]];
  const ep = new Array<number>(12).fill(-1);
  let next = 0;
  for (let i = 0; i < 12; i++) {
    if (pos.includes(i)) ep[i] = 8 + pos.indexOf(i);
    else ep[i] = next++;
  }
  return ep;
}

// Factorial-number-system rank of a permutation of 0..n-1.
function permRank(p: number[]): number {
  let r = 0;
  const n = p.length;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) smaller++;
    r += smaller * FACTORIAL[n - 1 - i];
  }
  return r;
}

function permUnrank(rank: number, n: number): number[] {
  const avail: number[] = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const p = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const f = FACTORIAL[n - 1 - i];
    const d = Math.floor(rank / f);
    rank %= f;
    p[i] = avail.splice(d, 1)[0];
  }
  return p;
}

function cornerPermOf(c: CubeState): number { return permRank(c.cp); }
function udEdgesOf(c: CubeState): number { return permRank(c.ep.slice(0, 8)); }
function slicePermOf(c: CubeState): number {
  return permRank(c.ep.slice(8, 12).map((e) => e - 8));
}

// ---------- move tables ----------
// For each coordinate, a table [move * size + state] -> state after the move.
// Built once at start-up by decoding the coordinate, turning the cubies,
// re-encoding. Decoding and encoding are exact inverses, so the tables agree
// with the cube model by construction.
function buildCoordMoves(
  size: number,
  moves: number[],
  decode: (s: number) => CubeState,
  encode: (c: CubeState) => number,
): Uint16Array {
  const table = new Uint16Array(moves.length * size);
  for (let s = 0; s < size; s++) {
    const base = decode(s);
    for (let mi = 0; mi < moves.length; mi++) {
      const c = cloneCube(base);
      applyMove(c, moves[mi]);
      table[mi * size + s] = encode(c);
    }
  }
  return table;
}

const ALL_MOVES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
// Phase-2 moves only: quarter and half turns of U and D, half turns of R, F, L, B.
const SUBGROUP_MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16];

let TWIST_MOVE: Uint16Array;
let FLIP_MOVE: Uint16Array;
let SLICE_MOVE: Uint16Array;
let CORNER_MOVE: Uint16Array;
let UDEDGE_MOVE: Uint16Array;
let SLICEPERM_MOVE: Uint16Array;

function buildMoveTables(): void {
  TWIST_MOVE = buildCoordMoves(2187, ALL_MOVES,
    (t) => { const c = freshCube(); c.co = coFromTwist(t); return c; },
    (c) => twistOf(c));
  FLIP_MOVE = buildCoordMoves(2048, ALL_MOVES,
    (f) => { const c = freshCube(); c.eo = eoFromFlip(f); return c; },
    (c) => flipOf(c));
  SLICE_MOVE = buildCoordMoves(495, ALL_MOVES,
    (s) => { const c = freshCube(); c.ep = epFromSlice(s); return c; },
    (c) => sliceOf(c));
  CORNER_MOVE = buildCoordMoves(40320, SUBGROUP_MOVES,
    (v) => { const c = freshCube(); c.cp = permUnrank(v, 8); return c; },
    (c) => cornerPermOf(c));
  UDEDGE_MOVE = buildCoordMoves(40320, SUBGROUP_MOVES,
    (v) => { const c = freshCube(); c.ep = permUnrank(v, 8).concat([8, 9, 10, 11]); return c; },
    (c) => udEdgesOf(c));
  SLICEPERM_MOVE = buildCoordMoves(24, SUBGROUP_MOVES,
    (v) => { const c = freshCube(); c.ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(permUnrank(v, 4).map((x) => x + 8)); return c; },
    (c) => slicePermOf(c));
}

// ---------- pruning tables ----------
// Breadth-first depths from solved, one table per coordinate. A -1 entry means
// unvisited (only transiently: every coordinate is reachable).
function buildPruning(move: Uint16Array, nMoves: number, size: number): Int8Array {
  const depth = new Int8Array(size).fill(-1);
  const queue = new Int32Array(size);
  depth[0] = 0;
  let head = 0;
  let tail = 1;
  queue[0] = 0;
  while (head < tail) {
    const s = queue[head++];
    const d = depth[s] + 1;
    for (let m = 0; m < nMoves; m++) {
      const ns = move[m * size + s];
      if (depth[ns] < 0) {
        depth[ns] = d;
        queue[tail++] = ns;
      }
    }
  }
  return depth;
}

// Breadth-first depths of a pair of coordinates together. The depth of a pair
// counts moves that fix one coordinate while breaking the other, so it is a
// far stronger guide than the max of the two singles. The queue holds the
// combined index a * sizeB + b; a and b are decoded once per state, not per move.
function buildPairPruning(
  moveA: Uint16Array, sizeA: number,
  moveB: Uint16Array, sizeB: number,
  nMoves: number,
): Int8Array {
  const total = sizeA * sizeB;
  const depth = new Int8Array(total).fill(-1);
  const queue = new Int32Array(total);
  depth[0] = 0;
  let head = 0;
  let tail = 1;
  queue[0] = 0;
  while (head < tail) {
    const s = queue[head++];
    const a = (s / sizeB) | 0;
    const b = s - a * sizeB;
    const d = depth[s] + 1;
    for (let m = 0; m < nMoves; m++) {
      const ns = moveA[m * sizeA + a] * sizeB + moveB[m * sizeB + b];
      if (depth[ns] < 0) {
        depth[ns] = d;
        queue[tail++] = ns;
      }
    }
  }
  return depth;
}

let TWIST_DEPTH: Int8Array;
let FLIP_DEPTH: Int8Array;
let SLICE_DEPTH: Int8Array;
let CORNER_DEPTH: Int8Array;
let UDEDGE_DEPTH: Int8Array;
let SLICEPERM_DEPTH: Int8Array;
let TWIST_FLIP_DEPTH: Int8Array;
let FLIP_SLICE_DEPTH: Int8Array;
let TWIST_SLICE_DEPTH: Int8Array;
let CORNER_SLICE_DEPTH: Int8Array;
let UDEDGE_SLICE_DEPTH: Int8Array;

function buildPruningTables(): void {
  TWIST_DEPTH = buildPruning(TWIST_MOVE, 18, 2187);
  FLIP_DEPTH = buildPruning(FLIP_MOVE, 18, 2048);
  SLICE_DEPTH = buildPruning(SLICE_MOVE, 18, 495);
  CORNER_DEPTH = buildPruning(CORNER_MOVE, 10, 40320);
  UDEDGE_DEPTH = buildPruning(UDEDGE_MOVE, 10, 40320);
  SLICEPERM_DEPTH = buildPruning(SLICEPERM_MOVE, 10, 24);
  TWIST_FLIP_DEPTH = buildPairPruning(TWIST_MOVE, 2187, FLIP_MOVE, 2048, 18);
  FLIP_SLICE_DEPTH = buildPairPruning(FLIP_MOVE, 2048, SLICE_MOVE, 495, 18);
  TWIST_SLICE_DEPTH = buildPairPruning(TWIST_MOVE, 2187, SLICE_MOVE, 495, 18);
  CORNER_SLICE_DEPTH = buildPairPruning(CORNER_MOVE, 40320, SLICEPERM_MOVE, 24, 10);
  UDEDGE_SLICE_DEPTH = buildPairPruning(UDEDGE_MOVE, 40320, SLICEPERM_MOVE, 24, 10);
}

// Phase-1 heuristic: the strongest of the three pairwise depths.
function phase1Heuristic(tw: number, fl: number, sl: number): number {
  const a = TWIST_FLIP_DEPTH[tw * 2048 + fl];
  const b = FLIP_SLICE_DEPTH[fl * 495 + sl];
  const c = TWIST_SLICE_DEPTH[tw * 495 + sl];
  return a > b ? (a > c ? a : c) : (b > c ? b : c);
}

// Phase-2 heuristic: the strongest of the three singles and the two pairs.
function phase2Heuristic(cp: number, ep: number, sp: number): number {
  let h = CORNER_DEPTH[cp];
  const b = UDEDGE_DEPTH[ep];
  if (b > h) h = b;
  const c = SLICEPERM_DEPTH[sp];
  if (c > h) h = c;
  const d = CORNER_SLICE_DEPTH[cp * 24 + sp];
  if (d > h) h = d;
  const e = UDEDGE_SLICE_DEPTH[ep * 24 + sp];
  if (e > h) h = e;
  return h;
}

// ---------- search ----------
// Phase 1 never needs more than 12 moves: that is the subgroup's diameter
// in the half-turn metric, so deeper phase-1 legs leave too little for phase 2.
const PHASE1_MAX = 12;

let nodesSpent = 0;
let nodeCap = 0;
let budgetSpent = false;
let phase1Moves: number[] = [];
let phase2Moves: number[] = [];
let foundSolution: number[] | null = null;
// The cube the search is currently solving, kept in step with phase1Moves:
// a move is applied on the way down and undone (by its inverse turn) on the
// way back up, so a subgroup state hands phase 2 its cubies for free.
let liveCube: CubeState = freshCube();

// Phase-2 depth-first search inside the subgroup: only the 10 subgroup moves.
// prevFace / prevPrevFace are the faces of the last two moves already played
// (the tail of phase 1 counts too: a shortest solution never repeats a face
// across the phase boundary either). Returns true when the (cp, ep, sp) state
// is solved, leaving the moves in phase2Moves.
function searchPhase2(
  depth: number, limit: number,
  cp: number, ep: number, sp: number,
  prevFace: number, prevPrevFace: number,
): boolean {
  if (cp === 0 && ep === 0 && sp === 0) return true;
  if (nodesSpent >= nodeCap) { budgetSpent = true; return false; }
  nodesSpent++;
  if (depth + phase2Heuristic(cp, ep, sp) > limit) return false;
  for (let mi = 0; mi < 10; mi++) {
    const m = SUBGROUP_MOVES[mi];
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (face === OPPOSITE[prevFace] && face === prevPrevFace) continue;
    const ncp = CORNER_MOVE[mi * 40320 + cp];
    const nep = UDEDGE_MOVE[mi * 40320 + ep];
    const nsp = SLICEPERM_MOVE[mi * 24 + sp];
    // Prune the child before entering it: a child whose heuristic already
    // exceeds the remaining depth would only count a node and turn back.
    if (depth + 1 + phase2Heuristic(ncp, nep, nsp) > limit) continue;
    phase2Moves.push(m);
    if (searchPhase2(depth + 1, limit, ncp, nep, nsp, face, prevFace)) return true;
    phase2Moves.pop();
    if (budgetSpent) return false;
  }
  return false;
}

// Phase-1 depth-first search, iterative deepening on the phase-1 depth: the
// search runs once per depth cap d1, from the heuristic lower bound up to the
// cap, so the subgroup states it finds are the shallowest ones first. A
// subgroup state reached below the current cap was already tried at its own
// cap, so phase 2 runs only for states reached exactly at the cap. The search
// never turns past a subgroup state.
function searchPhase1(
  depth: number, d1: number, total: number,
  tw: number, fl: number, sl: number,
  prevFace: number, prevPrevFace: number,
): boolean {
  if (tw === 0 && fl === 0 && sl === 0) {
    if (depth !== d1) return false;
    const cp = cornerPermOf(liveCube);
    const ep = udEdgesOf(liveCube);
    const sp = slicePermOf(liveCube);
    const h2 = phase2Heuristic(cp, ep, sp);
    const lastFace = phase1Moves.length > 0 ? (phase1Moves[phase1Moves.length - 1] / 3) | 0 : -1;
    const beforeLast = phase1Moves.length > 1 ? (phase1Moves[phase1Moves.length - 2] / 3) | 0 : -1;
    for (let d2 = h2; d2 <= total - depth; d2++) {
      phase2Moves = [];
      if (searchPhase2(0, d2, cp, ep, sp, lastFace, beforeLast)) {
        foundSolution = phase1Moves.concat(phase2Moves);
        return true;
      }
      if (budgetSpent) return false;
    }
    return false;
  }
  if (nodesSpent >= nodeCap) { budgetSpent = true; return false; }
  nodesSpent++;
  if (depth + phase1Heuristic(tw, fl, sl) > d1) return false;
  if (depth >= d1) return false;
  for (let mi = 0; mi < 18; mi++) {
    const m = ALL_MOVES[mi];
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (face === OPPOSITE[prevFace] && face === prevPrevFace) continue;
    const ntw = TWIST_MOVE[mi * 2187 + tw];
    const nfl = FLIP_MOVE[mi * 2048 + fl];
    const nsl = SLICE_MOVE[mi * 495 + sl];
    // Prune the child before entering it: a child whose heuristic already
    // exceeds the remaining phase-1 depth would only count a node, turn the
    // cube and turn it back. A subgroup child has heuristic 0 and always passes.
    if (depth + 1 + phase1Heuristic(ntw, nfl, nsl) > d1) continue;
    phase1Moves.push(m);
    applyMove(liveCube, m);
    const ok = searchPhase1(depth + 1, d1, total, ntw, nfl, nsl, face, prevFace);
    turnFace(liveCube, face, 4 - ((m % 3) + 1));
    phase1Moves.pop();
    if (ok) return true;
    if (budgetSpent) return false;
  }
  return false;
}

// One bounded two-phase search for a solution of at most `total` moves:
// phase-1 depth deepens from its lower bound, phase 2 deepens from its own.
// The node budget is one pool shared across the phase-1 levels, so a level
// that has no subgroup state (the low ones) spends little and the level where
// the subgroup states actually live gets the rest. The pool is also capped by
// this cube's remaining node allowance, so one hard cube cannot eat the whole
// run's wall budget; `keepReserve` holds back the fallback reserve.
function searchToLength(total: number, budget: number, start: CubeState, keepReserve: boolean): number[] | null {
  foundSolution = null;
  liveCube = cloneCube(start);
  const tw0 = twistOf(start);
  const fl0 = flipOf(start);
  const sl0 = sliceOf(start);
  const low = phase1Heuristic(tw0, fl0, sl0);
  const high = Math.min(PHASE1_MAX, total);
  const usable = PER_CUBE_NODES - cubeNodesUsed - (keepReserve ? FALLBACK_RESERVE : 0);
  nodesSpent = 0;
  nodeCap = Math.max(0, Math.min(budget, usable));
  budgetSpent = false;
  for (let d1 = low; d1 <= high; d1++) {
    phase1Moves = [];
    if (searchPhase1(0, d1, total, tw0, fl0, sl0, -1, -1)) break;
    if (budgetSpent) break;
  }
  cubeNodesUsed += nodesSpent;
  return foundSolution;
}

// Node budgets, counted per cube. The first-solution tries are cheap; the
// improvement tries get the larger share. PER_CUBE_NODES bounds all the
// attempts on one cube together (about 3 seconds of work at the worst), so
// the whole set stays well inside the 60-second wall even if every cube is
// hard; FALLBACK_RESERVE is held back so a cube that finds nothing short
// still gets a long solution rather than no answer at all.
const FIRST_BUDGET = 2000000;
const IMPROVE_BUDGET = 40000000;
const FALLBACK_BUDGET = 100000000;
const PER_CUBE_NODES = 2000000;
const FALLBACK_RESERVE = 300000;
let cubeNodesUsed = 0;

function solveCube(start: CubeState): number[] {
  cubeNodesUsed = 0;
  let best: number[] | null = null;
  // Try 20 first: a 20-move answer is already worth 650 points at par 15,
  // and finding it straight away saves an improvement round.
  for (const total of [20, 21, 22]) {
    const sol = searchToLength(total, FIRST_BUDGET, start, true);
    if (sol) { best = sol; break; }
  }
  if (!best) {
    const sol = searchToLength(30, FALLBACK_BUDGET, start, false);
    if (sol) best = sol;
  }
  if (!best) return [];
  // Keep shortening while a shorter solution turns up, down to 17 moves.
  let len = best.length;
  while (len > 17) {
    const sol = searchToLength(len - 1, IMPROVE_BUDGET, start, true);
    if (!sol) break;
    best = sol;
    len = best.length;
  }
  return best;
}

// ---------- main ----------
const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

buildMoveTables();
buildPruningTables();

for (const id of readdirSync(INPUT_DIR).sort()) {
  const text = readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8').trim();
  const cube = parseCube(text);
  const moves = cube === null ? [] : solveCube(cube);
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), moves.map((m) => MOVE_TEXT[m]).join(' ') + '\n');
}
