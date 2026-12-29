"""Lets the airport's soft things fall into shape with Blender's cloth simulation: pillows, bunk blankets,
hi-vis vests on a hook and over a bench. One GLB, one node per thing, standing where its maker says.
blender -b --python-exit-code 1 --python soft-goods.py -- <models/soft-goods.glb> <folder for preview pictures>"""
import math
import os
import sys

import bmesh
import bpy
import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../../scripts/real-cast"))
import tailor

out, pictures = sys.argv[sys.argv.index("--") + 1:][:2]
os.makedirs(pictures, exist_ok=True)
rng = np.random.default_rng(7)
SLOTS = {"cloth": (0.75, 0.74, 0.7, 1), "band": (0.35, 0.36, 0.37, 1)}


def slot(name):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.diffuse_color = SLOTS[name]
    return m


def mesh(name, points, faces, flat, bands=()):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(p) for p in points], [], faces)
    uv = me.uv_layers.new(name="UVMap")
    for loop in me.loops:
        uv.data[loop.index].uv = flat[loop.vertex_index]
    me.materials.append(slot("cloth"))
    if bands:
        me.materials.append(slot("band"))
        for i in bands:
            me.polygons[i].material_index = 1
    o = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(o)
    return o


def sheet(rows, cols, start=0):
    at = lambda j, i: start + j * (cols + 1) + i
    return [(at(j, i), at(j, i + 1), at(j + 1, i + 1), at(j + 1, i)) for j in range(rows) for i in range(cols)]


def weld(o):
    b = bmesh.new()
    b.from_mesh(o.data)
    bmesh.ops.remove_doubles(b, verts=b.verts, dist=5e-4)
    bmesh.ops.recalc_face_normals(b, faces=b.faces)
    b.to_mesh(o.data)
    b.free()


def slab(size, at, friction=8):
    bpy.ops.mesh.primitive_cube_add(size=1, location=at)
    o = bpy.context.object
    o.scale = size
    c = o.modifiers.new("solid", "COLLISION")
    o.collision.thickness_outer = 0.003
    o.collision.cloth_friction = friction
    return o


def settle(o, frames, solids, mass=0.25, tension=15, bend=0.4, gap=0.004, pins=None, flat=None, volume=None, pressure=0):
    m = o.modifiers.new("cloth", "CLOTH")
    s, c = m.settings, m.collision_settings
    s.quality = 10
    s.mass = mass
    s.tension_stiffness = s.compression_stiffness = tension
    s.shear_stiffness = tension / 3
    s.bending_stiffness = bend
    s.tension_damping = s.compression_damping = s.shear_damping = 5
    s.air_damping = 2
    c.collision_quality = 4
    c.distance_min = gap
    c.use_self_collision = True
    c.self_distance_min = gap
    c.self_friction = 5
    if pins is not None:
        g = o.vertex_groups.new(name="pin")
        g.add([int(i) for i in pins], 1, "ADD")
        s.vertex_group_mass = "pin"
    if flat is not None:
        o.shape_key_add(name="start")
        key = o.shape_key_add(name="flat")
        for i, p in enumerate(flat):
            key.data[i].co = p
        key.value = 0
        s.rest_shape_key = key
    if volume:
        s.use_pressure = True
        s.uniform_pressure_force = pressure
        s.use_pressure_volume = True
        s.target_volume = volume
    m.point_cache.frame_start, m.point_cache.frame_end = 1, frames
    scene = bpy.context.scene
    scene.frame_start, scene.frame_end = 1, frames
    for f in range(1, frames + 1):
        scene.frame_set(f)
    return finished(o, solids)


def finished(o, solids, thick=None):
    graph = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(o.evaluated_get(graph), preserve_all_data_layers=True, depsgraph=graph)
    name = o.name
    for d in [o, *solids]:
        bpy.data.objects.remove(d)
    me.name = name
    new = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(new)
    me.shade_smooth()
    p = np.array([v.co for v in me.vertices])
    if not np.isfinite(p).all() or np.ptp(p, axis=0).max() > 3:
        raise SystemExit(f"{name}: the cloth flew apart, {np.ptp(p, axis=0)}")
    print(name, "size", np.round(np.ptp(p, axis=0), 3), "faces", len(me.polygons))
    return new


def thicken(o, depth):
    m = o.modifiers.new("thick", "SOLIDIFY")
    m.thickness = depth
    m.offset = 0
    m.use_even_offset = False
    return finished(o, [])


def pillow(name, w, d, high, dent=0.0):
    def blow(pressure):
        rows, cols = 26, 42
        points, flat = [], []
        for side in (1, -1):
            for j in range(rows + 1):
                for i in range(cols + 1):
                    x, y = (i / cols - 0.5) * w, (j / rows - 0.5) * d
                    rim = i in (0, cols) or j in (0, rows)
                    points.append((x, y, 0.03 + (0 if rim else side * 0.004)))
                    flat.append((x + (0 if side > 0 else w), y))
        n = (rows + 1) * (cols + 1)
        o = mesh(name, points, sheet(rows, cols) + [f[::-1] for f in sheet(rows, cols, n)], flat)
        weld(o)
        return settle(o, 90, [slab((2, 2, 0.2), (0, 0, -0.1))], mass=0.3, tension=25, bend=0.25, volume=w * d * high * 0.6, pressure=pressure)

    best = None
    lo, hi = 0.5, 60.0
    for _ in range(7):
        mid = math.sqrt(lo * hi)
        o = blow(mid)
        got = max(v.co.z for v in o.data.vertices)
        print(name, "pressure", round(mid, 2), "height", round(got, 3))
        if best is None or abs(got - high) < best[1]:
            if best:
                bpy.data.objects.remove(best[0])
            best = (o, abs(got - high))
        else:
            bpy.data.objects.remove(o)
        if abs(got - high) < 0.006:
            break
        lo, hi = (mid, hi) if got < high else (lo, mid)
    o = best[0]
    o.name = o.data.name = name
    for v in o.data.vertices:
        top = max(0.0, v.co.z / high)
        r = math.hypot(v.co.x / 0.15, (v.co.y + 0.02) / 0.11)
        v.co.z -= dent * top * math.exp(-r * r) * (1 + 0.12 * math.sin(v.co.x * 60 + v.co.y * 35))
    return o


def noise(x, y, n, k):
    z = np.zeros_like(x)
    for _ in range(n):
        a, f, p = rng.uniform(0, math.tau), rng.uniform(0.6, 1.6) * k, rng.uniform(0, math.tau)
        z += np.sin((x * math.cos(a) + y * math.sin(a)) * f + p)
    return z / n


def blanket(name, w, d, turned):
    rows, cols = round(d / 0.021), round(w / 0.021)
    x, y = np.meshgrid(np.linspace(-w / 2, w / 2, cols + 1), np.linspace(-d / 2, d / 2, rows + 1))
    flat = np.stack([x, y, np.zeros_like(x)], -1).reshape(-1, 3)
    sx, sy = 0.9 * x + 0.03 * noise(x, y, 5, 9), 0.9 * y + 0.03 * noise(x, y, 5, 9)
    z = 0.1 + 0.05 * noise(x, y, 7, 14)
    edge = 0.9 * d / 2 - turned + 0.08 * x
    over = sy > edge
    sy, z = np.where(over, 2 * edge - sy, sy), np.where(over, z + 0.07, z)
    o = mesh(name, np.stack([sx, sy, z], -1).reshape(-1, 3), sheet(rows, cols), flat[:, :2])
    return thicken(settle(o, 130, [slab((3, 3, 0.2), (0, 0, -0.1), 20)], mass=0.4, bend=1.2, gap=0.006, flat=flat), 0.007)


def folded(name, w, d, layers):
    step, lift = 0.021, 0.02
    path = []
    for n in range(layers):
        ys = np.arange(-d / 2 + lift / 2, d / 2 - lift / 2 + 1e-6, step)
        path += [(y, 0.012 + n * lift) for y in (ys if n % 2 == 0 else ys[::-1])]
        if n + 1 < layers:
            s = 1 if n % 2 == 0 else -1
            path += [(s * (d / 2 - lift / 2 + lift / 2 * math.sin(a)), 0.012 + n * lift + lift / 2 * (1 - math.cos(a))) for a in (math.pi / 4, math.pi / 2, 3 * math.pi / 4)]
    path = np.array(path)
    run = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(path, axis=0).T))])
    cols = round(w / 0.03)
    points, flat = [], []
    for (y, z), u in zip(path, run):
        for i in range(cols + 1):
            x = (i / cols - 0.5) * w
            points.append((x + 0.004 * math.sin(u * 9), y + 0.006 * math.sin(x * 7 + z * 90), z + 0.003 * math.sin(x * 19 + u * 11)))
            flat.append((x, u))
    o = mesh(name, points, sheet(len(path) - 1, cols), flat)
    return thicken(settle(o, 70, [slab((3, 3, 0.2), (0, 0, -0.1), 20)], mass=0.4, bend=2, gap=0.007), 0.007)


LONG, ROWS, HALF, NECK = 0.68, 46, 13, 0.085
BANDS = [(7, 10), (14, 17)]


def cut(name, place):
    """The vest: a back and two fronts, joined at the sides and the shoulders."""
    arm = 0.42

    def outer(y):
        t = min(1.0, max(0.0, (y - arm) / 0.1))
        return 0.3 - 0.085 * t * t * (3 - 2 * t)

    def out_of_plane(y, x, xo):
        if y >= LONG - 1e-6:
            return 0.0
        hole = 0.03 * math.sin(math.pi * (y - arm) / (LONG - arm)) if y > arm else 0.0
        return hole + 0.035 * max(0.0, 1 - (x / xo) ** 2) * min(1, (LONG - y) / 0.1)

    points, flat, faces, bands = [], [], [], []

    def panel(columns, side, shift):
        start = len(points)
        n = None
        for j in range(ROWS + 1):
            y = LONG * j / ROWS
            xs = columns(y)
            n = len(xs) - 1
            for x in xs:
                points.append((x, side * out_of_plane(y, x, outer(y)), y))
                flat.append((x + shift, y))
        for j in range(ROWS):
            for f in range(n):
                a = start + j * (n + 1) + f
                quad = (a, a + 1, a + n + 2, a + n + 1)
                if any(lo <= j < hi for lo, hi in BANDS):
                    bands.append(len(faces))
                faces.append(quad if side < 0 else quad[::-1])

    def back(y):
        xo = outer(y)
        limb = np.linspace(NECK, xo, HALF + 1)
        return np.concatenate([-limb[::-1], np.linspace(-NECK, NECK, 9)[1:-1], limb])

    def front(s):
        def columns(y):
            v = max(0.0, (y - 0.4) / (LONG - 0.4))
            xi = max(0.005, NECK * v)
            line = s * np.linspace(xi, outer(y), HALF + 1)
            return line if s > 0 else line[::-1]
        return columns

    panel(back, 1, 0)
    panel(front(1), -1, 1)
    panel(front(-1), -1, 1)
    o = mesh(name, [place(p) for p in points], faces, flat, bands)
    weld(o)
    return o


def hung(name, lean, wide):
    """On a hook at the origin, the wall behind it at y = 0.07."""
    o = cut(name, lambda p: (p[0] + lean * (p[2] - LONG), p[1] - 0.045, p[2] - LONG))
    pins = [v.index for v in o.data.vertices if v.co.z > -0.012 and abs(v.co.x - lean * v.co.z) < wide and v.co.y > -0.047]
    print(name, "pins", len(pins))
    return thicken(settle(o, 170, [slab((2, 0.2, 2), (0, 0.17, -0.5), 4)], bend=0.25, pins=pins), 0.0016)


def over_bench(name):
    """Thrown over a bench 0.34 deep whose top is z = 0 and whose front edge is y = -0.17."""
    turn = math.radians(12)
    def place(p):
        x, y = p[0] * 0.92, p[2] - 0.36
        return (x * math.cos(turn) - y * math.sin(turn), x * math.sin(turn) + y * math.cos(turn) - 0.05, 0.09 + p[1] + 0.02 * math.sin(p[0] * 23 + p[2] * 15))
    o = cut(name, place)
    solids = [slab((3.4, 0.34, 0.03), (0, 0, -0.015), 12), slab((4, 4, 0.2), (0, 0, -0.55), 12)]
    return thicken(settle(o, 150, solids, bend=0.25), 0.0016)


tailor.reset()
made = [
    pillow("pillow", 0.68, 0.45, 0.125),
    pillow("pillow_slept", 0.68, 0.45, 0.115, 0.045),
    blanket("blanket", 1.42, 1.5, 0.3),
    folded("blanket_folded", 1.36, 0.42, 4),
    hung("vest_hung", 0.0, 0.03),
    hung("vest_hung_askew", 0.12, 0.022),
    over_bench("vest_bench"),
]
for o in made:
    for other in made:
        other.hide_render = other is not o
    p = np.array([v.co for v in o.data.vertices])
    centre, size = (p.min(0) + p.max(0)) / 2, float(np.ptp(p, axis=0).max())
    tailor.look(os.path.join(pictures, o.name), views=("three", "front"), size=(800, 800), target=tuple(centre), span=size * 1.35)
tailor.export(made, out)
print("wrote", out, os.path.getsize(out))
