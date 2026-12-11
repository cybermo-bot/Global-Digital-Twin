# Stage 2 of the micro.virion build (run in Blender):
#   blender -b --factory-startup -P assets/tools/virion_blender.py -- <workdir> <out.glb> [targetFaces]
# Imports surface.ply from build_virion.py, decimates it, labels every face
# by the nearest atom (E domains I, II, III, fusion loop, stem/TM, M,
# glycan) and splits the surface into one node per label, so the app can
# highlight a domain by material. Adds an ILLUSTRATIVE lipid bilayer and
# nucleocapsid core (not resolved in 7KVA). Units: 1 glTF unit = 1 nm.
import json
import math
import os
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Vector, kdtree, noise

argv = sys.argv[sys.argv.index("--") + 1:]
work, out = argv[0], argv[1]
target = int(argv[2]) if len(argv) > 2 else 320000
stats = json.load(open(os.path.join(work, "virion_stats.json")))

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
bpy.ops.wm.ply_import(filepath=os.path.join(work, "surface.ply"))
surf = bpy.context.selected_objects[0]
bpy.context.view_layer.objects.active = surf
nf = len(surf.data.polygons)
d = surf.modifiers.new("dec", "DECIMATE")
d.ratio = min(1.0, target / nf)
d.use_collapse_triangulate = True
bpy.ops.object.modifier_apply(modifier="dec")
print("decimated", nf, "->", len(surf.data.polygons))

atoms = np.load(os.path.join(work, "atoms.npz"))
xyz, lab = atoms["xyz"], atoms["lab"]
kd = kdtree.KDTree(len(xyz))
for i, p in enumerate(xyz):
    kd.insert(p, i)
kd.balance()

NAMES = ["E domain I", "E domain II", "E fusion loop", "E domain III", "E stem and transmembrane", "M protein", "N-linked glycan"]
KEYS = ["e_di", "e_dii", "e_fusion_loop", "e_diii", "e_stem_tm", "m_protein", "glycan"]
COLS = [(0.80, 0.24, 0.20), (0.93, 0.76, 0.26), (0.36, 0.74, 0.34), (0.26, 0.46, 0.86), (0.56, 0.50, 0.66), (0.30, 0.68, 0.70), (0.88, 0.90, 0.78)]


def material(name, col, rough=0.55, sss=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*[c ** 2.2 for c in col], 1)
    b.inputs["Roughness"].default_value = rough
    return m


me = surf.data
# per-vertex domain colour: inverse-distance blend of the 6 nearest atoms
# (soft boundaries, like EM-map segment colouring) and the nearest atom's
# label as the custom attribute _domain (0..6) for runtime highlighting
nv = len(me.vertices)
cols = np.zeros((nv, 4), dtype=np.float32)
dom = np.zeros(nv, dtype=np.float32)
lin = np.array([[c ** 2.2 for c in col] for col in COLS], dtype=np.float32)
for v in me.vertices:
    hits = kd.find_n(v.co, 6)
    w = np.array([1.0 / (h[2] + 0.5) for h in hits], dtype=np.float32)
    ls = np.array([lab[h[1]] for h in hits])
    cols[v.index, :3] = (lin[ls] * w[:, None]).sum(axis=0) / w.sum()
    cols[v.index, 3] = 1.0
    dom[v.index] = lab[hits[0][1]]
ca = me.color_attributes.new("Col", "FLOAT_COLOR", "POINT")
ca.data.foreach_set("color", cols.ravel())
me.color_attributes.active_color = ca
da = me.attributes.new("_domain", "FLOAT", "POINT")
da.data.foreach_set("value", dom)
counts = {KEYS[i]: int((dom == i).sum()) for i in range(len(KEYS))}
print("vertices per label", counts)
prot = bpy.data.materials.new("protein_domains")
prot.use_nodes = True
nt = prot.node_tree
bsdf = nt.nodes["Principled BSDF"]
bsdf.inputs["Roughness"].default_value = 0.55
attr = nt.nodes.new("ShaderNodeVertexColor")
attr.layer_name = "Col"
nt.links.new(attr.outputs["Color"], bsdf.inputs["Base Color"])
me.materials.append(prot)
for p in me.polygons:
    p.use_smooth = True

S = 0.1  # Angstrom -> nm
root = bpy.data.objects.new("WNV virion (PDB 7KVA)", None)
scene.collection.objects.link(root)
surf.name = "Envelope protein shell (180 E + 180 M, PDB 7KVA)"
me.name = surf.name
surf["structure"] = surf.name
surf["group"] = "protein_shell"
surf["tier"] = "REALISTIC"
surf["source"] = "PDB 7KVA assembly 1, Gaussian molecular surface (2 A grid, sigma 2.2 A)"
surf["domainIds"] = {str(i): NAMES[i] for i in range(len(NAMES))}
surf.parent = root
me.transform(__import__("mathutils").Matrix.Scale(S, 4))
report = {"parts": [{"name": surf.name, "faces": len(me.polygons), "verticesPerDomain": counts}]}

# illustrative interior: lipid bilayer (two leaflet surfaces) and nucleocapsid
interior = bpy.data.objects.new("Interior (ILLUSTRATIVE)", None)
scene.collection.objects.link(interior)
interior.parent = root


def ico(name, radius_a, subdiv, mat, bump=0.0, bump_scale=1.0):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=subdiv, radius=radius_a * S)
    if bump:
        for v in bm.verts:
            n = v.co.normalized()
            v.co = n * (radius_a * S + bump * S * noise.noise(n * bump_scale))
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for p in me.polygons:
        p.use_smooth = True
    o = bpy.data.objects.new(name, me)
    scene.collection.objects.link(o)
    me.materials.append(mat)
    o.parent = interior
    o["structure"] = name
    o["group"] = "interior"
    o["tier"] = "ILLUSTRATIVE"
    report["parts"].append({"name": name, "faces": len(me.polygons), "radiusNm": round(radius_a * S, 2)})
    return o


lip = material("lipid_headgroups", (0.86, 0.78, 0.62), 0.45)
core = material("nucleocapsid", (0.55, 0.42, 0.52), 0.6)
r_out = stats["tmRadiusMedianA"] + 10.0
r_in = r_out - 40.0
ico("Viral membrane, outer leaflet (ILLUSTRATIVE)", r_out, 5, lip)
ico("Viral membrane, inner leaflet (ILLUSTRATIVE)", r_in, 5, lip)
ico("Nucleocapsid: capsid protein C and RNA genome (ILLUSTRATIVE)", r_in - 18.0, 5, core, bump=6.0, bump_scale=6.0)
report["membrane"] = {"outerLeafletA": r_out, "innerLeafletA": r_in, "nucleocapsidA": r_in - 18.0}

total = 0
for o in scene.objects:
    if o.type == "MESH":
        o.data.calc_loop_triangles()
        total += len(o.data.loop_triangles)
report["triangles"] = total
bpy.ops.object.select_all(action="SELECT")
bpy.ops.export_scene.gltf(filepath=out, export_format="GLB", export_yup=True, export_extras=True,
                          export_vertex_color="ACTIVE", export_attributes=True,
                          export_animations=False, export_texcoords=False, export_normals=True,
                          export_tangents=False, export_lights=False, export_cameras=False)
json.dump(report, open(os.path.join(work, "report.json"), "w"), indent=1)
print("TOTAL TRIS", total)
