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

/** Uniform integer in [0, max). */
export function randomInt(state: number, max: number): { value: number; state: number } {
  const r = nextRandom(state);
  return { value: r.value % max, state: r.state };
}
