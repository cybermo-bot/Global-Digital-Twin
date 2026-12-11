// Build the brain network data for the nervous system twin from the Hagmann et al. (2008) 998-region
// human structural connectome, as distributed in tvb-data (connectivity_998.zip).
//
// Usage: node assets/tools/build_connectome.mjs <dir with centres.txt, weights.txt, tract_lengths.txt>
//
// Output (public/data/neuro):
//   connectome.json  labels, 66-region lookup, node positions in the body frame of anatomy.cns.glb, provenance
//   connectome.bin   symmetric sparse matrix in CSR form: rowPtr Uint32[n+1], col Uint16[nnz], weight Float32[nnz], lengthMm Float32[nnz]
//
// Registration: Talairach coordinates (x right, y anterior, z superior, mm) are mapped to the atlas body frame
// (metres, +x is the body's left, +y up, +z forward) by an axis-wise affine that takes the Talairach brain
// bounding box onto the bounding box of the cerebral cortex meshes, then each node is pulled to within 6 mm of
// the nearest cortex vertex of its own hemisphere so it sits on the visible surface.

import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

const root = new URL('../../', import.meta.url);
const req = createRequire(new URL('tools/gltf-transform/package.json', root));
const { NodeIO } = await import(pathToFileURL(req.resolve('@gltf-transform/core')).href);
const { ALL_EXTENSIONS } = await import(pathToFileURL(req.resolve('@gltf-transform/extensions')).href);
const { MeshoptDecoder } = await import(pathToFileURL(req.resolve('meshoptimizer')).href);

const src = process.argv[2];
if (!src) throw new Error('Pass the connectivity_998 directory');

// Desikan-Killiany abbreviations used by Hagmann et al. (2008), table S1.
const REGION_NAMES = {
  BSTS: 'Banks of the superior temporal sulcus', CAC: 'Caudal anterior cingulate', CMF: 'Caudal middle frontal',
  CUN: 'Cuneus', ENT: 'Entorhinal', FP: 'Frontal pole', FUS: 'Fusiform', IP: 'Inferior parietal',
  IT: 'Inferior temporal', ISTC: 'Isthmus of the cingulate', LOCC: 'Lateral occipital', LOF: 'Lateral orbitofrontal',
  LING: 'Lingual', MOF: 'Medial orbitofrontal', MT: 'Middle temporal', PARC: 'Paracentral', PARH: 'Parahippocampal',
  POPE: 'Pars opercularis', PORB: 'Pars orbitalis', PTRI: 'Pars triangularis', PCAL: 'Pericalcarine',
  PSTC: 'Postcentral', PC: 'Posterior cingulate', PREC: 'Precentral', PCUN: 'Precuneus', RAC: 'Rostral anterior cingulate',
  RMF: 'Rostral middle frontal', SF: 'Superior frontal', SP: 'Superior parietal', ST: 'Superior temporal',
  SMAR: 'Supramarginal', TP: 'Temporal pole', TT: 'Transverse temporal',
};
// Lobe of each region, used to tint and to group the regional damage map.
const LOBE = {
  BSTS: 'temporal', CAC: 'limbic', CMF: 'frontal', CUN: 'occipital', ENT: 'limbic', FP: 'frontal', FUS: 'temporal',
  IP: 'parietal', IT: 'temporal', ISTC: 'limbic', LOCC: 'occipital', LOF: 'frontal', LING: 'occipital', MOF: 'frontal',
  MT: 'temporal', PARC: 'frontal', PARH: 'limbic', POPE: 'frontal', PORB: 'frontal', PTRI: 'frontal', PCAL: 'occipital',
  PSTC: 'parietal', PC: 'limbic', PREC: 'frontal', PCUN: 'parietal', RAC: 'limbic', RMF: 'frontal', SF: 'frontal',
  SP: 'parietal', ST: 'temporal', SMAR: 'parietal', TP: 'temporal', TT: 'temporal',
};

const read = (f) => readFileSync(`${src}/${f}`, 'utf8').trim().split('\n');
const centres = read('centres.txt').map((l) => l.trim().split(/\s+/));
const n = centres.length;
const W = read('weights.txt').map((l) => l.trim().split(/\s+/).map(Number));
const L = read('tract_lengths.txt').map((l) => l.trim().split(/\s+/).map(Number));
if (W.length !== n || L.length !== n) throw new Error('size mismatch');

const labels = centres.map((c) => c[0]);
const tal = centres.map((c) => [Number(c[1]), Number(c[2]), Number(c[3])]);

// Cortex vertices from the atlas, per hemisphere.
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(new URL('assets/optimised/anatomy.cns/anatomy.cns.glb', root).pathname);
const verts = { l: [], r: [] };
const bb = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
for (const node of doc.getRoot().listNodes()) {
  const e = node.getExtras() ?? {};
  if (!node.getMesh() || !String(e.group ?? '').startsWith('cortex:')) continue;
  const m = node.getWorldMatrix();
  for (const prim of node.getMesh().listPrimitives()) {
    const pos = prim.getAttribute('POSITION');
    const el = [0, 0, 0];
    for (let i = 0; i < pos.getCount(); i += 3) {
      pos.getElement(i, el);
      const x = m[0] * el[0] + m[4] * el[1] + m[8] * el[2] + m[12];
      const y = m[1] * el[0] + m[5] * el[1] + m[9] * el[2] + m[13];
      const z = m[2] * el[0] + m[6] * el[1] + m[10] * el[2] + m[14];
      (x >= 0 ? verts.l : verts.r).push(x, y, z);
      const p = [x, y, z];
      for (let k = 0; k < 3; k++) {
        bb.min[k] = Math.min(bb.min[k], p[k]);
        bb.max[k] = Math.max(bb.max[k], p[k]);
      }
    }
  }
}

// Talairach brain extent (Talairach and Tournoux 1988 atlas, mm): x -68..68, y -102..69, z -42..74.
const TAL = { x: [-68, 68], y: [-102, 69], z: [-42, 74] };
const lerp = (v, [a, b], c, d) => c + ((v - a) / (b - a)) * (d - c);
const pos = new Float32Array(n * 3);
let pulled = 0;
for (let i = 0; i < n; i++) {
  const [tx, ty, tz] = tal[i];
  // Body +x is the left side, Talairach +x is the right side.
  const ax = lerp(-tx, [-TAL.x[1], -TAL.x[0]], bb.min[0], bb.max[0]);
  const ay = lerp(tz, TAL.z, bb.min[1], bb.max[1]);
  const az = lerp(ty, TAL.y, bb.min[2], bb.max[2]);
  const hemi = labels[i][0] === 'l' ? verts.l : verts.r;
  let best = Infinity;
  let bi = 0;
  for (let j = 0; j < hemi.length; j += 3) {
    const d = (hemi[j] - ax) ** 2 + (hemi[j + 1] - ay) ** 2 + (hemi[j + 2] - az) ** 2;
    if (d < best) {
      best = d;
      bi = j;
    }
  }
  const d = Math.sqrt(best);
  const lim = 0.006;
  let p = [ax, ay, az];
  if (d > lim) {
    const k = lim / d;
    p = [hemi[bi] + (ax - hemi[bi]) * k, hemi[bi + 1] + (ay - hemi[bi + 1]) * k, hemi[bi + 2] + (az - hemi[bi + 2]) * k];
    pulled++;
  }
  pos.set(p, i * 3);
}

// Symmetrise: diffusion tractography has no direction, the small asymmetry in the file is numerical.
const rowPtr = new Uint32Array(n + 1);
const cols = [];
const ws = [];
const ls = [];
let wmax = 0;
for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) wmax = Math.max(wmax, (W[i][j] + W[j][i]) / 2);
for (let i = 0; i < n; i++) {
  for (let j = 0; j < n; j++) {
    const w = (W[i][j] + W[j][i]) / 2;
    if (w > 0 && i !== j) {
      cols.push(j);
      ws.push(w / wmax);
      ls.push((L[i][j] + L[j][i]) / 2);
    }
  }
  rowPtr[i + 1] = cols.length;
}
const nnz = cols.length;
const col = Uint16Array.from(cols);
const weight = Float32Array.from(ws);
const lengthMm = Float32Array.from(ls);
const parts = [rowPtr, col, weight, lengthMm].map((a) => Buffer.from(a.buffer));
// Pad the Uint16 block to 4 bytes so the Float32 views that follow are aligned.
const pad = (4 - (parts[1].length % 4)) % 4;
const bin = Buffer.concat([parts[0], parts[1], Buffer.alloc(pad), parts[2], parts[3]]);
writeFileSync(new URL('public/data/neuro/connectome.bin', root), bin);

const regions = [...new Set(labels)];
const meta = {
  name: 'Hagmann 998-region human structural connectome',
  nodes: n,
  nnz,
  layout: { rowPtr: [0, (n + 1) * 4], col: [(n + 1) * 4, nnz * 2], padding: pad, weight: [(n + 1) * 4 + nnz * 2 + pad, nnz * 4], lengthMm: [(n + 1) * 4 + nnz * 2 + pad + nnz * 4, nnz * 4] },
  weightNormalisation: `symmetrised, divided by the maximum (${wmax.toFixed(6)})`,
  sha256: createHash('sha256').update(bin).digest('hex'),
  labels,
  regions: regions.map((r) => ({ code: r, side: r[0] === 'l' ? 'left' : 'right', name: REGION_NAMES[r.slice(1)], lobe: LOBE[r.slice(1)] })),
  region: labels.map((l) => regions.indexOf(l)),
  positions: Array.from(pos, (v) => Math.round(v * 1e5) / 1e5),
  talairach: tal,
  registration: { cortexBox: bb, pulledToSurface: pulled, maxPullMm: 6 },
  source: {
    citation: 'Hagmann P, Cammoun L, Gigandet X, Meuli R, Honey CJ, Wedeen VJ, Sporns O. Mapping the structural core of human cerebral cortex. PLoS Biol 2008;6(7):e159. doi:10.1371/journal.pbio.0060159',
    distribution: 'tvb-data, connectivity_998.zip (The Virtual Brain project), https://github.com/the-virtual-brain/tvb-data',
    licence: 'tvb-data is distributed under GPL-3.0. This file is a derived data file shipped alongside the app, not linked into its code.',
  },
};
writeFileSync(new URL('public/data/neuro/connectome.json', root), JSON.stringify(meta));
console.log(`nodes ${n}, edges ${nnz}, pulled ${pulled}, bytes ${bin.length}`);
