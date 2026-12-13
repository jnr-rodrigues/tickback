/**
 * Anything that can move small binary messages between peers.
 * Implementations: in-memory loopback (tests), WebRTC DataChannel (v0.2).
 * Delivery is unreliable and unordered by contract: rollback tolerates it.
 */
export interface Transport {
  readonly localPeer: number;
  send(toPeer: number, payload: Uint8Array): void;
  onMessage(handler: (fromPeer: number, payload: Uint8Array) => void): () => void;
  close(): void;
}
