// Virtual brain: a network of Jansen-Rit neural masses (one per connectome node) coupled through the
// structural connectome with conduction delays, after the virtual brain twin framework of
// Sanz Leon et al. 2013 and Hashemi et al. 2026.
//
// Each node is a cortical column with three populations (pyramidal cells, excitatory and inhibitory
// interneurons), Jansen and Rit 1995:
//   y0' = y3,  y3' = A a S(y1 - y2) - 2 a y3 - a^2 y0
//   y1' = y4,  y4' = A a (p + c + C2 S(C1 y0)) - 2 a y4 - a^2 y1
//   y2' = y5,  y5' = B b C4 S(C3 y0) - 2 b y5 - b^2 y2
//   S(v) = 2 e0 / (1 + exp(r (v0 - v)))
// y1 - y2 is the mean membrane potential of the pyramidal cells, the source of the EEG.
// Long-range input c_i = G / mean strength * sum_j w_ij S(y1_j - y2_j)(t - d_ij), d_ij = length_ij / speed.
// Integration: Heun, step dt, external input p redrawn uniformly in [pMin, pMax] every noiseHoldMs.

import { Rng } from '../sim/rng';
import type { Connectome } from './connectome';
import { strength } from './connectome';
import type { JansenRitParams, NetworkParams } from './params';

/** Per-node modulation applied by disease (see link.ts). 1 means healthy. */
export interface NodeModulation {
  /** Multiplies the synaptic rate constants a and b, keeping the area of each postsynaptic potential (slower kinetics give a slower rhythm). */
  rate: Float32Array;
  /** Multiplies A and C (loss of neurons and synapses). */
  gain: Float32Array;
  /** Multiplies the external (thalamic) drive p. */
  drive: Float32Array;
}

export function healthyModulation(n: number): NodeModulation {
  return { rate: new Float32Array(n).fill(1), gain: new Float32Array(n).fill(1), drive: new Float32Array(n).fill(1) };
}

export class BrainNetwork {
  readonly n: number;
  readonly dt: number;
  /** State y0..y5 for every node. */
  readonly y: Float64Array[];
  private readonly k1: Float64Array[];
  private readonly k2: Float64Array[];
  private readonly tmp: Float64Array[];
  /** Ring buffer of firing rates S(y1 - y2), time-major: hist[slot * n + node]. */
  private readonly hist: Float32Array;
  private readonly H: number;
  private readonly delay: Uint16Array;
  private readonly wNorm: Float32Array;
  private readonly coupling: Float64Array;
  private readonly p: Float64Array;
  private step = 0;
  private holdSteps: number;
  private readonly rng: Rng;
  modulation: NodeModulation;
  /** Simulated time in seconds. */
  time = 0;

  constructor(
    readonly c: Connectome,
    readonly jr: JansenRitParams,
    readonly net: NetworkParams,
    seed = 1,
  ) {
    this.n = c.n;
    this.dt = net.dtMs / 1000;
    this.rng = new Rng(seed);
    const mk = () => Array.from({ length: 6 }, () => new Float64Array(this.n));
    this.y = mk();
    this.k1 = mk();
    this.k2 = mk();
    this.tmp = mk();
    const mmPerStep = net.speed * net.dtMs; // m/s equals mm/ms
    let maxD = 1;
    this.delay = new Uint16Array(c.weight.length);
    for (let k = 0; k < c.weight.length; k++) {
      const d = Math.max(1, Math.round(c.lengthMm[k] / mmPerStep));
      this.delay[k] = d;
      if (d > maxD) maxD = d;
    }
    this.H = maxD + 1;
    this.hist = new Float32Array(this.H * this.n);
    const s = strength(c);
    let mean = 0;
    for (const v of s) mean += v;
    mean /= this.n;
    this.wNorm = new Float32Array(c.weight.length);
    for (let k = 0; k < c.weight.length; k++) this.wNorm[k] = c.weight[k] / mean;
    this.coupling = new Float64Array(this.n);
    this.p = new Float64Array(this.n);
    this.holdSteps = Math.max(1, Math.round(jr.noiseHoldMs / net.dtMs));
    this.modulation = healthyModulation(this.n);
    // Start near the fixed point of the uncoupled column with small random offsets.
    for (let i = 0; i < this.n; i++) {
      this.y[0][i] = 0.13 + 0.02 * this.rng.normal();
      this.y[1][i] = 23 + 2 * this.rng.normal();
      this.y[2][i] = 16 + 2 * this.rng.normal();
    }
    const v0 = this.sig(this.y[1][0] - this.y[2][0]);
    this.hist.fill(v0);
  }

  sig(v: number): number {
    return (2 * this.jr.e0) / (1 + Math.exp(this.jr.r * (this.jr.v0 - v)));
  }

  /** Mean pyramidal potential y1 - y2 of node i (mV). */
  source(i: number): number {
    return this.y[1][i] - this.y[2][i];
  }

  /** Firing rate S(y1 - y2) of node i (1/s). */
  rate(i: number): number {
    return this.sig(this.y[1][i] - this.y[2][i]);
  }

  private computeCoupling() {
    const { rowPtr, col } = this.c;
    const n = this.n;
    const H = this.H;
    const now = this.step % H;
    const G = this.net.G;
    for (let i = 0; i < n; i++) {
      let acc = 0;
      for (let k = rowPtr[i]; k < rowPtr[i + 1]; k++) {
        let slot = now - this.delay[k];
        if (slot < 0) slot += H;
        acc += this.wNorm[k] * this.hist[slot * n + col[k]];
      }
      this.coupling[i] = G * acc;
    }
  }

  private rhs(y: Float64Array[], out: Float64Array[]) {
    const { A, B, a, b, C } = this.jr;
    const C1 = C,
      C2 = 0.8 * C,
      C3 = 0.25 * C,
      C4 = 0.25 * C;
    const m = this.modulation;
    for (let i = 0; i < this.n; i++) {
      const ra = a * m.rate[i];
      const rb = b * m.rate[i];
      const g = m.gain[i];
      // Slower kinetics keep the area of each postsynaptic potential (the charge it carries): the
      // peak scales with the rate, so the static gain A / a of the column stays the same.
      const Ai = A * g * m.rate[i];
      const Bi = B * m.rate[i];
      const y0 = y[0][i],
        y1 = y[1][i],
        y2 = y[2][i];
      out[0][i] = y[3][i];
      out[1][i] = y[4][i];
      out[2][i] = y[5][i];
      out[3][i] = Ai * ra * this.sig(y1 - y2) - 2 * ra * y[3][i] - ra * ra * y0;
      out[4][i] = Ai * ra * (this.p[i] * m.drive[i] + this.coupling[i] + C2 * g * this.sig(C1 * g * y0)) - 2 * ra * y[4][i] - ra * ra * y1;
      out[5][i] = Bi * rb * C4 * g * this.sig(C3 * g * y0) - 2 * rb * y[5][i] - rb * rb * y2;
    }
  }

  /** Advance one integration step. */
  tick() {
    const { pMin, pMax } = this.jr;
    if (this.step % this.holdSteps === 0) for (let i = 0; i < this.n; i++) this.p[i] = pMin + (pMax - pMin) * this.rng.next();
    this.computeCoupling();
    const dt = this.dt;
    this.rhs(this.y, this.k1);
    for (let s = 0; s < 6; s++) for (let i = 0; i < this.n; i++) this.tmp[s][i] = this.y[s][i] + dt * this.k1[s][i];
    // Second stage reuses the same delayed coupling (delays are at least one step) and the same input.
    const out = this.k2;
    this.rhs(this.tmp, out);
    for (let s = 0; s < 6; s++) for (let i = 0; i < this.n; i++) this.y[s][i] += 0.5 * dt * (this.k1[s][i] + out[s][i]);
    this.step++;
    const slot = this.step % this.H;
    const base = slot * this.n;
    for (let i = 0; i < this.n; i++) this.hist[base + i] = this.sig(this.y[1][i] - this.y[2][i]);
    this.time += dt;
  }

  /**
   * Run for `seconds`, recording every `every` steps. `record` receives the step index of the sample.
   * Returns the number of samples taken.
   */
  run(seconds: number, every: number, record: (sample: number) => void): number {
    const steps = Math.round(seconds / this.dt);
    let samples = 0;
    for (let s = 0; s < steps; s++) {
      this.tick();
      if (this.step % every === 0) record(samples++);
    }
    return samples;
  }
}
