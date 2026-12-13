import { ReplayPlayer } from '@tickback/netcode';
import { type Replay, replayMatchesBuild } from '@tickback/protocol';
import { fingerprint } from '../build.js';
import type { ArenaConfig } from '../game/config.js';
import { arenaFor } from '../game/content.js';
import { type ArenaState, arenaGame, createArenaState } from '../game/rules.js';
import type { ViewFrame } from '../ui/view.js';

/** Watches a recorded match with pause and speed, verifying its checksums. */
export class ReplayViewer {
  readonly player: ReplayPlayer<ArenaState>;
  /** False when the replay was recorded by a different build (it may not reproduce). */
  readonly sameBuild: boolean;
  readonly config: ArenaConfig;
  paused = false;
  speed = 1;

  constructor(replay: Replay) {
    this.sameBuild = replayMatchesBuild(replay, fingerprint);
    const { players, seed } = replay.settings;
    const config = arenaFor(replay.settings.options?.[0], replay.settings.options?.[1]);
    this.config = config;
    this.player = new ReplayPlayer(
      arenaGame(config, players),
      createArenaState(config, players, seed),
      replay,
    );
  }

  tick(): void {
    if (this.paused) return;
    for (let i = 0; i < this.speed && this.player.step(); i++) {}
  }

  /** One-line status for the panel. */
  get status(): string {
    const p = this.player;
    const total = p.replay.checksums.length;
    if (p.mismatch)
      return `Replay diverged at frame ${p.mismatch.frame}: this build does not reproduce it.`;
    if (p.done) return `Replay finished: ${p.verified}/${total} checksums match.`;
    return `Frame ${p.frame} / ${p.replay.frames} · ${p.verified}/${total} checksums verified`;
  }

  frame(): ViewFrame {
    const p = this.player;
    return {
      state: p.state,
      me: 0,
      depths: [],
      ghost: null,
      desync: p.mismatch !== null,
      debug: [
        `replay · frame ${p.frame}/${p.replay.frames} · ${this.paused ? 'paused' : `${this.speed}×`}`,
        `seed ${p.replay.settings.seed} · input delay ${p.replay.settings.inputDelay}f`,
        p.mismatch
          ? `MISMATCH at frame ${p.mismatch.frame}`
          : `checksums verified ${p.verified}/${p.replay.checksums.length}`,
      ],
    };
  }
}
