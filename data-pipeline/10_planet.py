"""Step 10: planet-scale display layers (display only, DATA-DRIVEN tier).

- earth_day.jpg: NASA Blue Marble Next Generation, July 2004, with topography
  and bathymetry, 21600 x 10800 source, Lanczos to 8192 x 4096 (and 16384 x 8192)
- earth_night.jpg: NASA Black Marble 2016 colour (3 km, 13500 x 6750), to 8192 x 4096
- clouds.jpg: Blue Marble cloud composite. The 8192 px version lives on
  eoimages.gsfc.nasa.gov, which timed out on 2026-11-21; the 2048 x 1024 version
  on NASA's current asset host is shipped at native size (no upsampling).
- landmask.png: Natural Earth 10 m land rasterised at 4096 x 2048 (255 land)
- bump.png: NOAA ETOPO 2022 60 arc-second surface elevation, area-averaged to
  4096 x 2048, 8-bit (see meta.json for the mapping)
- countries.geojson: Natural Earth 110 m admin 0 countries with ISO3
- tempanom_<year>_<season>.json: NASA GISTEMP v4 (1200 km smoothing) seasonal
  anomaly vs 1951-1980 for JJA and SON of 2012, 2018 and the latest complete season
"""
import gzip
import shutil
import datetime as dt

import numpy as np
import rasterio
from rasterio import features
from rasterio.enums import Resampling
from rasterio.transform import from_origin
from PIL import Image

from common import (CACHE, PUBLIC, download, log, read_json, record_status, upsert_dataset, write_json, rel_public,
                    session)

OUT = PUBLIC / "planet"
CD = CACHE / "planet"
A = "https://assets.science.nasa.gov/content/dam/science/esd/eo/images"
BMNG = A + "/bmng/bmng-topography-bathymetry/july/world.topo.bathy.200407.3x21600x10800.jpg"
BMNG_PAGE = "https://visibleearth.nasa.gov/images/73751/july-blue-marble-next-generation-w-topography-and-bathymetry"
BLACK = A + "/imagerecords/144000/144898/BlackMarble_2016_3km.jpg"
BLACK_PAGE = "https://visibleearth.nasa.gov/images/144898/earth-at-night-black-marble-2016-color-maps"
CLOUD_8K = "https://eoimages.gsfc.nasa.gov/images/imagerecords/57000/57747/cloud_combined_8192.tif"
CLOUD_2K = "https://assets.science.nasa.gov/content/dam/science/esd/eo/content-feature/bluemarble/images/cloud_combined_2048.jpg"
CLOUD_PAGE = "https://earthobservatory.nasa.gov/features/BlueMarble/BlueMarble_2002.php"
NE_LAND = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_land.geojson"
NE_COUNTRIES = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_110m_admin_0_countries.geojson"
ETOPO = "https://www.ngdc.noaa.gov/mgg/global/relief/ETOPO2022/data/60s/60s_surface_elev_gtif/ETOPO_2022_v1_60s_N90W180_surface.tif"
GISTEMP = "https://data.giss.nasa.gov/pub/gistemp/gistemp1200_GHCNv4_ERSSTv5.nc.gz"

Image.MAX_IMAGE_PIXELS = None  # NASA mosaics exceed PIL's default bomb limit


def resize_jpeg(src, dst, size, quality=90, draft=None):
    im = Image.open(src)
    if draft:
        im.draft("RGB", draft)
    im = im.convert("RGB")
    log(f"  {src.name}: {im.size} -> {size}")
    im.resize(size, Image.LANCZOS).save(dst, quality=quality, optimize=True, progressive=True)
    return im.size


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    meta = {"tier": "DATA-DRIVEN", "note": "Display layers only; nothing here drives the simulation.", "files": {}}

    # ---- day
    src = download(BMNG, CD / "world.topo.bathy.200407.3x21600x10800.jpg")
    native = (21600, 10800)
    if not (OUT / "earth_day.jpg").exists() or not (OUT / "earth_day_16k.jpg").exists():
        native = resize_jpeg(src, OUT / "earth_day.jpg", (8192, 4096))
        resize_jpeg(src, OUT / "earth_day_16k.jpg", (16384, 8192), quality=88)
    credit_bm = "NASA Earth Observatory, Blue Marble Next Generation (Reto Stockli, NASA GSFC), July 2004, with topography and bathymetry"
    meta["files"]["earth_day.jpg"] = {"source": "nasa-bmng-july-topo-bathy", "native": list(native), "size": [8192, 4096],
                                      "projection": "equirectangular (plate carree), lon -180..180, lat 90..-90",
                                      "month": "July 2004", "credit": credit_bm}
    meta["files"]["earth_day_16k.jpg"] = dict(meta["files"]["earth_day.jpg"], size=[16384, 8192],
                                              note="high quality tier; 16384 px exceeds the max texture size of some GPUs")

    # ---- night
    src = download(BLACK, CD / "BlackMarble_2016_3km.jpg")
    native = (13500, 6750)
    if not (OUT / "earth_night.jpg").exists():
        native = resize_jpeg(src, OUT / "earth_night.jpg", (8192, 4096))
    credit_night = "NASA Earth Observatory images by Joshua Stevens, using Suomi NPP VIIRS data from Miguel Roman, NASA GSFC (Black Marble 2016)"
    meta["files"]["earth_night.jpg"] = {"source": "nasa-black-marble-2016", "native": list(native), "size": [8192, 4096],
                                        "projection": "equirectangular", "credit": credit_night}

    # ---- clouds
    cloud_note = None
    try:
        r = session().head(CLOUD_8K, timeout=20)
        ok8 = r.status_code == 200
    except Exception as e:
        ok8, cloud_note = False, f"eoimages.gsfc.nasa.gov unreachable: {e.__class__.__name__}"
    if ok8:
        src = download(CLOUD_8K, CD / "cloud_combined_8192.tif")
        im = Image.open(src).convert("L")
        im.save(OUT / "clouds.jpg", quality=88, optimize=True)
        csize, cnative = im.size, im.size
    else:
        src = download(CLOUD_2K, CD / "cloud_combined_2048.jpg")
        im = Image.open(src).convert("L")
        im.save(OUT / "clouds.jpg", quality=92, optimize=True)
        csize, cnative = im.size, im.size
        log(f"  clouds: 8192 px source not reachable ({cloud_note}); shipped native {csize}")
    meta["files"]["clouds.jpg"] = {"source": "nasa-bmng-clouds", "native": list(cnative), "size": list(csize),
                                   "projection": "equirectangular", "channels": "greyscale, white = cloud",
                                   "credit": "NASA Goddard Space Flight Center, Blue Marble cloud composite (Reto Stockli, Terra MODIS)",
                                   "note": cloud_note or "8192 px version"}

    # ---- land mask
    land = read_json(download(NE_LAND, CACHE / "naturalearth" / "ne_10m_land.geojson"))
    tr = from_origin(-180, 90, 360 / 4096, 180 / 2048)
    m = features.rasterize([(f["geometry"], 255) for f in land["features"]], out_shape=(2048, 4096), transform=tr,
                           fill=0, dtype="uint8")
    Image.fromarray(m, "L").save(OUT / "landmask.png", optimize=True)
    meta["files"]["landmask.png"] = {"source": "natural-earth-10m-land", "size": [4096, 2048], "values": "255 land, 0 water",
                                     "landFraction": round(float((m > 0).mean()), 4), "projection": "equirectangular"}

    # ---- bump from ETOPO 2022
    et = download(ETOPO, CD / "ETOPO_2022_v1_60s_N90W180_surface.tif", timeout=1800)
    with rasterio.open(et) as ds:
        z = ds.read(1, out_shape=(2048, 4096), resampling=Resampling.average).astype("float64")
    zmin, zmax = float(z.min()), float(z.max())
    # land relief gets the upper half of the range with a square-root curve so
    # low relief stays visible; ocean depth the lower half, linear.
    v = np.where(z >= 0, 128 + 127 * np.sqrt(np.clip(z, 0, 6000) / 6000.0), 127 * (1 - np.clip(-z, 0, 8000) / 8000.0))
    Image.fromarray(np.round(v).astype("uint8"), "L").save(OUT / "bump.png", optimize=True)
    meta["files"]["bump.png"] = {"source": "noaa-etopo-2022", "size": [4096, 2048], "projection": "equirectangular",
                                 "elevationRangeM": [round(zmin), round(zmax)],
                                 "encoding": "v >= 128: land, elev_m = ((v - 128) / 127)^2 * 6000 (capped at 6000 m); v <= 127: sea, depth_m = (1 - v / 127) * 8000 (capped)",
                                 "resampling": "area average from 60 arc-seconds"}

    # ---- countries
    cj = read_json(download(NE_COUNTRIES, CACHE / "naturalearth" / "ne_110m_admin_0_countries.geojson"))

    def rnd(x):
        if isinstance(x, list):
            if x and isinstance(x[0], (int, float)):
                return [round(x[0], 3), round(x[1], 3)]
            return [rnd(y) for y in x]
        return x
    feats = []
    for f in cj["features"]:
        p = f["properties"]
        iso = p.get("ISO_A3")
        if not iso or iso == "-99":
            iso = p.get("ISO_A3_EH") if p.get("ISO_A3_EH") not in (None, "-99") else p.get("ADM0_A3")
        feats.append({"type": "Feature", "properties": {"name": p.get("NAME"), "nameLong": p.get("NAME_LONG"), "iso3": iso,
                                                        "adm0": p.get("ADM0_A3"), "continent": p.get("CONTINENT"),
                                                        "region": p.get("REGION_UN")},
                      "geometry": {"type": f["geometry"]["type"], "coordinates": rnd(f["geometry"]["coordinates"])}})
    write_json(OUT / "countries.geojson", {"type": "FeatureCollection", "features": feats,
                                           "attribution": "Made with Natural Earth (public domain)"})
    meta["files"]["countries.geojson"] = {"source": "natural-earth-110m-countries", "features": len(feats)}

    # ---- GISTEMP seasonal anomalies
    gz = download(GISTEMP, CD / "gistemp1200_GHCNv4_ERSSTv5.nc.gz")
    nc_path = CD / "gistemp1200_GHCNv4_ERSSTv5.nc"
    if not nc_path.exists() or nc_path.stat().st_mtime < gz.stat().st_mtime:
        with gzip.open(gz, "rb") as fi, open(nc_path, "wb") as fo:
            shutil.copyfileobj(fi, fo)
    import netCDF4
    ds = netCDF4.Dataset(nc_path)
    t = ds.variables["time"]
    dates = netCDF4.num2date(t[:], t.units, only_use_cftime_datetimes=False)
    ym = [(d.year, d.month) for d in dates]
    lat = np.array(ds.variables["lat"][:])
    lon = np.array(ds.variables["lon"][:])
    ta = ds.variables["tempanom"]
    last = ym[-1]
    log(f"  GISTEMP {ym[0]}..{last}, grid {len(lat)}x{len(lon)}")

    def season(year, months):
        idx = [ym.index((year, mm)) for mm in months if (year, mm) in ym]
        if len(idx) < 3:
            return None
        a = np.ma.filled(ta[idx, :, :].astype("float64"), np.nan)
        return np.nanmean(a, axis=0) if np.isfinite(a).all(axis=0).any() else None

    seasons = {"JJA": [6, 7, 8], "SON": [9, 10, 11]}
    latest = {}
    for sname, mm in seasons.items():
        y = last[0]
        while (y, mm[-1]) not in ym:
            y -= 1
        latest[sname] = y
    targets = sorted({(y, s) for s in seasons for y in (2012, 2018, latest[s])})
    order = np.argsort(-lat)  # north first
    temp_files = []
    for y, sname in targets:
        mm = seasons[sname]
        idx = [ym.index((y, m_)) for m_ in mm]
        a = np.ma.filled(ta[idx, :, :].astype("float64"), np.nan)
        full = np.isfinite(a).all(axis=0)
        mean = np.where(full, a.mean(axis=0), np.nan)[order, :]
        obj = {"lon0": float(lon[0]), "lat0": float(lat[order][0]), "dLon": float(lon[1] - lon[0]),
               "dLat": float(lat[order][1] - lat[order][0]), "nx": int(len(lon)), "ny": int(len(lat)),
               "order": "values[row * nx + col], row 0 = north, lon = lon0 + col*dLon, lat = lat0 + row*dLat (cell centres)",
               "values": [None if not np.isfinite(v) else round(float(v), 2) for v in mean.ravel()],
               "unit": "K", "baseline": "1951-1980", "season": sname, "year": y,
               "months": [f"{y}-{m_:02d}" for m_ in mm], "smoothing": "1200 km", "source": "nasa-gistemp-v4",
               "missingMeaning": "null where any month of the season is missing"}
        p = OUT / f"tempanom_{y}_{sname.lower()}.json"
        write_json(p, obj)
        temp_files.append(rel_public(p))
        fin = mean[np.isfinite(mean)]
        # Tunisia cell check (37 N, 10 E)
        ii = int(np.argmin(np.abs(lat[order] - 37)))
        jj = int(np.argmin(np.abs(lon - 10)))
        log(f"  tempanom {y} {sname}: global cell mean {fin.mean():.2f} K, Tunisia cell {mean[ii, jj]:.2f} K, nulls {np.isnan(mean).sum()}")
        meta["files"][p.name] = {"source": "nasa-gistemp-v4", "year": y, "season": sname,
                                 "tunisiaCellAnomalyK": None if not np.isfinite(mean[ii, jj]) else round(float(mean[ii, jj]), 2),
                                 "areaUnweightedMeanK": round(float(fin.mean()), 3)}
    ds.close()
    meta["gistempLastMonth"] = f"{last[0]}-{last[1]:02d}"
    meta["latestCompleteSeason"] = latest
    if (OUT / "gbif_migrants.json").exists():
        meta["files"]["gbif_migrants.json"] = {"source": "gbif-occurrences-migrants"}
    write_json(OUT / "meta.json", meta, indent=1)
    record_status("10_planet", "clouds", meta["files"]["clouds.jpg"])
    record_status("10_planet", "gistemp", {"last": meta["gistempLastMonth"], "latest": latest})

    upsert_dataset({"id": "nasa-bmng-july-topo-bathy", "title": "Blue Marble Next Generation w/ Topography and Bathymetry, July 2004 (21600 x 10800)",
                    "provider": "NASA Earth Observatory / NASA Visible Earth", "url": BMNG,
                    "licence": "NASA imagery, public domain (NASA media usage guidelines; credit requested)",
                    "attribution": credit_bm, "files": [rel_public(OUT / "earth_day.jpg"), rel_public(OUT / "earth_day_16k.jpg")],
                    "notes": f"Visible Earth record page: {BMNG_PAGE}. Lanczos downsampled."})
    upsert_dataset({"id": "nasa-black-marble-2016", "title": "Earth at Night (Black Marble) 2016 Color Maps, 3 km (13500 x 6750)",
                    "provider": "NASA Earth Observatory / NASA Visible Earth", "url": BLACK,
                    "licence": "NASA imagery, public domain (credit requested)", "attribution": credit_night,
                    "files": [rel_public(OUT / "earth_night.jpg")], "notes": f"Record page: {BLACK_PAGE}."})
    upsert_dataset({"id": "nasa-bmng-clouds", "title": "Blue Marble cloud composite (cloud_combined)",
                    "provider": "NASA Goddard Space Flight Center / NASA Earth Observatory",
                    "url": CLOUD_8K if ok8 else CLOUD_2K, "licence": "NASA imagery, public domain (credit requested)",
                    "attribution": meta["files"]["clouds.jpg"]["credit"], "files": [rel_public(OUT / "clouds.jpg")],
                    "status": "DATA" if ok8 else "DATA (reduced resolution)",
                    "notes": (f"Page: {CLOUD_PAGE}. " + ("8192 px source." if ok8 else
                              f"8192 px source {CLOUD_8K} not reachable ({cloud_note}); 2048 x 1024 shipped at native size. Manual download listed for HUMAN_TODO."))})
    upsert_dataset({"id": "noaa-etopo-2022", "title": "ETOPO 2022 Global Relief Model, 60 arc-second, surface elevation (GeoTIFF)",
                    "provider": "NOAA National Centers for Environmental Information (NCEI)", "url": ETOPO,
                    "licence": "Public domain (US Government work, NOAA NCEI)",
                    "attribution": "NOAA National Centers for Environmental Information. 2022: ETOPO 2022 15 Arc-Second Global Relief Model. doi:10.25921/fd45-gt74",
                    "files": [rel_public(OUT / "bump.png")], "notes": "Area-averaged to 4096 x 2048 for a bump map."})
    upsert_dataset({"id": "natural-earth-110m-countries", "title": "Natural Earth 110 m Admin 0 Countries",
                    "provider": "Natural Earth, natural-earth-vector repository", "url": NE_COUNTRIES, "licence": "Public domain",
                    "attribution": "Made with Natural Earth. Free vector and raster map data @ naturalearthdata.com.",
                    "files": [rel_public(OUT / "countries.geojson")], "notes": "ISO3 from ISO_A3, else ISO_A3_EH, else ADM0_A3 (France, Norway have -99 in ISO_A3). Coordinates rounded to 3 decimals."})
    upsert_dataset({"id": "nasa-gistemp-v4", "title": "NASA GISS Surface Temperature Analysis v4 (GISTEMP), 2 x 2 deg, 1200 km smoothing (GHCNv4 + ERSSTv5)",
                    "provider": "NASA Goddard Institute for Space Studies", "url": GISTEMP,
                    "licence": "NASA data, public domain (cite GISTEMP Team and Lenssen et al. 2019)",
                    "attribution": f"GISTEMP Team, 2026: GISS Surface Temperature Analysis (GISTEMP), version 4. NASA Goddard Institute for Space Studies. Dataset accessed {dt.date(2026, 11, 21)} at https://data.giss.nasa.gov/gistemp/. Lenssen, N., et al., 2019: J. Geophys. Res. Atmos., 124, 6307-6326, doi:10.1029/2018JD029522",
                    "files": temp_files, "notes": f"Anomalies vs 1951-1980. Last month in file {meta['gistempLastMonth']}; latest complete seasons {latest}."})
    upsert_dataset({"id": "natural-earth-10m-land", "title": "Natural Earth 10 m physical land polygons (ne_10m_land)",
                    "provider": "Natural Earth (naturalearthdata.com), via the official natural-earth-vector GitHub repository",
                    "url": NE_LAND, "licence": "Public domain",
                    "attribution": "Made with Natural Earth. Free vector and raster map data @ naturalearthdata.com.",
                    "files": [rel_public(OUT / "landmask.png")],
                    "notes": "Rasterised for the planet land mask and used as an independent check of the region land mask."})


if __name__ == "__main__":
    main()
