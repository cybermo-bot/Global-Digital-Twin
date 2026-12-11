// Small building blocks shared by the side panels.

import type { ComponentChildren } from 'preact';
import { t } from '../../i18n/i18n';
import type { Status } from '../provenance';

const STATUS_KEY: Record<string, string> = {
  CITED: 'cited.label',
  DATA: 'data.label',
  ASSUMED: 'assumed.label',
  CALIBRATED: 'calibrated.label',
  DERIVED: 'derived.label',
  SYNTHETIC: 'synthetic.label',
};

/** Where a number comes from, as a quiet tag after it. */
export function StatusTag({ status }: { status: Status | string }) {
  return <span class={`stag stag-${status.toLowerCase()}`}>{t(STATUS_KEY[status] ?? 'assumed.label')}</span>;
}

/** A labelled line in a panel: label on the left, value on the right. */
export function Row({ label, children, hint }: { label: string; children: ComponentChildren; hint?: string }) {
  return (
    <div class="row" title={hint}>
      <span class="row-label">{label}</span>
      <span class="row-value">{children}</span>
    </div>
  );
}

export function Section({ title, children }: { title: string; children: ComponentChildren }) {
  return (
    <section class="psec">
      <h3>{title}</h3>
      {children}
    </section>
  );
}
