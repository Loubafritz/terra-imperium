// Génération procédurale et déterministe de la carte (relief, eau, ressources, décor).
import { RESOURCES, WATER_LEVEL } from './data';
import { Rng, fbm } from './rng';
import type { DecorSpawn, MapData, Pt, ResourceKind, ResourceSpawn } from './types';

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export const BASE_CORE = 4; // taille du Centre-ville (tuiles)

export function generateMap(seed: number, size: number): MapData {
  const rng = new Rng(seed ^ 0x9e3779b9);
  const W = size;
  const H = size;
  const VW = W + 1;
  const heights = new Float32Array(VW * (H + 1));

  // Positions de départ (coin haut-gauche du Centre-ville), diagonale opposée.
  const starts: Pt[] = [
    { x: Math.round(W * 0.2 + rng.range(-2, 2)), y: Math.round(H * 0.2 + rng.range(-2, 2)) },
    { x: Math.round(W * 0.8 + rng.range(-2, 2)) - BASE_CORE, y: Math.round(H * 0.8 + rng.range(-2, 2)) - BASE_CORE },
  ];

  // 1. Relief : deux octaves de bruit, bords abaissés pour un rendu « île ».
  for (let j = 0; j <= H; j++) {
    for (let i = 0; i <= W; i++) {
      const base = fbm(i * 0.05, j * 0.05, seed, 5);
      const ridge = fbm(i * 0.11 + 40, j * 0.11 - 10, seed + 99, 3);
      let h = (base - 0.5) * 14 + 3.0 + Math.max(0, ridge - 0.6) * 12;
      const edge = clamp01(Math.min(i, W - i, j, H - j) / 9);
      h *= 0.6 + 0.4 * edge;
      heights[j * VW + i] = h;
    }
  }

  // 2. Plateaux plats autour des bases.
  for (const s of starts) {
    const cx = s.x + BASE_CORE / 2;
    const cy = s.y + BASE_CORE / 2;
    for (let j = 0; j <= H; j++) {
      for (let i = 0; i <= W; i++) {
        const d = Math.hypot(i - cx, j - cy);
        if (d < 19) {
          const t = clamp01((d - 7) / 10);
          const k = t * t * (3 - 2 * t);
          const idx = j * VW + i;
          heights[idx] = 3.2 * (1 - k) + heights[idx] * k;
        }
      }
    }
  }

  // 3. Couloir terrestre entre les deux bases (garantit l'accessibilité).
  {
    const [a, b] = starts;
    const ax = a.x + BASE_CORE / 2;
    const ay = a.y + BASE_CORE / 2;
    const bx = b.x + BASE_CORE / 2;
    const by = b.y + BASE_CORE / 2;
    const steps = Math.ceil(Math.hypot(bx - ax, by - ay) * 2);
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const px = ax + (bx - ax) * t;
      const py = ay + (by - ay) * t;
      for (let j = Math.floor(py - 3); j <= Math.ceil(py + 3); j++) {
        for (let i = Math.floor(px - 3); i <= Math.ceil(px + 3); i++) {
          if (i < 0 || j < 0 || i > W || j > H) continue;
          if (Math.hypot(i - px, j - py) <= 3) {
            const idx = j * VW + i;
            heights[idx] = Math.max(heights[idx], WATER_LEVEL + 0.6);
          }
        }
      }
    }
  }

  // 4. Eau : tuiles dont la hauteur moyenne est sous le niveau de l'eau.
  const water = new Uint8Array(W * H);
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const avg =
        (heights[j * VW + i] + heights[j * VW + i + 1] + heights[(j + 1) * VW + i] + heights[(j + 1) * VW + i + 1]) / 4;
      if (avg < WATER_LEVEL) water[j * W + i] = 1;
    }
  }

  // Helpers d'occupation pendant la génération.
  const reserved = new Uint8Array(W * H);
  const baseZone = new Uint8Array(W * H); // zone centrale : pas d'arbres neutres
  for (const s of starts) {
    const cx = s.x + BASE_CORE / 2;
    const cy = s.y + BASE_CORE / 2;
    for (let j = 0; j < H; j++) {
      for (let i = 0; i < W; i++) {
        if (Math.hypot(i + 0.5 - cx, j + 0.5 - cy) < 7) baseZone[j * W + i] = 1;
      }
    }
  }

  const flatRange = (tx: number, ty: number, w: number, h: number): number => {
    let lo = Infinity;
    let hi = -Infinity;
    for (let j = ty; j <= ty + h; j++) {
      for (let i = tx; i <= tx + w; i++) {
        const v = heights[j * VW + i];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
    return hi - lo;
  };

  const canPlace = (tx: number, ty: number, w: number, h: number, maxRange: number, noBase = false): boolean => {
    if (tx < 1 || ty < 1 || tx + w > W - 1 || ty + h > H - 1) return false;
    for (let j = ty; j < ty + h; j++) {
      for (let i = tx; i < tx + w; i++) {
        const idx = j * W + i;
        if (water[idx] || reserved[idx]) return false;
        if (noBase && baseZone[idx]) return false;
      }
    }
    return flatRange(tx, ty, w, h) <= maxRange;
  };

  const resources: ResourceSpawn[] = [];
  const addRes = (kind: ResourceKind, tx: number, ty: number, species = 0) => {
    const def = RESOURCES[kind];
    for (let j = ty; j < ty + def.h; j++) {
      for (let i = tx; i < tx + def.w; i++) reserved[j * W + i] = 1;
    }
    resources.push({ kind, tx, ty, species });
  };

  const forest = (cx: number, cy: number, n: number, radius: number) => {
    const species = rng.int(0, 1);
    let placed = 0;
    for (let tries = 0; tries < n * 8 && placed < n; tries++) {
      const a = rng.range(0, Math.PI * 2);
      const r = radius * Math.sqrt(rng.next());
      const tx = Math.floor(cx + Math.cos(a) * r);
      const ty = Math.floor(cy + Math.sin(a) * r);
      if (canPlace(tx, ty, 1, 1, 3, true)) {
        addRes('tree', tx, ty, species);
        placed++;
      }
    }
  };

  const findSpot = (cx: number, cy: number, w: number, h: number, radius: number, maxRange: number): Pt | null => {
    for (let t = 0; t < 60; t++) {
      const tx = Math.round(cx + rng.range(-radius, radius));
      const ty = Math.round(cy + rng.range(-radius, radius));
      if (canPlace(tx, ty, w, h, maxRange, true)) return { x: tx, y: ty };
    }
    return null;
  };

  // 5. Ressources autour de chaque base.
  const mid = { x: W / 2, y: H / 2 };
  for (const s of starts) {
    const cx = s.x + BASE_CORE / 2;
    const cy = s.y + BASE_CORE / 2;
    const dx = mid.x - cx;
    const dy = mid.y - cy;
    const len = Math.hypot(dx, dy) || 1;
    const dirx = dx / len;
    const diry = dy / len;
    const perx = -diry;
    const pery = dirx;

    // Réserve le centre-ville et une marge pour qu'aucune ressource ne le bloque.
    for (let j = s.y - 1; j < s.y + BASE_CORE + 1; j++) {
      for (let i = s.x - 1; i < s.x + BASE_CORE + 1; i++) {
        if (i >= 0 && j >= 0 && i < W && j < H) reserved[j * W + i] = 1;
      }
    }

    // Buissons de baies, côté extérieur de la base.
    const outAngle = Math.atan2(-diry, -dirx);
    for (let m = 0; m < 5; m++) {
      const ang = outAngle + (m - 2) * 0.42;
      const r = 6.5 + rng.range(0, 1.5);
      const tx = Math.floor(cx + Math.cos(ang) * r);
      const ty = Math.floor(cy + Math.sin(ang) * r);
      if (canPlace(tx, ty, 1, 1, 3, false)) addRes('berry', tx, ty);
    }

    // Mines d'or et de pierre, côté centre de la carte.
    const gold = findSpot(cx + dirx * 11 + perx * 5, cy + diry * 11 + pery * 5, 2, 2, 2.5, 1.2);
    if (gold) addRes('gold', gold.x, gold.y);
    const stone = findSpot(cx + dirx * 10 - perx * 5, cy + diry * 10 - pery * 5, 2, 2, 2.5, 1.2);
    if (stone) addRes('stone', stone.x, stone.y);

    // Deux forêts proches.
    forest(cx + perx * 11, cy + pery * 11, 26, 5.5);
    forest(cx - perx * 12 - dirx * 3, cy - pery * 12 - diry * 3, 22, 5);
  }

  // 6. Ressources neutres dispersées sur la carte.
  const farFromBases = (x: number, y: number, d: number) =>
    starts.every((s) => Math.hypot(x - (s.x + BASE_CORE / 2), y - (s.y + BASE_CORE / 2)) > d);

  for (let c = 0; c < 26; c++) {
    const cx = rng.range(8, W - 8);
    const cy = rng.range(8, H - 8);
    if (!farFromBases(cx, cy, 20)) continue;
    forest(cx, cy, rng.int(14, 34), rng.range(3, 6));
  }
  for (const kind of ['gold', 'stone'] as const) {
    let placed = 0;
    for (let t = 0; t < 200 && placed < 5; t++) {
      const cx = rng.range(8, W - 8);
      const cy = rng.range(8, H - 8);
      if (!farFromBases(cx, cy, 24)) continue;
      const spot = findSpot(cx, cy, 2, 2, 1, 1.2);
      if (spot) {
        addRes(kind, spot.x, spot.y);
        placed++;
      }
    }
  }

  // 7. Décor : rochers, buissons et fleurs (non bloquant).
  const decor: DecorSpawn[] = [];
  for (let n = 0; n < 900 && decor.length < 700; n++) {
    const x = rng.range(1.5, W - 1.5);
    const y = rng.range(1.5, H - 1.5);
    const idx = Math.floor(y) * W + Math.floor(x);
    if (water[idx] || reserved[idx]) continue;
    const r = rng.next();
    const type = r < 0.25 ? 0 : r < 0.7 ? 1 : 2;
    decor.push({ type, x, y, s: rng.range(0.6, 1.4), r: rng.range(0, Math.PI * 2) });
  }

  return { seed, W, H, heights, water, starts, resources, decor };
}
