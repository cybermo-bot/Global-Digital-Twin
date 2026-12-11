// Phone voting page. Connects to the local server's /ws as a phone, shows the presenter's open
// round, sends one vote, and shows nothing else: no tallies, no other people's choices.

import '@fontsource-variable/readex-pro';
import '../ui/tokens.css';
import './phone.css';

type Lang = 'en' | 'fr' | 'ar';
const T: Record<Lang, Record<string, string>> = {
  en: {
    title: 'Sentinel',
    wait: 'Waiting for the presenter to open a vote.',
    ask: 'Which future should we run next?',
    thanks: 'Vote received. Watch the screen.',
    closed: 'The vote is closed. Watch the screen.',
    off: 'Voting is switched off.',
    lost: 'Connection lost. Reconnecting.',
    note: 'Nothing about you is collected. Your phone only sends the option you tap.',
  },
  fr: {
    title: 'Sentinel',
    wait: "En attente de l'ouverture du vote par le présentateur.",
    ask: 'Quel avenir simuler maintenant ?',
    thanks: "Vote reçu. Regardez l'écran.",
    closed: "Le vote est clos. Regardez l'écran.",
    off: 'Le vote est désactivé.',
    lost: 'Connexion perdue. Reconnexion.',
    note: "Aucune donnée vous concernant n'est collectée. Votre téléphone n'envoie que l'option choisie.",
  },
  ar: {
    title: 'سانتينل',
    wait: 'في انتظار أن يفتح المقدم التصويت.',
    ask: 'أي مستقبل نحاكي الآن؟',
    thanks: 'تم استلام صوتك. تابع الشاشة.',
    closed: 'أُغلق التصويت. تابع الشاشة.',
    off: 'التصويت متوقف.',
    lost: 'انقطع الاتصال. جارٍ إعادة الاتصال.',
    note: 'لا تُجمع أي بيانات عنك. هاتفك يرسل فقط الخيار الذي تختاره.',
  },
};

const pick = (navigator.language || 'en').slice(0, 2);
const lang: Lang = pick === 'fr' || pick === 'ar' ? pick : 'en';
document.documentElement.lang = lang;
document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
const t = (k: string) => T[lang][k] ?? T.en[k];

const root = document.getElementById('phone')!;
let clientId = localStorage.getItem('sentinel.voter');
if (!clientId) {
  clientId = crypto.getRandomValues(new Uint32Array(2)).join('-');
  localStorage.setItem('sentinel.voter', clientId);
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

function show(msg: string, options?: { id: string; label: string }[], ws?: WebSocket, roundId?: string) {
  root.replaceChildren();
  root.append(el('h1', 'wordmark', t('title')));
  if (!options) {
    root.append(el('p', 'msg', msg));
  } else {
    root.append(el('p', 'msg', msg));
    const voted = roundId && sessionStorage.getItem(`voted.${roundId}`);
    const list = el('div', 'opts');
    for (const o of options) {
      const b = el('button', voted === o.id ? 'opt on' : 'opt', o.label);
      b.type = 'button';
      b.disabled = Boolean(voted);
      b.onclick = () => {
        ws?.send(JSON.stringify({ type: 'vote', option: o.id }));
        if (roundId) sessionStorage.setItem(`voted.${roundId}`, o.id);
        show(t('thanks'));
      };
      list.append(b);
    }
    root.append(list);
  }
  root.append(el('p', 'note', t('note')));
}

function connect() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}/ws`);
  ws.onopen = () => ws.send(JSON.stringify({ type: 'hello', role: 'phone', clientId }));
  ws.onmessage = (ev) => {
    let m: { type: string; round?: { id: string; options: { id: string; label: string }[] } | null; killed?: boolean };
    try {
      m = JSON.parse(String(ev.data));
    } catch {
      return;
    }
    if (m.type === 'welcome' && m.killed) show(t('off'));
    else if (m.type === 'round') {
      if (m.round) {
        const done = sessionStorage.getItem(`voted.${m.round.id}`);
        if (done) show(t('thanks'));
        else show(t('ask'), m.round.options, ws, m.round.id);
      } else show(t('wait'));
    } else if (m.type === 'closed') show(t('closed'));
    else if (m.type === 'killed') show(t('off'));
  };
  ws.onclose = () => {
    show(t('lost'));
    setTimeout(connect, 2000);
  };
}

show(t('wait'));
connect();
