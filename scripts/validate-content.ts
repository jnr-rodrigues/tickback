import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type ContentFile, type ContentKind, checkContent, schemas } from '@tickback/content';

// Validates every content folder in the repo: schemas plus cross-file rules.
const ROOTS = ['examples/arena/content'];

let total = 0;
let failed = 0;
for (const root of ROOTS) {
  const files: { [K in ContentKind]?: ContentFile[] } = {};
  for (const kind of Object.keys(schemas) as ContentKind[]) {
    const dir = join(root, kind);
    const names = (await readdir(dir).catch(() => [] as string[]))
      .filter((f) => f.endsWith('.json'))
      .sort();
    files[kind] = [];
    for (const name of names) {
      const path = join(dir, name);
      total++;
      try {
        files[kind].push({ path, data: JSON.parse(await readFile(path, 'utf8')) });
      } catch (error) {
        failed++;
        console.error(`::error file=${path}::not valid JSON: ${(error as Error).message}`);
      }
    }
  }
  const issues = checkContent(files);
  for (const i of issues)
    console.error(`::error file=${i.path}::${i.at ? `${i.at}: ` : ''}${i.message}`);
  failed += new Set(issues.map((i) => i.path)).size;
}
console.log(`content: ${total} file(s) checked, ${failed} invalid`);
process.exit(failed ? 1 : 0);
