"""Generalized headless Blender hand-pose and finger-curl baker.

Applies standardized ergonomic hand presets (``open``, ``relaxed``, ``fist``,
``grip``, ``point``, ``pinch``, ``hold_barrel``, ``salute``) or custom JSON
finger curl/spread values onto rigged character hands and exports a GLB.
Safe to inspect ``--help`` or ``--list-poses`` without Blender ``bpy``.
"""

import argparse
import json
import math
import sys
from pathlib import Path

FINGERS = ("thumb", "index", "middle", "ring", "pinky")

PRESET_POSES = {
    "open": {"thumb": (0.10, 0.08, 0.06, -0.15), "index": (0.04, 0.05, 0.04, 0.08), "middle": (0.04, 0.05, 0.04, 0.02), "ring": (0.05, 0.06, 0.05, -0.04), "pinky": (0.06, 0.07, 0.05, -0.10)},
    "relaxed": {"thumb": (0.28, 0.25, 0.22, -0.10), "index": (0.32, 0.45, 0.35, 0.03), "middle": (0.40, 0.55, 0.42, 0.00), "ring": (0.48, 0.62, 0.48, -0.02), "pinky": (0.55, 0.68, 0.52, -0.05)},
    "fist": {"thumb": (0.65, 0.72, 0.55, 0.15), "index": (1.35, 1.55, 1.15, 0.0), "middle": (1.40, 1.60, 1.20, 0.0), "ring": (1.42, 1.60, 1.20, 0.0), "pinky": (1.45, 1.60, 1.18, 0.0)},
    "grip": {"thumb": (0.55, 0.65, 0.48, 0.20), "index": (0.95, 1.15, 0.85, 0.04), "middle": (1.02, 1.22, 0.90, 0.0), "ring": (1.05, 1.25, 0.92, -0.02), "pinky": (1.08, 1.25, 0.92, -0.05)},
    "point": {"thumb": (0.50, 0.55, 0.40, 0.12), "index": (0.05, 0.06, 0.04, 0.0), "middle": (1.30, 1.50, 1.10, 0.0), "ring": (1.35, 1.52, 1.12, 0.0), "pinky": (1.38, 1.52, 1.12, 0.0)},
    "pinch": {"thumb": (0.68, 0.70, 0.52, 0.24), "index": (0.78, 0.95, 0.70, -0.06), "middle": (0.35, 0.42, 0.30, 0.02), "ring": (0.45, 0.52, 0.38, -0.02), "pinky": (0.52, 0.58, 0.42, -0.05)},
    "hold_barrel": {"thumb": (0.42, 0.48, 0.36, 0.22), "index": (0.72, 0.92, 0.68, 0.05), "middle": (0.76, 0.96, 0.72, 0.01), "ring": (0.80, 0.98, 0.74, -0.02), "pinky": (0.82, 0.98, 0.74, -0.06)},
    "salute": {"thumb": (0.35, 0.25, 0.15, 0.08), "index": (0.03, 0.03, 0.02, 0.0), "middle": (0.03, 0.03, 0.02, 0.0), "ring": (0.04, 0.04, 0.03, 0.0), "pinky": (0.05, 0.05, 0.03, 0.0)},
}


def solve_finger_angles(pose_name, custom_spec=None):
    """Return per-finger 3-phalanx curl + splay radians for a preset or JSON override."""
    base = {f: tuple(PRESET_POSES[pose_name][f]) for f in FINGERS}
    if custom_spec:
        for finger in FINGERS:
            val = custom_spec.get(finger)
            if isinstance(val, (list, tuple)) and len(val) >= 3:
                splay = float(val[3]) if len(val) >= 4 else base[finger][3]
                base[finger] = (float(val[0]), float(val[1]), float(val[2]), splay)
            elif isinstance(val, (int, float)):
                c = float(val)
                base[finger] = (c * 0.9, c * 1.1, c * 0.8, base[finger][3])
    return base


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


def _blender_pose_hand(args):
    import bpy

    bpy.ops.wm.read_factory_settings(use_empty=True)
    in_path = Path(args.input).resolve()
    ext = in_path.suffix.lower()
    if ext in (".glb", ".gltf"):
        bpy.ops.import_scene.gltf(filepath=str(in_path))
    elif ext == ".fbx":
        bpy.ops.import_scene.fbx(filepath=str(in_path))
    else:
        raise ValueError(f"unsupported character rig format: {ext}")

    custom = json.loads(Path(args.pose_json).read_text(encoding="utf8")) if args.pose_json else None
    angles = solve_finger_angles(args.pose, custom_spec=custom)
    sides = ["left", "right"] if args.side == "both" else [args.side]
    armatures = [obj for obj in bpy.context.scene.objects if obj.type == "ARMATURE"]
    if not armatures:
        raise RuntimeError(f"no armature found in {in_path}")

    for arm in armatures:
        bpy.context.view_layer.objects.active = arm
        bpy.ops.object.mode_set(mode="POSE")
        bone_names = [pb.name for pb in arm.pose.bones]
        for side in sides:
            mapping = match_finger_bones(bone_names, side=side)
            for finger, slots in mapping.items():
                j0, j1, j2, splay = angles[finger]
                for idx, bname in enumerate(slots):
                    if not bname:
                        continue
                    pb = arm.pose.bones[bname]
                    pb.rotation_mode = "XYZ"
                    curl = (j0, j1, j2)[idx]
                    z_rot = splay * (1.0 if side == "right" else -1.0) if idx == 0 else 0.0
                    pb.rotation_euler = (curl, 0.0, z_rot)
                    pb.keyframe_insert(data_path="rotation_euler", frame=int(args.frame))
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
    """Create CLI argument parser for pose-hand.py."""
    parser = argparse.ArgumentParser(
        prog="pose-hand.py",
        description="Pose left/right/both hand finger bones in a Blender character rig and export GLB.",
    )
    parser.add_argument("--input", help="Input rigged character (.glb/.gltf/.fbx).")
    parser.add_argument("--out", help="Output posed character (.glb).")
    parser.add_argument("--pose", choices=sorted(PRESET_POSES.keys()), default="relaxed", help="Ergonomic hand pose preset (default: relaxed).")
    parser.add_argument("--pose-json", help="Optional JSON file overriding finger curls [j0,j1,j2,splay] in radians.")
    parser.add_argument("--side", choices=("left", "right", "both"), default="right", help="Which hand to pose (default: right).")
    parser.add_argument("--frame", type=int, default=1, help="Keyframe number to insert (default: 1).")
    parser.add_argument("--list-poses", action="store_true", help="Print preset pose angles JSON without Blender and exit.")
    return parser


def main(argv=None):
    """CLI entry point for pose-hand.py."""
    raw_argv = list(sys.argv[1:] if argv is None else argv)
    if "--" in raw_argv:
        raw_argv = raw_argv[raw_argv.index("--") + 1:]
    parser = build_parser()
    args = parser.parse_args(raw_argv)
    if args.list_poses:
        out = {name: solve_finger_angles(name) for name in sorted(PRESET_POSES.keys())}
        print(json.dumps(out, indent=2))
        return 0
    if not args.input or not args.out:
        parser.error("--input and --out are required unless --list-poses is passed")
    try:
        _blender_pose_hand(args)
    except ImportError as exc:
        print(f"Blender bpy runtime required to bake hand pose GLB (run via blender --background --python ...): {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
