"""Generalized headless Blender quadruped/canine armature and locomotion baker.

Builds or skins an oriented canine/quadruped armature against an input mesh
bounding box (or procedural proxy), generates cyclic walk/trot/idle/sit actions,
and exports a skinned animated GLB. Safe to run ``--help`` outside Blender.
"""

import argparse
import json
import math
import sys
from pathlib import Path

ACTION_GAITS = {
    "walk": {"cycle_s": 1.0, "hip_deg": 24.0, "knee_deg": 28.0, "bob": 0.03, "spine_deg": 6.0},
    "trot": {"cycle_s": 0.65, "hip_deg": 34.0, "knee_deg": 38.0, "bob": 0.055, "spine_deg": 10.0},
    "gallop": {"cycle_s": 0.45, "hip_deg": 46.0, "knee_deg": 48.0, "bob": 0.085, "spine_deg": 18.0},
    "idle": {"cycle_s": 2.4, "hip_deg": 2.0, "knee_deg": 3.0, "bob": 0.008, "spine_deg": 2.0},
    "sit": {"cycle_s": 2.0, "hip_deg": 0.0, "knee_deg": 0.0, "bob": 0.005, "spine_deg": 1.5},
}


def compute_quadruped_joint_layout(bounds_min, bounds_max):
    """Derive canonical quadruped skeleton joint coordinates from an AABB."""
    cx = 0.5 * (bounds_min[0] + bounds_max[0])
    min_y, max_y = bounds_min[1], bounds_max[1]
    min_z, max_z = bounds_min[2], bounds_max[2]
    width = max(0.2, bounds_max[0] - bounds_min[0])
    length = max(0.4, max_y - min_y)
    height = max(0.3, max_z - min_z)

    hip_z = min_z + height * 0.56
    shoulder_z = min_z + height * 0.58
    hip_y = min_y + length * 0.28
    shoulder_y = min_y + length * 0.72
    leg_x = width * 0.24

    return {
        "pelvis": ((cx, hip_y, hip_z), (cx, hip_y + length * 0.12, hip_z + height * 0.02)),
        "spine": ((cx, hip_y + length * 0.12, hip_z + height * 0.02), (cx, shoulder_y - length * 0.10, shoulder_z)),
        "chest": ((cx, shoulder_y - length * 0.10, shoulder_z), (cx, shoulder_y + length * 0.06, shoulder_z + height * 0.08)),
        "neck": ((cx, shoulder_y + length * 0.06, shoulder_z + height * 0.08), (cx, shoulder_y + length * 0.16, min_z + height * 0.80)),
        "head": ((cx, shoulder_y + length * 0.16, min_z + height * 0.80), (cx, max_y, min_z + height * 0.78)),
        "tail_01": ((cx, hip_y - length * 0.02, hip_z + height * 0.03), (cx, min_y + length * 0.12, hip_z + height * 0.10)),
        "tail_02": ((cx, min_y + length * 0.12, hip_z + height * 0.10), (cx, min_y, hip_z + height * 0.18)),
        "front_thigh_L": ((cx + leg_x, shoulder_y, shoulder_z), (cx + leg_x, shoulder_y - length * 0.03, min_z + height * 0.28)),
        "front_shin_L": ((cx + leg_x, shoulder_y - length * 0.03, min_z + height * 0.28), (cx + leg_x, shoulder_y + length * 0.02, min_z + height * 0.03)),
        "front_thigh_R": ((cx - leg_x, shoulder_y, shoulder_z), (cx - leg_x, shoulder_y - length * 0.03, min_z + height * 0.28)),
        "front_shin_R": ((cx - leg_x, shoulder_y - length * 0.03, min_z + height * 0.28), (cx - leg_x, shoulder_y + length * 0.02, min_z + height * 0.03)),
        "back_thigh_L": ((cx + leg_x, hip_y, hip_z), (cx + leg_x, hip_y - length * 0.05, min_z + height * 0.28)),
        "back_shin_L": ((cx + leg_x, hip_y - length * 0.05, min_z + height * 0.28), (cx + leg_x, hip_y + length * 0.01, min_z + height * 0.03)),
        "back_thigh_R": ((cx - leg_x, hip_y, hip_z), (cx - leg_x, hip_y - length * 0.05, min_z + height * 0.28)),
        "back_shin_R": ((cx - leg_x, hip_y - length * 0.05, min_z + height * 0.28), (cx - leg_x, hip_y + length * 0.01, min_z + height * 0.03)),
    }


def _blender_bake(args):
    import bpy
    from mathutils import Vector

    bpy.ops.wm.read_factory_settings(use_empty=True)
    if args.input:
        in_path = Path(args.input).resolve()
        ext = in_path.suffix.lower()
        if ext in (".glb", ".gltf"):
            bpy.ops.import_scene.gltf(filepath=str(in_path))
        elif ext == ".fbx":
            bpy.ops.import_scene.fbx(filepath=str(in_path))
        elif ext == ".obj":
            bpy.ops.wm.obj_import(filepath=str(in_path))
        else:
            raise ValueError(f"unsupported input mesh format: {ext}")
    else:
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, 0.0, 0.45))
        proxy = bpy.context.active_object
        proxy.name = "canine_proxy"
        proxy.scale = (0.36, 1.0, 0.55)
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)

    meshes = [obj for obj in bpy.context.scene.objects if obj.type == "MESH"]
    if not meshes:
        raise RuntimeError("no mesh objects found to rig")

    mins = [float("inf"), float("inf"), float("inf")]
    maxs = [float("-inf"), float("-inf"), float("-inf")]
    for m in meshes:
        for corner in m.bound_box:
            w = m.matrix_world @ Vector(corner)
            for idx in range(3):
                mins[idx] = min(mins[idx], w[idx])
                maxs[idx] = max(maxs[idx], w[idx])

    layout = compute_quadruped_joint_layout(tuple(mins), tuple(maxs))
    arm_data = bpy.data.armatures.new("CanineArmature")
    arm_obj = bpy.data.objects.new("CanineRig", arm_data)
    bpy.context.collection.objects.link(arm_obj)
    bpy.context.view_layer.objects.active = arm_obj

    bpy.ops.object.mode_set(mode="EDIT")
    parents = {
        "spine": "pelvis",
        "chest": "spine",
        "neck": "chest",
        "head": "neck",
        "tail_01": "pelvis",
        "tail_02": "tail_01",
        "front_thigh_L": "chest",
        "front_shin_L": "front_thigh_L",
        "front_thigh_R": "chest",
        "front_shin_R": "front_thigh_R",
        "back_thigh_L": "pelvis",
        "back_shin_L": "back_thigh_L",
        "back_thigh_R": "pelvis",
        "back_shin_R": "back_thigh_R",
    }
    ebones = {}
    for name, (head, tail) in layout.items():
        bone = arm_data.edit_bones.new(name)
        bone.head = Vector(head)
        bone.tail = Vector(tail)
        ebones[name] = bone
    for child, parent in parents.items():
        ebones[child].parent = ebones[parent]
    bpy.ops.object.mode_set(mode="OBJECT")

    bpy.ops.object.select_all(action="DESELECT")
    for m in meshes:
        m.select_set(True)
    arm_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.parent_set(type="ARMATURE_AUTO")

    scene = bpy.context.scene
    scene.render.fps = int(args.fps)
    total_frames = max(2, int(round(args.duration * args.fps)))
    scene.frame_start = 1
    scene.frame_end = total_frames
    gait = ACTION_GAITS[args.action]
    cycle_frames = max(4.0, gait["cycle_s"] * args.fps)

    bpy.ops.object.mode_set(mode="POSE")
    p_bones = arm_obj.pose.bones
    for pb in p_bones:
        pb.rotation_mode = "XYZ"

    phases = {
        "front_thigh_L": 0.0,
        "back_thigh_R": 0.15 if args.action == "walk" else 0.0,
        "front_thigh_R": math.pi,
        "back_thigh_L": math.pi + (0.15 if args.action == "walk" else 0.0),
    }

    for frame in range(1, total_frames + 1):
        theta = (2.0 * math.pi * (frame - 1)) / cycle_frames
        if "pelvis" in p_bones:
            pelvis = p_bones["pelvis"]
            pelvis.location = (0.0, 0.0, math.sin(theta * 2.0) * gait["bob"])
            pelvis.rotation_euler = (
                math.radians(-35.0 if args.action == "sit" else math.sin(theta) * gait["spine_deg"] * 0.4),
                0.0,
                math.sin(theta) * math.radians(gait["spine_deg"] * 0.3),
            )
            pelvis.keyframe_insert(data_path="location", frame=frame)
            pelvis.keyframe_insert(data_path="rotation_euler", frame=frame)
        if "tail_01" in p_bones:
            t1 = p_bones["tail_01"]
            t1.rotation_euler = (math.radians(15.0), 0.0, math.sin(theta * 2.0) * math.radians(18.0))
            t1.keyframe_insert(data_path="rotation_euler", frame=frame)
        for thigh, ph in phases.items():
            if thigh not in p_bones:
                continue
            shin = thigh.replace("thigh", "shin")
            swing = math.sin(theta + ph)
            bend = max(0.0, -math.cos(theta + ph))
            if args.action == "sit" and thigh.startswith("back_"):
                p_bones[thigh].rotation_euler = (math.radians(65.0), 0.0, 0.0)
                if shin in p_bones:
                    p_bones[shin].rotation_euler = (math.radians(-95.0), 0.0, 0.0)
            else:
                p_bones[thigh].rotation_euler = (math.radians(swing * gait["hip_deg"]), 0.0, 0.0)
                if shin in p_bones:
                    p_bones[shin].rotation_euler = (math.radians(bend * gait["knee_deg"]), 0.0, 0.0)
            p_bones[thigh].keyframe_insert(data_path="rotation_euler", frame=frame)
            if shin in p_bones:
                p_bones[shin].keyframe_insert(data_path="rotation_euler", frame=frame)

    bpy.ops.object.mode_set(mode="OBJECT")
    out_path = Path(args.out).resolve()
    out_path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(out_path),
        export_format="GLB",
        export_animations=True,
        export_skins=True,
        export_yup=True,
    )


def build_parser():
    """Create CLI argument parser for rig-canine.py."""
    parser = argparse.ArgumentParser(
        prog="rig-canine.py",
        description="Auto-rig a quadruped/canine mesh in Blender and bake locomotion GLB.",
    )
    parser.add_argument("--input", help="Optional input canine mesh (.glb/.gltf/.fbx/.obj). Defaults to procedural proxy.")
    parser.add_argument("--out", required=True, help="Output rigged + animated .glb path.")
    parser.add_argument("--action", choices=sorted(ACTION_GAITS.keys()), default="walk", help="Gait preset (default: walk).")
    parser.add_argument("--fps", type=int, default=30, help="Animation frame rate (default: 30).")
    parser.add_argument("--duration", type=float, default=2.0, help="Animation duration in seconds (default: 2.0).")
    parser.add_argument("--dump-layout", action="store_true", help="Print computed proxy joint layout JSON without Blender and exit.")
    return parser


def main(argv=None):
    """CLI entry point for rig-canine.py."""
    raw_argv = list(sys.argv[1:] if argv is None else argv)
    if "--" in raw_argv:
        raw_argv = raw_argv[raw_argv.index("--") + 1:]
    parser = build_parser()
    args = parser.parse_args(raw_argv)
    if args.dump_layout:
        layout = compute_quadruped_joint_layout((-0.2, -0.5, 0.0), (0.2, 0.5, 0.6))
        print(json.dumps({"action": args.action, "gait": ACTION_GAITS[args.action], "joints": layout}, indent=2))
        return 0
    try:
        _blender_bake(args)
    except ImportError as exc:
        print(f"Blender bpy runtime required to bake GLB (run via blender --background --python ...): {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
