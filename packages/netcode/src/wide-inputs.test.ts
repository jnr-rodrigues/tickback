import { parseReplay } from '@tickback/protocol';
import { describe, expect, it } from 'vitest';
import { inputWordsOf } from './game.js';
import { PeerLink } from './peer-link.js';
import { ReplayPlayer, ReplayRecorder } from './replay.js';
import { RollbackSession } from './session.js';
import { SimulatedNetwork } from './simulated-network.js';
import { runSyncTest } from './sync-test.js';
import { createCounterState, scriptedWideInput, wideCounterGame } from './test-game.js';

const FRAME_MS = 1000 / 60;
const DELAY = 2;

/** Hash at the start of every frame when the inputs are applied directly. */
function reference(players: number, words: number, frames: number): number[] {
  const game = wideCounterGame(players, words);
  const s = createCounterState(players);
  const hashes = [game.hash(s)];
  for (let f = 0; f < frames; f++) {
    const inputs: number[] = [];
    for (let p = 0; p < players; p++) {
      inputs.push(
        ...(f < DELAY ? new Array<number>(words).fill(0) : scriptedWideInput(p, f, words)),
      );
    }
    game.step(s, inputs);
    hashes.push(game.hash(s));
  }
  return hashes;
}

function playOnline(players: number, words: number, ticks: number) {
  let now = 0;
  const net = new SimulatedNetwork(
    { latencyMs: 60, jitterMs: 15, lossRate: 0.15 },
    { seed: 11, now: () => now },
  );
  const game = wideCounterGame(players, words);
  const ids = Array.from({ length: players }, (_, p) => p);
  const peers = ids.map((p) => {
    const session = new RollbackSession(game, createCounterState(players), {
      localPlayer: p,
      inputDelay: DELAY,
      maxRollback: 12,
    });
    const link = new PeerLink(session, net.createTransport(p), ids, { now: () => now });
    const checksums = new Map<number, number>();
    session.onChecksum = (frame, hash) => checksums.set(frame, hash);
    const recorder = new ReplayRecorder(session, {
      fingerprint: 99,
      settings: { players, seed: 0, inputDelay: DELAY },
      checksumEvery: 10,
    });
    return { p, session, link, checksums, recorder };
  });
  const tick = () => {
    now += FRAME_MS;
    for (const peer of peers) {
      if (!peer.session.canAdvance()) {
        peer.session.advance();
        continue;
      }
      peer.link.sendInput(scriptedWideInput(peer.p, peer.session.frame + DELAY, words));
      peer.session.advance();
      peer.recorder.update();
    }
    net.pump(now);
  };
  for (let i = 0; i < ticks; i++) tick();
  net.conditions = { latencyMs: 0, jitterMs: 0, lossRate: 0 };
  for (let i = 0; i < 30; i++) tick();
  return peers;
}

describe('wide inputs', () => {
  it('plays 64-bit inputs online, through loss and rollbacks, on the exact states', () => {
    const peers = playOnline(3, 2, 400);
    const expected = reference(3, 2, 500);
    for (const peer of peers) {
      expect(peer.session.desync).toBeNull();
      expect(peer.session.stats.rollbacks).toBeGreaterThan(0);
      expect(peer.checksums.size).toBeGreaterThan(300);
      for (const [frame, hash] of peer.checksums) expect(hash).toBe(expected[frame]);
    }
  });

  it('records 64-bit inputs in a replay that plays back to the same states', () => {
    const peers = playOnline(3, 2, 300);
    const replays = peers.map((peer) => peer.recorder.toReplay());
    const { meta: _, ...first } = replays[0] as (typeof replays)[number];
    for (const r of replays.slice(1))
      expect({ ...r, meta: undefined }).toEqual({ ...first, meta: undefined });
    expect(first.inputWords).toBe(2);
    expect(first.frames).toBeGreaterThan(300);

    const loaded = parseReplay(JSON.parse(JSON.stringify(replays[0])));
    const player = new ReplayPlayer(wideCounterGame(3, 2), createCounterState(3), loaded);
    const hash = player.runToEnd();
    expect(player.mismatch).toBeNull();
    expect(player.verified).toBeGreaterThan(30);
    expect(hash).toBe(reference(3, 2, loaded.frames)[loaded.frames]);
    expect(() => new ReplayPlayer(wideCounterGame(3, 1), createCounterState(3), loaded)).toThrow(
      /2 input word/,
    );
  });

  it('fits every packet in one message, even with the widest inputs', () => {
    const peers = playOnline(2, 16, 120);
    const expected = reference(2, 16, 200);
    for (const peer of peers) {
      expect(peer.checksums.size).toBeGreaterThan(100);
      for (const [frame, hash] of peer.checksums) expect(hash).toBe(expected[frame]);
    }
  });

  it('rolls back when only a later word was mispredicted', () => {
    const game = wideCounterGame(2, 2);
    const session = new RollbackSession(game, createCounterState(2), {
      localPlayer: 0,
      inputDelay: 0,
    });
    session.addRemoteInput(1, 0, [7, 1]);
    for (let f = 0; f < 4; f++) {
      session.addLocalInput([0, 0]);
      session.advance();
    }
    // Frames 1..3 were predicted as [7, 1]; frame 1 really had another second word.
    session.addRemoteInput(1, 1, [7, 2]);
    session.addLocalInput([0, 0]);
    session.advance();
    expect(session.stats.lastRollbackDepth).toBe(3);
    expect(session.confirmedInputs(1)).toEqual([0, 0, 7, 2]);
  });

  it('passes the sync test', () => {
    const game = wideCounterGame(4, 3);
    const inputs = (f: number) => [0, 1, 2, 3].flatMap((p) => scriptedWideInput(p, f, 3));
    expect(runSyncTest(game, createCounterState(4), inputs, 300).ok).toBe(true);
  });

  it('refuses inputs of the wrong width and bad inputWords', () => {
    const session = new RollbackSession(wideCounterGame(2, 2), createCounterState(2), {
      localPlayer: 0,
    });
    expect(session.inputWords).toBe(2);
    expect(() => session.addLocalInput(5)).toThrow(/2 word/);
    expect(() => session.addRemoteInput(1, 3, [1, 2, 3])).toThrow(/got 3/);
    expect(() => inputWordsOf({ ...wideCounterGame(2, 2), inputWords: 0 })).toThrow(RangeError);
    expect(() => inputWordsOf({ ...wideCounterGame(2, 2), inputWords: 17 })).toThrow(RangeError);
  });
});
