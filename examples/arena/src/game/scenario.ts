import type { ArenaConfig } from './config.js';
import { trainingYard } from './content.js';
import { encodeInput } from './input.js';
import { arenaGame, createArenaState } from './rules.js';

/**
 * Scripted 1v1 used to prove determinism: both players move, turn and shoot
 * in patterns that exercise collision, trigonometry, spread RNG and respawns.
 */
export function scenarioInput(player: number, frame: number): number {
  const phase = (frame >> 5) + player * 3;
  return encodeInput({
    up: phase % 4 === 0,
    down: phase % 4 === 2,
    left: phase % 5 === 1,
    right: phase % 5 === 3,
    fire: frame % 7 < 3,
    reload: frame % 211 === 0,
    aim: (frame * 397 + player * 20000) & 0xffff,
    // Cycle through the weapon slots now and then.
    ...(frame % 300 === 150 ? { weapon: ((frame / 300) | 0) + player } : {}),
    // Player 2 picks the second character during warm-up; both use abilities.
    character: player === 1 && frame >= 10 ? 1 : 0,
    abilities: [(frame + player * 40) % 120 < 3, (frame + player * 55) % 170 < 3],
  });
}

/** Runs the scripted match (by default on the training yard) and returns the final state hash. */
export function runScenario(frames: number, config: ArenaConfig = trainingYard): number {
  const game = arenaGame(config, 2);
  const state = createArenaState(config, 2, 0x5eed);
  for (let f = 0; f < frames; f++) game.step(state, [scenarioInput(0, f), scenarioInput(1, f)]);
  return game.hash(state);
}
