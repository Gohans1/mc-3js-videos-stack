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
        return f"mixamorig:{SIDES[side]}Hand{FINGERS[int(finger[1])]}{int(finger[2] or 0) + 1}"
    return None


def face_name(key):
    arkit = re.search(r"AK_\d+_(\w+)$", key)
    if arkit:
        return arkit[1][0].lower() + arkit[1][1:]
    viseme = re.search(r"AA_VI_\d+_(\w+)$", key)
    if viseme:
        return f"viseme_{VISEMES.get(viseme[1], viseme[1])}"
    return None


def relink(textures):
    for image in bpy.data.images:
        if not image.filepath:
            continue
        name = re.split(r"[\\/]", image.filepath)[-1]
        local = os.path.join(textures, name)
        if not os.path.exists(local):
            raise SystemExit(f"CAST_MISSING texture {name}")
        image.filepath = local
        image.reload()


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
        color = next((l.from_node for l in bsdf.inputs["Base Color"].links), None)
        if color is not None and "opacity" in mat.name.lower():
            links.new(color.outputs["Alpha"], bsdf.inputs["Alpha"])
            mat.surface_render_method = "DITHERED"


def build(fbx, textures, out, poly):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.fbx(filepath=fbx)
    relink(textures)
    fix_materials()
    rig = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    keep = [m for m in meshes if poly in m.name] or meshes
    for m in meshes:
        if m not in keep:
            bpy.data.objects.remove(m, do_unlink=True)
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


args = sys.argv[sys.argv.index("--") + 1 :]
build(*args)
