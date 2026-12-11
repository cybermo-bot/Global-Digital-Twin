# Decisions

- Region: kept the default (lower Medjerda, Ichkeul, Bizerte, Ghar el Melh, Tunis lagoons). To be revisited after the research brief compares it with the Sahel governorates.
- Pathogen: kept West Nile virus (pending research brief).
- Renderer: one three.js renderer for all five scales instead of MapLibre plus deck.gl, because a continuous camera dive and shared post-processing cannot cross separate canvases without visible cuts.
- Grid: 0.0125 x 0.01 degree cells (about 1.1 km), matching Culex daily dispersal distances.
- Randomness: draws keyed by hash(seed, cell, day, channel) so forks share common random numbers and differences come from the intervention, not noise.
- Infected compartments are integers with binomial transitions; susceptible pools are deterministic floats. This avoids fractional "ghost" infections spreading through dispersal.
- Migrant birds are true agents (super-individuals). Displayed humans, horses, resident birds and mosquitoes are rank-mapped samples of cell histories, so they always match the population model.
- Preact 10.x pinned over 11 for maturity. TypeScript 7.0.2, Vite 8.3.8.
- Large originals in assets/original are gitignored (sha256 and URLs go in the manifest) to keep the repository small.

## December 2026

- Nervous system twin: a Jansen and Rit neural mass network on the Hagmann 998-region connectome (the framework of The Virtual Brain), a 10-20 EEG forward model, a CRRSS myelinated axon, a bottom-up median nerve conduction study and a Balloon-Windkessel BOLD model. Each is a published, widely reused model, chosen so every part can be checked against the literature rather than invented.
- The connectome comes from tvb-data, distributed under GPL-3.0. It ships as a derived data file next to the app and is not linked into the code. If the project is ever distributed under a licence that conflicts with that, replace the file.
- The connectome is symmetrised (mean of both directions) and normalised by its largest weight. The 9 regions with no connection in the published matrix are kept and run on their own input.
- Inflammation slows synaptic kinetics with the area of each postsynaptic potential held constant, so it changes the rhythm without changing the total drive.
- Nerve impulses in the body view are drawn 200 times slower than real so they can be followed by eye. NeuroLab numbers use real speeds.
- The body always follows one display agent of the population model, so its outcome and dates never contradict the outbreak.
- Village display: OSM has no building heights here (0 of 1425), so heights are an ASSUMED seeded draw (55% one storey, 35% two, 10% three), wall colours are an ASSUMED mix of whitewash, sand render, concrete and hollow brick, road widths per OSM class are ASSUMED, and the sun is fixed at a late summer afternoon. All of it is display only.
- Calibration was done in TypeScript (scripts/calibrate.ts) rather than Python as the original brief suggested, so it runs the exact model the app runs instead of a reimplementation.
- The calibration fits regional case counts, not national ones, because the region has never been the centre of a Tunisian epidemic. Details and limits in docs/calibration.md.
- Ask Sentinel uses Claude through a small local server (server/server.mjs) so no key ever reaches the browser, and falls back to a rule-based explainer that answers from the same context when the server or the network is missing.
- The landing page is static and trilingual, and links to the app; it has no author line yet.
