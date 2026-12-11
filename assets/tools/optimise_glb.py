"""Optimise a staged GLB for the web with the pinned glTF Transform CLI
(tools/gltf-transform, v4.5.1) and KTX-Software 4.4.2 (ktx/toktx on PATH).

Usage:
    py -I assets/tools/optimise_glb.py <in.glb> <out.glb> '<json spec>'

spec keys (all optional):
  resample: true          resample/clean animation keyframes
  resize: [{"pattern": "*_head_color*", "size": 2048}, {"pattern": "*", "size": 1024}]
            first matching rule wins per texture (applied in order, so put
            specific patterns first; "*" is the default)
  normals: "uastc"        codec for normal maps (uastc | etc1s | webp | keep)
  colour:  "etc1s"        codec for every other texture
  etc1sQuality: 255
  meshopt: "medium"       meshopt level (medium | high) or "none"
  draco: false            use Draco instead of meshopt (static meshes only)
  simplify: 0             optional extra simplify ratio (0 = off)
Environment: KTX_BIN (folder with ktx.exe), defaults to the user tool dir.
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
GT = os.path.join(ROOT, "tools", "gltf-transform")
KTX_BIN = os.environ.get("KTX_BIN", os.path.expanduser("~/.sentinel-tools/ktx-4.4.2/bin"))
CLI = os.path.join(GT, "node_modules", "@gltf-transform", "cli", "bin", "cli.js")


def run(args):
    env = dict(os.environ)
    env["PATH"] = KTX_BIN + os.pathsep + env.get("PATH", "")
    cmd = ["node", CLI] + args
    r = subprocess.run(cmd, cwd=GT, env=env, capture_output=True, text=True)
    if r.returncode != 0:
        print(r.stdout[-3000:], r.stderr[-3000:])
        raise SystemExit("failed: " + " ".join(args[:1]))


def main(src, dst, spec):
    tmp = tempfile.mkdtemp(prefix="gt_")
    cur = os.path.join(tmp, "a.glb")
    shutil.copy(src, cur)
    n = [0]

    def step(*args):
        n[0] += 1
        nxt = os.path.join(tmp, f"s{n[0]}.glb")
        run([args[0], cur, nxt] + list(args[1:]))
        return nxt

    if spec.get("resample", True):
        cur = step("resample")
    cur = step("prune")
    cur = step("dedup")
    if spec.get("weld", False):
        cur = step("weld")
    if spec.get("simplify"):
        cur = step("simplify", "--ratio", str(spec["simplify"]), "--error", "0.001")
    done = []
    for rule in spec.get("resize", [{"pattern": "*", "size": 1024}]):
        pat = rule["pattern"]
        # glob patterns cannot exclude earlier matches, so resize the
        # specific patterns first and never upscale (resize never enlarges)
        cur = step("resize", "--pattern", pat, "--width", str(rule["size"]), "--height", str(rule["size"]))
        done.append(pat)
    normals = spec.get("normals", "uastc")
    colour = spec.get("colour", "etc1s")
    if normals == "uastc":
        cur = step("uastc", "--slots", "normalTexture", "--level", "2", "--rdo", "--rdo-lambda", "0.5", "--zstd", "18")
    elif normals == "webp":
        cur = step("webp", "--slots", "normalTexture", "--quality", "95")
    if colour == "etc1s":
        cur = step("etc1s", "--slots", "!normalTexture", "--quality", str(spec.get("etc1sQuality", 255)))
    elif colour == "uastc":
        cur = step("uastc", "--slots", "!normalTexture", "--level", "2", "--rdo", "--rdo-lambda", "1", "--zstd", "18")
    elif colour == "webp":
        cur = step("webp", "--slots", "!normalTexture", "--quality", "90")
    if spec.get("draco"):
        cur = step("draco", "--method", "edgebreaker")
    elif spec.get("meshopt", "medium") != "none":
        cur = step("meshopt", "--level", spec.get("meshopt", "medium"))
    os.makedirs(os.path.dirname(os.path.abspath(dst)), exist_ok=True)
    shutil.copy(cur, dst)
    shutil.rmtree(tmp, ignore_errors=True)
    print("optimised", dst, os.path.getsize(dst))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2], json.loads(sys.argv[3]) if len(sys.argv) > 3 else {})
