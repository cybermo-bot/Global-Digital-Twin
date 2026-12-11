// The person inside the body scale, and the state of their nervous system on the current day.
//
// The body scale always follows one human display agent of the population model: the agent picked in
// the village or individual view, or, by default, the first person in the season whose drawn outcome
// is neuroinvasive disease. Their outcome, latent period, illness length and seed come from
// src/sim/agents.ts, so the body never contradicts the population. Their infection day comes from the
// visible result, so zooming in at week 31 shows week 31 of their illness.

import { computed, signal } from '@preact/signals';
import { HumanOutcome, Species } from '../sim/agents';
import { runWithinHost, type WithinHostResult } from '../sim/withinhost';
import { runtime } from '../runtime';
import { activeResult, day, focusAgent } from '../state/store';
import { HEALTHY_NCS } from './ncs';
import { neuroParams } from './params';
import { NEURO_REGIONS, neuroStateAt, type NeuroState } from './link';

export const NEURO_PARAMS = neuroParams();

export type NeuroFocus = 'body' | 'brain' | 'network' | 'spine' | 'nerve';

/** What the body view frames. */
export const neuroFocus = signal<NeuroFocus>('body');
/** What-if: give this person acute flaccid paralysis whatever the draw. */
export const forceAfp = signal(false);
/** What-if: loss of myelin along the median nerve (0 healthy to 1), as in a demyelinating neuropathy. */
export const demyelination = signal(0);
/** Slow motion factor for the nerve impulses drawn in the body (real speeds are far too fast to see). */
export const IMPULSE_SLOWDOWN = 200;

export interface Subject {
  agent: number;
  outcome: number;
  ageBin: number;
  infDay: number;
  seed: number;
  wh: WithinHostResult | null;
  /** True when the default rule picked this person, false when the user picked them. */
  automatic: boolean;
}

const whCache = new Map<string, WithinHostResult>();

function withinHost(outcome: number, seed: number, latent: number, duration: number): WithinHostResult | null {
  if (!runtime.paramsJson) return null;
  const key = `${outcome}:${seed}:${latent}:${duration}`;
  let r = whCache.get(key);
  if (!r) {
    r = runWithinHost(outcome, runtime.paramsJson, { seed, days: 60, dt: 0.25, latent, duration });
    if (whCache.size > 24) whCache.clear();
    whCache.set(key, r);
  }
  return r;
}

/** Pick the agent the body follows for the visible result. */
export const subject = computed<Subject | null>(() => {
  const res = activeResult.value;
  const set = runtime.agents;
  if (!res || !set) return null;
  const inf = runtime.infDays.get(res);
  const pick = focusAgent.value;
  let agent = -1;
  let automatic = false;
  if (pick !== null && set.species[pick] === Species.Human) agent = pick;
  else {
    automatic = true;
    const [a, b] = set.offsets[Species.Human];
    let best = -1;
    let bestDay = Infinity;
    let fallback = -1;
    let fallbackDay = Infinity;
    for (let i = a; i < b; i++) {
      const d = inf ? inf[i] : -1;
      if (d < 0) continue;
      if (set.outcome[i] >= HumanOutcome.NeuroRecovered && d < bestDay) {
        best = i;
        bestDay = d;
      }
      if (d < fallbackDay) {
        fallback = i;
        fallbackDay = d;
      }
    }
    agent = best >= 0 ? best : fallback >= 0 ? fallback : a;
  }
  if (agent < 0) return null;
  const infDay = inf ? inf[agent] : -1;
  const outcome = set.outcome[agent];
  const seed = set.seed[agent];
  return {
    agent,
    outcome,
    ageBin: set.ageBin[agent],
    infDay,
    seed,
    wh: infDay >= 0 ? withinHost(outcome, seed, set.latent[agent], set.duration[agent]) : null,
    automatic,
  };
});

function healthyState(dayOfSeason: number): NeuroState {
  const zero = {} as NeuroState['regionalLoss'];
  for (const g of NEURO_REGIONS) zero[g] = 0;
  const seg = { cervical: 0, thoracic: 0, lumbar: 0, sacral: 0 };
  return {
    day: dayOfSeason,
    regime: 'asymptomatic',
    inflammation: 0,
    virusCns: 0,
    neuronLoss: 0,
    regionalLoss: zero,
    hornLoss: { left: { ...seg }, right: { ...seg } },
    afp: { afp: false, side: 'right', limb: 'arm' },
    brain: { rate: 1, drive: 1, gain: 1 },
    ncs: { ...HEALTHY_NCS },
    ncsSide: 'right',
  };
}

/** Day of the illness (days since infection), or null before infection. */
export const illnessDay = computed<number | null>(() => {
  const s = subject.value;
  if (!s || s.infDay < 0) return null;
  const d = day.value - s.infDay;
  return d >= 0 ? d : null;
});

/** State of the subject's nervous system now, with the what-ifs applied. */
export const neuroState = computed<NeuroState>(() => {
  const s = subject.value;
  const d = illnessDay.value;
  let st: NeuroState;
  if (!s || !s.wh || d === null) st = healthyState(0);
  else st = neuroStateAt(s.wh, Math.min(d, 59.75), NEURO_PARAMS.link, s.seed, { forceAfp: forceAfp.value });
  if (demyelination.value > 0) st = { ...st, ncs: { ...st.ncs, demyelination: demyelination.value } };
  if (forceAfp.value && (!s || !s.wh || d === null)) {
    // A what-if AFP on a person who is not ill yet: show the lesion as it would be two weeks into an
    // illness, so the effect is visible.
    const side = s ? ((s.seed & 1) === 0 ? 'left' : 'right') : 'right';
    const loss = NEURO_PARAMS.link.afpHornLoss;
    st.afp = { afp: true, side, limb: 'arm' };
    st.hornLoss[side].cervical = loss;
    st.hornLoss[side === 'left' ? 'right' : 'left'].cervical = loss * (1 - NEURO_PARAMS.link.afpAsymmetry);
    st.ncs = { ...st.ncs, anteriorHornLoss: loss, daysSinceLoss: 14 };
    st.ncsSide = side;
  }
  return st;
});
