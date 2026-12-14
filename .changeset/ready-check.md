---
'@tickback/protocol': minor
---

Ready check: the protocol gains `ready-check`, `ready-update` and `ready-check-ended` from the server and `ready` (accept or decline) from the client. The reference matchmaker can hold a found match until every player accepts (`readyCheckMs`, `READY_CHECK_MS`); whoever declines or does not answer leaves the queue, and the others go back with their place kept.
