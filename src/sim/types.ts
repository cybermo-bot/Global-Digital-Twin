// Shared types for the simulation core. See docs/model-spec.md for the science.

import type { TraitTable } from './traits';

/** Static description of the region grid, built from public/data/region/grid.json. */
export interface World {
  nx: number;
  ny: number;
  bbox: [number, number, number, number];
  dLon: number;
  dLat: number;
  /** Number of land cells (the model only runs on land). */
  nLand: number;
  /** Land cell index to grid index (row-major, row 0 north). */
  landToGrid: Int32Array;
  /** Grid index to land index, or -1 for sea. */
  gridToLand: Int32Array;
  lon: Float32Array;
  lat: Float32Array;
  areaKm2: Float32Array;
  elevation: Float32Array;
  /** Permanent larval habitat (inland water plus herbaceous wetland), km2. */
  habitatPerm: Float32Array;
  /** Land able to hold temporary water after rain (cropland, built-up, grassland), km2. */
  habitatTemp: Float32Array;
  humans: Float32Array;
  horses: Float32Array;
  /** Other mammal blood-meal hosts (cattle, sheep, goats), heads. */
  livestock: Float32Array;
  /** Land cover areas used for bird density, km2. */
  lcBuilt: Float32Array;
  lcCrop: Float32Array;
  lcWetland: Float32Array;
  lcWater: Float32Array;
  lcGreen: Float32Array;
  /** Monthly NDVI climatology, 12 arrays of nLand. */
  ndvi: Float32Array[];
  governorate: Int16Array;
  governorates: string[];
  /** 8 neighbours per land cell (land index or -1). */
  neighbours: Int32Array;
  /** Named intervention zones: id to land cell indices. */
  zones: Record<string, { label: string; cells: Int32Array; lon: number; lat: number }>;
}

export interface WeatherPoint {
  id: string;
  lon: number;
  lat: number;
  elevation: number;
}

/** One year of daily weather at the weather points, plus the tail of the previous year for rolling windows. */
export interface WeatherYear {
  year: number;
  nDays: number;
  points: WeatherPoint[];
  /** tmean[p][d], degrees C. */
  tmean: Float32Array[];
  /** precip[p][d], mm/day. */
  precip: Float32Array[];
  rh?: Float32Array[];
  /** Last 30 days of the previous year (same layout), used for rolling sums on 1 January. */
  prevTmean?: Float32Array[];
  prevPrecip?: Float32Array[];
  /** True for days filled from climatology (for a partial current year). */
  filled?: Uint8Array;
  source: string;
}

/** Resolved numeric parameters used by the model. Built from data/parameters.json by params.ts. */
export interface ModelParams {
  traits: {
    a: TraitTable;
    EFD: TraitTable;
    pEA: TraitTable;
    MDR: TraitTable;
    lf: TraitTable;
    /** Bird to mosquito infection probability per blood meal on an infectious bird. */
    c: TraitTable;
    /** Mosquito to vertebrate transmission probability per infectious bite. */
    b: TraitTable;
    PDR: TraitTable;
  };
  mosq: {
    eipStages: number;
    sexRatio: number;
    /** Aquatic stage structure: share of development time and of immature mortality per stage. */
    stage: {
      eggFrac: number;
      larvaFrac: number;
      pupaFrac: number;
      eggMortShare: number;
      larvaMortShare: number;
      pupaMortShare: number;
    };
    K0: number;
    birdFeedFraction: number;
    dispersal: number;
    diapause: {
      photoperiodIn: number;
      photoperiodOut: number;
      tempOut: number;
      mortality: number;
      fraction: number;
      rampDays: number;
    };
  };
  env: {
    /** Degrees C per metre of elevation gain (negative). */
    lapseRate: number;
    rainWindowDays: number;
    rainRef: number;
    rainHabitatGain: number;
    tempWindowDays: number;
    /** Permanent urban larval habitat (drains, cisterns, septic pits) per km2 of built-up land. */
    urbanPermHabitat: number;
    /** Fraction of min(water, land) area in a cell acting as shoreline breeding habitat. */
    waterMarginFactor: number;
  };
  hostWeight: { human: number; horse: number; livestock: number };
  bird: {
    latentPeriod: number;
    infectiousPeriod: number;
    wnvMortality: number;
    breedingStart: number;
    breedingEnd: number;
    fledglingsPerAdult: number;
    densityUrban: number;
    densityAgricultural: number;
    densityWetland: number;
    densityGreen: number;
    dispersal: number;
    initialSeroprevalence: number;
  };
  migration: {
    springStart: number;
    springEnd: number;
    autumnStart: number;
    autumnEnd: number;
    prevalence: number;
    agentWeight: number;
    /** Migrant agents entering per passage season (real birds = agents x agentWeight). */
    passagePerSeason: number;
    stopoverDays: number;
    moveProb: number;
  };
  horse: {
    latentPeriod: number;
    infectiousPeriod: number;
    pClinical: number;
    cfrClinical: number;
    vaccineEfficacy: number;
    initialSeroprevalence: number;
  };
  human: {
    incubationMean: number;
    incubationShape: number;
    pFever: number;
    /** Probability of neuroinvasive disease per infection for each age bin. */
    pNeuroByAge: number[];
    ageBins: string[];
    ageShares: number[];
    lengthOfStay: number;
    cfrNeuro: number;
    feverDuration: number;
    /** Days of detectable viraemia after infection (drives the asymptomatic agent state). */
    viraemiaDays: number;
    initialSeroprevalence: number;
  };
  surv: {
    reportNeuro: number;
    reportFever: number;
    delayDays: number;
    deadBirdFindProb: number;
    deadBirdThreshold: number;
  };
  system: { bedsPer1000: number; bedShare: number; vetCapacityPerWeek: number };
  intervention: {
    larvicidingEfficacy: number;
    larvicidingResidualDays: number;
    drainageReduction: number;
    messagingBiteReduction: number;
    messagingDelayDays: number;
  };
  cost: {
    larvicidingPerKm2: number;
    drainagePerKm2: number;
    horseVaccineDose: number;
    hospitalisedNeuro: number;
    feverCase: number;
    messagingCampaign: number;
    unit: string;
  };
}

export type ZoneRef = { type: 'all' } | { type: 'named'; id: string } | { type: 'cells'; cells: number[] };

export type Trigger = { type: 'week'; week: number } | { type: 'detection'; delayDays: number };

export type Intervention =
  | { kind: 'larviciding'; zone: ZoneRef; coverage: number; start: Trigger; durationWeeks: number }
  | { kind: 'drainage'; zone: ZoneRef; fraction: number }
  | { kind: 'horseVaccination'; zone: ZoneRef; coverage: number }
  | { kind: 'messaging'; zone: ZoneRef; start: Trigger; reduction?: number };

export interface Scenario {
  id: string;
  label: string;
  seed: number;
  year: number;
  climate: { dT: number; rainFactor: number };
  surveillance: { deadBird: boolean };
  interventions: Intervention[];
  /** Optional override of calibrated parameters (used by calibration and sensitivity runs). */
  overrides?: Partial<Record<string, number>>;
}

export interface RunOptions {
  /** Store per-cell daily fields (needed by the map and agents; off for calibration sweeps). */
  storeCells: boolean;
  /** Days of mosquito-only spin-up before 1 January. */
  spinupDays: number;
}

/** Region totals per day. */
export interface DailySeries {
  tempMean: Float32Array;
  rain: Float32Array;
  activity: Float32Array;
  mosqAdults: Float32Array;
  /** Host-seeking (non-diapausing) adult females. */
  mosqActive: Float32Array;
  mosqInfectious: Float32Array;
  mosqAquatic: Float32Array;
  /** Infectious females per 1000 females. */
  mosqInfRate: Float32Array;
  birdS: Float32Array;
  birdE: Float32Array;
  birdI: Float32Array;
  birdR: Float32Array;
  birdDeadWnv: Float32Array;
  migrantsPresent: Float32Array;
  migrantsInfectious: Float32Array;
  horseInfections: Float32Array;
  horseClinical: Float32Array;
  horseDeaths: Float32Array;
  humanInfections: Float32Array;
  humanFeverOnset: Float32Array;
  humanNeuroOnset: Float32Array;
  humanDeaths: Float32Array;
  humanReported: Float32Array;
  hospitalCensus: Float32Array;
  deadBirdsFound: Float32Array;
  /** Relative transmission suitability from the thermal traits, region mean (0 to 1). */
  suitability: Float32Array;
}

export interface CellFields {
  /** Adult female mosquitoes per km2 [day * nLand + cell]. */
  mosqDensity: Float32Array;
  /** Infectious female mosquitoes per km2. */
  mosqInfDensity: Float32Array;
  /** Cumulative fraction of resident birds ever infected (0 to 1). */
  birdCum: Float32Array;
  /** Currently infectious fraction of birds. */
  birdInf: Float32Array;
  /** Cumulative fraction of horses infected. */
  horseCum: Float32Array;
  /** Cumulative human infections (persons). */
  humanCum: Float32Array;
  /** Cumulative reported human cases by onset date (persons). */
  humanCases: Float32Array;
}

export interface SimEvent {
  day: number;
  kind:
    | 'firstMigrantInfectious'
    | 'firstLocalBird'
    | 'firstHorseCase'
    | 'firstHumanCase'
    | 'detection'
    | 'interventionStart'
    | 'peakReported'
    | 'peakMosquito'
    | 'hospitalOverCapacity';
  detail?: string;
  cell?: number;
}

export interface Summary {
  humanInfections: number;
  humanFever: number;
  humanNeuro: number;
  humanDeaths: number;
  humanReported: number;
  peakWeekReported: number | null;
  peakWeekMosquito: number;
  horseInfections: number;
  horseClinical: number;
  horseDeaths: number;
  birdInfections: number;
  birdDeaths: number;
  detectionDay: number | null;
  hospitalPeak: number;
  hospitalCapacity: number;
  costInterventions: number;
  costCases: number;
  costTotal: number;
  byGovernorate: Record<string, { reported: number; neuro: number; infections: number }>;
}

export interface SimResult {
  scenario: Scenario;
  year: number;
  nDays: number;
  nLand: number;
  daily: DailySeries;
  cells: CellFields | null;
  summary: Summary;
  events: SimEvent[];
  /** Weekly reported cases per governorate [gov][week]. */
  weeklyByGov: number[][];
  /** Migrant bird agents and their full daily history. */
  migrants: MigrantHistory;
  runtimeMs: number;
}

export interface MigrantHistory {
  n: number;
  weight: number;
  arrive: Int32Array;
  depart: Int32Array;
  season: Uint8Array;
  /** [day * n + agent] land cell index or -1. */
  histCell: Int32Array;
  /** [day * n + agent] state code (see MigrantState). */
  histState: Uint8Array;
}
