import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  FX_ONE,
  fx,
  fxAbs,
  fxAdd,
  fxClamp,
  fxDiv,
  fxFloor,
  fxFromFloat,
  fxLength,
  fxMax,
  fxMin,
  fxMul,
  fxNeg,
  fxSqrt,
  fxSub,
  fxToFloat,
  isqrt,
} from './fixed.js';

const int32 = fc.integer({ min: -0x80000000, max: 0x7fffffff });
const toInt32 = (v: bigint): number => Number(BigInt.asIntN(32, v));

describe('fixed-point', () => {
  it('converts integers and floats', () => {
    expect(fx(3)).toBe(3 * FX_ONE);
    expect(fx(-2)).toBe(-2 * FX_ONE);
    expect(fxFromFloat(1.5)).toBe(98304);
    expect(fxToFloat(fx(7))).toBe(7);
    expect(fxFloor(fxFromFloat(-1.25))).toBe(-2);
    expect(fxAbs(fx(-4))).toBe(fx(4));
    expect(fxClamp(fx(9), fx(0), fx(5))).toBe(fx(5));
    expect(fxClamp(fx(-9), fx(0), fx(5))).toBe(fx(0));
    expect(fxAdd(fx(2), fx(3))).toBe(fx(5));
    expect(fxSub(fx(2), fx(3))).toBe(fx(-1));
    expect(fxNeg(fx(2))).toBe(fx(-2));
    expect(fxMin(fx(2), fx(3))).toBe(fx(2));
    expect(fxMax(fx(2), fx(3))).toBe(fx(3));
    expect(fxAdd(0x7fffffff, 1)).toBe(-0x80000000); // wraps like int32
  });

  it('multiplies exactly like a 64-bit reference (floored, int32 wrap)', () => {
    fc.assert(
      fc.property(int32, int32, (a, b) => {
        const exact = (BigInt(a) * BigInt(b)) >> 16n; // arithmetic shift = floor
        expect(fxMul(a, b)).toBe(toInt32(exact));
      }),
      { numRuns: 2000 },
    );
  });

  it('divides like a 64-bit reference (truncated toward zero)', () => {
    fc.assert(
      fc.property(
        int32,
        int32.filter((b) => b !== 0),
        (a, b) => {
          const exact = (BigInt(a) << 16n) / BigInt(b); // BigInt division truncates
          expect(fxDiv(a, b)).toBe(toInt32(exact));
        },
      ),
      { numRuns: 2000 },
    );
    expect(() => fxDiv(1, 0)).toThrow(RangeError);
  });

  it('computes exact integer square roots', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER }), (n) => {
        const r = isqrt(n);
        expect(BigInt(r) * BigInt(r) <= BigInt(n)).toBe(true);
        expect(BigInt(r + 1) * BigInt(r + 1) > BigInt(n)).toBe(true);
      }),
      { numRuns: 2000 },
    );
    expect(() => isqrt(-1)).toThrow(RangeError);
    expect(() => isqrt(1.5)).toThrow(RangeError);
  });

  it('takes square roots and vector lengths', () => {
    expect(fxSqrt(fx(16))).toBe(fx(4));
    expect(fxSqrt(fx(2))).toBe(92681); // √2 × 65536, floored
    expect(fxLength(fx(3), fx(4))).toBe(fx(5));
    expect(() => fxSqrt(-1)).toThrow(RangeError);
  });
});
