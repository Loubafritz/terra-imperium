// Mini-carte : terrain, brouillard, bâtiments et unités visibles. Clic gauche : déplacer la caméra.
// Clic droit : envoyer les unités sélectionnées au point visé.
import type { Session } from '../app/session';
import { AI, GAIA, PLAYER } from '../game/types';

const CANVAS_PX = 240;
const WATER: [number, number, number] = [28, 70, 108];

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

export class Minimap {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly terrain: HTMLCanvasElement;
  private readonly tctx: CanvasRenderingContext2D;
  private session: Session | null = null;
  private image: ImageData | null = null;
  private terrainAcc = 0;
  private overlayAcc = 0;
  private dragging = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
    this.terrain = document.createElement('canvas');
    this.tctx = this.terrain.getContext('2d') as CanvasRenderingContext2D;
    this.bindInput();
  }

  /** Associe la mini-carte à une partie (ou la détache avec `null`). */
  attach(session: Session | null): void {
    this.session = session;
    if (!session) {
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      return;
    }
    const { W, H } = session.world;
    this.canvas.width = CANVAS_PX;
    this.canvas.height = Math.round((CANVAS_PX * H) / W);
    this.terrain.width = W;
    this.terrain.height = H;
    this.image = this.tctx.createImageData(W, H);
    this.drawTerrain();
    this.drawOverlay();
  }

  /** Mise à jour cadencée : le terrain (brouillard) toutes les 0,5 s, les repères toutes les 0,1 s. */
  update(dt: number): void {
    if (!this.session) return;
    this.terrainAcc += dt;
    this.overlayAcc += dt;
    if (this.terrainAcc >= 0.5) {
      this.terrainAcc = 0;
      this.drawTerrain();
    }
    if (this.overlayAcc >= 0.1) {
      this.overlayAcc = 0;
      this.drawOverlay();
    }
  }

  private bindInput(): void {
    const c = this.canvas;
    c.addEventListener('pointerdown', (ev) => {
      const s = this.session;
      if (!s) return;
      const p = this.toMap(ev);
      if (ev.button === 2) {
        s.moveSelectedTo(p.x, p.y);
        return;
      }
      if (ev.button !== 0) return;
      this.dragging = true;
      c.setPointerCapture(ev.pointerId);
      s.rig.setFocus(p.x, p.y);
    });
    c.addEventListener('pointermove', (ev) => {
      const s = this.session;
      if (!s || !this.dragging) return;
      const p = this.toMap(ev);
      s.rig.setFocus(p.x, p.y);
    });
    const stop = () => {
      this.dragging = false;
    };
    c.addEventListener('pointerup', stop);
    c.addEventListener('pointercancel', stop);
    c.addEventListener('contextmenu', (ev) => ev.preventDefault());
  }

  private toMap(ev: MouseEvent): { x: number; y: number } {
    const s = this.session as Session;
    const r = this.canvas.getBoundingClientRect();
    return {
      x: ((ev.clientX - r.left) / r.width) * s.world.W,
      y: ((ev.clientY - r.top) / r.height) * s.world.H,
    };
  }

  private drawTerrain(): void {
    const s = this.session;
    const image = this.image;
    if (!s || !image) return;
    const w = s.world;
    const W = w.W;
    const H = w.H;
    const VW = W + 1;
    const h = w.map.heights;
    const water = w.map.water;
    const fog = w.fog;
    const data = image.data;
    for (let j = 0; j < H; j++) {
      for (let i = 0; i < W; i++) {
        const t = j * W + i;
        const k = t * 4;
        let r: number;
        let g: number;
        let b: number;
        if (water[t]) {
          [r, g, b] = WATER;
        } else {
          const avg = (h[j * VW + i] + h[j * VW + i + 1] + h[(j + 1) * VW + i] + h[(j + 1) * VW + i + 1]) * 0.25;
          const rock = clamp01((avg - 3) / 5);
          const snow = clamp01((avg - 9.5) / 1);
          r = lerp(lerp(96, 150, rock), 236, snow);
          g = lerp(lerp(140, 128, rock), 238, snow);
          b = lerp(lerp(72, 104, rock), 242, snow);
        }
        const f = fog[t] === 2 ? 1 : fog[t] === 1 ? 0.55 : 0.16;
        data[k] = r * f;
        data[k + 1] = g * f;
        data[k + 2] = b * f;
        data[k + 3] = 255;
      }
    }
    this.tctx.putImageData(image, 0, 0);
  }

  private drawOverlay(): void {
    const ctx = this.ctx;
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    ctx.clearRect(0, 0, cw, ch);
    const s = this.session;
    if (!s) return;
    const w = s.world;
    const sx = cw / w.W;
    const sy = ch / w.H;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.terrain, 0, 0, cw, ch);

    for (const e of w.entities.values()) {
      if (e.dead) continue;
      const tx = Math.min(w.W - 1, Math.max(0, Math.floor(e.x)));
      const ty = Math.min(w.H - 1, Math.max(0, Math.floor(e.y)));
      const explored = w.fog[ty * w.W + tx] > 0;
      const isBuilding = e.fw > 0;
      if (e.owner === GAIA) {
        if (!explored) continue;
        ctx.fillStyle = e.kind === 'gold' ? '#f2c14e' : e.kind === 'stone' ? '#c8ccd4' : e.kind === 'berry' ? '#e5578f' : '#2f5e2a';
        const r = e.kind === 'tree' ? 0.9 : 2;
        ctx.fillRect(e.x * sx - r / 2, e.y * sy - r / 2, r, r);
      } else if (e.owner === PLAYER) {
        ctx.fillStyle = isBuilding ? '#5b95f0' : '#9cc8ff';
        if (isBuilding) ctx.fillRect(e.tx * sx, e.ty * sy, Math.max(3, e.fw * sx), Math.max(3, e.fh * sy));
        else ctx.fillRect(e.x * sx - 1.5, e.y * sy - 1.5, 3, 3);
      } else if (e.owner === AI) {
        if (!w.visibleToPlayer(e)) continue;
        ctx.fillStyle = isBuilding ? '#e0523b' : '#ff8a6c';
        if (isBuilding) ctx.fillRect(e.tx * sx, e.ty * sy, Math.max(3, e.fw * sx), Math.max(3, e.fh * sy));
        else ctx.fillRect(e.x * sx - 1.5, e.y * sy - 1.5, 3, 3);
      }
    }

    // Zone visible par la caméra (approximation au sol, orientée selon la rotation).
    const rig = s.rig;
    const hw = rig.dist * 0.5;
    const hd = rig.dist * 0.36;
    const rx = Math.cos(rig.yaw);
    const rz = -Math.sin(rig.yaw);
    const fx = -Math.sin(rig.yaw);
    const fz = -Math.cos(rig.yaw);
    const corners: [number, number][] = [
      [-hw, -hd],
      [hw, -hd],
      [hw, hd],
      [-hw, hd],
    ];
    ctx.beginPath();
    corners.forEach(([u, v], i) => {
      const px = (rig.focus.x + rx * u + fx * v) * sx;
      const py = (rig.focus.y + rz * u + fz * v) * sy;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.closePath();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.stroke();
  }
}
