// Generates the API reference pages (docs/api/) from the API Extractor models,
// the same source as the committed API reports. Never edit docs/api by hand.
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

/**
 * Outside code blocks and inline code, braces would be read by VitePress as Vue
 * interpolation (`{{ }}`) or markdown-it-attrs (`{ readonly x }` becomes attributes).
 */
function escapeBraces(markdown) {
  let fenced = false;
  return markdown
    .split('\n')
    .map((line) => {
      if (line.trimStart().startsWith('```')) {
        fenced = !fenced;
        return line;
      }
      if (fenced) return line;
      return line
        .split(/(`[^`]*`)/)
        .map((part, i) =>
          i % 2 === 1 ? part : part.replace(/\{/g, '&#123;').replace(/\}/g, '&#125;'),
        )
        .join('');
    })
    .join('\n');
}

const root = new URL('../../../', import.meta.url).pathname;
const packages = ['sim', 'netcode', 'protocol', 'content', 'matchmaking'];
const models = (name) => join(root, `packages/${name}/temp/${name}.api.json`);

if (packages.some((p) => !existsSync(models(p)))) {
  // The models come from API Extractor, which needs the packages built.
  spawnSync('node', ['scripts/api.mjs', '--check'], { cwd: root, stdio: 'inherit' });
}
const input = join(root, 'apps/docs/.api-input');
const output = join(root, 'docs/api');
rmSync(input, { recursive: true, force: true });
rmSync(output, { recursive: true, force: true });
mkdirSync(input, { recursive: true });
for (const p of packages) copyFileSync(models(p), join(input, `${p}.api.json`));

const r = spawnSync('api-documenter', ['markdown', '-i', input, '-o', output], {
  stdio: 'inherit',
});
if (r.status !== 0) process.exit(r.status ?? 1);

// VitePress reads markdown as Vue templates: keep generated text from being parsed as markup.
for (const file of readdirSync(output)) {
  const path = join(output, file);
  let text = readFileSync(path, 'utf8');
  text = escapeBraces(text.replace(/\r\n/g, '\n'));
  writeFileSync(path, `---\neditLink: false\n---\n\n${text}`);
}
console.log(`API reference: ${readdirSync(output).length} pages in docs/api`);
