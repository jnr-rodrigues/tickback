// Builds the Markdown "PR report" comment: coverage, bundle sizes and
// benchmarks of the PR compared with its base branch.
// Usage: node scripts/pr-report.mjs <baseDir> <headDir>
// Each dir may contain: size-packages.json, size-arena.json, bench.json, coverage.json.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const [baseDir, headDir] = process.argv.slice(2);
const read = (dir, file) => {
  try {
    return JSON.parse(readFileSync(join(dir, file), 'utf8'));
  } catch {
    return undefined;
  }
};

const pct = (base, head, { higherIsBetter }) => {
  if (base === undefined || base === 0) return 'new';
  const change = ((head - base) / base) * 100;
  if (Math.abs(change) < 0.05) return '⚪ 0%';
  const good = higherIsBetter ? change > 0 : change < 0;
  const big = Math.abs(change) >= 10;
  const icon = big ? (good ? '🟢' : '🔴') : '⚪';
  return `${icon} ${change > 0 ? '+' : ''}${change.toFixed(1)}%`;
};

const bytes = (n) => (n === undefined ? '—' : n < 1000 ? `${n} B` : `${(n / 1000).toFixed(2)} kB`);
const ops = (n) => (n === undefined ? '—' : `${Math.round(n).toLocaleString('en-US')} ops/s`);

const out = ['<!-- tickback-pr-report -->', '## 📊 PR report', ''];

// Coverage
const cov = read(headDir, 'coverage.json')?.total;
if (cov) {
  out.push(
    '### Coverage',
    '',
    '| Lines | Statements | Functions | Branches |',
    '|---:|---:|---:|---:|',
  );
  out.push(
    `| ${cov.lines.pct}% | ${cov.statements.pct}% | ${cov.functions.pct}% | ${cov.branches.pct}% |`,
    '',
  );
}

// Sizes
const sizes = (dir) =>
  new Map(
    [...(read(dir, 'size-packages.json') ?? []), ...(read(dir, 'size-arena.json') ?? [])].map(
      (s) => [s.name, s],
    ),
  );
const baseSizes = sizes(baseDir);
const headSizes = sizes(headDir);
if (headSizes.size) {
  out.push(
    '### Bundle size (minified + brotli)',
    '',
    '| Entry | Base | This PR | Change | Budget |',
  );
  out.push('|---|---:|---:|---:|---:|');
  for (const [name, s] of headSizes) {
    const b = baseSizes.get(name)?.size;
    const budget = `${s.passed ? '✅' : '❌'} ${bytes(s.sizeLimit)}`;
    out.push(
      `| ${name} | ${bytes(b)} | ${bytes(s.size)} | ${pct(b, s.size, { higherIsBetter: false })} | ${budget} |`,
    );
  }
  out.push('');
}

// Benchmarks
const baseBench = read(baseDir, 'bench.json') ?? {};
const headBench = read(headDir, 'bench.json') ?? {};
const benchNames = Object.keys(headBench).sort();
if (benchNames.length) {
  out.push('### Benchmarks', '', '| Benchmark | Base | This PR | Change |', '|---|---:|---:|---:|');
  for (const name of benchNames) {
    const b = baseBench[name];
    const h = headBench[name];
    out.push(`| ${name} | ${ops(b)} | ${ops(h)} | ${pct(b, h, { higherIsBetter: true })} |`);
  }
  out.push('', '<sub>Shared CI runners are noisy: changes under ±10% are shown as ⚪.</sub>');
}

console.log(out.join('\n'));
