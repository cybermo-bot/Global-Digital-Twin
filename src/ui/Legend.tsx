import { t } from '../i18n/i18n';
import { layer, theme, zoom, type LayerId } from '../state/store';
import { PALETTES, RAMPS } from './palette';

const LAYER_RAMP: Record<LayerId, keyof typeof RAMPS | null> = {
  mosquito: 'sand',
  infectiousMosquito: 'rose',
  birdInfection: 'rose',
  humanCases: 'rose',
  horseInfection: 'rose',
  suitability: 'sand',
  population: 'salt',
  habitat: 'sand',
  ndvi: 'salt',
  none: null,
};

type GlyphState = 'S' | 'E' | 'I' | 'R' | 'V' | 'Dead';

/** Agent glyphs: shape carries the state as well as colour, so identity never depends on colour alone. */
export function StateGlyph({ state, size = 12 }: { state: GlyphState; size?: number }) {
  const c = PALETTES[theme.value][state];
  const s = size;
  const h = s / 2;
  let body;
  switch (state) {
    case 'S':
      body = <circle cx={h} cy={h} r={h * 0.55} fill={c} />;
      break;
    case 'E':
      body = <circle cx={h} cy={h} r={h * 0.7} fill="none" stroke={c} stroke-width={2} />;
      break;
    case 'I':
      body = <circle cx={h} cy={h} r={h * 0.85} fill={c} />;
      break;
    case 'R':
      body = <rect x={h * 0.3} y={h * 0.3} width={h * 1.4} height={h * 1.4} rx={1.5} fill={c} />;
      break;
    case 'V':
      body = (
        <>
          <rect x={h * 0.25} y={h * 0.25} width={h * 1.5} height={h * 1.5} rx={1.5} fill="none" stroke={c} stroke-width={2} />
          <rect x={h * 0.7} y={h * 0.7} width={h * 0.6} height={h * 0.6} fill={c} />
        </>
      );
      break;
    default:
      body = (
        <path d={`M${h * 0.3},${h * 0.3}L${s - h * 0.3},${s - h * 0.3}M${s - h * 0.3},${h * 0.3}L${h * 0.3},${s - h * 0.3}`} stroke={c} stroke-width={2} />
      );
  }
  return (
    <svg width={s} height={s} aria-hidden="true">
      {body}
    </svg>
  );
}

export function Legend() {
  const z = zoom.value;
  if (z < 0.85 || z > 3.6) return null;
  const ramp = LAYER_RAMP[layer.value];
  const stops = ramp ? RAMPS[ramp] : null;
  const grad = stops
    ? `linear-gradient(to right, ${stops
        .map(([x, c, a]) => `${c}${Math.round(Number(a) * 255).toString(16).padStart(2, '0')} ${Number(x) * 100}%`)
        .join(', ')})`
    : '';
  return (
    <aside class="legend" aria-label={t('legend.label')}>
      {ramp && (
        <div class="legend-layer">
          <span class="legend-title">{t(`layer.${layer.value}`)}</span>
          <span class="ramp" style={{ backgroundImage: grad }} />
          <span class="ramp-ends">
            <span>{t('legend.low')}</span>
            <span>{t('legend.high')}</span>
          </span>
        </div>
      )}
      <ul class="legend-states">
        {(['S', 'E', 'I', 'R', 'V', 'Dead'] as const).map((s) => (
          <li key={s}>
            <StateGlyph state={s} />
            <span>{t(`state.${s}`)}</span>
          </li>
        ))}
      </ul>
      <p class="legend-note">{t('status.synthetic')}</p>
    </aside>
  );
}
