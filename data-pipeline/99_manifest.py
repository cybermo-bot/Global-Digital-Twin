"""Step 99: public/data/bundle.json, the integrity manifest of the data bundle.

Lists every file under public/data (except bundle.json itself) with its size
in bytes and SHA-256, so the app's health check can verify the bundle offline.
Run last.
"""
import datetime as dt

from common import PUBLIC, RETRIEVED, log, sha256_file, write_json


def main():
    files = []
    total = 0
    for p in sorted(PUBLIC.rglob("*")):
        if not p.is_file() or p.name == "bundle.json":
            continue
        rel = p.relative_to(PUBLIC).as_posix()
        size = p.stat().st_size
        total += size
        files.append({"path": rel, "bytes": size, "sha256": sha256_file(p)})
    manifest = {"name": "sentinel-data-bundle", "version": RETRIEVED, "generated": dt.datetime.now().isoformat(timespec="seconds"),
                "root": "public/data", "pathsRelativeTo": "public/data", "hash": "sha256",
                "fileCount": len(files), "totalBytes": total, "datasets": "data/sources/datasets.json",
                "files": files}
    write_json(PUBLIC / "bundle.json", manifest, indent=1)
    log(f"bundle.json: {len(files)} files, {total / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
