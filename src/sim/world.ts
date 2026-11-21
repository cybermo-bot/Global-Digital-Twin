// Build the model World from the data bundle (public/data/region/grid.json).

import { buildZones } from './zones';
import type { World } from './types';

export interface GridLayer {
  unit: string;
  source: string;
  status: string;
  description?: string;
  values: (number | null)[];
  stats?: Record<string, number>;
}

export interface GridJson {
  meta: {
    bbox: [number, number, number, number];
    nx: number;
    ny: number;
    dLon: number;
    dLat: number;
    cellAreaKm2: number[];
  };
  layers: Record<string, GridLayer>;
  governorates: string[];
}

export interface ZoneDef {
  id: string;
  label: string;
  lon: number;
  lat: number;
  radiusKm: number;
  habitatOnly: boolean;
}

/** Named zones the what-if panel offers. Coordinates are the landmarks in data-pipeline/region.json. */
export const ZONE_DEFS: ZoneDef[] = [
  { id: 'ichkeul', label: 'Lake Ichkeul marshes', lon: 9.67, lat: 37.16, radiusKm: 12, habitatOnly: true },
  { id: 'bizerte', label: 'Bizerte lagoon shore', lon: 9.85, lat: 37.2, radiusKm: 9, habitatOnly: true },
  { id: 'gharelmelh', label: 'Ghar el Melh and Medjerda delta', lon: 10.15, lat: 37.1, radiusKm: 9, habitatOnly: true },
  { id: 'ariana', label: 'Sebkhet Ariana', lon: 10.25, lat: 36.93, radiusKm: 6, habitatOnly: true },
  { id: 'tunislake', label: 'Lake of Tunis shore', lon: 10.25, lat: 36.8, radiusKm: 7, habitatOnly: true },
  { id: 'sijoumi', label: 'Sebkhet Sijoumi', lon: 10.13, lat: 36.76, radiusKm: 5, habitatOnly: true },
  { id: 'greatertunis', label: 'Greater Tunis (urban)', lon: 10.18, lat: 36.82, radiusKm: 12, habitatOnly: false },
];

function layer(g: GridJson, id: string, required = true): Float32Array {
  const L = g.layers[id];
  const n = g.meta.nx * g.meta.ny;
  const out = new Float32Array(n);
  if (!L) {
    if (required) throw new Error(`grid.json is missing layer ${id}`);
    return out;
  }
  for (let i = 0; i < n; i++) {
    const v = L.values[i];
    out[i] = v === null || v === undefined || !Number.isFinite(v) ? NaN : v;
  }
  return out;
}

export interface WorldBuildOptions {
  /** Fraction of the smaller of water and land area in a cell that acts as shoreline breeding habitat. */
  waterMarginFactor: number;
}

export function buildWorld(g: GridJson, opts: WorldBuildOptions): World {
  const { nx, ny, bbox, dLon, dLat } = g.meta;
  const n = nx * ny;
  const land = layer(g, 'land');
  const gridToLand = new Int32Array(n).fill(-1);
  const landToGridArr: number[] = [];
  for (let i = 0; i < n; i++) {
    if (land[i] >= 0.5) {
      gridToLand[i] = landToGridArr.length;
      landToGridArr.push(i);
    }
  }
  const nLand = landToGridArr.length;
  const landToGrid = Int32Array.from(landToGridArr);
  const pick = (src: Float32Array, fallback = 0) => {
    const out = new Float32Array(nLand);
    for (let l = 0; l < nLand; l++) {
      const v = src[landToGrid[l]];
      out[l] = Number.isFinite(v) ? v : fallback;
    }
    return out;
  };

  const lon = new Float32Array(nLand);
  const lat = new Float32Array(nLand);
  const areaKm2 = new Float32Array(nLand);
  for (let l = 0; l < nLand; l++) {
    const gi = landToGrid[l];
    const row = Math.floor(gi / nx);
    const col = gi % nx;
    lon[l] = bbox[0] + (col + 0.5) * dLon;
    lat[l] = bbox[3] - (row + 0.5) * dLat;
    areaKm2[l] = g.meta.cellAreaKm2[row];
  }

  const water = pick(layer(g, 'inlandWaterKm2'));
  const wetland = pick(layer(g, 'lc_wetland'));
  const crop = pick(layer(g, 'lc_crop'));
  const grass = pick(layer(g, 'lc_grass'));
  const built = pick(layer(g, 'lc_built'));
  const tree = pick(layer(g, 'lc_tree'));
  const shrub = pick(layer(g, 'lc_shrub'));
  const habitatPerm = new Float32Array(nLand);
  const habitatTemp = new Float32Array(nLand);
  const lcGreen = new Float32Array(nLand);
  for (let l = 0; l < nLand; l++) {
    const landArea = Math.max(0, areaKm2[l] - water[l]);
    habitatPerm[l] = wetland[l] + opts.waterMarginFactor * Math.min(water[l], landArea);
    habitatTemp[l] = crop[l] + grass[l] + built[l];
    lcGreen[l] = tree[l] + shrub[l] + grass[l];
  }

  const livestock = new Float32Array(nLand);
  for (const id of ['cattle', 'sheep', 'goats']) {
    const L = g.layers[id];
    if (!L) continue;
    const v = pick(layer(g, id, false));
    for (let l = 0; l < nLand; l++) livestock[l] += v[l];
  }

  const ndvi: Float32Array[] = [];
  for (let m = 1; m <= 12; m++) {
    const id = `ndvi_m${String(m).padStart(2, '0')}`;
    ndvi.push(g.layers[id] ? pick(layer(g, id), NaN) : new Float32Array(nLand).fill(NaN));
  }

  const govRaw = pick(layer(g, 'governorate', false), -1);
  const governorate = new Int16Array(nLand);
  for (let l = 0; l < nLand; l++) governorate[l] = Number.isFinite(govRaw[l]) ? Math.round(govRaw[l]) : -1;

  const neighbours = new Int32Array(nLand * 8).fill(-1);
  const offs = [
    [-1, -1],
    [-1, 0],
    [-1, 1],
    [0, -1],
    [0, 1],
    [1, -1],
    [1, 0],
    [1, 1],
  ];
  for (let l = 0; l < nLand; l++) {
    const gi = landToGrid[l];
    const row = Math.floor(gi / nx);
    const col = gi % nx;
    offs.forEach(([dr, dc], j) => {
      const r = row + dr;
      const c = col + dc;
      if (r < 0 || r >= ny || c < 0 || c >= nx) return;
      neighbours[l * 8 + j] = gridToLand[r * nx + c];
    });
  }

  const base = {
    nx,
    ny,
    bbox,
    dLon,
    dLat,
    nLand,
    landToGrid,
    gridToLand,
    lon,
    lat,
    areaKm2,
    elevation: pick(layer(g, 'elevation')),
    habitatPerm,
    habitatTemp,
    humans: pick(layer(g, 'population')),
    horses: pick(layer(g, 'horses', false)),
    livestock,
    lcBuilt: built,
    lcCrop: crop,
    lcWetland: wetland,
    lcWater: water,
    lcGreen,
    ndvi,
    governorate,
    governorates: g.governorates ?? [],
    neighbours,
  };
  return { ...base, zones: buildZones(base, ZONE_DEFS) };
}
