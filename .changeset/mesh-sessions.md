---
'@tickback/netcode': minor
'@tickback/protocol': minor
---

Matches with more than two players over point-to-point links: `meshTransport` combines one transport per remote player into one, and `peerHandshake` is a symmetric handshake for matches arranged elsewhere (a matchmaker). Each pair checks protocol, content and a digest of the agreed settings (`settingsDigest`), and refuses with the new `settings-mismatch` reason on any difference. Protocol v5: `hello` may carry `settings` and `ack`.
