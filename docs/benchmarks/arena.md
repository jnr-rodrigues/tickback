# Arena step on a large map

Reproduce with one command, after `pnpm install && pnpm build`:

```sh
pnpm bench   # every benchmark; the arena rows start with "arena ›"
```

The benchmarks are in [`examples/arena/src/game/arena.bench.ts`](https://github.com/jnr-rodrigues/tickback/blob/develop/examples/arena/src/game/arena.bench.ts). Every PR runs them on the base branch and on the PR, and compares them in the PR comment. Results from 15 December 2026, on a 16-thread desktop CPU under WSL2:

```text
Node v24.22.3 on linux/x64
```

| One simulation step                                     | Steps per second | Time per step |
| ------------------------------------------------------- | ---------------- | ------------- |
| Training yard, 2 players                                | 2,245,734        | 0.45 µs       |
| 2800×2800 map, 80 walls, 6 players, wall grid           | 485,511          | 2.1 µs        |
| Same map, testing every wall (the cost before the grid) | 44,581           | 22.4 µs       |

## The budget

At 60 frames per second a frame lasts 16.7 ms. A rollback of 8 frames runs the simulation 9 times in one frame, and drawing and the network need most of that frame, so the rules get **1 ms for those 9 steps: 111 µs per step**.

The large map with the grid uses about 2% of that budget. Without the grid it already took ten times as long, and that cost grows with walls × (players + bullets): the grid keeps each check to the walls near the player or the shot.

## How the large map is made

Generated from a fixed seed: 80 thin walls (16 units thick, 40 to 100 long) spread over 2800 × 2800, and six spawns 1000 units apart. Players wander, turn and shoot all the time, so bullets are always in flight. The grid uses cells of 64 units, as the shipped maps do.

Moving to the grid does not change any result: walls still push in list order and the earliest wall hit is the same, so the golden scenario hash and the hashes of every shipped map are unchanged.
