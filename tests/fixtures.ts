// TEST-ONLY fixtures. These numbers exist to exercise the code paths (conservation,
// determinism, monotonic responses). They are not scientific values and are never shown in
// the app. The app always loads data/parameters.json.

import { TraitTable } from '../src/sim/traits';
import { buildZones } from '../src/sim/zones';
import type { ModelParams, WeatherYear, World } from '../src/sim/types';

export function testParams(): ModelParams {
  return {
    traits: {
      a: new TraitTable({ form: 'briere', c: 1.7e-4, T0: 3, Tm: 36 }),
      EFD: new TraitTable({ form: 'quadratic', c: 0.05, T0: 5, Tm: 34 }),
      pEA: new TraitTable({ form: 'quadratic', c: 0.004, T0: 6, Tm: 36, max: 1 }),
      MDR: new TraitTable({ form: 'briere', c: 4e-5, T0: 4, Tm: 38 }),
      lf: new TraitTable({ form: 'linear', c: -1.5, intercept: 60, T0: 0, Tm: 38 }),
      c: new TraitTable({ form: 'quadratic', c: 0.003, T0: 12, Tm: 34, max: 1 }),
      b: new TraitTable({ form: 'quadratic', c: 0.003, T0: 12, Tm: 34, max: 1 }),
      PDR: new TraitTable({ form: 'briere', c: 7e-5, T0: 11, Tm: 40 }),
    },
    mosq: {
      eipStages: 3,
      sexRatio: 0.5,
      stage: { eggFrac: 0.12, larvaFrac: 0.73, pupaFrac: 0.15, eggMortShare: 0.1, larvaMortShare: 0.75, pupaMortShare: 0.15 },
      K0: 2e5,
      birdFeedFraction: 0.7,
      dispersal: 0.05,
      diapause: { photoperiodIn: 13, photoperiodOut: 12, tempOut: 12, mortality: 0.01, fraction: 0.8, rampDays: 10 },
    },
    env: { lapseRate: -0.0065, rainWindowDays: 14, rainRef: 20, rainHabitatGain: 0.05, tempWindowDays: 7, urbanPermHabitat: 0.01, waterMarginFactor: 0.2 },
    hostWeight: { human: 1, horse: 3, livestock: 1 },
    bird: {
      latentPeriod: 2,
      infectiousPeriod: 4,
      wnvMortality: 0.3,
      breedingStart: 100,
      breedingEnd: 200,
      fledglingsPerAdult: 1.5,
      densityUrban: 400,
      densityAgricultural: 100,
      densityWetland: 300,
      densityGreen: 80,
      dispersal: 0.02,
      initialSeroprevalence: 0.05,
    },
    migration: {
      springStart: 70,
      springEnd: 140,
      autumnStart: 220,
      autumnEnd: 300,
      prevalence: 0.02,
      agentWeight: 50,
      passagePerSeason: 400,
      stopoverDays: 5,
      moveProb: 0.3,
    },
    horse: { latentPeriod: 7, infectiousPeriod: 4, pClinical: 0.1, cfrClinical: 0.3, vaccineEfficacy: 0.9, initialSeroprevalence: 0.2 },
    human: {
      incubationMean: 6,
      incubationShape: 4,
      pFever: 0.2,
      pNeuroByAge: [0.002, 0.005, 0.02],
      ageBins: ['0-39', '40-64', '65+'],
      ageShares: [0.6, 0.3, 0.1],
      lengthOfStay: 10,
      cfrNeuro: 0.1,
      feverDuration: 7,
      viraemiaDays: 5,
      initialSeroprevalence: 0.05,
    },
    surv: { reportNeuro: 0.7, reportFever: 0.05, delayDays: 7, deadBirdFindProb: 0.01, deadBirdThreshold: 3 },
    system: { bedsPer1000: 2, bedShare: 0.02, vetCapacityPerWeek: 20 },
    intervention: {
      larvicidingEfficacy: 0.8,
      larvicidingResidualDays: 7,
      drainageReduction: 0.6,
      messagingBiteReduction: 0.3,
      messagingDelayDays: 7,
    },
    cost: {
      larvicidingPerKm2: 1,
      drainagePerKm2: 10,
      horseVaccineDose: 0.05,
      hospitalisedNeuro: 5,
      feverCase: 0.2,
      messagingCampaign: 20,
      unit: 'test units',
    },
  };
}

/** A small synthetic grid: land with a wetland band and a town. */
export function testWorld(nx = 24, ny = 18): World {
  const bbox: [number, number, number, number] = [10, 36.8, 10 + nx * 0.0125, 36.8 + ny * 0.01];
  const n = nx * ny;
  const gridToLand = new Int32Array(n);
  const landToGrid = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    gridToLand[i] = i;
    landToGrid[i] = i;
  }
  const f = () => new Float32Array(n);
  const lon = f();
  const lat = f();
  const areaKm2 = f();
  const elevation = f();
  const habitatPerm = f();
  const habitatTemp = f();
  const humans = f();
  const horses = f();
  const livestock = f();
  const lcBuilt = f();
  const lcCrop = f();
  const lcWetland = f();
  const lcWater = f();
  const lcGreen = f();
  const governorate = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    const r = Math.floor(i / nx);
    const c = i % nx;
    lon[i] = bbox[0] + (c + 0.5) * 0.0125;
    lat[i] = bbox[3] - (r + 0.5) * 0.01;
    areaKm2[i] = 1.23;
    elevation[i] = 10 + r * 2;
    const wet = Math.abs(c - nx / 3) < 2 ? 0.4 : 0.02;
    const town = Math.hypot(c - (2 * nx) / 3, r - ny / 2) < 4;
    lcWetland[i] = wet;
    lcWater[i] = wet > 0.1 ? 0.2 : 0;
    lcBuilt[i] = town ? 0.8 : 0.05;
    lcCrop[i] = town ? 0.1 : 0.6;
    lcGreen[i] = 0.2;
    habitatPerm[i] = wet + 0.2 * Math.min(lcWater[i], 1);
    habitatTemp[i] = lcCrop[i] + lcBuilt[i];
    humans[i] = town ? 4000 : 150;
    horses[i] = town ? 2 : 6;
    livestock[i] = town ? 5 : 60;
    governorate[i] = c < nx / 2 ? 0 : 1;
  }
  const neighbours = new Int32Array(n * 8).fill(-1);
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
  for (let i = 0; i < n; i++) {
    const r = Math.floor(i / nx);
    const c = i % nx;
    offs.forEach(([dr, dc], j) => {
      const rr = r + dr;
      const cc = c + dc;
      if (rr >= 0 && rr < ny && cc >= 0 && cc < nx) neighbours[i * 8 + j] = rr * nx + cc;
    });
  }
  const base = {
    nx,
    ny,
    bbox,
    dLon: 0.0125,
    dLat: 0.01,
    nLand: n,
    landToGrid,
    gridToLand,
    lon,
    lat,
    areaKm2,
    elevation,
    habitatPerm,
    habitatTemp,
    humans,
    horses,
    livestock,
    lcBuilt,
    lcCrop,
    lcWetland,
    lcWater,
    lcGreen,
    ndvi: Array.from({ length: 12 }, () => new Float32Array(n).fill(0.4)),
    governorate,
    governorates: ['West', 'East'],
    neighbours,
  };
  const zones = buildZones(base, [
    { id: 'wet', label: 'Wetland band', lon: lon[Math.floor(nx / 3)], lat: lat[Math.floor(ny / 2) * nx], radiusKm: 30, habitatOnly: true },
    { id: 'empty', label: 'Empty zone', lon: 0, lat: 0, radiusKm: 1, habitatOnly: false },
  ]);
  return { ...base, zones };
}

/** Smooth Mediterranean-like annual cycle: TEST-ONLY. */
export function testWeather(year = 2018, warm = 0): WeatherYear {
  const nDays = 365;
  const pts = [
    { id: 'a', lon: 10.05, lat: 36.85, elevation: 10 },
    { id: 'b', lon: 10.25, lat: 36.85, elevation: 20 },
    { id: 'c', lon: 10.05, lat: 36.95, elevation: 30 },
    { id: 'd', lon: 10.25, lat: 36.95, elevation: 15 },
  ];
  const tmean = pts.map((_, p) => {
    const a = new Float32Array(nDays);
    for (let d = 0; d < nDays; d++) a[d] = 18.5 + warm + 8.5 * Math.sin(((d - 110) / 365) * 2 * Math.PI) + p * 0.2;
    return a;
  });
  const precip = pts.map(() => {
    const a = new Float32Array(nDays);
    for (let d = 0; d < nDays; d++) {
      const wet = d < 100 || d > 270;
      a[d] = wet && d % 5 === 0 ? 8 : d % 23 === 0 ? 3 : 0;
    }
    return a;
  });
  return { year, nDays, points: pts, tmean, precip, source: 'test' };
}
