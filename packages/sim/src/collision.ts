import { type Fixed, FX_ONE, fxClamp, fxMul, isqrt } from './fixed.js';

/** Axis-aligned box in fixed units: top-left corner plus size. */
export interface Aabb {
  /** Left edge. */
  readonly x: Fixed;
  /** Top edge. */
  readonly y: Fixed;
  /** Width. */
  readonly w: Fixed;
  /** Height. */
  readonly h: Fixed;
}

/** Whether a point lies inside a box (edges included). */
export const pointInAabb = (px: Fixed, py: Fixed, b: Aabb): boolean =>
  px >= b.x && px < b.x + b.w && py >= b.y && py < b.y + b.h;

/** Whether two circles overlap, with exact integer math. */
export function circlesOverlap(
  ax: Fixed,
  ay: Fixed,
  ar: Fixed,
  bx: Fixed,
  by: Fixed,
  br: Fixed,
): boolean {
  const dx = ax - bx;
  const dy = ay - by;
  const r = ar + br;
  return dx * dx + dy * dy < r * r;
}

/**
 * Pushes a circle out of a box. Returns the corrected center, or `null` when
 * they do not overlap. Exact integer math; deterministic everywhere.
 */
export function resolveCircleAabb(
  cx: Fixed,
  cy: Fixed,
  r: Fixed,
  b: Aabb,
): { x: Fixed; y: Fixed } | null {
  const qx = fxClamp(cx, b.x, b.x + b.w);
  const qy = fxClamp(cy, b.y, b.y + b.h);
  const dx = cx - qx;
  const dy = cy - qy;
  const distSq = dx * dx + dy * dy;
  if (distSq >= r * r) return null;

  if (distSq > 0) {
    const d = isqrt(distSq);
    return { x: (qx + Math.trunc((dx * r) / d)) | 0, y: (qy + Math.trunc((dy * r) / d)) | 0 };
  }

  // Center inside the box: leave through the closest side.
  const left = cx - b.x;
  const right = b.x + b.w - cx;
  const top = cy - b.y;
  const bottom = b.y + b.h - cy;
  const min = Math.min(left, right, top, bottom);
  if (min === left) return { x: (b.x - r) | 0, y: cy };
  if (min === right) return { x: (b.x + b.w + r) | 0, y: cy };
  if (min === top) return { x: cx, y: (b.y - r) | 0 };
  return { x: cx, y: (b.y + b.h + r) | 0 };
}

/** Keeps a circle inside the rectangle [0, w] × [0, h]. */
export const clampCircleToBounds = (
  cx: Fixed,
  cy: Fixed,
  r: Fixed,
  w: Fixed,
  h: Fixed,
): { x: Fixed; y: Fixed } => ({ x: fxClamp(cx, r, w - r), y: fxClamp(cy, r, h - r) });

/** Largest |t| a sweep computes before clamping, far beyond [0, 1]. */
const T_LIMIT = 1 << 30;

/** (a / b) as a Q16.16 ratio, clamped so tiny divisors cannot wrap int32. */
function ratio(a: number, b: number): Fixed {
  const t = Math.trunc((a * FX_ONE) / b);
  return t > T_LIMIT ? T_LIMIT : t < -T_LIMIT ? -T_LIMIT : t;
}

/**
 * First time t in [0, FX_ONE] at which the segment from (ox, oy) moving by
 * (dx, dy) enters the box, or -1 if it does not. A segment that starts inside
 * returns 0; one that only touches a face counts as a hit.
 */
export function segmentAabb(ox: Fixed, oy: Fixed, dx: Fixed, dy: Fixed, b: Aabb): Fixed {
  let tMin = 0;
  let tMax = FX_ONE;
  if (dx === 0) {
    if (ox < b.x || ox > b.x + b.w) return -1;
  } else {
    let t1 = ratio(b.x - ox, dx);
    let t2 = ratio(b.x + b.w - ox, dx);
    if (t1 > t2) [t1, t2] = [t2, t1];
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return -1;
  }
  if (dy === 0) {
    if (oy < b.y || oy > b.y + b.h) return -1;
  } else {
    let t1 = ratio(b.y - oy, dy);
    let t2 = ratio(b.y + b.h - oy, dy);
    if (t1 > t2) [t1, t2] = [t2, t1];
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return -1;
  }
  return tMin;
}

/**
 * Sweeps a moving circle against a box (the box grown by the radius, so
 * corners are treated as square: conservative, never misses a hit).
 * Returns the entry time in [0, FX_ONE] or -1.
 */
export const sweepCircleAabb = (
  x: Fixed,
  y: Fixed,
  r: Fixed,
  dx: Fixed,
  dy: Fixed,
  b: Aabb,
): Fixed => segmentAabb(x, y, dx, dy, { x: b.x - r, y: b.y - r, w: b.w + 2 * r, h: b.h + 2 * r });

/**
 * Does the segment from (ox, oy) moving by (dx, dy) pass within `r` of
 * (cx, cy)? Returns the time of closest approach in [0, FX_ONE], or -1.
 * This is what stops fast bullets from tunneling through thin targets.
 */
export function segmentCircle(
  ox: Fixed,
  oy: Fixed,
  dx: Fixed,
  dy: Fixed,
  cx: Fixed,
  cy: Fixed,
  r: Fixed,
): Fixed {
  // Cheap reject (also keeps every product below 2^53).
  if (Math.min(ox, ox + dx) > cx + r || Math.max(ox, ox + dx) < cx - r) return -1;
  if (Math.min(oy, oy + dy) > cy + r || Math.max(oy, oy + dy) < cy - r) return -1;
  const len = dx * dx + dy * dy;
  let t = 0;
  if (len > 0) {
    // IEEE division and multiplication by 2^16 are exact-or-correctly-rounded
    // everywhere, so this truncation is deterministic.
    t = Math.trunc((((cx - ox) * dx + (cy - oy) * dy) / len) * FX_ONE);
    t = fxClamp(t, 0, FX_ONE);
  }
  const px = ox + fxMul(dx, t) - cx;
  const py = oy + fxMul(dy, t) - cy;
  return px * px + py * py <= r * r ? t : -1;
}

/**
 * Even-odd point-in-polygon test on integers (e.g. map units, not Q16.16),
 * so every product stays exact. Points on an edge may land either side,
 * but always the same side on every machine.
 */
export function pointInPolygon(
  px: number,
  py: number,
  polygon: readonly (readonly [number, number])[],
): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i] as readonly [number, number];
    const [xj, yj] = polygon[j] as readonly [number, number];
    if (yi > py !== yj > py) {
      // px < xi + (py - yi) * (xj - xi) / (yj - yi), without division:
      const lhs = (px - xi) * (yj - yi);
      const rhs = (py - yi) * (xj - xi);
      if (yj > yi ? lhs < rhs : lhs > rhs) inside = !inside;
    }
  }
  return inside;
}
