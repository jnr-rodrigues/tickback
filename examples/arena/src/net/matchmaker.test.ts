import { describe, expect, it } from 'vitest';
import { matchmakerUrl } from './matchmaker.js';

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
