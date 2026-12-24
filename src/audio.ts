// Son : musique d'ambiance composée en temps réel et effets sonores, synthétisés avec Web Audio (aucun fichier externe).
export type SfxName = 'click' | 'build' | 'train' | 'alert' | 'victory' | 'defeat' | 'error';

const BPM = 84;
const STEP = 60 / BPM / 2; // une croche, en secondes
const BAR_STEPS = 8;
const LOOP_BARS = 4;
const LOOKAHEAD = 0.3;

// Progression harmonique originale (notes MIDI) : ré mineur, si bémol, fa, do.
const CHORDS: number[][] = [
  [50, 57, 62, 65],
  [46, 53, 58, 62],
  [53, 60, 65, 69],
  [48, 55, 60, 64],
];
// Échelle de travail : ré mineur pentatonique étendue.
const SCALE = [62, 65, 67, 69, 72, 74, 77, 79, 81];
const WALK = [-2, -1, -1, 0, 1, 1, 2];

const midiToHz = (m: number): number => 440 * Math.pow(2, (m - 69) / 12);

function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) !== 'off';
  } catch {
    return true;
  }
}

function writeFlag(key: string, on: boolean): void {
  try {
    localStorage.setItem(key, on ? 'on' : 'off');
  } catch {
    // Stockage indisponible : le réglage vaut pour la session seulement.
  }
}

export class Sound {
  private ctx: AudioContext | null = null;
  private musicBus: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private nextTime = 0;
  private step = 0;
  private melody = 4;
  musicOn: boolean;
  sfxOn: boolean;

  constructor() {
    this.musicOn = readFlag('ti-music');
    this.sfxOn = readFlag('ti-sfx');
  }

  /** À appeler après un geste de l'utilisateur (exigence des navigateurs). Sans effet si déjà fait. */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;
    const master = ctx.createGain();
    master.gain.value = 0.9;
    master.connect(ctx.destination);
    this.musicBus = ctx.createGain();
    this.musicBus.gain.value = this.musicOn ? 0.45 : 0;
    this.musicBus.connect(master);
    this.sfxBus = ctx.createGain();
    this.sfxBus.gain.value = this.sfxOn ? 0.7 : 0;
    this.sfxBus.connect(master);
    this.nextTime = ctx.currentTime + 0.15;
    window.setInterval(() => this.schedule(), 100);
  }

  toggleMusic(): boolean {
    this.musicOn = !this.musicOn;
    writeFlag('ti-music', this.musicOn);
    if (this.ctx && this.musicBus) {
      this.musicBus.gain.setTargetAtTime(this.musicOn ? 0.45 : 0, this.ctx.currentTime, 0.25);
    }
    return this.musicOn;
  }

  toggleSfx(): boolean {
    this.sfxOn = !this.sfxOn;
    writeFlag('ti-sfx', this.sfxOn);
    if (this.ctx && this.sfxBus) {
      this.sfxBus.gain.setTargetAtTime(this.sfxOn ? 0.7 : 0, this.ctx.currentTime, 0.05);
    }
    return this.sfxOn;
  }

  /** Joue un effet sonore immédiatement. */
  sfx(name: SfxName): void {
    const ctx = this.ctx;
    const bus = this.sfxBus;
    if (!ctx || !bus || !this.sfxOn) return;
    const t = ctx.currentTime + 0.01;
    switch (name) {
      case 'click':
        this.voice(ctx, 880, t, 0.06, 'triangle', 0.22, bus, 0.004);
        break;
      case 'build':
        this.sweep(ctx, 180, 70, t, 0.3, 0.3, bus, 'triangle');
        this.voice(ctx, 330, t + 0.12, 0.12, 'square', 0.05, bus, 0.005);
        break;
      case 'train':
        this.voice(ctx, 523, t, 0.12, 'triangle', 0.2, bus, 0.01);
        this.voice(ctx, 784, t + 0.09, 0.18, 'triangle', 0.2, bus, 0.01);
        break;
      case 'alert':
        this.sweep(ctx, 660, 440, t, 0.32, 0.1, bus, 'square');
        break;
      case 'victory':
        [72, 76, 79, 84].forEach((m, i) => this.voice(ctx, midiToHz(m), t + i * 0.14, 0.5, 'triangle', 0.2, bus, 0.02));
        break;
      case 'defeat':
        [62, 58, 55, 50].forEach((m, i) => this.voice(ctx, midiToHz(m), t + i * 0.32, 0.7, 'sine', 0.22, bus, 0.04));
        break;
      case 'error':
        this.voice(ctx, 196, t, 0.18, 'square', 0.08, bus, 0.005);
        break;
    }
  }

  // ------------------------------------------------------------------ musique

  private schedule(): void {
    const ctx = this.ctx;
    const bus = this.musicBus;
    if (!ctx || !bus) return;
    while (this.nextTime < ctx.currentTime + LOOKAHEAD) {
      this.playStep(ctx, bus, this.step, this.nextTime);
      this.nextTime += STEP;
      this.step++;
    }
  }

  private playStep(ctx: AudioContext, bus: AudioNode, n: number, t: number): void {
    const bar = Math.floor(n / BAR_STEPS) % LOOP_BARS;
    const pos = n % BAR_STEPS;
    const chord = CHORDS[bar];
    if (pos === 0) {
      // Nappe harmonique, puis basse sur la fondamentale.
      const span = STEP * BAR_STEPS;
      for (const m of chord) this.voice(ctx, midiToHz(m), t, span * 1.1, 'sine', 0.03, bus, 1.2);
      this.voice(ctx, midiToHz(chord[0] - 12), t, span, 'triangle', 0.11, bus, 0.03);
    }
    if (pos % 2 === 0 && Math.random() < (pos === 0 ? 0.9 : 0.55)) {
      const target = pos === 0 ? this.nearestIndex(chord[1] + 12) : this.melody;
      const move = WALK[Math.floor(Math.random() * WALK.length)];
      this.melody = Math.min(SCALE.length - 1, Math.max(0, pos === 0 ? target : this.melody + move));
      this.voice(ctx, midiToHz(SCALE[this.melody]), t, STEP * 1.8, 'triangle', 0.055, bus, 0.03);
    }
  }

  private nearestIndex(midi: number): number {
    let best = 0;
    for (let i = 1; i < SCALE.length; i++) {
      if (Math.abs(SCALE[i] - midi) < Math.abs(SCALE[best] - midi)) best = i;
    }
    return best;
  }

  // ------------------------------------------------------------------ synthèse

  /** Note à enveloppe exponentielle (attaque puis extinction). */
  private voice(
    ctx: AudioContext,
    freq: number,
    t: number,
    dur: number,
    type: OscillatorType,
    peak: number,
    dest: AudioNode,
    attack: number,
  ): void {
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(peak, t + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(env).connect(dest);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  /** Glissando de fréquence avec enveloppe de volume. */
  private sweep(
    ctx: AudioContext,
    f0: number,
    f1: number,
    t: number,
    dur: number,
    peak: number,
    dest: AudioNode,
    type: OscillatorType,
  ): void {
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(f1, t + dur);
    env.gain.setValueAtTime(peak, t);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(env).connect(dest);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }
}
