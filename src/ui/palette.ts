// Data palettes shared by the WebGL layers and the charts. Values mirror tokens.css.
// Validation (dataviz validate_palette.js, --pairs all):
//   night: exposed, infectious, recovered pass every check (worst CVD dE 8.5, deutan).
//   bright: pass with a floor-band CVD warning (7.9), legal because states also carry glyphs and labels.
//   contrast: lightness intentionally above the normal band for maximum separation on black (CVD dE 20).
// Susceptible is the recessive neutral class. Vaccinated uses the immune hue plus a ringed glyph.

import type { LayerId, Theme } from '../state/store';

export interface StatePalette {
  S: string;
  E: string;
  I: string;
  R: string;
  V: string;
  Dead: string;
  fork: string;
  ground: string;
  text: string;
  muted: string;
  accent: string;
  line: string;
}

export const PALETTES: Record<Theme, StatePalette> = {
  night: {
    S: '#6f8783', E: '#b8861f', I: '#e8336f', R: '#8378d6', V: '#8378d6', Dead: '#f2efe9', fork: '#9280dd',
    ground: '#0d1b1d', text: '#dde5df', muted: '#8ea19c', accent: '#7fe0d8', line: '#2a4246',
  },
  bright: {
    S: '#5d726e', E: '#a06d00', I: '#c4004f', R: '#5a4fb3', V: '#5a4fb3', Dead: '#1a1a1a', fork: '#7a55c8',
    ground: '#e4ebe7', text: '#0e2224', muted: '#3f5753', accent: '#0a7a72', line: '#a9bab3',
  },
  contrast: {
    S: '#b0b0b0', E: '#ffd400', I: '#ff2a6d', R: '#b7a6ff', V: '#b7a6ff', Dead: '#ffffff', fork: '#b7a6ff',
    ground: '#000000', text: '#ffffff', muted: '#e6e6e6', accent: '#00ffee', line: '#ffffff',
  },
};

/**
 * Sequential ramps for map overlays: one hue, transparent to strong (dark mode flips the anchor so
 * low values recede into the ground). Each ramp is a list of [stop, hex, alpha].
 */
export const RAMPS = {
  /** Mosquito abundance and habitat: sand. */
  sand: [
    [0, '#b8861f', 0],
    [0.25, '#b8861f', 0.28],
    [0.6, '#d9ad4e', 0.55],
    [1, '#f3d79a', 0.78],
  ],
  /** Virus and cases: rose. */
  rose: [
    [0, '#e8336f', 0],
    [0.2, '#e8336f', 0.3],
    [0.6, '#f0587f', 0.6],
    [1, '#ffb3c6', 0.85],
  ],
  /** People and vegetation context: pale salt. */
  salt: [
    [0, '#dde5df', 0],
    [0.4, '#dde5df', 0.18],
    [1, '#ffffff', 0.5],
  ],
} as const;

export type RampId = keyof typeof RAMPS;

/** Which ramp each map layer uses (shared by the legend and the terrain overlay). */
export const LAYER_RAMP: Record<LayerId, RampId | null> = {
  mosquito: 'sand',
  infectiousMosquito: 'rose',
  birdInfection: 'rose',
  humanCases: 'rose',
  horseInfection: 'rose',
  suitability: 'sand',
  population: 'salt',
  habitat: 'sand',
  ndvi: 'salt',
  none: null,
};

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255];
}

/** Bake a ramp into a 256 x 1 RGBA byte array (sRGB colour, linear alpha). */
export function rampBytes(id: RampId): Uint8Array {
  const stops = RAMPS[id];
  const out = new Uint8Array(256 * 4);
  for (let i = 0; i < 256; i++) {
    const x = i / 255;
    let j = 0;
    while (j < stops.length - 2 && x > stops[j + 1][0]) j++;
    const [x0, c0, a0] = stops[j];
    const [x1, c1, a1] = stops[j + 1];
    const t = Math.min(1, Math.max(0, (x - x0) / (x1 - x0 || 1)));
    const r0 = hexToRgb(c0);
    const r1 = hexToRgb(c1);
    for (let k = 0; k < 3; k++) out[i * 4 + k] = Math.round((r0[k] + (r1[k] - r0[k]) * t) * 255);
    out[i * 4 + 3] = Math.round((a0 + (a1 - a0) * t) * 255);
  }
  return out;
}
