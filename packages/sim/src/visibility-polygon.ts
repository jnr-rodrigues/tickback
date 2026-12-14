/**
 * Visibility for renderers: the area a viewer sees, cut by walls, clouds
 * and barriers. Floats on purpose: this is for drawing (a light cone, a
 * fog mask) and never feeds the simulation. Use `lineOfSight` in rules.
 */

/** A wall for drawing purposes: top-left corner and size, in map units. */
export interface ViewBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** A round occluder (a smoke cloud), in map units. */
export interface ViewDisc {
  readonly x: number;
  readonly y: number;
  readonly r: number;
}

/** A thin occluder (a shield), in map units. */
export interface ViewSegment {
  readonly ax: number;
  readonly ay: number;
  readonly bx: number;
  readonly by: number;
}

/** What blocks the view, in map units. */
export interface ViewOccluders {
  readonly boxes?: readonly ViewBox[];
  readonly discs?: readonly ViewDisc[];
  readonly segments?: readonly ViewSegment[];
}

/** Where a viewer stands and looks. Angles in radians, y growing downwards. */
export interface Viewpoint {
  readonly x: number;
  readonly y: number;
  readonly facing: number;
  /** Width of the cone (radians); 2π for all around. */
  readonly fov: number;
  readonly range: number;
}

/** Distance along the ray (dx, dy unit) to the first occluder, up to `max`. */
function castRay(
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  max: number,
  occ: ViewOccluders,
): number {
  let best = max;
  for (const b of occ.boxes ?? []) {
    let t0 = 0;
    let t1 = best;
    const slab = (o: number, d: number, lo: number, hi: number): boolean => {
      if (Math.abs(d) < 1e-12) return o >= lo && o <= hi;
      let a = (lo - o) / d;
      let c = (hi - o) / d;
      if (a > c) [a, c] = [c, a];
      t0 = Math.max(t0, a);
      t1 = Math.min(t1, c);
      return t0 <= t1;
    };
    if (slab(ox, dx, b.x, b.x + b.w) && slab(oy, dy, b.y, b.y + b.h)) best = Math.min(best, t0);
  }
  for (const d of occ.discs ?? []) {
    const fx = d.x - ox;
    const fy = d.y - oy;
    const along = fx * dx + fy * dy;
    const dist2 = fx * fx + fy * fy - along * along;
    if (dist2 > d.r * d.r) continue;
    const enter = along - Math.sqrt(d.r * d.r - dist2);
    if (fx * fx + fy * fy <= d.r * d.r) return 0;
    if (enter >= 0 && enter < best) best = enter;
  }
  for (const s of occ.segments ?? []) {
    const sx = s.bx - s.ax;
    const sy = s.by - s.ay;
    const den = dx * sy - dy * sx;
    if (Math.abs(den) < 1e-12) continue;
    const wx = s.ax - ox;
    const wy = s.ay - oy;
    const t = (wx * sy - wy * sx) / den;
    const u = (wx * dy - wy * dx) / den;
    if (t >= 0 && t < best && u >= 0 && u <= 1) best = t;
  }
  return best;
}

/**
 * The polygon a viewer sees: the viewpoint first, then the far edge of the
 * cone from one side to the other, pulled in wherever something blocks the
 * view. Extra rays aim at wall corners and barrier ends so edges stay sharp.
 * For a full circle (fov ≥ 2π) the viewpoint is left out.
 */
export function visibilityPolygon(
  view: Viewpoint,
  occluders: ViewOccluders,
  rays = 96,
): [number, number][] {
  const full = view.fov >= Math.PI * 2 - 1e-9;
  const half = full ? Math.PI : view.fov / 2;
  const start = view.facing - half;
  const angles: number[] = [];
  for (let k = 0; k <= rays; k++) angles.push(start + (2 * half * k) / rays);
  // Corners and ends just inside the cone, a hair to each side.
  const inCone = (a: number) => {
    const rel = Math.atan2(Math.sin(a - view.facing), Math.cos(a - view.facing));
    return full || Math.abs(rel) <= half;
  };
  const aimAt = (px: number, py: number) => {
    const a = Math.atan2(py - view.y, px - view.x);
    if (Math.hypot(px - view.x, py - view.y) > view.range * 1.5) return;
    for (const e of [-1e-4, 1e-4]) {
      if (!inCone(a + e)) continue;
      // Express it relative to `start` so the list sorts along the cone.
      let rel = a + e - start;
      rel -= Math.floor(rel / (Math.PI * 2)) * Math.PI * 2;
      if (rel <= 2 * half) angles.push(start + rel);
    }
  };
  for (const b of occluders.boxes ?? []) {
    aimAt(b.x, b.y);
    aimAt(b.x + b.w, b.y);
    aimAt(b.x, b.y + b.h);
    aimAt(b.x + b.w, b.y + b.h);
  }
  for (const s of occluders.segments ?? []) {
    aimAt(s.ax, s.ay);
    aimAt(s.bx, s.by);
  }
  angles.sort((a, b) => a - b);
  const points: [number, number][] = full ? [] : [[view.x, view.y]];
  for (const a of angles) {
    const dx = Math.cos(a);
    const dy = Math.sin(a);
    const t = castRay(view.x, view.y, dx, dy, view.range, occluders);
    points.push([view.x + dx * t, view.y + dy * t]);
  }
  return points;
}
