---
'@tickback/sim': patch
'@tickback/netcode': minor
'@tickback/protocol': patch
'@tickback/content': patch
'@tickback/matchmaking': patch
---

Public API reviewed for 1.0: every export is documented, and API reports are committed in `etc/`. `@tickback/netcode` now exports `HandshakeOptions` (the options of `joinHandshake`, unnamed until now). The smoke-world helpers in `@tickback/sim` and the `World` layout constructor are marked `@internal`: they stay for this repository's own checks and are not part of the stable API.
