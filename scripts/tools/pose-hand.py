"""Bends finger bones and exports a GLB: the part of `bun run tools:pose-hand` that needs Blender's bpy.

Its only word is a JSON object: input, out, sides, frame, angles {finger: [joint1, joint2, joint3, splay]}.
"""

import json
import sys
from pathlib import Path

FINGERS = ("thumb", "index", "middle", "ring", "pinky")


def match_finger_bones(bone_names, side="right"):
    """Map standard Mixamo/MPFB/Rigify finger bone names to (finger, phalanx 0..2)."""
    side_tag = "l" if side == "left" else "r"
    side_word = "left" if side == "left" else "right"
    found = {f: [None, None, None] for f in FINGERS}
    for raw in bone_names:
        low = raw.lower()
        is_side = (
            side_word in low
            or low.endswith(f"_{side_tag}")
            or low.endswith(f".{side_tag}")
            or f"_{side_tag}_" in low
            or f".{side_tag}." in low
        )
        if not is_side:
            continue
        for finger in FINGERS:
            if finger in low:
                rest = low.replace(finger, "", 1)
            elif finger == "pinky" and "little" in low:
                rest = low.replace("little", "", 1)
            else:
                continue
            slot = None
            if any(tok in rest for tok in ("3", "03", "distal")):
                slot = 2
            elif any(tok in rest for tok in ("2", "02", "intermediate", "mid")):
                slot = 1
            elif any(tok in rest for tok in ("1", "01", "proximal")):
                slot = 0
            if slot is not None and found[finger][slot] is None:
                found[finger][slot] = raw
            break
    return found


def pose(ask):
    import bpy

    bpy.ops.wm.read_factory_settings(use_empty=True)
    in_path = Path(ask["input"])
    ext = in_path.suffix.lower()
    if ext in (".glb", ".gltf"):
        bpy.ops.import_scene.gltf(filepath=str(in_path))
    elif ext == ".fbx":
        bpy.ops.import_scene.fbx(filepath=str(in_path))
    else:
        raise ValueError(f"unsupported character rig format: {ext}")

    armatures = [obj for obj in bpy.context.scene.objects if obj.type == "ARMATURE"]
    if not armatures:
        raise RuntimeError(f"no armature found in {in_path}")

    for arm in armatures:
        bpy.context.view_layer.objects.active = arm
        bpy.ops.object.mode_set(mode="POSE")
        bone_names = [pb.name for pb in arm.pose.bones]
        for side in ask["sides"]:
            mapping = match_finger_bones(bone_names, side=side)
            for finger, slots in mapping.items():
                j0, j1, j2, splay = ask["angles"][finger]
                for idx, bname in enumerate(slots):
                    if not bname:
                        continue
                    pb = arm.pose.bones[bname]
                    pb.rotation_mode = "XYZ"
                    curl = (j0, j1, j2)[idx]
                    z_rot = splay * (1.0 if side == "right" else -1.0) if idx == 0 else 0.0
                    pb.rotation_euler = (curl, 0.0, z_rot)
                    pb.keyframe_insert(data_path="rotation_euler", frame=ask["frame"])
        bpy.ops.object.mode_set(mode="OBJECT")

    out_path = Path(ask["out"])
    out_path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(out_path),
        export_format="GLB",
        export_animations=True,
        export_skins=True,
        export_yup=True,
    )


if __name__ == "__main__":
    pose(json.loads(sys.argv[-1]))
