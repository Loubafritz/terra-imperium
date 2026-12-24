// Effets visuels : particules (poussière, copeaux, étincelles) et flèches en vol.
import * as THREE from 'three';

const MAX = 900;

const VERT = /* glsl */ `
attribute float aSize;
attribute float aAlpha;
attribute vec3 aColor;
varying vec3 vColor;
varying float vAlpha;
uniform float uScale;
void main() {
  vColor = aColor;
  vAlpha = aAlpha;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aSize * uScale / max(0.1, -mv.z);
  gl_Position = projectionMatrix * mv;
}`;

const FRAG = /* glsl */ `
uniform sampler2D map;
varying vec3 vColor;
varying float vAlpha;
void main() {
  vec4 t = texture2D(map, gl_PointCoord);
  float a = t.a * vAlpha;
  if (a < 0.02) discard;
  gl_FragColor = vec4(vColor, a);
}`;

export class Particles {
  private readonly pos = new Float32Array(MAX * 3);
  private readonly col = new Float32Array(MAX * 3);
  private readonly size = new Float32Array(MAX);
  private readonly alpha = new Float32Array(MAX);
  private readonly vel = new Float32Array(MAX * 3);
  private readonly life = new Float32Array(MAX);
  private readonly total = new Float32Array(MAX);
  private readonly grav = new Float32Array(MAX);
  private readonly baseSize = new Float32Array(MAX);
  private readonly points: THREE.Points;
  private readonly geo = new THREE.BufferGeometry();
  private cursor = 0;
  private readonly tmp = new THREE.Color();

  constructor(scene: THREE.Scene, dot: THREE.Texture) {
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3));
    this.geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    this.geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1));
    const mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: dot }, uScale: { value: 520 } },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
    });
    this.points = new THREE.Points(this.geo, mat);
    this.points.frustumCulled = false;
    scene.add(this.points);
  }

  /** Émet un nuage de particules en un point. */
  burst(
    x: number,
    y: number,
    z: number,
    count: number,
    color: number,
    opts: { speed?: number; life?: number; size?: number; grav?: number; up?: number } = {},
  ): void {
    const speed = opts.speed ?? 2;
    const life = opts.life ?? 0.8;
    const size = opts.size ?? 0.25;
    const grav = opts.grav ?? 5;
    const up = opts.up ?? 0.5;
    this.tmp.setHex(color);
    for (let n = 0; n < count; n++) {
      const i = this.cursor;
      this.cursor = (this.cursor + 1) % MAX;
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.4 + Math.random() * 0.8);
      this.pos[i * 3] = x + (Math.random() - 0.5) * 0.2;
      this.pos[i * 3 + 1] = y + 0.1;
      this.pos[i * 3 + 2] = z + (Math.random() - 0.5) * 0.2;
      this.vel[i * 3] = Math.cos(a) * s;
      this.vel[i * 3 + 1] = (up + Math.random()) * s;
      this.vel[i * 3 + 2] = Math.sin(a) * s;
      this.col[i * 3] = this.tmp.r;
      this.col[i * 3 + 1] = this.tmp.g;
      this.col[i * 3 + 2] = this.tmp.b;
      this.life[i] = life * (0.7 + Math.random() * 0.5);
      this.total[i] = this.life[i];
      this.grav[i] = grav;
      this.baseSize[i] = size * (0.7 + Math.random() * 0.6);
    }
  }

  update(dt: number): void {
    for (let i = 0; i < MAX; i++) {
      if (this.life[i] <= 0) {
        this.alpha[i] = 0;
        continue;
      }
      this.life[i] -= dt;
      const t = Math.max(0, this.life[i] / this.total[i]);
      this.vel[i * 3 + 1] -= this.grav[i] * dt;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      this.alpha[i] = t;
      this.size[i] = this.baseSize[i] * (1 + (1 - t) * 0.6);
      if (this.pos[i * 3 + 1] < -2) this.life[i] = 0;
    }
    this.geo.getAttribute('position').needsUpdate = true;
    this.geo.getAttribute('aColor').needsUpdate = true;
    this.geo.getAttribute('aSize').needsUpdate = true;
    this.geo.getAttribute('aAlpha').needsUpdate = true;
  }
}

interface Arrow {
  group: THREE.Group;
  x0: number;
  y0: number;
  z0: number;
  x1: number;
  y1: number;
  z1: number;
  t: number;
  dur: number;
  active: boolean;
}

export class Arrows {
  private readonly pool: Arrow[] = [];
  private readonly scene: THREE.Scene;
  private readonly shaft = new THREE.BoxGeometry(0.03, 0.03, 0.7);
  private readonly tip = new THREE.ConeGeometry(0.05, 0.14, 5);
  private readonly shaftMat = new THREE.MeshStandardMaterial({ color: 0xc9a46a, roughness: 0.8 });
  private readonly tipMat = new THREE.MeshStandardMaterial({ color: 0xbfc6cc, metalness: 0.8, roughness: 0.3 });

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  spawn(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): void {
    let a = this.pool.find((p) => !p.active);
    if (!a) {
      const group = new THREE.Group();
      const s = new THREE.Mesh(this.shaft, this.shaftMat);
      const t = new THREE.Mesh(this.tip, this.tipMat);
      t.rotation.x = Math.PI / 2;
      t.position.z = 0.4;
      group.add(s, t);
      a = { group, x0, y0, z0, x1, y1, z1, t: 0, dur: 0.45, active: true };
      this.pool.push(a);
      this.scene.add(group);
    }
    Object.assign(a, { x0, y0, z0, x1, y1, z1, t: 0, dur: 0.45, active: true });
    a.group.visible = true;
  }

  update(dt: number): void {
    for (const a of this.pool) {
      if (!a.active) continue;
      a.t += dt / a.dur;
      if (a.t >= 1) {
        a.active = false;
        a.group.visible = false;
        continue;
      }
      const t = a.t;
      const x = a.x0 + (a.x1 - a.x0) * t;
      const z = a.z0 + (a.z1 - a.z0) * t;
      const y = a.y0 + (a.y1 - a.y0) * t + Math.sin(Math.PI * t) * 0.8;
      a.group.position.set(x, y, z);
      a.group.lookAt(a.x1, a.y1 + (a.y1 - a.y0) * 0.0, a.z1);
    }
  }
}
