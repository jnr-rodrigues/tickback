# Contributing to tickback

Thanks for your interest! Issues and PRs are welcome in English or Portuguese.

## Ground rules

- **Determinism is sacred.** Code under `packages/sim` (and anything it calls) must not use `Math.random`, `Math.sin/cos/atan2/sqrt` on floats, `Date`, iteration over unordered collections, or anything else that can differ between JS engines. CI runs the same simulation in Chromium, Firefox and WebKit and fails on any hash mismatch.
- **Gameplay vs. looks.** Anything that changes the outcome of a match belongs in the simulation and in content files. Anything purely visual (skins, weather, particles, lighting) belongs in the renderer.
- **Original content only.** Weapons, characters, abilities and maps must be original. Do not copy names, kits, maps or art from existing games.

## Setup

Requirements: Node 24 (see `.nvmrc`) and pnpm 10.

```sh
pnpm install
pnpm build
pnpm test
```

## Branches and environments

```
feature/fix branch ──PR──▶ develop ──PR──▶ homolog ──PR──▶ master
                          (dev env)       (staging)        (production)
```

- Open your PR against **`develop`** (the default branch). It is squash-merged.
- Promotions `develop → homolog` and `homolog → master` are done by the maintainer, with merge commits.
- A required `branch-flow` check rejects PRs from the wrong source (e.g. a feature branch straight into `master`).

## Pull requests

- **Title** follows [Conventional Commits](https://www.conventionalcommits.org/): `feat(netcode): add input delay option`. It becomes the squash commit message.
- Changes to a published package (`@tickback/*`) need a **changeset**: run `pnpm changeset` and commit the generated file.
- All checks must pass: lint, typecheck, tests (with coverage thresholds), content validation, size budgets and the cross-browser determinism check.

## Content contributions

Weapons and maps live as JSON under `examples/arena/content/`. Validate them with:

```sh
pnpm build && pnpm content:validate
```

Use the _Map proposal_ or _Weapon / ability proposal_ issue templates to discuss balance before opening a PR.

## Adding content

Maps and weapons are JSON files, no code needed: follow [adding a map](docs/guides/adding-a-map.md) or [adding a weapon](docs/guides/adding-a-weapon.md) or [adding a character](docs/guides/adding-a-character.md) and run `pnpm content:validate` before opening the pull request. Content must be original.

## Changing a public API

Exports of the published packages are tracked in `etc/*.api.md`. If your change adds, removes or changes one, document it, run `pnpm build && pnpm api`, and commit the updated report. See [API stability](docs/api-stability.md).
