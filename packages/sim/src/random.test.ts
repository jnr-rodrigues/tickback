import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  type RngHolder,
  rngChance,
  rngFork,
  rngInt,
  rngNext,
  rngPick,
  rngRange,
  rngSpread,
} from './random.js';

describe('rng helpers', () => {
  it('advance the holder in place, so restoring the number replays the sequence', () => {
    const h: RngHolder = { rng: 42 };
    const saved = h.rng;
    const first = [rngNext(h), rngInt(h, 100), rngSpread(h, 5)];
    h.rng = saved; // "roll back"
    expect([rngNext(h), rngInt(h, 100), rngSpread(h, 5)]).toEqual(first);
  });

  it('stay in range', () => {
    fc.assert(
      fc.property(fc.integer(), fc.integer({ min: 1, max: 1 << 21 }), (seed, max) => {
        const h = { rng: seed };
        const v = rngInt(h, max);
        return Number.isInteger(v) && v >= 0 && v < max;
      }),
    );
    const h = { rng: 7 };
    for (let i = 0; i < 1000; i++) {
      const r = rngRange(h, -3, 3);
      expect(r).toBeGreaterThanOrEqual(-3);
      expect(r).toBeLessThanOrEqual(3);
    }
  });

  it('are roughly uniform', () => {
    const h = { rng: 1 };
    const counts = new Array(10).fill(0);
    for (let i = 0; i < 20000; i++) counts[rngInt(h, 10)]++;
    for (const c of counts) expect(Math.abs(c - 2000)).toBeLessThan(200);
    let hits = 0;
    for (let i = 0; i < 20000; i++) if (rngChance(h, 1, 4)) hits++;
    expect(Math.abs(hits - 5000)).toBeLessThan(300);
  });

  it('pick from lists and reject bad arguments', () => {
    const h = { rng: 3 };
    expect(['a', 'b', 'c']).toContain(rngPick(h, ['a', 'b', 'c']));
    expect(() => rngPick(h, [])).toThrow(RangeError);
    expect(() => rngInt(h, 0)).toThrow(RangeError);
    expect(() => rngInt(h, 1.5)).toThrow(RangeError);
    expect(() => rngInt(h, 2 ** 22)).toThrow(RangeError);
  });

  it('fork independent, reproducible streams', () => {
    expect(rngFork(5, 0)).toBe(rngFork(5, 0));
    expect(rngFork(5, 0)).not.toBe(rngFork(5, 1));
    expect(rngFork(5, 0)).not.toBe(rngFork(6, 0));
  });
});
