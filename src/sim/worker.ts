// Simulation worker: holds the world, parameters and weather, runs scenarios off the main thread.
/// <reference lib="webworker" />

import { buildWorld, type GridJson } from './world';
import { buildParams, type ParametersJson } from './params';
import { runSeason } from './model';
import { parseWeather, type WeatherJson } from './weather';
import type { ModelParams, Scenario, SimResult, WeatherYear, World } from './types';

export type WorkerRequest =
  | { type: 'init'; id: number; grid: GridJson; params: ParametersJson }
  | { type: 'weather'; id: number; year: number; json: WeatherJson; prev?: WeatherJson | null }
  | { type: 'run'; id: number; scenario: Scenario; storeCells: boolean };

export type WorkerResponse =
  | { type: 'ok'; id: number; info?: { nLand: number; zones: { id: string; label: string; cells: number }[]; governorates: string[] } }
  | { type: 'result'; id: number; result: SimResult }
  | { type: 'error'; id: number; message: string };

let world: World | null = null;
let params: ModelParams | null = null;
const weather = new Map<number, WeatherYear>();

function transferables(r: SimResult): Transferable[] {
  const out: Transferable[] = [];
  for (const a of Object.values(r.daily)) out.push((a as Float32Array).buffer);
  if (r.cells) for (const a of Object.values(r.cells)) out.push((a as Float32Array).buffer);
  const m = r.migrants;
  out.push(m.arrive.buffer, m.depart.buffer, m.season.buffer, m.histCell.buffer, m.histState.buffer);
  return out;
}

self.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data;
  try {
    if (msg.type === 'init') {
      params = buildParams(msg.params);
      world = buildWorld(msg.grid, { waterMarginFactor: params.env.waterMarginFactor });
      const zones = Object.entries(world.zones).map(([id, z]) => ({ id, label: z.label, cells: z.cells.length }));
      post({ type: 'ok', id: msg.id, info: { nLand: world.nLand, zones, governorates: world.governorates } });
    } else if (msg.type === 'weather') {
      weather.set(msg.year, parseWeather(msg.json, msg.prev ?? null));
      post({ type: 'ok', id: msg.id });
    } else if (msg.type === 'run') {
      if (!world || !params) throw new Error('Worker not initialised');
      const w = weather.get(msg.scenario.year);
      if (!w) throw new Error(`No weather loaded for ${msg.scenario.year}`);
      const result = runSeason(world, w, params, msg.scenario, { storeCells: msg.storeCells });
      (self as unknown as Worker).postMessage({ type: 'result', id: msg.id, result } satisfies WorkerResponse, transferables(result));
    }
  } catch (e) {
    post({ type: 'error', id: msg.id, message: e instanceof Error ? `${e.message}\n${e.stack ?? ''}` : String(e) });
  }
};

function post(m: WorkerResponse) {
  (self as unknown as Worker).postMessage(m);
}
