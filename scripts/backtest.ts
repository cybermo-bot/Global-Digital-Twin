// Backtest the calibrated outbreak model on every season with weather, 2005 to 2025.
//   npx tsx scripts/backtest.ts
// Three seeds per year with the parameters as they stand in data/parameters.json. Compares the
// regional model against the national count, the regional count where one is published, and
// the quiet years. Writes data/calibration/backtest.json. Discussion: docs/calibration.md.

import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { root, runAll, runSeasonProcess } from './runner';

const cases = JSON.parse(readFileSync(resolve(root, 'data/calibration/tunisia_wnv_cases.json'), 'utf8'));
const REGIONAL: Record<number, number> = { 2012: 6, 2018: 6, 2023: 3 };
const quiet = new Set<number>(cases.quietYears);
const SEEDS = [20180601, 7, 1234];
const YEARS = Array.from({ length: 21 }, (_, i) => 2005 + i);

const jobs = YEARS.flatMap((year) => SEEDS.map((seed) => ({ year, seed })));
console.log(`${jobs.length} seasons`);
const out = await runAll(jobs, (j) => runSeasonProcess(j.year, {}, j.seed));

const rows = YEARS.map((year) => {
  const rs = out.filter((_, i) => jobs[i].year === year);
  const rep = rs.map((r) => r.reported);
  const mean = rep.reduce((a, b) => a + b, 0) / rep.length;
  const obs = cases.years.find((y: { year: number }) => y.year === year);
  const weeks = rs.map((r) => r.peakWeek).filter((w): w is number => w !== null);
  return {
    year,
    modelReportedMean: Math.round(mean * 10) / 10,
    modelReportedRange: [Math.min(...rep), Math.max(...rep)],
    modelPeakWeeks: weeks,
    modelInfectionsMean: Math.round(rs.reduce((a, r) => a + r.infections, 0) / rs.length),
    nationalReported: obs?.humanCasesReported ?? null,
    regionalReported: REGIONAL[year] ?? (quiet.has(year) ? 0 : null),
    kind: REGIONAL[year] !== undefined ? 'outbreak' : quiet.has(year) ? 'quiet' : obs?.humanCasesReported == null ? 'unknown' : 'other',
  };
});

console.log('year  kind      model mean [range]  peak weeks       regional  national');
for (const r of rows) {
  console.log(
    String(r.year),
    r.kind.padEnd(8),
    `${r.modelReportedMean} [${r.modelReportedRange.join('-')}]`.padStart(18),
    (r.modelPeakWeeks.join(',') || '-').padEnd(16),
    String(r.regionalReported ?? '?').padStart(8),
    String(r.nationalReported ?? '?').padStart(9),
  );
}
const mean = (k: string) => {
  const xs = rows.filter((r) => r.kind === k).map((r) => r.modelReportedMean);
  return xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
};
const summary = { outbreakYearsMean: mean('outbreak'), quietYearsMean: mean('quiet'), otherYearsMean: mean('other'), unknownYearsMean: mean('unknown') };
console.log(summary);
writeFileSync(resolve(root, 'data/calibration/backtest.json'), JSON.stringify({ generated: new Date().toISOString().slice(0, 10), seeds: SEEDS, summary, rows }, null, 1) + '\n');
