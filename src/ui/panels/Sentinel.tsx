// Ask Sentinel: questions about the season and the person, answered from the twin.
// With the local server and Claude credentials, Claude answers from the same grounded context;
// otherwise the offline explainer does. Either way the answer says what it rests on.

import { useEffect, useRef, useState } from 'preact/hooks';
import { t } from '../../i18n/i18n';
import { lang, llmAvailable, panel } from '../../state/store';
import { buildContext } from '../../sentinel/context';
import { answerOffline, type Answer } from '../../sentinel/offline';
import { serverInfo } from '../../sentinel/server';
import { forkDraft } from './forkDraft';

interface Turn {
  q: string;
  a: Answer | null;
  via: 'offline' | 'claude';
  error?: string;
}

const SUGGESTIONS = ['sentinel.q.why', 'sentinel.q.person', 'sentinel.q.observed'];

async function askClaude(question: string): Promise<Answer> {
  const ctx = buildContext();
  const r = await fetch('./api/ask', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question, lang: lang.value, context: ctx }),
  });
  const j = (await r.json()) as { answer?: string | null; refused?: boolean; error?: string; model?: string };
  if (!r.ok || j.error) throw new Error(j.error ?? String(r.status));
  if (j.refused || !j.answer) throw new Error('refused');
  return { text: j.answer, basis: [j.model ?? serverInfo.value?.model ?? 'Claude'] };
}

export function SentinelPanel() {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    list.current?.lastElementChild?.scrollIntoView({ block: 'nearest' });
  }, [turns.length, busy]);

  async function send(question: string) {
    const text = question.trim();
    if (!text || busy) return;
    setQ('');
    const ctx = buildContext();
    if (!ctx) return;
    if (!llmAvailable.value) {
      setTurns((x) => [...x, { q: text, a: answerOffline(text, ctx, lang.value), via: 'offline' }]);
      return;
    }
    setBusy(true);
    try {
      const a = await askClaude(text);
      setTurns((x) => [...x, { q: text, a, via: 'claude' }]);
    } catch {
      // Network, credentials or a declined request: the offline explainer still answers.
      setTurns((x) => [...x, { q: text, a: answerOffline(text, ctx, lang.value), via: 'offline', error: t('sentinel.fellBack') }]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="sentinel">
      <p class="lede">{llmAvailable.value ? t('sentinel.online') : t('sentinel.offline')}</p>
      <ol class="turns" ref={list}>
        {turns.map((x, i) => (
          <li key={i}>
            <p class="q">{x.q}</p>
            {x.a && (
              <div class="a" dir="auto">
                {x.a.text.split('\n').filter(Boolean).map((p, j) => (
                  <p key={j}>{p}</p>
                ))}
                {x.error && <p class="hint">{x.error}</p>}
                {x.a.basis.length > 0 && (
                  <p class="basis">
                    {t('sentinel.sources')}: {x.a.basis.join(', ')}
                  </p>
                )}
                {x.a.suggest && (
                  <button
                    type="button"
                    class="quiet"
                    onClick={() => {
                      forkDraft.value = x.a!.suggest!;
                      panel.value = 'whatif';
                    }}
                  >
                    {t('sentinel.suggest')}: {x.a.suggest.label}
                  </button>
                )}
              </div>
            )}
          </li>
        ))}
        {busy && <li class="thinking" aria-live="polite">{t('sentinel.thinking')}</li>}
      </ol>
      {turns.length === 0 && (
        <div class="chips">
          {SUGGESTIONS.map((k) => (
            <button key={k} type="button" class="chip" onClick={() => send(t(k))}>
              {t(k)}
            </button>
          ))}
        </div>
      )}
      <form
        class="ask"
        onSubmit={(e) => {
          e.preventDefault();
          void send(q);
        }}
      >
        <textarea
          rows={2}
          dir="auto"
          value={q}
          placeholder={t('sentinel.placeholder')}
          aria-label={t('panel.sentinel')}
          onInput={(e) => setQ((e.target as HTMLTextAreaElement).value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void send(q);
            }
          }}
        />
        <button type="submit" class="primary" disabled={busy || !q.trim()}>
          {t('sentinel.send')}
        </button>
      </form>
    </div>
  );
}
