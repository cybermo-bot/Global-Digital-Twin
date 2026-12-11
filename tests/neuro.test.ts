// Tests for the nervous system twin (src/neuro). Each test checks one behaviour against the value the
// literature or the calibration says it should have; data/neuro-parameters.json says where each target comes from.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { propagate } from '../src/neuro/axon';
import { BrainNetwork } from '../src/neuro/brain';
import { aggregate, parseConnectome, strength, type ConnectomeMeta } from '../src/neuro/connectome';
import { ELECTRODES, electrodePositions, headFromCortex, leadField, project, tenTwentyDirections } from '../src/neuro/eeg';
import { applyBrainModulation, drawAfp, neuroStateAt } from '../src/neuro/link';
import { HEALTHY_NCS, NCS_REFERENCE, nerveConduction } from '../src/neuro/ncs';
import { neuroParams } from '../src/neuro/params';
import { bandProfile, peakFrequency, welch } from '../src/neuro/spectral';
import { HumanOutcome } from '../src/sim/agents';
import type { ParametersJson } from '../src/sim/params';
import { runWithinHost } from '../src/sim/withinhost';

const root = resolve(import.meta.dirname, '..');
const P = neuroParams();
const meta = JSON.parse(readFileSync(resolve(root, 'public/data/neuro/connectome.json'), 'utf8')) as ConnectomeMeta & {
  region: number[];
  registration: { cortexBox: { min: [number, number, number]; max: [number, number, number] } };
};
const bin = readFileSync(resolve(root, 'public/data/neuro/connectome.bin'));
const connectome = parseConnectome(meta, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength));
const regions = aggregate(connectome, meta.region, meta.regions.length);
const whJson = JSON.parse(readFileSync(resolve(root, 'data/parameters.json'), 'utf8')) as ParametersJson;

/** Mean source of all nodes of a network, sampled at 250 Hz after a warm-up. */
function meanSignal(net: BrainNetwork, seconds: number): Float64Array {
  const fs = 250;
  const every = Math.round(1000 / fs / P.net.dtMs);
  net.run(1.5, 1000, () => {});
  const x = new Float64Array(Math.round(seconds * fs));
  let k = 0;
  net.run(seconds, every, () => {
    if (k >= x.length) return;
    let s = 0;
    for (let i = 0; i < net.n; i++) s += net.source(i);
    x[k++] = s / net.n;
  });
  return x;
}

describe('connectome', () => {
  it('has 998 nodes in 66 regions and symmetric weights', () => {
    expect(connectome.n).toBe(998);
    expect(meta.regions.length).toBe(66);
    // Nine medial temporal nodes (entorhinal, parahippocampal, temporal pole, one fusiform) have no
    // tracked fibres in the Hagmann 2008 data; they stay in the model as uncoupled columns.
    const s = strength(connectome);
    let isolated = 0;
    for (let i = 0; i < connectome.n; i++) if (s[i] === 0) isolated++;
    expect(isolated).toBe(9);
    // Symmetry: the weight of i->j equals j->i for a sample of edges.
    const w = (i: number, j: number) => {
      for (let k = connectome.rowPtr[i]; k < connectome.rowPtr[i + 1]; k++) if (connectome.col[k] === j) return connectome.weight[k];
      return 0;
    };
    for (let i = 0; i < connectome.n; i += 97) {
      for (let k = connectome.rowPtr[i]; k < connectome.rowPtr[i + 1]; k += 5) {
        const j = connectome.col[k];
        expect(w(j, i)).toBeCloseTo(connectome.weight[k], 6);
      }
    }
  });
});

describe('virtual brain', () => {
  it('rests in the alpha band near 10 Hz', () => {
    const x = meanSignal(new BrainNetwork(regions, P.jr, P.net, 3), 6);
    const s = welch(x, 250, 1024);
    const f = peakFrequency(s, 1, 30);
    expect(f).toBeGreaterThan(8.5);
    expect(f).toBeLessThan(11);
    expect(bandProfile(s).alpha).toBeGreaterThan(0.8);
  });

  it('slows into theta when the synaptic kinetics slow, without jumping to a large seizure-like rhythm', () => {
    const net = new BrainNetwork(regions, P.jr, P.net, 3);
    net.modulation.rate.fill(0.65);
    const x = meanSignal(net, 6);
    const s = welch(x, 250, 1024);
    const f = peakFrequency(s, 1, 30);
    expect(f).toBeGreaterThan(4);
    expect(f).toBeLessThan(8);
    let sd = 0,
      mu = 0;
    for (const v of x) mu += v;
    mu /= x.length;
    for (const v of x) sd += (v - mu) ** 2;
    sd = Math.sqrt(sd / x.length);
    expect(sd).toBeLessThan(2);
  });
});

describe('EEG forward model', () => {
  it('places the 19 electrodes of the 10-20 system symmetrically', () => {
    const d = tenTwentyDirections();
    expect(Object.keys(d).length).toBe(19);
    // Left electrodes mirror right ones across the midline (x is left).
    const pairs: [string, string][] = [['Fp1', 'Fp2'], ['F3', 'F4'], ['C3', 'C4'], ['P7', 'P8'], ['O1', 'O2']];
    for (const [l, r] of pairs) {
      const a = d[l as keyof typeof d],
        b = d[r as keyof typeof d];
      expect(a[0]).toBeGreaterThan(0);
      expect(a[0]).toBeCloseTo(-b[0], 6);
      expect(a[1]).toBeCloseTo(b[1], 6);
      expect(a[2]).toBeCloseTo(b[2], 6);
    }
    expect(d.Cz[1]).toBeCloseTo(1, 6);
    expect(d.Fz[2]).toBeGreaterThan(0);
    expect(d.O1[2]).toBeLessThan(0);
  });

  it('gives an average-referenced lead field and about 40 microvolts of alpha at O1 in a healthy brain', () => {
    const box = meta.registration.cortexBox;
    const head = headFromCortex(box.min, box.max, P.eeg.scalpOffsetMm / 1000);
    const el = electrodePositions(head);
    const L = leadField(connectome.positions, head, el, P.eeg.conductivity);
    const m = ELECTRODES.length;
    for (let i = 0; i < connectome.n; i += 50) {
      let s = 0;
      for (let e = 0; e < m; e++) s += L[e * connectome.n + i];
      expect(Math.abs(s)).toBeLessThan(1e-3);
    }
    const net = new BrainNetwork(connectome, P.jr, P.net, 5);
    const fs = 250,
      every = Math.round(1000 / fs / P.net.dtMs);
    net.run(1.5, 1000, () => {});
    const iO1 = ELECTRODES.indexOf('O1');
    const src = new Float64Array(connectome.n);
    const out = new Float32Array(m);
    const x: number[] = [];
    net.run(4, every, () => {
      for (let i = 0; i < connectome.n; i++) src[i] = net.source(i);
      project(L, src, out);
      x.push(out[iO1] * P.eeg.gain);
    });
    const mu = x.reduce((a, b) => a + b, 0) / x.length;
    const rms = Math.sqrt(x.reduce((a, b) => a + (b - mu) ** 2, 0) / x.length);
    const peakToPeak = rms * 2 * Math.SQRT2;
    expect(peakToPeak).toBeGreaterThan(0.6 * P.eeg.targetAlphaUv);
    expect(peakToPeak).toBeLessThan(1.5 * P.eeg.targetAlphaUv);
  }, 30000);
});

describe('myelinated axon', () => {
  it('conducts at about 5 to 6 m/s per micrometre of fibre diameter', () => {
    for (const d of [8, 12]) {
      const r = propagate(P.axon, { diameterUm: d, nodes: 21 });
      expect(r.blocked).toBe(false);
      expect(r.velocity / d).toBeGreaterThan(4.5);
      expect(r.velocity / d).toBeLessThan(6.5);
    }
  });

  it('slows as myelin is lost and blocks when it is gone', () => {
    const healthy = propagate(P.axon, { diameterUm: 12, nodes: 21 }).velocity;
    const thin = propagate(P.axon, { diameterUm: 12, nodes: 21, myelin: new Array(20).fill(0.2) }).velocity;
    expect(thin).toBeLessThan(0.85 * healthy);
    const bare = propagate(P.axon, { diameterUm: 12, nodes: 21, myelin: new Array(20).fill(0) });
    expect(bare.blocked).toBe(true);
  });
});

describe('median nerve conduction study', () => {
  it('is normal by the Chen 2016 limits in a healthy person', () => {
    for (const seed of [1, 4, 9]) {
      const r = nerveConduction(P.ncs, P.axon, HEALTHY_NCS, seed);
      expect(r.abnormal).toEqual([]);
      expect(r.motor.velocity).toBeGreaterThan(NCS_REFERENCE.medianMotor.velocity);
      expect(r.sensoryMeasures.velocity).toBeGreaterThan(NCS_REFERENCE.medianSensory.velocity);
    }
  });

  it('shows the motor axonal pattern of West Nile poliomyelitis: low CMAP, normal velocity, normal SNAP', () => {
    const r = nerveConduction(P.ncs, P.axon, { ...HEALTHY_NCS, anteriorHornLoss: 0.85 }, 4);
    expect(r.abnormal).toContain('motorAmplitude');
    expect(r.abnormal).not.toContain('motorVelocity');
    expect(r.abnormal).not.toContain('sensoryAmplitude');
    const later = nerveConduction(P.ncs, P.axon, { ...HEALTHY_NCS, anteriorHornLoss: 0.85, daysSinceLoss: 90 }, 4);
    expect(later.motor.amplitudeMv).toBeGreaterThan(r.motor.amplitudeMv);
  });

  it('shows slowing and conduction block when the nerve loses myelin', () => {
    const r = nerveConduction(P.ncs, P.axon, { ...HEALTHY_NCS, demyelination: 0.8 }, 4);
    expect(r.abnormal).toContain('motorVelocity');
  });
});

describe('link from the infection to the nervous system', () => {
  const recovered = runWithinHost(HumanOutcome.NeuroRecovered, whJson, { seed: 7, days: 40, dt: 0.25 });
  const fever = runWithinHost(HumanOutcome.Fever, whJson, { seed: 7, days: 40, dt: 0.25 });
  const peakDay = (() => {
    let m = 0,
      d = 0;
    for (let i = 0; i < recovered.t.length; i++) if (recovered.cnsInflammation[i] > m) ((m = recovered.cnsInflammation[i]), (d = recovered.t[i]));
    return d;
  })();

  it('leaves the nervous system untouched in West Nile fever', () => {
    const s = neuroStateAt(fever, 15, P.link, 7);
    expect(s.neuronLoss).toBe(0);
    expect(s.brain.rate).toBe(1);
    expect(s.afp.afp).toBe(false);
    expect(s.ncs.anteriorHornLoss).toBe(0);
  });

  it('puts most of the loss where West Nile virus goes: anterior horn, brainstem, deep grey', () => {
    const s = neuroStateAt(recovered, 30, P.link, 7);
    expect(s.regionalLoss.anteriorHorn).toBeGreaterThan(s.regionalLoss.cortex);
    expect(s.regionalLoss.brainstem).toBeGreaterThan(s.regionalLoss.cortex);
    expect(s.regionalLoss.deepGrey).toBeGreaterThan(s.regionalLoss.whiteMatter);
  });

  it('slows the EEG into theta at the peak of encephalitis and lets it recover', () => {
    const net = new BrainNetwork(regions, P.jr, P.net, 3);
    const s = neuroStateAt(recovered, peakDay, P.link, 7);
    applyBrainModulation(net.modulation, s);
    const f = peakFrequency(welch(meanSignal(net, 6), 250, 1024), 1, 30);
    expect(f).toBeGreaterThan(4);
    expect(f).toBeLessThan(8);
    const later = neuroStateAt(recovered, peakDay + 15, P.link, 7);
    expect(later.brain.rate).toBeGreaterThan(s.brain.rate);
  });

  it('draws AFP only in neuroinvasive disease, on one side, and the paralysed side has the lower CMAP', () => {
    let afp = 0;
    for (let seed = 0; seed < 2000; seed++) {
      if (drawAfp('fever', P.link, seed).afp) throw new Error('AFP drawn in fever');
      if (drawAfp('neuroRecovered', P.link, seed).afp) afp++;
    }
    expect(afp / 2000).toBeGreaterThan(P.link.afpProbability - 0.03);
    expect(afp / 2000).toBeLessThan(P.link.afpProbability + 0.03);
    const s = neuroStateAt(recovered, peakDay + 2, P.link, 7, { forceAfp: true });
    const other = s.afp.side === 'left' ? 'right' : 'left';
    const seg = s.afp.limb === 'arm' ? 'cervical' : 'lumbar';
    expect(s.hornLoss[s.afp.side][seg]).toBeGreaterThan(s.hornLoss[other][seg]);
    expect(s.ncsSide).toBe(s.afp.side);
  });

  it('is reproducible from the seed', () => {
    const a = neuroStateAt(recovered, 20, P.link, 11, { forceAfp: true });
    const b = neuroStateAt(recovered, 20, P.link, 11, { forceAfp: true });
    expect(a).toEqual(b);
  });
});
