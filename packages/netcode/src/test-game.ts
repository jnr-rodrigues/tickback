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

/** The counter game with `words` input words per player, every word mixed into the state. */
export function wideCounterGame(players: number, words: number): RollbackGame<CounterState> {
  return {
    players,
    inputWords: words,
    step(s, inputs) {
      for (let p = 0; p < players; p++) {
        let v = s.values[p] as number;
        for (let w = 0; w < words; w++)
          v = (Math.imul(v, 31) + (inputs[p * words + w] as number)) | 0;
        s.values[p] = (v + s.frame) | 0;
      }
      s.frame++;
    },
    clone: (s) => ({ frame: s.frame, values: s.values.slice() }),
    hash: counterGame(players).hash,
  };
}

/** Scripted wide input: word 0 changes every 8 frames, the others on their own rhythm, high bits set. */
export const scriptedWideInput = (player: number, frame: number, words: number): number[] =>
  Array.from({ length: words }, (_, w) =>
    w === 0
      ? (scriptedInput(player, frame) | 0x80000000) >>> 0
      : Math.imul(Math.floor(frame / (5 + w)) + player + 1, 0x9e3779b1) >>> 0,
  );
