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
    { t: 'hello', version: PROTOCOL_VERSION, player: 0 },
    { t: 'inputs', player: 1, start: 10, bits: [5, 0, 0xffffffff] },
    { t: 'checksum', frame: 10, hash: 123 },
    { t: 'ping', time: 12.5 },
    { t: 'pong', time: 12.5 },
  ])('accepts %j', (value) => {
    expect(isPeerMessage(value)).toBe(true);
  });

  it.each([
    null,
    42,
    {},
    { t: 'nope' },
    { t: 'hello', version: -1, player: 0 },
    { t: 'inputs', player: 0, start: 1, bits: [] },
    { t: 'inputs', player: 0, start: 1, bits: [1.5] },
    { t: 'inputs', player: 0, start: 1, bits: [2 ** 32] },
    { t: 'inputs', player: 0, start: 1, bits: new Array(65).fill(0) },
    { t: 'checksum', frame: 1 },
    { t: 'ping', time: Number.NaN },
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
