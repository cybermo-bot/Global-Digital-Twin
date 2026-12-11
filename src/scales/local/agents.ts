// Display agents in the earth-local view: every sampled human, horse, bird and mosquito as one point
// system, coloured and shaped by its state on the current day (the same glyphs as the legend).
//
// Outside the village an agent sits at its sampled position in its model cell. Inside the village
// patch, agents are placed where the mapped world says they would be: people at the walls of the
// mapped buildings (chosen by footprint area), horses in the mapped farmyards, birds over the wetland
// and trees, mosquitoes along the drains and marsh edges. The placement is a seeded display choice;
// the states always come from the population model through src/sim/agents.ts.

import * as THREE from 'three';
import { AState, Species, statesAt, type AgentSet } from '../../sim/agents';
import type { SimResult } from '../../sim/types';
import { lonLatToLocal } from '../../render/spine';
import { hexToRgb, type StatePalette } from '../../ui/palette';
import { LOCAL_GLSL, LOCAL_UNIFORMS, hash01 } from './common';
import type { Village } from './village';

export interface AgentLayer {
  points: THREE.Points;
  /** Local position of an agent (x, ground height, z). */
  positionOf(i: number, out: THREE.Vector3): THREE.Vector3;
  inVillage(i: number): boolean;
  /** Display state of an agent on the current day. */
  stateOf(i: number): number;
  /** Indices of the agents inside the village patch. */
  villageAgents: Int32Array;
  setDay(result: SimResult | null, infDay: Int16Array | null, day: number, viraemia: number): void;
  setPalette(p: StatePalette): void;
  /** Hide or show single agents (when a full 3D model stands in for them). */
  setHidden(indices: number[]): void;
  /** Index of the agent drawn nearest a screen point, within a pixel radius, or -1. */
  pick(camera: THREE.Camera, ndcX: number, ndcY: number, width: number, height: number, radiusPx: number, exag: number): number;
  uniforms: { uAlpha: { value: number }; uMinPx: { value: number }; uPxPerRad: { value: number } };
}

/** Point in polygon (even odd). */
function inside(poly: [number, number][], x: number, z: number): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i];
    const [xj, zj] = poly[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}

function polyBounds(poly: [number, number][]) {
  let x0 = Infinity;
  let x1 = -Infinity;
  let z0 = Infinity;
  let z1 = -Infinity;
  for (const [x, z] of poly) {
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    z0 = Math.min(z0, z);
    z1 = Math.max(z1, z);
  }
  return { x0, x1, z0, z1 };
}

/** Seeded point inside a polygon by rejection sampling (falls back to its centre). */
function pointIn(poly: [number, number][], seed: number): [number, number] {
  const b = polyBounds(poly);
  for (let k = 0; k < 40; k++) {
    const x = b.x0 + hash01(seed, 100 + k) * (b.x1 - b.x0);
    const z = b.z0 + hash01(seed, 200 + k) * (b.z1 - b.z0);
    if (inside(poly, x, z)) return [x, z];
  }
  return [(b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2];
}

/** Seeded point along a polyline. */
function pointOnLine(line: [number, number][], seed: number, offset: number): [number, number] {
  const k = Math.min(line.length - 2, Math.floor(hash01(seed, 300) * (line.length - 1)));
  const t = hash01(seed, 301);
  const [x1, z1] = line[k];
  const [x2, z2] = line[k + 1];
  const len = Math.hypot(x2 - x1, z2 - z1) || 1;
  const side = hash01(seed, 302) < 0.5 ? -1 : 1;
  return [x1 + (x2 - x1) * t + ((z2 - z1) / len) * offset * side, z1 + (z2 - z1) * t - ((x2 - x1) / len) * offset * side];
}

export function createAgentLayer(
  set: AgentSet,
  village: Village | null,
  regionHeight: (x: number, z: number) => number,
): AgentLayer {
  const n = set.count;
  const pos = new Float32Array(n * 3);
  const ground = new Float32Array(n);
  const kind = new Float32Array(n);
  const seedA = new Float32Array(n);
  const state = new Float32Array(n);
  const hidden = new Float32Array(n);
  const flags = new Uint8Array(n);
  const villageList: number[] = [];

  // Buildings weighted by footprint area, as a cumulative table for seeded choice.
  const bCum: number[] = [];
  if (village) {
    let acc = 0;
    for (const b of village.buildings) {
      acc += Math.min(b.areaM2, 800);
      bCum.push(acc);
    }
  }
  const pickBuilding = (u: number) => {
    const target = u * bCum[bCum.length - 1];
    let lo = 0;
    let hi = bCum.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (bCum[mid] >= target) hi = mid;
      else lo = mid + 1;
    }
    return village!.buildings[lo];
  };

  for (let i = 0; i < n; i++) {
    const sp = set.species[i];
    kind[i] = sp;
    seedA[i] = (set.seed[i] % 100000) / 100000;
    let { x, z } = lonLatToLocal(set.lon[i], set.lat[i]);
    const s = set.seed[i];
    if (village && village.contains(x, z) && village.buildings.length) {
      flags[i] = 1;
      villageList.push(i);
      if (sp === Species.Human) {
        // At a wall of a building, a metre or two out from it.
        const b = pickBuilding(hash01(s, 1));
        const k = Math.floor(hash01(s, 2) * b.ring.length);
        const [x1, z1] = b.ring[k];
        const [x2, z2] = b.ring[(k + 1) % b.ring.length];
        const t = 0.2 + 0.6 * hash01(s, 3);
        const len = Math.hypot(x2 - x1, z2 - z1) || 1;
        let nx = (z2 - z1) / len;
        let nz = -(x2 - x1) / len;
        const mx = x1 + (x2 - x1) * t;
        const mz = z1 + (z2 - z1) * t;
        if ((mx - b.cx) * nx + (mz - b.cz) * nz < 0) {
          nx = -nx;
          nz = -nz;
        }
        const d = 1.2 + 2.5 * hash01(s, 4);
        x = mx + nx * d;
        z = mz + nz * d;
      } else if (sp === Species.Horse && village.yards.length) {
        [x, z] = pointIn(village.yards[Math.floor(hash01(s, 5) * village.yards.length)], s);
      } else if (sp === Species.Bird && village.wetlands.length) {
        // Two thirds over the marsh, the rest around the houses (sparrows, doves).
        if (hash01(s, 6) < 0.66) [x, z] = pointIn(village.wetlands[Math.floor(hash01(s, 7) * village.wetlands.length)], s);
        else {
          const b = pickBuilding(hash01(s, 8));
          x = b.cx + (hash01(s, 9) - 0.5) * 30;
          z = b.cz + (hash01(s, 10) - 0.5) * 30;
        }
      } else if (sp === Species.Mosquito) {
        const u = hash01(s, 11);
        if (u < 0.5 && village.waterways.length) [x, z] = pointOnLine(village.waterways[Math.floor(hash01(s, 12) * village.waterways.length)], s, 1 + 6 * hash01(s, 13));
        else if (u < 0.8 && village.wetlands.length) [x, z] = pointIn(village.wetlands[Math.floor(hash01(s, 14) * village.wetlands.length)], s);
        else {
          // Around houses: water jars, gutters, blocked drains.
          const b = pickBuilding(hash01(s, 15));
          x = b.cx + (hash01(s, 16) - 0.5) * 24;
          z = b.cz + (hash01(s, 17) - 0.5) * 24;
        }
      }
      ground[i] = village.groundAt(x, z);
    } else {
      ground[i] = regionHeight(x, z);
    }
    pos[i * 3] = x;
    pos[i * 3 + 1] = 0;
    pos[i * 3 + 2] = z;
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aGround', new THREE.BufferAttribute(ground, 1));
  g.setAttribute('aKind', new THREE.BufferAttribute(kind, 1));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seedA, 1));
  const stateAttr = new THREE.BufferAttribute(state, 1);
  stateAttr.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('aState', stateAttr);
  const hiddenAttr = new THREE.BufferAttribute(hidden, 1);
  hiddenAttr.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('aHidden', hiddenAttr);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);

  const palette = new Array(9).fill(0).map(() => new THREE.Vector3());
  const uniforms = {
    ...LOCAL_UNIFORMS,
    uAlpha: { value: 1 },
    uMinPx: { value: 1.5 },
    /** Pixels per radian of view (viewport height / vertical field of view). */
    uPxPerRad: { value: 1000 },
    uState: { value: palette },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      ${LOCAL_GLSL}
      uniform float uAlpha;
      uniform float uMinPx;
      uniform float uPxPerRad;
      uniform vec3 uState[9];
      attribute float aGround;
      attribute float aKind;
      attribute float aSeed;
      attribute float aState;
      attribute float aHidden;
      varying vec3 vColour;
      varying float vShape;
      varying float vAlpha;
      void main() {
        int st = int(aState + 0.5);
        if (aHidden > 0.5 || st == 8) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
        vec3 p = position;
        float lift = 0.9;
        float size = 1.7;
        float ph = aSeed * 6.2831;
        if (aKind > 2.5) {
          // Mosquitoes: a small erratic hover close to the ground.
          lift = 0.6 + 1.6 * fract(aSeed * 13.0) + 0.25 * sin(uTime * 7.0 + ph * 3.0);
          p.x += 0.6 * sin(uTime * 2.3 + ph);
          p.z += 0.6 * cos(uTime * 1.9 + ph * 1.7);
          size = 0.45;
        } else if (aKind > 1.5) {
          if (st == 4) { lift = 0.15; }
          else {
            // Birds: slow loops over their roost area.
            float r = 8.0 + 26.0 * fract(aSeed * 7.0);
            float w = 0.12 + 0.2 * fract(aSeed * 3.0);
            p.x += r * cos(uTime * w + ph);
            p.z += r * sin(uTime * w + ph);
            lift = 4.0 + 14.0 * fract(aSeed * 5.0) + 1.5 * sin(uTime * 0.7 + ph);
          }
          size = 0.9;
        } else if (aKind > 0.5) {
          lift = 1.2;
          size = 2.4;
        }
        p.y = aGround * uExag + lift - curvatureDrop(p.xz);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float dist = -mv.z;
        float px = size / max(dist, 0.01) * uPxPerRad;
        // Below the minimum the glyph stays legible; above it the point grows with distance.
        gl_PointSize = clamp(px, uMinPx, 64.0);
        vColour = uState[st];
        vShape = float(st);
        float aS = st == 0 ? 0.55 : 1.0;
        vAlpha = uAlpha * aS * (aKind > 2.5 && st == 0 ? 0.6 : 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vColour;
      varying float vShape;
      varying float vAlpha;
      void main() {
        vec2 q = gl_PointCoord * 2.0 - 1.0;
        float r = length(q);
        float aa = 2.0 / max(1.0, 1.0 / fwidth(q.x));
        int s = int(vShape + 0.5);
        float a;
        if (s == 0) a = 1.0 - smoothstep(0.55 - aa, 0.55 + aa, r);
        else if (s == 1) a = (1.0 - smoothstep(0.78 - aa, 0.78 + aa, r)) * smoothstep(0.42 - aa, 0.42 + aa, r);
        else if (s == 2 || s == 6 || s == 7) {
          a = 1.0 - smoothstep(0.86 - aa, 0.86 + aa, r);
          // Neuroinvasive disease: an outer ring so it stands apart from fever.
          if (s == 7) a = max(a * (1.0 - smoothstep(0.6 - aa, 0.6 + aa, r)), (1.0 - smoothstep(1.0 - aa, 1.0, r)) * smoothstep(0.78 - aa, 0.78 + aa, r));
        } else if (s == 3) {
          vec2 d = abs(q) - vec2(0.62);
          a = 1.0 - smoothstep(-aa, aa, length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - 0.08);
        } else if (s == 5) {
          vec2 d = abs(q);
          float outer = max(d.x, d.y);
          a = max((1.0 - smoothstep(0.82 - aa, 0.82 + aa, outer)) * smoothstep(0.6 - aa, 0.6 + aa, outer), 1.0 - smoothstep(0.32 - aa, 0.32 + aa, outer));
        } else {
          // Dead: a cross.
          float l1 = abs(q.x - q.y) / 1.4142;
          float l2 = abs(q.x + q.y) / 1.4142;
          a = (1.0 - smoothstep(0.14 - aa, 0.14 + aa, min(l1, l2))) * (1.0 - smoothstep(0.85, 0.95, max(abs(q.x), abs(q.y))));
        }
        a *= vAlpha;
        if (a < 0.02) discard;
        gl_FragColor = vec4(vColour, a);
      }`,
  });
  const points = new THREE.Points(g, mat);
  points.frustumCulled = false;
  points.renderOrder = 5;

  const states = new Uint8Array(n);
  const villageAgents = Int32Array.from(villageList);
  const tmp = new THREE.Vector3();

  return {
    points,
    villageAgents,
    uniforms,
    positionOf(i, out) {
      return out.set(pos[i * 3], ground[i], pos[i * 3 + 2]);
    },
    inVillage: (i) => flags[i] === 1,
    stateOf: (i) => states[i],
    setDay(result, infDay, day, viraemia) {
      if (!result || !infDay) states.fill(AState.S);
      else statesAt(set, infDay, result, Math.max(0, Math.min(result.nDays - 1, Math.floor(day))), states, viraemia);
      for (let i = 0; i < n; i++) state[i] = states[i];
      stateAttr.needsUpdate = true;
    },
    setPalette(p) {
      const c = (hex: string) => new THREE.Color().setRGB(...hexToRgb(hex), THREE.SRGBColorSpace);
      const list = [p.S, p.E, p.I, p.R, p.Dead, p.V, p.I, p.I, p.S];
      list.forEach((hex, k) => {
        const col = c(hex);
        palette[k].set(col.r, col.g, col.b);
      });
    },
    setHidden(indices) {
      hidden.fill(0);
      for (const i of indices) hidden[i] = 1;
      hiddenAttr.needsUpdate = true;
    },
    pick(camera, ndcX, ndcY, width, height, radiusPx, exag) {
      let best = -1;
      let bestD = radiusPx * radiusPx;
      const list = villageAgents.length ? villageAgents : null;
      const visit = (i: number) => {
        if (states[i] === AState.Hidden) return;
        tmp.set(pos[i * 3], ground[i] * exag + 1, pos[i * 3 + 2]).project(camera);
        if (tmp.z > 1) return;
        const dx = ((tmp.x - ndcX) * width) / 2;
        const dy = ((tmp.y - ndcY) * height) / 2;
        const d = dx * dx + dy * dy;
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      };
      if (list) for (const i of list) visit(i);
      if (best < 0) for (let i = 0; i < n; i += 1) if (!flags[i]) visit(i);
      return best;
    },
  };
}
