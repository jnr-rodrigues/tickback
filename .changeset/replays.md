---
'@tickback/netcode': minor
'@tickback/protocol': minor
---

Replays: a versioned replay format in `@tickback/protocol` (`Replay`, `parseReplay` with readable errors, run-length `encodeRuns`/`decodeRuns`, `replayMatchesBuild`); `ReplayRecorder` and `ReplayPlayer` in `@tickback/netcode` (record confirmed inputs and periodic checksums from any peer, play back frame by frame verifying every checksum). Sessions gain `subscribeChecksums` and `confirmedInputs`.
