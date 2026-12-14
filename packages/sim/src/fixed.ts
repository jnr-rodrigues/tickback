/**
 * Q16.16 fixed-point numbers, stored as int32 values in plain JS numbers.
 *
 * JS doubles do basic arithmetic identically in every engine, but
 * transcendental functions (Math.sin, Math.atan2, ...) are only
 * "implementation-approximated". Keeping simulation values as integers and
 * deriving every non-trivial function from integer operations makes the
 * simulation bit-identical across Chromium, Firefox, WebKit and Node.
 *
 * World coordinates must stay within ±1024 units so that squared distances
 * of raw values (below `2^53`) remain exact.
 */
export type Fixed = number;

/** Fractional bits of a `Fixed` value (Q16.16). */
export const FX_SHIFT = 16;
/** 1.0 as a `Fixed`. */
export const FX_ONE: Fixed = 1 << FX_SHIFT;
/** 0.5 as a `Fixed`. */
export const FX_HALF: Fixed = FX_ONE >> 1;

/** Integer → fixed. `n` must be an integer in [-32768, 32767]. */
export const fx = (n: number): Fixed => (n << FX_SHIFT) | 0;

/**
 * Float → fixed, rounding to nearest. Only for constants and content loading:
 * the conversion is deterministic, but simulation code should never need floats.
 */
export const fxFromFloat = (x: number): Fixed => Math.round(x * FX_ONE) | 0;

/** Fixed → float, for rendering and debugging only. */
export const fxToFloat = (a: Fixed): number => a / FX_ONE;

/** Fixed → integer, rounding toward negative infinity. */
export const fxFloor = (a: Fixed): number => a >> FX_SHIFT;

/** `a + b`, wrapped to int32 like every engine does. */
export const fxAdd = (a: Fixed, b: Fixed): Fixed => (a + b) | 0;
/** `a - b`, wrapped to int32. */
export const fxSub = (a: Fixed, b: Fixed): Fixed => (a - b) | 0;
/** `-a`, wrapped to int32. */
export const fxNeg = (a: Fixed): Fixed => -a | 0;
/** `|a|`, wrapped to int32. */
export const fxAbs = (a: Fixed): Fixed => (a < 0 ? -a : a) | 0;
/** The smaller of two values. */
export const fxMin = (a: Fixed, b: Fixed): Fixed => (a < b ? a : b);
/** The larger of two values. */
export const fxMax = (a: Fixed, b: Fixed): Fixed => (a > b ? a : b);
/** `a` limited to `[lo, hi]`. */
export const fxClamp = (a: Fixed, lo: Fixed, hi: Fixed): Fixed => (a < lo ? lo : a > hi ? hi : a);

/**
 * Exact product, floored, wrapping on int32 overflow.
 * Splitting both operands into 16-bit halves keeps every partial product
 * below 2^53, so no precision is lost in the double arithmetic.
 */
export function fxMul(a: Fixed, b: Fixed): Fixed {
  const ah = a >> 16;
  const al = a & 0xffff;
  const bh = b >> 16;
  const bl = b & 0xffff;
  return (ah * bh * 65536 + ah * bl + al * bh + ((al * bl) >>> 16)) | 0;
}

/** Quotient truncated toward zero. Throws on division by zero. */
export function fxDiv(a: Fixed, b: Fixed): Fixed {
  if (b === 0) throw new RangeError('fxDiv: division by zero');
  // a * 2^16 < 2^47 is exact, and IEEE division is correctly rounded, so the
  // truncated result equals the exact integer quotient.
  return Math.trunc((a * FX_ONE) / b) | 0;
}

/** `floor(sqrt(n))` for an integer `0 <= n < 2^53`, exact in every engine. */
export function isqrt(n: number): number {
  if (n < 0 || !Number.isInteger(n))
    throw new RangeError(`isqrt: expected a non-negative integer, got ${n}`);
  let r = Math.floor(Math.sqrt(n));
  // Correct any approximation error so the result does not depend on the engine.
  while (r * r > n) r--;
  while ((r + 1) * (r + 1) <= n) r++;
  return r;
}

/** Square root of a non-negative fixed value. */
export const fxSqrt = (a: Fixed): Fixed => {
  if (a < 0) throw new RangeError('fxSqrt: negative input');
  return isqrt(a * FX_ONE);
};

/** Length of the vector (x, y), both fixed. Coordinates must respect the ±1024 limit. */
export const fxLength = (x: Fixed, y: Fixed): Fixed => isqrt(x * x + y * y);
