"""Step 06: MODIS MOD13Q1 v061 250 m 16-day NDVI, monthly per cell.

Primary source in the brief: ORNL DAAC MODIS web service. It is tried first;
if it fails (it returned HTTP 500 on every endpoint on 2026-11-21) the same
product (MOD13Q1 collection 6.1, Terra) is read from the Microsoft Planetary
Computer, which serves the LP DAAC granules as cloud-optimised GeoTIFFs
(anonymous SAS token, no login). Windowed reads of tile h18v05.

Quality mask: pixel_reliability 0 (good) or 1 (marginal) and VI_Quality
land/water bits 11-13 == 1 (land). A cell value is the mean of its good land
pixels (at least 3 of the about 20 MODIS pixels in a cell), else null.
A 16-day composite is assigned to the month of its middle day (start + 8 d).

Outputs: layers ndvi_m01..ndvi_m12 (climatology 2015-2024, mean of the
monthly means of each year), and public/data/region/ndvi/<year>.json with the
12 monthly layers of every year 2005 to the latest composite.
"""
import datetime as dt
import time
import warnings
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import requests
import rasterio
from rasterio.windows import from_bounds
from pyproj import Transformer

from common import (CACHE, NX, NY, PUBLIC, WORK, W, N, S, E, cell_of, log, record_status, save_layer, setup_gdal,
                    upsert_dataset, write_json, read_json, rel_public, dec_list)

ORNL = "https://modis.ornl.gov/rst/api/v1/"
STAC = "https://planetarycomputer.microsoft.com/api/stac/v1/search"
TOKEN = "https://planetarycomputer.microsoft.com/api/sas/v1/token/modiseuwest/modis-061-cogs"
COLL = "modis-13Q1-061"
YEARS = list(range(2005, 2027))
CLIM = (2015, 2024)
BANDS = {"ndvi": "250m_16_days_NDVI", "rel": "250m_16_days_pixel_reliability", "qa": "250m_16_days_VI_Quality"}
CDIR = CACHE / "ndvi"
OUT = PUBLIC / "region" / "ndvi"


def try_ornl():
    try:
        r = requests.get(ORNL + "MOD13Q1/dates", params={"latitude": 36.95, "longitude": 10.0},
                         headers={"Accept": "application/json"}, timeout=60)
        if r.status_code == 200 and "dates" in r.text:
            return True, "ok"
        return False, f"HTTP {r.status_code}: {r.text[:160]}"
    except Exception as e:
        return False, repr(e)


class Token:
    def __init__(self):
        self.tok, self.t = None, 0

    def get(self):
        if self.tok is None or time.time() - self.t > 1800:
            self.tok = requests.get(TOKEN, timeout=60).json()["token"]
            self.t = time.time()
        return self.tok


def list_items():
    cache = CDIR / "stac_items.json"
    if cache.exists():
        return read_json(cache)
    feats = []
    for y in YEARS:
        body = {"collections": [COLL], "bbox": [W, S, E, N], "datetime": f"{y}-01-01T00:00:00Z/{y}-12-31T23:59:59Z",
                "limit": 250}
        r = requests.post(STAC, json=body, timeout=120).json()
        for f in r["features"]:
            if f["id"].startswith("MOD13Q1") and ".h18v05." in f["id"]:
                feats.append({"id": f["id"], "start": f["properties"]["start_datetime"][:10],
                              "hrefs": {k: f["assets"][v]["href"] for k, v in BANDS.items()}})
        log(f"  {y}: {sum(1 for x in feats if x['start'].startswith(str(y)))} composites")
        time.sleep(0.5)
    feats.sort(key=lambda x: x["start"])
    write_json(cache, feats, indent=0)
    return feats


def main():
    warnings.filterwarnings("ignore", category=RuntimeWarning)
    setup_gdal()
    CDIR.mkdir(parents=True, exist_ok=True)
    ok, why = try_ornl()
    record_status("06_ndvi", "ornl", {"ok": ok, "detail": why, "tested": "2026-11-21"})
    log(f"ORNL MODIS web service: {'ok' if ok else 'FAILED ' + why}")
    # Even when ORNL answers, the Planetary Computer COG route reads the full
    # region in one request per band instead of many 100 km subsets.
    raw = list_items()
    # The Dec 19 composite is returned by two yearly searches, and some
    # composites exist in several production versions: keep one per start date
    # (latest production timestamp, last field of the granule id).
    best = {}
    for it in raw:
        k = it["start"]
        if k not in best or it["id"].split(".")[-1] > best[k]["id"].split(".")[-1]:
            best[k] = it
    items = [best[k] for k in sorted(best)]
    log(f"{len(raw)} search hits -> {len(items)} unique MOD13Q1 h18v05 composites {items[0]['start']} .. {items[-1]['start']}")
    # expected 16-day starts (DOY 1, 17, ..., 353) between first and last item
    expected = []
    for y in YEARS:
        for doy in range(1, 366, 16):
            d0 = dt.date(y, 1, 1) + dt.timedelta(days=doy - 1)
            if items[0]["start"] <= d0.isoformat() <= items[-1]["start"]:
                expected.append(d0.isoformat())
    missing = [d for d in expected if d not in best]
    log(f"missing composites on the Planetary Computer: {missing}")
    record_status("06_ndvi", "missingComposites", missing)

    tok = Token()
    # fixed window on the sinusoidal tile grid
    with rasterio.open(items[0]["hrefs"]["ndvi"] + "?" + tok.get()) as ds:
        crs = ds.crs
        tf = Transformer.from_crs("EPSG:4326", crs, always_xy=True)
        lons = np.concatenate([np.linspace(W, E, 50), np.full(50, E), np.linspace(W, E, 50), np.full(50, W)])
        lats = np.concatenate([np.full(50, S), np.linspace(S, N, 50), np.full(50, N), np.linspace(S, N, 50)])
        xs, ys = tf.transform(lons, lats)
        win = from_bounds(min(xs) - 300, min(ys) - 300, max(xs) + 300, max(ys) + 300,
                          ds.transform).round_offsets().round_lengths()
        wtr = ds.window_transform(win)
    h, w = int(win.height), int(win.width)
    cols, rows = np.meshgrid(np.arange(w), np.arange(h))
    px = wtr.c + (cols + 0.5) * wtr.a
    py = wtr.f + (rows + 0.5) * wtr.e
    inv = Transformer.from_crs(crs, "EPSG:4326", always_xy=True)
    plon, plat = inv.transform(px, py)
    r, c = cell_of(plon, plat)
    inside = r >= 0
    cidx = np.where(inside, r * NX + c, -1).ravel()

    def fetch(it):
        p = CDIR / f"{it['id']}.npz"
        if p.exists():
            return p
        for attempt in range(5):
            try:
                arrs = {}
                for k in BANDS:
                    with rasterio.open(it["hrefs"][k] + "?" + tok.get()) as ds:
                        arrs[k] = ds.read(1, window=win)
                np.savez_compressed(p, **arrs)
                return p
            except Exception as e:
                if "403" in repr(e):
                    tok.tok = None
                time.sleep(5 * (attempt + 1))
        raise RuntimeError(f"failed {it['id']}")

    t0 = time.time()
    with ThreadPoolExecutor(6) as ex:
        paths = list(ex.map(fetch, items))
    log(f"read {len(paths)} composites in {time.time() - t0:.0f}s")

    comp = np.full((len(items), NY * NX), np.nan, dtype="float32")
    good_frac = []
    for k, (it, p) in enumerate(zip(items, paths)):
        z = np.load(p)
        ndvi = z["ndvi"].astype("float64") / 10000.0
        rel = z["rel"]
        qa = z["qa"].astype(np.int64)
        landwater = (qa >> 11) & 0b111
        good = ((rel == 0) | (rel == 1)) & (landwater == 1) & (z["ndvi"] > -3000)
        sel = good.ravel() & (cidx >= 0)
        s = np.bincount(cidx[sel], weights=ndvi.ravel()[sel], minlength=NX * NY)
        n = np.bincount(cidx[sel], minlength=NX * NY)
        m = np.where(n >= 3, s / np.maximum(n, 1), np.nan)
        comp[k] = m
        land_px = ((landwater == 1).ravel() & (cidx >= 0)).sum()
        good_frac.append(float(sel.sum() / max(land_px, 1)))

    starts = [dt.date.fromisoformat(it["start"]) for it in items]
    mids = [d + dt.timedelta(days=8) for d in starts]
    years_avail = sorted({d.year for d in mids if d.year >= YEARS[0]})
    monthly = {}
    for y in years_avail:
        arr = np.full((12, NY * NX), np.nan, dtype="float32")
        ncomp = []
        for mo in range(1, 13):
            ks = [k for k, d in enumerate(mids) if d.year == y and d.month == mo]
            ncomp.append(len(ks))
            if ks:
                with np.errstate(all="ignore"):
                    arr[mo - 1] = np.nanmean(comp[ks], axis=0)
        monthly[y] = (arr, ncomp)

    # climatology
    clim_years = [y for y in range(CLIM[0], CLIM[1] + 1) if y in monthly]
    OUT.mkdir(parents=True, exist_ok=True)
    clim_stats = []
    for mo in range(12):
        stack = np.stack([monthly[y][0][mo] for y in clim_years])
        with np.errstate(all="ignore"):
            cm = np.nanmean(stack, axis=0).reshape(NY, NX)
            nyrs = np.isfinite(stack).sum(axis=0)
        save_layer(f"ndvi_m{mo + 1:02d}", cm, "NDVI", "modis-mod13q1-v061",
                   f"Mean MODIS NDVI for month {mo + 1}, climatology {CLIM[0]}-{CLIM[1]} (mean of yearly monthly means of "
                   "quality-filtered 250 m land pixels in the cell)", digits=3)
        clim_stats.append({"month": mo + 1, "meanNdvi": float(np.nanmean(cm)),
                           "cellsWithData": int(np.isfinite(cm).sum()), "meanYearsPerCell": float(nyrs[nyrs > 0].mean())})

    index = {"missingComposites": missing, "source": "modis-mod13q1-v061", "product": "MOD13Q1 v061 (Terra), 250 m, 16-day",
             "access": "Microsoft Planetary Computer COGs (ORNL web service failed)" if not ok else "Microsoft Planetary Computer COGs",
             "qualityMask": "pixel_reliability in {0,1} and VI_Quality land/water == land; >= 3 pixels per cell",
             "monthAssignment": "16-day composite assigned to the month of start date + 8 days",
             "grid": "same as region/grid.json (NY x NX row-major, row 0 north)", "years": []}
    for y in years_avail:
        arr, ncomp = monthly[y]
        obj = {"year": y, "source": "modis-mod13q1-v061", "unit": "NDVI", "status": "DATA",
               "nComposites": ncomp, "months": [dec_list(arr[mo], 3) for mo in range(12)]}
        write_json(OUT / f"{y}.json", obj)
        index["years"].append({"year": y, "file": f"region/ndvi/{y}.json", "nComposites": ncomp,
                               "meanNdviByMonth": [round(float(np.nanmean(arr[mo])), 3) if np.isfinite(arr[mo]).any() else None
                                                   for mo in range(12)]})
    index["climatology"] = {"years": clim_years, "layers": [f"ndvi_m{m:02d}" for m in range(1, 13)], "stats": clim_stats}
    write_json(OUT / "index.json", index, indent=1)
    record_status("06_ndvi", "composites", len(items))
    record_status("06_ndvi", "range", [items[0]["start"], items[-1]["start"]])
    record_status("06_ndvi", "meanGoodLandFraction", float(np.mean(good_frac)))
    record_status("06_ndvi", "goodFracByComposite", {it["start"]: round(g, 3) for it, g in zip(items, good_frac)})
    log(f"mean good land-pixel fraction {np.mean(good_frac):.3f}")

    upsert_dataset({
        "id": "modis-mod13q1-v061",
        "title": "MODIS/Terra Vegetation Indices 16-Day L3 Global 250 m SIN Grid, MOD13Q1 v061 (tile h18v05)",
        "provider": "NASA LP DAAC (Didan 2021, doi:10.5067/MODIS/MOD13Q1.061), accessed as COGs from the Microsoft Planetary Computer",
        "url": "https://planetarycomputer.microsoft.com/dataset/modis-13Q1-061",
        "licence": "NASA EOSDIS data: no restrictions on use (public domain); cite the DOI",
        "attribution": "Didan, K. (2021). MODIS/Terra Vegetation Indices 16-Day L3 Global 250m SIN Grid V061. NASA EOSDIS Land Processes DAAC. doi:10.5067/MODIS/MOD13Q1.061. Accessed via Microsoft Planetary Computer.",
        "files": ["public/data/region/grid.json", rel_public(OUT / "index.json")] + [rel_public(OUT / f"{y}.json") for y in years_avail],
        "notes": (f"ORNL DAAC MODIS web service ({ORNL}) tried first: {why}. Fallback to the identical product on the Planetary "
                  f"Computer. {len(items)} composites {items[0]['start']} to {items[-1]['start']}. Climatology {CLIM[0]}-{CLIM[1]}. "
                  f"Composites absent from the Planetary Computer (Terra and Aqua): {', '.join(missing)}; months with no composite are null."),
    })


if __name__ == "__main__":
    main()
