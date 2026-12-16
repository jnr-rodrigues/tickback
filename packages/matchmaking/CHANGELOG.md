# @tickback/matchmaking

## 0.10.0

No changes in this release.

## 0.9.0

No changes in this release.

## 0.8.1

No changes in this release.

## 0.8.0

No changes in this release.

## 0.7.0

### Minor Changes

- 1438131: `MatchQueue` lets a party meet a team of another shape (a duo against two solos) once the oldest ticket has waited `mixedShapesAfterMs` (default 30 s). Before, a party could wait forever for another party of its exact size.

### Patch Changes

- 359b267: Public API reviewed for 1.0: every export is documented, and API reports are committed in `etc/`. `@tickback/netcode` now exports `HandshakeOptions` (the options of `joinHandshake`, unnamed until now). The smoke-world helpers in `@tickback/sim` and the `World` layout constructor are marked `@internal`: they stay for this repository's own checks and are not part of the stable API.
- 5f6744c: `MatchQueue` searches every way to fill both teams instead of taking the closest tickets first, so a valid split (for example a trio against a duo and a solo) is no longer missed.

## 0.6.0

### Minor Changes

- 51bd5fe: New package: Glicko-2 ratings (`rate`, `idle`, `rateTeams`, `conservative`) and `MatchQueue`, a queue whose accepted rating gap widens with waiting time and that matches parties only against teams of the same shape. No I/O and no clock of its own.
