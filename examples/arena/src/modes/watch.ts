import {
  dataChannelTransport,
  HandshakeError,
  type SpectatorSession,
  type Transport,
  watchMatch,
} from '@tickback/netcode';
import type { ArenaConfig } from '../game/config.js';
import { arenaFor } from '../game/content.js';
import { type ArenaState, arenaGame, createArenaState } from '../game/rules.js';
import type { Signaling } from '../net/signaling.js';
import type { ViewFrame } from '../ui/view.js';

export type WatchPhase = 'connecting' | 'catching-up' | 'live' | 'ended';

/** Frames behind the host beyond which the spectator plays several frames per tick. */
const CATCH_UP = 20;
/** Frames simulated per tick while catching up. */
const CATCH_UP_SPEED = 8;
/** Nothing from the host for this long: the match is over, or the host left. */
const SILENCE_MS = 8000;

/** A live match watched from the host's invite, a little behind the players. */
export class WatchedMatch {
  session: SpectatorSession<ArenaState> | null = null;
  /** The map being watched (known once the host answers). */
  config: ArenaConfig | null = null;
  phase: WatchPhase = 'connecting';
  readonly #signaling: { close(): void };
  readonly #onPhase: (phase: WatchPhase, message: string, isError?: boolean) => void;
  #transport: Transport | null = null;

  private constructor(
    signaling: { close(): void },
    onPhase: (phase: WatchPhase, message: string, isError?: boolean) => void,
  ) {
    this.#signaling = signaling;
    this.#onPhase = onPhase;
  }

  static start(
    signaling: Signaling,
    onPhase: (phase: WatchPhase, message: string, isError?: boolean) => void,
    id: string,
    options: { fingerprint: number },
  ): WatchedMatch {
    const match = new WatchedMatch(signaling, onPhase);
    match.#set('connecting', 'Connecting to the match…');
    void (async () => {
      try {
        const channel = await signaling.watch(id);
        const transport = dataChannelTransport(channel, 1, 0);
        match.#transport = transport;
        transport.onClose(() => match.#end('The host closed the match.'));
        const session = await watchMatch(
          (settings) => {
            const config = arenaFor(settings.options?.[0], settings.options?.[1]);
            match.config = config;
            return {
              game: arenaGame(config, settings.players),
              initial: createArenaState(config, settings.players, settings.seed),
            };
          },
          transport,
          0,
          { fingerprint: options.fingerprint },
        );
        if (match.phase === 'ended') {
          session.dispose();
          return;
        }
        match.session = session;
        match.#set('catching-up', 'Catching up with the match…');
      } catch (error) {
        match.#end(
          error instanceof HandshakeError || error instanceof Error
            ? error.message
            : 'Could not watch this match.',
          true,
        );
      }
    })();
    return match;
  }

  /** One fixed tick: acknowledge, then play one frame live, or several to catch up. */
  tick(): void {
    const session = this.session;
    if (!session || this.phase === 'ended') return;
    session.update();
    const steps = session.behind > CATCH_UP ? CATCH_UP_SPEED : 1;
    for (let i = 0; i < steps && session.step(); i++) {}
    if (session.mismatch) {
      this.#end(`This build does not reproduce the match (frame ${session.mismatch.frame}).`, true);
    } else if (session.silentMs > SILENCE_MS) {
      this.#end('The match is over, or the host left.');
    } else if (this.phase === 'catching-up' && session.behind <= CATCH_UP) {
      this.#set('live', 'Watching live.');
    } else if (this.phase === 'live' && session.behind > CATCH_UP * 3) {
      this.#set('catching-up', 'Catching up with the match…');
    }
  }

  frame(): ViewFrame | null {
    const s = this.session;
    if (!s) return null;
    return {
      state: s.state,
      me: 0,
      depths: [],
      ghost: null,
      desync: s.mismatch !== null,
      debug: [
        `watching · frame ${s.frame} · ${s.behind} behind`,
        `seed ${s.settings.seed} · input delay ${s.settings.inputDelay}f`,
        `host checksums verified ${s.verified}`,
      ],
    };
  }

  close(): void {
    this.session?.dispose();
    this.#transport?.close();
    this.#signaling.close();
    this.phase = 'ended';
  }

  #end(message: string, isError = false): void {
    if (this.phase === 'ended') return;
    this.#set('ended', message, isError);
    this.close();
  }

  #set(phase: WatchPhase, message: string, isError = false): void {
    if (this.phase === 'ended') return;
    this.phase = phase;
    this.#onPhase(phase, message, isError);
  }
}
