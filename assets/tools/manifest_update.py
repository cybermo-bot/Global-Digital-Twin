"""Merge entries into assets/manifest.json (idempotent, keyed by id / url).

Usage:
    py -I assets/tools/manifest_update.py entries.json

entries.json holds {"assets": [...], "rejected": [...], "humanTodo": [...]}
(any subset). Assets are merged by "id", rejected by "url", humanTodo by
"url". For each asset, sha256Original is filled from provenance.json when
"originalPath" names a single downloaded file and the field is empty, and
bytesOptimised is recomputed from disk when "optimisedPath" exists (for a
folder or a list of files the sizes are summed).
"""
import datetime
import json
import os
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
MAN = os.path.join(ROOT, "assets", "manifest.json")
PROV = os.path.join(ROOT, "assets", "tools", "provenance.json")


def size_of(rel):
    paths = rel if isinstance(rel, list) else [rel]
    total = 0
    for r in paths:
        p = os.path.join(ROOT, r)
        if os.path.isdir(p):
            for dp, _, fs in os.walk(p):
                total += sum(os.path.getsize(os.path.join(dp, f)) for f in fs)
        elif os.path.exists(p):
            total += os.path.getsize(p)
    return total


def main(path):
    man = {"generated": "", "assets": [], "rejected": [], "humanTodo": []}
    if os.path.exists(MAN):
        with open(MAN, encoding="utf-8") as f:
            man = json.load(f)
    with open(path, encoding="utf-8") as f:
        new = json.load(f)
    prov = {}
    if os.path.exists(PROV):
        with open(PROV, encoding="utf-8") as f:
            prov = {e["path"]: e for e in json.load(f)["files"]}

    idx = {a["id"]: i for i, a in enumerate(man["assets"])}
    for a in new.get("assets", []):
        op = a.get("originalPath")
        if isinstance(op, str) and not a.get("sha256Original") and op in prov:
            a["sha256Original"] = prov[op]["sha256"]
        elif isinstance(op, list):
            # several source files: map file name -> sha256
            have = a.get("sha256Original") if isinstance(a.get("sha256Original"), dict) else {}
            a["sha256Original"] = {os.path.basename(x): (have.get(os.path.basename(x)) or prov.get(x, {}).get("sha256"))
                                   for x in op}
        if a.get("optimisedPath"):
            a["bytesOptimised"] = size_of(a["optimisedPath"])
        if a["id"] in idx:
            man["assets"][idx[a["id"]]] = a
        else:
            idx[a["id"]] = len(man["assets"])
            man["assets"].append(a)
    for key in ("rejected", "humanTodo"):
        have = {e["url"]: i for i, e in enumerate(man.get(key, []))}
        for e in new.get(key, []):
            if e["url"] in have:
                man[key][have[e["url"]]] = e
            else:
                have[e["url"]] = len(man[key])
                man.setdefault(key, []).append(e)
    # refresh sizes of every asset so the totals never go stale
    for a in man["assets"]:
        if a.get("optimisedPath"):
            a["bytesOptimised"] = size_of(a["optimisedPath"])
    man["generated"] = datetime.date.today().isoformat()
    man["assets"].sort(key=lambda a: (a["slot"], a["id"]))
    with open(MAN + ".tmp", "w", encoding="utf-8") as f:
        json.dump(man, f, indent=2, ensure_ascii=False)
        f.write("\n")
    os.replace(MAN + ".tmp", MAN)
    print("manifest:", len(man["assets"]), "assets,", len(man["rejected"]), "rejected,", len(man["humanTodo"]), "humanTodo")


if __name__ == "__main__":
    main(sys.argv[1])
