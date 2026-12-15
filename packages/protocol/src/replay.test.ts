import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { PROTOCOL_VERSION } from './index.js';
import {
  decodeRuns,
  encodeRuns,
  parseReplay,
  type Replay,
  ReplayError,
  replayMatchesBuild,
} from './replay.js';

const valid: Replay = {
  format: 'tickback-replay',
  version: 2,
  protocol: PROTOCOL_VERSION,
  fingerprint: 123,
  settings: { players: 2, seed: -9, inputDelay: 2 },
  inputWords: 1,
  frames: 5,
  inputs: [
    [
      [0, 2],
      [7, 3],
    ],
    [[1, 5]],
  ],
  checksums: [
    [0, 11],
    [5, 22],
  ],
};

describe('input runs', () => {
  it('round-trip any input list', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 3 }), { maxLength: 200 }), (values) => {
        expect(decodeRuns(encodeRuns(values))).toEqual(values);
      }),
    );
    expect(encodeRuns([4, 4, 4, 1])).toEqual([
      [4, 3],
      [1, 1],
    ]);
  });

  it('round-trip inputs of several words', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 4 }),
        fc.array(fc.integer({ min: 0, max: 2 }), { maxLength: 120 }),
        (words, raw) => {
          const values = raw.slice(0, raw.length - (raw.length % words));
          const runs = encodeRuns(values, words);
          for (const run of runs) expect(run).toHaveLength(words + 1);
          expect(decodeRuns(runs)).toEqual(values);
        },
      ),
    );
    // A run continues only while every word repeats.
    expect(encodeRuns([1, 2, 1, 2, 1, 3], 2)).toEqual([
      [1, 2, 2],
      [1, 3, 1],
    ]);
  });
});

describe('parseReplay', () => {
  it('accepts a valid replay (also after a JSON round trip)', () => {
    expect(parseReplay(JSON.parse(JSON.stringify(valid)))).toEqual(valid);
    const withOptions = { ...valid, settings: { ...valid.settings, options: [2] } };
    expect(parseReplay(JSON.parse(JSON.stringify(withOptions)))).toEqual(withOptions);
  });

  const broken: [string, unknown][] = [
    ['null', null],
    ['format', { ...valid, format: 'other' }],
    ['protocol', { ...valid, protocol: -1 }],
    ['fingerprint', { ...valid, fingerprint: 2 ** 32 }],
    ['settings', { ...valid, settings: { players: 0, seed: 0, inputDelay: 0 } }],
    ['seed', { ...valid, settings: { players: 2, seed: 0.5, inputDelay: 0 } }],
    ['options', { ...valid, settings: { ...valid.settings, options: ['map'] } }],
    ['frames', { ...valid, frames: -1 }],
    ['player count', { ...valid, inputs: [valid.inputs[0]] }],
    ['coverage', { ...valid, frames: 6 }],
    ['run', { ...valid, inputs: [[[0, 0]], [[1, 5]]] }],
    ['run shape', { ...valid, inputs: ['x', [[1, 5]]] }],
    ['checksums', { ...valid, checksums: 'x' }],
    ['checksum frame', { ...valid, checksums: [[9, 1]] }],
  ];
  it.each(broken)('rejects a bad %s', (_, value) => {
    expect(() => parseReplay(value)).toThrow(ReplayError);
  });

  it('accepts 64-bit inputs', () => {
    const wide = {
      ...valid,
      inputWords: 2,
      inputs: [
        [[0, 0xffffffff, 5]],
        [
          [7, 1, 2],
          [7, 2, 3],
        ],
      ],
    };
    expect(parseReplay(JSON.parse(JSON.stringify(wide)))).toEqual(wide);
    expect(() => parseReplay({ ...wide, inputWords: 1 })).toThrow(/bad input run/);
    expect(() => parseReplay({ ...wide, inputWords: 17 })).toThrow(/input words/);
    expect(() => parseReplay({ ...wide, inputWords: undefined })).toThrow(/input words/);
  });

  it('still loads version 1 replays, as one input word', () => {
    const { inputWords: _, ...rest } = valid;
    const v1 = { ...rest, version: 1, protocol: 5 };
    expect(parseReplay(JSON.parse(JSON.stringify(v1)))).toEqual({
      ...v1,
      version: 2,
      inputWords: 1,
    });
  });

  it('explains version mismatches', () => {
    expect(() => parseReplay({ ...valid, version: 9 })).toThrow(/version 9/);
  });

  it('tells whether this build can reproduce it', () => {
    expect(replayMatchesBuild(valid, 123)).toBe(true);
    expect(replayMatchesBuild(valid, 124)).toBe(false);
    // Playback reads inputs from the file: the recording's peer protocol does not matter.
    expect(replayMatchesBuild({ ...valid, protocol: 1 }, 123)).toBe(true);
  });
});
