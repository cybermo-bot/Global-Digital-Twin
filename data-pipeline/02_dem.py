"""Step 02: Copernicus DEM GLO-30 (AWS open data, COG tiles).

Downloads the four 1x1 degree tiles N36/N37 x E009/E010 to cache/dem, mosaics
them on the region bbox at native resolution (1 arc-second), then writes
  (a) layer 'elevation': mean elevation per model cell (average resampling)
  (b) public/data/region/terrain/heightmap.png: 2400 x 1600 px at 0.0005 deg,
      Terrarium RGB (elevation = R*256 + G + B/256 - 32768), plus meta.json
The village heightmap (c) is made in 08_village.py from the same mosaic.
"""
import numpy as np
import rasterio
from rasterio.merge import merge
from rasterio.transform import from_origin
from rasterio.warp import reproject, Resampling
from PIL import Image

from common import (BBOX, CACHE, NX, NY, PUBLIC, WORK, W, N, S, E, download, grid_transform, log,
                    save_layer, setup_gdal, terrarium_rgb, terrarium_decode, upsert_dataset, write_json,
                    rel_public, record_status)

TILES = ["N36_00_E009_00", "N36_00_E010_00", "N37_00_E009_00", "N37_00_E010_00"]
BASE = "https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_{t}_DEM/Copernicus_DSM_COG_10_{t}_DEM.tif"
MOSAIC = WORK / "dem_mosaic.tif"
OUT = PUBLIC / "region" / "terrain"
ATTR = ("Produced using Copernicus WorldDEM-30 (c) DLR e.V. 2010-2014 and (c) Airbus Defence and Space GmbH "
        "2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.")


def main():
    setup_gdal()
    paths = []
    for t in TILES:
        p = CACHE / "dem" / f"Copernicus_DSM_COG_10_{t}_DEM.tif"
        download(BASE.format(t=t), p)
        paths.append(p)

    if not MOSAIC.exists():
        srcs = [rasterio.open(p) for p in paths]
        res = srcs[0].res
        log(f"tile res {res}")
        # Tiles are pixel-is-point (edges offset by half a pixel). Merge on the
        # native pixel grid with a 0.02 deg margin so no resampling happens here.
        x0, y0 = srcs[0].transform.c, srcs[0].transform.f
        rx, ry = res
        m = 0.02
        left = x0 + np.floor((W - m - x0) / rx) * rx
        right = x0 + np.ceil((E + m - x0) / rx) * rx
        top = y0 - np.floor((y0 - (N + m)) / ry) * ry
        bottom = y0 - np.ceil((y0 - (S - m)) / ry) * ry
        arr, tr = merge(srcs, bounds=(left, bottom, right, top), res=res, nodata=-32767,
                        resampling=Resampling.nearest)
        prof = srcs[0].profile.copy()
        prof.update(driver="GTiff", width=arr.shape[2], height=arr.shape[1], transform=tr, count=1,
                    dtype="float32", nodata=-32767, compress="deflate", tiled=True, blockxsize=512,
                    blockysize=512, predictor=3)
        for s in srcs:
            s.close()
        with rasterio.open(MOSAIC, "w", **prof) as dst:
            dst.write(arr[0].astype("float32"), 1)
    with rasterio.open(MOSAIC) as ds:
        dem = ds.read(1)
        tr = ds.transform
        crs = ds.crs
        nod = ds.nodata
    dem = np.where(dem == nod, np.nan, dem)
    log(f"mosaic {dem.shape}, nan {np.isnan(dem).sum()}, min {np.nanmin(dem):.1f} max {np.nanmax(dem):.1f}")
    if np.isnan(dem).any():
        log("WARNING: mosaic has gaps")

    # (a) mean elevation per model cell
    cell = np.full((NY, NX), np.nan, dtype="float64")
    reproject(dem.astype("float64"), cell, src_transform=tr, src_crs=crs, dst_transform=grid_transform(),
              dst_crs=crs, resampling=Resampling.average, src_nodata=np.nan, dst_nodata=np.nan)
    save_layer("elevation", cell, "m", "copernicus-dem-glo30",
               "Mean surface elevation of the cell (Copernicus DEM GLO-30, EGM2008 heights; sea surface is 0 m)",
               digits=4)

    # (b) region heightmap 2400 x 1600 at 0.0005 deg
    w_px, h_px, step = 2400, 1600, 0.0005
    hm = np.full((h_px, w_px), np.nan, dtype="float64")
    reproject(dem.astype("float64"), hm, src_transform=tr, src_crs=crs, dst_transform=from_origin(W, N, step, step),
              dst_crs=crs, resampling=Resampling.average, src_nodata=np.nan, dst_nodata=np.nan)
    nan_px = int(np.isnan(hm).sum())
    rgb = terrarium_rgb(hm)
    OUT.mkdir(parents=True, exist_ok=True)
    Image.fromarray(rgb, "RGB").save(OUT / "heightmap.png", optimize=True)
    back = terrarium_decode(np.asarray(Image.open(OUT / "heightmap.png").convert("RGB")))
    err = np.nanmax(np.abs(back - np.nan_to_num(hm, nan=0.0)))
    log(f"heightmap written, roundtrip max error {err:.4f} m, nan px {nan_px}")
    meta = {
        "bbox": list(BBOX), "width": w_px, "height": h_px, "pixelDeg": step,
        "crs": "EPSG:4326", "origin": "NW corner, row 0 north",
        "minElevation": round(float(np.nanmin(hm)), 2), "maxElevation": round(float(np.nanmax(hm)), 2),
        "encoding": "terrarium", "decode": "elevation_m = R*256 + G + B/256 - 32768",
        "verticalDatum": "EGM2008 geoid", "resampling": "area average from 1 arc-second (about 30 m)",
        "source": "copernicus-dem-glo30", "attribution": ATTR, "missingPixels": nan_px,
        "note": "Sea and lagoon surfaces are 0 m or flattened water levels in the source DEM (DSM: includes buildings and trees).",
    }
    write_json(OUT / "meta.json", meta, indent=1)
    record_status("02_dem", "roundtripErrorM", float(err))
    record_status("02_dem", "mosaicShape", list(dem.shape))
    record_status("02_dem", "mosaicMinMax", [float(np.nanmin(dem)), float(np.nanmax(dem))])

    upsert_dataset({
        "id": "copernicus-dem-glo30",
        "title": "Copernicus DEM GLO-30 (30 m digital surface model), tiles N36E009, N36E010, N37E009, N37E010",
        "provider": "European Space Agency / Copernicus, hosted on AWS Open Data (copernicus-dem-30m)",
        "url": "https://copernicus-dem-30m.s3.amazonaws.com/",
        "licence": "Copernicus DEM GLO-30 public licence (free for any use, attribution required)",
        "attribution": ATTR,
        "files": [rel_public(OUT / "heightmap.png"), rel_public(OUT / "meta.json"), "public/data/region/grid.json",
                  "public/data/village/heightmap.png"],
        "notes": "Whole COG tiles cached (about 4 x 30 MB). Cell mean elevation and region heightmap by area averaging; village heightmap by bicubic resampling to about 5 m.",
    })


if __name__ == "__main__":
    main()
