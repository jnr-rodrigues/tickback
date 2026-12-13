---
'@tickback/sim': minor
---

Extensible simulation core: `World` (generational entities and int32 components in a single typed array, with clone, copyFrom, hash, serialize and deterministic query order), `Registry` (content indexed by registration order, with fingerprints) and `Pipeline` (ordered systems that games can extend with `before`/`after`). RNG helpers that advance state in place (`rngInt`, `rngRange`, `rngChance`, `rngPick`, `rngSpread`, `rngFork`). Swept collision (`segmentAabb`, `sweepCircleAabb`, `segmentCircle`) and integer `pointInPolygon`. `fnv1aWords` and `fnv1aString` hashes.
