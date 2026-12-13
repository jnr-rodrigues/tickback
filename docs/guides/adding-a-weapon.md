# Adding a weapon

Weapons are data too. Drop a JSON file into `examples/arena/content/weapons/` and players can switch to it with the number keys.

## 1. Create the file

The file name must equal the weapon's `id`: `examples/arena/content/weapons/marksman-pistol.json`.

```json
{
  "id": "marksman-pistol",
  "name": "Marksman pistol",
  "slot": 5,
  "damage": 34,
  "fireIntervalTicks": 30,
  "magazine": 7,
  "reloadTicks": 100,
  "spread": 1,
  "bulletSpeed": 14,
  "rangeTicks": 70,
  "equipTicks": 20
}
```

Times are in ticks (60 per second).

| Field               | Default | Meaning                                                                                                          |
| ------------------- | ------- | ---------------------------------------------------------------------------------------------------------------- |
| `slot`              | 9       | Position in the weapon list: key 1, 2, ... (ties are ordered by id).                                             |
| `damage`            |         | Damage per bullet (players have 100 HP).                                                                         |
| `fireIntervalTicks` |         | Ticks between shots.                                                                                             |
| `magazine`          |         | Rounds before a reload. Each weapon keeps its own magazine.                                                      |
| `reloadTicks`       |         | Reload time. Switching weapons cancels a reload.                                                                 |
| `spread`            |         | Half-width of the random spread cone, in degrees (drawn from the RNG in the game state, so it is deterministic). |
| `pellets`           | 1       | Bullets per shot (the scattergun fires 6).                                                                       |
| `bulletSpeed`       | 9       | Map units per tick. Fast bullets are swept, so they never pass through thin walls or players.                    |
| `rangeTicks`        | 80      | How long a bullet flies.                                                                                         |
| `equipTicks`        | 20      | Time to draw the weapon after switching.                                                                         |

## 2. Validate and try

```sh
pnpm content:validate
pnpm build && pnpm --filter @tickback/example-arena dev
```

The bot picks weapons by id (`scattergun` up close, `long-rifle` far away, `compact-smg` in between) and ignores ids it does not know.

## Notes

- Stats are gameplay: they change the content fingerprint, so both online players need the same files.
- Looks live in their own file, `examples/arena/content/looks/<weapon-id>.json`. They set the tracer (`color`, `width`, `length`) and the muzzle flash (`color`, `size`):

  ```json
  { "id": "marksman-pistol", "weapon": "marksman-pistol", "tracer": { "color": "#e0f0ff", "width": 2, "length": 2 }, "muzzleFlash": { "color": "#a8e6ff", "size": 10 } }
  ```

  Looks are not part of the fingerprint: restyling a weapon keeps online play and old replays working. Each player also picks an **Effects** quality (full, low, off), which only changes what their own screen draws.
