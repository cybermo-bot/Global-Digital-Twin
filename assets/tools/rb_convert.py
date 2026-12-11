# Rocketbox (MIT) avatar or animal FBX -> staged GLB with clean PBR materials,
# an LOD1 mesh (about 25 percent triangles) on the same skeleton, and baked
# animation clips retargeted from Rocketbox biped animation FBX files.
#
# Usage (Blender 4.5 LTS):
#   blender -b --factory-startup -P assets/tools/rb_convert.py -- <config.json>
# config.json:
#   {"id": "...", "fbx": "...", "textures": "<dir>", "out": "<stage.glb>",
#    "anims": {"idle": "<anim.fbx>", "walk": "<anim.fbx>"}, "lod1": 0.25,
#    "subdiv": 0, "report": "<report.json>"}
#
# Retargeting: the Rocketbox root "Bip01" is the armature object itself and
# every other bone is a pose bone. Rest poses differ between the avatar file
# (bind pose) and the animation files, so clips are transferred with
# world-space Copy Rotation constraints per bone (same biped bone frames in
# both files), Copy Location/Rotation on the root object, then baked with
# visual keying. The animation rig is scaled by the pelvis-height ratio so
# children and short or tall adults keep their feet on the ground.
import json
import math
import os
import sys

import bpy
import numpy as np

cfg = json.load(open(sys.argv[sys.argv.index("--") + 1], encoding="utf-8"))
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))


def absp(p):
    return p if os.path.isabs(p) else os.path.join(ROOT, p)


for key in ("fbx", "textures", "out", "report"):
    if cfg.get(key):
        cfg[key] = absp(cfg[key])
cfg["anims"] = {k: absp(v) for k, v in cfg.get("anims", {}).items()}
report = {"id": cfg["id"], "clips": {}}


def objs_now():
    return set(bpy.context.scene.objects)


bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
before = objs_now()
bpy.ops.import_scene.fbx(filepath=cfg["fbx"])
new = objs_now() - before
arm = next(o for o in new if o.type == "ARMATURE")
meshes = [o for o in new if o.type == "MESH"]
for o in new:
    if o.type == "EMPTY":
        bpy.data.objects.remove(o, do_unlink=True)
for a in list(bpy.data.actions):
    bpy.data.actions.remove(a)
arm.animation_data_clear()
arm.name = "Bip01"
fps = scene.render.fps
report["fps"] = fps

# ---------------------------------------------------------------- materials
texdir = cfg["textures"]
workdir = os.path.dirname(cfg["out"])
os.makedirs(workdir, exist_ok=True)
files = {f.lower(): os.path.join(texdir, f) for f in os.listdir(texdir)}


def find_tex(stem, kinds):
    for k in kinds:
        for ext in (".tga", ".png", ".jpg"):
            p = files.get((stem + "_" + k + ext).lower())
            if p:
                return p
    return None


def load(path, colorspace):
    img = bpy.data.images.load(path, check_existing=True)
    img.colorspace_settings.name = colorspace
    return img


def roughness_from_specular(spec_path, out_path):
    """Rocketbox ships a grey specular-intensity map. glTF needs roughness in
    G of an ORM texture: r = clamp(0.9 - 1.6*s, 0.2, 0.9) (skin about 0.65,
    lips about 0.45, eyes about 0.2, cloth about 0.85). R (AO) = 1, B (metal) = 0."""
    img = bpy.data.images.load(spec_path)
    img.colorspace_settings.name = "Non-Color"
    w, h = img.size
    px = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    px = px.reshape(-1, 4)
    s = px[:, :3].mean(axis=1)
    r = np.clip(0.9 - 1.6 * s, 0.2, 0.9)
    out = np.stack([np.ones_like(r), r, np.zeros_like(r), np.ones_like(r)], axis=1)
    orm = bpy.data.images.new(os.path.basename(out_path).rsplit(".", 1)[0], w, h, alpha=False, float_buffer=False)
    orm.colorspace_settings.name = "Non-Color"
    orm.pixels.foreach_set(out.ravel())
    orm.filepath_raw = out_path
    orm.file_format = "PNG"
    orm.save()
    bpy.data.images.remove(img)
    return orm


def build_material(mat):
    stem = mat.name.split(".")[0]
    color = find_tex(stem, ["color", "diffuse"])
    normal = find_tex(stem, ["normal", "bump"])
    spec = find_tex(stem, ["specular"])
    if color is None:
        # animals: material "horse_brown" -> textures horse_brown_color
        return False
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    tc = nt.nodes.new("ShaderNodeTexImage")
    tc.image = load(color, "sRGB")
    nt.links.new(tc.outputs["Color"], bsdf.inputs["Base Color"])
    has_alpha = tc.image.channels == 4 and tc.image.depth in (32, 64, 128)
    if has_alpha:
        # alpha-tested cards (hair, lashes, feather edges): Round -> glTF MASK 0.5
        rnd = nt.nodes.new("ShaderNodeMath")
        rnd.operation = "ROUND"
        nt.links.new(tc.outputs["Alpha"], rnd.inputs[0])
        nt.links.new(rnd.outputs[0], bsdf.inputs["Alpha"])
        mat.surface_render_method = "DITHERED"
    if normal:
        tn = nt.nodes.new("ShaderNodeTexImage")
        tn.image = load(normal, "Non-Color")
        nm = nt.nodes.new("ShaderNodeNormalMap")
        nt.links.new(tn.outputs["Color"], nm.inputs["Color"])
        nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])
    if spec:
        orm = roughness_from_specular(spec, os.path.join(workdir, stem + "_orm.png"))
        to = nt.nodes.new("ShaderNodeTexImage")
        to.image = orm
        sep = nt.nodes.new("ShaderNodeSeparateColor")
        nt.links.new(to.outputs["Color"], sep.inputs["Color"])
        nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
        nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])
    else:
        bsdf.inputs["Roughness"].default_value = 0.7
    bsdf.inputs["Metallic"].default_value = 0.0
    report.setdefault("materials", {})[mat.name] = {
        "color": os.path.basename(color), "normal": normal and os.path.basename(normal),
        "specular->roughness": spec and os.path.basename(spec), "alphaMask": has_alpha}
    return True


for m in list(bpy.data.materials):
    if not build_material(m):
        print("WARN no textures for material", m.name)

# ---------------------------------------------------------------- mesh, LOD
base = meshes[0]
for extra in meshes[1:]:
    print("note: extra mesh kept", extra.name)
if cfg.get("subdiv", 0):
    # smooth low-poly silhouettes (animals). Applied before skinning export.
    bpy.context.view_layer.objects.active = base
    mod = base.modifiers.new("subd", "SUBSURF")
    mod.levels = cfg["subdiv"]
    mod.render_levels = cfg["subdiv"]
    mod.uv_smooth = "PRESERVE_BOUNDARIES"
    bpy.ops.object.modifier_move_to_index(modifier="subd", index=0)
    bpy.ops.object.modifier_apply(modifier="subd")
for p in base.data.polygons:
    p.use_smooth = True
base.name = cfg["id"].split(".")[-1] + "_LOD0"
base.data.name = base.name
base.data.calc_loop_triangles()
report["trianglesLOD0"] = len(base.data.loop_triangles)

lod_ratio = cfg.get("lod1", 0.25)
if lod_ratio:
    lod1 = base.copy()
    lod1.data = base.data.copy()
    lod1.name = base.name.replace("LOD0", "LOD1")
    lod1.data.name = lod1.name
    scene.collection.objects.link(lod1)
    bpy.ops.object.select_all(action="DESELECT")
    bpy.context.view_layer.objects.active = lod1
    lod1.select_set(True)
    dec = lod1.modifiers.new("dec", "DECIMATE")
    dec.decimate_type = "COLLAPSE"
    dec.ratio = lod_ratio
    dec.use_collapse_triangulate = True
    bpy.ops.object.modifier_move_to_index(modifier="dec", index=0)
    bpy.ops.object.modifier_apply(modifier="dec")
    lod1.data.calc_loop_triangles()
    report["trianglesLOD1"] = len(lod1.data.loop_triangles)

# ---------------------------------------------------------------- animations
# adults use the "Bip01" prefix, Rocketbox children use "Bip02"
pelvis_name = next((b.name for b in arm.data.bones if b.name.endswith(" Pelvis")), "Bip01 Pelvis")
av_prefix = pelvis_name[: -len(" Pelvis")]
arm_pelvis_z = (arm.matrix_world @ arm.pose.bones[pelvis_name].head).z if pelvis_name in arm.pose.bones else None
report["pelvisHeight"] = arm_pelvis_z

for clip, path in cfg.get("anims", {}).items():
    before = objs_now()
    bpy.ops.import_scene.fbx(filepath=path)
    added = objs_now() - before
    src = next(o for o in added if o.type == "ARMATURE")
    helper = next((o for o in added if o.name.startswith("MotionExtractionHelper")), None)
    act = src.animation_data.action
    f0, f1 = int(act.frame_range[0]), int(act.frame_range[1])
    scene.frame_set(f0)
    # scale the source rig about the origin so its pelvis height matches
    k = 1.0
    src_pelvis = next((b.name for b in src.data.bones if b.name.endswith(" Pelvis")), None)
    src_prefix = src_pelvis[: -len(" Pelvis")] if src_pelvis else av_prefix

    def src_name(n):
        return src_prefix + n[len(av_prefix):] if n.startswith(av_prefix) else n

    if arm_pelvis_z and src_pelvis:
        src_z = (src.matrix_world @ src.pose.bones[src_pelvis].head).z
        k = arm_pelvis_z / src_z
    pivot = bpy.data.objects.new("retarget_pivot", None)
    scene.collection.objects.link(pivot)
    pivot.scale = (k, k, k)
    src.parent = pivot
    # root object constraints
    cl = arm.constraints.new("COPY_LOCATION")
    cl.target = src
    cr = arm.constraints.new("COPY_ROTATION")
    cr.target = src
    mapped = 0
    for pb in arm.pose.bones:
        sn = src_name(pb.name)
        if sn in src.pose.bones:
            mapped += 1
            c = pb.constraints.new("COPY_ROTATION")
            c.target = src
            c.subtarget = sn
            c.owner_space = "WORLD"
            c.target_space = "WORLD"
    bpy.ops.object.select_all(action="DESELECT")
    bpy.context.view_layer.objects.active = arm
    arm.select_set(True)
    bpy.ops.object.mode_set(mode="POSE")
    bpy.ops.pose.select_all(action="SELECT")
    bpy.ops.nla.bake(frame_start=f0, frame_end=f1, only_selected=False, visual_keying=True,
                     clear_constraints=True, clear_parents=False, use_current_action=False,
                     clean_curves=False, bake_types={"POSE", "OBJECT"})
    bpy.ops.object.mode_set(mode="OBJECT")
    baked = arm.animation_data.action
    baked.name = clip
    # walk speed from the extracted root motion (metres per second)
    speed = 0.0
    if helper and helper.animation_data and helper.animation_data.action:
        scene.frame_set(f0)
        p0 = helper.matrix_world.translation.copy()
        scene.frame_set(f1)
        p1 = helper.matrix_world.translation.copy()
        speed = (p1 - p0).length * k / ((f1 - f0) / fps)
    report["clips"][clip] = {"source": os.path.basename(path), "frames": [f0, f1],
                             "seconds": round((f1 - f0) / fps, 3), "rigScale": round(k, 4),
                             "rootSpeedMps": round(speed, 3), "bonesMapped": mapped}
    arm.animation_data.action = None
    track = arm.animation_data.nla_tracks.new()
    track.name = clip
    track.strips.new(clip, f0, baked)
    track.mute = True
    for o in added | {pivot}:
        bpy.data.objects.remove(o, do_unlink=True)
    for a in list(bpy.data.actions):
        if a.users == 0 and a.name != clip:
            bpy.data.actions.remove(a)

# procedural clips authored by a per-creature module (assets/tools/anim_*.py)
# exposing clips(arm, P) -> {name: {"seconds", "fn", "rootSpeedMps"?, "note"?}}
proc_names = set()
if cfg.get("procAnims"):
    import importlib.util
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import proc_anim as P
    spec = importlib.util.spec_from_file_location("anim_mod", absp(cfg["procAnims"]))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    pfps = cfg.get("fps", fps)
    scene.render.fps = pfps
    for name, c in mod.clips(arm, P).items():
        act, n = P.make_clip(arm, name, c["seconds"], pfps, c["fn"])
        proc_names.add(name)
        report["clips"][name] = {"source": "procedural (" + os.path.basename(cfg["procAnims"]) + ")",
                                 "frames": [1, n + 1], "seconds": c["seconds"], "fps": pfps,
                                 "rootSpeedMps": c.get("rootSpeedMps", 0.0), "note": c.get("note", "")}

# rest pose for export; drop every action that is not one of our clips
scene.frame_set(1)
keep = set(cfg.get("anims", {}).keys()) | proc_names
for a in list(bpy.data.actions):
    if a.name not in keep:
        bpy.data.actions.remove(a)
# Rocketbox meshes carry unused vertex colour layers; three.js would multiply
# them into the base colour, so remove them.
for o in scene.objects:
    if o.type == "MESH":
        for ca in list(o.data.color_attributes):
            o.data.color_attributes.remove(ca)

bpy.ops.object.select_all(action="SELECT")
os.makedirs(os.path.dirname(cfg["out"]), exist_ok=True)
bpy.ops.export_scene.gltf(
    filepath=cfg["out"], export_format="GLB", export_yup=True, use_selection=False,
    export_animations=True, export_animation_mode="ACTIONS", export_force_sampling=True,
    export_frame_range=False, export_anim_single_armature=True, export_def_bones=False,
    export_optimize_animation_size=True, export_skins=True, export_all_influences=False,
    export_morph=False, export_image_format="AUTO", export_texcoords=True, export_normals=True,
    export_tangents=False, export_materials="EXPORT", export_extras=False, export_lights=False,
    export_cameras=False)
report["out"] = cfg["out"]
if cfg.get("report"):
    json.dump(report, open(cfg["report"], "w"), indent=1)
print("REPORT", json.dumps(report))
