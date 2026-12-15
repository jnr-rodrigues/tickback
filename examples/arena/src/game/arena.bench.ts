// Arena step cost on the shipped training yard and on a large generated map.
// Content is read from disk here (no Vite), so this runs under scripts/bench.ts.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAbility, parseCharacter, parseMap, parseWeapon } from '@tickback/content';
import { type Aabb, AabbGrid, fx } from '@tickback/sim';
import { abilityKinds } from './abilities.js';
import { type ArenaConfig, createArenaConfig, sortWeapons } from './config.js';
import { encodeInput } from './input.js';
import { arenaGame, createArenaState } from './rules.js';

const contentDir = fileURLToPath(new URL('../../content/', import.meta.url));
const load = <T>(kind: string, parse: (raw: unknown) => T): T[] =>
  readdirSync(join(contentDir, kind))
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => parse(JSON.parse(readFileSync(join(contentDir, kind, f), 'utf8'))));

const roster = {
  weapons: sortWeapons(load('weapons', parseWeapon)),
  characters: load('characters', parseCharacter),
  abilities: load('abilities', parseAbility),
  kindIndex: (kind: string) => abilityKinds.indexOf(kind),
};
const yardMap = load('maps', parseMap).find((m) => m.id === 'training-yard');
if (!yardMap) throw new Error('arena.bench: content/maps/training-yard.json is missing');
const trainingYard = createArenaConfig(yardMap, roster);

/** 2800×2800 with 80 walls and 6 spawns, from a fixed seed. */
function largeMap(cell: number): ArenaConfig {
  let s = 145;
  const next = (n: number) => {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    return s % n;
  };
  const walls: Aabb[] = [];
  for (let i = 0; i < 80; i++) {
    const long = next(60) + 40;
    const [w, h] = next(2) ? [long, 16] : [16, long];
    walls.push({ x: fx(40 + next(2700)), y: fx(40 + next(2700)), w: fx(w), h: fx(h) });
  }
  const spawns = [0, 1, 2, 3, 4, 5].map(
    (i) => [fx(400 + (i % 3) * 1000), fx(i < 3 ? 400 : 2400)] as const,
  );
  return {
    ...trainingYard,
    mapId: 'bench-large',
    width: fx(2800),
    height: fx(2800),
    walls,
    // With a cell as big as the map, every query returns every wall: the cost before the grid.
    wallGrid: new AabbGrid(walls, cell),
    spawns,
    zones: [],
  };
}

/** Players wander, turn and shoot all the time, so bullets are always in flight. */
const input = (player: number, frame: number) => {
  const phase = (frame >> 4) + player * 3;
  return encodeInput({
    up: phase % 4 === 0,
    down: phase % 4 === 2,
    left: phase % 5 === 1,
    right: phase % 5 === 3,
    fire: frame % 4 < 2,
    aim: (frame * 397 + player * 11000) & 0xffff,
  });
};

function stepper(config: ArenaConfig, players: number): () => void {
  const game = arenaGame(config, players);
  const state = createArenaState(config, players, 0x5eed);
  const inputs = new Array<number>(players).fill(0);
  let frame = 0;
  return () => {
    for (let p = 0; p < players; p++) inputs[p] = input(p, frame);
    game.step(state, inputs);
    frame++;
  };
}

/** Picked up by scripts/bench.ts. */
export const benchmarks: Record<string, () => void> = {
  'arena › step, training yard, 2 players': stepper(trainingYard, 2),
  'arena › step, 2800² map, 80 walls, 6 players': stepper(largeMap(fx(64)), 6),
  'arena › step, same map, testing every wall': stepper(largeMap(fx(4096)), 6),
};
