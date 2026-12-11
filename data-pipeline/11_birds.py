"""Step 11: GBIF bird occurrences, region counts per cell and planet migrants.

Region: occurrence records (not individuals) per cell for two groups of
WNV-relevant birds, paging through the GBIF occurrence search API inside the
bbox (hasCoordinate=true, hasGeospatialIssue=false, occurrenceStatus=PRESENT,
records with coordinate uncertainty above 5 km dropped). This is
opportunistic, effort-biased sightings data: counts follow where birders go
(Ichkeul, Tunis lagoons, eBird hotspots), not true bird density.

Planet (optional layer): monthly record counts on a 5 degree grid over the
Mediterranean and Europe for three Afro-Palearctic migrants, from the
occurrence search month facet. Strongly biased to Europe by observer effort.
"""
import time
import json
import collections

import numpy as np

from common import (CACHE, NX, NY, PUBLIC, WORK, W, N, S, E, RETRIEVED, cell_of, http_json, log, record_status,
                    save_layer, upsert_dataset, write_json, rel_public, read_json)

API = "https://api.gbif.org/v1/occurrence/search"
GROUPS = {
    "peridomestic": {
        "Passer domesticus": 5231190, "Passer hispaniolensis": 5231209, "Pica pica": 5229490,
        "Pica mauritanica": 10676018, "Corvus (genus)": 2482468, "Columba livia": 2495414,
        "Sturnus (genus)": 2489099, "Turdus merula": 2490719,
    },
    "wetland": {
        "Ardea (genus)": 2480922, "Egretta (genus)": 2480872, "Bubulcus ibis": 2480830,
        "Phoenicopterus roseus": 4352332, "Anas (genus)": 2498056,
    },
}
MIGRANTS = {"Ciconia ciconia": 2481912, "Hirundo rustica": 9515886, "Oriolus oriolus": 2488949}
MIG_BOX = (-20, 20, 45, 60)  # W S E N
MIG_STEP = 5
CDIR = CACHE / "gbif"
FIELDS = ["key", "decimalLatitude", "decimalLongitude", "year", "month", "species", "genus", "taxonKey",
          "datasetKey", "license", "basisOfRecord", "individualCount", "coordinateUncertaintyInMeters"]


def page_taxon(name, key):
    out = []
    offset = 0
    while True:
        cache = CDIR / f"region_{key}_{offset}.json"
        d = http_json(API, cache_path=cache, params={
            "taxonKey": key, "decimalLatitude": f"{S},{N}", "decimalLongitude": f"{W},{E}", "hasCoordinate": "true",
            "hasGeospatialIssue": "false", "occurrenceStatus": "PRESENT", "limit": 300, "offset": offset}, timeout=120)
        if not cache.exists() or cache.stat().st_mtime > time.time() - 5:
            time.sleep(0.3)
        for r in d["results"]:
            out.append({k: r.get(k) for k in FIELDS})
        offset += len(d["results"])
        if d.get("endOfRecords", True) or not d["results"] or offset >= 100000:
            log(f"  {name}: {offset} records (count {d.get('count')})")
            return out, d.get("count")


def main():
    CDIR.mkdir(parents=True, exist_ok=True)
    allrec = {}
    per_taxon = {}
    for g, taxa in GROUPS.items():
        for name, key in taxa.items():
            recs, cnt = page_taxon(name, key)
            per_taxon[name] = {"key": key, "group": g, "records": len(recs), "apiCount": cnt}
            for r in recs:
                r["group"] = g
                r["taxonGroup"] = name
                allrec[(g, r["key"])] = r  # dedupe within group (Bubulcus may sit in Ardea in some checklists)

    recs = list(allrec.values())
    dropped_unc = [r for r in recs if (r.get("coordinateUncertaintyInMeters") or 0) > 5000]
    recs = [r for r in recs if (r.get("coordinateUncertaintyInMeters") or 0) <= 5000]
    log(f"{len(recs)} records kept, {len(dropped_unc)} dropped for coordinate uncertainty > 5 km")
    lic = collections.Counter(r.get("license") for r in recs)
    dsets = collections.Counter(r.get("datasetKey") for r in recs)
    basis = collections.Counter(r.get("basisOfRecord") for r in recs)
    years = collections.Counter(r.get("year") for r in recs)

    for g in GROUPS:
        sel = [r for r in recs if r["group"] == g]
        lon = np.array([r["decimalLongitude"] for r in sel])
        lat = np.array([r["decimalLatitude"] for r in sel])
        rr, cc = cell_of(lon, lat)
        ok = rr >= 0
        cnt = np.bincount(rr[ok] * NX + cc[ok], minlength=NX * NY).reshape(NY, NX).astype(float)
        save_layer(f"birdObs_{g}", cnt, "records", "gbif-occurrences-region",
                   f"GBIF occurrence records of {g} WNV-relevant birds in the cell, all years ("
                   + ", ".join(GROUPS[g]) + "). Effort-biased sightings, not abundance.",
                   note="Opportunistic observations: high values mark where people record birds (Ichkeul, lagoons, cities).",
                   digits=4)

    # dataset titles for the citation list
    ds_info = []
    for k, n in dsets.most_common():
        try:
            d = http_json(f"https://api.gbif.org/v1/dataset/{k}", cache_path=CDIR / f"dataset_{k}.json", timeout=60)
            ds_info.append({"key": k, "title": d.get("title"), "publisher": d.get("publishingOrganizationKey"),
                            "license": d.get("license"), "doi": d.get("doi"), "records": n})
        except Exception as e:
            ds_info.append({"key": k, "title": None, "records": n, "error": repr(e)})

    # monthly totals for the region (seasonality of records)
    monthly = {g: [0] * 12 for g in GROUPS}
    for r in recs:
        if r.get("month"):
            monthly[r["group"]][int(r["month"]) - 1] += 1
    citation = (f"GBIF.org ({RETRIEVED}) GBIF Occurrence Search, https://www.gbif.org/occurrence/search?"
                f"decimal_latitude={S},{N}&decimal_longitude={W},{E}&has_coordinate=true&has_geospatial_issue=false&"
                "taxon_key=" + "&taxon_key=".join(str(k) for t in GROUPS.values() for k in t.values()))
    birds = {"source": "gbif-occurrences-region", "status": "DATA", "retrieved": RETRIEVED,
             "description": "GBIF occurrence records per group inside the region bbox, all years. Effort-biased.",
             "citation": citation,
             "citationNote": "A DOI-citable GBIF download needs a GBIF account (see HUMAN_TODO); this API search is reproducible from data-pipeline/11_birds.py.",
             "groups": {g: list(t) for g, t in GROUPS.items()}, "perTaxon": per_taxon,
             "recordsKept": len(recs), "droppedUncertaintyOver5km": len(dropped_unc),
             "monthlyRecords": monthly, "recordsByYear": {str(k): v for k, v in sorted(years.items(), key=lambda x: (x[0] is None, x[0]))},
             "licences": dict(lic), "basisOfRecord": dict(basis), "datasets": ds_info[:40], "nDatasets": len(ds_info)}
    write_json(PUBLIC / "region" / "birds.json", birds, indent=1)
    log(f"licences {dict(lic)}; datasets {len(ds_info)}; top {[(d['title'], d['records']) for d in ds_info[:5]]}")

    # ---- planet: migrants, monthly counts on a 5 deg grid
    w0, s0, e0, n0 = MIG_BOX
    nxm, nym = (e0 - w0) // MIG_STEP, (n0 - s0) // MIG_STEP
    mig = {"source": "gbif-occurrences-migrants", "status": "DATA", "retrieved": RETRIEVED,
           "description": "GBIF occurrence records per 5 degree cell and month, all years, for three Afro-Palearctic migrants. Strongly effort-biased (Europe has far more observers than North Africa).",
           "lon0": w0 + MIG_STEP / 2, "lat0": n0 - MIG_STEP / 2, "dLon": MIG_STEP, "dLat": -MIG_STEP, "nx": nxm, "ny": nym,
           "order": "values[species][month 0..11][row*nx+col], row 0 = north (lat = lat0 + row*dLat)",
           "species": {}, "licences": {}}
    lic_m = collections.Counter()
    for sp, key in MIGRANTS.items():
        arr = np.zeros((12, nym * nxm), dtype=int)
        for r in range(nym):
            for c in range(nxm):
                lo, la = w0 + c * MIG_STEP, n0 - (r + 1) * MIG_STEP
                d = http_json(API, cache_path=CDIR / f"mig_{key}_{lo}_{la}.json", params={
                    "taxonKey": key, "decimalLatitude": f"{la},{la + MIG_STEP}", "decimalLongitude": f"{lo},{lo + MIG_STEP}",
                    "hasCoordinate": "true", "hasGeospatialIssue": "false", "occurrenceStatus": "PRESENT", "limit": 0,
                    "facet": ["month", "license"], "facetLimit": 20}, timeout=120)
                for f in d.get("facets", []):
                    if f["field"] == "MONTH":
                        for cnt in f["counts"]:
                            arr[int(cnt["name"]) - 1, r * nxm + c] = cnt["count"]
                    if f["field"] == "LICENSE":
                        for cnt in f["counts"]:
                            lic_m[cnt["name"]] += cnt["count"]
        mig["species"][sp] = {"taxonKey": key, "values": arr.tolist(), "total": int(arr.sum())}
        log(f"  migrant {sp}: {arr.sum():,} records in box")
    mig["licences"] = dict(lic_m)
    mig["citation"] = f"GBIF.org ({RETRIEVED}) GBIF Occurrence Search, taxon keys " + ", ".join(str(v) for v in MIGRANTS.values())
    write_json(PUBLIC / "planet" / "gbif_migrants.json", mig)

    record_status("11_birds", "region", {"records": len(recs), "perTaxon": per_taxon, "licences": dict(lic),
                                         "nDatasets": len(ds_info)})
    record_status("11_birds", "migrants", {k: v["total"] for k, v in mig["species"].items()})
    upsert_dataset({
        "id": "gbif-occurrences-region",
        "title": "GBIF occurrence records of peridomestic and wetland birds in the region",
        "provider": "GBIF (Global Biodiversity Information Facility), occurrence search API",
        "url": API,
        "licence": "Per dataset: " + ", ".join(f"{k} ({v} records)" for k, v in lic.items()),
        "attribution": citation,
        "files": [rel_public(PUBLIC / "region" / "birds.json"), "public/data/region/grid.json"],
        "notes": f"{len(recs)} records from {len(ds_info)} datasets. Effort-biased sightings data, not abundance. Records with coordinate uncertainty above 5 km dropped ({len(dropped_unc)}).",
    })
    upsert_dataset({
        "id": "gbif-occurrences-migrants",
        "title": "GBIF monthly occurrence counts for Ciconia ciconia, Hirundo rustica, Oriolus oriolus on a 5 degree grid (20-60 N, 20 W-45 E)",
        "provider": "GBIF occurrence search API (month facet)",
        "url": API,
        "licence": "Per dataset: " + ", ".join(f"{k} ({v} records)" for k, v in lic_m.items()),
        "attribution": mig["citation"],
        "files": [rel_public(PUBLIC / "planet" / "gbif_migrants.json")],
        "notes": "Display only. Effort-biased; Europe dominates the counts.",
    })


if __name__ == "__main__":
    main()
