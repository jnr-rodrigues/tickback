import { PROTOCOL_VERSION } from '@tickback/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HandshakeError } from './handshake.js';
import { PeerLink } from './peer-link.js';
import { RollbackSession } from './session.js';
import { SimulatedNetwork } from './simulated-network.js';
import { SpectatorFeed, type SpectatorSession, watchMatch } from './spectator.js';
import { createCounterState, scriptedWideInput, wideCounterGame } from './test-game.js';

const FRAME_MS = 1000 / 60;
const DELAY = 2;
const FINGERPRINT = 7;
const settings = { players: 2, seed: 0, inputDelay: DELAY };

/** Hash at the start of every frame when the inputs are applied directly. */
function reference(words: number, frames: number): number[] {
  const game = wideCounterGame(2, words);
  const s = createCounterState(2);
  const hashes = [game.hash(s)];
  for (let f = 0; f < frames; f++) {
    const inputs: number[] = [];
    for (let p = 0; p < 2; p++) {
      inputs.push(
        ...(f < DELAY ? new Array<number>(words).fill(0) : scriptedWideInput(p, f, words)),
      );
    }
    game.step(s, inputs);
    hashes.push(game.hash(s));
  }
  return hashes;
}

const LOSSY = { latencyMs: 60, jitterMs: 15, lossRate: 0.15 };

/** Two players over a network (lossy by default), the host serving spectators (peers 2, 3...). */
function match(words: number, feedOptions: { maxSpectators?: number } = {}, conditions = LOSSY) {
  const clock = { now: 0 };
  const now = () => clock.now;
  const net = new SimulatedNetwork(conditions, { seed: 5, now });
  const game = wideCounterGame(2, words);
  const players = [0, 1].map((p) => {
    const session = new RollbackSession(game, createCounterState(2), {
      localPlayer: p,
      inputDelay: DELAY,
      maxRollback: 12,
    });
    const transport = net.createTransport(p);
    const link = new PeerLink(session, transport, [0, 1], { now });
    return { p, session, link, transport };
  });
  const host = players[0] as (typeof players)[number];
  const feed = new SpectatorFeed(host.session, {
    fingerprint: FINGERPRINT,
    settings,
    checksumEvery: 10,
    now,
    ...feedOptions,
  });
  const tick = async () => {
    clock.now += FRAME_MS;
    for (const peer of players) {
      if (peer.session.canAdvance()) {
        peer.link.sendInput(scriptedWideInput(peer.p, peer.session.frame + DELAY, words));
      }
      peer.session.advance();
    }
    feed.update();
    net.pump(clock.now);
    await vi.advanceTimersByTimeAsync(FRAME_MS);
  };
  return { clock, now, net, game, players, host, feed, tick };
}

describe('spectators', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([1, 2])(
    'a spectator joining mid-match over a lossy link catches up and follows (%i input words)',
    async (words) => {
      vi.useFakeTimers();
      const m = match(words);
      for (let i = 0; i < 200; i++) await m.tick();

      m.feed.addSpectator(m.host.transport, 2);
      let watcher: SpectatorSession<ReturnType<typeof createCounterState>> | null = null;
      void watchMatch(
        () => ({ game: m.game, initial: createCounterState(2) }),
        m.net.createTransport(2),
        0,
        { fingerprint: FINGERPRINT, inputWords: words, now: m.now },
      ).then((s) => {
        watcher = s;
      });
      let caughtUpAt = -1;
      const lags: number[] = [];
      for (let i = 0; i < 400; i++) {
        await m.tick();
        const w = watcher as SpectatorSession<ReturnType<typeof createCounterState>> | null;
        if (!w) continue;
        w.update();
        // Catch up fast, then play live: a few frames per tick at most.
        for (let k = 0; k < 8 && w.step(); k++) {}
        if (caughtUpAt < 0 && w.frame > m.host.session.confirmedFrame - 10) caughtUpAt = i;
        if (caughtUpAt >= 0) lags.push(m.host.session.confirmedFrame - w.frame);
      }
      const w = watcher as SpectatorSession<ReturnType<typeof createCounterState>> | null;
      expect(w).not.toBeNull();
      if (!w) return;
      expect(m.feed.spectators).toBe(1);
      expect(w.settings).toEqual(settings);
      expect(w.mismatch).toBeNull();
      // Every host checksum on the way (one every 10 frames), lost messages included.
      expect(w.verified).toBe(Math.floor(w.frame / 10));
      // It caught up well before the end, and stayed close to the players.
      expect(caughtUpAt).toBeGreaterThanOrEqual(0);
      expect(caughtUpAt).toBeLessThan(120);
      // Then about 0.2 s behind the players on average, through 15% loss.
      expect(lags.reduce((a, b) => a + b, 0) / lags.length).toBeLessThan(20);
      expect(Math.max(...lags)).toBeLessThan(60);
      expect(m.game.hash(w.state)).toBe(reference(words, w.frame)[w.frame]);
      w.dispose();
    },
  );

  it('verifies every host checksum when inputs are confirmed ahead of the host', async () => {
    // Without latency, both players' inputs (sent `inputDelay` ahead) are confirmed before the
    // host simulates those frames: the host's checksum of a frame comes after its inputs.
    vi.useFakeTimers();
    const m = match(1, {}, { latencyMs: 0, jitterMs: 0, lossRate: 0 });
    m.feed.addSpectator(m.host.transport, 2);
    let watcher: SpectatorSession<ReturnType<typeof createCounterState>> | null = null;
    void watchMatch(
      () => ({ game: m.game, initial: createCounterState(2) }),
      m.net.createTransport(2),
      0,
      { fingerprint: FINGERPRINT, now: m.now },
    ).then((s) => {
      watcher = s;
    });
    for (let i = 0; i < 300; i++) {
      await m.tick();
      const w = watcher as SpectatorSession<ReturnType<typeof createCounterState>> | null;
      if (!w) continue;
      w.update();
      while (w.step()) {}
    }
    const w = watcher as SpectatorSession<ReturnType<typeof createCounterState>> | null;
    expect(w).not.toBeNull();
    if (!w) return;
    expect(m.host.session.confirmedFrame).toBeGreaterThanOrEqual(m.host.session.frame);
    expect(w.frame).toBeGreaterThan(250);
    expect(w.mismatch).toBeNull();
    expect(w.verified).toBe(Math.floor(w.frame / 10));
    w.dispose();
  });

  it('refuses spectators of another version, content or input width, and past the limit', async () => {
    vi.useFakeTimers();
    const m = match(1, { maxSpectators: 1 });
    for (let i = 0; i < 20; i++) await m.tick();
    const attempt = (
      peer: number,
      options: { version?: number; fingerprint?: number },
      words = 1,
    ) => {
      m.feed.addSpectator(m.host.transport, peer);
      return watchMatch(
        () => ({ game: wideCounterGame(2, words), initial: createCounterState(2) }),
        m.net.createTransport(peer),
        0,
        {
          fingerprint: options.fingerprint ?? FINGERPRINT,
          inputWords: words,
          ...(options.version === undefined ? {} : { version: options.version }),
          now: m.now,
        },
      ).then(
        () => 'watching',
        (e: unknown) => (e instanceof HandshakeError ? `${e.reason}/${e.remote}` : String(e)),
      );
    };
    const results = [
      attempt(2, { version: PROTOCOL_VERSION - 1 }),
      attempt(3, { fingerprint: FINGERPRINT + 1 }),
      attempt(4, {}, 2),
      attempt(5, {}),
      attempt(6, {}),
    ];
    for (let i = 0; i < 120; i++) await m.tick();
    expect(await Promise.all(results)).toEqual([
      'protocol-mismatch/true',
      'content-mismatch/true',
      'input-mismatch/true',
      'watching',
      'match-full/true',
    ]);
  });

  it('drops a spectator that went silent, freeing its place', async () => {
    vi.useFakeTimers();
    const m = match(1, { maxSpectators: 1 });
    m.feed.addSpectator(m.host.transport, 2);
    const session = watchMatch(
      () => ({ game: m.game, initial: createCounterState(2) }),
      m.net.createTransport(2),
      0,
      { fingerprint: FINGERPRINT, now: m.now },
    );
    for (let i = 0; i < 60; i++) await m.tick();
    (await session).dispose(); // closes the tab: no more acks
    expect(m.feed.spectators).toBe(1);
    for (let i = 0; i < 6 * 60; i++) await m.tick();
    expect(m.feed.spectators).toBe(0);
  });
});
