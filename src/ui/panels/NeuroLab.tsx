// NeuroLab: the clinical read-out of the nervous system twin for the person the body view follows.
// Live 19-channel EEG from the virtual brain, the dominant rhythm, regional and spinal damage,
// a median nerve conduction study, functional connectivity, and two what-ifs.

import { useEffect, useRef, useState } from 'preact/hooks';
import { t } from '../../i18n/i18n';
import { theme } from '../../state/store';
import { neuroClient, eegTick } from '../../neuro/client';
import { welch } from '../../neuro/spectral';
import { NCS_REFERENCE, type NcsResult } from '../../neuro/ncs';
import type { FcResult } from '../../neuro/fc';
import { CORD_SEGMENTS, NEURO_REGIONS } from '../../neuro/link';
import { demyelination, forceAfp, illnessDay, neuroFocus, neuroState, subject, type NeuroFocus } from '../../neuro/subject';

const AGE_BINS = ['0-19', '20-39', '40-59', '60-69', '70+'];
const OUTCOME_KEYS = ['neuro.outcome.asymptomatic', 'neuro.outcome.fever', 'neuro.outcome.neuroRecovered', 'neuro.outcome.neuroDied'];
const FOCI: NeuroFocus[] = ['body', 'brain', 'network', 'spine', 'nerve'];
const BANDS: [string, number, number][] = [
  ['delta', 0.5, 4],
  ['theta', 4, 8],
  ['alpha', 8, 13],
  ['beta', 13, 30],
];

function css(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#888';
}

function useCanvas(draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void, deps: unknown[]) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth;
    const h = c.clientHeight;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
    }
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    draw(ctx, w, h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return ref;
}

/** Dominant frequency and band shares of one channel over the last few seconds. */
function rhythm(x: Float32Array, n: number, fs: number) {
  if (n < fs * 2) return null;
  const { f, p } = welch(x.subarray(0, n), fs, 512);
  let peak = 0;
  let peakP = -1;
  const share: Record<string, number> = {};
  let total = 0;
  for (let k = 0; k < f.length; k++) {
    if (f[k] < 0.5 || f[k] > 30) continue;
    total += p[k];
    if (p[k] > peakP) {
      peakP = p[k];
      peak = f[k];
    }
  }
  for (const [b, lo, hi] of BANDS) {
    let s = 0;
    for (let k = 0; k < f.length; k++) if (f[k] >= lo && f[k] < hi) s += p[k];
    share[b] = total > 0 ? s / total : 0;
  }
  let rms = 0;
  for (let k = 0; k < n; k++) rms += x[k] * x[k];
  rms = Math.sqrt(rms / n);
  const band = BANDS.find(([, lo, hi]) => peak >= lo && peak < hi)?.[0] ?? 'delta';
  return { peak, share, band, rms };
}

function Eeg() {
  const client = neuroClient();
  const tick = eegTick.value;
  const seconds = 8;
  const buf = useRef(new Float32Array(250 * 10));
  const [summary, setSummary] = useState<ReturnType<typeof rhythm>>(null);
  const lastSummary = useRef(0);
  const names = client.channelNames;

  const ref = useCanvas(
    (ctx, w, h) => {
      const nCh = client.channels;
      if (!nCh) return;
      const fs = client.fs;
      const left = 34;
      const rowH = h / nCh;
      const scale = rowH / 2 / 60; // 60 microvolts fill half a row
      ctx.font = `11px ${css('--font-ui')}`;
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 1;
      const ink = css('--text');
      const muted = css('--muted');
      const line = css('--line');
      // One-second grid.
      ctx.strokeStyle = line;
      ctx.globalAlpha = 0.5;
      for (let s = 0; s <= seconds; s++) {
        const x = left + ((w - left) * s) / seconds;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      for (let c = 0; c < nCh; c++) {
        const n = client.channel(c, seconds, buf.current);
        const y0 = rowH * (c + 0.5);
        ctx.fillStyle = muted;
        ctx.fillText(names[c] ?? '', 2, y0);
        if (n < 2) continue;
        ctx.strokeStyle = ink;
        ctx.beginPath();
        const span = seconds * fs;
        const x0 = left + (w - left) * (1 - n / span);
        for (let k = 0; k < n; k++) {
          const x = x0 + ((w - left) * k) / span;
          // Negative up, as EEG is read.
          const y = y0 + buf.current[k] * scale;
          if (k === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    },
    [tick, theme.value],
  );

  useEffect(() => {
    const now = performance.now();
    if (now - lastSummary.current < 1000 || !client.channels) return;
    lastSummary.current = now;
    const o1 = names.indexOf('O1');
    const n = client.channel(o1 >= 0 ? o1 : 0, 6, buf.current);
    setSummary(rhythm(buf.current, n, client.fs));
  }, [tick]);

  return (
    <section class="nl-section">
      <h3>{t('neuro.eeg')}</h3>
      <canvas ref={ref} class="nl-eeg" role="img" aria-label={t('neuro.eeg.alt')} />
      <p class="nl-scale">{t('neuro.eeg.scale')}</p>
      {summary && (
        <p>
          {t('neuro.eeg.summary', {
            f: summary.peak.toFixed(1),
            band: t(`neuro.band.${summary.band}`),
            uv: (summary.rms * 2 * Math.SQRT2).toFixed(0),
          })}
        </p>
      )}
    </section>
  );
}

function Damage() {
  const st = neuroState.value;
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  const any = NEURO_REGIONS.some((r) => st.regionalLoss[r] > 0.005);
  return (
    <section class="nl-section">
      <h3>{t('neuro.damage')}</h3>
      {!any && st.inflammation < 0.02 ? (
        <p class="muted">{t('neuro.damage.none')}</p>
      ) : (
        <>
          <ul class="nl-bars">
            {NEURO_REGIONS.map((r) => (
              <li key={r}>
                <span>{t(`neuro.region.${r}`)}</span>
                <span class="nl-bar" style={{ '--v': Math.min(1, st.regionalLoss[r]) } as Record<string, number>} />
                <span class="num">{pct(st.regionalLoss[r])}</span>
              </li>
            ))}
          </ul>
          <table class="nl-horn">
            <caption>{t('neuro.horn')}</caption>
            <thead>
              <tr>
                <th />
                <th scope="col">{t('neuro.side.left')}</th>
                <th scope="col">{t('neuro.side.right')}</th>
              </tr>
            </thead>
            <tbody>
              {CORD_SEGMENTS.map((s) => (
                <tr key={s}>
                  <th scope="row">{t(`neuro.segment.${s}`)}</th>
                  <td class="num">{pct(st.hornLoss.left[s])}</td>
                  <td class="num">{pct(st.hornLoss.right[s])}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {st.afp.afp && <p>{t('neuro.afp', { side: t(`neuro.side.${st.afp.side}`).toLowerCase(), limb: t(`neuro.limb.${st.afp.limb}`) })}</p>}
        </>
      )}
    </section>
  );
}

function Ncs() {
  const st = neuroState.value;
  const s = subject.value;
  const [res, setRes] = useState<NcsResult | null>(null);
  const [busy, setBusy] = useState(false);
  const key = JSON.stringify(st.ncs);
  useEffect(() => setRes(null), [key]);

  const run = async () => {
    setBusy(true);
    try {
      setRes(await neuroClient().ncs(st.ncs, s?.seed ?? 1));
    } finally {
      setBusy(false);
    }
  };

  const ref = useCanvas(
    (ctx, w, h) => {
      if (!res) return;
      const ink = css('--text');
      const accent = css('--accent');
      const muted = css('--muted');
      const tMax = 20;
      const vMax = Math.max(6, ...Array.from(res.wrist.v).map(Math.abs));
      const row = h / 2;
      const draw = (tr: { t: Float32Array; v: Float32Array }, y0: number, colour: string) => {
        ctx.strokeStyle = colour;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        for (let k = 0; k < tr.t.length; k++) {
          const x = (tr.t[k] / tMax) * w;
          const y = y0 - (tr.v[k] / vMax) * row * 0.45;
          if (k === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      };
      draw(res.wrist, row * 0.55, accent);
      draw(res.elbow, row * 1.55, ink);
      ctx.fillStyle = muted;
      ctx.font = `11px ${css('--font-ui')}`;
      ctx.fillText(t('neuro.ncs.wrist'), 4, 12);
      ctx.fillText(t('neuro.ncs.elbow'), 4, row + 12);
    },
    [res, theme.value],
  );

  const R = NCS_REFERENCE.medianMotor;
  const RS = NCS_REFERENCE.medianSensory;
  const rows: [string, string, string, boolean][] = res
    ? [
        [t('neuro.ncs.latency'), `${res.motor.distalLatencyMs.toFixed(1)} ms`, `≤ ${R.distalLatencyMs}`, res.motor.distalLatencyMs > R.distalLatencyMs],
        [t('neuro.ncs.amplitude'), `${res.motor.amplitudeMv.toFixed(1)} mV`, `≥ ${R.amplitudeMv}`, res.motor.amplitudeMv < R.amplitudeMv],
        [t('neuro.ncs.velocity'), `${res.motor.velocity.toFixed(0)} m/s`, `≥ ${R.velocity}`, res.motor.velocity < R.velocity],
        [t('neuro.ncs.snap'), `${res.sensoryMeasures.amplitudeUv.toFixed(0)} µV`, `≥ ${RS.amplitudeUv}`, res.sensoryMeasures.amplitudeUv < RS.amplitudeUv],
      ]
    : [];

  return (
    <section class="nl-section">
      <h3>{t('neuro.ncs', { side: t(`neuro.side.${st.ncsSide}`).toLowerCase() })}</h3>
      <p class="muted">{t('neuro.ncs.help')}</p>
      <button type="button" onClick={run} disabled={busy}>
        {busy ? t('neuro.working') : t('neuro.ncs.run')}
      </button>
      {res && (
        <>
          <canvas ref={ref} class="nl-ncs" role="img" aria-label={t('neuro.ncs.alt')} />
          <table class="nl-measures">
            <thead>
              <tr>
                <th />
                <th scope="col">{t('neuro.ncs.measured')}</th>
                <th scope="col">{t('neuro.ncs.normal')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(([name, v, ref, bad]) => (
                <tr key={name} class={bad ? 'abnormal' : ''}>
                  <th scope="row">{name}</th>
                  <td class="num">
                    {v}
                    {bad && <span class="flag"> {t('neuro.ncs.abnormal')}</span>}
                  </td>
                  <td class="num muted">{ref}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p class="muted">{t('neuro.ncs.units', { alive: res.unitsAlive, total: res.unitsTotal })}</p>
        </>
      )}
    </section>
  );
}

function Fc() {
  const st = neuroState.value;
  const [res, setRes] = useState<FcResult | null>(null);
  const [busy, setBusy] = useState(false);
  const key = JSON.stringify(st.brain);
  useEffect(() => setRes(null), [key]);

  const run = async () => {
    setBusy(true);
    try {
      setRes(await neuroClient().fc(st.brain, 200, 3));
    } finally {
      setBusy(false);
    }
  };

  const ref = useCanvas(
    (ctx, w, h) => {
      if (!res) return;
      const n = res.n;
      const cell = Math.min(w, h) / n;
      const accent = css('--accent');
      const neg = css('--s-recovered');
      let scMax = 0;
      for (let k = 0; k < n * n; k++) scMax = Math.max(scMax, res.sc[k]);
      for (let i = 0; i < n; i++)
        for (let j = 0; j < n; j++) {
          const v = i === j ? 1 : j > i ? res.fc[i * n + j] : Math.sqrt(res.sc[i * n + j] / Math.max(1e-9, scMax));
          ctx.globalAlpha = Math.min(1, Math.abs(v));
          ctx.fillStyle = v >= 0 ? accent : neg;
          ctx.fillRect(j * cell, i * cell, cell + 0.5, cell + 0.5);
        }
      ctx.globalAlpha = 1;
    },
    [res, theme.value],
  );

  return (
    <section class="nl-section">
      <h3>{t('neuro.fc')}</h3>
      <p class="muted">{t('neuro.fc.help')}</p>
      <button type="button" onClick={run} disabled={busy}>
        {busy ? t('neuro.working') : t('neuro.fc.run')}
      </button>
      {res && (
        <>
          <canvas ref={ref} class="nl-fc" role="img" aria-label={t('neuro.fc.alt')} />
          <p>{t('neuro.fc.result', { r: res.r.toFixed(2) })}</p>
        </>
      )}
    </section>
  );
}

function WhatIfs() {
  return (
    <section class="nl-section">
      <h3>{t('neuro.whatif')}</h3>
      <label class="nl-check">
        <input type="checkbox" checked={forceAfp.value} onChange={(e) => (forceAfp.value = (e.target as HTMLInputElement).checked)} />
        {t('neuro.whatif.afp')}
      </label>
      <label class="nl-range">
        <span>{t('neuro.whatif.demyelination', { v: Math.round(demyelination.value * 100) })}</span>
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={demyelination.value}
          onInput={(e) => (demyelination.value = Number((e.target as HTMLInputElement).value))}
        />
      </label>
      <p class="muted">{t('neuro.whatif.help')}</p>
    </section>
  );
}

export function NeuroLabPanel() {
  const s = subject.value;
  const d = illnessDay.value;
  const st = neuroState.value;
  useEffect(() => {
    neuroClient().setRunning(true);
  }, []);
  return (
    <div class="neurolab">
      <p class="nl-who">
        {s
          ? t(d === null ? 'neuro.who.well' : 'neuro.who.ill', {
              age: AGE_BINS[s.ageBin] ?? '',
              outcome: t(OUTCOME_KEYS[s.outcome] ?? OUTCOME_KEYS[0]),
              day: d === null ? 0 : Math.floor(d),
            })
          : t('neuro.who.none')}
        {s?.automatic && <span class="muted"> {t('neuro.who.auto')}</span>}
      </p>
      {st.inflammation > 0.02 && <p>{t('neuro.inflammation', { v: st.inflammation.toFixed(2) })}</p>}
      <div class="nl-focus" role="group" aria-label={t('neuro.focus')}>
        {FOCI.map((f) => (
          <button key={f} type="button" class={neuroFocus.value === f ? 'on' : ''} aria-pressed={neuroFocus.value === f} onClick={() => (neuroFocus.value = f)}>
            {t(`neuro.focus.${f}`)}
          </button>
        ))}
      </div>
      <Eeg />
      <Damage />
      <Ncs />
      <Fc />
      <WhatIfs />
    </div>
  );
}
