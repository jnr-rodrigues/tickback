import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type ContentKind, schemas, validateContent } from '@tickback/content';

// Validates every content file in the repo's content folders against its schema.
const ROOTS = ['examples/arena/content'];

let failures = 0;
let checked = 0;
for (const root of ROOTS) {
  for (const kind of Object.keys(schemas) as ContentKind[]) {
    const dir = join(root, kind);
    const files = await readdir(dir).catch(() => [] as string[]);
    for (const file of files.filter((f) => f.endsWith('.json'))) {
      const path = join(dir, file);
      checked++;
      const result = validateContent(kind, JSON.parse(await readFile(path, 'utf8')));
      if (!result.ok) {
        failures++;
        for (const issue of result.issues) console.error(`::error file=${path}::${issue}`);
      }
    }
  }
}
console.log(`content: ${checked} file(s) checked, ${failures} invalid`);
process.exit(failures ? 1 : 0);
