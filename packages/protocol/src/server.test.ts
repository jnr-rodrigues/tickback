import { describe, expect, it } from 'vitest';
import {
  isClientMessage,
  MAX_SERVER_MESSAGE,
  parseClientMessage,
  parseServerMessage,
} from './server.js';

describe('client messages', () => {
  it.each([
    { t: 'hello', v: 1, game: 'arena', build: 123 },
    { t: 'hello', v: 1, game: 'arena', build: -5, token: 'abc', name: 'Ana' },
    { t: 'queue', mode: '1v1' },
    { t: 'unqueue' },
    { t: 'party-create' },
    { t: 'party-join', code: 'K7Q2ZP' },
    { t: 'party-leave' },
    { t: 'signal', match: 'm1', to: 1, data: { sdp: 'x' } },
    { t: 'result', match: 'm1', replay: {} },
    { t: 'leave-match', match: 'm1' },
    { t: 'ready', check: 'c1', accept: true },
    { t: 'look', look: 'kunai' },
    { t: 'ready', check: 'c1', accept: false },
    { t: 'ping' },
  ])('accepts $t', (m) => {
    expect(isClientMessage(m)).toBe(true);
    expect(parseClientMessage(JSON.stringify(m))).toEqual(m);
  });

  it.each([
    null,
    [],
    { t: 'nope' },
    { t: 'hello', v: 1, game: 'arena' },
    { t: 'hello', v: 1, game: 'arena', build: 1.5 },
    { t: 'hello', v: 1, game: 'arena', build: 1, name: 'x'.repeat(25) },
    { t: 'queue', mode: '' },
    { t: 'signal', match: 'm1', to: -1, data: 1 },
    { t: 'signal', match: 'm1', to: 0 },
    { t: 'result', match: 'm1' },
    { t: 'ready', check: 'c1' },
    { t: 'look', look: '' },
    { t: 'look', look: 'x'.repeat(33) },
    { t: 'ready', check: '', accept: true },
    { t: 'ready', check: 'c1', accept: 'yes' },
  ])('rejects %j', (m) => {
    expect(isClientMessage(m)).toBe(false);
  });

  it('rejects text that is not JSON or too big', () => {
    expect(parseClientMessage('{')).toBeNull();
    expect(
      parseClientMessage(
        JSON.stringify({ t: 'result', match: 'm', replay: 'x'.repeat(MAX_SERVER_MESSAGE) }),
      ),
    ).toBeNull();
  });
});

describe('server messages', () => {
  it('parses known types only', () => {
    expect(parseServerMessage('{"t":"pong","time":1}')).toEqual({ t: 'pong', time: 1 });
    expect(parseServerMessage('{"t":"weird"}')).toBeNull();
    expect(parseServerMessage('{"t":"ready-update","check":"c","accepted":[0]}')).toEqual({
      t: 'ready-update',
      check: 'c',
      accepted: [0],
    });
    expect(parseServerMessage('nope')).toBeNull();
  });
});
