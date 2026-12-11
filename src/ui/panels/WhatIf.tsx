// What if: fork the season. The user changes the climate or adds a response, the same simulation
// runs again with the same random seed, and the two futures are compared side by side.

import { useEffect, useRef, useState } from 'preact/hooks';
import { fmtDate, fmtNum, t } from '../../i18n/i18n';
import { runtime } from '../../runtime';
import { runScenario } from '../../boot';
import { baseline, baselineResult, fork, forkResult, simBusy, viewing } from '../../state/store';
import type { Intervention, Scenario, Summary, Trigger, ZoneRef } from '../../sim/types';
import { forkDraft } from './forkDraft';
import { serverInfo } from '../../sentinel/server';
import { Section } from './common';

interface Form {
  dT: number;
  rain: number;
  larvi: { on: boolean; zone: string; coverage: number; start: 'detection' | 'week'; week: number; weeks: number };
  drain: { on: boolean; zone: string; fraction: number };
  vacc: { on: boolean; zone: string; coverage: number };
  msg: { on: boolean; zone: string; start: 'detection' | 'week'; week: number };
  deadBird: boolean;
}

const EMPTY: Form = {
  dT: 0,
  rain: 1,
  larvi: { on: false, zone: 'all', coverage: 0.6, start: 'detection', week: 26, weeks: 8 },
  drain: { on: false, zone: 'sijoumi', fraction: 0.5 },
  vacc: { on: false, zone: 'all', coverage: 0.7 },
  msg: { on: false, zone: 'all', start: 'detection', week: 30 },
  deadBird: false,
};

const zoneRef = (id: string): ZoneRef => (id === 'all' ? { type: 'all' } : { type: 'named', id });
const trigger = (s: 'detection' | 'week', week: number): Trigger => (s === 'detection' ? { type: 'detection', delayDays: 0 } : { type: 'week', week });
const zoneId = (z: ZoneRef) => (z.type === 'named' ? z.id : 'all');

function formFromScenario(s: Scenario | null): Form {
  const f: Form = structuredClone(EMPTY);
  if (!s) return f;
  f.dT = s.climate.dT;
  f.rain = s.climate.rainFactor;
  f.deadBird = s.surveillance.deadBird;
  applyInterventions(f, s.interventions);
  return f;
}

function applyInterventions(f: Form, list: Intervention[]) {
  for (const i of list) {
    if (i.kind === 'larviciding')
      f.larvi = { on: true, zone: zoneId(i.zone), coverage: i.coverage, start: i.start.type, week: i.start.type === 'week' ? i.start.week : 26, weeks: i.durationWeeks };
    else if (i.kind === 'drainage') f.drain = { on: true, zone: zoneId(i.zone), fraction: i.fraction };
    else if (i.kind === 'horseVaccination') f.vacc = { on: true, zone: zoneId(i.zone), coverage: i.coverage };
    else if (i.kind === 'messaging') f.msg = { on: true, zone: zoneId(i.zone), start: i.start.type, week: i.start.type === 'week' ? i.start.week : 30 };
  }
}

function toInterventions(f: Form): Intervention[] {
  const out: Intervention[] = [];
  if (f.larvi.on) out.push({ kind: 'larviciding', zone: zoneRef(f.larvi.zone), coverage: f.larvi.coverage, start: trigger(f.larvi.start, f.larvi.week), durationWeeks: f.larvi.weeks });
  if (f.drain.on) out.push({ kind: 'drainage', zone: zoneRef(f.drain.zone), fraction: f.drain.fraction });
  if (f.vacc.on) out.push({ kind: 'horseVaccination', zone: zoneRef(f.vacc.zone), coverage: f.vacc.coverage });
  if (f.msg.on) out.push({ kind: 'messaging', zone: zoneRef(f.msg.zone), start: trigger(f.msg.start, f.msg.week) });
  return out;
}

function describe(f: Form): string {
  const parts: string[] = [];
  if (f.dT) parts.push(`+${f.dT} °C`);
  if (f.rain !== 1) parts.push(`${t('whatif.rain')} ×${f.rain}`);
  if (f.larvi.on) parts.push(t('whatif.larviciding'));
  if (f.drain.on) parts.push(t('whatif.drainage'));
  if (f.vacc.on) parts.push(t('whatif.vaccination'));
  if (f.msg.on) parts.push(t('whatif.messaging'));
  if (f.deadBird) parts.push(t('whatif.surveillance'));
  return parts.join(', ') || t('whatif.baseline');
}

function ZoneSelect({ value, onChange, habitatOnly }: { value: string; onChange: (v: string) => void; habitatOnly?: boolean }) {
  const zones = runtime.zones.filter((z) => !habitatOnly || z.id !== 'greatertunis');
  return (
    <label class="field">
      <span>{t('whatif.zone')}</span>
      <select value={value} onChange={(e) => onChange((e.target as HTMLSelectElement).value)}>
        {!habitatOnly && <option value="all">{t('zone.all')}</option>}
        {zones.map((z) => (
          <option key={z.id} value={z.id}>
            {z.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function Slider(props: { label: string; value: number; min: number; max: number; step: number; fmt: (v: number) => string; onChange: (v: number) => void }) {
  return (
    <label class="field">
      <span>
        {props.label} <output>{props.fmt(props.value)}</output>
      </span>
      <input type="range" min={props.min} max={props.max} step={props.step} value={props.value} onInput={(e) => props.onChange(Number((e.target as HTMLInputElement).value))} />
    </label>
  );
}

function StartChoice({ start, week, onChange }: { start: 'detection' | 'week'; week: number; onChange: (s: 'detection' | 'week', w: number) => void }) {
  return (
    <div class="field">
      <span>{t('whatif.start')}</span>
      <div class="seg">
        <label>
          <input type="radio" checked={start === 'detection'} onChange={() => onChange('detection', week)} /> {t('whatif.onDetection')}
        </label>
        <label>
          <input type="radio" checked={start === 'week'} onChange={() => onChange('week', week)} />{' '}
          {t('whatif.atWeek', { w: '' }).trim()}
          <input
            type="number"
            class="num"
            min={1}
            max={52}
            value={week}
            aria-label={t('time.week', { w: '' }).trim()}
            onInput={(e) => onChange('week', Math.max(1, Math.min(52, Number((e.target as HTMLInputElement).value) || 1)))}
          />
        </label>
      </div>
    </div>
  );
}

const pct = (v: number) => `${Math.round(v * 100)}%`;

function Compare({ a, b }: { a: Summary; b: Summary }) {
  const year = baselineResult.value?.year ?? 2018;
  const rows: [string, number | null, number | null, (v: number | null) => string][] = [
    ['metric.humanCases', a.humanReported, b.humanReported, (v) => (v === null ? '' : fmtNum(Math.round(v)))],
    ['metric.infections', a.humanInfections, b.humanInfections, (v) => (v === null ? '' : fmtNum(Math.round(v)))],
    ['metric.neuro', a.humanNeuro, b.humanNeuro, (v) => (v === null ? '' : fmtNum(Math.round(v)))],
    ['metric.deaths', a.humanDeaths, b.humanDeaths, (v) => (v === null ? '' : fmtNum(Math.round(v)))],
    ['metric.horses', a.horseClinical, b.horseClinical, (v) => (v === null ? '' : fmtNum(Math.round(v)))],
    ['metric.peakWeek', a.peakWeekReported, b.peakWeekReported, (v) => (v === null ? '' : String(v))],
    ['metric.detection', a.detectionDay, b.detectionDay, (v) => (v === null ? t('metric.notDetected') : fmtDate(year, v, { day: 'numeric', month: 'short' }))],
    ['metric.cost', a.costTotal, b.costTotal, (v) => (v === null ? '' : `${fmtNum(Math.round(v / 1000))} k TND`)],
  ];
  return (
    <table class="compare">
      <thead>
        <tr>
          <th />
          <th>{t('whatif.baseline')}</th>
          <th class="fork">{t('whatif.fork')}</th>
          <th>{t('whatif.difference')}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([k, va, vb, f]) => {
          const diff = va !== null && vb !== null && k !== 'metric.peakWeek' && k !== 'metric.detection' && va > 0 ? (vb - va) / va : null;
          return (
            <tr key={k}>
              <th scope="row">{t(k)}</th>
              <td>{f(va)}</td>
              <td class="fork">{f(vb)}</td>
              <td class={diff === null ? '' : diff < 0 ? 'down' : diff > 0 ? 'up' : ''}>{diff === null ? '' : `${diff > 0 ? '+' : ''}${Math.round(diff * 100)}%`}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

// Audience vote: phones on the same network choose among a few ready-made forks.
const VOTE_OPTIONS: { id: string; key: string; interventions: Intervention[]; dT?: number }[] = [
  { id: 'larvi', key: 'whatif.larviciding', interventions: [{ kind: 'larviciding', zone: { type: 'all' }, coverage: 0.6, start: { type: 'detection', delayDays: 0 }, durationWeeks: 8 }] },
  { id: 'drain', key: 'whatif.drainage', interventions: [{ kind: 'drainage', zone: { type: 'named', id: 'sijoumi' }, fraction: 0.5 }] },
  { id: 'msg', key: 'whatif.messaging', interventions: [{ kind: 'messaging', zone: { type: 'all' }, start: { type: 'detection', delayDays: 0 } }] },
  { id: 'warm', key: 'whatif.warmer', interventions: [], dT: 1.5 },
];

function AudienceVote({ onPick }: { onPick: (id: string) => void }) {
  const info = serverInfo.value;
  const [open, setOpen] = useState(false);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [phones, setPhones] = useState(0);
  const [qr, setQr] = useState<string | null>(null);
  const ws = useRef<WebSocket | null>(null);
  useEffect(() => {
    if (!info?.audience) return;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const s = new WebSocket(`${proto}://${location.host}/ws`);
    ws.current = s;
    s.onopen = () => s.send(JSON.stringify({ type: 'hello', role: 'presenter', clientId: 'screen' }));
    s.onmessage = (ev) => {
      const m = JSON.parse(String(ev.data));
      if (m.type === 'tally') {
        setCounts(m.counts ?? {});
        setPhones(m.phones ?? 0);
        setOpen(Boolean(m.open));
      }
    };
    void import('qrcode').then((q) => q.toDataURL(info.join, { margin: 1, width: 168, color: { dark: '#000000', light: '#ffffff' } }).then(setQr));
    return () => s.close();
  }, [info?.audience, info?.join]);
  if (!info?.audience) return null;
  const send = (m: object) => ws.current?.readyState === 1 && ws.current.send(JSON.stringify(m));
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return (
    <Section title={t('audience.title')}>
      <div class="vote">
        {qr && <img class="qr" src={qr} width={120} height={120} alt={t('audience.join')} />}
        <div>
          <p class="hint">{t('audience.join')}</p>
          <p class="hint">
            <code>{info.join}</code>
          </p>
          <p class="hint">{t('audience.phones', { n: phones })}</p>
        </div>
      </div>
      {VOTE_OPTIONS.map((o) => (
        <div class="vote-row" key={o.id}>
          <span>{t(o.key)}</span>
          <span class="vote-bar" style={{ '--v': total ? (counts[o.id] ?? 0) / total : 0 }} />
          <span class="vote-n">{counts[o.id] ?? 0}</span>
        </div>
      ))}
      <div class="actions">
        {!open ? (
          <button type="button" onClick={() => send({ type: 'open', options: VOTE_OPTIONS.map((o) => ({ id: o.id, label: t(o.key) })) })}>
            {t('audience.open')}
          </button>
        ) : (
          <button type="button" onClick={() => send({ type: 'close' })}>
            {t('audience.close')}
          </button>
        )}
        {!open && best && best[1] > 0 && (
          <button type="button" class="primary" onClick={() => onPick(best[0])}>
            {t('audience.use')}
          </button>
        )}
        <button type="button" class="quiet" onClick={() => send({ type: 'kill' })}>
          {t('audience.kill')}
        </button>
      </div>
    </Section>
  );
}

export function WhatIfPanel() {
  const [f, setF] = useState<Form>(() => formFromScenario(fork.value));
  const [error, setError] = useState<string | null>(null);

  // Pick up a fork suggested by Ask Sentinel or the audience.
  useEffect(() => {
    const d = forkDraft.value;
    if (!d) return;
    const next = structuredClone(EMPTY);
    applyInterventions(next, d.interventions);
    setF(next);
    forkDraft.value = null;
  }, [forkDraft.value]);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((o) => ({ ...o, [k]: v }));
  const base = baseline.value;
  const a = baselineResult.value?.summary;
  const b = forkResult.value?.summary;

  async function run() {
    if (!base) return;
    setError(null);
    const s: Scenario = {
      ...base,
      id: 'fork',
      label: describe(f),
      climate: { dT: f.dT, rainFactor: f.rain },
      surveillance: { deadBird: f.deadBird },
      interventions: toInterventions(f),
    };
    simBusy.value = true;
    try {
      fork.value = s;
      forkResult.value = await runScenario(s);
      viewing.value = 'fork';
    } catch (e) {
      setError(String((e as Error).message ?? e));
    } finally {
      simBusy.value = false;
    }
  }

  function reset() {
    fork.value = null;
    forkResult.value = null;
    viewing.value = 'baseline';
    setF(structuredClone(EMPTY));
  }

  function pickVote(id: string) {
    const o = VOTE_OPTIONS.find((v) => v.id === id);
    if (!o) return;
    const next = structuredClone(EMPTY);
    applyInterventions(next, o.interventions);
    if (o.dT) next.dT = o.dT;
    setF(next);
  }

  return (
    <div class="whatif">
      <p class="lede">{t('whatif.intro')}</p>

      <Section title={t('whatif.climate')}>
        <Slider label={t('whatif.dT')} value={f.dT} min={0} max={3} step={0.5} fmt={(v) => `${fmtNum(v, 1)} °C`} onChange={(v) => set('dT', v)} />
        <Slider label={t('whatif.rain')} value={f.rain} min={0.5} max={1.5} step={0.1} fmt={(v) => `×${fmtNum(v, 1)}`} onChange={(v) => set('rain', v)} />
      </Section>

      <Section title={t('whatif.response')}>
        <label class="toggle">
          <input type="checkbox" checked={f.larvi.on} onChange={(e) => set('larvi', { ...f.larvi, on: (e.target as HTMLInputElement).checked })} />
          {t('whatif.larviciding')}
        </label>
        {f.larvi.on && (
          <div class="sub">
            <ZoneSelect value={f.larvi.zone} onChange={(v) => set('larvi', { ...f.larvi, zone: v })} />
            <Slider label={t('whatif.coverage')} value={f.larvi.coverage} min={0.1} max={0.9} step={0.1} fmt={pct} onChange={(v) => set('larvi', { ...f.larvi, coverage: v })} />
            <StartChoice start={f.larvi.start} week={f.larvi.week} onChange={(s, w) => set('larvi', { ...f.larvi, start: s, week: w })} />
            <Slider label={t('whatif.duration')} value={f.larvi.weeks} min={2} max={20} step={1} fmt={(v) => t('whatif.weeks', { n: v })} onChange={(v) => set('larvi', { ...f.larvi, weeks: v })} />
          </div>
        )}

        <label class="toggle">
          <input type="checkbox" checked={f.drain.on} onChange={(e) => set('drain', { ...f.drain, on: (e.target as HTMLInputElement).checked })} />
          {t('whatif.drainage')}
        </label>
        {f.drain.on && (
          <div class="sub">
            <ZoneSelect value={f.drain.zone} onChange={(v) => set('drain', { ...f.drain, zone: v })} habitatOnly />
            <Slider label={t('whatif.fraction')} value={f.drain.fraction} min={0.1} max={1} step={0.1} fmt={pct} onChange={(v) => set('drain', { ...f.drain, fraction: v })} />
          </div>
        )}

        <label class="toggle">
          <input type="checkbox" checked={f.vacc.on} onChange={(e) => set('vacc', { ...f.vacc, on: (e.target as HTMLInputElement).checked })} />
          {t('whatif.vaccination')}
        </label>
        {f.vacc.on && (
          <div class="sub">
            <ZoneSelect value={f.vacc.zone} onChange={(v) => set('vacc', { ...f.vacc, zone: v })} />
            <Slider label={t('whatif.coverage')} value={f.vacc.coverage} min={0.1} max={1} step={0.1} fmt={pct} onChange={(v) => set('vacc', { ...f.vacc, coverage: v })} />
          </div>
        )}

        <label class="toggle">
          <input type="checkbox" checked={f.msg.on} onChange={(e) => set('msg', { ...f.msg, on: (e.target as HTMLInputElement).checked })} />
          {t('whatif.messaging')}
        </label>
        {f.msg.on && (
          <div class="sub">
            <ZoneSelect value={f.msg.zone} onChange={(v) => set('msg', { ...f.msg, zone: v })} />
            <StartChoice start={f.msg.start} week={f.msg.week} onChange={(s, w) => set('msg', { ...f.msg, start: s, week: w })} />
          </div>
        )}

        <label class="toggle">
          <input type="checkbox" checked={f.deadBird} onChange={(e) => set('deadBird', (e.target as HTMLInputElement).checked)} />
          {t('whatif.surveillance')}
        </label>
      </Section>

      <div class="actions">
        <button type="button" class="primary" disabled={simBusy.value || !base} onClick={run}>
          {simBusy.value ? t('whatif.running') : t('whatif.run')}
        </button>
        {fork.value && (
          <button type="button" onClick={reset}>
            {t('whatif.reset')}
          </button>
        )}
      </div>
      {error && <p class="error">{error}</p>}

      {a && b && (
        <Section title={t('whatif.difference')}>
          <div class="seg viewing" role="radiogroup" aria-label={t('whatif.show')}>
            <label>
              <input type="radio" checked={viewing.value === 'baseline'} onChange={() => (viewing.value = 'baseline')} /> {t('whatif.baseline')}
            </label>
            <label>
              <input type="radio" checked={viewing.value === 'fork'} onChange={() => (viewing.value = 'fork')} /> {t('whatif.fork')}
            </label>
          </div>
          <Compare a={a} b={b} />
          <p class="hint">{t('whatif.seed', { seed: String(base?.seed ?? '') })}</p>
          <p class="hint">{t('whatif.assumed')}</p>
        </Section>
      )}

      <AudienceVote onPick={pickVote} />
    </div>
  );
}
