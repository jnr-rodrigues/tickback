/**
 * Anything that can move small binary messages between peers.
 * Implementations: in-memory loopback (tests), WebRTC DataChannel (v0.2).
 * Delivery is unreliable and unordered by contract: rollback tolerates it.
 */
export interface Transport {
  /** The player this transport sends for. */
  readonly localPeer: number;
  /** Sends a message to one player. It may be lost, duplicated or reordered. */
  send(toPeer: number, payload: Uint8Array): void;
  /** Listens to messages from any player. Returns an unsubscribe function. */
  onMessage(handler: (fromPeer: number, payload: Uint8Array) => void): () => void;
  /** Releases the transport. */
  close(): void;
}
