# Releasing

Published packages: `@tickback/sim`, `@tickback/netcode`, `@tickback/protocol`, `@tickback/content`, `@tickback/matchmaking`: the `fixed` group in `.changeset/config.json`, versioned together. The release workflow reads that list, so a package added to the group is released too.

1. Every PR that changes a package adds a changeset (`pnpm changeset`).
2. When a release is due, open a PR to `develop` that runs `pnpm changeset version` (bumps versions, writes CHANGELOGs, consumes the changesets). Title: `chore(release): version packages`.
3. Promote `develop → homolog → master` as usual.
4. On `master`, the release workflow creates a git tag and a GitHub Release for every package version that does not have one yet, and publishes it to npm with provenance.

npm publishing uses **trusted publishing** (OIDC); no token is stored in the repository. Until it is configured, set the repository variable `NPM_PUBLISH` to anything other than `true` and the workflow skips the npm step (tags and GitHub Releases are still created).

Snapshot builds: pushes to `develop` and `homolog` publish `0.0.0-dev-<timestamp>` / `0.0.0-next-<timestamp>` under the `dev` / `next` dist-tags (only when `NPM_PUBLISH` is `true`).
