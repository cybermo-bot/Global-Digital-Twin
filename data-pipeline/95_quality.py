"""Step 95: docs/data-quality.md and sanity figures in docs/research/figures/.

Reads only the bundle, cache/work and the status notes written by the steps,
so it can be rerun offline at any time.
"""
import json
import math

import numpy as np
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from PIL import Image

from common import (BBOX, DOCS, FIGURES, NX, NY, PUBLIC, WORK, W, N, S, E, RETRIEVED, DATASETS_JSON, load_layer,
                    load_status, log, read_json, terrarium_decode, no_em_dash)

FIG = FIGURES
EXT = [W, E, S, N]


def fmt(v, d=1):
    if v is None or (isinstance(v, float) and not math.isfinite(v)):
        return "n/a"
    return f"{v:,.{d}f}"


def savefig(name):
    FIG.mkdir(parents=True, exist_ok=True)
    plt.savefig(FIG / name, dpi=110, bbox_inches="tight")
    plt.close()
    return f"research/figures/{name}"


def coast_lines():
    p = PUBLIC / "region" / "vector" / "coast.geojson"
    if not p.exists():
        return []
    out = []
    for f in read_json(p)["features"]:
        g = f["geometry"]
        parts = [g["coordinates"]] if g["type"] == "LineString" else g["coordinates"]
        out += [np.array(c) for c in parts]
    return out


def draw_coast(ax, color="k", lw=0.6):
    for c in coast_lines():
        ax.plot(c[:, 0], c[:, 1], color=color, lw=lw)


def fig_maps():
    figs = {}
    land = load_layer("land")
    # elevation + land cover dominant class
    fig, axs = plt.subplots(1, 2, figsize=(13, 4.8))
    el = load_layer("elevation")
    im = axs[0].imshow(np.where(land > 0, el, np.nan), extent=EXT, cmap="terrain", vmin=0, vmax=600)
    plt.colorbar(im, ax=axs[0], label="m")
    axs[0].set_title("Mean cell elevation (Copernicus DEM), land cells")
    draw_coast(axs[0])
    names = ["lc_tree", "lc_shrub", "lc_grass", "lc_crop", "lc_built", "lc_bare", "inlandWaterKm2", "lc_wetland"]
    labels = ["tree", "shrub", "grass", "crop", "built", "bare", "inland water", "wetland"]
    colors = ["#2d6a2d", "#9c8b3c", "#c8d97a", "#e8c46a", "#c0392b", "#bdb7ab", "#2e86c1", "#5dade2"]
    stack = np.stack([load_layer(n) for n in names])
    dom = np.argmax(stack, axis=0).astype(float)
    dom[land == 0] = np.nan
    from matplotlib.colors import ListedColormap
    im = axs[1].imshow(dom, extent=EXT, cmap=ListedColormap(colors), vmin=-0.5, vmax=7.5, interpolation="nearest")
    cb = plt.colorbar(im, ax=axs[1], ticks=range(8))
    cb.ax.set_yticklabels(labels)
    axs[1].set_title("Dominant WorldCover class per land cell")
    draw_coast(axs[1])
    figs["elev_lc"] = savefig("dq_elevation_landcover.png")

    # sea vs inland water
    fig, axs = plt.subplots(1, 2, figsize=(13, 4.8))
    im = axs[0].imshow(load_layer("seaFrac"), extent=EXT, cmap="Blues", vmin=0, vmax=1)
    plt.colorbar(im, ax=axs[0], label="fraction")
    axs[0].set_title("Open-sea fraction (lagoons excluded)")
    im = axs[1].imshow(load_layer("inlandWaterKm2") + load_layer("lc_wetland"), extent=EXT, cmap="viridis", vmin=0, vmax=1.25)
    plt.colorbar(im, ax=axs[1], label="km2 per cell")
    axs[1].set_title("Inland water + herbaceous wetland (larval habitat A_perm)")
    for lm in read_json(DOCS.parent / "data-pipeline" / "region.json")["landmarks"]:
        for ax in axs:
            ax.plot(lm["lon"], lm["lat"], "r+", ms=7)
    draw_coast(axs[0], "r", 0.5)
    draw_coast(axs[1], "w", 0.5)
    figs["sea"] = savefig("dq_sea_inland_water.png")

    # population and horses
    fig, axs = plt.subplots(1, 2, figsize=(13, 4.8))
    pop = load_layer("population")
    im = axs[0].imshow(np.log10(np.where(pop > 0, pop, np.nan)), extent=EXT, cmap="magma", vmin=0, vmax=4.6)
    plt.colorbar(im, ax=axs[0], label="log10 persons per cell")
    axs[0].set_title("WorldPop 2024 (R2025A constrained)")
    draw_coast(axs[0], "w", 0.5)
    im = axs[1].imshow(np.where(land > 0, load_layer("horses"), np.nan), extent=EXT, cmap="YlOrBr")
    plt.colorbar(im, ax=axs[1], label="horses per cell")
    axs[1].set_title("GLW 4 horses 2015 (native about 9 km)")
    draw_coast(axs[1])
    figs["pop"] = savefig("dq_population_horses.png")

    # NDVI climatology
    fig, axs = plt.subplots(1, 4, figsize=(18, 3.9))
    for ax, m in zip(axs, [1, 4, 7, 10]):
        im = ax.imshow(load_layer(f"ndvi_m{m:02d}"), extent=EXT, cmap="YlGn", vmin=0, vmax=0.85)
        ax.set_title(f"NDVI month {m} (2015-2024)")
        draw_coast(ax, "k", 0.4)
    plt.colorbar(im, ax=axs, shrink=0.8)
    figs["ndvi"] = savefig("dq_ndvi_climatology.png")

    # birds
    fig, axs = plt.subplots(1, 2, figsize=(13, 4.8))
    for ax, g in zip(axs, ["peridomestic", "wetland"]):
        b = load_layer(f"birdObs_{g}")
        if b is None:
            continue
        im = ax.imshow(np.log10(np.where(b > 0, b, np.nan)), extent=EXT, cmap="plasma", vmin=0, vmax=2.7)
        plt.colorbar(im, ax=ax, label="log10 records")
        ax.set_title(f"GBIF records, {g} birds (effort-biased)")
        draw_coast(ax)
    figs["birds"] = savefig("dq_gbif_birds.png")
    return figs


def fig_imagery():
    figs = {}
    p = PUBLIC / "region" / "imagery" / "s2_region.jpg"
    if p.exists():
        im = Image.open(p)
        im = im.resize((1600, 1067), Image.LANCZOS)
        fig, ax = plt.subplots(figsize=(13, 8.7))
        ax.imshow(np.asarray(im), extent=EXT)
        draw_coast(ax, "#ff2d2d", 0.7)
        w = read_json(PUBLIC / "region" / "vector" / "water.geojson")
        for f in w["features"]:
            if f["properties"].get("areaKm2", 0) > 5:
                g = f["geometry"]
                polys = [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]
                for poly in polys:
                    r = np.array(poly[0])
                    ax.plot(r[:, 0], r[:, 1], color="yellow", lw=0.6)
        ax.set_title("Sentinel-2 region image with OSM coastline (red) and large OSM water bodies (yellow): alignment check")
        figs["s2"] = savefig("dq_s2_alignment.png")
    hm = PUBLIC / "region" / "terrain" / "heightmap.png"
    if hm.exists():
        z = terrarium_decode(np.asarray(Image.open(hm).convert("RGB")))
        dy, dx = np.gradient(z, 55.6, 44.4)
        slope = np.pi / 2 - np.arctan(np.hypot(dx, dy))
        aspect = np.arctan2(-dx, dy)
        az, alt = np.deg2rad(315), np.deg2rad(45)
        shade = np.sin(alt) * np.sin(slope) + np.cos(alt) * np.cos(slope) * np.cos(az - aspect)
        fig, ax = plt.subplots(figsize=(13, 8.7))
        ax.imshow(shade, extent=EXT, cmap="gray")
        ax.imshow(z, extent=EXT, cmap="terrain", alpha=0.35, vmin=0, vmax=700)
        draw_coast(ax, "#ff2d2d", 0.6)
        ax.set_title("Decoded Terrarium heightmap (hillshade) with OSM coastline")
        figs["hm"] = savefig("dq_heightmap_hillshade.png")
    vm = PUBLIC / "village" / "meta.json"
    if vm.exists() and (PUBLIC / "village" / "s2_village.jpg").exists():
        meta = read_json(vm)
        bb = meta["bbox"]
        fig, axs = plt.subplots(1, 3, figsize=(18, 6))
        axs[0].imshow(np.asarray(Image.open(PUBLIC / "village" / "s2_village.jpg").resize((1024, 1024))), extent=[bb[0], bb[2], bb[1], bb[3]])
        b = read_json(PUBLIC / "village" / "buildings.geojson")
        for f in b["features"]:
            g = f["geometry"]
            polys = [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]
            for poly in polys:
                r = np.array(poly[0])
                axs[0].plot(r[:, 0], r[:, 1], color="cyan", lw=0.3)
        axs[0].set_title(f"{meta['name']}: Sentinel-2 10 m + OSM buildings")
        nd = np.asarray(Image.open(PUBLIC / "village" / "ndvi_village.png").convert("LA")).astype(float)
        ndvi = np.where(nd[..., 1] > 0, nd[..., 0] / 255 * 2 - 1, np.nan)
        im = axs[1].imshow(ndvi, extent=[bb[0], bb[2], bb[1], bb[3]], cmap="RdYlGn", vmin=-0.2, vmax=0.8)
        plt.colorbar(im, ax=axs[1], shrink=0.8)
        axs[1].set_title("Village NDVI (B04/B08, 10 m)")
        z = terrarium_decode(np.asarray(Image.open(PUBLIC / "village" / "heightmap.png").convert("RGB")))
        im = axs[2].imshow(z, extent=[bb[0], bb[2], bb[1], bb[3]], cmap="terrain")
        plt.colorbar(im, ax=axs[2], shrink=0.8, label="m")
        axs[2].set_title("Village heightmap (bicubic from 30 m)")
        figs["village"] = savefig("dq_village.png")
    return figs


def fig_weather(index, xc):
    figs = {}
    ys = [y for y in index["years"]]
    yr = [y["year"] for y in ys]
    fig, axs = plt.subplots(2, 1, figsize=(12, 7), sharex=True)
    axs[0].plot(yr, [y["springT"] for y in ys], "o-", label="spring (Mar-May)")
    axs[0].plot(yr, [y["summerT"] for y in ys], "s-", label="summer (Jun-Aug)")
    axs[0].plot(yr, [y["autumnT"] if y["autumnComplete"] else np.nan for y in ys], "^-", label="autumn (Sep-Nov)")
    axs[0].set_ylabel("mean T over points (degC)")
    axs[0].legend()
    axs[0].grid(alpha=0.3)
    wbar = 0.27
    x = np.array(yr)
    axs[1].bar(x - wbar, [y["springRain"] for y in ys], wbar, label="spring")
    axs[1].bar(x, [y["summerRain"] for y in ys], wbar, label="summer")
    axs[1].bar(x + wbar, [y["autumnRain"] if y["autumnRainComplete"] else np.nan for y in ys], wbar, label="autumn")
    axs[1].set_ylabel("rain, mean over points (mm)")
    axs[1].legend()
    axs[1].grid(alpha=0.3)
    axs[0].set_title("ERA5-Land temperature and ERA5 precipitation, region mean of the weather points")
    figs["years"] = savefig("dq_weather_years.png")
    if xc:
        s = xc["series"]
        fig, axs = plt.subplots(1, 2, figsize=(14, 4.5), gridspec_kw={"width_ratios": [2.2, 1]})
        d = np.arange(len(s["dates"]))
        axs[0].plot(d, s["openmeteo_tmean"], lw=0.9, label="Open-Meteo ERA5-Land")
        axs[0].plot(d, s["power_tmean"], lw=0.9, label="NASA POWER (MERRA-2)")
        axs[0].set_title(f"Daily mean temperature, {xc['point']['name']} 2023")
        axs[0].set_xlabel("day of year")
        axs[0].legend()
        axs[1].scatter(s["power_precip"], s["openmeteo_precip"], s=6)
        mx = max(max(s["power_precip"]), max(v for v in s["openmeteo_precip"] if v is not None))
        axs[1].plot([0, mx], [0, mx], "k--", lw=0.7)
        axs[1].set_xlabel("POWER precip (mm/day)")
        axs[1].set_ylabel("Open-Meteo ERA5 precip (mm/day)")
        axs[1].set_title("Daily precipitation 2023")
        figs["xc"] = savefig("dq_openmeteo_vs_power.png")
    return figs


def rank_line(ys, key, n=5, reverse=True, complete_key=None):
    sel = [y for y in ys if y.get(key) is not None and (complete_key is None or y.get(complete_key))]
    sel.sort(key=lambda y: y[key], reverse=reverse)
    return ", ".join(f"{y['year']} ({fmt(y[key], 1)})" for y in sel[:n])


def main():
    figs = {}
    figs.update(fig_maps())
    figs.update(fig_imagery())
    widx = read_json(PUBLIC / "region" / "weather" / "index.json")
    xc = read_json(WORK / "weather_crosscheck.json") if (WORK / "weather_crosscheck.json").exists() else None
    figs.update(fig_weather(widx, xc))
    grid = read_json(PUBLIC / "region" / "grid.json")
    L = grid["layers"]
    st = {k: load_status(k) for k in ["01_weather", "02_dem", "03_landcover", "04_population", "05_livestock", "06_ndvi",
                                      "07_osm", "08_village", "09_sentinel2", "10_planet", "11_birds", "90_grid"]}
    lcs = read_json(WORK / "landcover_stats.json")
    popc = read_json(WORK / "population_check.json")
    lv = read_json(WORK / "livestock_summary.json")
    vc = read_json(WORK / "village_choice.json")
    ndvi_idx = read_json(PUBLIC / "region" / "ndvi" / "index.json")
    s2 = read_json(PUBLIC / "region" / "imagery" / "meta.json")
    pm = read_json(PUBLIC / "planet" / "meta.json") if (PUBLIC / "planet" / "meta.json").exists() else {"files": {}}
    birds = read_json(PUBLIC / "region" / "birds.json")
    ds = read_json(DATASETS_JSON)
    land = load_layer("land")
    nland = int(land.sum())

    o = []
    w = o.append
    w("# Sentinel data quality report")
    w("")
    w(f"Generated by `data-pipeline/95_quality.py` from the bundle in `public/data/`. Retrieval date of all sources: {RETRIEVED}. "
      "Every layer comes from a public source listed in `data/sources/datasets.json`; gaps are null, never filled. "
      "Figures are in `docs/research/figures/`.")
    w("")
    w("## 1. Overview")
    w("")
    w(f"Region bbox {list(BBOX)} (W, S, E, N), grid {NX} x {NY} cells of 0.0125 x 0.01 deg "
      f"(cell area {grid['meta']['cellAreaKm2'][0]:.4f} km2 in the north row to {grid['meta']['cellAreaKm2'][-1]:.4f} km2 in the south row). "
      f"{nland} land cells (open-sea fraction below 0.5), {NX * NY - nland} sea cells.")
    w("")
    w("| Dataset id | What | Native resolution | Coverage in bundle | Status |")
    w("|---|---|---|---|---|")
    rows = [
        ("open-meteo-era5-land", "daily T mean/min/max, RH (ERA5-Land), precipitation (ERA5)", "0.1 deg (T, RH), 0.25 deg (precip)",
         f"{len(widx['points'])} points, {widx['firstDate']} to {widx['lastDate']}", "DATA"),
        ("copernicus-dem-glo30", "elevation", "1 arc-second (about 30 m)", "region and village, no gaps", "DATA"),
        ("esa-worldcover-2021-v200", "land cover classes, sea mask", "10 m", "whole region", "DATA"),
        ("worldpop-global2-r2025a-2024", "population 2024", "3 arc-second (about 100 m)", "whole region", "DATA (alpha release)"),
        ("fao-glw4-2015", "horses, cattle, sheep, goats 2015", "5 arc-minute (about 9 km)", "whole region", "DATA (coarse)"),
        ("modis-mod13q1-v061", "NDVI, 16-day", "250 m", f"{ndvi_idx['years'][0]['year']} to {ndvi_idx['years'][-1]['year']}, {len(ndvi_idx['missingComposites'])} composites missing", "DATA"),
        ("osm-overpass-region", "water, rivers, coast, protected, places, roads", "vector", "region", "DATA"),
        ("geoboundaries-tun-adm1", "governorates", "vector", f"{len(grid['governorates'])} governorates", "DATA"),
        ("osm-overpass-village", "buildings, roads, water, landuse, stables", "vector", vc["candidates"][0]["name"], "DATA"),
        ("sentinel2-l2a-earth-search", "true colour, NDVI", "10 m", f"{s2['primary']['date']}" + (f", {s2['spring']['date']}" if 'spring' in s2 else ""), "DATA"),
        ("gbif-occurrences-region", "bird occurrence records", "points", f"{birds['recordsKept']} records", "DATA (effort-biased)"),
        ("nasa-gistemp-v4", "temperature anomaly", "2 deg", ", ".join(k for k in pm["files"] if k.startswith("tempanom")), "DATA"),
    ]
    for r in rows:
        w("| " + " | ".join(r) + " |")
    w("")

    # ---------------- weather
    w("## 2. Weather (Open-Meteo, ERA5-Land and ERA5)")
    w("")
    w(f"- Source: `{ds[[d['id'] for d in ds].index('open-meteo-era5-land')]['url']}`, models=era5_land for temperature and relative humidity, "
      "models=era5 for precipitation, elevation=nan (no statistical downscaling), timezone Africa/Tunis.")
    w("- **ERA5-Land precipitation is not available through the Open-Meteo API** (precipitation_sum returned null for every tested point and date), "
      "so daily precipitation comes from ERA5 at 0.25 deg. Each point records both grid cells.")
    moved = [p for p in widx["points"] if p.get("movedFromWaterCell")]
    w(f"- {len(widx['points'])} points after merging candidates that fall in the same ERA5-Land cell. "
      f"{len(moved)} points ({', '.join(p['name'] for p in moved)}) mapped to ERA5-Land cells that the model treats as water (all values null); "
      "they were moved to the nearest valid neighbouring cell (recorded as movedFromWaterCell). No point needed the best_match fallback.")
    w(f"- Period {widx['firstDate']} to {widx['lastDate']} (last date with data at every point; ERA5-Land runs about 5 days behind real time). "
      "No missing values inside this period after trimming.")
    w("- Checks: tmean between -15 and 45 degC, tmin <= tmean <= tmax (fewer than 1 percent violations allowed), RH within 0..100, long-term mean 12 to 24 degC. All points passed.")
    w("")
    w("| id | name | lon | lat | model elevation (m) | merged with |")
    w("|---|---|---|---|---|---|")
    for p in widx["points"]:
        w(f"| {p['id']} | {p['name']} | {p['lon']} | {p['lat']} | {p['elevation']:.0f} | {', '.join(p['mergedWith']) or '-'} |")
    w("")
    if xc:
        w(f"### Cross-validation with NASA POWER ({xc['point']['name']}, {xc['year']})")
        w("")
        w("NASA POWER daily point data use MERRA-2 (about 0.5 x 0.625 deg), an independent reanalysis, so this checks the order of magnitude and timing, not station truth.")
        w("")
        w("| variable | n days | mean Open-Meteo | mean POWER | bias (OM - POWER) | RMSE | r (daily) |")
        w("|---|---|---|---|---|---|---|")
        for k, v in xc["vars"].items():
            w(f"| {k} | {v['n']} | {v['meanOpenMeteo']:.2f} | {v['meanPower']:.2f} | {v['bias']:+.2f} | {v['rmse']:.2f} | {v['r']:.3f} |")
        pv = xc["vars"]["precip"]
        w("")
        w(f"Annual precipitation {xc['year']}: Open-Meteo/ERA5 {pv['totalOpenMeteo']:.0f} mm, POWER {pv['totalPower']:.0f} mm; "
          f"monthly totals correlate at r = {pv['monthlyR']:.2f}; wet-day (>= 1 mm) agreement {pv['wetDayAgreement'] * 100:.0f} percent. "
          "Daily rainfall agreement is moderate (r about 0.6), as expected between two reanalyses for convective Mediterranean rain; temperature agrees closely. "
          "The ERA5-Land maximum temperature runs cooler than MERRA-2 (see bias), a known feature of reanalysis Tmax near coasts.")
        w("")
        w(f"![Open-Meteo vs POWER]({figs['xc']})")
        w("")
    w("### Year table for picking a demo year")
    w("")
    w("Means over all weather points. Spring = Mar-May, summer = Jun-Aug, autumn = Sep-Nov, winter rain = Jan, Feb and Dec of the same year. "
      f"2026 is partial (data to {widx['lastDate']}): its autumn and annual values are incomplete and marked with *.")
    w("")
    w("| year | spring T | summer T | autumn T | annual T | spring rain | summer rain | autumn rain | winter rain | annual rain |")
    w("|---|---|---|---|---|---|---|---|---|---|")
    for y in widx["years"]:
        def c(v, ok, d=1):
            return fmt(v, d) + ("" if ok else "*")
        w(f"| {y['year']} | {c(y['springT'], y['springComplete'], 2)} | {c(y['summerT'], y['summerComplete'], 2)} | "
          f"{c(y['autumnT'], y['autumnComplete'], 2)} | {c(y['annualT'], y['annualComplete'], 2)} | "
          f"{c(y['springRain'], y['springRainComplete'], 0)} | {c(y['summerRain'], y['summerRainComplete'], 0)} | "
          f"{c(y['autumnRain'], y['autumnRainComplete'], 0)} | {c(y['winterRain'], y['winterRainComplete'], 0)} | "
          f"{c(y['annualRain'], y['annualRainComplete'], 0)} |")
    ys = widx["years"]
    w("")
    w(f"- Hottest springs: {rank_line(ys, 'springT', complete_key='springComplete')}.")
    w(f"- Hottest summers: {rank_line(ys, 'summerT', complete_key='summerComplete')}.")
    w(f"- Coolest summers: {rank_line(ys, 'summerT', reverse=False, complete_key='summerComplete')}.")
    w(f"- Wettest springs: {rank_line(ys, 'springRain', complete_key='springRainComplete')} mm.")
    w(f"- Wettest autumns: {rank_line(ys, 'autumnRain', complete_key='autumnRainComplete')} mm.")
    w(f"- Driest springs: {rank_line(ys, 'springRain', reverse=False, complete_key='springRainComplete')} mm.")
    w("")
    w(f"![Year table]({figs['years']})")
    w("")

    # ---------------- DEM
    tm = read_json(PUBLIC / "region" / "terrain" / "meta.json")
    w("## 3. Elevation (Copernicus DEM GLO-30)")
    w("")
    w(f"- Tiles N36E009, N36E010, N37E009, N37E010 (whole COGs cached). Mosaic on the native 1 arc-second grid with a 0.02 deg margin "
      "(the tiles are pixel-is-point, half a pixel offset from integer degrees; a first bbox-aligned merge left one empty row, fixed).")
    w(f"- Region heightmap {tm['width']} x {tm['height']} px at {tm['pixelDeg']} deg, area-averaged, elevation {tm['minElevation']} to {tm['maxElevation']} m, "
      f"no missing pixels; Terrarium round-trip error {st['02_dem'].get('roundtripErrorM', 0):.4f} m (1/256 m quantisation).")
    e = L["elevation"]["stats"]
    w(f"- Cell mean elevation {e['min']} to {e['max']} m (mean {e['mean']} m). GLO-30 is a surface model (DSM): towns and tree cover add a few metres.")
    w("")
    w(f"![Heightmap]({figs.get('hm', '')})")
    w("")

    # ---------------- land cover
    w("## 4. Land cover and sea mask (ESA WorldCover 2021 v200)")
    w("")
    ca = lcs["classAreaKm2"]
    w("Class areas inside the bbox (km2): " + ", ".join(f"{k} {v:,.1f}" for k, v in ca.items()) +
      f". WorldCover nodata pixels: {lcs['nodataPixels']:,} (open sea far from the coast); nodata pixels not classed as sea: {lcs['nodataInlandPixels']}.")
    w("")
    w(f"**Sea vs inland water.** WorldCover has one water class for sea, lagoons and lakes. Sea is the water (and nodata) connected to the north or east bbox edge "
      f"after a morphological opening with radius {lcs['openingRadiusM']:.0f} m on a 30 m version of the map (Euclidean distance transform), dilated back by the same radius "
      "and refined to 10 m. Every channel narrower than about 800 m is cut, so the Bizerte canal, the La Goulette channels, the Ghar el Melh inlet and the Medjerda mouth "
      "do not connect the lagoons to the sea. I chose this over the OSM coastline because OSM coastline ways need polygon assembly across the bbox edge and their treatment "
      "of lagoons varies; WorldCover connectivity uses the same 10 m pixels as the class areas, so the two are consistent. "
      f"Result: open sea {lcs['seaKm2']:,.1f} km2, inland water {lcs['inlandWaterKm2']:,.1f} km2.")
    w("")
    w("| landmark | dominant class within 150 m | sea fraction within 150 m |")
    w("|---|---|---|")
    for c in lcs["landmarkChecks"]:
        w(f"| {c['name']} | {c['dominantClass']} | {c['seaFractionAround300m']:.2f} |")
    w("")
    w("All lagoons are inland water. The Medjerda mouth point sits on the coast, so its surroundings are sea, as expected.")
    if lcs.get("naturalEarthCheck"):
        nc = lcs["naturalEarthCheck"]
        w(f"Independent check against Natural Earth 10 m land polygons (cell centres): agreement {nc['cellCenterAgreement'] * 100:.1f} percent; "
          f"{nc['ourLandNotNE']} cells are land here but water in Natural Earth (mostly lagoon shores and coast that the 1:10 million generalisation smooths away), "
          f"{nc['neLandNotOurs']} the reverse.")
    w("")
    w(f"![Elevation and land cover]({figs['elev_lc']})")
    w("")
    w(f"![Sea and inland water]({figs['sea']})")
    w("")

    # ---------------- population
    w("## 5. Population (WorldPop) and census check (INS RGPH 2024)")
    w("")
    w(f"- WorldPop Global2 R2025A v1 constrained 100 m, year 2024 (to match the census; the API also lists 2025 to 2030 projections). "
      f"Region total {popc['regionTotal']:,.0f} persons. National total WorldPop {popc['countryTotalWorldPop']:,.0f} vs census {popc['countryTotalCensus']:,} "
      f"(ratio {popc['countryTotalWorldPop'] / popc['countryTotalCensus']:.3f}).")
    w("- Census totals were aggregated from the INS sector table (Population_Secteur_Age_Sexe_Dynamique.xlsx, 70,000 rows). INS governorate codes are INS-specific, "
      "so governorates were matched by name. WorldPop was summed inside the geoBoundaries ADM1 polygons (pixel centres).")
    w("")
    w("| governorate | in region | WorldPop 2024 | census 2024 | ratio |")
    w("|---|---|---|---|---|")
    regs = set(grid["governorates"])
    for g in sorted(popc["governorates"], key=lambda g: (g["name"] not in regs, g["iso"])):
        w(f"| {g['name']} | {'yes' if g['name'] in regs else ''} | {g['worldpop2024']:,} | {g['census2024']:,} | {g['ratio']:.3f} |")
    w("")
    w("For the eight governorates that intersect the region WorldPop is within -2 to +5 percent of the census, slightly high overall. "
      "Larger mismatches elsewhere (Tataouine 0.48, Mahdia 1.33) are outside the region and probably reflect differences between the OSM-derived "
      "geoBoundaries outlines and the census units. The census age structure of the region's governorates is in `public/data/region/census_2024.json`.")
    w("")
    w(f"![Population and horses]({figs['pop']})")
    w("")

    # ---------------- livestock
    w("## 6. Livestock (FAO GLW 4, 2015)")
    w("")
    w("| species | heads in bbox | Tunisia total (inside outline) | Tunisia sub-national census used by GLW | FAOSTAT 2015 in GLW metadata |")
    w("|---|---|---|---|---|")
    for sp, v in lv.items():
        tr = v.get("tunisiaCensusRow") or {}
        w(f"| {sp} | {v['bboxHeads']:,.0f} | {v.get('tunisiaHeads', 0):,.0f} | {tr.get('censusHeads', 'n/a')} ({tr.get('censusYear', '?')}) | {tr.get('faostatHeads', 'n/a')} |")
    w("")
    w("- GLW 4 national totals equal FAOSTAT 2015, so the layers are rescaled to FAOSTAT. The spatial pattern within Tunisia comes from sub-national census units "
      "(about 80 km average resolution) disaggregated by random forest. **Horses rest on a 2004 sub-national census** (24,653 head) scaled to FAOSTAT 2015 (57,069). "
      "Native pixels are about 9 km, so cell values are area-resampled and spread uniformly over the land part of each pixel: patterns finer than 9 km are not real.")
    w("- Horses are present in GLW 4, so no FAOSTAT-derived estimate was needed.")
    w("")

    # ---------------- NDVI
    w("## 7. Vegetation (MODIS MOD13Q1 v061 NDVI)")
    w("")
    ornl = st["06_ndvi"].get("ornl", {})
    w(f"- **ORNL DAAC MODIS web service failed**: every endpoint returned `{ornl.get('detail', '')[:60]}...` on {ornl.get('tested', RETRIEVED)}; "
      "curl on Windows also rejects its certificate chain (Python with certifi accepts it). Fallback: the same product (MOD13Q1 collection 6.1, Terra, tile h18v05) "
      "as cloud-optimised GeoTIFFs on the Microsoft Planetary Computer (anonymous SAS token, no login), windowed reads.")
    w(f"- {st['06_ndvi'].get('composites', '?')} unique composites {st['06_ndvi'].get('range', ['?', '?'])[0]} to {st['06_ndvi'].get('range', ['?', '?'])[1]} "
      "(duplicates from several production versions removed, latest kept).")
    w(f"- Missing on the Planetary Computer (both Terra and Aqua checked for 2025): {', '.join(ndvi_idx['missingComposites'])}. "
      "July to October 2025 have no composite, so those monthly layers of `ndvi/2025.json` are null. The 2015-2024 climatology is unaffected except two single composites.")
    w(f"- Quality mask: pixel reliability 0 or 1, VI_Quality land/water = land, at least 3 good pixels per cell. Mean share of good land pixels per composite "
      f"{st['06_ndvi'].get('meanGoodLandFraction', 0) * 100:.1f} percent. Sea and lagoon cells are null.")
    w("- Climatology regional means by month: " + ", ".join(f"{c['month']}: {c['meanNdvi']:.2f}" for c in ndvi_idx["climatology"]["stats"]) +
      ". The cycle (winter-spring green-up, peak in March, minimum in August) matches rain-fed Mediterranean agriculture.")
    w("")
    w(f"![NDVI]({figs['ndvi']})")
    w("")

    # ---------------- OSM
    oc = st["07_osm"].get("counts", {})
    w("## 8. OpenStreetMap (region) and governorates")
    w("")
    w(f"- Overpass API, OSM data timestamp {oc.get('osmTimestamp')}. Water/wetland polygons >= 1 ha: {oc.get('water')}; named rivers and canals: {oc.get('rivers')} "
      f"(Medjerda present: {oc.get('medjerdaFeatures')} features); coastline parts: {oc.get('coastParts')}; places: {oc.get('places')}; major road lines: {oc.get('roads')}; "
      f"protected areas: {oc.get('protected')} (Ichkeul: {', '.join(oc.get('ichkeul') or [])}).")
    w("- Simplified with Douglas-Peucker 0.0002 to 0.0003 deg (20 to 30 m) and clipped to the bbox. OSM population tags on places are of mixed origin and date.")
    w(f"- Governorates (geoBoundaries ADM1, from OSM): {', '.join(grid['governorates'])}. The per-cell index uses the polygon containing the cell centre, "
      "or the nearest polygon for coastal cells; open-sea cells are null.")
    w("")

    # ---------------- village
    w("## 9. Village choice")
    w("")
    w("| candidate | OSM buildings | OSM farmland km2 | WorldCover crop km2 | inland water + wetland within 1 km (km2) | OSM waterways km | stables/farmyards | score |")
    w("|---|---|---|---|---|---|---|---|")
    for c in vc["candidates"]:
        wc = c["worldcover"]
        w(f"| {c['name']} | {c['buildings']} | {c['osmFarmlandKm2']} | {wc['box']['crop']} | "
          f"{wc['ring1km']['inlandWater'] + wc['ring1km']['wetland']:.2f} | {c['osmWaterwayKm']} | {c['stablesFarmyards']} | {c['scoreTotal']} |")
    w("")
    w(f"Weights {vc['weights']}. Chosen: **{vc['candidates'][0]['name']}**. See `data-pipeline/README.md` for the reasoning.")
    w("")
    if "village" in figs:
        w(f"![Village]({figs['village']})")
        w("")

    # ---------------- imagery
    w("## 10. Sentinel-2 imagery")
    w("")
    p = s2["primary"]
    w(f"- Search: Earth Search STAC v1, sentinel-2-l2a, 15 April to 15 September of 2022 to 2026; a date qualifies when that day's items cover the whole bbox "
      f"and every item has eo:cloud_cover < 2. Dates with full coverage: " + ", ".join(f"{c['date']} (max {c['maxCloud']:.2f} percent)" for c in st['09_sentinel2'].get('candidates', [])) + ".")
    w(f"- Used **{p['date']}** (late summer; every piece under 0.02 percent cloud): tiles {', '.join(p['tiles'])}, two adjacent orbits (S2A and S2B, 10 minutes apart). "
      f"Empty pixels: {p['emptyPixels']}. Pieces blended with a 6 km feather where orbits overlap, which hides most of the sun-glint step over the Gulf of Tunis; "
      "a faint tone change can remain on open water.")
    if "spring" in s2:
        w(f"- Spring image {s2['spring']['date']}: tile cloud cover up to {max(i['cloud'] for i in s2['spring']['items']):.1f} percent, but the in-bbox "
          f"cloud and shadow fraction from the SCL band is {s2['spring']['bboxCloudFraction'] * 100:.2f} percent (< 2 percent), so it is shipped as `s2_region_spring.jpg`.")
    g = p["grading"]
    w(f"- Grading (exact): channel gains {g['channelGains']} (quarter-strength grey-world on land), black point {g['blackPoint']}, white point {g['whitePoint']}, "
      f"gamma {g['gamma']}, saturation {g['saturation']}. Formula: `{g['formula']}`.")
    w("- Alignment: the figure overlays the OSM coastline and the large OSM water bodies on the image.")
    w("")
    if "s2" in figs:
        w(f"![S2 alignment]({figs['s2']})")
        w("")

    # ---------------- planet
    w("## 11. Planet layers")
    w("")
    for k, v in pm["files"].items():
        w(f"- `{k}`: " + ", ".join(f"{kk}={vv}" for kk, vv in v.items() if kk in ("source", "size", "native", "note", "year", "season", "tunisiaCellAnomalyK")))
    w(f"- GISTEMP last month in file: {pm.get('gistempLastMonth')}; latest complete seasons {pm.get('latestCompleteSeason')}. Anomalies vs 1951-1980; null where a month is missing.")
    w("- **Clouds**: the 8192 px Blue Marble cloud texture is hosted on eoimages.gsfc.nasa.gov, which timed out (TCP connect) on the retrieval date; "
      "the 2048 x 1024 version from NASA's current asset host is shipped at native size (HUMAN_TODO: download the 8192 version when the host answers).")
    w("")

    # ---------------- birds
    w("## 12. Birds (GBIF)")
    w("")
    w(f"- {birds['recordsKept']:,} occurrence records kept ({birds['droppedUncertaintyOver5km']} dropped for coordinate uncertainty above 5 km) from "
      f"{birds['nDatasets']} datasets. Licences: " + ", ".join(f"{k.split('/licenses/')[-1].split('/legalcode')[0] if '/licenses/' in k else k} ({v:,})" for k, v in birds["licences"].items()) + ".")
    w("- Top datasets: " + "; ".join(f"{d['title']} ({d['records']:,})" for d in birds["datasets"][:5]) + ".")
    w("- Per taxon: " + ", ".join(f"{k} {v['records']}" for k, v in birds["perTaxon"].items()) + ".")
    w("- **Bias**: these are opportunistic sightings, dominated by eBird checklists at a few hotspots (Ichkeul, Tunis lagoons, Ghar el Melh). "
      "Counts measure observer effort as much as birds and must not be read as density. The model should use them at most as a relative "
      "presence indicator, never as abundance. Some records are CC BY-NC (non-commercial).")
    w(f"- Citation: {birds['citation']}. {birds['citationNote']}")
    w("")
    w(f"![Birds]({figs['birds']})")
    w("")

    # ---------------- failures and to-do
    w("## 13. Failures, workarounds and manual to-do")
    w("")
    w("| item | what happened | workaround | human action |")
    w("|---|---|---|---|")
    w("| ORNL DAAC MODIS web service | HTTP 500 on all endpoints | same MOD13Q1 v061 product from the Microsoft Planetary Computer | none needed; optionally re-check ORNL later |")
    w("| MODIS composites Jul to Oct 2025 | absent on the Planetary Computer (Terra and Aqua) | months left null | download from NASA LP DAAC with an Earthdata login if 2025 NDVI is needed |")
    w("| Open-Meteo ERA5-Land precipitation | returned null | ERA5 precipitation (0.25 deg) | none |")
    w("| eoimages.gsfc.nasa.gov (8192 px clouds) | TCP connect timeout | 2048 px cloud texture from assets.science.nasa.gov | download cloud_combined_8192.tif from Visible Earth record 57747 when reachable |")
    w("| GBIF citable download | needs a GBIF account | API search, reproducible, citation text recorded | create a GBIF download with the same filters to obtain a DOI |")
    w("| INS licence | no explicit open licence stated | figures used with source citation | confirm reuse terms with INS if the census table is redistributed |")
    w("")

    # ---------------- biases
    w("## 14. Known biases and limits")
    w("")
    w("- Reanalysis weather (ERA5-Land, about 9 km) smooths coastal gradients and urban heat; no station data were used. Tmax is cooler than MERRA-2 by about 1.5 degC at Tunis.")
    w("- WorldCover 2021 is one year; seasonal water (flooded sebkhas in wet winters) is not represented, cropland includes fallow.")
    w("- WorldPop is a modelled (alpha) product; it is 2 to 5 percent above the 2024 census in the region's governorates.")
    w("- GLW 4 livestock is coarse (9 km) and based on 2004 (horses) or 2012 (cattle, sheep, goats) sub-national data.")
    w("- GBIF bird records are effort-biased presence data.")
    w("- The village heightmap is interpolated from 30 m data; detail finer than 30 m is not real. The Copernicus DEM is a surface model.")
    w("- OSM completeness varies: Kalaat el Andalous has almost no mapped buildings even though WorldCover shows 2.4 km2 built-up in its box.")
    w("")
    txt = no_em_dash("\n".join(o) + "\n")
    (DOCS / "data-quality.md").write_text(txt, encoding="utf-8")
    log(f"wrote docs/data-quality.md ({len(txt)} chars) and {len(figs)} figures")


if __name__ == "__main__":
    main()
