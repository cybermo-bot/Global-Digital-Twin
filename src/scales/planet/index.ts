// The planet view (z = 0): the Earth as NASA imaged it, lit by the same afternoon sun the local view
// uses over Tunis, with city lights on the night side, the cloud composite, a thin atmosphere,
// borders, the study region outlined, and where the three tracked migrant birds are seen each month.
//
// Units are kilometres. The camera follows the zoom spine around the region centre in an east, up,
// south frame, exactly like the local view, so the handoff at z = 0.8 to 0.93 matches.

import * as THREE from 'three';
import type { FrameInfo, QualitySettings, View } from '../../render/engine';
import { FOV, altitude, anchors, headingDeg, pitchDeg, planetWeight, smoother } from '../../render/spine';
import { runtime } from '../../runtime';
import { theme } from '../../state/store';
import { PALETTES, hexToRgb } from '../../ui/palette';
import { SUN_DIR, loadColourTexture, loadPixels } from '../local/common';

export interface PlanetViewOptions {
  renderer: THREE.WebGLRenderer;
  quality: QualitySettings;
  dataBase: string;
  getMonth: () => number;
}

const R = 6371;
const D2R = Math.PI / 180;

export function lonLatToWorld(lon: number, lat: number, r = R, out = new THREE.Vector3()): THREE.Vector3 {
  const l = lon * D2R;
  const p = lat * D2R;
  return out.set(r * Math.cos(p) * Math.cos(l), r * Math.sin(p), -r * Math.cos(p) * Math.sin(l));
}

/** East, up and south unit vectors at a point. */
function enu(lon: number, lat: number) {
  const l = lon * D2R;
  const p = lat * D2R;
  const up = new THREE.Vector3(Math.cos(p) * Math.cos(l), Math.sin(p), -Math.cos(p) * Math.sin(l));
  const east = new THREE.Vector3(-Math.sin(l), 0, -Math.cos(l));
  const north = new THREE.Vector3(-Math.sin(p) * Math.cos(l), Math.cos(p), Math.sin(p) * Math.sin(l));
  return { up, east, south: north.clone().negate() };
}

const EARTH_GLSL = /* glsl */ `
  vec2 lonLatUv(vec3 n) {
    float lon = atan(-n.z, n.x);
    float lat = asin(clamp(n.y, -1.0, 1.0));
    return vec2(lon / 6.2831853 + 0.5, 0.5 - lat / 3.1415927);
  }
`;

export async function createPlanetView(opt: PlanetViewOptions): Promise<View & Record<string, unknown>> {
  const { renderer, dataBase } = opt;
  const big = opt.quality.shadows >= 4096 && renderer.capabilities.maxTextureSize >= 16384;
  const scene = new THREE.Scene();
  scene.name = 'planet';
  const camera = new THREE.PerspectiveCamera(FOV, window.innerWidth / window.innerHeight, 10, 1e6);

  const [day, night, clouds, bump, land] = await Promise.all([
    loadColourTexture(`${dataBase}/planet/${big ? 'earth_day_16k.jpg' : 'earth_day.jpg'}`, renderer),
    loadColourTexture(`${dataBase}/planet/earth_night.jpg`, renderer),
    loadColourTexture(`${dataBase}/planet/clouds.jpg`, renderer),
    loadPixels(`${dataBase}/planet/bump.png`),
    loadPixels(`${dataBase}/planet/landmask.png`),
  ]);
  clouds.colorSpace = THREE.NoColorSpace;
  // Elevation in R, land mask in G (both 8-bit, display only).
  const relief = new Uint8Array(bump.width * bump.height * 4);
  for (let i = 0; i < bump.width * bump.height; i++) {
    relief[i * 4] = bump.data[i * 4];
    relief[i * 4 + 1] = land.data[i * 4];
    relief[i * 4 + 3] = 255;
  }
  const reliefTex = new THREE.DataTexture(relief, bump.width, bump.height, THREE.RGBAFormat, THREE.UnsignedByteType);
  reliefTex.minFilter = THREE.LinearMipmapLinearFilter;
  reliefTex.magFilter = THREE.LinearFilter;
  reliefTex.generateMipmaps = true;
  reliefTex.wrapS = THREE.RepeatWrapping;
  reliefTex.needsUpdate = true;
  for (const t of [day, night, clouds]) t.wrapS = THREE.RepeatWrapping;

  // Sun: the local view's sun, carried into the planet frame at the region centre.
  const frame = enu(anchors.regionLon, anchors.regionLat);
  const sunWorld = new THREE.Vector3()
    .addScaledVector(frame.east, SUN_DIR.x)
    .addScaledVector(frame.up, SUN_DIR.y)
    .addScaledVector(frame.south, SUN_DIR.z)
    .normalize();

  const shared = {
    uSun: { value: sunWorld },
    uAlt: { value: 20000 },
    uTime: { value: 0 },
  };

  const earthMat = new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      uDay: { value: day },
      uNight: { value: night },
      uClouds: { value: clouds },
      uRelief: { value: reliefTex },
      uTexel: { value: new THREE.Vector2(1 / bump.width, 1 / bump.height) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vN;
      varying vec3 vWorld;
      void main() {
        vN = normalize(position);
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      ${EARTH_GLSL}
      uniform sampler2D uDay;
      uniform sampler2D uNight;
      uniform sampler2D uClouds;
      uniform sampler2D uRelief;
      uniform vec3 uSun;
      uniform float uAlt;
      uniform vec2 uTexel;
      varying vec3 vN;
      varying vec3 vWorld;
      void main() {
        vec3 n = normalize(vN);
        vec2 uv = lonLatUv(n);
        // Avoid a mip seam where longitude wraps.
        vec2 g = vec2(fwidth(uv.x) > 0.5 ? 0.0 : fwidth(uv.x), fwidth(uv.y));
        vec3 albedo = textureGrad(uDay, uv, vec2(g.x, 0.0), vec2(0.0, g.y)).rgb;
        vec4 rel = texture(uRelief, uv);
        float isLand = smoothstep(0.3, 0.7, rel.g);
        // Relief from the elevation texture (land only, gently).
        float hx = texture(uRelief, uv + vec2(uTexel.x, 0.0)).r - texture(uRelief, uv - vec2(uTexel.x, 0.0)).r;
        float hy = texture(uRelief, uv - vec2(0.0, uTexel.y)).r - texture(uRelief, uv + vec2(0.0, uTexel.y)).r;
        vec3 east = normalize(vec3(n.z, 0.0, -n.x) + 1e-5);
        vec3 north = normalize(cross(n, east));
        vec3 nb = normalize(n - (east * hx + north * hy) * 2.5 * isLand);
        float ndl = dot(nb, uSun);
        float day = smoothstep(-0.12, 0.18, dot(n, uSun));
        vec3 viewDir = normalize(cameraPosition - vWorld);
        vec3 lit = albedo * (max(ndl, 0.0) * 1.35 + 0.025);
        // Sun glint on open water.
        vec3 h = normalize(uSun + viewDir);
        float spec = pow(max(dot(n, h), 0.0), 140.0) * (1.0 - isLand) * 0.9;
        lit += vec3(1.0, 0.92, 0.8) * spec * day;
        // City lights on the night side.
        vec3 lights = texture(uNight, uv).rgb;
        lights = pow(lights, vec3(1.6)) * 2.2;
        lit += lights * (1.0 - day) * isLand;
        // Cloud shadows and the clouds themselves (soft at this resolution; fade as we descend).
        float cl = texture(uClouds, uv).r;
        float cloudFade = smoothstep(260.0, 1200.0, uAlt);
        lit = mix(lit, vec3(0.92, 0.94, 0.97) * (max(dot(n, uSun), 0.0) * 1.2 + 0.015), cl * 0.85 * cloudFade);
        // Thin blue scattering towards the limb on the day side.
        float rim = pow(1.0 - max(dot(n, viewDir), 0.0), 3.0);
        lit += vec3(0.18, 0.36, 0.75) * rim * 0.55 * smoothstep(-0.2, 0.4, dot(n, uSun));
        gl_FragColor = vec4(lit, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const seg = opt.quality.shadows >= 2048 ? 384 : 192;
  const earth = new THREE.Mesh(new THREE.SphereGeometry(R, seg, seg / 2), earthMat);
  earth.frustumCulled = false;
  scene.add(earth);

  // Atmosphere shell.
  const atmoMat = new THREE.ShaderMaterial({
    uniforms: { ...shared },
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      varying vec3 vN;
      void main() {
        vN = normalize(position);
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uSun;
      varying vec3 vWorld;
      varying vec3 vN;
      void main() {
        vec3 viewDir = normalize(vWorld - cameraPosition);
        float edge = pow(1.0 - abs(dot(normalize(vN), -viewDir)), 2.0);
        float sunSide = smoothstep(-0.35, 0.5, dot(normalize(vN), uSun));
        vec3 col = mix(vec3(0.9, 0.45, 0.2), vec3(0.3, 0.55, 1.0), smoothstep(0.0, 0.6, dot(normalize(vN), uSun)));
        float a = edge * sunSide;
        gl_FragColor = vec4(col * a * 1.1, a);
      }`,
  });
  const atmo = new THREE.Mesh(new THREE.SphereGeometry(R * 1.022, 128, 64), atmoMat);
  atmo.frustumCulled = false;
  scene.add(atmo);

  // Borders and the study region.
  const lineMat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.16, depthWrite: false });
  const accent = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false });
  try {
    const countries = await fetch(`${dataBase}/planet/countries.geojson`).then((r) => r.json());
    const pts: number[] = [];
    const tun: number[] = [];
    const v = new THREE.Vector3();
    for (const f of countries.features as { properties: { iso3?: string }; geometry: { type: string; coordinates: number[][][] | number[][][][] } }[]) {
      const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates as number[][][]] : (f.geometry.coordinates as number[][][][]);
      const out = f.properties.iso3 === 'TUN' ? tun : pts;
      for (const poly of polys)
        for (const ring of poly)
          for (let k = 0; k < ring.length - 1; k++) {
            lonLatToWorld(ring[k][0], ring[k][1], R * 1.0006, v);
            out.push(v.x, v.y, v.z);
            lonLatToWorld(ring[k + 1][0], ring[k + 1][1], R * 1.0006, v);
            out.push(v.x, v.y, v.z);
          }
    }
    const lines = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)), lineMat);
    lines.frustumCulled = false;
    scene.add(lines);
    const tl = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(tun, 3)), accent);
    tl.frustumCulled = false;
    scene.add(tl);
  } catch (e) {
    console.warn('Borders not available', e);
  }
  const bbox = runtime.world?.bbox ?? [9.4, 36.55, 10.6, 37.35];
  {
    const [W, S, E, N] = bbox;
    const ring: [number, number][] = [];
    for (let t = 0; t <= 1; t += 0.05) ring.push([W + (E - W) * t, N]);
    for (let t = 0; t <= 1; t += 0.05) ring.push([E, N + (S - N) * t]);
    for (let t = 0; t <= 1; t += 0.05) ring.push([E + (W - E) * t, S]);
    for (let t = 0; t <= 1; t += 0.05) ring.push([W, S + (N - S) * t]);
    const pts = ring.map(([lo, la]) => lonLatToWorld(lo, la, R * 1.0008));
    const regionLine = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), accent.clone());
    regionLine.frustumCulled = false;
    regionLine.name = 'region';
    scene.add(regionLine);
  }

  // Migrant birds: GBIF records per 5 degree cell for the month (effort biased, display only).
  const migrants = await fetch(`${dataBase}/planet/gbif_migrants.json`).then((r) => r.json()).catch(() => null);
  const mig = { geo: new THREE.BufferGeometry(), count: 0 };
  let migMat: THREE.ShaderMaterial | null = null;
  let migMonth = -1;
  if (migrants) {
    const spp = Object.keys(migrants.species);
    const n = migrants.nx * migrants.ny * spp.length;
    const pos = new Float32Array(n * 3);
    const val = new Float32Array(n);
    const sp = new Float32Array(n);
    const v = new THREE.Vector3();
    let k = 0;
    spp.forEach((_name, s) => {
      for (let row = 0; row < migrants.ny; row++)
        for (let col = 0; col < migrants.nx; col++) {
          // Offset each species a little inside the cell so the three do not stack.
          const lon = migrants.lon0 + col * migrants.dLon + (s - 1) * 1.1;
          const lat = migrants.lat0 + row * migrants.dLat + (s - 1) * 0.6;
          lonLatToWorld(lon, lat, R * 1.002, v);
          pos.set([v.x, v.y, v.z], k * 3);
          sp[k] = s;
          k++;
        }
    });
    mig.geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const valAttr = new THREE.BufferAttribute(val, 1);
    mig.geo.setAttribute('aValue', valAttr);
    mig.geo.setAttribute('aSpecies', new THREE.BufferAttribute(sp, 1));
    mig.count = n;
    migMat = new THREE.ShaderMaterial({
      uniforms: { uColour: { value: [new THREE.Color(), new THREE.Color(), new THREE.Color()] }, uOpacity: { value: 1 }, uPx: { value: 1 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        uniform vec3 uColour[3];
        uniform float uPx;
        attribute float aValue;
        attribute float aSpecies;
        varying vec3 vC;
        varying float vA;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = aValue > 0.0 ? (6.0 + 26.0 * aValue) * uPx : 0.0;
          vC = uColour[int(aSpecies + 0.5)];
          vA = 0.25 + 0.6 * aValue;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uOpacity;
        varying vec3 vC;
        varying float vA;
        void main() {
          float r = length(gl_PointCoord * 2.0 - 1.0);
          float a = exp(-r * r * 3.2) * vA * uOpacity;
          if (a < 0.01) discard;
          gl_FragColor = vec4(vC * a, a);
        }`,
    });
    const pts = new THREE.Points(mig.geo, migMat);
    pts.frustumCulled = false;
    pts.renderOrder = 3;
    scene.add(pts);
    const setMonth = (m: number) => {
      // Log scale against the species' own maximum over the year, so each species is readable.
      spp.forEach((name, s) => {
        const months: number[][] = migrants.species[name].values;
        let mx = 0;
        for (const arr of months) for (const x of arr) mx = Math.max(mx, x);
        const arr = months[m];
        for (let c = 0; c < arr.length; c++) val[s * migrants.nx * migrants.ny + c] = arr[c] > 0 ? Math.log1p(arr[c]) / Math.log1p(mx) : 0;
      });
      valAttr.needsUpdate = true;
    };
    (scene.userData as Record<string, unknown>).setMonth = setMonth;
  }

  // Stars (seeded, fixed).
  {
    const n = 4000;
    const p = new Float32Array(n * 3);
    const b = new Float32Array(n);
    let s = 1234567;
    const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    for (let i = 0; i < n; i++) {
      const u = rnd() * 2 - 1;
      const t = rnd() * Math.PI * 2;
      const r = Math.sqrt(1 - u * u);
      p.set([r * Math.cos(t) * 9e5, u * 9e5, r * Math.sin(t) * 9e5], i * 3);
      b[i] = Math.pow(rnd(), 6);
    }
    const g = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(p, 3)).setAttribute('aB', new THREE.BufferAttribute(b, 1));
    const m = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        attribute float aB;
        varying float vB;
        void main() { vB = aB; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_PointSize = 1.0 + 1.8 * aB; }`,
      fragmentShader: /* glsl */ `
        varying float vB;
        void main() { float r = length(gl_PointCoord * 2.0 - 1.0); gl_FragColor = vec4(vec3(0.7 + 0.6 * vB), (1.0 - r) * (0.25 + 0.75 * vB)); }`,
    });
    const stars = new THREE.Points(g, m);
    stars.frustumCulled = false;
    stars.renderOrder = -5;
    scene.add(stars);
  }

  // Camera rig: spine plus a free look around the globe at z = 0 that eases back to Tunisia.
  const user = { dLon: 0, dLat: 0, yaw: 0 };
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  let weightNow = 1;
  let zNow = 0;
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
    const k = 0.18 * (1 - smoother(zNow / 0.6));
    user.dLon -= (e.clientX - lastX) * k;
    user.dLat = Math.max(-60, Math.min(60, user.dLat + (e.clientY - lastY) * k));
    lastX = e.clientX;
    lastY = e.clientY;
  });

  const target = new THREE.Vector3();
  const camPos = new THREE.Vector3();
  const migColours = () => {
    const p = PALETTES[theme.value];
    return [p.fork, p.accent, p.E].map((hex) => new THREE.Color().setRGB(...hexToRgb(hex), THREE.SRGBColorSpace));
  };
  let lastTheme = '';

  const view: View & Record<string, unknown> = {
    id: 'planet',
    scene,
    camera,
    weight: planetWeight,
    lonLatToWorld,
    focus: () => null,
    resize(w, h) {
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    },
    update(f: FrameInfo) {
      const z = f.z;
      zNow = z;
      weightNow = planetWeight(z);
      shared.uTime.value = f.time;
      if (!dragging) {
        // Free look relaxes back to the region whenever the user lets go and zooms in.
        const relax = z > 0.05 ? Math.min(1, f.dt * 2.5) : 0;
        user.dLon *= 1 - relax;
        user.dLat *= 1 - relax;
      }
      const lon = anchors.regionLon + user.dLon;
      const lat = Math.max(-80, Math.min(80, anchors.regionLat + user.dLat));
      const fr = enu(lon, lat);
      lonLatToWorld(lon, lat, R, target);
      const alt = altitude(z) / 1000;
      shared.uAlt.value = alt;
      const pitch = pitchDeg(z) * D2R;
      const heading = headingDeg(z) * D2R + user.yaw;
      const horiz = alt * Math.tan(pitch);
      camPos
        .copy(target)
        .addScaledVector(fr.east, -Math.sin(heading) * horiz)
        .addScaledVector(fr.up, alt)
        .addScaledVector(fr.south, Math.cos(heading) * horiz);
      camera.position.copy(camPos);
      camera.up.copy(fr.up);
      camera.lookAt(target);
      const dist = camPos.distanceTo(target);
      camera.near = Math.max(0.05, dist * 0.02);
      camera.far = camPos.length() + R * 2 + 1e6;
      camera.updateProjectionMatrix();

      if (theme.value !== lastTheme && migMat) {
        lastTheme = theme.value;
        const cs = migColours();
        cs.forEach((c, i) => migMat!.uniforms.uColour.value[i].copy(c));
      }
      if (migMat) {
        const m = opt.getMonth();
        if (m !== migMonth) {
          migMonth = m;
          ((scene.userData as Record<string, unknown>).setMonth as (m: number) => void)?.(m);
        }
        migMat.uniforms.uOpacity.value = 1 - smoother((z - 0.25) / 0.4);
        migMat.uniforms.uPx.value = Math.min(2, renderer.getPixelRatio());
      }
      const region = scene.getObjectByName('region') as THREE.LineLoop | undefined;
      if (region) (region.material as THREE.LineBasicMaterial).opacity = 0.9 * smoother(z / 0.5) * (1 - smoother((z - 0.7) / 0.2));
      lineMat.opacity = 0.16 * (1 - smoother((z - 0.5) / 0.4));
    },
  };
  return view;
}
