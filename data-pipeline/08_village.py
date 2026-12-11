"""Step 08: choose the village and extract its OSM layers and 5 m heightmap.

For each candidate in region.json a 3 km x 3 km box centred on the candidate
point is queried from Overpass. The candidates are compared on mapped
buildings, farmland, water and wetland (OSM and WorldCover, in the box and in
a 1 km ring around it) and mapped stables, barns and farmyards. The score and
the choice are written to cache/work/village_choice.json and to
public/data/village/meta.json, and explained in data-pipeline/README.md.

Outputs for the chosen box: buildings, roads, water, landuse, stables, trees
GeoJSON (coordinates rounded to 6 decimals) and heightmap.png (Terrarium,
Copernicus DEM GLO-30 resampled bicubic to about 5 m per pixel).
"""
import numpy as np
import rasterio
from pyproj import Geod
from rasterio.transform import from_origin
from rasterio.warp import reproject, Resampling
from PIL import Image
import shapely
from shapely.geometry import box, Point

from common import (CACHE, NX, NY, PUBLIC, WORK, W, N, REGION, log, overpass, record_status, setup_gdal,
                    terrarium_rgb, terrarium_decode, upsert_dataset, write_json, read_json, rel_public)
from osm_geom import element_geometry, to_feature, write_fc, geod_area_km2, name_props

OUT = PUBLIC / "village"
SIZE_KM = REGION["villageSizeKm"]
HM_PX = 600  # 3 km / 600 px = 5 m
ATTR = "Map data (c) OpenStreetMap contributors, ODbL 1.0, https://www.openstreetmap.org/copyright"
STABLE_BUILDINGS = {"stable", "barn", "cowshed", "farm_auxiliary", "sty", "sheepfold", "livestock", "goat_shed",
                    "chicken_coop", "poultry_house"}
LANDUSE_KEEP = {"farmland", "orchard", "meadow", "residential", "farmyard", "vineyard", "grass", "greenhouse_horticulture",
                "plant_nursery", "allotments", "industrial", "commercial", "retail", "cemetery", "construction",
                "brownfield", "greenfield", "forest", "village_green", "recreation_ground", "religious", "railway",
                "military", "quarry", "landfill", "education", "salt_pond", "basin", "reservoir", "aquaculture"}


def box_for(lon, lat, km=SIZE_KM):
    g = Geod(ellps="WGS84")
    half = km * 500.0
    _, n_lat, _ = g.fwd(lon, lat, 0, half)
    _, s_lat, _ = g.fwd(lon, lat, 180, half)
    e_lon, _, _ = g.fwd(lon, lat, 90, half)
    w_lon, _, _ = g.fwd(lon, lat, 270, half)
    return (round(w_lon, 6), round(s_lat, 6), round(e_lon, 6), round(n_lat, 6))


def query(bb):
    s = f"{bb[1]},{bb[0]},{bb[3]},{bb[2]}"
    return f"""[out:json][timeout:240];
(
  way["building"]({s}); relation["building"]({s});
  node["building"]({s});
  way["highway"]({s});
  way["natural"]({s}); relation["natural"]({s});
  node["natural"="tree"]({s});
  way["waterway"]({s}); relation["waterway"]({s});
  way["landuse"]({s}); relation["landuse"]({s});
  way["leisure"]({s});
  way["water"]({s}); relation["water"]({s});
  node["amenity"~"animal|veterinary"]({s}); way["amenity"~"animal|veterinary"]({s});
  node["place"~"^(farm|isolated_dwelling|hamlet|village|town)$"]({s});
  way["place"="farm"]({s});
);
out geom;"""


def wc_stats(bb, ring_km=1.0):
    """WorldCover areas (km2) in the box and in the box grown by ring_km."""
    sea_meta = read_json(WORK / "sea_mask_10m_meta.json")
    sea = np.unpackbits(np.load(WORK / "sea_mask_10m.npy"))[: sea_meta["shape"][0] * sea_meta["shape"][1]]
    sea = sea.reshape(sea_meta["shape"]).astype(bool)
    with rasterio.open(CACHE / "worldcover" / "worldcover_2021_v200_bbox.tif") as ds:
        wc = ds.read(1)
        tr = ds.transform

    def window(b):
        c0 = int((b[0] - tr.c) / tr.a)
        c1 = int((b[2] - tr.c) / tr.a)
        r0 = int((b[3] - tr.f) / tr.e)
        r1 = int((b[1] - tr.f) / tr.e)
        return slice(max(r0, 0), r1), slice(max(c0, 0), c1)

    lat = (bb[1] + bb[3]) / 2
    px_km2 = (10 / 1000.0) * (10 / 1000.0) * (111_320 * np.cos(np.deg2rad(lat)) / 12000 / 10) * (110_950 / 12000 / 10)
    out = {}
    dlat = ring_km / 110.95
    dlon = ring_km / (111.32 * np.cos(np.deg2rad(lat)))
    for tag, b in (("box", bb), ("ring1km", (bb[0] - dlon, bb[1] - dlat, bb[2] + dlon, bb[3] + dlat))):
        rs, cs = window(b)
        a = wc[rs, cs]
        sm = sea[rs, cs]
        o = {"crop": (a == 40).sum(), "built": (a == 50).sum(), "tree": (a == 10).sum(), "grass": (a == 30).sum(),
             "inlandWater": ((a == 80) & ~sm).sum(), "wetland": (a == 90).sum(), "sea": sm.sum()}
        out[tag] = {k: round(float(v) * px_km2, 3) for k, v in o.items()}
    return out


def classify(data):
    """Split elements into the village layers."""
    L = {"buildings": [], "roads": [], "water": [], "landuse": [], "stables": [], "trees": []}
    for el in data["elements"]:
        t = el.get("tags", {})
        if not t:
            continue
        g = element_geometry(el)
        if g is None or g.is_empty:
            continue
        osm = f"{el['type']}/{el['id']}"
        b = t.get("building")
        if b and g.geom_type in ("Polygon", "MultiPolygon"):
            lv = t.get("building:levels")
            props = {"building": b, "levels": lv, "height": t.get("height"), "name": t.get("name:fr") or t.get("name"),
                     "amenity": t.get("amenity"), "osm": osm}
            L["buildings"].append((g, props))
            if b in STABLE_BUILDINGS:
                L["stables"].append((g, {"kind": "building:" + b, "name": props["name"], "osm": osm}))
            continue
        if b and el["type"] == "node":
            if b in STABLE_BUILDINGS:
                L["stables"].append((g, {"kind": "building:" + b, "osm": osm}))
            continue
        if "highway" in t and g.geom_type in ("LineString", "MultiLineString"):
            L["roads"].append((g, {"highway": t["highway"], "name": t.get("name:fr") or t.get("name"),
                                   "surface": t.get("surface"), "tracktype": t.get("tracktype"), "osm": osm}))
            continue
        nat = t.get("natural")
        if nat == "tree" and el["type"] == "node":
            L["trees"].append((g, {"kind": "tree", "species": t.get("species") or t.get("genus"), "osm": osm}))
            continue
        if nat == "tree_row":
            L["trees"].append((g, {"kind": "tree_row", "osm": osm}))
            continue
        if nat in ("water", "wetland") or "water" in t or "waterway" in t or t.get("landuse") in ("reservoir", "basin", "salt_pond", "aquaculture"):
            L["water"].append((g, {**name_props(t), "natural": nat, "water": t.get("water"), "wetland": t.get("wetland"),
                                   "waterway": t.get("waterway"), "landuse": t.get("landuse"),
                                   "intermittent": t.get("intermittent"), "osm": osm}))
            continue
        lu = t.get("landuse")
        if lu == "farmyard" or (t.get("amenity") or "").startswith("animal") or t.get("place") == "farm":
            L["stables"].append((g, {"kind": ("landuse:farmyard" if lu == "farmyard" else
                                              "amenity:" + t["amenity"] if t.get("amenity") else "place:farm"),
                                     "name": t.get("name:fr") or t.get("name"), "osm": osm}))
            if lu == "farmyard":
                L["landuse"].append((g, {"kind": "farmyard", "osm": osm}))
            continue
        if g.geom_type in ("Polygon", "MultiPolygon"):
            kind = None
            if lu in LANDUSE_KEEP:
                kind = lu
            elif t.get("leisure") in ("park", "garden", "pitch", "stadium", "sports_centre", "playground"):
                kind = "leisure:" + t["leisure"]
            elif nat in ("wood", "scrub", "grassland", "heath", "sand", "beach", "bare_rock"):
                kind = "natural:" + nat
            elif lu:
                kind = lu
            if kind:
                L["landuse"].append((g, {"kind": kind, "crop": t.get("crop"), "trees": t.get("trees"),
                                         "name": t.get("name:fr") or t.get("name"), "osm": osm}))
    return L


def main():
    setup_gdal()
    cands = []
    for c in REGION["villageCandidates"]:
        bb = box_for(c["lon"], c["lat"])
        d = overpass(query(bb), "village_" + c["name"].lower().replace(" ", "_"))
        L = classify(d)
        bpoly = box(*bb)
        farm = sum(geod_area_km2(g.intersection(bpoly)) for g, p in L["landuse"]
                   if p["kind"] in ("farmland", "orchard", "meadow", "vineyard", "greenhouse_horticulture", "farmyard"))
        water_feats = len(L["water"])
        water_area = sum(geod_area_km2(g.intersection(bpoly)) for g, p in L["water"]
                         if g.geom_type in ("Polygon", "MultiPolygon"))
        ww_len = sum(g.intersection(bpoly).length * 111 * 0.8 for g, p in L["water"]
                     if g.geom_type in ("LineString", "MultiLineString"))
        levels = sum(1 for g, p in L["buildings"] if p.get("levels"))
        wcs = wc_stats(bb)
        rec = {"name": c["name"], "lon": c["lon"], "lat": c["lat"], "bbox": list(bb),
               "buildings": len(L["buildings"]), "buildingsWithLevels": levels,
               "buildingTypes": {}, "roads": len(L["roads"]),
               "tracks": sum(1 for g, p in L["roads"] if p["highway"] == "track"),
               "osmFarmlandKm2": round(farm, 3), "osmWaterFeatures": water_feats, "osmWaterAreaKm2": round(water_area, 3),
               "osmWaterwayKm": round(ww_len, 2), "stablesFarmyards": len(L["stables"]),
               "landusePolygons": len(L["landuse"]), "trees": len(L["trees"]), "worldcover": wcs}
        for g, p in L["buildings"]:
            rec["buildingTypes"][p["building"]] = rec["buildingTypes"].get(p["building"], 0) + 1
        cands.append((rec, L, d))
        log(f"  {c['name']}: {rec['buildings']} buildings, farmland {rec['osmFarmlandKm2']} km2, water feats "
            f"{water_feats} ({rec['osmWaterAreaKm2']} km2, {rec['osmWaterwayKm']} km waterways), stables/farmyards "
            f"{rec['stablesFarmyards']}, WorldCover box {wcs['box']}, ring {wcs['ring1km']}")

    # transparent score: each criterion scaled by the best candidate
    crit = {
        "buildings": lambda r: r["buildings"],
        "farmland": lambda r: r["osmFarmlandKm2"] + r["worldcover"]["box"]["crop"],
        "waterWetland": lambda r: (r["worldcover"]["ring1km"]["inlandWater"] + r["worldcover"]["ring1km"]["wetland"]
                                   + r["osmWaterAreaKm2"] + 0.01 * r["osmWaterwayKm"]),
        "stables": lambda r: r["stablesFarmyards"],
    }
    weights = {"buildings": 0.3, "farmland": 0.25, "waterWetland": 0.25, "stables": 0.2}
    for k, f in crit.items():
        mx = max(f(r) for r, _, _ in cands) or 1
        for r, _, _ in cands:
            r.setdefault("score", {})[k] = round(f(r) / mx, 3)
    for r, _, _ in cands:
        r["scoreTotal"] = round(sum(weights[k] * r["score"][k] for k in weights), 3)
    cands.sort(key=lambda x: -x[0]["scoreTotal"])
    chosen, L, d = cands[0]
    log(f"chosen village: {chosen['name']} (score {chosen['scoreTotal']}); others "
        + ", ".join(f"{r['name']} {r['scoreTotal']}" for r, _, _ in cands[1:]))
    write_json(WORK / "village_choice.json", {"weights": weights, "candidates": [r for r, _, _ in cands]}, indent=1)

    # ---- layers for the chosen box
    OUT.mkdir(parents=True, exist_ok=True)
    bb = chosen["bbox"]
    bpoly = box(*bb)
    stamp = d["osm3s"]["timestamp_osm_base"]
    files = []
    for layer in ("buildings", "roads", "water", "landuse", "stables", "trees"):
        feats = []
        for g, p in L[layer]:
            gi = g.intersection(bpoly) if g.geom_type != "Point" else g
            if gi.is_empty:
                continue
            if layer == "buildings":
                p = dict(p)
                p["areaM2"] = round(geod_area_km2(g) * 1e6, 1)
            feats.append(to_feature(gi, p, nd=6))
        write_fc(OUT / f"{layer}.geojson", feats, {"attribution": ATTR, "osmTimestamp": stamp, "bbox": bb})
        files.append(rel_public(OUT / f"{layer}.geojson"))
        log(f"  {layer}: {len(feats)} features")

    # ---- heightmap (bicubic from the 30 m DEM mosaic to 600 x 600 px)
    with rasterio.open(WORK / "dem_mosaic.tif") as ds:
        dem = ds.read(1).astype("float64")
        dem[dem == ds.nodata] = np.nan
        sx = (bb[2] - bb[0]) / HM_PX
        sy = (bb[3] - bb[1]) / HM_PX
        hm = np.full((HM_PX, HM_PX), np.nan)
        reproject(dem, hm, src_transform=ds.transform, src_crs=ds.crs, dst_transform=from_origin(bb[0], bb[3], sx, sy),
                  dst_crs=ds.crs, resampling=Resampling.cubic, src_nodata=np.nan, dst_nodata=np.nan)
    rgb = terrarium_rgb(hm)
    Image.fromarray(rgb, "RGB").save(OUT / "heightmap.png", optimize=True)
    back = terrarium_decode(np.asarray(Image.open(OUT / "heightmap.png").convert("RGB")))
    g = Geod(ellps="WGS84")
    _, _, wm = g.inv(bb[0], (bb[1] + bb[3]) / 2, bb[2], (bb[1] + bb[3]) / 2)
    _, _, hmm = g.inv(bb[0], bb[1], bb[0], bb[3])
    why = (f"Highest combined score of the three region.json candidates on mapped OSM buildings, farmland, nearby inland "
           f"water and wetland, and mapped stables or farmyards (weights {weights}). See data-pipeline/README.md.")
    meta = {
        "name": chosen["name"], "bbox": bb, "center": [chosen["lon"], chosen["lat"]],
        "sizeM": [round(wm), round(hmm)], "whyChosen": why, "candidates": [r for r, _, _ in cands],
        "heightmap": {"file": "village/heightmap.png", "width": HM_PX, "height": HM_PX,
                      "pixelM": [round(wm / HM_PX, 2), round(hmm / HM_PX, 2)], "encoding": "terrarium",
                      "decode": "elevation_m = R*256 + G + B/256 - 32768",
                      "resampling": "bicubic from Copernicus DEM GLO-30 (30 m); detail finer than 30 m is interpolation, not data",
                      "minElevation": round(float(np.nanmin(hm)), 2), "maxElevation": round(float(np.nanmax(hm)), 2),
                      "roundtripMaxErrorM": round(float(np.nanmax(np.abs(back - hm))), 4), "source": "copernicus-dem-glo30"},
        "vectors": {k: f"village/{k}.geojson" for k in ("buildings", "roads", "water", "landuse", "stables", "trees")},
        "osmTimestamp": stamp, "attribution": ATTR,
    }
    mp = OUT / "meta.json"
    if mp.exists():  # keep imagery keys written by 09_sentinel2.py
        old = read_json(mp)
        for k in ("imagery", "ndvi"):
            if k in old:
                meta[k] = old[k]
    write_json(mp, meta, indent=1)
    record_status("08_village", "chosen", chosen["name"])
    upsert_dataset({
        "id": "osm-overpass-village",
        "title": f"OpenStreetMap features for the village box ({chosen['name']}, 3 km x 3 km)",
        "provider": "OpenStreetMap contributors, via the Overpass API",
        "url": "https://overpass-api.de/api/interpreter",
        "licence": "ODbL 1.0",
        "attribution": ATTR,
        "files": files + [rel_public(mp)],
        "notes": f"OSM data timestamp {stamp}. Coordinates rounded to 6 decimals, clipped to the box. Candidate comparison in village/meta.json.",
    })


if __name__ == "__main__":
    main()
