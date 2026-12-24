// Adversaire ordinateur : équilibre l'économie, construit sa base, forme une armée et attaque par vagues.
import { cmdAttackMove, cmdBuild, cmdMove, isReachableFromBase, placeBuilding, queueUnit, researchAge, setRally } from './commands';
import { BUILDINGS, DIFFICULTY, RESOURCES, UNITS } from './data';
import { findApproach, findPath } from './pathfinding';
import { AI, type BuildingKind, type Entity, type ResType } from './types';
import type { World } from './world';

const SHARE: Record<ResType, number> = { food: 0.42, wood: 0.38, gold: 0.2, stone: 0 };

/** Villageois le plus proche d'un point ; un villageois inoccupé est préféré. */
function pickBuilder(list: Entity[], x: number, y: number): Entity | null {
  let best: Entity | null = null;
  let bestD = Infinity;
  for (const v of list) {
    const dd = Math.hypot(v.x - x, v.y - y) + (v.order.k === 'idle' ? 0 : 6);
    if (dd < bestD) {
      bestD = dd;
      best = v;
    }
  }
  return best;
}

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

  /** Vrai si un chemin mène de ce point à l'emplacement du bâtiment. */
  private accessible(from: Entity, b: Entity): boolean {
    const ap = findApproach(this.w, b.tx, b.ty, b.fw, b.fh, from.x, from.y);
    return ap !== null && findPath(this.w, from.x, from.y, ap.x, ap.y) !== null;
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
    let tries = 0;
    for (const r of [5, 7, 9, 11, 13, 16]) {
      for (let k = 0; k < 24; k++) {
        const a = this.w.rng.range(0, Math.PI * 2);
        const tx = Math.round(tc.x + Math.cos(a) * r - def.w / 2);
        const ty = Math.round(tc.y + Math.sin(a) * r - def.h / 2);
        if (!this.w.canPlaceBuilding(kind, tx, ty)) continue;
        // Un contrôle d'accès coûte un calcul de chemin : on en limite le nombre à chaque tour.
        if (++tries > 12) return null;
        if (isReachableFromBase(this.w, this.owner, kind, tx, ty)) return { tx, ty };
      }
    }
    return null;
  }

  /**
   * Chantiers : un chantier devenu inaccessible (enclos par d'autres bâtiments) est annulé et remboursé ;
   * un chantier accessible sans bâtisseur reçoit le villageois libre le plus proche.
   */
  private staffSites(buildings: Entity[], villagers: Entity[]): void {
    const w = this.w;
    for (const site of buildings) {
      if (site.built || site.dead) continue;
      const kind = site.kind as BuildingKind;
      if (!isReachableFromBase(w, this.owner, kind, site.tx, site.ty)) {
        w.refund(this.owner, BUILDINGS[kind].cost);
        w.kill(site);
        continue;
      }
      if (villagers.some((v) => v.order.k === 'build' && v.order.id === site.id)) continue;
      const builder = pickBuilder(villagers.filter((v) => v.order.k !== 'build'), site.x, site.y);
      if (builder) cmdBuild([builder], site);
    }
  }

  private construct(buildings: Entity[], villagers: Entity[], soldiers: Entity[], tc: Entity): void {
    const w = this.w;
    const me = this.owner;
    const p = w.players[me];
    this.staffSites(buildings, villagers);
    if (buildings.filter((b) => !b.built && !b.dead).length >= 2) return;

    const count = (k: BuildingKind) => buildings.filter((b) => b.kind === k).length;
    const popFree = w.popCap(me) - (w.popUsed(me) + w.queuedUnits(me));
    const wood = p.res.wood;
    const stone = p.res.stone;
    const vN = villagers.length;

    // Constructions voulues, par priorité. Si l'une n'a pas d'emplacement, on tente la suivante.
    const wanted: BuildingKind[] = [];
    const want = (k: BuildingKind, ok: boolean) => {
      if (ok && !wanted.includes(k)) wanted.push(k);
    };
    want('house', popFree <= 5 && wood >= 50 && count('house') < 25);
    want('farm', count('farm') < 2 + Math.floor(vN / 7) && wood >= 60);
    want('barracks', count('barracks') === 0 && wood >= 150 && vN >= 6);
    want('storage', count('storage') === 0 && wood >= 100 && vN >= 10);
    want('archery', p.age === 2 && count('archery') === 0 && wood >= 175);
    want('stable', p.age === 2 && count('stable') === 0 && wood >= 175);
    want('tower', count('tower') < 2 && wood >= 100 && stone >= 100 && soldiers.length >= 6);
    want('house', popFree <= 12 && wood >= 90 && count('house') < 25);

    for (const kind of wanted) {
      const spot = this.findSpot(kind, tc);
      if (!spot) continue;
      const res = placeBuilding(w, me, kind, spot.tx, spot.ty);
      if (!res.ok) continue;
      // Le villageois le plus proche (de préférence inoccupé) se charge du chantier.
      const builder = pickBuilder(villagers.filter((v) => v.order.k !== 'build'), res.entity.x, res.entity.y);
      if (builder) cmdBuild([builder], res.entity);
      return;
    }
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
      const group = soldiers.filter((s) => s.order.k === 'idle' || s.order.k === 'attackmove');
      if (group.length) cmdAttackMove(w, group, threat.x, threat.y);
      return;
    }

    const threshold = d.attackBase + this.wave * 2;
    if (!this.attacking) {
      // Rassemblement à domicile en attendant la vague.
      const away = soldiers.filter((s) => s.order.k === 'idle' && Math.hypot(s.x - front.x, s.y - front.y) > 6);
      if (away.length) cmdMove(w, away, front.x, front.y);
      if (soldiers.length >= threshold) {
        this.attacking = true;
        this.wave++;
      } else {
        return;
      }
    }

    // Cible : bâtiment ennemi le plus proche de notre base, à condition qu'on puisse y accéder.
    const enemies: { e: Entity; d: number }[] = [];
    for (const e of w.entities.values()) {
      if (e.dead || e.owner === this.owner || e.owner < 0 || !(e.kind in BUILDINGS)) continue;
      enemies.push({ e, d: w.rectDist(e, tc.x, tc.y) });
    }
    enemies.sort((a, b) => a.d - b.d);
    let target: Entity | null = null;
    for (const { e } of enemies.slice(0, 12)) {
      if (this.accessible(tc, e)) {
        target = e;
        break;
      }
    }
    if (!target || soldiers.length < Math.max(3, threshold / 2)) {
      this.attacking = false;
      return;
    }
    // Tous les inactifs ensemble : chacun reçoit son propre point autour de la cible.
    const idle = soldiers.filter((s) => s.order.k === 'idle');
    if (idle.length) cmdAttackMove(w, idle, target.x, target.y);
  }
}
