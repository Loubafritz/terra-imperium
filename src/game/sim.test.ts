import { describe, expect, it } from 'vitest';
import { cmdGather } from './commands';
import { START_RES } from './data';
import { generateMap } from './mapgen';
import { SIM_DT, step } from './sim';
import { World } from './world';
import { GAIA, PLAYER, type Entity } from './types';

describe('simulation', () => {
  it('démarre avec un centre-ville et trois villageois par joueur', () => {
    const w = new World(generateMap(3, 80), 'normal');
    for (const id of [PLAYER, 1]) {
      const all = Array.from(w.entities.values()).filter((e) => e.owner === id);
      expect(all.filter((e) => e.kind === 'tc' && e.built)).toHaveLength(1);
      expect(all.filter((e) => e.kind === 'villager')).toHaveLength(3);
    }
  });

  it('permet aux villageois de récolter du bois et de le rapporter', () => {
    const w = new World(generateMap(3, 80), 'normal');
    const villagers = Array.from(w.entities.values()).filter((e) => e.owner === PLAYER && e.kind === 'villager');
    const base = villagers[0];
    let tree: Entity | null = null;
    let bestD = Infinity;
    for (const e of w.entities.values()) {
      if (e.owner !== GAIA || e.kind !== 'tree' || e.dead) continue;
      const d = Math.hypot(e.x - base.x, e.y - base.y);
      if (d < bestD) {
        bestD = d;
        tree = e;
      }
    }
    expect(tree).not.toBeNull();
    cmdGather(villagers, tree!);

    const steps = Math.round(120 / SIM_DT);
    for (let i = 0; i < steps; i++) step(w, SIM_DT);

    expect(w.players[PLAYER].res.wood).toBeGreaterThan(START_RES.wood);
  });
});
