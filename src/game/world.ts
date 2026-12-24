// État du monde : entités, occupation des tuiles, brouillard de guerre, économie et règles de placement.
import { BUILDINGS, MAX_POP, RESOURCES, START_RES, UNITS } from './data';
import type { Grid } from './pathfinding';
import { Rng } from './rng';
import {
  GAIA,
  PLAYER,
  type BuildingKind,
  type Difficulty,
  type Entity,
  type EntityKind,
  type GameEvent,
  type MapData,
  type PlayerState,
  type ResourceSpawn,
  type Resources,
  type UnitKind,
} from './types';

const HASH_CELL = 4;

export class World implements Grid {
  readonly W: number;
  readonly H: number;
  readonly map: MapData;
  /** Entité qui occupe chaque tuile (bâtiment, ressource), ou -1. */
  readonly occ: Int32Array;
  /** Brouillard du joueur : 0 inconnu, 1 exploré, 2 visible. */
  readonly fog: Uint8Array;
  readonly entities = new Map<number, Entity>();
  readonly players: PlayerState[];
  readonly rng: Rng;
  readonly difficulty: Difficulty;
  events: GameEvent[] = [];
  time = 0;
  fogVersion = 0;
  winner: number | null = null;
  /** Nombre de calculs de chemin autorisés pendant le pas courant. */
  pathBudget = 0;
  /** Minuteries internes de la simulation (brouillard, victoire, alertes). */
  fogT = 0;
  checkT = 0;
  alertT = 0;
  /** Nombre de villageois qui construisent chaque bâtiment pendant le pas courant. */
  readonly builders = new Map<number, number>();
  private nextId = 1;
  private hash = new Map<number, Entity[]>();

  constructor(map: MapData, difficulty: Difficulty) {
    this.W = map.W;
    this.H = map.H;
    this.map = map;
    this.difficulty = difficulty;
    this.occ = new Int32Array(map.W * map.H).fill(-1);
    this.fog = new Uint8Array(map.W * map.H);
    this.rng = new Rng(map.seed * 7 + 13);
    this.players = [
      { id: PLAYER, name: 'Vous', isAI: false, res: { ...START_RES }, age: 1 },
      { id: 1, name: 'Empire rival', isAI: true, res: { ...START_RES }, age: 1 },
    ];

    for (const r of map.resources) this.spawnResource(r);
    for (const p of this.players) {
      const s = map.starts[p.id];
      this.spawnStatic('tc', p.id, s.x, s.y, true);
      for (let k = 0; k < 3; k++) {
        this.spawnUnit('villager', p.id, s.x + 1.2 + k * 1.1, s.y + 4.6);
      }
    }
    this.updateFog();
  }

  // ---------------------------------------------------------------- grille

  isWalkable(tx: number, ty: number): boolean {
    if (tx < 0 || ty < 0 || tx >= this.W || ty >= this.H) return false;
    const i = ty * this.W + tx;
    return this.map.water[i] === 0 && this.occ[i] < 0;
  }

  /** Hauteur du terrain au point (x, y) par interpolation bilinéaire. */
  heightAt(x: number, y: number): number {
    const VW = this.W + 1;
    const cx = Math.min(Math.max(x, 0), this.W - 0.001);
    const cy = Math.min(Math.max(y, 0), this.H - 0.001);
    const i = Math.floor(cx);
    const j = Math.floor(cy);
    const fx = cx - i;
    const fy = cy - j;
    const h = this.map.heights;
    const a = h[j * VW + i];
    const b = h[j * VW + i + 1];
    const c = h[(j + 1) * VW + i];
    const d = h[(j + 1) * VW + i + 1];
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
  }

  // ---------------------------------------------------------------- entités

  private make(kind: EntityKind, owner: number): Entity {
    const id = this.nextId++;
    return {
      id,
      kind,
      owner,
      x: 0,
      y: 0,
      tx: 0,
      ty: 0,
      fw: 0,
      fh: 0,
      hp: 1,
      maxHp: 1,
      dead: false,
      deadT: 0,
      facing: 0,
      path: [],
      pi: 0,
      goal: null,
      pathDirty: false,
      fails: 0,
      retry: 0,
      order: { k: 'idle' },
      phase: 0,
      cd: this.rng.range(0, 0.5),
      target: -1,
      chase: null,
      carryType: null,
      carry: 0,
      gT: 0,
      built: true,
      bp: 1,
      queue: [],
      rally: null,
      amount: 0,
      moving: false,
      anim: this.rng.range(0, 6),
      hitT: 0,
      variant: this.rng.int(0, 3),
    };
  }

  spawnUnit(kind: UnitKind, owner: number, x: number, y: number): Entity {
    const e = this.make(kind, owner);
    const def = UNITS[kind];
    e.x = x;
    e.y = y;
    e.hp = e.maxHp = def.hp;
    e.facing = this.rng.range(0, Math.PI * 2);
    this.entities.set(e.id, e);
    return e;
  }

  spawnStatic(kind: BuildingKind, owner: number, tx: number, ty: number, built: boolean): Entity {
    const e = this.make(kind, owner);
    const def = BUILDINGS[kind];
    e.tx = tx;
    e.ty = ty;
    e.fw = def.w;
    e.fh = def.h;
    e.x = tx + def.w / 2;
    e.y = ty + def.h / 2;
    e.maxHp = def.hp;
    e.built = built;
    e.bp = built ? 1 : 0;
    e.hp = built ? def.hp : Math.round(def.hp * 0.1);
    this.entities.set(e.id, e);
    this.occupy(e);
    return e;
  }

  spawnResource(r: ResourceSpawn): Entity {
    const e = this.make(r.kind, GAIA);
    const def = RESOURCES[r.kind];
    e.tx = r.tx;
    e.ty = r.ty;
    e.fw = def.w;
    e.fh = def.h;
    e.x = r.tx + def.w / 2;
    e.y = r.ty + def.h / 2;
    e.amount = def.amount;
    e.hp = e.maxHp = 1;
    e.variant = r.species;
    this.entities.set(e.id, e);
    this.occupy(e);
    return e;
  }

  get(id: number): Entity | undefined {
    return this.entities.get(id);
  }

  isBuilding(e: Entity): boolean {
    return e.fw > 0 && e.fh > 0 && e.kind in BUILDINGS;
  }

  isUnit(e: Entity): e is Entity & { kind: UnitKind } {
    return e.kind in UNITS;
  }

  occupy(e: Entity): void {
    for (let j = e.ty; j < e.ty + e.fh; j++) {
      for (let i = e.tx; i < e.tx + e.fw; i++) {
        if (i >= 0 && j >= 0 && i < this.W && j < this.H) this.occ[j * this.W + i] = e.id;
      }
    }
  }

  vacate(e: Entity): void {
    for (let j = e.ty; j < e.ty + e.fh; j++) {
      for (let i = e.tx; i < e.tx + e.fw; i++) {
        if (i >= 0 && j >= 0 && i < this.W && j < this.H && this.occ[j * this.W + i] === e.id) {
          this.occ[j * this.W + i] = -1;
        }
      }
    }
  }

  emit(ev: GameEvent): void {
    this.events.push(ev);
  }

  /** Marque l'entité comme détruite ; son nettoyage a lieu plus tard. */
  kill(e: Entity): void {
    if (e.dead) return;
    e.dead = true;
    e.deadT = 0;
    e.goal = null;
    e.path = [];
    e.order = { k: 'idle' };
    e.target = -1;
    this.vacate(e);
    if (e.kind in RESOURCES) {
      // Ressource épuisée : disparaît immédiatement.
      e.deadT = 999;
      this.emit({ type: 'gone', id: e.id, kind: e.kind, x: e.x, y: e.y });
    } else {
      this.emit({ type: 'death', x: e.x, y: e.y, kind: e.kind });
    }
  }

  /** Retire définitivement l'entité du monde. */
  remove(e: Entity): void {
    this.vacate(e);
    this.entities.delete(e.id);
  }

  // ---------------------------------------------------------------- géométrie

  /** Distance entre le point (x, y) et l'empreinte de l'entité (0 si dedans). */
  rectDist(e: Entity, x: number, y: number): number {
    if (e.fw === 0 && e.fh === 0) return Math.hypot(e.x - x, e.y - y);
    const x0 = e.tx;
    const y0 = e.ty;
    const x1 = e.tx + e.fw;
    const y1 = e.ty + e.fh;
    const dx = Math.max(x0 - x, 0, x - x1);
    const dy = Math.max(y0 - y, 0, y - y1);
    return Math.hypot(dx, dy);
  }

  /** Construit la table de recherche spatiale (unités et bâtiments vivants). */
  buildHash(): void {
    this.hash.clear();
    for (const e of this.entities.values()) {
      if (e.dead || e.owner === GAIA) continue;
      if (e.kind in RESOURCES) continue;
      const key = this.cellKey(Math.floor(e.x / HASH_CELL), Math.floor(e.y / HASH_CELL));
      let list = this.hash.get(key);
      if (!list) {
        list = [];
        this.hash.set(key, list);
      }
      list.push(e);
    }
  }

  private cellKey(cx: number, cy: number): number {
    return (cx + 1024) * 4096 + (cy + 1024);
  }

  /** Entités vivantes proches de (x, y), dans le rayon r (approximatif, par cellules). */
  near(x: number, y: number, r: number, out: Entity[] = []): Entity[] {
    const minX = Math.floor((x - r) / HASH_CELL);
    const maxX = Math.floor((x + r) / HASH_CELL);
    const minY = Math.floor((y - r) / HASH_CELL);
    const maxY = Math.floor((y + r) / HASH_CELL);
    for (let cy = minY; cy <= maxY; cy++) {
      for (let cx = minX; cx <= maxX; cx++) {
        const list = this.hash.get(this.cellKey(cx, cy));
        if (list) for (const e of list) out.push(e);
      }
    }
    return out;
  }

  // ---------------------------------------------------------------- économie

  popCap(owner: number): number {
    let cap = 0;
    for (const e of this.entities.values()) {
      if (e.owner === owner && e.built && !e.dead && e.kind in BUILDINGS) cap += BUILDINGS[e.kind as BuildingKind].pop;
    }
    return Math.min(cap, MAX_POP);
  }

  popUsed(owner: number): number {
    let n = 0;
    for (const e of this.entities.values()) if (e.owner === owner && !e.dead && e.kind in UNITS) n++;
    return n;
  }

  queuedUnits(owner: number): number {
    let n = 0;
    for (const e of this.entities.values()) {
      if (e.owner !== owner || e.dead) continue;
      for (const q of e.queue) if (q.kind !== 'age') n += UNITS[q.kind].pop;
    }
    return n;
  }

  canAfford(owner: number, cost: Partial<Resources>): boolean {
    const r = this.players[owner].res;
    return (Object.keys(cost) as (keyof Resources)[]).every((k) => r[k] >= (cost[k] ?? 0));
  }

  pay(owner: number, cost: Partial<Resources>): void {
    const r = this.players[owner].res;
    for (const k of Object.keys(cost) as (keyof Resources)[]) r[k] -= cost[k] ?? 0;
  }

  refund(owner: number, cost: Partial<Resources>): void {
    const r = this.players[owner].res;
    for (const k of Object.keys(cost) as (keyof Resources)[]) r[k] += cost[k] ?? 0;
  }

  /** Point de dépôt le plus proche (Centre-ville ou entrepôt, achevé). */
  nearestDropoff(owner: number, x: number, y: number): Entity | null {
    let best: Entity | null = null;
    let bestD = Infinity;
    for (const e of this.entities.values()) {
      if (e.owner !== owner || e.dead || !e.built || e.kind in UNITS) continue;
      if (!(e.kind in BUILDINGS) || !BUILDINGS[e.kind as BuildingKind].dropoff) continue;
      const d = this.rectDist(e, x, y);
      if (d < bestD) {
        bestD = d;
        best = e;
      }
    }
    return best;
  }

  /** Nombre de bâtiments vivants (sert à déterminer la défaite). */
  buildingCount(owner: number): number {
    let n = 0;
    for (const e of this.entities.values()) if (e.owner === owner && !e.dead && e.kind in BUILDINGS) n++;
    return n;
  }

  // ---------------------------------------------------------------- placement

  canPlaceBuilding(kind: BuildingKind, tx: number, ty: number): boolean {
    const def = BUILDINGS[kind];
    if (tx < 1 || ty < 1 || tx + def.w > this.W - 1 || ty + def.h > this.H - 1) return false;
    for (let j = ty; j < ty + def.h; j++) {
      for (let i = tx; i < tx + def.w; i++) {
        const idx = j * this.W + i;
        if (this.map.water[idx] || this.occ[idx] >= 0) return false;
      }
    }
    const VW = this.W + 1;
    let lo = Infinity;
    let hi = -Infinity;
    for (let j = ty; j <= ty + def.h; j++) {
      for (let i = tx; i <= tx + def.w; i++) {
        const v = this.map.heights[j * VW + i];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
    if (hi - lo > 1.4) return false;
    for (const e of this.entities.values()) {
      if (e.dead || !(e.kind in UNITS)) continue;
      if (e.x >= tx && e.x < tx + def.w && e.y >= ty && e.y < ty + def.h) return false;
    }
    return true;
  }

  // ---------------------------------------------------------------- visibilité

  /** Met à jour le brouillard de guerre du joueur à partir de ses unités et bâtiments. */
  updateFog(): void {
    const fog = this.fog;
    for (let i = 0; i < fog.length; i++) if (fog[i] === 2) fog[i] = 1;
    for (const e of this.entities.values()) {
      if (e.owner !== PLAYER || e.dead) continue;
      let r = 0;
      if (e.kind in UNITS) r = UNITS[e.kind as UnitKind].vision;
      else if (e.kind in BUILDINGS) r = e.built ? BUILDINGS[e.kind as BuildingKind].vision : 3;
      if (r <= 0) continue;
      const cx = Math.floor(e.x);
      const cy = Math.floor(e.y);
      const ri = Math.ceil(r);
      for (let j = cy - ri; j <= cy + ri; j++) {
        if (j < 0 || j >= this.H) continue;
        for (let i = cx - ri; i <= cx + ri; i++) {
          if (i < 0 || i >= this.W) continue;
          const dx = i + 0.5 - e.x;
          const dy = j + 0.5 - e.y;
          if (dx * dx + dy * dy <= r * r) fog[j * this.W + i] = 2;
        }
      }
    }
    this.fogVersion++;
  }

  /** Vrai si l'entité est visible par le joueur. */
  visibleToPlayer(e: Entity): boolean {
    if (e.owner === PLAYER) return true;
    const i = Math.floor(e.y) * this.W + Math.floor(e.x);
    if (i < 0 || i >= this.fog.length) return false;
    if (e.kind in RESOURCES) return this.fog[i] >= 1;
    if (e.kind in BUILDINGS) return this.fog[i] >= 1;
    return this.fog[i] === 2;
  }

  /** Nom lisible d'un type d'entité. */
  readonly describe = (k: EntityKind): string => {
    if (k in UNITS) return UNITS[k as UnitKind].name;
    if (k in BUILDINGS) return BUILDINGS[k as BuildingKind].name;
    return RESOURCES[k as keyof typeof RESOURCES].name;
  };
}
