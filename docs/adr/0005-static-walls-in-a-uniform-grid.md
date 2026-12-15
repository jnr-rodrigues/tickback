# ADR 0005 — Static walls live in a uniform grid

Status: accepted · 2026-12-15

## Context

The arena tested every moving body and every projectile against every wall. On generated maps with 80 walls this cost 22.4 µs per step (34 µs on CI), and rollback replays up to 9 steps per rendered frame (E14, #145).

## Decision

`@tickback/sim` provides `AabbGrid`: walls are bucketed once, at map load, into a uniform grid of fixed cells (the arena uses 64 units), stored as compressed rows in `Int32Array`s. `query` returns candidate indices **in ascending order, without duplicates**; `querySegment` covers a moving segment with a margin for fixed-point rounding.

## Alternatives considered

- **Quadtree or BVH**: better for very uneven maps, but more code, allocation while building, and a traversal order that depends on the tree shape. Walls are static and maps are a few thousand units wide, so a flat grid is enough.
- **Spatial hashing of moving bodies too**: would also speed up body-to-body checks, but bodies move every frame, so the index would be rebuilt on every step, rollback included. At arena player counts body-to-body checks were not the cost; this can be revisited with a benchmark if a game has many more bodies.

## Consequences

- Ascending, duplicate-free candidates visit walls in the same order as the old linear scan, so the state hash did not change: same game, ~10× faster (2.1 µs per step on the same maps).
- The grid is built from `ArenaConfig` and never mutated, so it needs no snapshot and costs nothing to roll back.
- Destructible or moving walls would need another structure; this one is for static geometry only.
