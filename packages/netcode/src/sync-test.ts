import type { RollbackGame } from './game.js';

/** Outcome of {@link runSyncTest}: ok, or the first frame where a rollback changed the result. */
export type SyncTestResult =
  | { readonly ok: true; readonly frames: number; readonly finalHash: number }
  | {
      readonly ok: false;
      readonly frame: number;
      readonly expected: number;
      readonly actual: number;
    };

/**
 * Runs the game while forcing a rollback of `depth` frames after every frame,
 * and checks that re-simulating always reproduces the same state hash.
 * Catches non-determinism (Math.random, Date, unordered iteration) and
 * incomplete `clone` implementations long before two real peers desync.
 *
 * @param inputsFor - Every player's input for a frame, laid out as `step` gets them.
 */
export function runSyncTest<S>(
  game: RollbackGame<S>,
  initial: S,
  inputsFor: (frame: number) => readonly number[],
  frames: number,
  depth = 8,
): SyncTestResult {
  const state = game.clone(initial);
  const starts: S[] = [];
  const inputs: (readonly number[])[] = [];

  for (let f = 0; f < frames; f++) {
    starts.push(game.clone(state));
    inputs.push(inputsFor(f));
    if (starts.length > depth) {
      starts.shift();
      inputs.shift();
    }
    game.step(state, inputs[inputs.length - 1] as readonly number[]);
    const expected = game.hash(state) >>> 0;

    // Rewind to the oldest kept frame and replay up to now.
    const replay = game.clone(starts[0] as S);
    for (const frameInputs of inputs) game.step(replay, frameInputs);
    const actual = game.hash(replay) >>> 0;
    if (actual !== expected) return { ok: false, frame: f, expected, actual };
  }
  return { ok: true, frames, finalHash: game.hash(state) >>> 0 };
}
