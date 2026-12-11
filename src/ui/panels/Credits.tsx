// Credits and licences: generated from the asset, dataset and citation manifests (scripts/gen-credits.mjs).

import { useEffect, useState } from 'preact/hooks';
import { t } from '../../i18n/i18n';
import { DATA_BASE } from '../../boot';
import { Section } from './common';

interface Credits {
  generated: string;
  assets: { id: string; title: string; author: string; licence: string; licenceUrl?: string; attribution: string; sourceUrl: string }[];
  datasets: { id: string; title: string; provider: string; licence: string; attribution?: string; url: string }[];
  citations: { id: string; scope: string; short?: string; authors?: string; year?: number; title?: string; journal?: string; doi?: string; url?: string }[];
  software: { name: string; version: string; licence: string; url?: string }[];
}

const link = (c: { doi?: string; url?: string }) => (c.doi ? `https://doi.org/${c.doi}` : c.url);

export function CreditsPanel() {
  const [c, setC] = useState<Credits | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    fetch(`${DATA_BASE}/credits.json`)
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then(setC)
      .catch(() => setErr(true));
  }, []);
  if (err) return <p class="error">{t('credits.missing')}</p>;
  if (!c) return <p class="hint">{t('credits.loading')}</p>;
  const scopes = ['nervous', 'outbreak'] as const;
  return (
    <div class="credits">
      <p class="lede">{t('credits.lede')}</p>
      <Section title={t('credits.assets')}>
        <ul class="plain refs">
          {c.assets.map((a) => (
            <li key={a.id}>
              <strong>{a.title}</strong>
              <span class="hint">{a.attribution}</span>
              <span class="lic">
                <a href={a.licenceUrl ?? a.sourceUrl} target="_blank" rel="noopener noreferrer">
                  {a.licence}
                </a>
              </span>
            </li>
          ))}
        </ul>
      </Section>
      <Section title={t('credits.datasets')}>
        <ul class="plain refs">
          {c.datasets.map((d) => (
            <li key={d.id}>
              <strong>{d.title}</strong>
              <span class="hint">{d.attribution ?? d.provider}</span>
              <span class="lic">
                <a href={d.url} target="_blank" rel="noopener noreferrer">
                  {d.licence}
                </a>
              </span>
            </li>
          ))}
        </ul>
      </Section>
      {scopes.map((s) => {
        const list = c.citations.filter((x) => x.scope === s);
        if (!list.length) return null;
        return (
          <Section key={s} title={t(`credits.lit.${s}`)}>
            <ol class="refs cites">
              {list.map((x) => {
                const href = link(x);
                return (
                  <li key={x.id}>
                    {x.authors ?? x.short} {x.year ? `(${x.year})` : ''}. {href ? <a href={href} target="_blank" rel="noopener noreferrer">{x.title ?? x.short}</a> : x.title ?? x.short}
                    {x.journal ? <em>. {x.journal}</em> : null}
                  </li>
                );
              })}
            </ol>
          </Section>
        );
      })}
      <Section title={t('credits.software')}>
        <ul class="plain soft">
          {c.software.map((p) => (
            <li key={p.name}>
              {p.url ? (
                <a href={p.url} target="_blank" rel="noopener noreferrer">
                  {p.name}
                </a>
              ) : (
                p.name
              )}{' '}
              <span class="hint">
                {p.version}, {p.licence}
              </span>
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}
