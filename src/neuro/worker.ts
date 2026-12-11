// Nervous system worker: runs the virtual brain in real time and the slower studies on request, so
// the render loop never waits for them.
//
// While running, every `chunkMs` of simulated time it posts:
//   - the 19 EEG channels (average reference, microvolts) sampled at 250 Hz,
//   - the latest source of every node, normalised for display (0 rest, 1 strongly depolarised).
// On request it computes a median nerve conduction study or a resting-state functional connectivity
// matrix (66 regions, simulated BOLD).
/// <reference lib="webworker" />

import { BrainNetwork } from './brain';
import { aggregate, parseConnectome, type Connectome, type ConnectomeMeta } from './connectome';
import { ELECTRODES, electrodePositions, headFromCortex, leadField, project } from './eeg';
import { nerveConduction, type NcsResult, type NcsState } from './ncs';
import { neuroParams, type NeuroParams } from './params';
import { functionalConnectivity, type FcResult } from './fc';

export const EEG_FS = 250;

export interface BrainModulationMsg {
  rate: number;
  drive: number;
  gain: number;
}

export type NeuroRequest =
  | { type: 'init'; id: number; meta: ConnectomeMeta & { registration: { cortexBox: { min: number[]; max: number[] } } }; bin: ArrayBuffer }
  | { type: 'modulate'; id: number; mod: BrainModulationMsg }
  | { type: 'run'; id: number; on: boolean }
  | { type: 'ncs'; id: number; state: NcsState; seed: number }
  | { type: 'fc'; id: number; mod: BrainModulationMsg; seconds: number; seed: number };

export type { FcResult };

export type NeuroResponse =
  | { type: 'ok'; id: number; electrodes?: Float32Array; names?: string[] }
  | { type: 'eeg'; id: 0; t0: number; fs: number; channels: number; data: Float32Array; activity: Float32Array }
  | { type: 'ncs'; id: number; result: NcsResult }
  | { type: 'fc'; id: number; result: FcResult }
  | { type: 'error'; id: number; message: string };

const P: NeuroParams = neuroParams();
let conn: Connectome | null = null;
let regions: Connectome | null = null;
let regionLabels: string[] = [];
let net: BrainNetwork | null = null;
let L: Float32Array | null = null;
let running = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let mod: BrainModulationMsg = { rate: 1, drive: 1, gain: 1 };
const chunkMs = 100;

function post(m: NeuroResponse, transfer: Transferable[] = []) {
  (self as unknown as Worker).postMessage(m, transfer);
}

export function applyMod(n: BrainNetwork, m: BrainModulationMsg) {
  n.modulation.rate.fill(m.rate);
  n.modulation.drive.fill(m.drive);
  n.modulation.gain.fill(m.gain);
}

function loop() {
  if (!running || !net || !L || !conn) return;
  const t0 = performance.now();
  const every = Math.round(1000 / EEG_FS / P.net.dtMs);
  const samples = Math.round((chunkMs / 1000) * EEG_FS);
  const m = ELECTRODES.length;
  const data = new Float32Array(samples * m);
  const src = new Float64Array(conn.n);
  const out = new Float32Array(m);
  let k = 0;
  const startTime = net.time;
  net.run(chunkMs / 1000, every, () => {
    if (k >= samples) return;
    for (let i = 0; i < conn!.n; i++) src[i] = net!.source(i);
    project(L!, src, out);
    for (let e = 0; e < m; e++) data[k * m + e] = out[e] * P.eeg.gain;
    k++;
  });
  // Display activity: the firing rate of each column relative to its maximum 2 e0.
  const activity = new Float32Array(conn.n);
  for (let i = 0; i < conn.n; i++) activity[i] = net.rate(i) / (2 * P.jr.e0);
  post({ type: 'eeg', id: 0, t0: startTime, fs: EEG_FS, channels: m, data, activity }, [data.buffer, activity.buffer]);
  const spent = performance.now() - t0;
  // Stay close to real time; if the machine is slower, run as fast as it can.
  timer = setTimeout(loop, Math.max(0, chunkMs - spent));
}

self.onmessage = (ev: MessageEvent<NeuroRequest>) => {
  const msg = ev.data;
  try {
    if (msg.type === 'init') {
      conn = parseConnectome(msg.meta, msg.bin);
      const region = (msg.meta as unknown as { region: number[] }).region;
      regions = aggregate(conn, region, msg.meta.regions.length);
      regionLabels = msg.meta.regions.map((r) => r.code);
      const box = msg.meta.registration.cortexBox;
      const head = headFromCortex(box.min as [number, number, number], box.max as [number, number, number], P.eeg.scalpOffsetMm / 1000);
      const el = electrodePositions(head);
      L = leadField(conn.positions, head, el, P.eeg.conductivity);
      net = new BrainNetwork(conn, P.jr, P.net, 5);
      applyMod(net, mod);
      // Warm up past the initial transient so the first traces already look like a resting EEG.
      net.run(1, 1000, () => {});
      post({ type: 'ok', id: msg.id, electrodes: el, names: [...ELECTRODES] });
    } else if (msg.type === 'modulate') {
      mod = msg.mod;
      if (net) applyMod(net, mod);
      post({ type: 'ok', id: msg.id });
    } else if (msg.type === 'run') {
      const was = running;
      running = msg.on;
      if (running && !was) loop();
      if (!running && timer) clearTimeout(timer);
      post({ type: 'ok', id: msg.id });
    } else if (msg.type === 'ncs') {
      post({ type: 'ncs', id: msg.id, result: nerveConduction(P.ncs, P.axon, msg.state, msg.seed) });
    } else if (msg.type === 'fc') {
      post({ type: 'fc', id: msg.id, result: functionalConnectivity(regions!, regionLabels, P, msg.mod, msg.seconds, msg.seed) });
    }
  } catch (e) {
    post({ type: 'error', id: msg.id, message: e instanceof Error ? e.message : String(e) });
  }
};
