import type { Ability, Character, GameMap, Weapon } from '@tickback/content';
import { fnv1aString } from '@tickback/sim';
import { abilities, characters, maps, weapons } from './game/content.js';
import { runScenario } from './game/scenario.js';

export interface GameplayContent {
  readonly maps: readonly GameMap[];
  readonly weapons: readonly Weapon[];
  readonly abilities: readonly Ability[];
  readonly characters: readonly Character[];
}

/**
 * Hash of the content that changes how the game plays. Looks are left out
 * (map `visual`, character `look`, and the `looks` files), so restyling
 * never breaks online play or old replays.
 */
export function contentFingerprint(content: GameplayContent, rulesHash: number): number {
  const gameplay = {
    maps: content.maps.map(({ visual: _visual, ...m }) => m),
    weapons: content.weapons,
    abilities: content.abilities,
    characters: content.characters.map(({ look: _look, ...c }) => c),
  };
  return fnv1aString(JSON.stringify(gameplay), rulesHash);
}

/**
 * Peers (and replays) must run identical rules and content. The fingerprint
 * covers the gameplay content and the rules themselves (a short scripted
 * match), so any change to either is caught instead of silently desyncing.
 */
export const fingerprint = contentFingerprint(
  { maps, weapons, abilities, characters },
  runScenario(600),
);

export const APP = 'tickback arena example';
