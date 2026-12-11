// Runs seasons in parallel child processes (one per core) through scripts/run-season.ts.
import { spawn } from 'node:child_process';
import { cpus } from 'node:os';
import { resolve } from 'node:path';

export const root = resolve(import.meta.dirname, '..');

export type SeasonOut = { reported: number; peakWeek: number | null; infections: number; neuro: number; horses: number; byGovernorate: Record<string, { reported: number }> };

export function runSeasonProcess(year: number, set: Record<string, number>, seed: number): Promise<SeasonOut> {
  const args = ['scripts/run-season.ts', String(year), '--json', '--seed', String(seed)];
  for (const [k, v] of Object.entries(set)) args.push('--set', `${k}=${v}`);
  return new Promise((ok, fail) => {
    const p = spawn(resolve(root, 'node_modules/.bin/tsx'), args, { cwd: root });
    let out = '';
    let err = '';
    p.stdout.on('data', (b) => (out += b));
    p.stderr.on('data', (b) => (err += b));
    p.on('close', (code) => {
      if (code !== 0) return fail(new Error(`season ${year} ${JSON.stringify(set)} seed ${seed} exited ${code}: ${err.slice(-400)}`));
      const s = JSON.parse(out).summary;
      ok({
        reported: s.humanReported,
        peakWeek: s.humanReported > 0 ? s.peakWeekReported : null,
        infections: s.humanInfections,
        neuro: s.humanNeuro ?? 0,
        horses: s.horseInfections,
        byGovernorate: s.byGovernorate ?? {},
      });
    });
  });
}

export async function runAll<J, R>(jobs: J[], fn: (j: J) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(jobs.length);
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const i = next++;
      out[i] = await fn(jobs[i]);
      process.stdout.write('.');
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, cpus().length) }, worker));
  process.stdout.write('\n');
  return out;
}
