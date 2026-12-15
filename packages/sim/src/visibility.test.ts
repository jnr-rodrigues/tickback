import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { FX_ONE, fx, fxToFloat } from './fixed.js';
import { ANGLE_QUARTER } from './trig.js';
import {
  arcBarrier,
  barrierAhead,
  castSegment,
  lineOfSight,
  raycast,
  segmentDisc,
  segmentSegment,
} from './visibility.js';

const seg = (ax: number, ay: number, bx: number, by: number) => ({
  ax: fx(ax),
  ay: fx(ay),
  bx: fx(bx),
  by: fx(by),
});

describe('segment against segment', () => {
  it('finds where two segments cross, and nothing when they miss or run parallel', () => {
    const wall = seg(5, -5, 5, 5);
    expect(segmentSegment(fx(0), fx(0), fx(10), fx(0), wall)).toBe(FX_ONE / 2);
    expect(segmentSegment(fx(0), fx(0), fx(4), fx(0), wall)).toBe(-1);
    expect(segmentSegment(fx(0), fx(10), fx(10), fx(0), wall)).toBe(-1);
    expect(segmentSegment(fx(5), fx(-10), fx(0), fx(30), wall)).toBe(-1);
  });

  it('agrees with a float reference', () => {
    fc.assert(
      fc.property(
        fc.tuple(
          fc.integer({ min: -2800, max: 2800 }),
          fc.integer({ min: -2800, max: 2800 }),
          fc.integer({ min: -2800, max: 2800 }),
          fc.integer({ min: -2800, max: 2800 }),
          fc.integer({ min: -2800, max: 2800 }),
          fc.integer({ min: -2800, max: 2800 }),
          fc.integer({ min: -2800, max: 2800 }),
          fc.integer({ min: -2800, max: 2800 }),
        ),
        ([ox, oy, dx, dy, ax, ay, bx, by]) => {
          const t = segmentSegment(fx(ox), fx(oy), fx(dx), fx(dy), seg(ax, ay, bx, by));
          const den = dx * (by - ay) - dy * (bx - ax);
          if (den === 0) {
            // Parallel or degenerate: no hit. (A property must not return the
            // assertion: fast-check fails on any value but true or undefined.)
            expect(t).toBe(-1);
            return;
          }
          const tf = ((ax - ox) * (by - ay) - (ay - oy) * (bx - ax)) / den;
          const uf = ((ax - ox) * dy - (ay - oy) * dx) / den;
          const inside = tf >= 0 && tf <= 1 && uf >= 0 && uf <= 1;
          // Away from the ends, both must agree on hit or miss and on where.
          const margin = 1e-3;
          if (tf > margin && tf < 1 - margin && uf > margin && uf < 1 - margin) {
            expect(t / FX_ONE).toBeCloseTo(tf, 3);
          } else if (
            !inside &&
            (tf < -margin || tf > 1 + margin || uf < -margin || uf > 1 + margin)
          ) {
            expect(t).toBe(-1);
          }
        },
      ),
      {
        // Always run the degenerate cases: a move of length zero, and a parallel wall.
        examples: [[[0, 0, 0, 0, 5, 5, 10, 10]], [[0, 0, 10, 0, 0, 5, 20, 5]]],
      },
    );
  });
});

describe('segment against disc', () => {
  it('returns where the segment enters the disc', () => {
    const cloud = { x: fx(10), y: fx(0), r: fx(2) };
    expect(fxToFloat(segmentDisc(fx(0), fx(0), fx(20), fx(0), cloud))).toBeCloseTo(0.4, 3);
    expect(segmentDisc(fx(0), fx(5), fx(20), fx(0), cloud)).toBe(-1);
    expect(segmentDisc(fx(10), fx(1), fx(20), fx(0), cloud)).toBe(0);
    expect(segmentDisc(fx(0), fx(0), fx(5), fx(0), cloud)).toBe(-1);
  });

  it('catches near-tangent passes and rejects near misses exactly', () => {
    // A long ray that grazes a small disc close to its start.
    // Tangent at x = 1: 1/4000 of the way (16 in Q16.16).
    expect(segmentDisc(fx(0), fx(0), fx(4000), fx(0), { x: fx(1), y: fx(1), r: fx(1) })).toBe(16);
    expect(
      segmentDisc(fx(0), fx(0), fx(4000), fx(0), { x: fx(20), y: fx(2), r: fx(2) }),
    ).toBeGreaterThan(0);
    expect(segmentDisc(fx(0), fx(0), fx(4000), fx(0), { x: fx(20), y: fx(3), r: fx(2) })).toBe(-1);
    // A short cast that stops before a disc beyond its end does not hit it.
    expect(segmentDisc(0, 0, 256, 256, { x: 512, y: 512, r: 256 })).toBe(-1);
  });
});

describe('rays and line of sight', () => {
  const occluders = {
    boxes: [{ x: fx(40), y: fx(-10), w: fx(10), h: fx(20) }],
    discs: [{ x: fx(20), y: fx(0), r: fx(4) }],
    segments: [seg(60, -5, 60, 5)],
  };

  it('reports the nearest occluder and the hit point', () => {
    const hit = raycast(fx(0), fx(0), 0, fx(100), occluders);
    expect(hit?.kind).toBe('disc');
    expect(fxToFloat(hit?.x ?? 0)).toBeCloseTo(16, 1);
    expect(raycast(fx(0), fx(0), ANGLE_QUARTER, fx(100), occluders)).toBeNull();
    const past = castSegment(fx(30), fx(0), fx(100), fx(0), occluders);
    expect(past?.kind).toBe('box');
  });

  it('is blocked by walls, clouds and barriers, from inside a cloud too', () => {
    expect(lineOfSight(fx(0), fx(0), fx(0), fx(50), occluders)).toBe(true);
    expect(lineOfSight(fx(0), fx(0), fx(30), fx(0), occluders)).toBe(false);
    expect(lineOfSight(fx(20), fx(1), fx(20), fx(50), occluders)).toBe(false);
    expect(lineOfSight(fx(55), fx(0), fx(70), fx(0), { segments: occluders.segments })).toBe(false);
    // The same answer both ways, even off the 1/256 grid.
    const barrier = { segments: [{ ax: -256, ay: -fx(1), bx: -256, by: fx(1) }] };
    expect(lineOfSight(0, 0, 300, 0, barrier)).toBe(lineOfSight(300, 0, 0, 0, barrier));
  });
});

describe('barriers', () => {
  it('puts a straight barrier across the facing direction', () => {
    const b = barrierAhead(fx(0), fx(0), 0, fx(20), fx(15));
    expect([b.ax, b.ay, b.bx, b.by].map(fxToFloat)).toEqual([20, -15, 20, 15]);
    // A shot from the front is stopped; one from behind the barrier is not.
    expect(segmentSegment(fx(50), fx(0), fx(-100), fx(0), b)).toBeGreaterThanOrEqual(0);
    expect(segmentSegment(fx(-50), fx(5), fx(60), fx(0), b)).toBe(-1);
  });

  it('builds an arc of joined pieces around the facing', () => {
    const arc = arcBarrier(fx(0), fx(0), ANGLE_QUARTER, fx(20), 21845, 4);
    expect(arc).toHaveLength(4);
    for (let k = 1; k < arc.length; k++) {
      expect(arc[k]?.ax).toBe(arc[k - 1]?.bx);
      expect(arc[k]?.ay).toBe(arc[k - 1]?.by);
    }
    // Facing down (+y): the arc sits in front, at y > 0.
    for (const s of arc) expect(fxToFloat(Math.min(s.ay, s.by))).toBeGreaterThan(9);
  });
});
