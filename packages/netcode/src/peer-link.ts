import { decodePeerMessage, encodePeerMessage, type PeerMessage } from '@tickback/protocol';
import type { RollbackSession } from './session.js';
import type { Transport } from './transport.js';

export interface PeerLinkOptions {
  /** How many recent inputs each packet repeats, so a lost packet costs nothing. */
  readonly redundancy?: number;
  /** Clock for round-trip measurement (not used by the simulation). */
  readonly now?: () => number;
}

/**
 * Connects a RollbackSession to remote peers over any Transport: sends local
 * inputs (redundantly) and checksums, feeds received ones into the session,
 * and measures round-trip time.
 */
export class PeerLink<S> {
  readonly #session: RollbackSession<S>;
  readonly #transport: Transport;
  readonly #peers: readonly number[];
  readonly #redundancy: number;
  readonly #now: () => number;
  readonly #unsubscribe: () => void;
  #lastPing = Number.NEGATIVE_INFINITY;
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
    this.#redundancy = options.redundancy ?? 8;
    this.#now = options.now ?? (() => performance.now());
    this.#unsubscribe = transport.onMessage((from, payload) => this.#receive(from, payload));
    session.onChecksum = (frame, hash) => this.#broadcast({ t: 'checksum', frame, hash });
  }

  /** Records the local input for this tick and sends recent inputs to every peer. */
  sendInput(bits: number): void {
    const frame = this.#session.addLocalInput(bits);
    const start = Math.max(0, frame - this.#redundancy + 1);
    const recent = this.#session.localInputs(start, frame);
    if (recent.length > 0) {
      this.#broadcast({ t: 'inputs', player: this.#session.localPlayer, start, bits: recent });
    }
    const now = this.#now();
    if (now - this.#lastPing >= 500) {
      this.#lastPing = now;
      this.#broadcast({ t: 'ping', time: now });
    }
  }

  close(): void {
    this.#unsubscribe();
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
        m.bits.forEach((bits, i) => {
          this.#session.addRemoteInput(m.player, m.start + i, bits);
        });
        const last = m.start + m.bits.length - 1;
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
