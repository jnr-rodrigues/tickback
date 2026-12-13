# API stability

The published packages are:

- `@tickback/sim`
- `@tickback/netcode`
- `@tickback/protocol`
- `@tickback/content`
- `@tickback/matchmaking`

Each one has an API report in [`etc/`](https://github.com/jnr-rodrigues/tickback/tree/develop/etc): every exported name, with its signature. The CI job `quality` runs `pnpm api:check`, which fails when the code's public API no longer matches the committed report. A change to the API is therefore always deliberate and visible in review.

## What the tags mean

| In the report        | Meaning                                                                                                      |
| -------------------- | ------------------------------------------------------------------------------------------------------------ |
| no tag, or `@public` | Stable. From 1.0 on, it changes only in a major version.                                                     |
| `@beta`              | Works and is tested, but may still change in a minor version.                                                |
| `@internal`          | Exported for this repository's own tooling (for example the cross-browser determinism check). Do not use it. |

## Versions

- **Before 1.0**: a minor version may break the API. The CHANGELOG says how to update.
- **From 1.0**: [semantic versioning](https://semver.org).
  - Breaking changes only in a major version.
  - New API in a minor version.
  - Fixes in a patch.
- **The rules and content of a game are not API.** They live in the game, and they are pinned by the build's fingerprint: online peers and replays refuse a different build, whatever the package versions.

## Changing the API

1. Change the code and document every new export with a TSDoc comment. The report marks undocumented items, and the review asks for them.
2. Run `pnpm build && pnpm api` and commit the updated `etc/*.api.md` with the change.
3. Add a changeset that says what changed for users of the package.
