// Données d'équilibrage : unités, bâtiments, ressources et constantes.
import type { BuildingKind, Difficulty, ResType, ResourceKind, Resources, UnitKind } from './types';

export const CARRY_CAP = 10; // ressources transportées par voyage
export const MAX_POP = 200;
export const WATER_LEVEL = 1.0;
export const START_RES: Resources = { food: 200, wood: 200, gold: 100, stone: 0 };
export const AGE2_COST: Partial<Resources> = { food: 500, gold: 200 };
export const AGE2_TIME = 40;
export const FARM_RATE = 1.5; // secondes par unité de nourriture récoltée dans une ferme
export const MAX_FARMERS = 5;

export const RES_LABEL: Record<ResType, string> = {
  food: 'Nourriture',
  wood: 'Bois',
  gold: 'Or',
  stone: 'Pierre',
};

export interface UnitDef {
  name: string;
  desc: string;
  hp: number;
  speed: number;
  attack: number;
  range: number;
  cooldown: number;
  vision: number;
  cost: Partial<Resources>;
  time: number;
  pop: number;
  age: 1 | 2;
  trainAt: BuildingKind;
  military: boolean;
  ranged: boolean;
}

export const UNITS: Record<UnitKind, UnitDef> = {
  villager: {
    name: 'Villageois',
    desc: 'Récolte les ressources, construit et cultive.',
    hp: 25,
    speed: 2.6,
    attack: 3,
    range: 1.2,
    cooldown: 1.5,
    vision: 8,
    cost: { food: 50 },
    time: 8,
    pop: 1,
    age: 1,
    trainAt: 'tc',
    military: false,
    ranged: false,
  },
  soldier: {
    name: 'Milicien',
    desc: 'Infanterie de mêlée équipée d\'un bouclier.',
    hp: 70,
    speed: 2.4,
    attack: 8,
    range: 1.3,
    cooldown: 1.2,
    vision: 9,
    cost: { food: 60, wood: 30 },
    time: 14,
    pop: 1,
    age: 1,
    trainAt: 'barracks',
    military: true,
    ranged: false,
  },
  archer: {
    name: 'Archer',
    desc: 'Tire des flèches à longue portée.',
    hp: 45,
    speed: 2.5,
    attack: 6,
    range: 5.5,
    cooldown: 1.6,
    vision: 10,
    cost: { food: 40, wood: 60 },
    time: 15,
    pop: 1,
    age: 2,
    trainAt: 'archery',
    military: true,
    ranged: true,
  },
  cavalry: {
    name: 'Cavalier',
    desc: 'Rapide et puissant, idéal pour les raids.',
    hp: 110,
    speed: 3.9,
    attack: 10,
    range: 1.5,
    cooldown: 1.3,
    vision: 11,
    cost: { food: 80, gold: 60 },
    time: 20,
    pop: 1,
    age: 2,
    trainAt: 'stable',
    military: true,
    ranged: false,
  },
};

export interface BuildingDef {
  name: string;
  desc: string;
  w: number;
  h: number;
  hp: number;
  cost: Partial<Resources>;
  time: number;
  age: 1 | 2;
  vision: number;
  attack: number;
  range: number;
  cooldown: number;
  train: UnitKind[];
  pop: number;
  dropoff: boolean;
  key: string;
}

export const BUILDINGS: Record<BuildingKind, BuildingDef> = {
  tc: {
    name: 'Centre-ville',
    desc: 'Cœur de votre cité : forme les villageois et accueille les ressources.',
    w: 4,
    h: 4,
    hp: 1500,
    cost: {},
    time: 60,
    age: 1,
    vision: 14,
    attack: 6,
    range: 7,
    cooldown: 2,
    train: ['villager'],
    pop: 10,
    dropoff: true,
    key: 'C',
  },
  house: {
    name: 'Maison',
    desc: 'Augmente la capacité de population de 8.',
    w: 2,
    h: 2,
    hp: 350,
    cost: { wood: 50 },
    time: 25,
    age: 1,
    vision: 6,
    attack: 0,
    range: 0,
    cooldown: 0,
    train: [],
    pop: 8,
    dropoff: false,
    key: 'M',
  },
  farm: {
    name: 'Ferme',
    desc: 'Champ de céréales infini : cinq villageois maximum.',
    w: 3,
    h: 3,
    hp: 200,
    cost: { wood: 60 },
    time: 20,
    age: 1,
    vision: 5,
    attack: 0,
    range: 0,
    cooldown: 0,
    train: [],
    pop: 0,
    dropoff: false,
    key: 'F',
  },
  storage: {
    name: 'Entrepôt',
    desc: 'Point de dépôt proche des forêts et des mines.',
    w: 2,
    h: 2,
    hp: 300,
    cost: { wood: 100 },
    time: 25,
    age: 1,
    vision: 5,
    attack: 0,
    range: 0,
    cooldown: 0,
    train: [],
    pop: 0,
    dropoff: true,
    key: 'E',
  },
  barracks: {
    name: 'Caserne',
    desc: 'Forme les miliciens.',
    w: 3,
    h: 3,
    hp: 600,
    cost: { wood: 150 },
    time: 40,
    age: 1,
    vision: 8,
    attack: 0,
    range: 0,
    cooldown: 0,
    train: ['soldier'],
    pop: 0,
    dropoff: false,
    key: 'B',
  },
  archery: {
    name: 'Champ de tir',
    desc: 'Forme les archers. Nécessite l\'Âge féodale.',
    w: 3,
    h: 3,
    hp: 550,
    cost: { wood: 175 },
    time: 45,
    age: 2,
    vision: 8,
    attack: 0,
    range: 0,
    cooldown: 0,
    train: ['archer'],
    pop: 0,
    dropoff: false,
    key: 'A',
  },
  stable: {
    name: 'Écurie',
    desc: 'Forme les cavaliers. Nécessite l\'Âge féodale.',
    w: 3,
    h: 3,
    hp: 600,
    cost: { wood: 175 },
    time: 45,
    age: 2,
    vision: 8,
    attack: 0,
    range: 0,
    cooldown: 0,
    train: ['cavalry'],
    pop: 0,
    dropoff: false,
    key: 'S',
  },
  tower: {
    name: 'Tour de guet',
    desc: 'Tire sur les unités ennemies qui approchent.',
    w: 2,
    h: 2,
    hp: 450,
    cost: { wood: 100, stone: 100 },
    time: 35,
    age: 1,
    vision: 12,
    attack: 9,
    range: 7.5,
    cooldown: 2,
    train: [],
    pop: 0,
    dropoff: false,
    key: 'T',
  },
};

/** Ordre des bâtiments dans le menu de construction (touches 1 à 7). */
export const BUILD_ORDER: BuildingKind[] = ['house', 'farm', 'storage', 'barracks', 'archery', 'stable', 'tower'];

export interface ResourceDef {
  name: string;
  res: ResType;
  amount: number;
  rate: number; // secondes par unité récoltée
  w: number;
  h: number;
}

export const RESOURCES: Record<ResourceKind, ResourceDef> = {
  tree: { name: 'Arbre', res: 'wood', amount: 100, rate: 1.0, w: 1, h: 1 },
  berry: { name: 'Buissons de baies', res: 'food', amount: 200, rate: 0.8, w: 1, h: 1 },
  gold: { name: 'Mine d\'or', res: 'gold', amount: 800, rate: 1.3, w: 2, h: 2 },
  stone: { name: 'Carrière de pierre', res: 'stone', amount: 800, rate: 1.4, w: 2, h: 2 },
};

export const DIFFICULTY: Record<Difficulty, { label: string; thinkEvery: number; villagers: number; attackBase: number; bonus: number }> = {
  facile: { label: 'Facile', thinkEvery: 2.2, villagers: 14, attackBase: 9, bonus: 0.75 },
  normal: { label: 'Normal', thinkEvery: 1.4, villagers: 22, attackBase: 7, bonus: 1 },
  difficile: { label: 'Difficile', thinkEvery: 0.9, villagers: 28, attackBase: 6, bonus: 1.25 },
};

export const MAP_SIZES = {
  petite: { label: 'Petite (80)', size: 80 },
  moyenne: { label: 'Moyenne (110)', size: 110 },
  grande: { label: 'Grande (140)', size: 140 },
} as const;
