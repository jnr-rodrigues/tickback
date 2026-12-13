import { type GameMap, parseMap, parseWeapon, type Weapon } from '@tickback/content';
import { type ArenaConfig, createArenaConfig, sortWeapons } from './config.js';

/*
 * Every JSON file in content/maps and content/weapons is part of the game:
 * adding a map or a weapon needs no code change. Files are validated at
 * load time (and in CI by `pnpm content:validate`).
 */
const mapFiles = import.meta.glob<unknown>('../../content/maps/*.json', {
  eager: true,
  import: 'default',
});
const weaponFiles = import.meta.glob<unknown>('../../content/weapons/*.json', {
  eager: true,
  import: 'default',
});

const byId = <T extends { id: string }>(a: T, b: T) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** All maps, sorted by id (a match refers to its map by index in this list). */
export const maps: readonly GameMap[] = Object.values(mapFiles).map(parseMap).sort(byId);
/** All weapons, in slot order. */
export const weapons: readonly Weapon[] = sortWeapons(Object.values(weaponFiles).map(parseWeapon));

/** One rules configuration per map, same index as `maps`. */
export const arenas: readonly ArenaConfig[] = maps.map((m) => createArenaConfig(m, weapons));

export const DEFAULT_MAP = Math.max(
  0,
  maps.findIndex((m) => m.id === 'training-yard'),
);

/** The arena for a map index (falls back to the default map). */
export const arenaFor = (index: number | undefined): ArenaConfig =>
  arenas[index ?? DEFAULT_MAP] ?? (arenas[DEFAULT_MAP] as ArenaConfig);

/** Kept for the scenario and tests: the original training yard. */
export const trainingYard: ArenaConfig = arenaFor(DEFAULT_MAP);
