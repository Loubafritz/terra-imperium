// Géométrie procédurale : bruit 3D, formes irrégulières (feuillages, rochers) et UV à l'échelle du monde.
import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

function hash3(x: number, y: number, z: number, seed: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177) ^ Math.imul(seed, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Bruit de valeur 3D lissé, dans [0, 1]. */
export function noise3(x: number, y: number, z: number, seed = 1): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const fx = x - xi;
  const fy = y - yi;
  const fz = z - zi;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const sz = fz * fz * (3 - 2 * fz);
  const c = (dx: number, dy: number, dz: number) => hash3(xi + dx, yi + dy, zi + dz, seed);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  const x0 = lerp(lerp(c(0, 0, 0), c(1, 0, 0), sx), lerp(c(0, 1, 0), c(1, 1, 0), sx), sy);
  const x1 = lerp(lerp(c(0, 0, 1), c(1, 0, 1), sx), lerp(c(0, 1, 1), c(1, 1, 1), sx), sy);
  return lerp(x0, x1, sz);
}

/** Même bruit, côté GPU : détail des feuillages et des rochers, sans texture ni coordonnées UV. */
export const NOISE_GLSL = /* glsl */ `
float tiHash(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.71, 0.113, 0.419));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float tiNoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  float a = mix(mix(tiHash(i), tiHash(i + vec3(1.0, 0.0, 0.0)), f.x), mix(tiHash(i + vec3(0.0, 1.0, 0.0)), tiHash(i + vec3(1.0, 1.0, 0.0)), f.x), f.y);
  float b = mix(mix(tiHash(i + vec3(0.0, 0.0, 1.0)), tiHash(i + vec3(1.0, 0.0, 1.0)), f.x), mix(tiHash(i + vec3(0.0, 1.0, 1.0)), tiHash(i + vec3(1.0, 1.0, 1.0)), f.x), f.y);
  return mix(a, b, f.z);
}`;

/** Déforme un maillage lissé le long de ses normales (bruit 3D), puis recalcule les normales. */
export function roughen(geo: THREE.BufferGeometry, amp: number, freq: number, seed: number): void {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const nor = geo.getAttribute('normal') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const k = (noise3(x * freq, y * freq, z * freq, seed) * 2 - 1) * amp;
    pos.setXYZ(i, x + nor.getX(i) * k, y + nor.getY(i) * k, z + nor.getZ(i) * k);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
}

/** Forme organique (feuillage, buisson, rocher) : icosaèdre irrégulier et lissé, sans coordonnées UV. */
export function clump(
  radius: number,
  detail: number,
  cx: number,
  cy: number,
  cz: number,
  amp: number,
  freq: number,
  seed: number,
  sy = 1,
): THREE.BufferGeometry {
  const base = new THREE.IcosahedronGeometry(radius, detail);
  base.deleteAttribute('uv');
  const g = mergeVertices(base);
  roughen(g, amp, freq, seed);
  g.scale(1, sy, 1);
  g.translate(cx, cy, cz);
  return g;
}

/** Couleur de sommet : plus sombre près du sol (occlusion ambiante approximative). */
export function bakeBottomAO(geo: THREE.BufferGeometry, low: number, high: number, yMin: number, yMax: number): void {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const t = Math.min(1, Math.max(0, (pos.getY(i) - yMin) / (yMax - yMin)));
    const k = low + (high - low) * t;
    col[i * 3] = k;
    col[i * 3 + 1] = k;
    col[i * 3 + 2] = k;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
}

/** UV projetés sur les faces d'un pavé : la texture garde la même échelle sur chaque face. */
export function boxUV(geo: THREE.BufferGeometry, tile: number): void {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const nor = geo.getAttribute('normal') as THREE.BufferAttribute;
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const ax = Math.abs(nor.getX(i));
    const ay = Math.abs(nor.getY(i));
    const az = Math.abs(nor.getZ(i));
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    if (ax >= ay && ax >= az) uv.setXY(i, z / tile, y / tile);
    else if (ay >= az) uv.setXY(i, x / tile, z / tile);
    else uv.setXY(i, x / tile, y / tile);
  }
  uv.needsUpdate = true;
}

/** UV d'un cylindre ou d'un cône : la texture se répète à l'échelle réelle, sans étirement. */
export function cylinderUV(geo: THREE.BufferGeometry, radius: number, height: number, tile: number): void {
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  const su = (2 * Math.PI * radius) / tile;
  const sv = height / tile;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
  uv.needsUpdate = true;
}

/** Ajoute un détail de bruit 3D à la couleur d'un matériau (feuillages, rochers). */
export function withDetailNoise(mat: THREE.MeshStandardMaterial, freq: number, amp: number, tag: string): THREE.MeshStandardMaterial {
  const f = freq.toFixed(3);
  const lo = (1 - amp).toFixed(3);
  const hi = (1 + amp).toFixed(3);
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLocal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLocal = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vLocal;\n${NOISE_GLSL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\ndiffuseColor.rgb *= mix(${lo}, ${hi}, tiNoise(vLocal * ${f}));`);
  };
  mat.customProgramCacheKey = () => `detail-${tag}-${f}-${lo}`;
  return mat;
}
