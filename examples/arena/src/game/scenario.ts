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
  });
}

/** Runs the scripted match and returns the final state hash. */
export function runScenario(frames: number): number {
  const game = arenaGame(trainingYard, 2);
  const state = createArenaState(trainingYard, 2, 0x5eed);
  for (let f = 0; f < frames; f++) game.step(state, [scenarioInput(0, f), scenarioInput(1, f)]);
  return game.hash(state);
}
