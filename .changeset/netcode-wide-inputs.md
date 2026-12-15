---
'@tickback/netcode': minor
'@tickback/protocol': minor
---

Inputs wider than 32 bits. A game may set `inputWords` (1 to `MAX_INPUT_WORDS`, 16); `step` then gets `inputWords` uint32 words per player, player by player (word `k` of player `p` at `inputs[p * inputWords + k]`). `RollbackSession.addLocalInput`, `addRemoteInput` and `PeerLink.sendInput` take an `Input`: a number, or that many words. Prediction repeats every word, and a misprediction in any word rolls back. `confirmedInputs` and `localInputs` return words in the same layout. `PeerLink` keeps each packet within `MAX_INPUTS_PER_MESSAGE` (now exported) by sending fewer redundant frames for wide inputs. Games with one word change nothing. Replays still hold one word per frame.
