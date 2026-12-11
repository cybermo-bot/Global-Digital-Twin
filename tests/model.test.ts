import { describe, expect, it } from 'vitest';
import { Rng, KeyedRng, hashKey } from '../src/sim/rng';
import { TraitTable, dayLengthHours, evalTrait } from '../src/sim/traits';
import { runSeason, withOverrides } from '../src/sim/model';
import { AState, Species, infectionDays, sampleAgents, statesAt } from '../src/sim/agents';
import type { Scenario } from '../src/sim/types';
import { testParams, testWeather, testWorld } from './fixtures';

const base = (over: Partial<Scenario> = {}): Scenario => ({
  id: 'base',
  label: 'Baseline',
  seed: 42,
  year: 2018,
  climate: { dT: 0, rainFactor: 1 },
  surveillance: { deadBird: true },
  interventions: [],
  ...over,
});

describe('random numbers', () => {
  it('is reproducible from the seed', () => {
    const a = new Rng(7);
    const b = new Rng(7);
    for (let i = 0; i < 100; i++) expect(a.next()).toBe(b.next());
  });

  it('keyed draws do not depend on draw history (common random numbers)', () => {
    const r1 = new KeyedRng(99);
    const r2 = new KeyedRng(99);
    r1.at(3, 10, 1).next();
    r1.at(3, 10, 1).next();
    expect(r1.at(5, 20, 2).next()).toBe(r2.at(5, 20, 2).next());
    expect(hashKey(1, 2, 3, 4)).not.toBe(hashKey(1, 2, 4, 3));
  });

  it('binomial draws have the right mean and stay in range', () => {
    const r = new Rng(1);
    for (const [n, p] of [
      [10, 0.3],
      [200, 0.02],
      [5000, 0.4],
      [1e6, 1e-5],
    ] as const) {
      let s = 0;
      const N = 4000;
      for (let i = 0; i < N; i++) {
        const x = r.binomial(n, p);
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThanOrEqual(n);
        expect(Number.isInteger(x)).toBe(true);
        s += x;
      }
      const mean = s / N;
      const sd = Math.sqrt(n * p * (1 - p) / N);
      expect(Math.abs(mean - n * p)).toBeLessThan(5 * sd + 0.05);
    }
  });

  it('gamma draws have the right mean', () => {
    const r = new Rng(3);
    let s = 0;
    for (let i = 0; i < 20000; i++) s += r.gamma(4, 1.5);
    expect(s / 20000).toBeCloseTo(6, 1);
  });
});

describe('thermal traits and day length', () => {
  it('Briere and quadratic curves are zero outside their limits and positive inside', () => {
    const br = { form: 'briere' as const, c: 1e-4, T0: 10, Tm: 35 };
    expect(evalTrait(br, 5)).toBe(0);
    expect(evalTrait(br, 36)).toBe(0);
    expect(evalTrait(br, 25)).toBeGreaterThan(0);
    const q = { form: 'quadratic' as const, c: 0.01, T0: 10, Tm: 30, max: 1 };
    expect(evalTrait(q, 20)).toBeCloseTo(1, 5);
    const t = new TraitTable(br);
    expect(t.at(25)).toBeCloseTo(evalTrait(br, 25), 4);
  });

  it('day length at 37 N matches astronomical values', () => {
    // About 14.6 h at the June solstice and 9.7 h at the December solstice at 37 N.
    expect(dayLengthHours(37, 172)).toBeGreaterThan(14.3);
    expect(dayLengthHours(37, 172)).toBeLessThan(14.8);
    expect(dayLengthHours(37, 355)).toBeGreaterThan(9.4);
    expect(dayLengthHours(37, 355)).toBeLessThan(9.9);
  });
});

describe('population model', () => {
  const world = testWorld();
  const P = testParams();
  const W = testWeather();

  it('runs a full season with finite, non-negative outputs', () => {
    const r = runSeason(world, W, P, base());
    for (const [name, arr] of Object.entries(r.daily)) {
      for (let d = 0; d < r.nDays; d++) {
        expect(Number.isFinite(arr[d]), `${name}[${d}]`).toBe(true);
        expect(arr[d], `${name}[${d}]`).toBeGreaterThanOrEqual(0);
      }
    }
    expect(r.summary.humanInfections).toBeGreaterThan(0);
    // Host-seeking females are far more abundant in July than in January.
    expect(r.daily.mosqActive[200]).toBeGreaterThan(2 * r.daily.mosqActive[20]);
  });

  it('is deterministic for a given seed and differs across seeds', () => {
    const a = runSeason(world, W, P, base());
    const b = runSeason(world, W, P, base());
    expect(Array.from(a.daily.humanInfections)).toEqual(Array.from(b.daily.humanInfections));
    expect(a.summary).toEqual(b.summary);
    const c = runSeason(world, W, P, base({ seed: 43 }));
    expect(Array.from(c.daily.mosqInfectious)).not.toEqual(Array.from(a.daily.mosqInfectious));
  });

  it('an intervention with no effect leaves the run bit-identical (common random numbers)', () => {
    const a = runSeason(world, W, P, base());
    const b = runSeason(world, W, P, base({ interventions: [{ kind: 'drainage', zone: { type: 'named', id: 'empty' }, fraction: 0.9 }] }));
    expect(Array.from(b.daily.humanInfections)).toEqual(Array.from(a.daily.humanInfections));
  });

  it('conserves hosts: susceptible plus cumulative infections equals the starting susceptibles', () => {
    const r = runSeason(world, W, P, base());
    const cells = r.cells!;
    const last = (r.nDays - 1) * r.nLand;
    for (let c = 0; c < r.nLand; c += 7) {
      const sus0 = world.humans[c] * (1 - P.human.initialSeroprevalence);
      expect(cells.humanCum[last + c]).toBeLessThanOrEqual(sus0 + 1e-6);
      expect(cells.horseCum[last + c]).toBeLessThanOrEqual(1);
      expect(cells.birdCum[last + c]).toBeLessThanOrEqual(1);
    }
    // Every case outcome is a subset of infections.
    const s = r.summary;
    expect(s.humanNeuro + s.humanFever).toBeLessThanOrEqual(s.humanInfections);
    expect(s.humanDeaths).toBeLessThanOrEqual(s.humanNeuro);
    expect(s.horseDeaths).toBeLessThanOrEqual(s.horseClinical);
    expect(s.horseClinical).toBeLessThanOrEqual(s.horseInfections);
    // Region totals match cell totals.
    let cellSum = 0;
    for (let c = 0; c < r.nLand; c++) cellSum += cells.humanCum[last + c];
    expect(cellSum).toBeCloseTo(s.humanInfections, 3);
  });

  const meanOver = (scn: (seed: number) => Scenario, f: (r: ReturnType<typeof runSeason>) => number, seeds = 6) => {
    let s = 0;
    for (let i = 0; i < seeds; i++) s += f(runSeason(world, W, P, scn(100 + i), { storeCells: false }));
    return s / seeds;
  };

  it('larviciding and drainage reduce mosquitoes and human infections', () => {
    const peakMosq = (r: ReturnType<typeof runSeason>) => Math.max(...r.daily.mosqAdults);
    const b = meanOver((seed) => base({ seed }), peakMosq);
    const drained = meanOver(
      (seed) => base({ seed, interventions: [{ kind: 'drainage', zone: { type: 'all' }, fraction: 0.8 }] }),
      peakMosq,
    );
    expect(drained).toBeLessThan(b);
    const larvi = meanOver(
      (seed) =>
        base({
          seed,
          interventions: [{ kind: 'larviciding', zone: { type: 'all' }, coverage: 0.9, start: { type: 'week', week: 14 }, durationWeeks: 26 }],
        }),
      (r) => r.summary.humanInfections,
    );
    const bInf = meanOver((seed) => base({ seed }), (r) => r.summary.humanInfections);
    expect(larvi).toBeLessThan(bInf);
  });

  it('horse vaccination reduces horse infections, messaging reduces human infections', () => {
    const horses = (r: ReturnType<typeof runSeason>) => r.summary.horseInfections;
    const humans = (r: ReturnType<typeof runSeason>) => r.summary.humanInfections;
    const b = meanOver((seed) => base({ seed }), horses);
    const v = meanOver((seed) => base({ seed, interventions: [{ kind: 'horseVaccination', zone: { type: 'all' }, coverage: 0.9 }] }), horses);
    expect(v).toBeLessThan(b);
    const bh = meanOver((seed) => base({ seed }), humans);
    const m = meanOver(
      (seed) => base({ seed, interventions: [{ kind: 'messaging', zone: { type: 'all' }, start: { type: 'week', week: 1 }, reduction: 0.5 }] }),
      humans,
    );
    expect(m).toBeLessThan(bh);
  });

  it('parameter overrides are applied without mutating the base parameters', () => {
    const Q = withOverrides(P, { 'mosq.K0': 1 });
    expect(Q.mosq.K0).toBe(1);
    expect(P.mosq.K0).not.toBe(1);
    expect(() => withOverrides(P, { 'mosq.nope': 1 })).toThrow();
  });

  it('migrant agents carry the virus in: no migrants infected means no epidemic', () => {
    const r = runSeason(world, W, P, base({ overrides: { 'migration.prevalence': 0 } }));
    expect(r.summary.humanInfections).toBe(0);
    expect(r.summary.birdInfections).toBe(0);
  });
});

describe('display agents match the population model', () => {
  const world = testWorld();
  const P = testParams();
  const W = testWeather();
  const r = runSeason(world, W, P, base());
  const set = sampleAgents(world, P, r.scenario, { humans: 3000, horses: 600, birds: 2000, mosquitoes: 3000 }, 5);
  const inf = infectionDays(set, world, P, r);

  it('the infected share of agents in each cell equals the simulated share, every week', () => {
    for (let d = 0; d < r.nDays; d += 7) {
      for (const sp of [Species.Human, Species.Bird]) {
        const [a, b] = set.offsets[sp];
        const perCell = new Map<number, { n: number; inf: number }>();
        for (let i = a; i < b; i++) {
          if (set.baseClass[i] !== 0) continue;
          const e = perCell.get(set.cell[i]) ?? { n: 0, inf: 0 };
          e.n++;
          if (inf[i] >= 0 && inf[i] <= d) e.inf++;
          perCell.set(set.cell[i], e);
        }
        for (const [c, e] of perCell) {
          const field = sp === Species.Human ? r.cells!.humanCum : r.cells!.birdCum;
          const denom = sp === Species.Human ? world.humans[c] * (1 - P.human.initialSeroprevalence) : 1 - P.bird.initialSeroprevalence;
          const frac = Math.min(1, field[d * r.nLand + c] / denom);
          // Stratified ranks: the count can differ from n * frac by at most one agent.
          expect(Math.abs(e.inf - e.n * frac)).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('agent states are deterministic and sensible', () => {
    const out1 = statesAt(set, inf, r, 250, new Uint8Array(set.count), P.human.viraemiaDays);
    const out2 = statesAt(set, inf, r, 250, new Uint8Array(set.count), P.human.viraemiaDays);
    expect(Array.from(out1)).toEqual(Array.from(out2));
    const [a, b] = set.offsets[Species.Human];
    for (let i = a; i < b; i++) {
      if (inf[i] < 0 || inf[i] > 250) expect([AState.S, AState.R]).toContain(out1[i]);
    }
  });
});
