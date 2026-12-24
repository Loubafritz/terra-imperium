// Recherche de chemin A* sur la grille des tuiles, avec lissage par ligne de vue.
import type { Pt } from './types';

export interface Grid {
  readonly W: number;
  readonly H: number;
  isWalkable(tx: number, ty: number): boolean;
}

const SQRT2 = Math.SQRT2;
const MAX_NODES = 14000;

// Tampons réutilisés entre les appels (évite les allocations par frame).
let gScore = new Float32Array(0);
let parent = new Int32Array(0);
let stamp = new Uint32Array(0);
let closed = new Uint32Array(0);
let generation = 0;

const heapK: number[] = [];
const heapV: number[] = [];

function ensureBuffers(n: number): void {
  if (gScore.length >= n) return;
  gScore = new Float32Array(n);
  parent = new Int32Array(n);
  stamp = new Uint32Array(n);
  closed = new Uint32Array(n);
  generation = 0;
}

function heapPush(k: number, v: number): void {
  heapK.push(k);
  heapV.push(v);
  let i = heapK.length - 1;
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (heapK[p] <= k) break;
    heapK[i] = heapK[p];
    heapV[i] = heapV[p];
    i = p;
  }
  heapK[i] = k;
  heapV[i] = v;
}

function heapPop(): number {
  const top = heapV[0];
  const lastK = heapK.pop() as number;
  const lastV = heapV.pop() as number;
  const n = heapK.length;
  if (n > 0) {
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= n) break;
      if (c + 1 < n && heapK[c + 1] < heapK[c]) c++;
      if (heapK[c] >= lastK) break;
      heapK[i] = heapK[c];
      heapV[i] = heapV[c];
      i = c;
    }
    heapK[i] = lastK;
    heapV[i] = lastV;
  }
  return top;
}

function nearestWalkable(grid: Grid, tx: number, ty: number, radius: number): Pt | null {
  if (grid.isWalkable(tx, ty)) return { x: tx + 0.5, y: ty + 0.5 };
  for (let r = 1; r <= radius; r++) {
    for (let j = ty - r; j <= ty + r; j++) {
      for (let i = tx - r; i <= tx + r; i++) {
        if (Math.max(Math.abs(i - tx), Math.abs(j - ty)) !== r) continue;
        if (grid.isWalkable(i, j)) return { x: i + 0.5, y: j + 0.5 };
      }
    }
  }
  return null;
}

/** Ligne de vue entre deux points : toutes les tuiles traversées doivent être praticables. */
function lineOfSight(grid: Grid, x0: number, y0: number, x1: number, y1: number): boolean {
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 3));
  for (let k = 0; k <= steps; k++) {
    const t = k / steps;
    const tx = Math.floor(x0 + (x1 - x0) * t);
    const ty = Math.floor(y0 + (y1 - y0) * t);
    if (!grid.isWalkable(tx, ty)) return false;
  }
  return true;
}

function smooth(grid: Grid, sx: number, sy: number, pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  let ax = sx;
  let ay = sy;
  let i = 0;
  while (i < pts.length) {
    let best = i;
    const limit = Math.min(pts.length - 1, i + 40);
    for (let j = limit; j > i; j--) {
      if (lineOfSight(grid, ax, ay, pts[j].x, pts[j].y)) {
        best = j;
        break;
      }
    }
    out.push(pts[best]);
    ax = pts[best].x;
    ay = pts[best].y;
    i = best + 1;
  }
  return out;
}

/**
 * Chemin de (sx, sy) à (gx, gy). Renvoie les points de passage (centres de tuiles),
 * sans le point de départ, ou null si aucun chemin n'est trouvé.
 */
export function findPath(grid: Grid, sx: number, sy: number, gx: number, gy: number): Pt[] | null {
  const W = grid.W;
  const H = grid.H;
  ensureBuffers(W * H);

  const startTile = nearestWalkable(grid, clampI(Math.floor(sx), 0, W - 1), clampI(Math.floor(sy), 0, H - 1), 2);
  const goalTile = nearestWalkable(grid, clampI(Math.floor(gx), 0, W - 1), clampI(Math.floor(gy), 0, H - 1), 3);
  if (!startTile || !goalTile) return null;

  const start = Math.floor(startTile.y) * W + Math.floor(startTile.x);
  const goal = Math.floor(goalTile.y) * W + Math.floor(goalTile.x);
  if (start === goal) return [goalTile];

  const gxT = Math.floor(goalTile.x);
  const gyT = Math.floor(goalTile.y);
  generation++;
  heapK.length = 0;
  heapV.length = 0;

  stamp[start] = generation;
  gScore[start] = 0;
  parent[start] = -1;
  heapPush(octile(Math.floor(startTile.x), Math.floor(startTile.y), gxT, gyT), start);

  let expanded = 0;
  let found = false;
  while (heapK.length > 0) {
    const cur = heapPop();
    if (closed[cur] === generation) continue;
    closed[cur] = generation;
    if (cur === goal) {
      found = true;
      break;
    }
    if (++expanded > MAX_NODES) return null;

    const cx = cur % W;
    const cy = (cur - cx) / W;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const ni = ny * W + nx;
        if (closed[ni] === generation) continue;
        if (!grid.isWalkable(nx, ny)) continue;
        const diag = dx !== 0 && dy !== 0;
        if (diag && (!grid.isWalkable(cx + dx, cy) || !grid.isWalkable(cx, cy + dy))) continue;
        const ng = gScore[cur] + (diag ? SQRT2 : 1);
        if (stamp[ni] !== generation || ng < gScore[ni]) {
          stamp[ni] = generation;
          gScore[ni] = ng;
          parent[ni] = cur;
          heapPush(ng + octile(nx, ny, gxT, gyT), ni);
        }
      }
    }
  }
  if (!found) return null;

  const tiles: Pt[] = [];
  for (let n = goal; n !== -1; n = parent[n]) {
    const tx = n % W;
    tiles.push({ x: tx + 0.5, y: (n - tx) / W + 0.5 });
    if (n === start) break;
  }
  tiles.reverse();
  // Le premier point est la tuile de départ : on le retire pour ne garder que les points de passage.
  tiles.shift();
  if (tiles.length === 0) return [goalTile];
  return smooth(grid, sx, sy, tiles);
}

function octile(x0: number, y0: number, x1: number, y1: number): number {
  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  return Math.max(dx, dy) + (SQRT2 - 1) * Math.min(dx, dy);
}

function clampI(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Point praticable le plus proche de l'empreinte (tx, ty, fw, fh), vu depuis (fromX, fromY).
 * Pour une unité (fw = fh = 0), renvoie une tuile voisine de la position cible.
 */
export function findApproach(
  grid: Grid,
  tx: number,
  ty: number,
  fw: number,
  fh: number,
  fromX: number,
  fromY: number,
): Pt | null {
  let best: Pt | null = null;
  let bestD = Infinity;
  for (let j = ty - 1; j <= ty + Math.max(fh, 1); j++) {
    for (let i = tx - 1; i <= tx + Math.max(fw, 1); i++) {
      if (fw > 0 && fh > 0 && i >= tx && i < tx + fw && j >= ty && j < ty + fh) continue;
      if (!grid.isWalkable(i, j)) continue;
      const px = i + 0.5;
      const py = j + 0.5;
      const d = Math.hypot(px - fromX, py - fromY);
      if (d < bestD) {
        bestD = d;
        best = { x: px, y: py };
      }
    }
  }
  return best;
}
