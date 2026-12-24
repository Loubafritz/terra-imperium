// Textures procédurales (aucun fichier image) : sols, roches, crépi, tuiles, bois, pierre, écorce, toile et sprites.
import * as THREE from 'three';
import { periodicNoise } from '../game/rng';

export interface Textures {
  grass: THREE.CanvasTexture;
  dry: THREE.CanvasTexture;
  rock: THREE.CanvasTexture;
  sand: THREE.CanvasTexture;
  mud: THREE.CanvasTexture;
  /** Variation à grande échelle sur toute la carte (données brutes, non sRGB). */
  macro: THREE.CanvasTexture;
  plaster: THREE.CanvasTexture;
  plasterN: THREE.CanvasTexture;
  roof: THREE.CanvasTexture;
  planks: THREE.CanvasTexture;
  stone: THREE.CanvasTexture;
  stoneN: THREE.CanvasTexture;
  soil: THREE.CanvasTexture;
  straw: THREE.CanvasTexture;
  bark: THREE.CanvasTexture;
  cloth: THREE.CanvasTexture;
  /** Touffe d'herbe découpée (alpha). */
  card: THREE.CanvasTexture;
  waterN: THREE.CanvasTexture;
  /** Bruit de mousse, données brutes. */
  foam: THREE.CanvasTexture;
  /** Ombre de contact sous les unités et les bâtiments. */
  blob: THREE.CanvasTexture;
  /** Particule ronde (poussière, copeaux, étincelles). */
  dot: THREE.CanvasTexture;
}

type Paint = (u: number, v: number, x: number, y: number) => [number, number, number];

const clamp255 = (v: number) => Math.max(0, Math.min(255, v));
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

function canvasOf(w: number, h = w): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D indisponible');
  return { canvas, ctx };
}

/** Peint une texture pixel par pixel ; elle se répète sans couture. */
function paint(size: number, fn: Paint, srgb = true): THREE.CanvasTexture {
  const { canvas, ctx } = canvasOf(size);
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [r, g, b] = fn(x / size, y / size, x, y);
      const i = (y * size + x) * 4;
      img.data[i] = clamp255(r);
      img.data[i + 1] = clamp255(g);
      img.data[i + 2] = clamp255(b);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

/** Bruit périodique (se raccorde sans couture), dans [0, 1]. */
const pn = (u: number, v: number, p: number, s: number) => periodicNoise(u * p, v * p, p, s);

/** Somme de bruits périodiques à plusieurs échelles, dans [0, 1]. */
function fbm(u: number, v: number, base: number, seed: number, octaves = 4): number {
  let sum = 0;
  let norm = 0;
  let amp = 0.5;
  let p = base;
  for (let i = 0; i < octaves; i++) {
    sum += amp * pn(u, v, p, seed + i * 13);
    norm += amp;
    amp *= 0.5;
    p *= 2;
  }
  return sum / norm;
}

/** Valeur pseudo-aléatoire dans [0, 1) pour une cellule (variation par tuile ou par planche). */
function cellRand(a: number, b: number): number {
  let h = Math.imul(a, 374761393) ^ Math.imul(b, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Carte de normales déduite d'une hauteur : donne du relief à la lumière rasante. */
function normalPaint(size: number, strength: number, hfn: (u: number, v: number) => number): THREE.CanvasTexture {
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) h[y * size + x] = hfn(x / size, y / size);
  }
  return paint(
    size,
    (_u, _v, x, y) => {
      const xl = (x - 1 + size) % size;
      const xr = (x + 1) % size;
      const yu = (y - 1 + size) % size;
      const yd = (y + 1) % size;
      const dx = (h[y * size + xr] - h[y * size + xl]) * strength;
      const dy = (h[yd * size + x] - h[yu * size + x]) * strength;
      const len = Math.hypot(dx, dy, 1);
      return [(-dx / len) * 127.5 + 127.5, (-dy / len) * 127.5 + 127.5, (1 / len) * 127.5 + 127.5];
    },
    false,
  );
}

/** Sprite radial (ombre de contact, particule). */
function radialSprite(size: number, stops: Array<[number, string]>): THREE.CanvasTexture {
  const { canvas, ctx } = canvasOf(size);
  const c = size / 2;
  const g = ctx.createRadialGradient(c, c, 0, c, c, c);
  for (const [t, col] of stops) g.addColorStop(t, col);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Touffe d'herbe : quelques brins courbes et colorés, sur fond transparent. */
function grassCard(): THREE.CanvasTexture {
  const w = 64;
  const h = 96;
  const { canvas, ctx } = canvasOf(w, h);
  ctx.clearRect(0, 0, w, h);
  let seed = 7;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let i = 0; i < 26; i++) {
    const x = 4 + rnd() * (w - 8);
    const lean = (rnd() - 0.5) * 22;
    const bh = 42 + rnd() * 50;
    const bw = 2.2 + rnd() * 2.6;
    const shade = rnd();
    const r = Math.round(74 + 70 * shade);
    const g = Math.round(104 + 60 * rnd());
    const b = Math.round(40 + 22 * shade);
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.beginPath();
    ctx.moveTo(x - bw, h);
    ctx.quadraticCurveTo(x + lean * 0.2, h - bh * 0.55, x + lean, h - bh);
    ctx.quadraticCurveTo(x + lean * 0.2 + bw * 0.6, h - bh * 0.55, x + bw, h);
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

let cache: Textures | null = null;

export function getTextures(): Textures {
  if (cache) return cache;

  // Sols : herbe, terre sèche, roche, sable et boue (albedo sRGB).
  const grass = paint(512, (u, v) => {
    const big = fbm(u, v, 4, 1, 3);
    const dry = Math.max(0, fbm(u, v, 8, 2, 3) - 0.55) * 3;
    const blades = pn(u, v, 128, 3);
    const k = 0.8 + 0.35 * big + 0.08 * (blades - 0.5);
    return [(88 + 40 * dry) * k, (118 - 6 * dry) * k, (52 + 6 * dry) * k];
  });

  const dry = paint(256, (u, v) => {
    const k = 0.8 + 0.3 * fbm(u, v, 8, 7, 4);
    return [150 * k, 132 * k, 78 * k];
  });

  const rock = paint(512, (u, v) => {
    const strata = 0.5 + 0.5 * Math.sin((v * 10 + 0.4 * fbm(u, v, 4, 81, 2)) * Math.PI * 2);
    const k = 0.72 + 0.15 * strata + 0.35 * fbm(u, v, 16, 82, 4);
    return [126 * k, 120 * k, 110 * k];
  });

  const sand = paint(256, (u, v) => {
    const ripple = 0.5 + 0.5 * Math.sin((u * 32 + 0.5 * fbm(u, v, 4, 91, 2)) * Math.PI * 2);
    const k = 0.9 + 0.08 * ripple + 0.06 * fbm(u, v, 16, 92, 2);
    return [214 * k, 194 * k, 146 * k];
  });

  const mud = paint(256, (u, v) => {
    const k = 0.75 + 0.45 * fbm(u, v, 8, 101, 4);
    return [98 * k, 80 * k, 58 * k];
  });

  // Variation sur toute la carte : brise la répétition des sols.
  const macro = paint(
    256,
    (u, v) => {
      const g = clamp01((fbm(u, v, 2, 111, 4) - 0.2) * 1.6) * 255;
      return [g, g, g];
    },
    false,
  );

  // Bâtiments : crépi, tuiles, planches, pierre de taille, paille, sol labouré, toile.
  const plaster = paint(256, (u, v) => {
    const n = fbm(u, v, 8, 5, 4);
    const k = 0.9 + 0.14 * n + 0.04 * (pn(u, v, 64, 6) - 0.5);
    return [232 * k, 222 * k, 200 * k];
  });
  const plasterN = normalPaint(256, 6, (u, v) => fbm(u, v, 16, 41, 3));

  const roof = paint(256, (u, v, x, y) => {
    const row = Math.floor(y / 32);
    const off = row % 2 === 0 ? 0 : 16;
    const xs = (x + off) % 256;
    const col = Math.floor(xs / 32);
    const tx = xs % 32;
    const ty = y % 32;
    const seam = ty < 3 || tx < 2 ? 0.55 : 1;
    const shade = 0.72 + 0.28 * Math.min(1, ty / 26);
    const tone = 0.86 + 0.24 * cellRand(row * 8 + col, 3);
    const k = seam * shade * tone * (0.9 + 0.14 * fbm(u, v, 16, 9, 2));
    return [178 * k, 92 * k, 60 * k];
  });

  const planks = paint(256, (u, v, x) => {
    const board = Math.floor(x / 64);
    const seam = x % 64 < 2 ? 0.55 : 1;
    const tone = 0.85 + 0.25 * cellRand(board, 7);
    const grain = 0.86 + 0.14 * Math.sin((u * 12 + 0.7 * pn(u, v, 4, 13)) * Math.PI * 2);
    const k = seam * tone * grain * (0.9 + 0.15 * fbm(u, v, 8, 14, 3));
    return [150 * k, 106 * k, 62 * k];
  });

  const stone = paint(256, (u, v, x, y) => {
    const course = Math.floor(y / 64);
    const off = course % 2 === 0 ? 0 : 64;
    const xs = (x + off) % 256;
    const id = course * 2 + Math.floor(xs / 128);
    const lx = xs % 128;
    const ly = y % 64;
    const mortar = lx < 3 || ly < 3 ? 0.6 : 1;
    const tone = 0.82 + 0.3 * cellRand(id, 5);
    const k = mortar * tone * (0.82 + 0.3 * fbm(u, v, 16, 21, 3));
    return [170 * k, 164 * k, 152 * k];
  });
  const stoneN = normalPaint(256, 5, (u, v) => fbm(u, v, 16, 23, 3));

  const soil = paint(256, (u, v, _x, y) => {
    const furrow = y % 64 < 16 ? 0.72 : 1;
    const k = furrow * (0.78 + 0.32 * fbm(u, v, 8, 31, 4));
    return [104 * k, 74 * k, 48 * k];
  });

  const straw = paint(256, (u, v) => {
    const s = 0.5 + 0.5 * Math.sin((u * 48 + 0.6 * fbm(u, v, 4, 51, 2)) * Math.PI * 2);
    const k = 0.78 + 0.25 * s + 0.12 * fbm(u, v, 16, 52, 2);
    return [214 * k, 186 * k, 102 * k];
  });

  const bark = paint(256, (u, v) => {
    const g = 0.5 + 0.5 * Math.sin((u * 14 + 0.9 * pn(u, v, 8, 61)) * Math.PI * 2);
    const k = 0.62 + 0.4 * g * (0.6 + 0.6 * fbm(u, v, 16, 62, 3));
    return [98 * k, 72 * k, 48 * k];
  });

  // Toile : tissage fin, presque blanc, teinté ensuite par la couleur du joueur.
  const cloth = paint(256, (u, v, x, y) => {
    const weave = 0.5 + 0.5 * Math.sin((x * Math.PI) / 2) * Math.sin((y * Math.PI) / 2);
    const k = 0.9 + 0.06 * weave + 0.06 * fbm(u, v, 8, 71, 2);
    return [255 * k, 255 * k, 255 * k];
  });

  const waterN = normalPaint(256, 5, (u, v) => 0.6 * fbm(u, v, 8, 101, 3) + 0.4 * pn(u, v, 32, 102));
  const foam = paint(
    256,
    (u, v) => {
      const g = fbm(u, v, 8, 111, 4) * 255;
      return [g, g, g];
    },
    false,
  );

  cache = {
    grass,
    dry,
    rock,
    sand,
    mud,
    macro,
    plaster,
    plasterN,
    roof,
    planks,
    stone,
    stoneN,
    soil,
    straw,
    bark,
    cloth,
    card: grassCard(),
    waterN,
    foam,
    blob: radialSprite(128, [
      [0, 'rgba(0,0,0,0.85)'],
      [0.5, 'rgba(0,0,0,0.42)'],
      [1, 'rgba(0,0,0,0)'],
    ]),
    dot: radialSprite(64, [
      [0, 'rgba(255,255,255,1)'],
      [0.5, 'rgba(255,255,255,0.6)'],
      [1, 'rgba(255,255,255,0)'],
    ]),
  };
  return cache;
}
