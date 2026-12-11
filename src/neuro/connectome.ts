// Structural connectome: the human brain network the virtual brain runs on.
// Data: Hagmann et al. 2008 (998 cortical regions), built by assets/tools/build_connectome.mjs.

export interface RegionInfo {
  code: string;
  side: 'left' | 'right';
  name: string;
  lobe: string;
}

export interface ConnectomeMeta {
  name: string;
  nodes: number;
  nnz: number;
  layout: { rowPtr: [number, number]; col: [number, number]; padding: number; weight: [number, number]; lengthMm: [number, number] };
  labels: string[];
  regions: RegionInfo[];
  region: number[];
  positions: number[];
  source: { citation: string; distribution: string; licence: string };
}

export interface Connectome {
  n: number;
  /** CSR row pointers: the inputs of node i are entries rowPtr[i] to rowPtr[i + 1] - 1. */
  rowPtr: Uint32Array;
  col: Uint32Array;
  /** Normalised weight, 0 to 1. */
  weight: Float32Array;
  lengthMm: Float32Array;
  /** Node positions in the body frame (metres), xyz interleaved. */
  positions: Float32Array;
  labels: string[];
  /** Region index (into `regions`) of each node. */
  region: Uint16Array;
  regions: RegionInfo[];
}

export function parseConnectome(meta: ConnectomeMeta, buf: ArrayBuffer): Connectome {
  const n = meta.nodes;
  const L = meta.layout;
  const rowPtr = new Uint32Array(buf, L.rowPtr[0], n + 1);
  const col16 = new Uint16Array(buf, L.col[0], meta.nnz);
  const weight = new Float32Array(buf, L.weight[0], meta.nnz);
  const lengthMm = new Float32Array(buf, L.lengthMm[0], meta.nnz);
  return {
    n,
    rowPtr: new Uint32Array(rowPtr),
    col: Uint32Array.from(col16),
    weight: new Float32Array(weight),
    lengthMm: new Float32Array(lengthMm),
    positions: Float32Array.from(meta.positions),
    labels: meta.labels,
    region: Uint16Array.from(meta.region),
    regions: meta.regions,
  };
}

/** Sum of input weights of every node. */
export function strength(c: Connectome): Float32Array {
  const s = new Float32Array(c.n);
  for (let i = 0; i < c.n; i++) for (let k = c.rowPtr[i]; k < c.rowPtr[i + 1]; k++) s[i] += c.weight[k];
  return s;
}

/**
 * Collapse nodes into groups (for example the 998 nodes into the 66 anatomical regions, as Hagmann et al.
 * did): weights between groups are summed, lengths are weight-averaged, positions are averaged.
 */
export function aggregate(c: Connectome, groupOf: ArrayLike<number>, nGroups: number): Connectome {
  const W = new Float64Array(nGroups * nGroups);
  const Lw = new Float64Array(nGroups * nGroups);
  for (let i = 0; i < c.n; i++) {
    const gi = groupOf[i];
    for (let k = c.rowPtr[i]; k < c.rowPtr[i + 1]; k++) {
      const gj = groupOf[c.col[k]];
      if (gi === gj) continue;
      W[gi * nGroups + gj] += c.weight[k];
      Lw[gi * nGroups + gj] += c.weight[k] * c.lengthMm[k];
    }
  }
  let wmax = 0;
  for (const w of W) wmax = Math.max(wmax, w);
  const rowPtr = new Uint32Array(nGroups + 1);
  const col: number[] = [];
  const weight: number[] = [];
  const lengthMm: number[] = [];
  for (let i = 0; i < nGroups; i++) {
    for (let j = 0; j < nGroups; j++) {
      const w = W[i * nGroups + j];
      if (w > 0) {
        col.push(j);
        weight.push(w / wmax);
        lengthMm.push(Lw[i * nGroups + j] / w);
      }
    }
    rowPtr[i + 1] = col.length;
  }
  const positions = new Float32Array(nGroups * 3);
  const count = new Float32Array(nGroups);
  for (let i = 0; i < c.n; i++) {
    const g = groupOf[i];
    count[g]++;
    for (let k = 0; k < 3; k++) positions[g * 3 + k] += c.positions[i * 3 + k];
  }
  for (let g = 0; g < nGroups; g++) for (let k = 0; k < 3; k++) positions[g * 3 + k] /= Math.max(1, count[g]);
  const labels = Array.from({ length: nGroups }, (_, g) => c.regions[g]?.code ?? `g${g}`);
  return {
    n: nGroups,
    rowPtr,
    col: Uint32Array.from(col),
    weight: Float32Array.from(weight),
    lengthMm: Float32Array.from(lengthMm),
    positions,
    labels,
    region: Uint16Array.from({ length: nGroups }, (_, g) => g),
    regions: c.regions,
  };
}

/** Dense copy of the weight matrix (row = target, column = source). Only for small networks. */
export function denseWeights(c: Connectome): Float32Array {
  const m = new Float32Array(c.n * c.n);
  for (let i = 0; i < c.n; i++) for (let k = c.rowPtr[i]; k < c.rowPtr[i + 1]; k++) m[i * c.n + c.col[k]] = c.weight[k];
  return m;
}
