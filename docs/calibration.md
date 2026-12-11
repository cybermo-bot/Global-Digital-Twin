# Calibration of the outbreak model

This note covers how the three free parameters of the West Nile model were fitted, what the fit reproduces and what it does not. It answers target list (a) to (d) of model spec section 10.

## What the model is compared against

All targets come from `data/calibration/tunisia_wnv_cases.json`, which records every number with its source.

The model covers the Sentinel region only (Tunis, Ariana, Manouba, Ben Arous and the part of Bizerte inside the bounding box), while Tunisian counts are national. The region has never been the centre of a Tunisian epidemic, so national totals are the wrong target. The regional counts that do exist are small:

| Season | Regional cases | National cases | Peak of onsets |
|---|---|---|---|
| 2012 | 6 (all Bizerte) | 98 | ISO week 40 |
| 2018 | 6 (Tunis 3, Bizerte 3, confirmed only) | 114 | weeks 39 to 40 |
| 2023 | 3 (Ben Arous, probable) | 20 | week 41 |

Seven seasons had zero cases nationally while surveillance was running: 2005, 2006, 2008, 2009, 2016, 2017 and 2021.

The equine target (d) could not be used. No equine serology file with a regional breakdown was found, so the horse output is unchecked.

## Method

`scripts/calibrate.ts` runs a grid over `mosq.K0` and `bird.migration.prevalence` on the real weather of each target year, with three random seeds per point, in parallel child processes. `bird.migration.agentWeight` and `bird.migration.passagePerSeason` stayed at their first values, because only the product of the three migration parameters sets the number of infectious arrivals and the grid cannot tell them apart.

Each parameter set gets a score: the Poisson log likelihood of the observed regional count in each year (zero in quiet years), averaged over seeds, minus a Gaussian penalty with a standard deviation of three weeks on the distance between the model's peak week and the observed peak week in outbreak years. Model cases are counted by date of onset, the same way the bulletins count them.

The first pass covered K0 from 100 to 10,000 in half decades and prevalence from 0.0005 to 0.01. The second pass refined the grid around the best region. Every run is stored in `data/calibration/calibration_run.json`.

## Result

The best point is K0 = 1000 and prevalence = 0.002, now the values in `data/parameters.json`. Prevalence 0.004 scores almost as well. K0 of 700 or 1500 scores much worse, and K0 of 3000 or more gives hundreds to thousands of regional cases every year.

The first guess, K0 = 5,000,000 with prevalence 0.01, gave about 27,000 reported regional cases in 2018 with a peak in May. The calibrated model gives a few to about fifteen cases a season, with most peaks between weeks 33 and 44.

`scripts/backtest.ts` runs every season from 2005 to 2025 with the calibrated values (three seeds each) and writes `data/calibration/backtest.json`. Mean reported regional cases per season:

| Group | Model mean | Observed |
|---|---|---|
| Outbreak years 2012, 2018, 2023 | 4.6 | 5 |
| Quiet years | 5.9 | 0 |
| Other years with a national count | 3.2 | not published for the region |

## What this means

Three things are right after calibration: the size of a regional season (single digits to low tens, against 3 to 6 observed), the timing (late summer and autumn rather than spring) and the long tail into November.

One thing is not: the model does not tell outbreak years from quiet years. Quiet years get as many cases as outbreak years. On regional weather alone the model finds no reason why 2018 should differ from 2017. This matches what the 2012 and 2018 bulletins describe, where epidemics started in the Sahel and the south and reached the north late, so the cause of a Tunisian outbreak year probably lies outside the region (virus pressure from the south, from migrants on a particular flyway, or from the rest of the Mediterranean). A regional model cannot see it, and the honest use of the twin is to compare scenarios within one season, not to forecast whether a season will happen.

The calibrated K0 is an effective scale and not a field density. 1000 larvae per km2 of habitat is about one larva per 1000 m2, far below anything measured in Culex breeding sites. The fit is saying that something else in the chain from habitat to bites on birds is overstated (habitat area from the land cover masks, the share of bites taken on birds, bird density or vector competence for the local strain) and K0 is absorbing it. Fixing that properly needs field data the project does not have: trap counts for Culex pipiens in the region.

With so few cases, individual seeds vary a lot. The default seed of the app gives 4 reported cases in 2018, other seeds give 14 and 16. Treat any single run as one possible season.

## How to rerun

```
npx tsx scripts/calibrate.ts     # about 5 minutes on 4 cores
npx tsx scripts/backtest.ts      # about 1 minute
```

`npx tsx scripts/calibrate.ts --quick` runs a three-year smoke test.
