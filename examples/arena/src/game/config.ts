import {
  type Ability,
  type Character,
  type GameMap,
  solidBoxes,
  type Weapon,
} from '@tickback/content';
import { type Aabb, AabbGrid, type Fixed, fx, fxFromFloat } from '@tickback/sim';

/** A weapon as the rules use it: integers and Q16.16 only. */
export interface WeaponConfig {
  readonly id: string;
  readonly name: string;
  readonly damage: number;
  readonly fireIntervalTicks: number;
  readonly magazine: number;
  readonly reloadTicks: number;
  /** Half-width of the random spread cone, in binary-angle units. */
  readonly spread: number;
  readonly pellets: number;
  readonly bulletSpeed: Fixed;
  readonly rangeTicks: number;
  readonly equipTicks: number;
}

/** An ability as the rules use it. `kind` is an index in the ability-kind registry. */
export interface AbilityConfig {
  readonly id: string;
  readonly name: string;
  readonly kind: number;
  readonly cooldownTicks: number;
  readonly charges: number;
  readonly durationTicks: number;
  /** Q16.16 parameters; their meaning depends on the kind. */
  readonly radius: Fixed;
  readonly speed: Fixed;
  readonly amount: Fixed;
}

export interface CharacterConfig {
  readonly id: string;
  readonly name: string;
  readonly maxHp: number;
  /** Movement multiplier, Q16.16. */
  readonly speed: Fixed;
  readonly abilities: readonly AbilityConfig[];
}

/** Everything the rules need, converted once to fixed-point. */
export interface ArenaConfig {
  readonly mapId: string;
  readonly mapName: string;
  /** Renderer theme (visual only). */
  readonly tileset: string;
  /** Visual only: rain, sandstorm... (undefined = clear). */
  readonly weather: string | undefined;
  readonly width: Fixed;
  readonly height: Fixed;
  readonly walls: readonly Aabb[];
  /** `walls` in a grid, so movement and shots only test the walls near them. Rebuild it when replacing `walls`. */
  readonly wallGrid: AabbGrid;
  readonly spawns: readonly (readonly [Fixed, Fixed])[];
  /** Terrain areas, in whole map units (polygons are tested with integers). */
  readonly zones: readonly {
    readonly kind: string;
    /** Movement speed multiplier inside the zone (Q16.16). */
    readonly speed: Fixed;
    readonly polygon: readonly (readonly [number, number])[];
  }[];
  /** Weapon slots, in key order (1, 2, ...). */
  readonly weapons: readonly WeaponConfig[];
  /** Playable characters, in slot order. */
  readonly characters: readonly CharacterConfig[];
  readonly playerRadius: Fixed;
  readonly playerSpeed: Fixed;
  readonly bulletRadius: Fixed;
  readonly respawnTicks: number;
  /** Kills that win the match (0 = endless, as in the local demo). */
  readonly scoreToWin: number;
  /** Frames at the start of a match during which players may still change character. */
  readonly warmupTicks: number;
}

export const toWeaponConfig = (w: Weapon): WeaponConfig => ({
  id: w.id,
  name: w.name,
  damage: w.damage,
  fireIntervalTicks: w.fireIntervalTicks,
  magazine: w.magazine,
  reloadTicks: w.reloadTicks,
  spread: Math.round((w.spread * 65536) / 360),
  pellets: w.pellets,
  bulletSpeed: fxFromFloat(w.bulletSpeed),
  rangeTicks: w.rangeTicks,
  equipTicks: w.equipTicks,
});

/** Weapons in slot order, then by id: the same order on every peer. */
export const sortWeapons = (weapons: readonly Weapon[]): Weapon[] =>
  [...weapons].sort((a, b) => a.slot - b.slot || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

const bySlot = <T extends { slot: number; id: string }>(a: T, b: T) =>
  a.slot - b.slot || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Content the rules need besides the map. */
export interface Roster {
  readonly weapons: readonly Weapon[];
  readonly characters: readonly Character[];
  readonly abilities: readonly Ability[];
  /** Resolves an ability kind id to its registry index (throws if unknown). */
  readonly kindIndex: (kind: string) => number;
}

export function toCharacterConfigs(roster: Roster): CharacterConfig[] {
  const abilities = new Map(roster.abilities.map((a) => [a.id, a]));
  return [...roster.characters].sort(bySlot).map((c) => ({
    id: c.id,
    name: c.name,
    maxHp: c.maxHp,
    speed: fxFromFloat(c.speed),
    abilities: c.abilities.map((id) => {
      const a = abilities.get(id);
      if (!a) throw new Error(`character ${c.id}: unknown ability ${id}`);
      return {
        id: a.id,
        name: a.name,
        kind: roster.kindIndex(a.kind),
        cooldownTicks: a.cooldownTicks,
        charges: a.charges,
        durationTicks: a.durationTicks,
        radius: fx(a.radius ?? 0),
        speed: fxFromFloat(a.speed ?? 0),
        amount: fxFromFloat(a.amount ?? 0),
      };
    }),
  }));
}

/** Grid cell side: a few player widths, about the size of a typical wall. */
const WALL_CELL = fx(64);

export function createArenaConfig(map: GameMap, roster: Roster): ArenaConfig {
  const { weapons } = roster;
  if (weapons.length === 0) throw new Error('the arena needs at least one weapon');
  const characters = toCharacterConfigs(roster);
  if (characters.length === 0) throw new Error('the arena needs at least one character');
  const walls = solidBoxes(map).map((w) => ({ x: fx(w.x), y: fx(w.y), w: fx(w.w), h: fx(w.h) }));
  return {
    mapId: map.id,
    mapName: map.name,
    tileset: map.visual.tileset,
    weather: map.visual.weather,
    width: fx(map.size.w),
    height: fx(map.size.h),
    // Walls and solid props both block movement and shots.
    walls,
    wallGrid: new AabbGrid(walls, WALL_CELL),
    spawns: map.spawns.map(([x, y]) => [fx(x), fx(y)] as const),
    zones: map.zones.map((z) => ({
      kind: z.kind,
      speed: fxFromFloat(z.effect.speed ?? 1),
      polygon: z.polygon.map(([x, y]) => [Math.trunc(x), Math.trunc(y)] as const),
    })),
    weapons: sortWeapons(weapons).map(toWeaponConfig),
    characters,
    playerRadius: fx(12),
    playerSpeed: fxFromFloat(2.75),
    bulletRadius: fx(3),
    respawnTicks: 90,
    warmupTicks: 60,
    scoreToWin: 0,
  };
}
