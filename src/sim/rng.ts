// Seeded random numbers.
//
// Two ideas matter here:
// 1. Every run is reproducible from its seed.
// 2. Forks share "common random numbers": a draw for (cell, day, channel) depends only on
//    (seed, cell, day, channel), not on how many draws happened before it. Two scenarios that
//    differ only by an intervention therefore see identical randomness wherever their states
//    are identical, so the difference between the two futures is caused by the intervention,
//    not by noise.

/** 32-bit integer hash (lowbias32 by Chris Wellons, public domain). */
export function hash32(x: number): number {
  x = x >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d);
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b);
  x ^= x >>> 16;
  return x >>> 0;
}

/** Combine several integers into one 32-bit key. */
export function hashKey(a: number, b: number, c = 0, d = 0): number {
  let h = hash32(a ^ 0x9e3779b9);
  h = hash32(h ^ (b + 0x85ebca6b));
  h = hash32(h ^ (c + 0xc2b2ae35));
  h = hash32(h ^ (d + 0x27d4eb2f));
  return h;
}

/** Small fast generator (sfc32, public domain) with helpers for the distributions we need. */
export class Rng {
  private a: number;
  private spare = NaN;
  private b: number;
  private c: number;
  private d: number;

  constructor(seed: number) {
    this.a = 0;
    this.b = 0;
    this.c = 0;
    this.d = 0;
    this.reseed(seed);
  }

  reseed(seed: number): this {
    this.spare = NaN;
    this.a = hash32(seed ^ 0xdeadbeef);
    this.b = hash32(seed ^ 0x41c64e6d);
    this.c = hash32(seed ^ 0x6c078965);
    this.d = 1;
    for (let i = 0; i < 8; i++) this.nextU32();
    return this;
  }

  nextU32(): number {
    const t = (((this.a + this.b) >>> 0) + this.d) >>> 0;
    this.d = (this.d + 1) >>> 0;
    this.a = this.b ^ (this.b >>> 9);
    this.b = (this.c + (this.c << 3)) >>> 0;
    this.c = (this.c << 21) | (this.c >>> 11);
    this.c = (this.c + t) >>> 0;
    return t;
  }

  /** Uniform in [0, 1). */
  next(): number {
    return this.nextU32() / 4294967296;
  }

  /** Uniform in (0, 1), never exactly 0. */
  nextOpen(): number {
    return (this.nextU32() + 0.5) / 4294967296;
  }

  /** Standard normal (Box-Muller; the second value of each pair is kept for the next call). */
  normal(): number {
    if (this.spare === this.spare) {
      const s = this.spare;
      this.spare = NaN;
      return s;
    }
    const u = this.nextOpen();
    const v = this.nextOpen();
    const r = Math.sqrt(-2 * Math.log(u));
    this.spare = r * Math.sin(2 * Math.PI * v);
    return r * Math.cos(2 * Math.PI * v);
  }

  /** Poisson draw. Exact inversion for small means, normal approximation above 30. */
  poisson(mean: number): number {
    if (!(mean > 0)) return 0;
    if (mean < 30) {
      // Sequential search inversion: exact, one uniform per draw.
      let pk = Math.exp(-mean);
      let F = pk;
      const u = this.next();
      let k = 0;
      while (u > F && k < 400) {
        k++;
        pk *= mean / k;
        F += pk;
      }
      return k;
    }
    const x = Math.round(mean + Math.sqrt(mean) * this.normal());
    return x < 0 ? 0 : x;
  }

  /**
   * Binomial draw for n trials with probability p, always an integer in [0, n].
   * Exact inversion (BINV, Kachitvichyanukul and Schmeiser 1988) when n*p < 20: one uniform and
   * about n*p steps. Above that, the normal approximation with continuity rounding, whose error
   * is negligible at those means for this model's purposes.
   */
  binomial(n: number, p: number): number {
    n = Math.floor(n);
    if (n <= 0 || !(p > 0)) return 0;
    if (p >= 1) return n;
    if (p > 0.5) return n - this.binomial(n, 1 - p);
    const mean = n * p;
    if (mean < 20) {
      const q = 1 - p;
      const s = p / q;
      const a = (n + 1) * s;
      let r = Math.pow(q, n);
      let u = this.next();
      let x = 0;
      while (u > r) {
        u -= r;
        x++;
        if (x >= n) return n;
        r *= a / x - s;
      }
      return x;
    }
    let x = Math.round(mean + Math.sqrt(mean * (1 - p)) * this.normal());
    if (x < 0) x = 0;
    if (x > n) x = n;
    return x;
  }

  /** Multinomial split of n items over probabilities probs (summing to 1 or less; remainder goes to last). */
  multinomial(n: number, probs: readonly number[], out: number[]): number[] {
    let remaining = Math.floor(n);
    let pRemaining = 1;
    for (let i = 0; i < probs.length; i++) {
      if (i === probs.length - 1) {
        out[i] = remaining;
        break;
      }
      const pi = pRemaining > 0 ? Math.min(1, probs[i] / pRemaining) : 0;
      const k = this.binomial(remaining, pi);
      out[i] = k;
      remaining -= k;
      pRemaining -= probs[i];
    }
    return out;
  }

  /** Exponential waiting time with the given mean. */
  exponential(mean: number): number {
    return -Math.log(this.nextOpen()) * mean;
  }

  /** Gamma(shape k, scale theta) via Marsaglia and Tsang. */
  gamma(k: number, theta: number): number {
    if (k < 1) {
      const u = this.nextOpen();
      return this.gamma(1 + k, theta) * Math.pow(u, 1 / k);
    }
    const d = k - 1 / 3;
    const c = 1 / Math.sqrt(9 * d);
    for (;;) {
      let x: number;
      let v: number;
      do {
        x = this.normal();
        v = 1 + c * x;
      } while (v <= 0);
      v = v * v * v;
      const u = this.nextOpen();
      if (u < 1 - 0.0331 * x * x * x * x) return d * v * theta;
      if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v * theta;
    }
  }
}

/** Channels keep independent random streams for different processes in the same cell and day. */
export const Channel = {
  MosqInfect: 1,
  MosqProgress: 2,
  MosqSurvive: 3,
  MosqDisperse: 4,
  BirdInfect: 10,
  BirdProgress: 11,
  BirdDisperse: 12,
  HorseInfect: 20,
  HorseProgress: 21,
  HumanInfect: 30,
  HumanProgress: 31,
  HumanOutcome: 32,
  Surveillance: 40,
  Migrants: 50,
  Agent: 60,
} as const;

/** A generator seeded for one (seed, cell, day, channel). Reuses one instance to avoid allocations. */
export class KeyedRng extends Rng {
  constructor(private readonly baseSeed: number) {
    super(baseSeed);
  }
  at(cell: number, day: number, channel: number): this {
    this.reseed(hashKey(this.baseSeed, cell, day, channel));
    return this;
  }
}
