"""Download one file into assets/original/<assetId>/ and record provenance.

Usage (run from anywhere, Python 3.10+, no third-party packages):
    py -I assets/tools/fetch.py <assetId> <url> [relative/target/name]

The downloaded bytes are written untouched. The SHA-256, size, URL and UTC
time are appended to assets/tools/provenance.json so the manifest can cite
them. A file that already exists with the same URL is not downloaded again.
Nothing downloaded is ever executed.
"""
import hashlib
import json
import os
import sys
import time
import urllib.parse
import urllib.request

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
ORIG = os.path.join(ROOT, "assets", "original")
PROV = os.path.join(ROOT, "assets", "tools", "provenance.json")
UA = "sentinel-asset-fetch/1.0 (student project; python urllib)"


def sha256_of(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def load_prov():
    if os.path.exists(PROV):
        with open(PROV, "r", encoding="utf-8") as f:
            return json.load(f)
    return {"files": []}


def save_prov(p):
    tmp = PROV + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(p, f, indent=1)
    os.replace(tmp, PROV)


def fetch(asset_id, url, rel=None, retries=4):
    if rel is None:
        rel = os.path.basename(urllib.parse.unquote(urllib.parse.urlparse(url).path))
    dest = os.path.join(ORIG, asset_id, rel)
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    prov = load_prov()
    for e in prov["files"]:
        if e["path"] == os.path.relpath(dest, ROOT).replace("\\", "/") and e["url"] == url and os.path.exists(dest):
            print("cached", rel, e["sha256"][:12])
            return e
    last = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=300) as r, open(dest + ".part", "wb") as out:
                while True:
                    b = r.read(1 << 20)
                    if not b:
                        break
                    out.write(b)
            os.replace(dest + ".part", dest)
            break
        except Exception as ex:  # network hiccup: retry
            last = ex
            time.sleep(2 + attempt * 3)
    else:
        raise SystemExit(f"failed {url}: {last}")
    entry = {
        "assetId": asset_id,
        "path": os.path.relpath(dest, ROOT).replace("\\", "/"),
        "url": url,
        "bytes": os.path.getsize(dest),
        "sha256": sha256_of(dest),
        "fetchedUtc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    prov = load_prov()
    prov["files"] = [e for e in prov["files"] if e["path"] != entry["path"]] + [entry]
    save_prov(prov)
    print("ok", rel, entry["bytes"], entry["sha256"][:12])
    return entry


def fetch_list(tsv_path, workers=6):
    """Batch mode: each line is assetId<TAB>url[<TAB>relative/name]."""
    import threading
    from concurrent.futures import ThreadPoolExecutor

    lock = threading.Lock()
    jobs = []
    with open(tsv_path, "r", encoding="utf-8") as f:
        for line in f:
            line = line.rstrip("\r\n")
            if not line or line.startswith("#"):
                continue
            parts = line.split("\t")
            jobs.append((parts[0], parts[1], parts[2] if len(parts) > 2 else None))

    def one(job):
        asset_id, url, rel = job
        if rel is None:
            rel = os.path.basename(urllib.parse.unquote(urllib.parse.urlparse(url).path))
        dest = os.path.join(ORIG, asset_id, rel)
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        relp = os.path.relpath(dest, ROOT).replace("\\", "/")
        with lock:
            for e in load_prov()["files"]:
                if e["path"] == relp and e["url"] == url and os.path.exists(dest):
                    return
        last = None
        for attempt in range(4):
            try:
                req = urllib.request.Request(url, headers={"User-Agent": UA})
                with urllib.request.urlopen(req, timeout=300) as r, open(dest + ".part", "wb") as out:
                    while True:
                        b = r.read(1 << 20)
                        if not b:
                            break
                        out.write(b)
                os.replace(dest + ".part", dest)
                break
            except Exception as ex:
                last = ex
                time.sleep(2 + attempt * 3)
        else:
            print("FAILED", url, last)
            return
        entry = {"assetId": asset_id, "path": relp, "url": url, "bytes": os.path.getsize(dest),
                 "sha256": sha256_of(dest), "fetchedUtc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
        with lock:
            prov = load_prov()
            prov["files"] = [e for e in prov["files"] if e["path"] != relp] + [entry]
            save_prov(prov)
        print("ok", relp, entry["bytes"])

    with ThreadPoolExecutor(max_workers=workers) as ex:
        list(ex.map(one, jobs))


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--list":
        fetch_list(sys.argv[2])
    elif len(sys.argv) >= 3:
        fetch(sys.argv[1], sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else None)
    else:
        raise SystemExit(__doc__)
