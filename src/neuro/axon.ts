// Myelinated axon: a compartmental cable model of one mammalian motor or sensory fibre.
//
// Nodes of Ranvier carry the CRRSS kinetics (Chiu, Ritchie, Rogart and Stagg 1979, rabbit node at 37 C)
// in the form used by Sweeney, Mortimer and Durand 1987, V in mV above rest, rates in 1/ms:
//   I_Na = gNa m^2 h (V - ENa),  I_L = gL (V - EL)
//   alpha_m = (97 + 0.363 V) / (1 + exp((31 - V) / 5.3)),  beta_m = alpha_m / exp((V - 23.8) / 4.17)
//   beta_h = 15.6 / (1 + exp((24 - V) / 10)),              alpha_h = beta_h / exp((V - 5.5) / 5)
// Geometry after Sweeney 1987: axon diameter d = gRatio D, internode length L = internodeRatio D, node length 1.5 um.
// Internodes are split into compartments whose membrane is the myelin sheath in series with the axolemma,
// with per-lamella capacitance and conductance from McIntyre, Richardson and Grill 2002. Thinning the sheath
// (demyelination) raises its capacitance and conductance, which slows conduction and finally blocks it.
// Numerics: membrane potential by backward Euler on a tridiagonal system (stable for any step), gates by
// exponential Euler.

import type { AxonParams } from './params';

export interface AxonOptions {
  /** Fibre (outer) diameter in micrometres. */
  diameterUm: number;
  /** Number of nodes of Ranvier. */
  nodes: number;
  /** Compartments per internode. */
  segments?: number;
  /** Fraction of the normal myelin left on each internode (length nodes - 1), 1 is healthy. */
  myelin?: ArrayLike<number>;
}

function rates(V: number) {
  const am = (97 + 0.363 * V) / (1 + Math.exp((31 - V) / 5.3));
  const bm = am / Math.exp((V - 23.8) / 4.17);
  const bh = 15.6 / (1 + Math.exp((24 - V) / 10));
  const ah = bh / Math.exp((V - 5.5) / 5);
  return { am, bm, ah, bh };
}

export class MyelinatedAxon {
  readonly n: number;
  /** Potential above rest (mV) of every compartment. */
  readonly V: Float64Array;
  /** Position of every compartment centre along the fibre (mm). */
  readonly x: Float64Array;
  /** Compartment index of every node of Ranvier. */
  readonly nodeIndex: Int32Array;
  private readonly C: Float64Array;
  private readonly gL: Float64Array;
  private readonly gNa: Float64Array;
  private readonly EL: Float64Array;
  private readonly ga: Float64Array;
  private readonly m: Float64Array;
  private readonly h: Float64Array;
  private readonly stim: Float64Array;
  private readonly a: Float64Array;
  private readonly b: Float64Array;
  private readonly c: Float64Array;
  private readonly d: Float64Array;
  private readonly cp: Float64Array;
  private readonly dp: Float64Array;
  /** Time in ms. */
  t = 0;
  readonly internodeMm: number;

  constructor(
    readonly P: AxonParams,
    readonly opt: AxonOptions,
  ) {
    const D = opt.diameterUm;
    const dAx = P.gRatio * D;
    const seg = opt.segments ?? 8;
    const nNodes = opt.nodes;
    const n = nNodes + (nNodes - 1) * seg;
    this.n = n;
    const Lint = P.internodeRatio * D; // um
    this.internodeMm = (Lint + P.nodeLengthUm) / 1000;
    const Ln = P.nodeLengthUm;
    const lseg = Lint / seg;
    this.V = new Float64Array(n);
    this.x = new Float64Array(n);
    this.C = new Float64Array(n);
    this.gL = new Float64Array(n);
    this.gNa = new Float64Array(n);
    this.EL = new Float64Array(n);
    this.ga = new Float64Array(n); // between i and i + 1
    this.m = new Float64Array(n);
    this.h = new Float64Array(n);
    this.stim = new Float64Array(n);
    this.a = new Float64Array(n);
    this.b = new Float64Array(n);
    this.c = new Float64Array(n);
    this.d = new Float64Array(n);
    this.cp = new Float64Array(n);
    this.dp = new Float64Array(n);
    this.nodeIndex = new Int32Array(nNodes);
    const len = new Float64Array(n);
    // Lamellae of a healthy sheath: sheath thickness over the period of one lamella (two membranes).
    const nl0 = ((D - dAx) / 2 / (P.lamellaPeriodNm / 1000)) | 0;
    const r0 = rates(0);
    const m0 = r0.am / (r0.am + r0.bm);
    const h0 = r0.ah / (r0.ah + r0.bh);
    let k = 0;
    let pos = 0;
    for (let nodeI = 0; nodeI < nNodes; nodeI++) {
      const area = Math.PI * dAx * Ln * 1e-8; // cm^2
      this.nodeIndex[nodeI] = k;
      len[k] = Ln;
      this.x[k] = (pos + Ln / 2) / 1000;
      pos += Ln;
      this.C[k] = P.cmNode * area * 1e3; // nF
      this.gNa[k] = P.gNa * area * 1e3; // uS
      this.gL[k] = P.gL * area * 1e3;
      this.EL[k] = P.EL;
      this.m[k] = m0;
      this.h[k] = h0;
      k++;
      if (nodeI === nNodes - 1) break;
      const f = Math.max(0, Math.min(1, opt.myelin?.[nodeI] ?? 1));
      const memb = 2 * Math.round(nl0 * f);
      const cArea = 1 / (1 / P.cmAxolemma + memb / P.cMyelinLamella); // uF/cm2
      const gArea = 1 / (1 / P.gAxolemma + memb / P.gMyelinLamella); // mS/cm2
      for (let s = 0; s < seg; s++) {
        const area = Math.PI * dAx * lseg * 1e-8;
        len[k] = lseg;
        this.x[k] = (pos + lseg / 2) / 1000;
        pos += lseg;
        this.C[k] = cArea * area * 1e3;
        this.gL[k] = gArea * area * 1e3;
        this.EL[k] = 0;
        k++;
      }
    }
    // Axial conductance between neighbouring compartment centres (uS): R = rho * length / (pi r^2).
    const xsec = Math.PI * (dAx * 1e-4 / 2) ** 2; // cm^2
    for (let i = 0; i < n - 1; i++) {
      const l = ((len[i] + len[i + 1]) / 2) * 1e-4; // cm
      const R = (P.rhoA * l) / xsec; // ohm
      this.ga[i] = 1e6 / R; // uS
    }
  }

  /** Total membrane current needed is not computed; inject `nA` into compartment i until cleared. */
  setStimulus(i: number, nA: number) {
    this.stim[i] = nA;
  }

  clearStimulus() {
    this.stim.fill(0);
  }

  step(dt: number) {
    const { n, V, C, gL, gNa, EL, ga, m, h, a, b, c, d } = this;
    const ENa = this.P.ENa;
    for (let i = 0; i < n; i++) {
      let G = gL[i];
      let I = gL[i] * EL[i] + this.stim[i];
      if (gNa[i] > 0) {
        const r = rates(V[i]);
        // Exponential Euler for the gates.
        const tm = r.am + r.bm;
        const th = r.ah + r.bh;
        m[i] = r.am / tm + (m[i] - r.am / tm) * Math.exp(-dt * tm);
        h[i] = r.ah / th + (h[i] - r.ah / th) * Math.exp(-dt * th);
        const g = gNa[i] * m[i] * m[i] * h[i];
        G += g;
        I += g * ENa;
      }
      const left = i > 0 ? ga[i - 1] : 0;
      const right = i < n - 1 ? ga[i] : 0;
      a[i] = -left;
      c[i] = -right;
      b[i] = C[i] / dt + G + left + right;
      d[i] = (C[i] / dt) * V[i] + I;
    }
    // Thomas algorithm.
    const { cp, dp } = this;
    cp[0] = c[0] / b[0];
    dp[0] = d[0] / b[0];
    for (let i = 1; i < n; i++) {
      const den = b[i] - a[i] * cp[i - 1];
      cp[i] = c[i] / den;
      dp[i] = (d[i] - a[i] * dp[i - 1]) / den;
    }
    V[n - 1] = dp[n - 1];
    for (let i = n - 2; i >= 0; i--) V[i] = dp[i] - cp[i] * V[i + 1];
    this.t += dt;
  }
}

export interface PropagationResult {
  /** Time of the upstroke (crossing 50 mV above rest) at every node, ms, NaN if never reached. */
  arrival: Float64Array;
  /** Distance of every node from the first, mm. */
  nodeX: Float64Array;
  /** Conduction velocity between the fifth node from each end, m/s (NaN if blocked). */
  velocity: number;
  /** Potential of every node over time, sampled every `sampleMs`: v[sample * nodes + node]. */
  v: Float32Array;
  samples: number;
  sampleMs: number;
  blocked: boolean;
}

/** Stimulate the first node and follow the action potential along the fibre. */
export function propagate(P: AxonParams, opt: AxonOptions, durationMs = 3, dt = 0.0025, sampleMs = 0.02): PropagationResult {
  const ax = new MyelinatedAxon(P, opt);
  const nodes = opt.nodes;
  const arrival = new Float64Array(nodes).fill(NaN);
  const samples = Math.floor(durationMs / sampleMs);
  const v = new Float32Array(samples * nodes);
  const every = Math.round(sampleMs / dt);
  const steps = Math.round(durationMs / dt);
  ax.setStimulus(ax.nodeIndex[0], 2.5 * opt.diameterUm);
  let s = 0;
  for (let k = 0; k < steps; k++) {
    if (ax.t >= 0.1) ax.clearStimulus();
    ax.step(dt);
    for (let j = 0; j < nodes; j++) if (Number.isNaN(arrival[j]) && ax.V[ax.nodeIndex[j]] > 50) arrival[j] = ax.t;
    if ((k + 1) % every === 0 && s < samples) {
      for (let j = 0; j < nodes; j++) v[s * nodes + j] = ax.V[ax.nodeIndex[j]];
      s++;
    }
  }
  const nodeX = Float64Array.from(ax.nodeIndex, (i) => ax.x[i] - ax.x[ax.nodeIndex[0]]);
  const k1 = Math.min(4, nodes - 1);
  const k2 = Math.max(k1, nodes - 5);
  const velocity = (nodeX[k2] - nodeX[k1]) / (arrival[k2] - arrival[k1]); // mm/ms = m/s
  return { arrival, nodeX, velocity, v, samples, sampleMs, blocked: Number.isNaN(arrival[nodes - 1]) };
}
