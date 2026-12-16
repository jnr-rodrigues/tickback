# Spectators

A spectator follows a live match without playing. It never predicts: it simulates a frame only once every player's **confirmed** input for that frame is known, so it never rolls back. It also checks the host's checksums on the way, so a spectator that drifts says so.

## How it works

- The **host** keeps a `SpectatorFeed`. It records every player's confirmed inputs from frame 0, plus the host's checksum every 60 frames.
- A **spectator** asks to watch with `watchMatch`. The host answers with the match settings, then streams the inputs in `frames` messages of up to 256 words.
- The stream uses the same lossy `Transport` as the match. The spectator acknowledges what it has. When nothing new is acknowledged for `resendMs` (200 ms), the host sends again from the last acknowledgement.
- A spectator who joins late gets everything from frame 0 and replays it fast. Over 60 ms of latency with 15% loss, it catches up a few seconds of match in about a second. After that it plays about 0.2 s behind the players.

Spectators cost the players nothing in the simulation: the host only reads inputs it already confirmed. On the network, each spectator receives the inputs once, plus resends.

## On the host

```ts
import { SpectatorFeed } from '@tickback/netcode';

const feed = new SpectatorFeed(session, { fingerprint, settings });

// For each spectator that connects, on its own transport (or as another peer on a shared one):
const stop = feed.addSpectator(spectatorTransport, spectatorPeer);

// Every tick, after session.advance():
feed.update();
```

The host refuses spectators of another version, another content fingerprint or another input width, and spectators past `maxSpectators` (4 by default), with the same reasons as the handshake. A spectator that stays silent for `timeoutMs` (5 s) is dropped.

## On the spectator

```ts
import { watchMatch } from '@tickback/netcode';

const watching = await watchMatch(
  // The settings come from the host: build the game for them (the map may depend on them).
  (settings) => ({ game: makeGame(settings), initial: makeState(settings) }),
  transport,
  hostPeer,
  { fingerprint, inputWords },
);

// Every tick:
watching.update(); // acknowledges what arrived
const steps = watching.behind > 20 ? 8 : 1; // catch up fast, then play live
for (let i = 0; i < steps && watching.step(); i++) {}
draw(watching.state);
```

- `behind`: frames that have arrived but are not simulated yet.
- `verified`: how many host checksums matched so far. `mismatch` holds the first that did not.
- `silentMs`: time since the host last sent anything. In the arena, 8 s means the match is over or the host left.

`watchMatch` rejects with a `HandshakeError` (`protocol-mismatch`, `content-mismatch`, `input-mismatch`, `match-full` or `timeout`), whose message is ready to show.

## In the arena

The host's page shows a **watch link** (`?watch=<id>`) next to the invite link, and it stays visible during the match. Spectators connect through the same PeerJS broker, marked as spectators, so they never take the guest's place. See [`modes/watch.ts`](https://github.com/jnr-rodrigues/tickback/blob/develop/examples/arena/src/modes/watch.ts).

## Limits

- Spectators watch the **host**'s confirmed frames. In a match arranged by the matchmaker (a mesh), any player can run a feed.
- The host keeps every confirmed input of the match in memory: with 2 players and one word, 7,200 numbers a minute (under 60 kB).
- Like players in P2P, spectators see the whole state, fog of war included.
