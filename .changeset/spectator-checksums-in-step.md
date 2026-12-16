---
"@tickback/netcode": patch
---

A spectator now verifies every host checksum when inputs are confirmed before the host simulates those frames: on a fast link, both players' inputs (sent `inputDelay` ahead) are confirmed early. The feed sent a frame as soon as it was confirmed, before the host had hashed the state it leads to, so that checksum never went out. It now sends a frame once the host has that hash, which is at most a frame or two later.
