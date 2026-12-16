# @tickback/netcode

## 0.10.0

### Minor Changes

- 857eb29: Matches recover from network outages. Before, an outage longer than the rollback window (about 200 ms with `maxRollback` 12) stalled a match for good, even once the network was back. Both sides stopped at the rollback limit and stopped sending, and the inputs lost on the way were never sent again (#209).
  
  - `inputs` messages carry an optional `ack`: the last frame up to which the sender has all of the receiver's inputs. Older peers ignore it, so the protocol version stays 6.
  - `PeerLink.sendInput` sends each peer everything after its `ack`, within one message. Peers that never send an `ack` still get the redundancy window, as before.
  - New `PeerLink.update()`. **Call it every tick, stalled or not**: while a peer hears nothing, it resends what that peer has not acknowledged every `resendMs` (100 ms by default), and keeps pings going.
  - New `RollbackSession.confirmedFrameOf(player)`.
  
  Outages of 300 ms, 1 s and 3 s now resume, with 2 and 3 players and wide inputs.

### Patch Changes

- Updated dependencies [857eb29]
  - @tickback/protocol@0.10.0
  - @tickback/sim@0.10.0

## 0.9.0

### Minor Changes

- 0be3a93: Spectators. `SpectatorFeed` streams a match from the host's session to spectators: every player's confirmed inputs from frame 0 and the host's checksums, over the same lossy transport (acknowledgements, resend after `resendMs`, 200 ms by default). `watchMatch(setup, transport, host, options)` asks to watch; once the host sends the settings, `setup` builds the game and its starting state from them (the map may depend on them), and it resolves with a `SpectatorSession`, which simulates frames as they arrive (never predicting, so never rolling back), verifies the checksums and reports how far `behind` it is. The host refuses spectators of another version, content or input width, and past `maxSpectators` (4). New peer messages `watch`, `watching` and `frames`; existing messages are unchanged, so the protocol version stays 6.

### Patch Changes

- Updated dependencies [0be3a93]
  - @tickback/protocol@0.9.0
  - @tickback/sim@0.9.0

## 0.8.1

### Patch Changes

- d8b470f: `RollbackSession` takes a direct path for games with one input word, recovering the throughput lost when wide inputs arrived (0.8.0): 8 frames + rollback of 8 back to ~500k ops/s, 2 + 2 faster than before.
- @tickback/protocol@0.8.1
  - @tickback/sim@0.8.1

## 0.8.0

### Minor Changes

- af3561c: Inputs wider than 32 bits. A game may set `inputWords` (1 to `MAX_INPUT_WORDS`, 16); `step` then gets `inputWords` uint32 words per player, player by player (word `k` of player `p` at `inputs[p * inputWords + k]`). `RollbackSession.addLocalInput`, `addRemoteInput` and `PeerLink.sendInput` take an `Input`: a number, or that many words. Prediction repeats every word, and a misprediction in any word rolls back. `confirmedInputs` and `localInputs` return words in the same layout. `PeerLink` keeps each packet within `MAX_INPUTS_PER_MESSAGE` (now exported) by sending fewer redundant frames for wide inputs. Games with one word change nothing.
- 6d65adf: **Breaking (wire and replay format).** Protocol v6: `hello` carries `inputWords` (absent means 1, so an older build's hello still parses and is refused for its version), and peers whose input width differs refuse with the new reason `input-mismatch` (the handshakes take `inputWords` in their options, default 1). `MAX_INPUTS_PER_MESSAGE` is now 256 and `MAX_INPUT_WORDS` (16) moves to the protocol, re-exported by the netcode.
  
  Replay format v2: a `Replay` has `inputWords`, and an `InputRun` is the input's words followed by the count (`[bits, count]` with one word, as before). `encodeRuns(values, words)` and `decodeRuns` work on words, frame after frame. `ReplayRecorder` and `ReplayPlayer` support wide inputs; the player refuses a replay whose width differs from the game's. Version 1 files still load, as one input word. `replayMatchesBuild` now compares only the fingerprint: playback reads inputs from the file, so the recording's peer protocol does not matter.

### Patch Changes

- Updated dependencies [af3561c]
- Updated dependencies [75b2598]
- Updated dependencies [6d65adf]
- Updated dependencies [194665c]
- Updated dependencies [42d105d]
- Updated dependencies [2a7c99e]
  - @tickback/protocol@0.8.0
  - @tickback/sim@0.8.0

## 0.7.0

### Minor Changes

- 359b267: Public API reviewed for 1.0: every export is documented, and API reports are committed in `etc/`. `@tickback/netcode` now exports `HandshakeOptions` (the options of `joinHandshake`, unnamed until now). The smoke-world helpers in `@tickback/sim` and the `World` layout constructor are marked `@internal`: they stay for this repository's own checks and are not part of the stable API.
- 184839a: Matches with more than two players over point-to-point links: `meshTransport` combines one transport per remote player into one, and `peerHandshake` is a symmetric handshake for matches arranged elsewhere (a matchmaker). Each pair checks protocol, content and a digest of the agreed settings (`settingsDigest`), and refuses with the new `settings-mismatch` reason on any difference. Protocol v5: `hello` may carry `settings` and `ack`.

### Patch Changes

- 30fcf3e: `@tickback/sim` is now a runtime dependency of `@tickback/netcode`: the handshake hashes the agreed settings with it. It was declared as a dev dependency only, so a strict package manager failed to resolve it in projects that install `@tickback/netcode` alone.
- Updated dependencies [359b267]
- Updated dependencies [184839a]
- Updated dependencies [e8b1bfe]
- Updated dependencies [b31cff6]
  - @tickback/sim@0.7.0
  - @tickback/protocol@0.7.0

## 0.6.0

### Minor Changes

- 3ea2de9: Match options: `MatchSettings.options` (up to 16 game-defined integers, e.g. the map) travel in the handshake's `welcome` and are stored in replays. Protocol v4.
- 6012033: Online building blocks: `dataChannelTransport` (a `Transport` over any RTCDataChannel-like object, with `ROLLBACK_CHANNEL_OPTIONS` for unordered, no-retransmit channels and close notifications), `hostHandshake` / `joinHandshake` (protocol version and content fingerprint checks, slot and match settings, resilient to packet loss, `HandshakeError` with a readable reason) and time synchronization in `PeerLink` (`localAdvantage`, `shouldWait`). Protocol v3: `hello` carries a content fingerprint; new `welcome` and `refuse` messages; `inputs` can carry the sender's frame advantage.
- a000033: Replays: a versioned replay format in `@tickback/protocol` (`Replay`, `parseReplay` with readable errors, run-length `encodeRuns`/`decodeRuns`, `replayMatchesBuild`); `ReplayRecorder` and `ReplayPlayer` in `@tickback/netcode` (record confirmed inputs and periodic checksums from any peer, play back frame by frame verifying every checksum). Sessions gain `subscribeChecksums` and `confirmedInputs`.

### Patch Changes

- Updated dependencies [36679e6]
- Updated dependencies [3ea2de9]
- Updated dependencies [6012033]
- Updated dependencies [a000033]
- Updated dependencies [51bd5fe]
  - @tickback/protocol@0.6.0

## 0.1.0

### Minor Changes

- 5b7578c: Rollback core: `RollbackSession` (input delay, prediction, snapshot ring, rollback and re-simulation, stall control, per-frame checksums and desync detection), `runSyncTest`, `SimulatedNetwork` (seeded latency, jitter and loss) and `PeerLink` (redundant input packets, checksums, RTT). Protocol v2 adds `inputs`, `ping` and `pong` messages with encode/decode helpers.

### Patch Changes

- Updated dependencies [5b7578c]
  - @tickback/protocol@0.1.0
