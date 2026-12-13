# @tickback/sim

## 0.6.0

No changes in this release.

## 0.1.0

### Minor Changes

- 4ecfbb1: Extensible simulation core: `World` (generational entities and int32 components in a single typed array, with clone, copyFrom, hash, serialize and deterministic query order), `Registry` (content indexed by registration order, with fingerprints) and `Pipeline` (ordered systems that games can extend with `before`/`after`). RNG helpers that advance state in place (`rngInt`, `rngRange`, `rngChance`, `rngPick`, `rngSpread`, `rngFork`). Swept collision (`segmentAabb`, `sweepCircleAabb`, `segmentCircle`) and integer `pointInPolygon`. `fnv1aWords` and `fnv1aString` hashes.
- 3e51844: Deterministic math core: Q16.16 fixed-point arithmetic (`fxMul`, `fxDiv`, `fxSqrt`, `isqrt`, ...), binary-angle trigonometry (`fxSin`, `fxCos`, `fxAtan2`) built from integer operations only, and collision primitives (`resolveCircleAabb`, `circlesOverlap`, `pointInAabb`).
