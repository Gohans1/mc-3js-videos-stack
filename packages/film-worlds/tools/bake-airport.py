"""Bakes one packed airport area in Cycles. Called by bake-airport.mjs:
blender -b --factory-startup -P bake-airport.py -- job.json"""
import json, os, struct, sys, time

import bpy
import numpy as np
from mathutils import Vector

job = json.load(open(sys.argv[sys.argv.index("--") + 1], encoding="utf-8"))
raw = open(job["scene"], "rb").read()
length = struct.unpack_from("<I", raw, 0)[0]
meshes = json.loads(raw[4:4 + length])["meshes"]
corners = np.fromfile(job["corners"], np.float32).reshape(-1, 2)
at = 4 + length
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)


def take(kind, count):
    global at
    a = np.frombuffer(raw, kind, count, at)
    at += count * 4
    return a


def turn(a):
    a = a.reshape(-1, 3)
    return np.stack([a[:, 0], -a[:, 2], a[:, 1]], 1).astype(np.float32)


groups = {"target": [], "lamp": [], "occluder": []}
for m in meshes:
    p, n, c = turn(take(np.float32, m["vertices"] * 3)), turn(take(np.float32, m["vertices"] * 3)), take(np.float32, m["vertices"] * 3).reshape(-1, 3)
    i = take(np.uint32, m["triangles"] * 3).astype(np.int64)
    if m["role"] == "lamp":
        c = c * m["radiance"]
        if m["picture"]:
            c = c * job["screens"]
        if m["name"].startswith("mood"):
            c = c * np.array(job.get("mood", (1, 1, 1)), np.float32)
        if m["name"].startswith("wash"):
            c = c * np.array(job.get("wash", (1, 1, 1)), np.float32)
        if job.get("lampsOff") and m["name"].startswith(("mood", "wash", "room")):
            c = c * 0
    groups[m["role"]].append((p, n, c, i))


def material(name, lamp):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    t = mat.node_tree
    t.nodes.clear()
    out = t.nodes.new("ShaderNodeOutputMaterial")
    colour = t.nodes.new("ShaderNodeAttribute")
    colour.attribute_name = "tint"
    shader = t.nodes.new("ShaderNodeEmission" if lamp else "ShaderNodeBsdfDiffuse")
    t.links.new(colour.outputs["Color"], shader.inputs["Color"])
    t.links.new(shader.outputs[0], out.inputs["Surface"])
    return mat


def make(role):
    if not groups[role]:
        return None
    base = np.cumsum([0] + [len(g[0]) for g in groups[role]])
    p, n, c = (np.concatenate([g[k] for g in groups[role]]) for k in range(3))
    i = np.concatenate([g[3] + b for g, b in zip(groups[role], base)])
    mesh = bpy.data.meshes.new(role)
    tris = len(i) // 3
    mesh.vertices.add(len(p))
    mesh.vertices.foreach_set("co", p.ravel())
    mesh.loops.add(len(i))
    mesh.loops.foreach_set("vertex_index", i.astype(np.int32))
    mesh.polygons.add(tris)
    mesh.polygons.foreach_set("loop_start", np.arange(0, len(i), 3, dtype=np.int32))
    mesh.polygons.foreach_set("use_smooth", np.ones(tris, bool))
    mesh.update(calc_edges=True)
    if role == "target":
        mesh.normals_split_custom_set(n[i])
        uv = mesh.uv_layers.new(name="light")
        uv.data.foreach_set("uv", corners.ravel())
    tint = mesh.attributes.new("tint", "FLOAT_COLOR", "POINT")
    tint.data.foreach_set("color", np.concatenate([np.minimum(c, 0.85) if role != "lamp" else c, np.ones((len(c), 1), np.float32)], 1).ravel())
    o = bpy.data.objects.new(role, mesh)
    bpy.context.collection.objects.link(o)
    mesh.materials.append(material(role, role == "lamp"))
    return o


target = make("target")
lamps = make("lamp")
make("occluder")

scene = bpy.context.scene
scene.render.engine = "CYCLES"
prefs = bpy.context.preferences.addons["cycles"].preferences
prefs.compute_device_type = "OPTIX"
prefs.get_devices()
for d in prefs.devices:
    d.use = d.type == "OPTIX"
scene.cycles.device = "GPU"
PASS = 256
scene.render.use_persistent_data = True
scene.cycles.max_bounces = scene.cycles.diffuse_bounces = 6
scene.cycles.sample_clamp_indirect = 8

world = bpy.data.worlds.new("sky")
scene.world = world
world.use_nodes = True
t = world.node_tree
if job.get("sky"):
    env = t.nodes.new("ShaderNodeTexEnvironment")
    env.image = bpy.data.images.load(job["sky"]["file"])
    where = t.nodes.new("ShaderNodeTexCoord")
    t.links.new(where.outputs["Generated"], env.inputs["Vector"])
    t.links.new(env.outputs["Color"], t.nodes["Background"].inputs["Color"])
    t.nodes["Background"].inputs["Strength"].default_value = job["sky"].get("strength", 1)
else:
    t.nodes["Background"].inputs["Color"].default_value = (*job.get("ambient", (0, 0, 0)), 1)
suns = []


def shine(lamp, towards, at=(0, 0, 0)):
    """Adds a light looking along -towards (three.js axes)."""
    o = bpy.data.objects.new(lamp.name, lamp)
    x, y, z = towards
    o.rotation_euler = Vector((x, -z, y)).to_track_quat("Z", "Y").to_euler()
    o.location = (at[0], -at[2], at[1])
    bpy.context.collection.objects.link(o)
    suns.append(o)


if job.get("sun"):
    s = job["sun"]
    lamp = bpy.data.lights.new("sun", "SUN")
    lamp.energy, lamp.color, lamp.angle = s["irradiance"], s["colour"], 0.0093
    shine(lamp, s["to"])
for s in job.get("spots", []):
    lamp = bpy.data.lights.new("spot", "SPOT")
    lamp.energy, lamp.color, lamp.spot_size, lamp.spot_blend, lamp.shadow_soft_size = 4 * np.pi * s["candela"], s["colour"], 2 * s["angle"], 0.6, s.get("soft", 0.2 if s.get("shadow", True) else 0.015)
    shine(lamp, [a - b for a, b in zip(s["at"], s["to"])], s["at"])

size = job["size"]
image = bpy.data.images.new("light", size, size, float_buffer=True, alpha=False)
image.colorspace_settings.name = "Non-Color"
nodes = target.data.materials[0].node_tree.nodes
slot = nodes.new("ShaderNodeTexImage")
slot.image = image
nodes.active = slot
for o in bpy.data.objects:
    o.select_set(o is target)
bpy.context.view_layer.objects.active = target
scene.render.bake.margin = 2
scene.render.bake.margin_type = "EXTEND"
started = time.time()


def gather(name, light):
    """Bakes at most PASS samples at a time and keeps their mean on disk, so an interrupted bake goes on where it was."""
    kept = f'{job["kept"]}.{name}.npy'
    mean, done = np.zeros((size * size, 3), np.float32), 0
    if os.path.exists(kept):
        with open(kept, "rb") as f:
            done, mean = int(np.load(f)), np.load(f)
        print(f"{name}: goes on after {done} samples", flush=True)
    pixels = np.empty(size * size * 4, np.float32)
    while done < job["samples"]:
        scene.cycles.samples = n = min(PASS, job["samples"] - done)
        scene.cycles.seed = done
        bpy.ops.object.bake(type="DIFFUSE", pass_filter=light, use_clear=True)
        image.pixels.foreach_get(pixels)
        done += n
        mean += (pixels.reshape(-1, 4)[:, :3] - mean) * (n / done)
        print(f"{name}: {done} samples after {time.time() - started:.0f} s", flush=True)
        with open(kept + ".new", "wb") as f:
            np.save(f, done)
            np.save(f, mean)
        os.replace(kept + ".new", kept)
    return mean


for o in suns:
    o.hide_render = True
raw = gather("still", {"DIRECT", "INDIRECT"})
if suns:
    for o in suns:
        o.hide_render = False
    if lamps:
        lamps.hide_render = True
    t.nodes["Background"].inputs["Strength"].default_value = 0
    raw += gather("bounce", {"INDIRECT"})
image.pixels.foreach_set(np.concatenate([raw, np.ones((len(raw), 1), np.float32)], 1).ravel())
image.update()

charts = np.fromfile(job["corners"] + ".owner", np.uint32)
mark = target.data.color_attributes.new("chart", "FLOAT_COLOR", "CORNER")
code = np.stack([(charts >> 12 & 63) / 63, (charts >> 6 & 63) / 63, (charts & 63) / 63, np.ones(len(charts))], 1).astype(np.float32)
mark.data.foreach_set("color", np.repeat(code, 3, 0).ravel())


def guide(name):
    im = bpy.data.images.new(name, size, size, float_buffer=True, alpha=False)
    im.colorspace_settings.name = "Non-Color"
    slot.image = im
    return im


scene.cycles.samples = 4
tree = target.data.materials[0].node_tree
lit = tree.nodes.new("ShaderNodeEmission")
which = tree.nodes.new("ShaderNodeAttribute")
which.attribute_name = "chart"
tree.links.new(which.outputs["Color"], lit.inputs["Color"])
normal = guide("normal")
bpy.ops.object.bake(type="NORMAL", normal_space="OBJECT", use_clear=True)
tree.links.new(lit.outputs[0], next(n for n in tree.nodes if n.type == "OUTPUT_MATERIAL").inputs["Surface"])
albedo = guide("albedo")
bpy.ops.object.bake(type="EMIT", use_clear=True)
code = np.empty(size * size * 4, np.float32)
albedo.pixels.foreach_get(code)
code = np.rint(code.reshape(-1, 4)[:, :3] * 63).astype(np.int32)
owner = (code[:, 0] << 12) | (code[:, 1] << 6) | code[:, 2]
paint = np.random.default_rng(1).uniform(0.15, 1, (1 << 18, 4)).astype(np.float32)
paint[:, 3] = 1
albedo.pixels.foreach_set(paint[owner].ravel())
albedo.update()
print(f"baked in {time.time() - started:.0f} s", flush=True)

for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)
scene.use_nodes = True
n = scene.node_tree
n.nodes.clear()
picture = n.nodes.new("CompositorNodeImage")
picture.image = image
clean = n.nodes.new("CompositorNodeDenoise")
clean.use_hdr = True
clean.prefilter = "NONE"
out = n.nodes.new("CompositorNodeComposite")
n.links.new(picture.outputs["Image"], clean.inputs["Image"])
for im, socket in ((albedo, "Albedo"), (normal, "Normal")):
    from_image = n.nodes.new("CompositorNodeImage")
    from_image.image = im
    n.links.new(from_image.outputs["Image"], clean.inputs[socket])
n.links.new(clean.outputs["Image"], out.inputs["Image"])
camera = bpy.data.objects.new("camera", bpy.data.cameras.new("camera"))
bpy.context.collection.objects.link(camera)
scene.camera = camera
scene.cycles.samples = 1
r = scene.render
r.resolution_x = r.resolution_y = size
r.resolution_percentage = 100
scene.view_settings.view_transform = "Raw"
r.image_settings.file_format = "OPEN_EXR"
r.image_settings.color_mode = "RGB"
r.image_settings.color_depth = "16"
r.image_settings.exr_codec = "ZIP"
r.filepath = job["report"] + ".exr"
bpy.ops.render.render(write_still=True)

SMALL = 600
loaded = bpy.data.images.load(r.filepath)
loaded.colorspace_settings.name = "Non-Color"
light = np.empty(size * size * loaded.channels, np.float32)
loaded.pixels.foreach_get(light)
light = light.reshape(size * size, -1)[:, :3].copy()
small = np.flatnonzero((np.bincount(owner, minlength=1 << 18) < SMALL)[owner])
beside = [d for d in (-size - 1, -size, -size + 1, -1, 1, size - 1, size, size + 1)]
near = np.stack([np.clip(small + d, 0, size * size - 1) for d in beside], 1)
near = np.where(owner[near] == owner[small][:, None], near, small[:, None])


def even(a):
    a[small] = (a[small] + sum(a[near[:, i]] for i in range(8))) / 9


for _ in range(24):
    even(raw)
light[small] = raw[small]

seams = np.fromfile(job["corners"] + ".seams", np.float32).reshape(-1, 4, 2) * size - 0.5
count = np.ceil(np.maximum(np.linalg.norm(seams[:, 2] - seams[:, 0], axis=1), np.linalg.norm(seams[:, 3] - seams[:, 1], axis=1)) * 2).astype(int) + 1
which = np.repeat(np.arange(len(seams)), count)
along = ((np.arange(len(which)) - np.repeat(np.cumsum(count) - count, count)) / np.maximum(count[which] - 1, 1))[:, None]


def corner(at):
    low = np.floor(at).astype(np.int64)
    part = at - low
    for x in (0, 1):
        for y in (0, 1):
            spot = np.clip(low[:, 1] + y, 0, size - 1) * size + np.clip(low[:, 0] + x, 0, size - 1)
            yield spot, (np.abs(1 - x - part[:, 0]) * np.abs(1 - y - part[:, 1])).astype(np.float32)


sides = [list(corner(seams[which, s] * (1 - along) + seams[which, s + 2] * along)) for s in (0, 1)]
met = np.unique(np.concatenate([spot for side in sides for spot, _ in side]))
sides = [[(np.searchsorted(met, spot), w) for spot, w in side] for side in sides]
weight = sum(np.bincount(spot, w, len(met)) for side in sides for spot, w in side)
for lap in range(4):
    here = light[met]
    middle = sum(here[spot] * w[:, None] for side in sides for spot, w in side) / 2
    pull = np.stack([sum(np.bincount(spot, w * middle[:, k], len(met)) for side in sides for spot, w in side) for k in range(3)], 1) / np.maximum(weight, 1e-6)[:, None]
    light[met] = here + (pull - here) * np.minimum(1, weight * 2)[:, None]
    if lap < 3:
        for _ in range(4):
            even(light)
final = bpy.data.images.new("final", size, size, float_buffer=True, alpha=False)
final.colorspace_settings.name = "Non-Color"
final.pixels.foreach_set(np.concatenate([light, np.ones((len(light), 1), np.float32)], 1).ravel())
r.image_settings.exr_codec = "DWAA"
final.save_render(job["out"], scene=scene)
print(f"{len(small) / (size * size):.0%} of the map in small charts, done after {time.time() - started:.0f} s", flush=True)
light = light @ np.array([0.2126, 0.7152, 0.0722], np.float32)
inside = np.fromfile(job["corners"] + ".inside", np.uint8)
used = light[(light > 1e-4) & (inside[np.minimum(owner, len(inside) - 1)] > 0)]
json.dump({"mean": float(used.mean()) if len(used) else 1.0, "p95": float(np.percentile(used, 95)) if len(used) else 1.0}, open(job["report"], "w"))
