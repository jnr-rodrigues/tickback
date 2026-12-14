import { describe, expect, it } from 'vitest';
import { HandshakeError, peerHandshake } from './handshake.js';
import { meshTransport } from './mesh.js';
import { PeerLink } from './peer-link.js';
import { RollbackSession } from './session.js';
import { SimulatedNetwork } from './simulated-network.js';
import { type CounterState, counterGame, createCounterState, scriptedInput } from './test-game.js';
import type { Transport } from './transport.js';

const FRAME_MS = 1000 / 60;
const DELAY = 2;

/** A full mesh: one simulated point-to-point network per pair of players. */
function mesh(players: number, conditions = { latencyMs: 40, jitterMs: 10, lossRate: 0.05 }) {
  let now = 0;
  const nets: SimulatedNetwork[] = [];
  const links = Array.from({ length: players }, () => new Map<number, Transport>());
  for (let a = 0; a < players; a++) {
    for (let b = a + 1; b < players; b++) {
      const net = new SimulatedNetwork(conditions, { seed: a * 31 + b, now: () => now });
      nets.push(net);
      links[a]?.set(b, net.createTransport(a));
      links[b]?.set(a, net.createTransport(b));
    }
  }
  return {
    transports: links.map((l, p) => meshTransport(p, l)),
    nets,
    advance(ms: number) {
      now += ms;
      for (const n of nets) n.pump(now);
    },
    get now() {
      return now;
    },
    calm() {
      for (const n of nets) n.conditions = { latencyMs: 0, jitterMs: 0, lossRate: 0 };
    },
  };
}

function reference(players: number, frames: number): Map<number, number> {
  const game = counterGame(players);
  const s = createCounterState(players);
  const hashes = new Map<number, number>();
  for (let f = 0; f < frames; f++) {
    hashes.set(f, game.hash(s) >>> 0);
    game.step(
      s,
      Array.from({ length: players }, (_, p) => (f < DELAY ? 0 : scriptedInput(p, f))),
    );
  }
  return hashes;
}

describe('mesh sessions', () => {
  it.each([4, 6])('%i players over lossy point-to-point links stay in sync', (players) => {
    const m = mesh(players);
    const ids = Array.from({ length: players }, (_, p) => p);
    const peers = ids.map((p) => {
      const session = new RollbackSession<CounterState>(
        counterGame(players),
        createCounterState(players),
        {
          localPlayer: p,
          inputDelay: DELAY,
          maxRollback: 10,
        },
      );
      const link = new PeerLink(session, m.transports[p] as Transport, ids, { now: () => m.now });
      const checksums = new Map<number, number>();
      session.subscribeChecksums((frame, hash) => checksums.set(frame, hash));
      return { p, session, link, checksums };
    });
    const tick = () => {
      m.advance(FRAME_MS);
      for (const peer of peers) {
        if (peer.session.canAdvance())
          peer.link.sendInput(scriptedInput(peer.p, peer.session.frame + DELAY));
        peer.session.advance();
      }
    };
    for (let i = 0; i < 400; i++) tick();
    m.calm();
    for (let i = 0; i < 40; i++) tick();

    const ref = reference(players, 500);
    for (const peer of peers) {
      expect(peer.session.desync).toBeNull();
      const confirmed = [...peer.checksums].filter(([f]) => f <= peer.session.confirmedFrame);
      expect(confirmed.length).toBeGreaterThan(200);
      for (const [frame, hash] of confirmed)
        expect(hash, `player ${peer.p} frame ${frame}`).toBe(ref.get(frame));
    }
  });

  it('routes each message only through the link of its player', () => {
    const got: number[] = [];
    const fake = (peer: number): Transport & { deliver(from: number): void } => {
      const handlers = new Set<(from: number, p: Uint8Array) => void>();
      return {
        localPeer: 0,
        sent: [] as number[],
        send: () => got.push(peer),
        onMessage: (h) => {
          handlers.add(h);
          return () => handlers.delete(h);
        },
        close: () => got.push(-peer),
        deliver: (from) => {
          for (const h of handlers) h(from, new Uint8Array([from]));
        },
      } as Transport & { deliver(from: number): void };
    };
    const a = fake(1);
    const b = fake(2);
    const t = meshTransport(
      0,
      new Map([
        [1, a],
        [2, b],
      ]),
    );
    t.send(2, new Uint8Array());
    t.send(9, new Uint8Array()); // nobody: dropped
    const heard: number[] = [];
    const stop = t.onMessage((from) => heard.push(from));
    a.deliver(1);
    a.deliver(2); // a link claiming to be someone else is ignored
    b.deliver(2);
    stop();
    b.deliver(2);
    t.close();
    expect(got).toEqual([2, -1, -2]);
    expect(heard).toEqual([1, 2]);
  });
});

describe('peerHandshake', () => {
  const settings = { players: 4, seed: 99, inputDelay: 2, options: [1, 5] };
  const fast = { retryMs: 5, timeoutMs: 2000, fingerprint: 77 };

  /** Real timers over a lossy async pair, any two player ids. */
  function pair(a: number, b: number, loss = 0.3): [Transport, Transport] {
    const handlers = new Map<number, Set<(from: number, p: Uint8Array) => void>>([
      [a, new Set()],
      [b, new Set()],
    ]);
    let n = 0;
    const make = (self: number, other: number): Transport => ({
      localPeer: self,
      send: (to, payload) => {
        if (to !== other) return;
        n++;
        if ((Math.imul(n, 2654435761) >>> 0) % 100 < loss * 100) return;
        const copy = payload.slice();
        setTimeout(() => {
          for (const h of handlers.get(other) ?? []) h(self, copy);
        }, 1);
      },
      onMessage: (h) => {
        handlers.get(self)?.add(h);
        return () => handlers.get(self)?.delete(h);
      },
      close: () => {},
    });
    return [make(a, b), make(b, a)];
  }

  it('both sides agree over a lossy link, and keep answering until disposed', async () => {
    const [x, y] = pair(2, 3);
    const [r2, r3] = await Promise.all([
      peerHandshake(x, 3, { ...fast, settings, localPlayer: 2 }),
      peerHandshake(y, 2, { ...fast, settings, localPlayer: 3 }),
    ]);
    expect(r2).toMatchObject({ localPlayer: 2, settings });
    expect(r3).toMatchObject({ localPlayer: 3, settings });
    r2.dispose();
    r3.dispose();
  });

  it('refuses a player who was told different settings', async () => {
    const [x, y] = pair(0, 1, 0);
    const results = await Promise.allSettled([
      peerHandshake(x, 1, { ...fast, settings, localPlayer: 0 }),
      peerHandshake(y, 0, { ...fast, settings: { ...settings, seed: 100 }, localPlayer: 1 }),
    ]);
    for (const r of results) {
      expect(r.status).toBe('rejected');
      expect((r as PromiseRejectedResult).reason).toBeInstanceOf(HandshakeError);
      expect(((r as PromiseRejectedResult).reason as HandshakeError).reason).toBe(
        'settings-mismatch',
      );
    }
  });

  it('still refuses other content first', async () => {
    const [x, y] = pair(0, 1, 0);
    const [a] = await Promise.allSettled([
      peerHandshake(x, 1, { ...fast, settings, localPlayer: 0 }),
      peerHandshake(y, 0, { ...fast, fingerprint: 78, settings, localPlayer: 1 }),
    ]);
    expect(((a as PromiseRejectedResult).reason as HandshakeError).reason).toBe('content-mismatch');
  });
});
