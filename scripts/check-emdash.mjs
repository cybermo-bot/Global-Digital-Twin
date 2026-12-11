// Fails if an em dash (U+2014) or a horizontal bar (U+2015) appears in any text the project ships
// or documents. House rule: write with commas, colons, brackets or a new sentence instead.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, extname } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const SKIP = new Set(['node_modules', 'dist', '.git', 'cache', 'original', 'optimised', 'previews', '.venv', '__pycache__', 'test-results', 'playwright-report']);
const EXT = new Set(['.ts', '.tsx', '.mts', '.mjs', '.js', '.css', '.html', '.md', '.json', '.py', '.txt', '.svg', '.yml', '.yaml']);
const BAD = new RegExp('[' + String.fromCharCode(0x2014, 0x2015) + ']');
const hits = [];

const walk = (d) => {
  for (const f of readdirSync(d)) {
    if (SKIP.has(f)) continue;
    const p = join(d, f);
    const s = statSync(p);
    if (s.isDirectory()) walk(p);
    else if (EXT.has(extname(f)) && s.size < 8e6) {
      const lines = readFileSync(p, 'utf8').split('\n');
      lines.forEach((l, i) => {
        if (BAD.test(l)) hits.push(`${relative(root, p)}:${i + 1}: ${l.trim().slice(0, 120)}`);
      });
    }
  }
};
walk(root);

if (hits.length) {
  console.error(`Em dashes found (${hits.length}):\n${hits.slice(0, 50).join('\n')}`);
  process.exit(1);
}
console.log('No em dashes.');
