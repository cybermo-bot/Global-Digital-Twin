"""Stage 1 of the micro.virion build: molecular surface of the mature West
Nile virus (Kunjin strain) particle from PDB 7KVA.

Run with the tool venv (gemmi, numpy, scipy, scikit-image):
    ~/.sentinel-tools/venv/Scripts/python.exe -I assets/tools/build_virion.py <7KVA.cif> <workdir>

1. Read the asymmetric unit (E chains A, B, C; M chains a, b, c; NAG glycans)
   and expand it with the 60 icosahedral operators of assembly 1 (360-mer).
2. Splat heavy atoms onto a 2 A grid, Gaussian blur (sigma 2.2 A), and
   extract an isosurface with marching cubes (a smooth molecular surface at
   roughly 6 A detail, the look of PDB-101 and EM-map renderings).
3. Write surface.ply (Angstrom) and atoms.npz (coordinates + domain label for
   every atom) for stage 2 (virion_blender.py), plus radial statistics of the
   transmembrane helices to place the illustrative lipid bilayer.

Domain labels (E protein numbering, Kunjin/WNV; Hardy et al. 2021 and
Nybakken et al. 2006): 0 E domain I (1-51, 135-195, 285-302), 1 E domain II
(52-134, 196-284, excluding the fusion loop), 2 E fusion loop (98-110),
3 E domain III (303-400), 4 E stem and transmembrane (401-501), 5 M protein,
6 N-linked glycan (NAG at N154).
"""
import json
import os
import struct
import sys

import gemmi
import numpy as np
from scipy import ndimage
from skimage import measure

cif, work = sys.argv[1], sys.argv[2]
os.makedirs(work, exist_ok=True)
VOX = 2.0
SIGMA = 2.2


def e_domain(n):
    if 98 <= n <= 110:
        return 2
    if n <= 51 or 135 <= n <= 195 or 285 <= n <= 302:
        return 0
    if 52 <= n <= 134 or 196 <= n <= 284:
        return 1
    if 303 <= n <= 400:
        return 3
    return 4


st = gemmi.read_structure(cif)
st.setup_entities()
model = st[0]
xyz, lab = [], []
for ch in model:
    for res in ch:
        if res.name == "HOH":
            continue
        if res.het_flag == "H":
            d = 6 if res.name in ("NAG", "MAN", "BMA", "FUC") else None
            if d is None:
                continue
        elif ch.name in ("A", "B", "C"):
            d = e_domain(res.seqid.num)
        else:
            d = 5
        for at in res:
            if at.element.name == "H":
                continue
            xyz.append((at.pos.x, at.pos.y, at.pos.z))
            lab.append(d)
xyz = np.array(xyz, dtype=np.float64)
lab = np.array(lab, dtype=np.uint8)

ops = []
for gen in st.assemblies[0].generators:
    for op in gen.operators:
        m = np.array(op.transform.mat.tolist())
        v = np.array(op.transform.vec.tolist())
        ops.append((m, v))
allxyz = np.concatenate([xyz @ m.T + v for m, v in ops]).astype(np.float32)
alllab = np.tile(lab, len(ops))
centre = allxyz.mean(axis=0)
allxyz -= centre
r = np.linalg.norm(allxyz, axis=1)
print("atoms", len(allxyz), "operators", len(ops), "max radius A", r.max())

# radial statistics of the transmembrane segments (E 451-501 are in label 4
# with the stem; use the innermost 40 percent of label-4 atoms as TM)
r4 = np.sort(r[alllab == 4])
tm = r4[: int(len(r4) * 0.4)]
rm = r[alllab == 5]
stats = {"outerRadiusA": float(np.percentile(r, 99.9)), "tmRadiusMedianA": float(np.median(tm)),
         "tmRadiusMinA": float(np.percentile(tm, 2)), "mRadiusMinA": float(np.percentile(rm, 2)),
         "ectodomainRadiusMedianA": float(np.median(r[alllab <= 3]))}
print(stats)

# density grid
lo = allxyz.min(axis=0) - 8
hi = allxyz.max(axis=0) + 8
shape = np.ceil((hi - lo) / VOX).astype(int) + 1
idx = np.floor((allxyz - lo) / VOX).astype(np.int64)
flat = np.ravel_multi_index(idx.T, shape)
grid = np.bincount(flat, minlength=int(np.prod(shape))).astype(np.float32).reshape(shape)
grid = ndimage.gaussian_filter(grid, SIGMA / VOX)
inside = grid[idx[:, 0], idx[:, 1], idx[:, 2]]
level = float(np.median(inside) * 0.42)
print("grid", shape, "level", level)
verts, faces, normals, _ = measure.marching_cubes(grid, level=level, spacing=(VOX, VOX, VOX), step_size=1)
verts = verts + lo
# keep the outer shell plus anything connected; drop tiny islands
print("surface verts", len(verts), "faces", len(faces))

with open(os.path.join(work, "surface.ply"), "wb") as f:
    f.write(("ply\nformat binary_little_endian 1.0\nelement vertex %d\nproperty float x\nproperty float y\nproperty float z\n"
             "element face %d\nproperty list uchar int vertex_indices\nend_header\n" % (len(verts), len(faces))).encode())
    f.write(verts.astype("<f4").tobytes())
    rec = np.empty(len(faces), dtype=[("n", "u1"), ("i", "<i4", 3)])
    rec["n"] = 3
    rec["i"] = faces[:, ::-1]  # outward winding
    f.write(rec.tobytes())
np.savez_compressed(os.path.join(work, "atoms.npz"), xyz=allxyz, lab=alllab)
json.dump(dict(stats, atoms=int(len(allxyz)), operators=len(ops), voxelA=VOX, sigmaA=SIGMA, level=level,
               surfaceVerts=int(len(verts)), surfaceFaces=int(len(faces))),
          open(os.path.join(work, "virion_stats.json"), "w"), indent=1)
