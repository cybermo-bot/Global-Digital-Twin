# Sentinel model specification

Version 0.1 (Phase 0). This page is the contract between the data pipeline, the literature parameters in `data/parameters.json` and the simulation core in `src/sim/`. Values are not written here on purpose: they live in `data/parameters.json`, each with a citation or an ASSUMED label.

## 1. System and scope

Pathogen: West Nile virus (WNV, lineages 1 and 2 both documented in the Mediterranean basin).
Amplification cycle: Culex pipiens s.l. mosquitoes and birds. Horses and humans are dead-end hosts: they get infected and can become ill but do not infect mosquitoes.
Region: lower Medjerda valley, Lake Ichkeul, Bizerte, Ghar el Melh, Sebkhet Ariana, Lake of Tunis and Sebkhet Sijoumi. Bounding box 9.40 to 10.60 E, 36.55 to 37.35 N (`data-pipeline/region.json`).
Grid: 96 x 80 cells of 0.0125 deg lon x 0.01 deg lat (about 1.1 km). Sea cells are masked.
Time step: one day. Season run: 1 January to 31 December of a chosen year, driven by that year's real daily weather.

## 2. Scales and tiers

| Scale | What it is | Tier |
|---|---|---|
| Planet | Real global layers: seasonal temperature anomaly, documented WNV presence, migratory flyways. Display only. Feeds the region with migrant arrival timing. | DATA-DRIVEN |
| Region | Coupled environment, vector, bird, horse and human model on the 1 km grid. | SIMULATED |
| Village | Same model, local cells, with sampled synthetic agents drawn from the cell states. | SIMULATED |
| Individual | One sampled agent with its own state history, identical to its cell's state. | SIMULATED |
| Body | Within-host viral and immune dynamics for one infected human agent, outcome taken from the population model draw. | ILLUSTRATIVE |

## 3. Environment layer (per cell i, day t)

- Air temperature: `T_i(t) = IDW(T_station(t)) + Gamma * (z_i - z_station_IDW) + dT_scenario`, Gamma = `env.lapseRate`.
- Rainfall: `R_i(t)` from the nearest weather points (IDW), multiplied by the scenario rain factor.
- Rolling rain: `R14_i(t)` = sum of the previous 14 days of rainfall (`env.rainWindowDays`).
- Photoperiod: astronomical day length from latitude and day of year (Forsythe et al. 1995 CBM model).
- Larval habitat: `H_i(t) = A_perm_i + env.rainHabitatGain * (R14_i(t) / env.rainRef) * A_temp_i`
  where `A_perm_i` is permanent water plus herbaceous wetland area in the cell (km2, ESA WorldCover and OSM) and `A_temp_i` is cropland plus irrigated plus built-up area that can hold temporary water (km2).
- NDVI (MODIS) is shown as a layer and modulates bird habitat suitability.

## 4. Vector layer: Culex pipiens, temperature-driven stage structure

State per cell: `M_aq` (aquatic immatures: eggs, larvae, pupae), adult females `A_S`, `A_E1..A_Ek` (Erlang k = `mosq.eipStages` latent stages), `A_I`.

Thermal traits (Shocket et al. 2020, eLife, Culex pipiens and WNV thermal performance curves):
- `a(T)` biting rate (1/day), `mosq.trait.a`
- `EFD(T)` eggs per female per day, `mosq.trait.EFD` (or eggs per gonotrophic cycle times a(T))
- `pEA(T)` egg to adult survival probability, `mosq.trait.pEA`
- `MDR(T)` immature development rate (1/day), `mosq.trait.MDR`
- `lf(T)` adult lifespan (days), `mosq.trait.lf`
- `bc(T)` or `b`, `c` vector competence, `mosq.trait.bc`
- `PDR(T)` virus development rate (1/day, EIP = 1/PDR), `mosq.trait.PDR`

Each trait uses the functional form given in the paper (Briere `c T (T - T0) sqrt(Tm - T)` or quadratic `-c (T - T0)(T - Tm)`), clipped to 0 outside (T0, Tm).

Diapause: activity `alpha(t)` goes from 1 to 0 when day length falls below `mosq.diapause.photoperiodIn` after the summer solstice, and returns to 1 after the spring equinox when day length exceeds `mosq.diapause.photoperiodOut` and the 7-day mean temperature exceeds `mosq.diapause.tempOut`. Diapausing females do not bite or lay eggs and die at `mosq.diapause.mortality`.

Daily update (rates converted to probabilities with `1 - exp(-rate)`):
```
O        = 0.5 * EFD(T) * alpha * (A_S + A_E + A_I)           eggs laid that produce females
dM_aq    = O * max(0, 1 - M_aq / K_i) - (MDR + mu_aq) * M_aq    mu_aq = -ln(pEA) * MDR
K_i      = mosq.K0 * H_i(t)
emerge   = MDR * M_aq
mu_A     = 1 / lf(T)  (active)   or mosq.diapause.mortality (diapausing)
infect   = a * alpha * sigma_B * c * I_B / N_B   (per susceptible female per day)
A_S     += emerge - (infect + mu_A) * A_S
A_E1..k progress at rate k * PDR(T)
A_I     += k * PDR * A_Ek - mu_A * A_I
```
`sigma_B` = fraction of Culex pipiens blood meals taken on birds, `mosq.hostFeeding.birdFraction`.
The 0.5 is the female sex ratio (`mosq.sexRatio`).

Spatial: each day a fraction `mosq.dispersal.dailyFraction` of adults moves to the 8 neighbour cells (land only).

## 5. Bird layer (reservoir)

State per cell: `S_B, E_B, I_B, R_B`, `N_B = S_B + E_B + I_B + R_B`.
- Baseline density `bird.density.*` per km2 by habitat, scaled by NDVI and wetland area.
- Births: seasonal pulse, `bird.breeding.*` (start, end, per capita fledglings per season). Natural mortality `bird.mortality.natural` balances the population over a year.
- Infection: `lambda_B = b * a * alpha * sigma_B * A_I / N_B`.
- `E_B -> I_B` at `1/bird.latentPeriod`, `I_B -> R_B` at `1/bird.infectiousPeriod`, WNV death fraction `bird.wnvMortality`.
- Spatial: `bird.dispersal.dailyFraction` to neighbours.
- Migrants (agent layer, real ABM): individual migrant bird agents arrive during the spring and autumn passages (`bird.migration.*`, timing from the Planet scale), with infection prevalence `bird.migration.prevalence`. Each agent represents `bird.migration.agentWeight` birds, moves between wetland stopover cells, contributes to mosquito infection while infectious, and can be infected locally. This is how virus enters the region each year.

## 6. Mammal dead-end hosts

Blood meals not taken on birds (`1 - sigma_B`) are split between humans, horses and other livestock in proportion to `w_h N_H`, `w_e N_E`, `w_l N_L` (`host.weight.*`).

Horses (`horse.*`): `S -> E -> I -> R`, vaccinated `V` (start of season, coverage times `horse.vaccine.efficacy`). Clinical neurological fraction `horse.pClinical`, case fatality `horse.cfrClinical`. Density from FAO Gridded Livestock of the World.

Humans (`human.*`): `S -> E -> (asymptomatic | fever | neuroinvasive) -> R or death`.
- Incubation `human.incubation`.
- Outcome probabilities `human.pFever`, `human.pNeuro` with an age gradient `human.neuroRiskByAge` over age bins `human.ageBins` (age structure `human.ageStructure`).
- Neuroinvasive cases are hospitalised for `human.neuro.lengthOfStay` days, case fatality `human.neuro.cfr`.
- Reported cases: neuroinvasive times `surv.reporting.neuro`, fever times `surv.reporting.fever`.
- Population from WorldPop. All human agents shown are synthetic.

Infection draws for hosts are binomial with a seeded generator (`seed` is part of every scenario), so a fork with the same seed is exactly reproducible.

## 7. Systems layer

- Surveillance: dead bird reports `surv.deadBird.findProb`, detection threshold `surv.deadBird.threshold`; human case detection after `surv.reporting.delayDays`. Detection day drives interventions that are set to "start on detection".
- Hospital capacity: `system.hospitalBedsPer1000` (World Bank), fraction of beds realistically available for WNV neuro cases `system.bedShareForOutbreak`.
- Veterinary capacity: `system.vetCapacityPerWeek`.
- Interventions, each with an explicit cited or ASSUMED effect:
  - Larviciding (Bti): extra aquatic mortality `intervention.larviciding.efficacy` per application, residual `intervention.larviciding.residualDays`.
  - Drainage: removes `intervention.drainage.habitatReduction` of permanent habitat in selected cells.
  - Bird surveillance: enables early detection from dead birds.
  - Horse vaccination: coverage times `horse.vaccine.efficacy`.
  - Public messaging: reduces human biting exposure by `intervention.messaging.biteReduction` after `intervention.messaging.delayDays`.
  - Climate what-if: temperature offset and rain multiplier.
- Cost proxies `cost.*` in labelled cost units (ASSUMED unless cited).

## 8. Agent layer and state consistency

1. Migrant birds are true agents (Section 5).
2. Display agents (humans, horses, resident birds, mosquitoes) are sampled per cell in proportion to population. Each has a seeded uniform rank `u`. In a cell with n agents of a species, the agents whose rank is lowest are the ones infected, in rank order, so that at any day the share of agents in each state equals the cell compartment shares (rounded). Progression and outcome for each agent use its own seeded draws from the same distributions as the population model. Scrubbing the timeline recomputes states from the stored daily cell history, so any agent viewed at week 31 is in its week 31 state.
3. The body scale takes the selected human agent's drawn outcome (asymptomatic, fever, neuroinvasive recovered, neuroinvasive died) and its infection day, and runs the within-host model in the parameter regime for that outcome. The within-host model never decides the outcome; it illustrates it.

## 9. Within-host model (ILLUSTRATIVE)

Target cell limited model with innate (interferon) and adaptive (antibody, cytotoxic) responses, after Banerjee et al. 2016 (J R Soc Interface, murine WNV) where possible, with CNS compartment for neuroinvasion. Parameters `wh.*`. Murine parameters are labelled as such; anything not in a source is ASSUMED.

## 10. Calibration and validation

- Free parameters: `mosq.K0`, `bird.migration.prevalence`, `bird.migration.agentWeight` (introduction pressure).
- Targets: (a) seasonality of human neuroinvasive cases in Tunisia (onset month distribution), (b) outbreak years versus quiet years over 2010 to 2025 driven by real weather, (c) magnitude of human cases in the region in documented outbreak years, (d) equine seroprevalence in northern Tunisia.
- Method and honest results: `docs/calibration.md`.

## 11. Known limits

Written into the in-app About and Model card screens. Includes: single mosquito species, no bird species structure, no vertical transmission, no human mobility (dead-end hosts make it second order), assumed intervention effects, surveillance data in Tunisia is sparse and mostly national.
