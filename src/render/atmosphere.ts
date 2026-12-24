// Ciel physique (modèle de Preetham), soleil et éclairage d'ambiance par carte d'environnement.
import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';

/** Direction vers le soleil : lumière de fin de matinée, légèrement chaude. */
export const SUN_DIRECTION = new THREE.Vector3(0.58, 0.6, 0.42).normalize();

/** Dôme de ciel : bleu atmosphérique, halo solaire et horizon voilé. */
export function createSky(): Sky {
  const sky = new Sky();
  sky.scale.setScalar(450000);
  sky.frustumCulled = false;
  const u = sky.material.uniforms;
  u.sunPosition.value.copy(SUN_DIRECTION);
  // Air plus pur qu'à la valeur par défaut : bleu plus franc, horizon moins laiteux.
  u.turbidity.value = 1.6;
  u.rayleigh.value = 1.6;
  u.mieCoefficient.value = 0.003;
  u.mieDirectionalG.value = 0.8;
  return sky;
}

/** Carte d'environnement dérivée du ciel : reflets naturels sur l'eau, les métaux et les toits. */
export function buildEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const scene = new THREE.Scene();
  scene.add(createSky());
  // Sans flou (sigma 0) : le flou gaussien produisait des NaN sur ce ciel, rendus en noir.
  const target = pmrem.fromScene(scene, 0, 1, 2000);
  pmrem.dispose();
  return target.texture;
}
