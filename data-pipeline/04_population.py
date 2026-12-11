"""Step 04: WorldPop population per cell, compared with the INS 2024 census.

WorldPop Global2 R2025A v1, constrained 100 m (3 arc-second) Tunisia, year 2024
(chosen to match the census year; R2025A also lists 2025 to 2030, which are
projections). Persons per model cell are summed by pixel centre (mass
preserving). The full-country raster is also summed per governorate
(geoBoundaries ADM1) and compared with INS RGPH 2024 governorate totals,
aggregated from the INS sector table (Population_Secteur_Age_Sexe_Dynamique.xlsx).
The census age structure of the governorates intersecting the region is
written to public/data/region/census_2024.json.
"""
import sys
import unicodedata

import numpy as np
import rasterio
from rasterio import features
from rasterio.windows import from_bounds

from common import (CACHE, NX, NY, PUBLIC, WORK, W, N, S, E, cell_of, download, http_json, log, read_json,
                    record_status, save_layer, setup_gdal, upsert_dataset, write_json, rel_public)

API = "https://hub.worldpop.org/rest/data/pop/G2_CN_POP_R25A_100m?iso3=TUN"
YEAR = "2024"
INS_URL = "https://www.ins.tn/sites/default/files-ftp3/files/2025-05/Population_Secteur_Age_Sexe_Dynamique.xlsx"
INS_PAGE = "https://www.ins.tn/enquetes/recensement-general-de-la-population-et-de-lhabitat-2024"
GB_URL = "https://github.com/wmgeolab/geoBoundaries/raw/9469f09/releaseData/gbOpen/TUN/ADM1/geoBoundaries-TUN-ADM1.geojson"
GB_PATH = CACHE / "geoboundaries" / "geoBoundaries-TUN-ADM1.geojson"


def norm(s):
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower().strip()
    for art in ("la ", "le ", "el "):
        if s.startswith(art):
            s = s[len(art):]
    return "".join(ch for ch in s if ch.isalpha())


def match_ins(name, ins):
    """INS governorate codes are INS-specific (not ISO 3166-2), so match by
    normalised name, with a fuzzy fallback (Medenine / Mednine)."""
    import difflib
    by = {norm(g["name"]): code for code, g in ins.items()}
    k = norm(name)
    if k in by:
        return by[k]
    m = difflib.get_close_matches(k, list(by), n=1, cutoff=0.75)
    return by[m[0]] if m else None


def ins_governorates():
    """Return {code: {name, total, ages{band: persons}}} from the INS sector table."""
    out_cache = WORK / "ins_2024_governorates.json"
    if out_cache.exists():
        return read_json(out_cache)
    import openpyxl
    p = download(INS_URL, CACHE / "ins" / "Population_Secteur_Age_Sexe_Dynamique.xlsx")
    wb = openpyxl.load_workbook(p, read_only=True, data_only=True)
    ws = wb["Population"]
    rows = ws.iter_rows(values_only=True)
    hdr = list(next(rows))
    ic, ig, iage, ipop, isex = (hdr.index("Code_Gouvernorat"), hdr.index("Gouvernorat"), hdr.index("Tranche d'âge"),
                               hdr.index("Population"), hdr.index("ID_Sexe"))
    idel, idn = hdr.index("Code_Delegation"), hdr.index("Délégations")
    out = {}
    for r in rows:
        if r[ic] is None or r[ipop] is None:
            continue
        code = str(r[ic]).strip()
        g = out.setdefault(code, {"name": str(r[ig]).strip(), "total": 0, "ages": {}, "male": 0, "female": 0,
                                  "delegations": {}})
        v = int(r[ipop])
        g["total"] += v
        g["ages"][str(r[iage]).strip()] = g["ages"].get(str(r[iage]).strip(), 0) + v
        if str(r[isex]).strip().upper().startswith("M"):
            g["male"] += v
        else:
            g["female"] += v
        dk = str(r[idel]).strip()
        dd = g["delegations"].setdefault(dk, {"name": str(r[idn]).strip(), "total": 0})
        dd["total"] += v
    write_json(out_cache, out, indent=1)
    return out


def main():
    setup_gdal()
    meta = http_json(API, cache_path=CACHE / "worldpop" / "api_G2_CN_POP_R25A_100m_TUN.json")
    entries = {e["popyear"]: e for e in meta["data"]}
    years = sorted(entries)
    e = entries[YEAR]
    url = e["files"][0]
    tif = download(url, CACHE / "worldpop" / url.rsplit("/", 1)[1])
    log(f"WorldPop {YEAR}: {tif.name}, years listed {years[0]}..{years[-1]}")

    with rasterio.open(tif) as ds:
        log(f"  raster {ds.width}x{ds.height} res {ds.res} nodata {ds.nodata} bounds {ds.bounds}")
        full = ds.read(1, masked=True).filled(0).astype("float64")
        tr = ds.transform
        crs = ds.crs
        nod = ds.nodata
    full[full < 0] = 0
    country_total = float(full.sum())

    # ---- per-cell sums by pixel centre
    rows_px = np.arange(full.shape[0])
    cols_px = np.arange(full.shape[1])
    lat_c = tr.f + (rows_px + 0.5) * tr.e
    lon_c = tr.c + (cols_px + 0.5) * tr.a
    rsel = np.where((lat_c > S) & (lat_c < N))[0]
    csel = np.where((lon_c > W) & (lon_c < E))[0]
    sub = full[rsel[0]:rsel[-1] + 1, csel[0]:csel[-1] + 1]
    LON, LAT = np.meshgrid(lon_c[csel[0]:csel[-1] + 1], lat_c[rsel[0]:rsel[-1] + 1])
    r, c = cell_of(LON, LAT)
    ok = r >= 0
    idx = (r[ok] * NX + c[ok])
    pop = np.bincount(idx, weights=sub[ok], minlength=NX * NY).reshape(NY, NX)
    region_total = float(pop.sum())
    log(f"  region total {region_total:,.0f} persons, country total {country_total:,.0f}")
    save_layer("population", pop, "persons", "worldpop-global2-r2025a-2024",
               f"Estimated residents in the cell, WorldPop Global2 R2025A v1 constrained 100 m, year {YEAR} (sum of 100 m pixels by pixel centre)",
               digits=4)

    # ---- governorate comparison with the census
    gb = read_json(download(GB_URL, GB_PATH))
    shapes = [(f["geometry"], i + 1) for i, f in enumerate(gb["features"])]
    lab = features.rasterize(shapes, out_shape=full.shape, transform=tr, fill=0, dtype="int16", all_touched=False)
    sums = np.bincount(lab.ravel(), weights=full.ravel(), minlength=len(shapes) + 1)
    unassigned = float(sums[0])
    ins = ins_governorates()
    ins_total = sum(g["total"] for g in ins.values())
    comp = []
    for i, f in enumerate(gb["features"]):
        iso = f["properties"]["shapeISO"]
        code = match_ins(f["properties"]["shapeName"], ins)
        g = ins.get(code) if code else None
        census = g["total"] if g else None
        name_ok = g is not None
        comp.append({"iso": iso, "name": f["properties"]["shapeName"], "insName": g["name"] if g else None,
                     "nameMatch": bool(name_ok), "worldpop2024": round(float(sums[i + 1])),
                     "census2024": census,
                     "ratio": round(float(sums[i + 1]) / census, 4) if census else None})
    comp.sort(key=lambda x: x["iso"])
    for x in comp:
        log(f"  {x['iso']} {x['name']:<12} -> INS {x['insName']}: WorldPop {x['worldpop2024']:>10,} "
            f"census {x['census2024'] or 0:>10,} ratio {x['ratio']}")
    assert all(x["nameMatch"] for x in comp), "unmatched governorate"
    assert len({x["insName"] for x in comp}) == len(comp), "duplicate governorate match"

    # census age structure for the governorates touching the region
    from shapely.geometry import shape, box
    bb = box(W, S, E, N)
    touching = []
    for f in gb["features"]:
        gsh = shape(f["geometry"])
        if gsh.intersects(bb):
            frac = gsh.intersection(bb).area / gsh.area
            g = ins[match_ins(f["properties"]["shapeName"], ins)]
            touching.append({"iso": f["properties"]["shapeISO"], "name": f["properties"]["shapeName"],
                             "insName": g["name"], "areaFractionInRegion": round(frac, 4),
                             "population2024": g["total"], "male": g["male"], "female": g["female"],
                             "ageBands": dict(sorted(g["ages"].items()))})
    census_out = {
        "source": "ins-rgph-2024",
        "status": "DATA",
        "description": "INS Tunisia RGPH 2024 census, governorates intersecting the region bbox, persons by 5-year age band (aggregated from the INS sector table)",
        "nationalTotal2024": ins_total,
        "governorates": touching,
    }
    write_json(PUBLIC / "region" / "census_2024.json", census_out, indent=1)

    res = {"year": YEAR, "regionTotal": region_total, "countryTotalWorldPop": country_total,
           "countryTotalCensus": ins_total, "unassignedWorldPop": unassigned, "governorates": comp,
           "yearsAvailable": years}
    write_json(WORK / "population_check.json", res, indent=1)
    record_status("04_population", "regionTotal", region_total)
    record_status("04_population", "countryTotalWorldPop", country_total)
    record_status("04_population", "countryTotalCensus", ins_total)

    upsert_dataset({
        "id": "worldpop-global2-r2025a-2024",
        "title": f"WorldPop Global2 R2025A v1 constrained population counts, Tunisia, {YEAR}, 100 m",
        "provider": "WorldPop, School of Geography and Environmental Science, University of Southampton",
        "url": url,
        "licence": "CC BY 4.0",
        "attribution": e["citation"],
        "files": ["public/data/region/grid.json"],
        "notes": (f"DOI {e['doi']}. Alpha release (R2025A) per WorldPop disclaimer. Year {YEAR} chosen to match the INS "
                  f"2024 census; the API lists years {years[0]} to {years[-1]} (years after the input data are projections). "
                  "Summed per model cell by pixel centre."),
    })
    upsert_dataset({
        "id": "ins-rgph-2024",
        "title": "INS Tunisia, Recensement General de la Population et de l'Habitat 2024, population by sector, age and sex",
        "provider": "Institut National de la Statistique (INS), Tunisia",
        "url": INS_URL,
        "licence": "Public official statistics published by INS; reuse with citation of the source (no explicit open licence stated on the page)",
        "attribution": "Source: Institut National de la Statistique, Tunisie, RGPH 2024",
        "files": [rel_public(PUBLIC / "region" / "census_2024.json")],
        "notes": f"Landing page {INS_PAGE}. National total {ins_total:,} persons. Used to validate WorldPop and for the census age structure of the region's governorates.",
    })
    upsert_dataset({
        "id": "geoboundaries-tun-adm1",
        "title": "geoBoundaries gbOpen Tunisia ADM1 (24 governorates), build Dec 12 2023",
        "provider": "geoBoundaries (William & Mary geoLab); boundary source OpenStreetMap / Wambacher",
        "url": GB_URL,
        "licence": "ODbL 1.0 (as stated by geoBoundaries for this boundary, derived from OpenStreetMap)",
        "attribution": "geoBoundaries (Runfola et al. 2020, PLoS ONE 15(4): e0231866); boundary data (c) OpenStreetMap contributors, ODbL",
        "files": ["public/data/region/vector/governorates.geojson", "public/data/region/grid.json"],
        "notes": "Used for the per-cell governorate index and the WorldPop vs census comparison.",
    })


if __name__ == "__main__":
    main()
