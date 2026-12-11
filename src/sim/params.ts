// Build ModelParams from data/parameters.json. Every value used by the model passes through here,
// so the provenance (status, source, location) of each number is known and can be shown in the UI.

import { TraitTable, evalTrait, type TraitCurve } from './traits';
import type { ModelParams } from './types';

export type ParamStatus = 'CITED' | 'ASSUMED' | 'DATA' | 'CALIBRATED' | 'DERIVED';

export interface ParamEntry {
  value: unknown;
  unit?: string;
  status: ParamStatus;
  source?: string | null;
  location?: string;
  note?: string;
  range?: [number, number];
}

export interface Citation {
  authors: string;
  year: number;
  title: string;
  journal?: string;
  doi?: string;
  url?: string;
  accessed?: string;
}

export interface ParametersJson {
  meta: Record<string, unknown>;
  citations: Record<string, Citation>;
  parameters: Record<string, ParamEntry>;
}

class Reader {
  missing: string[] = [];
  used = new Set<string>();
  constructor(readonly json: ParametersJson) {}

  entry(key: string): ParamEntry | null {
    const e = this.json.parameters[key];
    if (!e) {
      this.missing.push(key);
      return null;
    }
    this.used.add(key);
    return e;
  }

  /** A scalar: plain number, or an object with mean / median / value / default. */
  num(key: string, field?: string): number {
    const e = this.entry(key);
    if (!e) return NaN;
    const v = e.value as unknown;
    const pick = (o: Record<string, unknown>): number => {
      if (field && typeof o[field] === 'number') return o[field] as number;
      for (const f of ['value', 'mean', 'median', 'default', 'central', 'initial']) if (typeof o[f] === 'number') return o[f] as number;
      return NaN;
    };
    const n = typeof v === 'number' ? v : v && typeof v === 'object' ? pick(v as Record<string, unknown>) : NaN;
    if (!Number.isFinite(n)) this.missing.push(`${key} (not numeric${field ? `: ${field}` : ''})`);
    return n;
  }

  arr(key: string): number[] {
    const e = this.entry(key);
    if (!e) return [];
    const v = e.value as unknown;
    if (Array.isArray(v) && v.every((x) => typeof x === 'number')) return v as number[];
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      for (const f of ['values', 'value', 'shares', 'probabilities']) {
        const a = o[f];
        if (Array.isArray(a) && a.every((x) => typeof x === 'number')) return a as number[];
      }
    }
    this.missing.push(`${key} (not a numeric array)`);
    return [];
  }

  strs(key: string): string[] {
    const e = this.entry(key);
    if (!e) return [];
    const v = e.value as unknown;
    if (Array.isArray(v) && v.every((x) => typeof x === 'string')) return v as string[];
    if (v && typeof v === 'object') {
      const a = (v as Record<string, unknown>).labels ?? (v as Record<string, unknown>).bins;
      if (Array.isArray(a) && a.every((x) => typeof x === 'string')) return a as string[];
    }
    this.missing.push(`${key} (not a string array)`);
    return [];
  }

  /** A thermal trait curve. Supports briere, quadratic, linear (Shocket lifespan form) and product. */
  trait(key: string, opts: { max?: number } = {}): (T: number) => number {
    const e = this.entry(key);
    if (!e) return () => 0;
    const v = e.value as Record<string, unknown>;
    const form = v?.form as string;
    if (form === 'briere' || form === 'quadratic') {
      const curve: TraitCurve = { form, c: v.c as number, T0: v.T0 as number, Tm: v.Tm as number, max: opts.max };
      if (![curve.c, curve.T0, curve.Tm].every(Number.isFinite)) this.missing.push(`${key} (curve coefficients)`);
      return (T) => evalTrait(curve, T);
    }
    if (form === 'linear') {
      // Shocket et al. 2020 lifespan: lf(T) = -m T + z, zero above Tmax, constant below plateauBelowT.
      const m = v.m as number;
      const z = v.z as number;
      const Tmax = (v.Tmax as number) ?? Infinity;
      const plateau = (v.plateauBelowT as number) ?? -Infinity;
      if (![m, z].every(Number.isFinite)) this.missing.push(`${key} (linear coefficients)`);
      return (T) => {
        if (T >= Tmax) return 0;
        const t = Math.max(T, plateau);
        return Math.max(0, -m * t + z);
      };
    }
    if (form === 'product') {
      const fns = ((v.factors as string[]) ?? []).map((f) => this.trait(f));
      return (T) => fns.reduce((acc, f) => acc * f(T), 1);
    }
    this.missing.push(`${key} (unknown trait form ${form})`);
    return () => 0;
  }
}

export interface BuiltParams extends ModelParams {
  /** Keys read from parameters.json (for provenance display and the source checker). */
  usedKeys: string[];
}

export function buildParams(json: ParametersJson): BuiltParams {
  const R = new Reader(json);
  const a = R.trait('mosq.trait.a');
  const EFD = R.trait('mosq.trait.EFD');
  const pEA = R.trait('mosq.trait.pEA', { max: 1 });
  const MDR = R.trait('mosq.trait.MDR');
  const lf = R.trait('mosq.trait.lf');
  const c = R.trait('mosq.trait.c', { max: 1 });
  const bc = R.trait('mosq.trait.bc', { max: 1 });
  const PDR = R.trait('mosq.trait.PDR');
  // Shocket et al. report vector competence for WNV in Cx. pipiens as the product bc and the
  // infection probability c separately; the transmission probability is b = bc / c (capped at 1).
  const b = (T: number) => {
    const cv = c(T);
    return cv > 1e-6 ? Math.min(1, bc(T) / cv) : 0;
  };
  const fn = (f: (T: number) => number) => TraitTable.fromFn(f);

  const ageShares = R.arr('human.ageStructure');
  const neuroByAge = R.arr('human.neuroRiskByAge');
  const P: BuiltParams = {
    traits: { a: fn(a), EFD: fn(EFD), pEA: fn(pEA), MDR: fn(MDR), lf: fn(lf), c: fn(c), b: fn(b), PDR: fn(PDR) },
    mosq: {
      eipStages: R.num('mosq.eipStages'),
      sexRatio: R.num('mosq.sexRatio'),
      K0: R.num('mosq.K0'),
      birdFeedFraction: R.num('mosq.hostFeeding.birdFraction'),
      dispersal: R.num('mosq.dispersal.dailyFraction'),
      stage: {
        eggFrac: R.num('mosq.stage.eggFrac'),
        larvaFrac: R.num('mosq.stage.larvaFrac'),
        pupaFrac: R.num('mosq.stage.pupaFrac'),
        eggMortShare: R.num('mosq.stage.eggMortShare'),
        larvaMortShare: R.num('mosq.stage.larvaMortShare'),
        pupaMortShare: R.num('mosq.stage.pupaMortShare'),
      },
      diapause: {
        photoperiodIn: R.num('mosq.diapause.photoperiodIn'),
        photoperiodOut: R.num('mosq.diapause.photoperiodOut'),
        tempOut: R.num('mosq.diapause.tempOut'),
        mortality: R.num('mosq.diapause.mortality'),
        fraction: R.num('mosq.diapause.fraction'),
        rampDays: R.num('mosq.diapause.rampDays'),
      },
    },
    env: {
      // parameters.json stores degrees C per km; the model works in metres.
      lapseRate: R.num('env.lapseRate') / 1000,
      rainWindowDays: R.num('env.rainWindowDays'),
      rainRef: R.num('env.rainRef'),
      rainHabitatGain: R.num('env.rainHabitatGain'),
      tempWindowDays: R.num('env.tempWindowDays'),
      urbanPermHabitat: R.num('env.urbanPermHabitat'),
      waterMarginFactor: R.num('env.waterMarginFactor'),
    },
    hostWeight: {
      human: R.num('host.weight.human'),
      horse: R.num('host.weight.horse'),
      livestock: R.num('host.weight.livestock'),
    },
    bird: {
      latentPeriod: R.num('bird.latentPeriod'),
      infectiousPeriod: R.num('bird.infectiousPeriod'),
      wnvMortality: R.num('bird.wnvMortality'),
      breedingStart: R.num('bird.breeding.start'),
      breedingEnd: R.num('bird.breeding.end'),
      fledglingsPerAdult: R.num('bird.breeding.fledglingsPerAdult'),
      densityUrban: R.num('bird.density.urban'),
      densityAgricultural: R.num('bird.density.agricultural'),
      densityWetland: R.num('bird.density.wetland'),
      densityGreen: R.num('bird.density.green'),
      dispersal: R.num('bird.dispersal.dailyFraction'),
      initialSeroprevalence: R.num('bird.initialSeroprevalence'),
    },
    migration: {
      springStart: R.num('bird.migration.springStart'),
      springEnd: R.num('bird.migration.springEnd'),
      autumnStart: R.num('bird.migration.autumnStart'),
      autumnEnd: R.num('bird.migration.autumnEnd'),
      prevalence: R.num('bird.migration.prevalence'),
      agentWeight: R.num('bird.migration.agentWeight'),
      passagePerSeason: R.num('bird.migration.passagePerSeason'),
      stopoverDays: R.num('bird.migration.stopoverDays'),
      moveProb: R.num('bird.migration.moveProb'),
    },
    horse: {
      latentPeriod: R.num('horse.latentPeriod'),
      infectiousPeriod: R.num('horse.infectiousPeriod'),
      pClinical: R.num('horse.pClinical'),
      cfrClinical: R.num('horse.cfrClinical'),
      vaccineEfficacy: R.num('horse.vaccine.efficacy'),
      initialSeroprevalence: R.num('horse.initialSeroprevalence'),
    },
    human: {
      incubationMean: R.num('human.incubation', 'mean'),
      incubationShape: R.num('human.incubationShape'),
      pFever: R.num('human.pFever'),
      pNeuroByAge: neuroByAge,
      ageBins: R.strs('human.ageBins'),
      ageShares,
      lengthOfStay: R.num('human.neuro.lengthOfStay'),
      cfrNeuro: R.num('human.neuro.cfr'),
      feverDuration: R.num('human.fever.duration'),
      viraemiaDays: R.num('human.viraemiaDays'),
      initialSeroprevalence: R.num('human.initialSeroprevalence'),
    },
    surv: {
      reportNeuro: R.num('surv.reporting.neuro'),
      reportFever: R.num('surv.reporting.fever'),
      delayDays: R.num('surv.reporting.delayDays'),
      deadBirdFindProb: R.num('surv.deadBird.findProb'),
      deadBirdThreshold: R.num('surv.deadBird.threshold'),
    },
    system: {
      bedsPer1000: R.num('system.hospitalBedsPer1000'),
      bedShare: R.num('system.bedShareForOutbreak'),
      vetCapacityPerWeek: R.num('system.vetCapacityPerWeek'),
    },
    intervention: {
      larvicidingEfficacy: R.num('intervention.larviciding.efficacy'),
      larvicidingResidualDays: R.num('intervention.larviciding.residualDays'),
      drainageReduction: R.num('intervention.drainage.habitatReduction'),
      messagingBiteReduction: R.num('intervention.messaging.biteReduction'),
      messagingDelayDays: R.num('intervention.messaging.delayDays'),
    },
    cost: {
      larvicidingPerKm2: R.num('cost.larvicidingPerKm2PerApplication'),
      drainagePerKm2: R.num('cost.drainagePerKm2'),
      horseVaccineDose: R.num('cost.horseVaccineDose'),
      hospitalisedNeuro: R.num('cost.hospitalisedNeuroCase'),
      feverCase: R.num('cost.feverCase'),
      messagingCampaign: R.num('cost.messagingCampaign'),
      unit: String((json.parameters['cost.hospitalisedNeuroCase']?.unit as string) ?? 'cost units'),
    },
    usedKeys: [],
  };
  if (ageShares.length && neuroByAge.length && ageShares.length !== neuroByAge.length) {
    R.missing.push(`human.neuroRiskByAge has ${neuroByAge.length} bins but human.ageStructure has ${ageShares.length}`);
  }
  if (R.missing.length) {
    throw new Error(`data/parameters.json is incomplete or malformed:\n  ${[...new Set(R.missing)].join('\n  ')}`);
  }
  P.usedKeys = [...R.used];
  return P;
}
