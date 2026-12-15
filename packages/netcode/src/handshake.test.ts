import { decodePeerMessage, encodePeerMessage, PROTOCOL_VERSION } from '@tickback/protocol';
import { describe, expect, it } from 'vitest';
import { HandshakeError, hostHandshake, joinHandshake } from './handshake.js';
import type { Transport } from './transport.js';

/** Two transports that deliver asynchronously and drop a share of packets. */
function lossyPair(loss = 0): [Transport, Transport] {
  const handlers: Set<(from: number, payload: Uint8Array) => void>[] = [new Set(), new Set()];
  let n = 0;
  const make = (self: number, other: number): Transport => ({
    localPeer: self,
    send: (to, payload) => {
      if (to !== other) return;
      n++;
      if ((Math.imul(n, 2654435761) >>> 0) % 100 < loss * 100) return; // reproducible loss
      const copy = payload.slice();
      setTimeout(() => {
        for (const h of handlers[other] ?? []) h(self, copy);
      }, 1);
    },
    onMessage: (h) => {
      handlers[self]?.add(h);
      return () => handlers[self]?.delete(h);
    },
    close: () => {},
  });
  return [make(0, 1), make(1, 0)];
}

const settings = { players: 2, seed: 1234, inputDelay: 3, options: [2, 7] };
const fast = { retryMs: 5, timeoutMs: 1000 };

describe('handshake', () => {
  it('agrees on slots and settings', async () => {
    const [h, g] = lossyPair();
    const [host, guest] = await Promise.all([
      hostHandshake(h, 1, { fingerprint: 77, settings, ...fast }),
      joinHandshake(g, 0, { fingerprint: 77, ...fast }),
    ]);
    expect(host.localPlayer).toBe(0);
    expect(guest.localPlayer).toBe(1);
    expect(guest.settings).toEqual(settings);
    host.dispose();
    guest.dispose();
  });

  it('survives a lossy channel (hello and welcome are repeated)', async () => {
    const [h, g] = lossyPair(0.5);
    const [host, guest] = await Promise.all([
      hostHandshake(h, 1, { fingerprint: 1, settings, ...fast }),
      joinHandshake(g, 0, { fingerprint: 1, ...fast }),
    ]);
    expect(guest.settings.seed).toBe(1234);
    host.dispose();
  });

  it('refuses mismatched protocol versions on both sides, with a clear reason', async () => {
    const [h, g] = lossyPair();
    const results = await Promise.allSettled([
      hostHandshake(h, 1, { fingerprint: 1, settings, ...fast }),
      joinHandshake(g, 0, { fingerprint: 1, version: PROTOCOL_VERSION - 1, ...fast }),
    ]);
    for (const r of results) {
      expect(r.status).toBe('rejected');
      const error = (r as PromiseRejectedResult).reason as HandshakeError;
      expect(error).toBeInstanceOf(HandshakeError);
      expect(error.reason).toBe('protocol-mismatch');
      expect(error.message).toMatch(/different version/);
    }
  });

  it('refuses a different input width, and agrees on the same one', async () => {
    const [h, g] = lossyPair();
    const [host, guest] = await Promise.allSettled([
      hostHandshake(h, 1, { fingerprint: 1, settings, inputWords: 2, ...fast }),
      joinHandshake(g, 0, { fingerprint: 1, ...fast }),
    ]);
    expect((host as PromiseRejectedResult).reason.reason).toBe('input-mismatch');
    expect((guest as PromiseRejectedResult).reason.reason).toBe('input-mismatch');

    const [h2, g2] = lossyPair();
    const both = await Promise.all([
      hostHandshake(h2, 1, { fingerprint: 1, settings, inputWords: 2, ...fast }),
      joinHandshake(g2, 0, { fingerprint: 1, inputWords: 2, ...fast }),
    ]);
    expect(both[1].settings).toEqual(settings);
    for (const r of both) r.dispose();
  });

  it('refuses a hello from a build before inputWords existed, for its version', async () => {
    const [h, old] = lossyPair();
    const answers: unknown[] = [];
    old.onMessage((_, payload) => answers.push(decodePeerMessage(payload)));
    const host = hostHandshake(h, 1, { fingerprint: 1, settings, ...fast });
    old.send(0, encodePeerMessage({ t: 'hello', version: 5, fingerprint: 1 }));
    const error = await host.then(
      () => null,
      (e: unknown) => e as HandshakeError,
    );
    expect(error?.reason).toBe('protocol-mismatch');
    expect(error?.remote).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 20)); // let the refusal arrive
    expect(answers).toContainEqual({ t: 'refuse', reason: 'protocol-mismatch' });
  });

  it('refuses different content', async () => {
    const [h, g] = lossyPair();
    const [host, guest] = await Promise.allSettled([
      hostHandshake(h, 1, { fingerprint: 1, settings, ...fast }),
      joinHandshake(g, 0, { fingerprint: 2, ...fast }),
    ]);
    expect((host as PromiseRejectedResult).reason.reason).toBe('content-mismatch');
    expect((guest as PromiseRejectedResult).reason.reason).toBe('content-mismatch');
  });

  it('times out when nobody answers', async () => {
    const [h] = lossyPair();
    await expect(
      hostHandshake(h, 1, { fingerprint: 1, settings, retryMs: 5, timeoutMs: 30 }),
    ).rejects.toMatchObject({ reason: 'timeout', remote: false });
  });
});
