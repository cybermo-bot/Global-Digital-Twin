// Boot sequence: data bundle, simulation worker, baseline season, renderer and views.
// Designed to reach an interactive first frame in under five seconds on a mid-range laptop.

import paramsJson from '../data/parameters.json';
import { SimClient } from './sim/client';
import { buildWorld, type GridJson } from './sim/world';
import { buildParams, type ParametersJson } from './sim/params';
import { sampleAgents, infectionDays } from './sim/agents';
import type { Scenario, SimResult } from './sim/types';
import type { WeatherJson } from './sim/weather';
import { anchors } from './render/spine';
import { Engine, QUALITY } from './render/engine';
import { runtime } from './runtime';
import {
  autoQuality,
  baseline,
  baselineResult,
  bootError,
  bootMessage,
  bootProgress,
  day,
  fps,
  forkResult,
  online,
  playing,
  quality,
  ready,
  reducedMotion,
  speed,
  zoom,
  zoomTarget,
  type Quality,
} from './state/store';
import { verifyBundle } from './data/bundle';
import { effect } from '@preact/signals';

export const DATA_BASE = './data';

async function getJson<T>(path: string): Promise<T> {
  const r = await fetch(`${DATA_BASE}/${path}`);
  if (!r.ok) throw new Error(`Missing data file ${path} (HTTP ${r.status})`);
  return (await r.json()) as T;
}

/** The season as it happened. `seed` picks one of its possible runs (?seed= in the address). */
export function defaultScenario(year: number, seed = 20180601): Scenario {
  return {
    id: 'baseline',
    label: 'As it happened',
    seed,
    year,
    climate: { dT: 0, rainFactor: 1 },
    surveillance: { deadBird: false },
    interventions: [],
  };
}

export async function ensureYear(year: number) {
  const sim = runtime.sim!;
  if (sim.hasYear(year)) return;
  const cur = await getJson<WeatherJson>(`region/weather/${year}.json`);
  let prev: WeatherJson | null = null;
  try {
    prev = await getJson<WeatherJson>(`region/weather/${year - 1}.json`);
  } catch {
    prev = null;
  }
  await sim.loadWeather(year, cur, prev);
  runtime.weatherMeta[year] = { end: cur.end, start: cur.start };
}

/** Run a scenario and attach display-agent infection days. */
export async function runScenario(s: Scenario): Promise<SimResult> {
  await ensureYear(s.year);
  const r = await runtime.sim!.run(s, true);
  runtime.infDays.set(r, infectionDays(runtime.agents!, runtime.world!, runtime.params!, r));
  return r;
}

export async function boot(params: URLSearchParams) {
  const t0 = performance.now();
  try {
    bootMessage.value = 'boot.data';
    bootProgress.value = 0.05;
    const year = Number(params.get('year') ?? 2018);
    const q = params.get('quality') as Quality | null;
    if (q && q in QUALITY) {
      quality.value = q;
      autoQuality.value = false;
    }

    const [grid] = await Promise.all([getJson<GridJson>('region/grid.json')]);
    runtime.grid = grid;
    bootProgress.value = 0.2;
    void verifyBundle(DATA_BASE).then((v) => (runtime.integrity = v));

    try {
      const v = await getJson<{ name: string; center: [number, number] }>('village/meta.json');
      if (v.center) {
        anchors.villageLon = v.center[0];
        anchors.villageLat = v.center[1];
      }
      runtime.village = v;
    } catch {
      runtime.village = null;
    }
    anchors.regionLon = (grid.meta.bbox[0] + grid.meta.bbox[2]) / 2;
    anchors.regionLat = (grid.meta.bbox[1] + grid.meta.bbox[3]) / 2;

    // Main-thread copies of the world and parameters (agents, inspector, provenance).
    runtime.paramsJson = paramsJson as unknown as ParametersJson;
    runtime.params = buildParams(runtime.paramsJson);
    runtime.world = buildWorld(grid, { waterMarginFactor: runtime.params.env.waterMarginFactor });

    bootMessage.value = 'boot.sim';
    runtime.sim = new SimClient();
    const info = await runtime.sim.init(grid, runtime.paramsJson);
    runtime.zones = info?.zones ?? [];
    bootProgress.value = 0.35;

    const seedParam = Number(params.get('seed'));
    const scenario = defaultScenario(year, Number.isInteger(seedParam) && seedParam > 0 ? seedParam : undefined);
    baseline.value = scenario;
    const budget = QUALITY[quality.value].agentBudget;
    runtime.agents = sampleAgents(
      runtime.world,
      runtime.params,
      scenario,
      {
        humans: Math.round(budget * 0.4),
        horses: Math.round(budget * 0.06),
        birds: Math.round(budget * 0.22),
        mosquitoes: Math.round(budget * 0.32),
      },
      scenario.seed,
    );
    const result = await runScenario(scenario);
    baselineResult.value = result;
    bootProgress.value = 0.6;

    bootMessage.value = 'boot.scene';
    const canvas = document.getElementById('scene') as HTMLCanvasElement;
    const engine = new Engine(canvas, quality.value);
    runtime.engine = engine;
    engine.resize(window.innerWidth, window.innerHeight);
    window.addEventListener('resize', () => engine.resize(window.innerWidth, window.innerHeight));

    const { createLocalView } = await import('./scales/local/localView');
    const local = await createLocalView({ renderer: engine.renderer, quality: engine.quality, dataBase: DATA_BASE });
    engine.addView(local);
    runtime.local = local;
    bootProgress.value = 0.8;

    // Planet and body views load in parallel and never block the first frame.
    void loadOptionalViews(engine);

    let zoomVel = 0;
    engine.onFrame = (dt, time) => {
      // Critically damped spring towards the zoom target: physical easing, interruptible at any point.
      const k = reducedMotion.value ? 60 : 9;
      const target = zoomTarget.value;
      const zNow = zoom.value;
      zoomVel += (k * (target - zNow) - 2 * Math.sqrt(k) * zoomVel) * dt;
      let zNext = zNow + zoomVel * dt;
      if (Math.abs(target - zNext) < 1e-4 && Math.abs(zoomVel) < 1e-3) {
        zNext = target;
        zoomVel = 0;
      }
      if (zNext !== zNow) zoom.value = zNext;
      if (playing.value && baselineResult.value) {
        const n = baselineResult.value.nDays;
        const next = day.value + speed.value * dt;
        if (next >= n - 1) {
          day.value = n - 1;
          playing.value = false;
        } else day.value = next;
      }
      runtime.dayFrac = day.value;
      return { z: zoom.value, dt, time, day: day.value, width: window.innerWidth, height: window.innerHeight };
    };
    engine.onFps = (f) => (fps.value = f);
    engine.onSlow = () => {
      if (!autoQuality.value) return;
      const order: Quality[] = ['ultra', 'high', 'medium', 'low'];
      const i = order.indexOf(quality.value);
      if (i < order.length - 1) quality.value = order[i + 1];
    };
    effect(() => {
      const q = quality.value;
      if (runtime.engine && runtime.engine.quality !== QUALITY[q]) runtime.engine.setQuality(q);
    });
    effect(() => {
      // Re-attach agent states whenever the visible result changes.
      void forkResult.value;
    });
    window.addEventListener('online', () => (online.value = true));
    window.addEventListener('offline', () => (online.value = false));

    engine.start();
    bootProgress.value = 1;
    ready.value = true;
    runtime.bootMs = performance.now() - t0;
    // Expose a small hook for automated tests and the capture tool.
    (window as unknown as { sentinel: unknown }).sentinel = runtime;
  } catch (e) {
    console.error(e);
    bootError.value = e instanceof Error ? e.message : String(e);
  }
}

async function loadOptionalViews(engine: Engine) {
  try {
    const mod = await import('./scales/planet/index');
    const planet = await mod.createPlanetView({
      renderer: engine.renderer,
      quality: engine.quality,
      dataBase: DATA_BASE,
      getMonth: () => new Date(Date.UTC(baseline.value?.year ?? 2018, 0, 1 + Math.floor(day.value))).getUTCMonth(),
    });
    engine.addView(planet);
    runtime.planet = planet;
  } catch (e) {
    console.warn('Planet view not available yet', e);
    runtime.missingViews.push('planet');
  }
  try {
    const mod = await import('./scales/body/index');
    const body = await mod.createBodyView({ renderer: engine.renderer, quality: engine.quality, assetBase: './models', dataBase: DATA_BASE });
    engine.addView(body);
    runtime.body = body;
  } catch (e) {
    console.warn('Body view not available yet', e);
    runtime.missingViews.push('body');
  }
}
