// Provenance lookups: every number the interface shows can say where it came from.

import { runtime } from '../runtime';

export type Status = 'CITED' | 'DATA' | 'ASSUMED' | 'CALIBRATED' | 'DERIVED' | 'SYNTHETIC';

export interface Provenance {
  key: string;
  value: unknown;
  unit: string;
  status: Status;
  source: string | null;
  sourceLabel: string | null;
  location: string | null;
  note: string;
  url: string | null;
}

interface Citation {
  id?: string;
  short?: string;
  title?: string;
  authors?: string;
  year?: number;
  doi?: string;
  url?: string;
}

export function provenance(key: string): Provenance | null {
  const pj = runtime.paramsJson as unknown as {
    parameters: Record<string, { value: unknown; unit?: string; status?: string; source?: string | null; location?: string | null; note?: string }>;
    citations?: Record<string, Citation> | Citation[];
  } | null;
  const e = pj?.parameters?.[key];
  if (!e) return null;
  const cites = pj?.citations;
  let c: Citation | undefined;
  if (e.source && cites) c = Array.isArray(cites) ? cites.find((x) => x.id === e.source) : cites[e.source];
  const label = c ? c.short ?? [c.authors?.split(',')[0], c.year].filter(Boolean).join(' ') : e.source ?? null;
  return {
    key,
    value: e.value,
    unit: e.unit ?? '',
    status: (e.status ?? 'ASSUMED') as Status,
    source: e.source ?? null,
    sourceLabel: label || null,
    location: e.location ?? null,
    note: e.note ?? '',
    url: c?.doi ? `https://doi.org/${c.doi}` : c?.url ?? null,
  };
}

export function numberOf(key: string): number | null {
  const p = provenance(key);
  return p && typeof p.value === 'number' ? p.value : null;
}
