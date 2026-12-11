// One quiet caption line: the most recent notable event of the visible season, or the presenter's
// line during the guided tour.

import { signal } from '@preact/signals';
import { fmtDate, t } from '../i18n/i18n';
import { activeResult, day, mode } from '../state/store';

export const tourCaption = signal<string | null>(null);

const KINDS = new Set(['firstMigrantInfectious', 'firstLocalBird', 'detection', 'firstHumanCase', 'interventionStart', 'peakReported', 'hospitalOverCapacity']);

export function Caption() {
  if (mode.value === 'demo' || mode.value === 'attract') {
    return tourCaption.value ? (
      <p class="caption caption-tour" aria-live="polite">
        {tourCaption.value}
      </p>
    ) : null;
  }
  const r = activeResult.value;
  if (!r) return null;
  const d = Math.floor(day.value);
  const recent = r.events.filter((e) => KINDS.has(e.kind) && e.day <= d && d - e.day < 21).pop();
  if (!recent) return null;
  return (
    <p class="caption" aria-live="polite">
      <span class="caption-date">{fmtDate(r.year, recent.day)}</span>
      {t(`event.${recent.kind}`)}
    </p>
  );
}
