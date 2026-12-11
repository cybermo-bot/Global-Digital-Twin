"""Step 13: the ground around the region for the earth-local view (planet to region handoff).

Crops the planet day texture (public/data/planet/earth_day_16k.jpg, equirectangular) to the box
SURROUND below and writes public/data/region/imagery/surround.jpg with a small meta file. The
local view drapes it on a curved ground plane under the region terrain, so the hand-off from
the globe shows the same ground at the same place. No network.
"""
import json

from PIL import Image

from common import PUBLIC, log

# lon west, lat south, lon east, lat north (degrees). About 2100 x 2000 km around the region.
SURROUND = (-2.0, 28.0, 22.0, 46.0)


def main():
    Image.MAX_IMAGE_PIXELS = None
    src = Image.open(PUBLIC / "planet/earth_day_16k.jpg")
    w, h = src.size
    W, S, E, N = SURROUND
    box = (round((W + 180) / 360 * w), round((90 - N) / 180 * h), round((E + 180) / 360 * w), round((90 - S) / 180 * h))
    crop = src.crop(box)
    out = PUBLIC / "region/imagery/surround.jpg"
    crop.save(out, quality=88, optimize=True, progressive=True)
    meta = {"file": "region/imagery/surround.jpg", "bbox": [W, S, E, N], "width": crop.size[0], "height": crop.size[1],
            "crs": "EPSG:4326", "source": "planet/earth_day_16k.jpg (see SOURCES.md)", "origin": "NW corner, row 0 north"}
    (PUBLIC / "region/imagery/surround.json").write_text(json.dumps(meta, indent=1), encoding="utf-8")
    log(f"surround.jpg {crop.size[0]} x {crop.size[1]} px")


if __name__ == "__main__":
    main()
