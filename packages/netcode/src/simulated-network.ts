import type { Transport } from './transport.js';

/** Latency, jitter and loss applied to every message. */
export interface NetworkConditions {
  /** One-way delay in milliseconds. */
  latencyMs: number;
  /** Random extra delay in [-jitter, +jitter] milliseconds (can reorder packets). */
  jitterMs: number;
  /** Probability in [0, 1] that a packet is dropped. */
  lossRate: number;
}

interface Packet {
  readonly from: number;
  readonly to: number;
  readonly payload: Uint8Array;
  readonly at: number;
  readonly seq: number;
}

/**
 * In-memory network for tests and local demos: any number of peers, with
 * seeded (reproducible) latency, jitter and loss. Call `pump(now)` from the
 * game loop to deliver every packet whose time has come.
 */
export class SimulatedNetwork {
  /** Current conditions; change them at any time. */
  conditions: NetworkConditions;
  readonly #now: () => number;
  readonly #handlers = new Map<number, Set<(from: number, payload: Uint8Array) => void>>();
  #queue: Packet[] = [];
  #rng: number;
  #seq = 0;
  /** Messages sent so far. */
  sent = 0;
  /** Messages dropped by the simulated loss. */
  dropped = 0;

  constructor(
    conditions: Partial<NetworkConditions> = {},
    options: { seed?: number; now?: () => number } = {},
  ) {
    this.conditions = { latencyMs: 0, jitterMs: 0, lossRate: 0, ...conditions };
    this.#rng = (options.seed ?? 1) | 0;
    this.#now = options.now ?? (() => performance.now());
  }

  /** A transport for one player on this network. */
  createTransport(localPeer: number): Transport {
    const handlers = new Set<(from: number, payload: Uint8Array) => void>();
    this.#handlers.set(localPeer, handlers);
    return {
      localPeer,
      send: (toPeer, payload) => this.#send(localPeer, toPeer, payload),
      onMessage: (handler) => {
        handlers.add(handler);
        return () => handlers.delete(handler);
      },
      close: () => {
        this.#handlers.delete(localPeer);
      },
    };
  }

  /** Delivers due packets, oldest first. */
  pump(now = this.#now()): void {
    if (this.#queue.length === 0) return;
    const due: Packet[] = [];
    const later: Packet[] = [];
    for (const p of this.#queue) (p.at <= now ? due : later).push(p);
    this.#queue = later;
    due.sort((a, b) => a.at - b.at || a.seq - b.seq);
    for (const p of due) {
      for (const handler of this.#handlers.get(p.to) ?? []) handler(p.from, p.payload);
    }
  }

  /** Messages sent but not delivered yet. */
  get inFlight(): number {
    return this.#queue.length;
  }

  #send(from: number, to: number, payload: Uint8Array): void {
    this.sent++;
    if (this.#random() < this.conditions.lossRate) {
      this.dropped++;
      return;
    }
    const jitter = (this.#random() * 2 - 1) * this.conditions.jitterMs;
    const delay = Math.max(0, this.conditions.latencyMs + jitter);
    this.#queue.push({
      from,
      to,
      payload: payload.slice(),
      at: this.#now() + delay,
      seq: this.#seq++,
    });
  }

  /** Mulberry32 in [0, 1): reproducible conditions for a given seed. */
  #random(): number {
    this.#rng = (this.#rng + 0x6d2b79f5) | 0;
    let t = this.#rng;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
}
