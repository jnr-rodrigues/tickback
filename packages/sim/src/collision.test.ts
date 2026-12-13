import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  type Aabb,
  circlesOverlap,
  clampCircleToBounds,
  pointInAabb,
  pointInPolygon,
  resolveCircleAabb,
  segmentAabb,
  segmentCircle,
  sweepCircleAabb,
} from './collision.js';
import { FX_ONE, fx } from './fixed.js';

const box: Aabb = { x: fx(100), y: fx(100), w: fx(50), h: fx(30) };

describe('collision', () => {
  it('tests points against boxes (right/bottom edges exclusive)', () => {
    expect(pointInAabb(fx(100), fx(100), box)).toBe(true);
    expect(pointInAabb(fx(150), fx(110), box)).toBe(false);
    expect(pointInAabb(fx(99), fx(110), box)).toBe(false);
  });

  it('tests circle overlap', () => {
    expect(circlesOverlap(0, 0, fx(5), fx(9), 0, fx(5))).toBe(true);
    expect(circlesOverlap(0, 0, fx(5), fx(10), 0, fx(5))).toBe(false);
  });

  it('ignores circles that do not touch the box', () => {
    expect(resolveCircleAabb(fx(80), fx(80), fx(10), box)).toBeNull();
  });

  it('pushes a circle touching an edge out along the normal', () => {
    expect(resolveCircleAabb(fx(95), fx(110), fx(10), box)).toEqual({ x: fx(90), y: fx(110) });
    expect(resolveCircleAabb(fx(120), fx(135), fx(10), box)).toEqual({ x: fx(120), y: fx(140) });
  });

  it('pushes a circle whose center is inside through the nearest side', () => {
    expect(resolveCircleAabb(fx(102), fx(115), fx(10), box)).toEqual({ x: fx(90), y: fx(115) });
    expect(resolveCircleAabb(fx(148), fx(115), fx(10), box)).toEqual({ x: fx(160), y: fx(115) });
    expect(resolveCircleAabb(fx(125), fx(101), fx(10), box)).toEqual({ x: fx(125), y: fx(90) });
    expect(resolveCircleAabb(fx(125), fx(129), fx(10), box)).toEqual({ x: fx(125), y: fx(140) });
  });

  it('never leaves a resolved circle overlapping the box', () => {
    const c = fc.integer({ min: fx(60), max: fx(190) });
    fc.assert(
      fc.property(c, c, (x, y) => {
        const r = fx(10);
        const out = resolveCircleAabb(x, y, r, box);
        if (!out) return;
        expect(resolveCircleAabb(out.x, out.y, r - 2, box)).toBeNull();
      }),
      { numRuns: 3000 },
    );
  });

  it('clamps circles to the world bounds', () => {
    expect(clampCircleToBounds(fx(-5), fx(500), fx(10), fx(800), fx(400))).toEqual({
      x: fx(10),
      y: fx(390),
    });
  });
});

describe('sweeps (anti-tunneling)', () => {
  const box = { x: fx(10), y: fx(0), w: fx(2), h: fx(10) }; // a thin wall

  it('segment vs box: hit time, miss, start inside, touching', () => {
    // From x=0 moving 20 units right: enters the wall at x=10 → t = 0.5
    expect(segmentAabb(fx(0), fx(5), fx(20), 0, box)).toBe(FX_ONE / 2);
    // A fast bullet skipping over the thin wall in one step is still caught.
    expect(segmentAabb(fx(5), fx(5), fx(100), 0, box)).toBeGreaterThan(0);
    expect(segmentAabb(fx(0), fx(20), fx(20), 0, box)).toBe(-1); // passes below
    expect(segmentAabb(fx(0), fx(5), fx(5), 0, box)).toBe(-1); // stops short
    expect(segmentAabb(fx(11), fx(5), fx(5), fx(1), box)).toBe(0); // starts inside
    expect(segmentAabb(fx(0), fx(10), fx(20), 0, box)).toBe(FX_ONE / 2); // grazes the bottom face
    expect(segmentAabb(fx(11), fx(-5), 0, fx(20), box)).toBe(FX_ONE / 4); // vertical
    expect(segmentAabb(fx(0), fx(-5), 0, fx(20), box)).toBe(-1); // vertical, beside it
    expect(segmentAabb(fx(20), fx(5), -fx(20), 1, box)).toBe(Math.trunc(FX_ONE * 0.4)); // leftwards
    expect(segmentAabb(fx(0), fx(5), 1, 0, box)).toBe(-1); // tiny step, huge ratios clamp
  });

  it('circle sweep treats the box as grown by the radius', () => {
    expect(sweepCircleAabb(fx(0), fx(5), fx(2), fx(20), 0, box)).toBe(Math.trunc(FX_ONE * 0.4));
    expect(sweepCircleAabb(fx(0), fx(11), fx(2), fx(20), 0, box)).toBeGreaterThan(0);
    expect(sweepCircleAabb(fx(0), fx(13), fx(2), fx(20), 0, box)).toBe(-1);
  });

  it('segment vs circle: catches pass-through targets', () => {
    // Bullet moves 40 units in one step right through a target of radius 3.
    expect(segmentCircle(fx(0), fx(0), fx(40), 0, fx(20), fx(1), fx(3))).toBe(FX_ONE / 2);
    expect(segmentCircle(fx(0), fx(0), fx(40), 0, fx(20), fx(5), fx(3))).toBe(-1);
    expect(segmentCircle(fx(0), fx(0), fx(10), 0, fx(20), fx(0), fx(3))).toBe(-1); // too short
    expect(segmentCircle(fx(0), fx(0), 0, 0, fx(1), fx(0), fx(3))).toBe(0); // not moving, overlapping
    expect(segmentCircle(fx(0), fx(0), fx(40), 0, fx(20), fx(3), fx(3))).toBe(FX_ONE / 2); // touching
    expect(segmentCircle(fx(0), fx(0), fx(40), 0, fx(-20), fx(0), fx(3))).toBe(-1); // behind
  });
});

describe('pointInPolygon', () => {
  const tri: [number, number][] = [
    [0, 0],
    [10, 0],
    [0, 10],
  ];
  it('tests insideness with integers', () => {
    expect(pointInPolygon(2, 2, tri)).toBe(true);
    expect(pointInPolygon(8, 8, tri)).toBe(false);
    expect(pointInPolygon(-1, 2, tri)).toBe(false);
    const concave: [number, number][] = [
      [0, 0],
      [10, 0],
      [10, 10],
      [5, 4],
      [0, 10],
    ];
    expect(pointInPolygon(5, 2, concave)).toBe(true);
    expect(pointInPolygon(5, 8, concave)).toBe(false);
  });
});
