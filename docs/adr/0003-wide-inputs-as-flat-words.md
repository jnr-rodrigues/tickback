# ADR 0003 — Wide inputs are a fixed number of flat 32-bit words

Status: accepted · 2026-12-15

## Context

Until v1.3 a player's input was one uint32 per frame. The arena already uses all 32 bits (buttons, weapon, abilities, character, 16-bit aim), so any new action meant squeezing bits. Games built on tickback will need more (E16, #153).

## Decision

- A game declares `inputWords` (1 to 16) once. The width is **fixed for the whole match**.
- `step` still receives one flat array: word `k` of player `p` is `inputs[p * inputWords + k]`.
- The session keeps one input buffer per player and word. Prediction repeats every word of the last confirmed input, and a difference in **any** word rolls back.
- Peers send the words flattened in the existing `inputs` message, up to `MAX_INPUTS_PER_MESSAGE` (256) words, so the redundancy shrinks for wide inputs instead of the packet growing.
- The width is part of the handshake (`hello.inputWords`, refused with `input-mismatch`) and of the replay (`Replay.inputWords`).

## Alternatives considered

- **Arbitrary objects per input** (serialized per frame): flexible, but every game would need a codec, comparisons would no longer be integer equality, and the allocation-free path for one-word games would be lost.
- **Variable width per frame**: smaller packets when idle, but buffers, prediction and replays would all need lengths per frame, for a saving the run-length replay encoding already gives.
- **One `bigint` per player**: simple to type, but slow to compare and copy in the hot rollback loop, and awkward on the wire.

## Consequences

- One-word games change nothing in their code; the one-word path allocates nothing more than before.
- Breaking for the wire (protocol v6) and the replay format (v2); v1 replays still load as one word.
- A game cannot change its width during a match; a mode with more actions must declare the widest width it needs.
