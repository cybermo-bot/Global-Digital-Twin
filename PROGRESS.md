# Progress

## Status, 11 December 2026

All five scales, the nervous system twin, the panels, Ask Sentinel, phone voting, the guided tour, kiosk mode and the landing page are built on the branch `claude/nervous-system-twin`. The outbreak model is calibrated against the Tunisian record. `npm run check` and `npm run build` pass (54 tests). Nothing has been visually reviewed yet, because screenshots could not be taken from the build environment.

## Built

- **Outbreak model** (`src/sim`): Culex life cycle with thermal traits and diapause, resident and migrant birds, horses, people with age-specific outcomes, surveillance, interventions and costs, on real weather. Calibrated in `docs/calibration.md`.
- **Within-host model** (`src/sim/withinhost.ts`): blood and CNS virus, immune response and neuron loss for one person.
- **Nervous system twin** (`src/neuro`): virtual brain on the Hagmann connectome, EEG, myelinated axon, nerve conduction study, BOLD and functional connectivity. See `docs/nervous-system-twin.md`.
- **Views** (`src/scales`): planet with relief, night lights, clouds and migrant flows; region terrain with Sentinel-2 imagery and map layers; Raoued village with every OSM building; the individual; the body with the cortex, spinal cord, peripheral nerves and EEG electrodes.
- **Panels** (`src/ui/panels`): inspect, what-if with comparison and audience vote, map layers, Ask Sentinel, NeuroLab, model card with backtest and parameter search, credits, system health, about. English, French and Arabic.
- **Stage**: guided Demo Mode (D), presenter mode (P), attract loop and kiosk reset (`?mode=kiosk`), phone voting page, local server with the Claude proxy, landing page.
- **Provenance**: every parameter, dataset and asset has a source or an ASSUMED label, checked by `npm run check:sources`; `SOURCES.md`, `ASSETS.md` and the in-app credits are generated from the same files.

## Not done

See `CUT_LIST.md` for what the original brief asked for and is not built, and `HUMAN_TODO.md` for what needs a decision or a check from you.
