import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchInviteIce, iceUrlFor, matchmakerUrl } from './matchmaker.js';

describe('matchmakerUrl', () => {
  it('lets a link point at a local matchmaker only', () => {
    expect(matchmakerUrl('localhost:8787', undefined)).toBe('ws://localhost:8787/ws');
    expect(matchmakerUrl('127.0.0.1:9000', undefined)).toBe('ws://localhost:9000/ws');
    expect(matchmakerUrl('evil.example:443', undefined)).toBeNull();
    expect(matchmakerUrl('wss://evil.example/ws', undefined)).toBeNull();
    expect(matchmakerUrl('localhost:99999', undefined)).toBeNull();
  });

  it('otherwise uses the matchmaker chosen at build time', () => {
    expect(matchmakerUrl(null, 'wss://mm.example/ws')).toBe('wss://mm.example/ws');
    expect(matchmakerUrl('evil.example:1', 'wss://mm.example/ws')).toBe('wss://mm.example/ws');
    expect(matchmakerUrl(null, 'javascript:alert(1)')).toBeNull();
    expect(matchmakerUrl(null, undefined)).toBeNull();
  });
});

describe('ICE servers for invite matches', () => {
  afterEach(() => vi.unstubAllGlobals());
  const answer = (status: number, body: unknown) =>
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(body), { status })),
    );

  it('finds the /ice endpoint next to the WebSocket', () => {
    expect(iceUrlFor('wss://mm.example.com/ws')).toBe('https://mm.example.com/ice');
    expect(iceUrlFor('ws://localhost:8787/ws')).toBe('http://localhost:8787/ice');
    expect(iceUrlFor('wss://example.com/mm/ws')).toBe('https://example.com/mm/ice');
  });

  it('uses the servers the matchmaker hands out', async () => {
    const iceServers = [
      { urls: ['stun:stun.example.com'] },
      { urls: ['turn:turn.example.com:3478'], username: '1:invite-1', credential: 'c' },
    ];
    answer(200, { iceServers });
    expect(await fetchInviteIce('wss://mm.example.com/ws')).toEqual(iceServers);
  });

  it('falls back (null) on errors, refusals and malformed answers', async () => {
    answer(429, { error: 'rate_limited' });
    expect(await fetchInviteIce('wss://mm.example.com/ws')).toBeNull();
    answer(200, { iceServers: [{ urls: 42 }] });
    expect(await fetchInviteIce('wss://mm.example.com/ws')).toBeNull();
    answer(200, { iceServers: [] });
    expect(await fetchInviteIce('wss://mm.example.com/ws')).toBeNull();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('network down');
      }),
    );
    expect(await fetchInviteIce('wss://mm.example.com/ws')).toBeNull();
  });
});
