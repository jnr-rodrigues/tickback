---
'@tickback/protocol': minor
'@tickback/netcode': minor
---

**Breaking (wire and replay format).** Protocol v6: `hello` carries `inputWords` (absent means 1, so an older build's hello still parses and is refused for its version), and peers whose input width differs refuse with the new reason `input-mismatch` (the handshakes take `inputWords` in their options, default 1). `MAX_INPUTS_PER_MESSAGE` is now 256 and `MAX_INPUT_WORDS` (16) moves to the protocol, re-exported by the netcode.

Replay format v2: a `Replay` has `inputWords`, and an `InputRun` is the input's words followed by the count (`[bits, count]` with one word, as before). `encodeRuns(values, words)` and `decodeRuns` work on words, frame after frame. `ReplayRecorder` and `ReplayPlayer` support wide inputs; the player refuses a replay whose width differs from the game's. Version 1 files still load, as one input word. `replayMatchesBuild` now compares only the fingerprint: playback reads inputs from the file, so the recording's peer protocol does not matter.
