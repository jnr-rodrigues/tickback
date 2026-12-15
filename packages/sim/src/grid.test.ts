import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { type Aabb, segmentAabb } from './collision.js';
import { fx } from './fixed.js';
import { AabbGrid } from './grid.js';

const overlaps = (b: Aabb, x0: number, y0: number, x1: number, y1: number): boolean =>
  b.x <= x1 && b.x + b.w >= x0 && b.y <= y1 && b.y + b.h >= y0;

const coord = fc.integer({ min: -fx(600), max: fx(3000) });
const boxArb = fc.record({
  x: coord,
  y: coord,
  w: fc.integer({ min: 0, max: fx(400) }),
  h: fc.integer({ min: 0, max: fx(400) }),
});
const cellArb = fc.integer({ min: fx(16), max: fx(512) });

describe('AabbGrid', () => {
  it('returns every box that overlaps the area, ascending and once each', () => {
    fc.assert(
      fc.property(
        fc.array(boxArb, { maxLength: 60 }),
        cellArb,
        coord,
        coord,
        coord,
        coord,
        (boxes, cell, x0, y0, x1, y1) => {
          const grid = new AabbGrid(boxes, cell);
          const got = grid.query(x0, y0, x1, y1);
          const [lx, hx] = x0 <= x1 ? [x0, x1] : [x1, x0];
          const [ly, hy] = y0 <= y1 ? [y0, y1] : [y1, y0];
          boxes.forEach((b, i) => {
            if (overlaps(b, lx, ly, hx, hy)) expect(got).toContain(i);
          });
          for (let k = 1; k < got.length; k++) expect(got[k]).toBeGreaterThan(got[k - 1] as number);
        },
      ),
    );
  });

  it('finds the same first wall hit as checking every wall', () => {
    fc.assert(
      fc.property(
        fc.array(boxArb, { maxLength: 60 }),
        cellArb,
        coord,
        coord,
        fc.integer({ min: -fx(300), max: fx(300) }),
        fc.integer({ min: -fx(300), max: fx(300) }),
        (boxes, cell, ox, oy, dx, dy) => {
          const grid = new AabbGrid(boxes, cell);
          const first = (ids: Iterable<number>) => {
            let best = -1;
            for (const i of ids) {
              const t = segmentAabb(ox, oy, dx, dy, boxes[i] as Aabb);
              if (t >= 0 && (best < 0 || t < best)) best = t;
            }
            return best;
          };
          expect(first(grid.querySegment(ox, oy, dx, dy))).toBe(first(boxes.keys()));
        },
      ),
    );
  });

  it('keeps boxes that segmentAabb rounds into a hit', () => {
    // 1/65536 of a unit away and moving off: segmentAabb truncates the entry time to 0.
    const boxes = [{ x: 0, y: 0, w: 0, h: 0 }];
    expect(segmentAabb(0, -1, 0, -65537, boxes[0] as Aabb)).toBe(0);
    expect(new AabbGrid(boxes, fx(16)).querySegment(0, -1, 0, -65537)).toEqual([0]);
  });

  it('gives the same answer for every query, however many came before', () => {
    const boxes = [
      { x: fx(0), y: fx(0), w: fx(300), h: fx(20) },
      { x: fx(100), y: fx(100), w: fx(20), h: fx(20) },
      { x: fx(250), y: fx(0), w: fx(20), h: fx(300) },
    ];
    const grid = new AabbGrid(boxes, fx(64));
    const out: number[] = [];
    const first = [...grid.query(fx(90), fx(0), fx(260), fx(110), out)];
    for (let i = 0; i < 100; i++) grid.query(fx(i), fx(i), fx(i + 5), fx(i + 5));
    expect(grid.query(fx(90), fx(0), fx(260), fx(110), out)).toEqual(first);
    expect(first).toEqual([0, 1, 2]);
    expect(grid.query(fx(110), fx(110), fx(110), fx(110))).toEqual([1]);
  });

  it('handles no boxes and areas outside the grid', () => {
    expect(new AabbGrid([], fx(32)).query(0, 0, fx(10), fx(10))).toEqual([]);
    const grid = new AabbGrid([{ x: fx(10), y: fx(10), w: fx(5), h: fx(5) }], fx(32));
    expect(grid.size).toBe(1);
    expect(grid.query(fx(-500), fx(-500), fx(-400), fx(-400))).toEqual([]);
    expect(grid.query(fx(900), fx(900), fx(901), fx(901))).toEqual([]);
  });

  it('rejects cell sizes that are not positive integers, or too small for the boxes', () => {
    expect(() => new AabbGrid([], 0)).toThrow(RangeError);
    expect(() => new AabbGrid([], 1.5)).toThrow(RangeError);
    expect(() => new AabbGrid([{ x: 0, y: 0, w: fx(5000), h: fx(5000) }], 1)).toThrow(
      /larger cellSize/,
    );
  });
});
