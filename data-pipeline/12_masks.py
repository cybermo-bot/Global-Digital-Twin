"""Step 12: water and wetland masks for the region and village terrain shaders.

Region: public/data/region/terrain/watermask.png, same grid as heightmap.png (2400 x 1600, row 0 north).
  R = open water: the sea and the coastal lagoons (DEM surface at 0 m, where the Copernicus DEM
      flattens water) plus every OSM water polygon in region/vector/water.geojson.
  G = 0 (reserved).
Village: public/data/village/watermask.png, same grid as the village heightmap (600 x 600).
  R = open water: OSM canals and drains drawn with an assumed width (canal 6 m, drain 3 m).
  G = wetland: OSM natural=wetland polygons (salt marsh around Raoued).

Inputs are files the earlier steps already wrote, so this step needs no network.
Pure PIL and numpy.
"""
import json

import numpy as np
from PIL import Image, ImageDraw

from common import PUBLIC, log

# Display widths of linear waterways (metres). ASSUMED: OSM does not record widths here.
CANAL_WIDTH_M = 6.0
DRAIN_WIDTH_M = 3.0


def decode_terrarium(path):
    a = np.asarray(Image.open(path).convert("RGB")).astype(np.float64)
    return a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768


def rings(geom):
    if geom["type"] == "Polygon":
        return [geom["coordinates"]]
    if geom["type"] == "MultiPolygon":
        return geom["coordinates"]
    return []


def lines(geom):
    if geom["type"] == "LineString":
        return [geom["coordinates"]]
    if geom["type"] == "MultiLineString":
        return geom["coordinates"]
    return []


def draw_polygons(draw, features, to_px, value):
    for f in features:
        for poly in rings(f["geometry"]):
            outer, *holes = poly
            draw.polygon([to_px(x, y) for x, y in outer], fill=value)
            for h in holes:
                draw.polygon([to_px(x, y) for x, y in h], fill=0)


def region():
    meta = json.loads((PUBLIC / "region/terrain/meta.json").read_text(encoding="utf-8"))
    w, h = meta["width"], meta["height"]
    W, S, E, N = meta["bbox"]
    elev = decode_terrarium(PUBLIC / "region/terrain/heightmap.png")
    sea = elev <= 0.01

    def to_px(lon, lat):
        return ((lon - W) / (E - W) * w, (N - lat) / (N - S) * h)

    img = Image.new("L", (w, h), 0)
    water = json.loads((PUBLIC / "region/vector/water.geojson").read_text(encoding="utf-8"))
    draw_polygons(ImageDraw.Draw(img), water["features"], to_px, 255)
    r = np.maximum(np.asarray(img), np.where(sea, 255, 0)).astype(np.uint8)
    out = np.zeros((h, w, 3), np.uint8)
    out[..., 0] = r
    Image.fromarray(out).save(PUBLIC / "region/terrain/watermask.png", optimize=True)
    log(f"region watermask: {(r > 127).mean() * 100:.1f}% water")


def village():
    meta = json.loads((PUBLIC / "village/meta.json").read_text(encoding="utf-8"))
    hm = meta["heightmap"]
    w, h = hm["width"], hm["height"]
    W, S, E, N = meta["bbox"]
    px_m = hm["pixelM"][0]

    def to_px(lon, lat):
        return ((lon - W) / (E - W) * w, (N - lat) / (N - S) * h)

    water = json.loads((PUBLIC / "village/water.geojson").read_text(encoding="utf-8"))
    rimg = Image.new("L", (w, h), 0)
    gimg = Image.new("L", (w, h), 0)
    rd, gd = ImageDraw.Draw(rimg), ImageDraw.Draw(gimg)
    wet = [f for f in water["features"] if f["properties"].get("natural") == "wetland"]
    draw_polygons(gd, wet, to_px, 255)
    for f in water["features"]:
        kind = f["properties"].get("waterway")
        if not kind:
            continue
        width_px = max(1, round((CANAL_WIDTH_M if kind == "canal" else DRAIN_WIDTH_M) / px_m))
        for ln in lines(f["geometry"]):
            rd.line([to_px(x, y) for x, y in ln], fill=255, width=width_px, joint="curve")
    out = np.zeros((h, w, 3), np.uint8)
    out[..., 0] = np.asarray(rimg)
    out[..., 1] = np.asarray(gimg)
    Image.fromarray(out).save(PUBLIC / "village/watermask.png", optimize=True)
    log(f"village watermask: water {(out[..., 0] > 127).mean() * 100:.2f}%, wetland {(out[..., 1] > 127).mean() * 100:.1f}%")


def main():
    region()
    village()


if __name__ == "__main__":
    main()
