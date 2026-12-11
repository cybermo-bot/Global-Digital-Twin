// Application state. One place, observable with Preact signals, readable from the render loop.

import { computed, signal } from '@preact/signals';
import type { Scenario, SimResult } from '../sim/types';

export type ScaleId = 'planet' | 'region' | 'village' | 'individual' | 'body';
export const SCALES: ScaleId[] = ['planet', 'region', 'village', 'individual', 'body'];
export type Tier = 'simulated' | 'data' | 'illustrative';
export const SCALE_TIER: Record<ScaleId, Tier> = {
  planet: 'data',
  region: 'simulated',
  village: 'simulated',
  individual: 'simulated',
  body: 'illustrative',
};

export type Lang = 'en' | 'fr' | 'ar';
export type Theme = 'night' | 'bright' | 'contrast';
export type Quality = 'ultra' | 'high' | 'medium' | 'low';
export type Mode = 'explore' | 'presenter' | 'demo' | 'attract' | 'kiosk';
export type Panel = 'none' | 'inspect' | 'whatif' | 'sentinel' | 'about' | 'modelcard' | 'credits' | 'health' | 'layers' | 'neurolab';

export type LayerId =
  | 'mosquito'
  | 'infectiousMosquito'
  | 'birdInfection'
  | 'humanCases'
  | 'horseInfection'
  | 'suitability'
  | 'population'
  | 'habitat'
  | 'ndvi'
  | 'none';

export interface Selection {
  kind: 'agent' | 'migrant' | 'cell';
  index: number;
}

/** Continuous zoom position: 0 planet, 1 region, 2 village, 3 individual, 4 body. */
export const zoom = signal(0);
/** Zoom target the camera eases towards (set by UI, demo mode and keyboard). */
export const zoomTarget = signal(0);
export const day = signal(0);
export const playing = signal(false);
/** Simulated days per real second when playing. */
export const speed = signal(7);
export const lang = signal<Lang>('en');
export const theme = signal<Theme>('night');
export const quality = signal<Quality>('high');
export const autoQuality = signal(true);
export const mode = signal<Mode>('explore');
export const panel = signal<Panel>('none');
export const layer = signal<LayerId>('mosquito');
export const soundOn = signal(false);
export const reducedMotion = signal(
  typeof matchMedia !== 'undefined' ? matchMedia('(prefers-reduced-motion: reduce)').matches : false,
);
export const selection = signal<Selection | null>(null);
/** The agent the individual and body scales follow. */
export const focusAgent = signal<number | null>(null);

export const baseline = signal<Scenario | null>(null);
export const fork = signal<Scenario | null>(null);
export const baselineResult = signal<SimResult | null>(null);
export const forkResult = signal<SimResult | null>(null);
/** Which future the map shows when a fork exists. */
export const viewing = signal<'baseline' | 'fork'>('baseline');
export const simBusy = signal(false);

export const online = signal(typeof navigator !== 'undefined' ? navigator.onLine : false);
export const llmAvailable = signal(false);
export const fps = signal(60);
export const bootProgress = signal(0);
export const bootMessage = signal('');
export const bootError = signal<string | null>(null);
export const ready = signal(false);

export const activeResult = computed(() =>
  viewing.value === 'fork' && forkResult.value ? forkResult.value : baselineResult.value,
);

export const currentScale = computed<ScaleId>(() => SCALES[Math.max(0, Math.min(4, Math.round(zoom.value)))]);

export const week = computed(() => Math.floor(day.value / 7) + 1);
