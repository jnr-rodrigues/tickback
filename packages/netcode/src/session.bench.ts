import { RollbackSession } from './session.js';
import { counterGame, createCounterState } from './test-game.js';

const game = counterGame(2);

/**
 * One iteration = `depth` frames simulated on predictions, then the real
 * remote inputs arrive (all different) and the next advance rolls back
 * `depth` frames and re-simulates them.
 */
function rollbackOf(depth: number): () => void {
  const s = new RollbackSession(game, createCounterState(2), {
    localPlayer: 0,
    inputDelay: 0,
    maxRollback: depth + 1,
  });
  return () => {
    const from = s.frame;
    for (let i = 0; i < depth; i++) {
      s.addLocalInput(1);
      s.advance();
    }
    for (let f = from; f < from + depth; f++) s.addRemoteInput(1, f, (f % 7) + 1);
    s.addLocalInput(1);
    s.addRemoteInput(1, s.frame, 1);
    s.advance();
  };
}

/** Picked up by scripts/bench.ts. */
export const benchmarks: Record<string, () => void> = {
  'netcode › 8 frames + rollback of 8': rollbackOf(8),
  'netcode › 2 frames + rollback of 2': rollbackOf(2),
};
