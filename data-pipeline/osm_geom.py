"""Turn Overpass JSON (out geom) into shapely geometries and GeoJSON features."""
import json
import math

import numpy as np
import shapely
from shapely.geometry import LineString, Polygon, MultiPolygon, Point, mapping, box
from shapely.ops import linemerge, polygonize, unary_union

AREA_KEYS = {"building", "landuse", "natural", "leisure", "amenity", "water", "wetland", "boundary", "place",
             "man_made", "area", "shop", "tourism", "historic"}
LINEAR_NATURAL = {"coastline", "tree_row", "cliff", "ridge"}


def _coords(geom):
    return [(p["lon"], p["lat"]) for p in geom if p is not None]


def is_area_way(tags, coords):
    if len(coords) < 4 or coords[0] != coords[-1]:
        return False
    if tags.get("area") == "no":
        return False
    if tags.get("natural") in LINEAR_NATURAL or "highway" in tags and tags.get("area") != "yes":
        return False
    if "waterway" in tags and tags.get("waterway") not in ("riverbank", "dock", "boatyard"):
        return False
    if "barrier" in tags and not any(k in tags for k in ("building", "landuse")):
        return False
    return any(k in tags for k in AREA_KEYS) or tags.get("area") == "yes"


def merge_lines(lines):
    """unary_union then linemerge; safe when the union is a single line."""
    u = unary_union(lines)
    if u.is_empty or u.geom_type == "LineString":
        return u
    if u.geom_type == "MultiLineString":
        return linemerge(u)
    parts = [g for g in getattr(u, "geoms", []) if g.geom_type in ("LineString", "MultiLineString")]
    return linemerge(parts) if parts else u


def linemerge_safe(parts):
    if not parts:
        return []
    if len(parts) == 1:
        return parts
    try:
        m = linemerge(parts)
    except ValueError:
        return parts
    return list(m.geoms) if hasattr(m, "geoms") else [m]


def relation_polygon(el):
    outers, inners = [], []
    for m in el.get("members", []):
        if m.get("type") != "way" or "geometry" not in m:
            continue
        c = _coords(m["geometry"])
        if len(c) < 2:
            continue
        (inners if m.get("role") == "inner" else outers).append(LineString(c))
    if not outers:
        return None

    def rings(lines):
        noded = unary_union(lines)
        parts = list(noded.geoms) if hasattr(noded, "geoms") else [noded]
        polys = list(polygonize(parts))
        if not polys:
            return None
        # polygonize returns every face; faces inside another face of the
        # same ring set are holes between touching rings, so use symmetric
        # composition: union of faces whose representative point is covered
        # an odd number of times by the rings' polygons
        ring_polys = []
        for ln in linemerge_safe(parts):
            if ln.is_ring and len(ln.coords) >= 4:
                ring_polys.append(Polygon(ln))
        if ring_polys:
            keep = []
            for f in polys:
                pt = f.representative_point()
                if sum(1 for rp in ring_polys if rp.contains(pt)) % 2 == 1:
                    keep.append(f)
            if keep:
                return unary_union(keep)
        return unary_union(polys)

    o = rings(outers)
    if o is None or o.is_empty:
        return None
    if inners:
        i = rings(inners)
        if i is not None and not i.is_empty:
            o = o.difference(i)
    return o.buffer(0) if not o.is_valid else o


def element_geometry(el):
    """Return a shapely geometry for a node/way/relation from 'out geom'."""
    t = el.get("tags", {})
    if el["type"] == "node":
        return Point(el["lon"], el["lat"])
    if el["type"] == "way":
        c = _coords(el.get("geometry", []))
        if len(c) < 2:
            return None
        if is_area_way(t, c):
            p = Polygon(c)
            return p if p.is_valid else p.buffer(0)
        return LineString(c)
    if el["type"] == "relation":
        if t.get("type") in ("multipolygon", "boundary") or "boundary" in t:
            return relation_polygon(el)
        # route or waterway relation: merge member lines
        lines = [LineString(_coords(m["geometry"])) for m in el.get("members", [])
                 if m.get("type") == "way" and "geometry" in m and len(m["geometry"]) >= 2]
        if not lines:
            return None
        return merge_lines(lines)
    return None


def round_geom(g, nd=6):
    return shapely.set_precision(g, 10 ** -nd) if g is not None else None


def to_feature(geom, props, nd=6):
    gj = mapping(geom)

    def rnd(x):
        if isinstance(x, (list, tuple)):
            if x and isinstance(x[0], (int, float)):
                return [round(float(x[0]), nd), round(float(x[1]), nd)]
            return [rnd(y) for y in x]
        return x
    gj = {"type": gj["type"], "coordinates": rnd(gj["coordinates"])}
    return {"type": "Feature", "properties": {k: v for k, v in props.items() if v is not None}, "geometry": gj}


def write_fc(path, feats, extra=None):
    fc = {"type": "FeatureCollection", "features": feats}
    if extra:
        fc.update(extra)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(fc, ensure_ascii=False, separators=(",", ":")).replace(chr(0x2014), "-"), encoding="utf-8")
    return path


def geod_area_km2(g):
    from pyproj import Geod
    geod = Geod(ellps="WGS84")
    try:
        a, _ = geod.geometry_area_perimeter(g)
        return abs(a) / 1e6
    except Exception:
        return 0.0


def explode_lines(g):
    if g is None or g.is_empty:
        return []
    if g.geom_type == "LineString":
        return [g]
    if hasattr(g, "geoms"):
        out = []
        for x in g.geoms:
            out += explode_lines(x)
        return out
    return []


def name_props(t):
    return {"name": t.get("name:fr") or t.get("name:en") or t.get("name"), "name_ar": t.get("name:ar"),
            "name_en": t.get("name:en"), "name_local": t.get("name")}
