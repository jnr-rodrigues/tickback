import { parseMap, parseWeapon } from '@tickback/content';
import mapJson from '../../content/maps/training-yard.json';
import weaponJson from '../../content/weapons/sidearm-basic.json';
import { type ArenaConfig, createArenaConfig } from './config.js';

/** The example's content, validated at load time like any third-party game would do. */
export const trainingYard: ArenaConfig = createArenaConfig(
  parseMap(mapJson),
  parseWeapon(weaponJson),
);
