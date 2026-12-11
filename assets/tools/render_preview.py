# Render quick preview images of a (decoded) GLB under a neutral studio HDRI.
#
# Usage (Blender 4.5 LTS):
#   blender -b --factory-startup -P assets/tools/render_preview.py -- <in.glb> <out_prefix> <hdri> [options json]
# options: {"views": [{"name": "front", "az": 25, "el": 8, "clip": "walk", "t": 0.3,
#                      "focus": [0.0, 1.0], "fov": 30, "hide": ["LOD1"]}], "res": [900, 900],
#           "engine": "EEVEE" | "CYCLES", "samples": 64, "bg": [0.18, 0.18, 0.19]}
# "focus" is a [min, max] fraction of the bounding-box height to frame (for
# close-ups); "az" is degrees around +Z where 0 means looking at the model's
# front (glTF +Z, Blender -Y). Each view is written to <out_prefix>_<name>.png.
import json
import math
import os
import sys

import bpy
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:]
glb, prefix, hdri = argv[0], argv[1], argv[2]
opt = json.loads(argv[3]) if len(argv) > 3 else {}

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
bpy.ops.import_scene.gltf(filepath=glb)

# hide named objects (for example LOD1 meshes) in every view
def set_hidden(patterns, groups=()):
    """Hide objects whose name contains a pattern, or whose glTF extras
    "group" (imported as a custom property) starts with one of `groups`."""
    for o in scene.objects:
        g = str(o.get("group", ""))
        hid = any(p in o.name for p in patterns) or o in shapes or any(g.startswith(x) for x in groups)
        o.hide_render = hid
        o.hide_viewport = hid


# world
world = bpy.data.worlds.new("preview")
scene.world = world
world.use_nodes = True
nt = world.node_tree
nt.nodes.clear()
env = nt.nodes.new("ShaderNodeTexEnvironment")
env.image = bpy.data.images.load(hdri)
bg = nt.nodes.new("ShaderNodeBackground")
bg.inputs["Strength"].default_value = opt.get("hdriStrength", 1.0)
# camera rays see a flat grey; lighting comes from the HDRI
lp = nt.nodes.new("ShaderNodeLightPath")
flat = nt.nodes.new("ShaderNodeBackground")
flat.inputs["Color"].default_value = (*opt.get("bg", [0.16, 0.165, 0.17]), 1)
mix = nt.nodes.new("ShaderNodeMixShader")
out = nt.nodes.new("ShaderNodeOutputWorld")
nt.links.new(env.outputs["Color"], bg.inputs["Color"])
nt.links.new(lp.outputs["Is Camera Ray"], mix.inputs[0])
nt.links.new(bg.outputs[0], mix.inputs[1])
nt.links.new(flat.outputs[0], mix.inputs[2])
nt.links.new(mix.outputs[0], out.inputs["Surface"])

# key light for crisp shading
sun = bpy.data.lights.new("key", "SUN")
sun.energy = opt.get("sun", 2.5)
sun.angle = math.radians(3)
sun_o = bpy.data.objects.new("key", sun)
scene.collection.objects.link(sun_o)
sun_o.rotation_euler = (math.radians(50), 0, math.radians(-35))

# the glTF importer adds an "Icosphere" used as custom bone shape: ignore it
shapes = {pb.custom_shape for o in scene.objects if o.type == "ARMATURE" for pb in o.pose.bones if pb.custom_shape}
for s in shapes:
    s.hide_render = True
meshes = [o for o in scene.objects if o.type == "MESH" and o not in shapes]


def bounds(objs):
    bpy.context.view_layer.update()
    lo = Vector((1e18,) * 3)
    hi = Vector((-1e18,) * 3)
    deps = bpy.context.evaluated_depsgraph_get()
    for o in objs:
        if o.hide_render:
            continue
        oe = o.evaluated_get(deps)
        me = oe.to_mesh()
        mw = oe.matrix_world
        for v in me.vertices:
            w = mw @ v.co
            lo = Vector(map(min, lo, w))
            hi = Vector(map(max, hi, w))
        oe.to_mesh_clear()
    return lo, hi


# ground plane (shadow receiver) under the model
floor = None
if opt.get("floor", True):
    bpy.ops.mesh.primitive_plane_add(size=1)
    floor = bpy.context.active_object
    fm = bpy.data.materials.new("floor")
    fm.use_nodes = True
    fm.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.2, 0.2, 0.21, 1)
    fm.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.8
    floor.data.materials.append(fm)

eng = opt.get("engine", "EEVEE")
if eng == "CYCLES":
    scene.render.engine = "CYCLES"
    scene.cycles.samples = opt.get("samples", 64)
    scene.cycles.use_denoising = True
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        prefs.compute_device_type = "CUDA"
        prefs.get_devices()
        for d in prefs.devices:
            d.use = True
        scene.cycles.device = "GPU"
    except Exception as e:  # CPU fallback
        print("cycles gpu unavailable", e)
else:
    for ident in ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE"):
        try:
            scene.render.engine = ident
            break
        except TypeError:
            continue
    try:
        scene.eevee.taa_render_samples = opt.get("samples", 64)
        scene.eevee.use_shadows = True
    except Exception:
        pass
scene.render.resolution_x, scene.render.resolution_y = opt.get("res", [900, 900])
scene.render.film_transparent = False
scene.view_settings.view_transform = "AgX"
scene.view_settings.look = "AgX - Medium High Contrast"

cam_d = bpy.data.cameras.new("cam")
cam = bpy.data.objects.new("cam", cam_d)
scene.collection.objects.link(cam)
scene.camera = cam

arms = [o for o in scene.objects if o.type == "ARMATURE"]


def set_clip(name, t):
    for a in arms:
        if a.animation_data is None:
            a.animation_data_create()
        if not name:
            a.animation_data.action = None
            for tr in a.animation_data.nla_tracks:
                tr.mute = True
            continue
        act = next((x for x in bpy.data.actions if x.name == name or x.name.startswith(name + "_") or x.name.startswith(name)), None)
        if act is None:
            print("no clip", name, [x.name for x in bpy.data.actions])
            continue
        for tr in a.animation_data.nla_tracks:
            tr.mute = True
        a.animation_data.action = act
        f0, f1 = act.frame_range
        scene.frame_set(int(round(f0 + (f1 - f0) * t)))


for v in opt.get("views", [{"name": "front", "az": 25, "el": 10}]):
    set_hidden(v.get("hide", opt.get("hide", [])), v.get("hideGroups", opt.get("hideGroups", [])))
    set_clip(v.get("clip"), v.get("t", 0.0))
    if floor:
        floor.hide_render = True
    lo, hi = bounds(meshes)
    size = hi - lo
    if floor:
        floor.hide_render = not opt.get("floor", True)
        floor.location = ((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z)
        floor.scale = (max(size.x, size.y, size.z) * 60,) * 3
    fz = v.get("focus", [0.0, 1.0])
    flo = Vector((lo.x, lo.y, lo.z + size.z * fz[0]))
    fhi = Vector((hi.x, hi.y, lo.z + size.z * fz[1]))
    if "focusBox" in v:  # explicit [x0,y0,z0,x1,y1,z1]
        b = v["focusBox"]
        flo, fhi = Vector(b[:3]), Vector(b[3:])
    center = (flo + fhi) / 2
    radius = (fhi - flo).length / 2
    fov = math.radians(v.get("fov", 30))
    cam_d.angle = fov
    cam_d.clip_start = max(radius / 1000, 1e-5)
    cam_d.clip_end = radius * 100
    dist = radius / math.sin(fov / 2) * v.get("zoom", 1.0)
    az = math.radians(v.get("az", 25))
    el = math.radians(v.get("el", 10))
    # az=0: camera on -Y looking +Y (sees the glTF +Z front)
    d = Vector((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el)))
    cam.location = center + d * dist
    cam.rotation_euler = (center - cam.location).to_track_quat("-Z", "Y").to_euler()
    scene.render.filepath = f"{prefix}_{v['name']}.png"
    bpy.ops.render.render(write_still=True)
    print("WROTE", scene.render.filepath)
