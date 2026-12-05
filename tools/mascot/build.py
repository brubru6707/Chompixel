"""Build the mascot in 3D from the drawing analysis, in six variations.

Run (from the repo root), after tools/mascot/analyze.py:
  /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup \
      --disable-autoexec --python tools/mascot/build.py [-- v1 v3 ...]

Reads assets/mascot/analysis.json and writes, per variation N:
  assets/mascot/vN.glb   (no Draco: the viewer needs no decoder)
  assets/mascot/vN.webp  (an EEVEE preview render)

Space: Blender Z-up, figure faces -Y, feet on Z=0. The drawing is mapped
onto the X/Z plane: x -> X (neck at X=0), y -> Z, S units per drawing width.
Everything the friend drew comes from the analysis (head ellipse, ear
outlines, brows, eyes, 'w' mouth, fangs, neck, arm paths, claw tips, dots,
moon, the AWOO/MEOW strokes, the pixel grid). The bottom half was never
drawn, so the hips, legs, feet and tail are invented here, per variation.
"""
import json
import math
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "assets" / "mascot"
A = json.loads((OUT / "analysis.json").read_text())

S = 2.0                      # Blender units per drawing width
NX = A["neck"][0][0]         # neck x -> X = 0
FOOT_Y = 1.40                # drawing-space y of the ground (below the page)
W = A["stroke_width"] * S    # drawn stroke width in Blender units


def P(p, y=0.0):
    return Vector(((p[0] - NX) * S, y, (FOOT_Y - p[1]) * S))


HC = P(A["head"]["center"])
HRX = A["head"]["rx"] * S
HRZ = A["head"]["ry"] * S
HRY = HRX * 0.82             # head depth (front-back) radius
NECK_TOP = P(A["neck"][0])
HIP = P((NX, 1.0))           # the page ends at the hips: legs are ours
SHOULDER_Z = (P(A["arms"][0]["path"][0]).z + P(A["arms"][1]["path"][0]).z) / 2


# ------------------------------------------------------------ utilities ----
def srgb(h):
    h = h.lstrip("#")
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    lin = [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c]
    return (*lin, 1.0)


_mats = {}


def mat(name, hexcol, rough=0.55, metal=0.0, emit=None, emit_strength=1.0):
    key = (name, hexcol, rough, metal, emit)
    if key in _mats:
        return _mats[key]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes.get("Principled BSDF")
    b.inputs["Base Color"].default_value = srgb(hexcol)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if emit:
        b.inputs["Emission Color"].default_value = srgb(emit)
        b.inputs["Emission Strength"].default_value = emit_strength
    m.diffuse_color = srgb(hexcol)
    _mats[key] = m
    return m


def clear():
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    for coll in (bpy.data.meshes, bpy.data.curves, bpy.data.materials, bpy.data.cameras, bpy.data.lights):
        for d in list(coll):
            coll.remove(d)
    _mats.clear()


def link(o, parent=None):
    bpy.context.scene.collection.objects.link(o)
    if parent is not None:
        o.parent = parent
    return o


def empty(name, loc, parent=None):
    e = bpy.data.objects.new(name, None)
    e.location = loc
    link(e, parent)
    if parent is not None:
        e.location = loc - parent_world(parent)
    return e


def parent_world(o):
    w = Vector((0, 0, 0))
    while o is not None:
        w += o.location
        o = o.parent
    return w


def to_local(o, parent):
    """Re-express a freshly made object (world coords) under parent (empty,
    translation-only at build time)."""
    if parent is not None:
        o.parent = parent
        o.location = o.location - parent_world(parent)
    return o


def dens(pts, step=0.02):
    """Resample a polyline (list of Vectors or 2D drawing pts) every `step`."""
    out = [pts[0]]
    for a, b in zip(pts, pts[1:]):
        a, b = Vector(a), Vector(b)
        n = max(1, int((b - a).length / step))
        for i in range(1, n + 1):
            out.append(a.lerp(b, i / n))
    return out


def tube(pts, r, m, name="tube", smooth=True, radii=None, res=3, parent=None, cap=True, sides=2):
    """A stroke: a beveled curve through pts (Vectors), converted to mesh."""
    cu = bpy.data.curves.new(name, "CURVE")
    cu.dimensions = "3D"
    cu.bevel_depth = r
    cu.bevel_resolution = sides
    cu.resolution_u = res
    cu.use_fill_caps = cap
    if smooth and 2 < len(pts) <= 12:          # dense polylines are already smooth
        sp = cu.splines.new("BEZIER")
        sp.bezier_points.add(len(pts) - 1)
        for i, p in enumerate(pts):
            bp = sp.bezier_points[i]
            bp.co = p
            bp.handle_left_type = bp.handle_right_type = "AUTO"
            if radii:
                bp.radius = radii[i]
    else:
        sp = cu.splines.new("POLY")
        sp.points.add(len(pts) - 1)
        for i, p in enumerate(pts):
            sp.points[i].co = (*p, 1.0)
            if radii:
                sp.points[i].radius = radii[i]
    o = bpy.data.objects.new(name, cu)
    o.data.materials.append(m)
    link(o)
    o = to_mesh(o)
    return to_local(o, parent)


def to_mesh(o):
    bpy.ops.object.select_all(action="DESELECT")
    bpy.context.view_layer.objects.active = o
    o.select_set(True)
    bpy.ops.object.convert(target="MESH")
    o = bpy.context.view_layer.objects.active
    for poly in o.data.polygons:
        poly.use_smooth = True
    return o


def sphere(c, r, m, name="sphere", scale=(1, 1, 1), seg=20, rings=12, parent=None, rot=None):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=seg, ring_count=rings, radius=r, location=c)
    o = bpy.context.active_object
    o.name = name
    o.scale = scale
    if rot:
        o.rotation_euler = rot
    o.data.materials.append(m)
    bpy.ops.object.shade_smooth()
    return to_local(o, parent)


def prism(poly2d, y0, y1, m, name="prism", parent=None, bevel=0.0):
    """Extrude a 2D outline (Vectors in X/Z) between depths y0..y1."""
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    front = [bm.verts.new((p.x, y0, p.z)) for p in poly2d]
    back = [bm.verts.new((p.x, y1, p.z)) for p in poly2d]
    bm.faces.new(front[::-1])
    bm.faces.new(back)
    n = len(poly2d)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((front[i], front[j], back[j], back[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    me.materials.append(m)
    link(o)
    bpy.ops.object.select_all(action="DESELECT")
    bpy.context.view_layer.objects.active = o
    o.select_set(True)
    bpy.ops.object.origin_set(type="ORIGIN_GEOMETRY", center="BOUNDS")
    if bevel:
        mod = o.modifiers.new("bevel", "BEVEL")
        mod.width = bevel
        mod.segments = 2
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.select_all(action="DESELECT")
        o.select_set(True)
        bpy.ops.object.modifier_apply(modifier="bevel")
    return to_local(o, parent)


def on_head(p2, lift=0.0, hc=None, rx=None, rz=None, ry=None):
    """Project a drawing point onto the front of the head ellipsoid."""
    hc = hc or HC; rx = rx or HRX; rz = rz or HRZ; ry = ry or HRY
    v = P(p2)
    dx, dz = (v.x - hc.x) / rx, (v.z - hc.z) / rz
    r2 = min(0.985, dx * dx + dz * dz)
    y = hc.y - (ry + lift) * math.sqrt(1 - r2)
    k = 1 + lift / max(rx, 1e-6)
    return Vector((hc.x + (v.x - hc.x) * k, y, hc.z + (v.z - hc.z) * k))


def face_stroke(pts2, r, m, name, parent, lift=0.012, smooth=False, hc=None, **kw):
    pts = dens([Vector(p) for p in pts2], 0.012)
    return tube([on_head((p.x, p.y), lift, hc=hc, **kw) for p in pts], r, m, name, smooth=smooth, parent=parent)


def ear_poly(e):
    return [P(p) for p in e["hull"]]


# ---------------------------------------------------------------- parts ----
RED = "#fe0100"
CREAM = "#fffaf0"
INK = "#120d24"


def head_parts(root, style):
    """Head, ears and face. style: 'stick' | 'plush' | 'ink'."""
    hr = empty("head", NECK_TOP, root)
    red = mat("red ink", RED, 0.45)
    if style == "plush":
        fur = mat("plush red", "#e8302a", 0.95)
        sphere(HC, 1, fur, "head", (HRX * 1.04, HRY * 1.05, HRZ * 1.02), 28, 16, hr)
        # cheek patches instead of a muzzle, so the drawn mouth stays on top
        for sgn in (-1, 1):
            c = on_head((A["head"]["center"][0] + sgn * 0.16, A["head"]["center"][1] + 0.05), -0.01,
                        HC, HRX * 1.04, HRZ * 1.02, HRY * 1.05)
            o = sphere(c, 0.075, mat("blush", "#ff8fa3", 0.95), f"blush {sgn}", (1, 0.35, 0.7), 16, 8, hr)
            o.rotation_euler = Vector((0, -1, 0)).rotation_difference((c - HC).normalized()).to_euler()
        feat = mat("stitch", "#3a0710", 0.8)
        hc, rx, rz, ry = HC, HRX * 1.04, HRZ * 1.02, HRY * 1.05
    else:
        sphere(HC, 1, mat("head", CREAM, 0.6), "head", (HRX, HRY, HRZ), 28, 16, hr)
        # the drawn outline: a red ring round the silhouette
        ring = [HC + Vector((HRX * math.cos(t), 0, HRZ * math.sin(t))) for t in [i * math.tau / 64 for i in range(65)]]
        tube(ring, W * 0.5, red, "head outline", parent=hr)
        feat = red
        hc, rx, rz, ry = HC, HRX, HRZ, HRY
    # ears: the scribble-filled outlines, extruded, set back a little and
    # tilted so they read in 3D
    for e in A["ears"]:
        poly = ear_poly(e)
        sgn = -1 if e["side"] == "left" else 1
        o = prism(poly, -0.05, 0.05, mat("ear", RED if style != "plush" else "#e8302a", 0.6), "ear " + e["side"], hr, bevel=0.02)
        o.rotation_euler = (0, 0, sgn * -0.25)
        if style == "plush":
            c = sum(poly, Vector()) / len(poly)
            inner = [c + (p - c) * 0.6 for p in poly]
            prism(inner, -0.065, -0.04, mat("ear inner", "#ffd6d0", 0.9), "ear inner " + e["side"], hr)
    # brows, eyes, mouth, fangs
    lift = 0.012
    for i, b in enumerate(A["brows"]):
        face_stroke(b, W * 0.45, feat, f"brow{i}", hr, lift, hc=hc, rx=rx, rz=rz, ry=ry)
    for i, e in enumerate(A["eyes"]):
        c = on_head(e["center"], 0.0, hc, rx, rz, ry)
        n = (c - hc).normalized()
        o = sphere(c, e["radius"] * S, feat, f"eye{i}", (1, 0.45, 1), 16, 8, hr)
        o.rotation_euler = Vector((0, -1, 0)).rotation_difference(n).to_euler()
    face_stroke(A["mouth"], W * 0.45, feat, "mouth", hr, lift, hc=hc, rx=rx, rz=rz, ry=ry)
    fang_m = mat("fang", "#ffffff", 0.3)
    for i, f in enumerate(A["fangs"]):
        b0, b1 = on_head(f["base"][0], 0.0, hc, rx, rz, ry), on_head(f["base"][1], 0.0, hc, rx, rz, ry)
        tip = on_head(f["tip"], 0.03, hc, rx, rz, ry)
        mid = (b0 + b1) / 2
        L = (tip - mid).length
        bpy.ops.mesh.primitive_cone_add(vertices=8, radius1=max(0.025, (b1 - b0).length / 2), radius2=0, depth=L,
                                        location=(mid + tip) / 2)
        o = bpy.context.active_object
        o.name = f"fang{i}"
        o.rotation_euler = Vector((0, 0, 1)).rotation_difference((tip - mid).normalized()).to_euler()
        o.location += Vector((0, -0.02, 0))
        o.data.materials.append(fang_m)
        to_local(o, hr)
    return hr


def arm_path(a, attach=False):
    """The drawn arm as a 3D polyline (hands come forward a touch). With
    attach, it starts on the torso line (X=0) so the shoulder visibly joins."""
    pts = [P(p) for p in a["path"]]
    n = len(pts)
    pts = [p + Vector((0, -0.18 * (i / (n - 1)) ** 2, 0)) for i, p in enumerate(pts)]
    if attach:
        pts = [Vector((0, 0, pts[0].z))] + pts
    return pts


def claw_paths(a, mitten=False):
    """Hand point and the three claw polylines (hand -> bend -> tip)."""
    hand = P(a["hand"]) + Vector((0, -0.18, 0))
    out = []
    for k, tip in enumerate(a["claw_tips"]):
        t = P(tip) + Vector((0, -0.18 - 0.05 * (k - 1), 0))
        if mitten:
            t = hand + (t - hand) * 0.45
        mid = hand.lerp(t, 0.55) + Vector((0, -0.04, 0.02))
        out.append([hand, mid, t])
    return hand, out


def arm_parts(root, m, r, raise_deg=0.0, claw_m=None, mitten=False, attach=False):
    arms = []
    for a in A["arms"]:
        sgn = -1 if a["side"] == "left" else 1
        pts = arm_path(a, attach)
        ar = empty("arm " + a["side"], pts[0], root)
        tube(dens(pts, 0.05), r, m, "arm " + a["side"], parent=ar)
        if attach:   # a round shoulder knot where the arm meets the torso
            sphere(pts[0], r * 1.25, m, "shoulder " + a["side"], seg=14, rings=8, parent=ar)
        hand, claws = claw_paths(a, mitten)
        cm = claw_m or m
        if mitten:
            sphere(hand, r * 1.9, m, "paw " + a["side"], parent=ar)
        for k, c in enumerate(claws):
            tube(c, r * (1.6 if mitten else 1.0), cm, f"claw {a['side']} {k}",
                 radii=[1.0, 0.8, 0.12], parent=ar)
        if raise_deg:
            ar.rotation_euler = (0, sgn * math.radians(-raise_deg), 0)
        arms.append(ar)
    return arms


def torso(root, m, r, top=None, bottom=None):
    top = top or NECK_TOP
    bottom = bottom or HIP
    return tube([top, bottom], r, m, "torso", smooth=False, parent=root)


def leg_path(sgn, kind="digitigrade", joined=False):
    """One leg as a polyline. joined: both legs start at the torso's end
    (HIP) so the stick body is one continuous line, like a drawn stick figure."""
    h = HIP if joined else HIP + Vector((sgn * 0.10, 0, 0.02))
    if kind == "digitigrade":
        return [h, Vector((sgn * 0.17, -0.10, 0.52)), Vector((sgn * 0.20, 0.10, 0.20)), Vector((sgn * 0.21, -0.02, 0.035))]
    if kind == "stubby":
        return [h, Vector((sgn * 0.20, -0.02, 0.32)), Vector((sgn * 0.22, -0.04, 0.06))]
    return [h, Vector((sgn * 0.15, 0.0, 0.42)), Vector((sgn * 0.17, 0.0, 0.035))]


def toe_paths(sgn, foot):
    out = []
    for a in (-0.55, 0.0, 0.55):
        d = Vector((math.sin(a) * 0.7 + sgn * 0.1, -1, 0)).normalized()
        out.append([foot, foot + d * 0.075 + Vector((0, 0, -0.005)), foot + d * 0.15 + Vector((0, 0, -0.012))])
    return out


def legs(root, m, r, kind="digitigrade", toe_m=None, joined=False):
    for sgn in (-1, 1):
        pts = leg_path(sgn, kind, joined)
        tube(pts, r, m, f"leg {sgn}", smooth=kind != "straight", parent=root)
        for k, t in enumerate(toe_paths(sgn, pts[-1])):
            tube(t, r * 0.9, toe_m or m, f"toe {sgn} {k}", radii=[1, 0.8, 0.25], parent=root)
        if kind == "straight":   # knee/ankle knots so the bends read as joints
            for i, q in enumerate(pts[1:], 1):
                sphere(q, r * 1.15, m, f"joint {sgn} {i}", seg=12, rings=6, parent=root)
    if joined:                   # the hip knot: torso and both legs meet here
        sphere(HIP, r * 1.45, m, "hip", seg=16, rings=8, parent=root)


def fox_tail(root, m, tip_m, scale=1.0, lift=0.0):
    base = HIP + Vector((0, 0.06, 0.06))
    pts = [base, base + Vector((0.05, 0.30, -0.10)), base + Vector((0.18, 0.62, 0.05 + lift)),
           base + Vector((0.28, 0.78, 0.40 + lift)), base + Vector((0.30, 0.80, 0.62 + lift * 1.3))]
    pts = [base + (p - base) * scale for p in pts]
    tube(pts[:4], 0.13 * scale, m, "tail", radii=[0.25, 0.75, 1.0, 0.9], res=8, sides=5, parent=root)
    tube(pts[3:], 0.13 * scale, tip_m, "tail tip", radii=[0.9, 0.15], res=8, sides=5, parent=root)


def cat_tail_path():
    """Thin curly cat tail, rooted inside the torso just above the hip."""
    base = HIP + Vector((0, 0.0, 0.07))
    pts = []
    for i in range(40):
        t = i / 39
        ang = t * math.tau * 1.25
        rad = 0.32 * (1 - t) + 0.06
        pts.append(base + Vector((0.25 * t + math.sin(ang) * rad * t, 0.35 * min(1, t * 3), 0.9 * t + (1 - math.cos(ang)) * rad * t * 0.6)))
    return pts


def cat_tail(root, m, r):
    pts = cat_tail_path()
    tube(pts, r, m, "tail", radii=[1 - 0.5 * i / 39 for i in range(40)], parent=root)


def dots(root, m, k=1.0, scatter=0.0):
    import random
    rnd = random.Random(7)
    for i, d in enumerate(A["dots"]):
        c = P(d["center"], -0.05 + rnd.uniform(-scatter, scatter))
        sphere(c, d["radius"] * S * k, m, f"dot{i}", seg=10, rings=6, parent=root)


def word_strokes(root, key, m, r, depth, scale=1.0, origin=None):
    o = Vector(origin) if origin else None
    for i, st in enumerate(A[key]["strokes"]):
        if len(st) < 2:
            continue
        pts = [P(p, depth) for p in st]
        if o is not None:
            c = P(A[key]["strokes"][0][0], depth)
            pts = [o + (p - c) * scale for p in pts]
        tube(dens(pts, 0.03), r, m, f"{key} {i}", smooth=True, parent=root)


def moon(root, m, depth=0.25, scale=1.0, offset=Vector(), outline_m=None):
    """The black crescent: two circles' difference, sized from the drawn moon."""
    pts = [P(p) for st in A["moon"]["strokes"] for p in st]
    xs = [p.x for p in pts]; zs = [p.z for p in pts]
    cx, cz = (min(xs) + max(xs)) / 2, (min(zs) + max(zs)) / 2
    R = (max(zs) - min(zs)) / 2 * 1.02 * scale
    outer, inner = [], []
    poly = []
    # crescent opening to the left, like the drawing
    for i in range(33):
        t = -math.pi / 2 + math.pi * i / 32           # right half of outer circle
        poly.append(Vector((cx + R * 0.55 * math.cos(t) * 1.0, 0, cz + R * math.sin(t))))
    for i in range(33):
        t = math.pi / 2 - math.pi * i / 32            # inner arc back up
        poly.append(Vector((cx + R * 0.15 * math.cos(t), 0, cz + R * 0.86 * math.sin(t))))
    poly = [p + offset for p in poly]
    o = prism(poly, depth - 0.05, depth + 0.05, m, "moon", root, bevel=0.025)
    if outline_m is not None:   # a pale ink line round it so it reads on dark pages
        loop = dens(poly + [poly[0]], 0.03)
        tube([p + Vector((0, depth - 0.075, 0)) for p in loop], W * 0.22, outline_m, "moon outline", smooth=False, parent=root)
    return o


# ------------------------------------------------------------ variations ---
def v1(root):
    """Faithful stick fox: tube strokes in the drawing's red, digitigrade legs,
    bushy fox tail."""
    red = mat("red ink", RED, 0.45)
    head_parts(root, "stick")
    torso(root, red, W * 0.5)
    arm_parts(root, red, W * 0.5)
    legs(root, red, W * 0.5, "digitigrade")
    fox_tail(root, red, mat("tail tip", CREAM, 0.6))
    dots(root, red)


def v2(root):
    """Stick cat: straight legs, thin curly tail, whiskers."""
    red = mat("red ink", RED, 0.45)
    hr = head_parts(root, "stick")
    torso(root, red, W * 0.5)
    arm_parts(root, red, W * 0.5, attach=True)
    legs(root, red, W * 0.5, "straight", joined=True)
    cat_tail(root, red, W * 0.42)
    # whiskers: three per side from the cheeks, off the head surface
    for k, (sgn, w) in enumerate(whisker_paths()):
        tube(w, 0.008, mat("whisker", INK, 0.4), f"whisker {sgn} {k}", parent=hr)


def whisker_paths():
    out = []
    for sgn in (-1, 1):
        base = on_head((A["head"]["center"][0] + sgn * 0.13, A["head"]["center"][1] + 0.07), 0.0)
        for dz in (0.06, 0.0, -0.06):
            tip = base + Vector((sgn * 0.42, -0.08, dz * 2.2 - 0.02))
            out.append((sgn, [base, base.lerp(tip, 0.5) + Vector((0, -0.03, 0.02)), tip]))
    return out


VOX = 0.045                      # v3 voxel edge, Blender units


def v3(root):
    """Pixel Stick Cat: v2 rebuilt on a voxel grid. Every part is rasterised
    on purpose (head ellipsoid with the red outline belt, a hand-placed pixel
    face, 1-voxel stick limbs that stay face-connected), then a
    connected-component pass keeps only the body so no stray voxel survives."""
    vs = VOX
    cells = {}                                      # (i, j, k) -> colour key

    def cell(v):
        return (math.floor(v.x / vs), math.floor(v.y / vs), math.floor(v.z / vs))

    def put(c, col, over=True):
        if over or c not in cells:
            cells[c] = col

    def line(pts, col, over=True):
        """Rasterise a 3D polyline as a 6-connected chain of voxels (each
        step changes one axis), so lines read as solid pixel strokes."""
        prev = None
        for q in dens([Vector(p) for p in pts], vs * 0.25):
            c = cell(q)
            if prev is not None and c != prev:
                cur = list(prev)
                for ax in range(3):                 # walk one axis at a time
                    while cur[ax] != c[ax]:
                        cur[ax] += 1 if c[ax] > cur[ax] else -1
                        put(tuple(cur), col, over)
            put(c, col, over)
            prev = c

    # ---- head: a solid cream ellipsoid, red outline belt round the widest ring
    lo, hi = cell(HC - Vector((HRX, HRY, HRZ))), cell(HC + Vector((HRX, HRY, HRZ)))
    for i in range(lo[0], hi[0] + 1):
        for j in range(lo[1], hi[1] + 1):
            for k in range(lo[2], hi[2] + 1):
                c = Vector(((i + 0.5) * vs, (j + 0.5) * vs, (k + 0.5) * vs))
                dx, dy, dz = (c.x - HC.x) / HRX, (c.y - HC.y) / HRY, (c.z - HC.z) / HRZ
                if dx * dx + dy * dy + dz * dz <= 1.0:
                    cells[(i, j, k)] = "c"
    # the drawn outline, like v2's ring tube: a one-voxel red ring just
    # outside the head's silhouette, in the head's middle plane. Front view: a
    # crisp outline; side/top: one clean line (no ragged rim specks).
    cols = {(i, k) for (i, j, k) in cells}
    jc = cell(HC)[1]
    for (i, k) in cols:
        for n in ((i + 1, k), (i - 1, k), (i, k + 1), (i, k - 1)):
            if n not in cols:
                cells[(n[0], jc, n[1])] = "r"

    # ---- ears: the drawn outlines, filled, two voxels deep, set into the head
    for e in A["ears"]:
        # root each ear into the head: add the two head-rim points either side
        # of the ear's base, so the filled shape always overlaps the skull
        hull = ear_poly(e)
        cen = sum(hull, Vector()) / len(hull)
        ang = math.atan2((cen.z - HC.z) / HRZ, (cen.x - HC.x) / HRX)
        rim = [HC + Vector((HRX * 0.9 * math.cos(ang + d), 0, HRZ * 0.9 * math.sin(ang + d))) for d in (-0.32, 0.32)]
        pts = hull + rim                            # convex hull of ear + rim
        pts.sort(key=lambda q: (q.x, q.z))
        def cross(o_, a_, b_):
            return (a_.x - o_.x) * (b_.z - o_.z) - (a_.z - o_.z) * (b_.x - o_.x)
        lower, upper = [], []
        for q in pts:
            while len(lower) >= 2 and cross(lower[-2], lower[-1], q) <= 0:
                lower.pop()
            lower.append(q)
        for q in reversed(pts):
            while len(upper) >= 2 and cross(upper[-2], upper[-1], q) <= 0:
                upper.pop()
            upper.append(q)
        poly = lower[:-1] + upper[:-1]
        xs = [p.x for p in poly]; zs = [p.z for p in poly]

        def inside(x, z, poly=poly):
            n, hit = len(poly), False
            for q in range(n):
                a_, b_ = poly[q], poly[(q + 1) % n]
                if (a_.z > z) != (b_.z > z) and x < (b_.x - a_.x) * (z - a_.z) / (b_.z - a_.z) + a_.x:
                    hit = not hit
            return hit
        for i in range(math.floor(min(xs) / vs), math.floor(max(xs) / vs) + 1):
            for k in range(math.floor(min(zs) / vs), math.floor(max(zs) / vs) + 1):
                if inside((i + 0.5) * vs, (k + 0.5) * vs):
                    for j in (cell(HC)[1] - 1, cell(HC)[1]):
                        put((i, j, k), "r", over=False)   # never paint over the face

    # ---- face: the front of the voxel head is shaved into a flat face
    # panel (like a voxel character's face plate), and a hand-drawn pixel
    # template after the drawing goes onto that plane only: angry 2-thick
    # brows, 3x3 eyes, a boxy 1-thick 'w', two white fang triangles. It
    # only recolours existing panel voxels, so nothing sticks out, nothing
    # wraps round the sides, and it reads cleanly from any angle.
    SHAVE = 4
    fx, fk = math.floor(HC.x / vs), math.floor(HC.z / vs)
    head_cells = {c for c, v in cells.items() if v == "c"}
    plane = min(j for (i, j, k) in head_cells if (i, k) == (fx, fk)) + SHAVE
    for c in [c for c in head_cells if c[1] < plane]:
        del cells[c]
    FACE = {
        6: {-6: "r", -5: "r", 5: "r", 6: "r"},
        5: {x: "r" for x in (-6, -5, -4, -3, 3, 4, 5, 6)},
        4: {x: "r" for x in (-4, -3, -2, 2, 3, 4)},
        2: {x: "r" for x in (-6, -5, -4, 4, 5, 6)},
        1: {x: "r" for x in (-6, -5, -4, 4, 5, 6)},
        0: {x: "r" for x in (-6, -5, -4, 4, 5, 6)},
        -2: {-6: "r", 6: "r"},
        -3: {-6: "r", 0: "r", 6: "r"},
        -4: {-6: "r", 0: "r", 6: "r"},
        -5: {x: "r" for x in (-5, -4, -3, -2, -1, 1, 2, 3, 4, 5)},
        -6: {-5: "w", -4: "w", -3: "w", 3: "w", 4: "w", 5: "w"},   # fangs hang off
        -7: {-4: "w", 4: "w"},                                    # the mouth line
    }
    skipped = 0
    for dk, row in FACE.items():
        for dx, col in row.items():
            c = (fx + dx, plane, fk + dk)
            if cells.get(c) == "c" and (c[0], plane - 1, c[2]) not in cells:
                cells[c] = col
            else:
                skipped += 1
    print(f"[mascot] v3 face pixels off the panel (skipped): {skipped}")

    # ---- the stick body: the same joined paths v2 uses
    line([NECK_TOP, HIP], "r", over=False)
    for a in A["arms"]:
        line(arm_path(a, attach=True), "r", over=False)
        hand, claws = claw_paths(a)
        for c in claws:
            line(c, "r", over=False)
    for sgn in (-1, 1):
        pts = leg_path(sgn, "straight", joined=True)
        line(pts, "r", over=False)
        for t in toe_paths(sgn, pts[-1]):
            line(t, "r", over=False)
    line(cat_tail_path(), "r", over=False)
    # (no whiskers here: one-voxel diagonals turn into black stair clumps)

    # ---- keep only what is attached to the body (6-connected); report drops
    start = cell(HC)
    seen, stack = {start}, [start]
    while stack:
        x, y, z = stack.pop()
        for d in ((1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1)):
            n = (x + d[0], y + d[1], z + d[2])
            if n in cells and n not in seen:
                seen.add(n); stack.append(n)
    dropped = len(cells) - len(seen)
    cells = {c: v for c, v in cells.items() if c in seen}
    print(f"[mascot] v3 voxels kept {len(cells)}, dropped {dropped} unattached")

    # feet on Z=0
    kmin = min(k for (_, _, k) in cells)
    # ---- mesh: only faces with no neighbour
    me = bpy.data.meshes.new("voxels")
    bm = bmesh.new()
    vcache = {}

    def vert(x, y, z):
        key = (x, y, z)
        if key not in vcache:
            vcache[key] = bm.verts.new((x * vs, y * vs, (z - kmin) * vs))
        return vcache[key]

    dirs = [((1, 0, 0), [(1, 0, 0), (1, 1, 0), (1, 1, 1), (1, 0, 1)]),
            ((-1, 0, 0), [(0, 0, 0), (0, 0, 1), (0, 1, 1), (0, 1, 0)]),
            ((0, 1, 0), [(0, 1, 0), (0, 1, 1), (1, 1, 1), (1, 1, 0)]),
            ((0, -1, 0), [(0, 0, 0), (1, 0, 0), (1, 0, 1), (0, 0, 1)]),
            ((0, 0, 1), [(0, 0, 1), (1, 0, 1), (1, 1, 1), (0, 1, 1)]),
            ((0, 0, -1), [(0, 0, 0), (0, 1, 0), (1, 1, 0), (1, 0, 0)])]
    midx = {"r": 0, "c": 1, "w": 2, "k": 3}
    for (x, y, z), c in cells.items():
        for (dx, dy, dz), quad in dirs:
            if (x + dx, y + dy, z + dz) in cells:
                continue
            f = bm.faces.new([vert(x + a, y + b, z + cc) for a, b, cc in quad])
            f.material_index = midx[c]
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new("voxel mascot", me)
    for p_ in o.data.polygons:
        p_.use_smooth = False
    me.materials.append(mat("voxel red", RED, 0.7))
    me.materials.append(mat("voxel cream", "#ecdfc8", 0.85))   # a shade warmer than v2
    me.materials.append(mat("voxel fang", "#ffffff", 0.3))       # so white fangs read
    me.materials.append(mat("voxel whisker", INK, 0.6))
    link(o, root)


def v4(root):
    """Plush chibi: soft red head with a cream muzzle, chunky limbs,
    mitten paws, stubby legs, a big fluffy tail."""
    fur = mat("plush red", "#e8302a", 0.95)
    cream = mat("plush cream", CREAM, 0.95)
    head_parts(root, "plush")
    body = sphere((NECK_TOP + HIP) / 2 + Vector((0, 0, -0.05)), 1, fur, "body", (0.26, 0.22, 0.36), 24, 14, root)
    sphere((NECK_TOP + HIP) / 2 + Vector((0, -0.12, -0.08)), 1, cream, "belly", (0.17, 0.12, 0.24), 20, 10, root)
    arm_parts(root, fur, 0.07, mitten=True, claw_m=cream)
    legs(root, fur, 0.085, "stubby", toe_m=cream)
    fox_tail(root, fur, cream, scale=1.15)


def v5(root):
    """Howl: head thrown back toward the black crescent moon, arms raised,
    the drawn AWOO floating out of its mouth."""
    red = mat("red ink", RED, 0.45)
    hr = head_parts(root, "stick")
    hr.rotation_euler = (math.radians(-48), 0, math.radians(12))
    torso(root, red, W * 0.5)
    arm_parts(root, red, W * 0.5, raise_deg=28)
    legs(root, red, W * 0.5, "digitigrade")
    fox_tail(root, red, mat("tail tip", CREAM, 0.6), lift=0.15)
    moon(root, mat("moon", "#0b0b10", 0.35, emit="#3b2f7a", emit_strength=0.3), depth=0.45, scale=1.0,
         offset=Vector((0.0, 0, 0.3)), outline_m=mat("moon line", CREAM, 0.5, emit=CREAM, emit_strength=0.4))
    word_strokes(root, "text_top", red, W * 0.32, -0.35, scale=0.85,
                 origin=HC + Vector((0.25, -0.8, HRZ * 1.6)))


def v6(root):
    """Ink in the air: the drawing's own strokes as floating tubes in layers
    of depth: ring, face, ears' scribble outlines, both words, the moon."""
    ink = mat("red ink", RED, 0.35, emit=RED, emit_strength=0.25)
    blk = mat("black ink", "#050505", 0.3)
    hr = empty("head", NECK_TOP, root)
    ring = [P(p) for p in A["head"]["ring"]] + [P(A["head"]["ring"][0])]
    tube(dens(ring, 0.04), W * 0.5, ink, "head ring", parent=hr)
    for e in A["ears"]:
        poly = ear_poly(e) + [ear_poly(e)[0]]
        poly = [p + Vector((0, 0.12, 0)) for p in poly]
        tube(dens(poly, 0.04), W * 0.45, ink, "ear " + e["side"], smooth=False, parent=hr)
        # scribble fill, zig-zagging across the ear like the drawing
        c = sum(poly[:-1], Vector()) / (len(poly) - 1)
        zz = []
        for k in range(9):
            a = poly[k % (len(poly) - 1)]
            b = poly[(k + len(poly) // 2) % (len(poly) - 1)]
            zz += [a.lerp(c, 0.15), b.lerp(c, 0.15)]
        tube(zz, W * 0.3, ink, "ear scribble " + e["side"], smooth=True, parent=hr)
    for i, b in enumerate(A["brows"]):
        tube([P(p, -0.10) for p in b], W * 0.45, ink, f"brow{i}", smooth=False, parent=hr)
    for i, e in enumerate(A["eyes"]):
        sphere(P(e["center"], -0.10), e["radius"] * S, ink, f"eye{i}", (1, 0.5, 1), 14, 8, hr)
    tube([P(p, -0.12) for p in A["mouth"]], W * 0.45, ink, "mouth", smooth=False, parent=hr)
    for i, f in enumerate(A["fangs"]):
        tri = [P(f["base"][0], -0.12), P(f["tip"], -0.16), P(f["base"][1], -0.12), P(f["base"][0], -0.12)]
        tube(tri, W * 0.3, ink, f"fang{i}", smooth=False, parent=hr)
    torso(root, ink, W * 0.5)
    for a in A["arms"]:
        tube(dens([P(p) for p in a["path"]], 0.05), W * 0.5, ink, "arm " + a["side"], parent=root)
        for k, c in enumerate(a["claws"]):
            tube([P(p) for p in c], W * 0.45, ink, f"claw {a['side']} {k}", smooth=False, parent=root)
    legs(root, ink, W * 0.5, "digitigrade")
    fox_tail(root, ink, mat("tail tip", CREAM, 0.6), scale=0.9)
    dots(root, ink, 1.0, scatter=0.35)
    word_strokes(root, "text_top", ink, W * 0.35, 0.45)
    word_strokes(root, "text_bottom", ink, W * 0.35, -0.45)
    for i, st in enumerate(A["moon"]["strokes"]):
        tube(dens([P(p, 0.6) for p in st], 0.04), W * 0.5, blk, f"moon {i}", parent=root)


VARIANTS = {"v1": v1, "v2": v2, "v3": v3, "v4": v4, "v5": v5, "v6": v6}


# --------------------------------------------------------------- render ----
def frame_and_render(path):
    sc = bpy.context.scene
    objs = [o for o in sc.objects if o.type == "MESH"]
    bpy.context.view_layer.update()
    pts = [o.matrix_world @ Vector(c) for o in objs for c in o.bound_box]
    lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    c = (lo + hi) / 2
    size = max(hi.x - lo.x, hi.z - lo.z, hi.y - lo.y)
    cam_d = bpy.data.cameras.new("cam")
    cam_d.type = "ORTHO"
    cam_d.ortho_scale = size * 1.18
    cam = bpy.data.objects.new("cam", cam_d)
    link(cam)
    d = Vector((0.55, -1.0, 0.28)).normalized()
    cam.location = c + d * 10
    cam.rotation_euler = (-d).to_track_quat("-Z", "Y").to_euler()
    sc.camera = cam
    for name, typ, energy, rot in (("key", "SUN", 3.2, (0.9, 0.1, 0.6)), ("fill", "SUN", 1.0, (1.1, 0, -2.2)),
                                   ("rim", "SUN", 1.6, (-0.6, 0, 3.0))):
        ld = bpy.data.lights.new(name, typ)
        ld.energy = energy
        lo_ = bpy.data.objects.new(name, ld)
        lo_.rotation_euler = rot
        link(lo_)
    w = bpy.data.worlds.get("World") or bpy.data.worlds.new("World")
    sc.world = w
    w.use_nodes = True
    w.node_tree.nodes["Background"].inputs["Color"].default_value = srgb("#2a2150")
    w.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.6
    for eng in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT"):
        try:
            sc.render.engine = eng
            break
        except TypeError:
            continue
    sc.render.resolution_x = sc.render.resolution_y = 640
    sc.render.film_transparent = True
    sc.render.image_settings.file_format = "WEBP"
    sc.render.image_settings.color_mode = "RGBA"
    sc.render.image_settings.quality = 88
    sc.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)
    for o in (cam,):
        bpy.data.objects.remove(o, do_unlink=True)
    for o in [o for o in sc.objects if o.type == "LIGHT"]:
        bpy.data.objects.remove(o, do_unlink=True)


def export(path):
    bpy.ops.object.select_all(action="DESELECT")
    bpy.ops.export_scene.gltf(filepath=str(path), export_format="GLB", export_apply=True, export_yup=True,
                              export_draco_mesh_compression_enable=False, export_cameras=False,
                              export_lights=False, export_materials="EXPORT")


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    names = argv or list(VARIANTS)
    for name in names:
        clear()
        root = bpy.data.objects.new("mascot_" + name, None)
        link(root)
        VARIANTS[name](root)
        export(OUT / f"{name}.glb")
        frame_and_render(OUT / f"{name}.webp")
        print(f"[mascot] built {name}")


main()
