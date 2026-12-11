// Decode an optimised GLB (EXT_meshopt_compression, KHR_mesh_quantization,
// KHR_texture_basisu / KTX2) into a plain GLB with PNG textures, so Blender
// can import and render exactly what the web app will receive.
// KTX2 is transcoded with the KTX-Software `ktx extract --transcode rgba8` tool.
//
// Usage: node assets/tools/decode_preview.mjs <in.glb> <out.glb>
// (resolves @gltf-transform from tools/gltf-transform/node_modules)
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const gt = path.resolve(here, '..', '..', 'tools', 'gltf-transform');
const req = createRequire(path.join(gt, 'package.json'));
const imp = (m) => import(pathToFileURL(req.resolve(m)).href);
const { NodeIO } = await imp('@gltf-transform/core');
const { ALL_EXTENSIONS } = await imp('@gltf-transform/extensions');
const { dequantize } = await imp('@gltf-transform/functions');
const { MeshoptDecoder } = await imp('meshoptimizer');

const ktxBin = process.env.KTX_BIN || path.join(os.homedir(), '.sentinel-tools', 'ktx-4.4.2', 'bin');
const [inp, out] = process.argv.slice(2);
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(inp);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ktxdec_'));
let i = 0;
for (const tex of doc.getRoot().listTextures()) {
  if (tex.getMimeType() !== 'image/ktx2') continue;
  const a = path.join(tmp, `t${i}.ktx2`);
  const b = path.join(tmp, `t${i}.png`);
  i++;
  fs.writeFileSync(a, tex.getImage());
  execFileSync(path.join(ktxBin, 'ktx'), ['extract', '--transcode', 'rgba8', a, b]);
  tex.setImage(fs.readFileSync(b)).setMimeType('image/png');
  if (tex.getURI()) tex.setURI(tex.getURI().replace(/\.ktx2$/, '.png'));
}
for (const ext of doc.getRoot().listExtensionsUsed()) {
  if (['KHR_texture_basisu', 'EXT_meshopt_compression', 'EXT_meshopt_compression'].includes(ext.extensionName)) ext.dispose();
}
await doc.transform(dequantize());
for (const ext of doc.getRoot().listExtensionsUsed()) {
  if (ext.extensionName === 'KHR_mesh_quantization') ext.dispose();
}
await io.write(out, doc);
fs.rmSync(tmp, { recursive: true, force: true });
console.log('decoded', out, i, 'ktx2 textures');
