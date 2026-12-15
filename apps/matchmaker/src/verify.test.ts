import {
  encodeRuns,
  PROTOCOL_VERSION,
  REPLAY_FORMAT,
  REPLAY_VERSION,
  type Replay,
} from '@tickback/protocol';
import { describe, expect, it } from 'vitest';
import { crossCheck } from './verify.js';

export function fakeReplay(inputs: number[][], extra: Partial<Replay> = {}): Replay {
  return {
    format: REPLAY_FORMAT,
    version: REPLAY_VERSION,
    protocol: PROTOCOL_VERSION,
    fingerprint: 42,
    settings: { players: inputs.length, seed: 7, inputDelay: 2, options: [1, 5] },
    inputWords: 1,
    frames: inputs[0]?.length ?? 0,
    inputs: inputs.map((list) => encodeRuns(list)),
    checksums: [[0, 1]],
    ...extra,
  };
}

describe('crossCheck', () => {
  const a = [1, 1, 2, 2, 3];
  const b = [9, 9, 9, 8, 8];

  it('accepts agreeing replays and keeps only the frames they share', () => {
    const result = crossCheck([fakeReplay([a, b]), fakeReplay([a.slice(0, 3), b.slice(0, 3)])]);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.replay.frames).toBe(3);
  });

  it('catches a player rewriting the opponent inputs', () => {
    const tampered = [...b];
    tampered[1] = 0;
    expect(crossCheck([fakeReplay([a, b]), fakeReplay([a, tampered])])).toEqual({
      ok: false,
      reason: 'inputs of player 2 differ at frame 1',
    });
  });

  it('rejects different builds, settings or broken replays', () => {
    expect(crossCheck([fakeReplay([a, b]), fakeReplay([a, b], { fingerprint: 43 })]).ok).toBe(
      false,
    );
    expect(
      crossCheck([
        fakeReplay([a, b]),
        fakeReplay([a, b], { settings: { players: 2, seed: 8, inputDelay: 2 } }),
      ]).ok,
    ).toBe(false);
    expect(crossCheck([{ nope: true }])).toMatchObject({
      ok: false,
      reason: expect.stringContaining('invalid replay'),
    });
    expect(crossCheck([])).toEqual({ ok: false, reason: 'no replay' });
  });
});
