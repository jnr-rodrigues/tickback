# Adding a map

Maps are data. Drop a JSON file into `examples/arena/content/maps/` and it shows up in the **Map** list of the demo: no code change.

## 1. Create the file

The file name must equal the map's `id` (kebab-case): `examples/arena/content/maps/salt-flats.json`.

```json
{
  "id": "salt-flats",
  "name": "Salt flats",
  "size": { "w": 800, "h": 500 },
  "visual": { "tileset": "desert" },
  "spawns": [[80, 250], [720, 250]],
  "walls": [{ "x": 370, "y": 200, "w": 60, "h": 100 }],
  "zones": [
    {
      "kind": "sand",
      "effect": { "speed": 0.55 },
      "polygon": [[250, 60], [550, 60], [550, 160], [250, 160]]
    }
  ]
}
```

| Field    | Meaning                                                                                                                                                                                                                                        |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `size`   | Width and height in map units (the demo maps are 800 × 500).                                                                                                                                                                                   |
| `visual` | **Looks only.** `tileset` picks the renderer theme (`concrete`, `desert`, `harbor`; anything else falls back to concrete). `weather` adds `rain` or `sandstorm` on screen; `lighting` is reserved. Changing them never affects the simulation. |
| `spawns` | At least two `[x, y]` points; player _n_ starts at spawn _n_.                                                                                                                                                                                  |
| `walls`  | Solid boxes (`x`, `y` = top-left corner) that block movement and bullets.                                                                                                                                                                      |
| `zones`  | Terrain areas. `effect.speed` multiplies movement speed inside the polygon (`0.55` = 45% slower). `kind` picks the look (`sand`, `water`; others get a neutral hatch).                                                                         |

All coordinates are integers.

## 2. Validate

```sh
pnpm content:validate
```

Besides the schema, it checks that the id matches the file name and is unique, that walls and zones stay inside the map, and that no spawn is outside the map or inside a wall. Every problem is reported with the file, the place and the reason, for example:

```
::error file=examples/arena/content/maps/salt-flats.json::spawns.1: (900, 250) is outside the 800×500 map
```

CI runs the same check on every pull request.

## 3. Try it

```sh
pnpm build && pnpm --filter @tickback/example-arena dev
```

Pick the map in the **Map** list. The rollback sync test runs on every map (`pnpm test`), so a map that breaks determinism fails there too.

## Notes

- A change to the gameplay part of a map changes the content fingerprint (the `visual` part does not): online players must run the same build, and replays recorded before the change will say they come from a different version.
- Keep maps original. Do not copy layouts from existing games.

## Areas, props and symmetry

Maps can also describe what the game does with them and what stands on them:

```json
{
  "areas": [
    {
      "id": "site-a",
      "kind": "bomb-site",
      "polygon": [[820, 300], [1040, 300], [1040, 520], [820, 520]]
    }
  ],
  "props": [
    { "kind": "barrel", "x": 600, "y": 410, "w": 28, "h": 28, "solid": true },
    { "kind": "torch", "x": 410, "y": 120, "w": 12, "h": 12, "rotation": 90 }
  ],
  "symmetry": "point"
}
```

- **Areas** are named regions with a `kind` the game gives meaning to: bomb sites, capture points, spawn rooms. Ids must be unique in the map.
- **Props** are visual by default. A `solid` prop blocks like a wall: `solidBoxes(map)` returns walls and solid props together, which is what the arena's rules use.
- **`symmetry: "point"`** asks the validator to check that the map looks the same turned 180° around its centre (walls, solid props, zones and spawns), so neither team gets the better side.
- Maps can be up to 8000 units a side; the arena's camera follows the player on large ones.
