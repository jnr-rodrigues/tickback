import type { DataChannelLike } from '@tickback/netcode';

/**
 * How two browsers find each other. Only used to open a data channel; the
 * game itself only ever sees a Transport. Swap the implementation (PeerJS
 * today, the matchmaker's own signaling later) without touching the game.
 */
export interface Signaling {
  /**
   * Opens a match. `id` goes into the invite and watch links; spectators
   * that connect are handed to `onSpectator` (set it before they arrive).
   */
  host(): Promise<{
    id: string;
    guest: Promise<DataChannelLike>;
    onSpectator: (handler: (channel: DataChannelLike) => void) => void;
  }>;
  /** Connects to a match opened elsewhere, to play. */
  join(id: string): Promise<DataChannelLike>;
  /** Connects to a match opened elsewhere, to watch it. */
  watch(id: string): Promise<DataChannelLike>;
  close(): void;
}

export class SignalingError extends Error {
  override readonly name = 'SignalingError';
}
