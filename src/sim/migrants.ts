// Migrant birds: the true agent-based part of the model.
//
// Each agent is a "super-individual" standing for P.migration.agentWeight birds that stop
// over in the region during the spring or autumn passage. Agents arrive on a day drawn from
// the passage window, land in a wetland stopover cell, move between neighbouring cells, may
// arrive already infectious (prevalence from the flyway), can be infected by local mosquitoes,
// and leave after their stopover. Their full daily history is stored so the renderer can show
// exactly where each one was on any day.

import { Channel, KeyedRng, hashKey } from './rng';
import type { ModelParams, World } from './types';

export const MigrantState = { Absent: 0, S: 1, E: 2, I: 3, R: 4, Dead: 6 } as const;

export class MigrantPool {
  readonly n: number;
  readonly arrive: Int32Array;
  readonly depart: Int32Array;
  readonly cell: Int32Array;
  readonly state: Uint8Array;
  readonly timer: Int16Array;
  readonly season: Uint8Array;
  /** History [day * n + agent]: cell index (or -1 when absent) and state. */
  readonly histCell: Int32Array;
  readonly histState: Uint8Array;
  readonly presentWeight: Float32Array;
  readonly infectiousWeight: Float32Array;
  presentCount = 0;
  infectiousCount = 0;
  private diedToday = 0;
  private seenInfectious = false;
  private readonly rng: KeyedRng;
  private readonly cdf: Float64Array;

  constructor(
    private readonly world: World,
    private readonly P: ModelParams,
    seed: number,
    private readonly stopW: Float32Array,
    nDays: number,
  ) {
    const nL = world.nLand;
    const perSeason = Math.max(0, Math.round(P.migration.passagePerSeason));
    this.n = perSeason * 2;
    this.arrive = new Int32Array(this.n);
    this.depart = new Int32Array(this.n);
    this.cell = new Int32Array(this.n);
    this.state = new Uint8Array(this.n);
    this.timer = new Int16Array(this.n);
    this.season = new Uint8Array(this.n);
    this.histCell = new Int32Array(this.n * nDays).fill(-1);
    this.histState = new Uint8Array(this.n * nDays);
    this.presentWeight = new Float32Array(nL);
    this.infectiousWeight = new Float32Array(nL);
    this.rng = new KeyedRng(hashKey(seed, 0x6d696772));

    // Stopover attraction CDF over land cells.
    this.cdf = new Float64Array(nL);
    let acc = 0;
    for (let c = 0; c < nL; c++) {
      acc += Math.max(0, stopW[c]);
      this.cdf[c] = acc;
    }
    if (acc <= 0) for (let c = 0; c < nL; c++) this.cdf[c] = c + 1;

    const windows = [
      [P.migration.springStart, P.migration.springEnd],
      [P.migration.autumnStart, P.migration.autumnEnd],
    ];
    for (let i = 0; i < this.n; i++) {
      const s = i < perSeason ? 0 : 1;
      const [a, b] = windows[s];
      const r = this.rng.at(i, 0, Channel.Migrants);
      // Symmetric triangular arrival distribution over the passage window (day of year to day index).
      const u = r.next();
      const v = r.next();
      const arriveDay = Math.round(a - 1 + ((u + v) / 2) * (b - a));
      const stay = Math.max(1, Math.round(r.exponential(P.migration.stopoverDays)));
      this.season[i] = s;
      this.arrive[i] = arriveDay;
      this.depart[i] = arriveDay + stay;
      this.cell[i] = this.sampleCell(r.next());
      if (r.next() < P.migration.prevalence) {
        this.state[i] = MigrantState.I;
        this.timer[i] = 1 + Math.floor(r.next() * Math.max(1, Math.round(P.bird.infectiousPeriod)));
      } else {
        this.state[i] = MigrantState.S;
      }
    }
  }

  private sampleCell(u: number): number {
    const total = this.cdf[this.cdf.length - 1];
    const x = u * total;
    let lo = 0;
    let hi = this.cdf.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.cdf[mid] < x) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  /** Arrivals, departures, movement and disease progression for day d. */
  step(d: number, _foi: Float32Array): void {
    void _foi;
    this.presentWeight.fill(0);
    this.infectiousWeight.fill(0);
    this.presentCount = 0;
    this.infectiousCount = 0;
    this.diedToday = 0;
    const w = this.P.migration.agentWeight;
    const nb = this.world.neighbours;
    const nDays = this.histState.length / Math.max(1, this.n);
    for (let i = 0; i < this.n; i++) {
      if (d < this.arrive[i] || d >= this.depart[i] || this.state[i] === MigrantState.Dead) continue;
      const r = this.rng.at(i, d + 1, Channel.Migrants);
      // Progression.
      if (d > this.arrive[i]) {
        if (this.state[i] === MigrantState.E) {
          this.timer[i]--;
          if (this.timer[i] <= 0) {
            this.state[i] = MigrantState.I;
            this.timer[i] = Math.max(1, Math.round(r.gamma(4, this.P.bird.infectiousPeriod / 4)));
          }
        } else if (this.state[i] === MigrantState.I) {
          this.timer[i]--;
          if (this.timer[i] <= 0) {
            if (r.next() < this.P.bird.wnvMortality) {
              this.state[i] = MigrantState.Dead;
              this.diedToday += w;
              if (d < nDays) {
                this.histCell[d * this.n + i] = this.cell[i];
                this.histState[d * this.n + i] = MigrantState.Dead;
              }
              continue;
            }
            this.state[i] = MigrantState.R;
          }
        }
        // Movement to a neighbouring cell, weighted by stopover attraction.
        if (r.next() < this.P.migration.moveProb) {
          const c = this.cell[i];
          let tot = 0;
          for (let j = 0; j < 8; j++) {
            const x = nb[c * 8 + j];
            if (x >= 0) tot += this.stopW[x] + 1e-3;
          }
          if (tot > 0) {
            let pick = r.next() * tot;
            for (let j = 0; j < 8; j++) {
              const x = nb[c * 8 + j];
              if (x < 0) continue;
              pick -= this.stopW[x] + 1e-3;
              if (pick <= 0) {
                this.cell[i] = x;
                break;
              }
            }
          }
        }
      }
      const c = this.cell[i];
      this.presentWeight[c] += w;
      this.presentCount++;
      if (this.state[i] === MigrantState.I) {
        this.infectiousWeight[c] += w;
        this.infectiousCount++;
      }
      if (d < nDays) {
        this.histCell[d * this.n + i] = c;
        this.histState[d * this.n + i] = this.state[i];
      }
    }
  }

  /** Local infection of susceptible migrants present today. */
  infect(d: number, foi: Float32Array): { infected: number; died: number; firstInfectious: boolean; firstCell: number } {
    let infected = 0;
    for (let i = 0; i < this.n; i++) {
      if (this.state[i] !== MigrantState.S || d < this.arrive[i] || d >= this.depart[i]) continue;
      const f = foi[this.cell[i]];
      if (!(f > 0)) continue;
      const r = this.rng.at(i, d + 1, Channel.Migrants + 1);
      if (r.next() < 1 - Math.exp(-f)) {
        this.state[i] = MigrantState.E;
        this.timer[i] = Math.max(1, Math.round(r.gamma(4, this.P.bird.latentPeriod / 4)));
        infected++;
      }
    }
    let firstInfectious = false;
    let firstCell = -1;
    if (!this.seenInfectious && this.infectiousCount > 0) {
      this.seenInfectious = true;
      firstInfectious = true;
      for (let i = 0; i < this.n; i++) {
        if (this.state[i] === MigrantState.I && d >= this.arrive[i] && d < this.depart[i]) {
          firstCell = this.cell[i];
          break;
        }
      }
    }
    return { infected, died: this.diedToday, firstInfectious, firstCell };
  }
}
