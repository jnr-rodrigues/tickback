import { decodePeerMessage, encodePeerMessage } from '@tickback/protocol';
import { describe, expect, it } from 'vitest';
import { PeerLink } from './peer-link.js';
import { RollbackSession } from './session.js';
import { SimulatedNetwork } from './simulated-network.js';
import { createCounterState, scriptedWideInput, wideCounterGame } from './test-game.js';
import type { Transport } from './transport.js';

const FRAME_MS = 1000 / 60;
const DELAY = 2;

/** `players` peers on one simulated network, each ticking like a game loop does. */
function match(
  players: number,
  words: number,
  options: { latencyMs?: number; lossRate?: number; old?: number } = {},
) {
  const clock = { now: 0 };
  const now = () => clock.now;
  const net = new SimulatedNetwork(
    { latencyMs: options.latencyMs ?? 30, jitterMs: 5, lossRate: options.lossRate ?? 0 },
    { seed: 3, now },
  );
  const game = wideCounterGame(players, words);
  const ids = Array.from({ length: players }, (_, p) => p);
  const peers = ids.map((p) => {
    const session = new RollbackSession(game, createCounterState(players), {
      localPlayer: p,
      inputDelay: DELAY,
      maxRollback: 12,
    });
    const transport =
      p === options.old ? withoutAcks(net.createTransport(p)) : net.createTransport(p);
    const checksums = new Map<number, number>();
    session.subscribeChecksums((frame, hash) => checksums.set(frame, hash));
    return { p, session, checksums, link: new PeerLink(session, transport, ids, { now }) };
  });
  const tick = () => {
    clock.now += FRAME_MS;
    for (const { p, session, link } of peers) {
      // A peer from before `update()` existed only sends while it can advance.
      if (p !== options.old) link.update();
      if (link.shouldWait()) continue;
      if (session.canAdvance()) link.sendInput(scriptedWideInput(p, session.frame + DELAY, words));
      session.advance();
    }
    net.pump(clock.now);
  };
  return { net, game, peers, tick };
}

/** A transport that strips `ack` from what it sends: a peer from before acks existed. */
function withoutAcks(transport: Transport): Transport {
  return {
    ...transport,
    localPeer: transport.localPeer,
    onMessage: transport.onMessage.bind(transport),
    close: transport.close.bind(transport),
    send(peer, bytes) {
      const m = decodePeerMessage(bytes);
      if (m?.t === 'inputs' && m.ack !== undefined) {
        const { ack: _, ...rest } = m;
        transport.send(peer, encodePeerMessage(rest));
      } else transport.send(peer, bytes);
    },
  };
}

describe('network outages', () => {
  it.each([
    [2, 1, 300],
    [2, 1, 1000],
    [2, 1, 3000],
    [2, 2, 1000],
    [3, 1, 1000],
    [3, 2, 3000],
  ])(
    '%i players, %i input words: a %i ms outage stalls the match, which then resumes',
    (players, words, outageMs) => {
      const m = match(players, words);
      for (let i = 0; i < 120; i++) m.tick();
      m.net.conditions.lossRate = 1;
      for (let i = 0; i < outageMs / FRAME_MS; i++) m.tick();
      const stalled = Math.max(...m.peers.map((x) => x.session.frame));
      m.net.conditions.lossRate = 0;
      for (let i = 0; i < 300; i++) m.tick();
      for (const { session } of m.peers) {
        // It played on: close to the 300 ticks that followed.
        expect(session.frame).toBeGreaterThan(stalled + 280);
        expect(session.confirmedFrame).toBeGreaterThan(stalled + 270);
        expect(session.desync).toBeNull();
      }
      // Every peer went through the same confirmed states, before and after the outage.
      const [first, ...others] = m.peers;
      let compared = 0;
      for (const [frame, hash] of first?.checksums ?? []) {
        for (const other of others) {
          const theirs = other.checksums.get(frame);
          if (theirs === undefined) continue;
          expect(theirs).toBe(hash);
          if (frame > stalled) compared++;
        }
      }
      expect(compared).toBeGreaterThan(200);
    },
  );

  it('a peer without acks or update() still plays with one that has them, through loss', () => {
    const m = match(2, 1, { lossRate: 0.15, latencyMs: 60, old: 1 });
    for (let i = 0; i < 600; i++) m.tick();
    for (const { session } of m.peers) {
      expect(session.confirmedFrame).toBeGreaterThan(500);
      expect(session.desync).toBeNull();
    }
  });
});
