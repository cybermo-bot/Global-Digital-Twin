"""Shared helpers for the Sentinel data pipeline.

Paths, the model grid definition, cached HTTP downloads, Overpass queries,
layer storage for the grid assembler, JSON writing with rounding, and the
datasets.json registry. Every step script imports this module.
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import sys
import time
from pathlib import Path

import numpy as np

# --------------------------------------------------------------------------
# Paths
# --------------------------------------------------------------------------
PIPE = Path(__file__).resolve().parent            # data-pipeline/
PROJECT = PIPE.parent
CACHE = PIPE / "cache"
WORK = CACHE / "work"                              # processed intermediates
LAYERS = WORK / "layers"                           # per-cell layers for grid.json
PUBLIC = PROJECT / "public" / "data"
DATASETS_JSON = PROJECT / "data" / "sources" / "datasets.json"
DOCS = PROJECT / "docs"
FIGURES = DOCS / "research" / "figures"

RETRIEVED = "2026-11-21"
USER_AGENT = "sentinel-data-pipeline/0.1 (research digital twin; python-requests)"

for _d in (CACHE, WORK, LAYERS, PUBLIC):
    _d.mkdir(parents=True, exist_ok=True)

# Windows consoles default to cp1252; force UTF-8 so Arabic place names print.
try:
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
except Exception:
    pass

# --------------------------------------------------------------------------
# Region and grid
# --------------------------------------------------------------------------
REGION = json.loads((PIPE / "region.json").read_text(encoding="utf-8"))
W, S, E, N = REGION["bbox"]
BBOX = (W, S, E, N)
NX = REGION["grid"]["nx"]
NY = REGION["grid"]["ny"]
DLON = REGION["grid"]["dLon"]
DLAT = REGION["grid"]["dLat"]
assert abs(W + NX * DLON - E) < 1e-9 and abs(N - NY * DLAT - S) < 1e-9


def cell_centers():
    """Return (lon2d, lat2d) arrays of shape (NY, NX), row 0 = north."""
    lons = W + (np.arange(NX) + 0.5) * DLON
    lats = N - (np.arange(NY) + 0.5) * DLAT
    return np.meshgrid(lons, lats)


def cell_of(lon, lat):
    """Row, col of the cell containing lon/lat (arrays ok). -1 when outside."""
    lon = np.asarray(lon, dtype=float)
    lat = np.asarray(lat, dtype=float)
    col = np.floor((lon - W) / DLON).astype(int)
    row = np.floor((N - lat) / DLAT).astype(int)
    ok = (col >= 0) & (col < NX) & (row >= 0) & (row < NY)
    return np.where(ok, row, -1), np.where(ok, col, -1)


def row_area_km2():
    """Ellipsoidal (WGS84) area of one grid cell in each row, km2."""
    from pyproj import Geod
    g = Geod(ellps="WGS84")
    out = []
    for r in range(NY):
        lat_n = N - r * DLAT
        lat_s = lat_n - DLAT
        a, _ = g.polygon_area_perimeter([W, W + DLON, W + DLON, W], [lat_s, lat_s, lat_n, lat_n])
        out.append(abs(a) / 1e6)
    return np.array(out)


def grid_transform():
    from rasterio.transform import from_origin
    return from_origin(W, N, DLON, DLAT)


# --------------------------------------------------------------------------
# GDAL / HTTP
# --------------------------------------------------------------------------
def setup_gdal():
    import certifi
    os.environ.setdefault("CURL_CA_BUNDLE", certifi.where())
    os.environ.setdefault("GDAL_DISABLE_READDIR_ON_OPEN", "EMPTY_DIR")
    os.environ.setdefault("GDAL_HTTP_MAX_RETRY", "5")
    os.environ.setdefault("GDAL_HTTP_RETRY_DELAY", "3")
    os.environ.setdefault("CPL_VSIL_CURL_ALLOWED_EXTENSIONS", ".tif,.TIF,.tiff,.jp2,.vrt")
    os.environ.setdefault("GDAL_HTTP_USERAGENT", USER_AGENT)


def _session():
    import requests
    s = requests.Session()
    s.headers.update({"User-Agent": USER_AGENT})
    return s


SESSION = None


def session():
    global SESSION
    if SESSION is None:
        SESSION = _session()
    return SESSION


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


def http_get(url, cache_path=None, params=None, headers=None, timeout=120, retries=4,
             backoff=10, method="GET", data=None, ok_status=(200,), binary=True):
    """GET (or POST) with retries. When cache_path is given and exists, return
    its content without any network access (offline reruns)."""
    if cache_path is not None:
        cache_path = Path(cache_path)
        if cache_path.exists() and cache_path.stat().st_size > 0:
            b = cache_path.read_bytes()
            return b if binary else b.decode("utf-8")
    last = None
    for attempt in range(retries):
        try:
            r = session().request(method, url, params=params, headers=headers, timeout=timeout, data=data)
            if r.status_code in ok_status:
                b = r.content
                if cache_path is not None:
                    cache_path.parent.mkdir(parents=True, exist_ok=True)
                    tmp = cache_path.with_suffix(cache_path.suffix + ".part")
                    tmp.write_bytes(b)
                    tmp.replace(cache_path)
                return b if binary else b.decode("utf-8")
            last = f"HTTP {r.status_code}: {r.text[:300]}"
            if r.status_code == 429:
                wait = max(backoff * (attempt + 1), 60)
                log(f"  429 rate limited, sleeping {wait}s")
                time.sleep(wait)
                continue
            if r.status_code in (400, 401, 403, 404):
                break
        except Exception as e:  # network errors
            last = repr(e)
        time.sleep(backoff * (attempt + 1))
    raise RuntimeError(f"request failed for {url}: {last}")


def http_json(url, cache_path=None, **kw):
    return json.loads(http_get(url, cache_path=cache_path, binary=False, **kw))


def download(url, dest, timeout=600, retries=4, chunk=1 << 20):
    """Stream a file to dest (skips if present). Returns dest Path."""
    dest = Path(dest)
    if dest.exists() and dest.stat().st_size > 0:
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".part")
    last = None
    for attempt in range(retries):
        try:
            with session().get(url, stream=True, timeout=timeout) as r:
                if r.status_code != 200:
                    last = f"HTTP {r.status_code}"
                    if r.status_code in (403, 404):
                        break
                    time.sleep(10 * (attempt + 1))
                    continue
                n = 0
                with open(tmp, "wb") as f:
                    for part in r.iter_content(chunk):
                        f.write(part)
                        n += len(part)
            tmp.replace(dest)
            log(f"  downloaded {dest.name} ({n/1e6:.1f} MB)")
            return dest
        except Exception as e:
            last = repr(e)
            time.sleep(10 * (attempt + 1))
    raise RuntimeError(f"download failed for {url}: {last}")


OVERPASS_ENDPOINTS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
]


def overpass(query, cache_name, timeout=300):
    """Run an Overpass QL query (cached by name under cache/osm)."""
    cache = CACHE / "osm" / f"{cache_name}.json"
    if cache.exists() and cache.stat().st_size > 0:
        return json.loads(cache.read_text(encoding="utf-8"))
    last = None
    for ep in OVERPASS_ENDPOINTS:
        for attempt in range(3):
            try:
                r = session().post(ep, data={"data": query}, timeout=timeout)
                if r.status_code == 200 and r.text.lstrip().startswith("{"):
                    d = r.json()
                    if "remark" in d and "error" in d.get("remark", "").lower():
                        last = d["remark"]
                        time.sleep(20)
                        continue
                    cache.parent.mkdir(parents=True, exist_ok=True)
                    cache.write_text(r.text, encoding="utf-8")
                    time.sleep(3)
                    return d
                last = f"{ep} HTTP {r.status_code} {r.text[:200]}"
                time.sleep(30 if r.status_code in (429, 504) else 10)
            except Exception as e:
                last = f"{ep} {e!r}"
                time.sleep(10)
    raise RuntimeError(f"overpass failed for {cache_name}: {last}")


# --------------------------------------------------------------------------
# Rounding and JSON
# --------------------------------------------------------------------------
def sig(x, n=4):
    """Round to n significant digits; None stays None, NaN becomes None."""
    if x is None:
        return None
    x = float(x)
    if not math.isfinite(x):
        return None
    if x == 0:
        return 0
    d = n - 1 - int(math.floor(math.log10(abs(x))))
    v = round(x, d)
    if d <= 0:
        return int(v)
    return v


def sig_list(arr, n=4):
    return [sig(v, n) for v in np.asarray(arr, dtype=float).ravel()]


def dec_list(arr, d=1):
    out = []
    for v in np.asarray(arr, dtype=float).ravel():
        if not math.isfinite(v):
            out.append(None)
        else:
            r = round(float(v), d)
            out.append(int(r) if d == 0 else r)
    return out


def write_json(path, obj, indent=None):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    txt = json.dumps(obj, ensure_ascii=False, indent=indent, separators=None if indent else (",", ":"),
                     allow_nan=False)
    path.write_text(no_em_dash(txt), encoding="utf-8")
    return path


EM_DASH = chr(0x2014)


def no_em_dash(txt):
    """Project rule: no em dash anywhere. Source strings (OSM names, dataset
    titles) that contain one get a plain hyphen instead."""
    return txt.replace(EM_DASH, "-")


def read_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


def rel_public(path):
    """Bundle path relative to the project root, forward slashes."""
    return Path(path).resolve().relative_to(PROJECT).as_posix()


# --------------------------------------------------------------------------
# Layers for grid.json
# --------------------------------------------------------------------------
def save_layer(layer_id, values, unit, source, description, status="DATA", note=None, digits=4):
    """Store one per-cell layer (NY x NX array, NaN = null) for 90_grid.py."""
    a = np.asarray(values, dtype=float)
    assert a.shape == (NY, NX), (layer_id, a.shape)
    obj = {"unit": unit, "source": source, "status": status, "description": description,
           "digits": digits, "values": [None if not math.isfinite(v) else float(v) for v in a.ravel()]}
    if note:
        obj["note"] = note
    write_json(LAYERS / f"{layer_id}.json", obj)
    fin = a[np.isfinite(a)]
    if fin.size:
        log(f"  layer {layer_id}: min {fin.min():.4g} max {fin.max():.4g} mean {fin.mean():.4g} "
            f"sum {fin.sum():.6g} nulls {a.size - fin.size}")
    else:
        log(f"  layer {layer_id}: all null")


def load_layer(layer_id):
    p = LAYERS / f"{layer_id}.json"
    if not p.exists():
        return None
    d = read_json(p)
    return np.array([np.nan if v is None else v for v in d["values"]], dtype=float).reshape(NY, NX)


# --------------------------------------------------------------------------
# datasets.json registry
# --------------------------------------------------------------------------
def upsert_dataset(entry):
    """Insert or replace one dataset record (matched by id)."""
    entry = dict(entry)
    entry.setdefault("type", "dataset")
    entry.setdefault("retrieved", RETRIEVED)
    order = ["id", "type", "title", "provider", "url", "licence", "attribution", "retrieved", "files",
             "status", "notes"]
    entry = {k: entry[k] for k in order if k in entry} | {k: v for k, v in entry.items() if k not in order}
    DATASETS_JSON.parent.mkdir(parents=True, exist_ok=True)
    items = []
    if DATASETS_JSON.exists():
        try:
            items = json.loads(DATASETS_JSON.read_text(encoding="utf-8"))
        except Exception:
            items = []
    items = [x for x in items if x.get("id") != entry["id"]]
    items.append(entry)
    items.sort(key=lambda x: x["id"])
    DATASETS_JSON.write_text(no_em_dash(json.dumps(items, ensure_ascii=False, indent=2)), encoding="utf-8")


# --------------------------------------------------------------------------
# Status notes (successes and failures) gathered for the quality report
# --------------------------------------------------------------------------
STATUS_DIR = WORK / "status"


def record_status(step, key, value):
    STATUS_DIR.mkdir(parents=True, exist_ok=True)
    p = STATUS_DIR / f"{step}.json"
    d = read_json(p) if p.exists() else {}
    d[key] = value
    write_json(p, d, indent=1)


def load_status(step):
    p = STATUS_DIR / f"{step}.json"
    return read_json(p) if p.exists() else {}


# --------------------------------------------------------------------------
# Terrarium PNG
# --------------------------------------------------------------------------
def terrarium_rgb(elev):
    """Encode elevation (m, NaN allowed -> 0 m) as Terrarium RGB uint8 array.
    elevation = R*256 + G + B/256 - 32768"""
    e = np.nan_to_num(np.asarray(elev, dtype=np.float64), nan=0.0)
    v = e + 32768.0
    r = np.floor(v / 256.0)
    g = np.floor(v - r * 256.0)
    b = np.floor((v - r * 256.0 - g) * 256.0)
    rgb = np.stack([r, g, b], axis=-1)
    return np.clip(rgb, 0, 255).astype(np.uint8)


def terrarium_decode(rgb):
    rgb = rgb.astype(np.float64)
    return rgb[..., 0] * 256 + rgb[..., 1] + rgb[..., 2] / 256 - 32768
