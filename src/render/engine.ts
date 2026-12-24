// Moteur de rendu : ciel physique, soleil et ombres, terrain, unités, bâtiments, sélection, effets et post-traitement.
import * as THREE from 'three';
import { BUILDINGS, UNITS } from '../game/data';
import type { World } from '../game/world';
import {
  GAIA,
  PLAYER,
  type BuildingKind,
  type Entity,
  type GameEvent,
  type ResourceKind,
  type UnitKind,
} from '../game/types';
import { SUN_DIRECTION, buildEnvironment, createSky } from './atmosphere';
import { Arrows, Particles } from './effects';
import { makeBuildingModel, makeResourceModel, makeUnitRig, type UnitRig } from './models';
import { PostFX } from './post';
import { Scenery, windTime } from './scenery';
import { buildTerrain, updateFogTexture, type TerrainBundle } from './terrain';
import { getTextures } from './textures';

export const UNIT_SCALE = 0.85;

/** Zone couverte par les ombres du soleil (demi-côté, en tuiles) et résolution de la carte d'ombres. */
const SHADOW_HALF = 55;
const SHADOW_RES = 4096;
const SUN_DISTANCE = 140;

/** Repère lié à la lumière : la zone d'ombre est calée sur sa grille de texels, sans scintillement. */
const LIGHT_Z = SUN_DIRECTION.clone();
const LIGHT_X = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), LIGHT_Z).normalize();
const LIGHT_Y = new THREE.Vector3().crossVectors(LIGHT_Z, LIGHT_X);

export interface GhostState {
  kind: BuildingKind;
  tx: number;
  ty: number;
  ok: boolean;
}

interface Obj {
  root: THREE.Object3D;
  rig: UnitRig | null;
  phase: number;
  /** Ombre de contact au sol. */
  blob: THREE.Mesh | null;
}

/** Diamètre de l'ombre de contact de chaque unité (tuiles). */
const UNIT_BLOB: Record<UnitKind, number> = { villager: 0.9, soldier: 1.0, archer: 0.9, cavalry: 1.5 };
/** Ressources sans barre de vie. */
const NO_BAR = new Set<string>(['tree', 'berry', 'gold', 'stone']);

const SELECT_COLORS = { own: 0x52d6ff, enemy: 0xff5a4f, neutral: 0xf5d76e };
const BAR_GREEN = new THREE.Color(0x5ad16a);
const BAR_YELLOW = new THREE.Color(0xf2c14e);
const BAR_RED = new THREE.Color(0xe0524a);

export class Engine {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  private readonly sun: THREE.DirectionalLight;
  private readonly post: PostFX;
  private terrain: TerrainBundle | null = null;
  private readonly scenery: Scenery;
  private readonly particles: Particles;
  private readonly arrows: Arrows;
  private readonly objs = new Map<number, Obj>();
  private readonly rings = new Map<number, THREE.Mesh>();
  private readonly bars = new Map<number, THREE.Group>();
  private readonly barGeo = new THREE.PlaneGeometry(1, 1);
  private readonly barBg: THREE.MeshBasicMaterial;
  private readonly barFills: THREE.MeshBasicMaterial[];
  private readonly ringMats: Record<'own' | 'enemy' | 'neutral', THREE.MeshBasicMaterial>;
  private readonly blobGeo: THREE.BufferGeometry;
  private readonly blobMat: THREE.MeshBasicMaterial;
  private readonly raycaster = new THREE.Raycaster();
  private readonly ghostRoot = new THREE.Group();
  private readonly ghostModels = new Map<BuildingKind, THREE.Group>();
  private readonly ghostOk: THREE.MeshStandardMaterial;
  private readonly ghostBad: THREE.MeshStandardMaterial;
  private readonly footprint: THREE.Mesh;
  private ghostShown: BuildingKind | null = null;
  private ghostOkState = true;
  private world: World | null = null;
  private clock = 0;
  private width = 1;
  private height = 1;

  constructor(canvas: HTMLCanvasElement) {
    // L'anticrénelage est fait par le post-traitement (cible multi-échantillon).
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    // Neutre : garde les teintes (vert des forêts, bleu de l'eau) au lieu de les délaver comme l'ACES.
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.camera = new THREE.PerspectiveCamera(40, 1, 0.5, 900);

    // Ciel physique. Il éclaire aussi la scène par réflexion (carte d'environnement).
    this.scene.add(createSky());
    this.scene.environment = buildEnvironment(this.renderer);
    this.scene.environmentIntensity = 0.4;
    this.scene.fog = new THREE.Fog(0xc9dce8, 260, 900);

    this.scene.add(new THREE.HemisphereLight(0xd6e8f5, 0x5a5238, 0.3));
    this.sun = new THREE.DirectionalLight(0xffe9c8, 2.6);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(SHADOW_RES, SHADOW_RES);
    const sc = this.sun.shadow.camera;
    sc.left = -SHADOW_HALF;
    sc.right = SHADOW_HALF;
    sc.top = SHADOW_HALF;
    sc.bottom = -SHADOW_HALF;
    sc.near = 1;
    sc.far = 320;
    sc.updateProjectionMatrix();
    this.sun.shadow.bias = -0.0002;
    this.sun.shadow.normalBias = 0.03;
    this.sun.shadow.radius = 3;
    this.scene.add(this.sun, this.sun.target);

    this.scenery = new Scenery(this.scene);
    this.particles = new Particles(this.scene, getTextures().dot);
    this.arrows = new Arrows(this.scene);

    this.blobGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.blobMat = new THREE.MeshBasicMaterial({
      map: getTextures().blob,
      transparent: true,
      opacity: 0.6,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });

    this.barBg = new THREE.MeshBasicMaterial({ color: 0x1b1409, transparent: true, opacity: 0.85, depthWrite: false });
    this.barFills = [BAR_GREEN, BAR_YELLOW, BAR_RED].map(
      (c) => new THREE.MeshBasicMaterial({ color: c, depthWrite: false }),
    );
    const ringMat = (c: number) =>
      new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide });
    this.ringMats = {
      own: ringMat(SELECT_COLORS.own),
      enemy: ringMat(SELECT_COLORS.enemy),
      neutral: ringMat(SELECT_COLORS.neutral),
    };

    this.ghostOk = new THREE.MeshStandardMaterial({ color: 0x7dff9a, transparent: true, opacity: 0.55, depthWrite: false });
    this.ghostBad = new THREE.MeshStandardMaterial({ color: 0xff6b6b, transparent: true, opacity: 0.55, depthWrite: false });
    this.footprint = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.ghostOk);
    this.footprint.rotation.x = -Math.PI / 2;
    this.ghostRoot.add(this.footprint);
    this.ghostRoot.visible = false;
    this.scene.add(this.ghostRoot);

    this.post = new PostFX(this.renderer, this.scene, this.camera);
    this.resize(canvas.clientWidth || 1, canvas.clientHeight || 1);
  }

  get canvasWidth(): number {
    return this.width;
  }

  get canvasHeight(): number {
    return this.height;
  }

  resize(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.renderer.setSize(this.width, this.height, false);
    this.post.setSize(this.width, this.height, this.renderer.getPixelRatio());
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
  }

  /** Charge un nouveau monde : terrain, eau, arbres, herbe et décor. */
  setWorld(world: World): void {
    this.world = world;
    for (const o of this.objs.values()) this.removeObj(o);
    this.objs.clear();
    for (const r of this.rings.values()) {
      this.scene.remove(r);
      r.geometry.dispose();
    }
    this.rings.clear();
    for (const b of this.bars.values()) this.scene.remove(b);
    this.bars.clear();
    if (this.terrain) {
      this.scene.remove(this.terrain.mesh, this.terrain.water);
      this.terrain.dispose();
    }
    this.ghostShown = null;
    this.ghostRoot.visible = false;
    this.terrain = buildTerrain(world);
    this.scene.add(this.terrain.mesh, this.terrain.water);
    this.scenery.buildTrees(world);
    this.scenery.buildDecor(world, world.map.decor);
    this.scenery.buildGrass(world);
  }

  /** Met à jour la scène pour l'instant courant. */
  update(
    dt: number,
    events: GameEvent[],
    selection: Set<number>,
    ghost: GhostState | null,
    focus: { x: number; y: number },
  ): void {
    const w = this.world;
    const terrain = this.terrain;
    if (!w || !terrain) return;
    this.clock += dt;
    windTime.value = this.clock;
    terrain.waterTime.value = this.clock;
    // Les normales de l'eau défilent lentement : reflets vivants, sans coût supplémentaire.
    terrain.waterNormal.offset.set(this.clock * 0.011, this.clock * 0.007);
    updateFogTexture(terrain, w);

    for (const ev of events) this.handleEvent(w, ev);

    for (const e of w.entities.values()) {
      if (e.kind === 'tree') continue;
      let o = this.objs.get(e.id);
      if (!o) {
        o = this.createObj(e);
        this.objs.set(e.id, o);
      }
      this.syncObj(w, e, o, dt);
    }
    for (const [id, o] of this.objs) {
      if (!w.entities.has(id)) {
        this.removeObj(o);
        this.objs.delete(id);
      }
    }

    this.syncOverlays(w, selection);
    this.syncGhost(w, ghost);
    this.particles.update(dt);
    this.arrows.update(dt);
    this.placeSun(focus);
  }

  render(): void {
    this.post.render();
  }

  /** Point du sol visé par un pixel (coordonnées normalisées -1..1). */
  groundAt(ndcX: number, ndcY: number): { x: number; y: number } | null {
    if (!this.terrain) return null;
    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    const hit = this.raycaster.intersectObject(this.terrain.mesh, false)[0];
    if (!hit) return null;
    return { x: hit.point.x, y: hit.point.z };
  }

  /** Position écran (pixels CSS) d'un point du sol. */
  worldToScreen(x: number, y: number): { x: number; y: number } {
    const h = this.world ? this.world.heightAt(x, y) : 0;
    const v = new THREE.Vector3(x, h + 0.5, y).project(this.camera);
    return { x: ((v.x + 1) / 2) * this.width, y: ((1 - v.y) / 2) * this.height };
  }

  /** Place le soleil au-dessus de la zone visible, en calant la zone d'ombre sur sa grille. */
  private placeSun(focus: { x: number; y: number }): void {
    const target = new THREE.Vector3(focus.x, 0, focus.y);
    const texel = (2 * SHADOW_HALF) / SHADOW_RES;
    const u = target.dot(LIGHT_X);
    const v = target.dot(LIGHT_Y);
    target
      .addScaledVector(LIGHT_X, Math.round(u / texel) * texel - u)
      .addScaledVector(LIGHT_Y, Math.round(v / texel) * texel - v);
    this.sun.target.position.copy(target);
    this.sun.position.copy(target).addScaledVector(LIGHT_Z, SUN_DISTANCE);
  }

  // ------------------------------------------------------------------ objets

  private createObj(e: Entity): Obj {
    let root: THREE.Object3D;
    let rig: UnitRig | null = null;
    let blob: THREE.Mesh | null = null;
    if (e.kind in UNITS) {
      rig = makeUnitRig(e.kind as UnitKind, e.owner);
      root = rig.root;
      root.scale.setScalar(UNIT_SCALE);
      const d = UNIT_BLOB[e.kind as UnitKind];
      blob = this.makeBlob(d, d);
    } else if (e.kind in BUILDINGS) {
      root = makeBuildingModel(e.kind as BuildingKind, e.owner);
      const def = BUILDINGS[e.kind as BuildingKind];
      blob = this.makeBlob(def.w * 1.3, def.h * 1.3);
    } else {
      root = makeResourceModel(e.kind as ResourceKind, e.variant);
    }
    this.scene.add(root);
    if (blob) this.scene.add(blob);
    return { root, rig, phase: Math.random() * 6, blob };
  }

  private removeObj(o: Obj): void {
    this.scene.remove(o.root);
    if (o.blob) this.scene.remove(o.blob);
  }

  private makeBlob(sx: number, sz: number): THREE.Mesh {
    const m = new THREE.Mesh(this.blobGeo, this.blobMat);
    m.scale.set(sx, 1, sz);
    return m;
  }

  private syncObj(w: World, e: Entity, o: Obj, dt: number): void {
    const vis = w.visibleToPlayer(e);
    const h = w.heightAt(e.x, e.y);
    o.root.visible = vis;
    if (o.blob) {
      o.blob.visible = vis && !e.dead;
      o.blob.position.set(e.x, h + 0.04, e.y);
    }
    if (!vis) return;

    if (o.rig) {
      this.animateUnit(e, o, dt, h);
      return;
    }
    if (e.kind in BUILDINGS) {
      const s = e.built ? 1 : Math.max(0.12, e.bp);
      if (e.dead) {
        const c = Math.max(0.04, 1 - e.deadT * 0.9);
        o.root.scale.set(1 + (1 - c) * 0.15, c, 1 + (1 - c) * 0.15);
        o.root.rotation.z = Math.min(0.2, e.deadT * 0.2);
      } else {
        o.root.scale.set(1, s, 1);
        o.root.rotation.z = 0;
      }
      o.root.position.set(e.x, h - 0.08, e.y);
      return;
    }
    o.root.position.set(e.x, h - 0.02, e.y);
    o.root.rotation.y = e.variant * 0.7;
  }

  private isBusy(e: Entity): boolean {
    const o = e.order;
    if (o.k === 'gather') return e.phase === 1;
    if (o.k === 'build') return true;
    if (o.k === 'attack' || (o.k === 'attackmove' && e.target >= 0)) {
      return e.cd > UNITS[e.kind as UnitKind].cooldown - 0.45;
    }
    return false;
  }

  private animateUnit(e: Entity, o: Obj, dt: number, h: number): void {
    const rig = o.rig as UnitRig;
    const root = rig.root;
    root.position.set(e.x, h, e.y);
    root.rotation.y = e.facing;

    if (e.dead) {
      const t = Math.min(1, e.deadT * 3);
      root.rotation.x = -t * (Math.PI / 2);
      root.position.y = h - t * 0.1;
      return;
    }
    root.rotation.x = 0;

    const busy = !e.moving && this.isBusy(e);
    o.phase += dt * (e.moving ? 9.5 : busy ? 5 : 2.2);
    const walk = e.moving ? 1 : 0;
    rig.legs.forEach((leg, i) => {
      leg.rotation.x = Math.sin(o.phase) * 0.7 * rig.legPhase[i] * walk;
    });
    rig.body.position.y = Math.abs(Math.sin(o.phase)) * 0.05 * walk;
    rig.arms.forEach((arm, i) => {
      if (arm === rig.busyArm && busy) {
        arm.rotation.x = -1.25 + Math.sin(o.phase * 0.9) * 0.8;
      } else if (walk) {
        arm.rotation.x = Math.sin(o.phase) * 0.45 * (i === 0 ? -1 : 1);
      } else {
        arm.rotation.x *= Math.max(0, 1 - dt * 8);
      }
    });
  }

  // ------------------------------------------------------------------ événements

  private handleEvent(w: World, ev: GameEvent): void {
    const p = this.particles;
    switch (ev.type) {
      case 'arrow':
        this.arrows.spawn(ev.x0, ev.y0, ev.z0, ev.x1, ev.y1, ev.z1);
        break;
      case 'hit':
        p.burst(ev.x, w.heightAt(ev.x, ev.y) + 0.9, ev.y, 7, 0xffe2a0, { speed: 2.5, life: 0.35, size: 0.16, grav: 9 });
        break;
      case 'chop':
        p.burst(ev.x, w.heightAt(ev.x, ev.y) + 0.9, ev.y, 6, 0xb98a52, { speed: 2, life: 0.6, size: 0.12, grav: 9 });
        break;
      case 'mine':
        p.burst(ev.x, w.heightAt(ev.x, ev.y) + 0.7, ev.y, 6, 0xd9d2c2, { speed: 2, life: 0.6, size: 0.12, grav: 9 });
        break;
      case 'dust':
        p.burst(ev.x, w.heightAt(ev.x, ev.y) + 0.3, ev.y, 18, 0xcbbf9f, { speed: 1.4, life: 1.2, size: 0.5, grav: -0.6, up: 0.4 });
        break;
      case 'built': {
        const b = w.get(ev.id);
        if (b) p.burst(b.x, w.heightAt(b.x, b.y) + 0.3, b.y, 22, 0xcbbf9f, { speed: 1.6, life: 1.2, size: 0.5, grav: -0.6, up: 0.4 });
        break;
      }
      case 'death': {
        const h = w.heightAt(ev.x, ev.y);
        if (ev.kind in BUILDINGS) {
          p.burst(ev.x, h + 1, ev.y, 40, 0xb9ad93, { speed: 3, life: 1.6, size: 0.7, grav: 2, up: 0.8 });
        } else {
          p.burst(ev.x, h + 0.6, ev.y, 10, 0x8e2b22, { speed: 2, life: 0.7, size: 0.16, grav: 9 });
        }
        break;
      }
      case 'gone':
        if (ev.kind === 'tree') this.scenery.hideTree(ev.id);
        break;
      default:
        break;
    }
  }

  // ------------------------------------------------------------------ sélection et barres de vie

  private syncOverlays(w: World, selection: Set<number>): void {
    // Anneaux de sélection : retirés dès que l'entité n'est plus sélectionnée, morte ou disparue.
    for (const [id, ring] of this.rings) {
      const e = w.get(id);
      if (!selection.has(id) || !e || e.dead) {
        this.scene.remove(ring);
        ring.geometry.dispose();
        this.rings.delete(id);
      }
    }
    for (const id of selection) {
      const e = w.get(id);
      if (!e || e.dead) continue;
      let ring = this.rings.get(id);
      if (!ring) {
        const r = e.fw > 0 ? Math.max(e.fw, e.fh) * 0.72 : 0.6;
        ring = new THREE.Mesh(new THREE.RingGeometry(r * 0.9, r, 40), this.ringMatFor(e));
        ring.rotation.x = -Math.PI / 2;
        this.scene.add(ring);
        this.rings.set(id, ring);
      }
      ring.position.set(e.x, w.heightAt(e.x, e.y) + 0.06, e.y);
    }

    // Barres de vie : seulement pour les entités sélectionnées ou blessées.
    const needsBar = (e: Entity | undefined): e is Entity =>
      !!e && !e.dead && !NO_BAR.has(e.kind) && w.visibleToPlayer(e) && (selection.has(e.id) || e.hp < e.maxHp);
    for (const [id, bar] of this.bars) {
      if (!needsBar(w.get(id))) {
        this.scene.remove(bar);
        this.bars.delete(id);
      }
    }
    for (const e of w.entities.values()) {
      if (!needsBar(e)) continue;
      let bar = this.bars.get(e.id);
      if (!bar) {
        bar = this.makeBar(e);
        this.scene.add(bar);
        this.bars.set(e.id, bar);
      }
      const ratio = Math.max(0, Math.min(1, e.hp / e.maxHp));
      const width = bar.userData.width as number;
      const fill = bar.userData.fill as THREE.Mesh;
      fill.scale.set(Math.max(0.001, width * ratio), 0.13, 1);
      fill.position.x = -(width / 2) * (1 - ratio);
      fill.material = this.barFills[ratio > 0.5 ? 0 : ratio > 0.25 ? 1 : 2];
      const top = e.fw === 0 ? (e.kind === 'cavalry' ? 2.5 : 2.1) : 3.2 + Math.max(e.fw, e.fh) * 0.4;
      bar.position.set(e.x, w.heightAt(e.x, e.y) + top, e.y);
      bar.quaternion.copy(this.camera.quaternion);
    }
  }

  private ringMatFor(e: Entity): THREE.MeshBasicMaterial {
    if (e.owner === PLAYER) return this.ringMats.own;
    if (e.owner === GAIA) return this.ringMats.neutral;
    return this.ringMats.enemy;
  }

  private makeBar(e: Entity): THREE.Group {
    const group = new THREE.Group();
    const width = e.fw === 0 ? 1.1 : 2.4;
    const bg = new THREE.Mesh(this.barGeo, this.barBg);
    bg.scale.set(width + 0.06, 0.2, 1);
    const fill = new THREE.Mesh(this.barGeo, this.barFills[0]);
    fill.position.z = 0.01;
    group.add(bg, fill);
    group.userData.fill = fill;
    group.userData.width = width;
    return group;
  }

  // ------------------------------------------------------------------ prévisualisation de construction

  private syncGhost(w: World, ghost: GhostState | null): void {
    if (!ghost) {
      this.ghostRoot.visible = false;
      this.ghostShown = null;
      return;
    }
    const def = BUILDINGS[ghost.kind];
    this.ghostRoot.visible = true;
    if (this.ghostShown !== ghost.kind) {
      for (const m of this.ghostModels.values()) m.visible = false;
      let model = this.ghostModels.get(ghost.kind);
      if (!model) {
        model = makeBuildingModel(ghost.kind, 0);
        model.traverse((o) => {
          if (o instanceof THREE.Mesh) {
            o.material = this.ghostOk;
            o.castShadow = false;
            o.receiveShadow = false;
          }
        });
        this.ghostRoot.add(model);
        this.ghostModels.set(ghost.kind, model);
      }
      model.visible = true;
      this.ghostShown = ghost.kind;
      this.ghostOkState = true;
    }
    if (ghost.ok !== this.ghostOkState) {
      this.ghostOkState = ghost.ok;
      const mat = ghost.ok ? this.ghostOk : this.ghostBad;
      this.ghostModels.get(ghost.kind)?.traverse((o) => {
        if (o instanceof THREE.Mesh) o.material = mat;
      });
      this.footprint.material = mat;
    }
    const cx = ghost.tx + def.w / 2;
    const cy = ghost.ty + def.h / 2;
    const h = w.heightAt(cx, cy);
    this.ghostRoot.position.set(cx, h, cy);
    this.footprint.scale.set(def.w, def.h, 1);
    this.footprint.position.set(0, 0.05, 0);
  }
}
