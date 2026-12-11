// Generates public/data/credits.json (shown by the Credits panel) and public/data/bundle.json
// (checked by the system check screen) from the files that already record where everything came from:
// assets/manifest.json, data/sources/datasets.json, data/parameters.json, data/neuro-parameters.json,
// the connectome metadata and the licences of the shipped npm packages.

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const read = (p) => JSON.parse(readFileSync(join(root, p), 'utf8'));

const manifest = read('assets/manifest.json');
const datasets = read('data/sources/datasets.json');
const params = read('data/parameters.json');
const neuro = read('data/neuro-parameters.json');
const connectome = read('public/data/neuro/connectome.json');
const pkg = read('package.json');

const shortCite = (c) => {
  const first = (c.authors ?? '').split(',')[0].trim();
  const etal = (c.authors ?? '').includes(',') ? ' et al.' : '';
  return `${first}${etal} ${c.year ?? ''}`.trim();
};

const citations = (src, scope) =>
  Object.entries(src.citations ?? {}).map(([id, c]) => ({
    id,
    scope,
    short: c.short ?? shortCite(c),
    authors: c.authors ?? null,
    year: c.year ?? null,
    title: c.title ?? null,
    journal: c.journal ?? c.publisher ?? null,
    doi: c.doi ?? null,
    url: c.url ?? (c.doi ? `https://doi.org/${c.doi}` : null),
  }));

const software = Object.keys(pkg.dependencies)
  .map((name) => {
    const p = join(root, 'node_modules', name, 'package.json');
    if (!existsSync(p)) return { name, version: pkg.dependencies[name], licence: 'unknown' };
    const j = JSON.parse(readFileSync(p, 'utf8'));
    return { name, version: j.version, licence: typeof j.license === 'string' ? j.license : j.license?.type ?? 'unknown', url: j.homepage ?? null };
  })
  // The Basis Universal transcoder ships as a file copied from three.js.
  .concat([{ name: 'Basis Universal transcoder (from three.js r187)', version: '0.187.0', licence: 'Apache-2.0', url: 'https://github.com/BinomialLLC/basis_universal' }]);

const credits = {
  generated: new Date().toISOString().slice(0, 10),
  assets: manifest.assets.map((a) => ({
    id: a.id,
    title: a.title,
    author: a.author,
    licence: a.licence,
    licenceUrl: a.licenceUrl ?? null,
    attribution: a.attribution ?? null,
    sourceUrl: a.sourceUrl ?? null,
    usage: a.usage ?? null,
  })),
  datasets: datasets.map((d) => ({
    id: d.id,
    title: d.title,
    provider: d.provider ?? null,
    licence: d.licence,
    attribution: d.attribution ?? null,
    url: d.url ?? null,
    retrieved: d.retrieved ?? null,
    status: d.status ?? 'DATA',
  })).concat([{
    id: 'tvb-connectivity-998',
    title: connectome.name,
    provider: connectome.source.distribution,
    licence: connectome.source.licence,
    attribution: connectome.source.citation,
    url: 'https://github.com/the-virtual-brain/tvb-data',
    retrieved: null,
    status: 'DATA',
  }]),
  citations: [...citations(params, 'outbreak'), ...citations(neuro, 'nervous')],
  software,
};

writeFileSync(join(root, 'public/data/credits.json'), JSON.stringify(credits, null, 1) + '\n');

// Bundle manifest: every file the app reads from public/data, with its size and SHA-256.
const dataDir = join(root, 'public/data');
const files = [];
const walk = (d) => {
  for (const f of readdirSync(d).sort()) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (f !== 'bundle.json') {
      const buf = readFileSync(p);
      files.push({ path: relative(dataDir, p), bytes: buf.length, sha256: createHash('sha256').update(buf).digest('hex') });
    }
  }
};
walk(dataDir);
writeFileSync(join(root, 'public/data/bundle.json'), JSON.stringify({ generated: credits.generated, files }, null, 1) + '\n');

console.log(
  `credits.json: ${credits.assets.length} assets, ${credits.datasets.length} datasets, ${credits.citations.length} citations, ${software.length} packages; bundle.json: ${files.length} files`,
);
