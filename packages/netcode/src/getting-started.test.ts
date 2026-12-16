// The code of docs/guides/getting-started.md, kept compiling and working.
// If this file changes, update the guide (and the other way round).
import { type Fixed, fnv1aWords, fx, fxMul } from '@tickback/sim';
import { describe, expect, it } from 'vitest';
import type { RollbackGame } from './game.js';
import { PeerLink } from './peer-link.js';
import { RollbackSession } from './session.js';
import { SimulatedNetwork } from './simulated-network.js';
import { runSyncTest } from './sync-test.js';

interface State {
  frame: number;
  x: Fixed[]; // one position per player
}

const SPEED = fx(3);

const game: RollbackGame<State> = {
  players: 2,
  step(s, inputs) {
    inputs.forEach((bits, p) => {
      const dir = (bits & 1 ? 1 : 0) - (bits & 2 ? 1 : 0); // right, left
      s.x[p] = ((s.x[p] ?? 0) + fxMul(SPEED, fx(dir))) | 0;
    });
    s.frame++;
  },
  clone: (s) => ({ frame: s.frame, x: [...s.x] }),
  hash: (s) => fnv1aWords(Int32Array.from([s.frame, ...s.x])),
};

describe('getting started guide', () => {
  it('step 2: the sync test passes', () => {
    const result = runSyncTest(game, { frame: 0, x: [0, 0] }, (f) => [f % 3, (f >> 2) % 3], 600, 8);
    expect(result.ok).toBe(true);
  });

  it('step 3: two sessions over a simulated network end in the same state', () => {
    // The guide runs in real time; here a clock moves one frame per tick instead.
    let clock = 0;
    const net = new SimulatedNetwork(
      { latencyMs: 80, jitterMs: 10, lossRate: 0.02 },
      { now: () => clock },
    );
    const peers = [0, 1].map((player) => {
      const session = new RollbackSession(
        game,
        { frame: 0, x: [0, 0] },
        { localPlayer: player, inputDelay: 2 },
      );
      const link = new PeerLink(session, net.createTransport(player), [0, 1]);
      return { session, link };
    });

    function tick(readInput: (player: number) => number) {
      for (const { session, link } of peers) {
        link.update(); // every tick, even stalled: recovers from network outages
        if (link.shouldWait()) continue; // keeps both clocks close
        if (session.canAdvance()) link.sendInput(readInput(session.localPlayer));
        session.advance();
      }
      clock += 1000 / 60;
      net.pump();
    }

    for (let i = 0; i < 300; i++) tick((p) => (i + p) % 3);
    net.conditions = { latencyMs: 0, jitterMs: 0, lossRate: 0 };
    for (let i = 0; i < 300; i++) tick(() => 0);

    const [a, b] = peers;
    expect(a?.session.desync).toBeNull();
    expect(b?.session.confirmedFrame).toBeGreaterThan(300);
    const frame = Math.min(a?.session.confirmedFrame ?? 0, b?.session.confirmedFrame ?? 0);
    expect(frame).toBeGreaterThan(300);
  });
});
