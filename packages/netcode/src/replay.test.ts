import { decodeRuns, parseReplay, type Replay } from '@tickback/protocol';
import { describe, expect, it } from 'vitest';
import { PeerLink } from './peer-link.js';
import { ReplayPlayer, ReplayRecorder } from './replay.js';
import { RollbackSession } from './session.js';
import { SimulatedNetwork } from './simulated-network.js';
import { counterGame, createCounterState, scriptedInput } from './test-game.js';

const DELAY = 2;
const settings = { players: 2, seed: 1, inputDelay: DELAY, options: [1, 4] };

/** Plays an online match over a lossy network, recording on both peers. */
function recordMatch(ticks: number) {
  let now = 0;
  const net = new SimulatedNetwork(
    { latencyMs: 60, jitterMs: 20, lossRate: 0.1 },
    { seed: 11, now: () => now },
  );
  const game = counterGame(2);
  const peers = [0, 1].map((p) => {
    const session = new RollbackSession(game, createCounterState(2), {
      localPlayer: p,
      inputDelay: DELAY,
    });
    const link = new PeerLink(session, net.createTransport(p), [0, 1], { now: () => now });
    const recorder = new ReplayRecorder(session, {
      fingerprint: 42,
      settings,
      checksumEvery: 30,
      app: 'test',
    });
    return { p, session, link, recorder };
  });
  for (let i = 0; i < ticks; i++) {
    now += 1000 / 60;
    for (const peer of peers) {
      if (peer.session.canAdvance())
        peer.link.sendInput(scriptedInput(peer.p, peer.session.frame + DELAY));
      peer.session.advance();
      peer.recorder.update();
    }
    net.pump(now);
  }
  return peers.map((peer) => peer.recorder.toReplay());
}

describe('replays', () => {
  it('both peers record the same match, and it survives JSON', () => {
    const [a, b] = recordMatch(600) as [Replay, Replay];
    expect(a.frames).toBeGreaterThan(500);
    const frames = Math.min(a.frames, b.frames);
    // Peers stop at slightly different confirmed frames; the shared part must be identical.
    const trim = (r: Replay) => r.inputs.map((runs) => decodeRuns(runs).slice(0, frames));
    expect(trim(a)).toEqual(trim(b));
    expect(parseReplay(JSON.parse(JSON.stringify(a)))).toEqual(a);
    expect(a.meta?.app).toBe('test');
    expect(a.settings.options).toEqual([1, 4]);
  });

  it('plays back to the recorded checksums and the reference final state', () => {
    const [replay] = recordMatch(600) as [Replay];
    const game = counterGame(2);
    const player = new ReplayPlayer(game, createCounterState(2), replay);
    const finalHash = player.runToEnd();
    expect(player.mismatch).toBeNull();
    expect(player.verified).toBeGreaterThan(10);
    expect(player.done).toBe(true);
    expect(player.step()).toBe(false);

    const reference = createCounterState(2);
    for (let f = 0; f < replay.frames; f++) {
      game.step(
        reference,
        [0, 1].map((p) => (f < DELAY ? 0 : scriptedInput(p, f))),
      );
    }
    expect(finalHash).toBe(game.hash(reference));
  });

  it('detects a tampered replay at the first checksum after the change', () => {
    const [replay] = recordMatch(300) as [Replay];
    const runs = replay.inputs[0] ?? [];
    const tampered: Replay = {
      ...replay,
      inputs: [
        [[(runs[0]?.[0] ?? 0) + 1, runs[0]?.[1] ?? 0], ...runs.slice(1)],
        replay.inputs[1] ?? [],
      ],
    };
    const player = new ReplayPlayer(counterGame(2), createCounterState(2), tampered);
    player.runToEnd();
    expect(player.mismatch?.frame).toBe(30);
  });

  it('refuses a replay for a different number of players', () => {
    const [replay] = recordMatch(60) as [Replay];
    expect(() => new ReplayPlayer(counterGame(3), createCounterState(3), replay)).toThrow(
      RangeError,
    );
  });
});
