import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The point of this example: it is built only on the documented, stable API.
 * Every name it imports from a tickback package must be in that package's API
 * report (etc/*.api.md), documented, and not marked @internal or @beta.
 */
const root = new URL('../../../', import.meta.url).pathname;
const src = new URL('.', import.meta.url).pathname;

function imports(): { pkg: string; name: string; file: string }[] {
  const out: { pkg: string; name: string; file: string }[] = [];
  for (const file of readdirSync(src).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))) {
    const text = readFileSync(join(src, file), 'utf8');
    for (const m of text.matchAll(
      /import\s*(type\s*)?\{([^}]*)\}\s*from\s*'@tickback\/([a-z]+)'/g,
    )) {
      for (const raw of (m[2] as string).split(',')) {
        const name = raw
          .replace(/^\s*type\s+/, '')
          .trim()
          .split(/\s+as\s+/)[0];
        if (name) out.push({ pkg: m[3] as string, name, file });
      }
    }
  }
  return out;
}

/** The report's declaration block for a name, with the comment lines above it. */
function reportEntry(pkg: string, name: string): string | null {
  const report = readFileSync(join(root, `etc/${pkg}.api.md`), 'utf8');
  const blocks = report.split(/\n\n+/);
  return (
    blocks.find((b) =>
      new RegExp(
        `^export (declare )?(function|const|class|type|interface|enum) ${name}\\b`,
        'm',
      ).test(b),
    ) ?? null
  );
}

describe('deflect uses only the documented, stable tickback API', () => {
  const used = imports();

  it('imports something from tickback at all', () => {
    expect(new Set(used.map((u) => u.pkg))).toEqual(new Set(['netcode', 'sim']));
  });

  it.each(used.map((u) => [`${u.pkg}.${u.name}`, u] as const))(
    '%s is public and documented',
    (_label, u) => {
      const entry = reportEntry(u.pkg, u.name);
      expect(
        entry,
        `${u.name} (imported in ${u.file}) is not in etc/${u.pkg}.api.md`,
      ).not.toBeNull();
      expect(entry).not.toMatch(/@internal|@beta/);
      expect(entry).not.toMatch(/\(undocumented\)/);
    },
  );
});
