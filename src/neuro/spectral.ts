// Signal analysis used by the neuro twin: FFT, Welch power spectrum, band power, peak frequency,
// correlation and functional connectivity.

/** In-place radix-2 FFT. Length must be a power of two. */
export function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang),
      wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1,
        ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k,
          b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

export interface Spectrum {
  f: Float64Array;
  p: Float64Array;
}

/** Welch power spectral density with Hann windows and 50 percent overlap. */
export function welch(x: ArrayLike<number>, fs: number, nfft = 512): Spectrum {
  const n = x.length;
  const seg = Math.min(nfft, 1 << Math.floor(Math.log2(Math.max(2, n))));
  const half = seg / 2;
  const f = new Float64Array(half + 1);
  const p = new Float64Array(half + 1);
  for (let k = 0; k <= half; k++) f[k] = (k * fs) / seg;
  const win = new Float64Array(seg);
  let wss = 0;
  for (let i = 0; i < seg; i++) {
    win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (seg - 1));
    wss += win[i] * win[i];
  }
  const re = new Float64Array(seg);
  const im = new Float64Array(seg);
  let count = 0;
  for (let start = 0; start + seg <= n; start += half) {
    let mean = 0;
    for (let i = 0; i < seg; i++) mean += x[start + i];
    mean /= seg;
    for (let i = 0; i < seg; i++) {
      re[i] = (x[start + i] - mean) * win[i];
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 0; k <= half; k++) p[k] += (re[k] * re[k] + im[k] * im[k]) / (fs * wss);
    count++;
  }
  for (let k = 0; k <= half; k++) p[k] = (p[k] / Math.max(1, count)) * (k === 0 || k === half ? 1 : 2);
  return { f, p };
}

export function bandPower(s: Spectrum, lo: number, hi: number): number {
  let acc = 0;
  const df = s.f[1] - s.f[0];
  for (let k = 0; k < s.f.length; k++) if (s.f[k] >= lo && s.f[k] < hi) acc += s.p[k] * df;
  return acc;
}

/** Frequency of the largest spectral peak between lo and hi (Hz). */
export function peakFrequency(s: Spectrum, lo = 1, hi = 30): number {
  let best = -1,
    fBest = NaN;
  for (let k = 0; k < s.f.length; k++) if (s.f[k] >= lo && s.f[k] <= hi && s.p[k] > best) (best = s.p[k]), (fBest = s.f[k]);
  return fBest;
}

/** Clinical EEG bands (Hz). */
export const BANDS = { delta: [1, 4], theta: [4, 8], alpha: [8, 13], beta: [13, 30] } as const;

export function bandProfile(s: Spectrum): Record<keyof typeof BANDS, number> {
  const out = {} as Record<keyof typeof BANDS, number>;
  let tot = 0;
  for (const [k, [lo, hi]] of Object.entries(BANDS)) tot += out[k as keyof typeof BANDS] = bandPower(s, lo, hi);
  for (const k of Object.keys(out) as (keyof typeof BANDS)[]) out[k] /= tot || 1;
  return out;
}

export function pearson(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const n = Math.min(a.length, b.length);
  let ma = 0,
    mb = 0;
  for (let i = 0; i < n; i++) (ma += a[i]), (mb += b[i]);
  ma /= n;
  mb /= n;
  let sab = 0,
    saa = 0,
    sbb = 0;
  for (let i = 0; i < n; i++) {
    const da = a[i] - ma,
      db = b[i] - mb;
    sab += da * db;
    saa += da * da;
    sbb += db * db;
  }
  return sab / Math.sqrt(saa * sbb || 1);
}

/** Correlation matrix of m signals of length t stored row by row (signal i at x[i * t ...]). */
export function correlationMatrix(x: Float32Array | Float64Array, m: number, t: number): Float32Array {
  const z = new Float64Array(m * t);
  for (let i = 0; i < m; i++) {
    let mean = 0;
    for (let k = 0; k < t; k++) mean += x[i * t + k];
    mean /= t;
    let ss = 0;
    for (let k = 0; k < t; k++) {
      const d = x[i * t + k] - mean;
      z[i * t + k] = d;
      ss += d * d;
    }
    const sd = Math.sqrt(ss) || 1;
    for (let k = 0; k < t; k++) z[i * t + k] /= sd;
  }
  const r = new Float32Array(m * m);
  for (let i = 0; i < m; i++) {
    r[i * m + i] = 1;
    for (let j = i + 1; j < m; j++) {
      let s = 0;
      for (let k = 0; k < t; k++) s += z[i * t + k] * z[j * t + k];
      r[i * m + j] = r[j * m + i] = s;
    }
  }
  return r;
}

/** Correlation between the off-diagonal upper triangles of two m x m matrices. */
export function matrixCorrelation(a: ArrayLike<number>, b: ArrayLike<number>, m: number, mask?: (i: number, j: number) => boolean): number {
  const xa: number[] = [];
  const xb: number[] = [];
  for (let i = 0; i < m; i++)
    for (let j = i + 1; j < m; j++) {
      if (mask && !mask(i, j)) continue;
      xa.push(a[i * m + j]);
      xb.push(b[i * m + j]);
    }
  return pearson(xa, xb);
}
