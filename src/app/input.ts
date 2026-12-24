// Entrées : souris (sélection, commandes, défilement) et clavier (raccourcis) reliées à la session.
import { BUILD_ORDER, UNITS } from '../game/data';
import type { Session } from './session';

export interface InputHooks {
  /** Raccourci de construction 1..n : ouvre le placement du bâtiment correspondant. */
  build(index: number): void;
  /** Échap : annule le mode en cours, sinon ouvre le menu pause. */
  escape(): void;
  /** Ouvre ou ferme le menu pause (touche P). */
  pause(): void;
  /** Vrai quand un menu recouvre la partie : seules Échap et P restent actives. */
  blocked(): boolean;
}

const DRAG_THRESHOLD = 6;

export function attachInput(canvas: HTMLCanvasElement, box: HTMLElement, get: () => Session | null, hooks: InputHooks): () => void {
  let drag: { x0: number; y0: number; x1: number; y1: number; active: boolean } | null = null;
  let panning: { x: number; y: number } | null = null;
  let lastClick = { t: 0, x: 0, y: 0 };

  const local = (ev: MouseEvent) => {
    const r = canvas.getBoundingClientRect();
    return { x: ev.clientX - r.left, y: ev.clientY - r.top };
  };

  const onDown = (ev: MouseEvent) => {
    const s = get();
    if (!s) return;
    const p = local(ev);
    const g = s.groundAtPixel(p.x, p.y);
    if (ev.button === 1) {
      panning = p;
      ev.preventDefault();
      return;
    }
    if (ev.button === 2) {
      if (s.placing) s.placing = null;
      else if (g) s.commandAt(g.x, g.y);
      ev.preventDefault();
      return;
    }
    if (ev.button !== 0) return;
    if (s.placing) {
      if (g) s.placeAt(g.x, g.y, ev.shiftKey);
      return;
    }
    if (s.attackMode) {
      if (g) s.attackClick(g.x, g.y);
      return;
    }
    drag = { x0: p.x, y0: p.y, x1: p.x, y1: p.y, active: false };
  };

  const onMove = (ev: MouseEvent) => {
    const s = get();
    if (!s) return;
    const p = local(ev);
    s.pointer = { x: p.x, y: p.y, inside: ev.target === canvas };
    const g = s.groundAtPixel(p.x, p.y);
    s.cursorGround = ev.target === canvas ? g : null;
    if (panning) {
      const k = s.rig.dist * 0.0012;
      s.rig.pan(-(p.x - panning.x) * k, (p.y - panning.y) * k);
      panning = p;
    }
    if (drag) {
      drag.x1 = p.x;
      drag.y1 = p.y;
      if (!drag.active && Math.hypot(drag.x1 - drag.x0, drag.y1 - drag.y0) > DRAG_THRESHOLD) drag.active = true;
      if (drag.active) {
        box.classList.remove('hidden');
        box.style.left = `${Math.min(drag.x0, drag.x1)}px`;
        box.style.top = `${Math.min(drag.y0, drag.y1)}px`;
        box.style.width = `${Math.abs(drag.x1 - drag.x0)}px`;
        box.style.height = `${Math.abs(drag.y1 - drag.y0)}px`;
      }
    }
  };

  const onUp = (ev: MouseEvent) => {
    const s = get();
    if (ev.button === 1) panning = null;
    if (ev.button !== 0 || !drag) return;
    const d = drag;
    drag = null;
    box.classList.add('hidden');
    if (!s) return;
    const additive = ev.shiftKey;
    if (d.active) {
      s.boxSelect(d.x0, d.y0, d.x1, d.y1, additive);
      return;
    }
    const g = s.groundAtPixel(d.x1, d.y1);
    if (!g) return;
    const now = performance.now();
    const near = Math.hypot(d.x1 - lastClick.x, d.y1 - lastClick.y) < 8;
    if (now - lastClick.t < 350 && near) {
      const e = s.pickAt(g.x, g.y);
      if (e && e.owner === 0 && e.kind in UNITS) s.selectSimilar(e);
      lastClick = { t: 0, x: 0, y: 0 };
      return;
    }
    lastClick = { t: now, x: d.x1, y: d.y1 };
    s.clickSelect(g.x, g.y, additive);
  };

  const onWheel = (ev: WheelEvent) => {
    const s = get();
    if (!s) return;
    ev.preventDefault();
    s.rig.zoom(ev.deltaY > 0 ? 1 : -1);
  };

  const onKeyDown = (ev: KeyboardEvent) => {
    const s = get();
    if (!s) return;
    const target = ev.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')) return;
    s.keys.add(ev.code);
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(ev.code)) ev.preventDefault();
    if (ev.repeat) return;
    if (hooks.blocked()) {
      if (ev.code === 'Escape') hooks.escape();
      else if (ev.code === 'KeyP') hooks.pause();
      return;
    }
    switch (ev.code) {
      case 'Escape':
        hooks.escape();
        break;
      case 'Space':
      case 'KeyH':
        s.focusHome();
        break;
      case 'KeyP':
        hooks.pause();
        break;
      case 'KeyG':
        if (s.selectedUnits().some((u) => UNITS[u.kind as keyof typeof UNITS].military)) s.attackMode = true;
        break;
      case 'KeyX':
        s.stopSelected();
        break;
      case 'Equal':
      case 'NumpadAdd':
        s.rig.zoom(-1);
        break;
      case 'Minus':
      case 'NumpadSubtract':
        s.rig.zoom(1);
        break;
      default: {
        const m = /^(?:Digit|Numpad)([1-9])$/.exec(ev.code);
        if (m) {
          const i = Number(m[1]) - 1;
          if (i < BUILD_ORDER.length) hooks.build(i);
        }
      }
    }
  };

  const onKeyUp = (ev: KeyboardEvent) => get()?.keys.delete(ev.code);
  const onBlur = () => {
    const s = get();
    if (!s) return;
    s.keys.clear();
    s.pointer.inside = false;
  };
  const onContext = (ev: Event) => ev.preventDefault();

  canvas.addEventListener('mousedown', onDown);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('contextmenu', onContext);
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);

  return () => {
    canvas.removeEventListener('mousedown', onDown);
    canvas.removeEventListener('wheel', onWheel);
    canvas.removeEventListener('contextmenu', onContext);
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', onBlur);
  };
}
