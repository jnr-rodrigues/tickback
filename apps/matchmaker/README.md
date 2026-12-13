# tickback matchmaker

Queues, ratings, parties and WebRTC signaling for tickback games, in one small Node server. The matching logic itself is [`@tickback/matchmaking`](../../packages/matchmaking); this app puts it on the network.

## Run

```sh
pnpm build
MATCHMAKER_SECRET=change-me-please-0123 node apps/matchmaker/dist/main.js
```

or with Docker: `docker run -p 8080:8080 -e MATCHMAKER_SECRET=... ghcr.io/jnr-rodrigues/tickback-matchmaker`. To run it for real, with HTTPS and a TURN relay, follow [self-hosting](../../docs/guides/self-hosting.md).

| Variable            | Default | Meaning                                                                                      |
| ------------------- | ------- | -------------------------------------------------------------------------------------------- |
| `PORT`              | `8080`  | HTTP port. WebSocket clients connect to `/ws`.                                               |
| `MATCHMAKER_SECRET` | random  | Signs guest tokens (16+ characters). Without it, players get new identities after a restart. |
| `DATA_FILE`         | none    | JSON file that keeps ratings between restarts.                                               |
| `ALLOWED_ORIGINS`   | any     | Comma-separated `Origin` values allowed to connect.                                          |

## Operating it

| Route            | What it is                                                                                                                                                                           |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /health`    | Liveness: version, protocol versions and live counts.                                                                                                                                |
| `GET /ready`     | Readiness: `503` while shutting down, so a load balancer stops sending players.                                                                                                      |
| `GET /metrics`   | Prometheus metrics: players online, queue sizes, queue wait and rating gap histograms, matches started and ended by reason, tick and verification time, messages and errors by type. |
| `GET /stats`     | The same live numbers as JSON, plus the last 50 match outcomes.                                                                                                                      |
| `GET /dashboard` | A live page with players online, queues and recent matches. It makes no outside requests.                                                                                            |

Logs are JSON lines, one event per line (`listening`, `match-started`, `match-ended` with its reason, `config` warnings…). They never contain tokens, IP addresses or message bodies.

## Protocol

JSON messages over WebSocket, typed and validated in [`@tickback/protocol`](../../packages/protocol/src/server.ts):

1. `hello` with the game id and build fingerprint (only identical builds are matched) and, if the player has one, the token from an earlier `welcome`.
2. `queue` / `unqueue` for a mode (`1v1`, `2v2` or `3v3`). Parties: `party-create`, `party-join` with a code, `party-leave`. Only the leader queues; parties only meet teams of the same shape.
3. `match` tells every player the match id, seed, players, their own index and the STUN/TURN servers to use. Player 0 starts the WebRTC connection; `signal` messages are relayed between the players of a match only. In the arena, `?relay=1` forces the TURN relay, to check that path works.
4. `result` sends the player's replay when the match is over (or when the opponent left). `match-ended` closes the match with the new rating, or explains why ratings did not change.

## Verified results

Ratings only move on results the server checked itself:

1. **Cross-check**: the replays of the different players must agree on the build, the settings and every player's inputs over the frames they share. A player can only make up their own inputs, never the opponent's, so a tampered replay disagrees with the other one.
2. **Re-simulation**: the game's verifier replays the shared frames from the seed the server chose and reports the winner. The arena's verifier is [`examples/arena/src/verify.ts`](../../examples/arena/src/verify.ts), bundled for Node with `vite build -c vite.verify.config.ts`. It also checks the ranked rules: the map comes from the seed, and the first to 5 kills wins.
3. **Outcome**:
   - `verified` when there is a winner;
   - `forfeit` when a player left before sending a result and the one who stayed sent a valid replay;
   - `void` (ratings untouched) when the replays disagree, do not re-simulate, or nobody finished.

The server waits 30 s after the first result for the others.

Two limits come with peer-to-peer play:

- a forfeit claim rests on a single replay, so it proves that the match happened, not how it was going;
- both players together could agree on a fake match.

Limits: 256 KiB per message, 20 messages per second per connection (burst 40), and connections that keep sending bad messages are closed. Signing in again with the same token replaces the older connection.

## Load test

`pnpm load:matchmaker` drives thousands of simulated players through the queue, matches and results, plus thousands of real WebSocket clients. The latest numbers are in [docs/benchmarks/matchmaker.md](../../docs/benchmarks/matchmaker.md).
