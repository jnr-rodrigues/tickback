import {
  decodePeerMessage,
  encodePeerMessage,
  MAX_INPUTS_PER_MESSAGE,
  type PeerMessage,
} from '@tickback/protocol';
import type { Input } from './game.js';
import type { RollbackSession } from './session.js';
import type { Transport } from './transport.js';

/** Options for {@link PeerLink}. */
export interface PeerLinkOptions {
  /** How many recent inputs each packet repeats, so a lost packet costs nothing. */
  readonly redundancy?: number;
  /** Clock for round-trip measurement (not used by the simulation). */
  readonly now?: () => number;
  /** Duration of one frame in ms, for converting RTT into frames. Default 1000/60. */
  readonly frameMs?: number;
  /**
   * `update()` resends a peer's missing inputs once nothing went to it for
   * this long (while stalled, nothing else does). Default 100.
   */
  readonly resendMs?: number;
}

const SYNC_WINDOW = 40;
/** Minimum ticks between two time-sync waits, so slowing down stays invisible. */
const WAIT_SPACING = 10;

/**
 * Connects a RollbackSession to remote peers over any Transport: sends local
 * inputs (redundantly, and again from what each peer acknowledged) and
 * checksums, feeds received ones into the session, and measures round-trip
 * time. Call `update()` every tick, stalled or not, so a match recovers from
 * a network outage.
 */
export class PeerLink<S> {
  readonly #session: RollbackSession<S>;
  readonly #transport: Transport;
  readonly #peers: readonly number[];
  readonly #redundancy: number;
  readonly #now: () => number;
  readonly #unsubscribe: () => void;
  readonly #unsubscribeChecksums: () => void;
  readonly #frameMs: number;
  readonly #resendMs: number;
  /** Most inputs one message can carry (frames). */
  readonly #fit: number;
  #lastPing = Number.NEGATIVE_INFINITY;
  /** Latest frame of local input scheduled so far (-1 before the first). */
  #lastLocal = -1;
  /** Per peer: last frame up to which it has all of this side's inputs, as it said. */
  readonly #acked = new Map<number, number>();
  /** Per peer: when inputs last went to it. */
  readonly #lastSent = new Map<number, number>();
  readonly #localAdvantages: number[] = [];
  readonly #remoteAdvantages: number[] = [];
  #ticksSinceWait = 0;
  /** Latest frame advantage each remote peer reported. */
  readonly remoteAdvantage = new Map<number, number>();
  /** Smoothed round-trip time in ms (NaN until measured). */
  rttMs = Number.NaN;
  /** Latest frame for which each remote peer's input was received. */
  readonly remoteFrame = new Map<number, number>();

  constructor(
    session: RollbackSession<S>,
    transport: Transport,
    peers: readonly number[],
    options: PeerLinkOptions = {},
  ) {
    this.#session = session;
    this.#transport = transport;
    this.#peers = peers.filter((p) => p !== transport.localPeer);
    // Every packet must fit in one message, whatever the input width.
    const fit = Math.max(1, Math.floor(MAX_INPUTS_PER_MESSAGE / session.inputWords));
    this.#fit = fit;
    this.#redundancy = Math.min(options.redundancy ?? 8, fit);
    this.#now = options.now ?? (() => performance.now());
    this.#frameMs = options.frameMs ?? 1000 / 60;
    this.#resendMs = options.resendMs ?? 100;
    this.#unsubscribe = transport.onMessage((from, payload) => this.#receive(from, payload));
    this.#unsubscribeChecksums = session.subscribeChecksums((frame, hash) =>
      this.#broadcast({ t: 'checksum', frame, hash }),
    );
  }

  /**
   * Records the local input for this tick and sends recent inputs to every
   * peer. With `inputWords` above 1, pass that many words.
   */
  sendInput(input: Input): void {
    const frame = this.#session.addLocalInput(input);
    if (frame > this.#lastLocal) this.#lastLocal = frame;
    const advantage = this.localAdvantage();
    this.#sample(this.#localAdvantages, advantage);
    let remote = 0;
    for (const a of this.remoteAdvantage.values()) if (a > remote) remote = a;
    this.#sample(this.#remoteAdvantages, remote);
    const now = this.#now();
    for (const peer of this.#peers) this.#sendInputs(peer, advantage, now);
    this.#ping(now);
  }

  /**
   * Call once per tick, whether or not the session advances. While a peer
   * hears nothing (both sides stalled after an outage, say), resends it every
   * input it has not acknowledged, and keeps measuring round-trip time.
   */
  update(): void {
    if (this.#lastLocal < 0) return;
    const now = this.#now();
    for (const peer of this.#peers) {
      if (now - (this.#lastSent.get(peer) ?? Number.NEGATIVE_INFINITY) >= this.#resendMs) {
        this.#sendInputs(peer, undefined, now);
      }
    }
    this.#ping(now);
  }

  /**
   * How many frames this peer is ahead of the slowest remote peer, after
   * accounting for the time their latest input spent in flight.
   */
  localAdvantage(): number {
    let slowest = Number.POSITIVE_INFINITY;
    for (const p of this.#peers) {
      const last = this.remoteFrame.get(p);
      if (last === undefined) return 0;
      if (last < slowest) slowest = last;
    }
    if (!Number.isFinite(slowest)) return 0;
    const inFlight = Number.isNaN(this.rttMs) ? 0 : Math.round(this.rttMs / 2 / this.#frameMs);
    const remoteNow = slowest - this.#session.inputDelay + inFlight;
    return Math.max(-1023, Math.min(1023, this.#session.frame - remoteNow));
  }

  /**
   * Time synchronization: call once per tick, before `sendInput`. Returns
   * true when this peer runs ahead of the others and should skip this tick
   * (no input, no advance). Spacing the skips keeps them invisible while
   * both clocks converge, instead of stalling hard at the rollback limit.
   */
  shouldWait(): boolean {
    this.#ticksSinceWait++;
    if (this.#ticksSinceWait < WAIT_SPACING || this.#localAdvantages.length < SYNC_WINDOW / 2) {
      return false;
    }
    const diff = average(this.#localAdvantages) - average(this.#remoteAdvantages);
    if (diff < 2) return false;
    this.#ticksSinceWait = 0;
    return true;
  }

  /** Stops listening to the transport. The transport itself stays open. */
  close(): void {
    this.#unsubscribe();
    this.#unsubscribeChecksums();
  }

  #sample(window: number[], value: number): void {
    window.push(value);
    if (window.length > SYNC_WINDOW) window.shift();
  }

  /** Local inputs `peer` lacks (or the recent ones, if it never said), with its ack. */
  #sendInputs(peer: number, advantage: number | undefined, now: number): void {
    const last = this.#lastLocal;
    const acked = this.#acked.get(peer);
    let start = last - this.#redundancy + 1;
    if (acked !== undefined && acked + 1 < start) start = acked + 1;
    start = Math.max(0, start, last - this.#fit + 1);
    const bits = this.#session.localInputs(start, last);
    if (bits.length === 0) return;
    const ack = this.#session.confirmedFrameOf(peer);
    this.#transport.send(
      peer,
      encodePeerMessage({
        t: 'inputs',
        player: this.#session.localPlayer,
        start,
        bits,
        ...(advantage === undefined ? {} : { advantage }),
        ...(ack >= 0 ? { ack } : {}),
      }),
    );
    this.#lastSent.set(peer, now);
  }

  #ping(now: number): void {
    if (now - this.#lastPing < 500) return;
    this.#lastPing = now;
    this.#broadcast({ t: 'ping', time: now });
  }

  #broadcast(message: PeerMessage): void {
    const bytes = encodePeerMessage(message);
    for (const peer of this.#peers) this.#transport.send(peer, bytes);
  }

  #receive(from: number, payload: Uint8Array): void {
    const m = decodePeerMessage(payload);
    if (!m) return;
    switch (m.t) {
      case 'inputs': {
        const words = this.#session.inputWords;
        if (m.bits.length % words !== 0) break; // another input width: not for this game
        if (m.advantage !== undefined) this.remoteAdvantage.set(m.player, m.advantage);
        if (m.ack !== undefined && m.ack > (this.#acked.get(from) ?? -1))
          this.#acked.set(from, m.ack);
        const frames = m.bits.length / words;
        for (let i = 0; i < frames; i++) {
          const input =
            words === 1 ? (m.bits[i] as number) : m.bits.slice(i * words, (i + 1) * words);
          this.#session.addRemoteInput(m.player, m.start + i, input);
        }
        const last = m.start + frames - 1;
        if (last > (this.remoteFrame.get(m.player) ?? -1)) this.remoteFrame.set(m.player, last);
        break;
      }
      case 'checksum':
        this.#session.addRemoteChecksum(m.frame, m.hash);
        break;
      case 'ping':
        this.#transport.send(from, encodePeerMessage({ t: 'pong', time: m.time }));
        break;
      case 'pong': {
        const sample = this.#now() - m.time;
        this.rttMs = Number.isNaN(this.rttMs) ? sample : this.rttMs * 0.8 + sample * 0.2;
        break;
      }
      default:
        break;
    }
  }
}

const average = (values: readonly number[]): number =>
  values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length;
