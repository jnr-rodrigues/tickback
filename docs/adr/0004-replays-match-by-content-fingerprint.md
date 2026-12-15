# ADR 0004 — A replay is compatible when its content fingerprint matches

Status: accepted · 2026-12-15

## Context

A replay stores the content fingerprint, the settings, every player's inputs and periodic checksums. Until protocol v6, `replayMatchesBuild` also required the replay's peer protocol version to equal the running one. Protocol v6 (wide inputs) would then have marked every replay recorded before it as "another build", although nothing that decides the simulation had changed.

## Decision

`replayMatchesBuild` compares **only the content fingerprint**. The replay file format has its own version (`REPLAY_VERSION`), checked when parsing, and older formats are upgraded on load (v1 loads as one input word).

## Why

Playback reads the inputs from the file; it never talks to a peer. What decides whether the same inputs give the same states is the simulation and its content, which is exactly what the fingerprint pins. The wire protocol is irrelevant to playback.

## Consequences

- Protocol bumps no longer invalidate recorded replays.
- A change to simulation rules **must** change the fingerprint, otherwise old replays would play back and diverge (the checksums in the replay still catch it, as a mismatch at the first differing frame).
- The matchmaker's result check (`crossCheck`) keeps refusing replays of different input widths, since those cannot come from the same match.
