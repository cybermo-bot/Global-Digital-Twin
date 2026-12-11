import { useEffect, useRef } from 'preact/hooks';
import { t } from '../i18n/i18n';
import { panel, type Panel } from '../state/store';
import { WhatIfPanel } from './panels/WhatIf';
import { SentinelPanel } from './panels/Sentinel';
import { LayersPanel } from './panels/Layers';
import { InspectPanel } from './panels/Inspect';
import { AboutPanel } from './panels/About';
import { ModelCardPanel } from './panels/ModelCard';
import { CreditsPanel } from './panels/Credits';
import { HealthPanel } from './panels/Health';
import { NeuroLabPanel } from './panels/NeuroLab';

const TITLES: Record<Exclude<Panel, 'none'>, string> = {
  inspect: 'panel.inspect',
  whatif: 'whatif.title',
  sentinel: 'panel.sentinel',
  about: 'panel.about',
  modelcard: 'panel.modelcard',
  credits: 'panel.credits',
  health: 'panel.health',
  layers: 'panel.layers',
  neurolab: 'panel.neurolab',
};

export function SidePanel() {
  const p = panel.value;
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (p !== 'none') ref.current?.querySelector<HTMLElement>('h2')?.focus();
  }, [p]);
  if (p === 'none') return null;
  return (
    <aside class={`side side-${p}`} ref={ref} aria-labelledby="side-title">
      <header class="side-head">
        <h2 id="side-title" tabIndex={-1}>
          {t(TITLES[p])}
        </h2>
        <button type="button" class="close" aria-label={t('panel.close')} onClick={() => (panel.value = 'none')}>
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <path d="M3 3l10 10M13 3L3 13" stroke="currentColor" stroke-width="1.6" />
          </svg>
        </button>
      </header>
      <div class="side-body">
        {p === 'whatif' && <WhatIfPanel />}
        {p === 'sentinel' && <SentinelPanel />}
        {p === 'layers' && <LayersPanel />}
        {p === 'inspect' && <InspectPanel />}
        {p === 'about' && <AboutPanel />}
        {p === 'modelcard' && <ModelCardPanel />}
        {p === 'credits' && <CreditsPanel />}
        {p === 'health' && <HealthPanel />}
        {p === 'neurolab' && <NeuroLabPanel />}
      </div>
    </aside>
  );
}
