// Grid calibration of the outbreak model against the Tunisian West Nile record.
//   npx tsx scripts/calibrate.ts [--quick]
// Runs every combination of the free parameters (model spec section 10) over the
// target years on real weather, in parallel child processes, scores each against
// the regional targets in data/calibration/tunisia_wnv_cases.json and writes
// data/calibration/calibration_run.json. Method and results: docs/calibration.md.

import { readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { resolve } from 'node:path';
import { root, runAll, runSeasonProcess } from './runner';
const quick = process.argv.includes('--quick');

// Regional targets (Tunis, Ariana, Manouba, Ben Arous, Bizerte), read from the
// regionShareNote and quietYears of the calibration file. Outbreak years carry
// the published regional count; quiet years had zero cases nationally.
const cases = JSON.parse(readFileSync(resolve(root, 'data/calibration/tunisia_wnv_cases.json'), 'utf8'));
const OUTBREAK: Record<number, { cases: number; peakWeek: [number, number] }> = {
  2012: { cases: 6, peakWeek: [40, 40] },
  2018: { cases: 6, peakWeek: [39, 40] },
  2023: { cases: 3, peakWeek: [41, 41] },
};
const QUIET = (cases.quietYears as number[]).filter((y) => y >= 2005);
const YEARS = quick ? [2012, 2016, 2018] : [...Object.keys(OUTBREAK).map(Number), ...QUIET].sort();

// The first pass (100 to 10000 by half decades, prevalence 0.0005 to 0.01) put the optimum
// between 1000 and 3000; this is the refined grid around it.
const GRID = {
  'mosq.K0': quick ? [1000] : [700, 1000, 1500, 2000],
  'migration.prevalence': quick ? [0.002] : [0.001, 0.002, 0.004],
};
const SEEDS = quick ? [20180601] : [20180601, 7, 1234];

type Run = { key: string; year: number; seed: number; set: Record<string, number>; reported: number; peakWeek: number | null; infections: number; horses: number };

// Poisson log likelihood of the observed count, plus a Gaussian penalty (sd 3 weeks)
// on the week of peak onset in outbreak years. Larger is better.
function score(runs: Run[]) {
  let ll = 0;
  for (const r of runs) {
    const mu = Math.max(r.reported, 0.1);
    const o = OUTBREAK[r.year];
    const k = o ? o.cases : 0;
    ll += k * Math.log(mu) - mu - lgamma(k + 1);
    if (o) {
      const w = r.peakWeek ?? 0;
      const d = w < o.peakWeek[0] ? o.peakWeek[0] - w : w > o.peakWeek[1] ? w - o.peakWeek[1] : 0;
      ll -= (d * d) / (2 * 9);
    }
  }
  return ll;
}
function lgamma(n: number) {
  let s = 0;
  for (let i = 2; i < n; i++) s += Math.log(i);
  return s;
}

const combos: Record<string, number>[] = [{}];
for (const [k, vals] of Object.entries(GRID)) {
  const next: Record<string, number>[] = [];
  for (const c of combos) for (const v of vals) next.push({ ...c, [k]: v });
  combos.splice(0, combos.length, ...next);
}
const jobs = combos.flatMap((set) => YEARS.flatMap((year) => SEEDS.map((seed) => ({ set, year, seed }))));
console.log(`${combos.length} parameter sets x ${YEARS.length} years = ${jobs.length} runs on ${cpus().length} cores`);

const results: Run[] = await runAll(jobs, async (j) => {
  const r = await runSeasonProcess(j.year, j.set, j.seed);
  return { key: JSON.stringify(j.set), year: j.year, seed: j.seed, set: j.set, reported: r.reported, peakWeek: r.peakWeek, infections: r.infections, horses: r.horses };
});

const table = combos.map((set) => {
  const key = JSON.stringify(set);
  const runs = results.filter((r) => r.key === key).sort((a, b) => a.year - b.year || a.seed - b.seed);
  return { set, score: score(runs) / SEEDS.length, runs: runs.map(({ year, seed, reported, peakWeek, infections, horses }) => ({ year, seed, reported, peakWeek, infections, horses })) };
}).sort((a, b) => b.score - a.score);

for (const t of table) {
  console.log(t.score.toFixed(1).padStart(9), JSON.stringify(t.set), t.runs.map((r) => `${r.year}:${Math.round(r.reported)}@${r.peakWeek ?? '-'}`).join(' '));
}
writeFileSync(
  resolve(root, 'data/calibration/calibration_run.json'),
  JSON.stringify({ generated: new Date().toISOString().slice(0, 10), years: YEARS, grid: GRID, seeds: SEEDS, targets: { outbreak: OUTBREAK, quiet: QUIET }, best: table[0], table }, null, 1) + '\n',
);
console.log('Best:', JSON.stringify(table[0].set), 'score', table[0].score.toFixed(1));
