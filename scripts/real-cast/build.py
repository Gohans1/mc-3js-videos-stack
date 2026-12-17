import importlib
import json
import math
import re
import sys

import bmesh
import bpy
from mathutils import Matrix
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree

MPFB = "bl_ext.user_default.mpfb"
CUTOUT_SUBDIRS = {"hair", "eyebrows", "eyelashes", "eyes"}


def service(module, name):
    return getattr(importlib.import_module(f"{MPFB}.services.{module}"), name)


HumanService = service("humanservice", "HumanService")
TargetService = service("targetservice", "TargetService")
AssetService = service("assetservice", "AssetService")
ExportService = service("exportservice", "ExportService")
FaceService = service("faceservice", "FaceService")
ObjectService = service("objectservice", "ObjectService")


def asset(subdir, name, ext):
    path = AssetService.find_asset_absolute_path(f"{name}.{ext}", asset_subdir=subdir)
    if path is None:
        raise SystemExit(f"CAST_MISSING {subdir}/{name}")
    return path


def header_of(path):
    found = {"author": "unknown", "license": "unknown"}
    with open(path, encoding="utf8", errors="replace") as header:
        for line in header:
            if not line.startswith("#"):
                break
            if "explicitly released as CC0" in line:
                found["license"] = "CC0"
            trimmed = line[1:].strip()
            key, _, value = trimmed.partition(" ")
            key = key.rstrip(":")
            value = value.strip()
            if key in found:
                if value:
                    found[key] = value
            else:
                cc0_by = re.match(r"^(.+?)\s+-\s+CC0$", trimmed, re.IGNORECASE)
                if cc0_by:
                    if found["author"] == "unknown":
                        found["author"] = cc0_by.group(1).strip()
                    if found["license"] == "unknown":
                        found["license"] = "CC0"
    return found


def opaque_except(cutouts):
    for mat in bpy.data.materials:
        if not mat.use_nodes or mat in cutouts:
            continue
        for node in mat.node_tree.nodes:
            if node.type == "BSDF_PRINCIPLED":
                for link in list(node.inputs["Alpha"].links):
                    mat.node_tree.links.remove(link)
                node.inputs["Alpha"].default_value = 1.0


def cap_textures(skin_px=2048, other_px=1024):
    skin = {
        node.image
        for mat in bpy.data.materials
        if mat.use_nodes and mat.name.endswith(".body")
        for node in mat.node_tree.nodes
        if node.type == "TEX_IMAGE" and node.image
    }
    for image in bpy.data.images:
        w, h = image.size
        limit = skin_px if image in skin else other_px
        if max(w, h) > limit:
            k = limit / max(w, h)
            image.scale(max(1, round(w * k)), max(1, round(h * k)))


def world_shell(obj, graph):
    evaluated = obj.evaluated_get(graph)
    shell = bmesh.new()
    shell.from_mesh(evaluated.to_mesh())
    evaluated.to_mesh_clear()
    shell.transform(obj.matrix_world)
    rim_points = [v.co.copy() for v in shell.verts if any(e.is_boundary for e in v.link_edges)]
    rim = KDTree(len(rim_points))
    for i, co in enumerate(rim_points):
        rim.insert(co, i)
    rim.balance()
    tree = BVHTree.FromBMesh(shell)
    shell.free()
    return tree, rim if rim_points else None


def sight_lines(normal, tilt=0.9, count=6):
    side = normal.orthogonal().normalized()
    return [normal] + [
        (normal * math.cos(tilt) + (Matrix.Rotation(2 * math.pi * k / count, 3, normal) @ side) * math.sin(tilt)).normalized()
        for k in range(count)
    ]


def covered_skin(body, shells, start=0.002, reach=0.25):
    """Hide skin only where garments block all sightlines (proximity alone cuts away a neck behind a lowered hood)."""
    to_world = body.matrix_world
    turn = to_world.to_3x3()
    hidden = set()
    for v in body.data.vertices:
        normal = (turn @ v.normal).normalized()
        at = to_world @ v.co + normal * start
        if all(any(tree.ray_cast(at, d, reach)[0] is not None for tree, _ in shells) for d in sight_lines(normal)):
            hidden.add(v.index)
    return hidden


def tuck_garment(inner, shells, reach, gap, hem, edge):
    to_world = inner.matrix_world
    to_local = to_world.inverted()
    hidden = set()
    for v in inner.data.vertices:
        at = to_world @ v.co
        for tree, rim in shells:
            loc, normal, _, _ = tree.find_nearest(at, reach)
            if loc is None:
                continue
            from_hem = rim.find(loc)[2] if rim else hem
            if from_hem < edge:
                continue
            if (at - loc).dot(normal) > -gap:
                at = loc - normal * gap
                v.co = to_local @ at
            if from_hem >= hem:
                hidden.add(v.index)
    return hidden


def tuck_inner_layers(body, garments, reach=0.06, gap=0.008, hem=0.04, edge=0.01):
    graph = bpy.context.evaluated_depsgraph_get()
    layers = [body, *garments]
    for i, inner in enumerate(layers[:-1]):
        shells = [world_shell(outer, graph) for outer in layers[i + 1 :]]
        hidden = covered_skin(body, shells) if inner is body else tuck_garment(inner, shells, reach, gap, hem, edge)
        covered = bmesh.new()
        covered.from_mesh(inner.data)
        bmesh.ops.delete(
            covered,
            geom=[f for f in covered.faces if all(v.index in hidden for v in f.verts)],
            context="FACES_ONLY",
        )
        covered.to_mesh(inner.data)
        covered.free()


def shape_body(body, targets):
    for name, weight in targets.items():
        path = TargetService.target_full_path(name)
        if path is None:
            raise SystemExit(f"CAST_MISSING targets/{name}")
        key = TargetService.load_target(body, path, weight=0.0, name=name)
        key.slider_max = max(1.0, weight)
        key.value = weight


def split_face_body(basemesh, root):
    """Split Human.body into a morph-bearing face mesh and a 0-morph static body mesh.

    Eliminates Three.js WebGLMorphtargets >16384 width-wrap 2x VRAM penalty (-80.4% morph VRAM)
    while preserving exact unsplit vertex normals across the seam.
    """
    if basemesh is None or basemesh.type != "MESH":
        return
    keys = basemesh.data.shape_keys
    if keys is None or len(keys.key_blocks) <= 1:
        return

    basis = keys.key_blocks[0].data
    vert_count = len(basemesh.data.vertices)
    moved_verts = set()
    zero_blocks = []
    for block in list(keys.key_blocks)[1:]:
        block_moved = False
        data = block.data
        for i in range(vert_count):
            if (data[i].co - basis[i].co).length_squared > 1e-10:
                moved_verts.add(i)
                block_moved = True
        if not block_moved:
            zero_blocks.append(block)
    for block in zero_blocks:
        basemesh.shape_key_remove(block)

    if not moved_verts or len(moved_verts) >= vert_count:
        return

    face_polys = {
        p.index for p in basemesh.data.polygons if any(vi in moved_verts for vi in p.vertices)
    }
    total_polys = len(basemesh.data.polygons)
    if not face_polys or len(face_polys) >= total_polys:
        return

    orig_normals = [tuple(v.normal) for v in basemesh.data.vertices]

    static_obj = basemesh.copy()
    static_obj.data = basemesh.data.copy()
    static_obj.name = f"{basemesh.name}_static"
    for col in basemesh.users_collection:
        col.objects.link(static_obj)
    static_obj.parent = basemesh.parent
    static_obj.matrix_parent_inverse = basemesh.matrix_parent_inverse.copy()
    static_obj.shape_key_clear()

    def prune_mesh_faces(mesh_data, drop_poly_indices):
        bm = bmesh.new()
        bm.from_mesh(mesh_data)
        orig_layer = bm.verts.layers.int.new("orig_idx")
        for i, v in enumerate(bm.verts):
            v[orig_layer] = i
        bm.faces.ensure_lookup_table()
        drop_faces = [bm.faces[idx] for idx in drop_poly_indices if idx < len(bm.faces)]
        bmesh.ops.delete(bm, geom=drop_faces, context="FACES_ONLY")
        loose_verts = [v for v in bm.verts if not v.link_faces]
        if loose_verts:
            bmesh.ops.delete(bm, geom=loose_verts, context="VERTS")
        bm.verts.ensure_lookup_table()
        kept_normals = [orig_normals[v[orig_layer]] for v in bm.verts]
        bm.verts.layers.int.remove(orig_layer)
        bm.to_mesh(mesh_data)
        bm.free()
        mesh_data.normals_split_custom_set_from_vertices(kept_normals)

    body_polys = set(range(total_polys)) - face_polys
    prune_mesh_faces(static_obj.data, face_polys)
    prune_mesh_faces(basemesh.data, body_polys)


def build(spec, out):
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    macro = TargetService.get_default_macro_info_dict()
    for key, value in spec.get("macro", {}).items():
        if key == "race":
            macro["race"].update(value)
        else:
            macro[key] = value
    body = HumanService.create_human(macro_detail_dict=macro)
    shape_body(body, spec.get("targets", {}))
    skin_source = asset("skins", spec["skin"], "mhmat")
    skin_meta = header_of(skin_source)
    print(f"CAST_CREDIT skins/{spec['skin']}|{skin_meta['author']}|{skin_meta['license']}")
    HumanService.set_character_skin(skin_source, body, skin_type="GAMEENGINE")
    HumanService.add_builtin_rig(body, "mixamo")
    layer = 0
    pieces = []
    cutouts = set()
    for subdir, name in spec["assets"]:
        source = asset(subdir, name, "mhclo")
        piece = HumanService.add_mhclo_asset(
            source,
            body,
            asset_type=subdir.capitalize(),
            material_type="GAMEENGINE",
            subdiv_levels=0,
        )
        made = header_of(source)
        print(f"CAST_CREDIT {subdir}/{name}|{made['author']}|{made['license']}")
        if subdir in CUTOUT_SUBDIRS:
            cutouts.update(m for m in piece.data.materials if m)
        if subdir == "clothes":
            piece["layer"] = layer
            pieces.append(piece)
            layer += 1
    TargetService.bake_targets(body)
    tuck_inner_layers(body, pieces)
    for pack, probe in (("faceunits01", "cheekPuff"), ("visemes02", "viseme_aa")):
        if TargetService.target_full_path(probe) is None:
            raise SystemExit(f"CAST_MISSING packs/{pack}")
    FaceService.load_targets(
        body, load_microsoft_visemes=False, load_meta_visemes=True, load_arkit_faceunits=True
    )
    FaceService.interpolate_targets(body)
    opaque_except(cutouts)
    cap_textures()
    root = ExportService.create_character_copy(body, name_suffix="_export")
    basemesh = ObjectService.find_object_of_type_amongst_nearest_relatives(root, "Basemesh")
    ExportService.bake_modifiers_remove_helpers(
        basemesh,
        bake_masks=True,
        bake_subdiv=True,
        remove_helpers=True,
        also_proxy=True,
    )
    split_face_body(basemesh, root)
    bpy.ops.object.select_all(action="DESELECT")
    for o in [root, *ObjectService.get_list_of_children(root)]:
        o.select_set(True)
    bpy.context.view_layer.objects.active = root
    bpy.ops.export_scene.gltf(
        filepath=out,
        use_selection=True,
        export_format="GLB",
        export_animations=False,
        export_image_format="JPEG",
        export_jpeg_quality=88,
        export_yup=True,
        export_extras=True,
    )
    print(f"CAST_OK {out}")


args = sys.argv[sys.argv.index("--") + 1 :]
build(json.loads(args[0]), args[1])
