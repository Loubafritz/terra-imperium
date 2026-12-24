// Végétation et décor : arbres, rochers, buissons et touffes d'herbe, rendus en instances (InstancedMesh).
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { WATER_LEVEL } from '../game/data';
import type { DecorSpawn } from '../game/types';
import type { World } from '../game/world';
import { bakeBottomAO, clump, cylinderUV, roughen, withDetailNoise } from './procgeo';
import { getTextures } from './textures';

/** Temps partagé par les effets de vent (herbe). */
export const windTime = { value: 0 };

const PINE_TINTS = [0x2f5f36, 0x37693d, 0x284f33, 0x3a6e3c];
const BROAD_TINTS = [0x5f8f3c, 0x6e9d45, 0x52803a, 0x7a9f4c];
const ROCK_TINTS = [0xffffff, 0xe6e0d6, 0xd3ccc0, 0xf1eee8];
const FLOWER_TINTS = [0xf2e6a0, 0xf0a7c0, 0xffffff, 0xc7a4f0, 0xf6c35a];
const GRASS_TINTS = [0xffffff, 0xd9d68a, 0xb7c46a, 0xa9b65c, 0xe0c27a];

/** Valeur pseudo-aléatoire stable à partir d'un nombre (variations reproductibles). */
function hash(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/** Conifère : trois étages de cônes irréguliers, plus sombres vers le bas. */
function pineCrown(): THREE.BufferGeometry {
  const tiers = [
    { r: 1.0, h: 1.6, y: 1.25, seed: 3 },
    { r: 0.78, h: 1.35, y: 2.0, seed: 5 },
    { r: 0.5, h: 1.05, y: 2.7, seed: 7 },
  ].map(({ r, h, y, seed }) => {
    const g = new THREE.ConeGeometry(r, h, 10, 3, false);
    g.deleteAttribute('uv');
    const m = mergeVertices(g);
    roughen(m, 0.09, 3.2, seed);
    m.translate(0, y, 0);
    return m;
  });
  const merged = mergeGeometries(tiers) as THREE.BufferGeometry;
  bakeBottomAO(merged, 0.5, 1.0, 1.0, 3.4);
  return merged;
}

/** Feuillu : cinq masses végétales irrégulières (plus une silhouette que des boules), avec occlusion en bas. */
function broadCrown(): THREE.BufferGeometry {
  const parts = [
    clump(1.0, 2, 0, 2.1, 0, 0.22, 2.4, 11, 0.9),
    clump(0.72, 2, 0.42, 1.92, 0.24, 0.2, 2.8, 12, 0.9),
    clump(0.66, 2, -0.38, 1.95, -0.28, 0.2, 2.6, 13, 0.9),
    clump(0.58, 2, 0.06, 2.95, 0.04, 0.18, 3.0, 14, 0.85),
    clump(0.5, 2, -0.5, 1.6, 0.36, 0.16, 3.2, 15, 0.85),
  ];
  const merged = mergeGeometries(parts) as THREE.BufferGeometry;
  bakeBottomAO(merged, 0.5, 1.0, 1.0, 3.2);
  return merged;
}

/** Tronc effilé, écorce à l'échelle réelle. */
function trunkGeometry(): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(0.07, 0.12, 1.7, 7);
  cylinderUV(g, 0.1, 1.7, 1.2);
  return g.translate(0, 0.85, 0);
}

/** Touffe d'herbe : deux cartes croisées, découpées par alpha. */
function grassGeometry(): THREE.BufferGeometry {
  const card = new THREE.PlaneGeometry(0.55, 0.5).translate(0, 0.25, 0);
  const cross = new THREE.PlaneGeometry(0.55, 0.5).translate(0, 0.25, 0).rotateY(Math.PI / 2);
  return mergeGeometries([card, cross]) as THREE.BufferGeometry;
}

function grassMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: getTextures().card,
    alphaTest: 0.45,
    side: THREE.DoubleSide,
    roughness: 0.9,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWind = windTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uWind;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec3 gp = instanceMatrix[3].xyz;
        float gust = sin(uWind * 1.7 + gp.x * 0.9 + gp.z * 0.6) * 0.07 + sin(uWind * 3.3 + gp.z * 1.7) * 0.03;
        transformed.x += gust * uv.y;
        transformed.z += gust * 0.5 * uv.y;`,
      );
  };
  mat.customProgramCacheKey = () => 'grass-wind-v1';
  return mat;
}

interface Species {
  trunk: THREE.InstancedMesh;
  crown: THREE.InstancedMesh;
  index: Map<number, number>;
}

export class Scenery {
  private readonly group = new THREE.Group();
  private readonly decorGroup = new THREE.Group();
  private readonly grassGroup = new THREE.Group();
  private species: Species[] = [];
  private grass: THREE.InstancedMesh | null = null;
  private readonly dummy = new THREE.Object3D();
  private readonly hidden = new THREE.Matrix4().makeScale(0, 0, 0);
  private readonly trunkGeo = trunkGeometry();
  private readonly trunkMat = new THREE.MeshStandardMaterial({ map: getTextures().bark, roughness: 0.95 });
  private readonly crownGeo: THREE.BufferGeometry[] = [pineCrown(), broadCrown()];
  private readonly crownMats: THREE.MeshStandardMaterial[] = [
    withDetailNoise(new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.85, envMapIntensity: 0.5 }), 6, 0.16, 'pine'),
    withDetailNoise(new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.85, envMapIntensity: 0.5 }), 4.5, 0.2, 'broad'),
  ];
  private readonly grassGeo = grassGeometry();
  private readonly grassMat = grassMaterial();

  constructor(scene: THREE.Scene) {
    scene.add(this.group, this.decorGroup, this.grassGroup);
  }

  /** Crée les arbres du monde (une espèce par variante). */
  buildTrees(world: World): void {
    this.clearTrees();
    const trees = Array.from(world.entities.values()).filter((e) => e.kind === 'tree');
    for (let s = 0; s < 2; s++) {
      const list = trees.filter((t) => t.variant === s);
      const capacity = Math.max(1, list.length);
      const trunk = new THREE.InstancedMesh(this.trunkGeo, this.trunkMat, capacity);
      const crown = new THREE.InstancedMesh(this.crownGeo[s], this.crownMats[s], capacity);
      trunk.castShadow = true;
      trunk.receiveShadow = true;
      crown.castShadow = true;
      crown.receiveShadow = true;
      const index = new Map<number, number>();
      const tints = s === 0 ? PINE_TINTS : BROAD_TINTS;
      const color = new THREE.Color();
      list.forEach((t, i) => {
        index.set(t.id, i);
        const r = hash(t.id * 1.13);
        const sc = s === 0 ? 0.9 + r * 0.4 : 0.85 + r * 0.45;
        this.dummy.position.set(t.x, world.heightAt(t.x, t.y) - 0.03, t.y);
        this.dummy.rotation.set(0, hash(t.id * 2.7) * Math.PI * 2, 0);
        this.dummy.scale.set(sc, sc * (0.92 + r * 0.2), sc);
        this.dummy.updateMatrix();
        trunk.setMatrixAt(i, this.dummy.matrix);
        crown.setMatrixAt(i, this.dummy.matrix);
        color.setHex(tints[Math.floor(hash(t.id * 5.1) * tints.length)]);
        crown.setColorAt(i, color);
      });
      trunk.count = list.length;
      crown.count = list.length;
      trunk.instanceMatrix.needsUpdate = true;
      crown.instanceMatrix.needsUpdate = true;
      if (crown.instanceColor) crown.instanceColor.needsUpdate = true;
      this.group.add(trunk, crown);
      this.species.push({ trunk, crown, index });
    }
  }

  /** Fait disparaître un arbre abattu. */
  hideTree(id: number): void {
    for (const sp of this.species) {
      const i = sp.index.get(id);
      if (i === undefined) continue;
      sp.trunk.setMatrixAt(i, this.hidden);
      sp.crown.setMatrixAt(i, this.hidden);
      sp.trunk.instanceMatrix.needsUpdate = true;
      sp.crown.instanceMatrix.needsUpdate = true;
      sp.index.delete(id);
      return;
    }
  }

  /** Rochers, buissons et fleurs décoratifs (non bloquants, sans logique de jeu). */
  buildDecor(world: World, decor: DecorSpawn[]): void {
    this.decorGroup.clear();
    const rocks = decor.filter((d) => d.type === 0);
    const bushes = decor.filter((d) => d.type === 1);
    const flowers = decor.filter((d) => d.type === 2);

    const rockGeo = clump(0.42, 2, 0, 0.1, 0, 0.16, 2.6, 21, 0.65);
    bakeBottomAO(rockGeo, 0.45, 1.0, 0, 0.5);
    const rockMat = withDetailNoise(new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.95 }), 6, 0.22, 'rock');

    const bushGeo = mergeGeometries([
      clump(0.36, 2, 0, 0.26, 0, 0.12, 4, 31),
      clump(0.24, 2, 0.22, 0.2, 0.12, 0.1, 5, 32),
    ]) as THREE.BufferGeometry;
    bakeBottomAO(bushGeo, 0.5, 1.0, 0, 0.7);
    const bushMat = withDetailNoise(new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.85 }), 5, 0.2, 'bush');

    const flowerGeo = new THREE.SphereGeometry(0.07, 6, 5).translate(0, 0.08, 0);
    const flowerMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7 });

    const put = (list: DecorSpawn[], geo: THREE.BufferGeometry, mat: THREE.Material, tints: number[], sy: number, lift: number, cast: boolean) => {
      if (list.length === 0) return;
      const im = new THREE.InstancedMesh(geo, mat, list.length);
      im.castShadow = cast;
      im.receiveShadow = true;
      const color = new THREE.Color();
      list.forEach((d, i) => {
        this.dummy.position.set(d.x, world.heightAt(d.x, d.y) + lift * d.s, d.y);
        this.dummy.rotation.set(0, d.r, 0);
        this.dummy.scale.set(d.s, d.s * sy, d.s);
        this.dummy.updateMatrix();
        im.setMatrixAt(i, this.dummy.matrix);
        color.setHex(tints[Math.floor(hash(d.x * 7 + d.y) * tints.length)]);
        im.setColorAt(i, color);
      });
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      this.decorGroup.add(im);
    };
    put(rocks, rockGeo, rockMat, ROCK_TINTS, 0.7, -0.02, true);
    put(bushes, bushGeo, bushMat, BROAD_TINTS, 1, 0, true);
    put(flowers, flowerGeo, flowerMat, FLOWER_TINTS, 1, 0, false);
  }

  /** Touffes d'herbe sur les prairies : quelques brins par tuile, avec un léger vent. */
  buildGrass(world: World): void {
    if (this.grass) {
      this.grassGroup.remove(this.grass);
      this.grass.dispose();
      this.grass = null;
    }
    const W = world.W;
    const H = world.H;
    const VW = W + 1;
    const hs = world.map.heights;
    const spots: number[] = [];
    for (let j = 0; j < H; j++) {
      for (let i = 0; i < W; i++) {
        const v = j * VW + i;
        const a = hs[v];
        const b = hs[v + 1];
        const c = hs[v + VW];
        const d = hs[v + VW + 1];
        const lo = Math.min(a, b, c, d);
        const hi = Math.max(a, b, c, d);
        const mean = (a + b + c + d) / 4;
        if (mean < WATER_LEVEL + 0.35 || mean > 6.5 || hi - lo > 0.6) continue;
        for (let k = 0; k < 3; k++) spots.push(i + hash(v * 3.1 + k * 17.7), j + hash(v * 5.3 + k * 9.1));
      }
    }
    const count = spots.length / 2;
    const im = new THREE.InstancedMesh(this.grassGeo, this.grassMat, Math.max(1, count));
    im.count = count;
    im.receiveShadow = true;
    const color = new THREE.Color();
    for (let n = 0; n < count; n++) {
      const x = spots[n * 2];
      const y = spots[n * 2 + 1];
      const r = hash(x * 13.7 + y * 3.3);
      const s = 0.75 + r * 0.7;
      this.dummy.position.set(x, world.heightAt(x, y) - 0.02, y);
      this.dummy.rotation.set(0, hash(x * 7.1 + y) * Math.PI * 2, 0);
      this.dummy.scale.set(s, s * (0.8 + r * 0.5), s);
      this.dummy.updateMatrix();
      im.setMatrixAt(n, this.dummy.matrix);
      color.setHex(GRASS_TINTS[Math.floor(hash(x * 2.9 + y * 5.7) * GRASS_TINTS.length)]);
      im.setColorAt(n, color);
    }
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    this.grassGroup.add(im);
    this.grass = im;
  }

  private clearTrees(): void {
    for (const sp of this.species) {
      this.group.remove(sp.trunk, sp.crown);
      sp.trunk.dispose();
      sp.crown.dispose();
    }
    this.species = [];
  }
}
