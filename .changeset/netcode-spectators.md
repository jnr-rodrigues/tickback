---
'@tickback/netcode': minor
'@tickback/protocol': minor
---

Spectators. `SpectatorFeed` streams a match from the host's session to spectators: every player's confirmed inputs from frame 0 and the host's checksums, over the same lossy transport (acknowledgements, resend after `resendMs`, 200 ms by default). `watchMatch(setup, transport, host, options)` asks to watch; once the host sends the settings, `setup` builds the game and its starting state from them (the map may depend on them), and it resolves with a `SpectatorSession`, which simulates frames as they arrive (never predicting, so never rolling back), verifies the checksums and reports how far `behind` it is. The host refuses spectators of another version, content or input width, and past `maxSpectators` (4). New peer messages `watch`, `watching` and `frames`; existing messages are unchanged, so the protocol version stays 6.
