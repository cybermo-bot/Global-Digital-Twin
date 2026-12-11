// Within-host model of West Nile virus infection in one human (body scale, tier ILLUSTRATIVE).
//
// Structure after Banerjee S, Guedj J, Ribeiro RM, Moses M, Perelson AS (2016) J R Soc Interface
// 13:20160130 (murine WNV): target cell limited model with an eclipse phase (their equations 2.1 to
// 2.4) and antibody neutralisation rho*A(t)*V (their equation 2.9). Rate constants beta, p, delta,
// gamma, k, rho, eta and V0 are read from data/parameters.json (wh.*), where they are labelled MURINE.
//
// Added for the body scale, all ASSUMED (not in Banerjee et al., who absorb innate and T cell
// effects into gamma and delta):
//  - an explicit interferon (innate) variable F that lowers virus production and makes target
//    cells transiently refractory,
//  - IgM and IgG as separate saturating ODEs whose onset is anchored to the human timing of
//    Busch et al. 2008 (J Infect Dis 198:984): IgM a median 3.9 days and IgG 7.7 days after the
//    first detectable RNA (wh.human.igmOnsetDay),
//  - a pool of antibody-bound RNA (immune complexes) that keeps RNA detectable after infectious
//    virus is neutralised, calibrated so RNA stays detectable for the median 13.2 days reported by
//    Busch et al. (wh.human.viremiaDurationDays),
//  - a CNS compartment (neurons, infected neurons, CNS virus, infiltrating T cells, inflammation)
//    fed by virus crossing the blood-brain barrier.
//
// The model NEVER decides the outcome. The outcome (HumanOutcome code from src/sim/agents.ts) is
// drawn by the population model; here it selects a parameter regime so the curves illustrate that
// outcome. Clinical event days (symptom onset, recovery, death) come from the agent's own draws
// (latent, duration) when given.

import { HumanOutcome } from './agents';
import { Rng, hashKey } from './rng';
import type { ParametersJson } from './params';

export type HumanOutcomeCode = (typeof HumanOutcome)[keyof typeof HumanOutcome];

export type WhStatus = 'CITED' | 'ASSUMED' | 'DERIVED';

export interface WhParamInfo {
  key: string;
  value: number;
  unit: string;
  status: WhStatus;
  /** Citation id in data/parameters.json (citations), or null. */
  source: string | null;
  location?: string;
  note: string;
}

/** Resolved within-host parameters, one number per named parameter, with provenance in `info`. */
export interface WithinHostParams {
  // Banerjee et al. 2016 core (MURINE, from data/parameters.json)
  T0: number;
  beta: number;
  p: number;
  delta: number;
  gamma: number;
  k: number;
  rho: number;
  eta: number;
  V0: number;
  // Human timing, Busch et al. 2008 (from data/parameters.json)
  igmOnsetDays: number;
  iggOnsetDays: number;
  rnaDetectDays: number;
  igmDurationDays: number;
  incubationMean: number;
  // Everything below is ASSUMED unless parameters.json provides the key.
  rnaPerPfu: number;
  rnaLod: number;
  inoculumScale: number;
  ifnRate: number;
  ifnHalfSat: number;
  ifnDecay: number;
  ifnInhibition: number;
  ifnProtection: number;
  refractoryLoss: number;
  igmMax: number;
  igmThreshold: number;
  igmProductionDays: number;
  iggRate: number;
  iggMax: number;
  iggThreshold: number;
  complexClearance: number;
  complexFraction: number;
  bbbRate: number;
  bbbIfnGain: number;
  cnsBeta: number;
  cnsP: number;
  cnsDelta: number;
  cnsGamma: number;
  cnsAntibodyAccess: number;
  tcellDelay: number;
  tcellRate: number;
  tcellHalfSat: number;
  tcellDecay: number;
  tcellKill: number;
  inflamRate: number;
  inflamHalfSat: number;
  inflamTcell: number;
  inflamDecay: number;
  cnsThreshold: number;
  neuroSignsThreshold: number;
  info: Record<string, WhParamInfo>;
  /** Keys that were expected in parameters.json but missing (fell back to ASSUMED defaults). */
  missing: string[];
}

type NumKey = Exclude<keyof WithinHostParams, 'info' | 'missing'>;

interface Def {
  name: NumKey;
  key: string;
  /** Default used only when the key is absent from parameters.json. Always ASSUMED. */
  fallback?: number;
  unit: string;
  note: string;
  /** Read a different field of the JSON entry: range index or value sub-field. */
  pick?: (e: { value: unknown; range?: [number, number] }) => number | undefined;
}

// Cited keys: the value must come from parameters.json (no fallback is hard coded for them).
const CITED: Def[] = [
  { name: 'T0', key: 'wh.T0', unit: 'target cells per ml', note: 'MURINE, Banerjee 2016 Figure 5 set.' },
  { name: 'beta', key: 'wh.beta', unit: 'ml per virion per day', note: 'MURINE infection rate constant.' },
  { name: 'p', key: 'wh.p', unit: 'PFU per cell per day', note: 'MURINE virus production rate.' },
  { name: 'delta', key: 'wh.delta', unit: '1/day', note: 'MURINE productively infected cell death rate (includes innate and T cell killing).' },
  { name: 'gamma', key: 'wh.gamma', unit: '1/day', note: 'MURINE free virus clearance rate.' },
  { name: 'k', key: 'wh.k', unit: '1/day', note: 'MURINE eclipse phase exit rate (eclipse 6 to 10 h).' },
  { name: 'rho', key: 'wh.rho', unit: 'per titre unit per day', note: 'MURINE antibody neutralisation efficacy.' },
  { name: 'eta', key: 'wh.eta', unit: 'titre units per day', note: 'MURINE initial rate of IgM titre increase.' },
  { name: 'V0', key: 'wh.V0', unit: 'PFU per ml', note: 'MURINE initial virus (knockout fit).' },
  { name: 'igmOnsetDays', key: 'wh.human.igmOnsetDay', unit: 'days after first RNA detection', note: 'HUMAN, Busch 2008: median IgM seroconversion.' },
  {
    name: 'iggOnsetDays',
    key: 'wh.human.iggOnsetDay',
    unit: 'days after first RNA detection',
    note: 'HUMAN, Busch 2008: median IgG seroconversion 7.7 days. Until a dedicated key exists it is read from the upper end of wh.human.igmOnsetDay.range, where the research agent recorded it.',
  },
  { name: 'rnaDetectDays', key: 'wh.human.viremiaDurationDays', unit: 'days', note: 'HUMAN, Busch 2008: median days from first RNA detection to RNA negativity (single replicate TMA).' },
  { name: 'igmDurationDays', key: 'wh.human.igmDurationDays', unit: 'days', note: 'HUMAN, Busch 2008: mean time to IgM negativity.' },
  { name: 'incubationMean', key: 'human.incubation', unit: 'days', note: 'HUMAN, CDC: incubation 2 to 6 days typical; used only when no agent latent period is supplied.' },
];

// ASSUMED parameters. Each can be overridden by adding the key to data/parameters.json.
// Values were chosen so the human regimes reproduce the Busch et al. 2008 timing; see
// docs/research/body-view.md for the reasoning behind each one.
const ASSUMED: Def[] = [
  { name: 'rnaPerPfu', key: 'wh.rnaPerPfu', fallback: 500, unit: 'RNA copies per PFU', note: 'Banerjee 2016 Discussion quotes about 500 RNA copies per PFU (recorded in the wh.burstSize note); used to express blood virus as RNA copies per ml like the TMA assays of Busch 2008.' },
  { name: 'rnaLod', key: 'wh.human.rnaLod', fallback: 15, unit: 'RNA copies per ml', note: 'ASSUMED detection limit of single replicate TMA, order of magnitude of blood screening NAT assays.' },
  { name: 'inoculumScale', key: 'wh.human.inoculumScale', fallback: 1e-3, unit: 'fraction of murine V0', note: 'ASSUMED. A bite seeds the skin, not the blood: initial blood virus is a small fraction of the murine fitted V0, so RNA first becomes detectable a few days after the bite.' },
  { name: 'ifnRate', key: 'wh.ifn.rate', fallback: 1.2, unit: '1/day', note: 'ASSUMED interferon induction rate at saturation.' },
  { name: 'ifnHalfSat', key: 'wh.ifn.halfSat', fallback: 5, unit: 'productively infected cells per ml', note: 'ASSUMED half saturation of interferon induction.' },
  { name: 'ifnDecay', key: 'wh.ifn.decay', fallback: 0.9, unit: '1/day', note: 'ASSUMED decay of the interferon response.' },
  { name: 'ifnInhibition', key: 'wh.ifn.inhibition', fallback: 1.5, unit: 'dimensionless', note: 'ASSUMED. Virus production is divided by (1 + inhibition * F).' },
  { name: 'ifnProtection', key: 'wh.ifn.protection', fallback: 0.8, unit: '1/day', note: 'ASSUMED rate at which interferon makes target cells refractory.' },
  { name: 'refractoryLoss', key: 'wh.ifn.refractoryLoss', fallback: 0.35, unit: '1/day', note: 'ASSUMED rate at which refractory cells become susceptible again.' },
  { name: 'igmMax', key: 'wh.human.igmMax', fallback: 320, unit: 'titre units', note: 'ASSUMED saturation of the IgM titre (initial slope is the cited eta).' },
  { name: 'igmThreshold', key: 'wh.human.igmThreshold', fallback: 10, unit: 'titre units', note: 'ASSUMED seroconversion threshold (1:10 style cut off).' },
  { name: 'igmProductionDays', key: 'wh.human.igmProductionDays', fallback: 21, unit: 'days', note: 'ASSUMED duration of IgM production before waning; waning rate is then derived so IgM falls below threshold at the cited mean of 156 days.' },
  { name: 'iggRate', key: 'wh.human.iggRate', fallback: 30, unit: 'titre units per day', note: 'ASSUMED initial rate of IgG titre increase.' },
  { name: 'iggMax', key: 'wh.human.iggMax', fallback: 640, unit: 'titre units', note: 'ASSUMED saturation of the IgG titre (long lived, no waning inside the window).' },
  { name: 'iggThreshold', key: 'wh.human.iggThreshold', fallback: 10, unit: 'titre units', note: 'ASSUMED IgG seroconversion threshold.' },
  { name: 'complexClearance', key: 'wh.human.complexClearance', fallback: 0.42, unit: '1/day', note: 'ASSUMED clearance of antibody-bound RNA, calibrated so RNA stays detectable about 13.2 days after first detection (Busch 2008).' },
  { name: 'complexFraction', key: 'wh.human.complexFraction', fallback: 0.03, unit: 'fraction', note: 'ASSUMED fraction of neutralised virions that persist in blood as RNA-containing immune complexes (keeps RNA detectable after seroconversion, as Busch 2008 observed; value chosen so total RNA is continuous at IgM onset).' },
  { name: 'bbbRate', key: 'wh.cns.bbbRate', fallback: 0.3, unit: 'PFU per g per day per PFU per ml', note: 'ASSUMED rate of virus entry into the CNS (neuroinvasive regimes only).' },
  { name: 'bbbIfnGain', key: 'wh.cns.bbbIfnGain', fallback: 2.0, unit: 'dimensionless', note: 'ASSUMED increase of blood-brain barrier permeability with systemic inflammation (mechanism: TNF-alpha mediated permeability, Wang et al. 2004 Nat Med; value ASSUMED).' },
  { name: 'cnsBeta', key: 'wh.cns.beta', fallback: 1.3e-4, unit: 'per PFU per g per day', note: 'ASSUMED neuron infection rate.' },
  { name: 'cnsP', key: 'wh.cns.p', fallback: 6e4, unit: 'PFU per g per day per infected fraction', note: 'ASSUMED virus production by infected neurons.' },
  { name: 'cnsDelta', key: 'wh.cns.delta', fallback: 0.35, unit: '1/day', note: 'ASSUMED death rate of infected neurons without T cells.' },
  { name: 'cnsGamma', key: 'wh.cns.gamma', fallback: 3.0, unit: '1/day', note: 'ASSUMED clearance of free virus in the CNS (slower than in blood).' },
  { name: 'cnsAntibodyAccess', key: 'wh.cns.antibodyAccess', fallback: 5e-4, unit: 'fraction of blood titre', note: 'ASSUMED fraction of neutralising antibody reaching the CNS.' },
  { name: 'tcellDelay', key: 'wh.cns.tcellDelay', fallback: 7.5, unit: 'days post infection', note: 'ASSUMED time when primed CD8 T cells can enter the CNS.' },
  { name: 'tcellRate', key: 'wh.cns.tcellRate', fallback: 0.9, unit: '1/day', note: 'ASSUMED T cell recruitment rate at saturation.' },
  { name: 'tcellHalfSat', key: 'wh.cns.tcellHalfSat', fallback: 2, unit: 'PFU per g', note: 'ASSUMED CNS antigen level for half maximal recruitment.' },
  { name: 'tcellDecay', key: 'wh.cns.tcellDecay', fallback: 0.12, unit: '1/day', note: 'ASSUMED contraction of the CNS T cell infiltrate.' },
  { name: 'tcellKill', key: 'wh.cns.tcellKill', fallback: 2.4, unit: '1/day', note: 'ASSUMED killing of infected neurons by T cells at full infiltrate.' },
  { name: 'inflamRate', key: 'wh.cns.inflamRate', fallback: 0.3, unit: '1/day', note: 'ASSUMED inflammation driven by infected neurons (microglia, cytokines).' },
  { name: 'inflamHalfSat', key: 'wh.cns.inflamHalfSat', fallback: 0.02, unit: 'infected fraction', note: 'ASSUMED half saturation.' },
  { name: 'inflamTcell', key: 'wh.cns.inflamTcell', fallback: 0.25, unit: '1/day', note: 'ASSUMED inflammation from the T cell infiltrate (immunopathology).' },
  { name: 'inflamDecay', key: 'wh.cns.inflamDecay', fallback: 0.2, unit: '1/day', note: 'ASSUMED resolution rate of CNS inflammation.' },
  { name: 'cnsThreshold', key: 'wh.cns.threshold', fallback: 1, unit: 'PFU per g', note: 'ASSUMED display threshold for CNS virus (bbbCrossing event and tests).' },
  { name: 'neuroSignsThreshold', key: 'wh.cns.neuroSignsThreshold', fallback: 0.2, unit: 'inflammation index', note: 'ASSUMED inflammation level at which the neuroSigns event is marked.' },
];

/** Regime multipliers per outcome. ASSUMED: they choose how each drawn outcome is illustrated. */
export interface Regime {
  name: 'asymptomatic' | 'fever' | 'neuroRecovered' | 'neuroDied';
  /** Multiplier on virus production p (higher viraemia in symptomatic infections). */
  pMul: number;
  /** Multiplier on interferon induction (systemic symptoms). */
  ifnMul: number;
  /** Multiplier on the blood-brain barrier crossing rate (0 = no CNS entry). */
  bbbMul: number;
  /** Multiplier on CNS virus production. */
  cnsPMul: number;
  /** Multiplier on T cell recruitment and killing in the CNS. */
  tcellMul: number;
  /** Extra delay (days) before T cells reach the CNS. */
  tcellLag: number;
  /** Multiplier on antibody access to the CNS. */
  abAccessMul: number;
}

export const REGIMES: Record<HumanOutcomeCode, Regime> = {
  [HumanOutcome.Asymptomatic]: { name: 'asymptomatic', pMul: 1.0, ifnMul: 1.0, bbbMul: 0, cnsPMul: 1, tcellMul: 1, tcellLag: 0, abAccessMul: 1 },
  [HumanOutcome.Fever]: { name: 'fever', pMul: 1.6, ifnMul: 1.4, bbbMul: 0, cnsPMul: 1, tcellMul: 1, tcellLag: 0, abAccessMul: 1 },
  [HumanOutcome.NeuroRecovered]: { name: 'neuroRecovered', pMul: 1.5, ifnMul: 1.4, bbbMul: 0.4, cnsPMul: 1, tcellMul: 1, tcellLag: 0, abAccessMul: 1 },
  [HumanOutcome.NeuroDied]: { name: 'neuroDied', pMul: 1.6, ifnMul: 1.4, bbbMul: 0.6, cnsPMul: 1, tcellMul: 0.4, tcellLag: 3, abAccessMul: 0.8 },
};

function entryNumber(e: { value: unknown }): number | undefined {
  const v = e.value;
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    for (const f of ['value', 'mean', 'median', 'default']) if (typeof o[f] === 'number') return o[f] as number;
  }
  return undefined;
}

/** Build WithinHostParams from the contents of data/parameters.json. */
export function resolveWithinHostParams(json: ParametersJson): WithinHostParams {
  const P = json.parameters as Record<string, { value: unknown; unit?: string; status?: string; source?: string | null; location?: string; note?: string; range?: [number, number] }>;
  const out = { info: {} as Record<string, WhParamInfo>, missing: [] as string[] } as WithinHostParams;
  for (const d of CITED) {
    let e = P[d.key];
    let v = e ? entryNumber(e) : undefined;
    let location = e?.location;
    if (v === undefined && d.name === 'iggOnsetDays') {
      const m = P['wh.human.igmOnsetDay'];
      if (m?.range && Number.isFinite(m.range[1])) {
        v = m.range[1];
        e = m;
        location = `${m.location ?? ''} (IgG median, upper end of the recorded range)`;
      }
    }
    if (v === undefined) {
      out.missing.push(d.key);
      v = NaN;
    }
    out[d.name] = v;
    out.info[d.name] = { key: d.key, value: v, unit: e?.unit ?? d.unit, status: (e?.status as WhStatus) ?? 'CITED', source: e?.source ?? null, location, note: d.note };
  }
  for (const d of ASSUMED) {
    const e = P[d.key];
    const v = e ? entryNumber(e) : undefined;
    if (v !== undefined) {
      out[d.name] = v;
      out.info[d.name] = { key: d.key, value: v, unit: e?.unit ?? d.unit, status: (e?.status as WhStatus) ?? 'ASSUMED', source: e?.source ?? null, location: e?.location, note: e?.note ?? d.note };
    } else {
      out[d.name] = d.fallback!;
      out.info[d.name] = { key: d.key, value: d.fallback!, unit: d.unit, status: d.name === 'rnaPerPfu' ? 'CITED' : 'ASSUMED', source: d.name === 'rnaPerPfu' ? 'banerjee2016' : null, location: d.name === 'rnaPerPfu' ? 'Discussion' : undefined, note: d.note };
    }
  }
  return out;
}

/** Within-host basic reproductive number (Banerjee 2016 equation 3.1). */
export function withinHostR0(p: Pick<WithinHostParams, 'p' | 'beta' | 'T0' | 'delta' | 'gamma'>): number {
  return (p.p * p.beta * p.T0) / (p.delta * (p.gamma + p.beta * p.T0));
}

export type WhEventKind =
  | 'infection'
  | 'viraemiaDetectable'
  | 'symptomOnset'
  | 'viraemiaPeak'
  | 'igmSeroconversion'
  | 'iggSeroconversion'
  | 'bbbCrossing'
  | 'neuroSigns'
  | 'cnsPeak'
  | 'viraemiaCleared'
  | 'cnsCleared'
  | 'recovery'
  | 'discharge'
  | 'death';

export interface WhEvent {
  day: number;
  kind: WhEventKind;
}

export interface WithinHostOptions {
  days: number;
  /** Output interval (days). Integration is adaptive inside each interval. */
  dt: number;
  seed: number;
  /** Agent's days from infection to symptom onset (src/sim/agents.ts latent). */
  latent?: number;
  /** Agent's days of illness or hospital stay (src/sim/agents.ts duration). */
  duration?: number;
  /** Integrate blood virus exactly instead of quasi-steady once neutralisation dominates (slow; for tests). */
  exact?: boolean;
}

export interface WithinHostResult {
  t: Float32Array;
  /** Blood viral RNA, copies per ml (what NAT screening measures): infectious virus times rnaPerPfu plus antibody-bound RNA. */
  virusBlood: Float32Array;
  /** CNS virus, PFU per g (0 when the regime has no CNS entry). */
  virusCns: Float32Array;
  /** Susceptible target cells as a fraction of T0. */
  targetCells: Float32Array;
  /** Interferon response, dimensionless 0 to about 1. */
  interferon: Float32Array;
  /** IgM titre (titre units, threshold igmThreshold). */
  igm: Float32Array;
  /** IgG titre (titre units, threshold iggThreshold). */
  igg: Float32Array;
  /** CNS inflammation index (0 none, about 1 severe). */
  cnsInflammation: Float32Array;
  /** Infectious virus in blood, PFU per ml. */
  infectiousBlood: Float32Array;
  /** Infected cells (eclipse plus productive) as a fraction of T0. */
  infectedCells: Float32Array;
  /** Fraction of the modelled neuron pool lost. */
  neuronLoss: Float32Array;
  /** CNS-infiltrating T cells, 0 to 1. */
  cnsTcells: Float32Array;
  events: WhEvent[];
  regime: Regime;
  /** Day of first detectable RNA (anchor for the Busch 2008 antibody timing). */
  detectDay: number;
  thresholds: { rnaLod: number; igm: number; igg: number; cns: number };
  /** Within-host R0 of this run (equation 3.1 with the run's p, beta, T0). */
  r0: number;
  /** Largest relative drift of the conserved totals: T + Tr + I1 + I2 + dead = T0, and neurons + infected + lost = 1. */
  conservationError: { periphery: number; cns: number };
  /** Number of accepted adaptive integration steps. */
  steps: number;
}

// State vector layout.
const T = 0, TR = 1, I1 = 2, I2 = 3, DP = 4, V = 5, RC = 6, F = 7, M = 8, G = 9, N = 10, IC = 11, ND = 12, VC = 13, TC = 14, Z = 15;
const NS = 16;

interface RunCoeffs {
  beta: number; p: number; delta: number; gamma: number; k: number; rho: number;
  T0: number; c: number;
  sF: number; KF: number; dF: number; eps: number; phi: number; omega: number;
  eta: number; Mmax: number; dM: number; etaG: number; Gmax: number;
  gR: number;
  chi: number;
  kB: number; aF: number; bc: number; pc: number; dc: number; gc: number; sA: number;
  sT: number; KT: number; dT: number; kT: number;
  aZ: number; KZ: number; bZ: number; dZ: number;
  // switches (set at output boundaries)
  mOn: number; mDecay: number; gOn: number; tOn: number;
  /** 1 when blood virus is in quasi-steady state (its relaxation is much faster than everything else). */
  qss: number;
}

function deriv(y: Float64Array, c: RunCoeffs, out: Float64Array) {
  const tT = y[T], tr = y[TR], i1 = y[I1], i2 = y[I2], v = y[V], rc = y[RC], f = y[F];
  const m = y[M], g = y[G], n = y[N], ic = y[IC], vc = y[VC], tc = y[TC], z = y[Z];
  const A = m + g;
  const prod = (c.p * i2) / (1 + c.eps * f);
  // Once antibodies neutralise virus within seconds, V is slaved to its production (QSS).
  const vv = c.qss ? prod / (c.gamma + c.beta * tT + c.rho * A) : v;
  const infect = c.beta * tT * vv;
  const protect = c.phi * f * tT;
  const revert = c.omega * tr;
  const neut = c.rho * A * vv;
  out[T] = -infect - protect + revert;
  out[TR] = protect - revert;
  out[I1] = infect - c.k * i1;
  out[I2] = c.k * i1 - c.delta * i2;
  out[DP] = c.delta * i2;
  out[V] = c.qss ? 0 : prod - c.gamma * v - infect - neut;
  out[RC] = c.c * c.chi * neut - c.gR * rc;
  out[F] = (c.sF * i2) / (i2 + c.KF) - c.dF * f;
  out[M] = c.mOn * c.eta * (1 - m / c.Mmax) - c.mDecay * c.dM * m;
  out[G] = c.gOn * c.etaG * (1 - g / c.Gmax);
  // CNS
  const entry = c.kB * (1 + c.aF * f) * vv;
  const ninf = c.bc * n * vc;
  const kill = c.kT * tc * ic;
  out[N] = -ninf;
  out[IC] = ninf - c.dc * ic - kill;
  out[ND] = c.dc * ic + kill;
  out[VC] = entry + c.pc * ic - c.gc * vc - c.rho * c.sA * A * vc;
  out[TC] = c.tOn * c.sT * (vc / (vc + c.KT)) * (1 - tc) - c.dT * tc;
  out[Z] = (c.aZ * ic) / (ic + c.KZ) + c.bZ * tc - c.dZ * z;
}

/** Relaxation rate of blood virus (1/day) and its quasi-steady value. */
function virusRelax(y: Float64Array, c: RunCoeffs): number {
  return c.gamma + c.beta * y[T] + c.rho * (y[M] + y[G]);
}
function virusQss(y: Float64Array, c: RunCoeffs): number {
  return (c.p * y[I2]) / (1 + c.eps * y[F]) / virusRelax(y, c);
}
/** Above this relaxation rate (1/day, about 1 minute) blood virus is treated as quasi-steady. */
const QSS_ON = 1500;
const QSS_OFF = 1000;

// Dormand-Prince 5(4) coefficients.
const A21 = 1 / 5;
const A31 = 3 / 40, A32 = 9 / 40;
const A41 = 44 / 45, A42 = -56 / 15, A43 = 32 / 9;
const A51 = 19372 / 6561, A52 = -25360 / 2187, A53 = 64448 / 6561, A54 = -212 / 729;
const A61 = 9017 / 3168, A62 = -355 / 33, A63 = 46732 / 5247, A64 = 49 / 176, A65 = -5103 / 18656;
const B1 = 35 / 384, B3 = 500 / 1113, B4 = 125 / 192, B5 = -2187 / 6784, B6 = 11 / 84;
const E1 = 71 / 57600, E3 = -71 / 16695, E4 = 71 / 1920, E5 = -17253 / 339200, E6 = 22 / 525, E7 = -1 / 40;

class Integrator {
  private k1 = new Float64Array(NS);
  private k2 = new Float64Array(NS);
  private k3 = new Float64Array(NS);
  private k4 = new Float64Array(NS);
  private k5 = new Float64Array(NS);
  private k6 = new Float64Array(NS);
  private k7 = new Float64Array(NS);
  private tmp = new Float64Array(NS);
  private yn = new Float64Array(NS);
  h = 1e-3;
  steps = 0;
  constructor(private readonly atol: Float64Array, private readonly rtol: number) {}

  /** Advance y in place over [0, span] with adaptive steps. */
  advance(y: Float64Array, span: number, c: RunCoeffs) {
    const { k1, k2, k3, k4, k5, k6, k7, tmp, yn } = this;
    let t = 0;
    deriv(y, c, k1);
    let guard = 0;
    while (t < span - 1e-12) {
      if (++guard > 2_000_000) throw new Error('withinhost: step limit exceeded');
      let h = Math.min(this.h, span - t);
      for (let i = 0; i < NS; i++) tmp[i] = y[i] + h * A21 * k1[i];
      deriv(tmp, c, k2);
      for (let i = 0; i < NS; i++) tmp[i] = y[i] + h * (A31 * k1[i] + A32 * k2[i]);
      deriv(tmp, c, k3);
      for (let i = 0; i < NS; i++) tmp[i] = y[i] + h * (A41 * k1[i] + A42 * k2[i] + A43 * k3[i]);
      deriv(tmp, c, k4);
      for (let i = 0; i < NS; i++) tmp[i] = y[i] + h * (A51 * k1[i] + A52 * k2[i] + A53 * k3[i] + A54 * k4[i]);
      deriv(tmp, c, k5);
      for (let i = 0; i < NS; i++) tmp[i] = y[i] + h * (A61 * k1[i] + A62 * k2[i] + A63 * k3[i] + A64 * k4[i] + A65 * k5[i]);
      deriv(tmp, c, k6);
      for (let i = 0; i < NS; i++) yn[i] = y[i] + h * (B1 * k1[i] + B3 * k3[i] + B4 * k4[i] + B5 * k5[i] + B6 * k6[i]);
      deriv(yn, c, k7);
      let err = 0;
      let negative = false;
      for (let i = 0; i < NS; i++) {
        const e = h * (E1 * k1[i] + E3 * k3[i] + E4 * k4[i] + E5 * k5[i] + E6 * k6[i] + E7 * k7[i]);
        const sc = this.atol[i] + this.rtol * Math.max(Math.abs(y[i]), Math.abs(yn[i]));
        const r = e / sc;
        err = Math.max(err, r * r);
        if (yn[i] < -this.atol[i]) negative = true;
      }
      err = Math.sqrt(err);
      if (err <= 1 && !negative) {
        t += h;
        this.steps++;
        for (let i = 0; i < NS; i++) {
          y[i] = yn[i] < 0 ? 0 : yn[i];
          k1[i] = k7[i];
        }
        if (c.qss) y[V] = virusQss(y, c);
        const fac = err === 0 ? 4 : Math.min(4, Math.max(0.2, 0.9 * Math.pow(err, -0.2)));
        this.h = Math.min(0.25, h * fac);
      } else {
        this.h = h * (negative ? 0.25 : Math.max(0.1, 0.9 * Math.pow(err, -0.25)));
        if (this.h < 1e-10) throw new Error('withinhost: step size underflow');
      }
    }
  }
}

function isParametersJson(x: unknown): x is ParametersJson {
  return !!x && typeof x === 'object' && 'parameters' in (x as object) && 'citations' in (x as object);
}

/**
 * Run the within-host model for one human agent.
 * @param outcome HumanOutcome code drawn by the population model (never changed here).
 * @param params resolved WithinHostParams, or the parsed data/parameters.json.
 */
export function runWithinHost(outcome: number, params: WithinHostParams | ParametersJson, opts: WithinHostOptions): WithinHostResult {
  const P = isParametersJson(params) ? resolveWithinHostParams(params) : params;
  if (P.missing.length) throw new Error(`withinhost: missing parameters ${P.missing.join(', ')}`);
  const regime = REGIMES[(outcome in REGIMES ? outcome : HumanOutcome.Asymptomatic) as HumanOutcomeCode];
  const dt = opts.dt > 0 ? opts.dt : 0.05;
  const nOut = Math.max(2, Math.floor(opts.days / dt + 1e-9) + 1);

  // Per-patient variation: small seeded log-normal jitter (deterministic for a seed).
  const rng = new Rng(hashKey(opts.seed >>> 0, outcome, 0x7768));
  const jit = (s: number) => Math.exp(s * rng.normal());
  const jp = jit(0.08), jb = jit(0.06), jT = jit(0.05), jV = jit(0.3), jR = jit(0.05);
  const jB = jit(0.12), jC = jit(0.1), jK = jit(0.1), jF = jit(0.08);

  const T0 = P.T0 * jT;
  const c: RunCoeffs = {
    beta: P.beta * jb,
    p: P.p * regime.pMul * jp,
    delta: P.delta,
    gamma: P.gamma,
    k: P.k,
    rho: P.rho,
    T0,
    c: P.rnaPerPfu,
    sF: P.ifnRate * regime.ifnMul * jF,
    KF: P.ifnHalfSat,
    dF: P.ifnDecay,
    eps: P.ifnInhibition,
    phi: P.ifnProtection,
    omega: P.refractoryLoss,
    eta: P.eta,
    Mmax: P.igmMax,
    dM: 0,
    etaG: P.iggRate,
    Gmax: P.iggMax,
    gR: P.complexClearance * jR,
    chi: P.complexFraction,
    kB: P.bbbRate * regime.bbbMul * jB,
    aF: P.bbbIfnGain,
    bc: P.cnsBeta,
    pc: P.cnsP * regime.cnsPMul * jC,
    dc: P.cnsDelta,
    gc: P.cnsGamma,
    sA: P.cnsAntibodyAccess * regime.abAccessMul,
    sT: P.tcellRate * regime.tcellMul * jK,
    KT: P.tcellHalfSat,
    dT: P.tcellDecay,
    kT: P.tcellKill * regime.tcellMul * jK,
    aZ: P.inflamRate,
    KZ: P.inflamHalfSat,
    bZ: P.inflamTcell,
    dZ: P.inflamDecay,
    mOn: 0,
    mDecay: 0,
    gOn: 0,
    tOn: 0,
    qss: 0,
  };
  const tcellStart = P.tcellDelay + regime.tcellLag;

  const y = new Float64Array(NS);
  y[T] = T0;
  y[V] = P.V0 * P.inoculumScale * jV;
  y[N] = 1;
  // Absolute tolerances scaled to each variable's meaningful size.
  const atol = new Float64Array(NS);
  atol[T] = atol[TR] = atol[DP] = T0 * 1e-9;
  atol[I1] = atol[I2] = 1e-9;
  atol[V] = 1e-9;
  atol[RC] = 1e-7;
  atol[F] = 1e-9;
  atol[M] = atol[G] = 1e-7;
  atol[N] = atol[ND] = 1e-10;
  atol[IC] = 1e-12;
  atol[VC] = 1e-9;
  atol[TC] = atol[Z] = 1e-9;
  const integ = new Integrator(atol, 1e-6);

  const res: WithinHostResult = {
    t: new Float32Array(nOut),
    virusBlood: new Float32Array(nOut),
    virusCns: new Float32Array(nOut),
    targetCells: new Float32Array(nOut),
    interferon: new Float32Array(nOut),
    igm: new Float32Array(nOut),
    igg: new Float32Array(nOut),
    cnsInflammation: new Float32Array(nOut),
    infectiousBlood: new Float32Array(nOut),
    infectedCells: new Float32Array(nOut),
    neuronLoss: new Float32Array(nOut),
    cnsTcells: new Float32Array(nOut),
    events: [],
    regime,
    detectDay: NaN,
    thresholds: { rnaLod: P.rnaLod, igm: P.igmThreshold, igg: P.iggThreshold, cns: P.cnsThreshold },
    r0: withinHostR0({ p: c.p, beta: c.beta, T0, delta: c.delta, gamma: c.gamma }),
    conservationError: { periphery: 0, cns: 0 },
    steps: 0,
  };

  const latent = opts.latent ?? P.incubationMean;
  const symptomatic = outcome !== HumanOutcome.Asymptomatic;
  const endDay = symptomatic && opts.duration !== undefined ? latent + opts.duration : NaN;
  const died = outcome === HumanOutcome.NeuroDied;
  const ev = res.events;
  ev.push({ day: 0, kind: 'infection' });
  if (symptomatic) ev.push({ day: latent, kind: 'symptomOnset' });

  let tDetect = NaN;
  let tM = Infinity;
  let tG = Infinity;
  let mDay = NaN, gDay = NaN, cnsDay = NaN, neuroDay = NaN, clearDay = NaN, cnsClearDay = NaN;
  let peakRna = -1, peakRnaDay = 0, peakCns = -1, peakCnsDay = 0;
  let frozen = false;
  // Time for a saturating antibody ODE to reach its threshold after switching on.
  const tToThresh = (rate: number, mx: number, th: number) => (-mx / rate) * Math.log(1 - th / mx);
  const mLag = tToThresh(c.eta, c.Mmax, P.igmThreshold);
  const gLag = tToThresh(c.etaG, c.Gmax, P.iggThreshold);
  const deathDay = died && Number.isFinite(endDay) ? endDay : Infinity;

  const rnaOf = () => c.c * y[V] + y[RC];
  // Crossing time between two checkpoints, interpolated in log space (linear if a value is zero).
  const cross = (a: number, b: number, th: number, t0: number, t1: number) => {
    if (a > 0 && b > 0 && a !== b) return t0 + ((t1 - t0) * (Math.log(th) - Math.log(a))) / (Math.log(b) - Math.log(a));
    return b !== a ? t0 + ((t1 - t0) * (th - a)) / (b - a) : t1;
  };

  const record = (j: number, t: number) => {
    res.t[j] = t;
    res.virusBlood[j] = rnaOf();
    res.virusCns[j] = y[VC];
    res.targetCells[j] = y[T] / T0;
    res.interferon[j] = y[F];
    res.igm[j] = y[M];
    res.igg[j] = y[G];
    res.cnsInflammation[j] = y[Z];
    res.infectiousBlood[j] = y[V];
    res.infectedCells[j] = (y[I1] + y[I2]) / T0;
    res.neuronLoss[j] = y[ND];
    res.cnsTcells[j] = y[TC];
    const ce = res.conservationError;
    ce.periphery = Math.max(ce.periphery, Math.abs((y[T] + y[TR] + y[I1] + y[I2] + y[DP]) / T0 - 1));
    ce.cns = Math.max(ce.cns, Math.abs(y[N] + y[IC] + y[ND] - 1));
  };

  // Internal checkpoints every CHECK days (independent of the output step) carry the event
  // detection; switch times, death and output times are exact breakpoints of the integration.
  const CHECK = 0.02;
  let t = 0;
  let nextOut = 1;
  let prev = { rna: rnaOf(), m: y[M], g: y[G], vc: y[VC], z: y[Z] };
  record(0, 0);
  while (nextOut < nOut) {
    const tOut = nextOut * dt;
    let tn = Math.min(t + CHECK, tOut);
    for (const b of [tM, tM + P.igmProductionDays, tG, tcellStart, deathDay]) if (b > t + 1e-9 && b < tn) tn = b;
    if (!frozen) {
      c.mOn = t >= tM - 1e-9 && t < tM + P.igmProductionDays - 1e-9 ? 1 : 0;
      if (t >= tM + P.igmProductionDays - 1e-9 && c.mDecay === 0) {
        // IgM wanes after production ends, reaching the threshold at the cited mean duration.
        c.mDecay = 1;
        const remaining = Math.max(1, P.igmDurationDays - (t - tDetect));
        c.dM = Math.log(Math.max(1.0001, y[M] / P.igmThreshold)) / remaining;
      }
      c.gOn = t >= tG - 1e-9 ? 1 : 0;
      c.tOn = t >= tcellStart - 1e-9 ? 1 : 0;
      const relax = virusRelax(y, c);
      if (!opts.exact && !c.qss && relax > QSS_ON) {
        c.qss = 1;
        y[V] = virusQss(y, c);
      } else if (c.qss && relax < QSS_OFF) c.qss = 0;
      integ.advance(y, tn - t, c);
      const cur = { rna: rnaOf(), m: y[M], g: y[G], vc: y[VC], z: y[Z] };
      if (Number.isNaN(tDetect) && cur.rna >= P.rnaLod) {
        tDetect = cross(prev.rna, cur.rna, P.rnaLod, t, tn);
        tM = tDetect + P.igmOnsetDays - mLag;
        tG = tDetect + P.iggOnsetDays - gLag;
        ev.push({ day: tDetect, kind: 'viraemiaDetectable' });
      }
      if (cur.rna > peakRna) { peakRna = cur.rna; peakRnaDay = tn; }
      if (Number.isNaN(mDay) && cur.m >= P.igmThreshold) { mDay = cross(prev.m, cur.m, P.igmThreshold, t, tn); ev.push({ day: mDay, kind: 'igmSeroconversion' }); }
      if (Number.isNaN(gDay) && cur.g >= P.iggThreshold) { gDay = cross(prev.g, cur.g, P.iggThreshold, t, tn); ev.push({ day: gDay, kind: 'iggSeroconversion' }); }
      if (!Number.isNaN(tDetect) && Number.isNaN(clearDay) && tn > peakRnaDay && prev.rna >= P.rnaLod && cur.rna < P.rnaLod) {
        clearDay = cross(prev.rna, cur.rna, P.rnaLod, t, tn);
        ev.push({ day: clearDay, kind: 'viraemiaCleared' });
      }
      if (Number.isNaN(cnsDay) && cur.vc >= P.cnsThreshold) { cnsDay = cross(prev.vc, cur.vc, P.cnsThreshold, t, tn); ev.push({ day: cnsDay, kind: 'bbbCrossing' }); }
      if (cur.vc > peakCns) { peakCns = cur.vc; peakCnsDay = tn; }
      if (!Number.isNaN(cnsDay) && Number.isNaN(cnsClearDay) && !died && tn > peakCnsDay && prev.vc >= P.cnsThreshold && cur.vc < P.cnsThreshold) {
        cnsClearDay = cross(prev.vc, cur.vc, P.cnsThreshold, t, tn);
        ev.push({ day: cnsClearDay, kind: 'cnsCleared' });
      }
      if (Number.isNaN(neuroDay) && cur.z >= P.neuroSignsThreshold) { neuroDay = cross(prev.z, cur.z, P.neuroSignsThreshold, t, tn); ev.push({ day: neuroDay, kind: 'neuroSigns' }); }
      prev = cur;
    }
    t = tn;
    // Physiology stops at death: the state is held from then on.
    if (t >= deathDay - 1e-9) frozen = true;
    if (Math.abs(t - tOut) < 1e-9) {
      record(nextOut, tOut);
      nextOut++;
    }
  }
  if (!Number.isNaN(tDetect)) ev.push({ day: peakRnaDay, kind: 'viraemiaPeak' });
  if (!Number.isNaN(cnsDay)) ev.push({ day: peakCnsDay, kind: 'cnsPeak' });
  if (symptomatic && Number.isFinite(endDay) && endDay <= opts.days) {
    ev.push({ day: endDay, kind: died ? 'death' : outcome === HumanOutcome.Fever ? 'recovery' : 'discharge' });
  }
  res.detectDay = tDetect;
  res.steps = integ.steps;
  ev.sort((a, b) => a.day - b.day);
  return res;
}

/** Sample a result at fractional day d (linear interpolation, clamped). */
export function sampleSeries(res: WithinHostResult, series: Float32Array, d: number): number {
  const n = res.t.length;
  const dt = n > 1 ? res.t[1] - res.t[0] : 1;
  const x = Math.min(n - 1, Math.max(0, d / dt));
  const i = Math.floor(x);
  const f = x - i;
  return i + 1 < n ? series[i] * (1 - f) + series[i + 1] * f : series[n - 1];
}

/** Provenance list for the UI and docs. */
export function withinHostProvenance(P: WithinHostParams): WhParamInfo[] {
  return Object.values(P.info);
}
