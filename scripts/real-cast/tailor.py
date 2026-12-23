"""Blender steps for cutting a garment onto a Rocketbox body: read the body, bend the garment onto it,
hang it on the body's bones, export it. The GLB is what real-actor/wardrobe's wardrobeOf reads.

All Rocketbox men share one skeleton and all the women another, so one garment fits every adult of
the sex it was cut on. Each exported object's name is its part name in dress(); `_joint` and `_weight`
vertex colours carry its bones, named in the object's `bones` property. A whole film script, tools/coat.py:

    import sys

    import bpy

    sys.path.insert(0, "<repo>/scripts/real-cast")
    import tailor

    public = sys.argv[-1]
    tailor.reset()
    body = tailor.Body(f"{public}/cast/Male_Adult_08.glb")
    made = tailor.load(f"{public}/models/coat.glb")
    coat = tailor.join([tailor.freeze(o) for o in made if o.type == "MESH"], "Greatcoat")
    for o in made:
        bpy.data.objects.remove(o)
    own = tailor.mirror({"LeftArm": (0.2, -0.05, 0.95), "LeftForeArm": (0.37, -0.06, 0.77),
                         "LeftHand": (0.52, -0.11, 0.58), "Hips": (0, -0.08, 0.52), "Neck": (0, -0.06, 1.06)})
    tailor.set_points(coat, tailor.bend_to(tailor.world_points(coat), own, body.joint))
    w = body.nearest_weights(tailor.world_points(coat), skip=("Head", "Thumb", "Index", "Middle", "Ring", "Pinky"))
    tailor.hang(coat, body.bones, tailor.relax_weights(coat, w, 8))
    tailor.export([coat], f"{public}/cast/wear/coat.glb")

The example takes every mesh in the file; pick them by name when the file also holds a person.
`own` is where the garment file's own joints are (its metres, its left side; mirror() adds the right);
look("<path>") prints the fit. Blender is not on PATH, and without --python-exit-code a failed script exits 0:

    "<Program Files>/Blender Foundation/Blender <version>/blender.exe" -b --python-exit-code 1 --python tools/coat.py -- <film>/assets/public
"""
import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.kdtree import KDTree


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def load(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path, disable_bone_shape=True)
    return [o for o in bpy.data.objects if o not in before]


def world_points(o):
    me = o.data
    p = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get("co", p)
    p = p.reshape(-1, 3)
    m = np.array(o.matrix_world)
    return p @ m[:3, :3].T + m[:3, 3]


def freeze(o):
    """The object as it looks now (rig applied), in world space, free of parents and modifiers."""
    deps = bpy.context.evaluated_depsgraph_get()
    ev = o.evaluated_get(deps)
    me = bpy.data.meshes.new_from_object(ev, preserve_all_data_layers=True, depsgraph=deps)
    me.transform(o.matrix_world)
    out = bpy.data.objects.new(o.name + " cloth", me)
    bpy.context.collection.objects.link(out)
    return out


class Body:
    """A Rocketbox person: bone joints and, for every skin point, its place and bone weights."""

    def __init__(self, path):
        objs = load(path)
        self.objects = objs
        self.rig = next(o for o in objs if o.type == "ARMATURE")
        self.joint = {b.name.split(":")[-1]: self.rig.matrix_world @ b.head for b in self.rig.pose.bones}
        self.bones = [b.name for b in self.rig.pose.bones]
        self.meshes = [o for o in objs if o.type == "MESH" and any("body" in m.name for m in o.data.materials)]
        pts, w = [], []
        for o in self.meshes:
            body = {i for i, m in enumerate(o.data.materials) if "body" in m.name}
            used = {v for f in o.data.polygons if f.material_index in body for v in f.vertices}
            deps = bpy.context.evaluated_depsgraph_get()
            at = o.evaluated_get(deps).to_mesh()
            names = [g.name for g in o.vertex_groups]
            for v in o.data.vertices:
                if v.index not in used:
                    continue
                pts.append(o.matrix_world @ at.vertices[v.index].co)
                row = np.zeros(len(self.bones))
                for g in v.groups:
                    if names[g.group] in self.bones:
                        row[self.bones.index(names[g.group])] += g.weight
                w.append(row / max(row.sum(), 1e-9))
        self.points = np.array([tuple(p) for p in pts])
        self.weights = np.array(w)

    def bone(self, short):
        return next(i for i, b in enumerate(self.bones) if b.split(":")[-1] == short)

    def nearest_weights(self, points, count=8, skip=()):
        """Weights of the closest skin, blended over a few points so seams do not tear."""
        off = [i for i, b in enumerate(self.bones) if any(s in b for s in skip)]
        table = self.weights.copy()
        table[:, off] = 0
        fine = np.flatnonzero(table.sum(1) > 0.5)
        tree = KDTree(len(fine))
        for i in fine:
            tree.insert(self.points[i], int(i))
        tree.balance()
        out = np.zeros((len(points), len(self.bones)))
        for i, p in enumerate(points):
            for _, j, d in tree.find_n(p, count):
                out[i] += table[j] / (d + 0.012) ** 2
        return out / out.sum(1, keepdims=True)

    def turn_limb(self, names, joint, matrix, moves):
        """Adds a turn about a joint to the given bones of `moves` (bone name -> 4x4 in standing space)."""
        at = Matrix.Translation(self.joint[joint])
        turn = at @ matrix.to_4x4() @ at.inverted()
        for b in self.bones:
            short = b.split(":")[-1]
            if any(short.startswith(n) for n in names):
                moves[short] = turn @ moves.get(short, Matrix.Identity(4))
        return moves

    def stack(self, moves):
        return np.array([np.array(moves.get(b.split(":")[-1], Matrix.Identity(4))) for b in self.bones])

    def remove(self):
        for o in self.objects:
            bpy.data.objects.remove(o)


def carry(points, w, stack, back=False):
    """Moves points with their bones (linear blend skinning), or undoes that move."""
    m = np.einsum("vb,bij->vij", w, stack)
    if back:
        m = np.linalg.inv(m)
    return np.einsum("vij,vj->vi", m[:, :3, :3], points) + m[:, :3, 3]


def skin_table(o, body):
    """Bone weights of an imported mesh, in the body's bone order."""
    names = [g.name for g in o.vertex_groups]
    w = np.zeros((len(o.data.vertices), len(body.bones)))
    for v in o.data.vertices:
        for g in v.groups:
            if names[g.group] in body.bones:
                w[v.index, body.bones.index(names[g.group])] += g.weight
    return w / np.maximum(w.sum(1, keepdims=True), 1e-9)


CHAINS = {
    "LeftArm": ("LeftArm", "LeftForeArm"),
    "LeftForeArm": ("LeftForeArm", "LeftHand"),
    "RightArm": ("RightArm", "RightForeArm"),
    "RightForeArm": ("RightForeArm", "RightHand"),
    "LeftUpLeg": ("LeftUpLeg", "LeftLeg"),
    "LeftLeg": ("LeftLeg", "LeftFoot"),
    "RightUpLeg": ("RightUpLeg", "RightLeg"),
    "RightLeg": ("RightLeg", "RightFoot"),
    "Trunk": ("Hips", "Neck"),
}


def mirror(joints):
    out = dict(joints)
    for k, p in joints.items():
        if k.startswith("Left"):
            out["Right" + k[4:]] = Vector((-p[0], p[1], p[2]))
    return {k: Vector(p) for k, p in out.items()}


def bend_to(points, own, target, girth=1.0, reach=0.055):
    """Moves cloth cut for joints `own` onto joints `target`: each limb turns and stretches with its bone."""
    maps, segs = [], []
    for a, b in CHAINS.values():
        if a not in own or b not in own:
            continue
        h, t = own[a], own[b]
        H, T = target[a], target[b]
        turn = (t - h).normalized().rotation_difference((T - H).normalized()).to_matrix()
        along = (t - h).normalized()
        stretch = (T - H).length / (t - h).length
        s = Matrix.Identity(3) * girth + (stretch - girth) * Matrix([[along[i] * along[j] for j in range(3)] for i in range(3)])
        maps.append((np.array(turn @ s), np.array(h), np.array(H)))
        segs.append((np.array(h), np.array(t)))
    d = []
    for h, t in segs:
        k = np.clip(((points - h) @ (t - h)) / ((t - h) @ (t - h)), 0, 1)[:, None]
        d.append(np.linalg.norm(points - (h + k * (t - h)), axis=1))
    d = np.array(d).T
    d[:, -1] *= 0.55 if "Hips" in own else 1
    w = np.exp(-((d - d.min(1, keepdims=True)) / reach) ** 2)
    w /= w.sum(1, keepdims=True)
    out = np.zeros_like(points)
    for i, (m, h, H) in enumerate(maps):
        out += w[:, i : i + 1] * ((points - h) @ m.T + H)
    return out


def set_points(o, points):
    o.data.vertices.foreach_set("co", np.asarray(points).ravel())
    o.data.update()


def seamless(o, smooth=0):
    """Welds the seams the import split, so cloth never cracks open, and rounds a coarse cut."""
    import bmesh

    bm = bmesh.new()
    bm.from_mesh(o.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    bm.to_mesh(o.data)
    bm.free()
    if smooth:
        bpy.context.view_layer.objects.active = o
        m = o.modifiers.new("round", "SUBSURF")
        m.levels = smooth
        bpy.ops.object.modifier_apply(modifier="round")
    if "custom_normal" in o.data.attributes:
        o.data.attributes.remove(o.data.attributes["custom_normal"])
    o.data.shade_smooth()


def relax_weights(o, w, rounds):
    """Lets each weight bleed into its neighbours along the cloth."""
    me = o.data
    e = np.empty(len(me.edges) * 2, dtype=np.int64)
    me.edges.foreach_get("vertices", e)
    e = e.reshape(-1, 2)
    n = np.zeros(len(me.vertices))
    np.add.at(n, e[:, 0], 1)
    np.add.at(n, e[:, 1], 1)
    for _ in range(rounds):
        s = np.zeros_like(w)
        np.add.at(s, e[:, 0], w[e[:, 1]])
        np.add.at(s, e[:, 1], w[e[:, 0]])
        w = 0.5 * w + 0.5 * s / np.maximum(n, 1)[:, None]
    return w


def hang(o, bones, w):
    """Writes the four strongest bones of each point into the vertex colours the film reads."""
    top = np.argsort(-w, axis=1)[:, :4]
    tw = np.take_along_axis(w, top, 1)
    tw /= tw.sum(1, keepdims=True)
    for name, data in (("_joint", top / 255.0), ("_weight", tw)):
        if name in o.data.attributes:
            o.data.attributes.remove(o.data.attributes[name])
        a = o.data.attributes.new(name, "FLOAT_COLOR", "POINT")
        a.data.foreach_set("color", np.asarray(data, dtype=np.float32).ravel())
    o["bones"] = ",".join(b.split(":")[-1] for b in bones)


def on_one(o, body, bone):
    w = np.zeros((len(o.data.vertices), len(body.bones)))
    w[:, body.bone(bone)] = 1
    hang(o, body.bones, w)


def join(objs, name):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    out = bpy.context.view_layer.objects.active
    out.name = name
    return out


def keep_faces(o, test):
    """Drops every face whose centre fails the test."""
    import bmesh

    bm = bmesh.new()
    bm.from_mesh(o.data)
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if not test(f.calc_center_median())], context="FACES")
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
    bm.to_mesh(o.data)
    bm.free()


def export(objs, path):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        for name in [a.name for a in o.data.attributes if a.name in ("Color", "Col")]:
            o.data.attributes.remove(o.data.attributes[name])
        o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=path, use_selection=True, export_extras=True, export_attributes=True, export_vertex_color="NONE", export_animations=False, export_skins=False, export_morph=False, export_yup=True, export_image_format="AUTO")


def look(path, views=("front", "side", "back"), size=(700, 1000), target=(0, 0, 0.95), span=2.1):
    """A quick contact print of the fit."""
    s = bpy.context.scene
    s.render.engine = "BLENDER_WORKBENCH"
    s.display.shading.light = "STUDIO"
    s.display.shading.color_type = "TEXTURE"
    s.display.shading.show_cavity = True
    s.display.shading.show_shadows = True
    s.render.resolution_x, s.render.resolution_y = size
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    s.collection.objects.link(cam)
    cam.data.type = "ORTHO"
    cam.data.ortho_scale = span
    s.camera = cam
    ways = {"front": (0, -4, 0), "side": (4, 0, 0), "back": (0, 4, 0), "top": (0, -0.01, 4), "three": (2.6, -3, 0.9), "low": (2, -3, 0.4)}
    for v in views:
        at = Vector(target) + Vector(ways[v])
        cam.location = at
        cam.rotation_euler = (Vector(target) - at).to_track_quat("-Z", "Y").to_euler()
        s.render.filepath = f"{path}_{v}.png"
        bpy.ops.render.render(write_still=True)
