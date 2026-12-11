// Map overlays: one at a time, each with its ramp and what it shows.

import { t } from '../../i18n/i18n';
import { layer, type LayerId } from '../../state/store';
import { LAYER_RAMP, RAMPS } from '../palette';

const LAYERS: LayerId[] = ['mosquito', 'infectiousMosquito', 'birdInfection', 'humanCases', 'horseInfection', 'suitability', 'habitat', 'population', 'ndvi', 'none'];

function swatch(id: LayerId): string {
  const r = LAYER_RAMP[id];
  if (!r) return 'transparent';
  const stops = RAMPS[r].map(([x, c, a]) => {
    const n = parseInt(c.slice(1), 16);
    return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${Math.max(a, 0.08)}) ${Math.round(x * 100)}%`;
  });
  return `linear-gradient(90deg, ${stops.join(', ')})`;
}

export function LayersPanel() {
  return (
    <div class="layers" role="radiogroup" aria-label={t('panel.layers')}>
      {LAYERS.map((id) => (
        <label key={id} class={`layer-opt${layer.value === id ? ' on' : ''}`}>
          <input type="radio" name="layer" checked={layer.value === id} onChange={() => (layer.value = id)} />
          <span class="ramp" style={{ background: swatch(id) }} aria-hidden="true" />
          <span class="layer-text">
            <span class="layer-name">{t(`layer.${id}`)}</span>
            <span class="hint">{t(`layer.${id}.help`)}</span>
          </span>
        </label>
      ))}
    </div>
  );
}
