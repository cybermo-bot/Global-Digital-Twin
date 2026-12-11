// Virtual nerve conduction study of the median nerve: compound muscle action potential (CMAP) from
// abductor pollicis brevis after wrist and elbow stimulation, and the antidromic sensory nerve action
// potential (SNAP) at digit 2, built bottom-up from a pool of motor units and sensory fibres.
//
// Each motor unit has its own axon diameter; its conduction velocity comes from the myelinated axon
// model (axon.ts: the velocity per micrometre of diameter, and the slowing caused by thinner myelin).
// The CMAP is the sum of the surface potentials of the surviving motor units, each arriving at its own
// latency. Losing anterior horn cells (West Nile poliomyelitis) removes motor units: the CMAP shrinks
// while the fastest surviving axons keep a normal velocity and the sensory potential stays normal,
// the pattern Sejvar et al. 2003 reported. Demyelination (a what-if, as in Guillain-Barre syndrome)
// instead slows conduction, disperses the CMAP and blocks some axons.

import { Rng, hashKey } from '../sim/rng';
import { propagate } from './axon';
import type { AxonParams, NcsParams } from './params';

/** Normal limits of Chen et al. 2016 (AANEM reference values, adults). */
export const NCS_REFERENCE = {
  source: 'chen2016',
  medianMotor: { amplitudeMv: 4.1, distalLatencyMs: 4.5, velocity: 49 },
  medianSensory: { amplitudeUv: 11, onsetLatencyMs: 3.3, velocity: 43 },
} as const;

export interface NcsState {
  /** Fraction of the motor neurons of the pool lost in the anterior horn (C8 and T1 segments). */
  anteriorHornLoss: number;
  /** Days since the loss, for collateral reinnervation. */
  daysSinceLoss: number;
  /** Mean loss of myelin along the nerve, 0 healthy to 1 bare axons (what-if). */
  demyelination: number;
  /** Fraction of sensory fibres lost (dorsal root ganglion or axonal neuropathy), 0 by default. */
  sensoryLoss: number;
}

export const HEALTHY_NCS: NcsState = { anteriorHornLoss: 0, daysSinceLoss: 0, demyelination: 0, sensoryLoss: 0 };

export interface NcsTrace {
  /** Time after the stimulus, ms. */
  t: Float32Array;
  /** Potential, mV for motor traces and microvolts for the sensory trace, negative phase drawn upwards. */
  v: Float32Array;
}

export interface NcsResult {
  wrist: NcsTrace;
  elbow: NcsTrace;
  sensory: NcsTrace;
  motor: { distalLatencyMs: number; amplitudeMv: number; proximalAmplitudeMv: number; velocity: number; durationMs: number };
  sensoryMeasures: { onsetLatencyMs: number; amplitudeUv: number; velocity: number };
  unitsAlive: number;
  unitsTotal: number;
  /** Measures outside the reference limits. */
  abnormal: string[];
}

interface Fibre {
  d: number;
  size: number;
  u1: number;
  u2: number;
  u3: number;
  u4: number;
}

/** Velocity per micrometre of fibre diameter and the slowing table, computed once from the axon model. */
export interface AxonCurve {
  perUm: number;
  myelin: number[];
  ratio: number[];
}

let cache: { key: string; curve: AxonCurve } | null = null;

export function axonCurve(P: AxonParams): AxonCurve {
  const key = JSON.stringify(P);
  if (cache && cache.key === key) return cache.curve;
  const base = propagate(P, { diameterUm: 10, nodes: 24 }, 3);
  const myelin = [0, 0.025, 0.05, 0.1, 0.2, 0.3, 0.5, 0.75, 1];
  const ratio = myelin.map((f) => {
    if (f === 1) return 1;
    const m = Array.from({ length: 23 }, (_, i) => (i >= 6 && i < 18 ? f : 1));
    const r = propagate(P, { diameterUm: 10, nodes: 24, myelin: m }, 6);
    if (r.blocked) return 0;
    const v = (r.nodeX[18] - r.nodeX[6]) / (r.arrival[18] - r.arrival[6]);
    return v / base.velocity;
  });
  const curve = { perUm: base.velocity / 10, myelin, ratio };
  cache = { key, curve };
  return curve;
}

function slowing(curve: AxonCurve, f: number): number {
  const { myelin, ratio } = curve;
  if (f >= 1) return 1;
  for (let k = 1; k < myelin.length; k++) {
    if (f <= myelin[k]) {
      const a = (f - myelin[k - 1]) / (myelin[k] - myelin[k - 1]);
      // A blocked end point stays blocked until the next tabulated value conducts.
      if (ratio[k - 1] === 0 && a < 0.5) return 0;
      return ratio[k - 1] + a * (ratio[k] - ratio[k - 1]);
    }
  }
  return 1;
}

/** First Hermite-Rodriguez function, negated and delayed so the first phase rises from the baseline at time 0. */
function hr1(t: number, sigma: number): number {
  const x = t / sigma - 2;
  return -x * Math.exp(0.5 - 0.5 * x * x);
}

function pool(n: number, mean: number, sd: number, seed: number, sizes: boolean): Fibre[] {
  const rng = new Rng(seed);
  return Array.from({ length: n }, () => ({
    d: Math.max(2, mean + sd * rng.normal()),
    // Motor unit sizes are skewed: many small units, a few large ones.
    size: sizes ? Math.exp(0.7 * rng.normal()) : 1,
    u1: rng.next(),
    u2: rng.next(),
    u3: rng.next(),
    u4: rng.next(),
  }));
}

const DT = 0.05;
const T_END = 30;

function trace(): NcsTrace {
  const n = Math.round(T_END / DT);
  return { t: Float32Array.from({ length: n }, (_, i) => i * DT), v: new Float32Array(n) };
}

function add(tr: NcsTrace, latency: number, amp: number, sigma: number) {
  const i0 = Math.max(0, Math.floor(latency / DT));
  const i1 = Math.min(tr.v.length, Math.ceil((latency + 8 * sigma) / DT));
  for (let i = i0; i < i1; i++) tr.v[i] += amp * hr1(tr.t[i] - latency, sigma);
}

function measure(tr: NcsTrace) {
  let peak = 0,
    ip = 0;
  for (let i = 0; i < tr.v.length; i++) if (tr.v[i] > peak) (peak = tr.v[i]), (ip = i);
  let onset = NaN;
  for (let i = 0; i <= ip; i++)
    if (tr.v[i] > 0.02 * peak) {
      onset = tr.t[i];
      break;
    }
  let end = ip;
  while (end < tr.v.length - 1 && tr.v[end] > 0) end++;
  return { onset, peak, duration: tr.t[end] - (Number.isNaN(onset) ? 0 : onset) };
}

/** Simulate the study. `seed` fixes the person's own pool of fibres. */
export function nerveConduction(P: NcsParams, A: AxonParams, s: NcsState, seed = 1): NcsResult {
  const curve = axonCurve(A);
  const motor = pool(Math.round(P.apbMotorUnits), P.motorDiameterUm, P.motorDiameterSdUm, hashKey(seed, 11), true);
  const sensory = pool(Math.round(P.sensoryFibres), P.sensoryDiameterUm, P.sensoryDiameterSdUm, hashKey(seed, 12), false);
  const loss = Math.max(0, Math.min(1, s.anteriorHornLoss));
  const sprout = 1 + (Math.min(P.sproutMax, 1 / Math.max(1e-3, 1 - loss)) - 1) * (1 - Math.exp(-s.daysSinceLoss / P.sproutTauDays));
  // Calibration scale: the healthy pool gives the target CMAP and SNAP.
  const scale = calibration(P, curve, motor, sensory);

  const wrist = trace();
  const elbow = trace();
  const sens = trace();
  let alive = 0;
  for (const u of motor) {
    if (u.u1 < loss) continue; // motor neuron lost
    alive++;
    const demy = s.demyelination;
    // Myelin left on the distal and forearm segments; the longer forearm segment meets more lesions.
    const fDist = 1 - demy * (0.4 + 1.2 * u.u2);
    const fFore = 1 - demy * (0.4 + 1.2 * Math.max(u.u3, u.u4));
    const vDist = curve.perUm * u.d * slowing(curve, Math.max(0, fDist));
    const vFore = curve.perUm * u.d * slowing(curve, Math.max(0, fFore));
    const amp = u.size * sprout * scale.motor;
    if (vDist <= 0) continue;
    const latW = P.residualLatencyMs + P.distalMm / vDist;
    add(wrist, latW, amp, P.muapSigmaMs);
    if (vFore > 0) add(elbow, latW + P.forearmMm / vFore, amp, P.muapSigmaMs);
  }
  for (const f of sensory) {
    if (f.u1 < s.sensoryLoss) continue;
    const fm = 1 - s.demyelination * (0.4 + 1.2 * f.u2);
    const v = curve.perUm * f.d * slowing(curve, Math.max(0, fm));
    if (v <= 0) continue;
    add(sens, P.sensoryMm / v, scale.sensory, P.sfapSigmaMs);
  }
  const mw = measure(wrist);
  const me = measure(elbow);
  const ms = measure(sens);
  const res: NcsResult = {
    wrist,
    elbow,
    sensory: sens,
    motor: {
      distalLatencyMs: mw.onset,
      amplitudeMv: mw.peak,
      proximalAmplitudeMv: me.peak,
      velocity: P.forearmMm / (me.onset - mw.onset),
      durationMs: mw.duration,
    },
    sensoryMeasures: { onsetLatencyMs: ms.onset, amplitudeUv: ms.peak, velocity: P.sensoryMm / ms.onset },
    unitsAlive: alive,
    unitsTotal: motor.length,
    abnormal: [],
  };
  const R = NCS_REFERENCE;
  if (!(res.motor.amplitudeMv >= R.medianMotor.amplitudeMv)) res.abnormal.push('motorAmplitude');
  if (!(res.motor.distalLatencyMs <= R.medianMotor.distalLatencyMs)) res.abnormal.push('distalLatency');
  if (!(res.motor.velocity >= R.medianMotor.velocity)) res.abnormal.push('motorVelocity');
  if (!(res.sensoryMeasures.amplitudeUv >= R.medianSensory.amplitudeUv)) res.abnormal.push('sensoryAmplitude');
  if (!(res.sensoryMeasures.onsetLatencyMs <= R.medianSensory.onsetLatencyMs)) res.abnormal.push('sensoryLatency');
  if (res.motor.proximalAmplitudeMv < 0.5 * res.motor.amplitudeMv) res.abnormal.push('conductionBlock');
  return res;
}

function calibration(P: NcsParams, curve: AxonCurve, motor: Fibre[], sensory: Fibre[]) {
  const w = trace();
  for (const u of motor) add(w, P.residualLatencyMs + P.distalMm / (curve.perUm * u.d), u.size, P.muapSigmaMs);
  const s = trace();
  for (const f of sensory) add(s, P.sensoryMm / (curve.perUm * f.d), 1, P.sfapSigmaMs);
  return { motor: P.cmapTargetMv / measure(w).peak, sensory: P.snapTargetUv / measure(s).peak };
}
