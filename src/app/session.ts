// Session de jeu : état de la partie, sélection, commandes du joueur et boucle principale.
import { AIController } from '../game/ai';
import {
  cancelQueueItem,
  cmdAttack,
  cmdAttackMove,
  cmdBuild,
  cmdGather,
  cmdMove,
  cmdStop,
  placeBuilding,
  queueUnit,
  researchAge,
  setRally,
} from '../game/commands';
import { AGE2_COST, BUILDINGS, RESOURCES, UNITS } from '../game/data';
import { generateMap } from '../game/mapgen';
import { SIM_DT, step } from '../game/sim';
import { World } from '../game/world';
import { AI, GAIA, PLAYER, type BuildingKind, type Difficulty, type Entity, type GameEvent, type UnitKind } from '../game/types';
import type { Engine, GhostState } from '../render/engine';
import { CameraRig } from '../input/camera';

export type Tone = 'info' | 'warn' | 'good' | 'bad';

export interface SessionCallbacks {
  message(text: string, tone: Tone): void;
  ended(winner: number): void;
  sound(name: 'click' | 'build' | 'train' | 'alert' | 'victory' | 'defeat' | 'error'): void;
}

export interface SessionOptions {
  size: number;
  difficulty: Difficulty;
  seed: number;
}

export class Session {
  readonly world: World;
  readonly rig: CameraRig;
  readonly ai: AIController;
  readonly selection = new Set<number>();
  placing: BuildingKind | null = null;
  attackMode = false;
  paused = false;
  speed = 1;
  /** Point du sol sous le curseur (pour la prévisualisation de construction). */
  cursorGround: { x: number; y: number } | null = null;
  /** Touches enfoncées (codes physiques). */
  readonly keys = new Set<string>();
  /** Position du pointeur dans la fenêtre (pour le défilement sur les bords). */
  pointer: { x: number; y: number; inside: boolean } = { x: 0, y: 0, inside: false };
  private acc = 0;
  private ended = false;
  private readonly engine: Engine;
  private readonly cb: SessionCallbacks;

  constructor(engine: Engine, options: SessionOptions, cb: SessionCallbacks) {
    this.engine = engine;
    this.cb = cb;
    const map = generateMap(options.seed, options.size);
    this.world = new World(map, options.difficulty);
    engine.setWorld(this.world);
    this.rig = new CameraRig(map.W, map.H);
    const home = map.starts[PLAYER];
    this.rig.setFocus(home.x + 2, home.y + 2);
    this.ai = new AIController(this.world, AI);
  }

  get player() {
    return this.world.players[PLAYER];
  }

  get time(): number {
    return this.world.time;
  }

  /** Point du sol visé par un pixel du canevas (coordonnées CSS). */
  groundAtPixel(x: number, y: number): { x: number; y: number } | null {
    const ndcX = (x / this.engine.canvasWidth) * 2 - 1;
    const ndcY = -((y / this.engine.canvasHeight) * 2 - 1);
    return this.engine.groundAt(ndcX, ndcY);
  }

  // ------------------------------------------------------------------ boucle

  /** Une image : pas de simulation, traitement des événements, caméra et rendu. */
  frame(dt: number): void {
    const frameDt = Math.min(dt, 0.25);
    const w = this.world;
    if (!this.paused && w.winner === null) {
      this.acc += frameDt * this.speed;
      let n = 0;
      while (this.acc >= SIM_DT && n < 12) {
        step(w, SIM_DT);
        this.ai.update(SIM_DT);
        this.acc -= SIM_DT;
        n++;
      }
      if (n >= 12) this.acc = 0;
    }

    const events = w.events;
    w.events = [];
    for (const ev of events) this.dispatch(ev);

    // Caméra : clavier, défilement sur les bords et rotation.
    const keyPan = {
      right: (this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0),
      forward: (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) - (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0),
    };
    if (this.keys.has('ArrowLeft')) this.rig.rotate(-1.6 * frameDt);
    if (this.keys.has('ArrowRight')) this.rig.rotate(1.6 * frameDt);
    const edgePan = this.edgePan();
    this.rig.update(frameDt, keyPan, edgePan);
    this.rig.apply(this.engine.camera, (x, y) => w.heightAt(x, y));
    this.engine.camera.updateMatrixWorld();

    const ghost = this.ghostState();
    this.engine.update(frameDt, events, this.selection, ghost, this.rig.focus);
    this.engine.render();
  }

  private edgePan(): { right: number; forward: number } {
    const p = this.pointer;
    if (!p.inside || this.keys.has('ControlLeft') || this.keys.has('ControlRight')) {
      return { right: 0, forward: 0 };
    }
    const m = 10;
    const w = this.engine.canvasWidth;
    const h = this.engine.canvasHeight;
    let right = 0;
    let forward = 0;
    if (p.x < m) right = -1;
    else if (p.x > w - m) right = 1;
    if (p.y < m) forward = 1;
    else if (p.y > h - m) forward = -1;
    return { right, forward };
  }

  private dispatch(ev: GameEvent): void {
    switch (ev.type) {
      case 'msg':
        this.cb.message(ev.text, ev.tone);
        if (ev.tone === 'bad') this.cb.sound('alert');
        break;
      case 'built':
        if (ev.owner === PLAYER) this.cb.sound('build');
        break;
      case 'trained':
        if (ev.owner === PLAYER) this.cb.sound('train');
        break;
      case 'end':
        if (!this.ended) {
          this.ended = true;
          this.cb.sound(ev.winner === PLAYER ? 'victory' : 'defeat');
          this.cb.ended(ev.winner);
        }
        break;
      default:
        break;
    }
  }

  // ------------------------------------------------------------------ sélection

  selectedOwn(): Entity[] {
    const out: Entity[] = [];
    for (const id of this.selection) {
      const e = this.world.get(id);
      if (e && !e.dead && e.owner === PLAYER) out.push(e);
    }
    return out;
  }

  selectedUnits(): Entity[] {
    return this.selectedOwn().filter((e) => e.kind in UNITS);
  }

  selectedBuildings(): Entity[] {
    return this.selectedOwn().filter((e) => e.kind in BUILDINGS);
  }

  setSelection(list: Entity[]): void {
    this.selection.clear();
    for (const e of list) this.selection.add(e.id);
  }

  /** Entité la plus proche d'un point du sol, visible par le joueur. */
  pickAt(gx: number, gy: number): Entity | null {
    let best: Entity | null = null;
    let bestD = Infinity;
    for (const e of this.world.entities.values()) {
      if (e.dead || !this.world.visibleToPlayer(e)) continue;
      const d = this.world.rectDist(e, gx, gy);
      const tol = e.fw === 0 ? 0.6 : 0.3;
      if (d <= tol && d < bestD) {
        bestD = d;
        best = e;
      }
    }
    return best;
  }

  clickSelect(gx: number, gy: number, additive: boolean): void {
    const e = this.pickAt(gx, gy);
    if (!e) {
      if (!additive) this.selection.clear();
      return;
    }
    if (e.owner !== PLAYER && e.owner !== GAIA) {
      this.setSelection([e]);
      return;
    }
    if (additive) {
      if (this.selection.has(e.id)) this.selection.delete(e.id);
      else this.selection.add(e.id);
    } else {
      this.setSelection([e]);
    }
  }

  /** Sélectionne les unités du joueur situées dans le rectangle écran (pixels CSS). */
  boxSelect(x0: number, y0: number, x1: number, y1: number, additive: boolean): void {
    const minX = Math.min(x0, x1);
    const maxX = Math.max(x0, x1);
    const minY = Math.min(y0, y1);
    const maxY = Math.max(y0, y1);
    const picked: Entity[] = [];
    for (const e of this.world.entities.values()) {
      if (e.dead || e.owner !== PLAYER || !(e.kind in UNITS)) continue;
      const s = this.engine.worldToScreen(e.x, e.y);
      if (s.x >= minX && s.x <= maxX && s.y >= minY && s.y <= maxY) picked.push(e);
    }
    if (picked.length === 0) {
      if (!additive) this.selection.clear();
      return;
    }
    if (!additive) this.selection.clear();
    for (const e of picked) this.selection.add(e.id);
  }

  /** Double-clic : sélectionne toutes les unités visibles du même type. */
  selectSimilar(e: Entity): void {
    if (e.owner !== PLAYER || !(e.kind in UNITS)) return;
    this.selection.clear();
    for (const o of this.world.entities.values()) {
      if (o.dead || o.owner !== PLAYER || o.kind !== e.kind) continue;
      const s = this.engine.worldToScreen(o.x, o.y);
      if (s.x >= 0 && s.y >= 0 && s.x <= this.engine.canvasWidth && s.y <= this.engine.canvasHeight) {
        this.selection.add(o.id);
      }
    }
  }

  // ------------------------------------------------------------------ commandes

  /** Clic droit : ordre contextuel selon la cible. */
  commandAt(gx: number, gy: number): void {
    const units = this.selectedUnits();
    const buildings = this.selectedBuildings();
    const target = this.pickAt(gx, gy);
    const vills = units.filter((u) => u.kind === 'villager');
    const military = units.filter((u) => UNITS[u.kind as UnitKind].military);

    if (this.placing) {
      this.placing = null;
      return;
    }

    if (units.length === 0) {
      // Bâtiment de production sélectionné : point de ralliement.
      if (buildings.length > 0 && !target) {
        for (const b of buildings) setRally(b, gx, gy);
        this.cb.message('Point de ralliement défini', 'info');
      }
      return;
    }

    if (target && target.owner !== PLAYER && target.owner !== GAIA) {
      if (military.length) {
        cmdAttack(military, target);
        this.attackMode = false;
      }
      return;
    }
    if (target && target.owner === PLAYER) {
      if (target.kind in RESOURCES || (target.kind === 'farm' && target.built)) {
        if (vills.length) cmdGather(vills, target);
        if (military.length) cmdMove(this.world, military, gx, gy);
        return;
      }
      if (target.kind in BUILDINGS && !target.built) {
        if (vills.length) cmdBuild(vills, target);
        if (military.length) cmdMove(this.world, military, gx, gy);
        return;
      }
    }
    if (target && target.owner === GAIA && target.kind in RESOURCES) {
      if (vills.length) cmdGather(vills, target);
      if (military.length) cmdMove(this.world, military, gx, gy);
      return;
    }

    if (this.attackMode) {
      cmdAttackMove(this.world, military, gx, gy);
      cmdMove(this.world, vills, gx, gy);
      this.attackMode = false;
      return;
    }
    cmdMove(this.world, units, gx, gy);
  }

  /** Clic gauche en mode attaque : attaque l'ennemi visé, ou se déplace en attaquant. */
  attackClick(gx: number, gy: number): void {
    const units = this.selectedUnits();
    const military = units.filter((u) => UNITS[u.kind as UnitKind].military);
    const target = this.pickAt(gx, gy);
    if (target && target.owner !== PLAYER && target.owner !== GAIA) cmdAttack(military, target);
    else cmdAttackMove(this.world, military, gx, gy);
    cmdMove(this.world, units.filter((u) => u.kind === 'villager'), gx, gy);
    this.attackMode = false;
  }

  stopSelected(): void {
    cmdStop(this.selectedUnits());
  }

  /** Commence la pose d'un bâtiment, si on peut le payer et le construire. */
  beginPlacement(kind: BuildingKind): void {
    const def = BUILDINGS[kind];
    if (def.age > this.player.age) {
      this.cb.message("Cette construction nécessite l'Âge féodale", 'warn');
      this.cb.sound('error');
      return;
    }
    if (!this.world.canAfford(PLAYER, def.cost)) {
      this.cb.message('Ressources insuffisantes', 'warn');
      this.cb.sound('error');
      return;
    }
    this.placing = kind;
    this.attackMode = false;
    this.cb.sound('click');
  }

  /** Pose le bâtiment en cours au point donné. */
  placeAt(gx: number, gy: number, keepPlacing: boolean): void {
    const kind = this.placing;
    if (!kind) return;
    const def = BUILDINGS[kind];
    const tx = Math.round(gx - def.w / 2);
    const ty = Math.round(gy - def.h / 2);
    const res = placeBuilding(this.world, PLAYER, kind, tx, ty);
    if (!res.ok) {
      this.cb.message(res.msg, 'warn');
      this.cb.sound('error');
      return;
    }
    // Les villageois sélectionnés construisent ; sinon le plus proche inoccupé.
    let builders = this.selectedUnits().filter((u) => u.kind === 'villager');
    if (builders.length === 0) {
      let best: Entity | null = null;
      let bestD = Infinity;
      for (const v of this.world.entities.values()) {
        if (v.dead || v.owner !== PLAYER || v.kind !== 'villager') continue;
        const d = Math.hypot(v.x - res.entity.x, v.y - res.entity.y);
        if (d < bestD) {
          bestD = d;
          best = v;
        }
      }
      builders = best ? [best] : [];
    }
    cmdBuild(builders, res.entity);
    this.cb.sound('build');
    if (!keepPlacing) this.placing = null;
  }

  /** Lance la production d'une unité dans le bâtiment sélectionné qui peut la former. */
  trainUnit(kind: UnitKind): void {
    const candidates = this.selectedBuildings().filter((b) => b.built && UNITS[kind].trainAt === b.kind);
    if (candidates.length === 0) {
      this.cb.message('Sélectionnez un bâtiment capable de former cette unité', 'warn');
      return;
    }
    const err = queueUnit(this.world, PLAYER, candidates[0].id, kind);
    if (err) {
      this.cb.message(err, 'warn');
      this.cb.sound('error');
    } else {
      this.cb.sound('click');
    }
  }

  cancelQueue(buildingId: number, index: number): void {
    cancelQueueItem(this.world, PLAYER, buildingId, index);
  }

  research(): void {
    const err = researchAge(this.world, PLAYER);
    if (err) {
      this.cb.message(err, 'warn');
      this.cb.sound('error');
    } else {
      this.cb.message("Recherche de l'Âge féodale lancée", 'info');
      this.cb.sound('click');
    }
  }

  canResearch(): boolean {
    return this.player.age === 1 && this.world.canAfford(PLAYER, AGE2_COST);
  }

  /** Centre la caméra sur le Centre-ville du joueur. */
  focusHome(): void {
    const tc = Array.from(this.world.entities.values()).find((e) => e.owner === PLAYER && e.kind === 'tc' && !e.dead);
    if (tc) this.rig.setFocus(tc.x, tc.y);
  }

  togglePause(): void {
    this.paused = !this.paused;
    this.cb.sound('click');
  }

  setSpeed(s: number): void {
    this.speed = s;
  }

  /** Commande de déplacement depuis la mini-carte. */
  moveSelectedTo(x: number, y: number): void {
    const units = this.selectedUnits();
    if (units.length) cmdMove(this.world, units, x, y);
  }

  // ------------------------------------------------------------------ prévisualisation

  private ghostState(): GhostState | null {
    if (!this.placing) return null;
    const kind = this.placing;
    const def = BUILDINGS[kind];
    const g = this.cursorGround ?? { x: this.rig.focus.x, y: this.rig.focus.y };
    const tx = Math.round(g.x - def.w / 2);
    const ty = Math.round(g.y - def.h / 2);
    const ok =
      this.world.canPlaceBuilding(kind, tx, ty) &&
      this.world.canAfford(PLAYER, def.cost) &&
      def.age <= this.player.age;
    return { kind, tx, ty, ok };
  }

  // ------------------------------------------------------------------ informations

  /** Décompte de la population : utilisée / capacité. */
  population(): { used: number; cap: number } {
    return { used: this.world.popUsed(PLAYER), cap: this.world.popCap(PLAYER) };
  }

  /** Utilisé par l'écran de fin : durée et bâtiments restants. */
  summary(): { time: number; buildings: number; enemyBuildings: number } {
    return {
      time: this.world.time,
      buildings: this.world.buildingCount(PLAYER),
      enemyBuildings: this.world.buildingCount(AI),
    };
  }
}
