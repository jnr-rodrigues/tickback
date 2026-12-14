import { ReplayPlayer } from '@tickback/netcode';
import type { Replay } from '@tickback/protocol';
import { fingerprint } from './build.js';
import { arenaFor, maps, RANKED_SCORE } from './game/content.js';
import { arenaGame, createArenaState } from './game/rules.js';

export type Verdict =
  | { readonly ok: true; readonly winner: number; readonly frames: number }
  | { readonly ok: false; readonly reason: string };

/**
 * Re-simulates a matchmaker match from its replay, as the server sees it:
 * same build, the agreed seed, the ranked rules (map from the seed, first
 * to RANKED_SCORE, counted per team). Returns the winning team (in 1v1, the
 * winning player), or -1 if nobody won yet.
 * Bundled for Node by `vite.verify.config.ts`; the matchmaker loads it.
 */
export function verify(replay: Replay, match: { seed: number; players: number }): Verdict {
  if (replay.fingerprint !== fingerprint) return { ok: false, reason: 'recorded by another build' };
  const { players, seed, options } = replay.settings;
  if (players !== match.players || seed !== match.seed) {
    return { ok: false, reason: 'not the match the server arranged' };
  }
  const mapIndex = options?.[0];
  if (mapIndex !== match.seed % maps.length || options?.[1] !== RANKED_SCORE) {
    return { ok: false, reason: 'not the ranked rules' };
  }
  const config = arenaFor(mapIndex, RANKED_SCORE);
  try {
    const player = new ReplayPlayer(
      arenaGame(config, players),
      createArenaState(config, players, seed),
      replay,
    );
    player.runToEnd();
    if (player.mismatch) return { ok: false, reason: `diverged at frame ${player.mismatch.frame}` };
    return { ok: true, winner: player.state.winner, frames: player.frame };
  } catch (error) {
    return { ok: false, reason: (error as Error).message };
  }
}

export { fingerprint };
