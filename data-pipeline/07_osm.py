"""Step 07: OpenStreetMap region vectors (Overpass API) and the governorate layer.

Writes public/data/region/vector/{water,rivers,coast,places,roads,protected,
governorates}.geojson, simplified for region scale and clipped to the bbox,
and the per-cell 'governorate' index layer (index into grid.json governorates).
Governorate polygons are geoBoundaries ADM1 (derived from OSM, ODbL).
"""
import numpy as np
import shapely
from shapely.geometry import box, shape, Point
from shapely.ops import unary_union

from common import (BBOX, CACHE, NX, NY, PUBLIC, WORK, W, N, S, E, cell_centers, load_layer, log, overpass,
                    read_json, record_status, save_layer, upsert_dataset, write_json, rel_public)
from osm_geom import (element_geometry, to_feature, write_fc, geod_area_km2, explode_lines, name_props, merge_lines)

OUT = PUBLIC / "region" / "vector"
BB = f"{S},{W},{N},{E}"
BBOX_POLY = box(W, S, E, N)
GB_PATH = CACHE / "geoboundaries" / "geoBoundaries-TUN-ADM1.geojson"
ATTR = "Map data (c) OpenStreetMap contributors, ODbL 1.0, https://www.openstreetmap.org/copyright"

Q = {
    "water": f"""[out:json][timeout:240];
(
  way["natural"="water"]({BB});
  relation["natural"="water"]({BB});
  way["natural"="wetland"]({BB});
  relation["natural"="wetland"]({BB});
  way["landuse"~"^(reservoir|basin|salt_pond)$"]({BB});
  relation["landuse"~"^(reservoir|basin|salt_pond)$"]({BB});
  way["water"]({BB});
  relation["water"]({BB});
);
out geom;""",
    "rivers": f"""[out:json][timeout:180];
(
  way["waterway"~"^(river|canal)$"]({BB});
);
out geom;""",
    "coast": f"""[out:json][timeout:180];
way["natural"="coastline"]({S - 0.05},{W - 0.05},{N + 0.05},{E + 0.05});
out geom;""",
    "protected": f"""[out:json][timeout:180];
(
  way["boundary"~"^(protected_area|national_park)$"]({BB});
  relation["boundary"~"^(protected_area|national_park)$"]({BB});
  way["leisure"="nature_reserve"]({BB});
  relation["leisure"="nature_reserve"]({BB});
);
out geom;""",
    "places": f"""[out:json][timeout:120];
node["place"~"^(city|town|village)$"]({BB});
out;""",
    "roads": f"""[out:json][timeout:240];
way["highway"~"^(motorway|trunk|primary)$"]({BB});
out geom;""",
}


def simplify_clip(g, tol):
    g = g.intersection(BBOX_POLY)
    if g.is_empty:
        return None
    if tol:
        g = g.simplify(tol, preserve_topology=True)
    return None if g.is_empty else g


def water_kind(t):
    if t.get("natural") == "wetland":
        return "wetland:" + t.get("wetland", "unspecified")
    if t.get("landuse") in ("reservoir", "basin", "salt_pond"):
        return t["landuse"]
    return "water:" + t.get("water", "unspecified")


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    data = {k: overpass(q, f"region_{k}") for k, q in Q.items()}
    counts = {k: len(v["elements"]) for k, v in data.items()}
    log(f"overpass element counts {counts}")
    stamp = data["water"]["osm3s"]["timestamp_osm_base"]

    # ---- water and wetland polygons
    feats = []
    seen = set()
    for el in data["water"]["elements"]:
        key = (el["type"], el["id"])
        if key in seen:
            continue
        seen.add(key)
        t = el.get("tags", {})
        g = element_geometry(el)
        if g is None or g.geom_type not in ("Polygon", "MultiPolygon"):
            continue
        a = geod_area_km2(g)
        if a < 0.01:  # region scale: drop ponds under 1 ha
            continue
        g2 = simplify_clip(g, 0.0002)
        if g2 is None:
            continue
        feats.append(to_feature(g2, {**name_props(t), "kind": water_kind(t), "areaKm2": round(a, 3),
                                     "osm": f"{el['type']}/{el['id']}"}, nd=5))
    write_fc(OUT / "water.geojson", feats, {"attribution": ATTR, "osmTimestamp": stamp})
    log(f"water: {len(feats)} polygons >= 1 ha")
    nwater = len(feats)

    # ---- rivers and canals
    feats = []
    by_name = {}
    for el in data["rivers"]["elements"]:
        t = el.get("tags", {})
        g = element_geometry(el)
        if g is None:
            continue
        k = (t.get("waterway"), t.get("name:fr") or t.get("name") or f"unnamed-{el['id']}")
        by_name.setdefault(k, {"lines": [], "tags": t})["lines"].append(g)
    for (ww, nm), v in by_name.items():
        g = merge_lines(v["lines"])
        g2 = simplify_clip(g, 0.0002)
        if g2 is None:
            continue
        feats.append(to_feature(g2, {**name_props(v["tags"]), "waterway": ww}, nd=5))
    write_fc(OUT / "rivers.geojson", feats, {"attribution": ATTR, "osmTimestamp": stamp})
    medj = [f for f in feats if "medjerda" in (str(f["properties"].get("name", "")) + str(f["properties"].get("name_en", ""))).lower()
            or "مجردة" in str(f["properties"].get("name_ar", ""))]
    log(f"rivers: {len(feats)} named lines, Medjerda features {len(medj)}")
    nrivers = len(feats)

    # ---- coastline
    lines = [element_geometry(el) for el in data["coast"]["elements"]]
    lines = [g for g in lines if g is not None]
    coast = merge_lines(lines)
    coast = simplify_clip(coast, 0.0001)
    cfeats = [to_feature(l, {"kind": "coastline"}, nd=5) for l in explode_lines(coast)]
    write_fc(OUT / "coast.geojson", cfeats, {"attribution": ATTR, "osmTimestamp": stamp,
                                             "note": "OSM natural=coastline clipped to the bbox (land on the left of the line direction)"})
    log(f"coast: {len(cfeats)} line parts from {len(lines)} ways")

    # ---- protected areas
    feats = []
    for el in data["protected"]["elements"]:
        t = el.get("tags", {})
        g = element_geometry(el)
        if g is None or g.geom_type not in ("Polygon", "MultiPolygon"):
            continue
        g2 = simplify_clip(g, 0.0002)
        if g2 is None:
            continue
        feats.append(to_feature(g2, {**name_props(t), "boundary": t.get("boundary"), "leisure": t.get("leisure"),
                                     "protect_class": t.get("protect_class"), "designation": t.get("designation"),
                                     "areaKm2": round(geod_area_km2(g), 2), "osm": f"{el['type']}/{el['id']}"}, nd=5))
    write_fc(OUT / "protected.geojson", feats, {"attribution": ATTR, "osmTimestamp": stamp})
    ich = [f["properties"].get("name") for f in feats if "ichkeul" in str(f["properties"]).lower()]
    log(f"protected: {len(feats)} areas, Ichkeul: {ich}")

    # ---- places
    feats = []
    for el in data["places"]["elements"]:
        t = el.get("tags", {})
        pop = t.get("population")
        try:
            pop = int(str(pop).replace(",", "").replace(" ", "")) if pop else None
        except ValueError:
            pop = None
        feats.append(to_feature(Point(el["lon"], el["lat"]), {**name_props(t), "place": t.get("place"),
                                                             "population": pop,
                                                             "populationDate": t.get("population:date"),
                                                             "osm": f"node/{el['id']}"}, nd=5))
    order = {"city": 0, "town": 1, "village": 2}
    feats.sort(key=lambda f: (order[f["properties"]["place"]], -(f["properties"].get("population") or 0)))
    write_fc(OUT / "places.geojson", feats, {"attribution": ATTR, "osmTimestamp": stamp,
                                             "note": "population values are OSM tags (various sources and dates), not census figures"})
    log(f"places: {len(feats)}")
    nplaces = len(feats)

    # ---- roads
    groups = {}
    for el in data["roads"]["elements"]:
        t = el.get("tags", {})
        g = element_geometry(el)
        if g is None:
            continue
        k = (t.get("highway"), t.get("ref") or t.get("name") or "")
        groups.setdefault(k, []).append(g)
    feats = []
    for (hw, ref), ls in groups.items():
        g = merge_lines(ls)
        g2 = simplify_clip(g, 0.0003)
        if g2 is None:
            continue
        feats.append(to_feature(g2, {"highway": hw, "ref": ref or None}, nd=5))
    write_fc(OUT / "roads.geojson", feats, {"attribution": ATTR, "osmTimestamp": stamp})
    log(f"roads: {len(feats)} merged lines")
    nroads = len(feats)

    # ---- governorates (geoBoundaries ADM1, clipped)
    gb = read_json(GB_PATH)
    gpolys = []
    for f in gb["features"]:
        g = shape(f["geometry"])
        if g.intersects(BBOX_POLY):
            gpolys.append((f["properties"]["shapeName"], f["properties"]["shapeISO"], g))
    gpolys.sort(key=lambda x: x[0])
    names = [x[0] for x in gpolys]
    feats = []
    for i, (nm, iso, g) in enumerate(gpolys):
        g2 = simplify_clip(g, 0.0005)
        if g2 is None:
            continue
        feats.append(to_feature(g2, {"name": nm, "iso": iso, "index": i,
                                     "areaKm2InRegion": round(geod_area_km2(g.intersection(BBOX_POLY)), 1)}, nd=5))
    write_fc(OUT / "governorates.geojson", feats, {"attribution": "geoBoundaries ADM1 (Runfola et al. 2020), boundaries (c) OpenStreetMap contributors, ODbL",
                                                   "source": "geoboundaries-tun-adm1"})

    # per-cell governorate index: containing polygon of the cell centre, else nearest
    lon, lat = cell_centers()
    sea = load_layer("seaFrac")
    popl = load_layer("population")
    idx = np.full((NY, NX), np.nan)
    tree_geoms = [g for _, _, g in gpolys]
    for r in range(NY):
        for c in range(NX):
            if not ((sea is None or sea[r, c] < 0.99) or (popl is not None and popl[r, c] > 0)):
                continue
            p = Point(lon[r, c], lat[r, c])
            hit = [i for i, g in enumerate(tree_geoms) if g.contains(p)]
            if hit:
                idx[r, c] = hit[0]
            else:
                d = [g.distance(p) for g in tree_geoms]
                idx[r, c] = int(np.argmin(d))
    save_layer("governorate", idx, "index", "geoboundaries-tun-adm1",
               "Index into grid.json 'governorates' of the governorate containing the cell centre (nearest one for coastal cells); null for open-sea cells",
               digits=2)
    counts_g = {names[i]: int((idx == i).sum()) for i in range(len(names))}
    write_json(WORK / "governorates.json", {"names": names, "iso": [x[1] for x in gpolys], "cells": counts_g}, indent=1)
    log(f"governorates in region: {counts_g}")

    record_status("07_osm", "counts", {"water": nwater, "rivers": nrivers, "coastParts": len(cfeats), "places": nplaces,
                                       "roads": nroads, "protected": len(feats), "overpassElements": counts,
                                       "osmTimestamp": stamp, "ichkeul": ich, "medjerdaFeatures": len(medj)})
    files = [rel_public(OUT / f"{k}.geojson") for k in ("water", "rivers", "coast", "places", "roads", "protected")]
    upsert_dataset({
        "id": "osm-overpass-region",
        "title": "OpenStreetMap features for the region (water, wetlands, rivers, coastline, protected areas, places, major roads)",
        "provider": "OpenStreetMap contributors, via the Overpass API (overpass-api.de)",
        "url": "https://overpass-api.de/api/interpreter",
        "licence": "ODbL 1.0",
        "attribution": ATTR,
        "files": files,
        "notes": f"OSM data timestamp {stamp}. Simplified (Douglas-Peucker 0.0002 to 0.0003 deg) and clipped to the bbox; water polygons under 1 ha dropped. Queries are in data-pipeline/07_osm.py.",
    })


if __name__ == "__main__":
    main()
