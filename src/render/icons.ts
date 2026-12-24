// Icônes de l'interface : chaque unité ou bâtiment est rendu en 3D hors écran, puis converti en image.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { makeBuildingModel, makeResourceModel, makeUnitRig } from './models';
import { UNIT_SCALE } from './engine';
import type { BuildingKind, UnitKind } from '../game/types';

export interface IconItem {
  key: string;
  kind: UnitKind | BuildingKind | 'berry' | 'gold' | 'stone' | 'tree';
  type: 'unit' | 'building' | 'resource';
}

/** Rend les icônes et renvoie une image PNG (data URL) pour chaque clé. */
export function renderIcons(items: IconItem[], size = 96): Map<string, string> {
  const out = new Map<string, string>();
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(size, size, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  // Éclairage d'environnement : reflets doux sur le métal, l'or et le verre, comme dans la partie.
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(new RoomEnvironment(), 0.04);
  pmrem.dispose();
  scene.environment = env.texture;
  scene.add(new THREE.HemisphereLight(0xffffff, 0x445533, 0.5));
  const sun = new THREE.DirectionalLight(0xfff4e0, 2.2);
  sun.position.set(3, 5, 4);
  scene.add(sun);
  const cam = new THREE.PerspectiveCamera(28, 1, 0.1, 100);
  // Direction de vue fixe, en trois quarts par-dessus : on voit le volume de chaque modèle.
  const view = new THREE.Vector3(1.0, 0.75, 1.25).normalize();

  for (const item of items) {
    let root: THREE.Object3D;
    if (item.type === 'unit') {
      root = makeUnitRig(item.kind as UnitKind, 0).root;
      root.scale.setScalar(UNIT_SCALE);
    } else if (item.type === 'building') {
      root = makeBuildingModel(item.kind as BuildingKind, 0);
    } else {
      root = makeResourceModel(item.kind as 'gold' | 'stone' | 'berry' | 'tree', 0);
    }
    scene.add(root);
    const box = new THREE.Box3().setFromObject(root);
    const c = box.getCenter(new THREE.Vector3());
    // Sphère englobante : à cette distance, le modèle entier tient dans le cadre, quelle que soit sa forme.
    const radius = box.getSize(new THREE.Vector3()).length() * 0.5;
    const dist = (radius / Math.sin(((cam.fov / 2) * Math.PI) / 180)) * 1.02;
    cam.position.copy(c).addScaledVector(view, dist);
    cam.lookAt(c);
    renderer.render(scene, cam);
    out.set(item.key, canvas.toDataURL('image/png'));
    scene.remove(root);
  }
  env.dispose();
  renderer.dispose();
  return out;
}
