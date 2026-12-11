// Parse one year of weather from the data bundle (public/data/region/weather/<year>.json).

import { daysInYear } from './zones';
import type { WeatherYear } from './types';

export interface WeatherJson {
  source: string;
  model?: string;
  start: string;
  end: string;
  points: { id: string; lon: number; lat: number; elevation: number }[];
  vars: Record<string, (number | null)[][]>;
}

function toArrays(rows: (number | null)[][] | undefined, n: number): Float32Array[] {
  if (!rows) return [];
  return rows.map((r) => {
    const a = new Float32Array(n).fill(NaN);
    for (let d = 0; d < Math.min(n, r.length); d++) {
      const v = r[d];
      a[d] = v === null || v === undefined ? NaN : v;
    }
    return a;
  });
}

/** Fill NaN gaps by linear interpolation; leading or trailing gaps take the nearest value. */
function fillGaps(a: Float32Array): number {
  let filled = 0;
  let last = -1;
  for (let i = 0; i < a.length; i++) {
    if (Number.isFinite(a[i])) {
      if (last >= 0 && i - last > 1) {
        for (let j = last + 1; j < i; j++) {
          a[j] = a[last] + ((a[i] - a[last]) * (j - last)) / (i - last);
          filled++;
        }
      } else if (last < 0 && i > 0) {
        for (let j = 0; j < i; j++) a[j] = a[i];
        filled += i;
      }
      last = i;
    }
  }
  if (last >= 0) for (let j = last + 1; j < a.length; j++, filled++) a[j] = a[last];
  return filled;
}

/**
 * Build a WeatherYear. Days after the last observed date of a partial year are filled from the
 * previous year (flagged in `filled`, and shown as such in the UI).
 */
export function parseWeather(json: WeatherJson, prev: WeatherJson | null): WeatherYear {
  const year = Number(json.start.slice(0, 4));
  const nDays = daysInYear(year);
  const tmean = toArrays(json.vars.tmean, nDays);
  const precip = toArrays(json.vars.precip, nDays);
  const rh = json.vars.rh ? toArrays(json.vars.rh, nDays) : undefined;
  const filled = new Uint8Array(nDays);
  const prevT = prev ? toArrays(prev.vars.tmean, daysInYear(year - 1)) : undefined;
  const prevP = prev ? toArrays(prev.vars.precip, daysInYear(year - 1)) : undefined;
  const lastObserved = Math.round((Date.parse(json.end) - Date.parse(json.start)) / 86400000);
  for (let p = 0; p < tmean.length; p++) {
    for (let d = lastObserved + 1; d < nDays; d++) {
      filled[d] = 1;
      if (prevT) tmean[p][d] = prevT[p][Math.min(d, prevT[p].length - 1)];
      if (prevP) precip[p][d] = prevP[p][Math.min(d, prevP[p].length - 1)];
    }
    fillGaps(tmean[p]);
    for (let d = 0; d < nDays; d++) if (!Number.isFinite(precip[p][d])) precip[p][d] = 0;
  }
  const tail = (arrs: Float32Array[] | undefined) => arrs?.map((a) => a.slice(Math.max(0, a.length - 30)));
  return {
    year,
    nDays,
    points: json.points,
    tmean,
    precip,
    rh,
    prevTmean: tail(prevT),
    prevPrecip: tail(prevP),
    filled,
    source: json.source,
  };
}
