// The grounded context Ask Sentinel answers from: what the twin shows right now, reduced to a
// compact JSON the offline explainer reads directly and the Claude proxy receives as the only
// source it may answer from.

import calibration from '../../data/calibration/tunisia_wnv_cases.json';
import { runtime } from '../runtime';
import { activeResult, baselineResult, day, forkResult, viewing, week } from '../state/store';
import { illnessDay, neuroState, subject } from '../neuro/subject';
import type { SimResult } from '../sim/types';

export interface WeekRow {
  week: number;
  reported: number;
  infections: number;
  neuro: number;
  tempC: number;
  mosqInfPer1000: number;
  birdInfectious: number;
  migrantsInfectious: number;
  suitability: number;
}

export interface TwinContext {
  region: string;
  year: number;
  viewing: 'baseline' | 'fork';
  todayDay: number;
  todayWeek: number;
  scenario: SimResult['scenario'];
  summary: SimResult['summary'];
  weeks: WeekRow[];
  events: { day: number; week: number; kind: string; detail?: string }[];
  fork: { scenario: SimResult['scenario']; summary: SimResult['summary'] } | null;
  baselineSummary: SimResult['summary'] | null;
  observed: { year: number; humanCasesReported: number | null; neuroinvasive: number | null; deaths: number | null; peakMonth: string | null; scope: string } | null;
  person: {
    ageGroup: string;
    outcome: string;
    infectedOnDay: number | null;
    illnessDay: number | null;
    chosenAutomatically: boolean;
    bloodRnaLog10PerMl: number | null;
    cnsInflammation: number | null;
    cnsVirusPfuPerG: number | null;
    neuronLossPercent: number | null;
    flaccidParalysis: string | null;
    medianNerveSide: string;
  } | null;
  parameters: Record<string, [unknown, string, string, string | null]>;
}

const AGE_BINS = ['0-19', '20-39', '40-59', '60-69', '70+'];
const OUTCOMES = ['asymptomatic', 'West Nile fever', 'neuroinvasive, recovered', 'neuroinvasive, died'];

function weekRows(r: SimResult): WeekRow[] {
  const d = r.daily;
  const out: WeekRow[] = [];
  for (let w = 0; w * 7 < r.nDays; w++) {
    const a = w * 7;
    const b = Math.min(r.nDays, a + 7);
    const n = b - a;
    let rep = 0, inf = 0, neu = 0, t = 0, mi = 0, bi = 0, mg = 0, su = 0;
    for (let i = a; i < b; i++) {
      rep += d.humanReported[i];
      inf += d.humanInfections[i];
      neu += d.humanNeuroOnset[i];
      t += d.tempMean[i];
      mi += d.mosqInfRate[i];
      bi += d.birdI[i];
      mg += d.migrantsInfectious[i];
      su += d.suitability[i];
    }
    out.push({
      week: w + 1,
      reported: Math.round(rep),
      infections: Math.round(inf),
      neuro: Math.round(neu),
      tempC: +(t / n).toFixed(1),
      mosqInfPer1000: +(mi / n).toFixed(3),
      birdInfectious: Math.round(bi / n),
      migrantsInfectious: +(mg / n).toFixed(1),
      suitability: +(su / n).toFixed(3),
    });
  }
  return out;
}

const cache = new WeakMap<SimResult, WeekRow[]>();
export function weeksOf(r: SimResult): WeekRow[] {
  let w = cache.get(r);
  if (!w) {
    w = weekRows(r);
    cache.set(r, w);
  }
  return w;
}

export function observedFor(year: number) {
  const y = (calibration as { years: Record<string, unknown>[] }).years.find((x) => x.year === year);
  if (!y) return null;
  return {
    year,
    humanCasesReported: (y.humanCasesReported as number | null) ?? null,
    neuroinvasive: (y.neuroinvasive as number | null) ?? null,
    deaths: (y.deaths as number | null) ?? null,
    peakMonth: (y.peakMonth as string | null) ?? null,
    scope: String(y.scope ?? 'national'),
  };
}

export function buildContext(): TwinContext | null {
  const r = activeResult.value;
  if (!r) return null;
  const pj = runtime.paramsJson as unknown as { parameters: Record<string, { value: unknown; unit?: string; status?: string; source?: string | null }> } | null;
  const parameters: TwinContext['parameters'] = {};
  for (const [k, p] of Object.entries(pj?.parameters ?? {})) {
    if (p.value !== null && p.value !== undefined && JSON.stringify(p.value).length < 400) parameters[k] = [p.value, p.unit ?? '', p.status ?? 'ASSUMED', p.source ?? null];
  }
  const s = subject.value;
  const ns = neuroState.value;
  const id = illnessDay.value;
  return {
    region: 'Lower Medjerda valley and the Tunis lagoons, northern Tunisia',
    year: r.year,
    viewing: viewing.value,
    todayDay: Math.floor(day.value),
    todayWeek: week.value,
    scenario: r.scenario,
    summary: r.summary,
    weeks: weeksOf(r),
    events: r.events.map((e) => ({ day: e.day, week: Math.floor(e.day / 7) + 1, kind: e.kind, detail: e.detail })),
    fork: forkResult.value ? { scenario: forkResult.value.scenario, summary: forkResult.value.summary } : null,
    baselineSummary: baselineResult.value?.summary ?? null,
    observed: observedFor(r.year),
    person: s
      ? {
          ageGroup: AGE_BINS[s.ageBin] ?? '?',
          outcome: OUTCOMES[s.outcome] ?? '?',
          infectedOnDay: s.infDay >= 0 ? s.infDay : null,
          illnessDay: id,
          chosenAutomatically: s.automatic,
          bloodRnaLog10PerMl: id !== null && s.wh ? +Math.log10(1 + s.wh.virusBlood[Math.min(s.wh.virusBlood.length - 1, Math.round(id * 4))]).toFixed(2) : null,
          cnsInflammation: +ns.inflammation.toFixed(2),
          cnsVirusPfuPerG: +ns.virusCns.toPrecision(3),
          neuronLossPercent: +(ns.neuronLoss * 100).toFixed(1),
          flaccidParalysis: ns.afp?.afp ? `${ns.afp.side} ${ns.afp.limb}` : null,
          medianNerveSide: ns.ncsSide,
        }
      : null,
    parameters,
  };
}
