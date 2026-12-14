// Runs API Extractor for every published package.
//   node scripts/api.mjs          updates etc/<package>.api.md (commit the result)
//   node scripts/api.mjs --check  fails when the public API differs from the committed report
import { spawnSync } from 'node:child_process';

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');

const PACKAGES = ['sim', 'netcode', 'protocol', 'content', 'matchmaking'];
const check = process.argv.includes('--check');
let failed = false;
for (const name of PACKAGES) {
  const args = ['run', ...(check ? [] : ['--local'])];
  const r = spawnSync('../../node_modules/.bin/api-extractor', args, {
    cwd: `packages/${name}`,
    encoding: 'utf8',
  });
  const out = `${r.stdout}${r.stderr}`;
  const ok = r.status === 0 && !/Warning: src\//.test(out);
  console.log(`${ok ? '✓' : '✗'} @tickback/${name}`);
  if (!ok) {
    failed = true;
    console.log(
      out
        .replace(ANSI, '')
        .split('\n')
        .filter((l) => /Warning|Error/.test(l))
        .join('\n'),
    );
  }
}
if (failed && check) {
  console.log(
    '\nThe public API changed. If that is intended, run `pnpm api` and commit etc/*.api.md.',
  );
}
process.exit(failed ? 1 : 0);
