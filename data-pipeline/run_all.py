"""Run every pipeline step in order (make is not installed on this machine).

Usage (from the project root or data-pipeline/):
    data-pipeline/.venv/Scripts/python data-pipeline/run_all.py            all steps
    data-pipeline/.venv/Scripts/python data-pipeline/run_all.py 06 09      only these steps
    data-pipeline/.venv/Scripts/python data-pipeline/run_all.py --from 07  from step 07 on

Every step caches raw downloads under data-pipeline/cache/, so a rerun works
offline once the cache is filled. Steps 90 (grid), 95 (quality report) and 99
(manifest) only read the cache and the bundle.
"""
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
STEPS = ["01_weather", "02_dem", "03_landcover", "04_population", "05_livestock", "06_ndvi", "07_osm",
         "08_village", "09_sentinel2", "10_planet", "11_birds", "12_masks",
         "13_surround", "90_grid", "95_quality", "99_manifest"]


def main(argv):
    sel = STEPS
    if argv and argv[0] == "--from":
        sel = [s for s in STEPS if s[:2] >= argv[1][:2]]
    elif argv:
        sel = [s for s in STEPS if s[:2] in {a[:2] for a in argv}]
    py = sys.executable
    for s in sel:
        t0 = time.time()
        print(f"=== {s}", flush=True)
        r = subprocess.run([py, str(HERE / f"{s}.py")], cwd=str(HERE))
        print(f"=== {s} finished in {time.time() - t0:.0f}s with exit code {r.returncode}", flush=True)
        if r.returncode != 0:
            print(f"step {s} failed; fix it and rerun with: run_all.py --from {s[:2]}", flush=True)
            return r.returncode
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
