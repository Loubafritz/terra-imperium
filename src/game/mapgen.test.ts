import { describe, expect, it } from 'vitest';
import { generateMap } from './mapgen';
import { AI, PLAYER } from './types';

describe('generateMap', () => {
  it('produit exactement la même carte pour la même graine', () => {
    const a = generateMap(42, 80);
    const b = generateMap(42, 80);
    expect(a.W).toBe(80);
    expect(a.H).toBe(80);
    expect(Array.from(a.heights)).toEqual(Array.from(b.heights));
    expect(Array.from(a.water)).toEqual(Array.from(b.water));
    expect(a.resources).toEqual(b.resources);
    expect(a.decor).toEqual(b.decor);
  });

  it('change de carte avec une autre graine', () => {
    const a = generateMap(1, 80);
    const b = generateMap(2, 80);
    expect(Array.from(a.heights)).not.toEqual(Array.from(b.heights));
  });

  it('place les deux bases sur terre ferme, à l\'intérieur de la carte', () => {
    const m = generateMap(7, 110);
    for (const id of [PLAYER, AI]) {
      const s = m.starts[id];
      expect(s).toBeDefined();
      expect(s.x).toBeGreaterThan(0);
      expect(s.y).toBeGreaterThan(0);
      expect(s.x).toBeLessThan(m.W);
      expect(s.y).toBeLessThan(m.H);
      expect(m.water[Math.floor(s.y) * m.W + Math.floor(s.x)]).toBe(0);
    }
  });

  it('ne place jamais de ressource dans l\'eau', () => {
    const m = generateMap(11, 110);
    expect(m.resources.length).toBeGreaterThan(0);
    for (const r of m.resources) {
      expect(m.water[r.ty * m.W + r.tx]).toBe(0);
    }
  });
});
