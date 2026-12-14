import { describe, expect, it } from 'vitest';
import { visibilityPolygon } from './visibility-polygon.js';

const far = (points: [number, number][], ox: number, oy: number) =>
  Math.max(...points.map(([x, y]) => Math.hypot(x - ox, y - oy)));

describe('visibility polygon', () => {
  it('is the cone itself in the open', () => {
    const poly = visibilityPolygon({ x: 0, y: 0, facing: 0, fov: Math.PI / 2, range: 100 }, {}, 16);
    expect(poly[0]).toEqual([0, 0]);
    expect(poly).toHaveLength(18);
    for (const [x, y] of poly.slice(1)) expect(Math.hypot(x, y)).toBeCloseTo(100, 6);
    // Nothing behind the viewer.
    for (const [x] of poly) expect(x).toBeGreaterThanOrEqual(0);
  });

  it('is cut by walls, clouds and barriers', () => {
    const view = { x: 0, y: 0, facing: 0, fov: Math.PI / 3, range: 200 };
    expect(
      far(visibilityPolygon(view, { boxes: [{ x: 50, y: -100, w: 10, h: 200 }] }), 0, 0),
    ).toBeLessThan(60);
    const cloud = visibilityPolygon(view, { discs: [{ x: 80, y: 0, r: 20 }] });
    expect(cloud.some(([x, y]) => Math.abs(y) < 1 && x > 59 && x < 61)).toBe(true);
    const shield = visibilityPolygon(view, { segments: [{ ax: 30, ay: -500, bx: 30, by: 500 }] });
    expect(far(shield, 0, 0)).toBeLessThan(31 / Math.cos(Math.PI / 6) + 1e-6);
  });

  it('sees nothing out of a cloud it stands in, and keeps wall edges sharp', () => {
    const inside = visibilityPolygon(
      { x: 0, y: 0, facing: 0, fov: Math.PI, range: 100 },
      { discs: [{ x: 5, y: 0, r: 20 }] },
    );
    for (const [x, y] of inside) expect(Math.hypot(x, y)).toBeLessThan(1e-9);
    const edge = visibilityPolygon(
      { x: 0, y: 0, facing: 0, fov: Math.PI / 2, range: 300 },
      { boxes: [{ x: 100, y: 0, w: 20, h: 100 }] },
      8,
    );
    // A ray hugs the wall's corner at (100, 0): one point stops there, the next goes far past it.
    expect(edge.some(([x, y]) => Math.abs(x - 100) < 0.1 && Math.abs(y) < 0.1)).toBe(true);
    expect(edge.some(([x, y]) => x > 250 && Math.abs(y) < 1)).toBe(true);
  });

  it('covers all around with a full circle', () => {
    const ring = visibilityPolygon({ x: 0, y: 0, facing: 1, fov: Math.PI * 2, range: 10 }, {}, 12);
    expect(ring).toHaveLength(13);
    for (const [x, y] of ring) expect(Math.hypot(x, y)).toBeCloseTo(10, 6);
  });
});
