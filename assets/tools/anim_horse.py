# Procedural clips for the Rocketbox horse rig (horse Pelvis ... Tail3).
# Loaded by rb_convert.py through cfg["procAnims"]; see proc_anim.py for the
# axis conventions (+x on a downward limb swings the hoof backward, +x on the
# neck or head lowers the nose, -x on the tail lowers it).
import math

PFX = "horse "
WALK_T = 1.1          # seconds per stride (4-beat walk)
WALK_SPEED = 1.5      # m/s, typical horse walk (1.4 to 1.8 m/s)


def b(n):
    return PFX + n


def tail(t, swish=1.0, period=3.7):
    """Tail hangs from the dock (the rest pose holds it out horizontally)."""
    s = swish * (6 * math.sin(2 * math.pi * t / period) + 3 * math.sin(2 * math.pi * t / (period * 0.37)))
    return {
        b("Tail"): {"rot": [("x", -62), ("z", s * 0.5)]},
        b("Tail1"): {"rot": [("x", -18), ("z", s)]},
        b("Tail2"): {"rot": [("x", -8), ("z", s * 1.2)]},
        b("Tail3"): {"rot": [("x", -4), ("z", s * 1.4)]},
    }


def merge(*ds):
    out = {}
    for d in ds:
        for k, v in d.items():
            if k in out:
                out[k] = {"rot": out[k].get("rot", []) + v.get("rot", []),
                          "loc": v.get("loc", out[k].get("loc", (0, 0, 0)))}
            else:
                out[k] = dict(v)
    return out


def clips(arm, P):
    def idle(t):
        T = 8.0
        breath = P.wave(t, 4.0)
        ear_l = P.keys([(0, 0), (1.2, 0), (1.5, 25), (3.0, 25), (3.3, 0), (8, 0)], t, T)
        ear_r = P.keys([(0, 0), (4.6, 0), (4.9, -20), (6.2, -20), (6.5, 0), (8, 0)], t, T)
        head_yaw = P.keys([(0, 0), (2.0, 0), (2.8, 8), (5.0, 8), (5.8, 0), (8, 0)], t, T)
        head_dip = P.keys([(0, 0), (5.5, 0), (6.0, 6), (6.6, 6), (7.2, 0), (8, 0)], t, T)
        return merge(tail(t, 1.0, T / 2), {
            b("Spine1"): {"rot": [("x", 0.6 * breath)]},
            b("Neck1"): {"rot": [("x", 4 + head_dip * 0.5), ("z", head_yaw * 0.5)]},
            b("Neck2"): {"rot": [("z", head_yaw * 0.5)]},
            b("Head"): {"rot": [("x", 3 + head_dip * 0.5 + 0.8 * P.wave(t, 4.0, 0.3))]},
            b("Ear L"): {"rot": [("z", -ear_l)]},
            b("Ear R"): {"rot": [("z", -ear_r)]},
        })

    # Lowering the neck base ("horse Neck") would drag the front legs, because
    # the biped rig parents the clavicles to it; counter-rotate and re-place
    # the clavicles so the shoulders stay put.
    mw = arm.matrix_world
    neck_p = mw @ arm.data.bones[b("Neck")].head_local

    def keep_shoulders(deg):
        from mathutils import Quaternion, Vector
        q = Quaternion(Vector((1, 0, 0)), math.radians(deg))
        out = {}
        for side in ("L", "R"):
            c = mw @ arm.data.bones[b(side + " Clavicle")].head_local
            d = c - neck_p
            o = q.inverted() @ d - d
            out[b(side + " Clavicle")] = {"rot": [("x", -deg)], "loc": tuple(o)}
        return out

    def graze(t):
        T = 6.0
        chew = 4 * max(0.0, P.wave(t, 0.55))
        sweep = 5 * P.wave(t, T)
        tear = P.keys([(0, 0), (2.6, 0), (2.8, -4), (3.1, 0), (6, 0)], t, T)
        base = 25
        return merge(tail(t, 1.3, T / 2), keep_shoulders(base), {
            b("Neck"): {"rot": [("x", base)]},
            b("Neck1"): {"rot": [("x", 62), ("z", sweep * 0.5)]},
            b("Neck2"): {"rot": [("x", 12), ("z", sweep * 0.5)]},
            b("Head"): {"rot": [("x", -64 + tear)]},
            b("Xtra Mouth"): {"rot": [("x", -chew)]},
            b("L UpperArm"): {"rot": [("x", -9)]},
            b("L Forearm"): {"rot": [("x", 2)]},
            b("R UpperArm"): {"rot": [("x", 3)]},
            b("Ear L"): {"rot": [("z", -12)]},
            b("Ear R"): {"rot": [("z", 12)]},
        })

    def leg(phase, front):
        """Joint angles for one limb at stride phase 0..1 (0 = hoof strike).
        Stance 0..0.62: limb sweeps from forward to back.
        Swing 0.62..1: lift, fold and reach forward."""
        A = 20 if front else 17
        st = 0.62
        if phase < st:
            u = phase / st
            upper = -A + 2 * A * u
            fold = 0.0
        else:
            u = (phase - st) / (1 - st)
            upper = A - 2 * A * P.smooth(0.0, 1.0, u)
            fold = math.sin(math.pi * u)
        if front:
            return {
                b("%s UpperArm"): [("x", upper * 0.7)],
                b("%s Forearm"): [("x", upper * 0.3 - 10 * fold)],
                b("%s Hand"): [("x", 75 * fold)],
                b("%s Finger0"): [("x", 35 * fold - 6 * (1 - fold) * math.sin(math.pi * min(1, phase / st)))],
            }
        return {
            b("%s Thigh"): [("x", upper)],
            b("%s Calf"): [("x", -25 * fold)],
            b("%s Foot"): [("x", 55 * fold)],
            b("%s Toe0"): [("x", 30 * fold)],
        }

    def walk(t):
        ph = t / WALK_T
        offs = {("L", False): 0.0, ("L", True): 0.25, ("R", False): 0.5, ("R", True): 0.75}
        pose = {}
        for (side, front), o in offs.items():
            for name, rot in leg((ph - o) % 1.0, front).items():
                pose[name.replace("%s", side)] = {"rot": rot}
        nod = 3.5 * math.cos(4 * math.pi * (ph - 0.25))
        bob = 0.012 * math.cos(4 * math.pi * (ph - 0.1))
        return merge(tail(t, 0.6, WALK_T * 2), pose, {
            b("Pelvis"): {"loc": (0, 0, bob), "rot": [("y", 1.5 * math.sin(2 * math.pi * ph))]},
            b("Neck1"): {"rot": [("x", 10 + nod * 0.5)]},
            b("Head"): {"rot": [("x", 6 + nod * 0.6)]},
            b("Ear L"): {"rot": [("z", -6)]},
            b("Ear R"): {"rot": [("z", 6)]},
        })

    return {
        "idle": {"seconds": 8.0, "fn": idle, "note": "standing, tail hanging and swishing, ear flicks, breathing"},
        "graze": {"seconds": 6.0, "fn": graze, "note": "head down to the ground, chewing, slow sweep"},
        "walk": {"seconds": WALK_T * 2, "fn": walk, "rootSpeedMps": WALK_SPEED,
                 "note": "in-place 4-beat walk (LH, LF, RH, RF), two strides; move the root at rootSpeedMps"},
    }
