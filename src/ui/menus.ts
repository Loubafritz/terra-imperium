// Menus : accueil, pause, aide, fin de partie et bandeau de mise à jour (application de bureau).
import type { UpdateStatus } from '../desktop';
import { DIFFICULTY, MAP_SIZES } from '../game/data';
import type { Difficulty } from '../game/types';

export interface StartOptions {
  size: number;
  difficulty: Difficulty;
  seed: number;
}

export interface EndSummary {
  time: number;
  buildings: number;
  enemyBuildings: number;
}

export interface MenuActions {
  start(opts: StartOptions): void;
  resume(): void;
  replay(): void;
  toMain(): void;
  toggleMusic(): boolean;
  installUpdate(): void;
  quit(): void;
}

export interface MenuInfo {
  version: string;
  releasesUrl: string;
  desktop: boolean;
  musicOn: boolean;
}

function $(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Élément introuvable : #${id}`);
  return el;
}

function screens(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('.screen, .overlay'));
}

/** Transforme une graine saisie (nombre ou texte) en entier stable. */
export function seedFromText(text: string): number {
  const t = text.trim();
  if (/^\d{1,9}$/.test(t)) return Number(t);
  let h = 2166136261;
  for (let i = 0; i < t.length; i++) {
    h ^= t.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 1_000_000_000;
}

export function randomSeed(): number {
  return Math.floor(Math.random() * 1_000_000_000);
}

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m} min ${String(s).padStart(2, '0')} s`;
}

export class Menus {
  private readonly act: MenuActions;
  private helpReturn: 'main' | 'pause' = 'main';

  constructor(act: MenuActions, info: MenuInfo) {
    this.act = act;
    this.fillOptions();
    ($('opt-seed') as HTMLInputElement).value = String(randomSeed() % 1_000_000);
    ($('app-version') as HTMLElement).textContent = `Version ${info.version}`;
    const link = $('link-releases') as HTMLAnchorElement;
    link.href = info.releasesUrl;
    if (info.desktop) link.classList.add('hidden');
    this.setMusic(info.musicOn);
    this.bind();
  }

  // ------------------------------------------------------------------ affichage

  showMain(): void {
    this.hideAll();
    $('menu-main').classList.remove('hidden');
  }

  hideAll(): void {
    for (const el of screens()) el.classList.add('hidden');
  }

  setPauseVisible(visible: boolean): void {
    $('menu-pause').classList.toggle('hidden', !visible);
  }

  showEnd(victory: boolean, summary: EndSummary): void {
    const title = $('end-title');
    title.textContent = victory ? 'Victoire' : 'Défaite';
    title.className = victory ? 'win' : 'lose';
    $('end-text').textContent = victory
      ? `Votre empire domine la terre après ${formatDuration(summary.time)}. Il reste ${summary.enemyBuildings} bâtiment(s) à l'adversaire.`
      : `Votre cité est tombée après ${formatDuration(summary.time)}. Il vous restait ${summary.buildings} bâtiment(s).`;
    this.setPauseVisible(false);
    $('menu-end').classList.remove('hidden');
  }

  /** Vrai quand un écran ou un menu recouvre la partie : les raccourcis de jeu sont alors suspendus. */
  blocking(): boolean {
    return screens().some((el) => !el.classList.contains('hidden'));
  }

  helpOpen(): boolean {
    return !$('menu-help').classList.contains('hidden');
  }

  openHelp(from: 'main' | 'pause'): void {
    this.helpReturn = from;
    this.setPauseVisible(false);
    $('menu-main').classList.add('hidden');
    $('menu-help').classList.remove('hidden');
  }

  closeHelp(): void {
    $('menu-help').classList.add('hidden');
    if (this.helpReturn === 'pause') this.setPauseVisible(true);
    else this.showMain();
  }

  setMusic(on: boolean): void {
    const label = `Musique : ${on ? 'activée' : 'désactivée'}`;
    $('btn-sound-main').textContent = label;
    $('btn-pause-sound').textContent = label;
  }

  /** Bandeau de mise à jour de l'application de bureau. */
  setUpdate(status: UpdateStatus): void {
    const banner = $('update-banner');
    const text = $('update-text');
    const install = $('btn-update-install');
    install.classList.add('hidden');
    let message = '';
    switch (status.state) {
      case 'available':
        message = `Mise à jour ${status.version} disponible, téléchargement en cours…`;
        break;
      case 'downloading':
        message = `Téléchargement de la mise à jour : ${status.percent} %`;
        break;
      case 'ready':
        message = `La version ${status.version} est prête.`;
        install.classList.remove('hidden');
        break;
      case 'unsupported':
        message = status.message;
        break;
      case 'error':
        message = `Mise à jour impossible pour le moment (${status.message}).`;
        break;
      default:
        banner.classList.add('hidden');
        return;
    }
    text.textContent = message;
    banner.classList.remove('hidden');
  }

  // ------------------------------------------------------------------ construction

  private fillOptions(): void {
    const sizes = Object.keys(MAP_SIZES) as (keyof typeof MAP_SIZES)[];
    ($('opt-size') as HTMLSelectElement).replaceChildren(
      ...sizes.map((k) => new Option(MAP_SIZES[k].label, k, false, k === 'moyenne')),
    );
    const levels = Object.keys(DIFFICULTY) as Difficulty[];
    ($('opt-difficulty') as HTMLSelectElement).replaceChildren(
      ...levels.map((k) => new Option(DIFFICULTY[k].label, k, false, k === 'normal')),
    );
  }

  private readOptions(): StartOptions {
    const sizeKey = ($('opt-size') as HTMLSelectElement).value as keyof typeof MAP_SIZES;
    const diff = ($('opt-difficulty') as HTMLSelectElement).value as Difficulty;
    const seedText = ($('opt-seed') as HTMLInputElement).value;
    return {
      size: MAP_SIZES[sizeKey]?.size ?? MAP_SIZES.moyenne.size,
      difficulty: DIFFICULTY[diff] ? diff : 'normal',
      seed: seedText.trim() === '' ? randomSeed() : seedFromText(seedText),
    };
  }

  private bind(): void {
    const on = (id: string, fn: () => void) => $(id).addEventListener('click', fn);

    $('form-start').addEventListener('submit', (ev) => {
      ev.preventDefault();
      this.act.start(this.readOptions());
    });
    on('btn-seed', () => {
      ($('opt-seed') as HTMLInputElement).value = String(randomSeed() % 1_000_000);
    });
    on('btn-help-main', () => this.openHelp('main'));
    on('btn-sound-main', () => this.setMusic(this.act.toggleMusic()));
    on('btn-quit', () => this.act.quit());

    on('btn-resume', () => this.act.resume());
    on('btn-pause-help', () => this.openHelp('pause'));
    on('btn-pause-sound', () => this.setMusic(this.act.toggleMusic()));
    on('btn-pause-main', () => this.act.toMain());

    on('btn-replay', () => this.act.replay());
    on('btn-end-main', () => this.act.toMain());

    on('btn-help-back', () => this.closeHelp());

    on('btn-update-install', () => this.act.installUpdate());
    on('btn-update-close', () => $('update-banner').classList.add('hidden'));
  }
}
