import { describe, expect, it } from 'vitest';
import { AIController } from './ai';
import { generateMap } from './mapgen';
import { SIM_DT, step } from './sim';
import { World } from './world';
import { AI, PLAYER, type Difficulty } from './types';

/** Fait jouer l'IA contre l'IA jusqu'à la fin de la partie ou la limite de temps simulé. */
function playOut(seed: number, size: number, difficulty: Difficulty, maxMinutes: number): World {
  const w = new World(generateMap(seed, size), difficulty);
  const ais = [new AIController(w, PLAYER), new AIController(w, AI)];
  const steps = Math.round((maxMinutes * 60) / SIM_DT);
  for (let i = 0; i < steps && w.winner === null; i++) {
    step(w, SIM_DT);
    for (const ai of ais) ai.update(SIM_DT);
    w.events = [];
  }
  return w;
}

describe("intelligence artificielle de l'ordinateur", () => {
  // Régressions : une base enfermée par ses propres bâtiments, des chantiers jamais terminés
  // et une cible inaccessible faisaient stagner ces parties indéfiniment.
  it('termine une partie sur une carte moyenne (graine 11)', () => {
    const w = playOut(11, 80, 'normal', 45);
    expect(w.winner).not.toBeNull();
    expect(w.time / 60).toBeLessThan(45);
  }, 60000);

  it('termine une partie sur une grande carte (graine 3, carte 110)', () => {
    const w = playOut(3, 110, 'normal', 45);
    expect(w.winner).not.toBeNull();
    expect(w.time / 60).toBeLessThan(45);
  }, 60000);
});
