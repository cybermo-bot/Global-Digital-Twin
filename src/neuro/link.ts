// The link between the infection model and the nervous system twin.
//
// The within-host model (src/sim/withinhost.ts) gives, for one infected person, the course of CNS virus,
// CNS inflammation and the fraction of the modelled neuron pool that is lost. This module turns that
// course into the state of the nervous system on a given day:
//   - regional neuron loss, weighted by West Nile tropism (anterior horn, brainstem, thalamus and basal
//     ganglia, cerebellum; cortex and white matter much less; Guarner 2004, Sejvar 2003);
//   - acute flaccid paralysis (AFP) in a share of neuroinvasive cases, asymmetric, one limb first
//     (Sejvar 2003, Hayes 2005), as a heavier anterior horn loss on one side of one cord segment;
//   - the modulation of the virtual brain (slower synaptic kinetics with inflammation, weaker thalamic
//     drive with deep grey loss, lower gain with cortical loss), which slows the EEG as in encephalitis;
//   - the nerve conduction state of the median nerve on the paralysed side (axonal motor loss,
//     sensory sparing, reinnervation over the following weeks).
// What is drawn here (AFP, its side and limb) depends only on the seed, so a what-if run that changes
// the infection keeps the same person.

import { Rng, hashKey } from '../sim/rng';
import type { WithinHostResult } from '../sim/withinhost';
import type { NodeModulation } from './brain';
import type { NcsState } from './ncs';
import type { LinkParams } from './params';

export const NEURO_REGIONS = ['anteriorHorn', 'brainstem', 'deepGrey', 'cerebellum', 'cortex', 'whiteMatter'] as const;
export type NeuroRegion = (typeof NEURO_REGIONS)[number];
export type Side = 'left' | 'right';
export type Limb = 'arm' | 'leg';
export const CORD_SEGMENTS = ['cervical', 'thoracic', 'lumbar', 'sacral'] as const;
export type CordSegment = (typeof CORD_SEGMENTS)[number];

export interface AfpDraw {
  afp: boolean;
  side: Side;
  limb: Limb;
}

export interface NeuroState {
  day: number;
  regime: WithinHostResult['regime']['name'];
  /** CNS inflammation index, 0 to about 1.4. */
  inflammation: number;
  /** CNS virus, PFU per g. */
  virusCns: number;
  /** Lost fraction of the modelled neuron pool. */
  neuronLoss: number;
  /** Lost fraction per region. */
  regionalLoss: Record<NeuroRegion, number>;
  /** Anterior horn loss per side and cord segment (motor neurons of the arms are cervical, of the legs lumbar). */
  hornLoss: Record<Side, Record<CordSegment, number>>;
  afp: AfpDraw;
  /** Uniform modulation applied to every node of the virtual brain. */
  brain: { rate: number; drive: number; gain: number };
  /** State of the median nerve on the side the clinician would test first (the paralysed side, if any). */
  ncs: NcsState;
  /** Side of that median nerve. */
  ncsSide: Side;
}

const NEURO_REGIMES = new Set(['neuroRecovered', 'neuroDied']);

/** Draw whether this person develops AFP, and where. */
export function drawAfp(regime: WithinHostResult['regime']['name'], L: LinkParams, seed: number, force = false): AfpDraw {
  const rng = new Rng(hashKey(seed, 0x4166, 0x70));
  const u = rng.next();
  const side: Side = rng.next() < 0.5 ? 'left' : 'right';
  const limb: Limb = rng.next() < L.afpArmShare ? 'arm' : 'leg';
  const afp = force || (NEURO_REGIMES.has(regime) && u < L.afpProbability);
  return { afp, side, limb };
}

function interp(t: Float32Array, y: Float32Array, day: number): number {
  const n = t.length;
  if (n === 0) return 0;
  if (day <= t[0]) return y[0];
  if (day >= t[n - 1]) return y[n - 1];
  let lo = 0,
    hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (t[mid] <= day) lo = mid;
    else hi = mid;
  }
  const f = (day - t[lo]) / (t[hi] - t[lo] || 1);
  return y[lo] + f * (y[hi] - y[lo]);
}

function maxOf(a: Float32Array): number {
  let m = 0;
  for (let i = 0; i < a.length; i++) if (a[i] > m) m = a[i];
  return m;
}

/** Mean tropism weighted by the share of the modelled pool in each region (equal shares, ASSUMED). */
function meanTropism(L: LinkParams): number {
  let s = 0;
  for (const r of NEURO_REGIONS) s += L.tropism[r];
  return s / NEURO_REGIONS.length;
}

/** Days since the neuron loss of this run reached half of its value on `day` (0 when there is no loss). */
function daysSinceLoss(r: WithinHostResult, day: number, lossNow: number): number {
  if (lossNow < 1e-4) return 0;
  const half = 0.5 * lossNow;
  for (let i = 0; i < r.t.length; i++) {
    if (r.t[i] > day) break;
    if (r.neuronLoss[i] >= half) return Math.max(0, day - r.t[i]);
  }
  return 0;
}

export interface LinkOptions {
  /** Force AFP for this person (what-if and teaching views). */
  forceAfp?: boolean;
}

/** State of the nervous system on `day` of the infection described by `r`. */
export function neuroStateAt(r: WithinHostResult, day: number, L: LinkParams, seed: number, opt: LinkOptions = {}): NeuroState {
  const inflammation = interp(r.t, r.cnsInflammation, day);
  const virusCns = interp(r.t, r.virusCns, day);
  const loss = interp(r.t, r.neuronLoss, day);
  const lossMax = maxOf(r.neuronLoss);
  const wBar = meanTropism(L);

  const regionalLoss = {} as Record<NeuroRegion, number>;
  for (const g of NEURO_REGIONS) regionalLoss[g] = Math.min(0.98, (loss * L.tropism[g]) / wBar);

  const afp = drawAfp(r.regime.name, L, seed, opt.forceAfp);
  const diffuse = regionalLoss.anteriorHorn;
  const hornLoss = {
    left: { cervical: diffuse, thoracic: diffuse, lumbar: diffuse, sacral: diffuse },
    right: { cervical: diffuse, thoracic: diffuse, lumbar: diffuse, sacral: diffuse },
  } as Record<Side, Record<CordSegment, number>>;
  if (afp.afp) {
    // A forced AFP in a run with no CNS disease still needs a time course: borrow the shape of the
    // inflammation (rise and fall) so the paralysis has an onset.
    const course = lossMax > 1e-4 ? loss / lossMax : Math.min(1, inflammation / Math.max(1e-6, maxOf(r.cnsInflammation)) || 0);
    const focal = L.afpHornLoss * course;
    const seg: CordSegment = afp.limb === 'arm' ? 'cervical' : 'lumbar';
    const other: Side = afp.side === 'left' ? 'right' : 'left';
    hornLoss[afp.side][seg] = Math.max(hornLoss[afp.side][seg], focal);
    hornLoss[other][seg] = Math.max(hornLoss[other][seg], focal * (1 - L.afpAsymmetry));
  }

  const brain = {
    rate: Math.max(0.4, 1 - L.slowing * inflammation),
    drive: Math.max(0.2, 1 - L.drive * regionalLoss.deepGrey),
    gain: Math.max(0.2, 1 - regionalLoss.cortex),
  };

  const ncsSide: Side = afp.afp ? afp.side : 'right';
  const cervical = hornLoss[ncsSide].cervical;
  const ncs: NcsState = {
    anteriorHornLoss: cervical,
    daysSinceLoss: daysSinceLoss(r, day, Math.max(loss, 1e-9)),
    demyelination: 0,
    sensoryLoss: 0,
  };
  if (afp.afp && lossMax <= 1e-4) ncs.daysSinceLoss = 0;

  return {
    day,
    regime: r.regime.name,
    inflammation,
    virusCns,
    neuronLoss: loss,
    regionalLoss,
    hornLoss,
    afp,
    brain,
    ncs,
    ncsSide,
  };
}

/** Write the brain part of a NeuroState into a node modulation. */
export function applyBrainModulation(mod: NodeModulation, s: NeuroState) {
  mod.rate.fill(s.brain.rate);
  mod.drive.fill(s.brain.drive);
  mod.gain.fill(s.brain.gain);
}
