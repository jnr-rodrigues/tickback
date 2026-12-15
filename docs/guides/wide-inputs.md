# Inputs wider than 32 bits

By default a player's input is one uint32 per frame. A game whose actions do not fit sets `inputWords` and gets up to 16 words (512 bits) per player and frame, online and in replays.

## When one word is not enough

The arena packs every action into one word ([`examples/arena/src/game/input.ts`](https://github.com/jnr-rodrigues/tickback/blob/develop/examples/arena/src/game/input.ts)):

| Bits   | What                                  |
| ------ | ------------------------------------- |
| 0–5    | up, down, left, right, fire, reload   |
| 6–9    | weapon slot to switch to (+1, 0=none) |
| 10–11  | ability buttons (Q, E)                |
| 12–15  | character to pick (+1, 0=none)        |
| 16–31  | aim, a 16-bit binary angle            |

That word is full. A third ability, an emote wheel or a finer aim would each need bits it no longer has. Squeezing (fewer aim steps, sharing bits between modes) works for a while; a second word is simpler.

Keep inputs small all the same: every word is sent again with each redundant frame, so it costs bandwidth on every packet.

## What changes for a game with one word

Nothing in your code. `step`, `addLocalInput`, `sendInput` and replays work as before.

Two things change around it:

- **Protocol v6.** Peers on an older build refuse to connect (`protocol-mismatch`), as with any protocol change: everyone reloads.
- **Replay format v2.** New replays have `inputWords: 1`. Version 1 files still load, as one word. If you build `Replay` objects yourself (tests, tools), add `inputWords: 1`. An `InputRun` is now the input's words followed by the count: with one word that is the same `[bits, count]`.

## Using more words

1. **Declare the width** on the game:

   ```ts
   const game: RollbackGame<State> = {
     players: 2,
     inputWords: 2,
     step(state, inputs) {
       for (let p = 0; p < 2; p++) {
         const actions = inputs[p * 2] as number; // word 0 of player p
         const aim = inputs[p * 2 + 1] as number; // word 1 of player p
         // ...
       }
     },
     clone,
     hash,
   };
   ```

   `step` still gets one flat array: word `k` of player `p` is `inputs[p * inputWords + k]`. Nothing is allocated per player.

2. **Send that many words**: `link.sendInput([actions, aim])` (or `session.addLocalInput([...])`). A different count throws, so a bug shows up at once instead of as a desync.

3. **Tell the handshake**: pass `inputWords: 2` to `hostHandshake`, `joinHandshake` or `peerHandshake`. A peer with another width refuses with `input-mismatch` and a readable message, instead of failing later.

4. **Replays need no change.** `ReplayRecorder` stores the width and `ReplayPlayer` refuses a replay whose width differs from the game's.

`runSyncTest` takes the same flat layout from `inputsFor`: every player's words for that frame, player by player.

## How the netcode handles it

- **Prediction** repeats every word of the player's latest confirmed input. A misprediction in **any** word rolls back, so a change in word 1 alone is never missed.
- **Packets** carry the words flattened in the `inputs` message. A message holds at most 256 words, so wide inputs get fewer redundant frames: 16 words leave room for 16 frames, which still covers the default redundancy of 8.
- **The width is fixed for the match.** It is part of the handshake, like the content fingerprint.

## Checklist

- [ ] `inputWords` set on the game, and `step` reads `inputs[p * inputWords + k]`
- [ ] `sendInput` gets an array of exactly `inputWords` words
- [ ] `inputWords` passed to the handshake
- [ ] `runSyncTest` fed the flat layout, and passing
- [ ] hand-built `Replay` objects carry `inputWords`
