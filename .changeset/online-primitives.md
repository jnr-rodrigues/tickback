---
'@tickback/netcode': minor
'@tickback/protocol': minor
---

Online building blocks: `dataChannelTransport` (a `Transport` over any RTCDataChannel-like object, with `ROLLBACK_CHANNEL_OPTIONS` for unordered, no-retransmit channels and close notifications), `hostHandshake` / `joinHandshake` (protocol version and content fingerprint checks, slot and match settings, resilient to packet loss, `HandshakeError` with a readable reason) and time synchronization in `PeerLink` (`localAdvantage`, `shouldWait`). Protocol v3: `hello` carries a content fingerprint; new `welcome` and `refuse` messages; `inputs` can carry the sender's frame advantage.
