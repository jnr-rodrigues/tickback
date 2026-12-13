import { FrameBuffer } from './frame-buffer.js';
import type { RollbackGame } from './game.js';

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

  #state: S;
  #frame = 0;
  #rollbackFrom = Number.POSITIVE_INFINITY;

  /** State at the start of each recent frame. */
  readonly #snapshots: FrameBuffer<S>;
  /** Confirmed inputs per player. */
  readonly #confirmed: FrameBuffer<number>[];
  /** Inputs actually used when each frame was last simulated (confirmed or predicted). */
  readonly #used: FrameBuffer<number>[];
  /** Highest frame f such that every input 0..f of the player is confirmed. */
  readonly #contiguous: number[];
  /** Most recent confirmed input of each player, used for prediction. */
  readonly #latest: { frame: number; bits: number }[];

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
    this.#state = game.clone(initial);
    this.#snapshots = new FrameBuffer<S>(maxRollback + 2);
    this.#confirmed = [];
    this.#used = [];
    this.#contiguous = [];
    this.#latest = [];
    for (let p = 0; p < game.players; p++) {
      const confirmed = new FrameBuffer<number>(INPUT_HISTORY);
      // Frames hidden by the input delay have no input from anyone.
      for (let f = 0; f < inputDelay; f++) confirmed.set(f, 0);
      this.#confirmed.push(confirmed);
      this.#used.push(new FrameBuffer<number>(INPUT_HISTORY));
      this.#contiguous.push(inputDelay - 1);
      this.#latest.push({ frame: inputDelay - 1, bits: 0 });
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

  /** Every player's confirmed input for `frame`, or null if any is still unknown (or too old). */
  confirmedInputs(frame: number): number[] | null {
    const out: number[] = [];
    for (const buffer of this.#confirmed) {
      const bits = buffer.get(frame);
      if (bits === undefined) return null;
      out.push(bits);
    }
    return out;
  }

  /** Schedules this peer's input; returns the frame it applies to. */
  addLocalInput(bits: number): number {
    const frame = this.#frame + this.#inputDelay;
    this.#confirm(this.#localPlayer, frame, bits >>> 0);
    return frame;
  }

  /** Inputs this peer already confirmed for itself, for sending to others. */
  localInputs(from: number, to: number): number[] {
    const out: number[] = [];
    const buffer = this.#confirmed[this.#localPlayer] as FrameBuffer<number>;
    for (let f = Math.max(from, 0); f <= to; f++) {
      const bits = buffer.get(f);
      if (bits === undefined) break;
      out.push(bits);
    }
    return out;
  }

  /** Adds a confirmed input of another player. If it differs from what was predicted, the next `advance()` rolls back and resimulates. Inputs for this session's own player, out-of-range players or frames already confirmed are ignored. */
  addRemoteInput(player: number, frame: number, bits: number): void {
    if (player === this.#localPlayer || player < 0 || player >= this.#game.players) return;
    if (frame < this.#frame - INPUT_HISTORY / 2) return; // too old to matter
    this.#confirm(player, frame, bits >>> 0);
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

  #confirm(player: number, frame: number, bits: number): void {
    const confirmed = this.#confirmed[player] as FrameBuffer<number>;
    if (confirmed.has(frame)) return;
    confirmed.set(frame, bits);

    const latest = this.#latest[player] as { frame: number; bits: number };
    if (frame > latest.frame) {
      latest.frame = frame;
      latest.bits = bits;
    }
    let c = this.#contiguous[player] as number;
    while (confirmed.has(c + 1)) c++;
    this.#contiguous[player] = c;

    // Already simulated with a different (predicted) input: roll back to it.
    if (frame < this.#frame && (this.#used[player] as FrameBuffer<number>).get(frame) !== bits) {
      if (frame < this.#rollbackFrom) this.#rollbackFrom = frame;
    }
  }

  #inputFor(player: number, frame: number): number {
    const bits = (this.#confirmed[player] as FrameBuffer<number>).get(frame);
    return bits ?? (this.#latest[player] as { bits: number }).bits;
  }

  #simulate(frame: number): void {
    this.#snapshots.set(frame, this.#game.clone(this.#state));
    const inputs: number[] = [];
    for (let p = 0; p < this.#game.players; p++) {
      const bits = this.#inputFor(p, frame);
      (this.#used[p] as FrameBuffer<number>).set(frame, bits);
      inputs.push(bits);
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
