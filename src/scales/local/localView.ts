// The earth-local view: region (z = 1), village (z = 2) and individual (z = 3) in one scene, with a
// camera that follows the zoom spine so the planet and body views hand over without a cut.
//
// Camera target: region centre at z <= 1, village centre at z = 2, the person the body follows at
// z = 3, then their head as z goes to 4. Altitude, tilt and heading come from src/render/spine.ts.

import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import type { FrameInfo, QualitySettings, View } from '../../render/engine';
import { FOV, altitude, anchors, headingDeg, localWeight, lonLatToLocal, pitchDeg, smoother, targetBlend } from '../../render/spine';
import { runtime } from '../../runtime';
import { activeResult, focusAgent, layer, selection, theme, zoom, zoomTarget, type LayerId } from '../../state/store';
import { LAYER_RAMP, PALETTES, rampBytes, hexToRgb } from '../../ui/palette';
import { Species } from '../../sim/agents';
import type { SimResult } from '../../sim/types';
import { subject } from '../../neuro/subject';
import { LOCAL_UNIFORMS, SUN_COLOUR, SUN_DIR } from './common';
import { createRegionTerrain } from './terrain';
import { createVillage, type Village } from './village';
import { createAgentLayer } from './agents';
import { createCrowd } from './creatures';
import { createSky } from './sky';

export interface LocalViewOptions {
  renderer: THREE.WebGLRenderer;
  quality: QualitySettings;
  dataBase: string;
  assetBase?: string;
}

function tier(q: QualitySettings): 0 | 1 | 2 | 3 {
  return q.shadows >= 4096 ? 3 : q.shadows >= 2048 ? 2 : q.shadows >= 1024 ? 1 : 0;
}

/** Overlay values (0 to 1) of a layer on a fractional day, per model grid cell. */
function overlayValues(id: LayerId, res: SimResult | null, day: number, out: Uint8Array, nx: number, ny: number, cache: Map<string, number>) {
  const world = runtime.world;
  out.fill(0);
  if (!world || id === 'none') return;
  const nL = world.nLand;
  const d0 = res ? Math.max(0, Math.min(res.nDays - 1, Math.floor(day))) : 0;
  const d1 = res ? Math.min(res.nDays - 1, d0 + 1) : 0;
  const f = day - d0;
  const field = (arr: Float32Array | undefined, c: number) => (arr ? arr[d0 * nL + c] * (1 - f) + arr[d1 * nL + c] * f : 0);
  const seasonMax = (key: string, arr: Float32Array | undefined, per?: Float32Array) => {
    const k = `${key}:${res?.scenario.id ?? ''}:${res?.year ?? 0}:${res?.nDays ?? 0}`;
    let m = cache.get(k);
    if (m === undefined) {
      m = 0;
      if (arr) for (let i = 0; i < arr.length; i++) {
        const v = per ? arr[i] / Math.max(1, per[i % nL]) : arr[i];
        if (v > m) m = v;
      }
      cache.set(k, m);
    }
    return m;
  };
  const cells = res?.cells;
  const month = res ? new Date(Date.UTC(res.year, 0, 1 + d0)).getUTCMonth() : 6;
  let mx = 1;
  if (id === 'mosquito') mx = Math.log1p(seasonMax('mosq', cells?.mosqDensity));
  else if (id === 'infectiousMosquito') mx = Math.log1p(seasonMax('mosqInf', cells?.mosqInfDensity));
  else if (id === 'birdInfection') mx = seasonMax('birdInf', cells?.birdInf);
  else if (id === 'horseInfection') mx = seasonMax('horse', cells?.horseCum);
  else if (id === 'humanCases') mx = Math.log1p(seasonMax('cases', cells?.humanCases, world.humans) * 1e5);
  else if (id === 'population') {
    mx = 0;
    for (let c = 0; c < nL; c++) mx = Math.max(mx, Math.log1p(world.humans[c] / world.areaKm2[c]));
  } else if (id === 'habitat') {
    mx = 0;
    for (let c = 0; c < nL; c++) mx = Math.max(mx, (world.habitatPerm[c] + 0.1 * world.habitatTemp[c]) / world.areaKm2[c]);
  }
  if (!(mx > 0)) mx = 1;
  const suit = res ? res.daily.suitability[d0] * (1 - f) + res.daily.suitability[d1] * f : 0;
  for (let c = 0; c < nL; c++) {
    let v = 0;
    switch (id) {
      case 'mosquito': v = Math.log1p(field(cells?.mosqDensity, c)) / mx; break;
      case 'infectiousMosquito': v = Math.log1p(field(cells?.mosqInfDensity, c)) / mx; break;
      case 'birdInfection': v = field(cells?.birdInf, c) / mx; break;
      case 'horseInfection': v = field(cells?.horseCum, c) / mx; break;
      case 'humanCases': v = Math.log1p((field(cells?.humanCases, c) / Math.max(1, world.humans[c])) * 1e5) / mx; break;
      case 'suitability': v = suit; break;
      case 'population': v = Math.log1p(world.humans[c] / world.areaKm2[c]) / mx; break;
      case 'habitat': v = (world.habitatPerm[c] + 0.1 * world.habitatTemp[c]) / world.areaKm2[c] / mx; break;
      case 'ndvi': v = (world.ndvi[month][c] + 0.05) / 0.85; break;
    }
    const g = world.landToGrid[c];
    out[g * 4] = Math.round(255 * Math.max(0, Math.min(1, v)));
    out[g * 4 + 1] = 255;
  }
  void nx;
  void ny;
}

export async function createLocalView(opt: LocalViewOptions): Promise<View & Record<string, unknown>> {
  const { renderer, dataBase } = opt;
  const assetBase = opt.assetBase ?? './models';
  const q = tier(opt.quality);
  const scene = new THREE.Scene();
  scene.name = 'local';
  const camera = new THREE.PerspectiveCamera(FOV, window.innerWidth / window.innerHeight, 1, 1e7);

  const terrain = await createRegionTerrain({ dataBase, renderer, segments: [320, 512, 768, 1024][q] });
  scene.add(terrain.group);
  let village: Village | null = null;
  try {
    village = await createVillage({ dataBase, renderer, maskSize: [1536, 2048, 3072, 4096][q] });
    scene.add(village.group);
    const b = village.bounds;
    terrain.uniforms.uVillageHole.value.set(b.x0 + 1, b.z0 + 1, b.x1 - 1, b.z1 - 1);
    terrain.uniforms.uVillageHoleOn.value = 1;
  } catch (e) {
    console.warn('Village patch not available', e);
  }

  const sky = createSky();
  scene.add(sky.mesh);

  const set = runtime.agents;
  const agents = set ? createAgentLayer(set, village, terrain.heightAt) : null;
  if (agents) scene.add(agents.points);
  const crowd = set ? createCrowd(renderer, set, assetBase, [6, 10, 16, 24][q]) : null;
  if (crowd) scene.add(crowd.group);

  // Lights for the 3D characters only (the ground and buildings shade themselves).
  const sun = new THREE.DirectionalLight(0xffffff, 1);
  sun.color.copy(SUN_COLOUR).multiplyScalar(1 / 3);
  sun.intensity = 2.4;
  sun.position.copy(SUN_DIR).multiplyScalar(100);
  scene.add(sun, sun.target);
  scene.add(new THREE.HemisphereLight(0xa9c1dc, 0x6b5a45, 0.9));
  let envRequested = false;
  const requestEnv = () => {
    if (envRequested) return;
    envRequested = true;
    const pmrem = new THREE.PMREMGenerator(renderer);
    new HDRLoader()
      .loadAsync(`${assetBase}/env.hdri.clear_afternoon/qwantani_afternoon_puresky_2k.hdr`)
      .then((hdr) => {
        scene.environment = pmrem.fromEquirectangular(hdr).texture;
        scene.environmentIntensity = 0.5;
        hdr.dispose();
        pmrem.dispose();
      })
      .catch((e) => console.warn('Sky light not available', e));
  };

  // Village centre and the overlay ramp.
  const villageCentre = lonLatToLocal(anchors.villageLon, anchors.villageLat);
  const ramp = terrain.uniforms.uRamp.value;
  let rampFor: string | null = null;
  const overlayCache = new Map<string, number>();
  let overlayKey = '';

  // User orbit on top of the spine.
  const user = { yaw: 0, pitch: 0 };
  let dragging = false;
  let moved = 0;
  let lastX = 0;
  let lastY = 0;
  let weightNow = 0;
  let height = window.innerHeight;
  const el = renderer.domElement;
  el.addEventListener('pointerdown', (e) => {
    if (weightNow < 0.5) return;
    dragging = true;
    moved = 0;
    lastX = e.clientX;
    lastY = e.clientY;
  });
  window.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    moved += Math.abs(dx) + Math.abs(dy);
    user.yaw -= dx * 0.004;
    user.pitch = Math.max(-0.5, Math.min(0.35, user.pitch + dy * 0.002));
    lastX = e.clientX;
    lastY = e.clientY;
  });
  window.addEventListener('pointerup', (e) => {
    if (!dragging) return;
    dragging = false;
    if (moved > 6 || !agents || zoom.value < 1.5) return;
    const r = el.getBoundingClientRect();
    const i = agents.pick(camera, ((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1, r.width, r.height, 16, LOCAL_UNIFORMS.uExag.value);
    if (i < 0) return;
    selection.value = { kind: 'agent', index: i };
    if (set && set.species[i] === Species.Human) focusAgent.value = i;
  });
  el.addEventListener(
    'wheel',
    (e) => {
      if (zoom.value > 3.6) return;
      const next = zoomTarget.value - e.deltaY * 0.0011;
      zoomTarget.value = Math.max(0, Math.min(3.99, next));
    },
    { passive: true },
  );

  // Camera path.
  const pRegion = new THREE.Vector3();
  const pVillage = new THREE.Vector3();
  const pPerson = new THREE.Vector3();
  const pHead = new THREE.Vector3();
  const target = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  const groundAt = (x: number, z: number) => (village && village.contains(x, z) ? village.groundAt(x, z) : terrain.heightAt(x, z));
  let lastDayInt = -1;
  let lastResult: SimResult | null = null;
  let crowdTimer = 0;
  let lastTheme = '';
  const viraemia = () => runtime.params?.human.viraemiaDays ?? 6;

  const view: View & Record<string, unknown> = {
    id: 'local',
    scene,
    camera,
    weight: localWeight,
    terrain,
    village,
    agents,
    focus() {
      return { distance: camera.position.distanceTo(target), range: Math.max(2, camera.position.distanceTo(target) * 0.5), bokeh: 1.2 };
    },
    resize(w, h) {
      height = h;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    },
    update(f: FrameInfo) {
      const z = f.z;
      weightNow = localWeight(z);
      LOCAL_UNIFORMS.uTime.value = f.time;
      // Earth curvature only matters near the planet handoff; terrain exaggeration only at region scale.
      LOCAL_UNIFORMS.uCurvature.value = 1 - smoother((z - 1.0) / 0.6);
      const exag = 1 + 1.5 * (1 - smoother((z - 0.9) / 0.9));
      LOCAL_UNIFORMS.uExag.value = exag;

      // Who the camera follows: the agent picked, else the person the body scale follows.
      const subj = subject.value;
      const pick = focusAgent.value ?? subj?.agent ?? -1;
      if (agents && pick >= 0) agents.positionOf(pick, tmp);
      else tmp.set(villageCentre.x, 0, villageCentre.z);
      pRegion.set(0, 0, 0);
      pVillage.set(villageCentre.x, groundAt(villageCentre.x, villageCentre.z), villageCentre.z);
      pPerson.set(tmp.x, tmp.y + 1.0, tmp.z);
      const eye = crowd && pick >= 0 ? crowd.eyeHeight(pick) : 1.6;
      pHead.set(tmp.x, tmp.y + eye * 0.97, tmp.z);
      const seg = Math.min(3, Math.floor(Math.max(0, z)));
      const tb = targetBlend(z);
      const knots = [pRegion, pRegion, pVillage, pPerson, pHead];
      if (z <= 1) target.copy(pRegion);
      else target.lerpVectors(knots[seg], knots[seg + 1], tb);
      // Ground of the target (with the current exaggeration) so the camera never dips below it.
      const ty = z <= 1 ? 0 : target.y * exag;
      const alt = altitude(z);
      const pitch = THREE.MathUtils.degToRad(Math.min(84, Math.max(0, pitchDeg(z) + THREE.MathUtils.radToDeg(user.pitch) * smoother(z - 0.8))));
      const heading = THREE.MathUtils.degToRad(headingDeg(z)) + user.yaw;
      const horiz = alt * Math.tan(pitch);
      const tx = target.x;
      const tz = target.z;
      camera.position.set(tx - Math.sin(heading) * horiz, ty + alt, tz + Math.cos(heading) * horiz);
      // Keep the eye above the ground it flies over.
      const gy = groundAt(camera.position.x, camera.position.z) * exag + 1.2;
      if (camera.position.y < gy) camera.position.y = gy;
      camera.up.set(0, 1, 0);
      camera.lookAt(tx, ty, tz);
      const dist = camera.position.distanceTo(tmp.set(tx, ty, tz));
      camera.near = Math.max(0.05, Math.min(2000, dist * 0.01));
      const horizon = Math.sqrt(2 * 6.371e6 * Math.max(10, camera.position.y)) + 2e5;
      camera.far = Math.max(5e4, Math.min(5e6, horizon * 1.6));
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();

      // Haze thins with altitude (from orbit the air column is short compared with the view distance).
      LOCAL_UNIFORMS.uHaze.value = 2.3e-5 * Math.min(1, 2500 / Math.max(camera.position.y, 1));
      sky.update(camera, camera.position.y);

      // Overlay: model layer on the region terrain, faded out at village scale.
      const res = activeResult.value;
      const lid = layer.value;
      const rid = LAYER_RAMP[lid];
      if (rid && rid !== rampFor) {
        (ramp.image.data as Uint8Array).set(rampBytes(rid));
        ramp.needsUpdate = true;
        rampFor = rid;
      }
      const key = `${lid}:${res?.scenario.id}:${res?.year}:${f.day.toFixed(2)}`;
      if (key !== overlayKey && res) {
        overlayKey = key;
        overlayValues(lid, res, f.day, terrain.overlay.data, terrain.overlay.nx, terrain.overlay.ny, overlayCache);
        terrain.uniforms.uOverlay.value.needsUpdate = true;
      }
      terrain.uniforms.uOverlayOpacity.value = lid === 'none' || !rid ? 0 : 0.9 * (1 - smoother((z - 1.3) / 0.7));
      terrain.uniforms.uSpring.value = res ? springWeight(res, f.day) : 0;

      // Agents: states per integer day, glyph sizes by scale.
      if (agents) {
        const dInt = Math.floor(f.day);
        if (dInt !== lastDayInt || res !== lastResult) {
          lastDayInt = dInt;
          lastResult = res;
          agents.setDay(res, res ? runtime.infDays.get(res) ?? null : null, dInt, viraemia());
        }
        if (theme.value !== lastTheme) {
          lastTheme = theme.value;
          agents.setPalette(PALETTES[theme.value]);
          if (crowd) {
            const p = PALETTES[theme.value];
            const c = (hex: string) => new THREE.Color().setRGB(...hexToRgb(hex), THREE.SRGBColorSpace);
            crowd.setPalette([p.S, p.E, p.I, p.R, p.Dead, p.V, p.I, p.I, p.S].map(c));
          }
        }
        agents.uniforms.uPxPerRad.value = height / THREE.MathUtils.degToRad(FOV);
        agents.uniforms.uMinPx.value = 1.4 + 4.6 * smoother((z - 1.3) / 0.8);
        // Agents appear as the region comes into view and step back once the person fills the frame.
        agents.uniforms.uAlpha.value = smoother((z - 0.92) / 0.3) * (1 - 0.6 * smoother((z - 3.1) / 0.4));
      }

      // 3D characters near the camera at street level.
      if (crowd && agents && set) {
        if (z > 2.45) requestEnv();
        crowdTimer -= f.dt;
        if (z > 2.55 && crowdTimer <= 0) {
          crowdTimer = 0.3;
          const near: { i: number; d: number }[] = [];
          const radius = 90;
          const list = agents.villageAgents.length ? agents.villageAgents : new Int32Array(0);
          const consider = (i: number) => {
            agents.positionOf(i, tmp);
            const d = Math.hypot(tmp.x - tx, tmp.z - tz);
            if (d < radius) near.push({ i, d });
          };
          for (const i of list) consider(i);
          if (pick >= 0 && !agents.inVillage(pick)) consider(pick);
          near.sort((a, b) => a.d - b.d);
          const shown = crowd.assign(near.map((n) => n.i), (i, out) => agents.positionOf(i, out), (i) => agents.stateOf(i), pick, exag);
          agents.setHidden(shown);
        } else if (z <= 2.55 && crowdTimer !== -1) {
          crowdTimer = -1;
          crowd.assign([], (i, out) => agents.positionOf(i, out), (i) => agents.stateOf(i), -1, exag);
          agents.setHidden([]);
        }
        crowd.group.visible = z > 2.55;
        crowd.update(f.dt);
      }
      if (village) village.setDetail(z > 1.7);
    },
  };
  return view;
}

/** Blend weight of the spring imagery: full in April and May, none from July to February. */
function springWeight(res: SimResult, day: number): number {
  const d = new Date(Date.UTC(res.year, 0, 1 + Math.floor(day)));
  const doy = (d.getTime() - Date.UTC(res.year, 0, 1)) / 864e5;
  // Ramps up through March, holds April and May, ramps down through June.
  if (doy < 59 || doy > 181) return 0;
  if (doy < 90) return (doy - 59) / 31;
  if (doy < 151) return 1;
  return 1 - (doy - 151) / 30;
}
