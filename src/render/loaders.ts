// One glTF loader for the whole app: Meshopt geometry and Basis Universal (KTX2) textures.

import type * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

let loader: GLTFLoader | null = null;

/** Shared loader. The Basis transcoder ships in public/basis (copied from three r187, Apache 2.0). */
export function gltfLoader(renderer: THREE.WebGLRenderer): GLTFLoader {
  if (loader) return loader;
  const ktx2 = new KTX2Loader().setTranscoderPath('./basis/').detectSupport(renderer);
  loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).setKTX2Loader(ktx2);
  return loader;
}
