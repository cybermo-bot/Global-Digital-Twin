# Keyframe helpers for authoring animal clips procedurally in Blender.
#
# Rotations are given as (axis, degrees) about the BODY axes of the rest pose
# in Blender world space (Rocketbox animals face -Y, Z up):
#   "x": +x pitches a forward-pointing bone DOWN (nose down) and lifts a
#        backward-pointing bone (tail up)
#   "y": roll about the forward axis; +y lowers the animal's left side (+X)
#   "z": yaw; +z turns a forward-pointing bone to the animal's LEFT (+X)
# Each bone's rotation is expressed as if its parent were at rest, and parent
# rotations then carry the child (forward kinematics), so a chain of small
# rotations along a tail or neck accumulates naturally.
# Offsets ("loc") are world-space metres applied to a bone's rest position.
import math

import bpy
from mathutils import Quaternion, Vector

AX = {"x": Vector((1, 0, 0)), "y": Vector((0, 1, 0)), "z": Vector((0, 0, 1))}


def world_quat(spec):
    q = Quaternion()
    for axis, deg in spec:
        q = Quaternion(AX[axis], math.radians(deg)) @ q
    return q


def to_local(arm, pb, qw):
    c = (arm.matrix_world.to_quaternion() @ pb.bone.matrix_local.to_quaternion()).normalized()
    return (c.inverted() @ qw @ c).normalized()


def loc_local(arm, pb, v):
    m = (arm.matrix_world @ pb.bone.matrix_local).to_3x3()
    return m.inverted() @ Vector(v)


def smooth(e0, e1, x):
    """Smoothstep from e0 to e1."""
    if e1 == e0:
        return 1.0 if x >= e1 else 0.0
    t = min(1.0, max(0.0, (x - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)


def keys(seq, t, period=None):
    """Piecewise smooth interpolation through [(time, value), ...]; with a
    period the sequence wraps so the clip loops seamlessly."""
    if period:
        t = t % period
    if t <= seq[0][0]:
        return seq[0][1]
    for (t0, v0), (t1, v1) in zip(seq, seq[1:]):
        if t <= t1:
            return v0 + (v1 - v0) * smooth(t0, t1, t)
    return seq[-1][1]


def wave(t, period, phase=0.0):
    return math.sin(2 * math.pi * (t / period + phase))


def make_clip(arm, name, seconds, fps, pose_fn, bones_extra=()):
    """pose_fn(t) -> {bone: {"rot": [(axis, deg), ...], "q": Quaternion, "loc": (x, y, z)}}.
    Keys every frame (frames 0..N, N = seconds * fps, last == first for
    loops) and returns the action, which is pushed to a muted NLA track."""
    n = int(round(seconds * fps))
    names = set(bones_extra)
    for f in range(n + 1):
        names |= set(pose_fn(f / fps).keys())
    act = bpy.data.actions.new(name)
    arm.animation_data_create()
    arm.animation_data.action = act
    pbs = [arm.pose.bones[b] for b in sorted(names)]
    for pb in pbs:
        pb.rotation_mode = "QUATERNION"
    for f in range(n + 1):
        pose = pose_fn(f / fps)
        for pb in pbs:
            spec = pose.get(pb.name, {})
            qw = world_quat(spec.get("rot", []))
            if "q" in spec:  # a ready-made body-frame quaternion (solved poses)
                qw = qw @ spec["q"]
            pb.rotation_quaternion = to_local(arm, pb, qw)
            pb.location = loc_local(arm, pb, spec.get("loc", (0, 0, 0)))
            pb.keyframe_insert("rotation_quaternion", frame=f + 1)
            pb.keyframe_insert("location", frame=f + 1)
    arm.animation_data.action = None
    for pb in pbs:
        pb.rotation_quaternion = Quaternion()
        pb.location = Vector()
    track = arm.animation_data.nla_tracks.new()
    track.name = name
    track.strips.new(name, 1, act)
    track.mute = True
    return act, n
