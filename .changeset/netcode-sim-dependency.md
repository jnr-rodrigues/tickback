---
'@tickback/netcode': patch
---

`@tickback/sim` is now a runtime dependency of `@tickback/netcode`: the handshake hashes the agreed settings with it. It was declared as a dev dependency only, so a strict package manager failed to resolve it in projects that install `@tickback/netcode` alone.
