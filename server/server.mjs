// Local server for presenting Sentinel: serves the built app from dist/, answers "Ask Sentinel"
// questions through Claude when a key is configured, and runs the audience vote for phones on
// the same network. Everything else in the app works without this server.
//
//   npm run build && npm run demo            (PORT=8080 by default)
//   ANTHROPIC_API_KEY=... npm run demo       (or sign in once with `ant auth login`)
//   AUDIENCE=off npm run demo                (no phone voting)
//
// The key stays on this machine: the browser never sees it, it only talks to this server.

import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { homedir, networkInterfaces } from 'node:os';
import { extname, join, normalize, resolve } from 'node:path';
import { WebSocketServer } from 'ws';
import Anthropic from '@anthropic-ai/sdk';

const ROOT = resolve(new URL('..', import.meta.url).pathname, 'dist');
const PORT = Number(process.env.PORT ?? 8080);
const AUDIENCE = process.env.AUDIENCE !== 'off';
const MODEL = process.env.SENTINEL_MODEL ?? 'claude-opus-5-5';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.glb': 'model/gltf-binary',
  '.ktx2': 'image/ktx2',
  '.hdr': 'application/octet-stream',
  '.bin': 'application/octet-stream',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.geojson': 'application/geo+json',
};

// Credentials: an API key in the environment, or a profile from `ant auth login`.
const hasCredentials = () =>
  Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || existsSync(join(homedir(), '.config', 'anthropic')));
let client = null;
const claude = () => (client ??= new Anthropic());

const SYSTEM = `You are Sentinel, the explainer inside a One Health digital twin of West Nile virus in the lower Medjerda valley and the Tunis lagoons, with a nervous system twin of one simulated person.
Answer the question only from the twin context given in the user message. It holds the simulated season, its weekly curve, its events, the parameters with their status (CITED, DATA, ASSUMED, CALIBRATED, DERIVED) and the state of the person the body view follows.
Rules:
- If the context does not contain the answer, say so plainly and say what in the twin would answer it.
- Name the parameter keys or events your answer rests on, and say when a value is ASSUMED rather than cited.
- The people in the twin are synthetic. Never present the simulation as a forecast for real patients, and give no medical advice.
- Keep it short: two to five sentences, plain words. No em dashes. No markdown headings.
- If an intervention could change the outcome, end with one line that starts "Try in a fork:" and names it.
- Reply in the language code given as lang (en, fr or ar).`;

// Simple per-address rate limit for the paid endpoint.
const asks = new Map();
function allowAsk(ip) {
  const now = Date.now();
  const list = (asks.get(ip) ?? []).filter((t) => now - t < 60_000);
  if (list.length >= 8) return false;
  list.push(now);
  asks.set(ip, list);
  return true;
}

function readBody(req, limit = 96_000) {
  return new Promise((ok, fail) => {
    let size = 0;
    const parts = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        fail(new Error('too large'));
        req.destroy();
      } else parts.push(c);
    });
    req.on('end', () => ok(Buffer.concat(parts).toString('utf8')));
    req.on('error', fail);
  });
}

const json = (res, code, obj) => {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
};

async function ask(req, res) {
  const ip = req.socket.remoteAddress ?? '';
  if (!hasCredentials()) return json(res, 503, { error: 'no-credentials' });
  if (!allowAsk(ip)) return json(res, 429, { error: 'rate-limited' });
  let body;
  try {
    body = JSON.parse(await readBody(req));
  } catch {
    return json(res, 400, { error: 'bad-request' });
  }
  const question = String(body.question ?? '').slice(0, 600).trim();
  if (!question) return json(res, 400, { error: 'empty' });
  const lang = ['en', 'fr', 'ar'].includes(body.lang) ? body.lang : 'en';
  const context = JSON.stringify(body.context ?? {}).slice(0, 60_000);
  try {
    const r = await claude().beta.messages.create({
      model: MODEL,
      max_tokens: 2000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low' },
      system: SYSTEM,
      messages: [{ role: 'user', content: `lang: ${lang}\n\nTwin context (JSON):\n${context}\n\nQuestion: ${question}` }],
    });
    if (r.stop_reason === 'refusal') return json(res, 200, { answer: null, refused: true, model: r.model });
    const text = r.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
    return json(res, 200, { answer: text, model: r.model });
  } catch (e) {
    const status = e instanceof Anthropic.RateLimitError ? 429 : e instanceof Anthropic.AuthenticationError ? 401 : 502;
    console.error('ask failed:', e?.status ?? '', e?.message ?? e);
    return json(res, status, { error: status === 401 ? 'credentials' : status === 429 ? 'rate-limited' : 'upstream' });
  }
}

function lanAddress() {
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) return a.address;
  }
  return 'localhost';
}

function serveFile(req, res) {
  const url = decodeURIComponent((req.url ?? '/').split('?')[0]);
  let file = normalize(join(ROOT, url));
  if (!file.startsWith(ROOT)) {
    res.writeHead(403).end();
    return;
  }
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
  if (!existsSync(file)) {
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
    return;
  }
  const ext = extname(file).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] ?? 'application/octet-stream',
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
  });
  createReadStream(file).pipe(res);
}

const server = createServer((req, res) => {
  const path = (req.url ?? '/').split('?')[0];
  if (path === '/api/health') {
    return json(res, 200, { llm: hasCredentials(), model: MODEL, audience: AUDIENCE, join: `http://${lanAddress()}:${PORT}/phone.html` });
  }
  if (path === '/api/ask' && req.method === 'POST') return void ask(req, res);
  if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'method' });
  serveFile(req, res);
});

// Audience vote. The presenter's screen opens a round with a short list of what-ifs; phones on
// the same network see the list and vote once per round. The presenter closes the round (or turns
// voting off entirely, the kill switch) and the result goes to the presenter's screen only.
if (AUDIENCE) {
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });
  let round = null; // { id, options: [{id,label}], votes: Map<clientId, optionId>, open }
  let killed = false;
  const presenters = new Set();
  const phones = new Set();
  const tally = () => {
    const counts = Object.fromEntries((round?.options ?? []).map((o) => [o.id, 0]));
    for (const v of round?.votes.values() ?? []) if (v in counts) counts[v]++;
    return counts;
  };
  const send = (ws, msg) => ws.readyState === 1 && ws.send(JSON.stringify(msg));
  const toPhones = (msg) => phones.forEach((p) => send(p, msg));
  const toPresenters = (msg) => presenters.forEach((p) => send(p, msg));
  const roundMsg = () => ({ type: 'round', round: round && round.open && !killed ? { id: round.id, options: round.options } : null });

  wss.on('connection', (ws, req) => {
    let role = null;
    let clientId = null;
    let lastMsg = 0;
    ws.on('message', (raw) => {
      const now = Date.now();
      if (now - lastMsg < 250) return; // flood guard
      lastMsg = now;
      let m;
      try {
        m = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (m.type === 'hello') {
        // Only a screen on this machine may present.
        const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '');
        role = m.role === 'presenter' && local ? 'presenter' : 'phone';
        clientId = String(m.clientId ?? '').slice(0, 64) || Math.random().toString(36).slice(2);
        (role === 'presenter' ? presenters : phones).add(ws);
        send(ws, { type: 'welcome', role, killed });
        send(ws, roundMsg());
        if (role === 'presenter') send(ws, { type: 'tally', counts: tally(), phones: phones.size, open: Boolean(round?.open && !killed) });
        else toPresenters({ type: 'tally', counts: tally(), phones: phones.size, open: Boolean(round?.open && !killed) });
        return;
      }
      if (role === 'presenter') {
        if (m.type === 'open' && Array.isArray(m.options)) {
          killed = false;
          const options = m.options.slice(0, 6).map((o) => ({ id: String(o.id).slice(0, 32), label: String(o.label).slice(0, 80) }));
          round = { id: Date.now().toString(36), options, votes: new Map(), open: true };
          toPhones(roundMsg());
        } else if (m.type === 'close' && round) {
          round.open = false;
          toPhones({ type: 'closed', counts: tally() });
        } else if (m.type === 'kill') {
          killed = true;
          if (round) round.open = false;
          toPhones({ type: 'killed' });
        }
        toPresenters({ type: 'tally', counts: tally(), phones: phones.size, open: Boolean(round?.open && !killed) });
        return;
      }
      if (role === 'phone' && m.type === 'vote' && round?.open && !killed) {
        if (!round.options.some((o) => o.id === m.option) || round.votes.has(clientId)) return;
        round.votes.set(clientId, m.option);
        send(ws, { type: 'voted', option: m.option });
        toPresenters({ type: 'tally', counts: tally(), phones: phones.size, open: true });
      }
    });
    ws.on('close', () => {
      presenters.delete(ws);
      phones.delete(ws);
      toPresenters({ type: 'tally', counts: tally(), phones: phones.size, open: Boolean(round?.open && !killed) });
    });
  });
}

server.listen(PORT, '0.0.0.0', () => {
  if (!existsSync(join(ROOT, 'index.html'))) console.warn('dist/ is empty: run `npm run build` first.');
  console.log(`Sentinel on http://localhost:${PORT}  (phones: http://${lanAddress()}:${PORT}/phone.html)`);
  console.log(hasCredentials() ? `Ask Sentinel uses ${MODEL}.` : 'Ask Sentinel runs offline: no Claude credentials found (run `ant auth login` or set ANTHROPIC_API_KEY).');
  if (!AUDIENCE) console.log('Audience voting is off.');
});
