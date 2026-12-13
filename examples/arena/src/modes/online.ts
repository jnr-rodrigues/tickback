import {
  type DataChannelLike,
  type DataChannelTransport,
  dataChannelTransport,
  HandshakeError,
  type HandshakeResult,
  hostHandshake,
  joinHandshake,
  PeerLink,
  ReplayRecorder,
  RollbackSession,
} from '@tickback/netcode';
import type { Replay } from '@tickback/protocol';
import { APP } from '../build.js';
import type { ArenaConfig } from '../game/config.js';
import { arenaFor, RANKED_SCORE } from '../game/content.js';
import { type ArenaState, arenaGame, createArenaState } from '../game/rules.js';
import type { Signaling } from '../net/signaling.js';
import { wasdInput } from '../ui/input.js';
import { createPeer, type Peer, tickPeer } from '../ui/peer.js';

export type OnlinePhase = 'connecting' | 'waiting' | 'handshake' | 'playing' | 'ended';

export interface OnlineEvents {
  /** Phase changes, with a message for the player. */
  phase(phase: OnlinePhase, message: string, isError?: boolean): void;
  /** Host only: the id to put in the invite link. */
  invite?(id: string): void;
  /** Someone reached the kill target, on frames both sides confirmed. Called once. */
  finished?(winner: number, replay: Replay): void;
  /** The opponent left or went silent; the replay so far (for a forfeit claim). */
  opponentLeft?(replay: Replay | null): void;
}

/** No input from the opponent for this long while playing = connection lost. */
const SILENCE_MS = 8000;

/** A match against another browser, over WebRTC. */
export class OnlineMatch {
  peer: Peer | null = null;
  /** The map being played (known once the handshake is done). */
  config: ArenaConfig | null = null;
  recorder: ReplayRecorder<ArenaState> | null = null;
  readonly fingerprint: number;
  phase: OnlinePhase = 'connecting';
  /** Recent final-state checksums (frame → hash), for the e2e check and desync reports. */
  readonly checksums = new Map<number, number>();
  /** Whatever opened the connection; closed with the match. */
  readonly #signaling: { close(): void };
  readonly #events: OnlineEvents;
  #transport: DataChannelTransport | null = null;
  #handshake: HandshakeResult | null = null;
  #lastHeard = 0;
  #lastRemoteFrame = -1;
  #finished = false;

  private constructor(signaling: { close(): void }, events: OnlineEvents, fingerprint: number) {
    this.fingerprint = fingerprint;
    this.#signaling = signaling;
    this.#events = events;
  }

  static host(
    signaling: Signaling,
    events: OnlineEvents,
    options: { fingerprint: number; inputDelay: number; mapIndex: number },
  ): OnlineMatch {
    const match = new OnlineMatch(signaling, events, options.fingerprint);
    void match.#run(async () => {
      match.#set('connecting', 'Opening a match…');
      const { id, guest } = await signaling.host();
      events.invite?.(id);
      match.#set('waiting', 'Waiting for your opponent. Send them the link.');
      const channel = await guest;
      match.#set('handshake', 'Opponent connected. Checking versions…');
      const transport = match.#connect(channel, 0, 1);
      const seed = crypto.getRandomValues(new Int32Array(1))[0] as number;
      return hostHandshake(transport, 1, {
        fingerprint: options.fingerprint,
        settings: { players: 2, seed, inputDelay: options.inputDelay, options: [options.mapIndex] },
      });
    });
    return match;
  }

  static join(
    signaling: Signaling,
    events: OnlineEvents,
    id: string,
    options: { fingerprint: number },
  ): OnlineMatch {
    const match = new OnlineMatch(signaling, events, options.fingerprint);
    void match.#run(async () => {
      match.#set('connecting', 'Joining the match…');
      const channel = await signaling.join(id);
      match.#set('handshake', 'Connected. Checking versions…');
      const transport = match.#connect(channel, 1, 0);
      return joinHandshake(transport, 0, { fingerprint: options.fingerprint });
    });
    return match;
  }

  /**
   * A match the matchmaker arranged: the channel comes from its signaling,
   * the seed and map from the server, so both sides agree before talking.
   */
  static matched(
    connection: { channel: Promise<DataChannelLike>; close(): void },
    events: OnlineEvents,
    options: {
      fingerprint: number;
      inputDelay: number;
      you: number;
      seed: number;
      mapIndex: number;
    },
  ): OnlineMatch {
    const match = new OnlineMatch(connection, events, options.fingerprint);
    void match.#run(async () => {
      match.#set('connecting', 'Opponent found. Connecting…');
      const channel = await connection.channel;
      match.#set('handshake', 'Connected. Checking versions…');
      const other = 1 - options.you;
      const transport = match.#connect(channel, options.you, other);
      if (options.you === 0) {
        return hostHandshake(transport, other, {
          fingerprint: options.fingerprint,
          settings: {
            players: 2,
            seed: options.seed,
            inputDelay: options.inputDelay,
            options: [options.mapIndex, RANKED_SCORE],
          },
        });
      }
      return joinHandshake(transport, other, { fingerprint: options.fingerprint });
    });
    return match;
  }

  /** One fixed tick of the online match. */
  tick(view: object, now = performance.now()): void {
    const peer = this.peer;
    if (!peer || this.phase !== 'playing') return;
    tickPeer(peer, () => wasdInput(peer.session.state, peer.session.localPlayer, view));
    this.recorder?.update();
    // A winner only counts once every frame up to now is confirmed: no rollback can undo it.
    const { session } = peer;
    if (
      !this.#finished &&
      session.state.winner >= 0 &&
      session.confirmedFrame >= session.frame - 1
    ) {
      this.#finished = true;
      const replay = this.recorder?.toReplay();
      if (replay) this.#events.finished?.(session.state.winner, replay);
    }
    const remote = peer.link.remoteFrame.get(1 - peer.session.localPlayer) ?? -1;
    if (remote !== this.#lastRemoteFrame) {
      this.#lastRemoteFrame = remote;
      this.#lastHeard = now;
    } else if (now - this.#lastHeard > SILENCE_MS) {
      this.#opponentGone('Connection to your opponent was lost.');
    }
  }

  close(): void {
    this.#handshake?.dispose();
    this.peer?.link.close();
    this.#transport?.close();
    this.#signaling.close();
    this.phase = 'ended';
  }

  async #run(connect: () => Promise<HandshakeResult>): Promise<void> {
    try {
      const result = await connect();
      if (this.phase === 'ended') return;
      this.#handshake = result;
      const config = arenaFor(result.settings.options?.[0], result.settings.options?.[1]);
      this.config = config;
      const game = arenaGame(config, result.settings.players);
      const session = new RollbackSession(
        game,
        createArenaState(config, result.settings.players, result.settings.seed),
        {
          localPlayer: result.localPlayer,
          inputDelay: result.settings.inputDelay,
          maxRollback: 12,
        },
      );
      const link = new PeerLink(session, this.#transport as DataChannelTransport, [0, 1]);
      session.subscribeChecksums((frame, hash) => {
        this.checksums.set(frame, hash);
        if (this.checksums.size > 600) this.checksums.delete(frame - 600);
      });
      this.recorder = new ReplayRecorder(session, {
        fingerprint: this.fingerprint,
        settings: result.settings,
        app: APP,
      });
      this.peer = createPeer(session, link);
      this.#lastHeard = performance.now();
      this.#set('playing', `Playing online as player ${result.localPlayer + 1}.`);
    } catch (error) {
      const message =
        error instanceof HandshakeError || error instanceof Error
          ? error.message
          : 'Could not connect.';
      this.#end(message, true);
    }
  }

  #connect(channel: DataChannelLike, local: number, remote: number): DataChannelTransport {
    const transport = dataChannelTransport(channel, local, remote);
    transport.onClose(() => this.#opponentGone('Your opponent left the match.'));
    this.#transport = transport;
    return transport;
  }

  #opponentGone(message: string): void {
    if (this.phase === 'ended') return;
    if (!this.#finished) this.#events.opponentLeft?.(this.recorder?.toReplay() ?? null);
    this.#end(message, true);
  }

  #end(message: string, isError: boolean): void {
    if (this.phase === 'ended') return;
    this.#set('ended', message, isError);
    this.close();
  }

  #set(phase: OnlinePhase, message: string, isError = false): void {
    if (this.phase === 'ended') return;
    this.phase = phase;
    this.#events.phase(phase, message, isError);
  }
}
