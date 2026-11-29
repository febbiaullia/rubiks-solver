// Rubik's Cube solver: Kociemba two-phase algorithm with IDA* search and
// pruning tables generated at startup. Reads /input/<id>/cube.txt (54-letter
// facelet string, Kociemba order U R F D L B) and writes /output/<id>/solution.txt.
// Spends a per-cube time budget improving the first solution found.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const TOTAL_BUDGET_MS = 52_000;
const t0 = Date.now();

// ---- Cubie model (corners URF UFL ULB UBR DFR DLF DBL DRB; edges UR UF UL UB DR DF DL DB FR FL BL BR) ----
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];
type Cubie = { cp: number[]; co: number[]; ep: number[]; eo: number[] };
const solved = (): Cubie => ({ cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] });
function mul(a: Cubie, b: Cubie): Cubie {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { const f = b.cp[i]; cp[i] = a.cp[f]; co[i] = (a.co[f] + b.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { const f = b.ep[i]; ep[i] = a.ep[f]; eo[i] = (a.eo[f] + b.eo[i]) % 2; }
  return { cp, co, ep, eo };
}
// 18 moves: index = face*3 + power (0=quarter CW, 1=half, 2=quarter CCW), faces U R F D L B
const MOVES: Cubie[] = [];
for (let f = 0; f < 6; f++) { let m = solved(); for (let p = 0; p < 3; p++) { m = mul(m, BASIC[f]); MOVES.push(m); } }
const FACE = 'URFDLB';
const moveName = (m: number) => FACE[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---- Facelet parsing (Kociemba order) ----
const F = (face: string, n: number) => 9 * FACE.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [F('U', 9), F('R', 1), F('F', 3)], [F('U', 7), F('F', 1), F('L', 3)],
  [F('U', 1), F('L', 1), F('B', 3)], [F('U', 3), F('B', 1), F('R', 3)],
  [F('D', 3), F('F', 9), F('R', 7)], [F('D', 1), F('L', 9), F('F', 7)],
  [F('D', 7), F('B', 9), F('L', 7)], [F('D', 9), F('R', 9), F('B', 7)],
];
const EDGE_FACELET = [
  [F('U', 6), F('R', 2)], [F('U', 8), F('F', 2)], [F('U', 4), F('L', 2)], [F('U', 2), F('B', 2)],
  [F('D', 6), F('R', 8)], [F('D', 2), F('F', 8)], [F('D', 4), F('L', 8)], [F('D', 8), F('B', 8)],
  [F('F', 6), F('R', 4)], [F('F', 4), F('L', 6)], [F('B', 6), F('L', 4)], [F('B', 4), F('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];
function parse(s: string): Cubie {
  const c = solved();
  for (let i = 0; i < 8; i++) {
    const cols = CORNER_FACELET[i].map((x) => s[x]).join('');
    for (let j = 0; j < 8; j++) {
      const cc = CORNER_COLOR[j];
      if (cols.split('').sort().join('') === cc.split('').sort().join('')) {
        c.cp[i] = j;
        c.co[i] = cols.indexOf(cc[0]); // orientation: position of U/D color... first color of cubie name is U or D
        break;
      }
    }
  }
  for (let i = 0; i < 12; i++) {
    const cols = EDGE_FACELET[i].map((x) => s[x]).join('');
    for (let j = 0; j < 12; j++) {
      const ec = EDGE_COLOR[j];
      if (cols.split('').sort().join('') === ec.split('').sort().join('')) {
        c.ep[i] = j;
        c.eo[i] = cols[0] === ec[0] ? 0 : 1;
        break;
      }
    }
  }
  return c;
}

// ---- Coordinates ----
function twist(c: Cubie) { let t = 0; for (let i = 0; i < 7; i++) t = t * 3 + c.co[i]; return t; }
function flip(c: Cubie) { let t = 0; for (let i = 0; i < 11; i++) t = t * 2 + c.eo[i]; return t; }
const CNK: number[][] = Array.from({ length: 13 }, () => new Array(13).fill(0));
for (let n = 0; n < 13; n++) { CNK[n][0] = 1; for (let k = 1; k <= n; k++) CNK[n][k] = (CNK[n - 1][k - 1] || 0) + (CNK[n - 1][k] || 0); }
function slice(c: Cubie) { // positions of slice edges (ep>=8) among 12 -> combination index 0..494 (0 = solved)
  let idx = 0, k = 4;
  for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) { idx += CNK[11 - i][k]; k--; }
  return idx;
}
function permIdx(p: number[]) { let idx = 0; for (let i = 0; i < p.length; i++) { let n = 0; for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) n++; idx = idx * (p.length - i) + n; } return idx; }
const cornerPerm = (c: Cubie) => permIdx(c.cp);
const edgePerm8 = (c: Cubie) => permIdx(c.ep.slice(0, 8));
const slicePerm = (c: Cubie) => permIdx(c.ep.slice(8, 12).map((x) => x - 8));

// ---- Move tables (built from cubie representatives) ----
function cubieFromTwist(t: number): Cubie { const c = solved(); let s = 0; for (let i = 6; i >= 0; i--) { c.co[i] = t % 3; s += c.co[i]; t = (t / 3) | 0; } c.co[7] = (3 - (s % 3)) % 3; return c; }
function cubieFromFlip(t: number): Cubie { const c = solved(); let s = 0; for (let i = 10; i >= 0; i--) { c.eo[i] = t % 2; s += c.eo[i]; t = (t / 2) | 0; } c.eo[11] = s % 2; return c; }
function cubieFromSlice(idx: number): Cubie {
  const c = solved(); const pos: number[] = []; let k = 4;
  for (let i = 0; i < 12 && k > 0; i++) { if (idx >= CNK[11 - i][k]) { idx -= CNK[11 - i][k]; pos.push(i); k--; } }
  const others = [0, 1, 2, 3, 4, 5, 6, 7].slice(); let oi = 0, si = 0;
  for (let i = 0; i < 12; i++) c.ep[i] = pos.includes(i) ? 8 + si++ : others[oi++];
  return c;
}
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function cubieFromPerm(idx: number, n: number): number[] {
  // Inverse of permIdx: Lehmer-code unranking.
  const a = Array.from({ length: n }, (_, i) => i); const r: number[] = [];
  for (let i = n - 1; i >= 0; i--) { const k = (idx / FACT[i]) | 0; idx %= FACT[i]; r.push(a.splice(k, 1)[0]); }
  return r;
}
const N_TWIST = 2187, N_FLIP = 2048, N_SLICE = 495, N_CP = 40320, N_EP8 = 40320, N_SP = 24;
const twistMove = new Int32Array(N_TWIST * 18), flipMove = new Int32Array(N_FLIP * 18), sliceMove = new Int32Array(N_SLICE * 18);
const cpMove = new Int32Array(N_CP * 18), ep8Move = new Int32Array(N_EP8 * 18), spMove = new Int32Array(N_SP * 18);
for (let t = 0; t < N_TWIST; t++) { const c = cubieFromTwist(t); for (let m = 0; m < 18; m++) twistMove[t * 18 + m] = twist(mul(c, MOVES[m])); }
for (let t = 0; t < N_FLIP; t++) { const c = cubieFromFlip(t); for (let m = 0; m < 18; m++) flipMove[t * 18 + m] = flip(mul(c, MOVES[m])); }
for (let t = 0; t < N_SLICE; t++) { const c = cubieFromSlice(t); for (let m = 0; m < 18; m++) sliceMove[t * 18 + m] = slice(mul(c, MOVES[m])); }
for (let t = 0; t < N_CP; t++) { const c = solved(); c.cp = cubieFromPerm(t, 8); for (let m = 0; m < 18; m++) cpMove[t * 18 + m] = cornerPerm(mul(c, MOVES[m])); }
for (let t = 0; t < N_EP8; t++) { const c = solved(); c.ep = [...cubieFromPerm(t, 8), 8, 9, 10, 11]; for (let m = 0; m < 18; m++) { const r = mul(c, MOVES[m]); ep8Move[t * 18 + m] = permIdx(r.ep.slice(0, 8).map((x) => (x >= 8 ? x : x))); } }
for (let t = 0; t < N_SP; t++) { const c = solved(); c.ep = [0, 1, 2, 3, 4, 5, 6, 7, ...cubieFromPerm(t, 4).map((x) => x + 8)]; for (let m = 0; m < 18; m++) { const r = mul(c, MOVES[m]); spMove[t * 18 + m] = slicePerm(r); } }

// ---- Pruning tables (BFS) ----
function bfs(n: number, moves: number[], trans: (s: number, m: number) => number): Int8Array {
  const d = new Int8Array(n).fill(-1); d[0] = 0; let frontier = [0], depth = 0;
  while (frontier.length) {
    depth++; const next: number[] = [];
    for (const s of frontier) for (const m of moves) { const t = trans(s, m); if (d[t] < 0) { d[t] = depth; next.push(t); } }
    frontier = next;
  }
  return d;
}
const ALL18 = Array.from({ length: 18 }, (_, i) => i);
const P2MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16]; // U U2 U' D D2 D' R2 F2 L2 B2
const pruneTwistSlice = bfs(N_TWIST * N_SLICE, ALL18, (s, m) => twistMove[((s / N_SLICE) | 0) * 18 + m] * N_SLICE + sliceMove[(s % N_SLICE) * 18 + m]);
const pruneFlipSlice = bfs(N_FLIP * N_SLICE, ALL18, (s, m) => flipMove[((s / N_SLICE) | 0) * 18 + m] * N_SLICE + sliceMove[(s % N_SLICE) * 18 + m]);
const pruneCpSp = bfs(N_CP * N_SP, P2MOVES, (s, m) => cpMove[((s / N_SP) | 0) * 18 + m] * N_SP + spMove[(s % N_SP) * 18 + m]);
const pruneEpSp = bfs(N_EP8 * N_SP, P2MOVES, (s, m) => ep8Move[((s / N_SP) | 0) * 18 + m] * N_SP + spMove[(s % N_SP) * 18 + m]);

// ---- Search ----
const axis = (m: number) => (m / 9) | 0; // faces U R F D L B -> axes UD=0? use face pairs: U/D, R/L, F/B
const faceOf = (m: number) => (m / 3) | 0;
const sameAxis = (a: number, b: number) => (faceOf(a) % 3) === (faceOf(b) % 3);
let deadline = 0;
function phase2(cp: number, ep: number, sp: number, bound: number, path: number[]): boolean {
  if (cp === 0 && ep === 0 && sp === 0) return true;
  if (bound === 0) return false;
  if (Math.max(pruneCpSp[cp * N_SP + sp], pruneEpSp[ep * N_SP + sp]) > bound) return false;
  for (const m of P2MOVES) {
    if (path.length && faceOf(m) === faceOf(path[path.length - 1])) continue;
    if (path.length >= 2 && sameAxis(m, path[path.length - 1]) && faceOf(m) === faceOf(path[path.length - 2])) continue;
    path.push(m);
    if (phase2(cpMove[cp * 18 + m], ep8Move[ep * 18 + m], spMove[sp * 18 + m], bound - 1, path)) return true;
    path.pop();
  }
  return false;
}
function solveCube(c: Cubie, budgetMs: number): number[] {
  deadline = Date.now() + budgetMs;
  const tw0 = twist(c), fl0 = flip(c), sl0 = slice(c);
  let best: number[] | null = null;
  const p1: number[] = [];
  const tryPhase2 = (cubeAfterP1: Cubie, len1: number) => {
    const cp = cornerPerm(cubeAfterP1), ep = edgePerm8(cubeAfterP1), sp = slicePerm(cubeAfterP1);
    const lb = Math.max(pruneCpSp[cp * N_SP + sp], pruneEpSp[ep * N_SP + sp]);
    const maxTotal = best ? best.length - 1 : 24;
    for (let b = lb; len1 + b <= maxTotal; b++) {
      const p2: number[] = [];
      if (phase2(cp, ep, sp, b, p2)) { const total = [...p1, ...p2]; if (!best || total.length < best.length) best = total; return; }
      if (Date.now() > deadline) return;
    }
  };
  const dfs1 = (tw: number, fl: number, sl: number, cube: Cubie, bound: number): boolean => {
    if (tw === 0 && fl === 0 && sl === 0) { tryPhase2(cube, p1.length); return true; }
    if (bound === 0) return false;
    if (Math.max(pruneTwistSlice[tw * N_SLICE + sl], pruneFlipSlice[fl * N_SLICE + sl]) > bound) return false;
    if (Date.now() > deadline) return true;
    for (let m = 0; m < 18; m++) {
      if (p1.length && faceOf(m) === faceOf(p1[p1.length - 1])) continue;
      if (p1.length >= 2 && sameAxis(m, p1[p1.length - 1]) && faceOf(m) === faceOf(p1[p1.length - 2])) continue;
      p1.push(m);
      dfs1(twistMove[tw * 18 + m], flipMove[fl * 18 + m], sliceMove[sl * 18 + m], mul(cube, MOVES[m]), bound - 1);
      p1.pop();
      if (Date.now() > deadline) return true;
    }
    return false;
  };
  const lb1 = Math.max(pruneTwistSlice[tw0 * N_SLICE + sl0], pruneFlipSlice[fl0 * N_SLICE + sl0]);
  for (let b = lb1; b <= 12; b++) {
    dfs1(tw0, fl0, sl0, c, b);
    if (Date.now() > deadline) break;
    if (best && b >= (best as number[]).length) break;
  }
  return best ?? [];
}
function simplify(moves: number[]): number[] {
  const out: number[] = [];
  for (const m of moves) {
    const f = faceOf(m), p = m % 3; // 0=1,1=2,2=3 quarter turns
    if (out.length && faceOf(out[out.length - 1]) === f) {
      const prev = out.pop()!; const total = ((prev % 3) + 1 + p + 1) % 4;
      if (total !== 0) out.push(f * 3 + total - 1);
    } else out.push(m);
  }
  return out;
}

// ---- Main ----
const ids = readdirSync(I).sort();
const perCube = Math.max(500, (TOTAL_BUDGET_MS - (Date.now() - t0)) / Math.max(1, ids.length));
for (const id of ids) {
  const s = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const cube = parse(s);
  const remaining = TOTAL_BUDGET_MS - (Date.now() - t0);
  const budget = Math.max(300, Math.min(perCube, remaining - 300));
  const sol = simplify(solveCube(cube, budget));
  // verify
  let v = cube; for (const m of sol) v = mul(v, MOVES[m]);
  const ok = v.cp.every((x, i) => x === i) && v.co.every((x) => x === 0) && v.ep.every((x, i) => x === i) && v.eo.every((x) => x === 0);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), (ok ? sol.map(moveName).join(' ') : '') + '\n');
}
