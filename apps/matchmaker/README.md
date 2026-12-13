# tickback matchmaker

Queues, ratings, parties and WebRTC signaling for tickback games, in one small Node server. The matching logic itself is [`@tickback/matchmaking`](../../packages/matchmaking); this app puts it on the network.

## Run

```sh
pnpm build
MATCHMAKER_SECRET=change-me-please-0123 node apps/matchmaker/dist/main.js
```

or with Docker: `docker run -p 8080:8080 -e MATCHMAKER_SECRET=... ghcr.io/jnr-rodrigues/tickback-matchmaker`.

| Variable            | Default | Meaning                                                                                      |
| ------------------- | ------- | -------------------------------------------------------------------------------------------- |
| `PORT`              | `8080`  | HTTP port. WebSocket clients connect to `/ws`.                                               |
| `MATCHMAKER_SECRET` | random  | Signs guest tokens (16+ characters). Without it, players get new identities after a restart. |
| `DATA_FILE`         | none    | JSON file that keeps ratings between restarts.                                               |
| `ALLOWED_ORIGINS`   | any     | Comma-separated `Origin` values allowed to connect.                                          |

`GET /health` reports the version, protocol versions and live counts (online, queued, parties, matches).

## Protocol

JSON messages over WebSocket, typed and validated in [`@tickback/protocol`](../../packages/protocol/src/server.ts):

1. `hello` with the game id and build fingerprint (only identical builds are matched) and, if the player has one, the token from an earlier `welcome`.
2. `queue` / `unqueue` for a mode (`1v1`). Parties: `party-create`, `party-join` with a code, `party-leave`. Only the leader queues; parties only meet teams of the same shape.
3. `match` tells every player the match id, seed, players and their own index. Player 0 starts the WebRTC connection; `signal` messages are relayed between the players of a match only.
4. `match-ended` closes it (`left`, `timeout`...).

Limits: 256 KiB per message, 20 messages per second per connection (burst 40), and connections that keep sending bad messages are closed. Signing in again with the same token replaces the older connection.
