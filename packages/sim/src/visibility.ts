import { type Aabb, segmentAabb } from './collision.js';
import { type Fixed, FX_ONE, fxMul } from './fixed.js';
import { type Angle, fxCos, fxSin } from './trig.js';

/** A line segment from (ax, ay) to (bx, by), in fixed units. */
export interface Segment {
  readonly ax: Fixed;
  readonly ay: Fixed;
  readonly bx: Fixed;
  readonly by: Fixed;
}

/** A round occluder (a smoke cloud, a pillar), in fixed units. */
export interface Disc {
  readonly x: Fixed;
  readonly y: Fixed;
  readonly r: Fixed;
}

/** Everything that can stop a ray: boxes (walls), discs (clouds) and segments (barriers). */
export interface Occluders {
  readonly boxes?: readonly Aabb[];
  readonly discs?: readonly Disc[];
  readonly segments?: readonly Segment[];
}

/** The first thing a ray meets. */
export interface RayHit {
  /** Where along the ray, from 0 (origin) to FX_ONE (full length). */
  readonly t: Fixed;
  /** Hit point, fixed units. */
  readonly x: Fixed;
  readonly y: Fixed;
  /** Which list the occluder came from, and its index there. */
  readonly kind: 'box' | 'disc' | 'segment';
  readonly index: number;
}

/**
 * Products below are taken at 1/256 of a unit (Q8 instead of Q16.16), so
 * they stay exact integers below 2^53 even for maps thousands of units wide.
 */
const P = 8;
const q = (v: Fixed): number => v >> P;

/** num / den as a Q16.16 time; IEEE division is the same on every engine. */
const ratio = (num: number, den: number): Fixed => Math.trunc((num * FX_ONE) / den);

/**
 * First time t in [0, FX_ONE] at which the segment from (ox, oy) moving by
 * (dx, dy) crosses `s`, or -1. Parallel segments never cross (a collinear
 * overlap is not a crossing). Touching an end counts as a hit.
 */
export function segmentSegment(ox: Fixed, oy: Fixed, dx: Fixed, dy: Fixed, s: Segment): Fixed {
  // Quantize the end points, not the displacement: a→b and b→a then see the same segment.
  const rx = q(ox + dx) - q(ox);
  const ry = q(oy + dy) - q(oy);
  const sx = q(s.bx) - q(s.ax);
  const sy = q(s.by) - q(s.ay);
  const denom = rx * sy - ry * sx;
  if (denom === 0) return -1;
  const wx = q(s.ax) - q(ox);
  const wy = q(s.ay) - q(oy);
  const tNum = wx * sy - wy * sx;
  const uNum = wx * ry - wy * rx;
  if (denom > 0) {
    if (tNum < 0 || tNum > denom || uNum < 0 || uNum > denom) return -1;
  } else if (tNum > 0 || tNum < denom || uNum > 0 || uNum < denom) {
    return -1;
  }
  return ratio(tNum, denom);
}

/**
 * First time t in [0, FX_ONE] at which the segment from (ox, oy) moving by
 * (dx, dy) enters the disc, or -1. Starting inside returns 0.
 */
export function segmentDisc(ox: Fixed, oy: Fixed, dx: Fixed, dy: Fixed, d: Disc): Fixed {
  const r = q(d.r);
  const fx = q(d.x) - q(ox);
  const fy = q(d.y) - q(oy);
  if (fx * fx + fy * fy <= r * r) return 0;
  const rx = q(ox + dx) - q(ox);
  const ry = q(oy + dy) - q(oy);
  const len2 = rx * rx + ry * ry;
  if (len2 === 0) return -1;
  // Exact test with BigInt: distance² from the line × len² is cross², which can pass 2^53.
  const cross = BigInt(fx * ry - fy * rx);
  const reach = BigInt(r * r) * BigInt(len2) - cross * cross;
  if (reach < 0n) return -1;
  // Entry along the line, in units of the segment: (proj - √reach) / len².
  const proj = fx * rx + fy * ry;
  const half = Number(bigSqrt(reach));
  const enter = proj - half;
  if (enter > len2 || proj + half < 0) return -1;
  return enter <= 0 ? 0 : ratio(enter, len2);
}

/** Integer square root of a non-negative BigInt (floor). */
function bigSqrt(n: bigint): bigint {
  if (n < 2n) return n;
  let x = BigInt(Math.floor(Math.sqrt(Number(n))));
  while (x * x > n) x--;
  while ((x + 1n) * (x + 1n) <= n) x++;
  return x;
}

/**
 * Casts the segment from (ox, oy) moving by (dx, dy) against every
 * occluder and returns the first hit, or null. Ties go to the earlier list
 * (boxes, then discs, then segments) and the lower index, so the answer
 * never depends on anything but the inputs.
 */
export function castSegment(
  ox: Fixed,
  oy: Fixed,
  dx: Fixed,
  dy: Fixed,
  occluders: Occluders,
): RayHit | null {
  let best: { t: Fixed; kind: RayHit['kind']; index: number } | null = null;
  const consider = (t: Fixed, kind: RayHit['kind'], index: number) => {
    if (t >= 0 && (best === null || t < best.t)) best = { t, kind, index };
  };
  const { boxes = [], discs = [], segments = [] } = occluders;
  for (let i = 0; i < boxes.length; i++)
    consider(segmentAabb(ox, oy, dx, dy, boxes[i] as Aabb), 'box', i);
  for (let i = 0; i < discs.length; i++)
    consider(segmentDisc(ox, oy, dx, dy, discs[i] as Disc), 'disc', i);
  for (let i = 0; i < segments.length; i++)
    consider(segmentSegment(ox, oy, dx, dy, segments[i] as Segment), 'segment', i);
  if (best === null) return null;
  const hit: { t: Fixed; kind: RayHit['kind']; index: number } = best;
  return { ...hit, x: ox + fxMul(dx, hit.t), y: oy + fxMul(dy, hit.t) };
}

/**
 * Casts a ray from (ox, oy) in direction `angle`, `length` long (fixed
 * units), and returns the first occluder it meets, or null.
 */
export function raycast(
  ox: Fixed,
  oy: Fixed,
  angle: Angle,
  length: Fixed,
  occluders: Occluders,
): RayHit | null {
  return castSegment(ox, oy, fxMul(fxCos(angle), length), fxMul(fxSin(angle), length), occluders);
}

/**
 * Whether (bx, by) can be seen from (ax, ay): nothing in `occluders` lies on
 * the way. Being inside a disc (a cloud) blocks the view both in and out.
 */
export function lineOfSight(
  ax: Fixed,
  ay: Fixed,
  bx: Fixed,
  by: Fixed,
  occluders: Occluders,
): boolean {
  return castSegment(ax, ay, bx - ax, by - ay, occluders) === null;
}

/**
 * A straight barrier `distance` ahead of (x, y) in direction `angle`,
 * across it, `halfWidth` to each side: a shield held in front of a player.
 */
export function barrierAhead(
  x: Fixed,
  y: Fixed,
  angle: Angle,
  distance: Fixed,
  halfWidth: Fixed,
): Segment {
  const c = fxCos(angle);
  const s = fxSin(angle);
  const cx = x + fxMul(c, distance);
  const cy = y + fxMul(s, distance);
  // Perpendicular to the facing: (-sin, cos).
  const px = fxMul(-s, halfWidth);
  const py = fxMul(c, halfWidth);
  return { ax: cx - px, ay: cy - py, bx: cx + px, by: cy + py };
}

/**
 * An arc of `pieces` straight segments at `radius` around (x, y), centred
 * on `angle` and spanning `spread` (binary angle, e.g. 21845 for 120°):
 * a curved shield that covers a player's front and the flanks a little.
 */
export function arcBarrier(
  x: Fixed,
  y: Fixed,
  angle: Angle,
  radius: Fixed,
  spread: Angle,
  pieces: number,
): Segment[] {
  const n = Math.max(1, Math.trunc(pieces));
  const start = angle - Math.trunc(spread / 2);
  const point = (k: number): [Fixed, Fixed] => {
    const a = (start + Math.trunc((spread * k) / n)) & 0xffff;
    return [x + fxMul(fxCos(a), radius), y + fxMul(fxSin(a), radius)];
  };
  const out: Segment[] = [];
  let [ax, ay] = point(0);
  for (let k = 1; k <= n; k++) {
    const [bx, by] = point(k);
    out.push({ ax, ay, bx, by });
    ax = bx;
    ay = by;
  }
  return out;
}
