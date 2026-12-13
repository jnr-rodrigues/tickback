import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { fnv1a } from './hash.js';
import { nextRandom, randomInt } from './random.js';
import { createSmokeWorld, hashSmokeWorld, runSmoke, stepSmokeWorld } from './smoke.js';

describe('fnv1a', () => {
  it('matches the reference vectors', () => {
    const enc = new TextEncoder();
    expect(fnv1a(new Uint8Array())).toBe(0x811c9dc5);
    expect(fnv1a(enc.encode('a'))).toBe(0xe40c292c);
    expect(fnv1a(enc.encode('foobar'))).toBe(0xbf9cf968);
  });
});

describe('random', () => {
  it('is a pure function of its state', () => {
    fc.assert(
      fc.property(fc.integer(), (seed) => {
        expect(nextRandom(seed)).toEqual(nextRandom(seed));
      }),
    );
  });

  it('keeps randomInt inside [0, max)', () => {
    fc.assert(
      fc.property(fc.integer(), fc.integer({ min: 1, max: 1_000_000 }), (seed, max) => {
        const { value } = randomInt(seed, max);
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThan(max);
      }),
    );
  });
});

describe('smoke world', () => {
  it('produces the same hash for the same seed and frame count', () => {
    fc.assert(
      fc.property(fc.integer(), fc.integer({ min: 0, max: 200 }), (seed, frames) => {
        expect(runSmoke(seed, frames)).toBe(runSmoke(seed, frames));
      }),
      { numRuns: 50 },
    );
  });

  it('diverges when the seed changes', () => {
    expect(runSmoke(1, 60)).not.toBe(runSmoke(2, 60));
  });

  it('advances the frame counter', () => {
    const w = createSmokeWorld(7);
    stepSmokeWorld(w);
    stepSmokeWorld(w);
    expect(w.frame).toBe(2);
    expect(hashSmokeWorld(w)).toBe(runSmoke(7, 2));
  });
});
