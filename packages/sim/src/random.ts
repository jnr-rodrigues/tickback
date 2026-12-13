/**
 * Mulberry32: a tiny, fast PRNG built only from 32-bit integer operations.
 * The state lives in the game state (a plain number), so rolling back the
 * state also rolls back the random sequence.
 */
export function nextRandom(state: number): { value: number; state: number } {
  const next = (state + 0x6d2b79f5) | 0;
  let t = next;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return { value: (t ^ (t >>> 14)) >>> 0, state: next };
}

/** Uniform integer in [0, max) (modulo; slightly biased for large max). Prefer `rngInt`. */
export function randomInt(state: number, max: number): { value: number; state: number } {
  const r = nextRandom(state);
  return { value: r.value % max, state: r.state };
}

/**
 * Anything that keeps its RNG state in a `rng` field: a world, a plain game
 * state object, a per-system substate. The helpers below advance it in place.
 */
export interface RngHolder {
  /** The generator state (Mulberry32), an int32. */
  rng: number;
}

const TWO_32 = 4294967296;
const MAX_RANGE = 1 << 21;

/** Next raw uint32. */
export function rngNext(h: RngHolder): number {
  const r = nextRandom(h.rng);
  h.rng = r.state;
  return r.value;
}

/**
 * Unbiased-enough integer in [0, max), via multiply-high. `max` is limited
 * to 2^21 so `value * max` stays an exact integer in every engine.
 */
export function rngInt(h: RngHolder, max: number): number {
  if (!Number.isInteger(max) || max < 1 || max > MAX_RANGE) {
    throw new RangeError(`rngInt: max must be an integer in [1, ${MAX_RANGE}]`);
  }
  return Math.floor((rngNext(h) * max) / TWO_32);
}

/** Integer in [min, max], both inclusive. */
export const rngRange = (h: RngHolder, min: number, max: number): number =>
  min + rngInt(h, max - min + 1);

/** True with probability numerator / denominator. */
export const rngChance = (h: RngHolder, numerator: number, denominator: number): boolean =>
  rngInt(h, denominator) < numerator;

/** Uniform pick from a non-empty list. */
export function rngPick<T>(h: RngHolder, items: readonly T[]): T {
  if (items.length === 0) throw new RangeError('rngPick: empty list');
  return items[rngInt(h, items.length)] as T;
}

/** Integer in [-half, +half]: weapon spread, jitter, small offsets. */
export const rngSpread = (h: RngHolder, half: number): number => rngRange(h, -half, half);

/**
 * Derives an independent seed (e.g. one stream per system or per player)
 * from a base seed and a stream number.
 */
export function rngFork(seed: number, stream: number): number {
  return nextRandom((seed ^ Math.imul(stream + 1, 0x9e3779b9)) | 0).value | 0;
}
