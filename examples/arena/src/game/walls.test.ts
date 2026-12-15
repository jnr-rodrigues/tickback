import { type Aabb, AabbGrid, type Fixed, fx, resolveCircleAabb } from '@tickback/sim';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ArenaConfig } from './config.js';
import { trainingYard } from './content.js';
import { pushOutOfWalls } from './rules.js';

const withWalls = (walls: Aabb[], cell: Fixed): ArenaConfig => ({
  ...trainingYard,
  walls,
  wallGrid: new AabbGrid(walls, cell),
});

/** The loop the grid replaces: every wall, in list order. */
function everyWall(config: ArenaConfig, x: Fixed, y: Fixed): [Fixed, Fixed] {
  for (const wall of config.walls) {
    const out = resolveCircleAabb(x, y, config.playerRadius, wall);
    if (out) {
      x = out.x;
      y = out.y;
    }
  }
  return [x, y];
}

describe('pushOutOfWalls', () => {
  it('follows a push into a wall that was out of reach at first', () => {
    // The first wall pushes the player out to the left, into the second one,
    // which the first grid query (around x = 95) does not return.
    const config = withWalls(
      [
        { x: fx(90), y: 0, w: fx(40), h: fx(400) },
        { x: fx(60), y: 0, w: fx(10), h: fx(400) },
      ],
      fx(8),
    );
    expect(config.wallGrid.query(fx(83), fx(188), fx(107), fx(212))).toEqual([0]);
    expect(pushOutOfWalls(config, fx(95), fx(200))).toEqual([fx(82), fx(200)]);
    expect(everyWall(config, fx(95), fx(200))).toEqual([fx(82), fx(200)]);
  });

  it('gives the same position as pushing against every wall in order', () => {
    const wall = fc.record({
      x: fc.integer({ min: 0, max: fx(300) }),
      y: fc.integer({ min: 0, max: fx(300) }),
      w: fc.integer({ min: fx(1), max: fx(80) }),
      h: fc.integer({ min: fx(1), max: fx(80) }),
    });
    const pos = fc.integer({ min: 0, max: fx(380) });
    fc.assert(
      fc.property(
        fc.array(wall, { minLength: 1, maxLength: 40 }),
        fc.integer({ min: fx(4), max: fx(128) }),
        pos,
        pos,
        (walls, cell, x, y) => {
          const config = withWalls(walls, cell);
          expect(pushOutOfWalls(config, x, y)).toEqual(everyWall(config, x, y));
        },
      ),
      { numRuns: 500 },
    );
  });
});
