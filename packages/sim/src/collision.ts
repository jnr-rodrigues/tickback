import { type Fixed, fxClamp, isqrt } from './fixed.js';

/** Axis-aligned box in fixed units: top-left corner plus size. */
export interface Aabb {
  readonly x: Fixed;
  readonly y: Fixed;
  readonly w: Fixed;
  readonly h: Fixed;
}

export const pointInAabb = (px: Fixed, py: Fixed, b: Aabb): boolean =>
  px >= b.x && px < b.x + b.w && py >= b.y && py < b.y + b.h;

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
