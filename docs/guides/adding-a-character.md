# Adding a character or an ability

Characters and abilities are JSON files in `examples/arena/content/characters/` and `examples/arena/content/abilities/`. Players pick a character in the **Character** list. The choice travels as input, so it works the same online and in replays: it applies during the first second of a match or at the next respawn.

## An ability

`examples/arena/content/abilities/long-step.json`:

```json
{
  "id": "long-step",
  "name": "Long step",
  "kind": "dash",
  "cooldownTicks": 300,
  "charges": 1,
  "durationTicks": 12,
  "speed": 8
}
```

`kind` picks a behaviour that the game registers. The content files only tune it. The arena registers four kinds:

| Kind         | What it does                                                                     | Parameters                                                                              |
| ------------ | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `dash`       | A burst of movement in the direction you are moving (or aiming, standing still). | `speed` units per tick for `durationTicks`                                              |
| `shield`     | Absorbs incoming damage until used up or expired.                                | `amount` = damage absorbed, `durationTicks`                                             |
| `smoke`      | A cloud thrown along your aim that blocks sight.                                 | `amount` = throw distance, `radius`, `durationTicks`                                    |
| `slow-field` | A patch thrown along your aim that slows the other players.                      | `amount` = throw distance, `radius`, `speed` = multiplier (0.5 = half), `durationTicks` |

Every ability has `cooldownTicks` (time to regain one charge) and `charges` (uses stored at once, default 1). Times are ticks (60 per second).

## A character

`examples/arena/content/characters/warden.json`:

```json
{
  "id": "warden",
  "name": "Warden",
  "slot": 3,
  "maxHp": 110,
  "speed": 0.97,
  "abilities": ["bulwark", "long-step"],
  "look": { "accent": "#c7a6ff" }
}
```

- The first ability goes on **Q** and the second on **E**.
- `speed` multiplies the base movement speed (0.5–1.5).
- `look` is visual only.

`pnpm content:validate` reports a character that points to a missing ability: `abilities.1: unknown ability "long-stp"`.

## A new kind of ability

A new kind needs code, because it is behaviour, not data. Register it in `examples/arena/src/game/abilities.ts` with `abilityKinds.register({ id, activate, ... })`. The hooks are:

- `activate`: uses the ability; it can add a timed status to the player or a field to the map;
- `move`: takes over movement while a status is on;
- `absorb`: takes incoming damage;
- `speedFactor`: slows players inside a field.

Keep every hook integer-only and working on the state: then rollback, replays and the cross-browser check cover it for free.

## Fair play

Smoke only changes what is drawn. In a peer-to-peer game each player's machine runs the whole simulation, so a modified client can still see through smoke. Anything that must stay secret needs a server, which is outside the scope of this demo.
