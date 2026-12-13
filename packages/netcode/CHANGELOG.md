# @tickback/netcode

## 0.1.0

### Minor Changes

- 5b7578c: Rollback core: `RollbackSession` (input delay, prediction, snapshot ring, rollback and re-simulation, stall control, per-frame checksums and desync detection), `runSyncTest`, `SimulatedNetwork` (seeded latency, jitter and loss) and `PeerLink` (redundant input packets, checksums, RTT). Protocol v2 adds `inputs`, `ping` and `pong` messages with encode/decode helpers.

### Patch Changes

- Updated dependencies [5b7578c]
  - @tickback/protocol@0.1.0
