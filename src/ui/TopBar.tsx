import { t, applyLanguage } from '../i18n/i18n';
import { lang, llmAvailable, online, panel, theme, quality, autoQuality, fps, type Panel, type Theme, type Lang, type Quality } from '../state/store';

const NAV: Panel[] = ['whatif', 'neurolab', 'sentinel', 'layers', 'about', 'modelcard'];

export function TopBar() {
  return (
    <header class="topbar">
      <div class="brand">
        <span class="wordmark">{t('app.name')}</span>
        <span class="place">{t('app.region')}</span>
      </div>
      <nav class="topnav" aria-label="Panels">
        {NAV.map((p) => (
          <button
            key={p}
            type="button"
            class={panel.value === p ? 'on' : ''}
            aria-pressed={panel.value === p}
            onClick={() => (panel.value = panel.value === p ? 'none' : p)}
          >
            {t(`panel.${p}`)}
          </button>
        ))}
      </nav>
      <div class="status">
        <span class={`net ${online.value ? 'up' : 'down'}`} title={llmAvailable.value ? t('sentinel.online') : t('sentinel.offline')}>
          <i aria-hidden="true" />
          {online.value ? t('status.online') : t('status.offline')}
        </span>
        <select aria-label="Language" value={lang.value} onChange={(e) => applyLanguage((e.target as HTMLSelectElement).value as Lang)}>
          <option value="en">English</option>
          <option value="fr">Français</option>
          <option value="ar">العربية</option>
        </select>
        <select aria-label={t('theme.label')} value={theme.value} onChange={(e) => (theme.value = (e.target as HTMLSelectElement).value as Theme)}>
          <option value="night">{t('theme.night')}</option>
          <option value="bright">{t('theme.bright')}</option>
          <option value="contrast">{t('theme.contrast')}</option>
        </select>
        <select
          aria-label={t('quality.label')}
          title={`${Math.round(fps.value)} fps`}
          value={autoQuality.value ? 'auto' : quality.value}
          onChange={(e) => {
            const v = (e.target as HTMLSelectElement).value;
            if (v === 'auto') autoQuality.value = true;
            else {
              autoQuality.value = false;
              quality.value = v as Quality;
            }
          }}
        >
          <option value="auto">{t('quality.auto')}</option>
          <option value="ultra">{t('quality.ultra')}</option>
          <option value="high">{t('quality.high')}</option>
          <option value="medium">{t('quality.medium')}</option>
          <option value="low">{t('quality.low')}</option>
        </select>
        <button
          type="button"
          class="icon"
          title={t('panel.health')}
          aria-label={t('panel.health')}
          onClick={() => (panel.value = panel.value === 'health' ? 'none' : 'health')}
        >
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
            <path d="M1 8h3l2-5l4 10l2-5h3" fill="none" stroke="currentColor" stroke-width="1.5" />
          </svg>
        </button>
      </div>
    </header>
  );
}
