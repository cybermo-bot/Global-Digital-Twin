// Model card: what the model is, how each number is sourced, how it compares with what was reported,
// and what it cannot do. Every parameter is listed with its status and source.

import { useMemo, useState } from 'preact/hooks';
import { fmtNum, t } from '../../i18n/i18n';
import { runtime } from '../../runtime';
import { baselineResult } from '../../state/store';
import { observedFor } from '../../sentinel/context';
import { provenance } from '../provenance';
import { Row, Section, StatusTag } from './common';

const STATUSES = ['CITED', 'DATA', 'CALIBRATED', 'DERIVED', 'ASSUMED'] as const;

function fmtValue(v: unknown): string {
  if (typeof v === 'number') return Math.abs(v) >= 1000 || Math.abs(v) < 0.01 ? v.toPrecision(3) : String(Math.round(v * 1000) / 1000);
  if (Array.isArray(v)) return v.length <= 6 ? v.map(fmtValue).join(', ') : `${v.length} values`;
  if (v && typeof v === 'object') {
    const e = Object.entries(v as Record<string, unknown>).filter(([, x]) => typeof x === 'number' || typeof x === 'string');
    return e.slice(0, 4).map(([k, x]) => `${k} ${fmtValue(x)}`).join(', ');
  }
  return String(v);
}

export function ModelCardPanel() {
  const [q, setQ] = useState('');
  const [only, setOnly] = useState<string | null>(null);
  const params = (runtime.paramsJson as unknown as { parameters?: Record<string, { status?: string }> } | null)?.parameters ?? {};
  const keys = useMemo(() => Object.keys(params).sort(), [params]);
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const k of keys) {
      const s = params[k].status ?? 'ASSUMED';
      c[s] = (c[s] ?? 0) + 1;
    }
    return c;
  }, [keys]);
  const res = baselineResult.value;
  const obs = res ? observedFor(res.year) : null;
  const shown = keys.filter((k) => (!only || params[k].status === only) && (!q || k.toLowerCase().includes(q.toLowerCase())));

  return (
    <div class="modelcard">
      <p class="lede">{t('model.lede')}</p>
      <Section title={t('model.what')}>
        <p>{t('model.what.text')}</p>
      </Section>

      <Section title={t('model.backtest')}>
        {res && (
          <>
            <Row label={t('model.modelReported', { y: String(res.year) })}>{fmtNum(Math.round(res.summary.humanReported))}</Row>
            <Row label={t('model.observed', { y: String(res.year) })}>{obs && obs.humanCasesReported !== null ? fmtNum(obs.humanCasesReported) : t('model.unknown')}</Row>
            {obs?.peakMonth && <Row label={t('model.observedPeak')}>{obs.peakMonth}</Row>}
            <Row label={t('model.modelPeak')}>{res.summary.peakWeekReported ?? t('metric.notDetected')}</Row>
          </>
        )}
        <p class="hint">{t('model.backtest.note')}</p>
      </Section>

      <Section title={t('model.sources')}>
        <div class="status-filter" role="group" aria-label={t('model.sources')}>
          {STATUSES.filter((s) => counts[s]).map((s) => (
            <button type="button" key={s} class={`stat-chip${only === s ? ' on' : ''}`} aria-pressed={only === s} onClick={() => setOnly(only === s ? null : s)}>
              <StatusTag status={s} /> {counts[s]}
            </button>
          ))}
        </div>
        <input class="search" type="search" placeholder={t('model.search')} value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} aria-label={t('model.search')} />
        <ul class="plain params">
          {shown.map((k) => {
            const p = provenance(k);
            if (!p) return null;
            return (
              <li key={k}>
                <div class="param-head">
                  <code>{k}</code> <StatusTag status={p.status} />
                </div>
                <div class="param-val">
                  {fmtValue(p.value)} {p.unit && p.unit !== '1' ? <span class="unit">{p.unit}</span> : null}
                </div>
                {(p.sourceLabel || p.note) && (
                  <div class="hint">
                    {p.url ? (
                      <a href={p.url} target="_blank" rel="noopener noreferrer">
                        {p.sourceLabel}
                      </a>
                    ) : (
                      p.sourceLabel
                    )}
                    {p.location ? `, ${p.location}` : ''}
                    {p.note ? `${p.sourceLabel ? '. ' : ''}${p.note}` : ''}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </Section>

      <Section title={t('model.limits')}>
        <ul class="plain bullets">
          {[1, 2, 3, 4, 5].map((n) => (
            <li key={n}>{t(`model.limit.${n}`)}</li>
          ))}
        </ul>
      </Section>
    </div>
  );
}
