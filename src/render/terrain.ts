// Terrain (maillage à partir des hauteurs de la carte), couches de sol mélangées, eau et brouillard de guerre.
import * as THREE from 'three';
import { WATER_LEVEL } from '../game/data';
import { valueNoise } from '../game/rng';
import type { World } from '../game/world';
import { getTextures } from './textures';

export interface TerrainBundle {
  mesh: THREE.Mesh;
  water: THREE.Mesh;
  waterTime: { value: number };
  waterNormal: THREE.Texture;
  fogTex: THREE.DataTexture;
  fogData: Uint8Array;
  fogVersion: number;
  /** Libère la géométrie, les matériaux et les textures de données (au changement de partie). */
  dispose(): void;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Transition douce (smoothstep) entre a et b. */
const ramp = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

export function buildTerrain(world: World): TerrainBundle {
  const W = world.W;
  const H = world.H;
  const VW = W + 1;
  const heights = world.map.heights;
  const count = VW * (H + 1);

  const positions = new Float32Array(count * 3);
  const uvs = new Float32Array(count * 2);
  for (let j = 0; j <= H; j++) {
    for (let i = 0; i <= W; i++) {
      const v = j * VW + i;
      positions[v * 3] = i;
      positions[v * 3 + 1] = heights[v];
      positions[v * 3 + 2] = j;
      uvs[v * 2] = i / W;
      uvs[v * 2 + 1] = j / H;
    }
  }
  const indices = new Uint32Array(W * H * 6);
  let k = 0;
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const a = j * VW + i;
      const b = a + 1;
      const c = a + VW;
      const d = c + 1;
      indices[k++] = a;
      indices[k++] = c;
      indices[k++] = b;
      indices[k++] = b;
      indices[k++] = c;
      indices[k++] = d;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeVertexNormals();

  // Poids des couches de sol par sommet : x = terre sèche, y = roche, z = sable, w = boue.
  // L'herbe occupe le reste. Les couches se mélangent en pixel shader, sans frontières nettes.
  const normal = geo.getAttribute('normal') as THREE.BufferAttribute;
  const splat = new Float32Array(count * 4);
  const seed = world.map.seed;
  for (let j = 0; j <= H; j++) {
    for (let i = 0; i <= W; i++) {
      const v = j * VW + i;
      const h = heights[v];
      const slope = 1 - normal.getY(v);
      const n = valueNoise(i * 0.13, j * 0.13, seed + 5);
      const big = valueNoise(i * 0.045, j * 0.045, seed + 17);
      const shore = 1 - ramp(WATER_LEVEL, WATER_LEVEL + 0.9, h);
      const rock = clamp01(ramp(0.34, 0.6, slope) + ramp(6.5, 9, h) * 0.7);
      const dry = clamp01(ramp(0.56, 0.8, big) * 0.7 + ramp(0.1, 0.3, slope) * 0.25) * (1 - rock * 0.8);
      const sand = shore * (1 - rock * 0.8);
      const mud = (1 - ramp(WATER_LEVEL, WATER_LEVEL + 0.35, h)) * ramp(0.42, 0.62, n) * (1 - rock);
      splat[v * 4] = dry;
      splat[v * 4 + 1] = rock;
      splat[v * 4 + 2] = sand;
      splat[v * 4 + 3] = mud;
    }
  }
  geo.setAttribute('aSplat', new THREE.BufferAttribute(splat, 4));

  // Brouillard de guerre : une texel par tuile assombrit le terrain non visible.
  const fogData = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) fogData[i * 4 + 3] = 255;
  const fogTex = new THREE.DataTexture(fogData, W, H, THREE.RGBAFormat);
  fogTex.magFilter = THREE.LinearFilter;
  fogTex.minFilter = THREE.LinearFilter;
  fogTex.generateMipmaps = false;
  fogTex.wrapS = THREE.ClampToEdgeWrapping;
  fogTex.wrapT = THREE.ClampToEdgeWrapping;
  fogTex.needsUpdate = true;

  const tex = getTextures();
  const material = new THREE.MeshStandardMaterial({ roughness: 0.92, metalness: 0, envMapIntensity: 0.6 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uFog = { value: fogTex };
    shader.uniforms.uGrass = { value: tex.grass };
    shader.uniforms.uDry = { value: tex.dry };
    shader.uniforms.uRock = { value: tex.rock };
    shader.uniforms.uSand = { value: tex.sand };
    shader.uniforms.uMud = { value: tex.mud };
    shader.uniforms.uMacro = { value: tex.macro };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec4 aSplat;
        varying vec4 vSplat;
        varying vec2 vFogUv;
        varying vec2 vTerrXZ;
        varying vec2 vMapUv;`,
      )
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
        vFogUv = uv;
        vMapUv = uv;
        vSplat = aSplat;
        vTerrXZ = position.xz;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uFog;
        uniform sampler2D uGrass;
        uniform sampler2D uDry;
        uniform sampler2D uRock;
        uniform sampler2D uSand;
        uniform sampler2D uMud;
        uniform sampler2D uMacro;
        varying vec4 vSplat;
        varying vec2 vFogUv;
        varying vec2 vTerrXZ;
        varying vec2 vMapUv;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec2 tuv = vTerrXZ / 6.0;
        vec3 cG = texture2D(uGrass, tuv).rgb;
        vec3 cD = texture2D(uDry, tuv * 1.3 + 0.37).rgb;
        vec3 cR = texture2D(uRock, tuv * 1.1).rgb;
        vec3 cS = texture2D(uSand, tuv * 1.5).rgb;
        vec3 cM = texture2D(uMud, tuv * 1.2).rgb;
        vec4 w = clamp(vSplat, 0.0, 1.0);
        float sum = w.x + w.y + w.z + w.w;
        if (sum > 1.0) w /= sum;
        float wg = max(0.0, 1.0 - (w.x + w.y + w.z + w.w));
        vec3 alb = cG * wg + cD * w.x + cR * w.y + cS * w.z + cM * w.w;
        alb *= mix(0.8, 1.14, texture2D(uMacro, vMapUv).r);
        diffuseColor.rgb = alb * texture2D(uFog, vFogUv).r;`,
      );
  };
  material.customProgramCacheKey = () => 'terrain-layers-v2';

  const mesh = new THREE.Mesh(geo, material);
  mesh.receiveShadow = true;
  mesh.castShadow = false;

  // Eau : surface animée (vagues, normales qui défilent), couleur selon la profondeur, écume au bord.
  const depthData = new Uint8Array(count * 4);
  for (let v = 0; v < count; v++) {
    const d = Math.round(clamp01((WATER_LEVEL - heights[v]) / 1.4) * 255);
    depthData[v * 4] = d;
    depthData[v * 4 + 1] = d;
    depthData[v * 4 + 2] = d;
    depthData[v * 4 + 3] = 255;
  }
  const depthTex = new THREE.DataTexture(depthData, VW, H + 1, THREE.RGBAFormat);
  depthTex.magFilter = THREE.LinearFilter;
  depthTex.minFilter = THREE.LinearFilter;
  depthTex.generateMipmaps = false;
  depthTex.wrapS = THREE.ClampToEdgeWrapping;
  depthTex.wrapT = THREE.ClampToEdgeWrapping;
  depthTex.needsUpdate = true;

  const waterTime = { value: 0 };
  tex.waterN.repeat.set(W / 10, H / 10);
  const waterGeo = new THREE.PlaneGeometry(W, H, 90, 90);
  waterGeo.rotateX(-Math.PI / 2);
  waterGeo.translate(W / 2, WATER_LEVEL, H / 2);
  const waterMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.04,
    metalness: 0,
    transparent: true,
    opacity: 0.94,
    normalMap: tex.waterN,
    normalScale: new THREE.Vector2(0.45, 0.45),
    envMapIntensity: 1.1,
  });
  waterMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = waterTime;
    shader.uniforms.uDepth = { value: depthTex };
    shader.uniforms.uFoam = { value: tex.foam };
    shader.uniforms.uMapSize = { value: new THREE.Vector2(VW, H + 1) };
    shader.uniforms.uDeep = { value: new THREE.Color(0x12506a) };
    shader.uniforms.uShallow = { value: new THREE.Color(0x3f8f8c) };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nvarying vec2 vWorldXZ;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        transformed.y += sin(position.x * 0.55 + uTime * 1.3) * 0.03 + cos(position.z * 0.7 + uTime * 0.9) * 0.025;
        vWorldXZ = position.xz;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform sampler2D uDepth;
        uniform sampler2D uFoam;
        uniform vec2 uMapSize;
        uniform vec3 uDeep;
        uniform vec3 uShallow;
        varying vec2 vWorldXZ;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float depth = texture2D(uDepth, (vWorldXZ + 0.5) / uMapSize).r;
        diffuseColor.rgb = mix(uShallow, uDeep, smoothstep(0.04, 0.5, depth));
        float f1 = texture2D(uFoam, vWorldXZ * 0.11 + vec2(uTime * 0.02, -uTime * 0.013)).r;
        float f2 = texture2D(uFoam, vWorldXZ * 0.31 - vec2(uTime * 0.03, uTime * 0.021)).r;
        float shore = 1.0 - smoothstep(0.0, 0.2, depth);
        float foam = shore * smoothstep(0.52, 0.78, f1 * 0.6 + f2 * 0.5);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.9, 0.94, 0.95), foam * 0.85);`,
      );
  };
  waterMat.customProgramCacheKey = () => 'water-v2';
  const water = new THREE.Mesh(waterGeo, waterMat);
  water.receiveShadow = false;

  const dispose = () => {
    geo.dispose();
    waterGeo.dispose();
    material.dispose();
    waterMat.dispose();
    fogTex.dispose();
    depthTex.dispose();
  };
  return { mesh, water, waterTime, waterNormal: tex.waterN, fogTex, fogData, fogVersion: -1, dispose };
}

/** Recopie le brouillard du monde dans la texture (uniquement si le brouillard a changé). */
export function updateFogTexture(bundle: TerrainBundle, world: World): void {
  if (bundle.fogVersion === world.fogVersion) return;
  bundle.fogVersion = world.fogVersion;
  const data = bundle.fogData;
  const fog = world.fog;
  for (let i = 0; i < fog.length; i++) {
    const v = fog[i] === 2 ? 255 : fog[i] === 1 ? 120 : 16;
    data[i * 4] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
  }
  bundle.fogTex.needsUpdate = true;
}
