// Simulation du jeu : pas fixe de 1/20 s. Toute la logique de règles passe par ici.
import { BUILDINGS, CARRY_CAP, FARM_RATE, RESOURCES, UNITS } from './data';
import { findApproach, findPath } from './pathfinding';
import { GAIA, PLAYER, type BuildingKind, type Entity, type ResType, type UnitKind } from './types';
import type { World } from './world';

export const SIM_DT = 1 / 20;

type UnitDefT = (typeof UNITS)[UnitKind];

function unitDef(e: Entity): UnitDefT {
  return UNITS[e.kind as UnitKind];
}

function bldDef(e: Entity) {
  return BUILDINGS[e.kind as BuildingKind];
}

function isUnit(e: Entity): boolean {
  return e.kind in UNITS;
}

function isBuildingEntity(e: Entity): boolean {
  return e.kind in BUILDINGS;
}

/** Fait avancer le monde d'un pas de simulation (dt en secondes). */
export function step(w: World, dt: number = SIM_DT): void {
  w.time += dt;
  w.pathBudget = 48;
  w.builders.clear();
  w.buildHash();

  for (const e of Array.from(w.entities.values())) {
    if (!e.dead && isUnit(e)) updateUnit(w, e, dt);
  }
  moveUnits(w, dt);
  updateBuildings(w, dt);
  updateTurrets(w, dt);
  cleanup(w, dt);

  w.fogT -= dt;
  if (w.fogT <= 0) {
    w.fogT = 0.25;
    w.updateFog();
  }
  w.checkT -= dt;
  if (w.checkT <= 0) {
    w.checkT = 0.5;
    checkVictory(w);
  }
  w.alertT = Math.max(0, w.alertT - dt);
}

// ------------------------------------------------------------------ utilitaires

function setGoal(e: Entity, x: number, y: number): void {
  e.goal = { x, y };
  e.path = [];
  e.pi = 0;
  e.pathDirty = true;
}

function stopMove(e: Entity): void {
  e.goal = null;
  e.path = [];
  e.pi = 0;
  e.pathDirty = false;
  e.moving = false;
}

function faceTo(e: Entity, x: number, y: number): void {
  e.facing = Math.atan2(x - e.x, y - e.y);
}

function lerpAngle(a: number, b: number, t: number): number {
  const TAU = Math.PI * 2;
  const d = (((b - a + Math.PI) % TAU) + TAU) % TAU - Math.PI;
  return a + d * t;
}

function isEnemyOf(e: Entity, t: Entity): boolean {
  return !t.dead && t.owner !== e.owner && t.owner !== GAIA;
}

/** Ennemi le plus proche (unités préférées aux bâtiments) dans le rayon donné. */
function findEnemy(w: World, e: Entity, radius: number): Entity | null {
  let best: Entity | null = null;
  let bestScore = Infinity;
  for (const t of w.near(e.x, e.y, radius + 2)) {
    if (!isEnemyOf(e, t)) continue;
    const d = w.rectDist(t, e.x, e.y);
    if (d > radius) continue;
    const score = d + (t.fw === 0 ? 0 : 1000);
    if (score < bestScore) {
      bestScore = score;
      best = t;
    }
  }
  return best;
}

/** Demande un chemin vers (tx, ty) autour d'une empreinte. Renvoie false si impossible pour l'instant. */
function ensureGoalAround(w: World, e: Entity, tx: number, ty: number, fw: number, fh: number): boolean {
  if (e.goal || e.pathDirty) return true;
  if (e.retry > 0) return false;
  const ap = findApproach(w, tx, ty, fw, fh, e.x, e.y);
  if (!ap) {
    e.fails++;
    e.retry = 1.5;
    return false;
  }
  setGoal(e, ap.x, ap.y);
  return true;
}

export function damage(w: World, t: Entity, amount: number, src: Entity | null): void {
  if (t.dead) return;
  t.hp -= amount;
  t.hitT = 0.18;
  if (t.owner === PLAYER && isBuildingEntity(t) && w.alertT <= 0) {
    w.alertT = 12;
    w.emit({ type: 'msg', text: `${bldDef(t).name} attaqué !`, tone: 'bad' });
  }
  if (t.hp <= 0) {
    w.kill(t);
    return;
  }
  if (src && isUnit(t) && unitDef(t).military) {
    if (t.order.k === 'idle') {
      t.order = { k: 'attack', id: src.id };
    } else if (t.order.k === 'attackmove' && t.target < 0) {
      t.target = src.id;
    }
  }
}

function fire(w: World, e: Entity, dmg: number, t: Entity, ranged: boolean): void {
  if (ranged) {
    w.emit({
      type: 'arrow',
      x0: e.x,
      y0: w.heightAt(e.x, e.y) + 1.1,
      z0: e.y,
      x1: t.x,
      y1: w.heightAt(t.x, t.y) + (t.fw === 0 ? 0.9 : 1.5),
      z1: t.y,
    });
  } else {
    w.emit({ type: 'hit', x: t.x, y: t.y, owner: t.owner });
  }
  damage(w, t, dmg, e);
}

/** Combat : frappe si à portée, sinon se rapproche de la cible. */
function engage(w: World, e: Entity, t: Entity): void {
  const def = unitDef(e);
  const dist = w.rectDist(t, e.x, e.y);
  if (dist <= def.range + 0.25) {
    if (e.goal || e.pathDirty) stopMove(e);
    e.chase = null;
    faceTo(e, t.x, t.y);
    if (e.cd <= 0) {
      fire(w, e, def.attack * (0.85 + 0.3 * w.rng.next()), t, def.ranged);
      e.cd = def.cooldown;
    }
    return;
  }
  if (t.fw === 0) {
    // Cible mobile : on suit sa position, on recalcule si elle a bougé.
    const last = e.chase;
    const moved = !last || Math.hypot(last.x - t.x, last.y - t.y) > 1.0;
    if ((moved || (!e.goal && !e.pathDirty)) && e.retry <= 0) {
      e.chase = { x: t.x, y: t.y };
      setGoal(e, t.x, t.y);
    }
  } else {
    ensureGoalAround(w, e, t.tx, t.ty, t.fw, t.fh);
  }
}

// ------------------------------------------------------------------ ordres

function updateUnit(w: World, e: Entity, dt: number): void {
  const def = unitDef(e);
  e.cd = Math.max(0, e.cd - dt);
  e.hitT = Math.max(0, e.hitT - dt);
  e.retry = Math.max(0, e.retry - dt);
  if (e.fails >= 4) {
    e.fails = 0;
    e.order = { k: 'idle' };
    stopMove(e);
  }

  const o = e.order;
  switch (o.k) {
    case 'idle': {
      if (def.military) {
        const t = findEnemy(w, e, def.vision);
        if (t) e.order = { k: 'attack', id: t.id };
      }
      return;
    }
    case 'move': {
      if (!e.goal && !e.pathDirty) e.order = { k: 'idle' };
      return;
    }
    case 'attackmove': {
      if (e.target >= 0) {
        const t = w.get(e.target);
        if (t && isEnemyOf(e, t)) {
          engage(w, e, t);
          return;
        }
        e.target = -1;
      }
      const t = findEnemy(w, e, def.vision);
      if (t) {
        e.target = t.id;
        engage(w, e, t);
        return;
      }
      if (!e.goal && !e.pathDirty) {
        const dd = Math.hypot(o.x - e.x, o.y - e.y);
        // Une foule qui se gêne ne peut pas toujours occuper son point exact : 2,5 cases suffisent.
        if (dd <= 2.5 || e.fails >= 3) {
          e.order = { k: 'idle' };
        } else if (e.retry <= 0) {
          setGoal(e, o.x, o.y);
        }
      }
      return;
    }
    case 'attack': {
      const t = w.get(o.id);
      if (!t || !isEnemyOf(e, t) || (e.owner === PLAYER && !w.visibleToPlayer(t))) {
        e.order = { k: 'idle' };
        stopMove(e);
        return;
      }
      engage(w, e, t);
      return;
    }
    case 'gather':
      updateGather(w, e, o.id, dt);
      return;
    case 'build':
      updateBuild(w, e, o.id);
      return;
  }
}

// ------------------------------------------------------------------ récolte

function resourceType(e: Entity): ResType | null {
  if (e.kind in RESOURCES) return RESOURCES[e.kind as keyof typeof RESOURCES].res;
  if (e.kind === 'farm') return 'food';
  return null;
}

function isHarvestable(e: Entity): boolean {
  if (e.dead) return false;
  if (e.kind === 'farm') return e.built;
  if (e.kind in RESOURCES) return e.amount > 0;
  return false;
}

function nearestHarvestable(w: World, type: ResType, x: number, y: number, radius: number): Entity | null {
  let best: Entity | null = null;
  let bestD = Infinity;
  for (const e of w.entities.values()) {
    if (resourceType(e) !== type || !isHarvestable(e)) continue;
    const d = w.rectDist(e, x, y);
    if (d < bestD && d <= radius) {
      bestD = d;
      best = e;
    }
  }
  return best;
}

function updateGather(w: World, e: Entity, rid: number, dt: number): void {
  let r = w.get(rid);
  if (e.phase !== 2 && (!r || !isHarvestable(r))) {
    // Gisement épuisé ou détruit : en chercher un autre du même type.
    const type = e.carryType ?? (r ? resourceType(r) : null);
    const alt = type ? nearestHarvestable(w, type, e.x, e.y, 20) : null;
    if (alt) {
      e.order = { k: 'gather', id: alt.id };
      e.phase = 0;
      stopMove(e);
      return;
    }
    if (e.carry > 0) {
      e.phase = 2;
    } else {
      e.order = { k: 'idle' };
      stopMove(e);
      return;
    }
  }

  // Dépôt des ressources au Centre-ville ou à l'entrepôt le plus proche.
  if (e.phase === 2 || e.carry >= CARRY_CAP) {
    e.phase = 2;
    const drop = w.nearestDropoff(e.owner, e.x, e.y);
    if (!drop) {
      e.order = { k: 'idle' };
      stopMove(e);
      return;
    }
    if (w.rectDist(drop, e.x, e.y) <= 1.3) {
      if (e.carry > 0 && e.carryType) w.players[e.owner].res[e.carryType] += e.carry;
      e.carry = 0;
      e.carryType = null;
      e.phase = 0;
      stopMove(e);
    } else {
      ensureGoalAround(w, e, drop.tx, drop.ty, drop.fw, drop.fh);
    }
    return;
  }

  // Aller au gisement puis récolter.
  if (!r) return;
  if (w.rectDist(r, e.x, e.y) <= 1.3) {
    if (e.phase === 0) {
      e.phase = 1;
      e.gT = 0;
    }
    if (e.goal || e.pathDirty) stopMove(e);
    e.moving = false;
    faceTo(e, r.x, r.y);
    const type = resourceType(r);
    const rate = r.kind === 'farm' ? FARM_RATE : RESOURCES[r.kind as keyof typeof RESOURCES].rate;
    e.gT += dt;
    while (e.gT >= rate && e.carry < CARRY_CAP && (r.kind === 'farm' || r.amount > 0)) {
      e.gT -= rate;
      e.carry++;
      e.carryType = type;
      if (r.kind !== 'farm') r.amount -= 1;
      if (w.rng.next() < 0.35) {
        w.emit(r.kind === 'gold' || r.kind === 'stone' ? { type: 'mine', x: r.x, y: r.y } : { type: 'chop', x: r.x, y: r.y });
      }
    }
    if (r.kind !== 'farm' && r.amount <= 0) w.kill(r);
    if (e.carry >= CARRY_CAP) e.phase = 2;
  } else {
    e.phase = 0;
    ensureGoalAround(w, e, r.tx, r.ty, r.fw, r.fh);
  }
}

// ------------------------------------------------------------------ construction

function updateBuild(w: World, e: Entity, bid: number): void {
  const b = w.get(bid);
  if (!b || b.dead) {
    e.order = { k: 'idle' };
    stopMove(e);
    return;
  }
  if (b.built) {
    e.order = b.kind === 'farm' ? { k: 'gather', id: b.id } : { k: 'idle' };
    e.phase = 0;
    stopMove(e);
    return;
  }
  if (w.rectDist(b, e.x, e.y) <= 1.35) {
    if (e.goal || e.pathDirty) stopMove(e);
    e.moving = false;
    faceTo(e, b.x, b.y);
    w.builders.set(b.id, (w.builders.get(b.id) ?? 0) + 1);
  } else {
    ensureGoalAround(w, e, b.tx, b.ty, b.fw, b.fh);
  }
}

function completeBuilding(w: World, b: Entity): void {
  b.built = true;
  b.bp = 1;
  b.hp = b.maxHp;
  w.emit({ type: 'built', id: b.id, kind: b.kind as BuildingKind, owner: b.owner });
  for (const u of w.entities.values()) {
    if (u.dead || !isUnit(u)) continue;
    const o = u.order;
    if (o.k !== 'build' || o.id !== b.id) continue;
    u.order = b.kind === 'farm' ? { k: 'gather', id: b.id } : { k: 'idle' };
    u.phase = 0;
    stopMove(u);
  }
  if (b.owner === PLAYER) {
    w.emit({ type: 'msg', text: `${bldDef(b).name} terminé`, tone: 'good' });
  }
}

function spawnFromBuilding(w: World, b: Entity, kind: UnitKind): void {
  const ap = findApproach(w, b.tx, b.ty, b.fw, b.fh, b.x, b.y);
  const x = ap ? ap.x : b.x;
  const y = ap ? ap.y : b.y;
  const u = w.spawnUnit(kind, b.owner, x, y);
  w.emit({ type: 'trained', id: u.id, kind, owner: b.owner });
  if (b.rally) {
    u.order = UNITS[kind].military ? { k: 'attackmove', x: b.rally.x, y: b.rally.y } : { k: 'move', x: b.rally.x, y: b.rally.y };
    setGoal(u, b.rally.x, b.rally.y);
  }
}

function updateBuildings(w: World, dt: number): void {
  for (const b of Array.from(w.entities.values())) {
    if (b.dead || !isBuildingEntity(b)) continue;
    const def = bldDef(b);
    if (!b.built) {
      const n = w.builders.get(b.id) ?? 0;
      if (n > 0) {
        b.bp = Math.min(1, b.bp + (Math.pow(n, 0.7) / def.time) * dt);
        b.hp = Math.max(b.hp, Math.round(def.hp * (0.1 + 0.9 * b.bp)));
        if (b.bp >= 1) completeBuilding(w, b);
      }
      continue;
    }
    if (b.queue.length > 0) {
      const item = b.queue[0];
      item.t += dt;
      if (item.t >= item.total) {
        b.queue.shift();
        if (item.kind === 'age') {
          w.players[b.owner].age = 2;
          w.emit({ type: 'ageup', owner: b.owner });
          w.emit({
            type: 'msg',
            text: b.owner === PLAYER ? 'Âge féodale atteinte !' : "L'empire rival atteint l'Âge féodale",
            tone: b.owner === PLAYER ? 'good' : 'warn',
          });
        } else {
          spawnFromBuilding(w, b, item.kind);
        }
      }
    }
  }
}

// ------------------------------------------------------------------ tourelles

function updateTurrets(w: World, dt: number): void {
  for (const b of Array.from(w.entities.values())) {
    if (b.dead || !b.built || !isBuildingEntity(b)) continue;
    const def = bldDef(b);
    if (def.attack <= 0) continue;
    b.cd = Math.max(0, b.cd - dt);
    if (b.cd > 0) continue;
    let best: Entity | null = null;
    let bestD = Infinity;
    for (const t of w.near(b.x, b.y, def.range + 1)) {
      if (t.dead || t.fw !== 0 || !isEnemyOf(b, t)) continue;
      const d = Math.hypot(t.x - b.x, t.y - b.y);
      if (d <= def.range && d < bestD) {
        bestD = d;
        best = t;
      }
    }
    if (best) {
      fire(w, b, def.attack * (0.85 + 0.3 * w.rng.next()), best, true);
      b.cd = def.cooldown;
    }
  }
}

// ------------------------------------------------------------------ mouvements

function followPath(w: World, e: Entity, dt: number): void {
  const def = unitDef(e);
  if (e.pathDirty) {
    if (!e.goal) {
      e.pathDirty = false;
      e.path = [];
    } else if (w.pathBudget > 0) {
      w.pathBudget--;
      const p = findPath(w, e.x, e.y, e.goal.x, e.goal.y);
      e.pathDirty = false;
      if (p) {
        e.path = p;
        e.pi = 0;
        e.fails = 0;
      } else {
        e.path = [];
        e.goal = null;
        e.fails++;
        e.retry = 1.2;
      }
    } else {
      e.moving = false;
      return;
    }
  }
  if (!e.goal) {
    e.moving = false;
    return;
  }
  if (e.pi >= e.path.length) {
    e.goal = null;
    e.path = [];
    e.moving = false;
    return;
  }

  const wp = e.path[e.pi];
  const dx = wp.x - e.x;
  const dy = wp.y - e.y;
  const d = Math.hypot(dx, dy);
  const stepLen = def.speed * dt;
  e.facing = lerpAngle(e.facing, Math.atan2(dx, dy), Math.min(1, dt * 10));
  if (d <= stepLen) {
    e.x = wp.x;
    e.y = wp.y;
    e.pi++;
  } else {
    e.x += (dx / d) * stepLen;
    e.y += (dy / d) * stepLen;
  }
  e.moving = true;
  // Un bâtiment vient d'apparaître sur le chemin : on recalcule.
  if (e.pi < e.path.length) {
    const nx = e.path[e.pi];
    if (!w.isWalkable(Math.floor(nx.x), Math.floor(nx.y))) e.pathDirty = true;
  }
}

function moveUnits(w: World, dt: number): void {
  for (const e of w.entities.values()) {
    if (!e.dead && isUnit(e)) followPath(w, e, dt);
  }
  separate(w);
}

/** Repousse légèrement les unités qui se chevauchent, sans les pousser dans un obstacle. */
function separate(w: World): void {
  w.buildHash();
  const minD = 0.5;
  for (const e of w.entities.values()) {
    if (e.dead || !isUnit(e)) continue;
    for (const o of w.near(e.x, e.y, minD)) {
      if (o === e || o.dead || !isUnit(o)) continue;
      const dx = e.x - o.x;
      const dy = e.y - o.y;
      const d2 = dx * dx + dy * dy;
      if (d2 >= minD * minD) continue;
      const d = Math.sqrt(d2) || 0.0001;
      const push = ((minD - d) * 0.5) * 0.6;
      const nx = e.x + (dx / d) * push;
      const ny = e.y + (dy / d) * push;
      if (w.isWalkable(Math.floor(nx), Math.floor(e.y))) e.x = nx;
      if (w.isWalkable(Math.floor(e.x), Math.floor(ny))) e.y = ny;
    }
  }
}

// ------------------------------------------------------------------ nettoyage et victoire

function cleanup(w: World, dt: number): void {
  for (const e of Array.from(w.entities.values())) {
    if (!e.dead) continue;
    e.deadT += dt;
    const limit = isUnit(e) ? 1.6 : e.kind in RESOURCES ? 0 : 2.2;
    if (e.deadT >= limit) w.remove(e);
  }
}

function checkVictory(w: World): void {
  if (w.winner !== null) return;
  if (w.buildingCount(1) === 0) {
    w.winner = PLAYER;
    w.emit({ type: 'end', winner: PLAYER });
  } else if (w.buildingCount(PLAYER) === 0) {
    w.winner = 1;
    w.emit({ type: 'end', winner: 1 });
  }
}
