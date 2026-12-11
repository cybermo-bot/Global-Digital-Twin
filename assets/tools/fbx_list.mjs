// List the objects in a Z-Anatomy FBX (names, vertex counts, bounding boxes) using three.js FBXLoader in Node.
// Usage: node assets/tools/fbx_list.mjs <file.fbx>
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
globalThis.self = globalThis;
const buf = readFileSync(process.argv[2]);
const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
const root = new FBXLoader().parse(ab, '');
root.updateMatrixWorld(true);
const rows = [];
root.traverse((o) => {
  if (o.isMesh) {
    const b = new THREE.Box3().setFromObject(o);
    rows.push([o.name, o.parent?.name, o.geometry.attributes.position.count, b.min.toArray().map((v) => v.toFixed(1)).join(','), b.max.toArray().map((v) => v.toFixed(1)).join(',')]);
  }
});
for (const r of rows) console.log(r.join(' | '));
console.error('meshes', rows.length);
