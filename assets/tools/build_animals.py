"""Build the Rocketbox animals (horses, sparrow): Blender stage with
procedural clips (rb_convert.py + anim_<kind>.py), web optimisation
(optimise_glb.py) and a preview contact sheet (preview_asset.py).
Usage: py -I assets/tools/build_animals.py [assetId ...]
"""
import json
import os
import subprocess
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
HOME = os.path.expanduser("~/.sentinel-tools")
BLENDER = os.path.join(HOME, "blender-4.5.16-windows-x64", "blender.exe")
O = "assets/original"

ANIMALS = {
    "creature.horse.rocketbox_brown": {
        "fbx": "Horse_Brown_01", "proc": "assets/tools/anim_horse.py", "fps": 30, "subdiv": 1,
        "resize": [{"pattern": "*", "size": 1024}],
        "views": {"hide": ["LOD1"], "res": [900, 640], "floor": True, "views": [
            {"name": "idle", "az": 60, "el": 8, "clip": "idle", "t": 0.3},
            {"name": "graze", "az": 70, "el": 8, "clip": "graze", "t": 0.2},
            {"name": "walk_a", "az": 90, "el": 5, "clip": "walk", "t": 0.0},
            {"name": "walk_b", "az": 90, "el": 5, "clip": "walk", "t": 0.25},
            {"name": "head", "az": 30, "el": 5, "clip": "idle", "t": 0.3, "focusBox": [-0.35, -1.45, 1.2, 0.35, -0.6, 2.1]},
            {"name": "lod1", "az": 60, "el": 8, "hide": ["LOD0"], "clip": "idle", "t": 0.3}]}},
    "creature.horse.rocketbox_lightbrown": {
        "fbx": "Horse_LightBrown_01", "proc": "assets/tools/anim_horse.py", "fps": 30, "subdiv": 1,
        "resize": [{"pattern": "*", "size": 1024}],
        "views": {"hide": ["LOD1"], "res": [900, 640], "floor": True, "views": [
            {"name": "idle", "az": 60, "el": 8, "clip": "idle", "t": 0.3},
            {"name": "graze", "az": 70, "el": 8, "clip": "graze", "t": 0.2},
            {"name": "walk", "az": 90, "el": 5, "clip": "walk", "t": 0.6}]}},
    "creature.bird.rocketbox_sparrow": {
        "fbx": "Bird_Sparrow_01", "proc": "assets/tools/anim_sparrow.py", "fps": 120, "subdiv": 1,
        "resize": [{"pattern": "*", "size": 1024}],
        "views": {"hide": ["LOD1"], "res": [700, 600], "floor": True, "views": [
            {"name": "perch", "az": 35, "el": 8, "clip": "idle", "t": 0.0},
            {"name": "look", "az": -40, "el": 8, "clip": "idle", "t": 0.42},
            {"name": "beak", "az": 60, "el": 5, "clip": "idle", "t": 0.0, "focusBox": [-0.03, -0.11, 0.08, 0.03, -0.04, 0.135]},
            {"name": "hop", "az": 90, "el": 5, "clip": "hop", "t": 0.43},
            {"name": "flap_up", "az": 0, "el": 20, "clip": "flap", "t": 0.0},
            {"name": "flap_down", "az": 0, "el": 20, "clip": "flap", "t": 0.083},
            {"name": "flap_top", "az": 30, "el": 70, "clip": "flap", "t": 0.04},
            {"name": "fly_side", "az": 90, "el": 10, "clip": "flap", "t": 0.04},
            {"name": "bound", "az": 60, "el": 10, "clip": "fly", "t": 0.85}]}},
}

ids = sys.argv[1:] or list(ANIMALS)
for aid in ids:
    a = ANIMALS[aid]
    work = os.path.join(HOME, "work", aid)
    os.makedirs(work, exist_ok=True)
    cfg = {"id": aid, "fbx": f"{O}/{aid}/Export/{a['fbx']}.fbx", "textures": f"{O}/{aid}/Textures",
           "out": os.path.join(work, "stage.glb"), "report": os.path.join(work, "report.json"),
           "anims": {}, "procAnims": a["proc"], "fps": a["fps"], "lod1": 0.25, "subdiv": a["subdiv"]}
    cpath = os.path.join(work, "cfg.json")
    json.dump(cfg, open(cpath, "w"), indent=1)
    r = subprocess.run([BLENDER, "-b", "--factory-startup", "-P", os.path.join(ROOT, "assets/tools/rb_convert.py"), "--", cpath],
                       cwd=ROOT, capture_output=True, text=True)
    if "Traceback" in r.stdout + r.stderr or r.returncode:
        print(r.stdout[-3000:], r.stderr[-2000:])
        raise SystemExit(aid + " stage failed")
    out = f"assets/optimised/{aid}/{aid}.glb"
    subprocess.run(["py", "-I", "assets/tools/optimise_glb.py", cfg["out"], out, json.dumps({"resize": a["resize"]})], cwd=ROOT, check=True)
    subprocess.run(["py", "-I", "assets/tools/preview_asset.py", aid, out, json.dumps(dict(a["views"], tile="3x"))], cwd=ROOT, check=True)
    print("DONE", aid)
