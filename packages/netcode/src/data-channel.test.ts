import { describe, expect, it } from 'vitest';
import { type DataChannelLike, dataChannelTransport } from './data-channel.js';

type Listener = (event: { data: unknown }) => void;

/** Two linked fake channels, delivering synchronously. */
function channelPair(): [FakeChannel, FakeChannel] {
  const a = new FakeChannel();
  const b = new FakeChannel();
  a.peer = b;
  b.peer = a;
  return [a, b];
}

class FakeChannel implements DataChannelLike {
  readyState = 'open';
  binaryType = 'blob';
  peer: FakeChannel | undefined;
  sent = 0;
  throwOnSend = false;
  readonly listeners = new Map<string, Set<Listener>>();

  send(data: Uint8Array<ArrayBuffer>): void {
    if (this.throwOnSend) throw new Error('buffer full');
    this.sent++;
    const copy = data.slice().buffer;
    this.peer?.emit('message', { data: copy });
  }
  close(): void {
    this.readyState = 'closed';
    this.emit('close', { data: null });
  }
  addEventListener(type: string, listener: Listener): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)?.add(listener);
  }
  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }
  emit(type: string, event: { data: unknown }): void {
    for (const l of this.listeners.get(type) ?? []) l(event);
  }
}

describe('dataChannelTransport', () => {
  it('moves bytes between the two ends and sets binaryType', () => {
    const [ca, cb] = channelPair();
    const a = dataChannelTransport(ca, 0, 1);
    const b = dataChannelTransport(cb, 1, 0);
    expect(ca.binaryType).toBe('arraybuffer');
    const got: [number, number[]][] = [];
    b.onMessage((from, bytes) => got.push([from, [...bytes]]));
    a.send(1, new Uint8Array([1, 2, 3]));
    a.send(7, new Uint8Array([9])); // not the remote peer: ignored
    expect(got).toEqual([[0, [1, 2, 3]]]);
  });

  it('accepts typed-array views and strings, ignores other payloads', () => {
    const [ca] = channelPair();
    const t = dataChannelTransport(ca, 0, 1);
    const got: number[][] = [];
    const off = t.onMessage((_, bytes) => got.push([...bytes]));
    const backing = new Uint8Array([0, 5, 6, 0]);
    ca.emit('message', { data: backing.subarray(1, 3) });
    ca.emit('message', { data: 'A' });
    ca.emit('message', { data: 42 });
    off();
    ca.emit('message', { data: 'B' });
    expect(got).toEqual([[5, 6], [65]]);
  });

  it('drops sends when not open or when the buffer throws', () => {
    const [ca] = channelPair();
    const t = dataChannelTransport(ca, 0, 1);
    ca.readyState = 'connecting';
    t.send(1, new Uint8Array([1]));
    expect(ca.sent).toBe(0);
    ca.readyState = 'open';
    ca.throwOnSend = true;
    expect(() => t.send(1, new Uint8Array([1]))).not.toThrow();
  });

  it('reports close once, from close(), the channel or an error', () => {
    const [ca, cb] = channelPair();
    const a = dataChannelTransport(ca, 0, 1);
    const b = dataChannelTransport(cb, 1, 0);
    let aClosed = 0;
    let bClosed = 0;
    a.onClose(() => aClosed++);
    const off = b.onClose(() => bClosed++);
    a.close();
    a.close();
    expect(aClosed).toBe(1);
    a.send(1, new Uint8Array([1]));
    expect(ca.sent).toBe(0);
    cb.emit('error', { data: null });
    cb.emit('close', { data: null });
    expect(bClosed).toBe(1);
    off();
  });
});
