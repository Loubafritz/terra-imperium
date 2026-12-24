// Commandes de jeu partagées par le joueur et l'IA : construction, production, recherche et ordres.
import { AGE2_COST, AGE2_TIME, BUILDINGS, UNITS } from './data';
import type { World } from './world';
import type { BuildingKind, Entity, Order, Pt, UnitKind } from './types';

export type PlaceResult = { ok: true; entity: Entity } | { ok: false; msg: string };

/** Pose un chantier (fondation) et débite son coût. */
export function placeBuilding(w: World, owner: number, kind: BuildingKind, tx: number, ty: number): PlaceResult {
  const def = BUILDINGS[kind];
  if (def.age > w.players[owner].age) return { ok: false, msg: "Nécessite l'Âge féodale" };
  if (!w.canPlaceBuilding(kind, tx, ty)) return { ok: false, msg: 'Emplacement invalide' };
  if (!w.canAfford(owner, def.cost)) return { ok: false, msg: 'Ressources insuffisantes' };
  w.pay(owner, def.cost);
  const entity = w.spawnStatic(kind, owner, tx, ty, false);
  return { ok: true, entity };
}

/** Ajoute une unité à la file d'un bâtiment de production. Renvoie une erreur ou null. */
export function queueUnit(w: World, owner: number, buildingId: number, kind: UnitKind): string | null {
  const b = w.get(buildingId);
  if (!b || b.dead || b.owner !== owner || !b.built) return 'Bâtiment indisponible';
  const def = UNITS[kind];
  if (def.trainAt !== b.kind) return 'Ce bâtiment ne forme pas cette unité';
  if (def.age > w.players[owner].age) return "Nécessite l'Âge féodale";
  if (w.popUsed(owner) + w.queuedUnits(owner) + def.pop > w.popCap(owner)) {
    return 'Population maximale atteinte : construisez des maisons';
  }
  if (!w.canAfford(owner, def.cost)) return 'Ressources insuffisantes';
  w.pay(owner, def.cost);
  b.queue.push({ kind, t: 0, total: def.time });
  return null;
}

/** Annule un élément de file et rembourse. */
export function cancelQueueItem(w: World, owner: number, buildingId: number, index: number): void {
  const b = w.get(buildingId);
  if (!b || b.owner !== owner) return;
  const item = b.queue[index];
  if (!item) return;
  w.refund(owner, item.kind === 'age' ? AGE2_COST : UNITS[item.kind].cost);
  b.queue.splice(index, 1);
}

/** Lance la recherche de l'Âge féodale au Centre-ville. */
export function researchAge(w: World, owner: number): string | null {
  const p = w.players[owner];
  if (p.age >= 2) return 'Déjà à l\'Âge féodale';
  const tc = findTownCenter(w, owner);
  if (!tc) return 'Centre-ville requis';
  if (tc.queue.some((q) => q.kind === 'age')) return 'Recherche déjà en cours';
  if (!w.canAfford(owner, AGE2_COST)) return 'Ressources insuffisantes';
  w.pay(owner, AGE2_COST);
  tc.queue.push({ kind: 'age', t: 0, total: AGE2_TIME });
  return null;
}

export function findTownCenter(w: World, owner: number): Entity | null {
  for (const e of w.entities.values()) {
    if (e.owner === owner && e.kind === 'tc' && !e.dead) return e;
  }
  return null;
}

// ------------------------------------------------------------------ ordres

function setOrder(e: Entity, order: Order): void {
  e.order = order;
  e.phase = 0;
  e.target = -1;
  e.chase = null;
  e.goal = null;
  e.path = [];
  e.pi = 0;
  e.pathDirty = false;
  e.fails = 0;
  e.retry = 0;
}

/** Points de rassemblement répartis autour de (x, y), sur des tuiles praticables. */
export function formationTargets(w: World, count: number, x: number, y: number): Pt[] {
  const R = Math.ceil(Math.sqrt(count)) + 3;
  const cx = Math.floor(x);
  const cy = Math.floor(y);
  const cands: { x: number; y: number; d: number }[] = [];
  for (let j = cy - R; j <= cy + R; j++) {
    for (let i = cx - R; i <= cx + R; i++) {
      if (!w.isWalkable(i, j)) continue;
      cands.push({ x: i + 0.5, y: j + 0.5, d: Math.hypot(i + 0.5 - x, j + 0.5 - y) });
    }
  }
  cands.sort((a, b) => a.d - b.d);
  const out: Pt[] = [];
  for (let k = 0; k < count; k++) {
    const c = cands[k % Math.max(1, cands.length)];
    out.push(c ? { x: c.x, y: c.y } : { x: x, y: y });
  }
  return out;
}

export function cmdMove(w: World, units: Entity[], x: number, y: number): void {
  const spots = formationTargets(w, units.length, x, y);
  units.forEach((e, i) => {
    setOrder(e, { k: 'move', x: spots[i].x, y: spots[i].y });
    e.goal = spots[i];
    e.pathDirty = true;
  });
}

export function cmdAttackMove(w: World, units: Entity[], x: number, y: number): void {
  const spots = formationTargets(w, units.length, x, y);
  units.forEach((e, i) => {
    if (!(e.kind in UNITS) || !UNITS[e.kind as UnitKind].military) return;
    setOrder(e, { k: 'attackmove', x: spots[i].x, y: spots[i].y });
    e.goal = spots[i];
    e.pathDirty = true;
  });
}

export function cmdAttack(units: Entity[], target: Entity): void {
  for (const e of units) {
    if (!(e.kind in UNITS) || !UNITS[e.kind as UnitKind].military) continue;
    setOrder(e, { k: 'attack', id: target.id });
  }
}

export function cmdGather(units: Entity[], target: Entity): void {
  for (const e of units) {
    if (e.kind !== 'villager') continue;
    setOrder(e, { k: 'gather', id: target.id });
  }
}

export function cmdBuild(units: Entity[], building: Entity): void {
  for (const e of units) {
    if (e.kind !== 'villager') continue;
    setOrder(e, { k: 'build', id: building.id });
  }
}

export function cmdStop(units: Entity[]): void {
  for (const e of units) setOrder(e, { k: 'idle' });
}

/** Définit le point de ralliement des unités formées par un bâtiment de production. */
export function setRally(b: Entity, x: number, y: number): void {
  if (b.kind in BUILDINGS) b.rally = { x, y };
}

/** Bâtiment de production (une unité de la file peut y être formée). */
export function canTrain(b: Entity): boolean {
  return b.built && !b.dead && BUILDINGS[b.kind as BuildingKind].train.length > 0;
}
