# Matchmaker load test

Reproduce with one command, after `pnpm install && pnpm build`:

```sh
pnpm load:matchmaker 10000 4000   # players in-process, WebSocket clients
```

The script is [`apps/matchmaker/load/load.ts`](https://github.com/jnr-rodrigues/tickback/blob/develop/apps/matchmaker/load/load.ts). Results from 13 December 2026, on a 16-thread desktop CPU under WSL2, with 15 GB of RAM:

```text
Node v24.22.3 on linux/x64
```

## In-process: 10000 players, 30 virtual minutes, tick every 250 ms

| Metric                                                      | Value                   |
| ----------------------------------------------------------- | ----------------------- |
| Simulated in                                                | 14.5 s of wall time     |
| Matches formed / verified                                   | 21430 / 16432           |
| Queue wait p50 / p90 / p99 / max                            | 0.0 / 0.3 / 1.3 / 7.5 s |
| Rating gap p50 / p90 / p99                                  | 13 / 74 / 108           |
| Tick cost p50 / p99 / max                                   | 0.05 / 0.23 / 4.76 ms   |
| Rating error vs hidden skill (all start at 1500), p50 / p90 | 153 / 384               |
| Matches per player                                          | 4.3                     |
| Heap held (players, ratings, queue; after GC)               | 25 MB                   |
| Still queued at the end                                     | 4                       |

## Over WebSocket: 4000 clients connecting and queueing at once

| Metric                                                     | Value                       |
| ---------------------------------------------------------- | --------------------------- |
| Everyone matched after                                     | 2.42 s                      |
| Connect p50 / p99                                          | 1526 / 2269 ms              |
| Connect → match p50 / p99                                  | 1582 / 2336 ms              |
| Heap held after GC (server and all clients in one process) | 34 MB, ~9 KB per connection |

## What it does

**In-process, on a virtual clock.** 10,000 players arrive during the first 15 minutes, with hidden skills spread around 1500 (σ ≈ 300). Each match lasts 3 minutes; the stronger player wins with Elo odds. Both players then report, a stand-in verifier settles the result, and they queue again. The real `Matchmaker` runs with the default queue settings: a 100-point window that widens by 20 points per second, and anyone accepted after 60 s.

**Over the network.** A real server on a local port; 4,000 `ws` clients connect at the same moment, say hello and queue. The clients run in the same Node process as the server, so the connection times include the clients' own work.

## Reading the numbers

- **Matching is cheap.** A tick with thousands of queued players costs well under a millisecond, with rare spikes of a few milliseconds. One process can tick many times per second (the server ticks every 250 ms).
- **Waits stay short and fair.**
  - 99% of players waited under 1.3 s;
  - the longest wait was a few seconds, for players at the extremes of the rating range;
  - most opponents were within 15 points of each other, and 99% within ~110 points.
- **Ratings converge but need games.** After about 4 matches each, starting from 1500 ± 350, the median player is ~150 points from their hidden skill. That is expected from Glicko-2 this early: the deviation is still wide, and it shrinks with every game.
- **Connections are light.** About 9 KB of heap per connected client, with the clients counted in that figure too. 4,000 clients connecting and queueing at once were all matched in about 2.4 s.

The real verifier, which re-simulates replays, is not part of this test. Its cost depends on the game. The arena re-simulates a typical 5-kill match (about 20,000 frames, close to 6 minutes of play) in about 0.1 s of CPU, so one core can verify roughly 600 matches a minute.
