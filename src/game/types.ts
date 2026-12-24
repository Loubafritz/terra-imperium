// Types partagés par la simulation, le rendu et l'interface.

export const GAIA = -1; // propriétaire neutre (ressources naturelles)
export const PLAYER = 0; // joueur humain
export const AI = 1; // adversaire ordinateur

export type ResType = 'food' | 'wood' | 'gold' | 'stone';
export type Resources = Record<ResType, number>;

export type UnitKind = 'villager' | 'soldier' | 'archer' | 'cavalry';
export type BuildingKind = 'tc' | 'house' | 'farm' | 'storage' | 'barracks' | 'archery' | 'stable' | 'tower';
export type ResourceKind = 'tree' | 'berry' | 'gold' | 'stone';
export type EntityKind = UnitKind | BuildingKind | ResourceKind;

export interface Pt {
  x: number;
  y: number;
}

export type Order =
  | { k: 'idle' }
  | { k: 'move'; x: number; y: number }
  | { k: 'attackmove'; x: number; y: number }
  | { k: 'attack'; id: number }
  | { k: 'gather'; id: number }
  | { k: 'build'; id: number };

export interface QueueItem {
  kind: UnitKind | 'age';
  t: number;
  total: number;
}

export interface Entity {
  id: number;
  kind: EntityKind;
  owner: number;
  /** Position (tuiles). Pour un bâtiment ou une ressource : centre de l'empreinte. */
  x: number;
  y: number;
  /** Coin haut-gauche de l'empreinte (entités statiques). */
  tx: number;
  ty: number;
  /** Taille de l'empreinte ; 0 pour les unités mobiles. */
  fw: number;
  fh: number;
  hp: number;
  maxHp: number;
  dead: boolean;
  deadT: number;
  facing: number;
  // Déplacement
  path: Pt[];
  pi: number;
  goal: Pt | null;
  pathDirty: boolean;
  fails: number;
  retry: number;
  // Ordres et combat
  order: Order;
  phase: number;
  cd: number;
  target: number;
  chase: Pt | null;
  // Récolte
  carryType: ResType | null;
  carry: number;
  gT: number;
  // Construction et production
  built: boolean;
  bp: number;
  queue: QueueItem[];
  rally: Pt | null;
  // Ressources
  amount: number;
  // Animation et retour visuel
  moving: boolean;
  anim: number;
  hitT: number;
  variant: number;
}

export interface PlayerState {
  id: number;
  name: string;
  isAI: boolean;
  res: Resources;
  age: 1 | 2;
}

export interface ResourceSpawn {
  kind: ResourceKind;
  tx: number;
  ty: number;
  species: number;
}

export interface DecorSpawn {
  type: number; // 0 rocher, 1 buisson, 2 fleur
  x: number;
  y: number;
  s: number;
  r: number;
}

export interface MapData {
  seed: number;
  W: number;
  H: number;
  /** Hauteurs des sommets de la grille : (W+1) x (H+1). */
  heights: Float32Array;
  /** 1 si la tuile est de l'eau. */
  water: Uint8Array;
  starts: Pt[];
  resources: ResourceSpawn[];
  decor: DecorSpawn[];
}

export type Difficulty = 'facile' | 'normal' | 'difficile';

export type GameEvent =
  | { type: 'arrow'; x0: number; y0: number; z0: number; x1: number; y1: number; z1: number }
  | { type: 'hit'; x: number; y: number; owner: number }
  | { type: 'chop'; x: number; y: number }
  | { type: 'mine'; x: number; y: number }
  | { type: 'dust'; x: number; y: number }
  | { type: 'gone'; id: number; kind: EntityKind; x: number; y: number }
  | { type: 'death'; x: number; y: number; kind: EntityKind }
  | { type: 'msg'; text: string; tone: 'info' | 'warn' | 'good' | 'bad' }
  | { type: 'built'; id: number; kind: BuildingKind; owner: number }
  | { type: 'trained'; id: number; kind: UnitKind; owner: number }
  | { type: 'ageup'; owner: number }
  | { type: 'end'; winner: number };
