"""Step 09: Sentinel-2 L2A imagery from the Element84 Earth Search STAC (AWS COGs).

Scene search: collection sentinel-2-l2a, late spring and summer (15 Apr to
15 Sep) of 2022 to 2026. A date qualifies when the union of that day's item
footprints covers the whole bbox and every item has eo:cloud_cover < 2.
The clearest qualifying date is used for the region and village images.
A second, spring date (for a greener look) is chosen when its in-bbox cloud
fraction measured with the SCL band is below 2 percent.

Region image: the 'visual' (TCI) asset of every item of the date, read at the
20 m overview and warped to EPSG:4326 on the bbox at 4800 x 3200 px
(0.00025 deg), mosaicked (first valid pixel wins), then graded (see grade()).
Village: full 10 m TCI warped to the village box at about 10 m, then Lanczos
upsampled to 2048 px. NDVI from B04 (red) and B08 (nir) at 10 m of the same
scene; Earth Search has already applied the BOA offset (property
earthsearch:boa_offset_applied), checked on sea pixels, so reflectance = DN/10000.
"""
import collections
import datetime as dt

import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.transform import from_origin
from rasterio.vrt import WarpedVRT
from PIL import Image
from shapely.geometry import box, shape
from shapely.ops import unary_union

from common import (BBOX, CACHE, PUBLIC, WORK, W, N, S, E, log, read_json, record_status, setup_gdal,
                    upsert_dataset, write_json, rel_public)

STAC = "https://earth-search.aws.element84.com/v1"
OUT = PUBLIC / "region" / "imagery"
VOUT = PUBLIC / "village"
RW, RH = 4800, 3200
CDIR = CACHE / "s2"
SCL_CLOUD = {3, 8, 9, 10}  # cloud shadow, cloud medium, cloud high, thin cirrus


def search():
    cache = CDIR / "search.json"
    if cache.exists():
        return read_json(cache)
    from pystac_client import Client
    cat = Client.open(STAC)
    bb = box(W, S, E, N)
    out = []
    for yr in range(2022, 2027):
        items = list(cat.search(collections=["sentinel-2-l2a"], bbox=[W, S, E, N],
                                datetime=f"{yr}-04-15/{yr}-09-15", max_items=3000).items())
        byd = collections.defaultdict(list)
        for it in items:
            byd[it.datetime.date().isoformat()].append(it)
        for d, its in sorted(byd.items()):
            cov = unary_union([shape(it.geometry) for it in its]).intersection(bb).area / bb.area
            if cov < 0.999:
                continue
            out.append({"date": d, "coverage": cov, "maxCloud": max(it.properties["eo:cloud_cover"] for it in its),
                        "items": [{"id": it.id, "datetime": it.datetime.isoformat(),
                                   "cloud": it.properties["eo:cloud_cover"],
                                   "tile": it.properties.get("s2:mgrs_tile") or it.id.split("_")[1],
                                   "platform": it.properties.get("platform"),
                                   "baseline": it.properties.get("s2:processing_baseline"),
                                   "offsetApplied": it.properties.get("earthsearch:boa_offset_applied"),
                                   "nodataPct": it.properties.get("s2:nodata_pixel_percentage"),
                                   "geometry": it.geometry,
                                   "assets": {k: it.assets[k].href for k in ("visual", "red", "nir", "scl")}}
                                  for it in its]})
    write_json(cache, out)
    return out


def warp_read(href, bounds, width, height, count, overview=None, resampling=Resampling.bilinear, dtype=None):
    l, b, r, t = bounds
    tr = from_origin(l, t, (r - l) / width, (t - b) / height)
    kw = {"overview_level": overview} if overview is not None else {}
    with rasterio.open(href, **kw) as ds:
        with WarpedVRT(ds, crs="EPSG:4326", transform=tr, width=width, height=height, resampling=resampling,
                       nodata=0) as vrt:
            a = vrt.read(list(range(1, count + 1)))
    return a if dtype is None else a.astype(dtype)


def read_piece(it, key, bounds, w, h, count, overview, resampling, tag):
    cache = CDIR / f"piece_{tag}_{it['id']}_{key}_{w}x{h}.npy"
    if cache.exists():
        return np.load(cache)
    log(f"    reading {key} of {it['id']}")
    a = warp_read(it["assets"][key], bounds, w, h, count, overview, resampling)
    np.save(cache, a)
    return a


def mosaic(items, key, bounds, w, h, count, overview=None, resampling=Resampling.bilinear, tag="", blend="first",
           ramp_px=240):
    """Mosaic the pieces of one date. blend='first': least cloudy piece wins.
    blend='feather': weighted mean where pieces overlap, weight rising with
    the distance from each piece's data edge (smoothstep over ramp_px), which
    hides the brightness step between adjacent orbits (sun glint over sea)."""
    from scipy import ndimage
    bpoly = box(*bounds)
    pieces = [it for it in sorted(items, key=lambda x: x["cloud"]) if shape(it["geometry"]).intersects(bpoly)]
    if blend == "first":
        acc = None
        for it in pieces:
            a = read_piece(it, key, bounds, w, h, count, overview, resampling, tag)
            if acc is None:
                acc = np.zeros_like(a)
            valid = (a > 0).all(axis=0)
            empty = (acc == 0).all(axis=0)
            m = valid & empty
            acc[:, m] = a[:, m]
        return acc
    acc = np.zeros((count, h, w), "float32")
    wsum = np.zeros((h, w), "float32")
    for it in pieces:
        a = read_piece(it, key, bounds, w, h, count, overview, resampling, tag)
        valid = (a > 0).all(axis=0)
        if not valid.any():
            continue
        d = ndimage.distance_transform_edt(valid).astype("float32")
        t = np.clip(d / ramp_px, 0, 1)
        wt = t * t * (3 - 2 * t)
        wt[valid & (wt == 0)] = 1e-6
        acc += a.astype("float32") * wt
        wsum += wt
    out = np.where(wsum > 0, acc / np.maximum(wsum, 1e-12), 0)
    return np.clip(np.round(out), 0, 255).astype("uint8")


def apply_grade(rgb, p):
    x = rgb.astype("float64")
    valid = (rgb > 0).all(axis=0)
    x = np.stack([x[c] * p["channelGains"][c] for c in range(3)])
    y = np.clip((x - p["blackPoint"]) / (p["whitePoint"] - p["blackPoint"]), 0, 1) ** p["gamma"]
    luma = 0.2126 * y[0] + 0.7152 * y[1] + 0.0722 * y[2]
    y = np.clip(luma + p["saturation"] * (y - luma), 0, 1)
    out = (y * 255 + 0.5).astype("uint8")
    out[:, ~valid] = 0
    return out


def grade(rgb, land_mask=None):
    """Light, documented colour balance of the TCI.
    1. Quarter-strength grey-world balance on land: each channel is multiplied
       by (Y / median_c)^0.25, where median_c is the land median of the channel
       and Y the Rec.709 luma of the medians (tones down the orange cast of
       bare soil in the TCI without neutralising it).
    2. One shared black point (0.3rd percentile of min(R,G,B) on land) and
       white point (99.8th percentile of max(R,G,B) on land), so hue is kept.
    3. Gamma 0.95 and saturation x0.95 around Rec.709 luma.
    Returns the graded uint8 image and the exact parameters."""
    x = rgb.astype("float64")
    valid = (rgb > 0).all(axis=0)
    ref = valid if land_mask is None else (valid & land_mask)
    med = [float(np.median(x[c][ref])) for c in range(3)]
    y709 = 0.2126 * med[0] + 0.7152 * med[1] + 0.0722 * med[2]
    strength, gamma, sat = 0.25, 0.95, 0.95
    f = [(y709 / m) ** strength for m in med]
    x = np.stack([x[c] * f[c] for c in range(3)])
    black = float(np.percentile(x.min(axis=0)[ref], 0.3))
    white = float(np.percentile(x.max(axis=0)[ref], 99.8))
    params = {"input": "Sentinel-2 L2A TCI (visual asset) uint8",
              "greyWorldStrength": strength, "landMedianRGB": [round(v, 1) for v in med],
              "channelGains": [round(v, 4) for v in f], "blackPoint": round(black, 2), "whitePoint": round(white, 2),
              "gamma": gamma, "saturation": sat,
              "formula": "x_c = TCI_c * gain_c; v = clip((x - black) / (white - black), 0, 1)^gamma; out = clip(luma + sat*(v - luma)); luma Rec.709",
              "statisticsOver": "valid land pixels (WorldCover sea mask)" if land_mask is not None else "valid pixels"}
    return apply_grade(rgb, params), params


def bbox_cloud_fraction(items, bounds):
    scl = mosaic(items, "scl", bounds, 1200, 800, 1, overview=1, resampling=Resampling.nearest, tag="cloudcheck")
    v = scl[0]
    valid = v > 0
    return float(np.isin(v[valid], list(SCL_CLOUD)).mean()), float(valid.mean())


def main():
    setup_gdal()
    CDIR.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)
    cands = search()
    log("full-coverage dates: " + ", ".join(f"{c['date']} (max cloud {c['maxCloud']:.2f})" for c in cands))
    good = [c for c in cands if c["maxCloud"] < 2]
    assert good, "no qualifying Sentinel-2 date"
    main_d = sorted(good, key=lambda c: (c["maxCloud"], c["date"]))[0]
    log(f"region date {main_d['date']}: {[i['id'] for i in main_d['items']]}")
    record_status("09_sentinel2", "candidates", [{k: c[k] for k in ("date", "coverage", "maxCloud")} for c in cands])

    # land mask on the image grid (from the 10 m WorldCover sea mask) for grading statistics
    sm = read_json(WORK / "sea_mask_10m_meta.json")
    sea10 = np.unpackbits(np.load(WORK / "sea_mask_10m.npy"))[: sm["shape"][0] * sm["shape"][1]].reshape(sm["shape"])
    ry, rx = sm["shape"][0] // RH, sm["shape"][1] // RW
    land_img = sea10[: RH * ry, : RW * rx].reshape(RH, ry, RW, rx).mean(axis=(1, 3)) < 0.5

    def region_image(c, name, label):
        rgb = mosaic(c["items"], "visual", BBOX, RW, RH, 3, overview=0, tag=c["date"], blend="feather")
        holes = int(((rgb == 0).all(axis=0)).sum())
        img, params = grade(rgb, land_img)
        Image.fromarray(np.moveaxis(img, 0, -1), "RGB").save(OUT / name, quality=90, optimize=True, progressive=True)
        log(f"  {name}: holes {holes} px, grading {params}")
        return {"file": f"region/imagery/{name}", "date": c["date"], "label": label, "width": RW, "height": RH,
                "bbox": list(BBOX), "crs": "EPSG:4326", "pixelDeg": (E - W) / RW,
                "items": [{k: i[k] for k in ("id", "datetime", "tile", "platform", "cloud", "baseline")} for i in c["items"]],
                "tiles": sorted({i["tile"] for i in c["items"]}), "emptyPixels": holes, "grading": params,
                "resampling": "bilinear from the 20 m overview of the TCI COGs, warped to EPSG:4326",
                "mosaic": "pieces of the same date (adjacent S2A and S2B orbits) blended with a 240 px (about 6 km) smoothstep feather where they overlap",
                "attribution": f"Contains modified Copernicus Sentinel data {c['date'][:4]}"}

    meta = {"source": "sentinel2-l2a-earth-search", "primary": region_image(main_d, "s2_region.jpg", "summer, cloud free")}

    # optional spring image: greenest season, check in-bbox cloud with SCL
    spring = [c for c in cands if c["date"][5:7] in ("04", "05") and c["maxCloud"] < 10]
    spring_info = []
    for c in sorted(spring, key=lambda c: c["maxCloud"]):
        frac, validf = bbox_cloud_fraction(c["items"], BBOX)
        spring_info.append({"date": c["date"], "tileMaxCloud": c["maxCloud"], "bboxCloudFraction": frac})
        log(f"  spring candidate {c['date']}: in-bbox cloud/shadow fraction {frac:.4f}")
        if frac < 0.02:
            meta["spring"] = region_image(c, "s2_region_spring.jpg", f"spring, in-bbox cloud fraction {frac:.3f} (SCL)")
            meta["spring"]["bboxCloudFraction"] = frac
            break
    meta["springCandidates"] = spring_info
    write_json(OUT / "meta.json", meta, indent=1)

    # ---- village: 10 m TCI and NDVI of the same scene
    vm = read_json(VOUT / "meta.json")
    vb = vm["bbox"]
    lat_c = (vb[1] + vb[3]) / 2
    wpx = int(round((vb[2] - vb[0]) * 111_320 * np.cos(np.deg2rad(lat_c)) / 10))
    hpx = int(round((vb[3] - vb[1]) * 110_950 / 10))
    vitems = [i for i in main_d["items"] if shape(i["geometry"]).contains(box(*vb))] or main_d["items"]
    tci = mosaic(vitems, "visual", vb, wpx, hpx, 3, overview=None, resampling=Resampling.nearest, tag="village_" + main_d["date"])
    # same grading parameters as the region image, so colours match across scales
    vparams = dict(meta["primary"]["grading"], note="same parameters as the region image")
    img = apply_grade(tci, vparams)
    big = Image.fromarray(np.moveaxis(img, 0, -1), "RGB").resize((2048, 2048), Image.LANCZOS)
    big.save(VOUT / "s2_village.jpg", quality=90, optimize=True, progressive=True)
    red = mosaic(vitems, "red", vb, wpx, hpx, 1, resampling=Resampling.nearest, tag="village_" + main_d["date"])[0].astype("float64")
    nir = mosaic(vitems, "nir", vb, wpx, hpx, 1, resampling=Resampling.nearest, tag="village_" + main_d["date"])[0].astype("float64")
    applied = all(i.get("offsetApplied") for i in vitems)
    off = 0.0 if applied else -1000.0
    rr, nn = (red + off) / 10000.0, (nir + off) / 10000.0
    valid = (red > 0) & (nir > 0) & ((rr + nn) > 0)
    ndvi = np.where(valid, (nn - rr) / np.where(valid, nn + rr, 1), np.nan)
    ndvi = np.clip(ndvi, -1, 1)
    gray = np.where(valid, np.round((ndvi + 1) / 2 * 255), 0).astype("uint8")
    alpha = np.where(valid, 255, 0).astype("uint8")
    Image.fromarray(np.stack([gray, alpha], -1), "LA").save(VOUT / "ndvi_village.png", optimize=True)
    log(f"  village {wpx}x{hpx} px at 10 m, NDVI mean {np.nanmean(ndvi):.3f} min {np.nanmin(ndvi):.3f} max {np.nanmax(ndvi):.3f}")
    vm["imagery"] = {"file": "village/s2_village.jpg", "date": main_d["date"], "width": 2048, "height": 2048,
                     "nativePx": [wpx, hpx], "nativeResolutionM": 10,
                     "resampling": "TCI 10 m nearest onto the box grid, then Lanczos upsampling to 2048 px (no added detail)",
                     "items": [i["id"] for i in vitems], "grading": vparams,
                     "attribution": f"Contains modified Copernicus Sentinel data {main_d['date'][:4]}"}
    vm["ndvi"] = {"file": "village/ndvi_village.png", "date": main_d["date"], "width": wpx, "height": hpx,
                  "resolutionM": 10, "bands": "B04 red, B08 nir (L2A surface reflectance)",
                  "encoding": "8-bit grey + alpha: ndvi = L / 255 * 2 - 1; alpha 0 = no data",
                  "boaOffsetApplied": applied, "reflectance": "DN / 10000" if applied else "(DN - 1000) / 10000",
                  "stats": {"mean": round(float(np.nanmean(ndvi)), 3), "min": round(float(np.nanmin(ndvi)), 3),
                            "max": round(float(np.nanmax(ndvi)), 3)},
                  "attribution": f"Contains modified Copernicus Sentinel data {main_d['date'][:4]}"}
    write_json(VOUT / "meta.json", vm, indent=1)
    record_status("09_sentinel2", "chosen", main_d["date"])
    record_status("09_sentinel2", "spring", meta.get("spring", {}).get("date"))

    files = [rel_public(OUT / "s2_region.jpg"), rel_public(OUT / "meta.json"), rel_public(VOUT / "s2_village.jpg"),
             rel_public(VOUT / "ndvi_village.png")]
    if "spring" in meta:
        files.insert(1, rel_public(OUT / "s2_region_spring.jpg"))
    years = sorted({main_d["date"][:4]} | ({meta["spring"]["date"][:4]} if "spring" in meta else set()))
    upsert_dataset({
        "id": "sentinel2-l2a-earth-search",
        "title": f"Sentinel-2 L2A surface reflectance, {main_d['date']}" + (f" and {meta['spring']['date']}" if "spring" in meta else "")
                 + ", MGRS tiles " + ", ".join(meta["primary"]["tiles"]),
        "provider": "ESA Copernicus Sentinel-2, COGs on AWS (sentinel-cogs), indexed by Element84 Earth Search STAC v1",
        "url": STAC + "/collections/sentinel-2-l2a",
        "licence": "Copernicus Sentinel data terms (free, full and open; attribution required)",
        "attribution": " / ".join(f"Contains modified Copernicus Sentinel data {y}" for y in years),
        "files": files,
        "notes": (f"Region: TCI at the 20 m overview warped to 4800 x 3200 px EPSG:4326 and lightly graded (meta.json). "
                  f"Items: {', '.join(i['id'] for i in main_d['items'])}. Village: 10 m TCI Lanczos-upsampled to 2048 px; "
                  "NDVI from B04/B08 at 10 m."),
    })


if __name__ == "__main__":
    main()
