import type { GameMap, Weapon } from '@tickback/content';
import { type Aabb, type Fixed, fx, fxFromFloat } from '@tickback/sim';

/** Everything the rules need, converted once to fixed-point. */
export interface ArenaConfig {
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
  readonly weapon: {
    readonly damage: number;
    readonly fireIntervalTicks: number;
    readonly magazine: number;
    readonly reloadTicks: number;
    /** Half-width of the random spread cone, in binary-angle units. */
    readonly spread: number;
  };
  readonly playerRadius: Fixed;
  readonly playerSpeed: Fixed;
  readonly bulletSpeed: Fixed;
  readonly bulletRadius: Fixed;
  readonly bulletTtl: number;
  readonly maxHp: number;
  readonly respawnTicks: number;
}

export function createArenaConfig(map: GameMap, weapon: Weapon): ArenaConfig {
  return {
    width: fx(map.size.w),
    height: fx(map.size.h),
    walls: map.walls.map((w) => ({ x: fx(w.x), y: fx(w.y), w: fx(w.w), h: fx(w.h) })),
    spawns: map.spawns.map(([x, y]) => [fx(x), fx(y)] as const),
    zones: map.zones.map((z) => ({
      kind: z.kind,
      speed: fxFromFloat(z.effect.speed ?? 1),
      polygon: z.polygon.map(([x, y]) => [Math.trunc(x), Math.trunc(y)] as const),
    })),
    weapon: {
      damage: weapon.damage,
      fireIntervalTicks: weapon.fireIntervalTicks,
      magazine: weapon.magazine,
      reloadTicks: weapon.reloadTicks,
      spread: Math.round((weapon.spread * 65536) / 360),
    },
    playerRadius: fx(12),
    playerSpeed: fxFromFloat(2.75),
    bulletSpeed: fx(9),
    bulletRadius: fx(3),
    bulletTtl: 80,
    maxHp: 100,
    respawnTicks: 90,
  };
}
