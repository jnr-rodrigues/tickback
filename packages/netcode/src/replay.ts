import {
  decodeRuns,
  encodeRuns,
  PROTOCOL_VERSION,
  REPLAY_FORMAT,
  REPLAY_VERSION,
  type Replay,
} from '@tickback/protocol';
import { inputWordsOf, type RollbackGame } from './game.js';
import type { MatchSettings } from './handshake.js';
import type { RollbackSession } from './session.js';

/** What a {@link ReplayRecorder} writes into the replay besides the inputs. */
export interface RecorderOptions {
  /** Content and rules fingerprint of this build. */
  readonly fingerprint: number;
  /** The settings of the match. */
  readonly settings: MatchSettings;
  /** Keep a checksum every N frames. Default 60 (once a second). */
  readonly checksumEvery?: number;
  /** Name of the app, stored in the replay's metadata. */
  readonly app?: string;
}

/**
 * Records a match from one peer's session: every player's *confirmed* input
 * and periodic final-state checksums. Call `update()` after each advance.
 * Any peer's recording of the same match is identical.
 */
export class ReplayRecorder<S> {
  readonly #session: RollbackSession<S>;
  readonly #options: RecorderOptions;
  readonly #inputs: number[][];
  readonly #checksums: [number, number][] = [];
  readonly #unsubscribe: () => void;
  #frames = 0;

  constructor(session: RollbackSession<S>, options: RecorderOptions) {
    this.#session = session;
    this.#options = options;
    this.#inputs = Array.from({ length: options.settings.players }, () => []);
    const every = options.checksumEvery ?? 60;
    this.#unsubscribe = session.subscribeChecksums((frame, hash) => {
      if (frame % every === 0) this.#checksums.push([frame, hash]);
    });
  }

  /** Frames recorded so far. */
  get frames(): number {
    return this.#frames;
  }

  /** Records every newly confirmed frame. Call once per tick. */
  update(): void {
    while (this.#frames <= this.#session.confirmedFrame) {
      const inputs = this.#session.confirmedInputs(this.#frames);
      if (!inputs) break;
      const words = this.#session.inputWords;
      inputs.forEach((word, i) => {
        this.#inputs[Math.floor(i / words)]?.push(word);
      });
      this.#frames++;
    }
  }

  /** Stops listening to the session's checksums. */
  stop(): void {
    this.#unsubscribe();
  }

  /** The replay so far: confirmed frames only, so it never contains a guess. */
  toReplay(): Replay {
    this.update();
    return {
      format: REPLAY_FORMAT,
      version: REPLAY_VERSION,
      protocol: PROTOCOL_VERSION,
      fingerprint: this.#options.fingerprint >>> 0,
      settings: {
        ...this.#options.settings,
        ...(this.#options.settings.options ? { options: [...this.#options.settings.options] } : {}),
      },
      inputWords: this.#session.inputWords,
      frames: this.#frames,
      inputs: this.#inputs.map((list) => encodeRuns(list, this.#session.inputWords)),
      checksums: this.#checksums
        .filter(([f]) => f <= this.#frames)
        .map(([f, h]) => [f, h] as const),
      meta: {
        recordedAt: new Date().toISOString(),
        ...(this.#options.app ? { app: this.#options.app } : {}),
      },
    };
  }
}

/** A recorded checksum that playback did not reproduce. */
export interface ReplayMismatch {
  /** The frame whose state differed. */
  readonly frame: number;
  /** The hash stored in the replay. */
  readonly expected: number;
  /** The hash playback produced. */
  readonly actual: number;
}

/**
 * Plays a replay back frame by frame (for a viewer with pause and speed),
 * checking every recorded checksum on the way.
 */
export class ReplayPlayer<S> {
  /** The replay being played. */
  readonly replay: Replay;
  readonly #game: RollbackGame<S>;
  readonly #words: number;
  readonly #inputs: number[][];
  readonly #checksums: Map<number, number>;
  #state: S;
  #frame = 0;
  #verified = 0;
  /** The first checksum that did not match, if any. */
  mismatch: ReplayMismatch | null = null;

  constructor(game: RollbackGame<S>, initial: S, replay: Replay) {
    if (replay.settings.players !== game.players) {
      throw new RangeError(
        `replay has ${replay.settings.players} players, the game expects ${game.players}`,
      );
    }
    this.#words = inputWordsOf(game);
    if (replay.inputWords !== this.#words) {
      throw new RangeError(
        `replay has ${replay.inputWords} input word(s) per frame, the game expects ${this.#words}`,
      );
    }
    this.replay = replay;
    this.#game = game;
    this.#state = game.clone(initial);
    this.#inputs = replay.inputs.map((runs) => decodeRuns(runs));
    this.#checksums = new Map(replay.checksums.map(([f, h]) => [f, h]));
    this.#check();
  }

  /** The next frame to play. */
  get frame(): number {
    return this.#frame;
  }

  /** The state at {@link ReplayPlayer.frame}. */
  get state(): Readonly<S> {
    return this.#state;
  }

  /** Whether every recorded frame was played. */
  get done(): boolean {
    return this.#frame >= this.replay.frames;
  }

  /** How many recorded checksums matched so far. */
  get verified(): number {
    return this.#verified;
  }

  /** Advances one frame; returns false at the end. */
  step(): boolean {
    if (this.done) return false;
    const f = this.#frame;
    const words = this.#words;
    const inputs: number[] = [];
    for (const list of this.#inputs) {
      for (let w = 0; w < words; w++) inputs.push(list[f * words + w] as number);
    }
    this.#game.step(this.#state, inputs);
    this.#frame++;
    this.#check();
    return true;
  }

  /** Plays to the end; returns the final state hash. */
  runToEnd(): number {
    while (this.step()) {}
    return this.#game.hash(this.#state) >>> 0;
  }

  #check(): void {
    const expected = this.#checksums.get(this.#frame);
    if (expected === undefined) return;
    const actual = this.#game.hash(this.#state) >>> 0;
    if (actual === expected) this.#verified++;
    else this.mismatch ??= { frame: this.#frame, expected, actual };
  }
}
