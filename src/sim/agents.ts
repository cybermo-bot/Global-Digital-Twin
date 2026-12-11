// Display agents: synthetic individuals sampled from the population model.
//
// The population model (model.ts) is authoritative for counts. Display agents are a sample
// whose states are derived from the cell histories, so they can never disagree with it:
// - In each cell, agents of a species get stratified ranks (r + 0.5) / n from a seeded permutation.
// - An agent is infected on the first day its cell's cumulative infected fraction passes its rank,
//   so the share of infected agents in a cell equals the simulated share (to rounding) every day.
// - Its incubation, illness and outcome are its own seeded draws from the same distributions and
//   probabilities the population model uses (same parameters, same age gradient).
// All humans shown are synthetic. No real person is represented.

import { Rng, hashKey } from './rng';
import { birdBaselineCell } from './model';
import { resolveZone } from './zones';
import type { ModelParams, Scenario, SimResult, World } from './types';

export const Species = { Human: 0, Horse: 1, Bird: 2, Mosquito: 3 } as const;
export type SpeciesId = (typeof Species)[keyof typeof Species];

/** Display state codes shared by the renderer and the UI. */
export const AState = {
  S: 0,
  E: 1,
  I: 2,
  R: 3,
  Dead: 4,
  V: 5,
  Fever: 6,
  Neuro: 7,
  Hidden: 8,
} as const;

/** Human outcome codes, drawn once per agent. */
export const HumanOutcome = { Asymptomatic: 0, Fever: 1, NeuroRecovered: 2, NeuroDied: 3 } as const;

export interface AgentCounts {
  humans: number;
  horses: number;
  birds: number;
  mosquitoes: number;
}

export interface AgentSet {
  count: number;
  species: Uint8Array;
  cell: Int32Array;
  lon: Float32Array;
  lat: Float32Array;
  /** Infection rank among the eligible agents of its cell and species (0 to 1). */
  rank: Float32Array;
  /** Second rank used for mosquito visibility (abundance). */
  rank2: Float32Array;
  /** 0 susceptible-eligible, 1 immune at season start, 2 vaccinated (horses). */
  baseClass: Uint8Array;
  ageBin: Uint8Array;
  outcome: Uint8Array;
  /** Days from infection to symptom onset (humans) or to infectiousness (birds, horses). */
  latent: Uint8Array;
  /** Days of illness or viraemia. */
  duration: Uint8Array;
  /** Stable per-agent seed (also used by the body scale). */
  seed: Uint32Array;
  /** Index of the first agent of each species. */
  offsets: Record<SpeciesId, [number, number]>;
}

function allocate(weights: Float32Array, total: number): Int32Array {
  // Largest remainder allocation, deterministic.
  const n = weights.length;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += Math.max(0, weights[i]);
  const out = new Int32Array(n);
  if (sum <= 0 || total <= 0) return out;
  const rem: { i: number; r: number }[] = [];
  let given = 0;
  for (let i = 0; i < n; i++) {
    const exact = (Math.max(0, weights[i]) / sum) * total;
    out[i] = Math.floor(exact);
    given += out[i];
    if (exact - out[i] > 0) rem.push({ i, r: exact - out[i] });
  }
  rem.sort((a, b) => b.r - a.r || a.i - b.i);
  for (let j = 0; j < total - given && j < rem.length; j++) out[rem[j].i]++;
  return out;
}

function permutation(n: number, rng: Rng): Int32Array {
  const p = new Int32Array(n);
  for (let i = 0; i < n; i++) p[i] = i;
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    const t = p[i];
    p[i] = p[j];
    p[j] = t;
  }
  return p;
}

export function vaccinationCoverage(world: World, scenario: Scenario): Float32Array {
  const cov = new Float32Array(world.nLand);
  for (const iv of scenario.interventions) {
    if (iv.kind !== 'horseVaccination') continue;
    for (const c of resolveZone(world, iv.zone)) cov[c] = Math.max(cov[c], Math.min(1, iv.coverage));
  }
  return cov;
}

export function sampleAgents(world: World, P: ModelParams, scenario: Scenario, counts: AgentCounts, seed: number): AgentSet {
  const nL = world.nLand;
  const birdW = new Float32Array(nL);
  for (let c = 0; c < nL; c++) birdW[c] = birdBaselineCell(world, P, c);
  const mosqW = new Float32Array(nL);
  for (let c = 0; c < nL; c++) mosqW[c] = world.habitatPerm[c] + 0.15 * world.habitatTemp[c] + P.env.urbanPermHabitat * world.lcBuilt[c];
  const vacc = vaccinationCoverage(world, scenario);

  const plan: { sp: SpeciesId; w: Float32Array; n: number }[] = [
    { sp: Species.Human, w: world.humans, n: counts.humans },
    { sp: Species.Horse, w: world.horses, n: counts.horses },
    { sp: Species.Bird, w: birdW, n: counts.birds },
    { sp: Species.Mosquito, w: mosqW, n: counts.mosquitoes },
  ];
  const total = plan.reduce((s, p) => s + p.n, 0);
  const set: AgentSet = {
    count: total,
    species: new Uint8Array(total),
    cell: new Int32Array(total),
    lon: new Float32Array(total),
    lat: new Float32Array(total),
    rank: new Float32Array(total),
    rank2: new Float32Array(total),
    baseClass: new Uint8Array(total),
    ageBin: new Uint8Array(total),
    outcome: new Uint8Array(total),
    latent: new Uint8Array(total),
    duration: new Uint8Array(total),
    seed: new Uint32Array(total),
    offsets: {} as AgentSet['offsets'],
  };

  const rng = new Rng(seed);
  const ageCdf: number[] = [];
  {
    let acc = 0;
    for (const s of P.human.ageShares) ageCdf.push((acc += s));
  }
  let idx = 0;
  for (const { sp, w, n } of plan) {
    const start = idx;
    const perCell = allocate(w, n);
    for (let c = 0; c < nL; c++) {
      const m = perCell[c];
      if (m === 0) continue;
      const cellRng = new Rng(hashKey(seed, c, sp, 7));
      const ids: number[] = [];
      for (let j = 0; j < m; j++) {
        const i = idx++;
        ids.push(i);
        set.species[i] = sp;
        set.cell[i] = c;
        set.lon[i] = world.lon[c] + (cellRng.next() - 0.5) * world.dLon;
        set.lat[i] = world.lat[c] + (cellRng.next() - 0.5) * world.dLat;
        set.seed[i] = hashKey(seed, i, sp, 11);
      }
      // Classes at season start (immune, vaccinated), then stratified infection ranks among the rest.
      const perm = permutation(m, cellRng);
      let sero = 0;
      let vac = 0;
      if (sp === Species.Human) sero = P.human.initialSeroprevalence;
      if (sp === Species.Horse) {
        sero = P.horse.initialSeroprevalence;
        vac = (1 - sero) * vacc[c] * P.horse.vaccineEfficacy;
      }
      if (sp === Species.Bird) sero = P.bird.initialSeroprevalence;
      const nR = Math.round(m * sero);
      const nV = Math.round(m * vac);
      const eligible: number[] = [];
      for (let j = 0; j < m; j++) {
        const i = ids[perm[j]];
        if (j < nR) set.baseClass[i] = 1;
        else if (j < nR + nV) set.baseClass[i] = 2;
        else eligible.push(i);
      }
      const perm2 = permutation(eligible.length, cellRng);
      for (let j = 0; j < eligible.length; j++) set.rank[eligible[perm2[j]]] = (j + 0.5) / eligible.length;
      const perm3 = permutation(m, cellRng);
      for (let j = 0; j < m; j++) set.rank2[ids[perm3[j]]] = (j + 0.5) / m;
    }
    set.offsets[sp] = [start, idx];
    // Per-agent outcome and durations, from the same parameters as the population model.
    for (let i = start; i < idx; i++) {
      const r = rng.reseed(set.seed[i]);
      if (sp === Species.Human) {
        const u = r.next();
        let a = 0;
        while (a < ageCdf.length - 1 && u > ageCdf[a]) a++;
        set.ageBin[i] = a;
        const pN = P.human.pNeuroByAge[a];
        const v = r.next();
        if (v < pN) set.outcome[i] = r.next() < P.human.cfrNeuro ? HumanOutcome.NeuroDied : HumanOutcome.NeuroRecovered;
        else if (v < pN + P.human.pFever) set.outcome[i] = HumanOutcome.Fever;
        else set.outcome[i] = HumanOutcome.Asymptomatic;
        set.latent[i] = Math.max(1, Math.min(60, Math.round(r.gamma(P.human.incubationShape, P.human.incubationMean / P.human.incubationShape))));
        set.duration[i] =
          set.outcome[i] >= HumanOutcome.NeuroRecovered
            ? Math.max(1, Math.round(P.human.lengthOfStay))
            : set.outcome[i] === HumanOutcome.Fever
              ? Math.max(1, Math.round(P.human.feverDuration))
              : 0;
      } else if (sp === Species.Horse) {
        const clin = r.next() < P.horse.pClinical;
        set.outcome[i] = clin ? (r.next() < P.horse.cfrClinical ? 2 : 1) : 0;
        set.latent[i] = Math.max(1, Math.round(r.gamma(4, P.horse.latentPeriod / 4)));
        set.duration[i] = Math.max(1, Math.round(r.gamma(4, P.horse.infectiousPeriod / 4)));
      } else if (sp === Species.Bird) {
        set.outcome[i] = r.next() < P.bird.wnvMortality ? 1 : 0;
        set.latent[i] = Math.max(1, Math.round(r.gamma(4, P.bird.latentPeriod / 4)));
        set.duration[i] = Math.max(1, Math.round(r.gamma(4, P.bird.infectiousPeriod / 4)));
      }
    }
  }
  return set;
}

/**
 * Infection day of every agent in a given result (-1 if never infected this season).
 * Mosquitoes get -1: their state is read directly from current prevalence.
 */
export function infectionDays(set: AgentSet, world: World, P: ModelParams, result: SimResult): Int16Array {
  const out = new Int16Array(set.count).fill(-1);
  const cells = result.cells;
  if (!cells) return out;
  const nL = result.nLand;
  const nD = result.nDays;
  const vacc = vaccinationCoverage(world, result.scenario);
  for (let i = 0; i < set.count; i++) {
    const sp = set.species[i];
    if (sp === Species.Mosquito || set.baseClass[i] !== 0) continue;
    const c = set.cell[i];
    let field: Float32Array;
    let denom: number;
    if (sp === Species.Human) {
      field = cells.humanCum;
      denom = world.humans[c] * (1 - P.human.initialSeroprevalence);
    } else if (sp === Species.Horse) {
      field = cells.horseCum;
      // horseCum is infected / all horses; convert to a share of the eligible horses.
      const elig = (1 - P.horse.initialSeroprevalence) * (1 - vacc[c] * P.horse.vaccineEfficacy);
      denom = elig > 0 ? elig : 1;
    } else {
      field = cells.birdCum;
      denom = 1 - P.bird.initialSeroprevalence;
    }
    if (!(denom > 0)) continue;
    const target = set.rank[i];
    const finalFrac = field[(nD - 1) * nL + c] / denom;
    if (finalFrac < target) continue;
    let lo = 0;
    let hi = nD - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (field[mid * nL + c] / denom >= target) hi = mid;
      else lo = mid + 1;
    }
    out[i] = lo;
  }
  return out;
}

/** State of every agent on day d. Writes display codes (AState) into out. */
export function statesAt(
  set: AgentSet,
  infDay: Int16Array,
  result: SimResult,
  day: number,
  out: Uint8Array,
  viraemia: number,
): Uint8Array {
  const cells = result.cells;
  const nL = result.nLand;
  for (let i = 0; i < set.count; i++) {
    const sp = set.species[i];
    if (sp === Species.Mosquito) {
      if (!cells) {
        out[i] = AState.S;
        continue;
      }
      const c = set.cell[i];
      const dens = cells.mosqDensity[day * nL + c];
      const peak = mosquitoPeak(result, c);
      if (!(peak > 0) || set.rank2[i] > dens / peak) {
        out[i] = AState.Hidden;
        continue;
      }
      const prev = dens > 0 ? cells.mosqInfDensity[day * nL + c] / dens : 0;
      out[i] = set.rank[i] < prev ? AState.I : AState.S;
      continue;
    }
    if (set.baseClass[i] === 1) {
      out[i] = AState.R;
      continue;
    }
    if (set.baseClass[i] === 2) {
      out[i] = AState.V;
      continue;
    }
    const t = infDay[i];
    if (t < 0 || day < t) {
      out[i] = AState.S;
      continue;
    }
    const since = day - t;
    if (sp === Species.Human) {
      const o = set.outcome[i];
      const vir = viraemia;
      if (since < set.latent[i]) out[i] = AState.E;
      else if (o === HumanOutcome.Asymptomatic) out[i] = since < vir ? AState.I : AState.R;
      else if (o === HumanOutcome.Fever) out[i] = since < set.latent[i] + set.duration[i] ? AState.Fever : AState.R;
      else if (since < set.latent[i] + set.duration[i]) out[i] = AState.Neuro;
      else out[i] = o === HumanOutcome.NeuroDied ? AState.Dead : AState.R;
    } else {
      if (since < set.latent[i]) out[i] = AState.E;
      else if (since < set.latent[i] + set.duration[i]) out[i] = AState.I;
      else out[i] = set.outcome[i] === (sp === Species.Horse ? 2 : 1) ? AState.Dead : AState.R;
    }
  }
  return out;
}

const peakCache = new WeakMap<SimResult, Float32Array>();
function mosquitoPeak(result: SimResult, c: number): number {
  let arr = peakCache.get(result);
  if (!arr) {
    arr = new Float32Array(result.nLand);
    const f = result.cells!.mosqDensity;
    for (let d = 0; d < result.nDays; d++) {
      const o = d * result.nLand;
      for (let i = 0; i < result.nLand; i++) if (f[o + i] > arr[i]) arr[i] = f[o + i];
    }
    peakCache.set(result, arr);
  }
  return arr[c];
}

/** Count agents per display state (for consistency checks and legends). */
export function stateCounts(set: AgentSet, states: Uint8Array, species: SpeciesId): number[] {
  const out = new Array(9).fill(0);
  const [a, b] = set.offsets[species];
  for (let i = a; i < b; i++) out[states[i]]++;
  return out;
}
