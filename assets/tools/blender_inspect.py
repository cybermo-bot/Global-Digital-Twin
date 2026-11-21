# Blender headless inspector: prints objects, meshes, triangles, materials,
# armatures, actions and bounds of an imported file.
# Usage: blender -b --factory-startup -P assets/tools/blender_inspect.py -- <file> [<file> ...]
import sys
import bpy
from mathutils import Vector

sys.path.insert(0, __file__.rsplit("\\", 1)[0].rsplit("/", 1)[0])
from blender_common import import_any, reset_scene  # noqa: E402

files = sys.argv[sys.argv.index("--") + 1:]
for f in files:
    reset_scene()
    import_any(f)
    print("=" * 70)
    print("FILE", f)
    mins = Vector((1e9, 1e9, 1e9))
    maxs = Vector((-1e9, -1e9, -1e9))
    for o in bpy.context.scene.objects:
        line = f"  {o.type:9s} {o.name:40s} parent={o.parent.name if o.parent else '-'}"
        if o.type == "MESH":
            me = o.data
            me.calc_loop_triangles()
            mats = [m.name if m else None for m in me.materials]
            line += f" tris={len(me.loop_triangles)} verts={len(me.vertices)} mats={mats} uv={len(me.uv_layers)} vcol={len(me.color_attributes)} shapekeys={len(me.shape_keys.key_blocks) if me.shape_keys else 0}"
            line += f" mods={[m.type for m in o.modifiers]}"
            for c in o.bound_box:
                w = o.matrix_world @ Vector(c)
                mins = Vector(map(min, mins, w))
                maxs = Vector(map(max, maxs, w))
        if o.type == "ARMATURE":
            line += f" bones={len(o.data.bones)} root={[b.name for b in o.data.bones if not b.parent]}"
            if o.animation_data and o.animation_data.action:
                line += f" action={o.animation_data.action.name}"
        line += f" scale={tuple(round(s, 4) for s in o.scale)} rot={tuple(round(r, 3) for r in o.rotation_euler)}"
        print(line)
    print("  bounds min", tuple(round(v, 3) for v in mins), "max", tuple(round(v, 3) for v in maxs))
    for a in bpy.data.actions:
        print("  ACTION", a.name, "frames", tuple(a.frame_range), "fcurves", len(a.fcurves))
    for m in bpy.data.materials:
        texs = []
        if m.use_nodes:
            for n in m.node_tree.nodes:
                if n.type == "TEX_IMAGE" and n.image:
                    texs.append((n.image.name, tuple(n.image.size)))
        print("  MAT", m.name, texs)
