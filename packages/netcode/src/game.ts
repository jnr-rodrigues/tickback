/** Most 32-bit words a player's input may have per frame. */
export const MAX_INPUT_WORDS = 16;

/**
 * One player's input for one frame: a uint32, or, for games with
 * `inputWords` above 1, that many uint32 words.
 */
export type Input = number | readonly number[];

/**
 * What a game must provide to be rolled back. `step` must be deterministic:
 * the same state and inputs always produce the same next state, on every
 * machine. `clone` must copy everything `step` reads or writes.
 */
export interface RollbackGame<S> {
  /** Number of players; player ids are 0..players-1. */
  readonly players: number;
  /**
   * 32-bit words in one player's input per frame, from 1 (the default) to
   * {@link MAX_INPUT_WORDS}. Every peer must use the same value.
   */
  readonly inputWords?: number;
  /**
   * Advances `state` by one frame, in place. `inputs` holds `inputWords`
   * uint32 words per player, player by player: word `k` of player `p` is
   * `inputs[p * inputWords + k]` (with one word, simply `inputs[p]`).
   */
  step(state: S, inputs: readonly number[]): void;
  /** Returns an independent copy of `state`. */
  clone(state: S): S;
  /** Cheap, deterministic hash of `state`. */
  hash(state: S): number;
}

/** The game's `inputWords`, checked (1 when the game does not set it). */
export function inputWordsOf(game: RollbackGame<unknown>): number {
  const words = game.inputWords ?? 1;
  if (!Number.isInteger(words) || words < 1 || words > MAX_INPUT_WORDS) {
    throw new RangeError(`inputWords must be an integer in [1, ${MAX_INPUT_WORDS}], got ${words}`);
  }
  return words;
}
