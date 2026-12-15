// Runs on master. For every public package whose current version has no git
// tag yet: publish it to npm (when enabled), then create the tag and a GitHub
// Release with the matching CHANGELOG section. Safe to re-run.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// The published packages are the fixed group Changesets versions together.
const PACKAGES = JSON.parse(readFileSync('.changeset/config.json', 'utf8'))
  .fixed.flat()
  .map((name) => name.replace(/^@tickback\//, ''));
const publishToNpm = process.env.NPM_PUBLISH === 'true';
const sha = process.env.GITHUB_SHA;

const run = (cmd, args, opts = {}) =>
  execFileSync(cmd, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
    ...opts,
  }).trim();

const existingTags = new Set(run('git', ['tag', '--list']).split('\n'));

function changelogSection(dir, version) {
  const file = join(dir, 'CHANGELOG.md');
  if (!existsSync(file)) return `Release ${version}.`;
  const text = readFileSync(file, 'utf8');
  const start = text.indexOf(`## ${version}`);
  if (start === -1) return `Release ${version}.`;
  const next = text.indexOf('\n## ', start + 1);
  return text.slice(start, next === -1 ? undefined : next).trim();
}

let released = 0;
for (const name of PACKAGES) {
  const dir = join('packages', name);
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const tag = `${pkg.name}@${pkg.version}`;
  if (pkg.version === '0.0.0') {
    console.log(`skip ${pkg.name}: not released yet (0.0.0)`);
    continue;
  }
  if (existingTags.has(tag)) continue;

  if (publishToNpm) {
    // pnpm pack rewrites workspace:* ranges; npm publish handles OIDC trusted publishing.
    const out = mkdtempSync(join(tmpdir(), 'tickback-'));
    run('pnpm', ['pack', '--pack-destination', out], { cwd: dir });
    const tarball = join(
      out,
      readdirSync(out).find((f) => f.endsWith('.tgz')),
    );
    run('npm', ['publish', tarball, '--access', 'public', '--provenance']);
    console.log(`published ${tag} to npm`);
  } else {
    console.log(
      `::warning::npm publishing is disabled (vars.NPM_PUBLISH != 'true'); tagging ${tag} only`,
    );
  }

  run('gh', [
    'release',
    'create',
    tag,
    '--target',
    sha,
    '--title',
    tag,
    '--notes',
    changelogSection(dir, pkg.version),
  ]);
  released++;
}
console.log(released ? `released ${released} package(s)` : 'nothing new to release');
