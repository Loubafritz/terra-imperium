// Adversaire ordinateur : équilibre l'économie, construit sa base, forme une armée et attaque par vagues.
import { cmdAttackMove, cmdBuild, placeBuilding, queueUnit, researchAge, setRally } from './commands';
import { BUILDINGS, DIFFICULTY, RESOURCES, UNITS } from './data';
import { AI, PLAYER, type BuildingKind, type Entity, type ResType } from './types';
import type { World } from './world';

const SHARE: Record<ResType, number> = { food: 0.42, wood: 0.38, gold: 0.2, stone: 0 };

export class AIController {
  private timer = 0;
  private attacking = false;
  private wave = 0;
  private readonly w: World;
  private readonly owner: number;

  constructor(world: World, owner: number = AI) {
    this.w = world;
    this.owner = owner;
  }

  update(dt: number): void {
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = DIFFICULTY[this.w.difficulty].thinkEvery;
    this.think();
  }

  private think(): void {
    const w = this.w;
    const me = this.owner;
    const p = w.players[me];
    const d = DIFFICULTY[w.difficulty];

    const mine: Entity[] = [];
    for (const e of w.entities.values()) if (e.owner === me && !e.dead) mine.push(e);
    const villagers = mine.filter((e) => e.kind === 'villager');
    const soldiers = mine.filter((e) => e.kind in UNITS && UNITS[e.kind as keyof typeof UNITS].military);
    const buildings = mine.filter((e) => e.kind in BUILDINGS);
    const tc = buildings.find((b) => b.kind === 'tc' && b.built);
    if (!tc) return;

    this.assignVillagers(villagers, tc);

    if (villagers.length < d.villagers && tc.queue.length < 2) {
      queueUnit(w, me, tc.id, 'villager');
    }

    this.construct(buildings, villagers, soldiers, tc);

    // L'économie passe avant l'armée : pas de troupes avant une douzaine de villageois.
    if (villagers.length >= 12) {
      for (const b of buildings) {
        if (!b.built || b.queue.length >= 2) continue;
        if (b.kind === 'barracks') queueUnit(w, me, b.id, 'soldier');
        else if (b.kind === 'archery') queueUnit(w, me, b.id, 'archer');
        else if (b.kind === 'stable') queueUnit(w, me, b.id, 'cavalry');
      }
    }
    const front = this.frontPoint(tc);
    for (const b of buildings) {
      if (b.built && (b.kind === 'barracks' || b.kind === 'archery' || b.kind === 'stable')) setRally(b, front.x, front.y);
    }

    if (p.age === 1 && villagers.length >= 12 && p.res.food >= 500 && p.res.gold >= 200) {
      researchAge(w, me);
    }

    this.army(soldiers, tc, front);
  }

  /** Point devant le Centre-ville, vers le centre de la carte. */
  private frontPoint(tc: Entity): { x: number; y: number } {
    const dx = this.w.W / 2 - tc.x;
    const dy = this.w.H / 2 - tc.y;
    const len = Math.hypot(dx, dy) || 1;
    return { x: tc.x + (dx / len) * 7, y: tc.y + (dy / len) * 7 };
  }

  // ---------------------------------------------------------------- économie

  private targetType(id: number): ResType | null {
    const t = this.w.get(id);
    if (!t) return null;
    if (t.kind === 'farm') return 'food';
    if (t.kind in RESOURCES) return RESOURCES[t.kind as keyof typeof RESOURCES].res;
    return null;
  }

  private nearestSource(type: ResType, tc: Entity): Entity | null {
    let best: Entity | null = null;
    let bestD = Infinity;
    for (const e of this.w.entities.values()) {
      if (e.dead) continue;
      if (e.kind === 'farm') {
        if (type !== 'food' || e.owner !== this.owner || !e.built) continue;
      } else if (!(e.kind in RESOURCES) || RESOURCES[e.kind as keyof typeof RESOURCES].res !== type || e.amount <= 0) {
        continue;
      }
      const dd = this.w.rectDist(e, tc.x, tc.y);
      if (dd < bestD && dd < 26) {
        bestD = dd;
        best = e;
      }
    }
    return best;
  }

  private assignVillagers(villagers: Entity[], tc: Entity): void {
    const counts: Record<ResType, number> = { food: 0, wood: 0, gold: 0, stone: 0 };
    for (const v of villagers) {
      if (v.order.k === 'gather') {
        const t = this.targetType(v.order.id);
        if (t) counts[t]++;
      }
    }
    const total = villagers.length || 1;
    for (const v of villagers) {
      if (v.order.k !== 'idle') continue;
      // Type de ressource le plus en retard par rapport à la répartition souhaitée.
      const types = (Object.keys(SHARE) as ResType[]).filter((t) => SHARE[t] > 0);
      types.sort((a, b) => counts[a] / total - SHARE[a] - (counts[b] / total - SHARE[b]));
      for (const t of types) {
        const src = this.nearestSource(t, tc);
        if (src) {
          v.order = { k: 'gather', id: src.id };
          v.phase = 0;
          counts[t]++;
          break;
        }
      }
    }
  }

  // ---------------------------------------------------------------- construction

  private findSpot(kind: BuildingKind, tc: Entity): { tx: number; ty: number } | null {
    const def = BUILDINGS[kind];
    for (const r of [5, 7, 9, 11, 13]) {
      for (let k = 0; k < 24; k++) {
        const a = this.w.rng.range(0, Math.PI * 2);
        const tx = Math.round(tc.x + Math.cos(a) * r - def.w / 2);
        const ty = Math.round(tc.y + Math.sin(a) * r - def.h / 2);
        if (this.w.canPlaceBuilding(kind, tx, ty)) return { tx, ty };
      }
    }
    return null;
  }

  private construct(buildings: Entity[], villagers: Entity[], soldiers: Entity[], tc: Entity): void {
    const w = this.w;
    const me = this.owner;
    const p = w.players[me];
    if (buildings.filter((b) => !b.built).length >= 2) return;

    const count = (k: BuildingKind) => buildings.filter((b) => b.kind === k).length;
    const popFree = w.popCap(me) - (w.popUsed(me) + w.queuedUnits(me));
    const wood = p.res.wood;
    const stone = p.res.stone;
    const vN = villagers.length;

    let choice: BuildingKind | null = null;
    if (popFree <= 5 && wood >= 50 && count('house') < 25) choice = 'house';
    else if (count('farm') < 2 + Math.floor(vN / 7) && wood >= 60) choice = 'farm';
    else if (count('barracks') === 0 && wood >= 150 && vN >= 6) choice = 'barracks';
    else if (count('storage') === 0 && wood >= 100 && vN >= 10) choice = 'storage';
    else if (p.age === 2 && count('archery') === 0 && wood >= 175) choice = 'archery';
    else if (p.age === 2 && count('stable') === 0 && wood >= 175) choice = 'stable';
    else if (count('tower') < 2 && wood >= 100 && stone >= 100 && soldiers.length >= 6) choice = 'tower';
    else if (popFree <= 12 && wood >= 90 && count('house') < 25) choice = 'house';
    if (!choice) return;

    const spot = this.findSpot(choice, tc);
    if (!spot) return;
    const res = placeBuilding(w, me, choice, spot.tx, spot.ty);
    if (!res.ok) return;

    // Le villageois le plus proche (de préférence inoccupé) se charge du chantier.
    let builder: Entity | null = null;
    let bestD = Infinity;
    for (const v of villagers) {
      if (v.order.k === 'build') continue;
      const dd = Math.hypot(v.x - res.entity.x, v.y - res.entity.y) + (v.order.k === 'idle' ? 0 : 6);
      if (dd < bestD) {
        bestD = dd;
        builder = v;
      }
    }
    if (builder) cmdBuild([builder], res.entity);
  }

  // ---------------------------------------------------------------- armée

  private army(soldiers: Entity[], tc: Entity, front: { x: number; y: number }): void {
    const w = this.w;
    const d = DIFFICULTY[w.difficulty];

    // Défense : une unité ennemie approche de la base.
    let threat: Entity | null = null;
    let threatD = Infinity;
    for (const e of w.near(tc.x, tc.y, 18)) {
      if (e.dead || e.fw !== 0 || e.owner === this.owner || e.owner < 0) continue;
      const dd = Math.hypot(e.x - tc.x, e.y - tc.y);
      if (dd < threatD) {
        threatD = dd;
        threat = e;
      }
    }
    if (threat) {
      for (const s of soldiers) {
        if (s.order.k === 'idle' || s.order.k === 'attackmove') cmdAttackMove(w, [s], threat.x, threat.y);
      }
      return;
    }

    const threshold = d.attackBase + this.wave * 2;
    if (!this.attacking) {
      // Rassemblement à domicile en attendant la vague.
      for (const s of soldiers) {
        if (s.order.k === 'idle' && Math.hypot(s.x - front.x, s.y - front.y) > 6) {
          cmdAttackMove(w, [s], front.x, front.y);
        }
      }
      if (soldiers.length >= threshold) {
        this.attacking = true;
        this.wave++;
      } else {
        return;
      }
    }

    // Cible : bâtiment ennemi le plus proche de notre base.
    let target: Entity | null = null;
    let bestD = Infinity;
    for (const e of w.entities.values()) {
      if (e.dead || e.owner !== PLAYER || !(e.kind in BUILDINGS)) continue;
      const dd = w.rectDist(e, tc.x, tc.y);
      if (dd < bestD) {
        bestD = dd;
        target = e;
      }
    }
    if (!target || soldiers.length < Math.max(3, threshold / 2)) {
      this.attacking = false;
      return;
    }
    for (const s of soldiers) {
      if (s.order.k === 'idle') cmdAttackMove(w, [s], target.x, target.y);
    }
  }
}
