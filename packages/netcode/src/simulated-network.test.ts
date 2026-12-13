import { describe, expect, it } from 'vitest';
import { SimulatedNetwork } from './simulated-network.js';

const bytes = (n: number) => new Uint8Array([n]);

describe('SimulatedNetwork', () => {
  it('delivers after the configured latency', () => {
    let now = 0;
    const net = new SimulatedNetwork({ latencyMs: 50 }, { now: () => now });
    const a = net.createTransport(0);
    const b = net.createTransport(1);
    const got: number[] = [];
    b.onMessage((from, payload) => got.push(from * 100 + (payload[0] as number)));
    a.send(1, bytes(7));
    net.pump(49);
    expect(got).toEqual([]);
    expect(net.inFlight).toBe(1);
    now = 50;
    net.pump();
    expect(got).toEqual([7]);
    a.close();
    b.close();
  });

  it('drops roughly the configured share of packets, reproducibly', () => {
    const run = () => {
      const net = new SimulatedNetwork({ lossRate: 0.25 }, { seed: 42, now: () => 0 });
      const a = net.createTransport(0);
      net.createTransport(1);
      for (let i = 0; i < 4000; i++) a.send(1, bytes(i & 0xff));
      return net.dropped;
    };
    const dropped = run();
    expect(dropped / 4000).toBeGreaterThan(0.22);
    expect(dropped / 4000).toBeLessThan(0.28);
    expect(run()).toBe(dropped);
  });

  it('stops delivering after unsubscribe', () => {
    const net = new SimulatedNetwork({}, { now: () => 0 });
    const a = net.createTransport(0);
    const b = net.createTransport(1);
    let count = 0;
    const off = b.onMessage(() => count++);
    a.send(1, bytes(1));
    net.pump(0);
    off();
    a.send(1, bytes(2));
    net.pump(0);
    expect(count).toBe(1);
  });
});
