"""Step 03: ESA WorldCover 10 m 2021 v200, per-cell class areas, sea vs inland water.

Reads the region window of tile N36E009 (a COG on AWS) and caches it locally.
The model grid is aligned with the WorldCover pixel grid (1/12000 deg), so a
cell is exactly 150 x 120 pixels and class areas are exact pixel counts times
the ellipsoidal pixel area of that row.

Sea vs inland water
-------------------
WorldCover has one water class (80) for sea, lagoons, lakes and reservoirs,
and leaves some open sea as nodata (0). We separate the open sea by
connectivity with a morphological opening, at 30 m:
  1. water = class 80 or nodata (block fraction >= 0.5 at 30 m)
  2. core  = water pixels farther than R_OPEN from any non-water pixel
     (Euclidean distance transform). This cuts every channel narrower than
     2 * R_OPEN: the Bizerte canal, the La Goulette channels of the Lake of
     Tunis, the Ghar el Melh inlet and the Medjerda mouth.
  3. open-sea core = core components that touch the north or east bbox edge
     (the Mediterranean and the Gulf of Tunis) and are larger than 10 km2.
  4. sea = water pixels within R_OPEN of the open-sea core (dilation back),
     then refined to 10 m (a 10 m pixel is sea if it is water or nodata and its
     30 m block is sea).
Lagoons (Lake of Tunis, Ghar el Melh, Bizerte lagoon, Ichkeul) are therefore
inland water, which is what the larval habitat and bird layers need. The
landmarks in region.json are checked. Narrow harbours or bays (narrower than
2 * R_OPEN) may be counted as inland water; this is a small area and is
reported. Natural Earth 10 m land is used as an independent check.
"""
import numpy as np
import rasterio
from rasterio.windows import from_bounds
from scipy import ndimage

from common import (BBOX, CACHE, NX, NY, WORK, W, N, S, E, REGION, row_area_km2, log, save_layer, setup_gdal,
                    upsert_dataset, record_status, write_json, download, read_json)

URL = "https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N36E009_Map.tif"
LOCAL = CACHE / "worldcover" / "worldcover_2021_v200_bbox.tif"
SEA10 = WORK / "sea_mask_10m.npy"
R_OPEN_M = 400.0
CLASSES = {10: "tree", 20: "shrub", 30: "grass", 40: "crop", 50: "built", 60: "bare", 70: "snow",
           80: "water", 90: "wetland", 95: "mangrove", 100: "moss"}
NE_LAND = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_land.geojson"


def fetch_window():
    if LOCAL.exists():
        with rasterio.open(LOCAL) as ds:
            return ds.read(1), ds.transform
    setup_gdal()
    LOCAL.parent.mkdir(parents=True, exist_ok=True)
    with rasterio.open(URL) as ds:
        win = from_bounds(W, S, E, N, ds.transform).round_offsets().round_lengths()
        log(f"reading WorldCover window {win}")
        a = ds.read(1, window=win)
        tr = ds.window_transform(win)
        prof = ds.profile.copy()
    prof.update(width=a.shape[1], height=a.shape[0], transform=tr, compress="deflate", tiled=True,
                blockxsize=512, blockysize=512)
    with rasterio.open(LOCAL, "w", **prof) as dst:
        dst.write(a, 1)
    return a, tr


def main():
    wc, tr = fetch_window()
    assert wc.shape == (NY * 120, NX * 150), wc.shape
    assert abs(tr.c - W) < 1e-9 and abs(tr.f - N) < 1e-9
    log(f"WorldCover window {wc.shape}")
    vals, cnts = np.unique(wc, return_counts=True)
    counts = dict(zip(vals.tolist(), cnts.tolist()))
    log(f"class pixel counts {counts}")

    # ---- sea separation at 30 m
    water10 = (wc == 80) | (wc == 0)
    h3, w3 = wc.shape[0] // 3, wc.shape[1] // 3
    water30 = water10.reshape(h3, 3, w3, 3).mean(axis=(1, 3)) >= 0.5
    px30_m = 30.0 * np.cos(np.deg2rad((N + S) / 2)) ** 0  # lat spacing about 27.8 m, lon about 22.2 m
    # Anisotropic sampling: pass the real pixel size to the distance transform
    lat_m = (1 / 4000) * 111_000.0
    lon_m = (1 / 4000) * 111_320.0 * np.cos(np.deg2rad((N + S) / 2))
    dist_in = ndimage.distance_transform_edt(water30, sampling=(lat_m, lon_m))
    core = dist_in > R_OPEN_M
    lab, nlab = ndimage.label(core)
    touch = set(np.unique(lab[0, :])) | set(np.unique(lab[:, -1]))
    touch.discard(0)
    sizes = ndimage.sum(np.ones_like(lab), lab, index=np.arange(1, nlab + 1))
    px_km2 = lat_m * lon_m / 1e6
    sea_ids = [i for i in touch if sizes[i - 1] * px_km2 > 10]
    sea_core = np.isin(lab, sea_ids)
    dist_out = ndimage.distance_transform_edt(~sea_core, sampling=(lat_m, lon_m))
    sea30 = water30 & (dist_out <= R_OPEN_M + 1e-6)
    # include the fill: any 30 m water pixel connected to the sea core without
    # crossing a narrow channel is already covered; remaining water is inland
    sea10 = np.repeat(np.repeat(sea30, 3, axis=0), 3, axis=1) & water10
    np.save(SEA10, np.packbits(sea10, axis=None))
    write_json(WORK / "sea_mask_10m_meta.json", {"shape": list(sea10.shape), "transform": list(tr)[:6],
                                                 "packed": "numpy packbits, row-major"})
    log(f"sea core components: {sea_ids} of {nlab}; sea pixels {sea10.sum()}")

    # landmark checks: every lagoon landmark must be inland water or wetland, not sea
    checks = []
    for lm in REGION["landmarks"]:
        r = int((N - lm["lat"]) * 12000)
        c = int((lm["lon"] - W) * 12000)
        r0, r1, c0, c1 = max(r - 15, 0), r + 15, max(c - 15, 0), c + 15
        win_cls = wc[r0:r1, c0:c1]
        win_sea = sea10[r0:r1, c0:c1]
        checks.append({"name": lm["name"], "lon": lm["lon"], "lat": lm["lat"],
                       "dominantClass": int(np.bincount(win_cls.ravel()).argmax()),
                       "seaFractionAround300m": float(win_sea.mean())})
        log(f"  landmark {lm['name']}: dominant class {checks[-1]['dominantClass']}, "
            f"sea fraction {checks[-1]['seaFractionAround300m']:.2f}")

    # ---- per-cell areas (exact: 150 x 120 WorldCover pixels per cell)
    cell_area = row_area_km2()  # per row
    pix_area_row = cell_area / (120 * 150)
    blocks = wc.reshape(NY, 120, NX, 150)
    sea_b = sea10.reshape(NY, 120, NX, 150)
    out = {}
    for cls, name in CLASSES.items():
        cnt = (blocks == cls).sum(axis=(1, 3)).astype(float)
        out[name] = cnt * pix_area_row[:, None]
    sea_cnt = sea_b.sum(axis=(1, 3)).astype(float)
    nod_cnt = (blocks == 0).sum(axis=(1, 3)).astype(float)
    sea_km2 = sea_cnt * pix_area_row[:, None]
    sea_frac = sea_cnt / (120 * 150)
    water_sea = ((blocks == 80) & sea_b).sum(axis=(1, 3)).astype(float) * pix_area_row[:, None]
    inland_water = out["water"] - water_sea
    nodata_inland = ((blocks == 0) & ~sea_b).sum(axis=(1, 3)).astype(float)
    land = (sea_frac < 0.5).astype(float)

    src = "esa-worldcover-2021-v200"
    for name, lid in [("tree", "lc_tree"), ("shrub", "lc_shrub"), ("grass", "lc_grass"), ("crop", "lc_crop"),
                      ("built", "lc_built"), ("bare", "lc_bare"), ("water", "lc_water"),
                      ("wetland", "lc_wetland")]:
        code = [k for k, v in CLASSES.items() if v == name][0]
        desc = f"Area of WorldCover class {code} ({name}) in the cell"
        if name == "water":
            desc += " (all permanent water bodies including sea; see inlandWaterKm2 for lagoons, lakes and reservoirs only)"
        if name == "wetland":
            desc += " (herbaceous wetland, includes sebkha margins and Ichkeul marshes)"
        save_layer(lid, out[name], "km2", src, desc, digits=3)
    save_layer("seaFrac", sea_frac, "fraction", src,
               "Fraction of the cell that is open sea (WorldCover water or nodata connected to the Mediterranean by channels wider than 800 m)",
               digits=3)
    save_layer("land", land, "0/1", src, "1 when less than 50 percent of the cell is open sea", digits=1)
    save_layer("inlandWaterKm2", inland_water, "km2", src,
               "WorldCover water (class 80) not connected to the open sea: lagoons, lakes, reservoirs, rivers", digits=3)
    other = {k: float(out[k].sum()) for k in ("snow", "mangrove", "moss")}

    # ---- independent check against Natural Earth 10 m land
    ne_check = None
    try:
        from shapely.geometry import shape, box
        from shapely import prepared
        import shapely
        ne_path = download(NE_LAND, CACHE / "naturalearth" / "ne_10m_land.geojson")
        gj = read_json(ne_path)
        bb = box(W - 0.1, S - 0.1, E + 0.1, N + 0.1)
        geoms = [shape(f["geometry"]) for f in gj["features"]]
        land_ne = shapely.union_all([g.intersection(bb) for g in geoms if g.intersects(bb)])
        lon2d = W + (np.arange(NX) + 0.5) * 0.0125
        lat2d = N - (np.arange(NY) + 0.5) * 0.01
        LON, LAT = np.meshgrid(lon2d, lat2d)
        inside = shapely.contains_xy(land_ne, LON, LAT)
        agree = float(((inside == 1) == (land == 1)).mean())
        ne_check = {"cellCenterAgreement": agree, "neLandCells": int(inside.sum()), "ourLandCells": int(land.sum()),
                    "ourLandNotNE": int(((land == 1) & ~inside).sum()), "neLandNotOurs": int(((land == 0) & inside).sum())}
        log(f"  Natural Earth 10 m land check: {ne_check}")
    except Exception as e:  # noqa
        log(f"  Natural Earth check failed: {e!r}")

    stats = {"classPixelCounts": {str(k): v for k, v in counts.items()},
             "classAreaKm2": {CLASSES.get(k, "nodata" if k == 0 else str(k)): None for k in counts},
             "seaKm2": float(sea_km2.sum()), "inlandWaterKm2": float(inland_water.sum()),
             "nodataInlandPixels": int(nodata_inland.sum()), "nodataPixels": int(counts.get(0, 0)),
             "landCells": int(land.sum()), "seaCells": int((1 - land).sum()),
             "zeroClassesKm2": other, "openingRadiusM": R_OPEN_M, "landmarkChecks": checks,
             "naturalEarthCheck": ne_check}
    for name in CLASSES.values():
        stats["classAreaKm2"][name] = float(out[name].sum())
    stats["classAreaKm2"].pop("nodata", None)
    record_status("03_landcover", "stats", stats)
    write_json(WORK / "landcover_stats.json", stats, indent=1)

    upsert_dataset({
        "id": "esa-worldcover-2021-v200",
        "title": "ESA WorldCover 10 m 2021 v200, tile N36E009",
        "provider": "European Space Agency (ESA) WorldCover consortium, hosted on AWS Open Data",
        "url": URL,
        "licence": "CC BY 4.0",
        "attribution": "(c) ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium. Zanaga et al. 2022, doi:10.5281/zenodo.7254221",
        "files": ["public/data/region/grid.json"],
        "notes": ("Region window read from the COG and cached. Per-cell class areas are exact pixel counts (grid aligned "
                  "with the 1/12000 deg WorldCover grid). Open sea separated from lagoons by connectivity of water to "
                  f"the north and east bbox edges after a {int(R_OPEN_M)} m morphological opening; lagoons are inland water."),
    })
    upsert_dataset({
        "id": "natural-earth-10m-land",
        "title": "Natural Earth 10 m physical land polygons (ne_10m_land)",
        "provider": "Natural Earth (naturalearthdata.com), via the official natural-earth-vector GitHub repository",
        "url": NE_LAND,
        "licence": "Public domain",
        "attribution": "Made with Natural Earth. Free vector and raster map data @ naturalearthdata.com.",
        "files": ["public/data/planet/landmask.png"],
        "notes": "Used as an independent check of the region land mask and to rasterise the planet land mask.",
    })


if __name__ == "__main__":
    main()
