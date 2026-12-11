// The optional local server (server/server.mjs). The app never needs it: without it Ask Sentinel
// answers offline and there is no phone voting.

import { signal } from '@preact/signals';
import { llmAvailable } from '../state/store';

export interface ServerInfo {
  llm: boolean;
  model: string;
  audience: boolean;
  join: string;
}

export const serverInfo = signal<ServerInfo | null>(null);

export async function probeServer() {
  try {
    const r = await fetch('./api/health', { cache: 'no-store' });
    if (!r.ok) throw new Error();
    const j = (await r.json()) as ServerInfo;
    if (typeof j.llm !== 'boolean') throw new Error();
    serverInfo.value = j;
    llmAvailable.value = j.llm;
  } catch {
    serverInfo.value = null;
    llmAvailable.value = false;
  }
}
