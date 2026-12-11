// Resting-state functional connectivity: simulated BOLD of the 66-region network, correlated region
// by region and compared with the structural connectome (the usual check of a virtual brain).

import { Balloon } from './balloon';
import { BrainNetwork } from './brain';
import { denseWeights, type Connectome } from './connectome';
import type { NeuroParams } from './params';
import { correlationMatrix, matrixCorrelation } from './spectral';

export interface FcResult {
  n: number;
  labels: string[];
  fc: Float32Array;
  sc: Float32Array;
  /** Pearson correlation between the upper triangles of FC and SC. */
  r: number;
  seconds: number;
}

export function functionalConnectivity(
  regions: Connectome,
  labels: string[],
  P: NeuroParams,
  m: { rate: number; drive: number; gain: number },
  seconds: number,
  seed: number,
): FcResult {
  const n = regions.n;
  const b = new BrainNetwork(regions, P.jr, P.net, seed);
  b.modulation.rate.fill(m.rate);
  b.modulation.drive.fill(m.drive);
  b.modulation.gain.fill(m.gain);
  const bal = new Balloon(n, P.bold);
  // Sampling of the Human Connectome Project resting scans (TR 0.72 s); the first 20 s are discarded.
  const tr = 0.72;
  const skip = 28;
  const dtS = b.dt;
  const z = new Float64Array(n);
  const steps = Math.round(seconds / dtS);
  const trSteps = Math.round(tr / dtS);
  const nTr = Math.floor(steps / trSteps);
  const len = Math.max(0, nTr - skip);
  const bold = new Float32Array(n * len);
  let col = 0;
  for (let s = 1; s <= steps; s++) {
    b.tick();
    // Neural input to the haemodynamics: firing rate as a fraction of its maximum.
    for (let i = 0; i < n; i++) z[i] = b.rate(i) / (2 * P.jr.e0);
    bal.step(z, dtS);
    if (s % trSteps === 0) {
      const tri = s / trSteps;
      if (tri > skip && col < len) {
        for (let i = 0; i < n; i++) bold[i * len + col] = bal.bold(i);
        col++;
      }
    }
  }
  const fc = correlationMatrix(bold, n, len);
  const sc = denseWeights(regions);
  const r = matrixCorrelation(fc, sc, n, (i, j) => j > i);
  return { n, labels, fc, sc, r, seconds };
}
