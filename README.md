# Sentinel

A One Health digital twin of West Nile virus in the Tunis region, from the bird migration over the planet down to one person's nervous system.

You can dive through five scales in one continuous camera move:

1. **Planet**: real global layers (relief, night lights, clouds) and the migrant bird flyways from GBIF records.
2. **Region**: the lower Medjerda, Ichkeul, Bizerte and the Tunis lagoons on a 1 km grid, where a mechanistic model runs mosquitoes, resident and migrant birds, horses and people on the real weather of each season.
3. **Village**: Raoued by the salt marsh, with every OpenStreetMap building, and the people and animals the model infects.
4. **Individual**: one person picked from the population, with their age, outcome and dates.
5. **Body**: that person's nervous system. A virtual brain on a human connectome, a live 19-channel EEG, a myelinated axon model and a virtual nerve conduction study, all driven by the infection the model gave them.

On top of that: what-if forks that run a second season on the same random numbers, Ask Sentinel (an explainer that cites the twin's data, with Claude when a server is running and a rule-based fallback when not), a model card that lists where every number comes from, phone voting for an audience, a guided demo and a kiosk mode. The interface is in English, French and Arabic.

## Run it

You need Node 20 or newer.

```
npm install
npm run build
npm run demo
```

Then open http://localhost:8080. The build is a static folder (`dist/`) that also works offline without the server; the server adds Claude for Ask Sentinel and the phone voting page.

To let Ask Sentinel use Claude, sign in once before `npm run demo`:

```
ant auth login   # or set ANTHROPIC_API_KEY
```

For development with hot reload, `npm run dev`.

## Keys

Space plays or pauses the season, 1 to 5 jump to a scale, D starts the guided tour, F opens what-if, E the NeuroLab, A Ask Sentinel, L the map layers, M the model card, P presenter mode, Esc closes a panel. Open the page with `?mode=kiosk` for an unattended screen: after 90 seconds without input it resets itself and loops a one minute tour.

## Checks

```
npm run check        # no em dashes, every number has a source, types, tests
npx tsx scripts/calibrate.ts
npx tsx scripts/backtest.ts
```

## Where things are

- `src/sim`: the outbreak model and the within-host model. Contract in `docs/model-spec.md`.
- `src/neuro`: the nervous system twin. Notes in `docs/nervous-system-twin.md`.
- `src/scales`, `src/render`: the five views and the zoom spine. See `docs/architecture.md`.
- `data/parameters.json`, `data/neuro-parameters.json`: every parameter with its status and source.
- `data/calibration`: the Tunisian case record, the calibration runs and the backtest. See `docs/calibration.md`.
- `data-pipeline`: the Python scripts that build the data bundle from public sources.
- `SOURCES.md`, `ASSETS.md`: datasets, references and 3D assets with their licences.
