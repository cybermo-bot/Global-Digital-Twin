"""Step 90: assemble public/data/region/grid.json from the per-cell layers.

Each step script stores its layers in cache/work/layers/<id>.json. This script
checks that every required layer exists (a missing one is written as an all
null layer with status MISSING and a note, never invented), rounds values to
3 or 4 significant digits and writes the grid file.
"""
import numpy as np

from common import (BBOX, NX, NY, DLON, DLAT, LAYERS, PUBLIC, WORK, load_layer, log, read_json, row_area_km2,
                    sig, write_json, record_status)

REQUIRED = (["elevation", "land", "seaFrac", "lc_tree", "lc_shrub", "lc_grass", "lc_crop", "lc_built", "lc_bare",
             "lc_water", "lc_wetland", "inlandWaterKm2", "population", "horses", "cattle", "sheep", "goats"]
            + [f"ndvi_m{m:02d}" for m in range(1, 13)]
            + ["birdObs_peridomestic", "birdObs_wetland", "governorate"])


def main():
    out = {"meta": {"bbox": list(BBOX), "nx": NX, "ny": NY, "dLon": DLON, "dLat": DLAT,
                    "origin": "NW, row-major, row 0 north",
                    "index": "values[row * nx + col]; cell (row, col) spans lon W + col*dLon .. +dLon, lat N - row*dLat .. -dLat",
                    "cellAreaKm2": [round(float(a), 5) for a in row_area_km2()],
                    "nullMeaning": "no data (for example sea cells for NDVI and governorate), never zero-filled",
                    "datasets": "data/sources/datasets.json"},
           "layers": {}, "governorates": []}
    missing = []
    for lid in REQUIRED + sorted(p.stem for p in LAYERS.glob("*.json") if p.stem not in REQUIRED):
        p = LAYERS / f"{lid}.json"
        if not p.exists():
            missing.append(lid)
            out["layers"][lid] = {"unit": None, "source": None, "status": "MISSING",
                                  "description": f"{lid} could not be produced", "note": "see docs/data-quality.md",
                                  "values": [None] * (NX * NY), "stats": None}
            continue
        d = read_json(p)
        digits = d.get("digits", 4)
        a = np.array([np.nan if v is None else v for v in d["values"]], dtype=float)
        if lid in ("land", "governorate"):
            vals = [None if not np.isfinite(v) else int(round(v)) for v in a]
        else:
            vals = [sig(v, digits) for v in a]
        fin = a[np.isfinite(a)]
        stats = None
        if fin.size:
            stats = {"min": sig(fin.min(), 4), "max": sig(fin.max(), 4), "mean": sig(fin.mean(), 4),
                     "sum": sig(fin.sum(), 6), "nonNull": int(fin.size)}
        lay = {"unit": d["unit"], "source": d["source"], "status": d.get("status", "DATA"),
               "description": d["description"], "values": vals, "stats": stats}
        if d.get("note"):
            lay["note"] = d["note"]
        out["layers"][lid] = lay
    gov = read_json(WORK / "governorates.json") if (WORK / "governorates.json").exists() else {"names": []}
    out["governorates"] = gov["names"]
    out["governorateIso"] = gov.get("iso", [])
    path = PUBLIC / "region" / "grid.json"
    write_json(path, out)
    log(f"grid.json: {len(out['layers'])} layers, missing {missing}, {path.stat().st_size / 1e6:.2f} MB")
    record_status("90_grid", "missing", missing)
    record_status("90_grid", "layers", list(out["layers"]))


if __name__ == "__main__":
    main()
