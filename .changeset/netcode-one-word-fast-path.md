---
'@tickback/netcode': patch
---

`RollbackSession` takes a direct path for games with one input word, recovering the throughput lost when wide inputs arrived (0.8.0): 8 frames + rollback of 8 back to ~500k ops/s, 2 + 2 faster than before.
