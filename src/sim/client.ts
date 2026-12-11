// Main-thread client for the simulation worker.

import type { WorkerRequest, WorkerResponse } from './worker';
import type { GridJson } from './world';
import type { ParametersJson } from './params';
import type { WeatherJson } from './weather';
import type { Scenario, SimResult } from './types';

type Pending = { resolve: (v: WorkerResponse) => void; reject: (e: Error) => void };

export class SimClient {
  private worker: Worker;
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private loadedYears = new Set<number>();

  constructor() {
    this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      const p = this.pending.get(ev.data.id);
      if (!p) return;
      this.pending.delete(ev.data.id);
      if (ev.data.type === 'error') p.reject(new Error(ev.data.message));
      else p.resolve(ev.data);
    };
  }

  private send(msg: Omit<WorkerRequest, 'id'>): Promise<WorkerResponse> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ ...msg, id });
    });
  }

  async init(grid: GridJson, params: ParametersJson) {
    const r = await this.send({ type: 'init', grid, params } as Omit<WorkerRequest, 'id'>);
    return r.type === 'ok' ? r.info : undefined;
  }

  async loadWeather(year: number, json: WeatherJson, prev: WeatherJson | null) {
    if (this.loadedYears.has(year)) return;
    await this.send({ type: 'weather', year, json, prev } as Omit<WorkerRequest, 'id'>);
    this.loadedYears.add(year);
  }

  hasYear(year: number) {
    return this.loadedYears.has(year);
  }

  async run(scenario: Scenario, storeCells = true): Promise<SimResult> {
    const r = await this.send({ type: 'run', scenario, storeCells } as Omit<WorkerRequest, 'id'>);
    if (r.type !== 'result') throw new Error('Unexpected worker response');
    return r.result;
  }
}
