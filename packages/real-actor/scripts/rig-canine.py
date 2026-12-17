"""Blender: give a static corgi or wolf GLB a skeleton. blender -b -P tools/rig-canine.py -- <in.glb> <out.glb> <wolf|corgi> [check.png]"""
import math
import sys

import bpy
from mathutils import Matrix, Vector

src, out, kind, *rest = sys.argv[sys.argv.index("--") + 1 :]

def ramp(v, points):
    for (a, p), (b, q) in zip(points, points[1:]):
        if v <= b:
            return p + (q - p) * max(0, (v - a) / (b - a))
    return points[-1][1]


def ease(v, a, b):
    k = min(1, max(0, (v - a) / (b - a)))
    return k * k * (3 - 2 * k)


def near(p, spot, reach):
    return math.exp(-((p - Vector(spot)).length_squared) / reach**2)


def puppy(p):
    """Straighten the corgi scan, then give it a puppy's build: big round head, short muzzle, full cheeks, short back."""
    p = p.copy()
    p.x -= 0.078 * p.y
    p.x -= ramp(p.y, [(-1.2, 0.05), (-0.95, 0.017), (-0.85, 0.008), (-0.6, 0)]) * ease(p.z, 0.15, 0.3)
    side = 1 if p.x > 0 else -1
    if p.y < -0.5 and p.z > 0:
        p.x += side * 0.055 * near(p, (side * 0.27, -0.78, 0.36), 0.17)
        brow = near(p, (0, -0.82, 0.72), 0.17)
        p.y -= 0.04 * brow
        p.z += 0.03 * brow
    if p.y < -0.88 and p.z > 0.2:
        p.y = -0.88 + (p.y + 0.88) * (1 - 0.36 * ease(p.z, 0.2, 0.3))
    k = 0.22 * ease(p.z, 0.1, 0.42) * ease(-p.y, 0.25, 0.5)
    p += (p - Vector((0, -0.66, 0.42))) * k
    if p.y > -0.3:
        p.y = -0.3 + (p.y + 0.3) * 0.84
    return p


PLANS = {
    "wolf": dict(
        size=0.78,
        spine=dict(pelvis=(0.4, 0.14), spine_01=(0.2, 0.13), spine_02=(0.0, 0.12), chest=(-0.2, 0.13), neck_01=(-0.42, 0.18), neck_02=(-0.55, 0.26), head=(-0.68, 0.33), nose=(-0.94, 0.28)),
        jaw=((-0.76, 0.25), (-0.92, 0.215)),
        mouth=0.245,
        tail=[(0.53, 0.2), (0.62, 0.05), (0.72, -0.08), (0.83, -0.18), (0.925, -0.22)],
        fore=(0.13, dict(scapula=(-0.29, 0.2), upperarm=(-0.39, 0.0), forearm=(-0.3, -0.17), hand=(-0.31, -0.45), toes=(-0.37, -0.6), end=(-0.47, -0.63))),
        hind=(0.13, dict(thigh=(0.4, 0.07), shin=(0.28, -0.16), foot=(0.5, -0.36), toes=(0.42, -0.6), end=(0.31, -0.63))),
        ear=((0.13, -0.66, 0.47), (0.16, -0.72, 0.63)),
    ),
    "corgi": dict(
        size=0.25,
        unit=0.39,
        turn=math.pi / 2,
        shape=puppy,
        marks=dict(eye_l=(0.066, -0.892, 0.565), eye_r=(-0.17, -0.905, 0.579), nose=(-0.034, -1.185, 0.555), tongue=(-0.01, -1.087, 0.344), lip_l=(0.053, -0.936, 0.346), lip_r=(-0.159, -0.957, 0.356)),
        spine=dict(pelvis=(0.85, -0.05), spine_01=(0.5, 0.0), spine_02=(0.15, -0.02), chest=(-0.15, -0.05), neck_01=(-0.45, 0.08), neck_02=(-0.55, 0.28), head=(-0.6, 0.48), nose=(-1.15, 0.5)),
        jaw=((-0.84, 0.4), (-1.1, 0.3)),
        mouth=0.345,
        rise=-0.3,
        below=0.03,
        belly=(-0.32, -0.16),
        tail=[(1.02, -0.05), (1.07, -0.12), (1.12, -0.2), (1.16, -0.28), (1.19, -0.35)],
        fore=((0.13, 0.28), dict(scapula=(-0.35, 0.0), upperarm=(-0.55, -0.3), forearm=(-0.4, -0.5), hand=(-0.41, -0.78), toes=(-0.47, -0.88), end=(-0.6, -0.93))),
        hind=((0.26, 0.34), dict(thigh=(0.85, -0.1), shin=(0.75, -0.4), foot=(0.9, -0.6), toes=(0.85, -0.86), end=(0.7, -0.94))),
        ear=((0.22, -0.6, 0.66), (0.32, -0.55, 0.92)),
    ),
}
plan = PLANS[kind]

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
body = next(o for o in bpy.data.objects if o.type == "MESH")
bpy.context.view_layer.objects.active = body
body.select_set(True)
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
bpy.ops.object.mode_set(mode="EDIT")
bpy.ops.mesh.select_all(action="SELECT")
bpy.ops.mesh.remove_doubles(threshold=1e-4)
bpy.ops.object.mode_set(mode="OBJECT")
body.name = body.data.name = kind

shape = plan.get("shape", lambda p: p)
if "unit" in plan:
    body.data.transform(Matrix.Scale(1 / plan["unit"], 4) @ Matrix.Rotation(plan["turn"], 4, "Z"))
    low, high = ([f(v.co[i] for v in body.data.vertices) for i in range(3)] for f in (min, max))
    middle = (Vector(low) + Vector(high)) / 2
    for v in body.data.vertices:
        v.co = shape(v.co - middle)
    for name, spot in plan["marks"].items():
        print("MARK", name, [round(c, 3) for c in shape(Vector(spot))])

rig = bpy.data.objects.new("rig", bpy.data.armatures.new("rig"))
bpy.context.scene.collection.objects.link(rig)
bpy.context.view_layer.objects.active = rig
bpy.ops.object.mode_set(mode="EDIT")


def shaped(p):
    return shape(Vector((p[0] + 0.078 * p[1] if "unit" in plan else p[0], p[1], p[2])))


def bone(name, head, tail, parent=None, joined=False):
    b = rig.data.edit_bones.new(name)
    b.head, b.tail = shaped(head), shaped(tail)
    b.roll = 0
    if parent:
        b.parent = rig.data.edit_bones[parent]
        b.use_connect = joined
    return name


spine = plan["spine"]
names = list(spine)
mid = lambda p: (0, *p)
root = bone("root", (0, spine["pelvis"][0], -0.2), (0, spine["pelvis"][0], 0.0))
root_deform = rig.data.edit_bones["root"]
root_deform.use_deform = False
for i, n in enumerate(names[:-1]):
    bone(n, mid(spine[n]), mid(spine[names[i + 1]]), root if i == 0 else names[i - 1], i > 0)
bone("jaw", mid(plan["jaw"][0]), mid(plan["jaw"][1]), "head")
tail = plan["tail"]
for i in range(len(tail) - 1):
    bone(f"tail_{i + 1:02d}", mid(tail[i]), mid(tail[i + 1]), "pelvis" if i == 0 else f"tail_{i:02d}", i > 0)
for side, sign in (("L", 1), ("R", -1)):
    for (wide, joints), parent in ((plan["fore"], "chest"), (plan["hind"], "pelvis")):
        keys = list(joints)
        wide = wide if isinstance(wide, float) else wide[side == "R"]
        for i, n in enumerate(keys[:-1]):
            full = {"fore": "fore_", "hind": "hind_"}["fore" if parent in ("chest",) or keys[0] == "scapula" else "hind"] + n if n == "toes" else n
            inner = 0.55 if n in ("scapula", "thigh") else 1
            parent = bone(f"{full}.{side}", (sign * wide * inner, *joints[n]), (sign * wide, *joints[keys[i + 1]]), parent, i > 0 and inner == 1 and keys[i - 1] not in ("scapula", "thigh"))
    a, b = plan["ear"]
    bone(f"ear.{side}", (sign * a[0], a[1], a[2]), (sign * b[0], b[1], b[2]), "head")
bpy.ops.object.mode_set(mode="OBJECT")

bpy.ops.object.select_all(action="DESELECT")
body.select_set(True)
rig.select_set(True)
bpy.context.view_layer.objects.active = rig
bpy.ops.object.parent_set(type="ARMATURE_AUTO")

loose = [v.index for v in body.data.vertices if not v.groups]
print("UNWEIGHTED", len(loose), "of", len(body.data.vertices))
jaw = body.vertex_groups["jaw"]
head = body.vertex_groups["head"]
hinge, chin = plan["jaw"]
if "unit" in plan:
    hinge, chin = ((p.y, p.z) for p in (shape(Vector((0, *j))) for j in plan["jaw"]))
    plan["mouth"] = shape(Vector((0, plan["jaw"][0][0], plan["mouth"]))).z
for v in body.data.vertices:
    y, z = v.co.y, v.co.z
    for g in list(v.groups):
        if body.vertex_groups[g.group].name in ("jaw",) or (g.weight < 0.02):
            body.vertex_groups[g.group].remove([v.index])
    if y < hinge[0] + 0.02 and z < plan["mouth"] + (y - hinge[0]) * plan.get("rise", 0.02) and z > chin[1] - plan.get("below", 0.2):
        k = min(1, max(0, (hinge[0] + 0.02 - y) / 0.06))
        for g in list(v.groups):
            body.vertex_groups[g.group].add([v.index], g.weight * (1 - k), "REPLACE")
        jaw.add([v.index], k, "REPLACE")
    for g in v.groups:
        n = body.vertex_groups[g.group].name
        if n.startswith("ear") and (v.co.x > 0) != n.endswith("L"):
            g.weight = 0
for i in loose:
    head.add([i], 1, "REPLACE")
if "belly" in plan:
    trunk = body.vertex_groups["spine_02"]
    limbs = {g.index for g in body.vertex_groups if g.name.split(".")[0] in ("upperarm", "forearm", "hand", "fore_toes")}
    for v in body.data.vertices:
        k = ease(v.co.y, *plan["belly"])
        freed = 0
        for g in v.groups:
            if k and g.group in limbs:
                freed += g.weight * k
                g.weight *= 1 - k
        if freed:
            trunk.add([v.index], freed, "ADD")
bpy.context.view_layer.objects.active = body
if "belly" in plan:
    bpy.ops.object.mode_set(mode="WEIGHT_PAINT")
    body.data.use_paint_mask_vertex = False
    bpy.ops.object.vertex_group_smooth(group_select_mode="ALL", factor=0.5, repeat=8)
    bpy.ops.object.mode_set(mode="OBJECT")
bpy.ops.object.vertex_group_limit_total(limit=4)
bpy.ops.object.vertex_group_normalize_all(lock_active=False)

floor = min(v.co.z for v in body.data.vertices)
rig.location.z = -floor * plan["size"]
rig.scale = (plan["size"],) * 3
bpy.ops.object.select_all(action="DESELECT")
rig.select_set(True)
body.select_set(True)
bpy.context.view_layer.objects.active = rig
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
bpy.ops.object.shade_smooth()
bpy.ops.export_scene.gltf(filepath=out, export_format="GLB", export_skins=True, export_animations=False, export_image_format="JPEG", export_jpeg_quality=92)
print("WROTE", out, [b.name for b in rig.data.bones])

if rest:
    pose = rig.pose.bones
    for n, e in {"head": (0, 0, 25), "neck_01": (20, 0, 0), "jaw": (-18, 0, 0), "tail_01": (0, 0, 35), "tail_02": (0, 0, 20), "upperarm.L": (-30, 0, 0), "forearm.L": (50, 0, 0), "thigh.L": (25, 0, 0), "ear.R": (30, 0, 0)}.items():
        pose[n].rotation_mode = "XYZ"
        pose[n].rotation_euler = [math.radians(v) for v in e]
    s = bpy.context.scene
    s.render.engine = "BLENDER_EEVEE"
    s.render.resolution_x, s.render.resolution_y = 900, 700
    w = bpy.data.worlds.new("w")
    s.world = w
    w.use_nodes = True
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    sun.data.energy = 3
    sun.rotation_euler = (0.7, 0.3, 0.5)
    s.collection.objects.link(sun)
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    s.collection.objects.link(cam)
    s.camera = cam
    cam.data.type = "ORTHO"
    cam.data.ortho_scale = 2.2 * plan["size"]
    d = Vector((1, -0.7, 0.35)).normalized()
    cam.location = Vector((0, 0, -floor * plan["size"])) + d * 5
    cam.rotation_euler = (-d).to_track_quat("-Z", "Y").to_euler()
    s.render.filepath = rest[0]
    bpy.ops.render.render(write_still=True)
