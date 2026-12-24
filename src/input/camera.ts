// Caméra de type RTS : déplacement, zoom, rotation et défilement sur les bords de l'écran.
import * as THREE from 'three';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export class CameraRig {
  /** Point visé sur le sol (coordonnées de la carte). */
  readonly focus = new THREE.Vector2();
  yaw = Math.PI * 0.25;
  readonly pitch = 0.92;
  dist = 50;
  private targetDist = 50;
  private readonly offset = new THREE.Vector3();
  private readonly mapW: number;
  private readonly mapH: number;

  constructor(mapW: number, mapH: number) {
    this.mapW = mapW;
    this.mapH = mapH;
  }

  setFocus(x: number, y: number): void {
    this.focus.set(clamp(x, 2, this.mapW - 2), clamp(y, 2, this.mapH - 2));
  }

  zoom(steps: number): void {
    this.targetDist = clamp(this.targetDist * Math.pow(1.12, steps), 14, 95);
  }

  rotate(delta: number): void {
    this.yaw += delta;
  }

  /** Déplace le point visé en coordonnées écran : `right` vers la droite, `forward` vers le haut. */
  pan(right: number, forward: number): void {
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    const rx = Math.cos(this.yaw);
    const rz = -Math.sin(this.yaw);
    this.setFocus(this.focus.x + rx * right + fx * forward, this.focus.y + rz * right + fz * forward);
  }

  /** Mise à jour par image : mouvement clavier/bords et lissage du zoom. */
  update(dt: number, keyPan: { right: number; forward: number }, edgePan: { right: number; forward: number }): void {
    const speed = this.dist * 0.9 * dt;
    const right = (keyPan.right + edgePan.right) * speed;
    const forward = (keyPan.forward + edgePan.forward) * speed;
    if (right !== 0 || forward !== 0) this.pan(right, forward);
    this.dist += (this.targetDist - this.dist) * Math.min(1, dt * 10);
  }

  /** Positionne la caméra de la scène par rapport au point visé. */
  apply(camera: THREE.PerspectiveCamera, groundHeight: (x: number, y: number) => number): void {
    const cp = Math.cos(this.pitch);
    const sp = Math.sin(this.pitch);
    this.offset.set(Math.sin(this.yaw) * cp, sp, Math.cos(this.yaw) * cp).multiplyScalar(this.dist);
    const h = groundHeight(this.focus.x, this.focus.y);
    camera.position.set(this.focus.x + this.offset.x, h + this.offset.y, this.focus.y + this.offset.z);
    camera.lookAt(this.focus.x, h, this.focus.y);
  }
}
