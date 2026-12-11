// Sentinel entry point: boot the data, the simulation worker, the renderer and the interface.

import '@fontsource-variable/readex-pro';
import '@fontsource-variable/markazi-text';
import './ui/tokens.css';
import './ui/app.css';
import { render } from 'preact';
import { App } from './ui/App';
import { boot } from './boot';
import { applyLanguage } from './i18n/i18n';
import { lang, theme, type Lang, type Theme } from './state/store';
import { effect } from '@preact/signals';

const params = new URLSearchParams(location.search);
const l = params.get('lang') as Lang | null;
if (l === 'en' || l === 'fr' || l === 'ar') applyLanguage(l);
else applyLanguage(lang.value);
const th = params.get('theme') as Theme | null;
if (th === 'night' || th === 'bright' || th === 'contrast') theme.value = th;
effect(() => {
  document.documentElement.dataset.theme = theme.value;
});

render(<App />, document.getElementById('app')!);
void boot(params);
