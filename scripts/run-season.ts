// Run one season on the real data bundle from the command line and print a summary.
//   npx tsx scripts/run-season.ts [year] [--json] [--seed n] [--set key=value ...]
// Used for smoke tests, calibration and the backtest.

import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildParams, type ParametersJson } from '../src/sim/params';
import { buildWorld, type GridJson } from '../src/sim/world';
import { parseWeather, type WeatherJson } from '../src/sim/weather';
import { runSeason, weekly } from '../src/sim/model';
import type { Scenario } from '../src/sim/types';

const root = resolve(import.meta.dirname, '..');
const readJson = <T>(p: string): T => JSON.parse(readFileSync(resolve(root, p), 'utf8')) as T;

export function loadBundle() {
  const grid = readJson<GridJson>('public/data/region/grid.json');
  const pj = readJson<ParametersJson>('data/parameters.json');
  const params = buildParams(pj);
  const world = buildWorld(grid, { waterMarginFactor: params.env.waterMarginFactor });
  return { grid, pj, params, world };
}

export function loadWeather(year: number) {
  const p = `public/data/region/weather/${year}.json`;
  const cur = readJson<WeatherJson>(p);
  const pp = `public/data/region/weather/${year - 1}.json`;
  const prev = existsSync(resolve(root, pp)) ? readJson<WeatherJson>(pp) : null;
  return parseWeather(cur, prev);
}

export function baselineScenario(year: number, seed = 20180601): Scenario {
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

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const args = process.argv.slice(2);
  const year = Number(args.find((a) => /^\d{4}$/.test(a)) ?? 2018);
  const overrides: Record<string, number> = {};
  for (let i = 0; i < args.length; i++) if (args[i] === '--set') {
    const [k, v] = args[++i].split('=');
    overrides[k] = Number(v);
  }
  const { params, world } = loadBundle();
  const weather = loadWeather(year);
  const si = args.indexOf('--seed');
  const sc = { ...baselineScenario(year, si >= 0 ? Number(args[si + 1]) : undefined), overrides };
  const t0 = performance.now();
  const r = runSeason(world, weather, params, sc, { storeCells: false });
  const ms = performance.now() - t0;
  if (args.includes('--json')) {
    console.log(JSON.stringify({ year, ms, summary: r.summary, events: r.events }, null, 1));
  } else {
    console.log(`Season ${year}: ${ms.toFixed(0)} ms, land cells ${world.nLand}`);
    console.table(
      Object.fromEntries(
        Object.entries(r.summary)
          .filter(([, v]) => typeof v === 'number' || v === null)
          .map(([k, v]) => [k, typeof v === 'number' ? Number(v.toFixed(2)) : v]),
      ),
    );
    const wk = weekly(r.daily.humanReported);
    const mq = weekly(r.daily.mosqActive);
    const peakM = Math.max(...mq);
    console.log('week  reported  mosq(rel)  suit');
    const suit = weekly(r.daily.suitability);
    for (let w = 0; w < wk.length; w++) {
      if (w % 2 === 0) console.log(String(w + 1).padStart(4), String(wk[w].toFixed(1)).padStart(9), (mq[w] / peakM).toFixed(2).padStart(10), (suit[w] / 7).toFixed(2).padStart(5));
    }
    console.log(r.events.map((e) => `${e.kind}@${e.day}`).join('  '));
  }
}
