import os
import re
import sys

import bpy

SIDES = {"L": "Left", "R": "Right"}
LIMBS = {
    "Clavicle": "Shoulder",
    "UpperArm": "Arm",
    "Forearm": "ForeArm",
    "Hand": "Hand",
    "Thigh": "UpLeg",
    "Calf": "Leg",
    "Foot": "Foot",
    "Toe0": "ToeBase",
}
FINGERS = ["Thumb", "Index", "Middle", "Ring", "Pinky"]
TRUNK = {
    "Pelvis": "Hips",
    "Spine": "Spine",
    "Spine1": "Spine1",
    "Spine2": "Spine2",
    "Neck": "Neck",
    "Head": "Head",
    "LEye": "LeftEye",
    "REye": "RightEye",
}
VISEMES = {"Sil": "sil", "KK": "kk"}
OPTIONAL_TEX_HINTS = (
    "spec",
    "specular",
    "rough",
    "gloss",
    "metal",
    "nrm",
    "norm",
    "normal",
    "bump",
    "ao",
    "occ",
    "occlusion",
    "mask",
    "height",
    "disp",
)
OPTIONAL_INPUT_NAMES = {
    "Specular",
    "Specular IOR Level",
    "Specular Tint",
    "Roughness",
    "Metallic",
    "Normal",
    "Bump",
    "Coat Weight",
    "Coat Roughness",
    "Sheen Weight",
    "Sheen Roughness",
}


def mixamo_name(bone):
    part = bone.removeprefix("Bip01 ")
    if part in TRUNK:
        return f"mixamorig:{TRUNK[part]}"
    side, _, rest = part.partition(" ")
    if side not in SIDES:
        return None
    if rest in LIMBS:
        return f"mixamorig:{SIDES[side]}{LIMBS[rest]}"
    finger = re.fullmatch(r"Finger(\d)(\d?)", rest)
    if finger:
        idx = int(finger[1])
        if 0 <= idx < len(FINGERS):
            return f"mixamorig:{SIDES[side]}Hand{FINGERS[idx]}{int(finger[2] or 0) + 1}"
    return None


def face_name(key):
    arkit = re.search(r"AK_\d+_(\w+)$", key)
    if arkit:
        return arkit[1][0].lower() + arkit[1][1:]
    viseme = re.search(r"AA_VI_\d+_(\w+)$", key)
    if viseme:
        return f"viseme_{VISEMES.get(viseme[1], viseme[1])}"
    return None


def _build_texture_index(textures):
    by_lower = {}
    by_stem = {}
    try:
        entries = sorted(os.listdir(textures))
    except OSError:
        return by_lower, by_stem
    for entry in entries:
        full = os.path.join(textures, entry)
        if not os.path.isfile(full):
            continue
        by_lower.setdefault(entry.lower(), full)
        stem = os.path.splitext(entry)[0].lower()
        by_stem.setdefault(stem, full)
    return by_lower, by_stem


def _image_used_as_required(image, mats):
    linked_inputs = []
    for mat in mats:
        if not mat or not mat.use_nodes or not mat.node_tree:
            continue
        for node in mat.node_tree.nodes:
            if node.type != "TEX_IMAGE" or node.image != image:
                continue
            for out in node.outputs:
                for link in out.links:
                    linked_inputs.append(link.to_socket.name)
    if not linked_inputs:
        return False
    return any(inp not in OPTIONAL_INPUT_NAMES for inp in linked_inputs)


def _unlink_missing_image(image, mats):
    for mat in mats:
        if not mat or not mat.use_nodes or not mat.node_tree:
            continue
        nodes, links = mat.node_tree.nodes, mat.node_tree.links
        for node in list(nodes):
            if node.type == "TEX_IMAGE" and node.image == image:
                for out in node.outputs:
                    for link in list(out.links):
                        links.remove(link)
                nodes.remove(node)


def relink(textures, keep=None):
    by_lower, by_stem = _build_texture_index(textures)
    if keep is not None:
        kept_mats = []
        seen_mats = set()
        for obj in keep:
            for mat in getattr(obj.data, "materials", ()):
                if mat and mat.name not in seen_mats:
                    seen_mats.add(mat.name)
                    kept_mats.append(mat)
        kept_images = set()
        for mat in kept_mats:
            if mat.use_nodes and mat.node_tree:
                for node in mat.node_tree.nodes:
                    if node.type == "TEX_IMAGE" and node.image is not None:
                        kept_images.add(node.image)
        images = [img for img in bpy.data.images if img in kept_images]
    else:
        kept_mats = list(bpy.data.materials)
        images = list(bpy.data.images)

    for image in images:
        if not image.filepath:
            continue
        name = re.split(r"[\\/]", image.filepath)[-1]
        if not name:
            continue
        exact = os.path.join(textures, name)
        local = (
            exact
            if os.path.exists(exact)
            else by_lower.get(name.lower()) or by_stem.get(os.path.splitext(name)[0].lower())
        )
        if not local:
            stem_lower = os.path.splitext(name)[0].lower()
            is_optional_name = any(h in stem_lower for h in OPTIONAL_TEX_HINTS)
            if is_optional_name or not _image_used_as_required(image, kept_mats):
                print(f"WARN_MISSING_TEX {name}", file=sys.stderr)
                _unlink_missing_image(image, kept_mats)
                continue
            raise SystemExit(f"CAST_MISSING texture {name}")
        image.filepath = local
        image.reload()


def is_constant_opaque_alpha(image):
    if image is None:
        return False
    if image.channels < 4:
        return True
    pixels = image.pixels
    if not pixels:
        return False
    alphas = pixels[3::4]
    return bool(alphas) and min(alphas) >= 0.999


def fix_materials():
    for mat in bpy.data.materials:
        if not mat.use_nodes:
            continue
        nodes, links = mat.node_tree.nodes, mat.node_tree.links
        bsdf = next((n for n in nodes if n.type == "BSDF_PRINCIPLED"), None)
        if bsdf is None:
            continue
        bsdf.inputs["Metallic"].default_value = 0.0
        bsdf.inputs["Roughness"].default_value = 0.6
        for spec_name in ("Specular IOR Level", "Specular"):
            spec_input = bsdf.inputs.get(spec_name)
            if spec_input is None or not spec_input.links:
                continue
            for link in list(spec_input.links):
                src = link.from_node
                if (
                    src.type == "TEX_IMAGE"
                    and link.from_socket.name == "Alpha"
                    and is_constant_opaque_alpha(src.image)
                ):
                    links.remove(link)
        color = next((l.from_node for l in bsdf.inputs["Base Color"].links), None)
        if color is not None and "opacity" in mat.name.lower():
            links.new(color.outputs["Alpha"], bsdf.inputs["Alpha"])
            mat.surface_render_method = "DITHERED"


def build(fbx, textures, out, poly):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.fbx(filepath=fbx)
    rig = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    keep = [m for m in meshes if poly in m.name] or meshes
    for m in meshes:
        if m not in keep:
            bpy.data.objects.remove(m, do_unlink=True)
    bpy.ops.outliner.orphans_purge(do_local_ids=True, do_linked_ids=True, do_recursive=True)
    relink(textures, keep)
    fix_materials()
    for bone in rig.data.bones:
        name = mixamo_name(bone.name)
        if name:
            bone.name = name
    mapped = 0
    for mesh in keep:
        keys = mesh.data.shape_keys
        if keys is None:
            continue
        for block in list(keys.key_blocks)[1:]:
            name = face_name(block.name)
            if name:
                block.name = name
                mapped += 1
            else:
                mesh.shape_key_remove(block)
    if mapped == 0:
        raise SystemExit(f"CAST_NO_SHAPES no ARKit or viseme face shapes mapped in {fbx}")
    bpy.ops.object.select_all(action="DESELECT")
    for o in [rig, *keep]:
        o.select_set(True)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.export_scene.gltf(
        filepath=out,
        use_selection=True,
        export_format="GLB",
        export_animations=False,
        export_image_format="WEBP",
        export_image_quality=88,
        export_yup=True,
    )
    print(f"CAST_OK {out}")


if __name__ == "__main__":
    args = sys.argv[sys.argv.index("--") + 1 :]
    build(*args)
