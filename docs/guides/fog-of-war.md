# Fog of war and shields

Games often hide what a player should not see: enemies behind a wall, inside a smoke cloud or out of the player's field of view. They also block shots with things that move, like a shield held in front of a character. `@tickback/sim` has two sets of tools for this, and the split between them matters.

## Rules: deterministic and exact

Everything the simulation decides must come out the same on every peer, so these work in fixed point (Q16.16) and give identical results on every engine:

- `lineOfSight(ax, ay, bx, by, occluders)`: whether nothing lies between two points.
- `raycast(ox, oy, angle, length, occluders)` and `castSegment(...)`: the first thing a ray meets, with the hit point.
- `barrierAhead(x, y, angle, distance, halfWidth)` and `arcBarrier(x, y, angle, radius, spread, pieces)`: segments that follow an entity's facing.

Occluders are walls (`boxes`, the same `Aabb` used for collision), round occluders (`discs`, e.g. smoke) and `segments` (e.g. barriers). Standing inside a disc blocks the view both in and out of it.

A directional shield, for example: each tick, build the barrier from the holder's position and aim, and stop any projectile whose movement this tick crosses it.

```ts
import { barrierAhead, castSegment, fx } from '@tickback/sim';

const shield = barrierAhead(holder.x, holder.y, holder.aim, fx(18), fx(22));
const hit = castSegment(bullet.x, bullet.y, bullet.vx, bullet.vy, { segments: [shield] });
if (hit) removeBullet(bullet); // blocked from the front only: the barrier sits ahead of the holder
```

## Drawing: what the player gets to see

`visibilityPolygon(view, occluders)` returns the area a viewer sees, in floats: the viewpoint, then the far edge of the cone, pulled in wherever a wall, a cloud or a barrier blocks it. Extra rays aim at wall corners so the edges stay sharp. Use it to mask the world outside the field of view, and to decide which enemies to draw at all.

```ts
import { visibilityPolygon } from '@tickback/sim';

const seen = visibilityPolygon(
  { x: me.x, y: me.y, facing: me.aimRadians, fov: (110 * Math.PI) / 180, range: 900 },
  { boxes: walls, discs: clouds, segments: shields },
);
// Draw the world, darken everything outside `seen`, and skip enemies that are not inside it.
```

Never hide something by drawing a translucent layer on top of it: a cloud at 60% opacity still shows a sprite, a health bar or a hit spark underneath. Leave hidden things out of the frame entirely, including their effects.

## The limit of peer-to-peer

In a rollback game every peer simulates the whole match, so every peer holds the full state, including enemies it should not see. Hiding is a rendering decision. A modified client can read the state and show everything. Fog of war in P2P deters casual peeking; it is not a guarantee. Making it one needs a server that runs the simulation and sends each player only what they can see, which is a different architecture.
