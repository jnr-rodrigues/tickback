import type { RollbackGame } from './game.js';

/** Tiny order-sensitive game used by the netcode tests and benchmarks. */
export interface CounterState {
  frame: number;
  values: Int32Array;
}

export const createCounterState = (players: number): CounterState => ({
  frame: 0,
  values: new Int32Array(players),
});

export function counterGame(players: number): RollbackGame<CounterState> {
  return {
    players,
    step(s, inputs) {
      for (let p = 0; p < players; p++) {
        s.values[p] = (Math.imul(s.values[p] as number, 31) + (inputs[p] as number) + s.frame) | 0;
      }
      s.frame++;
    },
    clone: (s) => ({ frame: s.frame, values: s.values.slice() }),
    hash(s) {
      let h = (0x811c9dc5 ^ s.frame) >>> 0;
      for (const v of s.values) h = Math.imul(h ^ v, 0x01000193) >>> 0;
      return h;
    },
  };
}

/** Deterministic "player input" that changes every 8 frames. */
export const scriptedInput = (player: number, frame: number): number =>
  (Math.imul((frame >> 3) + 1, 2654435761) + player * 97) >>> 28;
