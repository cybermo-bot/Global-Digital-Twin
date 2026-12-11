"""Decode an optimised GLB and render a contact sheet to assets/previews/<id>.png.

Usage: py -I assets/tools/preview_asset.py <assetId> <optimised.glb> '<render options json>'
Needs Blender 4.5 (BLENDER env or ~/.sentinel-tools/blender-4.5.16-windows-x64),
node, ImageMagick (magick) and the decode_preview.mjs helper.
"""
import json
import os
import subprocess
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
HOME = os.path.expanduser("~/.sentinel-tools")
BLENDER = os.environ.get("BLENDER", os.path.join(HOME, "blender-4.5.16-windows-x64", "blender.exe"))
HDRI = os.environ.get("PREVIEW_HDRI", os.path.join(HOME, "work", "preview", "studio_small_09_1k.hdr"))


def main(asset_id, glb, opts):
    work = os.path.join(HOME, "work", asset_id)
    os.makedirs(work, exist_ok=True)
    dec = os.path.join(work, "decoded.glb")
    subprocess.run(["node", os.path.join(ROOT, "assets", "tools", "decode_preview.mjs"), glb, dec], check=True)
    prefix = os.path.join(work, "prev")
    r = subprocess.run([BLENDER, "-b", "--factory-startup", "-P", os.path.join(ROOT, "assets", "tools", "render_preview.py"),
                        "--", dec, prefix, HDRI, json.dumps(opts)], capture_output=True, text=True)
    if "Traceback" in r.stdout or "Traceback" in r.stderr:
        print(r.stdout[-4000:], r.stderr[-2000:])
        raise SystemExit("render failed")
    views = [v["name"] for v in opts.get("views", [{"name": "front"}])]
    imgs = [f"{prefix}_{v}.png" for v in views]
    os.makedirs(os.path.join(ROOT, "assets", "previews"), exist_ok=True)
    out = os.path.join(ROOT, "assets", "previews", asset_id + ".png")
    tile = opts.get("tile", f"{len(imgs)}x")
    geo = opts.get("geometry", "+2+2")
    subprocess.run(["magick", "montage"] + imgs + ["-tile", tile, "-geometry", geo, "-background", "#202124", out], check=True)
    print("preview", out)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2], json.loads(sys.argv[3]) if len(sys.argv) > 3 else {})
