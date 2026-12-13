import type { GameMap, Weapon } from '@tickback/content';
import { type Aabb, type Fixed, fx, fxFromFloat } from '@tickback/sim';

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

/** Everything the rules need, converted once to fixed-point. */
export interface ArenaConfig {
  readonly mapId: string;
  readonly mapName: string;
  /** Renderer theme (visual only). */
  readonly tileset: string;
  readonly width: Fixed;
  readonly height: Fixed;
  readonly walls: readonly Aabb[];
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
  readonly playerRadius: Fixed;
  readonly playerSpeed: Fixed;
  readonly bulletRadius: Fixed;
  readonly maxHp: number;
  readonly respawnTicks: number;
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

export function createArenaConfig(map: GameMap, weapons: readonly Weapon[]): ArenaConfig {
  if (weapons.length === 0) throw new Error('the arena needs at least one weapon');
  return {
    mapId: map.id,
    mapName: map.name,
    tileset: map.visual.tileset,
    width: fx(map.size.w),
    height: fx(map.size.h),
    walls: map.walls.map((w) => ({ x: fx(w.x), y: fx(w.y), w: fx(w.w), h: fx(w.h) })),
    spawns: map.spawns.map(([x, y]) => [fx(x), fx(y)] as const),
    zones: map.zones.map((z) => ({
      kind: z.kind,
      speed: fxFromFloat(z.effect.speed ?? 1),
      polygon: z.polygon.map(([x, y]) => [Math.trunc(x), Math.trunc(y)] as const),
    })),
    weapons: sortWeapons(weapons).map(toWeaponConfig),
    playerRadius: fx(12),
    playerSpeed: fxFromFloat(2.75),
    bulletRadius: fx(3),
    maxHp: 100,
    respawnTicks: 90,
  };
}
