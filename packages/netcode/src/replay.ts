import {
  decodeRuns,
  encodeRuns,
  PROTOCOL_VERSION,
  REPLAY_FORMAT,
  REPLAY_VERSION,
  type Replay,
} from '@tickback/protocol';
import type { RollbackGame } from './game.js';
import type { MatchSettings } from './handshake.js';
import type { RollbackSession } from './session.js';

export interface RecorderOptions {
  readonly fingerprint: number;
  readonly settings: MatchSettings;
  /** Keep a checksum every N frames. Default 60 (once a second). */
  readonly checksumEvery?: number;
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

  update(): void {
    while (this.#frames <= this.#session.confirmedFrame) {
      const inputs = this.#session.confirmedInputs(this.#frames);
      if (!inputs) break;
      inputs.forEach((bits, p) => {
        this.#inputs[p]?.push(bits);
      });
      this.#frames++;
    }
  }

  stop(): void {
    this.#unsubscribe();
  }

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
      frames: this.#frames,
      inputs: this.#inputs.map(encodeRuns),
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

export interface ReplayMismatch {
  readonly frame: number;
  readonly expected: number;
  readonly actual: number;
}

/**
 * Plays a replay back frame by frame (for a viewer with pause and speed),
 * checking every recorded checksum on the way.
 */
export class ReplayPlayer<S> {
  readonly replay: Replay;
  readonly #game: RollbackGame<S>;
  readonly #inputs: number[][];
  readonly #checksums: Map<number, number>;
  #state: S;
  #frame = 0;
  #verified = 0;
  mismatch: ReplayMismatch | null = null;

  constructor(game: RollbackGame<S>, initial: S, replay: Replay) {
    if (replay.settings.players !== game.players) {
      throw new RangeError(
        `replay has ${replay.settings.players} players, the game expects ${game.players}`,
      );
    }
    this.replay = replay;
    this.#game = game;
    this.#state = game.clone(initial);
    this.#inputs = replay.inputs.map((runs) => decodeRuns(runs));
    this.#checksums = new Map(replay.checksums.map(([f, h]) => [f, h]));
    this.#check();
  }

  get frame(): number {
    return this.#frame;
  }

  get state(): Readonly<S> {
    return this.#state;
  }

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
    this.#game.step(
      this.#state,
      this.#inputs.map((list) => list[f] as number),
    );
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
