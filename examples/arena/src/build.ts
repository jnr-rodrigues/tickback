import { fnv1aString } from '@tickback/sim';
import mapJson from '../content/maps/training-yard.json';
import weaponJson from '../content/weapons/sidearm-basic.json';
import { runScenario } from './game/scenario.js';

/**
 * Peers (and replays) must run identical rules and content. The fingerprint
 * covers the content files and the rules themselves (a short scripted
 * match), so any change to either is caught instead of silently desyncing.
 */
export const fingerprint = fnv1aString(JSON.stringify([mapJson, weaponJson]), runScenario(600));

export const APP = 'tickback arena example';
