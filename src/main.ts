// Point d'entrée : menus, boucle de jeu, liaison entre la session, l'interface, le son et le bureau.
import './style.css';
import pkg from '../package.json';
import { Sound, type SfxName } from './audio';
import { attachInput } from './app/input';
import { Session, type SessionCallbacks, type Tone } from './app/session';
import { getDesktop, type UpdateStatus } from './desktop';
import { BUILDINGS, BUILD_ORDER, MAP_SIZES, UNITS } from './game/data';
import { PLAYER, type BuildingKind, type UnitKind } from './game/types';
import { Engine } from './render/engine';
import { renderIcons, type IconItem } from './render/icons';
import { Hud } from './ui/hud';
import { Menus, randomSeed, type StartOptions } from './ui/menus';
import { Minimap } from './ui/minimap';

declare global {
  interface Window {
    /** Point d'accès pour les tests automatisés. */
    __TI?: {
      start(opts: StartOptions): void;
      readonly session: Session | null;
      readonly engine: Engine;
    };
  }
}

function $(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Élément introuvable : #${id}`);
  return el;
}

function releasesUrl(repoUrl: string): string {
  return `${repoUrl.replace(/^git\+/, '').replace(/\.git$/, '')}/releases`;
}

function showFatal(message: string): void {
  document.getElementById('menu-main')?.classList.remove('hidden');
  const box = document.getElementById('fatal');
  if (box) {
    box.textContent = message;
    box.classList.remove('hidden');
  }
}

const desktop = getDesktop();
if (desktop) document.body.classList.add('desktop');

let engine: Engine;
try {
  engine = new Engine($('scene') as HTMLCanvasElement);
} catch (err) {
  showFatal('Terra Imperium a besoin de WebGL pour afficher la carte. Activez l\'accélération matérielle de votre navigateur.');
  throw err;
}

const sound = new Sound();
const minimap = new Minimap($('minimap') as HTMLCanvasElement);
const selectionBox = $('box');

const ICON_ITEMS: IconItem[] = [
  ...(Object.keys(UNITS) as UnitKind[]).map((kind) => ({ key: kind, kind, type: 'unit' as const })),
  ...(Object.keys(BUILDINGS) as BuildingKind[]).map((kind) => ({ key: kind, kind, type: 'building' as const })),
  { key: 'gold', kind: 'gold', type: 'resource' },
  { key: 'stone', kind: 'stone', type: 'resource' },
  { key: 'berry', kind: 'berry', type: 'resource' },
  { key: 'tree', kind: 'tree', type: 'resource' },
];
const icons = renderIcons(ICON_ITEMS);

let session: Session | null = null;
let hud: Hud | null = null;
let detachInput: (() => void) | null = null;
let over = false;
let lastOptions: StartOptions = { size: MAP_SIZES.moyenne.size, difficulty: 'normal', seed: randomSeed() };

const menus = new Menus(
  {
    start: (opts) => startGame(opts),
    resume: () => setPaused(false),
    replay: () => startGame({ ...lastOptions, seed: randomSeed() }),
    toMain: () => {
      endGame();
      menus.showMain();
    },
    toggleMusic: () => sound.toggleMusic(),
    installUpdate: () => desktop?.installUpdate(),
    quit: () => desktop?.quit(),
  },
  {
    version: pkg.version,
    releasesUrl: releasesUrl(pkg.repository.url),
    desktop: desktop !== null,
    musicOn: sound.musicOn,
  },
);

// ---------------------------------------------------------------------- cycle de partie

function startGame(opts: StartOptions): void {
  endGame();
  lastOptions = opts;
  sound.unlock();
  over = false;
  const callbacks: SessionCallbacks = {
    message: (text: string, tone: Tone) => hud?.message(text, tone),
    ended: (winner: number) => {
      over = true;
      const s = session;
      if (s) menus.showEnd(winner === PLAYER, s.summary());
    },
    sound: (name: SfxName) => sound.sfx(name),
  };
  const s = new Session(engine, opts, callbacks);
  session = s;
  hud = new Hud(s, icons);
  $('hud').classList.remove('hidden');
  minimap.attach(s);
  detachInput = attachInput(canvas(), selectionBox, () => session, {
    build: (index: number) => {
      if (session && BUILD_ORDER[index]) session.beginPlacement(BUILD_ORDER[index]);
    },
    escape: onEscape,
    pause: () => setPaused(!(session?.paused ?? false)),
    blocked: () => menus.blocking(),
  });
  menus.hideAll();
  menus.setPauseVisible(false);
  hud.message('Envoyez vos villageois récolter : bois, nourriture puis or.', 'info');
}

function endGame(): void {
  detachInput?.();
  detachInput = null;
  session = null;
  hud = null;
  over = false;
  minimap.attach(null);
  menus.setPauseVisible(false);
  $('hud').classList.add('hidden');
}

function setPaused(paused: boolean): void {
  const s = session;
  if (!s || over) return;
  if (s.paused !== paused) s.togglePause();
  menus.setPauseVisible(paused);
}

function onEscape(): void {
  if (menus.helpOpen()) {
    menus.closeHelp();
    return;
  }
  const s = session;
  if (!s || over) return;
  if (s.placing) {
    s.placing = null;
    return;
  }
  if (s.attackMode) {
    s.attackMode = false;
    return;
  }
  setPaused(!s.paused);
}

function canvas(): HTMLCanvasElement {
  return $('scene') as HTMLCanvasElement;
}

// ---------------------------------------------------------------------- liaisons

$('btn-pause').addEventListener('click', () => setPaused(!(session?.paused ?? false)));
$('btn-menu').addEventListener('click', () => setPaused(true));

window.addEventListener('keydown', (ev) => {
  const target = ev.target as HTMLElement | null;
  const typing = target instanceof HTMLInputElement || target instanceof HTMLSelectElement;
  if (ev.code === 'KeyM' && !ev.repeat && !typing) {
    menus.setMusic(sound.toggleMusic());
  }
  // Sans partie, Échap ferme l'aide (la partie gère ses propres raccourcis).
  if (!session && ev.code === 'Escape' && menus.helpOpen()) menus.closeHelp();
});

// Les navigateurs n'autorisent le son qu'après un geste : on le débloque au premier clic.
window.addEventListener('pointerdown', () => sound.unlock(), { capture: true });

function resize(): void {
  engine.resize(window.innerWidth, window.innerHeight);
}
window.addEventListener('resize', resize);
resize();

desktop?.onUpdateStatus((status: UpdateStatus) => menus.setUpdate(status));

// ---------------------------------------------------------------------- boucle

let last = performance.now();
function loop(now: number): void {
  const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
  last = now;
  const s = session;
  if (s && hud) {
    s.frame(dt);
    hud.update(dt);
    minimap.update(dt);
  }
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

window.__TI = {
  start: startGame,
  get session() {
    return session;
  },
  engine,
};

menus.showMain();
