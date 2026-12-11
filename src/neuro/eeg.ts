// EEG forward model: the 19 electrodes of the international 10-20 system on the head of the atlas body,
// and the lead field that projects the pyramidal-cell potentials of the brain network onto them.
//
// Electrode placement follows the 10-20 rules of Jasper 1958 on an ellipsoid fitted around the cortex:
// Fpz, Fz, Cz, Pz, Oz at 10, 30, 50, 70, 90 percent of the nasion-inion arc; T7, C3, Cz, C4, T8 on the
// coronal arc between the preauricular points; Fp1, F7, T7, P7, O1 (and their right counterparts) at
// 10, 30, 50, 70, 90 percent of the lateral half circumference; F3, P3, F4, P4 midway on the great
// circle between their lateral and midline neighbours.
// Each node is a current dipole pointing outwards from the head centre (cortical columns are roughly
// normal to the surface) in an infinite homogeneous conductor; the recording is average-referenced.

export const ELECTRODES = ['Fp1', 'Fp2', 'F7', 'F3', 'Fz', 'F4', 'F8', 'T7', 'C3', 'Cz', 'C4', 'T8', 'P7', 'P3', 'Pz', 'P4', 'P8', 'O1', 'O2'] as const;
export type Electrode = (typeof ELECTRODES)[number];

type V3 = [number, number, number];
const norm = (v: V3): V3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
/** Unit vector at elevation `el` above the equator and azimuth `az` from the front, positive towards the left (degrees). */
function dir(el: number, az: number): V3 {
  const e = (el * Math.PI) / 180,
    a = (az * Math.PI) / 180;
  // Body frame: +x left, +y up, +z front.
  return [Math.cos(e) * Math.sin(a), Math.sin(e), Math.cos(e) * Math.cos(a)];
}
function slerpMid(a: V3, b: V3): V3 {
  return norm([a[0] + b[0], a[1] + b[1], a[2] + b[2]]);
}

/** Unit directions of the 19 electrodes on the idealised head sphere. */
export function tenTwentyDirections(): Record<Electrode, V3> {
  const d: Partial<Record<Electrode, V3>> = {};
  d.Fz = dir(54, 0);
  d.Cz = dir(90, 0);
  d.Pz = dir(54, 180);
  d.T7 = dir(18, 90);
  d.T8 = dir(18, -90);
  d.C3 = dir(54, 90);
  d.C4 = dir(54, -90);
  d.Fp1 = dir(18, 18);
  d.Fp2 = dir(18, -18);
  d.F7 = dir(18, 54);
  d.F8 = dir(18, -54);
  d.P7 = dir(18, 126);
  d.P8 = dir(18, -126);
  d.O1 = dir(18, 162);
  d.O2 = dir(18, -162);
  d.F3 = slerpMid(d.F7, d.Fz);
  d.F4 = slerpMid(d.F8, d.Fz);
  d.P3 = slerpMid(d.P7, d.Pz);
  d.P4 = slerpMid(d.P8, d.Pz);
  return d as Record<Electrode, V3>;
}

export interface HeadGeometry {
  centre: V3;
  /** Semi-axes of the electrode ellipsoid (m): left-right, up (above the equator), front-back. */
  axes: V3;
}

/** Head ellipsoid from the cortex bounding box (metres), with electrodes `offset` metres outside it. */
export function headFromCortex(min: V3, max: V3, offset: number): HeadGeometry {
  const cx = (min[0] + max[0]) / 2;
  const cz = (min[2] + max[2]) / 2;
  // The 10-20 equator (nasion, preauricular points, inion) passes low on the brain, near the temporal lobes.
  const cy = min[1] + 0.3 * (max[1] - min[1]);
  return {
    centre: [cx, cy, cz],
    axes: [(max[0] - min[0]) / 2 + offset, max[1] - cy + offset, (max[2] - min[2]) / 2 + offset],
  };
}

export function electrodePositions(head: HeadGeometry): Float32Array {
  const dirs = tenTwentyDirections();
  const out = new Float32Array(ELECTRODES.length * 3);
  ELECTRODES.forEach((e, k) => {
    const u = dirs[e];
    for (let i = 0; i < 3; i++) out[k * 3 + i] = head.centre[i] + u[i] * head.axes[i];
  });
  return out;
}

/**
 * Lead field: L[e * n + i] is the average-referenced potential at electrode e from a unit dipole at node i
 * (relative units; 1 / (4 pi sigma) included).
 */
export function leadField(nodes: Float32Array, head: HeadGeometry, electrodes: Float32Array, sigma: number): Float32Array {
  const n = nodes.length / 3;
  const m = electrodes.length / 3;
  const L = new Float32Array(m * n);
  const k = 1 / (4 * Math.PI * sigma);
  for (let i = 0; i < n; i++) {
    const p: V3 = [nodes[i * 3], nodes[i * 3 + 1], nodes[i * 3 + 2]];
    const u = norm([p[0] - head.centre[0], p[1] - head.centre[1], p[2] - head.centre[2]]);
    let mean = 0;
    for (let e = 0; e < m; e++) {
      const dx = electrodes[e * 3] - p[0],
        dy = electrodes[e * 3 + 1] - p[1],
        dz = electrodes[e * 3 + 2] - p[2];
      const r = Math.hypot(dx, dy, dz);
      const v = (k * (u[0] * dx + u[1] * dy + u[2] * dz)) / (r * r * r);
      L[e * n + i] = v;
      mean += v;
    }
    mean /= m;
    for (let e = 0; e < m; e++) L[e * n + i] -= mean;
  }
  return L;
}

/** Project node sources (length n) through the lead field into electrode potentials (length m). */
export function project(L: Float32Array, src: ArrayLike<number>, out: Float32Array) {
  const m = out.length;
  const n = src.length;
  for (let e = 0; e < m; e++) {
    let acc = 0;
    const base = e * n;
    for (let i = 0; i < n; i++) acc += L[base + i] * src[i];
    out[e] = acc;
  }
}
