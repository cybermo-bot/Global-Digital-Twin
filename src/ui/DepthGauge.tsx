// The depth gauge: the five scales as soundings along the leading edge, like a depth sounder.
// The marker slides continuously with the zoom, so the gauge reads the camera's real depth.

import { t } from '../i18n/i18n';
import { SCALES, SCALE_TIER, zoom, zoomTarget, type ScaleId, type Tier } from '../state/store';

const TIER_GLYPH: Record<Tier, string> = {
  simulated: 'M2 7h10M7 2v10', // plus: computed
  data: 'M2 7a5 5 0 1 0 10 0a5 5 0 1 0 -10 0', // ring: measured
  illustrative: 'M7 2l5 5l-5 5l-5 -5z', // diamond: drawn
};

export function TierBadge({ tier, compact = false }: { tier: Tier; compact?: boolean }) {
  return (
    <span class={`tier tier-${tier}`} title={t(`tier.${tier}.help`)}>
      <svg viewBox="0 0 14 14" width="12" height="12" aria-hidden="true">
        <path d={TIER_GLYPH[tier]} fill="none" stroke="currentColor" stroke-width="1.6" />
      </svg>
      {!compact && <span>{t(`tier.${tier}`)}</span>}
    </span>
  );
}

export function DepthGauge() {
  const z = zoom.value;
  const active: ScaleId = SCALES[Math.max(0, Math.min(4, Math.round(z)))];
  return (
    <nav class="gauge" aria-label="Scale">
      <div class="gauge-track" aria-hidden="true">
        <span class="gauge-marker" style={{ insetBlockStart: `calc(${(z / 4) * 100}% - 1px)` }} />
      </div>
      <ol>
        {SCALES.map((s, i) => {
          const isActive = s === active;
          return (
            <li key={s} class={isActive ? 'active' : ''}>
              <button
                type="button"
                aria-current={isActive ? 'true' : undefined}
                onClick={() => (zoomTarget.value = i)}
                title={`${t(`scale.${s}`)}, ${t(`tier.${SCALE_TIER[s]}`)}`}
              >
                <span class="gauge-name">{t(`scale.${s}`)}</span>
                <span class="gauge-depth">{t(`scale.${s}.depth`)}</span>
              </button>
              {isActive && <TierBadge tier={SCALE_TIER[s]} />}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
