# ADR 0001 — TypeScript everywhere, including the server

Status: accepted · 2026-12-13

## Context

The client must be TypeScript (browser). The matchmaker could be written in another language (.NET was considered), or the simulation could be compiled from Rust to WebAssembly.

## Decision

Everything is TypeScript: packages, example game and the Node matchmaker.

## Consequences

- Types, protocol messages and content schemas are written once and shared.
- The server can run the exact same simulation, which makes replay verification (and, later, spectators or an authoritative mode) cheap.
- One toolchain (pnpm, tsc, Biome, Vitest, Playwright) and one CI pipeline; contributors only need Node.
- Determinism must be achieved in JS (fixed-point math, own trigonometry) instead of relying on Rust integers.
