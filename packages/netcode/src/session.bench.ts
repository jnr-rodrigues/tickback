import { RollbackSession } from './session.js';
import { counterGame, createCounterState, wideCounterGame } from './test-game.js';

/**
 * One iteration = `depth` frames simulated on predictions, then the real
 * remote inputs arrive (all different) and the next advance rolls back
 * `depth` frames and re-simulates them.
 */
function rollbackOf(depth: number, words = 1): () => void {
  const game = words === 1 ? counterGame(2) : wideCounterGame(2, words);
  const input = (bits: number) =>
    words === 1 ? bits : Array.from({ length: words }, (_, w) => bits + w);
  const s = new RollbackSession(game, createCounterState(2), {
    localPlayer: 0,
    inputDelay: 0,
    maxRollback: depth + 1,
  });
  return () => {
    const from = s.frame;
    for (let i = 0; i < depth; i++) {
      s.addLocalInput(input(1));
      s.advance();
    }
    for (let f = from; f < from + depth; f++) s.addRemoteInput(1, f, input((f % 7) + 1));
    s.addLocalInput(input(1));
    s.addRemoteInput(1, s.frame, input(1));
    s.advance();
  };
}

/** Picked up by scripts/bench.ts. */
export const benchmarks: Record<string, () => void> = {
  'netcode › 8 frames + rollback of 8': rollbackOf(8),
  'netcode › 2 frames + rollback of 2': rollbackOf(2),
  'netcode › 8 frames + rollback of 8, 64-bit inputs': rollbackOf(8, 2),
};
