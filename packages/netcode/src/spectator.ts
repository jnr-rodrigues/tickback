import {
  decodePeerMessage,
  encodePeerMessage,
  MAX_INPUTS_PER_MESSAGE,
  type PeerMessage,
  PROTOCOL_VERSION,
  type RefuseReason,
} from '@tickback/protocol';
import { inputWordsOf, type RollbackGame } from './game.js';
import { HandshakeError, type MatchSettings } from './handshake.js';
import type { ReplayMismatch } from './replay.js';
import type { RollbackSession } from './session.js';
import type { Transport } from './transport.js';

/** Options for {@link SpectatorFeed}. */
export interface FeedOptions {
  /** Content and rules fingerprint of this build; spectators must match it. */
  readonly fingerprint: number;
  /** The settings of the match, sent to every spectator. */
  readonly settings: MatchSettings;
  /** Spectators accepted at once; more are refused with `match-full`. Default 4. */
  readonly maxSpectators?: number;
  /** Send the host's checksum of every Nth frame along. Default 60. */
  readonly checksumEvery?: number;
  /** `frames` messages sent to each spectator per update, at most. Default 4. */
  readonly messagesPerUpdate?: number;
  /** A spectator silent this long is dropped. Default 5000 ms. */
  readonly timeoutMs?: number;
  /**
   * Frames sent but not acknowledged for this long are sent again from the
   * last acknowledgement. Default 200 ms: a little over a typical round trip,
   * so a lost piece costs about that much delay.
   */
  readonly resendMs?: number;
  /** Protocol version to announce and require (tests). */
  readonly version?: number;
  /** Clock, in ms (tests). Default `Date.now`. */
  readonly now?: () => number;
}

interface Watcher {
  readonly transport: Transport;
  readonly peer: number;
  accepted: boolean;
  /** Every frame before this one is acknowledged. */
  next: number;
  /** Next frame to send. */
  cursor: number;
  heard: number;
  progressed: number;
  unsubscribe: () => void;
}

/**
 * Streams a match to spectators, from the host's session: every player's
 * confirmed inputs from frame 0, and the host's checksums. Spectators never
 * see a prediction, so they never roll back. Each spectator is one transport
 * (or one peer on a shared one); the stream survives loss and reordering
 * through acknowledgements. Call `update()` once per tick, after `advance()`.
 */
export class SpectatorFeed<S> {
  readonly #session: RollbackSession<S>;
  readonly #options: FeedOptions;
  readonly #perFrame: number;
  readonly #maxFrames: number;
  readonly #log: number[] = [];
  readonly #checksums = new Map<number, number>();
  readonly #watchers = new Set<Watcher>();
  readonly #now: () => number;
  readonly #unsubscribe: () => void;
  #frames = 0;
  /** Last frame whose starting state the host has hashed (final: no rollback can change it). */
  #final = 0;

  constructor(session: RollbackSession<S>, options: FeedOptions) {
    this.#session = session;
    this.#options = options;
    this.#perFrame = options.settings.players * session.inputWords;
    this.#maxFrames = Math.max(1, Math.floor(MAX_INPUTS_PER_MESSAGE / this.#perFrame));
    this.#now = options.now ?? Date.now;
    const every = options.checksumEvery ?? 60;
    this.#unsubscribe = session.subscribeChecksums((frame, hash) => {
      if (frame > this.#final) this.#final = frame;
      if (frame % every === 0) this.#checksums.set(frame, hash);
    });
  }

  /** Frames recorded so far (every one of them confirmed). */
  get frames(): number {
    return this.#frames;
  }

  /** Spectators currently accepted. */
  get spectators(): number {
    let n = 0;
    for (const w of this.#watchers) if (w.accepted) n++;
    return n;
  }

  /**
   * Listens for a spectator on `transport` (messages from `peer` only).
   * Returns a function that stops serving it.
   */
  addSpectator(transport: Transport, peer: number): () => void {
    const now = this.#now();
    const watcher: Watcher = {
      transport,
      peer,
      accepted: false,
      next: 0,
      cursor: 0,
      heard: now,
      progressed: now,
      unsubscribe: () => {},
    };
    watcher.unsubscribe = transport.onMessage((from, payload) => {
      if (from !== peer) return;
      const m = decodePeerMessage(payload);
      if (m?.t === 'watch') this.#onWatch(watcher, m);
    });
    this.#watchers.add(watcher);
    return () => this.#remove(watcher);
  }

  /** Records newly confirmed frames and sends each spectator what it lacks. */
  update(): void {
    // Frame f goes out with the host's checksum of the state it leads to (frame f + 1), so
    // it waits for that hash: inputs can be confirmed before the host has simulated them.
    while (this.#frames < this.#final && this.#frames <= this.#session.confirmedFrame) {
      const inputs = this.#session.confirmedInputs(this.#frames);
      if (!inputs) break;
      for (const word of inputs) this.#log.push(word);
      this.#frames++;
    }
    const now = this.#now();
    for (const w of this.#watchers) {
      if (now - w.heard > (this.#options.timeoutMs ?? 5000)) {
        this.#remove(w);
        continue;
      }
      if (!w.accepted) continue;
      if (w.cursor > w.next && now - w.progressed > (this.#options.resendMs ?? 200)) {
        w.cursor = w.next; // lost on the way: send again from the last ack
        w.progressed = now;
      }
      for (let k = 0; k < (this.#options.messagesPerUpdate ?? 4) && w.cursor < this.#frames; k++) {
        const count = Math.min(this.#maxFrames, this.#frames - w.cursor);
        this.#sendFrames(w, w.cursor, count);
        w.cursor += count;
      }
    }
  }

  /** Stops serving every spectator and listening to the session. */
  dispose(): void {
    for (const w of this.#watchers) this.#remove(w);
    this.#unsubscribe();
  }

  #onWatch(w: Watcher, m: Extract<PeerMessage, { t: 'watch' }>): void {
    const now = this.#now();
    w.heard = now;
    if (!w.accepted) {
      const reason = this.#check(m);
      if (reason) {
        this.#send(w, { t: 'refuse', reason });
        return;
      }
      w.accepted = true;
    }
    if (m.next === undefined) {
      const { players, seed, inputDelay, options } = this.#options.settings;
      this.#send(w, {
        t: 'watching',
        players,
        seed,
        inputDelay,
        ...(options ? { options: [...options] } : {}),
      });
      return;
    }
    if (m.next > w.next) {
      w.next = Math.min(m.next, this.#frames);
      w.progressed = now;
    }
    if (w.cursor < w.next) w.cursor = w.next;
  }

  #check(m: Extract<PeerMessage, { t: 'watch' }>): RefuseReason | null {
    if (m.version !== (this.#options.version ?? PROTOCOL_VERSION)) return 'protocol-mismatch';
    if ((m.inputWords ?? 1) !== this.#session.inputWords) return 'input-mismatch';
    if (m.fingerprint !== this.#options.fingerprint >>> 0) return 'content-mismatch';
    if (this.spectators >= (this.#options.maxSpectators ?? 4)) return 'match-full';
    return null;
  }

  #sendFrames(w: Watcher, start: number, count: number): void {
    const checksums: [number, number][] = [];
    for (let f = start + 1; f <= start + count; f++) {
      const hash = this.#checksums.get(f);
      if (hash !== undefined) checksums.push([f, hash]);
    }
    this.#send(w, {
      t: 'frames',
      start,
      words: this.#log.slice(start * this.#perFrame, (start + count) * this.#perFrame),
      ...(checksums.length > 0 ? { checksums: checksums.slice(0, 16) } : {}),
    });
  }

  #send(w: Watcher, m: PeerMessage): void {
    w.transport.send(w.peer, encodePeerMessage(m));
  }

  #remove(w: Watcher): void {
    w.unsubscribe();
    this.#watchers.delete(w);
  }
}

/** Options for {@link watchMatch}. */
export interface WatchOptions {
  /** Content and rules fingerprint of this build; must match the host's. */
  readonly fingerprint: number;
  /** The game's `inputWords` (default 1); must match the host's. */
  readonly inputWords?: number;
  /** Gives up with `timeout` after this long (default 15 s). */
  readonly timeoutMs?: number;
  /** How often the request is resent while waiting (default 250 ms). */
  readonly retryMs?: number;
  /** How often received frames are acknowledged (default 100 ms). */
  readonly ackMs?: number;
  /** Protocol version to announce (tests). */
  readonly version?: number;
  /** Clock, in ms (tests). Default `Date.now`. */
  readonly now?: () => number;
}

/** The game and its starting state for given match settings (the map may depend on them). */
export type WatchSetup<S> = (settings: MatchSettings) => {
  readonly game: RollbackGame<S>;
  readonly initial: S;
};

/**
 * Asks `host` to watch its match. Once the host sends the settings, `setup`
 * builds the game and its starting state from them, and the promise
 * resolves with a {@link SpectatorSession}; otherwise it rejects with a
 * {@link HandshakeError}.
 */
export function watchMatch<S>(
  setup: WatchSetup<S>,
  transport: Transport,
  host: number,
  options: WatchOptions,
): Promise<SpectatorSession<S>> {
  const words = options.inputWords ?? 1;
  const request = () =>
    transport.send(
      host,
      encodePeerMessage({
        t: 'watch',
        version: options.version ?? PROTOCOL_VERSION,
        fingerprint: options.fingerprint >>> 0,
        inputWords: words,
      }),
    );
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (result: SpectatorSession<S> | HandshakeError) => {
      if (settled) return;
      settled = true;
      clearInterval(retry);
      clearTimeout(timeout);
      unsubscribe();
      if (result instanceof HandshakeError) reject(result);
      else resolve(result);
    };
    const retry = setInterval(request, options.retryMs ?? 250);
    const timeout = setTimeout(
      () => finish(new HandshakeError('timeout', false)),
      options.timeoutMs ?? 15000,
    );
    const unsubscribe = transport.onMessage((from, payload) => {
      if (from !== host) return;
      const m = decodePeerMessage(payload);
      if (m?.t === 'refuse') finish(new HandshakeError(m.reason, true));
      if (m?.t !== 'watching') return;
      const settings: MatchSettings = {
        players: m.players,
        seed: m.seed,
        inputDelay: m.inputDelay,
        ...(m.options ? { options: [...m.options] } : {}),
      };
      const { game, initial } = setup(settings);
      if (game.players !== settings.players || inputWordsOf(game) !== words) {
        finish(new HandshakeError('content-mismatch', false));
        return;
      }
      finish(new SpectatorSession(game, initial, settings, transport, host, options));
    });
    request();
  });
}

/**
 * A match watched from a {@link SpectatorFeed}: confirmed inputs arrive in
 * pieces, and `step()` simulates the next frame once its inputs are known,
 * checking the host's checksums on the way. Call `update()` once per tick
 * (it acknowledges what arrived), then `step()` as fast as the view wants:
 * once per tick to play live, more to catch up.
 */
export class SpectatorSession<S> {
  /** The settings of the match being watched. */
  readonly settings: MatchSettings;
  readonly #game: RollbackGame<S>;
  readonly #transport: Transport;
  readonly #host: number;
  readonly #options: WatchOptions;
  readonly #perFrame: number;
  readonly #now: () => number;
  readonly #inputs: number[] = [];
  /** Pieces that arrived ahead of a gap, by first frame. */
  readonly #ahead = new Map<number, readonly number[]>();
  readonly #checksums = new Map<number, number>();
  readonly #unsubscribe: () => void;
  #state: S;
  #frame = 0;
  #received = 0;
  #verified = 0;
  #heard: number;
  #acked = Number.NEGATIVE_INFINITY;
  /** The first host checksum this side did not reproduce, if any. */
  mismatch: ReplayMismatch | null = null;

  constructor(
    game: RollbackGame<S>,
    initial: S,
    settings: MatchSettings,
    transport: Transport,
    host: number,
    options: WatchOptions,
  ) {
    this.settings = settings;
    this.#game = game;
    this.#state = game.clone(initial);
    this.#transport = transport;
    this.#host = host;
    this.#options = options;
    this.#perFrame = settings.players * inputWordsOf(game);
    this.#now = options.now ?? Date.now;
    this.#heard = this.#now();
    this.#unsubscribe = transport.onMessage((from, payload) => {
      if (from !== host) return;
      const m = decodePeerMessage(payload);
      if (m?.t === 'frames') this.#onFrames(m);
    });
    this.#ack();
  }

  /** The next frame to simulate. */
  get frame(): number {
    return this.#frame;
  }

  /** Frames whose inputs have arrived (all of them, from frame 0). */
  get received(): number {
    return this.#received;
  }

  /** Frames received but not simulated yet. */
  get behind(): number {
    return this.#received - this.#frame;
  }

  /** The state at {@link SpectatorSession.frame}. */
  get state(): Readonly<S> {
    return this.#state;
  }

  /** How many host checksums matched so far. */
  get verified(): number {
    return this.#verified;
  }

  /** Milliseconds since the host last sent anything (the match may be over). */
  get silentMs(): number {
    return this.#now() - this.#heard;
  }

  /** Acknowledges what arrived; call once per tick. */
  update(): void {
    if (this.#now() - this.#acked >= (this.#options.ackMs ?? 100)) this.#ack();
  }

  /** Simulates one frame if its inputs are known; returns false otherwise. */
  step(): boolean {
    if (this.#frame >= this.#received) return false;
    const from = this.#frame * this.#perFrame;
    this.#game.step(this.#state, this.#inputs.slice(from, from + this.#perFrame));
    this.#frame++;
    const expected = this.#checksums.get(this.#frame);
    if (expected !== undefined) {
      const actual = this.#game.hash(this.#state) >>> 0;
      if (actual === expected) this.#verified++;
      else this.mismatch ??= { frame: this.#frame, expected, actual };
      this.#checksums.delete(this.#frame);
    }
    return true;
  }

  /** Stops listening and acknowledging. */
  dispose(): void {
    this.#unsubscribe();
  }

  #ack(): void {
    this.#acked = this.#now();
    this.#transport.send(
      this.#host,
      encodePeerMessage({
        t: 'watch',
        version: this.#options.version ?? PROTOCOL_VERSION,
        fingerprint: this.#options.fingerprint >>> 0,
        inputWords: inputWordsOf(this.#game),
        next: this.#received,
      }),
    );
  }

  #onFrames(m: Extract<PeerMessage, { t: 'frames' }>): void {
    if (m.words.length % this.#perFrame !== 0) return;
    this.#heard = this.#now();
    for (const [frame, hash] of m.checksums ?? []) {
      if (frame > this.#frame) this.#checksums.set(frame, hash);
    }
    const before = this.#received;
    this.#take(m.start, m.words);
    // Pieces that waited for a gap may now follow on.
    let progressed = true;
    while (progressed && this.#ahead.size > 0) {
      progressed = false;
      for (const [start, words] of this.#ahead) {
        if (start + words.length / this.#perFrame <= this.#received) {
          this.#ahead.delete(start);
        } else if (start <= this.#received) {
          this.#ahead.delete(start);
          this.#take(start, words);
          progressed = true;
        }
      }
    }
    if (this.#received > before) this.#ack();
  }

  #take(start: number, words: readonly number[]): void {
    const count = words.length / this.#perFrame;
    if (start > this.#received) {
      if (this.#ahead.size < 64) this.#ahead.set(start, words);
      return;
    }
    const skip = this.#received - start;
    for (let i = skip * this.#perFrame; i < count * this.#perFrame; i++) {
      this.#inputs.push(words[i] as number);
    }
    if (start + count > this.#received) this.#received = start + count;
  }
}
