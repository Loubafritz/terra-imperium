// Commandes de jeu partagées par le joueur et l'IA : construction, production, recherche et ordres.
import { AGE2_COST, AGE2_TIME, BUILDINGS, UNITS } from './data';
import { findApproach, findPath } from './pathfinding';
import type { World } from './world';
import type { BuildingKind, Entity, Order, Pt, UnitKind } from './types';

export type PlaceResult = { ok: true; entity: Entity } | { ok: false; msg: string };

/** Pose un chantier (fondation) et débite son coût. */
export function placeBuilding(w: World, owner: number, kind: BuildingKind, tx: number, ty: number): PlaceResult {
  const def = BUILDINGS[kind];
  if (def.age > w.players[owner].age) return { ok: false, msg: "Nécessite l'Âge féodale" };
  if (!w.canPlaceBuilding(kind, tx, ty)) return { ok: false, msg: 'Emplacement invalide' };
  if (!isReachableFromBase(w, owner, kind, tx, ty)) {
    return { ok: false, msg: 'Emplacement inaccessible depuis le Centre-ville' };
  }
  if (!keepsBaseOpen(w, owner, kind, tx, ty)) {
    return { ok: false, msg: 'Cette construction fermerait le passage vers le Centre-ville' };
  }
  if (!w.canAfford(owner, def.cost)) return { ok: false, msg: 'Ressources insuffisantes' };
  w.pay(owner, def.cost);
  const entity = w.spawnStatic(kind, owner, tx, ty, false);
  return { ok: true, entity };
}

/**
 * Vrai si les villageois peuvent atteindre l'emplacement depuis le Centre-ville.
 * Un chantier enfermé ne serait jamais terminé : on le refuse dès la pose.
 */
export function isReachableFromBase(w: World, owner: number, kind: BuildingKind, tx: number, ty: number): boolean {
  const tc = findTownCenter(w, owner);
  if (!tc) return true;
  const def = BUILDINGS[kind];
  const approach = findApproach(w, tx, ty, def.w, def.h, tc.x, tc.y);
  if (!approach) return false;
  return findPath(w, tc.x, tc.y, approach.x, approach.y) !== null;
}

/**
 * Nombre de tuiles praticables reliées au Centre-ville. Si `block` est donné, l'empreinte de ce
 * bâtiment est comptée comme occupée (pour évaluer une pose avant de la faire).
 */
function openAreaFromBase(w: World, owner: number, block?: { kind: BuildingKind; tx: number; ty: number }): number {
  const tc = findTownCenter(w, owner);
  if (!tc) return 0;
  const bw = block ? BUILDINGS[block.kind].w : 0;
  const bh = block ? BUILDINGS[block.kind].h : 0;
  const W = w.W;
  const H = w.H;
  const open = (i: number, j: number): boolean =>
    w.isWalkable(i, j) && !(block && i >= block.tx && i < block.tx + bw && j >= block.ty && j < block.ty + bh);
  let start = -1;
  const sx = Math.floor(tc.x);
  const sy = Math.floor(tc.y);
  for (let r = 0; r <= 3 && start < 0; r++) {
    for (let j = sy - r; j <= sy + r && start < 0; j++) {
      for (let i = sx - r; i <= sx + r && start < 0; i++) {
        if (i >= 0 && j >= 0 && i < W && j < H && open(i, j)) start = j * W + i;
      }
    }
  }
  if (start < 0) return 0;
  const seen = new Uint8Array(W * H);
  const queue: number[] = [start];
  seen[start] = 1;
  for (let h = 0; h < queue.length; h++) {
    const cur = queue[h];
    const cx = cur % W;
    const cy = (cur - cx) / W;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const ni = ny * W + nx;
        if (seen[ni] || !open(nx, ny)) continue;
        if (dx !== 0 && dy !== 0 && (!open(cx + dx, cy) || !open(cx, cy + dy))) continue;
        seen[ni] = 1;
        queue.push(ni);
      }
    }
  }
  return queue.length;
}

/**
 * Vrai si la pose ne coupe pas le Centre-ville du reste de la carte : une bâtisse qui fermerait
 * la sortie enfermerait la base (armée et villageois ne pourraient plus en sortir).
 */
export function keepsBaseOpen(w: World, owner: number, kind: BuildingKind, tx: number, ty: number): boolean {
  const before = openAreaFromBase(w, owner);
  if (before === 0) return true;
  return openAreaFromBase(w, owner, { kind, tx, ty }) >= before * 0.8;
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
