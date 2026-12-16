# @tickback/content

## 0.10.0

No changes in this release.

## 0.9.0

No changes in this release.

## 0.8.1

No changes in this release.

## 0.8.0

### Minor Changes

- 7f847dc: Map format v2: named `areas` (bomb sites, capture points), `props` (visual, or solid with a footprint that blocks like a wall) and `solidBoxes(map)`; maps up to 8000 units a side; validation of areas and props, spawns clear of solid props, and an optional `symmetry: "point"` check for competitive maps.
- 145c431: Weapon looks can carry a `sprite`: the weapon's picture (relative .png/.webp path), its drawn length, grip and muzzle anchors and one- or two-handed. Renderers attach it to the character's hands, so weapon skins are content only.

## 0.7.0

### Patch Changes

- 359b267: Public API reviewed for 1.0: every export is documented, and API reports are committed in `etc/`. `@tickback/netcode` now exports `HandshakeOptions` (the options of `joinHandshake`, unnamed until now). The smoke-world helpers in `@tickback/sim` and the `World` layout constructor are marked `@internal`: they stay for this repository's own checks and are not part of the stable API.

## 0.6.0

### Minor Changes

- 165d949: New content kinds: `abilities` (kind, cooldown, charges, duration and per-kind parameters), `characters` (stats, abilities, accent look) and `looks` (weapon tracer and muzzle flash, renderer only). `checkContent` verifies that characters reference existing abilities and looks reference existing weapons.
- d3f7070: Weapons gain `pellets`, `bulletSpeed`, `rangeTicks` and `equipTicks` (all optional, with defaults). New `checkContent` validates a whole content set: schemas plus ids unique and equal to file names, spawns inside the map and outside walls, walls and zones inside the map, each issue with file, place and reason.
- 52e9b78: Weapons gain an optional `slot` (key order in the weapon list).

## 0.1.0

### Minor Changes

- 97a0c34: Maps can declare solid `walls` (boxes that block movement and bullets). New `parseWeapon` and `parseMap` helpers validate content and return it typed, with defaults applied.
