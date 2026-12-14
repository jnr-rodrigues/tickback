import type { Fixed } from './fixed.js';

/**
 * Angles are 16-bit "binary angles": 65536 units per full turn, so they wrap
 * for free with `& 0xffff` and never involve floating point.
 */
export type Angle = number;
/** A full turn in binary angle units (an `Angle` is an integer, 65536 per turn). */
export const ANGLE_FULL = 65536;
/** Half a turn (180°) in binary angle units. */
export const ANGLE_HALF = 32768;
/** A quarter turn (90°) in binary angle units. */
export const ANGLE_QUARTER = 16384;

const STEPS = 1024; // table entries per quarter turn (+1 for the end point)
let table: Int32Array | undefined;

// π × 2^62, as an exact integer.
const PI_Q62 = 14488038916154245684n;
const Q62 = 62n;

/**
 * Quarter-wave sine table built with BigInt Taylor series: pure integer
 * arithmetic, so every engine produces the same table without shipping it.
 */
function sineTable(): Int32Array {
  if (table) return table;
  const t = new Int32Array(STEPS + 1);
  for (let k = 0; k <= STEPS; k++) {
    const x = (PI_Q62 * BigInt(k)) / BigInt(STEPS * 2); // k/STEPS × π/2, Q62
    const x2 = (x * x) >> Q62;
    let term = x;
    let sum = x;
    for (let n = 1n; term !== 0n; n++) {
      term = -((term * x2) >> Q62) / (2n * n * (2n * n + 1n));
      sum += term;
    }
    // Round Q62 → Q16.
    t[k] = Number((sum + (1n << 45n)) >> 46n);
  }
  table = t;
  return t;
}

/** sin on [0, π/2] for idx in [0, 16384], linearly interpolated. */
function quarter(idx: number): Fixed {
  const t = sineTable();
  const i = idx >> 4;
  const f = idx & 15;
  const a = t[i] as number;
  if (f === 0) return a;
  return a + ((((t[i + 1] as number) - a) * f) >> 4);
}

/** Sine of a binary angle, in Q16.16, from a table: identical in every engine. */
export function fxSin(angle: Angle): Fixed {
  const a = angle & 0xffff;
  const idx = a & 0x3fff;
  switch (a >> 14) {
    case 0:
      return quarter(idx);
    case 1:
      return quarter(ANGLE_QUARTER - idx);
    case 2:
      return -quarter(idx) | 0;
    default:
      return -quarter(ANGLE_QUARTER - idx) | 0;
  }
}

/** Cosine of a binary angle, in Q16.16 (see {@link fxSin}). */
export const fxCos = (angle: Angle): Fixed => fxSin(angle + ANGLE_QUARTER);

// atan(2^-i) in binary-angle units.
const ATAN = [8192, 4836, 2555, 1297, 651, 326, 163, 81, 41, 20, 10, 5, 3, 1, 1, 0];
const HI = 1 << 28;
const LO = 1 << 20;

/** Angle of the vector (x, y), any common scale. CORDIC in integers. atan2(0, 0) = 0. */
export function fxAtan2(y: number, x: number): Angle {
  if (x === 0 && y === 0) return 0;
  // Normalize magnitude: big enough for precision, small enough to never overflow.
  while (Math.abs(x) >= HI || Math.abs(y) >= HI) {
    x >>= 1;
    y >>= 1;
  }
  while (Math.abs(x) < LO && Math.abs(y) < LO) {
    x <<= 1;
    y <<= 1;
  }
  let angle = 0;
  if (x < 0) {
    x = -x;
    y = -y;
    angle = ANGLE_HALF;
  }
  for (let i = 0; i < ATAN.length; i++) {
    const dx = x >> i;
    const dy = y >> i;
    if (y > 0) {
      x += dy;
      y -= dx;
      angle += ATAN[i] as number;
    } else {
      x -= dy;
      y += dx;
      angle -= ATAN[i] as number;
    }
  }
  return angle & 0xffff;
}

/** Unit vector for an angle, as fixed [x, y]. */
export const fxDirection = (angle: Angle): [Fixed, Fixed] => [fxCos(angle), fxSin(angle)];
