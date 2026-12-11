// The zoom spine: one continuous parameter z drives the camera through all five scales.
//   z = 0 planet, 1 region, 2 village, 3 individual, 4 body.
// Every view derives its camera from these functions, so handoffs between views match exactly.

/** Region centre and village centre (lon, lat). Set at boot from the data bundle. */
export const anchors = {
  regionLon: 10.0,
  regionLat: 36.95,
  villageLon: 10.118,
  villageLat: 37.064,
};

/** Altitude of the camera above its target, in metres, at the integer scales. */
const ALT_KNOTS = [2.15e7, 1.45e5, 2.4e3, 4.2, 0.55];
/** Camera tilt away from straight down, in degrees, at the integer scales. */
const PITCH_KNOTS = [0, 46, 57, 74, 80];

/** Smoother step (quintic), gives physical-feeling ease in and out within each segment. */
export function smoother(t: number): number {
  t = Math.min(1, Math.max(0, t));
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function segment(z: number): { i: number; t: number } {
  const zc = Math.min(3.9999, Math.max(0, z));
  const i = Math.floor(zc);
  return { i, t: zc - i };
}

/** Camera altitude above target (metres): log-linear between knots with eased progress. */
export function altitude(z: number): number {
  const { i, t } = segment(z);
  const a = Math.log(ALT_KNOTS[i]);
  const b = Math.log(ALT_KNOTS[i + 1]);
  // Log interpolation with a mild ease keeps apparent speed roughly constant on screen.
  const e = 0.35 * smoother(t) + 0.65 * t;
  return Math.exp(a + (b - a) * e);
}

export function pitchDeg(z: number): number {
  const { i, t } = segment(z);
  return PITCH_KNOTS[i] + (PITCH_KNOTS[i + 1] - PITCH_KNOTS[i]) * smoother(t);
}

/** Slow heading drift for a cinematic feel (degrees), plus user orbit offset added by views. */
export function headingDeg(z: number): number {
  return -12 + 18 * Math.min(1, z / 2) + 25 * smoother(Math.max(0, z - 2) / 2);
}

/**
 * How much the camera target has moved from one anchor to the next (0 to 1) inside a segment.
 * The target leads the altitude slightly so the destination stays centred while descending.
 */
export function targetBlend(z: number): number {
  const { t } = segment(z);
  return smoother(Math.min(1, t * 1.25));
}

/** View weights: which view renders at zoom z. Crossfade windows are short and placed where the matched cameras agree best. */
export const HANDOFF = {
  planetOut: [0.8, 0.93] as const,
  bodyIn: [3.62, 3.86] as const,
};

export function planetWeight(z: number): number {
  const [a, b] = HANDOFF.planetOut;
  return z <= a ? 1 : z >= b ? 0 : 1 - smoother((z - a) / (b - a));
}

export function localWeight(z: number): number {
  return Math.min(1 - planetWeight(z), 1 - bodyWeight(z));
}

export function bodyWeight(z: number): number {
  const [a, b] = HANDOFF.bodyIn;
  return z <= a ? 0 : z >= b ? 1 : smoother((z - a) / (b - a));
}

/** Metres per degree at a latitude (equirectangular local frame used by the earth-local view). */
export function metresPerDegree(latDeg: number): { lon: number; lat: number } {
  const r = (latDeg * Math.PI) / 180;
  return {
    lon: 111412.84 * Math.cos(r) - 93.5 * Math.cos(3 * r),
    lat: 111132.92 - 559.82 * Math.cos(2 * r) + 1.175 * Math.cos(4 * r),
  };
}

/** Local east/north metres from lon/lat, origin at the region centre. three.js: x east, y up, z south. */
export function lonLatToLocal(lon: number, lat: number): { x: number; z: number } {
  const m = metresPerDegree(anchors.regionLat);
  return { x: (lon - anchors.regionLon) * m.lon, z: -(lat - anchors.regionLat) * m.lat };
}

export function localToLonLat(x: number, z: number): { lon: number; lat: number } {
  const m = metresPerDegree(anchors.regionLat);
  return { lon: anchors.regionLon + x / m.lon, lat: anchors.regionLat - z / m.lat };
}

/** Vertical field of view used by every view (degrees). Same everywhere so handoffs match. */
export const FOV = 38;
