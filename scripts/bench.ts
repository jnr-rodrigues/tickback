// Minimal, dependency-free benchmark runner.
// Finds packages/*/src/**/*.bench.ts and examples/*/src/**/*.bench.ts, runs every exported benchmark and
// prints a table; with --json <file> it also writes { name: opsPerSecond }.
import { glob, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const WARMUP_MS = 200;
const SAMPLE_MS = 1000;

function measure(fn: () => void): number {
  const until = (ms: number, f: () => void): number => {
    let n = 0;
    const end = performance.now() + ms;
    while (performance.now() < end) {
      for (let i = 0; i < 100; i++) f();
      n += 100;
    }
    return n;
  };
  until(WARMUP_MS, fn);
  const start = performance.now();
  const n = until(SAMPLE_MS, fn);
  return (n / (performance.now() - start)) * 1000;
}

const results: Record<string, number> = {};
for await (const file of glob(['packages/*/src/**/*.bench.ts', 'examples/*/src/**/*.bench.ts'])) {
  const mod = (await import(pathToFileURL(resolve(file)).href)) as {
    benchmarks?: Record<string, () => void>;
  };
  for (const [name, fn] of Object.entries(mod.benchmarks ?? {})) {
    results[name] = measure(fn);
    console.log(`${name.padEnd(48)} ${Math.round(results[name]).toLocaleString('en-US')} ops/s`);
  }
}

const jsonFlag = process.argv.indexOf('--json');
if (jsonFlag !== -1) {
  const out = process.argv[jsonFlag + 1] ?? 'bench.json';
  await writeFile(out, `${JSON.stringify(results, null, 2)}\n`);
}
