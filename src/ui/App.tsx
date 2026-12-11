import { useEffect } from 'preact/hooks';
import { t } from '../i18n/i18n';
import {
  bootError,
  bootMessage,
  bootProgress,
  mode,
  panel,
  playing,
  ready,
  theme,
  zoomTarget,
  day,
  baselineResult,
  layer,
} from '../state/store';
import { DepthGauge } from './DepthGauge';
import { Timeline } from './Timeline';
import { TopBar } from './TopBar';
import { SidePanel } from './SidePanel';
import { Legend } from './Legend';
import { Caption } from './Caption';
import { probeServer } from '../sentinel/server';
import { online } from '../state/store';
import { installTourControls } from './tour';

export function App() {
  // The optional local server: Claude for Ask Sentinel and phone voting. Checked again when the network returns.
  useEffect(() => {
    void probeServer();
    const up = () => {
      online.value = true;
      void probeServer();
    };
    const down = () => (online.value = false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);

  // Demo Mode, and the attract loop with a kiosk reset when the page is opened with ?mode=kiosk.
  useEffect(() => installTourControls(new URLSearchParams(location.search).get('mode') === 'kiosk'), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key >= '1' && e.key <= '5') zoomTarget.value = Number(e.key) - 1;
      else if (e.key === ' ') {
        e.preventDefault();
        playing.value = !playing.value;
      } else if (e.key === 'ArrowRight') day.value = Math.min((baselineResult.value?.nDays ?? 365) - 1, Math.floor(day.value) + 7);
      else if (e.key === 'ArrowLeft') day.value = Math.max(0, Math.floor(day.value) - 7);
      else if (e.key === 'ArrowUp') zoomTarget.value = Math.max(0, Math.round(zoomTarget.value) - 1);
      else if (e.key === 'ArrowDown') zoomTarget.value = Math.min(4, Math.round(zoomTarget.value) + 1);
      else if (e.key === 'f') panel.value = panel.value === 'whatif' ? 'none' : 'whatif';
      else if (e.key === 'a') panel.value = panel.value === 'sentinel' ? 'none' : 'sentinel';
      else if (e.key === 'i') panel.value = panel.value === 'inspect' ? 'none' : 'inspect';
      else if (e.key === 'l') panel.value = panel.value === 'layers' ? 'none' : 'layers';
      else if (e.key === 'e') panel.value = panel.value === 'neurolab' ? 'none' : 'neurolab';
      else if (e.key === 'm') panel.value = panel.value === 'modelcard' ? 'none' : 'modelcard';
      else if (e.key === 'b') theme.value = theme.value === 'bright' ? 'night' : 'bright';
      else if (e.key === 'h') theme.value = theme.value === 'contrast' ? 'night' : 'contrast';
      else if (e.key === 'p') mode.value = mode.value === 'presenter' ? 'explore' : 'presenter';
      else if (e.key === 'Escape') panel.value = 'none';
      else if (e.key === 'n') layer.value = layer.value === 'none' ? 'mosquito' : 'none';
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (bootError.value) {
    return (
      <div class="boot" role="alert">
        <h1 class="wordmark">{t('app.name')}</h1>
        <p class="boot-msg">{t('boot.error')}</p>
        <pre class="boot-err">{bootError.value}</pre>
      </div>
    );
  }
  if (!ready.value) {
    return (
      <div class="boot" aria-live="polite">
        <h1 class="wordmark">{t('app.name')}</h1>
        <p class="boot-sub">{t('app.tagline')}</p>
        <div class="boot-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(bootProgress.value * 100)}>
          <span style={{ transform: `scaleX(${bootProgress.value})` }} />
        </div>
        <p class="boot-msg">{bootMessage.value ? t(bootMessage.value) : t('boot.loading')}</p>
      </div>
    );
  }
  return (
    <div class={`hud mode-${mode.value}`}>
      <TopBar />
      <DepthGauge />
      <Legend />
      <Caption />
      <SidePanel />
      <Timeline />
    </div>
  );
}
