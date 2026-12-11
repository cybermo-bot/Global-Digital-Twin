// System check: what the presenter needs to know before going on stage.

import { useEffect, useState } from 'preact/hooks';
import { fmtNum, t } from '../../i18n/i18n';
import { runtime } from '../../runtime';
import { autoQuality, fps, llmAvailable, online, quality } from '../../state/store';
import { probeServer, serverInfo } from '../../sentinel/server';
import { Row, Section } from './common';

function Ok({ ok, children }: { ok: boolean | null; children: preact.ComponentChildren }) {
  return <span class={ok === null ? 'chk' : ok ? 'chk ok' : 'chk bad'}>{children}</span>;
}

export function HealthPanel() {
  const [mem, setMem] = useState<number | null>(null);
  useEffect(() => {
    void probeServer();
    const m = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
    if (m) setMem(m.usedJSHeapSize);
  }, []);
  const gpu = runtime.engine?.gpuInfo;
  const integ = runtime.integrity;
  const info = serverInfo.value;
  const f = Math.round(fps.value);
  return (
    <div class="health">
      <p class="lede">{t('health.lede')}</p>
      <Section title={t('health.graphics')}>
        <Row label={t('health.gpu')}>{gpu ? gpu.renderer : t('health.unknown')}</Row>
        <Row label="WebGL 2">
          <Ok ok={gpu ? gpu.webgl2 : null}>{gpu?.webgl2 ? t('health.yes') : t('health.no')}</Ok>
        </Row>
        <Row label={t('health.fps')}>
          <Ok ok={f >= 50 ? true : f >= 30 ? null : false}>{f}</Ok>
        </Row>
        <Row label={t('quality.label')}>
          {t(`quality.${quality.value}`)}
          {autoQuality.value ? `, ${t('quality.auto').toLowerCase()}` : ''}
        </Row>
        {runtime.missingViews.length > 0 && (
          <Row label={t('health.views')}>
            <Ok ok={false}>{runtime.missingViews.join(', ')}</Ok>
          </Row>
        )}
      </Section>
      <Section title={t('health.data')}>
        <Row label={t('health.bundle')}>
          {integ ? (
            <Ok ok={integ.missing.length === 0 && integ.mismatched.length === 0}>
              {t('health.bundle.count', { ok: integ.ok, n: integ.checked })}
            </Ok>
          ) : (
            t('health.unknown')
          )}
        </Row>
        {integ && integ.missing.length + integ.mismatched.length > 0 && (
          <p class="hint">{[...integ.missing, ...integ.mismatched].slice(0, 6).join(', ')}</p>
        )}
        {integ && <Row label={t('health.size')}>{fmtNum(Math.round(integ.totalBytes / 1e6))} MB</Row>}
        <Row label={t('health.boot')}>{fmtNum(runtime.bootMs / 1000, 1)} s</Row>
        {mem !== null && <Row label={t('health.memory')}>{fmtNum(Math.round(mem / 1e6))} MB</Row>}
      </Section>
      <Section title={t('health.network')}>
        <Row label={t('health.online')}>
          <Ok ok={online.value}>{online.value ? t('health.yes') : t('health.no')}</Ok>
        </Row>
        <Row label={t('health.server')}>
          <Ok ok={info ? true : null}>{info ? t('health.yes') : t('health.no')}</Ok>
        </Row>
        <Row label={t('health.llm')}>
          <Ok ok={llmAvailable.value ? true : null}>{llmAvailable.value ? info?.model ?? 'Claude' : t('sentinel.offline')}</Ok>
        </Row>
        {info?.audience && <Row label={t('audience.title')}>{info.join}</Row>}
      </Section>
      <p class="hint">{t('health.offline')}</p>
    </div>
  );
}
