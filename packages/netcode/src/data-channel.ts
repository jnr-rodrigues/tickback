import type { Transport } from './transport.js';

/**
 * The part of RTCDataChannel this transport needs, so tests (and other
 * runtimes) can provide their own.
 */
export interface DataChannelLike {
  readonly readyState: string;
  binaryType: string;
  send(data: Uint8Array<ArrayBuffer>): void;
  close(): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  addEventListener(type: 'open' | 'close' | 'error', listener: () => void): void;
  removeEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  removeEventListener(type: 'open' | 'close' | 'error', listener: () => void): void;
}

/**
 * Recommended RTCDataChannel options for rollback: inputs are resent in
 * every packet anyway, so waiting for retransmissions only adds latency.
 */
export const ROLLBACK_CHANNEL_OPTIONS = { ordered: false, maxRetransmits: 0 } as const;

export interface DataChannelTransport extends Transport {
  /** Called once when the channel closes or fails. Returns an unsubscribe function. */
  onClose(handler: () => void): () => void;
}

/** A two-party Transport over one data channel. */
export function dataChannelTransport(
  channel: DataChannelLike,
  localPeer: number,
  remotePeer: number,
): DataChannelTransport {
  channel.binaryType = 'arraybuffer';
  const messageHandlers = new Set<(from: number, payload: Uint8Array) => void>();
  const closeHandlers = new Set<() => void>();
  let closed = false;

  const onMessage = (event: { data: unknown }) => {
    const { data } = event;
    let bytes: Uint8Array;
    if (data instanceof ArrayBuffer) bytes = new Uint8Array(data);
    else if (ArrayBuffer.isView(data))
      bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    else if (typeof data === 'string') bytes = new TextEncoder().encode(data);
    else return;
    for (const h of messageHandlers) h(remotePeer, bytes);
  };
  const onClosed = () => {
    if (closed) return;
    closed = true;
    for (const h of closeHandlers) h();
  };
  channel.addEventListener('message', onMessage);
  channel.addEventListener('close', onClosed);
  channel.addEventListener('error', onClosed);

  return {
    localPeer,
    send(toPeer, payload) {
      if (toPeer !== remotePeer || closed || channel.readyState !== 'open') return;
      try {
        channel.send(payload as Uint8Array<ArrayBuffer>);
      } catch {
        // A full or closing buffer drops the packet: rollback tolerates loss.
      }
    },
    onMessage(handler) {
      messageHandlers.add(handler);
      return () => messageHandlers.delete(handler);
    },
    onClose(handler) {
      closeHandlers.add(handler);
      return () => closeHandlers.delete(handler);
    },
    close() {
      channel.removeEventListener('message', onMessage);
      channel.close();
      onClosed();
    },
  };
}
