# Build the Sentinel anatomy assets from Z-Anatomy (CC BY-SA 4.0) FBX exports.
#
#   blender -b --factory-startup -P assets/tools/build_anatomy.py -- cns  <out.glb> <report.json>
#   blender -b --factory-startup -P assets/tools/build_anatomy.py -- body <out.glb> <report.json>
#
# cns : brain (cortex by lobe and gyrus, white matter, commissures, basal
#       ganglia, thalamus and diencephalon, hippocampus, amygdala, ventricles,
#       cerebellum, brainstem with nuclei), spinal cord (white and grey matter,
#       central canal, cauda equina), meninges (falx, tentorium, spinal dura,
#       choroid plexus, plus derived convexity arachnoid and dura envelopes
#       flagged ILLUSTRATIVE), intracranial arteries (circle of Willis with
#       ICA, vertebral, basilar, ACA, MCA, PCA, cerebellar arteries) and dural
#       venous sinuses.
# body: skin (all skin regions welded into one surface), skull (cranial bones,
#       mandible, hyoid, teeth) and vertebral column.
#
# Every kept structure stays a separate glTF node named with its Terminologia
# Anatomica English name, with extras {structure, group, side, source}.
# Coordinates stay in the Z-Anatomy body frame (metres, feet at y=0 after
# export, body facing +Z) so the cns and body files overlay exactly.
import json
import os
import re
import sys

import bpy
import bmesh
from mathutils import Matrix

argv = sys.argv[sys.argv.index("--") + 1:]
mode, out_glb, report_path = argv[0], argv[1], argv[2]
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
ZA = os.path.join(ROOT, "assets", "original", "anatomy.zanatomy")

SKIP_NAME = re.compile(r"\.(j|t)$|\.(o|e)\d*[lr]?$|\.(o|e)\d+$")


def imp(fname):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.fbx(filepath=os.path.join(ZA, fname))
    return [o for o in bpy.data.objects if o not in before]


def ancestors(o):
    out = []
    p = o.parent
    while p:
        out.append(p.name.split(".0")[0] if re.search(r"\.\d{3}$", p.name) else p.name)
        p = p.parent
    return out


def side_of(name):
    if name.endswith(".l"):
        return "left"
    if name.endswith(".r"):
        return "right"
    return "midline"


MATS = {
    # name: (base colour linear-ish sRGB, roughness, note)
    "cortex": ((0.63, 0.50, 0.47), 0.42),
    "white_matter": ((0.86, 0.81, 0.73), 0.48),
    "deep_grey": ((0.56, 0.42, 0.40), 0.45),
    "hippocampus": ((0.67, 0.46, 0.45), 0.42),
    "cerebellum": ((0.58, 0.45, 0.43), 0.42),
    "brainstem": ((0.78, 0.70, 0.62), 0.45),
    "ventricle": ((0.42, 0.62, 0.82), 0.20),
    "spinal_white": ((0.87, 0.82, 0.74), 0.45),
    "spinal_grey": ((0.60, 0.47, 0.44), 0.45),
    "nerve": ((0.88, 0.85, 0.72), 0.50),
    "dura": ((0.80, 0.77, 0.69), 0.35),
    "arachnoid": ((0.86, 0.86, 0.88), 0.30),
    "choroid_plexus": ((0.62, 0.26, 0.26), 0.35),
    "artery": ((0.56, 0.07, 0.06), 0.33),
    "vein": ((0.20, 0.12, 0.30), 0.33),
    "skin": ((0.73, 0.55, 0.45), 0.55),
    "bone": ((0.86, 0.82, 0.72), 0.60),
    "tooth": ((0.93, 0.91, 0.84), 0.25),
    "cartilage": ((0.75, 0.80, 0.82), 0.35),
}
mat_cache = {}


def mat(name):
    if name in mat_cache:
        return mat_cache[name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    c, r = MATS[name]
    b.inputs["Base Color"].default_value = (*[x ** 2.2 for x in c], 1)
    b.inputs["Roughness"].default_value = r
    m.use_backface_culling = False  # doubleSided: clipping planes show inner faces
    mat_cache[name] = m
    return m


kept = []  # (object, group, materialName, parentGroupName)


def bake_world(o):
    """Bake the world transform into a single-user mesh, fixing mirrored
    (negative-scale) instances, then unparent with identity transform."""
    mw = o.matrix_world.copy()
    me = o.data.copy()
    me.transform(mw)
    if mw.determinant() < 0:
        me.flip_normals()
    o.data = me
    o.parent = None
    o.matrix_world = Matrix.Identity(4)


def classify_cns(o, anc):
    n = o.name
    a = set(anc)
    if "Hippocampus" in n:
        return "hippocampus", "hippocampus", "Cerebrum"
    if n.startswith("Lateral ventricle") or n in ("Third ventricle", "Fourth ventricle", "Aqueduct of midbrain") or n.startswith("Central canal"):
        return "ventricles", "ventricle", "Ventricles"
    if a & {"Frontal lobe.g", "Parietal lobe.g", "Occipital lobe.g", "Temporal lobe.g", "Insula.g", "Limbic lobe.g", "Interlobar sulci.g"}:
        lobe = next(x for x in anc if x.endswith("lobe.g") or x in ("Insula.g", "Interlobar sulci.g"))
        return "cortex:" + lobe[:-2], "cortex", "Cerebral cortex"
    if n.startswith("White matter of telencephalon") or a & {"Commissural fibres of telencephalon.g", "Projection fibres of telencephalon.g"} or n.startswith("Stria terminalis") or n == "Septum pellucidum":
        return "white_matter", "white_matter", "Cerebral white matter"
    if a & {"Corpus striatum.g", "Dorsal striatum.g", "Basal forebrain.g"}:
        return "basal_nuclei", "deep_grey", "Basal nuclei"
    if "Diencephalon.g" in a:
        if n.startswith("Optic"):
            return "diencephalon", "nerve", "Diencephalon"
        if "White matter of diencephalon.g" in a:
            return "diencephalon", "white_matter", "Diencephalon"
        return "diencephalon", "deep_grey", "Diencephalon"
    if "Cerebellum.g" in a:
        return "cerebellum", "cerebellum", "Cerebellum"
    if "Brainstem.g" in a:
        internal = a & {"Grey matter of medulla oblongata.", "Grey matter of pontine tegmentum.g", "Grey matter of tegmentum of midbrain.g", "Oculomotor complex.g"}
        return "brainstem", "deep_grey" if internal else "brainstem", "Brainstem"
    if "Spinal cord.g" in a:
        if n == "White matter of spinal cord":
            return "spinal_cord", "spinal_white", "Spinal cord"
        if "Grey matter of spinal cord.g" in a:
            return "spinal_cord", "spinal_grey", "Spinal cord"
        return None
    if n == "Cauda equina":
        return "spinal_cord", "nerve", "Spinal cord"
    if n.startswith("Optic nerve") or n.startswith("Olfactory bulb") or n.startswith("Olfactory tract"):
        return "cranial_nerves", "nerve", "Cranial nerves"
    if n in ("Falx cerebri", "Spinal dura") or n.startswith("Tentorium cerebelli"):
        return "meninges", "dura", "Meninges"
    if n.startswith("Choroid plexus"):
        return "meninges", "choroid_plexus", "Meninges"
    return None


def classify_vessels(o, anc):
    n = o.name
    a = set(anc) | {n}
    art_roots = {"Cerebral arterial circle.g", "Internal carotid artery.l", "Internal carotid artery.r", "Vertebral artery.l", "Vertebral artery.r"}
    eye = {"Ophthalmic artery.l", "Ophthalmic artery.r"}
    if a & art_roots and "meningeal" not in n and not (a & eye) and "retinal" not in n and "ciliary" not in n:
        return "arteries", "artery", "Arteries"
    vein_roots = {"Dural venous sinuses.g", "Confluence of sinuses.g"}
    if (a & vein_roots or n.startswith("Internal jugular vein")) and "plexus" not in n.lower():
        return "dural_sinuses", "vein", "Dural venous sinuses"
    return None


def classify_body(o, anc):
    n = o.name
    a = set(anc)
    # ".i" meshes are sub-regions duplicating a whole bone; sinus and air-cell
    # volumes would show as solid blobs in a cutaway
    if n.endswith(".i") or n.startswith("Sinus of") or "cells of ethmoid" in n:
        return None
    if "Teeth.g" in a:
        return "teeth", "tooth", "Skull"
    if "Bones of cranium.g" in a or n in ("Mandible", "Hyoid bone"):
        return "skull", "bone", "Skull"
    if "Vertebral column.g" in a:
        return "vertebral_column", "bone", "Vertebral column"
    return None


bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
report = {"mode": mode, "structures": []}

if mode == "cns":
    sources = [("NervousSystem100.fbx", classify_cns), ("CardioVascular41.fbx", classify_vessels)]
else:
    sources = [("SkeletalSystem100.fbx", classify_body), ("Regions of human body100.fbx", None)]

skin_parts = []
for fname, fn in sources:
    objs = imp(fname)
    for o in objs:
        if o.type != "MESH" or SKIP_NAME.search(o.name) or len(o.data.polygons) == 0:
            continue
        anc = ancestors(o)
        if fn is None:  # skin regions
            if "Hairs.g" in anc or "Hair" in o.name:
                continue
            skin_parts.append(o)
            continue
        c = fn(o, anc)
        if c:
            kept.append((o, c[0], c[1], c[2], fname))

# bake transforms, drop everything else
keep_set = {k[0] for k in kept} | set(skin_parts)
for k in kept:
    bake_world(k[0])
for o in skin_parts:
    bake_world(o)
for o in list(bpy.data.objects):
    if o not in keep_set:
        bpy.data.objects.remove(o, do_unlink=True)
for me in list(bpy.data.meshes):
    if me.users == 0:
        bpy.data.meshes.remove(me)

# skin: join every region, weld seams, keep one surface
if skin_parts:
    bpy.ops.object.select_all(action="DESELECT")
    for o in skin_parts:
        o.select_set(True)
    bpy.context.view_layer.objects.active = skin_parts[0]
    bpy.ops.object.join()
    skin = bpy.context.active_object
    skin.name = "Skin"
    skin.data.name = "Skin"
    bm = bmesh.new()
    bm.from_mesh(skin.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0006)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(skin.data)
    bm.free()
    kept.append((skin, "skin", "skin", "Skin", "Regions of human body100.fbx"))


def decimate(o, max_tris):
    o.data.calc_loop_triangles()
    t = len(o.data.loop_triangles)
    if t <= max_tris:
        return t
    bpy.ops.object.select_all(action="DESELECT")
    bpy.context.view_layer.objects.active = o
    o.select_set(True)
    d = o.modifiers.new("dec", "DECIMATE")
    d.ratio = max(0.2, max_tris / t)
    d.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier="dec")
    o.data.calc_loop_triangles()
    return len(o.data.loop_triangles)


BUDGET = {"white_matter": 42000, "spinal_cord": 8000, "meninges": 14000, "skin": 90000, "cortex": 20000,
          "cerebellum": 3600, "brainstem": 6000, "arteries": 5000, "dural_sinuses": 3000, "default": 12000,
          "skull": 14000, "teeth": 1500, "vertebral_column": 3500}

groups = {}
for o, grp, mname, gname, src in kept:
    o.data.materials.clear()
    o.data.materials.append(mat(mname))
    for p in o.data.polygons:
        p.use_smooth = True
    budget = BUDGET.get(grp.split(":")[0], BUDGET["default"])
    tris = decimate(o, budget)
    struct = o.name
    o["structure"] = struct
    o["group"] = grp
    o["side"] = side_of(struct)
    o["source"] = "Z-Anatomy " + src
    if gname not in groups:
        e = bpy.data.objects.new(gname, None)
        scene.collection.objects.link(e)
        groups[gname] = e
    o.parent = groups[gname]
    report["structures"].append({"name": struct, "group": grp, "material": mname, "tris": tris})


def envelope(name, srcs, voxel, offset, max_tris, mname):
    """Smooth closed envelope around the given meshes (sulci bridged),
    pushed outward by `offset` metres. Used for the convexity arachnoid and
    dura, which Z-Anatomy does not model. Tier ILLUSTRATIVE."""
    copies = []
    for s in srcs:
        c = s.copy()
        c.data = s.data.copy()
        c.parent = None
        c.matrix_world = Matrix.Identity(4)
        scene.collection.objects.link(c)
        copies.append(c)
    bpy.ops.object.select_all(action="DESELECT")
    for c in copies:
        c.select_set(True)
    bpy.context.view_layer.objects.active = copies[0]
    bpy.ops.object.join()
    env = bpy.context.active_object
    env.name = name
    env.data.name = name
    for modname, kind, props in (("rm", "REMESH", {"mode": "VOXEL", "voxel_size": voxel}),
                                 ("sm", "SMOOTH", {"factor": 1.0, "iterations": 12}),
                                 ("dp", "DISPLACE", {"strength": offset, "mid_level": 0.0, "direction": "NORMAL"})):
        m = env.modifiers.new(modname, kind)
        for k, v in props.items():
            setattr(m, k, v)
        bpy.ops.object.modifier_apply(modifier=modname)
    env.data.materials.clear()
    env.data.materials.append(mat(mname))
    for p in env.data.polygons:
        p.use_smooth = True
    tris = decimate(env, max_tris)
    env["structure"] = name
    env["group"] = "meninges"
    env["side"] = "midline"
    env["source"] = "derived envelope of Z-Anatomy cortex, cerebellum and brainstem (ILLUSTRATIVE)"
    env.parent = groups["Meninges"]
    report["structures"].append({"name": name, "group": "meninges", "material": mname, "tris": tris, "illustrative": True})
    return env


if mode == "cns":
    brain_surface = [o for o, grp, *_ in kept if grp.startswith("cortex") or grp == "cerebellum" or
                     (grp == "brainstem" and o.data.materials[0].name == "brainstem")]
    envelope("Arachnoid mater (convexity, derived)", brain_surface, 0.005, 0.0025, 24000, "arachnoid")
    envelope("Dura mater (convexity, derived)", brain_surface, 0.006, 0.0045, 24000, "dura")

root = bpy.data.objects.new("CNS" if mode == "cns" else "Body", None)
scene.collection.objects.link(root)
for g in groups.values():
    g.parent = root

total = 0
for o in scene.objects:
    if o.type == "MESH":
        o.data.calc_loop_triangles()
        total += len(o.data.loop_triangles)
report["triangles"] = total
report["count"] = len(report["structures"])

bpy.ops.object.select_all(action="SELECT")
os.makedirs(os.path.dirname(out_glb), exist_ok=True)
bpy.ops.export_scene.gltf(filepath=out_glb, export_format="GLB", export_yup=True, use_selection=False,
                          export_extras=True, export_animations=False, export_materials="EXPORT",
                          export_normals=True, export_texcoords=False, export_tangents=False,
                          export_lights=False, export_cameras=False)
json.dump(report, open(report_path, "w"), indent=1)
print("TOTAL TRIS", total, "STRUCTURES", report["count"])
