// Haemodynamics: Balloon-Windkessel model turning neural activity into a BOLD signal, with the priors
// of Friston, Harrison and Penny 2003 (dynamic causal modelling):
//   s' = epsilon z - kappa s - gamma (f - 1)
//   f' = s
//   tau v' = f - v^(1/alpha)
//   tau q' = f E(f, rho) / rho - v^(1/alpha) q / v,   E(f, rho) = 1 - (1 - rho)^(1/f)
//   BOLD = V0 (k1 (1 - q) + k2 (1 - q / v) + k3 (1 - v)),  k1 = 7 rho, k2 = 2, k3 = 2 rho - 0.2
// z is the relative change of a node's firing rate from its healthy mean.

import type { BalloonParams } from './params';

export class Balloon {
  readonly s: Float64Array;
  readonly f: Float64Array;
  readonly v: Float64Array;
  readonly q: Float64Array;
  constructor(
    readonly n: number,
    readonly P: BalloonParams,
  ) {
    this.s = new Float64Array(n);
    this.f = new Float64Array(n).fill(1);
    this.v = new Float64Array(n).fill(1);
    this.q = new Float64Array(n).fill(1);
  }

  /** Advance by dt seconds with neural input z (one value per node). Euler, dt up to about 10 ms. */
  step(z: ArrayLike<number>, dt: number) {
    const { kappa, gamma, tau, alpha, rho, epsilon } = this.P;
    const ia = 1 / alpha;
    for (let i = 0; i < this.n; i++) {
      const s = this.s[i],
        f = Math.max(1e-3, this.f[i]),
        v = Math.max(1e-3, this.v[i]),
        q = Math.max(1e-3, this.q[i]);
      const vpow = Math.pow(v, ia);
      const E = 1 - Math.pow(1 - rho, 1 / f);
      this.s[i] = s + dt * (epsilon * z[i] - kappa * s - gamma * (f - 1));
      this.f[i] = f + dt * s;
      this.v[i] = v + (dt / tau) * (f - vpow);
      this.q[i] = q + (dt / tau) * ((f * E) / rho - (vpow * q) / v);
    }
  }

  /** BOLD signal of node i (fractional change). */
  bold(i: number): number {
    const { rho, V0 } = this.P;
    const k1 = 7 * rho,
      k2 = 2,
      k3 = 2 * rho - 0.2;
    const v = this.v[i],
      q = this.q[i];
    return V0 * (k1 * (1 - q) + k2 * (1 - q / v) + k3 * (1 - v));
  }
}
