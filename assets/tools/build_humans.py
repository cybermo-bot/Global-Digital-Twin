"""Build all Rocketbox human avatars: Blender stage (rb_convert.py), web
optimisation (optimise_glb.py) and preview contact sheet (preview_asset.py).
Usage: py -I assets/tools/build_humans.py [assetId ...]
"""
import json
import os
import subprocess
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
HOME = os.path.expanduser("~/.sentinel-tools")
BLENDER = os.path.join(HOME, "blender-4.5.16-windows-x64", "blender.exe")
O = "assets/original"
A = O + "/creature.human.rocketbox_animations"

AVATARS = {  # assetId: (rocketbox folder name, sex for clip set)
    "creature.human.female_adult_06": ("Female_Adult_06", "f"),
    "creature.human.female_adult_14": ("Female_Adult_14", "f"),
    "creature.human.female_teen_02": ("Female_Child_02", "f"),
    "creature.human.male_elder_03": ("Male_Adult_03", "m"),
    "creature.human.male_adult_15": ("Male_Adult_15", "m"),
    "creature.human.male_adult_20": ("Male_Adult_20", "m"),
    "creature.human.male_farmer_01": ("Wood_Male_01", "m"),
    "creature.human.male_child_01": ("Male_Child_01", "m"),
}
RESIZE = [{"pattern": "*_body_*", "size": 1024}, {"pattern": "*_head_normal*", "size": 1024},
          {"pattern": "*_head_orm*", "size": 1024}, {"pattern": "*_opacity_*", "size": 1024}]
VIEWS = {"hide": ["LOD1"], "res": [600, 800], "views": [
    {"name": "front", "az": 20, "el": 5, "clip": "idle", "t": 0.1},
    {"name": "walk", "az": 90, "el": 5, "clip": "walk", "t": 0.25},
    {"name": "face", "az": 15, "el": 3, "focus": [0.86, 1.0], "fov": 25, "clip": "idle", "t": 0.1},
    {"name": "lod1", "az": 20, "el": 5, "hide": ["LOD0"], "clip": "walk_slow", "t": 0.6}]}

ids = sys.argv[1:] or list(AVATARS)
for aid in ids:
    folder, sx = AVATARS[aid]
    work = os.path.join(HOME, "work", aid)
    os.makedirs(work, exist_ok=True)
    cfg = {"id": aid, "fbx": f"{O}/{aid}/Export/{folder}.fbx", "textures": f"{O}/{aid}/Textures",
           "out": os.path.join(work, "stage.glb"), "report": os.path.join(work, "report.json"),
           "anims": {"idle": f"{A}/all_animations_max_motextr_static/{sx}_idle_neutral_01.max.fbx",
                     "walk": f"{A}/all_animations_max_motextr_xy/{sx}_walk_neutral_01.max.fbx",
                     "walk_slow": f"{A}/all_animations_max_motextr_xy/{sx}_walk_slow_01.max.fbx"},
           "lod1": 0.25}
    cpath = os.path.join(work, "cfg.json")
    json.dump(cfg, open(cpath, "w"), indent=1)
    r = subprocess.run([BLENDER, "-b", "--factory-startup", "-P", os.path.join(ROOT, "assets/tools/rb_convert.py"), "--", cpath],
                       cwd=ROOT, capture_output=True, text=True)
    if "Traceback" in r.stdout + r.stderr:
        print(r.stdout[-3000:], r.stderr[-2000:])
        raise SystemExit(aid + " stage failed")
    out = f"assets/optimised/{aid}/{aid}.glb"
    subprocess.run(["py", "-I", "assets/tools/optimise_glb.py", cfg["out"], out, json.dumps({"resize": RESIZE})], cwd=ROOT, check=True)
    subprocess.run(["py", "-I", "assets/tools/preview_asset.py", aid, out, json.dumps(VIEWS)], cwd=ROOT, check=True)
    print("DONE", aid)
