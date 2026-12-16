import { FrameBuffer } from './frame-buffer.js';
import { type Input, inputWordsOf, type RollbackGame } from './game.js';

/** Options for {@link RollbackSession}. */
export interface SessionOptions {
  /** The player controlled on this machine. */
  readonly localPlayer: number;
  /**
   * Local inputs are scheduled this many frames ahead, which hides that much
   * latency without any rollback. Every peer must use the same value.
   */
  readonly inputDelay?: number;
  /** How far the simulation may run ahead of confirmed inputs before stalling. */
  readonly maxRollback?: number;
}

/** Counters for debugging overlays and benchmarks. They never affect the simulation. */
export interface SessionStats {
  /** Number of rollbacks performed. */
  rollbacks: number;
  /** Total frames re-simulated because of rollbacks. */
  resimulatedFrames: number;
  /** Depth (in frames) of the most recent rollback. */
  lastRollbackDepth: number;
  /** Deepest rollback so far. */
  maxRollbackDepth: number;
  /** Ticks where the session refused to advance because it was too far ahead. */
  stalls: number;
}

/** The first frame where two peers' final states differed. */
export interface Desync {
  /** The frame whose state differed. */
  readonly frame: number;
  /** This peer's state hash at that frame. */
  readonly local: number;
  /** The other peer's state hash at that frame. */
  readonly remote: number;
}

const INPUT_HISTORY = 256;
const CHECKSUM_HISTORY = 512;

/**
 * Rollback netcode session for one peer.
 *
 * Every frame runs immediately with the inputs known so far; missing remote
 * inputs are *predicted* by repeating that player's last confirmed input.
 * When a real input arrives and differs from the prediction, the session
 * restores the snapshot of that frame and re-simulates up to the present.
 */
export class RollbackSession<S> {
  readonly #game: RollbackGame<S>;
  readonly #localPlayer: number;
  readonly #inputDelay: number;
  readonly #maxRollback: number;
  readonly #words: number;

  #state: S;
  #frame = 0;
  #rollbackFrom = Number.POSITIVE_INFINITY;

  /** State at the start of each recent frame. */
  readonly #snapshots: FrameBuffer<S>;
  /** Confirmed inputs, per player and word (word 0 says whether the frame is known). */
  readonly #confirmed: FrameBuffer<number>[][];
  /** Inputs actually used when each frame was last simulated (confirmed or predicted). */
  readonly #used: FrameBuffer<number>[][];
  /** Highest frame f such that every input 0..f of the player is confirmed. */
  readonly #contiguous: number[];
  /** Most recent confirmed input of each player, used for prediction. */
  readonly #latest: { frame: number; words: number[] }[];
  /** Word 0 of `#confirmed` and `#used` per player: the whole input of one-word games, kept flat for the hot path. */
  readonly #confirmed0: FrameBuffer<number>[] = [];
  readonly #used0: FrameBuffer<number>[] = [];

  readonly #localChecksums = new FrameBuffer<number>(CHECKSUM_HISTORY);
  readonly #remoteChecksums = new FrameBuffer<number>(CHECKSUM_HISTORY);
  #checksummedUpTo = -1;
  #desync: Desync | null = null;

  /** Rollbacks, stalls and resimulated frames so far. */
  readonly stats: SessionStats = {
    rollbacks: 0,
    resimulatedFrames: 0,
    lastRollbackDepth: 0,
    maxRollbackDepth: 0,
    stalls: 0,
  };

  /** Called once per frame whose state can no longer change, with its hash. */
  onChecksum: ((frame: number, hash: number) => void) | undefined;
  readonly #checksumListeners = new Set<(frame: number, hash: number) => void>();
  /** Called the first time local and remote checksums disagree. */
  onDesync: ((desync: Desync) => void) | undefined;

  constructor(game: RollbackGame<S>, initial: S, options: SessionOptions) {
    const { localPlayer, inputDelay = 2, maxRollback = 8 } = options;
    if (!Number.isInteger(localPlayer) || localPlayer < 0 || localPlayer >= game.players) {
      throw new RangeError(`localPlayer must be in [0, ${game.players - 1}]`);
    }
    if (!Number.isInteger(inputDelay) || inputDelay < 0)
      throw new RangeError('inputDelay must be >= 0');
    if (!Number.isInteger(maxRollback) || maxRollback < 1)
      throw new RangeError('maxRollback must be >= 1');

    this.#game = game;
    this.#localPlayer = localPlayer;
    this.#inputDelay = inputDelay;
    this.#maxRollback = maxRollback;
    this.#words = inputWordsOf(game);
    this.#state = game.clone(initial);
    this.#snapshots = new FrameBuffer<S>(maxRollback + 2);
    this.#confirmed = [];
    this.#used = [];
    this.#contiguous = [];
    this.#latest = [];
    for (let p = 0; p < game.players; p++) {
      const confirmed: FrameBuffer<number>[] = [];
      const used: FrameBuffer<number>[] = [];
      for (let w = 0; w < this.#words; w++) {
        const buffer = new FrameBuffer<number>(INPUT_HISTORY);
        // Frames hidden by the input delay have no input from anyone.
        for (let f = 0; f < inputDelay; f++) buffer.set(f, 0);
        confirmed.push(buffer);
        used.push(new FrameBuffer<number>(INPUT_HISTORY));
      }
      this.#confirmed.push(confirmed);
      this.#used.push(used);
      this.#confirmed0.push(confirmed[0] as FrameBuffer<number>);
      this.#used0.push(used[0] as FrameBuffer<number>);
      this.#contiguous.push(inputDelay - 1);
      this.#latest.push({ frame: inputDelay - 1, words: new Array<number>(this.#words).fill(0) });
    }
  }

  /** The frame about to be simulated next. */
  get frame(): number {
    return this.#frame;
  }

  /** The current (possibly predicted) state, at the start of `frame`. */
  get state(): Readonly<S> {
    return this.#state;
  }

  /** The player this session controls. */
  get localPlayer(): number {
    return this.#localPlayer;
  }

  /** 32-bit words in one player's input per frame (the game's `inputWords`). */
  get inputWords(): number {
    return this.#words;
  }

  /** Frames between reading a local input and applying it. */
  get inputDelay(): number {
    return this.#inputDelay;
  }

  /** Last frame for which every player's input is confirmed. */
  get confirmedFrame(): number {
    let min = Number.POSITIVE_INFINITY;
    for (const c of this.#contiguous) if (c < min) min = c;
    return min;
  }

  /** Last frame up to which every input of `player` is confirmed (-1 if none yet). */
  confirmedFrameOf(player: number): number {
    return this.#contiguous[player] ?? -1;
  }

  /** First frame where local and remote checksums disagreed, if any. */
  get desync(): Desync | null {
    return this.#desync;
  }

  /**
   * Adds a listener for final-state checksums (frame, hash), next to
   * `onChecksum`. Returns an unsubscribe function.
   */
  subscribeChecksums(listener: (frame: number, hash: number) => void): () => void {
    this.#checksumListeners.add(listener);
    return () => this.#checksumListeners.delete(listener);
  }

  /**
   * Every player's confirmed input for `frame`, laid out as `step` gets it
   * (`inputWords` words per player), or null if any is still unknown (or too old).
   */
  confirmedInputs(frame: number): number[] | null {
    const out: number[] = [];
    for (const words of this.#confirmed) {
      if (!(words[0] as FrameBuffer<number>).has(frame)) return null;
      for (const buffer of words) out.push(buffer.get(frame) as number);
    }
    return out;
  }

  /**
   * Schedules this peer's input; returns the frame it applies to. With
   * `inputWords` above 1, pass that many words.
   */
  addLocalInput(input: Input): number {
    const frame = this.#frame + this.#inputDelay;
    this.#confirm(this.#localPlayer, frame, this.#check(input));
    return frame;
  }

  /**
   * Inputs this peer already confirmed for itself, for sending to others:
   * `inputWords` words per frame, frame after frame, stopping at the first gap.
   */
  localInputs(from: number, to: number): number[] {
    const out: number[] = [];
    const words = this.#confirmed[this.#localPlayer] as FrameBuffer<number>[];
    for (let f = Math.max(from, 0); f <= to; f++) {
      if (!(words[0] as FrameBuffer<number>).has(f)) break;
      for (const buffer of words) out.push(buffer.get(f) as number);
    }
    return out;
  }

  /** Adds a confirmed input of another player. If it differs from what was predicted, the next `advance()` rolls back and resimulates. Inputs for this session's own player, out-of-range players or frames already confirmed are ignored; an input with the wrong number of words throws. */
  addRemoteInput(player: number, frame: number, input: Input): void {
    if (player === this.#localPlayer || player < 0 || player >= this.#game.players) return;
    if (frame < this.#frame - INPUT_HISTORY / 2) return; // too old to matter
    this.#confirm(player, frame, this.#check(input));
  }

  /** Registers a remote checksum for desync detection. */
  addRemoteChecksum(frame: number, hash: number): void {
    this.#remoteChecksums.set(frame, hash >>> 0);
    this.#compareChecksums(frame);
  }

  /** True when the session is allowed to simulate another frame. */
  canAdvance(): boolean {
    return this.#frame - this.confirmedFrame <= this.#maxRollback;
  }

  /**
   * Simulates the next frame (rolling back first if a misprediction was
   * detected). Returns false, and does nothing, while too far ahead.
   */
  advance(): boolean {
    if (!this.canAdvance()) {
      this.stats.stalls++;
      return false;
    }
    if (this.#rollbackFrom < this.#frame) {
      const from = this.#rollbackFrom;
      const depth = this.#frame - from;
      this.#state = this.#game.clone(this.#snapshots.get(from) as S);
      for (let f = from; f < this.#frame; f++) this.#simulate(f);
      this.stats.rollbacks++;
      this.stats.resimulatedFrames += depth;
      this.stats.lastRollbackDepth = depth;
      if (depth > this.stats.maxRollbackDepth) this.stats.maxRollbackDepth = depth;
    }
    this.#rollbackFrom = Number.POSITIVE_INFINITY;
    this.#simulate(this.#frame);
    this.#frame++;
    this.#emitChecksums();
    return true;
  }

  /** Checks the word count of an input. */
  #check(input: Input): Input {
    const count = typeof input === 'number' ? 1 : input.length;
    if (count !== this.#words) {
      throw new RangeError(`an input has ${this.#words} word(s) in this game, got ${count}`);
    }
    return input;
  }

  #confirm(player: number, frame: number, input: Input): void {
    const first = this.#confirmed0[player] as FrameBuffer<number>;
    if (first.has(frame)) return;
    const latest = this.#latest[player] as { frame: number; words: number[] };
    const newest = frame > latest.frame;
    if (newest) latest.frame = frame;
    let differs: boolean;
    if (this.#words === 1) {
      const word = (typeof input === 'number' ? input : (input[0] as number)) >>> 0;
      first.set(frame, word);
      if (newest) latest.words[0] = word;
      differs = (this.#used0[player] as FrameBuffer<number>).get(frame) !== word;
    } else {
      const confirmed = this.#confirmed[player] as FrameBuffer<number>[];
      const used = this.#used[player] as FrameBuffer<number>[];
      differs = false;
      for (let w = 0; w < this.#words; w++) {
        const word = (typeof input === 'number' ? input : (input[w] as number)) >>> 0;
        (confirmed[w] as FrameBuffer<number>).set(frame, word);
        if (newest) latest.words[w] = word;
        if ((used[w] as FrameBuffer<number>).get(frame) !== word) differs = true;
      }
    }

    let c = this.#contiguous[player] as number;
    while (first.has(c + 1)) c++;
    this.#contiguous[player] = c;

    // Already simulated with a different (predicted) input: roll back to it.
    if (frame < this.#frame && differs && frame < this.#rollbackFrom) this.#rollbackFrom = frame;
  }

  #simulate(frame: number): void {
    this.#snapshots.set(frame, this.#game.clone(this.#state));
    const inputs: number[] = [];
    if (this.#words === 1) {
      for (let p = 0; p < this.#game.players; p++) {
        // Unknown inputs are predicted: the player's latest confirmed input again.
        const bits =
          (this.#confirmed0[p] as FrameBuffer<number>).get(frame) ??
          ((this.#latest[p] as { words: number[] }).words[0] as number);
        (this.#used0[p] as FrameBuffer<number>).set(frame, bits);
        inputs.push(bits);
      }
      this.#game.step(this.#state, inputs);
      return;
    }
    for (let p = 0; p < this.#game.players; p++) {
      const confirmed = this.#confirmed[p] as FrameBuffer<number>[];
      const used = this.#used[p] as FrameBuffer<number>[];
      // Unknown inputs are predicted: the player's latest confirmed input again.
      const first = (confirmed[0] as FrameBuffer<number>).get(frame);
      const latest = (this.#latest[p] as { words: number[] }).words;
      for (let w = 0; w < this.#words; w++) {
        const word =
          first === undefined
            ? (latest[w] as number)
            : w === 0
              ? first
              : ((confirmed[w] as FrameBuffer<number>).get(frame) as number);
        (used[w] as FrameBuffer<number>).set(frame, word);
        inputs.push(word);
      }
    }
    this.#game.step(this.#state, inputs);
  }

  /** Hashes every frame whose starting state is now final. */
  #emitChecksums(): void {
    const finalUpTo = Math.min(this.confirmedFrame + 1, this.#frame);
    for (let f = this.#checksummedUpTo + 1; f <= finalUpTo; f++) {
      const state = f === this.#frame ? this.#state : this.#snapshots.get(f);
      if (state === undefined) continue;
      const hash = this.#game.hash(state) >>> 0;
      this.#localChecksums.set(f, hash);
      this.onChecksum?.(f, hash);
      for (const listener of this.#checksumListeners) listener(f, hash);
      this.#compareChecksums(f);
    }
    if (finalUpTo > this.#checksummedUpTo) this.#checksummedUpTo = finalUpTo;
  }

  #compareChecksums(frame: number): void {
    if (this.#desync) return;
    const local = this.#localChecksums.get(frame);
    const remote = this.#remoteChecksums.get(frame);
    if (local === undefined || remote === undefined || local === remote) return;
    this.#desync = { frame, local, remote };
    this.onDesync?.(this.#desync);
  }
}
