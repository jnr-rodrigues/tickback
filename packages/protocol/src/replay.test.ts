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
  version: 1,
  protocol: PROTOCOL_VERSION,
  fingerprint: 123,
  settings: { players: 2, seed: -9, inputDelay: 2 },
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

  it('explains version mismatches', () => {
    expect(() => parseReplay({ ...valid, version: 9 })).toThrow(/version 9/);
  });

  it('tells whether this build can reproduce it', () => {
    expect(replayMatchesBuild(valid, 123)).toBe(true);
    expect(replayMatchesBuild(valid, 124)).toBe(false);
    expect(replayMatchesBuild({ ...valid, protocol: 1 }, 123)).toBe(false);
  });
});
