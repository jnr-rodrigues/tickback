# @tickback/sim

## 0.10.0

No changes in this release.

## 0.9.0

No changes in this release.

## 0.8.1

No changes in this release.

## 0.8.0

### Minor Changes

- 2a7c99e: `AabbGrid`: a uniform grid over static boxes, built once, for maps with many walls. `query(x0, y0, x1, y1)` returns the indices of the boxes that may touch an area, in ascending order and each once, so walking the candidates visits walls in the same order as a loop over all of them. `querySegment(ox, oy, dx, dy)` returns the candidates for `segmentAabb`, grown by the rounding of its Q16.16 entry time, so the earliest hit matches a check against every box. Integer math only, allocation-free when an output array is passed.

## 0.7.0

### Minor Changes

- e8b1bfe: Line of sight and barriers: `raycast`, `castSegment` and `lineOfSight` against boxes, discs (clouds) and segments; `segmentSegment` and `segmentDisc`; `barrierAhead` and `arcBarrier` for shields that follow a player's facing. Deterministic fixed-point math that stays exact on maps thousands of units wide.
- b31cff6: `visibilityPolygon(view, occluders)`: the area a viewer sees (a cone or a full circle), cut by walls, clouds and barriers, for renderers that hide what a player should not see. New guide: fog of war and shields.

### Patch Changes

- 359b267: Public API reviewed for 1.0: every export is documented, and API reports are committed in `etc/`. `@tickback/netcode` now exports `HandshakeOptions` (the options of `joinHandshake`, unnamed until now). The smoke-world helpers in `@tickback/sim` and the `World` layout constructor are marked `@internal`: they stay for this repository's own checks and are not part of the stable API.

## 0.6.0

No changes in this release.

## 0.1.0

### Minor Changes

- 4ecfbb1: Extensible simulation core: `World` (generational entities and int32 components in a single typed array, with clone, copyFrom, hash, serialize and deterministic query order), `Registry` (content indexed by registration order, with fingerprints) and `Pipeline` (ordered systems that games can extend with `before`/`after`). RNG helpers that advance state in place (`rngInt`, `rngRange`, `rngChance`, `rngPick`, `rngSpread`, `rngFork`). Swept collision (`segmentAabb`, `sweepCircleAabb`, `segmentCircle`) and integer `pointInPolygon`. `fnv1aWords` and `fnv1aString` hashes.
- 3e51844: Deterministic math core: Q16.16 fixed-point arithmetic (`fxMul`, `fxDiv`, `fxSqrt`, `isqrt`, ...), binary-angle trigonometry (`fxSin`, `fxCos`, `fxAtan2`) built from integer operations only, and collision primitives (`resolveCircleAabb`, `circlesOverlap`, `pointInAabb`).
