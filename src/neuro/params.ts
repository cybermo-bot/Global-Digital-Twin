// Parameters of the nervous system twin, read from data/neuro-parameters.json (same schema as
// data/parameters.json), so every number used by the neuro models carries its status and source.

import json from '../../data/neuro-parameters.json';
import type { ParametersJson } from '../sim/params';

export const neuroJson = json as unknown as ParametersJson;

export function num(key: string, j: ParametersJson = neuroJson): number {
  const e = j.parameters[key];
  if (!e) throw new Error(`Missing neuro parameter ${key}`);
  if (typeof e.value !== 'number') throw new Error(`Neuro parameter ${key} is not a number`);
  return e.value;
}

export interface JansenRitParams {
  A: number;
  B: number;
  a: number;
  b: number;
  C: number;
  e0: number;
  v0: number;
  r: number;
  pMin: number;
  pMax: number;
  noiseHoldMs: number;
}

export interface NetworkParams {
  speed: number;
  G: number;
  dtMs: number;
}

export interface BalloonParams {
  kappa: number;
  gamma: number;
  tau: number;
  alpha: number;
  rho: number;
  V0: number;
  epsilon: number;
}

export interface AxonParams {
  cmNode: number;
  gNa: number;
  gL: number;
  ENa: number;
  EL: number;
  Vrest: number;
  rhoA: number;
  nodeLengthUm: number;
  gRatio: number;
  internodeRatio: number;
  cMyelinLamella: number;
  gMyelinLamella: number;
  lamellaPeriodNm: number;
  cmAxolemma: number;
  gAxolemma: number;
}

export interface NcsParams {
  apbMotorUnits: number;
  motorDiameterUm: number;
  motorDiameterSdUm: number;
  sensoryDiameterUm: number;
  sensoryDiameterSdUm: number;
  sensoryFibres: number;
  distalMm: number;
  forearmMm: number;
  sensoryMm: number;
  residualLatencyMs: number;
  cmapTargetMv: number;
  snapTargetUv: number;
  muapSigmaMs: number;
  sfapSigmaMs: number;
  sproutTauDays: number;
  sproutMax: number;
}

export interface LinkParams {
  slowing: number;
  drive: number;
  tropism: { anteriorHorn: number; brainstem: number; deepGrey: number; cerebellum: number; cortex: number; whiteMatter: number };
  afpProbability: number;
  afpAsymmetry: number;
  afpHornLoss: number;
  afpArmShare: number;
}

export interface EegParams {
  conductivity: number;
  scalpOffsetMm: number;
  targetAlphaUv: number;
  gain: number;
}

export interface NeuroParams {
  jr: JansenRitParams;
  net: NetworkParams;
  bold: BalloonParams;
  eeg: EegParams;
  axon: AxonParams;
  ncs: NcsParams;
  link: LinkParams;
}

function group<T>(prefix: string, keys: (keyof T)[], j: ParametersJson): T {
  const o = {} as Record<string, number>;
  for (const k of keys) o[k as string] = num(`${prefix}.${String(k)}`, j);
  return o as T;
}

export function neuroParams(j: ParametersJson = neuroJson): NeuroParams {
  return {
    jr: group<JansenRitParams>('neuro.jr', ['A', 'B', 'a', 'b', 'C', 'e0', 'v0', 'r', 'pMin', 'pMax', 'noiseHoldMs'], j),
    net: group<NetworkParams>('neuro.net', ['speed', 'G', 'dtMs'], j),
    bold: group<BalloonParams>('neuro.bold', ['kappa', 'gamma', 'tau', 'alpha', 'rho', 'V0', 'epsilon'], j),
    eeg: group<EegParams>('neuro.eeg', ['conductivity', 'scalpOffsetMm', 'targetAlphaUv', 'gain'], j),
    axon: group<AxonParams>(
      'neuro.axon',
      ['cmNode', 'gNa', 'gL', 'ENa', 'EL', 'Vrest', 'rhoA', 'nodeLengthUm', 'gRatio', 'internodeRatio', 'cMyelinLamella', 'gMyelinLamella', 'lamellaPeriodNm', 'cmAxolemma', 'gAxolemma'],
      j,
    ),
    ncs: group<NcsParams>(
      'neuro.ncs',
      [
        'apbMotorUnits',
        'motorDiameterUm',
        'motorDiameterSdUm',
        'sensoryDiameterUm',
        'sensoryDiameterSdUm',
        'sensoryFibres',
        'distalMm',
        'forearmMm',
        'sensoryMm',
        'residualLatencyMs',
        'cmapTargetMv',
        'snapTargetUv',
        'muapSigmaMs',
        'sfapSigmaMs',
        'sproutTauDays',
        'sproutMax',
      ],
      j,
    ),
    link: {
      slowing: num('neuro.enc.slowing', j),
      drive: num('neuro.enc.drive', j),
      tropism: group('neuro.tropism', ['anteriorHorn', 'brainstem', 'deepGrey', 'cerebellum', 'cortex', 'whiteMatter'], j),
      afpProbability: num('neuro.afp.probability', j),
      afpAsymmetry: num('neuro.afp.asymmetry', j),
      afpHornLoss: num('neuro.afp.hornLoss', j),
      afpArmShare: num('neuro.afp.armShare', j),
    },
  };
}
