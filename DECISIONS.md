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
