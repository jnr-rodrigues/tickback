import {
  encodeRuns,
  PROTOCOL_VERSION,
  REPLAY_FORMAT,
  REPLAY_VERSION,
  type Replay,
} from '@tickback/protocol';
import { describe, expect, it } from 'vitest';
import { fingerprint } from './build.js';
import { botInput } from './game/bot.js';
import { arenaFor, maps, RANKED_SCORE } from './game/content.js';
import { createArenaState, hashArena, stepArena } from './game/rules.js';
import { verify } from './verify.js';

/** Records a ranked match between two bots, the way a client would report it. */
function rankedReplay(seed: number, maxFrames = 40_000): { replay: Replay; winner: number } {
  const mapIndex = seed % maps.length;
  const config = arenaFor(mapIndex, RANKED_SCORE);
  const state = createArenaState(config, 2, seed);
  const inputs: number[][] = [[], []];
  const checksums: [number, number][] = [];
  let random = seed;
  const real = Math.random;
  // Bots use Math.random: make it repeatable for the test.
  Math.random = () => {
    random = (random * 1103515245 + 12345) & 0x7fffffff;
    return random / 0x7fffffff;
  };
  try {
    for (let f = 0; f < maxFrames && (state.winner < 0 || f % 60 !== 0); f++) {
      if (f % 60 === 0) checksums.push([f, hashArena(state) >>> 0]);
      const frame = [botInput(state, 0, config), botInput(state, 1, config)];
      frame.forEach((bits, p) => {
        inputs[p]?.push(bits);
      });
      stepArena(config, state, frame);
    }
  } finally {
    Math.random = real;
  }
  return {
    winner: state.winner,
    replay: {
      format: REPLAY_FORMAT,
      version: REPLAY_VERSION,
      protocol: PROTOCOL_VERSION,
      fingerprint,
      settings: { players: 2, seed, inputDelay: 2, options: [mapIndex, RANKED_SCORE] },
      inputWords: 1,
      frames: inputs[0]?.length ?? 0,
      inputs: inputs.map((list) => encodeRuns(list)),
      checksums,
    },
  };
}

describe('arena replay verifier', () => {
  const seed = 1234;
  const { replay, winner } = rankedReplay(seed);

  it('confirms the winner of a ranked match', () => {
    expect(winner).toBeGreaterThanOrEqual(0);
    expect(verify(replay, { seed, players: 2 })).toEqual({
      ok: true,
      winner,
      frames: replay.frames,
    });
  });

  it('reports no winner for a match cut short', () => {
    const cut = rankedReplay(seed, 600).replay;
    expect(verify(cut, { seed, players: 2 })).toMatchObject({ ok: true, winner: -1 });
  });

  it('rejects edited inputs, other seeds, other rules and other builds', () => {
    const edited = {
      ...replay,
      inputs: [encodeRuns(Array(replay.frames).fill(0)), replay.inputs[1] ?? []],
    };
    expect(verify(edited, { seed, players: 2 })).toMatchObject({
      ok: false,
      reason: expect.stringContaining('diverged'),
    });
    expect(verify(replay, { seed: seed + 1, players: 2 })).toMatchObject({ ok: false });
    const easy = { ...replay, settings: { ...replay.settings, options: [seed % maps.length, 1] } };
    expect(verify(easy, { seed, players: 2 })).toEqual({
      ok: false,
      reason: 'not the ranked rules',
    });
    expect(verify({ ...replay, fingerprint: fingerprint + 1 }, { seed, players: 2 })).toEqual({
      ok: false,
      reason: 'recorded by another build',
    });
  });
});
