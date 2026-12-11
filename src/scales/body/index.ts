// Body scale: the nervous system twin of the person the population model put in front of us.
//
// What is drawn, and from what:
//   - Skin as a thin rim of light, skull and spine as faint bone, so the nervous system reads first.
//   - Brain (Z-Anatomy CNS model) with the live activity of the virtual brain painted onto the cortex:
//     every cortical vertex takes the firing rate of its nearest node of the 998-region connectome.
//   - Regional damage from the West Nile link (anterior horn by side and cord segment, brainstem,
//     deep grey, cerebellum, cortex) as a warm tint whose strength is the lost fraction.
//   - Peripheral nerves (Z-Anatomy PNS model) carrying efferent impulses outward from the cord, slowed
//     down so they can be seen; a limb whose motor neurons are lost carries fewer and weaker impulses.
//   - In the network focus, the 998 nodes and the strongest tracts of the connectome.
// Everything the view shows comes from src/neuro (models) and src/neuro/subject.ts (which person).

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import type { FrameInfo, QualitySettings, View } from '../../render/engine';
import { FOV, bodyWeight, smoother } from '../../render/spine';
import { neuroClient, type ConnectomeJson } from '../../neuro/client';
import { neuroFocus, neuroState, IMPULSE_SLOWDOWN, NEURO_PARAMS, type NeuroFocus } from '../../neuro/subject';
import type { NeuroRegion } from '../../neuro/link';
import { panel, reducedMotion, theme } from '../../state/store';

export interface BodyViewOptions {
  renderer: THREE.WebGLRenderer;
  quality: QualitySettings;
  assetBase: string;
  dataBase?: string;
}

/** Cord segments by height in the atlas body (metres), from the vertebral levels of the same model.
 *  Cord segments sit above the vertebrae of the same name: C1 to C8 lie behind vertebrae C1 to C7,
 *  T1 to T12 behind T1 to T9, L1 to L5 behind T10 to T12 and the sacral segments in the conus at L1. */
export const CORD_LEVELS = { cervicalBottom: 1.445, thoracicBottom: 1.22, lumbarBottom: 1.12, conusBottom: 1.05 };

const PRESETS: Record<NeuroFocus, { target: [number, number, number]; dist: number; yaw: number; pitch: number }> = {
  body: { target: [0, 1.0, 0], dist: 2.5, yaw: 0.45, pitch: 0.08 },
  brain: { target: [0, 1.632, -0.008], dist: 0.44, yaw: 0.75, pitch: 0.22 },
  network: { target: [0, 1.638, -0.008], dist: 0.4, yaw: 0.55, pitch: 0.35 },
  spine: { target: [0, 1.3, -0.05], dist: 1.05, yaw: 2.55, pitch: 0.1 },
  nerve: { target: [0.2, 1.08, 0.0], dist: 0.78, yaw: 0.25, pitch: 0.05 },
};

const REGION_OF_GROUP: Record<string, NeuroRegion> = {
  basal_nuclei: 'deepGrey',
  diencephalon: 'deepGrey',
  hippocampus: 'cortex',
  brainstem: 'brainstem',
  cerebellum: 'cerebellum',
  white_matter: 'whiteMatter',
};

/** Colours of tissue and signals. Tissue colours are physical; the two signal colours are the
 *  interface accent (activity) and the infectious state colour (damage). */
const COLOURS = {
  cortex: new THREE.Color('#b79a97'),
  deepGrey: new THREE.Color('#a58f8f'),
  brainstem: new THREE.Color('#c2aca6'),
  cerebellum: new THREE.Color('#a88f92'),
  whiteMatter: new THREE.Color('#d8cfc8'),
  cord: new THREE.Color('#d5c9c0'),
  nerve: new THREE.Color('#e3dcc6'),
  bone: new THREE.Color('#c9ccc6'),
  vessel: new THREE.Color('#7e2a32'),
  ventricle: new THREE.Color('#6fb8b1'),
  activity: new THREE.Color('#7fe0d8'),
  damage: new THREE.Color('#e8336f'),
};

interface Extras {
  group?: string;
  side?: 'left' | 'right' | 'midline';
  structure?: string;
}

type Uniform<T> = { value: T };

/** Shared uniforms for every injected shader. */
interface SharedUniforms {
  uTime: Uniform<number>;
  uActivityTex: Uniform<THREE.DataTexture>;
  uActivityOn: Uniform<number>;
  uDamage: Uniform<number>;
  uHornL: Uniform<THREE.Vector4>;
  uHornR: Uniform<THREE.Vector4>;
  uLevels: Uniform<THREE.Vector4>;
  uImpulse: Uniform<THREE.Vector4>;
  uImpulseSpeed: Uniform<number>;
  uActivityColour: Uniform<THREE.Color>;
  uDamageColour: Uniform<THREE.Color>;
}

function patch(material: THREE.MeshPhysicalMaterial, U: SharedUniforms, kind: 'cortex' | 'tissue' | 'cord' | 'nerve', regionDamage?: Uniform<number>) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, U);
    if (regionDamage) shader.uniforms.uRegionDamage = regionDamage;
    const head = `
      uniform float uTime;
      uniform sampler2D uActivityTex;
      uniform float uActivityOn;
      uniform float uDamage;
      uniform vec4 uHornL;
      uniform vec4 uHornR;
      uniform vec4 uLevels;
      uniform vec4 uImpulse;
      uniform float uImpulseSpeed;
      uniform vec3 uActivityColour;
      uniform vec3 uDamageColour;
      uniform float uRegionDamage;
      varying vec3 vWorldPos;
      varying float vNode;
      varying float vDist;
      varying float vSideLimb;
    `;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         attribute float nodeIndex;
         attribute float pathDist;
         attribute float sideLimb;
         varying vec3 vWorldPos;
         varying float vNode;
         varying float vDist;
         varying float vSideLimb;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
         vWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
         vNode = ${kind === 'cortex' ? 'nodeIndex' : '-1.0'};
         vDist = ${kind === 'nerve' ? 'pathDist' : '0.0'};
         vSideLimb = ${kind === 'nerve' ? 'sideLimb' : '0.0'};`,
      );
    let body = '';
    if (kind === 'cortex') {
      body = `
        vec2 act = texture2D(uActivityTex, vec2((vNode + 0.5) / ${NEURO_N}.0, 0.5)).rg;
        float a = smoothstep(0.08, 0.92, act.r) * uActivityOn;
        totalEmissiveRadiance += uActivityColour * a * a * 0.9;
        diffuseColor.rgb = mix(diffuseColor.rgb, uDamageColour * 0.75, clamp(uRegionDamage * 1.6, 0.0, 0.85) * uDamage);
      `;
    } else if (kind === 'tissue') {
      body = `
        diffuseColor.rgb = mix(diffuseColor.rgb, uDamageColour * 0.75, clamp(uRegionDamage * 1.6, 0.0, 0.85) * uDamage);
        totalEmissiveRadiance += uDamageColour * 0.25 * clamp(uRegionDamage * 1.6 - 0.2, 0.0, 1.0) * uDamage;
      `;
    } else if (kind === 'cord') {
      body = `
        float y = vWorldPos.y;
        vec4 horn = vWorldPos.x >= 0.0 ? uHornL : uHornR;
        float loss = y > uLevels.x ? horn.x : (y > uLevels.y ? horn.y : (y > uLevels.z ? horn.z : horn.w));
        float l = clamp(loss * 1.3, 0.0, 0.9) * uDamage;
        diffuseColor.rgb = mix(diffuseColor.rgb, uDamageColour * 0.8, l);
        totalEmissiveRadiance += uDamageColour * 0.35 * l;
      `;
    } else if (kind === 'nerve') {
      body = `
        // Impulses travel outward from the cord. uImpulse holds the strength for the left arm,
        // right arm, left leg and right leg (1 healthy, 0 no surviving motor neurons).
        int sl = int(vSideLimb + 0.5);
        float strength = sl == 1 ? uImpulse.x : sl == 2 ? uImpulse.y : sl == 3 ? uImpulse.z : sl == 4 ? uImpulse.w : 1.0;
        float phase = vDist * 9.0 - uTime * uImpulseSpeed * 9.0;
        float band = pow(max(0.0, sin(phase * 6.2831853)), 18.0);
        totalEmissiveRadiance += uActivityColour * band * strength * 1.4 * uActivityOn;
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.45, 1.0 - strength);
      `;
    }
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${head}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${body}`);
  };
  material.customProgramCacheKey = () => `neuro-${kind}`;
}

const NEURO_N = 998;

/** Nearest connectome node of every vertex, through a uniform grid (cell 12 mm). */
function nearestNodes(geom: THREE.BufferGeometry, world: THREE.Matrix4, nodes: Float32Array): Float32Array {
  const pos = geom.getAttribute('position') as THREE.BufferAttribute;
  const n = nodes.length / 3;
  const cell = 0.012;
  const grid = new Map<string, number[]>();
  const key = (x: number, y: number, z: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
  for (let i = 0; i < n; i++) {
    const k = key(nodes[i * 3], nodes[i * 3 + 1], nodes[i * 3 + 2]);
    let a = grid.get(k);
    if (!a) grid.set(k, (a = []));
    a.push(i);
  }
  const out = new Float32Array(pos.count);
  const v = new THREE.Vector3();
  for (let j = 0; j < pos.count; j++) {
    v.fromBufferAttribute(pos, j).applyMatrix4(world);
    const cx = Math.floor(v.x / cell),
      cy = Math.floor(v.y / cell),
      cz = Math.floor(v.z / cell);
    let best = -1,
      bestD = Infinity;
    for (let r = 1; r <= 3 && best < 0; r++) {
      for (let dx = -r; dx <= r; dx++)
        for (let dy = -r; dy <= r; dy++)
          for (let dz = -r; dz <= r; dz++) {
            const a = grid.get(`${cx + dx},${cy + dy},${cz + dz}`);
            if (!a) continue;
            for (const i of a) {
              const ddx = nodes[i * 3] - v.x,
                ddy = nodes[i * 3 + 1] - v.y,
                ddz = nodes[i * 3 + 2] - v.z;
              const d = ddx * ddx + ddy * ddy + ddz * ddz;
              if (d < bestD) {
                bestD = d;
                best = i;
              }
            }
          }
    }
    out[j] = Math.max(0, best);
  }
  return out;
}

/** Where impulses of a nerve start, and which limb it serves (1 left arm, 2 right arm, 3 left leg, 4 right leg, 0 other). */
function nerveOrigin(group: string, side: string | undefined, centre: THREE.Vector3): { origin: THREE.Vector3; limb: number } {
  const sx = side === 'left' ? 1 : side === 'right' ? -1 : 0;
  switch (group) {
    case 'brachial_plexus':
      return { origin: new THREE.Vector3(0.012 * sx, 1.47, -0.045), limb: side === 'left' ? 1 : 2 };
    case 'lumbar_plexus':
    case 'sacral_plexus':
      return { origin: new THREE.Vector3(0.01 * sx, 1.09, -0.055), limb: side === 'left' ? 3 : 4 };
    case 'cranial_nerves':
      return { origin: new THREE.Vector3(0, 1.585, -0.012), limb: 0 };
    default:
      // Segmental nerves, roots, ganglia and autonomic chains: start at the cord at their own height.
      return { origin: new THREE.Vector3(0, centre.y, -0.05), limb: 0 };
  }
}

export async function createBodyView(opts: BodyViewOptions): Promise<View & Record<string, unknown>> {
  const { renderer, assetBase } = opts;
  const dataBase = opts.dataBase ?? './data';
  renderer.localClippingEnabled = true;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 16 / 9, 0.005, 60);
  const bg = new THREE.Color();
  scene.background = bg;

  // Studio light: an HDRI for reflections plus a soft key and rim so tissue has form.
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envPromise = new HDRLoader()
    .loadAsync(`${assetBase}/env.hdri.studio_dark/studio_small_03_2k.hdr`)
    .then((hdr) => {
      const env = pmrem.fromEquirectangular(hdr).texture;
      hdr.dispose();
      scene.environment = env;
      scene.environmentIntensity = 0.55;
    })
    .catch((e) => console.warn('Body HDRI not available', e));
  const key = new THREE.DirectionalLight('#f4f1ec', 2.2);
  key.position.set(1.4, 3.2, 2.4);
  const rim = new THREE.DirectionalLight('#bfe9e4', 1.4);
  rim.position.set(-2.0, 2.0, -2.6);
  const fill = new THREE.HemisphereLight('#dfe8e4', '#1a2224', 0.35);
  scene.add(key, rim, fill);

  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const client = neuroClient();
  const [bodyGltf, cnsGltf, pnsGltf, connectome] = await Promise.all([
    loader.loadAsync(`${assetBase}/anatomy.body/anatomy.body.glb`),
    loader.loadAsync(`${assetBase}/anatomy.cns/anatomy.cns.glb`),
    loader.loadAsync(`${assetBase}/anatomy.pns/anatomy.pns.glb`),
    client.init(dataBase).catch((e) => {
      console.warn('Virtual brain not available', e);
      return null as ConnectomeJson | null;
    }),
    envPromise,
  ]);

  const activityData = new Float32Array(NEURO_N * 4);
  const activityTex = new THREE.DataTexture(activityData, NEURO_N, 1, THREE.RGBAFormat, THREE.FloatType);
  activityTex.minFilter = activityTex.magFilter = THREE.NearestFilter;
  activityTex.needsUpdate = true;

  const U: SharedUniforms = {
    uTime: { value: 0 },
    uActivityTex: { value: activityTex },
    uActivityOn: { value: 1 },
    uDamage: { value: 1 },
    uHornL: { value: new THREE.Vector4() },
    uHornR: { value: new THREE.Vector4() },
    uLevels: { value: new THREE.Vector4(CORD_LEVELS.cervicalBottom, CORD_LEVELS.thoracicBottom, CORD_LEVELS.lumbarBottom, CORD_LEVELS.conusBottom) },
    uImpulse: { value: new THREE.Vector4(1, 1, 1, 1) },
    uImpulseSpeed: { value: 0.25 },
    uActivityColour: { value: COLOURS.activity.clone() },
    uDamageColour: { value: COLOURS.damage.clone() },
  };
  const regionDamage: Record<NeuroRegion, Uniform<number>> = {
    anteriorHorn: { value: 0 },
    brainstem: { value: 0 },
    deepGrey: { value: 0 },
    cerebellum: { value: 0 },
    cortex: { value: 0 },
    whiteMatter: { value: 0 },
  };

  // Clipping plane that opens the skull and scalp from above in the brain focus.
  const skullCut = new THREE.Plane(new THREE.Vector3(0, -1, 0), 10);

  // Skin: a rim of light that shows the outline of the body without hiding what is inside.
  const skinMat = new THREE.ShaderMaterial({
    uniforms: { uColour: { value: new THREE.Color('#9fd9d2') }, uStrength: { value: 0.55 } },
    vertexShader: /* glsl */ `
      varying vec3 vN; varying vec3 vV;
      #include <clipping_planes_pars_vertex>
      void main() {
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal); vV = normalize(-mvPosition.xyz);
        #include <clipping_planes_vertex>
        gl_Position = projectionMatrix * mvPosition;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColour; uniform float uStrength;
      varying vec3 vN; varying vec3 vV;
      #include <clipping_planes_pars_fragment>
      void main() {
        #include <clipping_planes_fragment>
        float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 3.0);
        gl_FragColor = vec4(uColour * f * uStrength, f * uStrength);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    clipping: true,
    clippingPlanes: [skullCut],
  });
  const boneMat = new THREE.MeshPhysicalMaterial({
    color: COLOURS.bone,
    roughness: 0.55,
    metalness: 0,
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
    clippingPlanes: [skullCut],
  });

  const tissue = (colour: THREE.Color, opts: Partial<THREE.MeshPhysicalMaterialParameters> = {}) =>
    new THREE.MeshPhysicalMaterial({
      color: colour,
      roughness: 0.42,
      metalness: 0,
      clearcoat: 0.55,
      clearcoatRoughness: 0.32,
      sheen: 0.35,
      sheenRoughness: 0.6,
      sheenColor: new THREE.Color('#f2d8d4'),
      ...opts,
    });

  const cortexMat = tissue(COLOURS.cortex, { transparent: true, opacity: 1 });
  patch(cortexMat, U, 'cortex', regionDamage.cortex);
  const regionMats = new Map<NeuroRegion, THREE.MeshPhysicalMaterial>();
  for (const r of ['deepGrey', 'brainstem', 'cerebellum', 'whiteMatter'] as NeuroRegion[]) {
    const m = tissue(COLOURS[r as 'deepGrey'] ?? COLOURS.cortex);
    patch(m, U, 'tissue', regionDamage[r]);
    regionMats.set(r, m);
  }
  const cordMat = tissue(COLOURS.cord);
  patch(cordMat, U, 'cord');
  const nerveMat = tissue(COLOURS.nerve, { roughness: 0.5, clearcoat: 0.3, sheen: 0.2 });
  patch(nerveMat, U, 'nerve');
  const vesselMat = tissue(COLOURS.vessel, { transparent: true, opacity: 0.0, depthWrite: false });
  const ventricleMat = tissue(COLOURS.ventricle, { transparent: true, opacity: 0.0, depthWrite: false, roughness: 0.15 });

  const cortexMeshes: THREE.Mesh[] = [];
  const nodePositions = connectome ? new Float32Array(connectome.positions) : null;

  const root = new THREE.Group();
  scene.add(root);

  const adopt = (gltf: { scene: THREE.Group }) => {
    gltf.scene.updateMatrixWorld(true);
    const meshes: THREE.Mesh[] = [];
    gltf.scene.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
    });
    for (const m of meshes) {
      const ex = ((m.userData as Extras).group ? (m.userData as Extras) : (m.parent?.userData as Extras)) ?? {};
      const group = ex.group ?? '';
      const geom = m.geometry;
      if (!geom.getAttribute('normal')) geom.computeVertexNormals();
      if (group === 'skin') m.material = skinMat;
      else if (group === 'skull' || group === 'teeth' || group === 'vertebral_column') m.material = boneMat;
      else if (group.startsWith('cortex')) {
        m.material = cortexMat;
        cortexMeshes.push(m);
      } else if (group in REGION_OF_GROUP) m.material = regionMats.get(REGION_OF_GROUP[group]) ?? cortexMat;
      else if (group === 'spinal_cord') m.material = cordMat;
      else if (group === 'arteries' || group === 'dural_sinuses') m.material = vesselMat;
      else if (group === 'ventricles') m.material = ventricleMat;
      else if (group === 'meninges') m.visible = false;
      else m.material = nerveMat; // cranial nerves and every PNS group
      // Attributes the injected shaders read (zero where unused).
      const count = (geom.getAttribute('position') as THREE.BufferAttribute).count;
      if (!geom.getAttribute('nodeIndex')) geom.setAttribute('nodeIndex', new THREE.BufferAttribute(new Float32Array(count), 1));
      if (m.material === nerveMat) {
        geom.computeBoundingBox();
        const centre = geom.boundingBox!.getCenter(new THREE.Vector3()).applyMatrix4(m.matrixWorld);
        const { origin, limb } = nerveOrigin(group, ex.side, centre);
        const pos = geom.getAttribute('position') as THREE.BufferAttribute;
        const dist = new Float32Array(count);
        const v = new THREE.Vector3();
        for (let j = 0; j < count; j++) dist[j] = v.fromBufferAttribute(pos, j).applyMatrix4(m.matrixWorld).distanceTo(origin);
        geom.setAttribute('pathDist', new THREE.BufferAttribute(dist, 1));
        geom.setAttribute('sideLimb', new THREE.BufferAttribute(new Float32Array(count).fill(limb), 1));
      } else {
        geom.setAttribute('pathDist', new THREE.BufferAttribute(new Float32Array(count), 1));
        geom.setAttribute('sideLimb', new THREE.BufferAttribute(new Float32Array(count), 1));
      }
      m.frustumCulled = true;
    }
    root.add(gltf.scene);
  };
  adopt(bodyGltf);
  adopt(cnsGltf);
  adopt(pnsGltf);

  // Paint the connectome onto the cortex: nearest node per vertex, computed once.
  if (nodePositions) {
    for (const m of cortexMeshes) m.geometry.setAttribute('nodeIndex', new THREE.BufferAttribute(nearestNodes(m.geometry, m.matrixWorld, nodePositions), 1));
  }

  // Network focus: the 998 nodes and the strongest tracts.
  const network = new THREE.Group();
  network.visible = false;
  let nodeMesh: THREE.InstancedMesh | null = null;
  if (connectome && nodePositions) {
    const sphere = new THREE.SphereGeometry(0.0016, 12, 8);
    const nodeMat = new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false });
    nodeMesh = new THREE.InstancedMesh(sphere, nodeMat, connectome.nodes);
    const mtx = new THREE.Matrix4();
    for (let i = 0; i < connectome.nodes; i++) {
      mtx.makeTranslation(nodePositions[i * 3], nodePositions[i * 3 + 1], nodePositions[i * 3 + 2]);
      nodeMesh.setMatrixAt(i, mtx);
      nodeMesh.setColorAt(i, COLOURS.activity);
    }
    network.add(nodeMesh);
    const c = client;
    void (async () => {
      // Edges come from the binary already parsed in the worker; read it again here for the lines.
      const buf = await fetch(`${dataBase}/neuro/connectome.bin`).then((r) => r.arrayBuffer());
      const { parseConnectome } = await import('../../neuro/connectome');
      const conn = parseConnectome(connectome, buf);
      const edges: { i: number; j: number; w: number }[] = [];
      for (let i = 0; i < conn.n; i++)
        for (let k = conn.rowPtr[i]; k < conn.rowPtr[i + 1]; k++) {
          const j = conn.col[k];
          if (j > i) edges.push({ i, j, w: conn.weight[k] });
        }
      edges.sort((a, b) => b.w - a.w);
      const top = edges.slice(0, 2600);
      const pos = new Float32Array(top.length * 6);
      const col = new Float32Array(top.length * 6);
      const wMax = top[0]?.w ?? 1;
      top.forEach((e, k) => {
        for (let d = 0; d < 3; d++) {
          pos[k * 6 + d] = nodePositions[e.i * 3 + d];
          pos[k * 6 + 3 + d] = nodePositions[e.j * 3 + d];
        }
        const s = 0.25 + 0.75 * Math.sqrt(e.w / wMax);
        for (let d = 0; d < 2; d++) {
          col[k * 6 + d * 3] = COLOURS.activity.r * s;
          col[k * 6 + d * 3 + 1] = COLOURS.activity.g * s;
          col[k * 6 + d * 3 + 2] = COLOURS.activity.b * s;
        }
      });
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      const lines = new THREE.LineSegments(
        g,
        new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.32, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
      );
      network.add(lines);
      void c;
    })().catch((e) => console.warn('Connectome edges not drawn', e));
  }
  scene.add(network);

  // EEG electrodes on the scalp.
  const electrodes = new THREE.Group();
  if (client.electrodes) {
    const g = new THREE.CylinderGeometry(0.0045, 0.0045, 0.0015, 20);
    const mat = new THREE.MeshPhysicalMaterial({ color: '#d9dedb', metalness: 0.9, roughness: 0.25 });
    const centre = new THREE.Vector3(0, 1.62, -0.01);
    for (let e = 0; e < client.electrodes.length / 3; e++) {
      const p = new THREE.Vector3(client.electrodes[e * 3], client.electrodes[e * 3 + 1], client.electrodes[e * 3 + 2]);
      const m = new THREE.Mesh(g, mat);
      m.position.copy(p);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), p.clone().sub(centre).normalize());
      electrodes.add(m);
    }
  }
  electrodes.visible = false;
  scene.add(electrodes);

  // Camera rig with user orbit on top of the preset.
  const rig = { target: new THREE.Vector3(0, 1, 0), dist: 2.5, yaw: 0.45, pitch: 0.08 };
  const user = { yaw: 0, pitch: 0, zoom: 1 };
  let dragging = false;
  let lastX = 0,
    lastY = 0;
  let weightNow = 0;
  const el = renderer.domElement;
  el.addEventListener('pointerdown', (e) => {
    if (weightNow < 0.5) return;
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
  });
  window.addEventListener('pointerup', () => (dragging = false));
  window.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    user.yaw -= (e.clientX - lastX) * 0.006;
    user.pitch = Math.max(-1.1, Math.min(1.2, user.pitch + (e.clientY - lastY) * 0.004));
    lastX = e.clientX;
    lastY = e.clientY;
  });
  el.addEventListener(
    'wheel',
    (e) => {
      if (weightNow < 0.5) return;
      user.zoom = Math.max(0.35, Math.min(2.2, user.zoom * Math.exp(e.deltaY * 0.0012)));
    },
    { passive: true },
  );
  let lastFocus: NeuroFocus = neuroFocus.value;

  let skinOpacity = 1;
  let boneOpacity = 0.16;
  let cortexOpacity = 1;
  let cut = 10;

  const view: View & Record<string, unknown> = {
    id: 'body',
    scene,
    camera,
    weight: bodyWeight,
    focus() {
      return { distance: rig.dist * user.zoom, range: rig.dist * user.zoom * 0.6, bokeh: 1.6 };
    },
    update(f: FrameInfo) {
      weightNow = bodyWeight(f.z);
      const st = neuroState.value;
      const focus = neuroFocus.value;
      if (focus !== lastFocus) {
        lastFocus = focus;
        user.yaw = 0;
        user.pitch = 0;
        user.zoom = 1;
      }
      // Preset for the focus; the nerve focus follows the side the nerve study is done on.
      const pre = PRESETS[focus];
      const tgt = new THREE.Vector3(...pre.target);
      let yaw = pre.yaw;
      if (focus === 'nerve') {
        const sx = st.ncsSide === 'left' ? 1 : -1;
        tgt.x = 0.2 * sx;
        yaw = 0.25 * sx;
      }
      const k = reducedMotion.value ? 1 : 1 - Math.exp(-f.dt * 3.2);
      rig.target.lerp(tgt, k);
      rig.dist += (pre.dist - rig.dist) * k;
      rig.yaw += (yaw - rig.yaw) * k;
      rig.pitch += (pre.pitch - rig.pitch) * k;
      // Arrival from the individual scale: start wide and settle onto the preset.
      const arrive = smoother(Math.min(1, Math.max(0, (f.z - 3.55) / 0.45)));
      const d = rig.dist * user.zoom * (1 + 2.2 * (1 - arrive));
      const yawT = rig.yaw + user.yaw + (1 - arrive) * 0.6 + (reducedMotion.value ? 0 : f.time * 0.015);
      const pitchT = rig.pitch + user.pitch;
      camera.position.set(
        rig.target.x + d * Math.cos(pitchT) * Math.sin(yawT),
        rig.target.y + d * Math.sin(pitchT),
        rig.target.z + d * Math.cos(pitchT) * Math.cos(yawT),
      );
      camera.lookAt(rig.target);
      camera.near = Math.max(0.002, d * 0.02);
      camera.updateProjectionMatrix();

      // Layer visibility per focus, eased.
      const wantSkin = focus === 'body' || focus === 'nerve' ? 1 : focus === 'spine' ? 0.6 : 0.25;
      const wantBone = focus === 'brain' || focus === 'network' ? 0.1 : focus === 'spine' ? 0.22 : 0.12;
      const wantCortex = focus === 'network' ? 0.14 : 1;
      const wantCut = focus === 'brain' || focus === 'network' ? 1.655 : 10;
      skinOpacity += (wantSkin - skinOpacity) * k;
      boneOpacity += (wantBone - boneOpacity) * k;
      cortexOpacity += (wantCortex - cortexOpacity) * k;
      cut += (wantCut - cut) * k;
      skinMat.uniforms.uStrength.value = 0.55 * skinOpacity;
      boneMat.opacity = boneOpacity;
      cortexMat.opacity = cortexOpacity;
      cortexMat.transparent = cortexOpacity < 0.99;
      cortexMat.depthWrite = cortexOpacity > 0.5;
      skullCut.constant = cut;
      vesselMat.opacity = focus === 'brain' ? 0.55 : 0;
      vesselMat.visible = focus === 'brain';
      ventricleMat.opacity = focus === 'network' ? 0.35 : 0;
      ventricleMat.visible = focus === 'network';
      network.visible = focus === 'network';
      electrodes.visible = focus === 'brain' || focus === 'network';

      // Damage and impulses from the nervous system state.
      for (const r of Object.keys(regionDamage) as NeuroRegion[]) regionDamage[r].value = st.regionalLoss[r] + 0.25 * st.inflammation * (NEURO_PARAMS.link.tropism[r] ?? 0);
      const h = st.hornLoss;
      U.uHornL.value.set(h.left.cervical, h.left.thoracic, h.left.lumbar, h.left.sacral);
      U.uHornR.value.set(h.right.cervical, h.right.thoracic, h.right.lumbar, h.right.sacral);
      U.uImpulse.value.set(1 - h.left.cervical, 1 - h.right.cervical, 1 - h.left.lumbar, 1 - h.right.lumbar);
      // A 50 m/s motor axon shown IMPULSE_SLOWDOWN times slower.
      U.uImpulseSpeed.value = 50 / IMPULSE_SLOWDOWN;
      U.uTime.value = reducedMotion.value ? 0 : f.time;
      U.uActivityOn.value = reducedMotion.value ? 0.6 : 1;

      // Live brain: run the worker only while someone can see it.
      const visible = weightNow > 0.01;
      client.setRunning(visible || panel.value === 'neurolab');
      client.modulate(st.brain);
      const act = client.activity;
      if (act.length === NEURO_N) {
        for (let i = 0; i < NEURO_N; i++) activityData[i * 4] = act[i];
        activityTex.needsUpdate = true;
        if (nodeMesh && network.visible) {
          const c = new THREE.Color();
          for (let i = 0; i < NEURO_N; i++) {
            const a = Math.min(1, Math.max(0, (act[i] - 0.08) / 0.84));
            c.copy(COLOURS.activity).multiplyScalar(0.25 + 1.6 * a * a);
            nodeMesh.setColorAt(i, c);
          }
          if (nodeMesh.instanceColor) nodeMesh.instanceColor.needsUpdate = true;
        }
      }
      bg.set(theme.value === 'bright' ? '#1a2a2c' : theme.value === 'contrast' ? '#000000' : '#0a1517');
    },
    resize(w: number, h: number) {
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    },
  };
  return view;
}
