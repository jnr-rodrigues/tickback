import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { iceConfigFromEnv, iceServersFor } from './ice.js';

describe('ICE servers per match', () => {
  it('sends only STUN when there is no TURN', () => {
    expect(iceServersFor({}, 'm_1-0')).toEqual([{ urls: ['stun:stun.l.google.com:19302'] }]);
  });

  it('mints expiring TURN credentials in the coturn REST scheme', () => {
    const [, turn] = iceServersFor(
      { turn: ['turn:t.example:3478'], turnSecret: 's3cret', ttlSeconds: 600 },
      'm_1-0',
      1_700_000_000_000,
    );
    expect(turn?.username).toBe('1700000600:m_1-0');
    // Same check coturn does with --use-auth-secret.
    const expected = createHmac('sha1', 's3cret').update('1700000600:m_1-0').digest('base64');
    expect(turn).toEqual({
      urls: ['turn:t.example:3478'],
      username: '1700000600:m_1-0',
      credential: expected,
    });
  });

  it('passes fixed credentials through, and drops TURN without any', () => {
    expect(
      iceServersFor({ turn: ['turn:x'], turnUsername: 'u', turnPassword: 'p' }, 'l')[1],
    ).toEqual({
      urls: ['turn:x'],
      username: 'u',
      credential: 'p',
    });
    expect(iceServersFor({ turn: ['turn:x'] }, 'l')).toHaveLength(1);
  });

  it('reads the environment', () => {
    expect(
      iceConfigFromEnv({
        TURN_URLS: 'turn:a:3478, turns:a:5349',
        TURN_SECRET: 'k',
        TURN_TTL: '120',
        STUN_URLS: 'stun:a',
      }),
    ).toEqual({
      stun: ['stun:a'],
      turn: ['turn:a:3478', 'turns:a:5349'],
      turnSecret: 'k',
      ttlSeconds: 120,
    });
  });
});
