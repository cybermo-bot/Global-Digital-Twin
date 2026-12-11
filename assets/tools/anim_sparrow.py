# Procedural clips for the Rocketbox house sparrow rig ("sparrow Pelvis" ...).
# Loaded by rb_convert.py through cfg["procAnims"]; axis conventions in
# proc_anim.py (bird faces -Y, Z up; +x nose down, +z turn to its left).
#
# The rest pose has the wings folded and the beak slightly open. Every clip
# closes the beak. Spread-wing poses are solved per bone: each wing segment
# (humerus, forearm, hand) is aimed at a target direction in the body frame
# and rolled so the dorsal wing surface faces up; the local rotation of a
# child is the parent's total rotation inverted times the child's total.
import math

from mathutils import Quaternion, Vector

PFX = "sparrow "
FLAP_HZ = 12.0        # house sparrow wingbeat is about 12 to 15 Hz
BEAK_CLOSE = -14      # degrees about x on the Mouth bone


def b(n):
    return PFX + n


def aim(d_rest, n_rest, target, up=Vector((0, 0, 1))):
    """Total rotation taking direction d_rest to target, rolled about the
    target so that n_rest ends as close to `up` as possible."""
    t = target.normalized()
    q = d_rest.normalized().rotation_difference(t)
    n1 = q @ n_rest
    a = n1 - t * n1.dot(t)
    u = up - t * up.dot(t)
    if a.length < 1e-6 or u.length < 1e-6:
        return q
    a.normalize()
    u.normalize()
    ang = math.atan2(t.dot(a.cross(u)), a.dot(u))
    return Quaternion(t, ang) @ q


def clips(arm, P):
    mw = arm.matrix_world

    def head(n):
        return mw @ arm.data.bones[b(n)].head_local

    # world-space rest geometry of each wing
    wings = {}
    for side, sx in (("L", 1), ("R", -1)):
        sh, el, wr, fi = head(side + " UpperArm"), head(side + " Forearm"), head(side + " Hand"), head(side + " Finger0")
        tip = mw @ arm.data.bones[b(side + " Finger0")].tail_local
        n = Vector((sx, 0, 0))  # folded wing: dorsal surface faces outward
        targets = [Vector((sx, 0.35, 0.10)), Vector((sx, -0.25, 0.0)), Vector((sx, 0.45, -0.02))]
        Q = []
        for d, tgt in zip([el - sh, wr - el, fi - wr], targets):
            Q.append(aim(d, n, tgt))
        wings[side] = {"Q": Q, "sx": sx}

    def wing_pose(side, spread, stroke, sweep=0.0):
        """spread 0 = folded rest, 1 = fully spread; stroke = flap angle in
        degrees (+ = wing tip up); sweep folds the hand back on the upstroke."""
        w = wings[side]
        sx = w["sx"]
        Qh, Qf, Qm = w["Q"]
        ident = Quaternion()
        # local deltas (child relative to parent total)
        lh = Qh
        lf = Qh.inverted() @ Qf
        lm = Qf.inverted() @ Qm
        lh = ident.slerp(lh, spread)
        lf = ident.slerp(lf, spread)
        lm = ident.slerp(lm, max(0.0, spread - sweep))
        flap = Quaternion(Vector((0, 1, 0)), math.radians(-sx * stroke))
        # the humerus delta is applied in the body frame, the flap on top
        return {
            b(side + " UpperArm"): {"q": flap @ lh},
            b(side + " Forearm"): {"q": lf},
            b(side + " Hand"): {"q": lm},
        }

    def beak():
        return {b("Mouth"): {"rot": [("x", BEAK_CLOSE)]}}

    def merge(*ds):
        out = {}
        for d in ds:
            for k, v in d.items():
                out.setdefault(k, {}).update(v)
        return out

    def idle(t):
        T = 6.0
        yaw = P.keys([(0, 0), (0.7, 0), (0.78, 35), (1.6, 35), (1.68, -10), (2.4, -10), (2.48, -40), (3.3, -40),
                      (3.38, 15), (4.6, 15), (4.68, 0), (6, 0)], t, T)
        tilt = P.keys([(0, 0), (2.4, 0), (2.48, -22), (3.3, -22), (3.38, 0), (4.6, 0), (4.68, 18), (5.3, 18), (5.38, 0), (6, 0)], t, T)
        tail = P.keys([(0, 0), (1.0, 0), (1.05, 22), (1.2, 0), (3.9, 0), (3.95, 18), (4.05, 0), (4.12, 14), (4.25, 0), (6, 0)], t, T)
        breath = 1.2 * P.wave(t, 0.5)
        return merge(beak(), {
            b("Spine1"): {"rot": [("x", breath)]},
            b("Neck"): {"rot": [("z", yaw * 0.3)]},
            b("Head"): {"rot": [("z", yaw * 0.7), ("y", tilt)]},
            b("Tail"): {"rot": [("x", tail)]},
        })

    def hop(t):
        T = 0.5
        u = (t % T) / T
        crouch = P.keys([(0, 0), (0.15, 1), (0.25, 0), (0.6, 0), (0.72, 0.8), (0.9, 0), (1, 0)], u)
        lift = math.sin(math.pi * (u - 0.22) / 0.42) if 0.22 <= u <= 0.64 else 0.0
        z = 0.022 * lift - 0.006 * crouch
        legs = {}
        for side in ("L", "R"):
            legs[b(side + " Thigh")] = {"rot": [("x", -18 * crouch + 10 * lift)]}
            legs[b(side + " Calf")] = {"rot": [("x", 30 * crouch - 12 * lift)]}
            legs[b(side + " HorseLink")] = {"rot": [("x", -22 * crouch + 8 * lift)]}
        flick = 18 * lift
        return merge(beak(), legs, wing_pose("L", 0.12 * lift, 0), wing_pose("R", 0.12 * lift, 0), {
            b("Pelvis"): {"loc": (0, -0.03 * lift, z), "rot": [("x", 8 * crouch - 6 * lift)]},
            b("Tail"): {"rot": [("x", flick + 10 * crouch)]},
            b("Head"): {"rot": [("x", -6 * crouch)]},
        })

    def flight_body(t):
        legs = {}
        for side in ("L", "R"):
            legs[b(side + " Thigh")] = {"rot": [("x", 35)]}
            legs[b(side + " Calf")] = {"rot": [("x", 20)]}
            legs[b(side + " HorseLink")] = {"rot": [("x", 40)]}
        return merge(beak(), legs, {
            b("Pelvis"): {"rot": [("x", 28)]},
            b("Head"): {"rot": [("x", -22)]},
            b("Tail"): {"rot": [("x", -8)]},
        })

    def flap_cycle(t, depth=1.0):
        ph = (t * FLAP_HZ) % 1.0
        stroke = 55 * math.cos(2 * math.pi * ph) * depth      # +55 up at ph 0, -55 down at ph 0.5
        sweep = 0.45 * max(0.0, math.sin(2 * math.pi * (ph - 0.5)))  # fold hand on upstroke
        return stroke, sweep

    def flap(t):
        stroke, sweep = flap_cycle(t)
        return merge(flight_body(t), wing_pose("L", 1.0, stroke, sweep), wing_pose("R", 1.0, stroke, sweep))

    def fly(t):
        # flap-bounding: 5 wingbeats, then about 0.33 s with wings folded
        T = 5 / FLAP_HZ + 0.33
        tt = t % T
        flap_end = 5 / FLAP_HZ
        if tt < flap_end:
            stroke, sweep = flap_cycle(tt)
            spread = P.smooth(0, 0.03, tt) * (1 - P.smooth(flap_end - 0.03, flap_end, tt)) if tt > 0.0 else 0.0
            spread = max(spread, 0.0)
        else:
            stroke, sweep, spread = 0.0, 0.0, 0.0
        body = flight_body(t)
        body[b("Pelvis")] = {"rot": [("x", 28 + 4 * math.sin(2 * math.pi * tt / T))]}
        return merge(body, wing_pose("L", spread, stroke * spread, sweep), wing_pose("R", spread, stroke * spread, sweep))

    return {
        "idle": {"seconds": 6.0, "fn": idle, "note": "perched: quick head turns and tilts, tail flicks, breathing, beak closed"},
        "hop": {"seconds": 0.5, "fn": hop, "rootSpeedMps": 0.16,
                "note": "one two-footed hop in place (about 8 cm forward per hop); move the root 0.08 m per cycle"},
        "flap": {"seconds": 1.0 / FLAP_HZ * 6, "fn": flap, "note": "continuous flapping at 12 Hz, flight posture, legs tucked"},
        "fly": {"seconds": 5 / FLAP_HZ + 0.33, "fn": fly, "rootSpeedMps": 7.0,
                "note": "flap-bounding flight: 5 wingbeats then a folded-wing bound; move the root at about 7 m/s with a shallow undulation"},
    }
