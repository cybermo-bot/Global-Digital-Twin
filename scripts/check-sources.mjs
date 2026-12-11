// Checks that every number the model uses says where it came from:
// CITED values name a citation that exists and a place in it, ASSUMED values give a reason,
// CALIBRATED values name what they were fitted to, and every shipped asset and dataset has a licence.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const read = (p) => JSON.parse(readFileSync(join(root, p), 'utf8'));
const problems = [];
const STATUS = new Set(['CITED', 'DATA', 'ASSUMED', 'CALIBRATED', 'SYNTHETIC', 'DERIVED']);
const warnings = [];

for (const file of ['data/parameters.json', 'data/neuro-parameters.json']) {
  const j = read(file);
  const cites = j.citations ?? {};
  for (const [key, p] of Object.entries(j.parameters)) {
    const where = `${file} ${key}`;
    if (!STATUS.has(p.status)) problems.push(`${where}: status "${p.status}" is not one of ${[...STATUS].join(', ')}`);
    if (p.status === 'CITED') {
      if (!p.source) problems.push(`${where}: CITED without a source`);
      else if (!cites[p.source]) problems.push(`${where}: source "${p.source}" is not in the citations`);
      if (!p.location) problems.push(`${where}: CITED without a location (table, figure or page)`);
    }
    if (p.status === 'ASSUMED' && !(p.note && p.note.length > 10)) problems.push(`${where}: ASSUMED without a reason in note`);
    if (p.status === 'DERIVED' && !(p.note && p.note.length > 10)) problems.push(`${where}: DERIVED without the formula in note`);
    if (p.status === 'CALIBRATED' && !(p.location || p.note)) problems.push(`${where}: CALIBRATED without the target it was fitted to`);
  }
  for (const [id, c] of Object.entries(cites)) {
    if (!c.title || !c.year) problems.push(`${file} citation ${id}: missing title or year`);
    if (!c.doi && !c.url) warnings.push(`${file} citation ${id}: no DOI or URL (older or conference work, check by hand)`);
  }
}

for (const d of read('data/sources/datasets.json')) {
  if (!d.licence) problems.push(`dataset ${d.id}: no licence`);
  if (!d.url) problems.push(`dataset ${d.id}: no URL`);
}
for (const a of read('assets/manifest.json').assets) {
  if (!a.licence) problems.push(`asset ${a.id}: no licence`);
  if (!a.sourceUrl) problems.push(`asset ${a.id}: no source URL`);
}

if (warnings.length) console.warn(`${warnings.length} warnings:\n${warnings.join('\n')}`);
if (problems.length) {
  console.error(`${problems.length} provenance problems:\n${problems.join('\n')}`);
  process.exit(1);
}
console.log('Every parameter, dataset and asset says where it came from.');
