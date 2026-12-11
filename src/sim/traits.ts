// Thermal performance curves and day length.
//
// Trait forms follow Mordecai et al. and Shocket et al. (2020, eLife): a Briere curve
// c * T * (T - T0) * sqrt(Tm - T) for asymmetric traits and a concave-down quadratic
// -c * (T - T0) * (T - Tm) for symmetric ones, both zero outside (T0, Tm).
// Coefficients come from data/parameters.json, never from this file.

export type TraitForm = 'briere' | 'quadratic' | 'linear' | 'constant';

export interface TraitCurve {
  form: TraitForm;
  c: number;
  T0?: number;
  Tm?: number;
  /** For 'linear': value = c * T + intercept, clamped at 0 and at max. */
  intercept?: number;
  /** Optional upper clamp (for probabilities, 1). */
  max?: number;
  /** For 'constant'. */
  value?: number;
}

export function evalTrait(curve: TraitCurve, T: number): number {
  let v: number;
  switch (curve.form) {
    case 'briere': {
      const T0 = curve.T0 as number;
      const Tm = curve.Tm as number;
      if (T <= T0 || T >= Tm) return 0;
      v = curve.c * T * (T - T0) * Math.sqrt(Tm - T);
      break;
    }
    case 'quadratic': {
      const T0 = curve.T0 as number;
      const Tm = curve.Tm as number;
      if (T <= T0 || T >= Tm) return 0;
      v = -curve.c * (T - T0) * (T - Tm);
      break;
    }
    case 'linear': {
      v = curve.c * T + (curve.intercept ?? 0);
      if (curve.T0 !== undefined && T <= curve.T0) return 0;
      if (curve.Tm !== undefined && T >= curve.Tm) return 0;
      break;
    }
    case 'constant':
      v = curve.value ?? curve.c;
      break;
    default:
      throw new Error(`Unknown trait form ${(curve as TraitCurve).form}`);
  }
  if (v < 0) v = 0;
  if (curve.max !== undefined && v > curve.max) v = curve.max;
  return v;
}

/**
 * Lookup table for a trait sampled every 0.1 degree from -10 to 50 C.
 * The simulation evaluates seven traits in about 5000 cells every day; a table keeps that cheap.
 */
export class TraitTable {
  static readonly TMIN = -10;
  static readonly TMAX = 50;
  static readonly STEP = 0.1;
  readonly values: Float32Array;

  constructor(curve: TraitCurve | ((T: number) => number)) {
    const n = Math.round((TraitTable.TMAX - TraitTable.TMIN) / TraitTable.STEP) + 1;
    this.values = new Float32Array(n);
    const f = typeof curve === 'function' ? curve : (T: number) => evalTrait(curve, T);
    for (let i = 0; i < n; i++) this.values[i] = f(TraitTable.TMIN + i * TraitTable.STEP);
  }

  /** Table from any function of temperature (used for composite traits such as EFD = EFGC x a). */
  static fromFn(f: (T: number) => number): TraitTable {
    return new TraitTable(f);
  }

  at(T: number): number {
    const x = (T - TraitTable.TMIN) / TraitTable.STEP;
    if (x <= 0) return this.values[0];
    const n = this.values.length - 1;
    if (x >= n) return this.values[n];
    const i = Math.floor(x);
    const f = x - i;
    return this.values[i] * (1 - f) + this.values[i + 1] * f;
  }
}

/**
 * Day length in hours, CBM model of Forsythe, Rykiel, Stahl, Wu and Schoolfield (1995),
 * Ecological Modelling 80: 87-95, doi:10.1016/0304-3800(94)00034-F, with p = 0 (sunrise to
 * sunset at the centre of the sun's disk).
 */
export function dayLengthHours(latDeg: number, dayOfYear: number, p = 0): number {
  const theta = 0.2163108 + 2 * Math.atan(0.9671396 * Math.tan(0.0086 * (dayOfYear - 186)));
  const phi = Math.asin(0.39795 * Math.cos(theta));
  const lat = (latDeg * Math.PI) / 180;
  const num = Math.sin((p * Math.PI) / 180) + Math.sin(lat) * Math.sin(phi);
  const den = Math.cos(lat) * Math.cos(phi);
  let x = num / den;
  if (x > 1) x = 1;
  if (x < -1) x = -1;
  return 24 - (24 / Math.PI) * Math.acos(x);
}

/** Smooth step from 0 to 1 as x goes from a to b. */
export function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** Convert a constant hazard rate (per day) to a one-day probability. */
export function rateToProb(rate: number, dt = 1): number {
  return rate > 0 ? 1 - Math.exp(-rate * dt) : 0;
}
