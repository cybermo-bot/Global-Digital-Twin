// Shared pieces of the earth-local view: image loading, terrain decoding, the light, and the
// uniforms every local material reads (curvature, exaggeration, haze, time).

import * as THREE from 'three';
import { anchors, metresPerDegree } from '../../render/spine';

export const EARTH_RADIUS = 6_371_000;

/** Load an image as raw pixels with no colour management (needed for encoded data such as elevation). */
export async function loadPixels(url: string): Promise<ImageData> {
  const blob = await fetch(url).then((r) => {
    if (!r.ok) throw new Error(`Missing ${url} (HTTP ${r.status})`);
    return r.blob();
  });
  const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  return ctx.getImageData(0, 0, c.width, c.height);
}

/** Terrarium decoding: elevation_m = R * 256 + G + B / 256 - 32768. */
export function decodeTerrarium(img: ImageData): Float32Array {
  const n = img.width * img.height;
  const out = new Float32Array(n);
  const d = img.data;
  for (let i = 0; i < n; i++) out[i] = d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768;
  return out;
}

/** Colour texture (sRGB), north row at v = 0. */
export async function loadColourTexture(url: string, renderer: THREE.WebGLRenderer): Promise<THREE.Texture> {
  const blob = await fetch(url).then((r) => {
    if (!r.ok) throw new Error(`Missing ${url} (HTTP ${r.status})`);
    return r.blob();
  });
  const bmp = await createImageBitmap(blob, { imageOrientation: 'none' });
  const tex = new THREE.Texture(bmp);
  tex.flipY = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/** Float height field as a single-channel texture (metres), north row at v = 0. */
export function heightTexture(h: Float32Array, w: number, hgt: number): THREE.DataTexture {
  const tex = new THREE.DataTexture(h, w, hgt, THREE.RedFormat, THREE.FloatType);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/** Bilinear sample of a height grid at fractional pixel coordinates. */
export function sampleGrid(h: Float32Array, w: number, hgt: number, px: number, py: number): number {
  const x = Math.min(w - 1.001, Math.max(0, px));
  const y = Math.min(hgt - 1.001, Math.max(0, py));
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const i = y0 * w + x0;
  return (h[i] * (1 - fx) + h[i + 1] * fx) * (1 - fy) + (h[i + w] * (1 - fx) + h[i + w + 1] * fx) * fy;
}

/** Local frame bounds (metres) of a lon/lat box. x east, z south. */
export function localBox(bbox: [number, number, number, number]) {
  const m = metresPerDegree(anchors.regionLat);
  const [W, S, E, N] = bbox;
  return {
    x0: (W - anchors.regionLon) * m.lon,
    x1: (E - anchors.regionLon) * m.lon,
    z0: -(N - anchors.regionLat) * m.lat,
    z1: -(S - anchors.regionLat) * m.lat,
  };
}

/**
 * Sun of a late summer afternoon over Tunis: elevation 38 degrees, compass azimuth 250 degrees (west
 * south west). ASSUMED display lighting, fixed so the imagery's own shadows (Sentinel-2 passes at
 * about 10:20 UTC, sun to the south east) never fight it too hard.
 */
export const SUN_ELEVATION_DEG = 38;
export const SUN_AZIMUTH_DEG = 250;
function sunDirection(): THREE.Vector3 {
  const el = THREE.MathUtils.degToRad(SUN_ELEVATION_DEG);
  const az = THREE.MathUtils.degToRad(SUN_AZIMUTH_DEG);
  // Local frame: x east, y up, z south. Compass azimuth is clockwise from north.
  return new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).normalize();
}
export const SUN_DIR = sunDirection();
export const SUN_COLOUR = new THREE.Color(1.0, 0.95, 0.86).multiplyScalar(3.0);
export const SKY_COLOUR = new THREE.Color(0.42, 0.55, 0.72);
export const HAZE_COLOUR = new THREE.Color(0.66, 0.73, 0.8);

/** Uniforms shared by every local material. */
export const LOCAL_UNIFORMS = {
  uTime: { value: 0 },
  /** 1 applies earth curvature around the region centre (planet handoff), 0 flat. */
  uCurvature: { value: 1 },
  /** Vertical exaggeration of the region terrain (display only). */
  uExag: { value: 1 },
  uSunDir: { value: SUN_DIR.clone() },
  uSunColour: { value: SUN_COLOUR.clone() },
  uSkyColour: { value: SKY_COLOUR.clone() },
  uHazeColour: { value: HAZE_COLOUR.clone() },
  /** Haze density per metre of view distance. */
  uHaze: { value: 2.0e-6 },
  uEarthRadius: { value: EARTH_RADIUS },
};

/** GLSL shared by the local shaders: curvature drop, haze and the water surface. */
export const LOCAL_GLSL = /* glsl */ `
  uniform float uTime;
  uniform float uCurvature;
  uniform float uExag;
  uniform vec3 uSunDir;
  uniform vec3 uSunColour;
  uniform vec3 uSkyColour;
  uniform vec3 uHazeColour;
  uniform float uHaze;
  uniform float uEarthRadius;

  float curvatureDrop(vec2 xz) {
    return uCurvature * dot(xz, xz) / (2.0 * uEarthRadius);
  }

  vec3 applyHaze(vec3 col, float dist, float viewUp) {
    float f = 1.0 - exp(-dist * uHaze * (1.0 + 2.0 * (1.0 - abs(viewUp))));
    return mix(col, uHazeColour, clamp(f, 0.0, 0.92));
  }

  // Cheap value noise for water ripples and ground detail.
  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x), mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float s = 0.0;
    float a = 0.5;
    for (int i = 0; i < 5; i++) {
      s += a * vnoise(p);
      p = p * 2.03 + vec2(17.1, 9.2);
      a *= 0.5;
    }
    return s;
  }

  // Water: Fresnel mix of the depth colour and the sky, plus a sun glint on wind ripples.
  vec3 waterColour(vec3 worldPos, vec3 viewDir, float scale, vec3 deep) {
    vec2 p = worldPos.xz / scale;
    float t = uTime * 0.6;
    float e = 0.15;
    float h0 = fbm(p + vec2(t * 0.6, t * 0.4));
    float hx = fbm(p + vec2(e, 0.0) + vec2(t * 0.6, t * 0.4));
    float hz = fbm(p + vec2(0.0, e) + vec2(t * 0.6, t * 0.4));
    vec3 n = normalize(vec3((h0 - hx) * 0.9, 1.0, (h0 - hz) * 0.9));
    float cosT = clamp(dot(n, viewDir), 0.0, 1.0);
    float fres = 0.02 + 0.98 * pow(1.0 - cosT, 5.0);
    vec3 r = reflect(-viewDir, n);
    vec3 sky = mix(uHazeColour, uSkyColour * 1.15, clamp(r.y * 1.6, 0.0, 1.0));
    float spec = pow(max(dot(r, uSunDir), 0.0), 220.0) * 6.0;
    return mix(deep, sky, fres) + uSunColour * spec * 0.35;
  }
`;

/** Hash of an integer to [0, 1), stable across runs. */
export function hash01(i: number, salt = 0): number {
  let h = (i * 374761393 + salt * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
