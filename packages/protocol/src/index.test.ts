import { describe, expect, it } from 'vitest';
import {
  decodePeerMessage,
  encodePeerMessage,
  isPeerMessage,
  type PeerMessage,
  PROTOCOL_VERSION,
} from './index.js';

describe('isPeerMessage', () => {
  it.each<PeerMessage>([
    { t: 'hello', version: PROTOCOL_VERSION, fingerprint: 0xdeadbeef, inputWords: 1 },
    // An older build's hello (no inputWords) still parses, so it is refused for its version.
    { t: 'hello', version: 5, fingerprint: 1 },
    {
      t: 'hello',
      version: PROTOCOL_VERSION,
      fingerprint: 1,
      inputWords: 16,
      settings: 3,
      ack: true,
    },
    { t: 'refuse', reason: 'input-mismatch' },
    { t: 'welcome', player: 1, players: 2, seed: -5, inputDelay: 2 },
    { t: 'welcome', player: 1, players: 2, seed: 0, inputDelay: 2, options: [3, -1] },
    { t: 'refuse', reason: 'content-mismatch' },
    { t: 'inputs', player: 0, start: 0, bits: [1], advantage: -3 },
    { t: 'inputs', player: 1, start: 10, bits: [5, 0, 0xffffffff] },
    { t: 'inputs', player: 1, start: 10, bits: [5], advantage: 2, ack: 0 },
    { t: 'inputs', player: 1, start: 10, bits: [5], ack: 120 },
    { t: 'inputs', player: 1, start: 10, bits: new Array(256).fill(7) },
    { t: 'checksum', frame: 10, hash: 123 },
    { t: 'ping', time: 12.5 },
    { t: 'pong', time: 12.5 },
    { t: 'watch', version: PROTOCOL_VERSION, fingerprint: 1 },
    { t: 'watch', version: PROTOCOL_VERSION, fingerprint: 1, inputWords: 2, next: 0 },
    { t: 'watching', players: 2, seed: -1, inputDelay: 2, options: [4] },
    { t: 'frames', start: 0, words: [1, 2] },
    { t: 'frames', start: 60, words: new Array(256).fill(1), checksums: [[61, 0xffffffff]] },
  ])('accepts %j', (value) => {
    expect(isPeerMessage(value)).toBe(true);
  });

  it.each([
    null,
    42,
    {},
    { t: 'nope' },
    { t: 'hello', version: -1, fingerprint: 0, inputWords: 1 },
    { t: 'hello', version: 3, fingerprint: 2 ** 32, inputWords: 1 },
    { t: 'hello', version: 6, fingerprint: 1, inputWords: 0 },
    { t: 'hello', version: 6, fingerprint: 1, inputWords: 17 },
    { t: 'welcome', player: 2, players: 2, seed: 0, inputDelay: 2 },
    { t: 'welcome', player: 0, players: 2, seed: 0.5, inputDelay: 2 },
    { t: 'welcome', player: 0, players: 2, seed: 0, inputDelay: 99 },
    { t: 'welcome', player: 0, players: 2, seed: 0, inputDelay: 2, options: [0.5] },
    { t: 'welcome', player: 0, players: 2, seed: 0, inputDelay: 2, options: new Array(17).fill(0) },
    { t: 'refuse', reason: 'because' },
    { t: 'inputs', player: 0, start: 1, bits: [1], advantage: 5000 },
    { t: 'inputs', player: 0, start: 1, bits: [] },
    { t: 'inputs', player: 0, start: 1, bits: [1], ack: -1 },
    { t: 'inputs', player: 0, start: 1, bits: [1], ack: 2.5 },
    { t: 'inputs', player: 0, start: 1, bits: [1.5] },
    { t: 'inputs', player: 0, start: 1, bits: [2 ** 32] },
    { t: 'inputs', player: 0, start: 1, bits: new Array(257).fill(0) },
    { t: 'checksum', frame: 1 },
    { t: 'ping', time: Number.NaN },
    { t: 'watch', version: 6 },
    { t: 'watch', version: 6, fingerprint: 1, next: -1 },
    { t: 'watch', version: 6, fingerprint: 1, inputWords: 17 },
    { t: 'watching', players: 0, seed: 0, inputDelay: 2 },
    { t: 'watching', players: 2, seed: 0, inputDelay: 17 },
    { t: 'frames', start: 0, words: [] },
    { t: 'frames', start: 0, words: new Array(257).fill(0) },
    { t: 'frames', start: 0, words: [1], checksums: [[1]] },
    { t: 'frames', start: 0, words: [1], checksums: new Array(17).fill([1, 1]) },
  ])('rejects %j', (value) => {
    expect(isPeerMessage(value)).toBe(false);
  });
});

describe('encode / decode', () => {
  it('round-trips messages', () => {
    const m: PeerMessage = { t: 'inputs', player: 1, start: 99, bits: [1, 2, 3] };
    expect(decodePeerMessage(encodePeerMessage(m))).toEqual(m);
  });

  it('returns null for malformed bytes', () => {
    expect(decodePeerMessage(new TextEncoder().encode('{nope'))).toBeNull();
    expect(decodePeerMessage(new TextEncoder().encode('{"t":"nope"}'))).toBeNull();
  });
});
