---
"@tickback/netcode": minor
"@tickback/protocol": minor
---

Matches recover from network outages. Before, an outage longer than the rollback window (about 200 ms with `maxRollback` 12) stalled a match for good, even once the network was back. Both sides stopped at the rollback limit and stopped sending, and the inputs lost on the way were never sent again (#209).

- `inputs` messages carry an optional `ack`: the last frame up to which the sender has all of the receiver's inputs. Older peers ignore it, so the protocol version stays 6.
- `PeerLink.sendInput` sends each peer everything after its `ack`, within one message. Peers that never send an `ack` still get the redundancy window, as before.
- New `PeerLink.update()`. **Call it every tick, stalled or not**: while a peer hears nothing, it resends what that peer has not acknowledged every `resendMs` (100 ms by default), and keeps pings going.
- New `RollbackSession.confirmedFrameOf(player)`.

Outages of 300 ms, 1 s and 3 s now resume, with 2 and 3 players and wide inputs.
