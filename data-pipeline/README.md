# Sentinel data pipeline

Reproducible Python pipeline that fetches, cleans, grids and caches every
dataset used by Sentinel (West Nile virus digital twin, lower Medjerda valley
and Tunis lagoon wetlands) and writes the compact data bundle that the browser
app loads from `public/data/`. After one full run everything works offline:
every raw download is cached in `data-pipeline/cache/` (gitignored), and every
step reads the cache first.

Rules followed: no fabricated data (gaps are null and reported), every source
recorded in `data/sources/datasets.json` with URL, licence, attribution and
retrieval date (2026-11-21), downloaded files are treated as data only (never
executed), remote cloud-optimised GeoTIFFs are read with windowed HTTP reads
where possible.

## How to run

Windows, Python 3.10 (`py`), no make:

```
cd data-pipeline
py -3.10 -m venv .venv
.venv\Scripts\python -m pip install --index-url https://pypi.org/simple -r requirements.txt
.venv\Scripts\python run_all.py            # every step in order
.venv\Scripts\python run_all.py 09 90 99    # selected steps
.venv\Scripts\python run_all.py --from 07   # from a step on
```

Linux or macOS: `make venv && make all` (the Makefile has one target per step).

A cold run needs about 1.5 hours, mostly the Open-Meteo step, which sleeps 75 s
between calls to stay inside the API's weighted rate limit, and about 2 GB of
downloads (ETOPO 466 MB, Copernicus DEM 90 MB, WorldPop 24 MB, Blue Marble
27 MB, Sentinel-2 and MODIS windows). A warm rerun takes a few minutes.

## Steps

| script | what it does | main outputs |
|---|---|---|
| `01_weather.py` | Open-Meteo archive API: daily tmean, tmin, tmax, RH from ERA5-Land, precipitation from ERA5 (ERA5-Land precipitation is null in the API), 2005 to the last complete day, 28 points on ERA5-Land land cells; NASA POWER cross-check for Tunis 2023 | `region/weather/<year>.json`, `region/weather/index.json` (with seasonal summaries) |
| `02_dem.py` | Copernicus DEM GLO-30 tiles N36/N37 x E009/E010, native-grid mosaic | layer `elevation`, `region/terrain/heightmap.png` (Terrarium, 2400 x 1600), `region/terrain/meta.json` |
| `03_landcover.py` | ESA WorldCover 2021 v200 window, per-cell class areas, open sea vs lagoons by connectivity, Natural Earth check | layers `lc_*`, `seaFrac`, `land`, `inlandWaterKm2` |
| `04_population.py` | WorldPop Global2 R2025A 2024 constrained 100 m, per-cell sums; governorate totals vs INS RGPH 2024 | layer `population`, `region/census_2024.json` |
| `05_livestock.py` | FAO GLW 4 (2015) horses, cattle, sheep, goats, area-resampled onto land | layers `horses`, `cattle`, `sheep`, `goats` |
| `06_ndvi.py` | MODIS MOD13Q1 v061 NDVI (ORNL service first; it failed, so Planetary Computer COGs), quality masked, monthly | layers `ndvi_m01`..`ndvi_m12` (2015-2024 climatology), `region/ndvi/<year>.json` |
| `07_osm.py` | Overpass: water, wetlands, rivers, coastline, protected areas, places, major roads; geoBoundaries governorates | `region/vector/*.geojson`, layer `governorate` |
| `08_village.py` | compares the three candidate villages, extracts OSM layers and a 5 m heightmap for the chosen 3 km box | `village/*.geojson`, `village/heightmap.png`, `village/meta.json` |
| `09_sentinel2.py` | Earth Search STAC: cloud-free full-coverage date, region true colour 4800 x 3200, spring image, village 10 m image and NDVI | `region/imagery/*`, `village/s2_village.jpg`, `village/ndvi_village.png` |
| `10_planet.py` | Blue Marble NG (July, topo and bathy), Black Marble 2016, clouds, Natural Earth land mask, ETOPO 2022 bump map, countries, GISTEMP seasonal anomalies | `planet/*` |
| `11_birds.py` | GBIF occurrence search: peridomestic and wetland birds in the bbox; monthly counts of 3 migrants on a 5 degree grid | layers `birdObs_peridomestic`, `birdObs_wetland`, `region/birds.json`, `planet/gbif_migrants.json` |
| `90_grid.py` | assembles `region/grid.json` from the cached layers (missing required layers become null with status MISSING) | `region/grid.json` |
| `95_quality.py` | data-quality report and sanity figures | `docs/data-quality.md`, `docs/research/figures/dq_*.png` |
| `99_manifest.py` | sizes and SHA-256 of every bundle file (run last) | `public/data/bundle.json` |

Helpers: `common.py` (paths, grid, cached HTTP, Overpass, layer store,
datasets.json registry, Terrarium encoding), `osm_geom.py` (Overpass geometry
to shapely and GeoJSON).

## Grid

96 x 80 cells, 0.0125 deg lon x 0.01 deg lat, bbox 9.40 to 10.60 E, 36.55 to
37.35 N, origin north-west, row-major, row 0 = north, `values[row * 96 + col]`.
Cell areas per row (WGS84 ellipsoid) are in `grid.json` `meta.cellAreaKm2`.
The grid is aligned with the WorldCover pixel grid (a cell is exactly 150 x 120
WorldCover pixels) and with the WorldPop grid (15 x 12 pixels), so those sums
are exact.

## Sources

All sources, licences and attributions are in `data/sources/datasets.json`.
Short list:

- Open-Meteo historical archive (CC BY 4.0), ERA5-Land and ERA5 (Copernicus); NASA POWER (cross-check only)
- Copernicus DEM GLO-30 (AWS open data)
- ESA WorldCover 10 m 2021 v200 (CC BY 4.0)
- WorldPop Global2 R2025A (CC BY 4.0); INS Tunisia RGPH 2024 census tables
- FAO GLW 4 2015 on Harvard Dataverse (CC0)
- MODIS MOD13Q1 v061 (NASA LP DAAC), via Microsoft Planetary Computer
- OpenStreetMap via Overpass (ODbL); geoBoundaries ADM1 (ODbL, derived from OSM)
- Sentinel-2 L2A via Element84 Earth Search (Copernicus Sentinel data terms)
- NASA Blue Marble NG, Black Marble, cloud composite (public domain); NOAA ETOPO 2022 (public domain); Natural Earth (public domain); NASA GISTEMP v4
- GBIF occurrence API (dataset licences CC BY, CC BY-NC, CC0; listed in `region/birds.json`)

## Village choice: Raoued

The three candidates in `region.json` were compared on a 3 km x 3 km box
centred on each candidate point (numbers from the 2026-11-21 OSM snapshot and
WorldCover 2021; full table in `village/meta.json` and `docs/data-quality.md`):

| candidate | OSM buildings | OSM farmland | WorldCover crop in box | inland water + wetland within 1 km | stables, barns, farmyards |
|---|---|---|---|---|---|
| Raoued | 1,425 | 3.0 km2 | 2.8 km2 | 1.21 km2 (Sebkhet Ariana margin) + 1.06 km2 of OSM water polygons | 3 |
| Kalaat el Andalous | 7 | 4.6 km2 | 4.3 km2 | 1.11 km2 | 40 (mostly landuse=farmyard) |
| Utique | 38 | 4.3 km2 | 5.9 km2 | 0.41 km2 | 0 |

Score = 0.30 buildings + 0.25 farmland + 0.25 water and wetland + 0.20
stables, each scaled by the best candidate: Raoued 0.71, Kalaat el Andalous
0.56, Utique 0.31.

Why Raoued: the village scale draws houses and synthetic people from real
footprints, and only Raoued has them mapped (1,425 building polygons; the
other two boxes have 7 and 38, although WorldCover shows 2.4 km2 of built-up
land around Kalaat el Andalous, so its buildings are simply unmapped in OSM).
Raoued also has the most standing water and wetland next to houses: the box
reaches the margin of Sebkhet Ariana, the salt marsh and lagoon that is a
classic Culex breeding and waterbird site, and it keeps a mix of irrigated
and rain-fed farmland on its west side, so it shows the peri-urban interface
(houses, gardens, farm plots, sebkha) where human West Nile exposure is
expected. Weaknesses, stated plainly: OSM building tags are all `yes` (no
house or stable type) and no levels or heights are tagged, and only 3 stable
or farmyard features are mapped (Kalaat el Andalous has 40 farmyards but
almost no buildings). Horse density for the village therefore comes from the
GLW 4 grid, not from mapped stables.

Village box: lon 10.168158 to 10.201842, lat 36.941484 to 36.968516 (3 km x 3 km
centred on 10.185 E, 36.955 N).

## Known gaps (see docs/data-quality.md section 13)

- ORNL DAAC MODIS web service returned HTTP 500; the same MOD13Q1 v061 product came from the Planetary Computer.
- MODIS composites for July to October 2025 are missing from the Planetary Computer; those months are null in `ndvi/2025.json`.
- Open-Meteo serves no ERA5-Land precipitation; ERA5 precipitation is used.
- The 8192 px Blue Marble cloud texture host (eoimages.gsfc.nasa.gov) timed out; the 2048 px version is shipped at native size.
- GBIF data come from the search API; a DOI-backed GBIF download needs an account.
