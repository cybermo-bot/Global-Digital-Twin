"""Step 05: FAO Gridded Livestock of the World v4 (GLW 4), reference year 2015.

Horses, cattle, sheep and goats, dasymetric (DA) layer, animals per 5 arc-minute
pixel (about 9 km), from Harvard Dataverse (CC0). The native pixel is much
coarser than the model cell, so heads are resampled by area: each GLW pixel's
animals are split by the share of its area inside the bbox, then distributed
over the model cells it overlaps in proportion to overlap area times the cell
land fraction (1 - seaFrac), so no animals are placed at sea. Totals inside
the bbox are conserved except for GLW pixels that are entirely sea.

The national sum of each layer is also reported (the metadata lists the
sub-national census year used for Tunisia).
"""
import re
import html

import numpy as np
import rasterio
from rasterio.windows import from_bounds

from common import (CACHE, NX, NY, WORK, W, N, S, E, DLON, DLAT, download, load_layer, log, record_status,
                    row_area_km2, save_layer, upsert_dataset, write_json, read_json)

SPECIES = {
    "horses": {"doi": "10.7910/DVN/JJGCTX", "da": 6769681, "meta": 6769680, "code": "Ho"},
    "cattle": {"doi": "10.7910/DVN/LHBICE", "da": 6769711, "meta": 6769709, "code": "Ct"},
    "sheep": {"doi": "10.7910/DVN/VZOYHM", "da": 6769626, "meta": 6769623, "code": "Sh"},
    "goats": {"doi": "10.7910/DVN/YYG6ET", "da": 6769696, "meta": 6769694, "code": "Gt"},
}
ACCESS = "https://dataverse.harvard.edu/api/access/datafile/{id}"
CITE = ("Gilbert M., Nicolas G., Cinardi G., Van Boeckel T.P., Vanwambeke S.O., Wint G.R.W., Robinson T.P. (2018) "
        "Global distribution data for cattle, buffaloes, horses, sheep, goats, pigs, chickens and ducks in 2010. "
        "Sci. Data 5:180227. GLW 4 (2015) layers published by FAO on Harvard Dataverse")


def overlap_1d(a0, a1, b0, b1):
    """Overlap length matrix between intervals a (n) and b (m)."""
    lo = np.maximum(a0[:, None], b0[None, :])
    hi = np.minimum(a1[:, None], b1[None, :])
    return np.clip(hi - lo, 0, None)


def tunisia_row(meta_html):
    t = re.sub(r"<[^>]+>", " ", meta_html)
    t = html.unescape(t)
    t = re.sub(r"\s+", " ", t)
    m = re.search(r"TUN Tunisia (\S+) (\S+) (\S+) (\S+) (.+?) (?=[A-Z]{3} [A-Z][a-z])", t)
    if not m:
        return None
    src = m.group(5).strip()
    try:
        src = src.replace("Ã¨", "è").replace("Ã©", "é")  # double-encoded in the HTML
    except Exception:
        pass
    return {"asrKm": m.group(1), "censusYear": m.group(2), "censusHeads": m.group(3), "faostatHeads": m.group(4),
            "source": src}


def main():
    sea = load_layer("seaFrac")
    assert sea is not None, "run 03_landcover.py first"
    land = 1.0 - sea
    area_row = row_area_km2()
    k_row = area_row / (DLON * DLAT)  # km2 per deg2 in each row
    cw0 = W + np.arange(NX) * DLON
    cw1 = cw0 + DLON
    rn0 = N - np.arange(NY) * DLAT       # north edges
    rs0 = rn0 - DLAT                     # south edges

    summary = {}
    for sp, info in SPECIES.items():
        tif = download(ACCESS.format(id=info["da"]), CACHE / "glw" / f"5_{info['code']}_2015_Da.tif")
        meta = download(ACCESS.format(id=info["meta"]), CACHE / "glw" / f"1_{info['code']}_Metadata.html")
        trow = tunisia_row(meta.read_text(encoding="utf-8", errors="ignore"))
        with rasterio.open(tif) as ds:
            nod = ds.nodata
            win = from_bounds(W - 0.2, S - 0.2, E + 0.2, N + 0.2, ds.transform).round_offsets().round_lengths()
            a = ds.read(1, window=win).astype("float64")
            tr = ds.window_transform(win)
            # national total: Tunisia bbox window (approximate, includes border pixels)
            wtn = from_bounds(7.5, 30.2, 11.6, 37.6, ds.transform).round_offsets().round_lengths()
            tn = ds.read(1, window=wtn).astype("float64")
            res = ds.res
        bad = ~np.isfinite(a) | (a < 0) | ((a == nod) if nod is not None else False)
        a[bad] = 0.0
        tn[~np.isfinite(tn) | (tn < 0)] = 0.0
        # national total inside the Tunisia outline (geoBoundaries ADM1 union, pixel centres)
        from rasterio import features
        gb = read_json(CACHE / "geoboundaries" / "geoBoundaries-TUN-ADM1.geojson")
        with rasterio.open(tif) as ds:
            ttr = ds.window_transform(wtn)
        msk = features.rasterize([(f["geometry"], 1) for f in gb["features"]], out_shape=tn.shape,
                                 transform=ttr, fill=0, dtype="uint8")
        tn = tn * msk
        ny_g, nx_g = a.shape
        gx0 = tr.c + np.arange(nx_g) * tr.a
        gx1 = gx0 + tr.a
        gy_n = tr.f + np.arange(ny_g) * tr.e
        gy_s = gy_n + tr.e
        Ox = overlap_1d(cw0, cw1, gx0, gx1)                 # (NX, nxg) deg
        Oy = overlap_1d(rs0, rn0, gy_s, gy_n)               # (NY, nyg) deg
        # in-bbox fraction of each GLW pixel (by degree area, fine at this scale)
        inx = overlap_1d(np.array([W]), np.array([E]), gx0, gx1)[0] / tr.a
        iny = overlap_1d(np.array([S]), np.array([N]), gy_s, gy_n)[0] / (-tr.e)
        heads_in = a * iny[:, None] * inx[None, :]
        # weights: overlap area (km2) times land fraction, per cell and pixel
        out = np.zeros((NY, NX))
        lost = 0.0
        for i in np.where(iny > 0)[0]:
            for j in np.where(inx > 0)[0]:
                h = heads_in[i, j]
                if h <= 0:
                    continue
                wgt = (Oy[:, i] * k_row)[:, None] * Ox[:, j][None, :] * land
                tot = wgt.sum()
                if tot <= 0:
                    lost += h
                    continue
                out += h * wgt / tot
        bbox_total = float(heads_in.sum())
        log(f"  {sp}: bbox {bbox_total:,.0f} head, placed {out.sum():,.0f}, lost to all-sea pixels {lost:,.0f}, "
            f"Tunisia (inside outline) {tn.sum():,.0f}; census row {trow}")
        save_layer(sp, out, "head", "fao-glw4-2015",
                   f"{sp.capitalize()} per cell, FAO GLW 4 (2015) dasymetric layer at 5 arc-minutes (about 9 km), "
                   "area-resampled to the model grid and redistributed to the land part of each GLW pixel",
                   note="Native resolution about 9 km: within-pixel distribution is uniform over land, so patterns finer than 9 km are not real.",
                   digits=3)
        summary[sp] = {"bboxHeads": bbox_total, "placedHeads": float(out.sum()), "lostToSea": lost,
                       "tunisiaHeads": float(tn.sum()), "nativeResDeg": res[0], "tunisiaCensusRow": trow,
                       "doi": info["doi"]}
    write_json(WORK / "livestock_summary.json", summary, indent=1)
    record_status("05_livestock", "summary", summary)
    upsert_dataset({
        "id": "fao-glw4-2015",
        "title": "FAO Gridded Livestock of the World v4 (GLW 4), 2015, horses, cattle, sheep, goats, dasymetric 5 arc-minute layers",
        "provider": "FAO (Food and Agriculture Organization of the United Nations), Harvard Dataverse",
        "url": "https://dataverse.harvard.edu/dataset.xhtml?persistentId=doi:" + SPECIES["horses"]["doi"],
        "licence": "CC0 1.0 (as published on Harvard Dataverse)",
        "attribution": CITE + "; DOIs " + ", ".join(f"{k}: doi:{v['doi']}" for k, v in SPECIES.items()),
        "files": ["public/data/region/grid.json"],
        "notes": ("DA layers (animals per pixel). Area-resampled to 0.0125 x 0.01 deg and placed on land only. "
                  "For Tunisia the GLW metadata lists sub-national census inputs from the agriculture ministry "
                  "(year shown in docs/data-quality.md); horses are present in GLW 4 so no FAOSTAT-derived estimate was needed."),
    })


if __name__ == "__main__":
    main()
