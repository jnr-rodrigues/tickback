import {
  type Ability,
  type Character,
  type GameMap,
  type Look,
  parseAbility,
  parseCharacter,
  parseLook,
  parseMap,
  parseWeapon,
  type Weapon,
} from '@tickback/content';
import { abilityKinds } from './abilities.js';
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

const abilityFiles = import.meta.glob<unknown>('../../content/abilities/*.json', {
  eager: true,
  import: 'default',
});
const characterFiles = import.meta.glob<unknown>('../../content/characters/*.json', {
  eager: true,
  import: 'default',
});

const lookFiles = import.meta.glob<unknown>('../../content/looks/*.json', {
  eager: true,
  import: 'default',
});

const byId = <T extends { id: string }>(a: T, b: T) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** All maps, sorted by id (a match refers to its map by index in this list). */
export const maps: readonly GameMap[] = Object.values(mapFiles).map(parseMap).sort(byId);
/** All weapons, in slot order. */
export const weapons: readonly Weapon[] = sortWeapons(Object.values(weaponFiles).map(parseWeapon));

export const abilities: readonly Ability[] = Object.values(abilityFiles)
  .map(parseAbility)
  .sort(byId);
export const characters: readonly Character[] = Object.values(characterFiles)
  .map(parseCharacter)
  .sort((a, b) => a.slot - b.slot || byId(a, b));

/** Weapon looks by weapon id. Renderer only: not in the fingerprint. */
export const looks: ReadonlyMap<string, Look> = new Map(
  Object.values(lookFiles)
    .map(parseLook)
    .map((l) => [l.weapon, l]),
);

const roster = {
  weapons,
  characters,
  abilities,
  kindIndex: (kind: string) => abilityKinds.indexOf(kind),
};

/** One rules configuration per map, same index as `maps`. */
export const arenas: readonly ArenaConfig[] = maps.map((m) => createArenaConfig(m, roster));

export const DEFAULT_MAP = Math.max(
  0,
  maps.findIndex((m) => m.id === 'training-yard'),
);

/** The arena for a map index (falls back to the default map). */
const ranked = new Map<string, ArenaConfig>();

/**
 * The arena for a map index (falls back to the default map), optionally
 * with a kill target that ends the match (match option 1).
 */
export function arenaFor(index: number | undefined, scoreToWin = 0): ArenaConfig {
  const base = arenas[index ?? DEFAULT_MAP] ?? (arenas[DEFAULT_MAP] as ArenaConfig);
  if (!scoreToWin) return base;
  const key = `${base.mapId}:${scoreToWin}`;
  let config = ranked.get(key);
  if (!config) {
    config = { ...base, scoreToWin };
    ranked.set(key, config);
  }
  return config;
}

/** Kills to win a matchmaker match. */
export const RANKED_SCORE = 5;

/** Kept for the scenario and tests: the original training yard. */
export const trainingYard: ArenaConfig = arenaFor(DEFAULT_MAP);
