import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  type Aabb,
  circlesOverlap,
  clampCircleToBounds,
  pointInAabb,
  resolveCircleAabb,
} from './collision.js';
import { fx } from './fixed.js';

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
