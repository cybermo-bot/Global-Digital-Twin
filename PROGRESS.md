# Progress

## Status: Phase 0 (setup and research) in progress, Phase 2 (simulation core) started. Paused at a usage limit on 2026-11-21.

## Done
- Repo scaffold, git init, Vite + TypeScript + Preact + three.js deps installed and pinned (package.json).
- docs/model-spec.md: full model contract, including parameter keys.
- data-pipeline/region.json: region bbox, 96 x 80 grid, landmarks, village candidates.
- Simulation core in src/sim/ (typechecks clean): rng.ts (seeded, common random numbers keyed by seed/cell/day/channel), traits.ts (Briere/quadratic thermal curves, photoperiod), types.ts, model.ts (daily season run: Culex stages with EIP, diapause, birds SEIR, migrant ABM, horses, humans with age-specific outcomes, surveillance, interventions, costs), migrants.ts, zones.ts, world.ts (grid.json to World), agents.ts (display agents rank-mapped to cell histories).
- tests/fixtures.ts (TEST-ONLY values).

## Stopped mid-way (partial output may exist on disk, check before redoing)
- Literature research agent: data/parameters.json, data/sources/literature.json, data/calibration/*, data/planet/*, docs/research/wnv-tunisia.md. It had CDC outcome numbers, a WOAH PDF and Badr 2025 in hand.
- Data pipeline agent: data-pipeline/* scripts, venv, cache; it was starting the weather step.
- Asset agent: assets/**, ASSETS.md, docs/research/asset-search.md; it was starting HDRI downloads.

## Next, in order
1. Inspect what the three agents left on disk; relaunch each with its original brief (see the conversation, or rewrite from model-spec.md) telling it to resume, not restart.
2. Write tests/model.test.ts (determinism, CRN, conservation, intervention direction, agent consistency), run `npm test`.
3. src/sim/params.ts (parameters.json to ModelParams), within-host model (Banerjee et al. 2016), worker.ts.
4. Phase 3 app: zoom spine (planet, region, village, individual, body) in one three.js renderer.
5. Then phases 4 to 7 per SENTINEL_PROMPT.md.
