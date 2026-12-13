import { describe, expect, it } from 'vitest';
import { isPeerMessage, PROTOCOL_VERSION } from './index.js';

describe('isPeerMessage', () => {
  it('accepts well-formed messages', () => {
    expect(isPeerMessage({ t: 'hello', version: PROTOCOL_VERSION, player: 0 })).toBe(true);
    expect(isPeerMessage({ t: 'input', frame: 10, player: 1, bits: 5 })).toBe(true);
    expect(isPeerMessage({ t: 'checksum', frame: 10, hash: 123 })).toBe(true);
  });

  it.each([
    null,
    42,
    {},
    { t: 'nope' },
    { t: 'hello', version: -1, player: 0 },
    { t: 'input', frame: 1.5, player: 0, bits: 0 },
    { t: 'checksum', frame: 1 },
  ])('rejects %j', (value) => {
    expect(isPeerMessage(value)).toBe(false);
  });
});
