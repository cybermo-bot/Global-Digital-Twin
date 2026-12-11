// Full 3D people and animals for the individual scale: Microsoft Rocketbox characters (MIT licence,
// see ASSETS.md), loaded only when the camera first comes down to street level. A small pool of
// skinned instances stands in for the display agents nearest the camera; the person the body scale
// follows always gets one. A soft ring on the ground under each carries the agent's state colour, so
// the 3D view never hides what the model says about them.

import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { gltfLoader } from '../../render/loaders';
import { AState, Species, type AgentSet } from '../../sim/agents';
import { LOCAL_GLSL, LOCAL_UNIFORMS, hash01 } from './common';

interface Template {
  scene: THREE.Object3D;
  clips: THREE.AnimationClip[];
  /** Rotation about y that turns the model to face +z. */
  yaw: number;
}

interface Instance {
  root: THREE.Group;
  model: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  ring: THREE.Mesh;
  key: string;
  agent: number;
}

const HUMAN_MODELS: Record<number, string[]> = {
  0: ['male_child_01', 'female_teen_02'],
  1: ['male_adult_15', 'female_adult_06', 'male_farmer_01'],
  2: ['male_adult_20', 'female_adult_14', 'male_farmer_01'],
  3: ['male_elder_03', 'female_adult_14'],
  4: ['male_elder_03', 'female_adult_14'],
};

export function humanModelFor(ageBin: number, seed: number): string {
  const list = HUMAN_MODELS[ageBin] ?? HUMAN_MODELS[1];
  return `creature.human.${list[Math.floor(hash01(seed, 41) * list.length)]}`;
}

function modelFor(set: AgentSet, i: number): string {
  const sp = set.species[i];
  if (sp === Species.Human) return humanModelFor(set.ageBin[i], set.seed[i]);
  if (sp === Species.Horse) return hash01(set.seed[i], 42) < 0.5 ? 'creature.horse.rocketbox_brown' : 'creature.horse.rocketbox_lightbrown';
  return 'creature.bird.rocketbox_sparrow';
}

/** Facing of a Rocketbox rig: from the head towards the eyes (humans) or pelvis to head (animals). */
function facingYaw(scene: THREE.Object3D): number {
  scene.updateMatrixWorld(true);
  const find = (re: RegExp) => {
    let hit: THREE.Object3D | null = null;
    scene.traverse((o) => {
      if (!hit && re.test(o.name)) hit = o;
    });
    return hit as THREE.Object3D | null;
  };
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const eyeL = find(/LEye$/);
  const eyeR = find(/REye$/);
  const head = find(/Head$/);
  const pelvis = find(/Pelvis$/);
  if (eyeL && eyeR && head) {
    eyeL.getWorldPosition(a);
    eyeR.getWorldPosition(b);
    a.add(b).multiplyScalar(0.5);
    head.getWorldPosition(b);
  } else if (head && pelvis) {
    head.getWorldPosition(a);
    pelvis.getWorldPosition(b);
  } else return 0;
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  if (Math.hypot(dx, dz) < 1e-6) return 0;
  // Yaw that maps the current facing onto +z.
  return Math.atan2(dx, dz) * -1;
}

export interface Crowd {
  group: THREE.Group;
  /** Place models on the given agents (nearest first); returns the agents now drawn in 3D. */
  assign(list: number[], position: (i: number, out: THREE.Vector3) => THREE.Vector3, state: (i: number) => number, focus: number, exag: number): number[];
  update(dt: number): void;
  ready: boolean;
  /** Height of the focus agent's eyes above their feet (metres), once known. */
  eyeHeight(i: number): number;
  setPalette(colours: THREE.Color[]): void;
}

export function createCrowd(renderer: THREE.WebGLRenderer, set: AgentSet, assetBase: string, capacity: number): Crowd {
  const group = new THREE.Group();
  group.name = 'crowd';
  const templates = new Map<string, Promise<Template>>();
  const loaded = new Map<string, Template>();
  const pool: Instance[] = [];
  const heights = new Map<string, number>();
  let palette: THREE.Color[] = [];

  const ringMat = (c: THREE.Color) =>
    new THREE.ShaderMaterial({
      uniforms: { ...LOCAL_UNIFORMS, uColour: { value: c.clone() } },
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        ${LOCAL_GLSL}
        uniform vec3 uColour;
        varying vec2 vUv;
        void main() {
          float r = length(vUv * 2.0 - 1.0);
          float a = smoothstep(0.62, 0.72, r) * (1.0 - smoothstep(0.9, 1.0, r)) * 0.85 + (1.0 - smoothstep(0.0, 0.7, r)) * 0.18;
          gl_FragColor = vec4(uColour * 1.4, a);
        }`,
    });

  function load(key: string): Promise<Template> {
    let p = templates.get(key);
    if (!p) {
      p = gltfLoader(renderer)
        .loadAsync(`${assetBase}/${key}/${key}.glb`)
        .then((gltf) => {
          const scene = gltf.scene;
          // Keep the full detail mesh; the second level of detail would draw on top of it.
          scene.traverse((o) => {
            if (/_LOD1$/.test(o.name)) o.visible = false;
            const m = o as THREE.Mesh;
            if (m.isMesh) {
              m.frustumCulled = false;
              const mats = Array.isArray(m.material) ? m.material : [m.material];
              for (const mm of mats) {
                const std = mm as THREE.MeshStandardMaterial;
                if (std.isMeshStandardMaterial) {
                  std.envMapIntensity = 0.6;
                  std.roughness = Math.max(std.roughness, 0.55);
                }
              }
            }
          });
          const t: Template = { scene, clips: gltf.animations, yaw: facingYaw(scene) };
          loaded.set(key, t);
          const box = new THREE.Box3().setFromObject(scene, true);
          heights.set(key, box.max.y - box.min.y);
          return t;
        });
      templates.set(key, p);
    }
    return p;
  }

  function makeInstance(key: string, t: Template, agent: number): Instance {
    const model = cloneSkinned(t.scene);
    model.rotation.y = t.yaw;
    const root = new THREE.Group();
    root.add(model);
    const mixer = new THREE.AnimationMixer(model);
    const ring = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), ringMat(palette[0] ?? new THREE.Color(1, 1, 1)));
    ring.position.y = 0.04;
    ring.renderOrder = 4;
    root.add(ring);
    group.add(root);
    return { root, model, mixer, ring, key, agent };
  }

  function play(inst: Instance, sp: number, st: number, seed: number) {
    const t = loaded.get(inst.key)!;
    const want =
      sp === Species.Bird
        ? st === AState.Dead ? null : 'fly'
        : sp === Species.Horse
          ? hash01(seed, 51) < 0.6 ? 'graze' : 'idle'
          : st === AState.Neuro || st === AState.Fever ? 'idle' : hash01(seed, 52) < 0.35 ? 'walk_slow' : 'idle';
    inst.mixer.stopAllAction();
    const clip = want ? t.clips.find((c) => c.name === want) ?? t.clips[0] : null;
    if (clip) {
      const a = inst.mixer.clipAction(clip);
      a.time = hash01(seed, 53) * clip.duration;
      a.play();
    }
  }

  const tmp = new THREE.Vector3();
  const crowd: Crowd = {
    group,
    ready: false,
    eyeHeight(i) {
      const h = heights.get(modelFor(set, i));
      return h ? h * 0.93 : 1.6;
    },
    setPalette(colours) {
      palette = colours;
    },
    assign(list, position, state, focus, exag) {
      const want = list.slice(0, capacity);
      if (focus >= 0 && !want.includes(focus)) want.unshift(focus);
      if (want.length > capacity) want.length = capacity;
      const shown: number[] = [];
      // Release instances whose agent left the list.
      for (let k = pool.length - 1; k >= 0; k--) {
        if (!want.includes(pool[k].agent)) {
          group.remove(pool[k].root);
          pool[k].mixer.stopAllAction();
          pool.splice(k, 1);
        }
      }
      for (const i of want) {
        const st = state(i);
        if (st === AState.Hidden || (set.species[i] === Species.Mosquito)) continue;
        if (st === AState.Dead && set.species[i] !== Species.Bird) continue;
        const key = modelFor(set, i);
        let inst = pool.find((p) => p.agent === i);
        const t = loaded.get(key);
        if (!inst) {
          if (!t) {
            void load(key);
            continue;
          }
          inst = makeInstance(key, t, i);
          pool.push(inst);
          play(inst, set.species[i], st, set.seed[i]);
        }
        position(i, tmp);
        const sp = set.species[i];
        const lift = sp === Species.Bird && st !== AState.Dead ? 3 + 8 * hash01(set.seed[i], 61) : 0;
        inst.root.position.set(tmp.x, tmp.y * exag + lift, tmp.z);
        inst.root.rotation.y = hash01(set.seed[i], 62) * Math.PI * 2;
        const c = palette[st] ?? palette[0];
        if (c) (inst.ring.material as THREE.ShaderMaterial).uniforms.uColour.value.copy(c);
        const ringSize = sp === Species.Horse ? 3.2 : sp === Species.Bird ? 0.8 : 1.3;
        inst.ring.scale.setScalar(ringSize);
        inst.ring.visible = lift === 0;
        shown.push(i);
      }
      crowd.ready = pool.length > 0;
      return shown;
    },
    update(dt) {
      for (const p of pool) p.mixer.update(dt);
    },
  };
  return crowd;
}
