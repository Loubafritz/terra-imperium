import { describe, expect, it } from 'vitest';
import { findPath, type Grid } from './pathfinding';

/** Construit une grille à partir de lignes de texte : '#' = obstacle, '.' = libre. */
function gridFrom(rows: string[]): Grid {
  const H = rows.length;
  const W = rows[0].length;
  return {
    W,
    H,
    isWalkable: (tx, ty) => tx >= 0 && ty >= 0 && tx < W && ty < H && rows[ty][tx] !== '#',
  };
}

describe('findPath', () => {
  it('trouve un chemin direct sur une grille libre', () => {
    const grid = gridFrom(['..........', '..........', '..........']);
    const path = findPath(grid, 0.5, 1.5, 8.5, 1.5);
    expect(path).not.toBeNull();
    const last = path![path!.length - 1];
    expect(Math.hypot(last.x - 8.5, last.y - 1.5)).toBeLessThan(0.75);
  });

  it('contourne un mur sans traverser d\'obstacle', () => {
    const grid = gridFrom(['....#.....', '....#.....', '....#.....', '.........', '....#.....']);
    const path = findPath(grid, 1.5, 0.5, 8.5, 0.5);
    expect(path).not.toBeNull();
    for (const p of path!) {
      expect(grid.isWalkable(Math.floor(p.x), Math.floor(p.y))).toBe(true);
    }
  });

  it('renvoie null quand la destination est isolée', () => {
    const grid = gridFrom(['..#..', '..#..', '###..', '.....']);
    const path = findPath(grid, 0.5, 0.5, 4.5, 0.5);
    expect(path).toBeNull();
  });
});
