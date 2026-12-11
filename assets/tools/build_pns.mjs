// Build the peripheral nervous system asset (anatomy.pns.glb) from Z-Anatomy NervousSystem100.fbx.
// Keeps every mesh under "Peripheral nervous system" (cranial nerves, brachial, lumbar and sacral plexuses,
// intercostal nerves, roots, cauda equina, spinal ganglia, sympathetic trunk), converts centimetres to metres
// (the FBX already uses the body frame of anatomy.body and anatomy.cns: +Y up, faces +Z, left is +x),
// welds, simplifies and meshopt-compresses, and writes one node per structure with extras {structure, group, side, source}.
//
// Usage: node assets/tools/build_pns.mjs <NervousSystem100.fbx> [out.glb]

import { readFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';

const root = new URL('../../', import.meta.url);
const req = createRequire(new URL('tools/gltf-transform/package.json', root));
const imp = async (m) => import(pathToFileURL(req.resolve(m)).href);
const { Document, NodeIO } = await imp('@gltf-transform/core');
const { ALL_EXTENSIONS, EXTMeshoptCompression } = await imp('@gltf-transform/extensions');
const { weld, simplify, reorder, quantize, dedup, prune } = await imp('@gltf-transform/functions');
const { MeshoptEncoder, MeshoptDecoder, MeshoptSimplifier } = await imp('meshoptimizer');

const fbxPath = process.argv[2];
const out = process.argv[3] ?? new URL('assets/optimised/anatomy.pns/anatomy.pns.glb', root).pathname;
globalThis.self = globalThis;
const buf = readFileSync(fbxPath);
const fbx = new FBXLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '');
fbx.updateMatrixWorld(true);

function groupOf(chain) {
  const c = chain.join('/');
  if (c.includes('Cranial_nervesg')) return 'cranial_nerves';
  if (c.includes('Autonomic')) return 'autonomic';
  if (c.includes('Brachial_plexusg')) return 'brachial_plexus';
  if (c.includes('Lumbar_plexusg') || c.includes('Lumbar_nervesg')) return 'lumbar_plexus';
  if (c.includes('Sacral_plexusg')) return 'sacral_plexus';
  if (c.includes('Thoracic_nervesg')) return 'thoracic_nerves';
  if (c.includes('Cervical_nervesg')) return 'cervical_nerves';
  if (c.includes('Gangliag')) return 'ganglia';
  return 'spinal_roots';
}

function clean(name) {
  let n = name;
  let side = '';
  const paren = /^(.*\))([lr])$/.exec(n);
  if (paren) {
    n = paren[1];
    side = paren[2];
  }
  n = n.replace(/[()]/g, '');
  const m = side ? null : /^(.*?)([lr])$/.exec(n);
  // Side suffix sits directly after the last word (e.g. Median_nervel); names without one keep none.
  if (m && /(nerve|nerves|branch|branches|plexus|root|cord|trunk|ganglion|division|muscle|forearm|foot|nervel|tympani|communicating)$/i.test(m[1])) {
    n = m[1];
    side = m[2];
  }
  return { structure: n.replace(/_/g, ' ').replace(/ (I|II|III|IV|V|VI|VII|VIII|IX|X|XI|XII)$/, ' ($1)').trim(), side };
}

const doc = new Document();
const buffer = doc.createBuffer();
const scene = doc.createScene('PNS');
const rootNode = doc.createNode('Peripheral nervous system');
scene.addChild(rootNode);
const groups = new Map();
const mats = new Map();
const PALETTE = {
  cranial_nerves: [0.93, 0.84, 0.55], autonomic: [0.78, 0.86, 0.62], brachial_plexus: [0.95, 0.86, 0.6],
  lumbar_plexus: [0.95, 0.86, 0.6], sacral_plexus: [0.95, 0.86, 0.6], thoracic_nerves: [0.92, 0.84, 0.6],
  cervical_nerves: [0.93, 0.84, 0.58], ganglia: [0.9, 0.78, 0.55], spinal_roots: [0.95, 0.86, 0.62],
};
let kept = 0;
const v = new THREE.Vector3();
fbx.traverse((o) => {
  if (!o.isMesh) return;
  const chain = [];
  for (let p = o.parent; p && p !== fbx; p = p.parent) chain.unshift(p.name);
  if (chain[0] !== 'Peripheral_nervous_systemg' || /j$/.test(o.name)) return;
  const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry;
  const p = g.attributes.position;
  const posArr = new Float32Array(p.count * 3);
  let cx = 0;
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld).multiplyScalar(0.01);
    posArr.set([v.x, v.y, v.z], i * 3);
    cx += v.x;
  }
  cx /= p.count;
  const group = groupOf(chain);
  let { structure, side } = clean(o.name);
  if (!side) side = Math.abs(cx) < 0.004 ? 'midline' : cx > 0 ? 'l' : 'r';
  const label = side === 'l' || side === 'r' ? `${structure}.${side}` : structure;
  if (!mats.has(group)) {
    const c = PALETTE[group];
    mats.set(group, doc.createMaterial(group).setBaseColorFactor([c[0], c[1], c[2], 1]).setRoughnessFactor(0.55).setMetallicFactor(0).setDoubleSided(true));
  }
  const prim = doc
    .createPrimitive()
    .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(posArr).setBuffer(buffer))
    .setMaterial(mats.get(group));
  const mesh = doc.createMesh(label).addPrimitive(prim);
  const node = doc.createNode(label).setMesh(mesh).setExtras({ structure, group, side: side === 'l' ? 'left' : side === 'r' ? 'right' : 'midline', source: o.name });
  if (!groups.has(group)) {
    const gn = doc.createNode(group);
    rootNode.addChild(gn);
    groups.set(group, gn);
  }
  groups.get(group).addChild(node);
  kept++;
});

await MeshoptSimplifier.ready;
await MeshoptEncoder.ready;
await doc.transform(
  weld(),
  simplify({ simplifier: MeshoptSimplifier, ratio: 0.12, error: 0.0004, lockBorder: false }),
  dedup(),
  prune(),
);
// Smooth normals after simplification.
for (const mesh of doc.getRoot().listMeshes()) {
  for (const prim of mesh.listPrimitives()) {
    const pos = prim.getAttribute('POSITION');
    const idx = prim.getIndices();
    const nrm = new Float32Array(pos.getCount() * 3);
    const a = [0, 0, 0], b = [0, 0, 0], c = [0, 0, 0];
    for (let i = 0; i < idx.getCount(); i += 3) {
      const ia = idx.getScalar(i), ib = idx.getScalar(i + 1), ic = idx.getScalar(i + 2);
      pos.getElement(ia, a); pos.getElement(ib, b); pos.getElement(ic, c);
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const wx = c[0] - a[0], wy = c[1] - a[1], wz = c[2] - a[2];
      const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
      for (const k of [ia, ib, ic]) { nrm[k * 3] += nx; nrm[k * 3 + 1] += ny; nrm[k * 3 + 2] += nz; }
    }
    for (let k = 0; k < nrm.length; k += 3) {
      const l = Math.hypot(nrm[k], nrm[k + 1], nrm[k + 2]) || 1;
      nrm[k] /= l; nrm[k + 1] /= l; nrm[k + 2] /= l;
    }
    prim.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(nrm).setBuffer(buffer));
  }
}
await doc.transform(reorder({ encoder: MeshoptEncoder }), quantize());
doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
let tris = 0;
for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) tris += p.getIndices().getCount() / 3;
mkdirSync(new URL('.', pathToFileURL(out)), { recursive: true });
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
await io.write(out, doc);
console.log(JSON.stringify({ structures: kept, triangles: tris, groups: [...groups.keys()], out }));
