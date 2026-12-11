// Sentinel population model: one season, daily step, on the land cells of the region grid.
// The science is described in docs/model-spec.md. Every parameter comes from ModelParams,
// which params.ts builds from data/parameters.json (cited, data-derived, calibrated or ASSUMED).

import { Channel, KeyedRng } from './rng';
import { dayLengthHours, rateToProb } from './traits';
import { MigrantPool } from './migrants';
import { resolveZone, weekOfDay } from './zones';
import type {
  CellFields,
  DailySeries,
  Intervention,
  ModelParams,
  RunOptions,
  Scenario,
  SimEvent,
  SimResult,
  Summary,
  Trigger,
  WeatherYear,
  World,
} from './types';

/** Culex larvae pass through four instars (standard mosquito biology). */
const LARVAL_INSTARS = 4;
/** Daily mortality of immatures when it is too cold to develop at all (ASSUMED floor, documented in model-spec). */
const COLD_IMMATURE_MORTALITY = 0.05;

const DEFAULT_OPTIONS: RunOptions = { storeCells: true, spinupDays: 365 };

/** Precomputed inverse-distance weights from each land cell to its 4 nearest weather points. */
export interface WeatherWeights {
  idx: Int32Array;
  w: Float32Array;
  elevRef: Float32Array;
}

export function weatherWeights(world: World, weather: WeatherYear): WeatherWeights {
  const K = Math.min(4, weather.points.length);
  const idx = new Int32Array(world.nLand * 4).fill(-1);
  const w = new Float32Array(world.nLand * 4);
  const elevRef = new Float32Array(world.nLand);
  const coslat = Math.cos((((world.bbox[1] + world.bbox[3]) / 2) * Math.PI) / 180);
  const d2 = new Float64Array(weather.points.length);
  const order: number[] = weather.points.map((_, i) => i);
  for (let c = 0; c < world.nLand; c++) {
    for (let p = 0; p < weather.points.length; p++) {
      const dx = (weather.points[p].lon - world.lon[c]) * coslat;
      const dy = weather.points[p].lat - world.lat[c];
      d2[p] = dx * dx + dy * dy + 1e-8;
    }
    order.sort((a, b) => d2[a] - d2[b]);
    let sum = 0;
    for (let k = 0; k < K; k++) sum += 1 / d2[order[k]];
    let eref = 0;
    for (let k = 0; k < K; k++) {
      const wk = 1 / d2[order[k]] / sum;
      idx[c * 4 + k] = order[k];
      w[c * 4 + k] = wk;
      eref += wk * weather.points[order[k]].elevation;
    }
    elevRef[c] = eref;
  }
  return { idx, w, elevRef };
}

/** Rolling mean (window days) of a daily series, using the previous year's tail when available. */
function rolling(series: Float32Array, prev: Float32Array | undefined, window: number, mode: 'mean' | 'sum'): Float32Array {
  const n = series.length;
  const out = new Float32Array(n);
  const tail = prev && prev.length ? prev : series.subarray(Math.max(0, n - window));
  for (let d = 0; d < n; d++) {
    let s = 0;
    let k = 0;
    for (let j = d - window + 1; j <= d; j++) {
      if (j >= 0) s += series[j];
      else {
        const t = tail.length + j;
        s += t >= 0 ? tail[t] : series[0];
      }
      k++;
    }
    out[d] = mode === 'mean' ? s / k : s;
  }
  return out;
}

/** Deep-ish copy of params with dotted-path numeric overrides, e.g. {"mosq.K0": 2e6}. */
export function withOverrides(P: ModelParams, overrides?: Partial<Record<string, number>>): ModelParams {
  if (!overrides || Object.keys(overrides).length === 0) return P;
  const Q = structuredCloneParams(P);
  for (const [path, value] of Object.entries(overrides)) {
    if (value === undefined) continue;
    const parts = path.split('.');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let obj: any = Q;
    for (let i = 0; i < parts.length - 1; i++) {
      obj = obj[parts[i]];
      if (obj === undefined) throw new Error(`Unknown override path ${path}`);
    }
    const last = parts[parts.length - 1];
    if (typeof obj[last] !== 'number') throw new Error(`Override ${path} is not a numeric parameter`);
    obj[last] = value;
  }
  return Q;
}

function structuredCloneParams(P: ModelParams): ModelParams {
  // Trait tables are immutable and shared; everything else is plain data.
  const { traits, ...rest } = P;
  const copy = JSON.parse(JSON.stringify(rest)) as Omit<ModelParams, 'traits'>;
  return { ...copy, traits };
}

/** Resident bird population of a cell at 1 January, from habitat areas and densities. */
export function birdBaselineCell(world: World, P: ModelParams, c: number): number {
  return (
    P.bird.densityUrban * world.lcBuilt[c] +
    P.bird.densityAgricultural * world.lcCrop[c] +
    P.bird.densityWetland * world.lcWetland[c] +
    P.bird.densityGreen * world.lcGreen[c]
  );
}

/** Relative R0 as a function of temperature (Shocket et al. 2020 trait-based form), normalised to max 1. */
export function relativeR0Table(P: ModelParams): Float32Array {
  const out = new Float32Array(601);
  let max = 0;
  for (let i = 0; i <= 600; i++) {
    const T = -10 + i * 0.1;
    const a = P.traits.a.at(T);
    const b = P.traits.b.at(T);
    const c = P.traits.c.at(T);
    const lf = P.traits.lf.at(T);
    const PDR = P.traits.PDR.at(T);
    const EFD = P.traits.EFD.at(T);
    const pEA = P.traits.pEA.at(T);
    const MDR = P.traits.MDR.at(T);
    let r = 0;
    if (lf > 0 && PDR > 0) {
      const mu = 1 / lf;
      r = Math.sqrt(((a * a * b * c * Math.exp(-mu / PDR)) / mu) * ((EFD * pEA * MDR) / (mu * mu)));
    }
    out[i] = r;
    if (r > max) max = r;
  }
  if (max > 0) for (let i = 0; i <= 600; i++) out[i] /= max;
  return out;
}

function r0At(table: Float32Array, T: number): number {
  const x = (T + 10) / 0.1;
  if (x <= 0) return table[0];
  if (x >= 600) return table[600];
  const i = Math.floor(x);
  const f = x - i;
  return table[i] * (1 - f) + table[i + 1] * f;
}

function triggerDay(t: Trigger, detectionDay: number | null): number | null {
  if (t.type === 'week') return Math.max(0, (t.week - 1) * 7);
  if (detectionDay === null) return null;
  return detectionDay + t.delayDays;
}

interface ResolvedInterventions {
  drainFrac: Float32Array;
  vaccCov: Float32Array;
  larvi: { mask: Uint8Array; coverage: number; start: Trigger; durationDays: number; area: number }[];
  messaging: { mask: Uint8Array; start: Trigger; reduction: number }[];
}

function resolveInterventions(world: World, list: Intervention[], P: ModelParams): ResolvedInterventions {
  const n = world.nLand;
  const out: ResolvedInterventions = {
    drainFrac: new Float32Array(n),
    vaccCov: new Float32Array(n),
    larvi: [],
    messaging: [],
  };
  for (const iv of list) {
    const cells = resolveZone(world, iv.zone);
    if (iv.kind === 'drainage') {
      for (const c of cells) out.drainFrac[c] = Math.max(out.drainFrac[c], Math.min(1, iv.fraction));
    } else if (iv.kind === 'horseVaccination') {
      for (const c of cells) out.vaccCov[c] = Math.max(out.vaccCov[c], Math.min(1, iv.coverage));
    } else if (iv.kind === 'larviciding') {
      const mask = new Uint8Array(n);
      let area = 0;
      for (const c of cells) {
        mask[c] = 1;
        area += world.habitatPerm[c];
      }
      out.larvi.push({ mask, coverage: Math.min(1, iv.coverage), start: iv.start, durationDays: iv.durationWeeks * 7, area });
    } else if (iv.kind === 'messaging') {
      const mask = new Uint8Array(n);
      for (const c of cells) mask[c] = 1;
      out.messaging.push({ mask, start: iv.start, reduction: iv.reduction ?? P.intervention.messagingBiteReduction });
    }
  }
  return out;
}

export function runSeason(
  world: World,
  weather: WeatherYear,
  baseParams: ModelParams,
  scenario: Scenario,
  options: Partial<RunOptions> = {},
): SimResult {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const opt = { ...DEFAULT_OPTIONS, ...options };
  const P = withOverrides(baseParams, scenario.overrides);
  const nL = world.nLand;
  const nDays = weather.nDays;
  const k = Math.max(1, Math.round(P.mosq.eipStages));
  const rng = new KeyedRng(scenario.seed >>> 0);
  const dT = scenario.climate.dT;
  const rainFactor = scenario.climate.rainFactor;

  // ---------- weather derived per point ----------
  const nP = weather.points.length;
  const T7: Float32Array[] = [];
  const R14: Float32Array[] = [];
  for (let p = 0; p < nP; p++) {
    T7.push(rolling(weather.tmean[p], weather.prevTmean?.[p], P.env.tempWindowDays, 'mean'));
    R14.push(rolling(weather.precip[p], weather.prevPrecip?.[p], P.env.rainWindowDays, 'sum'));
  }
  const ww = weatherWeights(world, weather);
  const r0Table = relativeR0Table(P);

  // ---------- interventions ----------
  const iv = resolveInterventions(world, scenario.interventions, P);

  // ---------- static per cell ----------
  const Hperm = new Float32Array(nL);
  const Htemp = new Float32Array(nL);
  const birdN0 = new Float32Array(nL);
  const stopW = new Float32Array(nL);
  const ndviMean = new Float32Array(nL);
  for (let c = 0; c < nL; c++) {
    Hperm[c] = world.habitatPerm[c] * (1 - iv.drainFrac[c]) + P.env.urbanPermHabitat * world.lcBuilt[c];
    Htemp[c] = world.habitatTemp[c];
    birdN0[c] = birdBaselineCell(world, P, c);
    let s = 0;
    let m = 0;
    for (let mo = 0; mo < 12; mo++) {
      const v = world.ndvi[mo]?.[c];
      if (Number.isFinite(v)) {
        s += v;
        m++;
      }
    }
    ndviMean[c] = m ? s / m : 0.3;
    stopW[c] = (world.lcWetland[c] + 0.5 * world.lcWater[c]) * (0.5 + Math.max(0, ndviMean[c]));
  }

  // ---------- state ----------
  const ME = new Float64Array(nL); // eggs
  const ML = new Float64Array(nL * LARVAL_INSTARS); // larvae, four instars
  const MP = new Float64Array(nL); // pupae
  const AS = new Float64Array(nL); // susceptible adult females
  const AE = new Int32Array(nL * k); // exposed stages
  const AI = new Int32Array(nL); // infectious
  const alpha = new Float32Array(nL).fill(0); // active fraction (start of year: winter)
  const released = new Uint8Array(nL);
  const BS = new Float64Array(nL);
  const BE = new Int32Array(nL);
  const BI = new Int32Array(nL);
  const BR = new Float64Array(nL);
  const birdCumInf = new Float64Array(nL);
  const HS = new Float64Array(nL); // horses susceptible
  const HV = new Float64Array(nL);
  const HR = new Float64Array(nL);
  const horseCumInf = new Float64Array(nL);
  const nAge = P.human.ageShares.length;
  const US = new Float64Array(nL * nAge); // humans susceptible by age bin
  const humanCumInf = new Float64Array(nL);
  const foiBird = new Float32Array(nL);

  let vaccinatedHorses = 0;
  for (let c = 0; c < nL; c++) {
    BS[c] = birdN0[c] * (1 - P.bird.initialSeroprevalence);
    BR[c] = birdN0[c] * P.bird.initialSeroprevalence;
    const h = world.horses[c];
    const hSus = h * (1 - P.horse.initialSeroprevalence);
    const vacc = hSus * iv.vaccCov[c] * P.horse.vaccineEfficacy;
    vaccinatedHorses += h * iv.vaccCov[c];
    HS[c] = hSus - vacc;
    HV[c] = vacc;
    HR[c] = h * P.horse.initialSeroprevalence;
    const hum = world.humans[c] * (1 - P.human.initialSeroprevalence);
    for (let a = 0; a < nAge; a++) US[c * nAge + a] = hum * P.human.ageShares[a];
    const K = P.mosq.K0 * (Hperm[c] + Htemp[c] * P.env.rainHabitatGain * 0.5);
    for (let s = 0; s < LARVAL_INSTARS; s++) ML[c * LARVAL_INSTARS + s] = (0.5 * K) / LARVAL_INSTARS;
    AS[c] = 0.05 * K;
  }

  // ---------- outputs ----------
  const daily = makeDaily(nDays);
  const cells: CellFields | null = opt.storeCells
    ? {
        mosqDensity: new Float32Array(nDays * nL),
        mosqInfDensity: new Float32Array(nDays * nL),
        birdCum: new Float32Array(nDays * nL),
        birdInf: new Float32Array(nDays * nL),
        horseCum: new Float32Array(nDays * nL),
        humanCum: new Float32Array(nDays * nL),
        humanCases: new Float32Array(nDays * nL),
      }
    : null;
  const nGov = world.governorates.length;
  const nWeeks = Math.ceil(nDays / 7);
  const weeklyByGov: number[][] = Array.from({ length: nGov }, () => new Array(nWeeks).fill(0));
  const govReported = new Float64Array(nGov);
  const govNeuro = new Float64Array(nGov);
  const govInf = new Float64Array(nGov);
  const events: SimEvent[] = [];
  const reportDay = new Float32Array(nDays + 120); // reported cases by report date
  let detectionDay: number | null = null;
  let firstHumanCase = false;
  let firstHorseCase = false;
  let firstLocalBird = false;
  let cumDeadFound = 0;
  const totals = { hInf: 0, hFev: 0, hNeu: 0, hDeath: 0, hRep: 0, eInf: 0, eClin: 0, eDeath: 0, bInf: 0, bDeath: 0 };

  const migrants = new MigrantPool(world, P, scenario.seed, stopW, nDays);

  // Scratch buffers for dispersal.
  const dF = new Float64Array(nL); // float deltas
  const dI = new Int32Array(nL);
  const nbScratch = new Int32Array(8);
  const tmpAge = new Array<number>(nAge).fill(0);
  const ageProbs = new Array<number>(nAge).fill(0);
  const pNeuroAge = P.human.pNeuroByAge;

  // Environment per cell for the current day.
  const Tc = new Float32Array(nL);
  const T7c = new Float32Array(nL);
  const R14c = new Float32Array(nL);
  const rowLat = (r: number) => world.bbox[3] - (r + 0.5) * world.dLat;
  const dayLen = new Float32Array(world.ny);

  const envForDay = (d: number) => {
    const doy = d + 1;
    for (let r = 0; r < world.ny; r++) dayLen[r] = dayLengthHours(rowLat(r), doy);
    for (let c = 0; c < nL; c++) {
      let t = 0;
      let t7 = 0;
      let r14 = 0;
      for (let j = 0; j < 4; j++) {
        const p = ww.idx[c * 4 + j];
        if (p < 0) continue;
        const wj = ww.w[c * 4 + j];
        t += wj * weather.tmean[p][d];
        t7 += wj * T7[p][d];
        r14 += wj * R14[p][d];
      }
      const lapse = P.env.lapseRate * (world.elevation[c] - ww.elevRef[c]);
      Tc[c] = t + lapse + dT;
      T7c[c] = t7 + lapse + dT;
      R14c[c] = r14 * rainFactor;
    }
  };

  const diapauseUpdate = (d: number) => {
    const doy = d + 1;
    const fd = P.mosq.diapause.fraction;
    const ramp = 1 / Math.max(1, P.mosq.diapause.rampDays);
    for (let c = 0; c < nL; c++) {
      const row = Math.floor(world.landToGrid[c] / world.nx);
      const L = dayLen[row];
      let target: number;
      if (doy >= 172) {
        // After the summer solstice: shortening days induce diapause in the diapausing fraction.
        target = L < P.mosq.diapause.photoperiodIn ? 1 - fd : 1;
        if (doy >= 300) released[c] = 0;
      } else {
        if (!released[c] && doy >= 60 && L > P.mosq.diapause.photoperiodOut && T7c[c] > P.mosq.diapause.tempOut) released[c] = 1;
        target = released[c] ? 1 : 1 - fd;
      }
      const a = alpha[c];
      alpha[c] = a + Math.max(-ramp, Math.min(ramp, target - a));
    }
  };

  // Mosquito demography only (spin-up and main loop share it).
  const mosquitoDemography = (c: number, larviKill: number) => {
    const T = Tc[c];
    const al = alpha[c];
    const a = P.traits.a.at(T);
    const EFD = P.traits.EFD.at(T);
    const pEA = P.traits.pEA.at(T);
    const MDR = P.traits.MDR.at(T);
    const lf = P.traits.lf.at(T);
    const K = Math.max(1e-6, P.mosq.K0 * (Hperm[c] + P.env.rainHabitatGain * (R14c[c] / P.env.rainRef) * Htemp[c]));
    let Aall = AS[c] + AI[c];
    for (let s = 0; s < k; s++) Aall += AE[c * k + s];
    // Aquatic stages: eggs, four larval instars, pupae. Stage s takes a fraction f_s of the total
    // immature development time 1/MDR(T) (the larval fraction is split evenly over the instars, an
    // Erlang chain, so new larvae take realistic time to pupate) and a share w_s of the total
    // immature mortality -ln(pEA(T)), so the product of stage survivals equals pEA(T).
    // Density dependence is habitat limitation: eggs hatch only into free larval habitat,
    // hatch * (1 - L/K), so total larvae stay below K. Each stage is integrated exactly over the
    // day with its inflow held constant (linear ODEs), so nothing can overshoot.
    const st = P.mosq.stage;
    const Q = pEA > 1e-9 ? -Math.log(pEA) : 20;
    const devOk = MDR > 1e-9;
    const rE = devOk ? MDR / st.eggFrac : 0;
    const rL = devOk ? (MDR / st.larvaFrac) * LARVAL_INSTARS : 0;
    const rP = devOk ? MDR / st.pupaFrac : 0;
    // With no development (too cold), immatures still die at a floor rate.
    const muE = devOk ? st.eggMortShare * Q * rE : COLD_IMMATURE_MORTALITY;
    const muL = devOk ? (st.larvaMortShare / LARVAL_INSTARS) * Q * rL : COLD_IMMATURE_MORTALITY;
    const muP = devOk ? st.pupaMortShare * Q * rP : COLD_IMMATURE_MORTALITY;
    const eggs = P.mosq.sexRatio * EFD * al * Aall;
    const eggStep = stageStep(ME[c], eggs, rE + muE);
    ME[c] = eggStep.x;
    const hatch = rE * eggStep.avg;
    const kill = larviKill > 0 ? 1 - larviKill : 1;
    const o = c * LARVAL_INSTARS;
    let Lrest = 0;
    for (let s = 1; s < LARVAL_INSTARS; s++) {
      ML[o + s] *= kill;
      Lrest += ML[o + s];
    }
    ML[o] *= kill;
    // First instar: dL1/dt = hatch (1 - (L1 + Lrest)/K) - lam L1, linear in L1.
    const free = Math.max(0, 1 - Lrest / K);
    let inflow = hatch * free;
    let step = stageStep(ML[o], inflow, rL + muL + hatch / K);
    ML[o] = step.x;
    for (let s = 1; s < LARVAL_INSTARS; s++) {
      inflow = rL * step.avg;
      step = stageStep(ML[o + s], inflow, rL + muL);
      ML[o + s] = step.x;
    }
    const pupate = rL * step.avg;
    const pupStep = stageStep(MP[c], pupate, rP + muP);
    MP[c] = pupStep.x;
    const emerge = rP * pupStep.avg;
    // Adult survival: active fraction dies at 1/lf, diapausing fraction at the diapause mortality.
    const muActive = lf > 0.5 ? 1 / lf : 2.0;
    const muA = al * muActive + (1 - al) * P.mosq.diapause.mortality;
    const sA = Math.exp(-muA);
    return { a, sA, emerge, al };
  };

  // ---------- spin-up: mosquito demography only, using this year's weather from the same calendar days ----------
  for (let s = 0; s < opt.spinupDays; s++) {
    const d = (nDays - opt.spinupDays + s + nDays * 4) % nDays;
    envForDay(d);
    diapauseUpdate(d);
    for (let c = 0; c < nL; c++) {
      const { sA, emerge } = mosquitoDemography(c, 0);
      AS[c] = AS[c] * sA + emerge;
    }
    disperseFloat(AS, P.mosq.dispersal);
  }

  const birthStart = P.bird.breedingStart;
  const birthEnd = P.bird.breedingEnd;
  const birthDays = Math.max(1, birthEnd - birthStart);
  const muBirdNat = Math.log(1 + P.bird.fledglingsPerAdult) / 365; // balances annual births
  const birdAdultsAtBreeding = new Float64Array(nL);
  const pBirdLatent = rateToProb(1 / P.bird.latentPeriod);
  const pBirdRecover = rateToProb(1 / P.bird.infectiousPeriod);
  const hospitalCapacity = (sumArr(world.humans) / 1000) * P.system.bedsPer1000 * P.system.bedShare;
  const larviApplyEvery = Math.max(1, Math.round(P.intervention.larvicidingResidualDays));
  let larviApplications = 0;
  let larviAreaTreated = 0;
  const startedInterventions = new Set<number>();

  // ---------- main loop ----------
  for (let d = 0; d < nDays; d++) {
    envForDay(d);
    diapauseUpdate(d);
    const doy = d + 1;

    // Active interventions today.
    let larviToday: Float32Array | null = null;
    for (let li = 0; li < iv.larvi.length; li++) {
      const L = iv.larvi[li];
      const sd = triggerDay(L.start, detectionDay);
      if (sd === null || d < sd || d >= sd + L.durationDays) continue;
      if (!startedInterventions.has(li)) {
        startedInterventions.add(li);
        events.push({ day: d, kind: 'interventionStart', detail: 'larviciding' });
      }
      if ((d - sd) % larviApplyEvery !== 0) continue;
      larviToday ??= new Float32Array(nL);
      const kill = P.intervention.larvicidingEfficacy * L.coverage;
      for (let c = 0; c < nL; c++) if (L.mask[c]) larviToday[c] = 1 - (1 - larviToday[c]) * (1 - kill);
      larviApplications++;
      larviAreaTreated += L.area * L.coverage;
    }
    let msgFactor: Float32Array | null = null;
    for (let mi = 0; mi < iv.messaging.length; mi++) {
      const Mg = iv.messaging[mi];
      const sd = triggerDay(Mg.start, detectionDay);
      if (sd === null) continue;
      const eff = sd + P.intervention.messagingDelayDays;
      if (d === sd && !startedInterventions.has(1000 + mi)) {
        startedInterventions.add(1000 + mi);
        events.push({ day: d, kind: 'interventionStart', detail: 'messaging' });
      }
      if (d < eff) continue;
      msgFactor ??= new Float32Array(nL).fill(1);
      for (let c = 0; c < nL; c++) if (Mg.mask[c]) msgFactor[c] = Math.min(msgFactor[c], 1 - Mg.reduction);
    }

    // Migrant birds: arrivals, departures, movement, progression.
    migrants.step(d, foiBird);
    const migN = migrants.presentWeight;
    const migI = migrants.infectiousWeight;

    if (doy === birthStart) for (let c = 0; c < nL; c++) birdAdultsAtBreeding[c] = BS[c] + BR[c] + BE[c] + BI[c];
    const breeding = doy >= birthStart && doy < birthEnd;
    const survNat = Math.exp(-muBirdNat);

    let sumT = 0;
    let sumAct = 0;
    let sumRain = 0;
    let sumSuit = 0;
    let deadBirdsToday = 0;
    let sumA = 0;
    let sumActive = 0;
    let sumAI = 0;
    let sumM = 0;

    for (let c = 0; c < nL; c++) {
      const T = Tc[c];
      sumT += T;
      sumRain += R14c[c] / P.env.rainWindowDays;
      sumSuit += r0At(r0Table, T);
      const dem = mosquitoDemography(c, larviToday ? larviToday[c] : 0);
      sumAct += dem.al;
      const biteRate = dem.a * dem.al;
      const sA = dem.sA;

      // Birds available to mosquitoes in this cell (residents plus migrants).
      const NBres = BS[c] + BE[c] + BI[c] + BR[c];
      const NB = NBres + migN[c];
      const IBtot = BI[c] + migI[c];

      // Mosquito infection from infectious birds.
      const cT = P.traits.c.at(T);
      const foiM = NB > 0 ? biteRate * P.mosq.birdFeedFraction * cT * (IBtot / NB) : 0;
      const survivorsS = AS[c] * sA;
      let newE = 0;
      if (foiM > 0 && survivorsS >= 1) {
        newE = rng.at(c, d, Channel.MosqInfect).binomial(Math.round(survivorsS), rateToProb(foiM));
      }
      AS[c] = Math.max(0, survivorsS - newE) + dem.emerge;

      // Exposed stages (EIP as Erlang k) and infectious.
      const PDR = P.traits.PDR.at(T);
      const pProg = rateToProb(k * PDR);
      let hasInfected = AI[c] > 0 || newE > 0;
      for (let s = 0; s < k && !hasInfected; s++) if (AE[c * k + s] > 0) hasInfected = true;
      if (hasInfected) {
        const r = rng.at(c, d, Channel.MosqProgress);
        let inflow = newE;
        for (let s = 0; s < k; s++) {
          const i = c * k + s;
          const surv = r.binomial(AE[i], sA);
          const prog = r.binomial(surv, pProg);
          AE[i] = surv - prog + inflow;
          inflow = prog;
        }
        AI[c] = r.binomial(AI[c], sA) + inflow;
      }

      // Bites from infectious mosquitoes and forces of infection on hosts.
      const bT = P.traits.b.at(T);
      const infBites = biteRate * AI[c];
      const birdBites = infBites * P.mosq.birdFeedFraction;
      const foiB = NB > 0 ? (bT * birdBites) / NB : 0;
      foiBird[c] = foiB;
      const mamBites = infBites * (1 - P.mosq.birdFeedFraction);
      let NHtot = 0;
      for (let a = 0; a < nAge; a++) NHtot += US[c * nAge + a];
      const NHall = world.humans[c];
      const NE = world.horses[c];
      const W = P.hostWeight.human * NHall + P.hostWeight.horse * NE + P.hostWeight.livestock * world.livestock[c];
      const msg = msgFactor ? msgFactor[c] : 1;
      const foiHuman = W > 0 && NHall > 0 ? ((bT * mamBites * P.hostWeight.human) / W) * msg : 0;
      const foiHorse = W > 0 && NE > 0 ? (bT * mamBites * P.hostWeight.horse) / W : 0;

      // ----- resident birds -----
      if (breeding) {
        const births = (P.bird.fledglingsPerAdult * birdAdultsAtBreeding[c]) / birthDays;
        BS[c] += births;
      }
      BS[c] *= survNat;
      BR[c] *= survNat;
      if (BE[c] > 0 || BI[c] > 0 || foiB > 0) {
        const r = rng.at(c, d, Channel.BirdInfect);
        const newBE = foiB > 0 && BS[c] >= 1 ? r.binomial(Math.round(BS[c]), rateToProb(foiB)) : 0;
        const toI = r.binomial(BE[c], pBirdLatent);
        const outI = r.binomial(BI[c], pBirdRecover);
        const died = r.binomial(outI, P.bird.wnvMortality);
        BS[c] = Math.max(0, BS[c] - newBE);
        BE[c] += newBE - toI;
        BI[c] += toI - outI;
        BR[c] += outI - died;
        birdCumInf[c] += newBE;
        totals.bInf += newBE;
        totals.bDeath += died;
        deadBirdsToday += died;
        if (newBE > 0 && !firstLocalBird) {
          firstLocalBird = true;
          events.push({ day: d, kind: 'firstLocalBird', cell: c });
        }
      }

      // ----- horses -----
      if (foiHorse > 0 && HS[c] >= 1) {
        const r = rng.at(c, d, Channel.HorseInfect);
        const newH = r.binomial(Math.round(HS[c]), rateToProb(foiHorse));
        if (newH > 0) {
          HS[c] -= newH;
          HR[c] += newH;
          horseCumInf[c] += newH;
          totals.eInf += newH;
          daily.horseInfections[d] += newH;
          const clin = r.binomial(newH, P.horse.pClinical);
          if (clin > 0) {
            const deaths = r.binomial(clin, P.horse.cfrClinical);
            const onset = Math.min(nDays - 1, d + Math.max(1, Math.round(r.gamma(4, P.horse.latentPeriod / 4))));
            daily.horseClinical[onset] += clin;
            daily.horseDeaths[onset] += deaths;
            totals.eClin += clin;
            totals.eDeath += deaths;
            if (!firstHorseCase) {
              firstHorseCase = true;
              events.push({ day: onset, kind: 'firstHorseCase', cell: c });
            }
          }
        }
      }

      // ----- humans -----
      if (foiHuman > 0 && NHtot >= 1) {
        const r = rng.at(c, d, Channel.HumanInfect);
        const newU = r.binomial(Math.round(NHtot), rateToProb(foiHuman));
        if (newU > 0) {
          for (let a = 0; a < nAge; a++) ageProbs[a] = US[c * nAge + a] / NHtot;
          r.multinomial(newU, ageProbs, tmpAge);
          const gov = world.governorate[c];
          for (let a = 0; a < nAge; a++) {
            const n = Math.min(tmpAge[a], Math.floor(US[c * nAge + a]));
            if (n <= 0) continue;
            US[c * nAge + a] -= n;
            humanCumInf[c] += n;
            totals.hInf += n;
            daily.humanInfections[d] += n;
            if (gov >= 0) govInf[gov] += n;
            const pN = pNeuroAge[a];
            const neuro = r.binomial(n, pN);
            const fever = r.binomial(n - neuro, Math.min(1, P.human.pFever / Math.max(1e-9, 1 - pN)));
            totals.hNeu += neuro;
            totals.hFev += fever;
            if (gov >= 0) govNeuro[gov] += neuro;
            const symptomatic = neuro + fever;
            for (let i = 0; i < symptomatic; i++) {
              const isNeuro = i < neuro;
              const inc = Math.max(1, Math.round(r.gamma(P.human.incubationShape, P.human.incubationMean / P.human.incubationShape)));
              const onset = d + inc;
              if (isNeuro) {
                const los = Math.max(1, Math.round(P.human.lengthOfStay));
                for (let x = onset; x < Math.min(nDays, onset + los); x++) daily.hospitalCensus[x] += 1;
                if (r.next() < P.human.cfrNeuro) {
                  totals.hDeath++;
                  if (onset + los < nDays) daily.humanDeaths[onset + los] += 1;
                }
                if (onset < nDays) daily.humanNeuroOnset[onset] += 1;
              } else if (onset < nDays) {
                daily.humanFeverOnset[onset] += 1;
              }
              const reported = r.next() < (isNeuro ? P.surv.reportNeuro : P.surv.reportFever);
              if (reported) {
                totals.hRep++;
                const rd = onset + Math.round(P.surv.delayDays);
                if (rd < reportDay.length) reportDay[rd] += 1;
                if (onset < nDays) {
                  daily.humanReported[onset] += 1;
                  if (cells) cells.humanCases[onset * nL + c] += 1;
                  if (gov >= 0) {
                    weeklyByGov[gov][weekOfDay(onset)] += 1;
                    govReported[gov] += 1;
                  }
                }
              }
            }
          }
        }
      }

      // Region sums.
      let Aall = AS[c] + AI[c];
      for (let s = 0; s < k; s++) Aall += AE[c * k + s];
      sumA += Aall;
      sumActive += Aall * alpha[c];
      sumAI += AI[c];
      sumM += ME[c] + MP[c];
      for (let s = 0; s < LARVAL_INSTARS; s++) sumM += ML[c * LARVAL_INSTARS + s];
    }

    // Migrant birds can be infected by local mosquitoes.
    const migEvents = migrants.infect(d, foiBird);
    deadBirdsToday += migEvents.died;
    totals.bInf += migEvents.infected * P.migration.agentWeight;
    if (migEvents.firstInfectious && !events.some((e) => e.kind === 'firstMigrantInfectious')) {
      events.push({ day: d, kind: 'firstMigrantInfectious', cell: migEvents.firstCell });
    }

    // Spatial movement.
    disperseFloat(AS, P.mosq.dispersal);
    disperseInt(AI, P.mosq.dispersal, d, Channel.MosqDisperse);
    for (let s = 0; s < k; s++) disperseStage(AE, s, P.mosq.dispersal, d);
    disperseFloat(BS, P.bird.dispersal);
    disperseFloat(BR, P.bird.dispersal);
    disperseInt(BI, P.bird.dispersal, d, Channel.BirdDisperse);
    disperseInt(BE, P.bird.dispersal, d, Channel.BirdDisperse + 100);

    // Surveillance.
    if (scenario.surveillance.deadBird && deadBirdsToday > 0) {
      const found = rng.at(0, d, Channel.Surveillance).binomial(deadBirdsToday, P.surv.deadBirdFindProb);
      daily.deadBirdsFound[d] = found;
      cumDeadFound += found;
      if (detectionDay === null && cumDeadFound >= P.surv.deadBirdThreshold) {
        detectionDay = d;
        events.push({ day: d, kind: 'detection', detail: 'dead bird surveillance' });
      }
    }
    if (detectionDay === null && reportDay[d] > 0) {
      detectionDay = d;
      events.push({ day: d, kind: 'detection', detail: 'first reported human case' });
    }
    if (!firstHumanCase && daily.humanReported[d] > 0) {
      firstHumanCase = true;
      events.push({ day: d, kind: 'firstHumanCase' });
    }

    // Record region totals.
    daily.tempMean[d] = sumT / nL;
    daily.rain[d] = sumRain / nL;
    daily.activity[d] = sumAct / nL;
    daily.suitability[d] = sumSuit / nL;
    daily.mosqAdults[d] = sumA;
    daily.mosqActive[d] = sumActive;
    daily.mosqInfectious[d] = sumAI;
    daily.mosqAquatic[d] = sumM;
    daily.mosqInfRate[d] = sumA > 0 ? (1000 * sumAI) / sumA : 0;
    let bs = 0;
    let be = 0;
    let bi = 0;
    let br = 0;
    for (let c = 0; c < nL; c++) {
      bs += BS[c];
      be += BE[c];
      bi += BI[c];
      br += BR[c];
    }
    daily.birdS[d] = bs;
    daily.birdE[d] = be;
    daily.birdI[d] = bi;
    daily.birdR[d] = br;
    daily.birdDeadWnv[d] = deadBirdsToday;
    daily.migrantsPresent[d] = migrants.presentCount * P.migration.agentWeight;
    daily.migrantsInfectious[d] = migrants.infectiousCount * P.migration.agentWeight;

    if (cells) {
      const o = d * nL;
      for (let c = 0; c < nL; c++) {
        const area = world.areaKm2[c];
        let Aall = AS[c] + AI[c];
        for (let s = 0; s < k; s++) Aall += AE[c * k + s];
        cells.mosqDensity[o + c] = Aall / area;
        cells.mosqInfDensity[o + c] = AI[c] / area;
        const nb = BS[c] + BE[c] + BI[c] + BR[c];
        cells.birdCum[o + c] = birdN0[c] > 0 ? Math.min(1, birdCumInf[c] / birdN0[c]) : 0;
        cells.birdInf[o + c] = nb > 0 ? BI[c] / nb : 0;
        cells.horseCum[o + c] = world.horses[c] > 0 ? Math.min(1, horseCumInf[c] / world.horses[c]) : 0;
        cells.humanCum[o + c] = humanCumInf[c];
      }
    }
  }

  // Cumulative case field by onset.
  if (cells) {
    for (let d = 1; d < nDays; d++) {
      const o = d * nL;
      const p = (d - 1) * nL;
      for (let c = 0; c < nL; c++) cells.humanCases[o + c] += cells.humanCases[p + c];
    }
  }

  // Peaks and capacity events.
  const weeklyReported = weekly(daily.humanReported);
  let peakWeekReported: number | null = null;
  let maxW = 0;
  for (let w = 0; w < weeklyReported.length; w++) {
    if (weeklyReported[w] > maxW) {
      maxW = weeklyReported[w];
      peakWeekReported = w + 1;
    }
  }
  const weeklyMosq = weekly(daily.mosqActive);
  let peakWeekMosquito = 1;
  for (let w = 0; w < weeklyMosq.length; w++) if (weeklyMosq[w] > weeklyMosq[peakWeekMosquito - 1]) peakWeekMosquito = w + 1;
  if (peakWeekReported !== null) events.push({ day: (peakWeekReported - 1) * 7, kind: 'peakReported' });
  events.push({ day: (peakWeekMosquito - 1) * 7, kind: 'peakMosquito' });
  let hospitalPeak = 0;
  for (let d = 0; d < nDays; d++) {
    if (daily.hospitalCensus[d] > hospitalPeak) hospitalPeak = daily.hospitalCensus[d];
    if (daily.hospitalCensus[d] > hospitalCapacity && !events.some((e) => e.kind === 'hospitalOverCapacity')) {
      events.push({ day: d, kind: 'hospitalOverCapacity' });
    }
  }
  events.sort((a, b) => a.day - b.day);

  // Costs (cost units, see parameters.json for provenance).
  let drainedKm2 = 0;
  for (let c = 0; c < nL; c++) drainedKm2 += world.habitatPerm[c] * iv.drainFrac[c];
  const messagingCampaigns = iv.messaging.filter((m) => triggerDay(m.start, detectionDay) !== null).length;
  const costInterventions =
    larviAreaTreated * P.cost.larvicidingPerKm2 +
    drainedKm2 * P.cost.drainagePerKm2 +
    vaccinatedHorses * P.cost.horseVaccineDose +
    messagingCampaigns * P.cost.messagingCampaign;
  const costCases = totals.hNeu * P.cost.hospitalisedNeuro + totals.hFev * P.cost.feverCase;
  void larviApplications;

  const byGovernorate: Summary['byGovernorate'] = {};
  world.governorates.forEach((g, i) => {
    byGovernorate[g] = { reported: govReported[i], neuro: govNeuro[i], infections: govInf[i] };
  });

  const summary: Summary = {
    humanInfections: totals.hInf,
    humanFever: totals.hFev,
    humanNeuro: totals.hNeu,
    humanDeaths: totals.hDeath,
    humanReported: totals.hRep,
    peakWeekReported,
    peakWeekMosquito,
    horseInfections: totals.eInf,
    horseClinical: totals.eClin,
    horseDeaths: totals.eDeath,
    birdInfections: totals.bInf,
    birdDeaths: totals.bDeath,
    detectionDay,
    hospitalPeak,
    hospitalCapacity,
    costInterventions,
    costCases,
    costTotal: costInterventions + costCases,
    byGovernorate,
  };

  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const migrantHistory = {
    n: migrants.n,
    weight: P.migration.agentWeight,
    arrive: migrants.arrive,
    depart: migrants.depart,
    season: migrants.season,
    histCell: migrants.histCell,
    histState: migrants.histState,
  };
  return {
    scenario,
    year: weather.year,
    nDays,
    nLand: nL,
    daily,
    cells,
    summary,
    events,
    weeklyByGov,
    migrants: migrantHistory,
    runtimeMs: t1 - t0,
  };

  // ---------- dispersal helpers (closures over world and rng) ----------
  function disperseFloat(x: Float64Array, frac: number) {
    if (!(frac > 0)) return;
    dF.fill(0);
    for (let c = 0; c < nL; c++) {
      const v = x[c];
      if (v <= 0) continue;
      let nn = 0;
      for (let j = 0; j < 8; j++) if (world.neighbours[c * 8 + j] >= 0) nn++;
      if (nn === 0) continue;
      const out = v * frac;
      dF[c] -= out;
      const share = out / nn;
      for (let j = 0; j < 8; j++) {
        const nb = world.neighbours[c * 8 + j];
        if (nb >= 0) dF[nb] += share;
      }
    }
    for (let c = 0; c < nL; c++) x[c] += dF[c];
  }

  function disperseInt(x: Int32Array, frac: number, d: number, channel: number) {
    if (!(frac > 0)) return;
    dI.fill(0);
    for (let c = 0; c < nL; c++) {
      const v = x[c];
      if (v <= 0) continue;
      const r = rng.at(c, d, channel);
      const movers = r.binomial(v, frac);
      if (movers === 0) continue;
      let nn = 0;
      for (let j = 0; j < 8; j++) if (world.neighbours[c * 8 + j] >= 0) nn++;
      if (nn === 0) continue;
      dI[c] -= movers;
      splitMovers(r, c, movers, nn);
    }
    for (let c = 0; c < nL; c++) x[c] += dI[c];
  }

  /**
   * Spread movers over the land neighbours: an even share each, and the remainder (fewer than
   * nn movers) to neighbours drawn at random. Conserves movers exactly and costs at most nn
   * draws; the stochasticity that matters, how many leave, is already in the binomial above.
   */
  function splitMovers(r: KeyedRng, c: number, movers: number, nn: number) {
    const base = Math.floor(movers / nn);
    let rem = movers - base * nn;
    let n = 0;
    for (let j = 0; j < 8; j++) {
      const nb = world.neighbours[c * 8 + j];
      if (nb < 0) continue;
      nbScratch[n++] = nb;
      if (base > 0) dI[nb] += base;
    }
    while (rem-- > 0) dI[nbScratch[Math.min(n - 1, Math.floor(r.next() * n))]] += 1;
  }

  function disperseStage(x: Int32Array, s: number, frac: number, d: number) {
    if (!(frac > 0)) return;
    dI.fill(0);
    for (let c = 0; c < nL; c++) {
      const v = x[c * k + s];
      if (v <= 0) continue;
      const r = rng.at(c, d, Channel.MosqDisperse + 10 + s);
      const movers = r.binomial(v, frac);
      if (movers === 0) continue;
      let nn = 0;
      for (let j = 0; j < 8; j++) if (world.neighbours[c * 8 + j] >= 0) nn++;
      if (nn === 0) continue;
      dI[c] -= movers;
      splitMovers(r, c, movers, nn);
    }
    for (let c = 0; c < nL; c++) x[c * k + s] += dI[c];
  }
}

/** Exact one-day solution of dx/dt = inflow - lambda x: end value and day-average. */
function stageStep(x0: number, inflow: number, lambda: number): { x: number; avg: number } {
  if (!(lambda > 0)) return { x: x0 + inflow, avg: x0 + inflow / 2 };
  const xs = inflow / lambda;
  const e = Math.exp(-lambda);
  return { x: xs + (x0 - xs) * e, avg: xs + ((x0 - xs) * (1 - e)) / lambda };
}

function makeDaily(n: number): DailySeries {
  const f = () => new Float32Array(n);
  return {
    tempMean: f(),
    rain: f(),
    activity: f(),
    mosqAdults: f(),
    mosqActive: f(),
    mosqInfectious: f(),
    mosqAquatic: f(),
    mosqInfRate: f(),
    birdS: f(),
    birdE: f(),
    birdI: f(),
    birdR: f(),
    birdDeadWnv: f(),
    migrantsPresent: f(),
    migrantsInfectious: f(),
    horseInfections: f(),
    horseClinical: f(),
    horseDeaths: f(),
    humanInfections: f(),
    humanFeverOnset: f(),
    humanNeuroOnset: f(),
    humanDeaths: f(),
    humanReported: f(),
    hospitalCensus: f(),
    deadBirdsFound: f(),
    suitability: f(),
  };
}

export function weekly(series: Float32Array): number[] {
  const out: number[] = [];
  for (let d = 0; d < series.length; d++) {
    const w = weekOfDay(d);
    out[w] = (out[w] ?? 0) + series[d];
  }
  return out;
}

function sumArr(a: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i];
  return s;
}
