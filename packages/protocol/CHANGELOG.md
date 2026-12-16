# @tickback/protocol

## 0.10.0

### Minor Changes

- 857eb29: `inputs` messages carry an optional `ack`: the last frame up to which the sender has every input of the receiver's player, so the receiver can resend what was lost (recovery from network outages, #209). Older peers ignore it; the protocol version stays 6.

## 0.9.0

### Minor Changes

- 0be3a93: Spectator messages. `watch` asks a host to watch its match (version, content fingerprint, input width, and `next`, the first frame still missing, as the acknowledgement). `watching` answers with the match settings. `frames` carries every player's confirmed inputs from a frame on (up to 256 words) and, optionally, up to 16 host checksums (`MAX_FRAME_CHECKSUMS`). Existing messages are unchanged, so the protocol version stays 6.

## 0.8.1

No changes in this release.

## 0.8.0

### Minor Changes

- af3561c: Inputs wider than 32 bits. A game may set `inputWords` (1 to `MAX_INPUT_WORDS`, 16); `step` then gets `inputWords` uint32 words per player, player by player (word `k` of player `p` at `inputs[p * inputWords + k]`). `RollbackSession.addLocalInput`, `addRemoteInput` and `PeerLink.sendInput` take an `Input`: a number, or that many words. Prediction repeats every word, and a misprediction in any word rolls back. `confirmedInputs` and `localInputs` return words in the same layout. `PeerLink` keeps each packet within `MAX_INPUTS_PER_MESSAGE` (now exported) by sending fewer redundant frames for wide inputs. Games with one word change nothing.
- 75b2598: Player look: `PlayerInfo.look` (optional) and the client message `look`, so a game can show what each player picked (a character, a skin) to their party, in ready checks and in matches. The reference matchmaker stores it per session and updates the party when it changes.
- 6d65adf: **Breaking (wire and replay format).** Protocol v6: `hello` carries `inputWords` (absent means 1, so an older build's hello still parses and is refused for its version), and peers whose input width differs refuse with the new reason `input-mismatch` (the handshakes take `inputWords` in their options, default 1). `MAX_INPUTS_PER_MESSAGE` is now 256 and `MAX_INPUT_WORDS` (16) moves to the protocol, re-exported by the netcode.
  
  Replay format v2: a `Replay` has `inputWords`, and an `InputRun` is the input's words followed by the count (`[bits, count]` with one word, as before). `encodeRuns(values, words)` and `decodeRuns` work on words, frame after frame. `ReplayRecorder` and `ReplayPlayer` support wide inputs; the player refuses a replay whose width differs from the game's. Version 1 files still load, as one input word. `replayMatchesBuild` now compares only the fingerprint: playback reads inputs from the file, so the recording's peer protocol does not matter.
- 42d105d: Ready check: the protocol gains `ready-check`, `ready-update` and `ready-check-ended` from the server and `ready` (accept or decline) from the client. The reference matchmaker can hold a found match until every player accepts (`readyCheckMs`, `READY_CHECK_MS`); whoever declines or does not answer leaves the queue, and the others go back with their place kept.

### Patch Changes

- 194665c: Ready check in the reference matchmaker: an accept that arrives after the deadline, or one taken back by leaving the queue, no longer counts.

## 0.7.0

### Minor Changes

- 184839a: Matches with more than two players over point-to-point links: `meshTransport` combines one transport per remote player into one, and `peerHandshake` is a symmetric handshake for matches arranged elsewhere (a matchmaker). Each pair checks protocol, content and a digest of the agreed settings (`settingsDigest`), and refuses with the new `settings-mismatch` reason on any difference. Protocol v5: `hello` may carry `settings` and `ack`.

### Patch Changes

- 359b267: Public API reviewed for 1.0: every export is documented, and API reports are committed in `etc/`. `@tickback/netcode` now exports `HandshakeOptions` (the options of `joinHandshake`, unnamed until now). The smoke-world helpers in `@tickback/sim` and the `World` layout constructor are marked `@internal`: they stay for this repository's own checks and are not part of the stable API.

## 0.6.0

### Minor Changes

- 36679e6: `match` messages may carry `iceServers` (STUN and TURN, with expiring credentials) for the players' WebRTC connection.
- 3ea2de9: Match options: `MatchSettings.options` (up to 16 game-defined integers, e.g. the map) travel in the handshake's `welcome` and are stored in replays. Protocol v4.
- 6012033: Online building blocks: `dataChannelTransport` (a `Transport` over any RTCDataChannel-like object, with `ROLLBACK_CHANNEL_OPTIONS` for unordered, no-retransmit channels and close notifications), `hostHandshake` / `joinHandshake` (protocol version and content fingerprint checks, slot and match settings, resilient to packet loss, `HandshakeError` with a readable reason) and time synchronization in `PeerLink` (`localAdvantage`, `shouldWait`). Protocol v3: `hello` carries a content fingerprint; new `welcome` and `refuse` messages; `inputs` can carry the sender's frame advantage.
- a000033: Replays: a versioned replay format in `@tickback/protocol` (`Replay`, `parseReplay` with readable errors, run-length `encodeRuns`/`decodeRuns`, `replayMatchesBuild`); `ReplayRecorder` and `ReplayPlayer` in `@tickback/netcode` (record confirmed inputs and periodic checksums from any peer, play back frame by frame verifying every checksum). Sessions gain `subscribeChecksums` and `confirmedInputs`.
- 51bd5fe: Client–server messages for the matchmaker (`ClientMessage`, `ServerMessage`, `parseClientMessage`, `parseServerMessage`, `SERVER_PROTOCOL_VERSION`), validated on arrival.

## 0.1.0

### Minor Changes

- 5b7578c: Rollback core: `RollbackSession` (input delay, prediction, snapshot ring, rollback and re-simulation, stall control, per-frame checksums and desync detection), `runSyncTest`, `SimulatedNetwork` (seeded latency, jitter and loss) and `PeerLink` (redundant input packets, checksums, RTT). Protocol v2 adds `inputs`, `ping` and `pong` messages with encode/decode helpers.
