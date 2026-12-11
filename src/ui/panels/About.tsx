// About: what the twin is, how real each scale is, and how to drive it.

import { t } from '../../i18n/i18n';
import { panel, SCALES, SCALE_TIER } from '../../state/store';
import { Section } from './common';

export function AboutPanel() {
  return (
    <div class="about">
      <p class="lede">{t('about.lede')}</p>
      <p>{t('about.what')}</p>
      <Section title={t('about.scales')}>
        <ul class="plain">
          {SCALES.map((s) => (
            <li key={s}>
              <span class={`tier tier-${SCALE_TIER[s]}`}>{t(`tier.${SCALE_TIER[s]}`)}</span> <strong>{t(`scale.${s}`)}</strong>. {t(`about.scale.${s}`)}
            </li>
          ))}
        </ul>
      </Section>
      <Section title={t('about.nervous')}>
        <p>{t('about.nervous.text')}</p>
      </Section>
      <Section title={t('about.honest')}>
        <p>{t('about.honest.text')}</p>
      </Section>
      <Section title={t('about.keys')}>
        <ul class="plain keys">
          <li>
            <kbd>Space</kbd> {t('about.key.play')}
          </li>
          <li>
            <kbd>1</kbd>…<kbd>5</kbd> {t('about.key.scales')}
          </li>
          <li>
            <kbd>F</kbd> {t('panel.whatif')}, <kbd>E</kbd> {t('panel.neurolab')}, <kbd>A</kbd> {t('panel.sentinel')}, <kbd>L</kbd> {t('panel.layers')}, <kbd>M</kbd> {t('panel.modelcard')}
          </li>
          <li>
            <kbd>B</kbd> {t('theme.bright')}, <kbd>H</kbd> {t('theme.contrast')}, <kbd>P</kbd> {t('about.key.presenter')}
          </li>
          <li>
            <kbd>D</kbd> {t('about.key.demo')}
          </li>
          <li>
            <kbd>Esc</kbd> {t('panel.close')}
          </li>
        </ul>
      </Section>
      <div class="actions">
        <button type="button" onClick={() => (panel.value = 'modelcard')}>
          {t('panel.modelcard')}
        </button>
        <button type="button" onClick={() => (panel.value = 'credits')}>
          {t('panel.credits')}
        </button>
      </div>
    </div>
  );
}
