# Shared helpers for the Sentinel Blender scripts (Blender 4.5 LTS).
import os
import bpy


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def import_any(path, **kw):
    ext = os.path.splitext(path)[1].lower()
    if ext == ".fbx":
        bpy.ops.import_scene.fbx(filepath=path, **kw)
    elif ext in (".glb", ".gltf"):
        bpy.ops.import_scene.gltf(filepath=path, **kw)
    elif ext == ".obj":
        bpy.ops.wm.obj_import(filepath=path, **kw)
    elif ext == ".stl":
        bpy.ops.wm.stl_import(filepath=path, **kw)
    elif ext == ".ply":
        bpy.ops.wm.ply_import(filepath=path, **kw)
    elif ext == ".blend":
        with bpy.data.libraries.load(path, link=False) as (src, dst):
            dst.objects = list(src.objects)
        for o in dst.objects:
            if o is not None:
                bpy.context.scene.collection.objects.link(o)
    else:
        raise RuntimeError("unsupported " + ext)


def tri_count(objs=None):
    n = 0
    for o in objs or bpy.context.scene.objects:
        if o.type == "MESH":
            o.data.calc_loop_triangles()
            n += len(o.data.loop_triangles)
    return n


def world_bounds(objs=None):
    from mathutils import Vector
    mins = Vector((1e18,) * 3)
    maxs = Vector((-1e18,) * 3)
    for o in objs or bpy.context.scene.objects:
        if o.type != "MESH":
            continue
        for c in o.bound_box:
            w = o.matrix_world @ Vector(c)
            mins = Vector(map(min, mins, w))
            maxs = Vector(map(max, maxs, w))
    return mins, maxs


def export_glb(path, selected_only=False, animations=True, **kw):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    args = dict(
        filepath=path,
        export_format="GLB",
        use_selection=selected_only,
        export_yup=True,
        export_apply=False,
        export_animations=animations,
        export_image_format="AUTO",
        export_texcoords=True,
        export_normals=True,
        export_tangents=False,
        export_materials="EXPORT",
        export_extras=False,
    )
    args.update(kw)
    bpy.ops.export_scene.gltf(**args)
