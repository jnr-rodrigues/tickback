import { describe, expect, it } from 'vitest';
import { PeerLink } from './peer-link.js';
import { RollbackSession } from './session.js';
import { type NetworkConditions, SimulatedNetwork } from './simulated-network.js';
import { type CounterState, counterGame, createCounterState, scriptedInput } from './test-game.js';

const FRAME_MS = 1000 / 60;
const DELAY = 2;

/** Reference: what the state must be at the start of each frame. */
function referenceHashes(players: number, frames: number): number[] {
  const game = counterGame(players);
  const s = createCounterState(players);
  const hashes = [game.hash(s)];
  for (let f = 0; f < frames; f++) {
    const inputs = Array.from({ length: players }, (_, p) => (f < DELAY ? 0 : scriptedInput(p, f)));
    game.step(s, inputs);
    hashes.push(game.hash(s));
  }
  return hashes;
}

function playOnline(
  players: number,
  ticks: number,
  conditions: Partial<NetworkConditions>,
  seed = 7,
) {
  let now = 0;
  const net = new SimulatedNetwork(conditions, { seed, now: () => now });
  const game = counterGame(players);
  const ids = Array.from({ length: players }, (_, p) => p);
  const peers = ids.map((p) => {
    const session = new RollbackSession<CounterState>(game, createCounterState(players), {
      localPlayer: p,
      inputDelay: DELAY,
      maxRollback: 10,
    });
    const link = new PeerLink(session, net.createTransport(p), ids, { now: () => now });
    const checksums = new Map<number, number>();
    const forward = session.onChecksum;
    session.onChecksum = (frame, hash) => {
      checksums.set(frame, hash);
      forward?.(frame, hash);
    };
    return { p, session, link, checksums };
  });

  const tick = () => {
    now += FRAME_MS;
    for (const peer of peers) {
      if (!peer.session.canAdvance()) {
        peer.session.advance(); // counts the stall
        continue;
      }
      peer.link.sendInput(scriptedInput(peer.p, peer.session.frame + DELAY));
      peer.session.advance();
    }
    net.pump(now);
  };
  for (let i = 0; i < ticks; i++) tick();
  // Calm the network down and let everything arrive.
  net.conditions = { latencyMs: 0, jitterMs: 0, lossRate: 0 };
  for (let i = 0; i < 30; i++) tick();
  return { peers, net };
}

describe('RollbackSession', () => {
  it('validates its options', () => {
    const game = counterGame(2);
    const init = createCounterState(2);
    expect(() => new RollbackSession(game, init, { localPlayer: 2 })).toThrow(RangeError);
    expect(() => new RollbackSession(game, init, { localPlayer: 0, inputDelay: -1 })).toThrow(
      RangeError,
    );
    expect(() => new RollbackSession(game, init, { localPlayer: 0, maxRollback: 0 })).toThrow(
      RangeError,
    );
  });

  it('runs ahead on predictions, then stalls when the remote is silent', () => {
    const s = new RollbackSession(counterGame(2), createCounterState(2), {
      localPlayer: 0,
      inputDelay: 2,
      maxRollback: 8,
    });
    let advanced = 0;
    for (let i = 0; i < 20; i++) {
      s.addLocalInput(1);
      if (s.advance()) advanced++;
    }
    expect(advanced).toBe(10); // maxRollback + inputDelay
    expect(s.stats.stalls).toBe(10);
  });

  it('rolls back to the first mispredicted frame and lands on the exact state', () => {
    const game = counterGame(2);
    const s = new RollbackSession(game, createCounterState(2), { localPlayer: 0, inputDelay: 0 });
    for (let f = 0; f < 6; f++) {
      s.addLocalInput(1);
      s.advance(); // remote predicted as 0
    }
    for (let f = 0; f < 6; f++) s.addRemoteInput(1, f, f === 0 ? 0 : 5); // differs from frame 1
    s.addLocalInput(1);
    s.advance();
    expect(s.stats.rollbacks).toBe(1);
    expect(s.stats.lastRollbackDepth).toBe(5);

    const ref = createCounterState(2);
    for (let f = 0; f < 7; f++) game.step(ref, [1, f === 0 ? 0 : 5]);
    expect(game.hash(s.state as CounterState)).toBe(game.hash(ref));
  });

  it('ignores its own player, out-of-range players and duplicate inputs', () => {
    const s = new RollbackSession(counterGame(2), createCounterState(2), {
      localPlayer: 0,
      inputDelay: 0,
    });
    s.addRemoteInput(0, 0, 9);
    s.addRemoteInput(5, 0, 9);
    s.addRemoteInput(1, 0, 3);
    s.addRemoteInput(1, 0, 4);
    expect(s.confirmedFrame).toBe(-1); // player 0 has not confirmed frame 0 yet
    s.addLocalInput(0);
    expect(s.confirmedFrame).toBe(0);
    expect(s.localInputs(0, 3)).toEqual([0]);
  });

  it.each([
    ['clean network', { latencyMs: 0, jitterMs: 0, lossRate: 0 }],
    ['50 ms + jitter', { latencyMs: 50, jitterMs: 20, lossRate: 0 }],
    ['80 ms, 15% loss', { latencyMs: 80, jitterMs: 30, lossRate: 0.15 }],
  ])('keeps two peers in sync with the reference over a %s', (_name, conditions) => {
    const ticks = 600;
    const { peers } = playOnline(2, ticks, conditions);
    const reference = referenceHashes(2, ticks + 40);
    for (const peer of peers) {
      expect(peer.session.desync).toBeNull();
      expect(peer.checksums.size).toBeGreaterThan(ticks * 0.9);
      for (const [frame, hash] of peer.checksums) expect(hash).toBe(reference[frame]);
    }
    if (conditions.latencyMs > 0) {
      expect(peers[0]?.session.stats.rollbacks).toBeGreaterThan(0);
    }
  });

  it('supports more than two players', () => {
    const ticks = 300;
    const { peers } = playOnline(4, ticks, { latencyMs: 40, jitterMs: 10, lossRate: 0.05 });
    const reference = referenceHashes(4, ticks + 40);
    for (const peer of peers) {
      expect(peer.session.desync).toBeNull();
      for (const [frame, hash] of peer.checksums) expect(hash).toBe(reference[frame]);
    }
  });

  it('measures round-trip time', () => {
    const { peers } = playOnline(2, 120, { latencyMs: 40, jitterMs: 0, lossRate: 0 });
    expect(peers[0]?.link.rttMs).toBeGreaterThan(0);
    expect(peers[0]?.link.remoteFrame.get(1)).toBeGreaterThan(100);
  });

  it('reports a desync when peers diverge', () => {
    let now = 0;
    const net = new SimulatedNetwork({}, { now: () => now });
    const honest = counterGame(2);
    const broken = {
      ...honest,
      step: (s: CounterState, inputs: readonly number[]) => {
        honest.step(s, inputs);
        if (s.frame === 30) s.values[0] = 12345; // a non-deterministic bug, on one peer only
      },
    };
    const a = new RollbackSession(honest, createCounterState(2), { localPlayer: 0 });
    const b = new RollbackSession(broken, createCounterState(2), { localPlayer: 1 });
    const la = new PeerLink(a, net.createTransport(0), [0, 1], { now: () => now });
    const lb = new PeerLink(b, net.createTransport(1), [0, 1], { now: () => now });
    const seen: number[] = [];
    b.onDesync = (d) => seen.push(d.frame);
    for (let i = 0; i < 60; i++) {
      now += FRAME_MS;
      la.sendInput(1);
      a.advance();
      lb.sendInput(2);
      b.advance();
      net.pump(now);
    }
    expect(a.desync?.frame).toBe(30);
    expect(seen).toEqual([30]);
    la.close();
    lb.close();
  });
});

describe('time sync', () => {
  /**
   * Peer 1's clock runs 3% fast (it gets an extra tick every ~33). Without
   * time sync it keeps hitting the rollback limit; with it, it waits a frame
   * now and then and both peers stay close.
   */
  function skewed(withSync: boolean) {
    let now = 0;
    const net = new SimulatedNetwork({ latencyMs: 40, jitterMs: 5 }, { seed: 3, now: () => now });
    const game = counterGame(2);
    const peers = [0, 1].map((p) => {
      const session = new RollbackSession(game, createCounterState(2), {
        localPlayer: p,
        inputDelay: DELAY,
        maxRollback: 10,
      });
      const link = new PeerLink(session, net.createTransport(p), [0, 1], { now: () => now });
      return { p, session, link };
    });
    let waits = 0;
    const tick = (peer: (typeof peers)[number]) => {
      if (withSync && peer.link.shouldWait()) {
        waits++;
        return;
      }
      if (peer.session.canAdvance())
        peer.link.sendInput(scriptedInput(peer.p, peer.session.frame + DELAY));
      peer.session.advance();
    };
    const gaps: number[] = [];
    for (let i = 0; i < 2000; i++) {
      now += FRAME_MS;
      for (const peer of peers) tick(peer);
      if (i % 33 === 0) tick(peers[1] as (typeof peers)[number]);
      net.pump(now);
      gaps.push(Math.abs((peers[1]?.session.frame ?? 0) - (peers[0]?.session.frame ?? 0)));
    }
    const late = gaps.slice(1000);
    return {
      waits,
      stalls: peers[1]?.session.stats.stalls ?? 0,
      meanGap: late.reduce((a, b) => a + b, 0) / late.length,
      desync: peers.some((p) => p.session.desync),
    };
  }

  it('keeps a fast-clock peer close instead of stalling at the limit', () => {
    const off = skewed(false);
    const on = skewed(true);
    expect(off.desync || on.desync).toBe(false);
    expect(on.waits).toBeGreaterThan(0);
    expect(on.stalls).toBeLessThan(off.stalls / 4);
    expect(on.meanGap).toBeLessThan(off.meanGap / 2);
  });

  it('reports zero advantage before hearing from the remote', () => {
    const net = new SimulatedNetwork({}, { now: () => 0 });
    const s = new RollbackSession(counterGame(2), createCounterState(2), { localPlayer: 0 });
    const link = new PeerLink(s, net.createTransport(0), [0, 1], { now: () => 0 });
    expect(link.localAdvantage()).toBe(0);
    expect(link.shouldWait()).toBe(false);
  });
});
