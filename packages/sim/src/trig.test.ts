import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { FX_ONE, fx } from './fixed.js';
import {
  ANGLE_FULL,
  ANGLE_HALF,
  ANGLE_QUARTER,
  fxAtan2,
  fxCos,
  fxDirection,
  fxSin,
} from './trig.js';

const angle = fc.integer({ min: 0, max: ANGLE_FULL - 1 });
const toRad = (a: number): number => (a / ANGLE_FULL) * 2 * Math.PI;
/** Smallest difference between two binary angles. */
const angleDiff = (a: number, b: number): number => {
  const d = (a - b) & 0xffff;
  return Math.min(d, ANGLE_FULL - d);
};

describe('trigonometry', () => {
  it('hits the exact values at the quadrant boundaries', () => {
    expect(fxSin(0)).toBe(0);
    expect(fxSin(ANGLE_QUARTER)).toBe(FX_ONE);
    expect(fxSin(ANGLE_HALF)).toBe(0);
    expect(fxSin(ANGLE_HALF + ANGLE_QUARTER)).toBe(-FX_ONE);
    expect(fxCos(0)).toBe(FX_ONE);
    expect(fxDirection(ANGLE_QUARTER)).toEqual([0, FX_ONE]);
  });

  it('stays within 3e-5 (2 Q16 units) of Math.sin / Math.cos', () => {
    fc.assert(
      fc.property(angle, (a) => {
        expect(Math.abs(fxSin(a) / FX_ONE - Math.sin(toRad(a)))).toBeLessThan(3e-5);
        expect(Math.abs(fxCos(a) / FX_ONE - Math.cos(toRad(a)))).toBeLessThan(3e-5);
      }),
      { numRuns: 5000 },
    );
  });

  it('wraps angles outside one turn', () => {
    fc.assert(
      fc.property(angle, fc.integer({ min: -4, max: 4 }), (a, turns) => {
        expect(fxSin(a + turns * ANGLE_FULL)).toBe(fxSin(a));
      }),
    );
  });

  it('atan2 inverts direction within 4 angle units (0.02°)', () => {
    fc.assert(
      fc.property(angle, (a) => {
        const [x, y] = fxDirection(a);
        expect(angleDiff(fxAtan2(y, x), a)).toBeLessThanOrEqual(4);
      }),
      { numRuns: 5000 },
    );
  });

  it('atan2 matches Math.atan2 for arbitrary vectors', () => {
    const coord = fc.integer({ min: -fx(1000), max: fx(1000) });
    fc.assert(
      fc.property(coord, coord, (x, y) => {
        fc.pre(x !== 0 || y !== 0);
        const expected = Math.round((Math.atan2(y, x) / (2 * Math.PI)) * ANGLE_FULL) & 0xffff;
        expect(angleDiff(fxAtan2(y, x), expected)).toBeLessThanOrEqual(4);
      }),
      { numRuns: 5000 },
    );
    expect(fxAtan2(0, 0)).toBe(0);
    expect(fxAtan2(0, -5)).toBe(ANGLE_HALF);
  });
});
