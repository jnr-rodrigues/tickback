import { describe, expect, it } from 'vitest';
import type { RollbackGame } from './game.js';
import { runSyncTest } from './sync-test.js';
import { type CounterState, counterGame, createCounterState, scriptedInput } from './test-game.js';

const inputs = (f: number) => [scriptedInput(0, f), scriptedInput(1, f)];

describe('runSyncTest', () => {
  it('passes for a deterministic game', () => {
    const result = runSyncTest(counterGame(2), createCounterState(2), inputs, 300);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.frames).toBe(300);
  });

  it('catches Math.random in step', () => {
    const base = counterGame(2);
    const game: RollbackGame<CounterState> = {
      ...base,
      step(s, i) {
        base.step(s, i);
        if (Math.random() < 0.5) s.values[1] = (s.values[1] as number) + 1;
      },
    };
    expect(runSyncTest(game, createCounterState(2), inputs, 300).ok).toBe(false);
  });

  it('catches a clone that shares state', () => {
    const base = counterGame(2);
    const game: RollbackGame<CounterState> = {
      ...base,
      clone: (s) => ({ frame: s.frame, values: s.values }),
    };
    const result = runSyncTest(game, createCounterState(2), inputs, 50);
    expect(result.ok).toBe(false);
  });
});
