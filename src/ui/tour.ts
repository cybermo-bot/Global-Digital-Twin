// Guided Demo Mode (a scripted tour of about five minutes, D to start or resume, any other key or a
// touch to interrupt) and the attract loop with a kiosk reset (?mode=kiosk: after a quiet spell the
// app resets itself and loops a one minute tour until someone touches the screen).

import { signal } from '@preact/signals';
import { t } from '../i18n/i18n';
import { runScenario } from '../boot';
import {
  baseline,
  day,
  fork,
  forkResult,
  focusAgent,
  layer,
  mode,
  panel,
  playing,
  selection,
  simBusy,
  speed,
  viewing,
  zoomTarget,
  type LayerId,
  type Mode,
  type Panel,
} from '../state/store';
import { tourCaption } from './Caption';

type Step = {
  key: string;
  seconds: number;
  zoom?: number;
  day?: number;
  speed?: number;
  layer?: LayerId;
  panel?: Panel;
  fork?: 'larviciding';
};

// Days are days of 2018 from 1 January (0-based), the season the app opens on.
const DEMO: Step[] = [
  { key: 'tour.migration', seconds: 22, zoom: 0, day: 74, speed: 3.5, layer: 'mosquito', panel: 'none' },
  { key: 'tour.region', seconds: 25, zoom: 1, day: 150, speed: 3.5, layer: 'mosquito' },
  { key: 'tour.birds', seconds: 25, zoom: 1, speed: 3.5, layer: 'birdInfection' },
  { key: 'tour.humans', seconds: 25, zoom: 1, day: 245, speed: 2, layer: 'humanCases' },
  { key: 'tour.village', seconds: 25, zoom: 2, speed: 1 },
  { key: 'tour.person', seconds: 20, zoom: 3, speed: 0.5 },
  { key: 'tour.body', seconds: 35, zoom: 4, speed: 0.5, panel: 'neurolab' },
  { key: 'tour.whatif', seconds: 35, zoom: 1, speed: 3.5, layer: 'humanCases', panel: 'whatif', fork: 'larviciding' },
  { key: 'tour.sentinel', seconds: 25, panel: 'sentinel' },
  { key: 'tour.honesty', seconds: 20, panel: 'modelcard' },
  { key: 'tour.end', seconds: 20, zoom: 0, panel: 'none', speed: 7 },
];

const ATTRACT: Step[] = [
  { key: 'tour.migration', seconds: 12, zoom: 0, day: 74, speed: 7, layer: 'mosquito', panel: 'none' },
  { key: 'tour.humans', seconds: 16, zoom: 1, day: 230, speed: 3.5, layer: 'humanCases' },
  { key: 'tour.village', seconds: 12, zoom: 2, speed: 1 },
  { key: 'tour.body', seconds: 12, zoom: 4, speed: 0.5 },
  { key: 'tour.touch', seconds: 8, zoom: 0, speed: 7 },
];

const KIOSK_IDLE_MS = 90_000;

export const tourActive = signal<'demo' | 'attract' | null>(null);
let index = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let modeBefore: Mode = 'explore';
let kiosk = false;
let idleTimer: ReturnType<typeof setTimeout> | null = null;

async function runFork(kind: 'larviciding') {
  const base = baseline.value;
  if (!base || simBusy.value) return;
  const s = {
    ...base,
    id: 'fork',
    label: t('whatif.larviciding'),
    interventions:
      kind === 'larviciding'
        ? [{ kind: 'larviciding' as const, zone: { type: 'all' as const }, coverage: 0.6, start: { type: 'detection' as const, delayDays: 0 }, durationWeeks: 8 }]
        : [],
  };
  simBusy.value = true;
  try {
    fork.value = s;
    forkResult.value = await runScenario(s);
    if (tourActive.value) viewing.value = 'fork';
  } catch {
    // The tour carries on with the baseline if the fork fails.
  } finally {
    simBusy.value = false;
  }
}

function apply(step: Step) {
  if (step.zoom !== undefined) zoomTarget.value = step.zoom;
  if (step.day !== undefined) day.value = step.day;
  if (step.speed !== undefined) speed.value = step.speed;
  if (step.layer !== undefined) layer.value = step.layer;
  if (step.panel !== undefined) panel.value = step.panel;
  if (step.fork) void runFork(step.fork);
  playing.value = true;
  tourCaption.value = t(step.key);
}

function steps() {
  return tourActive.value === 'attract' ? ATTRACT : DEMO;
}

function next() {
  const list = steps();
  if (index >= list.length) {
    if (tourActive.value === 'attract') index = 0;
    else return stopTour(true);
  }
  const step = list[index++];
  apply(step);
  timer = setTimeout(next, step.seconds * 1000);
}

/** Reset everything a visitor may have changed, for an unattended screen. */
export function kioskReset() {
  panel.value = 'none';
  fork.value = null;
  forkResult.value = null;
  viewing.value = 'baseline';
  selection.value = null;
  focusAgent.value = null;
  zoomTarget.value = 0;
  day.value = 0;
  speed.value = 7;
  layer.value = 'mosquito';
}

export function startTour(kind: 'demo' | 'attract', fromStart = false) {
  if (tourActive.value) stopTour(false);
  modeBefore = mode.value === 'demo' || mode.value === 'attract' ? 'explore' : mode.value;
  tourActive.value = kind;
  if (kind === 'attract') {
    kioskReset();
    index = 0;
  } else if (fromStart || index >= DEMO.length) {
    index = 0;
  } else {
    // Resume the step that was interrupted.
    index = Math.max(0, index - 1);
  }
  mode.value = kind;
  next();
}

/** Stop the tour and leave the twin where it is, so a question from the room can be answered there. */
export function stopTour(finished: boolean) {
  if (timer) clearTimeout(timer);
  timer = null;
  const was = tourActive.value;
  tourActive.value = null;
  tourCaption.value = null;
  if (was) mode.value = kiosk ? 'kiosk' : modeBefore;
  if (finished) {
    index = 0;
    playing.value = false;
  }
  if (was === 'attract') kioskReset();
  armIdle();
}

function armIdle() {
  if (!kiosk) return;
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (!tourActive.value) startTour('attract');
  }, KIOSK_IDLE_MS);
}

/** Keyboard and touch handling for the tour. Returns a cleanup function. */
export function installTourControls(kioskMode: boolean): () => void {
  kiosk = kioskMode;
  if (kiosk) mode.value = 'kiosk';
  const onKey = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.key === 'd' || e.key === 'D') {
      e.stopImmediatePropagation();
      if (tourActive.value === 'demo') stopTour(false);
      else startTour('demo', e.shiftKey);
      return;
    }
    if (tourActive.value) {
      e.stopImmediatePropagation();
      e.preventDefault();
      stopTour(false);
      return;
    }
    armIdle();
  };
  const onPointer = () => {
    if (tourActive.value) stopTour(false);
    armIdle();
  };
  window.addEventListener('keydown', onKey, { capture: true });
  window.addEventListener('pointerdown', onPointer, { capture: true });
  armIdle();
  return () => {
    window.removeEventListener('keydown', onKey, { capture: true });
    window.removeEventListener('pointerdown', onPointer, { capture: true });
    if (idleTimer) clearTimeout(idleTimer);
    if (timer) clearTimeout(timer);
  };
}
