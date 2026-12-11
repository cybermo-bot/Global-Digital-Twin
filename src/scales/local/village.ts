// The village patch (Raoued, 3 km square): the 5 m terrain, the Sentinel-2 scene, water and wetland,
// roads and building shadows baked once into a mask, and every mapped OpenStreetMap building extruded.
//
// OSM gives footprints but no heights here (0 of 1425 buildings carry levels), so heights are ASSUMED:
// a seeded draw per building (55% one storey, 35% two, 10% three; footprints over 1000 m2 one tall
// storey), flat roofs with a low parapet as is usual in the Tunis plain. Wall colours are an ASSUMED
// mix of whitewash, sand render, bare concrete and unfinished hollow brick. Road widths per OSM class
// are ASSUMED. All of this is display only and listed in DECISIONS.md.

import * as THREE from 'three';
import { LOCAL_GLSL, LOCAL_UNIFORMS, SUN_DIR, decodeTerrarium, hash01, heightTexture, loadColourTexture, loadPixels, localBox, sampleGrid } from './common';
import { lonLatToLocal } from '../../render/spine';

type Ring = [number, number][];
interface Feature<G> {
  properties: Record<string, unknown>;
  geometry: G;
}
interface FC<G> {
  features: Feature<G>[];
}

export interface Building {
  cx: number;
  cz: number;
  /** Ground height under the building (metres). */
  base: number;
  height: number;
  areaM2: number;
  /** Outer ring in local metres. */
  ring: [number, number][];
}

export interface Village {
  group: THREE.Group;
  bounds: ReturnType<typeof localBox>;
  buildings: Building[];
  /** Farmyards and stables: polygons in local metres. */
  yards: [number, number][][];
  /** Wetland polygons in local metres. */
  wetlands: [number, number][][];
  /** Canal and drain lines in local metres. */
  waterways: [number, number][][];
  /** Ground height (metres, no exaggeration) at a local point inside the patch. */
  groundAt(x: number, z: number): number;
  /** Is the point inside the patch. */
  contains(x: number, z: number): boolean;
  setDetail(on: boolean): void;
}

export interface VillageOptions {
  dataBase: string;
  renderer: THREE.WebGLRenderer;
  /** Size of the baked road and shadow mask in pixels. */
  maskSize: number;
}

/** ASSUMED carriageway widths (metres) by OSM highway class. */
const ROAD_WIDTH: Record<string, number> = {
  secondary: 9,
  tertiary: 7,
  tertiary_link: 6,
  unclassified: 5,
  residential: 5,
  service: 3.5,
  track: 3,
  path: 1.5,
  footway: 1.5,
};
const UNPAVED = new Set(['track', 'path', 'footway']);

const STOREY = 3.3;
const PARAPET = 0.7;

function buildingHeight(i: number, area: number): number {
  if (area > 1000) return 7;
  const u = hash01(i, 11);
  const storeys = u < 0.55 ? 1 : u < 0.9 ? 2 : 3;
  return storeys * STOREY + 0.2 * hash01(i, 12);
}

/** Wall colours (linear RGB from sRGB hex) and their ASSUMED shares. */
const WALLS: [string, number][] = [
  ['#ece9e1', 0.32],
  ['#e4ddcc', 0.18],
  ['#d9c7a3', 0.14],
  ['#c8a679', 0.06],
  ['#aaa69d', 0.15],
  ['#b27c5b', 0.15],
];
function wallColour(i: number): THREE.Color {
  const u = hash01(i, 21);
  let acc = 0;
  for (const [hex, w] of WALLS) {
    acc += w;
    if (u <= acc) return new THREE.Color(hex);
  }
  return new THREE.Color(WALLS[0][0]);
}

export async function createVillage(opt: VillageOptions): Promise<Village> {
  const { dataBase, renderer } = opt;
  const meta = await fetch(`${dataBase}/village/meta.json`).then((r) => r.json());
  const get = <G>(name: string) => fetch(`${dataBase}/village/${name}.geojson`).then((r) => r.json() as Promise<FC<G>>);
  const [hm, mask, imagery, buildingsFc, roadsFc, waterFc, stablesFc, landuseFc] = await Promise.all([
    loadPixels(`${dataBase}/village/heightmap.png`),
    loadPixels(`${dataBase}/village/watermask.png`),
    loadColourTexture(`${dataBase}/village/s2_village.jpg`, renderer),
    get<{ type: 'Polygon'; coordinates: Ring[] }>('buildings'),
    get<{ type: 'LineString'; coordinates: Ring }>('roads'),
    get<{ type: 'Polygon' | 'LineString'; coordinates: Ring[] | Ring }>('water'),
    get<{ type: 'Polygon'; coordinates: Ring[] }>('stables'),
    get<{ type: 'Polygon'; coordinates: Ring[] }>('landuse'),
  ]);
  const box = localBox(meta.bbox);
  const W = hm.width;
  const H = hm.height;
  const elev = decodeTerrarium(hm);
  const toLocal = (r: Ring) => r.map(([lon, lat]) => {
    const p = lonLatToLocal(lon, lat);
    return [p.x, p.z] as [number, number];
  });
  const groundAt = (x: number, z: number) =>
    Math.max(0, sampleGrid(elev, W, H, ((x - box.x0) / (box.x1 - box.x0)) * W - 0.5, ((z - box.z0) / (box.z1 - box.z0)) * H - 0.5));
  const contains = (x: number, z: number) => x >= box.x0 && x <= box.x1 && z >= box.z0 && z <= box.z1;

  // Buildings.
  const buildings: Building[] = [];
  buildingsFc.features.forEach((f, i) => {
    if (f.geometry?.type !== 'Polygon') return;
    const ring = toLocal(f.geometry.coordinates[0]);
    if (ring.length > 3 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]) ring.pop();
    if (ring.length < 3) return;
    let cx = 0;
    let cz = 0;
    for (const [x, z] of ring) {
      cx += x;
      cz += z;
    }
    cx /= ring.length;
    cz /= ring.length;
    let base = Infinity;
    for (const [x, z] of ring) base = Math.min(base, groundAt(x, z));
    const area = Number(f.properties.areaM2 ?? 100);
    buildings.push({ cx, cz, base: base - 0.25, height: buildingHeight(i, area), areaM2: area, ring });
  });

  const yards = stablesFc.features.filter((f) => f.geometry?.type === 'Polygon').map((f) => toLocal(f.geometry.coordinates[0]));
  for (const f of landuseFc.features) {
    const lu = String(f.properties.landuse ?? '');
    if ((lu === 'farmyard' || lu === 'meadow') && f.geometry?.type === 'Polygon') yards.push(toLocal(f.geometry.coordinates[0]));
  }
  const wetlands: [number, number][][] = [];
  const waterways: [number, number][][] = [];
  for (const f of waterFc.features) {
    if (f.geometry.type === 'Polygon') wetlands.push(toLocal((f.geometry.coordinates as Ring[])[0]));
    else waterways.push(toLocal(f.geometry.coordinates as Ring));
  }

  // Baked mask: R paved road, G shadow and contact darkening, B unpaved track.
  const S = opt.maskSize;
  const toPx = (x: number, z: number): [number, number] => [((x - box.x0) / (box.x1 - box.x0)) * S, ((z - box.z0) / (box.z1 - box.z0)) * S];
  const pxPerM = S / (box.x1 - box.x0);
  const out = new OffscreenCanvas(S, S);
  const octx = out.getContext('2d')!;
  octx.fillStyle = '#000';
  octx.fillRect(0, 0, S, S);
  const layer = new OffscreenCanvas(S, S);
  const lctx = layer.getContext('2d')!;
  const flush = (op: GlobalCompositeOperation) => {
    octx.globalCompositeOperation = op;
    octx.drawImage(layer, 0, 0);
    lctx.clearRect(0, 0, S, S);
  };
  const strokeRoads = (unpaved: boolean, colour: string) => {
    lctx.strokeStyle = colour;
    lctx.lineCap = 'round';
    lctx.lineJoin = 'round';
    for (const f of roadsFc.features) {
      const hw = String(f.properties.highway ?? 'residential');
      if (UNPAVED.has(hw) !== unpaved || f.geometry?.type !== 'LineString') continue;
      lctx.lineWidth = (ROAD_WIDTH[hw] ?? 4) * pxPerM;
      lctx.beginPath();
      toLocal(f.geometry.coordinates).forEach(([x, z], k) => {
        const [px, py] = toPx(x, z);
        if (k === 0) lctx.moveTo(px, py);
        else lctx.lineTo(px, py);
      });
      lctx.stroke();
    }
  };
  strokeRoads(false, '#ff0000');
  flush('lighter');
  strokeRoads(true, '#0000ff');
  flush('lighter');
  // Shadows: each footprint swept along the sun's shadow vector (exact for a flat roof on flat ground).
  const shadowDir = new THREE.Vector2(-SUN_DIR.x, -SUN_DIR.z).normalize();
  const shadowPerM = 1 / Math.tan(Math.asin(SUN_DIR.y));
  lctx.fillStyle = '#00ff00';
  for (const b of buildings) {
    const len = (b.height + PARAPET) * shadowPerM;
    const ox = shadowDir.x * len;
    const oz = shadowDir.y * len;
    const pts = b.ring.map(([x, z]) => toPx(x, z));
    const sh = b.ring.map(([x, z]) => toPx(x + ox, z + oz));
    const poly = (p: [number, number][]) => {
      lctx.beginPath();
      p.forEach(([x, y], k) => (k === 0 ? lctx.moveTo(x, y) : lctx.lineTo(x, y)));
      lctx.closePath();
      lctx.fill();
    };
    poly(sh);
    for (let k = 0; k < pts.length; k++) {
      const k2 = (k + 1) % pts.length;
      poly([pts[k], pts[k2], sh[k2], sh[k]]);
    }
  }
  flush('lighten');
  // Contact darkening: a soft half-strength halo around every footprint.
  lctx.filter = `blur(${Math.max(1, 1.6 * pxPerM)}px)`;
  lctx.fillStyle = '#008000';
  for (const b of buildings) {
    lctx.beginPath();
    b.ring.forEach(([x, z], k) => {
      const [px, py] = toPx(x, z);
      if (k === 0) lctx.moveTo(px, py);
      else lctx.lineTo(px, py);
    });
    lctx.closePath();
    lctx.fill();
  }
  lctx.filter = 'none';
  flush('lighten');
  const maskBitmap = out.transferToImageBitmap();
  const maskTex = new THREE.Texture(maskBitmap);
  maskTex.flipY = false;
  maskTex.colorSpace = THREE.NoColorSpace;
  maskTex.generateMipmaps = true;
  maskTex.minFilter = THREE.LinearMipmapLinearFilter;
  maskTex.magFilter = THREE.LinearFilter;
  maskTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  maskTex.needsUpdate = true;

  const waterTex = new THREE.DataTexture(new Uint8Array(mask.data), mask.width, mask.height, THREE.RGBAFormat, THREE.UnsignedByteType);
  waterTex.minFilter = waterTex.magFilter = THREE.LinearFilter;
  waterTex.needsUpdate = true;
  for (let i = 0; i < W * H; i++) if (mask.data[i * 4] > 127) elev[i] = Math.min(elev[i], Math.max(0, elev[i] - 0.6));
  const hTex = heightTexture(elev, W, H);

  const group = new THREE.Group();
  group.name = 'village';

  const groundUniforms = {
    ...LOCAL_UNIFORMS,
    uHeight: { value: hTex as THREE.Texture },
    uImage: { value: imagery },
    uWaterMask: { value: waterTex as THREE.Texture },
    uMask: { value: maskTex },
    uBox: { value: new THREE.Vector4(box.x0, box.z0, box.x1 - box.x0, box.z1 - box.z0) },
    uTexel: { value: new THREE.Vector2(1 / W, 1 / H) },
    uMetresPerTexel: { value: new THREE.Vector2((box.x1 - box.x0) / W, (box.z1 - box.z0) / H) },
    uDetail: { value: 1 },
  };
  const groundMat = new THREE.ShaderMaterial({
    uniforms: groundUniforms,
    vertexShader: /* glsl */ `
      ${LOCAL_GLSL}
      uniform sampler2D uHeight;
      uniform vec4 uBox;
      varying vec2 vUv;
      varying vec3 vWorld;
      void main() {
        vec2 uv = (position.xz - uBox.xy) / uBox.zw;
        vUv = uv;
        float h = texture2D(uHeight, uv).r;
        // Skirt: the outermost ring dips so no crack shows against the coarser region terrain.
        float edge = step(0.9985, max(abs(uv.x - 0.5), abs(uv.y - 0.5)) * 2.0);
        vec3 p = vec3(position.x, max(h, 0.0) * uExag - curvatureDrop(position.xz) - edge * 6.0, position.z);
        vec4 w = modelMatrix * vec4(p, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      ${LOCAL_GLSL}
      uniform sampler2D uHeight;
      uniform sampler2D uImage;
      uniform sampler2D uWaterMask;
      uniform sampler2D uMask;
      uniform vec2 uTexel;
      uniform vec2 uMetresPerTexel;
      uniform float uDetail;
      varying vec2 vUv;
      varying vec3 vWorld;
      void main() {
        float hl = texture2D(uHeight, vUv - vec2(uTexel.x, 0.0)).r;
        float hr = texture2D(uHeight, vUv + vec2(uTexel.x, 0.0)).r;
        float hd = texture2D(uHeight, vUv - vec2(0.0, uTexel.y)).r;
        float hu = texture2D(uHeight, vUv + vec2(0.0, uTexel.y)).r;
        vec3 n = normalize(vec3((hl - hr) * uExag / (2.0 * uMetresPerTexel.x), 1.0, (hd - hu) * uExag / (2.0 * uMetresPerTexel.y)));
        vec3 albedo = texture2D(uImage, vUv).rgb;
        float dist = length(cameraPosition - vWorld);
        vec3 viewDir = normalize(cameraPosition - vWorld);

        // Close up, the 10 m scene gets procedural ground grain so it does not read as a smeared photo.
        // Strength fades out with distance; no new information is implied (labelled as texture only).
        float near = uDetail * smoothstep(900.0, 60.0, dist);
        if (near > 0.0) {
          float g1 = fbm(vWorld.xz * 0.9);
          float g2 = fbm(vWorld.xz * 0.11 + 7.0);
          float lum = dot(albedo, vec3(0.299, 0.587, 0.114));
          vec3 grain = albedo * (0.78 + 0.44 * g1) * (0.9 + 0.2 * g2);
          // Pebbles and dry grass tufts.
          float tuft = smoothstep(0.62, 0.7, vnoise(vWorld.xz * 3.1)) * (1.0 - smoothstep(0.35, 0.5, lum));
          grain = mix(grain, grain * vec3(0.82, 0.88, 0.7), tuft * 0.6);
          albedo = mix(albedo, grain, near);
        }

        vec4 m = texture2D(uMask, vUv);
        // Paved roads: worn asphalt, lighter at the edges where sand drifts in.
        vec3 asphalt = mix(vec3(0.16, 0.16, 0.165), vec3(0.27, 0.25, 0.22), fbm(vWorld.xz * 0.35) * 0.8);
        albedo = mix(albedo, asphalt, smoothstep(0.15, 0.75, m.r) * 0.85);
        vec3 dirt = vec3(0.52, 0.44, 0.33) * (0.85 + 0.3 * fbm(vWorld.xz * 0.5));
        albedo = mix(albedo, dirt, smoothstep(0.15, 0.75, m.b) * 0.7);

        float ndl = max(dot(n, uSunDir), 0.0);
        float flat_ = max(uSunDir.y, 0.05);
        float shadow = smoothstep(0.1, 0.9, m.g);
        vec3 lit = albedo * (0.62 + 0.38 * ndl / flat_) * mix(1.05, 0.52, shadow);

        vec4 wm = texture2D(uWaterMask, vUv);
        if (wm.g > 0.05) {
          // Wetland: darker, wetter, greener, with standing water showing between the reeds.
          float reeds = fbm(vWorld.xz * 0.45);
          vec3 marsh = mix(lit * vec3(0.72, 0.85, 0.7), vec3(0.06, 0.1, 0.08), 0.35);
          vec3 wc = waterColour(vWorld, viewDir, 40.0, vec3(0.03, 0.06, 0.05));
          vec3 wet = mix(marsh, wc, smoothstep(0.55, 0.72, reeds) * 0.8);
          lit = mix(lit, wet, smoothstep(0.05, 0.6, wm.g));
        }
        if (wm.r > 0.05) {
          vec3 wc = waterColour(vWorld, viewDir, 18.0, vec3(0.04, 0.07, 0.06));
          lit = mix(lit, wc, smoothstep(0.05, 0.6, wm.r));
        }
        lit = applyHaze(lit, dist, viewDir.y);
        gl_FragColor = vec4(lit, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const gg = new THREE.PlaneGeometry(box.x1 - box.x0, box.z1 - box.z0, 300, 300);
  gg.rotateX(-Math.PI / 2);
  gg.translate((box.x0 + box.x1) / 2, 0, (box.z0 + box.z1) / 2);
  const ground = new THREE.Mesh(gg, groundMat);
  ground.frustumCulled = false;
  group.add(ground);

  group.add(buildBuildings(buildings));

  return {
    group,
    bounds: box,
    buildings,
    yards,
    wetlands,
    waterways,
    groundAt,
    contains,
    setDetail(on) {
      groundUniforms.uDetail.value = on ? 1 : 0;
    },
  };
}

/** One merged mesh for every building: walls with procedural openings, flat roofs, a parapet lip. */
function buildBuildings(buildings: Building[]): THREE.Mesh {
  const pos: number[] = [];
  const nor: number[] = [];
  const base: number[] = [];
  const facade: number[] = [];
  const col: number[] = [];
  const seed: number[] = [];
  const push = (x: number, y: number, z: number, nx: number, ny: number, nz: number, b: number, u: number, v: number, c: THREE.Color, s: number, len: number, h: number) => {
    pos.push(x, y, z);
    nor.push(nx, ny, nz);
    base.push(b);
    facade.push(u, v, len, h);
    col.push(c.r, c.g, c.b);
    seed.push(s);
  };
  buildings.forEach((b, i) => {
    const c = wallColour(i);
    const s = hash01(i, 31);
    const top = b.height + PARAPET;
    // Wind the ring counter clockwise seen from above (x east, z south) so normals face out.
    let area2 = 0;
    for (let k = 0; k < b.ring.length; k++) {
      const [x1, z1] = b.ring[k];
      const [x2, z2] = b.ring[(k + 1) % b.ring.length];
      area2 += x1 * z2 - x2 * z1;
    }
    const ring = area2 < 0 ? b.ring : [...b.ring].reverse();
    let u = 0;
    for (let k = 0; k < ring.length; k++) {
      const [x1, z1] = ring[k];
      const [x2, z2] = ring[(k + 1) % ring.length];
      const len = Math.hypot(x2 - x1, z2 - z1);
      if (len < 0.05) continue;
      const nx = (z2 - z1) / len;
      const nz = -(x2 - x1) / len;
      const u2 = u + len;
      // Two triangles per wall; v is height above ground in metres. Wall depth 0 for the parapet top.
      push(x1, 0, z1, nx, 0, nz, b.base, u, 0, c, s, len, b.height);
      push(x2, 0, z2, nx, 0, nz, b.base, u2, 0, c, s, len, b.height);
      push(x2, top, z2, nx, 0, nz, b.base, u2, top, c, s, len, b.height);
      push(x1, 0, z1, nx, 0, nz, b.base, u, 0, c, s, len, b.height);
      push(x2, top, z2, nx, 0, nz, b.base, u2, top, c, s, len, b.height);
      push(x1, top, z1, nx, 0, nz, b.base, u, top, c, s, len, b.height);
      u = u2;
    }
    // Roof at the storey height (the parapet rises above it).
    const contour = ring.map(([x, z]) => new THREE.Vector2(x, z));
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    const roofCol = c.clone().multiplyScalar(0.93);
    for (const t of tris) {
      for (const idx of [t[0], t[2], t[1]]) {
        const [x, z] = ring[idx];
        push(x, b.height, z, 0, 1, 0, b.base, x, z, roofCol, s, -1, b.height);
      }
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('aBase', new THREE.Float32BufferAttribute(base, 1));
  g.setAttribute('aFacade', new THREE.Float32BufferAttribute(facade, 4));
  g.setAttribute('aColour', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aSeed', new THREE.Float32BufferAttribute(seed, 1));
  g.computeBoundingSphere();
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...LOCAL_UNIFORMS },
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      ${LOCAL_GLSL}
      attribute float aBase;
      attribute vec4 aFacade;
      attribute vec3 aColour;
      attribute float aSeed;
      varying vec3 vN;
      varying vec4 vFacade;
      varying vec3 vColour;
      varying float vSeed;
      varying vec3 vWorld;
      void main() {
        vec3 p = vec3(position.x, aBase * uExag + position.y - curvatureDrop(position.xz), position.z);
        vec4 w = modelMatrix * vec4(p, 1.0);
        vWorld = w.xyz;
        vN = normal;
        vFacade = aFacade;
        vColour = aColour;
        vSeed = aSeed;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      ${LOCAL_GLSL}
      varying vec3 vN;
      varying vec4 vFacade;
      varying vec3 vColour;
      varying float vSeed;
      varying vec3 vWorld;
      float box1(float x, float a, float b, float aa) { return smoothstep(a - aa, a + aa, x) * (1.0 - smoothstep(b - aa, b + aa, x)); }
      void main() {
        vec3 n = normalize(vN);
        vec3 viewDir = normalize(cameraPosition - vWorld);
        if (vFacade.z >= 0.0 && dot(n, viewDir) < 0.0) n = -n;
        vec3 albedo = vColour;
        float dist = length(cameraPosition - vWorld);
        bool roof = vFacade.z < 0.0;
        // Weathering: streaks down the walls and grime near the ground.
        float grime = fbm(vec2(vFacade.x * 0.6, vFacade.y * 0.12) + vSeed * 31.0);
        albedo *= 0.9 + 0.12 * grime;
        if (!roof) {
          float v = vFacade.y;
          float u = vFacade.x;
          albedo *= mix(0.78, 1.0, smoothstep(0.0, 0.6, v));
          // Openings: a window every 3 m on each storey below the roof, on walls long enough to hold one.
          float aa = clamp(fwidth(u) * 1.2, 0.002, 0.5);
          float storey = floor(v / ${STOREY.toFixed(1)});
          float inStorey = v - storey * ${STOREY.toFixed(1)};
          float belowRoof = step(v, vFacade.w - 0.3);
          float bay = fract(u / 3.0);
          float longWall = step(2.6, vFacade.z);
          float hasWin = step(0.35, fract(vSeed * 7.0 + floor(u / 3.0) * 0.37));
          float win = box1(bay, 0.33, 0.67, aa / 3.0) * box1(inStorey, 1.0, 2.25, aa) * hasWin * belowRoof * longWall;
          // Now and then a door on the ground storey.
          float door = box1(bay, 0.36, 0.64, aa / 3.0) * box1(v, 0.0, 2.1, aa) * step(fract(vSeed * 13.0 + floor(u / 3.0) * 0.61), 0.12) * longWall;
          win *= 1.0 - door;
          float shutterHue = fract(vSeed * 5.3);
          vec3 shutter = shutterHue < 0.45 ? vec3(0.06, 0.2, 0.38) : shutterHue < 0.7 ? vec3(0.12, 0.25, 0.16) : vec3(0.22, 0.14, 0.09);
          vec3 glass = vec3(0.04, 0.05, 0.06) + uSkyColour * 0.12 * (1.0 - abs(viewDir.y));
          float closed = step(0.55, fract(vSeed * 17.0 + floor(u / 3.0) * 0.29 + storey * 0.43));
          float near = smoothstep(500.0, 150.0, dist);
          albedo = mix(albedo, closed > 0.5 ? shutter : glass, win * near);
          albedo = mix(albedo, shutter * 0.8, door * near);
          // Parapet cap.
          albedo *= 1.0 - 0.2 * step(vFacade.w + ${PARAPET.toFixed(2)} - 0.12, v);
        }
        float ndl = max(dot(n, uSunDir), 0.0);
        float sky = 0.5 + 0.5 * n.y;
        vec3 lit = albedo * (uSunColour * ndl * 0.34 + uSkyColour * (0.42 + 0.35 * sky));
        lit = applyHaze(lit, dist, viewDir.y);
        gl_FragColor = vec4(lit, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = 'buildings';
  mesh.frustumCulled = false;
  return mesh;
}
