// Modèles 3D procéduraux : unités animables, bâtiments et gisements.
// Proportions proches de la réalité, matériaux à textures procédurales et UV à l'échelle du monde.
// Géométries et matériaux partagés (mis en cache) pour limiter le coût de rendu.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { BuildingKind, ResourceKind, UnitKind } from '../game/types';
import { boxUV, clump, cylinderUV, withDetailNoise } from './procgeo';
import { getTextures } from './textures';

/** Couleurs des joueurs (bleu pour vous, rouge pour l'empire rival). */
export const OWNER_COLORS = [0x2f6fd0, 0xc7402f];
export const NEUTRAL_COLOR = 0x9b9b9b;

export function ownerColor(owner: number): number {
  return owner >= 0 && owner < OWNER_COLORS.length ? OWNER_COLORS[owner] : NEUTRAL_COLOR;
}

// ------------------------------------------------------------------ géométries et matériaux partagés

const geoCache = new Map<string, THREE.BufferGeometry>();

function cached(key: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry {
  let g = geoCache.get(key);
  if (!g) {
    g = make();
    geoCache.set(key, g);
  }
  return g;
}

const G = {
  box: (w: number, h: number, d: number, tile = 1.6) =>
    cached(`b${w},${h},${d},${tile}`, () => {
      const g = new THREE.BoxGeometry(w, h, d);
      boxUV(g, tile);
      return g;
    }),
  cyl: (rt: number, rb: number, h: number, s = 12, tile = 1.4) =>
    cached(`c${rt},${rb},${h},${s},${tile}`, () => {
      const g = new THREE.CylinderGeometry(rt, rb, h, s);
      cylinderUV(g, Math.max(rt, rb), h, tile);
      return g;
    }),
  cone: (r: number, h: number, s = 12, tile = 1.4) =>
    cached(`k${r},${h},${s},${tile}`, () => {
      const g = new THREE.ConeGeometry(r, h, s);
      cylinderUV(g, r, h, tile);
      return g;
    }),
  sphere: (r: number, ws = 12, hs = 9) => cached(`s${r},${ws},${hs}`, () => new THREE.SphereGeometry(r, ws, hs)),
  capsule: (r: number, len: number) => cached(`cap${r},${len}`, () => new THREE.CapsuleGeometry(r, len, 4, 10)),
  oct: (r: number) => cached(`o${r}`, () => new THREE.OctahedronGeometry(r, 0)),
  plane: (w: number, h: number) => cached(`p${w},${h}`, () => new THREE.PlaneGeometry(w, h)),
  bow: () =>
    cached('bow', () => {
      const g = new THREE.TorusGeometry(0.42, 0.02, 6, 18, Math.PI);
      g.rotateZ(-Math.PI / 2);
      return g;
    }),
};

function std(color: number, opts: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.8, metalness: 0, ...opts });
}

function createMats() {
  const t = getTextures();
  const bump = new THREE.Vector2(0.7, 0.7);
  return {
    plaster: std(0xffffff, { map: t.plaster, normalMap: t.plasterN, normalScale: bump, roughness: 0.95 }),
    roof: std(0xffffff, { map: t.roof, roughness: 0.85 }),
    planks: std(0xffffff, { map: t.planks, roughness: 0.9 }),
    darkWood: std(0x6a4a2e, { map: t.planks, roughness: 0.9 }),
    wood: std(0x9a6d40, { map: t.planks, roughness: 0.9 }),
    bark: std(0xffffff, { map: t.bark, roughness: 1 }),
    stone: std(0xffffff, { map: t.stone, normalMap: t.stoneN, normalScale: bump, roughness: 0.92 }),
    soil: std(0xffffff, { map: t.soil, roughness: 1 }),
    metal: std(0xaab2bc, { metalness: 0.9, roughness: 0.36 }),
    gold: std(0xe6b84c, { metalness: 0.85, roughness: 0.3 }),
    skin: std(0xd8a180, { roughness: 0.65 }),
    hair: std(0x2e2118, { roughness: 0.8 }),
    leather: std(0x5e4029, { roughness: 0.6 }),
    straw: std(0xffffff, { map: t.straw, roughness: 1 }),
    trousers: std(0x4a4036, { map: t.cloth, roughness: 0.9 }),
    hood: std(0x4e5a33, { map: t.cloth, roughness: 0.9 }),
    horse: std(0x7a4d2c, { roughness: 0.8 }),
    horseDark: std(0x2b1c12, { roughness: 0.85 }),
    berry: std(0xa8262e, { roughness: 0.45 }),
    crop: std(0xa6c75a, { map: t.grass, roughness: 0.9 }),
    glass: std(0x5d7f8c, { roughness: 0.08, metalness: 0.1, envMapIntensity: 1.6 }),
    white: std(0xf1eee6, { roughness: 0.7 }),
    red: std(0xa8362b, { roughness: 0.7 }),
  };
}

type Mats = ReturnType<typeof createMats>;
let M: Mats | null = null;

function mats(): Mats {
  if (!M) M = createMats();
  return M;
}

const ownerMats = new Map<number, THREE.MeshStandardMaterial>();
const flagMats = new Map<number, THREE.MeshStandardMaterial>();

/** Toile aux couleurs du joueur (tuniques, boucliers, bannières). */
function clothMat(owner: number): THREE.MeshStandardMaterial {
  let m = ownerMats.get(owner);
  if (!m) {
    m = std(ownerColor(owner), { map: getTextures().cloth, roughness: 0.85 });
    ownerMats.set(owner, m);
  }
  return m;
}

function flagMat(owner: number): THREE.MeshStandardMaterial {
  let m = flagMats.get(owner);
  if (!m) {
    m = std(ownerColor(owner), { map: getTextures().cloth, roughness: 0.7, side: THREE.DoubleSide });
    flagMats.set(owner, m);
  }
  return m;
}

function mesh(
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
  rx = 0,
  ry = 0,
  rz = 0,
): THREE.Mesh {
  const obj = new THREE.Mesh(geo, mat);
  obj.position.set(x, y, z);
  obj.rotation.set(rx, ry, rz);
  obj.castShadow = true;
  obj.receiveShadow = true;
  return obj;
}

/** Ellipsoïde (sphère étirée) : volumes organiques comme le cheval ou un casque. */
function ellipsoid(
  r: number,
  sx: number,
  sy: number,
  sz: number,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
): THREE.Mesh {
  const e = mesh(G.sphere(r, 14, 10), mat, x, y, z, rx, ry, rz);
  e.scale.set(sx, sy, sz);
  return e;
}

/** Pivot (groupe) placé à une position, pour animer des membres. */
function pivot(x: number, y: number, z: number, parent: THREE.Object3D): THREE.Group {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  parent.add(g);
  return g;
}

function flag(parent: THREE.Object3D, owner: number, x: number, baseY: number, z: number, height: number): void {
  const m = mats();
  parent.add(mesh(G.cyl(0.025, 0.025, height, 6, 0.5), m.darkWood, x, baseY + height / 2, z));
  parent.add(mesh(G.plane(0.56, 0.34), flagMat(owner), x + 0.28, baseY + height - 0.2, z));
}

// ------------------------------------------------------------------ unités

export interface UnitRig {
  root: THREE.Group;
  body: THREE.Object3D;
  /** Jambes (pivots) et leur phase de marche (1 ou -1). */
  legs: THREE.Object3D[];
  legPhase: number[];
  /** Bras gauche et droit (pivots). */
  arms: THREE.Object3D[];
  /** Bras utilisé pour l'outil ou l'arme (action). */
  busyArm: THREE.Object3D;
  /** Hauteur approximative, pour placer les barres de vie. */
  height: number;
}

/** Tronc en forme de cylindre aplati de face en arrière. */
function torso(mat: THREE.Material, radius = 0.2, height = 0.62, depth = 0.66, y = 1.1): THREE.Mesh {
  const t = mesh(G.cyl(radius, radius * 0.86, height, 12, 0.9), mat, 0, y, 0);
  t.scale.z = depth;
  return t;
}

/** Deux jambes (pivots à la hanche) avec bottes. */
function legPair(root: THREE.Group, trousers: THREE.Material, boots: THREE.Material): THREE.Object3D[] {
  const out: THREE.Object3D[] = [];
  for (const sx of [-0.105, 0.105]) {
    const p = pivot(sx, 0.78, 0, root);
    p.add(mesh(G.capsule(0.066, 0.56), trousers, 0, -0.39, 0));
    p.add(mesh(G.box(0.15, 0.1, 0.25, 0.5), boots, 0, -0.72, 0.03));
    out.push(p);
  }
  return out;
}

/** Bras (pivot à l'épaule) avec main. */
function arm(x: number, y: number, body: THREE.Object3D, sleeve: THREE.Material, skin: THREE.Material): THREE.Group {
  const p = pivot(x, y, 0, body);
  p.add(mesh(G.capsule(0.055, 0.34), sleeve, 0, -0.22, 0));
  p.add(mesh(G.sphere(0.058, 8, 6), skin, 0, -0.48, 0));
  return p;
}

function makeVillager(owner: number): UnitRig {
  const m = mats();
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const tunic = clothMat(owner);
  body.add(torso(tunic));
  const belt = mesh(G.cyl(0.205, 0.205, 0.06, 12, 0.5), m.leather, 0, 0.9, 0);
  belt.scale.z = 0.66;
  body.add(belt);
  body.add(mesh(G.cyl(0.055, 0.06, 0.12, 8, 0.5), m.skin, 0, 1.44, 0));
  body.add(mesh(G.sphere(0.12, 14, 10), m.skin, 0, 1.56, 0));
  // Chapeau de paille : bord et calotte.
  body.add(mesh(G.cyl(0.25, 0.25, 0.022, 18, 1.0), m.straw, 0, 1.69, 0));
  body.add(mesh(G.cone(0.14, 0.2, 14, 0.8), m.straw, 0, 1.8, 0));
  const arms = [arm(-0.27, 1.36, body, tunic, m.skin), arm(0.27, 1.36, body, tunic, m.skin)];
  // Outil (hache) tenu dans la main droite.
  const tool = pivot(0, -0.5, 0.05, arms[1]);
  tool.add(mesh(G.cyl(0.02, 0.024, 0.62, 6, 0.5), m.wood, 0, -0.26, 0.04));
  tool.add(mesh(G.box(0.2, 0.07, 0.05, 0.4), m.metal, 0.05, -0.56, 0.04));
  return { root, body, legs: legPair(root, m.trousers, m.leather), legPhase: [1, -1], arms, busyArm: arms[1], height: 1.7 };
}

function makeSoldier(owner: number): UnitRig {
  const m = mats();
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  body.add(torso(m.metal, 0.21, 0.62, 0.7, 1.1));
  body.add(mesh(G.box(0.3, 0.5, 0.03, 0.5), clothMat(owner), 0, 1.02, 0.16));
  const belt = mesh(G.cyl(0.215, 0.215, 0.06, 12, 0.5), m.leather, 0, 0.9, 0);
  belt.scale.z = 0.7;
  body.add(belt);
  body.add(mesh(G.cyl(0.055, 0.06, 0.12, 8, 0.5), m.skin, 0, 1.44, 0));
  // Casque : calotte, nasal et crête aux couleurs du joueur.
  body.add(ellipsoid(0.15, 1, 0.9, 1, m.metal, 0, 1.6, 0));
  body.add(mesh(G.box(0.03, 0.14, 0.03, 0.2), m.metal, 0, 1.56, 0.14));
  body.add(mesh(G.box(0.05, 0.12, 0.28, 0.5), clothMat(owner), 0, 1.76, 0));
  // Bras gauche : bouclier. Bras droit : épée.
  const left = arm(-0.3, 1.36, body, m.metal, m.skin);
  const shield = pivot(0, -0.42, 0.2, left);
  shield.add(mesh(G.cyl(0.26, 0.26, 0.04, 16, 1.0), clothMat(owner), 0, 0, 0, Math.PI / 2, 0, 0));
  shield.add(mesh(G.sphere(0.07, 8, 6), m.metal, 0, 0, 0.03));
  const right = arm(0.3, 1.36, body, m.metal, m.skin);
  const sword = pivot(0, -0.46, 0.02, right);
  sword.add(mesh(G.box(0.045, 0.04, 0.7, 0.5), m.metal, 0, 0, 0.36));
  sword.add(mesh(G.box(0.12, 0.04, 0.04, 0.2), m.gold, 0, 0, 0.04));
  return { root, body, legs: legPair(root, m.leather, m.leather), legPhase: [1, -1], arms: [left, right], busyArm: right, height: 1.7 };
}

function makeArcher(owner: number): UnitRig {
  const m = mats();
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const tunic = clothMat(owner);
  body.add(torso(tunic));
  const belt = mesh(G.cyl(0.205, 0.205, 0.06, 12, 0.5), m.leather, 0, 0.9, 0);
  belt.scale.z = 0.66;
  body.add(belt);
  body.add(mesh(G.cyl(0.055, 0.06, 0.12, 8, 0.5), m.skin, 0, 1.44, 0));
  body.add(mesh(G.sphere(0.12, 14, 10), m.skin, 0, 1.56, 0));
  body.add(mesh(G.cone(0.17, 0.3, 12, 0.8), m.hood, 0, 1.6, -0.02, 0.1, 0, 0));
  // Carquois dans le dos.
  body.add(mesh(G.cyl(0.05, 0.05, 0.42, 6, 0.5), m.leather, 0.1, 1.2, -0.22, 0.3, 0, 0.2));
  const left = arm(-0.27, 1.36, body, tunic, m.skin);
  const bow = pivot(0, -0.45, 0.08, left);
  bow.add(mesh(G.bow(), m.wood, 0, 0, 0, 0, -Math.PI / 2, 0));
  const right = arm(0.27, 1.36, body, tunic, m.skin);
  return { root, body, legs: legPair(root, m.trousers, m.leather), legPhase: [1, -1], arms: [left, right], busyArm: right, height: 1.7 };
}

function makeCavalry(owner: number): UnitRig {
  const m = mats();
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const cloth = clothMat(owner);
  // Cheval : tronc, poitrail, encolure, tête, crinière et queue.
  body.add(ellipsoid(0.5, 0.62, 0.62, 1.2, m.horse, 0, 1.12, 0));
  body.add(ellipsoid(0.5, 0.5, 0.56, 0.6, m.horse, 0, 1.2, 0.62));
  body.add(mesh(G.capsule(0.12, 0.5), m.horse, 0, 1.55, 0.9, -0.9, 0, 0));
  body.add(ellipsoid(0.5, 0.2, 0.22, 0.42, m.horse, 0, 1.78, 1.12, 0.45, 0, 0));
  body.add(mesh(G.box(0.06, 0.2, 0.5, 0.5), m.horseDark, 0, 1.7, 0.85, -0.5, 0, 0));
  body.add(mesh(G.capsule(0.05, 0.4), m.horseDark, 0, 1.1, -0.82, 0.6, 0, 0));
  // Cavalier : buste, tête casquée, jambes de chaque côté de la selle.
  const rider = torso(cloth, 0.19, 0.5, 0.66, 1.72);
  rider.position.z = -0.05;
  body.add(rider);
  body.add(mesh(G.sphere(0.12, 14, 10), m.skin, 0, 2.1, -0.05));
  body.add(ellipsoid(0.13, 1, 0.8, 1, m.metal, 0, 2.15, -0.05));
  for (const sx of [-0.25, 0.25]) body.add(mesh(G.capsule(0.07, 0.4), m.trousers, sx, 1.5, -0.02, -0.5, 0, 0));
  // Jambes du cheval : quatre pivots, avec sabots.
  const legs: THREE.Object3D[] = [];
  for (const [sx, sz] of [
    [-0.2, 0.5],
    [0.2, 0.5],
    [-0.2, -0.5],
    [0.2, -0.5],
  ] as const) {
    const p = pivot(sx, 0.8, sz, root);
    p.add(mesh(G.capsule(0.07, 0.62), m.horse, 0, -0.36, 0));
    p.add(mesh(G.box(0.12, 0.08, 0.14, 0.5), m.horseDark, 0, -0.74, 0));
    legs.push(p);
  }
  const left = arm(-0.27, 1.95, body, cloth, m.skin);
  const right = arm(0.27, 1.95, body, cloth, m.skin);
  const lance = pivot(0.05, -0.3, 0.3, right);
  lance.add(mesh(G.box(0.05, 0.05, 2.0, 1.0), m.wood, 0, 0, 0.9));
  lance.add(mesh(G.cone(0.06, 0.22, 6, 0.5), m.metal, 0, 0, 2.0, Math.PI / 2, 0, 0));
  return { root, body, legs, legPhase: [1, -1, -1, 1], arms: [left, right], busyArm: right, height: 2.2 };
}

export function makeUnitRig(kind: UnitKind, owner: number): UnitRig {
  switch (kind) {
    case 'villager':
      return makeVillager(owner);
    case 'soldier':
      return makeSoldier(owner);
    case 'archer':
      return makeArcher(owner);
    case 'cavalry':
      return makeCavalry(owner);
  }
}

// ------------------------------------------------------------------ bâtiments

function makeHouse(owner: number): THREE.Group {
  const m = mats();
  const g = new THREE.Group();
  g.add(mesh(G.box(1.6, 0.9, 1.6, 1.8), m.plaster, 0, 0.45, 0));
  g.add(mesh(G.cone(1.25, 0.95, 4, 1.2), m.roof, 0, 1.375, 0, 0, Math.PI / 4, 0));
  // Colombages apparents sur la façade, porte et fenêtre.
  g.add(mesh(G.box(1.62, 0.06, 0.05, 0.5), m.darkWood, 0, 0.8, 0.81));
  for (const x of [-0.78, 0.78]) g.add(mesh(G.box(0.06, 0.9, 0.05, 0.5), m.darkWood, x, 0.45, 0.81));
  g.add(mesh(G.box(0.36, 0.56, 0.05, 0.5), m.darkWood, 0, 0.28, 0.82));
  g.add(mesh(G.box(0.42, 0.06, 0.05), clothMat(owner), 0, 0.6, 0.84));
  g.add(mesh(G.box(0.3, 0.26, 0.04), m.glass, 0.45, 0.58, 0.82));
  g.add(mesh(G.box(0.2, 0.5, 0.2, 0.4), m.stone, 0.45, 1.5, -0.4));
  return g;
}

function makeFarm(): THREE.Group {
  const m = mats();
  const g = new THREE.Group();
  g.add(mesh(G.box(2.9, 0.1, 2.9, 1.5), m.soil, 0, 0.05, 0));
  for (let r = 0; r < 5; r++) g.add(mesh(G.box(2.5, 0.22, 0.26, 1.2), m.crop, 0, 0.21, -1.1 + r * 0.55));
  for (const z of [-1.47, 1.47]) g.add(mesh(G.box(2.96, 0.06, 0.06), m.wood, 0, 0.32, z));
  for (const x of [-1.47, 1.47]) g.add(mesh(G.box(0.06, 0.06, 2.96), m.wood, x, 0.32, 0));
  for (const [x, z] of [
    [-1.47, -1.47],
    [1.47, -1.47],
    [-1.47, 1.47],
    [1.47, 1.47],
  ] as const) {
    g.add(mesh(G.cyl(0.05, 0.05, 0.5, 6, 0.5), m.darkWood, x, 0.25, z));
  }
  // Épouvantail
  g.add(mesh(G.cyl(0.04, 0.04, 1.2, 6, 0.5), m.darkWood, 1.2, 0.6, 1.2));
  g.add(mesh(G.box(0.6, 0.06, 0.06), m.darkWood, 1.2, 0.95, 1.2));
  g.add(mesh(G.sphere(0.12, 8, 6), m.straw, 1.2, 1.3, 1.2));
  g.add(mesh(G.cone(0.16, 0.2, 8, 0.6), m.straw, 1.2, 1.45, 1.2));
  return g;
}

function makeStorage(owner: number): THREE.Group {
  const m = mats();
  const g = new THREE.Group();
  g.add(mesh(G.box(1.8, 0.95, 1.8, 1.8), m.planks, 0, 0.475, 0));
  g.add(mesh(G.box(1.95, 0.1, 1.1, 1.4), m.roof, 0, 1.38, 0.52, 0.55, 0, 0));
  g.add(mesh(G.box(1.95, 0.1, 1.1, 1.4), m.roof, 0, 1.38, -0.52, -0.55, 0, 0));
  g.add(mesh(G.box(0.6, 0.7, 0.04, 0.5), m.darkWood, 0, 0.35, 0.92));
  g.add(mesh(G.box(0.42, 0.42, 0.42, 0.5), m.wood, 1.2, 0.21, 0.5));
  g.add(mesh(G.box(0.42, 0.42, 0.42, 0.5), m.wood, 1.2, 0.21, -0.2));
  g.add(mesh(G.box(0.42, 0.42, 0.42, 0.5), m.wood, 1.2, 0.63, 0.15));
  g.add(mesh(G.box(0.2, 0.06, 0.06), clothMat(owner), 0, 0.8, 0.94));
  return g;
}

function makeBarracks(owner: number): THREE.Group {
  const m = mats();
  const g = new THREE.Group();
  g.add(mesh(G.box(2.6, 1.3, 2.6, 2.0), m.stone, 0, 0.65, 0));
  g.add(mesh(G.box(2.8, 0.12, 1.7, 1.4), m.roof, 0, 1.85, 0.85, 0.5, 0, 0));
  g.add(mesh(G.box(2.8, 0.12, 1.7, 1.4), m.roof, 0, 1.85, -0.85, -0.5, 0, 0));
  for (const x of [-0.9, 0.9]) g.add(mesh(G.cyl(0.12, 0.13, 1.3, 8, 1.0), m.stone, x, 0.65, 1.45));
  g.add(mesh(G.box(0.6, 0.9, 0.05, 0.5), m.darkWood, 0, 0.45, 1.31));
  g.add(mesh(G.box(0.1, 0.9, 0.7, 0.5), m.wood, 1.25, 0.45, -1.0));
  g.add(mesh(G.cyl(0.02, 0.02, 1.4, 4), m.metal, 1.25, 0.9, -1.0, 0, 0, 0.12));
  g.add(mesh(G.cyl(0.02, 0.02, 1.4, 4), m.metal, 1.3, 0.9, -1.0, 0, 0, 0.12));
  flag(g, owner, 0.9, 1.9, -1.0, 1.6);
  return g;
}

function makeArchery(owner: number): THREE.Group {
  const m = mats();
  const g = new THREE.Group();
  for (const [x, z] of [
    [-1.2, -1.2],
    [1.2, -1.2],
    [-1.2, 1.2],
    [1.2, 1.2],
  ] as const) {
    g.add(mesh(G.cyl(0.08, 0.08, 1.6, 6, 0.5), m.wood, x, 0.8, z));
  }
  g.add(mesh(G.box(2.9, 0.12, 2.9, 1.6), m.roof, 0, 1.66, 0));
  g.add(mesh(G.box(0.1, 1.2, 0.1, 0.5), m.wood, 0, 0.6, -1.3));
  // Cible : anneaux blanc et rouge.
  g.add(mesh(G.cyl(0.62, 0.62, 0.06, 18, 1.0), m.white, 0, 1.1, -1.3, Math.PI / 2, 0, 0));
  g.add(mesh(G.cyl(0.42, 0.42, 0.07, 18, 1.0), m.red, 0, 1.1, -1.31, Math.PI / 2, 0, 0));
  g.add(mesh(G.cyl(0.22, 0.22, 0.08, 18, 1.0), m.white, 0, 1.1, -1.32, Math.PI / 2, 0, 0));
  g.add(mesh(G.sphere(0.35, 10, 8), m.straw, 1.0, 0.3, 1.0));
  g.add(mesh(G.sphere(0.3, 10, 8), m.straw, 1.0, 0.25, 0.2));
  flag(g, owner, 0, 1.75, 0.0, 1.2);
  return g;
}

function makeStable(owner: number): THREE.Group {
  const m = mats();
  const g = new THREE.Group();
  g.add(mesh(G.box(2.6, 1.3, 2.6, 2.0), m.planks, 0, 0.65, 0));
  g.add(mesh(G.box(2.85, 0.12, 1.7, 1.4), m.roof, 0, 1.75, 0.85, 0.55, 0, 0));
  g.add(mesh(G.box(2.85, 0.12, 1.7, 1.4), m.roof, 0, 1.75, -0.85, -0.55, 0, 0));
  g.add(mesh(G.box(1.0, 1.0, 0.05, 0.5), m.darkWood, 0, 0.5, 1.31));
  g.add(mesh(G.sphere(0.45, 10, 8), m.straw, 1.1, 0.35, -1.0));
  g.add(mesh(G.sphere(0.35, 10, 8), m.straw, 0.7, 0.25, -1.1));
  g.add(mesh(G.box(0.06, 0.06, 2.9), m.wood, -1.6, 0.45, 0));
  g.add(mesh(G.box(0.06, 0.06, 2.9), m.wood, -1.6, 0.85, 0));
  flag(g, owner, 0.9, 1.9, 1.2, 1.4);
  return g;
}

function makeTower(owner: number): THREE.Group {
  const m = mats();
  const g = new THREE.Group();
  g.add(mesh(G.cyl(0.8, 0.9, 3.2, 14, 1.6), m.stone, 0, 1.6, 0));
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    g.add(mesh(G.box(0.26, 0.34, 0.26, 0.5), m.stone, Math.cos(a) * 0.85, 3.37, Math.sin(a) * 0.85));
  }
  g.add(mesh(G.cyl(0.95, 0.95, 0.14, 14, 1.0), m.darkWood, 0, 3.15, 0));
  g.add(mesh(G.cone(1.05, 0.75, 14, 1.0), m.roof, 0, 3.6, 0));
  g.add(mesh(G.box(0.08, 0.3, 0.06, 0.4), m.darkWood, 0, 1.9, 0.79));
  flag(g, owner, 0, 3.95, 0, 1.0);
  return g;
}

function makeTownCenter(owner: number): THREE.Group {
  const m = mats();
  const g = new THREE.Group();
  g.add(mesh(G.box(3.4, 1.8, 3.4, 2.2), m.plaster, 0, 0.9, 0));
  g.add(mesh(G.box(3.46, 0.1, 3.46, 1.0), clothMat(owner), 0, 1.8, 0));
  g.add(mesh(G.cone(2.45, 1.0, 4, 1.4), m.roof, 0, 2.3, 0, 0, Math.PI / 4, 0));
  g.add(mesh(G.cyl(0.75, 0.85, 2.2, 12, 1.6), m.stone, 0, 3.9, 0));
  g.add(mesh(G.cone(1.0, 0.9, 12, 1.2), m.roof, 0, 5.25, 0));
  for (const [x, z] of [
    [-1.6, -1.6],
    [1.6, -1.6],
    [-1.6, 1.6],
    [1.6, 1.6],
  ] as const) {
    g.add(mesh(G.cyl(0.42, 0.48, 2.4, 10, 1.6), m.stone, x, 1.2, z));
    g.add(mesh(G.cone(0.55, 0.7, 10, 1.0), m.roof, x, 2.75, z));
  }
  g.add(mesh(G.box(0.7, 1.0, 0.06, 0.5), m.darkWood, 0, 0.5, 1.73));
  g.add(mesh(G.box(0.3, 0.4, 0.05), m.glass, -1.0, 1.0, 1.72));
  g.add(mesh(G.box(0.3, 0.4, 0.05), m.glass, 1.0, 1.0, 1.72));
  flag(g, owner, 0, 5.7, 0, 1.3);
  return g;
}

export function makeBuildingModel(kind: BuildingKind, owner: number): THREE.Group {
  switch (kind) {
    case 'tc':
      return makeTownCenter(owner);
    case 'house':
      return makeHouse(owner);
    case 'farm':
      return makeFarm();
    case 'storage':
      return makeStorage(owner);
    case 'barracks':
      return makeBarracks(owner);
    case 'archery':
      return makeArchery(owner);
    case 'stable':
      return makeStable(owner);
    case 'tower':
      return makeTower(owner);
  }
}

// ------------------------------------------------------------------ gisements

const oreMat = withDetailNoise(std(0x8d887e, { roughness: 0.95 }), 7, 0.25, 'ore');
const stoneMat = withDetailNoise(std(0xb9b3a7, { roughness: 0.95 }), 6, 0.22, 'stone-res');
const bushMat = withDetailNoise(std(0x4f7a35, { roughness: 0.85 }), 5, 0.2, 'berry-bush');

const rockGeo = (): THREE.BufferGeometry => cached('rock-big', () => clump(1.0, 2, 0, 0.4, 0, 0.25, 2.0, 51, 0.75));
const bushGeo = (): THREE.BufferGeometry =>
  cached(
    'berry-bush',
    () =>
      mergeGeometries([clump(0.36, 2, 0, 0.3, 0, 0.12, 4, 41), clump(0.24, 2, 0.25, 0.22, 0.2, 0.1, 5, 42)]) as THREE.BufferGeometry,
  );

export function makeResourceModel(kind: ResourceKind | 'farm', variant = 0): THREE.Group {
  const m = mats();
  const g = new THREE.Group();
  const rot = (k: number) => (k * 1.7 + variant) % (Math.PI * 2);
  if (kind === 'gold') {
    const big = mesh(rockGeo(), oreMat, 0, 0, 0, 0, rot(1), 0);
    big.scale.set(1.1, 0.8, 1.0);
    g.add(big);
    const side = mesh(rockGeo(), oreMat, -0.75, 0, 0.5, 0, rot(3), 0);
    side.scale.set(0.5, 0.45, 0.5);
    g.add(side);
    const other = mesh(rockGeo(), oreMat, 0.7, 0, -0.55, 0, rot(4), 0);
    other.scale.set(0.4, 0.4, 0.4);
    g.add(other);
    // Pépites assez grosses pour rester dorées à petite taille (icônes de la barre supérieure).
    for (const [x, y, z] of [
      [0.25, 0.8, 0.15],
      [-0.35, 0.7, -0.2],
      [0.55, 0.65, 0.45],
      [-0.1, 0.9, 0.5],
      [0.1, 0.6, -0.55],
    ] as const) {
      g.add(mesh(G.oct(0.26), m.gold, x, y, z, 0.3, rot(5), 0.2));
    }
  } else if (kind === 'stone') {
    const a = mesh(rockGeo(), stoneMat, -0.35, 0, 0.2, 0, rot(1), 0);
    a.scale.set(0.6, 0.55, 0.6);
    const b = mesh(rockGeo(), stoneMat, 0.45, 0, -0.1, 0, rot(2), 0);
    b.scale.set(0.5, 0.5, 0.5);
    const c = mesh(rockGeo(), stoneMat, 0.05, 0, 0.55, 0, rot(3), 0);
    c.scale.set(0.42, 0.4, 0.42);
    g.add(a, b, c);
  } else if (kind === 'tree') {
    // Tas de rondins : ressource « bois », pour la barre supérieure et les coûts.
    const log = G.cyl(0.2, 0.2, 1.3, 10, 1.2);
    for (const [x, y, z] of [
      [0, 0.2, -0.42],
      [0, 0.2, 0],
      [0, 0.2, 0.42],
      [0, 0.564, -0.21],
      [0, 0.564, 0.21],
      [0, 0.928, 0],
    ] as const) {
      g.add(mesh(log, m.bark, x, y, z, 0, 0, Math.PI / 2));
    }
  } else if (kind === 'berry') {
    g.add(mesh(bushGeo(), bushMat, 0, 0, 0, 0, rot(2), 0));
    for (const [x, y, z] of [
      [0.1, 0.55, 0.15],
      [-0.18, 0.42, -0.12],
      [0.28, 0.4, 0.05],
      [-0.05, 0.25, 0.3],
    ] as const) {
      g.add(mesh(G.sphere(0.07, 6, 5), m.berry, x, y, z));
    }
  } else {
    // Ferme : rendu géré par makeBuildingModel.
    g.add(mesh(G.box(0.2, 0.2, 0.2), m.wood, 0, 0.1, 0));
  }
  return g;
}

/** Matériau blanc de référence, utilisé pour le fantôme de construction. */
export function materialsForGhost(): THREE.MeshStandardMaterial {
  return mats().white;
}
