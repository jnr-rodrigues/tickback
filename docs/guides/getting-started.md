# Getting started

tickback gives a browser game rollback netcode: every player runs the same deterministic simulation, inputs travel peer to peer, and late inputs are fixed by rolling back and resimulating. This page builds the smallest possible game on top of it.

## Install

```sh
npm install @tickback/sim @tickback/netcode
```

| Package                                     | What it gives you                                                                                           |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| [`@tickback/sim`](/api/sim)                 | Deterministic building blocks: fixed-point math, angles, a seeded RNG, hashing, collision, registries.      |
| [`@tickback/netcode`](/api/netcode)         | The rollback session, the peer link, transports (WebRTC, simulated), handshakes, replays and the sync test. |
| [`@tickback/protocol`](/api/protocol)       | Wire messages and the replay format (used by the two above).                                                |
| [`@tickback/content`](/api/content)         | Schemas and validation for data-driven content. Optional.                                                   |
| [`@tickback/matchmaking`](/api/matchmaking) | Glicko-2 and a matchmaking queue, for your own server. Optional.                                            |

## 1. Make the game deterministic

A game is three functions over a state you own: **step** it with one input per player, **clone** it, and **hash** it. An input is one uint32 per player; a game that needs more sets `inputWords` (see [Inputs wider than 32 bits](./wide-inputs.md)).

The rule: given the same state and inputs, `step` must produce the same state on every machine. That means:

- integers and `Fixed` (Q16.16) values only, never floats;
- no `Math.random`, `Date.now` or iteration over unordered collections inside `step`;
- randomness comes from an RNG kept **in the state**.

```ts
import type { RollbackGame } from '@tickback/netcode';
import { fnv1aWords, fx, fxMul, type Fixed } from '@tickback/sim';

interface State {
  frame: number;
  x: Fixed[]; // one position per player
}

const SPEED = fx(3);

export const game: RollbackGame<State> = {
  players: 2,
  step(s, inputs) {
    inputs.forEach((bits, p) => {
      const dir = (bits & 1 ? 1 : 0) - (bits & 2 ? 1 : 0); // right, left
      s.x[p] = ((s.x[p] ?? 0) + fxMul(SPEED, fx(dir))) | 0;
    });
    s.frame++;
  },
  clone: (s) => ({ frame: s.frame, x: [...s.x] }),
  hash: (s) => fnv1aWords(Int32Array.from([s.frame, ...s.x])),
};
```

Inputs are plain integers: pack buttons and aim into the bits however you like.

## 2. Prove it with the sync test

`runSyncTest` steps the game while forcing rollbacks every frame, and compares the result with a straight run. If anything in `step` depends on more than state and inputs, it fails and tells you which frame.

```ts
import { runSyncTest } from '@tickback/netcode';

const result = runSyncTest(game, { frame: 0, x: [0, 0] }, (f) => [f % 3, (f >> 2) % 3], 600, 8);
console.log(result.ok); // true
```

Run it in your tests. CI for tickback itself runs it on every map and team size of the example game.

## 3. Play it with rollback

A `RollbackSession` runs the game for one player; a `PeerLink` sends and receives inputs over a `Transport`. To try it without any network, use `SimulatedNetwork`, which adds latency, jitter and loss:

```ts
import { PeerLink, RollbackSession, SimulatedNetwork } from '@tickback/netcode';

const net = new SimulatedNetwork({ latencyMs: 80, jitterMs: 10, lossRate: 0.02 });
const peers = [0, 1].map((player) => {
  const session = new RollbackSession(
    game,
    { frame: 0, x: [0, 0] },
    { localPlayer: player, inputDelay: 2 },
  );
  const link = new PeerLink(session, net.createTransport(player), [0, 1]);
  return { session, link };
});

function tick(readInput: (player: number) => number) {
  for (const { session, link } of peers) {
    link.update(); // every tick, even stalled: recovers from network outages
    if (link.shouldWait()) continue; // keeps both clocks close
    if (session.canAdvance()) link.sendInput(readInput(session.localPlayer));
    session.advance();
  }
  net.pump();
}
// Call tick() 60 times a second and draw `session.state` for each player.
```

Each tick, in order:

- `link.update()` runs on every tick, even when the session cannot advance. When the network drops for a moment, both sides stall at the rollback limit and stop sending inputs. `update()` resends what the other side has not acknowledged, so the match resumes once the network is back.
- `link.shouldWait()` keeps the two clocks close.
- `sendInput` schedules this tick's input and sends it.

In a browser, replace the simulated network with WebRTC:

- `dataChannelTransport(channel, localPlayer, remotePlayer)` turns an `RTCDataChannel` into a transport;
- open the channel with `ROLLBACK_CHANNEL_OPTIONS`, which make it unordered with no retransmits;
- `hostHandshake` / `joinHandshake` (invite links) or `peerHandshake` (a matchmaker) check that both sides run the same build and settings before the first frame;
- for more than two players, give each pair its own channel and combine them with `meshTransport`.

## 4. Draw

Rendering is yours: any engine works. Draw `session.state` every animation frame, with floats if you like. The renderer is the one place where floats, `Math.random` and wall-clock time are fine, because nothing there feeds back into the simulation.

## Going further

- **Replays**: `ReplayRecorder` records the confirmed inputs of a session, and `ReplayPlayer` plays them back while checking every checksum.
- **Spectators**: `SpectatorFeed` streams a match from the host, and `watchMatch` follows it live from anywhere ([Spectators](./spectators.md)).
- **Desyncs**: `session.desync` reports the first frame where peers disagreed. The example arena turns it into a downloadable report.
- **Deflect** ([play it](https://jnr-rodrigues.github.io/tickback/deflect/), [source](https://github.com/jnr-rodrigues/tickback/tree/develop/examples/deflect)) is a complete small game built only on what this guide shows. Read it next.
- **The example arena** ([play it](https://jnr-rodrigues.github.io/tickback/), [source](https://github.com/jnr-rodrigues/tickback/tree/develop/examples/arena)) uses every package: content files, abilities, teams, the matchmaker and verified results.
