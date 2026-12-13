/**
 * What a game must provide to be rolled back. `step` must be deterministic:
 * the same state and inputs always produce the same next state, on every
 * machine. `clone` must copy everything `step` reads or writes.
 */
export interface RollbackGame<S> {
  /** Number of players; player ids are 0..players-1. */
  readonly players: number;
  /** Advances `state` by one frame, in place, using one uint32 input per player. */
  step(state: S, inputs: readonly number[]): void;
  /** Returns an independent copy of `state`. */
  clone(state: S): S;
  /** Cheap, deterministic hash of `state`. */
  hash(state: S): number;
}
