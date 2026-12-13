# ADR 0002 — The engine is a kit; the arena is just an example

Status: accepted · 2026-12-13

## Context

The first game built on tickback is a top-down arena, but the engine is meant to power other, richer games.

## Decision

`@tickback/sim` knows nothing about "arena". Weapons, abilities, effects and terrain are registered through public extension registries. `examples/arena` uses only the public packages, exactly like a third-party game.

## Consequences

- The public API is exercised by the example from day one.
- Packages are published to npm and versioned together with Changesets.
- The example's content and art stay intentionally simple; richer content belongs to games built on top.
