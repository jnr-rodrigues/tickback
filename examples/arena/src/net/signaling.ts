import type { DataChannelLike } from '@tickback/netcode';

/**
 * How two browsers find each other. Only used to open a data channel; the
 * game itself only ever sees a Transport. Swap the implementation (PeerJS
 * today, the matchmaker's own signaling later) without touching the game.
 */
export interface Signaling {
  /** Opens a match. `id` goes into the invite link. */
  host(): Promise<{ id: string; guest: Promise<DataChannelLike> }>;
  /** Connects to a match opened elsewhere. */
  join(id: string): Promise<DataChannelLike>;
  close(): void;
}

export class SignalingError extends Error {
  override readonly name = 'SignalingError';
}
