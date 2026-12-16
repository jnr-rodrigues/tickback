<div align="center">

# tickback

**Rollback netcode for browser multiplayer games, in TypeScript.**

[![CI](https://github.com/jnr-rodrigues/tickback/actions/workflows/ci.yml/badge.svg?branch=develop)](https://github.com/jnr-rodrigues/tickback/actions/workflows/ci.yml)
[![CodeQL](https://github.com/jnr-rodrigues/tickback/actions/workflows/codeql.yml/badge.svg?branch=develop)](https://github.com/jnr-rodrigues/tickback/actions/workflows/codeql.yml)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/jnr-rodrigues/tickback/badge)](https://scorecard.dev/viewer/?uri=github.com/jnr-rodrigues/tickback)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Status](https://img.shields.io/badge/status-in%20development-orange)

[Live demo](https://jnr-rodrigues.github.io/tickback/) · [Roadmap](https://github.com/users/jnr-rodrigues/projects/1) · [Design](docs/design/2026-12-13-design.md) · [Leia em português](README.pt-BR.md)

</div>

> **Status: in development.** v0.1 (deterministic simulation, rollback core, local demo) is released; v0.2 brings online play between two browsers. Follow the [roadmap](https://github.com/jnr-rodrigues/tickback/issues?q=label%3Aepic).

**Try it:** the [demo](https://jnr-rodrigues.github.io/tickback/dev/) opens with two peers side by side in one page, connected by a simulated network: move the latency, jitter and loss sliders and watch rollbacks happen while the checksums keep agreeing. Press **Play online** to get an invite link and play against someone on another machine.

> Online play connects the two browsers directly (WebRTC). Invite links use the public PeerJS broker, with STUN only, so some networks (symmetric NATs, strict corporate firewalls) cannot connect that way. Matches found through the [matchmaker](apps/matchmaker) also get TURN relay credentials when the matchmaker is configured with a TURN server, and those connect on such networks too.

## What is this?

Online games feel bad when every action waits for the network. **Rollback netcode** (the technique behind GGPO) fixes that: each player's game runs immediately on a _prediction_ of what the other player is doing. When the real input arrives and the prediction was wrong, the game rewinds a few frames, replays them with the correct input, and catches up, all within a single frame.

That only works if the simulation is **perfectly deterministic**: the same inputs must produce bit-identical state in Chrome, Firefox and Safari. tickback is a kit built around that constraint:

- a **game-agnostic rollback core** with prediction, snapshots, sync testing and desync detection;
- a **deterministic, extensible simulation core** (fixed-point math, seeded RNG kept in state, cheap state hashing) where games register their own weapons, abilities, effects and terrain;
- a **data-driven content system** that separates gameplay (simulated) from looks (rendered only);
- a **matchmaker** with Glicko-2 ratings, parties, WebRTC signaling and server-side replay verification;
- an **example game**: a top-down arena, from 1v1 to 3v3, played peer-to-peer in the browser.
- a **second example**, [Deflect](examples/deflect): a paddle duel drawn with plain Canvas 2D. It uses only the documented API, and a test enforces that.

## Using it

**Documentation: [jnr-rodrigues.github.io/tickback/docs](https://jnr-rodrigues.github.io/tickback/docs/)**. It has a getting-started guide and the full API reference.

A game only has to describe how one frame advances. Everything else (prediction, snapshots, rollback, desync detection) comes from the session.

```ts
import { PeerLink, RollbackSession, type RollbackGame } from '@tickback/netcode';

const game: RollbackGame<MyState> = {
  players: 2,
  step(state, inputs) {
    /* deterministic: integers / @tickback/sim fixed-point only */
  },
  clone: (state) => structuredClone(state),
  hash: (state) => myHash(state),
};

const session = new RollbackSession(game, initialState, { localPlayer: 0, inputDelay: 2 });
const link = new PeerLink(session, transport, [0, 1]);

// every 1/60 s
link.update(); // resends what the other side lacks, even while stalled
if (session.canAdvance()) link.sendInput(readLocalInput());
session.advance();
render(session.state);
```

`runSyncTest(game, initialState, inputsFor, frames)` forces a rollback after every frame and tells you exactly where your `step` or `clone` is not deterministic.

For bigger games, `@tickback/sim` gives you the pieces to build that `step`:

- `World`: entities and int32 components stored in one typed array, so a snapshot is one copy and a checksum is one pass (≈12 µs for a 256-entity arena);
- `Registry` and `Pipeline`: register weapons, abilities, terrain and systems from your game, and let games built on yours insert their own systems around them;
- fixed-point math and trigonometry, an RNG that lives in the state (`rngInt`, `rngSpread`, `rngPick`...), and swept collision that fast bullets cannot tunnel through.

Content is data: see the guides to [add a map](docs/guides/adding-a-map.md) or [add a weapon](docs/guides/adding-a-weapon.md) or [add a character or ability](docs/guides/adding-a-character.md).

## Packages

| Package                                         | What it does                                                                        |
| ----------------------------------------------- | ----------------------------------------------------------------------------------- |
| [`@tickback/netcode`](packages/netcode)         | Rollback sessions, input buffers, prediction, sync test, pluggable transports       |
| [`@tickback/sim`](packages/sim)                 | Deterministic simulation core: fixed-point math, RNG, hashing, extension registries |
| [`@tickback/content`](packages/content)         | Schemas and validation for weapons, maps (visual + gameplay layers), characters     |
| [`@tickback/protocol`](packages/protocol)       | Typed, versioned peer and server messages; replay format                            |
| [`@tickback/matchmaking`](packages/matchmaking) | Glicko-2 ratings and a queue with widening search and parties (no I/O)              |
| [`apps/matchmaker`](apps/matchmaker)            | Queues, ratings, signaling, replay verification (Node)                              |
| [`examples/arena`](examples/arena)              | The example game (PixiJS)                                                           |

## How it fits together

```mermaid
flowchart LR
  subgraph Browser A
    A1[arena example] --> A2[netcode] --> A3[sim]
  end
  subgraph Browser B
    B1[arena example] --> B2[netcode] --> B3[sim]
  end
  A2 <-- "inputs + checksums (WebRTC, P2P)" --> B2
  A2 -. "queue / signaling / replay" .-> M[(matchmaker)]
  B2 -. .-> M
```

## Quick start

```sh
corepack enable  # or: npm i -g pnpm
pnpm install
pnpm build
pnpm --filter @tickback/example-arena dev
```

To try matchmaking locally, start the matchmaker and open the demo with `?mm=` pointing at it, in two browser windows:

```sh
MATCHMAKER_SECRET=local-dev-secret-123 PORT=8787 node apps/matchmaker/dist/main.js
# then open http://localhost:5173/?mm=localhost:8787 twice and press "Find match"
```

| Command                            | What it runs                                                            |
| ---------------------------------- | ----------------------------------------------------------------------- |
| `pnpm lint`                        | Biome (lint + format check)                                             |
| `pnpm typecheck`                   | TypeScript project references                                           |
| `pnpm test` / `pnpm test:coverage` | Unit and property-based tests (Vitest + fast-check)                     |
| `pnpm test:e2e`                    | Cross-browser determinism check (Playwright: Chromium, Firefox, WebKit) |
| `pnpm bench`                       | Benchmarks                                                              |
| `pnpm size`                        | Bundle size budgets                                                     |
| `pnpm content:validate`            | Validates every content file against its schema                         |

## Environments

Work flows `feature branch → develop → homolog → master`, always through pull requests.

| Branch    | Example game                                                    | Matchmaker image                                   |
| --------- | --------------------------------------------------------------- | -------------------------------------------------- |
| `develop` | [/tickback/dev/](https://jnr-rodrigues.github.io/tickback/dev/) | `ghcr.io/jnr-rodrigues/tickback-matchmaker:dev`    |
| `homolog` | [/tickback/hml/](https://jnr-rodrigues.github.io/tickback/hml/) | `ghcr.io/jnr-rodrigues/tickback-matchmaker:hml`    |
| `master`  | [/tickback/](https://jnr-rodrigues.github.io/tickback/)         | `ghcr.io/jnr-rodrigues/tickback-matchmaker:latest` |

## Contributing

Contributions are welcome, from new maps and weapons to netcode internals. Start with [CONTRIBUTING.md](CONTRIBUTING.md) and look for [`good first issue`](https://github.com/jnr-rodrigues/tickback/labels/good%20first%20issue).

## License

[MIT](LICENSE)
