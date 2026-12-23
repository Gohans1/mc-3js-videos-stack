"""Shared Python timeline builder and camera-framing helper for 3js films.

Provides vector math, orthonormal camera basis, perspective projection checks
(``see`` / ``seen`` / ``frame``), easing helpers (``EASE``), path interpolation,
and deterministic JSON emitters for ``cam.json``, ``shots.json``, and ``text.json``.
"""

import argparse
import json
import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "media"))
from fs_utils import write_timeline  # noqa: E402

EASE = {
    "linear": lambda u: u,
    "in": lambda u: u * u,
    "out": lambda u: 1.0 - (1.0 - u) * (1.0 - u),
    "inOut": lambda u: 2.0 * u * u if u < 0.5 else 1.0 - ((-2.0 * u + 2.0) ** 2) / 2.0,
    "smooth": lambda u: u * u * (3.0 - 2.0 * u),
    "cubicIn": lambda u: u * u * u,
    "cubicOut": lambda u: 1.0 - (1.0 - u) ** 3,
    "cubicInOut": lambda u: 4.0 * u * u * u if u < 0.5 else 1.0 - ((-2.0 * u + 2.0) ** 3) / 2.0,
}


def v3(x, y, z):
    """Return a 3-float tuple."""
    return (float(x), float(y), float(z))


def add(a, b):
    """Return vector sum a + b."""
    return (a[0] + b[0], a[1] + b[1], a[2] + b[2])


def sub(a, b):
    """Return vector difference a - b."""
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def scale(v, s):
    """Return vector v scaled by scalar s."""
    return (v[0] * s, v[1] * s, v[2] * s)


def dot(a, b):
    """Return 3D dot product."""
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def cross(a, b):
    """Return 3D cross product a x b."""
    return (
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    )


def length(v):
    """Return Euclidean length of vector v."""
    return math.sqrt(dot(v, v))


def dist(a, b):
    """Return Euclidean distance between two 3D points."""
    return length(sub(b, a))


def norm(v):
    """Return unit vector parallel to v."""
    mag = length(v)
    if mag <= 1e-12:
        raise ValueError("cannot normalize zero-length vector")
    return (v[0] / mag, v[1] / mag, v[2] / mag)


def round_vec(v, digits=4):
    """Round each coordinate of a 3-vector to a fixed precision."""
    return [round(float(x), digits) for x in v[:3]]


def basis(cam_pos, look_at, up_hint=(0.0, 1.0, 0.0)):
    """Compute orthonormal camera basis (forward, right, up)."""
    forward = norm(sub(look_at, cam_pos))
    right_raw = cross(forward, up_hint)
    if length(right_raw) <= 1e-8:
        fallback = (1.0, 0.0, 0.0) if abs(forward[0]) < 0.9 else (0.0, 0.0, 1.0)
        right_raw = cross(forward, fallback)
    right = norm(right_raw)
    up = norm(cross(right, forward))
    return forward, right, up


def seen(cam_pos, look_at, point, fov=50.0, aspect=16.0 / 9.0, up_hint=(0.0, 1.0, 0.0)):
    """Project a 3D world point into camera NDC (-1..1) and depth."""
    forward, right, up = basis(cam_pos, look_at, up_hint=up_hint)
    rel = sub(point, cam_pos)
    depth = dot(rel, forward)
    if depth <= 1e-6:
        return {"in_frame": False, "behind": True, "ndc_x": 0.0, "ndc_y": 0.0, "depth": round(depth, 4)}
    half_h = math.tan(math.radians(fov) * 0.5)
    half_w = half_h * aspect
    ndc_x = dot(rel, right) / (depth * half_w)
    ndc_y = dot(rel, up) / (depth * half_h)
    return {
        "in_frame": abs(ndc_x) <= 1.0 and abs(ndc_y) <= 1.0,
        "behind": False,
        "ndc_x": round(ndc_x, 4),
        "ndc_y": round(ndc_y, 4),
        "depth": round(depth, 4),
    }


def see(cam_pos, look_at, points, fov=50.0, aspect=16.0 / 9.0, margin=0.0):
    """Evaluate framing for a point or iterable of points against NDC bounds."""
    pts = [points] if isinstance(points, (tuple, list)) and len(points) == 3 and isinstance(points[0], (int, float)) else list(points)
    limit = 1.0 - max(0.0, min(0.95, float(margin)))
    projected = [seen(cam_pos, look_at, pt, fov=fov, aspect=aspect) for pt in pts]
    visible = [
        not p["behind"] and abs(p["ndc_x"]) <= limit and abs(p["ndc_y"]) <= limit
        for p in projected
    ]
    return {
        "all_in_frame": all(visible) if projected else True,
        "points": projected,
        "max_abs_x": max((abs(p["ndc_x"]) for p in projected), default=0.0),
        "max_abs_y": max((abs(p["ndc_y"]) for p in projected), default=0.0),
    }


def frame(box_min, box_max, view_dir=(0.0, 0.25, 1.0), fov=50.0, aspect=16.0 / 9.0, margin=1.15):
    """Compute a camera position and look-at target that frames an AABB."""
    center = scale(add(box_min, box_max), 0.5)
    direction = norm(view_dir)
    corners = [
        (x, y, z)
        for x in (box_min[0], box_max[0])
        for y in (box_min[1], box_max[1])
        for z in (box_min[2], box_max[2])
    ]
    probe_pos = add(center, direction)
    _, right, up = basis(probe_pos, center)
    half_h = math.tan(math.radians(fov) * 0.5)
    half_w = half_h * aspect
    req_dist = 0.0
    for c in corners:
        rel = sub(c, center)
        along = dot(rel, direction)
        rx = abs(dot(rel, right)) * margin / half_w
        ry = abs(dot(rel, up)) * margin / half_h
        req_dist = max(req_dist, along + max(rx, ry))
    cam_pos = add(center, scale(direction, max(0.2, req_dist)))
    return {
        "p": round_vec(cam_pos),
        "l": round_vec(center),
        "fov": round(float(fov), 2),
        "distance": round(req_dist, 4),
    }


def cam(t, pos, look_at, *, fov=None, mm=None, ease=None, cut=False, roll=None):
    """Build a single camera keyframe dictionary compatible with live-studio."""
    key = {"t": round(float(t), 4), "p": round_vec(pos), "l": round_vec(look_at)}
    if fov is not None:
        key["fov"] = round(float(fov), 2)
    if mm is not None:
        key["mm"] = round(float(mm), 2)
    if ease is not None:
        key["ease"] = str(ease)
    if cut:
        key["cut"] = True
    if roll is not None:
        key["roll"] = round(float(roll), 3)
    return key


def path(keys, t):
    """Interpolate camera pose (p, l, fov) at time t across sorted keyframes."""
    if not keys:
        raise ValueError("keys must not be empty")
    ordered = sorted(keys, key=lambda k: k["t"])
    if t <= ordered[0]["t"]:
        first = ordered[0]
        return {"p": tuple(first["p"]), "l": tuple(first["l"]), "fov": float(first.get("fov", 50.0))}
    if t >= ordered[-1]["t"]:
        last = ordered[-1]
        return {"p": tuple(last["p"]), "l": tuple(last["l"]), "fov": float(last.get("fov", 50.0))}
    for idx in range(len(ordered) - 1):
        a = ordered[idx]
        b = ordered[idx + 1]
        if a["t"] <= t <= b["t"]:
            if b.get("cut") or b["t"] <= a["t"]:
                chosen = b if t >= b["t"] else a
                return {"p": tuple(chosen["p"]), "l": tuple(chosen["l"]), "fov": float(chosen.get("fov", 50.0))}
            raw_u = (t - a["t"]) / (b["t"] - a["t"])
            ease_fn = EASE.get(b.get("ease") or a.get("ease") or "inOut", EASE["inOut"])
            u = ease_fn(max(0.0, min(1.0, raw_u)))
            p = tuple(a["p"][j] + (b["p"][j] - a["p"][j]) * u for j in range(3))
            l = tuple(a["l"][j] + (b["l"][j] - a["l"][j]) * u for j in range(3))
            fa = float(a.get("fov", 50.0))
            fb = float(b.get("fov", fa))
            return {"p": p, "l": l, "fov": fa + (fb - fa) * u}
    last = ordered[-1]
    return {"p": tuple(last["p"]), "l": tuple(last["l"]), "fov": float(last.get("fov", 50.0))}


def run(keys, fps=30):
    """Sample a keyframe sequence at uniform frame timestamps and return diagnostics."""
    ordered = sorted(keys, key=lambda k: k["t"])
    if not ordered:
        return {"samples": [], "max_speed": 0.0}
    t0 = float(ordered[0]["t"])
    t1 = float(ordered[-1]["t"])
    step = 1.0 / max(1, int(fps))
    samples = []
    t = t0
    while t <= t1 + 1e-6:
        pose = path(ordered, t)
        samples.append({"t": round(t, 4), "p": round_vec(pose["p"]), "l": round_vec(pose["l"]), "fov": round(pose["fov"], 2)})
        t += step
    max_speed = 0.0
    for idx in range(1, len(samples)):
        dt = samples[idx]["t"] - samples[idx - 1]["t"]
        if dt > 1e-6:
            max_speed = max(max_speed, dist(samples[idx - 1]["p"], samples[idx]["p"]) / dt)
    return {"samples": samples, "max_speed": round(max_speed, 4)}


def emit_timeline(out_dir, *, cam_keys, shots=None, captions=None):
    """Write cam.json, shots.json, and text.json cleanly to out_dir."""
    target = Path(out_dir)
    target.mkdir(parents=True, exist_ok=True)
    written = []
    cam_file = target / "cam.json"
    write_timeline(cam_file, json.dumps(list(cam_keys), indent=2) + "\n")
    written.append(str(cam_file))
    if shots is not None:
        shots_file = target / "shots.json"
        write_timeline(shots_file, json.dumps(list(shots), indent=2) + "\n")
        written.append(str(shots_file))
    if captions is not None:
        text_file = target / "text.json"
        write_timeline(text_file, json.dumps(list(captions), indent=2) + "\n")
        written.append(str(text_file))
    return written


def _parse_vec3(raw):
    parts = [float(x.strip()) for x in raw.split(",")]
    if len(parts) != 3 or not all(math.isfinite(x) for x in parts):
        raise ValueError(f"expected x,y,z vector, got {raw!r}")
    return tuple(parts)


def main(argv=None):
    """CLI entry point for timeline-kit.py."""
    parser = argparse.ArgumentParser(
        prog="timeline-kit.py",
        description="Shared camera framing math and timeline JSON generator.",
    )
    sub = parser.add_subparsers(dest="cmd")

    p_frame = sub.add_parser("frame", help="Compute camera position/look-at to frame a 3D box.")
    p_frame.add_argument("--box", nargs=2, metavar=("MIN", "MAX"), required=True, help="x,y,z box bounds.")
    p_frame.add_argument("--dir", default="0,0.25,1", help="View direction x,y,z from target to camera.")
    p_frame.add_argument("--fov", type=float, default=50.0, help="Vertical FOV in degrees.")
    p_frame.add_argument("--aspect", type=float, default=16.0 / 9.0, help="Viewport aspect ratio.")
    p_frame.add_argument("--margin", type=float, default=1.15, help="Framing margin multiplier.")

    p_check = sub.add_parser("check", help="Validate cam.json keys and optionally test subject framing.")
    p_check.add_argument("cam_file", help="Path to cam.json.")
    p_check.add_argument("--subject", help="Optional x,y,z world point to check visibility at each key.")
    p_check.add_argument("--fov", type=float, default=50.0, help="Fallback FOV if key omits fov.")
    p_check.add_argument("--aspect", type=float, default=16.0 / 9.0, help="Viewport aspect ratio.")

    p_emit = sub.add_parser("emit", help="Emit a clean starter cam.json/shots.json/text.json set.")
    p_emit.add_argument("--out", required=True, help="Output directory (e.g., src/timeline).")
    p_emit.add_argument("--duration", type=float, default=8.0, help="Total duration in seconds.")
    p_emit.add_argument("--subject", default="0,1,0", help="Target x,y,z point.")

    args = parser.parse_args(argv)
    if args.cmd == "frame":
        res = frame(
            _parse_vec3(args.box[0]),
            _parse_vec3(args.box[1]),
            view_dir=_parse_vec3(args.dir),
            fov=args.fov,
            aspect=args.aspect,
            margin=args.margin,
        )
        print(json.dumps(res, indent=2))
        return 0
    if args.cmd == "check":
        raw = json.loads(Path(args.cam_file).read_text(encoding="utf8"))
        keys = raw["keys"] if isinstance(raw, dict) and "keys" in raw else raw
        subject = _parse_vec3(args.subject) if args.subject else None
        out = {"keys": len(keys), "diagnostics": run(keys)}
        if subject is not None:
            out["subject"] = [
                {
                    "t": k["t"],
                    **seen(k["p"], k["l"], subject, fov=float(k.get("fov", args.fov)), aspect=args.aspect),
                }
                for k in keys
            ]
        print(json.dumps(out, indent=2))
        return 0
    if args.cmd == "emit":
        subject = _parse_vec3(args.subject)
        dur = max(1.0, float(args.duration))
        mid = round(dur * 0.5, 3)
        keys = [
            cam(0.0, add(subject, (0.0, 0.8, 5.0)), subject, fov=48.0, ease="out"),
            cam(mid, add(subject, (1.4, 0.6, 3.8)), subject, fov=42.0, ease="inOut"),
            cam(dur, add(subject, (0.4, 0.5, 3.0)), subject, fov=38.0, ease="inOut"),
        ]
        shots = [
            {"t": 0.0, "name": "establish"},
            {"t": mid, "name": "push", "transition": "dissolve"},
        ]
        written = emit_timeline(args.out, cam_keys=keys, shots=shots, captions=[])
        print(json.dumps({"written": written}, indent=2))
        return 0

    parser.print_help()
    return 0


if __name__ == "__main__":
    sys.exit(main())
