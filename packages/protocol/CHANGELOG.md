# @tickback/protocol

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
