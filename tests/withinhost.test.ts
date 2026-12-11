// Tests for the within-host model (src/sim/withinhost.ts).
// Parameters come from data/parameters.json (wh.*, owned by the research agent).

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HumanOutcome } from '../src/sim/agents';
import type { ParametersJson } from '../src/sim/params';
import {
  REGIMES,
  resolveWithinHostParams,
  runWithinHost,
  sampleSeries,
  withinHostR0,
  type WithinHostParams,
  type WithinHostResult,
} from '../src/sim/withinhost';

const json = JSON.parse(readFileSync(resolve(import.meta.dirname, '../data/parameters.json'), 'utf8')) as ParametersJson;

// TEST-ONLY fixture: used ONLY if a cited wh.* key disappears from data/parameters.json while the
// research agent edits it, so the structural tests can still run. Values are the Banerjee et al.
// 2016 Figure 5 set and Busch et al. 2008 medians as recorded on 2026-11-21. Never used by the app.
const TEST_ONLY_FIXTURE: Record<string, number> = {
  T0: 230000, beta: 0.0004, p: 57.88, delta: 23.0341, gamma: 44.43, k: 3, rho: 28.2, eta: 54.7, V0: 4.3487,
  igmOnsetDays: 3.9, iggOnsetDays: 7.7, rnaDetectDays: 13.2, igmDurationDays: 156, incubationMean: 4,
};

function params(): WithinHostParams {
  const P = resolveWithinHostParams(json);
  if (P.missing.length) {
    console.warn(`withinhost.test: using TEST-ONLY fixture for missing keys ${P.missing.join(', ')}`);
    for (const [k, v] of Object.entries(TEST_ONLY_FIXTURE)) if (!Number.isFinite((P as unknown as Record<string, number>)[k])) (P as unknown as Record<string, number>)[k] = v;
    P.missing = [];
  }
  return P;
}

const P = params();
const OUTCOMES = [HumanOutcome.Asymptomatic, HumanOutcome.Fever, HumanOutcome.NeuroRecovered, HumanOutcome.NeuroDied] as const;
const SEEDS = Array.from({ length: 12 }, (_, i) => 1000 + i * 7919);
const LATENT = 4;
const DURATION: Record<number, number> = { 0: 0, 1: 7, 2: 15, 3: 15 };
const run = (o: number, seed: number, extra: Partial<{ days: number; dt: number; latent: number; duration: number; exact: boolean }> = {}) =>
  runWithinHost(o, P, { days: 45, dt: 0.05, seed, latent: LATENT, duration: DURATION[o], ...extra });

const cache = new Map<string, WithinHostResult>();
function cached(o: number, seed: number): WithinHostResult {
  const k = `${o}:${seed}`;
  if (!cache.has(k)) cache.set(k, run(o, seed));
  return cache.get(k)!;
}
const max = (a: Float32Array) => a.reduce((m, x) => Math.max(m, x), -Infinity);
const ev = (r: WithinHostResult, kind: string) => r.events.find((e) => e.kind === kind)?.day;
const median = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length % 2 ? s[s.length >> 1] : 0.5 * (s[s.length / 2 - 1] + s[s.length / 2]);
};
const SERIES = ['virusBlood', 'virusCns', 'targetCells', 'interferon', 'igm', 'igg', 'cnsInflammation', 'infectiousBlood', 'infectedCells', 'neuronLoss', 'cnsTcells'] as const;

describe('within-host parameters', () => {
  it('reads every cited wh.* key from data/parameters.json', () => {
    const fresh = resolveWithinHostParams(json);
    expect(fresh.missing).toEqual([]);
    for (const k of ['T0', 'beta', 'p', 'delta', 'gamma', 'k', 'rho', 'eta', 'V0', 'igmOnsetDays', 'rnaDetectDays'] as const) {
      expect(Number.isFinite(fresh[k]), k).toBe(true);
      expect(fresh.info[k].status).toBe('CITED');
      expect(fresh.info[k].source, k).toBeTruthy();
    }
  });

  it('labels every parameter as CITED with a source or as ASSUMED', () => {
    for (const info of Object.values(P.info)) {
      expect(['CITED', 'ASSUMED', 'DERIVED']).toContain(info.status);
      if (info.status === 'CITED') expect(info.source, info.key).toBeTruthy();
      expect(info.note.length, info.key).toBeGreaterThan(10);
    }
  });

  it('reproduces a within-host R0 above 1 inside the range printed by Banerjee et al. 2016 (Table 2)', () => {
    const r0 = withinHostR0(P);
    expect(r0).toBeGreaterThan(1.4);
    expect(r0).toBeLessThan(7.1);
  });
});

describe('within-host integration', () => {
  it('keeps every series finite and non-negative', () => {
    for (const o of OUTCOMES)
      for (const s of SEEDS.slice(0, 6)) {
        const r = cached(o, s);
        for (const key of SERIES) {
          const a = r[key];
          for (let i = 0; i < a.length; i++) {
            expect(Number.isFinite(a[i]), `${key}[${i}] outcome ${o}`).toBe(true);
            expect(a[i], `${key}[${i}] outcome ${o}`).toBeGreaterThanOrEqual(0);
          }
        }
      }
  });

  it('conserves target cells (T + Tr + I1 + I2 + dead = T0) and the neuron pool', () => {
    for (const o of OUTCOMES)
      for (const s of SEEDS.slice(0, 4)) {
        const r = cached(o, s);
        expect(r.conservationError.periphery).toBeLessThan(1e-5);
        expect(r.conservationError.cns).toBeLessThan(1e-5);
        for (let i = 0; i < r.t.length; i++) expect(r.targetCells[i]).toBeLessThanOrEqual(1 + 1e-6);
      }
  });

  it('is deterministic for a seed and varies between seeds', () => {
    for (const o of OUTCOMES) {
      const a = run(o, 42);
      const b = run(o, 42);
      for (const key of SERIES) expect(Array.from(a[key])).toEqual(Array.from(b[key]));
      expect(a.events).toEqual(b.events);
      const c = run(o, 43);
      expect(Array.from(c.virusBlood)).not.toEqual(Array.from(a.virusBlood));
    }
  });

  it('is accurate: halving the output step changes peaks by under 1 percent', () => {
    for (const o of OUTCOMES) {
      const a = run(o, 7, { dt: 0.1 });
      const b = run(o, 7, { dt: 0.05 });
      expect(Math.abs(max(a.virusBlood) / max(b.virusBlood) - 1)).toBeLessThan(0.01);
      if (o >= HumanOutcome.NeuroRecovered) expect(Math.abs(max(a.virusCns) / max(b.virusCns) - 1)).toBeLessThan(0.01);
    }
  });

  it('quasi-steady blood virus (used once neutralisation dominates) matches exact stiff integration', () => {
    for (const o of OUTCOMES)
      for (const s of SEEDS.slice(0, 2)) {
        const a = run(o, s);
        const b = run(o, s, { exact: true });
        for (const key of ['virusBlood', 'virusCns', 'igm', 'igg', 'neuronLoss', 'cnsInflammation'] as const) {
          const mb = max(b[key]);
          if (mb > 0) expect(Math.abs(max(a[key]) / mb - 1), key).toBeLessThan(0.005);
        }
        for (const e of b.events) expect(Math.abs((ev(a, e.kind) ?? 1e9) - e.day), e.kind).toBeLessThan(0.02);
      }
  });

  it('samples the output with the requested step and horizon', () => {
    const r = run(HumanOutcome.Fever, 1, { days: 30, dt: 0.25 });
    expect(r.t.length).toBe(121);
    expect(r.t[120]).toBeCloseTo(30, 5);
    expect(sampleSeries(r, r.igm, 30)).toBeCloseTo(r.igm[120], 5);
  });
});

describe('outcome regimes (the model illustrates, never decides, the drawn outcome)', () => {
  it('uses the regime of the outcome it is given', () => {
    expect(cached(0, SEEDS[0]).regime.name).toBe('asymptomatic');
    expect(cached(1, SEEDS[0]).regime.name).toBe('fever');
    expect(cached(2, SEEDS[0]).regime.name).toBe('neuroRecovered');
    expect(cached(3, SEEDS[0]).regime.name).toBe('neuroDied');
    expect(REGIMES[0].bbbMul).toBe(0);
    expect(REGIMES[1].bbbMul).toBe(0);
  });

  it('asymptomatic: viraemia rises then clears, CNS virus never reaches the threshold', () => {
    for (const s of SEEDS) {
      const r = cached(HumanOutcome.Asymptomatic, s);
      expect(max(r.virusBlood)).toBeGreaterThan(r.thresholds.rnaLod * 5);
      expect(ev(r, 'viraemiaCleared')).toBeDefined();
      expect(r.virusBlood[r.t.length - 1]).toBeLessThan(r.thresholds.rnaLod);
      expect(max(r.virusCns)).toBeLessThan(r.thresholds.cns);
      expect(ev(r, 'bbbCrossing')).toBeUndefined();
      expect(ev(r, 'symptomOnset')).toBeUndefined();
    }
  });

  it('fever: higher viraemia and interferon than asymptomatic, no CNS entry, symptom onset at the agent latent period', () => {
    const fPeak = median(SEEDS.map((s) => max(cached(1, s).virusBlood)));
    const aPeak = median(SEEDS.map((s) => max(cached(0, s).virusBlood)));
    expect(fPeak).toBeGreaterThan(1.5 * aPeak);
    const fIfn = median(SEEDS.map((s) => max(cached(1, s).interferon)));
    const aIfn = median(SEEDS.map((s) => max(cached(0, s).interferon)));
    expect(fIfn).toBeGreaterThan(aIfn);
    for (const s of SEEDS) {
      const r = cached(HumanOutcome.Fever, s);
      expect(max(r.virusCns)).toBeLessThan(r.thresholds.cns);
      expect(ev(r, 'symptomOnset')).toBe(LATENT);
      expect(ev(r, 'recovery')).toBe(LATENT + DURATION[1]);
    }
  });

  it('neuroinvasive recovered: virus crosses the blood-brain barrier, CNS infection is controlled', () => {
    for (const s of SEEDS) {
      const r = cached(HumanOutcome.NeuroRecovered, s);
      expect(max(r.virusCns)).toBeGreaterThan(r.thresholds.cns);
      const bbb = ev(r, 'bbbCrossing')!;
      expect(bbb).toBeGreaterThan(0);
      expect(ev(r, 'cnsCleared')).toBeGreaterThan(bbb);
      expect(ev(r, 'cnsCleared')).toBeLessThan(LATENT + DURATION[2]);
      expect(max(r.cnsInflammation)).toBeGreaterThan(0.2);
      expect(max(r.neuronLoss)).toBeLessThan(0.15);
      expect(ev(r, 'discharge')).toBe(LATENT + DURATION[2]);
    }
  });

  it('neuroinvasive fatal: CNS replication is not controlled by the day of death', () => {
    for (const s of SEEDS) {
      const r = cached(HumanOutcome.NeuroDied, s);
      const death = ev(r, 'death')!;
      expect(death).toBe(LATENT + DURATION[3]);
      expect(sampleSeries(r, r.virusCns, death)).toBeGreaterThan(r.thresholds.cns);
      expect(ev(r, 'cnsCleared')).toBeUndefined();
      expect(sampleSeries(r, r.neuronLoss, death)).toBeGreaterThan(0.3);
      // Physiology stops at death: the state is held.
      const i = Math.ceil(death / 0.05) + 2;
      expect(r.virusCns[r.t.length - 1]).toBe(r.virusCns[i]);
    }
    const lossDied = median(SEEDS.map((s) => max(cached(3, s).neuronLoss)));
    const lossRec = median(SEEDS.map((s) => max(cached(2, s).neuronLoss)));
    expect(lossDied).toBeGreaterThan(5 * lossRec);
  });
});

describe('human timing (Busch et al. 2008, wh.human.*)', () => {
  it('IgM appears about 3.9 days and IgG about 7.7 days after RNA is first detected', () => {
    for (const o of OUTCOMES)
      for (const s of SEEDS) {
        const r = cached(o, s);
        expect(Number.isFinite(r.detectDay)).toBe(true);
        expect(r.detectDay).toBeGreaterThan(0.5);
        expect(r.detectDay).toBeLessThan(6);
        expect(ev(r, 'igmSeroconversion')! - r.detectDay).toBeCloseTo(P.igmOnsetDays, 0);
        expect(Math.abs(ev(r, 'igmSeroconversion')! - r.detectDay - P.igmOnsetDays)).toBeLessThan(0.3);
        expect(Math.abs(ev(r, 'iggSeroconversion')! - r.detectDay - P.iggOnsetDays)).toBeLessThan(0.3);
      }
  });

  it('IgM onset in days after infection falls in a plausible human window', () => {
    for (const s of SEEDS) {
      const d = ev(cached(0, s), 'igmSeroconversion')!;
      expect(d).toBeGreaterThan(4);
      expect(d).toBeLessThan(10);
    }
  });

  it('asymptomatic RNA stays detectable for about the median 13.2 days reported in blood donors', () => {
    const durations = SEEDS.map((s) => {
      const r = cached(0, s);
      return ev(r, 'viraemiaCleared')! - r.detectDay;
    });
    const m = median(durations);
    expect(m).toBeGreaterThan(P.rnaDetectDays - 2);
    expect(m).toBeLessThan(P.rnaDetectDays + 3);
  });

  it('viraemia peaks before or near IgM seroconversion and IgM precedes RNA clearance', () => {
    for (const o of OUTCOMES)
      for (const s of SEEDS.slice(0, 6)) {
        const r = cached(o, s);
        expect(ev(r, 'viraemiaPeak')!).toBeLessThan(ev(r, 'igmSeroconversion')! + 1.5);
        expect(ev(r, 'igmSeroconversion')!).toBeLessThan(ev(r, 'viraemiaCleared')!);
        expect(ev(r, 'iggSeroconversion')!).toBeLessThan(ev(r, 'viraemiaCleared')!);
      }
  });

  it('events are sorted and start with infection at day 0', () => {
    for (const o of OUTCOMES) {
      const r = cached(o, SEEDS[1]);
      expect(r.events[0]).toEqual({ day: 0, kind: 'infection' });
      for (let i = 1; i < r.events.length; i++) expect(r.events[i].day).toBeGreaterThanOrEqual(r.events[i - 1].day);
    }
  });
});
