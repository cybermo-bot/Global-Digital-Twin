// Region terrain: the Copernicus 30 m DEM draped with a Sentinel-2 mosaic (summer, blended towards
// the spring scene in spring), water from the DEM and OSM, and the live model overlay of the
// selected layer. Around it, the planet imagery on a curved ground so the globe hands off cleanly.

import * as THREE from 'three';
import { LOCAL_GLSL, LOCAL_UNIFORMS, decodeTerrarium, heightTexture, loadColourTexture, loadPixels, localBox, sampleGrid } from './common';

export interface RegionTerrain {
  group: THREE.Group;
  /** Elevation (metres, no exaggeration) at a local point, or 0 outside. */
  heightAt(x: number, z: number): number;
  /** Is the local point open water. */
  waterAt(x: number, z: number): boolean;
  uniforms: {
    uOverlay: { value: THREE.DataTexture };
    uRamp: { value: THREE.DataTexture };
    uOverlayOpacity: { value: number };
    uSpring: { value: number };
    uVillageHole: { value: THREE.Vector4 };
    uVillageHoleOn: { value: number };
  };
  /** Grid layout of the overlay texture (model grid). */
  overlay: { nx: number; ny: number; data: Uint8Array };
  bounds: ReturnType<typeof localBox>;
}

export interface TerrainOptions {
  dataBase: string;
  renderer: THREE.WebGLRenderer;
  segments: number;
}

export async function createRegionTerrain(opt: TerrainOptions): Promise<RegionTerrain> {
  const { dataBase, renderer } = opt;
  const meta = await fetch(`${dataBase}/region/terrain/meta.json`).then((r) => r.json());
  const surroundMeta = await fetch(`${dataBase}/region/imagery/surround.json`).then((r) => r.json());
  const grid = await fetch(`${dataBase}/region/grid.json`).then((r) => r.json());
  const [hm, mask, summer, spring, surround] = await Promise.all([
    loadPixels(`${dataBase}/region/terrain/heightmap.png`),
    loadPixels(`${dataBase}/region/terrain/watermask.png`),
    loadColourTexture(`${dataBase}/region/imagery/s2_region.jpg`, renderer),
    loadColourTexture(`${dataBase}/region/imagery/s2_region_spring.jpg`, renderer),
    loadColourTexture(`${dataBase}/region/imagery/surround.jpg`, renderer),
  ]);
  const W = hm.width;
  const H = hm.height;
  const elev = decodeTerrarium(hm);
  const water = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) water[i] = mask.data[i * 4];
  // Water surfaces sit flat at sea level (the DEM is a surface model and flattens them anyway).
  for (let i = 0; i < W * H; i++) if (water[i] > 127) elev[i] = Math.min(elev[i], 0.5);
  const hTex = heightTexture(elev, W, H);
  const mTex = new THREE.DataTexture(water, W, H, THREE.RedFormat, THREE.UnsignedByteType);
  mTex.minFilter = mTex.magFilter = THREE.LinearFilter;
  mTex.needsUpdate = true;

  const box = localBox(meta.bbox);
  const group = new THREE.Group();
  group.name = 'regionTerrain';

  // Model overlay: one texel per model cell, value 0 to 1 in R, land mask in G.
  const nx = grid.meta.nx;
  const ny = grid.meta.ny;
  const overlayData = new Uint8Array(nx * ny * 4);
  const overlay = new THREE.DataTexture(overlayData, nx, ny, THREE.RGBAFormat, THREE.UnsignedByteType);
  overlay.minFilter = overlay.magFilter = THREE.LinearFilter;
  overlay.needsUpdate = true;
  const ramp = new THREE.DataTexture(new Uint8Array(256 * 4), 256, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  ramp.colorSpace = THREE.SRGBColorSpace;
  ramp.minFilter = ramp.magFilter = THREE.LinearFilter;
  ramp.needsUpdate = true;

  const uniforms = {
    ...LOCAL_UNIFORMS,
    uHeight: { value: hTex as THREE.Texture },
    uWater: { value: mTex as THREE.Texture },
    uSummer: { value: summer },
    uSpringTex: { value: spring },
    uSpring: { value: 0 },
    uTexel: { value: new THREE.Vector2(1 / W, 1 / H) },
    uMetresPerTexel: { value: new THREE.Vector2((box.x1 - box.x0) / W, (box.z1 - box.z0) / H) },
    uBox: { value: new THREE.Vector4(box.x0, box.z0, box.x1 - box.x0, box.z1 - box.z0) },
    uOverlay: { value: overlay },
    uRamp: { value: ramp },
    uOverlayOpacity: { value: 0 },
    uVillageHole: { value: new THREE.Vector4(0, 0, 0, 0) },
    uVillageHoleOn: { value: 0 },
  };

  const terrainMat = new THREE.ShaderMaterial({
    uniforms,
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
        vec3 p = vec3(position.x, max(h, 0.0) * uExag - curvatureDrop(position.xz), position.z);
        vec4 w = modelMatrix * vec4(p, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      ${LOCAL_GLSL}
      uniform sampler2D uHeight;
      uniform sampler2D uWater;
      uniform sampler2D uSummer;
      uniform sampler2D uSpringTex;
      uniform sampler2D uOverlay;
      uniform sampler2D uRamp;
      uniform float uSpring;
      uniform float uOverlayOpacity;
      uniform vec2 uTexel;
      uniform vec2 uMetresPerTexel;
      uniform vec4 uVillageHole;
      uniform float uVillageHoleOn;
      varying vec2 vUv;
      varying vec3 vWorld;
      void main() {
        if (uVillageHoleOn > 0.5 && vWorld.x > uVillageHole.x && vWorld.x < uVillageHole.z && vWorld.z > uVillageHole.y && vWorld.z < uVillageHole.w) discard;
        float hl = texture2D(uHeight, vUv - vec2(uTexel.x, 0.0)).r;
        float hr = texture2D(uHeight, vUv + vec2(uTexel.x, 0.0)).r;
        float hd = texture2D(uHeight, vUv - vec2(0.0, uTexel.y)).r;
        float hu = texture2D(uHeight, vUv + vec2(0.0, uTexel.y)).r;
        vec3 n = normalize(vec3((hl - hr) * uExag / (2.0 * uMetresPerTexel.x), 1.0, (hd - hu) * uExag / (2.0 * uMetresPerTexel.y)));
        vec3 albedo = mix(texture2D(uSummer, vUv).rgb, texture2D(uSpringTex, vUv).rgb, uSpring);
        // The imagery already holds the light of its own day: relight gently so slopes read, keep its colour.
        float ndl = max(dot(n, uSunDir), 0.0);
        float flat_ = max(uSunDir.y, 0.05);
        vec3 lit = albedo * (0.62 + 0.38 * ndl / flat_) * 1.05;
        vec3 viewDir = normalize(cameraPosition - vWorld);
        float w = texture2D(uWater, vUv).r;
        if (w > 0.02) {
          float shore = smoothstep(0.02, 0.7, w);
          vec3 deep = mix(albedo * 0.55, vec3(0.012, 0.05, 0.065), 0.65);
          vec3 wc = waterColour(vWorld, viewDir, 240.0, deep);
          lit = mix(lit, wc, shore);
        }
        vec4 ov = texture2D(uOverlay, vUv);
        if (uOverlayOpacity > 0.001 && ov.g > 0.5) {
          vec4 rc = texture2D(uRamp, vec2(ov.r, 0.5));
          lit = mix(lit, rc.rgb * 1.15, rc.a * uOverlayOpacity);
        }
        float dist = length(cameraPosition - vWorld);
        lit = applyHaze(lit, dist, viewDir.y);
        gl_FragColor = vec4(lit, 1.0);
        #include <colorspace_fragment>
      }`,
  });

  const seg = opt.segments;
  const g = new THREE.PlaneGeometry(box.x1 - box.x0, box.z1 - box.z0, seg, Math.round((seg * (box.z1 - box.z0)) / (box.x1 - box.x0)));
  g.rotateX(-Math.PI / 2);
  g.translate((box.x0 + box.x1) / 2, 0, (box.z0 + box.z1) / 2);
  const terrain = new THREE.Mesh(g, terrainMat);
  terrain.frustumCulled = false;
  terrain.renderOrder = 0;
  group.add(terrain);

  // Ground around the region: planet imagery on a large curved disc, below the terrain at the seam.
  const sb = localBox(surroundMeta.bbox);
  const surroundMat = new THREE.ShaderMaterial({
    uniforms: { ...LOCAL_UNIFORMS, uTex: { value: surround }, uBox: { value: new THREE.Vector4(sb.x0, sb.z0, sb.x1 - sb.x0, sb.z1 - sb.z0) }, uInner: { value: new THREE.Vector4(box.x0, box.z0, box.x1, box.z1) } },
    vertexShader: /* glsl */ `
      ${LOCAL_GLSL}
      uniform vec4 uBox;
      varying vec2 vUv;
      varying vec3 vWorld;
      void main() {
        vUv = (position.xz - uBox.xy) / uBox.zw;
        vec3 p = vec3(position.x, -6.0 - curvatureDrop(position.xz), position.z);
        vec4 w = modelMatrix * vec4(p, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      ${LOCAL_GLSL}
      uniform sampler2D uTex;
      uniform vec4 uInner;
      varying vec2 vUv;
      varying vec3 vWorld;
      void main() {
        if (vWorld.x > uInner.x + 50.0 && vWorld.x < uInner.z - 50.0 && vWorld.z > uInner.y + 50.0 && vWorld.z < uInner.w - 50.0) discard;
        vec3 c = texture2D(uTex, clamp(vUv, 0.0, 1.0)).rgb;
        float sea = step(c.b, 0.16) * step(c.r + c.g, 0.22);
        vec3 viewDir = normalize(cameraPosition - vWorld);
        if (sea > 0.5) c = mix(c, waterColour(vWorld, viewDir, 2400.0, c * 0.9), 0.6);
        c = applyHaze(c, length(cameraPosition - vWorld), viewDir.y);
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const sg = new THREE.PlaneGeometry(sb.x1 - sb.x0, sb.z1 - sb.z0, 160, 160);
  sg.rotateX(-Math.PI / 2);
  sg.translate((sb.x0 + sb.x1) / 2, 0, (sb.z0 + sb.z1) / 2);
  const surroundMesh = new THREE.Mesh(sg, surroundMat);
  surroundMesh.frustumCulled = false;
  surroundMesh.renderOrder = -1;
  group.add(surroundMesh);

  return {
    group,
    uniforms: uniforms as unknown as RegionTerrain['uniforms'],
    overlay: { nx, ny, data: overlayData },
    bounds: box,
    heightAt(x, z) {
      const px = ((x - box.x0) / (box.x1 - box.x0)) * W - 0.5;
      const py = ((z - box.z0) / (box.z1 - box.z0)) * H - 0.5;
      if (px < 0 || py < 0 || px >= W || py >= H) return 0;
      return Math.max(0, sampleGrid(elev, W, H, px, py));
    },
    waterAt(x, z) {
      const px = Math.floor(((x - box.x0) / (box.x1 - box.x0)) * W);
      const py = Math.floor(((z - box.z0) / (box.z1 - box.z0)) * H);
      if (px < 0 || py < 0 || px >= W || py >= H) return true;
      return water[py * W + px] > 127;
    },
  };
}
