// Main-thread side of the nervous system twin: the worker client, the live EEG ring buffer and the
// node activity the body view paints on the cortex.

import { signal } from '@preact/signals';
import type { ConnectomeMeta } from './connectome';
import type { NcsResult, NcsState } from './ncs';
import type { BrainModulationMsg, FcResult, NeuroRequest, NeuroResponse } from './worker';

export interface ConnectomeJson extends ConnectomeMeta {
  region: number[];
  positions: number[];
  registration: { cortexBox: { min: [number, number, number]; max: [number, number, number] } };
  source: { citation: string; distribution: string; licence: string };
}

type Pending = { resolve: (v: NeuroResponse) => void; reject: (e: Error) => void };

/** Seconds of EEG kept for display. */
export const EEG_SECONDS = 10;

export class NeuroClient {
  private worker: Worker;
  private nextId = 1;
  private pending = new Map<number, Pending>();
  meta: ConnectomeJson | null = null;
  electrodes: Float32Array | null = null;
  channelNames: string[] = [];
  /** EEG ring buffer, sample-major: eeg[(sample % capacity) * channels + channel], microvolts. */
  eeg: Float32Array = new Float32Array(0);
  channels = 0;
  fs = 250;
  capacity = 0;
  /** Total samples received. */
  written = 0;
  /** Latest firing rate of every node, 0 to 1. */
  activity: Float32Array = new Float32Array(0);
  running = false;
  private mod: BrainModulationMsg = { rate: 1, drive: 1, gain: 1 };

  constructor() {
    this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (ev: MessageEvent<NeuroResponse>) => {
      const m = ev.data;
      if (m.type === 'eeg') {
        this.receive(m.data, m.channels, m.fs, m.activity);
        return;
      }
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      if (m.type === 'error') p.reject(new Error(m.message));
      else p.resolve(m);
    };
  }

  private send(msg: Omit<NeuroRequest, 'id'>, transfer: Transferable[] = []): Promise<NeuroResponse> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ ...msg, id }, transfer);
    });
  }

  async init(dataBase: string): Promise<ConnectomeJson> {
    const [meta, bin] = await Promise.all([
      fetch(`${dataBase}/neuro/connectome.json`).then((r) => {
        if (!r.ok) throw new Error(`Missing neuro/connectome.json (HTTP ${r.status})`);
        return r.json() as Promise<ConnectomeJson>;
      }),
      fetch(`${dataBase}/neuro/connectome.bin`).then((r) => {
        if (!r.ok) throw new Error(`Missing neuro/connectome.bin (HTTP ${r.status})`);
        return r.arrayBuffer();
      }),
    ]);
    this.meta = meta;
    this.activity = new Float32Array(meta.nodes);
    const res = await this.send({ type: 'init', meta, bin } as Omit<NeuroRequest, 'id'>, [bin]);
    if (res.type === 'ok' && res.electrodes) {
      this.electrodes = res.electrodes;
      this.channelNames = res.names ?? [];
    }
    return meta;
  }

  private receive(data: Float32Array, channels: number, fs: number, activity: Float32Array) {
    if (this.channels !== channels || this.fs !== fs) {
      this.channels = channels;
      this.fs = fs;
      this.capacity = Math.round(EEG_SECONDS * fs);
      this.eeg = new Float32Array(this.capacity * channels);
      this.written = 0;
    }
    const n = data.length / channels;
    for (let k = 0; k < n; k++) {
      const slot = (this.written % this.capacity) * channels;
      for (let c = 0; c < channels; c++) this.eeg[slot + c] = data[k * channels + c];
      this.written++;
    }
    this.activity = activity;
    eegTick.value++;
  }

  setRunning(on: boolean) {
    if (on === this.running) return;
    this.running = on;
    void this.send({ type: 'run', on } as Omit<NeuroRequest, 'id'>);
  }

  modulate(m: BrainModulationMsg) {
    if (m.rate === this.mod.rate && m.drive === this.mod.drive && m.gain === this.mod.gain) return;
    this.mod = m;
    void this.send({ type: 'modulate', mod: m } as Omit<NeuroRequest, 'id'>);
  }

  async ncs(state: NcsState, seed: number): Promise<NcsResult> {
    const r = await this.send({ type: 'ncs', state, seed } as Omit<NeuroRequest, 'id'>);
    if (r.type !== 'ncs') throw new Error('Unexpected response');
    return r.result;
  }

  async fc(mod: BrainModulationMsg, seconds: number, seed: number): Promise<FcResult> {
    const r = await this.send({ type: 'fc', mod, seconds, seed } as Omit<NeuroRequest, 'id'>);
    if (r.type !== 'fc') throw new Error('Unexpected response');
    return r.result;
  }

  /** Copy the last `seconds` of one channel into out (oldest first). Returns the number of samples. */
  channel(c: number, seconds: number, out: Float32Array): number {
    const want = Math.min(out.length, Math.round(seconds * this.fs), this.written, this.capacity);
    const start = this.written - want;
    for (let k = 0; k < want; k++) out[k] = this.eeg[((start + k) % this.capacity) * this.channels + c];
    return want;
  }
}

/** Increments whenever new EEG arrives (drives the live traces). */
export const eegTick = signal(0);

let client: NeuroClient | null = null;
export function neuroClient(): NeuroClient {
  if (!client) client = new NeuroClient();
  return client;
}
